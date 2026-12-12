/*
 * Panel de sonido: el volumen de los efectos y de la música, y Silenciar (docs/SOUND_SPEC.md).
 * Lo abre cualquier botón .sound-toggle con popovertarget="soundPanel": el de la barra superior
 * (login, menú y sala) y el del HUD (partida). Solo habla con window.Sound; también carga en Node,
 * para las pruebas de place (test/sound-panel.test.js).
 *
 *   SoundPanel.place(anchor, size, view) -> { left, top }
 *       anchor: rectángulo del botón; size: { width, height } del panel; view: { width, height }.
 *       Debajo del botón y, si no entra, arriba; alineado con el borde del botón que queda del
 *       lado de la pantalla donde está; siempre dentro de la ventana.
 *   SoundPanel.open(invoker)    lo abre junto a ese botón
 *   SoundPanel.close()          lo cierra (la cuenta regresiva, por ejemplo)
 *   SoundPanel.isOpen()
 *
 * Con la Popover API, el navegador lo abre, lo cierra con Escape o con un clic afuera y devuelve
 * el foco. Sin ella hace lo mismo este archivo, como el respaldo del panel de perfil (scenes.js).
 * Se cierra solo al cambiar de pantalla.
 */
(function (global) {
  'use strict';

  const MARGIN = 8;   // del borde de la ventana
  const GAP = 8;      // del botón

  function place(anchor, size, view) {
    const below = anchor.bottom + GAP;
    const above = anchor.top - GAP - size.height;
    let top;
    if (below + size.height <= view.height - MARGIN) top = below;
    else if (above >= MARGIN) top = above;
    else top = view.height - anchor.bottom >= anchor.top ? below : above;
    let left = (anchor.left + anchor.right) / 2 > view.width / 2 ? anchor.right - size.width : anchor.left;
    left = Math.max(MARGIN, Math.min(left, view.width - MARGIN - size.width));
    top = Math.max(MARGIN, Math.min(top, view.height - MARGIN - size.height));
    return { left: Math.round(left), top: Math.round(top) };
  }

  const noop = function () {};
  const api = { place: place, open: noop, close: noop, isOpen: function () { return false; } };
  global.SoundPanel = api;

  const doc = global.document;
  const Sound = global.Sound;
  const Mix = global.SoundMix;
  if (!doc || !Sound || !Mix) return;
  const panel = doc.getElementById('soundPanel');
  if (!panel) return;

  function invokers() { return Array.prototype.slice.call(doc.querySelectorAll('.sound-toggle')); }

  // Sin Web Audio no hay sonido que ajustar: ni botones ni panel
  if (Sound.supported === false) {
    invokers().forEach(function (b) { b.hidden = true; });
    return;
  }

  const NATIVE = typeof global.HTMLElement === 'function' && typeof global.HTMLElement.prototype.showPopover === 'function' && panel.hasAttribute('popover');
  const KINDS = ['sfx', 'music'];
  const ranges = { sfx: doc.getElementById('soundSfx'), music: doc.getElementById('soundMusic') };
  const values = {};
  KINDS.forEach(function (k) {
    const row = ranges[k] && ranges[k].closest('.sound-row');
    values[k] = row ? row.querySelector('.sound-value') : null;
  });
  const mute = panel.querySelector('.sound-mute');
  let invoker = null;     // el último botón que lo abrió: el panel se ubica junto a él
  let fbOpen = false;     // abierto, en el respaldo sin Popover API

  // ---- Estado: el panel y todos los botones muestran lo mismo, venga el cambio de donde venga
  function paint(s) {
    KINDS.forEach(function (k) {
      const input = ranges[k];
      if (!input) return;
      const text = s[k] + ' %';
      if (String(input.value) !== String(s[k])) input.value = s[k];
      input.setAttribute('aria-valuetext', text);
      input.style.setProperty('--p', s[k] + '%');
      if (values[k]) values[k].textContent = text;
    });
    if (mute) mute.setAttribute('aria-pressed', s.muted ? 'true' : 'false');
    panel.setAttribute('data-muted', s.muted ? 'true' : 'false');
    const level = Mix.iconLevel(s);
    invokers().forEach(function (b) {
      b.setAttribute('data-sound', level);
      b.setAttribute('aria-label', level === 'off' ? 'Sonido (silenciado)' : 'Sonido');
    });
  }

  // ---- Posición: junto al botón que lo abrió
  function measure() {
    // Cerrado, el panel no tiene caja: se lo muestra invisible un instante para medirlo
    const shown = isOpen();
    if (!shown) {
      panel.style.visibility = 'hidden';
      panel.style.display = 'block';
    }
    const size = { width: panel.offsetWidth, height: panel.offsetHeight };
    if (!shown) {
      panel.style.removeProperty('display');
      panel.style.removeProperty('visibility');
    }
    return size;
  }
  function position() {
    const b = invoker && invoker.isConnected && invoker.getClientRects().length ? invoker : invokers().filter(function (x) { return x.getClientRects().length; })[0];
    if (!b) return;
    const view = { width: doc.documentElement.clientWidth || global.innerWidth, height: global.innerHeight };
    const at = place(b.getBoundingClientRect(), measure(), view);
    panel.style.left = at.left + 'px';
    panel.style.top = at.top + 'px';
    // la animación de apertura crece desde el botón: llega de arriba si queda debajo, y al revés
    const r = b.getBoundingClientRect();
    const below = r.top < at.top;
    panel.style.transformOrigin = Math.round(r.left + r.width / 2 - at.left) + 'px ' + (below ? '0' : '100%');
    panel.style.setProperty('--rise', below ? '-8px' : '8px');
  }
  function syncExpanded() {
    const open = isOpen();
    invokers().forEach(function (b) { b.setAttribute('aria-expanded', open ? 'true' : 'false'); });
  }

  // ---- Abrir y cerrar
  function isOpen() {
    if (!NATIVE) return fbOpen;
    try { return panel.matches(':popover-open'); } catch (e) { return false; }
  }
  function open(b) {
    if (b) invoker = b;
    if (isOpen()) { position(); return; }
    if (NATIVE) {
      try { panel.showPopover(); } catch (e) { /* nada */ }
      return;
    }
    fbOpen = true;
    panel.classList.remove('hidden');
    panel.setAttribute('data-open', 'true');
    panel.style.display = 'block';   // por si el navegador oculta [popover] aunque no tenga la API
    position();
    syncExpanded();
  }
  function close() {
    if (!isOpen()) return;
    if (NATIVE) {
      try { panel.hidePopover(); } catch (e) { /* nada */ }
      return;
    }
    fbOpen = false;
    panel.removeAttribute('data-open');
    panel.style.removeProperty('display');
    panel.classList.add('hidden');
    syncExpanded();
  }

  // Cada botón recuerda que fue él quien lo abrió (el clic llega antes de que el navegador lo abra)
  doc.addEventListener('click', function (event) {
    const b = event.target && event.target.closest ? event.target.closest('.sound-toggle') : null;
    if (!b) return;
    invoker = b;
    if (NATIVE) return;
    event.preventDefault();
    if (isOpen()) close(); else open(b);
  }, true);

  if (NATIVE) {
    panel.addEventListener('beforetoggle', function (event) { if (event.newState === 'open') position(); });
    panel.addEventListener('toggle', syncExpanded);
  } else {
    panel.classList.add('hidden');
    // Respaldo: un clic afuera o Escape lo cierran, como el panel de perfil
    doc.addEventListener('pointerdown', function (event) {
      if (!fbOpen || panel.contains(event.target)) return;
      if (event.target.closest && event.target.closest('.sound-toggle')) return;
      close();
    }, true);
    doc.addEventListener('keydown', function (event) {
      if (!fbOpen || event.key !== 'Escape') return;
      const back = panel.contains(doc.activeElement) ? invoker : null;
      close();
      if (back) { try { back.focus({ preventScroll: true }); } catch (e) { /* nada */ } }
    });
  }
  global.addEventListener('resize', function () { if (isOpen()) position(); }, { passive: true });

  // Al cambiar de pantalla se cierra: el botón que lo abrió puede dejar de verse. Solo si cambia de
  // verdad: al empezar la partida, data-scene se vuelve a escribir con el mismo valor
  let scene = doc.body.getAttribute('data-scene');
  if (global.MutationObserver) {
    new global.MutationObserver(function () {
      const now = doc.body.getAttribute('data-scene');
      if (now === scene) return;
      scene = now;
      close();
    }).observe(doc.body, { attributes: true, attributeFilter: ['data-scene'] });
  }

  // ---- Controles
  KINDS.forEach(function (k) {
    const input = ranges[k];
    if (!input) return;
    input.addEventListener('input', function () { Sound.setVolume(k, input.value); });
  });
  // Al soltar el de efectos (con el teclado, en cada paso) suena uno de muestra a ese volumen
  if (ranges.sfx) ranges.sfx.addEventListener('change', function () { Sound.play('comer'); });
  if (mute) mute.addEventListener('click', function () { Sound.toggleMute(); });

  Sound.onChange(paint);
  paint(Sound.settings());
  syncExpanded();

  api.open = open;
  api.close = close;
  api.isOpen = isOpen;
})(typeof window !== 'undefined' ? window : this);
