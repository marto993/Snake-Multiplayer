/*
 * Movimiento en ocho rumbos (docs/GAMEPLAY_SPEC.md, etapa 6): con un giro máximo de 45° por paso,
 * la serpiente va siempre en uno de los ocho rumbos, así que su futuro se puede calcular exacto.
 * Los rumbos son índices de 0 a 7: 0 = derecha, en sentido horario porque y crece hacia abajo
 * (2 = abajo, 4 = izquierda, 6 = arriba).
 * Puro, sin efectos: solo cambia los objetos de estado que recibe.
 */
'use strict';

const Snake = require('../public/snakeClass.js');
const { wrapDelta } = require('./geometry');

const HEADINGS = 8;
const NOTCH = Math.PI * 2 / HEADINGS;

// El rumbo i en radianes, igual que Snake.snapHeading (en (-π, π])
function headingAngle(i) {
  return Snake.snapHeading(i * NOTCH);
}

// Vector unitario de cada rumbo, con el redondeo de Snake#setHeading: en los ejes queda exacto
const UNIT = Object.freeze(Array.from({ length: HEADINGS }, (_, i) => {
  const a = headingAngle(i);
  return Object.freeze({
    x: Math.round(Math.cos(a) * 10000) / 10000 || 0,
    y: Math.round(Math.sin(a) * 10000) / 10000 || 0
  });
}));

// El rumbo más cercano a un ángulo, como índice
function headingIndex(angle) {
  return (Math.round(angle / NOTCH) % HEADINGS + HEADINGS) % HEADINGS;
}

// Lo que gira el servidor para ir de un rumbo a otro, en muescas, por el lado corto. El opuesto
// es +4: Snake#turn dobla hacia la derecha de la serpiente.
function notches(from, to) {
  const d = ((to - from) % HEADINGS + HEADINGS) % HEADINGS;
  return d > HEADINGS / 2 ? d - HEADINGS : d;
}

// Un paso del servidor sobre s = { x, y, h, t } (cabeza, rumbo actual y rumbo pedido): gira una
// muesca hacia t y avanza una celda, con portales y redondeo a 0,1 px (index.js, gameLogicLoop).
// Los portales siguen la regla de wrapPoint, copiada acá para no crear un objeto por paso: corre
// dentro de los bucles por candidato de los bots.
function step(s, cfg) {
  if (s.h !== s.t) s.h = (s.h + Math.sign(notches(s.h, s.t)) + HEADINGS) % HEADINGS;
  const cell = cfg.segmentSize;
  const half = cell / 2;
  let x = Snake.round1(s.x + UNIT[s.h].x * cell);
  let y = Snake.round1(s.y + UNIT[s.h].y * cell);
  if (x + half < 0) x += cfg.canvasWidth;
  else if (x + half >= cfg.canvasWidth) x -= cfg.canvasWidth;
  if (y + half < 0) y += cfg.canvasHeight;
  else if (y + half >= cfg.canvasHeight) y -= cfg.canvasHeight;
  s.x = Snake.round1(x);
  s.y = Snake.round1(y);
  return s;
}

// Estado { x, y, h, t } de una serpiente con segmentos
function stateOf(snake, out) {
  out.x = snake.segments[0].x;
  out.y = snake.segments[0].y;
  out.h = headingIndex(snake.heading);
  out.t = headingIndex(snake.targetHeading);
  return out;
}

// ---------------------------------------------------------------------------
// Caminos: cómo llegar a un punto apretando flechas
// ---------------------------------------------------------------------------
//
// Un camino es una lista de hasta tres pulsaciones { at, h }: en el paso `at` (0 = el primero que se
// simula desde el estado de partida) se pide el rumbo `h`, antes de girar. `ticks` es el número de
// paso (desde 1) cuyo tramo toca el objetivo, con el contacto del servidor (geometry.sweep).
//
// El camino más corto a un punto, moviéndose en ocho rumbos, es un tramo en un eje y otro en
// diagonal: se prueban los ocho rumbos para el primer tramo y, para el segundo, el mismo o uno a 45°
// o 90° del primero. Cada candidato se resuelve en forma cerrada (un sistema de 2 × 2); solo los pasos
// de los giros, que son pocos, se simulan. Si ninguno llega, se prueban tres tramos.

const MAX_ROUTE_TICKS = 90;
const IMAGE_SLACK = 8;     // celdas de más, sobre media arena, para mirar la otra imagen en straightTicks
const KEEP = 4;            // candidatos que guarda la búsqueda, por si el mejor no pasa la verificación
const PREFIX_LIMIT = 24;   // tope de pasos para terminar de girar al primer tramo
const ORDER = [0, 1, -1, 2, -2, 3, -3, 4];   // primer tramo: empezando por el rumbo que ya pidió
const BENDS = [1, -1, 2, -2];                // segundo tramo: a 45° o 90° del primero

function createRoute() {
  return { ticks: 0, count: 0, at: [0, 0, 0], h: [0, 0, 0] };
}

function copyRoute(from, to) {
  to.ticks = from.ticks;
  to.count = from.count;
  for (let i = 0; i < 3; i++) {
    to.at[i] = from.at[i];
    to.h[i] = from.h[i];
  }
  return to;
}

// La pulsación del paso k, o -1
function pressAt(route, k) {
  for (let i = 0; i < route.count; i++) if (route.at[i] === k) return route.h[i];
  return -1;
}

// Distancia moviéndose en ocho rumbos (px), para prefiltrar antes de buscar el camino
function octile(dx, dy) {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  return Math.max(ax, ay) + (Math.SQRT2 - 1) * Math.min(ax, ay);
}

// Lo que avanza la cabeza en un paso de cada rumbo, ya redondeado como en el servidor: desde una
// posición con un decimal, la diagonal avanza 8,5 px por eje (0,7071 × 12 = 8,485 y round1)
const MOVE_X = new Float64Array(HEADINGS);
const MOVE_Y = new Float64Array(HEADINGS);
const MOVE_L = new Float64Array(HEADINGS);
let moveCell = 0;
function useCell(cell) {
  if (cell === moveCell) return;
  for (let i = 0; i < HEADINGS; i++) {
    MOVE_X[i] = Snake.round1(UNIT[i].x * cell);
    MOVE_Y[i] = Snake.round1(UNIT[i].y * cell);
    MOVE_L[i] = Math.hypot(MOVE_X[i], MOVE_Y[i]);
  }
  moveCell = cell;
}

// Si el tramo que arranca en (ax, ay) y avanza (vx, vy) pasa a menos de sqrt(r2) del punto (px, py).
// Lo mismo que geometry.sweep, sin crear objetos y en coordenadas que no envuelven.
function touches(ax, ay, vx, vy, px, py, r2) {
  const dx = px - ax;
  const dy = py - ay;
  let t = (dx * vx + dy * vy) / (vx * vx + vy * vy);
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const ex = dx - vx * t;
  const ey = dy - vy * t;
  return ex * ex + ey * ey < r2;
}

// Yendo derecho por el rumbo h, el primer paso (desde 1) cuyo tramo toca un punto que está a (rx, ry)
function legContact(rx, ry, h, r) {
  const L = MOVE_L[h];
  const ux = MOVE_X[h] / L;
  const uy = MOVE_Y[h] / L;
  const along = rx * ux + ry * uy;
  const side = rx * uy - ry * ux;
  const room = r * r - side * side;
  if (room <= 0) return Infinity;
  const half = Math.sqrt(room);
  if (along + half <= 0) return Infinity;
  return Math.max(1, Math.floor((along - half) / L) + 1);
}

// Los mejores candidatos de la búsqueda en curso, ordenados (menos pasos; si empatan, menos
// pulsaciones; si también, el que apareció primero). Las pulsaciones del candidato que se está
// armando van en pa / ph.
const kept = Array.from({ length: KEEP }, createRoute);
let keptCount = 0;
const pa = [0, 0, 0];
const ph = [0, 0, 0];

function keep(ticks, count) {
  if (ticks > MAX_ROUTE_TICKS) return;
  let i = keptCount;
  while (i > 0 && (ticks < kept[i - 1].ticks || (ticks === kept[i - 1].ticks && count < kept[i - 1].count))) i--;
  if (i >= KEEP) return;
  for (let j = Math.min(keptCount, KEEP - 1); j > i; j--) copyRoute(kept[j - 1], kept[j]);
  const r = kept[i];
  r.ticks = ticks;
  r.count = count;
  for (let j = 0; j < count; j++) {
    r.at[j] = pa[j];
    r.h[j] = ph[j];
  }
  if (keptCount < KEEP) keptCount++;
}

// Caminos de uno y dos tramos desde (ox, oy) con rumbo h, pedido t, en el paso k0. Ya hay nb
// pulsaciones en pa / ph; la última fue en lastPress. (dx, dy): el objetivo, relativo al inicio.
function search(ox, oy, h, t, k0, nb, lastPress, earliest, gap, dx, dy, r) {
  const r2 = r * r;
  const firstAllowed = Math.max(earliest, lastPress + gap);
  for (let o = 0; o < ORDER.length; o++) {
    const A = (t + ORDER[o] + HEADINGS) % HEADINGS;
    const pressA = A !== t;
    const e = pressA ? Math.max(k0, firstAllowed) : -1;

    // Hasta quedar derecho en A (girando lo que haga falta), mirando si ya lo toca en el camino
    let x = ox;
    let y = oy;
    let hh = h;
    let tt = t;
    let k = k0;
    let hit = false;
    let stuck = false;
    while (hh !== A || tt !== A) {
      if (k - k0 > PREFIX_LIMIT) { stuck = true; break; }
      if (k === e) tt = A;
      if (hh !== tt) hh = (hh + Math.sign(notches(hh, tt)) + HEADINGS) % HEADINGS;
      const touched = touches(x, y, MOVE_X[hh], MOVE_Y[hh], dx, dy, r2);
      x += MOVE_X[hh];
      y += MOVE_Y[hh];
      k++;
      if (touched) { hit = true; break; }
    }
    if (stuck) continue;
    let n = nb;
    if (hit) {
      if (pressA && e < k) { pa[n] = e; ph[n] = A; n++; }
      keep(k, n);
      continue;
    }
    if (pressA) { pa[n] = e; ph[n] = A; n++; }

    // Un tramo: derecho por A
    const m1 = legContact(dx - x, dy - y, A, r);
    if (m1 !== Infinity) keep(k + m1, n);

    // Dos tramos: nn pasos por A, la flecha de B y derecho por B
    const bFirst = pressA ? e + gap : firstAllowed;
    for (let b = 0; b < BENDS.length; b++) {
      const B = (A + BENDS[b] + HEADINGS) % HEADINGS;
      const wide = BENDS[b] === 2 || BENDS[b] === -2;
      const mid = wide ? (A + Math.sign(BENDS[b]) + HEADINGS) % HEADINGS : -1;
      const mx = wide ? MOVE_X[mid] : 0;
      const my = wide ? MOVE_Y[mid] : 0;
      const vx = dx - x - mx;
      const vy = dy - y - my;
      const det = MOVE_X[A] * MOVE_Y[B] - MOVE_Y[A] * MOVE_X[B];
      const n0 = Math.floor((vx * MOVE_Y[B] - vy * MOVE_X[B]) / det);
      for (let nn = n0; nn <= n0 + 1; nn++) {
        const kB = k + nn;
        if (nn < 0 || kB < bFirst) continue;
        const qx = x + nn * MOVE_X[A];
        const qy = y + nn * MOVE_Y[A];
        pa[n] = kB;
        ph[n] = B;
        if (wide && touches(qx, qy, mx, my, dx, dy, r2)) { keep(kB + 1, n + 1); continue; }
        const m = legContact(dx - qx - mx, dy - qy - my, B, r);
        if (m !== Infinity) keep(kB + (wide ? 1 : 0) + m, n + 1);
      }
    }
  }
}

// Tres tramos, cuando ninguno de dos llega (objetivo pegado al costado, dentro del radio de giro):
// un primer tramo de 1 a 4 pasos en cualquier rumbo y, desde ahí, los de dos tramos
function searchThree(h, t, earliest, gap, dx, dy, r) {
  const r2 = r * r;
  for (let A0 = 0; A0 < HEADINGS; A0++) {
    const press0 = A0 !== t;
    const e0 = press0 ? earliest : -1;
    for (let n0 = 1; n0 <= 4; n0++) {
      let x = 0;
      let y = 0;
      let hh = h;
      let tt = t;
      let k = 0;
      let settled = hh === A0 && tt === A0 ? 0 : -1;
      let hit = false;
      while (settled < 0 || k - settled < n0) {
        if (k > PREFIX_LIMIT + n0) break;
        if (k === e0) tt = A0;
        if (hh !== tt) hh = (hh + Math.sign(notches(hh, tt)) + HEADINGS) % HEADINGS;
        const touched = touches(x, y, MOVE_X[hh], MOVE_Y[hh], dx, dy, r2);
        x += MOVE_X[hh];
        y += MOVE_Y[hh];
        k++;
        if (touched) { hit = true; break; }
        if (settled < 0 && hh === A0 && tt === A0) settled = k;
      }
      const nb = press0 && e0 < k ? 1 : 0;
      if (nb) { pa[0] = e0; ph[0] = A0; }
      if (hit) { keep(k, nb); continue; }
      if (settled < 0) continue;
      search(x, y, A0, A0, k, nb, nb ? e0 : -Infinity, earliest, gap, dx, dy, r);
    }
  }
}

// Llena `kept` con los mejores candidatos y devuelve cuántos hay
function findRoutes(start, tx, ty, reach, cfg, limits) {
  useCell(cfg.segmentSize);
  keptCount = 0;
  const dx = wrapDelta(tx - start.x, cfg.canvasWidth);
  const dy = wrapDelta(ty - start.y, cfg.canvasHeight);
  search(0, 0, start.h, start.t, 0, 0, -Infinity, limits.earliest, limits.gap, dx, dy, reach);
  if (keptCount === 0) searchThree(start.h, start.t, limits.earliest, limits.gap, dx, dy, reach);
  return keptCount;
}

// Pasos hasta tocar (tx, ty) por el mejor camino, en forma cerrada y sin verificar (Infinity si no
// hay). Para valorar comidas. Con `out` (createRoute), copia ahí ese camino (por ejemplo, para
// saber con qué rumbo llega).
function routeTicks(start, tx, ty, reach, cfg, limits, out) {
  if (!findRoutes(start, tx, ty, reach, cfg, limits)) return Infinity;
  if (out) copyRoute(kept[0], out);
  return kept[0].ticks;
}

// Si sigue derecho, sin apretar nada (terminando el giro que tenga en curso), el paso en que toca
// (tx, ty), o Infinity. Para notar antes de llegar que el camino ya no toca el objetivo. Cerca de
// media arena de distancia, la cabeza de ahora y el punto desde el que el bot planeó (unos pasos más
// adelante) pueden ver el objetivo por lados distintos de un portal: por eso también mira la otra
// imagen en cada eje, si queda a menos de media arena más IMAGE_SLACK celdas.
function straightTicks(start, tx, ty, reach, cfg) {
  useCell(cfg.segmentSize);
  const w = cfg.canvasWidth;
  const hgt = cfg.canvasHeight;
  const dx = wrapDelta(tx - start.x, w);
  const dy = wrapDelta(ty - start.y, hgt);
  const r2 = reach * reach;
  let x = 0;
  let y = 0;
  let h = start.h;
  let k = 0;
  while (h !== start.t) {
    h = (h + Math.sign(notches(h, start.t)) + HEADINGS) % HEADINGS;
    const touched = touches(x, y, MOVE_X[h], MOVE_Y[h], dx, dy, r2);
    x += MOVE_X[h];
    y += MOVE_Y[h];
    k++;
    if (touched) return k;
  }
  const slack = IMAGE_SLACK * cfg.segmentSize;
  const ox = dx > 0 ? dx - w : dx + w;
  const oy = dy > 0 ? dy - hgt : dy + hgt;
  const useX = Math.abs(ox) <= w / 2 + slack;
  const useY = Math.abs(oy) <= hgt / 2 + slack;
  let best = k + legContact(dx - x, dy - y, h, reach);
  if (useX) best = Math.min(best, k + legContact(ox - x, dy - y, h, reach));
  if (useY) best = Math.min(best, k + legContact(dx - x, oy - y, h, reach));
  if (useX && useY) best = Math.min(best, k + legContact(ox - x, oy - y, h, reach));
  return best;
}

// El mejor camino a (tx, ty), verificado paso a paso con step: si por redondeo un candidato no toca
// donde dice, pasa al siguiente. Escribe en `out` (createRoute) y lo devuelve, o null si no hay.
// limits: { earliest, gap } (la primera pulsación no antes del paso `earliest`; entre dos, `gap` pasos).
const probe = { x: 0, y: 0, h: 0, t: 0 };
function solveRoute(start, tx, ty, reach, cfg, limits, out) {
  const found = findRoutes(start, tx, ty, reach, cfg, limits);
  const w = cfg.canvasWidth;
  const hgt = cfg.canvasHeight;
  const r2 = reach * reach;
  for (let i = 0; i < found; i++) {
    const route = kept[i];
    probe.x = start.x;
    probe.y = start.y;
    probe.h = start.h;
    probe.t = start.t;
    for (let k = 0; k <= route.ticks; k++) {
      const press = pressAt(route, k);
      if (press >= 0) probe.t = press;
      const fx = probe.x;
      const fy = probe.y;
      step(probe, cfg);
      const vx = wrapDelta(probe.x - fx, w);
      const vy = wrapDelta(probe.y - fy, hgt);
      if (touches(0, 0, vx, vy, wrapDelta(tx - fx, w), wrapDelta(ty - fy, hgt), r2)) {
        copyRoute(route, out);
        out.ticks = k + 1;
        // Lo que venía después del contacto ya no hace falta
        let count = 0;
        while (count < out.count && out.at[count] <= k) count++;
        out.count = count;
        return out;
      }
    }
  }
  return null;
}

module.exports = {
  HEADINGS, UNIT, MAX_ROUTE_TICKS, headingAngle, headingIndex, notches, step, stateOf,
  createRoute, copyRoute, solveRoute, routeTicks, straightTicks, pressAt, octile
};
