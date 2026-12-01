const test = require('node:test');
const assert = require('node:assert/strict');
const Snake = require('../public/snakeClass.js');
const { buildRoomConfig, DEFAULT_ROUND_TIME } = require('../game/difficulty');
const { traceProjectile } = require('../game/projectiles');
const { wrapPoint, touchedAlong } = require('../game/geometry');
const { headingIndex, notches } = require('../game/route');
const { SKILLS, MAX_FIXES, isBotLevel, botLevel, botName, createBrain, stepBot, rayHit, makeRay } = require('../game/bots');
const { playMatch } = require('../tools/bot-duel');

const config = buildRoomConfig('medium', { roundTime: 120 });
const cell = config.segmentSize;

// Generador con semilla, para que cada prueba repita siempre los mismos casos
function seeded(seed) {
  let a = seed;
  return () => { a = (a * 1664525 + 1013904223) % 4294967296; return a / 4294967296; };
}

// Serpiente en línea recta: la cabeza en (x, y), el cuerpo detrás
function snake(id, x, y, length, angle = 0) {
  const s = new Snake(id, id, cell, config.canvasWidth, config.canvasHeight, x, y, 1, 0);
  s.turnRate = config.turnDegrees * Math.PI / 180;
  s.setHeading(angle);
  s.targetHeading = s.heading;
  s.segments = Array.from({ length }, (_, i) => ({ x: x - Math.cos(angle) * cell * i, y: y - Math.sin(angle) * cell * i }));
  s.updateTargets();
  return s;
}

const world = (players, extra = {}) => ({
  players, foods: [], consumables: [], projectiles: [], config, now: 1000000, timeLeft: 60, ...extra
});

// Un bot solo con comida: el paso del servidor reducido a pedir el rumbo, girar, avanzar, envolver
// y comer (la comida comida no vuelve a aparecer)
function run(levelOrSkill, foods, ticks, seed = 1, onStep = null) {
  const me = snake('a', 300, 200, 3);
  const brain = typeof levelOrSkill === 'string'
    ? createBrain(levelOrSkill, seeded(seed))
    : createBrain('extreme', seeded(seed), levelOrSkill);
  brain.log = [];
  const t0 = brain.tick;
  const headings = [];
  const eaten = [];
  let now = 1000000;
  for (let n = 1; n <= ticks; n++) {
    now += config.gameSpeed;
    const { angle } = stepBot(brain, me, world([me], { foods, now }));
    if (angle !== null) me.steerTo(angle);
    const from = { ...me.segments[0] };
    me.moveLogic();
    const head = me.segments[0];
    const step = { x: head.x - from.x, y: head.y - from.y };
    wrapPoint(head, cell, config.canvasWidth, config.canvasHeight);
    head.x = Snake.round1(head.x);
    head.y = Snake.round1(head.y);
    const touched = touchedAlong(from, step, foods, cell * 0.85, config.canvasWidth, config.canvasHeight);
    for (const i of touched.sort((a, b) => b - a)) eaten.push({ tick: n, food: foods.splice(i, 1)[0] });
    headings.push(headingIndex(me.heading));
    if (onStep) onStep(brain);
  }
  return { brain, me, t0, headings, eaten };
}

// El mayor giro neto, en muescas de 45°, dentro de una ventana de pasos
function maxNetTurn(headings, window = 30) {
  let max = 0;
  for (let i = 0; i < headings.length; i++) {
    let acc = 0;
    for (let k = i + 1; k < Math.min(headings.length, i + 1 + window); k++) {
      acc += notches(headings[k - 1], headings[k]);
      max = Math.max(max, Math.abs(acc));
    }
  }
  return max;
}

test('niveles: los cuatro existen y lo desconocido cae en medio', () => {
  assert.deepEqual(Object.keys(SKILLS), ['easy', 'medium', 'hard', 'extreme']);
  assert.equal(botLevel('extreme'), 'extreme');
  for (const bad of [undefined, null, 'imposible', 'toString', 4, {}]) {
    assert.equal(isBotLevel(bad), false);
    assert.equal(botLevel(bad), 'medium');
  }
});

test('nombres: nunca repite uno que ya está en la sala', () => {
  const taken = ['vega'];
  for (let i = 0; i < 40; i++) {
    const name = botName(taken);
    assert.ok(!taken.some(t => t.toLowerCase() === name.toLowerCase()), name);
    taken.push(name);
  }
});

// La cuenta de rayHit contra lo que pasa de verdad, paso a paso como en el servidor
test('predice el segmento que toca un disparo contra una serpiente que sigue derecho', () => {
  const rng = seeded(7);
  const bounds = { cell, width: config.canvasWidth, height: config.canvasHeight };
  let hits = 0;
  let exact = 0;
  for (let n = 0; n < 400; n++) {
    const angle = rng() * Math.PI * 2;
    const rival = snake('b', 250 + rng() * 260, 150 + rng() * 130, 12, angle);
    const from = { x: 40 + rng() * 680, y: 40 + rng() * 350 };
    const at = rival.segments[Math.floor(rng() * 8)];
    const aim = Math.atan2(at.y - from.y, at.x - from.x);
    const direction = { x: Math.cos(aim), y: Math.sin(aim) };
    const ahead = Array.from({ length: 10 }, (_, j) => ({
      x: rival.segments[0].x + Math.cos(angle) * cell * (j + 1), y: rival.segments[0].y + Math.sin(angle) * cell * (j + 1)
    }));
    const ctx = { speed: config.projectileCells * cell, radius: cell * 0.7 };
    const predicted = rayHit(makeRay(from.x, from.y, direction, config), rival.segments, ahead, ctx);

    const shot = { ...from, direction };
    let real = null;
    for (let s = 0; s < 25 && !real; s++) {
      const r = traceProjectile(shot, config.projectileCells, bounds, [rival], cell * 0.7);
      if (r.outcome === 'alive') { shot.x = r.x; shot.y = r.y; rival.moveLogic(); } else real = r;
    }
    if (real.outcome !== 'hit') { if (!predicted) exact++; hits++; continue; }
    hits++;
    if (predicted && Math.abs(predicted.index - real.segmentIndex) <= 1) exact++;
  }
  assert.ok(exact / hits > 0.95, `acertó ${exact} de ${hits}`);
});

// Corre n pasos del bot sobre un mundo quieto -> { fireTick, presses }, con los pasos contados desde 1
function decisions(levelOrSkill, me, w, n) {
  const brain = typeof levelOrSkill === 'string'
    ? createBrain(levelOrSkill, seeded(1))
    : createBrain('extreme', seeded(1), levelOrSkill);
  brain.log = [];
  const t0 = brain.tick;
  let fireTick = Infinity;
  for (let k = 1; k <= n; k++) if (stepBot(brain, me, w).fire && fireTick === Infinity) fireTick = k;
  return { fireTick, presses: brain.log.map(p => ({ ...p, tick: p.tick - t0 })), brain };
}

test('dispara a un rival que le cruza la línea', () => {
  const me = snake('a', 120, 200, 6);
  const rival = snake('b', 300, 150, 20, -Math.PI / 2);   // sube: su cuerpo cruza la línea de tiro
  const { fireTick } = decisions('extreme', me, world([me, rival]), 8);
  assert.ok(fireTick <= SKILLS.extreme.delay + 2, String(fireTick));
});

test('no dispara si no hay a quién, si no lo vale o si no puede', () => {
  const me = snake('a', 120, 200, 6);
  const far = snake('b', 300, 400, 20, 0);
  assert.equal(decisions({ ...SKILLS.extreme, aim: 0 }, me, world([me, far]), 8).fireTick, Infinity);

  const shielded = snake('b', 300, 182, 4, -Math.PI / 2);
  shielded.addEffect('immunity', 5000, 1000000);
  assert.equal(decisions('extreme', me, world([me, shielded]), 8).fireTick, Infinity);

  const single = snake('c', 120, 200, 1);
  const target = snake('b', 300, 150, 20, -Math.PI / 2);
  assert.equal(decisions('extreme', single, world([single, target]), 8).fireTick, Infinity);

  me.lastShotAt = 1000000 - 50;   // dentro de la pausa entre tiros
  assert.equal(decisions('extreme', me, world([me, target]), 8).fireTick, Infinity);
});

test('apunta girando: aprieta el rumbo del rival y dispara cuando queda en línea', () => {
  const me = snake('a', 300, 200, 8);
  const rival = snake('b', 250, 320, 14, Math.PI);   // va a la izquierda; su cuerpo, de x = 250 a 406
  const { presses, fireTick } = decisions('extreme', me, world([me, rival]), 14);
  const aim = presses.find(p => p.why === 'aim');
  assert.ok(aim && aim.h === 2, JSON.stringify(presses));
  assert.ok(fireTick >= aim.tick + 2 && fireTick < Infinity, `apretó en ${aim.tick}, disparó en ${fireTick}`);
});

test('no gira para apuntar para el otro lado justo después de doblar', () => {
  // Como 'apunta girando', pero acaba de doblar a la izquierda: apuntar pide doblar a la derecha
  const me = snake('a', 300, 200, 8);
  const rival = snake('b', 250, 320, 14, Math.PI);
  const brain = createBrain('extreme', seeded(1));
  brain.log = [];
  brain.turnSign = -1;
  brain.turnEndAt = brain.tick + 3;
  // Mientras apuntar sea volver enseguida (la flecha caería a menos de 4 pasos del fin del giro)
  for (let n = 0; n < 2; n++) stepBot(brain, me, world([me, rival]));
  const aimed = [...brain.log, ...brain.presses].filter(p => p.why === 'aim');
  assert.deepEqual(aimed, []);
});

test('entre uno que puede eliminar y uno largo, igual de a mano, apunta al que elimina', () => {
  // Los dos vienen hacia la izquierda, uno arriba y otro abajo de su línea, a la misma distancia
  const me = snake('a', 300, 216, 8);
  const aimAt = (short, long) => {
    const { presses } = decisions('extreme', me, world([me, short, long]), 10);
    const aim = presses.find(p => p.why === 'aim');
    return aim ? aim.h : null;
  };
  assert.equal(aimAt(snake('b', 420, 150, 3, Math.PI), snake('c', 420, 282, 20, Math.PI)), 7);
  assert.equal(aimAt(snake('b', 420, 282, 3, Math.PI), snake('c', 420, 150, 20, Math.PI)), 1);
});

test('esquiva un tiro a la cabeza si tiene la flecha libre', () => {
  const me = snake('a', 300, 200, 10);
  const foods = [{ x: 420, y: 200, score: 5 }];
  // Viene de arriba hacia donde va a estar la cabeza dentro de 5 pasos
  const projectiles = [{ id: 'p', playerId: 'b', x: 360, y: 20, direction: { x: 0, y: 1 } }];
  const { presses } = decisions('extreme', me, world([me], { foods, projectiles }), 6);
  assert.ok(presses.some(p => p.why === 'dodge'), JSON.stringify(presses));
  const calm = decisions('extreme', me, world([me], { foods }), 6);
  assert.ok(!calm.presses.some(p => p.why === 'dodge'));
});

test('si acaba de apretar, no esquiva antes de pressGap', () => {
  const me = snake('a', 300, 200, 10);
  const foods = [{ x: 420, y: 200, score: 5 }];
  const projectiles = [{ id: 'p', playerId: 'b', x: 360, y: 20, direction: { x: 0, y: 1 } }];
  const brain = createBrain('extreme', seeded(1));
  brain.log = [];
  const pressedAt = brain.tick + 1;
  brain.presses.push({ at: pressedAt, h: 0, why: 'route' });
  for (let n = 0; n < 8; n++) stepBot(brain, me, world([me], { foods, projectiles }));
  const dodges = brain.log.filter(p => p.why === 'dodge');
  for (const d of dodges) assert.ok(d.tick >= pressedAt + SKILLS.extreme.pressGap, JSON.stringify(brain.log));
});

test('prefiere al rival que puede rematar en pocos impactos', () => {
  // Corto (6: dos impactos) arriba y largo (30) abajo, los dos hacia la izquierda, a la misma distancia
  const me = snake('a', 300, 216, 20);
  const aimAt = (a, b) => {
    const { presses } = decisions('extreme', me, world([me, a, b]), 10);
    const aim = presses.find(p => p.why === 'aim');
    return aim ? aim.h : null;
  };
  assert.equal(aimAt(snake('b', 420, 150, 6, Math.PI), snake('c', 420, 282, 30, Math.PI)), 7);
  assert.equal(aimAt(snake('b', 420, 282, 6, Math.PI), snake('c', 420, 150, 30, Math.PI)), 1);
});

test('con más agresividad, tira donde antes no', () => {
  const me = snake('a', 120, 200, 6);
  const rival = snake('b', 300, 150, 20, -Math.PI / 2);
  const calm = { ...SKILLS.extreme, minShot: 6, aggression: 1 };
  const eager = { ...SKILLS.extreme, minShot: 6, aggression: 3 };
  assert.equal(decisions(calm, me, world([me, rival]), 8).fireTick, Infinity);
  assert.ok(decisions(eager, me, world([me, rival]), 8).fireTick < Infinity);
});

test('el que caza persigue a un rival que puede rematar en lugar de ir a una comida lejana', () => {
  const me = snake('a', 300, 200, 20);
  const rival = snake('b', 420, 330, 6, Math.PI);   // corto: lo deja fuera en dos impactos
  const foods = [{ x: 700, y: 100, score: 3 }];
  const goalOf = skill => {
    const brain = createBrain('extreme', seeded(2), skill);
    for (let n = 0; n < 8 && !brain.goal; n++) stepBot(brain, me, world([me, rival], { foods }));
    return brain.goal;
  };
  const hunter = goalOf({ ...SKILLS.extreme, hunt: 1, hesitate: 0, notice: 0 });
  assert.ok(hunter && hunter.hunt === rival, JSON.stringify(hunter && { x: hunter.x, y: hunter.y }));
  const eater = goalOf({ ...SKILLS.extreme, hunt: 0, hesitate: 0, notice: 0 });
  assert.equal(eater && eater.item, foods[0]);
});

test('solo pide los ocho rumbos y nunca aprieta antes de pressGap', () => {
  for (const level of Object.keys(SKILLS)) {
    const foods = Array.from({ length: 20 }, (_, i) => ({ x: (i * 157) % 760, y: (i * 89) % 420, score: 1 }));
    const { brain } = run(level, foods, 900, 4);
    assert.ok(brain.log.length > 10, `${level}: ${brain.log.length} pulsaciones`);
    for (let i = 1; i < brain.log.length; i++) {
      assert.ok(brain.log[i].tick - brain.log[i - 1].tick >= SKILLS[level].pressGap, level);
    }
    for (const p of brain.log) assert.ok(Number.isInteger(p.h) && p.h >= 0 && p.h < 8, level);
  }
});

test('va a la comida más cercana y la come', () => {
  const near = { x: 300, y: 320, score: 3 };
  const { eaten } = run('extreme', [near, { x: 700, y: 200, score: 3 }], 30);
  assert.equal(eaten[0].food, near);
  // Sin vueltas: lo que tarda en llegar, más notarla y decidirse
  const extra = SKILLS.extreme.notice + Math.ceil(SKILLS.extreme.hesitate * 1.5);
  assert.ok(eaten[0].tick <= 18 + extra, String(eaten[0].tick));
});

test('llega a una comida fuera de sus líneas sin dar vueltas', () => {
  const { eaten, headings } = run('hard', [{ x: 420, y: 290, score: 3 }], 60);
  assert.equal(eaten.length, 1);
  assert.ok(maxNetTurn(headings) < 8, String(maxNetTurn(headings)));
});

test('comida pegada al costado: la alcanza con una sola vuelta', () => {
  const { eaten, headings } = run('extreme', [{ x: 312, y: 218, score: 3 }], 40);
  assert.equal(eaten.length, 1);
  assert.ok(maxNetTurn(headings) <= 9, String(maxNetTurn(headings)));
});

test('prefiere la comida de adelante a una apenas más cerca que pide girar', () => {
  const ahead = { x: 408, y: 200, score: 3 };   // 9 pasos derecho
  const side = { x: 351, y: 251, score: 3 };    // unos 6 pasos en diagonal, girando 45°
  const { eaten } = run('extreme', [ahead, side], 14);
  assert.equal(eaten[0] && eaten[0].food, ahead);
});

test('no vuelve para el otro lado justo después de girar si tiene otra opción', () => {
  // Acaba de girar a la izquierda: entre una comida que pide volver a la derecha y otra apenas más
  // lejos que sigue para el mismo lado, va a la segunda
  const me = snake('a', 300, 200, 3);
  const brain = createBrain('extreme', seeded(3), { ...SKILLS.extreme, hesitate: 0, notice: 0 });
  brain.turnSign = -1;
  brain.turnEndAt = brain.tick + 1;
  const right = { x: 351, y: 251, score: 3 };   // ↘, unos 6 pasos
  const left = { x: 359.5, y: 140.5, score: 3 }; // ↗, unos 7 pasos
  const foods = [right, left];
  for (let n = 0; n < 4 && !brain.goal; n++) stepBot(brain, me, world([me], { foods }));
  assert.equal(brain.goal && brain.goal.item, left);
});

// Hasta que el bot elige objetivo (o se acaban los pasos) -> el objetivo
function firstGoal(skill, foods, ticks = 20) {
  const me = snake('a', 300, 200, 3);
  const brain = createBrain('extreme', seeded(1), skill);
  for (let n = 0; n < ticks && !brain.goal; n++) stepBot(brain, me, world([me], { foods }));
  return brain.goal && brain.goal.item;
}

test('no ve la comida fuera de su radio si hay otra adentro', () => {
  const far = { x: 600, y: 200, score: 5 };   // 300 px adelante, grande
  const near = { x: 300, y: 290, score: 1 };  // 90 px al costado, chica
  assert.equal(firstGoal({ ...SKILLS.extreme, sight: Infinity, notice: 0 }, [far, near]), far);
  assert.equal(firstGoal({ ...SKILLS.extreme, sight: 150, notice: 0 }, [far, near]), near);
});

test('sin nada a la vista, igual va a la más cercana', () => {
  const a = { x: 600, y: 200, score: 2 };
  const b = { x: 100, y: 400, score: 2 };
  assert.equal(firstGoal({ ...SKILLS.extreme, sight: 50, notice: 0 }, [a, b]), a);
});

test('una comida nueva recién cuenta después de notice pasos', () => {
  const skill = { ...SKILLS.extreme, sight: Infinity, notice: 6 };
  const me = snake('a', 300, 200, 3);
  const brain = createBrain('extreme', seeded(1), skill);
  const far = { x: 700, y: 200, score: 2 };
  const foods = [far];
  for (let n = 0; n < 12; n++) stepBot(brain, me, world([me], { foods }));
  assert.equal(brain.goal && brain.goal.item, far);
  const fresh = { x: 360, y: 200, score: 5 };   // adelante, cerca y grande
  foods.push(fresh);
  const appeared = brain.tick;
  let switched = null;
  for (let n = 0; n < 30 && switched === null; n++) {
    stepBot(brain, me, world([me], { foods }));
    if (brain.goal && brain.goal.item === fresh) switched = brain.tick;
  }
  assert.ok(switched !== null, 'nunca la tomó');
  assert.ok(switched - appeared >= skill.notice, `la tomó ${switched - appeared} pasos después de aparecer`);
});

test('con hesitate, la primera flecha de un objetivo nuevo sale más tarde', () => {
  const first = skill => {
    const { brain, t0 } = run(skill, [{ x: 300, y: 320, score: 3 }], 40);
    return brain.log.length ? brain.log[0].tick - t0 : Infinity;
  };
  const quick = first({ ...SKILLS.extreme, hesitate: 0 });
  const slow = first({ ...SKILLS.extreme, hesitate: 10 });
  assert.ok(slow >= quick + 5, `sin dudar ${quick}, dudando ${slow}`);
});

test('si se comen su comida, deja de ir hacia ella', () => {
  const me = snake('a', 300, 200, 3);
  const brain = createBrain('medium', seeded(2));
  brain.log = [];
  const A = { x: 300, y: 320, score: 3 };
  const B = { x: 650, y: 100, score: 3 };
  const foods = [A, B];
  for (let n = 0; n < 20 && !(brain.goal && brain.goal.item === A); n++) stepBot(brain, me, world([me], { foods }));
  assert.equal(brain.goal && brain.goal.item, A);
  foods.splice(0, 1);
  const since = brain.log.length;
  for (let n = 0; n < SKILLS.medium.thinkEvery + SKILLS.medium.delay + 1; n++) stepBot(brain, me, world([me], { foods }));
  assert.equal(brain.goal && brain.goal.item, B);
  assert.ok(brain.log.slice(since).every(p => p.why !== 'fix'));
});

test('nota antes de llegar que va a errar por una fila y corrige con un toque', () => {
  const me = snake('a', 300, 200, 3);
  const brain = createBrain('extreme', seeded(4));
  brain.log = [];
  const food = { x: 420, y: 214, score: 3 };   // la línea recta le pasa a 14 px (alcanza 10,2)
  brain.goal = { item: food, x: food.x, y: food.y, reach: cell * 0.85, value: 3, contactAt: brain.tick + 30, fixes: 0 };
  brain.reviewAt = brain.tick + 30;
  for (let n = 0; n < 12; n++) stepBot(brain, me, world([me], { foods: [food] }));
  const fix = brain.log.find(p => p.why === 'fix');
  assert.ok(fix, JSON.stringify(brain.log));
  assert.ok(Math.abs(notches(0, fix.h)) <= 2, String(fix.h));
});

test('si se comen su comida mientras reacciona, no sigue girando hacia ese lugar', () => {
  for (const level of ['easy', 'medium']) {
    const A = { x: 420, y: 330, score: 3 };   // fuera de su línea: pide flechas
    const B = { x: 120, y: 80, score: 3 };
    const foods = [A, B];
    let vanishedAt = null;
    let pending = [];
    const { brain } = run(level, foods, 120, 2, b => {
      if (vanishedAt === null && b.goal && b.goal.item === A && b.presses.length) {
        pending = b.presses.map(p => ({ at: p.at, h: p.h }));
        foods.splice(foods.indexOf(A), 1);   // alguien se la come
        vanishedAt = b.tick;
      }
    });
    assert.ok(vanishedAt !== null, `${level}: nunca fue hacia A con flechas pendientes`);
    // Lo que ya tenía en marcha puede correr hasta que reacciona; después, nada de lo viejo
    const limit = vanishedAt + SKILLS[level].delay + SKILLS[level].thinkEvery;
    const stale = brain.log.filter(e => e.tick > limit && pending.some(p => p.at === e.tick && p.h === e.h));
    assert.deepEqual(stale, [], `${level}: flechas hacia A después de reaccionar`);
  }
});

test('con mucho error al apretar, corrige como mucho MAX_FIXES veces la misma comida', () => {
  // Una corrección puede tener más de una flecha: se cuentan las correcciones del objetivo
  const skill = { ...SKILLS.extreme, pressError: 4 };
  let corrected = 0;
  for (let seed = 1; seed <= 30; seed++) {
    let most = 0;
    run(skill, [{ x: 520, y: 330, score: 3 }], 120, seed, brain => {
      if (brain.goal) most = Math.max(most, brain.goal.fixes);
    });
    assert.ok(most <= MAX_FIXES, `semilla ${seed}: ${most} correcciones`);
    if (most > 0) corrected++;
  }
  assert.ok(corrected > 0, 'ninguna semilla tuvo que corregir');
});

test('reacción: la primera flecha sale recién después de delay', () => {
  const first = level => {
    const { brain, t0 } = run(level, [{ x: 300, y: 320, score: 3 }], 60);
    return brain.log[0].tick - t0;
  };
  for (const level of Object.keys(SKILLS)) assert.ok(first(level) > SKILLS[level].delay, level);
  assert.ok(first('easy') > first('extreme'));
});

test('una serpiente sin segmentos no decide ni rompe', () => {
  const me = snake('a', 300, 200, 3);
  me.segments = [];
  const brain = createBrain('extreme', seeded(1));
  assert.deepEqual(stepBot(brain, me, world([me], { foods: [{ x: 1, y: 1, score: 1 }] })), { angle: null, fire: false });
});

test('decidir no modifica el mundo', () => {
  const me = snake('a', 120, 200, 6);
  const rival = snake('b', 300, 150, 20, -Math.PI / 2);
  const w = world([me, rival], {
    foods: [{ x: 300, y: 320, score: 3 }], consumables: [{ id: 'c', type: 'fan', x: 60, y: 60 }],
    projectiles: [{ id: 'p', playerId: 'b', x: 360, y: 20, direction: { x: 0, y: 1 } }]
  });
  const before = JSON.stringify(w);
  for (const level of Object.keys(SKILLS)) {
    const brain = createBrain(level, seeded(5));
    for (let n = 0; n < 12; n++) stepBot(brain, me, w);
  }
  assert.equal(JSON.stringify(w), before);
});

// Partidas enteras, del largo de una partida de verdad
test('cada nivel le gana al anterior casi siempre', () => {
  const order = ['easy', 'medium', 'hard', 'extreme'];
  for (let i = 1; i < order.length; i++) {
    let won = 0;
    for (let g = 0; g < 12; g++) {
      const levels = g % 2 ? [order[i], order[i - 1]] : [order[i - 1], order[i]];
      const { players, winners } = playMatch(levels, { seed: 40 + g, time: DEFAULT_ROUND_TIME });
      // Gana la última en pie o, si se acaba el tiempo, la más larga (un empate no cuenta)
      const strong = players.find(p => p.level === order[i]).id;
      if (winners.length === 1 && winners[0] === strong) won++;
    }
    // Dos tercios: con 40 partidas el extremo le gana al difícil 33 (6 partidas eran poca muestra)
    assert.ok(won >= 8, `${order[i]} le ganó a ${order[i - 1]} ${won} de 12`);
  }
});

test('el extremo le gana al difícil sin barrerlo en segundos', () => {
  let seconds = 0;
  for (let g = 0; g < 6; g++) {
    const levels = g % 2 ? ['extreme', 'hard'] : ['hard', 'extreme'];
    seconds += playMatch(levels, { seed: 300 + g, time: 60 }).seconds;
  }
  assert.ok(seconds / 6 >= 15, `las partidas duran ${(seconds / 6).toFixed(1)} s en promedio`);
});

test('con el abanico salen como mucho 3 ráfagas por cada uno que se toma', () => {
  let fans = 0;
  for (let g = 0; g < 4; g++) {
    const { players } = playMatch(['hard', 'hard', 'hard', 'hard'], { seed: 90 + g, time: 60 });
    for (const p of players) {
      assert.ok(p.fanBursts <= 3 * p.fans, `${p.id}: ${p.fanBursts} ráfagas con ${p.fans} abanicos`);
      fans += p.fans;
    }
  }
  assert.ok(fans > 0, 'nadie tomó un abanico');
});

test('durante el escudo al nacer nadie queda fuera', () => {
  const guard = config.spawnShield;
  for (let g = 0; g < 8; g++) {
    const { players } = playMatch(['extreme', 'hard', 'hard'], { seed: 70 + g, time: 20 });
    for (const p of players) if (p.outAt !== null) assert.ok(p.outAt >= guard, `${p.level} quedó fuera a los ${p.outAt} s`);
  }
});

test('la misma semilla repite la misma partida', () => {
  const play = () => playMatch(['extreme', 'hard', 'easy'], { seed: 9, time: 20 }).ranking;
  assert.deepEqual(play(), play());
});
