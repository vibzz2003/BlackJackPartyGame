import test from 'node:test';
import assert from 'node:assert/strict';
import { handValue, isBlackjack, settleHand, dealerShouldHit, makeShoe } from '../server/blackjack.js';

const C = (...rs) => rs.map((r) => ({ r, s: 'S' }));

test('hand values handle aces', () => {
  assert.deepEqual(handValue(C('A', 'K')), { total: 21, soft: true });
  assert.equal(handValue(C('A', 'A', '9')).total, 21);
  assert.equal(handValue(C('A', '9', '5')).total, 15);
  assert.equal(handValue(C('K', 'Q', '5')).total, 25);
});

test('blackjack detection', () => {
  assert.ok(isBlackjack(C('A', 'K')));
  assert.ok(!isBlackjack(C('7', '7', '7')));
});

test('settlement', () => {
  assert.deepEqual(settleHand(C('A', 'K'), 100, C('10', '9'), '3:2'), { result: 'blackjack', payout: 250 });
  assert.deepEqual(settleHand(C('A', 'K'), 100, C('10', '9'), '6:5'), { result: 'blackjack', payout: 220 });
  assert.equal(settleHand(C('A', 'K'), 100, C('A', 'Q'), '3:2').result, 'push');
  assert.equal(settleHand(C('10', '9'), 50, C('A', 'Q'), '3:2').result, 'lose');
  assert.equal(settleHand(C('K', 'Q', '5'), 50, C('10', '6'), '3:2').result, 'bust');
  assert.deepEqual(settleHand(C('10', '9'), 50, C('10', '6', '9'), '3:2'), { result: 'win', payout: 100 });
  assert.equal(settleHand(C('10', '8'), 50, C('10', '8'), '3:2').payout, 50);
});

test('dealer rules incl. soft 17', () => {
  assert.ok(dealerShouldHit(C('10', '6'), false));
  assert.ok(!dealerShouldHit(C('10', '7'), true));
  assert.ok(!dealerShouldHit(C('A', '6'), false));
  assert.ok(dealerShouldHit(C('A', '6'), true));
});

test('shoe has right size', () => {
  assert.equal(makeShoe(6).length, 312);
});

import { canSplitPair, cardValue } from '../server/blackjack.js';
test('split pairs: same value only', () => {
  assert.ok(canSplitPair(C('8', '8')));
  assert.ok(canSplitPair(C('K', '10')));
  assert.ok(canSplitPair(C('A', 'A')));
  assert.ok(!canSplitPair(C('9', '8')));
  assert.ok(!canSplitPair(C('8', '8', '2')));
  assert.equal(cardValue({ r: 'Q' }), 10);
});

test('21 after a split is not a blackjack', () => {
  assert.deepEqual(settleHand(C('A', 'K'), 100, C('10', '9'), '3:2', false), { result: 'win', payout: 200 });
});
