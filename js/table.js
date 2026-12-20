/* Minimal no-limit hold'em table engine for 2-3 players.
 * Used by manual-entry mode (replaying tapped actions into a live state) and by the demo game.
 * Seat fields: name, stack (behind), bet (this street), committed (this hand), folded, allIn, out (busted). */
(function (g) {
  'use strict';
  const SA = (g.SA = g.SA || {});
  const STREETS = ['preflop', 'flop', 'turn', 'river', 'showdown'];

  class Table {
    constructor(cfg) {
      this.seats = cfg.players.map((p) => ({
        name: p.name, stack: p.stack, bet: 0, committed: 0, folded: false, allIn: false, out: !(p.stack > 0), acted: false,
      }));
      this.button = cfg.button || 0;
      this.sb = cfg.sb; this.bb = cfg.bb;
      this.street = 'preflop';
      this.actions = [];
      this.toAct = -1;
      this.currentBet = 0;
      this.lastRaise = cfg.bb;
      this.handOver = false;   // finished (folds) or waiting for showdown
      this.needsShowdown = false;
      this.runout = false;     // all-in, no more betting
      this.winners = null;
    }
    n() { return this.seats.length; }
    nextFrom(i, pred) {
      for (let k = 1; k <= this.n(); k++) { const j = (i + k) % this.n(); if (pred(j)) return j; }
      return -1;
    }
    canAct(i) { const s = this.seats[i]; return !s.out && !s.folded && !s.allIn; }
    inHand(i) { const s = this.seats[i]; return !s.out && !s.folded; }
    activeCount() { return this.seats.filter((s) => !s.out).length; }

    positions() {
      const alive = (j) => !this.seats[j].out;
      let btn = this.button;
      if (!alive(btn)) btn = this.nextFrom(btn, alive);
      if (this.activeCount() === 2) {
        const bb = this.nextFrom(btn, alive);
        return { btn, sb: btn, bb };
      }
      const sb = this.nextFrom(btn, alive);
      const bb = this.nextFrom(sb, alive);
      return { btn, sb, bb };
    }
    posLabel(i) {
      if (this.seats[i].out) return 'OUT';
      const p = this.positions();
      if (this.activeCount() === 2) return i === p.btn ? 'BTN/SB' : 'BB';
      return i === p.btn ? 'BTN' : i === p.sb ? 'SB' : i === p.bb ? 'BB' : '';
    }

    put(i, amt) {
      const s = this.seats[i];
      const a = Math.max(0, Math.min(amt, s.stack));
      s.stack -= a; s.bet += a; s.committed += a;
      if (s.stack === 0) s.allIn = true;
      return a;
    }

    startHand() {
      const p = this.positions();
      this.button = p.btn;
      const sbAmt = this.put(p.sb, this.sb);
      this.actions.push({ seat: p.sb, action: 'post', amount: sbAmt, to: this.seats[p.sb].bet, street: 'preflop' });
      const bbAmt = this.put(p.bb, this.bb);
      this.actions.push({ seat: p.bb, action: 'post', amount: bbAmt, to: this.seats[p.bb].bet, street: 'preflop' });
      this.currentBet = Math.max(this.seats[p.sb].bet, this.seats[p.bb].bet, this.bb);
      this.lastRaise = this.bb;
      const first = this.activeCount() === 2 ? p.sb : this.nextFrom(p.bb, (j) => !this.seats[j].out);
      this.toAct = first;
      if (!this.canAct(first)) this.advance(first, true);
      return this;
    }

    legal(i) {
      if (i === undefined) i = this.toAct;
      const s = this.seats[i];
      if (!s || !this.canAct(i)) return null;
      const toCall = Math.min(this.currentBet - s.bet, s.stack);
      const maxTo = s.bet + s.stack;
      const minTo = Math.min(maxTo, this.currentBet + Math.max(this.lastRaise, this.bb));
      return { toCall, canCheck: toCall === 0, currentBet: this.currentBet, minRaiseTo: minTo, maxRaiseTo: maxTo, canRaise: maxTo > this.currentBet };
    }

    /* type: fold | check | call | raise | allin ; to = total street bet for raises */
    act(i, type, to) {
      if (this.handOver || i !== this.toAct) throw new Error('Not this seat\'s turn');
      const s = this.seats[i];
      const L = this.legal(i);
      let action = type, added = 0;
      if (type === 'check' && L.toCall > 0) action = 'call';
      if (type === 'call' && L.toCall === 0) action = 'check';
      if (action === 'fold') {
        if (L.toCall === 0) action = 'check'; else s.folded = true;
      }
      if (action === 'call') added = this.put(i, L.toCall);
      if (action === 'raise' || action === 'allin') {
        let target = action === 'allin' ? L.maxRaiseTo : Math.max(L.minRaiseTo, Math.min(to || L.minRaiseTo, L.maxRaiseTo));
        if (target <= this.currentBet) { added = this.put(i, L.toCall); action = s.allIn ? 'allin' : 'call'; }
        else {
          const raiseSize = target - this.currentBet;
          added = this.put(i, target - s.bet);
          if (raiseSize >= this.lastRaise) {
            this.lastRaise = raiseSize;
            this.seats.forEach((x, j) => { if (j !== i) x.acted = false; });
          }
          this.currentBet = target;
          if (s.allIn) action = 'allin';
        }
      }
      if (action === 'call' && s.allIn) action = 'allin';
      s.acted = true;
      this.actions.push({ seat: i, action, amount: added, to: s.bet, street: this.street });
      this.advance(i);
      return action;
    }

    returnUncalled() {
      const bets = this.seats.map((s) => s.bet);
      const max = Math.max(...bets);
      const top = bets.indexOf(max);
      const second = Math.max(0, ...bets.filter((_, j) => j !== top));
      if (max > second) {
        const d = max - second, s = this.seats[top];
        s.stack += d; s.bet -= d; s.committed -= d;
        if (s.stack > 0) s.allIn = false;
      }
    }

    advance(last, skipCheck) {
      const inHand = this.seats.map((_, j) => j).filter((j) => this.inHand(j));
      if (inHand.length === 1) {
        this.returnUncalled();
        const w = inHand[0];
        const pot = this.seats.reduce((a, s) => a + s.committed, 0);
        this.seats[w].stack += pot;
        this.winners = [w];
        this.endHand();
        return;
      }
      const pending = (j) => this.canAct(j) && (!this.seats[j].acted || this.seats[j].bet < this.currentBet);
      const canActCount = this.seats.filter((_, j) => this.canAct(j)).length;
      const anyPending = this.seats.some((_, j) => pending(j));
      // a lone player with chips who already matches the bet does not need to act
      const lone = canActCount === 1 && !this.seats.some((s, j) => this.canAct(j) && s.bet < this.currentBet);
      if (!anyPending || lone) { this.endRound(); return; }
      this.toAct = this.nextFrom(last, pending);
    }

    endRound() {
      this.returnUncalled();
      this.seats.forEach((s) => { s.bet = 0; s.acted = false; });
      this.currentBet = 0;
      this.lastRaise = this.bb;
      const canActCount = this.seats.filter((_, j) => this.canAct(j)).length;
      const idx = STREETS.indexOf(this.street);
      if (canActCount <= 1) {
        this.runout = true;
        this.street = 'showdown';
        this.toAct = -1;
        this.needsShowdown = true;
        this.handOver = true;
        return;
      }
      this.street = STREETS[idx + 1];
      if (this.street === 'showdown') {
        this.toAct = -1; this.needsShowdown = true; this.handOver = true;
        return;
      }
      // postflop: first live player after the button (HU: the BB)
      this.toAct = this.nextFrom(this.button, (j) => this.canAct(j));
    }

    endHand() {
      this.handOver = true;
      this.toAct = -1;
      this.seats.forEach((s) => { s.bet = 0; });
    }

    /* scores: per seat hand score (live seats) -> distributes the pot with side pots */
    showdown(scores) {
      const contrib = this.seats.map((s) => s.committed);
      const live = this.seats.map((_, j) => this.inHand(j));
      const win = SA.settle(contrib, live, scores);
      win.forEach((w, j) => { this.seats[j].stack += Math.round(w); });
      const best = Math.max(...win);
      this.winners = win.map((w, j) => (w > 0 && w === best ? j : -1)).filter((j) => j >= 0);
      this.needsShowdown = false;
      this.endHand();
      return win;
    }

    /* manual: award the pot to the given seats (split evenly, side pots ignored for simplicity) */
    award(seatsWon) {
      const scores = this.seats.map((_, j) => (seatsWon.includes(j) ? 1 : 0));
      return this.showdown(scores);
    }

    pot() { return this.seats.reduce((a, s) => a + s.committed, 0); }

    /* Snapshot in the advisor's state schema (see README "State schema"). */
    snapshot(extra) {
      const p = this.positions();
      return Object.assign({
        street: this.street,
        buttonSeat: p.btn,
        sb: this.sb, bb: this.bb,
        pot: this.pot(),
        toAct: this.toAct,
        handOver: this.handOver && !this.needsShowdown, // pot awarded
        seats: this.seats.map((s) => ({
          name: s.name, stack: s.stack, bet: s.bet, committed: s.committed, folded: s.folded, allIn: s.allIn, out: s.out,
        })),
        actions: this.actions.map((a) => Object.assign({}, a)),
      }, extra || {});
    }
  }

  SA.Table = Table;
  SA.STREETS = STREETS;
})(typeof window !== 'undefined' ? window : globalThis);
