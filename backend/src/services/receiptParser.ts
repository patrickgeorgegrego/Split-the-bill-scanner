import type { ParsedReceiptData } from '../types/bill.js';
import { fromPaise, toPaise } from './money.js';

const HEADER_NOISE_PATTERNS = [
  /tax\s*invoice/i,
  /cash\s*memo/i,
  /bill\s*(no|#|num)/i,
  /invoice\s*(no|#)/i,
  /gstin/i,
  /fssai/i,
  /phone|tel|mob|ph:/i,
  /date\s*:/i,
  /time\s*:/i,
  /table\s*(no|#)?/i,
  /waiter|server|cashier/i,
  /^[-=*_.#\s]+$/,
  /^\d{1,2}[/-]\d{1,2}[/-]\d{2,4}/,
];

const NON_ITEM_LINE_PATTERNS = [
  /^(item|particulars|description|dish|qty|rate|amount|price)\b/i,
  /thank\s*you/i,
  /visit\s*again/i,
  /gstin|fssai|sac\s*code|hsn/i,
  /round\s*off|rounding/i,
  /cash|upi|card\s*paid|change\s*due|tendered/i,
];

function parseAmountToken(raw: string): number | null {
  const cleaned = raw.replace(/[₹,\s]/g, '').replace(/Rs\.?/gi, '');
  const val = Number(cleaned);
  if (!Number.isFinite(val) || val < 0 || val > 1_000_000) {
    return null;
  }
  return val;
}

function extractTrailingAmount(line: string): { rest: string; amount: number } | null {
  const match = line.match(/(?:₹|Rs\.?\s*)?(-?\d[\d,]*\.?\d{0,2})\s*$/i);
  if (!match) return null;
  const rawNum = match[1].replace(/,/g, '');
  const amount = Math.abs(Number(rawNum));
  if (!Number.isFinite(amount) || amount > 1_000_000) return null;
  const rest = line.slice(0, match.index).trim();
  return { rest, amount };
}

function isLikelyMerchantLine(line: string): boolean {
  if (line.length < 2 || line.length > 60) return false;
  if (!/[a-zA-Z]{2,}/.test(line)) return false;
  if (HEADER_NOISE_PATTERNS.some((re) => re.test(line))) return false;
  // Exclude lines that end with a decimal price (likely item or total)
  if (/\d+\.\d{2}\s*$/.test(line)) return false;
  return true;
}

function parseItemCandidate(line: string): { name: string; quantity: number; price: number } | null {
  const trailing = extractTrailingAmount(line);
  if (!trailing || !trailing.rest) return null;

  let rest = trailing.rest;
  const price = trailing.amount;
  let quantity = 1;

  // Format A: Leading quantity "4x Malabar Porotta" or "4 x Malabar Porotta" or "4 Malabar Porotta"
  const leadingQty = rest.match(/^(\d{1,3})\s*[xX×*]?\s+(.+)$/);
  if (leadingQty) {
    const q = Number(leadingQty[1]);
    if (q >= 1 && q <= 99) {
      quantity = q;
      rest = leadingQty[2].trim();
    }
  } else {
    // Format B: Trailing "qty rate" or "x4" before final price:
    // e.g. "Malabar Porotta  4  30.00" (after trailing 120.00 was stripped)
    const qtyAndRate = rest.match(/^(.+?)\s+(\d{1,3})\s+(?:₹|Rs\.?\s*)?\d[\d,]*\.?\d{0,2}$/i);
    if (qtyAndRate) {
      const q = Number(qtyAndRate[2]);
      if (q >= 1 && q <= 99) {
        quantity = q;
        rest = qtyAndRate[1].trim();
      }
    } else {
      // Format C: "Malabar Porotta x4" or "Malabar Porotta (4)"
      const trailingQty = rest.match(/^(.+?)\s*(?:[xX×]\s*(\d{1,3})|\((\d{1,3})\))$/);
      if (trailingQty) {
        const q = Number(trailingQty[2] || trailingQty[3]);
        if (q >= 1 && q <= 99) {
          quantity = q;
          rest = trailingQty[1].trim();
        }
      }
    }
  }

  // Strip stray punctuation / serial numbers at start like "1. Malabar Porotta"
  rest = rest.replace(/^\d+[.)]\s+/, '').replace(/[-:]+$/, '').trim();

  if (rest.length < 2 || !/[a-zA-Z]/.test(rest)) {
    return null;
  }

  return {
    name: rest,
    quantity,
    price: fromPaise(toPaise(price)),
  };
}

/**
 * Deterministically parse raw OCR text from an Indian/restaurant receipt into
 * merchantName, line items, GST/tax, service charge, discount, and printedTotal.
 */
export function parseReceiptText(
  rawText: string,
  ocrEngine: ParsedReceiptData['ocrEngine'] = 'text-parser',
): ParsedReceiptData {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  let merchantName = 'Scanned Receipt';
  for (const line of lines.slice(0, 6)) {
    if (isLikelyMerchantLine(line)) {
      merchantName = line;
      break;
    }
  }

  const items: ParsedReceiptData['items'] = [];
  let gstPaise = 0;
  let servicePaise = 0;
  let discountPaise = 0;
  let printedTotalPaise: number | null = null;
  let subtotalSeen = false;

  for (const line of lines) {
    if (line === merchantName) continue;
    if (NON_ITEM_LINE_PATTERNS.some((re) => re.test(line))) continue;
    if (HEADER_NOISE_PATTERNS.some((re) => re.test(line))) continue;

    // Grand / Net / Bill Total
    if (
      /\b(grand\s*total|net\s*total|bill\s*total|total\s*payable|amount\s*payable|total\s*due|final\s*total)\b/i.test(
        line,
      ) ||
      (/^total\b/i.test(line) && !/sub\s*total/i.test(line))
    ) {
      const trailing = extractTrailingAmount(line);
      if (trailing) {
        printedTotalPaise = toPaise(trailing.amount);
        continue;
      }
    }

    // Subtotal (informational only; not an item or grand total)
    if (/\b(sub\s*-?\s*total|item\s*total|food\s*total)\b/i.test(line)) {
      subtotalSeen = true;
      continue;
    }

    // GST / CGST / SGST / Tax / VAT
    if (/\b(c\.?g\.?s\.?t|s\.?g\.?s\.?t|i\.?g\.?s\.?t|g\.?s\.?t|vat|tax)\b/i.test(line)) {
      const trailing = extractTrailingAmount(line);
      if (trailing) {
        gstPaise += toPaise(trailing.amount);
        continue;
      }
    }

    // Service charge
    if (/\b(service\s*charge|service\s*fee|srv\s*chg|s\.?c\.?)\b/i.test(line)) {
      const trailing = extractTrailingAmount(line);
      if (trailing) {
        servicePaise += toPaise(trailing.amount);
        continue;
      }
    }

    // Discount
    if (/\b(discount|disc|coupon|promo|offer)\b/i.test(line)) {
      const trailing = extractTrailingAmount(line);
      if (trailing) {
        discountPaise += toPaise(trailing.amount);
        continue;
      }
    }

    // Skip lines after subtotal if they aren't items
    if (subtotalSeen && printedTotalPaise !== null) {
      continue;
    }

    const parsedItem = parseItemCandidate(line);
    if (parsedItem) {
      items.push(parsedItem);
    }
  }

  // Fallback: if printedTotal wasn't explicitly labeled, don't fabricate one unless present
  const confidence: ParsedReceiptData['confidence'] =
    items.length >= 2 && printedTotalPaise !== null
      ? 'high'
      : items.length >= 1
        ? 'medium'
        : 'low';

  return {
    merchantName,
    items,
    gst: fromPaise(gstPaise),
    service: fromPaise(servicePaise),
    discount: fromPaise(discountPaise),
    printedTotal: printedTotalPaise !== null ? fromPaise(printedTotalPaise) : null,
    rawText,
    ocrEngine,
    confidence,
  };
}

export { parseAmountToken };
