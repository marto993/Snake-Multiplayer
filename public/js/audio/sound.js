/*
 * Sonido del juego: el estado y el ciclo de vida del audio. La síntesis está en js/audio/engine.js,
 * qué suena con cada frame lo decide js/audio/mix.js y el fondo de cada pantalla, js/audio/score.js.
 *
 *   Sound.cue({ name, gain, pan })      un sonido de SoundMix.frame
 *   Sound.play(name, { gain, pan, high })
 *       nombres: disparo, comer, impacto, eliminacion, poder, pulso, final, clic
 *   Sound.setScene(name)                la música de fondo: login, lobby, room, game o final;
 *                                       cualquier otro nombre es silencio (la cuenta regresiva)
 *   Sound.setEnergy(level)              intensidad del ritmo de la partida: 1 normal, 2 frenesí
 *   Sound.tick()                        pasó un segundo de los últimos 10: suena el pulso y el
 *                                       ritmo de la partida se acomoda a él
 *   Sound.settings() -> { sfx, music, muted }    volúmenes de 0 a 100 (pasos de 5) y silencio
 *   Sound.setVolume('sfx' | 'music', percent) -> settings   mover un volumen quita el silencio
 *   Sound.toggleMute() -> settings      la M y el botón Silenciar (con los dos en 0, vuelven a 100)
 *   Sound.onChange(fn)                  fn(settings) en cada cambio: el panel, la M u otra pestaña
 *   Sound.supported                     false si el navegador no tiene Web Audio (todo lo demás no hace nada)
 *   Sound.stats() -> { settings, scene, context, played }   (diagnóstico)
 *
 * Lo elegido se guarda en localStorage (snakeSound, JSON; SoundMix.readSettings entiende los modos
 * de antes). El navegador no deja sonar nada hasta el primer clic, toque o tecla: recién ahí nace
 * el AudioContext. Con la pestaña oculta, en silencio o con los dos volúmenes en 0, el contexto
 * queda suspendido; con la música en 0 no se agenda música.
 */
(function (global) {
  'use strict';

  const doc = global.document;
  const Mix = global.SoundMix;
  const Engine = global.SoundEngine;
  const AC = global.AudioContext || global.webkitAudioContext;
  const noop = function () {};

  if (!doc || !AC || !Mix || !Engine || !global.SoundScore) {
    const none = function () { return { sfx: 0, music: 0, muted: true }; };
    global.Sound = {
      supported: false,
      cue: noop, play: noop, setScene: noop, setEnergy: noop, tick: noop,
      settings: none, setVolume: none, toggleMute: none, onChange: noop,
      stats: function () { return { settings: none(), scene: 'login', context: 'none', played: 0 }; }
    };
    return;
  }

  const STORE_KEY = 'snakeSound';
  const MIN_GAP_MS = 30;          // el mismo sonido no vuelve a empezar antes: no se encima consigo mismo
  const LAST_SECONDS_GAIN = 0.7;  // el pulso de los últimos 10 s suena más bajo que el de la cuenta regresiva
  const PUMP_MS = 50;             // cada cuánto se agenda el fondo...
  const LOOKAHEAD = 0.25;         // ...y con cuántos segundos de adelanto

  let settings = readStored();
  let scene = 'login';
  let ctx = null;
  let engine = null;
  let resumeAskedAt = -1e9;
  let suspendTimer = 0;
  let played = 0;
  const lastAt = {};
  const reported = {};
  const listeners = [];

  function now() { return global.performance && global.performance.now ? global.performance.now() : Date.now(); }
  function readStored() {
    try { return Mix.readSettings(global.localStorage.getItem(STORE_KEY)); } catch (e) { return Mix.readSettings(null); }
  }
  function store() {
    try { global.localStorage.setItem(STORE_KEY, JSON.stringify(settings)); } catch (e) { /* sin almacenamiento, vale por esta visita */ }
  }
  function copy() { return { sfx: settings.sfx, music: settings.music, muted: settings.muted }; }
  function reportOnce(err) {
    const key = String((err && err.message) || err);
    if (reported[key]) return;
    reported[key] = true;
    if (global.console) console.error(err);
  }
  function safe(fn) { try { fn(); } catch (err) { reportOnce(err); } }

  // Sin nada que se oiga, el contexto se suspende (como el modo apagado de antes)
  function silent() { return settings.muted || (!settings.sfx && !settings.music); }
  function wanted() { return !silent() && !doc.hidden; }
  function applyScene() { engine.setScene(!silent() && settings.music > 0 ? scene : null); }
  function applyVolume() { engine.setVolume(Mix.volumeGain(settings.sfx), Mix.volumeGain(settings.music)); }
  function pump() { if (ctx.state === 'running') engine.pump(ctx.currentTime + LOOKAHEAD); }

  // Lleva el contexto a donde tiene que estar: corriendo, o suspendido si no hace falta
  function sync() {
    if (!ctx) return;
    clearTimeout(suspendTimer);
    if (wanted()) {
      engine.fade(true);
      if (ctx.state !== 'running') {
        resumeAskedAt = now();
        const p = ctx.resume();
        if (p && p.catch) p.catch(noop);
      }
    } else if (doc.hidden) {
      if (ctx.state === 'running') ctx.suspend();
    } else {
      // En silencio: primero baja el volumen, después se suspende
      engine.fade(false);
      suspendTimer = setTimeout(function () { if (ctx.state === 'running' && !wanted()) ctx.suspend(); }, 250);
    }
    safe(applyScene);
  }

  // Cada gesto del usuario: la primera vez crea el contexto; después lo despierta si quedó dormido
  const IDLE_KEYS = { Shift: 1, Control: 1, Alt: 1, Meta: 1, CapsLock: 1, Tab: 1, Escape: 1 };
  function wake(event) {
    if (silent() || (ctx && ctx.state === 'running')) return;
    if (event && event.type === 'keydown' && IDLE_KEYS[event.key]) return;   // no cuentan como gesto
    if (!ctx) {
      try {
        ctx = new AC({ latencyHint: 'interactive' });
        engine = Engine.create(ctx);
        applyVolume();
      } catch (err) {
        ctx = null;
        engine = null;
        reportOnce(err);
        return;
      }
      setInterval(function () { safe(pump); }, PUMP_MS);
    }
    sync();
  }
  ['pointerdown', 'pointerup', 'touchend', 'keydown', 'click'].forEach(function (type) {
    global.addEventListener(type, wake, { capture: true, passive: true });
  });
  doc.addEventListener('visibilitychange', sync);

  // El contexto puede estar todavía despertando (el primer clic): lo que se pide en ese medio
  // segundo suena igual; más allá se descarta, para que no salga todo junto al despertar.
  function ready() {
    return !!ctx && wanted() && (ctx.state === 'running' || now() - resumeAskedAt < 500);
  }

  function play(name, o) {
    if (!settings.sfx || !ready()) return;
    const t = now();
    if (t - (lastAt[name] || -1e9) < MIN_GAP_MS) return;
    lastAt[name] = t;
    safe(function () {
      engine.play(name, o);
      played++;
    });
  }

  function setScene(name) {
    name = String(name || '');
    if (name === scene) return;
    scene = name;
    if (!engine) return;
    safe(applyScene);
    safe(pump);   // el ritmo de la partida arranca en este instante, no en el próximo agendado
  }

  function setEnergy(level) { if (engine) engine.setEnergy(level); }

  function tick() {
    play('pulso', { gain: LAST_SECONDS_GAIN });
    if (ready()) safe(function () { engine.tick(); });
  }

  // Un cambio de volumen o de silencio: se guarda, suena y se avisa. Desde otra pestaña ya viene
  // guardado y no es un gesto de esta página, así que ahí no nace el contexto.
  function change(next, fromOtherTab) {
    settings = next;
    if (!fromOtherTab) store();
    if (engine) safe(applyVolume);
    if (!fromOtherTab && !silent() && !ctx) wake();   // viene de un clic o una tecla: vale como gesto
    else sync();
    const s = copy();
    listeners.forEach(function (fn) { try { fn(copy()); } catch (err) { reportOnce(err); } });
    return s;
  }

  function setVolume(kind, percent) {
    if (kind !== 'sfx' && kind !== 'music') return copy();
    const v = Mix.clampVolume(percent);
    if (v === settings[kind] && !settings.muted) return copy();
    const next = copy();
    next[kind] = v;
    next.muted = false;   // mover un volumen devuelve el sonido
    return change(next);
  }

  function toggleMute() { return change(Mix.toggleMute(settings)); }

  function onChange(fn) { if (typeof fn === 'function') listeners.push(fn); }

  // Otra pestaña del juego cambió el sonido: esta la sigue
  global.addEventListener('storage', function (event) {
    if (event.key === STORE_KEY) change(readStored(), true);
  });

  global.Sound = {
    supported: true,
    cue: function (c) { if (c) play(c.name, c); },
    play: play,
    setScene: setScene,
    setEnergy: setEnergy,
    tick: tick,
    settings: copy,
    setVolume: setVolume,
    toggleMute: toggleMute,
    onChange: onChange,
    stats: function () { return { settings: copy(), scene: scene, context: ctx ? ctx.state : 'none', played: played }; }
  };
})(typeof window !== 'undefined' ? window : this);
