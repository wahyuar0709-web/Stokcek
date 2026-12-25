import type { InventoryTransaction, StockBatch } from '../types/inventory';
import { getDateKeyWIB, getTodayWIB } from './dates';
import { addQty, roundQty, subQty } from './qty';

export function sortPositionsFEFO(positions: StockBatch[]): StockBatch[] {
  return [...positions].sort((a, b) => {
    const aHasExp = a.expiryDate !== null;
    const bHasExp = b.expiryDate !== null;
    if (aHasExp && !bHasExp) return -1;
    if (!aHasExp && bHasExp) return 1;
    if (a.expiryDate && b.expiryDate && a.expiryDate !== b.expiryDate) {
      return a.expiryDate.localeCompare(b.expiryDate);
    }
    if (a.receivedAt !== b.receivedAt) {
      return a.receivedAt.localeCompare(b.receivedAt);
    }
    if (a.lotNumber !== b.lotNumber) {
      return a.lotNumber.localeCompare(b.lotNumber);
    }
    return a.locationCode.localeCompare(b.locationCode);
  });
}

export function isPositionExpired(
  batch: StockBatch,
  todayISO: string = getTodayWIB()
): boolean {
  return batch.expiryDate !== null && batch.expiryDate < todayISO;
}

export function getPickablePositionsFEFO(
  batches: StockBatch[],
  itemId: string,
  todayISO: string = getTodayWIB()
): StockBatch[] {
  const filtered = batches.filter(
    (b) =>
      b.itemId === itemId &&
      b.status === 'active' &&
      b.quantity > 0 &&
      !isPositionExpired(b, todayISO)
  );
  return sortPositionsFEFO(filtered);
}

export interface FefoAllocationSlice {
  batch: StockBatch;
  qty: number;
}

export interface FefoAllocationResult {
  slices: FefoAllocationSlice[];
  totalAllocated: number;
  shortfall: number;
  availableTotal: number;
}

export function allocateFEFO(
  batches: StockBatch[],
  itemId: string,
  requestedQty: number,
  todayISO: string = getTodayWIB()
): FefoAllocationResult {
  const pickable = getPickablePositionsFEFO(batches, itemId, todayISO);
  const availableTotal = pickable.reduce((sum, b) => addQty(sum, b.quantity), 0);
  let remaining = roundQty(requestedQty);
  const slices: FefoAllocationSlice[] = [];

  for (const batch of pickable) {
    if (remaining <= 0) break;
    const take = Math.min(remaining, batch.quantity);
    if (take > 0) {
      slices.push({ batch, qty: roundQty(take) });
      remaining = subQty(remaining, take);
    }
  }

  return {
    slices,
    totalAllocated: subQty(roundQty(requestedQty), Math.max(0, remaining)),
    shortfall: Math.max(0, roundQty(remaining)),
    availableTotal,
  };
}

export interface StockCardSummary {
  openingBalance: number;
  rows: InventoryTransaction[];
  totalIn: number;
  totalOut: number;
  totalAdjustNet: number;
  closingBalance: number;
}

function orderSameTimestampGroup(
  group: InventoryTransaction[],
  prevBalance: number | null
): InventoryTransaction[] {
  if (group.length <= 1) return group;

  const remaining = [...group].sort((a, b) => a.id.localeCompare(b.id));
  const ordered: InventoryTransaction[] = [];
  let expectedBefore = prevBalance !== null ? roundQty(prevBalance) : null;

  if (expectedBefore === null) {
    // Pick a start node whose balanceBefore is not produced as another node's balanceAfter
    const afterCounts = new Map<number, number>();
    for (const tx of remaining) {
      const key = roundQty(tx.balanceAfter);
      afterCounts.set(key, (afterCounts.get(key) ?? 0) + 1);
    }
    const startIdx = remaining.findIndex((tx) => {
      const before = roundQty(tx.balanceBefore);
      const after = roundQty(tx.balanceAfter);
      const count = afterCounts.get(before) ?? 0;
      const otherCount = before === after ? count - 1 : count;
      return otherCount === 0;
    });
    if (startIdx >= 0) {
      const [first] = remaining.splice(startIdx, 1);
      ordered.push(first);
      expectedBefore = roundQty(first.balanceAfter);
    }
  }

  while (remaining.length > 0) {
    let nextIdx = -1;
    if (expectedBefore !== null) {
      // Prefer zero-delta transactions (TRANSFER/QUARANTINE) first so they don't get pushed after a balance-changing tx
      nextIdx = remaining.findIndex(
        (tx) =>
          roundQty(tx.balanceBefore) === expectedBefore && roundQty(tx.signedDelta) === 0
      );
      if (nextIdx === -1) {
        nextIdx = remaining.findIndex((tx) => roundQty(tx.balanceBefore) === expectedBefore);
      }
    }
    if (nextIdx === -1) {
      nextIdx = 0;
    }
    const [next] = remaining.splice(nextIdx, 1);
    ordered.push(next);
    expectedBefore = roundQty(next.balanceAfter);
  }

  return ordered;
}

export function calculateStockCard(
  transactions: InventoryTransaction[],
  itemId: string,
  startDate: string,
  endDate: string
): StockCardSummary {
  const sortedByTime = transactions
    .filter((tx) => tx.itemId === itemId)
    .sort((a, b) => {
      if (a.createdAt !== b.createdAt) return a.createdAt.localeCompare(b.createdAt);
      return a.id.localeCompare(b.id);
    });

  const itemTxs: InventoryTransaction[] = [];
  let prevBalance: number | null = null;
  let i = 0;
  while (i < sortedByTime.length) {
    let j = i + 1;
    while (j < sortedByTime.length && sortedByTime[j].createdAt === sortedByTime[i].createdAt) {
      j++;
    }
    const orderedGroup = orderSameTimestampGroup(sortedByTime.slice(i, j), prevBalance);
    for (const tx of orderedGroup) {
      itemTxs.push(tx);
    }
    prevBalance = orderedGroup[orderedGroup.length - 1].balanceAfter;
    i = j;
  }

  let openingBalance = 0;
  const rows: InventoryTransaction[] = [];
  let totalIn = 0;
  let totalOut = 0;
  let totalAdjustNet = 0;

  for (const tx of itemTxs) {
    const dayKey = getDateKeyWIB(tx.createdAt);
    if (dayKey < startDate) {
      openingBalance = tx.balanceAfter;
      continue;
    }
    if (dayKey > endDate) {
      continue;
    }
    rows.push(tx);
    if (tx.type === 'IN') totalIn = addQty(totalIn, tx.qty);
    else if (tx.type === 'OUT') totalOut = addQty(totalOut, tx.qty);
    else if (tx.type === 'ADJUST') totalAdjustNet = addQty(totalAdjustNet, tx.signedDelta);
  }

  const closingBalance =
    rows.length > 0 ? rows[rows.length - 1].balanceAfter : openingBalance;

  return {
    openingBalance: roundQty(openingBalance),
    rows,
    totalIn,
    totalOut,
    totalAdjustNet,
    closingBalance: roundQty(closingBalance),
  };
}
