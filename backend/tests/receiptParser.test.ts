import assert from 'node:assert/strict';
import test from 'node:test';
import { parseReceiptText } from '../src/services/receiptParser.js';

test('parseReceiptText extracts merchant, items, CGST+SGST, and grand total', () => {
  const raw = `
    TAX INVOICE
    Malabar Kitchen
    Bill No: 4082
    4x Malabar Porotta 120.00
    2x Chicken Roast 480.00
    1x Paneer Butter Masala 280.00
    3x Fresh Lime Soda 180.00
    Sub Total 1060.00
    CGST 2.5% 26.50
    SGST 2.5% 26.50
    Grand Total ₹1,113.00
    Thank you! Visit again
  `;

  const parsed = parseReceiptText(raw);
  assert.equal(parsed.merchantName, 'Malabar Kitchen');
  assert.equal(parsed.items.length, 4);
  assert.deepEqual(parsed.items[0], { name: 'Malabar Porotta', quantity: 4, price: 120 });
  assert.deepEqual(parsed.items[1], { name: 'Chicken Roast', quantity: 2, price: 480 });
  assert.deepEqual(parsed.items[2], { name: 'Paneer Butter Masala', quantity: 1, price: 280 });
  assert.deepEqual(parsed.items[3], { name: 'Fresh Lime Soda', quantity: 3, price: 180 });
  assert.equal(parsed.gst, 53);
  assert.equal(parsed.service, 0);
  assert.equal(parsed.discount, 0);
  assert.equal(parsed.printedTotal, 1113);
  assert.equal(parsed.confidence, 'high');
});

test('parseReceiptText handles qty-rate-amount columns, service charge, and discount', () => {
  const raw = `
    Coastal Spice Cafe
    1. Masala Dosa 2 90.00 180.00
    Filter Coffee x3 150.00
    GST 16.50
    Service Charge 20.00
    Discount -30.00
    Net Total 336.50
  `;

  const parsed = parseReceiptText(raw);
  assert.equal(parsed.merchantName, 'Coastal Spice Cafe');
  assert.equal(parsed.items.length, 2);
  assert.deepEqual(parsed.items[0], { name: 'Masala Dosa', quantity: 2, price: 180 });
  assert.deepEqual(parsed.items[1], { name: 'Filter Coffee', quantity: 3, price: 150 });
  assert.equal(parsed.gst, 16.5);
  assert.equal(parsed.service, 20);
  assert.equal(parsed.discount, 30);
  assert.equal(parsed.printedTotal, 336.5);
});
