import { randomBytes } from 'node:crypto';
import { makeShoe, handValue, isBlackjack, dealerShouldHit, settleHand, canSplitPair } from './blackjack.js';

export const MAX_SEATS = 6; // everyone at the table, host included; the dealer is automated
const MAX_HANDS = 4; // a player can split up to 4 hands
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
  return s;
}

const cleanName = (n) => String(n ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 14);
const id = () => randomBytes(4).toString('hex');
const newHand = (cards = [], bet = 0) => ({ cards, bet, doubled: false, split: false, aceSplit: false, status: 'playing', result: '', payout: 0 });
const stake = (p) => p.hands.reduce((a, h) => a + h.bet, 0) + p.ins;
const insCost = (p) => Math.floor((p.hands[0]?.bet || 0) / 2);

export function attachGame(wss, options = {}) {
  const speed = options.speed ?? 1; // tests use a small number to run fast
  const rng = options.rng || Math.random;
  const mkShoe = options.makeShoe || makeShoe; // tests can inject a fixed card order
  const ms = (n) => Math.max(1, Math.round(n * speed));
  const rooms = new Map();

  const send = (ws, obj) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj)); };
  const everyone = (room) => [...room.people.values()];
  const players = (room) => everyone(room).sort((a, b) => a.seat - b.seat);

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
  function seatView(room, p) {
    const s = room.settings;
    const active = p.hands[p.activeHand];
    const myTurn = room.phase === 'playing' && room.turnId === p.id && active && active.status === 'playing';
    const hands = p.hands.map((h) => ({
      cards: h.cards, bet: h.bet, total: handValue(h.cards).total, soft: handValue(h.cards).soft,
      status: h.status, result: h.result, payout: h.payout, doubled: h.doubled, split: h.split,
    }));
    const settled = room.phase === 'results' && p.state === 'hand';
    const roundNet = settled ? p.hands.reduce((a, h) => a + h.payout - h.bet, 0) + p.insPayout - p.ins : 0;
    let outcome = '';
    if (settled) {
      if (roundNet > 0) outcome = p.hands.some((h) => h.result === 'blackjack') ? 'blackjack' : 'win';
      else if (roundNet < 0) outcome = p.hands.every((h) => h.result === 'bust') ? 'bust' : 'lose';
      else outcome = 'push';
    }
    return {
      id: p.id, name: p.name, seat: p.seat, isHost: p.isHost,
      money: p.money,
      net: p.money + (p.inPlay || p.state === 'ready' ? stake(p) : 0) - p.invested,
      bet: p.hands.reduce((a, h) => a + h.bet, 0),
      hands, activeHand: p.activeHand,
      state: p.state, connected: p.connected,
      ins: p.ins, insChoice: p.insChoice, insCost: insCost(p),
      canDouble: !!(myTurn && s.doubleDown && active.cards.length === 2 && !active.aceSplit && p.money >= active.bet),
      canSplit: !!(myTurn && active.cards.length === 2 && !active.aceSplit && p.hands.length < MAX_HANDS && canSplitPair(active.cards) && p.money >= active.bet),
      roundNet, outcome,
    };
  }

  function view(room) {
    const shown = room.dealer.filter((c, i) => !(i === 1 && room.hole));
    return {
      t: 'state',
      code: room.code,
      hostId: room.hostId,
      phase: room.phase,
      round: room.round,
      settings: room.settings,
      timeLeft: room.deadline ? Math.max(0, room.deadline - Date.now()) : 0,
      turn: room.turnId,
      shoeLeft: room.shoe.length,
      shoeTotal: room.shoeTotal,
      houseNet: room.houseNet,
      dealer: { cards: room.dealer.map((c, i) => (i === 1 && room.hole ? null : c)), total: handValue(shown).total, soft: handValue(shown).soft },
      seats: players(room).map((p) => seatView(room, p)),
      hostName: room.people.get(room.hostId)?.name || '',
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
      room.shoe = mkShoe(room.settings.decks, rng);
      room.shoeTotal = room.shoe.length;
    }
    return room.shoe.pop();
  };

  function resetPlayer(p) {
    p.hands = [];
    p.activeHand = 0;
    p.ins = 0; p.insChoice = null; p.insPayout = 0;
    p.inPlay = false;
  }

  function startBetting(room) {
    const s = room.settings;
    room.round++;
    if (!room.shoe.length || room.shoe.length < room.shoeTotal * 0.25) {
      room.shoe = mkShoe(s.decks, rng);
      room.shoeTotal = room.shoe.length;
      if (room.round > 1) say(room, 'The dealer shuffled a fresh shoe.');
    }
    room.dealer = [];
    room.hole = false;
    room.turnId = null;
    room.order = [];
    for (const p of players(room)) {
      resetPlayer(p);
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
    for (const p of bettors) { p.hands = [newHand([], p.pendingBet)]; p.state = 'hand'; p.inPlay = true; }
    // standard deal: every player 2 face-up cards, dealer 1 up + 1 down
    for (let pass = 0; pass < 2; pass++) {
      for (const p of bettors) p.hands[0].cards.push(draw(room));
      room.dealer.push(draw(room));
    }
    room.hole = true;
    broadcast(room);
    schedule(room, ms(900 + 330 * (bettors.length * 2 + 2)), () => afterDeal(room));
  }

  function afterDeal(room) {
    for (const p of players(room)) {
      if (p.state === 'hand' && isBlackjack(p.hands[0].cards)) p.hands[0].status = 'blackjack';
    }
    const up = room.dealer[0];
    if (up.r === 'A') { // dealer shows an Ace: offer insurance
      room.phase = 'insurance';
      for (const p of players(room)) {
        if (p.state !== 'hand') continue;
        p.insChoice = insCost(p) >= 1 && p.money >= insCost(p) && p.connected ? null : 'no';
      }
      const s = room.settings;
      clearTimer(room);
      if (s.timer) schedule(room, s.timer * 1000, () => resolveInsurance(room), true);
      broadcast(room);
      checkInsuranceDone(room);
      return;
    }
    if (handValue([up]).total === 10 && isBlackjack(room.dealer)) { dealerBlackjack(room); return; }
    startTurns(room);
  }

  function checkInsuranceDone(room) {
    if (room.phase !== 'insurance') return;
    const open = players(room).filter((p) => p.state === 'hand' && p.insChoice === null && p.connected);
    if (!open.length) schedule(room, ms(700), () => resolveInsurance(room));
  }

  function resolveInsurance(room) {
    if (room.phase !== 'insurance') return;
    for (const p of players(room)) if (p.state === 'hand' && p.insChoice === null) p.insChoice = 'no';
    if (isBlackjack(room.dealer)) { dealerBlackjack(room); return; }
    for (const p of players(room)) if (p.ins) room.houseNet += p.ins; // insurance lost
    if (players(room).some((p) => p.ins)) say(room, 'Dealer does not have Blackjack: insurance bets lose.');
    startTurns(room);
  }

  function dealerBlackjack(room) {
    room.phase = 'dealer';
    room.hole = false;
    for (const p of players(room)) {
      if (p.ins) { p.insPayout = p.ins * 3; p.money += p.insPayout; room.houseNet -= p.ins * 2; }
    }
    say(room, 'Dealer has Blackjack!');
    broadcast(room);
    schedule(room, ms(1300), () => finishRound(room));
  }

  function startTurns(room) {
    room.phase = 'playing';
    room.turnIdx = -1;
    nextTurn(room);
  }

  function nextTurn(room) {
    clearTimer(room);
    while (++room.turnIdx < room.order.length) {
      const p = room.people.get(room.order[room.turnIdx]);
      if (!p || p.state !== 'hand') continue;
      const first = p.hands.findIndex((h) => h.status === 'playing');
      if (first < 0) continue;
      if (!p.connected) { p.hands.forEach((h) => { if (h.status === 'playing') h.status = 'stand'; }); continue; }
      p.activeHand = first;
      room.turnId = p.id;
      armTurnTimer(room, p);
      broadcast(room);
      return;
    }
    room.turnId = null;
    dealerPlay(room);
  }

  function armTurnTimer(room, p) {
    if (room.settings.timer) schedule(room, room.settings.timer * 1000, () => act(room, p, 'stand'), true);
  }

  // After a hand finishes: move to the player's next hand, or on to the next player.
  function afterHand(room, p) {
    for (let i = p.activeHand + 1; i < p.hands.length; i++) {
      const h = p.hands[i];
      if (h.status === 'playing' && handValue(h.cards).total === 21) h.status = 'stand';
      if (h.status === 'playing') {
        p.activeHand = i;
        broadcast(room);
        schedule(room, ms(700), () => { armTurnTimer(room, p); broadcast(room); });
        return;
      }
    }
    room.turnId = null;
    broadcast(room);
    schedule(room, ms(800), () => nextTurn(room));
  }

  function act(room, p, action) {
    if (room.phase !== 'playing' || room.turnId !== p.id) return;
    const s = room.settings;
    const h = p.hands[p.activeHand];
    if (!h || h.status !== 'playing') return;

    if (action === 'hit') {
      h.cards.push(draw(room));
    } else if (action === 'double') {
      if (!s.doubleDown || h.cards.length !== 2 || h.aceSplit || p.money < h.bet) return;
      p.money -= h.bet; h.bet *= 2; h.doubled = true;
      h.cards.push(draw(room));
      h.status = 'stand';
    } else if (action === 'split') {
      if (h.cards.length !== 2 || h.aceSplit || p.hands.length >= MAX_HANDS || !canSplitPair(h.cards) || p.money < h.bet) return;
      p.money -= h.bet;
      const second = newHand([h.cards.pop()], h.bet);
      h.split = second.split = true;
      h.cards.push(draw(room)); second.cards.push(draw(room));
      if (h.cards[0].r === 'A') { h.aceSplit = second.aceSplit = true; h.status = second.status = 'stand'; } // one card on each ace
      p.hands.splice(p.activeHand + 1, 0, second);
    } else if (action !== 'stand') return;
    else h.status = 'stand';

    const total = handValue(h.cards).total;
    if (total > 21) h.status = 'bust';
    else if (total === 21 && h.status === 'playing') h.status = 'stand';
    broadcast(room);
    if (h.status !== 'playing') afterHand(room, p);
    else armTurnTimer(room, p);
  }

  function dealerPlay(room) {
    room.phase = 'dealer';
    room.hole = false;
    broadcast(room);
    const live = players(room).some((p) => p.state === 'hand' && p.hands.some((h) => !['bust', 'blackjack'].includes(h.status)));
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
      for (const h of p.hands) {
        const { result, payout } = settleHand(h.cards, h.bet, room.dealer, s.bjPays, !h.split);
        h.result = result; h.payout = payout;
        p.money += payout;
        room.houseNet += h.bet - payout;
      }
      p.inPlay = false;
      if (p.hands.some((h) => h.result === 'blackjack')) say(room, `${p.name} got Blackjack!`);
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
      for (const q of everyone(room)) send(q.ws, { t: 'closed', msg: 'The host left, so the table was closed.' });
      clearTimer(room);
      rooms.delete(room.code);
      return;
    }
    room.people.delete(p.id);
    if (p.inPlay && room.phase !== 'results') { room.houseNet += stake(p); p.inPlay = false; }
    say(room, `${p.name} left the table.`);
    if (room.phase === 'playing' && room.turnId === p.id) { room.turnId = null; nextTurn(room); }
    else if (room.phase === 'betting') { broadcast(room); checkAllReady(room); return; }
    else if (room.phase === 'insurance') { broadcast(room); checkInsuranceDone(room); return; }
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
    else if (room.phase === 'insurance') checkInsuranceDone(room);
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
    let nm = cleanName(name) || 'Player';
    for (let i = 2; taken.has(nm.toLowerCase()); i++) nm = `${cleanName(name).slice(0, 11) || 'Player'} ${i}`;
    const s = room.settings;
    const used = new Set(players(room).map((p) => p.seat));
    let seat = 0;
    while (used.has(seat)) seat++;
    const p = {
      id: id(), token: randomBytes(8).toString('hex'), name: nm, isHost, seat,
      ws: null, connected: false, dropTimer: null,
      money: s.startMoney, invested: s.startMoney,
      state: 'waiting', pendingBet: 0, hands: [], activeHand: 0, ins: 0, insChoice: null, insPayout: 0, inPlay: false,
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
        const msg = { t: 'chat', from: p.id, name: p.name, host: p.isHost, text, ts: now };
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
        for (const q of players(room)) { q.money = room.settings.startMoney; q.invested = room.settings.startMoney; }
        broadcast(room);
        break;
      case 'start':
        if (!p.isHost || room.phase !== 'lobby') return;
        if (players(room).length < 2) return err('You need at least 2 players to start.');
        room.houseNet = 0;
        room.round = 0;
        room.shoe = [];
        for (const q of players(room)) { q.money = s.startMoney; q.invested = s.startMoney; resetPlayer(q); }
        startBetting(room);
        break;
      case 'bet': {
        if (room.phase !== 'betting' || p.state !== 'betting') return;
        const amt = Math.round(Number(m.amount));
        if (!Number.isFinite(amt) || amt < s.minBet || amt > s.maxBet) return err(`Bet must be between ${s.minBet} and ${s.maxBet}.`);
        if (amt > p.money) return err('Not enough chips.');
        p.pendingBet = amt;
        p.hands = [newHand([], amt)]; // shown as the bet on the table until the deal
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
      case 'insurance': {
        if (room.phase !== 'insurance' || p.state !== 'hand' || p.insChoice !== null) return;
        const cost = insCost(p);
        if (m.take && p.money >= cost && cost >= 1) { p.money -= cost; p.ins = cost; p.insChoice = 'yes'; }
        else p.insChoice = 'no';
        broadcast(room);
        checkInsuranceDone(room);
        break;
      }
      case 'hit': case 'stand': case 'double': case 'split':
        act(room, p, m.t);
        break;
      case 'next':
        if (!p.isHost || room.phase !== 'results') return;
        startBetting(room);
        break;
      case 'lobby':
        if (!p.isHost || !['results', 'betting'].includes(room.phase)) return;
        for (const q of players(room)) {
          if (q.inPlay || q.state === 'ready') q.money += stake(q); // refund unfinished bets
          resetPlayer(q);
          q.state = 'waiting';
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
        say(room, 'The host refilled broke players.');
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
