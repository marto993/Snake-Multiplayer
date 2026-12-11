/*
 * Partitura del fondo: la música de cada pantalla. No toca Web Audio: la toca js/audio/engine.js.
 * También carga en Node, para las pruebas (test/score.test.js).
 *
 *   SoundScore.SCENES[nombre] -> { step, level, delay, intro }
 *       las pantallas con música: login, lobby, room, final y game. step: cuánto dura un paso, en
 *       segundos (16 pasos por compás). Los menús comparten el paso, así al cambiar de pantalla el
 *       ritmo sigue y solo cambia el arreglo; la partida va más rápido. delay: segundos de espera
 *       antes de empezar. intro: compases de arranque (energía 0) antes del ritmo completo.
 *   SoundScore.bar(scene, n, energy) -> [{ step, voice, level, hz, steps }]
 *       el compás n de esa pantalla, ordenado por paso; una pantalla sin música da []. Voces: golpe,
 *       bajo, tic, blip (notas cortas) y pad (acorde largo; steps: cuántos pasos dura). bajo, blip
 *       y pad llevan su nota en hz. energy solo cuenta en la partida: 0 el arranque, 1 normal,
 *       2 el frenesí.
 *   SoundScore.half(n, half, energy) -> el medio compás de la partida (half: 0 o 1) que sigue a un
 *       pulso de los últimos 10 s: pasos 1 a 7, sin nada en el pulso mismo
 *
 * Todo sale de la pentatónica mayor de la (la, si, do#, mi, fa#), la misma de los efectos, así
 * cualquier efecto cae bien sobre cualquier fondo. El bajo recorre la, fa#, si, mi: cambia cada dos
 * compases y vuelve a empezar a los ocho.
 */
(function (global) {
  'use strict';

  const BAR_STEPS = 16;
  const PENTA = [440, 493.88, 554.37, 659.25, 739.99];
  const ROOTS = [110, 92.5, 123.47, 82.41];          // la, fa#, si, mi
  const FIFTHS = [164.81, 138.59, 185.0, 123.47];    // la quinta de cada una
  // El acorde largo que acompaña a cada nota del bajo (dos notas, en el registro medio)
  const PADS = [[277.18, 329.63], [220.0, 277.18], [246.94, 369.99], [246.94, 329.63]];
  // Sala de espera: el bajo no se mueve del la y el acorde queda sin resolver
  const ROOM_PADS = [[220.0, 329.63], [246.94, 329.63]];
  const SONAR = [880, 1108.73, 1318.51];
  // Ritmos del motivo de blips: en qué pasos del compás suena
  const CELLS = [
    [0, 3, 6, 10, 12],
    [2, 5, 8, 11, 14],
    [0, 2, 6, 8, 12],
    [3, 5, 10, 13, 15]
  ];

  const SCENES = {
    // Los menús: 100 por minuto, relajado. La partida: 120, dos tiempos por segundo, así el pulso
    // de los últimos 10 s cae justo en un tiempo.
    login: { step: 0.15, level: 1.5 },
    lobby: { step: 0.15, level: 1.3 },
    room: { step: 0.15, level: 1.3 },
    final: { step: 0.15, level: 1.1, delay: 2.4 },   // deja sonar el arpegio del final
    game: { step: 0.125, level: 1.4, intro: 2 }
  };

  // Azar repetible (mulberry32): el mismo compás sale siempre igual
  function rng(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // El motivo de un par de compases: un ritmo y un recorrido corto por dos octavas de la escala,
  // de 220 a 740 Hz: por debajo del chirrido de comer (880 Hz), para que no se confundan
  function motif(pair) {
    const rand = rng(pair * 7919 + 17);
    const cell = Math.floor(rand() * CELLS.length);
    let degree = 2 + Math.floor(rand() * 4);
    const notes = CELLS[cell].map(function (step) {
      degree += Math.floor(rand() * 4) - 1;   // baja uno, se queda, sube uno o sube dos
      if (degree < 0) degree = 1;
      if (degree > 9) degree = 8;
      return { step: step, hz: PENTA[degree % 5] * (degree >= 5 ? 1 : 0.5) };
    });
    return { cell: cell, notes: notes };
  }

  // Cada estilo escribe su compás con add(step, voice, level, hz, steps)
  const STYLES = {
    // Entrada: lo mínimo. Un golpe, dos notas de bajo y una sola nota larga.
    login: function (n, energy, add) {
      const k = Math.floor(n / 2) % ROOTS.length;
      add(0, 'pad', 0.8, PADS[k][1], BAR_STEPS);
      add(0, 'golpe', 0.8);
      add(0, 'bajo', 1, ROOTS[k]);
      add(10, 'bajo', 0.7, ROOTS[k]);
    },

    // Menú: el ritmo completo, relajado. Golpe en el uno y a contratiempo, tic en el dos y el
    // cuatro, un bajo que canta y el motivo de notas.
    lobby: function (n, energy, add) {
      const pair = Math.floor(n / 2), k = pair % ROOTS.length;
      PADS[k].forEach(function (hz) { add(0, 'pad', 1, hz, BAR_STEPS); });
      add(0, 'golpe', 1);
      add(10, 'golpe', 0.8);
      [2, 6, 10, 14].forEach(function (step) { add(step, 'tic', 0.4); });
      add(4, 'tic', 1);
      add(12, 'tic', 1);
      add(0, 'bajo', 1, ROOTS[k]);
      add(6, 'bajo', 0.7, ROOTS[k]);
      add(10, 'bajo', 0.8, FIFTHS[k]);
      if (n % 2 === 1) add(14, 'bajo', 0.6, ROOTS[(k + 1) % ROOTS.length]);   // anticipa la nota que viene
      motif(pair).notes.forEach(function (note) { add(note.step, 'blip', note.step % 4 === 0 ? 0.85 : 0.7, note.hz); });
    },

    // Sala de espera: el bajo insiste en el la, los tics corren como un reloj y, compás por medio,
    // un eco de sonar rebota cada vez más bajo.
    room: function (n, energy, add) {
      const pair = Math.floor(n / 2);
      ROOM_PADS[pair % ROOM_PADS.length].forEach(function (hz) { add(0, 'pad', 1, hz, BAR_STEPS); });
      add(0, 'golpe', 1);
      add(8, 'golpe', 0.7);
      for (let step = 1; step < BAR_STEPS; step++) {
        if (step % 2 === 1) add(step, 'tic', 0.3);
        else if (step % 4 === 2) add(step, 'tic', 0.55);
      }
      [[0, 1], [6, 0.7], [8, 0.8], [14, 0.6]].forEach(function (b) { add(b[0], 'bajo', b[1], ROOTS[0]); });
      if (n % 2 === 0) {
        const hz = SONAR[Math.floor(rng(pair * 104729 + 5)() * SONAR.length)];
        [[0, 0.7], [3, 0.4], [6, 0.22], [9, 0.12]].forEach(function (b) { add(b[0], 'blip', b[1], hz); });
      }
    },

    // Final: el del menú con más rebote y todo una octava arriba
    final: function (n, energy, add) {
      const pair = Math.floor(n / 2), k = pair % ROOTS.length;
      PADS[k].forEach(function (hz) { add(0, 'pad', 1, hz * 2, BAR_STEPS); });
      add(0, 'golpe', 1);
      add(6, 'golpe', 0.7);
      add(10, 'golpe', 0.85);
      [0, 2, 6, 8, 10, 14].forEach(function (step) { add(step, 'tic', 0.5); });
      add(4, 'tic', 1);
      add(12, 'tic', 1);
      add(0, 'bajo', 1, ROOTS[k]);
      add(6, 'bajo', 0.7, FIFTHS[k]);
      add(10, 'bajo', 0.85, ROOTS[k]);
      add(14, 'bajo', 0.6, FIFTHS[k]);
      motif(pair).notes.forEach(function (note) { add(note.step, 'blip', note.step % 4 === 0 ? 0.9 : 0.75, note.hz * 2); });
    },

    // Partida: empuja. Golpe en los cuatro tiempos, bajo entre ellos, tics y el motivo.
    game: function (n, energy, add) {
      const pair = Math.floor(n / 2), k = pair % ROOTS.length;
      // En el arranque, el golpe marca solo el primer tiempo y el tercero
      (energy === 0 ? [0, 8] : [0, 4, 8, 12]).forEach(function (step) { add(step, 'golpe', step % 8 === 0 ? 1 : 0.6); });
      [2, 6, 10, 14].forEach(function (step) { add(step, 'bajo', 1, ROOTS[k]); });
      if (n % 2 === 1) add(15, 'bajo', 0.6, ROOTS[(k + 1) % ROOTS.length]);   // nota de paso hacia la que viene
      if (energy === 0) return;
      // Tic: corcheas, más marcadas entre los tiempos; en el frenesí, semicorcheas
      for (let step = 0; step < BAR_STEPS; step++) {
        if (step % 2 === 1) { if (energy === 2) add(step, 'tic', 0.4); }
        else add(step, 'tic', step % 4 === 2 ? 1 : 0.5);
      }
      // Blips: el motivo del par. En el frenesí se suma un segundo ritmo, más suave y en la octava alta.
      const m = motif(pair);
      m.notes.forEach(function (note) { add(note.step, 'blip', note.step % 4 === 0 ? 1 : 0.8, note.hz); });
      if (energy === 2) {
        CELLS[(m.cell + 1) % CELLS.length].forEach(function (step, i) {
          const hz = m.notes[i % m.notes.length].hz;
          add(step, 'blip', 0.5, hz < 440 ? hz * 2 : hz);
        });
      }
    }
  };

  function bar(scene, n, energy) {
    const style = Object.prototype.hasOwnProperty.call(STYLES, scene) ? STYLES[scene] : null;
    if (!style) return [];
    const events = [];
    style(Math.max(0, Math.floor(n) || 0), energy >= 2 ? 2 : (energy >= 1 ? 1 : 0), function (step, voice, level, hz, steps) {
      const e = { step: step, voice: voice, level: level };
      if (hz) e.hz = hz;
      if (steps) e.steps = steps;
      events.push(e);
    });
    return events.sort(function (a, b) { return a.step - b.step; });
  }

  function half(n, h, energy) {
    const from = (h ? 1 : 0) * (BAR_STEPS / 2);
    return bar('game', n, energy)
      .filter(function (e) { return e.step > from && e.step < from + BAR_STEPS / 2; })
      .map(function (e) { return Object.assign({}, e, { step: e.step - from }); });
  }

  global.SoundScore = { BAR_STEPS: BAR_STEPS, SCENES: SCENES, bar: bar, half: half };
})(typeof window !== 'undefined' ? window : this);
