// ============================================================================
// FILE: js/cards.js  (cards, hand strength and ranges)
//
// WHAT THIS FILE IS FOR
// Everything the app knows about playing cards lives here. Every other part of
// the program (the maths engine, the simulator, the opponent model) asks this
// file questions like "what card is 'Ah'?", "which of these hands is stronger?"
// or "which hands make up the top 20%?".
//
// THE BIG IDEAS
// * A card is stored as one small number from 0 to 51 instead of text like "Ah".
//   Numbers are much faster to compare and count, and speed matters because the
//   simulator scores many thousands of hands for every decision.
// * The hand evaluator turns 5 to 7 cards into one score. A higher score always
//   means a better poker hand, so "who wins?" becomes "whose number is bigger?".
// * Ignoring suits, there are 169 kinds of starting hand (AA, AKs, AKo ... 72o).
//   A "range" is a list of 169 weights saying how likely an opponent is to hold
//   each kind. "Top 20%" means the strongest kinds that together make 20% of
//   all 1,326 two-card combinations.
// * A "sampler" picks random hands out of a range, respecting the weights. The
//   simulator uses it to deal opponents believable hands.
//
// USED BY: equity.js (simulation), model.js and advisor.js (ranges), app.js
// (card entry and display), behavior.js (what shown cards made).
// ============================================================================

/* Cards, 7-card hand evaluator, 169 hand classes, ranges and range samplers.
 * Card encoding: int 0..51 = rank*4 + suit, rank 0..12 = 2..A, suit 0..3 = c,d,h,s. */
(function (g) {
  'use strict';
  const SA = (g.SA = g.SA || {});
  // Card ranks from lowest (2) to highest (A). A card's rank is its position in
  // this text, so comparing ranks is just comparing numbers.
  const RANKS = '23456789TJQKA';
  const SUITS = 'cdhs';
  // Pretty symbols used only for display on screen.
  const SUIT_SYM = { c: '♣', d: '♦', h: '♥', s: '♠' };

  // Turns what a person typed ("Ah", "10d", "td") into the card's number, or -1 if
  // it isn't a valid card. Accepting several spellings keeps typing fast.
  function parseCard(v) {
    if (typeof v === 'number') return v >= 0 && v < 52 ? v : -1;
    if (!v) return -1;
    let s = String(v).trim();
    if (s.startsWith('10')) s = 'T' + s.slice(2);
    if (s.length < 2) return -1;
    const ri = RANKS.indexOf(s[0].toUpperCase());
    const si = SUITS.indexOf(s[s.length - 1].toLowerCase());
    return ri < 0 || si < 0 ? -1 : ri * 4 + si;
  }
  // The reverse: card number back to short text ("Ah"). c >> 2 is the rank and
  // c & 3 is the suit, because each card number is rank * 4 + suit.
  const cardStr = (c) => RANKS[c >> 2] + SUITS[c & 3];
  const parseCards = (arr) => (arr || []).map(parseCard).filter((c) => c >= 0);

  /* ---------- evaluator: returns an int, higher is better ---------- */
  // Scratch arrays reused on every call instead of creating new ones each time.
  // The evaluator runs a huge number of times per decision, so avoiding new
  // memory on each call keeps it fast. rc = how many cards of each rank,
  // sc = how many of each suit, sm = which ranks appear in each suit.
  const rc = new Int8Array(13), sc = new Int8Array(4), sm = new Int32Array(4);

  // Finds the highest straight in a set of ranks (stored as bits, one per rank).
  // Returns the top rank of the straight, or -1 if there is none. The ace is also
  // copied below the 2 so that A-2-3-4-5 (the "wheel") counts as a straight.
  function straightHigh(mask) {
    const m = (mask << 1) | ((mask >> 12) & 1); // bit 0 = ace-low
    for (let h = 13; h >= 4; h--) if (((m >> (h - 4)) & 31) === 31) return h - 1;
    return -1;
  }
  // Packs the n highest ranks into one number, highest first. Used as the
  // "kicker" part of a score so that, for example, a pair of kings with an ace
  // beats a pair of kings with a queen.
  function topRanks(mask, n) {
    let out = 0, k = 0;
    for (let r = 12; r >= 0 && k < n; r--) if ((mask >> r) & 1) { out = (out << 4) | r; k++; }
    while (k < n) { out <<= 4; k++; }
    return out;
  }
  // THE HAND EVALUATOR. Scores the best 5-card hand found in up to 7 cards.
  // The score is built so that a bigger number is always a better hand:
  //   * the top part (bits 20 and up) is the category: 0 high card, 1 pair,
  //     2 two pair, 3 trips, 4 straight, 5 flush, 6 full house, 7 quads,
  //     8 straight flush;
  //   * the lower parts hold the ranks that break ties inside a category.
  // Checks go from the strongest category down, so the first match is the answer.
  function evalCards(cards, n) {
    if (n === undefined) n = cards.length;
    rc.fill(0); sc.fill(0); sm.fill(0);
    let mask = 0;
    for (let i = 0; i < n; i++) {
      const c = cards[i], r = c >> 2, s = c & 3;
      rc[r]++; sc[s]++; sm[s] |= 1 << r; mask |= 1 << r;
    }
    let fs = -1;
    for (let s = 0; s < 4; s++) if (sc[s] >= 5) fs = s;
    if (fs >= 0) { const sh = straightHigh(sm[fs]); if (sh >= 0) return (8 << 20) | (sh << 16); }
    let quad = -1, t1 = -1, t2 = -1, p1 = -1, p2 = -1;
    for (let r = 12; r >= 0; r--) {
      const k = rc[r];
      if (k === 4) quad = r;
      else if (k === 3) { if (t1 < 0) t1 = r; else if (t2 < 0) t2 = r; }
      else if (k === 2) { if (p1 < 0) p1 = r; else if (p2 < 0) p2 = r; }
    }
    if (quad >= 0) return (7 << 20) | (quad << 16) | (topRanks(mask & ~(1 << quad), 1) << 12);
    if (t1 >= 0 && (t2 >= 0 || p1 >= 0)) return (6 << 20) | (t1 << 16) | (Math.max(t2, p1) << 12);
    if (fs >= 0) return (5 << 20) | topRanks(sm[fs], 5);
    const sh = straightHigh(mask);
    if (sh >= 0) return (4 << 20) | (sh << 16);
    if (t1 >= 0) return (3 << 20) | (t1 << 16) | (topRanks(mask & ~(1 << t1), 2) << 8);
    if (p1 >= 0 && p2 >= 0) return (2 << 20) | (p1 << 16) | (p2 << 12) | (topRanks(mask & ~(1 << p1) & ~(1 << p2), 1) << 8);
    if (p1 >= 0) return (1 << 20) | (p1 << 16) | (topRanks(mask & ~(1 << p1), 3) << 4);
    return topRanks(mask, 5);
  }
  // Human-readable names for the categories above. score >> 20 drops the
  // tie-break part and leaves the category number.
  const CATEGORY = ['High card', 'Pair', 'Two pair', 'Trips', 'Straight', 'Flush', 'Full house', 'Quads', 'Straight flush'];
  const categoryOf = (score) => CATEGORY[score >> 20];

  /* ---------- 169 hand classes on a 13x13 grid ----------
   * id = hi*13+lo for suited (hi>lo), lo*13+hi for offsuit, r*13+r for pairs */
  // Which of the 169 starting-hand kinds two cards belong to. The 169 kinds are
  // laid out on a 13 x 13 grid: pairs on the diagonal, suited hands on one side,
  // offsuit hands on the other. Grouping by kind is why ranges stay small and fast.
  function classId(c1, c2) {
    let r1 = c1 >> 2, r2 = c2 >> 2;
    const suited = (c1 & 3) === (c2 & 3);
    if (r1 < r2) { const t = r1; r1 = r2; r2 = t; }
    if (r1 === r2) return r1 * 14;
    return suited ? r1 * 13 + r2 : r2 * 13 + r1;
  }
  // The readable name of a hand kind, such as "AKs", "QQ" or "T9o".
  function classLabel(id) {
    const a = Math.floor(id / 13), b = id % 13;
    if (a === b) return RANKS[a] + RANKS[a];
    return a > b ? RANKS[a] + RANKS[b] + 's' : RANKS[b] + RANKS[a] + 'o';
  }
  // How many exact two-card combinations a hand kind has: 6 for a pair (AA can be
  // made 6 ways), 4 for suited, 12 for offsuit. Needed so that ranges count real
  // combinations, not just kinds: AKo is three times as common as AKs.
  function classCombos(id) {
    const a = Math.floor(id / 13), b = id % 13;
    return a === b ? 6 : a > b ? 4 : 12;
  }
  // Every one of the 1,326 possible two-card hands, built once at start-up and
  // grouped by kind, so samplers don't have to rebuild them each time.
  const ALL_COMBOS = []; // [c1, c2, classId]
  for (let a = 0; a < 52; a++) for (let b = a + 1; b < 52; b++) ALL_COMBOS.push([a, b, classId(a, b)]);
  const COMBOS_BY_CLASS = Array.from({ length: 169 }, () => []);
  ALL_COMBOS.forEach((c) => COMBOS_BY_CLASS[c[2]].push(c));

  /* ---------- ranges: Float32Array(169) of weights 0..1 ---------- */
  // The order of the 169 kinds from strongest to weakest, precomputed in
  // js/data.js (by all-in equity against a random hand). If the data file is
  // missing, fall back to a plain order so the app still loads.
  function rankingOrder() {
    return (SA.DATA && SA.DATA.ranking) || Array.from({ length: 169 }, (_, i) => i);
  }
  /* top pct (0..1) of all 1326 combos by preflop ranking; last class partially weighted */
  // Builds a "top X%" range. It walks down the strength order, adding whole kinds
  // until X% of all combinations is reached. The last kind is only partly
  // included, so 17.3% really means 17.3% and not "rounded to the next kind".
  function topRange(pct) {
    const r = new Float32Array(169);
    let need = Math.max(0, Math.min(1, pct)) * 1326;
    for (const id of rankingOrder()) {
      if (need <= 0) break;
      const n = classCombos(id);
      r[id] = Math.min(1, need / n);
      need -= n;
    }
    return r;
  }
  /* percentile of a class in the ranking: share of combos ranked at or above it (0..1) */
  // classPercentile answers "how strong is this hand?" as the share of all hands
  // that are at least as strong (AA is about 0.5%, 72o is 100%). It's computed
  // once and cached because it never changes during a session.
  let pctCache = null;
  function classPercentile(id) {
    if (!pctCache) {
      pctCache = new Float32Array(169);
      let acc = 0;
      for (const cid of rankingOrder()) { acc += classCombos(cid); pctCache[cid] = acc / 1326; }
    }
    return pctCache[id];
  }
  // Lets tools/build-data.js clear the cache after it recomputes the ranking.
  function resetCaches() { pctCache = null; }
  // Turns a stored Nash range (a string of 169 '0'/'1' characters, one per kind)
  // into a range of weights. Storing ranges as short strings keeps js/data.js small.
  function rangeFromBits(bits) {
    const r = new Float32Array(169);
    for (let i = 0; i < 169; i++) r[i] = bits[i] === '1' ? 1 : 0;
    return r;
  }
  // What share of all 1,326 combinations a range covers, from 0 to 1.
  function rangeShare(range) {
    let s = 0;
    for (let i = 0; i < 169; i++) s += range[i] * classCombos(i);
    return s / 1326;
  }

  /* Weighted sampler over the combos of a range, excluding dead cards. */
  // A sampler draws random hands from a range, more often for higher weights.
  // Cards already visible (your cards, the board) are "dead" and skipped, because
  // an opponent can't hold a card that is already on the table.
  // How it works: list every allowed combination with a running total of the
  // weights, pick a random point along that total, and find it by binary search.
  // That makes each draw very quick even for large ranges.
  function makeSampler(range, dead) {
    const c1 = [], c2 = [], cum = [];
    let tot = 0;
    for (let id = 0; id < 169; id++) {
      const w = range[id];
      if (w <= 0) continue;
      for (const cb of COMBOS_BY_CLASS[id]) {
        if (dead && (dead[cb[0]] || dead[cb[1]])) continue;
        tot += w; c1.push(cb[0]); c2.push(cb[1]); cum.push(tot);
      }
    }
    const n = cum.length;
    return {
      size: n, total: tot,
      sample(out) {
        const x = Math.random() * tot;
        let lo = 0, hi = n - 1;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (cum[mid] < x) lo = mid + 1; else hi = mid; }
        out[0] = c1[lo]; out[1] = c2[lo];
        return out;
      },
      combos() { const a = []; for (let i = 0; i < n; i++) a.push([c1[i], c2[i], i ? cum[i] - cum[i - 1] : cum[0]]); return a; },
    };
  }
  /* Build a sampler from an explicit weighted combo list [[c1,c2,w],...] */
  // Same idea, but from an explicit list of exact hands with weights. Used after
  // the flop, when opponent ranges have been narrowed hand by hand.
  function samplerFromCombos(list) {
    const c1 = [], c2 = [], cum = [];
    let tot = 0;
    for (const [a, b, w] of list) { if (w <= 0) continue; tot += w; c1.push(a); c2.push(b); cum.push(tot); }
    const n = cum.length;
    return {
      size: n, total: tot,
      sample(out) {
        const x = Math.random() * tot;
        let lo = 0, hi = n - 1;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (cum[mid] < x) lo = mid + 1; else hi = mid; }
        out[0] = c1[lo]; out[1] = c2[lo];
        return out;
      },
    };
  }

  // Make everything above available to the other files through the shared SA object.
  Object.assign(SA, {
    RANKS, SUITS, SUIT_SYM, parseCard, parseCards, cardStr, evalCards, categoryOf, straightHigh,
    classId, classLabel, classCombos, ALL_COMBOS, COMBOS_BY_CLASS,
    topRange, classPercentile, resetCaches, rangeFromBits, rangeShare, makeSampler, samplerFromCombos,
  });
})(typeof window !== 'undefined' ? window : globalThis);
