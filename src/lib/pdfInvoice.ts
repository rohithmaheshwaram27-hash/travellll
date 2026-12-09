import { jsPDF } from 'jspdf';
import type { Invoice, Receipt, Tenant } from '../types/domain';
import {
  amountInWordsINR,
  calcInvoiceTotals,
  calcLineItem,
  formatINRAscii,
  getInvoicePaidAmount,
  getServiceDef,
  isInterStateGST,
  round2,
} from './accounting';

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

export function getInvoiceStatusLabel(
  invoice: Invoice,
  grandTotal: number,
  paidAmount: number
): { label: string; tone: 'paid' | 'partial' | 'unpaid' | 'dummy' | 'credit' } {
  if (invoice.isDummy) return { label: 'DUMMY PROFORMA', tone: 'dummy' };
  if (invoice.invoiceType === 'Credit Note') return { label: 'CREDIT NOTE', tone: 'credit' };
  if (grandTotal <= 0 && paidAmount <= 0) return { label: 'DRAFT / ZERO VALUE', tone: 'dummy' };
  if (paidAmount >= grandTotal - 0.01) return { label: 'PAID IN FULL', tone: 'paid' };
  if (paidAmount > 0) return { label: 'PARTIALLY PAID', tone: 'partial' };
  return { label: 'UNPAID / DUE', tone: 'unpaid' };
}

export function buildInvoicePdfDoc(
  invoice: Invoice,
  tenant: Tenant,
  receipts: Receipt[]
): jsPDF {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = 210;
  const pageHeight = 297;
  const margin = 12;
  const contentWidth = pageWidth - margin * 2;

  const interState = isInterStateGST(tenant.stateCode, invoice.customerStateCode);
  const totals = calcInvoiceTotals(invoice.lines, invoice.invoiceRoundOff, interState);
  const paid = getInvoicePaidAmount(invoice.id, receipts);
  const balance = round2(totals.grandTotal - paid);
  const status = getInvoiceStatusLabel(invoice, totals.grandTotal, paid);

  let y = 14;

  // Header Accent Bar
  doc.setFillColor(15, 118, 110); // teal-700
  doc.rect(0, 0, pageWidth, 4, 'F');

  // Agency Brand (Left)
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(15, 23, 42);
  doc.text(sanitizeAscii(tenant.name), margin, y);

  // Invoice Title (Right)
  doc.setFontSize(13);
  doc.setTextColor(15, 118, 110);
  const titleText = sanitizeAscii(
    `${invoice.invoiceType.toUpperCase()}${invoice.isDummy ? ' (DUMMY)' : ''}`
  );
  doc.text(titleText, pageWidth - margin, y, { align: 'right' });

  y += 5;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  doc.text(sanitizeAscii(tenant.address), margin, y);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text(`Invoice No: ${sanitizeAscii(invoice.invoiceNo)}`, pageWidth - margin, y, {
    align: 'right',
  });

  y += 4;
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(71, 85, 105);
  doc.text(
    `GSTIN: ${sanitizeAscii(tenant.gstin)} (${sanitizeAscii(tenant.stateName)} - ${sanitizeAscii(tenant.stateCode)})`,
    margin,
    y
  );
  doc.text(
    `Date: ${sanitizeAscii(invoice.txnDate)}  |  Due: ${sanitizeAscii(invoice.dueDate)}`,
    pageWidth - margin,
    y,
    { align: 'right' }
  );

  y += 4;
  doc.text(
    `Phone: ${sanitizeAscii(tenant.phone)}  |  Email: ${sanitizeAscii(tenant.email)}`,
    margin,
    y
  );
  doc.text(
    `Group: ${sanitizeAscii(invoice.groupCode || '-')}  |  Status: ${status.label}`,
    pageWidth - margin,
    y,
    { align: 'right' }
  );

  y += 4;
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.5);
  doc.line(margin, y, pageWidth - margin, y);
  y += 5;

  // Bill To & Settlement Grid
  const boxWidth = (contentWidth - 4) / 2;
  const boxHeight = 24;
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.25);
  doc.roundedRect(margin, y, boxWidth, boxHeight, 1.5, 1.5);
  doc.roundedRect(margin + boxWidth + 4, y, boxWidth, boxHeight, 1.5, 1.5);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text('BILL TO', margin + 3, y + 4.5);
  doc.text('BANK & UPI SETTLEMENT DETAILS', margin + boxWidth + 7, y + 4.5);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.text(sanitizeAscii(invoice.customerName).slice(0, 44), margin + 3, y + 9.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  doc.setTextColor(51, 65, 85);
  doc.text(`Child A/C: ${sanitizeAscii(invoice.childAccount || 'Main Ledger')}`, margin + 3, y + 13.8);
  doc.text(
    `GSTIN: ${sanitizeAscii(invoice.customerGstin || 'Unregistered / B2C')}`,
    margin + 3,
    y + 17.8
  );
  doc.text(
    `Supply: State ${sanitizeAscii(invoice.customerStateCode || tenant.stateCode)} (${interState ? 'Inter-State IGST' : 'Intra-State CGST+SGST'})`,
    margin + 3,
    y + 21.8
  );

  const rightX = margin + boxWidth + 7;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  doc.text(sanitizeAscii(tenant.bankName).slice(0, 44), rightX, y + 9.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  doc.setTextColor(51, 65, 85);
  doc.text(`A/C No: ${sanitizeAscii(tenant.accountNo)}`, rightX, y + 13.8);
  doc.text(`IFSC: ${sanitizeAscii(tenant.ifsc)}`, rightX, y + 17.8);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 118, 110);
  doc.text(`UPI ID: ${sanitizeAscii(tenant.upiId)}`, rightX, y + 21.8);

  y += boxHeight + 5;

  // Table Column Definitions (total width = 186mm)
  const cols = {
    idx: margin,
    pkg: margin + 8,
    ppt: margin + 82,
    pax: margin + 104,
    qty: margin + 132,
    taxable: margin + 148,
    gst: margin + 166,
    net: pageWidth - margin,
  };

  const drawTableHeader = (topY: number) => {
    doc.setFillColor(241, 245, 249);
    doc.rect(margin, topY, contentWidth, 7, 'F');
    doc.setDrawColor(203, 213, 225);
    doc.line(margin, topY + 7, pageWidth - margin, topY + 7);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(51, 65, 85);
    doc.text('#', cols.idx + 2, topY + 4.7);
    doc.text('Service & Package Details', cols.pkg, topY + 4.7);
    doc.text('Passport No.', cols.ppt, topY + 4.7);
    doc.text('Traveller', cols.pax, topY + 4.7);
    doc.text('Qty', cols.qty, topY + 4.7, { align: 'center' });
    doc.text('Taxable', cols.taxable, topY + 4.7, { align: 'right' });
    doc.text('GST', cols.gst, topY + 4.7, { align: 'right' });
    doc.text('Net Total', cols.net - 1, topY + 4.7, { align: 'right' });
    return topY + 9;
  };

  y = drawTableHeader(y);

  // Render Line Items with clean automatic pagination
  if (invoice.lines.length === 0) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8.5);
    doc.setTextColor(100, 116, 139);
    doc.text('No service items added to this invoice.', margin + 4, y + 4);
    y += 12;
  } else {
    invoice.lines.forEach((line, idx) => {
      const m = calcLineItem(line, interState);
      const svc = getServiceDef(line.serviceType);
      const titleLines = doc.splitTextToSize(sanitizeAscii(line.packageTitle), 71) as string[];
      const subText = sanitizeAscii(
        `${svc.shortLabel} | SAC ${svc.sacCode} | ${line.taxMode} (${line.gstRate}%)`
      );
      const rowHeight = Math.max(9.5, titleLines.length * 3.8 + 5);

      if (y + rowHeight > pageHeight - 36) {
        doc.addPage();
        y = 14;
        y = drawTableHeader(y);
      }

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(100, 116, 139);
      doc.text(String(idx + 1), cols.idx + 2, y + 3.2);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.8);
      doc.setTextColor(15, 23, 42);
      doc.text(titleLines, cols.pkg, y + 3.2);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.8);
      doc.setTextColor(100, 116, 139);
      doc.text(subText, cols.pkg, y + 3.2 + titleLines.length * 3.7);

      doc.setFontSize(7.5);
      doc.setTextColor(51, 65, 85);
      doc.text(sanitizeAscii(line.passportNo || '-').slice(0, 14), cols.ppt, y + 3.2);
      doc.text(sanitizeAscii(line.paxName).slice(0, 18), cols.pax, y + 3.2);
      doc.text(String(line.qty), cols.qty, y + 3.2, { align: 'center' });
      doc.text(formatINRAscii(m.taxable), cols.taxable, y + 3.2, { align: 'right' });
      doc.text(formatINRAscii(m.gstAmount), cols.gst, y + 3.2, { align: 'right' });

      doc.setFont('helvetica', 'bold');
      doc.setTextColor(15, 23, 42);
      doc.text(formatINRAscii(m.netTotal), cols.net - 1, y + 3.2, { align: 'right' });

      y += rowHeight;
      doc.setDrawColor(226, 232, 240);
      doc.setLineWidth(0.2);
      doc.line(margin, y - 1, pageWidth - margin, y - 1);
    });
  }

  // Compute dynamic Totals box height so Balance Due never bleeds outside border
  const hasRoundOff = Math.abs(invoice.invoiceRoundOff) >= 0.005;
  const totalRowCount = (interState ? 5 : 6) + (hasRoundOff ? 1 : 0);
  const totalsBoxH = Math.max(40, totalRowCount * 5.2 + 7);

  // Ensure enough room for summary block (Words + Notes/Totals)
  if (y + totalsBoxH + 22 > pageHeight - 14) {
    doc.addPage();
    y = 16;
  }

  y += 3;

  // Amount in Words box
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  const wordsText = `Amount in Words: ${sanitizeAscii(amountInWordsINR(totals.grandTotal))}`;
  const wordsLines = doc.splitTextToSize(wordsText, contentWidth - 6) as string[];
  const wordsBoxH = Math.max(8, wordsLines.length * 4 + 4);
  doc.roundedRect(margin, y, contentWidth, wordsBoxH, 1.5, 1.5, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(15, 23, 42);
  doc.text(wordsLines, margin + 3, y + 5);
  y += wordsBoxH + 4;

  // Notes (Left) + Totals Table (Right)
  const notesW = 104;
  const totalsX = margin + notesW + 4;
  const totalsW = contentWidth - notesW - 4;

  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(margin, y, notesW, totalsBoxH, 1.5, 1.5);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text('NOTES & DECLARATION', margin + 3, y + 4.8);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  doc.setTextColor(71, 85, 105);
  const noteLines = doc.splitTextToSize(
    sanitizeAscii(
      invoice.note ||
        'Thank you for travelling with us. Please quote Invoice No. during NEFT/UPI transfers.'
    ),
    notesW - 6
  ) as string[];
  doc.text(noteLines.slice(0, 3), margin + 3, y + 9.5);
  doc.text('1. Embassy/VFS/MRV pass-through fees are non-refundable once filed.', margin + 3, y + 23);
  doc.text('2. Airline fare rules & hotel free-cancel cutoffs apply per vouchers.', margin + 3, y + 27.5);
  doc.text(`3. Subject to ${sanitizeAscii(tenant.stateName)} jurisdiction. E. & O.E.`, margin + 3, y + 32);

  // Totals Card
  doc.roundedRect(totalsX, y, totalsW, totalsBoxH, 1.5, 1.5);
  let ty = y + 5.4;
  const drawTotalRow = (label: string, val: string, bold = false, accent?: [number, number, number]) => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(bold ? 8.5 : 7.8);
    if (accent) {
      doc.setTextColor(accent[0], accent[1], accent[2]);
    } else {
      doc.setTextColor(15, 23, 42);
    }
    doc.text(label, totalsX + 3, ty);
    doc.text(val, totalsX + totalsW - 3, ty, { align: 'right' });
    ty += 5.2;
  };

  drawTotalRow('Total Taxable Value', formatINRAscii(totals.taxableTotal));
  if (interState) {
    drawTotalRow('IGST (Inter-State)', formatINRAscii(totals.igstTotal));
  } else {
    drawTotalRow('CGST (Intra-State)', formatINRAscii(totals.cgstTotal));
    drawTotalRow('SGST (Intra-State)', formatINRAscii(totals.sgstTotal));
  }
  if (hasRoundOff) {
    drawTotalRow('Invoice Round Off', formatINRAscii(invoice.invoiceRoundOff));
  }
  drawTotalRow('GRAND TOTAL', formatINRAscii(totals.grandTotal), true, [15, 118, 110]);
  drawTotalRow('Amount Received', formatINRAscii(paid), false, [22, 163, 74]);
  drawTotalRow(
    'Balance Due',
    formatINRAscii(balance),
    true,
    balance > 0.01 ? [220, 38, 38] : [22, 163, 74]
  );

  // Footer on every page
  const pageCount = doc.getNumberOfPages();
  for (let p = 1; p <= pageCount; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(148, 163, 184);
    doc.text(
      `Generated by ${sanitizeAscii(tenant.name)} | Computer-generated GST Invoice | Page ${p} of ${pageCount}`,
      pageWidth / 2,
      pageHeight - 6,
      { align: 'center' }
    );
  }

  return doc;
}

export function getInvoicePdfFilename(invoice: Invoice): string {
  const safeName = invoice.customerName.replace(/[^A-Za-z0-9]/g, '_').slice(0, 32) || 'Customer';
  return `${invoice.invoiceNo}_${safeName}.pdf`;
}

export function downloadInvoicePdf(
  invoice: Invoice,
  tenant: Tenant,
  receipts: Receipt[]
): string {
  const doc = buildInvoicePdfDoc(invoice, tenant, receipts);
  const filename = getInvoicePdfFilename(invoice);
  doc.save(filename);
  return filename;
}

export function createInvoicePdfBlobUrl(
  invoice: Invoice,
  tenant: Tenant,
  receipts: Receipt[]
): { url: string; sizeKb: number; pageCount: number } {
  const doc = buildInvoicePdfDoc(invoice, tenant, receipts);
  const blob = doc.output('blob');
  const url = URL.createObjectURL(blob);
  return {
    url,
    sizeKb: Math.max(1, Math.round(blob.size / 1024)),
    pageCount: doc.getNumberOfPages(),
  };
}
