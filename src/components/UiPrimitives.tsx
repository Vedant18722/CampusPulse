import React, { useEffect, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Eye,
  ImageOff,
  Info,
  RotateCcw,
  ShieldAlert,
  Wrench,
  XCircle,
} from 'lucide-react';
import {
  ISSUE_CATEGORIES,
  ISSUE_STATUS_LABELS,
  type IssueCategory,
  type IssuePriority,
  type IssueStatus,
  type UserRole,
} from '../shared/types';
import { api } from '../lib/api';
import { CampusPulseLogo } from './CampusPulseLogo';

export function formatCategory(cat: IssueCategory | string): string {
  return ISSUE_CATEGORIES.find((c) => c.value === cat)?.label || cat;
}

export function formatRole(role: UserRole): string {
  switch (role) {
    case 'STUDENT':
      return 'Student';
    case 'FACULTY':
      return 'Faculty';
    case 'MAINTENANCE':
      return 'Maintenance Staff';
    case 'COLLEGE_ADMIN':
      return 'College Admin';
    case 'SUPER_ADMIN':
      return 'Platform Super Admin';
  }
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function PriorityText({
  priority,
  safetyEscalation,
}: {
  priority: IssuePriority;
  safetyEscalation?: boolean;
}) {
  if (priority === 'CRITICAL') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-700 dark:text-red-400 whitespace-nowrap">
        {safetyEscalation ? (
          <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        ) : (
          <AlertOctagon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        )}
        <span>Critical{safetyEscalation ? ' · Safety' : ''}</span>
      </span>
    );
  }
  if (priority === 'HIGH') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-400 whitespace-nowrap">
        <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>High</span>
      </span>
    );
  }
  if (priority === 'MEDIUM') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#087B50] dark:text-emerald-400 whitespace-nowrap">
        <Info className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>Medium</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#718078] dark:text-[#9EB0A6] whitespace-nowrap">
      <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>Low</span>
    </span>
  );
}

export function StatusText({ status, isOverdue }: { status: IssueStatus; isOverdue?: boolean }) {
  const label = ISSUE_STATUS_LABELS[status] || status;
  let color = 'text-[#17231D] dark:text-[#D5E1DA]';
  let Icon = Clock;

  switch (status) {
    case 'REPORTED':
      color = 'text-[#4B5B53] dark:text-[#B4C4BC]';
      Icon = Clock;
      break;
    case 'UNDER_REVIEW':
      color = 'text-amber-700 dark:text-amber-400';
      Icon = Eye;
      break;
    case 'ASSIGNED':
      color = 'text-[#064E3B] dark:text-emerald-300';
      Icon = Wrench;
      break;
    case 'IN_PROGRESS':
      color = 'text-[#087B50] dark:text-emerald-400';
      Icon = Wrench;
      break;
    case 'RESOLVED':
      color = 'text-emerald-700 dark:text-emerald-300';
      Icon = CheckCircle2;
      break;
    case 'CONFIRMED_CLOSED':
      color = 'text-[#064E3B] dark:text-emerald-400';
      Icon = CheckCircle2;
      break;
    case 'REOPENED':
      color = 'text-red-700 dark:text-red-400';
      Icon = RotateCcw;
      break;
    case 'REJECTED':
    case 'CANCELLED':
      color = 'text-[#718078] dark:text-[#8E9F96]';
      Icon = XCircle;
      break;
  }

  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap">
      <Icon className={`w-3.5 h-3.5 shrink-0 ${color}`} aria-hidden="true" />
      <span className={color}>{label}</span>
      {isOverdue && (
        <span className="text-red-700 dark:text-red-400 font-semibold">· Overdue</span>
      )}
    </span>
  );
}

export function AuthorizedImage({
  filename,
  alt,
  className = 'w-full max-h-64 object-cover rounded-lg border border-[#DDE5E0] dark:border-[#26352E]',
}: {
  filename: string;
  alt: string;
  className?: string;
}) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;
    setFailed(false);
    setSrc(null);

    api
      .fetchProtectedImage(filename)
      .then((url) => {
        if (!active) {
          URL.revokeObjectURL(url);
          return;
        }
        createdUrl = url;
        setSrc(url);
      })
      .catch(() => {
        if (active) setFailed(true);
      });

    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [filename]);

  if (failed) {
    return (
      <div className="flex items-center gap-2 p-4 rounded-lg border border-[#DDE5E0] dark:border-[#26352E] bg-[#F7F9F8] dark:bg-[#101815] text-xs text-[#718078] dark:text-[#9EB0A6]">
        <ImageOff className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span>Attachment unavailable or access restricted.</span>
      </div>
    );
  }

  if (!src) {
    return (
      <div
        className="h-40 w-full rounded-lg border border-[#DDE5E0] dark:border-[#26352E] bg-[#EDF2EF] dark:bg-[#1F2D27] animate-pulse"
        aria-label="Loading image attachment"
      />
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      className={className}
    />
  );
}

export function LoadingTableSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div
      className="divide-y divide-[#DDE5E0] dark:divide-[#26352E] border border-[#DDE5E0] dark:border-[#26352E] rounded-xl bg-white dark:bg-[#18221D]"
      aria-busy="true"
      aria-label="Loading records"
    >
      {Array.from({ length: rows }).map((_, idx) => (
        <div key={idx} className="px-5 py-4 flex items-center justify-between gap-4">
          <div className="space-y-2 flex-1">
            <div className="h-3.5 w-1/3 bg-[#E3EAE6] dark:bg-[#24332C] rounded animate-pulse" />
            <div className="h-3 w-1/2 bg-[#EDF2EF] dark:bg-[#1D2A24] rounded animate-pulse" />
          </div>
          <div className="h-3.5 w-20 bg-[#EDF2EF] dark:bg-[#1D2A24] rounded animate-pulse" />
        </div>
      ))}
    </div>
  );
}

export function AppLoadingScreen({ label = 'Loading CampusPulse workspace...' }: { label?: string }) {
  return (
    <div className="min-h-[60vh] flex flex-col items-center justify-center gap-4 text-center px-6">
      <CampusPulseLogo variant="symbol" size="lg" animated />
      <p className="text-sm font-medium text-[#718078] dark:text-[#9EB0A6]">{label}</p>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="border border-[#DDE5E0] dark:border-[#26352E] rounded-xl bg-white dark:bg-[#18221D] px-6 py-12 text-center">
      <div className="mx-auto w-10 h-10 rounded-lg bg-[#E8F5EE] dark:bg-[#087B50]/20 flex items-center justify-center mb-3">
        <CampusPulseLogo variant="icon" size="sm" />
      </div>
      <h3 className="text-base font-semibold text-[#17231D] dark:text-[#F0F5F2]">{title}</h3>
      <p className="mt-1.5 text-sm text-[#718078] dark:text-[#9EB0A6] max-w-md mx-auto">
        {description}
      </p>
      {action && <div className="mt-5 flex justify-center">{action}</div>}
    </div>
  );
}

export function InlineAlert({
  tone = 'error',
  message,
  onDismiss,
}: {
  tone?: 'error' | 'success' | 'warning' | 'info';
  message: string;
  onDismiss?: () => void;
}) {
  const styles =
    tone === 'error'
      ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900/60 text-red-900 dark:text-red-200'
      : tone === 'success'
      ? 'bg-[#E8F5EE] dark:bg-emerald-950/40 border-[#B7DFCA] dark:border-emerald-900/60 text-[#064E3B] dark:text-emerald-200'
      : tone === 'warning'
      ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900/60 text-amber-900 dark:text-amber-200'
      : 'bg-[#F7F9F8] dark:bg-[#18221D] border-[#DDE5E0] dark:border-[#26352E] text-[#17231D] dark:text-[#E2ECE6]';

  return (
    <div
      role="alert"
      className={`border rounded-lg px-4 py-3 text-sm flex items-start justify-between gap-3 ${styles}`}
    >
      <span>{message}</span>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          className="text-xs font-medium underline shrink-0"
        >
          Dismiss
        </button>
      )}
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  tone = 'danger',
  busy = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'primary';
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape' && !busy) {
        onCancel();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy, onCancel]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) {
          onCancel();
        }
      }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50"
    >
      <div className="bg-white dark:bg-[#18221D] border border-[#DDE5E0] dark:border-[#26352E] rounded-2xl max-w-md w-full p-6 shadow-xl cp-enter space-y-4">
        <div className="space-y-1.5">
          <h3 id="confirm-dialog-title" className="text-base font-bold text-[#17231D] dark:text-[#F0F5F2]">
            {title}
          </h3>
          <p className="text-sm text-[#4B5B53] dark:text-[#A8B9B0] leading-relaxed">
            {description}
          </p>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="px-4 py-2 text-xs font-medium rounded-lg border border-[#CBD6D0] dark:border-[#2C3E35] text-[#4B5B53] dark:text-[#B4C4BC] hover:bg-[#F7F9F8] dark:hover:bg-[#101815] disabled:opacity-50"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={`px-4 py-2 text-xs font-semibold rounded-lg text-white disabled:opacity-50 transition-colors ${
              tone === 'danger'
                ? 'bg-red-700 hover:bg-red-800'
                : 'bg-[#087B50] hover:bg-[#064E3B]'
            }`}
          >
            {busy ? 'Processing...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

