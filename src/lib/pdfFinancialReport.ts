import { jsPDF } from 'jspdf';
import type { Tenant } from '../types/domain';
import { formatINRAscii } from './accounting';
import type {
  LedgerSchedule,
  MonthlyFinancialReportData,
} from './financialStatements';

export interface FinancialReportPdfOptions {
  includeBalanceSheet: boolean;
  includeUsageLedger: boolean;
  includeFlightLedger: boolean;
  includeCustomerLedger: boolean;
}

export const DEFAULT_REPORT_PDF_OPTIONS: FinancialReportPdfOptions = {
  includeBalanceSheet: true,
  includeUsageLedger: true,
  includeFlightLedger: true,
  includeCustomerLedger: true,
};

function sanitizeAscii(input: string): string {
  return String(input ?? '')
    .replace(/₹/g, 'Rs. ')
    .replace(/→/g, '->')
    .replace(/—/g, '-')
    .replace(/–/g, '-')
    .replace(/·/g, '|')
    .replace(/€/g, 'EUR ')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildFinancialReportPdfDoc(
  report: MonthlyFinancialReportData,
  options: FinancialReportPdfOptions = DEFAULT_REPORT_PDF_OPTIONS
): jsPDF {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = 210;
  const pageHeight = 297;
  const margin = 12;
  const contentWidth = pageWidth - margin * 2;
  const { tenant, balanceSheet, periodOperating, cumulativeOperating } = report;

  const drawPageChrome = (sectionTag: string) => {
    doc.setFillColor(15, 118, 110); // teal-700
    doc.rect(0, 0, pageWidth, 4, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13.5);
    doc.setTextColor(15, 23, 42);
    doc.text(sanitizeAscii(tenant.name), margin, 13);

    doc.setFontSize(10.5);
    doc.setTextColor(15, 118, 110);
    doc.text(sanitizeAscii(sectionTag), pageWidth - margin, 13, { align: 'right' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(71, 85, 105);
    doc.text(
      `GSTIN: ${sanitizeAscii(tenant.gstin)} (${sanitizeAscii(tenant.stateName)} - ${sanitizeAscii(tenant.stateCode)}) | ${sanitizeAscii(tenant.address).slice(0, 68)}`,
      margin,
      17.8
    );
    doc.text(
      `Period: ${sanitizeAscii(report.periodLabel)} | Prepared by: ${sanitizeAscii(report.generatedBy)} (${sanitizeAscii(report.generatedRole)})`,
      pageWidth - margin,
      17.8,
      { align: 'right' }
    );

    doc.setDrawColor(15, 23, 42);
    doc.setLineWidth(0.45);
    doc.line(margin, 21, pageWidth - margin, 21);
    return 26;
  };

  let hasStartedPage = false;
  const startSectionPage = (sectionTag: string) => {
    if (hasStartedPage) {
      doc.addPage();
    }
    hasStartedPage = true;
    return drawPageChrome(sectionTag);
  };

  // =========================================================================
  // SECTION 1: MONTHLY BALANCE SHEET & 3-LEDGER EXECUTIVE SNAPSHOT
  // =========================================================================
  if (options.includeBalanceSheet) {
    let y = startSectionPage('MONTHLY FINANCIAL & BALANCE SHEET REPORT');

    // 3 Isolated Ledger Summary Cards
    const cardGap = 3.5;
    const cardW = (contentWidth - cardGap * 2) / 3;
    const cardH = 21;
    const cards: Array<{
      label: string;
      val: string;
      sub: string;
      accent: [number, number, number];
    }> = [
      {
        label: 'A. PLATFORM USAGE WALLET',
        val: formatINRAscii(report.usageLedger.closingBalance),
        sub: `CR ${formatINRAscii(report.usageLedger.periodCredits)} | DR ${formatINRAscii(report.usageLedger.periodDebits)}`,
        accent: [15, 118, 110],
      },
      {
        label: 'B. FLIGHT BOOKING LEDGER',
        val: formatINRAscii(report.flightLedger.closingBalance),
        sub: `Sales ${formatINRAscii(report.flightLedger.periodCredits)} | Pay ${formatINRAscii(report.flightLedger.periodDebits)}`,
        accent: [4, 120, 87],
      },
      {
        label: 'C. CUSTOMER RECEIVABLE',
        val: formatINRAscii(report.doubleEntry.totalReceivableCR),
        sub: report.doubleEntry.isBalanced ? 'Double-Entry DR = CR Verified' : 'Check Variance',
        accent: [180, 83, 9],
      },
    ];

    cards.forEach((c, idx) => {
      const cx = margin + idx * (cardW + cardGap);
      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(203, 213, 225);
      doc.setLineWidth(0.25);
      doc.roundedRect(cx, y, cardW, cardH, 1.5, 1.5, 'FD');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.8);
      doc.setTextColor(100, 116, 139);
      doc.text(c.label, cx + 3, y + 5.2);

      doc.setFontSize(11);
      doc.setTextColor(c.accent[0], c.accent[1], c.accent[2]);
      doc.text(c.val, cx + 3, y + 12.2);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.4);
      doc.setTextColor(71, 85, 105);
      doc.text(sanitizeAscii(c.sub).slice(0, 38), cx + 3, y + 17.5);
    });

    y += cardH + 6;

    // Balance Sheet Section Header
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(15, 23, 42);
    doc.text('STATEMENT OF FINANCIAL POSITION (MONTHLY BALANCE SHEET)', margin, y);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(15, 118, 110);
    doc.text(sanitizeAscii(balanceSheet.asOfLabel), pageWidth - margin, y, { align: 'right' });
    y += 3.5;

    const drawBsBlock = (
      headerTitle: string,
      lines: Array<{ label: string; detail: string; amount: number }>,
      totalLabel: string,
      totalAmount: number,
      headerFill: [number, number, number]
    ) => {
      doc.setFillColor(headerFill[0], headerFill[1], headerFill[2]);
      doc.rect(margin, y, contentWidth, 6.5, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.8);
      doc.setTextColor(15, 23, 42);
      doc.text(headerTitle, margin + 3, y + 4.4);
      doc.text('Amount (INR)', pageWidth - margin - 3, y + 4.4, { align: 'right' });
      y += 6.5;

      lines.forEach((ln) => {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.8);
        doc.setTextColor(15, 23, 42);
        doc.text(sanitizeAscii(ln.label), margin + 3, y + 4);

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(6.8);
        doc.setTextColor(100, 116, 139);
        doc.text(sanitizeAscii(ln.detail).slice(0, 88), margin + 3, y + 7.6);

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8);
        doc.setTextColor(ln.amount < 0 ? 185 : 15, ln.amount < 0 ? 28 : 23, ln.amount < 0 ? 28 : 42);
        doc.text(formatINRAscii(ln.amount), pageWidth - margin - 3, y + 5.2, { align: 'right' });

        y += 9.5;
        doc.setDrawColor(226, 232, 240);
        doc.setLineWidth(0.2);
        doc.line(margin, y, pageWidth - margin, y);
      });

      doc.setFillColor(248, 250, 252);
      doc.rect(margin, y, contentWidth, 6.8, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.2);
      doc.setTextColor(15, 23, 42);
      doc.text(totalLabel, margin + 3, y + 4.6);
      doc.text(formatINRAscii(totalAmount), pageWidth - margin - 3, y + 4.6, { align: 'right' });
      y += 6.8;
      doc.setDrawColor(148, 163, 184);
      doc.setLineWidth(0.3);
      doc.line(margin, y, pageWidth - margin, y);
      y += 4;
    };

    drawBsBlock('ASSETS (CURRENT & OPERATING)', balanceSheet.assets, 'TOTAL ASSETS', balanceSheet.totalAssets, [
      240, 253, 250,
    ]);
    drawBsBlock(
      'LIABILITIES (SUPPLIER, STATUTORY GST & CUSTOMER ADVANCES)',
      balanceSheet.liabilities,
      'TOTAL LIABILITIES',
      balanceSheet.totalLiabilities,
      [254, 249, 195]
    );
    drawBsBlock(
      'EQUITY & RETAINED EARNINGS',
      balanceSheet.equity,
      'TOTAL EQUITY & RESERVES',
      balanceSheet.totalEquity,
      [241, 245, 249]
    );

    // Balance Sheet Equation Verification Banner
    if (y > pageHeight - 62) {
      doc.addPage();
      y = drawPageChrome('MONTHLY OPERATING SUMMARY');
    }

    doc.setFillColor(balanceSheet.isBalanced ? 236 : 254, balanceSheet.isBalanced ? 253 : 226, balanceSheet.isBalanced ? 245 : 226);
    doc.setDrawColor(balanceSheet.isBalanced ? 16 : 220, balanceSheet.isBalanced ? 185 : 38, balanceSheet.isBalanced ? 129 : 38);
    doc.setLineWidth(0.35);
    doc.roundedRect(margin, y, contentWidth, 11, 1.5, 1.5, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(balanceSheet.isBalanced ? 6 : 153, balanceSheet.isBalanced ? 95 : 27, balanceSheet.isBalanced ? 70 : 27);
    doc.text(
      balanceSheet.isBalanced
        ? 'ACCOUNTING EQUATION VERIFIED: TOTAL ASSETS = TOTAL LIABILITIES + EQUITY'
        : 'ACCOUNTING EQUATION VARIANCE DETECTED',
      margin + 3,
      y + 4.7
    );
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.4);
    doc.text(
      `Total Assets: ${formatINRAscii(balanceSheet.totalAssets)}  |  Liabilities + Equity: ${formatINRAscii(balanceSheet.totalLiabilitiesAndEquity)}  |  Variance: ${formatINRAscii(balanceSheet.variance)}`,
      margin + 3,
      y + 8.8
    );
    y += 15;

    // Monthly P&L & GST Liability Snapshot
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    doc.text(`OPERATING MARGIN & GST OUTPUT SUMMARY (${sanitizeAscii(report.periodLabel).toUpperCase()})`, margin, y);
    y += 3.5;

    const pnlRows: Array<[string, string, string]> = [
      [
        'Gross Billed Revenue (Active Invoices)',
        formatINRAscii(periodOperating.grossBilled),
        formatINRAscii(cumulativeOperating.grossBilled),
      ],
      [
        'Less: Supplier & Consolidator Cost',
        formatINRAscii(-periodOperating.supplierCost),
        formatINRAscii(-cumulativeOperating.supplierCost),
      ],
      [
        'Less: Sub-Agent Commission',
        formatINRAscii(-periodOperating.agentCommission),
        formatINRAscii(-cumulativeOperating.agentCommission),
      ],
      [
        'Less: Statutory GST Liability (CGST + SGST + IGST)',
        formatINRAscii(-periodOperating.totalGstOutput),
        formatINRAscii(-cumulativeOperating.totalGstOutput),
      ],
      [
        'Gross Agency Travel Margin (incl. Round Off)',
        formatINRAscii(periodOperating.grossAgencyMargin + periodOperating.invoiceRoundOff),
        formatINRAscii(cumulativeOperating.grossAgencyMargin + cumulativeOperating.invoiceRoundOff),
      ],
      [
        'Less: Platform Usage Expenses (Ledger A: WA / OCR / Photo)',
        formatINRAscii(-periodOperating.platformUsageExpense),
        formatINRAscii(-cumulativeOperating.platformUsageExpense),
      ],
      [
        'NET OPERATING PROFIT (AGENCY BOTTOM LINE)',
        formatINRAscii(periodOperating.netOperatingProfit),
        formatINRAscii(cumulativeOperating.netOperatingProfit),
      ],
    ];

    doc.setFillColor(241, 245, 249);
    doc.rect(margin, y, contentWidth, 6.5, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(51, 65, 85);
    doc.text('Operating Metric', margin + 3, y + 4.4);
    doc.text(sanitizeAscii(report.periodLabel), pageWidth - margin - 42, y + 4.4, { align: 'right' });
    doc.text('Cumulative YTD', pageWidth - margin - 3, y + 4.4, { align: 'right' });
    y += 6.5;

    pnlRows.forEach((row, idx) => {
      const isHighlight = idx === pnlRows.length - 1;
      if (isHighlight) {
        doc.setFillColor(240, 253, 250);
        doc.rect(margin, y, contentWidth, 6.8, 'F');
      }
      doc.setFont('helvetica', isHighlight || idx === 4 ? 'bold' : 'normal');
      doc.setFontSize(isHighlight ? 8 : 7.5);
      doc.setTextColor(isHighlight ? 15 : 30, isHighlight ? 118 : 41, isHighlight ? 110 : 59);
      doc.text(row[0], margin + 3, y + 4.5);
      doc.text(row[1], pageWidth - margin - 42, y + 4.5, { align: 'right' });
      doc.text(row[2], pageWidth - margin - 3, y + 4.5, { align: 'right' });
      y += 6.5;
      doc.setDrawColor(226, 232, 240);
      doc.setLineWidth(0.18);
      doc.line(margin, y, pageWidth - margin, y);
    });
  }

  // =========================================================================
  // HELPER TO RENDER EACH OF THE 3 ISOLATED LEDGER SCHEDULES
  // =========================================================================
  const renderLedgerSchedule = (schedule: LedgerSchedule, badgeLabel: string) => {
    let y = startSectionPage(badgeLabel);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(15, 23, 42);
    doc.text(sanitizeAscii(schedule.title), margin, y);
    y += 4.3;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(71, 85, 105);
    doc.text(sanitizeAscii(schedule.subtitle), margin, y);
    y += 5;

    // 4-metric opening/CR/DR/closing strip
    const statW = contentWidth / 4;
    const stats = [
      { k: 'Opening Balance', v: formatINRAscii(schedule.openingBalance) },
      { k: 'Period Credits (CR)', v: formatINRAscii(schedule.periodCredits) },
      { k: 'Period Debits (DR)', v: formatINRAscii(schedule.periodDebits) },
      { k: 'Closing Balance', v: formatINRAscii(schedule.closingBalance) },
    ];
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.25);
    doc.roundedRect(margin, y, contentWidth, 14, 1.5, 1.5, 'FD');

    stats.forEach((s, i) => {
      const sx = margin + i * statW + 3;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.8);
      doc.setTextColor(100, 116, 139);
      doc.text(s.k, sx, y + 5);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(i === 3 ? 15 : 15, i === 3 ? 118 : 23, i === 3 ? 110 : 42);
      doc.text(s.v, sx, y + 10.8);
    });
    y += 18;

    const cols = {
      date: margin + 2,
      cat: margin + 21,
      desc: margin + 52,
      ref: margin + 115,
      dr: margin + 148,
      cr: margin + 168,
      bal: pageWidth - margin - 2,
    };

    const drawLedgerHeader = (topY: number) => {
      doc.setFillColor(241, 245, 249);
      doc.rect(margin, topY, contentWidth, 6.8, 'F');
      doc.setDrawColor(203, 213, 225);
      doc.line(margin, topY + 6.8, pageWidth - margin, topY + 6.8);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.2);
      doc.setTextColor(51, 65, 85);
      doc.text('Date', cols.date, topY + 4.5);
      doc.text('Category', cols.cat, topY + 4.5);
      doc.text('Particulars', cols.desc, topY + 4.5);
      doc.text('Ref', cols.ref, topY + 4.5);
      doc.text('Debit (DR)', cols.dr, topY + 4.5, { align: 'right' });
      doc.text('Credit (CR)', cols.cr, topY + 4.5, { align: 'right' });
      doc.text('Running Bal', cols.bal, topY + 4.5, { align: 'right' });
      return topY + 8.5;
    };

    y = drawLedgerHeader(y);

    if (schedule.rows.length === 0) {
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(8);
      doc.setTextColor(100, 116, 139);
      doc.text(
        `No transactions posted to ${sanitizeAscii(schedule.title)} during ${sanitizeAscii(report.periodLabel)}.`,
        margin + 3,
        y + 4
      );
      y += 10;
    } else {
      schedule.rows.forEach(({ entry, runningBalance }) => {
        const descLines = doc.splitTextToSize(sanitizeAscii(entry.description), 60) as string[];
        const rowH = Math.max(7.2, descLines.length * 3.5 + 3.2);

        if (y + rowH > pageHeight - 18) {
          doc.addPage();
          y = drawPageChrome(`${badgeLabel} (CONT.)`);
          y = drawLedgerHeader(y);
        }

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7);
        doc.setTextColor(71, 85, 105);
        doc.text(sanitizeAscii(entry.date), cols.date, y + 3);

        doc.setFont('helvetica', 'bold');
        doc.setTextColor(15, 23, 42);
        doc.text(sanitizeAscii(entry.category).slice(0, 20), cols.cat, y + 3);

        doc.setFont('helvetica', 'normal');
        doc.setTextColor(51, 65, 85);
        doc.text(descLines, cols.desc, y + 3);

        doc.setFontSize(6.8);
        doc.text(sanitizeAscii(entry.relatedRef).slice(0, 16), cols.ref, y + 3);

        doc.setFontSize(7.1);
        doc.setTextColor(185, 28, 28);
        doc.text(entry.txnType === 'DEBIT' ? formatINRAscii(entry.amount) : '-', cols.dr, y + 3, {
          align: 'right',
        });
        doc.setTextColor(4, 120, 87);
        doc.text(entry.txnType === 'CREDIT' ? formatINRAscii(entry.amount) : '-', cols.cr, y + 3, {
          align: 'right',
        });

        doc.setFont('helvetica', 'bold');
        doc.setTextColor(15, 23, 42);
        doc.text(formatINRAscii(runningBalance), cols.bal, y + 3, { align: 'right' });

        y += rowH;
        doc.setDrawColor(226, 232, 240);
        doc.setLineWidth(0.18);
        doc.line(margin, y - 0.8, pageWidth - margin, y - 0.8);
      });
    }

    // Closing Totals Row
    if (y + 12 > pageHeight - 16) {
      doc.addPage();
      y = drawPageChrome(`${badgeLabel} (SUMMARY)`);
    }
    doc.setFillColor(248, 250, 252);
    doc.rect(margin, y, contentWidth, 7, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.6);
    doc.setTextColor(15, 23, 42);
    doc.text(
      `Period Totals (${schedule.rows.length} entries)`,
      margin + 2,
      y + 4.7
    );
    doc.setTextColor(185, 28, 28);
    doc.text(formatINRAscii(schedule.periodDebits), cols.dr, y + 4.7, { align: 'right' });
    doc.setTextColor(4, 120, 87);
    doc.text(formatINRAscii(schedule.periodCredits), cols.cr, y + 4.7, { align: 'right' });
    doc.setTextColor(15, 118, 110);
    doc.text(formatINRAscii(schedule.closingBalance), cols.bal, y + 4.7, { align: 'right' });
    y += 11;

    // Customer-wise Receivable & Advance Sub-Ledger on Schedule C
    if (schedule.ledgerType === 'customer_account' && report.customerSummaries.length > 0) {
      if (y + 28 > pageHeight - 16) {
        doc.addPage();
        y = drawPageChrome('CUSTOMER ACCOUNT RECONCILIATION');
      }
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.8);
      doc.setTextColor(15, 23, 42);
      doc.text('CUSTOMER ACCOUNT RECONCILIATION SUMMARY (CUMULATIVE THROUGH PERIOD END)', margin, y);
      y += 3.5;

      doc.setFillColor(241, 245, 249);
      doc.rect(margin, y, contentWidth, 6.5, 'F');
      doc.setFontSize(7.2);
      doc.setTextColor(51, 65, 85);
      doc.text('Customer Account', margin + 2, y + 4.4);
      doc.text('Invoices', margin + 88, y + 4.4, { align: 'center' });
      doc.text('Billed (DR)', margin + 120, y + 4.4, { align: 'right' });
      doc.text('Received (CR)', margin + 150, y + 4.4, { align: 'right' });
      doc.text('Closing Bal', pageWidth - margin - 2, y + 4.4, { align: 'right' });
      y += 8;

      report.customerSummaries.forEach((c) => {
        if (y + 7 > pageHeight - 16) {
          doc.addPage();
          y = drawPageChrome('CUSTOMER ACCOUNT RECONCILIATION (CONT.)');
        }
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.4);
        doc.setTextColor(15, 23, 42);
        doc.text(sanitizeAscii(c.customerName).slice(0, 42), margin + 2, y + 3);
        doc.text(String(c.invoiceCount), margin + 88, y + 3, { align: 'center' });
        doc.text(formatINRAscii(c.billed), margin + 120, y + 3, { align: 'right' });
        doc.setTextColor(4, 120, 87);
        doc.text(formatINRAscii(c.received), margin + 150, y + 3, { align: 'right' });
        const net = c.closingReceivable > 0 ? c.closingReceivable : -c.advanceCredit;
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(net > 0 ? 185 : 4, net > 0 ? 28 : 120, net > 0 ? 28 : 87);
        doc.text(formatINRAscii(net), pageWidth - margin - 2, y + 3, { align: 'right' });
        y += 6.2;
        doc.setDrawColor(226, 232, 240);
        doc.setLineWidth(0.18);
        doc.line(margin, y - 0.8, pageWidth - margin, y - 0.8);
      });
    }
  };

  if (options.includeUsageLedger) {
    renderLedgerSchedule(report.usageLedger, 'SCHEDULE A: PLATFORM USAGE WALLET');
  }
  if (options.includeFlightLedger) {
    renderLedgerSchedule(report.flightLedger, 'SCHEDULE B: FLIGHT BOOKING LEDGER');
  }
  if (options.includeCustomerLedger) {
    renderLedgerSchedule(report.customerLedger, 'SCHEDULE C: CUSTOMER ACCOUNTS LEDGER');
  }

  // Fallback page if user unchecked everything
  if (!hasStartedPage) {
    const y = startSectionPage('FINANCIAL STATEMENT REPORT');
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(9);
    doc.setTextColor(100, 116, 139);
    doc.text('Select at least one financial section to include in this PDF pack.', margin, y + 6);
  }

  // Numbered Confidentiality Footer on Every Page
  const pageCount = doc.getNumberOfPages();
  for (let p = 1; p <= pageCount; p++) {
    doc.setPage(p);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.2);
    doc.line(margin, pageHeight - 10.5, pageWidth - margin, pageHeight - 10.5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.8);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `Confidential Financial Statement | ${sanitizeAscii(tenant.name)} | ${sanitizeAscii(report.periodLabel)} | Generated ${sanitizeAscii(report.generatedAt)}`,
      margin,
      pageHeight - 6
    );
    doc.text(`Page ${p} of ${pageCount}`, pageWidth - margin, pageHeight - 6, { align: 'right' });
  }

  return doc;
}

export function getFinancialReportPdfFilename(
  tenant: Tenant,
  period: string,
  options: FinancialReportPdfOptions = DEFAULT_REPORT_PDF_OPTIONS
): string {
  const safeTenant = tenant.name.replace(/[^A-Za-z0-9]/g, '_').replace(/_+/g, '_').slice(0, 28) || 'Agency';
  const safePeriod = period === 'ALL' ? 'Cumulative' : period.replace(/[^0-9-]/g, '');
  const selectedCount = [
    options.includeBalanceSheet,
    options.includeUsageLedger,
    options.includeFlightLedger,
    options.includeCustomerLedger,
  ].filter(Boolean).length;
  const suffix =
    selectedCount === 4
      ? 'Ledgers_BalanceSheet'
      : options.includeBalanceSheet && selectedCount === 1
      ? 'BalanceSheet'
      : 'Financial_Report';
  return `${safeTenant}_${suffix}_${safePeriod}.pdf`;
}

export function downloadFinancialReportPdf(
  report: MonthlyFinancialReportData,
  options: FinancialReportPdfOptions = DEFAULT_REPORT_PDF_OPTIONS
): string {
  const doc = buildFinancialReportPdfDoc(report, options);
  const filename = getFinancialReportPdfFilename(report.tenant, report.period, options);
  doc.save(filename);
  return filename;
}

export function createFinancialReportPdfBlobUrl(
  report: MonthlyFinancialReportData,
  options: FinancialReportPdfOptions = DEFAULT_REPORT_PDF_OPTIONS
): { url: string; sizeKb: number; pageCount: number } {
  const doc = buildFinancialReportPdfDoc(report, options);
  const blob = doc.output('blob');
  const url = URL.createObjectURL(blob);
  return {
    url,
    sizeKb: Math.max(1, Math.round(blob.size / 1024)),
    pageCount: doc.getNumberOfPages(),
  };
}
