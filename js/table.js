// ============================================================================
// FILE: js/table.js  (the rules of the poker table)
//
// WHAT THIS FILE IS FOR
// This is the referee. It knows the rules of no-limit hold'em for 2 or 3
// players and keeps the table state correct as you type each action:
//   * posting the blinds and moving the button;
//   * whose turn it is, and when a betting round is over;
//   * which bets are legal (minimum raise, all-in, check vs call);
//   * returning a bet that nobody called;
//   * splitting the pot, including side pots, at the end.
//
// WHY IT MATTERS
// The advice is only as good as the picture of the table. By applying the rules
// itself, the app always knows the exact pot, stacks and amount to call, so you
// only type what each player did, never the numbers. It also catches impossible
// input: an action for the wrong seat is refused.
//
// Each seat keeps: name, stack (chips still behind), bet (chips put in on this
// street), committed (chips put in this whole hand), and the flags folded,
// allIn and out (busted).
//
// USED BY: app.js (the live hand), tracker.js (replays hands to learn habits).
// ============================================================================

/* Minimal no-limit hold'em table engine for 2-3 players.
 * Used by the live hand (each typed action is applied here) and by the tracker (replaying hands).
 * Seat fields: name, stack (behind), bet (this street), committed (this hand), folded, allIn, out (busted). */
(function (g) {
  'use strict';
  const SA = (g.SA = g.SA || {});
  // The betting rounds, in order. The table moves to the next one when a round ends.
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
      // lastRaise is the size of the last full raise. The minimum legal raise is
      // "the current bet plus at least that much", which is the standard rule.
      this.lastRaise = cfg.bb;
      this.handOver = false;   // finished (folds) or waiting for showdown
      this.needsShowdown = false;
      this.runout = false;     // all-in, no more betting
      this.winners = null;
    }
    n() { return this.seats.length; }
    // The next seat clockwise after seat i that passes a test (for example "can still act").
    nextFrom(i, pred) {
      for (let k = 1; k <= this.n(); k++) { const j = (i + k) % this.n(); if (pred(j)) return j; }
      return -1;
    }
    // A seat can act if it's still in the game, hasn't folded and still has chips (isn't all-in).
    canAct(i) { const s = this.seats[i]; return !s.out && !s.folded && !s.allIn; }
    inHand(i) { const s = this.seats[i]; return !s.out && !s.folded; }
    activeCount() { return this.seats.filter((s) => !s.out).length; }

    // Button, small blind and big blind, skipping busted players. Heads-up (two
    // players left), the button posts the small blind, as in real poker.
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

    // Moves chips from a player's stack into the pot. A player can never put in
    // more than they have: if their stack hits zero, they are all-in.
    put(i, amt) {
      const s = this.seats[i];
      const a = Math.max(0, Math.min(amt, s.stack));
      s.stack -= a; s.bet += a; s.committed += a;
      if (s.stack === 0) s.allIn = true;
      return a;
    }

    // Starts a hand: post the blinds and decide who acts first. Preflop, the first
    // to act is the player after the big blind, except heads-up, where the button
    // (who is also the small blind) acts first.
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

    // What a seat is allowed to do right now: how much it costs to call, whether
    // checking is possible, and the smallest and largest raise. The app uses this
    // to build the action buttons and to force the AI coach's answer onto a legal move.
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
    // Applies one action. It forgives common slips instead of refusing them:
    // "check" when there is a bet becomes "call", "call" with nothing to call
    // becomes "check", and "fold" when checking is free becomes "check".
    // This keeps fast typing from breaking the hand.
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
          // A full raise reopens the betting: everyone else must act again. A short
          // all-in that is smaller than a full raise does not reopen it.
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

    // If one player bet more than anyone else could or did match, the extra part
    // was never called and goes back to them. It isn't part of the pot.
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

    // Called after every action to decide what happens next:
    //   * only one player left in the hand: they win the pot at once;
    //   * nobody still needs to act: the betting round ends;
    //   * otherwise: the turn passes to the next player who still has to act.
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

    // End of a betting round: clear the bets and move to the next street. If at
    // most one player can still bet (the others are all-in), there is nothing left
    // to decide, so the remaining cards are simply dealt out ("runout").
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
    // Settles the pot at showdown from each player's hand score, using the exact
    // side-pot rules in equity.js (settle).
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

    /* manual: award the pot to the given seats (split evenly between them) */
    // Used when you pick the winner by seat instead of typing the cards: the chosen
    // seats get a score of 1 and everyone else 0, then the normal side-pot rules
    // apply. So the winner takes every pot they were part of, and a side pot they
    // weren't in is split between the others.
    award(seatsWon) {
      const scores = this.seats.map((_, j) => (seatsWon.includes(j) ? 1 : 0));
      return this.showdown(scores);
    }

    pot() { return this.seats.reduce((a, s) => a + s.committed, 0); }

    /* Snapshot in the format the decision engine (advisor.js) reads. */
    // A plain copy of the table for the decision engine. A copy is used so the
    // engine can never change the real table by accident.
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
