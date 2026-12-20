// ============================================================================
// FILE: js/app.js  (the controller: connects everything on the screen)
//
// WHAT THIS FILE IS FOR
// This is the conductor. It doesn't do poker maths itself; it connects the
// person at the keyboard with the other parts of the program:
//
//   you press a key
//     -> the table rules apply it (table.js)
//     -> the maths engine recommends a play (advisor.js)
//     -> the AI coach is asked for a second opinion, if it's on (coach.js)
//     -> everything on screen is redrawn
//     -> the hand is recorded and saved (store.js)
//
// MAIN PARTS, IN ORDER IN THIS FILE
//   * sessions and settings: who is playing, in which experiment condition;
//   * hand and match lifecycle: opening, recording and closing each hand,
//     and working out "followed the advice" or "deviated";
//   * the AI coach: when to ask, showing the answer, tracking the cost;
//   * drawing the Live screen: advice box, table, guide bar, hand log;
//   * manual table: dealing, actions, undo, raise presets, winner and cards
//     shown at showdown, card entry;
//   * the Results tab: win rate with its confidence interval, comparisons;
//   * Setup, End session, help, keyboard shortcuts, and start-up.
//
// WHY ONE FILE
// The app has no build step, so it runs by simply opening index.html. Keeping
// the screen logic in one plain file keeps that simple; the heavy logic lives
// in the smaller, focused files it calls.
// ============================================================================

/* Spin Advisor UI controller (manual entry): fast input -> hand & match lifecycle -> advisor -> render. */
(function () {
  'use strict';
  const SA = window.SA;
  // Short helpers: $ finds one element on the page, $$ finds all matching elements.
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));
  const esc = SA.Chart.esc;
  // Clear any cached hand rankings so they're rebuilt from the data file just loaded.
  SA.resetCaches();

  // All saved data (sessions, matches, hands, settings, opponent statistics),
  // loaded once at start-up. Every change goes back to it and is saved with save().
  const db = SA.Store.load();
  const S = db.settings;
  const tracker = new SA.Tracker(db.tracker);
  db.tracker = tracker.players;
  const save = (now) => SA.Store.save(db, now);
  const uid = SA.Store.uid;

  // Everything about the hand in progress that does NOT need saving: the current
  // table snapshot, the latest recommendation, what's being typed, the coach's
  // pending question. Kept apart from db so temporary state never pollutes the data.
  const live = {
    st: null, rec: null, recKey: '', lastLabel: '',
    hand: null, match: null, lastLogged: null, logDismissed: false,
    manual: null,
    pending: null,        // rank index waiting for a suit key
    cursor: null,         // {t:'hero'|'board', i} slot being corrected
    winnerPrompt: false,  // "who won the pot?" open
    coach: { key: '', status: 'idle', result: null, norm: null, error: '', started: 0, ctrl: null, timer: null },
  };
  // Coach settings, with defaults for anyone who never opened them. The "v"
  // number lets older saved settings be upgraded once when the app changes.
  S.coach = Object.assign({ model: 'claude-opus-5-5', effort: 'auto', fast: true, skipObvious: true, auto: true, v: 3 }, S.coach || {});
  if (!(S.coach.v >= 2)) Object.assign(S.coach, { effort: 'auto', fast: true, skipObvious: true, v: 2 }); // live-play defaults
  // Upgrade for older data: the coach became its own experiment condition.
  // Sessions where it answered at least one decision are relabelled as coach
  // sessions, so earlier results stay comparable.
  if (S.coach.v < 3) {
    // v3: the coach is its own experiment condition ('coach'). Sessions where it answered at least one decision get that label.
    const coached = new Set(db.hands.filter((h) => (h.decisions || []).some((d) => d.coach)).map((h) => h.sessionId));
    db.sessions.forEach((s) => { if (s.condition === 'assisted' && coached.has(s.id)) s.condition = 'coach'; });
    const cur = db.sessions.find((s) => s.id === db.currentSessionId);
    if (S.coach.enabled && cur && cur.condition === 'assisted' && !db.hands.some((h) => h.sessionId === cur.id)) cur.condition = 'coach';
    delete S.coach.enabled;
    S.coach.v = 3;
  }
  // The three experiment conditions: assisted (engine advice shown), coach
  // (engine and coach shown) and control (advice hidden but still recorded).
  const COND_LABEL = { assisted: 'assisted (engine)', coach: 'assisted + AI coach', control: 'control' };
  const condLabel = (c) => COND_LABEL[c] || c || '';

  /* ---------------- sessions & settings ---------------- */
  // The session being played. One is created automatically if none exists.
  function currentSession() {
    let s = db.sessions.find((x) => x.id === db.currentSessionId);
    if (!s) s = newSession('', 'assisted', '');
    return s;
  }
  function newSession(subject, condition, notes) {
    const s = { id: uid('ses'), createdAt: new Date().toISOString(), subject: subject || '', condition: condition || 'assisted', notes: notes || '' };
    db.sessions.push(s);
    db.currentSessionId = s.id;
    live.match = null;
    save();
    return s;
  }
  // Chips or prize money? In "auto", prize money (ICM) is used once the prize
  // multiplier reaches the threshold set in Setup, because only big prizes pay
  // 2nd and 3rd place.
  function effMode() {
    if (S.mode === 'auto') return (Number(S.multiplier) || 2) >= (Number(S.icmFromMultiplier) || 10) ? 'icm' : 'chip';
    return S.mode;
  }
  // Prize split typed in Setup (e.g. "80,10,10"), turned into fractions that add up to 1.
  function payouts() {
    const p = String(S.payouts).split(/[,/ ]+/).map(Number).filter((x) => x >= 0);
    const tot = p.reduce((a, b) => a + b, 0) || 1;
    return p.map((x) => x / tot);
  }
  // The blind levels typed in Setup ("10/20, 15/30, ..."), as pairs of numbers.
  function levels() {
    return String(S.blindLevels).split(',').map((x) => x.trim().split('/').map(Number)).filter((x) => x.length === 2 && x[0] > 0 && x[1] > 0);
  }
  function names() {
    const n = (Array.isArray(S.names) ? S.names : String(S.names).split(',')).map((x) => String(x).trim()).filter(Boolean);
    while (n.length < 3) n.push('Seat ' + (n.length + 1));
    return n.slice(0, 3);
  }


  /* ---------------- ingest (manual table snapshots) ---------------- */
  // Called after every change to the table: clean the snapshot, record the hand,
  // refresh the recommendation, maybe ask the coach, and redraw the screen.
  // Everything flows through here, so the screen always matches the table.
  function ingest(raw) {
    const st = SA.normalizeState(raw);
    if (!st) return;
    const key = (st.matchId || '') + '#' + st.handId;
    lifecycle(st, key);
    live.st = st;
    updateRec();
    coachTick();
    renderLive();
  }

  /* ---------------- hand & match lifecycle ---------------- */
  const startChips = (st) => st.seats.map((s) => (s.out ? 0 : s.stack + s.committed));

  // A match is one Spin & Go, from equal stacks until one player has all the chips.
  function startMatch(st) {
    if (live.match && !live.match.endedAt) live.match.endedAt = new Date().toISOString();
    const m = {
      id: uid('m'), extId: st.matchId, sessionId: currentSession().id, startedAt: new Date().toISOString(), endedAt: null,
      multiplier: Number(st.multiplier || S.multiplier), mode: effMode(), players: st.seats.map((s) => s.name),
      heroName: st.seats[st.heroSeat] ? st.seats[st.heroSeat].name : 'Hero', heroPlace: null, heroWon: null, winner: null,
      totalChips: startChips(st).reduce((a, b) => a + b, 0),
    };
    db.matches.push(m);
    live.match = m;
    return m;
  }
  // Starts recording a new hand: who sat where, the stacks at the start, the
  // position of the hero. A new match is started first if needed.
  function openHand(st, key) {
    const needNew = !live.match || live.match.endedAt || (st.matchId != null && live.match.extId !== st.matchId) || live.match.sessionId !== currentSession().id;
    if (needNew) startMatch(st);
    const pos = SA.Model.positions(st);
    const sc = startChips(st);
    live.hand = {
      id: uid('h'), key, sessionId: currentSession().id, matchId: live.match.id,
      handNo: db.hands.filter((h) => h.matchId === live.match.id).length + 1,
      ts: new Date().toISOString(), mode: effMode(), level: st.level, sb: st.sb, bb: st.bb,
      buttonSeat: pos.btn, heroSeat: st.heroSeat, heroName: st.seats[st.heroSeat] ? st.seats[st.heroSeat].name : 'Hero',
      heroPos: pos.labels[st.heroSeat], heroCards: '', board: '',
      seatsStart: st.seats.map((s, i) => ({ name: s.name, start: sc[i] })),
      heroStart: sc[st.heroSeat], decisions: [], actions: [], pot: 0, seen: 0, followed: null, final: false,
    };
  }
  function heroCat(a) { return a === 'bet' ? 'raise' : a; }
  // Did the hero do what the engine said? Compared by type of action (fold,
  // check, call, raise, all-in), not exact size. A call that puts the hero all-in
  // counts as matching "all-in" too, since it's the same thing in practice.
  function matches(d, c) {
    if (d.recCategory === c) return true;
    if ((d.recCategory === 'call' && c === 'allin') || (d.recCategory === 'allin' && c === 'call')) return d.toCall >= d.stack;
    return false;
  }
  // A hand counts as "followed" only if EVERY hero decision in it matched the
  // advice. One deviation makes the whole hand "deviated".
  function computeFollowed(h) {
    const ds = h.decisions.filter((d) => d.heroAction);
    if (!ds.length) return null;
    return ds.every((d) => d.followed);
  }
  // Keeps the record of the current hand up to date: cards, board, pot, actions,
  // and links each hero action to the recommendation that was on screen just
  // before it. That link is what makes "followed vs deviated" automatic.
  function lifecycle(st, key) {
    if (!live.hand || live.hand.key !== key) {
      if (live.hand && !live.hand.final) finalizeHand(live.hand, startChips(st), null);
      openHand(st, key);
    }
    const h = live.hand;
    if (st.matchResult && live.match && !live.match.resultFromGame) applyMatchResult(st);
    if (h.final) return;
    if (st.heroCards.length === 2) h.heroCards = st.heroCards.map(SA.cardStr).join(' ');
    if (st.board.length >= h.board.split(' ').filter(Boolean).length) h.board = st.board.map(SA.cardStr).join(' ');
    h.pot = Math.max(h.pot, st.pot);
    h.actions = st.actions;
    for (let i = h.seen; i < st.actions.length; i++) {
      const a = st.actions[i];
      if (a.seat !== st.heroSeat || a.action === 'post') continue;
      const d = [...h.decisions].reverse().find((x) => x.nActions <= i && !x.heroAction);
      if (d) { d.heroAction = heroCat(a.action); d.followed = matches(d, d.heroAction); }
    }
    h.seen = st.actions.length;
    if (st.handOver) finalizeHand(h, st.seats.map((s) => (s.out ? 0 : s.stack)), st.result);
  }
  // Closes a finished hand: final stacks, winners, whether the advice was
  // followed, and updates the opponent statistics. Then checks whether the match
  // is over and sets the hero's finishing place.
  function finalizeHand(h, finalChips, result) {
    h.final = true;
    h.stacksEnd = {};
    h.seatsStart.forEach((s, i) => (h.stacksEnd[s.name] = finalChips[i] || 0));
    h.heroEnd = finalChips[h.heroSeat] || 0;
    h.delta = h.heroEnd - h.heroStart;
    if (result && Array.isArray(result.winners)) h.winners = result.winners.map((i) => (h.seatsStart[i] || {}).name).filter(Boolean);
    else h.winners = h.seatsStart.filter((s, i) => (finalChips[i] || 0) > s.start).map((s) => s.name);
    h.heroWon = h.winners.includes(h.heroName);
    h.followed = computeFollowed(h);
    tracker.processHand({ seats: h.seatsStart, buttonSeat: h.buttonSeat, sb: h.sb, bb: h.bb, actions: h.actions });
    delete h.seen;
    // Once the hero has busted, the remaining hands still teach us about the
    // opponents, but they aren't hero decisions, so they aren't added to the results.
    const spectator = h.heroStart <= 0; // hero already busted: learn opponent stats, but don't log the hand
    if (!spectator) {
      db.hands.push(h);
      live.lastLogged = h;
      live.logDismissed = false;
    }
    // match progress from stacks
    const m = db.matches.find((x) => x.id === h.matchId);
    if (m && !m.endedAt) {
      const alive = h.seatsStart.filter((s, i) => (finalChips[i] || 0) > 0);
      if (h.heroEnd <= 0 && m.heroPlace == null) { m.heroPlace = alive.length + 1; m.heroWon = false; }
      if (alive.length === 1) {
        m.endedAt = new Date().toISOString();
        m.winner = alive[0].name;
        if (m.winner === h.heroName) { m.heroPlace = 1; m.heroWon = true; }
        else if (m.heroPlace == null) { m.heroPlace = 2; m.heroWon = false; }
      }
    }
    save();
    renderLogBar();
    if (!$('#tab-results').hidden) renderResults();
  }
  // Uses an explicit match result when one is given, instead of working it out from the stacks.
  function applyMatchResult(st) {
    const m = live.match, r = st.matchResult;
    const nm = (i) => (typeof i === 'number' ? (st.seats[i] || {}).name : i);
    if (Array.isArray(r.finishOrder) && r.finishOrder.length) {
      const order = r.finishOrder.map(nm);
      m.winner = order[0];
      const p = order.indexOf(m.heroName);
      if (p >= 0) m.heroPlace = p + 1;
    } else if (r.winner != null) m.winner = nm(r.winner);
    m.heroWon = m.winner === m.heroName;
    if (m.heroWon) m.heroPlace = 1;
    m.endedAt = m.endedAt || new Date().toISOString();
    m.resultFromGame = true;
    save();
  }

  /* ---------------- advisor ---------------- */
  // Asks the maths engine for a recommendation, but only when something relevant
  // changed. The "key" summarises the spot; if it's the same as last time, the
  // previous answer is reused, so the engine never runs twice for the same spot.
  // The recommendation is also stored as a "decision" of the hand, even in
  // control sessions, so assisted and unassisted play can be compared.
  function updateRec(force) {
    const st = live.st;
    if (!st) return;
    const key = JSON.stringify([st.street, st.board, st.heroCards, st.toAct, st.handOver, st.actions.length,
      st.seats.map((s) => [s.stack, s.bet, s.folded, s.allIn, s.out]), effMode(), S.payouts, S.pushFoldBB, S.iterations]);
    if (!force && key === live.recKey) return;
    live.recKey = key;
    const ctx = { mode: effMode(), payouts: payouts(), tracker, pushFoldBB: Number(S.pushFoldBB) || 13, iterations: Number(S.iterations) || 1500 };
    let rec;
    try { rec = SA.Advisor.recommend(st, ctx); } catch (e) {
      console.error(e);
      rec = { action: 'NONE', label: 'STATE ERROR', tone: 'idle', rationale: String(e.message || e), details: [] };
    }
    live.rec = rec;
    const h = live.hand;
    if (rec.category && h && !h.final) {
      const nA = st.actions.length;
      const hero = st.seats[st.heroSeat];
      const maxBet = Math.max(...st.seats.map((s) => s.bet));
      const entry = {
        street: st.street, nActions: nA, recAction: rec.action, recLabel: rec.label, recCategory: rec.category,
        rationale: rec.rationale, ev: rec.ev == null ? null : rec.ev, toCall: Math.min(maxBet - hero.bet, hero.stack), stack: hero.stack,
        heroAction: null, followed: null, shown: currentSession().condition !== 'control',
      };
      const d = h.decisions.find((x) => x.nActions === nA && x.street === st.street);
      if (d && !d.heroAction) Object.assign(d, entry);
      else if (!d) h.decisions.push(entry);
    }
  }

  /* ---------------- render: live ---------------- */
  // Draws one playing card with its colour and suit symbol.
  function cardHTML(c, cls) {
    if (c == null || c < 0) return `<span class="pc empty ${cls || ''}">?</span>`;
    const s = SA.SUITS[c & 3];
    const col = s === 'h' ? 'r' : s === 'd' ? 'd' : s === 'c' ? 'c' : '';
    return `<span class="pc ${col} ${cls || ''}">${SA.RANKS[c >> 2].replace('T', '10')}${SA.SUIT_SYM[s]}</span>`;
  }
  /* ---------------- AI coach (Claude second opinion) ---------------- */
  // The coach only runs in "assisted + AI coach" sessions. Making it a property
  // of the session (not a loose switch) keeps the experiment's conditions clean.
  const coachOn = () => currentSession().condition === 'coach';
  /* add one answered (or billed-but-failed) question to the session's running cost */
  // Adds one question's estimated cost and token counts to the session's running total.
  function addCoachCost(cost, usage) {
    const s = currentSession();
    const c = s.coachCost || (s.coachCost = { n: 0, usd: 0, input: 0, output: 0 });
    c.n++; c.usd += cost || 0;
    if (usage) { c.input += (usage.input || 0) + (usage.cacheWrite || 0) + (usage.cacheRead || 0); c.output += usage.output || 0; }
  }
  const usd = (x) => (x >= 1 ? '$' + x.toFixed(2) : x >= 0.1 ? '$' + x.toFixed(2) : '$' + x.toFixed(3));
  // Identifies the exact moment in the hand (hand, street, number of actions).
  // If it changes while the coach is thinking, its answer is about a spot that
  // has passed and is thrown away.
  function coachSpotKey() {
    const st = live.st, h = live.hand;
    return st && h ? [h.id, st.street, st.board.length, st.actions.length].join('|') : '';
  }
  // True when it's the hero's turn and the engine has a recommendation: the only time the coach is asked.
  function heroDecisionNow() {
    const t = live.manual && live.manual.table;
    return !!(t && !t.handOver && t.toAct === 0 && live.rec && live.rec.category && live.hand && !live.hand.final);
  }
  // Rates the spot (obvious, simple, hard) and picks how hard the coach should think.
  function coachPlan() {
    const st = live.st, t = live.manual.table, rec = live.rec;
    const heroPct = st.heroCards.length === 2 ? SA.classPercentile(SA.classId(st.heroCards[0], st.heroCards[1])) : 1;
    const plan = SA.Coach.spotPlan({ street: st.street, rec, mode: effMode(), bb: st.bb, toCall: t.legal().toCall, heroPct });
    if (S.coach.effort !== 'auto') plan.effort = S.coach.effort;
    return plan;
  }
  /* called after every state change: ask automatically, or drop advice for a spot that has passed */
  // Called after every change. If the hero acted before the coach answered, the
  // pending question is cancelled (no point paying for stale advice). If it's a
  // new hero decision, the question is sent after a tiny delay (0.12 s), and
  // obvious spots are skipped to save time and money.
  function coachTick() {
    const c = live.coach;
    if (!coachOn()) { if (c.status !== 'idle') coachReset(); return; }
    const key = coachSpotKey();
    if (!heroDecisionNow()) {
      if (c.key && c.key !== key) {
        if (c.status === 'loading' && c.ctrl) c.ctrl.abort(); // hero acted first: cancel the pending question
        Object.assign(c, { key: '', status: 'idle', result: null, norm: null, error: '', ctrl: null });
      }
      return;
    }
    if (key === c.key) return;
    const plan = coachPlan();
    if (S.coach.auto && !(S.coach.skipObvious && plan.tier === 'obvious')) { clearTimeout(c.timer); c.timer = setTimeout(() => { if (coachSpotKey() === key && heroDecisionNow()) askCoach(); }, 120); }
    else { if (c.ctrl) c.ctrl.abort(); Object.assign(c, { key, status: S.coach.auto ? 'skipped' : 'ready', plan, result: null, norm: null, error: '', ctrl: null }); }
  }
  // Cancels any pending question and clears the coach panel.
  function coachReset() {
    const c = live.coach;
    if (c.ctrl) c.ctrl.abort();
    clearTimeout(c.timer); clearInterval(c.tick);
    Object.assign(c, { key: '', status: 'idle', result: null, norm: null, error: '', ctrl: null });
  }
  // Sends one question to the coach and shows the answer. Steps: check the
  // session and the key, build the anonymised question, send it, force the
  // answer onto a legal move, compare it with the engine, store it with the
  // recorded decision, and count its cost. While waiting, the panel shows a timer.
  async function askCoach() {
    const c = live.coach;
    if (!coachOn()) { toast(currentSession().condition === 'control' ? 'The AI coach is off in control sessions' : 'The coach runs in "assisted + AI coach" sessions — click AI coach in the header'); return; }
    if (!heroDecisionNow()) { toast('The coach answers on the hero\'s turn'); return; }
    if (!SA.Coach.getKey()) { c.status = 'error'; c.error = 'Add your Anthropic API key in Setup → AI coach.'; c.key = coachSpotKey(); renderCoach(); return; }
    if (c.ctrl) c.ctrl.abort();
    const key = coachSpotKey();
    const st = live.st, rec = live.rec, t = live.manual.table, h = live.hand;
    const nA = st.actions.length, street = st.street;
    const legal = t.legal();
    const ctrl = new AbortController();
    const plan = coachPlan();
    Object.assign(c, { key, status: 'loading', plan, result: null, norm: null, error: '', started: performance.now(), ctrl });
    clearInterval(c.tick);
    c.tick = setInterval(() => { if (c.status === 'loading') renderCoach(); else clearInterval(c.tick); }, 1000);
    renderCoach();
    let payload;
    try {
      payload = SA.Coach.buildPayload({ st, table: t, rec, mode: effMode(), payouts: payouts(), multiplier: Number(S.multiplier), hands: db.hands, tracker, handNo: h.handNo });
    } catch (e) { console.error(e); c.status = 'error'; c.error = 'Could not build the request: ' + e.message; renderCoach(); return; }
    try {
      const res = await SA.Coach.ask(payload, S.coach, ctrl.signal, { effort: plan.effort });
      addCoachCost(res.cost, res.usage);
      const norm = SA.Coach.normalize(res.advice, legal);
      const agrees = norm.category === rec.category || ((norm.category === 'call' || norm.category === 'allin') && (rec.category === 'call' || rec.category === 'allin') && legal.toCall >= st.seats[st.heroSeat].stack);
      norm.agrees = agrees;
      // keep the coach's answer with the logged decision (for the Results comparison)
      const d = h.decisions.find((x) => x.nActions === nA && x.street === street);
      if (d) {
        d.coach = { category: norm.category, label: norm.label, raiseTo: norm.raiseTo || null, agrees, confidence: res.advice.confidence, summary: res.advice.summary, model: res.model, ms: res.ms, effort: res.effort, speed: res.speed, spot: plan.tier, cost: res.cost, usage: res.usage };
      }
      save();
      if (c.key !== key) return; // the hand moved on while we waited
      Object.assign(c, { status: 'done', result: res, norm, ctrl: null });
    } catch (e) {
      // A refused or cut-off answer is still billed, so its cost still goes on the meter.
      if (e && e.cost != null) { addCoachCost(e.cost, e.usage); save(); } // refused / cut off: still billed
      if (ctrl.signal.aborted) return;
      console.warn('coach', e);
      if (c.key !== key) return;
      Object.assign(c, { status: 'error', error: String(e.message || e), ctrl: null });
    }
    renderCoach(); renderGuide(); renderInput();
  }
  // Plays the coach's suggestion (Shift+Enter), only if it's about the current spot.
  function followCoach() {
    const c = live.coach, t = live.manual && live.manual.table;
    if (!coachOn() || c.status !== 'done' || c.key !== coachSpotKey() || !t || t.toAct !== 0) { toast('No coach advice for this spot yet (press I to ask)'); return; }
    const n = c.norm;
    if (n.category === 'raise') act('raise', n.raiseTo); else act(n.category);
  }
  function renderCoachBtn() {
    const b = $('#coachBtn');
    const c = currentSession().condition;
    b.classList.toggle('on', c === 'coach');
    b.innerHTML = `AI coach <b>${c === 'coach' ? 'On' : c === 'control' ? 'Off (control)' : 'Off'}</b>`;
    b.title = c === 'coach' ? 'This session is "assisted + AI coach". Click to start an engine-only assisted session.' : 'Click to start an "assisted + AI coach" session (the coach is its own experiment condition).';
  }
  // Draws the purple coach panel in its current state: waiting, thinking,
  // error, skipped (obvious spot) or answered. All text from the answer is
  // escaped (esc) so it's shown as plain text and can't change the page.
  function renderCoach() {
    renderCoachBtn();
    const card = $('#coachCard'), c = live.coach;
    if (!coachOn()) { card.classList.add('hidden'); return; }
    card.classList.remove('hidden');
    const fastOn = S.coach.fast && SA.Coach.FAST_MODELS.includes(S.coach.model);
    const mode = (p) => p ? ` · ${p.effort} effort${fastOn ? ' · fast' : ''}` : '';
    const cc = currentSession().coachCost;
    const meter = cc && cc.n ? `<span class="co-cost" title="Estimated from list prices: ${cc.n} questions, ${Math.round(cc.input / 1000)}k input + ${Math.round(cc.output / 1000)}k output tokens this session. The Console's Cost page is the real bill.">≈ ${usd(cc.usd)} · ${cc.n} q</span>` : '';
    const head = (right, p) => `<div class="card-h"><span title="${p ? esc('Spot: ' + p.tier + ' (' + p.why + ')') : ''}">AI coach · ${esc(SA.Coach.modelLabel(S.coach.model))}${mode(p)}</span><span>${meter} ${right || ''}</span></div>`;
    const fresh = c.key && c.key === coachSpotKey();
    if (c.status === 'loading' && fresh) {
      const sec = Math.round((performance.now() - c.started) / 1000);
      card.className = 'card coach loading';
      card.innerHTML = head(`<span class="muted">${sec}s</span>`, c.plan) + `<div class="co-wait"><span class="spin" aria-hidden="true"></span>${c.plan && c.plan.tier === 'hard' ? 'Hard spot (' + esc(c.plan.why) + ') — thinking a little longer…' : 'Quick read of the opponents and the engine\'s numbers…'} You can act without waiting.</div>`;
      return;
    }
    if (c.status === 'error' && fresh) {
      card.className = 'card coach err';
      card.innerHTML = head('<button data-co="ask">Retry <kbd>I</kbd></button>') + `<div class="co-err">${esc(c.error)}</div>`;
      return;
    }
    if (c.status === 'done' && fresh) {
      const a = c.result.advice, n = c.norm;
      const engine = live.rec ? live.rec.label : '';
      const tone = { fold: 'fold', check: 'check', call: 'call', raise: 'raise', allin: 'push' }[n.category];
      card.className = 'card coach done';
      card.innerHTML = head(`<span class="muted">${(c.result.ms / 1000).toFixed(1)}s${c.result.speed === 'fast' ? ' ⚡' : ''}</span> <button data-co="ask" title="Ask again (I)">↻</button>`, c.plan)
        + `<div class="co-top"><span class="co-act t ${tone}">${esc(n.label)}</span>`
        + `<span class="co-agree ${n.agrees ? 'yes' : 'no'}">${!n.agrees ? '⚠ differs from the engine (' + esc(engine) + ')' : n.category === 'raise' && live.rec.amount && n.raiseTo && n.raiseTo !== live.rec.amount ? '✓ same action as the engine, different size (engine ' + live.rec.amount + ')' : '✓ agrees with the engine'}</span>`
        + `<span class="co-conf">${esc(a.confidence)} confidence</span></div>`
        + `<div class="co-sum">${esc(a.summary)}</div>`
        + `<div class="co-why">${esc(a.explanation)}</div>`
        + (a.reads && a.reads.length ? `<ul class="co-reads">${a.reads.map((r) => `<li><b>${esc(r.player)}</b> ${esc(r.read)}</li>`).join('')}</ul>` : '')
        + `<div class="row" style="margin-top:8px;gap:6px"><button data-co="follow" class="follow">Follow coach: ${esc(n.label)} <kbd>⇧</kbd><kbd>↵</kbd></button></div>`;
      return;
    }
    card.className = 'card coach idle';
    if (c.status === 'skipped' && fresh) {
      card.innerHTML = head('<button data-co="ask">Ask anyway <kbd>I</kbd></button>') + `<div class="co-wait">Obvious spot (${esc(c.plan.why)}) — not asked, to keep you fast. Press <kbd>I</kbd> to ask anyway.</div>`;
      return;
    }
    const waiting = heroDecisionNow()
      ? (S.coach.auto ? 'Asking…' : 'Press <kbd>I</kbd> (or the button) for a second opinion on this spot.')
      : 'Waiting for the hero\'s turn. The coach answers on each hero decision' + (S.coach.auto ? ' automatically.' : ' when you press <kbd>I</kbd>.');
    card.innerHTML = head(heroDecisionNow() && !S.coach.auto ? '<button data-co="ask">Ask <kbd>I</kbd></button>' : '') + `<div class="co-wait">${waiting}</div>`;
  }
  /* The coach is an experiment condition. Switching it on/off relabels an empty session,
   * or starts a new session when the current one already has hands, so no session mixes conditions. */
  // Switching the coach on or off changes the session's condition. If the
  // session already has hands, a new session is started instead, so no session
  // ever mixes two conditions (that would spoil the comparison).
  function setCoachEnabled(on) {
    const s = currentSession();
    const want = on ? 'coach' : s.condition === 'coach' ? 'assisted' : s.condition;
    if (want !== s.condition) {
      if (db.hands.some((h) => h.sessionId === s.id)) { newSession(s.subject, want, ''); toast(`New "${condLabel(want)}" session started — earlier hands stay in the previous session`); }
      else { s.condition = want; save(); toast(`This session is now "${condLabel(want)}"`); }
    }
    if (want === 'coach' && !SA.Coach.getKey()) toast('Add your Anthropic API key in Setup → AI coach');
    if (want === 'coach') { SA.Coach.preconnect(); SA.Coach.loadSDK().catch((e) => toast(e.message)); }
    else coachReset();
    renderSetup(); renderLive(); coachTick(); renderCoach(); renderGuide();
  }
  // Fills the coach settings in Setup. The saved key is never displayed in full:
  // only its first and last characters, so it can't be read over your shoulder.
  function renderSetupCoach() {
    $('#coachOn').checked = coachOn();
    $('#coachAuto').checked = !!S.coach.auto;
    $('#coachModel').innerHTML = SA.Coach.MODELS.map((m) => `<option value="${m.id}" ${m.id === S.coach.model ? 'selected' : ''}>${esc(m.label)}</option>`).join('');
    $('#coachEffort').value = S.coach.effort;
    $('#coachFast').checked = !!S.coach.fast;
    $('#coachFast').disabled = !SA.Coach.FAST_MODELS.includes(S.coach.model);
    $('#coachSkip').checked = !!S.coach.skipObvious;
    const k = SA.Coach.getKey();
    $('#coachKeyMode').value = SA.Coach.getKeyMode();
    $('#coachKeyIn').placeholder = k ? 'saved: ' + k.slice(0, 10) + '…' + k.slice(-4) : 'sk-ant-…';
    $('#coachState').textContent = currentSession().condition === 'control' ? 'off in control sessions' : !coachOn() ? 'off (engine-only session)' : k ? 'on' : 'on — no key yet';
  }
  // Checks a key by asking the API for the chosen model's details. That request
  // is free and proves both that the key works and that it can use the model.
  async function testCoachKey() {
    const typed = $('#coachKeyIn').value.trim();
    if (typed) { SA.Coach.setKey(typed); $('#coachKeyIn').value = ''; renderSetupCoach(); }
    const key = SA.Coach.getKey();
    if (!key) { toast('Paste a key first'); return; }
    $('#coachState').textContent = 'testing…';
    try {
      const { Anthropic } = await SA.Coach.loadSDK();
      const client = new Anthropic({ apiKey: key, dangerouslyAllowBrowser: true, maxRetries: 0, timeout: 20000 });
      const m = await client.models.retrieve(S.coach.model);
      $('#coachState').textContent = 'key works · ' + (m.display_name || m.id);
      toast('Key works: ' + (m.display_name || m.id) + ' is available');
    } catch (e) {
      const msg = e && e.status === 401 ? 'key rejected (401)' : e && e.status === 404 ? 'model not available for this key' : 'test failed: ' + (e.message || e);
      $('#coachState').textContent = msg; toast(msg);
    }
  }

  // The big coloured advice box. In a control session the advice is replaced by
  // "CONTROL SESSION": the recommendation still exists and is recorded, it's just
  // hidden from the player.
  function renderBanner() {
    const b = $('#banner'), r = live.rec;
    const control = currentSession().condition === 'control';
    let tone = r ? r.tone : 'idle', label = r ? r.label : 'NO HAND', why = r ? r.rationale : 'Press N to deal, then type the hole cards.';
    if (control && r && r.category) { tone = 'control'; label = 'CONTROL SESSION'; why = 'Advice hidden for this test condition — the AI decision is still logged.'; }
    b.className = 'banner ' + tone;
    b.querySelector('.b-label').textContent = label;
    b.querySelector('.b-why').textContent = why;
    const meta = [];
    if (r && r.category && !control) {
      meta.push(effMode() === 'icm' ? 'ICM ' + payouts().map((p) => Math.round(p * 100)).join('/') : 'Chip EV');
      if (r.effBB) meta.push(r.effBB.toFixed(1) + ' BB eff');
      if (r.ms != null) meta.push(r.ms + ' ms');
    }
    b.querySelector('.b-meta').innerHTML = meta.map((m) => `<span>${esc(m)}</span>`).join('');
    if (label !== live.lastLabel && r && r.category && !control) { b.classList.remove('flash'); void b.offsetWidth; b.classList.add('flash'); }
    live.lastLabel = label;
    const dl = $('#recDetails');
    const details = control ? [] : (r && r.details) || [];
    $('#whyBox').hidden = !details.length;
    dl.innerHTML = details.map((d) => `<dt>${esc(d.k)}</dt><dd>${esc(d.v)}</dd>`).join('');
  }
  // The status line above the table: pot, blinds, street, effective stack.
  function renderStatus() {
    const st = live.st;
    $('#handTag').textContent = live.hand ? `match ${matchNo(live.hand.matchId)} · hand ${live.hand.handNo}` : '';
    if (!st) { ['#potView', '#blindsView', '#streetView', '#effView'].forEach((s) => ($(s).textContent = '–')); return; }
    const t = live.manual && live.manual.table;
    const bb = st.bb || 1;
    $('#potView').textContent = `${st.pot} (${(st.pot / bb).toFixed(1)} BB)`;
    $('#blindsView').textContent = `${st.sb}/${st.bb}${st.level ? ' · level ' + st.level : ''}`;
    $('#streetView').textContent = t && t.needsShowdown ? 'showdown' : st.handOver ? 'hand over' : st.street;
    $('#effView').textContent = live.rec && live.rec.effBB ? live.rec.effBB.toFixed(1) + ' BB' : '–';
  }
  // One card slot on the table (your two cards or a board card). The next slot to fill is highlighted.
  function slotHTML(arr, i, tgt, enabled) {
    const m = manualState();
    const c = arr[i];
    const isCur = live.cursor && live.cursor.t === tgt && live.cursor.i === i;
    const next = !live.cursor && enabled && c == null && (tgt === 'hero' ? m.heroCards.length === i : m.heroCards.length === 2 && m.board.length === i);
    return `<button class="slot ${c == null ? 'empty' : ''} ${isCur || next ? 'cur' : ''} ${enabled ? '' : 'off'}" data-slot="${tgt}:${i}" ${enabled ? '' : 'disabled'} title="${c == null ? (enabled ? 'next card goes here' : '') : 'click to replace'}">${c == null ? '' : cardHTML(c)}</button>`;
  }
  // A player's last action in a few words, shown under their name.
  function shortAct(a, st) {
    if (!a) return '';
    if (a.action === 'raise') return 'raised to ' + a.to;
    if (a.action === 'call') return a.street === 'preflop' && a.to === st.bb ? 'limped' : 'called ' + a.amount;
    if (a.action === 'allin') return 'all-in ' + a.to;
    return a.action === 'fold' ? 'folded' : a.action === 'check' ? 'checked' : a.action;
  }
  /* visual table: hero bottom, villains on top, board and pot in the middle */
  // The table picture: hero at the bottom, opponents on top, board and pot in the
  // middle. The player whose turn it is gets the yellow outline.
  function renderTable() {
    const st = live.st, m = manualState(), t = m.table;
    const nm = names();
    const pos = st ? SA.Model.positions(st) : null;
    const lastAct = {};
    if (st) st.actions.forEach((a) => { if (a.action !== 'post' && a.street === st.street) lastAct[a.seat] = a; });
    const bb = st ? st.bb || 1 : 1;
    ['#seatHero', '#seatV1', '#seatV2'].forEach((sel, i) => {
      const el = $(sel);
      const s = st ? st.seats[i] : { name: nm[i], stack: m.stacks[i], bet: 0, folded: false, out: m.stacks[i] <= 0, allIn: false };
      const hero = i === 0;
      const toAct = !!(st && st.toAct === i && !st.handOver);
      const act = !st ? '' : s.out ? 'busted' : s.folded ? 'folded' : s.allIn ? 'ALL-IN' : shortAct(lastAct[i], st);
      const label = pos ? pos.labels[i] : '';
      let stats = '';
      if (!hero) {
        const ts = tracker.stats(s.name);
        stats = ts.hands ? `VPIP ${Math.round(ts.vpipPct * 100)}% · PFR ${Math.round(ts.pfrPct * 100)}% · folds to shove ${ts.ftsPct == null ? '–' : Math.round(ts.ftsPct * 100) + '%'} · ${ts.hands} hands` : 'no history yet';
      }
      const inHand = st && !s.folded && !s.out;
      el.className = `tseat ${hero ? 'hero' : ''} ${toAct ? 'toact' : ''} ${s.folded || s.out ? 'folded' : ''}`;
      el.innerHTML = `<div class="t-top">${pos && pos.btn === i ? '<span class="dealer" title="Dealer button">D</span>' : ''}<span class="nm">${esc(s.name)}</span>${label && label !== 'OUT' ? `<span class="badge">${esc(label)}</span>` : ''}${toAct ? '<span class="turn">TO ACT</span>' : ''}</div>
        <div class="stk">${s.stack}<small> chips · ${((s.stack + (s.bet || 0)) / bb).toFixed(1)} BB</small></div>
        <div class="t-mid">${s.bet ? `<span class="betchip" title="chips bet this street">${s.bet}</span>` : ''}<span class="lastact">${esc(act)}</span></div>
        ${hero ? `<div class="hero-slots">${[0, 1].map((k) => slotHTML(m.heroCards, k, 'hero', !!t)).join('')}</div>`
          : `<div class="backs">${inHand ? '<span class="back"></span><span class="back"></span>' : ''}</div><div class="tstats">${esc(stats)}</div>`}`;
    });
    const need = boardNeed(t);
    $('#boardSlots').innerHTML = [0, 1, 2, 3, 4].map((k) => slotHTML(m.board, k, 'board', !!t && k < need)).join('');
    $('#potLine').innerHTML = st ? `Pot <b>${st.pot}</b> · ${(st.pot / bb).toFixed(1)} BB · ${t && t.needsShowdown ? 'showdown' : st.handOver ? 'hand over' : st.street}` : 'Press <kbd>N</kbd> to deal';
  }

  /* step-by-step log of the current hand, with the AI check on hero decisions */
  // "This hand, step by step": every action in plain words, grouped by street,
  // with a check or a cross on each hero action showing whether it followed the
  // advice. Useful for spotting a missed or mistyped action.
  function renderHandLog() {
    const st = live.st, host = $('#handLog');
    if (!st) { host.innerHTML = '<div class="empty">No hand yet — press N to deal.</div>'; return; }
    const pos = SA.Model.positions(st);
    const control = currentSession().condition === 'control';
    const decs = live.hand ? live.hand.decisions.filter((d) => d.heroAction) : [];
    const boardFor = { flop: st.board.slice(0, 3), turn: st.board.slice(3, 4), river: st.board.slice(4, 5) };
    const head = (street) => `<div class="st-h">${street}${boardFor[street] && boardFor[street].length ? ' <span class="mini">' + boardFor[street].map((c) => cardHTML(c)).join('') + '</span>' : ''}</div>`;
    let html = '', cur = null, aggr = 0, hi = 0;
    st.actions.forEach((a) => {
      if (a.street !== cur) { cur = a.street; aggr = 0; html += head(cur); }
      let txt;
      if (a.action === 'post') txt = `posts ${a.amount}`;
      else if (a.action === 'fold') txt = 'folds';
      else if (a.action === 'check') txt = 'checks';
      else if (a.action === 'call') txt = a.street === 'preflop' && a.to === st.bb && aggr === 0 ? `limps (${a.amount})` : `calls ${a.amount}`;
      else if (a.action === 'raise') txt = aggr === 0 && a.street !== 'preflop' ? `bets ${a.to}` : `raises to ${a.to}`;
      else if (a.action === 'allin') txt = `goes all-in (${a.to})`;
      else txt = a.action;
      if (a.action === 'raise' || a.action === 'allin') aggr++;
      let ai = '';
      if (a.seat === st.heroSeat && a.action !== 'post' && !control) {
        const d = decs[hi++];
        if (d) ai = d.followed ? '<span class="ai ok">✓ followed AI</span>' : `<span class="ai bad">✗ AI said ${esc(d.recLabel)}</span>`;
      }
      html += `<div class="ev ${a.seat === st.heroSeat ? 'hero' : ''}"><b>${esc(st.seats[a.seat].name)}</b> <small>${esc(pos.labels[a.seat])}</small> ${txt} ${ai}</div>`;
    });
    const order = ['preflop', 'flop', 'turn', 'river'];
    for (let k = order.indexOf(cur) + 1; k <= order.indexOf(st.street) && k > 0; k++) html += head(order[k]);
    const t = live.manual && live.manual.table;
    if (t && t.handOver && !t.needsShowdown && t.winners) {
      const w = t.winners.map((j) => st.seats[j].name);
      html += `<div class="st-h">result</div><div class="ev win">${esc(w.join(' & '))} win${w.length > 1 ? '' : 's'} the pot</div>`;
    }
    host.innerHTML = html;
    host.scrollTop = host.scrollHeight;
  }

  /* the "do this now" guide */
  // The stages shown in the guide bar.
  const STEPS = ['Deal', 'Hole cards', 'Preflop', 'Flop', 'Turn', 'River', 'Result'];
  // Works out the one sentence for the guide bar: exactly what to do now and
  // which keys to press. Typing fast under time pressure is the hardest part of
  // using the app, so the next step is always spelled out.
  function guideState() {
    const m = manualState(), t = m.table;
    const K = (x) => `<kbd>${x}</kbd>`;
    const control = currentSession().condition === 'control';
    const actKeys = (L) => `${K('F')} fold · ${K('C')} ${!L || L.toCall === 0 ? 'check' : (t.street === 'preflop' && t.currentBet === t.bb ? 'limp/call ' : 'call ') + L.toCall} · ${K('R')} raise · ${K('P')} all-in`;
    if (!t) return { step: 0, now: `Press ${K('N')} to deal the first hand`, sub: 'Blinds, button and stacks are set for you. Adjust them under Table setup if your game differs.' };
    if (t.handOver && !t.needsShowdown) {
      const w = (t.winners || []).map((j) => t.seats[j].name).join(' & ');
      const over = m.stacks.filter((x) => x > 0).length < 2;
      return { step: 6, now: over ? `Match over — ${esc(w)} won. Press ${K('N')} to start a new match` : `${esc(w)} won the pot — press ${K('N')} for the next hand`, sub: 'The hand is logged. Correct "Followed / Deviated" or the winner in the box on the left if needed.' };
    }
    if (t.needsShowdown || live.winnerPrompt) {
      const alive = t.seats.map((_, j) => j).filter((j) => t.inHand(j));
      return { step: 6, now: `Who won the pot? ${alive.map((j) => `${K(j + 1)} ${esc(t.seats[j].name)}`).join(' · ')} · ${K('S')} split`, sub: 'Optional: type the cards an opponent showed (e.g. AhKd) so the coach learns what their bets mean. With every hand and the full board known, Enter settles by the cards. Esc cancels.' };
    }
    const step = { preflop: 2, flop: 3, turn: 4, river: 5 }[t.street] || 2;
    const L = t.legal();
    const s = t.seats[t.toAct];
    if (m.heroCards.length < 2) return { step: 1, now: `Enter your hole cards — type rank then suit (${K('A')}${K('H')} = A♥) or click them`, sub: t.toAct !== 0 && s ? `You can log ${esc(s.name)}'s action first if it happens before you have your cards.` : '' };
    const miss = boardNeed(t) - m.board.length;
    if (miss > 0) return { step, now: `Enter the ${t.street}: ${miss} more card${miss > 1 ? 's' : ''}`, sub: 'Type rank + suit, or click them in the card grid.' };
    if (t.toAct === 0) {
      if (control) return { step, now: `Your turn — ${actKeys(L)}`, sub: 'Control session: the advice is hidden but still logged.' };
      const r = live.rec;
      const c = live.coach;
      const coachTxt = !coachOn() ? '' : c.status === 'loading' && c.key === coachSpotKey() ? ' · AI coach thinking…'
        : c.status === 'done' && c.key === coachSpotKey() ? (c.norm.agrees && !(c.norm.category === 'raise' && r.amount && c.norm.raiseTo !== r.amount) ? ' · AI coach agrees ✓' : c.norm.agrees ? ` · AI coach: same play, ${esc(c.norm.label.toLowerCase())} ${K('⇧')}${K('↵')}` : ` · AI coach suggests <span class="g-rec ${{ fold: 'fold', check: 'check', call: 'call', raise: 'raise', allin: 'push' }[c.norm.category]}">${esc(c.norm.label)}</span> ${K('⇧')}${K('↵')}`) : '';
      if (r && r.category) return { step, now: `Your turn — best play: <span class="g-rec ${r.tone}">${esc(r.label)}</span> · press ${K('↵')} to play it${coachTxt}`, sub: `Or play it yourself: ${actKeys(L)}` };
      return { step, now: `Your turn — ${actKeys(L)}`, sub: r ? esc(r.rationale) : '' };
    }
    return { step, now: `What did <b>${esc(s.name)}</b> (${esc(t.posLabel(t.toAct))}) do? ${actKeys(L)}`, sub: 'Raise presets and a custom amount are in the action panel.' };
  }
  function renderGuide() {
    const g = guideState();
    $('#steps').innerHTML = STEPS.map((n, i) => `<li class="${i < g.step ? 'done' : i === g.step ? 'on' : ''}">${n}</li>`).join('');
    $('#guideNow').innerHTML = g.now;
    $('#guideSub').innerHTML = g.sub || '';
  }
  // The "Clear edge" / "Close spot" badge. Close means the options are within
  // 0.3 BB (or 0.2% of the prize pool), so either play is reasonable.
  function renderBannerExtras() {
    const r = live.rec, meta = $('#banner .b-meta');
    if (!r || !r.category || r.ev == null || r.ev === 0 || currentSession().condition === 'control') return;
    const close = effMode() === 'icm' ? Math.abs(r.ev) < 0.002 : Math.abs(r.ev) / ((live.st && live.st.bb) || 1) < 0.3;
    meta.insertAdjacentHTML('beforeend', `<span class="edge ${close ? 'close' : 'clear'}" title="${close ? 'The options are within a fraction of a big blind — either is fine.' : 'The recommended play is well ahead of the alternative.'}">${close ? 'Close spot' : 'Clear edge'}</span>`);
  }
  function renderSessBadge() {
    const s = currentSession(), b = $('#sessBadge');
    b.textContent = `${s.subject || 'no subject'} · ${{ control: 'CONTROL', coach: 'ASSISTED + COACH' }[s.condition] || 'ASSISTED'}`;
    b.className = 'sess ' + s.condition;
  }
  function matchNo(id) {
    const ms = db.matches.filter((m) => m.sessionId === currentSession().id);
    return ms.findIndex((m) => m.id === id) + 1 || '?';
  }
  // The "Hand logged" bar after each hand: chip result, followed or deviated,
  // and the pot winner. Both can be corrected with one tap, because automatic
  // detection can be wrong when an action was mistyped.
  function renderLogBar() {
    const h = live.lastLogged, bar = $('#logBar');
    if (!h || live.logDismissed) { bar.classList.add('hidden'); return; }
    bar.classList.remove('hidden');
    const d = h.delta;
    $('#logTitle').textContent = `Hand ${h.handNo} logged · ${d > 0 ? '+' : ''}${d} chips`;
    $$('#logBar [data-follow]').forEach((b) => {
      const v = b.dataset.follow === '1';
      b.classList.toggle('on', h.followed === v);
      b.classList.toggle('dev', !v);
    });
    const row = $('#winnerRow');
    row.innerHTML = '<span class="muted">Pot winner</span>' + h.seatsStart.map((s) =>
      `<button class="tog ${h.winners.length === 1 && h.winners[0] === s.name ? 'on' : ''}" data-win="${esc(s.name)}">${esc(s.name)}</button>`).join('')
      + `<button class="tog ${h.winners.length > 1 ? 'on' : ''}" data-win="__split">Split</button>`;
    const ds = h.decisions.filter((x) => x.heroAction);
    $('#logInfo').textContent = ds.length ? ds.map((x) => `${x.street}: AI ${x.recLabel} → hero ${x.heroAction}${x.followed ? ' ✓' : ' ✗'}`).join(' · ') : 'No hero decision was captured automatically — tap Followed / Deviated.';
  }

  /* ---------------- manual table ---------------- */
  // The state of the table you are typing into: stacks, button, blind level,
  // the actions of this hand and the cards. Created on first use.
  function manualState() {
    if (!live.manual) {
      live.manual = {
        stacks: [S.startStack, S.startStack, S.startStack].map(Number), button: Math.floor(Math.random() * 3), nextButton: null,
        levelIdx: 0, levelManual: false, handNo: 0, matchId: uid('mm'), table: null, handStart: null, actions: [], heroCards: [], board: [],
      };
    }
    return live.manual;
  }
  // Builds a fresh table from the start of the current hand. Undo works by
  // rebuilding the table and replaying every action except the last one.
  function buildTable(m) {
    const lv = levels()[m.levelIdx] || [10, 20];
    const t = new SA.Table({ players: names().map((n, i) => ({ name: n, stack: m.handStart.stacks[i] })), button: m.handStart.button, sb: lv[0], bb: lv[1] });
    t.startHand();
    return t;
  }
  function nextAlive(stacks, from) {
    for (let k = 1; k <= stacks.length; k++) { const j = (from + k) % stacks.length; if (stacks[j] > 0) return j; }
    return from;
  }
  // Resets everyone to the starting stack for a new match. Opponent statistics are kept.
  function newMatch(silent) {
    const m = manualState();
    m.stacks = [1, 2, 3].map(() => Number(S.startStack) || 500);
    m.handNo = 0; m.levelIdx = 0; m.levelManual = false; m.matchId = uid('mm'); m.table = null;
    m.button = m.nextButton != null ? m.nextButton : Math.floor(Math.random() * 3);
    m.nextButton = null;
    if (live.match && !live.match.endedAt) live.match.endedAt = new Date().toISOString();
    live.st = null; live.rec = null; live.recKey = ''; live.hand = null;
    resetEntry();
    if (!silent) { renderLive(); toast(`New match — stacks reset to ${m.stacks[0]}`); }
  }
  function resetEntry() {
    live.pending = null; live.cursor = null; live.winnerPrompt = false;
    $('#raiseTo').value = '';
  }
  /* deal the next hand: rotate the button, carry stacks, advance the level, clear cards (opponent stats persist) */
  // Deals the next hand: move the button to the next player with chips, carry
  // the stacks over, raise the blinds every "hands per level", clear the cards.
  function dealNext() {
    const m = manualState();
    if (m.stacks.filter((x) => x > 0).length < 2) newMatch(true);
    if (m.nextButton != null) { m.button = m.nextButton; m.nextButton = null; }
    else if (m.table) m.button = nextAlive(m.stacks, m.table.button);
    if (m.stacks[m.button] <= 0) m.button = nextAlive(m.stacks, m.button);
    m.handNo++;
    if (!m.levelManual) m.levelIdx = Math.min(levels().length - 1, Math.floor((m.handNo - 1) / (Number(S.handsPerLevel) || 6)));
    m.handStart = { stacks: m.stacks.slice(), button: m.button };
    m.actions = []; m.heroCards = []; m.board = [];
    m.table = buildTable(m);
    resetEntry();
    publish();
  }
  // Takes a snapshot of the table and sends it through ingest(), which updates
  // everything else. Every action ends here.
  function publish() {
    const m = manualState(), t = m.table;
    if (!t) { renderLive(); return; }
    const snap = t.snapshot({
      heroSeat: 0, heroCards: m.heroCards.map(SA.cardStr), board: m.board.map(SA.cardStr),
      handId: String(m.handNo), matchId: m.matchId, level: m.levelIdx + 1, multiplier: Number(S.multiplier),
    });
    if (snap.handOver) {
      snap.result = { winners: t.winners || [] };
      m.stacks = t.seats.map((s) => s.stack);
    }
    ingest(snap);
  }
  // How many board cards this street needs (0 before the flop, then 3, 4, 5).
  function boardNeed(t) {
    if (!t) return 0;
    if (t.needsShowdown || t.handOver) return 5;
    return { preflop: 0, flop: 3, turn: 4, river: 5, showdown: 5 }[t.street] || 0;
  }

  /* ---------------- actions ---------------- */
  // Applies an action (fold, call, raise...) for whichever seat's turn it is,
  // hero or opponent. The buttons always act for the seat with the yellow outline.
  function act(type, to) {
    const m = manualState(), t = m.table;
    if (!t) { toast('Press N to deal a hand'); return; }
    if (t.handOver || t.toAct < 0) { toast(t.needsShowdown ? 'Pick the pot winner (N)' : 'Hand over — press N for the next hand'); return; }
    const seat = t.toAct;
    try { t.act(seat, type, to); } catch (e) { toast(e.message); return; }
    m.actions.push([seat, type, to]);
    live.winnerPrompt = !!t.needsShowdown;
    publish();
  }
  // Removes the last action by rebuilding the hand without it. Recorded hero
  // decisions after that point are cleared too, so "followed" stays correct.
  function undo() {
    const m = manualState(), t = m.table;
    if (!t || !m.actions.length) return;
    if (t.handOver && !t.needsShowdown) { toast('Hand already logged — fix the winner in the log bar'); return; }
    m.actions.pop();
    m.table = buildTable(m);
    m.actions.forEach(([seat, a, to]) => m.table.act(seat, a, to));
    const n = m.table.actions.length;
    if (live.hand && live.hand.key === m.matchId + '#' + m.handNo) {
      live.hand.decisions = live.hand.decisions.filter((d) => d.nActions <= n);
      live.hand.decisions.forEach((d) => { if (d.nActions === n || d.heroAction) { d.heroAction = null; d.followed = null; } });
      live.hand.seen = 0;
    }
    live.winnerPrompt = false;
    live.recKey = '';
    publish();
  }
  // The raise-size buttons. They adapt to the spot: multiples of the big blind
  // before the flop, fractions of the pot after it. Each is rounded, never below
  // the legal minimum, and shown as "all-in" if it would use the whole stack.
  function presets() {
    const t = live.manual && live.manual.table;
    const L = t && !t.handOver && t.legal();
    if (!L || !L.canRaise) return [];
    const bb = t.bb, cb = t.currentBet, pot = t.pot(), me = t.seats[t.toAct];
    let list;
    if (t.street === 'preflop') list = cb <= bb ? [['2x', 2 * bb], ['2.5x', 2.5 * bb], ['3x', 3 * bb], ['4x', 4 * bb]] : [['2.5x', 2.5 * cb], ['3x', 3 * cb], ['4x', 4 * cb]];
    else if (cb === 0) list = [['⅓', pot / 3], ['½', pot / 2], ['⅔', (pot * 2) / 3], ['pot', pot]];
    else list = [['2.5x', 2.5 * cb], ['3x', 3 * cb], ['pot', cb + pot + (cb - me.bet)]];
    const out = [], seen = new Set();
    for (const [label, raw] of list) {
      let to = Math.max(L.minRaiseTo, Math.round(raw));
      const allin = to >= L.maxRaiseTo;
      if (allin) to = L.maxRaiseTo;
      if (seen.has(to)) continue;
      seen.add(to);
      out.push({ label: allin ? label + ' (all-in)' : label, to, allin });
    }
    return out;
  }
  function usePreset(i) {
    const p = presets()[i];
    if (p) act(p.allin ? 'allin' : 'raise', p.to);
  }
  // Plays exactly what the engine recommends (Enter), including its raise size. Disabled in control sessions.
  function followAI() {
    const t = live.manual && live.manual.table, r = live.rec;
    if (currentSession().condition === 'control') { toast('Advice is hidden in control sessions'); return; }
    if (!t || t.toAct !== 0 || !r || !r.category) { toast('No hero decision right now'); return; }
    const map = { fold: 'fold', check: 'check', call: 'call', allin: 'allin' };
    if (r.category === 'raise') act('raise', r.amount || (presets()[0] || {}).to);
    else act(map[r.category]);
  }
  // N key: deal the next hand, or first ask who won if the pot isn't settled yet.
  function nextHand() {
    const m = manualState(), t = m.table;
    if (!t || (t.handOver && !t.needsShowdown)) { dealNext(); return; }
    live.winnerPrompt = true;
    renderEntry();
  }
  /* award the pot (showdown or hand abandoned mid-way) and deal the next hand */
  // Settles the pot and deals the next hand. If opponents' shown cards were
  // typed, they are saved with the hand (they teach the coach). With real hand
  // scores the side pots are settled exactly; with a picked seat, that seat wins
  // every pot it was part of.
  function awardAndNext(seats, scores) {
    const m = manualState(), t = m.table;
    if (!t || (!scores && !seats.length)) return;
    const sh = shownState();
    if (sh.errs.length) { toast(`Check the cards shown for ${sh.errs.join(', ')}: two different cards like AhKd, or clear the box`); return; }
    if (Object.keys(sh.cards).length && live.hand && !live.hand.final && live.hand.key === m.matchId + '#' + m.handNo) {
      live.hand.shown = {};
      for (const j in sh.cards) live.hand.shown[t.seats[j].name] = sh.cards[j].map(SA.cardStr).join(' ');
    }
    if (!t.needsShowdown) t.returnUncalled();
    if (scores) t.showdown(scores); else t.award(seats); // real hand scores settle side pots exactly
    live.winnerPrompt = false;
    publish();
    const left = m.stacks.filter((x) => x > 0).length;
    if (left < 2) { toast(`Match over — ${t.seats[m.stacks.findIndex((x) => x > 0)].name} wins. N starts a new match.`); return; }
    dealNext();
  }

  /* ---------------- cards shown at showdown (optional) ---------------- */
  // Accept suit symbols too, so "A♥K♦" works as well as "AhKd".
  const SUIT_CHARS = { '♠': 's', '♥': 'h', '♦': 'd', '♣': 'c' };
  // Reads the cards typed in a "cards shown" box. junk = leftover characters that aren't cards.
  function parseShown(txt) {
    const s = String(txt || '').replace(/[♠♥♦♣]/g, (c) => SUIT_CHARS[c]).replace(/10/g, 'T');
    const re = /([2-9tjqka])\s*([shdc])/gi;
    const cards = [];
    let x;
    while ((x = re.exec(s))) cards.push(SA.parseCard(x[1].toUpperCase() + x[2].toLowerCase()));
    return { cards, junk: s.replace(re, '').replace(/[\s,;/-]+/g, '').length > 0 };
  }
  /* read the "cards shown" boxes; when every live hand and the full board are known, the cards decide the pot */
  // Checks every "cards shown" box: two valid cards, not already used on the
  // table. When every remaining player's cards and the full board are known,
  // the real hand scores are computed, so the cards can decide the winner.
  function shownState() {
    const m = manualState(), t = m.table;
    const alive = t ? t.seats.map((_, j) => j).filter((j) => t.inHand(j)) : [];
    const used = new Set([...m.heroCards, ...m.board]);
    const cards = {}, errs = [];
    $$('#winnerPrompt [data-show]').forEach((inp) => {
      const j = +inp.dataset.show, v = inp.value.trim();
      inp.classList.remove('bad');
      if (!v || !t) return;
      const p = parseShown(v);
      if (p.junk || p.cards.length !== 2 || p.cards.some((c) => c < 0 || used.has(c)) || p.cards[0] === p.cards[1]) { errs.push(t.seats[j].name); inp.classList.add('bad'); return; }
      p.cards.forEach((c) => used.add(c));
      cards[j] = p.cards;
    });
    let scores = null;
    const known = (j) => (j === 0 ? m.heroCards.length === 2 : !!cards[j]);
    if (t && !errs.length && m.board.length === 5 && alive.length > 1 && alive.every(known)) {
      scores = t.seats.map((_, j) => (alive.includes(j) ? SA.evalCards((j === 0 ? m.heroCards : cards[j]).concat(m.board)) : -1));
    }
    return { alive, cards, errs, scores };
  }
  // Shows who the typed cards make the winner, with a button to settle the pot by them.
  function renderVerdict() {
    const el = $('#wpVerdict'), t = live.manual && live.manual.table;
    if (!el || !t) return;
    const sh = shownState();
    if (sh.errs.length) { el.innerHTML = `<span class="neg-delta">Check the cards for ${esc(sh.errs.join(', '))}: two different cards, e.g. AhKd</span>`; return; }
    if (sh.scores) {
      const best = Math.max(...sh.alive.map((j) => sh.scores[j]));
      const w = sh.alive.filter((j) => sh.scores[j] === best);
      el.innerHTML = `Cards say: <b>${w.map((j) => esc(t.seats[j].name)).join(' & ')}</b> (${esc(SA.categoryOf(best).toLowerCase())}) <button data-w="cards" class="primary">Settle by the cards <kbd>↵</kbd></button>`;
      return;
    }
    const n = Object.keys(sh.cards).length;
    el.innerHTML = n ? `<span class="muted">${n} shown hand${n > 1 ? 's' : ''} will be saved. ${live.manual.board.length < 5 ? 'Add the full board to let the cards pick the winner, or pick' : 'Pick'} the winner above.</span>` : '';
  }
  function settleByCards() {
    const sh = shownState();
    if (!sh.scores) return false;
    awardAndNext([], sh.scores);
    return true;
  }

  /* ---------------- card entry ---------------- */
  function cardInUse(c) {
    const m = manualState();
    return m.heroCards.includes(c) || m.board.includes(c);
  }
  // Puts a typed or clicked card in the next free slot: hero cards first, then
  // the board. Clicking a card that's already used takes it back out. Board cards
  // are refused until the betting round before them is finished, so a decision
  // can never "see" a card that wasn't dealt yet.
  function placeCard(c) {
    const m = manualState(), t = m.table;
    if (!t) { toast('Press N to deal a hand first'); return; }
    live.pending = null;
    if (cardInUse(c)) { // tap a used card to take it back out
      m.heroCards = m.heroCards.filter((x) => x !== c); m.board = m.board.filter((x) => x !== c);
      publish(); return;
    }
    const cur = live.cursor;
    if (cur) {
      const arr = cur.t === 'hero' ? m.heroCards : m.board;
      const max = cur.t === 'hero' ? 2 : boardNeed(t);
      if (arr.length < max || cur.t === 'hero') { arr.splice(Math.min(cur.i, arr.length), 0, c); if (arr.length > max) arr.length = max; live.cursor = null; publish(); return; }
      live.cursor = null;
    }
    if (m.heroCards.length < 2) m.heroCards.push(c);
    else if (m.board.length < boardNeed(t)) m.board.push(c);
    else { toast(boardNeed(t) === 0 ? 'Board cards open after the preflop betting' : `Board already has ${m.board.length} cards for the ${t.street}`); return; }
    publish();
  }
  function removeLastCard() {
    const m = manualState();
    if (m.board.length) m.board.pop(); else if (m.heroCards.length) m.heroCards.pop(); else return;
    publish();
  }
  // Clicking a filled slot empties it, and the next card typed goes back into that slot.
  function slotClick(tgt, i) {
    const m = manualState();
    const arr = tgt === 'hero' ? m.heroCards : m.board;
    if (i < arr.length) { arr.splice(i, 1); live.cursor = { t: tgt, i }; publish(); }
    else { live.cursor = { t: tgt, i: arr.length }; renderEntry(); }
  }

  /* ---------------- render: input panel ---------------- */
  // Card grid rows, in the order spades, hearts, diamonds, clubs.
  const SUIT_ROWS = [3, 2, 1, 0]; // s h d c
  // The input side: the card grid, who the action buttons act for, the call
  // button's amount, Follow AI, the raise presets, Undo, Next hand, and the
  // "who won?" box.
  function renderInput() {
    const m = manualState(), t = m.table;
    let h = '';
    for (const s of SUIT_ROWS) for (let r = 12; r >= 0; r--) {
      const c = r * 4 + s;
      const used = cardInUse(c);
      h += `<button data-card="${c}" class="s-${SA.SUITS[s]} ${used ? 'used' : ''} ${live.pending === r ? 'pend' : ''}" title="${SA.RANKS[r]}${SA.SUITS[s]}${used ? ' (click to remove)' : ''}">${SA.RANKS[r]}${SA.SUIT_SYM[SA.SUITS[s]]}</button>`;
    }
    $('#picker').innerHTML = h;
    $('#pendHint').innerHTML = live.pending != null ? `<b>${SA.RANKS[live.pending]}</b> + suit: <kbd>S</kbd><kbd>H</kbd><kbd>D</kbd><kbd>C</kbd>` : live.cursor ? `replacing ${live.cursor.t} card ${live.cursor.i + 1}` : '';

    const L = t && !t.handOver ? t.legal() : null;
    const line = $('#toActLine');
    if (!t) line.innerHTML = 'No hand in progress — press <kbd>N</kbd>';
    else if (t.needsShowdown) line.innerHTML = 'Betting is over — pick the pot winner below';
    else if (t.handOver) line.innerHTML = 'Hand over — press <kbd>N</kbd> for the next hand';
    else {
      const s = t.seats[t.toAct];
      line.innerHTML = `Buttons act for: <b class="who ${t.toAct === 0 ? 'me' : ''}">${esc(s.name)}</b> <span class="muted">${esc(t.posLabel(t.toAct))}${L && L.toCall ? ` · ${L.toCall} to call` : ' · nothing to call'}</span>`;
    }
    $$('#actBar [data-a]').forEach((b) => (b.disabled = !L));
    $('#callBtn').innerHTML = !L ? 'Call <kbd>C</kbd>' : L.toCall === 0 ? 'Check <kbd>C</kbd>' : `${t.street === 'preflop' && t.currentBet === t.bb ? 'Limp' : 'Call'} ${L.toCall} <kbd>C</kbd>`;
    const control = currentSession().condition === 'control';
    const fb = $('#followBtn');
    fb.hidden = control;
    fb.disabled = !(t && t.toAct === 0 && live.rec && live.rec.category);
    fb.innerHTML = `Follow AI${live.rec && live.rec.category && !fb.disabled ? ': ' + esc(live.rec.label) : ''} <kbd>↵</kbd>`;
    const ps = presets();
    $('#presets').innerHTML = ps.map((p, i) => `<button data-p="${i}" class="${p.allin ? 'pa' : ''}" title="raise to ${p.to}">${esc(p.label)} <small>to ${p.to}</small>${i < 4 ? ` <kbd>${i === 0 ? 'R' : '⇧' + (i + 1)}</kbd>` : ''}</button>`).join('')
      || '<span class="muted" style="font-size:12px">Raise sizes appear here when a raise is possible.</span>';
    const ri = $('#raiseTo');
    ri.disabled = !L || !L.canRaise;
    ri.placeholder = L && L.canRaise ? `${L.minRaiseTo}–${L.maxRaiseTo}` : 'to';
    const ub = $('#undoBtn');
    ub.disabled = !t || !m.actions.length;
    if (t && m.actions.length) { const [seat, a, to] = m.actions[m.actions.length - 1]; ub.title = `Undo: ${t.seats[seat].name} ${a}${to ? ' ' + to : ''} (Z)`; }
    $('#nextBtn').innerHTML = !t ? 'Deal first hand <kbd>N</kbd>' : t.handOver && !t.needsShowdown ? 'Next hand <kbd>N</kbd>' : 'Settle pot &amp; next <kbd>N</kbd>';
    $('#nextBtn').classList.toggle('soft', !!t && !(t.handOver || t.needsShowdown));

    const wp = $('#winnerPrompt');
    wp.classList.toggle('hidden', !(live.winnerPrompt && t && !(t.handOver && !t.needsShowdown)));
    if (!wp.classList.contains('hidden')) {
      const alive = t.seats.map((_, j) => j).filter((j) => t.inHand(j));
      const sig = m.matchId + '#' + m.handNo + ':' + alive.join(',');
      // The "who won?" box is rebuilt only for a new hand, so cards you are typing
      // into it aren't wiped by the next redraw.
      if (wp.dataset.sig !== sig) { // rebuild only for a new hand, so typed cards survive re-renders
        wp.dataset.sig = sig;
        const opps = alive.filter((j) => j !== 0);
        wp.innerHTML = '<div class="wp-row"><span class="wp-q">Who won the pot?</span>' + alive.map((j) => `<button data-w="${j}">${esc(t.seats[j].name)} <kbd>${j + 1}</kbd></button>`).join('')
          + `<button data-w="${alive.join(',')}">Split <kbd>S</kbd></button><button data-w="" class="muted">Cancel <kbd>Esc</kbd></button></div>`
          + (opps.length ? `<div class="wp-show"><span class="muted">Cards shown <small>(optional, teaches the coach)</small></span>${opps.map((j) => `<label>${esc(t.seats[j].name)} <input data-show="${j}" type="text" autocomplete="off" spellcheck="false" placeholder="e.g. AhKd" maxlength="12"></label>`).join('')}</div>` : '')
          + '<div class="wp-verdict" id="wpVerdict"></div>';
      }
      renderVerdict();
    }
  }
  function renderEntry() { renderTable(); renderInput(); renderGuide(); renderHandLog(); }
  // The Table setup panel: correct a stack, choose the next button, or pin a blind level.
  function renderTableSetup() {
    const m = manualState(), t = m.table;
    const nm = names();
    const btnNow = m.nextButton != null ? m.nextButton : t ? nextAlive(m.stacks, t.button) : m.button;
    $('#stackRows').innerHTML = nm.map((n, i) => `<div class="stackrow"><span>${esc(n)}${i === 0 ? ' <small class="muted">(hero)</small>' : ''}</span>
      <input type="number" min="0" data-stack="${i}" value="${m.stacks[i]}">
      <label class="muted"><input type="radio" name="btn" data-btn="${i}" ${btnNow === i ? 'checked' : ''}> BTN next</label></div>`).join('');
    $('#levelSel').innerHTML = levels().map((l, i) => `<option value="${i}" ${i === m.levelIdx ? 'selected' : ''}>L${i + 1} · ${l[0]}/${l[1]}</option>`).join('');
    $('#levelAuto').checked = !m.levelManual;
  }

  /* ---------------- results ---------------- */
  // Which data the Results tab shows: this session, all sessions, or one
  // condition. Matches abandoned before any hand was recorded are left out.
  function scope() {
    const v = $('#scopeSel').value;
    let sessions;
    if (v === 'session') sessions = [currentSession()];
    else if (v === 'all') sessions = db.sessions;
    else sessions = db.sessions.filter((s) => s.condition === v);
    const ids = new Set(sessions.map((s) => s.id));
    const hands = db.hands.filter((h) => ids.has(h.sessionId));
    const withHands = new Set(hands.map((h) => h.matchId));
    // matches abandoned before any hand was logged are left out
    return { hands, matches: db.matches.filter((m) => ids.has(m.sessionId) && (withHands.has(m.id) || m.resultFromGame)) };
  }
  // The 95% confidence interval for a win rate (Wilson method): the range the
  // true win rate very likely lies in. With few matches it's wide, which is how
  // the app avoids calling a lucky streak "significant".
  function wilson(k, n) {
    if (!n) return [0, 0];
    const z = 1.96, p = k / n, d = 1 + (z * z) / n;
    const c = (p + (z * z) / (2 * n)) / d, w = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
    return [Math.max(0, c - w), Math.min(1, c + w)];
  }
  const P = (x) => (x * 100).toFixed(1) + '%';
  const sgn = (x) => (x > 0 ? '+' : '') + x;
  // Basic numbers for a group of hands: pots won, chips won, and the average in big blinds per hand.
  function groupStats(hs) {
    const n = hs.length;
    const won = hs.filter((h) => h.heroWon).length;
    const tot = hs.reduce((a, h) => a + (h.delta || 0), 0);
    const bbs = hs.reduce((a, h) => a + (h.bb ? h.delta / h.bb : 0), 0);
    return { n, won, winPct: n ? won / n : 0, tot, avg: n ? tot / n : 0, avgBB: n ? bbs / n : 0 };
  }
  // The Results tab: the win rate against the 33.3% you'd get by chance (with
  // its confidence interval), followed vs deviated, the coach's record and cost,
  // the three conditions side by side, the chip chart and the hand and match lists.
  function renderResults() {
    const { hands, matches } = scope();
    const done = matches.filter((m) => m.heroPlace != null || m.winner);
    const wins = done.filter((m) => m.heroWon).length;
    const [lo, hi] = wilson(wins, done.length);
    const decided = hands.filter((h) => h.followed != null);
    const fol = decided.filter((h) => h.followed).length;
    const g = groupStats(hands);
    const wr = done.length ? wins / done.length : 0;
    $('#kpis').innerHTML = `
      <div class="kpi" style="grid-column:1/3"><div class="k">Hero match win rate vs 33.3% baseline</div>
        <div class="v">${done.length ? P(wr) : '–'} <small class="muted" style="font-size:13px">${wins}/${done.length} matches</small></div>
        <div class="meter" role="img" aria-label="win rate ${P(wr)}, 95% CI ${P(lo)} to ${P(hi)}, baseline 33.3%">
          <div class="fill" style="width:${wr * 100}%"></div>
          ${done.length ? `<div class="ci" style="left:${lo * 100}%;width:${(hi - lo) * 100}%"></div>` : ''}
          <div class="base" style="left:33.33%" title="33.3% baseline"></div></div>
        <div class="s">95% CI ${done.length ? P(lo) + ' – ' + P(hi) : '–'} · dashed line = 33.3% (random 3-way winner)${done.length && (lo > 1 / 3 || hi < 1 / 3) ? ' · <b>significantly ' + (lo > 1 / 3 ? 'above' : 'below') + ' baseline</b>' : ''}</div></div>
      <div class="kpi"><div class="k">Hands logged</div><div class="v">${g.n}</div><div class="s">pots won ${g.n ? P(g.winPct) : '–'}</div></div>
      <div class="kpi"><div class="k">Net chips</div><div class="v ${g.tot >= 0 ? 'pos-delta' : 'neg-delta'}">${sgn(g.tot)}</div><div class="s">${g.n ? sgn(+g.avgBB.toFixed(2)) + ' BB / hand' : '–'}</div></div>
      <div class="kpi"><div class="k">Followed the AI</div><div class="v">${decided.length ? P(fol / decided.length) : '–'}</div><div class="s">${fol}/${decided.length} hands with a decision</div></div>
      <div class="kpi"><div class="k">Matches</div><div class="v">${matches.length}</div><div class="s">${done.length} finished</div></div>`;

    const rows = [['Followed AI', hands.filter((h) => h.followed === true)], ['Deviated', hands.filter((h) => h.followed === false)], ['No decision', hands.filter((h) => h.followed == null)]];
    $('#followTable').innerHTML = `<table class="tbl"><thead><tr><th></th><th class="num">Hands</th><th class="num">Pots won</th><th class="num">Total Δ</th><th class="num">Avg Δ</th><th class="num">Avg Δ BB</th></tr></thead><tbody>`
      + rows.map(([n, hs]) => { const s = groupStats(hs); return `<tr><td>${n}</td><td class="num">${s.n}</td><td class="num">${s.n ? P(s.winPct) : '–'}</td><td class="num ${s.tot >= 0 ? 'pos-delta' : 'neg-delta'}">${sgn(s.tot)}</td><td class="num">${s.n ? s.avg.toFixed(1) : '–'}</td><td class="num">${s.n ? s.avgBB.toFixed(2) : '–'}</td></tr>`; }).join('')
      + '</tbody></table>';

    // AI coach comparison (decisions where the coach answered)
    // Coach comparison: on the decisions where the coach disagreed with the engine,
    // did following the coach or the engine work out better (BB per hand)?
    const cds = hands.flatMap((h) => h.decisions.filter((d) => d.coach && d.heroAction).map((d) => ({ h, d })));
    const sessIds = new Set(hands.map((h) => h.sessionId));
    if ($('#scopeSel').value === 'session') sessIds.add(currentSession().id);
    const cost = db.sessions.filter((s) => sessIds.has(s.id) && s.coachCost).reduce((a, s) => ({ n: a.n + s.coachCost.n, usd: a.usd + s.coachCost.usd }), { n: 0, usd: 0 });
    const costTxt = cost.n ? ` · <b>cost ≈ ${usd(cost.usd)}</b> for ${cost.n} questions (${usd(cost.usd / cost.n)} each, estimated from list prices)` : '';
    if (!cds.length) $('#coachStats').innerHTML = 'AI coach: no coached decisions in this scope yet.' + costTxt;
    else {
      const dis = cds.filter((x) => !x.d.coach.agrees);
      const folC = dis.filter((x) => x.d.heroAction === x.d.coach.category || (x.d.heroAction === 'raise' && x.d.coach.category === 'raise'));
      const handsFolC = new Set(folC.map((x) => x.h)), handsFolE = new Set(dis.filter((x) => !folC.includes(x)).map((x) => x.h));
      const gC = groupStats([...handsFolC]), gE = groupStats([...handsFolE]);
      const times = cds.map((x) => x.d.coach.ms).filter(Number.isFinite).sort((a, b) => a - b);
      const med = times.length ? (times[Math.floor(times.length / 2)] / 1000).toFixed(1) + ' s' : '–';
      $('#coachStats').innerHTML = `<b>AI coach</b>: answered ${cds.length} decisions (median answer ${med}) · agreed with the engine ${P((cds.length - dis.length) / cds.length)} · on the ${dis.length} disagreements the hero followed the coach ${dis.length ? P(folC.length / dis.length) : '–'}`
        + (dis.length ? ` · BB/hand when following the coach ${gC.n ? gC.avgBB.toFixed(2) : '–'} (${gC.n} hands) vs the engine ${gE.n ? gE.avgBB.toFixed(2) : '–'} (${gE.n} hands)` : '') + costTxt;
    }

    // One row per experiment condition, so the three can be compared side by side.
    const condRows = ['assisted', 'coach', 'control'].map((c) => {
      const ids = new Set(db.sessions.filter((s) => s.condition === c).map((s) => s.id));
      const ms = db.matches.filter((m) => ids.has(m.sessionId) && (m.heroPlace != null || m.winner));
      const hs = db.hands.filter((h) => ids.has(h.sessionId));
      const w = ms.filter((m) => m.heroWon).length;
      const [a, b] = wilson(w, ms.length);
      const dd = hs.filter((h) => h.followed != null);
      const gs = groupStats(hs);
      return `<tr><td>${esc(condLabel(c))}</td><td class="num">${ids.size}</td><td class="num">${ms.length}</td><td class="num">${ms.length ? P(w / ms.length) : '–'}</td><td class="num">${ms.length ? P(a) + '–' + P(b) : '–'}</td><td class="num">${gs.n}</td><td class="num">${gs.n ? gs.avgBB.toFixed(2) : '–'}</td><td class="num">${dd.length ? P(dd.filter((h) => h.followed).length / dd.length) : '–'}</td></tr>`;
    });
    $('#condTable').innerHTML = `<table class="tbl"><thead><tr><th></th><th class="num">Sess.</th><th class="num">Matches</th><th class="num">Win %</th><th class="num">95% CI</th><th class="num">Hands</th><th class="num">BB/hand</th><th class="num">AI agree</th></tr></thead><tbody>${condRows.join('')}</tbody></table>`;

    // match selector + chart
    const msel = $('#matchSel');
    const prev = msel.value;
    const ordered = matches.slice().reverse();
    msel.innerHTML = ordered.map((m) => {
      const s = db.sessions.find((x) => x.id === m.sessionId) || {};
      return `<option value="${m.id}">${new Date(m.startedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })} · ${esc(s.subject || 'session')} · ×${m.multiplier}${m.heroPlace ? ' · ' + ['', '1st', '2nd', '3rd'][m.heroPlace] : ''}</option>`;
    }).join('') || '<option value="">no matches</option>';
    if (prev && ordered.some((m) => m.id === prev)) msel.value = prev;
    renderChart();

    // hand log
    const hl = hands.slice().reverse().slice(0, 300);
    $('#handCount').textContent = hands.length + ' hands';
    const mIdx = {};
    matches.forEach((m, i) => (mIdx[m.id] = i + 1));
    $('#handTable').innerHTML = hl.length ? `<table class="tbl compact"><thead><tr><th>Hand</th><th>Pos</th><th>Cards</th><th>AI → hero</th><th>Follow</th><th class="num">Δ</th></tr></thead><tbody>`
      + hl.map((h) => {
        const ds = h.decisions.filter((d) => d.recCategory);
        const tip = `${h.sb}/${h.bb} · board ${h.board || '–'} · winner ${(h.winners || []).join(', ') || '–'}` + ds.map((d) => `\n${d.street}: ${d.recLabel} → ${d.heroAction || '?'} — ${d.rationale}`).join('');
        const d = ds[0] || {};
        return `<tr title="${esc(tip)}"><td>M${mIdx[h.matchId] || '?'}·${h.handNo}</td><td>${esc(h.heroPos || '')}</td><td>${esc(h.heroCards)}</td><td class="trunc">${esc(d.recLabel ? d.recLabel + ' → ' + (d.heroAction || '?') : '–')}${ds.length > 1 ? ` <small class="muted">+${ds.length - 1}</small>` : ''}</td>
          <td><button class="tog ${h.followed === true ? 'on' : ''}" data-hf="${h.id}" data-v="1" title="Followed">✓</button><button class="tog dev ${h.followed === false ? 'on' : ''}" data-hf="${h.id}" data-v="0" title="Deviated">✗</button></td>
          <td class="num ${h.delta >= 0 ? 'pos-delta' : 'neg-delta'}">${sgn(h.delta)}</td></tr>`;
      }).join('') + '</tbody></table><p class="muted" style="font-size:11px;margin:6px 0 0">Hover a row for board, winner and the full rationale.</p>' : '<div class="empty">No hands logged in this scope.</div>';

    $('#matchTable').innerHTML = matches.length ? `<table class="tbl"><thead><tr><th>Started</th><th>Subject</th><th>Cond.</th><th>×</th><th>Mode</th><th class="num">Hands</th><th>Place</th><th>Winner</th></tr></thead><tbody>`
      + matches.slice().reverse().map((m) => {
        const s = db.sessions.find((x) => x.id === m.sessionId) || {};
        return `<tr><td>${new Date(m.startedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</td><td>${esc(s.subject || '')}</td><td>${esc(condLabel(s.condition))}</td><td>${m.multiplier}</td><td>${m.mode}</td><td class="num">${db.hands.filter((h) => h.matchId === m.id).length}</td><td>${m.heroPlace ? ['', '1st', '2nd', '3rd'][m.heroPlace] : m.endedAt ? '?' : 'live'}</td><td>${esc(m.winner || '')}</td></tr>`;
      }).join('') + '</tbody></table>' : '<div class="empty">No matches yet.</div>';
  }
  let chartAsTable = false;
  // Prepares the chip chart for one match: one line per player, plus the blind-level bands.
  function chartData() {
    const mid = $('#matchSel').value;
    const m = db.matches.find((x) => x.id === mid);
    if (!m) return null;
    const hs = db.hands.filter((h) => h.matchId === m.id).sort((a, b) => a.handNo - b.handNo);
    if (!hs.length) return { series: [], levels: [], ref: 0 };
    const order = hs[0].seatsStart.map((s) => s.name);
    const hero = hs[0].heroName;
    order.sort((a, b) => (a === hero ? -1 : b === hero ? 1 : 0));
    const series = order.map((name, i) => ({
      name, cls: 's' + (i + 1),
      points: [{ x: 0, y: (hs[0].seatsStart.find((s) => s.name === name) || {}).start || 0 }]
        .concat(hs.map((h, k) => ({ x: k + 1, y: h.stacksEnd ? h.stacksEnd[name] || 0 : 0 }))),
    }));
    const levelsArr = [];
    hs.forEach((h, k) => {
      const lab = `${h.level ? 'L' + h.level + ' ' : ''}${h.sb}/${h.bb}`;
      if (!levelsArr.length || levelsArr[levelsArr.length - 1].label !== lab) levelsArr.push({ x: k + 1, label: lab });
    });
    const ref = Math.round(hs[0].seatsStart.reduce((a, s) => a + s.start, 0) / hs[0].seatsStart.length);
    return { series, levels: levelsArr, ref, xLabel: 'hand' };
  }
  function renderChart() {
    const data = chartData();
    const host = $('#chartHost');
    if (!data) { host.innerHTML = '<div class="empty">No match selected.</div>'; $('#chartLegend').innerHTML = ''; return; }
    $('#chartLegend').innerHTML = data.series.map((s) => `<span><i class="sw ${s.cls}"></i>${esc(s.name)}</span>`).join('') + (data.ref ? '<span>- - start stack</span><span>bands = blind levels</span>' : '');
    if (chartAsTable) SA.Chart.renderTable(host, data); else SA.Chart.render(host, data);
    $('#chartTableBtn').textContent = chartAsTable ? 'Chart' : 'Table';
  }

  /* ---------------- setup ---------------- */
  // The chips / prize-money switch in the header, and which one is in effect.
  function renderMode() {
    $$('#modeSeg button').forEach((b) => b.classList.toggle('on', b.dataset.mode === S.mode));
    $('#multIn').value = S.multiplier;
    const m = effMode();
    $('#modeEff').textContent = m === 'icm' ? '→ ICM ' + payouts().map((p) => Math.round(p * 100)).join('/') : '→ chip EV (winner-take-all)';
  }
  // Fills the Setup tab from the saved settings, including the opponent statistics table.
  function renderSetup() {
    const s = currentSession();
    $('#subjIn').value = s.subject; $('#condSel').value = s.condition; $('#notesIn').value = s.notes || '';
    $('#sessionSel').innerHTML = db.sessions.slice().reverse().map((x) => `<option value="${x.id}" ${x.id === s.id ? 'selected' : ''}>${new Date(x.createdAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })} · ${esc(x.subject || 'unnamed')} · ${esc(condLabel(x.condition))}</option>`).join('');
    $('#sessionTag').textContent = `${db.hands.filter((h) => h.sessionId === s.id).length} hands`;
    $('#namesIn').value = names().join(', '); $('#startStackIn').value = S.startStack; $('#levelsIn').value = S.blindLevels; $('#hplIn').value = S.handsPerLevel;
    $('#icmFromIn').value = S.icmFromMultiplier; $('#payoutsIn').value = S.payouts; $('#pfIn').value = S.pushFoldBB; $('#itIn').value = S.iterations;
    renderSetupCoach();
    const heroNames = new Set(db.hands.map((h) => h.heroName));
    const opps = Object.keys(tracker.players).filter((n) => !heroNames.has(n));
    $('#oppTable').innerHTML = opps.length ? `<table class="tbl"><thead><tr><th>Player</th><th class="num">Hands</th><th class="num">VPIP</th><th class="num">PFR</th><th class="num">Fold to shove</th><th class="num">Shove ×Nash</th><th class="num">Call ×Nash</th><th>Behaviour (from logged hands)</th></tr></thead><tbody>`
      + opps.map((n) => { const t = tracker.stats(n); return `<tr><td>${esc(n)}</td><td class="num">${t.hands}</td><td class="num">${P(t.vpipPct)}</td><td class="num">${P(t.pfrPct)}</td><td class="num">${t.ftsPct == null ? '–' : P(t.ftsPct) + ` (${t.facedShove})`}</td><td class="num">${t.pushFactor.toFixed(2)}</td><td class="num">${t.callFactor.toFixed(2)}</td><td class="muted" style="font-size:12px">${esc(SA.Behavior.summary(SA.Behavior.profile(db.hands, n, 0)))}</td></tr>`; }).join('')
      + '</tbody></table><p class="muted" style="font-size:12px">×Nash &gt; 1 means the player shoves / calls shoves wider than the equilibrium; the advisor widens their modeled ranges accordingly.</p>' : '<div class="empty">No opponent history yet.</div>';
  }

  // Redraws every part of the Live tab.
  function renderLive() { renderBanner(); renderBannerExtras(); renderSessBadge(); renderStatus(); renderEntry(); renderCoach(); renderLogBar(); renderTableSetup(); }

  // Date and time for export file names, e.g. 2026-12-20-14-05.
  const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');

  /* ---------------- end of session: export, forget the key, fresh session ---------------- */
  // END SESSION, the safe wrap-up in one click: download all data, remove the
  // API key from the browser, drop an unfinished hand, start a fresh session,
  // and show what's left to do in the Claude Console (delete the key, check cost).
  // Done in one step so nothing is forgotten after a session.
  function endSession() {
    const s = currentSession(), m = live.manual, t = m && m.table;
    const mid = !!(t && !(t.handOver && !t.needsShowdown) && (m.actions.length || m.heroCards.length));
    const hs = db.hands.filter((h) => h.sessionId === s.id);
    if (!confirm(`End this session (${hs.length} hands logged)?\n\n• All data is downloaded as a JSON export\n• The API key is removed from this browser\n• A fresh session starts for the next run` + (mid ? '\n\nThe hand in progress is NOT logged.' : ''))) return;
    s.endedAt = new Date().toISOString();
    save(true);
    const file = `spin-advisor-${stamp()}.json`;
    SA.Store.download(file, SA.Store.exportJSON(db), 'application/json');
    const hadKey = !!SA.Coach.getKey();
    coachReset();
    SA.Coach.setKey('');
    live.hand = null; // drop the unfinished hand instead of logging it
    live.lastLogged = null; live.logDismissed = true;
    const ms = db.matches.filter((x) => x.sessionId === s.id && (x.heroPlace != null || x.winner));
    const cc = s.coachCost;
    newSession(s.subject, s.condition, '');
    newMatch(true);
    renderSetup(); renderLive(); coachTick();
    const used = hadKey || (cc && cc.n);
    $('#endBody').innerHTML = `<p class="endlist">✓ Data exported: <b>${esc(file)}</b> (in your Downloads folder)<br>`
      + `✓ API key removed from this browser${hadKey ? '' : ' (none was saved)'}<br>`
      + `✓ A fresh session has started (same subject and condition)</p>`
      + `<p><b>This session:</b> ${hs.length} hands · ${ms.length} finished matches (${ms.filter((x) => x.heroWon).length} won)`
      + (cc && cc.n ? ` · AI coach: ${cc.n} questions, ≈ ${usd(cc.usd)}` : '') + '</p>'
      + (used ? `<p><b>Now finish in the Claude Console</b> (platform.claude.com):</p><ol class="howto">`
        + `<li><b>API keys</b> page: <b>Delete</b> the key you used today (or Disable it). An expired key can only be deleted.</li>`
        + `<li><b>Cost</b> / <b>Usage</b> page: check that the Spin Advisor workspace shows only today's questions${cc && cc.n ? ` (≈ ${usd(cc.usd)} expected)` : ''}.</li></ol>`
        + `<p class="muted">Next session: create a fresh key with a short expiry (3 hours or 1 day) and paste it in Setup → AI coach. Checklist: HOW-IT-WORKS.md, section 9.3.</p>` : '');
    $('#endModal').classList.remove('hidden');
  }

  /* ---------------- help, text size, full screen ---------------- */
  // Opens or closes the help card. It opens by itself the very first time.
  function toggleHelp(show) {
    const mdl = $('#helpModal');
    const open = show == null ? mdl.classList.contains('hidden') : show;
    mdl.classList.toggle('hidden', !open);
    if (!open && !S.seenIntro) { S.seenIntro = true; save(); }
  }
  // Text size (A- / A+). Slightly larger by default on very wide screens, for a second monitor.
  function applyZoom() {
    const z = Number(S.uiScale) || (window.innerWidth >= 1700 ? 1.15 : 1);
    document.body.style.zoom = z;
  }
  function zoomBy(d) {
    const cur = Number(S.uiScale) || (window.innerWidth >= 1700 ? 1.15 : 1);
    S.uiScale = Math.round(Math.min(1.8, Math.max(0.8, cur + d)) * 100) / 100;
    save(); applyZoom();
    toast('Text size ' + Math.round(S.uiScale * 100) + '%');
    if (!$('#tab-results').hidden) renderChart();
  }
  let toastT = null;
  // A short message that appears for about two seconds and disappears.
  function toast(msg) {
    let t = $('.toast');
    if (!t) { t = document.createElement('div'); t.className = 'toast'; document.body.appendChild(t); }
    t.textContent = msg; t.hidden = false;
    clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), 2200);
  }

  /* ---------------- keyboard ---------------- */
  // Keyboard map for card ranks (T or 0 for ten) and suits (C D H S).
  const RANK_KEYS = { 2: 0, 3: 1, 4: 2, 5: 3, 6: 4, 7: 5, 8: 6, 9: 7, t: 8, 0: 8, j: 9, q: 10, k: 11, a: 12 };
  const SUIT_KEYS = { c: 0, d: 1, h: 2, s: 3 };
  // KEYBOARD SHORTCUTS. Speed matters at the table, so everything has a key.
  // Order of checks: typing in a text box, open windows (End session, help),
  // the "who won?" box, a rank waiting for its suit, then the action keys
  // (F fold, C call, P all-in, R raise, Enter follow the engine, Shift+Enter
  // follow the coach, I ask the coach, Z undo, N next hand).
  function onKey(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if ($('#tab-live').hidden && $('#helpModal').classList.contains('hidden') && $('#endModal').classList.contains('hidden')) return;
    const tgt = e.target;
    if (tgt.matches('input, select, textarea')) {
      if (tgt.id === 'raiseTo' && e.key === 'Enter') { e.preventDefault(); const v = Number(tgt.value); if (v) act('raise', v); tgt.blur(); }
      if (tgt.matches('[data-show]') && e.key === 'Enter') { e.preventDefault(); if (!settleByCards()) tgt.blur(); }
      if (e.key === 'Escape') tgt.blur();
      return;
    }
    const k = e.key.toLowerCase();
    const done = () => { e.preventDefault(); };
    if (!$('#endModal').classList.contains('hidden')) {
      if (k === 'escape' || k === 'enter') { done(); $('#endModal').classList.add('hidden'); }
      return;
    }
    if (!$('#helpModal').classList.contains('hidden')) {
      if (k === 'escape' || k === '?' || k === 'enter') { done(); toggleHelp(false); }
      return;
    }
    if (k === '-' || k === '_') { done(); zoomBy(-0.1); return; }
    if (k === '=' || k === '+') { done(); zoomBy(0.1); return; }
    if (k === '?') { done(); toggleHelp(true); return; }
    if (live.winnerPrompt) {
      const t = live.manual.table;
      const alive = t.seats.map((_, j) => j).filter((j) => t.inHand(j));
      if (['1', '2', '3'].includes(k) && alive.includes(+k - 1)) { done(); awardAndNext([+k - 1]); return; }
      if (k === 's') { done(); awardAndNext(alive); return; }
      if (k === 'enter') { done(); settleByCards(); return; }
      if (k === 'escape') { done(); live.winnerPrompt = false; renderEntry(); return; }
      return;
    }
    if (e.shiftKey && /^Digit[1-4]$/.test(e.code)) { done(); usePreset(+e.code.slice(5) - 1); return; }
    if (live.pending != null) {
      if (k in SUIT_KEYS) { done(); placeCard(live.pending * 4 + SUIT_KEYS[k]); return; }
      if (k === 'escape') { done(); live.pending = null; renderEntry(); return; }
      if (!(k in RANK_KEYS)) live.pending = null;
    }
    if (k in RANK_KEYS && !e.shiftKey) { done(); live.pending = RANK_KEYS[k]; renderEntry(); return; }
    switch (k) {
      case 'f': done(); act('fold'); break;
      case 'c': done(); act('call'); break;
      case 'p': done(); act('allin'); break;
      case 'r': done(); usePreset(0); break;
      case 'enter': case ' ': done(); if (e.shiftKey && k === 'enter') followCoach(); else followAI(); break;
      case 'i': done(); askCoach(); break;
      case 'z': done(); undo(); break;
      case 'n': done(); nextHand(); break;
      case 'backspace': done(); removeLastCard(); break;
      case 'escape': done(); live.cursor = null; renderEntry(); break;
      default:
    }
  }

  /* ---------------- events ---------------- */
  // Saves a setting and refreshes the advice, since most settings change the maths.
  function setSetting(k, v) { S[k] = v; save(); renderMode(); updateRec(true); renderLive(); }
  // Connects every button, box and key on the page to what it does. Run once at start-up.
  function bind() {
    $$('nav.tabs button').forEach((b) => b.addEventListener('click', () => {
      $$('nav.tabs button').forEach((x) => x.classList.toggle('active', x === b));
      ['live', 'results', 'setup'].forEach((t) => ($('#tab-' + t).hidden = t !== b.dataset.tab));
      if (b.dataset.tab === 'results') renderResults();
      if (b.dataset.tab === 'setup') renderSetup();
      b.blur();
    }));
    $$('#modeSeg button').forEach((b) => b.addEventListener('click', () => { setSetting('mode', b.dataset.mode); b.blur(); }));
    $('#multIn').addEventListener('change', (e) => setSetting('multiplier', Number(e.target.value) || 2));
    $('#keysBtn').addEventListener('click', () => toggleHelp(true));
    $('#helpClose').addEventListener('click', () => toggleHelp(false));
    $('#helpOk').addEventListener('click', () => toggleHelp(false));
    $('#helpModal').addEventListener('click', (e) => { if (e.target.id === 'helpModal') toggleHelp(false); });
    $('#zoomIn').addEventListener('click', () => zoomBy(0.1));
    $('#zoomOut').addEventListener('click', () => zoomBy(-0.1));
    $('#fsBtn').addEventListener('click', () => {
      if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen().catch(() => toast('Full screen is not available here — try F11'));
    });
    document.addEventListener('keydown', onKey);
    // buttons shouldn't keep focus, so Enter/Space stay global shortcuts
    // After a click, buttons let go of the keyboard focus, so Enter and Space keep
    // working as shortcuts instead of pressing the last clicked button again.
    document.addEventListener('mouseup', (e) => { const b = e.target.closest('button'); if (b) b.blur(); });

    // log bar
    $('#logDismiss').addEventListener('click', () => { live.logDismissed = true; renderLogBar(); });
    $$('#logBar [data-follow]').forEach((b) => b.addEventListener('click', () => {
      const h = live.lastLogged; if (!h) return;
      h.followed = b.dataset.follow === '1'; h.followedManual = true; save(); renderLogBar();
    }));
    $('#winnerRow').addEventListener('click', (e) => {
      const b = e.target.closest('[data-win]'); const h = live.lastLogged;
      if (!b || !h) return;
      h.winners = b.dataset.win === '__split' ? h.seatsStart.filter((s) => h.stacksEnd[s.name] > 0).map((s) => s.name) : [b.dataset.win];
      h.heroWon = h.winners.includes(h.heroName); save(); renderLogBar();
    });

    // entry panel
    $('#picker').addEventListener('click', (e) => { const b = e.target.closest('[data-card]'); if (b) placeCard(+b.dataset.card); });
    $('#tableView').addEventListener('click', (e) => { const b = e.target.closest('[data-slot]'); if (b) { const [tg, i] = b.dataset.slot.split(':'); slotClick(tg, +i); } });
    $$('#actBar [data-a]').forEach((b) => b.addEventListener('click', () => act(b.dataset.a)));
    $('#presets').addEventListener('click', (e) => { const b = e.target.closest('[data-p]'); if (b) usePreset(+b.dataset.p); });
    $('#raiseGo').addEventListener('click', () => { const v = Number($('#raiseTo').value); if (v) act('raise', v); });
    $('#followBtn').addEventListener('click', followAI);
    $('#undoBtn').addEventListener('click', undo);
    $('#nextBtn').addEventListener('click', nextHand);
    $('#winnerPrompt').addEventListener('click', (e) => {
      const b = e.target.closest('[data-w]'); if (!b) return;
      if (b.dataset.w === 'cards') { settleByCards(); return; }
      if (!b.dataset.w) { live.winnerPrompt = false; renderEntry(); return; }
      awardAndNext(b.dataset.w.split(',').map(Number));
    });

    $('#winnerPrompt').addEventListener('input', renderVerdict);

    // table setup
    $('#stackRows').addEventListener('change', (e) => {
      const m = manualState();
      if (e.target.dataset.stack != null) { m.stacks[+e.target.dataset.stack] = Math.max(0, Number(e.target.value) || 0); toast('Stack applies from the next deal'); }
      if (e.target.dataset.btn != null) m.nextButton = +e.target.dataset.btn;
    });
    $('#levelSel').addEventListener('change', (e) => {
      const m = manualState(); m.levelIdx = +e.target.value; m.levelManual = true;
      if (m.table && !m.table.handOver && !m.actions.length) { m.table = buildTable(m); publish(); } else renderTableSetup();
    });
    $('#levelAuto').addEventListener('change', (e) => { manualState().levelManual = !e.target.checked; });
    $('#newMatchBtn').addEventListener('click', () => newMatch(false));

    // results
    $('#scopeSel').addEventListener('change', renderResults);
    $('#matchSel').addEventListener('change', renderChart);
    $('#chartTableBtn').addEventListener('click', () => { chartAsTable = !chartAsTable; renderChart(); });
    $('#handTable').addEventListener('click', (e) => {
      const b = e.target.closest('[data-hf]'); if (!b) return;
      const h = db.hands.find((x) => x.id === b.dataset.hf); if (!h) return;
      const v = b.dataset.v === '1';
      h.followed = h.followed === v ? null : v; h.followedManual = true; save(); renderResults();
    });
    $('#expJson').addEventListener('click', () => SA.Store.download(`spin-advisor-${stamp()}.json`, SA.Store.exportJSON(db), 'application/json'));
    $('#expHands').addEventListener('click', () => SA.Store.download(`spin-hands-${stamp()}.csv`, SA.Store.exportHandsCSV(db, scope().hands), 'text/csv'));
    $('#expMatches').addEventListener('click', () => SA.Store.download(`spin-matches-${stamp()}.csv`, SA.Store.exportMatchesCSV(db, scope().matches), 'text/csv'));
    $('#impBtn').addEventListener('click', () => $('#impFile').click());
    $('#impFile').addEventListener('change', async (e) => {
      const f = e.target.files[0]; if (!f) return;
      try { const n = SA.Store.importJSON(db, await f.text()); save(true); toast(`Imported ${n} records`); renderResults(); }
      catch (err) { toast('Import failed: ' + err.message); }
      e.target.value = '';
    });

    // setup
    const sessField = (k, el) => $(el).addEventListener('change', (e) => { currentSession()[k] = e.target.value; save(); renderSetup(); renderLive(); });
    sessField('subject', '#subjIn'); sessField('condition', '#condSel'); sessField('notes', '#notesIn');
    $('#sessionSel').addEventListener('change', (e) => { db.currentSessionId = e.target.value; live.match = null; save(); renderSetup(); renderLive(); });
    $('#newSessionBtn').addEventListener('click', () => {
      const prev = currentSession();
      newSession(prev.subject, prev.condition, '');
      renderSetup(); renderLive(); toast('New session started');
    });
    const bindS = (el, k, conv) => $(el).addEventListener('change', (e) => setSetting(k, conv ? conv(e.target.value) : e.target.value));
    bindS('#namesIn', 'names', (v) => v.split(',').map((x) => x.trim()).filter(Boolean));
    bindS('#startStackIn', 'startStack', Number);
    bindS('#levelsIn', 'blindLevels');
    bindS('#hplIn', 'handsPerLevel', Number);
    bindS('#icmFromIn', 'icmFromMultiplier', Number);
    bindS('#payoutsIn', 'payouts');
    bindS('#pfIn', 'pushFoldBB', Number);
    bindS('#itIn', 'iterations', Number);
    $('#coachBtn').addEventListener('click', () => setCoachEnabled(!coachOn()));
    $('#coachOn').addEventListener('change', (e) => setCoachEnabled(e.target.checked));
    $('#coachAuto').addEventListener('change', (e) => { S.coach.auto = e.target.checked; save(); live.coach.key = ''; coachTick(); renderCoach(); });
    $('#coachModel').addEventListener('change', (e) => { S.coach.model = e.target.value; save(); live.coach.key = ''; renderSetupCoach(); coachTick(); renderCoach(); });
    $('#coachEffort').addEventListener('change', (e) => { S.coach.effort = e.target.value; save(); });
    $('#coachFast').addEventListener('change', (e) => { S.coach.fast = e.target.checked; save(); renderCoach(); });
    $('#coachSkip').addEventListener('change', (e) => { S.coach.skipObvious = e.target.checked; save(); live.coach.key = ''; coachTick(); renderCoach(); });
    $('#coachKeySave').addEventListener('click', () => { const v = $('#coachKeyIn').value.trim(); SA.Coach.setKey(v); $('#coachKeyIn').value = ''; renderSetupCoach(); toast(v ? 'Key saved in this browser' : 'Key removed'); live.coach.key = ''; coachTick(); renderCoach(); });
    $('#coachKeyMode').addEventListener('change', (e) => { SA.Coach.setKey(SA.Coach.getKey(), e.target.value); renderSetupCoach(); toast(e.target.value === 'tab' ? 'Key will be forgotten when this tab closes' : 'Key kept in this browser until you press Forget key'); });
    $('#coachKeyForget').addEventListener('click', () => { SA.Coach.setKey(''); coachReset(); renderSetupCoach(); renderCoach(); toast('Key removed from this browser — now revoke or let it expire in the Console'); });
    $('#coachKeyIn').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#coachKeySave').click(); });
    $('#coachTest').addEventListener('click', testCoachKey);
    $$('[data-endsess]').forEach((b) => b.addEventListener('click', endSession));
    $('#endClose').addEventListener('click', () => $('#endModal').classList.add('hidden'));
    $('#endModal').addEventListener('click', (e) => { if (e.target.id === 'endModal') $('#endModal').classList.add('hidden'); });
    $('#condSel').addEventListener('change', () => { coachReset(); coachTick(); renderCoach(); renderGuide(); });
    $('#coachCard').addEventListener('click', (e) => { const b = e.target.closest('[data-co]'); if (!b) return; if (b.dataset.co === 'ask') { live.coach.key = ''; askCoach(); } else if (b.dataset.co === 'follow') followCoach(); });
    $('#resetStats').addEventListener('click', () => { tracker.reset(); db.tracker = tracker.players; save(); renderSetup(); updateRec(true); renderLive(); toast('Opponent stats cleared'); });
    // Delete all data: asks first, also removes the API key, then reloads the page.
    $('#wipeBtn').addEventListener('click', () => {
      if (!confirm('Delete ALL sessions, matches, hands and opponent stats from this browser? Export first if you need them.')) return;
      localStorage.removeItem(SA.Store.KEY); SA.Coach.setKey(''); location.reload();
    });
    window.addEventListener('resize', () => { if (!$('#tab-results').hidden && !chartAsTable) renderChart(); });
    // Save immediately when the page is closed, so nothing waiting to be saved is lost.
    window.addEventListener('beforeunload', () => save(true));
  }

  // START-UP: make sure a session exists, apply the text size, connect the controls and draw the screen.
  /* ---------------- boot ---------------- */
  currentSession();
  applyZoom();
  bind();
  renderMode();
  renderLive();
  if (!S.seenIntro) toggleHelp(true);
  // In a coach session, load the SDK and open the connection now, so the first question is faster.
  if (coachOn()) { SA.Coach.preconnect(); SA.Coach.loadSDK().catch(() => {}); } // warm up before the first question
  // A few internals exposed for the automated browser tests.
  window.SpinAdvisorApp = { db, live, tracker, act, dealNext, nextHand, placeCard, followAI, awardAndNext }; // console / test hooks
})();
