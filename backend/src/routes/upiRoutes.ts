import { Router } from 'express';
import type multer from 'multer';
import { AppError } from '../db/billRepository.js';
import { buildUpiLinkSchema, decodeUpiPayloadSchema } from '../schemas/billSchemas.js';
import { formatPaisePlain, toPaise } from '../services/money.js';
import {
  buildUpiDeepLink,
  decodeUpiQrImage,
  parseUpiQrText,
} from '../services/upiService.js';

export function createUpiRouter(upload: multer.Multer): Router {
  const router = Router();

  router.post(
    '/decode-qr',
    upload.fields([
      { name: 'qr', maxCount: 1 },
      { name: 'image', maxCount: 1 },
    ]),
    async (req, res, next) => {
      try {
        const files = req.files as Record<string, Express.Multer.File[]> | undefined;
        const uploadedFile = files?.qr?.[0] || files?.image?.[0];

        if (uploadedFile) {
          const decoded = await decodeUpiQrImage(uploadedFile.buffer);
          res.json({ ok: true, data: decoded });
          return;
        }

        if (typeof req.body?.imageBase64 === 'string') {
          const base64Clean = req.body.imageBase64.replace(
            /^data:image\/[a-zA-Z0-9.+-]+;base64,/,
            '',
          );
          const decoded = await decodeUpiQrImage(Buffer.from(base64Clean, 'base64'));
          res.json({ ok: true, data: decoded });
          return;
        }

        if (typeof req.body?.qrText === 'string') {
          const { qrText } = decodeUpiPayloadSchema.parse(req.body);
          const decoded = parseUpiQrText(qrText);
          res.json({ ok: true, data: decoded });
          return;
        }

        throw new AppError(
          400,
          'MISSING_QR_INPUT',
          'Provide a QR image file ("qr" or "image"), "imageBase64", or "qrText"',
        );
      } catch (err) {
        next(err);
      }
    },
  );

  router.post('/build-link', (req, res, next) => {
    try {
      const input = buildUpiLinkSchema.parse(req.body);
      const upiDeepLink = buildUpiDeepLink({
        upiId: input.upiId,
        payeeName: input.payeeName,
        amountFormatted: formatPaisePlain(toPaise(input.amount)),
        merchantName: input.note || '',
      });
      res.json({ ok: true, data: { upiDeepLink } });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
