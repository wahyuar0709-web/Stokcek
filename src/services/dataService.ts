import type { StockCardSummary } from '../domain/fefo';
import { roundQty } from '../domain/qty';
import type {
  AuthUser,
  InventoryItem,
  InventoryTransaction,
  PurchaseRequest,
  StockBatch,
  TransactionType,
  WarehouseDatabase,
} from '../types/inventory';
import {
  mapBatch,
  mapDashboardSummary,
  mapItem,
  mapLocation,
  mapMedia,
  mapPurchaseRequest,
  mapSettings,
  mapStockCounts,
  mapTransaction,
  type BatchRow,
  type DashboardSummary,
  type ItemPriceRow,
  type ItemRow,
  type LocationRow,
  type MediaRow,
  type PrPriceRow,
  type PurchaseRequestRow,
  type RpcDashboardSummaryRow,
  type RpcStockCardRow,
  type SettingsRow,
  type StockCountEntryRow,
  type StockCountRow,
  type TransactionRow,
} from './mappers';
import { getSupabaseClient } from './supabase';

export const TRANSACTIONS_PAGE_SIZE = 50;
const CHUNK_SIZE = 500; // Always below Supabase's 1,000-row default cap
const DATA_TIMEOUT_MS = 20_000;

const SETTINGS_COLUMNS =
  'id, company_name, expiry_warn_days, expiry_caution_days, active_department';
const LOCATION_COLUMNS = 'code, zone, rack, bin, description, is_active';
const ITEM_COLUMNS =
  'id, sku, name, specification, notes, category, sub_category, unit, allow_decimal, current_stock, min_stock, reorder_point, max_stock, default_location_code, photo_id, track_batch, shelf_life_days, criticality, machine_ref, lead_time_days, supplier_name, is_active, created_at, updated_at';
const BATCH_COLUMNS =
  'id, item_id, lot_number, location_code, manufacture_date, expiry_date, quantity, status, supplier_ref, received_at, updated_at';
const PR_COLUMNS =
  'id, pr_number, item_id, sku, item_name, unit, criticality, current_stock_at_create, reorder_point, requested_qty, received_qty, supplier_name, status, notes, requested_by_name, created_at, updated_at';
const STOCK_COUNT_COLUMNS =
  'id, code, title, scope_type, scope_value, status, created_by_name, posted_at, created_at, updated_at';
const STOCK_COUNT_ENTRY_COLUMNS =
  'id, session_id, item_id, sku, item_name, unit, allow_decimal, pos_id, lot_number, location_code, expiry_date, snapshot_system_qty, system_qty_at_count, physical_qty, live_stock_at_post, variance_at_post, had_conflict, adjusted, adjustment_tx_id, reason';
const TRANSACTION_COLUMNS =
  'id, group_ref, type, item_id, sku, item_name, unit, pos_id, lot_number, expiry_date, qty, signed_delta, balance_before, balance_after, from_location, to_location, pr_id, reference_doc, counterparty, reason, notes, actor_name, actor_role, created_at';

async function withQueryTimeout<T>(
  promiseLike: PromiseLike<T>,
  timeoutMessage: string,
  timeoutMs = DATA_TIMEOUT_MS
): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      reject(new Error(timeoutMessage));
    }, timeoutMs);
  });
  try {
    return await Promise.race([Promise.resolve(promiseLike), timeoutPromise]);
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
  }
}

export interface TransactionsPageParams {
  page: number; // 1-indexed
  pageSize?: number;
  typeFilter?: 'all' | TransactionType;
  search?: string;
  dateFrom?: string; // YYYY-MM-DD (WIB)
  dateTo?: string; // YYYY-MM-DD (WIB)
  department?: string; // matches counterparty (supplier/dept/recipient)
}

export interface TransactionsPageResult {
  rows: InventoryTransaction[];
  totalCount: number;
  page: number;
  pageSize: number;
}

export interface InitialWarehouseDataResult {
  db: WarehouseDatabase;
  txTotalCount: number;
  dashboardSummary: DashboardSummary | null;
  readRpcMissing: boolean;
  syncedAt: string;
}

function isRpcMissingError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  if (err.code === 'PGRST202' || err.code === '42883') return true;
  const msg = (err.message || '').toLowerCase();
  return msg.includes('could not find the function') || msg.includes('does not exist');
}

function toFriendlyDbError(err: { code?: string; message?: string }, fallback: string): Error {
  const msg = (err.message || '').toLowerCase();
  if (err.code === '42501' || msg.includes('akses ditolak')) {
    return new Error('Akses ditolak. Pastikan akun Anda aktif.');
  }
  if (msg.includes('failed to fetch') || msg.includes('network')) {
    return new Error('Tidak dapat terhubung ke server Supabase. Periksa koneksi internet Anda.');
  }
  return new Error(err.message || fallback);
}

// Strip PostgREST filter syntax characters before passing user search text into .or()
function sanitizeSearchTerm(raw: string): string {
  return raw
    .trim()
    .replace(/[,()*%"'\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .slice(0, 80);
}

async function fetchAllPaged<T>(
  fetchChunk: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { code?: string; message?: string } | null }>,
  fallbackError: string,
  maxRows = 20_000
): Promise<T[]> {
  const all: T[] = [];
  let from = 0;

  while (from < maxRows) {
    const to = from + CHUNK_SIZE - 1;
    const { data, error } = await withQueryTimeout(
      fetchChunk(from, to),
      `${fallbackError} Permintaan melewati batas waktu.`
    );
    if (error) {
      throw toFriendlyDbError(error, fallbackError);
    }
    const batch = data ?? [];
    all.push(...batch);
    if (batch.length < CHUNK_SIZE) break;
    from += CHUNK_SIZE;
  }

  return all;
}

async function attachReceiptMediaIds(
  txs: TransactionRow[]
): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  if (txs.length === 0) return map;

  const supabase = getSupabaseClient();
  const ids = txs.map((t) => t.id);
  const { data, error } = await supabase
    .from('media')
    .select('id, entity_id')
    .eq('entity_type', 'receipt')
    .in('entity_id', ids);

  if (error || !data) return map;

  for (const row of data as Array<{ id: string; entity_id: string }>) {
    const list = map.get(row.entity_id);
    if (list) list.push(row.id);
    else map.set(row.entity_id, [row.id]);
  }
  return map;
}

function orderSameTimestampRows(
  rows: InventoryTransaction[],
  openingBalance: number
): InventoryTransaction[] {
  if (rows.length <= 1) return rows;

  const result: InventoryTransaction[] = [];
  let prevBalance: number | null = roundQty(openingBalance);
  let i = 0;

  while (i < rows.length) {
    let j = i + 1;
    while (j < rows.length && rows[j].createdAt === rows[i].createdAt) {
      j++;
    }
    const group = rows.slice(i, j);
    if (group.length === 1) {
      result.push(group[0]);
      prevBalance = roundQty(group[0].balanceAfter);
    } else {
      const remaining = [...group].sort((a, b) => a.id.localeCompare(b.id));
      let expectedBefore: number | null = prevBalance;
      while (remaining.length > 0) {
        let nextIdx = -1;
        if (expectedBefore !== null) {
          nextIdx = remaining.findIndex(
            (tx) => roundQty(tx.balanceBefore) === expectedBefore && roundQty(tx.signedDelta) === 0
          );
          if (nextIdx === -1) {
            nextIdx = remaining.findIndex((tx) => roundQty(tx.balanceBefore) === expectedBefore);
          }
        }
        if (nextIdx === -1) nextIdx = 0;
        const [next] = remaining.splice(nextIdx, 1);
        result.push(next);
        expectedBefore = roundQty(next.balanceAfter);
      }
      prevBalance = expectedBefore;
    }
    i = j;
  }

  return result;
}

export async function fetchTransactionsPage(
  params: TransactionsPageParams
): Promise<TransactionsPageResult> {
  const supabase = getSupabaseClient();
  const pageSize = Math.min(Math.max(1, params.pageSize ?? TRANSACTIONS_PAGE_SIZE), 100);
  const page = Math.max(1, params.page);
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  let query = supabase
    .from('transactions')
    .select(TRANSACTION_COLUMNS, { count: 'exact' })
    .order('created_at', { ascending: false })
    .order('id', { ascending: false });

  if (params.typeFilter && params.typeFilter !== 'all') {
    query = query.eq('type', params.typeFilter);
  }

  if (params.dateFrom && /^\d{4}-\d{2}-\d{2}$/.test(params.dateFrom)) {
    query = query.gte('created_at', `${params.dateFrom}T00:00:00+07:00`);
  }
  if (params.dateTo && /^\d{4}-\d{2}-\d{2}$/.test(params.dateTo)) {
    query = query.lte('created_at', `${params.dateTo}T23:59:59.999+07:00`);
  }

  const safeDept = sanitizeSearchTerm(params.department ?? '');
  if (safeDept) {
    query = query.ilike('counterparty', `%${safeDept}%`);
  }

  const safeSearch = sanitizeSearchTerm(params.search ?? '');
  if (safeSearch) {
    const pattern = `*${safeSearch}*`;
    query = query.or(
      [
        `id.ilike.${pattern}`,
        `sku.ilike.${pattern}`,
        `item_name.ilike.${pattern}`,
        `lot_number.ilike.${pattern}`,
        `reference_doc.ilike.${pattern}`,
        `counterparty.ilike.${pattern}`,
        `actor_name.ilike.${pattern}`,
        `from_location.ilike.${pattern}`,
        `to_location.ilike.${pattern}`,
        `reason.ilike.${pattern}`,
      ].join(',')
    );
  }

  const { data, count, error } = await withQueryTimeout(
    query.range(from, to),
    'Riwayat transaksi melewati batas waktu. Periksa koneksi jaringan Anda.'
  );
  if (error) {
    throw toFriendlyDbError(error, 'Gagal memuat riwayat transaksi.');
  }

  const txRows = (data ?? []) as TransactionRow[];
  const attachmentMap = await attachReceiptMediaIds(txRows);

  return {
    rows: txRows.map((row) => mapTransaction(row, attachmentMap)),
    totalCount: count ?? txRows.length,
    page,
    pageSize,
  };
}

export async function fetchDashboardSummary(
  warnDays: number,
  cautionDays: number
): Promise<{ summary: DashboardSummary | null; rpcMissing: boolean }> {
  const supabase = getSupabaseClient();
  const { data, error } = await withQueryTimeout(
    supabase.rpc('rpc_dashboard_summary', {
      p_warn_days: warnDays,
      p_caution_days: cautionDays,
    }),
    'Ringkasan dasbor melewati batas waktu.'
  );

  if (error) {
    if (isRpcMissingError(error)) {
      return { summary: null, rpcMissing: true };
    }
    throw toFriendlyDbError(error, 'Gagal memuat ringkasan dasbor.');
  }

  if (!data) {
    return { summary: null, rpcMissing: false };
  }

  return {
    summary: mapDashboardSummary(data as RpcDashboardSummaryRow),
    rpcMissing: false,
  };
}

export async function fetchStockCard(
  itemId: string,
  startDate: string,
  endDate: string
): Promise<{ summary: StockCardSummary | null; rpcMissing: boolean }> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('rpc_stock_card', {
    p_item_id: itemId,
    p_start_date: startDate,
    p_end_date: endDate,
  });

  if (error) {
    if (isRpcMissingError(error)) {
      return { summary: null, rpcMissing: true };
    }
    throw toFriendlyDbError(error, 'Gagal memuat kartu stok.');
  }

  if (!data) {
    return { summary: null, rpcMissing: false };
  }

  const raw = data as RpcStockCardRow;
  const openingBalance = roundQty(Number(raw.opening_balance ?? 0));
  const rawRows = (raw.rows ?? []) as TransactionRow[];
  const attachmentMap = await attachReceiptMediaIds(rawRows);
  const orderedRows = orderSameTimestampRows(
    rawRows.map((r) => mapTransaction(r, attachmentMap)),
    openingBalance
  );
  const closingBalance =
    orderedRows.length > 0
      ? orderedRows[orderedRows.length - 1].balanceAfter
      : roundQty(Number(raw.closing_balance ?? openingBalance));

  return {
    summary: {
      openingBalance,
      rows: orderedRows,
      totalIn: roundQty(Number(raw.total_in ?? 0)),
      totalOut: roundQty(Number(raw.total_out ?? 0)),
      totalAdjustNet: roundQty(Number(raw.total_adjust_net ?? 0)),
      closingBalance: roundQty(closingBalance),
    },
    rpcMissing: false,
  };
}

interface RpcBootstrapWarehouseRow {
  settings: SettingsRow | null;
  locations: LocationRow[];
  items: ItemRow[];
  batches: BatchRow[];
  purchase_requests: PurchaseRequestRow[];
  stock_counts: StockCountRow[];
  stock_count_entries: StockCountEntryRow[];
  item_media: MediaRow[];
  transactions: TransactionRow[];
  tx_total_count: number;
  receipt_media: Array<{ id: string; entity_id: string }>;
  item_prices?: ItemPriceRow[];
  pr_prices?: PrPriceRow[];
  dashboard_summary: RpcDashboardSummaryRow | null;
}

function buildPriceMaps(
  itemPriceRows: ItemPriceRow[],
  prPriceRows: PrPriceRow[]
): { itemPriceMap: Map<string, number>; prPriceMap: Map<string, number> } {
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
  return { itemPriceMap, prPriceMap };
}

export async function fetchInitialWarehouseData(
  user: AuthUser
): Promise<InitialWarehouseDataResult> {
  const supabase = getSupabaseClient();
  const isAdmin = user.role === 'admin';

  // F-02: Prefer single consolidated bootstrap RPC (cuts ~15 requests down to ~3)
  const bootRes = await withQueryTimeout(
    supabase.rpc('rpc_bootstrap_warehouse', { p_tx_page_size: TRANSACTIONS_PAGE_SIZE }),
    'Memuat data awal gudang melewati batas waktu. Periksa koneksi jaringan lalu coba lagi.'
  );

  if (!bootRes.error && bootRes.data) {
    const raw = bootRes.data as RpcBootstrapWarehouseRow;
    const settings = mapSettings(raw.settings ?? null, user);
    const { itemPriceMap, prPriceMap } = buildPriceMaps(
      isAdmin ? (raw.item_prices ?? []) : [],
      isAdmin ? (raw.pr_prices ?? []) : []
    );

    const receiptMap = new Map<string, string[]>();
    for (const row of raw.receipt_media ?? []) {
      const list = receiptMap.get(row.entity_id);
      if (list) list.push(row.id);
      else receiptMap.set(row.entity_id, [row.id]);
    }

    const txRows = raw.transactions ?? [];
    const db: WarehouseDatabase = {
      schemaVersion: 1,
      settings,
      locations: (raw.locations ?? []).map(mapLocation),
      items: (raw.items ?? []).map((row) => mapItem(row, isAdmin ? itemPriceMap : undefined)),
      batches: (raw.batches ?? []).map(mapBatch),
      transactions: txRows.map((row) => mapTransaction(row, receiptMap)),
      stockCounts: mapStockCounts(raw.stock_counts ?? [], raw.stock_count_entries ?? []),
      purchaseRequests: (raw.purchase_requests ?? []).map((row) =>
        mapPurchaseRequest(row, isAdmin ? prPriceMap : undefined)
      ),
      media: (raw.item_media ?? []).map(mapMedia),
    };

    const dashboardSummary = raw.dashboard_summary
      ? mapDashboardSummary(raw.dashboard_summary)
      : null;

    return {
      db,
      txTotalCount: Number(raw.tx_total_count ?? txRows.length),
      dashboardSummary,
      readRpcMissing: dashboardSummary === null,
      syncedAt: new Date().toISOString(),
    };
  }

  if (bootRes.error && !isRpcMissingError(bootRes.error)) {
    throw toFriendlyDbError(bootRes.error, 'Gagal memuat data awal gudang.');
  }

  // Fallback for environments where migration 006_bootstrap_rpc.sql has not been applied yet
  const [
    settingsRes,
    locationRows,
    itemRows,
    batchRows,
    prRows,
    sessionRows,
    entryRows,
    itemMediaRows,
    txPage,
    itemPriceRows,
    prPriceRows,
  ] = await Promise.all([
    withQueryTimeout(
      supabase.from('settings').select(SETTINGS_COLUMNS).eq('id', 1).maybeSingle(),
      'Pengaturan gudang melewati batas waktu.'
    ),
    fetchAllPaged<LocationRow>(
      (from, to) =>
        supabase
          .from('locations')
          .select(LOCATION_COLUMNS)
          .order('code', { ascending: true })
          .range(from, to),
      'Gagal memuat daftar lokasi rak.'
    ),
    fetchAllPaged<ItemRow>(
      (from, to) =>
        supabase
          .from('items')
          .select(ITEM_COLUMNS)
          .order('sku', { ascending: true })
          .range(from, to),
      'Gagal memuat master barang.'
    ),
    fetchAllPaged<BatchRow>(
      (from, to) =>
        supabase
          .from('batches')
          .select(BATCH_COLUMNS)
          .neq('status', 'depleted')
          .gt('quantity', 0)
          .order('id', { ascending: true })
          .range(from, to),
      'Gagal memuat posisi batch stok.'
    ),
    fetchAllPaged<PurchaseRequestRow>(
      (from, to) =>
        supabase
          .from('purchase_requests')
          .select(PR_COLUMNS)
          .order('created_at', { ascending: false })
          .order('id', { ascending: false })
          .range(from, to),
      'Gagal memuat daftar Purchase Request.'
    ),
    fetchAllPaged<StockCountRow>(
      (from, to) =>
        supabase
          .from('stock_counts')
          .select(STOCK_COUNT_COLUMNS)
          .order('created_at', { ascending: false })
          .order('id', { ascending: false })
          .range(from, to),
      'Gagal memuat sesi stock opname.'
    ),
    fetchAllPaged<StockCountEntryRow>(
      (from, to) =>
        supabase
          .from('stock_count_entries')
          .select(STOCK_COUNT_ENTRY_COLUMNS)
          .order('id', { ascending: true })
          .range(from, to),
      'Gagal memuat rincian stock opname.'
    ),
    fetchAllPaged<MediaRow>(
      (from, to) =>
        supabase
          .from('media')
          .select('id, entity_type, entity_id, storage_path, mime_type, size_bytes, uploaded_by_name, created_at')
          .eq('entity_type', 'item')
          .order('created_at', { ascending: false })
          .range(from, to),
      'Gagal memuat metadata foto barang.'
    ),
    fetchTransactionsPage({ page: 1, pageSize: TRANSACTIONS_PAGE_SIZE }),
    isAdmin
      ? fetchAllPaged<ItemPriceRow>(
          (from, to) =>
            supabase
              .from('item_prices')
              .select('item_id, unit_cost')
              .order('item_id', { ascending: true })
              .range(from, to),
          'Gagal memuat harga barang.'
        )
      : Promise.resolve([] as ItemPriceRow[]),
    isAdmin
      ? fetchAllPaged<PrPriceRow>(
          (from, to) =>
            supabase
              .from('pr_prices')
              .select('pr_id, estimated_cost')
              .order('pr_id', { ascending: true })
              .range(from, to),
          'Gagal memuat estimasi biaya PR.'
        )
      : Promise.resolve([] as PrPriceRow[]),
  ]);

  if (settingsRes.error) {
    throw toFriendlyDbError(settingsRes.error, 'Gagal memuat pengaturan gudang.');
  }

  const settings = mapSettings((settingsRes.data ?? null) as SettingsRow | null, user);

  const { itemPriceMap, prPriceMap } = buildPriceMaps(itemPriceRows, prPriceRows);

  const db: WarehouseDatabase = {
    schemaVersion: 1,
    settings,
    locations: locationRows.map(mapLocation),
    items: itemRows.map((row) => mapItem(row, isAdmin ? itemPriceMap : undefined)),
    batches: batchRows.map(mapBatch),
    transactions: txPage.rows,
    stockCounts: mapStockCounts(sessionRows, entryRows),
    purchaseRequests: prRows.map((row) => mapPurchaseRequest(row, isAdmin ? prPriceMap : undefined)),
    media: itemMediaRows.map(mapMedia),
  };

  let dashboardSummary: DashboardSummary | null = null;
  let readRpcMissing = false;
  try {
    const dash = await fetchDashboardSummary(settings.expiryWarnDays, settings.expiryCautionDays);
    dashboardSummary = dash.summary;
    readRpcMissing = dash.rpcMissing;
  } catch {
    // Non-fatal fallback: DashboardView computes from loaded state if RPC temporarily fails
    dashboardSummary = null;
  }

  return {
    db,
    txTotalCount: txPage.totalCount,
    dashboardSummary,
    readRpcMissing,
    syncedAt: new Date().toISOString(),
  };
}

export interface OutTransactionActivityRow {
  itemId: string;
  createdAt: string;
}

export interface OutTransactionActivityResult {
  rows: OutTransactionActivityRow[];
  totalCount: number;
  complete: boolean;
  sinceISO: string;
}

const MAX_OUT_ACTIVITY_ROWS = 10_000;

/**
 * Fetch OUT transactions since `sinceISO` (WIB `YYYY-MM-DD`) in chunks of 500 rows.
 * Sets `complete: false` if the database holds more than `MAX_OUT_ACTIVITY_ROWS` matching rows,
 * so UI layers can avoid displaying misleading counts or colors.
 */
export async function fetchOutTransactionActivity(
  sinceISO: string
): Promise<OutTransactionActivityResult> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(sinceISO)) {
    throw new Error('Format tanggal batas aktivitas transaksi tidak valid.');
  }
  const supabase = getSupabaseClient();
  const sinceTs = `${sinceISO}T00:00:00+07:00`;

  const collected: OutTransactionActivityRow[] = [];
  let totalCount = 0;
  let offset = 0;

  while (offset < MAX_OUT_ACTIVITY_ROWS) {
    const end = Math.min(offset + CHUNK_SIZE - 1, MAX_OUT_ACTIVITY_ROWS - 1);
    const { data, count, error } = await withQueryTimeout(
      supabase
        .from('transactions')
        .select('item_id, created_at', { count: offset === 0 ? 'exact' : undefined })
        .eq('type', 'OUT')
        .gte('created_at', sinceTs)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(offset, end),
      'Riwayat aktivitas barang keluar melewati batas waktu.'
    );
    if (error) {
      throw toFriendlyDbError(error, 'Gagal memuat aktivitas barang keluar 90 hari.');
    }
    if (offset === 0) {
      totalCount = count ?? (data?.length ?? 0);
    }
    const batch = (data ?? []) as Array<{ item_id: string; created_at: string }>;
    for (const row of batch) {
      collected.push({ itemId: row.item_id, createdAt: row.created_at });
    }
    if (batch.length < CHUNK_SIZE || collected.length >= totalCount) {
      break;
    }
    offset += CHUNK_SIZE;
  }

  return {
    rows: collected,
    totalCount: Math.max(totalCount, collected.length),
    complete: collected.length >= totalCount && totalCount <= MAX_OUT_ACTIVITY_ROWS,
    sinceISO,
  };
}

export interface PartialWarehouseUpdateParams {
  user: AuthUser;
  itemIds: string[];
  prIds?: string[];
  warnDays: number;
  cautionDays: number;
  txParams: TransactionsPageParams;
  includeLastInAt?: boolean;
}

export interface PartialWarehouseUpdateResult {
  itemIds: string[];
  items: InventoryItem[];
  batches: StockBatch[];
  purchaseRequests: PurchaseRequest[];
  lastInAtByItemId: Record<string, string | null>;
  txPage: TransactionsPageResult;
  dashboardSummary: DashboardSummary | null;
  readRpcMissing: boolean;
}

/**
 * Fetch only the affected items, their non-depleted batches, optional linked PRs,
 * the active transactions page, and the dashboard summary.
 * Throws if any required query fails so callers can fall back to a full reload.
 */
export async function fetchPartialWarehouseUpdate(
  params: PartialWarehouseUpdateParams
): Promise<PartialWarehouseUpdateResult> {
  const uniqueItemIds = Array.from(
    new Set(params.itemIds.map((id) => id.trim()).filter(Boolean))
  );
  if (uniqueItemIds.length === 0) {
    throw new Error('Tidak ada ID barang untuk pembaruan sebagian.');
  }
  const uniquePrIds = Array.from(
    new Set((params.prIds ?? []).map((id) => id.trim()).filter(Boolean))
  );

  const supabase = getSupabaseClient();
  const isAdmin = params.user.role === 'admin';

  const [
    itemsRes,
    itemPricesRes,
    batchesRes,
    prsRes,
    prPricesRes,
    txPage,
    dashRes,
    lastInResults,
  ] = await Promise.all([
    withQueryTimeout(
      supabase
        .from('items')
        .select(ITEM_COLUMNS)
        .in('id', uniqueItemIds)
        .order('sku', { ascending: true }),
      'Pembaruan data barang melewati batas waktu.'
    ),
    isAdmin
      ? withQueryTimeout(
          supabase
            .from('item_prices')
            .select('item_id, unit_cost')
            .in('item_id', uniqueItemIds),
          'Pembaruan harga barang melewati batas waktu.'
        )
      : Promise.resolve({ data: [] as ItemPriceRow[], error: null }),
    withQueryTimeout(
      supabase
        .from('batches')
        .select(BATCH_COLUMNS)
        .in('item_id', uniqueItemIds)
        .neq('status', 'depleted')
        .gt('quantity', 0)
        .order('id', { ascending: true }),
      'Pembaruan posisi batch melewati batas waktu.'
    ),
    uniquePrIds.length > 0
      ? withQueryTimeout(
          supabase
            .from('purchase_requests')
            .select(PR_COLUMNS)
            .in('id', uniquePrIds),
          'Pembaruan Purchase Request melewati batas waktu.'
        )
      : Promise.resolve({ data: [] as PurchaseRequestRow[], error: null }),
    isAdmin && uniquePrIds.length > 0
      ? withQueryTimeout(
          supabase
            .from('pr_prices')
            .select('pr_id, estimated_cost')
            .in('pr_id', uniquePrIds),
          'Pembaruan estimasi biaya PR melewati batas waktu.'
        )
      : Promise.resolve({ data: [] as PrPriceRow[], error: null }),
    fetchTransactionsPage(params.txParams),
    fetchDashboardSummary(params.warnDays, params.cautionDays),
    params.includeLastInAt
      ? Promise.all(
          uniqueItemIds.map(async (itemId) => {
            const res = await withQueryTimeout(
              supabase
                .from('transactions')
                .select('item_id, created_at')
                .eq('type', 'IN')
                .eq('item_id', itemId)
                .order('created_at', { ascending: false })
                .limit(1),
              'Pembaruan tanggal masuk terakhir melewati batas waktu.'
            );
            if (res.error) {
              throw toFriendlyDbError(res.error, 'Gagal memuat tanggal masuk terakhir.');
            }
            const first = (res.data ?? [])[0] as { created_at?: string } | undefined;
            return [itemId, first?.created_at ?? null] as const;
          })
        )
      : Promise.resolve([] as Array<readonly [string, string | null]>),
  ]);

  if (itemsRes.error) {
    throw toFriendlyDbError(itemsRes.error, 'Gagal memuat pembaruan barang.');
  }
  if (itemPricesRes.error) {
    throw toFriendlyDbError(itemPricesRes.error, 'Gagal memuat pembaruan harga barang.');
  }
  if (batchesRes.error) {
    throw toFriendlyDbError(batchesRes.error, 'Gagal memuat pembaruan batch.');
  }
  if (prsRes.error) {
    throw toFriendlyDbError(prsRes.error, 'Gagal memuat pembaruan Purchase Request.');
  }
  if (prPricesRes.error) {
    throw toFriendlyDbError(prPricesRes.error, 'Gagal memuat pembaruan biaya PR.');
  }

  const { itemPriceMap, prPriceMap } = buildPriceMaps(
    (itemPricesRes.data ?? []) as ItemPriceRow[],
    (prPricesRes.data ?? []) as PrPriceRow[]
  );

  const lastInAtByItemId: Record<string, string | null> = {};
  for (const [itemId, ts] of lastInResults) {
    lastInAtByItemId[itemId] = ts;
  }

  const items = ((itemsRes.data ?? []) as ItemRow[]).map((row) =>
    mapItem(row, isAdmin ? itemPriceMap : undefined)
  );
  const batches = ((batchesRes.data ?? []) as BatchRow[]).map(mapBatch);
  const purchaseRequests = ((prsRes.data ?? []) as PurchaseRequestRow[]).map((row) =>
    mapPurchaseRequest(row, isAdmin ? prPriceMap : undefined)
  );

  return {
    itemIds: uniqueItemIds,
    items,
    batches,
    purchaseRequests,
    lastInAtByItemId,
    txPage,
    dashboardSummary: dashRes.summary,
    readRpcMissing: dashRes.rpcMissing,
  };
}

/**
 * Merge a partial refresh payload into the existing WarehouseDatabase state
 * so affected items, batches, PRs, and default tx list match a full reload.
 */
export function mergePartialWarehouseUpdate(
  prev: WarehouseDatabase,
  update: PartialWarehouseUpdateResult,
  opts?: { updateDefaultTransactions?: boolean }
): WarehouseDatabase {
  const itemIdSet = new Set(update.itemIds);
  const prevItemMap = new Map(prev.items.map((it) => [it.id, it]));

  const mergedIncomingItems = update.items.map((it) => {
    const hasFreshLastIn = Object.prototype.hasOwnProperty.call(update.lastInAtByItemId, it.id);
    const prevLastIn = prevItemMap.get(it.id)?.lastInAt ?? null;
    return {
      ...it,
      lastInAt: hasFreshLastIn ? update.lastInAtByItemId[it.id] : prevLastIn,
    };
  });

  const incomingItemIds = new Set(mergedIncomingItems.map((it) => it.id));
  const nextItems = [
    ...prev.items.filter((it) => !incomingItemIds.has(it.id)),
    ...mergedIncomingItems,
  ].sort((a, b) => a.sku.localeCompare(b.sku));

  const nextBatches = [
    ...prev.batches.filter((b) => !itemIdSet.has(b.itemId)),
    ...update.batches,
  ].sort((a, b) => a.id.localeCompare(b.id));

  let nextPrs = prev.purchaseRequests;
  if (update.purchaseRequests.length > 0) {
    const incomingPrMap = new Map(update.purchaseRequests.map((p) => [p.id, p]));
    const updatedExisting = prev.purchaseRequests.map((p) => incomingPrMap.get(p.id) ?? p);
    const existingIds = new Set(prev.purchaseRequests.map((p) => p.id));
    const added = update.purchaseRequests.filter((p) => !existingIds.has(p.id));
    nextPrs = [...added, ...updatedExisting];
  }

  return {
    ...prev,
    items: nextItems,
    batches: nextBatches,
    purchaseRequests: nextPrs,
    transactions: opts?.updateDefaultTransactions ? update.txPage.rows : prev.transactions,
  };
}

export const dataService = {
  TRANSACTIONS_PAGE_SIZE,
  fetchInitialWarehouseData,
  fetchPartialWarehouseUpdate,
  mergePartialWarehouseUpdate,
  fetchTransactionsPage,
  fetchDashboardSummary,
  fetchStockCard,
  fetchOutTransactionActivity,
};
