import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Camera, ChevronDown, Clock, MapPin, Search, X } from 'lucide-react';
import { sortLocationsNatural } from '../../domain/locations';
import type { WarehouseLocation } from '../../types/inventory';
import { EmptyState } from './EmptyState';
import { Modal } from './Modal';

const RECENT_RACKS_STORAGE_KEY = 'stokcek_recent_racks';
const MAX_RECENT_RACKS = 6;

function readRecentRacks(): string[] {
  try {
    const raw = window.localStorage.getItem(RECENT_RACKS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      .slice(0, MAX_RECENT_RACKS);
  } catch {
    return [];
  }
}

function saveRecentRack(code: string) {
  const clean = code.trim().toUpperCase();
  if (!clean) return;
  try {
    const prev = readRecentRacks().filter((c) => c.toUpperCase() !== clean);
    window.localStorage.setItem(
      RECENT_RACKS_STORAGE_KEY,
      JSON.stringify([clean, ...prev].slice(0, MAX_RECENT_RACKS))
    );
  } catch {
    // Ignore storage quota/privacy mode errors.
  }
}

interface LocationPickerProps {
  id?: string;
  label?: string;
  locations: WarehouseLocation[];
  value: string;
  onChange: (code: string) => void;
  excludeCode?: string;
  placeholder?: string;
  disabled?: boolean;
  hasError?: boolean;
  ariaInvalid?: boolean;
  ariaDescribedBy?: string;
  triggerRef?: React.Ref<HTMLButtonElement>;
  modalTitle?: string;
  onOpenScanner?: () => void;
}

export const LocationPicker: React.FC<LocationPickerProps> = ({
  id,
  label,
  locations,
  value,
  onChange,
  excludeCode,
  placeholder = '— Pilih lokasi rak —',
  disabled = false,
  hasError = false,
  ariaInvalid,
  ariaDescribedBy,
  triggerRef,
  modalTitle = 'Pilih Lokasi Rak',
  onOpenScanner,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeZone, setActiveZone] = useState<string>('ALL');
  const [recentCodes, setRecentCodes] = useState<string[]>(() => readRecentRacks());
  const searchRef = useRef<HTMLInputElement>(null);

  const excludeNorm = excludeCode?.trim().toUpperCase() ?? '';
  const valueNorm = value.trim().toUpperCase();

  const availableLocations = useMemo(() => {
    const filtered = excludeNorm
      ? locations.filter((l) => l.code.trim().toUpperCase() !== excludeNorm)
      : locations;
    return sortLocationsNatural(filtered);
  }, [locations, excludeNorm]);

  const selectedLocation = useMemo(
    () => locations.find((l) => l.code.trim().toUpperCase() === valueNorm) ?? null,
    [locations, valueNorm]
  );

  const zones = useMemo(() => {
    const set = new Set<string>();
    for (const loc of availableLocations) {
      const z = loc.zone?.trim() || 'Lainnya';
      set.add(z);
    }
    return Array.from(set).sort((a, b) =>
      a.localeCompare(b, 'id', { numeric: true, sensitivity: 'base' })
    );
  }, [availableLocations]);

  const recentLocations = useMemo(() => {
    if (recentCodes.length === 0) return [];
    const map = new Map(availableLocations.map((l) => [l.code.trim().toUpperCase(), l]));
    const out: WarehouseLocation[] = [];
    for (const c of recentCodes) {
      const loc = map.get(c.toUpperCase());
      if (loc) out.push(loc);
    }
    return out;
  }, [recentCodes, availableLocations]);

  const visibleLocations = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q) {
      return availableLocations.filter((loc) => {
        const hay = `${loc.code} ${loc.zone} ${loc.description}`.toLowerCase();
        return hay.includes(q);
      });
    }
    if (activeZone === 'ALL') return availableLocations;
    return availableLocations.filter((loc) => (loc.zone?.trim() || 'Lainnya') === activeZone);
  }, [availableLocations, query, activeZone]);

  const groupedVisible = useMemo(() => {
    const groups = new Map<string, WarehouseLocation[]>();
    for (const loc of visibleLocations) {
      const z = loc.zone?.trim() || 'Lainnya';
      const arr = groups.get(z);
      if (arr) arr.push(loc);
      else groups.set(z, [loc]);
    }
    return Array.from(groups.entries()).sort((a, b) =>
      a[0].localeCompare(b[0], 'id', { numeric: true, sensitivity: 'base' })
    );
  }, [visibleLocations]);

  useEffect(() => {
    if (!open) return;
    setRecentCodes(readRecentRacks());
    setQuery('');
    setActiveZone('ALL');
    const t = window.setTimeout(() => {
      searchRef.current?.focus();
    }, 60);
    return () => window.clearTimeout(t);
  }, [open]);

  const handleSelect = (code: string) => {
    saveRecentRack(code);
    onChange(code);
    setOpen(false);
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const q = query.trim().toUpperCase();
    if (!q) return;
    const exact = visibleLocations.find((l) => l.code.trim().toUpperCase() === q);
    if (exact) {
      handleSelect(exact.code);
      return;
    }
    if (visibleLocations.length === 1) {
      handleSelect(visibleLocations[0].code);
    }
  };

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
      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        aria-invalid={ariaInvalid}
        aria-describedby={ariaDescribedBy}
        onClick={() => setOpen(true)}
        className={`mt-1 w-full min-w-0 overflow-hidden min-h-[48px] sm:min-h-[40px] flex items-center justify-between gap-2 rounded-lg border bg-[var(--color-bg-surface)] px-2.5 sm:px-3 text-left text-sm transition-colors hover:bg-[var(--color-bg-subtle)] disabled:opacity-50 ${
          hasError
            ? 'border-[var(--color-danger)]'
            : 'border-[var(--color-border-strong)]'
        }`}
      >
        {selectedLocation ? (
          <span className="min-w-0 flex-1 flex items-center gap-1.5 overflow-hidden">
            <span className="font-mono font-semibold text-[var(--color-text-primary)] truncate">
              {selectedLocation.code}
            </span>
            {selectedLocation.description && (
              <span className="hidden sm:inline text-xs text-[var(--color-text-muted)] truncate min-w-0">
                — {selectedLocation.description}
              </span>
            )}
          </span>
        ) : (
          <span className="min-w-0 flex-1 text-[var(--color-text-muted)] truncate">
            {value || placeholder}
          </span>
        )}
        <ChevronDown className="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" strokeWidth={1.75} />
      </button>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={modalTitle}
        subtitle={`Ketik kode rak (mis. 6E) atau ketuk kelompok rak · ${availableLocations.length} lokasi`}
        size="md"
      >
        <div className="space-y-4">
          {/* Search input + optional scan button */}
          <div className="flex items-center gap-2">
            <div className="relative flex-1 min-w-0">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--color-text-muted)]"
                strokeWidth={1.75}
              />
              <input
                ref={searchRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleSearchKeyDown}
                placeholder="Ketik kode rak, contoh: 6E, 3A, BELUM..."
                data-testid="location-picker-search"
                className="w-full min-h-[46px] rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] pl-9 pr-10 text-base sm:text-sm font-mono text-[var(--color-text-primary)] placeholder:font-sans placeholder:text-[var(--color-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--color-primary)]/40"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Bersihkan pencarian rak"
                  className="absolute right-2 top-1/2 -translate-y-1/2 flex h-8 w-8 items-center justify-center rounded-lg text-[var(--color-text-muted)] hover:bg-[var(--color-bg-subtle)]"
                >
                  <X className="h-4 w-4" strokeWidth={2} />
                </button>
              )}
            </div>
            {onOpenScanner && (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onOpenScanner();
                }}
                aria-label="Scan barcode lokasi rak"
                title="Scan Barcode Lokasi Rak"
                data-testid="location-picker-scan"
                className="min-h-[48px] min-w-[48px] sm:min-h-[46px] sm:min-w-[46px] shrink-0 inline-flex items-center justify-center rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] text-[var(--color-primary)] hover:bg-[var(--color-bg-subtle)]"
              >
                <Camera className="h-5 w-5" strokeWidth={1.75} />
              </button>
            )}
          </div>

          {/* Recent racks */}
          {!query.trim() && recentLocations.length > 0 && (
            <div className="space-y-1.5">
              <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-[var(--color-text-muted)]">
                <Clock className="h-3 w-3" strokeWidth={2} />
                Terakhir dipakai
              </p>
              <div className="flex flex-wrap gap-1.5">
                {recentLocations.map((loc) => {
                  const isCurrent = loc.code.trim().toUpperCase() === valueNorm;
                  return (
                    <button
                      key={`recent-${loc.code}`}
                      type="button"
                      onClick={() => handleSelect(loc.code)}
                      className={`min-h-[38px] rounded-lg border px-3 font-mono text-xs font-semibold transition-colors ${
                        isCurrent
                          ? 'border-[var(--color-primary)] bg-[var(--color-primary)] text-[var(--color-on-primary)]'
                          : 'border-[var(--color-border-strong)] bg-[var(--color-bg-subtle)] text-[var(--color-text-primary)] hover:border-[var(--color-primary)]/60'
                      }`}
                    >
                      {loc.code}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Zone / Rack quick filter chips */}
          {!query.trim() && zones.length > 1 && (
            <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Filter kelompok rak">
              <button
                type="button"
                role="tab"
                aria-selected={activeZone === 'ALL'}
                onClick={() => setActiveZone('ALL')}
                className={`min-h-[36px] rounded-lg border px-2.5 text-xs font-semibold transition-colors ${
                  activeZone === 'ALL'
                    ? 'border-[var(--color-primary)] bg-[var(--color-primary-soft)] text-[var(--color-primary)]'
                    : 'border-[var(--color-border-default)] bg-[var(--color-bg-surface)] text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)]'
                }`}
              >
                Semua
              </button>
              {zones.map((z) => {
                const selected = activeZone === z;
                return (
                  <button
                    key={z}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => setActiveZone(z)}
                    className={`min-h-[36px] rounded-lg border px-2.5 text-xs font-semibold transition-colors ${
                      selected
                        ? 'border-[var(--color-primary)] bg-[var(--color-primary-soft)] text-[var(--color-primary)]'
                        : 'border-[var(--color-border-default)] bg-[var(--color-bg-surface)] text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)]'
                    }`}
                  >
                    {z}
                  </button>
                );
              })}
            </div>
          )}

          {/* Compact grouped bin grid */}
          {visibleLocations.length === 0 ? (
            <EmptyState
              icon={MapPin}
              title="Lokasi rak tidak ditemukan"
              description={`Tidak ada rak yang cocok dengan "${query}".`}
            />
          ) : (
            <div className="space-y-4">
              {groupedVisible.map(([zoneName, list]) => (
                <div key={zoneName} className="space-y-2">
                  <div className="flex items-center justify-between border-b border-[var(--color-border-default)] pb-1">
                    <p className="text-xs font-semibold text-[var(--color-text-secondary)]">
                      {zoneName}
                    </p>
                    <span className="font-mono text-[11px] text-[var(--color-text-muted)]">
                      {list.length} bin
                    </span>
                  </div>
                  <div className="grid grid-cols-4 sm:grid-cols-5 gap-2">
                    {list.map((loc) => {
                      const isCurrent = loc.code.trim().toUpperCase() === valueNorm;
                      const isWide = loc.code.length > 6;
                      return (
                        <button
                          key={loc.code}
                          type="button"
                          title={loc.description || loc.code}
                          onClick={() => handleSelect(loc.code)}
                          className={`min-h-[44px] rounded-xl border px-2 font-mono text-sm font-semibold transition-colors truncate ${
                            isWide ? 'col-span-2 text-xs' : ''
                          } ${
                            isCurrent
                              ? 'border-[var(--color-primary)] bg-[var(--color-primary)] text-[var(--color-on-primary)]'
                              : 'border-[var(--color-border-default)] bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] hover:border-[var(--color-primary)] hover:bg-[var(--color-primary-soft)]/50'
                          }`}
                        >
                          {loc.code}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
};
