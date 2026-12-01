const test = require('node:test');
const assert = require('node:assert/strict');
const { movementStats, playMatch, parseEntry, PERSONAS } = require('../tools/bot-duel');
const { SKILLS } = require('../game/bots');

const stats = (headings, presses = []) => movementStats({ headings, presses, eaten: 10, passes: 0, tickMs: 66 });

test('derecho: ni giros ni vueltas', () => {
  const s = stats(Array(200).fill(0));
  assert.equal(s.turnsPerSec, 0);
  assert.equal(s.loopsPerMin, 0);
  assert.equal(s.zigzagPct, 0);
});

test('zigzag: girar y volver enseguida', () => {
  const h = [];
  for (let i = 0; i < 20; i++) h.push(0, 0, 1, 1);
  const s = stats(h);
  assert.ok(s.zigzagPct > 90, String(s.zigzagPct));
  assert.ok(s.shortPct > 90, String(s.shortPct));
});

test('una vuelta: ocho muescas seguidas hacia el mismo lado', () => {
  assert.ok(stats([0, 1, 2, 3, 4, 5, 6, 7, 0, 0, 0]).loopsPerMin > 0);
  assert.equal(stats([0, 1, 2, 3, 4, 4, 4, 3, 2, 1, 0]).loopsPerMin, 0);
});

test('esquivar y volver no cuenta como zigzag, pero sí en el total', () => {
  const presses = [{ tick: 2, h: 1, why: 'dodge' }, { tick: 4, h: 0, why: 'route' }];
  const s = stats([0, 0, 1, 1, 0, 0], presses);
  assert.equal(s.zigzagPct, 0);
  assert.ok(s.zigzagAllPct > 0);
});

test('pasadas cada 100 comidas', () => {
  const s = movementStats({ headings: [0, 0], presses: [], eaten: 40, passes: 10, tickMs: 66 });
  assert.equal(s.passesPer100, 25);
});

test('playMatch con record: trae movimiento y costo por paso', () => {
  const m = playMatch(['hard', 'hard'], { seed: 3, time: 20, record: true });
  assert.ok(m.players.every(p => p.movement && Number.isFinite(p.movement.turnsPerSec)));
  assert.ok(m.players.some(p => p.movement.turnsPerSec > 0));
  assert.equal(m.thinkPerTick.length, m.ticks);
});

test('las entradas aceptan niveles e imitadores', () => {
  assert.equal(parseEntry('hard').skill, SKILLS.hard);
  assert.equal(parseEntry('persona:bueno').skill, PERSONAS.bueno);
  assert.throws(() => parseEntry('persona:experto'));
  assert.throws(() => parseEntry('imposible'));
  const m = playMatch(['persona:casual', 'medium'], { seed: 2, time: 20 });
  assert.equal(m.players[0].level, 'persona:casual');
});

test('los imitadores no dependen de SKILLS: calibrar los niveles no los cambia', () => {
  const before = JSON.stringify(PERSONAS);
  const saved = SKILLS.hard.delay;
  SKILLS.hard.delay = 99;
  try {
    assert.equal(JSON.stringify(PERSONAS), before);
    assert.notEqual(PERSONAS.bueno.delay, 99);
  } finally {
    SKILLS.hard.delay = saved;
  }
});
