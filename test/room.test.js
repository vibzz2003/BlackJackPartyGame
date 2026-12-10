import test from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { startServer } from '../server/index.js';

function client(port) {
  const ws = new WebSocket(`ws://localhost:${port}`);
  const c = { ws, state: null, chat: [], errors: [], joined: null, waiters: [] };
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.t === 'state') c.state = m;
    if (m.t === 'chat') c.chat.push(m);
    if (m.t === 'error') c.errors.push(m.msg);
    if (m.t === 'joined') c.joined = m;
    c.waiters = c.waiters.filter((w) => !w());
  });
  c.send = (o) => ws.send(JSON.stringify(o));
  c.until = (fn, label = 'condition') => new Promise((res, rej) => {
    const check = () => { try { return fn(c) ? (res(), true) : false; } catch { return false; } };
    if (check()) return;
    c.waiters.push(check);
    setTimeout(() => rej(new Error(`timeout: ${label} (phase ${c.state?.phase})`)), 6000);
  });
  c.open = new Promise((r) => ws.on('open', r));
  c.me = () => c.state.seats.find((s) => s.id === c.joined.you);
  return c;
}

const card = (r) => ({ r, s: 'S' });
// cards in the order they are dealt: player A, player B, dealer up, A, B, dealer hole, then extras
const rigged = (order) => () => order.map(card).reverse();

async function twoPlayers(srv, settings) {
  const a = client(srv.port), b = client(srv.port);
  await a.open; await b.open;
  a.send({ t: 'create', name: 'Host', settings: { timer: 0, startMoney: 500, minBet: 10, maxBet: 100, ...settings } });
  await a.until((c) => c.joined && c.state);
  b.send({ t: 'join', code: a.joined.code, name: 'Guest' });
  await b.until((c) => c.joined);
  await a.until((c) => c.state.seats.length === 2);
  return [a, b];
}

test('host is a normal player; first deal is 2 cards each, dealer 1 up + 1 hidden', async () => {
  const srv = await startServer(0, { speed: 0.02 });
  let a, b;
  try {
    [a, b] = await twoPlayers(srv, { table: 'blue', deckStyle: 'neon' });
    assert.equal(a.state.settings.table, 'blue');
    assert.equal(a.state.settings.deckStyle, 'neon');
    assert.ok(a.me().isHost && a.me().money === 500);

    b.send({ t: 'start' }); // only the host may start
    b.send({ t: 'settings', settings: { decks: 8 } });
    a.send({ t: 'chat', text: 'welcome <b>all</b>' });
    await b.until((c) => c.chat.some((m) => m.text.includes('welcome') && m.host), 'chat');
    assert.equal(a.state.phase, 'lobby');

    a.send({ t: 'start' });
    await b.until((c) => c.state.phase === 'betting', 'betting');
    a.send({ t: 'bet', amount: 5 });
    await a.until((c) => c.errors.length > 0, 'min bet error');
    a.send({ t: 'bet', amount: 50 }); b.send({ t: 'bet', amount: 50 });
    await b.until((c) => c.state.phase === 'dealing', 'dealing');
    assert.equal(b.state.dealer.cards.length, 2);
    assert.equal(b.state.dealer.cards[1], null);
    for (const s of b.state.seats) assert.equal(s.hands[0].cards.length, 2);

    // both players stand whenever it is their turn
    for (let i = 0; i < 200 && a.state.phase !== 'results'; i++) {
      for (const c of [a, b]) if (['playing', 'insurance'].includes(c.state.phase)) {
        if (c.state.phase === 'insurance' && c.me().insChoice === null) c.send({ t: 'insurance', take: false });
        if (c.state.turn === c.joined.you) c.send({ t: 'stand' });
      }
      await new Promise((r) => setTimeout(r, 30));
    }
    await a.until((c) => c.state.phase === 'results', 'results');
    assert.ok(a.state.dealer.cards.every(Boolean));
    const total = a.state.seats.reduce((x, s) => x + s.money, 0) + a.state.houseNet;
    assert.equal(total, 1000);
    a.send({ t: 'next' });
    await b.until((c) => c.state.phase === 'betting' && c.state.round === 2, 'round 2');
  } finally { a?.ws.close(); b?.ws.close(); srv.close(); }
});

test('split: two hands, split aces/normal rules, 21 after split pays 1:1', async () => {
  // A: 8,8  B: 10,9  dealer 6 + 10; split draws 3 and 10; hit 10 -> 21; dealer draws 10 and busts
  const srv = await startServer(0, { speed: 0.02, makeShoe: rigged(['8', '10', '6', '8', '9', '10', '3', '10', '10', '10']) });
  let a, b;
  try {
    [a, b] = await twoPlayers(srv);
    a.send({ t: 'start' });
    await a.until((c) => c.state.phase === 'betting');
    a.send({ t: 'bet', amount: 20 }); b.send({ t: 'bet', amount: 20 });
    await a.until((c) => c.state.turn === a.joined.you && c.state.phase === 'playing', 'A turn');
    assert.equal(a.me().canSplit, true);
    a.send({ t: 'split' });
    await a.until((c) => c.me().hands.length === 2, 'two hands');
    assert.equal(a.me().money, 460);
    assert.equal(a.me().hands[0].total, 11);
    a.send({ t: 'hit' }); // 11 + 10 = 21 -> auto stand, moves to second hand (8+10 = 18)
    await a.until((c) => c.me().activeHand === 1 && c.state.turn === a.joined.you, 'second hand');
    a.send({ t: 'stand' });
    await b.until((c) => c.state.turn === b.joined.you, 'B turn');
    b.send({ t: 'stand' });
    await a.until((c) => c.state.phase === 'results', 'results');
    await b.until((c) => c.state.phase === 'results', 'results (b)');
    assert.deepEqual(a.me().hands.map((h) => h.result), ['win', 'win']); // 21 after split is a plain win
    assert.equal(a.me().money, 540);
    assert.equal(b.me().money, 520);
    assert.equal(a.state.houseNet, -60);
  } finally { a?.ws.close(); b?.ws.close(); srv.close(); }
});

test('insurance pays 2:1 when the dealer has blackjack', async () => {
  // A: 10,9  B: 10,10  dealer Ace up, King hole
  const srv = await startServer(0, { speed: 0.02, makeShoe: rigged(['10', '10', 'A', '9', '10', 'K']) });
  let a, b;
  try {
    [a, b] = await twoPlayers(srv);
    a.send({ t: 'start' });
    await a.until((c) => c.state.phase === 'betting');
    a.send({ t: 'bet', amount: 20 }); b.send({ t: 'bet', amount: 20 });
    await a.until((c) => c.state.phase === 'insurance', 'insurance offered');
    assert.equal(a.me().insCost, 10);
    a.send({ t: 'insurance', take: true });
    b.send({ t: 'insurance', take: false });
    await a.until((c) => c.state.phase === 'results', 'results');
    await b.until((c) => c.state.phase === 'results', 'results (b)');
    assert.equal(a.me().money, 500); // -20 bet -10 insurance +30 payout
    assert.equal(b.me().money, 480);
    assert.equal(a.state.houseNet, 20);
    assert.equal(a.state.seats.reduce((x, s) => x + s.money, 0) + a.state.houseNet, 1000);
  } finally { a?.ws.close(); b?.ws.close(); srv.close(); }
});

test('table holds at most 6 people (host included) and reconnect works', async () => {
  const srv = await startServer(0, { speed: 0.02 });
  const host = client(srv.port);
  const cs = [];
  try {
    await host.open;
    host.send({ t: 'create', name: 'Dee' });
    await host.until((c) => c.joined);
    for (let i = 0; i < 6; i++) {
      const c = client(srv.port); cs.push(c);
      await c.open;
      c.send({ t: 'join', code: host.joined.code, name: `P${i}` });
      await new Promise((r) => setTimeout(r, 40));
    }
    assert.equal(cs.filter((c) => c.joined).length, 5);
    assert.ok(cs[5].errors[0].includes('full'));
    const tok = cs[0].joined;
    cs[0].ws.close();
    await host.until((c) => c.state.seats.find((s) => s.id === tok.you).connected === false, 'drop seen');
    const back = client(srv.port); await back.open;
    back.send({ t: 'resume', code: tok.code, token: tok.token });
    await back.until((c) => c.joined?.you === tok.you, 'resumed');
    await host.until((c) => c.state.seats.find((s) => s.id === tok.you).connected === true, 'back');
  } finally { host.ws.close(); cs.forEach((c) => c.ws.close()); srv.close(); }
});
