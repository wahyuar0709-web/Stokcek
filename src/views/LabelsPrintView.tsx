import React, { useMemo, useState } from 'react';
import { CheckSquare, Printer, Square } from 'lucide-react';
import { formatQty } from '../domain/qty';
import type { InventoryItem, WarehouseLocation } from '../types/inventory';
import { CATEGORY_LABELS } from '../types/inventory';
import { BarcodeSvg } from '../components/ui/BarcodeSvg';

interface LabelsPrintViewProps {
  items: InventoryItem[];
  locations: WarehouseLocation[];
  companyName: string;
  initialItemId?: string;
  onPrintLabels: (
    itemIds: string[],
    format: 'a4-24' | 'a4-12' | 'rack-100x50',
    copies: number
  ) => void;
}

export const LabelsPrintView: React.FC<LabelsPrintViewProps> = ({
  items,
  locations,
  companyName,
  initialItemId,
  onPrintLabels,
}) => {
  const activeItems = useMemo(() => items.filter((i) => i.isActive), [items]);
  const [selectedIds, setSelectedIds] = useState<string[]>(
    initialItemId ? [initialItemId] : activeItems.slice(0, 6).map((i) => i.id)
  );
  const [format, setFormat] = useState<'a4-24' | 'a4-12' | 'rack-100x50'>('a4-24');
  const [copies, setCopies] = useState(1);
  const [zoneFilter, setZoneFilter] = useState('all');

  const zones = useMemo(
    () => Array.from(new Set(locations.map((l) => l.zone))).sort(),
    [locations]
  );

  const visibleItems = useMemo(() => {
    if (zoneFilter === 'all') return activeItems;
    return activeItems.filter((i) => i.defaultLocationCode.startsWith(`${zoneFilter}-`));
  }, [activeItems, zoneFilter]);

  const toggleId = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const selectAllVisible = () => {
    const ids = visibleItems.map((i) => i.id);
    setSelectedIds(ids);
  };

  const clearSelection = () => setSelectedIds([]);

  const previewItems = useMemo(
    () =>
      selectedIds
        .map((id) => activeItems.find((i) => i.id === id))
        .filter((x): x is InventoryItem => Boolean(x))
        .slice(0, 6),
    [selectedIds, activeItems]
  );

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* Selector Column */}
      <div className="lg:col-span-5 rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-surface)] p-4 sm:p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-[var(--color-text-primary)]">
            Pilih Item untuk Label
          </h2>
          <span className="font-mono text-xs tabular-nums text-[var(--color-text-muted)]">
            {selectedIds.length} dipilih
          </span>
        </div>

        <div className="flex flex-wrap gap-2">
          <select
            aria-label="Filter zona rak label"
            value={zoneFilter}
            onChange={(e) => setZoneFilter(e.target.value)}
            className="min-h-[40px] flex-1 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-sm"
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
            className="min-h-[40px] rounded-lg border border-[var(--color-border-strong)] px-3 text-xs font-medium hover:bg-[var(--color-bg-subtle)]"
          >
            Pilih Semua
          </button>
          <button
            type="button"
            onClick={clearSelection}
            className="min-h-[40px] rounded-lg border border-[var(--color-border-strong)] px-3 text-xs font-medium hover:bg-[var(--color-bg-subtle)]"
          >
            Kosongkan
          </button>
        </div>

        <div className="max-h-80 overflow-y-auto divide-y divide-[var(--color-border-default)] rounded-lg border border-[var(--color-border-default)]">
          {visibleItems.map((it) => {
            const checked = selectedIds.includes(it.id);
            return (
              <button
                key={it.id}
                type="button"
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
                  <p className="font-mono text-xs text-[var(--color-text-muted)]">
                    {it.sku} · {it.defaultLocationCode}
                  </p>
                </div>
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-2 gap-3 pt-2 border-t border-[var(--color-border-default)]">
          <div>
            <label htmlFor="lbl-format" className="block text-xs font-semibold text-[var(--color-text-secondary)]">
              Format Cetak
            </label>
            <select
              id="lbl-format"
              value={format}
              onChange={(e) =>
                setFormat(e.target.value as 'a4-24' | 'a4-12' | 'rack-100x50')
              }
              className="mt-1 w-full min-h-[44px] sm:min-h-[38px] rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-2.5 text-sm"
            >
              <option value="a4-24">A4 — 3 Kolom Padat</option>
              <option value="a4-12">A4 — 2 Kolom Sedang</option>
              <option value="rack-100x50">Label Rak 100×50mm</option>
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

        <button
          type="button"
          disabled={selectedIds.length === 0}
          onClick={() => onPrintLabels(selectedIds, format, copies)}
          className="w-full min-h-[48px] sm:min-h-[42px] inline-flex items-center justify-center gap-2 rounded-lg bg-[var(--color-primary)] px-4 text-sm font-semibold text-[var(--color-on-primary)] hover:opacity-95 disabled:opacity-40"
        >
          <Printer className="h-4 w-4" strokeWidth={2} />
          Cetak {selectedIds.length * copies} Label Barcode
        </button>
      </div>

      {/* Live Sticker Preview */}
      <div className="lg:col-span-7 rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-surface)] p-4 sm:p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-[var(--color-text-primary)]">
            Pratinjau Stiker Code-128B (SVG Vektor)
          </h2>
          <span className="text-xs text-[var(--color-text-muted)]">
            Quiet zone scanner-safe
          </span>
        </div>

        {previewItems.length === 0 ? (
          <p className="text-sm text-[var(--color-text-secondary)] py-8 text-center">
            Centang minimal satu item di sebelah kiri untuk melihat pratinjau barcode.
          </p>
        ) : (
          <div
            className={`grid gap-3 ${
              format === 'a4-24'
                ? 'grid-cols-1 sm:grid-cols-3'
                : format === 'a4-12'
                  ? 'grid-cols-1 sm:grid-cols-2'
                  : 'grid-cols-1 max-w-sm'
            }`}
          >
            {previewItems.map((it) => (
              <div
                key={it.id}
                className="rounded-lg border border-slate-900 bg-white text-black p-3 flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center justify-between text-[9px] font-bold uppercase tracking-wide border-b border-black pb-1">
                    <span className="truncate">{companyName}</span>
                    <span className="font-mono shrink-0 ml-1">{it.defaultLocationCode}</span>
                  </div>
                  <p className="mt-1.5 text-xs font-bold leading-snug text-black line-clamp-2">
                    {it.name}
                  </p>
                  <p className="mt-0.5 font-mono text-[10px] text-neutral-700">
                    {CATEGORY_LABELS[it.category]} · {formatQty(it.minStock)}/{formatQty(it.maxStock)} {it.unit}
                  </p>
                </div>
                <div className="mt-2.5">
                  <BarcodeSvg value={it.sku} height={format === 'a4-24' ? 32 : 42} />
                </div>
              </div>
            ))}
          </div>
        )}
        {selectedIds.length > 6 && (
          <p className="text-xs text-[var(--color-text-muted)]">
            Menampilkan 6 label pertama; seluruh {selectedIds.length * copies} label akan ikut tercetak saat menekan tombol Cetak.
          </p>
        )}
      </div>
    </div>
  );
};
