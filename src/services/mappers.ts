import { roundQty } from '../domain/qty';
import type {
  AuthUser,
  BatchStatus,
  CriticalityLevel,
  InventoryItem,
  InventoryTransaction,
  ItemCategory,
  MediaAttachment,
  PurchaseRequest,
  PurchaseRequestStatus,
  StockBatch,
  StockCountEntry,
  StockCountSession,
  StockCountStatus,
  TransactionType,
  UserRole,
  WarehouseLocation,
  WarehouseSettings,
} from '../types/inventory';

export interface SettingsRow {
  id: number;
  company_name: string;
  expiry_warn_days: number;
  expiry_caution_days: number;
  active_department: string;
}

export interface LocationRow {
  code: string;
  zone: string;
  rack: string;
  bin: string;
  description: string;
  is_active: boolean;
}

export interface ItemRow {
  id: string;
  sku: string;
  name: string;
  specification?: string | null;
  notes?: string | null;
  category: ItemCategory;
  sub_category: string;
  unit: string;
  allow_decimal: boolean;
  current_stock: number | string;
  min_stock: number | string;
  reorder_point: number | string;
  max_stock: number | string;
  default_location_code: string;
  photo_id: string | null;
  track_batch: boolean;
  shelf_life_days: number | null;
  criticality: CriticalityLevel;
  machine_ref: string;
  lead_time_days: number;
  supplier_name: string;
  is_active: boolean;
  last_in_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ItemPriceRow {
  item_id: string;
  unit_cost: number | string;
}

export interface BatchRow {
  id: string;
  item_id: string;
  lot_number: string;
  location_code: string;
  manufacture_date: string | null;
  expiry_date: string | null;
  quantity: number | string;
  status: BatchStatus;
  supplier_ref: string;
  received_at: string;
  updated_at: string;
}

export interface PurchaseRequestRow {
  id: string;
  pr_number: string;
  item_id: string;
  sku: string;
  item_name: string;
  unit: string;
  criticality: CriticalityLevel;
  current_stock_at_create: number | string;
  reorder_point: number | string;
  requested_qty: number | string;
  received_qty: number | string;
  supplier_name: string;
  status: PurchaseRequestStatus;
  notes: string;
  requested_by_name: string;
  created_at: string;
  updated_at: string;
}

export interface PrPriceRow {
  pr_id: string;
  estimated_cost: number | string;
}

export interface TransactionRow {
  id: string;
  group_ref: string | null;
  type: TransactionType;
  item_id: string;
  sku: string;
  item_name: string;
  unit: string;
  pos_id: string;
  lot_number: string;
  expiry_date: string | null;
  qty: number | string;
  signed_delta: number | string;
  balance_before: number | string;
  balance_after: number | string;
  from_location: string | null;
  to_location: string | null;
  pr_id: string | null;
  reference_doc: string;
  counterparty: string;
  reason: string;
  notes: string;
  actor_name: string;
  actor_role: UserRole;
  created_at: string;
}

export interface StockCountRow {
  id: string;
  code: string;
  title: string;
  scope_type: 'all' | 'zone' | 'category' | 'critical';
  scope_value: string;
  status: StockCountStatus;
  created_by_name: string;
  posted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface StockCountEntryRow {
  id: string;
  session_id: string;
  item_id: string;
  sku: string;
  item_name: string;
  unit: string;
  allow_decimal: boolean;
  pos_id: string;
  lot_number: string;
  location_code: string;
  expiry_date: string | null;
  snapshot_system_qty: number | string;
  system_qty_at_count: number | string | null;
  physical_qty: number | string | null;
  live_stock_at_post: number | string | null;
  variance_at_post: number | string | null;
  had_conflict: boolean;
  adjusted: boolean;
  adjustment_tx_id: string | null;
  reason: string;
}

export interface MediaRow {
  id: string;
  entity_type: 'item' | 'receipt';
  entity_id: string;
  storage_path: string;
  mime_type: string;
  size_bytes: number;
  uploaded_by_name: string;
  created_at: string;
}

export interface DashboardSummary {
  totalSkus: number;
  lowOrOut: number;
  criticalAlert: number;
  expiringCount: number;
  openPRs: number;
  totalStockValue: number;
  chartDays: Array<{ key: string; label: string; inCount: number; outCount: number }>;
  recentTransactions: InventoryTransaction[];
  fefoAlerts: Array<{
    batch: StockBatch;
    itemId: string;
    itemName: string;
    itemUnit: string;
    daysLeft: number | null;
  }>;
  priorityStock: InventoryItem[];
}

export interface RpcDashboardSummaryRow {
  total_skus: number;
  low_or_out: number;
  critical_alert: number;
  expiring_count: number;
  open_prs: number;
  total_stock_value: number | string;
  chart_days: Array<{ key: string; in_count: number; out_count: number }>;
  recent_transactions: TransactionRow[];
  fefo_alerts: Array<{
    batch: BatchRow;
    item_id: string;
    item_name: string;
    item_unit: string;
    days_left: number | null;
  }>;
  priority_stock: ItemRow[];
}

export interface RpcStockCardRow {
  opening_balance: number | string;
  total_in: number | string;
  total_out: number | string;
  total_adjust_net: number | string;
  closing_balance: number | string;
  rows: TransactionRow[];
}

function toQty(value: number | string | null | undefined): number {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num)) return 0;
  return roundQty(num);
}

function toNullableQty(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  if (!Number.isFinite(num)) return null;
  return roundQty(num);
}

function toMoney(value: number | string | null | undefined): number {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100) / 100;
}

function toDateOnly(value: string | null | undefined): string | null {
  if (!value) return null;
  return value.length >= 10 ? value.slice(0, 10) : value;
}

export function mapSettings(row: SettingsRow | null, user: AuthUser): WarehouseSettings {
  return {
    companyName: row?.company_name || 'PT Rayard Deli Indonesia',
    expiryWarnDays: row?.expiry_warn_days ?? 30,
    expiryCautionDays: row?.expiry_caution_days ?? 60,
    activeRole: user.role,
    activeOperatorName: user.displayName,
    activeDepartment: row?.active_department || 'Logistik & Gudang',
  };
}

export function mapLocation(row: LocationRow): WarehouseLocation {
  return {
    code: row.code,
    zone: row.zone,
    rack: row.rack ?? '',
    bin: row.bin ?? '',
    description: row.description ?? '',
    isActive: Boolean(row.is_active),
  };
}

export function mapItem(row: ItemRow, priceMap?: Map<string, number>): InventoryItem {
  return {
    id: row.id,
    sku: row.sku,
    name: row.name,
    specification: row.specification ?? '',
    notes: row.notes ?? '',
    category: row.category,
    subCategory: row.sub_category ?? '',
    unit: row.unit,
    allowDecimal: Boolean(row.allow_decimal),
    currentStock: toQty(row.current_stock),
    minStock: toQty(row.min_stock),
    reorderPoint: toQty(row.reorder_point),
    maxStock: toQty(row.max_stock),
    defaultLocationCode: row.default_location_code ?? '',
    unitCost: priceMap?.get(row.id) ?? 0,
    photoId: row.photo_id ?? null,
    trackBatch: Boolean(row.track_batch),
    shelfLifeDays: row.shelf_life_days ?? null,
    criticality: row.criticality,
    machineRef: row.machine_ref ?? '',
    leadTimeDays: Number(row.lead_time_days ?? 0),
    supplierName: row.supplier_name ?? '',
    isActive: Boolean(row.is_active),
    lastInAt: row.last_in_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapBatch(row: BatchRow): StockBatch {
  return {
    id: row.id,
    itemId: row.item_id,
    lotNumber: row.lot_number,
    locationCode: row.location_code,
    manufactureDate: toDateOnly(row.manufacture_date),
    expiryDate: toDateOnly(row.expiry_date),
    quantity: toQty(row.quantity),
    status: row.status,
    supplierRef: row.supplier_ref ?? '',
    receivedAt: row.received_at,
    updatedAt: row.updated_at,
  };
}

export function mapPurchaseRequest(
  row: PurchaseRequestRow,
  priceMap?: Map<string, number>
): PurchaseRequest {
  return {
    id: row.id,
    prNumber: row.pr_number,
    itemId: row.item_id,
    sku: row.sku,
    itemName: row.item_name,
    unit: row.unit,
    criticality: row.criticality,
    currentStockAtCreate: toQty(row.current_stock_at_create),
    reorderPoint: toQty(row.reorder_point),
    requestedQty: toQty(row.requested_qty),
    receivedQty: toQty(row.received_qty),
    estimatedCost: priceMap?.get(row.id) ?? 0,
    supplierName: row.supplier_name ?? '',
    status: row.status,
    notes: row.notes ?? '',
    requestedByName: row.requested_by_name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapTransaction(
  row: TransactionRow,
  attachmentMap?: Map<string, string[]>
): InventoryTransaction {
  const attachments = attachmentMap?.get(row.id);
  return {
    id: row.id,
    groupRef: row.group_ref ?? undefined,
    type: row.type,
    itemId: row.item_id,
    sku: row.sku,
    itemName: row.item_name,
    unit: row.unit,
    posId: row.pos_id,
    lotNumber: row.lot_number,
    expiryDate: toDateOnly(row.expiry_date),
    qty: toQty(row.qty),
    signedDelta: toQty(row.signed_delta),
    balanceBefore: toQty(row.balance_before),
    balanceAfter: toQty(row.balance_after),
    fromLocation: row.from_location ?? undefined,
    toLocation: row.to_location ?? undefined,
    prId: row.pr_id ?? undefined,
    referenceDoc: row.reference_doc ?? '',
    counterparty: row.counterparty ?? '',
    reason: row.reason ?? '',
    notes: row.notes ?? '',
    attachmentIds: attachments && attachments.length > 0 ? attachments : undefined,
    actorName: row.actor_name,
    actorRole: row.actor_role,
    createdAt: row.created_at,
  };
}

export function mapStockCountEntry(row: StockCountEntryRow): StockCountEntry {
  return {
    id: row.id,
    itemId: row.item_id,
    sku: row.sku,
    itemName: row.item_name,
    unit: row.unit,
    allowDecimal: Boolean(row.allow_decimal),
    posId: row.pos_id,
    lotNumber: row.lot_number,
    locationCode: row.location_code,
    expiryDate: toDateOnly(row.expiry_date),
    snapshotSystemQty: toQty(row.snapshot_system_qty),
    systemQtyAtCount: toNullableQty(row.system_qty_at_count),
    physicalQty: toNullableQty(row.physical_qty),
    liveStockAtPost: toNullableQty(row.live_stock_at_post),
    varianceAtPost: toNullableQty(row.variance_at_post),
    hadConflict: Boolean(row.had_conflict),
    adjusted: Boolean(row.adjusted),
    adjustmentTxId: row.adjustment_tx_id ?? null,
    reason: row.reason ?? '',
  };
}

export function mapStockCounts(
  sessions: StockCountRow[],
  entries: StockCountEntryRow[]
): StockCountSession[] {
  const bySession = new Map<string, StockCountEntry[]>();
  for (const raw of entries) {
    const mapped = mapStockCountEntry(raw);
    const list = bySession.get(raw.session_id);
    if (list) list.push(mapped);
    else bySession.set(raw.session_id, [mapped]);
  }
  return sessions.map((s) => ({
    id: s.id,
    code: s.code,
    title: s.title,
    scopeType: s.scope_type,
    scopeValue: s.scope_value ?? '',
    status: s.status,
    createdByName: s.created_by_name,
    postedAt: s.posted_at ?? null,
    createdAt: s.created_at,
    updatedAt: s.updated_at,
    entries: bySession.get(s.id) ?? [],
  }));
}

export function mapMedia(row: MediaRow): MediaAttachment {
  return {
    id: row.id,
    entityType: row.entity_type,
    entityId: row.entity_id,
    mimeType: row.mime_type,
    sizeBytes: Number(row.size_bytes ?? 0),
    uploadedByName: row.uploaded_by_name,
    createdAt: row.created_at,
  };
}

export function formatChartDayLabel(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

export function mapDashboardSummary(raw: RpcDashboardSummaryRow): DashboardSummary {
  return {
    totalSkus: Number(raw.total_skus ?? 0),
    lowOrOut: Number(raw.low_or_out ?? 0),
    criticalAlert: Number(raw.critical_alert ?? 0),
    expiringCount: Number(raw.expiring_count ?? 0),
    openPRs: Number(raw.open_prs ?? 0),
    totalStockValue: toMoney(raw.total_stock_value),
    chartDays: (raw.chart_days ?? []).map((d) => ({
      key: d.key,
      label: formatChartDayLabel(d.key),
      inCount: Number(d.in_count ?? 0),
      outCount: Number(d.out_count ?? 0),
    })),
    recentTransactions: (raw.recent_transactions ?? []).map((t) => mapTransaction(t)),
    fefoAlerts: (raw.fefo_alerts ?? []).map((entry) => ({
      batch: mapBatch(entry.batch),
      itemId: entry.item_id,
      itemName: entry.item_name,
      itemUnit: entry.item_unit,
      daysLeft: entry.days_left === null || entry.days_left === undefined ? null : Number(entry.days_left),
    })),
    priorityStock: (raw.priority_stock ?? []).map((it) => mapItem(it)),
  };
}
