/**
 * Perfiles y estadísticas de las personas, en SQLite con node:sqlite (viene con Node, sin
 * dependencias nativas). La API es sincrónica: con una tabla de este tamaño cada consulta tarda
 * microsegundos, y así buscar y dar de alta un perfil no se intercala con otros eventos del socket.
 * Lo que deja una partida se anota en una sola transacción (un solo fsync aunque terminen ocho).
 */
const { DatabaseSync } = require('node:sqlite');

const SCHEMA = `CREATE TABLE IF NOT EXISTS players (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  games_played INTEGER DEFAULT 0,
  wins INTEGER DEFAULT 0,
  total_score INTEGER DEFAULT 0,
  best_score INTEGER DEFAULT 0,
  rounds_won INTEGER DEFAULT 0,
  current_streak INTEGER DEFAULT 0,
  best_streak INTEGER DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  last_played DATETIME DEFAULT CURRENT_TIMESTAMP
)`;

// Piso del ranking: quien jugó menos partidas figura sin puesto, "por clasificar"
const RANKING_MIN_GAMES = 5;

function generatePlayerId(playerName) {
  return `${playerName.toLowerCase().replace(/[^a-z0-9]/g, '')}_${Date.now().toString(36)}`;
}

// node:sqlite da las filas sin prototipo: se devuelven como objetos comunes
const plain = row => row && { ...row };

function openStats(file) {
  const db = new DatabaseSync(file);
  db.exec(SCHEMA);
  const byId = db.prepare('SELECT * FROM players WHERE id = ?');
  const byName = db.prepare('SELECT * FROM players WHERE LOWER(name) = LOWER(?)');
  const insert = db.prepare('INSERT INTO players (id, name) VALUES (?, ?)');
  // En un UPDATE de SQLite todas las expresiones leen la fila de antes: best_streak compara con la
  // racha vieja más esta victoria
  const addMatch = db.prepare(`UPDATE players SET
    games_played = games_played + 1,
    wins = wins + :won,
    total_score = total_score + :score,
    best_score = MAX(best_score, :score),
    current_streak = CASE WHEN :won THEN current_streak + 1 ELSE 0 END,
    best_streak = CASE WHEN :won THEN MAX(best_streak, current_streak + 1) ELSE best_streak END,
    last_played = CURRENT_TIMESTAMP
    WHERE id = :id`);
  // Todos los perfiles con partidas, en el orden del ranking. Primero quienes llegan al piso, por
  // efectividad, después más victorias, después mejor puntaje; el resto, primero quien jugó más
  // (está más cerca de clasificar) y después más victorias. El nombre desempata en los dos grupos.
  const ordered = db.prepare(`SELECT id, name, wins, games_played AS games FROM players WHERE games_played > 0
    ORDER BY (games_played >= :min) DESC,
      CASE WHEN games_played >= :min THEN CAST(wins AS REAL) / games_played ELSE games_played END DESC,
      wins DESC,
      CASE WHEN games_played >= :min THEN best_score END DESC,
      name COLLATE NOCASE`);

  function getPlayerStats(playerId) {
    return plain(byId.get(playerId));
  }

  // Con un playerId conocido vuelve ese perfil; si no, el del mismo nombre (sin distinguir
  // mayúsculas) o uno nuevo
  function getOrCreatePlayer(playerName, playerId = null) {
    let row = playerId ? byId.get(playerId) : undefined;
    if (!row) row = byName.get(playerName);
    if (!row) {
      const id = generatePlayerId(playerName);
      insert.run(id, playerName);
      row = byId.get(id);
    }
    return { playerId: row.id, stats: plain(row) };
  }

  // results: [{ playerId, finalScore, won }]. Devuelve los playerId que no estaban en la base
  function recordMatch(results) {
    const missing = [];
    db.exec('BEGIN');
    try {
      for (const { playerId, finalScore, won } of results) {
        const { changes } = addMatch.run({ id: playerId, score: finalScore || 0, won: won ? 1 : 0 });
        if (!changes) missing.push(playerId);
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    return missing;
  }

  // El ranking armado para quien lo va a ver: hasta limit filas { rank, name, wins, games, me } (rank es
  // el puesto entre quienes llegan al piso, o null) y mine, la fila del perfil playerId cuando no entró
  // en esas (también con 0 partidas). Ninguna fila lleva el id del perfil: junto con el nombre es lo
  // que identifica una sesión.
  function getLeaderboard({ limit = 10, playerId } = {}) {
    const rows = [];
    let mine = null;
    let found = false;
    ordered.all({ min: RANKING_MIN_GAMES }).forEach((row, index) => {
      // Los clasificados salen primero: su puesto es su posición
      const entry = { rank: row.games >= RANKING_MIN_GAMES ? index + 1 : null, name: row.name, wins: row.wins, games: row.games };
      const me = playerId != null && row.id === playerId;
      if (me) found = true;
      if (index < limit) rows.push({ ...entry, me });
      else if (me) mine = entry;
    });
    if (playerId != null && !found) {
      const row = byId.get(playerId);
      if (row) mine = { rank: null, name: row.name, wins: row.wins, games: row.games_played };
    }
    return { rows, mine, minGames: RANKING_MIN_GAMES };
  }

  return { getOrCreatePlayer, recordMatch, getLeaderboard, getPlayerStats, close: () => db.close() };
}

module.exports = { openStats, RANKING_MIN_GAMES };
