import type {
  InventoryItem,
  StockBatch,
  WarehouseLocation,
} from '../types/inventory';
import { roundQty } from './qty';

export const RACK_COUNT = 9;
export const RACK_NUMBERS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;
export const RACK_COLS = 5;
export const RACK_LEVELS = 4;
export const BIN_LETTERS = 'ABCDEFGHIJKLMNOPQRST';
export const ENTRANCE_AFTER_RACK = 6; // Pintu masuk berada di depan Rak 6 & Rak 7

export interface ParsedRackSlot {
  rawCode: string;
  canonicalCode: string; // e.g. '6N' or '3A'
  rackNumber: number; // 1..9
  binLetter: string; // 'A'..'T'
  col: number; // 1..5 (kiri -> kanan)
  level: number; // 1..4 (bawah -> atas)
  isLegacy: boolean; // true for legacy codes like '3-A'..'3-O'
}

export interface RackSlotItemEntry {
  item: InventoryItem;
  qty: number;
  quarantineQty: number;
  legacyCodes: string[];
  rawCodes: string[];
}

export interface RackSlotBucket {
  canonicalCode: string;
  rackNumber: number;
  binLetter: string;
  col: number;
  level: number;
  entries: RackSlotItemEntry[];
  totalSku: number;
  totalQty: number;
  hasLegacy: boolean;
}

export interface OtherAreaEntry {
  item: InventoryItem;
  qty: number;
  quarantineQty: number;
}

export interface OtherAreaBucket {
  code: string;
  zone: string;
  description: string;
  entries: OtherAreaEntry[];
  totalSku: number;
  totalQty: number;
  unbinnedRackNumber: number | null;
}

export interface ItemMapPlacement {
  rawCode: string;
  canonicalCode: string;
  slot: ParsedRackSlot | null;
  qty: number;
  quarantineQty: number;
  isDefaultFallback: boolean;
}

export interface RackMapIndex {
  racks: Map<number, Map<string, RackSlotBucket>>;
  rackSkuCounts: Map<number, number>;
  rackUnbinnedSkuCounts: Map<number, number>;
  rackUnbinnedCodes: Map<number, string>;
  otherAreas: OtherAreaBucket[];
}

export const OTHER_AREA_PAGE_SIZE = 50;

const STANDARD_RE = /^([1-9])([A-T])$/;
const LEGACY_RACK3_RE = /^3-([A-O])$/;
const UNBINNED_RACK_RE = /^RAK-([1-9])$/;

export function parseUnbinnedRackCode(rawCode: string | null | undefined): number | null {
  const clean = (rawCode ?? '').trim().toUpperCase();
  const match = UNBINNED_RACK_RE.exec(clean);
  return match ? Number(match[1]) : null;
}

export interface PaginatedOtherAreaResult {
  filteredCount: number;
  totalPages: number;
  page: number;
  startIndex: number;
  endIndex: number;
  items: OtherAreaEntry[];
}

export function filterAndPaginateOtherAreaEntries(
  entries: OtherAreaEntry[],
  search: string,
  page: number,
  pageSize = OTHER_AREA_PAGE_SIZE
): PaginatedOtherAreaResult {
  const safePageSize = Math.max(1, Math.floor(pageSize));
  const q = search.trim().toLowerCase();
  const filtered = q
    ? entries.filter(
        (e) =>
          e.item.sku.toLowerCase().includes(q) ||
          e.item.name.toLowerCase().includes(q)
      )
    : entries;

  const filteredCount = filtered.length;
  const totalPages = Math.max(1, Math.ceil(filteredCount / safePageSize));
  const safePage = Math.min(Math.max(1, Math.floor(page)), totalPages);
  const startIndex = (safePage - 1) * safePageSize;
  const endIndex = Math.min(filteredCount, startIndex + safePageSize);

  return {
    filteredCount,
    totalPages,
    page: safePage,
    startIndex,
    endIndex,
    items: filtered.slice(startIndex, endIndex),
  };
}

export function getBinLetterForSlot(col: number, level: number): string {
  const idx = (col - 1) * RACK_LEVELS + (level - 1);
  return BIN_LETTERS[idx] ?? '';
}

export function getSlotPositionText(slot: Pick<ParsedRackSlot, 'rackNumber' | 'col' | 'level'>): string {
  const levelHint =
    slot.level === 1 ? ' (paling bawah)' : slot.level === RACK_LEVELS ? ' (paling atas)' : ' (dari bawah)';
  return `Rak ${slot.rackNumber} · Kolom ${slot.col} · Tingkat ${slot.level}${levelHint}`;
}

export function parseLocationToRackSlot(rawCode: string | null | undefined): ParsedRackSlot | null {
  const clean = (rawCode ?? '').trim().toUpperCase();
  if (!clean) return null;

  let rackNumber = 0;
  let binLetter = '';
  let isLegacy = false;

  const stdMatch = STANDARD_RE.exec(clean);
  if (stdMatch) {
    rackNumber = Number(stdMatch[1]);
    binLetter = stdMatch[2];
  } else {
    const legacyMatch = LEGACY_RACK3_RE.exec(clean);
    if (!legacyMatch) return null;
    rackNumber = 3;
    binLetter = legacyMatch[1];
    isLegacy = true;
  }

  const binIndex = BIN_LETTERS.indexOf(binLetter);
  if (binIndex < 0) return null;

  const col = Math.floor(binIndex / RACK_LEVELS) + 1;
  const level = (binIndex % RACK_LEVELS) + 1;

  return {
    rawCode: clean,
    canonicalCode: `${rackNumber}${binLetter}`,
    rackNumber,
    binLetter,
    col,
    level,
    isLegacy,
  };
}

/**
 * Build a complete rack map index from actual physical stock positions (`batches`).
 * Legacy codes `3-A`..`3-O` are mapped seamlessly onto Rak 3 (`3A`..`3O`) with `hasLegacy: true`.
 * Non-grid codes (`BELUM-DIATUR`, `RAK-4`, `RAK-7`, etc.) are collected in `otherAreas`.
 */
export function buildRackMapIndex(
  items: InventoryItem[],
  batches: StockBatch[],
  locations: WarehouseLocation[]
): RackMapIndex {
  const activeItems = new Map<string, InventoryItem>();
  for (const item of items) {
    if (item.isActive) activeItems.set(item.id, item);
  }
  const locMeta = new Map(locations.map((l) => [l.code.trim().toUpperCase(), l]));

  const racks = new Map<number, Map<string, RackSlotBucket>>();
  const rackItemSets = new Map<number, Set<string>>();
  const rackUnbinnedItemSets = new Map<number, Set<string>>();
  const rackUnbinnedCodes = new Map<number, string>();
  for (const num of RACK_NUMBERS) {
    const slotMap = new Map<string, RackSlotBucket>();
    for (let col = 1; col <= RACK_COLS; col++) {
      for (let level = 1; level <= RACK_LEVELS; level++) {
        const binLetter = getBinLetterForSlot(col, level);
        const canonicalCode = `${num}${binLetter}`;
        slotMap.set(canonicalCode, {
          canonicalCode,
          rackNumber: num,
          binLetter,
          col,
          level,
          entries: [],
          totalSku: 0,
          totalQty: 0,
          hasLegacy: false,
        });
      }
    }
    racks.set(num, slotMap);
    rackItemSets.set(num, new Set());
    rackUnbinnedItemSets.set(num, new Set());
  }

  // Track aggregated entries per canonical slot + itemId
  const slotEntryMaps = new Map<string, Map<string, RackSlotItemEntry>>();
  const otherAreaMaps = new Map<string, Map<string, OtherAreaEntry>>();

  for (const batch of batches) {
    if (batch.status === 'depleted' || batch.quantity <= 0) continue;
    const item = activeItems.get(batch.itemId);
    if (!item) continue;
    const rawCode = (batch.locationCode ?? '').trim().toUpperCase();
    if (!rawCode) continue;

    const slot = parseLocationToRackSlot(rawCode);
    if (slot) {
      const bucket = racks.get(slot.rackNumber)?.get(slot.canonicalCode);
      if (!bucket) continue;

      if (slot.isLegacy) bucket.hasLegacy = true;
      rackItemSets.get(slot.rackNumber)!.add(item.id);

      let entryMap = slotEntryMaps.get(slot.canonicalCode);
      if (!entryMap) {
        entryMap = new Map();
        slotEntryMaps.set(slot.canonicalCode, entryMap);
      }
      let entry = entryMap.get(item.id);
      if (!entry) {
        entry = {
          item,
          qty: 0,
          quarantineQty: 0,
          legacyCodes: [],
          rawCodes: [],
        };
        entryMap.set(item.id, entry);
      }
      entry.qty = roundQty(entry.qty + batch.quantity);
      if (batch.status === 'quarantine') {
        entry.quarantineQty = roundQty(entry.quarantineQty + batch.quantity);
      }
      if (!entry.rawCodes.includes(rawCode)) entry.rawCodes.push(rawCode);
      if (slot.isLegacy && !entry.legacyCodes.includes(rawCode)) {
        entry.legacyCodes.push(rawCode);
      }
    } else {
      const unbinnedRackNum = parseUnbinnedRackCode(rawCode);
      if (unbinnedRackNum !== null) {
        rackUnbinnedItemSets.get(unbinnedRackNum)!.add(item.id);
        rackUnbinnedCodes.set(unbinnedRackNum, rawCode);
      }
      let areaMap = otherAreaMaps.get(rawCode);
      if (!areaMap) {
        areaMap = new Map();
        otherAreaMaps.set(rawCode, areaMap);
      }
      let entry = areaMap.get(item.id);
      if (!entry) {
        entry = { item, qty: 0, quarantineQty: 0 };
        areaMap.set(item.id, entry);
      }
      entry.qty = roundQty(entry.qty + batch.quantity);
      if (batch.status === 'quarantine') {
        entry.quarantineQty = roundQty(entry.quarantineQty + batch.quantity);
      }
    }
  }

  for (const num of RACK_NUMBERS) {
    const slotMap = racks.get(num)!;
    for (const bucket of slotMap.values()) {
      const entryMap = slotEntryMaps.get(bucket.canonicalCode);
      if (!entryMap) continue;
      bucket.entries = Array.from(entryMap.values()).sort((a, b) =>
        a.item.sku.localeCompare(b.item.sku, 'id', { numeric: true })
      );
      bucket.totalSku = bucket.entries.length;
      bucket.totalQty = roundQty(bucket.entries.reduce((sum, e) => sum + e.qty, 0));
    }
  }

  const rackSkuCounts = new Map<number, number>();
  const rackUnbinnedSkuCounts = new Map<number, number>();
  for (const num of RACK_NUMBERS) {
    rackSkuCounts.set(num, rackItemSets.get(num)?.size ?? 0);
    rackUnbinnedSkuCounts.set(num, rackUnbinnedItemSets.get(num)?.size ?? 0);
  }

  const otherAreas: OtherAreaBucket[] = Array.from(otherAreaMaps.entries())
    .sort(([a], [b]) => a.localeCompare(b, 'id', { numeric: true }))
    .map(([code, areaMap]) => {
      const entries = Array.from(areaMap.values()).sort((a, b) =>
        a.item.sku.localeCompare(b.item.sku, 'id', { numeric: true })
      );
      const meta = locMeta.get(code);
      const unbinnedRackNumber = parseUnbinnedRackCode(code);
      return {
        code,
        zone: meta?.zone ?? (unbinnedRackNumber ? `Rak ${unbinnedRackNumber}` : 'Area Lain'),
        description:
          meta?.description ??
          (unbinnedRackNumber
            ? `Stok di Rak ${unbinnedRackNumber} belum ditempatkan ke bin`
            : 'Lokasi di luar grid Rak 1–9'),
        entries,
        totalSku: entries.length,
        totalQty: roundQty(entries.reduce((sum, e) => sum + e.qty, 0)),
        unbinnedRackNumber,
      };
    });

  return { racks, rackSkuCounts, rackUnbinnedSkuCounts, rackUnbinnedCodes, otherAreas };
}

/**
 * Return all physical placements for an item sorted by highest quantity first.
 * Falls back to `item.defaultLocationCode` with `isDefaultFallback: true` when stock is 0.
 */
export function getItemMapPlacements(
  item: InventoryItem,
  batches: StockBatch[]
): ItemMapPlacement[] {
  const byCode = new Map<string, { qty: number; quarantineQty: number }>();

  for (const b of batches) {
    if (b.itemId !== item.id || b.status === 'depleted' || b.quantity <= 0) continue;
    const rawCode = (b.locationCode ?? '').trim().toUpperCase();
    if (!rawCode) continue;
    const prev = byCode.get(rawCode) ?? { qty: 0, quarantineQty: 0 };
    prev.qty = roundQty(prev.qty + b.quantity);
    if (b.status === 'quarantine') {
      prev.quarantineQty = roundQty(prev.quarantineQty + b.quantity);
    }
    byCode.set(rawCode, prev);
  }

  if (byCode.size > 0) {
    return Array.from(byCode.entries())
      .map(([rawCode, totals]) => {
        const slot = parseLocationToRackSlot(rawCode);
        return {
          rawCode,
          canonicalCode: slot ? slot.canonicalCode : rawCode,
          slot,
          qty: totals.qty,
          quarantineQty: totals.quarantineQty,
          isDefaultFallback: false,
        };
      })
      .sort((a, b) => b.qty - a.qty || a.rawCode.localeCompare(b.rawCode, 'id', { numeric: true }));
  }

  const defCode = (item.defaultLocationCode ?? '').trim().toUpperCase();
  if (!defCode) return [];
  const slot = parseLocationToRackSlot(defCode);
  return [
    {
      rawCode: defCode,
      canonicalCode: slot ? slot.canonicalCode : defCode,
      slot,
      qty: 0,
      quarantineQty: 0,
      isDefaultFallback: true,
    },
  ];
}

/**
 * Resolve exact raw `batch.locationCode` values present in a rack bin bucket.
 * For example, bin `3A` holding both `3A` and legacy `3-A` returns `['3A', '3-A']`.
 * When a bin is empty, returns `[fallbackCode]`.
 */
export function resolveRawLocationCodesForBin(
  bucket: Pick<RackSlotBucket, 'entries'> | null | undefined,
  fallbackCode: string
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  if (bucket) {
    for (const entry of bucket.entries) {
      for (const raw of entry.rawCodes) {
        const clean = raw.trim().toUpperCase();
        if (clean && !seen.has(clean)) {
          seen.add(clean);
          out.push(clean);
        }
      }
    }
  }
  if (out.length === 0) {
    const cleanFallback = fallbackCode.trim().toUpperCase();
    if (cleanFallback) out.push(cleanFallback);
  }
  return out.sort((a, b) => a.localeCompare(b, 'id', { numeric: true, sensitivity: 'base' }));
}

/**
 * Return active or quarantine batch positions whose exact raw `locationCode` is in `rawCodes`.
 */
export function getPositionsForBinCodes(
  batches: StockBatch[],
  rawCodes: string[],
  itemId?: string
): StockBatch[] {
  const codeSet = new Set(
    rawCodes.map((c) => c.trim().toUpperCase()).filter(Boolean)
  );
  if (codeSet.size === 0) return [];
  return batches.filter(
    (b) =>
      b.status !== 'depleted' &&
      roundQty(b.quantity) > 0 &&
      codeSet.has((b.locationCode ?? '').trim().toUpperCase()) &&
      (!itemId || b.itemId === itemId)
  );
}

/**
 * Return unique item IDs in the given bin raw codes that have at least one
 * normal-FEFO pickable batch (active and not expired as of `todayISO`).
 * Quarantine and expired batches are strictly excluded.
 */
export function getPickableBinItemIds(
  batches: StockBatch[],
  rawCodes: string[],
  todayISO: string
): string[] {
  const positions = getPositionsForBinCodes(batches, rawCodes);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const b of positions) {
    if (b.status !== 'active') continue;
    if (b.expiryDate !== null && b.expiryDate < todayISO) continue;
    if (!seen.has(b.itemId)) {
      seen.add(b.itemId);
      out.push(b.itemId);
    }
  }
  return out;
}
