# Setup

How to get Spin Advisor running, from zero to a real test session. For what the app does and why, see [README.md](README.md).

## ⚡ The 2-minute start (no technical knowledge needed)

1. On **[github.com/Xav519/spin-advisor](https://github.com/Xav519/spin-advisor)**, click the green **Code** button, then **Download ZIP**.
2. **Unzip** the folder anywhere on your computer.
3. **Double-click `index.html`.** The app opens in your web browser. Nothing to install, no account.
4. A **help card** appears. Read it, close it, then press **`N`** to deal your first practice hand.

That's all you need for the maths advice. The rest of this page covers fine-tuning, the optional AI coach, and running proper test sessions.

| Step | Time | Needed for |
|---|---|---|
| [1. Requirements](#1-requirements) | 1 min | everything |
| [2. Get the code](#2-get-the-code) | 2 min | everything |
| [3. Open the app](#3-open-the-app) | 1 min | everything |
| [4. First configuration](#4-first-configuration) | 5 min | everything |
| [5. AI coach setup](#5-ai-coach-setup) | 15 min, once | only the coach |
| [6. Running a real test session](#6-running-a-real-test-session) | — | the experiment |
| [7. After the session](#7-after-the-session) | 3 min | the experiment |
| [8. Developer tasks](#8-developer-tasks) | — | changing the code, running the benchmarks |
| [9. Troubleshooting](#9-troubleshooting) | — | when something's wrong |

---

## 1. Requirements

*In short: just a web browser.* Everything else is optional.

* **A modern browser:** Chrome, Edge, Firefox or Safari, recent versions.
* **A second monitor** (recommended). The layout uses three columns from 1450 px wide.
* **Nothing else** to run the app: no server, no install, no account.
* *Optional:* **Node.js 18+**, only to run the tests, the benchmarks, or regenerate the data tables.
* *Optional:* **Python 3**, only to serve the app on `http://localhost` (see 3).
* *Optional:* an **Anthropic Claude Console account**, only for the AI coach (see 5).

---

## 2. Get the code

*Same as the 2-minute start. If you use git, this is the command-line version:*

```bash
git clone https://github.com/Xav519/spin-advisor.git
cd spin-advisor
```

Or download the ZIP from [github.com/Xav519/spin-advisor](https://github.com/Xav519/spin-advisor) (*Code → Download ZIP*) and extract it.

---

## 3. Open the app

**Option A: double-click `index.html`.** That's it. Everything works straight from your disk.

**Option B: serve it locally.** This is recommended if you use the AI coach (see the note below). It needs Python installed. Open a terminal in the folder and run:

```bash
python -m http.server 8000
# then open http://localhost:8000
```

> **Why option B for the coach?** When pages are opened straight from disk (`file://`), some browsers share one storage area between all local HTML files. Serving from `localhost` gives the app its own storage, so no other local page can read it.

On first launch a **help card** opens. It's a one-page guide to the keys (`?` reopens it).

![The help card: six steps and every keyboard shortcut](docs/screenshots/06-help-card.png)

---

## 4. First configuration

*In short: tell the app who's playing, and match the game's chips and blinds.* Open the **Setup** tab.

![Setup tab: experiment session, table defaults, advisor model and AI coach settings](docs/screenshots/07-setup.png)
*The Setup tab:*
* **top row:** experiment session (subject, condition, start or end a session), table defaults, and the advisor model (ICM and push/fold settings);
* **bottom row:** the AI coach card (key, storage, model, thinking, speed), opponent tracking, and your data.

### 4.1 Experiment session
| Field | What to set |
|---|---|
| **Test subject** | Who is playing as hero in this session, e.g. `Player A` |
| **Condition** | The type of session:<br>• **Assisted:** the maths advice is shown.<br>• **Assisted + AI coach:** the maths and the coach are shown.<br>• **Control:** the advice is hidden from the player, but still recorded so it can be compared later. |
| **Notes** | Anything useful: date, site, multiplier, mood… |

Each session is one condition. *Start new session* begins a fresh one. Switching the coach on or off in a session that already has hands starts a new session automatically, so conditions never mix.

### 4.2 Table defaults
| Setting | Default | Notes |
|---|---|---|
| Seat names | `Hero, Villain 1, Villain 2` | Seat 1 is always the hero. Use the opponents' screen names if you like: names stay local and are anonymised for the coach |
| Start stack | 500 | Chips each player starts with |
| Blind levels | `10/20, 15/30, 20/40, …` | Comma-separated `SB/BB` |
| Hands / level | 6 | The blinds go up after this many hands. You can also pin a level by hand |
| ICM from multiplier · ICM payouts % | ×10 · 80 / 10 / 10 | With the header switch on **Auto**, chip EV is used below this multiplier and ICM from it upward. You can also force *Chip EV* or *ICM* in the header |
| Push/fold below | 13 BB | Below this, the engine uses full all-in simulation |
| Simulations | 1,500 | Monte Carlo runs per branch. More is slightly more precise and slightly slower |

### 4.3 Try a hand
Go to the **Live** tab:
1. Press `N` to deal. The button and blinds are placed for you.
2. Type your cards: `A` then `H` gives A♥, then `K` `D` gives K♦.
3. Enter each player's action as it happens, for the seat outlined in yellow: `F` fold, `C` call or check, `R` raise, `P` all-in.
4. When it's your turn, read the action box. `Enter` plays the engine's advice.
5. At the end, `N` settles the pot (pick the winner with `1` `2` `3`) and deals the next hand.

The guide bar across the top always says what to do next.

---

## 5. AI coach setup

Skip this section if you only want the maths engine.

**Three words to know first:**

| Word | What it is |
|---|---|
| **Claude Console** (platform.claude.com) | Anthropic's website for developers. It's where you pay for and manage AI usage. It's separate from the claude.ai chat app |
| **API key** | A long secret code, like a password, that lets the app ask Claude questions on your account. **Anyone who has it can spend your credits**, so treat it like a password |
| **Workspace** | A folder inside your Console account. Giving the project its own workspace lets you cap its spending |

### 5.1 Billing: what to know first
* Coach calls go to the **Claude API** and are billed to a **Claude Console** organisation (platform.claude.com). That's separate from a claude.ai chat subscription.
* **Max, Ultra and Team** plans include monthly API credits you can claim. On claude.ai, open *Settings → Billing → API credits* and link your Console organisation. Free, Pro and Enterprise plans include none.
* Otherwise, buy credits on the Console *Billing* page. The minimum purchase is $5.
* **Typical cost:** a few cents per question on Claude Opus 5.5, and well under a cent on Claude Haiku 5.5. Measured and estimated prices for each model are in the [README, section 7.3](README.md#73-which-ai-model-for-the-coach-quality-waiting-time-and-cost). The coach panel shows a running estimate.

### 5.2 One-time Console setup (recommended)
1. **Create a workspace** for the project, e.g. "Spin Advisor" (*Settings → Workspaces → Create workspace*).
2. **Set a monthly spend limit** on it (*Spending → Spend limits → Workspace limits*). Even a leaked key can't spend more than that.
3. *(Optional)* Turn on an email alert at a spending amount you choose.

### 5.3 Before each session: a fresh key
1. Open **platform.claude.com/keys/api-keys** and click **Create key**:
   * **Linked account:** yourself (a personal key);
   * **Scope:** the Spin Advisor workspace;
   * **Expiration:** **3 hours** or **1 day**. It then dies on its own, even if you forget it.
2. Copy the key (it's shown once).
3. In the app, open **Setup → AI coach**:
   * paste the key and click **Save**;
   * leave **Remember key** on *Only in this tab* (the safest option);
   * click **Test**. It should say *key works · Claude Opus 5.5*. The test call is free.
4. Set the session's **Condition** to *Assisted + AI coach*, or click **AI coach** in the header.

### 5.4 Coach settings
| Setting | Recommended | Why |
|---|---|---|
| Model | **Claude Opus 5.5** | The app's default: Anthropic's most capable model of the three, with fast mode. Only Haiku 5.5 has been benchmarked here so far ([README, section 7.2](README.md#72-simulation-benchmarks-does-the-advice-help-and-does-the-coach-add-anything)). Sonnet 5.5 is half Opus's price; Haiku 5.5 is the cheapest (use it for dry runs) |
| Thinking | **Auto** | Low effort on simple spots, medium on hard ones (close, facing a bet, river) |
| Speed (fast mode) | **On** | Up to 2.5× faster answers at 2× the price. It falls back to standard speed if rate limited |
| Obvious spots (don't ask) | **On** | Trash folds and huge edges aren't asked, which saves time and money |
| When to ask (automatically) | **On** | It asks on every hero decision. Untick it to ask only with `I` |

**Keep the same model for all coach sessions** in an experiment, so the results compare like with like.

---

## 6. Running a real test session

> **Lesson from my local tests (simulations): speed is everything.** Spin & Go gives each player only a few seconds per decision. Typing every card and every opponent action, reading the advice, and then acting in the game takes **longer than that**, and **one missed opponent action makes the advice wrong**. These tips should help in live sessions:
> * **Split the roles.** One person plays; a second person (the operator) types everything into Spin Advisor.
> * **Practise the keys** on a few dry-run hands first, until typing a hand is automatic.
> * **Choose a slower pace where you can**, e.g. a private test game with longer timers. Or use the tool to **replay and review hands afterwards**, where time doesn't matter.
> * **Treat the AI coach as optional in fast spots.** Its answer takes a few seconds to arrive. Act on the maths advice if time is short, and read the coach's opinion afterwards.

### 6.1 Before playing
- [ ] Every participant knows the tool is used and agrees. This is a private game or test site, never real-money play on a commercial site.
- [ ] Setup → **Test subject** and **Condition** set for this session (follow your counterbalanced order).
- [ ] Seat names, start stack and blind levels match the game.
- [ ] Multiplier entered in the header (×), and the payout model correct.
- [ ] Coach sessions only: a fresh key saved and **Test** passed.
- [ ] The app is on the second monitor, full screen (⛶), with a comfortable text size (A− / A+).

### 6.2 During play
* **Type everything as it happens**, for every player, including folds. The yellow outline shows whose action is next. **One missed action gives wrong advice for the rest of the hand.** If you fall behind, catch up before trusting the box.
* **Mistyped something?** `Z` undoes the last action, `Backspace` removes the last card, and clicking a card slot replaces that card.
* **Showdowns:** when someone shows cards, type them in the winner box (`AhKd`). With the full board, `Enter` settles the pot by the cards. This is the best data you can give the coach.
* **After each hand**, check the *Hand logged* bar. If "Followed / Deviated" or the winner is wrong, fix it with one tap.
* In **control** sessions the player shouldn't see the screen. The operator types, and the advice is hidden anyway.

![The Hand logged bar under the coach panel, with Followed AI / Deviated, the pot winner and the decision trail](docs/screenshots/04-turn-all-in.png)
*Bottom left, the **Hand logged** bar for the previous hand:*
* **Followed AI / Deviated** and the **pot winner** can be corrected with one tap.
* The line underneath lists every decision, e.g. `turn: AI BET 55 (⅓ POT) → hero check ✗`.

---

## 7. After the session

1. Click **End session** (header). In one step it:
   * downloads the full JSON export (to your Downloads folder);
   * removes the API key from the browser;
   * starts a fresh session;
   * shows a summary with the session's estimated coach cost.

   ![Session ended: export done, key removed, fresh session, coach cost, and the remaining Console steps](docs/screenshots/09-end-session.png)
2. **In the Claude Console:**
   * on **API keys**, **Delete** today's key (or let its expiry kill it, but deleting is cleanest);
   * on **Cost / Usage**, check the workspace shows only today's questions, roughly matching the app's estimate.
3. **Keep the export somewhere safe.** *Results → Import JSON* merges exports from several sessions or machines into one data set, matched by id.
4. For analysis, use **Results → Hands CSV / Matches CSV**. The CSV columns include the condition, every decision, followed/deviated, the cards shown, and the coach cost.

> **Don't commit exports to GitHub.** They contain real player names. `.gitignore` already excludes the default export file names (`spin-advisor-*.json`, `spin-hands-*.csv`, `spin-matches-*.csv`).

---

## 8. Developer tasks

*Only needed if you want to change the code or check the engine.* These commands need **Node.js**.

```bash
node tools/test-engine.js          # 22 engine checks → "all passed"
node tools/build-data.js 2000      # regenerate js/data.js (~30 s): equity matrix, rankings, Nash tables
```

* No build step: edit a file and reload the page.
* All scripts are classic `<script>` files sharing one `SA` namespace, so it works from `file://`.
* The Anthropic SDK is bundled once into `js/vendor/anthropic-sdk.js` and loaded only when the coach is used.

### 8.1 Running the benchmarks

All three scripts play simulated matches on your computer, with the app's own rules and engine. What they measure, and my results, are in the [README, section 7.2](README.md#72-simulation-benchmarks-does-the-advice-help-and-does-the-coach-add-anything). Run them from the project folder.

**1. Engine benchmark: free, no internet, no key.**

```bash
node tools/benchmark.js                  # 10,000 matches per opponent mix (about 9 minutes on 16 cores)
node tools/benchmark.js --matches 1500   # a quicker run
```

* It uses all but one CPU core and saves the results to `docs/benchmark-results.md`.
* The same seed always gives exactly the same results. Add `--seed 2` for a different set of deals.
* Other options: `--iters 1500` (simulations per decision), `--workers 8`, `--mixes nash,tight`.

**2. Advice benchmark: free, no internet, no key.** How much the advice helps three simulated weak players, following it 0%, 25%, 50%, 75% and 100% of the time.

```bash
node tools/advice-benchmark.js                  # 10,000 matches per case (about 25 minutes on 16 cores)
node tools/advice-benchmark.js --matches 1500   # a quicker run
```

* It saves the results to `docs/advice-benchmark-results.md`. Same seed, same results.
* Options: `--players folder,caller,beginner`, `--groups weak,nash`, `--iters`, `--workers`, `--seed`.

**3. Coach benchmark: calls the paid Claude API.**

Does the AI coach add something on top of the engine? Four simulated opponents (one bluffs far too much, one never bluffs, one folds too much after the flop, and a control with no added habit) play many hands so their habits show. Then, on the same river spots, it compares the engine alone, the engine plus the coach, and a "perfect" player who knows each bot's rules but not its cards (the most anyone could gain). The coach is never told which bot it faces. The number of spots is fixed in advance: 80 per opponent, 320 questions.

First, the free checks, with no API and no key:

```bash
node tools/coach-benchmark.js --check      # what the coach receives, and whether each habit shows in it
node tools/coach-benchmark.js --offline    # engine vs perfect player on the real spots
node tools/coach-benchmark.js --estimate   # estimated cost for Haiku, Sonnet and Opus
```

To ask the coach, set your API key **for this PowerShell window only**, then run the script:

```powershell
$env:ANTHROPIC_API_KEY = "sk-ant-..."     # paste your own key; it disappears when the window closes
node tools/coach-benchmark.js --model haiku   # or sonnet, or opus
```

* **It asks before spending anything.** It finds the spots first (about two minutes), prints the estimated cost, and sends nothing until you type `yes`. My Haiku run cost about $0.47. For Sonnet and Opus, expect roughly $8 to $9 and $17 to $19 (estimated).
* `--effort low|medium|high` changes how hard the coach thinks (default medium).
* **The key is read only from `ANTHROPIC_API_KEY`.** The script never prints, logs or saves it. If the variable is missing, it stops with a message saying how to set it.
* Results are saved to `docs/coach-benchmark-results.md`, which contains no key.
* When you're done, remove the key from the window with `Remove-Item Env:ANTHROPIC_API_KEY`, or just close it. Use a fresh key you can revoke afterwards, as in section 5.3.

**Before pushing to GitHub:**
```bash
git status                                    # no exports, no .env files listed
grep -rnE "sk-ant-[A-Za-z0-9_-]{10,}" . --exclude-dir=.git    # must print nothing
```

---

## 9. Troubleshooting

*Something not working? Find the message or symptom below.*

| Symptom | Cause and fix |
|---|---|
| **"The API key was rejected (401)"** | The key is wrong, deleted or **expired** (expected with short expiries). Create a new key and save it |
| **"No access to the model (403)"** | The key's workspace or role can't use that model. Check the key's scope and your workspace role |
| **"Rate limited (429)"** | Too many requests per minute for your tier. Wait a moment and press `I`. Fast-mode limits fall back to standard speed automatically |
| **"Your credit balance is too low"** | The Console organisation has no credits. Buy some, or claim plan credits (5.1) |
| **"No answer within 45 s"** | Slow network or API load. Play on and press `I` to retry |
| **Coach panel not visible** | The session isn't *Assisted + AI coach* (click **AI coach** in the header), or it's a control session |
| **Coach says "obvious spot — not asked"** | Expected: *Skip obvious spots* is on. Press `I` to ask anyway |
| **The key disappeared** | *Only in this tab* forgets it when the tab closes. That's by design. Paste it again, or choose *In this browser* |
| **Data gone after clearing the browser** | Everything lives in browser storage. Export after every session and re-import if needed |
| **Wrong recommendation** | Usually a mistyped or **missed** action or card. Check the *This hand, step by step* log against the real table, then use `Z` to undo and re-enter |
| **Can't keep up with the game** | Expected at Spin & Go speed (see section 6). Split the roles (player and operator), practise, or use the tool for review after playing |
| **Layout too small or too big** | A− / A+ (or `-` / `=`). The setting is saved |
