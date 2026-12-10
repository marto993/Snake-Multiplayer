/*
 * Partitura del ambiente: qué suena de fondo en cada pantalla. No toca Web Audio: la toca
 * js/audio/engine.js. También carga en Node, para las pruebas (test/score.test.js).
 *
 *   SoundScore.SCENES[nombre]   la atmósfera de cada pantalla: login, lobby, room, final y game
 *       notes: notas largas y sueltas. Cada una vuelve con su propio período (every, en segundos)
 *         y, como los períodos no coinciden, la combinación no se repite. at: cuándo entra por
 *         primera vez. attack y tail: cuánto tarda en crecer y con qué constante se apaga.
 *       pings (solo la sala): un eco de sonar cada tantos segundos (every: mínimo y máximo).
 *       beat (solo la partida): el fondo es el ritmo de bar().
 *   SoundScore.bar(n, energy) -> [{ step, voice, level, hz }]
 *       el compás n de la partida: 16 pasos de STEP_SECONDS, ordenados. energy: 0 el arranque,
 *       1 normal, 2 el frenesí. Voces: golpe (los cuatro tiempos), bajo (entre los tiempos, con
 *       su nota en hz), tic y blip (el motivo, con su nota en hz).
 *   SoundScore.half(n, half, energy) -> lo mismo para el medio compás (half: 0 o 1) que sigue a
 *       un pulso de los últimos 10 s: pasos 1 a 7, sin nada en el pulso mismo
 *
 * Todo sale de la pentatónica mayor de la (la, si, do#, mi, fa#), la misma de los efectos, así
 * cualquier efecto cae bien sobre cualquier fondo.
 */
(function (global) {
  'use strict';

  // 120 por minuto: dos tiempos por segundo, así el pulso de los últimos 10 s cae justo en un tiempo
  const STEP_SECONDS = 0.125;
  const BAR_STEPS = 16;
  const PENTA = [440, 493.88, 554.37, 659.25, 739.99];
  const ROOTS = [110, 92.5, 123.47, 82.41];   // la, fa#, si, mi: el bajo cambia cada dos compases
  // Ritmos del motivo de blips: en qué pasos del compás suena
  const CELLS = [
    [0, 3, 6, 10, 12],
    [2, 5, 8, 11, 14],
    [0, 2, 6, 8, 12],
    [3, 5, 10, 13, 15]
  ];

  const SCENES = {
    // Llegada: pocas notas, quintas abiertas
    login: {
      level: 1, attack: 3, tail: 2.2,
      notes: [
        { f: 220.0, every: 21.7, at: 1.0, pan: -0.4 },
        { f: 329.63, every: 27.1, at: 6.5, pan: 0.4 },
        { f: 440.0, every: 33.4, at: 13.0, pan: 0 }
      ]
    },
    // Menú: el acorde completo, calmo
    lobby: {
      level: 1, attack: 3, tail: 2.2,
      notes: [
        { f: 220.0, every: 23.3, at: 1.0, pan: -0.5 },
        { f: 329.63, every: 19.7, at: 4.2, pan: 0.35 },
        { f: 440.0, every: 21.1, at: 7.3, pan: -0.2 },
        { f: 277.18, every: 29.9, at: 9.5, pan: 0.55 },
        { f: 659.25, every: 26.9, at: 12.1, pan: 0.1 },
        { f: 369.99, every: 31.3, at: 15.0, pan: -0.4 },
        { f: 493.88, every: 37.1, at: 20.4, pan: 0.3 }
      ]
    },
    // Sala de espera: sin la tercera el acorde queda en suspenso, y cada tanto pasa un eco de sonar
    room: {
      level: 1.25, attack: 3, tail: 2.2,
      notes: [
        { f: 220.0, every: 17.9, at: 0.8, pan: -0.45 },
        { f: 246.94, every: 23.9, at: 5.6, pan: 0.4 },
        { f: 329.63, every: 20.3, at: 10.2, pan: -0.15 },
        { f: 369.99, every: 28.7, at: 14.4, pan: 0.5 }
      ],
      pings: { at: 3.5, every: [6, 11], notes: [880, 1108.73, 1318.51] }
    },
    // Final: el mismo acorde una octava arriba, con notas más cortas y seguidas
    final: {
      level: 1, attack: 2, tail: 1.8,
      notes: [
        { f: 659.25, every: 9.7, at: 1.2, pan: 0.3 },
        { f: 440.0, every: 11.3, at: 2.6, pan: -0.4 },
        { f: 554.37, every: 13.1, at: 4.3, pan: 0.5 },
        { f: 880.0, every: 12.7, at: 5.9, pan: -0.2 },
        { f: 739.99, every: 15.9, at: 7.4, pan: 0.15 },
        { f: 493.88, every: 17.3, at: 9.6, pan: -0.5 }
      ]
    },
    // Partida: ritmo
    game: { level: 1, beat: true }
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

  function bar(n, energy) {
    n = Math.max(0, Math.floor(n) || 0);
    energy = energy >= 2 ? 2 : (energy >= 1 ? 1 : 0);
    const pair = Math.floor(n / 2);
    const events = [];
    const add = function (step, voice, level, hz) {
      const e = { step: step, voice: voice, level: level };
      if (hz) e.hz = hz;
      events.push(e);
    };

    // Golpe: los cuatro tiempos (en el arranque, solo el primero y el tercero)
    (energy === 0 ? [0, 8] : [0, 4, 8, 12]).forEach(function (step) { add(step, 'golpe', step % 8 === 0 ? 1 : 0.6); });

    // Bajo: entre los tiempos. Al cerrar cada par, una nota de paso anticipa la que viene.
    const root = ROOTS[pair % ROOTS.length];
    [2, 6, 10, 14].forEach(function (step) { add(step, 'bajo', 1, root); });
    if (n % 2 === 1) add(15, 'bajo', 0.6, ROOTS[(pair + 1) % ROOTS.length]);

    if (energy >= 1) {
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

    return events.sort(function (a, b) { return a.step - b.step; });
  }

  function half(n, h, energy) {
    const from = (h ? 1 : 0) * (BAR_STEPS / 2);
    return bar(n, energy)
      .filter(function (e) { return e.step > from && e.step < from + BAR_STEPS / 2; })
      .map(function (e) { return Object.assign({}, e, { step: e.step - from }); });
  }

  global.SoundScore = { STEP_SECONDS: STEP_SECONDS, BAR_STEPS: BAR_STEPS, SCENES: SCENES, bar: bar, half: half };
})(typeof window !== 'undefined' ? window : this);
