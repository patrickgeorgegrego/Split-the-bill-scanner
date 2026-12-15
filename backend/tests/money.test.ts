import assert from 'node:assert/strict';
import test from 'node:test';
import {
  allocateByWeights,
  formatPaiseInr,
  formatPaisePlain,
  fromPaise,
  toPaise,
} from '../src/services/money.js';

test('toPaise and fromPaise handle decimal precision cleanly', () => {
  assert.equal(toPaise(262.5), 26250);
  assert.equal(toPaise(1113.0), 111300);
  assert.equal(toPaise(19.99), 1999);
  assert.equal(fromPaise(26250), 262.5);
  assert.equal(formatPaisePlain(26250), '262.50');
  assert.equal(formatPaiseInr(6300), '₹63.00');
});

test('allocateByWeights guarantees exact sum via largest remainder', () => {
  // ₹100.00 split 3 ways equally = 10000 paise -> [3334, 3333, 3333]
  const split = allocateByWeights(10000, [1, 1, 1]);
  assert.deepEqual(split, [3334, 3333, 3333]);
  assert.equal(
    split.reduce((a, b) => a + b, 0),
    10000,
  );
});

test('allocateByWeights handles proportional Malabar Kitchen GST exactly', () => {
  // Items: Arjun 350, Rohan 250, Meera 230, Priya 230 => total 1060; GST 53
  const gstShares = allocateByWeights(5300, [35000, 25000, 23000, 23000]);
  assert.deepEqual(gstShares, [1750, 1250, 1150, 1150]);
  assert.equal(
    gstShares.reduce((a, b) => a + b, 0),
    5300,
  );
});

test('allocateByWeights falls back to equal weights when all weights are zero', () => {
  const split = allocateByWeights(500, [0, 0]);
  assert.deepEqual(split, [250, 250]);
});
