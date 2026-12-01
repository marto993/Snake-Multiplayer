#!/usr/bin/env node
/*
 * Duelos de bots sin servidor ni red, para comparar los niveles con números:
 *
 *   node tools/bot-duel.js extreme hard            30 partidas de 1 minuto
 *   node tools/bot-duel.js extreme hard medium easy --games 50 --time 120 --difficulty hard
 *   node tools/bot-duel.js hard hard hard hard --games 6 --record   también cómo se mueven
 *   node tools/bot-duel.js persona:bueno hard --games 40             contra un imitador de una persona
 *   node tools/bot-duel.js --curve 40                                cada imitador contra cada nivel
 *
 * Repite el paso del servidor (gameLogicLoop, en index.js) con las mismas funciones de game/, pero
 * con un reloj simulado: una partida de dos minutos tarda menos de un segundo. Si cambian las reglas
 * de ese paso, hay que cambiarlas también acá.
 */
'use strict';

const Snake = require('../public/snakeClass.js');
const { buildRoomConfig, consumableLimit, DEFAULT_ROUND_TIME } = require('../game/difficulty');
const { traceProjectile, fanDirections } = require('../game/projectiles');
const { touchedAlong, wrapPoint, wrapDelta } = require('../game/geometry');
const { headingIndex, notches } = require('../game/route');
const { cutSnake, dropRemains } = require('../game/remains');
const { matchResult, matchOver, frenzyFoodTarget } = require('../game/match');
const { SKILLS, createBrain, stepBot, isBotLevel } = require('../game/bots');

const EAT_REACH = 0.85;
const PICKUP_REACH = 0.9;
const HIT_REACH = 0.7;

// Imitadores de una persona con teclado (docs/GAMEPLAY_SPEC.md, etapa 6): el cerebro de los bots
// con valores de persona, para medir cuánto le cuesta a alguien ganarle a cada nivel. Reacción de
// 250 a 330 ms, error al apretar y una pausa entre flechas de persona, atención de persona (miran la
// comida cercana, notan tarde la nueva y tardan en elegir la siguiente); puntería y esquive de menos a
// más. Con esto el bueno termina con unos 105 segmentos contra bots medios, como una persona (100 a
// 120, según Martín). Valores fijos, escritos acá y no copiados de SKILLS: si cambiaran al calibrar los niveles,
// cualquier curva saldría y se mediría contra una persona que no existe.
const PERSONAS = {
  novato: {
    thinkEvery: 4, delay: 5, sight: 150, notice: 8, hesitate: 16, pressError: 2.5, pressGap: 6, aimError: 2, depth: 1, width: 6, foodNoise: 0.9,
    contest: false, hunt: 0, aim: 0, range: 150, minShot: 2, shotPause: 1500, fireChance: 0.3,
    powers: 0.1, dodge: 0, breakShield: false
  },
  casual: {
    thinkEvery: 2, delay: 4, sight: 180, notice: 6, hesitate: 12, pressError: 2, pressGap: 5, aimError: 1.5, depth: 2, width: 6, foodNoise: 0.35,
    contest: false, hunt: 0, aim: 0.3, range: 260, minShot: 3, shotPause: 800, fireChance: 0.6,
    powers: 0.7, dodge: 0.2, breakShield: false
  },
  bueno: {
    thinkEvery: 2, delay: 4, sight: 220, notice: 5, hesitate: 8, pressError: 1.5, pressGap: 4, aimError: 1, depth: 3, width: 7, foodNoise: 0.15,
    contest: true, hunt: 0, aim: 0.6, range: 380, minShot: 2.5, shotPause: 400, fireChance: 0.85,
    powers: 1, dodge: 0.5, breakShield: false
  }
};

// Un participante: un nivel de bot ('hard') o un imitador ('persona:bueno') -> { label, level, skill }
function parseEntry(text) {
  if (isBotLevel(text)) return { label: text, level: text, skill: SKILLS[text] };
  const match = /^persona:(.+)$/.exec(String(text));
  if (match && Object.prototype.hasOwnProperty.call(PERSONAS, match[1])) {
    return { label: text, level: 'medium', skill: PERSONAS[match[1]] };
  }
  throw new Error('No conozco al participante: ' + text);
}

// Generador con semilla (mulberry32): la misma semilla repite la misma partida
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Cómo se mueve una serpiente, con las definiciones con que se midieron main y la primera rama de
// ocho rumbos (docs/GAMEPLAY_SPEC.md, etapa 6). Un giro es una racha de pasos seguidos girando hacia
// el mismo lado (lo que para una persona es apretar una flecha); zigzag, un giro al lado contrario a
// 3 pasos o menos de que terminó el anterior; vuelta, un giro neto de 8 muescas (360°) en 30 pasos o
// menos. zigzagPct no cuenta los giros de un esquive ni el que le sigue (responden a algo de afuera).
// headings: rumbo (índice) por paso; presses: { tick, h, why } con tick = índice en headings;
// eaten: comidas comidas; passes: veces que pasó de largo su comida
function movementStats({ headings, presses, eaten, passes, tickMs }) {
  const why = new Map(presses.map(p => [p.tick, p.why]));
  let turns = 0;
  let short = 0;
  let zigzag = 0;
  let zigzagAll = 0;
  const gaps = [];
  let sign = 0;
  let prevSign = 0;
  let prevEnd = -Infinity;
  let prevDodge = false;
  for (let t = 1; t < headings.length; t++) {
    const s = Math.sign(notches(headings[t - 1], headings[t]));
    if (s && s !== sign) {
      turns++;
      const gap = t - prevEnd;
      const dodge = why.get(t) === 'dodge';
      if (Number.isFinite(gap)) gaps.push(gap);
      if (gap <= 2) short++;
      if (prevSign && s !== prevSign && gap <= 3) {
        zigzagAll++;
        if (!dodge && !prevDodge) zigzag++;
      }
      sign = s;
      prevDodge = dodge;
    }
    if (!s && sign) {
      prevEnd = t;
      prevSign = sign;
      sign = 0;
    }
  }
  let loops = 0;
  for (let t = 1; t < headings.length; t++) {
    let acc = 0;
    for (let k = t; k < Math.min(headings.length, t + 30); k++) {
      acc += notches(headings[k - 1], headings[k]);
      if (Math.abs(acc) >= 8) { loops++; t = k; break; }
    }
  }
  const seconds = headings.length * tickMs / 1000;
  gaps.sort((a, b) => a - b);
  const pct = n => (turns ? Math.round(1000 * n / turns) / 10 : 0);
  return {
    turnsPerSec: seconds ? Math.round(100 * turns / seconds) / 100 : 0,
    medianRun: gaps.length ? gaps[Math.floor(gaps.length / 2)] : null,
    shortPct: pct(short),
    zigzagPct: pct(zigzag),
    zigzagAllPct: pct(zigzagAll),
    loopsPerMin: seconds ? Math.round(100 * loops / (seconds / 60)) / 100 : 0,
    passesPer100: Math.round(1000 * passes / Math.max(1, eaten)) / 10
  };
}

// Una partida entera. levels: un participante por serpiente (un nivel o un imitador, parseEntry). record: anota rumbos y flechas para
// medir el movimiento (movement en cada jugador)
// -> { ranking, winners, ending, seconds, players, thinkMs, thinkPerTick }; ending: 'time' | 'elimination'
function playMatch(levels, { seed = 1, time = DEFAULT_ROUND_TIME, difficulty = 'medium', record = false } = {}) {
  const rng = seeded(seed);
  const cfg = buildRoomConfig(difficulty, { roundTime: time });
  const { canvasWidth: w, canvasHeight: h, segmentSize: cell, gameSpeed } = cfg;
  const coord = max => Math.floor(rng() * (max / cell)) * cell;
  const newFood = () => ({ x: coord(w), y: coord(h), score: Math.floor(rng() * 5) + 1 });

  // El escudo se consulta sin hora en traceProjectile: el reloj simulado reemplaza a Date.now
  const realNow = Date.now;
  let now = 1000000;
  Date.now = () => now;
  try {
    const players = levels.map((level, i) => {
      const x = Math.floor(w * 0.1 / cell) * cell;
      const y = Math.floor((Math.floor(h * 0.2) + i * cell * 3) / cell) * cell;
      const entry = parseEntry(level);
      const snake = new Snake('bot' + i, entry.label + i, cell, w, h, x, y, 1, 0, '#fff', gameSpeed);
      snake.turnRate = cfg.turnDegrees * Math.PI / 180;
      snake.reset(x, y, 1, 0, cfg.startLength);
      snake.level = entry.label;
      snake.brain = createBrain(entry.level, rng, entry.skill);
      snake.stats = { shots: 0, hits: 0, cut: 0, lost: 0, eaten: 0, meals: 0, peak: cfg.startLength, out: 0, fans: 0, fanBursts: 0 };
      if (record) {
        snake.brain.log = [];
        snake.track = { t0: snake.brain.tick, headings: [], near: null, passes: 0 };
      }
      // Escudo al nacer, como en startGame: hasta guardUntil bloquea todo sin gastarse
      if (cfg.spawnShield > 0) snake.addEffect('immunity', cfg.spawnShield * 1000, now);
      return snake;
    });
    const byId = new Map(players.map(p => [p.id, p]));
    const guardUntil = now + (cfg.spawnShield || 0) * 1000;
    let foods = Array.from({ length: players.length + cfg.foodExtra }, newFood);
    const consumables = [];
    const spawn = type => {
      if (consumables.filter(c => c.type === type).length < consumableLimit(type, players.length)) {
        consumables.push({ type, x: coord(w), y: coord(h) });
      }
    };
    const types = Object.keys(cfg.consumables);
    types.forEach(type => { for (let i = 0; i < consumableLimit(type, players.length); i++) spawn(type); });
    const nextSpawn = Object.fromEntries(types.map(t => [t, now + cfg.consumables[t].spawnInterval * 1000]));
    let projectiles = [];
    let shotId = 0;
    const start = now;
    let thinkNs = 0n;
    const thinkPerTick = [];
    let ticks = 0;
    let ending = 'time';

    while (now - start < time * 1000) {
      ticks++;
      now += gameSpeed;
      const timeLeft = Math.ceil(time - (now - start) / 1000);
      for (const type of types) {
        if (now >= nextSpawn[type]) { spawn(type); nextSpawn[type] += cfg.consumables[type].spawnInterval * 1000; }
      }

      // Bots
      const world = { players, foods, consumables, projectiles, config: cfg, now, timeLeft, guardUntil };
      const t0 = process.hrtime.bigint();
      const decisions = players.map(p => (p.gameover ? null : stepBot(p.brain, p, world)));
      const thought = process.hrtime.bigint() - t0;
      thinkNs += thought;
      thinkPerTick.push(Number(thought) / 1e6);
      players.forEach((p, i) => {
        if (!decisions[i]) return;
        const { angle, fire } = decisions[i];
        if (angle !== null) p.steerTo(angle);
        if (!fire || p.segments.length < 2) return;
        const head = p.segments[0];
        const bx = head.x + p.direction.x * cell;
        const by = head.y + p.direction.y * cell;
        if (projectiles.some(q => q.playerId === p.id && (q.x - bx) ** 2 + (q.y - by) ** 2 < cell * cell)) return;
        if (!p.tryShot(now, cfg.shotCooldownMs)) return;
        p.segments.pop();
        p.updateTargets();
        p.stats.shots++;
        const fan = p.useFanShot();
        if (fan) p.stats.fanBursts++;
        const dirs = fan ? fanDirections(p.direction, cfg.fanDegrees) : [p.direction];
        for (const d of dirs) {
          projectiles.push({ id: 's' + shotId++, playerId: p.id, x: head.x + d.x * cell, y: head.y + d.y * cell, direction: { ...d } });
        }
      });

      foods = foods.filter(f => !f.expiresAt || f.expiresAt > now);
      if (timeLeft <= cfg.frenzy.lastSeconds &&
          foods.filter(f => !f.remains).length < frenzyFoodTarget(players.length, cfg.foodExtra, cfg.frenzy.foodBoost)) {
        foods.push(newFood());
      }

      const occupied = (x, y) => foods.some(f => (f.x - x) ** 2 + (f.y - y) ** 2 < (cell / 2) ** 2);
      projectiles = projectiles.filter(q => {
        const r = traceProjectile(q, cfg.projectileCells, { cell, width: w, height: h }, players, cell * HIT_REACH);
        if (r.outcome === 'alive') { q.x = r.x; q.y = r.y; return true; }
        if (r.outcome === 'block' && now >= guardUntil) r.player.useImmunity(now);
        if (r.outcome === 'hit') {
          const { kept, lost } = cutSnake(r.player.segments, cfg.hitDamage);
          foods.push(...dropRemains(lost, now, occupied));
          if (kept.length) {
            r.player.segments = kept;
            r.player.updateTargets();
          } else {
            r.player.eliminate(now);
            r.player.stats.out = 1;
          }
          r.player.stats.lost += lost.length;
          const shooter = byId.get(q.playerId);
          if (shooter !== r.player) { shooter.stats.hits++; shooter.stats.cut += lost.length; }
        }
        return false;
      });

      for (const p of players) {
        if (p.gameover) continue;
        const from = { ...p.segments[0] };
        p.moveLogic();
        const head = p.segments[0];
        const step = { x: head.x - from.x, y: head.y - from.y };
        wrapPoint(head, cell, w, h);
        head.x = Snake.round1(head.x);
        head.y = Snake.round1(head.y);
        const touched = touchedAlong(from, step, consumables, cell * PICKUP_REACH, w, h);
        if (touched.length) {
          const [item] = consumables.splice(touched[0], 1);
          if (item.type === 'fan') { p.giveFanShots(cfg.consumables.fan.shots); p.stats.fans++; }
          else p.addEffect(item.type, cfg.consumables[item.type].duration * 1000, now);
        }
        const reach = cell * (p.hasEffect('bigMouth', now) ? cfg.bigMouthReach : EAT_REACH);
        const eaten = touchedAlong(from, step, foods, reach, w, h).map(i => foods[i]);
        for (const food of eaten) {
          p.EatFood(food.score);
          p.stats.eaten += food.score;
          p.stats.meals++;
          foods.splice(foods.indexOf(food), 1);
          if (!food.remains) foods.push(newFood());
        }
        p.stats.peak = Math.max(p.stats.peak, p.segments.length);
        if (p.track) trackMove(p, foods, cfg);
      }

      if (matchOver(players)) { ending = 'elimination'; break; }
    }

    const { ranking, winners } = matchResult(players);
    return {
      ranking, winners, ticks, ending, seconds: (now - start) / 1000,
      players: players.map(p => ({
        id: p.id, level: p.level, length: p.segments.length, ...p.stats,
        outAt: p.gameover ? (p.eliminatedAt - start) / 1000 : null,   // segundos de partida al quedar fuera
        movement: p.track ? movementStats({
          headings: p.track.headings,
          presses: p.brain.log.map(e => ({ tick: e.tick - p.track.t0 - 1, h: e.h, why: e.why })),
          eaten: p.stats.meals,
          passes: p.track.passes,
          tickMs: gameSpeed
        }) : undefined
      })),
      thinkMs: Number(thinkNs) / 1e6,
      thinkPerTick
    };
  } finally {
    Date.now = realNow;
  }
}

// Anota el rumbo del paso y si pasó de largo su comida: llegó a 2 celdas o menos y se alejó a más
// mientras la comida seguía en el mapa
function trackMove(p, foods, cfg) {
  const track = p.track;
  track.headings.push(headingIndex(p.heading));
  const goal = p.brain.goal;
  const item = goal && goal.item;
  if (!item || !foods.includes(item)) { track.near = null; return; }
  const head = p.segments[0];
  const d = Math.hypot(wrapDelta(item.x - head.x, cfg.canvasWidth), wrapDelta(item.y - head.y, cfg.canvasHeight));
  if (d <= cfg.segmentSize * 2) track.near = item;
  else if (track.near === item) { track.passes++; track.near = null; }
}

function main(argv) {
  const opts = { games: 30, time: DEFAULT_ROUND_TIME, difficulty: 'medium', seed: 1, record: false, curve: 0 };
  const levels = [];
  for (let i = 0; i < argv.length; i++) {
    const name = argv[i].startsWith('--') ? argv[i].slice(2) : null;
    if (name === 'record') opts.record = true;
    else if (name && name in opts) {
      const value = argv[++i];
      opts[name] = name === 'difficulty' ? value : Number(value);
    } else {
      try { parseEntry(argv[i]); } catch (error) { console.error('No entiendo: ' + argv[i]); process.exit(1); }
      levels.push(argv[i]);
    }
  }
  if (opts.curve > 0) return curve(opts);
  if (levels.length < 2) {
    console.error('Uso: node tools/bot-duel.js <nivel|persona:nombre> <...> [--games 30] [--time 60] [--difficulty medium] [--seed 1] [--record]');
    console.error('     node tools/bot-duel.js --curve 40   cuánto le gana cada imitador a cada nivel, uno contra uno');
    process.exit(1);
  }

  // Una partida de calentamiento sin contar: el primer paso de un proceso nuevo incluye la compilación
  playMatch(levels, { seed: opts.seed - 1, time: opts.time, difficulty: opts.difficulty });

  // Cada serpiente de la lista es un competidor; el lugar de salida rota entre partidas
  const rows = levels.map((level, i) => ({ jugador: level + ' #' + (i + 1), ganadas: 0, fuera: 0, largo: 0, pico: 0, comido: 0, disparos: 0, aciertos: 0, cortó: 0, perdió: 0 }));
  const moves = levels.map(() => []);
  const perTick = [];
  let early = 0;
  let seconds = 0;
  for (let g = 0; g < opts.games; g++) {
    const order = levels.map((_, i) => (i + g) % levels.length);
    const match = playMatch(order.map(i => levels[i]), { seed: opts.seed + g, time: opts.time, difficulty: opts.difficulty, record: opts.record });
    match.players.forEach((p, seat) => {
      const row = rows[order[seat]];
      if (match.winners.includes(p.id)) row.ganadas++;
      row.fuera += p.out;
      row.largo += p.length; row.pico += p.peak; row.comido += p.eaten; row.disparos += p.shots;
      row.aciertos += p.hits; row.cortó += p.cut; row.perdió += p.lost;
      if (p.movement) moves[order[seat]].push(p.movement);
    });
    for (const ms of match.thinkPerTick) perTick.push(ms);
    if (match.ending === 'elimination') early++;
    seconds += match.seconds;
  }
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      if (key === 'jugador' || key === 'ganadas' || key === 'fuera') continue;
      row[key] = Math.round(row[key] / opts.games * 10) / 10;
    }
    row.ganadas = `${row.ganadas} de ${opts.games}`;
    row.fuera = `${row.fuera} de ${opts.games}`;
  }
  console.table(rows);
  if (opts.record) {
    // Promedio de cada medida entre las partidas de cada competidor
    console.table(moves.map((list, i) => {
      const mean = key => {
        const values = list.map(m => m[key]).filter(v => v !== null);
        return values.length ? Math.round(10 * values.reduce((a, b) => a + b, 0) / values.length) / 10 : null;
      };
      return {
        jugador: rows[i].jugador, 'giros/s': mean('turnsPerSec'), 'tramo mediano': mean('medianRun'),
        'giros pegados %': mean('shortPct'), 'zigzag %': mean('zigzagPct'), 'zigzag total %': mean('zigzagAllPct'),
        'vueltas/min': mean('loopsPerMin'), 'pasadas c/100': mean('passesPer100')
      };
    }));
  }
  console.log(`Terminan antes de tiempo ${early} de ${opts.games}; duran ${(seconds / opts.games).toFixed(0)} s en promedio.`);
  perTick.sort((a, b) => a - b);
  const avg = perTick.reduce((a, b) => a + b, 0) / perTick.length;
  const p99 = perTick[Math.floor(perTick.length * 0.99)];
  const max = perTick[perTick.length - 1];
  console.log(`Pensar cuesta ${avg.toFixed(2)} ms promedio, ${p99.toFixed(2)} ms p99, ${max.toFixed(2)} ms máximo por paso entre los ${levels.length} bots (en caliente).`);
}

// Cada imitador contra cada nivel, uno contra uno, alternando el lugar de salida: el porcentaje de
// partidas en que el imitador queda entre los ganadores (un empate cuenta)
function curve(opts) {
  const levels = Object.keys(SKILLS);
  const rows = [];
  for (const persona of Object.keys(PERSONAS)) {
    const row = { imitador: persona };
    for (const level of levels) {
      let won = 0;
      for (let g = 0; g < opts.curve; g++) {
        const order = g % 2 ? [level, 'persona:' + persona] : ['persona:' + persona, level];
        const match = playMatch(order, { seed: opts.seed + g, time: opts.time, difficulty: opts.difficulty });
        const me = match.players.find(p => p.level === 'persona:' + persona);
        if (match.winners.includes(me.id)) won++;
      }
      row[level] = Math.round(100 * won / opts.curve) + ' %';
    }
    rows.push(row);
  }
  console.table(rows);
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { playMatch, movementStats, parseEntry, PERSONAS, main };
