# Spin Advisor

### Can a poker player get better by playing next to a calculator and an AI coach? I built a lab to find out.

![Vanilla JS](https://img.shields.io/badge/vanilla%20JS-no%20build%20step-f7df1e)
![Runs locally](https://img.shields.io/badge/runs-100%25%20in%20the%20browser-2ea44f)
![Manual entry](https://img.shields.io/badge/input-manual%20entry%20only-blue)
![No screen reading](https://img.shields.io/badge/screen%20reading-none-lightgrey)
![MIT licence](https://img.shields.io/badge/licence-MIT-green)

![Spin Advisor during a hand: the recommended play, the reasons behind it, the AI coach's opinion, the table and the card grid](docs/screenshots/01-live-overview.png)
*Spin Advisor during a hand. The guide bar across the top always tells you what to do next. Each column has its job:*
* **Left:** the recommended play and why, then the AI coach's opinion.
* **Middle:** the table.
* **Right:** where you type the cards and actions.

---

## The short version

**Spin Advisor is a poker practice lab.** It's a web page you open next to a game. As the hand happens, you type in the cards and what each player does. In return, it gives you:

1. **The best play by the maths**, calculated in a few thousandths of a second, with a plain explanation of *why*.
2. **A second opinion from an AI coach** (Claude), which studies *how your opponents actually play* and tells you if you should adapt.
3. **A scoreboard of your decisions.** Every choice is recorded, so you can see whether following the advice really made you win more, or just felt better.

It runs entirely in your browser. There's nothing to install, no account to create, and no data sent anywhere, except to the AI coach when you choose to switch it on.

> **Main finding so far.** I haven't tested it with real people yet, so I ran local tests (simulations) instead. In those simulations:
> * **The maths advice helps weak players a lot.** Simulated weak players who followed it every time won 7 to 13 percentage points more matches against simple computer players (about 11 to 13 against weak bots, 7 to 12 against solid Nash bots).
> * **Against solid opponents it only breaks even after fees.** Following it every time won 36.0% of matches, and a 7% site fee needs 35.8% just to break even.
> * **The AI coach adds a small extra edge,** tested with Claude Haiku only. On last-card decisions against bots with a habit, it won +0.18 big blinds per decision more than the maths alone (95% range +0.02 to +0.33). That's about 13% of the most that could be gained. Against a bot with no habit, it added almost nothing.
> * **Typing every hand by hand is too slow for real Spin & Go games,** and one missed action makes the advice wrong.
>
> So Spin Advisor is a **study and research tool**, not something to play live with. The numbers are in [section 7](#7-what-testing-has-shown-so-far), and the lessons in [section 8](#8-what-i-learned).

---

## Contents

1. [The idea](#1-the-idea)
2. [Poker words in 2 minutes](#2-poker-words-in-2-minutes)
3. [The key ideas, explained simply](#3-the-key-ideas-explained-simply)
4. [What you see on screen](#4-what-you-see-on-screen)
5. [How it decides: the maths, explained simply](#5-how-it-decides-the-maths-explained-simply)
6. [The AI coach: a second pair of eyes on your opponents](#6-the-ai-coach-a-second-pair-of-eyes-on-your-opponents)
7. [What testing has shown so far](#7-what-testing-has-shown-so-far)
8. [What I learned](#8-what-i-learned)
9. [Why it doesn't read the screen, on purpose](#9-why-it-doesnt-read-the-screen-on-purpose)
10. [What if someone used it to cheat? Detection, real cases, and why it's not worth it](#10-what-if-someone-used-it-to-cheat-detection-real-cases-and-why-its-not-worth-it)
11. [Ups and downs of a program like this in online poker](#11-ups-and-downs-of-a-program-like-this-in-online-poker)
12. [Will it make you money? Honestly: not necessarily](#12-will-it-make-you-money-honestly-not-necessarily)
13. [Where it's OK to use](#13-where-its-ok-to-use)
14. [How to train with it: from beginner towards pro](#14-how-to-train-with-it-from-beginner-towards-pro)
15. [Privacy and security](#15-privacy-and-security)
16. [Quick keyboard guide](#16-quick-keyboard-guide)
17. [Under the hood: for developers](#17-under-the-hood-for-developers)
18. [Limitations, credits and licence](#18-limitations-credits-and-licence)

👉 **To install and run it, see [Setup.md](Setup.md).** It takes 2 minutes without the AI coach.

---

## 1. The idea

**Spin & Go** is poker on fast-forward:
* **Three players** each pay the same buy-in.
* **A random prize** is drawn before the game starts: usually 2× the buy-ins, sometimes far more.
* **The blinds rise every few minutes.** These are compulsory bets that force the action.
* **The last player standing wins.**

A game often lasts only a few minutes.

Because the chip stacks get short so quickly, most decisions come down to one question: **go all-in, call, or fold?** That's what makes this format special. Much of the correct play can actually be **calculated**, like a chess endgame. Mathematicians have worked out the "unbeatable" all-in strategies, and a computer can simulate thousands of possible outcomes in an instant.

So I wanted to answer three questions **with data instead of gut feeling**:

| Question | How the project answers it |
|---|---|
| **1. How far is my play from the mathematically correct play?** | The **maths engine** grades every decision |
| **2. Does getting advice while playing actually improve results?** | Sessions **with** advice are compared with sessions where the advice is **hidden** |
| **3. Can an AI that "reads" opponents add something the maths can't?** | Sessions with the **AI coach** are compared with sessions using the maths alone |

It's a bit like a **flight simulator with a black box**: you play, it advises, and it records everything so you can study the results afterwards.

So far I've answered these questions with simulations only. Live tests, in private games with players who know about the tool and agree to take part, are still planned. What is proven, not proven and not tested for each question is in [section 8.1](#81-proven-not-proven-not-tested).

---

## 2. Poker words in 2 minutes

You'll meet these words throughout the documentation and on the screen.

| Word | Plain meaning |
|---|---|
| **Blinds / big blind (BB)** | Compulsory bets that rise over time. The bigger one is the **big blind (BB)**, which is also used to measure stacks ([section 3.2](#32-is-it-worth-it-measuring-a-decision)) |
| **Stack** | The chips a player has |
| **Fold · Check · Call · Raise · All-in** | Give up the hand · pass without betting · match the bet · bet more · bet every chip you have (also called a **shove** or **push**) |
| **Preflop · Flop · Turn · River** | The stages of a hand: before any shared card, then 3 shared cards, a 4th, and a 5th |
| **Showdown** | The end of a hand, when the remaining players reveal their cards |
| **Rake** | The fee the poker site takes from each game |

The ideas behind the advice (ranges, equity, pot odds, EV, Nash, ICM and more) are explained with examples in **[section 3](#3-the-key-ideas-explained-simply)**.

---

## 3. The key ideas, explained simply

You don't need to know poker to follow this. Each idea gets one plain sentence, an everyday example, then a short poker example. The exact rules the app applies are in [HOW-IT-WORKS.md](HOW-IT-WORKS.md#2-the-key-ideas-how-the-app-uses-them).

### 3.1 Guessing the cards you can't see

**Range.** All the hands a player could be holding, judging by what they've done so far.
* *Everyday example:* a friend says their lunch was "spicy and vegetarian". You can't know the exact dish, but you can narrow the menu down to two or three.
* *In poker:* three players each have 10 BB, and the first to act goes all-in. You can't see their cards, but players who do that usually hold one of roughly the best third of all hands. That group is their range.

**Equity.** Your chance of winning if everything were decided right now.
* *Everyday example:* you win a dice game on a 5 or a 6. That's 2 chances in 6, so your equity is about 33%.
* *In poker:* two aces against two kings, all-in preflop: the aces win about **82%** of the time.

**Monte Carlo simulation.** Finding a chance by trying it many times at random and counting, instead of working it out on paper.
* *Everyday example:* to learn how often two dice add up to 7, roll them 1,000 times and count. You'll get close to the true answer (1 in 6) without any maths.
* *In poker:* before the river, the app doesn't know the cards still to come. So it deals them out at random about **1,500 times**, each time giving the opponent a hand they could believably hold, and counts how often you win.

### 3.2 Is it worth it? Measuring a decision

**Pot odds.** The smallest chance of winning that makes a bet worth paying for.
* *Everyday example:* a friend says: "Put in \$5. If you win, you take all \$20 on the table." You need to win at least 1 time in 4 (25%) for that to be worth it over many tries.
* *In poker:* the pot (the chips in the middle) is 100, and an opponent bets 50. To call, you pay 50 to play for a pot of 200. You need to win at least 50 ÷ 200 = **25%** of the time. Win more often than that and calling pays off; less often, and you should fold.

**EV (expected value).** What a choice gives you on average, if you could repeat it many times.
* *Everyday example:* you win \$2 when a coin lands heads and lose \$1 when it lands tails. On average, each flip earns you **+\$0.50**, even though you lose half the flips.
* *In poker:* a play that wins 30 chips 40% of the time and loses 10 chips 60% of the time is worth 0.4 × 30 − 0.6 × 10 = **+6 chips** on average. It still loses 6 times out of 10. EV is about the long run, not this one hand.

**The big blind as a ruler.** Counting chips in big blinds, because the big blind keeps growing and a plain chip count can mislead.
* *Everyday example:* \$20 buys a nice lunch in a small café, but only a sandwich at an airport. What counts is what the money buys where you are.
* *In poker:* with blinds of 10 and 20, a stack of 400 chips is **20 BB**: plenty to play with. Once the blinds reach 50 and 100, the same 400 chips are only **4 BB**, and you're almost forced to go all-in or fold. That's why the app gives its results in BB.

### 3.3 The "unbeatable" baseline

**Nash equilibrium.** A way of playing so balanced that nobody can take advantage of it.
* *Everyday example:* in rock-paper-scissors, picking each one a third of the time at random can't be beaten on average, whatever your opponent does. It won't exploit a friend who always picks rock, but it can never be exploited either.
* *In poker:* with only two players left and 10 BB each, the balanced way to play is for the first player to act to go all-in with about the best **60%** of hands, and for the other to call with about the best **37%**. The app starts from this safe baseline, then adapts to how each real person plays.

**Fictitious play.** Finding that balanced way of playing by letting two computer players learn from each other.
* *Everyday example:* two children play rock-paper-scissors all afternoon. Each keeps adjusting to the other's habits ("she picks rock a lot, so I'll pick paper more"). In the end, neither can gain by changing any more.
* *In poker:* two computer players went all-in, called and folded against each other over and over, each adjusting to the other, until their play stopped changing. This was done once, in advance, and the results are stored in the app, so nothing heavy runs while you play.

### 3.4 Chips or prize money?

**Chip EV vs ICM.** Two ways of counting what your chips are worth: as chips (Chip EV), or as your share of the prize money (ICM, short for Independent Chip Model).
* *Everyday example:* in a race where only the winner gets a medal, you take every risk to win. If 2nd and 3rd also get medals, crashing out means losing a medal you nearly had, so you take fewer risks.
* *In poker:* when only the winner is paid, more chips simply means more money, so counting chips is exact. When 2nd and 3rd are also paid, it isn't. Say three players have 500 chips each, and the prizes are 50%, 30% and 20% of the prize money. Each player is worth about **33.3%** for now. You go all-in against one opponent:
  * if you win, you're worth **43.3%** (+10.0);
  * if you lose, you finish 3rd with **20%** (−13.3).
* *The risk premium:* because losing costs more than winning gains, you need to win about **57%** of the time to make that call, not 50%. Those extra 7 points are the **risk premium** (an extra safety margin). When 2nd and 3rd pay the same prize, it almost disappears.

### 3.5 How deep the game is

**Effective stack.** The most you can actually win or lose in one hand.
* *Everyday example:* you have \$50 and your friend has \$30. Whatever you bet between you, the most either of you can win or lose is \$30.
* *In poker:* you have 500 chips, and your opponents have 300 and 200. You can never lose more than **300** in this hand, so that's your effective stack. With blinds of 10 and 20, that's 15 BB.

**SPR (stack-to-pot ratio).** How much you have left to bet, compared with what's already in the middle.
* *Everyday example:* risking your last \$150 for a chance at \$300 is a very different decision from risking \$150 for a chance at \$20.
* *In poker:* you have 150 chips left, and the pot is 300. Your SPR is 150 ÷ 300 = **0.5**. With so much already in the middle compared with what you have left, folding a decent hand usually throws away too much.

**Realised equity.** The part of your chance of winning that you actually get to use, because you may have to give up before the end.
* *Everyday example:* you hold a raffle ticket with a 40% chance of winning. But before the draw, the organiser asks everyone for another \$50. If you can't or won't pay, you lose your ticket. So in practice your chance is lower than 40%.
* *In poker:* on the flop, your hand would win 40% of the time if you saw every card for free. But if an opponent makes a big bet on the turn, you may have to fold. So when you only call, you win less often than your 40% suggests, and the app takes that into account.

### 3.6 Fair splits and luck

**Side pots.** When someone can't match a bet in full, they can only win as much as they were able to put in.
* *Everyday example:* three friends eat together. One only had enough money for the main course, so all three share the main course, but only the two who paid for dessert share the dessert.
* *In poker:* you go all-in for 200, and two opponents with 500 each keep betting until they're all-in too. The **main pot** (the part everyone paid into) is 200 × 3 = 600, and all three of you can win it. The **side pot** (the extra) is 300 × 2 = 600, and only the two opponents can win it.

**Variance.** Luck: in the short run, results can be far from what you'd get on average.
* *Everyday example:* flip a normal coin 10 times and get 7 heads. That doesn't mean the coin is unfair; 10 flips just isn't enough to tell.
* *In poker:* with three players, someone picked at random wins about 1 game in 3 (33.3%). Winning 10 games out of 25 (40%) looks better, but with so few games your real win rate could be anywhere from about **23% to 59%**. To reliably spot an improvement from 33% to 45%, you need roughly **270 games** played each way (with the advice and without). Checking one win rate against a fixed 33.3% takes fewer, about 130, because only one side is uncertain.

### How it all fits together

The app guesses which hands each opponent could be holding, from what they've done. It then deals out the rest of the hand thousands of times to see how often you would win. It turns that into what each choice is worth on average, in chips or in prize money, and recommends the best one. Over many games, the Results tab shows whether following that advice really helped, or whether it was just luck.

---

## 4. What you see on screen

The app is designed for a **second monitor**, with big, readable text and everything one key away.

![A preflop decision: raise with pocket tens, the reasons behind it, and the coach agreeing](docs/screenshots/02-preflop-raise.png)
*A decision before the flop: you hold two tens, worth 19 big blinds.*
* **Big green box:** the recommended play, **RAISE 3x (60)**, with a one-line reason.
* **"Why this play":** the numbers behind it.
  * **Your hand's strength:** tens are among the top 2% of starting hands.
  * **The "unbeatable" strategy:** it would go all-in here.
  * **The value:** going all-in would win about 2.2 big blinds more than folding, on average.
* **Purple box:** the AI coach agrees, and explains that Opponent A rarely folds to raises, so a smaller raise keeps them in the pot with worse hands.
* **Bottom left:** a summary of the previous hand, showing whether you followed the advice and what happened.

**Reading the big box is easy. The colour tells you the play:**

| Colour | Play |
|---|---|
| 🔴 Red | All-in, or call an all-in |
| 🟢 Green | Raise or bet the amount shown |
| 🔵 Blue | Call or limp |
| ⚪ Grey | Check, or fold |

---

## 5. How it decides: the maths, explained simply

When it's your turn, the engine works through four steps:

```mermaid
flowchart LR
    A["🃏 You type<br/>cards & actions"] --> B["📐 It rebuilds<br/>the exact table:<br/>stacks, pot, whose turn"]
    B --> C["🔍 It guesses each<br/>opponent's possible<br/>hands (their 'range')"]
    C --> D["🎲 It plays the hand out<br/>thousands of times<br/>for each option"]
    D --> E["✅ It recommends<br/>the option that earns<br/>the most on average"]
```

1. **It rebuilds the table exactly.** Who has how many chips, the size of the pot, who still has to act. The tricky rules are handled for you, like "side pots", which apply when a short stack is all-in.
2. **It estimates what each opponent might hold.** It starts from the mathematically "unbeatable" (Nash) strategies. Then it adjusts to each player's real habits. Someone who goes all-in twice as often as the theory gets a wider range of hands.
3. **It simulates.** For each option (fold, call, go all-in…), it deals out the rest of the hand **thousands of times** and counts the chips each player ends up with.
4. **It converts chips into what actually matters, then picks the best option:**
   * **Chips**, when only the winner gets paid;
   * **Prize money**, when 2nd and 3rd also get paid (that's ICM).

All of this takes **about 5 to 30 thousandths of a second**, on your own computer, with no internet.

![A turn decision: go all-in with trips, 69% chance to win against the opponent's likely hands](docs/screenshots/04-turn-all-in.png)
*Later in a hand: you have three fours and the opponent has just raised.*
* **What the engine works out:** judging by how the opponent has played, you win about **69%** of the time, while only **23%** is needed to make calling worth it.
* **The recommendation:** red, **PUSH ALL-IN**.

<details>
<summary><b>🔬 For the technically curious: the exact methods</b></summary>

| Situation | Method |
|---|---|
| **Short stacks** (≤ 13 BB by default) | Lists every way the hand can go (everyone folds, one calls, both call), runs a **Monte Carlo** simulation for each branch (1,500 runs by default), splits **side pots exactly**, and scores each final stack. It shoves or calls only if that beats folding |
| **Chip EV** (winner-take-all) | Value = your chips. Exact for winner-take-all, because your chance of winning equals your share of all the chips |
| **ICM** (2nd and 3rd paid) | **Malmuth-Harville ICM** prize equity, plus a risk premium |
| **Opponent ranges** | **Nash push/fold equilibria** for 1–25 BB, precomputed by fictitious play (`tools/build-data.js`), scaled per player (0.5–2×) by their observed shove/call frequency vs Nash and by their VPIP/PFR |
| **Deeper stacks** | Standard opening ranges, shove-vs-fold EV, and a realized-equity estimate for calls and limps |
| **After the flop** | Ranges narrowed street by street (a bet keeps their strongest ~60%, a raise ~35%, a call drops their weakest ~30%). Equity is compared with pot odds, stack-to-pot ratio and a realization margin |

Every formula and threshold, explained in plain words, is in **[HOW-IT-WORKS.md](HOW-IT-WORKS.md#4-the-maths-engine-step-by-step)**.
</details>

---

## 6. The AI coach: a second pair of eyes on your opponents

The maths engine is precise, but it doesn't know *people*. It can't tell that one opponent bluffs on every last card, or that another never folds once they've put chips in.

That's the coach's job. It's **Claude** (Anthropic's AI model, Opus 5.5 by default). On each of your decisions, it receives:
* the hand so far (your cards, the shared cards, the stacks and every action);
* the engine's recommendation and its numbers;
* **a profile of each opponent**, built from every hand recorded so far:
  * how often they play a hand;
  * how often they raise, and how often they give up when someone bets;
  * how big they usually bet;
  * **the cards they showed** at the end of past hands, which reveal what their bets really meant.

Then it answers like a coach standing behind you: *"Keep the maths play"*, or *"Here, against this player, do this instead, and here's the evidence."*

![The AI coach disagreeing with the engine: it says check instead of bet, and gives its evidence](docs/screenshots/03-coach-differs.png)
*The coach disagreeing with the maths.*
* **The engine says:** make a small bet with your pair.
* **The coach says:** check instead. Opponent A raises 36% of the time when bet into, so a small bet will mostly get called by better hands, or raised.
* **Its confidence:** it flags its answer as *low confidence*, because it has only seen 11 such situations.
* **Your choice:** **Enter** plays the maths, **Shift+Enter** plays the coach.

**The rules it's given:**
* Stick with the maths unless the opponent data gives a **concrete reason** to change.
* **Show the evidence:** name the statistic and how many hands it's based on.
* Treat a few hands as **weak evidence**.
* Trust **cards seen at showdown** more than percentages.

**Does it help?** In the simulation benchmark, the coach (tested with Claude Haiku only) added a small gain, only just above zero, on last-card decisions against bots with a habit ([section 7.2](#72-simulation-benchmarks-does-the-advice-help-and-does-the-coach-add-anything)).

**Cost:** a few cents per question on Opus (estimated, [section 7.3](#73-which-ai-model-for-the-coach-quality-waiting-time-and-cost)). The app shows a running total.

**Privacy:** the coach never sees real names. Players become *"Hero"*, *"Opponent A"* and *"Opponent B"*.

<details>
<summary><b>🔬 For the technically curious: how the coach is wired</b></summary>

* Called through Anthropic's **official SDK**, from the browser, with your own API key.
* Returns **structured JSON**: action, size, agrees with the engine or not, confidence, summary, explanation, and one read per opponent. The app then forces the answer onto a **legal** action.
* **Adaptive thinking effort.** Obvious spots aren't asked at all, simple spots get *low* effort, and hard spots (close calls, facing a bet after the flop, the river) get *medium*.
* **Fast mode** is on by default, with an automatic fallback to standard speed if it's rate-limited.
* If you act before the answer arrives, the question is **cancelled**.
* The coach is its own **experimental condition**, never mixed with other sessions, and it's never called in control sessions.
* Full details (where each question goes, which account is billed, every safety measure): **[HOW-IT-WORKS.md, section 6](HOW-IT-WORKS.md#6-the-ai-coach-where-the-question-goes-and-what-comes-back)**.
</details>

---

## 7. What testing has shown so far

### 7.1 How it was tested

* **So far: local tests (simulations).** I haven't tested it with real people yet, so I ran local tests instead: simulated hands typed into Spin Advisor, not real games. They check that the rules, the maths, the coach and the records all work, and show how long it takes to enter a hand.
* **Simulation benchmarks: how much do the advice and the coach help?** Three scripts play thousands of simulated matches against simple computer players ("bots"): simulated weak players with and without the advice, the engine on its own, and the engine with and without the AI coach. Results are in section 7.2.
* **Planned: live tests with friends who agree to take part.** The next step is private games on a test site, with players who know about the tool and agree to take part. These haven't been played yet.
* **Three kinds of session,** planned for the live tests:

| Session type | What the player sees | What it measures |
|---|---|---|
| **Control** | No advice (it's still calculated and recorded, just hidden) | How I play on my own: the baseline |
| **Assisted** | The maths engine's advice | What the maths alone adds |
| **Assisted + AI coach** | The maths engine *and* the coach | What reading the opponents adds |

**The scoreboard tracks:**
* **Win rate:** how often you win a match, against the 33.3% you'd get by pure chance with three players.
* **Chips won per hand:** a much faster signal than match wins, because every hand counts.
* **Followed vs ignored:** for each hand, did I follow the advice, and how did it turn out?
* **Coach vs maths:** when they disagreed, which one was right more often?

![Results tab: win rate with its uncertainty, advice followed vs ignored, the three session types compared, a chart of chips over time, and the hand log](docs/screenshots/05-results.png)
*The Results tab, filled with simulated hands, not real results. Its parts:*
* **Top:** the win rate, with a bar showing how uncertain it still is.
* **Middle:** hands where the advice was followed vs ignored, and the three session types side by side.
* **Below:** each player's chips hand by hand, and the full hand log.

### 7.2 Simulation benchmarks: does the advice help, and does the coach add anything?

Three questions, three scripts, all run on my computer against simulated players. Every result below is **simulated, not a result against real people**.

#### Does the advice help a weak player?

For three simulated weak players, following the advice every time raised their win rate by 7 to 13 points across both opponent groups (about 11 to 13 against weak bots) and turned losing or break-even play into winning play, but against sound opponents it only reaches the 35.8% needed to cover a 7% fee, not clearly above it.

> ⚠️ **Simulated players, not real people.** Three weak players with simple, fixed rules (written down before the first run) play exactly the same matches, with the same cards and opponents, without the program and then following its advice every time. 10,002 simulated matches per case, run on 2026-12-21 with `tools/advice-benchmark.js`.

| Simulated player | Opponents | Win rate without → with | Gain (95% range) | BB per hand without → with |
|---|---|---|---|---|
| Folds too much | Weak bots | 29.0% → **41.8%** | +12.8 pts (+11.6 to +13.9) | -0.05 → **+0.20** |
| Calls too much | Weak bots | 31.2% → **41.8%** | +10.6 pts (+9.5 to +11.7) | -0.09 → **+0.20** |
| Beginner | Weak bots | 30.0% → **41.8%** | +11.8 pts (+10.7 to +12.9) | +0.01 → **+0.20** |
| Folds too much | Nash bots | 24.5% → **36.0%** | +11.5 pts (+10.4 to +12.5) | -0.10 → **+0.11** |
| Calls too much | Nash bots | 28.8% → **36.0%** | +7.2 pts (+6.2 to +8.2) | -0.20 → **+0.11** |
| Beginner | Nash bots | 26.8% → **36.0%** | +9.2 pts (+8.2 to +10.2) | -0.05 → **+0.11** |

* **"pts" means percentage points:** going from 29% to 42% is about +13 pts. The 95% range on each gain is narrow because the same cards are compared with and without the program, so most of the luck cancels out.
* **Against weak bots,** all three players go from below the 35.8% fee break-even to clearly above it. **Against Nash bots,** they all land at 36.0% (95% range 35.1% to 37.0%): right at break-even, not clearly above it.
* **Following it only part of the time helps less:** the gains grow step by step at 25%, 50% and 75% of the advice followed. The player who calls too much gains the fewest win-rate points from partial use (+1.8 pts at 25% against weak bots, against about +5.5 for the others), probably because each bad all-in call they still make can end their match.
* **With the program, every player gets the same result,** because at 100% they all simply do what the engine says.
* **The players are simple and the help is idealised:** it assumes every hand is typed in correctly and in time, which section 7.5 shows is the real problem. Full tables, every level and the exact rules: [docs/advice-benchmark-results.md](docs/advice-benchmark-results.md).

#### The engine on its own against different bots

> ⚠️ **These are simulated results, not results against real people.** The opponents are simple bots with fixed habits. They show the engine plays soundly and punishes obvious mistakes, not that it gives an edge against real players.

**How it works.** `tools/benchmark.js` plays complete 3-player Spin & Go matches on this computer, using the app's own rules and engine. One seat, the hero, always follows the engine's advice, exactly like pressing Enter. The two other seats are bots:

* **Nash:** plays the all-in charts the app stores (the "fair" strategy that can't be easily beaten).
* **Tight:** the same, but plays only half as many hands (folds too much).
* **Loose:** calls all-ins with far too many hands (calls too much).
* **Random:** picks any legal action at random.

To cut out luck, every set of cards is played three times with the seats rotated, so the hero gets each player's cards once ("duplicate deals"). The game uses the app's defaults: 500 chips each, blinds from 10/20 rising every 6 hands, winner takes all.

**Results: 10,002 simulated matches per opponent mix** (run on 2026-12-20, full details in [docs/benchmark-results.md](docs/benchmark-results.md)):

| Opponents | Hero win rate | 95% range | BB won per hand | 95% range |
|---|---|---|---|---|
| Two Nash bots | **36.0%** | 35.1% to 37.0% | **+0.11** | +0.09 to +0.14 |
| Two tight bots | **49.0%** | 48.0% to 49.9% | **+0.24** | +0.23 to +0.25 |
| Two loose bots | **39.9%** | 38.9% to 40.8% | **+0.29** | +0.25 to +0.33 |
| Two random bots | **47.8%** | 46.8% to 48.8% | **+0.55** | +0.51 to +0.59 |
| One tight, one loose | **41.8%** | 40.8% to 42.8% | **+0.20** | +0.17 to +0.22 |

**What it shows:**
* ✅ **The engine beats every bot mix.** In every row the whole 95% range is above the 33.3% you'd get by chance, and above zero BB per hand.
* ✅ **It punishes mistakes.** Against bots that fold too much it wins about half of all matches, because it keeps stealing the blinds.
* ⚠️ **Against sound play the edge is small.** Against two Nash bots it wins 36.0%. With a 7% site fee you need 35.8% just to break even (section 12), so that edge would barely cover the fee, and the 95% range dips below it. Part of this edge probably comes from the Nash bots' simple play after the flop, which the all-in charts don't cover.
* ⚠️ **Calling stations are slower to beat.** Against loose bots the hero wins more BB per hand than against tight bots (+0.29 vs +0.24) but a lower share of matches: when a bot calls an all-in, luck decides more often, even with the better hand.

#### Does the AI coach add something the engine misses?

**Yes, a little, in this simulation.** On last-card (river) decisions against bots with one habit each, the engine plus the coach (Claude Haiku 5.5) won **+0.18 BB per decision** more than the engine alone (95% range +0.02 to +0.33). Against a bot with no added habit, it added almost nothing (+0.02). The coach was never told which bot it faced.

> ⚠️ **Simulated opponents, not real people.** Four bots with fixed rules: one bluffs far too much, one never bluffs, one folds too much after the flop, and a control with no added habit. Each bot first plays 4,000 warm-up hands, so its habit shows up in the statistics the coach receives. Then 80 river decisions per bot are scored, a number chosen before the run. Each choice is scored by its average over every hand the bot could hold, so the luck of the cards doesn't count. I committed the whole test design before the paid run, so it couldn't be tuned after seeing the results. Run on 2026-12-21 with `tools/coach-benchmark.js`.

| Opponent bot | Coach gain over the engine, BB per decision (95% range) | Most any adviser could gain | Share of that captured | Decisions where the coach changed the engine's play |
|---|---|---|---|---|
| Bluffs far too much | +0.22 (-0.20 to +0.63) | +1.72 | 13% | 28: 17 better, 8 worse |
| Never bluffs | +0.07 (-0.03 to +0.18) | +1.50 | 5% | 18: 11 better, 5 worse |
| Folds too much after the flop | +0.24 (+0.08 to +0.39) | +0.87 | 27% | 29: 25 better, 4 worse |
| **The three habit bots together** | **+0.18 (+0.02 to +0.33)** | **+1.36** | **13%** | **75: 53 better, 17 worse** |
| No added habit (control) | +0.02 (-0.01 to +0.04) | +1.31 | 1% | 3: 2 better, 0 worse |

* **"Most any adviser could gain"** is what a "perfect" player would gain over the engine: one who knows each bot's exact rules, but not its cards. No real adviser knows that much, so it's a ceiling.
* **Habit bots vs the control.** Against the three habit bots, the coach changed the engine's play on 75 of 240 decisions: 53 times for the better, 17 for the worse. Against the control, it changed only 3 of 80 and gained almost nothing. The difference, habit bots minus control, is **+0.16 BB per decision (95% range about 0.00 to +0.32)**. This suggests the coach reads habits, but it isn't proven: the range reaches zero. I worked out this difference after the run, from the rounded figures in the results file, so its ends are approximate. It wasn't one of the measures fixed before the run.
* **The main result is the three habit bots together,** as decided before the run. Its 95% range (+0.02 to +0.33) is above zero, but only just. The share captured is 13% (95% range 2% to 23%).
* **Bot by bot,** the gain is clearest against the bot that folds too much (+0.24), the only single bot whose range is above zero. Against the over-bluffer, the average is similar (+0.22) but very uncertain. Against the bot that never bluffs, it's small (+0.07).
* **Most of the possible gain is still missed.** Even against the control, a perfect player would gain +1.31 BB per decision over the engine. That's the engine's own blind spot after the flop ([section 8.3](#83-the-engines-blind-spots-after-the-flop)), and reading habits doesn't fix it.
* **Cost:** about $0.47 for all 320 questions. Full results: [docs/coach-benchmark-results.md](docs/coach-benchmark-results.md). How to run it yourself: [Setup, section 8.1](Setup.md#81-running-the-benchmarks).

**Limits of this result:**
* **Far more history than a real game gives.** The coach saw 4,000 warm-up hands per opponent. That's about 200 simulated matches' worth, since a simulated match lasts about 13 to 29 hands. In a real Spin & Go, you rarely have that much evidence on one opponent.
* **Only 80 decisions per bot.** That's enough to see the overall gain, but a small gain against a single bot could be missed: against the bot that never bluffs, the range runs from -0.03 to +0.18.
* **Haiku only.** The app uses Claude Opus 5.5 by default. Sonnet and Opus weren't tested, so this doesn't show whether they would do better or worse.
* **Simple bots, river only.** Each bot has one fixed habit, and only river decisions were tested. Real players are more varied, and they change over time.

An earlier, weaker version of this test (one bot, scored with the real cards) was inconclusive: +0.09 BB per decision, 95% range -0.07 to +0.25. [Section 8.6](#86-the-first-coach-test-was-too-weak) explains what was wrong with it and what changed.

**What none of these benchmarks show:** how the engine or the coach does against real people, who adapt and don't follow fixed rules. That still needs the live tests.

### 7.3 Which AI model for the coach? Quality, waiting time and cost

The app can use three Claude models. **Only Haiku was tested** in the benchmark above, so nothing here claims that Sonnet or Opus gives better advice in this app. Each value is marked **measured**, **observed**, **estimated** or **not tested**.

| | Claude Haiku 5.5 | Claude Sonnet 5.5 | Claude Opus 5.5 (app default) |
|---|---|---|---|
| **List price per million tokens** (in / out) | $0.10 / $0.50 | $2 / $10 | $4 / $20 ($8 / $40 in fast mode) |
| **Price per question** (medium effort) | about $0.0015: **measured** ($0.47 for 320 questions) | about $0.03: **estimated** | about $0.06, or $0.12 in fast mode: **estimated** |
| **Cost per match** (about 11 questions) | up to about $0.02: **estimated** | up to about $0.30: **estimated** | up to about $0.60, or $1.20 in fast mode: **estimated** |
| **Waiting time** | **not measured** (the fastest of the three, according to Anthropic) | **not tested** | about 9 seconds in fast mode with Thinking: Auto: **observed** when I tried the app myself, 13 answers only |
| **Advice quality here** | +0.18 BB per river decision against habit bots: **measured** (simulated) | **not tested** | **not tested** |
| **Best use in this project** | Benchmarks, testing the setup, cheap practice | A middle option, worth testing next | The app's default for coached sessions, but it should be benchmarked before anyone relies on it |

* **How the estimates are made.** The Sonnet and Opus prices assume they use as many tokens as Haiku did in the benchmark, at their own list prices (20 and 40 times Haiku's). Bigger models may think for more or fewer tokens.
* **"About 11 questions per match"** comes from 600 simulated matches, using the app's own rule for which spots it asks about. A match has about 17 decisions: about 6 obvious ones are skipped, about 8 get low effort and about 3 get medium effort. Low-effort questions use fewer tokens, so the real cost per match should be lower than shown.
* **Running the same 320-question benchmark** would cost about $9 on Sonnet and about $19 on Opus, scaled from Haiku's real cost. The script's own estimate (`node tools/coach-benchmark.js --estimate`) is a little lower: about $8 and $17. For Haiku it estimated $0.42, and the real cost was $0.47.

**The trade-offs for real-time use.** A Spin & Go gives each player only a few seconds per decision. In those seconds, the hand has to be typed, the advice read and the decision clicked. The engine answers in milliseconds; the coach has to receive the question, think and answer.
* **Quality:** Haiku gave a small, measured gain. Opus is Anthropic's most capable model of the three in general, but whether that means better poker reads here is not tested.
* **Waiting time:** a bigger model, or more thinking, usually means a longer wait. I didn't measure answer times in the benchmark. When I tried the app myself, Opus took about 9 seconds per answer (13 answers only), which is a long wait when you only have a few seconds to decide. An answer that arrives after you've had to act is worth nothing.
* **Cost:** per question, Opus costs about 40 times as much as Haiku. Up to about $0.60 per match is a lot next to a low buy-in.
* **My take:** no model fixes the real bottleneck, which is typing (section 7.5). When reviewing hands after playing, the clock doesn't matter, and cost is the only trade-off left. Before trusting Opus as the default, it should go through the same benchmark.

### 7.4 What worked

* ✅ **The maths is fast and checked:** about 5 to 30 thousandths of a second per decision, and its all-in charts match published reference charts.
* ✅ **The advice is easy to read:** a big coloured box with one line of explanation.
* ✅ **The coach backs up its reads with evidence**, such as how often a player raises and how many hands that's based on, and it says when it's unsure.
* ✅ **The coach mostly stays out of the way when there's nothing to exploit:** in the simulation, it changed the engine's play on only 3 of 80 decisions against the bot with no habit.
* ✅ **Everything is recorded**, so afterwards you can see exactly which kinds of decisions went wrong.

### 7.5 The real problem: time ⏱️

**In Spin & Go, time is the most important variable, and manual entry can't keep up.**

The format is hyper-turbo: each player has only a few seconds to act, and the blinds keep rising. In those few seconds, a manual tool asks you to:

1. type every card (yours, then the shared cards);
2. type **every opponent's action** as it happens;
3. read the advice;
4. then click your own decision in the poker game.

The local tests, typing simulated hands at the pace of a real game, made these problems clear:
* **Manual entry can't keep up.** Typing every card and every action, then reading the advice, takes longer than the few seconds each decision allows. At real speed, the player would fall behind the game and have to rush their own decisions.
* **One missed action makes the advice wrong.** If an action is skipped or mistyped, the tool's picture of the table is wrong, and so is all the advice that follows. *Garbage in, garbage out.*
* **The AI coach adds a wait.** Its answer has to arrive on top of the typing, and the decision clock keeps running meanwhile. When I tried the app myself, Opus took about 9 seconds per answer (13 answers only); I haven't measured it for Haiku or Sonnet (section 7.3).

### 7.6 My conclusion

> Spin Advisor works as a **lab and a study tool**. It's great for measuring decisions, reviewing hands, learning ranges and testing ideas at a slower pace. But **for real-time play at Spin & Go speed, typing everything by hand is the bottleneck.** In its current form, the project is mostly **theoretical and experimental**.

The simulation benchmarks (section 7.2) show that the engine's advice wins against simple bots, and that the coach adds a small gain against opponents with a clear habit. But no live sessions have been played yet, so there are no results against real people. The table below will be filled in once the live tests are done, and it will take many matches to prove anything (see the sample-size note below).

| Session type | Sessions | Matches | Win % (95% range) | Chips won per hand (BB) | Followed the advice |
|---|---|---|---|---|---|
| Control | – | – | – | – | – |
| Assisted | – | – | – | – | – |
| Assisted + AI coach | – | – | – | – | – |

<details>
<summary><b>📏 Why so many games are needed (sample size)</b></summary>

Match results are extremely noisy. Proving that a player went from winning 33% of matches in one session type to 45% in another takes roughly **270 matches per session type** (at the usual 95% confidence and 80% statistical power). The figure of about 130 is only for checking a single win rate against a fixed 33.3%, where just one side is uncertain. A few evenings show a *direction*, not a proof. That's why the app also tracks chips won per hand and how often you agree with the maths: they give a signal much sooner.
</details>

---

## 8. What I learned

### 8.1 Proven, not proven, not tested

Here, "proven" means proven **in simulation**, with a 95% range that rules out chance. Nothing has been tested on real people yet.

| Research question | Proven (in simulation) | Not proven | Not tested |
|---|---|---|---|
| **1. How far is my play from the correct play?** | The engine's all-in charts match published charts, its 22 tests pass, and following it beats every simple bot mix | That its play after the flop is close to correct. It isn't (section 8.3) | Grading a real player's sessions |
| **2. Does getting advice while playing improve results?** | Three simulated weak players won 7 to 13 points more matches by following it every time, across weak and Nash bots | That it beats a 7% fee against solid opponents (36.0% won, 35.8% needed) | Real people, at real speed, with typing mistakes |
| **3. Can an AI that "reads" opponents add something?** | With Haiku: +0.18 BB per river decision over the engine against habit bots, and almost nothing against the control | That the gain comes from reading habits (habit bots minus control: +0.16, 95% range about 0.00 to +0.32), a gain against each bot on its own (only the one that folds too much is clear), or a gain with only a few hands of history | Sonnet and Opus, decisions before the river, real opponents, the effect on win rate |

### 8.2 The advice helps weak players, but fees eat the edge against solid ones

* **For weak players, the gain is big.** Following the advice every time took three simulated weak players from losing to winning against weak bots: about +11 to +13 win-rate points (10.6 to 12.8), all ending at 41.8%. Against Nash bots the gain was +7 to +12 points (7.2 to 11.5).
* **Against solid opponents, it only pays the fee.** Against Nash bots, the same advice wins 36.0% of matches (95% range 35.1% to 37.0%). With a 7% fee, breaking even takes 35.8%. So following the engine's advice every time roughly pays the house and no more. The profit comes from other players' mistakes, not from the maths alone.
* **Following it some of the time helps less.** The gains grow step by step with how often the advice is followed.

### 8.3 The engine's blind spots after the flop

* **It reads everyone the same way after the flop.** The opponent tracker only adjusts the before-the-flop ranges. After the flop, a bet always keeps the strongest 60% of a player's hands and a raise the strongest 35%, whoever the player is. So players who bluff too much, never bluff or fold too much all look the same to it.
* **The coach benchmark measured the gap.** A perfect player who knows the bots' rules would gain +0.87 to +1.72 BB per river decision over the engine, and still +1.31 against the bot with no habit. Part of that is the habits, and part is the engine's simple rules.
* **It doesn't plan ahead.** It doesn't plan bluffs or lines over several streets, as a full poker solver would.

### 8.4 Manual entry is too slow

Typing every card and every action takes longer than the few seconds each decision allows, and one missed action makes the advice wrong. The coach's wait comes on top of that. This is the main reason Spin Advisor is a study tool and not a live tool (section 7.5). The obvious fix, reading the screen, is exactly what I chose not to build (section 9).

### 8.5 Testing found real bugs

* **Player names reached the coach.** The question replaced names with *Hero*, *Opponent A* and *Opponent B*, but the engine's explanation text, which is sent too, still contained the seat names. I found it while building the coach benchmark. The app now removes the names from that text as well.
* **A 222% showdown statistic.** The opponent profile divided every showdown, including all-ins before the flop, by the number of flops the player saw. So a player could "go to showdown" 222% of the time, and the coach was receiving that impossible number. It now counts only showdowns after the flop.
* **"Same seed, same results" wasn't true at first.** Part of the engine used unseeded randomness, and the benchmark results depended on how the work was split between CPU cores. Each simulated match now has its own seed, and I checked that different numbers of cores give identical results.

### 8.6 The first coach test was too weak

**The first coach test was inconclusive.** It had one bot that bluffed the river too often, and 300 decisions scored with the bot's real cards. The coach gained +0.09 BB per decision, but the 95% range ran from -0.07 to +0.25, so it could have been luck. Looking back, that test couldn't show much:
* **Card luck drowned the signal.** With the real cards, a good call can still lose, and that noise hid small effects.
* **No ceiling.** I didn't know the most that could be gained, so +0.09 couldn't be judged big or small.
* **No control.** With a single bot, a gain couldn't be traced to reading the habit.
* **The habit was almost invisible.** I later replayed that test offline to see exactly what the coach received. At the first scored decision, the bot had never been seen at showdown after betting after the flop, the showdown statistic read 233% (the bug in section 8.5), and 9 of its 10 most recent shown hands were all-ins before the flop. Even at the last decision, after more than 15,000 hands, only 11 of its 2,618 shown hands were weak hands it had bet or raised with after the flop, and the profile had no river statistics at all.

**So I rebuilt the test:**
* four bots (three habits and a control), and the coach isn't told which one it faces;
* a perfect player as the ceiling;
* scoring by the average over every hand the bot could hold, so card luck doesn't count;
* 4,000 warm-up hands, river statistics added to the profile, and the showdown statistic fixed;
* the number of decisions fixed in advance from a free trial run, and the whole design committed before the paid run, so I couldn't tune it after seeing the results.

**The second test gave a small positive result:** +0.18 BB per decision against the habit bots, with a 95% range of +0.02 to +0.33 (section 7.2).

---

## 9. Why it doesn't read the screen, on purpose

The obvious fix for the speed problem is to let the computer **read the poker table automatically**. Screen-reading software (OCR, "optical character recognition") could capture the cards and bets the moment they appear. With no typing, there'd be no delay and no missed moves.

**I deliberately did not include or publish anything like that.** Here's why:

* **It breaks the rules of poker sites.** Their terms of service and acceptable-use policies forbid software that reads the game and advises you in real time. Accounts get banned and winnings confiscated for it.
* **It would turn a learning tool into a cheating tool.** Automatic real-time advice gives an unfair edge over players who don't know it's being used. That would be fine in a private experiment where every player agrees, but not anywhere else.
* **Publishing it would invite misuse.** Once code is public, anyone can point it at real-money games. I don't want this project to be used that way.

So Spin Advisor stays **manual-entry only**:
* it doesn't read the screen;
* it doesn't connect to any poker software;
* it never clicks or bets for you.

The speed limit described in section 7.5 is the price of keeping it ethical, and I think that's the right trade-off.

---

## 10. What if someone used it to cheat? Detection, real cases, and why it's not worth it

### 10.1 What cheating with it would look like

Cheating would mean keeping Spin Advisor (or any tool like it) open while playing for **real money** on a poker site, and following its advice as each hand happens. This is called **real-time assistance (RTA)**.

It's cheating because the other players don't know. They think they're playing against a person, but they're really playing against a person plus a calculator. Major poker sites forbid it, whether the help comes from screen-reading software, a chart, or someone typing the hand in by hand.

### 10.2 How poker sites catch it

| Method | In plain words | Example |
|---|---|---|
| **Comparing play with near-perfect play** | Over thousands of hands, sites compare a player's decisions with what a **solver** (a program that works out near-perfect poker play) would do. People make human mistakes. Someone who almost never does stands out | GGPoker works with GTO Wizard, a popular poker study program, whose *Fair Play Check* shows whether a situation was looked up in the program while the hand was being played |
| **Timing and mouse movement** | How long each decision takes, and how the mouse moves. Someone looking things up is slow in hard spots, at a steady rhythm | PokerStars says it started by studying how players use their mouse, and now watches hundreds of decisions per player as they happen |
| **Scanning the computer** | The poker program checks what else is running on the computer, and flags known helper tools | A known helper program open next to the poker table |
| **Player reports and human review** | Opponents report suspicious players. Security staff then review the hands, and may ask for a video or phone call | In 2024, players who suspected a World Series of Poker (WSOP) online winner ran their own checks and reported him. His account was suspended while it was investigated. He denied cheating |
| **Streams and videos** | Many players film or broadcast their games. A helper tool on screen is evidence | In 2025, WPT Global banned a player after viewers saw strategy charts on his screen during a live broadcast |
| **Automatic alerts plus security teams** | Software flags unusual accounts as they play, then specialists investigate | PokerStars says it finds more than 95% of cases itself, before anyone reports them |

**Typing by hand wouldn't hide it.** A manual tool like Spin Advisor only avoids one of these checks: the computer scan, because nothing reads the screen. The others are exactly what it would set off:
* its advice is calculated, so following it makes your play look like a calculator's, which is what the statistics look for;
* typing every action takes seconds, at a regular rhythm, which is what the timing checks look for;
* a second screen full of advice is obvious on any video.

### 10.3 Real cases

| When | What happened | Source |
|---|---|---|
| Sept 2020 | **GGPoker** banned 40 accounts for real-time assistance and confiscated **$1,175,305** from 13 of them. Another 40 accounts were warned | [PokerNews](https://www.pokernews.com/news/2020/09/ggpoker-responds-cheating-scandal-38050.htm) |
| July 2022 | **PokerStars** announced that players banned online for cheating are also barred from its live events | [PokerNews](https://www.pokernews.com/news/2022/07/pokerstars-online-poker-cheaters-ban-41542.htm) |
| Oct 2023 | **PokerStars** described its zero-tolerance policy: permanent bans, account balances confiscated, and cheated players compensated | [PokerNews](https://www.pokernews.com/news/2023/10/pokerstars-battle-against-real-time-assistance-44628.htm) |
| Mar 2025 | **GGPoker**, working with **GTO Wizard**, banned 31 accounts. Asked whether they would also be kept out of the WSOP, GGPoker's integrity ambassador Fedor Holz replied: *"That's the plan, and that's what will happen."* GGPoker hadn't officially confirmed it at the time | [PokerNews](https://www.pokernews.com/news/2025/03/ggpoker-and-gto-wizard-team-up-to-keep-poker-fair-48110.htm), [PokerNews](https://www.pokernews.com/news/2025/03/fedor-holz-hints-at-wsop-bans-for-ggpoker-rule-breakers-48061.htm) |
| Apr 2025 | **partypoker** reported more than 2,500 accounts permanently banned and more than $2.3 million confiscated and given back to honest players. Online cheaters are also banned from its live events | [PokerNews](https://www.pokernews.com/news/2025/04/partypoker-blacklist-cheaters-banned-48309.htm) |
| May 2025 | **WPT Global** banned a player who broadcast his games, after viewers spotted strategy charts on his screen | [PokerNews](https://www.pokernews.com/news/2025/05/wpt-global-bans-poker-streamer-48544.htm) |
| June 2025 | **WPT Global** published its first cheating report: 50 banned accounts, and $166,885 seized between January and May 2025, all given back to the players affected | [Pokerfuse](https://pokerfuse.com/news/poker-room-news/222292-wpt-global-shares-first-ever-cheating-report/) |
| Sept 2026 | **ACR Poker:** a video showed a player using a real-time assistance tool at ACR's tables. It had been posted by the tool's own makers, to advertise it. ACR opened an investigation, and its CEO said: *"We catch you, we ban you for life."* | [Poker.org](https://www.poker.org/latest-news/blatant-cheating-chris-moneymaker-reacts-to-viral-video-as-acr-issues-statement-adAZn5L0Q7E5/) |

### 10.4 Why it's not worth it

* **Banned for good.** Sites close cheating accounts permanently.
* **The money is taken.** Balances are confiscated and given back to the players who were cheated.
* **Live events too.** PokerStars and partypoker bar online cheaters from their live tournaments, and GGPoker has said the same for the WSOP.
* **It becomes public.** Cases end up in the poker press, sometimes with the player's name, and videos spread fast.
* **The edge is small anyway.** The site's fee and luck already eat most of it: with a 7% fee, you need to win 35.8% of matches just to break even (section 12).
* **Detection keeps improving.** Every case teaches the security teams something, and makers of study tools, like GTO Wizard, now help the sites.

### 10.5 My take

> Using a tool like this at real tables is cheating, and I won't do it. The other players think they're facing one person, not a person plus a calculator and an AI. I built Spin Advisor to learn, to measure what AI really adds, and to show a risk that platforms should prepare for. Attackers and defenders both keep improving, and I want my work to help the defenders.

---

## 11. Ups and downs of a program like this in online poker

A program like Spin Advisor can make you a better player when you use it to learn. Used during real-money play, it's cheating. Here's the balance, as I see it:

| Ups | Downs |
|---|---|
| **Learning:** every play comes with its reason in numbers, so you learn ranges, pot odds and all-in spots by seeing them again and again | **Site rules:** real-money poker sites forbid real-time help, even when everything is typed by hand |
| **Review:** every decision is recorded, so you can replay hands afterwards, with no clock running | **Bans:** accounts closed for good, balances confiscated, and sometimes live events barred too |
| **Finding mistakes:** the hands where you ignored the advice show your leaks, such as calling too many all-ins or giving up too easily | **Unfair to other players:** they think they're playing against one person, not a person plus a calculator |
| **Measuring progress:** win rate and BB per hand, with honest uncertainty ranges, with and without the advice | **Fees:** with a 7% fee you need to win 35.8% of matches to break even. In the simulation, following the engine's advice every time against solid bots reached only 36.0% |
| **Reading opponents:** the coach shows which habits matter, and how much evidence a read really needs | **Luck:** it takes hundreds of matches to prove anything, so a good or bad week means little |
| **Safe practice:** simulations, drills, and private games where every player agrees | **Time pressure:** a few seconds per decision isn't enough to type the hand, read the advice and act |
| | **AI cost:** up to about $0.60 per match on Opus (estimated, section 7.3), which is a lot next to a low buy-in |

> ❌ **Using it during real-money play is cheating**, even if every action is typed by hand. How sites detect it, real cases and what happens to the players caught: [section 10](#10-what-if-someone-used-it-to-cheat-detection-real-cases-and-why-its-not-worth-it).

---

## 12. Will it make you money? Honestly: not necessarily

This project is about **learning and measurement, not a promise of profit.**

* **The house always takes its cut.** Poker sites keep a fee (the "rake") from every Spin & Go. With three players and no skill edge, you'd win 1 match in 3 and still **lose money** to the fee. With a 7% fee, you'd need to win about **35.8%** of matches just to break even. The calculation: 1 ÷ (3 × 0.93).
* **Luck dominates.** The prize multiplier is random, and the big prizes are rare. Hundreds of games can go well or badly by chance alone.
* **"Unbeatable" isn't "most profitable".** The Nash strategy can't be exploited, but it doesn't squeeze the most out of weak opponents. Against strong players, the edge it gives is small.
* **After the flop, it's a good guide, not the truth.** That part of the engine uses sensible rules, not a full poker "solver".
* **A great week proves little.** Small samples lie (see section 7).
* **Test games aren't real games.** What works on simulated hands, or later against a few people you know, may not work online.
* **Rules, bans, fees and AI cost** are covered in the [ups and downs](#11-ups-and-downs-of-a-program-like-this-in-online-poker). The honest way to profit from it is to **study with it and become a better player** (section 14).

**Bottom line:** used well, it can make you a sounder, more self-aware player. It can't beat the fees and the luck for you.

---

## 13. Where it's OK to use

| Situation | OK? |
|---|---|
| Private games or test sites where **every player knows and agrees** (the setup planned for this project's live tests) | ✅ Yes |
| Studying and reviewing hands **after** playing, practice drills | ✅ Yes |
| Research on decision support, with willing participants | ✅ Yes |
| Using it **while playing for real money** on a poker site | ❌ **No.** It's unfair to the other players, and real-time help is against almost every site's rules, even when typed by hand |

Always check the rules of the platform you play on. Responsibility lies with the user.

---

## 14. How to train with it: from beginner towards pro

No tool turns anyone into a professional. What Spin Advisor *can* do is make your mistakes **visible and measurable**. That's the core of deliberate practice.

1. **Find your starting point.** Play a few **control** sessions, with the advice hidden. How often do your decisions match the maths? How many chips do you win per hand? That's your baseline.
2. **Learn with the explanations on.** In **assisted** sessions, read the *why* behind each play: how strong your hand needs to be, and when going all-in is right. Short-stack poker is mostly about these spots, and they can be learned.
3. **Hunt your leaks.** Export your hands and look at the ones where you **ignored** the advice. Are they always the same kind of mistake? Calling all-ins too often, or giving up too easily?
4. **Learn to read people.** In **coach** sessions, notice when adapting to a specific opponent beats the textbook play, and how much evidence that takes.
5. **Need it less.** Go back to control sessions. Real progress means your **unaided** decisions match the maths more often, and your results improve. **The goal is to stop needing the tool.**

---

## 15. Privacy and security

* **Your data stays on your computer.** Everything is saved in your browser until you export it. There's no server, no login and no tracking.
* **The AI coach is optional.** When it's on, it receives only cards, numbers and the labels *Hero* / *Opponent A* / *Opponent B*, never real names.
* **Your API key** (the password for the AI service):
  * it's kept **only in the open tab** by default and forgotten when you close it;
  * it's never saved in exports;
  * one click (**End session**) removes it.
* **Recommended routine** ([Setup.md](Setup.md#5-ai-coach-setup)):
  * a separate workspace with a monthly spending cap;
  * a fresh key that expires after a few hours;
  * delete the key after each session.
* **The repository contains no secrets.** Exported data files could contain player names if someone types them in, so they're excluded from GitHub (`.gitignore`).

---

## 16. Quick keyboard guide

Everything works from the keyboard. A yellow outline always shows **whose turn it is**, and the keys act for that player.

| Press | To |
|---|---|
| `N` | Deal the next hand (or say who won the last one) |
| `A` `H` | Enter a card: rank, then suit (`A` `H` = Ace of hearts). Or click it in the grid |
| `F` · `C` · `P` | Fold · check or call · all-in |
| `R` | Raise (`Shift+2…4` for other sizes) |
| `Enter` | **Play what the maths recommends** |
| `Shift+Enter` | **Play what the AI coach recommends** |
| `Z` | Undo the last action |
| `1` `2` `3` | Choose who won the pot |
| `?` | Show the help card |

![The help card: six steps to play a hand, every shortcut, and how to read the colours](docs/screenshots/06-help-card.png)

---

## 17. Under the hood: for developers

**No framework, no build step, no server.** It's plain HTML, CSS and JavaScript, so you can open `index.html` and it runs, even straight from your disk.

```
index.html              the app
css/app.css             layout (1, 2 or 3 columns depending on screen width)
js/app.js               controller: input, hand lifecycle, rendering, results, sessions
js/table.js             poker rules: blinds, turns, legal bets, side pots
js/cards.js             cards, fast 7-card hand evaluator, 169 hand classes, ranges
js/equity.js            Monte Carlo simulation, side-pot settlement, ICM
js/model.js             positions and range building
js/advisor.js           the decision engine
js/data.js              precomputed equity matrix and Nash tables (generated)
js/tracker.js           opponent push/call habits vs Nash
js/behavior.js          opponent behaviour profiles (incl. shown cards) for the coach
js/coach.js             AI coach: prompt, answer format, API call, cost estimate
js/store.js             storage, export/import, CSV
js/chart.js             chip chart in Results
js/vendor/              official Anthropic SDK (bundled, MIT licence)
tools/build-data.js     regenerates js/data.js
tools/test-engine.js    engine test suite
tools/sim-core.js       shared simulation code: plays whole matches with the app's rules and engine
tools/benchmark.js      engine benchmark: the engine against simple bots
tools/advice-benchmark.js  advice benchmark: simulated weak players with and without the advice
tools/coach-benchmark.js   coach benchmark: engine vs engine + AI coach vs a perfect player
docs/                   benchmark results and screenshots
```

**How it's checked:**

| Check | What it covers |
|---|---|
| **22 engine tests** (`node tools/test-engine.js`) | Hand strength and win chances (AA vs KK ≈ 82%), side pots, ICM, known all-in spots (e.g. fold 7-2 offsuit, shove A-10 suited at 10 BB), basic after-the-flop play, opponent tracking. About 6 ms per all-in decision |
| **Reference charts** | Heads-up Nash tables match published charts (10 BB: the small blind shoves ~60%, the big blind calls ~37%) |
| **Automated browser tests** | Full hands typed in a headless browser:<br>• what the coach receives (anonymised, correct format);<br>• cancelling a question;<br>• no coach in control sessions;<br>• the key never ending up in saved data;<br>• shown cards and settling by the cards;<br>• the cost meter;<br>• the End-session step. These run against a simulated AI, so they cost nothing |
| **Simulation benchmarks** (`tools/*benchmark.js`) | Thousands of simulated matches against bots, with duplicate deals and 95% ranges. Same seed, same results. Results in section 7.2 and [docs/](docs/benchmark-results.md) |
| **Secret audit** | No keys, tokens, emails or personal paths in the repository or its history |

**Further reading:**

| Document | For |
|---|---|
| **[Setup.md](Setup.md)** | Installing, configuring, the AI coach key, running a test session, fixing problems |
| **[HOW-IT-WORKS.md](HOW-IT-WORKS.md)** | The technical guide, in plain words: every poker concept, the maths behind each recommendation, where the coach's questions go, safety, billing, and every file and function |

---

## 18. Limitations, credits and licence

**Limitations:**
* **Manual entry is the main limit.** It's too slow for real-time Spin & Go, and one missed action makes the advice wrong (section 7.5). `Z` (undo) helps fix mistakes.
* **Only simulations so far.** Every result in this README comes from simulated players, not real people.
* **The 3-player "unbeatable" tables are approximations.** They assume equal stacks, and estimate 3-way all-ins from 2-way results. Live advice relies on the simulations, not on the tables alone.
* **After the flop, the engine follows sensible rules**, not a full game-theory solver, and it reads every opponent the same way there (section 8.3).
* **Opponent profiles need a few dozen hands** before they mean much.
* **The AI coach can be wrong.** It's a second opinion, and its confidence is its own estimate. It was benchmarked with Claude Haiku only, on river decisions, with far more opponent history than a real game gives (section 7.2).

**Credits:**
* Built with the help of Claude Code. The research questions, the design choices and the decision not to read the screen are mine.
* The AI coach uses the official **Anthropic TypeScript SDK**, bundled in `js/vendor/` under its MIT licence.
* Poker and statistics theory:
  * Nash push/fold equilibria;
  * the Malmuth-Harville ICM model;
  * Monte Carlo simulation;
  * Wilson confidence intervals.

**Licence:** [MIT](LICENSE). You may use, copy, modify and share the code, as long as the licence notice stays with it. It comes with no warranty. The licence covers the code only: it doesn't change the fair-use rules in [section 13](#13-where-its-ok-to-use).

*Educational and research project. Not affiliated with any poker site or with Anthropic.*
