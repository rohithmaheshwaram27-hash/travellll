import test from 'node:test';
import assert from 'node:assert/strict';
import {
  amountInWordsINR,
  calcFlightCancellation,
  calcInvoiceTotals,
  calcLineItem,
  calcScFromNet,
  formatINR,
  formatINRAscii,
  getInvoicePaidAmount,
  isInterStateGST,
  SERVICES_CATALOG,
  verifyCustomerDoubleEntry,
} from './accounting';
import { ALL_ROLES, canPerform } from './rbac';
import {
  checkDuplicateTicket,
  checkPassportSixMonthValidity,
  detectDuplicateLeads,
  extractStateCodeFromGSTIN,
  isDateOrderValid,
  isValid13DigitTicket,
  isValidEmail,
  isValidIndianGSTIN,
  isValidIndianIFSC,
  isValidPassportNo,
  isValidPhone,
  isValidPNR,
  nextSequenceCode,
} from './validation';
import { generateShareableInvoiceHTML, generateWhatsAppSummary } from './htmlInvoice';
import { buildInvoicePdfDoc, getInvoicePdfFilename, getInvoiceStatusLabel } from './pdfInvoice';
import {
  buildMonthlyFinancialReport,
  formatReportPeriodLabel,
  getAvailableReportMonths,
} from './financialStatements';
import {
  buildFinancialReportPdfDoc,
  DEFAULT_REPORT_PDF_OPTIONS,
  getFinancialReportPdfFilename,
} from './pdfFinancialReport';
import { buildTenPackageDemoLines, createSeedState } from '../data/seed';
import type { FlightServiceRecord, Invoice, InvoiceLineItem, Lead, Receipt } from '../types/domain';

const sampleLine = (overrides: Partial<InvoiceLineItem> = {}): InvoiceLineItem => ({
  id: 'ln-test',
  serviceType: 'visa',
  packageTitle: 'UAE Tourist Visa',
  passportNo: 'Z4821904',
  paxName: 'Rajeshwar Rao',
  supplierId: 'sup-1',
  supplierName: 'VFS Global',
  agentName: 'Direct',
  baseCost: 8500,
  supplierSc: 500,
  customerSc: 2000,
  discount: 0,
  qty: 1,
  taxMode: 'on-sc',
  gstRate: 18,
  chargesOnTotal: 0,
  roundOff: 0,
  agentComm: 0,
  serviceMeta: {},
  ...overrides,
});

const sampleInvoice = (overrides: Partial<Invoice> = {}): Invoice => ({
  id: 'inv-test',
  tenantId: 'tenant-demo',
  invoiceNo: 'INV-2026-9001',
  invoiceType: 'Tax Invoice',
  customerId: 'cust-1',
  customerName: 'Rajeshwar Rao & Family',
  customerGstin: '',
  customerStateCode: '36',
  childAccount: 'Main Ledger',
  staffRef: 'Ananya Verma',
  txnDate: '2026-12-09',
  dueDate: '2026-12-16',
  groupCode: 'GRP-TEST-01',
  note: 'Test note',
  invoiceRoundOff: 0,
  isDummy: false,
  isLocked: false,
  lines: [sampleLine()],
  adjustments: [],
  createdAt: '2026-12-09',
  ...overrides,
});

// === A. TRAVENTRY LINE & GST ENGINE EDGE CASES (1-18) ===

test('01. calcLineItem computes on-sc intra-state CGST+SGST and income accurately', () => {
  const res = calcLineItem(sampleLine({ qty: 2, agentComm: 300 }), false);
  assert.equal(res.suppTot, 18000);
  assert.equal(res.taxable, 4000);
  assert.equal(res.gstAmount, 720);
  assert.equal(res.cgst, 360);
  assert.equal(res.sgst, 360);
  assert.equal(res.igst, 0);
  assert.equal(res.netTotal, 22720);
  assert.equal(res.income, 3700);
});

test('02. calcLineItem computes on-wp inter-state IGST accurately', () => {
  const res = calcLineItem(
    sampleLine({
      baseCost: 40000,
      supplierSc: 0,
      customerSc: 5000,
      discount: 1000,
      qty: 1,
      taxMode: 'on-wp',
      gstRate: 5,
      agentComm: 500,
    }),
    true
  );
  assert.equal(res.suppTot, 40000);
  assert.equal(res.taxable, 44000);
  assert.equal(res.gstAmount, 2200);
  assert.equal(res.igst, 2200);
  assert.equal(res.cgst, 0);
  assert.equal(res.netTotal, 46200);
  assert.equal(res.income, 3500);
});

test('03. calcLineItem preserves exact odd-paise CGST + SGST === gstAmount', () => {
  const res = calcLineItem(sampleLine({ customerSc: 111.11, gstRate: 18 }), false);
  assert.equal(res.cgst + res.sgst, res.gstAmount);
});

test('04. calcLineItem handles 0% exempt GST rate cleanly', () => {
  const res = calcLineItem(sampleLine({ gstRate: 0, customerSc: 1500 }), false);
  assert.equal(res.gstAmount, 0);
  assert.equal(res.cgst, 0);
  assert.equal(res.sgst, 0);
  assert.equal(res.netTotal, 10500);
});

test('05. calcLineItem clamps negative/zero/fractional qty to >= 1 integer', () => {
  assert.equal(calcLineItem(sampleLine({ qty: 0 }), false).suppTot, 9000);
  assert.equal(calcLineItem(sampleLine({ qty: -5 }), false).suppTot, 9000);
  assert.equal(calcLineItem(sampleLine({ qty: 2.9 }), false).suppTot, 18000);
});

test('06. calcLineItem sanitizes NaN and Infinity numeric inputs without NaN output', () => {
  const res = calcLineItem(
    sampleLine({
      baseCost: Number.NaN,
      supplierSc: Number.POSITIVE_INFINITY,
      customerSc: Number.NaN,
      gstRate: Number.NaN,
      qty: Number.NaN,
    }),
    false
  );
  assert.equal(Number.isFinite(res.netTotal), true);
  assert.equal(res.netTotal, 0);
});

test('07. calcLineItem never produces negative GST when discount exceeds subtotal', () => {
  const res = calcLineItem(
    sampleLine({ baseCost: 5000, supplierSc: 0, customerSc: 500, discount: 9000, taxMode: 'on-wp', gstRate: 18 }),
    false
  );
  assert.equal(res.taxable, 0);
  assert.equal(res.gstAmount, 0);
});

test('08. calcLineItem computes negative agency income when selling below supplier cost', () => {
  const res = calcLineItem(sampleLine({ baseCost: 10000, supplierSc: 0, customerSc: -500, gstRate: 18 }), false);
  assert.equal(res.gstAmount, 0);
  assert.equal(res.income, -500);
});

test('09. calcLineItem includes chargesOnTotal and line roundOff in netTotal', () => {
  const res = calcLineItem(sampleLine({ chargesOnTotal: 250, roundOff: -0.5, gstRate: 0 }), false);
  assert.equal(res.netTotal, 11249.5);
});

test('10. calcScFromNet reverse-calculates on-sc positive customerSc accurately', () => {
  const base = sampleLine({ baseCost: 12000, supplierSc: 300, discount: 0, qty: 1, taxMode: 'on-sc', gstRate: 18 });
  const sc = calcScFromNet(base, 15250);
  const recomputed = calcLineItem({ ...base, customerSc: sc }, false);
  assert.ok(Math.abs(recomputed.netTotal - 15250) <= 0.02);
});

test('11. calcScFromNet reverse-calculates on-wp multi-qty with discount accurately', () => {
  const base = sampleLine({ baseCost: 22000, supplierSc: 500, discount: 500, qty: 2, taxMode: 'on-wp', gstRate: 12 });
  const sc = calcScFromNet(base, 56000);
  const recomputed = calcLineItem({ ...base, customerSc: sc }, false);
  assert.ok(Math.abs(recomputed.netTotal - 56000) <= 0.05);
});

test('12. calcScFromNet handles below-cost target (zero-GST boundary) in on-sc mode accurately', () => {
  const base = sampleLine({ baseCost: 10000, supplierSc: 0, discount: 0, qty: 1, taxMode: 'on-sc', gstRate: 18 });
  const sc = calcScFromNet(base, 9500);
  assert.equal(sc, -500);
  const recomputed = calcLineItem({ ...base, customerSc: sc }, false);
  assert.equal(recomputed.netTotal, 9500);
  assert.equal(recomputed.gstAmount, 0);
});

test('13. calcScFromNet handles 0% GST and chargesOnTotal + roundOff accurately', () => {
  const base = sampleLine({ baseCost: 5000, supplierSc: 200, discount: 100, qty: 2, taxMode: 'on-sc', gstRate: 0, chargesOnTotal: 150, roundOff: 0.5 });
  const sc = calcScFromNet(base, 12350.5);
  const recomputed = calcLineItem({ ...base, customerSc: sc }, false);
  assert.equal(recomputed.netTotal, 12350.5);
});

test('14. calcScFromNet returns 0 on NaN targetNetTotal', () => {
  assert.equal(calcScFromNet(sampleLine(), Number.NaN), 0);
});

test('15. calcInvoiceTotals handles empty 0-line invoice cleanly', () => {
  const tot = calcInvoiceTotals([], 0, false);
  assert.equal(tot.grandTotal, 0);
  assert.equal(tot.gstTotal, 0);
  assert.equal(tot.incomeTotal, 0);
});

test('16. calcInvoiceTotals applies positive and negative invoice round-off', () => {
  const pos = calcInvoiceTotals([sampleLine({ gstRate: 0 })], 0.45, false);
  const neg = calcInvoiceTotals([sampleLine({ gstRate: 0 })], -0.45, false);
  assert.equal(pos.grandTotal, 11000.45);
  assert.equal(neg.grandTotal, 10999.55);
});

test('17. 10-Package Demo spans all 9 travel services with positive income & valid GST', () => {
  const lines = buildTenPackageDemoLines();
  assert.equal(lines.length, 10);
  const uniqueTypes = new Set(lines.map((l) => l.serviceType));
  assert.equal(uniqueTypes.size, SERVICES_CATALOG.length);
  const tot = calcInvoiceTotals(lines, 0, false);
  assert.ok(tot.grandTotal > 150000);
  assert.ok(tot.incomeTotal > 15000);
  assert.equal(tot.cgstTotal + tot.sgstTotal, tot.gstTotal);
});

test('18. isInterStateGST handles leading zeros, whitespace, and empty B2C state codes', () => {
  assert.equal(isInterStateGST('36', '36'), false);
  assert.equal(isInterStateGST(' 36 ', '36'), false);
  assert.equal(isInterStateGST('7', '07'), false);
  assert.equal(isInterStateGST('36', '27'), true);
  assert.equal(isInterStateGST('36', ''), false);
});

// === B. DOUBLE-ENTRY, RECEIPTS & FLIGHT REFUNDS (19-28) ===

test('19. verifyCustomerDoubleEntry balances DR = CR across active invoices', () => {
  const inv = sampleInvoice();
  const totals = calcInvoiceTotals(inv.lines, 0, false);
  const rcpts: Receipt[] = [
    {
      id: 'r1',
      tenantId: 'tenant-demo',
      receiptNo: 'RCPT-1',
      customerId: 'cust-1',
      customerName: 'Rajeshwar',
      date: '2026-12-09',
      amount: 5000,
      mode: 'UPI',
      utrRef: 'UTR1',
      notes: '',
      allocations: [{ invoiceId: inv.id, invoiceNo: inv.invoiceNo, allocatedAmount: 5000 }],
    },
  ];
  const de = verifyCustomerDoubleEntry([inv], rcpts, '36');
  assert.equal(de.totalBilledDR, totals.grandTotal);
  assert.equal(de.totalReceiptsCR, 5000);
  assert.equal(de.isBalanced, true);
});

test('20. verifyCustomerDoubleEntry excludes DUMMY Proforma invoices', () => {
  const dummy = sampleInvoice({ isDummy: true });
  const de = verifyCustomerDoubleEntry([dummy], [], '36');
  assert.equal(de.totalBilledDR, 0);
  assert.equal(de.totalReceivableCR, 0);
  assert.equal(de.isBalanced, true);
});

test('21. verifyCustomerDoubleEntry remains balanced on customer overpayment (advance credit)', () => {
  const inv = sampleInvoice();
  const rcpts: Receipt[] = [
    {
      id: 'r2',
      tenantId: 'tenant-demo',
      receiptNo: 'RCPT-2',
      customerId: 'cust-1',
      customerName: 'Rajeshwar',
      date: '2026-12-09',
      amount: 25000,
      mode: 'NEFT/RTGS',
      utrRef: 'UTR2',
      notes: '',
      allocations: [{ invoiceId: inv.id, invoiceNo: inv.invoiceNo, allocatedAmount: 25000 }],
    },
  ];
  const de = verifyCustomerDoubleEntry([inv], rcpts, '36');
  assert.ok(de.totalReceivableCR < 0);
  assert.equal(de.isBalanced, true);
});

test('22. getInvoicePaidAmount sums multiple partial receipts accurately', () => {
  const rcpts: Receipt[] = [
    {
      id: 'r1', tenantId: 't1', receiptNo: 'R1', customerId: 'c1', customerName: 'A', date: '2026-12-01',
      amount: 3333.33, mode: 'UPI', utrRef: 'U1', notes: '',
      allocations: [{ invoiceId: 'inv1', invoiceNo: 'I1', allocatedAmount: 3333.33 }],
    },
    {
      id: 'r2', tenantId: 't1', receiptNo: 'R2', customerId: 'c1', customerName: 'A', date: '2026-12-02',
      amount: 6666.67, mode: 'UPI', utrRef: 'U2', notes: '',
      allocations: [{ invoiceId: 'inv1', invoiceNo: 'I1', allocatedAmount: 6666.67 }],
    },
  ];
  assert.equal(getInvoicePaidAmount('inv1', rcpts), 10000);
});

test('23. calcFlightCancellation separates airline refund from customer refund', () => {
  const res = calcFlightCancellation(32000, 36500, 6000, 1500);
  assert.equal(res.airlineApprovedRefund, 26000);
  assert.equal(res.customerRefundPayable, 29000);
  assert.equal(res.agencyRetainedFee, 1500);
});

test('24. calcFlightCancellation clamps refunds to 0 when penalty exceeds fare', () => {
  const res = calcFlightCancellation(10000, 12000, 15000, 2000);
  assert.equal(res.airlineApprovedRefund, 0);
  assert.equal(res.customerRefundPayable, 0);
});

test('25. calcFlightCancellation handles 0 penalty full refund', () => {
  const res = calcFlightCancellation(20000, 23000, 0, 0);
  assert.equal(res.airlineApprovedRefund, 20000);
  assert.equal(res.customerRefundPayable, 23000);
});

test('26. calcFlightCancellation sanitizes negative penalty/fee inputs', () => {
  const res = calcFlightCancellation(20000, 23000, -500, -200);
  assert.equal(res.airlineApprovedRefund, 20000);
  assert.equal(res.customerRefundPayable, 23000);
  assert.equal(res.agencyRetainedFee, 0);
});

// === C. INR WORDS & FORMATTING EDGE CASES (27-34) ===

test('27. amountInWordsINR formats zero cleanly', () => {
  assert.equal(amountInWordsINR(0), 'Indian Rupees Zero Only');
});

test('28. amountInWordsINR formats paise-only amounts cleanly', () => {
  assert.equal(amountInWordsINR(0.75), 'Indian Rupees Zero and Seventy Five Paise Only');
});

test('29. amountInWordsINR formats lakhs and paise cleanly', () => {
  assert.equal(
    amountInWordsINR(245680.5),
    'Indian Rupees Two Lakh Forty Five Thousand Six Hundred Eighty and Fifty Paise Only'
  );
});

test('30. amountInWordsINR formats crores and >1000 crores recursively', () => {
  assert.equal(amountInWordsINR(10000000), 'Indian Rupees One Crore Only');
  assert.ok(amountInWordsINR(12500000000).includes('One Thousand Two Hundred Fifty Crore'));
});

test('31. amountInWordsINR handles negative credit note amounts', () => {
  assert.equal(amountInWordsINR(-1500), 'Minus Indian Rupees One Thousand Five Hundred Only');
});

test('32. formatINR formats Indian grouping and negative values', () => {
  assert.equal(formatINR(192467), '₹1,92,467.00');
  assert.equal(formatINR(-450.5), '-₹450.50');
});

test('33. formatINRAscii outputs pure ASCII Rs. without Unicode symbol for jsPDF', () => {
  const out = formatINRAscii(192467);
  assert.equal(out, 'Rs. 1,92,467.00');
  assert.equal(/^[\x20-\x7E]+$/.test(out), true);
});

test('34. formatINR handles NaN safely without crashing', () => {
  assert.equal(formatINR(Number.NaN), '₹0.00');
});

// === D. VALIDATION & TRAVEL GUARDRAIL EDGE CASES (35-51) ===

test('35. detectDuplicateLeads catches +91, spaces, hyphens, and leading 0 phone variants', () => {
  const leads = [{ id: 'ld1', phone: '+91 98480 11223', email: 'rajesh@example.com' }] as Lead[];
  assert.equal(detectDuplicateLeads(leads, '9848011223', '').length, 1);
  assert.equal(detectDuplicateLeads(leads, '098480-11223', '').length, 1);
  assert.equal(detectDuplicateLeads(leads, '+919848011223', '').length, 1);
});

test('36. detectDuplicateLeads matches case-insensitive trimmed emails', () => {
  const leads = [{ id: 'ld1', phone: '9000000001', email: 'rajesh@example.com' }] as Lead[];
  assert.equal(detectDuplicateLeads(leads, '9999999999', '  RAJESH@EXAMPLE.COM ').length, 1);
});

test('37. detectDuplicateLeads does NOT false-positive on short phones or blank emails', () => {
  const leads = [{ id: 'ld1', phone: '+91 98480 11223', email: '' }] as Lead[];
  assert.equal(detectDuplicateLeads(leads, '11223', '').length, 0);
});

test('38. detectDuplicateLeads respects excludeId when editing self', () => {
  const leads = [{ id: 'ld1', phone: '+91 98480 11223', email: 'a@b.com' }] as Lead[];
  assert.equal(detectDuplicateLeads(leads, '9848011223', 'a@b.com', 'ld1').length, 0);
});

test('39. isValid13DigitTicket validates hyphenated, spaced, and plain 13-digit tickets', () => {
  assert.equal(isValid13DigitTicket('176-2348901234'), true);
  assert.equal(isValid13DigitTicket('1762348901234'), true);
  assert.equal(isValid13DigitTicket('176 234 890 1234'), true);
  assert.equal(isValid13DigitTicket('176-234890123'), false); // 12 digits
  assert.equal(isValid13DigitTicket('176-23489012345'), false); // 14 digits
  assert.equal(isValid13DigitTicket('176-ABC8901234'), false);
});

test('40. checkDuplicateTicket catches cross-format duplicates and excludes self', () => {
  const flights = [{ id: 'f1', ticketNo: '176-2348901234' }] as FlightServiceRecord[];
  assert.ok(checkDuplicateTicket(flights, '1762348901234'));
  assert.equal(checkDuplicateTicket(flights, '1762348901234', 'f1'), undefined);
  assert.equal(checkDuplicateTicket(flights, '176-2348'), undefined);
});

test('41. isValidIndianGSTIN validates real 15-char Indian GSTINs and rejects malformed ones', () => {
  assert.equal(isValidIndianGSTIN('36AABCD1234E1Z5'), true);
  assert.equal(isValidIndianGSTIN('27AAECD9876K1Z2'), true);
  assert.equal(isValidIndianGSTIN('INVALIDGSTIN'), false);
  assert.equal(isValidIndianGSTIN('36AABCD1234E1A5'), false); // 14th char must be Z
});

test('42. extractStateCodeFromGSTIN extracts 2-digit state prefix or returns null', () => {
  assert.equal(extractStateCodeFromGSTIN('27AAECD9876K1Z2'), '27');
  assert.equal(extractStateCodeFromGSTIN('bad'), null);
});

test('43. isValidPNR accepts 5-8 alphanumeric PNRs and rejects spaces/short strings', () => {
  assert.equal(isValidPNR('EK8X9R'), true);
  assert.equal(isValidPNR('6E12345'), true);
  assert.equal(isValidPNR('AB12'), false);
  assert.equal(isValidPNR('EK 8X9R'), false);
});

test('44. isValidPhone and isValidEmail enforce clean CRM contact formats', () => {
  assert.equal(isValidPhone('+91 98480 11223'), true);
  assert.equal(isValidPhone('12345'), false);
  assert.equal(isValidEmail('client@agency.in'), true);
  assert.equal(isValidEmail(''), true);
  assert.equal(isValidEmail('not-an-email'), false);
});

test('45. checkPassportSixMonthValidity enforces 180-day embassy passport validity rule', () => {
  assert.equal(checkPassportSixMonthValidity('2027-07-01', '2026-12-09').valid, true);
  const shortExp = checkPassportSixMonthValidity('2027-04-01', '2026-12-09');
  assert.equal(shortExp.valid, false);
  assert.ok(shortExp.reason?.includes('180-day'));
  const expired = checkPassportSixMonthValidity('2026-11-01', '2026-12-09');
  assert.equal(expired.valid, false);
  assert.ok(expired.reason?.includes('expired'));
});

test('46. isDateOrderValid checks Txn <= Due and Check-In < Check-Out', () => {
  assert.equal(isDateOrderValid('2026-12-09', '2026-12-09', true), true);
  assert.equal(isDateOrderValid('2026-12-09', '2026-12-09', false), false);
  assert.equal(isDateOrderValid('2026-12-15', '2026-12-10', true), false);
  assert.equal(isDateOrderValid('2026-12-10', '2026-12-15', false), true);
});

test('47. isValidPassportNo rejects PENDING and short strings', () => {
  assert.equal(isValidPassportNo('Z4821904'), true);
  assert.equal(isValidPassportNo('PENDING'), false);
  assert.equal(isValidPassportNo('123'), false);
});

// === E. RBAC 7-ROLE MATRIX, SEED ISOLATION, HTML & PDF OUTPUTS (48-56) ===

test('48. RBAC defines all 7 Version 1.2 roles with strict boundaries', () => {
  assert.equal(ALL_ROLES.length, 7);
  assert.equal(canPerform('Super Admin', 'tenant:admin'), true);
  assert.equal(canPerform('Agency Owner', 'tenant:admin'), false);
  assert.equal(canPerform('Agency Owner', 'finance:write'), true);
  assert.equal(canPerform('Manager/Team Lead', 'quotes:write'), true);
  assert.equal(canPerform('Manager/Team Lead', 'ops:write'), true);
  assert.equal(canPerform('Manager/Team Lead', 'audit:view'), true);
  assert.equal(canPerform('Manager/Team Lead', 'finance:write'), false);
  assert.equal(canPerform('Sales Exec', 'quotes:write'), true);
  assert.equal(canPerform('Sales Exec', 'finance:write'), false);
  assert.equal(canPerform('Visa/Ops Exec', 'docai:run'), true);
  assert.equal(canPerform('Visa/Ops Exec', 'finance:write'), false);
  assert.equal(canPerform('Accounts Exec', 'invoice:lock'), true);
  assert.equal(canPerform('Accounts Exec', 'crm:write'), false);
  assert.equal(canPerform('Auditor', 'finance:write'), false);
  assert.equal(canPerform('Auditor', 'crm:write'), false);
  assert.equal(canPerform('Auditor', 'audit:view'), true);
});

test('49. Seed data enforces exact ₹4,600 Platform Usage Wallet balance & tenant isolation', () => {
  const seed = createSeedState();
  assert.equal(seed.tenants.length, 2);
  const t1Id = seed.tenants[0].id;
  const t2Id = seed.tenants[1].id;
  const t1Usage = seed.ledgerEntries
    .filter((e) => e.tenantId === t1Id && e.ledgerType === 'platform_usage')
    .reduce((acc, e) => acc + (e.txnType === 'CREDIT' ? e.amount : -e.amount), 0);
  assert.equal(t1Usage, 4600);
  const t2Usage = seed.ledgerEntries
    .filter((e) => e.tenantId === t2Id && e.ledgerType === 'platform_usage')
    .reduce((acc, e) => acc + (e.txnType === 'CREDIT' ? e.amount : -e.amount), 0);
  assert.ok(t2Usage > 0 && t2Usage !== t1Usage);
});

test('50. HTML Invoice escapes XSS payloads in customer name, package title, and notes', () => {
  const seed = createSeedState();
  const inv = sampleInvoice({
    customerName: '<script>alert("xss")</script> & Sons',
    note: 'Pay via "UPI" <img src=x onerror=alert(1)>',
    lines: [sampleLine({ packageTitle: '<b>Dubai</b> Visa & Tour' })],
  });
  const html = generateShareableInvoiceHTML(inv, seed.tenants[0], []);
  assert.equal(html.includes('<script>'), false);
  assert.equal(html.includes('&lt;script&gt;'), true);
  assert.equal(html.includes('&lt;img'), true);
});

test('51. WhatsApp summary formats multi-pax services, GST type, and UPI cleanly', () => {
  const seed = createSeedState();
  const inv = seed.invoices[0];
  const msg = generateWhatsAppSummary(inv, seed.tenants[0], seed.receipts);
  assert.ok(msg.includes(inv.invoiceNo));
  assert.ok(msg.includes('Services (10 items)'));
  assert.ok(msg.includes(seed.tenants[0].upiId));
});

test('52. getInvoiceStatusLabel accurately classifies Paid, Partial, Unpaid, Dummy, and Credit Note', () => {
  assert.equal(getInvoiceStatusLabel(sampleInvoice({ isDummy: true }), 10000, 0).label, 'DUMMY PROFORMA');
  assert.equal(getInvoiceStatusLabel(sampleInvoice({ invoiceType: 'Credit Note' }), 10000, 0).label, 'CREDIT NOTE');
  assert.equal(getInvoiceStatusLabel(sampleInvoice(), 10000, 10000).label, 'PAID IN FULL');
  assert.equal(getInvoiceStatusLabel(sampleInvoice(), 10000, 4000).label, 'PARTIALLY PAID');
  assert.equal(getInvoiceStatusLabel(sampleInvoice(), 10000, 0).label, 'UNPAID / DUE');
});

test('53. buildInvoicePdfDoc generates valid single-page PDF for 10-package demo invoice', () => {
  const seed = createSeedState();
  const doc = buildInvoicePdfDoc(seed.invoices[0], seed.tenants[0], seed.receipts);
  assert.ok(doc.getNumberOfPages() >= 1);
  const out = doc.output('arraybuffer');
  assert.ok(out.byteLength > 2000);
});

test('54. buildInvoicePdfDoc paginates cleanly across multiple pages for 25-line corporate invoice', () => {
  const seed = createSeedState();
  const manyLines = Array.from({ length: 25 }, (_, i) =>
    sampleLine({
      id: `ln-${i}`,
      packageTitle: `Multi-City Corporate Travel Package Row #${i + 1} — HYD-DXB-LHR`,
      paxName: `Traveller ${i + 1}`,
    })
  );
  const bigInv = sampleInvoice({ lines: manyLines });
  const doc = buildInvoicePdfDoc(bigInv, seed.tenants[0], []);
  assert.ok(doc.getNumberOfPages() >= 2);
});

test('55. buildInvoicePdfDoc handles empty 0-line invoice and sanitized filename cleanly', () => {
  const seed = createSeedState();
  const emptyInv = sampleInvoice({ lines: [], customerName: 'M/s Rao & Co. (Hyd)' });
  const doc = buildInvoicePdfDoc(emptyInv, seed.tenants[0], []);
  assert.equal(doc.getNumberOfPages(), 1);
  assert.equal(getInvoicePdfFilename(emptyInv), 'INV-2026-9001_M_s_Rao___Co___Hyd_.pdf');
});

test('56. isValidIndianIFSC validates standard 11-char IFSC codes and rejects malformed strings', () => {
  assert.equal(isValidIndianIFSC('HDFC0001245'), true);
  assert.equal(isValidIndianIFSC('SBIN0004123'), true);
  assert.equal(isValidIndianIFSC('icic0000104'), true);
  assert.equal(isValidIndianIFSC('HDFC1001245'), false); // 5th char must be 0
  assert.equal(isValidIndianIFSC('HDFC00012'), false); // too short
  assert.equal(isValidIndianIFSC('12340001245'), false); // first 4 must be alpha
});

test('57. nextSequenceCode prevents collisions across gaps, deletions, and multi-tenant prefixes', () => {
  assert.equal(nextSequenceCode([], 'INV-2026-', 103, 4), 'INV-2026-0103');
  assert.equal(
    nextSequenceCode(['INV-2026-0101', 'INV-2026-0102', 'INV-2026-0105'], 'INV-2026-', 103, 4),
    'INV-2026-0106'
  );
  assert.equal(
    nextSequenceCode(['CN-FL-2026-0101', '', 'OTHER-9999'], 'CN-FL-2026-', 101, 4),
    'CN-FL-2026-0102'
  );
  assert.equal(
    nextSequenceCode(['LD-2026-099', 'LD-2026-100'], 'LD-2026-', 1, 3),
    'LD-2026-101'
  );
});

test('58. buildInvoicePdfDoc renders intra-state CGST+SGST + non-zero invoiceRoundOff cleanly without error', () => {
  const seed = createSeedState();
  const inv = sampleInvoice({
    customerStateCode: seed.tenants[0].stateCode,
    invoiceRoundOff: -0.42,
    lines: [sampleLine({ customerSc: 1234.56, gstRate: 18 })],
  });
  const doc = buildInvoicePdfDoc(inv, seed.tenants[0], []);
  assert.equal(doc.getNumberOfPages(), 1);
  assert.ok(doc.output('arraybuffer').byteLength > 1500);
});

test('59. buildInvoicePdfDoc renders inter-state IGST corporate invoice cleanly', () => {
  const seed = createSeedState();
  const inv = sampleInvoice({
    invoiceType: 'Corporate',
    customerGstin: '27AAECD9876K1Z2',
    customerStateCode: '27',
    invoiceRoundOff: 0.35,
  });
  const doc = buildInvoicePdfDoc(inv, seed.tenants[0], []);
  assert.equal(doc.getNumberOfPages(), 1);
  assert.ok(doc.output('arraybuffer').byteLength > 1500);
});

test('60. Seed state has valid GSTINs and IFSCs across all tenants', () => {
  const seed = createSeedState();
  for (const t of seed.tenants) {
    assert.equal(isValidIndianGSTIN(t.gstin), true, `Invalid GSTIN on tenant ${t.name}`);
    assert.equal(isValidIndianIFSC(t.ifsc), true, `Invalid IFSC on tenant ${t.name}`);
    assert.equal(extractStateCodeFromGSTIN(t.gstin), t.stateCode);
  }
});


test('61. buildMonthlyFinancialReport keeps 3 ledgers isolated and satisfies exact Balance Sheet equation across all tenants', () => {
  const seed = createSeedState();
  for (const tenant of seed.tenants) {
    const months = getAvailableReportMonths(seed, tenant.id);
    assert.ok(months.includes('2026-12'));
    const report = buildMonthlyFinancialReport(seed, tenant, '2026-12');
    assert.equal(report.periodLabel, 'December 2026');
    assert.equal(report.balanceSheet.isBalanced, true, `Balance sheet unbalanced for ${tenant.name}`);
    assert.equal(report.balanceSheet.variance, 0);
    assert.equal(report.balanceSheet.totalAssets, report.balanceSheet.totalLiabilitiesAndEquity);
    assert.equal(report.doubleEntry.isBalanced, true);
  }
  const primary = buildMonthlyFinancialReport(seed, seed.tenants[0], '2026-12');
  assert.equal(primary.usageLedger.closingBalance, 4600);
  assert.ok(primary.usageLedger.rows.every((r) => r.entry.ledgerType === 'platform_usage'));
  assert.ok(primary.flightLedger.rows.every((r) => r.entry.ledgerType === 'flight_booking'));
  assert.ok(primary.customerLedger.rows.every((r) => r.entry.ledgerType === 'customer_account'));
});

test('62. Balance sheet stays exactly balanced with customer on-account advance overpayments', () => {
  const seed = createSeedState();
  const tenant = seed.tenants[0];
  seed.receipts.push({
    id: 'rcpt-adv-test',
    tenantId: tenant.id,
    receiptNo: 'RCPT-2026-0999',
    customerId: 'cust-adv-new',
    customerName: 'Advance Corporate Client',
    date: '2026-12-09',
    amount: 75000,
    mode: 'NEFT/RTGS',
    utrRef: 'NEFTADV999',
    notes: 'Unallocated advance deposit',
    allocations: [],
  });
  const report = buildMonthlyFinancialReport(seed, tenant, '2026-12');
  assert.equal(report.balanceSheet.isBalanced, true);
  assert.equal(report.balanceSheet.variance, 0);
  assert.ok(
    report.balanceSheet.liabilities.some(
      (l) => l.label.includes('Customer Advances') && l.amount === 75000
    )
  );
});

test('63. Multi-month roll-forward computes opening and closing balances accurately', () => {
  const seed = createSeedState();
  const tenant = seed.tenants[0];
  seed.ledgerEntries.push({
    id: 'le-nov-topup',
    tenantId: tenant.id,
    ledgerType: 'platform_usage',
    date: '2026-11-15',
    txnType: 'CREDIT',
    category: 'Prepaid Top-Up',
    description: 'November opening top-up',
    relatedRef: 'TOPUP-NOV',
    amount: 2000,
    actor: 'Priya Nair',
    idempotencyKey: 'test-nov-topup',
  });
  const decReport = buildMonthlyFinancialReport(seed, tenant, '2026-12');
  assert.equal(decReport.usageLedger.openingBalance, 2000);
  assert.equal(decReport.usageLedger.closingBalance, 6600);
  assert.equal(decReport.balanceSheet.isBalanced, true);
  assert.equal(formatReportPeriodLabel('2026-11'), 'November 2026');
  assert.equal(formatReportPeriodLabel('ALL'), 'All Periods (Cumulative)');
});

test('64. Empty future period carries opening balances cleanly with zero variance', () => {
  const seed = createSeedState();
  const tenant = seed.tenants[0];
  const jan2027 = buildMonthlyFinancialReport(seed, tenant, '2027-01');
  assert.equal(jan2027.usageLedger.openingBalance, 4600);
  assert.equal(jan2027.usageLedger.rows.length, 0);
  assert.equal(jan2027.usageLedger.closingBalance, 4600);
  assert.equal(jan2027.periodOperating.grossBilled, 0);
  assert.equal(jan2027.balanceSheet.isBalanced, true);
  assert.equal(jan2027.balanceSheet.variance, 0);
});

test('65. buildFinancialReportPdfDoc generates valid multi-page PDF with all 4 sections', () => {
  const seed = createSeedState();
  const report = buildMonthlyFinancialReport(seed, seed.tenants[0], '2026-12');
  const doc = buildFinancialReportPdfDoc(report, DEFAULT_REPORT_PDF_OPTIONS);
  assert.ok(doc.getNumberOfPages() >= 4, 'Expected at least 4 pages (Balance Sheet + 3 Ledgers)');
  assert.ok(doc.output('arraybuffer').byteLength > 4000);
});

test('66. buildFinancialReportPdfDoc supports selective section export and clean filenames', () => {
  const seed = createSeedState();
  const tenant = seed.tenants[0];
  const report = buildMonthlyFinancialReport(seed, tenant, '2026-12');
  const bsOnlyOpts = {
    includeBalanceSheet: true,
    includeUsageLedger: false,
    includeFlightLedger: false,
    includeCustomerLedger: false,
  };
  const doc = buildFinancialReportPdfDoc(report, bsOnlyOpts);
  assert.equal(doc.getNumberOfPages(), 1);
  assert.equal(
    getFinancialReportPdfFilename(tenant, '2026-12', DEFAULT_REPORT_PDF_OPTIONS),
    'Demo_Tours_Travels_LLC_Ledgers_BalanceSheet_2026-12.pdf'
  );
  assert.equal(
    getFinancialReportPdfFilename(tenant, '2026-12', bsOnlyOpts),
    'Demo_Tours_Travels_LLC_BalanceSheet_2026-12.pdf'
  );
  assert.equal(
    getFinancialReportPdfFilename(tenant, 'ALL', DEFAULT_REPORT_PDF_OPTIONS),
    'Demo_Tours_Travels_LLC_Ledgers_BalanceSheet_Cumulative.pdf'
  );
});

test('67. buildFinancialReportPdfDoc paginates cleanly across 45 ledger entries', () => {
  const seed = createSeedState();
  const tenant = seed.tenants[0];
  for (let i = 1; i <= 45; i++) {
    seed.ledgerEntries.push({
      id: `le-bulk-${i}`,
      tenantId: tenant.id,
      ledgerType: 'customer_account',
      date: '2026-12-09',
      txnType: i % 2 === 0 ? 'CREDIT' : 'DEBIT',
      category: 'Bulk Entry',
      description: `Bulk audit test transaction #${i} for multi-page ledger pagination verification`,
      relatedRef: `BULK-${1000 + i}`,
      amount: 1500,
      actor: 'Priya Nair',
      idempotencyKey: `bulk-key-${i}`,
    });
  }
  const report = buildMonthlyFinancialReport(seed, tenant, '2026-12');
  const doc = buildFinancialReportPdfDoc(report, {
    includeBalanceSheet: false,
    includeUsageLedger: false,
    includeFlightLedger: false,
    includeCustomerLedger: true,
  });
  assert.ok(doc.getNumberOfPages() >= 2, 'Expected 45+ ledger entries to paginate across 2+ pages');
  assert.ok(doc.output('arraybuffer').byteLength > 4000);
});


