const test = require('node:test');
const assert = require('node:assert/strict');
const { buildRoomConfig, consumableLimit, DEFAULT_ROUND_TIME } = require('../game/difficulty');

const levels = ['easy', 'medium', 'hard'].map(d => buildRoomConfig(d, { roundTime: 60 }));

test('nivel medio por defecto y ante valores desconocidos', () => {
  for (const v of [undefined, null, '', 'banana', 42, {}, 'toString', '__proto__']) {
    assert.equal(buildRoomConfig(v, { roundTime: 60 }).difficulty, 'medium');
  }
});

test('valores por nivel', () => {
  assert.deepEqual(levels.map(c => c.difficulty), ['easy', 'medium', 'hard']);
  assert.deepEqual(levels.map(c => c.gameSpeed), [70, 66, 60]);
  assert.deepEqual(levels.map(c => c.projectileCells), [3, 3, 3]);
  assert.deepEqual(levels.map(c => c.foodExtra), [17, 14, 13]);
  assert.deepEqual(levels.map(c => c.turnDegrees), [45, 45, 45]);
  assert.deepEqual(levels.map(c => c.shotCooldownMs), [200, 200, 200]);
  assert.deepEqual(levels.map(c => c.hitDamage), [3, 3, 3]);
  assert.deepEqual(levels.map(c => c.spawnShield), [3, 3, 3]);
  assert.deepEqual(levels.map(c => c.consumables.bigMouth), Array(3).fill({ enabled: true, spawnInterval: 12, duration: 6 }));
  // El abanico no vence: da 3 ráfagas que duran hasta usarlas (docs/GAMEPLAY_SPEC.md, etapa 5)
  assert.deepEqual(levels.map(c => c.consumables.fan), Array(3).fill({ enabled: true, spawnInterval: 12, shots: 3 }));
  assert.deepEqual(levels.map(c => c.bigMouthReach), [2.55, 2.55, 2.55]);
  assert.deepEqual(levels.map(c => c.fanDegrees), [12, 12, 12]);
  assert.deepEqual(levels.map(c => c.frenzy), Array(3).fill({ lastSeconds: 15, foodBoost: 1 }));
  assert.deepEqual(levels.map(c => c.consumables.immunity), [
    { enabled: true, spawnInterval: 6, duration: 5 },
    { enabled: true, spawnInterval: 8, duration: 4 },
    { enabled: true, spawnInterval: 10, duration: 3 }
  ]);
});

test('valores fijos en todos los niveles', () => {
  for (const c of levels) {
    assert.equal(c.maxPlayers, 8);
    assert.equal(c.minPlayers, 2);
    assert.equal(c.canvasWidth, 768);
    assert.equal(c.canvasHeight, 432);
    assert.equal(c.canvasWidth % c.segmentSize, 0);
    assert.equal(c.canvasHeight % c.segmentSize, 0);
    assert.equal(c.segmentSize, 12);
    assert.equal(c.startLength, 3);
    assert.equal(c.attacksEnabled, true);
  }
});

test('la partida dura un minuto si ROUND_TIME no dice otra cosa', () => {
  assert.equal(DEFAULT_ROUND_TIME, 60);
});

test('roundTime viene de afuera (override ROUND_TIME)', () => {
  assert.equal(buildRoomConfig('hard', { roundTime: 10 }).roundTime, 10);
});

test('cada llamada devuelve un objeto nuevo', () => {
  const a = buildRoomConfig('easy', { roundTime: 60 });
  a.consumables.immunity.duration = 99;
  assert.equal(buildRoomConfig('easy', { roundTime: 60 }).consumables.immunity.duration, 5);
});

test('consumableLimit: cuántos de cada tipo puede haber en el mapa', () => {
  assert.equal(consumableLimit('immunity', 2), 3);
  assert.equal(consumableLimit('immunity', 4), 5);
  assert.equal(consumableLimit('fan', 4), 1);
  assert.equal(consumableLimit('fan', 5), 2);
  assert.equal(consumableLimit('bigMouth', 8), 2);
  assert.equal(consumableLimit('otro', 3), 0);
});
