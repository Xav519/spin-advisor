// ============================================================================
// FILE: tools/sim-core.js  (shared simulation code for the benchmarks)
//
// WHAT THIS FILE IS FOR
// Plays complete, simulated 3-player Spin & Go matches in Node, with no
// browser and no typing. It reuses the app's own code: the table rules
// (table.js), the hand evaluator (cards.js) and the decision engine
// (advisor.js). The "hero" seat always follows the engine's recommendation,
// exactly like pressing Enter (Follow AI) in the app. The other two seats are
// simple bots with known styles, so we can measure whether following the
// engine actually wins more than the 33.3% that pure chance would give.
//
// USED BY: tools/benchmark.js and tools/coach-benchmark.js.
//
// WHY SIMULATION
// Real games are slow, noisy and need consenting players. A simulation can
// play thousands of matches in minutes against opponents whose habits we
// know, so it answers one narrow question: does the engine beat these bots?
// It does NOT show how the engine does against real people.
// ============================================================================
'use strict';
const path = require('path');
for (const f of ['cards', 'data', 'equity', 'table', 'model', 'tracker', 'advisor', 'behavior']) require(path.join(__dirname, '..', 'js', f + '.js'));
const SA = globalThis.SA;
SA.resetCaches();

// The app's default game settings (js/store.js), so the simulation plays the
// same Spin & Go structure the app is set up for.
const DEFAULTS = {
  startStack: 500,
  levels: '10/20, 15/30, 20/40, 30/60, 40/80, 50/100, 60/120, 80/160, 100/200, 120/240, 150/300, 200/400'
    .split(',').map((x) => x.trim().split('/').map(Number)),
  handsPerLevel: 6,
  pushFoldBB: 13,
  iterations: 1500,
  maxHands: 400, // safety stop; with rising blinds a match ends long before this
};

// A small seeded random number generator ("mulberry32"). The same seed always
// gives the same numbers, so every run of the benchmark is repeatable.
function rng(seed) {
  let s = seed >>> 0;
  return function () {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// Mixes two numbers into one seed, so each (deal set, hand number) pair gets
// its own, repeatable shuffle.
const mix = (a, b) => (Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x632be5ab, 0xc2b2ae35)) >>> 0;

// DUPLICATE DEALS: the deck for hand number k of deal set d depends only on
// (seed, d, k), never on who sits where. Seat 0 always gets cards 0-1, seat 1
// cards 2-3, seat 2 cards 4-5, and the board is cards 6-10. The same deal set
// is then played three times with the players rotated, so the hero gets each
// seat's cards once. Luck from the cards largely cancels out.
function dealFor(seed, dealSet, handNo) {
  const r = rng(mix(mix(seed, dealSet), handNo));
  const deck = Array.from({ length: 52 }, (_, i) => i);
  for (let i = 51; i > 0; i--) { const j = Math.floor(r() * (i + 1)); const t = deck[i]; deck[i] = deck[j]; deck[j] = t; }
  return { hole: [[deck[0], deck[1]], [deck[2], deck[3]], [deck[4], deck[5]]], board: deck.slice(6, 11) };
}
const boardLen = { preflop: 0, flop: 3, turn: 4, river: 5, showdown: 5 };

/* ---------------------------------------------------------------------------
 * THE BOTS. Each style is a deliberately simple, known strategy.
 *   nash   : before the flop, goes all-in and calls all-ins with exactly the
 *            Nash push/fold ranges the app stores. A sound, "unexploitable"
 *            baseline. After the flop: bets and calls with decent hands.
 *   tight  : the same, but with ranges half as wide: folds too much.
 *   loose  : calls all-ins with ranges 2.5 times wider than Nash: calls too much.
 *   random : picks a random legal action. The weakest possible opponent.
 *   bluffer: plays like nash, but bluffs the river with most weak hands
 *            (its hidden leak, used by the coach benchmark).
 * ------------------------------------------------------------------------- */
const STYLES = {
  nash: { push: 1, call: 1 },
  tight: { push: 0.5, call: 0.5 },
  loose: { push: 1.3, call: 2.5 },
  bluffer: { push: 1, call: 1 },
};

// How strong a hand is after the flop, in three simple buckets:
//   strong = two pair or better that uses the player's own cards;
//   medium = a pair made with one of the player's own cards;
//   weak   = nothing beyond what the board shows.
function postflopStrength(hole, board) {
  const cat = SA.evalCards(hole.concat(board), 2 + board.length) >> 20;
  const boardCat = SA.evalCards(board.slice(), board.length) >> 20;
  if (cat >= 2 && cat > boardCat) return 'strong';
  if (cat === 1 && boardCat === 0) return 'medium';
  return 'weak';
}

// Picks one action for a bot. Returns [type, raiseTo].
function botAction(t, seat, hole, board, style, r) {
  const L = t.legal(seat);
  const me = t.seats[seat];
  const bb = t.bb;
  const clampTo = (x) => Math.max(L.minRaiseTo, Math.min(L.maxRaiseTo, Math.round(x)));

  if (style === 'random') {
    const opts = L.toCall > 0 ? [['fold', 0.35], ['call', 0.35], ['raise', 0.15], ['allin', 0.15]] : [['check', 0.5], ['raise', 0.3], ['allin', 0.2]];
    let x = r(), pick = opts[opts.length - 1][0];
    for (const [a, w] of opts) { if (x < w) { pick = a; break; } x -= w; }
    if (pick === 'raise') return L.canRaise ? ['raise', clampTo(L.currentBet + Math.max(bb, t.pot() * 0.7))] : [L.toCall ? 'call' : 'check'];
    if (pick === 'allin' && !L.canRaise) return [L.toCall ? 'call' : 'check'];
    return [pick];
  }

  const W = STYLES[style];
  // Effective stack in big blinds: the most this bot can win or lose here.
  const others = t.seats.filter((s, j) => j !== seat && !s.out && !s.folded);
  const eff = Math.min(me.stack + me.bet, Math.max(0, ...others.map((s) => s.stack + s.bet)));
  const S = eff / bb;

  if (t.street === 'preflop') {
    const pct = SA.classPercentile(SA.classId(hole[0], hole[1])); // 0.02 = top 2% of hands
    const pos = t.positions();
    const three = t.activeCount() === 3;
    const vol = t.actions.filter((a) => a.street === 'preflop' && a.action !== 'post');
    const raised = t.currentBet > bb;
    const limped = !raised && vol.some((a) => a.action === 'call');
    const inRange = (w) => pct <= Math.min(1, w);
    if (!raised && !limped) {
      // Nobody has entered the pot: all-in or fold, using the Nash all-in tables.
      if (seat === pos.bb) return ['check'];
      const key = three && seat === pos.btn ? 'three.btnPush' : 'hu.sbPush';
      return inRange(W.push * SA.Model.nash(key, S)) ? ['allin'] : ['fold'];
    }
    if (!raised && limped) {
      if (L.toCall === 0) return ['check'];
      return inRange(0.7 * W.push * SA.Model.nash('hu.sbPush', S)) ? ['allin'] : ['fold'];
    }
    // Facing a raise or an all-in: answer with the matching Nash calling range,
    // or, for unusual spots, the range that fits the price (pot odds).
    const raisers = vol.filter((a) => a.action === 'raise' || a.action === 'allin');
    const callers = vol.filter((a) => a.action === 'call');
    let key = null;
    if (three && raisers.length === 1 && raisers[0].seat === pos.btn) {
      if (seat === pos.sb) key = 'three.sbCall';
      else if (seat === pos.bb) key = callers.length ? 'three.bbOver' : 'three.bbCall';
    } else if (raisers.length === 1 && seat === pos.bb && callers.length === 0) key = 'hu.bbCall';
    const width = key ? SA.Model.nash(key, S) : SA.Model.callWidthForOdds(L.toCall / (t.pot() + L.toCall));
    return inRange(W.call * width) ? ['allin'] : ['fold'];
  }

  // After the flop.
  const str = postflopStrength(hole, board);
  const pot = t.pot();
  if (L.toCall === 0) {
    if (str === 'strong') return L.canRaise ? ['raise', clampTo(pot * 0.67)] : ['check'];
    if (style === 'bluffer' && t.street === 'river' && str === 'weak' && r() < 0.75) return L.canRaise ? ['raise', clampTo(pot)] : ['check'];
    if (str === 'medium' && style !== 'tight' && r() < 0.5) return L.canRaise ? ['raise', clampTo(pot * 0.5)] : ['check'];
    return ['check'];
  }
  if (str === 'strong') return L.canRaise ? ['allin'] : ['call'];
  if (str === 'medium') {
    if (style === 'tight') return ['fold'];
    if (style === 'loose' || L.toCall <= pot * 0.75) return ['call'];
    return ['fold'];
  }
  if (style === 'loose' && r() < 0.25) return ['call'];
  return ['fold'];
}

/* ---------------------------------------------------------------------------
 * THE HERO: asks the engine and does exactly what it says (like Follow AI).
 * ------------------------------------------------------------------------- */
function heroState(t, seat, hole, board, level) {
  return SA.normalizeState(t.snapshot({
    heroSeat: seat, heroCards: hole.map(SA.cardStr), board: board.map(SA.cardStr), level,
  }));
}
function heroAction(t, seat, hole, board, level, ctx, counters) {
  const st = heroState(t, seat, hole, board, level);
  let rec;
  try { rec = SA.Advisor.recommend(st, ctx); } catch (e) { rec = null; }
  if (!rec || !rec.category) {
    counters.noAnswer++;
    return { act: [t.legal(seat).toCall ? 'fold' : 'check'], rec: null, st };
  }
  counters.decisions++;
  if (rec.category === 'raise') return { act: ['raise', rec.amount || t.legal(seat).minRaiseTo], rec, st };
  return { act: [rec.category], rec, st };
}

/* ---------------------------------------------------------------------------
 * ONE MATCH: three players, rising blinds, until one player has every chip.
 * players: [{ name, kind: 'hero' | <bot style> }], seated so that the hero is
 * in seat `rotation`. Returns the hero's result and a per-hand record.
 * Hooks (used by the coach benchmark):
 *   onHeroSpot(info) is called before each hero decision;
 *   heroPolicy(info) replaces "always follow the engine": it gets
 *     { t, seat, hole, board, level, handNo, decision, deal } and returns
 *     [type, raiseTo] (used by the advice benchmark's weak players);
 *   botPolicy(t, seat, hole, board, kind, rng) replaces botAction for the
 *     bots (used by the coach benchmark's opponent types);
 *   history (array) collects hand records in the app's format.
 * ------------------------------------------------------------------------- */
function playMatch(o) {
  const { seed, dealSet, rotation, bots, tracker, ctx, botRng, history, onHeroSpot, heroPolicy } = o;
  const botPolicy = o.botPolicy || botAction;
  const cfg = Object.assign({}, DEFAULTS, o.cfg || {});
  const counters = o.counters || { decisions: 0, noAnswer: 0 };
  // Seat the players: hero first in the list, then the two bots, rotated.
  const list = [{ name: 'Hero', kind: 'hero' }].concat(bots);
  const seatOf = (k) => (rotation + k) % 3;
  const players = new Array(3);
  list.forEach((p, k) => (players[seatOf(k)] = p));
  const heroSeat = seatOf(0);
  let stacks = [cfg.startStack, cfg.startStack, cfg.startStack];
  let button = 0;
  let bbSum = 0, hands = 0, handNo = 0, heroDecisions = 0;
  while (stacks.filter((s) => s > 0).length > 1 && handNo < cfg.maxHands) {
    const lv = Math.min(Math.floor(handNo / cfg.handsPerLevel), cfg.levels.length - 1);
    const [sb, bb] = cfg.levels[lv];
    const t = new SA.Table({ players: players.map((p, j) => ({ name: p.name, stack: stacks[j] })), button, sb, bb });
    t.startHand();
    const deal = dealFor(seed, dealSet, handNo);
    const heroStart = stacks[heroSeat];
    let guard = 0;
    while (!t.handOver && guard++ < 200) {
      const seat = t.toAct;
      const board = deal.board.slice(0, boardLen[t.street]);
      if (seat === heroSeat && heroPolicy) {
        const a = heroPolicy({ t, seat, hole: deal.hole[seat], board, level: lv + 1, handNo, decision: heroDecisions++, deal });
        t.act(seat, a[0], a[1]);
      } else if (seat === heroSeat) {
        const h = heroAction(t, seat, deal.hole[seat], board, lv + 1, ctx, counters);
        if (onHeroSpot) onHeroSpot({ t, seat, deal, board, level: lv + 1, rec: h.rec, st: h.st, handNo, players, stacks: stacks.slice() });
        t.act(seat, h.act[0], h.act[1]);
      } else {
        const a = botPolicy(t, seat, deal.hole[seat], board, players[seat].kind, botRng);
        t.act(seat, a[0], a[1]);
      }
    }
    let shown = {};
    if (t.needsShowdown) {
      const scores = t.seats.map((_, j) => (t.inHand(j) ? SA.evalCards(deal.hole[j].concat(deal.board), 7) : 0));
      t.showdown(scores);
      t.seats.forEach((s, j) => { if (t.inHand(j) && j !== heroSeat) shown[s.name] = deal.hole[j].map(SA.cardStr).join(' '); });
    }
    const end = t.seats.map((s) => s.stack);
    if (heroStart > 0) { bbSum += (end[heroSeat] - heroStart) / bb; hands++; }
    // Teach the engine's opponent tracker, as the app does after every hand.
    const seatsStart = players.map((p, j) => ({ name: p.name, start: stacks[j] }));
    tracker.processHand({ seats: seatsStart, buttonSeat: t.button, sb, bb, actions: t.actions });
    if (history) {
      const stacksEnd = {}; players.forEach((p, j) => (stacksEnd[p.name] = end[j]));
      history.push({
        final: true, handNo: handNo + 1, heroName: 'Hero', sb, bb, buttonSeat: t.button, seatsStart, actions: t.actions,
        board: deal.board.slice(0, boardLen[t.street] || 5).map(SA.cardStr).join(' '), shown, stacksEnd,
        winners: (t.winners || []).map((j) => players[j].name),
      });
    }
    stacks = end;
    // Move the button to the next player who still has chips.
    do { button = (button + 1) % 3; } while (stacks[button] <= 0 && stacks.some((s) => s > 0));
    handNo++;
  }
  const heroWon = stacks[heroSeat] > 0 && stacks.filter((s) => s > 0).length === 1;
  return { heroWon, unfinished: stacks.filter((s) => s > 0).length > 1, hands, bbSum, handsPlayed: handNo };
}

/* ---------------------------------------------------------------------------
 * STATISTICS
 * ------------------------------------------------------------------------- */
// Wilson 95% interval for a win rate: k wins out of n.
function wilson(k, n, z = 1.96) {
  if (!n) return [0, 0];
  const p = k / n, d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d, w = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [Math.max(0, c - w), Math.min(1, c + w)];
}
// BB per hand with a 95% interval. Hands inside one match are not independent,
// so the uncertainty is computed per match (a "ratio estimator" over matches),
// which is the honest way to do it.
function bbPerHandCI(matches, z = 1.96) {
  const m = matches.length;
  const Y = matches.reduce((a, x) => a + x.bbSum, 0), N = matches.reduce((a, x) => a + x.hands, 0);
  if (!N || m < 2) return { mean: 0, lo: 0, hi: 0 };
  const r = Y / N, nBar = N / m;
  const ss = matches.reduce((a, x) => a + (x.bbSum - r * x.hands) ** 2, 0);
  const se = Math.sqrt(ss / (m * (m - 1))) / nBar;
  return { mean: r, lo: r - z * se, hi: r + z * se };
}

module.exports = { SA, DEFAULTS, STYLES, rng, mix, dealFor, botAction, heroAction, heroState, postflopStrength, playMatch, wilson, bbPerHandCI, boardLen };
