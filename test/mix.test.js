const test = require('node:test');
const assert = require('node:assert/strict');
const { SoundMix } = require('../public/js/audio/mix.js');

const W = 768;   // ancho del mundo
const cues = (data, me = 'yo') => SoundMix.frame(data, me, W);

test('un frame sin eventos no suena', () => {
  assert.deepEqual(cues({}), []);
  assert.deepEqual(cues({ projectileEvents: [], foodEvents: [], hitEvents: [], blockEvents: [], consumableEvents: [] }), []);
});

test('mi disparo suena a pleno y casi al centro', () => {
  assert.deepEqual(cues({ projectileEvents: [{ id: 'a', playerId: 'yo', x: 384, y: 100 }] }),
    [{ name: 'disparo', gain: 1, pan: 0 }]);
  assert.deepEqual(cues({ projectileEvents: [{ id: 'a', playerId: 'yo', x: 768, y: 100 }] }),
    [{ name: 'disparo', gain: 1, pan: 0.25 }]);
});

test('el disparo de un rival suena más bajo y del lado donde ocurre', () => {
  assert.deepEqual(cues({ projectileEvents: [{ id: 'a', playerId: 'rival', x: 0, y: 100 }] }),
    [{ name: 'disparo', gain: 0.35, pan: -0.7 }]);
  assert.deepEqual(cues({ projectileEvents: [{ id: 'a', playerId: 'rival', x: 768, y: 100 }] }),
    [{ name: 'disparo', gain: 0.35, pan: 0.7 }]);
});

test('el abanico es un solo disparo: los laterales no suman', () => {
  const fan = [
    { id: 'a', playerId: 'yo', x: 384, y: 100 },
    { id: 'b', playerId: 'yo', x: 384, y: 100, spread: true },
    { id: 'c', playerId: 'yo', x: 384, y: 100, spread: true }
  ];
  assert.deepEqual(cues({ projectileEvents: fan }), [{ name: 'disparo', gain: 1, pan: 0 }]);
});

test('dos disparos en el mismo frame suenan una vez, como el más fuerte', () => {
  const data = { projectileEvents: [{ id: 'a', playerId: 'rival', x: 0, y: 0 }, { id: 'b', playerId: 'yo', x: 384, y: 0 }] };
  assert.deepEqual(cues(data), [{ name: 'disparo', gain: 1, pan: 0 }]);
});

test('comer suena solo cuando como yo, una vez por frame', () => {
  assert.deepEqual(cues({ foodEvents: [{ playerId: 'rival', x: 100, y: 100, score: 3 }] }), []);
  const mine = [{ playerId: 'yo', x: 0, y: 100, score: 1 }, { playerId: 'yo', x: 12, y: 100, score: 5 }];
  assert.deepEqual(cues({ foodEvents: mine }), [{ name: 'comer', gain: 1, pan: -0.25 }]);
});

test('impacto: a pleno si me pegan, un poco menos si pego yo, bajo entre rivales', () => {
  const hit = (targetId, attackerId, x) => ({ hitEvents: [{ targetId, attackerId, x, y: 50, segmentsLost: 3 }] });
  assert.deepEqual(cues(hit('yo', 'rival', 768)), [{ name: 'impacto', gain: 1, pan: 0.25 }]);
  assert.deepEqual(cues(hit('rival', 'yo', 0)), [{ name: 'impacto', gain: 0.8, pan: -0.7 }]);
  assert.deepEqual(cues(hit('rival', 'otro', 768)), [{ name: 'impacto', gain: 0.3, pan: 0.7 }]);
});

test('una eliminación suena como eliminación, no como impacto', () => {
  const out = (targetId, attackerId) => ({ hitEvents: [{ targetId, attackerId, x: 384, y: 50, segmentsLost: 2, eliminated: true }] });
  assert.deepEqual(cues(out('yo', 'rival')), [{ name: 'eliminacion', gain: 1, pan: 0 }]);
  assert.deepEqual(cues(out('rival', 'yo')), [{ name: 'eliminacion', gain: 1, pan: 0 }]);
  assert.deepEqual(cues(out('rival', 'otro')), [{ name: 'eliminacion', gain: 0.8, pan: 0 }]);
});

test('el escudo que bloquea suena como un poder, solo si el escudo es mío', () => {
  assert.deepEqual(cues({ blockEvents: [{ playerId: 'yo', attackerId: 'rival', x: 384, y: 0 }] }),
    [{ name: 'poder', gain: 0.7, pan: 0 }]);
  assert.deepEqual(cues({ blockEvents: [{ playerId: 'rival', attackerId: 'yo', x: 384, y: 0 }] }), []);
});

test('tomar un poder suena solo cuando lo tomo yo, sea cual sea', () => {
  const pick = (playerId, consumableType) => ({ consumableEvents: [{ playerId, consumableType, x: 384, y: 0 }] });
  for (const type of ['immunity', 'bigMouth', 'fan']) {
    assert.deepEqual(cues(pick('yo', type)), [{ name: 'poder', gain: 1, pan: 0 }]);
  }
  assert.deepEqual(cues(pick('rival', 'fan')), []);
});

test('quien mira oye todo como ajeno y no oye comidas ni poderes', () => {
  const data = {
    projectileEvents: [{ id: 'a', playerId: 'rival', x: 768, y: 0 }],
    foodEvents: [{ playerId: 'rival', x: 0, y: 0, score: 1 }],
    hitEvents: [{ targetId: 'otro', attackerId: 'rival', x: 0, y: 0, segmentsLost: 3 }],
    blockEvents: [{ playerId: 'otro', attackerId: 'rival', x: 0, y: 0 }],
    consumableEvents: [{ playerId: 'rival', consumableType: 'fan', x: 0, y: 0 }]
  };
  assert.deepEqual(cues(data, null), [
    { name: 'disparo', gain: 0.35, pan: 0.7 },
    { name: 'impacto', gain: 0.3, pan: -0.7 }
  ]);
});

test('un frame con todo: un sonido por tipo, en orden', () => {
  const data = {
    projectileEvents: [{ id: 'a', playerId: 'yo', x: 384, y: 0 }],
    foodEvents: [{ playerId: 'yo', x: 384, y: 0, score: 2 }],
    hitEvents: [
      { targetId: 'rival', attackerId: 'otro', x: 0, y: 0, segmentsLost: 3 },
      { targetId: 'yo', attackerId: 'rival', x: 384, y: 0, segmentsLost: 3 },
      { targetId: 'otro', attackerId: 'rival', x: 384, y: 0, segmentsLost: 1, eliminated: true }
    ],
    blockEvents: [{ playerId: 'yo', attackerId: 'rival', x: 384, y: 0 }],
    consumableEvents: [{ playerId: 'yo', consumableType: 'immunity', x: 384, y: 0 }]
  };
  assert.deepEqual(cues(data), [
    { name: 'disparo', gain: 1, pan: 0 },
    { name: 'comer', gain: 1, pan: 0 },
    { name: 'impacto', gain: 1, pan: 0 },
    { name: 'eliminacion', gain: 0.8, pan: 0 },
    { name: 'poder', gain: 1, pan: 0 }
  ]);
});

test('el paneo nunca sale de rango ni queda sin número', () => {
  const shot = x => ({ projectileEvents: [{ id: 'a', playerId: 'rival', x, y: 0 }] });
  assert.equal(cues(shot(-50))[0].pan, -0.7);
  assert.equal(cues(shot(5000))[0].pan, 0.7);
  assert.equal(SoundMix.frame(shot(100), 'yo', 0)[0].pan, 0);          // sin ancho del mundo
  assert.equal(cues({ projectileEvents: [{ id: 'a', playerId: 'rival' }] })[0].pan, 0);   // sin posición
});

test('el botón de sonido recorre: todo, solo efectos, apagado', () => {
  assert.equal(SoundMix.nextMode('all'), 'sfx');
  assert.equal(SoundMix.nextMode('sfx'), 'off');
  assert.equal(SoundMix.nextMode('off'), 'all');
});

test('una preferencia guardada que no se entiende vale como todo encendido', () => {
  assert.equal(SoundMix.readMode('sfx'), 'sfx');
  assert.equal(SoundMix.readMode('off'), 'off');
  assert.equal(SoundMix.readMode(null), 'all');
  assert.equal(SoundMix.readMode('basura'), 'all');
  assert.equal(SoundMix.nextMode('basura'), 'sfx');
});

test('lo guardado de antes se lee como volúmenes', () => {
  assert.deepEqual(SoundMix.readSettings('all'), { sfx: 100, music: 100, muted: false });
  assert.deepEqual(SoundMix.readSettings('sfx'), { sfx: 100, music: 0, muted: false });
  assert.deepEqual(SoundMix.readSettings('off'), { sfx: 100, music: 100, muted: true });
  assert.deepEqual(SoundMix.readSettings(null), { sfx: 100, music: 100, muted: false });
  assert.deepEqual(SoundMix.readSettings('{basura'), { sfx: 100, music: 100, muted: false });
  assert.deepEqual(SoundMix.readSettings('null'), { sfx: 100, music: 100, muted: false });
});

test('los volúmenes guardados se redondean a pasos de 5 dentro de 0 a 100', () => {
  assert.deepEqual(SoundMix.readSettings('{"sfx":82,"music":-4,"muted":1}'), { sfx: 80, music: 0, muted: true });
  assert.deepEqual(SoundMix.readSettings('{"sfx":300,"music":"x"}'), { sfx: 100, music: 100, muted: false });
  assert.deepEqual(SoundMix.readSettings('{"sfx":40,"music":15,"muted":false}'), { sfx: 40, music: 15, muted: false });
  assert.equal(SoundMix.clampVolume(47.4), 45);
  assert.equal(SoundMix.clampVolume(48), 50);
  assert.equal(SoundMix.clampVolume('60'), 60);
  assert.equal(SoundMix.clampVolume(undefined), 100);
});

test('la curva de volumen va de silencio a pleno y siempre crece', () => {
  assert.equal(SoundMix.volumeGain(0), 0);
  assert.equal(SoundMix.volumeGain(100), 1);
  assert.equal(SoundMix.volumeGain(50), 0.25);
  for (let v = 5; v <= 100; v += 5) assert.ok(SoundMix.volumeGain(v) > SoundMix.volumeGain(v - 5));
});

test('silenciar no toca los volúmenes; volver con todo en 0 los lleva a 100', () => {
  assert.deepEqual(SoundMix.toggleMute({ sfx: 40, music: 0, muted: false }), { sfx: 40, music: 0, muted: true });
  assert.deepEqual(SoundMix.toggleMute({ sfx: 40, music: 0, muted: true }), { sfx: 40, music: 0, muted: false });
  assert.deepEqual(SoundMix.toggleMute({ sfx: 0, music: 0, muted: true }), { sfx: 100, music: 100, muted: false });
  // con los dos en 0, silenciar no se oiría: la M siempre hace algo audible
  assert.deepEqual(SoundMix.toggleMute({ sfx: 0, music: 0, muted: false }), { sfx: 100, music: 100, muted: false });
});

test('el icono del botón sigue al volumen más alto', () => {
  assert.equal(SoundMix.iconLevel({ sfx: 100, music: 0, muted: false }), 'high');
  assert.equal(SoundMix.iconLevel({ sfx: 55, music: 0, muted: false }), 'high');
  assert.equal(SoundMix.iconLevel({ sfx: 50, music: 30, muted: false }), 'low');
  assert.equal(SoundMix.iconLevel({ sfx: 0, music: 0, muted: false }), 'off');
  assert.equal(SoundMix.iconLevel({ sfx: 100, music: 100, muted: true }), 'off');
});
