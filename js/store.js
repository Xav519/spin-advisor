/* Local persistence (localStorage) and CSV / JSON export-import. Nothing leaves the browser. */
(function (g) {
  'use strict';
  const SA = (g.SA = g.SA || {});
  const KEY = 'spinAdvisor.v1';

  const DEFAULT_SETTINGS = {
    mode: 'auto',               // auto | chip | icm
    multiplier: 2,
    icmFromMultiplier: 10,
    payouts: [80, 10, 10],      // % of prize pool for 1st/2nd/3rd in ICM mode
    pushFoldBB: 13,
    iterations: 1500,
    names: ['Hero', 'Villain 1', 'Villain 2'],
    startStack: 500,
    blindLevels: '10/20, 15/30, 20/40, 30/60, 40/80, 50/100, 60/120, 80/160, 100/200, 120/240, 150/300, 200/400',
    handsPerLevel: 6,
  };

  function uid(p) { return (p || 'id') + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7); }

  function blank() {
    return { version: 1, settings: Object.assign({}, DEFAULT_SETTINGS), sessions: [], matches: [], hands: [], tracker: {}, currentSessionId: null };
  }
  function load() {
    let db;
    try { db = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { db = null; }
    if (!db || db.version !== 1) db = blank();
    db.settings = Object.assign({}, DEFAULT_SETTINGS, db.settings || {});
    ['sessions', 'matches', 'hands'].forEach((k) => { if (!Array.isArray(db[k])) db[k] = []; });
    db.tracker = db.tracker || {};
    return db;
  }
  let timer = null;
  function save(db, now) {
    clearTimeout(timer);
    const run = () => { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) { console.warn('save failed', e); } };
    if (now) run(); else timer = setTimeout(run, 250);
  }

  function csvCell(v) {
    if (v == null) return '';
    const s = Array.isArray(v) ? v.join(' ') : typeof v === 'object' ? JSON.stringify(v) : String(v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function toCSV(rows, cols) {
    return [cols.join(',')].concat(rows.map((r) => cols.map((c) => csvCell(typeof c === 'function' ? c(r) : r[c])).join(','))).join('\n');
  }
  const HAND_COLS = ['id', 'sessionId', 'matchId', 'handNo', 'ts', 'condition', 'subject', 'mode', 'level', 'sb', 'bb', 'heroPos', 'heroCards', 'board',
    'heroStart', 'heroEnd', 'delta', 'deltaBB', 'heroWon', 'winners', 'pot', 'recLabel', 'recCategory', 'heroAction', 'decisions', 'followed', 'rationale', 'shown', 'coachCalls', 'coachCostUSD'];
  const MATCH_COLS = ['id', 'sessionId', 'condition', 'subject', 'startedAt', 'endedAt', 'multiplier', 'mode', 'players', 'hands', 'heroPlace', 'heroWon', 'winner'];

  function handRow(h, db) {
    const s = db.sessions.find((x) => x.id === h.sessionId) || {};
    const first = (h.decisions || [])[0] || {};
    return Object.assign({}, h, {
      condition: s.condition, subject: s.subject,
      deltaBB: h.bb ? +(h.delta / h.bb).toFixed(2) : '',
      winners: (h.winners || []).join(' | '),
      recLabel: first.recLabel, recCategory: first.recCategory, heroAction: first.heroAction, rationale: first.rationale,
      decisions: (h.decisions || []).map((d) => `${d.street}:${d.recCategory}->${d.heroAction || '?'}${d.coach ? '(coach ' + d.coach.category + ')' : ''}`).join(' '),
      shown: h.shown ? Object.entries(h.shown).map(([n, c]) => `${n}: ${c}`).join(' | ') : '',
      coachCalls: (h.decisions || []).filter((d) => d.coach).length,
      coachCostUSD: +((h.decisions || []).reduce((a, d) => a + ((d.coach && d.coach.cost) || 0), 0)).toFixed(4),
    });
  }
  function exportHandsCSV(db, hands) { return toCSV((hands || db.hands).map((h) => handRow(h, db)), HAND_COLS); }
  function exportMatchesCSV(db, matches) {
    return toCSV((matches || db.matches).map((m) => {
      const s = db.sessions.find((x) => x.id === m.sessionId) || {};
      return Object.assign({}, m, { condition: s.condition, subject: s.subject, players: (m.players || []).join(' | '), hands: db.hands.filter((h) => h.matchId === m.id).length });
    }), MATCH_COLS);
  }
  function exportJSON(db) {
    return JSON.stringify({ exportedAt: new Date().toISOString(), app: 'spin-advisor', version: 1, sessions: db.sessions, matches: db.matches, hands: db.hands, tracker: db.tracker }, null, 2);
  }
  /* merge an export (from this or another machine) by id */
  function importJSON(db, text) {
    const data = JSON.parse(text);
    let added = 0;
    for (const k of ['sessions', 'matches', 'hands']) {
      const have = new Set(db[k].map((x) => x.id));
      for (const x of data[k] || []) if (x && x.id && !have.has(x.id)) { db[k].push(x); added++; }
    }
    return added;
  }
  function download(name, text, mime) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: mime || 'text/plain' }));
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  SA.Store = { load, save, uid, exportHandsCSV, exportMatchesCSV, exportJSON, importJSON, download, DEFAULT_SETTINGS, KEY };
})(typeof window !== 'undefined' ? window : globalThis);
