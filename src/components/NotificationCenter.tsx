import React from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCheck,
  CheckCircle2,
  Info,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';

export type NotificationTone = 'success' | 'error' | 'info' | 'warning';

export interface AppNotification {
  id: number;
  title: string;
  message: string;
  tone: NotificationTone;
  timestamp: string;
  read: boolean;
}

export interface OperationalAlert {
  id: string;
  title: string;
  detail: string;
  tone: 'warning' | 'error' | 'info';
  targetTab: string;
  targetInvoiceId?: string;
}

interface ToastStackProps {
  toasts: AppNotification[];
  onDismiss: (id: number) => void;
}

const TONE_CONFIG: Record<
  NotificationTone,
  {
    wrapper: string;
    icon: React.FC<{ className?: string }>;
    iconClass: string;
    titleClass: string;
  }
> = {
  success: {
    wrapper: 'border-emerald-200 bg-white text-slate-900 shadow-lg ring-1 ring-emerald-500/15',
    icon: CheckCircle2,
    iconClass: 'text-emerald-600',
    titleClass: 'text-emerald-900',
  },
  error: {
    wrapper: 'border-red-200 bg-white text-slate-900 shadow-lg ring-1 ring-red-500/15',
    icon: XCircle,
    iconClass: 'text-red-600',
    titleClass: 'text-red-900',
  },
  warning: {
    wrapper: 'border-amber-200 bg-white text-slate-900 shadow-lg ring-1 ring-amber-500/15',
    icon: AlertTriangle,
    iconClass: 'text-amber-600',
    titleClass: 'text-amber-950',
  },
  info: {
    wrapper: 'border-teal-200 bg-white text-slate-900 shadow-lg ring-1 ring-teal-500/15',
    icon: Info,
    iconClass: 'text-teal-700',
    titleClass: 'text-slate-900',
  },
};

export const ToastPopUpStack: React.FC<ToastStackProps> = ({ toasts, onDismiss }) => {
  if (toasts.length === 0) return null;

  return (
    <div
      aria-label="Live notification pop-ups"
      className="pointer-events-none fixed top-16 right-4 z-50 flex w-[calc(100vw-2rem)] max-w-sm flex-col gap-2.5"
    >
      {toasts.slice(0, 4).map((item) => {
        const cfg = TONE_CONFIG[item.tone];
        const Icon = cfg.icon;
        return (
          <div
            key={item.id}
            role="status"
            aria-live="polite"
            className={`pointer-events-auto flex items-start gap-3 rounded-lg border px-3.5 py-3 text-xs transition-all ${cfg.wrapper}`}
          >
            <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${cfg.iconClass}`} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <p className={`font-semibold ${cfg.titleClass}`}>{item.title}</p>
                <span className="font-mono text-[10px] text-slate-400 shrink-0">
                  {item.timestamp}
                </span>
              </div>
              <p className="mt-0.5 leading-relaxed text-slate-600 break-words [overflow-wrap:anywhere]">
                {item.message}
              </p>
            </div>
            <button
              type="button"
              aria-label={`Dismiss notification: ${item.title}`}
              onClick={() => onDismiss(item.id)}
              className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
};

interface NotificationDrawerProps {
  open: boolean;
  onClose: () => void;
  notifications: AppNotification[];
  alerts: OperationalAlert[];
  onMarkAllRead: () => void;
  onClearHistory: () => void;
  onNavigate: (tab: string, invoiceId?: string) => void;
}

export const NotificationDrawer: React.FC<NotificationDrawerProps> = ({
  open,
  onClose,
  notifications,
  alerts,
  onMarkAllRead,
  onClearHistory,
  onNavigate,
}) => {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Notification Center"
      className="fixed inset-0 z-50 flex justify-end"
    >
      <div className="fixed inset-0 bg-slate-900/40" onClick={onClose} />
      <aside className="relative z-10 flex h-full w-full max-w-md flex-col border-l border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div className="flex items-center gap-2">
            <Bell className="h-4 w-4 text-teal-700" />
            <h2 className="text-sm font-semibold text-slate-900">
              Notifications &amp; Live Alerts
            </h2>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onMarkAllRead}
              className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-teal-700 hover:bg-teal-50 cursor-pointer"
            >
              <CheckCheck className="h-3.5 w-3.5" />
              Mark Read
            </button>
            <button
              type="button"
              onClick={onClearHistory}
              aria-label="Clear notification history"
              className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              aria-label="Close Notification Center"
              onClick={onClose}
              className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-200">
          {/* Operational Reminders & Guardrails */}
          <div className="p-4 space-y-2.5">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
              Live Operational Alerts ({alerts.length})
            </p>
            {alerts.length === 0 ? (
              <p className="text-xs text-slate-500">All operational schedules and balances look healthy.</p>
            ) : (
              alerts.map((al) => (
                <div
                  key={al.id}
                  className="flex items-start justify-between gap-3 rounded-md border border-slate-200 bg-slate-50/70 p-3 text-xs"
                >
                  <div>
                    <p
                      className={`font-semibold ${
                        al.tone === 'error'
                          ? 'text-red-700'
                          : al.tone === 'warning'
                          ? 'text-amber-800'
                          : 'text-teal-800'
                      }`}
                    >
                      {al.title}
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-600">{al.detail}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onNavigate(al.targetTab, al.targetInvoiceId);
                      onClose();
                    }}
                    className="shrink-0 rounded border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-teal-800 hover:bg-teal-50 cursor-pointer"
                  >
                    Open
                  </button>
                </div>
              ))
            )}
          </div>

          {/* Activity Pop-Up Log */}
          <div className="p-4 space-y-2.5">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
              Session Activity Pop-Ups ({notifications.length})
            </p>
            {notifications.length === 0 ? (
              <p className="text-xs text-slate-500">
                Actions you perform across CRM, Quotes, Operations, and Finance will appear here.
              </p>
            ) : (
              <div className="space-y-2">
                {notifications.map((n) => {
                  const cfg = TONE_CONFIG[n.tone];
                  const Icon = cfg.icon;
                  return (
                    <div
                      key={n.id}
                      className={`flex items-start gap-2.5 rounded-md border p-3 text-xs ${
                        n.read
                          ? 'border-slate-100 bg-white'
                          : 'border-teal-200 bg-teal-50/30'
                      }`}
                    >
                      <Icon className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${cfg.iconClass}`} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900">{n.title}</span>
                          <span className="font-mono text-[10px] text-slate-400">
                            {n.timestamp}
                          </span>
                        </div>
                        <p className="mt-0.5 text-slate-600">{n.message}</p>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
};
