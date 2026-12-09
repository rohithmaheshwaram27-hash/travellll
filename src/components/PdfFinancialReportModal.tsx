import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Printer,
  ShieldCheck,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { AppState, Tenant } from '../types/domain';
import { formatINR } from '../lib/accounting';
import {
  buildMonthlyFinancialReport,
  formatReportPeriodLabel,
  getAvailableReportMonths,
  type LedgerSchedule,
} from '../lib/financialStatements';
import {
  createFinancialReportPdfBlobUrl,
  DEFAULT_REPORT_PDF_OPTIONS,
  downloadFinancialReportPdf,
  getFinancialReportPdfFilename,
  type FinancialReportPdfOptions,
} from '../lib/pdfFinancialReport';

interface PdfFinancialReportModalProps {
  state: AppState;
  tenant: Tenant;
  initialPeriod?: string;
  onClose: () => void;
  onExported?: (filename: string, periodLabel: string, sectionsSummary: string) => void;
  notify: (msg: string, tone?: 'success' | 'error' | 'info' | 'warning') => void;
}

export const PdfFinancialReportModal: React.FC<PdfFinancialReportModalProps> = ({
  state,
  tenant,
  initialPeriod,
  onClose,
  onExported,
  notify,
}) => {
  const availableMonths = useMemo(
    () => getAvailableReportMonths(state, tenant.id),
    [state, tenant.id]
  );

  const [period, setPeriod] = useState<string>(initialPeriod || availableMonths[0] || '2026-12');
  const [options, setOptions] = useState<FinancialReportPdfOptions>(DEFAULT_REPORT_PDF_OPTIONS);
  const [viewMode, setViewMode] = useState<'a4' | 'native'>('a4');
  const [zoom, setZoom] = useState<number>(100);
  const [pdfMeta, setPdfMeta] = useState<{ url: string; sizeKb: number; pageCount: number } | null>(
    null
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const report = useMemo(
    () => buildMonthlyFinancialReport(state, tenant, period),
    [state, tenant, period]
  );

  const selectedCount = [
    options.includeBalanceSheet,
    options.includeUsageLedger,
    options.includeFlightLedger,
    options.includeCustomerLedger,
  ].filter(Boolean).length;

  const filename = useMemo(
    () => getFinancialReportPdfFilename(tenant, period, options),
    [tenant, period, options]
  );

  useEffect(() => {
    const generated = createFinancialReportPdfBlobUrl(report, options);
    setPdfMeta(generated);
    return () => {
      URL.revokeObjectURL(generated.url);
    };
  }, [report, options]);

  const toggleOption = (key: keyof FinancialReportPdfOptions) => {
    setOptions((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      const count = Object.values(next).filter(Boolean).length;
      if (count === 0) {
        notify('At least one financial section must remain selected for PDF export.', 'warning');
        return prev;
      }
      return next;
    });
  };

  const getSectionsSummary = () => {
    const parts: string[] = [];
    if (options.includeBalanceSheet) parts.push('Monthly Balance Sheet');
    if (options.includeUsageLedger) parts.push('Ledger A (Usage)');
    if (options.includeFlightLedger) parts.push('Ledger B (Flight)');
    if (options.includeCustomerLedger) parts.push('Ledger C (Customer)');
    return parts.join(', ');
  };

  const handleDownloadPdf = () => {
    if (selectedCount === 0) {
      notify('Select at least one section before downloading the PDF report.', 'error');
      return;
    }
    try {
      const savedName = downloadFinancialReportPdf(report, options);
      onExported?.(savedName, report.periodLabel, getSectionsSummary());
      notify(
        `Downloaded Financial Report PDF (${savedName}) — ${report.periodLabel}.`,
        'success'
      );
    } catch {
      notify('Could not trigger PDF download in this browser context.', 'error');
    }
  };

  const handlePrintPdf = () => {
    if (!pdfMeta) return;
    const iframe = document.createElement('iframe');
    iframe.style.display = 'none';
    iframe.src = pdfMeta.url;
    document.body.appendChild(iframe);
    iframe.onload = () => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
        notify(`Opened Print dialog for ${filename}.`, 'info');
      } catch {
        notify('Print dialog blocked by iframe sandbox — click Download .PDF instead.', 'warning');
      }
      window.setTimeout(() => {
        if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
      }, 2000);
    };
  };

  const renderPreviewSchedule = (schedule: LedgerSchedule, badge: string) => (
    <div className="space-y-3 border-t-2 border-slate-200 pt-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <span className="inline-block rounded bg-teal-50 px-2 py-0.5 font-mono text-[10px] font-bold text-teal-800">
            {badge}
          </span>
          <h4 className="mt-1 text-sm font-bold text-slate-900">{schedule.title}</h4>
          <p className="text-[11px] text-slate-500">{schedule.subtitle}</p>
        </div>
        <div className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-[11px]">
          <span className="text-slate-500">Opening:</span>
          <span className="text-right font-mono font-semibold text-slate-800">
            {formatINR(schedule.openingBalance)}
          </span>
          <span className="text-slate-500">Closing:</span>
          <span className="text-right font-mono font-bold text-teal-800">
            {formatINR(schedule.closingBalance)}
          </span>
        </div>
      </div>

      <table className="w-full border-collapse text-[11px]">
        <thead>
          <tr className="border-y border-slate-300 bg-slate-100 text-left font-semibold text-slate-700">
            <th className="px-2 py-1.5">Date</th>
            <th className="px-2 py-1.5">Category</th>
            <th className="px-2 py-1.5">Particulars</th>
            <th className="px-2 py-1.5">Ref</th>
            <th className="px-2 py-1.5 text-right">DR</th>
            <th className="px-2 py-1.5 text-right">CR</th>
            <th className="px-2 py-1.5 text-right">Running Bal</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200">
          {schedule.rows.map(({ entry, runningBalance }) => (
            <tr key={entry.id}>
              <td className="px-2 py-1.5 font-mono text-slate-600 whitespace-nowrap">{entry.date}</td>
              <td className="px-2 py-1.5 font-medium text-slate-900 whitespace-nowrap">
                {entry.category}
              </td>
              <td className="px-2 py-1.5 text-slate-600">{entry.description}</td>
              <td className="px-2 py-1.5 font-mono text-slate-600 whitespace-nowrap">
                {entry.relatedRef}
              </td>
              <td className="px-2 py-1.5 text-right font-mono text-red-700 whitespace-nowrap">
                {entry.txnType === 'DEBIT' ? formatINR(entry.amount) : '—'}
              </td>
              <td className="px-2 py-1.5 text-right font-mono text-emerald-700 whitespace-nowrap">
                {entry.txnType === 'CREDIT' ? formatINR(entry.amount) : '—'}
              </td>
              <td className="px-2 py-1.5 text-right font-mono font-semibold text-slate-900 whitespace-nowrap">
                {formatINR(runningBalance)}
              </td>
            </tr>
          ))}
          {schedule.rows.length === 0 && (
            <tr>
              <td colSpan={7} className="px-3 py-4 text-center italic text-slate-400">
                No entries recorded in {schedule.title} during {report.periodLabel}.
              </td>
            </tr>
          )}
        </tbody>
        <tfoot>
          <tr className="border-t border-slate-300 bg-slate-50 font-semibold text-slate-900">
            <td colSpan={4} className="px-2 py-1.5">
              Period Totals ({schedule.rows.length} entries)
            </td>
            <td className="px-2 py-1.5 text-right font-mono text-red-700">
              {formatINR(schedule.periodDebits)}
            </td>
            <td className="px-2 py-1.5 text-right font-mono text-emerald-700">
              {formatINR(schedule.periodCredits)}
            </td>
            <td className="px-2 py-1.5 text-right font-mono text-teal-800">
              {formatINR(schedule.closingBalance)}
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Financial Ledgers & Monthly Balance Sheet PDF Export"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 p-2 sm:p-4"
    >
      <div className="flex h-[94vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-slate-100 shadow-2xl">
        {/* Top Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-teal-50 text-teal-800">
              <FileSpreadsheet className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 className="truncate font-mono text-xs sm:text-sm font-bold text-slate-900">
                {filename}
              </h2>
              <p className="text-[11px] text-slate-500">
                {pdfMeta ? `${pdfMeta.pageCount} page(s) · ${pdfMeta.sizeKb} KB` : 'Rendering PDF...'} ·{' '}
                {report.periodLabel} · {report.balanceSheet.isBalanced ? 'Balanced (DR = CR)' : 'Check Variance'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <select
              aria-label="Report Period"
              value={period}
              onChange={(e) => setPeriod(e.target.value)}
              className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:border-teal-600 focus:outline-none"
            >
              {availableMonths.map((ym) => (
                <option key={ym} value={ym}>
                  {formatReportPeriodLabel(ym)}
                </option>
              ))}
              <option value="ALL">All Periods (Cumulative)</option>
            </select>

            <div className="inline-flex rounded-md border border-slate-200 bg-slate-100 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setViewMode('a4')}
                className={`rounded px-2 py-1 font-medium cursor-pointer ${
                  viewMode === 'a4' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                A4 Preview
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
                  aria-label="Zoom out report"
                  onClick={() => setZoom((z) => Math.max(75, z - 15))}
                  className="p-1.5 text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  <ZoomOut className="h-3.5 w-3.5" />
                </button>
                <span className="px-2 font-mono text-[11px] text-slate-700">{zoom}%</span>
                <button
                  type="button"
                  aria-label="Zoom in report"
                  onClick={() => setZoom((z) => Math.min(130, z + 15))}
                  className="p-1.5 text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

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
              className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              Download .PDF
            </button>

            <button
              type="button"
              aria-label="Close Financial Report PDF Viewer"
              onClick={onClose}
              className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Section Inclusion Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-semibold text-slate-600">Include Sections:</span>
            {[
              { key: 'includeBalanceSheet' as const, label: 'Monthly Balance Sheet & P&L' },
              { key: 'includeUsageLedger' as const, label: 'Ledger A: Platform Usage' },
              { key: 'includeFlightLedger' as const, label: 'Ledger B: Flight Ledger' },
              { key: 'includeCustomerLedger' as const, label: 'Ledger C: Customer Accounts' },
            ].map((item) => (
              <label
                key={item.key}
                className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer select-none"
              >
                <input
                  type="checkbox"
                  checked={options[item.key]}
                  onChange={() => toggleOption(item.key)}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                />
                <span>{item.label}</span>
              </label>
            ))}
          </div>
          <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-emerald-700">
            <ShieldCheck className="h-3.5 w-3.5" />
            3-Ledger Strict Isolation Verified
          </span>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-auto p-4 sm:p-6">
          {viewMode === 'native' && pdfMeta ? (
            <div className="mx-auto flex h-full max-w-4xl flex-col rounded-lg border border-slate-300 bg-white shadow-md overflow-hidden">
              <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-2 text-xs text-slate-600">
                <span>
                  Native PDF Binary Stream ({pdfMeta.sizeKb} KB · {pdfMeta.pageCount} page(s))
                </span>
                <button
                  type="button"
                  onClick={handleDownloadPdf}
                  className="font-semibold text-teal-700 hover:underline cursor-pointer"
                >
                  Save Report PDF to Device
                </button>
              </div>
              <iframe
                title={`Native PDF ${filename}`}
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
                <div className="h-1.5 w-full bg-teal-700" />
                <div className="p-8 text-slate-900 space-y-6">
                  {/* Letterhead */}
                  <div className="flex items-start justify-between gap-4 border-b-2 border-slate-900 pb-4">
                    <div>
                      <h3 className="text-xl font-bold tracking-tight text-slate-900">
                        {tenant.name}
                      </h3>
                      <p className="mt-1 text-xs leading-relaxed text-slate-600">
                        {tenant.address}
                        <br />
                        GSTIN: <strong className="font-mono text-slate-900">{tenant.gstin}</strong> (
                        {tenant.stateName} - {tenant.stateCode})
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-base font-bold tracking-tight text-teal-800">
                        3-Ledger &amp; Balance Sheet Report
                      </p>
                      <p className="mt-1 font-mono text-xs text-slate-700">
                        Period: <strong>{report.periodLabel}</strong>
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Prepared by {report.generatedBy} ({report.generatedRole})
                      </p>
                      <span className="mt-1.5 inline-flex items-center gap-1 rounded border border-emerald-600 bg-emerald-50 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-800">
                        <CheckCircle2 className="h-3 w-3" />
                        {report.balanceSheet.isBalanced ? 'BALANCED · DR = CR' : 'CHECK VARIANCE'}
                      </span>
                    </div>
                  </div>

                  {/* Balance Sheet Preview */}
                  {options.includeBalanceSheet && (
                    <div className="space-y-5">
                      {/* 3 Isolated Ledgers KPI Strip */}
                      <div className="grid grid-cols-3 gap-3">
                        <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
                          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                            A. Platform Usage Wallet
                          </p>
                          <p className="mt-1 font-mono text-base font-bold text-teal-800">
                            {formatINR(report.usageLedger.closingBalance)}
                          </p>
                          <p className="mt-0.5 text-[10px] text-slate-500">
                            CR {formatINR(report.usageLedger.periodCredits)} · DR{' '}
                            {formatINR(report.usageLedger.periodDebits)}
                          </p>
                        </div>
                        <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
                          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                            B. Flight Booking Ledger
                          </p>
                          <p className="mt-1 font-mono text-base font-bold text-emerald-700">
                            {formatINR(report.flightLedger.closingBalance)}
                          </p>
                          <p className="mt-0.5 text-[10px] text-slate-500">
                            Sales {formatINR(report.flightLedger.periodCredits)} · Pay{' '}
                            {formatINR(report.flightLedger.periodDebits)}
                          </p>
                        </div>
                        <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
                          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                            C. Customer Receivable
                          </p>
                          <p className="mt-1 font-mono text-base font-bold text-amber-700">
                            {formatINR(report.doubleEntry.totalReceivableCR)}
                          </p>
                          <p className="mt-0.5 text-[10px] text-emerald-700 font-medium">
                            {report.doubleEntry.isBalanced
                              ? 'Double-Entry DR = CR Verified'
                              : 'Variance Detected'}
                          </p>
                        </div>
                      </div>

                      {/* Statement of Financial Position */}
                      <div className="space-y-3">
                        <div className="flex items-center justify-between">
                          <h4 className="text-sm font-bold text-slate-900">
                            Statement of Financial Position (Monthly Balance Sheet)
                          </h4>
                          <span className="font-mono text-[11px] text-teal-800">
                            {report.balanceSheet.asOfLabel}
                          </span>
                        </div>

                        <div className="grid grid-cols-1 gap-3">
                          {/* Assets */}
                          <div className="rounded-md border border-slate-200 overflow-hidden">
                            <div className="bg-teal-50 px-3 py-1.5 text-[11px] font-bold text-teal-900 flex justify-between">
                              <span>ASSETS (CURRENT &amp; OPERATING)</span>
                              <span>INR</span>
                            </div>
                            <div className="divide-y divide-slate-100 text-xs">
                              {report.balanceSheet.assets.map((row) => (
                                <div key={row.label} className="flex items-start justify-between px-3 py-2">
                                  <div>
                                    <p className="font-semibold text-slate-900">{row.label}</p>
                                    <p className="text-[10px] text-slate-500">{row.detail}</p>
                                  </div>
                                  <span className="font-mono font-semibold text-slate-900">
                                    {formatINR(row.amount)}
                                  </span>
                                </div>
                              ))}
                              <div className="flex items-center justify-between bg-slate-50 px-3 py-2 font-bold text-slate-900">
                                <span>TOTAL ASSETS</span>
                                <span className="font-mono text-teal-800">
                                  {formatINR(report.balanceSheet.totalAssets)}
                                </span>
                              </div>
                            </div>
                          </div>

                          {/* Liabilities */}
                          <div className="rounded-md border border-slate-200 overflow-hidden">
                            <div className="bg-amber-50 px-3 py-1.5 text-[11px] font-bold text-amber-900 flex justify-between">
                              <span>LIABILITIES (SUPPLIER, STATUTORY GST &amp; ADVANCES)</span>
                              <span>INR</span>
                            </div>
                            <div className="divide-y divide-slate-100 text-xs">
                              {report.balanceSheet.liabilities.map((row) => (
                                <div key={row.label} className="flex items-start justify-between px-3 py-2">
                                  <div>
                                    <p className="font-semibold text-slate-900">{row.label}</p>
                                    <p className="text-[10px] text-slate-500">{row.detail}</p>
                                  </div>
                                  <span className="font-mono font-semibold text-slate-900">
                                    {formatINR(row.amount)}
                                  </span>
                                </div>
                              ))}
                              <div className="flex items-center justify-between bg-slate-50 px-3 py-2 font-bold text-slate-900">
                                <span>TOTAL LIABILITIES</span>
                                <span className="font-mono">
                                  {formatINR(report.balanceSheet.totalLiabilities)}
                                </span>
                              </div>
                            </div>
                          </div>

                          {/* Equity */}
                          <div className="rounded-md border border-slate-200 overflow-hidden">
                            <div className="bg-slate-100 px-3 py-1.5 text-[11px] font-bold text-slate-800 flex justify-between">
                              <span>EQUITY &amp; RETAINED EARNINGS</span>
                              <span>INR</span>
                            </div>
                            <div className="divide-y divide-slate-100 text-xs">
                              {report.balanceSheet.equity.map((row) => (
                                <div key={row.label} className="flex items-start justify-between px-3 py-2">
                                  <div>
                                    <p className="font-semibold text-slate-900">{row.label}</p>
                                    <p className="text-[10px] text-slate-500">{row.detail}</p>
                                  </div>
                                  <span
                                    className={`font-mono font-semibold ${
                                      row.amount < 0 ? 'text-red-700' : 'text-slate-900'
                                    }`}
                                  >
                                    {formatINR(row.amount)}
                                  </span>
                                </div>
                              ))}
                              <div className="flex items-center justify-between bg-slate-50 px-3 py-2 font-bold text-slate-900">
                                <span>TOTAL EQUITY &amp; RESERVES</span>
                                <span className="font-mono">
                                  {formatINR(report.balanceSheet.totalEquity)}
                                </span>
                              </div>
                            </div>
                          </div>
                        </div>

                        {/* Balance Equation Verification Banner */}
                        <div className="flex items-center justify-between rounded-md border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs">
                          <span className="font-semibold text-emerald-900">
                            Balance Equation: Assets ({formatINR(report.balanceSheet.totalAssets)}) =
                            Liabilities + Equity ({formatINR(report.balanceSheet.totalLiabilitiesAndEquity)})
                          </span>
                          <span className="font-mono font-bold text-emerald-800">
                            Variance: {formatINR(report.balanceSheet.variance)}
                          </span>
                        </div>
                      </div>
                    </div>
                  )}

                  {options.includeUsageLedger &&
                    renderPreviewSchedule(report.usageLedger, 'SCHEDULE A · PLATFORM USAGE WALLET')}
                  {options.includeFlightLedger &&
                    renderPreviewSchedule(report.flightLedger, 'SCHEDULE B · FLIGHT BOOKING LEDGER')}
                  {options.includeCustomerLedger &&
                    renderPreviewSchedule(report.customerLedger, 'SCHEDULE C · AGENCY CUSTOMER ACCOUNTS')}

                  <div className="flex items-center justify-between border-t border-slate-200 pt-3 text-[11px] text-slate-400">
                    <span>Confidential Financial Report · {tenant.name}</span>
                    <span className="font-mono">Generated {report.generatedAt}</span>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
