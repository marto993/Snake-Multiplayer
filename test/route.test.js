const test = require('node:test');
const assert = require('node:assert/strict');
const Snake = require('../public/snakeClass.js');
const { buildRoomConfig } = require('../game/difficulty');
const { wrapPoint } = require('../game/geometry');
const { UNIT, headingIndex, headingAngle, notches, step, stateOf } = require('../game/route');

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
