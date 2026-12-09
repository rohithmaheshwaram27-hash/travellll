import React, { useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  CheckCircle2,
  Download,
  FileCheck2,
  Paperclip,
  Plane,
  ScanText,
  Send,
  ShieldAlert,
} from 'lucide-react';
import type {
  AppState,
  Booking,
  BookingStatus,
  DeliveryDocument,
  FlightServiceRecord,
  FlightStatus,
  PhotoStudioJob,
  TripStatus,
  VisaStage,
} from '../types/domain';
import {
  calcFlightCancellation,
  formatINR,
  getServiceDef,
} from '../lib/accounting';
import { canPerform } from '../lib/rbac';
import {
  checkDuplicateTicket,
  isValid13DigitTicket,
  isValidPNR,
  nextSequenceCode,
} from '../lib/validation';
import { nowTimestamp, todayISO, uid } from '../store/useAppStore';

interface OpsProps {
  state: AppState;
  setState: React.Dispatch<React.SetStateAction<AppState>>;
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
  onNavigate: (tab: string) => void;
  onCreateInvoiceFromBooking?: (bk: Booking) => void;
}

const BOOKING_STATUSES: BookingStatus[] = [
  'Created',
  'Awaiting Payment/Approval',
  'Confirmed',
  'In Service',
  'Completed',
  'Cancelled',
];

const TRIP_STATUSES: TripStatus[] = [
  'Pre-Trip',
  'Travel Ready',
  'Departed',
  'In Progress',
  'Returned',
  'Completed',
];

const VISA_STAGES: VisaStage[] = [
  'Enquiry',
  'Documents Pending',
  'Under Review',
  'Ready for Submission',
  'Appointment',
  'Submitted',
  'Under Processing',
  'Decision Received',
  'Passport Returned',
  'Closed',
];

export const BookingsDeliveryView: React.FC<OpsProps> = ({
  state,
  setState,
  appendAudit,
  notify,
  onNavigate,
  onCreateInvoiceFromBooking,
}) => {
  const canWrite = canPerform(state.activeRole, 'ops:write');
  const activeTenant = state.tenants.find((t) => t.id === state.activeTenantId);
  const isSuspended = activeTenant?.status === 'Suspended';
  const bookings = state.bookings.filter((b) => b.tenantId === state.activeTenantId);
  const [deliverBookingId, setDeliverBookingId] = useState<string>('');
  const [docTraveller, setDocTraveller] = useState('');
  const [docType, setDocType] = useState<DeliveryDocument['docType']>('E-Ticket');
  const [docFile, setDocFile] = useState('');
  const [docChannel, setDocChannel] = useState<DeliveryDocument['channel']>('WhatsApp');

  const handleAttachDelivery = (bookingId: string, bookingRef: string) => {
    if (isSuspended) {
      notify('Tenant is suspended. Reactivate in Settings before delivering documents.', 'error');
      return;
    }
    if (!canWrite) {
      notify('Insufficient permission to deliver documents.', 'error');
      return;
    }
    if (!docTraveller || !docFile.trim()) {
      notify('Select traveller and enter document file name.', 'error');
      return;
    }
    const newDel: DeliveryDocument = {
      id: uid('del'),
      travellerName: docTraveller,
      docType,
      fileName: docFile.trim(),
      channel: docChannel,
      deliveredAt: nowTimestamp(),
      acknowledged: false,
    };

    setState((prev) => ({
      ...prev,
      bookings: prev.bookings.map((b) =>
        b.id === bookingId ? { ...b, deliveries: [newDel, ...b.deliveries] } : b
      ),
      auditLogs: appendAudit(
        prev,
        'Operations / Delivery',
        'DOCUMENT_DELIVERED',
        bookingRef,
        `Delivered ${docType} (${newDel.fileName}) strictly linked to ${docTraveller} via ${docChannel}.`
      ),
    }));
    setDeliverBookingId('');
    setDocFile('');
    notify(`Delivered ${docType} linked to ${docTraveller} (${bookingRef}).`, 'success');
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Stage 3: Bookings &amp; Customer Delivery · Separate Booking &amp; Trip Statuses · Traveller-Linked Docs
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">
            Bookings &amp; Document Delivery
          </h1>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('invoices')}
          className="inline-flex items-center gap-2 rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800 whitespace-nowrap shrink-0 cursor-pointer"
        >
          Open Billing &amp; Invoices
        </button>
      </div>

      <div className="space-y-4">
        {bookings.map((bk) => (
          <div key={bk.id} className="rounded-lg border border-slate-200 bg-white">
            <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-sm font-bold text-teal-800">{bk.bookingRef}</span>
                  <span className="text-xs text-slate-400">·</span>
                  <span className="font-mono text-xs font-semibold text-slate-700">
                    Group: {bk.groupCode}
                  </span>
                  <span className="text-xs text-slate-400">·</span>
                  <span className="text-sm font-semibold text-slate-900">{bk.customerName}</span>
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  {bk.destination} · Travel {bk.travelDate} · Services:{' '}
                  {bk.services.map((s) => getServiceDef(s).shortLabel).join(', ')}
                </p>
                <p className="mt-0.5 text-xs text-slate-500">
                  Travellers:{' '}
                  {bk.travellers.map((t) => `${t.name} (${t.passportNo})`).join(' · ')}
                </p>
              </div>

              {/* Independent Booking Status vs Trip Status selectors */}
              <div className="flex flex-wrap items-center gap-3">
                <div>
                  <label className="block text-[11px] text-slate-500">Booking Status</label>
                  <select
                    aria-label={`Booking status for ${bk.bookingRef}`}
                    value={bk.bookingStatus}
                    disabled={!canWrite}
                    onChange={(e) => {
                      const nextStatus = e.target.value as BookingStatus;
                      setState((prev) => ({
                        ...prev,
                        bookings: prev.bookings.map((b) =>
                          b.id === bk.id ? { ...b, bookingStatus: nextStatus } : b
                        ),
                        auditLogs: appendAudit(
                          prev,
                          'Operations / Bookings',
                          'BOOKING_STATUS_CHANGED',
                          bk.bookingRef,
                          `Updated Booking Status for ${bk.bookingRef} to ${nextStatus}.`
                        ),
                      }));
                      notify(
                        nextStatus === 'Cancelled'
                          ? `Booking ${bk.bookingRef} marked Cancelled — review linked Flights & Invoices for refunds or credit notes.`
                          : `Booking ${bk.bookingRef} status updated to "${nextStatus}".`,
                        nextStatus === 'Cancelled' ? 'warning' : 'info'
                      );
                    }}
                    className="mt-0.5 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-800"
                  >
                    {BOOKING_STATUSES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500">Trip Delivery Status</label>
                  <select
                    aria-label={`Trip status for ${bk.bookingRef}`}
                    value={bk.tripStatus}
                    disabled={!canWrite}
                    onChange={(e) => {
                      const nextTrip = e.target.value as TripStatus;
                      setState((prev) => ({
                        ...prev,
                        bookings: prev.bookings.map((b) =>
                          b.id === bk.id ? { ...b, tripStatus: nextTrip } : b
                        ),
                        auditLogs: appendAudit(
                          prev,
                          'Operations / Delivery',
                          'TRIP_STATUS_CHANGED',
                          bk.bookingRef,
                          `Updated Trip Delivery Status for ${bk.bookingRef} to ${nextTrip}.`
                        ),
                      }));
                      notify(`Trip status for ${bk.bookingRef} updated to "${nextTrip}".`, 'info');
                    }}
                    className="mt-0.5 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-800"
                  >
                    {TRIP_STATUSES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="button"
                  disabled={!canWrite}
                  onClick={() => {
                    setDeliverBookingId(deliverBookingId === bk.id ? '' : bk.id);
                    setDocTraveller(bk.travellers[0]?.name ?? bk.customerName);
                  }}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-md border border-teal-200 bg-teal-50 px-3 py-1.5 text-xs font-medium text-teal-800 hover:bg-teal-100 disabled:opacity-40 cursor-pointer"
                >
                  <Send className="h-3.5 w-3.5" />
                  Deliver Voucher / Doc
                </button>
                {onCreateInvoiceFromBooking && (
                  <button
                    type="button"
                    disabled={!canPerform(state.activeRole, 'finance:write')}
                    onClick={() => onCreateInvoiceFromBooking(bk)}
                    className="mt-4 inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-40 cursor-pointer"
                  >
                    Generate / Open Invoice
                  </button>
                )}
              </div>
            </div>

            {deliverBookingId === bk.id && (
              <div className="border-b border-slate-200 bg-slate-50 px-5 py-3">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-5">
                  <select
                    aria-label="Target Traveller"
                    value={docTraveller}
                    onChange={(e) => setDocTraveller(e.target.value)}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  >
                    {bk.travellers.map((t, idx) => (
                      <option key={`${t.name}-${idx}`} value={t.name}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Document Type"
                    value={docType}
                    onChange={(e) => setDocType(e.target.value as DeliveryDocument['docType'])}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  >
                    {[
                      'E-Ticket',
                      'Hotel Voucher',
                      'Visa Copy',
                      'Itinerary',
                      'Payment Receipt',
                      'Insurance Policy',
                      'Attestation POD',
                    ].map((dt) => (
                      <option key={dt} value={dt}>
                        {dt}
                      </option>
                    ))}
                  </select>
                  <input
                    value={docFile}
                    onChange={(e) => setDocFile(e.target.value)}
                    placeholder="e.g. UAE_eVisa_Sunita.pdf"
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-2"
                  />
                  <div className="flex gap-2">
                    <select
                      aria-label="Delivery Channel"
                      value={docChannel}
                      onChange={(e) =>
                        setDocChannel(e.target.value as DeliveryDocument['channel'])
                      }
                      className="rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs"
                    >
                      <option value="WhatsApp">WhatsApp</option>
                      <option value="Email">Email</option>
                      <option value="Manual Handover">Manual</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => handleAttachDelivery(bk.id, bk.bookingRef)}
                      className="rounded-md bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800 whitespace-nowrap cursor-pointer"
                    >
                      Send
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Booking & Traveller-Linked Documents Table */}
            <div className="px-5 py-3">
              <p className="text-xs font-medium text-slate-500">
                Traveller-Linked Delivery History ({bk.deliveries.length} files attached to {bk.bookingRef})
              </p>
              {bk.deliveries.length > 0 ? (
                <div className="mt-2 divide-y divide-slate-100">
                  {bk.deliveries.map((d) => (
                    <div
                      key={d.id}
                      className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs"
                    >
                      <div className="flex items-center gap-2">
                        <Paperclip className="h-3.5 w-3.5 text-slate-400" />
                        <span className="font-semibold text-slate-800">{d.docType}</span>
                        <span className="text-slate-400">·</span>
                        <span className="font-mono text-slate-700">{d.fileName}</span>
                        <span className="text-slate-400">·</span>
                        <span className="text-slate-600">Pax: {d.travellerName}</span>
                      </div>
                      <div className="flex items-center gap-3 text-slate-500">
                        <span>{d.channel}</span>
                        <span className="font-mono">{d.deliveredAt}</span>
                        <button
                          type="button"
                          disabled={!canWrite}
                          onClick={() => {
                            const nextAck = !d.acknowledged;
                            setState((prev) => ({
                              ...prev,
                              bookings: prev.bookings.map((b) =>
                                b.id === bk.id
                                  ? {
                                      ...b,
                                      deliveries: b.deliveries.map((item) =>
                                        item.id === d.id
                                          ? { ...item, acknowledged: nextAck }
                                          : item
                                      ),
                                    }
                                  : b
                              ),
                              auditLogs: appendAudit(
                                prev,
                                'Operations / Delivery',
                                'DOC_ACK_UPDATED',
                                bk.bookingRef,
                                `${nextAck ? 'Confirmed' : 'Reopened'} customer acknowledgement for ${d.fileName} (${d.travellerName}).`
                              ),
                            }));
                            notify(
                              nextAck
                                ? `Customer acknowledgement recorded for ${d.fileName} (${d.travellerName}).`
                                : `Marked ${d.fileName} as awaiting acknowledgement.`,
                              nextAck ? 'success' : 'info'
                            );
                          }}
                          className={`font-medium cursor-pointer ${
                            d.acknowledged ? 'text-emerald-700' : 'text-amber-700 underline'
                          }`}
                        >
                          {d.acknowledged ? 'Customer Acknowledged' : 'Mark Acknowledged'}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="mt-1.5 text-xs text-slate-400">
                  No vouchers delivered yet. Click "Deliver Voucher / Doc" to attach traveller-specific files.
                </p>
              )}
            </div>
          </div>
        ))}
        {bookings.length === 0 && (
          <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
            No bookings exist for this tenant yet. Convert an approved Quotation in Stage 2 to create a linked booking.
          </div>
        )}
      </div>
    </div>
  );
};

export const VisaCasesView: React.FC<OpsProps> = ({ state, setState, appendAudit, notify }) => {
  const canWrite = canPerform(state.activeRole, 'visa:write');
  const activeTenant = state.tenants.find((t) => t.id === state.activeTenantId);
  const isSuspended = activeTenant?.status === 'Suspended';
  const visaCases = state.visaCases.filter((v) => v.tenantId === state.activeTenantId);
  const [selectedCaseId, setSelectedCaseId] = useState<string>(visaCases[0]?.id ?? '');
  const activeCase = visaCases.find((v) => v.id === selectedCaseId) ?? visaCases[0];

  const updateStage = (vc: typeof visaCases[number], stage: VisaStage) => {
    if (isSuspended) {
      notify('Tenant is suspended. Reactivate in Settings before updating visa stages.', 'error');
      return;
    }
    if (!canWrite) {
      notify(`Role "${state.activeRole}" cannot update visa stages.`, 'error');
      return;
    }
    const targetIdx = VISA_STAGES.indexOf(stage);
    const missingRequired = vc.checklist.filter((c) => c.required && !c.received).length;

    setState((prev) => ({
      ...prev,
      visaCases: prev.visaCases.map((v) => (v.id === vc.id ? { ...v, stage } : v)),
      auditLogs: appendAudit(
        prev,
        'Operations / Visa',
        'VISA_STAGE_UPDATED',
        vc.caseNo,
        `Moved visa case ${vc.caseNo} (${vc.travellerName}) to stage: ${stage}.`
      ),
    }));
    if (targetIdx >= 5 && missingRequired > 0) {
      notify(
        `${vc.caseNo} moved to "${stage}", but ${missingRequired} required checklist document(s) are still pending verification.`,
        'warning'
      );
    } else {
      notify(`Visa case ${vc.caseNo} moved to "${stage}".`, 'info');
    }
  };

  const updateCaseField = (
    vc: typeof visaCases[number],
    patch: Partial<Pick<typeof vc, 'applicationRef' | 'processingTier' | 'visaExpiryDate'>>,
    summary: string
  ) => {
    if (isSuspended || !canWrite) return;
    setState((prev) => ({
      ...prev,
      visaCases: prev.visaCases.map((v) => (v.id === vc.id ? { ...v, ...patch } : v)),
      auditLogs: appendAudit(
        prev,
        'Operations / Visa',
        'VISA_CASE_UPDATED',
        vc.caseNo,
        summary
      ),
    }));
  };

  const toggleChecklistItem = (
    vc: typeof visaCases[number],
    itemId: string,
    label: string,
    current: boolean
  ) => {
    if (isSuspended) {
      notify('Tenant is suspended. Reactivate in Settings before verifying checklist items.', 'error');
      return;
    }
    if (!canWrite) {
      notify('Insufficient permission to verify visa checklist documents.', 'error');
      return;
    }
    const nextState = !current;
    setState((prev) => ({
      ...prev,
      visaCases: prev.visaCases.map((v) =>
        v.id === vc.id
          ? {
              ...v,
              checklist: v.checklist.map((c) =>
                c.id === itemId
                  ? {
                      ...c,
                      received: nextState,
                      verifiedBy: nextState ? prev.activeUserName : undefined,
                    }
                  : c
              ),
            }
          : v
      ),
      auditLogs: appendAudit(
        prev,
        'Operations / Visa',
        'VISA_CHECKLIST_UPDATED',
        vc.caseNo,
        `${nextState ? 'Verified' : 'Unchecked'} checklist document "${label}" on ${vc.caseNo}.`
      ),
    }));
    notify(
      nextState ? `Verified "${label}" on ${vc.caseNo}.` : `Marked "${label}" pending on ${vc.caseNo}.`,
      nextState ? 'success' : 'info'
    );
  };

  return (
    <div className="space-y-5">
      <div>
        <p className="text-xs font-medium text-slate-500">
          Stage 3: Per-Traveller 10-Stage Visa Pipeline · Country Checklists · External Embassy Outcome Tracking
        </p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">
          Visa Case Management
        </h1>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left List */}
        <div className="space-y-2.5 lg:col-span-5">
          {visaCases.map((vc) => {
            const doneCount = vc.checklist.filter((c) => c.received).length;
            const isActive = activeCase?.id === vc.id;
            return (
              <button
                key={vc.id}
                type="button"
                onClick={() => setSelectedCaseId(vc.id)}
                className={`w-full rounded-lg border p-4 text-left transition-colors cursor-pointer ${
                  isActive
                    ? 'border-teal-600 bg-teal-50/40'
                    : 'border-slate-200 bg-white hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-mono font-semibold text-teal-800">{vc.caseNo}</span>
                  <span className="font-medium text-slate-700">{vc.stage}</span>
                </div>
                <p className="mt-1 text-sm font-semibold text-slate-900">
                  {vc.travellerName} — {vc.country}
                </p>
                <p className="mt-0.5 text-xs text-slate-500">
                  {vc.visaType} · {vc.processingTier} · PPT {vc.passportNo} · Docs {doneCount}/{vc.checklist.length}
                </p>
              </button>
            );
          })}
          {visaCases.length === 0 && (
            <div className="rounded-lg border border-slate-200 bg-white p-6 text-center text-sm text-slate-500">
              No visa cases in this tenant yet. Convert a quotation with Visa to auto-create cases.
            </div>
          )}
        </div>

        {/* Right Detail Panel */}
        {activeCase && (
          <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-5 lg:col-span-7">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
              <div>
                <p className="font-mono text-xs text-teal-700">
                  {activeCase.caseNo} · Ref {activeCase.applicationRef} · Booking {activeCase.bookingRef || 'Standalone'}
                </p>
                <h2 className="mt-1 text-lg font-semibold text-slate-900">
                  {activeCase.travellerName} — {activeCase.country} ({activeCase.visaType})
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Passport: <span className="font-mono">{activeCase.passportNo}</span> · Entry: {activeCase.entryType} · Travel: {activeCase.travelDate} · Embassy Pass-through: <span className="font-mono">{formatINR(activeCase.embassyFee)}</span>
                </p>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500">
                  External Embassy Decision
                </label>
                <select
                  aria-label="External embassy decision"
                  value={activeCase.externalDecision}
                  disabled={!canWrite}
                  onChange={(e) => {
                    const nextDec = e.target.value as typeof activeCase.externalDecision;
                    setState((prev) => ({
                      ...prev,
                      visaCases: prev.visaCases.map((v) =>
                        v.id === activeCase.id ? { ...v, externalDecision: nextDec } : v
                      ),
                      auditLogs: appendAudit(
                        prev,
                        'Operations / Visa',
                        'EMBASSY_DECISION_RECORDED',
                        activeCase.caseNo,
                        `Recorded external embassy outcome "${nextDec}" for ${activeCase.travellerName} (${activeCase.country}).`
                      ),
                    }));
                    notify(
                      `External embassy decision for ${activeCase.travellerName} set to "${nextDec}".`,
                      nextDec === 'Approved' ? 'success' : nextDec === 'Rejected' ? 'warning' : 'info'
                    );
                  }}
                  className="mt-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900"
                >
                  {['Pending', 'Approved', 'Rejected', 'Additional Docs Requested'].map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Editable Application Ref, Processing Tier & Expiry */}
            <div className="grid grid-cols-1 gap-3 rounded-md border border-slate-200 bg-slate-50/70 p-3 sm:grid-cols-3 text-xs">
              <div>
                <label htmlFor="visa-app-ref" className="block text-[11px] font-medium text-slate-600">
                  Embassy / VFS Application Ref
                </label>
                <input
                  id="visa-app-ref"
                  value={activeCase.applicationRef}
                  disabled={!canWrite || isSuspended}
                  onChange={(e) =>
                    setState((prev) => ({
                      ...prev,
                      visaCases: prev.visaCases.map((v) =>
                        v.id === activeCase.id ? { ...v, applicationRef: e.target.value } : v
                      ),
                    }))
                  }
                  onBlur={(e) => {
                    if (!canWrite || isSuspended) return;
                    const val = e.target.value.trim() || 'PENDING-FILING';
                    updateCaseField(
                      activeCase,
                      { applicationRef: val },
                      `Updated application reference for ${activeCase.caseNo} to ${val}.`
                    );
                    notify(`Saved application ref ${val} on ${activeCase.caseNo}.`, 'success');
                  }}
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs disabled:bg-slate-100"
                />
              </div>
              <div>
                <label htmlFor="visa-tier" className="block text-[11px] font-medium text-slate-600">
                  Processing Tier
                </label>
                <select
                  id="visa-tier"
                  value={activeCase.processingTier}
                  disabled={!canWrite || isSuspended}
                  onChange={(e) => {
                    const nextTier = e.target.value as typeof activeCase.processingTier;
                    updateCaseField(
                      activeCase,
                      { processingTier: nextTier },
                      `Updated processing tier for ${activeCase.caseNo} to ${nextTier}.`
                    );
                    notify(`Updated ${activeCase.caseNo} processing tier to ${nextTier}.`, 'info');
                  }}
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs disabled:bg-slate-100"
                >
                  <option value="Normal">Normal</option>
                  <option value="Express">Express</option>
                  <option value="Super Express">Super Express</option>
                </select>
              </div>
              <div>
                <label htmlFor="visa-expiry" className="block text-[11px] font-medium text-slate-600">
                  Visa Validity / Expiry Date
                </label>
                <input
                  id="visa-expiry"
                  type="date"
                  value={activeCase.visaExpiryDate || ''}
                  disabled={!canWrite || isSuspended}
                  onChange={(e) => {
                    const nextDate = e.target.value;
                    updateCaseField(
                      activeCase,
                      { visaExpiryDate: nextDate || undefined },
                      `Updated visa expiry date for ${activeCase.caseNo} to ${nextDate || 'cleared'}.`
                    );
                    notify(`Updated visa expiry date on ${activeCase.caseNo}.`, 'info');
                  }}
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs disabled:bg-slate-100"
                />
              </div>
            </div>

            {/* 10-Stage Interactive Pipeline */}
            <div>
              <p className="text-xs font-semibold text-slate-800">
                10-Stage Visa Processing Pipeline (Click to Advance)
              </p>
              <div className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-5">
                {VISA_STAGES.map((st, idx) => {
                  const currentIdx = VISA_STAGES.indexOf(activeCase.stage);
                  const isDone = idx < currentIdx;
                  const isCurrent = st === activeCase.stage;
                  return (
                    <button
                      key={st}
                      type="button"
                      disabled={!canWrite || isSuspended}
                      onClick={() => updateStage(activeCase, st)}
                      className={`rounded-md border px-2 py-1.5 text-left text-[11px] font-medium transition-colors cursor-pointer ${
                        isCurrent
                          ? 'border-teal-700 bg-teal-700 text-white'
                          : isDone
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                          : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      {idx + 1}. {st}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Country Checklist */}
            <div className="border-t border-slate-100 pt-4">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-slate-800">
                  {activeCase.country} Country Checklist
                </p>
                <span className="text-xs text-slate-500">
                  CRM records human verification; never auto-submits to embassy
                </span>
              </div>
              <div className="mt-2.5 divide-y divide-slate-100 rounded-md border border-slate-200">
                {activeCase.checklist.map((item) => (
                  <label
                    key={item.id}
                    className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs hover:bg-slate-50 cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5">
                      <input
                        type="checkbox"
                        checked={item.received}
                        disabled={!canWrite || isSuspended}
                        onChange={() =>
                          toggleChecklistItem(activeCase, item.id, item.label, item.received)
                        }
                        className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                      />
                      <span className={item.received ? 'text-slate-900 font-medium' : 'text-slate-600'}>
                        {item.label}
                        {item.required ? ' *' : ''}
                      </span>
                    </div>
                    <span className="text-[11px] text-slate-400">
                      {item.received ? `Verified by ${item.verifiedBy || 'Staff'}` : 'Pending'}
                    </span>
                  </label>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export const FlightsView: React.FC<OpsProps> = ({
  state,
  setState,
  appendAudit,
  appendLedger,
  notify,
}) => {
  const canWrite = canPerform(state.activeRole, 'ops:write') || canPerform(state.activeRole, 'finance:write');
  const activeTenant = state.tenants.find((t) => t.id === state.activeTenantId);
  const isSuspended = activeTenant?.status === 'Suspended';
  const flights = state.flights.filter((f) => f.tenantId === state.activeTenantId);
  const bookings = state.bookings.filter((b) => b.tenantId === state.activeTenantId);
  const suppliers = state.suppliers.filter((s) => s.tenantId === state.activeTenantId);

  const [showAdd, setShowAdd] = useState(false);
  const [selectedBookingId, setSelectedBookingId] = useState(bookings[0]?.id ?? '');
  const [paxName, setPaxName] = useState('Sunita Rao');
  const [passportNo, setPassportNo] = useState('Z4821905');
  const [airline, setAirline] = useState('Emirates');
  const [flightNo, setFlightNo] = useState('EK-527');
  const [cabin, setCabin] = useState<FlightServiceRecord['cabin']>('Economy');
  const [departureDate, setDepartureDate] = useState('2026-12-13');
  const [sector, setSector] = useState('HYD-DXB-HYD');
  const [pnr, setPnr] = useState('EK8X9R');
  const [ticketNo, setTicketNo] = useState('176-2348901235');
  const [baseFare, setBaseFare] = useState('18500');
  const [yqTax, setYqTax] = useState('7500');
  const [otherTaxes, setOtherTaxes] = useState('3500');
  const [markup, setMarkup] = useState('500');
  const [serviceFee, setServiceFee] = useState('2500');

  // Cancellation modal state
  const [cancelFlightId, setCancelFlightId] = useState<string>('');
  const [airlinePenalty, setAirlinePenalty] = useState('6000');
  const [agencyCancelFee, setAgencyCancelFee] = useState('1500');

  const duplicateFlight = checkDuplicateTicket(flights, ticketNo);

  const handleSaveFlight = (e: React.FormEvent) => {
    e.preventDefault();
    if (isSuspended) {
      notify('Tenant is suspended. Reactivate in Settings before issuing manual tickets.', 'error');
      return;
    }
    if (!canWrite) {
      notify('Insufficient permission to add manual flight ticket.', 'error');
      return;
    }
    if (!paxName.trim() || !airline.trim() || !sector.trim()) {
      notify('Pax Name, Airline, and Sector are required fields.', 'error');
      return;
    }
    if (!isValidPNR(pnr)) {
      notify('PNR must be 5–8 alphanumeric characters (e.g. EK8X9R).', 'error');
      return;
    }
    if (!isValid13DigitTicket(ticketNo)) {
      notify('Ticket number must contain exactly 13 digits (e.g. 176-2348901235).', 'error');
      return;
    }
    if (duplicateFlight) {
      notify(
        `Duplicate Ticket Guard blocked save: ${ticketNo} already issued for ${duplicateFlight.paxName} (${duplicateFlight.pnr}).`,
        'error'
      );
      return;
    }
    const numBase = Number(baseFare) || 0;
    const numYq = Number(yqTax) || 0;
    const numOther = Number(otherTaxes) || 0;
    const mkp = Number(markup) || 0;
    const fee = Number(serviceFee) || 0;
    if (numBase < 0 || numYq < 0 || numOther < 0 || mkp < 0 || fee < 0) {
      notify('Fare components, markup, and service fee cannot be negative.', 'error');
      return;
    }
    const netFare = numBase + numYq + numOther;
    const gst = Math.round(fee * 0.18 * 100) / 100;
    const total = netFare + mkp + fee + gst;

    const bk = bookings.find((b) => b.id === selectedBookingId) ?? bookings[0];
    const sup = suppliers.find((s) => s.category === 'Flight Consolidator') ?? suppliers[0];

    const record: FlightServiceRecord = {
      id: uid('fl'),
      tenantId: state.activeTenantId,
      bookingId: bk?.id,
      bookingRef: bk?.bookingRef ?? 'BK-MANUAL',
      customerId: bk?.customerId ?? 'cust-1',
      customerName: bk?.customerName ?? 'Walk-in Client',
      paxName: paxName.trim(),
      passportNo: passportNo.trim().toUpperCase() || 'PENDING',
      tripType: 'Round-Trip',
      airline: airline.trim(),
      flightNo: flightNo.trim().toUpperCase() || 'TBA',
      sector: sector.trim().toUpperCase(),
      cabin,
      departureDate: departureDate || todayISO(),
      returnDate: '2026-12-17',
      pnr: pnr.trim().toUpperCase(),
      ticketNo: ticketNo.trim(),
      supplierId: sup?.id ?? 'sup-1',
      supplierName: sup?.name ?? 'Flight Consolidator',
      baseFare: numBase,
      yqTax: numYq,
      otherTaxes: numOther,
      netFare,
      markup: mkp,
      serviceFee: fee,
      gstAmount: gst,
      customerTotal: total,
      status: 'Ticketed',
    };

    setState((prev) => ({
      ...prev,
      flights: [record, ...prev.flights],
      ledgerEntries: appendLedger(
        prev,
        'flight_booking',
        'DEBIT',
        'Supplier Net Fare Payable',
        `${record.airline} ${record.sector} · PNR ${record.pnr} · Tkt ${record.ticketNo}`,
        record.bookingRef,
        record.netFare,
        `fl-tkt-${record.ticketNo}`
      ),
      auditLogs: appendAudit(
        prev,
        'Operations / Flights',
        'MANUAL_TICKET_ISSUED',
        record.ticketNo,
        `Issued manual ticket ${record.ticketNo} (PNR ${record.pnr}) linked to ${record.bookingRef} and posted to Flight Booking Ledger only.`
      ),
    }));
    setShowAdd(false);
    notify(`Ticket ${record.ticketNo} recorded & posted to Flight Booking Ledger.`, 'success');
  };

  const handleApplyCancellation = (flight: FlightServiceRecord) => {
    if (isSuspended) {
      notify('Tenant is suspended. Reactivate in Settings before processing flight cancellations.', 'error');
      return;
    }
    if (!canWrite) {
      notify('Insufficient permission to process flight cancellations.', 'error');
      return;
    }
    const pen = Number(airlinePenalty);
    const fee = Number(agencyCancelFee);
    if (!Number.isFinite(pen) || pen < 0 || !Number.isFinite(fee) || fee < 0) {
      notify('Airline penalty and agency cancellation fee must be ₹0 or greater.', 'error');
      return;
    }
    const calc = calcFlightCancellation(flight.netFare, flight.customerTotal, pen, fee);
    const cnNo = nextSequenceCode(
      state.flights.map((f) => f.cancellation?.creditNoteNo || ''),
      'CN-FL-2026-',
      101,
      4
    );

    setState((prev) => ({
      ...prev,
      flights: prev.flights.map((f) =>
        f.id === flight.id
          ? {
              ...f,
              status: 'Changed/Cancelled/Refund Processing' as FlightStatus,
              cancellation: {
                requestedAt: todayISO(),
                fareRuleVerified: true,
                airlinePenalty: pen,
                agencyCancelFee: fee,
                airlineApprovedRefund: calc.airlineApprovedRefund,
                airlineReceivedRefund: 0,
                customerRefundPayable: calc.customerRefundPayable,
                customerRefundPaid: 0,
                creditNoteNo: cnNo,
                airlineRefundStatus: 'Approved by Airline',
                customerRefundStatus: 'Credit Note Issued',
              },
            }
          : f
      ),
      ledgerEntries: appendLedger(
        prev,
        'flight_booking',
        'CREDIT',
        'Airline Approved Refund / Credit Note',
        `${cnNo} · PNR ${flight.pnr} · Airline Approved: ${formatINR(calc.airlineApprovedRefund)} (Customer Payable: ${formatINR(calc.customerRefundPayable)})`,
        flight.bookingRef,
        calc.airlineApprovedRefund,
        `fl-cn-${flight.id}-${cnNo}`
      ),
      auditLogs: appendAudit(
        prev,
        'Operations / Flights',
        'FLIGHT_CANCELLATION_CN',
        cnNo,
        `Processed cancellation for ${flight.ticketNo}. Airline refund approved ${formatINR(calc.airlineApprovedRefund)}; Customer refund payable ${formatINR(calc.customerRefundPayable)}.`
      ),
    }));
    setCancelFlightId('');
    if (calc.customerRefundPayable === 0) {
      notify(
        `Credit Note ${cnNo} generated: penalties exceed fare so ₹0 refund is payable to customer.`,
        'warning'
      );
    } else {
      notify(`Credit Note ${cnNo} generated. Airline & Customer refund states tracked separately.`, 'success');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Stage 3: MVP Manual PNR &amp; Ticketing · 13-Digit Duplicate Guard · 9-Step Refund &amp; Credit Note Engine
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">
            Flights, Manual PNR &amp; Refunds
          </h1>
        </div>
        <button
          type="button"
          disabled={!canWrite || isSuspended}
          onClick={() => setShowAdd((v) => !v)}
          className="inline-flex items-center gap-2 rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plane className="h-4 w-4" />
          Record Manual PNR / Ticket
        </button>
      </div>

      {showAdd && (
        <form
          onSubmit={handleSaveFlight}
          noValidate
          className="rounded-lg border border-slate-200 bg-white p-5 space-y-4"
        >
          <h2 className="text-sm font-semibold text-slate-900">
            Manual Flight Entry (Posts strictly to Flight Booking Ledger — Never Platform Usage Wallet)
          </h2>

          {duplicateFlight && (
            <div className="flex items-center gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
              <ShieldAlert className="h-4 w-4 shrink-0" />
              Duplicate 13-digit Ticket Guard: <strong>{ticketNo}</strong> already exists for {duplicateFlight.paxName} (PNR {duplicateFlight.pnr}).
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <select
              aria-label="Linked Booking"
              value={selectedBookingId}
              onChange={(e) => {
                setSelectedBookingId(e.target.value);
                const b = bookings.find((item) => item.id === e.target.value);
                if (b?.travellers[0]) {
                  setPaxName(b.travellers[0].name);
                  setPassportNo(b.travellers[0].passportNo);
                }
              }}
              className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs sm:col-span-2"
            >
              {bookings.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.bookingRef} — {b.customerName} ({b.destination})
                </option>
              ))}
              {bookings.length === 0 && <option value="">Standalone Manual Ticket</option>}
            </select>
            <input value={paxName} onChange={(e) => setPaxName(e.target.value)} placeholder="Pax Name *" className="rounded-md border border-slate-300 px-3 py-2 text-xs" />
            <input value={passportNo} onChange={(e) => setPassportNo(e.target.value.toUpperCase())} placeholder="Passport No." className="rounded-md border border-slate-300 px-3 py-2 text-xs font-mono" />
            <input value={airline} onChange={(e) => setAirline(e.target.value)} placeholder="Airline *" className="rounded-md border border-slate-300 px-3 py-2 text-xs" />
            <input value={flightNo} onChange={(e) => setFlightNo(e.target.value.toUpperCase())} placeholder="Flight No. (EK-527)" className="rounded-md border border-slate-300 px-3 py-2 text-xs font-mono" />
            <input value={sector} onChange={(e) => setSector(e.target.value)} placeholder="Sector (HYD-DXB-HYD) *" className="rounded-md border border-slate-300 px-3 py-2 text-xs font-mono" />
            <select aria-label="Cabin Class" value={cabin} onChange={(e) => setCabin(e.target.value as FlightServiceRecord['cabin'])} className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs">
              <option value="Economy">Economy</option>
              <option value="Premium Economy">Premium Economy</option>
              <option value="Business">Business</option>
              <option value="First">First</option>
            </select>
            <input aria-label="Departure Date" type="date" value={departureDate} onChange={(e) => setDepartureDate(e.target.value)} className="rounded-md border border-slate-300 px-3 py-2 text-xs font-mono" />
            <input value={pnr} onChange={(e) => setPnr(e.target.value)} placeholder="PNR *" className="rounded-md border border-slate-300 px-3 py-2 text-xs font-mono" />
            <input value={ticketNo} onChange={(e) => setTicketNo(e.target.value)} placeholder="13-Digit Ticket (176-2348901235) *" className="rounded-md border border-slate-300 px-3 py-2 text-xs font-mono sm:col-span-2" />
            <input value={baseFare} onChange={(e) => setBaseFare(e.target.value)} type="number" min={0} placeholder="Base Fare" className="rounded-md border border-slate-300 px-3 py-2 text-xs font-mono" />
            <input value={yqTax} onChange={(e) => setYqTax(e.target.value)} type="number" min={0} placeholder="YQ Tax" className="rounded-md border border-slate-300 px-3 py-2 text-xs font-mono" />
            <input value={otherTaxes} onChange={(e) => setOtherTaxes(e.target.value)} type="number" min={0} placeholder="Other Taxes" className="rounded-md border border-slate-300 px-3 py-2 text-xs font-mono" />
            <input value={markup} onChange={(e) => setMarkup(e.target.value)} type="number" min={0} placeholder="Agency Markup" className="rounded-md border border-slate-300 px-3 py-2 text-xs font-mono" />
            <input value={serviceFee} onChange={(e) => setServiceFee(e.target.value)} type="number" min={0} placeholder="Service Fee (GST 18%)" className="rounded-md border border-slate-300 px-3 py-2 text-xs font-mono" />
            <div className="flex items-center justify-end gap-2 sm:col-span-3">
              <button type="button" onClick={() => setShowAdd(false)} className="rounded-md border border-slate-200 px-3 py-2 text-xs text-slate-700 cursor-pointer">Cancel</button>
              <button type="submit" disabled={Boolean(duplicateFlight)} className="rounded-md bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-40 cursor-pointer">Issue Ticket</button>
            </div>
          </div>
        </form>
      )}

      <div className="space-y-4">
        {flights.map((fl) => {
          const previewCancel = calcFlightCancellation(
            fl.netFare,
            fl.customerTotal,
            Number(airlinePenalty) || 0,
            Number(agencyCancelFee) || 0
          );
          return (
            <div key={fl.id} className="rounded-lg border border-slate-200 bg-white">
              <div className="flex flex-col gap-3 border-b border-slate-100 px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-bold text-slate-900">{fl.pnr}</span>
                    <span className="text-xs text-slate-400">·</span>
                    <span className="font-mono text-xs text-teal-800">Tkt {fl.ticketNo}</span>
                    <span className="text-xs text-slate-400">·</span>
                    <span className="text-sm font-semibold text-slate-800">
                      {fl.airline} ({fl.flightNo}) · {fl.sector}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    Pax: {fl.paxName} ({fl.passportNo}) · {fl.cabin} · Dep {fl.departureDate} · Supplier: {fl.supplierName} · Status: <strong>{fl.status}</strong>
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <div className="text-right text-xs font-mono tabular-nums">
                    <div className="text-slate-500">Net Fare: {formatINR(fl.netFare)}</div>
                    <div className="font-semibold text-slate-900">Billed: {formatINR(fl.customerTotal)}</div>
                  </div>
                  {!fl.cancellation && (
                    <button
                      type="button"
                      disabled={!canWrite}
                      onClick={() => setCancelFlightId(cancelFlightId === fl.id ? '' : fl.id)}
                      className="rounded-md border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-100 disabled:opacity-40 whitespace-nowrap cursor-pointer"
                    >
                      Cancel / Refund Calc
                    </button>
                  )}
                </div>
              </div>

              {cancelFlightId === fl.id && (
                <div className="border-b border-slate-200 bg-amber-50/50 px-5 py-4 space-y-3">
                  <p className="text-xs font-semibold text-slate-900">
                    Flight Cancellation &amp; Credit Note Calculator (Distinguishes Airline Approved vs Received vs Customer Refund)
                  </p>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-4 text-xs">
                    <div>
                      <label className="block text-slate-600">Airline Penalty (₹)</label>
                      <input
                        type="number"
                        value={airlinePenalty}
                        onChange={(e) => setAirlinePenalty(e.target.value)}
                        className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-600">Agency Cancel Fee (₹)</label>
                      <input
                        type="number"
                        value={agencyCancelFee}
                        onChange={(e) => setAgencyCancelFee(e.target.value)}
                        className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono"
                      />
                    </div>
                    <div className="rounded-md border border-slate-200 bg-white p-2.5">
                      <span className="text-slate-500">Airline Refund Approved</span>
                      <p className="mt-0.5 font-mono text-sm font-semibold text-teal-800">
                        {formatINR(previewCancel.airlineApprovedRefund)}
                      </p>
                    </div>
                    <div className="rounded-md border border-slate-200 bg-white p-2.5">
                      <span className="text-slate-500">Customer Refund Payable</span>
                      <p className="mt-0.5 font-mono text-sm font-semibold text-emerald-700">
                        {formatINR(previewCancel.customerRefundPayable)}
                      </p>
                    </div>
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setCancelFlightId('')}
                      className="rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-700 cursor-pointer"
                    >
                      Close
                    </button>
                    <button
                      type="button"
                      onClick={() => handleApplyCancellation(fl)}
                      className="rounded-md bg-amber-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-amber-800 cursor-pointer"
                    >
                      Generate Credit Note &amp; Post Refund State
                    </button>
                  </div>
                </div>
              )}

              {fl.cancellation && (
                <div className="bg-slate-50 px-5 py-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="space-x-3">
                      <span className="font-mono font-semibold text-amber-800">
                        {fl.cancellation.creditNoteNo}
                      </span>
                      <span>
                        Airline Refund: <strong className="font-mono">{formatINR(fl.cancellation.airlineApprovedRefund)}</strong> ({fl.cancellation.airlineRefundStatus})
                      </span>
                      <span>
                        Customer Refund: <strong className="font-mono">{formatINR(fl.cancellation.customerRefundPayable)}</strong> ({fl.cancellation.customerRefundStatus})
                      </span>
                    </div>
                    <div className="flex gap-2">
                      {fl.cancellation.airlineRefundStatus !== 'Received from Airline' && (
                        <button
                          type="button"
                          disabled={!canWrite}
                          onClick={() => {
                            const approvedAmt = fl.cancellation?.airlineApprovedRefund ?? 0;
                            setState((prev) => ({
                              ...prev,
                              flights: prev.flights.map((f) =>
                                f.id === fl.id && f.cancellation
                                  ? {
                                      ...f,
                                      cancellation: {
                                        ...f.cancellation,
                                        airlineRefundStatus: 'Received from Airline',
                                        airlineReceivedRefund: f.cancellation.airlineApprovedRefund,
                                      },
                                    }
                                  : f
                              ),
                              auditLogs: appendAudit(
                                prev,
                                'Operations / Flights',
                                'AIRLINE_REFUND_RECEIVED',
                                fl.cancellation?.creditNoteNo || fl.ticketNo,
                                `Confirmed receipt of ${formatINR(approvedAmt)} airline refund for PNR ${fl.pnr}.`
                              ),
                            }));
                            notify(
                              `Recorded ${formatINR(approvedAmt)} refund received from ${fl.airline} (PNR ${fl.pnr}).`,
                              'success'
                            );
                          }}
                          className="text-teal-700 font-medium underline cursor-pointer"
                        >
                          Mark Received from Airline
                        </button>
                      )}
                      {fl.cancellation.customerRefundStatus !== 'Refunded to Customer' && (
                        <button
                          type="button"
                          disabled={!canWrite}
                          onClick={() => {
                            const custRefundAmt = fl.cancellation?.customerRefundPayable ?? 0;
                            const cnNo = fl.cancellation?.creditNoteNo || fl.ticketNo;
                            setState((prev) => ({
                              ...prev,
                              flights: prev.flights.map((f) =>
                                f.id === fl.id && f.cancellation
                                  ? {
                                      ...f,
                                      status: 'Closed',
                                      cancellation: {
                                        ...f.cancellation,
                                        customerRefundStatus: 'Refunded to Customer',
                                        customerRefundPaid: f.cancellation.customerRefundPayable,
                                      },
                                    }
                                  : f
                              ),
                              ledgerEntries: appendLedger(
                                prev,
                                'customer_account',
                                'CREDIT',
                                'Customer Flight Refund',
                                `Refund paid to ${fl.customerName} against ${cnNo} (PNR ${fl.pnr})`,
                                cnNo,
                                custRefundAmt,
                                `cust-ref-${fl.id}-${cnNo}`
                              ),
                              auditLogs: appendAudit(
                                prev,
                                'Operations / Flights',
                                'CUSTOMER_REFUND_PAID',
                                cnNo,
                                `Completed customer refund of ${formatINR(custRefundAmt)} to ${fl.customerName} and closed flight refund case.`
                              ),
                            }));
                            const airlineNotReceivedYet =
                              fl.cancellation?.airlineRefundStatus !== 'Received from Airline';
                            notify(
                              airlineNotReceivedYet
                                ? `Customer refund ${formatINR(custRefundAmt)} settled ahead of airline payout — follow up with ${fl.airline} for settlement.`
                                : `Customer refund ${formatINR(custRefundAmt)} settled to ${fl.customerName} & posted to Customer Accounts.`,
                              airlineNotReceivedYet ? 'warning' : 'success'
                            );
                          }}
                          className="text-emerald-700 font-medium underline cursor-pointer"
                        >
                          Mark Refunded to Customer
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          );
        })}
        {flights.length === 0 && (
          <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
            No manual flight tickets issued for this tenant yet. Click "Record Manual PNR / Ticket" above to add one.
          </div>
        )}
      </div>
    </div>
  );
};

export const DocumentAiView: React.FC<OpsProps> = ({
  state,
  setState,
  appendAudit,
  appendLedger,
  notify,
}) => {
  const canRun = canPerform(state.activeRole, 'docai:run');
  const activeTenant = state.tenants.find((t) => t.id === state.activeTenantId);
  const isSuspended = activeTenant?.status === 'Suspended';
  const ocrRecords = state.ocrRecords.filter((o) => o.tenantId === state.activeTenantId);
  const photoJobs = state.photoJobs.filter((p) => p.tenantId === state.activeTenantId);
  const usageEntries = state.ledgerEntries.filter(
    (e) => e.tenantId === state.activeTenantId && e.ledgerType === 'platform_usage'
  );
  const usageBalance = usageEntries.reduce(
    (acc, e) => acc + (e.txnType === 'CREDIT' ? e.amount : -e.amount),
    0
  );

  const runOcrExtraction = (
    recordId: string,
    travellerName: string,
    bookingRef: string,
    currentStatus: string
  ) => {
    if (isSuspended) {
      notify('Tenant is suspended. Reactivate in Settings before running Document AI OCR.', 'error');
      return;
    }
    if (!canRun) {
      notify(`Role "${state.activeRole}" cannot execute Document AI OCR.`, 'error');
      return;
    }
    if (currentStatus === 'Approved & Linked') {
      notify(`OCR record for ${travellerName} is already human-approved & locked.`, 'warning');
      return;
    }
    if (usageBalance < 200) {
      notify('Insufficient Platform Usage Wallet balance (₹200 required). Top up Usage Wallet.', 'error');
      return;
    }

    setState((prev) => ({
      ...prev,
      ocrRecords: prev.ocrRecords.map((rec) =>
        rec.id === recordId
          ? {
              ...rec,
              status: 'Awaiting Human Review',
              fields: [
                { key: 'fullName', label: 'Full Name (MRZ)', extractedValue: travellerName.toUpperCase(), verifiedValue: travellerName, confidence: 97 },
                { key: 'passportNo', label: 'Passport Number', extractedValue: 'Z7102843', verifiedValue: 'Z7102843', confidence: 95 },
                { key: 'dob', label: 'Date of Birth', extractedValue: '2014-07-18', verifiedValue: '2014-07-18', confidence: 89 },
                { key: 'expiry', label: 'Date of Expiry', extractedValue: '2029-03-22', verifiedValue: '2029-03-22', confidence: 86 },
              ],
            }
          : rec
      ),
      ledgerEntries: appendLedger(
        prev,
        'platform_usage',
        'DEBIT',
        'Document AI OCR',
        `Passport MRZ OCR extraction — ${travellerName} (${bookingRef})`,
        recordId,
        200
      ),
      auditLogs: appendAudit(
        prev,
        'Operations / Document AI',
        'DOC_AI_OCR_RUN',
        recordId,
        `Executed OCR extraction for ${travellerName}. Deducted ₹200 from Platform Usage Wallet ONLY (Flight & Customer ledgers untouched).`
      ),
    }));

    notify(
      `Document AI OCR complete (-₹200 deducted from Platform Usage Wallet only). Human review required before approval.`,
      'success'
    );
  };

  const approveOcrRecord = (recordId: string, travellerName: string) => {
    if (isSuspended) {
      notify('Tenant is suspended. Reactivate in Settings before approving OCR data.', 'error');
      return;
    }
    if (!canRun) {
      notify('Insufficient permission to approve OCR data.', 'error');
      return;
    }
    const targetRec = ocrRecords.find((r) => r.id === recordId);
    const verifiedPpt = targetRec?.fields
      .find((f) => f.key === 'passportNo')
      ?.verifiedValue.trim()
      .toUpperCase();
    const verifiedDob = targetRec?.fields.find((f) => f.key === 'dob')?.verifiedValue.trim();
    const verifiedExp = targetRec?.fields.find((f) => f.key === 'expiry')?.verifiedValue.trim();

    setState((prev) => ({
      ...prev,
      ocrRecords: prev.ocrRecords.map((rec) =>
        rec.id === recordId
          ? {
              ...rec,
              status: 'Approved & Linked',
              approvedBy: prev.activeUserName,
              approvedAt: nowTimestamp(),
            }
          : rec
      ),
      customers: prev.customers.map((c) =>
        c.tenantId === prev.activeTenantId
          ? {
              ...c,
              travellers: c.travellers.map((t) =>
                t.name.toLowerCase() === travellerName.toLowerCase()
                  ? {
                      ...t,
                      passportNo: verifiedPpt || t.passportNo,
                      dob: verifiedDob || t.dob,
                      passportExpiry: verifiedExp || t.passportExpiry,
                    }
                  : t
              ),
            }
          : c
      ),
      visaCases: prev.visaCases.map((vc) =>
        vc.tenantId === prev.activeTenantId &&
        vc.travellerName.toLowerCase() === travellerName.toLowerCase()
          ? { ...vc, passportNo: verifiedPpt || vc.passportNo }
          : vc
      ),
      auditLogs: appendAudit(
        prev,
        'Operations / Document AI',
        'OCR_HUMAN_APPROVED',
        recordId,
        `Staff ${prev.activeUserName} verified and synced passport fields (${verifiedPpt || 'kept'}) for ${travellerName} to Customer & Visa profiles.`
      ),
    }));
    notify(
      `Passport fields for ${travellerName} verified, approved & synced to traveller profile.`,
      'success'
    );
  };

  const processPhotoPreset = (job: PhotoStudioJob) => {
    if (isSuspended) {
      notify('Tenant is suspended. Reactivate in Settings before running Photo Studio.', 'error');
      return;
    }
    if (!canRun) {
      notify(`Role "${state.activeRole}" cannot run Photo Studio.`, 'error');
      return;
    }
    if (job.status === 'Approved for Download') {
      notify(`Photo for ${job.travellerName} is already approved & locked for download.`, 'warning');
      return;
    }
    if (usageBalance < 100) {
      notify('Insufficient Platform Usage Wallet balance (₹100 required).', 'error');
      return;
    }
    setState((prev) => ({
      ...prev,
      photoJobs: prev.photoJobs.map((p) =>
        p.id === job.id ? { ...p, bgCleanApplied: true, brightnessAdj: 8, status: 'Draft Preview' } : p
      ),
      ledgerEntries: appendLedger(
        prev,
        'platform_usage',
        'DEBIT',
        'Photo Studio AI',
        `Visa Photo Studio (${job.preset}) — ${job.travellerName}`,
        job.id,
        100
      ),
      auditLogs: appendAudit(
        prev,
        'Operations / Photo Studio',
        'PHOTO_STUDIO_PROCESSED',
        job.id,
        `Processed ${job.preset} for ${job.travellerName}. Deducted ₹100 from Platform Usage Wallet ONLY.`
      ),
    }));
    notify('Photo processed (-₹100 from Platform Usage Wallet). Human approval required before download.', 'success');
  };

  const approvePhotoJob = (job: PhotoStudioJob) => {
    if (isSuspended) {
      notify('Tenant is suspended. Reactivate in Settings before approving photos.', 'error');
      return;
    }
    if (!canRun) {
      notify(`Role "${state.activeRole}" cannot approve visa photo previews.`, 'error');
      return;
    }
    setState((prev) => ({
      ...prev,
      photoJobs: prev.photoJobs.map((p) =>
        p.id === job.id
          ? {
              ...p,
              status: 'Approved for Download',
              approvedBy: prev.activeUserName,
              approvedAt: nowTimestamp(),
            }
          : p
      ),
      auditLogs: appendAudit(
        prev,
        'Operations / Photo Studio',
        'PHOTO_HUMAN_APPROVED',
        job.id,
        `Approved processed visa photo (${job.presetVersion}) for ${job.travellerName}; original retained.`
      ),
    }));
    notify(`Approved processed photo for ${job.travellerName}. Download unlocked.`, 'success');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Stage 3: Human-in-the-Loop AI Controls · Metered strictly on Platform Usage Wallet (Ledger A)
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">
            Document AI OCR &amp; Visa Photo Studio
          </h1>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs">
          <span className="text-slate-500">Platform Usage Wallet Balance: </span>
          <strong className="font-mono text-sm text-teal-800 tabular-nums">
            {formatINR(usageBalance)}
          </strong>
          <span className="ml-2 text-slate-400">(OCR ₹200 · Photo ₹100)</span>
        </div>
      </div>

      {/* Document AI OCR Queue */}
      <div className="rounded-lg border border-slate-200 bg-white">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <ScanText className="h-4 w-4 text-teal-700" />
            <h2 className="text-sm font-semibold text-slate-900">
              Passport &amp; Document AI OCR Verification Queue
            </h2>
          </div>
          <span className="text-xs text-slate-500">
            AI output remains draft until staff verifies Name, Passport No., DOB &amp; Expiry
          </span>
        </div>

        <div className="divide-y divide-slate-200">
          {ocrRecords.map((rec) => (
            <div key={rec.id} className="p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-slate-900">
                    {rec.travellerName} · {rec.docType} ({rec.fileName})
                  </p>
                  <p className="text-xs text-slate-500">
                    Booking {rec.bookingRef} · Uploaded {rec.uploadedAt} · Status:{' '}
                    <strong
                      className={
                        rec.status === 'Approved & Linked'
                          ? 'text-emerald-700'
                          : rec.status === 'Awaiting Human Review'
                          ? 'text-amber-700'
                          : 'text-slate-700'
                      }
                    >
                      {rec.status}
                    </strong>
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={!canRun || rec.status === 'Approved & Linked'}
                    onClick={() =>
                      runOcrExtraction(rec.id, rec.travellerName, rec.bookingRef, rec.status)
                    }
                    className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-40 cursor-pointer"
                  >
                    <ScanText className="h-3.5 w-3.5" />
                    {rec.status === 'Approved & Linked'
                      ? 'OCR Verified'
                      : 'Run Document AI OCR (-₹200)'}
                  </button>
                  {rec.status === 'Awaiting Human Review' && (
                    <button
                      type="button"
                      disabled={!canRun}
                      onClick={() => approveOcrRecord(rec.id, rec.travellerName)}
                      className="inline-flex items-center gap-1.5 rounded-md border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100 disabled:opacity-40 cursor-pointer"
                    >
                      <FileCheck2 className="h-3.5 w-3.5" />
                      Approve Verified Fields
                    </button>
                  )}
                </div>
              </div>

              {rec.fields.length > 0 && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                  {rec.fields.map((f) => (
                    <div key={f.key} className="rounded-md border border-slate-200 bg-slate-50/70 p-2.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-medium text-slate-600">{f.label}</span>
                        <span
                          className={`font-mono font-semibold ${
                            f.confidence >= 95
                              ? 'text-emerald-700'
                              : f.confidence >= 88
                              ? 'text-amber-700'
                              : 'text-red-700'
                          }`}
                        >
                          {f.confidence}% conf
                        </span>
                      </div>
                      <input
                        aria-label={`${rec.travellerName} ${f.label}`}
                        value={f.verifiedValue}
                        disabled={!canRun || rec.status === 'Approved & Linked'}
                        onChange={(e) =>
                          setState((prev) => ({
                            ...prev,
                            ocrRecords: prev.ocrRecords.map((item) =>
                              item.id === rec.id
                                ? {
                                    ...item,
                                    fields: item.fields.map((fld) =>
                                      fld.key === f.key
                                        ? { ...fld, verifiedValue: e.target.value }
                                        : fld
                                    ),
                                  }
                                : item
                            ),
                          }))
                        }
                        className="mt-1.5 w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs text-slate-900 disabled:bg-slate-100"
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
          {ocrRecords.length === 0 && (
            <div className="p-6 text-center text-xs text-slate-500">
              No passport OCR scans queued for this tenant yet.
            </div>
          )}
        </div>
      </div>

      {/* Visa Photo Studio */}
      <div className="rounded-lg border border-slate-200 bg-white">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Camera className="h-4 w-4 text-teal-700" />
            <h2 className="text-sm font-semibold text-slate-900">
              Visa Photo Studio (Original Retained + Human Approval Before Download)
            </h2>
          </div>
          <span className="text-xs text-slate-500">Advisory presets — does not guarantee embassy acceptance</span>
        </div>

        <div className="grid grid-cols-1 gap-4 p-5 lg:grid-cols-2">
          {photoJobs.map((job) => {
            const isApproved = job.status === 'Approved for Download';
            return (
              <div key={job.id} className="rounded-lg border border-slate-200 p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold text-slate-900">{job.travellerName}</p>
                    <p className="text-xs text-slate-500">
                      {job.preset} · Preset {job.presetVersion}
                    </p>
                  </div>
                  <span
                    className={`text-xs font-semibold ${
                      isApproved ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    {job.status}
                  </span>
                </div>

                {/* Preset & Zoom Controls */}
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 text-xs">
                  <select
                    aria-label={`Photo preset for ${job.travellerName}`}
                    value={job.preset}
                    disabled={!canRun || isSuspended || isApproved}
                    onChange={(e) => {
                      const nextPreset = e.target.value as PhotoStudioJob['preset'];
                      setState((prev) => ({
                        ...prev,
                        photoJobs: prev.photoJobs.map((p) =>
                          p.id === job.id ? { ...p, preset: nextPreset } : p
                        ),
                      }));
                    }}
                    className="rounded border border-slate-300 bg-white px-2 py-1 text-xs disabled:bg-slate-100"
                  >
                    <option value="UAE Visa (43x55mm White BG)">UAE Visa (43x55mm White BG)</option>
                    <option value="US Visa (2x2 in White BG)">US Visa (2x2 in White BG)</option>
                    <option value="Schengen Visa (35x45mm)">Schengen Visa (35x45mm)</option>
                    <option value="UK Visa (35x45mm)">UK Visa (35x45mm)</option>
                  </select>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-slate-500 whitespace-nowrap">Zoom {job.zoomPct}%</span>
                    <input
                      aria-label={`Zoom percentage for ${job.travellerName}`}
                      type="range"
                      min={80}
                      max={130}
                      step={5}
                      value={job.zoomPct}
                      disabled={!canRun || isSuspended || isApproved}
                      onChange={(e) => {
                        const z = Number(e.target.value);
                        setState((prev) => ({
                          ...prev,
                          photoJobs: prev.photoJobs.map((p) =>
                            p.id === job.id ? { ...p, zoomPct: z } : p
                          ),
                        }));
                      }}
                      className="w-full accent-teal-700"
                    />
                  </div>
                </div>

                {/* Original vs Processed Side-by-Side Visual Preview */}
                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-md border border-slate-200 bg-slate-100 p-3 text-center">
                    <div className="mx-auto flex h-24 w-20 items-center justify-center rounded border border-slate-300 bg-slate-200 text-xs font-medium text-slate-600">
                      Original
                    </div>
                    <p className="mt-2 truncate text-[11px] text-slate-500">{job.originalLabel}</p>
                  </div>
                  <div className="rounded-md border border-teal-200 bg-white p-3 text-center">
                    <div
                      className="mx-auto flex h-24 w-20 flex-col items-center justify-center rounded border border-dashed border-teal-500 bg-slate-50 text-xs font-medium text-teal-800"
                      style={{ filter: `brightness(${100 + job.brightnessAdj}%)` }}
                    >
                      <span>Processed</span>
                      <span className="font-mono text-[10px] text-slate-500">{job.zoomPct}%</span>
                    </div>
                    <p className="mt-2 text-[11px] text-teal-700">
                      BG Clean: {job.bgCleanApplied ? 'Applied' : 'Off'} · Crop Locked
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    disabled={!canRun || isSuspended || isApproved}
                    onClick={() => processPhotoPreset(job)}
                    className="rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                  >
                    {isApproved ? 'Photo Approved' : 'Run AI Photo Preset (-₹100)'}
                  </button>
                  <div className="flex items-center gap-2">
                    {!isApproved ? (
                      <button
                        type="button"
                        disabled={!canRun || isSuspended}
                        onClick={() => approvePhotoJob(job)}
                        className="inline-flex items-center gap-1 rounded-md bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-40 cursor-pointer"
                      >
                        <Check className="h-3.5 w-3.5" />
                        Approve Preview
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          notify(`Downloaded approved ${job.preset} for ${job.travellerName}.`, 'success')
                        }
                        className="inline-flex items-center gap-1 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 cursor-pointer"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Download Print-Ready
                      </button>
                    )}
                  </div>
                </div>
                {job.approvedBy && (
                  <p className="flex items-center gap-1 text-[11px] text-emerald-700">
                    <CheckCircle2 className="h-3 w-3" />
                    Approved by {job.approvedBy} at {job.approvedAt}
                  </p>
                )}
                {!job.approvedBy && (
                  <p className="flex items-center gap-1 text-[11px] text-amber-700">
                    <AlertTriangle className="h-3 w-3" />
                    Download disabled until human reviewer approves processed preview.
                  </p>
                )}
              </div>
            );
          })}
          {photoJobs.length === 0 && (
            <div className="col-span-full p-6 text-center text-xs text-slate-500">
              No visa photo jobs queued for this tenant yet.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
