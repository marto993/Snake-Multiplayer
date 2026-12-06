/*
 * Sonido del juego: ocho sonidos sintetizados con Web Audio y un ambiente de notas sueltas.
 * No hay archivos de audio. Qué suena con cada frame lo decide js/audio/mix.js (SoundMix).
 *
 *   Sound.cue({ name, gain, pan })      un sonido de SoundMix.frame
 *   Sound.play(name, { gain, pan, high })
 *       nombres: disparo, comer, impacto, eliminacion, poder, pulso, final, clic
 *       gain y pan son la mezcla del evento; high (solo pulso): una octava arriba, el "¡Ya!"
 *   Sound.setMood('sala' | 'partida')   el ambiente es el mismo; en la partida suena más bajo
 *   Sound.mode() -> 'all' | 'sfx' | 'off'      todo, solo efectos (sin ambiente), apagado
 *   Sound.cycle() -> mode               pasa al modo siguiente y lo guarda en localStorage
 *   Sound.supported                     false si el navegador no tiene Web Audio (todo lo demás no hace nada)
 *   Sound.stats() -> { mode, mood, context, played }   (diagnóstico)
 *
 * El navegador no deja sonar nada hasta el primer clic, toque o tecla: recién ahí nace el
 * AudioContext. Con la pestaña oculta o el sonido apagado, el contexto queda suspendido.
 *
 * Carácter: lo que se oye al pasar a audio las señales de radio del espacio. El disparo es un
 * silbido que baja, comer un chirrido que sube, los avisos son pulsos; todo algo apagado y con
 * cola. Las notas salen de la pentatónica mayor de la.
 */
(function (global) {
  'use strict';

  const doc = global.document;
  const Mix = global.SoundMix;
  const AC = global.AudioContext || global.webkitAudioContext;
  const noop = function () {};

  if (!doc || !AC || !Mix) {
    global.Sound = {
      supported: false,
      cue: noop, play: noop, setMood: noop,
      mode: function () { return 'off'; },
      cycle: function () { return 'off'; },
      stats: function () { return { mode: 'off', mood: 'sala', context: 'none', played: 0 }; }
    };
    return;
  }

  const STORE_KEY = 'snakeSound';
  const EPS = 0.0001;
  const MIN_GAP_MS = 30;        // el mismo sonido no vuelve a empezar antes: no se encima consigo mismo

  // Mezcla general
  const MASTER = 0.64;
  const TONE_HZ = 6500;         // pasabajos de toda la salida: lo que le da el carácter apagado
  const REVERB_SECONDS = 2.4;   // largo de la cola
  const REVERB_LEVEL = 0.6;
  const AMBIENCE_LEVEL = 0.58;
  const AMBIENCE_SEND = 0.8;    // el ambiente va casi todo a la cola: las notas quedan lejos
  const MOODS = { sala: 1, partida: 0.45 };

  // Ambiente: notas largas y sueltas. Cada una vuelve con su propio período (en segundos) y, como
  // los períodos no coinciden, la combinación no se repite. at: cuándo entra por primera vez.
  const AMB_VOICES = [
    { f: 220.0, every: 23.3, at: 1.0, pan: -0.5 },    // la
    { f: 329.63, every: 19.7, at: 4.2, pan: 0.35 },   // mi
    { f: 440.0, every: 21.1, at: 7.3, pan: -0.2 },    // la
    { f: 277.18, every: 29.9, at: 9.5, pan: 0.55 },   // do#
    { f: 659.25, every: 26.9, at: 12.1, pan: 0.1 },   // mi
    { f: 369.99, every: 31.3, at: 15.0, pan: -0.4 },  // fa#
    { f: 493.88, every: 37.1, at: 20.4, pan: 0.3 }    // si
  ];

  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function vary(pct) { return 1 + (Math.random() * 2 - 1) * pct; }
  function now() { return global.performance && global.performance.now ? global.performance.now() : Date.now(); }

  function whiteNoise(ctx, seconds) {
    const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  // Respuesta de la cola: ruido que se apaga 60 dB a lo largo de `seconds` y se va oscureciendo
  function impulse(ctx, seconds) {
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let y = 0;
      for (let i = 0; i < len; i++) {
        const p = i / len;
        y += ((Math.random() * 2 - 1) - y) * (0.85 - 0.72 * p);   // filtro de un polo, cada vez más cerrado
        d[i] = y * Math.pow(10, -3 * p);
      }
    }
    return buf;
  }

  // ===========================================================================================
  // Motor: el grafo de audio y las recetas de cada sonido, sobre un AudioContext
  // ===========================================================================================
  function createEngine(ctx) {
    const noiseBuf = whiteNoise(ctx, 2);

    // ---- Salida: mezcla seca y cola -> pasabajos -> volumen -> limitador
    const tone = ctx.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = TONE_HZ;
    tone.Q.value = 0.5;
    const master = ctx.createGain();
    master.gain.value = MASTER;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -6;
    limiter.knee.value = 4;
    limiter.ratio.value = 12;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.12;
    tone.connect(master);
    master.connect(limiter);
    limiter.connect(ctx.destination);

    const dry = ctx.createGain();
    dry.connect(tone);
    const reverbIn = ctx.createDelay(0.1);
    reverbIn.delayTime.value = 0.02;
    const reverb = ctx.createConvolver();
    reverb.buffer = impulse(ctx, REVERB_SECONDS);
    const wet = ctx.createGain();
    wet.gain.value = REVERB_LEVEL;
    reverbIn.connect(reverb);
    reverb.connect(wet);
    wet.connect(tone);

    const ambBus = ctx.createGain();
    ambBus.gain.value = AMBIENCE_LEVEL;
    ambBus.connect(tone);
    const ambSend = ctx.createGain();
    ambSend.gain.value = AMBIENCE_SEND;
    ambBus.connect(ambSend);
    ambSend.connect(reverbIn);
    const ambLevel = ctx.createGain();
    ambLevel.gain.value = 0;
    ambLevel.connect(ambBus);

    // ---- Piezas
    function gain(v) { const g = ctx.createGain(); g.gain.value = v; return g; }
    function filter(type, f, q) {
      const b = ctx.createBiquadFilter();
      b.type = type;
      b.frequency.value = f;
      b.Q.value = q;
      return b;
    }
    function panner(value) {
      if (!ctx.createStereoPanner) return gain(1);   // sin paneo, suena al centro
      const p = ctx.createStereoPanner();
      p.pan.value = clamp(value || 0, -1, 1);
      return p;
    }
    function osc(type, t, dur) {
      const o = ctx.createOscillator();
      o.type = type;
      o.start(t);
      o.stop(t + dur);
      return o;
    }
    function noise(t, dur) {
      const n = ctx.createBufferSource();
      n.buffer = noiseBuf;
      n.loop = true;
      n.start(t, Math.random() * 1.5);
      n.stop(t + dur);
      return n;
    }
    function glide(param, t, from, to, dur) {
      param.setValueAtTime(from, t);
      param.exponentialRampToValueAtTime(to, t + dur);
    }
    // Envolvente: sube en `attack` s hasta `peak` y cae hasta el silencio en t + end
    function ad(param, t, attack, peak, end) {
      param.setValueAtTime(0, t);
      param.linearRampToValueAtTime(peak, t + attack);
      param.exponentialRampToValueAtTime(EPS, t + end);
    }
    // Salida de una voz: mezcla del evento -> paneo -> seco y envío a la cola
    function bus(o, send) {
      const g = gain(o.gain === undefined ? 1 : o.gain);
      const p = panner(o.pan);
      const s = gain(send);
      g.connect(p);
      p.connect(dry);
      p.connect(s);
      s.connect(reverbIn);
      return g;
    }
    function ping(t, f, dur, peak, dest, type, attack) {
      const o = osc(type || 'sine', t, dur + 0.03);
      o.frequency.value = f;
      const g = gain(0);
      ad(g.gain, t, attack || 0.003, peak, dur);
      o.connect(g);
      g.connect(dest);
    }
    // Golpe grave: triángulo que cae de tono (sus armónicos lo dejan oír en parlantes chicos)
    function thump(t, f0, f1, dur, peak, dest) {
      const o = osc('triangle', t, dur * 1.4 + 0.03);
      glide(o.frequency, t, f0, f1, dur);
      const g = gain(0);
      ad(g.gain, t, 0.003, peak, dur * 1.4);
      o.connect(g);
      g.connect(dest);
    }
    // Ruido filtrado con envolvente; devuelve el filtro para moverlo
    function hiss(t, dur, type, f, q, attack, peak, dest) {
      const n = noise(t, dur + 0.05);
      const b = filter(type, f, q);
      const g = gain(0);
      ad(g.gain, t, attack, peak, dur);
      n.connect(b);
      b.connect(g);
      g.connect(dest);
      return b;
    }

    // ---- Recetas: (t: cuándo empieza, en la hora del contexto; o: { gain, pan, high })
    const PATCHES = {
      // Disparo: un silbido corto que baja (ruido de banda angosta y un seno tenue, juntos).
      // El abanico suena igual: es un solo disparo.
      disparo: function (t, o) {
        const out = bus(o, 0.22);
        const k = vary(0.05);
        const f0 = 2900 * k, f1 = 620 * k, dur = 0.17;
        // La envolvente se sostiene hasta pasada la mitad: así se oye el descenso y no solo el arranque
        const hold = function (param, peak) {
          param.setValueAtTime(0, t);
          param.linearRampToValueAtTime(peak, t + 0.008);
          param.exponentialRampToValueAtTime(peak * 0.5, t + dur * 0.6);
          param.exponentialRampToValueAtTime(EPS, t + dur + 0.04);
        };
        const n = noise(t, dur + 0.09);
        const b = filter('bandpass', f0, 14);
        glide(b.frequency, t, f0, f1, dur);
        glide(b.Q, t, 14, 6, dur);   // al bajar, la banda no se angosta tanto y no pierde cuerpo
        const gn = gain(0);
        hold(gn.gain, 1.45);
        n.connect(b);
        b.connect(gn);
        gn.connect(out);
        const s = osc('sine', t, dur + 0.09);
        glide(s.frequency, t, f0, f1, dur);
        const g = gain(0);
        hold(g.gain, 0.08);
        s.connect(g);
        g.connect(out);
        thump(t, 190, 80, 0.06, 0.2, out);   // el segmento de la cola que se gasta
      },

      // Comer: un chirrido corto que sube, siempre a la misma nota
      comer: function (t, o) {
        const out = bus(o, 0.18);
        const f = 880 * vary(0.012);
        const s = osc('sine', t, 0.2);
        glide(s.frequency, t, f * 0.62, f, 0.055);
        const g = gain(0);
        ad(g.gain, t, 0.005, 0.26, 0.16);
        s.connect(g);
        g.connect(out);
        const h = osc('triangle', t, 0.13);
        glide(h.frequency, t, f * 1.24, f * 2, 0.055);
        const gh = gain(0);
        ad(gh.gain, t, 0.004, 0.05, 0.09);
        h.connect(gh);
        gh.connect(out);
      },

      // Impacto: golpe grave, chasquido y el gas que se escapa. El mismo para dar y para recibir.
      impacto: function (t, o) {
        const out = bus(o, 0.3);
        thump(t, 260, 55, 0.2, 0.75, out);
        hiss(t, 0.05, 'bandpass', 900, 2, 0.002, 0.9, out);
        const b = hiss(t, 0.34, 'lowpass', 2600, 0.7, 0.004, 0.5, out);
        glide(b.frequency, t, 2600, 280, 0.3);
      },

      // Eliminación: la criatura se deshace. Tono que cae con un temblor que se frena, y cola larga.
      eliminacion: function (t, o) {
        const out = bus(o, 0.55);
        const dur = 1.0;
        thump(t, 240, 48, 0.24, 0.8, out);
        const trem = gain(0.7);
        const lfo = osc('sine', t, dur + 0.15);
        glide(lfo.frequency, t, 17, 5, dur);
        const depth = gain(0.3);
        lfo.connect(depth);
        depth.connect(trem.gain);
        const env = gain(0);
        env.gain.setValueAtTime(0, t);
        env.gain.linearRampToValueAtTime(0.3, t + 0.012);
        env.gain.setValueAtTime(0.3, t + 0.25);
        env.gain.exponentialRampToValueAtTime(EPS, t + dur + 0.08);
        [['sine', 740, 1], ['triangle', 746, 0.35]].forEach(function (v) {
          const s = osc(v[0], t, dur + 0.12);
          glide(s.frequency, t, v[1], v[1] / 8, dur);
          const g = gain(v[2]);
          s.connect(g);
          g.connect(trem);
        });
        trem.connect(env);
        env.connect(out);
        const b = hiss(t, dur, 'bandpass', 1480, 5, 0.02, 0.9, out);
        glide(b.frequency, t, 1480, 185, dur);
      },

      // Poder: tres notas rápidas que suben. El mismo para los tres poderes y para el escudo que bloquea.
      poder: function (t, o) {
        [659.25, 880, 1108.73].forEach(function (f, i) {
          const out = bus({ gain: o.gain, pan: (o.pan || 0) + (i - 1) * 0.25 }, 0.35);
          ping(t + i * 0.075, f, 0.24, 0.2, out);
          ping(t + i * 0.075, f * 2, 0.12, 0.05, out, 'triangle');
        });
      },

      // Pulso: la cuenta regresiva y los últimos segundos. Con high es "¡Ya!": una octava arriba
      // y más largo (más bajo de nivel, porque más agudo se percibe más fuerte).
      pulso: function (t, o) {
        const out = bus(o, 0.4);
        const k = o.high ? 2 : 1;
        const level = o.high ? 0.72 : 1;
        ping(t, 440 * k, o.high ? 0.5 : 0.24, 0.38 * level, out);
        ping(t, 880 * k, o.high ? 0.25 : 0.1, 0.09 * level, out, 'triangle');
        hiss(t, 0.03, 'bandpass', 1500 * k, 5, 0.001, 1.4 * level, out);
      },

      // Final: un arpegio que sube y queda sonando sobre un la grave
      final: function (t, o) {
        [440, 554.37, 659.25, 880, 987.77, 1318.51].forEach(function (f, i) {
          const out = bus({ gain: o.gain, pan: (i % 2 ? 0.4 : -0.4) * (0.4 + i * 0.1) }, 0.7);
          ping(t + i * 0.07, f, 1.9, 0.15, out, 'sine', 0.015);
          ping(t + i * 0.07, f * 2, 1.14, 0.033, out, 'triangle', 0.015);
        });
        const out = bus(o, 0.5);
        const lp = filter('lowpass', 500, 0.7);
        const s = osc('triangle', t, 2.5);
        s.frequency.value = 110;
        const g = gain(0);
        ad(g.gain, t, 0.3, 0.2, 2.4);
        s.connect(lp);
        lp.connect(g);
        g.connect(out);
      },

      // Clic de la interfaz: el pulso en chiquito
      clic: function (t, o) {
        const out = bus(o, 0.1);
        ping(t, 880, 0.06, 0.2, out);
        hiss(t, 0.012, 'bandpass', 2400, 3, 0.001, 0.6, out);
      }
    };

    function play(name, o) {
      const patch = PATCHES[name];
      if (patch) patch(ctx.currentTime + 0.003, o || {});
    }

    // ---- Ambiente: no hay ningún sonido continuo. Cada nota crece 3 s y se apaga sola.
    let ambNext = null;
    let ambTimer = 0;

    function ambNote(t, v) {
      const p = panner(v.pan);
      const g = gain(0);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.11, t + 3);
      g.gain.setTargetAtTime(0, t + 3, 2.2);
      // Un segundo seno apenas desafinado le da un vaivén lento; la octava, un poco de aire
      [[v.f, 1], [v.f * 1.0015, 0.3], [v.f * 2, 0.1]].forEach(function (part) {
        const o = osc('sine', t, 15);
        o.frequency.value = part[0];
        const og = gain(part[1]);
        o.connect(og);
        og.connect(g);
      });
      g.connect(p);
      p.connect(ambLevel);
    }
    // Agenda las notas que empiezan en el próximo segundo y medio. Si el temporizador se atrasó
    // (pestaña en segundo plano), las notas vencidas se saltean en vez de sonar todas juntas.
    function ambSchedule() {
      const t = ctx.currentTime;
      AMB_VOICES.forEach(function (v, i) {
        while (ambNext[i] < t + 1.5) {
          if (ambNext[i] > t - 0.2) ambNote(Math.max(t, ambNext[i]), v);
          ambNext[i] += v.every;
        }
      });
    }
    // level: 0 lo apaga (y deja de agendar notas); si ya suena, solo cambia el nivel
    function setAmbience(level) {
      const t = ctx.currentTime;
      ambLevel.gain.setTargetAtTime(level, t, level ? 0.8 : 0.3);
      if (!level) {
        clearInterval(ambTimer);
        ambTimer = 0;
        ambNext = null;
        return;
      }
      if (ambNext) return;
      ambNext = AMB_VOICES.map(function (v) { return t + v.at; });
      ambSchedule();
      ambTimer = setInterval(ambSchedule, 500);
    }

    // Apagar o encender sin chasquido
    function fade(on) { master.gain.setTargetAtTime(on ? MASTER : 0, ctx.currentTime, 0.03); }

    return { play: play, setAmbience: setAmbience, fade: fade };
  }

  // ===========================================================================================
  // Estado: modo guardado, desbloqueo con el primer gesto, pestaña oculta
  // ===========================================================================================
  let mode = readStored();
  let mood = 'sala';
  let ctx = null;
  let engine = null;
  let resumeAskedAt = -1e9;
  let suspendTimer = 0;
  let played = 0;
  const lastAt = {};
  const reported = {};

  function readStored() {
    try { return Mix.readMode(global.localStorage.getItem(STORE_KEY)); } catch (e) { return 'all'; }
  }
  function store() {
    try { global.localStorage.setItem(STORE_KEY, mode); } catch (e) { /* sin almacenamiento, vale por esta visita */ }
  }
  function reportOnce(err) {
    const key = String((err && err.message) || err);
    if (reported[key]) return;
    reported[key] = true;
    if (global.console) console.error(err);
  }

  function wanted() { return mode !== 'off' && !doc.hidden; }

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
      // Apagado con el botón: primero baja el volumen, después se suspende
      engine.fade(false);
      suspendTimer = setTimeout(function () { if (ctx.state === 'running' && !wanted()) ctx.suspend(); }, 250);
    }
    engine.setAmbience(mode === 'all' ? MOODS[mood] : 0);
  }

  // Cada gesto del usuario: la primera vez crea el contexto; después lo despierta si quedó dormido
  const IDLE_KEYS = { Shift: 1, Control: 1, Alt: 1, Meta: 1, CapsLock: 1, Tab: 1, Escape: 1 };
  function wake(event) {
    if (mode === 'off' || (ctx && ctx.state === 'running')) return;
    if (event && event.type === 'keydown' && IDLE_KEYS[event.key]) return;   // no cuentan como gesto
    if (!ctx) {
      try {
        ctx = new AC({ latencyHint: 'interactive' });
        engine = createEngine(ctx);
      } catch (err) {
        ctx = null;
        engine = null;
        reportOnce(err);
        return;
      }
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
    if (!ready()) return;
    const t = now();
    if (t - (lastAt[name] || -1e9) < MIN_GAP_MS) return;
    lastAt[name] = t;
    try {
      engine.play(name, o);
      played++;
    } catch (err) {
      reportOnce(err);
    }
  }

  function setMood(name) {
    if (!MOODS[name] || name === mood) return;
    mood = name;
    if (engine) engine.setAmbience(mode === 'all' ? MOODS[mood] : 0);
  }

  function cycle() {
    mode = Mix.nextMode(mode);
    store();
    if (mode !== 'off' && !ctx) wake();   // viene de un clic o una tecla: vale como gesto
    else sync();
    return mode;
  }

  global.Sound = {
    supported: true,
    cue: function (c) { if (c) play(c.name, c); },
    play: play,
    setMood: setMood,
    mode: function () { return mode; },
    cycle: cycle,
    stats: function () { return { mode: mode, mood: mood, context: ctx ? ctx.state : 'none', played: played }; }
  };
})(typeof window !== 'undefined' ? window : this);
