import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  Eye,
  EyeOff,
  Merge,
  Plus,
  Search,
  Trash2,
  UserPlus,
} from 'lucide-react';
import type { AppState, Customer, Lead, LeadStage, ServiceType, Supplier } from '../types/domain';
import { calcLineItem, formatINR, isInterStateGST, round2, SERVICES_CATALOG } from '../lib/accounting';
import { canPerform } from '../lib/rbac';
import {
  checkPassportSixMonthValidity,
  detectDuplicateLeads,
  extractStateCodeFromGSTIN,
  isValidEmail,
  isValidIndianGSTIN,
  isValidPassportNo,
  isValidPhone,
  nextSequenceCode,
} from '../lib/validation';
import { todayISO, uid } from '../store/useAppStore';

const LEAD_STAGES: LeadStage[] = [
  'New',
  'Attempting Contact',
  'Contacted',
  'Qualified',
  'Planning',
  'Quote Drafted',
  'Quote Sent',
  'Negotiation',
  'Won',
  'Lost',
];

interface CrmProps {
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
  onCreateQuoteFromLead: (lead: Lead) => void;
}

export const LeadsView: React.FC<CrmProps> = ({
  state,
  setState,
  appendAudit,
  notify,
  onCreateQuoteFromLead,
}) => {
  const canWrite = canPerform(state.activeRole, 'crm:write');
  const [search, setSearch] = useState('');
  const [stageFilter, setStageFilter] = useState<string>('ALL');
  const [showNewForm, setShowNewForm] = useState(false);

  // New lead form state
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [source, setSource] = useState<Lead['source']>('WhatsApp');
  const [destination, setDestination] = useState('');
  const [travelDate, setTravelDate] = useState('2026-12-28');
  const [budget, setBudget] = useState('120000');
  const [selectedServices, setSelectedServices] = useState<ServiceType[]>(['visa', 'flight']);
  const [travellers, setTravellers] = useState<Array<{ name: string; passportNo: string; relation: string }>>([
    { name: '', passportNo: '', relation: 'Self' },
  ]);
  const [notes, setNotes] = useState('');

  const tenantLeads = useMemo(
    () => state.leads.filter((l) => l.tenantId === state.activeTenantId),
    [state.leads, state.activeTenantId]
  );

  const duplicates = useMemo(
    () => detectDuplicateLeads(tenantLeads, phone, email),
    [tenantLeads, phone, email]
  );

  const filteredLeads = useMemo(() => {
    return tenantLeads.filter((l) => {
      if (stageFilter !== 'ALL' && l.stage !== stageFilter) return false;
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      return (
        l.name.toLowerCase().includes(q) ||
        l.leadCode.toLowerCase().includes(q) ||
        l.destination.toLowerCase().includes(q) ||
        l.phone.includes(q)
      );
    });
  }, [tenantLeads, stageFilter, search]);

  const toggleService = (svc: ServiceType) => {
    setSelectedServices((prev) =>
      prev.includes(svc) ? prev.filter((s) => s !== svc) : [...prev, svc]
    );
  };

  const handleAddTravellerRow = () => {
    setTravellers((prev) => [...prev, { name: '', passportNo: '', relation: 'Spouse' }]);
  };

  const activeTenant = state.tenants.find((t) => t.id === state.activeTenantId);
  const isSuspended = activeTenant?.status === 'Suspended';

  const handleSaveLead = (e: React.FormEvent) => {
    e.preventDefault();
    if (isSuspended) {
      notify('Tenant is currently suspended. Reactivate in Settings before creating leads.', 'error');
      return;
    }
    if (!canWrite) {
      notify(`Role "${state.activeRole}" cannot create or modify leads.`, 'error');
      return;
    }
    if (!name.trim() || !phone.trim() || !destination.trim()) {
      notify('Please fill customer name, phone number, and destination.', 'error');
      return;
    }
    if (!isValidPhone(phone)) {
      notify('Enter a valid 10–15 digit phone / WhatsApp number.', 'error');
      return;
    }
    if (!isValidEmail(email)) {
      notify('Enter a valid email address (or leave blank).', 'error');
      return;
    }
    if (Number(budget) < 0) {
      notify('Budget cannot be negative.', 'error');
      return;
    }
    if (selectedServices.length === 0) {
      notify('Select at least one service for the enquiry.', 'error');
      return;
    }

    const cleanedTravellers = travellers
      .map((t, idx) => ({
        name: t.name.trim() || (idx === 0 ? name.trim() : `Traveller ${idx + 1}`),
        passportNo: t.passportNo.trim().toUpperCase(),
        relation: t.relation,
      }))
      .filter((t) => t.name);

    const newLeadCode = nextSequenceCode(
      state.leads.map((l) => l.leadCode),
      'LD-2026-',
      84,
      3
    );
    const newLead: Lead = {
      id: uid('lead'),
      tenantId: state.activeTenantId,
      leadCode: newLeadCode,
      name: name.trim(),
      phone: phone.trim(),
      email: email.trim(),
      source,
      destination: destination.trim(),
      travelDate,
      paxCount: cleanedTravellers.length,
      services: selectedServices,
      budget: Number(budget) || 0,
      owner: state.activeUserName,
      stage: 'Qualified',
      nextAction: 'Prepare initial quotation v1',
      notes: notes.trim(),
      createdAt: todayISO(),
      travellers: cleanedTravellers,
    };

    // Also ensure a linked Customer + Traveller profile exists for smooth Stage 1 -> Stage 2 flow
    const existingCustomer = state.customers.find(
      (c) =>
        c.tenantId === state.activeTenantId &&
        (c.name.toLowerCase() === name.trim().toLowerCase() || c.phone === phone.trim())
    );

    const newCustCode = nextSequenceCode(
      state.customers.map((c) => c.code),
      'CUST-',
      1001,
      4
    );
    const newCustomer: Customer | null = existingCustomer
      ? null
      : {
          id: uid('cust'),
          tenantId: state.activeTenantId,
          code: newCustCode,
          name: name.trim(),
          type: cleanedTravellers.length > 1 ? 'Family' : 'Individual',
          childAccounts: ['Main Ledger'],
          phone: phone.trim(),
          email: email.trim(),
          gstin: '',
          stateCode:
            state.tenants.find((t) => t.id === state.activeTenantId)?.stateCode ?? '36',
          address: 'India',
          openingBalance: 0,
          travellers: cleanedTravellers.map((tr) => ({
            id: uid('tr'),
            name: tr.name,
            relation: (tr.relation as 'Self' | 'Spouse' | 'Child' | 'Parent' | 'Corporate Staff') || 'Self',
            passportNo: tr.passportNo || 'PENDING',
            passportExpiry: '2031-01-01',
            dob: '1990-01-01',
            nationality: 'Indian',
          })),
        };

    setState((prev) => ({
      ...prev,
      leads: [newLead, ...prev.leads],
      customers: newCustomer ? [newCustomer, ...prev.customers] : prev.customers,
      auditLogs: appendAudit(
        prev,
        'CRM / Leads',
        'LEAD_CREATED',
        newLeadCode,
        `Created lead for ${newLead.name} (${newLead.paxCount} pax, ${newLead.destination}).`
      ),
    }));

    setShowNewForm(false);
    setName('');
    setPhone('');
    setEmail('');
    setDestination('');
    setNotes('');
    setTravellers([{ name: '', passportNo: '', relation: 'Self' }]);
    notify(`Lead ${newLeadCode} created with ${cleanedTravellers.length} traveller(s).`, 'success');
  };

  const handleMergeDuplicate = (existing: Lead) => {
    if (!canWrite) {
      notify('Insufficient permission to merge leads.', 'error');
      return;
    }
    const mergedServices = Array.from(new Set([...existing.services, ...selectedServices]));
    const extraNote = notes.trim()
      ? `${existing.notes}\n[Merged ${todayISO()}]: ${notes.trim()} (${destination || 'Enquiry update'})`
      : `${existing.notes}\n[Merged ${todayISO()}]: Duplicate contact enquiry merged preserving history.`;

    setState((prev) => ({
      ...prev,
      leads: prev.leads.map((l) =>
        l.id === existing.id
          ? { ...l, services: mergedServices, notes: extraNote }
          : l
      ),
      auditLogs: appendAudit(
        prev,
        'CRM / Leads',
        'DUPLICATE_LEAD_MERGED',
        existing.leadCode,
        `Merged duplicate enquiry into ${existing.leadCode} (${existing.name}), preserving history.`
      ),
    }));
    setShowNewForm(false);
    notify(`Merged enquiry into existing lead ${existing.leadCode}.`, 'success');
  };

  const updateLeadStage = (lead: Lead, stage: LeadStage) => {
    if (!canWrite) {
      notify(`Role "${state.activeRole}" cannot update lead stage.`, 'error');
      return;
    }
    setState((prev) => ({
      ...prev,
      leads: prev.leads.map((l) => (l.id === lead.id ? { ...l, stage } : l)),
      auditLogs: appendAudit(
        prev,
        'CRM / Leads',
        'LEAD_STAGE_CHANGED',
        lead.leadCode,
        `Updated lead ${lead.leadCode} (${lead.name}) stage to ${stage}.`
      ),
    }));
    notify(`Lead ${lead.leadCode} stage updated to ${stage}.`, 'info');
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Stage 1: Intake &amp; CRM · Independent Sales Pipeline &amp; Duplicate Detection
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">
            Leads &amp; Enquiry Pipeline
          </h1>
        </div>
        <button
          type="button"
          onClick={() => setShowNewForm((v) => !v)}
          disabled={!canWrite}
          className="inline-flex items-center gap-2 rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="h-4 w-4" />
          {showNewForm ? 'Close Lead Form' : 'New Lead + Travellers'}
        </button>
      </div>

      {/* New Lead Creation Form */}
      {showNewForm && (
        <form
          noValidate
          onSubmit={handleSaveLead}
          className="rounded-lg border border-slate-200 bg-white p-5 space-y-4"
        >
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h2 className="text-sm font-semibold text-slate-900">
              Capture New Travel Enquiry (Auto-checks Phone &amp; Email Duplicates)
            </h2>
            <span className="text-xs text-slate-500">Creates linked Customer &amp; Traveller profiles</span>
          </div>

          {duplicates.length > 0 && (
            <div className="rounded-md border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700 mt-0.5" />
                  <div>
                    <p className="font-semibold">
                      Possible Duplicate Detected ({duplicates.length} match)
                    </p>
                    <p className="mt-0.5 text-amber-800">
                      Matches existing lead <strong>{duplicates[0].leadCode}</strong> — {duplicates[0].name} ({duplicates[0].phone} · {duplicates[0].email})
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleMergeDuplicate(duplicates[0])}
                  className="inline-flex items-center gap-1.5 rounded-md bg-amber-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-800 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Merge className="h-3.5 w-3.5" />
                  Merge &amp; Preserve History
                </button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor="lead-name" className="block text-xs font-medium text-slate-700">
                Primary Contact Name *
              </label>
              <input
                id="lead-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g., Arjun Sharma"
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
                required
              />
            </div>
            <div>
              <label htmlFor="lead-phone" className="block text-xs font-medium text-slate-700">
                Phone / WhatsApp *
              </label>
              <input
                id="lead-phone"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+91 98480 11223"
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono focus:border-teal-600 focus:outline-none"
                required
              />
            </div>
            <div>
              <label htmlFor="lead-email" className="block text-xs font-medium text-slate-700">
                Email Address
              </label>
              <input
                id="lead-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="arjun@example.com"
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="lead-dest" className="block text-xs font-medium text-slate-700">
                Destination *
              </label>
              <input
                id="lead-dest"
                value={destination}
                onChange={(e) => setDestination(e.target.value)}
                placeholder="e.g., Bali, Indonesia"
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
                required
              />
            </div>
            <div>
              <label htmlFor="lead-date" className="block text-xs font-medium text-slate-700">
                Travel Date
              </label>
              <input
                id="lead-date"
                type="date"
                value={travelDate}
                onChange={(e) => setTravelDate(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono focus:border-teal-600 focus:outline-none"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="lead-source" className="block text-xs font-medium text-slate-700">
                  Source
                </label>
                <select
                  id="lead-source"
                  value={source}
                  onChange={(e) => setSource(e.target.value as Lead['source'])}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-sm focus:border-teal-600 focus:outline-none"
                >
                  {['WhatsApp', 'Website', 'Email', 'Walk-in', 'Referral', 'Manual'].map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="lead-budget" className="block text-xs font-medium text-slate-700">
                  Budget (₹)
                </label>
                <input
                  id="lead-budget"
                  type="number"
                  value={budget}
                  onChange={(e) => setBudget(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 text-sm font-mono focus:border-teal-600 focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* 9-Service Selector */}
          <div>
            <p className="text-xs font-medium text-slate-700">Services Requested (Select 1 or more)</p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {SERVICES_CATALOG.map((svc) => {
                const active = selectedServices.includes(svc.id);
                return (
                  <button
                    key={svc.id}
                    type="button"
                    onClick={() => toggleService(svc.id)}
                    className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                      active
                        ? 'border-teal-700 bg-teal-50 text-teal-800'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {svc.shortLabel}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Multi-Pax Travellers inside Lead */}
          <div className="border-t border-slate-100 pt-3">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-slate-800">
                Travellers ({travellers.length} Pax)
              </p>
              <button
                type="button"
                onClick={handleAddTravellerRow}
                className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:text-teal-900 cursor-pointer"
              >
                <UserPlus className="h-3.5 w-3.5" />
                Add Another Traveller
              </button>
            </div>
            <div className="mt-2 space-y-2">
              {travellers.map((tr, idx) => (
                <div key={idx} className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <div className="grid flex-1 grid-cols-1 gap-2 sm:grid-cols-3">
                    <input
                      aria-label={`Traveller ${idx + 1} Name`}
                      value={tr.name}
                      onChange={(e) =>
                        setTravellers((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, name: e.target.value } : item
                          )
                        )
                      }
                      placeholder={`Pax ${idx + 1} Full Name`}
                      className="rounded-md border border-slate-300 px-3 py-1.5 text-sm"
                    />
                    <input
                      aria-label={`Traveller ${idx + 1} Passport`}
                      value={tr.passportNo}
                      onChange={(e) =>
                        setTravellers((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, passportNo: e.target.value } : item
                          )
                        )
                      }
                      placeholder="Passport No. (e.g. Z5510293)"
                      className="rounded-md border border-slate-300 px-3 py-1.5 text-sm font-mono"
                    />
                    <select
                      aria-label={`Traveller ${idx + 1} Relation`}
                      value={tr.relation}
                      onChange={(e) =>
                        setTravellers((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, relation: e.target.value } : item
                          )
                        )
                      }
                      className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm"
                    >
                      {['Self', 'Spouse', 'Child', 'Parent', 'Corporate Staff'].map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                  </div>
                  {travellers.length > 1 && (
                    <button
                      type="button"
                      aria-label={`Remove traveller ${idx + 1}`}
                      onClick={() =>
                        setTravellers((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 cursor-pointer self-end sm:self-center"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div>
            <label htmlFor="lead-notes" className="block text-xs font-medium text-slate-700">
              Enquiry Notes
            </label>
            <textarea
              id="lead-notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Special flight/hotel preferences or visa urgency..."
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowNewForm(false)}
              className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-md bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800 cursor-pointer"
            >
              Save Lead &amp; Create Customer Profile
            </button>
          </div>
        </form>
      )}

      {/* Search & Filter Bar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative max-w-sm flex-1">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search lead code, name, destination, phone..."
            aria-label="Search leads"
            className="w-full rounded-md border border-slate-200 bg-white pl-9 pr-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
          />
        </div>
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
          {['ALL', 'New', 'Qualified', 'Quote Sent', 'Negotiation', 'Won', 'Lost'].map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStageFilter(st)}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                stageFilter === st
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {st === 'ALL' ? `All (${tenantLeads.length})` : st}
            </button>
          ))}
        </div>
      </div>

      {/* Leads Table */}
      <div className="rounded-lg border border-slate-200 bg-white overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
              <th className="px-4 py-3">Lead &amp; Source</th>
              <th className="px-4 py-3">Destination &amp; Pax</th>
              <th className="px-4 py-3">Requested Services</th>
              <th className="px-4 py-3 text-right">Budget</th>
              <th className="px-4 py-3">Lead Stage</th>
              <th className="px-4 py-3 text-right">Next Step</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filteredLeads.map((lead) => (
              <tr key={lead.id} className="hover:bg-slate-50/80">
                <td className="px-4 py-3">
                  <div className="font-medium text-slate-900">{lead.name}</div>
                  <div className="mt-0.5 text-xs text-slate-500">
                    <span className="font-mono">{lead.leadCode}</span> · {lead.source} · {lead.phone}
                  </div>
                </td>
                <td className="px-4 py-3">
                  <div className="font-medium text-slate-800">{lead.destination}</div>
                  <div className="mt-0.5 text-xs text-slate-500">
                    {lead.travelDate} · {lead.paxCount} Pax ({lead.travellers.map((t) => t.name).join(', ')})
                  </div>
                </td>
                <td className="px-4 py-3 text-xs text-slate-600">
                  {lead.services
                    .map((s) => SERVICES_CATALOG.find((c) => c.id === s)?.shortLabel ?? s)
                    .join(' · ')}
                </td>
                <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-slate-800">
                  {formatINR(lead.budget)}
                </td>
                <td className="px-4 py-3">
                  <select
                    aria-label={`Stage for ${lead.name}`}
                    value={lead.stage}
                    disabled={!canWrite}
                    onChange={(e) => updateLeadStage(lead, e.target.value as LeadStage)}
                    className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-800 disabled:opacity-60"
                  >
                    {LEAD_STAGES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="px-4 py-3 text-right">
                  <button
                    type="button"
                    onClick={() => onCreateQuoteFromLead(lead)}
                    disabled={!canPerform(state.activeRole, 'quotes:write')}
                    className="inline-flex items-center gap-1 rounded-md border border-teal-200 bg-teal-50 px-2.5 py-1.5 text-xs font-medium text-teal-800 hover:bg-teal-100 disabled:opacity-40 whitespace-nowrap cursor-pointer"
                  >
                    Create Quote
                    <ArrowRight className="h-3 w-3" />
                  </button>
                </td>
              </tr>
            ))}
            {filteredLeads.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-sm text-slate-500">
                  No leads match this filter.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export const CustomersView: React.FC<Omit<CrmProps, 'onCreateQuoteFromLead'>> = ({
  state,
  setState,
  appendAudit,
  notify,
}) => {
  const canWrite = canPerform(state.activeRole, 'crm:write');
  const activeTenant = state.tenants.find((t) => t.id === state.activeTenantId);
  const isSuspended = activeTenant?.status === 'Suspended';
  const [unmaskPassports, setUnmaskPassports] = useState(false);
  const [selectedCustId, setSelectedCustId] = useState<string>('');
  const [newPaxName, setNewPaxName] = useState('');
  const [newPaxPpt, setNewPaxPpt] = useState('');
  const [newPaxDob, setNewPaxDob] = useState('1992-05-15');
  const [newPaxExpiry, setNewPaxExpiry] = useState('2031-06-30');
  const [newPaxRel, setNewPaxRel] = useState<'Self' | 'Spouse' | 'Child' | 'Parent' | 'Corporate Staff'>('Spouse');

  // New Customer Profile modal/inline form
  const [showAddCust, setShowAddCust] = useState(false);
  const [custName, setCustName] = useState('');
  const [custType, setCustType] = useState<Customer['type']>('Corporate');
  const [custPhone, setCustPhone] = useState('');
  const [custEmail, setCustEmail] = useState('');
  const [custGstin, setCustGstin] = useState('');
  const [custChildAc, setCustChildAc] = useState('Head Office');
  const [custAddress, setCustAddress] = useState('');

  const customers = state.customers.filter((c) => c.tenantId === state.activeTenantId);
  const maskPpt = (ppt: string) =>
    unmaskPassports || ppt.length < 5 ? ppt : `${ppt.slice(0, 2)}••••${ppt.slice(-2)}`;

  const handleAddCustomer = (e: React.FormEvent) => {
    e.preventDefault();
    if (isSuspended) {
      notify('Tenant is suspended. Reactivate in Settings before adding customers.', 'error');
      return;
    }
    if (!canWrite) {
      notify(`Role "${state.activeRole}" cannot create customers.`, 'error');
      return;
    }
    if (!custName.trim() || !custPhone.trim()) {
      notify('Enter customer name and phone number.', 'error');
      return;
    }
    if (!isValidPhone(custPhone)) {
      notify('Enter a valid 10–15 digit phone number.', 'error');
      return;
    }
    if (!isValidEmail(custEmail)) {
      notify('Enter a valid email address (or leave blank).', 'error');
      return;
    }
    const cleanGstin = custGstin.trim().toUpperCase();
    if (cleanGstin && !isValidIndianGSTIN(cleanGstin)) {
      notify('Invalid 15-character Indian GSTIN (e.g. 27AAACG1234F1Z2).', 'error');
      return;
    }
    const stateCode = extractStateCodeFromGSTIN(cleanGstin) || activeTenant?.stateCode || '36';
    const code = nextSequenceCode(
      state.customers.map((c) => c.code),
      'CUST-',
      1001,
      4
    );
    const childList = custChildAc
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const newCust: Customer = {
      id: uid('cust'),
      tenantId: state.activeTenantId,
      code,
      name: custName.trim(),
      type: custType,
      childAccounts: childList.length > 0 ? childList : ['Main Ledger'],
      phone: custPhone.trim(),
      email: custEmail.trim(),
      gstin: cleanGstin,
      stateCode,
      address: custAddress.trim() || 'India',
      openingBalance: 0,
      travellers: [
        {
          id: uid('tr'),
          name: custName.trim(),
          relation: custType === 'Corporate' ? 'Corporate Staff' : 'Self',
          passportNo: 'PENDING',
          passportExpiry: '2031-01-01',
          dob: '1990-01-01',
          nationality: 'Indian',
        },
      ],
    };

    setState((prev) => ({
      ...prev,
      customers: [newCust, ...prev.customers],
      auditLogs: appendAudit(
        prev,
        'CRM / Customers',
        'CUSTOMER_CREATED',
        code,
        `Created ${custType} customer ${newCust.name} (${cleanGstin ? `GSTIN ${cleanGstin}` : 'B2C'}).`
      ),
    }));

    setCustName('');
    setCustPhone('');
    setCustEmail('');
    setCustGstin('');
    setCustChildAc('Head Office');
    setCustAddress('');
    setShowAddCust(false);
    notify(`Customer ${newCust.name} (${code}) created successfully.`, 'success');
  };

  const handleAddTraveller = (cust: Customer) => {
    if (isSuspended) {
      notify('Tenant is suspended. Reactivate before modifying travellers.', 'error');
      return;
    }
    if (!canWrite) {
      notify(`Role "${state.activeRole}" cannot add travellers.`, 'error');
      return;
    }
    if (!newPaxName.trim() || !newPaxPpt.trim()) {
      notify('Enter traveller name and passport number.', 'error');
      return;
    }
    const cleanPpt = newPaxPpt.trim().toUpperCase();
    if (!isValidPassportNo(cleanPpt)) {
      notify('Passport number must be 6–12 alphanumeric characters (e.g. Z4821905).', 'error');
      return;
    }
    if (cust.travellers.some((t) => t.passportNo.toUpperCase() === cleanPpt)) {
      notify(`Passport ${cleanPpt} is already linked to a traveller under ${cust.name}.`, 'error');
      return;
    }
    const pptValidity = checkPassportSixMonthValidity(newPaxExpiry, todayISO());

    setState((prev) => ({
      ...prev,
      customers: prev.customers.map((c) =>
        c.id === cust.id
          ? {
              ...c,
              travellers: [
                ...c.travellers,
                {
                  id: uid('tr'),
                  name: newPaxName.trim(),
                  relation: newPaxRel,
                  passportNo: cleanPpt,
                  passportExpiry: newPaxExpiry || '2031-06-30',
                  dob: newPaxDob || '1991-03-15',
                  nationality: 'Indian',
                },
              ],
            }
          : c
      ),
      auditLogs: appendAudit(
        prev,
        'CRM / Customers',
        'TRAVELLER_ADDED',
        cust.code,
        `Added traveller ${newPaxName.trim()} (PPT ${cleanPpt}) to ${cust.name} (${cust.code}).`
      ),
    }));
    setNewPaxName('');
    setNewPaxPpt('');
    setSelectedCustId('');
    if (!pptValidity.valid) {
      notify(
        `Traveller ${newPaxName.trim()} added, but WARNING: ${pptValidity.reason}.`,
        'warning'
      );
    } else {
      notify(`Traveller ${newPaxName.trim()} added to ${cust.name}.`, 'success');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Stage 1: Reusable Family &amp; Corporate Traveller Profiles · Restricted Identity Fields
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">
            Customers &amp; Travellers
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!canWrite}
            onClick={() => setShowAddCust((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            {showAddCust ? 'Close Customer Form' : 'New Customer / Corporate'}
          </button>
          <button
            type="button"
            onClick={() => {
              const next = !unmaskPassports;
              setUnmaskPassports(next);
              notify(
                next
                  ? 'Revealed full passport numbers for verified staff review.'
                  : 'Masked traveller passport numbers for privacy.',
                'info'
              );
            }}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {unmaskPassports ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            {unmaskPassports ? 'Mask Passport Numbers' : 'Reveal Passport Numbers'}
          </button>
        </div>
      </div>

      {showAddCust && (
        <form
          noValidate
          onSubmit={handleAddCustomer}
          className="rounded-lg border border-slate-200 bg-white p-5 space-y-3"
        >
          <div className="flex items-center justify-between border-b border-slate-100 pb-2">
            <h2 className="text-sm font-semibold text-slate-900">
              Create B2B Corporate, Family, or Individual Customer Profile
            </h2>
            <span className="text-xs text-slate-500">GSTIN auto-sets Place of Supply (IGST vs CGST+SGST)</span>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs">
            <div>
              <label htmlFor="cust-name" className="block font-medium text-slate-700">Customer / Company Name *</label>
              <input
                id="cust-name"
                value={custName}
                onChange={(e) => setCustName(e.target.value)}
                placeholder="e.g., Horizon Pharma Pvt Ltd"
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5"
              />
            </div>
            <div>
              <label htmlFor="cust-type" className="block font-medium text-slate-700">Account Type</label>
              <select
                id="cust-type"
                value={custType}
                onChange={(e) => setCustType(e.target.value as Customer['type'])}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5"
              >
                <option value="Corporate">Corporate (B2B)</option>
                <option value="Family">Family</option>
                <option value="Individual">Individual</option>
              </select>
            </div>
            <div>
              <label htmlFor="cust-phone" className="block font-medium text-slate-700">Phone / WhatsApp *</label>
              <input
                id="cust-phone"
                value={custPhone}
                onChange={(e) => setCustPhone(e.target.value)}
                placeholder="+91 98480 55443"
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 font-mono"
              />
            </div>
            <div>
              <label htmlFor="cust-email" className="block font-medium text-slate-700">Email</label>
              <input
                id="cust-email"
                value={custEmail}
                onChange={(e) => setCustEmail(e.target.value)}
                placeholder="travel@company.com"
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5"
              />
            </div>
            <div>
              <label htmlFor="cust-gstin" className="block font-medium text-slate-700">GSTIN (Optional for B2C)</label>
              <input
                id="cust-gstin"
                value={custGstin}
                onChange={(e) => setCustGstin(e.target.value.toUpperCase())}
                placeholder="27AAACG1234F1Z2"
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 font-mono"
              />
            </div>
            <div>
              <label htmlFor="cust-child" className="block font-medium text-slate-700">Child A/C Branches (comma-sep)</label>
              <input
                id="cust-child"
                value={custChildAc}
                onChange={(e) => setCustChildAc(e.target.value)}
                placeholder="Mumbai HQ, Pune Branch"
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5"
              />
            </div>
          </div>
          <div className="flex items-center justify-between gap-3 pt-1">
            <input
              aria-label="Customer Address"
              value={custAddress}
              onChange={(e) => setCustAddress(e.target.value)}
              placeholder="Billing Address (City, State)"
              className="flex-1 rounded-md border border-slate-300 px-3 py-1.5 text-xs"
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setShowAddCust(false)}
                className="rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-md bg-teal-700 px-4 py-1.5 text-xs font-medium text-white hover:bg-teal-800 cursor-pointer"
              >
                Save Customer
              </button>
            </div>
          </div>
        </form>
      )}

      <div className="space-y-4">
        {customers.map((cust) => (
          <div key={cust.id} className="rounded-lg border border-slate-200 bg-white">
            <div className="flex flex-col gap-2 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-base font-semibold text-slate-900">{cust.name}</h2>
                  <span className="text-xs text-slate-500">
                    · {cust.type} · <span className="font-mono">{cust.code}</span>
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-slate-500">
                  {cust.phone} · {cust.email || 'No email'} · Child A/Cs: {cust.childAccounts.join(', ')}
                  {cust.gstin ? ` · GSTIN ${cust.gstin} (State ${cust.stateCode})` : ' · Unregistered B2C'}
                </p>
              </div>
              <button
                type="button"
                disabled={!canWrite}
                onClick={() => setSelectedCustId(selectedCustId === cust.id ? '' : cust.id)}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 whitespace-nowrap cursor-pointer"
              >
                <UserPlus className="h-3.5 w-3.5" />
                Add Traveller
              </button>
            </div>

            {selectedCustId === cust.id && (
              <div className="border-b border-slate-200 bg-slate-50 px-5 py-3">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-6 items-end text-xs">
                  <div>
                    <label className="block text-[11px] text-slate-500">Traveller Name *</label>
                    <input
                      value={newPaxName}
                      onChange={(e) => setNewPaxName(e.target.value)}
                      placeholder="Full Name"
                      className="mt-0.5 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500">Passport No. *</label>
                    <input
                      value={newPaxPpt}
                      onChange={(e) => setNewPaxPpt(e.target.value.toUpperCase())}
                      placeholder="Z4821909"
                      className="mt-0.5 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500">Relation</label>
                    <select
                      value={newPaxRel}
                      onChange={(e) => setNewPaxRel(e.target.value as typeof newPaxRel)}
                      className="mt-0.5 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs"
                    >
                      {['Self', 'Spouse', 'Child', 'Parent', 'Corporate Staff'].map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500">DOB</label>
                    <input
                      type="date"
                      value={newPaxDob}
                      onChange={(e) => setNewPaxDob(e.target.value)}
                      className="mt-0.5 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500">Passport Expiry</label>
                    <input
                      type="date"
                      value={newPaxExpiry}
                      onChange={(e) => setNewPaxExpiry(e.target.value)}
                      className="mt-0.5 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => handleAddTraveller(cust)}
                    className="rounded-md bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800 cursor-pointer"
                  >
                    Save Traveller
                  </button>
                </div>
              </div>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-100 bg-slate-50/50 text-slate-500">
                    <th className="px-5 py-2 font-medium">Traveller Name</th>
                    <th className="px-5 py-2 font-medium">Relation</th>
                    <th className="px-5 py-2 font-medium">Passport No.</th>
                    <th className="px-5 py-2 font-medium">DOB</th>
                    <th className="px-5 py-2 font-medium">Passport Expiry</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {cust.travellers.map((tr) => {
                    const pptCheck = checkPassportSixMonthValidity(tr.passportExpiry, todayISO());
                    return (
                      <tr key={tr.id}>
                        <td className="px-5 py-2.5 font-medium text-slate-900">{tr.name}</td>
                        <td className="px-5 py-2.5 text-slate-600">{tr.relation}</td>
                        <td className="px-5 py-2.5 font-mono text-slate-800">{maskPpt(tr.passportNo)}</td>
                        <td className="px-5 py-2.5 font-mono text-slate-600">{tr.dob}</td>
                        <td className="px-5 py-2.5 font-mono text-slate-600">
                          <span className={!pptCheck.valid ? 'font-semibold text-red-700' : ''}>
                            {tr.passportExpiry}
                          </span>
                          {!pptCheck.valid && (
                            <span className="ml-2 font-sans text-[11px] font-medium text-amber-700">
                              (&lt;6m rule warning)
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ))}
        {customers.length === 0 && (
          <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
            No customers in this tenant yet. Click &ldquo;New Customer / Corporate&rdquo; to add one.
          </div>
        )}
      </div>
    </div>
  );
};

export const SuppliersView: React.FC<Omit<CrmProps, 'onCreateQuoteFromLead'>> = ({
  state,
  setState,
  appendAudit,
  notify,
}) => {
  const canWrite = canPerform(state.activeRole, 'crm:write') || canPerform(state.activeRole, 'finance:write');
  const activeTenant = state.tenants.find((t) => t.id === state.activeTenantId);
  const isSuspended = activeTenant?.status === 'Suspended';
  const [showAdd, setShowAdd] = useState(false);
  const [name, setName] = useState('');
  const [category, setCategory] = useState<Supplier['category']>('Flight Consolidator');
  const [contactPerson, setContactPerson] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [paymentTerms, setPaymentTerms] = useState('Net 7 Days');

  const suppliers = state.suppliers.filter((s) => s.tenantId === state.activeTenantId);
  const tenantInvoices = state.invoices.filter(
    (i) => i.tenantId === state.activeTenantId && !i.isDummy
  );

  // Dynamically compute live supplier payables from non-dummy invoices
  const liveSupplierCostMap = useMemo(() => {
    const map = new Map<string, number>();
    const tenantStateCode = activeTenant?.stateCode ?? '36';
    for (const inv of tenantInvoices) {
      const inter = isInterStateGST(tenantStateCode, inv.customerStateCode);
      for (const line of inv.lines) {
        const m = calcLineItem(line, inter);
        map.set(line.supplierId, round2((map.get(line.supplierId) ?? 0) + m.suppTot));
      }
    }
    return map;
  }, [tenantInvoices, activeTenant?.stateCode]);

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (isSuspended) {
      notify('Tenant is suspended. Reactivate in Settings before adding suppliers.', 'error');
      return;
    }
    if (!canWrite) {
      notify('Insufficient permission to add suppliers.', 'error');
      return;
    }
    if (!name.trim()) {
      notify('Supplier / DMC name is required.', 'error');
      return;
    }
    if (phone.trim() && !isValidPhone(phone)) {
      notify('Enter a valid 10–15 digit supplier phone number (or leave blank).', 'error');
      return;
    }
    if (!isValidEmail(email)) {
      notify('Enter a valid supplier email address (or leave blank).', 'error');
      return;
    }
    const sup: Supplier = {
      id: uid('sup'),
      tenantId: state.activeTenantId,
      name: name.trim(),
      category,
      contactPerson: contactPerson.trim() || 'Operations Desk',
      phone: phone.trim() || '+91 98000 00000',
      email: email.trim() || `desk@${name.toLowerCase().replace(/[^a-z0-9]/g, '')}.in`,
      paymentTerms: paymentTerms.trim() || 'Net 7 Days',
      creditBalance: 0,
    };
    setState((prev) => ({
      ...prev,
      suppliers: [...prev.suppliers, sup],
      auditLogs: appendAudit(
        prev,
        'Masters / Suppliers',
        'SUPPLIER_CREATED',
        sup.name,
        `Added ${sup.category} supplier ${sup.name} (${sup.phone}).`
      ),
    }));
    setName('');
    setContactPerson('');
    setPhone('');
    setEmail('');
    setShowAdd(false);
    notify(`Supplier ${sup.name} added to Masters.`, 'success');
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Vendor &amp; Consolidator Masters · Live Payables Synced with Active Invoices
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">
            Suppliers &amp; Vendors
          </h1>
        </div>
        <button
          type="button"
          disabled={!canWrite}
          onClick={() => setShowAdd((v) => !v)}
          className="inline-flex items-center gap-2 rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Building2 className="h-4 w-4" />
          {showAdd ? 'Close Form' : 'Add Supplier'}
        </button>
      </div>

      {showAdd && (
        <form noValidate onSubmit={handleAdd} className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs">
            <input
              aria-label="Supplier Name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Supplier / DMC Name *"
              className="rounded-md border border-slate-300 px-3 py-2"
            />
            <select
              aria-label="Supplier Category"
              value={category}
              onChange={(e) => setCategory(e.target.value as Supplier['category'])}
              className="rounded-md border border-slate-300 bg-white px-3 py-2"
            >
              {[
                'Flight Consolidator',
                'Hotel',
                'DMC',
                'Visa Provider',
                'Attestation Desk',
                'Insurance Provider',
              ].map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
            <input
              aria-label="Contact Person"
              value={contactPerson}
              onChange={(e) => setContactPerson(e.target.value)}
              placeholder="Contact Person"
              className="rounded-md border border-slate-300 px-3 py-2"
            />
            <input
              aria-label="Supplier Phone"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="Phone (+91 98480 12345)"
              className="rounded-md border border-slate-300 px-3 py-2 font-mono"
            />
            <input
              aria-label="Supplier Email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Email (desk@supplier.in)"
              className="rounded-md border border-slate-300 px-3 py-2"
            />
            <input
              aria-label="Payment Terms"
              value={paymentTerms}
              onChange={(e) => setPaymentTerms(e.target.value)}
              placeholder="Payment Terms (e.g. Net 7 Days)"
              className="rounded-md border border-slate-300 px-3 py-2"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAdd(false)}
              className="rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-md bg-teal-700 px-4 py-1.5 text-xs font-medium text-white hover:bg-teal-800 cursor-pointer"
            >
              Save Supplier
            </button>
          </div>
        </form>
      )}

      <div className="rounded-lg border border-slate-200 bg-white overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
              <th className="px-4 py-3">Supplier Name</th>
              <th className="px-4 py-3">Category</th>
              <th className="px-4 py-3">Contact &amp; Email</th>
              <th className="px-4 py-3">Payment Terms</th>
              <th className="px-4 py-3 text-right">Invoiced Cost</th>
              <th className="px-4 py-3 text-right">Live Payable</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-xs">
            {suppliers.map((s) => {
              const liveInvCost = liveSupplierCostMap.get(s.id) ?? 0;
              const livePayable = round2(Math.max(s.creditBalance, liveInvCost));
              return (
                <tr key={s.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3 font-medium text-slate-900">{s.name}</td>
                  <td className="px-4 py-3 text-slate-600">{s.category}</td>
                  <td className="px-4 py-3 text-slate-600">
                    <div>{s.contactPerson} · {s.phone}</div>
                    <div className="text-[11px] text-slate-400">{s.email}</div>
                  </td>
                  <td className="px-4 py-3 text-slate-600">{s.paymentTerms}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-600">
                    {formatINR(liveInvCost)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                    {formatINR(livePayable)}
                  </td>
                </tr>
              );
            })}
            {suppliers.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-sm text-slate-500">
                  No suppliers configured in this tenant yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
