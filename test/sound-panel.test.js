const test = require('node:test');
const assert = require('node:assert/strict');
const { SoundPanel } = require('../public/js/ui/sound-panel.js');

// Ventana de 1000 × 700 y un panel de 280 × 200; el panel va a 8 px del botón y de los bordes
const view = { width: 1000, height: 700 };
const size = { width: 280, height: 200 };

test('el panel va debajo del botón, alineado con su borde derecho si el botón está a la derecha', () => {
  assert.deepEqual(SoundPanel.place({ left: 900, right: 944, top: 10, bottom: 54 }, size, view), { left: 664, top: 62 });
});

test('alineado con el borde izquierdo si el botón está a la izquierda', () => {
  assert.deepEqual(SoundPanel.place({ left: 40, right: 84, top: 10, bottom: 54 }, size, view), { left: 40, top: 62 });
});

test('arriba del botón si abajo no entra', () => {
  assert.deepEqual(SoundPanel.place({ left: 40, right: 84, top: 600, bottom: 644 }, size, view), { left: 40, top: 392 });
});

test('nunca sale de la ventana', () => {
  assert.deepEqual(SoundPanel.place({ left: 0, right: 20, top: 0, bottom: 20 }, { width: 1200, height: 900 }, view), { left: 8, top: 8 });
  assert.deepEqual(SoundPanel.place({ left: 990, right: 1010, top: 10, bottom: 54 }, size, view), { left: 712, top: 62 });
});

test('sin nada que entre ni arriba ni abajo, va del lado con más lugar', () => {
  const tall = { width: 280, height: 500 };
  assert.deepEqual(SoundPanel.place({ left: 40, right: 84, top: 250, bottom: 294 }, tall, view), { left: 40, top: 192 });
  assert.deepEqual(SoundPanel.place({ left: 40, right: 84, top: 400, bottom: 444 }, tall, view), { left: 40, top: 8 });
});

test('en Node el panel no hace nada', () => {
  assert.equal(SoundPanel.isOpen(), false);
  SoundPanel.open(null);
  SoundPanel.close();
});
