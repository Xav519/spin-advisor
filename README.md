# Spin Advisor

**A poker decision lab for 3-player Spin & Go.** You type in each hand. A maths engine, plus an optional AI coach, tells you the best play. Every decision is logged, so you can *measure* whether following the advice makes you play better.

![Vanilla JS](https://img.shields.io/badge/vanilla%20JS-no%20build%20step-f7df1e)
![Runs locally](https://img.shields.io/badge/runs-100%25%20in%20the%20browser-2ea44f)
![Manual entry](https://img.shields.io/badge/input-manual%20entry%20only-blue)
![No OCR](https://img.shields.io/badge/screen%20reading-none-lightgrey)
![MIT licence](https://img.shields.io/badge/licence-MIT-green)

![Spin Advisor Live tab: guide bar, recommended play with its numbers, AI coach panel, table view and card grid](docs/screenshots/01-live-overview.png)
*The Live tab on a second monitor. Across the top, the guide bar says what to do next.*
* **Left:** the engine's play with the numbers behind it, then the AI coach's second opinion.
* **Centre:** the table.
* **Right:** the card grid and the action buttons.

> **In one sentence:** Spin Advisor turns "I think I played that well" into a number, by comparing every decision you make with a mathematically grounded recommendation and tracking the results over hundreds of hands.

| | |
|---|---|
| **What it is** | A single web page. It runs in your browser with no server, no account and no install. |
| **How you use it** | You type the cards and actions as they happen (keyboard-first, about 1 second per action). |
| **What it gives you** | One clear recommendation per decision, the numbers behind it, and (optionally) a second opinion from Claude that reads your opponents' habits. |
| **What it measures** | Win rate against the 33.3% baseline, chips won per hand (BB/hand), how often you followed the advice, and what deviating cost or earned. |
| **What it is *not*** | Not a bot, not a screen reader (no OCR), not connected to any poker client. It never acts for you. |

---

## Table of contents

1. [Why I built this](#1-why-i-built-this)
2. [What it does](#2-what-it-does)
3. [How it works](#3-how-it-works)
4. [The AI coach](#4-the-ai-coach)
5. [Testing: how I check it and how I measure players](#5-testing-how-i-check-it-and-how-i-measure-players)
6. [From beginner to pro level: how to train with it](#6-from-beginner-to-pro-level-how-to-train-with-it)
7. [Is it profitable? Honestly: not necessarily](#7-is-it-profitable-honestly-not-necessarily)
8. [Fair use: not an OCR tool, and where it may be used](#8-fair-use-not-an-ocr-tool-and-where-it-may-be-used)
9. [Privacy and security](#9-privacy-and-security)
10. [Using it: keyboard and screens](#10-using-it-keyboard-and-screens)
11. [Project structure and documentation](#11-project-structure-and-documentation)
12. [Limitations](#12-limitations)
13. [Credits and licence](#13-credits-and-licence)

**To install and run it, go to [Setup.md](Setup.md).**

---

## 1. Why I built this

Spin & Go is a 3-player, hyper-turbo tournament. Stacks are short, blinds rise every few minutes, and most decisions come down to *shove, call or fold*. That makes it unusual among poker formats: a large part of correct play can be **calculated**. There are push/fold equilibria (Nash ranges), exact all-in equities and prize-equity models (ICM).

I wanted to answer three questions with data rather than opinion:

1. **How far is my play from the mathematically sound play?** Not in general, but decision by decision.
2. **Does real-time decision support actually improve results**, or does it only feel helpful?
3. **Can opponent-specific reads**, the thing human pros are good at, add anything on top of the maths?

So I built a tool that is part trainer and part experiment:
* The **engine** answers question 1.
* The **assisted vs control** design answers question 2.
* The **AI coach** is a separate experimental condition that tests question 3.

Everything runs locally and is entered by hand. I can use it in a private test game with friends who agreed to take part, and study the logs afterwards.

---

## 2. What it does

* **Recommends one play per decision:** fold, check, call, raise to X, or all-in. You get a big coloured action box, a one-line reason, and the full numbers (equity, pot odds, EV of each option in big blinds or % of prize pool).
* **Models the opponents.** It starts from Nash push/fold ranges and adjusts them to how each opponent actually plays (shoving more or less than Nash, calling wider or tighter).
* **Handles the hard parts exactly:** side pots, uncalled bets, min-raise rules, heads-up blind rules, button rotation, rising blind levels, busted players.
* **Logs everything:** each hand, each decision, what the engine said, what the coach said, what you did, and the result.
* **Compares conditions:**
  * **Assisted:** engine advice shown.
  * **Assisted + AI coach:** engine and coach shown.
  * **Control:** advice hidden from the player but still computed and logged. This shows what the player does *without* help.
* **Shows results** with proper statistics: Wilson 95% confidence intervals against the 33.3% random baseline, BB/hand per condition, and "followed vs deviated" outcomes.
* **Exports** JSON (the full data set) and CSV (hands and matches) for Excel, Python or R.

![Preflop decision: RAISE 3x with TT at 19 BB, with the Nash line, shove-vs-fold EV and the coach agreeing](docs/screenshots/02-preflop-raise.png)
*A preflop decision with pocket tens at 19 BB effective.*
* **The engine:** the Nash reference line says *SB push @19 BB: top 41%, TT is IN*. Shoving would be worth +2.22 BB over folding, but a small raise is chosen to get called by worse hands.
* **The coach:** it agrees, citing Opponent A's 43% re-raise rate.

---

## 3. How it works

```mermaid
flowchart LR
    U([You type cards & actions]) --> T[Table engine<br/>rules, pots, turns]
    T --> S[Game state]
    S --> E[Maths engine<br/>Nash ranges · Monte Carlo · ICM]
    E --> B[Action box<br/>+ numbers]
    S --> L[(Hand log<br/>browser storage)]
    L --> TR[Tracker<br/>push/call habits] --> E
    L --> BP[Behaviour profiler<br/>all habits + shown cards]
    BP --> C[AI coach<br/>optional]
    E --> C
    C -- HTTPS, only on your turn,<br/>names anonymised --> API[(Claude API)]
    API --> CP[Coach panel<br/>second opinion]
    B --> R[Results<br/>statistics]
    CP --> R
```

### 3.1 The maths engine (always on, offline, about 5–30 ms per decision)

| Situation | Method |
|---|---|
| **Short stacks (default ≤ 13 BB)** | The engine lists every way the hand can go (everyone folds; one calls; both call), simulates each showdown with **Monte Carlo** (1,500 runs per branch by default), splits **side pots exactly**, and scores each final stack. It recommends shoving or calling only if that beats folding. |
| **Chip EV mode** (low multipliers, winner-take-all) | Value = your chips. In a winner-take-all game your chance of winning equals your share of the chips, so this is exact. |
| **ICM mode** (high multipliers, 2nd and 3rd paid) | Value = your share of the prize pool (**Malmuth-Harville ICM**). Busting costs more than doubling up gains, so the engine adds a risk premium. |
| **Opponent ranges** | They start from **Nash push/fold equilibria** for 1–25 BB, precomputed with fictitious play (`tools/build-data.js`). They're then scaled per player by what they actually do: shove frequency and call-a-shove frequency vs Nash, plus VPIP/PFR. |
| **Deeper stacks** | Raise-or-fold opening ranges, shove-vs-fold EV, and a realized-equity estimate for calling or limping. |
| **After the flop** | Opponent ranges are narrowed street by street from their actions (a bet keeps the strongest ~60% of their range, a raise ~35%, a call drops the weakest ~30%; draws count as medium strength). Equity against those ranges is compared with pot odds, stack-to-pot ratio, a realization margin and the ICM risk premium. |

Every formula and threshold is documented in [play.md](play.md).

![Turn decision: PUSH ALL-IN with trips at SPR 0.6, 69% equity against the opponent's betting range](docs/screenshots/04-turn-all-in.png)
*A postflop decision.*
* **The spot:** facing a raise on the turn with trips, at a stack-to-pot ratio of 0.6.
* **The engine:** it narrows the opponent's range from their actions and finds 69% equity, where 23% is needed. It recommends going all-in rather than calling.
* **Bottom left:** the *Hand logged* bar of the previous hand, marked *Deviated*, with the decision trail underneath.

### 3.2 Two layers of opponent modelling

| | **Tracker** (`js/tracker.js`) | **Behaviour profiler** (`js/behavior.js`) |
|---|---|---|
| Feeds | the maths engine | the AI coach |
| Measures | Preflop push/fold habits vs Nash | Everything: limp / raise / shove when first in, fold / call / re-raise against a raise, c-bet, fold to a bet, aggression, bet sizing, showdown rates, last 8 hands, and **cards shown at showdown** |
| Effect | Changes the ranges in the maths (0.5–2× Nash) | Evidence the coach can cite ("Opponent A folded to 7 of 9 raises") |

The two stay independent, so the Results tab can compare "engine only" with "engine + coach".

---

## 4. The AI coach

The engine is strong on maths but blind to people. The coach (**Claude Opus 5.5** by default, through Anthropic's official SDK) gets the engine's analysis **plus** each opponent's profile, and answers one question: *given these specific opponents, should you play differently?*

![The AI coach disagreeing with the engine: CHECK instead of BET 55, with its evidence and reads](docs/screenshots/03-coach-differs.png)
*The coach disagreeing.*
* **The engine:** it suggests a thin ⅓-pot bet with top pair on a three-club board.
* **The coach:** it suggests checking instead. Its evidence is that Opponent A raises 36% of the bets they face (11 bets), so a small bet mostly gets called by better hands or check-raised.
* **How the panel shows it:** the play is flagged *⚠ differs from the engine* with *low confidence*, because the sample is small.
* **Who decides:** you. `Enter` plays the engine, `Shift+Enter` plays the coach.

* **What it's told:**
  * Keep the engine's play unless the opponent data gives a concrete reason to deviate.
  * Name the stat and its sample size when deviating.
  * Treat small samples as weak evidence.
  * Weigh **shown cards at showdown** above frequency stats.
* **What comes back:** strict JSON (action, size, agrees with the engine or not, confidence, summary, explanation, one read per opponent). The app then forces the answer onto a **legal** action.
* **Speed for live play:**
  * Obvious spots are not asked at all. Simple spots get low thinking effort, and hard spots (close EV, facing a postflop bet, any river decision) get medium.
  * Fast mode is on by default.
  * Acting before the answer cancels the question.
* **Cost:** usually around 1–3 cents per question on Opus 5.5. The panel shows a running estimate for the session.
* **Privacy:** player names are replaced by *Hero / Opponent A / Opponent B*. Only numbers, cards and fixed labels are sent.
* **Experimental hygiene:** the coach is its own condition (*assisted + AI coach*). It's never called in control sessions, and no session mixes conditions.

Full details (which identity calls the API, what leaves the computer, every safety measure): [HOW-IT-WORKS.md](HOW-IT-WORKS.md).

---

## 5. Testing: how I check it and how I measure players

### 5.1 Is the software right?

| Test | What it checks | How |
|---|---|---|
| **Engine tests** (22 checks) | Hand evaluator and equities (AA vs KK ≈ 82%, 72o vs random ≈ 35%); side-pot settlement; ICM symmetry and busted players; known push/fold spots (BTN 10 BB ATs shoves, 72o folds; BB QQ calls a shove, 94o folds); postflop basics (top pair calls a c-bet, air folds, a set bets); tracker counting | `node tools/test-engine.js` → `all passed`. Average decision time: about 6 ms for a shove, about 3 ms for an ICM call |
| **Reference charts** | Heads-up Nash tables match published charts (10 BB: SB shoves ~60%, BB calls ~37%) | `tools/build-data.js` |
| **End-to-end browser tests** | Full hands entered by keyboard in headless Chrome:<br>• the coach request's model, effort, structured output and anonymisation;<br>• fast mode falling back to standard speed after a rate limit;<br>• cancelling a question when you act first;<br>• the coach being silent in control sessions;<br>• the API key never appearing in saved data or exports;<br>• shown-card parsing and settling the pot by the cards;<br>• the cost meter;<br>• the End-session wrap-up | Automated, with a simulated API (no real calls, no cost) |
| **Secret audit** | No API keys, tokens, emails or personal paths in the repository | Pattern search before every push |

### 5.2 Is the player better with it? (the experiment)

**Design:**
* **Conditions:** the same players play sessions in three conditions: *control* (advice hidden, still logged), *assisted* (engine), and *assisted + AI coach*.
* **Order:** alternate or counterbalance it, so learning over time isn't mistaken for the effect of the advice.

**Metrics:**
| Metric | Why |
|---|---|
| **Match win rate vs 33.3%**, with a Wilson 95% interval | The headline number. It's only called "significant" when the interval excludes 1/3 |
| **BB/hand** (chips won per hand, in big blinds) | Uses every hand instead of one bit per match, so it gives a signal much sooner |
| **Followed vs deviated** | For each hand: did the player do what the advice said, and how did those hands turn out? |
| **Coach vs engine** | On disagreements, BB/hand when following the coach vs following the engine |
| **Agreement rate in control sessions** | How close the player's *unaided* decisions are to the engine. It's the cleanest skill measure |

**Sample size (the honest part).** Match results are extremely noisy. To detect an improvement from a 33% to a 45% match win rate (α = 0.05, 80% power), you need roughly **130 matches per condition**. A few evenings will give a direction, not proof. That's why BB/hand and agreement rate matter.

### 5.3 My results

<!-- Fill in after the real sessions. Keep the numbers raw and the intervals visible. -->

| Condition | Sessions | Matches | Win % (95% CI) | BB/hand | Followed the advice |
|---|---|---|---|---|---|
| Control | – | – | – | – | – |
| Assisted (engine) | – | – | – | – | – |
| Assisted + AI coach | – | – | – | – | – |

![Results tab: match win rate with confidence interval, followed vs deviated, conditions compared, chip-stack chart, hand log and matches](docs/screenshots/05-results.png)
*The Results tab, shown here with early trial data rather than experiment results. It shows:*
* the match win rate against the 33.3% baseline, with its 95% confidence interval;
* hands where the advice was followed vs deviated;
* the three conditions side by side;
* the AI coach's agreement rate and cost;
* chip stacks hand by hand;
* the full hand log and match list.

---

## 6. From beginner to pro level: how to train with it

No tool makes anyone a professional. What Spin Advisor can do is make the gap **visible and measurable**, which is how deliberate practice works.

1. **Baseline (control sessions).** Play with the advice hidden. Your agreement rate with the engine and your BB/hand are your starting point.
2. **Learn the fundamentals (assisted sessions).** Read *why* for every decision: equity needed vs equity held, the Nash line, ICM pressure. Short-stack Spin & Go is dominated by push/fold, and those ranges can be learned.
3. **Study your leaks.** Export the hands and filter the ones where you *deviated*. Are they always the same type of decision: calling shoves too wide, limping too often, folding the small blind?
4. **Add reads (coach sessions).** See when exploiting a specific opponent beats the equilibrium play, and how much evidence that needs.
5. **Wean off.** Go back to control sessions. Real progress means your **unaided** agreement rate and BB/hand go up. The goal is to need the tool less.

A useful target: in control sessions, agree with the engine on the clear push/fold spots almost every time. The remaining disagreements should be *intentional* exploits you can justify.

---

## 7. Is it profitable? Honestly: not necessarily

This project is about **learning and measurement**, not a promise of profit. Reasons to be careful:

* **The house takes a cut.** Commercial Spin & Go formats take a fee (rake) from every buy-in. Winning a third of your matches is then a *loss*. With a 7% fee, a winner-take-all player needs 1 ÷ (3 × 0.93) ≈ **35.8%** of matches just to break even.
* **Extreme variance.** The prize multiplier is random. Most of the prize money sits in rare high multipliers, so results over hundreds of matches are dominated by luck.
* **The maths is a baseline, not a weapon.** Nash push/fold play is *hard to exploit*, but it isn't the *most profitable* play against any specific opponent. Against strong regulars the edge is small. Against weak players, reads matter more than tables.
* **Postflop is heuristic.** The engine isn't a solver, so in deep-stacked postflop spots it's a reasonable guide, not the truth.
* **Small samples lie.** A great week with friends proves very little (see section 5.2). Treat early results as hypotheses.
* **Friends aren't the online population.** What works against 3 known players may not transfer.
* **The coach costs money**: a few cents per question, which matters at micro stakes.
* **Assistance is only allowed in private settings.** On real-money sites, using it during play is prohibited (see section 8). The only "profit" path is studying away from the table, and improving.

**Bottom line:** used well, it can make you a sounder, more self-aware player. It can't beat rake and variance for you.

---

## 8. Fair use: not an OCR tool, and where it may be used

**What it doesn't do:**
* It doesn't read your screen. No OCR, no screenshots, no image recognition.
* It doesn't connect to, inject into, or read data from any poker client or website.
* It doesn't automate anything. It never clicks, bets or acts for you.
* Every card and every action is **typed by a person**. The only network traffic is the optional AI coach calling Anthropic's API.

This design keeps it out of the category of bots and screen-scraping tools. **But being manual-entry doesn't by itself make real-time use allowed.** Most real-money poker sites forbid any *real-time assistance* while you play, including tools you feed by hand. They typically allow study tools between sessions.

| Use | OK? |
|---|---|
| Private games and test sites where **every player knows and agrees** (this project's setup) | ✅ |
| Studying and reviewing hands **after** a session, drills, training | ✅ |
| Research on decision support with consenting participants | ✅ |
| Running it **during real-money play** on a commercial poker site | ❌ Not allowed by most sites' terms. Don't. |

Always check the terms of the platform you play on. The responsibility is the user's.

---

## 9. Privacy and security

* **Local by default.** All data stays in your browser's storage until you export it. There's no server, no login and no analytics.
* **The API key**, if you use the coach:
  * it's kept **only in the current tab** by default and is forgotten when the tab closes;
  * it's never written to exports or logs;
  * *Forget key* and *End session* remove it at once.
* **Anonymised requests.** The coach receives *Hero / Opponent A / Opponent B*, never real names.
* **Recommended routine** ([Setup.md](Setup.md#5-ai-coach-setup)):
  * a dedicated Console workspace with a spend limit;
  * a fresh key with a 3-hour or 1-day expiry for each session;
  * **End session** afterwards, then delete the key in the Console.
* **Repository hygiene.** The repository contains no secrets. `.gitignore` excludes exported data files, which contain real player names.

---

## 10. Using it: keyboard and screens

Built for a **second monitor**: three columns at ≥ 1450 px, two at ≥ 1000 px, one below. **A− / A+** sets the text size, ⛶ goes full screen, and `?` opens the help card. A yellow guide bar always says what to do next.

<!-- SCREENSHOT: docs/screenshots/08-winner-shown-cards.png — the "Who won the pot?" box with shown cards typed in and "Cards say: … Settle by the cards" -->

| Keys | Does |
|---|---|
| `N` | Deal / next hand. If the pot isn't settled yet, asks who won |
| `A K Q J T 9 … 2`, then `S H D C` | Enter a card (`A` `H` = A♥): hero, then flop, turn, river. Or click the card grid |
| `F` / `C` / `P` | Fold / check, call or limp / all-in, for the **seat to act** (outlined in yellow) |
| `R`, `Shift+2…4` | Raise presets (preflop 2–4× BB; postflop ⅓, ½, ⅔ pot) |
| `Enter` / `Space` | **Follow the engine's** recommendation |
| `Shift+Enter` / `I` | **Follow the coach** / ask the coach now |
| `Z` / `Backspace` | Undo the last action / remove the last card |
| `1` `2` `3` / `S` / `Esc` | Pot winner by seat / split / cancel |
| `Enter` in the winner box | Settle by the shown cards (side pots exact) |
| `?` · `-` `=` | Help · text size |

A typical preflop hand takes a few seconds: `N`, `A` `H` `K` `D`, `F`, `Enter`, `C`.

---

## 11. Project structure and documentation

```
index.html              the app (open it in a browser)
css/app.css             layout for 1, 2 or 3 columns
js/app.js               controller: input, hand lifecycle, rendering, results, sessions
js/table.js             poker rules: blinds, turns, legal bets, side pots
js/cards.js             cards, 7-card evaluator, 169 hand classes, ranges
js/equity.js            Monte Carlo, side-pot settlement, ICM
js/model.js             positions and range construction
js/advisor.js           the decision engine (recommend)
js/data.js              precomputed equity matrix and Nash tables (generated)
js/tracker.js           opponent push/call factors vs Nash
js/behavior.js          opponent behaviour profiles for the coach
js/coach.js             AI coach: prompt, schema, API call, cost estimate
js/store.js             storage, export/import, CSV
js/chart.js             stack chart in Results
js/vendor/              official Anthropic SDK (bundled, MIT licence)
tools/build-data.js     regenerates js/data.js
tools/test-engine.js    engine test suite
```

| Document | Read it for |
|---|---|
| **[Setup.md](Setup.md)** | Installing, configuring, the AI coach key, running a real test session, troubleshooting |
| **[HOW-IT-WORKS.md](HOW-IT-WORKS.md)** | The big picture: data flow, the coach's identity and safety, speed design, billing |
| **[play.md](play.md)** | Every formula, threshold and function of the engine, and how to read the screen |

---

## 12. Limitations

* The 3-handed Nash tables assume equal stacks and chip EV, and approximate 3-way all-in equity from pairwise results. Live decisions use the simulated EV against modelled ranges, not the tables alone.
* Postflop play is rule-based (range narrowing plus equity thresholds), not a game-theory solver.
* Opponent adjustments need a few dozen hands to mean much.
* The coach can be wrong. It's a second opinion, and its confidence is the model's own judgment.
* Manual entry depends on the operator: a mistyped action gives a wrong recommendation. **Undo** (`Z`) exists for that reason.
* Browser storage holds a few thousand hands comfortably. Export after each session.

---

## 13. Credits and licence

* Built with plain JavaScript, HTML and CSS: no framework, no build step.
* The AI coach uses the official **Anthropic TypeScript SDK**, bundled in `js/vendor/` under its MIT licence (`js/vendor/anthropic-sdk.LICENSE`).
* Poker theory: Nash push/fold equilibria (fictitious play), the Malmuth-Harville ICM model, Monte Carlo equity, Wilson score intervals.

**Licence:** [MIT](LICENSE). You may use, copy, modify and share the code, as long as the licence notice stays with it. The software comes with no warranty. The MIT licence covers the code only: it doesn't change the fair-use rules in [section 8](#8-fair-use-not-an-ocr-tool-and-where-it-may-be-used).

*Educational and research project. Not affiliated with any poker site or with Anthropic.*
