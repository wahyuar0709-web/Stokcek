import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  History,
  Paperclip,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import { formatDateTimeID } from '../domain/dates';
import { formatQty } from '../domain/qty';
import type { InventoryTransaction, TransactionType } from '../types/inventory';
import { TX_TYPE_LABELS } from '../types/inventory';
import { AuthImage } from '../components/ui/AuthImage';
import { EmptyState } from '../components/ui/EmptyState';
import { ImageLightbox } from '../components/ui/ImageLightbox';
import { Modal } from '../components/ui/Modal';
import { TxTypeText } from '../components/ui/StatusIndicators';
import type { TxModalMode } from '../components/modals/TransactionModal';

export interface TransactionsFilterState {
  typeFilter: 'all' | TransactionType;
  search: string;
  dateFrom: string;
  dateTo: string;
  department: string;
}

export interface TransactionsServerPagination {
  page: number;
  pageSize: number;
  totalCount: number;
  loading: boolean;
  typeFilter: 'all' | TransactionType;
  search: string;
  dateFrom?: string;
  dateTo?: string;
  department?: string;
  onPageChange: (nextPage: number) => void;
  onFilterChange: (
    nextType: 'all' | TransactionType,
    nextSearch: string,
    extra?: { dateFrom?: string; dateTo?: string; department?: string }
  ) => void;
}

interface TransactionsViewProps {
  transactions: InventoryTransaction[];
  canEdit: boolean;
  onOpenTx: (mode: TxModalMode) => void;
  onOpenAiInvoice?: () => void;
  onOpenBulkTransfer?: () => void;
  onSelectItem: (itemId: string) => void;
  serverPagination?: TransactionsServerPagination;
  departmentSuggestions?: string[];
}

function toWibDateStr(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

export const TransactionsView: React.FC<TransactionsViewProps> = ({
  transactions,
  canEdit,
  onOpenTx,
  onOpenAiInvoice,
  onOpenBulkTransfer,
  onSelectItem,
  serverPagination,
  departmentSuggestions = [],
}) => {
  const [localTypeFilter, setLocalTypeFilter] = useState<'all' | TransactionType>('all');
  const [localQuery, setLocalQuery] = useState('');
  const [localDateFrom, setLocalDateFrom] = useState('');
  const [localDateTo, setLocalDateTo] = useState('');
  const [localDept, setLocalDept] = useState('');

  const [serverDraftQuery, setServerDraftQuery] = useState(serverPagination?.search ?? '');
  const [serverDraftDept, setServerDraftDept] = useState(serverPagination?.department ?? '');
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [mobileActionsOpen, setMobileActionsOpen] = useState(false);
  const mobileActionsRef = useRef<HTMLDivElement | null>(null);
  const [previewTx, setPreviewTx] = useState<InventoryTransaction | null>(null);
  const [lightboxMediaId, setLightboxMediaId] = useState<string | null>(null);

  useEffect(() => {
    if (!mobileActionsOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (mobileActionsRef.current && !mobileActionsRef.current.contains(e.target as Node)) {
        setMobileActionsOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileActionsOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [mobileActionsOpen]);

  const hasServerPagination = Boolean(serverPagination);
  const serverSearch = serverPagination?.search ?? '';
  const serverTypeFilter = serverPagination?.typeFilter ?? 'all';
  const serverDateFrom = serverPagination?.dateFrom ?? '';
  const serverDateTo = serverPagination?.dateTo ?? '';
  const serverDept = serverPagination?.department ?? '';
  const serverOnFilterChange = serverPagination?.onFilterChange;

  const typeFilter = hasServerPagination ? serverTypeFilter : localTypeFilter;
  const query = hasServerPagination ? serverDraftQuery : localQuery;
  const dateFrom = hasServerPagination ? serverDateFrom : localDateFrom;
  const dateTo = hasServerPagination ? serverDateTo : localDateTo;
  const deptValue = hasServerPagination ? serverDraftDept : localDept;

  const invalidDateRange = Boolean(dateFrom && dateTo && dateFrom > dateTo);

  // Keep draft search/dept synced if parent resets them externally
  useEffect(() => {
    if (hasServerPagination) {
      setServerDraftQuery(serverSearch);
    }
  }, [hasServerPagination, serverSearch]);

  useEffect(() => {
    if (hasServerPagination) {
      setServerDraftDept(serverDept);
    }
  }, [hasServerPagination, serverDept]);

  // Debounce server search & department inputs by 250ms
  useEffect(() => {
    if (!hasServerPagination || !serverOnFilterChange) return;
    const trimmedQ = serverDraftQuery.trim();
    const trimmedDept = serverDraftDept.trim();
    if (trimmedQ === serverSearch.trim() && trimmedDept === serverDept.trim()) return;
    const timer = window.setTimeout(() => {
      serverOnFilterChange(serverTypeFilter, trimmedQ, {
        dateFrom: serverDateFrom,
        dateTo: serverDateTo,
        department: trimmedDept,
      });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [
    hasServerPagination,
    serverDraftQuery,
    serverDraftDept,
    serverSearch,
    serverDept,
    serverTypeFilter,
    serverDateFrom,
    serverDateTo,
    serverOnFilterChange,
  ]);

  const deptOptions = useMemo(() => {
    const set = new Set<string>();
    for (const s of departmentSuggestions) {
      const clean = s.trim();
      if (clean) set.add(clean);
    }
    for (const tx of transactions) {
      const clean = (tx.counterparty || '').trim();
      if (clean) set.add(clean);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'id'));
  }, [departmentSuggestions, transactions]);

  const activeFilterCount =
    (typeFilter !== 'all' ? 1 : 0) +
    (dateFrom ? 1 : 0) +
    (dateTo ? 1 : 0) +
    (deptValue.trim() ? 1 : 0);

  const hasAnyFilter = activeFilterCount > 0 || Boolean(query.trim());

  const filtered = useMemo(() => {
    if (hasServerPagination) return transactions;
    const q = localQuery.trim().toLowerCase();
    const dept = localDept.trim().toLowerCase();
    return transactions.filter((tx) => {
      if (localTypeFilter !== 'all' && tx.type !== localTypeFilter) return false;
      if (dept && !(tx.counterparty || '').toLowerCase().includes(dept)) return false;
      if (!invalidDateRange && (localDateFrom || localDateTo)) {
        const day = toWibDateStr(tx.createdAt);
        if (localDateFrom && day < localDateFrom) return false;
        if (localDateTo && day > localDateTo) return false;
      }
      if (q) {
        const hay = [
          tx.id,
          tx.sku,
          tx.itemName,
          tx.lotNumber,
          tx.referenceDoc,
          tx.counterparty,
          tx.actorName,
          tx.fromLocation ?? '',
          tx.toLocation ?? '',
          tx.reason,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    hasServerPagination,
    transactions,
    localTypeFilter,
    localQuery,
    localDept,
    localDateFrom,
    localDateTo,
    invalidDateRange,
  ]);

  const totalPages = serverPagination
    ? Math.max(1, Math.ceil(serverPagination.totalCount / Math.max(1, serverPagination.pageSize)))
    : 1;

  const handleResetFilters = () => {
    if (hasServerPagination && serverOnFilterChange) {
      setServerDraftQuery('');
      setServerDraftDept('');
      serverOnFilterChange('all', '', { dateFrom: '', dateTo: '', department: '' });
    } else {
      setLocalTypeFilter('all');
      setLocalQuery('');
      setLocalDateFrom('');
      setLocalDateTo('');
      setLocalDept('');
    }
  };

  const applyServerDate = (nextFrom: string, nextTo: string) => {
    if (!serverOnFilterChange) return;
    if (nextFrom && nextTo && nextFrom > nextTo) {
      // Wait for user to correct invalid range before querying
      serverOnFilterChange(serverTypeFilter, serverDraftQuery.trim(), {
        dateFrom: nextFrom,
        dateTo: nextTo,
        department: serverDraftDept.trim(),
      });
      return;
    }
    serverOnFilterChange(serverTypeFilter, serverDraftQuery.trim(), {
      dateFrom: nextFrom,
      dateTo: nextTo,
      department: serverDraftDept.trim(),
    });
  };

  const handleExportCSV = () => {
    const headers = [
      'ID Transaksi',
      'Waktu',
      'Jenis',
      'SKU',
      'Nama Barang',
      'Lot',
      'Jumlah',
      'Satuan',
      'Saldo Sebelum',
      'Saldo Sesudah',
      'Dari Lokasi',
      'Ke Lokasi',
      'Dokumen',
      'Departemen / Pihak Terkait',
      'Alasan',
      'Petugas',
    ];
    const escape = (val: string | number | undefined) => {
      const raw = String(val ?? '');
      const safe =
        typeof val === 'string' && /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const rows = filtered.map((tx) =>
      [
        tx.id,
        formatDateTimeID(tx.createdAt),
        TX_TYPE_LABELS[tx.type],
        tx.sku,
        tx.itemName,
        tx.lotNumber,
        tx.signedDelta !== 0 ? tx.signedDelta : tx.qty,
        tx.unit,
        tx.balanceBefore,
        tx.balanceAfter,
        tx.fromLocation ?? '',
        tx.toLocation ?? '',
        tx.referenceDoc,
        tx.counterparty,
        tx.reason,
        tx.actorName,
      ]
        .map(escape)
        .join(',')
    );
    const csv = '\uFEFF' + [headers.map(escape).join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `stokcek-ledger-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const controlCls =
    'min-h-[44px] sm:min-h-[38px] rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-base sm:text-sm text-[var(--color-text-primary)] transition-colors focus:border-[var(--color-primary)] focus:outline-none';

  return (
    <div className="space-y-4">
      {/* Header & Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <p className="text-sm text-[var(--color-text-secondary)]">
          Ledger transaksi bersifat permanen (<em>immutable</em>) — koreksi saldo selalu melalui penyesuaian baru.
        </p>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {canEdit && (
            <>
              <button
                type="button"
                onClick={() => onOpenTx('IN')}
                className="min-h-[48px] sm:min-h-[40px] inline-flex items-center gap-1.5 rounded-xl bg-[var(--color-success)] px-3 sm:px-3.5 text-sm font-semibold text-[var(--color-on-success)] hover:opacity-95 active:scale-[0.98] transition-all whitespace-nowrap"
              >
                <ArrowDownLeft className="h-4 w-4" strokeWidth={2} />
                IN
              </button>
              <button
                type="button"
                onClick={() => onOpenTx('OUT')}
                className="min-h-[48px] sm:min-h-[40px] inline-flex items-center gap-1.5 rounded-xl bg-[var(--color-danger)] px-3 sm:px-3.5 text-sm font-semibold text-[var(--color-on-danger)] hover:opacity-95 active:scale-[0.98] transition-all whitespace-nowrap"
              >
                <ArrowUpRight className="h-4 w-4" strokeWidth={2} />
                OUT
              </button>
              <button
                type="button"
                onClick={() => onOpenTx('TRANSFER')}
                className="min-h-[48px] sm:min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 sm:px-3.5 text-sm font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] active:scale-[0.98] transition-all whitespace-nowrap"
              >
                <ArrowLeftRight className="h-4 w-4" strokeWidth={1.75} />
                Transfer
              </button>
              {onOpenBulkTransfer && (
                <button
                  type="button"
                  onClick={onOpenBulkTransfer}
                  data-testid="transactions-bulk-transfer-button"
                  className="hidden sm:inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3.5 text-sm font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] active:scale-[0.98] transition-all whitespace-nowrap"
                >
                  <ArrowLeftRight className="h-4 w-4 text-[var(--color-primary)]" strokeWidth={1.75} />
                  Pindah Massal
                </button>
              )}
              {onOpenAiInvoice && (
                <button
                  type="button"
                  onClick={onOpenAiInvoice}
                  data-testid="transactions-ai-invoice-button"
                  className="hidden sm:inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--color-primary)]/40 bg-[var(--color-primary-soft)] px-3.5 text-sm font-semibold text-[var(--color-primary)] hover:opacity-90 active:scale-[0.98] transition-all whitespace-nowrap"
                >
                  <Sparkles className="h-4 w-4" strokeWidth={1.75} />
                  Scan Surat Jalan
                </button>
              )}
            </>
          )}
          {/* Desktop Export CSV */}
          <button
            type="button"
            onClick={handleExportCSV}
            disabled={filtered.length === 0}
            className="hidden sm:inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3.5 text-sm font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] disabled:opacity-40 transition-all whitespace-nowrap"
          >
            <Download className="h-4 w-4" strokeWidth={1.75} />
            Ekspor CSV
          </button>
          {/* Mobile secondary actions dropdown ("Aksi") */}
          <div ref={mobileActionsRef} className="relative sm:hidden">
            <button
              type="button"
              data-testid="transactions-mobile-actions-btn"
              aria-haspopup="menu"
              aria-expanded={mobileActionsOpen}
              onClick={() => setMobileActionsOpen((open) => !open)}
              className="min-h-[48px] inline-flex items-center gap-1 rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-sm font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] active:scale-[0.98] transition-all whitespace-nowrap"
            >
              <span>Aksi</span>
              <ChevronDown
                className={`h-4 w-4 transition-transform ${mobileActionsOpen ? 'rotate-180' : ''}`}
                strokeWidth={1.75}
              />
            </button>
            {mobileActionsOpen && (
              <div
                role="menu"
                aria-label="Aksi transaksi lainnya"
                className="absolute right-0 top-full z-30 mt-1.5 w-52 rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] p-1.5 shadow-lg space-y-0.5"
              >
                {canEdit && onOpenBulkTransfer && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMobileActionsOpen(false);
                      onOpenBulkTransfer();
                    }}
                    className="w-full min-h-[44px] flex items-center gap-2 rounded-lg px-3 text-left text-sm font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
                  >
                    <ArrowLeftRight className="h-4 w-4 shrink-0 text-[var(--color-primary)]" strokeWidth={1.75} />
                    <span>Pindah Massal</span>
                  </button>
                )}
                {canEdit && onOpenAiInvoice && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMobileActionsOpen(false);
                      onOpenAiInvoice();
                    }}
                    className="w-full min-h-[44px] flex items-center gap-2 rounded-lg px-3 text-left text-sm font-semibold text-[var(--color-primary)] hover:bg-[var(--color-primary-soft)]"
                  >
                    <Sparkles className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                    <span>Scan Surat Jalan</span>
                  </button>
                )}
                <button
                  type="button"
                  role="menuitem"
                  disabled={filtered.length === 0}
                  onClick={() => {
                    setMobileActionsOpen(false);
                    handleExportCSV();
                  }}
                  className="w-full min-h-[44px] flex items-center gap-2 rounded-lg px-3 text-left text-sm font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] disabled:opacity-40"
                >
                  <Download className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                  <span>Ekspor CSV</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Filters Card */}
      <div className="card-surface rounded-2xl p-3.5 sm:p-4 space-y-3">
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[var(--color-text-muted)]"
              strokeWidth={1.75}
            />
            <input
              type="search"
              value={query}
              onChange={(e) => {
                const next = e.target.value;
                if (hasServerPagination) setServerDraftQuery(next);
                else setLocalQuery(next);
              }}
              placeholder="Cari ID transaksi, SKU, lot, dokumen PO/WO, petugas..."
              aria-label="Cari riwayat transaksi"
              className={`${controlCls} w-full pl-9 pr-3 placeholder:text-[var(--color-text-muted)]`}
            />
          </div>
          <button
            type="button"
            onClick={() => setMobileFiltersOpen((v) => !v)}
            aria-expanded={mobileFiltersOpen}
            aria-label="Buka atau tutup filter transaksi"
            className={`lg:hidden flex h-[44px] sm:h-[38px] shrink-0 items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-all ${
              mobileFiltersOpen || activeFilterCount > 0
                ? 'border-[var(--color-primary)] bg-[var(--color-primary-soft)] text-[var(--color-primary)]'
                : 'border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] text-[var(--color-text-secondary)]'
            }`}
          >
            <SlidersHorizontal className="h-4 w-4" strokeWidth={1.75} />
            <span>Filter</span>
            {activeFilterCount > 0 && (
              <span className="font-mono tabular-nums">({activeFilterCount})</span>
            )}
          </button>
        </div>

        <div
          className={`${
            mobileFiltersOpen ? 'grid anim-fade-in' : 'hidden'
          } lg:grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5 items-end`}
        >
          <div className="lg:col-span-3">
            <label htmlFor="tx-type-filter" className="block text-[11px] font-semibold text-[var(--color-text-secondary)] mb-1">
              Jenis Transaksi
            </label>
            <select
              id="tx-type-filter"
              aria-label="Filter jenis transaksi"
              value={typeFilter}
              onChange={(e) => {
                const next = e.target.value as 'all' | TransactionType;
                if (hasServerPagination && serverOnFilterChange) {
                  serverOnFilterChange(next, serverDraftQuery.trim(), {
                    dateFrom: serverDateFrom,
                    dateTo: serverDateTo,
                    department: serverDraftDept.trim(),
                  });
                } else {
                  setLocalTypeFilter(next);
                }
              }}
              className={`${controlCls} w-full`}
            >
              <option value="all">Semua Jenis</option>
              <option value="IN">Barang Masuk (IN)</option>
              <option value="OUT">Barang Keluar (OUT)</option>
              <option value="TRANSFER">Transfer Bin</option>
              <option value="ADJUST">Penyesuaian Opname</option>
              <option value="QUARANTINE">Karantina</option>
            </select>
          </div>

          <div className="lg:col-span-3">
            <label htmlFor="tx-dept-filter" className="block text-[11px] font-semibold text-[var(--color-text-secondary)] mb-1">
              Departemen / Pihak Terkait
            </label>
            <input
              id="tx-dept-filter"
              type="text"
              list="tx-dept-options"
              value={deptValue}
              onChange={(e) => {
                const next = e.target.value;
                if (hasServerPagination) setServerDraftDept(next);
                else setLocalDept(next);
              }}
              placeholder="Semua (mis. Produksi, Supplier...)"
              aria-label="Filter departemen atau pihak terkait"
              className={`${controlCls} w-full placeholder:text-[var(--color-text-muted)]`}
            />
            <datalist id="tx-dept-options">
              {deptOptions.map((opt) => (
                <option key={opt} value={opt} />
              ))}
            </datalist>
          </div>

          <div className="lg:col-span-2">
            <label htmlFor="tx-date-from" className="block text-[11px] font-semibold text-[var(--color-text-secondary)] mb-1">
              Dari Tanggal
            </label>
            <input
              id="tx-date-from"
              type="date"
              value={dateFrom}
              onChange={(e) => {
                const next = e.target.value;
                if (hasServerPagination) applyServerDate(next, serverDateTo);
                else setLocalDateFrom(next);
              }}
              className={`${controlCls} w-full font-mono`}
            />
          </div>

          <div className="lg:col-span-2">
            <label htmlFor="tx-date-to" className="block text-[11px] font-semibold text-[var(--color-text-secondary)] mb-1">
              Sampai Tanggal
            </label>
            <input
              id="tx-date-to"
              type="date"
              value={dateTo}
              onChange={(e) => {
                const next = e.target.value;
                if (hasServerPagination) applyServerDate(serverDateFrom, next);
                else setLocalDateTo(next);
              }}
              className={`${controlCls} w-full font-mono`}
            />
          </div>

          <div className="lg:col-span-2 flex items-end">
            <button
              type="button"
              disabled={!hasAnyFilter}
              onClick={handleResetFilters}
              className="w-full min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-subtle)] px-3 text-xs font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-canvas)] disabled:opacity-40 transition-colors"
            >
              <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.75} />
              Reset Filter
            </button>
          </div>
        </div>

        {invalidDateRange && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-xl border border-[var(--color-danger)]/40 bg-[var(--color-danger-soft)] px-3 py-2 text-xs font-medium text-[var(--color-danger)]"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" strokeWidth={2} />
            Rentang tanggal tidak valid: &quot;Dari Tanggal&quot; tidak boleh lebih baru dari &quot;Sampai Tanggal&quot;.
          </div>
        )}
      </div>

      {/* Meta Summary */}
      {serverPagination && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--color-text-secondary)] px-0.5">
          <span>
            {serverPagination.loading
              ? 'Memuat halaman transaksi...'
              : `Menampilkan ${filtered.length} dari ${serverPagination.totalCount.toLocaleString('id-ID')} transaksi (${serverPagination.pageSize} per halaman).`}
          </span>
          <span className="font-mono tabular-nums">
            Halaman {serverPagination.page} / {totalPages}
          </span>
        </div>
      )}

      {serverPagination?.loading && filtered.length === 0 ? (
        <div className="card-surface rounded-2xl p-5 space-y-3">
          {[0, 1, 2, 3, 4].map((idx) => (
            <div key={idx} className="h-11 w-full rounded-xl skeleton-shimmer" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={History}
          title="Belum ada transaksi yang sesuai"
          description={
            hasAnyFilter
              ? 'Coba ubah rentang tanggal, departemen, atau kata kunci pencarian.'
              : 'Catat penerimaan atau pengeluaran barang untuk melihat jejak audit.'
          }
          action={
            hasAnyFilter ? (
              <button
                type="button"
                onClick={handleResetFilters}
                className="min-h-[40px] rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-4 text-xs font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
              >
                Reset Semua Filter
              </button>
            ) : undefined
          }
        />
      ) : (
        <>
          {/* Mobile Card List */}
          <div className="md:hidden space-y-2.5">
            {filtered.map((tx) => (
              <div
                key={tx.id}
                className="card-surface rounded-2xl p-3.5 space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <TxTypeText type={tx.type} />
                    <button
                      type="button"
                      onClick={() => onSelectItem(tx.itemId)}
                      className="mt-1 block text-left"
                    >
                      <p className="text-sm font-semibold text-[var(--color-text-primary)] leading-snug">
                        {tx.itemName}
                      </p>
                      <p className="font-mono text-[11px] text-[var(--color-text-muted)]">
                        {tx.sku} · {tx.lotNumber}
                      </p>
                    </button>
                  </div>
                  <div className="text-right shrink-0">
                    <p
                      className={`font-mono text-sm font-bold tabular-nums ${
                        tx.signedDelta > 0
                          ? 'text-[var(--color-success)]'
                          : tx.signedDelta < 0
                            ? 'text-[var(--color-danger)]'
                            : 'text-[var(--color-info)]'
                      }`}
                    >
                      {tx.signedDelta > 0 ? '+' : tx.signedDelta < 0 ? '−' : ''}
                      {formatQty(tx.qty, tx.unit)}
                    </p>
                    <p className="mt-0.5 font-mono text-[11px] tabular-nums text-[var(--color-text-muted)]">
                      Saldo: {formatQty(tx.balanceAfter, tx.unit)}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--color-border-default)] text-[11px] text-[var(--color-text-secondary)]">
                  <div className="min-w-0 space-y-0.5">
                    <p className="font-mono text-[var(--color-text-primary)] truncate">
                      {tx.fromLocation && tx.toLocation && tx.fromLocation !== tx.toLocation
                        ? `${tx.fromLocation} → ${tx.toLocation}`
                        : tx.toLocation || tx.fromLocation || '—'}{' '}
                      · {tx.referenceDoc || 'Tanpa dok.'}
                    </p>
                    <p className="text-[var(--color-text-muted)] truncate">
                      {formatDateTimeID(tx.createdAt)} · {tx.counterparty ? `${tx.counterparty} · ` : ''}{tx.actorName}
                    </p>
                  </div>
                  {tx.attachmentIds && tx.attachmentIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setPreviewTx(tx)}
                      aria-label={`Lihat lampiran surat jalan ${tx.referenceDoc || tx.id}`}
                      className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-subtle)] px-2.5 text-xs font-semibold text-[var(--color-primary)]"
                    >
                      <Paperclip className="h-3.5 w-3.5" strokeWidth={2} />
                      {tx.attachmentIds.length}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* Desktop Table */}
          <div className="hidden md:block card-surface rounded-2xl overflow-hidden lg:overflow-visible">
            <div className="overflow-x-auto max-h-[68vh] overflow-y-auto lg:overflow-visible lg:max-h-none">
              <table className="w-full text-sm">
                <thead className="sticky top-0 lg:top-14 z-10 bg-[var(--color-bg-subtle)]/95 backdrop-blur-sm border-b border-[var(--color-border-default)] text-left text-[11px] font-semibold text-[var(--color-text-secondary)]">
                  <tr>
                    <th className="py-3 pl-4 pr-3">Waktu / ID</th>
                    <th className="hidden 2xl:table-cell py-3 px-3">Jenis</th>
                    <th className="py-3 px-3">Barang</th>
                    <th className="hidden 2xl:table-cell py-3 px-3">Lot &amp; Lokasi</th>
                    <th className="hidden 2xl:table-cell py-3 px-3">Dokumen / Departemen</th>
                    <th className="py-3 px-3 text-right">Perubahan</th>
                    <th className="py-3 pl-3 pr-4 text-right">Saldo Akhir</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border-default)]">
                  {filtered.map((tx) => (
                    <tr key={tx.id} className="hover:bg-[var(--color-bg-subtle)]/55 transition-colors">
                      <td className="py-3 pl-4 pr-3 whitespace-nowrap align-top">
                        <p className="text-xs font-medium text-[var(--color-text-primary)]">
                          {formatDateTimeID(tx.createdAt)}
                        </p>
                        <p className="mt-0.5 font-mono text-[11px] text-[var(--color-text-muted)]">
                          {tx.id}
                        </p>
                        <div className="mt-1 2xl:hidden">
                          <TxTypeText type={tx.type} />
                        </div>
                      </td>
                      <td className="hidden 2xl:table-cell py-3 px-3">
                        <TxTypeText type={tx.type} />
                      </td>
                      <td className="py-3 px-3 2xl:max-w-[240px] min-w-0 align-top">
                        <button
                          type="button"
                          onClick={() => onSelectItem(tx.itemId)}
                          className="text-left hover:text-[var(--color-primary)] transition-colors max-w-full"
                        >
                          <p className="font-medium text-[var(--color-text-primary)] break-words">
                            {tx.itemName}
                          </p>
                          <p className="font-mono text-[11px] text-[var(--color-text-muted)]">
                            {tx.sku}
                          </p>
                        </button>
                        <div className="mt-1.5 space-y-0.5 text-[11px] text-[var(--color-text-secondary)] 2xl:hidden">
                          <p className="font-mono">
                            Lot {tx.lotNumber} ·{' '}
                            {tx.fromLocation && tx.toLocation && tx.fromLocation !== tx.toLocation
                              ? `${tx.fromLocation} → ${tx.toLocation}`
                              : tx.toLocation || tx.fromLocation || '—'}
                          </p>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <span className="font-mono text-[var(--color-text-primary)]">
                              {tx.referenceDoc || '—'}
                            </span>
                            {tx.attachmentIds && tx.attachmentIds.length > 0 && (
                              <button
                                type="button"
                                onClick={() => setPreviewTx(tx)}
                                aria-label={`Lihat lampiran surat jalan ${tx.referenceDoc || tx.id}`}
                                className="inline-flex items-center gap-1 rounded-md border border-[var(--color-border-strong)] bg-[var(--color-bg-subtle)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--color-primary)] hover:opacity-85"
                              >
                                <Paperclip className="h-3 w-3" strokeWidth={2} />
                                {tx.attachmentIds.length}
                              </button>
                            )}
                            <span className="text-[var(--color-text-muted)]">
                              {tx.counterparty || '—'} · {tx.actorName}
                            </span>
                          </div>
                        </div>
                      </td>
                      <td className="hidden 2xl:table-cell py-3 px-3 font-mono text-xs text-[var(--color-text-secondary)] whitespace-nowrap">
                        <p>{tx.lotNumber}</p>
                        <p className="text-[11px] text-[var(--color-text-muted)]">
                          {tx.fromLocation && tx.toLocation && tx.fromLocation !== tx.toLocation
                            ? `${tx.fromLocation} → ${tx.toLocation}`
                            : tx.toLocation || tx.fromLocation || '—'}
                        </p>
                      </td>
                      <td className="hidden 2xl:table-cell py-3 px-3 text-xs text-[var(--color-text-secondary)]">
                        <div className="flex items-center gap-2">
                          <p className="font-mono text-[var(--color-text-primary)] whitespace-nowrap">
                            {tx.referenceDoc || '—'}
                          </p>
                          {tx.attachmentIds && tx.attachmentIds.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setPreviewTx(tx)}
                              aria-label={`Lihat lampiran surat jalan ${tx.referenceDoc || tx.id}`}
                              className="inline-flex items-center gap-1 rounded-md border border-[var(--color-border-strong)] bg-[var(--color-bg-subtle)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--color-primary)] hover:opacity-85"
                            >
                              <Paperclip className="h-3 w-3" strokeWidth={2} />
                              {tx.attachmentIds.length}
                            </button>
                          )}
                        </div>
                        <p className="text-[11px] text-[var(--color-text-muted)] truncate max-w-[200px]">
                          {tx.counterparty || '—'} · {tx.actorName}
                        </p>
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold whitespace-nowrap align-top">
                        <span
                          className={
                            tx.signedDelta > 0
                              ? 'text-[var(--color-success)]'
                              : tx.signedDelta < 0
                                ? 'text-[var(--color-danger)]'
                                : 'text-[var(--color-info)]'
                          }
                        >
                          {tx.signedDelta > 0 ? '+' : tx.signedDelta < 0 ? '−' : ''}
                          {formatQty(tx.qty, tx.unit)}
                        </span>
                      </td>
                      <td className="py-3 pl-3 pr-4 text-right font-mono tabular-nums font-medium text-[var(--color-text-primary)] whitespace-nowrap align-top">
                        {formatQty(tx.balanceAfter, tx.unit)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {serverPagination && totalPages > 1 && (
            <div className="card-surface flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl px-4 py-3">
              <p className="text-xs text-[var(--color-text-secondary)]">
                Halaman <strong className="font-mono text-[var(--color-text-primary)]">{serverPagination.page}</strong> dari{' '}
                <strong className="font-mono text-[var(--color-text-primary)]">{totalPages}</strong> ·{' '}
                <span className="font-mono tabular-nums">{serverPagination.totalCount.toLocaleString('id-ID')}</span> transaksi
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={serverPagination.loading || serverPagination.page <= 1}
                  onClick={() => serverPagination.onPageChange(serverPagination.page - 1)}
                  className="min-h-[44px] sm:min-h-[36px] inline-flex items-center gap-1 rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-xs font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] disabled:opacity-40"
                >
                  <ChevronLeft className="h-4 w-4" strokeWidth={2} />
                  Sebelumnya
                </button>
                <button
                  type="button"
                  disabled={serverPagination.loading || serverPagination.page >= totalPages}
                  onClick={() => serverPagination.onPageChange(serverPagination.page + 1)}
                  className="min-h-[44px] sm:min-h-[36px] inline-flex items-center gap-1 rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-xs font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] disabled:opacity-40"
                >
                  Berikutnya
                  <ChevronRight className="h-4 w-4" strokeWidth={2} />
                </button>
              </div>
            </div>
          )}
        </>
      )}

      <Modal
        open={Boolean(previewTx)}
        onClose={() => {
          setPreviewTx(null);
          setLightboxMediaId(null);
        }}
        title={previewTx ? `Lampiran Surat Jalan · ${previewTx.referenceDoc || previewTx.id}` : 'Lampiran'}
        subtitle={previewTx ? `${previewTx.sku} — ${previewTx.itemName}` : undefined}
        size="lg"
      >
        <div className="space-y-4">
          {previewTx?.attachmentIds?.map((mediaId) => (
            <button
              key={mediaId}
              type="button"
              onClick={() => setLightboxMediaId(mediaId)}
              aria-label="Lihat foto surat jalan ukuran penuh"
              className="w-full rounded-xl border border-[var(--color-border-default)] overflow-hidden bg-[var(--color-bg-subtle)] cursor-zoom-in hover:ring-2 hover:ring-[var(--color-primary)]/60"
            >
              <AuthImage
                mediaId={mediaId}
                alt={`Foto surat jalan ${previewTx.referenceDoc || previewTx.id}`}
                className="w-full max-h-[65vh] object-contain"
              />
            </button>
          ))}
          {Boolean(previewTx?.attachmentIds?.length) && (
            <p className="text-center text-xs text-[var(--color-text-muted)]">
              Ketuk foto untuk melihat layar penuh &amp; memperbesar.
            </p>
          )}
        </div>
      </Modal>

      <ImageLightbox
        open={Boolean(lightboxMediaId && previewTx)}
        mediaId={lightboxMediaId}
        alt={previewTx ? `Surat Jalan · ${previewTx.referenceDoc || previewTx.id}` : 'Lampiran'}
        caption={previewTx ? `${previewTx.sku} — ${previewTx.itemName}` : undefined}
        onClose={() => setLightboxMediaId(null)}
      />
    </div>
  );
};
