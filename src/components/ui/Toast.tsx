import React, { useEffect } from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info' | 'warning';
  message: string;
}

export const ToastContainer: React.FC<{
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}> = ({ toasts, onDismiss }) => {
  if (toasts.length === 0) return null;
  return (
    <div className="no-print fixed top-4 sm:top-auto sm:bottom-5 right-4 z-[90] flex flex-col gap-2 max-w-sm w-[calc(100vw-2rem)] pointer-events-none">
      {toasts.map((toast) => (
        <ToastItem key={toast.id} toast={toast} onDismiss={onDismiss} />
      ))}
    </div>
  );
};

const ToastItem: React.FC<{
  toast: ToastMessage;
  onDismiss: (id: string) => void;
}> = ({ toast, onDismiss }) => {
  useEffect(() => {
    if (toast.type === 'error') return;
    const timer = window.setTimeout(() => onDismiss(toast.id), 4500);
    return () => window.clearTimeout(timer);
  }, [toast.id, toast.type, onDismiss]);

  const styles =
    toast.type === 'success'
      ? 'border-[var(--color-success)] text-[var(--color-success)]'
      : toast.type === 'error'
        ? 'border-[var(--color-danger)] text-[var(--color-danger)]'
        : toast.type === 'warning'
          ? 'border-[var(--color-warning)] text-[var(--color-warning)]'
          : 'border-[var(--color-info)] text-[var(--color-info)]';

  const Icon =
    toast.type === 'success'
      ? CheckCircle2
      : toast.type === 'error' || toast.type === 'warning'
        ? AlertCircle
        : Info;

  const isError = toast.type === 'error';

  return (
    <div
      role={isError ? 'alert' : 'status'}
      aria-live={isError ? 'assertive' : 'polite'}
      className={`pointer-events-auto flex items-start gap-3 rounded-xl border bg-[var(--color-bg-surface)] px-4 py-3 shadow-lg ${styles}`}
    >
      <Icon className="h-5 w-5 shrink-0 mt-0.5" strokeWidth={1.75} />
      <p className="flex-1 text-sm font-medium text-[var(--color-text-primary)]">
        {toast.message}
      </p>
      <button
        type="button"
        onClick={() => onDismiss(toast.id)}
        aria-label="Tutup notifikasi"
        className="flex h-9 w-9 sm:h-7 sm:w-7 shrink-0 items-center justify-center rounded-md text-[var(--color-text-muted)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)]"
      >
        <X className="h-4 w-4" strokeWidth={1.75} />
      </button>
    </div>
  );
};
