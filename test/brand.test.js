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
