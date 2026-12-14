import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';

type ToastVariant = 'success' | 'error' | 'info';

interface ToastItem {
  id: string;
  variant: ToastVariant;
  message: string;
}

export interface ConfirmOptions {
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  variant?: 'primary' | 'danger';
}

interface FeedbackContextValue {
  toast: {
    success: (message: string) => void;
    error: (message: string) => void;
    info: (message: string) => void;
  };
  confirm: (options: ConfirmOptions) => Promise<boolean>;
}

const FeedbackContext = createContext<FeedbackContextValue | null>(null);

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [confirmState, setConfirmState] = useState<{
    options: ConfirmOptions;
    resolve: (result: boolean) => void;
  } | null>(null);

  const confirmBtnRef = useRef<HTMLButtonElement>(null);

  const pushToast = useCallback((variant: ToastVariant, message: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { id, variant, message }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 4200);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const confirm = useCallback((options: ConfirmOptions) => {
    return new Promise<boolean>((resolve) => {
      setConfirmState({ options, resolve });
    });
  }, []);

  const closeConfirm = useCallback(
    (result: boolean) => {
      if (!confirmState) return;
      const resolver = confirmState.resolve;
      setConfirmState(null);
      resolver(result);
    },
    [confirmState]
  );

  useEffect(() => {
    if (!confirmState) return;
    confirmBtnRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeConfirm(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [confirmState, closeConfirm]);

  const value: FeedbackContextValue = {
    toast: {
      success: (msg) => pushToast('success', msg),
      error: (msg) => pushToast('error', msg),
      info: (msg) => pushToast('info', msg),
    },
    confirm,
  };

  return (
    <FeedbackContext.Provider value={value}>
      {children}

      {/* Accessible Toast Stack */}
      <div
        aria-live="polite"
        aria-atomic="false"
        className="fixed bottom-4 right-4 z-[90] flex flex-col gap-2 max-w-sm w-[calc(100vw-2rem)] pointer-events-none"
      >
        {toasts.map((item) => {
          const Icon =
            item.variant === 'success' ? CheckCircle2 : item.variant === 'error' ? XCircle : Info;
          const borderClass =
            item.variant === 'success'
              ? 'border-[#059669]/35 bg-[#101820] text-white'
              : item.variant === 'error'
                ? 'border-red-500/45 bg-[#101820] text-white'
                : 'border-[#101820]/20 bg-[#101820] text-white';
          const iconClass =
            item.variant === 'success'
              ? 'text-[#C8F546]'
              : item.variant === 'error'
                ? 'text-red-400'
                : 'text-slate-300';

          return (
            <div
              key={item.id}
              role="status"
              className={`pointer-events-auto flex items-start gap-3 px-4 py-3.5 rounded-xl border shadow-[0_14px_32px_rgba(16,24,32,0.22)] ${borderClass}`}
            >
              <Icon className={`w-4 h-4 shrink-0 mt-0.5 ${iconClass}`} aria-hidden="true" />
              <p className="text-xs sm:text-sm leading-snug flex-1">{item.message}</p>
              <button
                type="button"
                onClick={() => dismissToast(item.id)}
                aria-label="Dismiss notification"
                className="text-slate-400 hover:text-white p-1 -m-1 rounded cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </div>

      {/* Confirmation Modal for Destructive / Billing Actions */}
      {confirmState && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="zb-confirm-title"
          aria-describedby="zb-confirm-desc"
          className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-[#101820]/60"
          onClick={() => closeConfirm(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-white border border-[#101820]/15 shadow-[0_24px_60px_rgba(16,24,32,0.24)] p-6 space-y-5"
          >
            <div className="flex items-start gap-3.5">
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                  confirmState.options.variant === 'danger'
                    ? 'bg-red-50 text-red-600 border border-red-200'
                    : 'bg-[#101820] text-[#C8F546]'
                }`}
              >
                <AlertTriangle className="w-5 h-5" aria-hidden="true" />
              </div>
              <div className="space-y-1.5">
                <h2 id="zb-confirm-title" className="text-base font-bold text-[#101820]">
                  {confirmState.options.title}
                </h2>
                <p id="zb-confirm-desc" className="text-sm text-[#475569] leading-relaxed">
                  {confirmState.options.description}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-[#101820]/10">
              <button
                type="button"
                onClick={() => closeConfirm(false)}
                className="min-h-[44px] px-4 py-2 text-sm font-medium text-[#101820] bg-white hover:bg-[#F7F8F3] border border-[#101820]/15 rounded-lg transition-colors cursor-pointer"
              >
                {confirmState.options.cancelLabel || 'Cancel'}
              </button>
              <button
                ref={confirmBtnRef}
                type="button"
                onClick={() => closeConfirm(true)}
                className={`min-h-[44px] px-4 py-2 text-sm font-semibold rounded-lg transition-colors cursor-pointer ${
                  confirmState.options.variant === 'danger'
                    ? 'bg-red-600 hover:bg-red-700 text-white'
                    : 'bg-[#C8F546] hover:bg-[#D4FA63] text-[#101820] border border-[#101820]/15'
                }`}
              >
                {confirmState.options.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </FeedbackContext.Provider>
  );
}

export function useFeedback(): FeedbackContextValue {
  const ctx = useContext(FeedbackContext);
  if (!ctx) {
    throw new Error('useFeedback must be used within FeedbackProvider');
  }
  return ctx;
}
