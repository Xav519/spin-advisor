/* Spin Advisor — opponent behaviour profiles.
 * Builds per-player tendencies from the logged hand histories (db.hands):
 * preflop (limp, open-shove, 3-bet, fold to raise) and postflop (c-bet, fold to bet,
 * aggression, bet sizing, showdowns), plus short lines of their most recent hands.
 * Pure functions: no DOM, no network. Used by the AI coach and shown in Setup. */
(function (g) {
  'use strict';
  const SA = g.SA || (g.SA = {});
  const STREETS = ['preflop', 'flop', 'turn', 'river'];

  function blank() {
    return {
      hands: 0, vpip: 0, pfr: 0,
      unopened: 0, limp: 0, openRaise: 0, openShove: 0,
      facedRaise: 0, foldVsRaise: 0, callVsRaise: 0, threeBet: 0,
      sawFlop: 0, cbetOpp: 0, cbet: 0,
      facedBet: 0, foldVsBet: 0, callVsBet: 0, raiseVsBet: 0,
      bets: 0, raises: 0, calls: 0, betPctSum: 0, betPctN: 0,
      showdowns: 0, showdownWins: 0, wonNoShowdown: 0,
    };
  }

  /* walk one logged hand and update every player's counters */
  function scanHand(h, P) {
    const names = h.seatsStart.map((s) => s.name);
    const n = names.length;
    const folded = new Array(n).fill(false);
    const vp = new Set(), pr = new Set();
    let pot = 0, street = null, curBet = 0, aggrThisStreet = 0, pfAggressor = -1;
    const firstVol = new Array(n).fill(true); // first voluntary preflop action not yet seen
    let raisedPre = false;
    const flopSeen = new Set();
    let cbetChance = false; // preflop aggressor may still c-bet on the flop
    const sink = blank();
    const bySeat = h.actions.reduce((m, a) => ((m[a.seat] = m[a.seat] || []), m[a.seat].push(a), m), {});
    for (const a of h.actions) {
      if (a.street !== street) {
        street = a.street; curBet = 0; aggrThisStreet = 0;
        if (street === 'flop') {
          names.forEach((_, i) => { if (!folded[i] && h.seatsStart[i].start > 0) flopSeen.add(i); });
          cbetChance = pfAggressor >= 0 && !folded[pfAggressor];
        }
      }
      const p = P(names[a.seat]) || sink; // other players: keep the hand state, discard their counts
      const before = curBet;
      if (a.action === 'post') { pot += a.amount || 0; curBet = Math.max(curBet, a.to || 0); continue; }
      const facing = before; // highest bet on this street before this action
      if (street === 'preflop') {
        if (a.action === 'call' || a.action === 'raise' || a.action === 'allin') vp.add(a.seat);
        if (a.action === 'raise' || a.action === 'allin') { pr.add(a.seat); pfAggressor = a.seat; }
        if (firstVol[a.seat]) {
          firstVol[a.seat] = false;
          if (!raisedPre) {
            p.unopened++;
            if (a.action === 'call') p.limp++;
            else if (a.action === 'raise') p.openRaise++;
            else if (a.action === 'allin') p.openShove++;
          }
        }
        if (raisedPre && a.action !== 'check') {
          p.facedRaise++;
          if (a.action === 'fold') p.foldVsRaise++;
          else if (a.action === 'call') p.callVsRaise++;
          else p.threeBet++;
        }
        if (a.action === 'raise' || a.action === 'allin') raisedPre = true;
      } else {
        const potBefore = pot;
        if (street === 'flop' && cbetChance && a.seat === pfAggressor && aggrThisStreet === 0) {
          p.cbetOpp++;
          if (a.action === 'raise' || a.action === 'allin') p.cbet++;
          cbetChance = false;
        } else if (street === 'flop' && aggrThisStreet > 0) cbetChance = false;
        if (facing > 0 && a.action !== 'check') {
          p.facedBet++;
          if (a.action === 'fold') p.foldVsBet++;
          else if (a.action === 'call') p.callVsBet++;
          else p.raiseVsBet++;
        }
        if (a.action === 'raise' || a.action === 'allin') {
          if (aggrThisStreet === 0) { p.bets++; if (potBefore > 0) { p.betPctSum += ((a.amount || 0) / potBefore); p.betPctN++; } }
          else p.raises++;
        } else if (a.action === 'call') p.calls++;
      }
      if (a.action === 'raise' || a.action === 'allin') aggrThisStreet++;
      if (a.action === 'fold') folded[a.seat] = true;
      pot += a.amount || 0;
      curBet = Math.max(curBet, a.to || 0);
    }
    const live = names.map((_, i) => i).filter((i) => !folded[i] && h.seatsStart[i].start > 0);
    const showdown = live.length > 1;
    names.forEach((nm, i) => {
      const p = P(nm);
      if (!p || h.seatsStart[i].start <= 0) return;
      p.hands++;
      if (vp.has(i)) p.vpip++;
      if (pr.has(i)) p.pfr++;
      if (flopSeen.has(i)) p.sawFlop++;
      const won = (h.winners || []).includes(nm);
      if (showdown && live.includes(i)) { p.showdowns++; if (won) p.showdownWins++; }
      if (!showdown && won && bySeat[i]) p.wonNoShowdown++;
    });
  }

  /* compact one-line story of a hand from one player's point of view */
  function handLine(h, name) {
    const seat = h.seatsStart.findIndex((s) => s.name === name);
    if (seat < 0) return null;
    const bb = h.bb || 1;
    const btn = h.buttonSeat, n = h.seatsStart.filter((s) => s.start > 0).length;
    let pos = seat === btn ? (n === 2 ? 'BTN/SB' : 'BTN') : '';
    if (!pos) { const order = []; for (let k = 1; k <= 3; k++) { const j = (btn + k) % h.seatsStart.length; if (h.seatsStart[j].start > 0) order.push(j); } pos = n === 2 ? 'BB' : (order[0] === seat ? 'SB' : 'BB'); }
    const parts = [];
    let street = null, aggr = 0, pot = 0;
    for (const a of h.actions) {
      if (a.street !== street) { street = a.street; aggr = 0; }
      if (a.seat === seat && a.action !== 'post') {
        let t;
        if (a.action === 'fold') t = 'fold';
        else if (a.action === 'check') t = 'check';
        else if (a.action === 'call') t = street === 'preflop' && aggr === 0 ? 'limp' : 'call';
        else if (a.action === 'allin') t = 'all-in ' + (a.to / bb).toFixed(1) + 'bb';
        else if (street === 'preflop') t = 'raise ' + (a.to / bb).toFixed(1) + 'bb';
        else t = (aggr === 0 ? 'bet ' : 'raise ') + Math.round(((a.amount || 0) / Math.max(1, pot)) * 100) + '% pot';
        parts.push(street.slice(0, 1).toUpperCase() + ':' + t);
      }
      if (a.action === 'raise' || a.action === 'allin') aggr++;
      pot += a.amount || 0;
    }
    const end = h.stacksEnd ? h.stacksEnd[name] : null;
    const delta = end == null ? null : end - h.seatsStart[seat].start;
    const shown = h.shown && h.shown[name] ? ` [showed ${h.shown[name]}${madeHand(h, name) ? ' = ' + madeHand(h, name).label : ''}]` : '';
    return `${pos} ${(h.seatsStart[seat].start / bb).toFixed(0)}bb: ${parts.join(', ') || 'no action'}${shown}${delta == null ? '' : ` → ${delta >= 0 ? '+' : ''}${(delta / bb).toFixed(1)}bb`}`;
  }

  /* what a player's shown cards made on the final board.
   * strength: strong = two pair or better that beats the board alone, medium = a pair of their own,
   * weak = nothing better than the board (high card, or playing the board). Null when the cards are unknown. */
  function madeHand(h, name) {
    if (!h.shown || !h.shown[name] || !SA.parseCards) return null;
    const hole = SA.parseCards(String(h.shown[name]).split(/\s+/));
    const board = SA.parseCards(String(h.board || '').split(/\s+/).filter(Boolean));
    if (hole.length !== 2) return null;
    if (board.length < 3) return { label: 'preflop hand ' + SA.classLabel(SA.classId(hole[0], hole[1])), strength: null };
    const score = SA.evalCards(hole.concat(board));
    const cat = score >> 20;
    const boardCat = board.length >= 5 ? SA.evalCards(board) >> 20 : board.length >= 2 ? (new Set(board.map((c) => c >> 2)).size < board.length ? 1 : 0) : 0;
    const label = SA.categoryOf(score);
    let strength;
    if (cat <= boardCat || cat === 0) strength = 'weak';
    else if (cat === 1) strength = 'medium';
    else if (cat === 2 && boardCat === 1) { // two pair on a paired board: strong only if both pairs use their own cards
      const hr = hole.map((c) => c >> 2);
      strength = hr.includes((score >> 16) & 15) && hr.includes((score >> 12) & 15) ? 'strong' : 'medium';
    }
    else strength = 'strong';
    return { label: label.toLowerCase(), strength };
  }

  const pct = (a, b) => (b ? Math.round((a / b) * 100) : null);

  /* profile of one player from a list of logged hands (oldest first) */
  function profile(hands, name, recent) {
    const p = blank();
    const P = (nm) => (nm === name ? p : null);
    const mine = hands.filter((h) => h.final !== false && h.seatsStart && h.seatsStart.some((s) => s.name === name));
    mine.forEach((h) => scanHand(h, P));
    const out = {
      hands: p.hands,
      preflop: {
        vpip: pct(p.vpip, p.hands), pfr: pct(p.pfr, p.hands),
        limpWhenFirstIn: pct(p.limp, p.unopened), openRaiseWhenFirstIn: pct(p.openRaise, p.unopened), openShoveWhenFirstIn: pct(p.openShove, p.unopened), firstInSpots: p.unopened,
        foldToRaise: pct(p.foldVsRaise, p.facedRaise), callRaise: pct(p.callVsRaise, p.facedRaise), reraise: pct(p.threeBet, p.facedRaise), facedRaises: p.facedRaise,
      },
      postflop: {
        sawFlop: pct(p.sawFlop, p.hands),
        cbet: pct(p.cbet, p.cbetOpp), cbetSpots: p.cbetOpp,
        foldToBet: pct(p.foldVsBet, p.facedBet), callBet: pct(p.callVsBet, p.facedBet), raiseBet: pct(p.raiseVsBet, p.facedBet), facedBets: p.facedBet,
        aggressionFactor: p.calls ? Math.round(((p.bets + p.raises) / p.calls) * 10) / 10 : (p.bets + p.raises ? 'only bets/raises' : null),
        avgBetSizePctPot: p.betPctN ? Math.round((p.betPctSum / p.betPctN) * 100) : null,
        wentToShowdown: pct(p.showdowns, p.sawFlop), wonAtShowdown: pct(p.showdownWins, p.showdowns), showdowns: p.showdowns,
      },
      recentHands: mine.slice(-(recent || 8)).map((h) => handLine(h, name)).filter(Boolean),
      shown: shownSummary(mine, name),
    };
    return out;
  }

  /* hands where the player's cards were seen at showdown: how strong they were when they bet vs when they only called */
  function shownSummary(hands, name) {
    const seen = hands.filter((h) => h.shown && h.shown[name]);
    const agg = { strong: 0, medium: 0, weak: 0 }, pas = { strong: 0, medium: 0, weak: 0 };
    seen.forEach((h) => {
      const mh = madeHand(h, name);
      if (!mh || !mh.strength) return;
      const seat = h.seatsStart.findIndex((s) => s.name === name);
      const aggressive = h.actions.some((a) => a.seat === seat && a.street !== 'preflop' && (a.action === 'raise' || a.action === 'allin'));
      (aggressive ? agg : pas)[mh.strength]++;
    });
    return {
      count: seen.length,
      when_they_bet_or_raised_postflop: agg,
      when_they_only_checked_or_called_postflop: pas,
      strength_key: 'strong = two pair or better beating the board; medium = one pair of their own; weak = no better than the board',
      last: seen.slice(-10).map((h) => `hand ${h.handNo || '?'}: ${handLine(h, name)} · board ${h.board || '(none)'}`),
    };
  }

  /* one-line summary for the UI */
  function summary(pr) {
    if (!pr || !pr.hands) return 'no history yet';
    const f = (v, s) => (v == null ? '' : `${s} ${v}%`);
    return [f(pr.preflop.vpip, 'VPIP'), f(pr.preflop.pfr, 'PFR'), f(pr.preflop.limpWhenFirstIn, 'limp'), f(pr.postflop.cbet, 'c-bet'), f(pr.postflop.foldToBet, 'fold to bet'),
      pr.postflop.aggressionFactor == null ? '' : `AF ${pr.postflop.aggressionFactor}`, pr.shown && pr.shown.count ? `showed ${pr.shown.count}×` : '', `${pr.hands}h`].filter(Boolean).join(' · ');
  }

  SA.Behavior = { profile, summary, handLine, madeHand, STREETS };
})(typeof window !== 'undefined' ? window : globalThis);
