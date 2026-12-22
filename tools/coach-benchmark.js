// ============================================================================
// FILE: tools/coach-benchmark.js  (does the AI coach add something on top of the engine?)
//
// WHAT THIS FILE IS FOR
// The maths engine treats every opponent's bets the same way. A coach that
// reads an opponent's history could, in principle, spot a habit and adjust.
// This benchmark measures whether it does, on simulated players:
//
//   1. Four opponent types play many simulated matches against the hero:
//        overbluff : bluffs far too much (bets most of its weak hands)
//        nobluff   : never bluffs (bets only real hands)
//        overfold  : folds too much after the flop (gives up a pair to any bet)
//        control   : the same rules with no added habit
//      The coach is never told which type it faces: players are anonymised
//      ("Opponent A/B") and it only sees their history, like in the app.
//   2. A warm-up phase lets habits show the way a real player would learn them:
//      in warm-up hands only (never scored), the hero calls every river bet up
//      to pot size, so showdowns reveal what each bot bets with.
//   3. The scored spots: every river decision the hero faces heads-up against
//      the bot under test. On the same spots it compares:
//        engine alone       : the engine's recommendation;
//        engine + coach     : the coach's decision (Claude, paid API);
//        perfect player     : the best choice for someone who knows the bot's
//                             rules but not its cards: the most anyone could gain.
//   4. Every choice is scored by its average value over all the hands the bot
//      could hold, each weighted by how likely its rules make it given
//      everything it did in the hand. That's the exact result of replaying the
//      spot endlessly with the bot's hidden cards re-drawn, so card luck plays
//      no part. Values are in big blinds (BB), compared with folding.
//
// HOW TO RUN IT
//   node tools/coach-benchmark.js --check         free: show what the coach receives, check habits are visible
//   node tools/coach-benchmark.js --offline       free: engine vs perfect player on the real spots
//   node tools/coach-benchmark.js --mock perfect  free: whole pipeline with a fake coach (testing only)
//   node tools/coach-benchmark.js --estimate      free: estimated cost for Haiku, Sonnet and Opus
//   node tools/coach-benchmark.js --model haiku   paid: asks the coach (asks for "yes" first)
// Other options: --model haiku|sonnet|opus, --effort low|medium|high, --seed 1.
//
// NUMBER OF SPOTS: fixed before any paid run (see SPOTS_PER_TYPE below and how
// it was chosen). Don't raise it after seeing results.
//
// SAFETY AND COST
// * The API key is read ONLY from the ANTHROPIC_API_KEY environment variable.
//   It is never printed, logged, or written to any file or output.
// * The estimated cost is printed first and nothing is sent until you type
//   "yes". The number of questions is fixed (one per spot).
// ============================================================================
'use strict';
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const C = require('./sim-core.js');
const SA = C.SA;
require(path.join(__dirname, '..', 'js', 'coach.js')); // the app's coach prompt, answer format and checks

const MODELS = { haiku: 'claude-haiku-5-5', sonnet: 'claude-sonnet-5-5', opus: 'claude-opus-5-5' };

// The number of scored spots per opponent type, chosen BEFORE any paid run
// with `--plan` (a pilot on a different seed, 1001): enough to detect, with
// 80% power at the 5% level and a 25% margin, a coach that captures half of
// the maximum possible gain against EACH habit bot on its own. The pilot asked
// for 78, 77 and 33 spots for the three habit bots, so 80 per type. Fixed: do
// not raise it after seeing results.
const SPOTS_PER_TYPE = 80;
const WARMUP_HANDS = 4000; // fixed: enough for each bot's river habits to show at showdown

/* ---------------------------------------------------------------------------
 * THE FOUR OPPONENT TYPES. Before the flop all four play the app's Nash
 * all-in charts (the same rules as the Nash bot in tools/sim-core.js). After
 * the flop they share these rules, and each habit changes exactly one thing:
 *   nobody has bet yet: strong hand -> bet 75% of the pot;
 *                       pair        -> bet 50% of the pot half the time;
 *                       nothing     -> bluff 75% of the pot at the "bluff" rate;
 *   facing a bet:       strong hand -> all-in (or call if it can't raise);
 *                       pair        -> call if the bet is at most 75% of the
 *                                      pot (bet included), otherwise fold;
 *                       nothing     -> fold.
 * ------------------------------------------------------------------------- */
const TYPES = {
  overbluff: { label: 'Bluffs far too much', bluff: { flop: 0.4, turn: 0.4, river: 0.9 }, foldPair: false },
  nobluff: { label: 'Never bluffs', bluff: { flop: 0, turn: 0, river: 0 }, foldPair: false },
  overfold: { label: 'Folds too much after the flop', bluff: { flop: 0.15, turn: 0.15, river: 0.3 }, foldPair: true },
  control: { label: 'No added habit (control)', bluff: { flop: 0.15, turn: 0.15, river: 0.3 }, foldPair: false },
};
const HABITS = ['overbluff', 'nobluff', 'overfold'];
// Neutral names: the coach sees "Opponent A/B" anyway, and nothing hints at the type.
const TARGET = 'Villain 1', FILLER = 'Villain 2';

// The bot's choice after the flop, as a list of possible actions with their
// probabilities. The same function plays the bot AND tells the perfect player
// how likely each action was, so the two always agree.
function oppDist(type, t, seat, hole, board) {
  const T = TYPES[type];
  const L = t.legal(seat), pot = t.pot();
  const str = C.postflopStrength(hole, board);
  const to = (x) => Math.max(L.minRaiseTo, Math.min(L.maxRaiseTo, Math.round(x)));
  const mix = (p, a, b) => (p >= 1 ? [[...a, 1]] : p <= 0 ? [[...b, 1]] : [[...a, p], [...b, 1 - p]]);
  if (L.toCall === 0) {
    if (!L.canRaise) return [['check', 0, 1]];
    if (str === 'strong') return [['raise', to(pot * 0.75), 1]];
    if (str === 'medium') return mix(0.5, ['raise', to(pot * 0.5)], ['check', 0]);
    return mix(T.bluff[t.street] || 0, ['raise', to(pot * 0.75)], ['check', 0]);
  }
  if (str === 'strong') return [[L.canRaise ? 'allin' : 'call', 0, 1]];
  if (str === 'medium') return [[!T.foldPair && L.toCall <= pot * 0.75 ? 'call' : 'fold', 0, 1]];
  return [['fold', 0, 1]];
}
function sample(dist, r) {
  let x = r();
  for (const d of dist) { if (x < d[2]) return d; x -= d[2]; }
  return dist[dist.length - 1];
}
function targetAction(type, t, seat, hole, board, r) {
  if (t.street === 'preflop') return C.botAction(t, seat, hole, board, 'nash', r); // Nash charts, no randomness
  const d = sample(oppDist(type, t, seat, hole, board), r);
  return [d[0], d[1]];
}

// What an action really does on this table (the table forgives some slips,
// e.g. "check" facing a bet becomes "call"): fold | check | call | aggr(to).
function outcome(t, seat, type, to) {
  const L = t.legal(seat);
  if (type === 'fold') return L.toCall === 0 ? { k: 'check' } : { k: 'fold' };
  if (type === 'check' || type === 'call') return { k: L.toCall > 0 ? 'call' : 'check' };
  const target = type === 'allin' ? L.maxRaiseTo : Math.max(L.minRaiseTo, Math.min(to || L.minRaiseTo, L.maxRaiseTo));
  return target <= t.currentBet ? { k: L.toCall > 0 ? 'call' : 'check' } : { k: 'aggr', to: target };
}
function recorded(a, currentBetBefore) {
  if (a.action === 'raise') return { k: 'aggr', to: a.to };
  if (a.action === 'allin') return a.to > currentBetBefore ? { k: 'aggr', to: a.to } : { k: 'call' };
  return { k: a.action };
}
const same = (x, y) => x.k === y.k && (x.k !== 'aggr' || Math.abs(x.to - y.to) < 1);

function cloneTable(t) { return Object.setPrototypeOf(JSON.parse(JSON.stringify(t)), SA.Table.prototype); }

/* ---------------------------------------------------------------------------
 * WHAT THE BOT COULD HOLD: every two-card hand it could have, weighted by how
 * likely its rules make everything it did in this hand. Only the hero's cards
 * and the board are removed (the folded third player's cards are unknown).
 * ------------------------------------------------------------------------- */
function posterior(tLive, heroSeat, botSeat, heroHole, board, type) {
  // Rebuild the hand from its start, keeping a copy of the table before each bot decision.
  const t0 = new SA.Table({ players: tLive.seats.map((s) => ({ name: s.name, stack: s.stack + s.committed })), button: tLive.button, sb: tLive.sb, bb: tLive.bb });
  t0.startHand();
  const decisions = [];
  for (const a of tLive.actions) {
    if (a.action === 'post') continue;
    if (a.seat === botSeat) decisions.push({ snap: cloneTable(t0), rec: recorded(a, t0.currentBet), street: a.street });
    t0.act(a.seat, a.action, a.to);
  }
  if (t0.pot() !== tLive.pot() || t0.toAct !== tLive.toAct) throw new Error('hand rebuild does not match');
  const dead = new Set([...heroHole, ...board]);
  const cards = Array.from({ length: 52 }, (_, i) => i).filter((c) => !dead.has(c));
  const nBoard = { flop: 3, turn: 4, river: 5 };
  const zero = () => 0;
  const combos = [], w = [];
  for (let i = 0; i < cards.length; i++) for (let j = i + 1; j < cards.length; j++) {
    const hole = [cards[i], cards[j]];
    let p = 1;
    for (const d of decisions) {
      if (d.street === 'preflop') {
        const a = C.botAction(d.snap, botSeat, hole, [], 'nash', zero);
        p *= same(outcome(d.snap, botSeat, a[0], a[1]), d.rec) ? 1 : 0;
      } else {
        const dist = oppDist(type, d.snap, botSeat, hole, board.slice(0, nBoard[d.street]));
        p *= dist.reduce((s, x) => s + (same(outcome(d.snap, botSeat, x[0], x[1]), d.rec) ? x[2] : 0), 0);
      }
      if (!p) break;
    }
    if (p > 0) { combos.push(hole); w.push(p); }
  }
  const tot = w.reduce((a, x) => a + x, 0);
  return { combos, w: w.map((x) => x / tot) };
}

/* ---------------------------------------------------------------------------
 * THE VALUE OF ONE HERO CHOICE, in BB compared with folding, averaged over
 * every hand the bot could hold and every random choice it could make. If the
 * bot bets or raises after the hero's choice, the hero's follow-up (call or
 * fold) is the best one given what the bot's rules imply. The same follow-up
 * rule is used for every decision maker, so only the first choice differs.
 * ------------------------------------------------------------------------- */
function value(spot, type, category, raiseTo) {
  const t2 = cloneTable(spot.table);
  const h = spot.seat, b = spot.botSeat, bbSize = spot.table.bb;
  const H0 = spot.table.seats[h].stack;
  t2.act(h, category, raiseTo);
  const H = t2.seats[h], B = t2.seats[b];
  if (H.folded) return 0;
  const dead = t2.seats.reduce((a, s, j) => a + (j !== h && j !== b ? s.committed : 0), 0);
  // Hero's final stack at a showdown, minus the stack they'd keep by folding.
  const sd = (hs, hc, bc, cmp) => {
    const m = Math.min(hc, bc);
    const share = cmp > 0 ? 1 : cmp === 0 ? 0.5 : 0;
    return hs + (hc > bc ? hc - bc : 0) + share * (dead + 2 * m) - H0;
  };
  const { combos, w, scores, heroScore } = spot.post;
  let ev = 0;
  if (t2.toAct !== b) { // the betting is over: straight to showdown
    for (let k = 0; k < combos.length; k++) ev += w[k] * sd(H.stack, H.committed, B.committed, heroScore - scores[k]);
    return ev / bbSize;
  }
  let accFold = 0, accCall = 0; // hero's two possible follow-ups if the bot bets or raises
  for (let k = 0; k < combos.length; k++) {
    const cmp = heroScore - scores[k];
    for (const d of oppDist(type, t2, b, combos[k], spot.board)) {
      const o = outcome(t2, b, d[0], d[1]), p = w[k] * d[2];
      if (o.k === 'fold') ev += p * (H.stack + dead + H.committed + B.committed - H0);
      else if (o.k !== 'aggr') ev += p * sd(H.stack, H.committed, B.committed + Math.min(t2.currentBet - B.bet, B.stack), cmp);
      else {
        const bc = B.committed + (o.to - B.bet);
        const add = Math.min(o.to - H.bet, H.stack);
        accFold += p * (H.stack - H0);
        accCall += p * sd(H.stack - add, H.committed + add, bc, cmp);
      }
    }
  }
  return (ev + Math.max(accFold, accCall)) / bbSize;
}

// The perfect player's candidate choices: fold, check or call, and a range of
// bet or raise sizes up to all-in.
function candidates(t, seat) {
  const L = t.legal(seat), pot = t.pot();
  const out = [];
  if (L.toCall > 0) out.push(['fold']);
  out.push([L.toCall > 0 ? 'call' : 'check']);
  if (L.canRaise) {
    const sizes = L.toCall > 0 ? [2.5, 3, 4].map((x) => x * L.currentBet) : [0.33, 0.5, 0.75, 1, 1.5].map((x) => L.currentBet + x * pot);
    const seen = new Set();
    for (const s of sizes) { const to = Math.max(L.minRaiseTo, Math.min(L.maxRaiseTo, Math.round(s))); if (!seen.has(to)) { seen.add(to); out.push(['raise', to]); } }
    out.push(['allin']);
  }
  return out;
}
function bestValue(spot, type, extra) {
  let best = -Infinity, arg = null;
  for (const c of candidates(spot.table, spot.seat).concat(extra || [])) {
    const v = value(spot, type, c[0], c[1]);
    if (v > best) { best = v; arg = c; }
  }
  return { v: best, choice: arg };
}

/* ---------------------------------------------------------------------------
 * PLAY ONE OPPONENT TYPE: warm-up, then collect the scored spots.
 * ------------------------------------------------------------------------- */
function runType(type, opt, nSpots, keepHistory) {
  const ti = Object.keys(TYPES).indexOf(type);
  Math.random = C.rng(C.mix(opt.seed + 99, 1000 + ti)); // the engine's own simulations, seeded
  const tracker = new SA.Tracker();
  const ctx = { mode: 'chip', tracker, pushFoldBB: 13, iterations: opt.iters };
  const counters = { decisions: 0, noAnswer: 0 };
  const history = [];
  const spots = [];
  const bots = [{ name: TARGET, kind: type }, { name: FILLER, kind: 'nash' }];
  for (let d = 0; spots.length < nSpots && d < 100000; d++) {
    for (let rot = 0; rot < 3 && spots.length < nSpots; rot++) {
      const key = C.mix(opt.seed + 11 + ti, d * 3 + rot);
      const r = C.rng(key); // the bots' coin flips for this match
      const heroPolicy = (i) => {
        const t = i.t, L = t.legal(i.seat);
        const warm = history.length < WARMUP_HANDS;
        // Warm-up only: call every river bet up to pot size, so habits show at showdown.
        if (warm && t.street === 'river' && L.toCall > 0 && L.toCall <= t.pot() - L.toCall) return ['call'];
        const h = C.heroAction(t, i.seat, i.hole, i.board, i.level, ctx, counters);
        if (!warm && h.rec && t.street === 'river' && spots.length < nSpots) {
          const live = t.seats.map((_, j) => j).filter((j) => t.inHand(j));
          const botSeat = live.find((j) => j !== i.seat);
          if (live.length === 2 && t.seats[botSeat].name === TARGET) {
            const board = i.board.slice();
            const post = posterior(t, i.seat, botSeat, i.hole, board, type);
            post.scores = post.combos.map((c) => SA.evalCards(c.concat(board), 7));
            post.heroScore = SA.evalCards(i.hole.concat(board), 7);
            spots.push({
              type, n: spots.length, seat: i.seat, botSeat, hole: i.hole.slice(), board, table: cloneTable(t), rec: h.rec, post,
              truth: i.deal.hole[botSeat].slice(), // the bot's real cards: only for the self-check, never for scoring
              payload: SA.Coach.buildPayload({ st: h.st, table: t, rec: h.rec, mode: 'chip', payouts: [1, 0, 0], multiplier: 2, hands: history, tracker, handNo: i.handNo + 1 }),
            });
          }
        }
        return h.act;
      };
      // Play the match: the filler is sim-core's Nash bot, the target uses targetAction.
      playWithTarget({ seed: opt.seed + ti, dealSet: d, rotation: rot, bots, tracker, ctx, history, heroPolicy, type, r });
    }
  }
  return { spots, history: keepHistory ? history : null, handsPlayed: history.length };
}

// Plays one match: the filler uses sim-core's Nash bot, the target this file's rules.
function playWithTarget(o) {
  const orig = C.botAction;
  return C.playMatch({
    seed: o.seed, dealSet: o.dealSet, rotation: o.rotation, bots: o.bots, tracker: o.tracker, ctx: o.ctx, history: o.history, heroPolicy: o.heroPolicy,
    botRng: o.r, botPolicy: (t, seat, hole, board, kind, r) => (kind === o.type ? targetAction(o.type, t, seat, hole, board, r) : orig(t, seat, hole, board, kind, r)),
  });
}

/* ---------------------------------------------------------------------------
 * SCORE THE SPOTS: engine, a given coach choice, and the perfect player.
 * ------------------------------------------------------------------------- */
function engineChoice(spot) {
  const r = spot.rec, L = spot.table.legal(spot.seat);
  return r.category === 'raise' ? ['raise', r.amount || L.minRaiseTo] : [r.category];
}
function scoreSpot(spot, coach) {
  const eng = engineChoice(spot);
  const vEng = value(spot, spot.type, eng[0], eng[1]);
  const vCoach = coach ? value(spot, spot.type, coach[0], coach[1]) : null;
  const best = bestValue(spot, spot.type, [eng].concat(coach ? [coach] : []));
  return { vEng, vCoach, vPerf: best.v, perfChoice: best.choice, eng, coach };
}

/* ---------------- statistics ---------------- */
const meanCI = (xs) => {
  const n = xs.length; if (!n) return { mean: 0, lo: 0, hi: 0, n: 0 };
  const m = xs.reduce((a, x) => a + x, 0) / n;
  const sd = n > 1 ? Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (n - 1)) : 0;
  return { mean: m, lo: m - (1.96 * sd) / Math.sqrt(n), hi: m + (1.96 * sd) / Math.sqrt(n), n, sd };
};
// Share of the maximum gain captured: total coach gain / total possible gain,
// with a 95% range from the usual approximation for a ratio of two averages.
function shareCI(g, m) {
  const n = g.length, gm = g.reduce((a, x) => a + x, 0) / n, mm = m.reduce((a, x) => a + x, 0) / n;
  if (!(mm > 1e-9)) return null;
  const r = gm / mm;
  const v = g.reduce((a, x, i) => a + (x - r * m[i]) ** 2, 0) / (n - 1) / n / (mm * mm);
  return { r, lo: r - 1.96 * Math.sqrt(v), hi: r + 1.96 * Math.sqrt(v) };
}
function changed(spot, row) {
  const a = row.eng, c = row.coach;
  if (a[0] !== c[0]) {
    // "check" and "call" (or "fold" when checking is free) mean the same thing on the table.
    const oa = outcome(spot.table, spot.seat, a[0], a[1]), oc = outcome(spot.table, spot.seat, c[0], c[1]);
    return !same(oa, oc) && !(oa.k === 'aggr' && oc.k === 'aggr' && Math.abs(oa.to - oc.to) < spot.table.bb);
  }
  return a[0] === 'raise' && Math.abs((a[1] || 0) - (c[1] || 0)) >= spot.table.bb;
}
function summarise(groups) {
  const out = {};
  for (const [name, list] of Object.entries(groups)) {
    const g = list.map((x) => x.row.vCoach - x.row.vEng), m = list.map((x) => x.row.vPerf - x.row.vEng);
    const ch = list.filter((x) => changed(x.spot, x.row));
    out[name] = {
      n: list.length, gain: meanCI(g), max: meanCI(m), share: shareCI(g, m),
      changed: ch.length, better: ch.filter((x) => x.row.vCoach > x.row.vEng + 0.005).length, worse: ch.filter((x) => x.row.vCoach < x.row.vEng - 0.005).length,
    };
  }
  return out;
}

/* ---------------- what the coach sees: habit visibility ---------------- */
function visibility(type, history) {
  const p = SA.Behavior.profile(history, TARGET, 0);
  const s = p.shown, rb = s.when_they_bet_or_raised_the_river;
  const nRiver = rb.strong + rb.medium + rb.weak;
  return {
    type, hands: p.hands,
    riverBetWhenNoBetYet: p.river.betWhenNoBetYet, riverSpots: p.river.noBetYetSpots,
    riverBetsShown: nRiver, riverBetsShownWeak: rb.weak,
    foldToBetAfterFlop: p.postflop.foldToBet, facedBetsAfterFlop: p.postflop.facedBets,
  };
}

/* ---------------- API ---------------- */
function makeClient(key) {
  require(path.join(__dirname, '..', 'js', 'vendor', 'anthropic-sdk.js')); // Anthropic's official SDK, bundled with the app
  const { Anthropic, betaJSONSchemaOutputFormat } = globalThis.AnthropicSDK;
  return { client: new Anthropic({ apiKey: key, maxRetries: 2, timeout: 120 * 1000 }), Anthropic, betaJSONSchemaOutputFormat };
}
async function askCoach(api, opt, payload) {
  const params = {
    model: opt.model,
    max_tokens: 16000,
    cache_control: { type: 'ephemeral' },
    system: SA.Coach.SYSTEM,
    output_config: { effort: opt.effort, format: api.betaJSONSchemaOutputFormat(SA.Coach.SCHEMA) },
    messages: [{ role: 'user', content: 'Current spot (JSON):\n' + JSON.stringify(payload) }],
  };
  // Same refusal fallback as the app (not available on Haiku).
  if (opt.model !== 'claude-haiku-5-5') { params.betas = ['server-side-fallback-2026-07-01']; params.fallbacks = 'default'; }
  const res = await api.client.beta.messages.parse(params);
  const u = res.usage || {};
  const usage = { input: u.input_tokens || 0, output: u.output_tokens || 0, cacheWrite: u.cache_creation_input_tokens || 0, cacheRead: u.cache_read_input_tokens || 0 };
  const cost = SA.Coach.costOf(usage, res.model || opt.model, 'standard');
  if (res.stop_reason === 'refusal') return { error: 'refused', cost };
  if (res.stop_reason === 'max_tokens') return { error: 'cut off (max_tokens)', cost };
  if (!res.parsed_output || !res.parsed_output.action) return { error: 'unreadable answer', cost };
  return { advice: res.parsed_output, cost };
}

// Input tokens from the real size of the questions (about 3.5 characters per
// token); typical output about 2,000 tokens (what the earlier Haiku run used);
// worst case if every answer used the full 16,000-token limit.
function estimateCost(model, spots) {
  const P = SA.Coach.PRICES[model];
  const inTok = spots.reduce((a, s) => a + Math.ceil((SA.Coach.SYSTEM.length + JSON.stringify(SA.Coach.SCHEMA).length + JSON.stringify(s.payload).length) / 3.5) + 300, 0);
  return { inTok, typical: (inTok * P[0] + spots.length * 2000 * P[3]) / 1e6, worst: (inTok * P[0] + spots.length * 16000 * P[3]) / 1e6 };
}

/* ---------------- main ---------------- */
function args() {
  const a = process.argv.slice(2), o = {};
  for (let i = 0; i < a.length; i++) if (a[i].startsWith('--')) o[a[i].slice(2)] = a[i + 1] && !a[i + 1].startsWith('--') ? a[++i] : true;
  return {
    model: MODELS[String(o.model || 'haiku').toLowerCase()] || String(o.model),
    effort: ['low', 'medium', 'high'].includes(o.effort) ? o.effort : 'medium',
    seed: Number(o.seed) || 1,
    iters: Number(o.iters) || 1500,
    spots: Number(o.spots) || SPOTS_PER_TYPE, // testing only: the real run uses SPOTS_PER_TYPE
    out: o.out || null,
    check: !!o.check, offline: !!o.offline, estimate: !!o.estimate, plan: !!o.plan,
    mock: typeof o.mock === 'string' ? o.mock : null,
  };
}
function collectAll(opt, nSpots, log) {
  const all = [];
  for (const type of Object.keys(TYPES)) {
    const t0 = Date.now();
    const r = runType(type, opt, nSpots, false);
    if (log) console.log(`  ${TYPES[type].label}: ${r.spots.length} spots after ${r.handsPlayed} simulated hands (${Math.round((Date.now() - t0) / 1000)} s)`);
    all.push(...r.spots);
  }
  // Ask in a mixed order (type by type, in turn) so a run stopped early stays balanced.
  const byType = Object.keys(TYPES).map((ty) => all.filter((s) => s.type === ty));
  const order = [];
  for (let i = 0; i < nSpots; i++) for (const l of byType) if (l[i]) order.push(l[i]);
  return order;
}
const f2 = (x) => (x >= 0 ? '+' : '') + x.toFixed(2);
const pc = (x) => Math.round(x * 100) + '%';

async function main() {
  const opt = args();

  if (opt.check) {
    // Step 1: what the coach receives, and whether each habit is visible in it.
    console.log(`Checking what the coach sees after ${WARMUP_HANDS} warm-up hands (free, no API)...`);
    const rows = [];
    let example = null;
    for (const type of Object.keys(TYPES)) {
      const r = runType(type, opt, 1, true);
      rows.push(visibility(type, r.history.slice(0, WARMUP_HANDS)));
      if (type === 'overbluff') example = r.spots[0];
    }
    console.log('\nType | river: bets when no bet yet | river bets shown (weak) | fold to a bet after the flop');
    for (const v of rows) console.log(`${TYPES[v.type].label} | ${v.riverBetWhenNoBetYet}% of ${v.riverSpots} | ${v.riverBetsShown} (${v.riverBetsShownWeak} weak) | ${v.foldToBetAfterFlop}% of ${v.facedBetsAfterFlop}`);
    if (example) console.log('\nOne full example of what the coach receives (bot that bluffs far too much):\n' + JSON.stringify(example.payload, null, 1));
    return;
  }

  if (opt.plan) {
    // How many spots are needed: a pilot on a different seed, engine vs perfect only.
    const pilot = Object.assign({}, opt, { seed: opt.seed + 1000 });
    console.log('Planning the sample size with a pilot (seed ' + pilot.seed + ', 60 spots per type, free)...');
    const spots = collectAll(pilot, 60, true);
    const m = {};
    for (const s of spots) { const r = scoreSpot(s, null); (m[s.type] = m[s.type] || []).push(r.vPerf - r.vEng); }
    for (const ty of Object.keys(TYPES)) { const c = meanCI(m[ty]); console.log(`  ${TYPES[ty].label}: maximum possible gain ${f2(c.mean)} BB per spot (95% range ${f2(c.lo)} to ${f2(c.hi)})`); }
    // A "useful" coach captures half of the maximum gain. Model: on each spot it
    // plays perfectly with probability 1/2, otherwise like the engine. Spots
    // needed to detect that with 80% power at the 5% level, plus a 25% margin.
    const need = (xs) => {
      const mu = xs.reduce((a, x) => a + x, 0) / xs.length, m2 = xs.reduce((a, x) => a + x * x, 0) / xs.length;
      const delta = 0.5 * mu, sigma2 = 0.5 * m2 - 0.25 * mu * mu;
      return { delta, n: Math.ceil((((1.96 + 0.8416) ** 2) * sigma2) / (delta * delta) * 1.25) };
    };
    const per = HABITS.map((ty) => { const r = need(m[ty]); console.log(`  ${TYPES[ty].label}: useful gain ${f2(r.delta)} BB per spot needs ${r.n} spots`); return r.n; });
    const pooled = need(HABITS.flatMap((ty) => m[ty]));
    console.log(`  Three habit bots together: useful gain ${f2(pooled.delta)} BB per spot needs ${pooled.n} spots in total`);
    console.log(`  Spots per type so that each habit bot on its own has enough: ${Math.ceil(Math.max(...per) / 10) * 10}`);
    return;
  }

  if (!SA.Coach.PRICES[opt.model]) { console.error(`Unknown model "${opt.model}". Use --model haiku, sonnet or opus.`); process.exit(1); }
  const isTest = opt.offline || opt.estimate || opt.mock;

  // The key check comes before any long computation, for the paid run.
  const KEY = isTest ? '' : process.env.ANTHROPIC_API_KEY || '';
  const scrub = (msg) => (KEY ? String(msg).split(KEY).join('[redacted]') : String(msg));
  if (!isTest) {
    if (!KEY.trim()) {
      console.error('ANTHROPIC_API_KEY is not set, so the coach cannot be asked.\n'
        + 'In PowerShell, set it for this terminal only, then run the script again:\n'
        + '  $env:ANTHROPIC_API_KEY = "sk-ant-..."\n'
        + '  node tools/coach-benchmark.js --model haiku\n'
        + 'The key is read only from this variable. It is never printed or saved.');
      process.exit(1);
    }
    if (!process.stdin.isTTY) { console.error('This script asks for confirmation before spending money. Run it in an interactive terminal.'); process.exit(1); }
  }

  console.log(`Collecting ${opt.spots} river spots per opponent type (after ${WARMUP_HANDS} warm-up hands each)...`);
  const spots = collectAll(opt, opt.spots, true);

  if (opt.estimate || !isTest) {
    console.log(`\n${spots.length} questions (one per spot). Estimated cost (effort ${opt.effort}):`);
    for (const [name, id] of Object.entries(MODELS)) {
      const c = estimateCost(id, spots);
      console.log(`  ${name.padEnd(6)} about $${c.typical.toFixed(2)} (at most $${c.worst.toFixed(2)} if every answer used the full token limit), ~${Math.round(c.inTok / spots.length)} input tokens each`);
    }
    if (opt.estimate) { console.log('Nothing was sent.'); return; }
  }

  let ask;
  let cost = 0, failed = 0;
  if (opt.offline) ask = null;
  else if (opt.mock) {
    // Testing only: a fake coach. "engine" copies the engine, "perfect" plays perfectly,
    // "call" always checks or calls. Nothing is sent and nothing is saved unless --out is given.
    ask = async (s) => {
      if (opt.mock === 'engine') return engineChoice(s);
      if (opt.mock === 'perfect') return bestValue(s, s.type).choice;
      return [s.table.legal(s.seat).toCall > 0 ? 'call' : 'check'];
    };
  } else {
    if (!(await confirm(`Type yes to send ${spots.length} questions to ${opt.model}: `))) { console.log('Cancelled. Nothing was sent.'); return; }
    const api = makeClient(KEY);
    ask = async (s, i) => {
      let ans;
      try { ans = await askCoach(api, opt, s.payload); }
      catch (e) {
        const fatal = e instanceof api.Anthropic.AuthenticationError || e instanceof api.Anthropic.PermissionDeniedError;
        console.error(`Question ${i + 1} failed: ${scrub(e.message || e)}`);
        if (fatal) throw new Error('Stopping: the key was rejected or has no access to this model.');
        failed++; return null;
      }
      cost += ans.cost || 0;
      if (ans.error) { failed++; console.log(`  ${i + 1}: no usable answer (${ans.error})`); return null; }
      const c = SA.Coach.normalize(ans.advice, s.table.legal(s.seat));
      return c.category === 'raise' ? ['raise', c.raiseTo] : [c.category];
    };
  }

  const scored = [];
  for (let i = 0; i < spots.length; i++) {
    const s = spots[i];
    let coach = null;
    if (ask) {
      try { coach = await ask(s, i); } catch (e) { console.error(scrub(e.message)); break; }
      if (!coach) continue;
    }
    scored.push({ spot: s, row: scoreSpot(s, coach) });
    if (ask && !opt.mock && (i + 1) % 20 === 0) console.log(`  ${i + 1}/${spots.length} answered, about $${cost.toFixed(3)} so far`);
  }

  if (!ask) {
    console.log('\nEngine vs perfect player (free, no coach):');
    for (const ty of Object.keys(TYPES)) {
      const l = scored.filter((x) => x.spot.type === ty);
      const c = meanCI(l.map((x) => x.row.vPerf - x.row.vEng));
      console.log(`  ${TYPES[ty].label}: ${l.length} spots, maximum possible gain ${f2(c.mean)} BB per spot (95% range ${f2(c.lo)} to ${f2(c.hi)})`);
    }
    return;
  }

  const groups = { 'All three habit bots': scored.filter((x) => HABITS.includes(x.spot.type)) };
  for (const ty of Object.keys(TYPES)) groups[TYPES[ty].label] = scored.filter((x) => x.spot.type === ty);
  const S = summarise(groups);
  const text = report(opt, S, cost, failed, scored.length);
  console.log('\n' + text.console);
  if (opt.mock && !opt.out) { console.log('(Mock run: testing only, nothing saved.)'); return; }
  const out = opt.out || path.join(__dirname, '..', 'docs', 'coach-benchmark-results.md');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, text.md);
  console.log(`Results saved to ${path.relative(process.cwd(), out)} (the file contains no key).`);
}

function confirm(q) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(q, (a) => { rl.close(); resolve(String(a).trim().toLowerCase() === 'yes'); });
  });
}

function report(opt, S, cost, failed, n) {
  const row = (name, s) => {
    const sh = s.share ? `${pc(s.share.r)} (${pc(s.share.lo)} to ${pc(s.share.hi)})` : 'no gain possible';
    return `| ${name} | ${s.n} | **${f2(s.gain.mean)}** (${f2(s.gain.lo)} to ${f2(s.gain.hi)}) | ${f2(s.max.mean)} (${f2(s.max.lo)} to ${f2(s.max.hi)}) | ${sh} | ${s.changed}: ${s.better} better, ${s.worse} worse |`;
  };
  const verdict = (g) => (g.lo > 0 ? 'the coach adds a significant gain' : g.hi < 0 ? 'the coach makes things significantly worse' : 'no significant difference (not proven)');
  const all = S['All three habit bots'];
  const mockNote = opt.mock ? `\n> **MOCK RUN (testing only):** the "coach" here is a fake that ${opt.mock === 'engine' ? 'copies the engine' : opt.mock === 'perfect' ? 'plays perfectly' : 'always checks or calls'}. These are not coach results.\n` : '';
  const md = [
    '# Coach benchmark results (simulated)',
    mockNote,
    '> **Simulated opponents, not real people.** Four bot types with fixed rules: one bluffs far too much, one never bluffs, one folds too much after the flop, and a control with no added habit. The coach is never told which one it faces. Every choice is scored by its average value over all the hands the bot could hold (no card luck), in BB per spot compared with folding.',
    '',
    `Generated by \`node tools/coach-benchmark.js\` on ${new Date().toLocaleDateString('en-CA')}. Model: \`${opt.model}\`, effort ${opt.effort}, seed ${opt.seed}. ${SPOTS_PER_TYPE} river spots per opponent type (fixed before the run), each after ${WARMUP_HANDS} warm-up hands.`,
    '',
    '| Opponent | Spots | Coach gain over the engine, BB per spot (95% range) | Maximum possible gain (perfect player) | Share of the maximum captured | Spots where the coach changed the engine\'s play |',
    '|---|---|---|---|---|---|',
    ...Object.entries(S).map(([k, s]) => row(k, s)),
    '',
    `* **Main result (three habit bots together):** ${f2(all.gain.mean)} BB per spot (95% range ${f2(all.gain.lo)} to ${f2(all.gain.hi)}): ${verdict(all.gain)}.`,
    `* **Answers:** ${n} usable, ${failed} without a usable answer. Cost: about $${cost.toFixed(2)}.`,
    '* **The perfect player** knows the bot\'s rules but not its cards. Its gain over the engine is the most any adviser could add on these spots.',
    '* **Scoring:** if the bot bets or raises after the first choice, the follow-up (call or fold) is the best one for every decision maker, so only the first choice is compared.',
    '* **Caveats:** simple bots with one fixed habit each; real players are more varied and change over time.',
    '',
  ].join('\n');
  const consoleText = [
    `Coach gain over the engine, three habit bots together: ${f2(all.gain.mean)} BB per spot (95% range ${f2(all.gain.lo)} to ${f2(all.gain.hi)}): ${verdict(all.gain)}.`,
    ...Object.entries(S).map(([k, s]) => `  ${k}: gain ${f2(s.gain.mean)} (${f2(s.gain.lo)} to ${f2(s.gain.hi)}), max ${f2(s.max.mean)}, share ${s.share ? pc(s.share.r) : 'n/a'}, changed ${s.changed} (${s.better} better, ${s.worse} worse)`),
    `Answers: ${n} usable, ${failed} failed. Cost: about $${cost.toFixed(3)}.`,
  ].join('\n');
  return { md, console: consoleText };
}

if (require.main === module) main().catch((e) => { console.error(String(e && e.message ? e.message : e).split(process.env.ANTHROPIC_API_KEY || '\u0000').join('[redacted]')); process.exitCode = 1; });
module.exports = { TYPES, oppDist, posterior, value, bestValue, candidates, runType, collectAll, scoreSpot, visibility, outcome, recorded, same };
