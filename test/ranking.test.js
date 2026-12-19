const test = require('node:test');
const assert = require('node:assert/strict');
const { Ranking } = require('../public/js/ui/ranking.js');

const msg = (rows, mine = null) => ({ rows, mine, minGames: 5 });

test('sin mensaje todavía, no hay nada que mostrar', () => {
  assert.equal(Ranking.view(null), null);
  assert.equal(Ranking.view(undefined), null);
});

test('clasificados: puesto, estrella, ganadas y efectividad redondeada', () => {
  const view = Ranking.view(msg([
    { rank: 1, name: 'Vale', wins: 19, games: 22, me: false },
    { rank: 2, name: 'Nico', wins: 5, games: 5, me: true },
    { rank: 3, name: 'Sofi', wins: 0, games: 7, me: false },
  ]));
  assert.deepEqual(view.ranked, [
    { rank: 1, star: 1, name: 'Vale', me: false, record: '19 de 22 ganadas', pct: '86 %' },
    { rank: 2, star: 2, name: 'Nico', me: true, record: '5 de 5 ganadas', pct: '100 %' },
    { rank: 3, star: 3, name: 'Sofi', me: false, record: '0 de 7 ganadas', pct: '0 %' },
  ]);
  assert.deepEqual(view.pending, []);
  assert.equal(view.mine, null);
  assert.equal(view.minGames, 5);
});

test('por clasificar: el progreso, y lo que falta solo en la fila propia', () => {
  const view = Ranking.view(msg([
    { rank: null, name: 'Tomi', wins: 3, games: 4, me: false },
    { rank: null, name: 'Maru', wins: 1, games: 2, me: true },
    { rank: null, name: 'Leo', wins: 0, games: 4, me: true },
  ]));
  assert.deepEqual(view.ranked, []);
  assert.deepEqual(view.pending, [
    { rank: null, name: 'Tomi', me: false, games: 4, progress: '4 de 5', missing: null },
    { rank: null, name: 'Maru', me: true, games: 2, progress: '2 de 5', missing: 'Te faltan 3 partidas' },
    { rank: null, name: 'Leo', me: true, games: 4, progress: '4 de 5', missing: 'Te falta 1 partida' },
  ]);
});

test('fila propia fuera de la lista: con puesto o sin clasificar', () => {
  assert.deepEqual(Ranking.view(msg([], { rank: 23, name: 'marto', wins: 2, games: 7 })).mine,
    { rank: 23, star: 10, name: 'marto', me: true, record: '2 de 7 ganadas', pct: '29 %' });
  assert.deepEqual(Ranking.view(msg([], { rank: null, name: 'marto', wins: 0, games: 0 })).mine,
    { rank: null, name: 'marto', me: true, games: 0, progress: '0 de 5', missing: 'Te faltan 5 partidas' });
});

test('el piso sale del mensaje', () => {
  const view = Ranking.view({ rows: [{ rank: null, name: 'Ana', wins: 1, games: 1, me: true }], mine: null, minGames: 3 });
  assert.equal(view.minGames, 3);
  assert.equal(view.pending[0].progress, '1 de 3');
  assert.equal(view.pending[0].missing, 'Te faltan 2 partidas');
});
