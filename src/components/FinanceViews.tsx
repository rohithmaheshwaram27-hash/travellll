import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileText,
  Layers,
  Plus,
  Receipt as ReceiptIcon,
  Scale,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import type { AppState, LedgerType, Receipt, Tenant } from '../types/domain';
import {
  calcInvoiceTotals,
  calcLineItem,
  formatINR,
  getInvoicePaidAmount,
  isInterStateGST,
  round2,
  verifyCustomerDoubleEntry,
} from '../lib/accounting';
import {
  buildMonthlyFinancialReport,
  formatReportPeriodLabel,
  getAvailableReportMonths,
} from '../lib/financialStatements';
import {
  DEFAULT_REPORT_PDF_OPTIONS,
  downloadFinancialReportPdf,
} from '../lib/pdfFinancialReport';
import { canPerform } from '../lib/rbac';
import { nextSequenceCode } from '../lib/validation';
import { todayISO, uid } from '../store/useAppStore';
import { PdfFinancialReportModal } from './PdfFinancialReportModal';

interface FinanceProps {
  state: AppState;
  setState: React.Dispatch<React.SetStateAction<AppState>>;
  tenant: Tenant;
  appendAudit: (
    prev: AppState,
    module: string,
    action: string,
    targetRef: string,
    details: string
  ) => AppState['auditLogs'];
  appendLedger: (
    prev: AppState,
    ledgerType: LedgerType,
    txnType: 'CREDIT' | 'DEBIT',
    category: string,
    description: string,
    relatedRef: string,
    amount: number,
    idempotencyKey?: string
  ) => AppState['ledgerEntries'];
  notify: (msg: string, tone?: 'success' | 'error' | 'info' | 'warning') => void;
}

export const WalletsView: React.FC<FinanceProps> = ({
  state,
  setState,
  tenant,
  appendAudit,
  appendLedger,
  notify,
}) => {
  const canTopUp = canPerform(state.activeRole, 'wallet:topup');
  const canMeterWhatsApp =
    canTopUp ||
    canPerform(state.activeRole, 'ops:write') ||
    canPerform(state.activeRole, 'crm:write');
  const isSuspended = tenant.status === 'Suspended';
  const [activeTab, setActiveTab] = useState<LedgerType>('platform_usage');
  const [topUpAmt, setTopUpAmt] = useState('2500');
  const [reportModalOpen, setReportModalOpen] = useState(false);

  const tid = state.activeTenantId;
  const entries = state.ledgerEntries.filter((e) => e.tenantId === tid);
  const invoices = state.invoices.filter((i) => i.tenantId === tid && !i.isDummy);
  const receipts = state.receipts.filter((r) => r.tenantId === tid);

  const usageEntries = entries.filter((e) => e.ledgerType === 'platform_usage');
  const flightEntries = entries.filter((e) => e.ledgerType === 'flight_booking');
  const customerEntries = entries.filter((e) => e.ledgerType === 'customer_account');

  const usageBalance = round2(
    usageEntries.reduce((acc, e) => acc + (e.txnType === 'CREDIT' ? e.amount : -e.amount), 0)
  );
  const flightBilled = round2(
    flightEntries.filter((e) => e.txnType === 'CREDIT').reduce((a, b) => a + b.amount, 0)
  );
  const flightPayable = round2(
    flightEntries.filter((e) => e.txnType === 'DEBIT').reduce((a, b) => a + b.amount, 0)
  );
  const flightMargin = round2(flightBilled - flightPayable);

  const doubleEntry = verifyCustomerDoubleEntry(invoices, receipts, tenant.stateCode);

  const handleTopUp = () => {
    if (isSuspended) {
      notify(`Tenant ${tenant.name} is suspended. Reactivate in Settings before topping up.`, 'error');
      return;
    }
    if (!canTopUp) {
      notify(`Role "${state.activeRole}" cannot top up Platform Usage Wallet.`, 'error');
      return;
    }
    const amt = Number(topUpAmt);
    if (!Number.isFinite(amt) || amt <= 0) {
      notify('Enter a valid top-up amount greater than ₹0.', 'error');
      return;
    }
    const ref = `TOPUP-${Date.now().toString().slice(-5)}`;
    setState((prev) => ({
      ...prev,
      ledgerEntries: appendLedger(
        prev,
        'platform_usage',
        'CREDIT',
        'Prepaid Top-Up',
        `Platform usage credit top-up via Agency Admin (${ref})`,
        ref,
        round2(amt)
      ),
      auditLogs: appendAudit(
        prev,
        'Finance / Usage Wallet',
        'USAGE_WALLET_TOPUP',
        ref,
        `Added ${formatINR(amt)} to Platform Usage Wallet (Ledger A only).`
      ),
    }));
    notify(`Topped up Platform Usage Wallet by ${formatINR(amt)}.`, 'success');
  };

  const handleSimulateWhatsAppMeter = () => {
    if (isSuspended) {
      notify(`Tenant ${tenant.name} is suspended. Reactivate in Settings before dispatching WhatsApp packs.`, 'error');
      return;
    }
    if (!canMeterWhatsApp) {
      notify(`Role "${state.activeRole}" is read-only and cannot debit Platform Usage Wallet.`, 'error');
      return;
    }
    if (usageBalance < 100) {
      notify('Insufficient Platform Usage Wallet balance for WhatsApp pack.', 'error');
      return;
    }
    const ref = `WA-${Date.now().toString().slice(-5)}`;
    setState((prev) => ({
      ...prev,
      ledgerEntries: appendLedger(
        prev,
        'platform_usage',
        'DEBIT',
        'WhatsApp Usage',
        `WhatsApp template batch dispatch (200 sessions · ${ref})`,
        ref,
        100
      ),
      auditLogs: appendAudit(
        prev,
        'Finance / Usage Wallet',
        'WHATSAPP_METER_DEBIT',
        ref,
        `Deducted ₹100 from Platform Usage Wallet ONLY for WhatsApp templates.`
      ),
    }));
    notify('Deducted ₹100 from Platform Usage Wallet ONLY (Flight & Customer ledgers untouched).', 'info');
  };

  const visibleEntries =
    activeTab === 'platform_usage'
      ? usageEntries
      : activeTab === 'flight_booking'
      ? flightEntries
      : customerEntries;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Stage 4: Mandatory 3-Ledger Financial Architecture · Append-Only &amp; Strictly Isolated
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">
            3 Separate Wallets &amp; Ledgers
          </h1>
        </div>
        <button
          type="button"
          onClick={() => setReportModalOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-teal-800 cursor-pointer"
        >
          <Download className="h-3.5 w-3.5" />
          Export 3 Ledgers &amp; Balance Sheet PDF
        </button>
      </div>

      {/* 3 Distinct Ledger Summary Cards */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div
          className={`rounded-lg border p-5 transition-colors ${
            activeTab === 'platform_usage'
              ? 'border-teal-600 bg-white'
              : 'border-slate-200 bg-white'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-800">
              <Wallet className="h-4 w-4" />
              A. Platform Usage Wallet
            </span>
            <span className="text-[11px] text-slate-500">Metered AI / WA</span>
          </div>
          <p className="mt-3 font-mono text-2xl font-bold tabular-nums text-slate-900">
            {formatINR(usageBalance)}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Strictly for WhatsApp, Document AI OCR &amp; Photo Studio credits.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <input
              aria-label="Top-up amount"
              type="number"
              value={topUpAmt}
              onChange={(e) => setTopUpAmt(e.target.value)}
              className="w-24 rounded border border-slate-300 px-2 py-1 font-mono text-xs"
            />
            <button
              type="button"
              disabled={!canTopUp || isSuspended}
              onClick={handleTopUp}
              className="rounded-md bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-40 cursor-pointer"
            >
              Top Up
            </button>
            <button
              type="button"
              disabled={!canMeterWhatsApp || isSuspended}
              onClick={handleSimulateWhatsAppMeter}
              className="rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
            >
              WhatsApp (-₹100)
            </button>
          </div>
        </div>

        <div
          className={`rounded-lg border p-5 transition-colors ${
            activeTab === 'flight_booking'
              ? 'border-teal-600 bg-white'
              : 'border-slate-200 bg-white'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900">
              <Layers className="h-4 w-4 text-slate-600" />
              B. Flight Booking Ledger
            </span>
            <span className="text-[11px] text-slate-500">Airline / Consolidator</span>
          </div>
          <p className="mt-3 font-mono text-2xl font-bold tabular-nums text-emerald-700">
            {formatINR(flightMargin)}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Net Flight Spread (Billed <span className="font-mono">{formatINR(flightBilled)}</span> − Payable{' '}
            <span className="font-mono">{formatINR(flightPayable)}</span>)
          </p>
          <p className="mt-3 text-[11px] text-slate-500">
            Isolated from Platform Usage credits and general customer advances.
          </p>
        </div>

        <div
          className={`rounded-lg border p-5 transition-colors ${
            activeTab === 'customer_account'
              ? 'border-teal-600 bg-white'
              : 'border-slate-200 bg-white'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900">
              <ShieldCheck className="h-4 w-4 text-emerald-700" />
              C. Agency Customer Accounts
            </span>
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
              <CheckCircle2 className="h-3.5 w-3.5" />
              {doubleEntry.isBalanced ? 'DR = CR Balanced' : 'Check Variance'}
            </span>
          </div>
          <p className="mt-3 font-mono text-2xl font-bold tabular-nums text-amber-700">
            {formatINR(doubleEntry.totalReceivableCR)}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Balance Receivable · Billed DR <span className="font-mono">{formatINR(doubleEntry.totalBilledDR)}</span> · Collected CR{' '}
            <span className="font-mono">{formatINR(doubleEntry.totalReceiptsCR)}</span>
          </p>
          <p className="mt-3 font-mono text-[11px] text-emerald-700">
            Trial Check: DR {formatINR(doubleEntry.totalBilledDR)} = CR {formatINR(doubleEntry.totalCreditsCheck)}
          </p>
        </div>
      </div>

      {/* Ledger Tab Selector & Append-Only Table */}
      <div className="rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
          <div className="flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1">
            {[
              { id: 'platform_usage' as LedgerType, label: `A. Platform Usage (${usageEntries.length})` },
              { id: 'flight_booking' as LedgerType, label: `B. Flight Ledger (${flightEntries.length})` },
              { id: 'customer_account' as LedgerType, label: `C. Customer Accounts (${customerEntries.length})` },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  activeTab === tab.id
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <span className="text-xs text-slate-500">
            Append-only ledger · No hard deletes · Idempotency keys enforced
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                <th className="px-4 py-2.5">Date</th>
                <th className="px-4 py-2.5">Category</th>
                <th className="px-4 py-2.5">Description</th>
                <th className="px-4 py-2.5">Ref</th>
                <th className="px-4 py-2.5">Actor</th>
                <th className="px-4 py-2.5 text-right">Debit (DR)</th>
                <th className="px-4 py-2.5 text-right">Credit (CR)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleEntries.map((e) => (
                <tr key={e.id} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5 font-mono text-slate-600 whitespace-nowrap">{e.date}</td>
                  <td className="px-4 py-2.5 font-medium text-slate-900 whitespace-nowrap">{e.category}</td>
                  <td className="px-4 py-2.5 text-slate-600">{e.description}</td>
                  <td className="px-4 py-2.5 font-mono text-slate-600 whitespace-nowrap">{e.relatedRef}</td>
                  <td className="px-4 py-2.5 text-slate-500 whitespace-nowrap">{e.actor}</td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-red-700 whitespace-nowrap">
                    {e.txnType === 'DEBIT' ? formatINR(e.amount) : '—'}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                    {e.txnType === 'CREDIT' ? formatINR(e.amount) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {reportModalOpen && (
        <PdfFinancialReportModal
          state={state}
          tenant={tenant}
          onClose={() => setReportModalOpen(false)}
          onExported={(filename, periodLabel, sectionsSummary) => {
            setState((prev) => ({
              ...prev,
              auditLogs: appendAudit(
                prev,
                'Finance / Reports',
                'FINANCIAL_REPORT_PDF_EXPORTED',
                filename,
                `Exported ${periodLabel} PDF report (${sectionsSummary}).`
              ),
            }));
          }}
          notify={notify}
        />
      )}
    </div>
  );
};

export const ReceiptsView: React.FC<FinanceProps> = ({
  state,
  setState,
  tenant,
  appendAudit,
  appendLedger,
  notify,
}) => {
  const canWrite = canPerform(state.activeRole, 'finance:write');
  const isSuspended = tenant.status === 'Suspended';
  const tid = state.activeTenantId;
  const receipts = state.receipts.filter((r) => r.tenantId === tid);
  const invoices = state.invoices.filter((i) => i.tenantId === tid && !i.isDummy);
  const customers = state.customers.filter((c) => c.tenantId === tid);

  const [customerId, setCustomerId] = useState(customers[0]?.id ?? '');
  const [invoiceId, setInvoiceId] = useState(invoices[0]?.id ?? '__ON_ACCOUNT__');
  const [amount, setAmount] = useState('25000');
  const [mode, setMode] = useState<Receipt['mode']>('UPI');
  const [utrRef, setUtrRef] = useState('');
  const [notes, setNotes] = useState('');

  useEffect(() => {
    if (invoiceId !== '__ON_ACCOUNT__' && !invoices.some((i) => i.id === invoiceId)) {
      const firstInv = invoices[0];
      setInvoiceId(firstInv?.id ?? '__ON_ACCOUNT__');
      setCustomerId(firstInv?.customerId ?? customers[0]?.id ?? '');
    }
    if (!customers.some((c) => c.id === customerId) && customers[0]) {
      setCustomerId(customers[0].id);
    }
  }, [tid, invoices, customers, invoiceId, customerId]);

  const selectedInvBalance = useMemo(() => {
    if (invoiceId === '__ON_ACCOUNT__') return 0;
    const inv = invoices.find((i) => i.id === invoiceId);
    if (!inv) return 0;
    const inter = isInterStateGST(tenant.stateCode, inv.customerStateCode);
    const t = calcInvoiceTotals(inv.lines, inv.invoiceRoundOff, inter);
    return round2(t.grandTotal - getInvoicePaidAmount(inv.id, receipts));
  }, [invoices, invoiceId, receipts, tenant.stateCode]);

  const handleRecordReceipt = (e: React.FormEvent) => {
    e.preventDefault();
    if (isSuspended) {
      notify(`Tenant ${tenant.name} is suspended. Reactivate in Settings before posting receipts.`, 'error');
      return;
    }
    if (!canWrite) {
      notify(`Role "${state.activeRole}" cannot post receipts.`, 'error');
      return;
    }
    const amt = Number(amount);
    const inv = invoiceId === '__ON_ACCOUNT__' ? undefined : invoices.find((i) => i.id === invoiceId);
    const cust = customers.find((c) => c.id === (inv?.customerId ?? customerId));
    if (!cust || !Number.isFinite(amt) || amt <= 0) {
      notify('Select a valid invoice/customer and enter an amount greater than ₹0.', 'error');
      return;
    }
    const isOverpayment = Boolean(inv) && amt > selectedInvBalance + 0.01;

    const rcptNo = nextSequenceCode(
      state.receipts.map((r) => r.receiptNo),
      'RCPT-2026-',
      503,
      4
    );
    const utr = utrRef.trim() || `UTR${Date.now().toString().slice(-8)}`;
    const newRcpt: Receipt = {
      id: uid('rcpt'),
      tenantId: tid,
      receiptNo: rcptNo,
      customerId: cust.id,
      customerName: cust.name,
      date: todayISO(),
      amount: round2(amt),
      mode,
      utrRef: utr,
      notes: notes.trim() || (inv ? 'Partial/Full customer payment' : 'Customer advance (On-Account)'),
      allocations: inv
        ? [{ invoiceId: inv.id, invoiceNo: inv.invoiceNo, allocatedAmount: round2(amt) }]
        : [],
    };

    setState((prev) => ({
      ...prev,
      receipts: [newRcpt, ...prev.receipts],
      ledgerEntries: appendLedger(
        prev,
        'customer_account',
        'CREDIT',
        inv ? 'Customer Receipt' : 'Customer Advance (On-Account)',
        `${rcptNo} (${mode}) · UTR ${utr} ${inv ? `matched to ${inv.invoiceNo}` : `held on-account for ${cust.name}`}`,
        inv?.invoiceNo || rcptNo,
        round2(amt),
        `rcpt-match-${rcptNo}`
      ),
      auditLogs: appendAudit(
        prev,
        'Finance / Receipts',
        'RECEIPT_MATCHED',
        rcptNo,
        `Posted ${formatINR(amt)} to ${inv?.invoiceNo || 'Customer Advance (On-Account)'} (${cust.name}).`
      ),
    }));

    setUtrRef('');
    setNotes('');
    if (!inv) {
      notify(`Posted On-Account advance ${rcptNo} (${formatINR(amt)}) for ${cust.name}.`, 'success');
    } else if (isOverpayment) {
      notify(
        `Receipt ${rcptNo} (${formatINR(amt)}) posted — customer now carries an advance credit balance on ${inv.invoiceNo}.`,
        'warning'
      );
    } else {
      notify(`Receipt ${rcptNo} (${formatINR(amt)}) matched and posted to Customer Accounts.`, 'success');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-medium text-slate-500">
          Stage 4: Partial / Full Receipts, Customer Advances &amp; Invoice Allocation · Agency Customer Accounts (Ledger C)
        </p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">
          Receipts &amp; Invoice Matching
        </h1>
      </div>

      {/* Receipt Entry Form */}
      <form
        onSubmit={handleRecordReceipt}
        noValidate
        className="rounded-lg border border-slate-200 bg-white p-5 space-y-3"
      >
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
          <ReceiptIcon className="h-4 w-4 text-teal-700" />
          Record Customer Receipt &amp; Match to Invoice
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5 text-xs">
          <div className="lg:col-span-2">
            <label htmlFor="rcpt-invoice" className="block font-medium text-slate-600">
              Allocate to Invoice / Advance
            </label>
            <select
              id="rcpt-invoice"
              value={invoiceId}
              onChange={(e) => {
                setInvoiceId(e.target.value);
                const found = invoices.find((i) => i.id === e.target.value);
                if (found) setCustomerId(found.customerId);
              }}
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2"
            >
              {invoices.map((inv) => {
                const inter = isInterStateGST(tenant.stateCode, inv.customerStateCode);
                const t = calcInvoiceTotals(inv.lines, inv.invoiceRoundOff, inter);
                const bal = round2(t.grandTotal - getInvoicePaidAmount(inv.id, receipts));
                return (
                  <option key={inv.id} value={inv.id}>
                    {inv.invoiceNo} — {inv.customerName} (Due: {formatINR(bal)})
                  </option>
                );
              })}
              <option value="__ON_ACCOUNT__">On-Account / Unallocated Customer Advance</option>
            </select>
          </div>
          {invoiceId === '__ON_ACCOUNT__' && (
            <div className="lg:col-span-2">
              <label htmlFor="rcpt-customer" className="block font-medium text-slate-600">
                Customer Account (for Advance)
              </label>
              <select
                id="rcpt-customer"
                value={customerId}
                onChange={(e) => setCustomerId(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2"
              >
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code} — {c.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div>
            <div className="flex items-center justify-between">
              <label htmlFor="rcpt-amount" className="block font-medium text-slate-600">
                Amount (₹)
              </label>
              {selectedInvBalance > 0.01 && (
                <button
                  type="button"
                  onClick={() => setAmount(String(selectedInvBalance))}
                  className="text-[11px] font-medium text-teal-700 hover:underline cursor-pointer"
                >
                  Fill Bal
                </button>
              )}
            </div>
            <input
              id="rcpt-amount"
              type="number"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 font-mono"
            />
          </div>
          <div>
            <label htmlFor="rcpt-mode" className="block font-medium text-slate-600">
              Payment Mode
            </label>
            <select
              id="rcpt-mode"
              value={mode}
              onChange={(e) => setMode(e.target.value as Receipt['mode'])}
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2"
            >
              {['UPI', 'NEFT/RTGS', 'IMPS', 'Card', 'Cash', 'Cheque'].map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="rcpt-utr" className="block font-medium text-slate-600">
              UTR / Reference No.
            </label>
            <input
              id="rcpt-utr"
              value={utrRef}
              onChange={(e) => setUtrRef(e.target.value)}
              placeholder="e.g. UPI41928371"
              className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 font-mono"
            />
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <input
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Receipt remarks / bank narration..."
            className="flex-1 min-w-[200px] rounded-md border border-slate-300 px-3 py-1.5 text-xs"
          />
          <button
            type="submit"
            disabled={!canWrite || isSuspended}
            className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-40 cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            Post &amp; Allocate Receipt
          </button>
        </div>
      </form>

      {/* Receipts Register */}
      <div className="rounded-lg border border-slate-200 bg-white overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
              <th className="px-4 py-3">Receipt No.</th>
              <th className="px-4 py-3">Date</th>
              <th className="px-4 py-3">Customer</th>
              <th className="px-4 py-3">Mode &amp; UTR</th>
              <th className="px-4 py-3">Matched Invoice(s)</th>
              <th className="px-4 py-3 text-right">Amount</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {receipts.map((r) => (
              <tr key={r.id} className="hover:bg-slate-50">
                <td className="px-4 py-3 font-mono font-semibold text-teal-800">{r.receiptNo}</td>
                <td className="px-4 py-3 font-mono text-slate-600">{r.date}</td>
                <td className="px-4 py-3 font-medium text-slate-900">{r.customerName}</td>
                <td className="px-4 py-3 text-slate-600">
                  {r.mode} · <span className="font-mono">{r.utrRef}</span>
                </td>
                <td className="px-4 py-3 font-mono text-slate-700">
                  {r.allocations.map((a) => `${a.invoiceNo} (${formatINR(a.allocatedAmount)})`).join(', ') || 'On-Account'}
                </td>
                <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums text-emerald-700">
                  {formatINR(r.amount)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export const ReportsView: React.FC<Omit<FinanceProps, 'appendLedger'>> = ({
  state,
  setState,
  tenant,
  appendAudit,
  notify,
}) => {
  const [reportTab, setReportTab] = useState<
    'balance_sheet' | 'outstanding' | 'profit' | 'daybook' | 'ledger' | 'reminders' | 'audit'
  >('balance_sheet');
  const [reportModalOpen, setReportModalOpen] = useState(false);

  const tid = state.activeTenantId;
  const availableMonths = useMemo(() => getAvailableReportMonths(state, tid), [state, tid]);
  const [selectedPeriod, setSelectedPeriod] = useState<string>(availableMonths[0] || '2026-12');

  useEffect(() => {
    if (selectedPeriod !== 'ALL' && !availableMonths.includes(selectedPeriod)) {
      setSelectedPeriod(availableMonths[0] || '2026-12');
    }
  }, [availableMonths, selectedPeriod]);

  const financialReport = useMemo(
    () => buildMonthlyFinancialReport(state, tenant, selectedPeriod),
    [state, tenant, selectedPeriod]
  );

  const handleQuickDownloadReportPdf = () => {
    try {
      const filename = downloadFinancialReportPdf(financialReport, DEFAULT_REPORT_PDF_OPTIONS);
      setState((prev) => ({
        ...prev,
        auditLogs: appendAudit(
          prev,
          'Finance / Reports',
          'FINANCIAL_REPORT_PDF_EXPORTED',
          filename,
          `Downloaded complete 3-Ledgers & Monthly Balance Sheet PDF for ${financialReport.periodLabel}.`
        ),
      }));
      notify(
        `Downloaded 3-Ledgers & Balance Sheet PDF (${filename}) — ${financialReport.periodLabel}.`,
        'success'
      );
    } catch {
      notify('Could not download Financial Report PDF in this browser context.', 'error');
    }
  };
  const invoices = state.invoices.filter((i) => i.tenantId === tid && !i.isDummy);
  const receipts = state.receipts.filter((r) => r.tenantId === tid);
  const bookings = state.bookings.filter((b) => b.tenantId === tid);
  const visaCases = state.visaCases.filter((v) => v.tenantId === tid);
  const customers = state.customers.filter((c) => c.tenantId === tid);
  const suppliers = state.suppliers.filter((s) => s.tenantId === tid);
  const auditLogs = state.auditLogs.filter((a) => a.tenantId === tid);
  const ledgerEntries = state.ledgerEntries.filter((l) => l.tenantId === tid);

  const invoiceSummaryRows = useMemo(() => {
    return invoices.map((inv) => {
      const inter = isInterStateGST(tenant.stateCode, inv.customerStateCode);
      const t = calcInvoiceTotals(inv.lines, inv.invoiceRoundOff, inter);
      const paid = getInvoicePaidAmount(inv.id, receipts);
      const due = round2(t.grandTotal - paid);
      return { inv, totals: t, paid, due };
    });
  }, [invoices, receipts, tenant.stateCode]);

  const customerLedgerRows = useMemo(() => {
    const map = new Map<
      string,
      { id: string; name: string; invoiceCount: number; billed: number; received: number; closing: number }
    >();
    customers.forEach((c) => {
      map.set(c.id, {
        id: c.id,
        name: c.name,
        invoiceCount: 0,
        billed: 0,
        received: 0,
        closing: 0,
      });
    });
    invoiceSummaryRows.forEach(({ inv, totals }) => {
      const key = inv.customerId || inv.customerName;
      const existing = map.get(key) ?? {
        id: key,
        name: inv.customerName,
        invoiceCount: 0,
        billed: 0,
        received: 0,
        closing: 0,
      };
      existing.invoiceCount += 1;
      existing.billed = round2(existing.billed + totals.grandTotal);
      map.set(key, existing);
    });
    receipts.forEach((r) => {
      const key = r.customerId || r.customerName;
      const existing = map.get(key) ?? {
        id: key,
        name: r.customerName,
        invoiceCount: 0,
        billed: 0,
        received: 0,
        closing: 0,
      };
      existing.received = round2(existing.received + r.amount);
      map.set(key, existing);
    });
    return Array.from(map.values())
      .map((row) => ({ ...row, closing: round2(row.billed - row.received) }))
      .filter((row) => row.invoiceCount > 0 || row.received > 0);
  }, [customers, invoiceSummaryRows, receipts]);

  const liveSupplierCostMap = useMemo(() => {
    const map = new Map<string, number>();
    invoices.forEach((inv) => {
      const inter = isInterStateGST(tenant.stateCode, inv.customerStateCode);
      inv.lines.forEach((ln) => {
        const cost = calcLineItem(ln, inter).suppTot;
        map.set(ln.supplierId, round2((map.get(ln.supplierId) ?? 0) + cost));
      });
    });
    return map;
  }, [invoices, tenant.stateCode]);

  const reportTotals = useMemo(() => {
    return invoiceSummaryRows.reduce(
      (acc, r) => ({
        billed: round2(acc.billed + r.totals.grandTotal),
        paid: round2(acc.paid + r.paid),
        due: round2(acc.due + r.due),
        gst: round2(acc.gst + r.totals.gstTotal),
        supp: round2(acc.supp + r.totals.suppTotal),
        agent: round2(acc.agent + r.totals.agentTotal),
        income: round2(acc.income + r.totals.incomeTotal),
      }),
      { billed: 0, paid: 0, due: 0, gst: 0, supp: 0, agent: 0, income: 0 }
    );
  }, [invoiceSummaryRows]);

  const refDate = new Date('2026-12-09T00:00:00');
  const diffDays = (iso?: string) => {
    if (!iso) return 999;
    return Math.round(
      (new Date(`${iso}T00:00:00`).getTime() - refDate.getTime()) / (1000 * 60 * 60 * 24)
    );
  };

  const travelling5d = bookings.filter((b) => diffDays(b.travelDate) >= 0 && diffDays(b.travelDate) <= 5);
  const expiringVisas10d = visaCases.filter(
    (v) => diffDays(v.visaExpiryDate) >= 0 && diffDays(v.visaExpiryDate) <= 10
  );
  const dueInvoiceRows = invoiceSummaryRows.filter((r) => r.due > 1);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Stage 4: Monthly Balance Sheet, 3-Ledger Schedules, Margin Analysis, Reminders &amp; Audit Log
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">
            Financial Reports &amp; Reminders
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Statement Period"
            value={selectedPeriod}
            onChange={(e) => setSelectedPeriod(e.target.value)}
            className="rounded-md border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-800 focus:border-teal-600 focus:outline-none"
          >
            {availableMonths.map((ym) => (
              <option key={ym} value={ym}>
                {formatReportPeriodLabel(ym)}
              </option>
            ))}
            <option value="ALL">All Periods (Cumulative)</option>
          </select>
          <button
            type="button"
            onClick={() => setReportModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-md border border-teal-700 bg-white px-3 py-2 text-xs font-medium text-teal-800 hover:bg-teal-50 cursor-pointer"
          >
            <FileText className="h-3.5 w-3.5" />
            Preview PDF Pack
          </button>
          <button
            type="button"
            onClick={handleQuickDownloadReportPdf}
            className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-teal-800 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            Export 3 Ledgers &amp; Balance Sheet PDF
          </button>
        </div>
      </div>

      {/* Report Tabs */}
      <div className="flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1 w-fit">
        {[
          { id: 'balance_sheet', label: 'Monthly Balance Sheet' },
          { id: 'outstanding', label: 'Outstanding' },
          { id: 'profit', label: 'Booking Profit / Margin' },
          { id: 'daybook', label: 'Day Book' },
          { id: 'ledger', label: 'Customer / Supplier Ledger' },
          { id: 'reminders', label: 'Reminders (5d / 10d)' },
          { id: 'audit', label: `Audit Trail (${auditLogs.length})` },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setReportTab(t.id as typeof reportTab)}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
              reportTab === t.id
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {reportTab === 'balance_sheet' && (
        <div className="space-y-5">
          {/* 3 Isolated Ledgers Period Snapshot */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Ledger A · Platform Usage Wallet
              </p>
              <p className="mt-1.5 font-mono text-xl font-bold tabular-nums text-teal-800">
                {formatINR(financialReport.usageLedger.closingBalance)}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Opening <span className="font-mono">{formatINR(financialReport.usageLedger.openingBalance)}</span> · CR{' '}
                <span className="font-mono text-emerald-700">{formatINR(financialReport.usageLedger.periodCredits)}</span> · DR{' '}
                <span className="font-mono text-red-700">{formatINR(financialReport.usageLedger.periodDebits)}</span>
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Ledger B · Flight Booking Ledger
              </p>
              <p className="mt-1.5 font-mono text-xl font-bold tabular-nums text-emerald-700">
                {formatINR(financialReport.flightLedger.closingBalance)}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Sales <span className="font-mono text-emerald-700">{formatINR(financialReport.flightLedger.periodCredits)}</span> · Payable{' '}
                <span className="font-mono text-red-700">{formatINR(financialReport.flightLedger.periodDebits)}</span>
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="flex items-center justify-between">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Ledger C · Customer Receivable
                </p>
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {financialReport.doubleEntry.isBalanced ? 'DR = CR' : 'Check'}
                </span>
              </div>
              <p className="mt-1.5 font-mono text-xl font-bold tabular-nums text-amber-700">
                {formatINR(financialReport.doubleEntry.totalReceivableCR)}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Billed <span className="font-mono">{formatINR(financialReport.doubleEntry.totalBilledDR)}</span> · Collected{' '}
                <span className="font-mono text-emerald-700">{formatINR(financialReport.doubleEntry.totalReceiptsCR)}</span>
              </p>
            </div>
          </div>

          {/* Balanced Statement of Financial Position */}
          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-5 py-3.5">
              <div className="flex items-center gap-2">
                <Scale className="h-4 w-4 text-teal-700 shrink-0" />
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    Monthly Balance Sheet — {financialReport.periodLabel}
                  </h2>
                  <p className="text-[11px] text-slate-500">{financialReport.balanceSheet.asOfLabel}</p>
                </div>
              </div>
              <span
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-mono text-xs font-semibold ${
                  financialReport.balanceSheet.isBalanced
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : 'border-red-200 bg-red-50 text-red-800'
                }`}
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                {financialReport.balanceSheet.isBalanced
                  ? `Balanced: Assets = Liabilities + Equity (Var ${formatINR(financialReport.balanceSheet.variance)})`
                  : `Variance: ${formatINR(financialReport.balanceSheet.variance)}`}
              </span>
            </div>

            <div className="grid grid-cols-1 divide-y divide-slate-200 lg:grid-cols-2 lg:divide-x lg:divide-y-0">
              {/* Left: Assets */}
              <div className="flex flex-col justify-between p-5 space-y-4">
                <div className="space-y-3">
                  <p className="text-xs font-bold uppercase tracking-wide text-teal-800">
                    Assets (Current &amp; Operating)
                  </p>
                  <div className="divide-y divide-slate-100 text-xs">
                    {financialReport.balanceSheet.assets.map((row) => (
                      <div key={row.label} className="flex items-start justify-between gap-3 py-2.5">
                        <div>
                          <p className="font-semibold text-slate-900">{row.label}</p>
                          <p className="text-[11px] text-slate-500">{row.detail}</p>
                        </div>
                        <span className="font-mono font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                          {formatINR(row.amount)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="flex items-center justify-between border-t-2 border-slate-200 pt-3 text-sm font-bold text-slate-900">
                  <span>TOTAL ASSETS</span>
                  <span className="font-mono tabular-nums text-teal-800">
                    {formatINR(financialReport.balanceSheet.totalAssets)}
                  </span>
                </div>
              </div>

              {/* Right: Liabilities & Equity */}
              <div className="flex flex-col justify-between p-5 space-y-4">
                <div className="space-y-4">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-wide text-amber-800">
                      Liabilities (Suppliers, GST &amp; Customer Advances)
                    </p>
                    <div className="mt-2 divide-y divide-slate-100 text-xs">
                      {financialReport.balanceSheet.liabilities.map((row) => (
                        <div key={row.label} className="flex items-start justify-between gap-3 py-2">
                          <div>
                            <p className="font-semibold text-slate-900">{row.label}</p>
                            <p className="text-[11px] text-slate-500">{row.detail}</p>
                          </div>
                          <span className="font-mono font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                            {formatINR(row.amount)}
                          </span>
                        </div>
                      ))}
                      <div className="flex items-center justify-between pt-2 font-semibold text-slate-800">
                        <span>Subtotal — Liabilities</span>
                        <span className="font-mono tabular-nums">
                          {formatINR(financialReport.balanceSheet.totalLiabilities)}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div>
                    <p className="text-xs font-bold uppercase tracking-wide text-slate-700">
                      Equity &amp; Retained Earnings
                    </p>
                    <div className="mt-2 divide-y divide-slate-100 text-xs">
                      {financialReport.balanceSheet.equity.map((row) => (
                        <div key={row.label} className="flex items-start justify-between gap-3 py-2">
                          <div>
                            <p className="font-semibold text-slate-900">{row.label}</p>
                            <p className="text-[11px] text-slate-500">{row.detail}</p>
                          </div>
                          <span
                            className={`font-mono font-semibold tabular-nums whitespace-nowrap ${
                              row.amount < 0 ? 'text-red-700' : 'text-slate-900'
                            }`}
                          >
                            {formatINR(row.amount)}
                          </span>
                        </div>
                      ))}
                      <div className="flex items-center justify-between pt-2 font-semibold text-slate-800">
                        <span>Subtotal — Equity</span>
                        <span className="font-mono tabular-nums">
                          {formatINR(financialReport.balanceSheet.totalEquity)}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between border-t-2 border-slate-200 pt-3 text-sm font-bold text-slate-900">
                  <span>TOTAL LIABILITIES &amp; EQUITY</span>
                  <span className="font-mono tabular-nums text-teal-800">
                    {formatINR(financialReport.balanceSheet.totalLiabilitiesAndEquity)}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Monthly Operating Margin & GST Split */}
          <div className="rounded-lg border border-slate-200 bg-white overflow-x-auto">
            <div className="border-b border-slate-200 px-5 py-3 text-xs font-semibold text-slate-900">
              Operating Margin &amp; Statutory GST Output Summary ({financialReport.periodLabel})
            </div>
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                  <th className="px-5 py-2.5">Operating Line Item</th>
                  <th className="px-5 py-2.5 text-right">{financialReport.periodLabel}</th>
                  <th className="px-5 py-2.5 text-right">Cumulative YTD</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                <tr>
                  <td className="px-5 py-2.5 font-medium text-slate-900">Gross Billed Revenue (Active Invoices)</td>
                  <td className="px-5 py-2.5 text-right font-mono tabular-nums">
                    {formatINR(financialReport.periodOperating.grossBilled)}
                  </td>
                  <td className="px-5 py-2.5 text-right font-mono tabular-nums">
                    {formatINR(financialReport.cumulativeOperating.grossBilled)}
                  </td>
                </tr>
                <tr>
                  <td className="px-5 py-2.5 text-slate-600">Less: Supplier &amp; Consolidator Cost</td>
                  <td className="px-5 py-2.5 text-right font-mono tabular-nums text-slate-700">
                    {formatINR(-financialReport.periodOperating.supplierCost)}
                  </td>
                  <td className="px-5 py-2.5 text-right font-mono tabular-nums text-slate-700">
                    {formatINR(-financialReport.cumulativeOperating.supplierCost)}
                  </td>
                </tr>
                <tr>
                  <td className="px-5 py-2.5 text-slate-600">Less: Sub-Agent Commission</td>
                  <td className="px-5 py-2.5 text-right font-mono tabular-nums text-slate-700">
                    {formatINR(-financialReport.periodOperating.agentCommission)}
                  </td>
                  <td className="px-5 py-2.5 text-right font-mono tabular-nums text-slate-700">
                    {formatINR(-financialReport.cumulativeOperating.agentCommission)}
                  </td>
                </tr>
                <tr>
                  <td className="px-5 py-2.5 text-slate-600">
                    Less: Statutory GST Output (CGST {formatINR(financialReport.periodOperating.cgstOutput)} · SGST{' '}
                    {formatINR(financialReport.periodOperating.sgstOutput)} · IGST{' '}
                    {formatINR(financialReport.periodOperating.igstOutput)})
                  </td>
                  <td className="px-5 py-2.5 text-right font-mono tabular-nums text-slate-700">
                    {formatINR(-financialReport.periodOperating.totalGstOutput)}
                  </td>
                  <td className="px-5 py-2.5 text-right font-mono tabular-nums text-slate-700">
                    {formatINR(-financialReport.cumulativeOperating.totalGstOutput)}
                  </td>
                </tr>
                <tr>
                  <td className="px-5 py-2.5 text-slate-600">Less: Platform Usage Expenses (Ledger A: WA / OCR / Photo)</td>
                  <td className="px-5 py-2.5 text-right font-mono tabular-nums text-red-700">
                    {formatINR(-financialReport.periodOperating.platformUsageExpense)}
                  </td>
                  <td className="px-5 py-2.5 text-right font-mono tabular-nums text-red-700">
                    {formatINR(-financialReport.cumulativeOperating.platformUsageExpense)}
                  </td>
                </tr>
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-slate-200 bg-teal-50/70 font-bold text-teal-900">
                  <td className="px-5 py-3">Net Operating Profit (Agency Bottom Line)</td>
                  <td className="px-5 py-3 text-right font-mono tabular-nums">
                    {formatINR(financialReport.periodOperating.netOperatingProfit)}
                  </td>
                  <td className="px-5 py-3 text-right font-mono tabular-nums">
                    {formatINR(financialReport.cumulativeOperating.netOperatingProfit)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {reportTab === 'outstanding' && (
        <div className="rounded-lg border border-slate-200 bg-white overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                <th className="px-4 py-3">Invoice No.</th>
                <th className="px-4 py-3">Customer</th>
                <th className="px-4 py-3">Group Code</th>
                <th className="px-4 py-3">Due Date</th>
                <th className="px-4 py-3 text-right">Billed (DR)</th>
                <th className="px-4 py-3 text-right">Received (CR)</th>
                <th className="px-4 py-3 text-right">Outstanding</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {invoiceSummaryRows.map(({ inv, totals, paid, due }) => (
                <tr key={inv.id}>
                  <td className="px-4 py-3 font-mono font-semibold text-slate-900">{inv.invoiceNo}</td>
                  <td className="px-4 py-3 font-medium text-slate-800">{inv.customerName}</td>
                  <td className="px-4 py-3 font-mono text-slate-600">{inv.groupCode}</td>
                  <td className="px-4 py-3 font-mono text-slate-600">{inv.dueDate}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">{formatINR(totals.grandTotal)}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-emerald-700">{formatINR(paid)}</td>
                  <td className={`px-4 py-3 text-right font-mono font-semibold tabular-nums ${due > 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                    {formatINR(due)}
                  </td>
                </tr>
              ))}
              {invoiceSummaryRows.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    No posted non-dummy invoices found for this tenant.
                  </td>
                </tr>
              )}
            </tbody>
            {invoiceSummaryRows.length > 0 && (
              <tfoot>
                <tr className="border-t-2 border-slate-200 bg-slate-50 font-semibold text-slate-900">
                  <td colSpan={4} className="px-4 py-3">
                    Total ({invoiceSummaryRows.length} Active Invoices)
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">{formatINR(reportTotals.billed)}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-emerald-700">{formatINR(reportTotals.paid)}</td>
                  <td className={`px-4 py-3 text-right font-mono tabular-nums ${reportTotals.due > 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                    {formatINR(reportTotals.due)}
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}

      {reportTab === 'profit' && (
        <div className="rounded-lg border border-slate-200 bg-white overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                <th className="px-4 py-3">Invoice / Group</th>
                <th className="px-4 py-3">Customer</th>
                <th className="px-4 py-3 text-right">Gross Billed</th>
                <th className="px-4 py-3 text-right">GST Liability</th>
                <th className="px-4 py-3 text-right">Supplier Cost</th>
                <th className="px-4 py-3 text-right">Agent Comm.</th>
                <th className="px-4 py-3 text-right">Net Agency Profit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {invoiceSummaryRows.map(({ inv, totals }) => (
                <tr key={inv.id}>
                  <td className="px-4 py-3 font-mono text-slate-900">
                    {inv.invoiceNo} · {inv.groupCode}
                  </td>
                  <td className="px-4 py-3 font-medium text-slate-800">{inv.customerName}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">{formatINR(totals.grandTotal)}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-600">{formatINR(totals.gstTotal)}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700">{formatINR(totals.suppTotal)}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-500">{formatINR(totals.agentTotal)}</td>
                  <td className={`px-4 py-3 text-right font-mono font-bold tabular-nums ${totals.incomeTotal < 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                    {formatINR(totals.incomeTotal)}
                  </td>
                </tr>
              ))}
            </tbody>
            {invoiceSummaryRows.length > 0 && (
              <tfoot>
                <tr className="border-t-2 border-slate-200 bg-slate-50 font-semibold text-slate-900">
                  <td colSpan={2} className="px-4 py-3">
                    Total Margin Summary
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">{formatINR(reportTotals.billed)}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-600">{formatINR(reportTotals.gst)}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700">{formatINR(reportTotals.supp)}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-500">{formatINR(reportTotals.agent)}</td>
                  <td className={`px-4 py-3 text-right font-mono font-bold tabular-nums ${reportTotals.income < 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                    {formatINR(reportTotals.income)}
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}

      {reportTab === 'daybook' && (
        <div className="rounded-lg border border-slate-200 bg-white overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">Ledger</th>
                <th className="px-4 py-3">Voucher / Category</th>
                <th className="px-4 py-3">Particulars</th>
                <th className="px-4 py-3 text-right">DR</th>
                <th className="px-4 py-3 text-right">CR</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {ledgerEntries.map((l) => (
                <tr key={l.id}>
                  <td className="px-4 py-2.5 font-mono text-slate-600">{l.date}</td>
                  <td className="px-4 py-2.5 text-slate-700">
                    {l.ledgerType === 'platform_usage'
                      ? 'A. Usage Wallet'
                      : l.ledgerType === 'flight_booking'
                      ? 'B. Flight Ledger'
                      : 'C. Customer A/C'}
                  </td>
                  <td className="px-4 py-2.5 font-medium text-slate-900">{l.category}</td>
                  <td className="px-4 py-2.5 text-slate-600">{l.description}</td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-red-700">
                    {l.txnType === 'DEBIT' ? formatINR(l.amount) : '—'}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-emerald-700">
                    {l.txnType === 'CREDIT' ? formatINR(l.amount) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {reportTab === 'ledger' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <div className="rounded-lg border border-slate-200 bg-white overflow-x-auto">
            <div className="border-b border-slate-200 px-4 py-3 text-xs font-semibold text-slate-900">
              Consolidated Customer Ledger Summary (Aggregated by Account)
            </div>
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-100 bg-slate-50 text-slate-600">
                  <th className="px-4 py-2">Customer</th>
                  <th className="px-4 py-2 text-right">Billed</th>
                  <th className="px-4 py-2 text-right">Received</th>
                  <th className="px-4 py-2 text-right">Closing Bal</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {customerLedgerRows.map((row) => (
                  <tr key={row.id}>
                    <td className="px-4 py-2.5 font-medium text-slate-900">
                      {row.name}
                      <span className="ml-1.5 text-[10px] text-slate-400">
                        ({row.invoiceCount} inv)
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{formatINR(row.billed)}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-emerald-700">{formatINR(row.received)}</td>
                    <td className={`px-4 py-2.5 text-right font-mono font-semibold tabular-nums ${row.closing > 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                      {formatINR(row.closing)}
                    </td>
                  </tr>
                ))}
                {customerLedgerRows.length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-4 py-6 text-center text-slate-500">
                      No customer ledger activity yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white overflow-x-auto">
            <div className="border-b border-slate-200 px-4 py-3 text-xs font-semibold text-slate-900">
              Supplier Payables Statement (Live Active Invoice Costing)
            </div>
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-100 bg-slate-50 text-slate-600">
                  <th className="px-4 py-2">Supplier</th>
                  <th className="px-4 py-2">Category</th>
                  <th className="px-4 py-2 text-right">Live Payable</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {suppliers.map((s) => {
                  const livePayable = Math.max(s.creditBalance, liveSupplierCostMap.get(s.id) ?? 0);
                  return (
                    <tr key={s.id}>
                      <td className="px-4 py-2.5 font-medium text-slate-900">{s.name}</td>
                      <td className="px-4 py-2.5 text-slate-600">{s.category}</td>
                      <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums">
                        {formatINR(livePayable)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {reportTab === 'reminders' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-2">
            <h3 className="text-xs font-semibold text-teal-800">Travelling in Next 5 Days</h3>
            {travelling5d.map((b) => (
              <div key={b.id} className="border-t border-slate-100 pt-2 text-xs">
                <p className="font-medium text-slate-900">{b.customerName} · {b.destination}</p>
                <p className="text-slate-500 font-mono">{b.bookingRef} · Departs {b.travelDate} ({diffDays(b.travelDate)}d)</p>
              </div>
            ))}
            {travelling5d.length === 0 && (
              <p className="border-t border-slate-100 pt-2 text-xs text-slate-400">
                No departures scheduled in the next 5 days.
              </p>
            )}
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-2">
            <h3 className="text-xs font-semibold text-amber-800">Visa / Service Expiring in 10 Days</h3>
            {expiringVisas10d.map((v) => (
              <div key={v.id} className="border-t border-slate-100 pt-2 text-xs">
                <p className="font-medium text-slate-900">{v.travellerName} · {v.country}</p>
                <p className="text-slate-500 font-mono">{v.caseNo} · Expiry {v.visaExpiryDate} ({diffDays(v.visaExpiryDate)}d)</p>
              </div>
            ))}
            {expiringVisas10d.length === 0 && (
              <p className="border-t border-slate-100 pt-2 text-xs text-slate-400">
                No visa validities expiring within 10 days.
              </p>
            )}
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-2">
            <h3 className="text-xs font-semibold text-red-700">Due Invoices</h3>
            {dueInvoiceRows.map(({ inv, due }) => (
              <div key={inv.id} className="border-t border-slate-100 pt-2 text-xs">
                <p className="font-medium text-slate-900">{inv.invoiceNo} · {inv.customerName}</p>
                <p className="text-slate-500 font-mono">Due {inv.dueDate} · Bal {formatINR(due)}</p>
              </div>
            ))}
            {dueInvoiceRows.length === 0 && (
              <p className="border-t border-slate-100 pt-2 text-xs text-slate-400">
                All active invoices are settled. Zero overdue receivables.
              </p>
            )}
          </div>
        </div>
      )}

      {reportTab === 'audit' && (
        <div className="rounded-lg border border-slate-200 bg-white overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                <th className="px-4 py-3">Timestamp</th>
                <th className="px-4 py-3">Actor &amp; Role</th>
                <th className="px-4 py-3">Module</th>
                <th className="px-4 py-3">Action</th>
                <th className="px-4 py-3">Ref</th>
                <th className="px-4 py-3">Audit Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {auditLogs.map((log) => (
                <tr key={log.id}>
                  <td className="px-4 py-2.5 font-mono text-slate-500 whitespace-nowrap">{log.timestamp}</td>
                  <td className="px-4 py-2.5 text-slate-800 whitespace-nowrap">
                    {log.actor} <span className="text-slate-400">({log.role})</span>
                  </td>
                  <td className="px-4 py-2.5 text-slate-600 whitespace-nowrap">{log.module}</td>
                  <td className="px-4 py-2.5 font-mono font-medium text-slate-900 whitespace-nowrap">{log.action}</td>
                  <td className="px-4 py-2.5 font-mono text-teal-800 whitespace-nowrap">{log.targetRef}</td>
                  <td className="px-4 py-2.5 text-slate-600">{log.details}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {reportModalOpen && (
        <PdfFinancialReportModal
          state={state}
          tenant={tenant}
          initialPeriod={selectedPeriod}
          onClose={() => setReportModalOpen(false)}
          onExported={(filename, periodLabel, sectionsSummary) => {
            setState((prev) => ({
              ...prev,
              auditLogs: appendAudit(
                prev,
                'Finance / Reports',
                'FINANCIAL_REPORT_PDF_EXPORTED',
                filename,
                `Exported ${periodLabel} PDF report (${sectionsSummary}).`
              ),
            }));
          }}
          notify={notify}
        />
      )}
    </div>
  );
};
