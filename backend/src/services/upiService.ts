import { Jimp } from 'jimp';
import jsQRImport from 'jsqr';
import { upiIdRegex } from '../schemas/billSchemas.js';
import type { DecodedUpiPayload } from '../types/bill.js';

const jsQR = (
  typeof jsQRImport === 'function' ? jsQRImport : jsQRImport.default
) as typeof jsQRImport.default;

export class UpiParseError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = 'UpiParseError';
  }
}

export function isValidUpiId(upiId: string): boolean {
  return upiIdRegex.test(upiId.trim());
}

/**
 * Parse a UPI QR payload string (either a `upi://pay?...` deep link or a bare VPA like `arjun.k@okicici`).
 */
export function parseUpiQrText(rawText: string): DecodedUpiPayload {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new UpiParseError('EMPTY_QR_PAYLOAD', 'QR payload is empty');
  }

  // Case 1: Standard NPCI UPI URI (`upi://pay?pa=...&pn=...&cu=INR`)
  if (/^upi:\/\/pay/i.test(trimmed)) {
    let url: URL;
    try {
      url = new URL(trimmed);
    } catch {
      throw new UpiParseError('INVALID_UPI_URI', 'Malformed UPI QR URI');
    }

    const pa = url.searchParams.get('pa')?.trim() || '';
    if (!isValidUpiId(pa)) {
      throw new UpiParseError(
        'INVALID_UPI_ID',
        `UPI QR code does not contain a valid payee VPA (pa): "${pa}"`,
      );
    }

    const pnRaw = url.searchParams.get('pn')?.trim() || '';
    const cuRaw = url.searchParams.get('cu')?.trim() || 'INR';

    return {
      upiId: pa,
      payeeName: pnRaw || null,
      currency: cuRaw.toUpperCase(),
      rawUri: trimmed,
      verified: true,
    };
  }

  // Case 2: Bare VPA string inside QR
  if (isValidUpiId(trimmed)) {
    return {
      upiId: trimmed,
      payeeName: null,
      currency: 'INR',
      rawUri: `upi://pay?pa=${encodeURIComponent(trimmed)}&cu=INR`,
      verified: true,
    };
  }

  throw new UpiParseError(
    'UNSUPPORTED_QR_CONTENT',
    'QR code is not a valid UPI payment link or VPA address',
  );
}

/**
 * Build an NPCI-compliant UPI deep link matching the format in Settle Up:
 * `upi://pay?pa=arjun.k@okicici&pn=Arjun%20Menon&am=262.50&cu=INR&tn=Malabar%20Kitchen`
 */
export function buildUpiDeepLink(params: {
  upiId: string;
  payeeName: string;
  amountFormatted: string;
  merchantName: string;
}): string {
  const parts: string[] = [
    `pa=${params.upiId.trim()}`,
    `pn=${encodeURIComponent(params.payeeName.trim())}`,
    `am=${params.amountFormatted}`,
    `cu=INR`,
  ];

  const note = params.merchantName.trim();
  if (note) {
    parts.push(`tn=${encodeURIComponent(note)}`);
  }

  return `upi://pay?${parts.join('&')}`;
}

/**
 * Decode a UPI QR code from an uploaded image buffer (PNG/JPEG/BMP/TIFF/GIF).
 */
export async function decodeUpiQrImage(imageBuffer: Buffer): Promise<DecodedUpiPayload> {
  if (!imageBuffer || imageBuffer.length === 0) {
    throw new UpiParseError('EMPTY_IMAGE', 'Uploaded QR image is empty');
  }

  let image: Awaited<ReturnType<typeof Jimp.read>>;
  try {
    image = await Jimp.read(imageBuffer);
  } catch {
    throw new UpiParseError(
      'UNREADABLE_IMAGE',
      'Could not decode image file. Please upload a valid PNG or JPEG QR screenshot.',
    );
  }

  // Try original dimensions first, then scaled down if very large
  const candidates: Array<{ data: Uint8ClampedArray; width: number; height: number }> = [
    {
      data: new Uint8ClampedArray(image.bitmap.data),
      width: image.bitmap.width,
      height: image.bitmap.height,
    },
  ];

  if (Math.max(image.bitmap.width, image.bitmap.height) > 1200) {
    const resized = image.clone().scaleToFit({ w: 900, h: 900 });
    candidates.push({
      data: new Uint8ClampedArray(resized.bitmap.data),
      width: resized.bitmap.width,
      height: resized.bitmap.height,
    });
  }

  for (const candidate of candidates) {
    const decoded = jsQR(candidate.data, candidate.width, candidate.height, {
      inversionAttempts: 'attemptBoth',
    });
    if (decoded?.data) {
      return parseUpiQrText(decoded.data);
    }
  }

  throw new UpiParseError(
    'QR_NOT_FOUND',
    'No readable UPI QR code was detected in this image. Try cropping closer to the QR square.',
  );
}
