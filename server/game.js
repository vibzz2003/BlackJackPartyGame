import { randomBytes } from 'node:crypto';
import { makeShoe, handValue, isBlackjack, dealerShouldHit, settleHand } from './blackjack.js';

export const MAX_SEATS = 6; // betting players; the host is the dealer on top of these
const GRACE_MS = 60000;
const RESULTS_AUTO_MS = 12000;

export const DEFAULTS = {
  decks: 4,
  startMoney: 1000,
  minBet: 10,
  maxBet: 500,
  bjPays: '3:2',
  hitSoft17: false,
  doubleDown: true,
  timer: 30, // seconds per bet / decision, 0 = untimed
  table: 'green',
  deckStyle: 'classic',
  startCards: 1, // cards each player gets in the first deal (the 2nd comes on their turn); 2 = standard
};

const pick = (v, opts, def) => (opts.includes(v) ? v : def);
const int = (v, min, max, def) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};

export function sanitizeSettings(input = {}, base = DEFAULTS) {
  const s = { ...base };
  s.decks = pick(Number(input.decks), [1, 2, 4, 6, 8], base.decks);
  s.startMoney = int(input.startMoney, 100, 1000000, base.startMoney);
  s.minBet = int(input.minBet, 1, s.startMoney, Math.min(base.minBet, s.startMoney));
  s.maxBet = int(input.maxBet, s.minBet, 1000000, Math.max(base.maxBet, s.minBet));
  s.bjPays = pick(input.bjPays, ['3:2', '6:5'], base.bjPays);
  s.hitSoft17 = typeof input.hitSoft17 === 'boolean' ? input.hitSoft17 : base.hitSoft17;
  s.doubleDown = typeof input.doubleDown === 'boolean' ? input.doubleDown : base.doubleDown;
  s.timer = pick(Number(input.timer), [0, 15, 30, 60], base.timer);
  s.table = pick(input.table, ['green', 'blue', 'red', 'black'], base.table);
  s.deckStyle = pick(input.deckStyle, ['classic', 'royal', 'neon', 'minimal', 'vintage', 'emerald'], base.deckStyle);
  s.startCards = pick(Number(input.startCards), [1, 2], base.startCards);
  return s;
}

const cleanName = (n) => String(n ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 14);
const id = () => randomBytes(4).toString('hex');

export function attachGame(wss, options = {}) {
  const speed = options.speed ?? 1; // tests use a small number to run fast
  const rng = options.rng || Math.random;
  const ms = (n) => Math.max(1, Math.round(n * speed));
  const rooms = new Map();

  const send = (ws, obj) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj)); };
  const everyone = (room) => [...room.people.values()];
  const players = (room) => everyone(room).filter((p) => !p.isHost).sort((a, b) => a.seat - b.seat);

  function newCode() {
    const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
    for (;;) {
      let c = '';
      for (let i = 0; i < 4; i++) c += letters[Math.floor(Math.random() * letters.length)];
      if (!rooms.has(c)) return c;
    }
  }

  // ---------- timers ----------
  function clearTimer(room) {
    if (room.timer) clearTimeout(room.timer);
    room.timer = null;
    room.deadline = 0;
  }
  function schedule(room, delay, fn, visible = false) {
    clearTimer(room);
    if (visible) room.deadline = Date.now() + delay;
    room.timer = setTimeout(() => { room.timer = null; room.deadline = 0; fn(); }, delay);
  }

  // ---------- views ----------
  function view(room) {
    const s = room.settings;
    const inRound = ['dealing', 'playing', 'dealer'].includes(room.phase);
    const dealerCards = room.dealer.map((c, i) => (i === 1 && room.hole ? null : c));
    const shown = room.dealer.filter((c, i) => !(i === 1 && room.hole));
    return {
      t: 'state',
      code: room.code,
      hostId: room.hostId,
      phase: room.phase,
      round: room.round,
      settings: s,
      timeLeft: room.deadline ? Math.max(0, room.deadline - Date.now()) : 0,
      turn: room.turnId,
      shoeLeft: room.shoe.length,
      shoeTotal: room.shoeTotal,
      houseNet: room.houseNet,
      dealer: { cards: dealerCards, total: handValue(shown).total, soft: handValue(shown).soft },
      seats: players(room).map((p) => ({
        id: p.id,
        name: p.name,
        seat: p.seat,
        money: p.money,
        net: p.money + (p.inPlay && room.phase !== 'results' ? p.bet : 0) - p.invested,
        bet: p.bet,
        cards: p.cards,
        total: handValue(p.cards).total,
        soft: handValue(p.cards).soft,
        state: p.state,
        status: p.status,
        result: p.result,
        payout: p.payout,
        doubled: p.doubled,
        connected: p.connected,
      })),
      hostName: room.people.get(room.hostId)?.name || '',
      hostConnected: !!room.people.get(room.hostId)?.connected,
      inRound,
    };
  }

  function broadcast(room) {
    const v = view(room);
    for (const p of everyone(room)) send(p.ws, v);
  }

  function say(room, text) {
    const msg = { t: 'chat', system: true, text, ts: Date.now() };
    room.chat.push(msg);
    if (room.chat.length > 50) room.chat.shift();
    for (const p of everyone(room)) send(p.ws, msg);
  }

  // ---------- round flow ----------
  const draw = (room) => {
    if (!room.shoe.length) {
      room.shoe = makeShoe(room.settings.decks, rng);
      room.shoeTotal = room.shoe.length;
    }
    return room.shoe.pop();
  };

  function startBetting(room) {
    const s = room.settings;
    room.round++;
    if (!room.shoe.length || room.shoe.length < room.shoeTotal * 0.25) {
      room.shoe = makeShoe(s.decks, rng);
      room.shoeTotal = room.shoe.length;
      if (room.round > 1) say(room, 'The dealer shuffled a fresh shoe.');
    }
    room.dealer = [];
    room.hole = false;
    room.turnId = null;
    room.order = [];
    for (const p of players(room)) {
      p.cards = [];
      p.bet = 0;
      p.doubled = false;
      p.status = '';
      p.result = '';
      p.payout = 0;
      p.inPlay = false;
      p.state = p.money >= s.minBet ? 'betting' : 'out';
    }
    room.phase = 'betting';
    clearTimer(room);
    if (s.timer && players(room).some((p) => p.state === 'betting')) {
      schedule(room, s.timer * 1000, () => deal(room), true);
    }
    broadcast(room);
    checkAllReady(room);
  }

  function checkAllReady(room) {
    if (room.phase !== 'betting') return;
    const live = players(room).filter((p) => p.state === 'betting' || p.state === 'ready');
    const waiting = live.filter((p) => p.state === 'betting' && p.connected);
    if (live.some((p) => p.state === 'ready') && waiting.length === 0) {
      schedule(room, ms(700), () => deal(room));
    }
  }

  function deal(room) {
    if (room.phase !== 'betting') return;
    const bettors = players(room).filter((p) => p.state === 'ready');
    for (const p of players(room)) if (p.state === 'betting') p.state = 'sitout';
    if (!bettors.length) {
      // nobody bet: open a fresh betting window
      room.round--;
      startBetting(room);
      return;
    }
    room.phase = 'dealing';
    room.order = bettors.map((p) => p.id);
    for (let pass = 0; pass < 2; pass++) {
      if (pass < room.settings.startCards) for (const p of bettors) p.cards.push(draw(room));
      room.dealer.push(draw(room));
    }
    room.hole = true;
    for (const p of bettors) { p.state = 'hand'; p.status = 'playing'; p.inPlay = true; }
    broadcast(room);
    schedule(room, ms(900 + 330 * (bettors.length * room.settings.startCards + 2)), () => afterDeal(room));
  }

  function afterDeal(room) {
    const upValue = handValue([room.dealer[0]]).total;
    if ((upValue === 10 || upValue === 11) && isBlackjack(room.dealer)) {
      room.hole = false;
      for (const p of players(room)) if (p.state === 'hand') while (p.cards.length < 2) p.cards.push(draw(room));
      say(room, 'Dealer has Blackjack!');
      broadcast(room);
      schedule(room, ms(1200), () => finishRound(room));
      return;
    }
    for (const p of players(room)) {
      if (p.state === 'hand' && isBlackjack(p.cards)) p.status = 'blackjack';
    }
    room.phase = 'playing';
    room.turnIdx = -1;
    nextTurn(room);
  }

  function nextTurn(room) {
    clearTimer(room);
    while (++room.turnIdx < room.order.length) {
      const p = room.people.get(room.order[room.turnIdx]);
      if (!p || p.state !== 'hand' || p.status !== 'playing') continue;
      if (!p.connected) { p.status = 'stand'; continue; }
      if (p.cards.length < 2) { // second card comes on the player's turn
        p.cards.push(draw(room));
        if (isBlackjack(p.cards)) {
          p.status = 'blackjack';
          room.turnId = null;
          broadcast(room);
          schedule(room, ms(1100), () => nextTurn(room));
          return;
        }
      }
      room.turnId = p.id;
      if (room.settings.timer) {
        schedule(room, room.settings.timer * 1000, () => act(room, p, 'stand'), true);
      }
      broadcast(room);
      return;
    }
    room.turnId = null;
    dealerPlay(room);
  }

  function act(room, p, action) {
    if (room.phase !== 'playing' || room.turnId !== p.id) return;
    const s = room.settings;
    if (action === 'hit') {
      p.cards.push(draw(room));
    } else if (action === 'double') {
      if (!s.doubleDown || p.cards.length !== 2 || p.money < p.bet) return;
      p.money -= p.bet;
      p.bet *= 2;
      p.doubled = true;
      p.cards.push(draw(room));
    } else if (action !== 'stand') return;

    const total = handValue(p.cards).total;
    if (total > 21) p.status = 'bust';
    else if (action === 'stand' || action === 'double' || total === 21) p.status = 'stand';
    broadcast(room);
    if (p.status !== 'playing') {
      room.turnId = null;
      schedule(room, ms(800), () => nextTurn(room));
    } else if (s.timer) {
      schedule(room, s.timer * 1000, () => act(room, p, 'stand'), true);
      broadcast(room);
    }
  }

  function dealerPlay(room) {
    room.phase = 'dealer';
    room.hole = false;
    broadcast(room);
    const live = players(room).some((p) => p.state === 'hand' && !['bust', 'blackjack'].includes(p.status));
    const step = () => {
      if (live && dealerShouldHit(room.dealer, room.settings.hitSoft17)) {
        room.dealer.push(draw(room));
        broadcast(room);
        schedule(room, ms(900), step);
      } else {
        finishRound(room);
      }
    };
    schedule(room, ms(1100), step);
  }

  function finishRound(room) {
    room.hole = false;
    room.turnId = null;
    const s = room.settings;
    for (const p of players(room)) {
      if (p.state !== 'hand') continue;
      const { result, payout } = settleHand(p.cards, p.bet, room.dealer, s.bjPays);
      p.result = result;
      p.payout = payout;
      p.money += payout;
      room.houseNet += p.bet - payout;
      p.inPlay = false;
      if (result === 'blackjack') say(room, `${p.name} got Blackjack!`);
    }
    room.phase = 'results';
    clearTimer(room);
    if (s.timer) schedule(room, RESULTS_AUTO_MS, () => startBetting(room), true);
    broadcast(room);
  }

  // ---------- people ----------
  function removePerson(room, p) {
    if (p.dropTimer) clearTimeout(p.dropTimer);
    if (p.isHost) {
      for (const q of everyone(room)) send(q.ws, { t: 'closed', msg: 'The dealer left, so the table was closed.' });
      clearTimer(room);
      rooms.delete(room.code);
      return;
    }
    room.people.delete(p.id);
    if (p.inPlay && room.phase !== 'results') { room.houseNet += p.bet; p.inPlay = false; }
    say(room, `${p.name} left the table.`);
    if (room.phase === 'playing' && room.turnId === p.id) { room.turnId = null; nextTurn(room); }
    else if (room.phase === 'betting') { broadcast(room); checkAllReady(room); return; }
    broadcast(room);
  }

  function onClose(ws) {
    const { room, pid } = ws.ctx || {};
    if (!room) return;
    const p = room.people.get(pid);
    if (!p || p.ws !== ws) return;
    p.ws = null;
    p.connected = false;
    p.dropTimer = setTimeout(() => removePerson(room, p), ms(GRACE_MS));
    if (room.phase === 'playing' && room.turnId === p.id) act(room, p, 'stand');
    else if (room.phase === 'betting') checkAllReady(room);
    broadcast(room);
  }

  function attach(ws, room, p) {
    p.ws = ws;
    p.connected = true;
    if (p.dropTimer) { clearTimeout(p.dropTimer); p.dropTimer = null; }
    ws.ctx = { room, pid: p.id };
    send(ws, { t: 'joined', you: p.id, token: p.token, code: room.code, chat: room.chat });
  }

  function newPerson(room, name, isHost) {
    const taken = new Set(everyone(room).map((p) => p.name.toLowerCase()));
    let nm = cleanName(name) || (isHost ? 'Dealer' : 'Player');
    for (let i = 2; taken.has(nm.toLowerCase()); i++) nm = `${cleanName(name).slice(0, 11) || 'Player'} ${i}`;
    const s = room.settings;
    const used = new Set(players(room).map((p) => p.seat));
    let seat = -1;
    if (!isHost) for (let i = 0; i < MAX_SEATS; i++) if (!used.has(i)) { seat = i; break; }
    const p = {
      id: id(), token: randomBytes(8).toString('hex'), name: nm, isHost, seat,
      ws: null, connected: false, dropTimer: null,
      money: isHost ? 0 : s.startMoney, invested: isHost ? 0 : s.startMoney,
      cards: [], bet: 0, doubled: false, state: 'waiting', status: '', result: '', payout: 0, inPlay: false,
      lastChat: 0,
    };
    room.people.set(p.id, p);
    return p;
  }

  // ---------- messages ----------
  function handle(ws, m) {
    if (m.t === 'create') {
      if (ws.ctx?.room) return;
      const room = {
        code: newCode(), hostId: '', settings: sanitizeSettings(m.settings), people: new Map(),
        phase: 'lobby', round: 0, shoe: [], shoeTotal: 0, dealer: [], hole: false, turnId: null, order: [], turnIdx: -1,
        timer: null, deadline: 0, houseNet: 0, chat: [],
      };
      rooms.set(room.code, room);
      const host = newPerson(room, m.name, true);
      room.hostId = host.id;
      attach(ws, room, host);
      broadcast(room);
      return;
    }
    if (m.t === 'join') {
      if (ws.ctx?.room) return;
      const room = rooms.get(String(m.code || '').toUpperCase().trim());
      if (!room) return send(ws, { t: 'error', msg: 'No table with that code.' });
      if (players(room).length >= MAX_SEATS) return send(ws, { t: 'error', msg: 'That table is full (6 players).' });
      const p = newPerson(room, m.name, false);
      if (room.phase === 'betting') p.state = 'betting';
      attach(ws, room, p);
      say(room, `${p.name} sat down.`);
      broadcast(room);
      return;
    }
    if (m.t === 'resume') {
      if (ws.ctx?.room) return;
      const room = rooms.get(String(m.code || '').toUpperCase());
      const p = room && everyone(room).find((q) => q.token === m.token);
      if (!p) return send(ws, { t: 'error', msg: 'Could not rejoin: the table is gone.', fatal: true });
      if (p.ws && p.ws !== ws) { p.ws.ctx = null; p.ws.close(); }
      attach(ws, room, p);
      broadcast(room);
      return;
    }

    const { room, pid } = ws.ctx || {};
    if (!room) return;
    const p = room.people.get(pid);
    if (!p) return;
    const s = room.settings;
    const err = (msg) => send(ws, { t: 'error', msg });

    switch (m.t) {
      case 'chat': {
        const text = String(m.text ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 200);
        const now = Date.now();
        if (!text || now - p.lastChat < ms(400)) return;
        p.lastChat = now;
        const msg = { t: 'chat', from: p.id, name: p.name, dealer: p.isHost, text, ts: now };
        room.chat.push(msg);
        if (room.chat.length > 50) room.chat.shift();
        for (const q of everyone(room)) send(q.ws, msg);
        break;
      }
      case 'leave':
        ws.ctx = null;
        removePerson(room, p);
        if (!p.isHost) broadcast(room);
        break;
      case 'settings':
        if (!p.isHost || room.phase !== 'lobby') return err('Settings can only be changed in the lobby.');
        room.settings = sanitizeSettings(m.settings, s);
        broadcast(room);
        break;
      case 'start':
        if (!p.isHost || room.phase !== 'lobby') return;
        if (!players(room).length) return err('Wait for at least one player to join.');
        room.houseNet = 0;
        room.round = 0;
        room.shoe = [];
        for (const q of players(room)) { q.money = s.startMoney; q.invested = s.startMoney; }
        startBetting(room);
        break;
      case 'bet': {
        if (room.phase !== 'betting' || p.state !== 'betting') return;
        const amt = Math.round(Number(m.amount));
        if (!Number.isFinite(amt) || amt < s.minBet || amt > s.maxBet) return err(`Bet must be between ${s.minBet} and ${s.maxBet}.`);
        if (amt > p.money) return err('Not enough chips.');
        p.bet = amt;
        p.money -= amt;
        p.state = 'ready';
        broadcast(room);
        checkAllReady(room);
        break;
      }
      case 'deal':
        if (!p.isHost || room.phase !== 'betting') return;
        if (!players(room).some((q) => q.state === 'ready')) return err('No bets placed yet.');
        deal(room);
        break;
      case 'hit': case 'stand': case 'double':
        act(room, p, m.t);
        break;
      case 'next':
        if (!p.isHost || room.phase !== 'results') return;
        startBetting(room);
        break;
      case 'lobby':
        if (!p.isHost || !['results', 'betting'].includes(room.phase)) return;
        for (const q of players(room)) {
          if (q.inPlay) { q.money += q.bet; q.inPlay = false; } // refund unfinished bets
          q.cards = []; q.bet = 0; q.state = 'waiting'; q.status = ''; q.result = '';
        }
        room.dealer = []; room.hole = false; room.turnId = null;
        clearTimer(room);
        room.phase = 'lobby';
        broadcast(room);
        break;
      case 'refill': {
        if (!p.isHost) return;
        for (const q of players(room)) {
          if (q.money < s.minBet && q.state !== 'hand' && q.state !== 'ready') {
            q.money += s.startMoney;
            q.invested += s.startMoney;
            if (room.phase === 'betting') q.state = 'betting';
            else if (q.state === 'out') q.state = 'waiting';
          }
        }
        say(room, 'The dealer refilled broke players.');
        broadcast(room);
        break;
      }
      default:
    }
  }

  wss.on('connection', (ws) => {
    ws.ctx = null;
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });
    ws.on('message', (raw) => {
      let m;
      try { m = JSON.parse(raw); } catch { return; }
      if (!m || typeof m.t !== 'string') return;
      try { handle(ws, m); } catch (e) { console.error(e); }
    });
    ws.on('close', () => onClose(ws));
  });

  const hb = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) { ws.terminate(); continue; }
      ws.isAlive = false;
      ws.ping();
    }
  }, 25000);

  return () => {
    clearInterval(hb);
    for (const room of rooms.values()) {
      clearTimer(room);
      for (const p of everyone(room)) if (p.dropTimer) clearTimeout(p.dropTimer);
    }
  };
}
