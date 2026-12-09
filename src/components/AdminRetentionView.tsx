import React, { useEffect, useState } from 'react';
import { Ban, BellRing, Building, CheckCircle2, ShieldCheck, Sliders } from 'lucide-react';
import type { AppState, Tenant } from '../types/domain';
import { formatINR } from '../lib/accounting';
import { canPerform } from '../lib/rbac';
import {
  extractStateCodeFromGSTIN,
  isValidEmail,
  isValidIndianGSTIN,
  isValidIndianIFSC,
  isValidPhone,
} from '../lib/validation';

interface AdminRetentionViewProps {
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
  notify: (msg: string, tone?: 'success' | 'error' | 'info' | 'warning') => void;
}

export const AdminRetentionView: React.FC<AdminRetentionViewProps> = ({
  state,
  setState,
  tenant,
  appendAudit,
  notify,
}) => {
  const isSuperAdmin = canPerform(state.activeRole, 'tenant:admin');
  const isOwnerOrAdmin = isSuperAdmin || state.activeRole === 'Agency Owner';
  const canManageRetention = isOwnerOrAdmin || canPerform(state.activeRole, 'crm:write');

  const [agencyName, setAgencyName] = useState(tenant.name);
  const [gstin, setGstin] = useState(tenant.gstin);
  const [bankName, setBankName] = useState(tenant.bankName);
  const [accountNo, setAccountNo] = useState(tenant.accountNo);
  const [ifsc, setIfsc] = useState(tenant.ifsc);
  const [upiId, setUpiId] = useState(tenant.upiId);
  const [phone, setPhone] = useState(tenant.phone);
  const [email, setEmail] = useState(tenant.email);
  const [address, setAddress] = useState(tenant.address);

  useEffect(() => {
    setAgencyName(tenant.name);
    setGstin(tenant.gstin);
    setBankName(tenant.bankName);
    setAccountNo(tenant.accountNo);
    setIfsc(tenant.ifsc);
    setUpiId(tenant.upiId);
    setPhone(tenant.phone);
    setEmail(tenant.email);
    setAddress(tenant.address);
  }, [
    tenant.id,
    tenant.name,
    tenant.gstin,
    tenant.bankName,
    tenant.accountNo,
    tenant.ifsc,
    tenant.upiId,
    tenant.phone,
    tenant.email,
    tenant.address,
  ]);

  const tenantCustomers = state.customers.filter((c) => c.tenantId === state.activeTenantId);
  const usageEntries = state.ledgerEntries.filter(
    (e) => e.tenantId === state.activeTenantId && e.ledgerType === 'platform_usage'
  );
  const waSpent = usageEntries
    .filter((e) => e.txnType === 'DEBIT' && e.category.toLowerCase().includes('whatsapp'))
    .reduce((a, b) => a + b.amount, 0);
  const ocrSpent = usageEntries
    .filter((e) => e.txnType === 'DEBIT' && e.category.toLowerCase().includes('ocr'))
    .reduce((a, b) => a + b.amount, 0);
  const photoSpent = usageEntries
    .filter((e) => e.txnType === 'DEBIT' && e.category.toLowerCase().includes('photo'))
    .reduce((a, b) => a + b.amount, 0);

  const handleSaveBranding = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwnerOrAdmin) {
      notify(`Role "${state.activeRole}" cannot modify agency branding or invoice profile.`, 'error');
      return;
    }
    const cleanGstin = gstin.trim().toUpperCase();
    if (cleanGstin && !isValidIndianGSTIN(cleanGstin)) {
      notify(
        'Invalid 15-character Indian GSTIN format (e.g. 36AABCD1234E1Z5). Fix GSTIN before saving.',
        'error'
      );
      return;
    }
    const cleanIfsc = ifsc.trim().toUpperCase();
    if (cleanIfsc && !isValidIndianIFSC(cleanIfsc)) {
      notify('Invalid 11-character Indian IFSC format (e.g. HDFC0001245).', 'error');
      return;
    }
    if (phone.trim() && !isValidPhone(phone)) {
      notify('Enter a valid 10–15 digit agency phone number.', 'error');
      return;
    }
    if (email.trim() && !isValidEmail(email)) {
      notify('Enter a valid agency email address.', 'error');
      return;
    }
    const parsedStateCode = extractStateCodeFromGSTIN(cleanGstin) || tenant.stateCode;
    setState((prev) => ({
      ...prev,
      tenants: prev.tenants.map((t) =>
        t.id === tenant.id
          ? {
              ...t,
              name: agencyName.trim() || t.name,
              gstin: cleanGstin || t.gstin,
              stateCode: parsedStateCode,
              bankName: bankName.trim() || t.bankName,
              accountNo: accountNo.trim() || t.accountNo,
              ifsc: cleanIfsc || t.ifsc,
              upiId: upiId.trim() || t.upiId,
              phone: phone.trim() || t.phone,
              email: email.trim() || t.email,
              address: address.trim() || t.address,
            }
          : t
      ),
      auditLogs: appendAudit(
        prev,
        'Settings / Tenant Profile',
        'BRANDING_UPDATED',
        tenant.id,
        `Updated invoice branding, address, & bank/UPI profile for ${agencyName.trim()} (GSTIN ${cleanGstin}, IFSC ${cleanIfsc}).`
      ),
    }));
    notify('Agency branding, address & bank/UPI updated (live on all PDF & HTML invoices).', 'success');
  };

  const toggleTenantStatus = (target: Tenant) => {
    if (!isSuperAdmin) {
      notify('Only Platform Super Admin can activate or suspend agency tenants.', 'error');
      return;
    }
    const nextStatus = target.status === 'Suspended' ? 'Active' : 'Suspended';
    setState((prev) => ({
      ...prev,
      tenants: prev.tenants.map((t) =>
        t.id === target.id ? { ...t, status: nextStatus } : t
      ),
      auditLogs: appendAudit(
        prev,
        'Super Admin / Tenants',
        'TENANT_STATUS_CHANGED',
        target.id,
        `Platform Super Admin set tenant ${target.name} status to ${nextStatus}.`
      ),
    }));
    notify(`Tenant ${target.name} marked ${nextStatus}.`, 'info');
  };

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-medium text-slate-500">
          Version 1.2 Sections 4.11, 4.12 &amp; 13.3 · Multi-Tenant Subscriptions, Usage Metering, Agency Branding &amp; Retention
        </p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">
          Settings, Retention &amp; Super Admin
        </h1>
      </div>

      {/* Agency Branding & Invoice Profile */}
      <form
        onSubmit={handleSaveBranding}
        noValidate
        className="rounded-lg border border-slate-200 bg-white p-5 space-y-4"
      >
        <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Building className="h-4 w-4 shrink-0 text-teal-700" />
            Agency Branding &amp; Invoice Settlement Profile
          </div>
          <span className="text-xs text-slate-500">Reflected automatically on PDF &amp; Shareable HTML Invoices</span>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs">
          <div>
            <label htmlFor="brand-name" className="block font-medium text-slate-700">
              Agency Legal Name
            </label>
            <input
              id="brand-name"
              value={agencyName}
              disabled={!isOwnerOrAdmin}
              onChange={(e) => setAgencyName(e.target.value)}
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 disabled:bg-slate-50"
            />
          </div>
          <div>
            <label htmlFor="brand-gstin" className="block font-medium text-slate-700">
              Agency GSTIN
            </label>
            <input
              id="brand-gstin"
              value={gstin}
              disabled={!isOwnerOrAdmin}
              onChange={(e) => setGstin(e.target.value)}
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono disabled:bg-slate-50"
            />
          </div>
          <div>
            <label htmlFor="brand-upi" className="block font-medium text-slate-700">
              UPI Settlement ID
            </label>
            <input
              id="brand-upi"
              value={upiId}
              disabled={!isOwnerOrAdmin}
              onChange={(e) => setUpiId(e.target.value)}
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono disabled:bg-slate-50"
            />
          </div>
          <div>
            <label htmlFor="brand-bank" className="block font-medium text-slate-700">
              Bank Name &amp; Branch
            </label>
            <input
              id="brand-bank"
              value={bankName}
              disabled={!isOwnerOrAdmin}
              onChange={(e) => setBankName(e.target.value)}
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 disabled:bg-slate-50"
            />
          </div>
          <div>
            <label htmlFor="brand-acc" className="block font-medium text-slate-700">
              Account No.
            </label>
            <input
              id="brand-acc"
              value={accountNo}
              disabled={!isOwnerOrAdmin}
              onChange={(e) => setAccountNo(e.target.value)}
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono disabled:bg-slate-50"
            />
          </div>
          <div>
            <label htmlFor="brand-ifsc" className="block font-medium text-slate-700">
              IFSC Code
            </label>
            <input
              id="brand-ifsc"
              value={ifsc}
              disabled={!isOwnerOrAdmin}
              onChange={(e) => setIfsc(e.target.value.toUpperCase())}
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono disabled:bg-slate-50"
            />
          </div>
          <div>
            <label htmlFor="brand-phone" className="block font-medium text-slate-700">
              Agency Phone
            </label>
            <input
              id="brand-phone"
              value={phone}
              disabled={!isOwnerOrAdmin}
              onChange={(e) => setPhone(e.target.value)}
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono disabled:bg-slate-50"
            />
          </div>
          <div>
            <label htmlFor="brand-email" className="block font-medium text-slate-700">
              Agency Email
            </label>
            <input
              id="brand-email"
              value={email}
              disabled={!isOwnerOrAdmin}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 disabled:bg-slate-50"
            />
          </div>
          <div>
            <label htmlFor="brand-address" className="block font-medium text-slate-700">
              Registered Office Address
            </label>
            <input
              id="brand-address"
              value={address}
              disabled={!isOwnerOrAdmin}
              onChange={(e) => setAddress(e.target.value)}
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 disabled:bg-slate-50"
            />
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={!isOwnerOrAdmin}
            className="rounded-md bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-40 cursor-pointer"
          >
            Save Agency Branding
          </button>
        </div>
      </form>

      {/* Usage Metering & ₹499 Subscription Controls */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Sliders className="h-4 w-4 text-teal-700" />
              Subscription &amp; Usage Metering (₹499 Plan Guardrails)
            </div>
            <span className="font-mono text-xs font-semibold text-teal-800">
              {tenant.planName}
            </span>
          </div>

          <div className="grid grid-cols-3 gap-3 text-xs">
            <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
              <p className="text-slate-500">WhatsApp Metered</p>
              <p className="mt-1 font-mono text-base font-bold text-slate-900">{formatINR(waSpent)}</p>
              <p className="mt-0.5 text-[11px] text-slate-500">₹100 / 200 sessions</p>
            </div>
            <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
              <p className="text-slate-500">Doc AI OCR</p>
              <p className="mt-1 font-mono text-base font-bold text-slate-900">{formatINR(ocrSpent)}</p>
              <p className="mt-0.5 text-[11px] text-slate-500">₹200 / batch run</p>
            </div>
            <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
              <p className="text-slate-500">Photo Studio</p>
              <p className="mt-1 font-mono text-base font-bold text-slate-900">{formatINR(photoSpent)}</p>
              <p className="mt-0.5 text-[11px] text-slate-500">₹100 / preset pack</p>
            </div>
          </div>

          <p className="text-xs leading-relaxed text-slate-600">
            Prepaid usage metering ensures heavy WhatsApp, OCR, and Photo Studio consumption never
            erodes the ₹499/month SaaS subscription margin. Tenant users cannot edit ledger balances directly.
          </p>
        </div>

        {/* Marketing & Retention Opt-Out Governance (Section 4.12) */}
        <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-3">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <BellRing className="h-4 w-4 text-teal-700" />
              Retention, Passport Expiry &amp; Opt-Out Compliance
            </div>
            <span className="text-xs text-slate-500">Section 4.12</span>
          </div>

          <div className="divide-y divide-slate-100 text-xs">
            {tenantCustomers.map((c) => {
              const optedOut = Boolean(c.marketingOptOut);
              return (
                <div key={c.id} className="flex items-center justify-between py-2.5">
                  <div>
                    <p className="font-medium text-slate-900">{c.name}</p>
                    <p className="text-[11px] text-slate-500">
                      {c.travellers.length} traveller(s) · Post-trip feedback &amp; passport expiry alerts
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={!canManageRetention}
                    onClick={() => {
                      const nextOptOut = !optedOut;
                      setState((prev) => ({
                        ...prev,
                        customers: prev.customers.map((item) =>
                          item.id === c.id ? { ...item, marketingOptOut: nextOptOut } : item
                        ),
                        auditLogs: appendAudit(
                          prev,
                          'Settings / Retention',
                          'RETENTION_OPTOUT_UPDATED',
                          c.code,
                          `${nextOptOut ? 'Opted out' : 'Re-subscribed'} ${c.name} (${c.code}) for WhatsApp/marketing retention reminders.`
                        ),
                      }));
                      notify(
                        nextOptOut
                          ? `Persisted WhatsApp/marketing opt-out for ${c.name}.`
                          : `Re-enabled retention reminders for ${c.name}.`,
                        'info'
                      );
                    }}
                    className={`rounded-md border px-2.5 py-1 text-[11px] font-medium disabled:opacity-40 cursor-pointer ${
                      optedOut
                        ? 'border-red-200 bg-red-50 text-red-700'
                        : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    }`}
                  >
                    {optedOut ? 'Opted Out' : 'Subscribed'}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Platform Super Admin Tenant Directory */}
      <div className="rounded-lg border border-slate-200 bg-white overflow-x-auto">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <ShieldCheck className="h-4 w-4 text-teal-700" />
            Platform Super Admin — Multi-Tenant Governance
          </div>
          <span className="text-xs text-slate-500">
            {isSuperAdmin ? 'Super Admin controls unlocked' : 'Switch role to Super Admin to manage tenant status'}
          </span>
        </div>
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
              <th className="px-4 py-2.5">Agency Tenant</th>
              <th className="px-4 py-2.5">GSTIN &amp; State</th>
              <th className="px-4 py-2.5">Subscription Plan</th>
              <th className="px-4 py-2.5">Status</th>
              <th className="px-4 py-2.5 text-right">Governance Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {state.tenants.map((t) => {
              const suspended = t.status === 'Suspended';
              return (
                <tr key={t.id}>
                  <td className="px-4 py-3 font-medium text-slate-900">{t.name}</td>
                  <td className="px-4 py-3 font-mono text-slate-600">
                    {t.gstin} ({t.stateName})
                  </td>
                  <td className="px-4 py-3 text-slate-700">
                    {t.planName} · <span className="font-mono">{formatINR(t.monthlyFee)}/mo</span>
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-flex items-center gap-1 font-semibold ${
                        suspended ? 'text-red-700' : 'text-emerald-700'
                      }`}
                    >
                      {suspended ? (
                        <Ban className="h-3.5 w-3.5" />
                      ) : (
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      )}
                      {suspended ? 'Suspended' : 'Active'}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      disabled={!isSuperAdmin}
                      onClick={() => toggleTenantStatus(t)}
                      className="rounded-md border border-slate-200 bg-white px-3 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                    >
                      {suspended ? 'Reactivate Tenant' : 'Suspend Tenant'}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};
