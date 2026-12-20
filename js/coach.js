/* Spin Advisor — AI coach (optional, off by default).
 * Asks Claude for a second opinion on the hero's decision. Claude gets the current hand,
 * the math engine's recommendation and numbers, and each opponent's behaviour profile.
 * It keeps the engine's play unless the opponents' observed tendencies justify an exploit.
 *
 * Privacy: when switched on, this sends the hand state and opponent statistics to the
 * Anthropic API with the user's own API key. Player names are replaced by "Opponent A/B";
 * the key is kept in this browser's localStorage only and is never exported.
 * The official Anthropic SDK (js/vendor/anthropic-sdk.js) is loaded only when the coach is used. */
(function (g) {
  'use strict';
  const SA = g.SA || (g.SA = {});
  const KEY_STORE = 'spinAdvisor.coachKey';
  let cached = { key: '', client: null }; // one API client per key
  const SDK_SRC = 'js/vendor/anthropic-sdk.js';

  const MODELS = [
    { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 — best judgment' },
    { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 — faster, cheaper' },
    { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 — fastest, cheapest' },
  ];
  const FAST_MODELS = ['claude-opus-5-5']; // models with fast mode on the Claude API
  const modelLabel = (id) => (MODELS.find((m) => m.id === id) || { label: id }).label.split(' — ')[0];

  /* ---------- API key (separate from the research data) ---------- */
  // Where the key is remembered: 'tab' = sessionStorage (forgotten when the tab closes, the default)
  // or 'browser' = localStorage (kept until you press "Forget key"). Never in the research data or exports.
  const MODE_STORE = 'spinAdvisor.coachKeyMode';
  const getKeyMode = () => { try { return localStorage.getItem(MODE_STORE) || (localStorage.getItem(KEY_STORE) ? 'browser' : 'tab'); } catch (e) { return 'tab'; } };
  const getKey = () => { try { return sessionStorage.getItem(KEY_STORE) || localStorage.getItem(KEY_STORE) || ''; } catch (e) { return ''; } };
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
  function preconnect() {
    if (typeof document === 'undefined' || document.querySelector('link[data-coach-preconnect]')) return;
    const l = document.createElement('link');
    l.rel = 'preconnect'; l.href = 'https://api.anthropic.com'; l.crossOrigin = 'anonymous'; l.dataset.coachPreconnect = '1';
    document.head.appendChild(l);
  }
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
  const SYSTEM = [
    'You are a poker coach giving a live second opinion in a private 3-max Spin & Go research experiment (friends playing on a test site; the hero types each hand in by hand).',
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
  function buildPayload(o) {
    const { st, table, rec, mode, payouts, multiplier, hands, tracker, handNo } = o;
    const pos = SA.Model.positions(st);
    const bb = st.bb || 1;
    const label = {};
    let k = 0;
    st.seats.forEach((s, i) => { label[s.name] = i === st.heroSeat ? 'Hero' : 'Opponent ' + 'ABCDEFG'[k++]; });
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
        behaviour: { hands_observed: prof.hands, preflop: prof.preflop, postflop: prof.postflop, recent_hands: prof.recentHands, shown_at_showdown: prof.shown },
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
        recommendation: rec.label, action_type: rec.category, raise_to: rec.amount || null,
        rationale: rec.rationale,
        numbers: (rec.details || []).reduce((m, d) => ((m[d.k] = d.v), m), {}),
      },
      opponents,
    };
  }

  /* ---------- cost estimate ----------
   * List prices in USD per million tokens (platform.claude.com/docs/en/about-claude/pricing, Dec 2026):
   * [input, 5-minute cache write, cache read, output]. Fast mode doubles every rate. Estimate only:
   * the Console's Cost page is the real bill. */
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
    if (id === 'claude-haiku-5-5' && prompt > 100000) p = [0.50, 0.625, 0.05, 2.50];
    const m = speed === 'fast' ? 2 : 1;
    return (m * ((u.input || 0) * p[0] + (u.cacheWrite || 0) * p[1] + (u.cacheRead || 0) * p[2] + (u.output || 0) * p[3])) / 1e6;
  }
  const usageOf = (r) => (r && r.usage ? { input: r.usage.input_tokens || 0, output: r.usage.output_tokens || 0, cacheWrite: r.usage.cache_creation_input_tokens || 0, cacheRead: r.usage.cache_read_input_tokens || 0 } : null);

  /* ---------- call Claude ---------- */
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
      max_tokens: 16000,
      cache_control: { type: 'ephemeral' },
      system: SYSTEM,
      output_config: { effort, format: betaJSONSchemaOutputFormat(SCHEMA) },
      messages: [{ role: 'user', content: 'Current spot (JSON):\n' + JSON.stringify(payload) }],
    };
    // Server-side refusal fallback (Opus 5.5 / Sonnet 5.5): if the model declines, the API retries on a fallback model.
    if (model !== 'claude-haiku-5-5') { params.betas = ['server-side-fallback-2026-07-01']; params.fallbacks = 'default'; }
    if (fast) params.speed = 'fast'; // up to 2.5x faster output, 2x price (Opus 5.5)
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
