import { useCallback, useEffect, useState } from 'react';
import { createSeedState } from '../data/seed';
import type { AppState, GlobalAuditLog, LedgerEntry, LedgerType } from '../types/domain';

const STORAGE_KEY = 'chalo_ghoomne_ai_v12_state';

function loadInitialState(): AppState {
  const fallback = createSeedState();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AppState>;
      if (
        parsed &&
        Array.isArray(parsed.tenants) &&
        parsed.tenants.length > 0 &&
        Array.isArray(parsed.invoices) &&
        Array.isArray(parsed.leads) &&
        Array.isArray(parsed.customers) &&
        Array.isArray(parsed.ledgerEntries)
      ) {
        const activeTenantExists = parsed.tenants.some((t) => t.id === parsed.activeTenantId);
        return {
          ...fallback,
          ...parsed,
          activeTenantId: activeTenantExists ? (parsed.activeTenantId as string) : parsed.tenants[0].id,
        };
      }
    }
  } catch {
    // Fallback to clean seed state if localStorage is unavailable or malformed
  }
  return fallback;
}

export function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function todayISO(): string {
  return '2026-12-09';
}

export function nowTimestamp(): string {
  const d = new Date();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${todayISO()} ${hh}:${mm}`;
}

export function useAppStore() {
  const [state, setState] = useState<AppState>(loadInitialState);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore quota errors in restricted sandboxes
    }
  }, [state]);

  const appendAudit = useCallback(
    (
      prev: AppState,
      module: string,
      action: string,
      targetRef: string,
      details: string
    ): GlobalAuditLog[] => {
      const entry: GlobalAuditLog = {
        id: uid('aud'),
        tenantId: prev.activeTenantId,
        timestamp: nowTimestamp(),
        actor: prev.activeUserName,
        role: prev.activeRole,
        module,
        action,
        targetRef,
        details,
      };
      return [entry, ...prev.auditLogs];
    },
    []
  );

  const appendLedger = useCallback(
    (
      prev: AppState,
      ledgerType: LedgerType,
      txnType: 'CREDIT' | 'DEBIT',
      category: string,
      description: string,
      relatedRef: string,
      amount: number,
      idempotencyKey?: string
    ): LedgerEntry[] => {
      const key = idempotencyKey || uid('idem');
      if (prev.ledgerEntries.some((l) => l.idempotencyKey === key)) {
        return prev.ledgerEntries;
      }
      const entry: LedgerEntry = {
        id: uid('le'),
        tenantId: prev.activeTenantId,
        ledgerType,
        date: todayISO(),
        txnType,
        category,
        description,
        relatedRef,
        amount,
        actor: prev.activeUserName,
        idempotencyKey: key,
      };
      return [...prev.ledgerEntries, entry];
    },
    []
  );

  const resetDemoData = useCallback(() => {
    const fresh = createSeedState();
    setState(fresh);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(fresh));
    } catch {
      // ignore
    }
  }, []);

  return {
    state,
    setState,
    appendAudit,
    appendLedger,
    resetDemoData,
  };
}
