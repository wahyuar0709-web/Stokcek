import { calculateStockCard, type StockCardSummary } from '../domain/fefo';
import type {
  AuthUser,
  InventoryTransaction,
  TransactionType,
  WarehouseDatabase,
} from '../types/inventory';
import { createSeedDatabase } from './seed';

export function isQaDemoEnabled(): boolean {
  const flag = (import.meta.env.VITE_ENABLE_QA_DEMO as string | undefined)
    ?.trim()
    .toLowerCase();
  if (flag === 'true' || flag === '1') return true;
  if (flag === 'false' || flag === '0') return false;
  return Boolean(import.meta.env.DEV);
}

export function createQaDemoUser(): AuthUser {
  const now = new Date().toISOString();
  return {
    id: 'qa-demo-viewer',
    username: 'qa-viewer',
    displayName: 'Audit QA (Demo)',
    role: 'viewer',
    isActive: true,
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Generates an in-memory, synthetic, read-only warehouse snapshot for QA audit.
 * All cost/price fields and private media references are stripped so zero
 * sensitive information or Supabase Storage calls occur during demo mode.
 */
export function createQaDemoDatabase(): WarehouseDatabase {
  const seed = createSeedDatabase();
  return {
    ...seed,
    settings: {
      ...seed.settings,
      activeRole: 'viewer',
      activeOperatorName: 'Audit QA (Demo)',
    },
    items: seed.items.map((item) => ({
      ...item,
      unitCost: 0,
      photoId: null,
    })),
    transactions: seed.transactions.map((tx) => ({
      ...tx,
      attachmentIds: [],
    })),
    purchaseRequests: seed.purchaseRequests.map((pr) => ({
      ...pr,
      estimatedCost: 0,
    })),
    media: [],
  };
}

export function filterQaDemoTransactions(
  allTransactions: InventoryTransaction[],
  page: number,
  pageSize: number,
  typeFilter: 'all' | TransactionType,
  search: string,
  extra?: { dateFrom?: string; dateTo?: string; department?: string }
): { rows: InventoryTransaction[]; page: number; totalCount: number } {
  const q = search.trim().toLowerCase();
  const dept = (extra?.department ?? '').trim().toLowerCase();
  const dateFrom = extra?.dateFrom ?? '';
  const dateTo = extra?.dateTo ?? '';
  const toWibDate = (iso: string) => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jakarta',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(d);
  };
  const filtered = allTransactions.filter((tx) => {
    if (typeFilter !== 'all' && tx.type !== typeFilter) return false;
    if (dept && !(tx.counterparty || '').toLowerCase().includes(dept)) return false;
    if (dateFrom || dateTo) {
      const txDay = toWibDate(tx.createdAt);
      if (dateFrom && txDay < dateFrom) return false;
      if (dateTo && txDay > dateTo) return false;
    }
    if (!q) return true;
    return [
      tx.sku,
      tx.itemName,
      tx.lotNumber,
      tx.referenceDoc,
      tx.counterparty,
      tx.reason,
      tx.notes,
      tx.actorName,
      tx.fromLocation ?? '',
      tx.toLocation ?? '',
    ]
      .join(' ')
      .toLowerCase()
      .includes(q);
  });

  const totalCount = filtered.length;
  const maxPage = Math.max(1, Math.ceil(totalCount / pageSize));
  const safePage = Math.min(Math.max(1, page), maxPage);
  const start = (safePage - 1) * pageSize;
  return {
    rows: filtered.slice(start, start + pageSize),
    page: safePage,
    totalCount,
  };
}

export function calculateQaDemoStockCard(
  db: WarehouseDatabase,
  itemId: string,
  startDate: string,
  endDate: string
): StockCardSummary {
  return calculateStockCard(db.transactions, itemId, startDate, endDate);
}
