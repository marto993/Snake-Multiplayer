/*
 * Motor de síntesis: el grafo de Web Audio, las recetas de los ocho sonidos y la música de fondo.
 * No hay archivos de audio. No decide cuándo suena nada: eso es de js/audio/sound.js (estado y
 * desbloqueo), js/audio/mix.js (efectos de cada frame) y js/audio/score.js (partitura del fondo).
 * Funciona sobre un AudioContext o un OfflineAudioContext (para medirlo sin escucharlo).
 *
 *   SoundEngine.create(ctx) -> engine
 *   engine.play(name, { gain, pan, high, when })
 *       nombres: disparo, comer, impacto, eliminacion, poder, pulso, final, clic
 *       gain y pan son la mezcla del evento; high (solo pulso): una octava arriba, el "¡Ya!"
 *   engine.setScene(name, when)   la música de fondo (SoundScore.SCENES); otro nombre o null: silencio.
 *                                 Entre pantallas con el mismo paso (los menús) el ritmo sigue y solo
 *                                 cambia el arreglo; si no, arranca en ese instante (la partida).
 *   engine.setEnergy(level)       intensidad del ritmo de la partida: 1 normal, 2 frenesí
 *   engine.tick(when)             un pulso de los últimos 10 s: desde el primero, el ritmo de la partida
 *                                 deja de correr solo y cada pulso trae su medio compás
 *   engine.pump(until)            agenda el fondo hasta esa hora del contexto (sound.js lo llama seguido)
 *   engine.fade(on)               sube o baja el volumen general sin chasquido
 *   engine.setVolume(sfx, music)  volumen de los efectos y de la música, de 0 a 1 (1: el nivel medido)
 *
 * Carácter: lo que se oye al pasar a audio las señales de radio del espacio. El disparo es un
 * silbido que baja, comer un chirrido que sube, los avisos son pulsos; todo algo apagado y con cola.
 */
(function (global) {
  'use strict';

  const Score = global.SoundScore;
  const EPS = 0.0001;

  // Mezcla general
  const MASTER = 0.64;
  const TONE_HZ = 6500;         // pasabajos de toda la salida: lo que le da el carácter apagado
  const REVERB_SECONDS = 2.4;   // largo de la cola
  const REVERB_LEVEL = 0.6;
  const AMBIENCE_LEVEL = 0.58;  // el fondo entero, debajo de los efectos

  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function vary(pct) { return 1 + (Math.random() * 2 - 1) * pct; }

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

  function create(ctx) {
    const offline = typeof ctx.startRendering === 'function';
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
    // En Firefox el limitador se duerme cuando no le entra nada y, al despertar, se come el arranque:
    // tras un silencio, los primeros 20 ms de un sonido salen 10 dB más bajos (medido: 0,088 contra
    // 0,268), y lo mismo pasa cuando cambia la cantidad de canales que recibe. Una señal constante e
    // inaudible lo mantiene despierto, y fijarlo en dos canales evita que se reinicie cuando llega
    // el primer sonido paneado. Así todos los navegadores suenan igual.
    try {
      limiter.channelCountMode = 'explicit';
      limiter.channelCount = 2;
    } catch (err) { /* si no deja fijarlos, queda como estaba */ }
    if (ctx.createConstantSource) {
      const awake = ctx.createConstantSource();
      awake.offset.value = 0.00001;
      awake.connect(limiter);
      awake.start();
    }

    // Los efectos: su seco y su envío a la cola pasan por dos nodos que son su volumen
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
    const sfxSend = ctx.createGain();
    sfxSend.connect(reverbIn);

    // El fondo tiene su propio par seco / cola, para bajarlo entero respecto de los efectos
    const ambDry = ctx.createGain();
    ambDry.gain.value = AMBIENCE_LEVEL;
    ambDry.connect(tone);
    const ambWet = ctx.createGain();
    ambWet.gain.value = AMBIENCE_LEVEL;
    ambWet.connect(reverbIn);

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
    // Salida de un efecto: mezcla del evento -> paneo -> seco y envío a la cola
    function bus(o, send) {
      const g = gain(o.gain === undefined ? 1 : o.gain);
      const p = panner(o.pan);
      const s = gain(send);
      g.connect(p);
      p.connect(dry);
      p.connect(s);
      s.connect(sfxSend);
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

    // ===========================================================================================
    // Efectos: (t: cuándo empieza, en la hora del contexto; o: { gain, pan, high })
    // ===========================================================================================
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
      o = o || {};
      if (patch) patch(Math.max(ctx.currentTime + 0.003, o.when || 0), o);
    }

    // ===========================================================================================
    // Fondo: la música de cada pantalla (SoundScore). Ningún sonido es continuo: todo son notas que
    // empiezan y se apagan solas, así que cambiar de pantalla es cambiar qué compás se agenda, con
    // un fundido corto de lo que venía sonando.
    // ===========================================================================================
    let sceneName = null;
    let live = null;      // la música que suena: su definición, sus salidas y su reloj
    let energy = 1;

    // Una salida del fondo: paneo -> seco de la escena, y su envío a la cola de la escena
    function ambOut(s, send, pan) {
      const p = panner(pan);
      p.connect(s.dry);
      if (send) {
        const g = gain(send);
        p.connect(g);
        g.connect(s.wet);
      }
      return p;
    }

    function retire(s, t) {
      s.dry.gain.setTargetAtTime(0, t, 0.35);
      s.wet.gain.setTargetAtTime(0, t, 0.35);
      if (!offline) setTimeout(function () { s.dry.disconnect(); s.wet.disconnect(); }, 5000);
    }

    function setScene(name, when) {
      const def = Score.SCENES[name] || null;
      name = def ? name : null;
      if (name === sceneName) return;
      const t = Math.max(ctx.currentTime, when || 0);
      const old = live;
      if (old) retire(old, t);
      sceneName = name;
      live = null;
      energy = 1;
      if (!def) return;

      const s = { name: name, def: def, dry: gain(0), wet: gain(0), beat: null, outs: null };
      s.dry.connect(ambDry);
      s.wet.connect(ambWet);
      // Si lo que sonaba iba al mismo paso (de un menú a otro), el reloj sigue: el compás no se corta
      const carried = !!old && old.def.step === def.step && !old.beat.clocked;
      s.dry.gain.setTargetAtTime(def.level, t, carried ? 0.08 : 0.02);
      s.wet.gain.setTargetAtTime(def.level, t, carried ? 0.08 : 0.02);
      s.beat = { next: t + (def.delay || 0), step: 0, bar: 0, key: '', byStep: null, clocked: false, half: 0 };
      // El golpe y el bajo van casi secos y al centro; lo demás, abierto y con más cola
      s.outs = {
        golpe: ambOut(s, 0.04, 0),
        bajo: ambOut(s, 0.06, 0),
        tic: [ambOut(s, 0.1, -0.25), ambOut(s, 0.1, 0.25)],
        blip: [ambOut(s, 0.45, -0.35), ambOut(s, 0.45, 0.35)],
        pad: [ambOut(s, 0.6, -0.3), ambOut(s, 0.6, 0.3)]
      };
      if (carried) {
        s.beat.next = old.beat.next;
        s.beat.step = old.beat.step;
        s.beat.bar = old.beat.bar;
        // A mitad de compás, el acorde largo del arreglo nuevo entra ya, por lo que queda del compás
        const left = Score.BAR_STEPS - s.beat.step;
        if (s.beat.step > 0 && left > 2) {
          Score.bar(name, s.beat.bar, 1).forEach(function (e) {
            if (e.voice === 'pad') padNote(s, t, e.hz, left * def.step, e.level);
          });
        }
      }
      live = s;
    }

    // Acorde largo: va por debajo del ritmo y respira con él. Crece al empezar el compás y se apaga
    // antes de que termine, así no queda un tono fijo de fondo. Un segundo seno apenas desafinado
    // le da un vaivén lento; la octava, un poco de aire.
    function padNote(s, t, hz, dur, level) {
      const g = gain(0);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.045 * level, t + 0.45);
      g.gain.setTargetAtTime(0, t + Math.max(0.5, dur * 0.6), 0.35);
      [[hz, 1], [hz * 1.0015, 0.3], [hz * 2, 0.1]].forEach(function (part) {
        const o = osc('sine', t, dur + 2.4);
        o.frequency.value = part[0];
        const og = gain(part[1]);
        o.connect(og);
        og.connect(g);
      });
      g.connect(s.outs.pad[Math.round(hz) % 2]);
    }

    // Una voz del compás (el nivel de la pantalla, def.level, lo ponen las salidas de la escena).
    // Los graves casi no se oyen en parlantes chicos: cada voz grave lleva algo en los medios.
    function beatVoice(s, t, e) {
      const level = e.level;
      if (e.voice === 'golpe') {
        thump(t, 150, 52, 0.085, 0.36 * level, s.outs.golpe);
        hiss(t, 0.014, 'bandpass', 1100, 1.5, 0.001, 0.5 * level, s.outs.golpe);   // el toque del golpe
      } else if (e.voice === 'bajo') {
        const lp = filter('lowpass', 900, 0.7);
        const o = osc('triangle', t, 0.26);
        o.frequency.value = e.hz;
        const g = gain(0);
        ad(g.gain, t, 0.004, 0.36 * level, 0.22);
        o.connect(g);
        g.connect(lp);
        lp.connect(s.outs.bajo);
        ping(t, e.hz * 2, 0.18, 0.2 * level, s.outs.bajo);   // la octava
        ping(t, e.hz * 4, 0.1, 0.07 * level, s.outs.bajo);   // y la siguiente, corta
      } else if (e.voice === 'tic') {
        hiss(t, 0.035, 'bandpass', 3800, 1.2, 0.001, 0.5 * level, s.outs.tic[e.step % 4 === 2 ? 1 : 0]);
      } else if (e.voice === 'blip') {
        ping(t, e.hz, 0.2, 0.2 * level, s.outs.blip[e.step % 2]);
      } else if (e.voice === 'pad') {
        padNote(s, t, e.hz, e.steps * s.def.step, level);
      }
    }

    // El paso que toca en `at`. Los primeros compases de la partida (intro) son su arranque.
    function beatStep(s, at) {
      const b = s.beat;
      const level = b.bar < (s.def.intro || 0) ? 0 : energy;
      const key = b.bar + ':' + level;
      if (b.key !== key) {
        b.key = key;
        b.byStep = {};
        Score.bar(s.name, b.bar, level).forEach(function (e) { (b.byStep[e.step] = b.byStep[e.step] || []).push(e); });
      }
      const events = b.byStep[b.step];
      if (events) for (let i = 0; i < events.length; i++) beatVoice(s, at, events[i]);
    }

    // Agenda los pasos que empiezan antes de `until`. Si quien llama se atrasó (pestaña en segundo
    // plano), lo vencido se saltea en vez de sonar todo junto, y el ritmo sigue en hora.
    function pump(until) {
      const s = live;
      if (!s || s.beat.clocked) return;
      const b = s.beat;
      const t = ctx.currentTime;
      while (b.next < until) {
        if (b.next > t - 0.03) beatStep(s, Math.max(t, b.next));
        b.next += s.def.step;
        if (++b.step === Score.BAR_STEPS) { b.step = 0; b.bar++; }
      }
    }

    // Últimos 10 s de la partida: los pulsos llegan del servidor y no caen justo sobre el ritmo,
    // que arrancó un minuto antes. Desde el primero, el ritmo deja de correr solo: cada pulso es el
    // tiempo fuerte y trae el medio compás que le sigue (sin golpe ni bajo encima del pulso).
    function tick(when) {
      const s = live;
      if (!s || s.name !== 'game') return;
      const b = s.beat;
      const t = Math.max(ctx.currentTime + 0.003, when || 0);
      if (!b.clocked) {
        b.clocked = true;
        b.half = 0;
        if (b.step >= Score.BAR_STEPS / 2) b.bar++;   // el compás en curso ya pasó la mitad: sigue el próximo
      }
      Score.half(b.bar, b.half, 2).forEach(function (e) { beatVoice(s, t + e.step * s.def.step, e); });
      b.half ^= 1;
      if (!b.half) b.bar++;
    }

    function setEnergy(level) { energy = level >= 2 ? 2 : 1; }

    // Apagar o encender sin chasquido
    function fade(on) { master.gain.setTargetAtTime(on ? MASTER : 0, ctx.currentTime, 0.03); }

    // Volumen de los efectos y de la música (ganancias de 0 a 1, ya con la curva). Va en 30 ms,
    // como fade, para que mover un deslizador no haga chasquidos.
    function setVolume(sfxGain, musicGain) {
      const t = ctx.currentTime;
      const sfx = clamp(sfxGain, 0, 1);
      const music = AMBIENCE_LEVEL * clamp(musicGain, 0, 1);
      dry.gain.setTargetAtTime(sfx, t, 0.03);
      sfxSend.gain.setTargetAtTime(sfx, t, 0.03);
      ambDry.gain.setTargetAtTime(music, t, 0.03);
      ambWet.gain.setTargetAtTime(music, t, 0.03);
    }

    return { play: play, setScene: setScene, setEnergy: setEnergy, tick: tick, pump: pump, fade: fade, setVolume: setVolume };
  }

  global.SoundEngine = { create: create };
})(typeof window !== 'undefined' ? window : this);
