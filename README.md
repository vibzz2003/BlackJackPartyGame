# Blackjack Party

Multiplayer 3D Blackjack in the browser. The host is the dealer, up to 6 players join with a room code, bet play money each round, and chat at the table. Works on desktop and phone browsers.

## Run it

```bash
cd /Volumes/Work/OneBanc/Personal/Blackjack
npm install      # first time only
npm start        # http://localhost:3000
```

Open the page, enter a name, **Host a table** (pick decks, bets, table style, timer...), then share the 4-letter code or invite link. Friends choose **Join a table**. On the same Wi-Fi a phone can use `http://<your-mac-ip>:3000`.

## Test it
- `npm test`: rules + two-player and 6-player-cap tests
- `npm run smoke`: boots the server and plays 2 full rounds with a dealer and 3 bots
- After deploying: `node tools/smoke.js https://YOUR-APP.onrender.com` runs the same checks against the live site (the free Render plan sleeps, so the first request can take ~30 s)

Test with a bot player: `node tools/bot.js CODE Bot 3000`. Tests: `npm test`.

## Rules and options (set by the host in the lobby)
- 1-8 decks, 3:2 or 6:5 blackjack, dealer stands or hits soft 17, double down on/off
- Min/max bet, starting chips, card back colour, table colour
- Optional timer (15/30/60 s) for bets and decisions; timed out = auto-stand / sit out round
- Play money only. The host can refill broke players. No split or insurance.

## Layout
- `server/` Node + `ws`: `blackjack.js` (rules), `game.js` (rooms, rounds, chat), `index.js` (static files + websocket)
- `public/` three.js client (`scene.js` 3D table, `main.js` UI, `cards.js` card textures, `audio.js` sounds)
- Deploy: `render.yaml` (free Render web service, `npm ci` + `npm start`)
