import React, { useCallback, useMemo, useState } from 'react';
import {
  BarChart3,
  Bell,
  Briefcase,
  Building2,
  Compass,
  FileSpreadsheet,
  FileText,
  GitBranch,
  LayoutDashboard,
  Menu,
  Plane,
  Receipt,
  RotateCcw,
  ScanText,
  Settings,
  Shield,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { nowTimestamp, todayISO, uid, useAppStore } from './store/useAppStore';
import type { Booking, Invoice, InvoiceLineItem, Lead, UserRole } from './types/domain';
import { ALL_ROLES, canPerform, getRoleSummary } from './lib/rbac';
import {
  calcInvoiceTotals,
  formatINR,
  getInvoicePaidAmount,
  getServiceDef,
  isInterStateGST,
  round2,
} from './lib/accounting';
import { nextSequenceCode } from './lib/validation';
import {
  NotificationDrawer,
  ToastPopUpStack,
  type AppNotification,
  type NotificationTone,
  type OperationalAlert,
} from './components/NotificationCenter';
import { DashboardView, WorkflowVisualView } from './components/OverviewViews';
import { CustomersView, LeadsView, SuppliersView } from './components/CrmViews';
import { QuotationsView } from './components/QuotationsView';
import {
  BookingsDeliveryView,
  DocumentAiView,
  FlightsView,
  VisaCasesView,
} from './components/OperationsViews';
import { InvoicesView } from './components/InvoicesView';
import { ReceiptsView, ReportsView, WalletsView } from './components/FinanceViews';
import { AdminRetentionView } from './components/AdminRetentionView';

interface NavGroup {
  groupLabel: string;
  items: Array<{
    id: string;
    label: string;
    icon: React.FC<{ className?: string }>;
  }>;
}

const NAV_GROUPS: NavGroup[] = [
  {
    groupLabel: 'Overview',
    items: [
      { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { id: 'workflow', label: '9-Service Workflow', icon: GitBranch },
    ],
  },
  {
    groupLabel: '1. CRM & Masters',
    items: [
      { id: 'leads', label: 'Leads & Pipeline', icon: Users },
      { id: 'customers', label: 'Customers & Pax', icon: Briefcase },
      { id: 'suppliers', label: 'Suppliers & Vendors', icon: Building2 },
    ],
  },
  {
    groupLabel: '2. Sales & Quotes',
    items: [{ id: 'quotations', label: 'Quotations', icon: FileText }],
  },
  {
    groupLabel: '3. Operations (9 Services + AI)',
    items: [
      { id: 'bookings', label: 'Bookings & Delivery', icon: Compass },
      { id: 'visa', label: 'Visa Cases (10-Stage)', icon: Shield },
      { id: 'flights', label: 'Flights & Refunds', icon: Plane },
      { id: 'docai', label: 'Doc AI & Photo Studio', icon: ScanText },
    ],
  },
  {
    groupLabel: '4. Finance (3 Ledgers)',
    items: [
      { id: 'wallets', label: '3 Separate Wallets', icon: Wallet },
      { id: 'invoices', label: 'Invoices (Traventry)', icon: FileSpreadsheet },
      { id: 'receipts', label: 'Receipts & Matching', icon: Receipt },
      { id: 'reports', label: 'Reports & Reminders', icon: BarChart3 },
      { id: 'admin', label: 'Settings & Super Admin', icon: Settings },
    ],
  },
];

const ROLE_PERSONAS: Record<UserRole, string> = {
  'Super Admin': 'Rohith M. (Platform Admin)',
  'Agency Owner': 'Priya Nair',
  'Manager/Team Lead': 'Sandeep Kulkarni',
  'Sales Exec': 'Ananya Verma',
  'Visa/Ops Exec': 'Rakesh Reddy',
  'Accounts Exec': 'Karan Mehta',
  Auditor: 'CA Vikram Rao (Auditor)',
};

export default function App() {
  const { state, setState, appendAudit, appendLedger, resetDemoData } = useAppStore();
  const [activeTab, setActiveTab] = useState<string>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [draftQuoteLead, setDraftQuoteLead] = useState<Lead | null>(null);
  const [focusInvoiceId, setFocusInvoiceId] = useState<string | null>(null);
  const [activeToasts, setActiveToasts] = useState<AppNotification[]>([]);
  const [notificationHistory, setNotificationHistory] = useState<AppNotification[]>([]);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const notify = useCallback(
    (message: string, tone: NotificationTone = 'info', customTitle?: string) => {
      const id = Date.now() + Math.floor(Math.random() * 1000);
      const now = new Date();
      const timestamp = `${String(now.getHours()).padStart(2, '0')}:${String(
        now.getMinutes()
      ).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;
      const defaultTitles: Record<NotificationTone, string> = {
        success: 'Action Completed',
        error: 'Validation / Guardrail Alert',
        warning: 'Attention Required',
        info: 'Workspace Update',
      };
      const entry: AppNotification = {
        id,
        title: customTitle || defaultTitles[tone],
        message,
        tone,
        timestamp,
        read: false,
      };
      setActiveToasts((prev) => [entry, ...prev].slice(0, 4));
      setNotificationHistory((prev) => [entry, ...prev].slice(0, 50));
      window.setTimeout(() => {
        setActiveToasts((curr) => curr.filter((t) => t.id !== id));
      }, 4800);
    },
    []
  );

  const dismissToast = useCallback((id: number) => {
    setActiveToasts((curr) => curr.filter((t) => t.id !== id));
  }, []);

  const activeTenant = useMemo(
    () => state.tenants.find((t) => t.id === state.activeTenantId) ?? state.tenants[0],
    [state.tenants, state.activeTenantId]
  );

  const operationalAlerts = useMemo<OperationalAlert[]>(() => {
    const tid = state.activeTenantId;
    const alerts: OperationalAlert[] = [];
    const refDate = new Date('2026-12-09T00:00:00');
    const diffDays = (iso?: string) => {
      if (!iso) return 999;
      return Math.round(
        (new Date(`${iso}T00:00:00`).getTime() - refDate.getTime()) / (1000 * 60 * 60 * 24)
      );
    };

    if (activeTenant.status === 'Suspended') {
      alerts.push({
        id: 'al-suspended',
        title: 'Tenant Account Suspended',
        detail: `${activeTenant.name} is suspended. Reactivate via Super Admin settings.`,
        tone: 'error',
        targetTab: 'admin',
      });
    }

    const usageBal = state.ledgerEntries
      .filter((e) => e.tenantId === tid && e.ledgerType === 'platform_usage')
      .reduce((acc, e) => acc + (e.txnType === 'CREDIT' ? e.amount : -e.amount), 0);
    if (usageBal < 500) {
      alerts.push({
        id: 'al-low-wallet',
        title: `Low Platform Usage Wallet (${formatINR(usageBal)})`,
        detail: 'Top up Ledger A to avoid WhatsApp, Doc AI OCR, or Photo Studio interruption.',
        tone: 'warning',
        targetTab: 'wallets',
      });
    }

    state.bookings
      .filter((b) => b.tenantId === tid)
      .forEach((b) => {
        const d = diffDays(b.travelDate);
        if (d >= 0 && d <= 5) {
          alerts.push({
            id: `al-dep-${b.id}`,
            title: `Departure in ${d}d — ${b.customerName}`,
            detail: `${b.bookingRef} · ${b.destination} (${b.travelDate})`,
            tone: 'info',
            targetTab: 'bookings',
          });
        }
      });

    state.visaCases
      .filter((v) => v.tenantId === tid)
      .forEach((v) => {
        const d = diffDays(v.visaExpiryDate);
        if (d >= 0 && d <= 10) {
          alerts.push({
            id: `al-visa-${v.id}`,
            title: `Visa Expiring in ${d}d — ${v.travellerName}`,
            detail: `${v.caseNo} · ${v.country} (${v.stage})`,
            tone: 'warning',
            targetTab: 'visa',
          });
        }
      });

    const tenantReceipts = state.receipts.filter((r) => r.tenantId === tid);
    state.invoices
      .filter((i) => i.tenantId === tid && !i.isDummy)
      .forEach((inv) => {
        const inter = isInterStateGST(activeTenant.stateCode, inv.customerStateCode);
        const t = calcInvoiceTotals(inv.lines, inv.invoiceRoundOff, inter);
        const due = round2(t.grandTotal - getInvoicePaidAmount(inv.id, tenantReceipts));
        if (due > 1) {
          alerts.push({
            id: `al-inv-${inv.id}`,
            title: `Invoice Due — ${inv.invoiceNo}`,
            detail: `${inv.customerName} · Balance ${formatINR(due)} (Due ${inv.dueDate})`,
            tone: 'warning',
            targetTab: 'invoices',
            targetInvoiceId: inv.id,
          });
        }
      });

    return alerts;
  }, [state, activeTenant]);

  const unreadCount = useMemo(
    () => notificationHistory.filter((n) => !n.read).length + operationalAlerts.length,
    [notificationHistory, operationalAlerts.length]
  );

  const currentNavMeta = useMemo(() => {
    for (const grp of NAV_GROUPS) {
      const found = grp.items.find((i) => i.id === activeTab);
      if (found) return { group: grp.groupLabel, label: found.label };
    }
    return { group: 'Overview', label: 'Dashboard' };
  }, [activeTab]);

  const handleTenantChange = (tenantId: string) => {
    const t = state.tenants.find((item) => item.id === tenantId);
    setState((prev) => ({ ...prev, activeTenantId: tenantId }));
    if (t) {
      notify(`Switched workspace tenant to ${t.name} (GSTIN ${t.gstin}).`, 'info');
    }
  };

  const handleRoleChange = (role: UserRole) => {
    setState((prev) => ({
      ...prev,
      activeRole: role,
      activeUserName: ROLE_PERSONAS[role],
    }));
    notify(`Active RBAC role switched to ${role} — ${getRoleSummary(role)}`, 'info');
  };

  const handleCreateQuoteFromLead = (lead: Lead) => {
    setDraftQuoteLead(lead);
    setActiveTab('quotations');
    notify(`Loaded lead ${lead.leadCode} (${lead.name}) into Quotation Builder.`, 'info');
  };

  const handleCreateInvoiceFromBooking = (bk: Booking) => {
    const existing = state.invoices.find(
      (i) => i.tenantId === state.activeTenantId && i.groupCode === bk.groupCode
    );
    if (existing) {
      setFocusInvoiceId(existing.id);
      setActiveTab('invoices');
      notify(`Opened linked invoice ${existing.invoiceNo} for Booking ${bk.bookingRef}.`, 'info');
      return;
    }

    if (activeTenant.status === 'Suspended') {
      notify(
        `Tenant ${activeTenant.name} is suspended. Reactivate in Settings before generating invoices.`,
        'error'
      );
      return;
    }
    if (!canPerform(state.activeRole, 'finance:write')) {
      notify(`Role "${state.activeRole}" cannot generate financial invoices.`, 'error');
      return;
    }

    const cust = state.customers.find((c) => c.id === bk.customerId);
    const linkedQuote = state.quotations.find((q) => q.id === bk.quoteId);
    const defaultSup = state.suppliers.find((s) => s.tenantId === state.activeTenantId);
    const invNo = nextSequenceCode(
      state.invoices.map((i) => i.invoiceNo),
      'INV-2026-',
      103,
      4
    );

    const lines: InvoiceLineItem[] = [];
    if (linkedQuote && linkedQuote.lines.length > 0) {
      linkedQuote.lines.forEach((ql) => {
        lines.push({
          id: uid('ln'),
          serviceType: ql.serviceType,
          packageTitle: ql.title,
          passportNo: bk.travellers[0]?.passportNo || 'PENDING',
          paxName: ql.paxName || bk.travellers[0]?.name || bk.customerName,
          supplierId: ql.supplierId,
          supplierName: ql.supplierName,
          agentName: 'Direct',
          baseCost: ql.baseCost,
          supplierSc: ql.supplierSc,
          customerSc: ql.customerSc,
          discount: ql.discount,
          qty: ql.qty,
          taxMode: ql.taxMode,
          gstRate: ql.gstRate,
          chargesOnTotal: 0,
          roundOff: 0,
          agentComm: 0,
          serviceMeta: { BookingRef: bk.bookingRef, Destination: bk.destination },
        });
      });
    } else {
      bk.services.forEach((svcId) => {
        const def = getServiceDef(svcId);
        lines.push({
          id: uid('ln'),
          serviceType: svcId,
          packageTitle: `${bk.destination} — ${def.label}`,
          passportNo: bk.travellers[0]?.passportNo || 'PENDING',
          paxName: bk.travellers[0]?.name || bk.customerName,
          supplierId: defaultSup?.id ?? 'sup-1',
          supplierName: defaultSup?.name ?? 'Default Supplier',
          agentName: 'Direct',
          baseCost: svcId === 'flight' ? 24500 : svcId === 'hotel' ? 32000 : 7500,
          supplierSc: 0,
          customerSc: 2000,
          discount: 0,
          qty: Math.max(1, bk.travellers.length),
          taxMode: def.defaultTaxMode,
          gstRate: def.defaultGstRate,
          chargesOnTotal: 0,
          roundOff: 0,
          agentComm: 0,
          serviceMeta: { BookingRef: bk.bookingRef, Destination: bk.destination },
        });
      });
    }

    const inter = isInterStateGST(activeTenant.stateCode, cust?.stateCode ?? activeTenant.stateCode);
    const invTotals = calcInvoiceTotals(lines, 0, inter);

    const newInv: Invoice = {
      id: uid('inv'),
      tenantId: state.activeTenantId,
      invoiceNo: invNo,
      invoiceType: cust?.gstin ? 'Corporate' : 'Tax Invoice',
      customerId: bk.customerId,
      customerName: bk.customerName,
      customerGstin: cust?.gstin ?? '',
      customerStateCode: cust?.stateCode ?? activeTenant.stateCode,
      childAccount: cust?.childAccounts[0] ?? 'Main Ledger',
      staffRef: state.activeUserName,
      txnDate: todayISO(),
      dueDate: bk.travelDate || '2026-12-20',
      groupCode: bk.groupCode,
      note: `Generated from Booking ${bk.bookingRef} (${bk.destination}).`,
      invoiceRoundOff: 0,
      isDummy: false,
      isLocked: false,
      lines,
      adjustments: [
        {
          id: uid('adj'),
          timestamp: nowTimestamp(),
          actor: state.activeUserName,
          role: state.activeRole,
          summary: `Generated from Booking ${bk.bookingRef} (${lines.length} service lines)`,
          previousNet: 0,
          newNet: invTotals.grandTotal,
        },
      ],
      createdAt: todayISO(),
    };

    setState((prev) => ({
      ...prev,
      invoices: [newInv, ...prev.invoices],
      ledgerEntries: appendLedger(
        prev,
        'customer_account',
        'DEBIT',
        'Invoice Raised',
        `${invNo} raised from Booking ${bk.bookingRef} (${bk.customerName})`,
        invNo,
        invTotals.grandTotal,
        `inv-bk-${bk.id}`
      ),
      auditLogs: appendAudit(
        prev,
        'Finance / Invoices',
        'INVOICE_GENERATED_FROM_BOOKING',
        invNo,
        `Generated ${invNo} (${formatINR(invTotals.grandTotal)}) from Booking ${bk.bookingRef}.`
      ),
    }));

    setFocusInvoiceId(newInv.id);
    setActiveTab('invoices');
    notify(
      `Generated Invoice ${invNo} (${formatINR(invTotals.grandTotal)}) from ${bk.bookingRef} and posted to Customer Accounts.`,
      'success'
    );
  };

  const handleNavigate = (tab: string, invoiceId?: string) => {
    if (invoiceId) {
      setFocusInvoiceId(invoiceId);
    }
    setActiveTab(tab);
    setMobileMenuOpen(false);
  };

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 border-r border-slate-200 bg-white lg:flex lg:flex-col">
        <div className="flex h-14 items-center border-b border-slate-200 px-5">
          <button
            type="button"
            onClick={() => handleNavigate('dashboard')}
            className="font-display text-base font-bold tracking-tight text-slate-900 whitespace-nowrap cursor-pointer"
          >
            Chalo Ghoomne AI
          </button>
        </div>

        <nav aria-label="Primary Workspace Navigation" className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
          {NAV_GROUPS.map((grp) => (
            <div key={grp.groupLabel}>
              <p className="px-2.5 text-[11px] font-semibold text-slate-400">
                {grp.groupLabel}
              </p>
              <div className="mt-1.5 space-y-0.5">
                {grp.items.map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleNavigate(item.id)}
                      className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-xs font-medium whitespace-nowrap cursor-pointer ${
                        active
                          ? 'bg-teal-50 text-teal-900 font-semibold'
                          : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                      }`}
                    >
                      <Icon
                        className={`h-4 w-4 shrink-0 ${
                          active ? 'text-teal-700' : 'text-slate-400'
                        }`}
                      />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="border-t border-slate-200 p-3 text-[11px] text-slate-500">
          <p className="font-medium text-slate-700 truncate">{state.activeUserName}</p>
          <p className="truncate">{state.activeRole} · Ctrl+S Save · Esc Close</p>
        </div>
      </aside>

      {/* Mobile Slide-Over Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-900/50"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-10 flex w-72 max-w-[85vw] flex-col bg-white shadow-xl">
            <div className="flex h-14 items-center justify-between border-b border-slate-200 px-4">
              <span className="font-display text-base font-bold text-slate-900">
                Chalo Ghoomne AI
              </span>
              <button
                type="button"
                aria-label="Close navigation menu"
                onClick={() => setMobileMenuOpen(false)}
                className="rounded p-1.5 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
              {NAV_GROUPS.map((grp) => (
                <div key={grp.groupLabel}>
                  <p className="px-2.5 text-[11px] font-semibold text-slate-400">
                    {grp.groupLabel}
                  </p>
                  <div className="mt-1 space-y-0.5">
                    {grp.items.map((item) => {
                      const Icon = item.icon;
                      const active = activeTab === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleNavigate(item.id)}
                          className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-2.5 text-sm font-medium ${
                            active
                              ? 'bg-teal-50 text-teal-900 font-semibold'
                              : 'text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-teal-700' : 'text-slate-400'}`} />
                          <span>{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Compact Top Bar with Breadcrumb + Tenant & Role Switchers */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-2 border-b border-slate-200 bg-white px-3 sm:px-4 lg:px-6">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              aria-label="Open navigation menu"
              onClick={() => setMobileMenuOpen(true)}
              className="rounded-md p-2 text-slate-600 hover:bg-slate-100 lg:hidden shrink-0 cursor-pointer"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="hidden md:flex items-center gap-2 text-xs text-slate-500 truncate">
              <span>{currentNavMeta.group}</span>
              <span className="text-slate-300">/</span>
              <span className="font-semibold text-slate-900 truncate">{currentNavMeta.label}</span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <select
              aria-label="Tenant Switcher"
              value={state.activeTenantId}
              onChange={(e) => handleTenantChange(e.target.value)}
              className="max-w-[112px] sm:max-w-[290px] truncate rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5 text-xs font-medium text-slate-800 focus:border-teal-600 focus:outline-none"
            >
              {state.tenants.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} — GSTIN {t.gstin}
                </option>
              ))}
            </select>

            <select
              aria-label="Role Switcher"
              value={state.activeRole}
              onChange={(e) => handleRoleChange(e.target.value as UserRole)}
              className="max-w-[96px] sm:max-w-none truncate rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5 text-xs font-medium text-teal-900 focus:border-teal-600 focus:outline-none"
            >
              {ALL_ROLES.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>

            <button
              type="button"
              aria-label="Open notifications"
              title="Notifications & Live Alerts"
              onClick={() => setDrawerOpen(true)}
              className="relative rounded-md border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-50 hover:text-slate-900 shrink-0 cursor-pointer"
            >
              <Bell className="h-3.5 w-3.5" />
              {unreadCount > 0 && (
                <span className="absolute -top-1.5 -right-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-teal-700 px-1 font-mono text-[10px] font-bold text-white">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </button>

            <button
              type="button"
              aria-label="Reset demo data"
              title="Reset pre-seeded demo data"
              onClick={() => {
                resetDemoData();
                setActiveToasts([]);
                notify('Demo data restored to initial pre-seeded state.', 'info', 'Workspace Reset');
              }}
              className="rounded-md border border-slate-200 bg-white p-1.5 text-slate-500 hover:bg-slate-50 hover:text-slate-900 shrink-0 cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          </div>
        </header>

        {/* RBAC Notice when in Read-Only Auditor Role */}
        {state.activeRole === 'Auditor' && (
          <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900 lg:px-6">
            <strong>Auditor Read-Only Mode Active:</strong> Write, edit, lock, and ledger mutation actions are disabled across all modules. Switch role in the top bar to resume editing.
          </div>
        )}

        {/* Suspended Tenant Guardrail Banner */}
        {activeTenant.status === 'Suspended' && (
          <div className="border-b border-red-200 bg-red-50 px-4 py-2 text-xs text-red-900 lg:px-6">
            <strong>Tenant Suspended:</strong> {activeTenant.name} is currently suspended by Platform Super Admin. Reactivate in Settings &amp; Super Admin to resume normal billing.
          </div>
        )}

        {/* Active Viewport */}
        <main className="mx-auto w-full max-w-[1380px] flex-1 p-4 lg:p-6">
          {activeTab === 'dashboard' && (
            <DashboardView state={state} tenant={activeTenant} onNavigate={handleNavigate} />
          )}
          {activeTab === 'workflow' && <WorkflowVisualView onNavigate={handleNavigate} />}
          {activeTab === 'leads' && (
            <LeadsView
              state={state}
              setState={setState}
              appendAudit={appendAudit}
              notify={notify}
              onCreateQuoteFromLead={handleCreateQuoteFromLead}
            />
          )}
          {activeTab === 'customers' && (
            <CustomersView
              state={state}
              setState={setState}
              appendAudit={appendAudit}
              notify={notify}
            />
          )}
          {activeTab === 'suppliers' && (
            <SuppliersView
              state={state}
              setState={setState}
              appendAudit={appendAudit}
              notify={notify}
            />
          )}
          {activeTab === 'quotations' && (
            <QuotationsView
              state={state}
              setState={setState}
              appendAudit={appendAudit}
              notify={notify}
              draftFromLead={draftQuoteLead}
              clearDraftFromLead={() => setDraftQuoteLead(null)}
              onNavigate={handleNavigate}
            />
          )}
          {activeTab === 'bookings' && (
            <BookingsDeliveryView
              state={state}
              setState={setState}
              appendAudit={appendAudit}
              appendLedger={appendLedger}
              notify={notify}
              onNavigate={handleNavigate}
              onCreateInvoiceFromBooking={handleCreateInvoiceFromBooking}
            />
          )}
          {activeTab === 'visa' && (
            <VisaCasesView
              state={state}
              setState={setState}
              appendAudit={appendAudit}
              appendLedger={appendLedger}
              notify={notify}
              onNavigate={handleNavigate}
            />
          )}
          {activeTab === 'flights' && (
            <FlightsView
              state={state}
              setState={setState}
              appendAudit={appendAudit}
              appendLedger={appendLedger}
              notify={notify}
              onNavigate={handleNavigate}
            />
          )}
          {activeTab === 'docai' && (
            <DocumentAiView
              state={state}
              setState={setState}
              appendAudit={appendAudit}
              appendLedger={appendLedger}
              notify={notify}
              onNavigate={handleNavigate}
            />
          )}
          {activeTab === 'wallets' && (
            <WalletsView
              state={state}
              setState={setState}
              tenant={activeTenant}
              appendAudit={appendAudit}
              appendLedger={appendLedger}
              notify={notify}
            />
          )}
          {activeTab === 'invoices' && (
            <InvoicesView
              state={state}
              setState={setState}
              tenant={activeTenant}
              appendAudit={appendAudit}
              appendLedger={appendLedger}
              notify={notify}
              focusInvoiceId={focusInvoiceId}
              clearFocusInvoiceId={() => setFocusInvoiceId(null)}
            />
          )}
          {activeTab === 'receipts' && (
            <ReceiptsView
              state={state}
              setState={setState}
              tenant={activeTenant}
              appendAudit={appendAudit}
              appendLedger={appendLedger}
              notify={notify}
            />
          )}
          {activeTab === 'reports' && (
            <ReportsView
              state={state}
              setState={setState}
              tenant={activeTenant}
              appendAudit={appendAudit}
              notify={notify}
            />
          )}
          {activeTab === 'admin' && (
            <AdminRetentionView
              state={state}
              setState={setState}
              tenant={activeTenant}
              appendAudit={appendAudit}
              notify={notify}
            />
          )}
        </main>
      </div>

      {/* Stacked Rich Notification Pop-Ups */}
      <ToastPopUpStack toasts={activeToasts} onDismiss={dismissToast} />

      {/* Slide-Over Notification Center Drawer */}
      <NotificationDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        notifications={notificationHistory}
        alerts={operationalAlerts}
        onMarkAllRead={() =>
          setNotificationHistory((prev) => prev.map((n) => ({ ...n, read: true })))
        }
        onClearHistory={() => setNotificationHistory([])}
        onNavigate={handleNavigate}
      />
    </div>
  );
}
