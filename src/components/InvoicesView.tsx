import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Calculator,
  Check,
  Download,
  Edit3,
  FilePlus2,
  FileText,
  History,
  Lock,
  MessageSquare,
  Plus,
  RotateCcw,
  Trash2,
  Unlock,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type {
  AppState,
  Invoice,
  InvoiceLineItem,
  Receipt,
  ServiceType,
  TaxMode,
  Tenant,
} from '../types/domain';
import {
  amountInWordsINR,
  calcInvoiceTotals,
  calcLineItem,
  calcScFromNet,
  formatINR,
  getInvoicePaidAmount,
  getServiceDef,
  isInterStateGST,
  round2,
  SERVICES_CATALOG,
} from '../lib/accounting';
import {
  generateShareableInvoiceHTML,
  generateWhatsAppSummary,
} from '../lib/htmlInvoice';
import { downloadInvoicePdf } from '../lib/pdfInvoice';
import { isDateOrderValid, nextSequenceCode } from '../lib/validation';
import { PdfInvoiceViewerModal } from './PdfInvoiceViewerModal';
import { buildTenPackageDemoLines } from '../data/seed';
import { canPerform } from '../lib/rbac';
import { nowTimestamp, todayISO, uid } from '../store/useAppStore';

interface InvoicesViewProps {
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
    ledgerType: 'platform_usage' | 'flight_booking' | 'customer_account',
    txnType: 'CREDIT' | 'DEBIT',
    category: string,
    description: string,
    relatedRef: string,
    amount: number,
    idempotencyKey?: string
  ) => AppState['ledgerEntries'];
  notify: (msg: string, tone?: 'success' | 'error' | 'info' | 'warning') => void;
  focusInvoiceId?: string | null;
  clearFocusInvoiceId?: () => void;
}

const SERVICE_META_TEMPLATES: Record<ServiceType, Record<string, string>> = {
  visa: { Country: 'UAE', VisaType: '30-Day Tourist', Entry: 'Single', Tier: 'Normal', TravelDate: '2026-12-20' },
  flight: { PNR: 'AI8X2K', TicketNo: '098-1234567890', Airline: 'Air India', Sector: 'HYD-DEL-HYD', Cabin: 'Economy' },
  hotel: { Hotel: 'Grand Hyatt', City: 'Dubai', CheckIn: '2026-12-20', CheckOut: '2026-12-24', ConfNo: 'HTL-99201', FreeCancel: '2026-12-16' },
  tour_package: { Destination: 'Bali', Duration: '5D / 4N', Inclusions: 'Transfers + Tours + Hotels', GroupCode: 'GRP-2026-BAL01' },
  dummy_ticket: { HoldPNR: 'QR7M2P', Airline: 'Qatar Airways', Sector: 'HYD-CDG-HYD', Validity: '7d', VisaPurpose: 'Schengen Filing' },
  dummy_hotel: { Hotel: 'Ibis Paris Centre', City: 'Paris', CheckIn: '2027-01-14', CheckOut: '2027-01-20', ResID: 'HOLD-PAR-4412' },
  us_visa_appt: { DS160: 'AA00E9K21P', Class: 'B1/B2', MRVRef: 'MRV-91028411', VAC: 'Hyderabad', Consular: 'Hyderabad' },
  attestation: { DocType: 'Degree Certificate', DestCountry: 'UAE', Chain: 'Notary → SDM → MEA → Embassy', StickerRef: 'MEA-2026-8812', CourierPOD: 'BLUEDART-99102' },
  insurance: { Insurer: 'Tata AIG', Coverage: '$50k', PolicyNo: 'TAG-2026-55210', TripDates: '2026-12-20 to 2026-12-27', AgeBand: '26-40 yrs' },
};

export const InvoicesView: React.FC<InvoicesViewProps> = ({
  state,
  setState,
  tenant,
  appendAudit,
  appendLedger,
  notify,
  focusInvoiceId,
  clearFocusInvoiceId,
}) => {
  const canWrite = canPerform(state.activeRole, 'finance:write');
  const canLock = canPerform(state.activeRole, 'invoice:lock');

  const tenantInvoices = useMemo(
    () => state.invoices.filter((i) => i.tenantId === state.activeTenantId),
    [state.invoices, state.activeTenantId]
  );
  const tenantCustomers = useMemo(
    () => state.customers.filter((c) => c.tenantId === state.activeTenantId),
    [state.customers, state.activeTenantId]
  );
  const tenantSuppliers = useMemo(
    () => state.suppliers.filter((s) => s.tenantId === state.activeTenantId),
    [state.suppliers, state.activeTenantId]
  );
  const tenantReceipts = useMemo(
    () => state.receipts.filter((r) => r.tenantId === state.activeTenantId),
    [state.receipts, state.activeTenantId]
  );

  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string>(
    focusInvoiceId || tenantInvoices[0]?.id || ''
  );

  useEffect(() => {
    if (focusInvoiceId && tenantInvoices.some((i) => i.id === focusInvoiceId)) {
      setSelectedInvoiceId(focusInvoiceId);
      clearFocusInvoiceId?.();
    }
  }, [focusInvoiceId, tenantInvoices, clearFocusInvoiceId]);

  useEffect(() => {
    if (!tenantInvoices.some((i) => i.id === selectedInvoiceId)) {
      setSelectedInvoiceId(tenantInvoices[0]?.id ?? '');
    }
  }, [tenantInvoices, selectedInvoiceId]);

  const invoice = tenantInvoices.find((i) => i.id === selectedInvoiceId) ?? tenantInvoices[0];

  // Service selector for adding 1, subset, or all 9 services into the active invoice
  const [pickedServices, setPickedServices] = useState<ServiceType[]>(['visa']);

  // Quick Receipt bar inside header
  const [quickAmt, setQuickAmt] = useState('');
  const [quickMode, setQuickMode] = useState<Receipt['mode']>('UPI');
  const [quickUtr, setQuickUtr] = useState('');

  // Line Item Edit Modal
  const [editingLine, setEditingLine] = useState<InvoiceLineItem | null>(null);
  const [directNetInput, setDirectNetInput] = useState<string>('');

  // Batch Multi-Pax Modal
  const [showBatchPax, setShowBatchPax] = useState(false);
  const [batchSourceLineId, setBatchSourceLineId] = useState<string>('');
  const [batchPaxRows, setBatchPaxRows] = useState<Array<{ name: string; passportNo: string }>>([
    { name: 'Pax 2 (Ananya Rao)', passportNo: 'Z8812041' },
    { name: 'Pax 3 (Vikram Rao)', passportNo: 'Z8812042' },
  ]);

  // HTML Preview & Audit Drawer
  const [showHtmlPreview, setShowHtmlPreview] = useState(false);
  const [showAuditHistory, setShowAuditHistory] = useState(false);
  const [roundOffDraft, setRoundOffDraft] = useState<string>(
    String(invoice?.invoiceRoundOff ?? 0)
  );

  useEffect(() => {
    setRoundOffDraft(String(invoice?.invoiceRoundOff ?? 0));
  }, [invoice?.id, invoice?.invoiceRoundOff]);

  const isInterState = invoice
    ? isInterStateGST(tenant.stateCode, invoice.customerStateCode)
    : false;

  const totals = useMemo(() => {
    if (!invoice) {
      return calcInvoiceTotals([], 0, false);
    }
    return calcInvoiceTotals(invoice.lines, invoice.invoiceRoundOff, isInterState);
  }, [invoice, isInterState]);

  const paidAmount = invoice ? getInvoicePaidAmount(invoice.id, tenantReceipts) : 0;
  const balanceDue = round2(totals.grandTotal - paidAmount);

  // Keyboard shortcuts: Esc closes modals, Ctrl+S saves audit checkpoint
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setEditingLine(null);
        setShowBatchPax(false);
        setShowHtmlPreview(false);
        setShowAuditHistory(false);
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (!invoice) return;
        if (!canWrite) {
          notify(`Read-only role (${state.activeRole}): viewing saved invoice ${invoice.invoiceNo}.`, 'info');
        } else if (invoice.isLocked) {
          notify(`Invoice ${invoice.invoiceNo} is LOCKED. Unlock first to save new edits.`, 'warning');
        } else {
          notify(`Saved invoice ${invoice.invoiceNo} (all changes persisted to localStorage).`, 'success');
        }
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [invoice, notify, canWrite, state.activeRole]);

  const mutateInvoice = (
    updater: (inv: Invoice) => Invoice,
    auditSummary: string
  ) => {
    if (!invoice) return;
    if (!canWrite) {
      notify(`Role "${state.activeRole}" cannot modify invoices.`, 'error');
      return;
    }
    if (invoice.isLocked) {
      notify(`Invoice ${invoice.invoiceNo} is LOCKED. Unlock first to make audit-logged edits.`, 'error');
      return;
    }

    const prevTotals = calcInvoiceTotals(
      invoice.lines,
      invoice.invoiceRoundOff,
      isInterStateGST(tenant.stateCode, invoice.customerStateCode)
    );

    setState((prev) => {
      const target = prev.invoices.find((i) => i.id === invoice.id);
      if (!target) return prev;
      const updated = updater(target);
      const nextTotals = calcInvoiceTotals(
        updated.lines,
        updated.invoiceRoundOff,
        isInterStateGST(tenant.stateCode, updated.customerStateCode)
      );

      const adjEntry = {
        id: uid('adj'),
        timestamp: nowTimestamp(),
        actor: prev.activeUserName,
        role: prev.activeRole,
        summary: auditSummary,
        previousNet: prevTotals.grandTotal,
        newNet: nextTotals.grandTotal,
      };

      const finalInv: Invoice = {
        ...updated,
        adjustments: [adjEntry, ...updated.adjustments],
      };

      const delta = round2(nextTotals.grandTotal - prevTotals.grandTotal);
      let nextLedger = prev.ledgerEntries;
      if (target.isDummy !== finalInv.isDummy) {
        if (finalInv.isDummy && prevTotals.grandTotal >= 0.01) {
          nextLedger = appendLedger(
            prev,
            'customer_account',
            'CREDIT',
            'Dummy Proforma Reversal',
            `${finalInv.invoiceNo} marked DUMMY Proforma — reversed from receivable ledger`,
            finalInv.invoiceNo,
            prevTotals.grandTotal
          );
        } else if (!finalInv.isDummy && nextTotals.grandTotal >= 0.01) {
          nextLedger = appendLedger(
            prev,
            'customer_account',
            'DEBIT',
            'Invoice Activated from Proforma',
            `${finalInv.invoiceNo} restored to active Tax/Ledger billing`,
            finalInv.invoiceNo,
            nextTotals.grandTotal
          );
        }
      } else if (Math.abs(delta) >= 0.01 && !finalInv.isDummy) {
        nextLedger = appendLedger(
          prev,
          'customer_account',
          delta > 0 ? 'DEBIT' : 'CREDIT',
          'Invoice Adjustment',
          `${finalInv.invoiceNo} — ${auditSummary}`,
          finalInv.invoiceNo,
          Math.abs(delta)
        );
      }

      return {
        ...prev,
        invoices: prev.invoices.map((i) => (i.id === finalInv.id ? finalInv : i)),
        ledgerEntries: nextLedger,
        auditLogs: appendAudit(
          prev,
          'Finance / Invoices',
          'INVOICE_MODIFIED',
          finalInv.invoiceNo,
          `${auditSummary} (${formatINR(prevTotals.grandTotal)} → ${formatINR(nextTotals.grandTotal)}).`
        ),
      };
    });
  };

  const handleCreateNewInvoice = () => {
    if (tenant.status === 'Suspended') {
      notify(`Tenant ${tenant.name} is suspended. Reactivate in Settings before creating invoices.`, 'error');
      return;
    }
    if (!canWrite) {
      notify(`Role "${state.activeRole}" cannot create invoices.`, 'error');
      return;
    }
    const cust = tenantCustomers[0];
    const invNo = nextSequenceCode(
      state.invoices.map((i) => i.invoiceNo),
      'INV-2026-',
      103,
      4
    );
    const seqSuffix = invNo.slice(-3);
    const newInv: Invoice = {
      id: uid('inv'),
      tenantId: state.activeTenantId,
      invoiceNo: invNo,
      invoiceType: 'Tax Invoice',
      customerId: cust?.id ?? '',
      customerName: cust?.name ?? 'Walk-in Customer',
      customerGstin: cust?.gstin ?? '',
      customerStateCode: cust?.stateCode ?? tenant.stateCode,
      childAccount: cust?.childAccounts[0] ?? 'Main Ledger',
      staffRef: state.activeUserName,
      txnDate: todayISO(),
      dueDate: '2026-12-16',
      groupCode: `GRP-2026-NEW${seqSuffix}`,
      note: 'Select any 1 service, subset, or all 9 services below to build this invoice.',
      invoiceRoundOff: 0,
      isDummy: false,
      isLocked: false,
      lines: [],
      adjustments: [
        {
          id: uid('adj'),
          timestamp: nowTimestamp(),
          actor: state.activeUserName,
          role: state.activeRole,
          summary: 'Created blank multi-service invoice',
          previousNet: 0,
          newNet: 0,
        },
      ],
      createdAt: todayISO(),
    };

    setState((prev) => ({
      ...prev,
      invoices: [newInv, ...prev.invoices],
      auditLogs: appendAudit(
        prev,
        'Finance / Invoices',
        'INVOICE_CREATED',
        invNo,
        `Created blank invoice ${invNo} for ${newInv.customerName}.`
      ),
    }));
    setSelectedInvoiceId(newInv.id);
    notify(`Created blank invoice ${invNo}. Add Visa Only or any combination of 9 services.`, 'success');
  };

  const handleLoadTenPackageDemo = () => {
    if (!invoice) return;
    mutateInvoice(
      (inv) => ({
        ...inv,
        lines: buildTenPackageDemoLines(),
        note: '10-Package Demo spanning all 9 travel services across multiple travellers.',
      }),
      'Loaded 10-Package Demo spanning all 9 services'
    );
    notify('Loaded 10-Package Demo (all 9 services) into invoice.', 'success');
  };

  const togglePickedService = (svc: ServiceType) => {
    setPickedServices((prev) =>
      prev.includes(svc) ? prev.filter((s) => s !== svc) : [...prev, svc]
    );
  };

  const handleAddPickedServices = () => {
    if (!invoice || pickedServices.length === 0) {
      notify('Select at least one service to add.', 'error');
      return;
    }
    const cust = tenantCustomers.find((c) => c.id === invoice.customerId);
    const defaultTraveller = cust?.travellers[0] ?? { name: 'Pax 1', passportNo: 'Z4821904' };
    const defaultSup = tenantSuppliers[0];

    const newLines: InvoiceLineItem[] = pickedServices.map((svcId) => {
      const def = getServiceDef(svcId);
      const baseCost =
        svcId === 'flight'
          ? 24500
          : svcId === 'hotel'
          ? 36000
          : svcId === 'tour_package'
          ? 38000
          : svcId === 'us_visa_appt'
          ? 15540
          : svcId === 'dummy_ticket'
          ? 600
          : svcId === 'dummy_hotel'
          ? 400
          : svcId === 'insurance'
          ? 1450
          : svcId === 'attestation'
          ? 4500
          : 7200;
      const customerSc =
        svcId === 'tour_package' || svcId === 'hotel'
          ? 4500
          : svcId === 'us_visa_appt'
          ? 4000
          : svcId === 'dummy_ticket' || svcId === 'dummy_hotel'
          ? 800
          : svcId === 'insurance'
          ? 550
          : 1800;

      return {
        id: uid('ln'),
        serviceType: svcId,
        packageTitle: `${def.label} — ${defaultTraveller.name}`,
        passportNo: defaultTraveller.passportNo,
        paxName: defaultTraveller.name,
        supplierId: defaultSup?.id ?? 'sup-1',
        supplierName: defaultSup?.name ?? 'Default Supplier',
        agentName: 'Direct',
        baseCost,
        supplierSc: svcId === 'flight' || svcId === 'visa' ? 400 : 0,
        customerSc,
        discount: 0,
        qty: 1,
        taxMode: def.defaultTaxMode,
        gstRate: def.defaultGstRate,
        chargesOnTotal: 0,
        roundOff: 0,
        agentComm: 0,
        serviceMeta: { ...SERVICE_META_TEMPLATES[svcId] },
      };
    });

    mutateInvoice(
      (inv) => ({ ...inv, lines: [...inv.lines, ...newLines] }),
      `Added ${newLines.length} service row(s): ${pickedServices.map((s) => getServiceDef(s).shortLabel).join(', ')}`
    );
    notify(`Added ${newLines.length} service package(s) into ${invoice.invoiceNo}.`, 'success');
  };

  const handleCloneLineForPax = (line: InvoiceLineItem) => {
    if (!invoice) return;
    const cust = tenantCustomers.find((c) => c.id === invoice.customerId);
    const existingPaxNames = new Set(invoice.lines.map((l) => l.paxName));
    const nextTraveller = cust?.travellers.find((t) => !existingPaxNames.has(t.name));
    const nextPaxIdx = invoice.lines.length + 1;

    const cloned: InvoiceLineItem = {
      ...line,
      id: uid('ln'),
      paxName: nextTraveller?.name ?? `Pax ${nextPaxIdx} (Added)`,
      passportNo: nextTraveller?.passportNo ?? `Z900${String(nextPaxIdx).padStart(4, '0')}`,
      serviceMeta: { ...line.serviceMeta },
    };

    mutateInvoice(
      (inv) => ({ ...inv, lines: [...inv.lines, cloned] }),
      `Cloned "${line.packageTitle}" for additional traveller ${cloned.paxName}`
    );
    notify(`Cloned row for ${cloned.paxName} (${cloned.passportNo}).`, 'success');
  };

  const handleApplyBatchMultiPax = () => {
    if (!invoice) return;
    if (invoice.isLocked) {
      notify(`Invoice ${invoice.invoiceNo} is LOCKED. Unlock first to add travellers.`, 'error');
      return;
    }
    const sourceLine =
      invoice.lines.find((l) => l.id === batchSourceLineId) ?? invoice.lines[0];
    if (!sourceLine) {
      notify('Add at least one package row before running Batch Multi-Pax.', 'error');
      return;
    }
    const validRows = batchPaxRows.filter((r) => r.name.trim());
    if (validRows.length === 0) {
      notify('Enter at least one traveller name before adding batch rows.', 'error');
      return;
    }

    const clones: InvoiceLineItem[] = validRows.map((r) => ({
      ...sourceLine,
      id: uid('ln'),
      paxName: r.name.trim(),
      passportNo: r.passportNo.trim().toUpperCase() || 'PENDING',
      serviceMeta: { ...sourceLine.serviceMeta },
    }));

    mutateInvoice(
      (inv) => ({ ...inv, lines: [...inv.lines, ...clones] }),
      `Batch Multi-Pax cloned "${sourceLine.packageTitle}" for ${clones.length} travellers (${clones.map((c) => c.paxName).join(', ')})`
    );
    setShowBatchPax(false);
    notify(`Added ${clones.length} additional traveller rows to ${invoice.invoiceNo}.`, 'success');
  };

  const handleMoveRow = (index: number, direction: -1 | 1) => {
    if (!invoice) return;
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= invoice.lines.length) return;
    mutateInvoice((inv) => {
      const next = [...inv.lines];
      const [moved] = next.splice(index, 1);
      next.splice(targetIdx, 0, moved);
      return { ...inv, lines: next };
    }, `Reordered package row #${index + 1} → #${targetIdx + 1}`);
    notify(`Moved package row #${index + 1} to position #${targetIdx + 1}.`, 'info');
  };

  const handleDeleteRow = (line: InvoiceLineItem) => {
    mutateInvoice(
      (inv) => ({ ...inv, lines: inv.lines.filter((l) => l.id !== line.id) }),
      `Removed row "${line.packageTitle}" (${line.paxName})`
    );
    notify(`Removed "${line.packageTitle}" from invoice.`, 'info');
  };

  const openEditModal = (line: InvoiceLineItem) => {
    const computed = calcLineItem(line, isInterState);
    setEditingLine({ ...line, serviceMeta: { ...line.serviceMeta } });
    setDirectNetInput(String(computed.netTotal));
  };

  const handleDirectNetTotalChange = (val: string) => {
    setDirectNetInput(val);
    if (!editingLine) return;
    const numericTarget = Number(val);
    if (!Number.isFinite(numericTarget)) return;
    const reverseSc = calcScFromNet(editingLine, numericTarget);
    setEditingLine((prev) => (prev ? { ...prev, customerSc: reverseSc } : null));
  };

  const handleSaveEditedLine = () => {
    if (!editingLine || !invoice) return;
    if (!editingLine.packageTitle.trim()) {
      notify('Package / service description cannot be empty.', 'error');
      return;
    }
    if (!editingLine.paxName.trim()) {
      notify('Traveller (Pax) name is required on every invoice line.', 'error');
      return;
    }
    const checkMetrics = calcLineItem(editingLine, isInterState);
    mutateInvoice(
      (inv) => ({
        ...inv,
        lines: inv.lines.map((l) => (l.id === editingLine.id ? editingLine : l)),
      }),
      `Edited "${editingLine.packageTitle}" (${editingLine.paxName}) — Customer SC ${formatINR(editingLine.customerSc)}`
    );
    setEditingLine(null);
    if (checkMetrics.income < 0) {
      notify(
        `Saved line item with NEGATIVE agency margin (${formatINR(checkMetrics.income)}). Review supplier cost vs selling price.`,
        'warning'
      );
    } else {
      notify('Line item updated with audit-logged adjustment.', 'success');
    }
  };

  const handleQuickReceipt = () => {
    if (!invoice) return;
    if (tenant.status === 'Suspended') {
      notify(`Tenant ${tenant.name} is suspended. Reactivate in Settings before posting receipts.`, 'error');
      return;
    }
    if (!canWrite) {
      notify(`Role "${state.activeRole}" cannot post receipts.`, 'error');
      return;
    }
    if (invoice.isDummy) {
      notify('Cannot post customer receipt against a DUMMY Proforma invoice. Uncheck DUMMY first.', 'error');
      return;
    }
    const amt = Number(quickAmt);
    if (!Number.isFinite(amt) || amt <= 0) {
      notify('Enter a valid receipt amount greater than 0.', 'error');
      return;
    }
    const isOverpayment = amt > balanceDue + 0.01;
    const rcptNo = nextSequenceCode(
      state.receipts.map((r) => r.receiptNo),
      'RCPT-2026-',
      503,
      4
    );
    const utr = quickUtr.trim() || `UTR${Date.now().toString().slice(-8)}`;
    const newReceipt: Receipt = {
      id: uid('rcpt'),
      tenantId: state.activeTenantId,
      receiptNo: rcptNo,
      customerId: invoice.customerId,
      customerName: invoice.customerName,
      date: todayISO(),
      amount: round2(amt),
      mode: quickMode,
      utrRef: utr,
      notes: `Quick receipt posted from ${invoice.invoiceNo}`,
      allocations: [
        {
          invoiceId: invoice.id,
          invoiceNo: invoice.invoiceNo,
          allocatedAmount: round2(amt),
        },
      ],
    };

    setState((prev) => ({
      ...prev,
      receipts: [newReceipt, ...prev.receipts],
      ledgerEntries: appendLedger(
        prev,
        'customer_account',
        'CREDIT',
        'Customer Receipt',
        `${rcptNo} (${quickMode}) · UTR ${utr} allocated to ${invoice.invoiceNo}`,
        invoice.invoiceNo,
        round2(amt),
        `rcpt-${rcptNo}`
      ),
      auditLogs: appendAudit(
        prev,
        'Finance / Receipts',
        'QUICK_RECEIPT_POSTED',
        rcptNo,
        `Recorded quick receipt ${formatINR(amt)} via ${quickMode} (${utr}) against ${invoice.invoiceNo} in Agency Customer Accounts.`
      ),
    }));

    setQuickAmt('');
    setQuickUtr('');
    if (isOverpayment) {
      notify(
        `Posted ${rcptNo} (${formatINR(amt)}). Note: Customer now holds an advance credit balance on ${invoice.invoiceNo}.`,
        'warning'
      );
    } else {
      notify(`Posted ${rcptNo} (${formatINR(amt)}) to Customer Accounts. Receivable updated.`, 'success');
    }
  };

  const handleDownloadPdfInvoice = () => {
    if (!invoice) return;
    const file = downloadInvoicePdf(invoice, tenant, tenantReceipts);
    notify(`Downloaded PDF Invoice (${file}) — ready to send to client.`, 'success');
  };

  const handleDownloadHtmlInvoice = () => {
    if (!invoice) return;
    const html = generateShareableInvoiceHTML(invoice, tenant, tenantReceipts);
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${invoice.invoiceNo}_${invoice.customerName.replace(/[^A-Za-z0-9]/g, '_')}.html`;
    a.click();
    URL.revokeObjectURL(url);
    notify(`Downloaded shareable HTML invoice (${invoice.invoiceNo}).`, 'success');
  };

  const handleCopyWhatsApp = async () => {
    if (!invoice) return;
    const text = generateWhatsAppSummary(invoice, tenant, tenantReceipts);
    try {
      await navigator.clipboard.writeText(text);
      notify('WhatsApp invoice summary copied to clipboard!', 'success');
    } catch {
      notify('WhatsApp summary generated (clipboard restricted in sandbox).', 'info');
    }
  };

  const handleSendInvoiceToClient = (channel: 'WhatsApp + PDF' | 'Email + PDF') => {
    if (!invoice) return;
    setState((prev) => ({
      ...prev,
      auditLogs: appendAudit(
        prev,
        'Finance / Invoices',
        'INVOICE_SENT_TO_CLIENT',
        invoice.invoiceNo,
        `Dispatched PDF Invoice ${invoice.invoiceNo} (${formatINR(totals.grandTotal)}) to ${invoice.customerName} via ${channel}.`
      ),
    }));
    notify(
      `PDF Invoice ${invoice.invoiceNo} (${formatINR(totals.grandTotal)}) dispatched to ${invoice.customerName} via ${channel}.`,
      'success'
    );
  };

  const toggleLock = () => {
    if (!invoice) return;
    if (!canLock) {
      notify(`Role "${state.activeRole}" cannot lock/unlock invoices.`, 'error');
      return;
    }
    setState((prev) => ({
      ...prev,
      invoices: prev.invoices.map((i) =>
        i.id === invoice.id ? { ...i, isLocked: !i.isLocked } : i
      ),
      auditLogs: appendAudit(
        prev,
        'Finance / Invoices',
        invoice.isLocked ? 'INVOICE_UNLOCKED' : 'INVOICE_LOCKED',
        invoice.invoiceNo,
        `${invoice.isLocked ? 'Unlocked' : 'Locked'} invoice ${invoice.invoiceNo}.`
      ),
    }));
    notify(
      invoice.isLocked ? `Unlocked ${invoice.invoiceNo} for audit-logged edits.` : `Locked ${invoice.invoiceNo}.`,
      'info'
    );
  };

  if (!invoice) {
    return (
      <div className="rounded-lg border border-slate-200 bg-white p-8 text-center">
        <p className="text-sm text-slate-600">No invoices yet for {tenant.name}.</p>
        <button
          type="button"
          onClick={handleCreateNewInvoice}
          className="mt-3 rounded-md bg-teal-700 px-4 py-2 text-xs font-medium text-white cursor-pointer"
        >
          Create First Invoice
        </button>
      </div>
    );
  }

  const editPreviewMetrics = editingLine ? calcLineItem(editingLine, isInterState) : null;

  return (
    <div className="space-y-5">
      {/* Top Toolbar */}
      <div className="flex flex-col gap-3 xl:flex-row xl:items-end xl:justify-between">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Stage 4: Traventry-Grade Multi-Package Invoice Engine · Reverse Calculation (calc_sc_from_net) · Audit-Safe Edits
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              Invoices &amp; Billing
            </h1>
            <select
              aria-label="Select invoice"
              value={invoice.id}
              onChange={(e) => setSelectedInvoiceId(e.target.value)}
              className="max-w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs font-semibold text-slate-900"
            >
              {tenantInvoices.map((inv) => (
                <option key={inv.id} value={inv.id}>
                  {inv.invoiceNo} — {inv.customerName} ({inv.lines.length} pkgs)
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={!canWrite}
            onClick={handleCreateNewInvoice}
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap cursor-pointer"
          >
            <FilePlus2 className="h-3.5 w-3.5" />
            New Blank
          </button>
          <button
            type="button"
            disabled={!canWrite || invoice.isLocked}
            onClick={handleLoadTenPackageDemo}
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            10-Pkg Demo
          </button>
          <button
            type="button"
            onClick={handleCopyWhatsApp}
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
          >
            <MessageSquare className="h-3.5 w-3.5" />
            WhatsApp Summary
          </button>
          <button
            type="button"
            onClick={() => setShowHtmlPreview(true)}
            className="inline-flex items-center gap-1 rounded-md border border-teal-200 bg-teal-50 px-2.5 py-1.5 text-xs font-medium text-teal-800 hover:bg-teal-100 whitespace-nowrap cursor-pointer"
          >
            <FileText className="h-3.5 w-3.5" />
            PDF Invoice Viewer
          </button>
          <button
            type="button"
            onClick={handleDownloadPdfInvoice}
            className="inline-flex items-center gap-1 rounded-md bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800 whitespace-nowrap cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            Download .PDF
          </button>
        </div>
      </div>

      {/* Traventry Invoice Header Grid */}
      <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className="font-mono font-bold text-slate-900">{invoice.invoiceNo}</span>
            <span className="text-slate-400">·</span>
            <span className="text-slate-600">
              GST Treatment:{' '}
              <strong className="text-slate-900">
                {isInterState
                  ? `Inter-State IGST (Agency ${tenant.stateCode} → Cust ${invoice.customerStateCode})`
                  : `Intra-State CGST + SGST (State ${tenant.stateCode})`}
              </strong>
            </span>
            {invoice.isDummy && (
              <>
                <span className="text-slate-400">·</span>
                <span className="font-semibold text-amber-700">DUMMY PROFORMA (Excluded from Ledger)</span>
              </>
            )}
          </div>
          <div className="flex items-center gap-3">
            <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={invoice.isDummy}
                disabled={!canWrite || invoice.isLocked}
                onChange={(e) => {
                  mutateInvoice(
                    (inv) => ({ ...inv, isDummy: e.target.checked }),
                    `Toggled DUMMY flag to ${e.target.checked}`
                  );
                  notify(
                    e.target.checked
                      ? `${invoice.invoiceNo} marked DUMMY Proforma (excluded from customer receivable ledger).`
                      : `${invoice.invoiceNo} restored to active Tax/Ledger billing.`,
                    'info'
                  );
                }}
                className="rounded border-slate-300 text-teal-700"
              />
              DUMMY
            </label>
            <button
              type="button"
              onClick={toggleLock}
              disabled={!canLock}
              className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium cursor-pointer disabled:opacity-40 ${
                invoice.isLocked
                  ? 'border-amber-300 bg-amber-50 text-amber-900'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              {invoice.isLocked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
              {invoice.isLocked ? 'Locked' : 'Unlocked'}
            </button>
            <button
              type="button"
              onClick={() => setShowAuditHistory((v) => !v)}
              className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:text-teal-900 cursor-pointer"
            >
              <History className="h-3.5 w-3.5" />
              Audit Trail ({invoice.adjustments.length})
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
          <div>
            <label htmlFor="inv-customer" className="block font-medium text-slate-600">
              Customer
            </label>
            <select
              id="inv-customer"
              value={invoice.customerId}
              disabled={!canWrite || invoice.isLocked}
              onChange={(e) => {
                const c = tenantCustomers.find((item) => item.id === e.target.value);
                if (!c) return;
                mutateInvoice(
                  (inv) => ({
                    ...inv,
                    customerId: c.id,
                    customerName: c.name,
                    customerGstin: c.gstin,
                    customerStateCode: c.stateCode,
                    childAccount: c.childAccounts[0] ?? 'Main Ledger',
                  }),
                  `Changed billing customer to ${c.name}`
                );
                const nextInter = isInterStateGST(tenant.stateCode, c.stateCode);
                notify(
                  `Billing customer switched to ${c.name} (${nextInter ? 'Inter-State IGST' : 'Intra-State CGST+SGST'}).`,
                  'info'
                );
              }}
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            >
              {tenantCustomers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} {c.gstin ? `(GST ${c.stateCode})` : '(B2C)'}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="inv-child" className="block font-medium text-slate-600">
              Child A/C (Branch / Sub-Ledger)
            </label>
            <input
              id="inv-child"
              value={invoice.childAccount}
              disabled={!canWrite || invoice.isLocked}
              onChange={(e) =>
                setState((prev) => ({
                  ...prev,
                  invoices: prev.invoices.map((i) =>
                    i.id === invoice.id ? { ...i, childAccount: e.target.value } : i
                  ),
                }))
              }
              className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
            />
          </div>

          <div>
            <label htmlFor="inv-type" className="block font-medium text-slate-600">
              Invoice Type
            </label>
            <select
              id="inv-type"
              value={invoice.invoiceType}
              disabled={!canWrite || invoice.isLocked}
              onChange={(e) =>
                mutateInvoice(
                  (inv) => ({ ...inv, invoiceType: e.target.value as Invoice['invoiceType'] }),
                  `Changed invoice type to ${e.target.value}`
                )
              }
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            >
              {['Tax Invoice', 'Proforma', 'Corporate', 'Credit Note'].map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="inv-staff" className="block font-medium text-slate-600">
              Staff Ref
            </label>
            <input
              id="inv-staff"
              value={invoice.staffRef}
              disabled={!canWrite || invoice.isLocked}
              onChange={(e) =>
                setState((prev) => ({
                  ...prev,
                  invoices: prev.invoices.map((i) =>
                    i.id === invoice.id ? { ...i, staffRef: e.target.value } : i
                  ),
                }))
              }
              className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
            />
          </div>

          <div>
            <label htmlFor="inv-txndate" className="block font-medium text-slate-600">
              Txn Date
            </label>
            <input
              id="inv-txndate"
              type="date"
              value={invoice.txnDate}
              disabled={!canWrite || invoice.isLocked}
              onChange={(e) => {
                if (!canWrite || invoice.isLocked) return;
                const nextTxn = e.target.value;
                if (!isDateOrderValid(nextTxn, invoice.dueDate, true)) {
                  notify('Warning: Txn Date is later than Due Date.', 'warning');
                }
                setState((prev) => ({
                  ...prev,
                  invoices: prev.invoices.map((i) =>
                    i.id === invoice.id ? { ...i, txnDate: nextTxn } : i
                  ),
                }));
              }}
              className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
            />
          </div>

          <div>
            <label htmlFor="inv-duedate" className="block font-medium text-slate-600">
              Due Date
            </label>
            <input
              id="inv-duedate"
              type="date"
              value={invoice.dueDate}
              disabled={!canWrite || invoice.isLocked}
              onChange={(e) => {
                if (!canWrite || invoice.isLocked) return;
                const nextDue = e.target.value;
                if (!isDateOrderValid(invoice.txnDate, nextDue, true)) {
                  notify('Warning: Due Date is earlier than Txn Date.', 'warning');
                }
                setState((prev) => ({
                  ...prev,
                  invoices: prev.invoices.map((i) =>
                    i.id === invoice.id ? { ...i, dueDate: nextDue } : i
                  ),
                }));
              }}
              className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
            />
          </div>

          <div>
            <label htmlFor="inv-group" className="block font-medium text-slate-600">
              Group Code
            </label>
            <input
              id="inv-group"
              value={invoice.groupCode}
              disabled={!canWrite || invoice.isLocked}
              onChange={(e) => {
                if (!canWrite || invoice.isLocked) return;
                setState((prev) => ({
                  ...prev,
                  invoices: prev.invoices.map((i) =>
                    i.id === invoice.id ? { ...i, groupCode: e.target.value } : i
                  ),
                }));
              }}
              className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
            />
          </div>

          <div>
            <label htmlFor="inv-roundoff" className="block font-medium text-slate-600">
              Invoice Round Off (₹)
            </label>
            <input
              id="inv-roundoff"
              type="number"
              step="0.01"
              value={roundOffDraft}
              disabled={!canWrite || invoice.isLocked}
              onChange={(e) => setRoundOffDraft(e.target.value)}
              onBlur={() => {
                const parsed = round2(Number(roundOffDraft) || 0);
                if (parsed !== invoice.invoiceRoundOff) {
                  mutateInvoice(
                    (inv) => ({ ...inv, invoiceRoundOff: parsed }),
                    `Updated invoice round off to ${formatINR(parsed)}`
                  );
                  notify(`Applied invoice round-off of ${formatINR(parsed)}.`, 'info');
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  (e.target as HTMLInputElement).blur();
                }
              }}
              className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
            />
          </div>
        </div>

        {/* Quick Receipt Bar + Note */}
        <div className="grid grid-cols-1 gap-3 border-t border-slate-100 pt-3 lg:grid-cols-12">
          <div className="lg:col-span-5">
            <label htmlFor="inv-note" className="block text-xs font-medium text-slate-600">
              Invoice Note
            </label>
            <input
              id="inv-note"
              value={invoice.note}
              disabled={!canWrite || invoice.isLocked}
              onChange={(e) =>
                setState((prev) => ({
                  ...prev,
                  invoices: prev.invoices.map((i) =>
                    i.id === invoice.id ? { ...i, note: e.target.value } : i
                  ),
                }))
              }
              className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
            />
          </div>
          <div className="lg:col-span-7">
            <p className="text-xs font-medium text-slate-600">
              Quick Receipt (Posts directly to Agency Customer Accounts — Ledger C)
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <input
                aria-label="Quick Receipt Amount"
                type="number"
                value={quickAmt}
                onChange={(e) => setQuickAmt(e.target.value)}
                placeholder={`Amt (Bal ${balanceDue.toFixed(0)})`}
                className="w-32 rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
              />
              {balanceDue > 0.01 && (
                <button
                  type="button"
                  onClick={() => setQuickAmt(String(balanceDue))}
                  className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap cursor-pointer"
                >
                  Fill Bal
                </button>
              )}
              <select
                aria-label="Quick Receipt Mode"
                value={quickMode}
                onChange={(e) => setQuickMode(e.target.value as Receipt['mode'])}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              >
                {['UPI', 'NEFT/RTGS', 'IMPS', 'Card', 'Cash', 'Cheque'].map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
              <input
                aria-label="Quick Receipt UTR Ref"
                value={quickUtr}
                onChange={(e) => setQuickUtr(e.target.value)}
                placeholder="UTR / Ref No."
                className="flex-1 min-w-[120px] rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
              />
              <button
                type="button"
                disabled={!canWrite}
                onClick={handleQuickReceipt}
                className="rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-40 whitespace-nowrap cursor-pointer"
              >
                Post Receipt
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Audit Trail Collapsible */}
      {showAuditHistory && (
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-slate-900">
              Immutable Invoice Adjustments &amp; Audit History ({invoice.invoiceNo})
            </h3>
            <button
              type="button"
              onClick={() => setShowAuditHistory(false)}
              className="text-xs text-slate-500 hover:text-slate-900 cursor-pointer"
            >
              Close
            </button>
          </div>
          <div className="mt-2 divide-y divide-slate-100 text-xs">
            {invoice.adjustments.map((adj) => (
              <div key={adj.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div>
                  <span className="font-medium text-slate-900">{adj.summary}</span>
                  <span className="ml-2 text-slate-400">
                    ({adj.actor} · {adj.role})
                  </span>
                </div>
                <div className="font-mono text-slate-600 tabular-nums">
                  {formatINR(adj.previousNet)} → <strong className="text-slate-900">{formatINR(adj.newNet)}</strong> · {adj.timestamp}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 9-Service Selector Bar (Select 1, Subset, or All 9 + Batch Multi-Pax) */}
      <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold text-slate-800">Add Services to Invoice:</span>
            <button
              type="button"
              onClick={() => setPickedServices(['visa'])}
              className="text-teal-700 hover:underline cursor-pointer"
            >
              Visa Only
            </button>
            <span className="text-slate-300">/</span>
            <button
              type="button"
              onClick={() => setPickedServices(['flight', 'hotel', 'insurance'])}
              className="text-teal-700 hover:underline cursor-pointer"
            >
              Flight + Hotel + Insurance
            </button>
            <span className="text-slate-300">/</span>
            <button
              type="button"
              onClick={() => setPickedServices(SERVICES_CATALOG.map((s) => s.id))}
              className="text-teal-700 hover:underline cursor-pointer"
            >
              All 9 Services
            </button>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!canWrite || invoice.isLocked || invoice.lines.length === 0}
              onClick={() => {
                setBatchSourceLineId(invoice.lines[0]?.id ?? '');
                setShowBatchPax(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-40 whitespace-nowrap cursor-pointer"
            >
              <Users className="h-3.5 w-3.5" />
              Batch Multi-Pax
            </button>
            <button
              type="button"
              disabled={!canWrite || invoice.isLocked || pickedServices.length === 0}
              onClick={handleAddPickedServices}
              className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-40 whitespace-nowrap cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Selected ({pickedServices.length})
            </button>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {SERVICES_CATALOG.map((svc) => {
            const active = pickedServices.includes(svc.id);
            return (
              <button
                key={svc.id}
                type="button"
                onClick={() => togglePickedService(svc.id)}
                className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                  active
                    ? 'border-teal-700 bg-teal-50 text-teal-900'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                {svc.shortLabel}{' '}
                <span className="font-mono text-[10px] opacity-70">
                  ({svc.defaultTaxMode} {svc.defaultGstRate}%)
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Exact Traventry Line Items Table */}
      <div className="rounded-lg border border-slate-200 bg-white overflow-x-auto">
        <table className="w-full text-left text-[11px]">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
              <th className="px-2 py-2.5 text-center w-7">#</th>
              <th className="px-2 py-2.5 min-w-[170px] max-w-[230px]">Service &amp; Package</th>
              <th className="px-2 py-2.5 whitespace-nowrap">PPT No.</th>
              <th className="px-2 py-2.5 whitespace-nowrap">Pax Name</th>
              <th className="px-2 py-2.5 whitespace-nowrap">Supplier</th>
              <th className="px-1.5 py-2.5 whitespace-nowrap">Agent</th>
              <th className="px-2 py-2.5 text-right whitespace-nowrap">Income</th>
              <th className="px-2 py-2.5 text-right whitespace-nowrap">Supp. Tot.</th>
              <th className="px-1.5 py-2.5 text-right whitespace-nowrap">Agnt Tot.</th>
              <th className="px-2 py-2.5 text-right whitespace-nowrap">Net Tot.</th>
              <th className="px-2 py-2.5 text-right whitespace-nowrap">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {invoice.lines.map((line, idx) => {
              const m = calcLineItem(line, isInterState);
              const svc = getServiceDef(line.serviceType);
              return (
                <tr key={line.id} className="hover:bg-slate-50/90">
                  <td className="px-2 py-2 text-center font-mono text-slate-500">{idx + 1}</td>
                  <td className="px-2 py-2 max-w-[230px]">
                    <div className="font-medium text-slate-900 truncate" title={line.packageTitle}>
                      {line.packageTitle}
                    </div>
                    <div className="mt-0.5 text-[10px] text-slate-500 truncate">
                      {svc.shortLabel} · Q{line.qty} · {line.taxMode} ({line.gstRate}% · GST {formatINR(m.gstAmount)})
                    </div>
                  </td>
                  <td className="px-2 py-2 font-mono text-slate-700 whitespace-nowrap">
                    {line.passportNo || '—'}
                  </td>
                  <td className="px-2 py-2 font-medium text-slate-800 max-w-[115px] truncate" title={line.paxName}>
                    {line.paxName}
                  </td>
                  <td className="px-2 py-2 text-slate-600 max-w-[110px] truncate" title={line.supplierName}>
                    {line.supplierName}
                  </td>
                  <td className="px-1.5 py-2 text-slate-500 whitespace-nowrap">{line.agentName}</td>
                  <td className="px-2 py-2 text-right font-mono font-medium tabular-nums text-emerald-700 whitespace-nowrap">
                    {formatINR(m.income)}
                  </td>
                  <td className="px-2 py-2 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                    {formatINR(m.suppTot)}
                  </td>
                  <td className="px-1.5 py-2 text-right font-mono tabular-nums text-slate-500 whitespace-nowrap">
                    {formatINR(m.agentTot)}
                  </td>
                  <td className="px-2 py-2 text-right font-mono font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                    {formatINR(m.netTotal)}
                  </td>
                  <td className="px-2 py-2 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-0.5">
                      <button
                        type="button"
                        aria-label={`Edit row ${idx + 1}`}
                        disabled={!canWrite || invoice.isLocked}
                        onClick={() => openEditModal(line)}
                        className="rounded border border-slate-200 px-1.5 py-1 text-[10px] font-medium text-slate-700 hover:border-teal-600 hover:text-teal-800 disabled:opacity-40 cursor-pointer"
                      >
                        <Edit3 className="h-3 w-3 inline mr-0.5" />
                        Edit
                      </button>
                      <button
                        type="button"
                        aria-label={`Clone row ${idx + 1} for another pax`}
                        disabled={!canWrite || invoice.isLocked}
                        onClick={() => handleCloneLineForPax(line)}
                        className="rounded border border-teal-200 bg-teal-50 px-1.5 py-1 text-[10px] font-medium text-teal-800 hover:bg-teal-100 disabled:opacity-40 cursor-pointer"
                      >
                        +Pax
                      </button>
                      <button
                        type="button"
                        aria-label={`Move row ${idx + 1} up`}
                        disabled={!canWrite || invoice.isLocked || idx === 0}
                        onClick={() => handleMoveRow(idx, -1)}
                        className="rounded p-1 text-slate-500 hover:bg-slate-100 disabled:opacity-30 cursor-pointer"
                      >
                        <ArrowUp className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Move row ${idx + 1} down`}
                        disabled={!canWrite || invoice.isLocked || idx === invoice.lines.length - 1}
                        onClick={() => handleMoveRow(idx, 1)}
                        className="rounded p-1 text-slate-500 hover:bg-slate-100 disabled:opacity-30 cursor-pointer"
                      >
                        <ArrowDown className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete row ${idx + 1}`}
                        disabled={!canWrite || invoice.isLocked}
                        onClick={() => handleDeleteRow(line)}
                        className="rounded p-1 text-slate-400 hover:text-red-600 disabled:opacity-30 cursor-pointer"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
            {invoice.lines.length === 0 && (
              <tr>
                <td colSpan={11} className="px-4 py-10 text-center text-sm text-slate-500">
                  No service packages in this invoice yet. Select any service above and click "Add Selected" or click "10-Pkg Demo".
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Invoice Summary Footer */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="rounded-lg border border-slate-200 bg-white p-4 lg:col-span-7 space-y-2">
          <p className="text-xs font-semibold text-slate-800">Amount in Words (INR)</p>
          <p className="text-sm font-medium text-slate-900">
            {amountInWordsINR(totals.grandTotal)}
          </p>
          <div className="grid grid-cols-3 gap-3 border-t border-slate-100 pt-3 text-xs">
            <div>
              <span className="text-slate-500">Total Supplier Cost</span>
              <p className="mt-0.5 font-mono font-semibold tabular-nums text-slate-900">
                {formatINR(totals.suppTotal)}
              </p>
            </div>
            <div>
              <span className="text-slate-500">Agency Net Income</span>
              <p className="mt-0.5 font-mono font-semibold tabular-nums text-emerald-700">
                {formatINR(totals.incomeTotal)}
              </p>
            </div>
            <div>
              <span className="text-slate-500">Total Packages / Pax</span>
              <p className="mt-0.5 font-mono font-semibold tabular-nums text-slate-900">
                {invoice.lines.length} pkgs · {new Set(invoice.lines.map((l) => l.paxName)).size} pax
              </p>
            </div>
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4 lg:col-span-5 text-xs space-y-1.5">
          <div className="flex justify-between text-slate-600">
            <span>Total Taxable Value</span>
            <span className="font-mono tabular-nums">{formatINR(totals.taxableTotal)}</span>
          </div>
          {isInterState ? (
            <div className="flex justify-between text-slate-600">
              <span>IGST (Inter-State)</span>
              <span className="font-mono tabular-nums">{formatINR(totals.igstTotal)}</span>
            </div>
          ) : (
            <>
              <div className="flex justify-between text-slate-600">
                <span>CGST (Intra-State)</span>
                <span className="font-mono tabular-nums">{formatINR(totals.cgstTotal)}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>SGST (Intra-State)</span>
                <span className="font-mono tabular-nums">{formatINR(totals.sgstTotal)}</span>
              </div>
            </>
          )}
          <div className="flex justify-between border-t border-slate-100 pt-2 text-sm font-bold text-slate-900">
            <span>Grand Total</span>
            <span className="font-mono tabular-nums text-teal-800">{formatINR(totals.grandTotal)}</span>
          </div>
          <div className="flex justify-between text-emerald-700">
            <span>Receipts Allocated</span>
            <span className="font-mono tabular-nums">{formatINR(paidAmount)}</span>
          </div>
          <div className="flex justify-between font-semibold text-slate-900">
            <span>Balance Receivable</span>
            <span
              className={`font-mono tabular-nums ${
                balanceDue > 0 ? 'text-red-700' : 'text-emerald-700'
              }`}
            >
              {formatINR(balanceDue)}
            </span>
          </div>
        </div>
      </div>

      {/* Line Item Edit Modal (with Reverse Calculation calc_sc_from_net) */}
      {editingLine && editPreviewMetrics && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Edit invoice line item"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Edit Package Line &amp; Reverse Calculation (calc_sc_from_net)
                </h2>
                <p className="text-xs text-slate-500">
                  {getServiceDef(editingLine.serviceType).label} · Editing Net Total directly back-calculates Customer Service Charge automatically
                </p>
              </div>
              <button
                type="button"
                aria-label="Close line editor"
                onClick={() => setEditingLine(null)}
                className="rounded p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label htmlFor="edit-pkg-title" className="block font-medium text-slate-700">
                    Package / Service Description
                  </label>
                  <input
                    id="edit-pkg-title"
                    value={editingLine.packageTitle}
                    onChange={(e) =>
                      setEditingLine({ ...editingLine, packageTitle: e.target.value })
                    }
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5"
                  />
                </div>
                <div>
                  <label htmlFor="edit-svc-type" className="block font-medium text-slate-700">
                    Service Category
                  </label>
                  <select
                    id="edit-svc-type"
                    value={editingLine.serviceType}
                    onChange={(e) => {
                      const nextSvc = e.target.value as ServiceType;
                      const def = getServiceDef(nextSvc);
                      const updated = {
                        ...editingLine,
                        serviceType: nextSvc,
                        taxMode: def.defaultTaxMode,
                        gstRate: def.defaultGstRate,
                        serviceMeta: { ...SERVICE_META_TEMPLATES[nextSvc] },
                      };
                      setEditingLine(updated);
                      setDirectNetInput(String(calcLineItem(updated, isInterState).netTotal));
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5"
                  >
                    {SERVICES_CATALOG.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="edit-pax-name" className="block font-medium text-slate-700">
                    Pax Name
                  </label>
                  <input
                    id="edit-pax-name"
                    value={editingLine.paxName}
                    onChange={(e) => setEditingLine({ ...editingLine, paxName: e.target.value })}
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label htmlFor="edit-ppt-no" className="block font-medium text-slate-700">
                    Passport No.
                  </label>
                  <input
                    id="edit-ppt-no"
                    value={editingLine.passportNo}
                    onChange={(e) =>
                      setEditingLine({ ...editingLine, passportNo: e.target.value.toUpperCase() })
                    }
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="edit-supplier" className="block font-medium text-slate-700">
                    Supplier
                  </label>
                  <select
                    id="edit-supplier"
                    value={editingLine.supplierId}
                    onChange={(e) => {
                      const s = tenantSuppliers.find((item) => item.id === e.target.value);
                      setEditingLine({
                        ...editingLine,
                        supplierId: e.target.value,
                        supplierName: s?.name ?? editingLine.supplierName,
                      });
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5"
                  >
                    {tenantSuppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Financial Formula Inputs */}
              <div className="rounded-md border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-900">Traventry Costing &amp; Tax Engine</span>
                  <span
                    className={`font-mono font-semibold ${
                      editPreviewMetrics.income < 0 ? 'text-red-700' : 'text-emerald-700'
                    }`}
                  >
                    Agency Income: {formatINR(editPreviewMetrics.income)}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div>
                    <label htmlFor="edit-base" className="block text-slate-600">Base Cost (₹)</label>
                    <input
                      id="edit-base"
                      type="number"
                      min={0}
                      value={editingLine.baseCost}
                      onChange={(e) => {
                        const updated = { ...editingLine, baseCost: Math.max(0, Number(e.target.value) || 0) };
                        setEditingLine(updated);
                        setDirectNetInput(String(calcLineItem(updated, isInterState).netTotal));
                      }}
                      className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono"
                    />
                  </div>
                  <div>
                    <label htmlFor="edit-suppsc" className="block text-slate-600">Supplier SC (₹)</label>
                    <input
                      id="edit-suppsc"
                      type="number"
                      min={0}
                      value={editingLine.supplierSc}
                      onChange={(e) => {
                        const updated = { ...editingLine, supplierSc: Math.max(0, Number(e.target.value) || 0) };
                        setEditingLine(updated);
                        setDirectNetInput(String(calcLineItem(updated, isInterState).netTotal));
                      }}
                      className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono"
                    />
                  </div>
                  <div>
                    <label htmlFor="edit-custsc" className="block font-semibold text-teal-800">
                      Customer SC (₹)
                    </label>
                    <input
                      id="edit-custsc"
                      type="number"
                      step="0.01"
                      value={editingLine.customerSc}
                      onChange={(e) => {
                        const updated = { ...editingLine, customerSc: Number(e.target.value) || 0 };
                        setEditingLine(updated);
                        setDirectNetInput(String(calcLineItem(updated, isInterState).netTotal));
                      }}
                      className="mt-1 w-full rounded border border-teal-500 bg-white px-2.5 py-1.5 font-mono font-semibold text-teal-900"
                    />
                  </div>
                  <div>
                    <label htmlFor="edit-discount" className="block text-slate-600">Discount (₹)</label>
                    <input
                      id="edit-discount"
                      type="number"
                      min={0}
                      value={editingLine.discount}
                      onChange={(e) => {
                        const updated = { ...editingLine, discount: Math.max(0, Number(e.target.value) || 0) };
                        setEditingLine(updated);
                        setDirectNetInput(String(calcLineItem(updated, isInterState).netTotal));
                      }}
                      className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono"
                    />
                  </div>

                  <div>
                    <label htmlFor="edit-qty" className="block text-slate-600">Qty</label>
                    <input
                      id="edit-qty"
                      type="number"
                      min={1}
                      value={editingLine.qty}
                      onChange={(e) => {
                        const updated = { ...editingLine, qty: Math.max(1, Number(e.target.value) || 1) };
                        setEditingLine(updated);
                        setDirectNetInput(String(calcLineItem(updated, isInterState).netTotal));
                      }}
                      className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono"
                    />
                  </div>
                  <div>
                    <label htmlFor="edit-taxmode" className="block text-slate-600">Tax Mode</label>
                    <select
                      id="edit-taxmode"
                      value={editingLine.taxMode}
                      onChange={(e) => {
                        const updated = { ...editingLine, taxMode: e.target.value as TaxMode };
                        setEditingLine(updated);
                        setDirectNetInput(String(calcLineItem(updated, isInterState).netTotal));
                      }}
                      className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
                    >
                      <option value="on-sc">on-sc (On Service Charge)</option>
                      <option value="on-wp">on-wp (On Whole Package)</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="edit-gstrate" className="block text-slate-600">GST Rate (%)</label>
                    <select
                      id="edit-gstrate"
                      value={editingLine.gstRate}
                      onChange={(e) => {
                        const updated = { ...editingLine, gstRate: Number(e.target.value) };
                        setEditingLine(updated);
                        setDirectNetInput(String(calcLineItem(updated, isInterState).netTotal));
                      }}
                      className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono"
                    >
                      {[0, 5, 12, 18].map((r) => (
                        <option key={r} value={r}>
                          {r}%
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="edit-agentcomm" className="block text-slate-600">Agent Comm (₹)</label>
                    <input
                      id="edit-agentcomm"
                      type="number"
                      min={0}
                      value={editingLine.agentComm}
                      onChange={(e) => {
                        const updated = { ...editingLine, agentComm: Math.max(0, Number(e.target.value) || 0) };
                        setEditingLine(updated);
                      }}
                      className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono"
                    />
                  </div>

                  <div>
                    <label htmlFor="edit-agentname" className="block text-slate-600">Sub-Agent Name</label>
                    <input
                      id="edit-agentname"
                      value={editingLine.agentName}
                      onChange={(e) =>
                        setEditingLine({ ...editingLine, agentName: e.target.value })
                      }
                      placeholder="Direct"
                      className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
                    />
                  </div>
                  <div>
                    <label htmlFor="edit-charges" className="block text-slate-600">Charges on Total (₹)</label>
                    <input
                      id="edit-charges"
                      type="number"
                      step="0.01"
                      value={editingLine.chargesOnTotal}
                      onChange={(e) => {
                        const updated = { ...editingLine, chargesOnTotal: Number(e.target.value) || 0 };
                        setEditingLine(updated);
                        setDirectNetInput(String(calcLineItem(updated, isInterState).netTotal));
                      }}
                      className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono"
                    />
                  </div>
                  <div>
                    <label htmlFor="edit-lineround" className="block text-slate-600">Line Round Off (₹)</label>
                    <input
                      id="edit-lineround"
                      type="number"
                      step="0.01"
                      value={editingLine.roundOff}
                      onChange={(e) => {
                        const updated = { ...editingLine, roundOff: Number(e.target.value) || 0 };
                        setEditingLine(updated);
                        setDirectNetInput(String(calcLineItem(updated, isInterState).netTotal));
                      }}
                      className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono"
                    />
                  </div>
                </div>

                {/* Reverse Calculation Highlight Box */}
                <div className="flex flex-col gap-3 rounded-md border border-teal-200 bg-teal-50/70 p-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-2">
                    <Calculator className="h-4 w-4 text-teal-800 shrink-0" />
                    <div>
                      <label htmlFor="edit-direct-net" className="block font-semibold text-teal-900">
                        Direct Net Total Override (Reverse Calc: calc_sc_from_net)
                      </label>
                      <p className="text-[11px] text-teal-800">
                        Type any target Net Total — Customer SC &amp; GST auto-recalculate immediately
                      </p>
                    </div>
                  </div>
                  <input
                    id="edit-direct-net"
                    type="number"
                    step="0.01"
                    value={directNetInput}
                    onChange={(e) => handleDirectNetTotalChange(e.target.value)}
                    className="w-40 rounded-md border-2 border-teal-700 bg-white px-3 py-1.5 text-right font-mono text-sm font-bold text-slate-900"
                  />
                </div>

                <div className="grid grid-cols-4 gap-2 pt-1 text-center font-mono text-[11px]">
                  <div className="rounded bg-white p-2 border border-slate-200">
                    <div className="text-slate-500">Supp. Tot.</div>
                    <div className="font-semibold text-slate-900">{formatINR(editPreviewMetrics.suppTot)}</div>
                  </div>
                  <div className="rounded bg-white p-2 border border-slate-200">
                    <div className="text-slate-500">Taxable</div>
                    <div className="font-semibold text-slate-900">{formatINR(editPreviewMetrics.taxable)}</div>
                  </div>
                  <div className="rounded bg-white p-2 border border-slate-200">
                    <div className="text-slate-500">GST ({editingLine.gstRate}%)</div>
                    <div className="font-semibold text-slate-900">{formatINR(editPreviewMetrics.gstAmount)}</div>
                  </div>
                  <div className="rounded bg-white p-2 border border-slate-200">
                    <div className="text-slate-500">Agency Income</div>
                    <div
                      className={`font-semibold ${
                        editPreviewMetrics.income < 0 ? 'text-red-700' : 'text-emerald-700'
                      }`}
                    >
                      {formatINR(editPreviewMetrics.income)}
                    </div>
                  </div>
                </div>
                {editPreviewMetrics.income < 0 && (
                  <div className="flex items-center gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    Negative Margin Alert: Selling net before GST is below supplier cost + agent commission by{' '}
                    <strong className="font-mono">{formatINR(Math.abs(editPreviewMetrics.income))}</strong>.
                  </div>
                )}
              </div>

              {/* Service-Specific Metadata Fields */}
              <div>
                <p className="font-semibold text-slate-800">
                  Service-Specific Details ({getServiceDef(editingLine.serviceType).label})
                </p>
                <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {Object.entries(editingLine.serviceMeta).map(([k, v]) => (
                    <div key={k}>
                      <label className="block text-[11px] text-slate-500">{k}</label>
                      <input
                        value={v}
                        onChange={(e) =>
                          setEditingLine({
                            ...editingLine,
                            serviceMeta: { ...editingLine.serviceMeta, [k]: e.target.value },
                          })
                        }
                        className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1 font-mono text-xs"
                      />
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-5 py-3.5">
              <button
                type="button"
                onClick={() => setEditingLine(null)}
                className="rounded-md border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveEditedLine}
                className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800 cursor-pointer"
              >
                <Check className="h-3.5 w-3.5" />
                Save Changes &amp; Log Audit
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Batch Multi-Pax Modal */}
      {showBatchPax && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Batch Multi-Pax Clone"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <div className="w-full max-w-lg rounded-lg border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <h2 className="text-sm font-semibold text-slate-900">
                Batch Multi-Pax Continuation (Clone Package for Multiple People)
              </h2>
              <button
                type="button"
                aria-label="Close Batch Multi-Pax"
                onClick={() => setShowBatchPax(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs">
              <div>
                <label className="block font-medium text-slate-700">Source Package Row to Clone</label>
                <select
                  value={batchSourceLineId}
                  onChange={(e) => setBatchSourceLineId(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs"
                >
                  {invoice.lines.map((l, i) => (
                    <option key={l.id} value={l.id}>
                      #{i + 1} {l.packageTitle} ({l.paxName})
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-slate-700">Additional Travellers</span>
                  <button
                    type="button"
                    onClick={() =>
                      setBatchPaxRows((prev) => [
                        ...prev,
                        { name: `Pax ${prev.length + 2}`, passportNo: '' },
                      ])
                    }
                    className="inline-flex items-center gap-1 text-teal-700 font-medium cursor-pointer"
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    Add Row
                  </button>
                </div>
                {batchPaxRows.map((row, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      value={row.name}
                      onChange={(e) =>
                        setBatchPaxRows((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, name: e.target.value } : r))
                        )
                      }
                      placeholder="Traveller Name"
                      className="flex-1 rounded border border-slate-300 px-2.5 py-1.5"
                    />
                    <input
                      value={row.passportNo}
                      onChange={(e) =>
                        setBatchPaxRows((prev) =>
                          prev.map((r, i) =>
                            i === idx ? { ...r, passportNo: e.target.value } : r
                          )
                        )
                      }
                      placeholder="Passport No."
                      className="w-36 rounded border border-slate-300 px-2.5 py-1.5 font-mono"
                    />
                    {batchPaxRows.length > 1 && (
                      <button
                        type="button"
                        aria-label={`Remove batch traveller row ${idx + 1}`}
                        onClick={() =>
                          setBatchPaxRows((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-3">
              <button
                type="button"
                onClick={() => setShowBatchPax(false)}
                className="rounded-md border border-slate-200 px-3 py-1.5 text-xs text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleApplyBatchMultiPax}
                className="rounded-md bg-teal-700 px-4 py-1.5 text-xs font-medium text-white hover:bg-teal-800 cursor-pointer"
              >
                Add Travellers to Invoice
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Client-Ready PDF Invoice Viewer Modal */}
      {showHtmlPreview && (
        <PdfInvoiceViewerModal
          invoice={invoice}
          tenant={tenant}
          receipts={tenantReceipts}
          onClose={() => setShowHtmlPreview(false)}
          onDownloadHtml={handleDownloadHtmlInvoice}
          onCopyWhatsApp={handleCopyWhatsApp}
          onSendToClient={handleSendInvoiceToClient}
          notify={notify}
        />
      )}
    </div>
  );
};
