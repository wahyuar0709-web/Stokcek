import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Bell, BellRing, Check, Clock, PackageX, RefreshCw } from 'lucide-react';
import type { AppNotification } from '../../types/inventory';

interface NotificationPopoverProps {
  notifications: AppNotification[];
  readIds: Set<string>;
  onMarkAllRead: () => void;
  onSelectNotification: (notif: AppNotification) => void;
}

export const NotificationPopover: React.FC<NotificationPopoverProps> = ({
  notifications,
  readIds,
  onMarkAllRead,
  onSelectNotification,
}) => {
  const [open, setOpen] = useState(false);
  const [browserPerm, setBrowserPerm] = useState<string>(() =>
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'
  );
  const wrapRef = useRef<HTMLDivElement>(null);

  const unreadCount = notifications.filter((n) => !readIds.has(n.id)).length;

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const requestBrowserNotif = async () => {
    if (typeof Notification === 'undefined') return;
    try {
      const perm = await Notification.requestPermission();
      setBrowserPerm(perm);
      if (perm === 'granted' && notifications.length > 0) {
        new Notification('StokCek — Notifikasi Aktif', {
          body: `Ada ${notifications.length} peringatan stok atau kedaluwarsa yang perlu diperhatikan.`,
          icon: '/pwa-192x192.png',
        });
      }
    } catch {
      // Ignore permission errors
    }
  };

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={`Notifikasi (${unreadCount} belum dibaca)`}
        aria-expanded={open}
        className="relative flex h-12 w-12 sm:h-9 sm:w-9 items-center justify-center rounded-lg border border-transparent text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)]"
      >
        <Bell className="h-5 w-5 sm:h-4 sm:w-4" strokeWidth={1.75} />
        {unreadCount > 0 && (
          <span className="absolute top-1 right-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[var(--color-danger)] px-1 font-mono text-xs font-bold leading-none text-[var(--color-on-danger)] tabular-nums">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Daftar Notifikasi Gudang"
          className="absolute right-0 mt-2 w-80 sm:w-96 max-h-[70vh] flex flex-col rounded-2xl border border-[var(--color-border-default)] bg-[var(--color-bg-surface)] shadow-xl anim-popover-in z-50 overflow-hidden"
        >
          <div className="flex items-center justify-between gap-2 border-b border-[var(--color-border-default)] px-4 py-3">
            <div>
              <p className="text-sm font-bold text-[var(--color-text-primary)]">
                Notifikasi Stok
              </p>
              <p className="text-xs text-[var(--color-text-muted)]">
                {notifications.length} peringatan aktif
              </p>
            </div>
            {notifications.length > 0 && unreadCount > 0 && (
              <button
                type="button"
                onClick={onMarkAllRead}
                className="min-h-[36px] inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold text-[var(--color-primary)] hover:bg-[var(--color-primary-soft)]"
              >
                <Check className="h-3.5 w-3.5" strokeWidth={2} />
                Tandai dibaca
              </button>
            )}
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-[var(--color-border-default)]">
            {notifications.length === 0 ? (
              <p className="px-4 py-8 text-center text-xs text-[var(--color-text-muted)]">
                Semua stok aman dan tidak ada batch mendekati kedaluwarsa.
              </p>
            ) : (
              notifications.map((n) => {
                const isRead = readIds.has(n.id);
                const Icon =
                  n.kind === 'out_of_stock'
                    ? PackageX
                    : n.kind === 'sync_conflict'
                      ? RefreshCw
                      : n.kind === 'expired' || n.kind === 'expiring_soon'
                        ? Clock
                        : AlertTriangle;
                return (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      onSelectNotification(n);
                    }}
                    className={`w-full text-left px-4 py-3 flex items-start gap-3 transition-colors hover:bg-[var(--color-bg-subtle)] ${
                      isRead ? 'opacity-70' : ''
                    }`}
                  >
                    <div
                      className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                        n.severity === 'critical'
                          ? 'bg-[var(--color-danger-soft)] text-[var(--color-danger)]'
                          : 'bg-[var(--color-warning-soft)] text-[var(--color-warning)]'
                      }`}
                    >
                      <Icon className="h-4 w-4" strokeWidth={1.75} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-[var(--color-text-primary)]">
                        {n.title}
                      </p>
                      <p className="mt-0.5 text-[11px] leading-snug text-[var(--color-text-secondary)]">
                        {n.message}
                      </p>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {browserPerm === 'default' && (
            <div className="border-t border-[var(--color-border-default)] bg-[var(--color-bg-subtle)]/50 px-4 py-2.5">
              <button
                type="button"
                onClick={() => void requestBrowserNotif()}
                className="w-full min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-xs font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
              >
                <BellRing className="h-3.5 w-3.5 text-[var(--color-primary)]" strokeWidth={1.75} />
                Aktifkan Notifikasi Browser
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
