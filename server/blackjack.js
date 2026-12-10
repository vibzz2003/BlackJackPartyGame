// Pure Blackjack rules: no networking, easy to test.
export const SUITS = ['S', 'H', 'D', 'C'];
export const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];

export function makeShoe(decks, rng = Math.random) {
  const cards = [];
  for (let d = 0; d < decks; d++) for (const s of SUITS) for (const r of RANKS) cards.push({ r, s });
  for (let i = cards.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  return cards;
}

export function handValue(cards) {
  let total = 0;
  let aces = 0;
  for (const c of cards) {
    if (!c) continue;
    if (c.r === 'A') { aces++; total += 11; }
    else if (['10', 'J', 'Q', 'K'].includes(c.r)) total += 10;
    else total += Number(c.r);
  }
  while (total > 21 && aces > 0) { total -= 10; aces--; }
  return { total, soft: aces > 0 };
}

export const cardValue = (c) => (c.r === 'A' ? 11 : ['10', 'J', 'Q', 'K'].includes(c.r) ? 10 : Number(c.r));
// Two cards may be split when they have the same value (any two ten-value cards, or a pair of aces)
export const canSplitPair = (cards) => cards.length === 2 && cardValue(cards[0]) === cardValue(cards[1]);

export const isBlackjack = (cards) => cards.length === 2 && handValue(cards).total === 21;

export function dealerShouldHit(cards, hitSoft17) {
  const { total, soft } = handValue(cards);
  if (total < 17) return true;
  return total === 17 && soft && hitSoft17;
}

// Returns { result, payout }: payout is the money handed back (stake included).
// natural=false for hands made by splitting: 21 on two cards there is just 21, not a blackjack.
export function settleHand(cards, bet, dealerCards, bjPays, natural = true) {
  const pv = handValue(cards).total;
  const dv = handValue(dealerCards).total;
  const pbj = natural && isBlackjack(cards);
  const dbj = isBlackjack(dealerCards);
  if (pv > 21) return { result: 'bust', payout: 0 };
  if (pbj && dbj) return { result: 'push', payout: bet };
  if (pbj) {
    const ratio = bjPays === '6:5' ? 1.2 : 1.5;
    return { result: 'blackjack', payout: bet + Math.floor(bet * ratio) };
  }
  if (dbj) return { result: 'lose', payout: 0 };
  if (dv > 21 || pv > dv) return { result: 'win', payout: bet * 2 };
  if (pv === dv) return { result: 'push', payout: bet };
  return { result: 'lose', payout: 0 };
}
