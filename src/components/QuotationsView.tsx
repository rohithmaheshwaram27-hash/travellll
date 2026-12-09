import React, { useEffect, useState } from 'react';
import { ArrowRight, CheckCircle2, Copy, Plus, Trash2 } from 'lucide-react';
import type {
  AppState,
  Booking,
  Lead,
  Quotation,
  QuoteLineItem,
  QuoteStatus,
  ServiceType,
  VisaCase,
} from '../types/domain';
import {
  calcLineItem,
  formatINR,
  getServiceDef,
  isInterStateGST,
  SERVICES_CATALOG,
} from '../lib/accounting';
import { canPerform } from '../lib/rbac';
import { isDateOrderValid, nextSequenceCode } from '../lib/validation';
import { todayISO, uid } from '../store/useAppStore';

interface QuotationsViewProps {
  state: AppState;
  setState: React.Dispatch<React.SetStateAction<AppState>>;
  appendAudit: (
    prev: AppState,
    module: string,
    action: string,
    targetRef: string,
    details: string
  ) => AppState['auditLogs'];
  notify: (msg: string, tone?: 'success' | 'error' | 'info' | 'warning') => void;
  draftFromLead: Lead | null;
  clearDraftFromLead: () => void;
  onNavigate: (tab: string) => void;
}

export const QuotationsView: React.FC<QuotationsViewProps> = ({
  state,
  setState,
  appendAudit,
  notify,
  draftFromLead,
  clearDraftFromLead,
  onNavigate,
}) => {
  const canWrite = canPerform(state.activeRole, 'quotes:write');
  const activeTenant = state.tenants.find((t) => t.id === state.activeTenantId);
  const isSuspended = activeTenant?.status === 'Suspended';
  const tenantQuotes = state.quotations.filter((q) => q.tenantId === state.activeTenantId);
  const tenantCustomers = state.customers.filter((c) => c.tenantId === state.activeTenantId);
  const tenantSuppliers = state.suppliers.filter((s) => s.tenantId === state.activeTenantId);

  const [showBuilder, setShowBuilder] = useState(false);
  const [customerId, setCustomerId] = useState(tenantCustomers[0]?.id ?? '');
  const [leadId, setLeadId] = useState<string | undefined>(undefined);
  const [destination, setDestination] = useState('');
  const [travelDate, setTravelDate] = useState('2026-12-28');
  const [validUntil, setValidUntil] = useState('2026-12-20');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<QuoteLineItem[]>([]);

  useEffect(() => {
    if (!tenantCustomers.some((c) => c.id === customerId)) {
      setCustomerId(tenantCustomers[0]?.id ?? '');
    }
  }, [state.activeTenantId, tenantCustomers, customerId]);

  // If navigated via "Create Quote" from a Lead, pre-populate the quotation builder
  useEffect(() => {
    if (!draftFromLead) return;
    const matchedCust = tenantCustomers.find(
      (c) =>
        c.name.toLowerCase() === draftFromLead.name.toLowerCase() ||
        c.phone === draftFromLead.phone
    );
    setShowBuilder(true);
    setLeadId(draftFromLead.id);
    setCustomerId(matchedCust?.id ?? tenantCustomers[0]?.id ?? '');
    setDestination(draftFromLead.destination);
    setTravelDate(draftFromLead.travelDate);
    setNotes(`Generated from Lead ${draftFromLead.leadCode}. ${draftFromLead.notes}`);

    const defaultSup = tenantSuppliers[0];
    const generatedLines: QuoteLineItem[] = draftFromLead.services.map((svcId) => {
      const def = getServiceDef(svcId);
      const baseCost = svcId === 'flight' ? 28000 : svcId === 'hotel' ? 35000 : svcId === 'tour_package' ? 42000 : 7500;
      const customerSc = svcId === 'flight' ? 2000 : svcId === 'tour_package' ? 4500 : 1800;
      return {
        id: uid('ql'),
        serviceType: svcId,
        title: `${draftFromLead.destination} — ${def.label}`,
        paxName: draftFromLead.travellers.map((t) => t.name).join(', ') || draftFromLead.name,
        supplierId: defaultSup?.id ?? 'sup-1',
        supplierName: defaultSup?.name ?? 'Default Supplier',
        baseCost,
        supplierSc: 300,
        customerSc,
        discount: 0,
        qty: Math.max(1, draftFromLead.paxCount),
        taxMode: def.defaultTaxMode,
        gstRate: def.defaultGstRate,
      };
    });
    setLines(generatedLines);
    clearDraftFromLead();
  }, [draftFromLead, tenantCustomers, tenantSuppliers, clearDraftFromLead]);

  const addServiceLine = (svcId: ServiceType) => {
    const def = getServiceDef(svcId);
    const defaultSup = tenantSuppliers[0];
    const cust = tenantCustomers.find((c) => c.id === customerId);
    setLines((prev) => [
      ...prev,
      {
        id: uid('ql'),
        serviceType: svcId,
        title: `${destination || 'Travel'} — ${def.label}`,
        paxName: cust?.travellers.map((t) => t.name).join(', ') || cust?.name || 'Pax 1',
        supplierId: defaultSup?.id ?? 'sup-1',
        supplierName: defaultSup?.name ?? 'Supplier',
        baseCost: svcId === 'flight' ? 25000 : svcId === 'hotel' ? 32000 : 6500,
        supplierSc: 0,
        customerSc: 2000,
        discount: 0,
        qty: 1,
        taxMode: def.defaultTaxMode,
        gstRate: def.defaultGstRate,
      },
    ]);
  };

  const computeQuoteSummary = (quoteLines: QuoteLineItem[], interState = false) => {
    return quoteLines.reduce(
      (acc, l) => {
        const m = calcLineItem(
          { ...l, chargesOnTotal: 0, roundOff: 0, agentComm: 0 },
          interState
        );
        return {
          supp: acc.supp + m.suppTot,
          gst: acc.gst + m.gstAmount,
          net: acc.net + m.netTotal,
          margin: acc.margin + m.income,
        };
      },
      { supp: 0, gst: 0, net: 0, margin: 0 }
    );
  };

  const handleSaveQuote = (e: React.FormEvent) => {
    e.preventDefault();
    if (isSuspended) {
      notify('Tenant is suspended. Reactivate in Settings before creating quotations.', 'error');
      return;
    }
    if (!canWrite) {
      notify(`Role "${state.activeRole}" cannot create quotations.`, 'error');
      return;
    }
    const cust = tenantCustomers.find((c) => c.id === customerId);
    if (!cust || !destination.trim() || lines.length === 0) {
      notify('Select a customer, destination, and at least one service line.', 'error');
      return;
    }
    if (validUntil && !isDateOrderValid(todayISO(), validUntil, true)) {
      notify('Warning: Quote valid-until date is earlier than today.', 'warning');
    }

    const quoteNo = nextSequenceCode(
      state.quotations.map((q) => q.quoteNo),
      'QT-2026-',
      301,
      4
    );
    const newQuote: Quotation = {
      id: uid('qt'),
      tenantId: state.activeTenantId,
      quoteNo,
      version: 1,
      leadId,
      customerId: cust.id,
      customerName: cust.name,
      destination: destination.trim(),
      travelDate,
      validUntil: validUntil || '2026-12-20',
      status: 'Sent',
      staffRef: state.activeUserName,
      notes: notes.trim(),
      lines,
      createdAt: todayISO(),
    };

    setState((prev) => ({
      ...prev,
      quotations: [newQuote, ...prev.quotations],
      leads: leadId
        ? prev.leads.map((l) => (l.id === leadId ? { ...l, stage: 'Quote Sent' } : l))
        : prev.leads,
      auditLogs: appendAudit(
        prev,
        'Sales / Quotations',
        'QUOTATION_CREATED',
        quoteNo,
        `Created v1 quotation ${quoteNo} for ${cust.name} (${lines.length} services).`
      ),
    }));

    setShowBuilder(false);
    setLines([]);
    setDestination('');
    setNotes('');
    setLeadId(undefined);
    notify(`Quotation ${quoteNo} v1 saved & marked Sent.`, 'success');
  };

  const createRevisedVersion = (q: Quotation) => {
    if (!canWrite) {
      notify('Insufficient permission to revise quotations.', 'error');
      return;
    }
    const maxVersionForQuote = tenantQuotes
      .filter((item) => item.quoteNo === q.quoteNo)
      .reduce((max, item) => Math.max(max, item.version), q.version);
    const nextVersion = maxVersionForQuote + 1;
    const revised: Quotation = {
      ...q,
      id: uid('qt'),
      version: nextVersion,
      status: 'Revised',
      convertedBookingId: undefined,
      createdAt: todayISO(),
      notes: `${q.notes} (Revised v${nextVersion})`,
    };
    setState((prev) => ({
      ...prev,
      quotations: [revised, ...prev.quotations],
      auditLogs: appendAudit(
        prev,
        'Sales / Quotations',
        'QUOTATION_REVISED',
        `${q.quoteNo} v${nextVersion}`,
        `Created revised version v${nextVersion} preserving v${q.version} history.`
      ),
    }));
    notify(`Created ${q.quoteNo} v${nextVersion} (prior versions preserved).`, 'success');
  };

  const convertQuoteToBooking = (q: Quotation) => {
    if (isSuspended) {
      notify('Tenant is suspended. Reactivate in Settings before converting quotes.', 'error');
      return;
    }
    if (!canWrite && !canPerform(state.activeRole, 'ops:write')) {
      notify('Insufficient permission to convert quotation to booking.', 'error');
      return;
    }
    if (q.convertedBookingId) {
      notify('This quotation version is already converted to a booking.', 'warning');
      return;
    }
    const siblingConverted = tenantQuotes.find(
      (item) => item.quoteNo === q.quoteNo && item.convertedBookingId
    );
    if (siblingConverted) {
      notify(
        `${q.quoteNo} v${siblingConverted.version} is already converted to a booking. Duplicate conversion blocked.`,
        'warning'
      );
      return;
    }
    if (q.lines.length === 0) {
      notify('Cannot convert a quotation with 0 service lines to a booking.', 'error');
      return;
    }

    const cust = state.customers.find((c) => c.id === q.customerId);
    const linkedLead = state.leads.find((l) => l.id === q.leadId);

    const travellersList =
      linkedLead?.travellers && linkedLead.travellers.length > 0
        ? linkedLead.travellers.map((t) => ({ name: t.name, passportNo: t.passportNo || 'PENDING' }))
        : cust?.travellers.map((t) => ({ name: t.name, passportNo: t.passportNo })) ?? [
            { name: q.customerName, passportNo: 'PENDING' },
          ];

    const destCode = q.destination.replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase() || 'TRV';
    const bookingRef = nextSequenceCode(
      state.bookings.map((b) => b.bookingRef),
      'BK-2026-',
      416,
      4
    );
    const groupCode = `GRP-2026-${destCode}${bookingRef.slice(-2)}`;
    const bookingId = uid('bk');

    const uniqueServices = Array.from(new Set(q.lines.map((l) => l.serviceType)));

    const newBooking: Booking = {
      id: bookingId,
      tenantId: state.activeTenantId,
      bookingRef,
      groupCode,
      quoteId: q.id,
      quoteVersion: q.version,
      customerId: q.customerId,
      customerName: q.customerName,
      destination: q.destination,
      travelDate: q.travelDate,
      returnDate: q.travelDate,
      services: uniqueServices,
      travellers: travellersList,
      bookingStatus: 'Confirmed',
      tripStatus: 'Pre-Trip',
      owner: state.activeUserName,
      deliveries: [],
      createdAt: todayISO(),
    };

    // If quote includes Visa or US Visa Appointment, auto-create per-traveller Visa Cases
    const newVisaCases: VisaCase[] = [];
    if (uniqueServices.includes('visa') || uniqueServices.includes('us_visa_appt')) {
      const existingVisaCodes = state.visaCases.map((v) => v.caseNo);
      travellersList.forEach((tr) => {
        const nextCaseNo = nextSequenceCode(existingVisaCodes, 'VS-2026-', 94, 3);
        existingVisaCodes.push(nextCaseNo);
        newVisaCases.push({
          id: uid('vc'),
          tenantId: state.activeTenantId,
          caseNo: nextCaseNo,
          bookingId,
          bookingRef,
          customerId: q.customerId,
          travellerName: tr.name,
          passportNo: tr.passportNo,
          country: q.destination,
          visaType: uniqueServices.includes('us_visa_appt') ? 'US B1/B2' : 'Tourist Visa',
          entryType: 'Single',
          processingTier: 'Normal',
          travelDate: q.travelDate,
          applicationRef: 'PENDING-FILING',
          embassyFee: 7500,
          stage: 'Documents Pending',
          externalDecision: 'Pending',
          owner: state.activeUserName,
          checklist: [
            { id: uid('chk'), label: 'Passport Front & Back Scan (6m validity)', required: true, received: false },
            { id: uid('chk'), label: 'Compliant Visa Photo (Photo Studio Approved)', required: true, received: false },
            { id: uid('chk'), label: 'Flight & Hotel Reservation / Hold PNR', required: true, received: false },
          ],
        });
      });
    }

    setState((prev) => ({
      ...prev,
      quotations: prev.quotations.map((item) =>
        item.id === q.id
          ? { ...item, status: 'Accepted' as QuoteStatus, convertedBookingId: bookingId }
          : item
      ),
      leads: q.leadId
        ? prev.leads.map((l) => (l.id === q.leadId ? { ...l, stage: 'Won' } : l))
        : prev.leads,
      bookings: [newBooking, ...prev.bookings],
      visaCases: [...newVisaCases, ...prev.visaCases],
      auditLogs: appendAudit(
        prev,
        'Sales / Quotations',
        'QUOTE_CONVERTED_TO_BOOKING',
        bookingRef,
        `Converted ${q.quoteNo} v${q.version} to Booking ${bookingRef} (Group Code: ${groupCode}) with ${travellersList.length} travellers.`
      ),
    }));

    notify(
      `Converted ${q.quoteNo} → Booking ${bookingRef} · Group Code ${groupCode}!`,
      'success'
    );
    onNavigate('bookings');
  };

  const draftCust = tenantCustomers.find((c) => c.id === customerId);
  const draftInterState = isInterStateGST(
    activeTenant?.stateCode ?? '36',
    draftCust?.stateCode ?? activeTenant?.stateCode ?? '36'
  );
  const draftSummary = computeQuoteSummary(lines, draftInterState);

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Stage 2: Sales &amp; Quotations · Quotation Always Precedes Booking &amp; Ticketing
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">
            Quotations &amp; Margin Builder
          </h1>
        </div>
        <button
          type="button"
          disabled={!canWrite}
          onClick={() => {
            setShowBuilder((v) => !v);
            if (!showBuilder && lines.length === 0) addServiceLine('visa');
          }}
          className="inline-flex items-center gap-2 rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="h-4 w-4" />
          {showBuilder ? 'Close Quote Builder' : 'New Quotation'}
        </button>
      </div>

      {/* Quotation Builder */}
      {showBuilder && (
        <form
          noValidate
          onSubmit={handleSaveQuote}
          className="rounded-lg border border-slate-200 bg-white p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <h2 className="text-sm font-semibold text-slate-900">
              Multi-Service Quotation Builder ({draftInterState ? 'Inter-State IGST' : 'Intra-State CGST+SGST'})
            </h2>
            <span
              className={`text-xs font-mono tabular-nums ${
                draftSummary.margin < 0 ? 'font-bold text-red-700' : 'text-emerald-700'
              }`}
            >
              Est. Margin: {formatINR(draftSummary.margin)} · Selling Total: {formatINR(draftSummary.net)}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <div>
              <label htmlFor="qt-customer" className="block text-xs font-medium text-slate-700">
                Customer *
              </label>
              <select
                id="qt-customer"
                value={customerId}
                onChange={(e) => setCustomerId(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                {tenantCustomers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.travellers.length} Pax)
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="qt-dest" className="block text-xs font-medium text-slate-700">
                Destination *
              </label>
              <input
                id="qt-dest"
                value={destination}
                onChange={(e) => setDestination(e.target.value)}
                placeholder="e.g., Bali / Dubai / Schengen"
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="qt-date" className="block text-xs font-medium text-slate-700">
                Travel Date
              </label>
              <input
                id="qt-date"
                type="date"
                value={travelDate}
                onChange={(e) => setTravelDate(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label htmlFor="qt-valid" className="block text-xs font-medium text-slate-700">
                Valid Until
              </label>
              <input
                id="qt-valid"
                type="date"
                value={validUntil}
                onChange={(e) => setValidUntil(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </div>
          </div>

          <div>
            <p className="text-xs font-medium text-slate-700">Add Any of the 9 Services to Quote:</p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {SERVICES_CATALOG.map((svc) => (
                <button
                  key={svc.id}
                  type="button"
                  onClick={() => addServiceLine(svc.id)}
                  className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:border-teal-600 hover:bg-teal-50 hover:text-teal-800 cursor-pointer"
                >
                  + {svc.shortLabel}
                </button>
              ))}
            </div>
          </div>

          {lines.length > 0 && (
            <div className="overflow-x-auto rounded-md border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <th className="px-3 py-2">Service &amp; Title</th>
                    <th className="px-3 py-2">Qty</th>
                    <th className="px-3 py-2">Base Cost (₹)</th>
                    <th className="px-3 py-2">Markup/SC (₹)</th>
                    <th className="px-3 py-2">Tax</th>
                    <th className="px-3 py-2 text-right">Selling Net</th>
                    <th className="px-3 py-2 text-right">Remove</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {lines.map((line) => {
                    const m = calcLineItem(
                      { ...line, chargesOnTotal: 0, roundOff: 0, agentComm: 0 },
                      false
                    );
                    return (
                      <tr key={line.id}>
                        <td className="px-3 py-2">
                          <input
                            aria-label="Quote line title"
                            value={line.title}
                            onChange={(e) =>
                              setLines((prev) =>
                                prev.map((l) =>
                                  l.id === line.id ? { ...l, title: e.target.value } : l
                                )
                              )
                            }
                            className="w-full rounded border border-slate-200 px-2 py-1 text-xs"
                          />
                        </td>
                        <td className="px-3 py-2 w-16">
                          <input
                            aria-label="Quantity"
                            type="number"
                            min={1}
                            value={line.qty}
                            onChange={(e) =>
                              setLines((prev) =>
                                prev.map((l) =>
                                  l.id === line.id ? { ...l, qty: Number(e.target.value) || 1 } : l
                                )
                              )
                            }
                            className="w-14 rounded border border-slate-200 px-2 py-1 font-mono text-xs"
                          />
                        </td>
                        <td className="px-3 py-2 w-28">
                          <input
                            aria-label="Base Cost"
                            type="number"
                            min={0}
                            value={line.baseCost}
                            onChange={(e) =>
                              setLines((prev) =>
                                prev.map((l) =>
                                  l.id === line.id
                                    ? { ...l, baseCost: Math.max(0, Number(e.target.value) || 0) }
                                    : l
                                )
                              )
                            }
                            className="w-24 rounded border border-slate-200 px-2 py-1 font-mono text-xs"
                          />
                        </td>
                        <td className="px-3 py-2 w-28">
                          <input
                            aria-label="Customer Service Charge"
                            type="number"
                            value={line.customerSc}
                            onChange={(e) =>
                              setLines((prev) =>
                                prev.map((l) =>
                                  l.id === line.id
                                    ? { ...l, customerSc: Number(e.target.value) || 0 }
                                    : l
                                )
                              )
                            }
                            className="w-24 rounded border border-slate-200 px-2 py-1 font-mono text-xs"
                          />
                        </td>
                        <td className="px-3 py-2 font-mono text-slate-600">
                          {line.taxMode} · {line.gstRate}%
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums text-slate-900">
                          {formatINR(m.netTotal)}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <button
                            type="button"
                            aria-label={`Remove ${line.title}`}
                            onClick={() => setLines((prev) => prev.filter((l) => l.id !== line.id))}
                            className="text-slate-400 hover:text-red-600 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5 inline" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <div className="flex items-center justify-between pt-2">
            <input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Quote validity, payment schedule & inclusions note..."
              className="flex-1 mr-4 rounded-md border border-slate-300 px-3 py-2 text-xs"
            />
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowBuilder(false)}
                className="rounded-md border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-md bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800 cursor-pointer"
              >
                Save &amp; Send Quotation
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Existing Quotations List */}
      <div className="space-y-4">
        {tenantQuotes.map((q) => {
          const qCust = state.customers.find((c) => c.id === q.customerId);
          const qInter = isInterStateGST(
            activeTenant?.stateCode ?? '36',
            qCust?.stateCode ?? activeTenant?.stateCode ?? '36'
          );
          const sum = computeQuoteSummary(q.lines, qInter);
          const maxVerForNo = tenantQuotes
            .filter((item) => item.quoteNo === q.quoteNo)
            .reduce((m, item) => Math.max(m, item.version), q.version);
          const siblingConverted = tenantQuotes.find(
            (item) => item.quoteNo === q.quoteNo && item.convertedBookingId && item.id !== q.id
          );
          return (
            <div key={q.id} className="rounded-lg border border-slate-200 bg-white">
              <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-semibold text-slate-900">
                      {q.quoteNo} · v{q.version}
                    </span>
                    <span className="text-xs text-slate-400">·</span>
                    <span className="text-sm font-semibold text-slate-800">{q.customerName}</span>
                    <span className="text-xs text-slate-400">·</span>
                    {q.convertedBookingId ? (
                      <span className="text-xs font-semibold text-emerald-700">{q.status}</span>
                    ) : (
                      <select
                        aria-label={`Status for ${q.quoteNo} v${q.version}`}
                        value={q.status}
                        disabled={!canWrite}
                        onChange={(e) => {
                          const nextStatus = e.target.value as QuoteStatus;
                          setState((prev) => ({
                            ...prev,
                            quotations: prev.quotations.map((item) =>
                              item.id === q.id ? { ...item, status: nextStatus } : item
                            ),
                            auditLogs: appendAudit(
                              prev,
                              'Sales / Quotations',
                              'QUOTATION_STATUS_UPDATED',
                              `${q.quoteNo} v${q.version}`,
                              `Updated ${q.quoteNo} v${q.version} status to ${nextStatus}.`
                            ),
                          }));
                          notify(`${q.quoteNo} v${q.version} marked ${nextStatus}.`, 'info');
                        }}
                        className="rounded border border-slate-200 bg-white px-2 py-0.5 text-xs font-semibold text-teal-800 disabled:opacity-60"
                      >
                        {(['Draft', 'Sent', 'Revised', 'Accepted', 'Rejected', 'Expired'] as QuoteStatus[]).map(
                          (st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          )
                        )}
                      </select>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    {q.destination} · Travel {q.travelDate} · Valid until {q.validUntil} ·{' '}
                    {qInter ? 'Inter-State IGST' : 'Intra-State CGST+SGST'} · Staff: {q.staffRef}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={!canWrite}
                    onClick={() => createRevisedVersion(q)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    Revise v{maxVerForNo + 1}
                  </button>
                  {q.convertedBookingId ? (
                    <button
                      type="button"
                      onClick={() => onNavigate('bookings')}
                      className="inline-flex items-center gap-1.5 rounded-md bg-emerald-50 border border-emerald-200 px-3 py-1.5 text-xs font-medium text-emerald-800 cursor-pointer"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Converted to Booking
                    </button>
                  ) : siblingConverted ? (
                    <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-500">
                      Superseded (v{siblingConverted.version} Converted)
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={!canWrite && !canPerform(state.activeRole, 'ops:write')}
                      onClick={() => convertQuoteToBooking(q)}
                      className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-40 cursor-pointer"
                    >
                      Convert Quote to Booking
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-100 bg-slate-50/50 text-slate-500">
                      <th className="px-5 py-2 font-medium">Service Package</th>
                      <th className="px-5 py-2 font-medium">Travellers</th>
                      <th className="px-5 py-2 text-right font-medium">Supplier Cost</th>
                      <th className="px-5 py-2 text-right font-medium">Markup / SC</th>
                      <th className="px-5 py-2 text-right font-medium">GST</th>
                      <th className="px-5 py-2 text-right font-medium">Selling Price</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {q.lines.map((l) => {
                      const m = calcLineItem(
                        { ...l, chargesOnTotal: 0, roundOff: 0, agentComm: 0 },
                        false
                      );
                      return (
                        <tr key={l.id}>
                          <td className="px-5 py-2.5 font-medium text-slate-900">
                            {l.title}{' '}
                            <span className="font-normal text-slate-400">
                              ({getServiceDef(l.serviceType).shortLabel} × {l.qty})
                            </span>
                          </td>
                          <td className="px-5 py-2.5 text-slate-600">{l.paxName}</td>
                          <td className="px-5 py-2.5 text-right font-mono tabular-nums text-slate-600">
                            {formatINR(m.suppTot)}
                          </td>
                          <td className="px-5 py-2.5 text-right font-mono tabular-nums text-emerald-700">
                            {formatINR(m.income)}
                          </td>
                          <td className="px-5 py-2.5 text-right font-mono tabular-nums text-slate-600">
                            {formatINR(m.gstAmount)}
                          </td>
                          <td className="px-5 py-2.5 text-right font-mono tabular-nums font-semibold text-slate-900">
                            {formatINR(m.netTotal)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="bg-slate-50 font-semibold text-slate-900">
                      <td colSpan={2} className="px-5 py-2.5">
                        Total Quotation Value ({q.lines.length} service lines)
                      </td>
                      <td className="px-5 py-2.5 text-right font-mono tabular-nums">
                        {formatINR(sum.supp)}
                      </td>
                      <td className="px-5 py-2.5 text-right font-mono tabular-nums text-emerald-700">
                        {formatINR(sum.margin)}
                      </td>
                      <td className="px-5 py-2.5 text-right font-mono tabular-nums">
                        {formatINR(sum.gst)}
                      </td>
                      <td className="px-5 py-2.5 text-right font-mono tabular-nums text-teal-800">
                        {formatINR(sum.net)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
