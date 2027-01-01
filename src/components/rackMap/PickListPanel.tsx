import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ListChecks,
  MapPin,
  Plus,
  Route,
  Trash2,
  X,
} from 'lucide-react';
import { formatQty, roundQty } from '../../domain/qty';
import {
  type PickListRequest,
  type PickPlan,
  type PickRouteStop,
} from '../../domain/rackMapPhase3';
import { formatDateID } from '../../domain/dates';
import { PICK_ROUTE_LABEL } from '../../domain/warehouseLayout';
import type { InventoryItem } from '../../types/inventory';

interface PickListPanelProps {
  activeItems: InventoryItem[];
  requests: PickListRequest[];
  pickPlan: PickPlan;
  onAddRequest: (itemId: string, qty: number) => void;
  onRemoveRequest: (itemId: string) => void;
  onClearRequests: () => void;
  onJumpToStop: (stop: PickRouteStop) => void;
}

export const PickListPanel: React.FC<PickListPanelProps> = ({
  activeItems,
  requests,
  pickPlan,
  onAddRequest,
  onRemoveRequest,
  onClearRequests,
  onJumpToStop,
}) => {
  const [query, setQuery] = useState('');
  const [selectedItemId, setSelectedItemId] = useState('');
  const [qtyDraft, setQtyDraft] = useState('1');
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const itemMap = useMemo(
    () => new Map(activeItems.map((it) => [it.id, it])),
    [activeItems]
  );

  const selectedItem = selectedItemId ? itemMap.get(selectedItemId) ?? null : null;

  const suggestions = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? activeItems.filter(
          (it) =>
            it.sku.toLowerCase().includes(q) ||
            it.name.toLowerCase().includes(q)
        )
      : activeItems;
    return list.slice(0, 10);
  }, [activeItems, query]);

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!selectedItem) {
      setError('Pilih barang terlebih dahulu dari daftar.');
      return;
    }
    const parsed = Number(qtyDraft);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setError('Jumlah ambil harus lebih dari 0.');
      return;
    }
    const cleanQty = roundQty(parsed);
    if (!selectedItem.allowDecimal && !Number.isInteger(cleanQty)) {
      setError(`${selectedItem.sku} hanya menerima jumlah bulat (${selectedItem.unit}).`);
      return;
    }
    onAddRequest(selectedItem.id, cleanQty);
    setSelectedItemId('');
    setQuery('');
    setQtyDraft('1');
    setDropdownOpen(false);
  };

  return (
    <div
      data-testid="rack-map-pick-panel"
      className="rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-subtle)]/70 p-3 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--color-text-primary)]">
            <Route className="h-4 w-4 text-[var(--color-primary)] shrink-0" strokeWidth={1.75} />
            <span>Daftar Ambil Sementara (FEFO &amp; Rute dari Pintu Masuk)</span>
          </p>
          <p className="text-[11px] text-[var(--color-text-secondary)]">
            Hanya disimpan di sesi layar ini (tanpa tabel baru). Rute per lorong: {PICK_ROUTE_LABEL} &middot; Kol. 1&rarr;5, lalu rak, Tk. 1&rarr;4.
          </p>
        </div>
        {requests.length > 0 && (
          <button
            type="button"
            data-testid="pick-list-clear"
            onClick={onClearRequests}
            className="min-h-[48px] sm:min-h-[34px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-xs font-semibold text-[var(--color-danger)] hover:bg-[var(--color-danger-soft)]"
          >
            <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
            Kosongkan
          </button>
        )}
      </div>

      {/* Add item form */}
      <form onSubmit={handleAdd} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
        <div className="sm:col-span-7 relative">
          <label
            htmlFor="pick-item-search"
            className="block text-[11px] font-semibold text-[var(--color-text-secondary)] mb-1"
          >
            Pilih barang
          </label>
          <input
            id="pick-item-search"
            type="text"
            value={query}
            onFocus={() => setDropdownOpen(true)}
            onBlur={() => window.setTimeout(() => setDropdownOpen(false), 160)}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedItemId('');
              setDropdownOpen(true);
            }}
            placeholder="Ketik SKU atau nama barang..."
            className="w-full min-h-[48px] sm:min-h-[38px] rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-base sm:text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] focus:border-[var(--color-primary)] focus:outline-none"
          />
          {dropdownOpen && suggestions.length > 0 && (
            <div className="absolute left-0 right-0 top-full z-30 mt-1 max-h-56 overflow-y-auto rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] shadow-lg divide-y divide-[var(--color-border-default)]">
              {suggestions.map((it) => (
                <button
                  key={it.id}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    setSelectedItemId(it.id);
                    setQuery(`${it.sku} — ${it.name}`);
                    setQtyDraft('1');
                    setDropdownOpen(false);
                    setError(null);
                  }}
                  className="w-full min-h-[44px] flex items-center justify-between gap-2 px-3 py-2 text-left hover:bg-[var(--color-bg-subtle)]"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[var(--color-text-primary)] truncate">
                      {it.name}
                    </p>
                    <p className="text-[11px] font-mono text-[var(--color-text-muted)]">
                      {it.sku}
                    </p>
                  </div>
                  <span className="shrink-0 font-mono text-xs tabular-nums text-[var(--color-text-secondary)]">
                    {formatQty(it.currentStock, it.unit)}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="sm:col-span-3">
          <label
            htmlFor="pick-item-qty"
            className="block text-[11px] font-semibold text-[var(--color-text-secondary)] mb-1"
          >
            Jumlah {selectedItem ? `(${selectedItem.unit})` : ''}
          </label>
          <input
            id="pick-item-qty"
            type="number"
            min={selectedItem?.allowDecimal ? '0.001' : '1'}
            step={selectedItem?.allowDecimal ? '0.001' : '1'}
            value={qtyDraft}
            onChange={(e) => setQtyDraft(e.target.value)}
            className="w-full min-h-[48px] sm:min-h-[38px] rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 font-mono text-base sm:text-sm tabular-nums text-[var(--color-text-primary)] focus:border-[var(--color-primary)] focus:outline-none"
          />
        </div>

        <div className="sm:col-span-2">
          <button
            type="submit"
            data-testid="pick-list-add"
            className="w-full min-h-[48px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--color-primary)] px-3 text-xs font-semibold text-[var(--color-on-primary)] hover:opacity-95"
          >
            <Plus className="h-4 w-4" strokeWidth={1.75} />
            Tambah
          </button>
        </div>
      </form>

      {error && (
        <p role="alert" className="text-xs font-medium text-[var(--color-danger)] flex items-center gap-1.5">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
          {error}
        </p>
      )}

      {/* Selected requests chips */}
      {requests.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-[11px] font-semibold text-[var(--color-text-secondary)]">
            Barang diminta ({requests.length}):
          </p>
          <div className="flex flex-wrap gap-1.5">
            {requests.map((req) => {
              const it = itemMap.get(req.itemId);
              return (
                <span
                  key={req.itemId}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] pl-2.5 pr-1 py-1 text-xs"
                >
                  <span className="font-mono font-semibold text-[var(--color-text-primary)]">
                    {it?.sku ?? req.itemId}
                  </span>
                  <span className="font-mono tabular-nums text-[var(--color-primary)]">
                    {formatQty(req.requestedQty, it?.unit ?? '')}
                  </span>
                  <button
                    type="button"
                    aria-label={`Hapus ${it?.sku ?? req.itemId} dari daftar ambil`}
                    onClick={() => onRemoveRequest(req.itemId)}
                    className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--color-text-muted)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-danger)]"
                  >
                    <X className="h-3.5 w-3.5" strokeWidth={1.75} />
                  </button>
                </span>
              );
            })}
          </div>
        </div>
      )}

      {/* Shortfalls */}
      {pickPlan.shortfalls.length > 0 && (
        <div
          role="alert"
          data-testid="pick-list-shortfalls"
          className="rounded-lg border border-[var(--color-warning)]/45 bg-[var(--color-warning-soft)] p-2.5 space-y-1"
        >
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--color-warning)]">
            <AlertTriangle className="h-4 w-4 shrink-0" strokeWidth={1.75} />
            Stok aktif non-kedaluwarsa kurang untuk sebagian permintaan:
          </p>
          <ul className="space-y-0.5 text-[11px] text-[var(--color-text-primary)] pl-5 list-disc">
            {pickPlan.shortfalls.map((sf) => (
              <li key={sf.itemId}>
                <span className="font-mono font-semibold">{sf.sku}</span> — kurang{' '}
                <span className="font-mono tabular-nums font-semibold text-[var(--color-danger)]">
                  {formatQty(sf.shortfallQty, sf.unit)}
                </span>{' '}
                (tersedia FEFO: {formatQty(sf.availableTotal, sf.unit)}; karantina &amp; ED dikecualikan)
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Route stops */}
      {pickPlan.stops.length > 0 ? (
        <div className="space-y-1.5">
          <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[var(--color-text-secondary)]">
            <ListChecks className="h-3.5 w-3.5 text-[var(--color-primary)]" strokeWidth={1.75} />
            Urutan ambil ({pickPlan.stops.length} titik lokasi):
          </p>
          <div className="max-h-56 overflow-y-auto divide-y divide-[var(--color-border-default)] rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-surface)]">
            {pickPlan.stops.map((stop) => (
              <button
                key={stop.locationKey}
                type="button"
                data-testid={`pick-stop-${stop.stopNumber}`}
                onClick={() => onJumpToStop(stop)}
                className="w-full min-h-[48px] flex items-start gap-2.5 px-3 py-2 text-left hover:bg-[var(--color-bg-subtle)] transition-colors"
              >
                <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[var(--color-primary)] font-mono text-xs font-bold text-[var(--color-on-primary)]">
                  {stop.stopNumber}
                </span>
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="inline-flex items-center gap-1.5 text-xs font-mono font-bold text-[var(--color-text-primary)]">
                    <MapPin className="h-3 w-3 text-[var(--color-primary)] shrink-0" strokeWidth={1.75} />
                    <span>{stop.canonicalCode}</span>
                    {stop.slot ? (
                      <span className="font-sans font-normal text-[11px] text-[var(--color-text-muted)]">
                        Rak {stop.slot.rackNumber} &middot; Kol. {stop.slot.col} &middot; Tk. {stop.slot.level}
                      </span>
                    ) : (
                      <span className="font-sans font-normal text-[11px] text-[var(--color-warning)]">
                        Non-grid (akhir rute)
                      </span>
                    )}
                  </p>
                  <div className="space-y-0.5">
                    {stop.steps.map((step) => (
                      <p key={step.stepNumber} className="text-[11px] text-[var(--color-text-secondary)]">
                        <span className="font-mono font-semibold text-[var(--color-text-primary)]">
                          {step.item.sku}
                        </span>{' '}
                        &middot;{' '}
                        <span className="font-mono font-semibold tabular-nums text-[var(--color-primary)]">
                          {formatQty(step.qty, step.item.unit)}
                        </span>{' '}
                        &middot; lot <span className="font-mono">{step.batch.lotNumber}</span>
                        {step.rawLocationCode !== stop.canonicalCode && (
                          <span className="text-[var(--color-warning)]"> (kode: {step.rawLocationCode})</span>
                        )}
                        {step.batch.expiryDate && (
                          <span className="text-[var(--color-text-muted)]">
                            {' '}&middot; ED {formatDateID(step.batch.expiryDate)}
                          </span>
                        )}
                      </p>
                    ))}
                  </div>
                </div>
              </button>
            ))}
          </div>
        </div>
      ) : requests.length > 0 ? (
        <p className="text-xs text-[var(--color-text-muted)]">
          Tidak ada batch aktif non-kedaluwarsa yang dapat disarankan untuk daftar ini.
        </p>
      ) : (
        <p className="text-xs text-[var(--color-text-muted)]">
          Tambahkan satu atau beberapa barang di atas untuk mendapatkan saran batch FEFO dan urutan rute ambil dari pintu masuk.
        </p>
      )}
    </div>
  );
};
