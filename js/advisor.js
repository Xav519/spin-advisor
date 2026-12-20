// ============================================================================
// FILE: js/advisor.js  (the maths engine: one recommended play)
//
// WHAT THIS FILE IS FOR
// This is the brain of the app. Every time it's your turn, it looks at the
// table and answers one question: which play earns the most on average?
// It returns one action (fold, check, call, raise to X, all-in), a one-line
// reason with the deciding numbers, and a list of details for the screen.
//
// HOW IT DECIDES, IN FOUR STEPS
//   1. Read the spot: positions, stacks, amount to call, your hand's strength.
//   2. Estimate each opponent's range from what they did (using model.js and
//      the habits counted by tracker.js).
//   3. Value each option by simulation (equity.js): deal the rest of the hand
//      thousands of times and see where the chips end up.
//   4. Turn the final stacks into what really matters: chips in a
//      winner-take-all game, or prize money (ICM) when 2nd and 3rd also pay.
//      Then pick the best option.
//
// WHERE THE RULES COME FROM
// * Short stacks before the flop: an exact "decision tree" (evalAllIn) that
//   lists every way the hand can go after an all-in.
// * Deeper stacks: standard opening ranges plus a realised-equity estimate.
// * After the flop: opponents' ranges are narrowed street by street from their
//   bets and calls, then your equity is compared with the price of the call.
// Every threshold used here is explained in plain words in HOW-IT-WORKS.md,
// section 4.
//
// It runs entirely on your computer, in a few thousandths of a second.
// ============================================================================

/* Decision engine: one recommended play + rationale for the hero's current spot.
 *
 * Preflop all-in decisions (push / call / fold) are scored by expected value over modeled opponent
 * ranges: every call/fold branch is enumerated and each showdown is Monte-Carlo simulated with exact
 * side pots, then valued by chip count (winner-take-all) or ICM prize equity (3-way payouts).
 * Deeper-stacked and postflop spots use equity vs narrowed ranges, pot odds and stack-to-pot ratio. */
(function (g) {
  'use strict';
  const SA = (g.SA = g.SA || {});

  /* ---------- state normalization (manual table snapshots) ---------- */
  // Reads a number safely: anything that isn't a real number becomes the default d.
  function num(v, d) { const x = Number(v); return Number.isFinite(x) ? x : d; }
  // Cleans up a table snapshot before the engine uses it: parses the cards,
  // fills in missing values with safe defaults, and works out the street from the
  // number of board cards. Defensive on purpose: a half-entered hand must never
  // crash the engine. deadExtra is money in the pot that belongs to no seat.
  function normalizeState(raw) {
    if (!raw || !Array.isArray(raw.seats)) return null;
    const seats = raw.seats.map((s, i) => {
      const stack = Math.max(0, num(s.stack, 0)), bet = Math.max(0, num(s.bet, 0));
      const committed = Math.max(bet, num(s.committed, bet));
      const out = !!s.out || (stack === 0 && committed === 0);
      return {
        name: String(s.name || 'Seat ' + (i + 1)), stack, bet, committed, out,
        folded: !!s.folded && !out, allIn: !out && (!!s.allIn || stack === 0),
        cards: SA.parseCards(s.cards),
      };
    });
    const blinds = raw.blinds || {};
    const sb = num(raw.sb, num(blinds.sb, 10)), bb = num(raw.bb, num(blinds.bb, 20));
    const board = SA.parseCards(raw.board);
    const streetByBoard = ['preflop', 'preflop', 'preflop', 'flop', 'turn', 'river'][board.length] || 'river';
    const sumC = seats.reduce((a, s) => a + s.committed, 0);
    const pot = Math.max(sumC, num(raw.pot, sumC));
    const heroSeat = num(raw.heroSeat, 0);
    let heroCards = SA.parseCards(raw.heroCards);
    if (!heroCards.length && seats[heroSeat]) heroCards = seats[heroSeat].cards;
    return {
      v: raw.v || 1,
      matchId: raw.matchId != null ? String(raw.matchId) : null,
      handId: raw.handId != null ? String(raw.handId) : null,
      level: num(raw.level, num(blinds.level, null)),
      street: raw.street || streetByBoard,
      heroSeat, heroCards, board, seats, sb, bb, pot, deadExtra: pot - sumC,
      buttonSeat: num(raw.buttonSeat, 0),
      toAct: raw.toAct == null ? null : num(raw.toAct, null),
      actions: Array.isArray(raw.actions) ? raw.actions.map((a) => ({
        seat: num(a.seat, -1), action: String(a.action || '').toLowerCase(), amount: num(a.amount, 0), to: num(a.to, 0), street: a.street || 'preflop',
      })) : [],
      handOver: !!raw.handOver,
      result: raw.result || null,
      matchResult: raw.matchResult || null,
      multiplier: raw.multiplier != null ? num(raw.multiplier, null) : null,
    };
  }

  /* ---------- helpers ---------- */
  // Short helpers: M() is the range model, pct formats 0.33 as "33%", fmtBB rounds to one decimal.
  const M = () => SA.Model;
  const pct = (x) => Math.round(x * 100) + '%';
  const fmtBB = (x) => (Math.round(x * 10) / 10).toFixed(1);

  // THE VALUE FUNCTION: how much a set of final stacks is worth to the hero.
  //   * chip mode (winner-take-all): simply the hero's chips, because the chance
  //     of winning the match equals your share of the chips;
  //   * ICM mode (2nd and 3rd paid): the hero's expected share of the prize pool.
  // Every option is scored with this, so the whole engine switches between chips
  // and prize money just by changing this one function.
  function makeValue(st, ctx) {
    const h = st.heroSeat;
    if (ctx.mode === 'icm') {
      const pays = ctx.payouts && ctx.payouts.length ? ctx.payouts : [0.8, 0.1, 0.1];
      return (stacks) => SA.icm(stacks, pays)[h];
    }
    return (stacks) => stacks[h];
  }

  // Gathers everything the decision rules need about the current spot, once:
  // positions, amount to call, the opponents still in the hand (in acting order),
  // everyone's chips at the start of the hand, the effective stack, the hero's
  // hand kind and its "top X%" rank, and the cards already seen.
  function analyze(st, ctx) {
    const pos = M().positions(st);
    const h = st.heroSeat, hero = st.seats[h];
    const bb = st.bb || 1;
    const maxBet = Math.max(...st.seats.map((s) => s.bet));
    const toCall = Math.min(Math.max(0, maxBet - hero.bet), hero.stack);
    const n = st.seats.length;
    const order = [];
    for (let k = 1; k < n; k++) { const j = (h + k) % n; if (!st.seats[j].out && !st.seats[j].folded) order.push(j); }
    const start = st.seats.map((s) => (s.out ? 0 : s.stack + s.committed));
    // Effective stack: the most the hero can win or lose in this hand, which is
    // the smaller of the hero's stack and the biggest opponent's stack.
    const effChips = Math.min(start[h], Math.max(0, ...order.map((j) => start[j])));
    const stats = (j) => (ctx.tracker ? ctx.tracker.stats(st.seats[j].name) : null);
    const cls = st.heroCards.length === 2 ? SA.classId(st.heroCards[0], st.heroCards[1]) : -1;
    const dead = new Uint8Array(52);
    st.heroCards.concat(st.board).forEach((c) => (dead[c] = 1));
    return {
      st, ctx, pos, h, hero, bb, maxBet, toCall, order, start, effChips, effBB: effChips / bb, stats, cls,
      heroPct: cls >= 0 ? SA.classPercentile(cls) : 1, label: cls >= 0 ? SA.classLabel(cls) : '',
      V: makeValue(st, ctx), dead, samplerCache: new Map(), iters: ctx.iterations || 1500,
    };
  }
  // Building a sampler takes some work, so each range's sampler is built once per decision and reused.
  function samplerFor(A, range) {
    let s = A.samplerCache.get(range);
    if (!s) { s = SA.makeSampler(range, A.dead); A.samplerCache.set(range, s); }
    return s;
  }
  // Formats a difference in value: in big blinds (chip mode) or % of the prize pool (ICM mode).
  function fmtEV(A, d) {
    if (A.ctx.mode === 'icm') return (d >= 0 ? '+' : '') + (d * 100).toFixed(2) + '% prize equity';
    return (d >= 0 ? '+' : '') + (d / A.bb).toFixed(2) + ' BB';
  }
  const fmtMag = (A, d) => fmtEV(A, Math.abs(d)).replace('+', '');
  function prefActions(A, j) {
    return A.st.actions.filter((a) => a.seat === j && a.street === 'preflop' && a.action !== 'post');
  }
  // Opponents' voluntary preflop actions so far (calls, raises, all-ins). Empty means nobody has entered the pot.
  function voluntaryBefore(A) {
    return A.st.actions.filter((a) => a.street === 'preflop' && a.action !== 'post' && a.action !== 'fold' && a.action !== 'check' && a.seat !== A.h);
  }

  /* ---------- all-in evaluator ----------
   * heroAct: 'shove' | 'fold'
   * specs: opponents in action order: {seat, kind:'in', range} or
   *        {seat, kind:'decide', pCall, callRange, pOver, overRange} */
  // THE ALL-IN DECISION TREE: the heart of short-stack play.
  // For "hero goes all-in" (or "hero folds"), list every way the hand can go:
  //   * nobody calls: hero wins the pot without a showdown;
  //   * one opponent calls: simulate hero vs that opponent;
  //   * both call: simulate all three, with exact side pots.
  // Each branch has a probability (from the opponents' calling ranges). Each
  // showdown is simulated, the final stacks are valued with makeValue, and the
  // expected value is the sum of probability x value over all branches.
  // specs describes each opponent: already all-in ("in", with their range) or
  // still to decide ("decide", with their chance and range of calling).
  function evalAllIn(A, heroAct, specs) {
    const st = A.st, h = A.h, n = st.seats.length;
    const base = st.seats.map((s) => s.committed);
    const heroIn = heroAct !== 'fold';
    const ins = specs.filter((s) => s.kind === 'in');
    const dec = specs.filter((s) => s.kind === 'decide');
    const scen = [];
    if (!dec.length) scen.push({ p: 1, callers: [] });
    else if (dec.length === 1) {
      const d = dec[0];
      scen.push({ p: 1 - d.pCall, callers: [] }, { p: d.pCall, callers: [[d, d.callRange]] });
    } else {
      const [d1, d2] = dec;
      scen.push({ p: (1 - d1.pCall) * (1 - d2.pCall), callers: [] });
      scen.push({ p: d1.pCall * (1 - d2.pOver), callers: [[d1, d1.callRange]] });
      scen.push({ p: (1 - d1.pCall) * d2.pCall, callers: [[d2, d2.callRange]] });
      scen.push({ p: d1.pCall * d2.pOver, callers: [[d1, d1.callRange], [d2, d2.overRange]] });
    }
    let ev = 0, pAllFold = 0, eqAcc = 0, eqW = 0;
    for (const sc of scen) {
      // Branches with less than a 0.2% chance barely change the answer, so they're skipped to save time.
      if (sc.p < 0.002) continue;
      const contrib = base.slice();
      const live = new Array(n).fill(false);
      const ranges = {};
      let maxTo = 0;
      if (heroIn) { contrib[h] = A.start[h]; live[h] = true; maxTo = contrib[h]; }
      for (const s of ins) { maxTo = Math.max(maxTo, base[s.seat]); }
      for (const s of ins) { contrib[s.seat] = Math.min(A.start[s.seat], Math.max(base[s.seat], maxTo)); live[s.seat] = true; ranges[s.seat] = s.range; }
      for (const [d, r] of sc.callers) { contrib[d.seat] = Math.min(A.start[d.seat], Math.max(base[d.seat], maxTo)); live[d.seat] = true; ranges[d.seat] = r; }
      const L = [];
      for (let j = 0; j < n; j++) if (live[j]) L.push(j);
      const potTot = contrib.reduce((a, b) => a + b, 0) + st.deadExtra;
      const finalsBase = A.start.map((s, j) => s - contrib[j]);
      // Hero folded and nobody is all-in: we don't know who will win the pot later,
      // so assume each remaining player is equally likely to take it.
      if (L.length === 0) { // hero folded, nobody all-in: pot goes to a remaining player (unknown) -> average
        const rem = A.order;
        let v = 0;
        rem.forEach((w) => { const f = finalsBase.slice(); f[w] += potTot; v += A.V(f); });
        ev += sc.p * (rem.length ? v / rem.length : A.V(finalsBase));
        continue;
      }
      if (L.length === 1) {
        const f = finalsBase.slice(); f[L[0]] += potTot;
        ev += sc.p * A.V(f);
        if (L[0] === h) pAllFold += sc.p;
        continue;
      }
      const players = L.map((j) => (j === h ? { hand: st.heroCards } : { sampler: samplerFor(A, ranges[j]) }));
      if (players.some((p) => p.sampler && p.sampler.size === 0)) continue;
      // Even when the hero folds, their cards are out of the deck, so they are kept
      // "dead" in the simulation of the others' showdown.
      const extra = heroIn ? null : st.heroCards;
      const score = new Array(n).fill(0);
      let vSum = 0, eqSum = 0;
      const done = SA.mcRun(players, st.board, A.iters, (s) => {
        let best = -1;
        for (let k = 0; k < L.length; k++) { score[L[k]] = s[k]; if (s[k] > best) best = s[k]; }
        const win = SA.settle(contrib, live, score);
        if (st.deadExtra > 0) { const ws = L.filter((j) => score[j] === best); ws.forEach((j) => (win[j] += st.deadExtra / ws.length)); }
        const f = finalsBase.slice();
        for (let j = 0; j < n; j++) f[j] += win[j];
        vSum += A.V(f);
        if (heroIn) eqSum += win[h] / potTot;
      }, extra);
      if (!done) continue;
      ev += sc.p * (vSum / done);
      if (heroIn) { eqAcc += sc.p * (eqSum / done); eqW += sc.p; }
    }
    return { ev, pAllFold, pCalled: heroIn ? 1 - pAllFold : 0, eqCalled: eqW ? eqAcc / eqW : 0 };
  }

  /* ---------- preflop range models ---------- */
  // The range of an opponent who is already all-in, based on how it happened:
  //   * all-in only because the blind took their last chips: any two cards;
  //   * called or re-shoved over someone else's all-in: a Nash calling range;
  //   * shoved after someone limped: a tighter range (55% of a normal shove);
  //   * shoved first: the Nash all-in range for their seat.
  // Each is then scaled by that player's own habits (push or call factor).
  function shoveRangeOf(A, j) {
    const st = A.st, me = st.seats[j];
    const others = A.start.filter((_, k) => k !== j && !st.seats[k].out);
    const S = Math.min(A.start[j], Math.max(...others)) / A.bb;
    const acts = st.actions.filter((a) => a.street === 'preflop' && a.action !== 'post');
    const idx = acts.findIndex((a) => a.seat === j && (a.action === 'allin' || a.action === 'raise'));
    const before = idx >= 0 ? acts.slice(0, idx) : acts;
    const raisedBefore = before.some((a) => a.action === 'raise' || a.action === 'allin');
    const limpedBefore = before.some((a) => a.action === 'call');
    const sts = A.stats(j);
    let w;
    const lab = A.pos.labels[j];
    const firstShover = before.find((a) => a.action === 'allin' || a.action === 'raise');
    if (idx < 0 && me.allIn) w = 1; // all-in from posting a blind
    else if (raisedBefore) {
      // this player called / re-shoved over an earlier all-in
      const fromBTN = firstShover && A.pos.labels[firstShover.seat] === 'BTN' && A.pos.active === 3;
      const callsBefore = before.filter((a) => a.seat !== firstShover.seat && (a.action === 'call' || a.action === 'allin')).length;
      const key = fromBTN ? (lab === 'SB' ? 'three.sbCall' : callsBefore ? 'three.bbOver' : 'three.bbCall') : null;
      w = (key ? M().nash(key, S) : M().nash('hu.bbCall', S) * 0.85) * (sts ? sts.callFactor : 1);
    }
    else if (limpedBefore) w = M().nash('hu.sbPush', S) * 0.55 * (sts ? sts.pushFactor : 1);
    else {
      const key = A.pos.active === 3 && lab === 'BTN' ? 'three.btnPush' : 'hu.sbPush';
      w = M().nash(key, S) * (sts ? sts.pushFactor : 1);
    }
    return SA.topRange(M().clamp(w, 0.02, 1));
  }
  // The widest range an opponent can still have, given what they already did
  // this hand. Someone who raised with their top 42% can't call with more than
  // that, so their calling range is capped by it.
  function priorWidth(A, j) {
    const acts = prefActions(A, j);
    const lab = A.pos.labels[j];
    const sts = A.stats(j);
    if (acts.some((a) => a.action === 'raise' || a.action === 'allin')) return M().openWidth(lab, sts);
    if (acts.some((a) => a.action === 'call')) return M().limpWidth(lab, sts);
    return 1;
  }
  /* is the villain effectively all-in (raised >= 60% of their chips)? */
  // A raise of 60% or more of a player's chips counts as all-in: they can't sensibly fold any more.
  function committed(A, j) {
    const s = A.st.seats[j];
    return s.allIn || (s.bet > A.bb && s.bet >= 0.6 * (s.stack + s.bet));
  }

  // If the hero goes all-in: how likely each opponent is to call, and with what.
  //   * classic spots (hero first in on the button, or hero vs the big blind):
  //     the Nash calling tables;
  //   * any other spot: the pot-odds rule from model.js (callWidthForOdds);
  //   * a second caller (over-calling) uses a narrower range.
  // Everything is scaled by the player's call factor and capped by what they
  // already showed (priorWidth).
  function shoveSpecs(A) {
    const st = A.st;
    const heroTo = A.start[A.h];
    const potNow = st.pot;
    const unopened = voluntaryBefore(A).length === 0;
    const heroLab = A.pos.labels[A.h];
    const specs = [];
    let firstDecider = true;
    for (const j of A.order) {
      const s = st.seats[j];
      if (committed(A, j)) { specs.push({ seat: j, kind: 'in', range: shoveRangeOf(A, j) }); continue; }
      const S = Math.min(A.start[j], heroTo) / A.bb;
      const callAmt = Math.min(A.start[j], heroTo) - s.committed;
      const finalPot = potNow + (heroTo - A.hero.committed) + callAmt;
      const sts = A.stats(j);
      const f = sts ? sts.callFactor : 1;
      const lab = A.pos.labels[j];
      let base, over;
      if (unopened && A.pos.active === 3 && heroLab === 'BTN') {
        base = lab === 'SB' ? M().nash('three.sbCall', S) : M().nash('three.bbCall', S);
        over = M().nash('three.bbOver', S);
      } else if (unopened && lab === 'BB') {
        base = M().nash('hu.bbCall', S);
        over = base * 0.55;
      } else {
        base = M().callWidthForOdds(callAmt / finalPot);
        over = base * 0.55;
      }
      const prior = priorWidth(A, j);
      const w = Math.min(M().clamp(base * f, 0.01, 1), prior);
      const wo = Math.min(M().clamp(over * f, 0.01, 1), prior);
      specs.push({
        seat: j, kind: 'decide',
        pCall: w / prior, callRange: SA.topRange(w),
        pOver: firstDecider ? w / prior : wo / prior, overRange: SA.topRange(wo),
      });
      firstDecider = false;
    }
    return specs;
  }
  /* specs used when hero folds (others' all-ins still play out) */
  // If the hero folds but someone is already all-in, the others still play it
  // out, and under ICM the result still affects the hero's prize money.
  function foldSpecs(A) {
    const specs = [];
    const anyIn = A.order.some((j) => committed(A, j));
    if (!anyIn) return specs;
    for (const j of A.order) {
      if (committed(A, j)) specs.push({ seat: j, kind: 'in', range: shoveRangeOf(A, j) });
      else {
        const S = A.start[j] / A.bb;
        const w = M().clamp(M().nash('hu.bbCall', S) * 0.8, 0.02, 1);
        specs.push({ seat: j, kind: 'decide', pCall: w, callRange: SA.topRange(w), pOver: w, overRange: SA.topRange(w) });
      }
    }
    return specs;
  }

  /* EV of a non-all-in continue (check / call / limp), approximated by realized equity */
  // Value of continuing without going all-in (calling a raise, limping, checking).
  // We can't simulate every future bet, so we use "realised equity": the hero's
  // equity times a realisation factor (0.75 to 0.85), because by just calling you
  // won't always get to see all the cards. The result goes through the same value
  // function, so ICM applies here too.
  function continueEV(A, heroCost, ranges, realize) {
    const st = A.st;
    const villains = ranges.map((r) => ({ sampler: samplerFor(A, r) })).filter((v) => v.sampler.size);
    const e = villains.length ? SA.equity(st.heroCards, st.board, villains, Math.round(A.iters * 1.3)).eq : 0.5;
    const potAfter = st.pot + heroCost;
    const heroGain = realize * e * potAfter;
    const f = A.st.seats.map((s) => (s.out ? 0 : s.stack));
    f[A.h] = A.hero.stack - heroCost + heroGain;
    const rest = potAfter - heroGain;
    if (A.order.length) A.order.forEach((j) => (f[j] += rest / A.order.length));
    return { ev: A.V(f), eq: e };
  }
  // Value of folding right now (the same tree, without the hero).
  function foldEV(A) {
    return evalAllIn(A, 'fold', foldSpecs(A)).ev;
  }

  // Builds the answer the screen shows: the action, the big label ("PUSH ALL-IN"),
  // its category (used to tell whether the hero followed it), its colour (tone),
  // the one-line reason, and the list of details.
  function out(action, label, category, tone, rationale, details, extra) {
    return Object.assign({ action, label, category, tone, rationale, details: details || [] }, extra || {});
  }
  // The "Nash ... IN / OUT" line: whether the hero's hand is inside the textbook
  // Nash range for this spot. Shown as a reference only, because the engine's
  // own advice also adapts to the real opponents.
  function nashNote(A) {
    const S = A.effBB, lab = A.pos.labels[A.h];
    if (S > 25 || A.cls < 0) return null;
    const vb = voluntaryBefore(A);
    let key = null, what = '';
    if (!vb.length && lab === 'BTN' && A.pos.active === 3) { key = 'three.btnPush'; what = 'BTN push'; }
    else if (!vb.length && (lab === 'SB' || lab === 'BTN/SB')) { key = 'hu.sbPush'; what = 'SB push'; }
    else if (vb.length === 1 && lab === 'BB' && committed(A, vb[0].seat)) {
      const pl = A.pos.labels[vb[0].seat];
      key = A.pos.active === 3 && pl === 'BTN' ? 'three.bbCall' : 'hu.bbCall'; what = 'BB call';
    } else if (vb.length === 1 && lab === 'SB' && A.pos.active === 3 && committed(A, vb[0].seat)) { key = 'three.sbCall'; what = 'SB call'; }
    if (!key) return null;
    const inR = M().inNash(key, S, A.cls);
    return `Nash ${what} @${fmtBB(S)} BB: top ${pct(M().nash(key, S))} — ${A.label} is ${inR ? 'IN' : 'OUT'}`;
  }

  /* ---------- preflop ---------- */
  // PREFLOP DECISIONS. The rules are checked in this order:
  //   1. facing an all-in: call or fold, using the all-in tree;
  //   2. facing a normal raise: re-raise, go all-in, call or fold;
  //   3. big blind with a free check: go all-in, raise or check;
  //   4. small blind after the button limped: all-in, raise, complete or fold;
  //   5. first to enter the pot: depends on the effective stack (pure all-in-or-
  //      fold when short, raises and limps when deeper).
  // The exact thresholds are listed in HOW-IT-WORKS.md, section 4.7.
  function preflop(A) {
    const st = A.st, lab = A.pos.labels[A.h], bb = A.bb;
    const vb = voluntaryBefore(A);
    const shovers = A.order.filter((j) => committed(A, j));
    const raisers = A.order.filter((j) => !committed(A, j) && st.seats[j].bet > bb);
    const limpers = vb.filter((a) => a.action === 'call').map((a) => a.seat);
    const S = A.effBB;
    const pushMax = A.ctx.pushFoldBB || 13;
    const details = [
      { k: 'Hand', v: `${A.label} (top ${pct(A.heroPct)})` },
      { k: 'Position', v: lab },
      { k: 'Effective', v: `${fmtBB(S)} BB` },
    ];
    const nn = nashNote(A);
    if (nn) details.push({ k: 'Nash', v: nn });

    // Calling an all-in is compared with folding. If the hero has more chips and
    // someone could still act behind, going all-in (rather than calling) shuts
    // that player out of the pot.
    // facing an all-in (or a committing raise)
    if (shovers.length) {
      const sh = evalAllIn(A, 'shove', shoveSpecs(A));
      const fo = foldEV(A);
      const d = sh.ev - fo;
      const hasBehind = A.order.some((j) => !committed(A, j) && st.seats[j].stack > 0);
      const who = shovers.map((j) => st.seats[j].name).join(' + ');
      details.push({ k: 'Equity vs range', v: pct(sh.eqCalled) }, { k: 'Call vs fold', v: fmtEV(A, d) });
      const need = A.toCall / (st.pot + A.toCall);
      if (d > 0) {
        const lbl = A.hero.stack > A.toCall && hasBehind ? 'PUSH ALL-IN' : 'CALL ALL-IN';
        return out('CALL', lbl, 'allin', 'push',
          `${pct(sh.eqCalled)} equity vs ${who}'s shoving range; need ~${pct(need)} — calling is ${fmtEV(A, d)} at ${fmtBB(S)} BB.`, details, { ev: d });
      }
      return out('FOLD', 'FOLD', 'fold', 'fold',
        `Only ${pct(sh.eqCalled)} equity vs ${who}'s shoving range; calling costs ${fmtMag(A, d)} vs folding.`, details, { ev: d });
    }

    const sh = evalAllIn(A, 'shove', shoveSpecs(A));
    const pCallTxt = `called ${pct(sh.pCalled)}, ${pct(sh.eqCalled)} equity when called`;

    // The raiser is given their opening range; compare shoving, calling and folding.
    // facing a (non-all-in) raise
    if (raisers.length) {
      const r = raisers[raisers.length - 1];
      const rw = M().openWidth(A.pos.labels[r], A.stats(r));
      const fo = foldEV(A);
      const ca = continueEV(A, A.toCall, [SA.topRange(rw)], 0.85);
      const dS = sh.ev - fo, dC = ca.ev - fo;
      details.push({ k: 'Equity vs raise range', v: `${pct(ca.eq)} (top ${pct(rw)})` }, { k: 'Shove vs fold', v: fmtEV(A, dS) }, { k: 'Call vs fold', v: fmtEV(A, dC) });
      // Deep stacks and a top-5% hand: re-raise for value instead of shoving, to keep worse hands in.
      if (S > 25 && A.heroPct <= 0.05) {
        const to = Math.round(st.seats[r].bet * 3);
        return out('RAISE', `RAISE TO ${to}`, 'raise', 'raise', `Premium (${A.label}) deep at ${fmtBB(S)} BB — 3-bet for value.`, details, { amount: to });
      }
      if (dS >= dC && dS > 0) return out('PUSH', 'PUSH ALL-IN', 'allin', 'push', `3-bet shove ${fmtEV(A, dS)} vs fold (${pCallTxt}) at ${fmtBB(S)} BB.`, details, { ev: dS });
      if (dC > 0 && S > 10) return out('CALL', 'CALL', 'call', 'call', `${pct(ca.eq)} equity vs ${st.seats[r].name}'s raising range (top ${pct(rw)}); calling ${fmtEV(A, dC)} vs fold.`, details, { ev: dC });
      return out('FOLD', 'FOLD', 'fold', 'fold', `Shove ${fmtEV(A, dS)} and call ${fmtEV(A, dC)} both lose vs folding to ${st.seats[r].name}'s raise.`, details, { ev: 0 });
    }

    // Big blind when nobody raised: checking is free, so compare shoving and raising with checking.
    // BB option (limped pot)
    if (A.toCall === 0) {
      const rs = limpers.map((j) => SA.topRange(M().limpWidth(A.pos.labels[j], A.stats(j))));
      const ck = continueEV(A, 0, rs.length ? rs : [SA.topRange(1)], 0.8);
      const d = sh.ev - ck.ev;
      details.push({ k: 'Equity vs limp range', v: pct(ck.eq) }, { k: 'Shove vs check', v: fmtEV(A, d) });
      if (S <= 15 && d > 0) return out('PUSH', 'PUSH ALL-IN', 'allin', 'push', `Shove over the limp ${fmtEV(A, d)} vs checking (${pCallTxt}).`, details, { ev: d });
      if (S > 15 && A.heroPct <= 0.2) {
        const to = Math.round(bb * (3 + Math.max(0, limpers.length - 1)));
        return out('RAISE', `RAISE TO ${to}`, 'raise', 'raise', `${A.label} is top ${pct(A.heroPct)} — isolate the limp at ${fmtBB(S)} BB.`, details, { amount: to });
      }
      return out('CHECK', 'CHECK', 'check', 'check', `${pct(ck.eq)} vs limp range — take the free flop; shove is ${fmtEV(A, d)} vs check.`, details, { ev: 0 });
    }

    const fo = foldEV(A);
    const dS = sh.ev - fo;
    details.push({ k: 'Shove vs fold', v: fmtEV(A, dS) }, { k: 'If shove', v: pCallTxt });

    // Small blind after the button limped: shove, raise to isolate, complete (call) or fold.
    // limped pot, hero in SB (BTN limped)
    if (limpers.length) {
      const rs = limpers.map((j) => SA.topRange(M().limpWidth(A.pos.labels[j], A.stats(j)))).concat([SA.topRange(1)]);
      const cp = continueEV(A, A.toCall, rs, 0.75);
      const dC = cp.ev - fo;
      details.push({ k: 'Complete vs fold', v: fmtEV(A, dC) });
      if (S <= 15 && dS > dC && dS > 0) return out('PUSH', 'PUSH ALL-IN', 'allin', 'push', `Shove over the limp ${fmtEV(A, dS)} vs fold (${pCallTxt}).`, details, { ev: dS });
      if (S > 15 && A.heroPct <= 0.15) return out('RAISE', `RAISE TO ${Math.round(bb * 4)}`, 'raise', 'raise', `${A.label} (top ${pct(A.heroPct)}) — isolate the limper.`, details, { amount: Math.round(bb * 4) });
      if (dC > 0) return out('LIMP', 'CALL (COMPLETE)', 'call', 'call', `Cheap price (${fmtBB(A.toCall / bb)} BB into ${fmtBB(st.pot / bb)} BB) with ${pct(cp.eq)} 3-way equity.`, details, { ev: dC });
      return out('FOLD', 'FOLD', 'fold', 'fold', `Too weak to complete (${pct(cp.eq)} 3-way equity) and shoving is ${fmtEV(A, dS)}.`, details, { ev: 0 });
    }

    // Nobody has entered the pot yet. Short stacks play pure all-in-or-fold, which
    // is what the Nash maths covers best. Deeper stacks use standard raises and limps.
    // unopened, hero first in (BTN or SB)
    const isSB = lab === 'SB' || lab === 'BTN/SB';
    if (S <= pushMax) {
      if (dS > 0) return out('PUSH', 'PUSH ALL-IN', 'allin', 'push', `Profitable shove at ${fmtBB(S)} BB: ${fmtEV(A, dS)} vs fold (${pCallTxt}).`, details, { ev: dS });
      return out('FOLD', 'FOLD', 'fold', 'fold', `Shove loses ${fmtMag(A, dS)} vs folding at ${fmtBB(S)} BB (${pCallTxt}).`, details, { ev: dS });
    }
    if (S <= 20) {
      // With a premium hand, raise small to invite a re-shove from a worse hand instead of scaring everyone away.
      if (A.heroPct <= 0.08) {
        const to = Math.round(bb * (isSB ? 3 : 2));
        return out('RAISE', `RAISE ${isSB ? '3' : '2'}x (${to})`, 'raise', 'raise', `${A.label} is a premium at ${fmtBB(S)} BB — raise small to get called, re-shove is welcome.`, details, { amount: to });
      }
      if (dS > 0.15 * bb * (A.ctx.mode === 'icm' ? 0 : 1) && dS > 0) return out('PUSH', 'PUSH ALL-IN', 'allin', 'push', `Shove ${fmtEV(A, dS)} vs fold at ${fmtBB(S)} BB (${pCallTxt}).`, details, { ev: dS });
      if (isSB && A.heroPct <= 0.6) return out('LIMP', 'LIMP', 'call', 'call', `Top ${pct(A.heroPct)} — limp the SB vs BB at ${fmtBB(S)} BB; not strong enough to shove profitably.`, details);
      if (!isSB && A.heroPct <= 0.3) return out('RAISE', `RAISE 2x (${2 * bb})`, 'raise', 'raise', `Top ${pct(A.heroPct)} on the BTN — min-raise steal.`, details, { amount: 2 * bb });
      return out('FOLD', 'FOLD', 'fold', 'fold', `Top ${pct(A.heroPct)} is outside the ${isSB ? 'SB' : 'BTN'} range at ${fmtBB(S)} BB.`, details);
    }
    if (!isSB && A.heroPct <= 0.42) return out('RAISE', `RAISE 2x (${2 * bb})`, 'raise', 'raise', A.heroPct <= 0.08 ? `${A.label} is a premium — open for value at ${fmtBB(S)} BB.` : `Top ${pct(A.heroPct)} — standard BTN open at ${fmtBB(S)} BB.`, details, { amount: 2 * bb });
    if (isSB && A.heroPct <= 0.15) return out('RAISE', `RAISE 3x (${3 * bb})`, 'raise', 'raise', `Top ${pct(A.heroPct)} — raise for value from the SB.`, details, { amount: 3 * bb });
    if (isSB && A.heroPct <= 0.65) return out('LIMP', 'LIMP', 'call', 'call', `Top ${pct(A.heroPct)} — limp the SB and play a cheap flop vs the BB.`, details);
    return out('FOLD', 'FOLD', 'fold', 'fold', `Top ${pct(A.heroPct)} is too weak to open at ${fmtBB(S)} BB.`, details);
  }

  /* ---------- postflop ---------- */
  // The score of a pair of rank r, used below to give draws a "medium" strength.
  const PAIR = (r) => (1 << 20) | (r << 16);
  // How strong a hand is on a board, for sorting an opponent's range. Draws (one
  // card away from a flush or straight) are counted as medium pairs: a flush
  // draw like a pair of tens, an open-ended straight draw like a pair of sixes, a
  // gutshot like a pair of twos. Without this, a strong draw would look like
  // nothing, and nobody would ever be modelled as betting one.
  function strengthKey(c1, c2, board) {
    const cards = [c1, c2].concat(board);
    let s = SA.evalCards(cards, cards.length);
    if (board.length < 5) {
      const suit = [0, 0, 0, 0];
      cards.forEach((c) => suit[c & 3]++);
      const fd = [c1, c2].some((c) => suit[c & 3] === 4);
      let mask = 0;
      cards.forEach((c) => (mask |= 1 << (c >> 2)));
      let outs = 0;
      if (SA.straightHigh(mask) < 0) for (let r = 0; r < 13; r++) if (!((mask >> r) & 1) && SA.straightHigh(mask | (1 << r)) >= 0) outs++;
      if (fd) s = Math.max(s, PAIR(8));
      if (outs >= 2) s = Math.max(s, PAIR(4));
      else if (outs === 1) s = Math.max(s, PAIR(0));
    }
    return s;
  }
  // Keeps the strongest share of a range ("keep", e.g. 0.6 = strongest 60%).
  // The rest isn't removed but kept at 8% weight, because people do bluff and
  // slow-play, and a range with zero bluffs would make the engine fold too much.
  function narrow(list, board, keep) {
    const keyed = list.map((c) => [c, strengthKey(c[0], c[1], board)]).sort((a, b) => b[1] - a[1]);
    const tot = keyed.reduce((a, [c]) => a + c[2], 0);
    let acc = 0;
    return keyed.map(([c]) => { acc += c[2]; return acc - c[2] <= keep * tot ? c : [c[0], c[1], c[2] * 0.08]; });
  }
  // An opponent's range when the flop arrives, from their preflop story:
  // raised twice = top 10%, raised once = their opening range (top 14% if it was
  // a re-raise), called a raise = top 35%, limped = their limp range.
  function preflopRangeOf(A, j) {
    const acts = prefActions(A, j);
    const lab = A.pos.labels[j];
    const sts = A.stats(j);
    const raises = acts.filter((a) => a.action === 'raise' || a.action === 'allin').length;
    if (raises >= 2) return SA.topRange(0.1);
    if (raises === 1) {
      const all = A.st.actions.filter((a) => a.street === 'preflop' && a.action !== 'post');
      const idx = all.findIndex((a) => a.seat === j && (a.action === 'raise' || a.action === 'allin'));
      const reraise = all.slice(0, idx).some((a) => a.action === 'raise' || a.action === 'allin');
      return SA.topRange(reraise ? 0.14 : M().openWidth(lab, sts));
    }
    if (acts.some((a) => a.action === 'call')) {
      const all = A.st.actions.filter((a) => a.street === 'preflop' && a.action !== 'post');
      const idx = all.findIndex((a) => a.seat === j && a.action === 'call');
      const facedRaise = all.slice(0, idx).some((a) => a.action === 'raise' || a.action === 'allin');
      return SA.topRange(facedRaise ? 0.35 : M().limpWidth(lab, sts));
    }
    // Checked from the big blind: any hand, but the strongest 12% is weighted
    // down, since those hands would usually have raised.
    const r = SA.topRange(1); // checked BB: strong hands would usually have raised
    const top = SA.topRange(0.12);
    for (let i = 0; i < 169; i++) if (top[i] > 0) r[i] = 1 - 0.7 * top[i];
    return r;
  }
  // Narrows an opponent's range street by street from what they did:
  // a bet keeps their strongest 60%, a raise their strongest 35%, and a call
  // drops their weakest 30%. This is how the engine "reads the story" of a hand.
  function villainCombos(A, j) {
    let list = SA.makeSampler(preflopRangeOf(A, j), A.dead).combos();
    const boards = { flop: A.st.board.slice(0, 3), turn: A.st.board.slice(0, 4), river: A.st.board.slice(0, 5) };
    for (const street of ['flop', 'turn', 'river']) {
      const acts = A.st.actions.filter((a) => a.street === street);
      if (!acts.length || boards[street].length < { flop: 3, turn: 4, river: 5 }[street]) continue;
      let aggr = 0;
      for (const a of acts) {
        if (a.seat === j) {
          if (a.action === 'raise' || a.action === 'allin') list = narrow(list, boards[street], aggr ? 0.35 : 0.6);
          else if (a.action === 'call') list = narrow(list, boards[street], 0.7);
        }
        if (a.action === 'raise' || a.action === 'allin') aggr++;
      }
    }
    return list;
  }
  // ICM RISK PREMIUM (prize-money mode only). Imagine an all-in between the hero
  // and the biggest opponent. Under ICM, losing costs more than winning gains,
  // so the hero needs more equity than the chip maths alone would say. The
  // premium is that extra amount, and it's added to every postflop threshold.
  function riskPremium(A) {
    if (A.ctx.mode !== 'icm' || !A.order.length) return 0;
    const st = A.st;
    const j = A.order.reduce((b, k) => (st.seats[k].stack > st.seats[b].stack ? k : b), A.order[0]);
    const eff = Math.min(A.hero.stack, st.seats[j].stack);
    if (eff <= 0) return 0;
    const P = st.pot;
    const cur = st.seats.map((s) => (s.out ? 0 : s.stack));
    const w = cur.slice(), l = cur.slice(), f = cur.slice();
    w[A.h] += P + eff; w[j] -= eff;
    l[A.h] -= eff; l[j] += P + eff;
    f[j] += P;
    const Vw = A.V(w), Vl = A.V(l), Vf = A.V(f);
    if (Vw - Vl <= 0) return 0;
    return Math.max(0, (Vf - Vl) / (Vw - Vl) - eff / (P + 2 * eff));
  }

  // POSTFLOP DECISIONS: compare the hero's equity against the narrowed ranges
  // with the price being offered.
  //   * facing an all-in: the exact all-in calculation;
  //   * facing a bet: raise with a very strong hand, call if equity beats the pot
  //     odds plus a safety margin, otherwise fold;
  //   * nobody has bet: bet for value, bet small for protection, or check.
  function postflop(A) {
    const st = A.st, need = { flop: 3, turn: 4, river: 5 }[st.street];
    if (st.board.length < need) return out('NONE', `ENTER ${st.street.toUpperCase()}`, null, 'idle', `Board shows ${st.board.length} card(s) but the street is ${st.street}.`);
    const villains = A.order.map((j) => ({ seat: j, combos: villainCombos(A, j) }));
    const samplers = villains.map((v) => ({ sampler: SA.samplerFromCombos(v.combos) })).filter((v) => v.sampler.size);
    const e = SA.equity(st.heroCards, st.board, samplers, Math.round(A.iters * 1.6)).eq;
    const made = SA.categoryOf(SA.evalCards(st.heroCards.concat(st.board)));
    const pot = st.pot, toCall = A.toCall, stack = A.hero.stack;
    const spr = stack / Math.max(1, pot);
    const odds = toCall > 0 ? toCall / (pot + toCall) : 0;
    const rp = riskPremium(A);
    const multi = villains.length > 1;
    const vName = villains.length === 1 ? st.seats[villains[0].seat].name + "'s" : "opponents'";
    const details = [
      { k: 'Made hand', v: made },
      { k: 'Equity vs range', v: pct(e) },
      { k: 'Pot / SPR', v: `${fmtBB(pot / A.bb)} BB / ${spr.toFixed(1)}` },
    ];
    if (toCall > 0) details.push({ k: 'Pot odds', v: `need ${pct(odds)}` });
    if (rp > 0.005) details.push({ k: 'ICM risk premium', v: '+' + pct(rp) });
    // A call that would take 80% or more of the hero's chips is treated like facing an all-in.
    const facingAllIn = A.order.some((j) => st.seats[j].allIn) || toCall >= stack * 0.8;

    if (toCall > 0 && facingAllIn) {
      // exact all-in EV vs the narrowed ranges
      const specs = villains.filter((v) => st.seats[v.seat].allIn || st.seats[v.seat].bet > A.hero.bet)
        .map((v) => ({ seat: v.seat, kind: 'in', range: null, combos: v.combos }));
      if (specs.length === villains.length) {
        const ranges = {};
        specs.forEach((s) => { ranges[s.seat] = s.combos; });
        const sh = evalAllInCombos(A, ranges);
        const fo = A.V(st.seats.map((s, j) => (s.out ? 0 : j === A.h ? s.stack : s.stack + (j === villains[0].seat ? pot : 0))));
        const d = sh - fo;
        details.push({ k: 'Call vs fold', v: fmtEV(A, d) });
        if (d > 0) return out('CALL', 'CALL ALL-IN', 'allin', 'push', `${pct(e)} equity vs ${vName} all-in range; need ${pct(odds)} — call is ${fmtEV(A, d)}.`, details, { ev: d, equity: e });
        return out('FOLD', 'FOLD', 'fold', 'fold', `${pct(e)} equity vs ${vName} all-in range but need ${pct(odds + rp)} — fold.`, details, { ev: d, equity: e });
      }
    }
    // Safety margin added to the pot odds: +4% before the river (you won't always
    // realise your equity when more cards and bets are to come), +3% against two
    // opponents, plus the ICM premium.
    const margin = (st.street === 'river' ? 0 : 0.04) + (multi ? 0.03 : 0) + rp;
    if (toCall > 0) {
      if (e >= 0.7 + rp || (e >= 0.55 + rp && spr <= 2)) {
        if (stack <= 2.5 * (pot + toCall)) return out('PUSH', 'PUSH ALL-IN', 'allin', 'push', `${pct(e)} equity vs ${vName} betting range with SPR ${spr.toFixed(1)} — get it in.`, details, { equity: e });
        const to = Math.round(st.seats.reduce((m, s) => Math.max(m, s.bet), 0) * 3);
        return out('RAISE', `RAISE TO ${to}`, 'raise', 'raise', `${pct(e)} equity vs ${vName} betting range — raise for value.`, details, { amount: to, equity: e });
      }
      if (e >= odds + margin) return out('CALL', 'CALL', 'call', 'call', `${pct(e)} equity vs ${vName} betting range; need ${pct(odds)} — call.`, details, { equity: e });
      return out('FOLD', 'FOLD', 'fold', 'fold', `${pct(e)} equity vs ${vName} betting range; need ${pct(odds + margin)} including realization${rp ? ' + ICM' : ''}.`, details, { equity: e });
    }
    // Did the hero raise before the flop? That allows a small continuation bet with less equity.
    const aggressor = prefActions(A, A.h).some((a) => a.action === 'raise' || a.action === 'allin');
    if (spr <= 1.2 && e >= 0.5 + rp) return out('PUSH', 'PUSH ALL-IN', 'allin', 'push', `${pct(e)} equity with SPR ${spr.toFixed(1)} — jam and deny equity.`, details, { equity: e });
    if (e >= 0.62 + rp) {
      const amt = Math.max(st.bb, Math.round((pot * 2) / 3)); // exact 2/3 pot, same as the 2/3 preset button
      if (amt >= stack * 0.6) return out('PUSH', 'PUSH ALL-IN', 'allin', 'push', `${pct(e)} equity — a 2/3-pot bet commits you anyway, so shove.`, details, { equity: e });
      return out('BET', `BET ${amt} (⅔ POT)`, 'raise', 'raise', `${pct(e)} equity vs ${vName} range — bet for value.`, details, { amount: amt, equity: e });
    }
    if (!multi && st.street !== 'river' && (e >= 0.5 + rp || (aggressor && st.street === 'flop' && e >= 0.35))) {
      const amt = Math.max(st.bb, Math.round(pot / 3)); // exact 1/3 pot, same as the 1/3 preset button
      return out('BET', `BET ${amt} (⅓ POT)`, 'raise', 'raise', aggressor && e < 0.5 ? `Preflop aggressor heads-up — small c-bet with ${pct(e)} equity.` : `${pct(e)} equity — small bet for protection/thin value.`, details, { amount: amt, equity: e });
    }
    return out('CHECK', 'CHECK', 'check', 'check', `${pct(e)} equity vs ${vName} range — check and control the pot.`, details, { equity: e });
  }
  /* hero calls all-in vs explicit combo lists (postflop) */
  // The exact all-in calculation after the flop, against the narrowed (hand by
  // hand) ranges rather than "top X%" ranges.
  function evalAllInCombos(A, comboMap) {
    const st = A.st, h = A.h, n = st.seats.length;
    const L = [h].concat(Object.keys(comboMap).map(Number));
    const live = new Array(n).fill(false);
    L.forEach((j) => (live[j] = true));
    const maxTo = Math.max(...L.filter((j) => j !== h).map((j) => A.start[j]));
    const contrib = st.seats.map((s) => s.committed);
    L.forEach((j) => (contrib[j] = Math.min(A.start[j], Math.max(maxTo, contrib[j]))));
    contrib[h] = Math.min(A.start[h], maxTo);
    const finalsBase = A.start.map((s, j) => s - contrib[j]);
    const players = L.map((j) => (j === h ? { hand: st.heroCards } : { sampler: SA.samplerFromCombos(comboMap[j]) }));
    const score = new Array(n).fill(0);
    let v = 0;
    const done = SA.mcRun(players, st.board, A.iters, (s) => {
      let best = -1;
      L.forEach((j, k) => { score[j] = s[k]; if (s[k] > best) best = s[k]; });
      const win = SA.settle(contrib, live, score);
      if (st.deadExtra > 0) { const ws = L.filter((j) => score[j] === best); ws.forEach((j) => (win[j] += st.deadExtra / ws.length)); }
      const f = finalsBase.slice();
      for (let j = 0; j < n; j++) f[j] += win[j];
      v += A.V(f);
    });
    return done ? v / done : A.V(finalsBase);
  }

  /* ---------- entry point ---------- */
  // ENTRY POINT, called by app.js on every change. First handles the cases where
  // there's nothing to decide (no cards yet, hero folded, someone else's turn...)
  // and shows a status instead. Otherwise it analyses the spot and runs the
  // preflop or postflop rules, timing how long it took.
  function recommend(st, ctx) {
    ctx = ctx || {};
    if (!st) return out('NONE', 'NO GAME STATE', null, 'idle', 'Press N to deal a hand, then enter the hole cards.');
    const hero = st.seats[st.heroSeat];
    if (!hero) return out('NONE', 'SET HERO SEAT', null, 'idle', 'Hero seat index is not in the seat list.');
    if (hero.out) return out('NONE', 'ELIMINATED', null, 'idle', 'Hero has no chips in this match.');
    if (st.handOver) return out('NONE', 'HAND OVER', null, 'idle', 'Waiting for the next deal.');
    if (st.heroCards.length !== 2) return out('NONE', 'WAITING FOR CARDS', null, 'idle', 'Enter the hero\'s two hole cards — type rank then suit (e.g. A H) or tap them in the card grid.');
    if (hero.folded) return out('NONE', 'FOLDED', null, 'idle', 'Hero is out of this hand.');
    if (hero.allIn) return out('NONE', 'ALL-IN', null, 'idle', 'No decision left — good luck.');
    if (st.street === 'showdown' || st.toAct === -1) return out('NONE', 'SHOWDOWN', null, 'idle', 'No action pending — waiting for the pot to be awarded.');
    const A = analyze(st, ctx);
    if (!A.order.length) return out('NONE', 'HAND OVER', null, 'idle', 'No opponents left in the hand.');
    const waiting = st.toAct != null && st.toAct >= 0 && st.toAct !== st.heroSeat;
    if (waiting) return out('WAIT', 'WAITING…', null, 'idle', `${st.seats[st.toAct].name} to act.`, [{ k: 'Hand', v: `${A.label} (top ${pct(A.heroPct)})` }, { k: 'Position', v: A.pos.labels[A.h] }, { k: 'Effective', v: `${fmtBB(A.effBB)} BB` }]);
    const t0 = Date.now();
    const r = st.street === 'preflop' ? preflop(A) : postflop(A);
    r.ms = Date.now() - t0;
    r.street = st.street;
    r.effBB = A.effBB;
    return r;
  }

  SA.normalizeState = normalizeState;
  SA.Advisor = { recommend, analyze, evalAllIn, strengthKey };
})(typeof window !== 'undefined' ? window : globalThis);
