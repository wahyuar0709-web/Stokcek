import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  ArrowUp,
  Boxes,
  FileText,
  Layers,
  MapPin,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import {
  buildRackMapIndex,
  ENTRANCE_AFTER_RACK,
  getBinLetterForSlot,
  getItemMapPlacements,
  getSlotPositionText,
  parseLocationToRackSlot,
  RACK_COLS,
  RACK_LEVELS,
  RACK_NUMBERS,
  type ItemMapPlacement,
} from '../domain/rackMap';
import { formatQty } from '../domain/qty';
import type {
  InventoryItem,
  StockBatch,
  WarehouseLocation,
} from '../types/inventory';

interface RackMapViewProps {
  items: InventoryItem[];
  batches: StockBatch[];
  locations: WarehouseLocation[];
  initialItemId?: string;
  initialLocationCode?: string;
  onSelectItem: (itemId: string) => void;
  onOpenStockCard?: (itemId?: string) => void;
  onOpenAiFinder?: () => void;
}

export const RackMapView: React.FC<RackMapViewProps> = ({
  items,
  batches,
  locations,
  initialItemId,
  initialLocationCode,
  onSelectItem,
  onOpenStockCard,
  onOpenAiFinder,
}) => {
  const index = useMemo(
    () => buildRackMapIndex(items, batches, locations),
    [items, batches, locations]
  );

  const activeItems = useMemo(() => items.filter((i) => i.isActive), [items]);
  const initialItem = useMemo(
    () => (initialItemId ? activeItems.find((i) => i.id === initialItemId) ?? null : null),
    [initialItemId, activeItems]
  );

  const initialPlacements = useMemo(
    () => (initialItem ? getItemMapPlacements(initialItem, batches) : []),
    [initialItem, batches]
  );

  const computeInitialTarget = (): {
    rack: number;
    binCode: string;
    otherArea: string | null;
  } => {
    if (initialLocationCode) {
      const parsed = parseLocationToRackSlot(initialLocationCode);
      if (parsed) {
        return { rack: parsed.rackNumber, binCode: parsed.canonicalCode, otherArea: null };
      }
      return {
        rack: 6,
        binCode: '6N',
        otherArea: initialLocationCode.trim().toUpperCase(),
      };
    }
    if (initialPlacements.length > 0) {
      const first = initialPlacements[0];
      if (first.slot) {
        return {
          rack: first.slot.rackNumber,
          binCode: first.slot.canonicalCode,
          otherArea: null,
        };
      }
      return { rack: 6, binCode: '6N', otherArea: first.rawCode };
    }
    return { rack: 6, binCode: '6N', otherArea: null };
  };

  const initialTarget = computeInitialTarget();
  const [searchQuery, setSearchQuery] = useState(
    initialItem ? `${initialItem.sku} — ${initialItem.name}` : ''
  );
  const [searchFocused, setSearchFocused] = useState(false);
  const [focusedItemId, setFocusedItemId] = useState<string | null>(initialItem?.id ?? null);
  const [selectedRack, setSelectedRack] = useState<number>(initialTarget.rack);
  const [selectedBinCode, setSelectedBinCode] = useState<string>(initialTarget.binCode);
  const [selectedOtherArea, setSelectedOtherArea] = useState<string | null>(
    initialTarget.otherArea
  );
  const [panelTab, setPanelTab] = useState<'item' | 'bin'>(
    initialItem ? 'item' : 'bin'
  );
  const [animNonce, setAnimNonce] = useState(1);

  const rackBtnRefs = useRef<Record<number, HTMLButtonElement | null>>({});

  // Scroll the selected rack button smoothly into view inside the horizontal strip (especially on mobile)
  useEffect(() => {
    const el = rackBtnRefs.current[selectedRack];
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    }
  }, [selectedRack]);

  const focusedItem = useMemo(
    () => (focusedItemId ? activeItems.find((i) => i.id === focusedItemId) ?? null : null),
    [focusedItemId, activeItems]
  );

  const focusedPlacements = useMemo<ItemMapPlacement[]>(
    () => (focusedItem ? getItemMapPlacements(focusedItem, batches) : []),
    [focusedItem, batches]
  );

  const activePlacement = useMemo(() => {
    if (!focusedPlacements.length) return null;
    if (selectedOtherArea) {
      return (
        focusedPlacements.find((p) => !p.slot && p.rawCode === selectedOtherArea) ??
        focusedPlacements[0]
      );
    }
    return (
      focusedPlacements.find((p) => p.slot?.canonicalCode === selectedBinCode) ??
      focusedPlacements[0]
    );
  }, [focusedPlacements, selectedBinCode, selectedOtherArea]);

  const itemRackSet = useMemo(() => {
    const s = new Set<number>();
    for (const p of focusedPlacements) {
      if (p.slot) s.add(p.slot.rackNumber);
    }
    return s;
  }, [focusedPlacements]);

  const itemBinSet = useMemo(() => {
    const s = new Set<string>();
    for (const p of focusedPlacements) {
      if (p.slot) s.add(p.slot.canonicalCode);
    }
    return s;
  }, [focusedPlacements]);

  const selectedSlotMap = index.racks.get(selectedRack);
  const selectedBucket = selectedSlotMap?.get(selectedBinCode) ?? null;
  const selectedOtherBucket = useMemo(
    () => index.otherAreas.find((a) => a.code === selectedOtherArea) ?? null,
    [index.otherAreas, selectedOtherArea]
  );

  const searchSuggestions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q || focusedItem) return [];

    const locMatch = parseLocationToRackSlot(q);
    const matchingItems = activeItems
      .filter(
        (it) =>
          it.sku.toLowerCase().includes(q) ||
          it.name.toLowerCase().includes(q) ||
          (it.specification ?? '').toLowerCase().includes(q) ||
          (it.defaultLocationCode ?? '').toLowerCase().includes(q)
      )
      .slice(0, 8);

    return { locMatch, matchingItems };
  }, [searchQuery, focusedItem, activeItems]);

  const jumpToSlot = (rackNumber: number, canonicalCode: string, keepItem = false) => {
    setSelectedOtherArea(null);
    setSelectedRack(rackNumber);
    setSelectedBinCode(canonicalCode);
    if (!keepItem) setPanelTab('bin');
    setAnimNonce((n) => n + 1);
  };

  const handlePickItem = (item: InventoryItem) => {
    setFocusedItemId(item.id);
    setSearchQuery(`${item.sku} — ${item.name}`);
    setSearchFocused(false);
    setPanelTab('item');

    const placements = getItemMapPlacements(item, batches);
    if (placements.length > 0) {
      const first = placements[0];
      if (first.slot) {
        setSelectedOtherArea(null);
        setSelectedRack(first.slot.rackNumber);
        setSelectedBinCode(first.slot.canonicalCode);
      } else {
        setSelectedOtherArea(first.rawCode);
      }
    }
    setAnimNonce((n) => n + 1);
  };

  const handlePickRackDirect = (rackNumber: number) => {
    setSelectedOtherArea(null);
    setSelectedRack(rackNumber);
    // Keep same bin letter if item has a placement in this rack; otherwise pick first occupied or 'A'
    const matchingPlacement = focusedPlacements.find(
      (p) => p.slot?.rackNumber === rackNumber
    );
    if (matchingPlacement?.slot) {
      setSelectedBinCode(matchingPlacement.slot.canonicalCode);
      setPanelTab('item');
    } else {
      const slotMap = index.racks.get(rackNumber);
      const firstOccupied = slotMap
        ? Array.from(slotMap.values()).find((b) => b.totalSku > 0)
        : undefined;
      setSelectedBinCode(firstOccupied?.canonicalCode ?? `${rackNumber}A`);
      setPanelTab('bin');
    }
    setAnimNonce((n) => n + 1);
  };

  const handlePickBinCell = (canonicalCode: string) => {
    setSelectedOtherArea(null);
    setSelectedBinCode(canonicalCode);
    const hasFocusedItemHere = itemBinSet.has(canonicalCode);
    setPanelTab(hasFocusedItemHere && focusedItem ? 'item' : 'bin');
    setAnimNonce((n) => n + 1);
  };

  const handleClearSearch = () => {
    setSearchQuery('');
    setFocusedItemId(null);
    setPanelTab('bin');
    setSelectedOtherArea(null);
  };

  const activeCol = selectedBucket?.col ?? 1;
  const activeLevel = selectedBucket?.level ?? 1;
  const showCrosshair = !selectedOtherArea && Boolean(selectedBucket);

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Search Bar */}
      <div className="card-surface rounded-2xl p-3.5 sm:p-4">
        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
          <div className="relative flex-1 min-w-0">
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[var(--color-text-muted)]"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchQuery}
              aria-label="Cari barang atau kode bin di peta rak"
              onFocus={() => setSearchFocused(true)}
              onBlur={() => window.setTimeout(() => setSearchFocused(false), 160)}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                if (focusedItemId) setFocusedItemId(null);
              }}
              placeholder="Cari SKU, nama barang, atau kode rak (contoh: 6N, 3-A, cylinder)..."
              className="w-full min-h-[48px] sm:min-h-[42px] rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] pl-10 pr-10 text-base sm:text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] focus:border-[var(--color-primary)] focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={handleClearSearch}
                aria-label="Bersihkan pencarian peta rak"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 flex h-9 w-9 items-center justify-center rounded-lg text-[var(--color-text-muted)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)]"
              >
                <X className="h-4 w-4" strokeWidth={2} />
              </button>
            )}

            {/* Instant Suggestion Dropdown */}
            {searchFocused &&
              !Array.isArray(searchSuggestions) &&
              (searchSuggestions.locMatch || searchSuggestions.matchingItems.length > 0) && (
                <div className="absolute left-0 right-0 top-full z-30 mt-1.5 max-h-72 overflow-y-auto rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] shadow-lg divide-y divide-[var(--color-border-default)]">
                  {searchSuggestions.locMatch && (
                    <button
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        const m = searchSuggestions.locMatch!;
                        setSearchFocused(false);
                        setFocusedItemId(null);
                        jumpToSlot(m.rackNumber, m.canonicalCode);
                      }}
                      className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 text-left text-xs hover:bg-[var(--color-primary-soft)]/60"
                    >
                      <span className="inline-flex items-center gap-2 font-semibold text-[var(--color-primary)]">
                        <MapPin className="h-4 w-4 shrink-0" strokeWidth={2} />
                        Lompat ke Bin{' '}
                        <span className="font-mono">{searchSuggestions.locMatch.canonicalCode}</span>
                        {searchSuggestions.locMatch.isLegacy && (
                          <span className="text-[var(--color-warning)]">(kode lama)</span>
                        )}
                      </span>
                      <span className="text-[var(--color-text-muted)]">
                        Rak {searchSuggestions.locMatch.rackNumber} · Kol.{' '}
                        {searchSuggestions.locMatch.col} · Tk. {searchSuggestions.locMatch.level}
                      </span>
                    </button>
                  )}

                  {searchSuggestions.matchingItems.map((it) => {
                    const pl = getItemMapPlacements(it, batches)[0];
                    return (
                      <button
                        key={it.id}
                        type="button"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          handlePickItem(it);
                        }}
                        className="w-full flex items-center justify-between gap-3 px-3.5 py-2.5 text-left hover:bg-[var(--color-bg-subtle)]"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-[var(--color-text-primary)] truncate">
                            {it.name}
                          </p>
                          <p className="text-[11px] font-mono text-[var(--color-text-muted)]">
                            {it.sku} · {formatQty(it.currentStock, it.unit)}
                          </p>
                        </div>
                        <span className="shrink-0 font-mono text-xs font-bold text-[var(--color-primary)]">
                          {pl ? pl.rawCode : '—'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
          </div>

          {onOpenAiFinder && (
            <button
              type="button"
              onClick={onOpenAiFinder}
              className="min-h-[48px] sm:min-h-[42px] shrink-0 inline-flex items-center justify-center gap-2 rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3.5 text-xs sm:text-sm font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] transition-colors"
            >
              <Sparkles className="h-4 w-4 text-[var(--color-primary)]" strokeWidth={1.75} />
              Cari pakai AI
            </button>
          )}
        </div>
      </div>

      {/* Layer 1: Denah Barisan Rak 1–9 (Kiri ke Kanan) + Pintu Masuk antara Rak 6 & 7 */}
      <section className="card-surface rounded-2xl p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-[var(--color-primary)]" strokeWidth={2} />
            <h2 className="text-sm sm:text-base font-semibold text-[var(--color-text-primary)]">
              Denah Barisan Rak (Kiri &rarr; Kanan)
            </h2>
          </div>
          <span className="text-[11px] text-[var(--color-text-muted)]">
            {focusedItem
              ? `Menyorot lokasi ${focusedItem.sku}`
              : 'Ketuk nomor rak untuk melihat isi bin'}
          </span>
        </div>

        <div className="overflow-x-auto pb-1 -mx-1 px-1">
          <div className="min-w-[612px] lg:min-w-0">
            <div className="grid grid-cols-9 gap-2 sm:gap-2.5">
              {RACK_NUMBERS.map((num) => {
                const isSelected = !selectedOtherArea && selectedRack === num;
                const hasItem = itemRackSet.has(num);
                const skuCount = index.rackSkuCounts.get(num) ?? 0;

                return (
                  <button
                    key={num}
                    ref={(el) => {
                      rackBtnRefs.current[num] = el;
                    }}
                    type="button"
                    aria-pressed={isSelected}
                    data-testid={`rack-map-strip-${num}`}
                    onClick={() => handlePickRackDirect(num)}
                    className={`relative min-h-[60px] sm:min-h-[68px] rounded-xl border-2 px-1 py-2 flex flex-col items-center justify-center transition-all ${
                      isSelected
                        ? 'border-[var(--color-primary)] bg-[var(--color-primary)] text-[var(--color-on-primary)] shadow-md ring-4 ring-[var(--color-focus-ring)]'
                        : hasItem
                          ? 'border-[var(--color-primary)] bg-[var(--color-primary-soft)] text-[var(--color-primary)] hover:opacity-90'
                          : 'border-[var(--color-border-strong)]/60 bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] hover:border-[var(--color-primary)]/60 hover:bg-[var(--color-bg-subtle)]'
                    }`}
                  >
                    <span className="text-[10px] font-semibold uppercase tracking-wide opacity-80 leading-none">
                      Rak
                    </span>
                    <span className="font-mono text-xl sm:text-2xl font-black leading-tight">
                      {num}
                    </span>
                    <span
                      className={`text-[10px] font-mono tabular-nums leading-none mt-0.5 ${
                        isSelected ? 'opacity-90' : 'text-[var(--color-text-muted)]'
                      }`}
                    >
                      {hasItem ? 'Ada stok' : `${skuCount} SKU`}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Entrance indicator positioned precisely between Rak 6 & Rak 7 */}
            <div className="grid grid-cols-9 gap-2 sm:gap-2.5 mt-2">
              <div style={{ gridColumn: `${ENTRANCE_AFTER_RACK} / span 2` }} className="flex justify-center">
                <div className="inline-flex items-center gap-1 rounded-full bg-[var(--color-success)] px-3 py-1 text-[10px] sm:text-[11px] font-bold uppercase tracking-wide text-[var(--color-on-success)] shadow-xs whitespace-nowrap">
                  <ArrowUp className="h-3.5 w-3.5" strokeWidth={2.5} />
                  Pintu Masuk
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Layer 2: Tampak Depan Rak (5 Kolom x 4 Tingkat) + Detail Card */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <section className="lg:col-span-8 card-surface rounded-2xl p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base sm:text-lg font-bold text-[var(--color-text-primary)]">
                Tampak Depan: <span className="font-mono">Rak {selectedRack}</span>
              </h2>
              <p className="text-xs text-[var(--color-text-muted)]">
                5 kolom &times; 4 tingkat &middot; urutan huruf A&ndash;T dari bawah ke atas per kolom
              </p>
            </div>
            {!selectedOtherArea && selectedBucket && (
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--color-primary)]/30 bg-[var(--color-primary-soft)] px-2.5 py-1 text-xs font-semibold text-[var(--color-primary)]">
                <MapPin className="h-3.5 w-3.5" strokeWidth={2} />
                Bin {selectedBucket.canonicalCode} &middot; Kol. {selectedBucket.col} &middot; Tk.{' '}
                {selectedBucket.level}
              </span>
            )}
          </div>

          {/* Steel Shelving Grid Elevation */}
          <div className="overflow-x-auto pb-1">
            <div className="min-w-[330px]">
              <div className="flex items-stretch gap-2 sm:gap-3">
                {/* Left Level Labels (Tk. 4 Atas down to Tk. 1 Bawah) */}
                <div className="flex flex-col justify-between w-14 sm:w-[74px] shrink-0 py-1.5">
                  {[4, 3, 2, 1].map((level) => {
                    const isActiveRow = showCrosshair && activeLevel === level;
                    return (
                      <div
                        key={level}
                        className={`flex-1 flex flex-col justify-center pr-1 text-right transition-colors ${
                          isActiveRow
                            ? 'text-[var(--color-primary)] font-bold'
                            : 'text-[var(--color-text-muted)]'
                        }`}
                      >
                        <span className="text-[11px] sm:text-xs font-mono leading-tight">
                          Tk. {level}
                        </span>
                        {(level === RACK_LEVELS || level === 1) && (
                          <span className="text-[10px] leading-tight">
                            {level === RACK_LEVELS ? 'Atas' : 'Bawah'}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Main Steel Frame */}
                <div className="flex-1 rounded-xl border-[3px] border-slate-400 dark:border-slate-600 bg-[var(--color-bg-subtle)]/70 p-1.5 sm:p-2">
                  <div className="grid grid-cols-5 gap-1.5 sm:gap-2">
                    {[4, 3, 2, 1].map((level) =>
                      [1, 2, 3, 4, 5].map((col) => {
                        const letter = getBinLetterForSlot(col, level);
                        const canonicalCode = `${selectedRack}${letter}`;
                        const bucket = selectedSlotMap?.get(canonicalCode);
                        const isSelected =
                          !selectedOtherArea && selectedBinCode === canonicalCode;
                        const isCrosshairBand =
                          showCrosshair && (col === activeCol || level === activeLevel);
                        const hasFocusedItem = itemBinSet.has(canonicalCode);
                        const skuCount = bucket?.totalSku ?? 0;
                        const hasLegacy = Boolean(bucket?.hasLegacy);

                        return (
                          <button
                            key={
                              isSelected
                                ? `${canonicalCode}-${animNonce}`
                                : canonicalCode
                            }
                            type="button"
                            data-testid={`rack-bin-${canonicalCode}`}
                            aria-label={`Rak ${selectedRack} Kolom ${col} Tingkat ${level}, Bin ${canonicalCode}, ${skuCount} jenis barang`}
                            aria-pressed={isSelected}
                            onClick={() => handlePickBinCell(canonicalCode)}
                            className={`relative aspect-[1.2/1] sm:aspect-[1.35/1] min-h-[54px] rounded-lg border flex flex-col items-center justify-center transition-colors ${
                              isSelected
                                ? 'z-10 border-[var(--color-primary)] bg-[var(--color-primary)] text-[var(--color-on-primary)] anim-bin-focus'
                                : hasFocusedItem
                                  ? 'border-2 border-[var(--color-primary)] bg-[var(--color-primary-soft)] text-[var(--color-primary)]'
                                  : isCrosshairBand
                                    ? 'border-[var(--color-primary)]/45 bg-[var(--color-primary-soft)]/70 text-[var(--color-text-primary)] anim-guide-in'
                                    : skuCount > 0
                                      ? 'border-[var(--color-border-strong)]/80 bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] hover:border-[var(--color-primary)]'
                                      : 'border-[var(--color-border-default)] bg-[var(--color-bg-surface)]/80 text-[var(--color-text-muted)] hover:border-[var(--color-border-strong)]'
                            }`}
                          >
                            {isSelected && (
                              <MapPin
                                className="absolute top-1 right-1 h-3 w-3 sm:h-3.5 sm:w-3.5 opacity-90"
                                strokeWidth={2.25}
                                aria-hidden="true"
                              />
                            )}
                            {hasLegacy && !isSelected && (
                              <span
                                title="Memuat stok kode lama (3-A s.d. 3-O)"
                                className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-[var(--color-warning)]"
                              />
                            )}
                            <span
                              className={`font-mono leading-none ${
                                isSelected
                                  ? 'text-base sm:text-xl font-black tracking-tight'
                                  : 'text-base sm:text-xl font-bold'
                              }`}
                            >
                              {isSelected ? canonicalCode : letter}
                            </span>
                            <span
                              className={`mt-1 text-[10px] font-mono tabular-nums leading-none ${
                                isSelected
                                  ? 'opacity-90 font-semibold'
                                  : skuCount > 0
                                    ? 'text-[var(--color-text-secondary)] font-semibold'
                                    : 'opacity-50'
                              }`}
                            >
                              {skuCount > 0 ? `${skuCount} SKU` : 'Kosong'}
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>

              {/* Bottom Column Labels */}
              <div className="flex items-center gap-2 sm:gap-3 mt-1.5">
                <div className="w-14 sm:w-[74px] shrink-0" />
                <div className="flex-1 grid grid-cols-5 gap-1.5 sm:gap-2 px-1.5 sm:px-2">
                  {[1, 2, 3, 4, 5].map((col) => {
                    const isActiveCol = showCrosshair && activeCol === col;
                    return (
                      <div
                        key={col}
                        className={`text-center font-mono text-[11px] sm:text-xs transition-colors ${
                          isActiveCol
                            ? 'text-[var(--color-primary)] font-bold'
                            : 'text-[var(--color-text-muted)]'
                        }`}
                      >
                        Kol. {col}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          {/* Subtle Legend */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-[var(--color-text-muted)] pt-1 border-t border-[var(--color-border-default)]">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-3 w-3 rounded bg-[var(--color-primary)] inline-block" />
              Bin terpilih
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-3 w-3 rounded border border-[var(--color-primary)]/50 bg-[var(--color-primary-soft)] inline-block" />
              Panduan kolom &amp; tingkat
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-[var(--color-warning)] inline-block" />
              Ada stok kode lama (3-A&ndash;3-O)
            </span>
          </div>
        </section>

        {/* Right / Bottom Detail Panel */}
        <aside className="lg:col-span-4 card-surface rounded-2xl p-4 sm:p-5 space-y-4">
          {focusedItem && (
            <div className="grid grid-cols-2 gap-1 rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-subtle)] p-1">
              <button
                type="button"
                onClick={() => setPanelTab('item')}
                className={`min-h-[38px] sm:min-h-[32px] rounded-lg text-xs font-semibold transition-all ${
                  panelTab === 'item'
                    ? 'bg-[var(--color-bg-surface)] text-[var(--color-primary)] shadow-xs'
                    : 'text-[var(--color-text-secondary)]'
                }`}
              >
                Barang Dicari
              </button>
              <button
                type="button"
                onClick={() => setPanelTab('bin')}
                className={`min-h-[38px] sm:min-h-[32px] rounded-lg text-xs font-semibold transition-all ${
                  panelTab === 'bin'
                    ? 'bg-[var(--color-bg-surface)] text-[var(--color-primary)] shadow-xs'
                    : 'text-[var(--color-text-secondary)]'
                }`}
              >
                Isi {selectedOtherArea ?? selectedBinCode}
              </button>
            </div>
          )}

          {focusedItem && panelTab === 'item' ? (
            <div className="space-y-3.5">
              <div>
                <h3 className="text-base font-bold text-[var(--color-text-primary)] leading-snug">
                  {focusedItem.name}
                </h3>
                <p className="mt-1 inline-block rounded-md border border-[var(--color-border-default)] bg-[var(--color-bg-subtle)] px-2 py-0.5 font-mono text-xs font-semibold text-[var(--color-text-secondary)]">
                  {focusedItem.sku}
                </p>
              </div>

              {activePlacement ? (
                <div className="rounded-xl border border-[var(--color-primary)]/25 bg-[var(--color-primary-soft)]/55 p-3 space-y-1">
                  <p className="text-xs font-semibold text-[var(--color-primary)] flex items-center gap-1.5">
                    <MapPin className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
                    {activePlacement.slot
                      ? getSlotPositionText(activePlacement.slot)
                      : `Area Lain: ${activePlacement.rawCode}`}
                  </p>
                  {activePlacement.slot?.isLegacy && (
                    <p className="text-[11px] font-medium text-[var(--color-warning)]">
                      Tercatat dengan kode lama <span className="font-mono">{activePlacement.rawCode}</span>{' '}
                      (dipetakan ke posisi {activePlacement.canonicalCode}).
                    </p>
                  )}
                  <p className="text-sm font-bold text-[var(--color-text-primary)] font-mono tabular-nums pt-0.5">
                    {activePlacement.isDefaultFallback
                      ? `Stok 0 ${focusedItem.unit} (rak default)`
                      : `Stok di bin: ${formatQty(activePlacement.qty, focusedItem.unit)}`}
                  </p>
                  {activePlacement.quarantineQty > 0 && (
                    <p className="text-[11px] text-[var(--color-warning)]">
                      Termasuk {formatQty(activePlacement.quarantineQty, focusedItem.unit)} karantina
                    </p>
                  )}
                </div>
              ) : (
                <p className="text-xs text-[var(--color-text-muted)]">
                  Barang ini belum memiliki posisi stok atau rak default.
                </p>
              )}

              {/* Multi-batch placement jump chips */}
              {focusedPlacements.length > 1 && (
                <div className="space-y-1.5">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--color-text-muted)]">
                    Tersebar di {focusedPlacements.length} lokasi
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {focusedPlacements.map((p) => {
                      const isCurrent = p.rawCode === activePlacement?.rawCode;
                      return (
                        <button
                          key={p.rawCode}
                          type="button"
                          onClick={() => {
                            if (p.slot) {
                              jumpToSlot(p.slot.rackNumber, p.slot.canonicalCode, true);
                            } else {
                              setSelectedOtherArea(p.rawCode);
                              setAnimNonce((n) => n + 1);
                            }
                          }}
                          className={`min-h-[34px] rounded-lg px-2.5 text-xs font-mono font-semibold border transition-colors ${
                            isCurrent
                              ? 'border-[var(--color-primary)] bg-[var(--color-primary)] text-[var(--color-on-primary)]'
                              : 'border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]'
                          }`}
                        >
                          {p.rawCode} ({formatQty(p.qty)})
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="flex flex-col gap-2 pt-1">
                {!selectedOtherArea && (
                  <button
                    type="button"
                    onClick={() => setPanelTab('bin')}
                    className="w-full min-h-[46px] sm:min-h-[40px] inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--color-primary)] px-4 text-sm font-semibold text-[var(--color-on-primary)] hover:opacity-95"
                  >
                    <Boxes className="h-4 w-4" strokeWidth={2} />
                    Lihat Isi Bin {selectedBinCode}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onSelectItem(focusedItem.id)}
                  className="w-full min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-2 rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-4 text-sm font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
                >
                  Detail Lengkap Barang
                  <ArrowRight className="h-4 w-4" strokeWidth={2} />
                </button>
              </div>
            </div>
          ) : selectedOtherArea && selectedOtherBucket ? (
            <div className="space-y-3">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--color-text-muted)]">
                  Area Lain / Non-Grid
                </p>
                <h3 className="text-lg font-mono font-bold text-[var(--color-text-primary)]">
                  {selectedOtherBucket.code}
                </h3>
                <p className="text-xs text-[var(--color-text-secondary)]">
                  {selectedOtherBucket.description} &middot; {selectedOtherBucket.totalSku} SKU
                </p>
              </div>

              <div className="max-h-80 overflow-y-auto divide-y divide-[var(--color-border-default)] rounded-xl border border-[var(--color-border-default)]">
                {selectedOtherBucket.entries.map((entry) => (
                  <button
                    key={entry.item.id}
                    type="button"
                    onClick={() => onSelectItem(entry.item.id)}
                    className="w-full flex items-center justify-between gap-2 px-3 py-2.5 text-left hover:bg-[var(--color-bg-subtle)]"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[var(--color-text-primary)] truncate">
                        {entry.item.name}
                      </p>
                      <p className="text-[11px] font-mono text-[var(--color-text-muted)]">
                        {entry.item.sku}
                      </p>
                    </div>
                    <span className="shrink-0 font-mono text-xs font-bold tabular-nums text-[var(--color-primary)]">
                      {formatQty(entry.qty, entry.item.unit)}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-lg font-mono font-bold text-[var(--color-text-primary)]">
                    Bin {selectedBinCode}
                  </h3>
                  {selectedBucket && (
                    <p className="text-xs text-[var(--color-text-secondary)]">
                      {getSlotPositionText(selectedBucket)}
                    </p>
                  )}
                </div>
                <span className="shrink-0 font-mono text-xs font-semibold text-[var(--color-primary)]">
                  {selectedBucket?.totalSku ?? 0} SKU
                </span>
              </div>

              {selectedBucket && selectedBucket.entries.length > 0 ? (
                <div className="max-h-80 overflow-y-auto divide-y divide-[var(--color-border-default)] rounded-xl border border-[var(--color-border-default)]">
                  {selectedBucket.entries.map((entry) => (
                    <button
                      key={entry.item.id}
                      type="button"
                      onClick={() => onSelectItem(entry.item.id)}
                      className="w-full flex items-center justify-between gap-2 px-3 py-2.5 text-left hover:bg-[var(--color-bg-subtle)] transition-colors"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[var(--color-text-primary)] truncate">
                          {entry.item.name}
                        </p>
                        <p className="text-[11px] font-mono text-[var(--color-text-muted)] flex flex-wrap items-center gap-x-1.5">
                          <span>{entry.item.sku}</span>
                          {entry.legacyCodes.length > 0 && (
                            <span className="text-[var(--color-warning)] font-sans font-medium">
                              (kode lama: {entry.legacyCodes.join(', ')})
                            </span>
                          )}
                        </p>
                      </div>
                      <span className="shrink-0 font-mono text-xs font-bold tabular-nums text-[var(--color-primary)]">
                        {formatQty(entry.qty, entry.item.unit)}
                      </span>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-[var(--color-border-strong)] p-5 text-center text-xs text-[var(--color-text-muted)]">
                  Belum ada stok aktif di bin <span className="font-mono font-semibold">{selectedBinCode}</span>.
                </div>
              )}

              {onOpenStockCard && (
                <button
                  type="button"
                  onClick={() => onOpenStockCard(selectedBucket?.entries[0]?.item.id)}
                  className="w-full min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-2 rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3.5 text-xs sm:text-sm font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
                >
                  <FileText className="h-4 w-4 text-[var(--color-primary)]" strokeWidth={1.75} />
                  Buka Kartu Stok / Daftar Isi Rak
                </button>
              )}
            </div>
          )}
        </aside>
      </div>

      {/* Other / Legacy Non-Grid Areas */}
      {index.otherAreas.length > 0 && (
        <section className="card-surface rounded-2xl p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--color-text-muted)]">
              Area Lain / Belum Masuk Rak 1&ndash;9
            </h3>
            <span className="text-[11px] text-[var(--color-text-muted)]">
              Kode lama <span className="font-mono">3-A..3-O</span> otomatis tampil di Rak 3
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {index.otherAreas.map((area) => {
              const active = selectedOtherArea === area.code;
              return (
                <button
                  key={area.code}
                  type="button"
                  onClick={() => {
                    setSelectedOtherArea(area.code);
                    setPanelTab('bin');
                  }}
                  className={`min-h-[40px] sm:min-h-[34px] inline-flex items-center gap-2 rounded-lg border px-3 text-xs font-semibold transition-colors ${
                    active
                      ? 'border-[var(--color-primary)] bg-[var(--color-primary)] text-[var(--color-on-primary)]'
                      : 'border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]'
                  }`}
                >
                  <span className="font-mono">{area.code}</span>
                  <span className={active ? 'opacity-85' : 'text-[var(--color-text-muted)]'}>
                    {area.totalSku} SKU
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
};
