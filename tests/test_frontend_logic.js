const test = require("node:test");
const assert = require("node:assert/strict");

const SplitCalc = require("../app/static/split.js");
const UpiHelper = require("../app/static/upi.js");

test("rupeesToPaise parses decimal strings without float drift", () => {
  assert.equal(SplitCalc.rupeesToPaise("60.00"), 6000);
  assert.equal(SplitCalc.rupeesToPaise("19.99"), 1999);
  assert.equal(SplitCalc.rupeesToPaise("₹1,240.50"), 124050);
  assert.equal(SplitCalc.rupeesToPaise("0.1"), 10);
  assert.equal(SplitCalc.rupeesToPaise(""), 0);
});

test("allocateProportional preserves exact sum for equal, ratio, and negative extra", () => {
  const equal3 = SplitCalc.allocateProportional(10000, [
    { id: "p1", weight: 1 },
    { id: "p2", weight: 1 },
    { id: "p3", weight: 1 },
  ]);
  assert.deepEqual(equal3, { p1: 3334, p2: 3333, p3: 3333 });
  assert.equal(equal3.p1 + equal3.p2 + equal3.p3, 10000);

  const ratio2to1 = SplitCalc.allocateProportional(6000, [
    { id: "p1", weight: 2 },
    { id: "p2", weight: 1 },
  ]);
  assert.deepEqual(ratio2to1, { p1: 4000, p2: 2000 });

  const negDiscount = SplitCalc.allocateProportional(-100, [
    { id: "p1", weight: 1 },
    { id: "p2", weight: 1 },
    { id: "p3", weight: 1 },
  ]);
  assert.equal(negDiscount.p1 + negDiscount.p2 + negDiscount.p3, -100);
});

test("computeBillSplit computes shares, extra charges, and validations", () => {
  const bill = {
    items: [
      { id: "i1", name: "Porotta", qty: 4, amount: 6000 },
      { id: "i2", name: "Biryani", qty: 1, amount: 30000 },
    ],
    tax: 1800,
    service: 0,
    discount: 0,
    total: 37800,
    people: [
      { id: "p1", name: "Asha" },
      { id: "p2", name: "Ravi" },
      { id: "p3", name: "Kiran" },
    ],
    payerId: "p1",
    splits: {
      i1: { mode: "shares", values: { p1: 2, p2: 1 } },
      i2: { mode: "percent", values: { p1: 33.34, p2: 33.33, p3: 33.33 } },
    },
  };

  const result = SplitCalc.computeBillSplit(bill);
  assert.equal(result.isReady, true);
  assert.equal(result.errors.length, 0);
  assert.equal(result.warnings.length, 0);
  assert.equal(result.computedTotal, 37800);

  const totalAllocated = result.personRows.reduce((acc, r) => acc + r.total, 0);
  assert.equal(totalAllocated, 37800);
});

test("computeBillSplit catches unassigned items, bad percentages, and total mismatch", () => {
  const bill = {
    items: [
      { id: "i1", name: "Tea", qty: 1, amount: 2000 },
      { id: "i2", name: "Dosa", qty: 1, amount: 8000 },
    ],
    tax: 0,
    service: 0,
    discount: 0,
    total: 12000,
    people: [{ id: "p1", name: "Asha" }],
    payerId: "p1",
    splits: {
      i1: { mode: "percent", values: { p1: 80 } },
    },
  };

  const result = SplitCalc.computeBillSplit(bill);
  assert.equal(result.isReady, false);
  assert.equal(result.errors.length, 2);
  assert.equal(result.warnings.length, 1);
});

test("UPI QR parser and deep link builder format parameters properly", () => {
  const parsed = UpiHelper.parseUpiQrText(
    "upi://pay?pa=asha.nair@okicici&pn=Asha%20Nair&am=10.00&cu=INR"
  );
  assert.deepEqual(parsed, {
    upiId: "asha.nair@okicici",
    payeeName: "Asha Nair",
    raw: "upi://pay?pa=asha.nair@okicici&pn=Asha%20Nair&am=10.00&cu=INR",
  });

  const link = UpiHelper.buildUpiLink({
    upiId: "asha.nair@okicici",
    payeeName: "Asha Nair",
    amountPaise: 24000,
    note: "Dinner & Chai",
  });
  assert.equal(
    link,
    "upi://pay?pa=asha.nair@okicici&pn=Asha%20Nair&am=240.00&cu=INR&tn=Dinner%20%26%20Chai"
  );
});
