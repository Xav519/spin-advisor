// ============================================================================
// FILE: js/model.js  (what opponents might hold)
//
// WHAT THIS FILE IS FOR
// The engine can't see opponents' cards, so it estimates a "range": the group
// of hands they probably hold, given their position, their stack and what they
// did. This file provides the building blocks for that estimate:
//   * Nash ranges: the theoretically "unbeatable" all-in and calling ranges for
//     every stack depth from 1 to 25 big blinds, read from js/data.js;
//   * a pot-odds rule for calling spots the Nash tables don't cover;
//   * seat positions (button, small blind, big blind);
//   * default opening and limping ranges, adjusted to each player's real habits
//     once there's enough evidence.
//
// WHY START FROM NASH?
// Nash ranges are a neutral, well-founded starting point. The tracker
// (js/tracker.js) then stretches or shrinks them for each opponent, so the
// model starts sensible and becomes personal as hands are played.
//
// USED BY: advisor.js (every decision), tracker.js (expected Nash frequencies).
// ============================================================================

/* Opponent range model: Nash push/call widths (from js/data.js) adjusted by observed tendencies. */
(function (g) {
  'use strict';
  const SA = (g.SA = g.SA || {});

  // Reads a Nash table at stack depth S (in big blinds). The table only stores
  // whole depths (1, 2, 3 ... 25 BB), so values in between are interpolated in a
  // straight line: 10.5 BB sits halfway between the 10 and 11 BB values.
  function lookup(arr, S) {
    const st = SA.DATA.stacks;
    if (!(S > 0)) S = 1;
    if (S <= st[0]) return arr[0];
    const last = st.length - 1;
    // Beyond 25 BB there is no table. Ranges get tighter as stacks get deeper,
    // so the 25 BB width is shrunk smoothly instead of being cut off.
    if (S >= st[last]) return arr[last] * Math.pow(st[last] / S, 0.7); // gentle extrapolation past 25 BB
    let i = 1;
    while (st[i] < S) i++;
    const t = (S - st[i - 1]) / (st[i] - st[i - 1]);
    return arr[i - 1] + t * (arr[i] - arr[i - 1]);
  }
  // The stored depth closest to S, for tables that list exact hands rather than widths.
  function nearestIdx(S) {
    const st = SA.DATA.stacks;
    let best = 0;
    st.forEach((v, i) => { if (Math.abs(v - S) < Math.abs(st[best] - S)) best = i; });
    return best;
  }
  /* key: hu.sbPush | hu.bbCall | three.btnPush | three.sbCall | three.bbCall | three.bbOver */
  // Width of a Nash range (0 to 1, e.g. 0.33 = top 33%) for a named table at depth S.
  function nash(key, S) {
    const [grp, k] = key.split('.');
    return lookup(SA.DATA[grp][k], S);
  }
  // The exact Nash range (which hand kinds are in it) for a named table at depth S.
  function nashRange(key, S) {
    const [grp, k] = key.split('.');
    return SA.rangeFromBits(SA.DATA[grp][k + 'Bits'][nearestIdx(Math.min(S, 25))]);
  }
  /* Is a class inside the Nash range at stack S? */
  function inNash(key, S, cls) {
    const [grp, k] = key.split('.');
    return SA.DATA[grp][k + 'Bits'][nearestIdx(Math.min(S, 25))][cls] === '1';
  }
  /* Calling width when facing an all-in given pot odds r = callAmount / finalPot.
   * Maps r onto the heads-up BB-vs-SB equilibrium at the equivalent stack S' = 1/(1-2r). */
  // WHY THIS EXISTS: the Nash tables cover the classic spots only. For any other
  // all-in, we look at the price the caller is getting (r = amount to call
  // divided by the final pot) and find the heads-up big-blind spot with the same
  // price, then use that spot's calling range. Same price, similar decision.
  // Very cheap calls (5% or less) are called with almost anything.
  function callWidthForOdds(r) {
    if (r <= 0.05) return 1;
    const S = r >= 0.49 ? 50 : 1 / (1 - 2 * r);
    return nash('hu.bbCall', S);
  }
  // Keeps a number between a minimum and a maximum.
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

  /* Positions for the current hand. Returns {btn, sb, bb, labels[]} */
  // Works out who is on the button (BTN), small blind (SB) and big blind (BB).
  // Busted players are skipped. With only two players left, the button also
  // posts the small blind, which is the standard heads-up rule.
  function positions(st) {
    const n = st.seats.length;
    const alive = (j) => !st.seats[j].out;
    const next = (i) => { for (let k = 1; k <= n; k++) { const j = (i + k) % n; if (alive(j)) return j; } return -1; };
    let btn = st.buttonSeat;
    if (btn == null || btn < 0 || !alive(btn)) btn = next(btn == null ? n - 1 : btn);
    const active = st.seats.filter((s) => !s.out).length;
    const labels = st.seats.map(() => 'OUT');
    if (active === 2) {
      const bb = next(btn);
      labels[btn] = 'BTN/SB'; labels[bb] = 'BB';
      return { btn, sb: btn, bb, labels, active };
    }
    const sb = next(btn), bb = next(sb);
    labels[btn] = 'BTN'; labels[sb] = 'SB'; labels[bb] = 'BB';
    return { btn, sb, bb, labels, active };
  }

  /* Default opening width (non-all-in raise) by position */
  // How wide a normal (not all-in) raise is assumed to be: top 42% from the
  // button, 50% from the small blind. Once a player has 8 or more hands, the
  // default is blended with how often they actually raise (their PFR). The
  // default counts as 8 hands of evidence, so a few unusual hands don't swing it.
  function openWidth(pos, stats) {
    let w = pos === 'BTN' ? 0.42 : 0.5;
    if (stats && stats.hands >= 8) w = clamp((w * 8 + stats.pfrPct * stats.hands) / (8 + stats.hands), 0.08, 0.9);
    return w;
  }
  // Same idea for limping (just calling the big blind), blended with how often they play a hand at all (VPIP).
  function limpWidth(pos, stats) {
    let w = pos === 'BTN' ? 0.5 : 0.7;
    if (stats && stats.hands >= 8) w = clamp((w * 8 + stats.vpipPct * stats.hands) / (8 + stats.hands), 0.15, 1);
    return w;
  }

  SA.Model = { nash, nashRange, inNash, callWidthForOdds, positions, openWidth, limpWidth, clamp };
})(typeof window !== 'undefined' ? window : globalThis);
