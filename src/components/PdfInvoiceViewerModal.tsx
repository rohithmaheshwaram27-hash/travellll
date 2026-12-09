import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileCode2,
  FileText,
  Mail,
  MessageSquare,
  Printer,
  Send,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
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
} from '../lib/accounting';
import {
  createInvoicePdfBlobUrl,
  downloadInvoicePdf,
  getInvoicePdfFilename,
  getInvoiceStatusLabel,
} from '../lib/pdfInvoice';
import { generateShareableInvoiceHTML } from '../lib/htmlInvoice';

interface PdfInvoiceViewerModalProps {
  invoice: Invoice;
  tenant: Tenant;
  receipts: Receipt[];
  onClose: () => void;
  onDownloadHtml: () => void;
  onCopyWhatsApp: () => void;
  onSendToClient: (channel: 'WhatsApp + PDF' | 'Email + PDF') => void;
  notify: (msg: string, tone?: 'success' | 'error' | 'info' | 'warning') => void;
}

export const PdfInvoiceViewerModal: React.FC<PdfInvoiceViewerModalProps> = ({
  invoice,
  tenant,
  receipts,
  onClose,
  onDownloadHtml,
  onCopyWhatsApp,
  onSendToClient,
  notify,
}) => {
  const [viewMode, setViewMode] = useState<'a4' | 'native'>('a4');
  const [zoom, setZoom] = useState<number>(100);
  const [pdfMeta, setPdfMeta] = useState<{ url: string; sizeKb: number; pageCount: number } | null>(
    null
  );
  const printIframeRef = useRef<HTMLIFrameElement | null>(null);

  const interState = isInterStateGST(tenant.stateCode, invoice.customerStateCode);
  const totals = useMemo(
    () => calcInvoiceTotals(invoice.lines, invoice.invoiceRoundOff, interState),
    [invoice.lines, invoice.invoiceRoundOff, interState]
  );
  const paid = useMemo(() => getInvoicePaidAmount(invoice.id, receipts), [invoice.id, receipts]);
  const balance = round2(totals.grandTotal - paid);
  const status = getInvoiceStatusLabel(invoice, totals.grandTotal, paid);
  const filename = getInvoicePdfFilename(invoice);

  useEffect(() => {
    const generated = createInvoicePdfBlobUrl(invoice, tenant, receipts);
    setPdfMeta(generated);
    return () => {
      URL.revokeObjectURL(generated.url);
    };
  }, [invoice, tenant, receipts]);

  const handleDownloadPdf = () => {
    try {
      const savedName = downloadInvoicePdf(invoice, tenant, receipts);
      notify(`Downloaded PDF Invoice (${savedName}) — ready to send to client.`, 'success');
    } catch {
      notify('Could not generate PDF download in this browser context. Use Print / Save PDF.', 'error');
    }
  };

  const handlePrintPdf = () => {
    const html = generateShareableInvoiceHTML(invoice, tenant, receipts);
    if (printIframeRef.current) {
      const doc = printIframeRef.current.contentDocument;
      if (doc) {
        doc.open();
        doc.write(html);
        doc.close();
        window.setTimeout(() => {
          try {
            printIframeRef.current?.contentWindow?.focus();
            printIframeRef.current?.contentWindow?.print();
            notify(`Opened Print / Save as PDF dialog for ${invoice.invoiceNo}.`, 'info');
          } catch {
            notify('Print dialog blocked by iframe sandbox — click Download .PDF instead.', 'warning');
          }
        }, 120);
      }
    }
  };

  const stampStyles: Record<typeof status.tone, string> = {
    paid: 'border-emerald-600 text-emerald-700 bg-emerald-50/80',
    partial: 'border-amber-600 text-amber-800 bg-amber-50/80',
    unpaid: 'border-red-600 text-red-700 bg-red-50/80',
    dummy: 'border-slate-500 text-slate-700 bg-slate-100',
    credit: 'border-indigo-600 text-indigo-700 bg-indigo-50/80',
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`PDF Invoice Viewer ${invoice.invoiceNo}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 p-2 sm:p-4"
    >
      <div className="flex h-[94vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-slate-100 shadow-2xl">
        {/* Viewer Top Control Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-teal-50 text-teal-800">
              <FileText className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 className="truncate font-mono text-xs sm:text-sm font-bold text-slate-900">
                {filename}
              </h2>
              <p className="text-[11px] text-slate-500">
                {pdfMeta ? `${pdfMeta.pageCount} page(s) · ${pdfMeta.sizeKb} KB` : 'Rendering PDF...'} ·{' '}
                {invoice.lines.length} package(s) · {interState ? 'Inter-State IGST' : 'Intra-State CGST+SGST'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {/* View Mode Toggle */}
            <div className="inline-flex rounded-md border border-slate-200 bg-slate-100 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setViewMode('a4')}
                className={`rounded px-2 py-1 font-medium cursor-pointer ${
                  viewMode === 'a4' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                A4 Viewer
              </button>
              <button
                type="button"
                onClick={() => setViewMode('native')}
                className={`rounded px-2 py-1 font-medium cursor-pointer ${
                  viewMode === 'native' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                Native PDF
              </button>
            </div>

            {viewMode === 'a4' && (
              <div className="hidden sm:inline-flex items-center rounded-md border border-slate-200 bg-white text-xs">
                <button
                  type="button"
                  aria-label="Zoom out PDF"
                  onClick={() => setZoom((z) => Math.max(75, z - 15))}
                  className="p-1.5 text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  <ZoomOut className="h-3.5 w-3.5" />
                </button>
                <span className="px-2 font-mono text-[11px] text-slate-700">{zoom}%</span>
                <button
                  type="button"
                  aria-label="Zoom in PDF"
                  onClick={() => setZoom((z) => Math.min(130, z + 15))}
                  className="p-1.5 text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={onCopyWhatsApp}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <MessageSquare className="h-3.5 w-3.5" />
              WhatsApp
            </button>
            <button
              type="button"
              onClick={onDownloadHtml}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <FileCode2 className="h-3.5 w-3.5" />
              .HTML
            </button>
            <button
              type="button"
              onClick={handlePrintPdf}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <Printer className="h-3.5 w-3.5" />
              Print
            </button>
            <button
              type="button"
              onClick={handleDownloadPdf}
              className="inline-flex items-center gap-1 rounded-md bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              Download .PDF
            </button>
            <button
              type="button"
              onClick={() => onSendToClient('Email + PDF')}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <Mail className="h-3.5 w-3.5" />
              Email + PDF
            </button>
            <button
              type="button"
              onClick={() => onSendToClient('WhatsApp + PDF')}
              className="inline-flex items-center gap-1 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 cursor-pointer"
            >
              <Send className="h-3.5 w-3.5" />
              WhatsApp + PDF
            </button>
            <button
              type="button"
              aria-label="Close PDF Invoice Viewer"
              onClick={onClose}
              className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Viewer Body */}
        <div className="flex-1 overflow-auto p-4 sm:p-6">
          {viewMode === 'native' && pdfMeta ? (
            <div className="mx-auto flex h-full max-w-4xl flex-col rounded-lg border border-slate-300 bg-white shadow-md overflow-hidden">
              <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-2 text-xs text-slate-600">
                <span>Native PDF Binary Stream ({pdfMeta.sizeKb} KB · {pdfMeta.pageCount} page)</span>
                <button
                  type="button"
                  onClick={handleDownloadPdf}
                  className="font-semibold text-teal-700 hover:underline cursor-pointer"
                >
                  Save PDF to Device
                </button>
              </div>
              <iframe
                title={`Native PDF ${invoice.invoiceNo}`}
                src={pdfMeta.url}
                className="flex-1 w-full bg-slate-200"
              />
            </div>
          ) : (
            <div className="w-max mx-auto">
              <div
                style={{
                  width: '794px',
                  transform: zoom === 100 ? undefined : `scale(${zoom / 100})`,
                  transformOrigin: 'top center',
                }}
                className="rounded-md border border-slate-300 bg-white shadow-lg overflow-hidden"
              >
                {/* Teal A4 Top Ribbon */}
                <div className="h-1.5 w-full bg-teal-700" />

                <div className="p-8 text-slate-900 space-y-5">
                  {/* Letterhead */}
                  <div className="flex items-start justify-between gap-4 border-b-2 border-slate-900 pb-4">
                    <div>
                      <h3 className="text-xl font-bold tracking-tight text-slate-900">
                        {tenant.name}
                      </h3>
                      <p className="mt-1 text-xs leading-relaxed text-slate-600">
                        {tenant.address}
                        <br />
                        GSTIN: <strong className="font-mono text-slate-900">{tenant.gstin}</strong> ({tenant.stateName} - {tenant.stateCode})
                        <br />
                        Phone: {tenant.phone} · Email: {tenant.email}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-lg font-bold tracking-tight text-teal-800">
                        {invoice.invoiceType}
                        {invoice.isDummy ? ' (DUMMY)' : ''}
                      </p>
                      <div className="mt-1 text-xs text-slate-600 space-y-0.5">
                        <p>
                          Invoice No:{' '}
                          <strong className="font-mono text-slate-900">{invoice.invoiceNo}</strong>
                        </p>
                        <p className="font-mono">
                          Date: {invoice.txnDate} · Due: {invoice.dueDate}
                        </p>
                        <p>
                          Group: <strong className="font-mono">{invoice.groupCode || '—'}</strong> · Staff: {invoice.staffRef}
                        </p>
                      </div>
                      <span
                        className={`mt-2 inline-block rounded border px-2 py-0.5 font-mono text-[10px] font-bold tracking-wider ${stampStyles[status.tone]}`}
                      >
                        {status.label}
                      </span>
                    </div>
                  </div>

                  {/* Bill To & Bank Details */}
                  <div className="grid grid-cols-2 gap-4 text-xs">
                    <div className="rounded-md border border-slate-200 p-3.5">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                        Bill To
                      </p>
                      <p className="mt-1 text-sm font-bold text-slate-900">{invoice.customerName}</p>
                      <p className="mt-1 leading-relaxed text-slate-600">
                        Child A/C: {invoice.childAccount || 'Main Ledger'}
                        <br />
                        Customer GSTIN:{' '}
                        <span className="font-mono">{invoice.customerGstin || 'Unregistered / B2C'}</span>
                        <br />
                        Place of Supply: State {invoice.customerStateCode || tenant.stateCode} (
                        {interState ? 'Inter-State IGST' : 'Intra-State CGST+SGST'})
                      </p>
                    </div>
                    <div className="rounded-md border border-slate-200 p-3.5">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                        Bank &amp; UPI Settlement Details
                      </p>
                      <p className="mt-1 text-sm font-bold text-slate-900">{tenant.bankName}</p>
                      <p className="mt-1 leading-relaxed text-slate-600">
                        Account No: <strong className="font-mono text-slate-900">{tenant.accountNo}</strong>
                        <br />
                        IFSC Code: <strong className="font-mono text-slate-900">{tenant.ifsc}</strong>
                        <br />
                        UPI ID: <strong className="font-mono text-teal-800">{tenant.upiId}</strong>
                      </p>
                    </div>
                  </div>

                  {/* Line Items Table */}
                  <table className="w-full border-collapse text-xs">
                    <thead>
                      <tr className="border-y border-slate-300 bg-slate-100 text-left text-[11px] font-semibold text-slate-700">
                        <th className="px-2 py-2 text-center w-8">#</th>
                        <th className="px-2 py-2">Service &amp; Package Details</th>
                        <th className="px-2 py-2">Passport No.</th>
                        <th className="px-2 py-2">Traveller</th>
                        <th className="px-2 py-2 text-center">Qty</th>
                        <th className="px-2 py-2 text-right">Taxable</th>
                        <th className="px-2 py-2 text-right">GST</th>
                        <th className="px-2 py-2 text-right">Net Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {invoice.lines.map((line, idx) => {
                        const m = calcLineItem(line, interState);
                        const svc = getServiceDef(line.serviceType);
                        const metaStr = Object.entries(line.serviceMeta)
                          .filter(([, v]) => v && v.trim())
                          .map(([k, v]) => `${k}: ${v}`)
                          .join(' · ');
                        return (
                          <tr key={line.id}>
                            <td className="px-2 py-2 text-center font-mono text-slate-500">
                              {idx + 1}
                            </td>
                            <td className="px-2 py-2">
                              <div className="font-semibold text-slate-900">{line.packageTitle}</div>
                              <div className="mt-0.5 text-[10px] text-slate-500">
                                {svc.label} · SAC {svc.sacCode} · Tax {line.taxMode === 'on-sc' ? 'on SC' : 'on WP'} ({line.gstRate}%)
                              </div>
                              {metaStr && (
                                <div className="mt-0.5 text-[10px] text-slate-400">{metaStr}</div>
                              )}
                            </td>
                            <td className="px-2 py-2 font-mono text-[11px] text-slate-700">
                              {line.passportNo || '—'}
                            </td>
                            <td className="px-2 py-2 text-slate-800">{line.paxName}</td>
                            <td className="px-2 py-2 text-center font-mono">{line.qty}</td>
                            <td className="px-2 py-2 text-right font-mono tabular-nums">
                              {formatINR(m.taxable)}
                            </td>
                            <td className="px-2 py-2 text-right font-mono tabular-nums">
                              {formatINR(m.gstAmount)}
                            </td>
                            <td className="px-2 py-2 text-right font-mono font-semibold tabular-nums text-slate-900">
                              {formatINR(m.netTotal)}
                            </td>
                          </tr>
                        );
                      })}
                      {invoice.lines.length === 0 && (
                        <tr>
                          <td colSpan={8} className="px-4 py-6 text-center text-slate-400 italic">
                            No service items in this invoice.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>

                  {/* Amount in Words */}
                  <div className="rounded-md border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs font-semibold text-slate-900">
                    Amount in Words: {amountInWordsINR(totals.grandTotal)}
                  </div>

                  {/* Notes & Totals */}
                  <div className="grid grid-cols-12 gap-4 items-start text-xs">
                    <div className="col-span-7 rounded-md border border-slate-200 p-3.5 text-slate-600 space-y-1.5">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                        Notes &amp; Declaration
                      </p>
                      <p className="text-slate-700">
                        {invoice.note ||
                          'Thank you for travelling with us. Please quote Invoice No. during NEFT/UPI transfers.'}
                      </p>
                      <ol className="list-decimal pl-4 text-[11px] text-slate-500 space-y-0.5 pt-1">
                        <li>Embassy/VFS/MRV pass-through fees are non-refundable once submitted.</li>
                        <li>Airline fare rules &amp; hotel free-cancellation deadlines apply per vouchers.</li>
                        <li>Subject to {tenant.stateName} jurisdiction. E. &amp; O.E.</li>
                      </ol>
                    </div>
                    <div className="col-span-5 rounded-md border border-slate-200 overflow-hidden">
                      <table className="w-full text-xs">
                        <tbody className="divide-y divide-slate-100">
                          <tr>
                            <td className="px-3 py-1.5 text-slate-600">Total Taxable Value</td>
                            <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                              {formatINR(totals.taxableTotal)}
                            </td>
                          </tr>
                          {interState ? (
                            <tr>
                              <td className="px-3 py-1.5 text-slate-600">IGST (Inter-State)</td>
                              <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                                {formatINR(totals.igstTotal)}
                              </td>
                            </tr>
                          ) : (
                            <>
                              <tr>
                                <td className="px-3 py-1.5 text-slate-600">CGST (Intra-State)</td>
                                <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                                  {formatINR(totals.cgstTotal)}
                                </td>
                              </tr>
                              <tr>
                                <td className="px-3 py-1.5 text-slate-600">SGST (Intra-State)</td>
                                <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                                  {formatINR(totals.sgstTotal)}
                                </td>
                              </tr>
                            </>
                          )}
                          <tr>
                            <td className="px-3 py-1.5 text-slate-600">Invoice Round Off</td>
                            <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                              {formatINR(invoice.invoiceRoundOff)}
                            </td>
                          </tr>
                          <tr className="bg-teal-50 font-bold text-teal-900">
                            <td className="px-3 py-2">Grand Total</td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums">
                              {formatINR(totals.grandTotal)}
                            </td>
                          </tr>
                          <tr>
                            <td className="px-3 py-1.5 text-emerald-700">Amount Received</td>
                            <td className="px-3 py-1.5 text-right font-mono tabular-nums text-emerald-700">
                              {formatINR(paid)}
                            </td>
                          </tr>
                          <tr className="font-semibold">
                            <td className="px-3 py-2 text-slate-900">Balance Due</td>
                            <td
                              className={`px-3 py-2 text-right font-mono tabular-nums ${
                                balance > 0.01 ? 'text-red-700' : 'text-emerald-700'
                              }`}
                            >
                              {formatINR(balance)}
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Verified Footer */}
                  <div className="flex items-center justify-between border-t border-slate-200 pt-3 text-[11px] text-slate-400">
                    <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      GST-Compliant Tax Invoice · {tenant.name}
                    </span>
                    <span className="font-mono">Authorized Signatory (Computer Generated)</span>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Hidden iframe for crisp Print / Save as PDF */}
        <iframe
          ref={printIframeRef}
          title="Print Invoice Frame"
          className="hidden"
          aria-hidden="true"
        />
      </div>
    </div>
  );
};
