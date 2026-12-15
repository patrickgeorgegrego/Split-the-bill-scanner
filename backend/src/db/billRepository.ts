import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { fromPaise, toPaise } from '../services/money.js';
import type {
  BillRecord,
  BillStep,
  ItemAllocationInput,
  Person,
  PayerUpiDetails,
  SplitMode,
} from '../types/bill.js';

export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(statusCode: number, code: string, message: string, details?: unknown) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    this.name = 'AppError';
  }
}

export function extractInitial(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return '?';
  const match = trimmed.match(/[a-zA-Z0-9\p{L}]/u);
  return (match ? match[0] : trimmed[0]).toUpperCase();
}

export class BillRepository {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  createFromRecord(record: BillRecord): BillRecord {
    const stmt = this.db.prepare(`
      INSERT INTO bills (id, merchant_name, current_step, data_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      record.id,
      record.merchantName,
      record.currentStep,
      JSON.stringify(record),
      record.createdAt,
      record.updatedAt,
    );
    return record;
  }

  createNew(input: {
    merchantName?: string;
    currentStep?: BillStep;
    gst?: number;
    service?: number;
    discount?: number;
    printedTotal?: number | null;
    items?: Array<{
      id?: string;
      name: string;
      quantity: number;
      price: number;
      assignment?: { mode: SplitMode; allocations: ItemAllocationInput[] };
    }>;
    people?: Array<{ id?: string; name: string; isPayer?: boolean }>;
    payerUpi?: {
      upiId: string;
      payeeName: string;
      verified?: boolean;
      source?: 'qr' | 'manual' | 'sample';
    };
  }): BillRecord {
    const now = new Date().toISOString();
    const id = crypto.randomUUID();

    const people: Person[] = (input.people ?? []).map((p) => ({
      id: p.id || crypto.randomUUID(),
      name: p.name.trim(),
      initial: extractInitial(p.name),
      isPayer: Boolean(p.isPayer),
    }));

    // Ensure at most one payer; if none marked and people exist, leave explicit unless one marked
    let payerSeen = false;
    for (const person of people) {
      if (person.isPayer) {
        if (payerSeen) {
          person.isPayer = false;
        } else {
          payerSeen = true;
        }
      }
    }

    const items: BillRecord['items'] = (input.items ?? []).map((item) => ({
      id: item.id || crypto.randomUUID(),
      name: item.name.trim(),
      quantity: item.quantity,
      price: fromPaise(toPaise(item.price)),
      assignment: item.assignment ?? { mode: 'equal', allocations: [] },
    }));

    const payerUpi: PayerUpiDetails = input.payerUpi
      ? {
          upiId: input.payerUpi.upiId,
          payeeName: input.payerUpi.payeeName,
          verified: input.payerUpi.verified ?? true,
          source: input.payerUpi.source ?? 'manual',
        }
      : {
          payeeName: null,
          upiId: null,
          verified: false,
          source: null,
        };

    const record: BillRecord = {
      id,
      version: '1.0',
      currency: 'INR',
      currentStep: input.currentStep ?? 'scan',
      merchantName: (input.merchantName || 'New Receipt').trim(),
      gst: fromPaise(toPaise(input.gst ?? 0)),
      service: fromPaise(toPaise(input.service ?? 0)),
      discount: fromPaise(toPaise(input.discount ?? 0)),
      printedTotal:
        input.printedTotal !== undefined && input.printedTotal !== null
          ? fromPaise(toPaise(input.printedTotal))
          : null,
      items,
      people,
      payerUpi,
      payments: {},
      createdAt: now,
      updatedAt: now,
    };

    return this.createFromRecord(record);
  }

  getById(billId: string): BillRecord {
    const row = this.db
      .prepare('SELECT data_json FROM bills WHERE id = ?')
      .get(billId) as { data_json: string } | undefined;

    if (!row) {
      throw new AppError(404, 'BILL_NOT_FOUND', `Bill not found: ${billId}`);
    }

    return JSON.parse(row.data_json) as BillRecord;
  }

  listRecent(limit = 20): Array<{
    id: string;
    merchantName: string;
    currentStep: BillStep;
    createdAt: string;
    updatedAt: string;
  }> {
    const rows = this.db
      .prepare(
        'SELECT id, merchant_name, current_step, created_at, updated_at FROM bills ORDER BY updated_at DESC LIMIT ?',
      )
      .all(limit) as Array<{
      id: string;
      merchant_name: string;
      current_step: BillStep;
      created_at: string;
      updated_at: string;
    }>;

    return rows.map((r) => ({
      id: r.id,
      merchantName: r.merchant_name,
      currentStep: r.current_step,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  }

  save(record: BillRecord): BillRecord {
    const updated: BillRecord = {
      ...record,
      updatedAt: new Date().toISOString(),
    };

    const result = this.db
      .prepare(
        `UPDATE bills
         SET merchant_name = ?, current_step = ?, data_json = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        updated.merchantName,
        updated.currentStep,
        JSON.stringify(updated),
        updated.updatedAt,
        updated.id,
      );

    if (result.changes === 0) {
      throw new AppError(404, 'BILL_NOT_FOUND', `Bill not found: ${updated.id}`);
    }

    return updated;
  }

  delete(billId: string): void {
    const result = this.db.prepare('DELETE FROM bills WHERE id = ?').run(billId);
    if (result.changes === 0) {
      throw new AppError(404, 'BILL_NOT_FOUND', `Bill not found: ${billId}`);
    }
  }

  updateMeta(
    billId: string,
    patch: {
      merchantName?: string;
      currentStep?: BillStep;
      gst?: number;
      service?: number;
      discount?: number;
      printedTotal?: number | null;
    },
  ): BillRecord {
    const record = this.getById(billId);
    if (patch.merchantName !== undefined) record.merchantName = patch.merchantName.trim();
    if (patch.currentStep !== undefined) record.currentStep = patch.currentStep;
    if (patch.gst !== undefined) record.gst = fromPaise(toPaise(patch.gst));
    if (patch.service !== undefined) record.service = fromPaise(toPaise(patch.service));
    if (patch.discount !== undefined) record.discount = fromPaise(toPaise(patch.discount));
    if (patch.printedTotal !== undefined) {
      record.printedTotal =
        patch.printedTotal === null ? null : fromPaise(toPaise(patch.printedTotal));
    }
    return this.save(record);
  }

  addItem(
    billId: string,
    item: {
      id?: string;
      name: string;
      quantity: number;
      price: number;
      assignment?: { mode: SplitMode; allocations: ItemAllocationInput[] };
    },
  ): BillRecord {
    const record = this.getById(billId);
    const validPersonIds = new Set(record.people.map((p) => p.id));
    if (item.assignment) {
      for (const alloc of item.assignment.allocations) {
        if (!validPersonIds.has(alloc.personId)) {
          throw new AppError(
            400,
            'UNKNOWN_PERSON',
            `Person "${alloc.personId}" does not exist in this bill`,
          );
        }
      }
    }

    record.items.push({
      id: item.id || crypto.randomUUID(),
      name: item.name.trim(),
      quantity: item.quantity,
      price: fromPaise(toPaise(item.price)),
      assignment: item.assignment ?? { mode: 'equal', allocations: [] },
    });

    return this.save(record);
  }

  replaceItems(
    billId: string,
    items: Array<{
      id?: string;
      name: string;
      quantity: number;
      price: number;
      assignment?: { mode: SplitMode; allocations: ItemAllocationInput[] };
    }>,
  ): BillRecord {
    const record = this.getById(billId);
    const validPersonIds = new Set(record.people.map((p) => p.id));
    for (const item of items) {
      if (item.assignment) {
        for (const alloc of item.assignment.allocations) {
          if (!validPersonIds.has(alloc.personId)) {
            throw new AppError(
              400,
              'UNKNOWN_PERSON',
              `Person "${alloc.personId}" does not exist in this bill`,
            );
          }
        }
      }
    }

    record.items = items.map((item) => ({
      id: item.id || crypto.randomUUID(),
      name: item.name.trim(),
      quantity: item.quantity,
      price: fromPaise(toPaise(item.price)),
      assignment: item.assignment ?? { mode: 'equal', allocations: [] },
    }));

    return this.save(record);
  }

  updateItem(
    billId: string,
    itemId: string,
    patch: {
      name?: string;
      quantity?: number;
      price?: number;
      scalePriceWithQuantity?: boolean;
    },
  ): BillRecord {
    const record = this.getById(billId);
    const target = record.items.find((i) => i.id === itemId);
    if (!target) {
      throw new AppError(404, 'ITEM_NOT_FOUND', `Item not found: ${itemId}`);
    }

    if (patch.name !== undefined) {
      target.name = patch.name.trim();
    }

    if (patch.price !== undefined) {
      target.price = fromPaise(toPaise(patch.price));
      if (patch.quantity !== undefined) {
        target.quantity = patch.quantity;
      }
    } else if (patch.quantity !== undefined) {
      if (patch.scalePriceWithQuantity && target.quantity > 0) {
        const oldPricePaise = toPaise(target.price);
        const scaledPaise = Math.round((oldPricePaise * patch.quantity) / target.quantity);
        target.price = fromPaise(scaledPaise);
      }
      target.quantity = patch.quantity;
    }

    return this.save(record);
  }

  deleteItem(billId: string, itemId: string): BillRecord {
    const record = this.getById(billId);
    const prevLength = record.items.length;
    record.items = record.items.filter((i) => i.id !== itemId);
    if (record.items.length === prevLength) {
      throw new AppError(404, 'ITEM_NOT_FOUND', `Item not found: ${itemId}`);
    }
    return this.save(record);
  }

  addPerson(
    billId: string,
    personInput: { id?: string; name: string; isPayer?: boolean },
  ): BillRecord {
    const record = this.getById(billId);
    const id = personInput.id || crypto.randomUUID();

    if (record.people.some((p) => p.id === id)) {
      throw new AppError(409, 'DUPLICATE_PERSON_ID', `Person ID already exists: ${id}`);
    }

    const shouldBePayer =
      personInput.isPayer === true ||
      (personInput.isPayer !== false && record.people.length === 0);

    if (shouldBePayer) {
      for (const p of record.people) {
        p.isPayer = false;
      }
    }

    record.people.push({
      id,
      name: personInput.name.trim(),
      initial: extractInitial(personInput.name),
      isPayer: shouldBePayer,
    });

    return this.save(record);
  }

  updatePerson(billId: string, personId: string, name: string): BillRecord {
    const record = this.getById(billId);
    const person = record.people.find((p) => p.id === personId);
    if (!person) {
      throw new AppError(404, 'PERSON_NOT_FOUND', `Person not found: ${personId}`);
    }
    person.name = name.trim();
    person.initial = extractInitial(person.name);
    return this.save(record);
  }

  removePerson(billId: string, personId: string): BillRecord {
    const record = this.getById(billId);
    const idx = record.people.findIndex((p) => p.id === personId);
    if (idx === -1) {
      throw new AppError(404, 'PERSON_NOT_FOUND', `Person not found: ${personId}`);
    }

    const [removed] = record.people.splice(idx, 1);

    // If the removed person was payer and others remain, promote first remaining person
    if (removed.isPayer && record.people.length > 0 && !record.people.some((p) => p.isPayer)) {
      record.people[0].isPayer = true;
    }

    // Remove this person's allocations from all items
    for (const item of record.items) {
      item.assignment.allocations = item.assignment.allocations.filter(
        (a) => a.personId !== personId,
      );
    }

    // Remove payment status entry
    delete record.payments[personId];

    return this.save(record);
  }

  setPayer(billId: string, personId: string): BillRecord {
    const record = this.getById(billId);
    const target = record.people.find((p) => p.id === personId);
    if (!target) {
      throw new AppError(404, 'PERSON_NOT_FOUND', `Person not found: ${personId}`);
    }

    for (const p of record.people) {
      p.isPayer = p.id === personId;
    }

    // Clear paid state for the new payer (payer doesn't pay themselves)
    delete record.payments[personId];

    return this.save(record);
  }

  setPayerUpi(
    billId: string,
    upi: {
      upiId: string;
      payeeName: string;
      verified?: boolean;
      source?: 'qr' | 'manual' | 'sample';
    },
  ): BillRecord {
    const record = this.getById(billId);
    record.payerUpi = {
      upiId: upi.upiId.trim(),
      payeeName: upi.payeeName.trim(),
      verified: upi.verified ?? true,
      source: upi.source ?? 'manual',
    };
    return this.save(record);
  }

  assignItem(
    billId: string,
    itemId: string,
    assignment: { mode: SplitMode; allocations: ItemAllocationInput[] },
  ): BillRecord {
    const record = this.getById(billId);
    const item = record.items.find((i) => i.id === itemId);
    if (!item) {
      throw new AppError(404, 'ITEM_NOT_FOUND', `Item not found: ${itemId}`);
    }

    const validPersonIds = new Set(record.people.map((p) => p.id));
    for (const alloc of assignment.allocations) {
      if (!validPersonIds.has(alloc.personId)) {
        throw new AppError(
          400,
          'UNKNOWN_PERSON',
          `Person "${alloc.personId}" does not exist in this bill`,
        );
      }
    }

    item.assignment = {
      mode: assignment.mode,
      allocations: assignment.allocations.map((a) => ({
        personId: a.personId,
        ...(a.shares !== undefined ? { shares: a.shares } : {}),
        ...(a.percentage !== undefined ? { percentage: a.percentage } : {}),
      })),
    };

    return this.save(record);
  }

  setPaymentStatus(billId: string, personId: string, paid: boolean): BillRecord {
    const record = this.getById(billId);
    const person = record.people.find((p) => p.id === personId);
    if (!person) {
      throw new AppError(404, 'PERSON_NOT_FOUND', `Person not found: ${personId}`);
    }
    if (person.isPayer) {
      throw new AppError(
        400,
        'PAYER_CANNOT_BE_MARKED_PAID',
        'The payer cannot be marked as paid or unpaid',
      );
    }

    record.payments[personId] = {
      paid,
      paidAt: paid ? new Date().toISOString() : null,
    };

    return this.save(record);
  }
}
