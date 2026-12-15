/**
 * Convert a rupee number (e.g. 262.5 or 1113.00) to integer paise.
 * Avoids IEEE-754 floating-point drift across all split and tax math.
 */
export function toPaise(rupees: number): number {
  if (!Number.isFinite(rupees)) {
    throw new RangeError(`Invalid monetary value: ${rupees}`);
  }
  return Math.round((rupees + Number.EPSILON) * 100);
}

/**
 * Convert integer paise back to a clean 2-decimal rupee number.
 */
export function fromPaise(paise: number): number {
  return Math.round(paise) / 100;
}

/**
 * Format integer paise as exact 2-decimal rupee string without symbol (e.g. "262.50")
 * for UPI deep links (`am=262.50`).
 */
export function formatPaisePlain(paise: number): string {
  return (Math.round(paise) / 100).toFixed(2);
}

/**
 * Format integer paise with INR symbol and Indian/standard grouping if needed.
 */
export function formatPaiseInr(paise: number): string {
  return `₹${formatPaisePlain(paise)}`;
}

/**
 * Allocate `totalPaise` proportionally across `weights` using the Largest Remainder
 * (Hamilton) method so that the returned integer paise array ALWAYS sums exactly
 * to `totalPaise` with zero lost or extra paise.
 */
export function allocateByWeights(totalPaise: number, weights: number[]): number[] {
  if (weights.length === 0) {
    return [];
  }

  const sign = totalPaise < 0 ? -1 : 1;
  const absTotal = Math.abs(Math.round(totalPaise));
  const sanitizedWeights = weights.map((w) => (Number.isFinite(w) && w > 0 ? w : 0));
  const weightSum = sanitizedWeights.reduce((acc, w) => acc + w, 0);

  if (absTotal === 0) {
    return weights.map(() => 0);
  }

  // Fallback to equal weights when all weights are zero (e.g. Rs. 0 items subtotal with non-zero tax)
  const effectiveWeights = weightSum > 0 ? sanitizedWeights : weights.map(() => 1);
  const effectiveSum = effectiveWeights.reduce((acc, w) => acc + w, 0);

  const exactShares = effectiveWeights.map((w) => (absTotal * w) / effectiveSum);
  const floors = exactShares.map((s) => Math.floor(s));
  let remainder = absTotal - floors.reduce((acc, f) => acc + f, 0);

  const rankedIndices = exactShares
    .map((s, idx) => ({ idx, frac: s - floors[idx] }))
    .sort((a, b) => (b.frac !== a.frac ? b.frac - a.frac : a.idx - b.idx));

  for (let i = 0; i < remainder; i++) {
    floors[rankedIndices[i % rankedIndices.length].idx] += 1;
  }

  return floors.map((v) => (v === 0 ? 0 : sign * v));
}
