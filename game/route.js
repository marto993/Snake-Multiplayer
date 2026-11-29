/*
 * Movimiento en ocho rumbos (docs/GAMEPLAY_SPEC.md, etapa 6): con un giro máximo de 45° por paso,
 * la serpiente va siempre en uno de los ocho rumbos, así que su futuro se puede calcular exacto.
 * Los rumbos son índices de 0 a 7: 0 = derecha, en sentido horario porque y crece hacia abajo
 * (2 = abajo, 4 = izquierda, 6 = arriba).
 * Puro, sin efectos: solo cambia los objetos de estado que recibe.
 */
'use strict';

const Snake = require('../public/snakeClass.js');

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

module.exports = { HEADINGS, UNIT, headingAngle, headingIndex, notches, step, stateOf };
