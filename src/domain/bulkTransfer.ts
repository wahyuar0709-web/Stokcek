import { roundQty, subQty, validateQty } from './qty';
import type { InventoryItem, StockBatch } from '../types/inventory';

export interface BulkTransferCandidate {
  posId: string;
  itemId: string;
  sku: string;
  itemName: string;
  unit: string;
  allowDecimal: boolean;
  lotNumber: string;
  fromLocationCode: string;
  availableQty: number;
  status: StockBatch['status'];
  defaultLocationCode: string;
  expiryDate: string | null;
}

export interface BulkTransferCandidateFilter {
  toLocationCode: string;
  fromLocationFilter?: string;
  fromLocationCodes?: string[];
  search?: string;
}

export interface BulkTransferLineInput {
  posId: string;
  qty: number;
}

export function buildBulkTransferCandidates(
  items: InventoryItem[],
  batches: StockBatch[],
  filter: BulkTransferCandidateFilter
): BulkTransferCandidate[] {
  const destNorm = filter.toLocationCode.trim().toUpperCase();
  const fromNorm =
    filter.fromLocationFilter && filter.fromLocationFilter !== 'ALL'
      ? filter.fromLocationFilter.trim().toUpperCase()
      : '';
  const fromCodeSet =
    filter.fromLocationCodes && filter.fromLocationCodes.length > 0
      ? new Set(filter.fromLocationCodes.map((c) => c.trim().toUpperCase()).filter(Boolean))
      : null;
  const q = filter.search?.trim().toLowerCase() ?? '';

  const itemMap = new Map<string, InventoryItem>();
  for (const it of items) {
    if (it.isActive) itemMap.set(it.id, it);
  }

  const candidates: BulkTransferCandidate[] = [];
  for (const b of batches) {
    if (b.status === 'depleted' || roundQty(b.quantity) <= 0) continue;
    const item = itemMap.get(b.itemId);
    if (!item) continue;
    const locNorm = b.locationCode.trim().toUpperCase();
    if (destNorm && locNorm === destNorm) continue;
    if (fromCodeSet) {
      if (!fromCodeSet.has(locNorm)) continue;
    } else if (fromNorm && locNorm !== fromNorm) {
      continue;
    }
    if (q) {
      const hay = `${item.sku} ${item.name} ${b.lotNumber} ${b.locationCode}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }
    candidates.push({
      posId: b.id,
      itemId: item.id,
      sku: item.sku,
      itemName: item.name,
      unit: item.unit,
      allowDecimal: item.allowDecimal,
      lotNumber: b.lotNumber,
      fromLocationCode: b.locationCode,
      availableQty: roundQty(b.quantity),
      status: b.status,
      defaultLocationCode: item.defaultLocationCode,
      expiryDate: b.expiryDate ?? null,
    });
  }

  candidates.sort((a, b) => {
    const locCmp = a.fromLocationCode.localeCompare(b.fromLocationCode, 'id', {
      numeric: true,
      sensitivity: 'base',
    });
    if (locCmp !== 0) return locCmp;
    const skuCmp = a.sku.localeCompare(b.sku, 'id', {
      numeric: true,
      sensitivity: 'base',
    });
    if (skuCmp !== 0) return skuCmp;
    return a.lotNumber.localeCompare(b.lotNumber, 'id', {
      numeric: true,
      sensitivity: 'base',
    });
  });

  return candidates;
}

export function validateBulkTransferLine(
  candidate: BulkTransferCandidate,
  qty: number,
  toLocationCode: string
): string | null {
  const destNorm = toLocationCode.trim().toUpperCase();
  if (!destNorm) {
    return 'Pilih rak tujuan terlebih dahulu.';
  }
  if (candidate.fromLocationCode.trim().toUpperCase() === destNorm) {
    return `Rak asal dan tujuan sama (${destNorm}).`;
  }
  const qtyErr = validateQty(qty, candidate.allowDecimal);
  if (qtyErr) return qtyErr;
  const rounded = roundQty(qty);
  if (subQty(rounded, candidate.availableQty) > 0) {
    return `Melebihi stok di posisi ini (maks ${candidate.availableQty} ${candidate.unit}).`;
  }
  return null;
}

/**
 * Menentukan apakah Rak Default barang disarankan ikut dipindahkan ke `toLocationCode`
 * setelah seluruh baris terpilih untuk barang tersebut selesai dipindah.
 *
 * Bernilai `true` hanya bila:
 * - `toLocationCode` berbeda dari `defaultLocationCode` barang
 * - Tidak ada lagi sisa stok (aktif/karantina) di luar `toLocationCode` setelah perpindahan
 */
export function shouldAutoSyncDefaultLocation(
  item: Pick<InventoryItem, 'id' | 'defaultLocationCode'>,
  allBatches: StockBatch[],
  selectedLinesByPosId: Map<string, number>,
  toLocationCode: string
): boolean {
  const destNorm = toLocationCode.trim().toUpperCase();
  if (!destNorm) return false;
  if (item.defaultLocationCode.trim().toUpperCase() === destNorm) return false;

  const itemPositions = allBatches.filter(
    (b) => b.itemId === item.id && b.status !== 'depleted' && roundQty(b.quantity) > 0
  );
  if (itemPositions.length === 0) return false;

  let movedAny = false;
  for (const pos of itemPositions) {
    const posLoc = pos.locationCode.trim().toUpperCase();
    if (posLoc === destNorm) continue;

    const plannedQty = selectedLinesByPosId.get(pos.id);
    if (plannedQty === undefined) {
      // Masih ada posisi lain di luar rak tujuan yang tidak ikut dipindah
      return false;
    }
    const remaining = subQty(roundQty(pos.quantity), roundQty(plannedQty));
    if (remaining > 0) {
      // Pindah sebagian — masih ada sisa stok di rak asal
      return false;
    }
    movedAny = true;
  }

  return movedAny;
}

export function buildBulkTransferIdempotencyKey(batchId: string, index: number): string {
  const cleanBatch = batchId.replace(/[^A-Z0-9]/gi, '').toUpperCase().slice(0, 12) || 'BATCH';
  const seq = String(index + 1).padStart(3, '0');
  return `BTR-${cleanBatch}-${seq}`;
}
