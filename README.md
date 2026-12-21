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

> **Main finding from my real tests:** the maths and the coach work, but typing a whole hand by hand is **too slow for the speed of real Spin & Go games**. That makes Spin Advisor a **study and research tool**, not something to play live with. Section 7 explains what happened, and why I deliberately did *not* make it read the screen automatically.

---

## Contents

1. [The idea](#1-the-idea)
2. [Poker words in 2 minutes](#2-poker-words-in-2-minutes)
3. [The key ideas, explained simply](#3-the-key-ideas-explained-simply)
4. [What you see on screen](#4-what-you-see-on-screen)
5. [How it decides: the maths, explained simply](#5-how-it-decides-the-maths-explained-simply)
6. [The AI coach: a second pair of eyes on your opponents](#6-the-ai-coach-a-second-pair-of-eyes-on-your-opponents)
7. [What I learned from real tests](#7-what-i-learned-from-real-tests)
8. [Why it doesn't read the screen, on purpose](#8-why-it-doesnt-read-the-screen-on-purpose)
9. [Will it make you money? Honestly: not necessarily](#9-will-it-make-you-money-honestly-not-necessarily)
10. [Where it's OK to use](#10-where-its-ok-to-use)
11. [How to train with it: from beginner towards pro](#11-how-to-train-with-it-from-beginner-towards-pro)
12. [Privacy and security](#12-privacy-and-security)
13. [Quick keyboard guide](#13-quick-keyboard-guide)
14. [Under the hood: for developers](#14-under-the-hood-for-developers)
15. [Limitations, credits and licence](#15-limitations-credits-and-licence)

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

All tests were run in **private games on a test site, with three friends who knew about the tool and agreed to take part.**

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

The whole app rests on a handful of ideas. Each one gets a one-line definition and a real example with numbers. [HOW-IT-WORKS.md](HOW-IT-WORKS.md#2-the-key-ideas-explained-simply) uses the same examples and goes deeper.

### 3.1 Guessing the cards you can't see

**Range.** All the hands a player *could* have, judging by how they've played.
* *Example:* with 10 big blinds each, a sensible player on the button goes all-in with about the best **33%** of hands. So when they shove, you don't put them on one hand: you put them on that top 33%.

**Equity.** Your chance of winning the pot if all the remaining cards were dealt now (a tie counts as part of a win).
* *Example:* two aces against two kings, all-in before the flop, win about **82%** of the time. Against a whole range, your equity is your average result against every hand in it.

**Monte Carlo simulation.** Dealing out the rest of the hand thousands of times at random, and counting who wins.
* *Example:* the app deals each situation **1,500** times by default. That takes a few thousandths of a second and is accurate to about **±1.3%**. Each opponent always gets a hand from their range, never a card that's already on the table.

### 3.2 Is it worth it? Measuring a decision

**Pot odds.** The minimum equity you need for a call to pay off in the long run: amount to call ÷ pot after you call.
* *Example:* the pot is 100 and an opponent bets 50. Calling costs 50 to play for a pot of 200, so you need 50 ÷ 200 = **25%**. With more than 25% equity, calling wins money over time; with less, folding is better.

**EV (expected value).** What a decision earns *on average*, if you could make it many times.
* *Example:* a play that wins 30 chips 40% of the time and loses 10 chips 60% of the time is worth 0.4 × 30 − 0.6 × 10 = **+6 chips**. It still loses 6 times out of 10. EV is about the long run, not this hand.

**The big blind as a ruler.** Stacks and results are measured in big blinds (BB), because the blinds keep rising and a chip count means little on its own.
* *Example:* with blinds of 10/20, a stack of 400 chips is **20 BB**: plenty of room to play. Once the blinds reach 50/100, the same 400 chips are only **4 BB**, and it's all-in or fold. When the advice says "+1.4 BB", the play earns 1.4 big blinds more, on average, than the alternative.

### 3.3 The "unbeatable" baseline

**Nash equilibrium.** A pair of strategies where neither player can gain by changing theirs: follow it, and no opponent can beat you by adjusting to you.
* *Example:* heads-up with 10 BB each, the small blind goes all-in with its top **60%** of hands and the big blind calls with its top **37%**. It's a safe starting point, not the most profitable play against one particular person. Adapting to real people is the job of the opponent tracking and the AI coach.

**Fictitious play.** The method used to find those strategies: two simulated players keep switching to the best answer to each other's *average* past play, until nothing changes any more.
* *Example:* the app ran **300 rounds** of this for every stack size from 1 to 25 BB, once and offline (`tools/build-data.js`). The results ship with the app, so nothing heavy runs while you play.

### 3.4 Chips or prize money?

**Chip EV vs ICM.** Chip EV counts chips; ICM (the Independent Chip Model) counts the share of the prize money those chips are worth.
* *When each applies:* in a winner-take-all game, your chance of winning equals your share of the chips, so more chips means proportionally more money, and Chip EV is exact. When 2nd and 3rd also get paid, that stops being true, and the app switches to ICM.
* *Example:* three players with 500 chips each, prizes split 50 / 30 / 20. Each player is worth **33.3%** of the prize pool. Win an all-in against one opponent and you're worth **43.3%** (+10.0). Lose it and you're out in 3rd, worth **20%** (−13.3).
* *The risk premium:* losing costs more than winning gains. So to call that all-in you need about **57%** equity, not 50%. Those extra 7 points are the **ICM risk premium**, and the app adds it to its thresholds in prize-money mode. With the default 80 / 10 / 10 split, 2nd and 3rd pay the same, and the premium is almost zero.

### 3.5 How deep the game is

**Effective stack.** The most you can actually win or lose in a hand: the smaller of your stack and the biggest opponent's stack.
* *Example:* you have 500 chips and your opponents have 300 and 200. You can never lose more than **300** in this hand, so that's the effective stack: 15 BB with blinds of 10/20.

**SPR (stack-to-pot ratio).** Your chips left ÷ the size of the pot. The lower it is, the more you're already committed.
* *Example:* 150 chips left and 300 in the pot gives an SPR of **0.5**. Folding a decent hand there throws away too much. So when nobody has bet, an SPR of 1.2 or less with at least 50% equity makes the app go all-in rather than check.

**Realised equity.** The part of your equity you actually get to use. When you only call, later bets may force you to fold before the last card.
* *Example:* calling a raise with 40% equity, the app counts only 85% of it: 0.85 × 40% = **34%**. It counts 80% when checking from the big blind, and 75% when completing the small blind into a 3-way pot.

### 3.6 Fair splits and luck

**Side pots.** You can only win, from each opponent, as much as you put in yourself.
* *Example:* you go all-in for 200, and two opponents with 500 each keep betting until they're all-in too. The **main pot** is 200 × 3 = 600, and all three can win it. The **side pot** is 300 × 2 = 600, and only the two opponents can win it.

**Variance.** Luck: the gap between what you should win on average and what actually happens in the short run.
* *Example:* winning 10 matches out of 25 (40%) looks better than the 33.3% of pure chance. But the 95% confidence interval runs from **23.4% to 59.3%**, so it proves nothing yet. Detecting a real jump from 33% to 45% takes roughly **130 matches** per condition.

### How it all fits together

When it's your turn, these ideas chain together:

1. **Who could hold what.** Each opponent's actions give them a **range**. It starts from the **Nash** baseline, found by **fictitious play**, and is adjusted to how that player really plays.
2. **How often you win.** A **Monte Carlo simulation** against those ranges gives your **equity**, with **side pots** split exactly.
3. **What each option is worth.** For every option, the engine computes its **EV**:
   * in chips (**Chip EV**), or in prize money (**ICM**, with its **risk premium**);
   * with **realised equity** for calls that aren't all-in;
   * with the **effective stack** and **SPR** to judge how committed you are;
   * comparing equity with the **pot odds** whenever you face a bet.
4. **The advice.** It recommends the option with the best EV, measured in **big blinds** (or in % of the prize pool under ICM).
5. **The verdict.** Over many matches, the Results tab separates skill from **variance**, so you only trust a difference once the numbers are big enough.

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

**Cost:** a few cents per question. The app shows a running total.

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

## 7. What I learned from real tests

### 7.1 How the tests were set up

* **Who:** I played real Spin & Go sessions on a private test site, against three friends who knew about the tool and agreed to take part.
* **Who typed:** I entered every hand into Spin Advisor as it happened.
* **Three kinds of session:**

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
*The Results tab, shown with early trial data rather than final results. Its parts:*
* **Top:** the win rate, with a bar showing how uncertain it still is.
* **Middle:** hands where the advice was followed vs ignored, and the three session types side by side.
* **Below:** each player's chips hand by hand, and the full hand log.

### 7.2 What worked

* ✅ **The maths is fast and checked:** about 5 to 30 thousandths of a second per decision, and its all-in charts match published reference charts.
* ✅ **The advice is easy to read:** a big coloured box with one line of explanation.
* ✅ **The coach backs up its reads with evidence**, such as how often a player raises and how many hands that's based on, and it says when it's unsure.
* ✅ **Everything is recorded**, so afterwards you can see exactly which kinds of decisions went wrong.

### 7.3 The real problem: time ⏱️

**In Spin & Go, time is the most important variable, and manual entry can't keep up.**

The format is hyper-turbo: each player has only a few seconds to act, and the blinds keep rising. In those few seconds, a manual tool asks you to:

1. type every card (yours, then the shared cards);
2. type **every opponent's action** as it happens;
3. read the advice;
4. then click your own decision in the poker game.

In practice:
* **It was too slow.** I often fell behind the game. The time pressure **affected my own play**: I had less time to think, and sometimes rushed my decisions.
* **I sometimes missed moves.** When the action was fast, I sometimes forgot to type an opponent's action. Then the tool's picture of the table was wrong, and so was its advice. *Garbage in, garbage out.*
* **The AI coach adds more waiting.** Its answer takes a few seconds to arrive, on top of the typing, and the decision clock keeps running meanwhile.

### 7.4 My conclusion

> Spin Advisor works as a **lab and a study tool**. It's great for measuring decisions, reviewing hands, learning ranges and testing ideas at a slower pace. But **for real-time play at Spin & Go speed, typing everything by hand is the bottleneck.** In its current form, the project is mostly **theoretical and experimental**.

The first sessions were also far too few to prove anything statistically (see the sample-size note below). The table below will be filled in as more sessions are played.

| Session type | Sessions | Matches | Win % (95% range) | Chips won per hand (BB) | Followed the advice |
|---|---|---|---|---|---|
| Control | – | – | – | – | – |
| Assisted | – | – | – | – | – |
| Assisted + AI coach | – | – | – | – | – |

<details>
<summary><b>📏 Why so many games are needed (sample size)</b></summary>

Match results are extremely noisy. Proving that a player went from winning 33% of matches to 45% takes roughly **130 matches per session type** (at the usual 95% confidence and 80% statistical power). A few evenings show a *direction*, not a proof. That's why the app also tracks chips won per hand and how often you agree with the maths: they give a signal much sooner.
</details>

---

## 8. Why it doesn't read the screen, on purpose

The obvious fix for the speed problem is to let the computer **read the poker table automatically**. Screen-reading software (OCR, "optical character recognition") could capture the cards and bets the moment they appear. With no typing, there'd be no delay and no missed moves.

**I deliberately did not include or publish anything like that.** Here's why:

* **It breaks the rules of poker sites.** Their terms of service and acceptable-use policies forbid software that reads the game and advises you in real time. Accounts get banned and winnings confiscated for it.
* **It would turn a learning tool into a cheating tool.** Automatic real-time advice gives an unfair edge over players who don't know it's being used. That's fine in my private experiment, where everyone agreed, but not anywhere else.
* **Publishing it would invite misuse.** Once code is public, anyone can point it at real-money games. I don't want this project to be used that way.

So Spin Advisor stays **manual-entry only**:
* it doesn't read the screen;
* it doesn't connect to any poker software;
* it never clicks or bets for you.

The speed limit described in section 7 is the price of keeping it ethical, and I think that's the right trade-off.

---

## 9. Will it make you money? Honestly: not necessarily

This project is about **learning and measurement, not a promise of profit.**

* **The house always takes its cut.** Poker sites keep a fee (the "rake") from every Spin & Go. With three players and no skill edge, you'd win 1 match in 3 and still **lose money** to the fee. With a 7% fee, you'd need to win about **35.8%** of matches just to break even. The calculation: 1 ÷ (3 × 0.93).
* **Luck dominates.** The prize multiplier is random, and the big prizes are rare. Hundreds of games can go well or badly by chance alone.
* **"Unbeatable" isn't "most profitable".** The Nash strategy can't be exploited, but it doesn't squeeze the most out of weak opponents. Against strong players, the edge it gives is small.
* **After the flop, it's a good guide, not the truth.** That part of the engine uses sensible rules, not a full poker "solver".
* **A great week proves little.** Small samples lie (see section 7).
* **Friends aren't strangers.** What works against three people you know may not work online.
* **The AI coach costs a few cents per question.** That adds up at low stakes.
* **Using it while playing for real money is against site rules** (see sections 8 and 10). The honest way to profit from it is to **study with it and become a better player**.

**Bottom line:** used well, it can make you a sounder, more self-aware player. It can't beat the fees and the luck for you.

---

## 10. Where it's OK to use

| Situation | OK? |
|---|---|
| Private games or test sites where **every player knows and agrees** (this project's setup) | ✅ Yes |
| Studying and reviewing hands **after** playing, practice drills | ✅ Yes |
| Research on decision support, with willing participants | ✅ Yes |
| Using it **while playing for real money** on a poker site | ❌ **No.** Real-time help is against almost every site's rules, even when typed by hand |

Always check the rules of the platform you play on. Responsibility lies with the user.

---

## 11. How to train with it: from beginner towards pro

No tool turns anyone into a professional. What Spin Advisor *can* do is make your mistakes **visible and measurable**. That's the core of deliberate practice.

1. **📍 Find your starting point.** Play a few **control** sessions, with the advice hidden. How often do your decisions match the maths? How many chips do you win per hand? That's your baseline.
2. **📚 Learn with the explanations on.** In **assisted** sessions, read the *why* behind each play: how strong your hand needs to be, and when going all-in is right. Short-stack poker is mostly about these spots, and they can be learned.
3. **🔎 Hunt your leaks.** Export your hands and look at the ones where you **ignored** the advice. Are they always the same kind of mistake? Calling all-ins too often, or giving up too easily?
4. **🧠 Learn to read people.** In **coach** sessions, notice when adapting to a specific opponent beats the textbook play, and how much evidence that takes.
5. **🎯 Need it less.** Go back to control sessions. Real progress means your **unaided** decisions match the maths more often, and your results improve. **The goal is to stop needing the tool.**

---

## 12. Privacy and security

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
* **The repository contains no secrets.** Exported data files contain real player names, so they're excluded from GitHub (`.gitignore`).

---

## 13. Quick keyboard guide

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

## 14. Under the hood: for developers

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
```

**How it's checked:**

| Check | What it covers |
|---|---|
| **22 engine tests** (`node tools/test-engine.js`) | Hand strength and win chances (AA vs KK ≈ 82%), side pots, ICM, known all-in spots (e.g. fold 7-2 offsuit, shove A-10 suited at 10 BB), basic after-the-flop play, opponent tracking. About 6 ms per all-in decision |
| **Reference charts** | Heads-up Nash tables match published charts (10 BB: the small blind shoves ~60%, the big blind calls ~37%) |
| **Automated browser tests** | Full hands typed in a headless browser:<br>• what the coach receives (anonymised, correct format);<br>• cancelling a question;<br>• no coach in control sessions;<br>• the key never ending up in saved data;<br>• shown cards and settling by the cards;<br>• the cost meter;<br>• the End-session step. These run against a simulated AI, so they cost nothing |
| **Secret audit** | No keys, tokens, emails or personal paths in the repository or its history |

**Further reading:**

| Document | For |
|---|---|
| **[Setup.md](Setup.md)** | Installing, configuring, the AI coach key, running a test session, fixing problems |
| **[HOW-IT-WORKS.md](HOW-IT-WORKS.md)** | The technical guide, in plain words: every poker concept, the maths behind each recommendation, where the coach's questions go, safety, billing, and every file and function |

---

## 15. Limitations, credits and licence

**Limitations:**
* **Manual entry is the main limit.** It's too slow for real-time Spin & Go, and one missed action makes the advice wrong (see section 7). `Z` (undo) helps fix mistakes.
* **The 3-player "unbeatable" tables are approximations.** They assume equal stacks, and estimate 3-way all-ins from 2-way results. Live advice relies on the simulations, not on the tables alone.
* **After the flop, the engine follows sensible rules**, not a full game-theory solver.
* **Opponent profiles need a few dozen hands** before they mean much.
* **The AI coach can be wrong.** It's a second opinion, and its confidence is its own estimate.

**Credits:**
* The AI coach uses the official **Anthropic TypeScript SDK**, bundled in `js/vendor/` under its MIT licence.
* Poker and statistics theory:
  * Nash push/fold equilibria;
  * the Malmuth-Harville ICM model;
  * Monte Carlo simulation;
  * Wilson confidence intervals.

**Licence:** [MIT](LICENSE). You may use, copy, modify and share the code, as long as the licence notice stays with it. It comes with no warranty. The licence covers the code only: it doesn't change the fair-use rules in [section 10](#10-where-its-ok-to-use).

*Educational and research project. Not affiliated with any poker site or with Anthropic.*
