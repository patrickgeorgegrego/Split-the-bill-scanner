export type BillStep = 'scan' | 'review' | 'people' | 'assign' | 'settle';

export type SplitMode = 'equal' | 'percentage' | 'shares';

export type TotalVerificationStatus = 'matched' | 'mismatch' | 'unverified';

export type SettlementStatus = 'payer' | 'paid' | 'unpaid';

export type UpiSource = 'qr' | 'manual' | 'sample' | null;

export interface Person {
  id: string;
  name: string;
  initial: string;
  isPayer: boolean;
}

export interface PayerUpiDetails {
  payeeName: string | null;
  upiId: string | null;
  verified: boolean;
  source: UpiSource;
}

export interface ItemAllocationInput {
  personId: string;
  /** Used when mode === 'shares' (positive integer, e.g., 1, 2). */
  shares?: number;
  /** Used when mode === 'percentage' (0..100, sum must equal 100). */
  percentage?: number;
}

export interface ComputedItemAllocation {
  personId: string;
  shares: number | null;
  percentage: number | null;
  amount: number;
  amountPaise: number;
}

export interface ItemAssignment {
  mode: SplitMode;
  isAssigned: boolean;
  allocations: ComputedItemAllocation[];
}

export interface BillItem {
  id: string;
  name: string;
  quantity: number;
  /** Line total in INR (e.g. 120.00 for 4x Malabar Porotta). */
  price: number;
  pricePaise: number;
  assignment: ItemAssignment;
}

export interface TotalVerification {
  status: TotalVerificationStatus;
  matchesPrintedTotal: boolean;
  printedTotal: number | null;
  printedTotalPaise: number | null;
  calculatedTotal: number;
  calculatedTotalPaise: number;
  /** calculatedTotal - printedTotal (0 when matched, null when printedTotal is absent). */
  difference: number | null;
  differencePaise: number | null;
}

export interface PersonSettlement {
  personId: string;
  name: string;
  initial: string;
  isPayer: boolean;
  itemsSubtotal: number;
  itemsSubtotalPaise: number;
  gstShare: number;
  gstSharePaise: number;
  serviceShare: number;
  serviceSharePaise: number;
  discountShare: number;
  discountSharePaise: number;
  extrasNetShare: number;
  extrasNetSharePaise: number;
  totalShare: number;
  totalSharePaise: number;
  status: SettlementStatus;
  paidAt: string | null;
  upiDeepLink: string | null;
}

export interface BillSummary {
  itemCount: number;
  assignedItemsCount: number;
  isFullyAssigned: boolean;
  itemsSubtotal: number;
  itemsSubtotalPaise: number;
  assignedItemsSubtotal: number;
  assignedItemsSubtotalPaise: number;
  unassignedItemsSubtotal: number;
  unassignedItemsSubtotalPaise: number;
  gst: number;
  gstPaise: number;
  service: number;
  servicePaise: number;
  discount: number;
  discountPaise: number;
  extrasNet: number;
  extrasNetPaise: number;
  calculatedTotal: number;
  calculatedTotalPaise: number;
  totalVerification: TotalVerification;
  paidCount: number;
  totalDebtorsCount: number;
}

export interface BillRecord {
  id: string;
  version: '1.0';
  currency: 'INR';
  currentStep: BillStep;
  merchantName: string;
  gst: number;
  service: number;
  discount: number;
  printedTotal: number | null;
  items: Array<{
    id: string;
    name: string;
    quantity: number;
    price: number;
    assignment: {
      mode: SplitMode;
      allocations: ItemAllocationInput[];
    };
  }>;
  people: Person[];
  payerUpi: PayerUpiDetails;
  payments: Record<string, { paid: boolean; paidAt: string | null }>;
  createdAt: string;
  updatedAt: string;
}

export interface BillView {
  id: string;
  version: '1.0';
  currency: 'INR';
  currentStep: BillStep;
  merchantName: string;
  gst: number;
  service: number;
  discount: number;
  printedTotal: number | null;
  items: BillItem[];
  people: Person[];
  payerUpi: PayerUpiDetails;
  summary: BillSummary;
  settlements: PersonSettlement[];
  createdAt: string;
  updatedAt: string;
}

export interface ParsedReceiptData {
  merchantName: string;
  items: Array<{
    name: string;
    quantity: number;
    price: number;
  }>;
  gst: number;
  service: number;
  discount: number;
  printedTotal: number | null;
  rawText: string;
  ocrEngine: 'gemini' | 'tesseract' | 'text-parser';
  confidence: 'high' | 'medium' | 'low';
}

export interface DecodedUpiPayload {
  upiId: string;
  payeeName: string | null;
  currency: string;
  rawUri: string;
  verified: boolean;
}
