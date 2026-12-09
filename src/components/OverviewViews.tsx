import React, { useState } from 'react';
import {
  ArrowRight,
  CalendarClock,
  FileSpreadsheet,
  FileText,
  Layers,
  ShieldCheck,
  Users,
  Wallet,
} from 'lucide-react';
import type { AppState, ServiceType, Tenant } from '../types/domain';
import {
  calcInvoiceTotals,
  formatINR,
  getInvoicePaidAmount,
  isInterStateGST,
  SERVICES_CATALOG,
} from '../lib/accounting';

interface DashboardViewProps {
  state: AppState;
  tenant: Tenant;
  onNavigate: (tab: string) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  state,
  tenant,
  onNavigate,
}) => {
  const tid = state.activeTenantId;
  const leads = state.leads.filter((l) => l.tenantId === tid);
  const quotes = state.quotations.filter((q) => q.tenantId === tid);
  const bookings = state.bookings.filter((b) => b.tenantId === tid);
  const visaCases = state.visaCases.filter((v) => v.tenantId === tid);
  const invoices = state.invoices.filter((i) => i.tenantId === tid && !i.isDummy);
  const receipts = state.receipts.filter((r) => r.tenantId === tid);
  const usageEntries = state.ledgerEntries.filter(
    (e) => e.tenantId === tid && e.ledgerType === 'platform_usage'
  );

  const usageBalance = usageEntries.reduce(
    (acc, e) => acc + (e.txnType === 'CREDIT' ? e.amount : -e.amount),
    0
  );

  let totalInvoiced = 0;
  let totalIncome = 0;
  let totalReceived = 0;
  let outstanding = 0;

  for (const inv of invoices) {
    const inter = isInterStateGST(tenant.stateCode, inv.customerStateCode);
    const t = calcInvoiceTotals(inv.lines, inv.invoiceRoundOff, inter);
    const paid = getInvoicePaidAmount(inv.id, receipts);
    totalInvoiced += t.grandTotal;
    totalIncome += t.incomeTotal;
    totalReceived += paid;
    outstanding += Math.max(0, t.grandTotal - paid);
  }

  // Upcoming reminders relative to reference date 2026-12-09
  const refDate = new Date('2026-12-09T00:00:00');
  const diffDays = (iso?: string) => {
    if (!iso) return 999;
    const d = new Date(`${iso}T00:00:00`);
    return Math.round((d.getTime() - refDate.getTime()) / (1000 * 60 * 60 * 24));
  };

  const travellingSoon = bookings.filter((b) => {
    const d = diffDays(b.travelDate);
    return d >= 0 && d <= 5;
  });
  const expiringVisas = visaCases.filter((v) => {
    const d = diffDays(v.visaExpiryDate);
    return d >= 0 && d <= 10;
  });
  const dueInvoices = invoices.filter((inv) => {
    const inter = isInterStateGST(tenant.stateCode, inv.customerStateCode);
    const t = calcInvoiceTotals(inv.lines, inv.invoiceRoundOff, inter);
    const bal = t.grandTotal - getInvoicePaidAmount(inv.id, receipts);
    return bal > 1 && diffDays(inv.dueDate) <= 5;
  });

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium text-slate-500">
            {tenant.name} · GSTIN {tenant.gstin} · {tenant.planName}
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">
            Operations &amp; Accounting Command
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('invoices')}
            className="inline-flex items-center gap-2 rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FileSpreadsheet className="h-4 w-4" />
            Open 10-Package Invoice
          </button>
          <button
            type="button"
            onClick={() => onNavigate('leads')}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Users className="h-4 w-4" />
            New Lead
          </button>
        </div>
      </div>

      {/* Primary KPI Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Active Leads / Open Quotes</p>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {leads.length} <span className="text-sm font-normal text-slate-400">/ {quotes.length}</span>
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {bookings.length} linked bookings · {visaCases.length} visa cases
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Agency Net Income (Margin)</p>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-emerald-700">
            {formatINR(totalIncome)}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Across {invoices.length} posted invoices ({formatINR(totalInvoiced)} gross)
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Customer Receivable (Ledger C)</p>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-amber-700">
            {formatINR(outstanding)}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Collected: <span className="font-mono tabular-nums">{formatINR(totalReceived)}</span>
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Platform Usage Wallet (Ledger A)</p>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-teal-800">
            {formatINR(usageBalance)}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Isolated for WhatsApp, Doc AI OCR &amp; Photo Studio
          </p>
        </div>
      </div>

      {/* 4-Stage Linked Workflow Architecture Strip */}
      <div className="rounded-lg border border-slate-200 bg-white">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              4-Stage Linked Travel Agency Workflow
            </h2>
            <p className="text-xs text-slate-500">
              Independent status pipelines across CRM, Quotation, Operations, and 3 Separated Ledgers
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('workflow')}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-teal-700 hover:text-teal-900 cursor-pointer"
          >
            9-Service Visual Workflow
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
        <div className="grid grid-cols-1 divide-y divide-slate-200 md:grid-cols-4 md:divide-x md:divide-y-0">
          {[
            {
              stage: '01. Intake & CRM',
              summary: `${leads.length} leads · Duplicate check & family traveller profiles`,
              action: 'Open Leads',
              tab: 'leads',
            },
            {
              stage: '02. Sales & Quotes',
              summary: `${quotes.length} versioned quotes · Cost + Markup + GST before booking`,
              action: 'Open Quotations',
              tab: 'quotations',
            },
            {
              stage: '03. Booking, Visa & AI',
              summary: `${bookings.length} bookings · ${visaCases.length} visa cases · Human-in-the-loop Doc AI`,
              action: 'Open Operations',
              tab: 'bookings',
            },
            {
              stage: '04. Finance & 3 Ledgers',
              summary: `Usage Wallet · Flight Ledger · Customer Accounts (DR=CR)`,
              action: 'Open 3 Wallets',
              tab: 'wallets',
            },
          ].map((item) => (
            <div key={item.stage} className="flex flex-col justify-between p-4">
              <div>
                <p className="text-xs font-semibold text-slate-900">{item.stage}</p>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-600">{item.summary}</p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate(item.tab)}
                className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:text-teal-900 cursor-pointer"
              >
                {item.action}
                <ArrowRight className="h-3 w-3" />
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* Reminders & Recent Activity */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="rounded-lg border border-slate-200 bg-white lg:col-span-2">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
            <h2 className="text-sm font-semibold text-slate-900">
              Actionable Operational &amp; Billing Reminders
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('reports')}
              className="text-xs font-medium text-teal-700 hover:text-teal-900 cursor-pointer"
            >
              All Reports
            </button>
          </div>
          <div className="divide-y divide-slate-100">
            {travellingSoon.map((bk) => (
              <div key={bk.id} className="flex items-center justify-between px-5 py-3 text-sm">
                <div>
                  <p className="font-medium text-slate-900">
                    Departing in {diffDays(bk.travelDate)} days — {bk.customerName}
                  </p>
                  <p className="text-xs text-slate-500">
                    {bk.bookingRef} · {bk.groupCode} · {bk.destination} · {bk.travelDate}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('bookings')}
                  className="text-xs font-medium text-teal-700 hover:underline whitespace-nowrap cursor-pointer"
                >
                  Check Vouchers
                </button>
              </div>
            ))}
            {expiringVisas.map((vc) => (
              <div key={vc.id} className="flex items-center justify-between px-5 py-3 text-sm">
                <div>
                  <p className="font-medium text-slate-900">
                    Visa Validity Window ({diffDays(vc.visaExpiryDate)}d) — {vc.travellerName}
                  </p>
                  <p className="text-xs text-slate-500">
                    {vc.caseNo} · {vc.country} ({vc.visaType}) · Stage: {vc.stage}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('visa')}
                  className="text-xs font-medium text-amber-700 hover:underline whitespace-nowrap cursor-pointer"
                >
                  Review Case
                </button>
              </div>
            ))}
            {dueInvoices.map((inv) => {
              const inter = isInterStateGST(tenant.stateCode, inv.customerStateCode);
              const t = calcInvoiceTotals(inv.lines, inv.invoiceRoundOff, inter);
              const bal = t.grandTotal - getInvoicePaidAmount(inv.id, receipts);
              return (
                <div key={inv.id} className="flex items-center justify-between px-5 py-3 text-sm">
                  <div>
                    <p className="font-medium text-slate-900">
                      Invoice Due ({inv.dueDate}) — {inv.invoiceNo} ({inv.customerName})
                    </p>
                    <p className="text-xs text-slate-500">
                      Outstanding balance:{' '}
                      <span className="font-mono font-medium text-red-700 tabular-nums">
                        {formatINR(bal)}
                      </span>
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate('receipts')}
                    className="text-xs font-medium text-teal-700 hover:underline whitespace-nowrap cursor-pointer"
                  >
                    Record Receipt
                  </button>
                </div>
              );
            })}
            {travellingSoon.length === 0 && expiringVisas.length === 0 && dueInvoices.length === 0 && (
              <div className="px-5 py-8 text-center text-sm text-slate-500">
                All departures, visa deadlines, and invoices are up to date for this tenant.
              </div>
            )}
          </div>
        </div>

        {/* Recent Audit Trail */}
        <div className="rounded-lg border border-slate-200 bg-white">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
            <h2 className="text-sm font-semibold text-slate-900">Recent Audit Trail</h2>
            <span className="text-xs text-slate-500">Immutable</span>
          </div>
          <div className="divide-y divide-slate-100">
            {state.auditLogs
              .filter((a) => a.tenantId === tid)
              .slice(0, 5)
              .map((log) => (
                <div key={log.id} className="px-5 py-3">
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span className="font-medium text-slate-800">{log.action}</span>
                    <span className="font-mono tabular-nums">{log.timestamp}</span>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600">{log.details}</p>
                  <p className="mt-1 text-xs text-slate-400">
                    {log.actor} · {log.role} · {log.targetRef}
                  </p>
                </div>
              ))}
          </div>
        </div>
      </div>
    </div>
  );
};

interface WorkflowVisualViewProps {
  onNavigate: (tab: string) => void;
}

export const WorkflowVisualView: React.FC<WorkflowVisualViewProps> = ({ onNavigate }) => {
  const [selectedService, setSelectedService] = useState<ServiceType>('visa');
  const active = SERVICES_CATALOG.find((s) => s.id === selectedService) ?? SERVICES_CATALOG[0];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Version 1.2 Architecture Blueprint · Unified &amp; Service-Specific Operations
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">
            9-Service Visual Workflow
          </h1>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('invoices')}
          className="inline-flex items-center gap-2 rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <FileText className="h-4 w-4" />
          Test All 9 Services in Invoice
        </button>
      </div>

      {/* 3-Ledger Separation Guardrail Visual */}
      <div className="rounded-lg border border-slate-200 bg-white p-5">
        <h2 className="text-sm font-semibold text-slate-900">
          Mandatory Financial Separation Rule (Never Mix These 3 Ledgers)
        </h2>
        <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
          <div className="rounded-md border border-slate-200 bg-slate-50/70 p-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-teal-800">
              <Wallet className="h-4 w-4" />
              A. Platform Usage Wallet
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
              Prepaid SaaS metering credits strictly for WhatsApp templates, Document AI OCR
              extraction, and Photo Studio compliance runs. Never debited for flight fares.
            </p>
          </div>
          <div className="rounded-md border border-slate-200 bg-slate-50/70 p-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Layers className="h-4 w-4" />
              B. Flight Booking Ledger
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
              Tracks airline net fare, YQ/taxes, markup, service fee, supplier payable, penalty,
              airline-approved vs received refunds, and credit notes.
            </p>
          </div>
          <div className="rounded-md border border-slate-200 bg-slate-50/70 p-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <ShieldCheck className="h-4 w-4" />
              C. Agency Customer Accounts
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
              Customer advances, partial receipts, invoice matching, outstanding receivables, and
              customer refund payouts reconciled under DR = CR double-entry checks.
            </p>
          </div>
        </div>
      </div>

      {/* Service Selector Tabs */}
      <div className="rounded-lg border border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-5 py-4">
          <p className="text-xs font-medium text-slate-500">Select a service to inspect its 5-step operational &amp; GST flow</p>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {SERVICES_CATALOG.map((svc, idx) => (
              <button
                key={svc.id}
                type="button"
                onClick={() => setSelectedService(svc.id)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  selectedService === svc.id
                    ? 'bg-teal-700 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {idx + 1}. {svc.shortLabel}
              </button>
            ))}
          </div>
        </div>

        {/* Selected Service Detailed Flow Diagram */}
        <div className="p-5">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h3 className="text-lg font-semibold text-slate-900">{active.label}</h3>
              <p className="text-sm text-slate-600">{active.description}</p>
            </div>
            <div className="text-xs font-mono text-slate-600 tabular-nums">
              Tax Mode: <strong className="text-slate-900">{active.defaultTaxMode}</strong> · GST{' '}
              <strong className="text-slate-900">{active.defaultGstRate}%</strong> · SAC{' '}
              <strong className="text-slate-900">{active.sacCode}</strong>
            </div>
          </div>

          <div className="mt-5 grid grid-cols-1 gap-3 md:grid-cols-5">
            {active.workflowSteps.map((step, i) => (
              <div
                key={step}
                className="relative flex flex-col justify-between rounded-md border border-slate-200 bg-slate-50/70 p-3.5"
              >
                <div className="flex items-center justify-between text-xs font-mono text-teal-700">
                  <span>Step 0{i + 1}</span>
                  {i < active.workflowSteps.length - 1 && (
                    <ArrowRight className="hidden h-3.5 w-3.5 text-slate-400 md:block" />
                  )}
                </div>
                <p className="mt-2 text-sm font-medium text-slate-900">{step}</p>
              </div>
            ))}
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-slate-100 pt-3 text-xs text-slate-500">
            <span className="font-medium text-slate-700">Tracked Service Fields:</span>
            {active.requiredFields.map((f) => (
              <span key={f} className="font-mono text-slate-600">
                {f}
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* All 9 Services Summary Matrix */}
      <div className="rounded-lg border border-slate-200 bg-white overflow-x-auto">
        <div className="border-b border-slate-200 px-5 py-3.5 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">
            Complete 9-Service Tax &amp; Pipeline Matrix
          </h2>
          <span className="text-xs text-slate-500">All 9 combinable in 1 consolidated invoice</span>
        </div>
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
              <th className="px-4 py-2.5">#</th>
              <th className="px-4 py-2.5">Service</th>
              <th className="px-4 py-2.5">Tax Mode</th>
              <th className="px-4 py-2.5 text-right">GST</th>
              <th className="px-4 py-2.5">SAC</th>
              <th className="px-4 py-2.5">End-to-End Operational Flow</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-xs">
            {SERVICES_CATALOG.map((svc, idx) => (
              <tr key={svc.id} className="hover:bg-slate-50">
                <td className="px-4 py-2.5 font-mono text-slate-500">{idx + 1}</td>
                <td className="px-4 py-2.5 font-medium text-slate-900 whitespace-nowrap">{svc.label}</td>
                <td className="px-4 py-2.5 font-mono text-slate-700">
                  {svc.defaultTaxMode === 'on-sc' ? 'on-sc (Service Charge)' : 'on-wp (Whole Pkg)'}
                </td>
                <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-900">
                  {svc.defaultGstRate}%
                </td>
                <td className="px-4 py-2.5 font-mono text-slate-600">{svc.sacCode}</td>
                <td className="px-4 py-2.5 text-slate-600">
                  {svc.workflowSteps.join(' → ')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Independent Status Pipelines Reference */}
      <div className="rounded-lg border border-slate-200 bg-white p-5">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
          <CalendarClock className="h-4 w-4 text-teal-700" />
          Independent Status Pipelines (Never Mixed)
        </div>
        <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2 text-xs">
          <div className="border-b border-slate-100 pb-2">
            <span className="font-semibold text-slate-800">Lead / Sales:</span>{' '}
            <span className="text-slate-600">New → Contacted → Qualified → Quote Drafted → Quote Sent → Negotiation → Won / Lost</span>
          </div>
          <div className="border-b border-slate-100 pb-2">
            <span className="font-semibold text-slate-800">Quotation:</span>{' '}
            <span className="text-slate-600">Draft → Sent → Revised → Accepted / Rejected / Expired</span>
          </div>
          <div className="border-b border-slate-100 pb-2">
            <span className="font-semibold text-slate-800">Visa Case (10 Stages):</span>{' '}
            <span className="text-slate-600">Enquiry → Docs Pending → Under Review → Ready → Appointment → Submitted → Processing → Decision → Passport Returned → Closed</span>
          </div>
          <div className="border-b border-slate-100 pb-2">
            <span className="font-semibold text-slate-800">Flight Service:</span>{' '}
            <span className="text-slate-600">Draft → Quoted → Customer Accepted → Manual PNR → Ticketed → Changed/Cancelled/Refund → Closed</span>
          </div>
        </div>
      </div>
    </div>
  );
};
