import { z } from 'zod';

export const billStepSchema = z.enum(['scan', 'review', 'people', 'assign', 'settle']);
export const splitModeSchema = z.enum(['equal', 'percentage', 'shares']);

const nonNegativeMoney = z.number().finite().min(0).max(10_000_000);
const positiveQuantity = z.number().int().min(1).max(999);

export const allocationInputSchema = z.object({
  personId: z.string().trim().min(1, 'personId is required'),
  shares: z.number().int().min(1).max(1000).optional(),
  percentage: z.number().finite().min(0).max(100).optional(),
});

export const itemAssignmentInputSchema = z
  .object({
    mode: splitModeSchema,
    allocations: z.array(allocationInputSchema),
  })
  .superRefine((val, ctx) => {
    const seen = new Set<string>();
    for (const alloc of val.allocations) {
      if (seen.has(alloc.personId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate personId in allocations: ${alloc.personId}`,
          path: ['allocations'],
        });
        return;
      }
      seen.add(alloc.personId);

      if (val.mode === 'shares' && (alloc.shares === undefined || alloc.shares < 1)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Each allocation in shares mode must include shares >= 1',
          path: ['allocations'],
        });
        return;
      }

      if (val.mode === 'percentage' && alloc.percentage === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Each allocation in percentage mode must include percentage',
          path: ['allocations'],
        });
        return;
      }
    }

    if (val.mode === 'percentage' && val.allocations.length > 0) {
      const sum = val.allocations.reduce((acc, a) => acc + (a.percentage ?? 0), 0);
      if (Math.abs(sum - 100) > 0.05) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Percentages must sum to 100 (got ${sum.toFixed(2)})`,
          path: ['allocations'],
        });
      }
    }
  });

export const createItemSchema = z.object({
  id: z.string().trim().min(1).optional(),
  name: z.string().trim().min(1, 'Item name is required').max(120),
  quantity: positiveQuantity.default(1),
  price: nonNegativeMoney,
  assignment: itemAssignmentInputSchema.optional(),
});

export const updateItemSchema = z
  .object({
    name: z.string().trim().min(1, 'Item name cannot be empty').max(120).optional(),
    quantity: positiveQuantity.optional(),
    price: nonNegativeMoney.optional(),
    scalePriceWithQuantity: z.boolean().optional(),
  })
  .refine(
    (v) => v.name !== undefined || v.quantity !== undefined || v.price !== undefined,
    { message: 'Provide at least one field to update (name, quantity, or price)' },
  );

export const replaceItemsSchema = z.object({
  items: z.array(createItemSchema),
});

export const createPersonSchema = z.object({
  id: z.string().trim().min(1).optional(),
  name: z.string().trim().min(1, 'Name is required').max(80),
  isPayer: z.boolean().optional(),
});

export const updatePersonSchema = z.object({
  name: z.string().trim().min(1, 'Name cannot be empty').max(80),
});

export const setPayerSchema = z.object({
  personId: z.string().trim().min(1, 'personId is required'),
});

export const upiIdRegex = /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z][a-zA-Z0-9.-]{1,63}$/;

export const updatePayerUpiSchema = z.object({
  upiId: z
    .string()
    .trim()
    .regex(upiIdRegex, 'Invalid UPI ID format (expected format like name@bank)'),
  payeeName: z.string().trim().min(1, 'Payee name is required').max(100),
  verified: z.boolean().optional(),
  source: z.enum(['qr', 'manual', 'sample']).optional(),
});

export const createBillSchema = z.object({
  merchantName: z.string().trim().min(1).max(120).default('New Receipt'),
  currentStep: billStepSchema.default('scan'),
  gst: nonNegativeMoney.default(0),
  service: nonNegativeMoney.default(0),
  discount: nonNegativeMoney.default(0),
  printedTotal: nonNegativeMoney.nullable().optional(),
  items: z.array(createItemSchema).default([]),
  people: z.array(createPersonSchema).default([]),
  payerUpi: updatePayerUpiSchema.optional(),
});

export const updateBillMetaSchema = z
  .object({
    merchantName: z.string().trim().min(1).max(120).optional(),
    currentStep: billStepSchema.optional(),
    gst: nonNegativeMoney.optional(),
    service: nonNegativeMoney.optional(),
    discount: nonNegativeMoney.optional(),
    printedTotal: nonNegativeMoney.nullable().optional(),
  })
  .refine(
    (v) =>
      v.merchantName !== undefined ||
      v.currentStep !== undefined ||
      v.gst !== undefined ||
      v.service !== undefined ||
      v.discount !== undefined ||
      v.printedTotal !== undefined,
    { message: 'Provide at least one field to update' },
  );

export const updateSettlementStatusSchema = z.object({
  paid: z.boolean(),
});

export const parseReceiptTextSchema = z.object({
  rawText: z.string().trim().min(1, 'rawText is required').max(50_000),
});

export const decodeUpiPayloadSchema = z.object({
  qrText: z.string().trim().min(1, 'qrText is required').max(2000),
});

export const buildUpiLinkSchema = z.object({
  upiId: z.string().trim().regex(upiIdRegex, 'Invalid UPI ID format'),
  payeeName: z.string().trim().min(1).max(100),
  amount: z.number().finite().positive('Amount must be greater than 0'),
  note: z.string().trim().max(100).optional(),
});

export const loadSampleSchema = z.object({
  variant: z.enum(['full', 'quick']).default('full'),
});

export const statelessCalculateSchema = z.object({
  merchantName: z.string().trim().min(1).max(120).default('Receipt'),
  gst: nonNegativeMoney.default(0),
  service: nonNegativeMoney.default(0),
  discount: nonNegativeMoney.default(0),
  printedTotal: nonNegativeMoney.nullable().optional(),
  items: z.array(createItemSchema).default([]),
  people: z.array(createPersonSchema).default([]),
  payerUpi: updatePayerUpiSchema.optional(),
  payments: z
    .record(z.string(), z.object({ paid: z.boolean(), paidAt: z.string().nullable().optional() }))
    .default({}),
});
