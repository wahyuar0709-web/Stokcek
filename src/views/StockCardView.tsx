import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  FileText,
  Info,
  Loader2,
  Printer,
  Search,
  Square,
  X,
} from 'lucide-react';
import { addDaysISO, formatDateID, getTodayWIB } from '../domain/dates';
import { calculateStockCard, sortPositionsFEFO, type StockCardSummary } from '../domain/fefo';
import { formatQty } from '../domain/qty';
import type {
  InventoryItem,
  InventoryTransaction,
  ItemCategory,
  StockBatch,
  StockCardTemplate,
  WarehouseLocation,
} from '../types/inventory';
import { CATEGORY_LABELS } from '../types/inventory';
import { BarcodeSvg } from '../components/ui/BarcodeSvg';
import { EmptyState } from '../components/ui/EmptyState';
import { TxTypeText } from '../components/ui/StatusIndicators';
import {
  RackListPanel,
  type RackListPrintOptions,
} from '../components/stockcard/RackListPanel';
import type { RackManifest } from '../domain/rackList';

export type StockCardPaperSize = 'A4' | 'A5';

type StockStatusFilter = 'all' | 'in_stock' | 'out' | 'low';

export interface BatchPrintProgress {
  done: number;
  total: number;
}

const STOCK_CARD_PAPER_STORAGE_KEY = 'stokcek_stockcard_paper';
const STOCK_CARD_TEMPLATE_STORAGE_KEY = 'stokcek_stockcard_template';

function loadSavedPaperSize(): StockCardPaperSize {
  try {
    const raw = window.localStorage.getItem(STOCK_CARD_PAPER_STORAGE_KEY);
    return raw === 'A5' ? 'A5' : 'A4';
  } catch {
    return 'A4';
  }
}

function loadSavedTemplate(): StockCardTemplate {
  try {
    const raw = window.localStorage.getItem(STOCK_CARD_TEMPLATE_STORAGE_KEY);
    if (raw === 'ledger') return 'ledger';
    if (raw === 'rack-list') return 'rack-list';
    return 'bin-card';
  } catch {
    return 'bin-card';
  }
}

interface StockCardViewProps {
  items: InventoryItem[];
  batches: StockBatch[];
  locations: WarehouseLocation[];
  transactions: InventoryTransaction[];
  companyName: string;
  initialItemId?: string;
  remoteSummary?: StockCardSummary | null;
  remoteSummaryKey?: string | null;
  remoteLoading?: boolean;
  remoteError?: string | null;
  batchPrinting?: BatchPrintProgress | null;
  onQueryChange?: (itemId: string, startDate: string, endDate: string) => void;
  onPrintBatch: (
    itemIds: string[],
    startDate: string,
    endDate: string,
    paperSize: StockCardPaperSize,
    template: StockCardTemplate
  ) => void;
  onPrintRackLists?: (options: RackListPrintOptions) => void;
  onDownloadRackListsPdf?: (manifests: RackManifest[], paperSize: StockCardPaperSize) => void;
}

export const StockCardView: React.FC<StockCardViewProps> = ({
  items,
  batches,
  locations,
  transactions,
  companyName,
  initialItemId,
  remoteSummary,
  remoteSummaryKey,
  remoteLoading,
  remoteError,
  batchPrinting,
  onQueryChange,
  onPrintBatch,
  onPrintRackLists,
  onDownloadRackListsPdf,
}) => {
  const today = getTodayWIB();
  const initialDefaultId = useMemo(() => {
    if (initialItemId && items.some((i) => i.id === initialItemId)) {
      return initialItemId;
    }
    return items.find((i) => i.isActive)?.id ?? items[0]?.id ?? '';
  }, [initialItemId, items]);

  const [previewItemId, setPreviewItemId] = useState(initialDefaultId);
  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    initialDefaultId ? [initialDefaultId] : []
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [zoneFilter, setZoneFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState<'all' | ItemCategory>('all');
  const [stockFilter, setStockFilter] = useState<StockStatusFilter>('all');
  const [showInactive, setShowInactive] = useState(() =>
    Boolean(initialItemId && items.some((i) => i.id === initialItemId && !i.isActive))
  );

  const [startDate, setStartDate] = useState(addDaysISO(today, -30));
  const [endDate, setEndDate] = useState(today);
  const [paperSize, setPaperSize] = useState<StockCardPaperSize>(() =>
    typeof window !== 'undefined' ? loadSavedPaperSize() : 'A4'
  );
  const [template, setTemplate] = useState<StockCardTemplate>(() => {
    if (typeof window === 'undefined') return 'bin-card';
    const saved = loadSavedTemplate();
    return initialItemId && saved === 'rack-list' ? 'bin-card' : saved;
  });

  const hasInactiveItems = useMemo(() => items.some((i) => !i.isActive), [items]);

  const handlePaperSizeChange = (next: StockCardPaperSize) => {
    setPaperSize(next);
    try {
      window.localStorage.setItem(STOCK_CARD_PAPER_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
  };

  const handleTemplateChange = (next: StockCardTemplate) => {
    setTemplate(next);
    try {
      window.localStorage.setItem(STOCK_CARD_TEMPLATE_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
  };

  const zones = useMemo(
    () => Array.from(new Set(locations.map((l) => l.zone))).sort(),
    [locations]
  );

  const locZoneMap = useMemo(
    () => new Map(locations.map((l) => [l.code, l.zone])),
    [locations]
  );

  const visibleItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((it) => {
      if (!showInactive && !it.isActive) return false;
      if (zoneFilter !== 'all' && locZoneMap.get(it.defaultLocationCode) !== zoneFilter) {
        return false;
      }
      if (categoryFilter !== 'all' && it.category !== categoryFilter) {
        return false;
      }
      if (stockFilter === 'in_stock' && it.currentStock <= 0) return false;
      if (stockFilter === 'out' && it.currentStock > 0) return false;
      if (stockFilter === 'low' && it.currentStock > it.reorderPoint) return false;
      if (q) {
        const haystack = `${it.sku} ${it.name} ${it.defaultLocationCode} ${it.subCategory}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [items, showInactive, zoneFilter, categoryFilter, stockFilter, searchQuery, locZoneMap]);

  const visibleIdSet = useMemo(
    () => new Set(visibleItems.map((i) => i.id)),
    [visibleItems]
  );

  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const hiddenSelectedCount = useMemo(
    () => selectedIds.filter((id) => !visibleIdSet.has(id)).length,
    [selectedIds, visibleIdSet]
  );

  const hasActiveFilters =
    Boolean(searchQuery.trim()) ||
    zoneFilter !== 'all' ||
    categoryFilter !== 'all' ||
    stockFilter !== 'all' ||
    showInactive;

  const resetFilters = () => {
    setSearchQuery('');
    setZoneFilter('all');
    setCategoryFilter('all');
    setStockFilter('all');
    setShowInactive(false);
  };

  const toggleId = (id: string) => {
    setSelectedIds((prev) => {
      if (prev.includes(id)) {
        return prev.filter((x) => x !== id);
      }
      return [...prev, id];
    });
  };

  const selectAllVisible = () => {
    const visibleIds = visibleItems.map((i) => i.id);
    setSelectedIds(visibleIds);
    if (visibleIds.length > 0 && !visibleIds.includes(previewItemId)) {
      setPreviewItemId(visibleIds[0]);
    }
  };

  const clearSelection = () => {
    setSelectedIds([]);
  };

  const selectedItem = useMemo(
    () =>
      items.find((i) => i.id === previewItemId) ??
      visibleItems[0] ??
      items[0] ??
      null,
    [items, visibleItems, previewItemId]
  );

  const previewIndexInSelection = useMemo(() => {
    if (!selectedItem) return -1;
    return selectedIds.indexOf(selectedItem.id);
  }, [selectedIds, selectedItem]);

  const handleStepPreview = (delta: -1 | 1) => {
    if (selectedIds.length === 0) return;
    const currentIdx = previewIndexInSelection >= 0 ? previewIndexInSelection : 0;
    const nextIdx = (currentIdx + delta + selectedIds.length) % selectedIds.length;
    setPreviewItemId(selectedIds[nextIdx]);
  };

  const invalidRange = Boolean(startDate && endDate && startDate > endDate);
  const isBatchBusy = Boolean(batchPrinting);

  useEffect(() => {
    if (!onQueryChange || !selectedItem || !startDate || !endDate || invalidRange) return;
    onQueryChange(selectedItem.id, startDate, endDate);
  }, [onQueryChange, selectedItem?.id, startDate, endDate, invalidRange]);

  const summary = useMemo(() => {
    if (!selectedItem) return null;
    const expectedKey = `${selectedItem.id}|${startDate}|${endDate}`;
    if (remoteSummary && (!remoteSummaryKey || remoteSummaryKey === expectedKey)) {
      return remoteSummary;
    }
    return calculateStockCard(transactions, selectedItem.id, startDate, endDate);
  }, [remoteSummary, remoteSummaryKey, transactions, selectedItem, startDate, endDate]);

  const activePositions = useMemo(() => {
    if (!selectedItem) return [];
    return sortPositionsFEFO(
      batches.filter(
        (b) => b.itemId === selectedItem.id && b.status !== 'depleted' && b.quantity > 0
      )
    );
  }, [batches, selectedItem]);

  if (!selectedItem || !summary) {
    return (
      <EmptyState
        icon={FileText}
        title="Belum ada barang untuk Kartu Stok"
        description="Tambahkan master barang terlebih dahulu agar kartu stok dan laporan PDF A4/A5 dapat dibuat."
      />
    );
  }

  const inputCls =
    'mt-1 w-full min-h-[44px] sm:min-h-[38px] rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-base sm:text-sm text-[var(--color-text-primary)] focus:border-[var(--color-primary)] focus:outline-none transition-colors';
  const selectCls =
    'min-h-[44px] sm:min-h-[38px] w-full rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-2.5 text-base sm:text-sm text-[var(--color-text-primary)] focus:border-[var(--color-primary)] focus:outline-none transition-colors';
  const isPreviewChecked = selectedIdSet.has(selectedItem.id);
  const validSelectedIds = selectedIds.filter((id) => items.some((it) => it.id === id));

  const templateSelector = (
    <div
      role="group"
      aria-label="Pilih format cetak kartu stok atau daftar isi rak"
      className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-subtle)] p-1"
    >
      {(
        [
          { id: 'bin-card', label: 'Kartu Rak' },
          { id: 'ledger', label: 'Laporan Mutasi' },
          { id: 'rack-list', label: 'Daftar Isi Rak' },
        ] as const
      ).map((opt) => {
        const active = template === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            aria-pressed={active}
            data-testid={`stockcard-template-${opt.id}`}
            onClick={() => handleTemplateChange(opt.id)}
            className={`min-h-[44px] sm:min-h-[34px] rounded-lg px-2 text-xs font-semibold transition-all whitespace-nowrap ${
              active
                ? 'bg-[var(--color-bg-surface)] text-[var(--color-primary)] shadow-sm ring-1 ring-[var(--color-primary)]/30'
                : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );

  if (template === 'rack-list' && onPrintRackLists && onDownloadRackListsPdf) {
    return (
      <RackListPanel
        items={items}
        batches={batches}
        locations={locations}
        companyName={companyName}
        paperSize={paperSize}
        onPaperSizeChange={handlePaperSizeChange}
        templateSelector={templateSelector}
        onPrintRackLists={onPrintRackLists}
        onDownloadRackListsPdf={onDownloadRackListsPdf}
      />
    );
  }

  const printDisabled = invalidRange || validSelectedIds.length === 0 || isBatchBusy;
  const handlePrintBatchClick = () =>
    onPrintBatch(validSelectedIds, startDate, endDate, paperSize, template);
  const printButtonContent = batchPrinting ? (
    <>
      <Loader2 className="h-4 w-4 animate-spin shrink-0" strokeWidth={2} />
      <span className="truncate">
        Menyiapkan {batchPrinting.done}/{batchPrinting.total} Kartu Stok...
      </span>
    </>
  ) : (
    <>
      <Printer className="h-4 w-4 shrink-0" strokeWidth={2} />
      <span className="truncate">
        {validSelectedIds.length === 0
          ? 'Pilih Barang untuk Cetak'
          : `Cetak ${validSelectedIds.length} ${template === 'bin-card' ? 'Kartu Rak' : 'Laporan Mutasi'} (${paperSize})`}
      </span>
    </>
  );

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start pb-24 lg:pb-0">
      {/* Selector & Filters Column */}
      <div className="xl:col-span-5 card-surface rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-[var(--color-text-primary)]">
            Pilih Barang untuk Kartu Stok
          </h2>
          <span className="font-mono text-xs tabular-nums text-[var(--color-text-muted)]">
            {validSelectedIds.length} dipilih
          </span>
        </div>

        {/* Search Input */}
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[var(--color-text-muted)]"
            strokeWidth={1.75}
            aria-hidden="true"
          />
          <input
            type="text"
            aria-label="Cari barang untuk kartu stok"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Cari SKU, nama barang, atau rak..."
            className="w-full min-h-[44px] sm:min-h-[38px] rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] pl-9 pr-9 text-base sm:text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] focus:border-[var(--color-primary)] focus:outline-none transition-colors"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Bersihkan pencarian"
              className="absolute right-1 top-1/2 -translate-y-1/2 flex h-9 w-9 items-center justify-center rounded-lg text-[var(--color-text-muted)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)]"
            >
              <X className="h-4 w-4" strokeWidth={2} />
            </button>
          )}
        </div>

        {/* Filter Controls */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <select
            aria-label="Filter zona rak kartu stok"
            value={zoneFilter}
            onChange={(e) => setZoneFilter(e.target.value)}
            className={selectCls}
          >
            <option value="all">Semua Zona</option>
            {zones.map((z) => (
              <option key={z} value={z}>
                Zona {z}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter kategori barang kartu stok"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as 'all' | ItemCategory)}
            className={selectCls}
          >
            <option value="all">Semua Kategori</option>
            <option value="raw_material">{CATEGORY_LABELS.raw_material}</option>
            <option value="spare_part">{CATEGORY_LABELS.spare_part}</option>
            <option value="tools_indirect">{CATEGORY_LABELS.tools_indirect}</option>
          </select>

          <select
            aria-label="Filter status stok kartu stok"
            value={stockFilter}
            onChange={(e) => setStockFilter(e.target.value as StockStatusFilter)}
            className={`${selectCls} sm:col-span-2`}
          >
            <option value="all">Semua Status Stok</option>
            <option value="in_stock">Ada Stok (&gt; 0)</option>
            <option value="low">Stok Rendah (&le; ROP)</option>
            <option value="out">Stok Kosong (0)</option>
          </select>
        </div>

        {/* Bulk Selection Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={visibleItems.length === 0 || isBatchBusy}
              onClick={selectAllVisible}
              className="min-h-[44px] sm:min-h-[36px] rounded-xl border border-[var(--color-border-strong)] px-3 text-xs font-medium hover:bg-[var(--color-bg-subtle)] transition-colors disabled:opacity-45"
            >
              Pilih Semua ({visibleItems.length})
            </button>
            <button
              type="button"
              disabled={validSelectedIds.length === 0 || isBatchBusy}
              onClick={clearSelection}
              className="min-h-[44px] sm:min-h-[36px] rounded-xl border border-[var(--color-border-strong)] px-3 text-xs font-medium hover:bg-[var(--color-bg-subtle)] transition-colors disabled:opacity-45"
            >
              Kosongkan
            </button>
          </div>
          {hasInactiveItems && (
            <label className="inline-flex items-center gap-1.5 text-xs text-[var(--color-text-secondary)] cursor-pointer select-none min-h-[36px]">
              <input
                type="checkbox"
                checked={showInactive}
                onChange={(e) => setShowInactive(e.target.checked)}
                className="h-4 w-4 rounded border-[var(--color-border-strong)] accent-[var(--color-primary)]"
              />
              <span>Nonaktif</span>
            </label>
          )}
        </div>

        {hiddenSelectedCount > 0 && (
          <p className="text-[11px] text-[var(--color-text-secondary)]">
            <span className="font-mono font-semibold text-[var(--color-primary)]">
              {hiddenSelectedCount}
            </span>{' '}
            barang terpilih berada di luar filter saat ini dan tetap ikut dicetak.
          </p>
        )}

        {/* Item Checklist */}
        <div className="max-h-72 overflow-y-auto divide-y divide-[var(--color-border-default)] rounded-xl border border-[var(--color-border-default)]">
          {visibleItems.length === 0 ? (
            <div className="p-5 text-center space-y-2">
              <p className="text-xs text-[var(--color-text-secondary)]">
                Tidak ada barang yang cocok dengan filter saat ini.
              </p>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="min-h-[36px] rounded-lg border border-[var(--color-border-strong)] px-3 text-xs font-semibold text-[var(--color-primary)] hover:bg-[var(--color-bg-subtle)]"
                >
                  Reset Filter
                </button>
              )}
            </div>
          ) : (
            visibleItems.map((it) => {
              const checked = selectedIdSet.has(it.id);
              const isPreviewing = selectedItem.id === it.id;
              return (
                <div
                  key={it.id}
                  className={`flex items-center transition-colors ${
                    isPreviewing
                      ? 'bg-[var(--color-primary-soft)]/55'
                      : 'hover:bg-[var(--color-bg-subtle)]/60'
                  }`}
                >
                  <button
                    type="button"
                    aria-pressed={checked}
                    aria-label={`${checked ? 'Batal pilih' : 'Pilih'} ${it.name} untuk cetak kartu stok`}
                    disabled={isBatchBusy}
                    onClick={() => {
                      toggleId(it.id);
                      if (!checked) {
                        setPreviewItemId(it.id);
                      }
                    }}
                    className="flex h-12 w-11 shrink-0 items-center justify-center disabled:opacity-50"
                  >
                    {checked ? (
                      <CheckSquare
                        className="h-4 w-4 text-[var(--color-primary)]"
                        strokeWidth={2}
                      />
                    ) : (
                      <Square
                        className="h-4 w-4 text-[var(--color-text-muted)]"
                        strokeWidth={1.75}
                      />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewItemId(it.id)}
                    className="min-w-0 flex-1 py-2.5 pr-3 text-left"
                  >
                    <p className="text-sm font-medium text-[var(--color-text-primary)] truncate">
                      {it.name}
                      {!it.isActive && (
                        <span className="ml-1.5 text-[10px] font-semibold text-[var(--color-text-muted)]">
                          (Nonaktif)
                        </span>
                      )}
                    </p>
                    <div className="flex items-center justify-between gap-2 font-mono text-xs text-[var(--color-text-muted)]">
                      <span className="min-w-0 truncate">
                        {it.sku} · {it.defaultLocationCode || '—'}
                      </span>
                      <span className="shrink-0 whitespace-nowrap tabular-nums text-[var(--color-text-secondary)]">
                        Stok {formatQty(it.currentStock)} {it.unit}
                      </span>
                    </div>
                  </button>
                </div>
              );
            })
          )}
        </div>

        {/* Date Range & Paper Size */}
        <div className="space-y-3 pt-2 border-t border-[var(--color-border-default)]">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="sc-start"
                className="block text-xs font-semibold text-[var(--color-text-secondary)]"
              >
                Dari Tanggal
              </label>
              <input
                id="sc-start"
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className={`${inputCls} font-mono`}
              />
            </div>
            <div>
              <label
                htmlFor="sc-end"
                className="block text-xs font-semibold text-[var(--color-text-secondary)]"
              >
                Sampai Tanggal
              </label>
              <input
                id="sc-end"
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className={`${inputCls} font-mono`}
              />
            </div>
          </div>

          {invalidRange && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-lg border border-[var(--color-danger)]/40 bg-[var(--color-danger-soft)] px-3 py-2 text-xs font-medium text-[var(--color-danger)]"
            >
              <AlertTriangle className="h-4 w-4 shrink-0" strokeWidth={2} />
              &ldquo;Dari Tanggal&rdquo; tidak boleh lebih baru dari &ldquo;Sampai Tanggal&rdquo;.
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-semibold text-[var(--color-text-secondary)]">
              Format Dokumen Cetak
            </span>
            {templateSelector}
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-semibold text-[var(--color-text-secondary)]">
              Ukuran Kertas
            </span>
            <div
              role="group"
              aria-label="Pilih ukuran kertas cetak kartu stok"
              className="grid grid-cols-2 gap-1.5 rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-subtle)] p-1"
            >
              {(['A4', 'A5'] as const).map((size) => {
                const active = paperSize === size;
                return (
                  <button
                    key={size}
                    type="button"
                    aria-pressed={active}
                    onClick={() => handlePaperSizeChange(size)}
                    className={`min-h-[44px] sm:min-h-[34px] rounded-lg px-2.5 text-xs font-semibold transition-all whitespace-nowrap ${
                      active
                        ? 'bg-[var(--color-bg-surface)] text-[var(--color-primary)] shadow-sm ring-1 ring-[var(--color-primary)]/30'
                        : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
                    }`}
                  >
                    {size === 'A4' ? 'A4 (210×297 mm)' : 'A5 (148×210 mm)'}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Sheet Calculation Info Box */}
          <div className="flex items-start gap-2 rounded-xl border border-[var(--color-primary)]/25 bg-[var(--color-primary-soft)]/70 px-3 py-2.5 text-xs text-[var(--color-text-primary)]">
            <Info
              className="h-4 w-4 shrink-0 text-[var(--color-primary)] mt-0.5"
              strokeWidth={1.75}
            />
            <div className="space-y-0.5">
              {validSelectedIds.length > 0 ? (
                <>
                  <p className="font-semibold">
                    <span className="font-mono">{validSelectedIds.length}</span> kartu stok dipilih
                    → minimal{' '}
                    <span className="font-mono text-[var(--color-primary)]">
                      {validSelectedIds.length} lembar {paperSize}
                    </span>
                  </p>
                  <p className="text-[var(--color-text-secondary)]">
                    {template === 'bin-card'
                      ? `Format Kartu Rak: baris awal/IN terisi otomatis lalu ditambah baris kosong siap tulis tangan (${paperSize === 'A4' ? '24' : '16'} baris/lembar, min. 8 baris kosong) + kolom Paraf, tanpa tanda tangan SPV.`
                      : 'Format Laporan Mutasi: rekap lengkap saldo awal, mutasi periode, dan rincian lot/bin aktif (tanpa blok tanda tangan SPV).'}
                  </p>
                  {validSelectedIds.length > 30 && (
                    <p className="text-[var(--color-warning)] font-medium">
                      Jumlah cetak besar — menyiapkan {validSelectedIds.length} kartu stok dapat
                      memerlukan beberapa detik.
                    </p>
                  )}
                </>
              ) : (
                <p className="text-[var(--color-text-secondary)]">
                  Centang minimal satu barang untuk mencetak kartu stok secara satuan atau massal.
                </p>
              )}
            </div>
          </div>
        </div>

        {/* Primary Batch Print Button (desktop; mobile uses fixed bar above bottom nav) */}
        <button
          type="button"
          disabled={printDisabled}
          aria-busy={isBatchBusy}
          onClick={handlePrintBatchClick}
          className="hidden lg:inline-flex w-full min-h-[42px] items-center justify-center gap-2 rounded-xl bg-[var(--color-primary)] px-4 text-sm font-semibold text-[var(--color-on-primary)] hover:opacity-95 active:scale-[0.98] transition-all disabled:opacity-45"
        >
          {printButtonContent}
        </button>
      </div>

      {/* Live Preview Sheet */}
      <div className="xl:col-span-7 card-surface rounded-2xl p-4 sm:p-6 space-y-5">
        {validSelectedIds.length > 1 && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-subtle)] px-3 py-2 text-xs">
            <span className="text-[var(--color-text-secondary)]">
              {previewIndexInSelection >= 0 ? (
                <>
                  Pratinjau barang terpilih{' '}
                  <span className="font-mono font-semibold text-[var(--color-text-primary)]">
                    {previewIndexInSelection + 1} / {validSelectedIds.length}
                  </span>
                </>
              ) : (
                <>
                  Menampilkan pratinjau di luar daftar cetak ({validSelectedIds.length} barang
                  terpilih).
                </>
              )}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => handleStepPreview(-1)}
                aria-label="Pratinjau barang terpilih sebelumnya"
                className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-2.5 text-xs font-semibold hover:bg-[var(--color-bg-canvas)]"
              >
                <ChevronLeft className="h-3.5 w-3.5" strokeWidth={2} />
                Prev
              </button>
              <button
                type="button"
                onClick={() => handleStepPreview(1)}
                aria-label="Pratinjau barang terpilih berikutnya"
                className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-2.5 text-xs font-semibold hover:bg-[var(--color-bg-canvas)]"
              >
                Next
                <ChevronRight className="h-3.5 w-3.5" strokeWidth={2} />
              </button>
            </div>
          </div>
        )}

        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-[var(--color-border-default)] pb-4">
          <div className="min-w-0 space-y-1">
            <p className="text-xs font-semibold text-[var(--color-text-muted)]">{companyName}</p>
            <h2 className="text-lg font-bold text-[var(--color-text-primary)] break-words">
              Kartu Stok — {selectedItem.name}
            </h2>
            <p className="text-xs text-[var(--color-text-secondary)]">
              <span className="font-mono font-semibold">{selectedItem.sku}</span> ·{' '}
              {CATEGORY_LABELS[selectedItem.category]} · Rak{' '}
              <span className="font-mono">{selectedItem.defaultLocationCode}</span> · Satuan{' '}
              {selectedItem.unit}
            </p>
            <div className="pt-1">
              <button
                type="button"
                aria-pressed={isPreviewChecked}
                disabled={isBatchBusy}
                onClick={() => toggleId(selectedItem.id)}
                className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition-colors ${
                  isPreviewChecked
                    ? 'border-[var(--color-primary)]/40 bg-[var(--color-primary-soft)] text-[var(--color-primary)]'
                    : 'border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
                }`}
              >
                {isPreviewChecked ? (
                  <CheckSquare className="h-3.5 w-3.5" strokeWidth={2} />
                ) : (
                  <Square className="h-3.5 w-3.5" strokeWidth={1.75} />
                )}
                {isPreviewChecked ? 'Ikut Dicetak' : 'Centang untuk Cetak'}
              </button>
            </div>
          </div>
          <div className="w-40 rounded-xl border border-[var(--color-border-default)] bg-white p-2 shrink-0">
            <BarcodeSvg value={selectedItem.sku} height={36} />
          </div>
        </div>

        {remoteError && !invalidRange && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-lg border border-[var(--color-warning)]/40 bg-[var(--color-warning-soft)] px-3 py-2 text-xs font-medium text-[var(--color-warning)]"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" strokeWidth={2} />
            {remoteError}
          </div>
        )}
        {remoteLoading && !invalidRange && (
          <div className="text-xs text-[var(--color-text-secondary)]">
            Menghitung saldo awal &amp; mutasi dari Supabase...
          </div>
        )}

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-5 gap-3 text-sm">
          <div className="rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-subtle)] p-3.5">
            <p className="text-[11px] font-medium text-[var(--color-text-secondary)]">Saldo Awal</p>
            <p className="mt-1 font-mono text-base sm:text-lg font-bold tabular-nums">
              {formatQty(summary.openingBalance, selectedItem.unit)}
            </p>
          </div>
          <div className="rounded-xl border border-[var(--color-success)]/20 bg-[var(--color-success-soft)] p-3.5">
            <p className="text-[11px] font-medium text-[var(--color-success)]">Total Masuk</p>
            <p className="mt-1 font-mono text-base sm:text-lg font-bold tabular-nums text-[var(--color-success)]">
              +{formatQty(summary.totalIn)}
            </p>
          </div>
          <div className="rounded-xl border border-[var(--color-danger)]/20 bg-[var(--color-danger-soft)] p-3.5">
            <p className="text-[11px] font-medium text-[var(--color-danger)]">Total Keluar</p>
            <p className="mt-1 font-mono text-base sm:text-lg font-bold tabular-nums text-[var(--color-danger)]">
              −{formatQty(summary.totalOut)}
            </p>
          </div>
          <div className="rounded-xl border border-[var(--color-warning)]/20 bg-[var(--color-warning-soft)] p-3.5">
            <p className="text-[11px] font-medium text-[var(--color-warning)]">Penyesuaian</p>
            <p className="mt-1 font-mono text-base sm:text-lg font-bold tabular-nums text-[var(--color-warning)]">
              {summary.totalAdjustNet > 0 ? '+' : summary.totalAdjustNet < 0 ? '−' : ''}
              {formatQty(Math.abs(summary.totalAdjustNet))}
            </p>
          </div>
          <div className="col-span-2 sm:col-span-1 rounded-xl border border-[var(--color-primary)]/20 bg-[var(--color-primary-soft)] p-3.5">
            <p className="text-[11px] font-medium text-[var(--color-primary)]">Saldo Akhir</p>
            <p className="mt-1 font-mono text-base sm:text-lg font-bold tabular-nums text-[var(--color-primary)]">
              {formatQty(summary.closingBalance, selectedItem.unit)}
            </p>
          </div>
        </div>

        {/* Ledger — Mobile Stacked Cards (no horizontal scroll) */}
        <div className="md:hidden rounded-xl border border-[var(--color-border-default)] overflow-hidden divide-y divide-[var(--color-border-default)]">
          <div className="flex items-center justify-between gap-2 bg-[var(--color-bg-subtle)] px-3.5 py-2.5 text-xs font-semibold">
            <span className="text-[var(--color-text-secondary)]">
              Saldo Awal per {formatDateID(startDate)}
            </span>
            <span className="font-mono tabular-nums text-[var(--color-text-primary)]">
              {formatQty(summary.openingBalance, selectedItem.unit)}
            </span>
          </div>
          {summary.rows.length === 0 ? (
            <div className="px-3.5 py-6 text-center text-sm text-[var(--color-text-muted)]">
              Tidak ada pergerakan pada rentang tanggal ini.
            </div>
          ) : (
            summary.rows.map((tx) => {
              const locLabel =
                tx.fromLocation && tx.toLocation && tx.fromLocation !== tx.toLocation
                  ? `${tx.fromLocation} → ${tx.toLocation}`
                  : tx.toLocation || tx.fromLocation || '—';
              return (
                <div
                  key={tx.id}
                  className="bg-[var(--color-bg-surface)] px-3.5 py-3 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
                      <span className="text-xs font-medium text-[var(--color-text-secondary)] whitespace-nowrap">
                        {formatDateID(tx.createdAt)}
                      </span>
                      <TxTypeText type={tx.type} />
                    </div>
                    <div className="text-right shrink-0">
                      <span className="text-[11px] text-[var(--color-text-muted)] mr-1">Saldo</span>
                      <span className="font-mono text-sm font-bold tabular-nums text-[var(--color-text-primary)]">
                        {formatQty(tx.balanceAfter)}
                      </span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-mono text-[var(--color-text-secondary)] break-words min-w-0">
                      {tx.lotNumber} · {locLabel}
                    </span>
                    <span
                      className={`font-mono font-semibold tabular-nums shrink-0 ${
                        tx.signedDelta > 0
                          ? 'text-[var(--color-success)]'
                          : tx.signedDelta < 0
                            ? 'text-[var(--color-danger)]'
                            : 'text-[var(--color-text-muted)]'
                      }`}
                    >
                      {tx.signedDelta > 0
                        ? `Masuk +${formatQty(tx.signedDelta)}`
                        : tx.signedDelta < 0
                          ? `Keluar −${formatQty(Math.abs(tx.signedDelta))}`
                          : 'Mutasi 0'}
                    </span>
                  </div>
                  <p className="text-xs text-[var(--color-text-secondary)] break-words leading-relaxed">
                    <span className="font-mono font-medium text-[var(--color-text-primary)]">
                      {tx.referenceDoc}
                    </span>{' '}
                    · {tx.counterparty}
                    {tx.reason ? ` (${tx.reason})` : ''}
                  </p>
                </div>
              );
            })
          )}
          <div className="flex items-center justify-between gap-2 bg-[var(--color-primary-soft)] px-3.5 py-2.5 text-xs font-bold">
            <span className="text-[var(--color-primary)]">Saldo Akhir Periode</span>
            <span className="font-mono tabular-nums text-[var(--color-primary)]">
              {formatQty(summary.closingBalance, selectedItem.unit)}
            </span>
          </div>
          {template === 'bin-card' && (
            <div className="px-3.5 py-2.5 bg-[var(--color-bg-subtle)]/50 text-[11px] text-[var(--color-text-secondary)] text-center">
              + Baris kosong siap tulis tangan &amp; kolom Paraf dicetak penuh di kertas {paperSize} ({paperSize === 'A4' ? '24' : '16'} baris/lembar)
            </div>
          )}
        </div>

        {/* Ledger — Desktop Table */}
        <div className="hidden md:block overflow-x-auto rounded-xl border border-[var(--color-border-default)]">
          <table className="w-full text-sm">
            <thead className="sticky top-0 z-10 bg-[var(--color-bg-subtle)]/95 backdrop-blur-sm">
              <tr className="border-b border-[var(--color-border-default)] text-left text-[11px] font-semibold text-[var(--color-text-secondary)]">
                <th className="py-2.5 pl-3.5 pr-3">Tanggal</th>
                {template === 'bin-card' ? (
                  <th className="py-2.5 px-3">Uraian / No. Dok. / Penerima</th>
                ) : (
                  <>
                    <th className="py-2.5 px-3">Jenis</th>
                    <th className="py-2.5 px-3">Lot / Lokasi</th>
                    <th className="py-2.5 px-3">Dokumen &amp; Keterangan</th>
                  </>
                )}
                <th className="py-2.5 px-3 text-right">Masuk</th>
                <th className="py-2.5 px-3 text-right">Keluar</th>
                <th className={`py-2.5 px-3 text-right ${template === 'ledger' ? 'pr-3.5' : ''}`}>
                  {template === 'bin-card' ? 'Sisa' : 'Saldo'}
                </th>
                {template === 'bin-card' && (
                  <th className="py-2.5 pl-3 pr-3.5 text-center w-16">Paraf</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--color-border-default)]">
              <tr className="bg-[var(--color-bg-subtle)]/50 text-xs font-semibold">
                <td colSpan={template === 'bin-card' ? 4 : 6} className="py-2.5 pl-3.5 pr-3">
                  {template === 'bin-card' && summary.rows.length === 0
                    ? `Stok Awal Kartu (Rak ${selectedItem.defaultLocationCode || '—'})`
                    : `Saldo Awal per ${formatDateID(startDate)}`}
                </td>
                <td
                  className={`py-2.5 px-3 text-right font-mono tabular-nums ${
                    template === 'ledger' ? 'pr-3.5' : ''
                  }`}
                >
                  {formatQty(summary.openingBalance)}
                </td>
                {template === 'bin-card' && <td className="py-2.5 pl-3 pr-3.5" />}
              </tr>
              {summary.rows.length === 0 ? (
                template === 'ledger' ? (
                  <tr>
                    <td
                      colSpan={7}
                      className="py-6 text-center text-sm text-[var(--color-text-muted)]"
                    >
                      Tidak ada pergerakan pada rentang tanggal ini.
                    </td>
                  </tr>
                ) : null
              ) : (
                summary.rows.map((tx) => (
                  <tr key={tx.id}>
                    <td className="py-2.5 pl-3.5 pr-3 text-xs whitespace-nowrap">
                      {formatDateID(tx.createdAt)}
                    </td>
                    {template === 'bin-card' ? (
                      <td className="py-2.5 px-3 text-xs text-[var(--color-text-secondary)]">
                        <span className="font-semibold text-[var(--color-text-primary)]">
                          {tx.referenceDoc}
                        </span>{' '}
                        · {tx.counterparty}
                        {tx.reason ? ` (${tx.reason})` : ''}
                      </td>
                    ) : (
                      <>
                        <td className="py-2.5 px-3">
                          <TxTypeText type={tx.type} />
                        </td>
                        <td className="py-2.5 px-3 font-mono text-xs whitespace-nowrap text-[var(--color-text-secondary)]">
                          {tx.lotNumber} ·{' '}
                          {tx.fromLocation && tx.toLocation && tx.fromLocation !== tx.toLocation
                            ? `${tx.fromLocation} → ${tx.toLocation}`
                            : tx.toLocation || tx.fromLocation || '—'}
                        </td>
                        <td className="py-2.5 px-3 text-xs text-[var(--color-text-secondary)]">
                          <span className="font-mono text-[var(--color-text-primary)]">
                            {tx.referenceDoc}
                          </span>{' '}
                          · {tx.counterparty}
                          {tx.reason ? ` (${tx.reason})` : ''}
                        </td>
                      </>
                    )}
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[var(--color-success)]">
                      {tx.signedDelta > 0 ? `+${formatQty(tx.signedDelta)}` : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[var(--color-danger)]">
                      {tx.signedDelta < 0 ? `−${formatQty(Math.abs(tx.signedDelta))}` : '—'}
                    </td>
                    <td
                      className={`py-2.5 px-3 text-right font-mono tabular-nums font-semibold ${
                        template === 'ledger' ? 'pr-3.5' : ''
                      }`}
                    >
                      {formatQty(tx.balanceAfter)}
                    </td>
                    {template === 'bin-card' && <td className="py-2.5 pl-3 pr-3.5" />}
                  </tr>
                ))
              )}
              {template === 'bin-card' &&
                Array.from({ length: 5 }).map((_, idx) => (
                  <tr key={`preview-blank-${idx}`} className="h-9 bg-[var(--color-bg-surface)]">
                    <td className="px-3 text-[10px] text-[var(--color-text-muted)]/40">&nbsp;</td>
                    <td className="px-3">&nbsp;</td>
                    <td className="px-3">&nbsp;</td>
                    <td className="px-3">&nbsp;</td>
                    <td className="px-3">&nbsp;</td>
                    <td className="px-3">&nbsp;</td>
                  </tr>
                ))}
            </tbody>
          </table>
          {template === 'bin-card' && (
            <div className="border-t border-[var(--color-border-default)] bg-[var(--color-bg-subtle)]/40 px-3.5 py-2 text-[11px] text-[var(--color-text-muted)]">
              Pratinjau menampilkan 5 contoh baris kosong. Saat dicetak di {paperSize}, tabel terisi otomatis dengan baris kosong hingga {paperSize === 'A4' ? '24' : '16'} baris total (minimal 8 baris kosong) — tanpa tanda tangan SPV.
            </div>
          )}
        </div>

        {/* Active Positions Snapshot */}
        {activePositions.length > 0 && (
          <div className="border-t border-[var(--color-border-default)] pt-4">
            <h3 className="text-xs font-semibold text-[var(--color-text-secondary)] mb-2">
              Posisi Lot / Bin Aktif Saat Ini (Urutan FEFO)
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {activePositions.map((pos) => (
                <div
                  key={pos.id}
                  className="rounded-lg border border-[var(--color-border-default)] px-3 py-2 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0 font-mono">
                    <p className="font-semibold text-[var(--color-text-primary)] truncate">
                      {pos.lotNumber}
                    </p>
                    <p className="text-[var(--color-text-muted)] truncate">
                      {pos.locationCode}
                      {pos.expiryDate ? ` · Exp ${formatDateID(pos.expiryDate)}` : ''}
                    </p>
                  </div>
                  <span className="font-mono font-bold tabular-nums shrink-0">
                    {formatQty(pos.quantity, selectedItem.unit)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Mobile fixed action bar above bottom navigation */}
      <div
        data-testid="stockcard-mobile-action-bar"
        className="lg:hidden print:hidden fixed left-0 right-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-20 border-t border-[var(--color-border-default)] bg-[var(--color-bg-surface)]/95 backdrop-blur-md px-4 pt-2 pb-3 shadow-[0_-4px_12px_rgba(15,23,42,0.06)]"
      >
        <button
          type="button"
          disabled={printDisabled}
          aria-busy={isBatchBusy}
          onClick={handlePrintBatchClick}
          className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--color-primary)] px-4 text-sm font-semibold text-[var(--color-on-primary)] hover:opacity-95 active:scale-[0.98] transition-all disabled:opacity-45"
        >
          {printButtonContent}
        </button>
      </div>
    </div>
  );
};
