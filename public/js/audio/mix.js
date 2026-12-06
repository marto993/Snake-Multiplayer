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
  const MODES = ['all', 'sfx', 'off'];   // todo, solo efectos (sin ambiente), apagado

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

  global.SoundMix = { frame: frame, nextMode: nextMode, readMode: readMode };
})(typeof window !== 'undefined' ? window : this);
