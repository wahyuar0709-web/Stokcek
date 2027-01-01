import type {
  InventoryItem,
  StockBatch,
  StockCountEntry,
  StockCountSession,
  WarehouseLocation,
} from '../types/inventory';
import { getTodayWIB } from './dates';
import { allocateFEFO } from './fefo';
import { roundQty, subQty } from './qty';
import {
  getBinLetterForSlot,
  parseLocationToRackSlot,
  parseUnbinnedRackCode,
  RACK_COLS,
  RACK_LEVELS,
  type ParsedRackSlot,
} from './rackMap';

import {
  getAislePickPriority,
  PICK_AISLE_ORDER,
} from './warehouseLayout';

export { PICK_AISLE_ORDER, getAislePickPriority };

/**
 * Walking order per aisle starting from the entrance (in front of Rak 6 & Rak 7):
 * (7,8) -> (9) -> (5,6) -> (3,4) -> (1,2).
 */
export function getRackPickPriority(rackNumber: number): number {
  return getAislePickPriority(rackNumber);
}

/**
 * Returns the canonical bin codes for a rack in physical count order:
 * column 1 -> 5, level 1 (bottom) -> 4 (top).
 */
export function getRackCountOrderSlots(rackNumber: number): string[] {
  const slots: string[] = [];
  for (let col = 1; col <= RACK_COLS; col++) {
    for (let level = 1; level <= RACK_LEVELS; level++) {
      slots.push(`${rackNumber}${getBinLetterForSlot(col, level)}`);
    }
  }
  return slots;
}

/**
 * Returns the 1-based count sequence number (1..20) for a bin within its rack
 * following column 1 -> 5, level 1 -> 4.
 */
export function getBinCountOrderNumber(col: number, level: number): number {
  return (col - 1) * RACK_LEVELS + level;
}

export function normalizeZoneKey(zone: string | null | undefined): string {
  return (zone ?? '').trim().replace(/\s+/g, ' ').toUpperCase();
}

/**
 * Resolve the actual zone string stored in `locations` for a rack number.
 * Falls back to `Rak ${rackNumber}` if no matching location exists yet.
 */
export function getZoneLabelForRack(
  rackNumber: number,
  locations: WarehouseLocation[]
): string {
  for (const loc of locations) {
    const slot = parseLocationToRackSlot(loc.code);
    if (slot && slot.rackNumber === rackNumber && loc.zone.trim()) {
      return loc.zone.trim();
    }
  }
  for (const loc of locations) {
    if (parseUnbinnedRackCode(loc.code) === rackNumber && loc.zone.trim()) {
      return loc.zone.trim();
    }
  }
  return `Rak ${rackNumber}`;
}

export function isSessionForRack(
  session: StockCountSession,
  rackNumber: number,
  locations: WarehouseLocation[]
): boolean {
  if (session.scopeType !== 'zone') return false;
  const target = normalizeZoneKey(session.scopeValue);
  if (!target) return false;
  const rackZone = normalizeZoneKey(getZoneLabelForRack(rackNumber, locations));
  return (
    target === rackZone ||
    target === `RAK ${rackNumber}` ||
    target === `RAK-${rackNumber}` ||
    target === String(rackNumber)
  );
}

/**
 * Find zone-scoped opname sessions matching a rack, prioritizing active sessions
 * (`in_progress`, `draft`) first, then most recently updated.
 */
export function findOpnameSessionsForRack(
  sessions: StockCountSession[],
  rackNumber: number,
  locations: WarehouseLocation[]
): StockCountSession[] {
  const rank = (status: StockCountSession['status']) => {
    if (status === 'in_progress') return 0;
    if (status === 'draft') return 1;
    if (status === 'completed') return 2;
    return 3;
  };

  return sessions
    .filter((s) => isSessionForRack(s, rackNumber, locations))
    .sort((a, b) => {
      const rDiff = rank(a.status) - rank(b.status);
      if (rDiff !== 0) return rDiff;
      return b.updatedAt.localeCompare(a.updatedAt);
    });
}

export type OpnameBinStatus =
  | 'none'
  | 'uncounted'
  | 'partial'
  | 'completed'
  | 'variance';

export interface OpnameBinState {
  canonicalCode: string;
  countOrder: number;
  status: OpnameBinStatus;
  entryCount: number;
  countedCount: number;
  varianceCount: number;
  conflictCount: number;
  shortLabel: string;
}

export interface RackOpnameSummary {
  totalBinsWithEntries: number;
  uncountedBins: number;
  partialBins: number;
  completedBins: number;
  varianceBins: number;
  totalEntries: number;
  countedEntries: number;
  varianceEntries: number;
  unbinnedEntries: number;
}

function getEntryCompareQty(entry: StockCountEntry, isLocked: boolean): number {
  if (
    entry.systemQtyAtCount !== null &&
    entry.systemQtyAtCount !== undefined &&
    Number.isFinite(entry.systemQtyAtCount)
  ) {
    return entry.systemQtyAtCount;
  }
  if (isLocked && entry.liveStockAtPost !== null && Number.isFinite(entry.liveStockAtPost)) {
    return entry.liveStockAtPost;
  }
  return entry.snapshotSystemQty;
}

/**
 * Evaluate opname progress per canonical bin for a rack.
 * Legacy codes like `3-A` map cleanly to canonical bin `3A`.
 */
export function evaluateOpnameByBin(
  session: StockCountSession | null | undefined,
  rackNumber: number
): {
  byBin: Map<string, OpnameBinState>;
  summary: RackOpnameSummary;
} {
  const byBin = new Map<string, OpnameBinState>();
  const summary: RackOpnameSummary = {
    totalBinsWithEntries: 0,
    uncountedBins: 0,
    partialBins: 0,
    completedBins: 0,
    varianceBins: 0,
    totalEntries: 0,
    countedEntries: 0,
    varianceEntries: 0,
    unbinnedEntries: 0,
  };

  for (let col = 1; col <= RACK_COLS; col++) {
    for (let level = 1; level <= RACK_LEVELS; level++) {
      const canonicalCode = `${rackNumber}${getBinLetterForSlot(col, level)}`;
      byBin.set(canonicalCode, {
        canonicalCode,
        countOrder: getBinCountOrderNumber(col, level),
        status: 'none',
        entryCount: 0,
        countedCount: 0,
        varianceCount: 0,
        conflictCount: 0,
        shortLabel: '—',
      });
    }
  }

  if (!session) return { byBin, summary };
  const isLocked = session.status === 'completed' || session.status === 'cancelled';

  for (const entry of session.entries) {
    summary.totalEntries += 1;
    const isCounted = entry.physicalQty !== null && Number.isFinite(entry.physicalQty);
    if (isCounted) summary.countedEntries += 1;
    const compareQty = getEntryCompareQty(entry, isLocked);
    const hasVariance = isCounted && subQty(entry.physicalQty!, compareQty) !== 0;
    if (hasVariance) summary.varianceEntries += 1;

    const slot = parseLocationToRackSlot(entry.locationCode);
    if (!slot || slot.rackNumber !== rackNumber) {
      summary.unbinnedEntries += 1;
      continue;
    }

    const st = byBin.get(slot.canonicalCode);
    if (!st) continue;
    st.entryCount += 1;
    if (isCounted) st.countedCount += 1;
    if (hasVariance) st.varianceCount += 1;
    if (entry.hadConflict) st.conflictCount += 1;
  }

  for (const st of byBin.values()) {
    if (st.entryCount === 0) {
      st.status = 'none';
      st.shortLabel = '—';
      continue;
    }
    summary.totalBinsWithEntries += 1;
    if (st.varianceCount > 0) {
      st.status = 'variance';
      st.shortLabel =
        st.countedCount < st.entryCount
          ? `${st.countedCount}/${st.entryCount} · ${st.varianceCount} sel`
          : `${st.varianceCount} selisih`;
      summary.varianceBins += 1;
    } else if (st.countedCount === 0) {
      st.status = 'uncounted';
      st.shortLabel = `0/${st.entryCount}`;
      summary.uncountedBins += 1;
    } else if (st.countedCount < st.entryCount) {
      st.status = 'partial';
      st.shortLabel = `${st.countedCount}/${st.entryCount}`;
      summary.partialBins += 1;
    } else {
      st.status = 'completed';
      st.shortLabel = 'Selesai';
      summary.completedBins += 1;
    }
  }

  return { byBin, summary };
}

export interface RackOpnameStripBadge {
  tone: 'neutral' | 'info' | 'warning' | 'success' | 'danger';
  label: string;
}

export function evaluateRackOpnameBadge(
  summary: RackOpnameSummary
): RackOpnameStripBadge | null {
  if (summary.totalEntries === 0) return null;
  if (summary.varianceBins > 0 || summary.varianceEntries > 0) {
    return {
      tone: 'danger',
      label: `${summary.varianceEntries} selisih`,
    };
  }
  if (summary.countedEntries === summary.totalEntries) {
    return {
      tone: 'success',
      label: 'Selesai',
    };
  }
  if (summary.countedEntries > 0) {
    return {
      tone: 'warning',
      label: `${summary.countedEntries}/${summary.totalEntries}`,
    };
  }
  return {
    tone: 'info',
    label: `0/${summary.totalEntries}`,
  };
}

/**
 * Sort opname entries by rack number, then column 1 -> 5, then level 1 -> 4 (bottom -> top).
 * Non-grid codes come after grid bins in natural order.
 */
export function sortOpnameEntriesByRackOrder<
  T extends { locationCode: string; sku: string; lotNumber: string }
>(entries: T[]): T[] {
  const cmp = (a: string, b: string) =>
    a.localeCompare(b, 'id', { numeric: true, sensitivity: 'base' });
  return [...entries].sort((a, b) => {
    const sa = parseLocationToRackSlot(a.locationCode);
    const sb = parseLocationToRackSlot(b.locationCode);
    if (sa && !sb) return -1;
    if (!sa && sb) return 1;
    if (sa && sb) {
      if (sa.rackNumber !== sb.rackNumber) return sa.rackNumber - sb.rackNumber;
      if (sa.col !== sb.col) return sa.col - sb.col;
      if (sa.level !== sb.level) return sa.level - sb.level;
    } else {
      const codeDiff = cmp(a.locationCode, b.locationCode);
      if (codeDiff !== 0) return codeDiff;
    }
    const skuDiff = cmp(a.sku, b.sku);
    if (skuDiff !== 0) return skuDiff;
    return cmp(a.lotNumber, b.lotNumber);
  });
}

// ---------------------------------------------------------------------------
// Picking / Daftar Ambil (state-only, FEFO-ordered, entrance-first routing)
// ---------------------------------------------------------------------------

export interface PickListRequest {
  itemId: string;
  requestedQty: number;
}

export interface PickListStep {
  stepNumber: number;
  stopNumber: number;
  item: InventoryItem;
  batch: StockBatch;
  qty: number;
  rawLocationCode: string;
  canonicalCode: string;
  slot: ParsedRackSlot | null;
}

export interface PickRouteStop {
  stopNumber: number;
  locationKey: string;
  canonicalCode: string;
  rawLocationCodes: string[];
  slot: ParsedRackSlot | null;
  steps: PickListStep[];
}

export interface PickListShortfall {
  itemId: string;
  sku: string;
  itemName: string;
  unit: string;
  requestedQty: number;
  allocatedQty: number;
  shortfallQty: number;
  availableTotal: number;
  reason: 'missing' | 'insufficient';
}

export interface PickPlan {
  steps: PickListStep[];
  stops: PickRouteStop[];
  shortfalls: PickListShortfall[];
  stopNumbersByBin: Map<string, number[]>;
  stopNumbersByRack: Map<number, number[]>;
}

/**
 * Compare two physical location codes by aisle walking route from the entrance:
 * aisle order (7,8) -> (9) -> (5,6) -> (3,4) -> (1,2);
 * within each aisle: column 1 -> 5, then rack number ascending, then level 1 (bottom) -> 4 (top).
 * Non-grid locations (`RAK-n`, `BELUM-DIATUR`, etc.) are placed at the end.
 */
export function comparePickRoute(rawA: string, rawB: string): number {
  const a = rawA.trim().toUpperCase();
  const b = rawB.trim().toUpperCase();
  const sa = parseLocationToRackSlot(a);
  const sb = parseLocationToRackSlot(b);

  if (sa && !sb) return -1;
  if (!sa && sb) return 1;
  if (sa && sb) {
    const aisleDiff =
      getAislePickPriority(sa.rackNumber) - getAislePickPriority(sb.rackNumber);
    if (aisleDiff !== 0) return aisleDiff;
    if (sa.col !== sb.col) return sa.col - sb.col;
    if (sa.rackNumber !== sb.rackNumber) return sa.rackNumber - sb.rackNumber;
    if (sa.level !== sb.level) return sa.level - sb.level;
    return a.localeCompare(b, 'id', { numeric: true, sensitivity: 'base' });
  }
  return a.localeCompare(b, 'id', { numeric: true, sensitivity: 'base' });
}

/**
 * Build a FEFO-suggested pick plan sorted by walking route from the entrance.
 * Uses `allocateFEFO`, strictly excluding quarantine and expired batches.
 */
export function buildPickPlan(
  requests: PickListRequest[],
  items: InventoryItem[],
  batches: StockBatch[],
  todayISO: string = getTodayWIB()
): PickPlan {
  const itemMap = new Map<string, InventoryItem>();
  for (const item of items) {
    if (item.isActive) itemMap.set(item.id, item);
  }

  // Merge duplicate itemId requests cleanly using integer-scaled math
  const merged = new Map<string, number>();
  for (const req of requests) {
    const qty = roundQty(req.requestedQty);
    if (!req.itemId || qty <= 0) continue;
    merged.set(req.itemId, roundQty((merged.get(req.itemId) ?? 0) + qty));
  }

  const rawSteps: Array<{
    item: InventoryItem;
    batch: StockBatch;
    qty: number;
    rawLocationCode: string;
    canonicalCode: string;
    slot: ParsedRackSlot | null;
  }> = [];
  const shortfalls: PickListShortfall[] = [];

  for (const [itemId, requestedQty] of merged.entries()) {
    const item = itemMap.get(itemId);
    if (!item) {
      shortfalls.push({
        itemId,
        sku: itemId,
        itemName: 'Barang tidak ditemukan / nonaktif',
        unit: '',
        requestedQty,
        allocatedQty: 0,
        shortfallQty: requestedQty,
        availableTotal: 0,
        reason: 'missing',
      });
      continue;
    }

    const alloc = allocateFEFO(batches, item.id, requestedQty, todayISO);
    for (const slice of alloc.slices) {
      const rawLocationCode = (slice.batch.locationCode ?? '').trim().toUpperCase();
      const slot = parseLocationToRackSlot(rawLocationCode);
      rawSteps.push({
        item,
        batch: slice.batch,
        qty: roundQty(slice.qty),
        rawLocationCode,
        canonicalCode: slot ? slot.canonicalCode : rawLocationCode,
        slot,
      });
    }

    if (alloc.shortfall > 0) {
      shortfalls.push({
        itemId: item.id,
        sku: item.sku,
        itemName: item.name,
        unit: item.unit,
        requestedQty,
        allocatedQty: alloc.totalAllocated,
        shortfallQty: alloc.shortfall,
        availableTotal: alloc.availableTotal,
        reason: 'insufficient',
      });
    }
  }

  rawSteps.sort((a, b) => {
    const locDiff = comparePickRoute(a.rawLocationCode, b.rawLocationCode);
    if (locDiff !== 0) return locDiff;
    const expA = a.batch.expiryDate ?? '9999-12-31';
    const expB = b.batch.expiryDate ?? '9999-12-31';
    if (expA !== expB) return expA.localeCompare(expB);
    return a.item.sku.localeCompare(b.item.sku, 'id', { numeric: true });
  });

  const stops: PickRouteStop[] = [];
  const stopMap = new Map<string, PickRouteStop>();
  const steps: PickListStep[] = [];
  const stopNumbersByBin = new Map<string, number[]>();
  const stopNumbersByRack = new Map<number, number[]>();

  rawSteps.forEach((raw, idx) => {
    const locationKey = raw.slot ? raw.slot.canonicalCode : `OTHER:${raw.rawLocationCode}`;
    let stop = stopMap.get(locationKey);
    if (!stop) {
      stop = {
        stopNumber: stops.length + 1,
        locationKey,
        canonicalCode: raw.canonicalCode,
        rawLocationCodes: [],
        slot: raw.slot,
        steps: [],
      };
      stopMap.set(locationKey, stop);
      stops.push(stop);

      if (raw.slot) {
        const binArr = stopNumbersByBin.get(raw.slot.canonicalCode);
        if (binArr) binArr.push(stop.stopNumber);
        else stopNumbersByBin.set(raw.slot.canonicalCode, [stop.stopNumber]);

        const rackArr = stopNumbersByRack.get(raw.slot.rackNumber);
        if (rackArr) rackArr.push(stop.stopNumber);
        else stopNumbersByRack.set(raw.slot.rackNumber, [stop.stopNumber]);
      }
    }

    if (!stop.rawLocationCodes.includes(raw.rawLocationCode)) {
      stop.rawLocationCodes.push(raw.rawLocationCode);
    }

    const step: PickListStep = {
      stepNumber: idx + 1,
      stopNumber: stop.stopNumber,
      item: raw.item,
      batch: raw.batch,
      qty: raw.qty,
      rawLocationCode: raw.rawLocationCode,
      canonicalCode: raw.canonicalCode,
      slot: raw.slot,
    };
    stop.steps.push(step);
    steps.push(step);
  });

  return { steps, stops, shortfalls, stopNumbersByBin, stopNumbersByRack };
}
