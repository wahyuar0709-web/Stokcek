import React from 'react';
import { formatDateTimeID } from '../../domain/dates';
import type { AppRoute, AuthUser } from '../../types/inventory';

type SkeletonProps =
  | {
      variant: 'boot';
      slow?: boolean;
      lastSyncedAt?: string | null;
      onRetry?: () => void;
      onBackToLogin?: () => void;
    }
  | {
      variant: 'workspace';
      user: AuthUser;
      route: AppRoute;
      slow?: boolean;
      lastSyncedAt?: string | null;
      onRetry?: () => void;
      onBackToLogin?: () => void;
    }
  | {
      variant: 'section';
    };

function getInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'SC';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

const ROUTE_LABELS: Record<AppRoute, string> = {
  dashboard: 'Ringkasan',
  inventory: 'Master Inventaris',
  'rack-map': 'Peta Rak',
  transactions: 'Transaksi',
  opname: 'Stock Opname',
  reorder: 'Reorder & PR',
  'stock-card': 'Kartu Stok PDF',
  labels: 'Label Barcode',
  settings: 'Pengaturan',
};

const ContentSkeleton: React.FC<{ compact?: boolean }> = ({ compact = false }) => (
  <div className="space-y-5 anim-fade-in" aria-hidden="true">
    {/* Header skeleton */}
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <div className="space-y-2">
        <div className="h-6 w-48 rounded-lg skeleton-shimmer" />
        <div className="h-3.5 w-64 max-w-full rounded-md skeleton-shimmer" />
      </div>
      {!compact && (
        <div className="flex items-center gap-2">
          <div className="h-10 w-32 rounded-xl skeleton-shimmer" />
          <div className="h-10 w-32 rounded-xl skeleton-shimmer" />
        </div>
      )}
    </div>

    {/* KPI row */}
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
      {[0, 1, 2, 3].map((idx) => (
        <div
          key={idx}
          className="card-surface rounded-2xl p-4 sm:p-5 space-y-3"
        >
          <div className="flex items-center justify-between">
            <div className="h-3.5 w-24 rounded-md skeleton-shimmer" />
            <div className="h-8 w-8 rounded-xl skeleton-shimmer" />
          </div>
          <div className="h-7 w-20 rounded-lg skeleton-shimmer" />
          <div className="h-1.5 w-full rounded-full skeleton-shimmer" />
        </div>
      ))}
    </div>

    {/* Main content panel */}
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      <div className="lg:col-span-8 card-surface rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div className="h-4 w-40 rounded-md skeleton-shimmer" />
          <div className="h-8 w-32 rounded-lg skeleton-shimmer" />
        </div>
        <div className="h-48 sm:h-56 w-full rounded-xl skeleton-shimmer" />
      </div>
      <div className="lg:col-span-4 card-surface rounded-2xl p-4 sm:p-5 space-y-3">
        <div className="h-4 w-36 rounded-md skeleton-shimmer" />
        {[0, 1, 2, 3].map((idx) => (
          <div key={idx} className="flex items-center gap-3 py-1.5">
            <div className="h-9 w-9 shrink-0 rounded-xl skeleton-shimmer" />
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="h-3.5 w-4/5 rounded-md skeleton-shimmer" />
              <div className="h-2.5 w-1/2 rounded-md skeleton-shimmer" />
            </div>
          </div>
        ))}
      </div>
    </div>
  </div>
);

export const AppLoadingSkeleton: React.FC<SkeletonProps> = (props) => {
  if (props.variant === 'section') {
    return (
      <div role="status" aria-live="polite" aria-label="Memuat halaman">
        <span className="sr-only">Memuat halaman...</span>
        <ContentSkeleton compact />
      </div>
    );
  }

  if (props.variant === 'boot') {
    const { slow = false, lastSyncedAt, onRetry, onBackToLogin } = props;
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--color-bg-canvas)] px-4">
        <div
          role="status"
          aria-live="polite"
          className="w-full max-w-xs text-center space-y-5 anim-fade-in"
        >
          <div className="flex flex-col items-center gap-3">
            <img
              src="/icon.svg"
              alt="Logo StokCek"
              className="h-12 w-12 rounded-2xl shadow-sm"
            />
            <span className="text-lg font-bold tracking-tight text-[var(--color-text-primary)]">
              StokCek
            </span>
          </div>

          <div
            className="mx-auto h-1 w-40 rounded-full progress-indeterminate"
            aria-hidden="true"
          />

          <span className="sr-only">Menyiapkan aplikasi StokCek...</span>

          {slow && (
            <div className="card-surface rounded-2xl p-4 space-y-3 anim-fade-up">
              <p className="text-xs leading-relaxed text-[var(--color-text-secondary)]">
                Koneksi membutuhkan waktu lebih lama dari biasanya. Anda dapat mencoba ulang atau kembali ke halaman masuk.
              </p>
              {lastSyncedAt && (
                <p className="text-[11px] font-mono text-[var(--color-text-muted)]">
                  Sinkron terakhir: {formatDateTimeID(lastSyncedAt)}
                </p>
              )}
              <div className="flex flex-col sm:flex-row items-center justify-center gap-2 pt-0.5">
                {onRetry && (
                  <button
                    type="button"
                    onClick={onRetry}
                    className="w-full sm:w-auto min-h-[40px] rounded-xl bg-[var(--color-primary)] px-4 text-xs font-semibold text-[var(--color-on-primary)]"
                  >
                    Coba Lagi
                  </button>
                )}
                {onBackToLogin && (
                  <button
                    type="button"
                    onClick={onBackToLogin}
                    className="w-full sm:w-auto min-h-[40px] rounded-xl border border-[var(--color-border-strong)] px-4 text-xs font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
                  >
                    Kembali ke Login
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  // Workspace shell skeleton (mirrors AppShell geometry right after login)
  const { user, route, slow = false, lastSyncedAt, onRetry, onBackToLogin } = props;
  const initials = getInitials(user.displayName || user.username || 'SC');

  return (
    <div
      className="min-h-screen flex bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)]"
      role="status"
      aria-live="polite"
      aria-label="Menyiapkan data gudang"
    >
      <span className="sr-only">Menyiapkan data gudang...</span>

      {/* Top slim indeterminate rail */}
      <div className="fixed top-0 inset-x-0 z-50 h-[3px] progress-indeterminate pointer-events-none" aria-hidden="true" />

      {/* Desktop sidebar rail */}
      <aside
        aria-hidden="true"
        className="hidden lg:flex w-64 shrink-0 flex-col border-r border-[var(--color-border-default)] bg-[var(--color-bg-surface)]"
      >
        <div className="h-16 flex items-center gap-2.5 px-5 border-b border-[var(--color-border-default)]">
          <img src="/icon.svg" alt="" className="h-8 w-8 rounded-lg" />
          <div className="min-w-0">
            <div className="text-sm font-bold leading-tight text-[var(--color-text-primary)]">
              StokCek
            </div>
            <div className="text-[11px] text-[var(--color-text-muted)]">
              Inventaris Gudang
            </div>
          </div>
        </div>
        <div className="flex-1 p-3.5 space-y-5">
          {[3, 2, 3].map((count, groupIdx) => (
            <div key={groupIdx} className="space-y-1.5">
              <div className="h-2.5 w-20 mx-2.5 rounded skeleton-shimmer" />
              {Array.from({ length: count }).map((_, itemIdx) => (
                <div
                  key={itemIdx}
                  className="flex items-center gap-2.5 px-2.5 py-2 rounded-xl"
                >
                  <div className="h-4 w-4 rounded skeleton-shimmer" />
                  <div className="h-3.5 flex-1 max-w-[130px] rounded skeleton-shimmer" />
                </div>
              ))}
            </div>
          ))}
        </div>
        <div className="p-3.5 border-t border-[var(--color-border-default)]">
          <div className="flex items-center gap-2.5 rounded-xl bg-[var(--color-bg-subtle)] p-2.5">
            <div className="h-8 w-8 shrink-0 rounded-full bg-[var(--color-primary-soft)] text-[var(--color-primary)] flex items-center justify-center text-xs font-bold">
              {initials}
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-xs font-semibold text-[var(--color-text-primary)]">
                {user.displayName}
              </div>
              <div className="truncate text-[11px] capitalize text-[var(--color-text-muted)]">
                {user.role}
              </div>
            </div>
          </div>
        </div>
      </aside>

      {/* Main area */}
      <div className="min-w-0 flex-1 flex flex-col">
        <header className="sticky top-0 z-20 h-16 glass-surface border-b border-[var(--color-border-default)] flex items-center justify-between gap-3 px-4 lg:px-6">
          <div className="flex items-center gap-2.5 min-w-0">
            <img src="/icon.svg" alt="" className="lg:hidden h-7 w-7 rounded-md shrink-0" />
            <span className="truncate text-sm font-semibold text-[var(--color-text-primary)]">
              {ROUTE_LABELS[route] ?? 'Ringkasan'}
            </span>
          </div>
          <div className="hidden sm:flex items-center gap-2">
            <div className="h-9 w-52 rounded-xl skeleton-shimmer" />
            <div className="h-9 w-9 rounded-xl skeleton-shimmer" />
          </div>
          <div className="lg:hidden h-8 w-8 rounded-full bg-[var(--color-primary-soft)] text-[var(--color-primary)] flex items-center justify-center text-xs font-bold shrink-0">
            {initials}
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-6 pb-24 lg:pb-8 max-w-[1440px] w-full mx-auto">
          <ContentSkeleton />
        </main>

        {/* Recovery bar ONLY if loading takes longer than normal */}
        {slow && (
          <div className="fixed bottom-4 inset-x-4 z-40 mx-auto max-w-lg card-surface rounded-2xl border-[var(--color-border-strong)] p-3.5 shadow-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3 anim-fade-up">
            <div className="min-w-0 space-y-0.5">
              <p className="text-xs font-medium text-[var(--color-text-primary)]">
                Menunggu respons server lebih lama dari biasanya...
              </p>
              {lastSyncedAt && (
                <p className="text-[11px] font-mono text-[var(--color-text-muted)]">
                  Sinkron terakhir: {formatDateTimeID(lastSyncedAt)}
                </p>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {onRetry && (
                <button
                  type="button"
                  onClick={onRetry}
                  className="min-h-[36px] rounded-lg bg-[var(--color-primary)] px-3 text-xs font-semibold text-[var(--color-on-primary)]"
                >
                  Muat Ulang
                </button>
              )}
              {onBackToLogin && (
                <button
                  type="button"
                  onClick={onBackToLogin}
                  className="min-h-[36px] rounded-lg border border-[var(--color-border-strong)] px-3 text-xs font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
                >
                  Keluar
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
