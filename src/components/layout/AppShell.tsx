import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useBackClose } from '../../utils/backHistory';
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Boxes,
  Camera,
  ClipboardCheck,
  CloudOff,
  FileText,
  LayoutDashboard,
  LogOut,
  MapPin,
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
import { APP_VERSION } from '../../utils/appVersion';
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
  canEdit?: boolean;
  onQuickTx?: (mode: 'IN' | 'OUT') => void;
  children: React.ReactNode;
}

const ROUTE_TITLES: Record<AppRoute, string> = {
  dashboard: 'Ringkasan Gudang',
  inventory: 'Stok Barang',
  'rack-map': 'Peta Rak Gudang',
  transactions: 'Riwayat Transaksi',
  opname: 'Stock Opname',
  reorder: 'Reorder & PR',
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
  canEdit = false,
  onQuickTx,
  children,
}) => {
  const [collapsed, setCollapsed] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);

  useBackClose(moreOpen, () => setMoreOpen(false));
  const [lastSecondaryRoute, setLastSecondaryRoute] = useState<AppRoute | null>(() => {
    try {
      const saved = window.localStorage.getItem('stokcek_last_secondary_route');
      if (
        saved === 'rack-map' ||
        saved === 'transactions' ||
        saved === 'reorder' ||
        saved === 'stock-card' ||
        saved === 'labels' ||
        saved === 'settings'
      ) {
        return saved;
      }
    } catch {
      // Ignore storage access errors
    }
    return null;
  });
  const moreSheetRef = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLElement>(null);

  const prevRouteRef = useRef<AppRoute>(route);

  useEffect(() => {
    document.title = `${ROUTE_TITLES[route]} — StokCek`;
  }, [route]);

  // Reset scroll to top whenever route changes, before child effects run so
  // intentional targeted scrolling inside RackMapView stays intact.
  useLayoutEffect(() => {
    if (prevRouteRef.current !== route) {
      prevRouteRef.current = route;
      if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
        window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
      }
    }
  }, [route]);

  useEffect(() => {
    if (!moreOpen) return;
    const prevBodyOverflow = document.body.style.overflow;
    const prevDocOverflow = document.documentElement.style.overflow;
    const prevBodyOverscroll = document.body.style.overscrollBehavior;
    const prevDocOverscroll = document.documentElement.style.overscrollBehavior;
    const prevFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;

    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
    document.body.style.overscrollBehavior = 'none';
    document.documentElement.style.overscrollBehavior = 'none';

    moreSheetRef.current?.focus();

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMoreOpen(false);
    };
    const onTouchMove = (e: TouchEvent) => {
      const sheet = moreSheetRef.current;
      if (!sheet) return;
      const target = e.target instanceof Node ? e.target : null;
      // Block background page scroll/rubber-banding on touch devices (especially iOS Safari)
      if (!target || !sheet.contains(target)) {
        e.preventDefault();
        return;
      }
      // Also prevent scroll chaining when the sheet itself does not overflow vertically
      if (sheet.scrollHeight <= sheet.clientHeight) {
        e.preventDefault();
      }
    };

    window.addEventListener('keydown', onKey);
    document.addEventListener('touchmove', onTouchMove, { passive: false });
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('touchmove', onTouchMove);
      document.body.style.overflow = prevBodyOverflow;
      document.documentElement.style.overflow = prevDocOverflow;
      document.body.style.overscrollBehavior = prevBodyOverscroll;
      document.documentElement.style.overscrollBehavior = prevDocOverscroll;
      if (prevFocused && document.contains(prevFocused)) {
        prevFocused.focus();
      }
    };
  }, [moreOpen]);

  const navItems: Array<{
    id: AppRoute;
    label: string;
    shortLabel: string;
    group: 'Operasional' | 'Pengadaan & Audit' | 'Dokumen & Sistem';
    icon: React.FC<{ className?: string; strokeWidth?: number }>;
    count?: number;
  }> = [
    { id: 'dashboard', label: 'Ringkasan', shortLabel: 'Beranda', group: 'Operasional', icon: LayoutDashboard },
    { id: 'inventory', label: 'Master Inventaris', shortLabel: 'Stok', group: 'Operasional', icon: Boxes },
    { id: 'rack-map', label: 'Peta Rak', shortLabel: 'Peta', group: 'Operasional', icon: MapPin },
    { id: 'transactions', label: 'Transaksi', shortLabel: 'Transaksi', group: 'Operasional', icon: ArrowLeftRight },
    {
      id: 'opname',
      label: 'Stock Opname',
      shortLabel: 'Opname',
      group: 'Pengadaan & Audit',
      icon: ClipboardCheck,
      count: activeOpnameCount,
    },
    {
      id: 'reorder',
      label: 'Reorder & PR',
      shortLabel: 'Reorder',
      group: 'Pengadaan & Audit',
      icon: ShoppingCart,
      count: reorderAlertCount,
    },
    { id: 'stock-card', label: 'Kartu Stok PDF', shortLabel: 'Kartu', group: 'Dokumen & Sistem', icon: FileText },
    { id: 'labels', label: 'Label Barcode', shortLabel: 'Barcode', group: 'Dokumen & Sistem', icon: Printer },
    { id: 'settings', label: 'Pengaturan', shortLabel: 'Atur', group: 'Dokumen & Sistem', icon: Settings },
  ];

  const navGroups: Array<'Operasional' | 'Pengadaan & Audit' | 'Dokumen & Sistem'> = [
    'Operasional',
    'Pengadaan & Audit',
    'Dokumen & Sistem',
  ];

  const userInitials = currentUser.displayName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('') || 'SC';

  const mobileSecondaryIds: AppRoute[] = ['rack-map', 'transactions', 'reorder', 'stock-card', 'labels', 'settings'];
  const mobileSecondary = mobileSecondaryIds
    .map((id) => navItems.find((n) => n.id === id)!)
    .filter(Boolean);
  const isMoreActive = mobileSecondary.some((item) => item.id === route);
  const moreAlertCount = mobileSecondary.reduce((acc, item) => acc + (item.count ?? 0), 0);

  const handleNav = (id: AppRoute) => {
    if (mobileSecondaryIds.includes(id)) {
      setLastSecondaryRoute(id);
      try {
        window.localStorage.setItem('stokcek_last_secondary_route', id);
      } catch {
        // Ignore storage errors
      }
    }
    onNavigate(id);
    setMoreOpen(false);
  };

  return (
    <div id="app-shell" className="min-h-screen flex bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)]">
      <a
        href="#main-content"
        className="skip-link"
        onClick={(e) => {
          e.preventDefault();
          const target = mainRef.current ?? document.getElementById('main-content');
          target?.focus();
          target?.scrollIntoView({ block: 'start' });
        }}
      >
        Lewati ke konten utama
      </a>

      {/* Desktop Sidebar */}
      <aside
        className={`hidden lg:flex lg:sticky lg:top-0 lg:h-screen lg:self-start flex-col shrink-0 border-r border-[var(--color-border-default)] bg-[var(--color-bg-surface)] transition-[width] duration-150 ${
          collapsed ? 'w-[72px]' : 'w-[244px]'
        }`}
        aria-label="Navigasi utama"
      >
        <div
          className={`flex items-center border-b border-[var(--color-border-default)] ${
            collapsed
              ? 'flex-col gap-2 py-3 px-2'
              : 'h-14 justify-between gap-2 px-4'
          }`}
        >
          <button
            type="button"
            onClick={() => handleNav('dashboard')}
            aria-label={collapsed ? 'Beranda StokCek' : undefined}
            className="flex items-center gap-2.5 text-left min-w-0"
          >
            <img
              src="/icon.svg"
              alt="Logo StokCek"
              className="h-7 w-7 shrink-0 rounded-md"
            />
            {!collapsed && (
              <span className="font-bold tracking-tight text-base text-[var(--color-text-primary)] truncate">
                StokCek
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            aria-label={collapsed ? 'Perluas navigasi samping' : 'Ciutkan navigasi samping'}
            title={collapsed ? 'Perluas menu' : 'Ciutkan menu'}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-[var(--color-text-muted)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)]"
          >
            {collapsed ? (
              <PanelLeftOpen className="h-4 w-4" strokeWidth={1.75} />
            ) : (
              <PanelLeftClose className="h-4 w-4" strokeWidth={1.75} />
            )}
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto p-3 space-y-5">
          {navGroups.map((group) => {
            const groupItems = navItems.filter((item) => item.group === group);
            return (
              <div key={group} className="space-y-1">
                {!collapsed && (
                  <p className="px-3 pb-1 text-[11px] font-semibold tracking-wide text-[var(--color-text-muted)]">
                    {group}
                  </p>
                )}
                {groupItems.map((item) => {
                  const Icon = item.icon;
                  const active = route === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleNav(item.id)}
                      title={collapsed ? item.label : undefined}
                      aria-current={active ? 'page' : undefined}
                      className={`w-full flex items-center gap-3 rounded-xl px-3 min-h-[40px] text-sm transition-all duration-150 whitespace-nowrap active:scale-[0.985] ${
                        active
                          ? 'bg-[var(--color-primary-soft)] text-[var(--color-primary)] font-semibold'
                          : 'text-[var(--color-text-secondary)] font-medium hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)]'
                      } ${collapsed ? 'justify-center px-0' : ''}`}
                    >
                      <Icon className="h-[18px] w-[18px] shrink-0" strokeWidth={active ? 2.1 : 1.75} />
                      {!collapsed && (
                        <>
                          <span className="flex-1 text-left truncate">{item.label}</span>
                          {typeof item.count === 'number' && item.count > 0 && (
                            <span className="font-mono text-xs font-semibold tabular-nums text-[var(--color-primary)]">
                              {item.count}
                            </span>
                          )}
                        </>
                      )}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </nav>

        <div className="border-t border-[var(--color-border-default)] p-3">
          {collapsed ? (
            <button
              type="button"
              onClick={onLogout}
              aria-label="Keluar dari akun"
              title={`Keluar (${currentUser.displayName})`}
              data-testid="logout-button-collapsed"
              className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] text-[var(--color-text-secondary)] hover:bg-[var(--color-danger-soft)] hover:text-[var(--color-danger)] hover:border-[var(--color-danger)]/40 transition-colors"
            >
              <LogOut className="h-4 w-4" strokeWidth={1.75} />
            </button>
          ) : (
            <div className="rounded-xl bg-[var(--color-bg-subtle)]/80 px-3 py-3 space-y-2.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <div
                  aria-hidden="true"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--color-primary)] text-xs font-bold text-[var(--color-on-primary)]"
                >
                  {userInitials}
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[var(--color-text-primary)] truncate">
                    {currentUser.displayName}
                  </p>
                  <p className="text-[11px] text-[var(--color-text-secondary)] truncate">
                    {ROLE_LABELS[currentUser.role]} · {companyName}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onLogout}
                data-testid="logout-button"
                className="w-full min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-2.5 text-xs font-semibold text-[var(--color-text-secondary)] hover:bg-[var(--color-danger-soft)] hover:text-[var(--color-danger)] hover:border-[var(--color-danger)]/40 active:scale-[0.985] transition-all"
              >
                <LogOut className="h-3.5 w-3.5" strokeWidth={1.75} />
                Keluar
              </button>
              <p
                data-testid="app-version-sidebar"
                className="text-center font-mono text-[10px] text-[var(--color-text-muted)]"
              >
                StokCek v{APP_VERSION}
              </p>
            </div>
          )}
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Topbar */}
        <header className="sticky top-0 z-30 h-14 flex items-center justify-between gap-3 border-b border-[var(--color-border-default)] glass-surface px-4 lg:px-6">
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
              <p className="lg:hidden text-xs font-medium text-[var(--color-text-muted)] truncate">
                {currentUser.displayName} · {ROLE_LABELS[currentUser.role]}
              </p>
            </div>
          </div>

          {route !== 'inventory' && (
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
          )}

          <div className="flex items-center gap-1 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={onOpenScanner}
              aria-label="Scan barcode lewat kamera"
              title="Scan Barcode"
              data-testid="barcode-scan-button"
              className="hidden lg:flex h-11 min-w-[44px] px-3 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
            >
              <Camera className="h-4 w-4 text-[var(--color-primary)]" strokeWidth={1.75} />
              <span className="hidden xl:inline text-xs font-semibold">Scan</span>
            </button>

            {(outboxCount > 0 || !isOnline) && (
              <button
                type="button"
                onClick={onOpenOfflineQueue}
                aria-label={`Antrean sinkronisasi offline (${outboxCount} transaksi)`}
                className={`flex min-h-[48px] min-w-[48px] sm:min-h-0 sm:min-w-0 sm:h-9 px-2.5 shrink-0 items-center justify-center gap-1.5 rounded-lg border text-xs font-semibold ${
                  conflictCount > 0
                    ? 'border-[var(--color-danger)] bg-[var(--color-danger-soft)] text-[var(--color-danger)]'
                    : 'border-[var(--color-warning)]/60 bg-[var(--color-warning-soft)] text-[var(--color-warning)]'
                }`}
              >
                {outboxCount > 0 ? (
                  <RefreshCw className="h-4 w-4 sm:h-3.5 sm:w-3.5" strokeWidth={2} />
                ) : (
                  <CloudOff className="h-4 w-4 sm:h-3.5 sm:w-3.5" strokeWidth={2} />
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

            <div className="hidden sm:inline-flex">
              <PWAInstallButton compact />
            </div>

            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={theme === 'dark' ? 'Aktifkan mode terang' : 'Aktifkan mode gelap'}
              data-testid="theme-toggle-button"
              className="hidden lg:flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)]"
            >
              {theme === 'dark' ? (
                <Sun className="h-4 w-4" strokeWidth={1.75} />
              ) : (
                <Moon className="h-4 w-4" strokeWidth={1.75} />
              )}
            </button>
          </div>
        </header>

        {/* Mobile Global Search (only on Beranda; Stok has its own search bar and other pages are focused task views) */}
        {route === 'dashboard' && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              onSubmitGlobalSearch();
            }}
            className="md:hidden px-4 py-2 border-b border-[var(--color-border-default)] bg-[var(--color-bg-surface)]"
            role="search"
          >
            <div className="relative flex items-center">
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
                className={`h-12 w-full rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-canvas)] pl-9 text-base text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] ${
                  globalSearch ? 'pr-12' : 'pr-3'
                }`}
              />
              {globalSearch && (
                <button
                  type="button"
                  onClick={() => onGlobalSearchChange('')}
                  aria-label="Hapus pencarian"
                  className="absolute right-0 flex h-12 w-12 items-center justify-center rounded-r-lg text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)]"
                >
                  <X className="h-4 w-4" strokeWidth={2} />
                </button>
              )}
            </div>
          </form>
        )}

        {/* Mobile Quick Masuk / Keluar Bar (only on Stok Barang & Riwayat Transaksi for editors) */}
        {canEdit && onQuickTx && (route === 'inventory' || route === 'transactions') && (
          <div
            role="group"
            aria-label="Aksi cepat transaksi mobile"
            className="lg:hidden grid grid-cols-2 gap-2 px-4 py-2 border-b border-[var(--color-border-default)] bg-[var(--color-bg-surface)]"
          >
            <button
              type="button"
              onClick={() => onQuickTx('IN')}
              data-testid="mobile-quick-in-button"
              className="min-h-[48px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--color-success)] px-3 text-sm font-semibold text-[var(--color-on-success)] active:scale-[0.98] transition-transform"
            >
              <ArrowDownLeft className="h-4 w-4" strokeWidth={2.25} />
              Masuk
            </button>
            <button
              type="button"
              onClick={() => onQuickTx('OUT')}
              data-testid="mobile-quick-out-button"
              className="min-h-[48px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--color-danger)] px-3 text-sm font-semibold text-[var(--color-on-danger)] active:scale-[0.98] transition-transform"
            >
              <ArrowUpRight className="h-4 w-4" strokeWidth={2.25} />
              Keluar
            </button>
          </div>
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
          ref={mainRef}
          id="main-content"
          tabIndex={-1}
          className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 py-5 pb-[calc(6rem+env(safe-area-inset-bottom))] lg:pb-8 focus:outline-none"
        >
          <div key={route} className="anim-fade-up">
            {children}
          </div>
        </main>
      </div>

      {/* Mobile Bottom Navigation: Beranda | Stok | Scan (center, big) | Opname | Lainnya */}
      <nav
        aria-label="Navigasi bawah mobile"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-30 border-t border-[var(--color-border-default)] glass-surface pb-[env(safe-area-inset-bottom)]"
      >
        <div className="h-16 max-w-lg mx-auto grid grid-cols-5 items-center">
          {(
            [
              { id: 'dashboard', label: 'Beranda', icon: LayoutDashboard, badge: 0 },
              { id: 'inventory', label: 'Stok', icon: Boxes, badge: 0 },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = route === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNav(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`flex flex-col items-center justify-center gap-0.5 min-h-[52px] text-xs transition-colors ${
                  active
                    ? 'text-[var(--color-primary)] font-semibold'
                    : 'text-[var(--color-text-secondary)] font-medium'
                }`}
              >
                <span
                  className={`flex h-7 w-12 items-center justify-center rounded-full transition-colors ${
                    active ? 'bg-[var(--color-primary-soft)]' : ''
                  }`}
                >
                  <Icon className="h-5 w-5" strokeWidth={active ? 2.25 : 1.75} />
                </span>
                <span className="truncate max-w-full px-1 leading-tight">{item.label}</span>
              </button>
            );
          })}

          <div className="flex items-center justify-center -mt-5">
            <button
              type="button"
              onClick={onOpenScanner}
              aria-label="Scan barcode barang atau rak"
              data-testid="barcode-scan-button-mobile"
              className="flex flex-col items-center justify-center h-[60px] w-[60px] rounded-2xl bg-[var(--color-primary)] text-[var(--color-on-primary)] ring-4 ring-[var(--color-bg-surface)] border border-[var(--color-primary)]/20 shadow-md active:scale-[0.97] transition-transform"
            >
              <Camera className="h-6 w-6" strokeWidth={2} />
              <span className="mt-0.5 text-xs font-bold leading-none">Scan</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => handleNav('opname')}
            aria-current={route === 'opname' ? 'page' : undefined}
            aria-label={
              activeOpnameCount > 0 ? `Opname (${activeOpnameCount} aktif)` : 'Opname'
            }
            className={`flex flex-col items-center justify-center gap-0.5 min-h-[52px] text-xs transition-colors ${
              route === 'opname'
                ? 'text-[var(--color-primary)] font-semibold'
                : 'text-[var(--color-text-secondary)] font-medium'
            }`}
          >
            <span
              className={`relative flex h-7 w-12 items-center justify-center rounded-full transition-colors ${
                route === 'opname' ? 'bg-[var(--color-primary-soft)]' : ''
              }`}
            >
              <ClipboardCheck className="h-5 w-5" strokeWidth={route === 'opname' ? 2.25 : 1.75} />
              {activeOpnameCount > 0 && (
                <span className="absolute -top-1 right-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[var(--color-primary)] px-1 font-mono text-xs font-bold leading-none text-[var(--color-on-primary)] tabular-nums">
                  {activeOpnameCount > 9 ? '9+' : activeOpnameCount}
                </span>
              )}
            </span>
            <span className="truncate max-w-full px-1 leading-tight">Opname</span>
          </button>

          <button
            type="button"
            onClick={() => setMoreOpen(true)}
            aria-haspopup="dialog"
            aria-controls="mobile-more-sheet"
            aria-expanded={moreOpen}
            aria-label={
              moreAlertCount > 0
                ? `Menu lainnya (${moreAlertCount} peringatan)`
                : 'Menu lainnya'
            }
            className={`flex flex-col items-center justify-center gap-0.5 min-h-[52px] text-xs transition-colors ${
              isMoreActive || moreOpen
                ? 'text-[var(--color-primary)] font-semibold'
                : 'text-[var(--color-text-secondary)] font-medium'
            }`}
          >
            <span
              className={`relative flex h-7 w-12 items-center justify-center rounded-full transition-colors ${
                isMoreActive || moreOpen ? 'bg-[var(--color-primary-soft)]' : ''
              }`}
            >
              <MoreHorizontal className="h-5 w-5" strokeWidth={isMoreActive || moreOpen ? 2.25 : 1.75} />
              {moreAlertCount > 0 && (
                <span className="absolute -top-1 right-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[var(--color-warning)] px-1 font-mono text-xs font-bold leading-none text-white dark:text-slate-950 tabular-nums">
                  {moreAlertCount > 9 ? '9+' : moreAlertCount}
                </span>
              )}
            </span>
            <span className="truncate max-w-full px-1 leading-tight">Lainnya</span>
          </button>
        </div>
      </nav>

      {/* Mobile More Menu Sheet */}
      {moreOpen && (
        <div
          id="mobile-more-sheet"
          role="dialog"
          aria-modal="true"
          aria-label="Menu Lainnya"
          className="lg:hidden fixed inset-0 z-50 bg-slate-950/45 backdrop-blur-[2px] flex items-end overscroll-contain anim-fade-in"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMoreOpen(false);
          }}
        >
          <div
            ref={moreSheetRef}
            tabIndex={-1}
            className="w-full max-h-[85vh] overflow-y-auto overscroll-contain touch-pan-y rounded-t-3xl border-t border-[var(--color-border-default)] bg-[var(--color-bg-surface)] px-4 pt-2 pb-[calc(2rem+env(safe-area-inset-bottom))] shadow-2xl anim-sheet-in focus:outline-none"
          >
            <div
              aria-hidden="true"
              className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-[var(--color-border-strong)]"
            />
            <div className="flex items-center justify-between pb-3 border-b border-[var(--color-border-default)]">
              <div className="min-w-0">
                <span className="text-sm font-semibold">Menu Lainnya</span>
                <p className="text-xs text-[var(--color-text-muted)] truncate">
                  {currentUser.displayName} · {ROLE_LABELS[currentUser.role]}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMoreOpen(false)}
                aria-label="Tutup menu"
                className="flex h-12 w-12 items-center justify-center rounded-lg hover:bg-[var(--color-bg-subtle)]"
              >
                <X className="h-5 w-5" strokeWidth={1.75} />
              </button>
            </div>
            <div className="mt-3 grid grid-cols-1 gap-1">
              {mobileSecondary.map((item) => {
                const Icon = item.icon;
                const active = route === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    onClick={() => handleNav(item.id)}
                    className={`flex items-center gap-3 min-h-[48px] rounded-lg px-3.5 text-sm font-medium ${
                      active
                        ? 'bg-[var(--color-primary-soft)] text-[var(--color-primary)] font-semibold'
                        : 'text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]'
                    }`}
                  >
                    <Icon className="h-5 w-5 shrink-0" strokeWidth={1.75} />
                    <span className="flex-1 text-left">{item.label}</span>
                    {lastSecondaryRoute === item.id && !active && (
                      <span className="text-[11px] font-medium text-[var(--color-text-muted)]">
                        Terakhir
                      </span>
                    )}
                    {typeof item.count === 'number' && item.count > 0 && (
                      <span className="font-mono text-xs tabular-nums text-[var(--color-text-muted)]">
                        {item.count}
                      </span>
                    )}
                  </button>
                );
              })}

              <div className="my-2 border-t border-[var(--color-border-default)]" />

              <div className="sm:hidden">
                <PWAInstallButton fullWidth />
              </div>

              <button
                type="button"
                data-testid="theme-toggle-button-mobile"
                onClick={() => {
                  onToggleTheme();
                  setMoreOpen(false);
                }}
                className="flex items-center gap-3 min-h-[48px] rounded-lg px-3.5 text-sm font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
              >
                {theme === 'dark' ? (
                  <Sun className="h-5 w-5 shrink-0" strokeWidth={1.75} />
                ) : (
                  <Moon className="h-5 w-5 shrink-0" strokeWidth={1.75} />
                )}
                <span className="flex-1 text-left">
                  {theme === 'dark' ? 'Tema: Mode Terang' : 'Tema: Mode Gelap'}
                </span>
              </button>

              <button
                type="button"
                data-testid="logout-button-mobile"
                onClick={() => {
                  setMoreOpen(false);
                  onLogout();
                }}
                className="flex items-center gap-3 min-h-[48px] rounded-lg px-3.5 text-sm font-semibold text-[var(--color-danger)] hover:bg-[var(--color-danger-soft)]"
              >
                <LogOut className="h-5 w-5 shrink-0" strokeWidth={1.75} />
                <span className="flex-1 text-left">Keluar</span>
              </button>

              <p
                data-testid="app-version-mobile"
                className="pt-2 text-center font-mono text-[11px] text-[var(--color-text-muted)]"
              >
                StokCek v{APP_VERSION}
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
