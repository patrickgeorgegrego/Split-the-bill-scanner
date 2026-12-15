import { Router } from 'express';
import type multer from 'multer';
import type { AppConfig } from '../config.js';
import { AppError, type BillRepository } from '../db/billRepository.js';
import { parseReceiptTextSchema } from '../schemas/billSchemas.js';
import { scanReceiptImage } from '../services/ocrService.js';
import { parseReceiptText } from '../services/receiptParser.js';
import { computeBillView } from '../services/splitEngine.js';

function decodeBase64Image(raw: string): { buffer: Buffer; mimeType: string } {
  const dataUriMatch = raw.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (dataUriMatch) {
    return {
      mimeType: dataUriMatch[1],
      buffer: Buffer.from(dataUriMatch[2], 'base64'),
    };
  }
  return {
    mimeType: 'image/jpeg',
    buffer: Buffer.from(raw, 'base64'),
  };
}

export function createReceiptRouter(
  config: AppConfig,
  repo: BillRepository,
  upload: multer.Multer,
): Router {
  const router = Router();

  router.post('/scan', upload.single('image'), async (req, res, next) => {
    try {
      let imageBuffer: Buffer | undefined = req.file?.buffer;
      let mimeType: string = req.file?.mimetype || 'image/jpeg';

      if (!imageBuffer && typeof req.body?.imageBase64 === 'string') {
        const decoded = decodeBase64Image(req.body.imageBase64);
        imageBuffer = decoded.buffer;
        if (typeof req.body?.mimeType === 'string' && req.body.mimeType.startsWith('image/')) {
          mimeType = req.body.mimeType;
        } else {
          mimeType = decoded.mimeType;
        }
      }

      if (!imageBuffer || imageBuffer.length === 0) {
        throw new AppError(
          400,
          'MISSING_RECEIPT_IMAGE',
          'Provide a receipt image file in field "image" or "imageBase64" in JSON body',
        );
      }

      const parsed = await scanReceiptImage(imageBuffer, mimeType, config);
      const shouldCreateBill =
        req.body?.createBill !== 'false' &&
        req.body?.createBill !== false &&
        req.query?.createBill !== 'false';

      if (!shouldCreateBill) {
        res.json({ ok: true, data: { parsed } });
        return;
      }

      const record = repo.createNew({
        merchantName: parsed.merchantName,
        currentStep: 'review',
        gst: parsed.gst,
        service: parsed.service,
        discount: parsed.discount,
        printedTotal: parsed.printedTotal,
        items: parsed.items,
      });

      res.status(201).json({
        ok: true,
        data: {
          parsed,
          bill: computeBillView(record),
        },
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/parse-text', (req, res, next) => {
    try {
      const { rawText } = parseReceiptTextSchema.parse(req.body);
      const parsed = parseReceiptText(rawText, 'text-parser');

      const shouldCreateBill =
        req.body?.createBill !== false && req.query?.createBill !== 'false';

      if (!shouldCreateBill) {
        res.json({ ok: true, data: { parsed } });
        return;
      }

      const record = repo.createNew({
        merchantName: parsed.merchantName,
        currentStep: 'review',
        gst: parsed.gst,
        service: parsed.service,
        discount: parsed.discount,
        printedTotal: parsed.printedTotal,
        items: parsed.items,
      });

      res.status(201).json({
        ok: true,
        data: {
          parsed,
          bill: computeBillView(record),
        },
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
