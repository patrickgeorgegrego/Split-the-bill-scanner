import crypto from 'node:crypto';
import type { BillRecord } from '../types/bill.js';

export type SampleVariant = 'full' | 'quick';

/**
 * Builds an exact BillRecord matching the SplitSnap HTML mockups:
 * - 'full': Malabar Kitchen (₹1,113.00 total, 4 items, 4 friends, 2:1 Chicken Roast shares, Priya paid)
 * - 'quick': 4x Porotta + GST (₹63.00) preview referenced on scan_receipt/code.html
 */
export function buildSampleBillRecord(variant: SampleVariant = 'full'): BillRecord {
  const now = new Date().toISOString();
  const billId = crypto.randomUUID();

  if (variant === 'quick') {
    const arjunId = 'person-arjun';
    return {
      id: billId,
      version: '1.0',
      currency: 'INR',
      currentStep: 'review',
      merchantName: 'Malabar Kitchen',
      gst: 3.0,
      service: 0,
      discount: 0,
      printedTotal: 63.0,
      items: [
        {
          id: 'item-porotta',
          name: 'Malabar Porotta',
          quantity: 4,
          price: 60.0,
          assignment: {
            mode: 'equal',
            allocations: [],
          },
        },
      ],
      people: [
        {
          id: arjunId,
          name: 'Arjun',
          initial: 'A',
          isPayer: true,
        },
      ],
      payerUpi: {
        payeeName: 'Arjun Menon',
        upiId: 'arjun.k@okicici',
        verified: true,
        source: 'sample',
      },
      payments: {},
      createdAt: now,
      updatedAt: now,
    };
  }

  const arjunId = 'person-arjun';
  const priyaId = 'person-priya';
  const rohanId = 'person-rohan';
  const meeraId = 'person-meera';

  return {
    id: billId,
    version: '1.0',
    currency: 'INR',
    currentStep: 'review',
    merchantName: 'Malabar Kitchen',
    gst: 53.0,
    service: 0,
    discount: 0,
    printedTotal: 1113.0,
    items: [
      {
        id: 'item-porotta',
        name: 'Malabar Porotta',
        quantity: 4,
        price: 120.0,
        assignment: {
          mode: 'equal',
          allocations: [
            { personId: arjunId },
            { personId: priyaId },
            { personId: rohanId },
            { personId: meeraId },
          ],
        },
      },
      {
        id: 'item-chicken-roast',
        name: 'Chicken Roast',
        quantity: 2,
        price: 480.0,
        assignment: {
          mode: 'shares',
          allocations: [
            { personId: arjunId, shares: 2 },
            { personId: rohanId, shares: 1 },
          ],
        },
      },
      {
        id: 'item-paneer',
        name: 'Paneer Butter Masala',
        quantity: 1,
        price: 280.0,
        assignment: {
          mode: 'equal',
          allocations: [{ personId: priyaId }, { personId: meeraId }],
        },
      },
      {
        id: 'item-lime-soda',
        name: 'Fresh Lime Soda',
        quantity: 3,
        price: 180.0,
        assignment: {
          mode: 'equal',
          allocations: [
            { personId: priyaId },
            { personId: rohanId },
            { personId: meeraId },
          ],
        },
      },
    ],
    people: [
      { id: arjunId, name: 'Arjun', initial: 'A', isPayer: true },
      { id: priyaId, name: 'Priya', initial: 'P', isPayer: false },
      { id: rohanId, name: 'Rohan', initial: 'R', isPayer: false },
      { id: meeraId, name: 'Meera', initial: 'M', isPayer: false },
    ],
    payerUpi: {
      payeeName: 'Arjun Menon',
      upiId: 'arjun.k@okicici',
      verified: true,
      source: 'sample',
    },
    payments: {
      [priyaId]: { paid: true, paidAt: now },
    },
    createdAt: now,
    updatedAt: now,
  };
}
