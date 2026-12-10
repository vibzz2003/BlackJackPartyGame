// Smoke test. Local:   npm run smoke
// Deployed:            node tools/smoke.js https://your-app.onrender.com
// Checks static files, then plays 2 full rounds with a host + 3 bot players (automated dealer) over websockets.
import WebSocket from 'ws';
import { startServer } from '../server/index.js';

const target = process.argv[2];
let base = target, local = null;
if (!target) { local = await startServer(0, { speed: 0.05 }); base = `http://localhost:${local.port}`; }
base = base.replace(/\/$/, '');
const wsUrl = base.replace(/^http/, 'ws');
let failed = 0;
const ok = (c, msg) => { console.log(`${c ? 'PASS' : 'FAIL'}  ${msg}`); if (!c) failed++; };

for (const p of ['/', '/main.js', '/scene.js', '/style.css', '/vendor/three.module.js', '/vendor/addons/controls/OrbitControls.js']) {
  const r = await fetch(base + p).catch(() => null);
  ok(r?.ok, `GET ${p}`);
}

function client(name) {
  const ws = new WebSocket(wsUrl);
  const c = { ws, name, state: null, id: null, code: null, chat: [], errors: [] };
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.t === 'joined') { c.id = m.you; c.code = m.code; }
    if (m.t === 'state') c.state = m;
    if (m.t === 'chat') c.chat.push(m);
    if (m.t === 'error') c.errors.push(m.msg);
  });
  c.send = (o) => ws.send(JSON.stringify(o));
  c.ready = new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });
  return c;
}
const until = async (fn, label, ms = 90000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (fn()) return true; await new Promise((r) => setTimeout(r, 50)); }
  ok(false, `timeout waiting for ${label}`); return false;
};

try {
  const dealer = client('Dealer');
  await dealer.ready;
  dealer.send({ t: 'create', name: 'Host', settings: { decks: 2, timer: 15, minBet: 10, maxBet: 100, startMoney: 500 } });
  await until(() => dealer.code, 'room created');
  ok(!!dealer.code, `room created (${dealer.code})`);

  const bots = ['Ann', 'Ben', 'Cy'].map(client);
  for (const b of bots) { await b.ready; b.send({ t: 'join', name: b.name, code: dealer.code }); }
  await until(() => bots.every((b) => b.id), 'bots joined');
  ok(dealer.state?.seats.length === 4, 'host + 3 players seated');

  bots[0].send({ t: 'chat', text: 'hello table' });
  await until(() => dealer.chat.some((m) => m.text === 'hello table'), 'chat delivered');
  ok(dealer.chat.some((m) => m.text === 'hello table'), 'chat reaches the dealer');

  dealer.send({ t: 'start' });
  for (let round = 1; round <= 2; round++) {
    await until(() => dealer.state.phase === 'betting' && dealer.state.round === round, `round ${round} betting`);
    for (const b of [dealer, ...bots]) b.send({ t: 'bet', amount: 20 });
    // everyone acts whenever it is their turn (host included)
    const loop = setInterval(() => {
      for (const b of [dealer, ...bots]) {
        const s = b.state, me = s?.seats.find((x) => x.id === b.id);
        if (!me) continue;
        if (s.phase === 'insurance' && me.insChoice === null) b.send({ t: 'insurance', take: round === 1 });
        if (s.phase === 'playing' && s.turn === b.id) {
          const h = me.hands[me.activeHand];
          b.send({ t: me.canSplit ? 'split' : h.total < 15 ? 'hit' : 'stand' });
        }
      }
    }, 80);
    await until(() => dealer.state.phase === 'results' && dealer.state.round === round, `round ${round} results`);
    clearInterval(loop);
    const st = dealer.state;
    ok(st.dealer.cards.every(Boolean), `round ${round}: dealer hole card revealed`);
    const total = st.seats.reduce((a, s) => a + s.money, 0) + st.houseNet;
    ok(total === 4 * 500, `round ${round}: money is conserved (players + house = ${total})`);
    if (round === 1) dealer.send({ t: 'next' });
  }
  ok(bots.every((b) => b.errors.length === 0), 'no errors sent to players');
  [dealer, ...bots].forEach((c) => c.ws.close());
} catch (e) {
  ok(false, `exception: ${e.message}`);
}
console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed');
local?.close();
process.exit(failed ? 1 : 0);
