import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, RefreshCw, X } from 'lucide-react';

export function BrandLogo({
  variant = 'dark',
  className = 'h-8 w-auto',
}: {
  variant?: 'dark' | 'light' | 'mark' | 'mark-lime' | 'tagline-dark' | 'tagline-light';
  className?: string;
}) {
  const src =
    variant === 'light'
      ? '/assets/brand/logos/zill_bill_logo_reversed_white.svg'
      : variant === 'mark'
        ? '/assets/brand/icons/zill_bill_zb_monogram_dark.svg'
        : variant === 'mark-lime'
          ? '/assets/brand/icons/zill_bill_zb_monogram_lime.svg'
          : variant === 'tagline-dark'
            ? '/assets/brand/logos/zill_bill_logo_with_tagline_dark.svg'
            : variant === 'tagline-light'
              ? '/assets/brand/logos/zill_bill_logo_with_tagline_light.svg'
              : '/assets/brand/logos/zill_bill_logo_primary.svg';
  return (
    <img
      src={src}
      alt="Zill Bill"
      className={`block select-none shrink-0 ${className}`}
      draggable={false}
    />
  );
}

export function ProductLockupLogo({
  product,
  className = 'h-7 w-auto',
}: {
  product: 'pos' | 'kitchen' | 'connect' | 'pay' | 'insights';
  className?: string;
}) {
  const map: Record<typeof product, { src: string; alt: string }> = {
    pos: { src: '/assets/brand/lockups/zill_bill_POS.svg', alt: 'Zill Bill POS' },
    kitchen: { src: '/assets/brand/lockups/zill_bill_Kitchen.svg', alt: 'Zill Bill Kitchen' },
    connect: { src: '/assets/brand/lockups/zill_bill_Connect.svg', alt: 'Zill Bill Connect' },
    pay: { src: '/assets/brand/lockups/zill_bill_Pay.svg', alt: 'Zill Bill Pay' },
    insights: { src: '/assets/brand/lockups/zill_bill_Insights.svg', alt: 'Zill Bill Insights' },
  };
  const info = map[product];
  return (
    <img
      src={info.src}
      alt={info.alt}
      className={`block select-none shrink-0 ${className}`}
      draggable={false}
    />
  );
}

export function ResilientImage({
  src,
  alt,
  className = '',
  fallbackTitle,
}: {
  src: string;
  alt: string;
  className?: string;
  fallbackTitle: string;
}) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div
        role="img"
        aria-label={alt}
        className={`flex flex-col items-center justify-center bg-[#101820] text-[#F7F8F3] p-8 ${className}`}
      >
        <img src="/assets/brand/icons/zill_bill_zb_monogram_lime.svg" alt="" className="h-10 w-10 mb-3" />
        <p className="text-sm font-medium text-[#F7F8F3]/85 text-center">{fallbackTitle}</p>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}

/**
 * Unboxed semantic status label (no pill capsules, no decorative pulsing dots,
 * never conveys state by color alone — always includes explicit text label).
 */
export function StatusText({
  status,
  label,
}: {
  status: 'positive' | 'warning' | 'danger' | 'neutral';
  label: string;
}) {
  const colorClass =
    status === 'positive'
      ? 'text-emerald-700'
      : status === 'warning'
        ? 'text-amber-700'
        : status === 'danger'
          ? 'text-red-700'
          : 'text-[#64748B]';

  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap ${colorClass}`}>
      <span aria-hidden="true" className="text-[10px] leading-none">
        {status === 'positive' ? '●' : status === 'warning' ? '▲' : status === 'danger' ? '■' : '○'}
      </span>
      <span>{label}</span>
    </span>
  );
}

export function LoadingRows({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-3" aria-busy="true" aria-label="Loading content">
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="h-12 w-full rounded-lg bg-[#101820]/[0.05] animate-pulse"
        />
      ))}
    </div>
  );
}

export function ErrorBanner({
  title = 'Unable to load data',
  message,
  onRetry,
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      className="rounded-xl border border-red-200 bg-red-50/70 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
    >
      <div className="flex items-start gap-3">
        <AlertTriangle className="h-5 w-5 text-red-700 shrink-0 mt-0.5" aria-hidden="true" />
        <div>
          <h3 className="text-sm font-semibold text-[#101820]">{title}</h3>
          <p className="text-sm text-red-800 mt-0.5">{message}</p>
        </div>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 rounded-lg border border-[#101820]/15 bg-white text-sm font-semibold text-[#101820] hover:bg-[#F7F8F3] transition-colors whitespace-nowrap shrink-0"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          Retry
        </button>
      )}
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
    <div className="rounded-xl border border-[#101820]/10 bg-white p-10 text-center">
      <h3 className="text-base font-semibold text-[#101820]">{title}</h3>
      <p className="text-sm text-[#64748B] mt-2 max-w-md mx-auto">{description}</p>
      {action && <div className="mt-5 flex justify-center">{action}</div>}
    </div>
  );
}

export interface ConfirmDialogRequest {
  title: string;
  description: string;
  confirmLabel: string;
  tone?: 'danger' | 'primary';
  onConfirm: () => Promise<void> | void;
}

export function ConfirmDialog({
  dialog,
  onClose,
}: {
  dialog: ConfirmDialogRequest | null;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);

  if (!dialog) return null;

  const handleConfirm = async () => {
    setBusy(true);
    try {
      await dialog.onConfirm();
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#101820]/60 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="zb-confirm-title"
    >
      <div className="w-full max-w-md rounded-xl border border-[#101820]/12 bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between gap-4">
          <h2 id="zb-confirm-title" className="text-lg font-bold text-[#101820]">
            {dialog.title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="Close confirmation dialog"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg text-[#64748B] hover:bg-[#F7F8F3] hover:text-[#101820]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <p className="mt-2 text-sm text-[#64748B] leading-relaxed">{dialog.description}</p>
        <div className="mt-6 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="min-h-[44px] px-4 py-2 rounded-lg border border-[#101820]/15 bg-white text-sm font-semibold text-[#101820] hover:bg-[#F7F8F3] transition-colors whitespace-nowrap"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={busy}
            className={`min-h-[44px] px-5 py-2 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap disabled:opacity-60 ${
              dialog.tone === 'danger'
                ? 'bg-red-700 text-white hover:bg-red-800'
                : 'bg-[#C8F546] text-[#101820] hover:bg-[#B8E635]'
            }`}
          >
            {busy ? 'Working...' : dialog.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export interface ToastMessage {
  id: string;
  tone: 'success' | 'error' | 'info';
  text: string;
}

export function ToastViewport({
  toasts,
  onDismiss,
}: {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}) {
  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="fixed bottom-5 right-5 z-50 flex flex-col gap-2.5 max-w-sm w-[calc(100vw-2.5rem)]"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          role="status"
          className={`flex items-start gap-3 rounded-xl border px-4 py-3.5 shadow-lg ${
            t.tone === 'error'
              ? 'border-red-300 bg-white text-red-900'
              : t.tone === 'success'
                ? 'border-[#101820]/15 bg-[#101820] text-[#F7F8F3]'
                : 'border-[#101820]/12 bg-white text-[#101820]'
          }`}
        >
          {t.tone === 'success' ? (
            <CheckCircle2 className="h-4 w-4 text-[#C8F546] shrink-0 mt-0.5" aria-hidden="true" />
          ) : t.tone === 'error' ? (
            <AlertTriangle className="h-4 w-4 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
          ) : (
            <Info className="h-4 w-4 text-[#64748B] shrink-0 mt-0.5" aria-hidden="true" />
          )}
          <p className="text-sm font-medium flex-1 leading-snug">{t.text}</p>
          <button
            type="button"
            onClick={() => onDismiss(t.id)}
            aria-label="Dismiss notification"
            className="text-current/70 hover:text-current p-0.5 shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      ))}
    </div>
  );
}
