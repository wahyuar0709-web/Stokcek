import type { UpsertItemPayload } from '../data/repository';
import type { PurchaseRequestStatus, WarehouseLocation, WarehouseSettings } from '../types/inventory';
import { getSupabaseClient } from './supabase';

export class WriteRpcError extends Error {
  code?: string;
  isNetwork: boolean;
  isRpcMissing: boolean;

  constructor(message: string, opts?: { code?: string; isNetwork?: boolean; isRpcMissing?: boolean }) {
    super(message);
    this.name = 'WriteRpcError';
    this.code = opts?.code;
    this.isNetwork = Boolean(opts?.isNetwork);
    this.isRpcMissing = Boolean(opts?.isRpcMissing);
  }
}

function normalizeRpcError(err: unknown, fallback: string): WriteRpcError {
  if (err instanceof WriteRpcError) return err;
  const obj = (err ?? {}) as { code?: string; message?: string; status?: number };
  const rawMsg = typeof obj.message === 'string' ? obj.message : fallback;
  const lower = rawMsg.toLowerCase();

  const isNetwork =
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('network request failed') ||
    lower.includes('load failed') ||
    lower.includes('fetch error');

  if (isNetwork) {
    return new WriteRpcError(
      'Koneksi terputus. Pastikan jaringan internet aktif atau coba lagi.',
      { code: obj.code, isNetwork: true }
    );
  }

  const isRpcMissing =
    obj.code === 'PGRST202' ||
    obj.code === '42883' ||
    lower.includes('could not find the function') ||
    (lower.includes('function public.rpc_') && lower.includes('does not exist'));

  if (isRpcMissing) {
    return new WriteRpcError(
      'Fungsi penulisan server (supabase/migrations/003_write_rpc.sql) belum dijalankan di Supabase SQL Editor.',
      { code: obj.code, isRpcMissing: true }
    );
  }

  return new WriteRpcError(rawMsg || fallback, { code: obj.code });
}

async function callRpc<T>(fn: string, params: Record<string, unknown>, fallback: string): Promise<T> {
  try {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc(fn, params);
    if (error) {
      throw normalizeRpcError(error, fallback);
    }
    return data as T;
  } catch (err) {
    throw normalizeRpcError(err, fallback);
  }
}

export async function receiveStock(payload: {
  idempotencyKey: string;
  itemId: string;
  qty: number;
  locationCode: string;
  lotNumber: string;
  manufactureDate: string | null;
  expiryDate: string | null;
  supplierRef: string;
  counterparty: string;
  prId?: string;
  notes: string;
}): Promise<{ txId: string; duplicate: boolean }> {
  const res = await callRpc<{ tx_id: string; duplicate: boolean }>(
    'rpc_receive',
    {
      p_key: payload.idempotencyKey,
      p_item_id: payload.itemId,
      p_qty: payload.qty,
      p_location: payload.locationCode,
      p_lot: payload.lotNumber || '',
      p_mfg: payload.manufactureDate || null,
      p_exp: payload.expiryDate || null,
      p_supplier_ref: payload.supplierRef || '',
      p_counterparty: payload.counterparty || '',
      p_pr_id: payload.prId || null,
      p_notes: payload.notes || '',
    },
    'Gagal mencatat barang masuk.'
  );
  return { txId: res.tx_id, duplicate: Boolean(res.duplicate) };
}

export async function issueStock(payload: {
  idempotencyKey: string;
  itemId: string;
  qty: number;
  mode?: 'normal' | 'normal_fefo' | 'quarantine_scrap';
  specificPosId?: string;
  referenceDoc: string;
  counterparty: string;
  reason: string;
  notes: string;
}): Promise<{ txIds: string[]; count: number; duplicate: boolean }> {
  const mode = payload.mode === 'quarantine_scrap' ? 'quarantine_scrap' : 'normal';
  const res = await callRpc<{ tx_ids: string[]; count: number; duplicate: boolean }>(
    'rpc_issue',
    {
      p_key: payload.idempotencyKey,
      p_item_id: payload.itemId,
      p_qty: payload.qty,
      p_mode: mode,
      p_specific_pos_id: payload.specificPosId || null,
      p_reference_doc: payload.referenceDoc || '',
      p_counterparty: payload.counterparty || '',
      p_reason: payload.reason || '',
      p_notes: payload.notes || '',
    },
    'Gagal mencatat barang keluar.'
  );
  return {
    txIds: res.tx_ids ?? [],
    count: Number(res.count ?? 0),
    duplicate: Boolean(res.duplicate),
  };
}

export async function transferStock(payload: {
  idempotencyKey: string;
  posId: string;
  qty: number;
  toLocationCode: string;
  referenceDoc: string;
  notes: string;
}): Promise<{ txId: string; duplicate: boolean }> {
  const res = await callRpc<{ tx_id: string; duplicate: boolean }>(
    'rpc_transfer',
    {
      p_key: payload.idempotencyKey,
      p_pos_id: payload.posId,
      p_qty: payload.qty,
      p_to_location: payload.toLocationCode,
      p_reference_doc: payload.referenceDoc || '',
      p_notes: payload.notes || '',
    },
    'Gagal mencatat transfer lokasi bin.'
  );
  return { txId: res.tx_id, duplicate: Boolean(res.duplicate) };
}

export async function toggleQuarantine(payload: {
  idempotencyKey: string;
  posId: string;
  target: 'active' | 'quarantine';
  reason: string;
}): Promise<{ txId: string; duplicate: boolean }> {
  const res = await callRpc<{ tx_id: string; duplicate: boolean }>(
    'rpc_quarantine',
    {
      p_key: payload.idempotencyKey,
      p_pos_id: payload.posId,
      p_target: payload.target,
      p_reason: payload.reason,
    },
    'Gagal mengubah status karantina batch.'
  );
  return { txId: res.tx_id, duplicate: Boolean(res.duplicate) };
}

export async function upsertLocation(
  loc: Omit<WarehouseLocation, 'code'> & { code: string; originalCode?: string }
): Promise<{ code: string }> {
  return callRpc<{ code: string }>(
    'rpc_upsert_location',
    {
      p_code: loc.code,
      p_zone: loc.zone,
      p_rack: loc.rack || '',
      p_bin: loc.bin || '',
      p_description: loc.description || '',
      p_is_active: loc.isActive,
      p_original_code: loc.originalCode || null,
    },
    'Gagal menyimpan lokasi rak.'
  );
}

export async function deleteLocation(code: string): Promise<void> {
  await callRpc(
    'rpc_delete_location',
    { p_code: code },
    'Gagal menghapus lokasi rak.'
  );
}

export async function upsertItem(
  payload: UpsertItemPayload
): Promise<{ itemId: string; sku: string }> {
  const res = await callRpc<{ item_id: string; sku: string }>(
    'rpc_upsert_item',
    { p_payload: payload },
    'Gagal menyimpan master barang.'
  );
  return { itemId: res.item_id, sku: res.sku };
}

export async function setItemActive(itemId: string, isActive: boolean): Promise<void> {
  await callRpc(
    'rpc_set_item_active',
    { p_item_id: itemId, p_is_active: isActive },
    'Gagal mengubah status aktif barang.'
  );
}

export async function createOpname(payload: {
  title: string;
  scopeType: 'all' | 'zone' | 'category' | 'critical';
  scopeValue: string;
}): Promise<{ sessionId: string; sessionCode: string }> {
  const res = await callRpc<{ session_id: string; session_code: string }>(
    'rpc_opname_create',
    {
      p_title: payload.title,
      p_scope_type: payload.scopeType,
      p_scope_value: payload.scopeValue || '',
    },
    'Gagal membuat sesi stock opname.'
  );
  return { sessionId: res.session_id, sessionCode: res.session_code };
}

export async function updateOpnameEntry(
  sessionId: string,
  entryId: string,
  physicalQty: number | null,
  reason: string
): Promise<void> {
  await callRpc(
    'rpc_opname_update_entry',
    {
      p_session_id: sessionId,
      p_entry_id: entryId,
      p_physical_qty: physicalQty,
      p_reason: reason || '',
    },
    'Gagal menyimpan hitungan opname.'
  );
}

export async function postOpname(
  sessionId: string
): Promise<{ adjustedCount: number; conflictCount: number }> {
  const res = await callRpc<{ adjusted_count: number; conflict_count: number }>(
    'rpc_opname_post',
    { p_session_id: sessionId },
    'Gagal memposting hasil stock opname.'
  );
  return {
    adjustedCount: Number(res.adjusted_count ?? 0),
    conflictCount: Number(res.conflict_count ?? 0),
  };
}

export async function cancelOpname(sessionId: string): Promise<void> {
  await callRpc(
    'rpc_opname_cancel',
    { p_session_id: sessionId },
    'Gagal membatalkan sesi opname.'
  );
}

export async function createPR(payload: {
  itemId: string;
  requestedQty: number;
  notes: string;
  supplierName?: string;
}): Promise<{ prId: string; prNumber: string }> {
  const res = await callRpc<{ pr_id: string; pr_number: string }>(
    'rpc_pr_create',
    {
      p_item_id: payload.itemId,
      p_requested_qty: payload.requestedQty,
      p_notes: payload.notes || '',
      p_supplier_name: payload.supplierName || null,
    },
    'Gagal membuat Purchase Request.'
  );
  return { prId: res.pr_id, prNumber: res.pr_number };
}

export async function updatePRStatus(
  prId: string,
  nextStatus: PurchaseRequestStatus
): Promise<void> {
  await callRpc(
    'rpc_pr_status',
    { p_pr_id: prId, p_next_status: nextStatus },
    'Gagal memperbarui status PR.'
  );
}

export async function updateSettings(patch: Partial<WarehouseSettings>): Promise<void> {
  await callRpc(
    'rpc_update_settings',
    {
      p_company_name: patch.companyName ?? null,
      p_expiry_warn_days: patch.expiryWarnDays ?? null,
      p_expiry_caution_days: patch.expiryCautionDays ?? null,
      p_active_department: patch.activeDepartment ?? null,
    },
    'Gagal menyimpan pengaturan gudang.'
  );
}

export const writeService = {
  receiveStock,
  issueStock,
  transferStock,
  toggleQuarantine,
  upsertLocation,
  deleteLocation,
  upsertItem,
  setItemActive,
  createOpname,
  updateOpnameEntry,
  postOpname,
  cancelOpname,
  createPR,
  updatePRStatus,
  updateSettings,
};
