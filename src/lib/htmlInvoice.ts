import type { Invoice, Receipt, Tenant } from '../types/domain';
import {
  amountInWordsINR,
  calcInvoiceTotals,
  calcLineItem,
  formatINR,
  getInvoicePaidAmount,
  getServiceDef,
  isInterStateGST,
  round2,
} from './accounting';

function escapeHtml(text: string): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function generateShareableInvoiceHTML(
  invoice: Invoice,
  tenant: Tenant,
  receipts: Receipt[]
): string {
  const interState = isInterStateGST(tenant.stateCode, invoice.customerStateCode);
  const totals = calcInvoiceTotals(invoice.lines, invoice.invoiceRoundOff, interState);
  const paid = getInvoicePaidAmount(invoice.id, receipts);
  const balance = round2(totals.grandTotal - paid);

  const rowsHtml = invoice.lines
    .map((line, idx) => {
      const m = calcLineItem(line, interState);
      const svc = getServiceDef(line.serviceType);
      const metaEntries = Object.entries(line.serviceMeta)
        .filter(([, v]) => v && v.trim())
        .map(([k, v]) => `${k}: ${v}`)
        .join(' · ');

      return `
        <tr>
          <td style="text-align:center;color:#475569;">${idx + 1}</td>
          <td>
            <div style="font-weight:600;color:#0f172a;">${escapeHtml(line.packageTitle)}</div>
            <div style="font-size:11px;color:#475569;margin-top:2px;">${escapeHtml(svc.label)} · SAC ${escapeHtml(svc.sacCode)} · Tax ${line.taxMode === 'on-sc' ? 'on SC' : 'on WP'} (${line.gstRate}%)</div>
            ${metaEntries ? `<div style="font-size:11px;color:#64748b;margin-top:2px;">${escapeHtml(metaEntries)}</div>` : ''}
          </td>
          <td style="font-family:monospace;font-size:12px;">${escapeHtml(line.passportNo || '—')}</td>
          <td>${escapeHtml(line.paxName)}</td>
          <td style="text-align:center;font-family:monospace;">${line.qty}</td>
          <td style="text-align:right;font-family:monospace;">${formatINR(m.taxable)}</td>
          <td style="text-align:right;font-family:monospace;">${formatINR(m.gstAmount)}</td>
          <td style="text-align:right;font-family:monospace;font-weight:600;">${formatINR(m.netTotal)}</td>
        </tr>`;
    })
    .join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(invoice.invoiceNo)} — ${escapeHtml(tenant.name)}</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0f172a; background: #f8fafc; margin: 0; padding: 24px; }
    .sheet { max-width: 960px; margin: 0 auto; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 8px; padding: 32px; }
    .toolbar { max-width: 960px; margin: 0 auto 14px; display: flex; justify-content: flex-end; gap: 10px; }
    .btn { background: #0f766e; color: #ffffff; border: none; padding: 9px 16px; border-radius: 6px; font-size: 13px; font-weight: 600; cursor: pointer; }
    .header { display: flex; justify-content: space-between; border-bottom: 2px solid #0f172a; padding-bottom: 18px; margin-bottom: 20px; }
    .brand { font-size: 22px; font-weight: 700; color: #0f172a; }
    .muted { color: #475569; font-size: 12px; line-height: 1.5; }
    .inv-title { font-size: 20px; font-weight: 700; color: #0f766e; text-align: right; }
    .meta-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; margin-bottom: 20px; font-size: 13px; }
    .box { border: 1px solid #e2e8f0; border-radius: 6px; padding: 14px; }
    .box h4 { margin: 0 0 6px; font-size: 12px; color: #64748b; font-weight: 600; }
    table { width: 100%; border-collapse: collapse; font-size: 12.5px; margin-bottom: 20px; }
    th { background: #f1f5f9; text-align: left; padding: 9px 10px; border-bottom: 1px solid #cbd5e1; font-weight: 600; color: #334155; }
    td { padding: 9px 10px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
    .summary-grid { display: grid; grid-template-columns: 1.2fr 0.8fr; gap: 20px; align-items: start; }
    .totals-table td { padding: 6px 8px; border-bottom: 1px solid #f1f5f9; }
    .grand { font-size: 15px; font-weight: 700; background: #f0fdfa; color: #0f766e; }
    .words { font-size: 12.5px; font-weight: 600; color: #0f172a; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 10px 12px; margin-bottom: 14px; }
    @media print {
      body { background: #ffffff; padding: 0; }
      .toolbar { display: none; }
      .sheet { border: none; padding: 0; }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <button class="btn" onclick="window.print()">Print / Save PDF</button>
  </div>
  <div class="sheet">
    <div class="header">
      <div>
        <div class="brand">${escapeHtml(tenant.name)}</div>
        <div class="muted">
          ${escapeHtml(tenant.address)}<br />
          GSTIN: <strong>${escapeHtml(tenant.gstin)}</strong> (${escapeHtml(tenant.stateName)} - ${escapeHtml(tenant.stateCode)})<br />
          Phone: ${escapeHtml(tenant.phone)} · Email: ${escapeHtml(tenant.email)}
        </div>
      </div>
      <div>
        <div class="inv-title">${escapeHtml(invoice.invoiceType)}${invoice.isDummy ? ' (DUMMY)' : ''}</div>
        <div class="muted" style="text-align:right;margin-top:4px;">
          Invoice No: <strong style="color:#0f172a;font-family:monospace;">${escapeHtml(invoice.invoiceNo)}</strong><br />
          Txn Date: ${escapeHtml(invoice.txnDate)} · Due Date: ${escapeHtml(invoice.dueDate)}<br />
          Group Code: <strong style="font-family:monospace;">${escapeHtml(invoice.groupCode || '—')}</strong> · Staff: ${escapeHtml(invoice.staffRef)}
        </div>
      </div>
    </div>

    <div class="meta-grid">
      <div class="box">
        <h4>Bill To</h4>
        <div style="font-weight:600;font-size:14px;">${escapeHtml(invoice.customerName)}</div>
        <div class="muted">
          Child A/C: ${escapeHtml(invoice.childAccount || 'Main Ledger')}<br />
          Customer GSTIN: ${escapeHtml(invoice.customerGstin || 'Unregistered / B2C')}<br />
          Place of Supply: State Code ${escapeHtml(invoice.customerStateCode || tenant.stateCode)} (${interState ? 'Inter-State IGST' : 'Intra-State CGST+SGST'})
        </div>
      </div>
      <div class="box">
        <h4>Bank &amp; UPI Settlement Details</h4>
        <div class="muted">
          Bank: <strong>${escapeHtml(tenant.bankName)}</strong><br />
          A/C No: <strong style="font-family:monospace;">${escapeHtml(tenant.accountNo)}</strong> · IFSC: <strong style="font-family:monospace;">${escapeHtml(tenant.ifsc)}</strong><br />
          UPI ID: <strong style="font-family:monospace;">${escapeHtml(tenant.upiId)}</strong>
        </div>
      </div>
    </div>

    <table>
      <thead>
        <tr>
          <th style="width:36px;text-align:center;">#</th>
          <th>Service &amp; Package Details</th>
          <th>Passport No.</th>
          <th>Traveller (Pax)</th>
          <th style="text-align:center;">Qty</th>
          <th style="text-align:right;">Taxable</th>
          <th style="text-align:right;">GST</th>
          <th style="text-align:right;">Net Total</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml}
      </tbody>
    </table>

    <div class="words">Amount in Words: ${escapeHtml(amountInWordsINR(totals.grandTotal))}</div>

    <div class="summary-grid">
      <div class="box">
        <h4>Notes &amp; Declaration</h4>
        <div class="muted">
          ${escapeHtml(invoice.note || 'Thank you for travelling with us. Please quote Invoice No. during NEFT/UPI transfers.')}<br /><br />
          1. Embassy/VFS/MRV pass-through fees are non-refundable once submitted.<br />
          2. Airline fare rules &amp; hotel free-cancellation cutoffs apply strictly per booking vouchers.<br />
          3. Subject to ${escapeHtml(tenant.stateName)} jurisdiction.
        </div>
      </div>
      <div class="box" style="padding:0;overflow:hidden;">
        <table class="totals-table" style="margin:0;">
          <tr><td>Total Taxable Value</td><td style="text-align:right;font-family:monospace;">${formatINR(totals.taxableTotal)}</td></tr>
          ${
            interState
              ? `<tr><td>IGST</td><td style="text-align:right;font-family:monospace;">${formatINR(totals.igstTotal)}</td></tr>`
              : `<tr><td>CGST</td><td style="text-align:right;font-family:monospace;">${formatINR(totals.cgstTotal)}</td></tr>
                 <tr><td>SGST</td><td style="text-align:right;font-family:monospace;">${formatINR(totals.sgstTotal)}</td></tr>`
          }
          <tr><td>Invoice Round Off</td><td style="text-align:right;font-family:monospace;">${formatINR(invoice.invoiceRoundOff)}</td></tr>
          <tr class="grand"><td>Grand Total</td><td style="text-align:right;font-family:monospace;">${formatINR(totals.grandTotal)}</td></tr>
          <tr><td>Amount Received</td><td style="text-align:right;font-family:monospace;color:#16a34a;">${formatINR(paid)}</td></tr>
          <tr><td style="font-weight:600;">Balance Due</td><td style="text-align:right;font-family:monospace;font-weight:600;color:${balance > 0 ? '#dc2626' : '#16a34a'};">${formatINR(balance)}</td></tr>
        </table>
      </div>
    </div>
  </div>
</body>
</html>`;
}

export function generateWhatsAppSummary(
  invoice: Invoice,
  tenant: Tenant,
  receipts: Receipt[]
): string {
  const interState = isInterStateGST(tenant.stateCode, invoice.customerStateCode);
  const totals = calcInvoiceTotals(invoice.lines, invoice.invoiceRoundOff, interState);
  const paid = getInvoicePaidAmount(invoice.id, receipts);
  const balance = round2(totals.grandTotal - paid);

  const paxSet = Array.from(new Set(invoice.lines.map((l) => l.paxName).filter(Boolean)));
  const itemLines = invoice.lines.map((l, i) => {
    const m = calcLineItem(l, interState);
    return `${i + 1}. ${l.packageTitle} (${l.paxName}) — ${formatINR(m.netTotal)}`;
  });

  return [
    `*${tenant.name}*`,
    `Invoice: *${invoice.invoiceNo}* (${invoice.invoiceType})`,
    `Customer: ${invoice.customerName}`,
    `Group Code: ${invoice.groupCode || 'N/A'} | Travellers: ${paxSet.join(', ')}`,
    ``,
    `*Services (${invoice.lines.length} items):*`,
    ...itemLines,
    ``,
    `GST (${interState ? 'IGST' : 'CGST+SGST'}): ${formatINR(totals.gstTotal)}`,
    `*Grand Total:* ${formatINR(totals.grandTotal)}`,
    `Received: ${formatINR(paid)} | *Balance Due:* ${formatINR(balance)}`,
    `UPI: ${tenant.upiId} | Bank: ${tenant.bankName} A/C ${tenant.accountNo}`,
  ].join('\n');
}
