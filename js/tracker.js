/* Live opponent tracking from completed hands: VPIP, PFR, fold-to-shove, and how loose each player
 * shoves / calls shoves relative to the Nash model (used to widen or tighten their modeled ranges). */
(function (g) {
  'use strict';
  const SA = (g.SA = g.SA || {});

  function blank() {
    return { hands: 0, vpip: 0, pfr: 0, shoveOpp: 0, shoves: 0, expShoves: 0, facedShove: 0, calledShove: 0, expCalls: 0 };
  }

  class Tracker {
    constructor(players) { this.players = players || {}; }
    get(name) { return this.players[name] || (this.players[name] = blank()); }
    reset() { this.players = {}; }

    /* hand: {seats:[{name, start}], buttonSeat, sb, bb, actions:[{seat, action, to, street}]}
     * `start` = chips at the start of the hand (before blinds). */
    processHand(hand) {
      if (!hand || !hand.seats || !hand.actions) return;
      let t;
      try {
        t = new SA.Table({ players: hand.seats.map((s) => ({ name: s.name, stack: s.start })), button: hand.buttonSeat, sb: hand.sb, bb: hand.bb });
        t.startHand();
      } catch (e) { return; }
      const pos = SA.Model.positions({ seats: t.seats, buttonSeat: t.button });
      const vp = new Set(), pf = new Set();
      t.seats.forEach((s) => { if (!s.out) this.get(s.name).hands++; });
      const voluntary = [];
      for (const a of hand.actions) {
        if (a.street !== 'preflop') break;
        if (a.action === 'post') continue;
        if (t.handOver || a.seat !== t.toAct) break; // feed out of sync with our replay: stop quietly
        const i = a.seat, me = t.seats[i], st = this.get(me.name);
        const total = me.stack + me.bet;
        const facingAllIn = t.seats.some((s, j) => j !== i && !s.folded && !s.out && s.allIn && s.bet > me.bet);
        const firstIn = voluntary.length === 0;
        const oppTotals = t.seats.filter((s, j) => j !== i && !s.out && !s.folded).map((s) => s.stack + s.bet);
        const effBB = Math.min(total, Math.max(...oppTotals)) / t.bb;
        const isShove = a.action === 'allin' || (a.action === 'raise' && a.to >= 0.6 * total);
        if (firstIn && effBB <= 25 && pos.labels[i] !== 'BB') {
          st.shoveOpp++;
          st.expShoves += pos.active === 2 ? SA.Model.nash('hu.sbPush', effBB)
            : pos.labels[i] === 'BTN' ? SA.Model.nash('three.btnPush', effBB) : SA.Model.nash('hu.sbPush', effBB);
          if (isShove) st.shoves++;
        }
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
