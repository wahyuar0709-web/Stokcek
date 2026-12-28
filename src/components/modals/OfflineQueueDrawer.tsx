import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock, RefreshCw, Trash2, X } from 'lucide-react';
import { formatDateTimeID } from '../../domain/dates';
import type { SyncQueueItem } from '../../types/inventory';
import { ConfirmModal } from '../ui/Modal';
import { useBackClose } from '../../utils/backHistory';

interface OfflineQueueDrawerProps {
  open: boolean;
  onClose: () => void;
  items: SyncQueueItem[];
  syncing: boolean;
  isOnline: boolean;
  onSyncNow: () => void;
  onRemoveItem: (idempotencyKey: string) => void;
}

export const OfflineQueueDrawer: React.FC<OfflineQueueDrawerProps> = ({
  open,
  onClose,
  items,
  syncing,
  isOnline,
  onSyncNow,
  onRemoveItem,
}) => {
  const [confirmRemoveKey, setConfirmRemoveKey] = useState<string | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useBackClose(open, () => onCloseRef.current());

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    const prevFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    document.body.style.overflow = 'hidden';

    if (panelRef.current && !panelRef.current.contains(document.activeElement)) {
      panelRef.current.focus();
    }

    const onKey = (e: KeyboardEvent) => {
      const openDialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
      const myDialog = panelRef.current?.closest('[role="dialog"]');
      if (openDialogs.length > 0 && myDialog && openDialogs[openDialogs.length - 1] !== myDialog) {
        return;
      }
      if (e.key === 'Escape') {
        onCloseRef.current();
        return;
      }
      if (e.key === 'Tab' && panelRef.current) {
        const focusables = Array.from(
          panelRef.current.querySelectorAll<HTMLElement>(
            'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        ).filter((el) => el.offsetParent !== null);
        if (focusables.length === 0) {
          e.preventDefault();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;
        if (e.shiftKey) {
          if (active === first || active === panelRef.current || !panelRef.current.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else if (active === last || !panelRef.current.contains(active)) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
      if (prevFocused && document.contains(prevFocused)) {
        prevFocused.focus();
      }
    };
  }, [open]);

  if (!open) return null;

  const conflictCount = items.filter((i) => i.status === 'conflict').length;
  const confirmTarget = confirmRemoveKey
    ? items.find((i) => i.idempotencyKey === confirmRemoveKey) ?? null
    : null;

  return (
    <>
      <div
        className="no-print fixed inset-0 z-50 flex justify-end bg-slate-950/45"
        role="dialog"
        aria-modal="true"
        aria-label="Antrean Sinkronisasi Offline"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <div
          ref={panelRef}
          tabIndex={-1}
          className="w-full max-w-md h-full flex flex-col border-l border-[var(--color-border-default)] bg-[var(--color-bg-surface)] shadow-2xl focus:outline-none"
        >
          <div className="flex items-start justify-between gap-3 border-b border-[var(--color-border-default)] px-5 py-4">
            <div>
              <h2 className="text-base font-bold text-[var(--color-text-primary)]">
                Antrean Sinkronisasi Offline
              </h2>
              <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
                {items.length === 0
                  ? 'Semua transaksi telah tersinkron dengan server.'
                  : `${items.length} transaksi tersimpan di perangkat lokal${conflictCount > 0 ? ` (${conflictCount} perlu tinjau)` : ''}.`}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup panel antrean"
              className="flex h-11 w-11 sm:h-9 sm:w-9 items-center justify-center rounded-lg text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)]"
            >
              <X className="h-5 w-5" strokeWidth={1.75} />
            </button>
          </div>

          <div className="px-5 py-3 border-b border-[var(--color-border-default)] bg-[var(--color-bg-subtle)]/50 flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[var(--color-text-secondary)]">
              Status:{' '}
              <strong className={isOnline ? 'text-[var(--color-success)]' : 'text-[var(--color-warning)]'}>
                {isOnline ? 'Online' : 'Offline'}
              </strong>
            </span>
            <button
              type="button"
              disabled={!isOnline || syncing || items.length === 0}
              onClick={onSyncNow}
              className="min-h-[44px] sm:min-h-[40px] inline-flex items-center gap-1.5 rounded-lg bg-[var(--color-primary)] px-3.5 text-xs font-semibold text-[var(--color-on-primary)] disabled:opacity-45"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} strokeWidth={2} />
              {syncing ? 'Menyinkronkan...' : 'Sinkronkan Sekarang'}
            </button>
          </div>

          <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3">
            {items.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 text-center gap-2">
                <CheckCircle2 className="h-9 w-9 text-[var(--color-success)]" strokeWidth={1.5} />
                <p className="text-sm font-semibold text-[var(--color-text-primary)]">
                  Antrean Bersih
                </p>
                <p className="text-xs text-[var(--color-text-muted)] max-w-xs">
                  Transaksi yang dibuat saat sinyal terputus akan ditampung sementara di sini lalu dikirim otomatis begitu koneksi pulih.
                </p>
              </div>
            ) : (
              items.map((entry) => (
                <div
                  key={entry.idempotencyKey}
                  className={`rounded-xl border p-3.5 space-y-2 ${
                    entry.status === 'conflict'
                      ? 'border-[var(--color-danger)]/60 bg-[var(--color-danger-soft)]/50'
                      : 'border-[var(--color-border-default)] bg-[var(--color-bg-surface)]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[var(--color-text-primary)]">
                        {entry.label}
                      </p>
                      <p className="mt-0.5 text-[11px] font-mono text-[var(--color-text-muted)]">
                        {entry.idempotencyKey} · {formatDateTimeID(entry.createdAt)}
                      </p>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${
                        entry.status === 'conflict'
                          ? 'bg-[var(--color-danger-soft)] text-[var(--color-danger)]'
                          : 'bg-[var(--color-warning-soft)] text-[var(--color-warning)]'
                      }`}
                    >
                      {entry.status === 'conflict' ? (
                        <>
                          <AlertTriangle className="h-3 w-3" strokeWidth={2} />
                          Perlu Tinjau
                        </>
                      ) : entry.status === 'syncing' ? (
                        <>
                          <RefreshCw className="h-3 w-3 animate-spin" strokeWidth={2} />
                          Mengirim
                        </>
                      ) : (
                        <>
                          <Clock className="h-3 w-3" strokeWidth={2} />
                          Menunggu
                        </>
                      )}
                    </span>
                  </div>

                  {entry.receiptBlob && (
                    <p className="text-[11px] text-[var(--color-text-secondary)]">
                      Disertai lampiran foto surat jalan ({Math.round(entry.receiptBlob.size / 1024)} KB)
                    </p>
                  )}

                  {entry.errorMessage && (
                    <p className="text-xs font-medium text-[var(--color-danger)]">
                      {entry.errorMessage}
                    </p>
                  )}

                  <div className="flex justify-end pt-1">
                    <button
                      type="button"
                      disabled={entry.status === 'syncing'}
                      onClick={() => setConfirmRemoveKey(entry.idempotencyKey)}
                      className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-md px-3 text-xs font-medium text-[var(--color-danger)] hover:bg-[var(--color-danger-soft)] disabled:opacity-40"
                    >
                      <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                      Hapus dari Antrean
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      <ConfirmModal
        open={Boolean(confirmTarget)}
        onClose={() => setConfirmRemoveKey(null)}
        onConfirm={() => {
          if (confirmTarget) onRemoveItem(confirmTarget.idempotencyKey);
        }}
        title="Hapus Transaksi dari Antrean Offline?"
        description={
          confirmTarget
            ? `Transaksi lokal "${confirmTarget.label}" (${confirmTarget.idempotencyKey}) akan dihapus permanen dari perangkat ini dan tidak akan dikirim ke server.`
            : ''
        }
        confirmLabel="Ya, Hapus"
        danger
      />
    </>
  );
};
