import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Camera, ChevronDown, Search } from 'lucide-react';
import { formatQty } from '../../domain/qty';
import type { InventoryItem, StockBatch } from '../../types/inventory';
import { EmptyState } from './EmptyState';
import { Modal } from './Modal';
import { RackCode } from './RackCode';
import { StockStatusLabel } from './StatusIndicators';

interface ItemPickerProps {
  items: InventoryItem[];
  batches: StockBatch[];
  selectedItemId: string;
  onSelect: (itemId: string) => void;
  onOpenScanner?: () => void;
  disabled?: boolean;
  label?: string;
  placeholder?: string;
  id?: string;
  openSignal?: number;
}

export const ItemPicker: React.FC<ItemPickerProps> = ({
  items,
  batches,
  selectedItemId,
  onSelect,
  onOpenScanner,
  disabled = false,
  label = 'Barang *',
  placeholder = 'Cari atau scan barang...',
  id = 'tx-item-picker',
  openSignal,
}) => {
  const [sheetOpen, setSheetOpen] = useState(false);
  const [query, setQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (openSignal && openSignal > 0) {
      setQuery('');
      setSheetOpen(true);
    }
  }, [openSignal]);

  useEffect(() => {
    if (!sheetOpen) return;
    const t = window.setTimeout(() => {
      searchInputRef.current?.focus();
    }, 60);
    return () => window.clearTimeout(t);
  }, [sheetOpen]);

  const selectedItem = useMemo(
    () => items.find((i) => i.id === selectedItemId) ?? null,
    [items, selectedItemId]
  );

  const primaryRackMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const b of batches) {
      if (b.status === 'active' && b.quantity > 0 && !map.has(b.itemId)) {
        map.set(b.itemId, b.locationCode);
      }
    }
    return map;
  }, [batches]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items.slice(0, 60);
    return items
      .filter((it) => {
        const hay = [
          it.sku,
          it.name,
          it.defaultLocationCode,
          primaryRackMap.get(it.id) ?? '',
          it.machineRef ?? '',
          it.supplierName ?? '',
        ]
          .join(' ')
          .toLowerCase();
        return hay.includes(q);
      })
      .slice(0, 60);
  }, [items, query, primaryRackMap]);

  return (
    <div>
      {label && (
        <label
          htmlFor={id}
          className="block text-xs font-semibold text-[var(--color-text-secondary)]"
        >
          {label}
        </label>
      )}
      <div className="mt-1 flex gap-2 min-w-0">
        <button
          id={id}
          type="button"
          disabled={disabled}
          onClick={() => {
            setQuery('');
            setSheetOpen(true);
          }}
          className={`flex-1 min-w-0 overflow-hidden min-h-[48px] flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left transition-colors disabled:opacity-50 ${
            selectedItem
              ? 'border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] text-[var(--color-text-primary)]'
              : 'border-[var(--color-primary)]/60 bg-[var(--color-primary-soft)]/35 text-[var(--color-text-secondary)]'
          } hover:bg-[var(--color-bg-subtle)]`}
        >
          {selectedItem ? (
            <div className="min-w-0 flex items-center gap-2.5">
              <RackCode
                code={primaryRackMap.get(selectedItem.id) ?? selectedItem.defaultLocationCode}
                size="sm"
              />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[var(--color-text-primary)] truncate leading-snug">
                  {selectedItem.name}
                </p>
                <p className="font-mono text-xs text-[var(--color-text-secondary)] truncate">
                  {selectedItem.sku} · {formatQty(selectedItem.currentStock, selectedItem.unit)}
                </p>
              </div>
            </div>
          ) : (
            <span className="flex items-center gap-2 text-sm font-medium truncate">
              <Search className="h-4 w-4 shrink-0 text-[var(--color-primary)]" strokeWidth={1.75} />
              {placeholder}
            </span>
          )}
          <ChevronDown className="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" strokeWidth={1.75} />
        </button>

        {onOpenScanner && (
          <button
            type="button"
            disabled={disabled}
            onClick={onOpenScanner}
            aria-label="Scan barcode barang"
            title="Scan Barcode"
            className="flex h-[48px] w-[48px] shrink-0 items-center justify-center rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] text-[var(--color-primary)] hover:bg-[var(--color-bg-subtle)] disabled:opacity-50"
          >
            <Camera className="h-5 w-5" strokeWidth={1.75} />
          </button>
        )}
      </div>

      <Modal
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title="Pilih Barang"
        subtitle="Cari berdasarkan nama, SKU, atau kode rak"
        size="md"
      >
        <div className="space-y-3">
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[var(--color-text-muted)]"
                strokeWidth={1.75}
              />
              <input
                ref={searchInputRef}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Ketik SKU, nama, atau rak..."
                aria-label="Cari barang"
                className="w-full min-h-[48px] rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] pl-9 pr-3 text-base text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)]"
              />
            </div>
            {onOpenScanner && (
              <button
                type="button"
                onClick={() => {
                  setSheetOpen(false);
                  onOpenScanner();
                }}
                aria-label="Scan barcode untuk memilih barang"
                className="flex h-[48px] w-[48px] shrink-0 items-center justify-center rounded-lg bg-[var(--color-primary)] text-[var(--color-on-primary)]"
              >
                <Camera className="h-5 w-5" strokeWidth={1.75} />
              </button>
            )}
          </div>

          {filtered.length === 0 ? (
            <EmptyState
              icon={Search}
              title="Barang tidak ditemukan"
              description={`Tidak ada barang yang cocok dengan "${query}".`}
            />
          ) : (
            <div className="divide-y divide-[var(--color-border-default)] rounded-xl border border-[var(--color-border-default)] overflow-hidden">
              {filtered.map((it) => {
                const isSelected = it.id === selectedItemId;
                const rack = primaryRackMap.get(it.id) ?? it.defaultLocationCode;
                return (
                  <button
                    key={it.id}
                    type="button"
                    onClick={() => {
                      onSelect(it.id);
                      setSheetOpen(false);
                    }}
                    className={`w-full min-h-[60px] flex items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors ${
                      isSelected
                        ? 'bg-[var(--color-primary-soft)]/70'
                        : 'bg-[var(--color-bg-surface)] hover:bg-[var(--color-bg-subtle)]'
                    }`}
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <RackCode code={rack} size="sm" />
                        <span className="font-mono text-xs text-[var(--color-text-secondary)]">
                          {it.sku}
                        </span>
                      </div>
                      <p className="text-sm font-semibold text-[var(--color-text-primary)] leading-snug truncate">
                        {it.name}
                      </p>
                    </div>
                    <div className="text-right shrink-0 space-y-1">
                      <p className="font-mono text-base font-bold tabular-nums text-[var(--color-text-primary)]">
                        {formatQty(it.currentStock)}{' '}
                        <span className="text-xs font-medium text-[var(--color-text-secondary)]">
                          {it.unit}
                        </span>
                      </p>
                      <div className="flex justify-end">
                        <StockStatusLabel item={it} />
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
          {items.length > filtered.length && query.trim() === '' && (
            <p className="text-xs text-[var(--color-text-muted)] text-center">
              Menampilkan {filtered.length} dari {items.length} barang — ketik untuk mempersempit pencarian.
            </p>
          )}
        </div>
      </Modal>
    </div>
  );
};
