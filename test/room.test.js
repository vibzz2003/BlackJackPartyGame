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
  return c;
}

test('two players can play a full timed round with chat', async () => {
  const srv = await startServer(0, { speed: 0.02 });
  const host = client(srv.port);
  const guest = client(srv.port);
  try {
    await host.open; await guest.open;
    host.send({ t: 'create', name: 'Dee', settings: { decks: 2, minBet: 10, maxBet: 200, startMoney: 500, timer: 0, table: 'blue' } });
    await host.until((c) => c.joined && c.state, 'host joined');
    const code = host.joined.code;
    assert.equal(host.state.settings.table, 'blue');

    guest.send({ t: 'join', code: code.toLowerCase(), name: 'Pat' });
    await guest.until((c) => c.joined, 'guest joined');
    const me = guest.joined.you;
    await host.until((c) => c.state.seats.length === 1, 'seat shown');

    // guests cannot start or change settings
    guest.send({ t: 'start' });
    guest.send({ t: 'settings', settings: { decks: 8 } });
    host.send({ t: 'chat', text: 'welcome <b>all</b>' });
    await guest.until((c) => c.chat.some((m) => m.text.includes('welcome') && m.dealer), 'chat');
    assert.equal(host.state.phase, 'lobby');

    host.send({ t: 'start' });
    await guest.until((c) => c.state.phase === 'betting', 'betting');
    assert.equal(guest.state.seats[0].money, 500);

    guest.send({ t: 'bet', amount: 5 });
    await guest.until((c) => c.errors.length > 0, 'min bet error');
    guest.send({ t: 'bet', amount: 50 });
    await guest.until((c) => c.state.phase === 'playing' || c.state.phase === 'dealer' || c.state.phase === 'results', 'dealt');

    // hole card is hidden from everybody while players act
    for (let i = 0; i < 20; i++) {
      const st = guest.state;
      if (st.phase === 'results') break;
      if (st.phase === 'playing') {
        assert.equal(st.dealer.cards[1], null);
        if (st.turn === me) guest.send({ t: 'stand' });
      }
      await new Promise((r) => setTimeout(r, 30));
    }
    await guest.until((c) => c.state.phase === 'results', 'results');
    const seat = guest.state.seats[0];
    assert.ok(['win', 'lose', 'push', 'bust', 'blackjack'].includes(seat.result));
    assert.equal(guest.state.dealer.cards.every(Boolean), true);
    const expected = 450 + seat.payout;
    assert.equal(seat.money, expected);
    assert.equal(guest.state.houseNet, 50 - seat.payout);

    host.send({ t: 'next' });
    await guest.until((c) => c.state.phase === 'betting' && c.state.round === 2, 'round 2');
  } finally { host.ws.close(); guest.ws.close(); srv.close(); }
});

test('table holds at most 6 players and reconnect works', async () => {
  const srv = await startServer(0, { speed: 0.02 });
  const host = client(srv.port);
  const cs = [];
  try {
    await host.open;
    host.send({ t: 'create', name: 'Dee' });
    await host.until((c) => c.joined);
    for (let i = 0; i < 7; i++) {
      const c = client(srv.port); cs.push(c);
      await c.open;
      c.send({ t: 'join', code: host.joined.code, name: `P${i}` });
      await new Promise((r) => setTimeout(r, 40));
    }
    assert.equal(cs.filter((c) => c.joined).length, 6);
    assert.ok(cs[6].errors[0].includes('full'));
    // reconnect the first guest
    const tok = cs[0].joined;
    cs[0].ws.close();
    await host.until((c) => c.state.seats[0].connected === false, 'drop seen');
    const back = client(srv.port); await back.open;
    back.send({ t: 'resume', code: tok.code, token: tok.token });
    await back.until((c) => c.joined?.you === tok.you, 'resumed');
    await host.until((c) => c.state.seats[0].connected === true, 'back');
  } finally { host.ws.close(); cs.forEach((c) => c.ws.close()); srv.close(); }
});

test('first deal: dealer 2 cards (1 hidden), players 1 card, 2nd card on their turn', async () => {
  const srv = await startServer(0, { speed: 0.5 });
  const host = client(srv.port), guest = client(srv.port);
  try {
    await host.open; await guest.open;
    host.send({ t: 'create', name: 'Dee', settings: { timer: 0, deckStyle: 'neon' } });
    await host.until((c) => c.joined);
    assert.equal(host.state.settings.startCards, 1);
    assert.equal(host.state.settings.deckStyle, 'neon');
    guest.send({ t: 'join', code: host.joined.code, name: 'Pat' });
    await guest.until((c) => c.joined);
    host.send({ t: 'start' });
    await guest.until((c) => c.state.phase === 'betting');
    guest.send({ t: 'bet', amount: 20 });
    await guest.until((c) => c.state.phase === 'dealing');
    assert.equal(guest.state.dealer.cards.length, 2);
    assert.equal(guest.state.dealer.cards[1], null);
    assert.equal(guest.state.seats[0].cards.length, 1);
    await guest.until((c) => c.state.phase === 'playing' || c.state.phase === 'results');
    if (guest.state.phase === 'playing') assert.equal(guest.state.seats[0].cards.length, 2);
  } finally { host.ws.close(); guest.ws.close(); srv.close(); }
});
