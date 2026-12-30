import React, { useMemo, useState } from 'react';
import {
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Download,
  Info,
  Printer,
  Search,
  Square,
  X,
} from 'lucide-react';
import { formatDateID, getTodayWIB } from '../../domain/dates';
import { formatRackLabelSubtitle, formatRackZoneBadge } from '../../domain/labelFormats';
import { formatQty } from '../../domain/qty';
import { buildRackManifests, type RackManifest } from '../../domain/rackList';
import type {
  InventoryItem,
  StockBatch,
  WarehouseLocation,
} from '../../types/inventory';
import { BarcodeSvg } from '../ui/BarcodeSvg';
import { buildPrintPdfTitle } from '../../utils/printTitle';

export interface RackListPrintOptions {
  locationCodes: string[];
  paperSize: 'A4' | 'A5';
  onlyLowQty: boolean;
  includeZeroDefault: boolean;
}

interface RackListPanelProps {
  items: InventoryItem[];
  batches: StockBatch[];
  locations: WarehouseLocation[];
  companyName: string;
  paperSize: 'A4' | 'A5';
  onPaperSizeChange: (size: 'A4' | 'A5') => void;
  templateSelector: React.ReactNode;
  onPrintRackLists: (options: RackListPrintOptions) => void;
  onDownloadRackListsPdf: (manifests: RackManifest[], paperSize: 'A4' | 'A5') => void;
}

export const RackListPanel: React.FC<RackListPanelProps> = ({
  items,
  batches,
  locations,
  companyName,
  paperSize,
  onPaperSizeChange,
  templateSelector,
  onPrintRackLists,
  onDownloadRackListsPdf,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [zoneFilter, setZoneFilter] = useState('all');
  const [onlyLowQty, setOnlyLowQty] = useState(false);
  const [includeZeroDefault, setIncludeZeroDefault] = useState(false);
  const [selectedCodes, setSelectedCodes] = useState<string[]>([]);
  const [userCleared, setUserCleared] = useState(false);
  const [previewCode, setPreviewCode] = useState<string>('');

  const allManifests = useMemo(
    () =>
      buildRackManifests(items, batches, locations, {
        onlyLowQty,
        includeZeroDefault,
      }),
    [items, batches, locations, onlyLowQty, includeZeroDefault]
  );

  const zones = useMemo(
    () => Array.from(new Set(allManifests.map((m) => m.zone).filter(Boolean))).sort(),
    [allManifests]
  );

  const visibleManifests = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allManifests.filter((m) => {
      if (zoneFilter !== 'all' && m.zone !== zoneFilter) return false;
      if (!q) return true;
      if (
        m.locationCode.toLowerCase().includes(q) ||
        m.zone.toLowerCase().includes(q) ||
        m.description.toLowerCase().includes(q)
      ) {
        return true;
      }
      return m.items.some(
        (it) => it.sku.toLowerCase().includes(q) || it.name.toLowerCase().includes(q)
      );
    });
  }, [allManifests, zoneFilter, searchQuery]);

  const manifestByCode = useMemo(
    () => new Map(allManifests.map((m) => [m.locationCode, m])),
    [allManifests]
  );

  const validSelectedCodes = useMemo(() => {
    const kept = selectedCodes.filter((code) => manifestByCode.has(code));
    if (kept.length > 0) return kept;
    if (userCleared) return [];
    // Default to first visible rack so user can immediately preview & print 1 click
    return visibleManifests.length > 0 ? [visibleManifests[0].locationCode] : [];
  }, [selectedCodes, manifestByCode, visibleManifests, userCleared]);

  const selectedManifests = useMemo(
    () =>
      validSelectedCodes
        .map((code) => manifestByCode.get(code))
        .filter((m): m is RackManifest => Boolean(m)),
    [validSelectedCodes, manifestByCode]
  );

  const activePreviewManifest = useMemo(() => {
    if (previewCode && manifestByCode.has(previewCode)) return manifestByCode.get(previewCode)!;
    return selectedManifests[0] ?? visibleManifests[0] ?? null;
  }, [previewCode, manifestByCode, selectedManifests, visibleManifests]);

  const previewIndex = activePreviewManifest
    ? validSelectedCodes.indexOf(activePreviewManifest.locationCode)
    : -1;

  const totalSelectedSkus = useMemo(
    () => selectedManifests.reduce((sum, m) => sum + m.items.length, 0),
    [selectedManifests]
  );

  const estimatedSheets = useMemo(() => {
    const rowsPerPage = paperSize === 'A5' ? 19 : 23;
    return selectedManifests.reduce(
      (sum, m) => sum + Math.max(1, Math.ceil((m.items.length + 2) / rowsPerPage)),
      0
    );
  }, [selectedManifests, paperSize]);

  const toggleCode = (code: string) => {
    setUserCleared(false);
    setSelectedCodes((prev) => {
      const base = prev.length > 0 ? prev.filter((c) => manifestByCode.has(c)) : validSelectedCodes;
      const exists = base.includes(code);
      const next = exists ? base.filter((c) => c !== code) : [...base, code];
      if (!exists) setPreviewCode(code);
      if (next.length === 0) setUserCleared(true);
      return next;
    });
  };

  const selectAllVisible = () => {
    const codes = visibleManifests.map((m) => m.locationCode);
    setUserCleared(codes.length === 0);
    setSelectedCodes(codes);
    if (codes.length > 0 && !codes.includes(previewCode)) {
      setPreviewCode(codes[0]);
    }
  };

  const clearSelection = () => {
    setUserCleared(true);
    setSelectedCodes([]);
    setPreviewCode('');
  };

  const handleStepPreview = (delta: number) => {
    if (validSelectedCodes.length === 0) return;
    const baseIdx = previewIndex >= 0 ? previewIndex : 0;
    const nextIdx = (baseIdx + delta + validSelectedCodes.length) % validSelectedCodes.length;
    setPreviewCode(validSelectedCodes[nextIdx]);
  };

  const pdfFilename =
    validSelectedCodes.length > 0
      ? `${buildPrintPdfTitle(
          { kind: 'rack-lists', locationCodes: validSelectedCodes, paperSize },
          null
        )}.pdf`
      : '';

  const inputCls =
    'mt-1 w-full min-h-[44px] sm:min-h-[38px] rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-base sm:text-sm text-[var(--color-text-primary)]';

  const printedDateLabel = formatDateID(getTodayWIB());

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* Left Control Panel */}
      <div className="lg:col-span-5 card-surface rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-semibold text-[var(--color-text-secondary)]">
            Format Dokumen Cetak
          </span>
          {templateSelector}
        </div>

        <div className="space-y-3">
          <div>
            <label
              htmlFor="rl-search"
              className="block text-xs font-semibold text-[var(--color-text-secondary)]"
            >
              Cari Rak / Barang di Rak
            </label>
            <div className="relative mt-1">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[var(--color-text-muted)]"
                strokeWidth={1.75}
              />
              <input
                id="rl-search"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari 6N, 1A, bearing, SKU..."
                className="w-full min-h-[44px] sm:min-h-[38px] rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] pl-9 pr-9 text-base sm:text-sm text-[var(--color-text-primary)]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Hapus pencarian rak"
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)]"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label
                htmlFor="rl-zone"
                className="block text-xs font-semibold text-[var(--color-text-secondary)]"
              >
                Filter Zona
              </label>
              <select
                id="rl-zone"
                value={zoneFilter}
                onChange={(e) => setZoneFilter(e.target.value)}
                className={inputCls}
              >
                <option value="all">Semua Zona</option>
                {zones.map((z) => (
                  <option key={z} value={z}>
                    {formatRackZoneBadge(z)}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col justify-end gap-1.5 text-xs">
              <label className="inline-flex items-center gap-2 cursor-pointer text-[var(--color-text-primary)] min-h-[34px]">
                <input
                  type="checkbox"
                  checked={onlyLowQty}
                  onChange={(e) => setOnlyLowQty(e.target.checked)}
                  className="h-4 w-4 rounded accent-[var(--color-primary)]"
                />
                <span>Hanya stok &le; 1</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer text-[var(--color-text-secondary)] min-h-[34px]">
                <input
                  type="checkbox"
                  checked={includeZeroDefault}
                  onChange={(e) => setIncludeZeroDefault(e.target.checked)}
                  className="h-4 w-4 rounded accent-[var(--color-primary)]"
                />
                <span>Sertakan stok 0 (default)</span>
              </label>
            </div>
          </div>

          {/* Rack Checkbox List */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[var(--color-text-secondary)]">
                Pilih Rak ({validSelectedCodes.length} dari {visibleManifests.length})
              </span>
              <div className="flex items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={selectAllVisible}
                  disabled={visibleManifests.length === 0}
                  className="font-semibold text-[var(--color-primary)] hover:underline disabled:opacity-40"
                >
                  Pilih Semua
                </button>
                <span className="text-[var(--color-border-strong)]">|</span>
                <button
                  type="button"
                  onClick={clearSelection}
                  className="font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
                >
                  Reset
                </button>
              </div>
            </div>

            <div className="max-h-60 overflow-y-auto rounded-xl border border-[var(--color-border-default)] divide-y divide-[var(--color-border-default)] bg-[var(--color-bg-surface)]">
              {visibleManifests.length === 0 ? (
                <p className="p-4 text-xs text-[var(--color-text-muted)] text-center">
                  Tidak ada rak yang cocok dengan filter saat ini.
                </p>
              ) : (
                visibleManifests.map((m) => {
                  const checked = validSelectedCodes.includes(m.locationCode);
                  const isPreview = activePreviewManifest?.locationCode === m.locationCode;
                  return (
                    <div
                      key={m.locationCode}
                      className={`flex items-center gap-2 px-3 py-2.5 text-xs transition-colors ${
                        isPreview
                          ? 'bg-[var(--color-primary-soft)]/70'
                          : 'hover:bg-[var(--color-bg-subtle)]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => toggleCode(m.locationCode)}
                        aria-label={`${checked ? 'Hapus' : 'Pilih'} rak ${m.locationCode}`}
                        className="shrink-0 p-1 text-[var(--color-primary)]"
                      >
                        {checked ? (
                          <CheckSquare className="h-4 w-4" strokeWidth={2} />
                        ) : (
                          <Square className="h-4 w-4 text-[var(--color-text-muted)]" strokeWidth={1.75} />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreviewCode(m.locationCode)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-bold text-sm text-[var(--color-text-primary)]">
                            {m.locationCode}
                          </span>
                          <span className="font-mono font-semibold text-[var(--color-primary)] shrink-0">
                            {m.items.length} SKU
                          </span>
                        </div>
                        <p className="text-[11px] text-[var(--color-text-muted)] truncate">
                          {formatRackZoneBadge(m.zone)} · {formatRackLabelSubtitle(m)}
                        </p>
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Paper Size Toggle */}
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-semibold text-[var(--color-text-secondary)]">
              Ukuran Kertas
            </span>
            <div
              role="group"
              aria-label="Pilih ukuran kertas daftar isi rak"
              className="grid grid-cols-2 gap-1.5 rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-subtle)] p-1"
            >
              {(['A4', 'A5'] as const).map((size) => {
                const active = paperSize === size;
                return (
                  <button
                    key={size}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onPaperSizeChange(size)}
                    className={`min-h-[44px] sm:min-h-[34px] rounded-lg px-2.5 text-xs font-semibold transition-all whitespace-nowrap ${
                      active
                        ? 'bg-[var(--color-bg-surface)] text-[var(--color-primary)] shadow-sm ring-1 ring-[var(--color-primary)]/30'
                        : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
                    }`}
                  >
                    {size === 'A4' ? 'A4 (±23 baris/lbr)' : 'A5 (±19 baris/lbr)'}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Info Box */}
          <div className="flex items-start gap-2 rounded-xl border border-[var(--color-primary)]/25 bg-[var(--color-primary-soft)]/70 px-3 py-2.5 text-xs text-[var(--color-text-primary)]">
            <Info className="h-4 w-4 shrink-0 text-[var(--color-primary)] mt-0.5" strokeWidth={1.75} />
            <div className="space-y-0.5">
              {selectedManifests.length > 0 ? (
                <>
                  <p className="font-semibold">
                    <span className="font-mono">{selectedManifests.length}</span> rak ·{' '}
                    <span className="font-mono">{totalSelectedSkus}</span> SKU &rarr;{' '}
                    <span className="font-mono text-[var(--color-primary)]">
                      &plusmn;{estimatedSheets} lembar {paperSize}
                    </span>
                  </p>
                  <p className="text-[var(--color-text-secondary)]">
                    Model B (Log Ambil Cepat): setiap barang punya kolom kosong{' '}
                    <strong>Tgl Ambil, Qty, Penerima/Mesin, Paraf</strong> (+2 baris cadangan), tanpa
                    tanda tangan SPV.
                  </p>
                </>
              ) : (
                <p className="text-[var(--color-text-secondary)]">
                  Pilih rak yang memiliki stok untuk membuat Daftar Isi Rak (Model B).
                </p>
              )}
            </div>
          </div>
        </div>

        {/* Actions: Direct PDF Download (Auto Filename) + Print */}
        <div className="space-y-2">
          <button
            type="button"
            disabled={selectedManifests.length === 0}
            onClick={() => onDownloadRackListsPdf(selectedManifests, paperSize)}
            className="w-full min-h-[48px] sm:min-h-[42px] inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--color-primary)] px-4 text-sm font-semibold text-[var(--color-on-primary)] hover:opacity-95 active:scale-[0.98] transition-all disabled:opacity-45"
          >
            <Download className="h-4 w-4 shrink-0" strokeWidth={2} />
            <span className="truncate">
              Unduh PDF ({selectedManifests.length} Daftar Rak &middot; {paperSize})
            </span>
          </button>

          {pdfFilename && (
            <p className="text-[11px] text-[var(--color-text-muted)] text-center font-mono truncate px-1">
              Nama file: {pdfFilename}
            </p>
          )}

          <button
            type="button"
            disabled={selectedManifests.length === 0}
            onClick={() =>
              onPrintRackLists({
                locationCodes: validSelectedCodes,
                paperSize,
                onlyLowQty,
                includeZeroDefault,
              })
            }
            className="w-full min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-2 rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-4 text-sm font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] transition-colors disabled:opacity-45"
          >
            <Printer className="h-4 w-4 shrink-0" strokeWidth={1.75} />
            Cetak Langsung {selectedManifests.length} Daftar Rak
          </button>
        </div>
      </div>

      {/* Right Live Preview Panel */}
      <div className="lg:col-span-7 card-surface rounded-2xl p-4 sm:p-6 space-y-4">
        {validSelectedCodes.length > 1 && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-subtle)] px-3 py-2 text-xs">
            <span className="text-[var(--color-text-secondary)]">
              Pratinjau rak{' '}
              <span className="font-mono font-semibold text-[var(--color-text-primary)]">
                {(previewIndex >= 0 ? previewIndex : 0) + 1} / {validSelectedCodes.length}
              </span>
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => handleStepPreview(-1)}
                className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-2.5 text-xs font-semibold hover:bg-[var(--color-bg-canvas)]"
              >
                <ChevronLeft className="h-3.5 w-3.5" strokeWidth={2} />
                Prev
              </button>
              <button
                type="button"
                onClick={() => handleStepPreview(1)}
                className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-2.5 text-xs font-semibold hover:bg-[var(--color-bg-canvas)]"
              >
                Next
                <ChevronRight className="h-3.5 w-3.5" strokeWidth={2} />
              </button>
            </div>
          </div>
        )}

        {!activePreviewManifest ? (
          <p className="py-10 text-center text-sm text-[var(--color-text-muted)]">
            Belum ada rak yang berisi stok sesuai filter saat ini.
          </p>
        ) : (
          <div className="rounded-xl border border-slate-300 bg-white text-black p-4 sm:p-5 space-y-3 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b-2 border-black pb-2.5">
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-wider text-neutral-700">
                  {companyName}
                </p>
                <h2 className="text-base sm:text-lg font-bold leading-tight mt-0.5">
                  DAFTAR ISI RAK: <span className="font-mono">{activePreviewManifest.locationCode}</span>
                </h2>
                <p className="text-[11px] text-neutral-800 mt-0.5">
                  {formatRackZoneBadge(activePreviewManifest.zone)} &middot;{' '}
                  {formatRackLabelSubtitle(activePreviewManifest)} &middot;{' '}
                  <strong>{activePreviewManifest.items.length} SKU</strong> &middot; {printedDateLabel}
                </p>
                <p className="text-[10px] text-neutral-600">
                  Log Ambil Cepat (Model B) — Khusus Sparepart &amp; Slow-Moving
                </p>
              </div>
              <div className="w-32 shrink-0">
                <BarcodeSvg value={activePreviewManifest.locationCode} height={30} />
              </div>
            </div>

            {/* Desktop Table Preview */}
            <div className="hidden sm:block overflow-x-auto">
              <table className="w-full border border-black border-collapse text-[11px]">
                <thead>
                  <tr className="bg-neutral-100">
                    <th className="border border-black px-1.5 py-1.5 text-center w-8">No</th>
                    <th className="border border-black px-1.5 py-1.5 text-left w-28">SKU</th>
                    <th className="border border-black px-1.5 py-1.5 text-left">Nama Barang</th>
                    <th className="border border-black px-1.5 py-1.5 text-right w-16">Stok</th>
                    <th className="border border-black px-1.5 py-1.5 text-center w-20">Tgl Ambil</th>
                    <th className="border border-black px-1.5 py-1.5 text-center w-10">Qty</th>
                    <th className="border border-black px-1.5 py-1.5 text-center w-24">Penerima / Mesin</th>
                    <th className="border border-black px-1.5 py-1.5 text-center w-12">Paraf</th>
                  </tr>
                </thead>
                <tbody>
                  {activePreviewManifest.items.slice(0, 12).map((it, idx) => (
                    <tr key={it.itemId} className="h-9">
                      <td className="border border-black px-1.5 py-1 text-center font-mono text-neutral-600">
                        {idx + 1}
                      </td>
                      <td className="border border-black px-1.5 py-1 font-mono font-bold break-all">
                        {it.sku}
                      </td>
                      <td className="border border-black px-1.5 py-1">
                        <span className="font-semibold">{it.name}</span>
                        {it.specification && (
                          <span className="text-neutral-700"> — {it.specification}</span>
                        )}
                      </td>
                      <td className="border border-black px-1.5 py-1 text-right font-mono font-bold tabular-nums whitespace-nowrap">
                        {formatQty(it.qtyInRack)} {it.unit}
                      </td>
                      <td className="border border-black px-1.5 py-1">&nbsp;</td>
                      <td className="border border-black px-1.5 py-1">&nbsp;</td>
                      <td className="border border-black px-1.5 py-1">&nbsp;</td>
                      <td className="border border-black px-1.5 py-1">&nbsp;</td>
                    </tr>
                  ))}
                  {[0, 1].map((b) => (
                    <tr key={`blank-${b}`} className="h-9">
                      <td className="border border-black px-1.5 py-1 text-center font-mono text-neutral-400">
                        {activePreviewManifest.items.length + b + 1}
                      </td>
                      <td className="border border-black px-1.5 py-1">&nbsp;</td>
                      <td className="border border-black px-1.5 py-1">&nbsp;</td>
                      <td className="border border-black px-1.5 py-1">&nbsp;</td>
                      <td className="border border-black px-1.5 py-1">&nbsp;</td>
                      <td className="border border-black px-1.5 py-1">&nbsp;</td>
                      <td className="border border-black px-1.5 py-1">&nbsp;</td>
                      <td className="border border-black px-1.5 py-1">&nbsp;</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile Card Preview */}
            <div className="sm:hidden divide-y divide-neutral-300 border border-black rounded-lg overflow-hidden">
              {activePreviewManifest.items.slice(0, 8).map((it, idx) => (
                <div key={it.itemId} className="p-2.5 text-xs space-y-0.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-bold">
                      {idx + 1}. {it.sku}
                    </span>
                    <span className="font-mono font-bold">
                      {formatQty(it.qtyInRack)} {it.unit}
                    </span>
                  </div>
                  <p className="text-neutral-800">{it.name}</p>
                  <p className="text-[10px] text-neutral-500">
                    Saat dicetak/PDF: tersedia kolom tulis tangan Tgl Ambil, Qty, Penerima/Mesin, Paraf.
                  </p>
                </div>
              ))}
            </div>

            {activePreviewManifest.items.length > 12 && (
              <p className="text-[11px] text-neutral-600">
                Pratinjau menampilkan 12 barang pertama; seluruh {activePreviewManifest.items.length}{' '}
                SKU (+2 baris cadangan) akan otomatis masuk &amp; terbagi halaman di file PDF/cetak.
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
