import type {
  InventoryItem,
  StockBatch,
  WarehouseLocation,
} from '../types/inventory';
import { roundQty } from './qty';

export interface RackManifestItem {
  itemId: string;
  sku: string;
  name: string;
  specification: string;
  unit: string;
  qtyInRack: number;
  quarantineQty: number;
}

export interface RackManifest {
  locationCode: string;
  zone: string;
  rack: string;
  bin: string;
  description: string;
  items: RackManifestItem[];
}

export interface BuildRackManifestOptions {
  onlyLowQty?: boolean; // qtyInRack <= 1
  includeZeroDefault?: boolean;
  locationCodes?: string[];
}

/**
 * Group inventory items by actual physical rack/bin positions in `batches`
 * (Invariant #1: unified position model keyed by itemId + lotNumber + locationCode).
 */
export function buildRackManifests(
  items: InventoryItem[],
  batches: StockBatch[],
  locations: WarehouseLocation[],
  options: BuildRackManifestOptions = {}
): RackManifest[] {
  const { onlyLowQty = false, includeZeroDefault = false, locationCodes } = options;
  const activeItemsById = new Map<string, InventoryItem>();
  for (const item of items) {
    if (item.isActive) activeItemsById.set(item.id, item);
  }

  const locMetaByCode = new Map(locations.map((l) => [l.code, l]));
  const allowedSet =
    locationCodes && locationCodes.length > 0 ? new Set(locationCodes) : null;

  // Map<locationCode, Map<itemId, { activeQty, quarantineQty }>>
  const byRack = new Map<string, Map<string, { qty: number; quarantineQty: number }>>();

  const ensureSlot = (locCode: string, itemId: string) => {
    let rackMap = byRack.get(locCode);
    if (!rackMap) {
      rackMap = new Map();
      byRack.set(locCode, rackMap);
    }
    let entry = rackMap.get(itemId);
    if (!entry) {
      entry = { qty: 0, quarantineQty: 0 };
      rackMap.set(itemId, entry);
    }
    return entry;
  };

  for (const batch of batches) {
    if (batch.status === 'depleted' || batch.quantity <= 0) continue;
    if (!activeItemsById.has(batch.itemId)) continue;
    const locCode = (batch.locationCode || '').trim();
    if (!locCode) continue;
    if (allowedSet && !allowedSet.has(locCode)) continue;

    const slot = ensureSlot(locCode, batch.itemId);
    slot.qty = roundQty(slot.qty + batch.quantity);
    if (batch.status === 'quarantine') {
      slot.quarantineQty = roundQty(slot.quarantineQty + batch.quantity);
    }
  }

  if (includeZeroDefault) {
    for (const item of activeItemsById.values()) {
      const defCode = (item.defaultLocationCode || '').trim();
      if (!defCode) continue;
      if (allowedSet && !allowedSet.has(defCode)) continue;
      ensureSlot(defCode, item.id);
    }
  }

  // Ensure explicitly selected locations are preserved even if empty
  const orderedCodes = Array.from(byRack.keys()).sort((a, b) =>
    a.localeCompare(b, 'id', { numeric: true })
  );

  const manifests: RackManifest[] = [];
  for (const locCode of orderedCodes) {
    const rackMap = byRack.get(locCode)!;
    const rows: RackManifestItem[] = [];

    for (const [itemId, totals] of rackMap.entries()) {
      const item = activeItemsById.get(itemId);
      if (!item) continue;
      if (totals.qty <= 0 && !includeZeroDefault) continue;
      if (onlyLowQty && totals.qty > 1) continue;

      rows.push({
        itemId: item.id,
        sku: item.sku,
        name: item.name,
        specification: item.specification ?? '',
        unit: item.unit,
        qtyInRack: totals.qty,
        quarantineQty: totals.quarantineQty,
      });
    }

    if (rows.length === 0) continue;

    rows.sort((a, b) => a.sku.localeCompare(b.sku, 'id', { numeric: true }));
    const meta = locMetaByCode.get(locCode);
    manifests.push({
      locationCode: locCode,
      zone: meta?.zone ?? '',
      rack: meta?.rack ?? '',
      bin: meta?.bin ?? '',
      description: meta?.description ?? '',
      items: rows,
    });
  }

  return manifests;
}
