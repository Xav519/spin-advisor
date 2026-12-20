// ============================================================================
// FILE: js/store.js  (saving, exporting and importing data)
//
// WHAT THIS FILE IS FOR
// Everything the app records (sessions, matches, hands, opponent statistics
// and settings) is kept in the browser's own storage ("localStorage") on this
// computer. This file saves and loads it, and turns it into files you can
// download:
//   * JSON: the complete data set, to back up or merge between computers;
//   * CSV: one row per hand or per match, ready for Excel, Python or R.
//
// WHY LOCAL ONLY
// No server and no account means nothing about the players leaves the
// computer, and the app works offline. The trade-off: clearing the browser's
// data deletes it, which is why the app asks you to export after each session.
//
// NOTE: the AI coach's API key is NOT stored here. It lives in its own separate
// entry (see js/coach.js) so it can never end up in an export.
// ============================================================================

/* Local persistence (localStorage) and CSV / JSON export-import. Nothing leaves the browser. */
(function (g) {
  'use strict';
  const SA = (g.SA = g.SA || {});
  // The name of the single storage entry that holds all the data. "v1" is the data format version.
  const KEY = 'spinAdvisor.v1';

  // Settings used the first time the app runs. You can change them in the Setup tab.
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

  // A unique id for each session, match and hand (time + random letters).
  // Unique ids are what make merging exports from several computers safe.
  function uid(p) { return (p || 'id') + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7); }

  function blank() {
    return { version: 1, settings: Object.assign({}, DEFAULT_SETTINGS), sessions: [], matches: [], hands: [], tracker: {}, currentSessionId: null };
  }
  // Reads the saved data. If it's missing or damaged, start fresh instead of
  // crashing. New settings added in later versions get their default values.
  function load() {
    let db;
    try { db = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { db = null; }
    if (!db || db.version !== 1) db = blank();
    db.settings = Object.assign({}, DEFAULT_SETTINGS, db.settings || {});
    ['sessions', 'matches', 'hands'].forEach((k) => { if (!Array.isArray(db[k])) db[k] = []; });
    db.tracker = db.tracker || {};
    return db;
  }
  // Saving waits a quarter of a second and only keeps the last request. When many
  // changes happen quickly (typing a hand), the data is written once instead of
  // many times, which keeps the app smooth. "now" forces an immediate save.
  let timer = null;
  function save(db, now) {
    clearTimeout(timer);
    const run = () => { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) { console.warn('save failed', e); } };
    if (now) run(); else timer = setTimeout(run, 250);
  }

  // Makes one value safe for a CSV file: text containing commas, quotes or line
  // breaks is wrapped in quotes, as spreadsheet programs expect.
  function csvCell(v) {
    if (v == null) return '';
    const s = Array.isArray(v) ? v.join(' ') : typeof v === 'object' ? JSON.stringify(v) : String(v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function toCSV(rows, cols) {
    return [cols.join(',')].concat(rows.map((r) => cols.map((c) => csvCell(typeof c === 'function' ? c(r) : r[c])).join(','))).join('\n');
  }
  // The columns of the hands CSV, in order. One row per hand.
  const HAND_COLS = ['id', 'sessionId', 'matchId', 'handNo', 'ts', 'condition', 'subject', 'mode', 'level', 'sb', 'bb', 'heroPos', 'heroCards', 'board',
    'heroStart', 'heroEnd', 'delta', 'deltaBB', 'heroWon', 'winners', 'pot', 'recLabel', 'recCategory', 'heroAction', 'decisions', 'followed', 'rationale', 'shown', 'coachCalls', 'coachCostUSD'];
  const MATCH_COLS = ['id', 'sessionId', 'condition', 'subject', 'startedAt', 'endedAt', 'multiplier', 'mode', 'players', 'hands', 'heroPlace', 'heroWon', 'winner'];

  // Turns one stored hand into one flat CSV row: adds the session's condition and
  // subject, the result in big blinds, and a compact list of every decision
  // (what the engine said, what the hero did, and the coach's answer if any).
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
  // The full export. Settings (and the API key) are deliberately left out.
  function exportJSON(db) {
    return JSON.stringify({ exportedAt: new Date().toISOString(), app: 'spin-advisor', version: 1, sessions: db.sessions, matches: db.matches, hands: db.hands, tracker: db.tracker }, null, 2);
  }
  /* merge an export (from this or another machine) by id */
  // Merges an export into the current data. Items are matched by id, so
  // importing the same file twice never creates duplicates.
  function importJSON(db, text) {
    const data = JSON.parse(text);
    let added = 0;
    for (const k of ['sessions', 'matches', 'hands']) {
      const have = new Set(db[k].map((x) => x.id));
      for (const x of data[k] || []) if (x && x.id && !have.has(x.id)) { db[k].push(x); added++; }
    }
    return added;
  }
  // Starts a file download in the browser. The file is created in memory, so it
  // works even when the page is opened straight from disk with no server.
  function download(name, text, mime) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: mime || 'text/plain' }));
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  SA.Store = { load, save, uid, exportHandsCSV, exportMatchesCSV, exportJSON, importJSON, download, DEFAULT_SETTINGS, KEY };
})(typeof window !== 'undefined' ? window : globalThis);
