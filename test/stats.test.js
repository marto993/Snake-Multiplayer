const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openStats } = require('../lib/stats');

// Las fechas dependen del reloj: se comparan aparte
function counters(row) {
  const { created_at, last_played, ...rest } = row;
  return rest;
}

const ZERO = { games_played: 0, wins: 0, total_score: 0, best_score: 0, rounds_won: 0, current_streak: 0, best_streak: 0 };

test('un nombre nuevo crea un perfil en cero, con id derivado del nombre', (t) => {
  const stats = openStats(':memory:');
  t.after(() => stats.close());
  const { playerId, stats: row } = stats.getOrCreatePlayer('Ana Pérez');
  assert.match(playerId, /^anaprez_[0-9a-z]+$/);
  assert.deepEqual(counters(row), { id: playerId, name: 'Ana Pérez', ...ZERO });
  assert.match(row.created_at, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
  assert.deepEqual(stats.getPlayerStats(playerId), row);
});

test('el mismo nombre con otras mayúsculas vuelve al mismo perfil', (t) => {
  const stats = openStats(':memory:');
  t.after(() => stats.close());
  const first = stats.getOrCreatePlayer('Ana');
  const again = stats.getOrCreatePlayer('aNA');
  assert.equal(again.playerId, first.playerId);
  assert.equal(again.stats.name, 'Ana');
  assert.equal(stats.getLeaderboard().length, 1);
});

test('un playerId conocido gana sobre el nombre; uno desconocido busca por nombre', (t) => {
  const stats = openStats(':memory:');
  t.after(() => stats.close());
  const ana = stats.getOrCreatePlayer('Ana');
  const beto = stats.getOrCreatePlayer('Beto');
  assert.equal(stats.getOrCreatePlayer('Beto', ana.playerId).stats.name, 'Ana');
  assert.equal(stats.getOrCreatePlayer('Beto', 'nadie_123').playerId, beto.playerId);
});

test('getPlayerStats de un id que no existe no devuelve nada', (t) => {
  const stats = openStats(':memory:');
  t.after(() => stats.close());
  assert.equal(stats.getPlayerStats('nadie_123'), undefined);
});

test('recordMatch suma partidas, victorias y puntos, y lleva la racha', (t) => {
  const stats = openStats(':memory:');
  t.after(() => stats.close());
  const ana = stats.getOrCreatePlayer('Ana').playerId;
  const beto = stats.getOrCreatePlayer('Beto').playerId;
  stats.recordMatch([{ playerId: ana, finalScore: 10, won: true }, { playerId: beto, finalScore: 4, won: false }]);
  stats.recordMatch([{ playerId: ana, finalScore: 7, won: true }, { playerId: beto, finalScore: 9, won: false }]);
  stats.recordMatch([{ playerId: ana, finalScore: 12, won: false }, { playerId: beto, finalScore: 15, won: true }]);
  assert.deepEqual(counters(stats.getPlayerStats(ana)), {
    id: ana, name: 'Ana', games_played: 3, wins: 2, total_score: 29, best_score: 12,
    rounds_won: 0, current_streak: 0, best_streak: 2
  });
  assert.deepEqual(counters(stats.getPlayerStats(beto)), {
    id: beto, name: 'Beto', games_played: 3, wins: 1, total_score: 28, best_score: 15,
    rounds_won: 0, current_streak: 1, best_streak: 1
  });
});

test('recordMatch: la mejor racha queda aunque la actual se corte y vuelva a empezar', (t) => {
  const stats = openStats(':memory:');
  t.after(() => stats.close());
  const ana = stats.getOrCreatePlayer('Ana').playerId;
  for (const won of [true, true, true, false, true]) stats.recordMatch([{ playerId: ana, finalScore: 5, won }]);
  const row = stats.getPlayerStats(ana);
  assert.equal(row.current_streak, 1);
  assert.equal(row.best_streak, 3);
});

test('recordMatch sin puntaje cuenta la partida con cero', (t) => {
  const stats = openStats(':memory:');
  t.after(() => stats.close());
  const ana = stats.getOrCreatePlayer('Ana').playerId;
  stats.recordMatch([{ playerId: ana, won: false }]);
  const row = stats.getPlayerStats(ana);
  assert.equal(row.games_played, 1);
  assert.equal(row.total_score, 0);
  assert.equal(row.best_score, 0);
});

test('recordMatch devuelve los ids que no encontró y anota a los demás', (t) => {
  const stats = openStats(':memory:');
  t.after(() => stats.close());
  const ana = stats.getOrCreatePlayer('Ana').playerId;
  const missing = stats.recordMatch([{ playerId: 'nadie_123', finalScore: 3, won: true }, { playerId: ana, finalScore: 6, won: true }]);
  assert.deepEqual(missing, ['nadie_123']);
  assert.equal(stats.getPlayerStats(ana).wins, 1);
});

test('el ranking ordena por victorias y después por mejor puntaje, con límite', (t) => {
  const stats = openStats(':memory:');
  t.after(() => stats.close());
  const id = name => stats.getOrCreatePlayer(name).playerId;
  const [ana, beto, caro, dani] = ['Ana', 'Beto', 'Caro', 'Dani'].map(id);
  stats.recordMatch([{ playerId: ana, finalScore: 5, won: true }, { playerId: beto, finalScore: 20, won: false }]);
  stats.recordMatch([{ playerId: caro, finalScore: 8, won: true }, { playerId: dani, finalScore: 2, won: false }]);
  assert.deepEqual(stats.getLeaderboard().map(row => row.name), ['Caro', 'Ana', 'Beto', 'Dani']);
  assert.deepEqual(stats.getLeaderboard(2).map(row => row.name), ['Caro', 'Ana']);
});

test('los datos siguen en el archivo al cerrarlo y volver a abrirlo', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stats-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'game_stats.db');
  const first = openStats(file);
  const ana = first.getOrCreatePlayer('Ana').playerId;
  first.recordMatch([{ playerId: ana, finalScore: 11, won: true }]);
  first.close();
  const second = openStats(file);
  t.after(() => second.close());
  assert.equal(second.getOrCreatePlayer('ana').playerId, ana);
  assert.equal(second.getPlayerStats(ana).best_score, 11);
});
