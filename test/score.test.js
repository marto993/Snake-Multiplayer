const test = require('node:test');
const assert = require('node:assert/strict');
const { SoundScore } = require('../public/js/audio/score.js');

const PENTA = [440, 493.88, 554.37, 659.25, 739.99];   // la, si, do#, mi, fa#
const MENUS = ['login', 'lobby', 'room', 'final'];
const VOICES = ['golpe', 'bajo', 'tic', 'blip', 'pad'];
const TUNED = ['bajo', 'blip', 'pad'];                 // las voces que llevan nota
const game = (n, energy) => SoundScore.bar('game', n, energy);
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
  for (const scene of MENUS.concat('game')) {
    for (const energy of [0, 1, 2]) {
      for (let n = 0; n < 40; n++) {
        const events = SoundScore.bar(scene, n, energy);
        assert.ok(events.length > 0, `${scene}: compás ${n} vacío`);
        let last = 0;
        for (const e of events) {
          assert.ok(Number.isInteger(e.step) && e.step >= 0 && e.step < 16, `paso ${e.step}`);
          assert.ok(e.step >= last, 'ordenados por paso');
          last = e.step;
          assert.ok(VOICES.includes(e.voice), `voz ${e.voice}`);
          assert.ok(e.level > 0 && e.level <= 1, `nivel ${e.level}`);
          if (TUNED.includes(e.voice)) assert.ok(Number.isFinite(e.hz) && e.hz > 40 && e.hz < 3000, `${scene}: nota ${e.hz}`);
          if (e.voice === 'pad') assert.ok(Number.isInteger(e.steps) && e.steps >= 1, `largo ${e.steps}`);
        }
      }
    }
  }
});

test('el mismo compás sale siempre igual', () => {
  assert.deepEqual(game(5, 1), game(5, 1));
  assert.deepEqual(game(11, 2), game(11, 2));
  for (const scene of MENUS) assert.deepEqual(SoundScore.bar(scene, 7, 1), SoundScore.bar(scene, 7, 1));
});

test('las notas salen solo de la pentatónica de la, en todas las pantallas', () => {
  for (const scene of MENUS.concat('game')) {
    for (const energy of [0, 1, 2]) {
      for (let n = 0; n < 32; n++) {
        for (const e of SoundScore.bar(scene, n, energy)) {
          if (TUNED.includes(e.voice)) assert.ok(inScale(e.hz), `${scene}: ${e.voice} ${e.hz} en el compás ${n}`);
        }
      }
    }
  }
});

test('una pantalla sin partitura (la cuenta regresiva) es silencio', () => {
  assert.deepEqual(SoundScore.bar('cuenta', 0, 1), []);
  assert.deepEqual(SoundScore.bar(null, 3, 1), []);
});

// ---- Los menús

test('todas las pantallas se apoyan en un ritmo: cada compás tiene su golpe en el primer tiempo y su bajo', () => {
  for (const scene of MENUS) {
    for (let n = 0; n < 16; n++) {
      const events = SoundScore.bar(scene, n, 1);
      assert.ok(of(events, 'golpe').some(e => e.step === 0), `${scene}: compás ${n} sin golpe en el primer tiempo`);
      assert.ok(of(events, 'bajo').length > 0, `${scene}: compás ${n} sin bajo`);
    }
  }
});

test('en los menús un acorde largo sostiene cada compás entero; en la partida no hay', () => {
  for (const scene of MENUS) {
    for (let n = 0; n < 8; n++) {
      const pads = of(SoundScore.bar(scene, n, 1), 'pad');
      assert.ok(pads.length > 0, `${scene}: compás ${n} sin acorde`);
      for (const p of pads) assert.deepEqual([p.step, p.steps], [0, 16]);
    }
  }
  for (let n = 0; n < 8; n++) assert.equal(of(game(n, 1), 'pad').length, 0);
});

test('los menús comparten el paso (el ritmo no se corta al cambiar de pantalla) y van más lento que la partida', () => {
  const step = SoundScore.SCENES.lobby.step;
  for (const scene of MENUS) assert.equal(SoundScore.SCENES[scene].step, step, scene);
  assert.ok(step > SoundScore.SCENES.game.step);
  // En la partida, ocho pasos son un segundo: el pulso de los últimos 10 s cae justo en un tiempo
  assert.equal(SoundScore.SCENES.game.step * 8, 1);
});

test('cada pantalla suena distinto', () => {
  const signature = scene => JSON.stringify([0, 1, 2, 3].map(n => SoundScore.bar(scene, n, 1).map(e => [e.step, e.voice, e.hz])));
  assert.equal(new Set(MENUS.map(signature)).size, MENUS.length);
});

test('la entrada es la más despojada', () => {
  for (let n = 0; n < 8; n++) {
    const login = SoundScore.bar('login', n, 1).length;
    for (const scene of ['lobby', 'room', 'final']) {
      assert.ok(login < SoundScore.bar(scene, n, 1).length, `compás ${n}: login ${login}, ${scene}`);
    }
  }
});

test('el menú y el final llevan un motivo de notas; la entrada y la sala, no', () => {
  for (let n = 0; n < 8; n++) {
    assert.ok(of(SoundScore.bar('lobby', n, 1), 'blip').length >= 3);
    assert.ok(of(SoundScore.bar('final', n, 1), 'blip').length >= 3);
    assert.equal(of(SoundScore.bar('login', n, 1), 'blip').length, 0);
  }
});

test('la sala de espera trae un eco de sonar: la misma nota que rebota cada vez más bajo', () => {
  let echoes = 0;
  for (let n = 0; n < 8; n++) {
    const blips = of(SoundScore.bar('room', n, 1), 'blip');
    if (!blips.length) continue;
    echoes++;
    assert.ok(blips.length >= 3, `compás ${n}: ${blips.length} rebotes`);
    assert.equal(new Set(blips.map(e => e.hz)).size, 1, 'siempre la misma nota');
    for (let i = 1; i < blips.length; i++) {
      assert.ok(blips[i].step > blips[i - 1].step && blips[i].level < blips[i - 1].level, `rebote ${i}`);
    }
  }
  assert.ok(echoes >= 2 && echoes < 8, `hay eco en algunos compases, no en todos: ${echoes}`);
});

// ---- La partida

test('partida: con energía 0 (el arranque) solo hay golpe y bajo', () => {
  for (let n = 0; n < 8; n++) {
    const events = game(n, 0);
    assert.equal(of(events, 'tic').length, 0);
    assert.equal(of(events, 'blip').length, 0);
    assert.ok(of(events, 'golpe').length > 0 && of(events, 'bajo').length > 0);
  }
});

test('partida: más energía, más eventos en el compás', () => {
  for (let n = 0; n < 16; n++) {
    const calm = game(n, 0).length, normal = game(n, 1).length, frenzy = game(n, 2).length;
    assert.ok(calm < normal && normal < frenzy, `compás ${n}: ${calm}, ${normal}, ${frenzy}`);
  }
});

test('partida: el golpe marca los cuatro tiempos y el bajo va entre ellos', () => {
  const events = game(4, 1);
  assert.deepEqual(steps(of(events, 'golpe')), [0, 4, 8, 12]);
  for (const e of of(events, 'bajo')) assert.ok(e.step % 4 !== 0, `bajo en el tiempo ${e.step}`);
});

test('partida: los dos compases de cada par repiten el motivo de blips, y el motivo cambia de un par a otro', () => {
  const motif = n => of(game(n, 1), 'blip').map(e => [e.step, e.hz]);
  let changes = 0;
  for (let pair = 0; pair < 8; pair++) {
    assert.deepEqual(motif(pair * 2), motif(pair * 2 + 1), `par ${pair}`);
    assert.ok(motif(pair * 2).length >= 3, 'un motivo tiene al menos tres notas');
    if (pair > 0 && JSON.stringify(motif(pair * 2)) !== JSON.stringify(motif(pair * 2 - 2))) changes++;
  }
  assert.ok(changes >= 5, `el motivo cambió ${changes} veces en 7 pares`);
});

test('partida: el bajo cambia de nota cada dos compases y vuelve a empezar a los ocho', () => {
  // La nota del compás: todas las del bajo menos la de paso (la última corchea, que anticipa la siguiente)
  const root = n => {
    const notes = [...new Set(of(game(n, 1), 'bajo').filter(e => e.step !== 15).map(e => e.hz))];
    assert.equal(notes.length, 1, `compás ${n}: ${notes}`);
    return notes[0];
  };
  assert.equal(root(0), root(1));
  assert.notEqual(root(1), root(2));
  assert.equal(root(2), root(3));
  assert.notEqual(root(3), root(4));
  for (let n = 0; n < 8; n++) assert.equal(root(n), root(n + 8));
});

test('partida: lo que sigue a un pulso de los últimos 10 s es medio compás sin nada en el pulso mismo', () => {
  for (let n = 0; n < 12; n++) {
    for (const half of [0, 1]) {
      const events = SoundScore.half(n, half, 2);
      assert.ok(events.length > 0);
      for (const e of events) assert.ok(e.step >= 1 && e.step <= 7, `paso ${e.step}`);
      // Es la misma música del compás, corrida para empezar en el pulso
      const expected = game(n, 2)
        .filter(e => e.step > half * 8 && e.step < half * 8 + 8)
        .map(e => Object.assign({}, e, { step: e.step - half * 8 }));
      assert.deepEqual(events, expected);
    }
  }
});
