import type {
  AppState,
  Invoice,
  LedgerEntry,
  LedgerType,
  Receipt,
  Tenant,
} from '../types/domain';
import {
  calcInvoiceTotals,
  calcLineItem,
  isInterStateGST,
  round2,
  verifyCustomerDoubleEntry,
  type DoubleEntrySummary,
} from './accounting';

export interface LedgerScheduleRow {
  entry: LedgerEntry;
  runningBalance: number;
}

export interface LedgerSchedule {
  ledgerType: LedgerType;
  title: string;
  subtitle: string;
  openingBalance: number;
  periodCredits: number;
  periodDebits: number;
  closingBalance: number;
  rows: LedgerScheduleRow[];
}

export interface CustomerAccountSummaryRow {
  customerId: string;
  customerName: string;
  invoiceCount: number;
  billed: number;
  received: number;
  closingReceivable: number;
  advanceCredit: number;
}

export interface BalanceSheetLine {
  label: string;
  detail: string;
  amount: number;
}

export interface MonthlyBalanceSheet {
  asOfLabel: string;
  assets: BalanceSheetLine[];
  liabilities: BalanceSheetLine[];
  equity: BalanceSheetLine[];
  totalAssets: number;
  totalLiabilities: number;
  totalEquity: number;
  totalLiabilitiesAndEquity: number;
  variance: number;
  isBalanced: boolean;
}

export interface PeriodOperatingSummary {
  invoiceCount: number;
  receiptCount: number;
  grossBilled: number;
  taxableValue: number;
  cgstOutput: number;
  sgstOutput: number;
  igstOutput: number;
  totalGstOutput: number;
  supplierCost: number;
  flightSupplierCost: number;
  nonFlightSupplierCost: number;
  agentCommission: number;
  grossAgencyMargin: number;
  invoiceRoundOff: number;
  platformUsageExpense: number;
  netOperatingProfit: number;
}

export interface MonthlyFinancialReportData {
  tenant: Tenant;
  period: string; // 'YYYY-MM' or 'ALL'
  periodLabel: string;
  asOfDate: string;
  generatedAt: string;
  generatedBy: string;
  generatedRole: string;
  usageLedger: LedgerSchedule;
  flightLedger: LedgerSchedule;
  customerLedger: LedgerSchedule;
  doubleEntry: DoubleEntrySummary;
  customerSummaries: CustomerAccountSummaryRow[];
  balanceSheet: MonthlyBalanceSheet;
  periodOperating: PeriodOperatingSummary;
  cumulativeOperating: PeriodOperatingSummary;
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export function formatReportPeriodLabel(period: string): string {
  if (!period || period === 'ALL') return 'All Periods (Cumulative)';
  const match = /^(\d{4})-(\d{2})$/.exec(period.trim());
  if (!match) return period;
  const year = Number(match[1]);
  const monthIdx = Number(match[2]) - 1;
  if (monthIdx < 0 || monthIdx > 11) return period;
  return `${MONTH_NAMES[monthIdx]} ${year}`;
}

export function getPeriodEndDate(period: string): string {
  if (!period || period === 'ALL') return '2026-12-31';
  const match = /^(\d{4})-(\d{2})$/.exec(period.trim());
  if (!match) return '2026-12-31';
  const year = Number(match[1]);
  const month = Number(match[2]);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${match[1]}-${match[2]}-${String(lastDay).padStart(2, '0')}`;
}

export function getAvailableReportMonths(state: AppState, tenantId: string): string[] {
  const months = new Set<string>();
  const addMonth = (iso?: string) => {
    if (!iso || iso.length < 7) return;
    const ym = iso.slice(0, 7);
    if (/^\d{4}-\d{2}$/.test(ym)) months.add(ym);
  };

  state.ledgerEntries
    .filter((e) => e.tenantId === tenantId)
    .forEach((e) => addMonth(e.date));
  state.invoices
    .filter((i) => i.tenantId === tenantId && !i.isDummy)
    .forEach((i) => addMonth(i.txnDate));
  state.receipts
    .filter((r) => r.tenantId === tenantId)
    .forEach((r) => addMonth(r.date));

  if (months.size === 0) {
    months.add('2026-12');
  }

  return Array.from(months).sort((a, b) => b.localeCompare(a));
}

function entryMonth(iso: string): string {
  return (iso || '').slice(0, 7);
}

function buildLedgerSchedule(
  allTenantEntries: LedgerEntry[],
  ledgerType: LedgerType,
  title: string,
  subtitle: string,
  period: string,
  debitIncreasesBalance: boolean
): LedgerSchedule {
  const filtered = allTenantEntries
    .filter((e) => e.ledgerType === ledgerType)
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));

  const signedDelta = (e: LedgerEntry) => {
    if (debitIncreasesBalance) {
      return e.txnType === 'DEBIT' ? e.amount : -e.amount;
    }
    return e.txnType === 'CREDIT' ? e.amount : -e.amount;
  };

  let openingBalance = 0;
  let periodCredits = 0;
  let periodDebits = 0;
  const periodEntries: LedgerEntry[] = [];

  for (const e of filtered) {
    const ym = entryMonth(e.date);
    if (period !== 'ALL' && ym < period) {
      openingBalance = round2(openingBalance + signedDelta(e));
    } else if (period === 'ALL' || ym === period) {
      periodEntries.push(e);
      if (e.txnType === 'CREDIT') {
        periodCredits = round2(periodCredits + e.amount);
      } else {
        periodDebits = round2(periodDebits + e.amount);
      }
    }
  }

  let running = openingBalance;
  const rows: LedgerScheduleRow[] = periodEntries.map((entry) => {
    running = round2(running + signedDelta(entry));
    return { entry, runningBalance: running };
  });

  return {
    ledgerType,
    title,
    subtitle,
    openingBalance: round2(openingBalance),
    periodCredits: round2(periodCredits),
    periodDebits: round2(periodDebits),
    closingBalance: round2(running),
    rows,
  };
}

function computeOperatingSummary(
  invoices: Invoice[],
  receipts: Receipt[],
  usageEntries: LedgerEntry[],
  agencyStateCode: string
): PeriodOperatingSummary {
  let grossBilled = 0;
  let taxableValue = 0;
  let cgstOutput = 0;
  let sgstOutput = 0;
  let igstOutput = 0;
  let totalGstOutput = 0;
  let supplierCost = 0;
  let flightSupplierCost = 0;
  let nonFlightSupplierCost = 0;
  let agentCommission = 0;
  let grossAgencyMargin = 0;
  let invoiceRoundOff = 0;

  for (const inv of invoices) {
    const inter = isInterStateGST(agencyStateCode, inv.customerStateCode);
    const t = calcInvoiceTotals(inv.lines, inv.invoiceRoundOff, inter);
    grossBilled = round2(grossBilled + t.grandTotal);
    taxableValue = round2(taxableValue + t.taxableTotal);
    cgstOutput = round2(cgstOutput + t.cgstTotal);
    sgstOutput = round2(sgstOutput + t.sgstTotal);
    igstOutput = round2(igstOutput + t.igstTotal);
    totalGstOutput = round2(totalGstOutput + t.gstTotal);
    supplierCost = round2(supplierCost + t.suppTotal);
    agentCommission = round2(agentCommission + t.agentTotal);
    grossAgencyMargin = round2(grossAgencyMargin + t.incomeTotal);
    invoiceRoundOff = round2(invoiceRoundOff + (Number(inv.invoiceRoundOff) || 0));

    for (const ln of inv.lines) {
      const m = calcLineItem(ln, inter);
      if (ln.serviceType === 'flight' || ln.serviceType === 'dummy_ticket') {
        flightSupplierCost = round2(flightSupplierCost + m.suppTot);
      } else {
        nonFlightSupplierCost = round2(nonFlightSupplierCost + m.suppTot);
      }
    }
  }

  const platformUsageExpense = round2(
    usageEntries
      .filter((e) => e.txnType === 'DEBIT')
      .reduce((acc, e) => acc + e.amount, 0)
  );

  const netOperatingProfit = round2(grossAgencyMargin + invoiceRoundOff - platformUsageExpense);

  return {
    invoiceCount: invoices.length,
    receiptCount: receipts.length,
    grossBilled,
    taxableValue,
    cgstOutput,
    sgstOutput,
    igstOutput,
    totalGstOutput,
    supplierCost,
    flightSupplierCost,
    nonFlightSupplierCost,
    agentCommission,
    grossAgencyMargin,
    invoiceRoundOff,
    platformUsageExpense,
    netOperatingProfit,
  };
}

export function buildMonthlyFinancialReport(
  state: AppState,
  tenant: Tenant,
  period: string = '2026-12'
): MonthlyFinancialReportData {
  const tid = tenant.id;
  const allLedger = state.ledgerEntries.filter((e) => e.tenantId === tid);
  const allInvoices = state.invoices.filter((i) => i.tenantId === tid && !i.isDummy);
  const allReceipts = state.receipts.filter((r) => r.tenantId === tid);

  const isInOrBeforePeriod = (iso: string) =>
    period === 'ALL' ? true : entryMonth(iso) <= period;
  const isInPeriod = (iso: string) => (period === 'ALL' ? true : entryMonth(iso) === period);

  // 3 Strictly Isolated Ledger Schedules
  const usageLedger = buildLedgerSchedule(
    allLedger,
    'platform_usage',
    'Ledger A — Platform Usage Wallet',
    'Prepaid metered credits strictly isolated for WhatsApp, Document AI OCR & Photo Studio',
    period,
    false // CREDIT adds balance, DEBIT consumes balance
  );

  const flightLedger = buildLedgerSchedule(
    allLedger,
    'flight_booking',
    'Ledger B — Flight Booking Ledger',
    'Airline / Consolidator net fare payables, flight sales billing, refunds & credit notes',
    period,
    false // CREDIT = flight sales/refunds in, DEBIT = airline/consolidator payable
  );

  const customerLedger = buildLedgerSchedule(
    allLedger,
    'customer_account',
    'Ledger C — Agency Customer Accounts',
    'Customer invoices raised (DR), partial/full receipts & credit reversals (CR)',
    period,
    true // DEBIT increases receivable, CREDIT reduces receivable
  );

  // Cumulative records up to end of selected period (for Balance Sheet position "As of Period End")
  const cumInvoices = allInvoices.filter((i) => isInOrBeforePeriod(i.txnDate));
  const cumReceipts = allReceipts.filter((r) => isInOrBeforePeriod(r.date));
  const cumUsageEntries = allLedger.filter(
    (e) => e.ledgerType === 'platform_usage' && isInOrBeforePeriod(e.date)
  );

  // Period-only records (for Monthly Operating P&L summary)
  const periodInvoices = allInvoices.filter((i) => isInPeriod(i.txnDate));
  const periodReceipts = allReceipts.filter((r) => isInPeriod(r.date));
  const periodUsageEntries = allLedger.filter(
    (e) => e.ledgerType === 'platform_usage' && isInPeriod(e.date)
  );

  const cumulativeOperating = computeOperatingSummary(
    cumInvoices,
    cumReceipts,
    cumUsageEntries,
    tenant.stateCode
  );
  const periodOperating = computeOperatingSummary(
    periodInvoices,
    periodReceipts,
    periodUsageEntries,
    tenant.stateCode
  );

  const doubleEntry = verifyCustomerDoubleEntry(cumInvoices, cumReceipts, tenant.stateCode);

  // Customer-wise Receivable vs Advance Credit breakdown (cumulative through period end)
  const customerMap = new Map<
    string,
    { customerId: string; customerName: string; invoiceCount: number; billed: number; received: number }
  >();
  for (const inv of cumInvoices) {
    const inter = isInterStateGST(tenant.stateCode, inv.customerStateCode);
    const t = calcInvoiceTotals(inv.lines, inv.invoiceRoundOff, inter);
    const key = inv.customerId || inv.customerName;
    const prev = customerMap.get(key) ?? {
      customerId: key,
      customerName: inv.customerName,
      invoiceCount: 0,
      billed: 0,
      received: 0,
    };
    prev.invoiceCount += 1;
    prev.billed = round2(prev.billed + t.grandTotal);
    customerMap.set(key, prev);
  }
  for (const rcpt of cumReceipts) {
    const key = rcpt.customerId || rcpt.customerName;
    const prev = customerMap.get(key) ?? {
      customerId: key,
      customerName: rcpt.customerName,
      invoiceCount: 0,
      billed: 0,
      received: 0,
    };
    prev.received = round2(prev.received + rcpt.amount);
    customerMap.set(key, prev);
  }

  const customerSummaries: CustomerAccountSummaryRow[] = Array.from(customerMap.values())
    .map((c) => {
      const net = round2(c.billed - c.received);
      return {
        ...c,
        closingReceivable: net > 0 ? net : 0,
        advanceCredit: net < 0 ? round2(Math.abs(net)) : 0,
      };
    })
    .sort((a, b) => b.billed - a.billed);

  // Balance Sheet (As of Period End) — Guaranteed Exact Accounting Identity: Assets === Liabilities + Equity
  const cashAndBankCollections = round2(cumReceipts.reduce((acc, r) => acc + r.amount, 0));
  const totalCustomerReceivables = round2(
    customerSummaries.reduce((acc, c) => acc + c.closingReceivable, 0)
  );
  const totalCustomerAdvancesLiability = round2(
    customerSummaries.reduce((acc, c) => acc + c.advanceCredit, 0)
  );

  const walletCapitalContributed = round2(
    cumUsageEntries
      .filter((e) => e.txnType === 'CREDIT')
      .reduce((acc, e) => acc + e.amount, 0)
  );
  const walletClosingNet = round2(walletCapitalContributed - cumulativeOperating.platformUsageExpense);
  const prepaidUsageAsset = walletClosingNet >= 0 ? walletClosingNet : 0;
  const usageOverdraftLiability = walletClosingNet < 0 ? round2(Math.abs(walletClosingNet)) : 0;

  const assets: BalanceSheetLine[] = [
    {
      label: 'Cash & Bank Collections (Receipts)',
      detail: `${cumReceipts.length} customer receipt(s) settled via NEFT/UPI/Card`,
      amount: cashAndBankCollections,
    },
    {
      label: 'Accounts Receivable — Customers (Ledger C)',
      detail: `Outstanding closing balances across ${customerSummaries.filter((c) => c.closingReceivable > 0).length} account(s)`,
      amount: totalCustomerReceivables,
    },
    {
      label: 'Prepaid Platform Usage Credits (Ledger A)',
      detail: 'Ring-fenced AI/WhatsApp/Photo Studio credit balance',
      amount: prepaidUsageAsset,
    },
  ];

  const liabilities: BalanceSheetLine[] = [
    {
      label: 'Flight & Consolidator Payables (Ledger B)',
      detail: 'Airline & consolidator net fare cost from active invoices',
      amount: cumulativeOperating.flightSupplierCost,
    },
    {
      label: 'Other Travel Supplier Payables (DMC/Hotel/Visa)',
      detail: 'Visa pass-through, hotel, tour DMC, attestation & insurance payables',
      amount: cumulativeOperating.nonFlightSupplierCost,
    },
    {
      label: 'Sub-Agent Commission Payable',
      detail: 'Accrued agent commissions across active bookings',
      amount: cumulativeOperating.agentCommission,
    },
    {
      label: 'GST Output Tax Payable (Statutory)',
      detail: `CGST ${cumulativeOperating.cgstOutput.toFixed(2)} + SGST ${cumulativeOperating.sgstOutput.toFixed(2)} + IGST ${cumulativeOperating.igstOutput.toFixed(2)}`,
      amount: cumulativeOperating.totalGstOutput,
    },
  ];

  if (totalCustomerAdvancesLiability > 0) {
    liabilities.push({
      label: 'Customer Advances / Unallocated Credits',
      detail: 'On-account receipts & advance overpayments held in Ledger C',
      amount: totalCustomerAdvancesLiability,
    });
  }
  if (usageOverdraftLiability > 0) {
    liabilities.push({
      label: 'Platform Usage Wallet Payable',
      detail: 'Overdrawn Ledger A usage balance payable to platform',
      amount: usageOverdraftLiability,
    });
  }

  const equity: BalanceSheetLine[] = [
    {
      label: 'Agency Platform Wallet Capital (Top-Ups)',
      detail: 'Prepaid operating capital deposited into Ledger A',
      amount: walletCapitalContributed,
    },
    {
      label: 'Retained Operating Margin (Travel Services)',
      detail: `Net agency service margin incl. invoice round-off (${cumulativeOperating.invoiceCount} active invoices)`,
      amount: round2(cumulativeOperating.grossAgencyMargin + cumulativeOperating.invoiceRoundOff),
    },
    {
      label: 'Less: Metered Platform Usage Expenses (Ledger A)',
      detail: 'WhatsApp batches, Document AI OCR & Visa Photo Studio debits',
      amount: round2(-cumulativeOperating.platformUsageExpense),
    },
  ];

  const totalAssets = round2(assets.reduce((a, b) => a + b.amount, 0));
  const totalLiabilities = round2(liabilities.reduce((a, b) => a + b.amount, 0));
  const totalEquity = round2(equity.reduce((a, b) => a + b.amount, 0));
  const totalLiabilitiesAndEquity = round2(totalLiabilities + totalEquity);
  const variance = round2(totalAssets - totalLiabilitiesAndEquity);

  const asOfDate = getPeriodEndDate(period);
  const now = new Date();
  const generatedAt = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(
    now.getMinutes()
  ).padStart(2, '0')}`;

  return {
    tenant,
    period,
    periodLabel: formatReportPeriodLabel(period),
    asOfDate,
    generatedAt,
    generatedBy: state.activeUserName,
    generatedRole: state.activeRole,
    usageLedger,
    flightLedger,
    customerLedger,
    doubleEntry,
    customerSummaries,
    balanceSheet: {
      asOfLabel: `As of ${asOfDate} (${formatReportPeriodLabel(period)})`,
      assets,
      liabilities,
      equity,
      totalAssets,
      totalLiabilities,
      totalEquity,
      totalLiabilitiesAndEquity,
      variance,
      isBalanced: Math.abs(variance) < 0.01,
    },
    periodOperating,
    cumulativeOperating,
  };
}
