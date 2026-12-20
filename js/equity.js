/* Monte Carlo showdown engine, side-pot settlement, ICM. */
(function (g) {
  'use strict';
  const SA = (g.SA = g.SA || {});

  /* Run `iters` random completions.
   * players: array of {hand:[c1,c2]} (fixed) or {sampler} (range)
   * cb(scores:Int32Array) per completed iteration. Returns iterations done. */
  function mcRun(players, board, iters, cb, extraDead) {
    const dead = new Uint8Array(52);
    for (const c of board) dead[c] = 1;
    if (extraDead) for (const c of extraDead) dead[c] = 1;
    for (const p of players) if (p.hand) { dead[p.hand[0]] = 1; dead[p.hand[1]] = 1; }
    const deck = [];
    for (let c = 0; c < 52; c++) if (!dead[c]) deck.push(c);
    const np = players.length;
    const stamp = new Int32Array(52);
    const scores = new Int32Array(np);
    const holes = players.map((p) => (p.hand ? p.hand.slice() : [0, 0]));
    const b5 = new Int32Array(5);
    for (let i = 0; i < board.length; i++) b5[i] = board[i];
    const buf = new Int32Array(7);
    let done = 0, guard = 0, st = 0;
    while (done < iters && guard < iters * 40) {
      guard++; st++;
      let ok = true;
      for (let i = 0; i < np; i++) {
        const p = players[i];
        if (!p.sampler) continue;
        const h = p.sampler.sample(holes[i]);
        if (dead[h[0]] || dead[h[1]] || stamp[h[0]] === st || stamp[h[1]] === st) { ok = false; break; }
        stamp[h[0]] = st; stamp[h[1]] = st;
      }
      if (!ok) continue;
      for (let m = board.length; m < 5;) {
        const c = deck[(Math.random() * deck.length) | 0];
        if (stamp[c] === st) continue;
        stamp[c] = st; b5[m++] = c;
      }
      buf[2] = b5[0]; buf[3] = b5[1]; buf[4] = b5[2]; buf[5] = b5[3]; buf[6] = b5[4];
      for (let i = 0; i < np; i++) { buf[0] = holes[i][0]; buf[1] = holes[i][1]; scores[i] = SA.evalCards(buf, 7); }
      cb(scores, holes);
      done++;
    }
    return done;
  }

  /* Equity of player 0 (fixed hand) vs the rest. Returns {eq, win, tie, n} */
  function equity(hero, board, villains, iters) {
    const players = [{ hand: hero }].concat(villains);
    let eq = 0, win = 0, tie = 0;
    const n = mcRun(players, board, iters || 3000, (s) => {
      let best = s[0], cnt = 0;
      for (let i = 1; i < s.length; i++) if (s[i] > best) best = s[i];
      if (s[0] !== best) return;
      for (let i = 0; i < s.length; i++) if (s[i] === best) cnt++;
      eq += 1 / cnt;
      if (cnt === 1) win++; else tie++;
    });
    return n ? { eq: eq / n, win: win / n, tie: tie / n, n } : { eq: 0, win: 0, tie: 0, n: 0 };
  }

  /* Side-pot settlement.
   * contrib[i]: total chips put in this hand; live[i]: still eligible; score[i]: hand strength (live only)
   * returns winnings[i] */
  function settle(contrib, live, score) {
    const n = contrib.length;
    const win = new Array(n).fill(0);
    const levels = Array.from(new Set(contrib.filter((c) => c > 0))).sort((a, b) => a - b);
    let prev = 0;
    for (const lv of levels) {
      let layer = 0;
      for (let i = 0; i < n; i++) layer += Math.max(0, Math.min(contrib[i], lv) - prev);
      if (layer <= 0) { prev = lv; continue; }
      let best = -1;
      const cont = [];
      for (let i = 0; i < n; i++) if (live[i] && contrib[i] >= lv) { cont.push(i); if (score[i] > best) best = score[i]; }
      if (!cont.length) { // nobody eligible: return to the contributors of the layer
        const payers = [];
        for (let i = 0; i < n; i++) if (contrib[i] > prev) payers.push(i);
        payers.forEach((i) => (win[i] += layer / payers.length));
      } else {
        const w = cont.filter((i) => score[i] === best);
        w.forEach((i) => (win[i] += layer / w.length));
      }
      prev = lv;
    }
    return win;
  }

  /* Malmuth-Harville ICM. stacks: chips; payouts: fractions by place (sum<=1). Returns $-share per player. */
  function icm(stacks, payouts) {
    const n = stacks.length;
    const res = new Array(n).fill(0);
    const pays = payouts.slice(0, n);
    while (pays.length < n) pays.push(0);
    const alive = [], dead = [];
    for (let i = 0; i < n; i++) (stacks[i] > 0 ? alive : dead).push(i);
    // busted players take the last places, shared equally
    const lastPlaces = pays.slice(alive.length);
    const deadShare = dead.length ? lastPlaces.reduce((a, b) => a + b, 0) / dead.length : 0;
    dead.forEach((i) => (res[i] = deadShare));
    function rec(rem, place, prob) {
      if (!rem.length || place >= alive.length) return;
      let tot = 0;
      for (const i of rem) tot += stacks[i];
      for (const i of rem) {
        const p = prob * (stacks[i] / tot);
        res[i] += p * pays[place];
        rec(rem.filter((j) => j !== i), place + 1, p);
      }
    }
    rec(alive, 0, 1);
    return res;
  }

  Object.assign(SA, { mcRun, equity, settle, icm });
})(typeof window !== 'undefined' ? window : globalThis);
