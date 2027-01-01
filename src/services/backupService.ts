import type { AuthUser, WarehouseDatabase } from '../types/inventory';
import {
  mapBatch,
  mapItem,
  mapLocation,
  mapPurchaseRequest,
  mapSettings,
  mapStockCounts,
  mapTransaction,
  type BatchRow,
  type ItemPriceRow,
  type ItemRow,
  type LocationRow,
  type PrPriceRow,
  type PurchaseRequestRow,
  type SettingsRow,
  type StockCountEntryRow,
  type StockCountRow,
  type TransactionRow,
} from './mappers';
import { getSupabaseClient } from './supabase';

const CHUNK_SIZE = 500;

export interface BackupImportCounts {
  locations: number;
  items: number;
  batches: number;
  purchaseRequests: number;
  transactions: number;
  stockCounts: number;
}

export interface MediaBackupCounts {
  total: number;
  item: number;
  receipt: number;
}

export async function countMediaForBackup(): Promise<MediaBackupCounts> {
  const supabase = getSupabaseClient();
  const [itemRes, receiptRes] = await Promise.all([
    supabase
      .from('media')
      .select('id', { count: 'exact', head: true })
      .eq('entity_type', 'item'),
    supabase
      .from('media')
      .select('id', { count: 'exact', head: true })
      .eq('entity_type', 'receipt'),
  ]);
  if (itemRes.error) {
    throw new Error(itemRes.error.message || 'Gagal menghitung foto barang.');
  }
  if (receiptRes.error) {
    throw new Error(receiptRes.error.message || 'Gagal menghitung foto nota/surat jalan.');
  }
  const item = itemRes.count ?? 0;
  const receipt = receiptRes.count ?? 0;
  return { total: item + receipt, item, receipt };
}

async function fetchAllChunks<T>(
  fetchRange: (
    from: number,
    to: number
  ) => PromiseLike<{ data: T[] | null; error: { message?: string } | null }>,
  fallbackError: string
): Promise<T[]> {
  const rows: T[] = [];
  let from = 0;

  while (true) {
    const to = from + CHUNK_SIZE - 1;
    const { data, error } = await fetchRange(from, to);
    if (error) {
      throw new Error(error.message || fallbackError);
    }
    const page = data ?? [];
    rows.push(...page);
    if (page.length < CHUNK_SIZE) break;
    from += CHUNK_SIZE;
  }

  return rows;
}

export async function exportBackupJSON(user: AuthUser): Promise<{
  filename: string;
  counts: BackupImportCounts;
  excludedPhotos: MediaBackupCounts | null;
}> {
  if (user.role !== 'admin') {
    throw new Error('Ekspor backup JSON hanya diizinkan untuk peran Admin.');
  }

  const supabase = getSupabaseClient();

  const [
    settingsRes,
    locationRows,
    itemRows,
    itemPriceRows,
    batchRows,
    prRows,
    prPriceRows,
    txRows,
    sessionRows,
    entryRows,
    excludedPhotos,
  ] = await Promise.all([
    supabase.from('settings').select('*').eq('id', 1).maybeSingle(),
    fetchAllChunks<LocationRow>(
      (from, to) => supabase.from('locations').select('*').order('code', { ascending: true }).range(from, to),
      'Gagal mengekspor master lokasi.'
    ),
    fetchAllChunks<ItemRow>(
      (from, to) => supabase.from('items').select('*').order('id', { ascending: true }).range(from, to),
      'Gagal mengekspor master barang.'
    ),
    fetchAllChunks<ItemPriceRow>(
      (from, to) => supabase.from('item_prices').select('item_id, unit_cost').order('item_id', { ascending: true }).range(from, to),
      'Gagal mengekspor harga barang.'
    ),
    fetchAllChunks<BatchRow>(
      (from, to) => supabase.from('batches').select('*').order('id', { ascending: true }).range(from, to),
      'Gagal mengekspor posisi batch.'
    ),
    fetchAllChunks<PurchaseRequestRow>(
      (from, to) => supabase.from('purchase_requests').select('*').order('created_at', { ascending: true }).order('id', { ascending: true }).range(from, to),
      'Gagal mengekspor Purchase Request.'
    ),
    fetchAllChunks<PrPriceRow>(
      (from, to) => supabase.from('pr_prices').select('pr_id, estimated_cost').order('pr_id', { ascending: true }).range(from, to),
      'Gagal mengekspor estimasi biaya PR.'
    ),
    fetchAllChunks<TransactionRow>(
      (from, to) => supabase.from('transactions').select('*').order('created_at', { ascending: true }).order('id', { ascending: true }).range(from, to),
      'Gagal mengekspor riwayat transaksi.'
    ),
    fetchAllChunks<StockCountRow>(
      (from, to) => supabase.from('stock_counts').select('*').order('created_at', { ascending: true }).order('id', { ascending: true }).range(from, to),
      'Gagal mengekspor sesi opname.'
    ),
    fetchAllChunks<StockCountEntryRow>(
      (from, to) => supabase.from('stock_count_entries').select('*').order('id', { ascending: true }).range(from, to),
      'Gagal mengekspor rincian opname.'
    ),
    countMediaForBackup().catch(() => null),
  ]);

  if (settingsRes.error) {
    throw new Error(settingsRes.error.message || 'Gagal mengekspor pengaturan gudang.');
  }

  const itemPriceMap = new Map<string, number>();
  for (const p of itemPriceRows) {
    const num = Number(p.unit_cost ?? 0);
    itemPriceMap.set(p.item_id, Number.isFinite(num) ? Math.round(num * 100) / 100 : 0);
  }

  const prPriceMap = new Map<string, number>();
  for (const p of prPriceRows) {
    const num = Number(p.estimated_cost ?? 0);
    prPriceMap.set(p.pr_id, Number.isFinite(num) ? Math.round(num * 100) / 100 : 0);
  }

  const backup: WarehouseDatabase = {
    schemaVersion: 1,
    settings: mapSettings((settingsRes.data ?? null) as SettingsRow | null, user),
    locations: locationRows.map(mapLocation),
    items: itemRows.map((r) => mapItem(r, itemPriceMap)),
    batches: batchRows.map(mapBatch),
    transactions: txRows.map((r) => mapTransaction(r)),
    stockCounts: mapStockCounts(sessionRows, entryRows),
    purchaseRequests: prRows.map((r) => mapPurchaseRequest(r, prPriceMap)),
  };

  const today = new Date().toISOString().slice(0, 10);
  const filename = `stokcek-backup-${today}.json`;
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);

  return {
    filename,
    counts: {
      locations: backup.locations.length,
      items: backup.items.length,
      batches: backup.batches.length,
      purchaseRequests: backup.purchaseRequests.length,
      transactions: backup.transactions.length,
      stockCounts: backup.stockCounts.length,
    },
    excludedPhotos,
  };
}

export async function importBackupJSON(
  user: AuthUser,
  rawJson: string
): Promise<BackupImportCounts> {
  if (user.role !== 'admin') {
    throw new Error('Impor backup JSON hanya diizinkan untuk peran Admin.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error('File tidak dapat dibaca sebagai JSON yang valid.');
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Format file backup JSON tidak valid.');
  }

  const obj = parsed as Record<string, unknown>;
  if (obj.schemaVersion !== 1) {
    throw new Error('Versi skema backup tidak didukung (wajib schemaVersion: 1).');
  }

  const requiredArrays = [
    'locations',
    'items',
    'batches',
    'transactions',
    'stockCounts',
    'purchaseRequests',
  ];
  for (const key of requiredArrays) {
    if (!Array.isArray(obj[key])) {
      throw new Error(`Bagian "${key}" pada file backup wajib berupa array.`);
    }
  }

  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('rpc_import_backup', {
    p_backup: obj,
  });

  if (error) {
    const code = (error as { code?: string }).code;
    const msg = error.message || '';
    if (
      code === 'PGRST202' ||
      code === '42883' ||
      msg.toLowerCase().includes('could not find the function')
    ) {
      throw new Error(
        'Fungsi impor backup server (supabase/migrations/004_backup_rpc.sql) belum dijalankan di Supabase SQL Editor.'
      );
    }
    throw new Error(msg || 'Gagal mengimpor backup JSON.');
  }

  const res = (data ?? {}) as Record<string, unknown>;
  return {
    locations: Number(res.locations ?? 0),
    items: Number(res.items ?? 0),
    batches: Number(res.batches ?? 0),
    purchaseRequests: Number(res.purchase_requests ?? 0),
    transactions: Number(res.transactions ?? 0),
    stockCounts: Number(res.stock_counts ?? 0),
  };
}

export const backupService = {
  countMediaForBackup,
  exportBackupJSON,
  importBackupJSON,
};
