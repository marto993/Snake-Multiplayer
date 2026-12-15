/*
 * Logo: la criatura con forma de s y su disparo (docs/VISUAL_SPEC.md, sección 4.5).
 *
 * En el wordmark la criatura hace de S ("Snake.", inclinada como la itálica) y el disparo es el
 * punto final: genera los dos <symbol> del sprite de public/index.html (logo-snake-s y
 * logo-snake-shot). El favicon es la criatura derecha con su disparo (public/favicon.svg).
 * test/brand.test.js exige que el sprite y el favicon coincidan con lo que genera este módulo: si
 * cambia la geometría, correr `node tools/brand/logo.js`, volver a pegar symbolMarkup() en el
 * sprite y correr `npm run brand` (los íconos PNG y la imagen del link también llevan el logo).
 *
 * Los símbolos no tienen resplandor: lo agrega cada uso (CSS en la interfaz, una copia desenfocada
 * en la imagen para compartir). Un filtro SVG dejaba ver el borde de su región junto al disparo.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const BODY = '#5ED8C4';      // oxígeno, el verde azulado de la marca
const VEIN = '#A8EADF';
const PEARL = '#F6F3EE';
const VOID = '#030307';
const LID = '#2F7F76';
const GOLD = '#EAC255';      // el dorado de acción
const TILE = '#07070D';

const MARK_VIEWBOX = '4 2 104 96';

// El eje de la s: tres cúbicas desde la cabeza (arriba a la derecha) hasta la cola (abajo a la izquierda)
const CURVES = [
  [[64, 24], [48, 24], [20, 10], [22, 34]],
  [[22, 34], [24, 52], [66, 46], [66, 68]],
  [[66, 68], [66, 90], [30, 94], [20, 78]]
];
const HEAD_R = 11.5;
const TAIL_R = 4;
const HEAD = [64, 24];
const HEAD_S = (HEAD_R / 0.5) * 0.92; // tamaño de celda equivalente para la cabeza (VISUAL_SPEC 5.4)
const SHOT = { x: 99, y: 24, r: 4.6, len: 16 };
// Como letra, la criatura se inclina como la itálica de Fraunces
const SLANT_DEG = 10;
const SLANT = Math.tan(SLANT_DEG * Math.PI / 180);

const r2 = v => Math.round(v * 100) / 100;

function bez([p0, c1, c2, p1], t) {
  const u = 1 - t;
  return [
    u * u * u * p0[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t * t * t * p1[0],
    u * u * u * p0[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t * t * t * p1[1]
  ];
}

// n puntos del eje repartidos por largo de arco
function axisPoints(n) {
  const dense = [];
  for (const c of CURVES) for (let i = 0; i < 200; i++) dense.push(bez(c, i / 200));
  dense.push(CURVES[2][3]);
  const acc = [0];
  for (let i = 1; i < dense.length; i++) {
    acc.push(acc[i - 1] + Math.hypot(dense[i][0] - dense[i - 1][0], dense[i][1] - dense[i - 1][1]));
  }
  const total = acc[acc.length - 1];
  const out = [];
  let j = 0;
  for (let k = 0; k < n; k++) {
    const target = total * k / (n - 1);
    while (j < acc.length - 2 && acc[j + 1] < target) j++;
    const f = (target - acc[j]) / Math.max(acc[j + 1] - acc[j], 1e-9);
    out.push([dense[j][0] + (dense[j + 1][0] - dense[j][0]) * f, dense[j][1] + (dense[j + 1][1] - dense[j][1]) * f]);
  }
  return out;
}

// Radio a lo largo del cuerpo: t = 0 en la cabeza, 1 en la cola
const radius = (t, head, tail) => head - (head - tail) * Math.pow(t, 1.15);

// Contorno lleno de un cuerpo que se afina, con extremos redondos
function taperedPath(head, tail, n = 90) {
  const pts = axisPoints(n);
  const left = [];
  const right = [];
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(i - 1, 0)];
    const b = pts[Math.min(i + 1, n - 1)];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const tx = (b[0] - a[0]) / len;
    const ty = (b[1] - a[1]) / len;
    const r = radius(i / (n - 1), head, tail);
    left.push([pts[i][0] - ty * r, pts[i][1] + tx * r]);
    right.push([pts[i][0] + ty * r, pts[i][1] - tx * r]);
  }
  const rt = r2(radius(1, head, tail));
  const rh = r2(radius(0, head, tail));
  let d = `M${r2(left[0][0])} ${r2(left[0][1])}`;
  for (let i = 1; i < n; i++) d += `L${r2(left[i][0])} ${r2(left[i][1])}`;
  d += `A${rt} ${rt} 0 0 0 ${r2(right[n - 1][0])} ${r2(right[n - 1][1])}`;
  for (let i = n - 2; i >= 0; i--) d += `L${r2(right[i][0])} ${r2(right[i][1])}`;
  d += `A${rh} ${rh} 0 0 0 ${r2(left[0][0])} ${r2(left[0][1])}Z`;
  return d;
}

// Cabeza mirando al este, con los ojos de las criaturas del juego y un párpado plano que tapa el
// tercio de arriba: la mirada es de "ya elegí a quién disparar", no de peluche
function headMarkup(cx, cy, s) {
  let out = `<ellipse cx="${r2(cx + 0.08 * s)}" cy="${r2(cy)}" rx="${r2(0.56 * s)}" ry="${r2(0.5 * s)}" fill="${BODY}"/>`;
  for (const side of [-1, 1]) {
    const ex = cx + 0.2 * s;
    const ey = cy + side * 0.2 * s;
    const re = 0.12 * s;
    out += `<circle cx="${r2(ex)}" cy="${r2(ey)}" r="${r2(re)}" fill="${PEARL}"/>`;
    out += `<circle cx="${r2(ex + 0.045 * s)}" cy="${r2(ey + 0.035 * s)}" r="${r2(0.07 * s)}" fill="${VOID}"/>`;
    const ly = ey - re * 0.32;
    const w = Math.sqrt(re * re - (re * 0.32) ** 2) + 0.4;
    const R = r2(re + 0.4);
    out += `<path d="M${r2(ex - w)} ${r2(ly)}A${R} ${R} 0 0 1 ${r2(ex + w)} ${r2(ly)}Z" fill="${BODY}"/>`;
    out += `<path d="M${r2(ex - w + 0.3)} ${r2(ly)}L${r2(ex + w - 0.3)} ${r2(ly)}" stroke="${LID}" stroke-width="${r2(0.035 * s)}" stroke-linecap="round"/>`;
  }
  return out;
}

// Disparo dorado hacia el este, con núcleo claro y una estela que se desvanece hacia atrás
function shotMarkup(x, y, r, len) {
  const id = 'logo-snake-trail';
  return `<defs><linearGradient id="${id}" x1="0" x2="1"><stop offset="0" stop-color="${GOLD}" stop-opacity="0"/><stop offset="1" stop-color="${GOLD}" stop-opacity="0.85"/></linearGradient></defs>` +
    `<path d="M${r2(x - len)} ${r2(y)}L${r2(x)} ${r2(y - r * 0.8)}L${r2(x)} ${r2(y + r * 0.8)}Z" fill="url(#${id})"/>` +
    `<circle cx="${r2(x)}" cy="${r2(y)}" r="${r2(r)}" fill="${GOLD}"/>` +
    `<circle cx="${r2(x + r * 0.15)}" cy="${r2(y)}" r="${r2(r * 0.45)}" fill="${PEARL}"/>`;
}

// La criatura sola: cuerpo, veta clara al centro y cabeza
function creatureInner() {
  return `<path d="${taperedPath(HEAD_R, TAIL_R)}" fill="${BODY}"/>` +
    `<path d="${taperedPath(HEAD_R * 0.38, TAIL_R * 0.3)}" fill="${VEIN}" opacity="0.55"/>` +
    headMarkup(HEAD[0], HEAD[1], HEAD_S);
}

// Elementos SVG de la criatura y su disparo, en MARK_VIEWBOX. shotR: radio del disparo (el
// favicon lo agranda para que se vea a 16 px)
function markInner({ shotR = SHOT.r } = {}) {
  return creatureInner() + shotMarkup(SHOT.x, SHOT.y, shotR, SHOT.len);
}

// Caja de la criatura inclinada. El cuerpo es la suma de discos de radio r(t) a lo largo del eje y
// la cabeza una elipse; con skewX, un disco pasa a ser una elipse de semiancho r·√(1 + k²) y la
// elipse de la cabeza una de semiancho √(rx² + k²·ry²). Da lo mismo que getBBox en Chromium.
function slantedBox() {
  const n = 400;
  const pts = axisPoints(n);
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  const grow = (cx, cy, hw, hh) => {
    x0 = Math.min(x0, cx - hw); x1 = Math.max(x1, cx + hw);
    y0 = Math.min(y0, cy - hh); y1 = Math.max(y1, cy + hh);
  };
  const stretch = Math.sqrt(1 + SLANT * SLANT);
  pts.forEach(([x, y], i) => {
    const r = radius(i / (n - 1), HEAD_R, TAIL_R);
    grow(x - SLANT * y, y, r * stretch, r);
  });
  const hx = HEAD[0] + 0.08 * HEAD_S;
  const rx = 0.56 * HEAD_S;
  const ry = 0.5 * HEAD_S;
  grow(hx - SLANT * HEAD[1], HEAD[1], Math.sqrt(rx * rx + SLANT * SLANT * ry * ry), ry);
  return [x0, y0, x1 - x0, y1 - y0].map(r2);
}

const LETTER_VIEWBOX = slantedBox().join(' ');
const SHOT_VIEWBOX = [SHOT.x - SHOT.len, SHOT.y - SHOT.r, SHOT.len + SHOT.r, 2 * SHOT.r].map(r2).join(' ');

// La criatura como S del wordmark, sin disparo, en LETTER_VIEWBOX
const letterInner = () => `<g transform="skewX(-${SLANT_DEG})">${creatureInner()}</g>`;
// El disparo solo, en SHOT_VIEWBOX: el punto final del wordmark
const shotInner = () => shotMarkup(SHOT.x, SHOT.y, SHOT.r, SHOT.len);

function symbolMarkup() {
  return `<symbol id="logo-snake-s" viewBox="${LETTER_VIEWBOX}">${letterInner()}</symbol>` +
    `<symbol id="logo-snake-shot" viewBox="${SHOT_VIEWBOX}">${shotInner()}</symbol>`;
}

// Favicon: el símbolo sobre una baldosa oscura de esquinas redondeadas (radio del 22 %)
function faviconSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">` +
    `<rect width="100" height="100" rx="22" fill="${TILE}"/>` +
    `<svg x="8" y="8" width="84" height="84" viewBox="${MARK_VIEWBOX}">${markInner({ shotR: 5.5 })}</svg>` +
    `</svg>\n`;
}

module.exports = { MARK_VIEWBOX, LETTER_VIEWBOX, SHOT_VIEWBOX, markInner, letterInner, shotInner, symbolMarkup, faviconSvg };

if (require.main === module) {
  const out = path.join(__dirname, '../../public/favicon.svg');
  fs.writeFileSync(out, faviconSvg());
  console.log(`favicon: ${path.relative(process.cwd(), out)}`);
}
