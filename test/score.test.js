const test = require('node:test');
const assert = require('node:assert/strict');
const { SoundScore } = require('../public/js/audio/score.js');

const PENTA = [440, 493.88, 554.37, 659.25, 739.99];   // la, si, do#, mi, fa#
const of = (events, voice) => events.filter(e => e.voice === voice);
const steps = events => events.map(e => e.step);
// Lleva una nota a la octava de 440 a 880 Hz para compararla con la escala
function fold(hz) {
  while (hz >= 880) hz /= 2;
  while (hz < 440) hz *= 2;
  return hz;
}
const inScale = hz => PENTA.some(n => Math.abs(fold(hz) - n) < 0.5 || Math.abs(fold(hz) - n * 2) < 0.5);

test('cada evento de un compás cae en uno de sus 16 pasos, con voz, nivel y nota válidos', () => {
  for (const energy of [0, 1, 2]) {
    for (let n = 0; n < 40; n++) {
      const events = SoundScore.bar(n, energy);
      assert.ok(events.length > 0, `compás ${n} vacío`);
      let last = 0;
      for (const e of events) {
        assert.ok(Number.isInteger(e.step) && e.step >= 0 && e.step < 16, `paso ${e.step}`);
        assert.ok(e.step >= last, 'ordenados por paso');
        last = e.step;
        assert.ok(['golpe', 'bajo', 'tic', 'blip'].includes(e.voice), `voz ${e.voice}`);
        assert.ok(e.level > 0 && e.level <= 1, `nivel ${e.level}`);
        if (e.voice === 'bajo' || e.voice === 'blip') assert.ok(Number.isFinite(e.hz) && e.hz > 40 && e.hz < 3000, `nota ${e.hz}`);
      }
    }
  }
});

test('el mismo compás sale siempre igual', () => {
  assert.deepEqual(SoundScore.bar(5, 1), SoundScore.bar(5, 1));
  assert.deepEqual(SoundScore.bar(11, 2), SoundScore.bar(11, 2));
});

test('con energía 0 (el arranque) solo hay golpe y bajo', () => {
  for (let n = 0; n < 8; n++) {
    const events = SoundScore.bar(n, 0);
    assert.equal(of(events, 'tic').length, 0);
    assert.equal(of(events, 'blip').length, 0);
    assert.ok(of(events, 'golpe').length > 0 && of(events, 'bajo').length > 0);
  }
});

test('más energía, más eventos en el compás', () => {
  for (let n = 0; n < 16; n++) {
    const calm = SoundScore.bar(n, 0).length, normal = SoundScore.bar(n, 1).length, frenzy = SoundScore.bar(n, 2).length;
    assert.ok(calm < normal && normal < frenzy, `compás ${n}: ${calm}, ${normal}, ${frenzy}`);
  }
});

test('el golpe marca los cuatro tiempos y el bajo va entre ellos', () => {
  const events = SoundScore.bar(4, 1);
  assert.deepEqual(steps(of(events, 'golpe')), [0, 4, 8, 12]);
  for (const e of of(events, 'bajo')) assert.ok(e.step % 4 !== 0, `bajo en el tiempo ${e.step}`);
});

test('los dos compases de cada par repiten el motivo de blips, y el motivo cambia de un par a otro', () => {
  const motif = n => of(SoundScore.bar(n, 1), 'blip').map(e => [e.step, e.hz]);
  let changes = 0;
  for (let pair = 0; pair < 8; pair++) {
    assert.deepEqual(motif(pair * 2), motif(pair * 2 + 1), `par ${pair}`);
    assert.ok(motif(pair * 2).length >= 3, 'un motivo tiene al menos tres notas');
    if (pair > 0 && JSON.stringify(motif(pair * 2)) !== JSON.stringify(motif(pair * 2 - 2))) changes++;
  }
  assert.ok(changes >= 5, `el motivo cambió ${changes} veces en 7 pares`);
});

test('el bajo cambia de nota cada dos compases y vuelve a empezar a los ocho', () => {
  // La nota del compás: todas las del bajo menos la de paso (la última corchea, que anticipa la siguiente)
  const root = n => {
    const notes = [...new Set(of(SoundScore.bar(n, 1), 'bajo').filter(e => e.step !== 15).map(e => e.hz))];
    assert.equal(notes.length, 1, `compás ${n}: ${notes}`);
    return notes[0];
  };
  assert.equal(root(0), root(1));
  assert.notEqual(root(1), root(2));
  assert.equal(root(2), root(3));
  assert.notEqual(root(3), root(4));
  for (let n = 0; n < 8; n++) assert.equal(root(n), root(n + 8));
});

test('las notas salen solo de la pentatónica de la', () => {
  for (const energy of [0, 1, 2]) {
    for (let n = 0; n < 32; n++) {
      for (const e of SoundScore.bar(n, energy)) {
        if (e.voice === 'bajo' || e.voice === 'blip') assert.ok(inScale(e.hz), `${e.voice} ${e.hz} en el compás ${n}`);
      }
    }
  }
});

test('lo que sigue a un pulso de los últimos 10 s es medio compás sin nada en el pulso mismo', () => {
  for (let n = 0; n < 12; n++) {
    for (const half of [0, 1]) {
      const events = SoundScore.half(n, half, 2);
      assert.ok(events.length > 0);
      for (const e of events) assert.ok(e.step >= 1 && e.step <= 7, `paso ${e.step}`);
      // Es la misma música del compás, corrida para empezar en el pulso
      const expected = SoundScore.bar(n, 2)
        .filter(e => e.step > half * 8 && e.step < half * 8 + 8)
        .map(e => Object.assign({}, e, { step: e.step - half * 8 }));
      assert.deepEqual(events, expected);
    }
  }
});

test('cada pantalla tiene su atmósfera y solo la partida lleva ritmo', () => {
  const scenes = SoundScore.SCENES;
  assert.deepEqual(Object.keys(scenes).sort(), ['final', 'game', 'lobby', 'login', 'room']);
  for (const name of ['login', 'lobby', 'room', 'final']) {
    const scene = scenes[name];
    assert.ok(!scene.beat, `${name} no lleva ritmo`);
    assert.ok(scene.notes.length >= 3, `${name} tiene notas`);
    for (const v of scene.notes) {
      assert.ok(inScale(v.f), `${name}: ${v.f}`);
      assert.ok(v.every >= 5, `${name}: una nota no vuelve antes de 5 s`);   // un período de 0 colgaría el agendado
      assert.ok(v.at >= 0 && Math.abs(v.pan) <= 1);
    }
  }
  assert.equal(scenes.game.beat, true);
  // Las atmósferas se distinguen: ninguna repite el conjunto de notas de otra
  const sets = ['login', 'lobby', 'room', 'final'].map(n => scenes[n].notes.map(v => v.f).sort().join());
  assert.equal(new Set(sets).size, 4);
});

test('la sala suma ecos de sonar: notas de la escala, espaciadas', () => {
  const pings = SoundScore.SCENES.room.pings;
  assert.ok(pings.notes.length > 0 && pings.notes.every(inScale));
  assert.ok(pings.every[0] >= 3 && pings.every[1] >= pings.every[0]);
});
