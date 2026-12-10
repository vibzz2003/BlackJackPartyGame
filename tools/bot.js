// Dev helper: join a table as a simple bot player.  node tools/bot.js CODE [name] [port]
import WebSocket from 'ws';
const [code, name = 'Bot', port = 3000] = process.argv.slice(2);
const ws = new WebSocket(`ws://localhost:${port}`);
let me = null, lastBetRound = 0;
const send = (o) => ws.send(JSON.stringify(o));
ws.on('open', () => send({ t: 'join', code, name }));
ws.on('message', (raw) => {
  const m = JSON.parse(raw);
  if (m.t === 'joined') { me = m.you; setTimeout(() => send({ t: 'chat', text: 'Hi, I am a bot!' }), 500); }
  if (m.t === 'error') console.log('error', m.msg);
  if (m.t !== 'state') return;
  const s = m.seats.find((x) => x.id === me);
  if (!s) return;
  if (m.phase === 'betting' && s.state === 'betting' && lastBetRound !== m.round) {
    lastBetRound = m.round; setTimeout(() => send({ t: 'bet', amount: Math.min(50, m.settings.maxBet) }), 800);
  }
  if (m.phase === 'insurance' && s.insChoice === null) setTimeout(() => send({ t: 'insurance', take: false }), 600);
  if (m.phase === 'playing' && m.turn === me) {
    const h = s.hands[s.activeHand];
    setTimeout(() => send({ t: s.canSplit && h.cards[0].r === 'A' ? 'split' : h.total < 16 ? 'hit' : 'stand' }), 1200);
  }
});
