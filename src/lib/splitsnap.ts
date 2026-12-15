export interface ReceiptItem {
  id: string;
  name: string;
  qty: number;
  price: number;
  assignedTo: string[];
}

export interface Person {
  id: string;
  name: string;
  colorIdx: number;
}

export interface SplitSnapState {
  step: number;
  merchant: string;
  date: string;
  upiId: string;
  items: ReceiptItem[];
  tax: number;
  tip: number;
  discount: number;
  people: Person[];
  payerId: string;
  settledIds: string[];
}

export const STORAGE_KEY = 'splitsnap_state_v1';

export const AVATAR_COLORS = [
  { bg: 'bg-sunny-yellow', text: 'text-on-sunny-yellow' },
  { bg: 'bg-mint-tint', text: 'text-on-mint-tint' },
  { bg: 'bg-butter-tint', text: 'text-on-butter-tint' },
  { bg: 'bg-light-primary', text: 'text-light-on-primary' },
  { bg: 'bg-light-error-container', text: 'text-light-on-error-container' },
];

export const DEFAULT_STATE: SplitSnapState = {
  step: 1,
  merchant: 'Malabar Kitchen',
  date: new Date().toISOString().slice(0, 10),
  upiId: 'splitsnap@okaxis',
  items: [
    { id: 'item-1', name: 'Kerala Porotta', qty: 4, price: 60.0, assignedTo: ['p-1', 'p-2', 'p-3'] },
    { id: 'item-2', name: 'Chicken Roast', qty: 2, price: 320.0, assignedTo: ['p-1', 'p-2'] },
    { id: 'item-3', name: 'Paneer Butter Masala', qty: 1, price: 240.0, assignedTo: ['p-3'] },
    { id: 'item-4', name: 'Fresh Lime Soda', qty: 3, price: 150.0, assignedTo: ['p-1', 'p-2', 'p-3'] },
  ],
  tax: 38.5,
  tip: 40.0,
  discount: 0,
  people: [
    { id: 'p-1', name: 'Arjun', colorIdx: 0 },
    { id: 'p-2', name: 'Meera', colorIdx: 1 },
    { id: 'p-3', name: 'Rohan', colorIdx: 2 },
  ],
  payerId: 'p-1',
  settledIds: [],
};

export function formatINR(amount: number): string {
  return '₹' + (Number(amount) || 0).toFixed(2);
}

export function getTotals(state: SplitSnapState) {
  const subtotal = state.items.reduce((sum, item) => sum + (Number(item.price) || 0), 0);
  const tax = Number(state.tax) || 0;
  const tip = Number(state.tip) || 0;
  const discount = Number(state.discount) || 0;
  const grandTotal = Math.max(0, subtotal + tax + tip - discount);
  return { subtotal, tax, tip, discount, grandTotal };
}

export function getPersonBreakdown(state: SplitSnapState) {
  const { tax, tip, discount } = getTotals(state);
  const breakdown: Record<
    string,
    {
      person: Person;
      itemsSubtotal: number;
      taxShare: number;
      tipShare: number;
      discountShare: number;
      total: number;
    }
  > = {};

  state.people.forEach((p) => {
    breakdown[p.id] = {
      person: p,
      itemsSubtotal: 0,
      taxShare: 0,
      tipShare: 0,
      discountShare: 0,
      total: 0,
    };
  });

  state.items.forEach((item) => {
    const assignees = (item.assignedTo || []).filter((id) => breakdown[id]);
    if (assignees.length === 0) return;
    const share = (Number(item.price) || 0) / assignees.length;
    assignees.forEach((id) => {
      breakdown[id].itemsSubtotal += share;
    });
  });

  const assignedSubtotal = Object.values(breakdown).reduce((s, b) => s + b.itemsSubtotal, 0);

  Object.values(breakdown).forEach((b) => {
    const ratio =
      assignedSubtotal > 0
        ? b.itemsSubtotal / assignedSubtotal
        : state.people.length > 0
          ? 1 / state.people.length
          : 0;
    b.taxShare = tax * ratio;
    b.tipShare = tip * ratio;
    b.discountShare = discount * ratio;
    b.total = Math.max(0, b.itemsSubtotal + b.taxShare + b.tipShare - b.discountShare);
  });

  return breakdown;
}

export function buildUpiLink(upiId: string, payerName: string, amount: number, merchant: string): string {
  const pa = encodeURIComponent(upiId || 'splitsnap@okaxis');
  const pn = encodeURIComponent(payerName || 'SplitSnap');
  const am = (Number(amount) || 0).toFixed(2);
  const tn = encodeURIComponent(`SplitSnap: ${merchant || 'Bill Split'}`);
  return `upi://pay?pa=${pa}&pn=${pn}&am=${am}&cu=INR&tn=${tn}`;
}

export function mockParseReceipt(fileName: string) {
  const cleanName = (fileName || 'Receipt').replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ');
  return {
    merchant: cleanName.length > 2 ? cleanName.slice(0, 28) : 'Cafe Citrus',
    date: new Date().toISOString().slice(0, 10),
    items: [
      { id: 'item-' + Date.now() + '-1', name: 'Masala Dosa', qty: 2, price: 180.0, assignedTo: [] },
      { id: 'item-' + Date.now() + '-2', name: 'Filter Coffee', qty: 3, price: 120.0, assignedTo: [] },
      { id: 'item-' + Date.now() + '-3', name: 'Ghee Roast', qty: 1, price: 140.0, assignedTo: [] },
    ],
    tax: 22.0,
    tip: 20.0,
    discount: 0,
  };
}
