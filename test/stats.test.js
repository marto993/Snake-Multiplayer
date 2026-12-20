const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openStats, RANKING_MIN_GAMES } = require('../lib/stats');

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
  stats.recordMatch([{ playerId: first.playerId, finalScore: 1, won: true }]);
  assert.deepEqual(stats.getLeaderboard().rows.map(row => row.name), ['Ana']);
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

// Deja al perfil con wins victorias en games partidas
function play(stats, playerId, wins, games, score = 1) {
  for (let i = 0; i < games; i++) stats.recordMatch([{ playerId, finalScore: score, won: i < wins }]);
}
function ranking(t) {
  const stats = openStats(':memory:');
  t.after(() => stats.close());
  return { stats, id: name => stats.getOrCreatePlayer(name).playerId };
}

test('ranking: clasifica quien jugó 5 o más, por efectividad; el resto va después, sin puesto', (t) => {
  const { stats, id } = ranking(t);
  play(stats, id('Ana'), 3, 5);    // 60 %
  play(stats, id('Beto'), 9, 10);  // 90 %
  play(stats, id('Caro'), 4, 4);   // 100 %, pero no llega al piso
  const { rows, mine, minGames } = stats.getLeaderboard();
  assert.equal(minGames, 5);
  assert.equal(RANKING_MIN_GAMES, 5);
  assert.equal(mine, null);
  assert.deepEqual(rows, [
    { rank: 1, name: 'Beto', wins: 9, games: 10, me: false },
    { rank: 2, name: 'Ana', wins: 3, games: 5, me: false },
    { rank: null, name: 'Caro', wins: 4, games: 4, me: false },
  ]);
});

test('ranking: a igual efectividad, más victorias; después mejor puntaje; después nombre', (t) => {
  const { stats, id } = ranking(t);
  play(stats, id('Gabi'), 3, 6, 4);
  play(stats, id('Fer'), 3, 6, 4);
  play(stats, id('Eli'), 3, 6, 9);
  play(stats, id('Dani'), 5, 10, 3);
  const { rows } = stats.getLeaderboard();
  assert.deepEqual(rows.map(row => [row.rank, row.name]), [[1, 'Dani'], [2, 'Eli'], [3, 'Fer'], [4, 'Gabi']]);
});

test('ranking: por clasificar, primero quien jugó más, después más victorias, después nombre; sin partidas no figura', (t) => {
  const { stats, id } = ranking(t);
  play(stats, id('Kira'), 1, 2);
  play(stats, id('Juan'), 1, 2);
  play(stats, id('Ines'), 2, 2);
  play(stats, id('Hugo'), 0, 4);
  id('Leo');
  const { rows } = stats.getLeaderboard();
  assert.deepEqual(rows.map(row => [row.rank, row.name]), [[null, 'Hugo'], [null, 'Ines'], [null, 'Juan'], [null, 'Kira']]);
});

test('ranking: límite, fila propia en la lista y puesto de quien queda fuera', (t) => {
  const { stats, id } = ranking(t);
  const ids = Array.from({ length: 12 }, (_, i) => id('P' + String(i + 1).padStart(2, '0')));
  ids.forEach((playerId, i) => play(stats, playerId, 12 - i, 12));
  const top = stats.getLeaderboard({ playerId: ids[2] });
  assert.equal(top.rows.length, 10);
  assert.deepEqual(top.rows[2], { rank: 3, name: 'P03', wins: 10, games: 12, me: true });
  assert.equal(top.rows.filter(row => row.me).length, 1);
  assert.equal(top.mine, null);
  assert.equal(top.rows.some(row => 'id' in row), false);
  const out = stats.getLeaderboard({ playerId: ids[11] });
  assert.deepEqual(out.mine, { rank: 12, name: 'P12', wins: 1, games: 12 });
  assert.equal(out.rows.some(row => row.me), false);
  assert.equal(stats.getLeaderboard({ limit: 3 }).rows.length, 3);
  const nueva = id('Nueva');
  assert.deepEqual(stats.getLeaderboard({ playerId: nueva }).mine, { rank: null, name: 'Nueva', wins: 0, games: 0 });
  play(stats, nueva, 1, 2);
  assert.deepEqual(stats.getLeaderboard({ playerId: nueva }).mine, { rank: null, name: 'Nueva', wins: 1, games: 2 });
  assert.equal(stats.getLeaderboard({ playerId: 'nadie_123' }).mine, null);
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
