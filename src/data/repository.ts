import { getTodayWIB, isValidISODate } from '../domain/dates';
import { allocateFEFO, isPositionExpired } from '../domain/fefo';
import { addQty, roundQty, subQty, validateQty } from '../domain/qty';
import {
  ALLOWED_PR_TRANSITIONS,
  canWrite,
  generateDocCode,
  generateIdempotencyKey,
  isAdminRole,
  normalizeLocationCode,
  normalizeSku,
  validateLocationCodeFormat,
  validateSkuFormat,
} from '../domain/validation';
import type {
  CriticalityLevel,
  InventoryItem,
  InventoryTransaction,
  ItemCategory,
  PurchaseRequest,
  PurchaseRequestStatus,
  StockBatch,
  StockCountEntry,
  StockCountSession,
  WarehouseDatabase,
  WarehouseLocation,
  WarehouseSettings,
} from '../types/inventory';
import { createSeedDatabase } from './seed';

export const STORAGE_KEY = 'stokcek_db_v1';

export class DomainError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DomainError';
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function validateDatabaseSchema(data: unknown): data is WarehouseDatabase {
  if (!isObject(data)) return false;
  if (data.schemaVersion !== 1) return false;
  if (!isObject(data.settings)) return false;
  if (!Array.isArray(data.locations)) return false;
  if (!Array.isArray(data.items)) return false;
  if (!Array.isArray(data.batches)) return false;
  if (!Array.isArray(data.transactions)) return false;
  if (!Array.isArray(data.stockCounts)) return false;
  if (!Array.isArray(data.purchaseRequests)) return false;
  return true;
}

export function recomputeItemStock(batches: StockBatch[], itemId: string): number {
  return roundQty(
    batches
      .filter((b) => b.itemId === itemId && b.status !== 'depleted')
      .reduce((sum, b) => addQty(sum, b.quantity), 0)
  );
}

export function loadDatabase(): WarehouseDatabase {
  if (typeof window === 'undefined') {
    return createSeedDatabase();
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const seed = createSeedDatabase();
      saveDatabase(seed);
      return seed;
    }
    const parsed: unknown = JSON.parse(raw);
    if (!validateDatabaseSchema(parsed)) {
      const seed = createSeedDatabase();
      saveDatabase(seed);
      return seed;
    }
    return parsed;
  } catch {
    return createSeedDatabase();
  }
}

export function saveDatabase(db: WarehouseDatabase): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
  } catch {
    throw new DomainError(
      'Penyimpanan lokal browser penuh. Ekspor backup JSON lalu bersihkan ruang penyimpanan.'
    );
  }
}

function assertWriter(db: WarehouseDatabase): void {
  if (!canWrite(db.settings.activeRole)) {
    throw new DomainError(
      'Peran Viewer hanya memiliki akses baca. Ubah peran ke Editor atau Admin untuk menyimpan perubahan.'
    );
  }
}

function assertAdmin(db: WarehouseDatabase): void {
  if (!isAdminRole(db.settings.activeRole)) {
    throw new DomainError('Aksi ini hanya dapat dilakukan oleh peran Admin.');
  }
}

export function updateSettingsOp(
  db: WarehouseDatabase,
  patch: Partial<WarehouseSettings>
): WarehouseDatabase {
  const onlySession =
    Object.keys(patch).every(
      (k) =>
        k === 'activeRole' ||
        k === 'activeOperatorName' ||
        k === 'activeDepartment'
    );
  if (!onlySession) {
    assertAdmin(db);
  }
  const warn = patch.expiryWarnDays ?? db.settings.expiryWarnDays;
  const caution = patch.expiryCautionDays ?? db.settings.expiryCautionDays;
  if (warn < 1 || warn > 365 || caution < warn || caution > 730) {
    throw new DomainError(
      'Ambang peringatan kedaluwarsa tidak valid (pastikan Hari Peringatan ≤ Hari Waspada).'
    );
  }
  return {
    ...db,
    settings: {
      ...db.settings,
      ...patch,
      companyName: (patch.companyName ?? db.settings.companyName).trim() || 'PT Rayard Deli Indonesia',
      activeOperatorName:
        (patch.activeOperatorName ?? db.settings.activeOperatorName).trim() || 'Operator Gudang',
      activeDepartment:
        (patch.activeDepartment ?? db.settings.activeDepartment).trim() || 'Logistik & Gudang',
    },
  };
}

export function upsertLocationOp(
  db: WarehouseDatabase,
  payload: Omit<WarehouseLocation, 'code'> & { code: string; originalCode?: string }
): WarehouseDatabase {
  assertWriter(db);
  const code = normalizeLocationCode(payload.code);
  const err = validateLocationCodeFormat(code);
  if (err) throw new DomainError(err);

  const isEdit = Boolean(payload.originalCode);
  const orig = payload.originalCode ? normalizeLocationCode(payload.originalCode) : null;

  if ((!isEdit || orig !== code) && db.locations.some((l) => l.code === code)) {
    throw new DomainError(`Kode lokasi "${code}" sudah terdaftar.`);
  }

  const record: WarehouseLocation = {
    code,
    zone: payload.zone.trim().toUpperCase() || code.split('-')[0] || 'UMUM',
    rack: payload.rack.trim().toUpperCase(),
    bin: payload.bin.trim().toUpperCase(),
    description: payload.description.trim(),
    isActive: payload.isActive,
  };

  if (isEdit && orig) {
    const locations = db.locations.map((l) => (l.code === orig ? record : l));
    const batches =
      orig !== code
        ? db.batches.map((b) => (b.locationCode === orig ? { ...b, locationCode: code } : b))
        : db.batches;
    const items =
      orig !== code
        ? db.items.map((it) =>
            it.defaultLocationCode === orig ? { ...it, defaultLocationCode: code } : it
          )
        : db.items;
    return { ...db, locations, batches, items };
  }

  return { ...db, locations: [...db.locations, record] };
}

export function deleteLocationOp(db: WarehouseDatabase, code: string): WarehouseDatabase {
  assertWriter(db);
  const norm = normalizeLocationCode(code);
  const hasStock = db.batches.some(
    (b) => b.locationCode === norm && b.status !== 'depleted' && b.quantity > 0
  );
  if (hasStock) {
    throw new DomainError(
      `Lokasi "${norm}" masih menampung stok aktif/karantina dan tidak dapat dihapus.`
    );
  }
  return { ...db, locations: db.locations.filter((l) => l.code !== norm) };
}

export interface UpsertItemPayload {
  id?: string;
  sku: string;
  name: string;
  category: ItemCategory;
  subCategory: string;
  unit: string;
  allowDecimal: boolean;
  minStock: number;
  reorderPoint: number;
  maxStock: number;
  defaultLocationCode: string;
  unitCost: number;
  trackBatch: boolean;
  shelfLifeDays: number | null;
  criticality: CriticalityLevel;
  machineRef: string;
  leadTimeDays: number;
  supplierName: string;
}

export function upsertItemOp(
  db: WarehouseDatabase,
  payload: UpsertItemPayload
): { db: WarehouseDatabase; item: InventoryItem } {
  assertWriter(db);
  const sku = normalizeSku(payload.sku);
  const skuErr = validateSkuFormat(sku);
  if (skuErr) throw new DomainError(skuErr);

  const name = payload.name.trim();
  if (name.length < 2) throw new DomainError('Nama barang minimal 2 karakter.');

  const duplicate = db.items.find(
    (it) => it.sku === sku && it.id !== payload.id
  );
  if (duplicate) {
    throw new DomainError(`Kode SKU "${sku}" sudah digunakan oleh "${duplicate.name}".`);
  }

  const locCode = normalizeLocationCode(payload.defaultLocationCode);
  if (!db.locations.some((l) => l.code === locCode)) {
    throw new DomainError(`Lokasi rak default "${locCode}" belum terdaftar.`);
  }

  if (payload.minStock < 0 || payload.reorderPoint < 0 || payload.maxStock < 0) {
    throw new DomainError('Batas stok minimum, ROP, dan maksimum tidak boleh negatif.');
  }
  if (payload.maxStock > 0 && payload.reorderPoint > payload.maxStock) {
    throw new DomainError('Reorder Point (ROP) tidak boleh melebihi Stok Maksimum.');
  }
  if (payload.unitCost < 0) {
    throw new DomainError('Harga satuan tidak boleh negatif.');
  }

  const now = new Date().toISOString();

  if (payload.id) {
    const existing = db.items.find((it) => it.id === payload.id);
    if (!existing) throw new DomainError('Data barang tidak ditemukan.');
    const updated: InventoryItem = {
      ...existing,
      sku,
      name,
      category: payload.category,
      subCategory: payload.subCategory.trim(),
      unit: payload.unit.trim().toUpperCase(),
      allowDecimal: payload.allowDecimal,
      minStock: roundQty(payload.minStock),
      reorderPoint: roundQty(payload.reorderPoint),
      maxStock: roundQty(payload.maxStock),
      defaultLocationCode: locCode,
      unitCost: Math.max(0, Math.round(payload.unitCost)),
      trackBatch: payload.trackBatch,
      shelfLifeDays: payload.trackBatch ? payload.shelfLifeDays : null,
      criticality: payload.criticality,
      machineRef: payload.machineRef.trim(),
      leadTimeDays: Math.max(0, Math.round(payload.leadTimeDays)),
      supplierName: payload.supplierName.trim(),
      updatedAt: now,
    };
    return {
      db: {
        ...db,
        items: db.items.map((it) => (it.id === existing.id ? updated : it)),
      },
      item: updated,
    };
  }

  const newItem: InventoryItem = {
    id: generateIdempotencyKey('ITM').toLowerCase(),
    sku,
    name,
    category: payload.category,
    subCategory: payload.subCategory.trim(),
    unit: payload.unit.trim().toUpperCase(),
    allowDecimal: payload.allowDecimal,
    currentStock: 0,
    minStock: roundQty(payload.minStock),
    reorderPoint: roundQty(payload.reorderPoint),
    maxStock: roundQty(payload.maxStock),
    defaultLocationCode: locCode,
    unitCost: Math.max(0, Math.round(payload.unitCost)),
    trackBatch: payload.trackBatch,
    shelfLifeDays: payload.trackBatch ? payload.shelfLifeDays : null,
    criticality: payload.criticality,
    machineRef: payload.machineRef.trim(),
    leadTimeDays: Math.max(0, Math.round(payload.leadTimeDays)),
    supplierName: payload.supplierName.trim(),
    isActive: true,
    createdAt: now,
    updatedAt: now,
  };

  return {
    db: { ...db, items: [newItem, ...db.items] },
    item: newItem,
  };
}

export function setItemActiveOp(
  db: WarehouseDatabase,
  itemId: string,
  isActive: boolean
): WarehouseDatabase {
  assertWriter(db);
  const item = db.items.find((it) => it.id === itemId);
  if (!item) throw new DomainError('Barang tidak ditemukan.');
  if (!isActive && item.currentStock > 0) {
    throw new DomainError(
      `Barang "${item.sku}" masih memiliki saldo ${item.currentStock} ${item.unit}. Kosongkan stok terlebih dahulu sebelum menonaktifkan.`
    );
  }
  const now = new Date().toISOString();
  return {
    ...db,
    items: db.items.map((it) =>
      it.id === itemId ? { ...it, isActive, updatedAt: now } : it
    ),
  };
}

export interface ReceiveStockPayload {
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
}

export function receiveStockOp(
  db: WarehouseDatabase,
  payload: ReceiveStockPayload
): { db: WarehouseDatabase; tx: InventoryTransaction; duplicate?: boolean } {
  assertWriter(db);

  const dup = db.transactions.find((t) => t.id === payload.idempotencyKey);
  if (dup) return { db, tx: dup, duplicate: true };

  const item = db.items.find((it) => it.id === payload.itemId);
  if (!item) throw new DomainError('Barang tidak ditemukan.');

  const qtyErr = validateQty(payload.qty, item.allowDecimal);
  if (qtyErr) throw new DomainError(qtyErr);

  const locCode = normalizeLocationCode(payload.locationCode);
  if (!db.locations.some((l) => l.code === locCode)) {
    throw new DomainError(`Lokasi rak "${locCode}" tidak ditemukan.`);
  }

  const lotNumber = item.trackBatch ? payload.lotNumber.trim().toUpperCase() : 'STD';
  if (item.trackBatch) {
    if (!lotNumber) throw new DomainError('Nomor Lot/Batch wajib diisi untuk barang ber-batch.');
    if (!payload.expiryDate || !isValidISODate(payload.expiryDate)) {
      throw new DomainError('Tanggal kedaluwarsa (YYYY-MM-DD) wajib diisi untuk barang ber-batch.');
    }
    if (payload.manufactureDate && isValidISODate(payload.manufactureDate)) {
      if (payload.manufactureDate > payload.expiryDate) {
        throw new DomainError('Tanggal produksi tidak boleh lebih baru dari tanggal kedaluwarsa.');
      }
    }
  }

  const qty = roundQty(payload.qty);
  const now = new Date().toISOString();
  const expiryDate = item.trackBatch ? payload.expiryDate : null;
  const manufactureDate = item.trackBatch ? payload.manufactureDate : null;

  let batches = [...db.batches];
  let existingPos = batches.find(
    (b) =>
      b.itemId === item.id &&
      b.lotNumber === lotNumber &&
      b.locationCode === locCode &&
      b.expiryDate === expiryDate &&
      b.status !== 'quarantine'
  );

  if (existingPos) {
    batches = batches.map((b) =>
      b.id === existingPos!.id
        ? {
            ...b,
            quantity: addQty(b.quantity, qty),
            status: 'active',
            supplierRef: payload.supplierRef.trim() || b.supplierRef,
            updatedAt: now,
          }
        : b
    );
  } else {
    existingPos = {
      id: generateIdempotencyKey('POS').toLowerCase(),
      itemId: item.id,
      lotNumber,
      locationCode: locCode,
      manufactureDate,
      expiryDate,
      quantity: qty,
      status: 'active',
      supplierRef: payload.supplierRef.trim(),
      receivedAt: now,
      updatedAt: now,
    };
    batches = [existingPos, ...batches];
  }

  const balanceBefore = item.currentStock;
  const balanceAfter = recomputeItemStock(batches, item.id);

  const tx: InventoryTransaction = {
    id: payload.idempotencyKey,
    type: 'IN',
    itemId: item.id,
    sku: item.sku,
    itemName: item.name,
    unit: item.unit,
    posId: existingPos.id,
    lotNumber,
    expiryDate,
    qty,
    signedDelta: qty,
    balanceBefore,
    balanceAfter,
    toLocation: locCode,
    prId: payload.prId || undefined,
    referenceDoc: payload.supplierRef.trim() || 'Penerimaan',
    counterparty: payload.counterparty.trim() || item.supplierName || 'Supplier',
    reason: payload.prId ? 'Penerimaan dari PR' : 'Barang Masuk',
    notes: payload.notes.trim(),
    actorName: db.settings.activeOperatorName,
    actorRole: db.settings.activeRole,
    createdAt: now,
  };

  let purchaseRequests = db.purchaseRequests;
  if (payload.prId) {
    const pr = db.purchaseRequests.find((p) => p.id === payload.prId);
    if (pr && (pr.status === 'approved' || pr.status === 'partial')) {
      const nextReceived = addQty(pr.receivedQty, qty);
      const nextStatus: PurchaseRequestStatus =
        nextReceived >= pr.requestedQty ? 'received' : 'partial';
      purchaseRequests = db.purchaseRequests.map((p) =>
        p.id === pr.id
          ? { ...p, receivedQty: nextReceived, status: nextStatus, updatedAt: now }
          : p
      );
    }
  }

  return {
    db: {
      ...db,
      items: db.items.map((it) =>
        it.id === item.id ? { ...it, currentStock: balanceAfter, updatedAt: now } : it
      ),
      batches,
      transactions: [tx, ...db.transactions],
      purchaseRequests,
    },
    tx,
  };
}

export interface IssueStockPayload {
  idempotencyKey: string;
  itemId: string;
  qty: number;
  mode: 'normal_fefo' | 'quarantine_scrap';
  specificPosId?: string;
  referenceDoc: string;
  counterparty: string;
  reason: string;
  notes: string;
}

export function issueStockOp(
  db: WarehouseDatabase,
  payload: IssueStockPayload
): { db: WarehouseDatabase; txs: InventoryTransaction[]; duplicate?: boolean } {
  assertWriter(db);

  const dup = db.transactions.find(
    (t) => t.id === payload.idempotencyKey || t.groupRef === payload.idempotencyKey
  );
  if (dup) return { db, txs: [dup], duplicate: true };

  const item = db.items.find((it) => it.id === payload.itemId);
  if (!item) throw new DomainError('Barang tidak ditemukan.');

  const qtyErr = validateQty(payload.qty, item.allowDecimal);
  if (qtyErr) throw new DomainError(qtyErr);

  const qty = roundQty(payload.qty);
  const now = new Date().toISOString();
  const today = getTodayWIB();
  let batches = [...db.batches];
  let runningBalance = item.currentStock;
  const txs: InventoryTransaction[] = [];

  if (payload.mode === 'quarantine_scrap') {
    const pos = batches.find((b) => b.id === payload.specificPosId && b.itemId === item.id);
    if (!pos) throw new DomainError('Pilih posisi batch karantina/kedaluwarsa yang valid.');
    if (pos.status !== 'quarantine' && !isPositionExpired(pos, today)) {
      throw new DomainError('Mode ini khusus untuk batch berstatus Karantina atau Kedaluwarsa.');
    }
    if (!payload.reason.trim()) {
      throw new DomainError('Alasan pemusnahan/retur karantina wajib diisi.');
    }
    if (qty > pos.quantity) {
      throw new DomainError(`Jumlah melebihi saldo posisi (${pos.quantity} ${item.unit}).`);
    }
    const nextQty = subQty(pos.quantity, qty);
    batches = batches.map((b) =>
      b.id === pos.id
        ? { ...b, quantity: nextQty, status: nextQty === 0 ? 'depleted' : b.status, updatedAt: now }
        : b
    );
    const balanceAfter = recomputeItemStock(batches, item.id);
    txs.push({
      id: payload.idempotencyKey,
      groupRef: payload.idempotencyKey,
      type: 'OUT',
      itemId: item.id,
      sku: item.sku,
      itemName: item.name,
      unit: item.unit,
      posId: pos.id,
      lotNumber: pos.lotNumber,
      expiryDate: pos.expiryDate,
      qty,
      signedDelta: -qty,
      balanceBefore: runningBalance,
      balanceAfter,
      fromLocation: pos.locationCode,
      referenceDoc: payload.referenceDoc.trim() || 'SCRAP',
      counterparty: payload.counterparty.trim() || 'Karantina / Retur',
      reason: payload.reason.trim(),
      notes: payload.notes.trim(),
      actorName: db.settings.activeOperatorName,
      actorRole: db.settings.activeRole,
      createdAt: now,
    });
    runningBalance = balanceAfter;
  } else {
    let slices: Array<{ batch: StockBatch; qty: number }> = [];
    if (payload.specificPosId) {
      const pos = batches.find((b) => b.id === payload.specificPosId && b.itemId === item.id);
      if (!pos || pos.status !== 'active' || pos.quantity <= 0) {
        throw new DomainError('Posisi stok yang dipilih tidak tersedia untuk pengeluaran normal.');
      }
      if (isPositionExpired(pos, today)) {
        throw new DomainError(
          `Lot ${pos.lotNumber} sudah kedaluwarsa (${pos.expiryDate}) dan diblokir dari pengeluaran normal.`
        );
      }
      if (qty > pos.quantity) {
        throw new DomainError(
          `Saldo Lot ${pos.lotNumber} hanya ${pos.quantity} ${item.unit}. Gunakan mode FEFO Otomatis untuk membagi lintas batch.`
        );
      }
      slices = [{ batch: pos, qty }];
    } else {
      const alloc = allocateFEFO(batches, item.id, qty, today);
      if (alloc.shortfall > 0) {
        throw new DomainError(
          `Stok aktif siap pakai tidak mencukupi (tersedia ${alloc.availableTotal} ${item.unit}, diminta ${qty} ${item.unit}). Batch kedaluwarsa/karantina otomatis dikecualikan.`
        );
      }
      slices = alloc.slices;
    }

    slices.forEach((slice, idx) => {
      const nextPosQty = subQty(slice.batch.quantity, slice.qty);
      batches = batches.map((b) =>
        b.id === slice.batch.id
          ? {
              ...b,
              quantity: nextPosQty,
              status: nextPosQty === 0 ? 'depleted' : 'active',
              updatedAt: now,
            }
          : b
      );
      const balanceBefore = runningBalance;
      const balanceAfter = subQty(balanceBefore, slice.qty);
      runningBalance = balanceAfter;
      txs.push({
        id: slices.length === 1 ? payload.idempotencyKey : `${payload.idempotencyKey}-${idx + 1}`,
        groupRef: payload.idempotencyKey,
        type: 'OUT',
        itemId: item.id,
        sku: item.sku,
        itemName: item.name,
        unit: item.unit,
        posId: slice.batch.id,
        lotNumber: slice.batch.lotNumber,
        expiryDate: slice.batch.expiryDate,
        qty: slice.qty,
        signedDelta: -slice.qty,
        balanceBefore,
        balanceAfter,
        fromLocation: slice.batch.locationCode,
        referenceDoc: payload.referenceDoc.trim() || 'Pengeluaran',
        counterparty: payload.counterparty.trim() || db.settings.activeDepartment,
        reason: payload.reason.trim() || (slices.length > 1 ? 'Pemakaian FEFO (Split)' : 'Pemakaian'),
        notes: payload.notes.trim(),
        actorName: db.settings.activeOperatorName,
        actorRole: db.settings.activeRole,
        createdAt: now,
      });
    });
  }

  return {
    db: {
      ...db,
      items: db.items.map((it) =>
        it.id === item.id ? { ...it, currentStock: runningBalance, updatedAt: now } : it
      ),
      batches,
      transactions: [...txs.reverse(), ...db.transactions],
    },
    txs,
  };
}

export interface TransferStockPayload {
  idempotencyKey: string;
  posId: string;
  toLocationCode: string;
  qty: number;
  referenceDoc: string;
  notes: string;
}

export function transferStockOp(
  db: WarehouseDatabase,
  payload: TransferStockPayload
): { db: WarehouseDatabase; tx: InventoryTransaction } {
  assertWriter(db);
  const dup = db.transactions.find((t) => t.id === payload.idempotencyKey);
  if (dup) return { db, tx: dup };

  const source = db.batches.find((b) => b.id === payload.posId);
  if (!source || source.status === 'depleted' || source.quantity <= 0) {
    throw new DomainError('Posisi stok asal tidak ditemukan atau kosong.');
  }
  const item = db.items.find((it) => it.id === source.itemId);
  if (!item) throw new DomainError('Barang tidak ditemukan.');

  const qtyErr = validateQty(payload.qty, item.allowDecimal);
  if (qtyErr) throw new DomainError(qtyErr);

  const qty = roundQty(payload.qty);
  if (qty > source.quantity) {
    throw new DomainError(`Jumlah transfer melebihi saldo lokasi asal (${source.quantity} ${item.unit}).`);
  }

  const toLoc = normalizeLocationCode(payload.toLocationCode);
  if (!db.locations.some((l) => l.code === toLoc)) {
    throw new DomainError(`Lokasi tujuan "${toLoc}" belum terdaftar.`);
  }
  if (toLoc === source.locationCode) {
    throw new DomainError('Lokasi tujuan tidak boleh sama dengan lokasi asal.');
  }

  const now = new Date().toISOString();
  let batches = [...db.batches];
  const nextSrcQty = subQty(source.quantity, qty);
  batches = batches.map((b) =>
    b.id === source.id
      ? {
          ...b,
          quantity: nextSrcQty,
          status: nextSrcQty === 0 ? 'depleted' : b.status,
          updatedAt: now,
        }
      : b
  );

  const dest = batches.find(
    (b) =>
      b.itemId === item.id &&
      b.lotNumber === source.lotNumber &&
      b.expiryDate === source.expiryDate &&
      b.locationCode === toLoc &&
      b.status === source.status
  );

  let destId: string;
  if (dest) {
    destId = dest.id;
    batches = batches.map((b) =>
      b.id === dest.id ? { ...b, quantity: addQty(b.quantity, qty), updatedAt: now } : b
    );
  } else {
    destId = generateIdempotencyKey('POS').toLowerCase();
    batches = [
      {
        id: destId,
        itemId: item.id,
        lotNumber: source.lotNumber,
        locationCode: toLoc,
        manufactureDate: source.manufactureDate,
        expiryDate: source.expiryDate,
        quantity: qty,
        status: source.status,
        supplierRef: source.supplierRef,
        receivedAt: source.receivedAt,
        updatedAt: now,
      },
      ...batches,
    ];
  }

  const totalAfter = recomputeItemStock(batches, item.id);
  const tx: InventoryTransaction = {
    id: payload.idempotencyKey,
    type: 'TRANSFER',
    itemId: item.id,
    sku: item.sku,
    itemName: item.name,
    unit: item.unit,
    posId: destId,
    lotNumber: source.lotNumber,
    expiryDate: source.expiryDate,
    qty,
    signedDelta: 0,
    balanceBefore: item.currentStock,
    balanceAfter: totalAfter,
    fromLocation: source.locationCode,
    toLocation: toLoc,
    referenceDoc: payload.referenceDoc.trim() || 'Transfer Bin',
    counterparty: 'Internal Gudang',
    reason: 'Perpindahan Lokasi Rak',
    notes: payload.notes.trim(),
    actorName: db.settings.activeOperatorName,
    actorRole: db.settings.activeRole,
    createdAt: now,
  };

  return {
    db: {
      ...db,
      items: db.items.map((it) =>
        it.id === item.id ? { ...it, currentStock: totalAfter, updatedAt: now } : it
      ),
      batches,
      transactions: [tx, ...db.transactions],
    },
    tx,
  };
}

export function toggleQuarantineOp(
  db: WarehouseDatabase,
  posId: string,
  targetStatus: 'active' | 'quarantine',
  reason: string
): WarehouseDatabase {
  assertWriter(db);
  const pos = db.batches.find((b) => b.id === posId);
  if (!pos || pos.status === 'depleted' || pos.quantity <= 0) {
    throw new DomainError('Posisi stok tidak ditemukan atau kosong.');
  }
  const item = db.items.find((it) => it.id === pos.itemId);
  if (!item) throw new DomainError('Barang tidak ditemukan.');
  if (!reason.trim()) {
    throw new DomainError('Alasan perubahan status karantina wajib diisi.');
  }

  const now = new Date().toISOString();
  const batches = db.batches.map((b) =>
    b.id === pos.id ? { ...b, status: targetStatus, updatedAt: now } : b
  );
  const tx: InventoryTransaction = {
    id: generateIdempotencyKey('TX'),
    type: 'QUARANTINE',
    itemId: item.id,
    sku: item.sku,
    itemName: item.name,
    unit: item.unit,
    posId: pos.id,
    lotNumber: pos.lotNumber,
    expiryDate: pos.expiryDate,
    qty: pos.quantity,
    signedDelta: 0,
    balanceBefore: item.currentStock,
    balanceAfter: item.currentStock,
    fromLocation: pos.locationCode,
    toLocation: pos.locationCode,
    referenceDoc: targetStatus === 'quarantine' ? 'KARANTINA' : 'RILIS-QC',
    counterparty: 'QC / Gudang',
    reason: reason.trim(),
    notes:
      targetStatus === 'quarantine'
        ? 'Batch diblokir dari pengeluaran produksi normal.'
        : 'Batch dikembalikan ke status aktif.',
    actorName: db.settings.activeOperatorName,
    actorRole: db.settings.activeRole,
    createdAt: now,
  };

  return {
    ...db,
    batches,
    transactions: [tx, ...db.transactions],
  };
}

export function createStockCountOp(
  db: WarehouseDatabase,
  payload: {
    title: string;
    scopeType: 'all' | 'zone' | 'category' | 'critical';
    scopeValue: string;
  }
): { db: WarehouseDatabase; session: StockCountSession } {
  assertWriter(db);
  const title = payload.title.trim();
  if (!title) throw new DomainError('Judul sesi Stock Opname wajib diisi.');

  const activeItems = new Map(db.items.filter((it) => it.isActive).map((it) => [it.id, it]));
  const candidatePositions = db.batches.filter((b) => {
    const item = activeItems.get(b.itemId);
    if (!item || b.status === 'depleted') return false;
    if (payload.scopeType === 'zone') {
      const loc = db.locations.find((l) => l.code === b.locationCode);
      return (loc?.zone ?? b.locationCode.split('-')[0]) === payload.scopeValue;
    }
    if (payload.scopeType === 'category') return item.category === payload.scopeValue;
    if (payload.scopeType === 'critical') return item.criticality === 'critical';
    return true;
  });

  // Include active items with 0 stock if scope matches (so missing physical items can be found!)
  const coveredItemIds = new Set(candidatePositions.map((p) => p.itemId));
  const entries: StockCountEntry[] = candidatePositions.map((pos) => {
    const item = activeItems.get(pos.itemId)!;
    return {
      id: generateIdempotencyKey('SOE').toLowerCase(),
      itemId: item.id,
      sku: item.sku,
      itemName: item.name,
      unit: item.unit,
      allowDecimal: item.allowDecimal,
      posId: pos.id,
      lotNumber: pos.lotNumber,
      locationCode: pos.locationCode,
      expiryDate: pos.expiryDate,
      snapshotSystemQty: pos.quantity,
      physicalQty: null,
      liveStockAtPost: null,
      varianceAtPost: null,
      hadConflict: false,
      adjusted: false,
      adjustmentTxId: null,
      reason: '',
    };
  });

  for (const item of activeItems.values()) {
    if (coveredItemIds.has(item.id)) continue;
    const match =
      payload.scopeType === 'all' ||
      (payload.scopeType === 'category' && item.category === payload.scopeValue) ||
      (payload.scopeType === 'critical' && item.criticality === 'critical') ||
      (payload.scopeType === 'zone' &&
        (db.locations.find((l) => l.code === item.defaultLocationCode)?.zone ??
          item.defaultLocationCode.split('-')[0]) === payload.scopeValue);
    if (!match) continue;
    const fallbackPos = db.batches.find((b) => b.itemId === item.id);
    entries.push({
      id: generateIdempotencyKey('SOE').toLowerCase(),
      itemId: item.id,
      sku: item.sku,
      itemName: item.name,
      unit: item.unit,
      allowDecimal: item.allowDecimal,
      posId: fallbackPos?.id ?? `new-${item.id}`,
      lotNumber: fallbackPos?.lotNumber ?? (item.trackBatch ? 'LOT-OPNAME' : 'STD'),
      locationCode: fallbackPos?.locationCode ?? item.defaultLocationCode,
      expiryDate: fallbackPos?.expiryDate ?? null,
      snapshotSystemQty: 0,
      physicalQty: null,
      liveStockAtPost: null,
      varianceAtPost: null,
      hadConflict: false,
      adjusted: false,
      adjustmentTxId: null,
      reason: '',
    });
  }

  if (entries.length === 0) {
    throw new DomainError('Tidak ada item atau posisi stok yang sesuai cakupan opname ini.');
  }

  const now = new Date().toISOString();
  const session: StockCountSession = {
    id: generateIdempotencyKey('SO').toLowerCase(),
    code: generateDocCode('SO'),
    title,
    scopeType: payload.scopeType,
    scopeValue: payload.scopeValue,
    status: 'in_progress',
    createdByName: db.settings.activeOperatorName,
    postedAt: null,
    createdAt: now,
    updatedAt: now,
    entries,
  };

  return { db: { ...db, stockCounts: [session, ...db.stockCounts] }, session };
}

export function updateStockCountEntryOp(
  db: WarehouseDatabase,
  sessionId: string,
  entryId: string,
  physicalQty: number | null,
  reason: string
): WarehouseDatabase {
  assertWriter(db);
  const session = db.stockCounts.find((s) => s.id === sessionId);
  if (!session) throw new DomainError('Sesi opname tidak ditemukan.');
  if (session.status === 'completed' || session.status === 'cancelled') {
    throw new DomainError('Sesi opname sudah dikunci dan tidak dapat diubah.');
  }
  const entry = session.entries.find((e) => e.id === entryId);
  if (!entry) throw new DomainError('Baris opname tidak ditemukan.');

  if (physicalQty !== null) {
    const err = validateQty(physicalQty, entry.allowDecimal, { allowZero: true });
    if (err) throw new DomainError(err);
  }

  const now = new Date().toISOString();
  return {
    ...db,
    stockCounts: db.stockCounts.map((s) =>
      s.id === sessionId
        ? {
            ...s,
            updatedAt: now,
            entries: s.entries.map((e) =>
              e.id === entryId
                ? { ...e, physicalQty: physicalQty === null ? null : roundQty(physicalQty), reason }
                : e
            ),
          }
        : s
    ),
  };
}

export function postStockCountOp(
  db: WarehouseDatabase,
  sessionId: string
): { db: WarehouseDatabase; adjustedCount: number; conflictCount: number } {
  assertWriter(db);
  const session = db.stockCounts.find((s) => s.id === sessionId);
  if (!session) throw new DomainError('Sesi opname tidak ditemukan.');
  if (session.status === 'completed' || session.status === 'cancelled') {
    throw new DomainError('Sesi opname ini sudah selesai atau dibatalkan.');
  }

  const uncounted = session.entries.filter((e) => e.physicalQty === null);
  if (uncounted.length > 0) {
    throw new DomainError(
      `Masih ada ${uncounted.length} posisi yang belum diisi hasil hitung fisiknya.`
    );
  }

  const now = new Date().toISOString();
  let batches = [...db.batches];
  let items = [...db.items];
  const newTxs: InventoryTransaction[] = [];
  let adjustedCount = 0;
  let conflictCount = 0;

  const updatedEntries = session.entries.map((entry) => {
    if (entry.adjusted) return entry;
    const item = items.find((it) => it.id === entry.itemId);
    if (!item) return entry;

    let pos = batches.find((b) => b.id === entry.posId);
    const liveQty = pos && pos.status !== 'depleted' ? pos.quantity : 0;
    const physicalQty = roundQty(entry.physicalQty ?? 0);
    const variance = subQty(physicalQty, liveQty);
    const hadConflict = liveQty !== entry.snapshotSystemQty;
    if (hadConflict) conflictCount++;

    let txId: string | null = null;
    if (variance !== 0) {
      adjustedCount++;
      const balanceBefore = item.currentStock;
      if (pos) {
        batches = batches.map((b) =>
          b.id === pos!.id
            ? {
                ...b,
                quantity: physicalQty,
                status: physicalQty === 0 ? 'depleted' : b.status === 'depleted' ? 'active' : b.status,
                updatedAt: now,
              }
            : b
        );
      } else {
        const newPos: StockBatch = {
          id: generateIdempotencyKey('POS').toLowerCase(),
          itemId: item.id,
          lotNumber: entry.lotNumber,
          locationCode: entry.locationCode,
          manufactureDate: null,
          expiryDate: entry.expiryDate,
          quantity: physicalQty,
          status: physicalQty === 0 ? 'depleted' : 'active',
          supplierRef: session.code,
          receivedAt: now,
          updatedAt: now,
        };
        batches = [newPos, ...batches];
        pos = newPos;
      }

      const balanceAfter = recomputeItemStock(batches, item.id);
      items = items.map((it) =>
        it.id === item.id ? { ...it, currentStock: balanceAfter, updatedAt: now } : it
      );

      txId = generateIdempotencyKey('ADJ');
      newTxs.push({
        id: txId,
        groupRef: session.code,
        type: 'ADJUST',
        itemId: item.id,
        sku: item.sku,
        itemName: item.name,
        unit: item.unit,
        posId: pos.id,
        lotNumber: entry.lotNumber,
        expiryDate: entry.expiryDate,
        qty: Math.abs(variance),
        signedDelta: variance,
        balanceBefore,
        balanceAfter,
        fromLocation: variance < 0 ? entry.locationCode : undefined,
        toLocation: variance > 0 ? entry.locationCode : undefined,
        referenceDoc: session.code,
        counterparty: 'Stock Opname',
        reason:
          entry.reason.trim() ||
          (hadConflict ? 'Penyesuaian Opname (Konflik Live)' : 'Penyesuaian Stock Opname'),
        notes: hadConflict
          ? `Stok live berubah dari snapshot ${entry.snapshotSystemQty} menjadi ${liveQty} sebelum posting.`
          : `Hasil hitung fisik: ${physicalQty} ${item.unit}.`,
        actorName: db.settings.activeOperatorName,
        actorRole: db.settings.activeRole,
        createdAt: now,
      });
    }

    return {
      ...entry,
      liveStockAtPost: liveQty,
      varianceAtPost: variance,
      hadConflict,
      adjusted: true,
      adjustmentTxId: txId,
    };
  });

  return {
    db: {
      ...db,
      items,
      batches,
      transactions: [...newTxs.reverse(), ...db.transactions],
      stockCounts: db.stockCounts.map((s) =>
        s.id === sessionId
          ? {
              ...s,
              status: 'completed',
              postedAt: now,
              updatedAt: now,
              entries: updatedEntries,
            }
          : s
      ),
    },
    adjustedCount,
    conflictCount,
  };
}

export function cancelStockCountOp(db: WarehouseDatabase, sessionId: string): WarehouseDatabase {
  assertWriter(db);
  const session = db.stockCounts.find((s) => s.id === sessionId);
  if (!session) throw new DomainError('Sesi opname tidak ditemukan.');
  if (session.status === 'completed') {
    throw new DomainError('Sesi opname yang sudah selesai tidak dapat dibatalkan.');
  }
  const now = new Date().toISOString();
  return {
    ...db,
    stockCounts: db.stockCounts.map((s) =>
      s.id === sessionId ? { ...s, status: 'cancelled', updatedAt: now } : s
    ),
  };
}

export function createPurchaseRequestOp(
  db: WarehouseDatabase,
  payload: { itemId: string; requestedQty: number; notes: string; supplierName?: string }
): { db: WarehouseDatabase; pr: PurchaseRequest } {
  assertWriter(db);
  const item = db.items.find((it) => it.id === payload.itemId);
  if (!item) throw new DomainError('Barang tidak ditemukan.');
  const qtyErr = validateQty(payload.requestedQty, item.allowDecimal);
  if (qtyErr) throw new DomainError(qtyErr);

  const qty = roundQty(payload.requestedQty);
  const now = new Date().toISOString();
  const pr: PurchaseRequest = {
    id: generateIdempotencyKey('PR').toLowerCase(),
    prNumber: generateDocCode('PR'),
    itemId: item.id,
    sku: item.sku,
    itemName: item.name,
    unit: item.unit,
    criticality: item.criticality,
    currentStockAtCreate: item.currentStock,
    reorderPoint: item.reorderPoint,
    requestedQty: qty,
    receivedQty: 0,
    estimatedCost: Math.round(qty * item.unitCost),
    supplierName: (payload.supplierName ?? item.supplierName).trim(),
    status: 'draft',
    notes: payload.notes.trim(),
    requestedByName: db.settings.activeOperatorName,
    createdAt: now,
    updatedAt: now,
  };

  return { db: { ...db, purchaseRequests: [pr, ...db.purchaseRequests] }, pr };
}

export function updatePRStatusOp(
  db: WarehouseDatabase,
  prId: string,
  nextStatus: PurchaseRequestStatus
): WarehouseDatabase {
  assertWriter(db);
  const pr = db.purchaseRequests.find((p) => p.id === prId);
  if (!pr) throw new DomainError('Permintaan Beli tidak ditemukan.');
  const allowed = ALLOWED_PR_TRANSITIONS[pr.status];
  if (!allowed.includes(nextStatus)) {
    throw new DomainError(
      `Transisi status PR dari "${pr.status}" ke "${nextStatus}" tidak diizinkan.`
    );
  }
  const now = new Date().toISOString();
  return {
    ...db,
    purchaseRequests: db.purchaseRequests.map((p) =>
      p.id === prId ? { ...p, status: nextStatus, updatedAt: now } : p
    ),
  };
}

export function exportDatabaseJSON(db: WarehouseDatabase): string {
  return JSON.stringify(db, null, 2);
}

export function importDatabaseJSON(rawJson: string): WarehouseDatabase {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new DomainError('File JSON tidak valid atau rusak.');
  }
  if (!validateDatabaseSchema(parsed)) {
    throw new DomainError('Struktur backup StokCek tidak sesuai (schemaVersion harus 1).');
  }
  return parsed;
}
