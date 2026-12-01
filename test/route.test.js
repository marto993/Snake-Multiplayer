const test = require('node:test');
const assert = require('node:assert/strict');
const Snake = require('../public/snakeClass.js');
const { buildRoomConfig } = require('../game/difficulty');
const { wrapPoint, wrapDelta, sweep } = require('../game/geometry');
const {
  UNIT, headingIndex, headingAngle, notches, step, stateOf,
  createRoute, solveRoute, routeTicks, straightTicks, pressAt, octile
} = require('../game/route');

const cfg = buildRoomConfig('medium', { roundTime: 120 });
const cell = cfg.segmentSize;
const W = cfg.canvasWidth;
const H = cfg.canvasHeight;

// Generador con semilla, para que cada prueba repita siempre los mismos casos
function seeded(seed) {
  let a = seed;
  return () => { a = (a * 1664525 + 1013904223) % 4294967296; return a / 4294967296; };
}

test('UNIT y headingAngle coinciden con lo que usa Snake', () => {
  for (let i = 0; i < 8; i++) {
    const s = new Snake('a', 'a', cell, W, H, 0, 0, 1, 0);
    s.setHeading(headingAngle(i));
    assert.deepEqual(UNIT[i], s.direction);
    assert.equal(headingAngle(i), Snake.snapHeading(i * Math.PI / 4));
    assert.equal(headingIndex(headingAngle(i) + 0.3), i);
    assert.equal(headingIndex(headingAngle(i) - 0.3), i);
  }
});

test('notches: por el lado corto, y la vuelta en U a la derecha', () => {
  for (const [from, to, n] of [[0, 2, 2], [0, 6, -2], [7, 1, 2], [0, 4, 4], [6, 2, 4], [3, 3, 0], [1, 0, -1]]) {
    assert.equal(notches(from, to), n, `${from} -> ${to}`);
  }
});

test('step repite el paso del servidor, también al cruzar portales', () => {
  const rng = seeded(21);
  const snake = new Snake('a', 'a', cell, W, H, 12, 24, -1, 0);
  snake.turnRate = cfg.turnDegrees * Math.PI / 180;
  snake.reset(12, 24, -1, 0, 3);
  const s = stateOf(snake, {});
  assert.deepEqual(s, { x: 12, y: 24, h: 4, t: 4 });
  for (let n = 0; n < 3000; n++) {
    if (n % 5 === 0) {
      s.t = Math.floor(rng() * 8);
      snake.steerTo(headingAngle(s.t));
    }
    // El paso de index.js: girar y avanzar, envolver por los portales y redondear
    snake.moveLogic();
    const head = snake.segments[0];
    wrapPoint(head, cell, W, H);
    head.x = Snake.round1(head.x);
    head.y = Snake.round1(head.y);
    step(s, cfg);
    assert.equal(s.x, head.x, `paso ${n}`);
    assert.equal(s.y, head.y, `paso ${n}`);
    assert.equal(s.h, headingIndex(snake.heading), `paso ${n}`);
  }
});

// Caminos: el alcance de comer del servidor (index.js)
const R = cell * 0.85;

// El primer paso cuyo tramo toca el objetivo siguiendo el camino, como el servidor, o Infinity
function touchTick(start, route, tx, ty, reach, config, limit = 120) {
  const s = { ...start };
  for (let k = 0; k < limit; k++) {
    const press = pressAt(route, k);
    if (press >= 0) s.t = press;
    const fx = s.x;
    const fy = s.y;
    step(s, config);
    // El tramo es lo que avanzó la cabeza, como en index.js (antes de envolver por el portal)
    const vx = wrapDelta(s.x - fx, config.canvasWidth);
    const vy = wrapDelta(s.y - fy, config.canvasHeight);
    const c = sweep(fx, fy, vx, vy, tx, ty, config.canvasWidth, config.canvasHeight);
    if (c.d2 < reach * reach) return k + 1;
  }
  return Infinity;
}

test('derecho adelante: sin pulsaciones', () => {
  const r = solveRoute({ x: 120, y: 120, h: 0, t: 0 }, 240, 120, R, cfg, { earliest: 0, gap: 3 }, createRoute());
  assert.equal(r.count, 0);
  assert.equal(r.ticks, 10);
});

test('fuera de la línea: dos tramos, y si empatan sigue derecho primero', () => {
  const start = { x: 120, y: 120, h: 0, t: 0 };
  const r = solveRoute(start, 240, 180, R, cfg, { earliest: 0, gap: 3 }, createRoute());
  assert.equal(r.count, 1);
  assert.equal(r.h[0], 1);   // ↘ cuando la comida le queda en la diagonal
  assert.equal(touchTick(start, r, 240, 180, R, cfg), r.ticks);
});

test('detrás: una vuelta en U', () => {
  const r = solveRoute({ x: 120, y: 120, h: 0, t: 0 }, 24, 120, R, cfg, { earliest: 0, gap: 3 }, createRoute());
  assert.ok(r.ticks > 8 && r.ticks < 16, String(r.ticks));
});

test('pegada al costado, dentro del radio de giro: llega igual', () => {
  const r = solveRoute({ x: 120, y: 120, h: 0, t: 0 }, 132, 138, R, cfg, { earliest: 0, gap: 3 }, createRoute());
  assert.ok(r && r.ticks <= 12, String(r && r.ticks));
});

test('por el portal', () => {
  const r = solveRoute({ x: 24, y: 120, h: 4, t: 4 }, cfg.canvasWidth - 96, 120, R, cfg, { earliest: 0, gap: 3 }, createRoute());
  assert.ok(r.ticks <= 11, String(r.ticks));
});

test('arranca a mitad de una vuelta en U', () => {
  const start = { x: 300, y: 200, h: 1, t: 4 };
  const r = solveRoute(start, 200, 260, R, cfg, { earliest: 0, gap: 3 }, createRoute());
  assert.equal(touchTick(start, r, 200, 260, R, cfg), r.ticks);
});

test('respeta earliest y gap', () => {
  const r = solveRoute({ x: 120, y: 120, h: 0, t: 0 }, 60, 300, R, cfg, { earliest: 3, gap: 5 }, createRoute());
  assert.ok(r.count >= 1 && r.at[0] >= 3);
  for (let i = 1; i < r.count; i++) assert.ok(r.at[i] - r.at[i - 1] >= 5);
});

test('al azar: el camino toca donde dice, y routeTicks no se aleja más de un paso', () => {
  const rng = seeded(5);
  let found = 0;
  for (let n = 0; n < 2000; n++) {
    const start = { x: Snake.round1(rng() * W), y: Snake.round1(rng() * H), h: Math.floor(rng() * 8), t: Math.floor(rng() * 8) };
    const tx = Math.floor(rng() * W / cell) * cell;
    const ty = Math.floor(rng() * H / cell) * cell;
    const limits = { earliest: Math.floor(rng() * 4), gap: 2 + Math.floor(rng() * 5) };
    const r = solveRoute(start, tx, ty, R, cfg, limits, createRoute());
    if (!r) continue;
    found++;
    const what = JSON.stringify({ start, tx, ty, limits, r });
    assert.ok(touchTick(start, r, tx, ty, R, cfg) <= r.ticks, what);
    assert.ok(Math.abs(routeTicks(start, tx, ty, R, cfg, limits) - r.ticks) <= 1, what);
    assert.ok(r.count <= 3, what);
    if (r.count > 0) assert.ok(r.at[0] >= limits.earliest || start.t === r.h[0], what);
    for (let i = 1; i < r.count; i++) assert.ok(r.at[i] - r.at[i - 1] >= limits.gap, what);
    const dx = wrapDelta(tx - start.x, W);
    const dy = wrapDelta(ty - start.y, H);
    // Hasta `earliest` puede seguir alejándose, y después tiene que volver
    assert.ok(r.ticks <= octile(dx, dy) / cell + 8 + 2 * limits.earliest, what);
  }
  assert.ok(found > 1900, String(found));
});

test('straightTicks: si sigue derecho (terminando el giro en curso), cuándo toca', () => {
  assert.equal(straightTicks({ x: 120, y: 120, h: 0, t: 0 }, 240, 120, R, cfg), 10);
  assert.equal(straightTicks({ x: 120, y: 120, h: 0, t: 0 }, 240, 144, R, cfg), Infinity);   // dos filas abajo
  assert.equal(straightTicks({ x: 120, y: 120, h: 0, t: 0 }, 60, 120, R, cfg), Infinity);    // atrás
  const turning = { x: 300, y: 200, h: 1, t: 4 };
  const r = solveRoute(turning, 200, 229, R, cfg, { earliest: 0, gap: 3 }, createRoute());
  if (r.count === 0) assert.equal(straightTicks(turning, 200, 229, R, cfg), r.ticks);
  assert.equal(straightTicks(turning, 200, 229, R, cfg), touchTick(turning, createRoute(), 200, 229, R, cfg));
});

test('straightTicks: también toca yendo derecho por el lado largo de la arena', () => {
  // 400 px adelante; por el portal de atrás queda a 368, pero yendo derecho también se llega
  const t = straightTicks({ x: 300, y: 200, h: 0, t: 0 }, 700, 200, R, cfg);
  assert.ok(t >= 32 && t <= 34, String(t));
  // Y en vertical, hacia arriba: 230 px por el lado largo (el alto es 432)
  const v = straightTicks({ x: 300, y: 400, h: 6, t: 6 }, 300, 170, R, cfg);
  assert.ok(v >= 18 && v <= 20, String(v));
});
