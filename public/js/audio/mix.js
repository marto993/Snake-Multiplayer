/*
 * Mezcla del sonido: qué suena con cada frame del servidor, a qué volumen y de qué lado.
 * No toca Web Audio: js/audio/sound.js reproduce lo que sale de acá. También carga en Node,
 * para las pruebas (test/mix.test.js).
 *
 *   SoundMix.frame(data, me, width) -> [{ name, gain, pan }]
 *       data: un gameLogicFrame; me: mi id (null si miro); width: ancho del mundo en px.
 *       Como mucho un sonido por tipo y por frame (el más fuerte), en este orden: disparo, comer,
 *       impacto, eliminacion, poder. pan va de -1 (izquierda) a 1 (derecha).
 *   SoundMix.nextMode(mode) -> mode     el botón de sonido: 'all' -> 'sfx' -> 'off' -> 'all'
 *   SoundMix.readMode(value) -> mode    una preferencia guardada; lo que no se entiende vale 'all'
 *
 * Volumen (el panel de sonido): { sfx, music, muted }, volúmenes de 0 a 100 en pasos de 5.
 *   SoundMix.readSettings(raw) -> settings   lo guardado: JSON o uno de los modos de antes
 *                                            ('sfx' es música en 0, 'off' es silencio)
 *   SoundMix.clampVolume(v) -> 0..100        redondeado a 5; lo que no es un número vale 100
 *   SoundMix.volumeGain(percent) -> 0..1     la curva: el porcentaje al cuadrado
 *   SoundMix.toggleMute(settings) -> settings     con los dos volúmenes en 0, vuelven a 100
 *   SoundMix.iconLevel(settings) -> 'high' | 'low' | 'off'
 *
 * Lo propio suena a pleno y casi al centro; lo ajeno, más bajo y del lado donde ocurre. Las comidas
 * y los poderes ajenos no suenan: con 8 serpientes hay unas 12 comidas por segundo.
 */
(function (global) {
  'use strict';

  const LEVELS = {
    othersShot: 0.35,   // el disparo de un rival
    myHit: 0.8,         // un impacto que doy yo
    othersHit: 0.3,     // un impacto entre rivales
    othersOut: 0.8,     // una eliminación en la que no participo
    block: 0.7          // mi escudo bloquea un disparo
  };
  const PAN_MINE = 0.25;     // lo propio se abre poco: sigue a mi serpiente sin irse del centro
  const PAN_OTHERS = 0.7;
  const ORDER = ['disparo', 'comer', 'impacto', 'eliminacion', 'poder'];
  const MODES = ['all', 'sfx', 'off'];   // todo, solo efectos (sin música), apagado

  // De la posición en el mundo al paneo; sin posición o sin ancho, al centro
  function pan(x, width, scale) {
    if (typeof x !== 'number' || x !== x || !(width > 0)) return 0;
    const p = x / width * 2 - 1;
    return (p < -1 ? -1 : (p > 1 ? 1 : p)) * scale;
  }

  function each(list, fn) {
    if (!list) return;
    for (let i = 0; i < list.length; i++) if (list[i]) fn(list[i]);
  }

  function frame(data, me, width) {
    const best = {};
    const isMe = function (id) { return me !== null && me !== undefined && id === me; };
    // Dos eventos del mismo tipo en un frame sonarían encimados: queda el más fuerte
    const add = function (name, gain, x, scale) {
      if (best[name] && best[name].gain >= gain) return;
      best[name] = { name: name, gain: gain, pan: pan(x, width, scale) };
    };
    data = data || {};

    // Los laterales del abanico (spread) no suenan: la ráfaga es un solo disparo
    each(data.projectileEvents, function (e) {
      if (e.spread) return;
      const mine = isMe(e.playerId);
      add('disparo', mine ? 1 : LEVELS.othersShot, e.x, mine ? PAN_MINE : PAN_OTHERS);
    });
    each(data.foodEvents, function (e) {
      if (isMe(e.playerId)) add('comer', 1, e.x, PAN_MINE);
    });
    each(data.hitEvents, function (e) {
      const victim = isMe(e.targetId);
      const attacker = isMe(e.attackerId);
      const scale = victim ? PAN_MINE : PAN_OTHERS;
      if (e.eliminated) add('eliminacion', victim || attacker ? 1 : LEVELS.othersOut, e.x, scale);
      else add('impacto', victim ? 1 : (attacker ? LEVELS.myHit : LEVELS.othersHit), e.x, scale);
    });
    each(data.blockEvents, function (e) {
      if (isMe(e.playerId)) add('poder', LEVELS.block, e.x, PAN_MINE);
    });
    each(data.consumableEvents, function (e) {
      if (isMe(e.playerId)) add('poder', 1, e.x, PAN_MINE);
    });

    const out = [];
    for (let i = 0; i < ORDER.length; i++) if (best[ORDER[i]]) out.push(best[ORDER[i]]);
    return out;
  }

  function readMode(value) { return MODES.indexOf(value) >= 0 ? value : 'all'; }
  function nextMode(mode) { return MODES[(MODES.indexOf(readMode(mode)) + 1) % MODES.length]; }

  // ---- Volumen: dos deslizadores (efectos y música) de 0 a 100 en pasos de 5, y silencio
  const STEP = 5;
  const FULL = 100;
  // Lo que guardaban los tres modos de antes
  const LEGACY = {
    all: { sfx: FULL, music: FULL, muted: false },
    sfx: { sfx: FULL, music: 0, muted: false },
    off: { sfx: FULL, music: FULL, muted: true }
  };

  // Un volumen válido: entero de 0 a 100 en pasos de 5; lo que no es un número vale 100
  function clampVolume(v) {
    const n = Number(v);
    if (v === null || v === undefined || v === '' || typeof v === 'boolean' || !isFinite(n)) return FULL;
    return Math.min(FULL, Math.max(0, Math.round(n / STEP) * STEP));
  }

  // Lo guardado en localStorage: JSON { sfx, music, muted } o uno de los modos de antes
  function readSettings(raw) {
    const legacy = LEGACY[raw];
    if (legacy) return { sfx: legacy.sfx, music: legacy.music, muted: legacy.muted };
    let o = null;
    try { o = JSON.parse(raw); } catch (e) { o = null; }
    if (!o || typeof o !== 'object') o = {};
    return { sfx: clampVolume(o.sfx), music: clampVolume(o.music), muted: !!o.muted };
  }

  // El oído no oye el volumen en línea recta: con el cuadrado, el 50 % baja 12 dB y se oye a la mitad
  function volumeGain(percent) {
    const v = clampVolume(percent) / FULL;
    return v * v;
  }

  // Silenciar no toca los volúmenes. Con los dos en 0, silenciar o no se oiría igual: vuelven a 100
  function toggleMute(s) {
    if (!s.sfx && !s.music) return { sfx: FULL, music: FULL, muted: false };
    return { sfx: s.sfx, music: s.music, muted: !s.muted };
  }

  // Icono del botón: tachado sin sonido, una onda hasta el 50 %, dos ondas por encima
  function iconLevel(s) {
    const top = Math.max(s.sfx, s.music);
    if (s.muted || !top) return 'off';
    return top > FULL / 2 ? 'high' : 'low';
  }

  global.SoundMix = {
    frame: frame, nextMode: nextMode, readMode: readMode,
    clampVolume: clampVolume, readSettings: readSettings, volumeGain: volumeGain,
    toggleMute: toggleMute, iconLevel: iconLevel
  };
})(typeof window !== 'undefined' ? window : this);
