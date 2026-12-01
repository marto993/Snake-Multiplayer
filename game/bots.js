/*
 * Bots: juegan como una persona con flechas (docs/GAMEPLAY_SPEC.md, etapa 6). Tienen dos capas:
 * - qué quieren: qué comida, a quién tirarle, qué esquivar, con lo mismo que ve un jugador en
 *   pantalla (posiciones, rumbos y efectos; no el rumbo que pidió cada rival);
 * - cómo aprietan: un plan de teclas. Planean un camino de tramos rectos desde donde va a estar su
 *   cabeza cuando el plan empiece a correr (game/route.js), aprietan cada flecha con su error de
 *   tiempo y no aprietan dos flechas más seguido que lo que da un dedo (pressGap).
 * No vuelven a decidir en cada paso: lo hacen cuando pasa algo (desaparece su objetivo, erran el
 * contacto, aparece algo mejor). Juegan con las mismas reglas: el giro, la pausa entre tiros y el
 * costo de disparar los sigue aplicando el servidor.
 * No modifica el mundo: el game loop aplica la decisión. Lo único que cambia es la memoria del bot.
 */
'use strict';

const { wrapDelta } = require('./geometry');
const { fanDirections } = require('./projectiles');
const {
  UNIT, HEADINGS, headingAngle, headingIndex, notches, step, stateOf, createRoute, solveRoute, routeTicks,
  straightTicks, octile
} = require('./route');

// Alcances del servidor (index.js), en celdas: los bots cuentan con los mismos
const EAT_REACH = 0.85;
const PICKUP_REACH = 0.9;
const HIT_REACH = 0.7;

// delay: pasos que tarda en reaccionar a lo que pasa afuera (un paso son 60 a 70 ms; una persona
//   tarda unos 250 ms)
// thinkEvery: cada cuántos pasos revisa si pasó algo que lo obligue a decidir
// sight: radio alrededor de la cabeza dentro del cual mira la comida (px); si no hay nada, mira
//   las más cercanas
// notice: pasos que tarda en notar una comida o un consumible nuevo (también los restos)
// hesitate: pasos que tarda, en promedio, en arrancar hacia un objetivo nuevo (elegir lleva tiempo)
// pressError: desvío típico del momento en que aprieta cada flecha, en pasos
// pressGap: pausa mínima entre dos flechas, en pasos (el límite de un dedo; no cuenta para disparar)
// aimError: desvío típico del momento en que dispara, en pasos
// depth / width: cuántas comidas encadena al planear y entre cuántas elige en cada eslabón
// foodNoise: cuánto se equivoca al valorar la comida (0 = nada)
// contest: deja la comida a la que un rival llega antes
// aggression: cuánto valen disparar y apuntar frente a comer (1 = lo que cortan; más, tira más)
// hunt: cuánto le interesa perseguir a un rival para tirarle (0 = nunca; compite con la comida)
// aim: gira a propósito para disparar (0 = solo dispara a lo que le queda enfrente)
// range: hasta qué distancia dispara (px)
// minShot: ganancia mínima esperada para disparar, en segmentos
// shotPause: pausa mínima propia entre tiros (ms), además de la del servidor
// fireChance: probabilidad de animarse a un disparo que le conviene
// powers: cuánto le interesan los consumibles
// dodge: probabilidad de esquivar un disparo que ve venir
// breakShield: gasta un disparo en romper un escudo si el corte siguiente lo vale
const SKILLS = {
  easy: {
    thinkEvery: 4, delay: 6, sight: 160, notice: 8, hesitate: 14, pressError: 1.5, pressGap: 6, aimError: 2, depth: 1, width: 6, foodNoise: 0.9,
    contest: false, aggression: 1, hunt: 0, aim: 0, range: 150, minShot: 2, shotPause: 2000, fireChance: 0.2,
    powers: 0.1, dodge: 0, breakShield: false
  },
  medium: {
    thinkEvery: 2, delay: 4, sight: 200, notice: 6, hesitate: 10, pressError: 0.8, pressGap: 4, aimError: 1.2, depth: 3, width: 7, foodNoise: 0.2,
    contest: true, aggression: 1, hunt: 0, aim: 0.5, range: 380, minShot: 2.5, shotPause: 500, fireChance: 0.8,
    powers: 1, dodge: 0.4, breakShield: false
  },
  hard: {
    thinkEvery: 2, delay: 3, sight: 260, notice: 4, hesitate: 5, pressError: 0.6, pressGap: 4, aimError: 0.7, depth: 3, width: 7, foodNoise: 0.15,
    contest: true, aggression: 1, hunt: 0.3, aim: 0.55, range: 380, minShot: 2.5, shotPause: 400, fireChance: 0.85,
    powers: 1, dodge: 0.4, breakShield: false
  },
  extreme: {
    thinkEvery: 1, delay: 2, sight: 340, notice: 2, hesitate: 3, pressError: 0.3, pressGap: 3, aimError: 0.3, depth: 4, width: 8, foodNoise: 0,
    contest: true, aggression: 1, hunt: 0.8, aim: 0.7, range: 900, minShot: 2.5, shotPause: 400, fireChance: 1,
    powers: 1, dodge: 1, breakShield: true
  }
};

const DEFAULT_LEVEL = 'medium';
const DISCOUNT = 0.965;         // por paso: un punto a 20 pasos (1,3 s) vale la mitad que uno ya
const PLAN_TICKS = 8;           // cada cuántos pasos revisa si hay una comida claramente mejor
const SWITCH_MARGIN = 1.3;      // cuánto más tiene que valer otra comida para cambiar de objetivo
const MISS_SLACK = 1;           // pasos de gracia después del contacto planeado antes de corregir
const MAX_FIXES = 2;            // correcciones seguidas a un mismo objetivo antes de abandonarlo
const FIX_MAX_NOTCHES = 2;      // una corrección gira como mucho 90°: si le quedó más atrás, la deja
const MAX_FOOD_CANDIDATES = 12; // comidas que pasan del prefiltro al cálculo de caminos
const MIN_TARGETS = 3;          // sin nada a la vista, mira las tantas más cercanas
// Una persona prefiere lo que tiene adelante: cada muesca de 45° que hay que girar para llegar a un
// objetivo le baja el valor por este factor (0,85 equivale a unos 4,5 pasos más de distancia)
const TURN_KEEP = 0.85;
// Y no da vueltas: un objetivo que la haría completar LOOP_NOTCHES muescas (225°) hacia el mismo lado
// en los últimos LOOP_WINDOW pasos vale este factor menos. Sin esto, con la arena llena de comida,
// el bot barría círculos comiendo lo que tenía alrededor.
const LOOP_KEEP = 0.15;
const LOOP_NOTCHES = 5;
const LOOP_WINDOW = 30;
// Y evita volver para el otro lado justo después de girar (girar 45° para comer algo y enseguida
// volver es el cambio de carril que, repetido, traza ángulos que con flechas no salen): un objetivo
// que pide eso vale este factor menos
const REVERSE_KEEP = 0.15;
const REVERSE_TICKS = 4;
const LOOK_AHEAD = 10;          // pasos que mira hacia adelante al apuntar (rivales derecho) y al esquivar
const MAX_THREATS = 4;          // tiros que considera al esquivar: los más cercanos
// Eliminación (docs/GAMEPLAY_SPEC.md, etapa 5), en segmentos: dejar fuera a un rival saca a un
// competidor de la partida; quedar fuera es lo peor que puede pasar
const KILL_VALUE = 8;
const DEATH_COST = 20;
// Rematar: un rival al que le faltan hasta FINISH_HITS impactos para quedar fuera vale parte de
// KILL_VALUE, más cuantos menos falten (todo, si falta uno). Concentra el fuego en el golpeado.
const FINISH_HITS = 4;
// Pegarle al que va primero (el más largo) vale este factor más
const LEADER_BONUS = 1.5;
// Perseguir: va a donde va a estar la cabeza del rival (a mitad de camino), hasta quedar a HUNT_REACH
// celdas, y desde ahí apunta como siempre. Una persecución vale como HUNT_SHOTS impactos.
const HUNT_REACH = 4;
const HUNT_SHOTS = 2;
// Si mi cuerpo está en la línea más allá del blanco (la cola que todavía no cruzó un portal queda
// adelante, en la misma fila), un tiro que le erra me da a mí: probabilidad de que eso pase
const MISS_RISK = 0.5;

// Estrellas de hasta 8 letras, para que entren en la lista de la sala junto al selector de nivel
const STAR_NAMES = [
  'Vega', 'Sirio', 'Rigel', 'Altair', 'Deneb', 'Antares', 'Mira', 'Polaris', 'Capella', 'Régulo',
  'Espiga', 'Arturo', 'Canopo', 'Procyon', 'Adhara', 'Alnitak', 'Shaula', 'Hadar'
];

function isBotLevel(level) {
  return typeof level === 'string' && Object.prototype.hasOwnProperty.call(SKILLS, level);
}

function botLevel(level) {
  return isBotLevel(level) ? level : DEFAULT_LEVEL;
}

// Un nombre de estrella que nadie use en la sala
function botName(taken, rng = Math.random) {
  const used = new Set(taken.map(name => String(name).toLowerCase()));
  const free = STAR_NAMES.filter(name => !used.has(name.toLowerCase()));
  if (free.length) return free[Math.floor(rng() * free.length)];
  for (let n = 2; ; n++) {
    const name = `${STAR_NAMES[n % STAR_NAMES.length]} ${n}`;
    if (!used.has(name.toLowerCase())) return name;
  }
}

// Memoria de un bot: se crea de nuevo al empezar cada partida. skill: los valores de un nivel de
// SKILLS u otros con los mismos campos (los imitadores de tools/bot-duel.js)
function createBrain(level, rng = Math.random, skill = SKILLS[botLevel(level)]) {
  return {
    level: botLevel(level),
    skill,
    rng,
    tick: Math.floor(rng() * PLAN_TICKS),  // desfasa las revisiones de los bots de una sala
    presses: [],                  // flechas programadas: { at, h, why }, por paso del bot
    lastDoneAt: -Infinity,        // paso de la última flecha apretada
    turns: [],                    // giros de las flechas apretadas: { tick, notches } (los últimos LOOP_WINDOW pasos)
    turnSign: 0,                  // hacia dónde giró la última flecha (1 derecha, -1 izquierda)
    turnEndAt: -Infinity,         // paso en que termina ese giro
    askedNow: 0,                  // rumbo que tiene pedido la serpiente ahora
    fireAt: Infinity,             // paso del disparo programado
    resumeAt: 0,                  // apuntando: hasta este paso no toca las flechas; después elige de nuevo
    goal: null,                   // { item, x, y, reach, value, contactAt, fixes, onLine }
    reviewAt: 0,
    skipItem: null,               // objetivo abandonado tras errarlo varias veces
    skipUntil: 0,
    lastShotAt: -Infinity,
    seenShots: new Map(),         // disparo -> si decidió esquivarlo
    foodBias: new Map(),          // comida -> error con que la valora (no cambia en cada paso)
    seenFood: new Map(),          // comida o consumible -> paso en que lo vio por primera vez
    foodBiasUntil: 0,
    log: null,                    // si es un arreglo, cada flecha apretada agrega { tick, h, why }
    // Objetos de trabajo, para no crear memoria en cada paso
    decision: { angle: null, fire: false },
    self: { x: 0, y: 0, h: 0, t: 0 },
    route: createRoute(),
    limits: { earliest: 0, gap: 1 },
    aimState: { x: 0, y: 0, h: 0, t: 0 },
    aimRoute: createRoute(),
    ahead: new Map(),             // rival -> sus próximas cabezas si sigue derecho (LOOK_AHEAD puntos)
    boxes: new Map(),             // rival -> caja de su cuerpo y esas cabezas
    heads: Array.from({ length: LOOK_AHEAD }, () => ({ x: 0, y: 0 })),   // mis próximas cabezas, al esquivar
    threats: []
  };
}

// Un paso del bot -> { angle, fire }. angle: rumbo a pedir (uno de los ocho), o null si sigue igual.
// Lo que devuelve en el paso T lo aplica el servidor al movimiento de ese mismo paso.
// world: { players, foods, consumables, projectiles, config, now, timeLeft }
function stepBot(brain, me, world) {
  brain.tick++;
  const decision = brain.decision;
  decision.angle = null;
  decision.fire = false;
  if (!me.segments || me.segments.length === 0) return decision;
  if (brain.tick % brain.skill.thinkEvery === 0) think(brain, me, world);

  const presses = brain.presses;
  while (presses.length && presses[0].at <= brain.tick) {
    const press = presses.shift();
    const turn = notches(headingIndex(me.targetHeading), press.h);
    if (turn) {
      brain.turnSign = Math.sign(turn);
      brain.turnEndAt = brain.tick + Math.abs(turn);
      const turns = brain.turns;
      while (turns.length && turns[0].tick <= brain.tick - LOOP_WINDOW) turns.shift();
      turns.push({ tick: brain.tick, notches: turn });
    }
    decision.angle = headingAngle(press.h);
    brain.lastDoneAt = brain.tick;
    if (brain.log) brain.log.push({ tick: brain.tick, h: press.h, why: press.why });
  }

  // El tiro se programó `delay` pasos atrás: si ahora su propio cuerpo está en la línea, se lo aguanta
  // (con daño fijo, tirarse encima es de lo que más segmentos le costaba)
  if (brain.fireAt <= brain.tick) {
    brain.fireAt = Infinity;
    if (me.segments.length >= 2 && !ownBodyInLine(me, world)) {
      decision.fire = true;
      brain.lastShotAt = world.now;
    }
  }
  return decision;
}

// ---------------------------------------------------------------------------
// Plan de teclas
// ---------------------------------------------------------------------------

// Paso de la última flecha, apretada o programada
function lastPressAt(brain) {
  const presses = brain.presses;
  return presses.length ? presses[presses.length - 1].at : brain.lastDoneAt;
}

// El estado propio { x, y, h, t } dentro de `ticks` pasos, con las flechas ya programadas. En el
// paso actual también corre la que se ejecuta en este mismo paso.
function predictSelf(brain, me, cfg, ticks, out) {
  stateOf(me, out);
  const presses = brain.presses;
  let i = 0;
  for (let k = 0; k < ticks; k++) {
    const tick = brain.tick + k;
    while (i < presses.length && presses[i].at <= tick) out.t = presses[i++].h;
    step(out, cfg);
  }
  return out;
}

// Borra las flechas que todavía no corrieron desde el paso `from`: el plan nuevo las reemplaza
function dropFrom(brain, from) {
  const presses = brain.presses;
  while (presses.length && presses[presses.length - 1].at >= from) presses.pop();
}

// Programa las flechas de un camino que empieza a correr en startAt. Cada una con su error de
// tiempo; la primera nunca antes de startAt y ninguna antes de la pausa entre flechas.
// -> cuántos pasos se atrasó la última respecto de lo planeado (0 si se adelantó o no hay)
function schedule(brain, startAt, route, why) {
  const { skill, rng } = brain;
  let prev = lastPressAt(brain);
  let late = 0;
  for (let i = 0; i < route.count; i++) {
    const planned = startAt + route.at[i];
    let at = planned + (skill.pressError ? Math.round(gaussian(rng) * skill.pressError) : 0);
    if (at < startAt) at = startAt;
    if (at < prev + skill.pressGap) at = prev + skill.pressGap;
    brain.presses.push({ at, h: route.h[i], why });
    prev = at;
    late = Math.max(0, at - planned);
  }
  return late;
}

// ---------------------------------------------------------------------------
// Decisión
// ---------------------------------------------------------------------------

function stillThere(world, item) {
  return world.foods.includes(item) || world.consumables.includes(item);
}

// Revisa los disparadores y, si alguno salta, planea de nuevo; después mira si conviene disparar.
// Esquivar va primero: es lo único que interrumpe un tiro apuntado.
function think(brain, me, world) {
  brain.askedNow = headingIndex(me.targetHeading);
  noticeItems(brain, world);
  if (dodge(brain, me, world)) return;
  // Apuntando o esquivando: no toca las flechas hasta terminar
  if (brain.resumeAt > brain.tick) return;
  const goal = brain.goal;
  let why = null;
  if (brain.resumeAt) {
    // Ya disparó o esquivó: elige de nuevo desde donde quedó, con las mismas preferencias (si volver
    // a su comida pide girar para el otro lado enseguida, puede seguir un poco antes de volver)
    brain.resumeAt = 0;
    brain.goal = null;
    why = 'route';
  } else if (goal && (goal.hunt ? goal.hunt.gameover || !goal.hunt.segments.length : !stillThere(world, goal.item))) {
    brain.goal = null;
    why = 'route';
  } else if (goal && !goal.onLine && !brain.presses.length && me.heading === me.targetHeading) {
    // Ya apretó todo y terminó de girar: si la línea recta no toca el objetivo, lo nota antes de
    // llegar y corrige con un toque, como quien ve que va a pasar a una fila
    if (straightTicks(stateOf(me, brain.self), goal.x, goal.y, goal.reach, world.config) === Infinity) why = 'fix';
    else goal.onLine = true;
  } else if (goal && brain.tick > goal.contactAt + MISS_SLACK) {
    if (goal.hunt) {
      // Llegó a donde iba a estar el rival: elige de nuevo (seguir persiguiendo o comer)
      why = 'route';
    } else if (goal.fixes >= MAX_FIXES) {
      // La erró varias veces: la deja un rato, como quien se cansa de rodearla
      skip(brain, goal.item);
      why = 'route';
    } else {
      why = 'fix';
    }
  } else if (!goal) {
    why = 'route';
  } else if (brain.tick >= brain.reviewAt) {
    why = 'review';
  }
  if (why) plan(brain, me, world, why);
  fight(brain, me, world);
}

// Anota cuándo vio por primera vez cada comida y consumible; olvida los que ya no están
function noticeItems(brain, world) {
  const seen = brain.seenFood;
  for (const item of world.foods) if (!seen.has(item)) seen.set(item, brain.tick);
  for (const item of world.consumables) if (!seen.has(item)) seen.set(item, brain.tick);
  if (brain.tick % PLAN_TICKS === 0 && seen.size > world.foods.length + world.consumables.length) {
    for (const item of seen.keys()) if (!stillThere(world, item)) seen.delete(item);
  }
}

function makeCtx(me, world) {
  const tickMs = world.config.gameSpeed;
  return {
    rivals: world.players.filter(p => p.id !== me.id && !p.gameover && p.segments && p.segments.length),
    tickMs,
    ticksLeft: Math.max(0, world.timeLeft * 1000 / tickMs)
  };
}

// Elige objetivo (o lo mantiene) y programa las flechas para llegar
function plan(brain, me, world, why) {
  const { skill } = brain;
  const cfg = world.config;
  let startAt = brain.tick + skill.delay;
  brain.reviewAt = brain.tick + PLAN_TICKS;

  // Sin objetivo, elegir uno nuevo lleva un rato, y lo elige desde donde va a estar al terminar de
  // decidirse. Las flechas que tenía para el objetivo perdido corren solo hasta que reacciona: después,
  // mientras duda, sigue derecho (no gira hacia un lugar donde ya no hay nada)
  if (why === 'route' && !brain.goal) {
    dropFrom(brain, brain.tick + skill.delay);
    startAt += hesitation(brain);
  }
  // Lo programado antes de startAt sigue en pie; el plan nuevo arranca desde ahí
  const self = predictSelf(brain, me, cfg, startAt - brain.tick, brain.self);
  const limits = brain.limits;
  limits.gap = skill.pressGap;
  limits.earliest = Math.max(0, lastPressAtBefore(brain, startAt) + skill.pressGap - startAt);

  let goal = brain.goal;
  if (why === 'fix') {
    const fix = solveRoute(self, goal.x, goal.y, goal.reach, cfg, limits, brain.route);
    if (fix && goal.fixes < MAX_FIXES && routeTurn(self.t, fix) <= FIX_MAX_NOTCHES) {
      goal.fixes++;
      goal.onLine = false;
      commit(brain, goal, startAt, fix, 'fix');
      return;
    }
    // Se pasó y le quedó atrás, o ya la corrigió MAX_FIXES veces: la deja y sigue, en lugar de dar la
    // vuelta para buscarla
    skip(brain, goal.item);
    goal = null;
    why = 'route';
  }
  {
    const ctx = makeCtx(me, world);
    const targets = listTargets(brain, me, world, ctx, self);
    const best = planFood(self, targets, skill, cfg);
    const hunt = skill.hunt > 0 ? bestHunt(brain, me, world, self) : null;
    const hunting = hunt && (!best || hunt.value > best.value);
    if (why === 'review' && goal && !goal.hunt && !hunting) {
      const current = targets.find(t => t.item === goal.item);
      if (current && (!best || best.target.item === goal.item ||
          best.value <= planFood(self, targets, skill, cfg, current).value * SWITCH_MARGIN)) {
        return;
      }
    }
    if (!hunting && !best) {
      brain.goal = null;
      return;
    }
    if (hunting) {
      // Perseguir: el objetivo es un punto por donde va a pasar el rival; no se corrige, se rehace
      goal = {
        item: hunt.rival, hunt: hunt.rival, x: hunt.x, y: hunt.y, reach: HUNT_REACH * cfg.segmentSize,
        value: hunt.value, contactAt: Infinity, fixes: 0, onLine: true
      };
      why = 'hunt';
    } else {
      const t = best.target;
      goal = { item: t.item, x: t.x, y: t.y, reach: t.reach, value: best.value, contactAt: Infinity, fixes: 0, onLine: false };
      why = 'route';
    }
  }

  const route = solveRoute(self, goal.x, goal.y, goal.reach, cfg, limits, brain.route);
  if (!route) {
    brain.goal = null;
    return;
  }
  commit(brain, goal, startAt, route, why);
}

function hesitation(brain) {
  const { skill, rng } = brain;
  return skill.hesitate ? Math.round(skill.hesitate * (0.5 + rng())) : 0;
}

// El mejor rival para perseguir -> { rival, x, y, value } o null. Va a donde va a estar su cabeza (a
// mitad de camino, si sigue derecho); vale como HUNT_SHOTS impactos, con las mismas preferencias de
// giro que la comida y descontado por los pasos que tarda en llegar
function bestHunt(brain, me, world, self) {
  const { skill } = brain;
  const cfg = world.config;
  if (!cfg.attacksEnabled || me.segments.length < 3) return null;
  const ctx = fightCtx(brain, me, world);
  const cell = cfg.segmentSize;
  const aggression = skill.aggression === undefined ? 1 : skill.aggression;
  const recent = recentTurn(brain, me, self);
  const route = brain.route;
  let best = null;
  for (const rival of ctx.rivals) {
    if (rival.hasEffect('immunity', world.now + 1500)) continue;
    const d = distance(self, rival.segments[0], cfg);
    if (d > skill.range) continue;
    const ahead = ctx.ahead.get(rival.id);
    const p = ahead[Math.min(ahead.length - 1, Math.round(d / cell / 2))];
    const ticks = routeTicks(self, p.x, p.y, HUNT_REACH * cell, cfg, brain.limits, route);
    if (ticks === Infinity) continue;
    const lost = segmentsLost(rival.segments.length, cfg);
    let value = cutValue(me, rival, lost, p, world, ctx) * HUNT_SHOTS * aggression * skill.hunt;
    value *= turnPreference(brain, self, recent, routeTurn(self.t, route), routeTurnSigned(self.t, route),
      route.count ? notches(self.t, route.h[0]) : 0, skill.delay + (route.count ? route.at[0] : 0));
    value *= Math.pow(DISCOUNT, skill.delay + ticks);
    if (!best || value > best.value) best = { rival, x: p.x, y: p.y, value };
  }
  return best;
}

// Reemplaza el plan desde startAt por las flechas del camino y fija el objetivo
function commit(brain, goal, startAt, route, why) {
  dropFrom(brain, startAt);
  const late = schedule(brain, startAt, route, why);
  goal.contactAt = startAt + route.ticks + late;
  brain.goal = goal;
}

// Deja un objetivo por un rato
function skip(brain, item) {
  brain.skipItem = item;
  brain.skipUntil = brain.tick + PLAN_TICKS * 2;
  brain.goal = null;
}

// Paso de la última flecha que queda antes de `at` (las de `at` en adelante las reemplaza el plan)
function lastPressAtBefore(brain, at) {
  const presses = brain.presses;
  for (let i = presses.length - 1; i >= 0; i--) if (presses[i].at < at) return presses[i].at;
  return brain.lastDoneAt;
}

// ---------------------------------------------------------------------------
// Comida
// ---------------------------------------------------------------------------

function gaussian(rng) {
  return (rng() + rng() + rng() + rng() - 2) * 1.7;
}

// Lo que se puede comer o tomar, con su valor, los pasos que faltan para llegar (desde ahora) y el
// rumbo con que llega. self: el estado propio cuando el plan empiece a correr.
function listTargets(brain, me, world, ctx, self) {
  const { skill, rng } = brain;
  const { config: cfg, now } = world;
  const cell = cfg.segmentSize;
  const w = cfg.canvasWidth;
  const h = cfg.canvasHeight;
  const bigMouth = me.hasEffect('bigMouth', now);
  const reach = cell * (bigMouth ? cfg.bigMouthReach : EAT_REACH);
  const pending = me.scoreLeftToGrow;
  const skip = brain.tick < brain.skipUntil ? brain.skipItem : null;

  if (now > brain.foodBiasUntil) {
    brain.foodBias.clear();
    brain.foodBiasUntil = now + 2500;
  }
  const bias = item => {
    if (!skill.foodNoise) return 1;
    const key = item.x + ',' + item.y;
    let b = brain.foodBias.get(key);
    if (b === undefined) {
      b = Math.max(0.05, 1 + gaussian(rng) * skill.foodNoise);
      brain.foodBias.set(key, b);
    }
    return b;
  };

  // Atención: lo que todavía no notó no cuenta (salvo su objetivo); de lo demás, lo que está dentro
  // de su radio o, si no hay nada, lo más cercano
  const goalItem = brain.goal ? brain.goal.item : null;
  const head = me.segments[0];
  const sight = skill.sight === undefined ? Infinity : skill.sight;
  const notice = skill.notice || 0;
  const noticed = item => {
    if (item === goalItem || !notice) return true;
    const at = brain.seenFood.get(item);
    return at !== undefined && brain.tick - at >= notice;
  };

  // Prefiltro: por la distancia en ocho rumbos, sin buscar caminos
  const candidates = [];
  const consider = (item, value, itemReach) => {
    if (value <= 0 || item === skip || !noticed(item)) return;
    const est = octile(wrapDelta(item.x - self.x, w), wrapDelta(item.y - self.y, h)) / cell;
    const away = item === goalItem ? 0 : distance(head, item, cfg);
    candidates.push({ item, value, reach: itemReach, rate: value * Math.pow(DISCOUNT, est), away });
  };
  for (const food of world.foods) {
    // Lo comido crece de a un segmento por paso: cerca del final no todo llega a contar
    const usable = Math.min(food.score, ctx.ticksLeft - pending);
    if (usable > 0) consider(food, usable * bias(food), reach);
  }
  if (skill.powers > 0 && ctx.ticksLeft > 40) {
    const canBeHurt = ctx.rivals.some(r => r.segments.length >= 2);
    for (const item of world.consumables) {
      const active = item.type === 'fan' ? me.fanShots > 1 : me.hasEffect(item.type, now + 1500);
      let value = 0;
      // Con pocos segmentos, el escudo es lo que separa de quedar fuera
      if (item.type === 'immunity') value = canBeHurt ? 2 + me.segments.length * 0.12 + (wouldEliminate(me, cfg) ? 4 : 0) : 0;
      else if (item.type === 'bigMouth') value = 6;
      else if (item.type === 'fan') value = canBeHurt ? 2 + longest(ctx.rivals) * 0.1 : 0;
      if (active) value *= 0.25;
      consider(item, value * skill.powers * bias(item), cell * PICKUP_REACH);
    }
  }
  if (sight !== Infinity && candidates.length) {
    let inSight = 0;
    for (const c of candidates) if (c.away <= sight) inSight++;
    if (inSight) {
      let k = 0;
      for (const c of candidates) if (c.away <= sight) candidates[k++] = c;
      candidates.length = k;
    } else {
      candidates.sort((a, b) => a.away - b.away);
      if (candidates.length > MIN_TARGETS) candidates.length = MIN_TARGETS;
    }
  }
  candidates.sort((a, b) => b.rate - a.rate);
  if (candidates.length > MAX_FOOD_CANDIDATES) candidates.length = MAX_FOOD_CANDIDATES;

  const recent = recentTurn(brain, me, self);
  const targets = [];
  const route = brain.route;
  for (const c of candidates) {
    const ticks = routeTicks(self, c.item.x, c.item.y, c.reach, cfg, brain.limits, route);
    if (ticks === Infinity) continue;
    const steps = skill.delay + ticks;
    if (c.item.expiresAt && now + steps * ctx.tickMs > c.item.expiresAt) continue;
    let value = c.value;
    if (skill.contest) {
      for (const rival of ctx.rivals) {
        const theirs = distance(rival.segments[0], c.item, cfg) / cell;
        if (theirs + 1.5 < steps) { value *= 0.35; break; }
      }
    }
    const arrive = route.count ? route.h[route.count - 1] : self.t;
    value *= turnPreference(brain, self, recent, routeTurn(self.t, route), routeTurnSigned(self.t, route),
      route.count ? notches(self.t, route.h[0]) : 0, skill.delay + (route.count ? route.at[0] : 0));
    const spun = recent + routeTurnSigned(self.t, route);
    targets.push({ item: c.item, x: c.item.x, y: c.item.y, value, steps, reach: c.reach, arrive, spun });
  }
  return targets;
}

// Lo que ya giró hacia cada lado (muescas con signo): las flechas apretadas en los últimos LOOP_WINDOW
// pasos y las programadas hasta self
function recentTurn(brain, me, self) {
  let recent = notches(headingIndex(me.targetHeading), self.t);
  for (const turn of brain.turns) if (turn.tick > brain.tick - LOOP_WINDOW) recent += turn.notches;
  return recent;
}

// Cuánto conserva de su valor algo que pide girar así, por las preferencias de una persona: lo de
// adelante antes que girar, no cerrar un círculo, no volver para el otro lado justo después de girar.
// turn / signed: lo que gira en total, sin y con signo; first: la primera flecha (muescas con signo);
// firstIn: pasos desde ahora hasta esa flecha.
function turnPreference(brain, self, recent, turn, signed, first, firstIn) {
  let keep = Math.pow(TURN_KEEP, turn);
  if (Math.abs(recent + signed) >= LOOP_NOTCHES) keep *= LOOP_KEEP;
  const last = lastTurn(brain, brain.tick + firstIn);
  if (first && last.sign && Math.sign(first) === -last.sign && brain.tick + firstIn - last.endAt < REVERSE_TICKS) {
    keep *= REVERSE_KEEP;
  }
  return keep;
}

// El último giro antes del paso `before`: el de la última flecha apretada o, si hay alguna
// programada antes de ese paso que gire, el de esa -> { sign, endAt } (reusado)
const lastTurnOut = { sign: 0, endAt: -Infinity };
function lastTurn(brain, before) {
  lastTurnOut.sign = brain.turnSign;
  lastTurnOut.endAt = brain.turnEndAt;
  let from = brain.askedNow;
  for (const press of brain.presses) {
    if (press.at >= before) break;
    const turn = notches(from, press.h);
    if (turn) {
      lastTurnOut.sign = Math.sign(turn);
      lastTurnOut.endAt = press.at + Math.abs(turn);
    }
    from = press.h;
  }
  return lastTurnOut;
}

// Cuántas muescas de 45° gira en total un camino, desde el rumbo pedido t
function routeTurn(t, route) {
  let turn = 0;
  let from = t;
  for (let i = 0; i < route.count; i++) {
    turn += Math.abs(notches(from, route.h[i]));
    from = route.h[i];
  }
  return turn;
}

// Lo mismo, con signo (derecha positivo)
function routeTurnSigned(t, route) {
  let turn = 0;
  let from = t;
  for (let i = 0; i < route.count; i++) {
    turn += notches(from, route.h[i]);
    from = route.h[i];
  }
  return turn;
}

function longest(snakes) {
  return snakes.reduce((max, s) => Math.max(max, s.segments.length), 0);
}

// Cadena de comidas con el mayor valor descontado -> { target, value } de la primera, o null.
// first: evaluar solo esa como primer eslabón (para comparar el objetivo actual con el mejor).
//
// Es lo más caro del bot (el extremo encadena 4 comidas entre 8 opciones: unos 2700 eslabones por
// decisión), así que la geometría entre cada par de comidas se calcula una vez por llamada y de cada
// nivel de la cadena se guardan solo las mejores opciones, sin crear objetos.
const PF_MAX = 40;                      // comidas en la cadena: width * 2 (+ first)
const PF_DEPTH = 8;
const PF_TOP = 8;
const pairHeading = new Int8Array(PF_MAX * PF_MAX);
const pairBase = new Float64Array(PF_MAX * PF_MAX);
const pfUsed = new Uint8Array(PF_MAX);
const TURN_POW = Array.from({ length: HEADINGS + 1 }, (_, n) => Math.pow(TURN_KEEP, n));
const pfTop = Array.from({ length: PF_DEPTH }, () => ({
  count: 0,
  idx: new Int32Array(PF_TOP), gain: new Float64Array(PF_TOP), time: new Float64Array(PF_TOP),
  heading: new Int8Array(PF_TOP), spun: new Int32Array(PF_TOP)
}));
let pfPool = null;
let pfKeep = 2;

function planFood(self, targets, skill, cfg, first = null) {
  const { segmentSize: cell, canvasWidth: w, canvasHeight: h } = cfg;
  if (!targets.length) return null;
  const rate = t => t.value * Math.pow(DISCOUNT, t.steps);
  const pool = targets.toSorted((a, b) => rate(b) - rate(a)).slice(0, skill.width * 2);
  if (first && !pool.includes(first)) pool.push(first);
  const n = Math.min(pool.length, PF_MAX);
  pool.length = n;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const dx = wrapDelta(pool[j].x - pool[i].x, w);
      const dy = wrapDelta(pool[j].y - pool[i].y, h);
      pairHeading[i * PF_MAX + j] = headingIndex(Math.atan2(dy, dx));
      pairBase[i * PF_MAX + j] = (octile(dx, dy) - pool[j].reach) / cell;
    }
    pfUsed[i] = 0;
  }
  pfPool = pool;
  pfKeep = Math.min(PF_TOP, Math.max(2, skill.width - 4));

  let best = null;
  const firstsCount = first ? 1 : Math.min(skill.width, n);
  for (let f = 0; f < firstsCount; f++) {
    const i = first ? pool.indexOf(first) : f;
    const t = pool[i];
    pfUsed[i] = 1;
    const value = rate(t) + follow(i, t.arrive, t.steps, Math.min(skill.depth - 1, PF_DEPTH), t.spun || 0);
    pfUsed[i] = 0;
    if (!best || value > best.value) best = { target: t, value };
  }
  return best;
}

// El último eslabón: alcanza con la mejor ganancia (lo mismo que follow con depth 1, más barato)
function lastLink(from, fromHeading, time, spun) {
  const pool = pfPool;
  let best = 0;
  for (let j = 0; j < pool.length; j++) {
    if (pfUsed[j]) continue;
    const signed = notches(fromHeading, pairHeading[from * PF_MAX + j]);
    const turn = Math.abs(signed);
    const steps = Math.max(1, pairBase[from * PF_MAX + j] + turn * 0.45);
    const loop = Math.abs(spun + signed) >= LOOP_NOTCHES ? LOOP_KEEP : 1;
    const gain = pool[j].value * TURN_POW[turn] * loop * Math.pow(DISCOUNT, time + steps);
    if (gain > best) best = gain;
  }
  return best;
}

// Lo que suma seguir desde la comida `from` (índice en el pool), con el rumbo de llegada, tras `time`
// pasos y habiendo girado `spun` muescas (con signo): con las mismas preferencias que el primer
// eslabón, una cadena que cierra un círculo vale menos
function follow(from, fromHeading, time, depth, spun) {
  if (depth <= 0) return 0;
  if (depth === 1) return lastLink(from, fromHeading, time, spun);
  const pool = pfPool;
  const top = pfTop[depth - 1];
  top.count = 0;
  for (let j = 0; j < pool.length; j++) {
    if (pfUsed[j]) continue;
    const heading = pairHeading[from * PF_MAX + j];
    const signed = notches(fromHeading, heading);
    const turn = Math.abs(signed);
    const steps = Math.max(1, pairBase[from * PF_MAX + j] + turn * 0.45);
    const loop = Math.abs(spun + signed) >= LOOP_NOTCHES ? LOOP_KEEP : 1;
    const gain = pool[j].value * TURN_POW[turn] * loop * Math.pow(DISCOUNT, time + steps);
    // Las pfKeep mejores, en orden; a igual ganancia queda la que apareció antes
    let at = top.count;
    while (at > 0 && gain > top.gain[at - 1]) at--;
    if (at >= pfKeep) continue;
    const last = Math.min(top.count, pfKeep - 1);
    for (let k = last; k > at; k--) {
      top.idx[k] = top.idx[k - 1];
      top.gain[k] = top.gain[k - 1];
      top.time[k] = top.time[k - 1];
      top.heading[k] = top.heading[k - 1];
      top.spun[k] = top.spun[k - 1];
    }
    top.idx[at] = j;
    top.gain[at] = gain;
    top.time[at] = time + steps;
    top.heading[at] = heading;
    top.spun[at] = spun + signed;
    if (top.count < pfKeep) top.count++;
  }
  // La recursión pisa los niveles más profundos, no este: se copia lo necesario antes de bajar
  let best = 0;
  const count = top.count;
  for (let k = 0; k < count; k++) {
    const j = top.idx[k];
    const gain = top.gain[k];
    const nextTime = top.time[k];
    const nextHeading = top.heading[k];
    const nextSpun = top.spun[k];
    pfUsed[j] = 1;
    best = Math.max(best, gain + follow(j, nextHeading, nextTime, depth - 1, nextSpun));
    pfUsed[j] = 0;
  }
  return best;
}

// ---------------------------------------------------------------------------
// Disparos: qué toca un proyectil
// ---------------------------------------------------------------------------

/*
 * El cuerpo sigue el camino de la cabeza, así que lo que va a ocupar se sabe de antemano: si la
 * cabeza está hoy en path[0], el segmento k está en path[k], y dentro de `n` pasos el que esté en
 * path[k] será el k + n (hasta que pase la cola). Las posiciones que todavía no recorrió la cabeza
 * son una suposición (sigue derecho): `ahead` las guarda, ahead[0] es la del próximo paso.
 * wait: pasos que faltan para que salga el tiro (el blanco sigue avanzando mientras tanto).
 *
 * -> el primer punto que toca el rayo, o null:
 *    { index, steps, guess, x, y }  index: segmento tocado al llegar; steps: pasos de proyectil;
 *                                   guess: 0 si el punto ya es del cuerpo, n si es la cabeza de n pasos más
 */
function rayHit(ray, body, ahead, ctx, wait = 0) {
  const { speed, radius } = ctx;
  const r2 = radius * radius;
  const length = body.length;
  const total = length + ahead.length;
  let bestEnter = Infinity;
  let bestIndex = -1;
  let bestSteps = 0;
  let bestK = 0;
  let bx = 0;
  let by = 0;
  for (let n = 0; n < total; n++) {
    const p = n < length ? body[n] : ahead[n - length];
    const k = n < length ? n : length - n - 1;
    const dx = p.x - ray.x;
    const dy = p.y - ray.y;
    const along = dx * ray.dx + dy * ray.dy;
    if (along < -radius || along - radius > ray.length) continue;
    const perp = dx * ray.dy - dy * ray.dx;
    const gap = r2 - perp * perp;
    if (gap <= 0) continue;
    const half = Math.sqrt(gap);
    const enter = Math.max(0, along - half);
    if (along + half < 0 || enter > ray.length || enter >= bestEnter) continue;
    // El proyectil se mueve antes que las serpientes: en su paso s las ve como tras s - 1 pasos
    const first = Math.max(1, Math.ceil(enter / speed));
    const last = Math.max(first, Math.ceil(Math.min(along + half, ray.length) / speed));
    for (let s = first; s <= last; s++) {
      const index = k + wait + (s - 1);
      if (index < 0 || index >= length) continue;
      bestEnter = enter;
      bestIndex = index;
      bestSteps = s;
      bestK = k;
      bx = p.x;
      by = p.y;
      break;
    }
  }
  if (bestIndex < 0) return null;
  return { index: bestIndex, steps: bestSteps, guess: bestK < 0 ? -bestK : 0, x: bx, y: by, enter: bestEnter };
}

// Recorrido de un proyectil hasta el borde de la arena (los disparos no pasan por los portales)
function makeRay(x, y, direction, cfg) {
  let length = Infinity;
  if (direction.x > 1e-6) length = Math.min(length, (cfg.canvasWidth - x) / direction.x);
  else if (direction.x < -1e-6) length = Math.min(length, -x / direction.x);
  if (direction.y > 1e-6) length = Math.min(length, (cfg.canvasHeight - y) / direction.y);
  else if (direction.y < -1e-6) length = Math.min(length, -y / direction.y);
  return { x, y, dx: direction.x, dy: direction.y, length: Math.max(0, length) };
}

// Si el disparo que saldría ahora, en el rumbo de la cabeza (o alguno del abanico), toca el propio cuerpo
function ownBodyInLine(me, world) {
  const { config: cfg } = world;
  const cell = cfg.segmentSize;
  const head = me.segments[0];
  const ctx = { speed: cfg.projectileCells * cell, radius: cell * HIT_REACH };
  const directions = me.fanShots > 0 ? fanDirections(me.direction, cfg.fanDegrees) : [me.direction];
  return directions.some(d => rayHit(makeRay(head.x + d.x * cell, head.y + d.y * cell, d, cfg), me.segments, [], ctx));
}

// Un impacto quita hitDamage segmentos de la cola, toque donde toque
function segmentsLost(length, cfg) {
  return Math.min(cfg.hitDamage, length);
}

// Si un impacto la deja fuera (contando lo que ya comió y todavía no creció)
function wouldEliminate(snake, cfg) {
  return hitsToEliminate(snake, cfg) <= 1;
}

// Impactos que le faltan para quedar fuera
function hitsToEliminate(snake, cfg) {
  return Math.ceil((snake.segments.length + snake.scoreLeftToGrow) / cfg.hitDamage);
}

// Cuánto valen los segmentos que pierde un rival: lo que baja él, lo que puedo comer de los restos
// y, si queda fuera, que deja de competir
function cutValue(me, rival, lost, at, world, ctx) {
  const mine = me.segments.length + me.scoreLeftToGrow;
  const theirs = rival.segments.length + rival.scoreLeftToGrow;
  const hits = hitsToEliminate(rival, world.config);
  const finish = hits <= FINISH_HITS ? KILL_VALUE * (FINISH_HITS - hits + 1) / FINISH_HITS : 0;
  // Un rival corto amenaza menos, salvo que se lo pueda rematar
  const threat = finish || theirs >= mine * 0.75 ? 1 : 0.45;
  let hurt = ctx.rivals.length === 1 ? 1 : 0.3 + 0.5 * threat;
  if (rival === ctx.leader) hurt *= LEADER_BONUS;
  let collect = 0;
  if (ctx.ticksLeft > 25) {
    const d = distance(me.segments[0], at, world.config);
    collect = 0.6;
    for (const other of ctx.rivals) {
      if (distance(other.segments[0], at, world.config) < d) collect = Math.max(0.15, collect - 0.2);
    }
    if (d > 260) collect *= 0.6;
  }
  return lost * (hurt + collect) + finish;
}

function distance(a, b, cfg) {
  return Math.hypot(wrapDelta(a.x - b.x, cfg.canvasWidth), wrapDelta(a.y - b.y, cfg.canvasHeight));
}

const NONE = [];

// Ganancia esperada de disparar en `directions` desde `head` dentro de ctx.wait pasos, en segmentos
// (sin descontar el costo)
// El mejor valor por rival entre los tiros del abanico (a lo sumo tres), sin crear un Map por llamada
const shotRivals = [];
const shotValues = [];

function shotValue(me, head, directions, world, ctx, skill) {
  const cell = world.config.segmentSize;
  shotRivals.length = 0;
  shotValues.length = 0;
  let self = 0;
  for (const direction of directions) {
    const ray = makeRay(head.x + direction.x * cell, head.y + direction.y * cell, direction, world.config);
    let best = null;
    let target = null;
    for (const rival of ctx.rivals) {
      if (ctx.boxes && !rayMeetsBox(ray, ctx.boxes.get(rival.id))) continue;
      const hit = rayHit(ray, rival.segments, ctx.ahead.get(rival.id), ctx, ctx.wait);
      if (hit && (!best || hit.enter < best.enter)) { best = hit; target = rival; }
    }
    const own = rayHit(ray, me.segments, NONE, ctx, ctx.wait);
    // Disparar cuesta uno antes de que el tiro vuelva: el impacto cae sobre lo que queda
    const left = me.segments.length - 1;
    const selfCost = own && !me.hasEffect('immunity', world.now)
      ? segmentsLost(left, world.config) + (left <= world.config.hitDamage ? DEATH_COST : 0)
      : 0;
    if (own && (!best || own.enter < best.enter)) {
      self = Math.max(self, selfCost);
      continue;
    }
    if (!best || best.enter > skill.range) continue;
    if (own) self = Math.max(self, selfCost * MISS_RISK);
    const lost = segmentsLost(target.segments.length, world.config);
    const sure = best.guess ? Math.max(0.1, 1 - 0.16 * best.guess) : 1;
    let value = cutValue(me, target, lost, best, world, ctx) * sure;
    const arrives = world.now + (ctx.wait + best.steps) * ctx.tickMs;
    if (target.hasEffect('immunity', arrives)) {
      // El escudo bloquea y se gasta (el de nacer, ni eso): solo conviene si el tiro siguiente la deja fuera
      value = skill.breakShield && wouldEliminate(target, world.config) && arrives >= (world.guardUntil || 0) ? value * 0.3 : 0;
    }
    const at = shotRivals.indexOf(target);
    if (at < 0) {
      shotRivals.push(target);
      shotValues.push(value);
    } else if (value > shotValues[at]) {
      shotValues[at] = value;
    }
  }
  let total = 0;
  for (const value of shotValues) total += value;
  return total - self * 1.5;
}

// ---------------------------------------------------------------------------
// Pelea: disparar y apuntar
// ---------------------------------------------------------------------------

// Un solo tiro por rumbo, sin crear arreglos
const SINGLE = UNIT.map(u => [u]);

function shotDirections(me, h, cfg) {
  return me.fanShots > 0 ? fanDirections(UNIT[h], cfg.fanDegrees) : SINGLE[h];
}

// Pasos de más (o ninguno) con que sale el tiro por el error de puntería: nunca antes de lo decidido
function aimSlip(brain) {
  const { skill, rng } = brain;
  return skill.aimError ? Math.max(0, Math.round(gaussian(rng) * skill.aimError)) : 0;
}

// Lo que ve de los rivales para disparar: sus próximas cabezas si siguen derecho
function fightCtx(brain, me, world) {
  const cfg = world.config;
  const cell = cfg.segmentSize;
  const ctx = makeCtx(me, world);
  ctx.speed = cfg.projectileCells * cell;
  ctx.radius = cell * HIT_REACH;
  ctx.wait = 0;
  ctx.ahead = brain.ahead;
  ctx.boxes = brain.boxes;
  // El que va primero, si no soy yo
  let leader = null;
  let most = me.segments.length + me.scoreLeftToGrow;
  for (const rival of ctx.rivals) {
    const length = rival.segments.length + rival.scoreLeftToGrow;
    if (length > most) { most = length; leader = rival; }
  }
  ctx.leader = leader;
  const s = brain.aimState;
  for (const rival of ctx.rivals) {
    let points = brain.ahead.get(rival.id);
    if (!points) {
      points = Array.from({ length: LOOK_AHEAD }, () => ({ x: 0, y: 0 }));
      brain.ahead.set(rival.id, points);
      brain.boxes.set(rival.id, { minX: 0, minY: 0, maxX: 0, maxY: 0 });
    }
    stateOf(rival, s);
    s.t = s.h;
    for (const p of points) {
      step(s, cfg);
      p.x = s.x;
      p.y = s.y;
    }
    // Caja del cuerpo y sus próximas cabezas, con el radio de impacto: un tiro que no la toca no le da
    const box = brain.boxes.get(rival.id);
    box.minX = box.minY = Infinity;
    box.maxX = box.maxY = -Infinity;
    grow(box, rival.segments);
    grow(box, points);
    box.minX -= ctx.radius;
    box.minY -= ctx.radius;
    box.maxX += ctx.radius;
    box.maxY += ctx.radius;
  }
  return ctx;
}

function grow(box, list) {
  for (const p of list) {
    if (p.x < box.minX) box.minX = p.x;
    if (p.x > box.maxX) box.maxX = p.x;
    if (p.y < box.minY) box.minY = p.y;
    if (p.y > box.maxY) box.maxY = p.y;
  }
}

// Si el recorrido del tiro pasa por la caja (prueba de los planos de Liang-Barsky, eje por eje)
function rayMeetsBox(ray, box) {
  const span = slab(ray.dx, ray.x, box.minX, box.maxX, 0, ray.length);
  return span >= 0 && slab(ray.dy, ray.y, box.minY, box.maxY, slabFrom, span) >= 0;
}

// Recorta el tramo [from, to] del rayo al plano de un eje -> el nuevo `to` (y el `from` en slabFrom),
// o -1 si no queda nada
let slabFrom = 0;
function slab(d, o, lo, hi, from, to) {
  slabFrom = from;
  if (Math.abs(d) < 1e-9) return o < lo || o > hi ? -1 : to;
  let a = (lo - o) / d;
  let b = (hi - o) / d;
  if (a > b) { const tmp = a; a = b; b = tmp; }
  if (a > slabFrom) slabFrom = a;
  if (b < to) to = b;
  return slabFrom > to ? -1 : to;
}

// Dispara con el rumbo que va a tener o, si un buen tiro vale el desvío, gira para disparar
function fight(brain, me, world) {
  const { skill, rng } = brain;
  const cfg = world.config;
  const now = world.now;
  if (!cfg.attacksEnabled || brain.fireAt !== Infinity || me.segments.length < 2) return;
  if (now - me.lastShotAt < (cfg.shotCooldownMs || 0) || now - brain.lastShotAt < skill.shotPause) return;
  const ctx = fightCtx(brain, me, world);
  if (!ctx.rivals.length) return;
  const startAt = brain.tick + skill.delay;
  const self = predictSelf(brain, me, cfg, skill.delay, brain.self);

  ctx.wait = skill.delay;
  const aggression = skill.aggression === undefined ? 1 : skill.aggression;
  const value = shotValue(me, self, shotDirections(me, self.h, cfg), world, ctx, skill) * aggression - 1;
  if (value >= skill.minShot) {
    if (rng() < skill.fireChance) brain.fireAt = startAt + aimSlip(brain);
    return;
  }
  if (skill.aim > 0 && me.segments.length >= 3) aim(brain, me, world, ctx, self, startAt);
}

// Prueba los ocho rumbos: apretar uno, terminar de girar y disparar. Si el mejor tiro vale lo que
// demora la comida (a la ida y a la vuelta), aprieta y programa el disparo para cuando quede en línea.
function aim(brain, me, world, ctx, self, startAt) {
  const { skill } = brain;
  const aggression = skill.aggression === undefined ? 1 : skill.aggression;
  const cfg = world.config;
  const e = Math.max(startAt, lastPressAtBefore(brain, startAt) + skill.pressGap);
  const s = brain.aimState;
  const recent = recentTurn(brain, me, self);
  let bestH = -1;
  let bestTurn = 0;
  let bestValue = 0;
  for (let h = 0; h < HEADINGS; h++) {
    if (h === self.t) continue;
    const press = notches(self.t, h);
    const keep = turnPreference(brain, self, recent, Math.abs(press), press, press, e - brain.tick);
    s.x = self.x;
    s.y = self.y;
    s.h = self.h;
    s.t = self.t;
    for (let tick = startAt; tick < e; tick++) step(s, cfg);
    s.t = h;
    let turn = 0;
    while (s.h !== h) { step(s, cfg); turn++; }
    const fireTick = e + turn;
    ctx.wait = fireTick - brain.tick;
    const v = shotValue(me, s, shotDirections(me, h, cfg), world, ctx, skill) * aggression - 1;
    if (v <= 0) continue;
    const value = v * keep * Math.pow(DISCOUNT, fireTick - brain.tick);
    if (value > bestValue) {
      bestH = h;
      bestTurn = turn;
      bestValue = value;
    }
  }
  if (bestH < 0) return;
  // Desviarse demora la comida unos pasos, a la ida y a la vuelta
  const detour = brain.goal ? brain.goal.value * (1 - Math.pow(DISCOUNT, bestTurn * 2)) : 0;
  if (bestValue * skill.aim <= detour + 1) return;

  const route = brain.aimRoute;
  route.count = 1;
  route.at[0] = e - startAt;
  route.h[0] = bestH;
  dropFrom(brain, startAt);
  schedule(brain, startAt, route, 'aim');
  const pressedAt = brain.presses[brain.presses.length - 1].at;
  brain.fireAt = pressedAt + bestTurn + aimSlip(brain);
  brain.resumeAt = brain.fireAt + 1;
  if (brain.goal) {
    brain.goal.onLine = false;
    brain.goal.contactAt = Infinity;
  }
}

// ---------------------------------------------------------------------------
// Defensa
// ---------------------------------------------------------------------------

// Mis próximas LOOK_AHEAD cabezas con las flechas programadas; con pressH >= 0, las de `cut` en
// adelante se reemplazan por esa flecha en el paso pressAt. Las escribe en brain.heads.
function myHeads(brain, me, cfg, pressH, pressAt, cut) {
  const s = stateOf(me, brain.aimState);
  const presses = brain.presses;
  let i = 0;
  for (let k = 0; k < LOOK_AHEAD; k++) {
    const tick = brain.tick + k;
    while (i < presses.length && presses[i].at <= tick && (pressH < 0 || presses[i].at < cut)) s.t = presses[i++].h;
    if (pressH >= 0 && tick === pressAt) s.t = pressH;
    step(s, cfg);
    brain.heads[k].x = s.x;
    brain.heads[k].y = s.y;
  }
  return brain.heads;
}

// Decide una sola vez por tiro si lo esquiva (con la probabilidad dodge). Si alguno de esos toca el
// camino planeado, compara seguir igual con apretar cada una de las ocho flechas en cuanto pueda
// (respetando la pausa entre flechas). -> true si programó un esquive
function dodge(brain, me, world) {
  const { skill, rng } = brain;
  const cfg = world.config;
  const seen = brain.seenShots;
  if (!skill.dodge) return false;
  if (seen.size && brain.tick % PLAN_TICKS === 0) {
    for (const id of seen.keys()) if (!world.projectiles.some(p => p.id === id)) seen.delete(id);
  }
  if (!world.projectiles.length) return false;
  const threats = brain.threats;
  threats.length = 0;
  for (const p of world.projectiles) {
    if (p.playerId === me.id) continue;
    let decided = seen.get(p.id);
    if (decided === undefined) {
      decided = rng() < skill.dodge;
      seen.set(p.id, decided);
    }
    if (decided) threats.push(p);
  }
  if (!threats.length || me.hasEffect('immunity', world.now + 600)) return false;
  const head = me.segments[0];
  if (threats.length > MAX_THREATS) {
    const d = p => distance(head, p, cfg);
    threats.sort((a, b) => d(a) - d(b));
    threats.length = MAX_THREATS;
  }
  const rays = threats.map(p => makeRay(p.x, p.y, p.direction, cfg));
  const cell = cfg.segmentSize;
  const ctx = { speed: cfg.projectileCells * cell, radius: cell * HIT_REACH };

  const keep = incomingDamage(me, myHeads(brain, me, cfg, -1, 0, 0), rays, ctx, cfg) * 2;
  if (keep === 0) return false;
  // Las flechas desde startAt se reemplazan por el esquive: el rumbo pedido sale de las anteriores
  const startAt = brain.tick + skill.delay;
  const e = Math.max(startAt, lastPressAtBefore(brain, startAt) + skill.pressGap);
  let asked = headingIndex(me.targetHeading);
  for (const press of brain.presses) if (press.at < startAt) asked = press.h;
  const urgency = brain.goal ? Math.max(1, brain.goal.value) : 1;
  let bestH = -1;
  let bestCost = keep;
  for (let h = 0; h < HEADINGS; h++) {
    if (h === asked) continue;
    const turn = Math.abs(notches(asked, h));
    const cost = incomingDamage(me, myHeads(brain, me, cfg, h, e, startAt), rays, ctx, cfg) * 2 + turn * 0.25 * urgency;
    if (cost < bestCost) {
      bestH = h;
      bestCost = cost;
    }
  }
  if (bestH < 0) return false;

  const route = brain.aimRoute;
  route.count = 1;
  route.at[0] = e - startAt;
  route.h[0] = bestH;
  dropFrom(brain, startAt);
  schedule(brain, startAt, route, 'dodge');
  const pressedAt = brain.presses[brain.presses.length - 1].at;
  brain.fireAt = Infinity;
  brain.resumeAt = pressedAt + Math.abs(notches(asked, bestH)) + 1;
  if (brain.goal) {
    brain.goal.onLine = false;
    brain.goal.contactAt = Infinity;
  }
  return true;
}

// Segmentos que pierdo por los disparos que vienen, si mi cabeza sigue el camino `heads`; quedar
// fuera cuesta mucho más que los segmentos
function incomingDamage(me, heads, threats, ctx, cfg) {
  let damage = 0;
  for (const ray of threats) {
    const hit = rayHit(ray, me.segments, heads, ctx);
    if (hit) damage += segmentsLost(me.segments.length, cfg);
  }
  return damage >= me.segments.length ? damage + DEATH_COST : damage;
}

module.exports = {
  SKILLS, PLAN_TICKS, MAX_FIXES, isBotLevel, botLevel, botName, createBrain, stepBot, predictSelf,
  // Expuestos para probarlos
  rayHit, makeRay, planFood
};
