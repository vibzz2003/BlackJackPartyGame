# Project Specs: Blackjack (Multiplayer, 3D)

> Pre-filled from what you told me. Edit anything you like.
> For anything left blank or marked "(you decide)", I'll treat it as **"you decide"** and pick a sensible default.
> I will not start building until you tell me you've edited this file.

## 1. Project info
- **Game name:** Blackjack (working title, change if you like)
- **One-line pitch:** Create a party, play 3D multiplayer Blackjack where the host is the dealer and everyone bets each round.
- **Single-player, multiplayer, or both?** Multiplayer (party-based)
- **Number of players:** Minimum 2 (host/dealer + at least 1 player). Maximum: (you decide)
- **Target devices (desktop / phone / both):** (you decide)
- **Who is it for:** (you decide; assumed you + friends via room codes)

## 2. Game rules
- **Game:** Blackjack
- **Dealer:** The host is the dealer.
- **Betting:** Everyone bets an amount of money each round. The host sets the bet rules when creating the room.
- **Host-chosen options at room creation:**
  - Which pack of cards (number of decks, e.g. 1 / 2 / 6, or other custom packs): (you decide options)
  - Bet amount (fixed, or min/max range): host decides
  - Starting money per player: (you decide)
  - All other options: (you decide, e.g. blackjack payout 3:2, dealer hits/stands on soft 17, double down, split, insurance, number of rounds)
- **Is the money real?** Assumed play money only, no real payments. (confirm)
- **How a round ends / who wins:** Standard Blackjack: closest to 21 without busting beats the dealer.
- **What happens when a player runs out of money:** (you decide)
- **Does the game end after N rounds, or when someone is broke / host stops?** (you decide)

## 3. Features
- **Must have:**
  - Create/join a party with a private room code
  - Host = dealer, with a room-settings screen
  - Betting each round
  - Chat inside the room
  - 3D table and cards, nice and interactive
- **Nice to have:** (you decide, e.g. spectators, sound effects, dealing/flipping animations, chip stacks, emotes, bots)
- **Score history / stats / leaderboard?** (you decide)

## 4. Technical choices
- **Language / stack:** (you decide; default: Node `ws` WebSocket server + plain HTML/CSS/JS client, three.js for 3D)
- **3D approach:** Stay consistent with the racing game (the Hot Wheels-style game in `/Volumes/Work/OneBanc/Personal/TurboLoop`). It uses three.js (served locally from `/vendor/`), an import map, and separate modules (`scene.js`, `main.js`, `audio.js`, ...). I'll check how it does its 3D before building.
- **Hosting:** (default: free Render)
- **Accounts / login needed?** (default: no, just a nickname)
- **Data saved anywhere?** (default: no database)

## 5. Design
- **Look and feel:** 3D casino table, nice and interactive (you decide the rest)
- **Colors / theme:** (you decide; e.g. green felt, gold chips)
- **Card style:** (you decide)
- **Layout notes:** (you decide; e.g. dealer on one side, players around the table, orbitable camera)
- **Reference games or screenshots you like:**

## 6. Dos and don'ts
- **Do:** Keep it interactive and polished, keep chat easy to use, match the racing game's 3D feel.
- **Don't:** (add yours)

## 7. Open questions
- Max players per room?
- Play money only, correct?
- What should the host be able to configure beyond card packs and bet amount?
- Phone support needed?
