import type {
  Invoice,
  InvoiceLineItem,
  Receipt,
  ServiceDefinition,
  ServiceType,
} from '../types/domain';

export const SERVICES_CATALOG: ServiceDefinition[] = [
  {
    id: 'visa',
    label: 'Visa Processing',
    shortLabel: 'Visa',
    defaultTaxMode: 'on-sc',
    defaultGstRate: 18,
    sacCode: '998555',
    description: 'Country checklists, 10-stage VisaCase pipeline, embassy/VFS pass-through.',
    workflowSteps: ['Enquiry', 'Country Checklist', 'Doc AI OCR & Photo', 'VFS / Embassy Filing', 'Decision & Passport Return'],
    requiredFields: ['country', 'visaType', 'entryType', 'processingTier', 'travelDate'],
  },
  {
    id: 'flight',
    label: 'Flight Booking',
    shortLabel: 'Flight',
    defaultTaxMode: 'on-sc',
    defaultGstRate: 18,
    sacCode: '998551',
    description: 'Manual PNR, 13-digit ticket duplicate guard, fare breakup, refund/credit note.',
    workflowSteps: ['Manual Itinerary & Fare', 'Markup & Quote', 'Customer Acceptance', 'PNR & 13-Digit Ticket', 'Flight Ledger & E-Ticket Delivery'],
    requiredFields: ['pnr', 'ticketNo', 'airline', 'sector', 'cabin', 'departureDate'],
  },
  {
    id: 'hotel',
    label: 'Hotel Booking',
    shortLabel: 'Hotel',
    defaultTaxMode: 'on-wp',
    defaultGstRate: 12,
    sacCode: '996311',
    description: 'Room category, meal plan, confirmation ref, free-cancellation deadline.',
    workflowSteps: ['Property Shortlist', 'DMC/Hotel Rate Quote', 'Confirmation & Voucher', 'Free-Cancel Alert', 'Check-in Delivery'],
    requiredFields: ['hotelName', 'city', 'checkIn', 'checkOut', 'roomPlan', 'confirmationNo'],
  },
  {
    id: 'tour_package',
    label: 'Tour Package',
    shortLabel: 'Tour Pkg',
    defaultTaxMode: 'on-wp',
    defaultGstRate: 5,
    sacCode: '998554',
    description: 'Multi-day itinerary, DMC costing, inclusions, group code & GST 5% SAC 998554.',
    workflowSteps: ['Day-Wise Itinerary', 'DMC Costing & Margin', 'Group Code Allocation', 'Supplier Vouchers', 'Pre-Trip to Feedback'],
    requiredFields: ['destination', 'nightsDays', 'inclusions', 'groupCode'],
  },
  {
    id: 'dummy_ticket',
    label: 'Dummy Ticket',
    shortLabel: 'Dummy Tkt',
    defaultTaxMode: 'on-wp',
    defaultGstRate: 18,
    sacCode: '998551',
    description: 'Verifiable hold PNR for visa filing with 48h/7d/14d validity tracking.',
    workflowSteps: ['Route & Visa Dates', 'Verifiable Hold PNR', 'Validity Timer (48h/7d/14d)', 'Attach to Visa Case', 'Auto-Expiry Notice'],
    requiredFields: ['holdPnr', 'airline', 'sector', 'validity', 'visaPurpose'],
  },
  {
    id: 'dummy_hotel',
    label: 'Dummy Hotel Booking',
    shortLabel: 'Dummy Hotel',
    defaultTaxMode: 'on-wp',
    defaultGstRate: 18,
    sacCode: '998552',
    description: 'Verifiable hotel reservation proof with free-cancellation reference.',
    workflowSteps: ['Embassy Stay Dates', 'Reservation ID Hold', 'Free-Cancel Deadline', 'Attach to Visa Checklist', 'Release Post-Decision'],
    requiredFields: ['hotelName', 'city', 'checkIn', 'checkOut', 'reservationId'],
  },
  {
    id: 'us_visa_appt',
    label: 'US Visa Appointment',
    shortLabel: 'US Appt',
    defaultTaxMode: 'on-sc',
    defaultGstRate: 18,
    sacCode: '998555',
    description: 'DS-160 AA00... tracking, MRV receipt pass-through, VAC/OFC + Consular dates.',
    workflowSteps: ['DS-160 Confirmation', 'MRV Fee Pass-Through', 'VAC / OFC Slot', 'Consular Interview', 'Passport Pickup'],
    requiredFields: ['ds160No', 'visaClass', 'mrvReceipt', 'vacCityDate', 'consularCityDate'],
  },
  {
    id: 'attestation',
    label: 'Attestation & Apostille',
    shortLabel: 'Attestation',
    defaultTaxMode: 'on-wp',
    defaultGstRate: 18,
    sacCode: '998599',
    description: 'Authority chain tracking (Notary -> SDM -> MEA/HRD -> Embassy) & courier POD.',
    workflowSteps: ['Original Doc Intake', 'Notary & SDM / HRD', 'MEA Apostille Sticker', 'Embassy Stamp', 'Courier POD Delivery'],
    requiredFields: ['documentType', 'destCountry', 'authorityChain', 'stickerRef', 'courierPod'],
  },
  {
    id: 'insurance',
    label: 'Travel Insurance',
    shortLabel: 'Insurance',
    defaultTaxMode: 'on-sc',
    defaultGstRate: 18,
    sacCode: '997134',
    description: 'Schengen/Global plans ($50k/$100k/€30k), policy no., trip dates & age band.',
    workflowSteps: ['Age Band & Coverage', 'Insurer Quote', 'Policy Issuance', 'Certificate Delivery', 'Claim Support'],
    requiredFields: ['insurer', 'coverage', 'policyNo', 'tripDates', 'ageBand'],
  },
];

export function getServiceDef(type: ServiceType): ServiceDefinition {
  return SERVICES_CATALOG.find((s) => s.id === type) ?? SERVICES_CATALOG[0];
}

export function round2(val: number): number {
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

export interface ComputedLineMetrics {
  suppTot: number;
  taxable: number;
  gstAmount: number;
  cgst: number;
  sgst: number;
  igst: number;
  netTotal: number;
  agentTot: number;
  income: number;
}

/**
 * Exact Traventry line-item accounting engine:
 * - suppTot = (baseCost + supplierSc) * qty
 * - on-sc taxable = customerSc * qty
 * - on-wp taxable = (baseCost + supplierSc + customerSc - discount) * qty
 * - gstAmount = taxable * (gstRate / 100)
 * - netTotal = (baseCost + supplierSc + customerSc - discount) * qty + gstAmount + chargesOnTotal + roundOff
 * - income = (netTotal - gstAmount) - suppTot - agentComm
 */
export function calcLineItem(
  item: Pick<
    InvoiceLineItem,
    | 'baseCost'
    | 'supplierSc'
    | 'customerSc'
    | 'discount'
    | 'qty'
    | 'taxMode'
    | 'gstRate'
    | 'chargesOnTotal'
    | 'roundOff'
    | 'agentComm'
  >,
  isInterState: boolean
): ComputedLineMetrics {
  const safeNum = (v: number) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const qty = Math.max(1, Math.floor(safeNum(item.qty)) || 1);
  const baseCost = Math.max(0, safeNum(item.baseCost));
  const supplierSc = Math.max(0, safeNum(item.supplierSc));
  const customerSc = safeNum(item.customerSc);
  const discount = Math.max(0, safeNum(item.discount));
  const gstRate = Math.max(0, Math.min(100, safeNum(item.gstRate)));
  const chargesOnTotal = safeNum(item.chargesOnTotal);
  const roundOff = safeNum(item.roundOff);
  const agentComm = Math.max(0, safeNum(item.agentComm));

  const suppTot = round2((baseCost + supplierSc) * qty);
  const subTotalBeforeGst = (baseCost + supplierSc + customerSc - discount) * qty;
  const rawTaxable = item.taxMode === 'on-sc' ? customerSc * qty : subTotalBeforeGst;
  const taxable = round2(Math.max(0, rawTaxable));
  const gstAmount = round2(taxable * (gstRate / 100));

  const cgst = isInterState ? 0 : round2(gstAmount / 2);
  const sgst = isInterState ? 0 : round2(gstAmount - cgst);
  const igst = isInterState ? gstAmount : 0;

  const netTotal = round2(subTotalBeforeGst + gstAmount + chargesOnTotal + roundOff);
  const agentTot = round2(agentComm);
  const income = round2(netTotal - gstAmount - suppTot - agentComm);

  return {
    suppTot,
    taxable,
    gstAmount,
    cgst,
    sgst,
    igst,
    netTotal,
    agentTot,
    income,
  };
}

/**
 * Reverse Calculation (calc_sc_from_net):
 * Given a target Net Total, back-calculate Customer Service Charge (customerSc) automatically.
 * Accurately handles both positive-taxable and zero-taxable (loss/discount) targets.
 */
export function calcScFromNet(
  item: Pick<
    InvoiceLineItem,
    'baseCost' | 'supplierSc' | 'discount' | 'qty' | 'taxMode' | 'gstRate' | 'chargesOnTotal' | 'roundOff'
  >,
  targetNetTotal: number
): number {
  const safeNum = (v: number) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  if (!Number.isFinite(targetNetTotal)) return 0;

  const qty = Math.max(1, Math.floor(safeNum(item.qty)) || 1);
  const baseCost = Math.max(0, safeNum(item.baseCost));
  const supplierSc = Math.max(0, safeNum(item.supplierSc));
  const discount = Math.max(0, safeNum(item.discount));
  const gstRate = Math.max(0, Math.min(100, safeNum(item.gstRate)));
  const chargesOnTotal = safeNum(item.chargesOnTotal);
  const roundOff = safeNum(item.roundOff);

  const factor = 1 + gstRate / 100;
  const netMinusExtras = targetNetTotal - chargesOnTotal - roundOff;

  if (item.taxMode === 'on-sc') {
    const fixedPart = (baseCost + supplierSc - discount) * qty;
    // If target net is at or below fixedPart, customerSc <= 0 so GST on SC is 0
    if (netMinusExtras <= fixedPart) {
      return round2((netMinusExtras - fixedPart) / qty);
    }
    const rawSc = (netMinusExtras - fixedPart) / (qty * factor);
    return round2(rawSc);
  } else {
    // on-wp: if netMinusExtras <= 0, taxable is clamped to 0 so GST is 0
    if (netMinusExtras <= 0) {
      return round2(netMinusExtras / qty - baseCost - supplierSc + discount);
    }
    const rawSc = netMinusExtras / (qty * factor) - baseCost - supplierSc + discount;
    return round2(rawSc);
  }
}

export interface InvoiceTotals {
  suppTotal: number;
  taxableTotal: number;
  cgstTotal: number;
  sgstTotal: number;
  igstTotal: number;
  gstTotal: number;
  agentTotal: number;
  incomeTotal: number;
  subNetTotal: number;
  grandTotal: number;
}

export function calcInvoiceTotals(
  lines: InvoiceLineItem[],
  invoiceRoundOff: number,
  isInterState: boolean
): InvoiceTotals {
  const acc = lines.reduce(
    (sum, line) => {
      const m = calcLineItem(line, isInterState);
      return {
        suppTotal: round2(sum.suppTotal + m.suppTot),
        taxableTotal: round2(sum.taxableTotal + m.taxable),
        cgstTotal: round2(sum.cgstTotal + m.cgst),
        sgstTotal: round2(sum.sgstTotal + m.sgst),
        igstTotal: round2(sum.igstTotal + m.igst),
        gstTotal: round2(sum.gstTotal + m.gstAmount),
        agentTotal: round2(sum.agentTotal + m.agentTot),
        incomeTotal: round2(sum.incomeTotal + m.income),
        subNetTotal: round2(sum.subNetTotal + m.netTotal),
      };
    },
    {
      suppTotal: 0,
      taxableTotal: 0,
      cgstTotal: 0,
      sgstTotal: 0,
      igstTotal: 0,
      gstTotal: 0,
      agentTotal: 0,
      incomeTotal: 0,
      subNetTotal: 0,
    }
  );

  const safeRoundOff = Number.isFinite(Number(invoiceRoundOff)) ? Number(invoiceRoundOff) : 0;
  return {
    ...acc,
    grandTotal: round2(acc.subNetTotal + safeRoundOff),
  };
}

export function isInterStateGST(agencyStateCode: string, customerStateCode: string): boolean {
  if (!agencyStateCode || !customerStateCode) return false;
  return agencyStateCode.trim().padStart(2, '0') !== customerStateCode.trim().padStart(2, '0');
}

export function getInvoicePaidAmount(invoiceId: string, receipts: Receipt[]): number {
  let total = 0;
  for (const r of receipts) {
    for (const alloc of r.allocations) {
      if (alloc.invoiceId === invoiceId) {
        total += alloc.allocatedAmount;
      }
    }
  }
  return round2(total);
}

export function formatINR(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const neg = safe < 0;
  const abs = Math.abs(safe);
  const formatted = new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(abs);
  return `${neg ? '-' : ''}₹${formatted}`;
}

/**
 * ASCII-safe INR formatter for PDF engines (jsPDF Helvetica lacks the ₹ glyph).
 */
export function formatINRAscii(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const neg = safe < 0;
  const abs = Math.abs(safe);
  const formatted = new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(abs);
  return `${neg ? '-' : ''}Rs. ${formatted}`;
}

export function amountInWordsINR(amount: number): string {
  const safe = Number.isFinite(amount) ? round2(amount) : 0;
  const isNeg = safe < 0;
  const abs = Math.abs(safe);
  const rupees = Math.floor(abs);
  const paise = Math.round((abs - rupees) * 100);

  const ones = [
    '',
    'One',
    'Two',
    'Three',
    'Four',
    'Five',
    'Six',
    'Seven',
    'Eight',
    'Nine',
    'Ten',
    'Eleven',
    'Twelve',
    'Thirteen',
    'Fourteen',
    'Fifteen',
    'Sixteen',
    'Seventeen',
    'Eighteen',
    'Nineteen',
  ];
  const tens = [
    '',
    '',
    'Twenty',
    'Thirty',
    'Forty',
    'Fifty',
    'Sixty',
    'Seventy',
    'Eighty',
    'Ninety',
  ];

  const twoDigits = (n: number): string => {
    if (n === 0) return '';
    if (n < 20) return ones[n];
    const t = Math.floor(n / 10);
    const o = n % 10;
    return `${tens[t]}${o ? ' ' + ones[o] : ''}`;
  };

  const threeDigits = (n: number): string => {
    const h = Math.floor(n / 100);
    const rem = n % 100;
    if (h && rem) return `${ones[h]} Hundred ${twoDigits(rem)}`;
    if (h) return `${ones[h]} Hundred`;
    return twoDigits(rem);
  };

  const indianIntWords = (n: number): string => {
    if (n === 0) return '';
    const parts: string[] = [];
    const crore = Math.floor(n / 10000000);
    const lakh = Math.floor((n % 10000000) / 100000);
    const thousand = Math.floor((n % 100000) / 1000);
    const rest = n % 1000;

    if (crore) {
      parts.push(`${crore >= 1000 ? indianIntWords(crore) : threeDigits(crore)} Crore`);
    }
    if (lakh) parts.push(`${twoDigits(lakh)} Lakh`);
    if (thousand) parts.push(`${twoDigits(thousand)} Thousand`);
    if (rest) parts.push(threeDigits(rest));
    return parts.join(' ');
  };

  if (rupees === 0 && paise === 0) return 'Indian Rupees Zero Only';

  let result = `${isNeg ? 'Minus ' : ''}Indian Rupees ${indianIntWords(rupees) || 'Zero'}`;
  if (paise > 0) {
    result += ` and ${twoDigits(paise)} Paise`;
  }
  return `${result} Only`;
}

export interface FlightCancellationCalc {
  airlineApprovedRefund: number;
  customerRefundPayable: number;
  agencyRetainedFee: number;
}

export function calcFlightCancellation(
  netFare: number,
  customerTotal: number,
  airlinePenalty: number,
  agencyCancelFee: number
): FlightCancellationCalc {
  const safeNet = Math.max(0, Number.isFinite(netFare) ? netFare : 0);
  const safeCust = Math.max(0, Number.isFinite(customerTotal) ? customerTotal : 0);
  const safePen = Math.max(0, Number.isFinite(airlinePenalty) ? airlinePenalty : 0);
  const safeFee = Math.max(0, Number.isFinite(agencyCancelFee) ? agencyCancelFee : 0);

  const airlineApprovedRefund = round2(Math.max(0, safeNet - safePen));
  const customerRefundPayable = round2(Math.max(0, safeCust - safePen - safeFee));
  return {
    airlineApprovedRefund,
    customerRefundPayable,
    agencyRetainedFee: round2(safeFee),
  };
}

export interface DoubleEntrySummary {
  totalBilledDR: number;
  totalReceiptsCR: number;
  totalReceivableCR: number;
  totalCreditsCheck: number;
  isBalanced: boolean;
}

/**
 * Customer Account Double-Entry Check:
 * Total Invoiced (DR) === Total Receipts Allocated (CR) + Total Closing Receivable Balance (CR)
 */
export function verifyCustomerDoubleEntry(
  invoices: Invoice[],
  receipts: Receipt[],
  agencyStateCode: string
): DoubleEntrySummary {
  const activeInvoices = invoices.filter((inv) => !inv.isDummy);
  const totalBilledDR = round2(
    activeInvoices.reduce((acc, inv) => {
      const inter = isInterStateGST(agencyStateCode, inv.customerStateCode);
      const totals = calcInvoiceTotals(inv.lines, inv.invoiceRoundOff, inter);
      return acc + totals.grandTotal;
    }, 0)
  );

  const totalReceiptsCR = round2(
    activeInvoices.reduce((acc, inv) => acc + getInvoicePaidAmount(inv.id, receipts), 0)
  );

  const totalReceivableCR = round2(totalBilledDR - totalReceiptsCR);
  const totalCreditsCheck = round2(totalReceiptsCR + totalReceivableCR);

  return {
    totalBilledDR,
    totalReceiptsCR,
    totalReceivableCR,
    totalCreditsCheck,
    isBalanced: Math.abs(totalBilledDR - totalCreditsCheck) < 0.01,
  };
}
