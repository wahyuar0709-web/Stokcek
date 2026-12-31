import { classifyExpiry } from './dates';
import type { RackSlotBucket } from './rackMap';
import type { InventoryItem, StockBatch } from '../types/inventory';

export type RackMapLayerMode =
  | 'fill'
  | 'low_stock'
  | 'expiry'
  | 'idle_90d'
  | 'fast_30d';

export const RACK_MAP_LAYER_STORAGE_KEY = 'stokcek_rack_map_layer';

export const RACK_MAP_LAYER_MODES: readonly RackMapLayerMode[] = [
  'fill',
  'low_stock',
  'expiry',
  'idle_90d',
  'fast_30d',
] as const;

export const RACK_MAP_LAYER_LABELS: Record<RackMapLayerMode, string> = {
  fill: 'Isi',
  low_stock: 'Stok Menipis',
  expiry: 'Kedaluwarsa/Karantina',
  idle_90d: 'Tidak Bergerak',
  fast_30d: 'Sering Keluar',
};

export const RACK_MAP_FAST_OUT_HIGH_THRESHOLD = 5;

export function isValidRackMapLayerMode(value: unknown): value is RackMapLayerMode {
  return (
    typeof value === 'string' &&
    (RACK_MAP_LAYER_MODES as readonly string[]).includes(value)
  );
}

export function loadSavedRackMapLayerMode(): RackMapLayerMode {
  try {
    if (typeof window === 'undefined') return 'fill';
    const raw = window.localStorage.getItem(RACK_MAP_LAYER_STORAGE_KEY);
    return isValidRackMapLayerMode(raw) ? raw : 'fill';
  } catch {
    return 'fill';
  }
}

export function saveRackMapLayerMode(mode: RackMapLayerMode): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(RACK_MAP_LAYER_STORAGE_KEY, mode);
  } catch {
    // Ignore storage quota or privacy mode errors
  }
}

export interface OutActivityRow {
  itemId: string;
  createdAt: string;
}

export interface OutActivityStats {
  outCount90dByItem: Map<string, number>;
  outCount30dByItem: Map<string, number>;
}

/**
 * Compute per-item OUT transaction counts for the 90-day and 30-day windows
 * based on WIB calendar date boundaries.
 */
export function computeOutActivityStats(
  rows: OutActivityRow[],
  since90dISO: string,
  since30dISO: string
): OutActivityStats {
  const outCount90dByItem = new Map<string, number>();
  const outCount30dByItem = new Map<string, number>();
  const cutoff90Ms = Date.parse(`${since90dISO}T00:00:00+07:00`);
  const cutoff30Ms = Date.parse(`${since30dISO}T00:00:00+07:00`);

  for (const row of rows) {
    if (!row.itemId) continue;
    const ms = Date.parse(row.createdAt);
    if (!Number.isFinite(ms)) continue;
    if (ms >= cutoff90Ms) {
      outCount90dByItem.set(row.itemId, (outCount90dByItem.get(row.itemId) ?? 0) + 1);
    }
    if (ms >= cutoff30Ms) {
      outCount30dByItem.set(row.itemId, (outCount30dByItem.get(row.itemId) ?? 0) + 1);
    }
  }

  return { outCount90dByItem, outCount30dByItem };
}

/**
 * Matches the actual InventoryView rule (`StatusIndicators.tsx#getItemStockState`):
 * `out` when `currentStock <= 0`, `low` when `currentStock <= reorderPoint`, else `safe`.
 */
export function getStockLevelState(
  item: Pick<InventoryItem, 'currentStock' | 'reorderPoint'>
): 'out' | 'low' | 'safe' {
  if (item.currentStock <= 0) return 'out';
  if (item.currentStock <= item.reorderPoint) return 'low';
  return 'safe';
}

export type BinLayerTone =
  | 'empty'
  | 'neutral'
  | 'danger'
  | 'warning'
  | 'info'
  | 'success'
  | 'primary';

export type BinLayerIconKind =
  | 'none'
  | 'x_circle'
  | 'alert_triangle'
  | 'shield_alert'
  | 'clock'
  | 'pause_circle'
  | 'flame'
  | 'trending_up'
  | 'check_circle';

export interface BinLayerState {
  tone: BinLayerTone;
  icon: BinLayerIconKind;
  shortLabel: string;
  count: number;
  outCount: number;
  expiredCount: number;
  quarantineCount: number;
  expiringCount: number;
  lowStockCount: number;
  outOfStockCount: number;
  idleCount: number;
}

export function evaluateBinLayerState(params: {
  bucket: RackSlotBucket | undefined;
  binPositions: StockBatch[];
  mode: RackMapLayerMode;
  todayISO: string;
  warnDays: number;
  cautionDays: number;
  activityStats: OutActivityStats | null;
  activityComplete: boolean;
}): BinLayerState {
  const {
    bucket,
    binPositions,
    mode,
    todayISO,
    warnDays,
    cautionDays,
    activityStats,
    activityComplete,
  } = params;

  const base: BinLayerState = {
    tone: !bucket || bucket.totalSku === 0 ? 'empty' : 'neutral',
    icon: 'none',
    shortLabel: bucket && bucket.totalSku > 0 ? `${bucket.totalSku} SKU` : 'Kosong',
    count: bucket?.totalSku ?? 0,
    outCount: 0,
    expiredCount: 0,
    quarantineCount: 0,
    expiringCount: 0,
    lowStockCount: 0,
    outOfStockCount: 0,
    idleCount: 0,
  };

  if (!bucket || bucket.totalSku === 0 || mode === 'fill') {
    return base;
  }

  if (mode === 'low_stock') {
    let outOfStockCount = 0;
    let lowStockCount = 0;
    for (const entry of bucket.entries) {
      const st = getStockLevelState(entry.item);
      if (st === 'out') outOfStockCount += 1;
      else if (st === 'low') lowStockCount += 1;
    }
    base.outOfStockCount = outOfStockCount;
    base.lowStockCount = lowStockCount;
    if (outOfStockCount > 0) {
      return {
        ...base,
        tone: 'danger',
        icon: 'x_circle',
        shortLabel: `${outOfStockCount} habis`,
      };
    }
    if (lowStockCount > 0) {
      return {
        ...base,
        tone: 'warning',
        icon: 'alert_triangle',
        shortLabel: `${lowStockCount} ROP`,
      };
    }
    return {
      ...base,
      tone: 'success',
      icon: 'check_circle',
      shortLabel: 'Aman',
    };
  }

  if (mode === 'expiry') {
    let expiredCount = 0;
    let quarantineCount = 0;
    let criticalCount = 0;
    let warningCount = 0;
    for (const b of binPositions) {
      if (b.status === 'quarantine') {
        quarantineCount += 1;
        continue;
      }
      if (!b.expiryDate) continue;
      const exp = classifyExpiry(b.expiryDate, warnDays, cautionDays, todayISO);
      if (exp.status === 'expired') expiredCount += 1;
      else if (exp.status === 'critical') criticalCount += 1;
      else if (exp.status === 'warning') warningCount += 1;
    }
    base.expiredCount = expiredCount;
    base.quarantineCount = quarantineCount;
    base.expiringCount = criticalCount + warningCount;

    if (expiredCount > 0) {
      return {
        ...base,
        tone: 'danger',
        icon: 'x_circle',
        shortLabel: `${expiredCount} ED`,
      };
    }
    if (quarantineCount > 0) {
      return {
        ...base,
        tone: 'warning',
        icon: 'shield_alert',
        shortLabel: `${quarantineCount} krn`,
      };
    }
    if (criticalCount > 0) {
      return {
        ...base,
        tone: 'warning',
        icon: 'clock',
        shortLabel: `≤${warnDays}h`,
      };
    }
    if (warningCount > 0) {
      return {
        ...base,
        tone: 'info',
        icon: 'clock',
        shortLabel: `≤${cautionDays}h`,
      };
    }
    return {
      ...base,
      tone: 'neutral',
      icon: 'none',
      shortLabel: `${bucket.totalSku} SKU`,
    };
  }

  // Activity-based modes require complete transaction data; otherwise remain neutral
  if (!activityComplete || !activityStats) {
    return base;
  }

  if (mode === 'idle_90d') {
    let idleCount = 0;
    for (const entry of bucket.entries) {
      const cnt = activityStats.outCount90dByItem.get(entry.item.id) ?? 0;
      if (cnt === 0) idleCount += 1;
    }
    base.idleCount = idleCount;
    if (idleCount > 0) {
      return {
        ...base,
        tone: 'info',
        icon: 'pause_circle',
        shortLabel: `${idleCount} diam`,
      };
    }
    return {
      ...base,
      tone: 'success',
      icon: 'check_circle',
      shortLabel: 'Aktif',
    };
  }

  if (mode === 'fast_30d') {
    let maxItemOut = 0;
    let totalOut = 0;
    for (const entry of bucket.entries) {
      const cnt = activityStats.outCount30dByItem.get(entry.item.id) ?? 0;
      if (cnt > maxItemOut) maxItemOut = cnt;
      totalOut += cnt;
    }
    base.outCount = totalOut;
    if (maxItemOut >= RACK_MAP_FAST_OUT_HIGH_THRESHOLD) {
      return {
        ...base,
        tone: 'success',
        icon: 'flame',
        shortLabel: `${totalOut}×`,
      };
    }
    if (totalOut > 0) {
      return {
        ...base,
        tone: 'primary',
        icon: 'trending_up',
        shortLabel: `${totalOut}×`,
      };
    }
    return {
      ...base,
      tone: 'neutral',
      icon: 'none',
      shortLabel: '0×',
    };
  }

  return base;
}

export interface RackLayerBadge {
  tone: BinLayerTone;
  icon: BinLayerIconKind;
  label: string;
}

export function evaluateRackLayerBadge(
  slotStates: BinLayerState[],
  mode: RackMapLayerMode,
  activityComplete: boolean
): RackLayerBadge | null {
  if (mode === 'fill') return null;

  if (mode === 'low_stock') {
    const outSum = slotStates.reduce((s, st) => s + st.outOfStockCount, 0);
    const lowSum = slotStates.reduce((s, st) => s + st.lowStockCount, 0);
    if (outSum > 0) {
      return { tone: 'danger', icon: 'x_circle', label: `${outSum + lowSum} habis/ROP` };
    }
    if (lowSum > 0) {
      return { tone: 'warning', icon: 'alert_triangle', label: `${lowSum} ROP` };
    }
    return null;
  }

  if (mode === 'expiry') {
    const expiredBins = slotStates.filter((st) => st.expiredCount > 0).length;
    const krnBins = slotStates.filter((st) => st.quarantineCount > 0).length;
    const expBins = slotStates.filter((st) => st.expiringCount > 0).length;
    if (expiredBins > 0) {
      return { tone: 'danger', icon: 'x_circle', label: `${expiredBins} bin ED` };
    }
    if (krnBins > 0) {
      return { tone: 'warning', icon: 'shield_alert', label: `${krnBins} bin krn` };
    }
    if (expBins > 0) {
      return { tone: 'warning', icon: 'clock', label: `${expBins} segera ED` };
    }
    return null;
  }

  if (!activityComplete) return null;

  if (mode === 'idle_90d') {
    const idleBins = slotStates.filter((st) => st.idleCount > 0).length;
    if (idleBins > 0) {
      return { tone: 'info', icon: 'pause_circle', label: `${idleBins} bin diam` };
    }
    return null;
  }

  if (mode === 'fast_30d') {
    const maxBinOut = slotStates.reduce((m, st) => Math.max(m, st.outCount), 0);
    if (maxBinOut === 0) return null;
    const isHigh = slotStates.some((st) => st.tone === 'success');
    return {
      tone: isHigh ? 'success' : 'primary',
      icon: isHigh ? 'flame' : 'trending_up',
      label: `maks ${maxBinOut}×`,
    };
  }

  return null;
}
