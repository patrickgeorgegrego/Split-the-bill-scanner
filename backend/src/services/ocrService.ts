import { createWorker } from 'tesseract.js';
import type { AppConfig } from '../config.js';
import type { ParsedReceiptData } from '../types/bill.js';
import { fromPaise, toPaise } from './money.js';
import { parseReceiptText } from './receiptParser.js';

export class OcrError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = 'OcrError';
  }
}

interface GeminiReceiptResponse {
  merchantName?: string;
  items?: Array<{ name?: string; quantity?: number; price?: number }>;
  gst?: number;
  service?: number;
  discount?: number;
  printedTotal?: number | null;
  rawText?: string;
}

async function scanWithGemini(
  imageBuffer: Buffer,
  mimeType: string,
  config: AppConfig,
): Promise<ParsedReceiptData> {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.geminiModel)}:generateContent?key=${encodeURIComponent(config.geminiApiKey!)}`;

  const prompt = [
    'Extract structured receipt data from this bill/receipt image.',
    'Return ONLY valid JSON with these exact keys:',
    '{',
    '  "merchantName": string,',
    '  "items": [{ "name": string, "quantity": integer >= 1, "price": number (line total in INR) }],',
    '  "gst": number (>= 0, total GST/CGST+SGST/Tax),',
    '  "service": number (>= 0, service charge),',
    '  "discount": number (>= 0, positive discount amount),',
    '  "printedTotal": number | null (printed grand total on receipt),',
    '  "rawText": string (plain text transcription of receipt)',
    '}',
  ].join('\n');

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [
        {
          parts: [
            { text: prompt },
            {
              inline_data: {
                mime_type: mimeType,
                data: imageBuffer.toString('base64'),
              },
            },
          ],
        },
      ],
      generationConfig: {
        responseMimeType: 'application/json',
        temperature: 0.1,
      },
    }),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new OcrError(
      'GEMINI_OCR_FAILED',
      `Vision OCR request failed (${response.status}): ${errText.slice(0, 200)}`,
    );
  }

  const payload = (await response.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };

  const jsonText = payload.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!jsonText) {
    throw new OcrError('GEMINI_EMPTY_RESPONSE', 'Vision OCR returned an empty response');
  }

  let parsed: GeminiReceiptResponse;
  try {
    parsed = JSON.parse(jsonText) as GeminiReceiptResponse;
  } catch {
    throw new OcrError('GEMINI_INVALID_JSON', 'Vision OCR returned malformed JSON');
  }

  const items = (parsed.items ?? [])
    .filter((i) => typeof i.name === 'string' && i.name.trim().length > 0)
    .map((i) => ({
      name: i.name!.trim(),
      quantity:
        typeof i.quantity === 'number' && Number.isFinite(i.quantity) && i.quantity >= 1
          ? Math.round(i.quantity)
          : 1,
      price:
        typeof i.price === 'number' && Number.isFinite(i.price) && i.price >= 0
          ? fromPaise(toPaise(i.price))
          : 0,
    }));

  const gst =
    typeof parsed.gst === 'number' && Number.isFinite(parsed.gst) && parsed.gst >= 0
      ? fromPaise(toPaise(parsed.gst))
      : 0;
  const service =
    typeof parsed.service === 'number' && Number.isFinite(parsed.service) && parsed.service >= 0
      ? fromPaise(toPaise(parsed.service))
      : 0;
  const discount =
    typeof parsed.discount === 'number' && Number.isFinite(parsed.discount) && parsed.discount >= 0
      ? fromPaise(toPaise(parsed.discount))
      : 0;
  const printedTotal =
    typeof parsed.printedTotal === 'number' &&
    Number.isFinite(parsed.printedTotal) &&
    parsed.printedTotal >= 0
      ? fromPaise(toPaise(parsed.printedTotal))
      : null;

  return {
    merchantName: parsed.merchantName?.trim() || 'Scanned Receipt',
    items,
    gst,
    service,
    discount,
    printedTotal,
    rawText: parsed.rawText?.trim() || '',
    ocrEngine: 'gemini',
    confidence: items.length > 0 ? 'high' : 'low',
  };
}

async function scanWithTesseract(imageBuffer: Buffer): Promise<ParsedReceiptData> {
  const worker = await createWorker('eng');
  try {
    const result = await worker.recognize(imageBuffer);
    const rawText = result.data.text || '';
    return parseReceiptText(rawText, 'tesseract');
  } finally {
    await worker.terminate();
  }
}

/**
 * Extract receipt line items and totals from an uploaded receipt image.
 * Uses Gemini Vision when `GEMINI_API_KEY` is configured, otherwise local Tesseract.js OCR.
 */
export async function scanReceiptImage(
  imageBuffer: Buffer,
  mimeType: string,
  config: AppConfig,
): Promise<ParsedReceiptData> {
  if (!imageBuffer || imageBuffer.length === 0) {
    throw new OcrError('EMPTY_IMAGE', 'Uploaded receipt image is empty');
  }

  if (config.geminiApiKey) {
    return scanWithGemini(imageBuffer, mimeType, config);
  }

  try {
    return await scanWithTesseract(imageBuffer);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new OcrError(
      'OCR_FAILED',
      `Could not run local receipt OCR: ${msg}. You can still add items manually or configure GEMINI_API_KEY.`,
    );
  }
}
