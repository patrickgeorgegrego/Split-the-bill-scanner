export type SplitMode = 'equal' | 'percent' | 'shares';

export interface ReceiptItem {
  id: string;
  name: string;
  qty: number;
  amount: number; // integer paise
}

export interface Person {
  id: string;
  name: string;
  colorIdx: number;
}

export interface ItemSplit {
  mode: SplitMode;
  values: Record<string, number>; // personId -> weight (1 for equal, % for percent, shares for shares)
}

export interface SplitSnapState {
  step: number;
  merchant: string;
  upiId: string;
  payeeName: string;
  items: ReceiptItem[];
  tax: number;      // integer paise
  service: number;  // integer paise
  discount: number; // integer paise
  printedTotal: number; // integer paise
  people: Person[];
  payerId: string;
  splits: Record<string, ItemSplit>;
  settledIds: string[];
  isSampleData?: boolean;
  opencvApplied?: boolean;
}

export const STORAGE_KEY = 'splitsnap_mvp_v2';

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
  upiId: 'splitsnap@okaxis',
  payeeName: 'Arjun',
  items: [
    { id: 'item-1', name: 'Kerala Porotta', qty: 4, amount: 6000 },
    { id: 'item-2', name: 'Chicken Roast', qty: 2, amount: 32000 },
    { id: 'item-3', name: 'Paneer Butter Masala', qty: 1, amount: 24000 },
    { id: 'item-4', name: 'Fresh Lime Soda', qty: 3, amount: 15000 },
  ],
  tax: 3850,
  service: 0,
  discount: 0,
  printedTotal: 80850,
  people: [
    { id: 'p-1', name: 'Arjun', colorIdx: 0 },
    { id: 'p-2', name: 'Meera', colorIdx: 1 },
    { id: 'p-3', name: 'Rohan', colorIdx: 2 },
  ],
  payerId: 'p-1',
  splits: {
    'item-1': { mode: 'equal', values: { 'p-1': 1, 'p-2': 1, 'p-3': 1 } },
    'item-2': { mode: 'equal', values: { 'p-1': 1, 'p-2': 1 } },
    'item-3': { mode: 'equal', values: { 'p-3': 1 } },
    'item-4': { mode: 'equal', values: { 'p-1': 1, 'p-2': 1, 'p-3': 1 } },
  },
  settledIds: [],
  isSampleData: true,
};

export function formatPaise(paise: number): string {
  return '₹' + ((Number(paise) || 0) / 100).toFixed(2);
}

export function getTotals(state: SplitSnapState) {
  const subtotal = state.items.reduce((sum, item) => sum + (Math.round(item.amount) || 0), 0);
  const tax = Math.round(state.tax) || 0;
  const service = Math.round(state.service) || 0;
  const discount = Math.round(state.discount) || 0;
  const extra = tax + service - discount;
  const computedTotal = Math.max(0, subtotal + extra);
  return { subtotal, tax, service, discount, extra, computedTotal };
}

/**
 * Distribute integer `totalPaise` proportionally according to `weights`,
 * rounding down and giving leftover paise out one at a time so shares add up exactly.
 */
function distributePaise(totalPaise: number, weights: Record<string, number>): Record<string, number> {
  const entries = Object.entries(weights).filter(([, w]) => w > 0);
  const result: Record<string, number> = {};
  if (entries.length === 0 || totalPaise === 0) {
    Object.keys(weights).forEach((k) => (result[k] = 0));
    return result;
  }

  const totalWeight = entries.reduce((s, [, w]) => s + w, 0);
  const sign = totalPaise < 0 ? -1 : 1;
  const absTotal = Math.abs(totalPaise);

  let allocated = 0;
  const remainders: { id: string; rem: number }[] = [];

  for (const [id, w] of entries) {
    const exact = (absTotal * w) / totalWeight;
    const floored = Math.floor(exact);
    result[id] = floored * sign;
    allocated += floored;
    remainders.push({ id, rem: exact - floored });
  }

  let leftover = absTotal - allocated;
  remainders.sort((a, b) => b.rem - a.rem);
  let i = 0;
  while (leftover > 0 && remainders.length > 0) {
    result[remainders[i % remainders.length].id] += sign;
    leftover--;
    i++;
  }

  return result;
}

export function getPersonBreakdown(state: SplitSnapState) {
  const { extra } = getTotals(state);
  const subtotals: Record<string, number> = {};
  state.people.forEach((p) => (subtotals[p.id] = 0));

  for (const item of state.items) {
    const split = state.splits[item.id];
    if (!split) continue;
    const activeWeights: Record<string, number> = {};
    state.people.forEach((p) => {
      const w = split.values[p.id] || 0;
      if (w > 0) activeWeights[p.id] = w;
    });
    const shares = distributePaise(Math.round(item.amount) || 0, activeWeights);
    Object.entries(shares).forEach(([pid, amt]) => {
      subtotals[pid] = (subtotals[pid] || 0) + amt;
    });
  }

  const hasAnySubtotal = Object.values(subtotals).some((v) => v > 0);
  const extraWeights: Record<string, number> = {};
  state.people.forEach((p) => {
    extraWeights[p.id] = hasAnySubtotal ? subtotals[p.id] : 1;
  });

  const extraShares = distributePaise(extra, extraWeights);

  const breakdown: Record<
    string,
    {
      person: Person;
      itemsSubtotal: number;
      extraShare: number;
      total: number;
    }
  > = {};

  state.people.forEach((p) => {
    const itemsSubtotal = subtotals[p.id] || 0;
    const extraShare = extraShares[p.id] || 0;
    breakdown[p.id] = {
      person: p,
      itemsSubtotal,
      extraShare,
      total: Math.max(0, itemsSubtotal + extraShare),
    };
  });

  return breakdown;
}

export function validateBeforeSettle(state: SplitSnapState): string[] {
  const warnings: string[] = [];
  const { computedTotal } = getTotals(state);

  for (const item of state.items) {
    const split = state.splits[item.id];
    const assignedCount = split
      ? state.people.filter((p) => (split.values[p.id] || 0) > 0).length
      : 0;
    if (assignedCount === 0) {
      warnings.push(`"${item.name}" is not assigned to anyone.`);
    } else if (split?.mode === 'percent') {
      const sumPct = state.people.reduce((s, p) => s + (split.values[p.id] || 0), 0);
      if (Math.round(sumPct) !== 100) {
        warnings.push(`"${item.name}" percentages total ${sumPct}% (should be 100%).`);
      }
    }
  }

  if (state.printedTotal > 0 && Math.abs(computedTotal - state.printedTotal) > 100) {
    warnings.push(
      `Computed total (${formatPaise(computedTotal)}) differs from printed total (${formatPaise(state.printedTotal)}).`
    );
  }

  return warnings;
}

export function buildUpiLink(upiId: string, payerName: string, amountPaise: number, merchant: string): string {
  const pa = encodeURIComponent(upiId || 'splitsnap@okaxis');
  const pn = encodeURIComponent(payerName || 'SplitSnap');
  const am = ((Number(amountPaise) || 0) / 100).toFixed(2);
  const tn = encodeURIComponent(`SplitSnap: ${merchant || 'Bill Split'}`);
  return `upi://pay?pa=${pa}&pn=${pn}&am=${am}&cu=INR&tn=${tn}`;
}
