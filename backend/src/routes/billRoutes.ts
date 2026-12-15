import crypto from 'node:crypto';
import { Router } from 'express';
import type multer from 'multer';
import { AppError, extractInitial, type BillRepository } from '../db/billRepository.js';
import {
  createBillSchema,
  createItemSchema,
  createPersonSchema,
  itemAssignmentInputSchema,
  loadSampleSchema,
  replaceItemsSchema,
  setPayerSchema,
  statelessCalculateSchema,
  updateBillMetaSchema,
  updateItemSchema,
  updatePayerUpiSchema,
  updatePersonSchema,
  updateSettlementStatusSchema,
} from '../schemas/billSchemas.js';
import { buildSampleBillRecord } from '../services/sampleData.js';
import { computeBillView } from '../services/splitEngine.js';
import { decodeUpiQrImage, parseUpiQrText } from '../services/upiService.js';
import type { BillRecord } from '../types/bill.js';

export function createBillRouter(repo: BillRepository, upload: multer.Multer): Router {
  const router = Router();

  // List recent bill sessions
  router.get('/bills', (req, res) => {
    const limitParam = Number(req.query.limit || 20);
    const limit = Number.isFinite(limitParam) && limitParam > 0 ? Math.min(limitParam, 100) : 20;
    const bills = repo.listRecent(limit);
    res.json({ ok: true, data: { bills } });
  });

  // Create a new blank or pre-populated bill session
  router.post('/bills', (req, res, next) => {
    try {
      const input = createBillSchema.parse(req.body ?? {});
      const record = repo.createNew(input);
      res.status(201).json({ ok: true, data: computeBillView(record) });
    } catch (err) {
      next(err);
    }
  });

  // Load sample bill ("Try sample" on Step 1: Malabar Kitchen ₹1,113.00 or quick 4x Porotta ₹63.00)
  router.post('/bills/sample', (req, res, next) => {
    try {
      const { variant } = loadSampleSchema.parse(req.body ?? {});
      const sample = buildSampleBillRecord(variant);
      const saved = repo.createFromRecord(sample);
      res.status(201).json({ ok: true, data: computeBillView(saved) });
    } catch (err) {
      next(err);
    }
  });

  // Stateless split calculation endpoint (zero DB persistence required if frontend manages state locally)
  router.post('/calculate', (req, res, next) => {
    try {
      const input = statelessCalculateSchema.parse(req.body ?? {});
      const now = new Date().toISOString();

      const people = input.people.map((p) => ({
        id: p.id || crypto.randomUUID(),
        name: p.name.trim(),
        initial: extractInitial(p.name),
        isPayer: Boolean(p.isPayer),
      }));

      const payments: BillRecord['payments'] = {};
      for (const [personId, status] of Object.entries(input.payments)) {
        payments[personId] = {
          paid: status.paid,
          paidAt: status.paidAt ?? null,
        };
      }

      const record: BillRecord = {
        id: 'stateless',
        version: '1.0',
        currency: 'INR',
        currentStep: 'settle',
        merchantName: input.merchantName,
        gst: input.gst,
        service: input.service,
        discount: input.discount,
        printedTotal: input.printedTotal ?? null,
        items: input.items.map((item) => ({
          id: item.id || crypto.randomUUID(),
          name: item.name,
          quantity: item.quantity,
          price: item.price,
          assignment: item.assignment ?? { mode: 'equal', allocations: [] },
        })),
        people,
        payerUpi: input.payerUpi
          ? {
              upiId: input.payerUpi.upiId,
              payeeName: input.payerUpi.payeeName,
              verified: input.payerUpi.verified ?? true,
              source: input.payerUpi.source ?? 'manual',
            }
          : { payeeName: null, upiId: null, verified: false, source: null },
        payments,
        createdAt: now,
        updatedAt: now,
      };

      res.json({ ok: true, data: computeBillView(record) });
    } catch (err) {
      next(err);
    }
  });

  // Get full bill state + live summary + settlements
  router.get('/bills/:billId', (req, res, next) => {
    try {
      const record = repo.getById(req.params.billId);
      res.json({ ok: true, data: computeBillView(record) });
    } catch (err) {
      next(err);
    }
  });

  // Update bill metadata, step, GST, service, discount, or printedTotal
  router.patch('/bills/:billId', (req, res, next) => {
    try {
      const patch = updateBillMetaSchema.parse(req.body);
      const updated = repo.updateMeta(req.params.billId, patch);
      res.json({ ok: true, data: computeBillView(updated) });
    } catch (err) {
      next(err);
    }
  });

  // Delete bill session
  router.delete('/bills/:billId', (req, res, next) => {
    try {
      repo.delete(req.params.billId);
      res.json({ ok: true, data: { deleted: true, id: req.params.billId } });
    } catch (err) {
      next(err);
    }
  });

  // --- Step 2: Review Items ---

  router.put('/bills/:billId/items', (req, res, next) => {
    try {
      const { items } = replaceItemsSchema.parse(req.body);
      const updated = repo.replaceItems(req.params.billId, items);
      res.json({ ok: true, data: computeBillView(updated) });
    } catch (err) {
      next(err);
    }
  });

  router.post('/bills/:billId/items', (req, res, next) => {
    try {
      const item = createItemSchema.parse(req.body);
      const updated = repo.addItem(req.params.billId, item);
      res.status(201).json({ ok: true, data: computeBillView(updated) });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/bills/:billId/items/:itemId', (req, res, next) => {
    try {
      const patch = updateItemSchema.parse(req.body);
      const updated = repo.updateItem(req.params.billId, req.params.itemId, patch);
      res.json({ ok: true, data: computeBillView(updated) });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/bills/:billId/items/:itemId', (req, res, next) => {
    try {
      const updated = repo.deleteItem(req.params.billId, req.params.itemId);
      res.json({ ok: true, data: computeBillView(updated) });
    } catch (err) {
      next(err);
    }
  });

  // --- Step 3: People & Payer ---

  router.post('/bills/:billId/people', (req, res, next) => {
    try {
      const person = createPersonSchema.parse(req.body);
      const updated = repo.addPerson(req.params.billId, person);
      res.status(201).json({ ok: true, data: computeBillView(updated) });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/bills/:billId/people/:personId', (req, res, next) => {
    try {
      const { name } = updatePersonSchema.parse(req.body);
      const updated = repo.updatePerson(req.params.billId, req.params.personId, name);
      res.json({ ok: true, data: computeBillView(updated) });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/bills/:billId/people/:personId', (req, res, next) => {
    try {
      const updated = repo.removePerson(req.params.billId, req.params.personId);
      res.json({ ok: true, data: computeBillView(updated) });
    } catch (err) {
      next(err);
    }
  });

  router.put('/bills/:billId/payer', (req, res, next) => {
    try {
      const { personId } = setPayerSchema.parse(req.body);
      const updated = repo.setPayer(req.params.billId, personId);
      res.json({ ok: true, data: computeBillView(updated) });
    } catch (err) {
      next(err);
    }
  });

  router.put('/bills/:billId/payer-upi', (req, res, next) => {
    try {
      const upi = updatePayerUpiSchema.parse(req.body);
      const updated = repo.setPayerUpi(req.params.billId, upi);
      res.json({ ok: true, data: computeBillView(updated) });
    } catch (err) {
      next(err);
    }
  });

  // Upload/replace UPI QR directly onto the bill
  router.post(
    '/bills/:billId/payer-upi/qr',
    upload.fields([
      { name: 'qr', maxCount: 1 },
      { name: 'image', maxCount: 1 },
    ]),
    async (req, res, next) => {
      try {
        const current = repo.getById(req.params.billId);
        const files = req.files as Record<string, Express.Multer.File[]> | undefined;
        const uploadedFile = files?.qr?.[0] || files?.image?.[0];

        let decoded;
        if (uploadedFile) {
          decoded = await decodeUpiQrImage(uploadedFile.buffer);
        } else if (typeof req.body?.imageBase64 === 'string') {
          const clean = req.body.imageBase64.replace(
            /^data:image\/[a-zA-Z0-9.+-]+;base64,/,
            '',
          );
          decoded = await decodeUpiQrImage(Buffer.from(clean, 'base64'));
        } else if (typeof req.body?.qrText === 'string') {
          decoded = parseUpiQrText(req.body.qrText);
        } else {
          throw new AppError(
            400,
            'MISSING_QR_INPUT',
            'Provide a QR image file ("qr" or "image"), "imageBase64", or "qrText"',
          );
        }

        const payer = current.people.find((p) => p.isPayer);
        const updated = repo.setPayerUpi(req.params.billId, {
          upiId: decoded.upiId,
          payeeName: decoded.payeeName || payer?.name || 'Payee',
          verified: decoded.verified,
          source: 'qr',
        });

        res.json({
          ok: true,
          data: {
            decoded,
            bill: computeBillView(updated),
          },
        });
      } catch (err) {
        next(err);
      }
    },
  );

  // --- Step 4: Assign Items ---

  router.put('/bills/:billId/items/:itemId/assignment', (req, res, next) => {
    try {
      const assignment = itemAssignmentInputSchema.parse(req.body);
      const updated = repo.assignItem(req.params.billId, req.params.itemId, assignment);
      res.json({ ok: true, data: computeBillView(updated) });
    } catch (err) {
      next(err);
    }
  });

  // --- Step 5: Settle Up ---

  router.get('/bills/:billId/settlement', (req, res, next) => {
    try {
      const view = computeBillView(repo.getById(req.params.billId));
      res.json({
        ok: true,
        data: {
          billId: view.id,
          merchantName: view.merchantName,
          currency: view.currency,
          payerUpi: view.payerUpi,
          summary: view.summary,
          settlements: view.settlements,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/bills/:billId/settlement/:personId', (req, res, next) => {
    try {
      const { paid } = updateSettlementStatusSchema.parse(req.body);
      const updated = repo.setPaymentStatus(req.params.billId, req.params.personId, paid);
      res.json({ ok: true, data: computeBillView(updated) });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
