import type {
  BillItem,
  BillRecord,
  BillSummary,
  BillView,
  ComputedItemAllocation,
  PersonSettlement,
  SplitMode,
} from '../types/bill.js';
import { allocateByWeights, formatPaisePlain, fromPaise, toPaise } from './money.js';
import { buildUpiDeepLink, isValidUpiId } from './upiService.js';

function computeItemAllocations(
  pricePaise: number,
  mode: SplitMode,
  rawAllocations: BillRecord['items'][number]['assignment']['allocations'],
  validPersonIds: Set<string>,
): { isAssigned: boolean; allocations: ComputedItemAllocation[] } {
  const filtered = rawAllocations.filter((a) => validPersonIds.has(a.personId));
  if (filtered.length === 0) {
    return { isAssigned: false, allocations: [] };
  }

  if (mode === 'equal') {
    const amounts = allocateByWeights(
      pricePaise,
      filtered.map(() => 1),
    );
    return {
      isAssigned: true,
      allocations: filtered.map((a, idx) => ({
        personId: a.personId,
        shares: null,
        percentage: null,
        amountPaise: amounts[idx],
        amount: fromPaise(amounts[idx]),
      })),
    };
  }

  if (mode === 'shares') {
    const active = filtered.filter((a) => (a.shares ?? 0) > 0);
    if (active.length === 0) {
      return { isAssigned: false, allocations: [] };
    }
    const amounts = allocateByWeights(
      pricePaise,
      active.map((a) => a.shares ?? 1),
    );
    return {
      isAssigned: true,
      allocations: active.map((a, idx) => ({
        personId: a.personId,
        shares: a.shares ?? 1,
        percentage: null,
        amountPaise: amounts[idx],
        amount: fromPaise(amounts[idx]),
      })),
    };
  }

  // mode === 'percentage'
  const active = filtered.filter((a) => (a.percentage ?? 0) >= 0);
  const pctSum = active.reduce((acc, a) => acc + (a.percentage ?? 0), 0);
  if (active.length === 0 || Math.abs(pctSum - 100) > 0.05) {
    return { isAssigned: false, allocations: [] };
  }

  const amounts = allocateByWeights(
    pricePaise,
    active.map((a) => a.percentage ?? 0),
  );
  return {
    isAssigned: true,
    allocations: active.map((a, idx) => ({
      personId: a.personId,
      shares: null,
      percentage: a.percentage ?? 0,
      amountPaise: amounts[idx],
      amount: fromPaise(amounts[idx]),
    })),
  };
}

/**
 * Compute the complete authoritative BillView (items, summary, total verification,
 * proportional tax/service/discount shares, per-person settlements, and UPI deep links)
 * from a persisted or stateless BillRecord.
 */
export function computeBillView(record: BillRecord): BillView {
  const validPersonIds = new Set(record.people.map((p) => p.id));

  const items: BillItem[] = record.items.map((item) => {
    const pricePaise = toPaise(item.price);
    const { isAssigned, allocations } = computeItemAllocations(
      pricePaise,
      item.assignment.mode,
      item.assignment.allocations,
      validPersonIds,
    );

    return {
      id: item.id,
      name: item.name,
      quantity: item.quantity,
      price: fromPaise(pricePaise),
      pricePaise,
      assignment: {
        mode: item.assignment.mode,
        isAssigned,
        allocations,
      },
    };
  });

  const itemsSubtotalPaise = items.reduce((acc, item) => acc + item.pricePaise, 0);
  const assignedItems = items.filter((item) => item.assignment.isAssigned);
  const assignedItemsSubtotalPaise = assignedItems.reduce(
    (acc, item) => acc + item.pricePaise,
    0,
  );
  const unassignedItemsSubtotalPaise = itemsSubtotalPaise - assignedItemsSubtotalPaise;

  const gstPaise = toPaise(record.gst);
  const servicePaise = toPaise(record.service);
  const discountPaise = toPaise(record.discount);
  const extrasNetPaise = gstPaise + servicePaise - discountPaise;
  const calculatedTotalPaise = Math.max(0, itemsSubtotalPaise + extrasNetPaise);

  const printedTotalPaise =
    record.printedTotal !== null && record.printedTotal !== undefined
      ? toPaise(record.printedTotal)
      : null;

  const differencePaise =
    printedTotalPaise !== null ? calculatedTotalPaise - printedTotalPaise : null;

  const matchesPrintedTotal = differencePaise !== null && differencePaise === 0;
  const verificationStatus =
    printedTotalPaise === null
      ? 'unverified'
      : matchesPrintedTotal
        ? 'matched'
        : 'mismatch';

  // Aggregate per-person item subtotals in paise
  const personItemTotalsPaise = new Map<string, number>();
  for (const person of record.people) {
    personItemTotalsPaise.set(person.id, 0);
  }
  for (const item of items) {
    for (const alloc of item.assignment.allocations) {
      personItemTotalsPaise.set(
        alloc.personId,
        (personItemTotalsPaise.get(alloc.personId) ?? 0) + alloc.amountPaise,
      );
    }
  }

  // Proportional distribution of GST, Service, and Discount across people
  // based on their assigned item subtotals (Hamilton largest-remainder in integer paise).
  const weights = record.people.map((p) => personItemTotalsPaise.get(p.id) ?? 0);
  const hasAnyAssignedWeight = weights.some((w) => w > 0);

  const gstShares = hasAnyAssignedWeight
    ? allocateByWeights(gstPaise, weights)
    : record.people.map(() => 0);
  const serviceShares = hasAnyAssignedWeight
    ? allocateByWeights(servicePaise, weights)
    : record.people.map(() => 0);
  const discountShares = hasAnyAssignedWeight
    ? allocateByWeights(discountPaise, weights)
    : record.people.map(() => 0);

  const payer = record.people.find((p) => p.isPayer) ?? null;
  const effectiveUpiId =
    record.payerUpi.upiId && isValidUpiId(record.payerUpi.upiId)
      ? record.payerUpi.upiId
      : null;
  const effectivePayeeName =
    record.payerUpi.payeeName || payer?.name || 'Payer';

  const settlements: PersonSettlement[] = record.people.map((person, idx) => {
    const itemsSharePaise = personItemTotalsPaise.get(person.id) ?? 0;
    const gstSharePaise = gstShares[idx] ?? 0;
    const serviceSharePaise = serviceShares[idx] ?? 0;
    const discountSharePaise = discountShares[idx] ?? 0;
    const extrasNetSharePaise = gstSharePaise + serviceSharePaise - discountSharePaise;
    const totalSharePaise = Math.max(0, itemsSharePaise + extrasNetSharePaise);

    const paymentRecord = record.payments[person.id];
    const isPaid = !person.isPayer && Boolean(paymentRecord?.paid);
    const status = person.isPayer ? 'payer' : isPaid ? 'paid' : 'unpaid';

    const upiDeepLink =
      !person.isPayer && effectiveUpiId && totalSharePaise > 0
        ? buildUpiDeepLink({
            upiId: effectiveUpiId,
            payeeName: effectivePayeeName,
            amountFormatted: formatPaisePlain(totalSharePaise),
            merchantName: record.merchantName,
          })
        : null;

    return {
      personId: person.id,
      name: person.name,
      initial: person.initial,
      isPayer: person.isPayer,
      itemsSubtotal: fromPaise(itemsSharePaise),
      itemsSubtotalPaise: itemsSharePaise,
      gstShare: fromPaise(gstSharePaise),
      gstSharePaise,
      serviceShare: fromPaise(serviceSharePaise),
      serviceSharePaise,
      discountShare: fromPaise(discountSharePaise),
      discountSharePaise,
      extrasNetShare: fromPaise(extrasNetSharePaise),
      extrasNetSharePaise,
      totalShare: fromPaise(totalSharePaise),
      totalSharePaise,
      status,
      paidAt: isPaid ? paymentRecord?.paidAt ?? null : null,
      upiDeepLink,
    };
  });

  const debtors = settlements.filter((s) => !s.isPayer && s.totalSharePaise > 0);
  const paidCount = debtors.filter((s) => s.status === 'paid').length;

  const summary: BillSummary = {
    itemCount: items.length,
    assignedItemsCount: assignedItems.length,
    isFullyAssigned: items.length > 0 && assignedItems.length === items.length,
    itemsSubtotal: fromPaise(itemsSubtotalPaise),
    itemsSubtotalPaise,
    assignedItemsSubtotal: fromPaise(assignedItemsSubtotalPaise),
    assignedItemsSubtotalPaise,
    unassignedItemsSubtotal: fromPaise(unassignedItemsSubtotalPaise),
    unassignedItemsSubtotalPaise,
    gst: fromPaise(gstPaise),
    gstPaise,
    service: fromPaise(servicePaise),
    servicePaise,
    discount: fromPaise(discountPaise),
    discountPaise,
    extrasNet: fromPaise(extrasNetPaise),
    extrasNetPaise,
    calculatedTotal: fromPaise(calculatedTotalPaise),
    calculatedTotalPaise,
    totalVerification: {
      status: verificationStatus,
      matchesPrintedTotal,
      printedTotal: printedTotalPaise !== null ? fromPaise(printedTotalPaise) : null,
      printedTotalPaise,
      calculatedTotal: fromPaise(calculatedTotalPaise),
      calculatedTotalPaise,
      difference: differencePaise !== null ? fromPaise(differencePaise) : null,
      differencePaise,
    },
    paidCount,
    totalDebtorsCount: debtors.length,
  };

  return {
    id: record.id,
    version: record.version,
    currency: record.currency,
    currentStep: record.currentStep,
    merchantName: record.merchantName,
    gst: fromPaise(gstPaise),
    service: fromPaise(servicePaise),
    discount: fromPaise(discountPaise),
    printedTotal: printedTotalPaise !== null ? fromPaise(printedTotalPaise) : null,
    items,
    people: record.people,
    payerUpi: record.payerUpi,
    summary,
    settlements,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}
