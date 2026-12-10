import * as THREE from 'three';
import { createScene } from './scene.js';
import { sfx, toggleMute, isMuted, unlock } from './audio.js';
import { DECK_STYLES, previewCanvas } from './cards.js';

const $ = (id) => document.getElementById(id);
const mobile = matchMedia('(pointer: coarse)').matches || innerWidth < 760;
const scene = createScene($('c'), { mobile });
window.__bj = scene;
const money = (n) => `$${Math.round(n).toLocaleString('en-US')}`;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const DEFAULTS = { decks: 4, startMoney: 1000, minBet: 10, maxBet: 500, bjPays: '3:2', hitSoft17: false, doubleDown: true, timer: 30, table: 'green', deckStyle: 'classic' };
const FELT_CSS = { green: '#0f6b3a', blue: '#14407a', red: '#7a1522', black: '#1f2128' };
const CHIP_VALUES = [{ v: 5, c: '#c62828' }, { v: 10, c: '#1f63c8' }, { v: 25, c: '#1f8a3f' }, { v: 50, c: '#d98a1d' }, { v: 100, c: '#202226' }, { v: 500, c: '#7a3fb0' }];

// ---------- backdrop for the menu ----------
scene.sync({ settings: DEFAULTS, dealer: { cards: [] }, seats: [], hostId: '', turn: null, phase: 'lobby', round: 0 }, 'x');

// ---------- settings form ----------
function settingsForm(container, values, onChange) {
  const v = { ...DEFAULTS, ...values };
  container.innerHTML = `
    <div class="grid2">
      <label>Number of decks<select data-k="decks">${[1, 2, 4, 6, 8].map((n) => `<option value="${n}">${n} deck${n > 1 ? 's' : ''} (${n * 52} cards)</option>`).join('')}</select></label>
      <label>Starting chips<input data-k="startMoney" type="number" inputmode="numeric" min="100" step="100"></label>
      <label>Round timer<select data-k="timer"><option value="0">Off (no limit)</option><option value="15">15 sec</option><option value="30">30 sec</option><option value="60">60 sec</option></select></label>
      <label>Min bet<input data-k="minBet" type="number" inputmode="numeric" min="1"></label>
      <label>Max bet<input data-k="maxBet" type="number" inputmode="numeric" min="1"></label>
      <label>Blackjack pays<select data-k="bjPays"><option value="3:2">3 : 2</option><option value="6:5">6 : 5</option></select></label>
    </div>
    <label>Deck style</label>
    <div class="decks">${Object.entries(DECK_STYLES).map(([k, d]) => `<button type="button" class="dk" data-deck="${k}"><span class="pv"></span><span>${d.name}</span></button>`).join('')}</div>
    <label>Table style</label>
    <div class="swatches">${Object.entries(FELT_CSS).map(([k, c]) => `<button type="button" class="sw" data-table="${k}" style="background:${c}" title="${k}"></button>`).join('')}</div>
    <label class="check"><input data-k="hitSoft17" type="checkbox"> Dealer hits on soft 17</label>
    <label class="check"><input data-k="doubleDown" type="checkbox"> Allow double down</label>`;
  const get = () => {
    const out = {};
    container.querySelectorAll('[data-k]').forEach((el) => {
      out[el.dataset.k] = el.type === 'checkbox' ? el.checked : el.type === 'number' ? Number(el.value) : (el.tagName === 'SELECT' && /^\d+$/.test(el.value) ? Number(el.value) : el.value);
    });
    out.table = container.querySelector('.sw.on')?.dataset.table || 'green';
    out.deckStyle = container.querySelector('.dk.on')?.dataset.deck || 'classic';
    return out;
  };
  container.querySelectorAll('[data-k]').forEach((el) => {
    if (el.type === 'checkbox') el.checked = !!v[el.dataset.k]; else el.value = v[el.dataset.k];
    el.addEventListener('change', () => onChange?.(get()));
  });
  const pickSw = (t) => container.querySelectorAll('.sw').forEach((b) => b.classList.toggle('on', b.dataset.table === t));
  pickSw(v.table);
  const pickDk = (t) => container.querySelectorAll('.dk').forEach((b) => b.classList.toggle('on', b.dataset.deck === t));
  container.querySelectorAll('.dk').forEach((b) => { b.querySelector('.pv').appendChild(previewCanvas(b.dataset.deck)); b.addEventListener('click', () => { pickDk(b.dataset.deck); onChange?.(get()); }); });
  pickDk(v.deckStyle);
  container.querySelectorAll('.sw').forEach((b) => b.addEventListener('click', () => { pickSw(b.dataset.table); onChange?.(get()); }));
  return get;
}
const getCreateSettings = settingsForm($('createSettings'), DEFAULTS);

// ---------- connection ----------
let ws = null, you = null, state = null, session = null, leaving = false, retry = 0;
const saved = () => { try { return JSON.parse(sessionStorage.getItem('bj-session')); } catch { return null; } };

function connect(first) {
  const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`;
  ws = new WebSocket(url);
  ws.onopen = () => { retry = 0; first?.(); };
  ws.onmessage = (e) => onMsg(JSON.parse(e.data));
  ws.onclose = () => {
    if (leaving) return;
    const s = saved();
    if (!s) { if ($('menu').hidden === false) return; return; }
    toast('Connection lost. Reconnecting…');
    setTimeout(() => connect(() => send({ t: 'resume', code: s.code, token: s.token })), Math.min(4000, 800 + retry++ * 600));
  };
}
const send = (o) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); };

function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2800);
}

function onMsg(m) {
  if (m.t === 'joined') {
    you = m.you; session = { code: m.code, token: m.token };
    sessionStorage.setItem('bj-session', JSON.stringify(session));
    $('menu').hidden = true; $('hud').hidden = false;
    $('chatLog').innerHTML = ''; m.chat.forEach((c) => addChat(c, true));
    history.replaceState(null, '', `?room=${m.code}`);
  } else if (m.t === 'state') {
    onState(m);
  } else if (m.t === 'chat') {
    addChat(m);
  } else if (m.t === 'error') {
    if (m.fatal) { sessionStorage.removeItem('bj-session'); location.href = '/'; return; }
    $('menuErr').textContent = m.msg; toast(m.msg);
  } else if (m.t === 'closed') {
    sessionStorage.removeItem('bj-session'); leaving = true; toast(m.msg); setTimeout(() => { location.href = '/'; }, 2200);
  }
}

// ---------- menu ----------
$('tabCreate').onclick = () => { $('tabCreate').classList.add('on'); $('tabJoin').classList.remove('on'); $('createBox').hidden = false; $('joinBox').hidden = true; };
$('tabJoin').onclick = () => { $('tabJoin').classList.add('on'); $('tabCreate').classList.remove('on'); $('createBox').hidden = true; $('joinBox').hidden = false; };
$('nameIn').value = localStorage.getItem('bj-name') || '';
const qRoom = new URLSearchParams(location.search).get('room');
if (qRoom && !saved()) { $('codeIn').value = qRoom.toUpperCase().slice(0, 4); $('tabJoin').click(); }

function needName() {
  const n = $('nameIn').value.trim();
  if (!n) { $('menuErr').textContent = 'Pick a name first.'; $('nameIn').focus(); return null; }
  localStorage.setItem('bj-name', n); $('menuErr').textContent = ''; unlock(); return n;
}
$('createBtn').onclick = () => { const n = needName(); if (n) connect(() => send({ t: 'create', name: n, settings: getCreateSettings() })); };
$('joinBtn').onclick = () => {
  const n = needName(); if (!n) return;
  const code = $('codeIn').value.trim().toUpperCase();
  if (code.length !== 4) { $('menuErr').textContent = 'Room codes have 4 letters.'; return; }
  connect(() => send({ t: 'join', name: n, code }));
};
$('codeIn').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('joinBtn').click(); });
$('nameIn').addEventListener('keydown', (e) => { if (e.key === 'Enter') ($('joinBox').hidden ? $('createBtn') : $('joinBtn')).click(); });

// resume after a refresh
if (saved()) { const s = saved(); connect(() => send({ t: 'resume', code: s.code, token: s.token })); }

// ---------- game rendering ----------
let pending = 0, lastBet = 0, phaseKey = '', timer = { at: 0, total: 0, key: '', tick: -1 };
const labels = new Map();
let settingsFor = '', settingsTimer = null;
const announced = new Set();

function labelEl(key, kind) {
  let L = labels.get(key);
  if (!L) { const el = document.createElement('div'); $('labels').appendChild(el); L = { el, kind }; labels.set(key, L); }
  L.kind = kind;
  return L;
}

function onState(st) {
  const prev = state; state = st;
  const me = st.seats.find((s) => s.id === you);
  const isHost = st.hostId === you;
  scene.sync(st, you);
  $('codeTxt').textContent = st.code;
  $('roundTxt').textContent = st.round ? `Round ${st.round} · shoe ${Math.round((st.shoeLeft / st.shoeTotal) * 100)}%` : '';

  // timer bookkeeping
  const tkey = `${st.phase}|${st.turn}|${st.round}`;
  if (st.timeLeft > 0) {
    if (timer.key !== tkey || st.timeLeft > timer.total) timer.total = st.timeLeft;
    timer.key = tkey; timer.at = performance.now() + st.timeLeft;
  } else { timer.at = 0; timer.key = tkey; }

  // new round -> reset bet entry
  const pk = `${st.round}|${st.phase === 'betting'}`;
  if (pk !== phaseKey) { phaseKey = pk; pending = 0; }
  if (st.phase === 'betting' && me?.state === 'betting' && pending === 0 && lastBet) pending = clampBet(lastBet, st, me);
  if (st.phase === 'betting' && me?.state === 'ready') lastBet = me.bet;

  renderLobby(st, isHost);
  renderControls(st, me, isHost);
  renderBoard(st);
  renderLabels(st);
  announce(st, prev, me, isHost);
}

const clampBet = (v, st, me) => Math.max(0, Math.min(v, st.settings.maxBet, me ? me.money : v));

function renderLobby(st, isHost) {
  const lob = st.phase === 'lobby';
  $('lobby').hidden = !lob;
  if (!lob) return;
  $('lobbyCode').textContent = st.code;
  $('lobbyPlayers').innerHTML = st.seats.map((s) => `<span class="chip-tag ${s.isHost ? 'host' : ''}">${s.isHost ? '♛ ' : ''}${esc(s.name)}${s.isHost ? ' (host)' : ''}${s.connected ? '' : ' …'}</span>`).join('');
  const s = st.settings;
  if (isHost) {
    if (settingsFor !== st.code) {
      settingsFor = st.code;
      $('lobbySettings').innerHTML = '<details><summary>Table settings</summary><div id="lobbyForm"></div></details>';
      settingsForm($('lobbyForm'), s, (vals) => { clearTimeout(settingsTimer); settingsTimer = setTimeout(() => send({ t: 'settings', settings: vals }), 250); });
    }
  } else {
    settingsFor = '';
    $('lobbySettings').innerHTML = `<details><summary>Table settings</summary><div class="setlist">
      <span>Decks <b>${s.decks}</b></span><span>Start chips <b>${money(s.startMoney)}</b></span>
      <span>Bets <b>${money(s.minBet)}–${money(s.maxBet)}</b></span><span>Blackjack <b>${s.bjPays}</b></span>
      <span>Timer <b>${s.timer ? s.timer + 's' : 'off'}</b></span><span>Double <b>${s.doubleDown ? 'yes' : 'no'}</b></span>
      <span>Soft 17 <b>${s.hitSoft17 ? 'dealer hits' : 'dealer stands'}</b></span><span>Table <b>${s.table}</b></span>
      <span>Deck style <b>${DECK_STYLES[s.deckStyle]?.name || s.deckStyle}</b></span></div></details>`;
  }
  $('startBtn').hidden = !isHost; $('startBtn').disabled = st.seats.length < 2;
  $('lobbyHint').textContent = isHost ? (st.seats.length >= 2 ? 'Start when everyone is seated. Up to 6 players. The dealer is automated.' : 'Waiting for at least one more player to join…') : 'Waiting for the host to start the game…';
}

function renderControls(st, me, isHost) {
  const s = st.settings;
  // betting
  const betting = st.phase === 'betting' && me?.state === 'betting';
  $('betBox').hidden = !betting;
  if (betting) {
    $('betRange').textContent = `Bet ${money(s.minBet)} – ${money(s.maxBet)} · You have ${money(me.money)}`;
    $('betPending').textContent = money(pending);
    const chipsEl = $('chips');
    const vals = CHIP_VALUES.filter((c) => c.v <= s.maxBet);
    if (!vals.length || vals[0].v > s.minBet) vals.unshift({ v: s.minBet, c: '#555' });
    chipsEl.innerHTML = vals.map((c) => `<button class="chipbtn" style="--c:${c.c}" data-v="${c.v}" ${pending + c.v > Math.min(s.maxBet, me.money) ? 'disabled' : ''}>${c.v}</button>`).join('');
    chipsEl.querySelectorAll('button').forEach((b) => b.onclick = () => { pending = clampBet(pending + Number(b.dataset.v), st, me); sfx.chip(); renderControls(st, me, isHost); });
    $('betGo').disabled = pending < s.minBet || pending > me.money;
    $('betGo').textContent = pending >= s.minBet ? `Place bet ${money(pending)}` : `Min bet ${money(s.minBet)}`;
  }
  // insurance (dealer shows an Ace)
  const insuring = st.phase === 'insurance' && me?.state === 'hand' && me.insChoice === null;
  $('insBox').hidden = !insuring;
  if (insuring) { $('insTxt').textContent = `Dealer shows an Ace. Insurance costs ${money(me.insCost)} and pays 2 : 1 if the dealer has Blackjack.`; $('insYes').textContent = `Insure ${money(me.insCost)}`; }
  // hit / stand / double / split
  const myTurn = st.phase === 'playing' && st.turn === you && me;
  $('actBox').hidden = !myTurn;
  if (myTurn) {
    $('dblBtn').hidden = !s.doubleDown; $('dblBtn').disabled = !me.canDouble;
    $('splitBtn').disabled = !me.canSplit;
  }
  // host bar
  const readyN = st.seats.filter((x) => x.state === 'ready').length;
  const anyBroke = st.seats.some((x) => x.money < s.minBet && !['hand', 'ready'].includes(x.state));
  $('dealBtn').hidden = !(isHost && st.phase === 'betting'); $('dealBtn').disabled = !readyN;
  $('nextBtn').hidden = !(isHost && st.phase === 'results');
  $('refillBtn').hidden = !(isHost && anyBroke && ['betting', 'results'].includes(st.phase));
  $('lobbyBtn').hidden = !(isHost && ['betting', 'results'].includes(st.phase));
  $('hostBox').hidden = $('dealBtn').hidden && $('nextBtn').hidden && $('refillBtn').hidden && $('lobbyBtn').hidden;

  // status line
  const cur = st.seats.find((x) => x.id === st.turn);
  const waiting = st.seats.filter((x) => x.state === 'betting' && x.connected).length;
  let txt = '';
  if (st.phase === 'betting') {
    if (me?.state === 'ready') txt = `Bet ${money(me.bet)} placed${waiting ? ` · waiting for ${waiting} more` : ''}`;
    else if (me?.state === 'out') txt = 'You are out of chips.' + (isHost ? ' Use Refill.' : ' Ask the host to refill.');
    else if (me?.state === 'betting') txt = 'Place your bet';
    if (!st.seats.some((x) => x.state === 'betting' || x.state === 'ready')) txt = isHost ? 'Everyone is broke. Refill or go back to the lobby.' : 'Everyone is out of chips. Waiting for the host.';
  } else if (st.phase === 'dealing') txt = 'Dealing…';
  else if (st.phase === 'insurance') txt = insuring ? 'Insurance?' : 'Waiting for insurance decisions…';
  else if (st.phase === 'playing') txt = cur ? (cur.id === you ? 'Your turn' : `${cur.name} is deciding…`) : '';
  else if (st.phase === 'dealer') txt = 'Dealer plays…';
  else if (st.phase === 'results') {
    if (me?.outcome) {
      const n = me.roundNet;
      txt = { blackjack: `Blackjack! +${money(n)}`, win: `You win +${money(n)}`, push: 'Push: bet returned', lose: `Dealer wins. −${money(-n)}`, bust: `Bust. −${money(-n)}` }[me.outcome];
    } else txt = 'Round over';
  }
  $('status').textContent = txt;
}

function renderBoard(st) {
  const rows = st.seats.map((s) => `<div class="brow ${s.id === you ? 'me' : ''} ${s.connected ? '' : 'off'}"><span class="n">${s.isHost ? '♛ ' : ''}${esc(s.name)}</span><span>${money(s.money)} <span class="${s.net >= 0 ? 'pos' : 'neg'}">${s.net >= 0 ? '+' : '−'}${money(Math.abs(s.net))}</span></span></div>`).join('');
  $('board').innerHTML = `<h3>Players</h3>${rows || '<div class="muted">No players yet</div>'}<div class="brow"><span class="n">Dealer (house)</span><span class="${st.houseNet >= 0 ? 'pos' : 'neg'}">${st.houseNet >= 0 ? '+' : '−'}${money(Math.abs(st.houseNet))}</span></div>`;
}

const RES = { blackjack: ['BLACKJACK', 'win'], win: ['WIN', 'win'], push: ['PUSH', ''], lose: ['LOSE', 'lose'], bust: ['BUST', 'lose'] };
const totText = (h) => (h.soft && h.status === 'playing' && h.total < 21 ? `${h.total - 10}/${h.total}` : `${h.total}`);

function renderLabels(st) {
  const used = new Set();
  for (const s of st.seats) {
    const nk = `${s.id}:name`; used.add(nk);
    const L = labelEl(nk, 'name'); L.seat = s.seat;
    L.el.className = `lbl ${s.id === you ? 'me' : ''} ${st.turn === s.id ? 'turn' : ''} ${s.connected ? '' : 'off'}`;
    L.el.innerHTML = `<span class="nm">${s.isHost ? '♛ ' : ''}${esc(s.name)}</span><span class="mn">${money(s.money)}${s.bet && !scene.isCompact() ? ` · bet ${money(s.bet)}` : ''}</span>`;
    s.hands.forEach((h, i) => {
      const hk = `${s.id}:h${i}`; used.add(hk);
      const H = labelEl(hk, 'hand'); H.seat = s.seat; H.h = i; H.n = s.hands.length;
      const r = st.phase === 'results' && RES[h.result];
      const active = st.turn === s.id && s.activeHand === i && s.hands.length > 1;
      H.el.className = `lbl hand ${active ? 'active' : ''}`;
      H.el.innerHTML = h.cards.length >= 1 && st.phase !== 'betting' ? `<span class="tot ${h.total > 21 ? 'bust' : h.status === 'blackjack' ? 'bj' : ''}">${totText(h)}</span>${h.doubled ? '<b class="x2">×2</b>' : ''}${r ? `<span class="st ${r[1]}">${r[0]}</span>` : h.status === 'blackjack' ? '<span class="st win">BLACKJACK</span>' : h.status === 'stand' && st.phase === 'playing' ? '<span class="st">STAND</span>' : ''}` : '';
    });
  }
  const dc = st.dealer.cards;
  used.add('dealer:name'); used.add('dealer:hand');
  const DN = labelEl('dealer:name', 'dealer'); DN.el.className = 'lbl dealer';
  DN.el.innerHTML = '<span class="nm">♠ Dealer</span>';
  const DH = labelEl('dealer:hand', 'dealerhand'); DH.el.className = 'lbl hand';
  DH.el.innerHTML = dc.length ? `<span class="tot ${st.dealer.total > 21 ? 'bust' : ''}">${st.dealer.total}${dc.includes(null) ? '+' : ''}</span>` : '';
  for (const [k, L] of [...labels]) if (!used.has(k)) { L.el.remove(); labels.delete(k); }
}

scene.onFrame(() => {
  const c = scene.isCompact();
  for (const L of labels.values()) {
    let a, dy = '0';
    if (L.kind === 'dealer') { a = scene.dealerLabel(); dy = '-110%'; }
    else if (L.kind === 'dealerhand') { a = scene.dealerHandAnchor(); dy = '-100%'; }
    else if (L.kind === 'hand') { a = scene.handAnchor(L.seat, L.h, L.n); dy = '-100%'; }
    else a = scene.seatLabel(L.seat);
    const p = scene.toScreen(a);
    L.el.style.transform = `translate(${p.x}px, ${p.y - (L.kind === 'hand' ? (c ? 4 : 8) : 0)}px) translate(-50%, ${dy})`;
    L.el.style.display = p.front ? '' : 'none';
  }
  // timer bar
  const wrap = $('timerWrap');
  if (timer.at && state) {
    const left = Math.max(0, timer.at - performance.now());
    wrap.hidden = false;
    $('timerBar').style.transform = `scaleX(${Math.min(1, left / (timer.total || 1))})`;
    const sec = Math.ceil(left / 1000);
    $('timerTxt').textContent = `${sec}s`;
    $('timerBar').classList.toggle('low', sec <= 5);
    const mine = state.seats.find((x) => x.id === you);
    if (sec <= 5 && sec !== timer.tick && sec > 0 && (state.turn === you || (state.phase === 'betting' && mine?.state === 'betting') || (state.phase === 'insurance' && mine?.insChoice === null))) sfx.tick();
    timer.tick = sec;
  } else wrap.hidden = true;
});

// ---------- banners, floaters, sounds ----------
function banner(text, ms = 1800) {
  const b = $('banner'); b.textContent = text; b.classList.add('show');
  clearTimeout(banner.t); banner.t = setTimeout(() => b.classList.remove('show'), ms);
}
function floater(seatIdx, text, cls) {
  const p = scene.toScreen(scene.seatHand(seatIdx));
  const d = document.createElement('div'); d.className = `float ${cls}`; d.textContent = text;
  d.style.left = `${p.x}px`; d.style.top = `${p.y - 30}px`; $('floaters').appendChild(d); setTimeout(() => d.remove(), 1900);
}
function announce(st, prev, me) {
  if (st.phase === 'playing' && st.turn === you && prev?.turn !== you) { sfx.turn(); banner('Your turn', 1100); }
  if (st.phase === 'betting' && prev?.phase !== 'betting' && me?.state === 'betting') banner('Place your bets', 1400);
  if (st.phase === 'insurance' && prev?.phase !== 'insurance') banner('Insurance?', 1400);
  if (st.phase === 'results') {
    for (const s of st.seats) {
      const key = `${st.round}:${s.id}`;
      if (!s.outcome || announced.has(key)) continue;
      announced.add(key);
      const net = s.roundNet;
      floater(s.seat, net > 0 ? `+${money(net)}` : net < 0 ? `−${money(-net)}` : 'Push', net > 0 ? 'win' : net < 0 ? 'lose' : 'push');
      if (s.id === you) {
        if (s.outcome === 'blackjack') { sfx.bj(); banner('BLACKJACK!'); }
        else if (s.outcome === 'win') { sfx.win(); banner('You win!'); }
        else if (s.outcome === 'push') banner('Push');
        else { sfx.lose(); banner(s.outcome === 'bust' ? 'Bust!' : 'Dealer wins'); }
      }
    }
  }
}

// ---------- chat ----------
let unread = 0;
function addChat(m, quiet) {
  const el = document.createElement('div');
  el.className = `msg ${m.system ? 'sys' : ''} ${m.host ? 'dealer' : ''}`;
  el.innerHTML = m.system ? esc(m.text) : `<b>${esc(m.name)}</b> ${esc(m.text)}`;
  const log = $('chatLog'); const stick = log.scrollTop + log.clientHeight >= log.scrollHeight - 30;
  log.appendChild(el); if (stick) log.scrollTop = log.scrollHeight;
  while (log.children.length > 80) log.firstChild.remove();
  if (quiet) return;
  if (m.from !== you && !m.system) {
    sfx.chat();
    if ($('chat').classList.contains('closed')) { unread++; $('chatBadge').textContent = unread; $('chatBadge').hidden = false; }
  }
}
$('chatBtn').onclick = () => { $('chat').classList.remove('closed'); unread = 0; $('chatBadge').hidden = true; setTimeout(() => $('chatIn').focus(), 260); $('chatLog').scrollTop = 1e6; };
$('chatClose').onclick = () => $('chat').classList.add('closed');
if (mobile) $('chat').classList.add('closed');
$('chatForm').onsubmit = (e) => { e.preventDefault(); const t = $('chatIn').value.trim(); if (t) send({ t: 'chat', text: t }); $('chatIn').value = ''; };

// ---------- buttons ----------
$('betClear').onclick = () => { pending = 0; renderControls(state, state.seats.find((s) => s.id === you), state.hostId === you); };
$('splitBtn').onclick = () => send({ t: 'split' });
$('insYes').onclick = () => send({ t: 'insurance', take: true });
$('insNo').onclick = () => send({ t: 'insurance', take: false });
$('betGo').onclick = () => { if (pending) { send({ t: 'bet', amount: pending }); lastBet = pending; } };
$('hitBtn').onclick = () => send({ t: 'hit' });
$('standBtn').onclick = () => send({ t: 'stand' });
$('dblBtn').onclick = () => send({ t: 'double' });
$('startBtn').onclick = () => { unlock(); send({ t: 'start' }); };
$('dealBtn').onclick = () => send({ t: 'deal' });
$('nextBtn').onclick = () => send({ t: 'next' });
$('refillBtn').onclick = () => send({ t: 'refill' });
$('lobbyBtn').onclick = () => send({ t: 'lobby' });
$('camBtn').onclick = () => scene.resetCamera();
$('board').hidden = mobile;
$('boardBtn').onclick = () => { $('board').hidden = !$('board').hidden; };
$('soundBtn').onclick = () => { $('soundBtn').textContent = toggleMute() ? '🔇' : '🔊'; };
$('soundBtn').textContent = isMuted() ? '🔇' : '🔊';
$('leaveBtn').onclick = () => {
  if (!confirm(state && state.hostId === you ? 'Leaving closes the table for everyone. Leave?' : 'Leave this table?')) return;
  leaving = true; send({ t: 'leave' }); sessionStorage.removeItem('bj-session'); setTimeout(() => { location.href = '/'; }, 150);
};
async function copyLink() {
  const url = `${location.origin}/?room=${state.code}`;
  try { await navigator.clipboard.writeText(url); toast('Invite link copied'); } catch { prompt('Copy this invite link:', url); }
}
$('codeBtn').onclick = copyLink; $('linkBtn').onclick = copyLink;
addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || !state || $('actBox').hidden) return;
  const k = e.key.toLowerCase();
  if (k === 'h') send({ t: 'hit' }); else if (k === 's') send({ t: 'stand' }); else if (k === 'd' && !$('dblBtn').disabled) send({ t: 'double' }); else if (k === 'p' && !$('splitBtn').disabled) send({ t: 'split' });
});
addEventListener('pointerdown', unlock, { once: true });
