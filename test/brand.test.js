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

test('el aviso de la boca grande tutea', () => {
  const js = fs.readFileSync(path.join(__dirname, '../public/SnakeGame.js'), 'utf8');
  assert.ok(js.includes("'Boca grande: comes desde más lejos'"));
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

test('los tres wordmarks llevan el símbolo oculto para el lector y el texto snake', () => {
  const html = readIndex();
  const mark = '<svg class="logo-mark" aria-hidden="true" focusable="false"><use href="#logo-snake"/></svg>snake';
  assert.ok(html.includes(`<h1 class="intro-title" tabindex="-1">${mark}</h1>`));
  assert.ok(html.includes(`<span class="login-wordmark" data-wordmark-target>${mark}</span>`));
  assert.ok(html.includes(`<span class="wordmark" data-wordmark-target>${mark}</span>`));
});
