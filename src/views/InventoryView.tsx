import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUp,
  ArrowUpDown,
  ArrowUpRight,
  Boxes,
  Calendar,
  Camera,
  ChevronDown,
  Download,
  FileSpreadsheet,
  Loader2,
  Plus,
  ScanSearch,
  Search,
  SlidersHorizontal,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import {
  addDaysISO,
  classifyExpiry,
  formatDateID,
  getTodayWIB,
  isDateInRangeWIB,
} from '../domain/dates';
import { sortPositionsFEFO } from '../domain/fefo';
import { formatQty } from '../domain/qty';
import type {
  CriticalityLevel,
  InventoryItem,
  ItemCategory,
  StockBatch,
  WarehouseLocation,
} from '../types/inventory';
import { CATEGORY_LABELS } from '../types/inventory';
import { AuthImage } from '../components/ui/AuthImage';
import { EmptyState } from '../components/ui/EmptyState';
import { ImageLightbox } from '../components/ui/ImageLightbox';
import { RackCode } from '../components/ui/RackCode';
import {
  CriticalityLabel,
  ExpiryLabel,
  getItemStockState,
  StockStatusLabel,
} from '../components/ui/StatusIndicators';
import type { TxModalMode } from '../components/modals/TransactionModal';

type InventorySortKey =
  | 'sku'
  | 'name'
  | 'category'
  | 'location'
  | 'arrival'
  | 'criticality'
  | 'stock'
  | 'rop'
  | 'status';

type SortDir = 'asc' | 'desc';

const CRITICALITY_RANK: Record<CriticalityLevel, number> = {
  critical: 0,
  essential: 1,
  standard: 2,
};

const STOCK_STATUS_RANK: Record<'out' | 'low' | 'safe', number> = {
  out: 0,
  low: 1,
  safe: 2,
};

interface InventoryViewProps {
  items: InventoryItem[];
  batches: StockBatch[];
  locations: WarehouseLocation[];
  searchQuery: string;
  onSearchChange: (value: string) => void;
  initialStatusFilter?: 'all' | 'low' | 'out' | 'fefo';
  warnDays: number;
  cautionDays: number;
  canEdit: boolean;
  onAddItem: () => void;
  onSelectItem: (itemId: string) => void;
  onOpenTx: (mode: TxModalMode, itemId: string) => void;
  onOpenScanner: () => void;
  onExportExcel?: (itemsToExport: InventoryItem[]) => Promise<void>;
  onImportExcel?: () => void;
  onOpenAiInvoice?: () => void;
  onOpenAiFinder?: (initialQuery?: string) => void;
  onOpenBulkTransfer?: () => void;
}

export const InventoryView: React.FC<InventoryViewProps> = ({
  items,
  batches,
  locations,
  searchQuery,
  onSearchChange,
  initialStatusFilter = 'all',
  warnDays,
  cautionDays,
  canEdit,
  onAddItem,
  onSelectItem,
  onOpenTx,
  onOpenScanner,
  onExportExcel,
  onImportExcel,
  onOpenAiInvoice,
  onOpenAiFinder,
  onOpenBulkTransfer,
}) => {
  const [categoryFilter, setCategoryFilter] = useState<'all' | ItemCategory>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'low' | 'out' | 'safe' | 'fefo'>(
    initialStatusFilter
  );
  const [critFilter, setCritFilter] = useState<'all' | CriticalityLevel>('all');
  const [zoneFilter, setZoneFilter] = useState('all');
  const [arrivalFrom, setArrivalFrom] = useState('');
  const [arrivalTo, setArrivalTo] = useState('');
  const [showInactive, setShowInactive] = useState(false);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const actionsMenuRef = useRef<HTMLDivElement>(null);
  const [sortKey, setSortKey] = useState<InventorySortKey>('arrival');
  const [sortDir, setSortDir] = useState<SortDir>('desc');
  const [visibleCount, setVisibleCount] = useState(100);
  const [exportingExcel, setExportingExcel] = useState(false);
  const [lightboxItem, setLightboxItem] = useState<InventoryItem | null>(null);

  useEffect(() => {
    if (!actionsOpen) return;
    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      if (actionsMenuRef.current && !actionsMenuRef.current.contains(e.target as Node)) {
        setActionsOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setActionsOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [actionsOpen]);

  const hasArrivalFilter = Boolean(arrivalFrom || arrivalTo);
  const isArrivalRangeInvalid = Boolean(arrivalFrom && arrivalTo && arrivalFrom > arrivalTo);

  const activeFilterCount =
    (statusFilter !== 'all' ? 1 : 0) +
    (critFilter !== 'all' ? 1 : 0) +
    (zoneFilter !== 'all' ? 1 : 0) +
    (hasArrivalFilter ? 1 : 0) +
    (showInactive ? 1 : 0);

  const mobileActiveFilterCount = activeFilterCount + (categoryFilter !== 'all' ? 1 : 0);

  const hasActiveFilters =
    Boolean(searchQuery.trim()) || categoryFilter !== 'all' || activeFilterCount > 0;

  const handleResetFilters = () => {
    onSearchChange('');
    setCategoryFilter('all');
    setStatusFilter('all');
    setCritFilter('all');
    setZoneFilter('all');
    setArrivalFrom('');
    setArrivalTo('');
    setShowInactive(false);
  };

  const today = getTodayWIB();

  const applyArrivalPreset = (days: number) => {
    const nextFrom = days <= 1 ? today : addDaysISO(today, -(days - 1));
    if (arrivalFrom === nextFrom && arrivalTo === today) {
      setArrivalFrom('');
      setArrivalTo('');
      return;
    }
    setArrivalFrom(nextFrom);
    setArrivalTo(today);
  };

  const arrivalPresets = useMemo(
    () => [
      { label: 'Hari ini', days: 1, from: today, to: today },
      { label: '7 hari', days: 7, from: addDaysISO(today, -6), to: today },
      { label: '30 hari', days: 30, from: addDaysISO(today, -29), to: today },
    ],
    [today]
  );

  useEffect(() => {
    setVisibleCount(100);
  }, [
    searchQuery,
    categoryFilter,
    statusFilter,
    critFilter,
    zoneFilter,
    arrivalFrom,
    arrivalTo,
    showInactive,
    sortKey,
    sortDir,
  ]);

  const handleSort = (key: InventorySortKey) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
      return;
    }
    setSortKey(key);
    setSortDir(key === 'arrival' || key === 'stock' || key === 'rop' ? 'desc' : 'asc');
  };

  const locZoneMap = useMemo(
    () => new Map(locations.map((l) => [l.code, l.zone])),
    [locations]
  );

  const zones = useMemo(
    () => Array.from(new Set(locations.map((l) => l.zone))).sort(),
    [locations]
  );

  const batchesByItem = useMemo(() => {
    const map = new Map<string, StockBatch[]>();
    for (const b of batches) {
      if (b.status === 'depleted' || b.quantity <= 0) continue;
      const arr = map.get(b.itemId) ?? [];
      arr.push(b);
      map.set(b.itemId, arr);
    }
    return map;
  }, [batches]);

  const latestArrivalByItem = useMemo(() => {
    const map = new Map<string, string>();
    for (const it of items) {
      if (it.lastInAt) {
        map.set(it.id, it.lastInAt);
      }
    }
    return map;
  }, [items]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((it) => {
      if (!showInactive && !it.isActive) return false;
      if (categoryFilter !== 'all' && it.category !== categoryFilter) return false;
      if (critFilter !== 'all' && it.criticality !== critFilter) return false;
      if (hasArrivalFilter && !isDateInRangeWIB(latestArrivalByItem.get(it.id), arrivalFrom, arrivalTo)) {
        return false;
      }
      if (statusFilter !== 'all') {
        const st = getItemStockState(it);
        if (statusFilter === 'low' && st !== 'low' && st !== 'out') return false;
        if (statusFilter === 'out' && st !== 'out') return false;
        if (statusFilter === 'safe' && st !== 'safe') return false;
        if (statusFilter === 'fefo') {
          const itemBatches = batchesByItem.get(it.id) ?? [];
          const hasFefoIssue = itemBatches.some((b) => {
            if (b.status === 'quarantine') return true;
            if (!b.expiryDate) return false;
            const exp = classifyExpiry(b.expiryDate, warnDays, cautionDays, today);
            return exp.status === 'expired' || exp.status === 'critical' || exp.status === 'warning';
          });
          if (!hasFefoIssue) return false;
        }
      }
      if (zoneFilter !== 'all') {
        const itemBatches = batchesByItem.get(it.id) ?? [];
        const matchesDefault = locZoneMap.get(it.defaultLocationCode) === zoneFilter;
        const matchesAnyBatch = itemBatches.some(
          (b) => locZoneMap.get(b.locationCode) === zoneFilter
        );
        if (!matchesDefault && !matchesAnyBatch) return false;
      }
      if (q) {
        const itemBatches = batchesByItem.get(it.id) ?? [];
        const hay = [
          it.sku,
          it.name,
          it.specification ?? '',
          it.notes ?? '',
          it.subCategory,
          it.defaultLocationCode,
          it.machineRef,
          it.supplierName,
          ...itemBatches.map((b) => `${b.lotNumber} ${b.locationCode} ${b.supplierRef}`),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    items,
    batchesByItem,
    latestArrivalByItem,
    searchQuery,
    categoryFilter,
    statusFilter,
    critFilter,
    zoneFilter,
    hasArrivalFilter,
    arrivalFrom,
    arrivalTo,
    showInactive,
    locZoneMap,
    today,
    warnDays,
    cautionDays,
  ]);

  const sortedItems = useMemo(() => {
    const dir = sortDir === 'asc' ? 1 : -1;
    const toMs = (iso: string | undefined): number | null => {
      if (!iso) return null;
      const ms = Date.parse(iso);
      return Number.isFinite(ms) ? ms : null;
    };
    const copy = [...filtered];
    copy.sort((a, b) => {
      let cmp = 0;
      switch (sortKey) {
        case 'sku':
          cmp = a.sku.localeCompare(b.sku, 'id', { numeric: true, sensitivity: 'base' });
          break;
        case 'name':
          cmp = a.name.localeCompare(b.name, 'id', { numeric: true, sensitivity: 'base' });
          break;
        case 'category':
          cmp = CATEGORY_LABELS[a.category].localeCompare(CATEGORY_LABELS[b.category], 'id');
          break;
        case 'location':
          cmp = a.defaultLocationCode.localeCompare(b.defaultLocationCode, 'id', {
            numeric: true,
            sensitivity: 'base',
          });
          break;
        case 'arrival': {
          const msA = toMs(latestArrivalByItem.get(a.id));
          const msB = toMs(latestArrivalByItem.get(b.id));
          if (msA === null && msB === null) cmp = 0;
          else if (msA === null) return 1;
          else if (msB === null) return -1;
          else cmp = msA - msB;
          break;
        }
        case 'criticality':
          cmp = CRITICALITY_RANK[a.criticality] - CRITICALITY_RANK[b.criticality];
          break;
        case 'stock':
          cmp = a.currentStock - b.currentStock;
          break;
        case 'rop':
          cmp = a.reorderPoint - b.reorderPoint;
          break;
        case 'status':
          cmp = STOCK_STATUS_RANK[getItemStockState(a)] - STOCK_STATUS_RANK[getItemStockState(b)];
          break;
      }
      if (cmp !== 0) return cmp * dir;
      return a.sku.localeCompare(b.sku, 'id', { numeric: true, sensitivity: 'base' });
    });
    return copy;
  }, [filtered, latestArrivalByItem, sortKey, sortDir]);

  const visibleItems = useMemo(() => sortedItems.slice(0, visibleCount), [sortedItems, visibleCount]);
  const remainingCount = Math.max(0, sortedItems.length - visibleItems.length);

  const renderSortIcon = (key: InventorySortKey) => {
    if (sortKey !== key) {
      return <ArrowUpDown className="h-3.5 w-3.5 shrink-0 opacity-45" strokeWidth={1.75} />;
    }
    return sortDir === 'asc' ? (
      <ArrowUp className="h-3.5 w-3.5 shrink-0 text-[var(--color-primary)]" strokeWidth={2.25} />
    ) : (
      <ArrowDown className="h-3.5 w-3.5 shrink-0 text-[var(--color-primary)]" strokeWidth={2.25} />
    );
  };

  const getAriaSort = (key: InventorySortKey): 'ascending' | 'descending' | 'none' =>
    sortKey === key ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none';

  const controlCls =
    'min-h-[48px] sm:min-h-[40px] rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-base sm:text-sm text-[var(--color-text-primary)]';

  return (
    <div className="space-y-4">
      {/* Toolbar — uncluttered: category tabs (desktop/tablet) + primary Tambah + Aksi menu */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
        <div
          role="group"
          aria-label="Filter kategori barang"
          className="hidden sm:flex items-center gap-1 rounded-lg bg-[var(--color-bg-subtle)] p-1 w-fit max-w-full overflow-x-auto"
        >
          {(
            [
              ['all', 'Semua'],
              ['raw_material', 'Raw Material'],
              ['spare_part', 'Spare Part'],
              ['tools_indirect', 'Tools & Indirect'],
            ] as Array<['all' | ItemCategory, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={categoryFilter === id}
              onClick={() => setCategoryFilter(id)}
              className={`min-h-[40px] rounded-md px-3 text-xs sm:text-sm font-medium whitespace-nowrap shrink-0 transition-colors ${
                categoryFilter === id
                  ? 'bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] font-semibold shadow-xs'
                  : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 shrink-0 w-full sm:w-auto justify-end">
          <div ref={actionsMenuRef} className={`relative ${canEdit ? 'shrink-0' : 'flex-1 sm:flex-initial'}`}>
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={actionsOpen}
              onClick={() => setActionsOpen((prev) => !prev)}
              data-testid="inventory-actions-menu-button"
              className="w-full sm:w-auto min-h-[48px] sm:min-h-[40px] inline-flex items-center justify-center gap-2 rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3.5 text-sm font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] active:scale-[0.98] whitespace-nowrap transition-all"
            >
              {exportingExcel && (
                <Loader2 className="h-4 w-4 animate-spin text-[var(--color-primary)]" strokeWidth={1.75} />
              )}
              <span>Aksi</span>
              <ChevronDown
                className={`h-4 w-4 text-[var(--color-text-secondary)] transition-transform ${
                  actionsOpen ? 'rotate-180' : ''
                }`}
                strokeWidth={2}
              />
            </button>

            {actionsOpen && (
              <div
                role="menu"
                aria-label="Menu aksi stok"
                className={`absolute ${
                  canEdit ? 'left-0 sm:left-auto sm:right-0' : 'right-0'
                } top-full mt-2 z-40 w-64 max-w-[calc(100vw-2rem)] rounded-2xl border border-[var(--color-border-default)] bg-[var(--color-bg-surface)] p-1.5 shadow-xl anim-popover-in`}
              >
                {(onOpenAiFinder || (canEdit && (onOpenBulkTransfer || onOpenAiInvoice))) && (
                  <div className="pb-1.5 mb-1.5 border-b border-[var(--color-border-default)]">
                    <p className="px-2.5 pt-1 pb-1 text-[11px] font-semibold uppercase tracking-wide text-[var(--color-text-muted)]">
                      Operasional
                    </p>
                    {onOpenAiFinder && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setActionsOpen(false);
                          onOpenAiFinder(searchQuery.trim() || undefined);
                        }}
                        data-testid="inventory-ai-finder-button"
                        className="w-full min-h-[44px] flex items-center gap-3 rounded-xl px-2.5 py-2 text-left text-sm text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] transition-colors"
                      >
                        <ScanSearch className="h-4 w-4 shrink-0 text-[var(--color-primary)]" strokeWidth={1.75} />
                        <span className="min-w-0">
                          <span className="block font-semibold leading-tight">Cari Barang AI</span>
                          <span className="block text-[11px] text-[var(--color-text-muted)]">
                            Cari dari foto atau tulisan
                          </span>
                        </span>
                      </button>
                    )}
                    {canEdit && onOpenBulkTransfer && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setActionsOpen(false);
                          onOpenBulkTransfer();
                        }}
                        data-testid="inventory-bulk-transfer-button"
                        className="w-full min-h-[44px] flex items-center gap-3 rounded-xl px-2.5 py-2 text-left text-sm text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] transition-colors"
                      >
                        <ArrowLeftRight className="h-4 w-4 shrink-0 text-[var(--color-primary)]" strokeWidth={1.75} />
                        <span className="min-w-0">
                          <span className="block font-semibold leading-tight">Pindah Rak Massal</span>
                          <span className="block text-[11px] text-[var(--color-text-muted)]">
                            Pindah banyak barang sekaligus
                          </span>
                        </span>
                      </button>
                    )}
                    {canEdit && onOpenAiInvoice && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setActionsOpen(false);
                          onOpenAiInvoice();
                        }}
                        data-testid="inventory-ai-invoice-button"
                        className="w-full min-h-[44px] flex items-center gap-3 rounded-xl px-2.5 py-2 text-left text-sm text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] transition-colors"
                      >
                        <Sparkles className="h-4 w-4 shrink-0 text-[var(--color-primary)]" strokeWidth={1.75} />
                        <span className="min-w-0">
                          <span className="block font-semibold leading-tight">Scan Surat Jalan</span>
                          <span className="block text-[11px] text-[var(--color-text-muted)]">
                            Input barang masuk dari foto
                          </span>
                        </span>
                      </button>
                    )}
                  </div>
                )}

                <div>
                  <p className="px-2.5 pt-0.5 pb-1 text-[11px] font-semibold uppercase tracking-wide text-[var(--color-text-muted)]">
                    Data &amp; Laporan
                  </p>
                  {onExportExcel && (
                    <button
                      type="button"
                      role="menuitem"
                      disabled={sortedItems.length === 0 || exportingExcel}
                      onClick={async () => {
                        setActionsOpen(false);
                        if (exportingExcel) return;
                        setExportingExcel(true);
                        try {
                          await onExportExcel(sortedItems);
                        } finally {
                          setExportingExcel(false);
                        }
                      }}
                      data-testid="inventory-export-excel-button"
                      className="w-full min-h-[44px] flex items-center gap-3 rounded-xl px-2.5 py-2 text-left text-sm text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] disabled:opacity-40 transition-colors"
                    >
                      {exportingExcel ? (
                        <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[var(--color-primary)]" strokeWidth={1.75} />
                      ) : (
                        <FileSpreadsheet className="h-4 w-4 shrink-0 text-[var(--color-primary)]" strokeWidth={1.75} />
                      )}
                      <span className="font-medium">
                        {exportingExcel ? 'Menyiapkan Excel...' : 'Ekspor Excel'}
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    disabled={sortedItems.length === 0}
                    onClick={() => {
                      setActionsOpen(false);
                      const headers = [
                        'SKU',
                        'Nama Barang',
                        'Spesifikasi',
                        'Kategori',
                        'Subkategori',
                        'Lokasi Default',
                        'Kritikalitas',
                        'Satuan',
                        'Stok Saat Ini',
                        'Stok Min',
                        'ROP',
                        'Stok Max',
                        'Tgl Kedatangan Terakhir',
                        'Supplier',
                        'Mesin / Area',
                        'Lead Time (Hari)',
                        'Status',
                        'Catatan',
                      ];
                      const escape = (val: string | number | undefined | null) => {
                        const raw = String(val ?? '');
                        const safe =
                          typeof val === 'string' && /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
                        return `"${safe.replace(/"/g, '""')}"`;
                      };
                      const rows = sortedItems.map((it) => {
                        const arrIso = latestArrivalByItem.get(it.id);
                        return [
                          it.sku,
                          it.name,
                          it.specification ?? '',
                          CATEGORY_LABELS[it.category],
                          it.subCategory ?? '',
                          it.defaultLocationCode,
                          it.criticality,
                          it.unit,
                          it.currentStock,
                          it.minStock,
                          it.reorderPoint,
                          it.maxStock,
                          arrIso ? formatDateID(arrIso) : '',
                          it.supplierName ?? '',
                          it.machineRef ?? '',
                          it.leadTimeDays ?? 0,
                          it.isActive ? 'Aktif' : 'Nonaktif',
                          it.notes ?? '',
                        ]
                          .map(escape)
                          .join(',');
                      });
                      const csv = '\uFEFF' + [headers.map(escape).join(','), ...rows].join('\n');
                      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = `stokcek-inventaris-${today}.csv`;
                      document.body.appendChild(a);
                      a.click();
                      document.body.removeChild(a);
                      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
                    }}
                    data-testid="inventory-export-csv-button"
                    className="w-full min-h-[44px] flex items-center gap-3 rounded-xl px-2.5 py-2 text-left text-sm text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] disabled:opacity-40 transition-colors"
                  >
                    <Download className="h-4 w-4 shrink-0 text-[var(--color-text-secondary)]" strokeWidth={1.75} />
                    <span className="font-medium">Ekspor CSV</span>
                  </button>
                  {canEdit && onImportExcel && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setActionsOpen(false);
                        onImportExcel();
                      }}
                      data-testid="inventory-import-excel-button"
                      className="w-full min-h-[44px] flex items-center gap-3 rounded-xl px-2.5 py-2 text-left text-sm text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] transition-colors"
                    >
                      <Upload className="h-4 w-4 shrink-0 text-[var(--color-text-secondary)]" strokeWidth={1.75} />
                      <span className="font-medium">Impor Excel</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {canEdit && (
            <button
              type="button"
              onClick={onAddItem}
              className="flex-1 sm:flex-initial min-h-[48px] sm:min-h-[40px] inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--color-primary)] px-4 text-sm font-semibold text-[var(--color-on-primary)] hover:opacity-95 active:scale-[0.98] whitespace-nowrap transition-all"
            >
              <Plus className="h-4 w-4" strokeWidth={2} />
              Tambah Barang
            </button>
          )}
        </div>
      </div>

      {/* Filters — collapsed secondary filters on mobile so items sit above the fold */}
      <div className="space-y-2.5">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5">
          <div className="flex gap-2 lg:col-span-5 lg:self-start">
            <div className="relative flex-1">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[var(--color-text-muted)]"
                strokeWidth={1.75}
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder="Cari SKU, nama, spesifikasi, kode BC, invoice, atau rak..."
                aria-label="Filter katalog barang"
                data-testid="sku-search-input"
                className={`${controlCls} w-full pl-9 placeholder:text-[var(--color-text-muted)]`}
              />
            </div>
            <button
              type="button"
              onClick={onOpenScanner}
              aria-label="Scan barcode SKU atau rak"
              title="Scan Kamera"
              data-testid="inventory-scan-button"
              className="flex h-[48px] w-[48px] sm:h-[40px] sm:w-[40px] shrink-0 items-center justify-center rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] text-[var(--color-primary)] hover:bg-[var(--color-bg-subtle)] active:scale-[0.97] transition-all"
            >
              <Camera className="h-5 w-5 sm:h-4 sm:w-4" strokeWidth={1.75} />
            </button>
            <button
              type="button"
              onClick={() => setMobileFiltersOpen((v) => !v)}
              aria-expanded={mobileFiltersOpen}
              aria-label="Buka atau tutup filter lanjutan"
              className={`lg:hidden flex h-[48px] shrink-0 items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-all ${
                mobileFiltersOpen || mobileActiveFilterCount > 0
                  ? 'border-[var(--color-primary)] bg-[var(--color-primary-soft)] text-[var(--color-primary)]'
                  : 'border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] text-[var(--color-text-secondary)]'
              }`}
            >
              <SlidersHorizontal className="h-4 w-4" strokeWidth={1.75} />
              <span>Filter</span>
              {mobileActiveFilterCount > 0 && (
                <span className="font-mono tabular-nums">({mobileActiveFilterCount})</span>
              )}
            </button>
          </div>

          <div
            className={`${
              mobileFiltersOpen ? 'flex flex-col sm:grid sm:grid-cols-2 anim-fade-in' : 'hidden'
            } lg:flex lg:flex-wrap lg:items-center lg:col-span-7 gap-2.5`}
          >
            <select
              aria-label="Filter kategori"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value as 'all' | ItemCategory)}
              className={`${controlCls} sm:hidden`}
            >
              <option value="all">Semua Kategori</option>
              <option value="raw_material">Raw Material</option>
              <option value="spare_part">Spare Part</option>
              <option value="tools_indirect">Tools &amp; Indirect</option>
            </select>
            <select
              aria-label="Filter status stok"
              value={statusFilter}
              onChange={(e) =>
                setStatusFilter(e.target.value as 'all' | 'low' | 'out' | 'safe' | 'fefo')
              }
              className={`${controlCls} lg:flex-none lg:w-auto`}
            >
              <option value="all">Semua Status</option>
              <option value="low">Di Bawah ROP</option>
              <option value="out">Stok Habis (0)</option>
              <option value="fefo">Perhatian FEFO / Karantina</option>
              <option value="safe">Stok Aman</option>
            </select>
            <select
              aria-label="Filter kritikalitas"
              value={critFilter}
              onChange={(e) => setCritFilter(e.target.value as 'all' | CriticalityLevel)}
              className={`${controlCls} lg:flex-none lg:w-auto`}
            >
              <option value="all">Semua Kritikalitas</option>
              <option value="critical">Kritis</option>
              <option value="essential">Esensial</option>
              <option value="standard">Standar</option>
            </select>
            <select
              aria-label="Filter zona rak"
              value={zoneFilter}
              onChange={(e) => setZoneFilter(e.target.value)}
              className={`${controlCls} lg:flex-none lg:w-auto`}
            >
              <option value="all">Semua Zona</option>
              {zones.map((z) => (
                <option key={z} value={z}>
                  Zona {z}
                </option>
              ))}
            </select>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-[var(--color-text-secondary)] whitespace-nowrap cursor-pointer min-h-[48px] sm:min-h-[40px] px-1 shrink-0">
              <input
                type="checkbox"
                checked={showInactive}
                onChange={(e) => setShowInactive(e.target.checked)}
                className="h-4 w-4 rounded accent-[var(--color-primary)]"
              />
              Tampilkan nonaktif
            </label>
          </div>
        </div>

        {/* Arrival Date Range Filter */}
        <div
          className={`${
            mobileFiltersOpen ? 'flex flex-col anim-fade-in' : 'hidden'
          } lg:flex lg:flex-row lg:flex-wrap lg:items-center gap-2.5 rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-surface)] px-3 py-2.5`}
        >
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--color-text-secondary)] whitespace-nowrap shrink-0">
            <Calendar className="h-4 w-4 text-[var(--color-primary)]" strokeWidth={1.75} />
            <span>Tgl Kedatangan</span>
          </div>

          <div className="grid grid-cols-1 sm:flex sm:flex-wrap sm:items-center gap-2 flex-1 min-w-0">
            <label className="flex items-center gap-2 min-w-0 sm:flex-initial">
              <span className="text-xs text-[var(--color-text-muted)] w-12 sm:w-auto shrink-0">
                Dari
              </span>
              <input
                type="date"
                value={arrivalFrom}
                max={arrivalTo || undefined}
                onChange={(e) => setArrivalFrom(e.target.value)}
                aria-label="Filter tanggal kedatangan dari"
                data-testid="arrival-date-from"
                className={`${controlCls} flex-1 min-w-0 sm:w-[155px] font-mono tabular-nums`}
              />
            </label>
            <span className="hidden sm:inline text-xs text-[var(--color-text-muted)]" aria-hidden="true">
              s.d.
            </span>
            <label className="flex items-center gap-2 min-w-0 sm:flex-initial">
              <span className="text-xs text-[var(--color-text-muted)] w-12 sm:w-auto shrink-0">
                Sampai
              </span>
              <input
                type="date"
                value={arrivalTo}
                min={arrivalFrom || undefined}
                onChange={(e) => setArrivalTo(e.target.value)}
                aria-label="Filter tanggal kedatangan sampai"
                data-testid="arrival-date-to"
                className={`${controlCls} flex-1 min-w-0 sm:w-[155px] font-mono tabular-nums`}
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {arrivalPresets.map((preset) => {
              const active = arrivalFrom === preset.from && arrivalTo === preset.to;
              return (
                <button
                  key={preset.label}
                  type="button"
                  aria-pressed={active}
                  onClick={() => applyArrivalPreset(preset.days)}
                  className={`min-h-[48px] sm:min-h-[36px] rounded-lg border px-2.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                    active
                      ? 'border-[var(--color-primary)] bg-[var(--color-primary-soft)] text-[var(--color-primary)]'
                      : 'border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)]'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
            {hasArrivalFilter && (
              <button
                type="button"
                onClick={() => {
                  setArrivalFrom('');
                  setArrivalTo('');
                }}
                aria-label="Hapus filter tanggal kedatangan"
                data-testid="arrival-date-clear"
                className="min-h-[48px] sm:min-h-[36px] inline-flex items-center gap-1 rounded-lg px-2.5 text-xs font-semibold text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)] whitespace-nowrap transition-colors"
              >
                <X className="h-3.5 w-3.5" strokeWidth={2} />
                <span>Hapus</span>
              </button>
            )}
          </div>
        </div>

        {isArrivalRangeInvalid && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-lg border border-[var(--color-danger)]/40 bg-[var(--color-danger-soft)] px-3 py-2 text-xs font-medium text-[var(--color-danger)]"
          >
            <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.75} />
            <span>Tanggal awal melebihi tanggal akhir. Sesuaikan rentang tanggal kedatangan.</span>
          </div>
        )}
      </div>

      {/* Results Count & Mobile Sort */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-[var(--color-text-muted)]">
          Menampilkan <strong className="font-mono tabular-nums text-[var(--color-text-primary)]">{visibleItems.length}</strong> dari <strong className="font-mono tabular-nums text-[var(--color-text-primary)]">{sortedItems.length}</strong> item
          {hasArrivalFilter && !isArrivalRangeInvalid && (
            <span className="ml-1.5 text-[var(--color-text-secondary)]">
              · Kedatangan{' '}
              <span className="font-mono tabular-nums">
                {arrivalFrom ? formatDateID(arrivalFrom) : 'awal'}
                {' – '}
                {arrivalTo ? formatDateID(arrivalTo) : 'sekarang'}
              </span>
            </span>
          )}
        </p>
        <div className="flex items-center gap-1.5 md:hidden">
          <select
            aria-label="Urutkan daftar barang"
            value={sortKey}
            onChange={(e) => {
              const next = e.target.value as InventorySortKey;
              setSortKey(next);
              setSortDir(next === 'arrival' || next === 'stock' || next === 'rop' ? 'desc' : 'asc');
            }}
            className="min-h-[48px] rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-2.5 text-base text-[var(--color-text-primary)]"
          >
            <option value="sku">Urut: SKU</option>
            <option value="name">Urut: Nama</option>
            <option value="arrival">Urut: Tgl Kedatangan</option>
            <option value="stock">Urut: Stok</option>
            <option value="rop">Urut: ROP</option>
            <option value="criticality">Urut: Kritikalitas</option>
            <option value="status">Urut: Status</option>
            <option value="location">Urut: Lokasi</option>
            <option value="category">Urut: Kategori</option>
          </select>
          <button
            type="button"
            onClick={() => setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'))}
            aria-label={sortDir === 'asc' ? 'Urutan naik (ketuk untuk balik)' : 'Urutan turun (ketuk untuk balik)'}
            title={sortDir === 'asc' ? 'Urutan naik' : 'Urutan turun'}
            className="flex h-[48px] w-[48px] shrink-0 items-center justify-center rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] text-[var(--color-primary)]"
          >
            {sortDir === 'asc' ? (
              <ArrowUp className="h-4 w-4" strokeWidth={2.25} />
            ) : (
              <ArrowDown className="h-4 w-4" strokeWidth={2.25} />
            )}
          </button>
        </div>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          icon={Boxes}
          title={hasActiveFilters ? 'Tidak ada barang yang cocok' : 'Belum ada barang di inventaris'}
          description={
            hasActiveFilters
              ? 'Coba ubah kata kunci pencarian atau reset filter yang aktif.'
              : 'Tambahkan master barang pertama untuk mulai mencatat stok gudang.'
          }
          action={
            hasActiveFilters ? (
              <div className="flex flex-wrap items-center justify-center gap-2">
                {onOpenAiFinder && searchQuery.trim() && (
                  <button
                    type="button"
                    onClick={() => onOpenAiFinder(searchQuery.trim())}
                    data-testid="inventory-empty-ai-finder-button"
                    className="min-h-[48px] sm:min-h-[40px] inline-flex items-center gap-2 rounded-lg bg-[var(--color-primary)] px-4 text-sm font-semibold text-[var(--color-on-primary)] hover:opacity-95"
                  >
                    <Sparkles className="h-4 w-4" strokeWidth={2} />
                    Cari &ldquo;{searchQuery.trim().slice(0, 28)}
                    {searchQuery.trim().length > 28 ? '…' : ''}&rdquo; dengan AI
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="min-h-[48px] sm:min-h-[40px] inline-flex items-center gap-2 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-4 text-sm font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
                >
                  Reset filter
                </button>
              </div>
            ) : (
              canEdit && (
                <button
                  type="button"
                  onClick={onAddItem}
                  className="min-h-[48px] sm:min-h-[40px] inline-flex items-center gap-2 rounded-lg bg-[var(--color-primary)] px-4 text-sm font-semibold text-[var(--color-on-primary)]"
                >
                  <Plus className="h-4 w-4" strokeWidth={2} />
                  Tambah Barang Pertama
                </button>
              )
            )
          }
        />
      ) : (
        <>
          {/* Desktop Table */}
          <div className="hidden md:block rounded-2xl card-surface overflow-hidden lg:overflow-visible">
            <div className="overflow-auto max-h-[calc(100vh-280px)] min-h-[360px] lg:overflow-visible lg:max-h-none lg:min-h-0">
              <table className="w-full text-sm">
                <thead className="sticky top-0 lg:top-14 z-10 bg-[var(--color-bg-subtle)]/95 backdrop-blur-sm border-b border-[var(--color-border-default)] text-left text-[11px] font-semibold text-[var(--color-text-secondary)]">
                  <tr>
                    <th className="py-2.5 pl-4 pr-3" aria-sort={getAriaSort('name')}>
                      <button
                        type="button"
                        onClick={() => handleSort('name')}
                        className="inline-flex items-center gap-1 whitespace-nowrap hover:text-[var(--color-text-primary)] cursor-pointer"
                      >
                        <span>SKU &amp; Nama Barang</span>
                        {renderSortIcon('name')}
                      </button>
                    </th>
                    <th className="hidden 2xl:table-cell py-2.5 px-3" aria-sort={getAriaSort('category')}>
                      <button
                        type="button"
                        onClick={() => handleSort('category')}
                        className="inline-flex items-center gap-1 whitespace-nowrap hover:text-[var(--color-text-primary)] cursor-pointer"
                      >
                        <span>Kategori</span>
                        {renderSortIcon('category')}
                      </button>
                    </th>
                    <th className="py-2.5 px-3" aria-sort={getAriaSort('location')}>
                      <button
                        type="button"
                        onClick={() => handleSort('location')}
                        className="inline-flex items-center gap-1 whitespace-nowrap hover:text-[var(--color-text-primary)] cursor-pointer"
                      >
                        <span>Lokasi / Batch FEFO</span>
                        {renderSortIcon('location')}
                      </button>
                    </th>
                    <th className="hidden 2xl:table-cell py-2.5 px-3" aria-sort={getAriaSort('arrival')}>
                      <button
                        type="button"
                        onClick={() => handleSort('arrival')}
                        className="inline-flex items-center gap-1 whitespace-nowrap hover:text-[var(--color-text-primary)] cursor-pointer"
                      >
                        <span>Tgl Kedatangan</span>
                        {renderSortIcon('arrival')}
                      </button>
                    </th>
                    <th className="hidden xl:table-cell py-2.5 px-3" aria-sort={getAriaSort('criticality')}>
                      <button
                        type="button"
                        onClick={() => handleSort('criticality')}
                        className="inline-flex items-center gap-1 whitespace-nowrap hover:text-[var(--color-text-primary)] cursor-pointer"
                      >
                        <span>Kritikalitas</span>
                        {renderSortIcon('criticality')}
                      </button>
                    </th>
                    <th className="py-2.5 px-3 text-right" aria-sort={getAriaSort('stock')}>
                      <button
                        type="button"
                        onClick={() => handleSort('stock')}
                        className="inline-flex items-center justify-end gap-1 whitespace-nowrap hover:text-[var(--color-text-primary)] cursor-pointer"
                      >
                        <span>Stok Saat Ini</span>
                        {renderSortIcon('stock')}
                      </button>
                    </th>
                    <th className="hidden xl:table-cell py-2.5 px-3 text-right" aria-sort={getAriaSort('rop')}>
                      <button
                        type="button"
                        onClick={() => handleSort('rop')}
                        className="inline-flex items-center justify-end gap-1 whitespace-nowrap hover:text-[var(--color-text-primary)] cursor-pointer"
                      >
                        <span>ROP</span>
                        {renderSortIcon('rop')}
                      </button>
                    </th>
                    <th className="py-2.5 px-3" aria-sort={getAriaSort('status')}>
                      <button
                        type="button"
                        onClick={() => handleSort('status')}
                        className="inline-flex items-center gap-1 whitespace-nowrap hover:text-[var(--color-text-primary)] cursor-pointer"
                      >
                        <span>Status</span>
                        {renderSortIcon('status')}
                      </button>
                    </th>
                    {canEdit && (
                      <th className="sticky right-0 z-20 bg-[var(--color-bg-subtle)] border-l border-[var(--color-border-default)] py-2.5 pl-3 pr-4 text-right whitespace-nowrap">
                        Aksi Cepat
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border-default)]">
                  {visibleItems.map((item) => {
                    const itemPos = sortPositionsFEFO(batchesByItem.get(item.id) ?? []);
                    const hasExpiredActive = itemPos.some(
                      (b) => b.status === 'active' && b.expiryDate !== null && b.expiryDate < today
                    );
                    const nextPickableBatch = itemPos.find(
                      (b) => b.status === 'active' && (b.expiryDate === null || b.expiryDate >= today)
                    );
                    const exp = nextPickableBatch
                      ? classifyExpiry(nextPickableBatch.expiryDate, warnDays, cautionDays, today)
                      : null;
                    const locCount = new Set(itemPos.map((b) => b.locationCode)).size;

                    return (
                      <tr
                        key={item.id}
                        className="group hover:bg-[var(--color-bg-subtle)]/55 transition-colors"
                      >
                        <td className="py-3 pl-4 pr-3">
                          <div className="flex items-center gap-3">
                            {item.photoId ? (
                              <button
                                type="button"
                                onClick={() => setLightboxItem(item)}
                                aria-label={`Lihat foto penuh ${item.name}`}
                                className="h-10 w-10 shrink-0 rounded-xl border border-[var(--color-border-default)] overflow-hidden cursor-zoom-in hover:ring-2 hover:ring-[var(--color-primary)]/60 transition-shadow"
                              >
                                <AuthImage mediaId={item.photoId} alt={item.name} category={item.category} />
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => onSelectItem(item.id)}
                                aria-label={`Buka detail ${item.name}`}
                                className="h-10 w-10 shrink-0 rounded-xl border border-[var(--color-border-default)] overflow-hidden"
                              >
                                <AuthImage mediaId={item.photoId} alt={item.name} category={item.category} />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onSelectItem(item.id)}
                              className="text-left group/item min-w-0 flex-1"
                            >
                              <p className="font-semibold text-[var(--color-text-primary)] group-hover/item:text-[var(--color-primary)]">
                                {item.name}
                              </p>
                              {item.specification && (
                                <p className="mt-0.5 text-xs text-[var(--color-text-secondary)] truncate max-w-[300px]">
                                  {item.specification}
                                </p>
                              )}
                              <p className="mt-0.5 text-xs text-[var(--color-text-muted)]">
                                <span className="font-mono text-[var(--color-text-secondary)]">
                                  {item.sku}
                                </span>
                                {item.machineRef && (
                                  <>
                                    <span aria-hidden="true"> · </span>
                                    <span>{item.machineRef}</span>
                                  </>
                                )}
                                {!item.isActive && (
                                  <>
                                    <span aria-hidden="true"> · </span>
                                    <span className="font-semibold text-[var(--color-danger)]">Nonaktif</span>
                                  </>
                                )}
                              </p>
                              <p className="mt-0.5 text-[11px] text-[var(--color-text-muted)] 2xl:hidden">
                                <span>{CATEGORY_LABELS[item.category]}</span>
                                {latestArrivalByItem.get(item.id) && (
                                  <>
                                    <span aria-hidden="true"> · </span>
                                    <span className="font-mono tabular-nums">
                                      {formatDateID(latestArrivalByItem.get(item.id)!)}
                                    </span>
                                  </>
                                )}
                              </p>
                            </button>
                          </div>
                        </td>
                        <td className="hidden 2xl:table-cell py-3 px-3 text-xs text-[var(--color-text-secondary)] whitespace-nowrap">
                          {CATEGORY_LABELS[item.category]}
                        </td>
                        <td className="py-3 px-3 text-xs">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <RackCode code={item.defaultLocationCode} size="sm" />
                            {locCount > 1 && (
                              <span className="font-mono text-[11px] text-[var(--color-text-muted)]">
                                +{locCount - 1} bin
                              </span>
                            )}
                          </div>
                          {item.trackBatch && hasExpiredActive && (
                            <p className="mt-1 font-mono text-[11px] font-semibold text-[var(--color-danger)] whitespace-nowrap">
                              Ada batch kedaluwarsa
                            </p>
                          )}
                          {item.trackBatch && nextPickableBatch?.expiryDate && (
                            <p
                              className={`mt-0.5 font-mono text-[11px] whitespace-nowrap ${
                                exp?.status === 'critical'
                                  ? 'text-[var(--color-warning)] font-medium'
                                  : 'text-[var(--color-text-muted)]'
                              }`}
                            >
                              FEFO {formatDateID(nextPickableBatch.expiryDate)}
                            </p>
                          )}
                        </td>
                        <td className="hidden 2xl:table-cell py-3 px-3 text-xs text-[var(--color-text-secondary)] whitespace-nowrap font-mono tabular-nums">
                          {latestArrivalByItem.get(item.id)
                            ? formatDateID(latestArrivalByItem.get(item.id)!)
                            : '—'}
                        </td>
                        <td className="hidden xl:table-cell py-3 px-3">
                          <CriticalityLabel level={item.criticality} />
                        </td>
                        <td className="py-3 px-3 text-right whitespace-nowrap">
                          <p className="font-mono tabular-nums font-semibold text-[var(--color-text-primary)]">
                            {formatQty(item.currentStock, item.unit)}
                          </p>
                          <p className="mt-0.5 font-mono tabular-nums text-[11px] text-[var(--color-text-muted)] xl:hidden">
                            ROP {formatQty(item.reorderPoint)}
                          </p>
                          {item.reorderPoint > 0 && (
                            <div className="mt-1 ml-auto h-1 w-14 rounded-full bg-[var(--color-bg-subtle)] overflow-hidden">
                              <div
                                className={`h-full rounded-full ${
                                  item.currentStock <= 0
                                    ? 'bg-[var(--color-danger)]'
                                    : item.currentStock <= item.reorderPoint
                                      ? 'bg-[var(--color-warning)]'
                                      : 'bg-[var(--color-success)]'
                                }`}
                                style={{
                                  width: `${Math.max(
                                    0,
                                    Math.min(100, Math.round((item.currentStock / (item.reorderPoint * 1.5)) * 100))
                                  )}%`,
                                }}
                              />
                            </div>
                          )}
                        </td>
                        <td className="hidden xl:table-cell py-3 px-3 text-right font-mono tabular-nums text-xs text-[var(--color-text-muted)] whitespace-nowrap">
                          {formatQty(item.reorderPoint)}
                        </td>
                        <td className="py-3 px-3">
                          <StockStatusLabel item={item} />
                          <div className="mt-1 xl:hidden">
                            <CriticalityLabel level={item.criticality} />
                          </div>
                        </td>
                        {canEdit && (
                          <td className="sticky right-0 z-[5] bg-[var(--color-bg-surface)] group-hover:bg-[var(--color-bg-subtle)] border-l border-[var(--color-border-default)] py-3 pl-3 pr-4 text-right whitespace-nowrap transition-colors">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={!item.isActive}
                                onClick={() => onOpenTx('IN', item.id)}
                                aria-label={`Catat barang masuk ${item.sku}`}
                                title="Barang Masuk"
                                className="flex h-10 w-10 items-center justify-center rounded-lg border border-[var(--color-border-strong)] text-[var(--color-success)] hover:bg-[var(--color-success-soft)] disabled:opacity-40"
                              >
                                <ArrowDownLeft className="h-4 w-4" strokeWidth={2} />
                              </button>
                              <button
                                type="button"
                                disabled={!item.isActive || item.currentStock <= 0}
                                onClick={() => onOpenTx('OUT', item.id)}
                                aria-label={`Catat barang keluar ${item.sku}`}
                                title="Barang Keluar"
                                className="flex h-10 w-10 items-center justify-center rounded-lg border border-[var(--color-border-strong)] text-[var(--color-danger)] hover:bg-[var(--color-danger-soft)] disabled:opacity-40"
                              >
                                <ArrowUpRight className="h-4 w-4" strokeWidth={2} />
                              </button>
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile Card List (>= 48px touch targets) */}
          <div className="md:hidden space-y-2.5">
            {visibleItems.map((item) => {
              const latestArrival = latestArrivalByItem.get(item.id);
              const itemPos = sortPositionsFEFO(batchesByItem.get(item.id) ?? []);
              const earliestExpiredBatch = itemPos.find(
                (b) => b.status === 'active' && b.expiryDate !== null && b.expiryDate < today
              );
              const hasExpiredActive = Boolean(earliestExpiredBatch);
              const expiredExp = earliestExpiredBatch?.expiryDate
                ? classifyExpiry(earliestExpiredBatch.expiryDate, warnDays, cautionDays, today)
                : null;
              const hasQuarantine = itemPos.some((b) => b.status === 'quarantine');
              const nextPickableBatch = itemPos.find(
                (b) => b.status === 'active' && (b.expiryDate === null || b.expiryDate >= today)
              );
              const exp = nextPickableBatch?.expiryDate
                ? classifyExpiry(nextPickableBatch.expiryDate, warnDays, cautionDays, today)
                : null;
              const locCount = new Set(itemPos.map((b) => b.locationCode)).size;

              return (
              <div
                key={item.id}
                className="rounded-2xl card-surface p-4 space-y-3"
              >
                <div className="w-full text-left space-y-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      {item.photoId ? (
                        <button
                          type="button"
                          onClick={() => setLightboxItem(item)}
                          aria-label={`Lihat foto penuh ${item.name}`}
                          className="h-12 w-12 shrink-0 rounded-xl border border-[var(--color-border-default)] overflow-hidden cursor-zoom-in"
                        >
                          <AuthImage mediaId={item.photoId} alt={item.name} category={item.category} />
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onSelectItem(item.id)}
                          aria-label={`Buka detail ${item.name}`}
                          className="h-12 w-12 shrink-0 rounded-xl border border-[var(--color-border-default)] overflow-hidden"
                        >
                          <AuthImage mediaId={item.photoId} alt={item.name} category={item.category} />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onSelectItem(item.id)}
                        className="text-left min-w-0 flex-1"
                      >
                        <p className="text-sm font-semibold text-[var(--color-text-primary)] leading-snug">
                          {item.name}
                        </p>
                        {item.specification && (
                          <p className="mt-0.5 text-xs text-[var(--color-text-secondary)] truncate">
                            {item.specification}
                          </p>
                        )}
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-[var(--color-text-secondary)]">
                          <span className="font-mono font-medium">{item.sku}</span>
                          <RackCode code={item.defaultLocationCode} size="sm" />
                          {locCount > 1 && (
                            <span className="font-mono text-[11px] text-[var(--color-text-muted)]">
                              +{locCount - 1} bin
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-xs text-[var(--color-text-muted)]">
                          {CATEGORY_LABELS[item.category]}
                          {!item.isActive && (
                            <>
                              <span aria-hidden="true"> · </span>
                              <span className="font-semibold text-[var(--color-danger)]">Nonaktif</span>
                            </>
                          )}
                        </p>
                      </button>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="font-mono text-base font-bold tabular-nums text-[var(--color-text-primary)]">
                        {formatQty(item.currentStock)}
                      </p>
                      <p className="text-[11px] text-[var(--color-text-muted)]">{item.unit}</p>
                    </div>
                  </div>
                  {(hasExpiredActive || hasQuarantine || (item.trackBatch && exp)) && (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-[var(--color-bg-subtle)]/70 px-3 py-1.5 text-xs">
                      {hasExpiredActive && (
                        <ExpiryLabel status="expired" daysLeft={expiredExp?.daysLeft ?? null} />
                      )}
                      {hasQuarantine && (
                        <span className="font-semibold text-[var(--color-warning)]">
                          Ada batch karantina
                        </span>
                      )}
                      {!hasExpiredActive && item.trackBatch && exp && nextPickableBatch?.expiryDate && (
                        <div className="flex items-center gap-1.5">
                          <span className="text-[var(--color-text-secondary)]">FEFO:</span>
                          <ExpiryLabel status={exp.status} daysLeft={exp.daysLeft} />
                          <span className="font-mono text-[11px] text-[var(--color-text-muted)]">
                            ({formatDateID(nextPickableBatch.expiryDate)})
                          </span>
                        </div>
                      )}
                    </div>
                  )}
                  {latestArrival && (
                    <button
                      type="button"
                      onClick={() => onSelectItem(item.id)}
                      className="w-full flex items-center justify-between gap-2 rounded-lg bg-[var(--color-bg-subtle)]/70 px-3 py-1.5 text-xs"
                    >
                      <span className="inline-flex items-center gap-1.5 text-[var(--color-text-secondary)]">
                        <Calendar className="h-3.5 w-3.5 shrink-0 text-[var(--color-text-muted)]" strokeWidth={1.75} />
                        <span>Tgl Kedatangan</span>
                      </span>
                      <span className="font-mono tabular-nums font-semibold text-[var(--color-text-primary)]">
                        {formatDateID(latestArrival)}
                      </span>
                    </button>
                  )}
                </div>
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--color-border-default)]">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <StockStatusLabel item={item} />
                    <span aria-hidden="true" className="text-[var(--color-border-strong)]">·</span>
                    <CriticalityLabel level={item.criticality} />
                  </div>
                  {canEdit && item.isActive && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onOpenTx('IN', item.id)}
                        aria-label={`Barang masuk ${item.sku}`}
                        className="flex h-12 w-12 items-center justify-center rounded-lg border border-[var(--color-border-strong)] text-[var(--color-success)]"
                      >
                        <ArrowDownLeft className="h-5 w-5" strokeWidth={2} />
                      </button>
                      <button
                        type="button"
                        disabled={item.currentStock <= 0}
                        onClick={() => onOpenTx('OUT', item.id)}
                        aria-label={`Barang keluar ${item.sku}`}
                        className="flex h-12 w-12 items-center justify-center rounded-lg border border-[var(--color-border-strong)] text-[var(--color-danger)] disabled:opacity-40"
                      >
                        <ArrowUpRight className="h-5 w-5" strokeWidth={2} />
                      </button>
                    </div>
                  )}
                </div>
              </div>
              );
            })}
          </div>

          {remainingCount > 0 && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                onClick={() => setVisibleCount((prev) => prev + 100)}
                className="min-h-[44px] rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-5 text-sm font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
              >
                Tampilkan {Math.min(100, remainingCount)} lagi (sisa {remainingCount})
              </button>
            </div>
          )}
        </>
      )}
      <ImageLightbox
        open={Boolean(lightboxItem?.photoId)}
        mediaId={lightboxItem?.photoId}
        alt={lightboxItem?.name ?? ''}
        caption={lightboxItem?.sku}
        onClose={() => setLightboxItem(null)}
      />
    </div>
  );
};
