// ============================================================================
// FILE: js/tracker.js  (each opponent's habits, for the maths engine)
//
// WHAT THIS FILE IS FOR
// After every hand, this file counts what each opponent did before the flop:
//   * VPIP: how often they put chips in voluntarily (they "play" the hand);
//   * PFR: how often they raise;
//   * how often they go all-in, and how often they call an all-in,
//     compared with what the Nash ranges would expect in the same spots.
//
// WHY
// Real players are rarely perfectly balanced. If someone goes all-in twice as
// often as theory says, their range must be wider, so the engine should call
// them more lightly. The "push factor" and "call factor" computed here tell the
// engine how much to widen or tighten each opponent's ranges.
//
// HOW IT KNOWS THE SITUATION
// It replays the hand's preflop actions on a fresh copy of the table
// (js/table.js). That way it knows each player's exact stack, position and
// whether they were first in or facing an all-in when they acted.
//
// Note: js/behavior.js builds a much richer profile, but only for the AI coach.
// This file feeds the maths engine and is deliberately kept simple.
// ============================================================================

/* Live opponent tracking from completed hands: VPIP, PFR, fold-to-shove, and how loose each player
 * shoves / calls shoves relative to the Nash model (used to widen or tighten their modeled ranges). */
(function (g) {
  'use strict';
  const SA = (g.SA = g.SA || {});

  // The counters kept for each player, all starting at zero.
  function blank() {
    return { hands: 0, vpip: 0, pfr: 0, shoveOpp: 0, shoves: 0, expShoves: 0, facedShove: 0, calledShove: 0, expCalls: 0 };
  }

  // "players" maps each player's name to their counters. It is saved with the
  // rest of the data, so statistics survive reloads and new matches.
  class Tracker {
    constructor(players) { this.players = players || {}; }
    get(name) { return this.players[name] || (this.players[name] = blank()); }
    reset() { this.players = {}; }

    /* hand: {seats:[{name, start}], buttonSeat, sb, bb, actions:[{seat, action, to, street}]}
     * `start` = chips at the start of the hand (before blinds). */
    // Learn from one finished hand. Only the preflop actions are used: that is
    // where push/fold habits show, and what the Nash comparison is about.
    processHand(hand) {
      if (!hand || !hand.seats || !hand.actions) return;
      let t;
      try {
        t = new SA.Table({ players: hand.seats.map((s) => ({ name: s.name, stack: s.start })), button: hand.buttonSeat, sb: hand.sb, bb: hand.bb });
        t.startHand();
      // A malformed hand is skipped rather than allowed to break the statistics.
      } catch (e) { return; }
      const pos = SA.Model.positions({ seats: t.seats, buttonSeat: t.button });
      const vp = new Set(), pf = new Set();
      t.seats.forEach((s) => { if (!s.out) this.get(s.name).hands++; });
      const voluntary = [];
      for (const a of hand.actions) {
        if (a.street !== 'preflop') break;
        if (a.action === 'post') continue;
        // If the recorded actions stop matching the replay (for example after a manual
        // correction), stop counting for this hand instead of recording wrong numbers.
        if (t.handOver || a.seat !== t.toAct) break; // feed out of sync with our replay: stop quietly
        const i = a.seat, me = t.seats[i], st = this.get(me.name);
        const total = me.stack + me.bet;
        const facingAllIn = t.seats.some((s, j) => j !== i && !s.folded && !s.out && s.allIn && s.bet > me.bet);
        const firstIn = voluntary.length === 0;
        const oppTotals = t.seats.filter((s, j) => j !== i && !s.out && !s.folded).map((s) => s.stack + s.bet);
        // Effective stack in big blinds: the most this player could win or lose here.
        // Nash expectations depend on it, so it must be exact.
        const effBB = Math.min(total, Math.max(...oppTotals)) / t.bb;
        // A raise of 60% or more of the stack counts as all-in: the player is committed anyway.
        const isShove = a.action === 'allin' || (a.action === 'raise' && a.to >= 0.6 * total);
        // A chance to go all-in first (25 BB or less, not from the big blind). Add up
        // how often Nash would shove here, so we can later compare: "shoved 6 times
        // where Nash expected 3".
        if (firstIn && effBB <= 25 && pos.labels[i] !== 'BB') {
          st.shoveOpp++;
          st.expShoves += pos.active === 2 ? SA.Model.nash('hu.sbPush', effBB)
            : pos.labels[i] === 'BTN' ? SA.Model.nash('three.btnPush', effBB) : SA.Model.nash('hu.sbPush', effBB);
          if (isShove) st.shoves++;
        }
        // Facing someone else's all-in: record whether they called, and how often Nash
        // would call in this exact spot (which table depends on position and on
        // whether someone already called).
        if (facingAllIn) {
          st.facedShove++;
          const key = pos.active === 2 ? 'hu.bbCall'
            : pos.labels[i] === 'SB' ? 'three.sbCall' : voluntary.length > 1 ? 'three.bbOver' : 'three.bbCall';
          st.expCalls += SA.Model.nash(key, effBB);
          if (a.action === 'call' || a.action === 'allin' || a.action === 'raise') st.calledShove++;
        }
        if (a.action === 'call' || a.action === 'raise' || a.action === 'allin') { vp.add(me.name); voluntary.push(i); }
        if (a.action === 'raise' || a.action === 'allin') pf.add(me.name);
        try { t.act(i, a.action, a.to); } catch (e) { break; }
      }
      vp.forEach((n) => this.get(n).vpip++);
      pf.forEach((n) => this.get(n).pfr++);
    }

    // Turns the raw counts into percentages, plus the two adjustment factors.
    // pushFactor = (shoves + 1) / (expected shoves + 1). The "+1" on both sides
    // keeps the factor near 1 until there's real evidence, so one early shove
    // doesn't make someone look like a maniac. Factors are kept between 0.5 and 2
    // so a small sample can never distort a range too much.
    stats(name) {
      const s = this.players[name] || blank();
      const r = (a, b) => (b ? a / b : 0);
      return Object.assign({}, s, {
        vpipPct: r(s.vpip, s.hands),
        pfrPct: r(s.pfr, s.hands),
        ftsPct: s.facedShove ? 1 - s.calledShove / s.facedShove : null,
        pushFactor: SA.Model.clamp((s.shoves + 1) / (s.expShoves + 1), 0.5, 2),
        callFactor: SA.Model.clamp((s.calledShove + 1) / (s.expCalls + 1), 0.5, 2),
      });
    }
  }

  SA.Tracker = Tracker;
})(typeof window !== 'undefined' ? window : globalThis);
