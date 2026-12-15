import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSampleBillRecord } from '../src/services/sampleData.js';
import { computeBillView } from '../src/services/splitEngine.js';

test('Malabar Kitchen sample matches every rupee and paisa in HTML mockups', () => {
  const sample = buildSampleBillRecord('full');
  const view = computeBillView(sample);

  assert.equal(view.summary.itemCount, 4);
  assert.equal(view.summary.assignedItemsCount, 4);
  assert.equal(view.summary.isFullyAssigned, true);
  assert.equal(view.summary.itemsSubtotal, 1060);
  assert.equal(view.summary.gst, 53);
  assert.equal(view.summary.service, 0);
  assert.equal(view.summary.discount, 0);
  assert.equal(view.summary.calculatedTotal, 1113);
  assert.equal(view.summary.totalVerification.matchesPrintedTotal, true);
  assert.equal(view.summary.totalVerification.status, 'matched');
  assert.equal(view.summary.paidCount, 1);
  assert.equal(view.summary.totalDebtorsCount, 3);

  const byName = new Map(view.settlements.map((s) => [s.name, s]));

  const arjun = byName.get('Arjun')!;
  assert.equal(arjun.isPayer, true);
  assert.equal(arjun.itemsSubtotal, 350);
  assert.equal(arjun.gstShare, 17.5);
  assert.equal(arjun.totalShare, 367.5);
  assert.equal(arjun.status, 'payer');
  assert.equal(arjun.upiDeepLink, null);

  const rohan = byName.get('Rohan')!;
  assert.equal(rohan.itemsSubtotal, 250);
  assert.equal(rohan.gstShare, 12.5);
  assert.equal(rohan.totalShare, 262.5);
  assert.equal(rohan.status, 'unpaid');
  assert.equal(
    rohan.upiDeepLink,
    'upi://pay?pa=arjun.k@okicici&pn=Arjun%20Menon&am=262.50&cu=INR&tn=Malabar%20Kitchen',
  );

  const meera = byName.get('Meera')!;
  assert.equal(meera.itemsSubtotal, 230);
  assert.equal(meera.gstShare, 11.5);
  assert.equal(meera.totalShare, 241.5);
  assert.equal(meera.status, 'unpaid');
  assert.equal(
    meera.upiDeepLink,
    'upi://pay?pa=arjun.k@okicici&pn=Arjun%20Menon&am=241.50&cu=INR&tn=Malabar%20Kitchen',
  );

  const priya = byName.get('Priya')!;
  assert.equal(priya.itemsSubtotal, 230);
  assert.equal(priya.gstShare, 11.5);
  assert.equal(priya.totalShare, 241.5);
  assert.equal(priya.status, 'paid');
  assert.equal(
    priya.upiDeepLink,
    'upi://pay?pa=arjun.k@okicici&pn=Arjun%20Menon&am=241.50&cu=INR&tn=Malabar%20Kitchen',
  );
});

test('Quick sample matches 4x Porotta + GST (₹63.00)', () => {
  const quick = buildSampleBillRecord('quick');
  const view = computeBillView(quick);
  assert.equal(view.summary.itemsSubtotal, 60);
  assert.equal(view.summary.gst, 3);
  assert.equal(view.summary.calculatedTotal, 63);
  assert.equal(view.summary.totalVerification.matchesPrintedTotal, true);
});

test('Percentage mode, service charge, and discount split proportionally without rounding drift', () => {
  const sample = buildSampleBillRecord('quick');
  sample.people.push({ id: 'person-priya', name: 'Priya', initial: 'P', isPayer: false });
  sample.items = [
    {
      id: 'item-1',
      name: 'Thali',
      quantity: 1,
      price: 300,
      assignment: {
        mode: 'percentage',
        allocations: [
          { personId: 'person-arjun', percentage: 60 },
          { personId: 'person-priya', percentage: 40 },
        ],
      },
    },
  ];
  sample.gst = 15;
  sample.service = 30;
  sample.discount = 45;
  sample.printedTotal = 300; // 300 + 15 + 30 - 45 = 300

  const view = computeBillView(sample);
  assert.equal(view.summary.totalVerification.matchesPrintedTotal, true);

  const arjun = view.settlements.find((s) => s.personId === 'person-arjun')!;
  const priya = view.settlements.find((s) => s.personId === 'person-priya')!;

  assert.equal(arjun.itemsSubtotal, 180);
  assert.equal(priya.itemsSubtotal, 120);
  assert.equal(arjun.totalShare + priya.totalShare, 300);
});

test('Total verification detects mismatch between calculated and printed total', () => {
  const sample = buildSampleBillRecord('full');
  sample.printedTotal = 1150;
  const view = computeBillView(sample);

  assert.equal(view.summary.totalVerification.status, 'mismatch');
  assert.equal(view.summary.totalVerification.matchesPrintedTotal, false);
  assert.equal(view.summary.totalVerification.difference, -37);
});
