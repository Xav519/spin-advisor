// ============================================================================
// FILE: js/coach.js  (the AI coach: asking Claude for a second opinion)
//
// WHAT THIS FILE IS FOR
// When the coach is switched on, this file asks Claude (Anthropic's AI model)
// for a second opinion on each of your decisions. It:
//   1. decides whether the spot is worth asking about, and how hard Claude
//      should think (spotPlan);
//   2. builds the question: the hand, the maths engine's advice and numbers,
//      and a profile of each opponent, with real names replaced by
//      "Hero", "Opponent A" and "Opponent B" (buildPayload);
//   3. sends it over an encrypted connection straight to Anthropic's API,
//      signed with YOUR API key, and reads back a structured answer (ask);
//   4. forces the answer onto a legal poker move (normalize);
//   5. estimates what the question cost (costOf).
//
// WHERE THE QUESTION GOES
// Your browser -> https://api.anthropic.com -> Claude -> back to your browser.
// There's no other server in between. The question is billed to the Claude
// Console account that owns the API key.
//
// WHY IT'S BUILT THIS WAY
// * A second opinion, never a replacement: the engine's advice is on screen
//   first, and nothing is played until you press a key.
// * Speed: Claude only thinks hard on hard spots, obvious spots aren't asked,
//   and the connection is opened in advance.
// * Safety: only numbers, cards and fixed labels are sent; the key is kept
//   apart from your data and never exported; the answer must match a strict
//   format and is checked before it's shown.
//
// This is the ONLY file in the app that uses the internet.
// ============================================================================

/* Spin Advisor: AI coach (optional, off by default).
 * Asks Claude for a second opinion on the hero's decision. Claude gets the current hand,
 * the math engine's recommendation and numbers, and each opponent's behaviour profile.
 * It keeps the engine's play unless the opponents' observed tendencies justify an exploit.
 *
 * Privacy: when switched on, this sends the hand state and opponent statistics to the
 * Anthropic API with the user's own API key. Player names are replaced by "Opponent A/B";
 * the key is kept in this browser only (by default only in this tab) and is never exported.
 * The official Anthropic SDK (js/vendor/anthropic-sdk.js) is loaded only when the coach is used. */
(function (g) {
  'use strict';
  const SA = g.SA || (g.SA = {});
  // The API key gets its own storage entry, separate from the research data in
  // store.js. That separation is what guarantees it never ends up in an export.
  const KEY_STORE = 'spinAdvisor.coachKey';
  let cached = { key: '', client: null }; // one API client per key
  const SDK_SRC = 'js/vendor/anthropic-sdk.js';

  // The Claude models you can choose in Setup. Opus is the default because the
  // coach's value is judgement about people, where the biggest model is best.
  const MODELS = [
    { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 (default, not benchmarked)' },
    { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 — faster, cheaper' },
    { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 — fastest, cheapest' },
  ];
  // Fast mode (quicker answers at a higher price) is only offered for these models.
  const FAST_MODELS = ['claude-opus-5-5']; // models with fast mode on the Claude API
  const modelLabel = (id) => (MODELS.find((m) => m.id === id) || { label: id }).label.split(/ \u2014 | \(/)[0]; // the model name only, without the note after it

  /* ---------- API key (separate from the research data) ---------- */
  // Where the key is remembered: 'tab' = sessionStorage (forgotten when the tab closes, the default)
  // or 'browser' = localStorage (kept until you press "Forget key"). Never in the research data or exports.
  const MODE_STORE = 'spinAdvisor.coachKeyMode';
  // Reading storage is wrapped in try/catch because some browsers block storage
  // (private modes, strict settings). Then the coach just behaves as "no key".
  const getKeyMode = () => { try { return localStorage.getItem(MODE_STORE) || (localStorage.getItem(KEY_STORE) ? 'browser' : 'tab'); } catch (e) { return 'tab'; } };
  const getKey = () => { try { return sessionStorage.getItem(KEY_STORE) || localStorage.getItem(KEY_STORE) || ''; } catch (e) { return ''; } };
  // Saves (or, with an empty key, forgets) the API key. Both places are cleared
  // first, so switching between "this tab" and "this browser" never leaves an old
  // copy behind.
  function setKey(k, mode) {
    mode = mode || getKeyMode();
    try {
      sessionStorage.removeItem(KEY_STORE); localStorage.removeItem(KEY_STORE);
      if (k) (mode === 'browser' ? localStorage : sessionStorage).setItem(KEY_STORE, k.trim());
      localStorage.setItem(MODE_STORE, mode);
    } catch (e) { /* storage off */ }
    cached = { key: '', client: null }; // drop the client that held the old key
  }

  /* ---------- lazy SDK load ---------- */
  // Anthropic's official SDK (the library that talks to the API) is only loaded
  // when the coach is first used. People who never use the coach never load it.
  let sdkPromise = null;
  function loadSDK() {
    if (g.AnthropicSDK) return Promise.resolve(g.AnthropicSDK);
    if (sdkPromise) return sdkPromise;
    sdkPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = SDK_SRC;
      s.onload = () => (g.AnthropicSDK ? resolve(g.AnthropicSDK) : reject(new Error('SDK did not load')));
      s.onerror = () => { sdkPromise = null; reject(new Error('Could not load ' + SDK_SRC)); };
      document.head.appendChild(s);
    });
    return sdkPromise;
  }

  /* ---------- speed: connection warm-up, one client per key ---------- */
  // Opens the connection to Anthropic's servers in advance, as soon as the coach
  // is switched on. Setting up a secure connection takes time, so doing it early
  // makes the first answer arrive sooner.
  function preconnect() {
    if (typeof document === 'undefined' || document.querySelector('link[data-coach-preconnect]')) return;
    const l = document.createElement('link');
    l.rel = 'preconnect'; l.href = 'https://api.anthropic.com'; l.crossOrigin = 'anonymous'; l.dataset.coachPreconnect = '1';
    document.head.appendChild(l);
  }
  // Reuses one API client per key instead of creating a new one for every
  // question, which keeps the connection warm.
  // dangerouslyAllowBrowser: the SDK requires this flag to run inside a web page.
  // The name is a warning: any script on the same page could read the key. This
  // app loads no outside scripts, which is why it's acceptable here.
  // maxRetries 1 and a 45-second timeout: a live game can't wait long.
  function clientFor(Anthropic, key) {
    if (cached.client && cached.key === key) return cached.client;
    cached = { key, client: new Anthropic({ apiKey: key, dangerouslyAllowBrowser: true, maxRetries: 1, timeout: 45 * 1000 }) };
    return cached.client;
  }

  /* ---------- how hard is this spot? (decides whether to ask, and how hard Claude thinks) ----------
   * Uses the engine's own output: edge size, street, whether hero faces a bet, hand rank.
   *   obvious -> not asked automatically (trash preflop folds, huge preflop edges)
   *   simple  -> effort "low"
   *   hard    -> effort "medium" (close spots, facing a postflop bet, any river decision) */
  // WHY: asking about every decision would be slow and costly, and most spots
  // are clear. So the spot is rated from the engine's own numbers first:
  //   * obvious (a clear fold of a weak hand, or a huge edge): not asked,
  //     because the coach would almost never change the answer;
  //   * hard (a close call, facing a bet after the flop, any river decision):
  //     "medium" effort, so Claude thinks more where reads matter most;
  //   * simple (everything else): "low" effort, for a quick answer.
  function spotPlan(o) {
    const { street, rec, mode, bb, toCall, heroPct } = o;
    const edgeBB = rec.ev == null ? null : mode === 'icm' ? null : Math.abs(rec.ev) / (bb || 1);
    const edgePrize = rec.ev == null || mode !== 'icm' ? null : Math.abs(rec.ev) * 100; // % prize equity
    const close = rec.ev != null && rec.ev !== 0 && (edgeBB != null ? edgeBB < 0.3 : edgePrize < 0.2);
    const huge = edgeBB != null ? edgeBB >= 3 : edgePrize != null && edgePrize >= 3;
    let tier, why;
    if (street === 'preflop' && rec.category === 'fold' && heroPct > 0.45 && !close) { tier = 'obvious'; why = 'weak hand, clear fold'; }
    else if (street === 'preflop' && huge) { tier = 'obvious'; why = 'very large edge'; }
    else if (close) { tier = 'hard'; why = 'close spot'; }
    else if (street === 'river') { tier = 'hard'; why = 'river decision'; }
    else if (street !== 'preflop' && toCall > 0) { tier = 'hard'; why = 'facing a postflop bet'; }
    else { tier = 'simple'; why = street === 'preflop' ? 'clear preflop spot' : 'no bet to face'; }
    return { tier, why, effort: tier === 'hard' ? 'medium' : 'low' };
  }

  /* ---------- prompt ---------- */
  // THE COACH'S STANDING INSTRUCTIONS ("system prompt"), sent with every question.
  // Main ideas: trust the engine's maths, only change the play when the opponent
  // data gives a concrete reason, always quote the evidence and its sample size,
  // treat small samples as weak, and only answer with a legal move.
  // It contains no personal data.
  const SYSTEM = [
    'You are a poker coach giving a second opinion on a 3-player Spin & Go game (the hero types each hand in by hand).',
    'A math engine has already analysed the spot with Nash push/fold ranges, Monte Carlo equity against modelled ranges, exact side pots and ICM. Its numbers are reliable: do not redo them.',
    'Your job is to add what the engine cannot see well: the specific opponents. Use their observed tendencies (preflop and postflop stats with sample sizes), their recent hand lines, the bet sizes and line they have taken in this hand, and stack-pressure dynamics (who is short, who can bust whom, ICM pressure when payouts are not winner-take-all).',
    '',
    'Decision rules:',
    '- Keep the engine\'s action unless the opponent data gives a concrete reason to deviate. Name the stat and its sample size when you deviate.',
    '- Small samples are weak evidence: under about 15 hands on a player, or under about 5 occurrences of the specific situation, lean on the engine and say the read is tentative.',
    '- When the engine marks the spot as close (small EV difference), opponent tendencies should decide it.',
    '- Cards an opponent showed at showdown (shown_at_showdown, and "showed" in recent hands) are the strongest evidence of what their bets, raises and shoves mean. Weigh them above frequency stats, but one or two showdowns are still a small sample.',
    '- Only choose legal actions. CHECK only when to_call is 0. CALL only when to_call > 0. RAISE needs raise_to (the total bet in chips, not the increment) between min_raise_to and max_raise_to; if you want to put in max_raise_to or more, choose ALL_IN instead. Set raise_to to 0 for any action other than RAISE.',
    '- If you want a different size than the engine (for example a smaller steal, or a larger value bet against a calling station), choose RAISE with your size.',
    '',
    'Writing rules:',
    '- Refer to players exactly as given: "Hero", "Opponent A", "Opponent B".',
    '- summary: one short line (about 12 words) a player can read at a glance.',
    '- explanation: 2 to 4 short sentences giving the evidence behind the play (the stats, sample sizes, bet sizes or engine numbers that decide it). State conclusions and evidence only; do not narrate a thought process.',
    '- reads: at most one sentence per opponent still relevant to the hand, focused on how to exploit them.',
    '- Plain text only: no markdown, no headings.',
  ].join('\n');

  // The exact shape the answer must have (a JSON schema). The API guarantees the
  // answer matches it, so the app can read it reliably instead of guessing from
  // free text. The field is called "explanation", not "reasoning", on purpose:
  // asking a model to write out its whole reasoning can trigger a refusal.
  const SCHEMA = {
    type: 'object',
    additionalProperties: false,
    required: ['action', 'raise_to', 'agrees_with_engine', 'confidence', 'summary', 'explanation', 'reads'],
    properties: {
      action: { type: 'string', enum: ['FOLD', 'CHECK', 'CALL', 'RAISE', 'ALL_IN'] },
      raise_to: { type: 'integer', description: 'Total bet in chips when action is RAISE; 0 otherwise.' },
      agrees_with_engine: { type: 'boolean' },
      confidence: { type: 'string', enum: ['low', 'medium', 'high'] },
      summary: { type: 'string' },
      explanation: { type: 'string' },
      reads: {
        type: 'array',
        items: {
          type: 'object', additionalProperties: false, required: ['player', 'read'],
          properties: { player: { type: 'string' }, read: { type: 'string' } },
        },
      },
    },
  };

  /* Build the request payload from the live state. Real names are replaced by labels. */
  // Builds the question. PRIVACY: real player names are swapped for "Hero",
  // "Opponent A" and "Opponent B" right here, before anything leaves the
  // computer. Only numbers, cards, positions and fixed labels are included,
  // so nothing typed by other people can sneak instructions into the question.
  function buildPayload(o) {
    const { st, table, rec, mode, payouts, multiplier, hands, tracker, handNo } = o;
    const pos = SA.Model.positions(st);
    const bb = st.bb || 1;
    const label = {};
    let k = 0;
    st.seats.forEach((s, i) => { label[s.name] = i === st.heroSeat ? 'Hero' : 'Opponent ' + 'ABCDEFG'[k++]; });
    // The engine's text can name players too (for example "27% equity vs Anna's
    // betting range"), so real names are replaced inside it as well. Only whole
    // words are replaced, longest names first, so "Al" never changes "call".
    const escRe = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const names = Object.keys(label).filter(Boolean).sort((a, b) => b.length - a.length);
    const scrub = (txt) => names.reduce((s, n) => s.replace(new RegExp('(^|[^\\w])' + escRe(n) + '(?![\\w])', 'g'), '$1' + label[n]), String(txt == null ? '' : txt));
    const L = table.legal();
    const nm = (i) => label[st.seats[i].name];
    const r1 = (x) => Math.round(x * 10) / 10;
    const cs = (c) => (typeof c === 'number' ? SA.cardStr(c) : String(c));
    const opponents = st.seats.map((s, i) => ({ s, i })).filter(({ s, i }) => i !== st.heroSeat && !s.out).map(({ s, i }) => {
      const prof = SA.Behavior.profile(hands, s.name, 8);
      const ts = tracker.stats(s.name);
      return {
        player: label[s.name],
        in_this_hand: !s.folded,
        behaviour: { hands_observed: prof.hands, preflop: prof.preflop, postflop: prof.postflop, river: prof.river, recent_hands: prof.recentHands, shown_at_showdown: prof.shown },
        push_fold_vs_nash: { shove_frequency_vs_nash: r1(ts.pushFactor), call_shove_frequency_vs_nash: r1(ts.callFactor), fold_to_shove_pct: ts.ftsPct == null ? null : Math.round(ts.ftsPct * 100), shoves_faced: ts.facedShove || 0 },
      };
    });
    return {
      game: {
        format: '3-max Spin & Go hyper-turbo, everyone starts with the same stack',
        payout_model: mode === 'icm' ? `ICM, payouts ${payouts.map((x) => Math.round(x * 100) + '%').join(' / ')}` : 'winner-take-all (chip EV)',
        prize_multiplier: multiplier, blinds: `${st.sb}/${st.bb}`, level: st.level, hand_number_in_match: handNo,
      },
      table: st.seats.map((s, i) => ({
        player: nm(i), position: pos.labels[i], stack_chips: s.stack, stack_bb: r1(s.stack / bb), bet_this_street: s.bet,
        status: s.out ? 'busted' : s.folded ? 'folded' : s.allIn ? 'all-in' : 'active',
      })),
      hero: { cards: st.heroCards.map(cs).join(' '), position: pos.labels[st.heroSeat] },
      street: st.street,
      board: st.board.map(cs).join(' ') || '(none)',
      pot_chips: st.pot, pot_bb: r1(st.pot / bb),
      to_call: L.toCall, min_raise_to: L.canRaise ? L.minRaiseTo : null, max_raise_to: L.maxRaiseTo,
      action_history: st.actions.map((a) => `${a.street}: ${nm(a.seat)} ${a.action === 'post' ? 'posts' : a.action}${a.action === 'post' || a.action === 'call' ? ' ' + a.amount : a.to ? ' to ' + a.to : ''}`),
      engine: {
        recommendation: scrub(rec.label), action_type: rec.category, raise_to: rec.amount || null,
        rationale: scrub(rec.rationale),
        numbers: (rec.details || []).reduce((m, d) => ((m[d.k] = typeof d.v === 'string' ? scrub(d.v) : d.v), m), {}),
      },
      opponents,
    };
  }

  /* ---------- cost estimate ----------
   * List prices in USD per million tokens (platform.claude.com/docs/en/about-claude/pricing, Dec 2026):
   * [input, 5-minute cache write, cache read, output]. Fast mode doubles every rate. Estimate only:
   * the Console's Cost page is the real bill. */
  // Used for the cost meter in the coach panel. It's an estimate from the token
  // counts the API reports; the Console's Cost page is the real bill.
  const PRICES = {
    'claude-opus-5-5': [4, 5, 0.20, 20],
    'claude-sonnet-5-5': [2, 2.5, 0.10, 10],
    'claude-haiku-5-5': [0.10, 0.125, 0.01, 0.50],
  };
  function costOf(u, model, speed) {
    if (!u) return 0;
    const id = Object.keys(PRICES).find((k) => String(model || '').startsWith(k)) || 'claude-opus-5-5';
    let p = PRICES[id];
    const prompt = (u.input || 0) + (u.cacheWrite || 0) + (u.cacheRead || 0);
    // Haiku has a higher price tier for very long prompts (over 100,000 tokens).
    if (id === 'claude-haiku-5-5' && prompt > 100000) p = [0.50, 0.625, 0.05, 2.50];
    const m = speed === 'fast' ? 2 : 1;
    return (m * ((u.input || 0) * p[0] + (u.cacheWrite || 0) * p[1] + (u.cacheRead || 0) * p[2] + (u.output || 0) * p[3])) / 1e6;
  }
  // Reads the token counts the API reports for one answer.
  const usageOf = (r) => (r && r.usage ? { input: r.usage.input_tokens || 0, output: r.usage.output_tokens || 0, cacheWrite: r.usage.cache_creation_input_tokens || 0, cacheRead: r.usage.cache_read_input_tokens || 0 } : null);

  /* ---------- call Claude ---------- */
  // Sends one question and waits for the answer. "signal" lets the app cancel
  // the question if you act before the answer arrives, so stale advice is never
  // shown and no time is wasted.
  async function ask(payload, cfg, signal, opt) {
    opt = opt || {};
    const key = getKey();
    if (!key) throw new Error('Add your Anthropic API key in Setup → AI coach.');
    const { Anthropic, betaJSONSchemaOutputFormat } = await loadSDK();
    const client = clientFor(Anthropic, key);
    const model = cfg.model || 'claude-opus-5-5';
    const effort = opt.effort || (cfg.effort && cfg.effort !== 'auto' ? cfg.effort : 'low');
    const fast = !!cfg.fast && FAST_MODELS.includes(model);
    const params = {
      model,
      // max_tokens: upper limit on the answer length (thinking included).
      // cache_control: lets the API reuse the unchanging part of the question
      // (the instructions) between questions, which is cheaper and faster.
      // output_config: how hard to think (effort), and the required answer format.
      max_tokens: 16000,
      cache_control: { type: 'ephemeral' },
      system: SYSTEM,
      output_config: { effort, format: betaJSONSchemaOutputFormat(SCHEMA) },
      messages: [{ role: 'user', content: 'Current spot (JSON):\n' + JSON.stringify(payload) }],
    };
    // Server-side refusal fallback (Opus 5.5 / Sonnet 5.5): if the model declines, the API retries on a fallback model.
    if (model !== 'claude-haiku-5-5') { params.betas = ['server-side-fallback-2026-07-01']; params.fallbacks = 'default'; }
    if (fast) params.speed = 'fast'; // up to 2.5x faster output, 2x price (Opus 5.5)
    // Start the clock: answer times are recorded and shown in Results.
    const t0 = performance.now();
    let res;
    try {
      try {
        // fast request: no automatic retries, so a fast-mode rate limit falls back to standard speed at once
        res = await client.beta.messages.parse(params, fast ? { signal, maxRetries: 0 } : { signal });
      } catch (e) {
        const retryStandard = fast && !signal.aborted && (e instanceof Anthropic.RateLimitError || e instanceof Anthropic.InternalServerError || (e instanceof Anthropic.APIConnectionError && !(e instanceof Anthropic.APIConnectionTimeoutError)));
        if (!retryStandard) throw e;
        delete params.speed;
        res = await client.beta.messages.parse(params, { signal });
      }
    } catch (e) {
      // Turn technical errors into short messages a player can act on during a game.
      // A cancelled question (you acted first) is not an error, so it's passed on as is.
      if (e instanceof Anthropic.APIUserAbortError) throw e;
      if (e instanceof Anthropic.AuthenticationError) throw new Error('The API key was rejected (401). Check it in Setup → AI coach.');
      if (e instanceof Anthropic.PermissionDeniedError) throw new Error('This API key has no access to ' + model + ' (403).');
      if (e instanceof Anthropic.RateLimitError) throw new Error('Rate limited (429) — wait a moment and press I to ask again.');
      if (e instanceof Anthropic.APIConnectionTimeoutError) throw new Error('No answer within 45 s — play on; press I to ask again.');
      if (e instanceof Anthropic.BadRequestError) throw new Error('Request rejected (400): ' + e.message);
      if (e instanceof Anthropic.APIConnectionError) throw new Error('No connection to the Anthropic API — check the internet connection.');
      if (e instanceof Anthropic.APIError) throw new Error(`API error ${e.status || ''}: ${e.message}`);
      throw e;
    }
    const usage = usageOf(res);
    const speed = (res.usage && res.usage.speed) || (params.speed ? 'fast' : 'standard');
    const cost = costOf(usage, res.model || model, speed);
    // refusals and cut-off answers are still billed: the error carries the cost so the meter counts it
    const billed = (msg) => Object.assign(new Error(msg), { usage, cost, model: res.model || model });
    if (res.stop_reason === 'refusal') throw billed('The model declined this request' + (res.stop_details && res.stop_details.explanation ? ': ' + res.stop_details.explanation : '.'));
    if (res.stop_reason === 'max_tokens') throw billed('The answer was cut off (max_tokens). Try a lower effort.');
    const out = res.parsed_output;
    if (!out || !out.action) throw billed('The answer could not be read as JSON.');
    return { advice: out, model: res.model, effort, speed, ms: Math.round(performance.now() - t0), usage, cost };
  }

  /* Map the coach's answer onto the table's legal actions. */
  // SAFETY NET: whatever the coach answers, turn it into a move that is legal
  // right now. A raise that is too big becomes all-in, too small becomes the
  // minimum raise, a check facing a bet becomes a call, and it never folds when
  // checking is free. The coach can't suggest an impossible play.
  function normalize(adv, legal) {
    const a = Object.assign({}, adv);
    let cat = { FOLD: 'fold', CHECK: 'check', CALL: 'call', RAISE: 'raise', ALL_IN: 'allin' }[a.action] || 'fold';
    let to = cat === 'raise' ? Math.round(a.raise_to || 0) : 0;
    if (cat === 'check' && legal.toCall > 0) cat = 'call';
    if (cat === 'call' && legal.toCall === 0) cat = 'check';
    if (cat === 'fold' && legal.toCall === 0) cat = 'check'; // never fold for free
    if (cat === 'raise') {
      if (!legal.canRaise) cat = legal.toCall > 0 ? 'call' : 'check';
      else if (to >= legal.maxRaiseTo) { cat = 'allin'; to = 0; }
      else to = Math.max(legal.minRaiseTo, to);
    }
    // nobody has bet on this street yet -> it's a bet, not a raise (same wording as the engine)
    const label = { fold: 'FOLD', check: 'CHECK', call: 'CALL', raise: (legal.currentBet === 0 ? 'BET ' : 'RAISE TO ') + to, allin: 'ALL-IN' }[cat];
    return { category: cat, raiseTo: to, label };
  }

  SA.Coach = { MODELS, FAST_MODELS, PRICES, costOf, modelLabel, getKey, setKey, getKeyMode, loadSDK, preconnect, spotPlan, buildPayload, ask, normalize, SYSTEM, SCHEMA };
})(typeof window !== 'undefined' ? window : globalThis);
