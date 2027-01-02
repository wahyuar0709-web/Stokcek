export type UserRole = 'admin' | 'editor' | 'viewer';

export type ItemCategory = 'raw_material' | 'spare_part' | 'tools_indirect';

export type CriticalityLevel = 'critical' | 'essential' | 'standard';

export type BatchStatus = 'active' | 'quarantine' | 'depleted';

export type TransactionType = 'IN' | 'OUT' | 'TRANSFER' | 'ADJUST' | 'QUARANTINE';

export type StockCountStatus = 'draft' | 'in_progress' | 'completed' | 'cancelled';

export type PurchaseRequestStatus =
  | 'draft'
  | 'submitted'
  | 'approved'
  | 'partial'
  | 'received'
  | 'cancelled';

export interface WarehouseSettings {
  companyName: string;
  expiryWarnDays: number;
  expiryCautionDays: number;
  activeRole: UserRole;
  activeOperatorName: string;
  activeDepartment: string;
}

export interface WarehouseLocation {
  code: string;
  zone: string;
  rack: string;
  bin: string;
  description: string;
  isActive: boolean;
}

export interface InventoryItem {
  id: string;
  sku: string;
  name: string;
  specification?: string;
  notes?: string;
  category: ItemCategory;
  subCategory: string;
  unit: string;
  allowDecimal: boolean;
  currentStock: number;
  minStock: number;
  reorderPoint: number;
  maxStock: number;
  defaultLocationCode: string;
  unitCost: number;
  photoId?: string | null;
  trackBatch: boolean;
  shelfLifeDays: number | null;
  criticality: CriticalityLevel;
  machineRef: string;
  leadTimeDays: number;
  supplierName: string;
  isActive: boolean;
  lastInAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StockBatch {
  id: string;
  itemId: string;
  lotNumber: string;
  locationCode: string;
  manufactureDate: string | null;
  expiryDate: string | null;
  quantity: number;
  status: BatchStatus;
  supplierRef: string;
  receivedAt: string;
  updatedAt: string;
}

export interface InventoryTransaction {
  id: string; // idempotencyKey
  groupRef?: string;
  type: TransactionType;
  itemId: string;
  sku: string;
  itemName: string;
  unit: string;
  posId: string;
  lotNumber: string;
  expiryDate: string | null;
  qty: number; // signed delta for clarity on ADJUST, positive magnitude for IN/OUT/TRANSFER/QUARANTINE
  signedDelta: number; // exact delta applied to item.currentStock
  balanceBefore: number;
  balanceAfter: number;
  fromLocation?: string;
  toLocation?: string;
  prId?: string;
  referenceDoc: string;
  counterparty: string;
  reason: string;
  notes: string;
  attachmentIds?: string[];
  actorName: string;
  actorRole: UserRole;
  createdAt: string;
}

export interface StockCountEntry {
  id: string;
  itemId: string;
  sku: string;
  itemName: string;
  unit: string;
  allowDecimal: boolean;
  posId: string;
  lotNumber: string;
  locationCode: string;
  expiryDate: string | null;
  snapshotSystemQty: number;
  systemQtyAtCount?: number | null;
  physicalQty: number | null;
  liveStockAtPost: number | null;
  varianceAtPost: number | null;
  hadConflict: boolean;
  adjusted: boolean;
  adjustmentTxId: string | null;
  reason: string;
}

export interface StockCountSession {
  id: string;
  code: string;
  title: string;
  scopeType: 'all' | 'zone' | 'category' | 'critical';
  scopeValue: string;
  status: StockCountStatus;
  createdByName: string;
  postedAt: string | null;
  createdAt: string;
  updatedAt: string;
  entries: StockCountEntry[];
}

export interface PurchaseRequest {
  id: string;
  prNumber: string;
  itemId: string;
  sku: string;
  itemName: string;
  unit: string;
  criticality: CriticalityLevel;
  currentStockAtCreate: number;
  reorderPoint: number;
  requestedQty: number;
  receivedQty: number;
  estimatedCost: number;
  supplierName: string;
  status: PurchaseRequestStatus;
  notes: string;
  requestedByName: string;
  createdAt: string;
  updatedAt: string;
}

export interface AuthUser {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface MediaAttachment {
  id: string;
  entityType: 'item' | 'receipt';
  entityId: string;
  mimeType: string;
  sizeBytes: number;
  uploadedByName: string;
  createdAt: string;
}

export interface SyncQueueItem {
  idempotencyKey: string;
  userId?: string;
  kind: 'receive' | 'issue' | 'transfer' | 'quarantine';
  label: string;
  payload: Record<string, unknown>;
  receiptBlob?: Blob;
  receiptMime?: string;
  status: 'pending' | 'syncing' | 'conflict';
  errorMessage?: string;
  createdAt: string;
}

export interface AppNotification {
  id: string;
  severity: 'critical' | 'warning' | 'info';
  kind: 'out_of_stock' | 'low_stock' | 'expired' | 'expiring_soon' | 'sync_conflict';
  title: string;
  message: string;
  itemId?: string;
  route?: AppRoute;
  createdAt: string;
}

export interface WarehouseDatabase {
  schemaVersion: 1;
  settings: WarehouseSettings;
  locations: WarehouseLocation[];
  items: InventoryItem[];
  batches: StockBatch[];
  transactions: InventoryTransaction[];
  stockCounts: StockCountSession[];
  purchaseRequests: PurchaseRequest[];
  media?: MediaAttachment[];
}

export type AppRoute =
  | 'dashboard'
  | 'inventory'
  | 'rack-map'
  | 'transactions'
  | 'opname'
  | 'reorder'
  | 'stock-card'
  | 'labels'
  | 'settings';

export type StockCardTemplate = 'bin-card' | 'ledger' | 'rack-list';

export interface PRPrintItemOverride {
  itemLabel?: string;
  description?: string;
  purpose?: string;
  remarks?: string;
}

export interface PRPrintMeta {
  department: string;
  requestDate: string; // YYYY-MM-DD
  preparedByDate?: string; // DD/MM/YYYY
  expectedDeliveryDate?: string;
  showUnitPrice?: boolean;
  itemOverrides?: Record<string, PRPrintItemOverride>;
}

export type PrintDocument =
  | {
      kind: 'stock-card';
      itemId: string;
      startDate: string;
      endDate: string;
      paperSize?: 'A4' | 'A5';
      template?: StockCardTemplate;
    }
  | {
      kind: 'stock-cards';
      itemIds: string[];
      startDate: string;
      endDate: string;
      paperSize?: 'A4' | 'A5';
      template?: StockCardTemplate;
    }
  | {
      kind: 'rack-lists';
      locationCodes: string[];
      paperSize?: 'A4' | 'A5';
      onlyLowQty?: boolean;
      includeZeroDefault?: boolean;
    }
  | {
      kind: 'labels';
      itemIds: string[];
      format: import('../domain/labelFormats').LabelFormat;
      copies: number;
      infoMode?: import('../domain/labelFormats').LabelInfoMode;
    }
  | {
      kind: 'rack-labels';
      locationCodes: string[];
      format: import('../domain/labelFormats').LabelFormat;
      copies: number;
    }
  | {
      kind: 'purchase-requests';
      prIds: string[];
      meta?: PRPrintMeta;
    };

export const CATEGORY_LABELS: Record<ItemCategory, string> = {
  raw_material: 'Raw Material',
  spare_part: 'Spare Part / MRO',
  tools_indirect: 'Tools & Indirect',
};

export const CRITICALITY_LABELS: Record<CriticalityLevel, string> = {
  critical: 'Kritis',
  essential: 'Esensial',
  standard: 'Standar',
};

export const ROLE_LABELS: Record<UserRole, string> = {
  admin: 'Admin',
  editor: 'Editor',
  viewer: 'Viewer',
};

export const PR_STATUS_LABELS: Record<PurchaseRequestStatus, string> = {
  draft: 'Draft',
  submitted: 'Diajukan',
  approved: 'Disetujui',
  partial: 'Diterima Sebagian',
  received: 'Selesai Diterima',
  cancelled: 'Dibatalkan',
};

export const OPNAME_STATUS_LABELS: Record<StockCountStatus, string> = {
  draft: 'Draft',
  in_progress: 'Sedang Dihitung',
  completed: 'Selesai & Dikunci',
  cancelled: 'Dibatalkan',
};

export const TX_TYPE_LABELS: Record<TransactionType, string> = {
  IN: 'Barang Masuk',
  OUT: 'Barang Keluar',
  TRANSFER: 'Transfer Bin',
  ADJUST: 'Penyesuaian',
  QUARANTINE: 'Karantina',
};

export const UNIT_OPTIONS = [
  'PCS',
  'SET',
  'UNIT',
  'PSG',
  'EA',
  'PACK',
  'BOX',
  'DUS',
  'RIM',
  'DZ',
  'ROLL',
  'LEMBAR',
  'BATANG',
  'BUKU',
  'KG',
  'GRAM',
  'GR',
  'LITER',
  'ML',
  'METER',
  'M',
  'CM',
  'MM',
  'JERIGEN',
  'PAIL',
  'GALON',
  'BOTOL',
  'CAN',
  'TABUNG',
  'TUBE',
  'BAG',
  'SAK',
  'IKAT',
  'BUNGKUS',
  'STRIP',
  'LOT',
];
