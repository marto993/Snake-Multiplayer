/*
 * Ranking de la pantalla de Salas (#rankingPanel): la carta estelar. El servidor manda el ranking ya
 * ordenado y armado para quien lo mira (evento leaderboard: { rows, mine, minGames }, index.js y
 * lib/stats.js); este archivo no ordena ni filtra, solo decide qué dice cada fila y la pinta.
 * También carga en Node, para las pruebas de view (test/ranking.test.js).
 *
 *   Ranking.view(data) -> null | { minGames, ranked, pending, mine }
 *       null si todavía no llegó ningún mensaje.
 *       ranked: quienes tienen puesto. { rank, star, name, me, record, pct }; star es el puesto, hasta
 *           10: elige el tamaño y el color de la estrella (theme.css, [data-star]).
 *       pending: quienes jugaron menos que el piso. { rank: null, name, me, games, progress, missing };
 *           missing ("Te faltan 3 partidas") solo en la fila propia.
 *       mine: la fila propia cuando no entró en la lista, de cualquiera de los dos tipos; si no, null.
 *   Ranking.render(data)    pinta #rankingBody y el criterio en #rankingSub. Con null deja
 *                           "Cargando ranking…". Sin documento o sin esos nodos no hace nada.
 *
 * El piso (5 partidas) sale de minGames en cada mensaje; acá no hay un literal. Las filas se arman
 * con nodos y textContent (la CSP no permite innerHTML) y se reemplazan enteras: llega un mensaje al
 * cargar el perfil y otro por cada partida que cuenta, no uno por frame.
 */
(function (global) {
  'use strict';

  const STARS = 10;
  const SVGNS = 'http://www.w3.org/2000/svg';

  function rankedRow(row, me) {
    return {
      rank: row.rank,
      star: Math.min(row.rank, STARS),
      name: row.name,
      me: me,
      record: row.wins + ' de ' + row.games + ' ganadas',
      pct: Math.round(100 * row.wins / row.games) + ' %'
    };
  }

  function pendingRow(row, me, min) {
    const left = min - row.games;
    return {
      rank: null,
      name: row.name,
      me: me,
      games: row.games,
      progress: row.games + ' de ' + min,
      missing: me ? (left === 1 ? 'Te falta 1 partida' : 'Te faltan ' + left + ' partidas') : null
    };
  }

  function view(data) {
    if (!data) return null;
    const min = data.minGames;
    const toRow = function (row, me) { return row.rank == null ? pendingRow(row, me, min) : rankedRow(row, me); };
    const rows = (Array.isArray(data.rows) ? data.rows : []).map(function (row) { return toRow(row, !!row.me); });
    return {
      minGames: min,
      ranked: rows.filter(function (row) { return row.rank !== null; }),
      pending: rows.filter(function (row) { return row.rank === null; }),
      mine: data.mine ? toRow(data.mine, true) : null
    };
  }

  // ---- Pintado
  function el(doc, tag, cls, text) {
    const node = doc.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  // Nombre y, en la fila propia, "Tú": hermanas, para que el nombre se corte y la etiqueta quede
  function who(doc, row, record) {
    const box = el(doc, 'span', 'ranking-who');
    const line = el(doc, 'span', 'ranking-line');
    const name = el(doc, 'span', 'ranking-name', row.name);
    name.title = row.name;
    line.appendChild(name);
    if (row.me) line.appendChild(el(doc, 'span', 'ranking-me', 'Tú'));
    box.appendChild(line);
    box.appendChild(el(doc, 'span', 'ranking-record', record));
    return box;
  }

  function star(doc) {
    const wrap = el(doc, 'span', 'ranking-star');
    const svg = doc.createElementNS(SVGNS, 'svg');
    svg.setAttribute('class', 'icon');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    const use = doc.createElementNS(SVGNS, 'use');
    use.setAttribute('href', '#i-star4');
    svg.appendChild(use);
    wrap.appendChild(svg);
    return wrap;
  }

  // Un punto por partida del piso, encendidos los de las partidas jugadas
  function pips(doc, games, min) {
    const wrap = el(doc, 'span', 'ranking-pips');
    wrap.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < min; i++) wrap.appendChild(el(doc, 'i', i < games ? 'is-on' : ''));
    return wrap;
  }

  function rowNode(doc, row, min) {
    const pending = row.rank === null;
    const li = el(doc, 'li', 'ranking-row' + (pending ? ' is-pending' : '') + (row.me ? ' is-me' : ''));
    if (row.me) li.setAttribute('aria-current', 'true');
    li.appendChild(el(doc, 'span', 'ranking-rank', pending ? '' : row.rank));
    if (!pending) {
      li.dataset.star = String(row.star);
      li.appendChild(star(doc));
      li.appendChild(who(doc, row, row.record));
      li.appendChild(el(doc, 'span', 'ranking-pct', row.pct));
      return li;
    }
    const dust = el(doc, 'span', 'ranking-star');
    dust.appendChild(el(doc, 'i', 'ranking-dust'));
    li.appendChild(dust);
    if (row.me) {
      li.appendChild(who(doc, row, row.missing));
      li.appendChild(pips(doc, row.games, min));
    } else {
      const name = el(doc, 'span', 'ranking-name', row.name);
      name.title = row.name;
      li.appendChild(name);
      li.appendChild(pips(doc, row.games, min));
      li.appendChild(el(doc, 'span', 'ranking-record', row.progress));
    }
    return li;
  }

  function list(doc, tag, cls, rows, min) {
    const node = el(doc, tag, cls);
    rows.forEach(function (row) { node.appendChild(rowNode(doc, row, min)); });
    return node;
  }

  function render(data) {
    const doc = global.document;
    if (!doc) return;
    const body = doc.getElementById('rankingBody');
    const sub = doc.getElementById('rankingSub');
    if (!body || !sub) return;
    const v = view(data);
    if (!v) {
      body.replaceChildren(el(doc, 'p', 'ranking-status', 'Cargando ranking…'));
      return;
    }
    const min = v.minGames;
    sub.textContent = 'Por efectividad, desde ' + min + ' partidas';

    const scroll = el(doc, 'div', 'ranking-scroll');
    if (v.ranked.length) scroll.appendChild(list(doc, 'ol', 'ranking-list', v.ranked, min));
    else scroll.appendChild(el(doc, 'p', 'ranking-status', 'Todavía nadie jugó ' + min + ' partidas. La primera estrella puede ser la tuya.'));
    if (v.pending.length) {
      scroll.appendChild(el(doc, 'p', 'ranking-divider', 'Por clasificar'));
      scroll.appendChild(list(doc, 'ul', 'ranking-list ranking-pending', v.pending, min));
    }
    const nodes = [scroll];
    if (v.mine) {
      const gap = el(doc, 'p', 'ranking-gap');
      gap.setAttribute('aria-hidden', 'true');
      for (let i = 0; i < 3; i++) gap.appendChild(el(doc, 'i'));
      nodes.push(gap, list(doc, 'ul', 'ranking-list ranking-mine', [v.mine], min));
    }
    // En una ventana baja la lista hace scroll: un ranking nuevo no la devuelve al principio
    const before = body.querySelector('.ranking-scroll');
    const top = before ? before.scrollTop : 0;
    body.replaceChildren.apply(body, nodes);
    if (top) scroll.scrollTop = top;
  }

  global.Ranking = { view: view, render: render };
})(typeof window !== 'undefined' ? window : this);
