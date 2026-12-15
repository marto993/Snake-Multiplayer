// Marca: textos, logo, favicon y vista previa del link (docs/VISUAL_SPEC.md, sección 8.1)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const readIndex = () => fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');

test('título y descripción con la voz nueva', () => {
  const html = readIndex();
  assert.match(html, /<title>Snake: come, apunta, dispara\.<\/title>/);
  assert.match(html, /<meta name="description" content="Partidas de un minuto contra tus amigos o contra bots\. Cada disparo te cuesta un pedazo: no falles\.">/);
});

test('la bajada de la intro y del login es la frase, con el remate dorado', () => {
  const html = readIndex();
  const tag = 'come, apunta, <span class="tagline-shot">dispara.</span>';
  assert.ok(html.includes(`<p class="intro-tagline">${tag}</p>`));
  assert.ok(html.includes(`<p class="login-tagline">${tag}</p>`));
  assert.ok(!html.includes('Multijugador en tiempo real'));
});

// Qué hace cada poder se explica en la sala (la partida ya no avisa al tomarlo)
test('la leyenda de la boca grande tutea', () => {
  assert.ok(readIndex().includes('<b>Boca grande</b>: comes desde más lejos.'));
});

const logo = require('../tools/brand/logo');

test('el símbolo usa los colores de la marca y nunca currentColor', () => {
  const s = logo.markInner();
  for (const c of ['#5ED8C4', '#A8EADF', '#F6F3EE', '#030307', '#2F7F76', '#EAC255']) assert.ok(s.includes(c), c);
  assert.ok(!s.includes('currentColor'));
});

test('el sprite de index.html tiene el símbolo generado', () => {
  assert.ok(readIndex().includes(logo.symbolMarkup()));
});

test('public/favicon.svg es el generado, y la medusa vieja ya no está', () => {
  assert.equal(fs.readFileSync(path.join(__dirname, '../public/favicon.svg'), 'utf8'), logo.faviconSvg());
  const html = readIndex();
  assert.ok(!html.includes('1FF2D2') && !html.includes('C8FF3C'));
  assert.match(html, /<link rel="icon" href="\/favicon\.svg" type="image\/svg\+xml">/);
});

test('la criatura hace de S: el símbolo de la letra va sin disparo y el del punto es el disparo', () => {
  const sprite = logo.symbolMarkup();
  const letter = sprite.match(/<symbol id="logo-snake-s" viewBox="[^"]+">(.*?)<\/symbol>/);
  const shot = sprite.match(/<symbol id="logo-snake-shot" viewBox="[^"]+">(.*?)<\/symbol>/);
  assert.ok(letter && shot, 'faltan los símbolos logo-snake-s y logo-snake-shot');
  assert.ok(letter[1].includes('#5ED8C4') && letter[1].includes('skewX(-10)'));
  assert.ok(!letter[1].includes('#EAC255'));
  assert.ok(shot[1].includes('#EAC255'));
});

test('el viewBox de la letra encierra la criatura inclinada (contorno medido en Chromium: x 2,27, y 9,44, 71,19 × 83,52)', () => {
  const [x, y, w, h] = logo.LETTER_VIEWBOX.split(' ').map(Number);
  assert.ok(Math.abs(x - 2.27) < 0.6 && Math.abs(y - 9.44) < 0.6, `origen ${x} ${y}`);
  assert.ok(Math.abs(w - 71.19) < 0.6, `ancho ${w}`);
  assert.ok(Math.abs(h - 83.52) < 0.6, `alto ${h}`);
});

test('los tres wordmarks: la criatura como S, la s real transparente para el lector, y el disparo como punto', () => {
  const html = readIndex();
  const mark = '<svg class="logo-s" aria-hidden="true" focusable="false"><use href="#logo-snake-s"/></svg>' +
    '<span class="logo-s-text">s</span>nake' +
    '<svg class="logo-shot" aria-hidden="true" focusable="false"><use href="#logo-snake-shot"/></svg>';
  assert.ok(html.includes(`<h1 class="intro-title" tabindex="-1">${mark}</h1>`));
  assert.ok(html.includes(`<span class="login-wordmark" data-wordmark-target>${mark}</span>`));
  assert.ok(html.includes(`<span class="wordmark" data-wordmark-target>${mark}</span>`));
});

const { jpegSize, pngSize, assetVersion } = require('../tools/brand/build');

test('la imagen del link mide 1200 × 630 y pesa menos de 300 KB', () => {
  const buf = fs.readFileSync(path.join(__dirname, '../public/og-image.jpg'));
  assert.deepEqual(jpegSize(buf), { width: 1200, height: 630 });
  assert.ok(buf.length < 300 * 1024, `${buf.length} bytes`);
});

test('og:image apunta a producción con la versión del archivo', () => {
  const buf = fs.readFileSync(path.join(__dirname, '../public/og-image.jpg'));
  assert.ok(readIndex().includes(`<meta property="og:image" content="https://snake-multiplayer.fly.dev/og-image.jpg?v=${assetVersion(buf)}">`));
});

test('etiquetas de la vista previa', () => {
  const html = readIndex();
  for (const tag of [
    '<meta property="og:type" content="website">',
    '<meta property="og:site_name" content="Snake">',
    '<meta property="og:locale" content="es_LA">',
    '<meta property="og:url" content="https://snake-multiplayer.fly.dev/">',
    '<meta property="og:title" content="Snake: come, apunta, dispara.">',
    '<meta property="og:description" content="Partidas de un minuto contra tus amigos o contra bots. Cada disparo te cuesta un pedazo: no falles.">',
    '<meta property="og:image:width" content="1200">',
    '<meta property="og:image:height" content="630">',
    '<meta property="og:image:alt" content="Cuatro serpientes de luz en el espacio: una le dispara tres pulsos a otra.">',
    '<meta name="twitter:card" content="summary_large_image">',
    '<link rel="icon" href="/favicon-32.png" sizes="32x32" type="image/png">',
    '<link rel="apple-touch-icon" href="/apple-touch-icon.png">'
  ]) assert.ok(html.includes(tag), tag);
});

test('los íconos PNG tienen su tamaño', () => {
  assert.deepEqual(pngSize(fs.readFileSync(path.join(__dirname, '../public/favicon-32.png'))), { width: 32, height: 32 });
  assert.deepEqual(pngSize(fs.readFileSync(path.join(__dirname, '../public/apple-touch-icon.png'))), { width: 180, height: 180 });
});

test('jpegSize y pngSize leen cabeceras armadas a mano', () => {
  const jpg = Buffer.from([0xFF, 0xD8, 0xFF, 0xC0, 0x00, 0x11, 0x08, 0x02, 0x76, 0x04, 0xB0, 0x03]);
  assert.deepEqual(jpegSize(jpg), { width: 1200, height: 630 });
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 13]), Buffer.from('IHDR'), Buffer.from([0, 0, 0, 32, 0, 0, 0, 32])]);
  assert.deepEqual(pngSize(png), { width: 32, height: 32 });
});

test('jpegSize salta los segmentos que vienen antes del SOF', () => {
  const app0 = [0xFF, 0xE0, 0x00, 0x04, 0x00, 0x00];
  const jpg = Buffer.from([0xFF, 0xD8, ...app0, 0xFF, 0xC2, 0x00, 0x11, 0x08, 0x00, 0x10, 0x00, 0x20, 0x03]);
  assert.deepEqual(jpegSize(jpg), { width: 32, height: 16 });
});

test('assetVersion son los primeros 8 hex del SHA-256', () => {
  assert.equal(assetVersion(Buffer.from('snake')), require('crypto').createHash('sha256').update('snake').digest('hex').slice(0, 8));
});

test('build.js se entera de que Chromium murió por una señal, aunque haya muerto antes de esperarlo', async () => {
  const { childExit } = require('../tools/brand/build');
  const { spawn } = require('child_process');
  const child = spawn(process.execPath, ['-e', "process.kill(process.pid, 'SIGKILL')"], { stdio: 'ignore' });
  const exited = childExit(child);
  await new Promise(r => child.once('exit', r));
  const hung = new Promise(r => setTimeout(() => r('colgado'), 2000).unref());
  assert.deepEqual(await Promise.race([exited, hung]), { code: null, signal: 'SIGKILL' });
});
