import sharp from 'sharp';
import { createWorker } from 'tesseract.js';

export interface ScannedItem {
  name: string;
  qty: number;
  amount: number; // integer paise
}

export interface ScanResult {
  items: ScannedItem[];
  tax: number;      // integer paise
  service: number;  // integer paise
  discount: number; // integer paise
  total: number;    // integer paise
  rawText?: string;
  opencvApplied: boolean;
  isSample?: boolean;
}

const SAMPLE_FALLBACK: ScanResult = {
  items: [
    { name: 'Kerala Porotta', qty: 4, amount: 6000 },
    { name: 'Chicken Roast', qty: 2, amount: 32000 },
    { name: 'Paneer Butter Masala', qty: 1, amount: 24000 },
    { name: 'Fresh Lime Soda', qty: 3, amount: 15000 },
  ],
  tax: 3850,
  service: 0,
  discount: 0,
  total: 80850,
  opencvApplied: false,
  isSample: true,
};

/**
 * Preprocess receipt image using OpenCV.js:
 * 1. Decode image to RGBA via sharp
 * 2. Convert to grayscale (cv.cvtColor)
 * 3. Gaussian blur to reduce noise (cv.GaussianBlur)
 * 4. Adaptive threshold for crisp receipt text (cv.adaptiveThreshold)
 * 5. Encode back to PNG buffer for Tesseract OCR
 */
export async function preprocessWithOpenCV(imageBuffer: Buffer): Promise<{ buffer: Buffer; opencvApplied: boolean }> {
  try {
    const { data, info } = await sharp(imageBuffer)
      .resize({ width: 1400, withoutEnlargement: true })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    // Load @techstark/opencv-js dynamically
    const cvModule = await import('@techstark/opencv-js');
    const cv = (cvModule.default || cvModule) as typeof import('@techstark/opencv-js');

    if (typeof cv.Mat !== 'function') {
      // Fallback to sharp grayscale+normalize if WASM isn't ready
      const fallbackBuf = await sharp(imageBuffer)
        .resize({ width: 1400, withoutEnlargement: true })
        .grayscale()
        .normalize()
        .png()
        .toBuffer();
      return { buffer: fallbackBuf, opencvApplied: false };
    }

    const src = cv.matFromArray(info.height, info.width, cv.CV_8UC4, data);
    const gray = new cv.Mat();
    const blurred = new cv.Mat();
    const thresh = new cv.Mat();

    cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
    cv.GaussianBlur(gray, blurred, new cv.Size(3, 3), 0);
    cv.adaptiveThreshold(blurred, thresh, 255, cv.ADAPTIVE_THRESH_GAUSSIAN_C, cv.THRESH_BINARY, 15, 8);

    const outData = Buffer.from(thresh.data);
    const pngBuffer = await sharp(outData, {
      raw: { width: info.width, height: info.height, channels: 1 },
    })
      .png()
      .toBuffer();

    src.delete();
    gray.delete();
    blurred.delete();
    thresh.delete();

    return { buffer: pngBuffer, opencvApplied: true };
  } catch {
    const fallbackBuf = await sharp(imageBuffer)
      .resize({ width: 1400, withoutEnlargement: true })
      .grayscale()
      .normalize()
      .png()
      .toBuffer();
    return { buffer: fallbackBuf, opencvApplied: false };
  }
}

/**
 * Parse OCR text into structured receipt items, tax, service, discount, and total (in paise).
 */
export function parseReceiptText(text: string): Omit<ScanResult, 'opencvApplied' | 'rawText'> {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 2);

  const items: ScannedItem[] = [];
  let tax = 0;
  let service = 0;
  let discount = 0;
  let total = 0;

  // Match trailing price like 120.00, 120, ₹120.50, Rs. 240
  const priceRegex = /(?:₹|Rs\.?|INR)?\s*(\d{1,6}(?:[.,]\d{1,2})?)\s*$/i;

  for (const line of lines) {
    const match = line.match(priceRegex);
    if (!match) continue;

    const rawNum = match[1].replace(',', '.');
    const rupees = parseFloat(rawNum);
    if (isNaN(rupees) || rupees <= 0 || rupees > 100000) continue;
    const paise = Math.round(rupees * 100);

    const label = line.slice(0, match.index).trim();
    if (!label || label.length < 2) continue;

    const lower = label.toLowerCase();

    if (/\b(grand\s*total|net\s*total|total\s*amount|amount\s*payable|total)\b/.test(lower) && !/sub\s*total/.test(lower)) {
      if (paise > total) total = paise;
      continue;
    }
    if (/sub\s*total/.test(lower)) {
      continue;
    }
    if (/\b(gst|cgst|sgst|vat|tax)\b/.test(lower)) {
      tax += paise;
      continue;
    }
    if (/\b(service\s*charge|service|packing|delivery)\b/.test(lower)) {
      service += paise;
      continue;
    }
    if (/\b(discount|promo|coupon|off)\b/.test(lower)) {
      discount += paise;
      continue;
    }

    // Extract optional leading or trailing qty like "2x Masala Dosa" or "2 Masala Dosa"
    let qty = 1;
    let cleanName = label.replace(/[.\-_=:]+$/g, '').trim();
    const qtyMatch = cleanName.match(/^(\d+)\s*[xX×]?\s+(.+)$/);
    if (qtyMatch) {
      const parsedQty = parseInt(qtyMatch[1], 10);
      if (parsedQty > 0 && parsedQty < 50) {
        qty = parsedQty;
        cleanName = qtyMatch[2].trim();
      }
    }

    if (cleanName.length >= 2) {
      items.push({ name: cleanName, qty, amount: paise });
    }
  }

  const itemsSum = items.reduce((s, it) => s + it.amount, 0);
  if (total === 0 && itemsSum > 0) {
    total = Math.max(0, itemsSum + tax + service - discount);
  }

  return { items, tax, service, discount, total };
}

export async function scanReceiptBuffer(imageBuffer: Buffer): Promise<ScanResult> {
  const { buffer: processedBuffer, opencvApplied } = await preprocessWithOpenCV(imageBuffer);

  const worker = await createWorker('eng');
  try {
    const { data } = await worker.recognize(processedBuffer);
    const parsed = parseReceiptText(data.text || '');

    if (parsed.items.length === 0) {
      return {
        ...SAMPLE_FALLBACK,
        opencvApplied,
        rawText: data.text,
        isSample: true,
      };
    }

    return {
      ...parsed,
      opencvApplied,
      rawText: data.text,
      isSample: false,
    };
  } finally {
    await worker.terminate();
  }
}
