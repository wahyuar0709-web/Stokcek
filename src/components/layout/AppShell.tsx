import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Boxes,
  Camera,
  ClipboardCheck,
  CloudOff,
  FileText,
  LayoutDashboard,
  LogOut,
  MoreHorizontal,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Printer,
  RefreshCw,
  Search,
  Settings,
  ShoppingCart,
  Sun,
  WifiOff,
  X,
} from 'lucide-react';
import type { ThemeMode } from '../../hooks/useTheme';
import type { AppNotification, AppRoute, AuthUser } from '../../types/inventory';
import { ROLE_LABELS } from '../../types/inventory';
import { NotificationPopover } from '../ui/NotificationPopover';
import { PWAInstallButton } from '../ui/PWAInstallButton';

interface AppShellProps {
  route: AppRoute;
  onNavigate: (route: AppRoute) => void;
  companyName: string;
  currentUser: AuthUser;
  onLogout: () => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
  globalSearch: string;
  onGlobalSearchChange: (value: string) => void;
  onSubmitGlobalSearch: () => void;
  onOpenScanner: () => void;
  isOnline: boolean;
  outboxCount: number;
  conflictCount: number;
  onOpenOfflineQueue: () => void;
  notifications: AppNotification[];
  readNotifIds: Set<string>;
  onMarkAllNotifRead: () => void;
  onSelectNotification: (notif: AppNotification) => void;
  reorderAlertCount: number;
  activeOpnameCount: number;
  children: React.ReactNode;
}

const ROUTE_TITLES: Record<AppRoute, string> = {
  dashboard: 'Ringkasan Gudang',
  inventory: 'Master Inventaris',
  transactions: 'Riwayat Transaksi',
  opname: 'Stock Opname',
  reorder: 'Reorder & Permintaan Beli',
  'stock-card': 'Kartu Stok PDF',
  labels: 'Label Rak & Barcode',
  settings: 'Pengaturan',
};

export const AppShell: React.FC<AppShellProps> = ({
  route,
  onNavigate,
  companyName,
  currentUser,
  onLogout,
  theme,
  onToggleTheme,
  globalSearch,
  onGlobalSearchChange,
  onSubmitGlobalSearch,
  onOpenScanner,
  isOnline,
  outboxCount,
  conflictCount,
  onOpenOfflineQueue,
  notifications,
  readNotifIds,
  onMarkAllNotifRead,
  onSelectNotification,
  reorderAlertCount,
  activeOpnameCount,
  children,
}) => {
  const [collapsed, setCollapsed] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreSheetRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!moreOpen) return;
    const prevFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    moreSheetRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMoreOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      if (prevFocused && document.contains(prevFocused)) {
        prevFocused.focus();
      }
    };
  }, [moreOpen]);

  const navItems: Array<{
    id: AppRoute;
    label: string;
    shortLabel: string;
    icon: React.FC<{ className?: string; strokeWidth?: number }>;
    count?: number;
  }> = [
    { id: 'dashboard', label: 'Ringkasan', shortLabel: 'Beranda', icon: LayoutDashboard },
    { id: 'inventory', label: 'Master Inventaris', shortLabel: 'Inventaris', icon: Boxes },
    { id: 'transactions', label: 'Transaksi', shortLabel: 'Transaksi', icon: ArrowLeftRight },
    {
      id: 'opname',
      label: 'Stock Opname',
      shortLabel: 'Opname',
      icon: ClipboardCheck,
      count: activeOpnameCount,
    },
    {
      id: 'reorder',
      label: 'Reorder & PR',
      shortLabel: 'Reorder',
      icon: ShoppingCart,
      count: reorderAlertCount,
    },
    { id: 'stock-card', label: 'Kartu Stok PDF', shortLabel: 'Kartu', icon: FileText },
    { id: 'labels', label: 'Label Barcode', shortLabel: 'Barcode', icon: Printer },
    { id: 'settings', label: 'Pengaturan', shortLabel: 'Atur', icon: Settings },
  ];

  const mobileSecondary = navItems.slice(4);
  const isMoreActive = mobileSecondary.some((item) => item.id === route);

  const handleNav = (id: AppRoute) => {
    onNavigate(id);
    setMoreOpen(false);
  };

  return (
    <div id="app-shell" className="min-h-screen flex bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)]">
      <a href="#main-content" className="skip-link">
        Lewati ke konten utama
      </a>

      {/* Desktop Sidebar */}
      <aside
        className={`hidden lg:flex flex-col shrink-0 border-r border-[var(--color-border-default)] bg-[var(--color-bg-surface)] transition-[width] duration-150 ${
          collapsed ? 'w-[72px]' : 'w-[244px]'
        }`}
        aria-label="Navigasi utama"
      >
        <div className="flex h-14 items-center justify-between gap-2 border-b border-[var(--color-border-default)] px-4">
          {!collapsed && (
            <button
              type="button"
              onClick={() => handleNav('dashboard')}
              className="flex items-center gap-2.5 text-left min-w-0"
            >
              <img
                src="/icon.svg"
                alt="Logo StokCek"
                className="h-7 w-7 shrink-0 rounded-md"
              />
              <span className="font-bold tracking-tight text-base text-[var(--color-text-primary)] truncate">
                StokCek
              </span>
            </button>
          )}
          {collapsed && (
            <button
              type="button"
              onClick={() => handleNav('dashboard')}
              aria-label="Beranda StokCek"
              className="mx-auto"
            >
              <img src="/icon.svg" alt="Logo StokCek" className="h-7 w-7 rounded-md" />
            </button>
          )}
          {!collapsed && (
            <button
              type="button"
              onClick={() => setCollapsed(true)}
              aria-label="Ciutkan navigasi samping"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[var(--color-text-muted)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)]"
            >
              <PanelLeftClose className="h-4 w-4" strokeWidth={1.75} />
            </button>
          )}
        </div>

        <nav className="flex-1 overflow-y-auto p-3 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = route === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNav(item.id)}
                title={collapsed ? item.label : undefined}
                aria-current={active ? 'page' : undefined}
                className={`w-full flex items-center gap-3 rounded-lg px-3 min-h-[40px] text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[var(--color-primary-soft)] text-[var(--color-primary)] font-semibold'
                    : 'text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)]'
                } ${collapsed ? 'justify-center px-0' : ''}`}
              >
                <Icon className="h-[18px] w-[18px] shrink-0" strokeWidth={1.75} />
                {!collapsed && (
                  <>
                    <span className="flex-1 text-left truncate">{item.label}</span>
                    {typeof item.count === 'number' && item.count > 0 && (
                      <span className="font-mono text-xs tabular-nums text-[var(--color-text-muted)]">
                        {item.count}
                      </span>
                    )}
                  </>
                )}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-[var(--color-border-default)] p-3">
          {collapsed ? (
            <button
              type="button"
              onClick={() => setCollapsed(false)}
              aria-label="Perluas navigasi samping"
              className="mx-auto flex h-10 w-10 items-center justify-center rounded-lg text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)]"
            >
              <PanelLeftOpen className="h-4 w-4" strokeWidth={1.75} />
            </button>
          ) : (
            <div className="rounded-lg bg-[var(--color-bg-subtle)] px-3 py-2.5 space-y-2">
              <div>
                <p className="text-xs font-semibold text-[var(--color-text-primary)] truncate">
                  {companyName}
                </p>
                <p className="mt-0.5 text-[11px] text-[var(--color-text-secondary)] truncate">
                  {currentUser.displayName} · {ROLE_LABELS[currentUser.role]}
                </p>
              </div>
              <button
                type="button"
                onClick={onLogout}
                className="w-full min-h-[34px] inline-flex items-center justify-center gap-1.5 rounded-md border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-2.5 text-xs font-semibold text-[var(--color-text-secondary)] hover:bg-[var(--color-danger-soft)] hover:text-[var(--color-danger)] hover:border-[var(--color-danger)]/40 transition-colors"
              >
                <LogOut className="h-3.5 w-3.5" strokeWidth={1.75} />
                Keluar
              </button>
            </div>
          )}
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Topbar */}
        <header className="sticky top-0 z-30 h-14 flex items-center justify-between gap-3 border-b border-[var(--color-border-default)] bg-[var(--color-bg-surface)] px-4 lg:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => handleNav('dashboard')}
              className="lg:hidden flex items-center shrink-0"
              aria-label="Beranda StokCek"
            >
              <img src="/icon.svg" alt="Logo StokCek" className="h-7 w-7 rounded-md" />
            </button>
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-bold tracking-tight text-[var(--color-text-primary)] truncate leading-tight">
                {ROUTE_TITLES[route]}
              </h1>
              <p className="lg:hidden text-[11px] font-medium text-[var(--color-text-muted)] truncate">
                {currentUser.displayName} · {ROLE_LABELS[currentUser.role]}
              </p>
            </div>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              onSubmitGlobalSearch();
            }}
            className="hidden md:flex items-center flex-1 max-w-sm relative"
            role="search"
          >
            <Search
              className="pointer-events-none absolute left-3 h-4 w-4 text-[var(--color-text-muted)]"
              strokeWidth={1.75}
            />
            <input
              type="search"
              value={globalSearch}
              onChange={(e) => onGlobalSearchChange(e.target.value)}
              placeholder="Cari SKU, nama barang, atau rak..."
              aria-label="Pencarian cepat inventaris"
              className="h-9 w-full rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-canvas)] pl-9 pr-3 text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)]"
            />
          </form>

          <div className="flex items-center gap-1 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={onOpenScanner}
              aria-label="Scan barcode lewat kamera"
              title="Scan Barcode"
              className="flex h-11 w-11 sm:h-9 sm:w-auto sm:px-2.5 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
            >
              <Camera className="h-5 w-5 sm:h-4 sm:w-4 text-[var(--color-primary)]" strokeWidth={1.75} />
              <span className="hidden xl:inline text-xs font-semibold">Scan</span>
            </button>

            {(outboxCount > 0 || !isOnline) && (
              <button
                type="button"
                onClick={onOpenOfflineQueue}
                aria-label={`Antrean sinkronisasi offline (${outboxCount} transaksi)`}
                className={`flex h-11 sm:h-9 px-2.5 shrink-0 items-center justify-center gap-1.5 rounded-lg border text-xs font-semibold ${
                  conflictCount > 0
                    ? 'border-[var(--color-danger)] bg-[var(--color-danger-soft)] text-[var(--color-danger)]'
                    : 'border-[var(--color-warning)]/60 bg-[var(--color-warning-soft)] text-[var(--color-warning)]'
                }`}
              >
                {outboxCount > 0 ? (
                  <RefreshCw className="h-3.5 w-3.5" strokeWidth={2} />
                ) : (
                  <CloudOff className="h-3.5 w-3.5" strokeWidth={2} />
                )}
                <span className="font-mono tabular-nums">{outboxCount}</span>
              </button>
            )}

            <NotificationPopover
              notifications={notifications}
              readIds={readNotifIds}
              onMarkAllRead={onMarkAllNotifRead}
              onSelectNotification={onSelectNotification}
            />

            <PWAInstallButton compact />

            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={theme === 'dark' ? 'Aktifkan mode terang' : 'Aktifkan mode gelap'}
              className="flex h-11 w-11 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)]"
            >
              {theme === 'dark' ? (
                <Sun className="h-5 w-5 sm:h-4 sm:w-4" strokeWidth={1.75} />
              ) : (
                <Moon className="h-5 w-5 sm:h-4 sm:w-4" strokeWidth={1.75} />
              )}
            </button>

            <button
              type="button"
              onClick={onLogout}
              aria-label="Keluar dari akun"
              title="Keluar"
              className="lg:hidden flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] text-[var(--color-text-secondary)] hover:bg-[var(--color-danger-soft)] hover:text-[var(--color-danger)]"
            >
              <LogOut className="h-5 w-5" strokeWidth={1.75} />
            </button>
          </div>
        </header>

        {/* Mobile Global Search (shown on dashboard/other views; Inventory has its own search bar) */}
        {route !== 'inventory' && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              onSubmitGlobalSearch();
            }}
            className="md:hidden px-4 py-2 border-b border-[var(--color-border-default)] bg-[var(--color-bg-surface)]"
            role="search"
          >
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[var(--color-text-muted)]"
                strokeWidth={1.75}
              />
              <input
                type="search"
                value={globalSearch}
                onChange={(e) => onGlobalSearchChange(e.target.value)}
                placeholder="Cari SKU, nama barang, atau rak..."
                aria-label="Pencarian cepat inventaris"
                className="h-11 w-full rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-canvas)] pl-9 pr-3 text-base text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)]"
              />
            </div>
          </form>
        )}

        {/* Connectivity & Role Notice */}
        {!isOnline && (
          <div
            role="status"
            aria-live="polite"
            className="flex flex-wrap items-center justify-center gap-2 border-b border-[var(--color-warning)]/40 bg-[var(--color-warning-soft)] px-4 py-2 text-xs font-medium text-[var(--color-warning)]"
          >
            <WifiOff className="h-4 w-4 shrink-0" strokeWidth={1.75} />
            <span>
              Mode Offline — Transaksi baru ditampung di antrean lokal{outboxCount > 0 ? ` (${outboxCount} menunggu sinkron)` : ''}.
            </span>
            <button
              type="button"
              onClick={onOpenOfflineQueue}
              className="underline font-semibold hover:opacity-80"
            >
              Lihat Antrean
            </button>
          </div>
        )}

        {currentUser.role === 'viewer' && (
          <div
            role="status"
            className="flex items-center justify-center gap-2 border-b border-[var(--color-info)]/30 bg-[var(--color-info-soft)] px-4 py-1.5 text-xs font-medium text-[var(--color-info)]"
          >
            <span>
              Mode <strong>Viewer (Baca Saja)</strong> — Anda dapat melihat stok, foto barang, dan mencetak kartu stok PDF. Hubungi Admin bila memerlukan akses edit.
            </span>
          </div>
        )}

        {/* Main Viewport */}
        <main
          id="main-content"
          className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 py-5 pb-24 lg:pb-8"
        >
          {children}
        </main>
      </div>

      {/* Mobile Bottom Navigation (5 items, >= 48px touch targets) */}
      <nav
        aria-label="Navigasi bawah mobile"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-30 h-16 border-t border-[var(--color-border-default)] bg-[var(--color-bg-surface)] grid grid-cols-5"
      >
        {navItems.slice(0, 4).map((item) => {
          const Icon = item.icon;
          const active = route === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleNav(item.id)}
              aria-current={active ? 'page' : undefined}
              className={`flex flex-col items-center justify-center gap-1 min-h-[48px] text-[11px] font-medium ${
                active
                  ? 'text-[var(--color-primary)] font-semibold'
                  : 'text-[var(--color-text-secondary)]'
              }`}
            >
              <Icon className="h-5 w-5" strokeWidth={1.75} />
              <span className="truncate max-w-full px-1">{item.shortLabel}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setMoreOpen(true)}
          aria-expanded={moreOpen}
          className={`flex flex-col items-center justify-center gap-1 min-h-[48px] text-[11px] font-medium ${
            isMoreActive || moreOpen
              ? 'text-[var(--color-primary)] font-semibold'
              : 'text-[var(--color-text-secondary)]'
          }`}
        >
          <MoreHorizontal className="h-5 w-5" strokeWidth={1.75} />
          <span>Lainnya</span>
        </button>
      </nav>

      {/* Mobile More Menu Sheet */}
      {moreOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Menu Lainnya"
          className="lg:hidden fixed inset-0 z-50 bg-slate-950/50 flex items-end"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMoreOpen(false);
          }}
        >
          <div
            ref={moreSheetRef}
            tabIndex={-1}
            className="w-full rounded-t-2xl border-t border-[var(--color-border-default)] bg-[var(--color-bg-surface)] p-4 pb-8 focus:outline-none"
          >
            <div className="flex items-center justify-between pb-3 border-b border-[var(--color-border-default)]">
              <span className="text-sm font-semibold">Menu Lainnya</span>
              <button
                type="button"
                onClick={() => setMoreOpen(false)}
                aria-label="Tutup menu"
                className="flex h-12 w-12 items-center justify-center rounded-lg hover:bg-[var(--color-bg-subtle)]"
              >
                <X className="h-5 w-5" strokeWidth={1.75} />
              </button>
            </div>
            <div className="mt-3 grid grid-cols-1 gap-1.5">
              {mobileSecondary.map((item) => {
                const Icon = item.icon;
                const active = route === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleNav(item.id)}
                    className={`flex items-center gap-3 min-h-[48px] rounded-lg px-3.5 text-sm font-medium ${
                      active
                        ? 'bg-[var(--color-primary-soft)] text-[var(--color-primary)] font-semibold'
                        : 'text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]'
                    }`}
                  >
                    <Icon className="h-5 w-5 shrink-0" strokeWidth={1.75} />
                    <span className="flex-1 text-left">{item.label}</span>
                    {typeof item.count === 'number' && item.count > 0 && (
                      <span className="font-mono text-xs tabular-nums text-[var(--color-text-muted)]">
                        {item.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
