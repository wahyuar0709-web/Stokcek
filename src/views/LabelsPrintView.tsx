import React, { useMemo, useState } from 'react';
import { CheckSquare, Download, FileText, Info, Printer, Square } from 'lucide-react';
import {
  calculateLabelSheets,
  formatRackLabelSubtitle,
  formatRackZoneBadge,
  isValidLabelFormat,
  LABEL_FORMAT_LIST,
  LABEL_FORMAT_META,
  type LabelFormat,
  type LabelInfoMode,
} from '../domain/labelFormats';
import { formatQty } from '../domain/qty';
import type { InventoryItem, WarehouseLocation } from '../types/inventory';
import { CATEGORY_LABELS } from '../types/inventory';
import { BarcodeSvg } from '../components/ui/BarcodeSvg';
import { buildPrintPdfTitle } from '../utils/printTitle';

const LABEL_FORMAT_STORAGE_KEY = 'stokcek_label_format';
const LABEL_INFO_MODE_STORAGE_KEY = 'stokcek_label_info_mode';

function loadSavedLabelFormat(): LabelFormat {
  try {
    const raw = window.localStorage.getItem(LABEL_FORMAT_STORAGE_KEY);
    return isValidLabelFormat(raw) ? raw : 'a4-24';
  } catch {
    return 'a4-24';
  }
}

function loadSavedInfoMode(): LabelInfoMode {
  try {
    const raw = window.localStorage.getItem(LABEL_INFO_MODE_STORAGE_KEY);
    return raw === 'minmax' ? 'minmax' : 'stock';
  } catch {
    return 'stock';
  }
}

interface LabelsPrintViewProps {
  items: InventoryItem[];
  locations: WarehouseLocation[];
  companyName: string;
  initialItemId?: string;
  initialTab?: 'sku' | 'rack';
  initialLocationCodes?: string[];
  onPrintLabels: (
    itemIds: string[],
    format: LabelFormat,
    copies: number,
    infoMode: LabelInfoMode
  ) => void;
  onPrintRackLabels: (
    locationCodes: string[],
    format: LabelFormat,
    copies: number
  ) => void;
  onDownloadLabelsPdf?: (
    itemIds: string[],
    format: LabelFormat,
    copies: number,
    infoMode: LabelInfoMode
  ) => void;
  onDownloadRackLabelsPdf?: (
    locationCodes: string[],
    format: LabelFormat,
    copies: number
  ) => void;
  onOpenStockCard?: (itemId?: string) => void;
}

export const LabelsPrintView: React.FC<LabelsPrintViewProps> = ({
  items,
  locations,
  companyName,
  initialItemId,
  initialTab = 'sku',
  initialLocationCodes,
  onPrintLabels,
  onPrintRackLabels,
  onDownloadLabelsPdf,
  onDownloadRackLabelsPdf,
  onOpenStockCard,
}) => {
  const activeItems = useMemo(() => items.filter((i) => i.isActive), [items]);
  const [labelType, setLabelType] = useState<'sku' | 'rack'>(
    initialLocationCodes && initialLocationCodes.length > 0 ? 'rack' : initialTab
  );
  const [selectedIds, setSelectedIds] = useState<string[]>(
    initialItemId ? [initialItemId] : activeItems.slice(0, 6).map((i) => i.id)
  );
  const [selectedLocCodes, setSelectedLocCodes] = useState<string[]>(() => {
    if (initialLocationCodes && initialLocationCodes.length > 0) {
      const wanted = new Set(initialLocationCodes.map((c) => c.trim().toUpperCase()));
      const matched = locations
        .filter((l) => wanted.has(l.code.trim().toUpperCase()))
        .map((l) => l.code);
      if (matched.length > 0) return matched;
    }
    return locations.slice(0, 6).map((l) => l.code);
  });
  const [format, setFormat] = useState<LabelFormat>(() =>
    typeof window !== 'undefined' ? loadSavedLabelFormat() : 'a4-24'
  );
  const [infoMode, setInfoMode] = useState<LabelInfoMode>(() =>
    typeof window !== 'undefined' ? loadSavedInfoMode() : 'stock'
  );
  const [copies, setCopies] = useState(1);
  const [zoneFilter, setZoneFilter] = useState('all');

  const formatMeta = LABEL_FORMAT_META[format];

  const handleFormatChange = (next: LabelFormat) => {
    setFormat(next);
    try {
      window.localStorage.setItem(LABEL_FORMAT_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
  };

  const handleInfoModeChange = (next: LabelInfoMode) => {
    setInfoMode(next);
    try {
      window.localStorage.setItem(LABEL_INFO_MODE_STORAGE_KEY, next);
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
    if (zoneFilter === 'all') return activeItems;
    return activeItems.filter((i) => locZoneMap.get(i.defaultLocationCode) === zoneFilter);
  }, [activeItems, zoneFilter, locZoneMap]);

  const visibleLocs = useMemo(() => {
    if (zoneFilter === 'all') return locations;
    return locations.filter((l) => l.zone === zoneFilter);
  }, [locations, zoneFilter]);

  const toggleId = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const toggleLocCode = (code: string) => {
    setSelectedLocCodes((prev) =>
      prev.includes(code) ? prev.filter((x) => x !== code) : [...prev, code]
    );
  };

  const selectAllVisible = () => {
    if (labelType === 'sku') {
      setSelectedIds(visibleItems.map((i) => i.id));
    } else {
      setSelectedLocCodes(visibleLocs.map((l) => l.code));
    }
  };

  const clearSelection = () => {
    if (labelType === 'sku') setSelectedIds([]);
    else setSelectedLocCodes([]);
  };

  const previewItems = useMemo(
    () =>
      selectedIds
        .map((id) => activeItems.find((i) => i.id === id))
        .filter((x): x is InventoryItem => Boolean(x))
        .slice(0, 6),
    [selectedIds, activeItems]
  );

  const previewLocs = useMemo(
    () =>
      selectedLocCodes
        .map((code) => locations.find((l) => l.code === code))
        .filter((x): x is WarehouseLocation => Boolean(x))
        .slice(0, 6),
    [selectedLocCodes, locations]
  );

  const currentCount = labelType === 'sku' ? selectedIds.length : selectedLocCodes.length;
  const totalLabels = currentCount * copies;
  const { sheetsNeeded, leftoverSlots } = calculateLabelSheets(totalLabels, format);
  const stockCardTargetId = selectedIds[0] || activeItems[0]?.id;

  const hasDownloadPdf = Boolean(onDownloadLabelsPdf || onDownloadRackLabelsPdf);
  const handleDownloadPdfClick = () =>
    labelType === 'sku'
      ? onDownloadLabelsPdf?.(selectedIds, format, copies, infoMode)
      : onDownloadRackLabelsPdf?.(selectedLocCodes, format, copies);
  const handlePrintLabelsClick = () =>
    labelType === 'sku'
      ? onPrintLabels(selectedIds, format, copies, infoMode)
      : onPrintRackLabels(selectedLocCodes, format, copies);
  const downloadLabelText = `Unduh PDF (${totalLabels} ${labelType === 'sku' ? 'Label Barcode' : 'Label Rak'} · ${formatMeta.paperShort})`;
  const printLabelText = `Cetak Langsung ${totalLabels} ${labelType === 'sku' ? 'Label Barcode' : 'Label Lokasi Rak'}`;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start pb-24 lg:pb-0">
      {/* Selector Column */}
      <div className="lg:col-span-5 card-surface rounded-2xl p-4 sm:p-5 space-y-4">
        <div
          role="group"
          aria-label="Pilih jenis label cetak"
          className="grid grid-cols-2 gap-1 rounded-xl bg-[var(--color-bg-subtle)] p-1 border border-[var(--color-border-default)]"
        >
          <button
            type="button"
            aria-pressed={labelType === 'sku'}
            onClick={() => setLabelType('sku')}
            className={`min-h-[48px] sm:min-h-[40px] rounded-lg text-xs sm:text-sm font-semibold transition-all ${
              labelType === 'sku'
                ? 'bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] shadow-xs'
                : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
            }`}
          >
            Label Barang (SKU)
          </button>
          <button
            type="button"
            aria-pressed={labelType === 'rack'}
            onClick={() => setLabelType('rack')}
            className={`min-h-[48px] sm:min-h-[40px] rounded-lg text-xs sm:text-sm font-semibold transition-all ${
              labelType === 'rack'
                ? 'bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] shadow-xs'
                : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
            }`}
          >
            Label Rak (Bin)
          </button>
        </div>

        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-[var(--color-text-primary)]">
            {labelType === 'sku' ? 'Pilih Item untuk Label' : 'Pilih Lokasi Rak / Bin'}
          </h2>
          <span className="font-mono text-xs tabular-nums text-[var(--color-text-muted)]">
            {currentCount} dipilih
          </span>
        </div>

        <div className="flex flex-wrap gap-2">
          <select
            aria-label="Filter zona rak label"
            value={zoneFilter}
            onChange={(e) => setZoneFilter(e.target.value)}
            className="min-h-[44px] sm:min-h-[38px] flex-1 rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-base sm:text-sm focus:border-[var(--color-primary)] focus:outline-none"
          >
            <option value="all">Semua Zona</option>
            {zones.map((z) => (
              <option key={z} value={z}>
                Zona {z}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={selectAllVisible}
            className="min-h-[44px] sm:min-h-[38px] rounded-xl border border-[var(--color-border-strong)] px-3 text-xs font-medium hover:bg-[var(--color-bg-subtle)] transition-colors"
          >
            Pilih Semua
          </button>
          <button
            type="button"
            onClick={clearSelection}
            className="min-h-[44px] sm:min-h-[38px] rounded-xl border border-[var(--color-border-strong)] px-3 text-xs font-medium hover:bg-[var(--color-bg-subtle)] transition-colors"
          >
            Kosongkan
          </button>
        </div>

        <div className="max-h-80 overflow-y-auto divide-y divide-[var(--color-border-default)] rounded-lg border border-[var(--color-border-default)]">
          {labelType === 'sku'
            ? visibleItems.map((it) => {
                const checked = selectedIds.includes(it.id);
                return (
                  <button
                    key={it.id}
                    type="button"
                    aria-pressed={checked}
                    onClick={() => toggleId(it.id)}
                    className="w-full p-3 flex items-center gap-3 text-left hover:bg-[var(--color-bg-subtle)]/60"
                  >
                    {checked ? (
                      <CheckSquare className="h-4 w-4 shrink-0 text-[var(--color-primary)]" strokeWidth={2} />
                    ) : (
                      <Square className="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" strokeWidth={1.75} />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-[var(--color-text-primary)] truncate">
                        {it.name}
                      </p>
                      <div className="flex items-center justify-between gap-2 font-mono text-xs text-[var(--color-text-muted)]">
                        <span className="min-w-0 truncate">
                          {it.sku} · {it.defaultLocationCode || '—'}
                        </span>
                        <span className="shrink-0 whitespace-nowrap tabular-nums text-[var(--color-text-secondary)]">
                          Stok {formatQty(it.currentStock)} {it.unit}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })
            : visibleLocs.map((loc) => {
                const checked = selectedLocCodes.includes(loc.code);
                return (
                  <button
                    key={loc.code}
                    type="button"
                    aria-pressed={checked}
                    onClick={() => toggleLocCode(loc.code)}
                    className="w-full p-3 flex items-center gap-3 text-left hover:bg-[var(--color-bg-subtle)]/60"
                  >
                    {checked ? (
                      <CheckSquare className="h-4 w-4 shrink-0 text-[var(--color-primary)]" strokeWidth={2} />
                    ) : (
                      <Square className="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" strokeWidth={1.75} />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="font-mono text-sm font-semibold text-[var(--color-text-primary)]">
                        {loc.code}
                      </p>
                      <p className="text-xs text-[var(--color-text-muted)] truncate">
                        Zona {loc.zone} · {loc.description || `Rak ${loc.rack || '—'} Bin ${loc.bin || '—'}`}
                      </p>
                    </div>
                  </button>
                );
              })}
        </div>

        {/* Paper Format & Copies */}
        <div className="space-y-3 pt-2 border-t border-[var(--color-border-default)]">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label htmlFor="lbl-format" className="block text-xs font-semibold text-[var(--color-text-secondary)]">
                Ukuran Kertas &amp; Isi per Lembar
              </label>
              <select
                id="lbl-format"
                value={format}
                onChange={(e) => {
                  const next = e.target.value;
                  if (isValidLabelFormat(next)) handleFormatChange(next);
                }}
                className="mt-1 w-full min-h-[44px] sm:min-h-[38px] rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-2.5 text-base sm:text-sm"
              >
                {LABEL_FORMAT_LIST.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.optionLabel}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="lbl-copies" className="block text-xs font-semibold text-[var(--color-text-secondary)]">
                Salinan / Item
              </label>
              <input
                id="lbl-copies"
                type="number"
                min="1"
                max="20"
                value={copies}
                onChange={(e) => setCopies(Math.max(1, Math.min(20, Number(e.target.value) || 1)))}
                className="mt-1 w-full min-h-[44px] sm:min-h-[38px] rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 font-mono text-base sm:text-sm tabular-nums"
              />
            </div>
          </div>

          {/* Label capacity & sheet calculation info box */}
          <div className="flex items-start gap-2 rounded-xl border border-[var(--color-primary)]/25 bg-[var(--color-primary-soft)]/70 px-3 py-2.5 text-xs text-[var(--color-text-primary)]">
            <Info className="h-4 w-4 shrink-0 text-[var(--color-primary)] mt-0.5" strokeWidth={1.75} />
            <div className="space-y-0.5">
              <p className="font-semibold">
                {formatMeta.description}{' '}
                <span className="font-normal text-[var(--color-text-secondary)]">
                  (uk. {formatMeta.approxSize})
                </span>
              </p>
              {totalLabels > 0 ? (
                <p className="text-[var(--color-text-secondary)]">
                  {formatMeta.isThermal ? (
                    <>
                      <span className="font-mono font-semibold text-[var(--color-text-primary)]">
                        {totalLabels} label
                      </span>{' '}
                      → butuh{' '}
                      <span className="font-mono font-semibold text-[var(--color-primary)]">
                        {sheetsNeeded} lembar stiker thermal
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="font-mono font-semibold text-[var(--color-text-primary)]">
                        {totalLabels} label
                      </span>{' '}
                      → butuh{' '}
                      <span className="font-mono font-semibold text-[var(--color-primary)]">
                        {sheetsNeeded} lembar {formatMeta.paperShort}
                      </span>
                      {leftoverSlots > 0 ? ` (sisa ${leftoverSlots} slot kosong)` : ' (pas penuh)'}
                    </>
                  )}
                </p>
              ) : (
                <p className="text-[var(--color-text-secondary)]">
                  Pilih item/rak untuk melihat jumlah lembar yang dibutuhkan.
                </p>
              )}
            </div>
          </div>

          {/* SKU Label Info Toggle (Stock vs Min/Max) */}
          {labelType === 'sku' && (
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-semibold text-[var(--color-text-secondary)]">
                Info Angka di Label Barang
              </span>
              <div
                role="group"
                aria-label="Pilih informasi angka pada label barang"
                className="grid grid-cols-2 gap-1 rounded-xl bg-[var(--color-bg-subtle)] p-1 border border-[var(--color-border-default)]"
              >
                <button
                  type="button"
                  aria-pressed={infoMode === 'stock'}
                  onClick={() => handleInfoModeChange('stock')}
                  className={`min-h-[40px] sm:min-h-[34px] rounded-lg px-2 text-xs font-semibold transition-all ${
                    infoMode === 'stock'
                      ? 'bg-[var(--color-bg-surface)] text-[var(--color-primary)] shadow-xs'
                      : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
                  }`}
                >
                  Stok Saat Ini
                </button>
                <button
                  type="button"
                  aria-pressed={infoMode === 'minmax'}
                  onClick={() => handleInfoModeChange('minmax')}
                  className={`min-h-[40px] sm:min-h-[34px] rounded-lg px-2 text-xs font-semibold transition-all ${
                    infoMode === 'minmax'
                      ? 'bg-[var(--color-bg-surface)] text-[var(--color-primary)] shadow-xs'
                      : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
                  }`}
                >
                  Batas Min / Max
                </button>
              </div>
              {infoMode === 'minmax' && (
                <p className="text-[11px] text-[var(--color-text-muted)]">
                  Menampilkan batas Min/Max barang (bukan stok fisik). Ubah ke &ldquo;Stok Saat Ini&rdquo; bila ingin melihat stok terbaru.
                </p>
              )}
            </div>
          )}
        </div>

        <div className="space-y-2">
          {hasDownloadPdf && (
            <button
              type="button"
              disabled={currentCount === 0}
              onClick={handleDownloadPdfClick}
              className="hidden lg:inline-flex w-full min-h-[42px] items-center justify-center gap-2 rounded-xl bg-[var(--color-primary)] px-4 text-sm font-semibold text-[var(--color-on-primary)] hover:opacity-95 active:scale-[0.98] transition-all disabled:opacity-40"
            >
              <Download className="h-4 w-4 shrink-0" strokeWidth={2} />
              <span className="truncate">{downloadLabelText}</span>
            </button>
          )}

          {currentCount > 0 && hasDownloadPdf && (
            <p className="text-[11px] text-[var(--color-text-muted)] text-center font-mono truncate px-1">
              Nama file:{' '}
              {buildPrintPdfTitle(
                labelType === 'sku'
                  ? { kind: 'labels', itemIds: selectedIds, format, copies, infoMode }
                  : { kind: 'rack-labels', locationCodes: selectedLocCodes, format, copies },
                { items, purchaseRequests: [] }
              )}
              .pdf
            </p>
          )}

          <button
            type="button"
            disabled={currentCount === 0}
            onClick={handlePrintLabelsClick}
            className={`w-full min-h-[44px] sm:min-h-[38px] items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold transition-colors disabled:opacity-40 ${
              hasDownloadPdf
                ? 'inline-flex border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]'
                : 'hidden lg:inline-flex bg-[var(--color-primary)] text-[var(--color-on-primary)] hover:opacity-95'
            }`}
          >
            <Printer className="h-4 w-4 shrink-0" strokeWidth={1.75} />
            {printLabelText}
          </button>

          {onOpenStockCard && (
            <button
              type="button"
              onClick={() => onOpenStockCard(stockCardTargetId)}
              className="w-full min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-2 rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-4 text-sm font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] transition-colors"
            >
              <FileText className="h-4 w-4 text-[var(--color-primary)] shrink-0" strokeWidth={1.75} />
              Cetak Kartu Stok (A4 / A5)
            </button>
          )}
        </div>
      </div>

      {/* Live Sticker Preview */}
      <div className="lg:col-span-7 card-surface rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-[var(--color-text-primary)]">
            Pratinjau Stiker Code-128B (SVG Vektor)
          </h2>
          <span className="text-xs text-[var(--color-text-muted)]">
            {formatMeta.paperName} · {formatMeta.perSheet} label/lembar
          </span>
        </div>

        {labelType === 'sku' ? (
          previewItems.length === 0 ? (
            <p className="text-sm text-[var(--color-text-secondary)] py-8 text-center">
              Centang minimal satu item di sebelah kiri untuk melihat pratinjau barcode.
            </p>
          ) : (
            <div className={`grid gap-3 ${formatMeta.previewGridCls}`}>
              {previewItems.map((it) => (
                <div
                  key={it.id}
                  className="rounded-lg border border-slate-900 bg-white text-black p-3 flex flex-col justify-between"
                >
                  <div>
                    <div className="flex items-center justify-between text-[9px] font-bold uppercase tracking-wide border-b border-black pb-1">
                      <span className="truncate">{companyName}</span>
                      <span className="font-mono shrink-0 ml-1">{it.defaultLocationCode || '—'}</span>
                    </div>
                    <p className="mt-1.5 text-xs font-bold leading-snug text-black line-clamp-2">
                      {it.name}
                    </p>
                    <p className="mt-0.5 font-mono text-[10px] text-neutral-700">
                      {CATEGORY_LABELS[it.category]} ·{' '}
                      {infoMode === 'stock'
                        ? `Stok ${formatQty(it.currentStock)} ${it.unit}`
                        : `Min ${formatQty(it.minStock)} / Max ${formatQty(it.maxStock)} ${it.unit}`}
                    </p>
                  </div>
                  <div className="mt-2.5">
                    <BarcodeSvg
                      value={it.sku}
                      height={formatMeta.previewBarcodeHeight}
                      className="w-full"
                    />
                  </div>
                </div>
              ))}
            </div>
          )
        ) : previewLocs.length === 0 ? (
          <p className="text-sm text-[var(--color-text-secondary)] py-8 text-center">
            Centang minimal satu lokasi rak untuk melihat pratinjau stiker.
          </p>
        ) : (
          <div className={`grid gap-3 ${formatMeta.previewGridCls}`}>
            {previewLocs.map((loc) => {
              const isLong = loc.code.length > 5;
              const codeSizeCls = formatMeta.compact
                ? isLong
                  ? 'text-xl'
                  : 'text-3xl'
                : isLong
                  ? 'text-2xl sm:text-3xl'
                  : 'text-[42px] sm:text-[46px]';
              return (
                <div
                  key={loc.code}
                  className="rounded-lg border-2 border-slate-900 bg-white text-black p-3 flex flex-col justify-between text-center"
                >
                  <div>
                    <div className="flex items-center justify-between text-[9px] font-bold uppercase tracking-wide border-b border-black pb-1 text-left">
                      <span className="truncate">{companyName}</span>
                      <span className="font-mono shrink-0 ml-1">
                        {formatRackZoneBadge(loc.zone)}
                      </span>
                    </div>
                    <p
                      className={`mt-2.5 font-mono font-black tracking-tight leading-none text-black ${codeSizeCls}`}
                    >
                      {loc.code}
                    </p>
                    <p className="mt-1.5 text-[11px] font-semibold text-neutral-900 line-clamp-1">
                      {formatRackLabelSubtitle(loc)}
                    </p>
                  </div>
                  <div className="mt-2.5">
                    <BarcodeSvg
                      value={loc.code}
                      height={formatMeta.previewBarcodeHeight + 6}
                      showText={false}
                      className="w-full"
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {currentCount > 6 && (
          <p className="text-xs text-[var(--color-text-muted)]">
            Menampilkan 6 label pertama; seluruh {totalLabels} label akan ikut tercetak saat menekan tombol Cetak.
          </p>
        )}
      </div>

      {/* Mobile fixed action bar above bottom navigation */}
      <div
        data-testid="labels-mobile-action-bar"
        className="lg:hidden print:hidden fixed left-0 right-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-20 border-t border-[var(--color-border-default)] bg-[var(--color-bg-surface)]/95 backdrop-blur-md px-4 pt-2 pb-3 shadow-[0_-4px_12px_rgba(15,23,42,0.06)]"
      >
        {hasDownloadPdf ? (
          <button
            type="button"
            disabled={currentCount === 0}
            onClick={handleDownloadPdfClick}
            className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--color-primary)] px-4 text-sm font-semibold text-[var(--color-on-primary)] hover:opacity-95 active:scale-[0.98] transition-all disabled:opacity-40"
          >
            <Download className="h-4 w-4 shrink-0" strokeWidth={2} />
            <span className="truncate">{downloadLabelText}</span>
          </button>
        ) : (
          <button
            type="button"
            disabled={currentCount === 0}
            onClick={handlePrintLabelsClick}
            className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--color-primary)] px-4 text-sm font-semibold text-[var(--color-on-primary)] hover:opacity-95 active:scale-[0.98] transition-all disabled:opacity-40"
          >
            <Printer className="h-4 w-4 shrink-0" strokeWidth={2} />
            <span className="truncate">{printLabelText}</span>
          </button>
        )}
      </div>
    </div>
  );
};
