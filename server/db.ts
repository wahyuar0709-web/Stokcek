import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createSeedDatabase } from '../src/data/seed';
import type {
  AuthUser,
  InventoryItem,
  InventoryTransaction,
  MediaAttachment,
  PurchaseRequest,
  StockBatch,
  StockCountSession,
  UserRole,
  WarehouseDatabase,
  WarehouseLocation,
  WarehouseSettings,
} from '../src/types/inventory';
import { createSessionExpiry, hashToken } from './auth';

const DB_PATH = process.env.DB_PATH
  ? path.resolve(process.env.DB_PATH)
  : path.resolve(process.cwd(), 'data', 'stokcek.db');

export const UPLOAD_ROOT = process.env.UPLOAD_DIR
  ? path.resolve(process.env.UPLOAD_DIR)
  : path.resolve(process.cwd(), 'uploads');

const ITEM_UPLOAD_DIR = path.join(UPLOAD_ROOT, 'items');
const RECEIPT_UPLOAD_DIR = path.join(UPLOAD_ROOT, 'receipts');

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
fs.mkdirSync(ITEM_UPLOAD_DIR, { recursive: true });
fs.mkdirSync(RECEIPT_UPLOAD_DIR, { recursive: true });

export const sqlite = new DatabaseSync(DB_PATH);
sqlite.exec('PRAGMA journal_mode = WAL;');
sqlite.exec('PRAGMA foreign_keys = ON;');
sqlite.exec('PRAGMA busy_timeout = 5000;');

function initSchema() {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin', 'editor', 'viewer')),
      password_hash TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      company_name TEXT NOT NULL,
      expiry_warn_days INTEGER NOT NULL,
      expiry_caution_days INTEGER NOT NULL,
      active_department TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS locations (
      code TEXT PRIMARY KEY,
      zone TEXT NOT NULL,
      rack TEXT NOT NULL,
      bin TEXT NOT NULL,
      description TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS items (
      id TEXT PRIMARY KEY,
      sku TEXT NOT NULL UNIQUE,
      data_json TEXT NOT NULL,
      unit_cost REAL NOT NULL DEFAULT 0,
      photo_id TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS batches (
      id TEXT PRIMARY KEY,
      item_id TEXT NOT NULL,
      status TEXT NOT NULL,
      data_json TEXT NOT NULL,
      FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE RESTRICT
    );

    CREATE TABLE IF NOT EXISTS transactions (
      id TEXT PRIMARY KEY,
      item_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      data_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS stock_counts (
      id TEXT PRIMARY KEY,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      data_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS purchase_requests (
      id TEXT PRIMARY KEY,
      status TEXT NOT NULL,
      estimated_cost REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      data_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS media (
      id TEXT PRIMARY KEY,
      entity_type TEXT NOT NULL CHECK (entity_type IN ('item', 'receipt')),
      entity_id TEXT NOT NULL,
      storage_name TEXT NOT NULL UNIQUE,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      uploaded_by TEXT NOT NULL,
      uploaded_by_name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);

  const seededRow = sqlite
    .prepare('SELECT value FROM meta WHERE key = ?')
    .get('seeded') as { value: string } | undefined;

  if (!seededRow) {
    const isProd = process.env.NODE_ENV === 'production';
    const seedDemo = process.env.SEED_DEMO === '1';
    const initialDb: WarehouseDatabase =
      isProd && !seedDemo
        ? {
            schemaVersion: 1,
            settings: {
              companyName: 'PT Rayard Deli Indonesia',
              expiryWarnDays: 30,
              expiryCautionDays: 60,
              activeRole: 'admin',
              activeOperatorName: 'Administrator',
              activeDepartment: 'Logistik & Gudang',
            },
            locations: [],
            items: [],
            batches: [],
            transactions: [],
            stockCounts: [],
            purchaseRequests: [],
          }
        : createSeedDatabase();
    writeWarehouseDatabase(initialDb);
    sqlite
      .prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)')
      .run('seeded', new Date().toISOString());
  }
}

initSchema();

export function runInTransaction<T>(fn: () => T): T {
  sqlite.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn();
    sqlite.exec('COMMIT;');
    return result;
  } catch (err) {
    try {
      sqlite.exec('ROLLBACK;');
    } catch {
      // Ignore rollback failure if already rolled back
    }
    throw err;
  }
}

export function getUserCount(): number {
  const row = sqlite.prepare('SELECT COUNT(*) AS cnt FROM users').get() as { cnt: number };
  return row.cnt;
}

function mapUserRow(row: {
  id: string;
  username: string;
  display_name: string;
  role: UserRole;
  is_active: number;
  created_at: string;
  updated_at: string;
}): AuthUser {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    role: row.role,
    isActive: row.is_active === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listUsers(): AuthUser[] {
  const rows = sqlite
    .prepare(
      'SELECT id, username, display_name, role, is_active, created_at, updated_at FROM users ORDER BY created_at ASC'
    )
    .all() as Array<{
    id: string;
    username: string;
    display_name: string;
    role: UserRole;
    is_active: number;
    created_at: string;
    updated_at: string;
  }>;
  return rows.map(mapUserRow);
}

export function findUserByUsername(username: string): (AuthUser & { passwordHash: string }) | null {
  const row = sqlite
    .prepare(
      'SELECT id, username, display_name, role, password_hash, is_active, created_at, updated_at FROM users WHERE username = ?'
    )
    .get(username) as
    | {
        id: string;
        username: string;
        display_name: string;
        role: UserRole;
        password_hash: string;
        is_active: number;
        created_at: string;
        updated_at: string;
      }
    | undefined;
  if (!row) return null;
  return { ...mapUserRow(row), passwordHash: row.password_hash };
}

export function findUserById(id: string): (AuthUser & { passwordHash: string }) | null {
  const row = sqlite
    .prepare(
      'SELECT id, username, display_name, role, password_hash, is_active, created_at, updated_at FROM users WHERE id = ?'
    )
    .get(id) as
    | {
        id: string;
        username: string;
        display_name: string;
        role: UserRole;
        password_hash: string;
        is_active: number;
        created_at: string;
        updated_at: string;
      }
    | undefined;
  if (!row) return null;
  return { ...mapUserRow(row), passwordHash: row.password_hash };
}

export function insertUser(user: {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  passwordHash: string;
}): AuthUser {
  const now = new Date().toISOString();
  sqlite
    .prepare(
      'INSERT INTO users (id, username, display_name, role, password_hash, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)'
    )
    .run(user.id, user.username, user.displayName, user.role, user.passwordHash, now, now);
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    role: user.role,
    isActive: true,
    createdAt: now,
    updatedAt: now,
  };
}

export function createSession(userId: string, rawToken: string): void {
  const tokenHash = hashToken(rawToken);
  const now = new Date().toISOString();
  const expiresAt = createSessionExpiry();
  sqlite
    .prepare('INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)')
    .run(tokenHash, userId, expiresAt, now);
}

export function revokeSessionByToken(rawToken: string): void {
  sqlite.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(rawToken));
}

export function revokeSessionsForUser(userId: string): void {
  sqlite.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
}

export function getUserBySessionToken(rawToken: string): AuthUser | null {
  if (!rawToken) return null;
  const tokenHash = hashToken(rawToken);
  const row = sqlite
    .prepare(
      `SELECT u.id, u.username, u.display_name, u.role, u.is_active, u.created_at, u.updated_at, s.expires_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .get(tokenHash) as
    | {
        id: string;
        username: string;
        display_name: string;
        role: UserRole;
        is_active: number;
        created_at: string;
        updated_at: string;
        expires_at: string;
      }
    | undefined;

  if (!row) return null;
  if (row.is_active !== 1) {
    sqlite.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    return null;
  }
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    sqlite.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    return null;
  }
  return mapUserRow(row);
}

export function readMediaList(): MediaAttachment[] {
  const rows = sqlite
    .prepare(
      'SELECT id, entity_type, entity_id, mime_type, size_bytes, uploaded_by_name, created_at FROM media ORDER BY created_at DESC'
    )
    .all() as Array<{
    id: string;
    entity_type: 'item' | 'receipt';
    entity_id: string;
    mime_type: string;
    size_bytes: number;
    uploaded_by_name: string;
    created_at: string;
  }>;
  return rows.map((r) => ({
    id: r.id,
    entityType: r.entity_type,
    entityId: r.entity_id,
    mimeType: r.mime_type,
    sizeBytes: r.size_bytes,
    uploadedByName: r.uploaded_by_name,
    createdAt: r.created_at,
  }));
}

export function readWarehouseDatabase(actor?: AuthUser): WarehouseDatabase {
  const sRow = sqlite
    .prepare(
      'SELECT company_name, expiry_warn_days, expiry_caution_days, active_department FROM settings WHERE id = 1'
    )
    .get() as
    | {
        company_name: string;
        expiry_warn_days: number;
        expiry_caution_days: number;
        active_department: string;
      }
    | undefined;

  const settings: WarehouseSettings = {
    companyName: sRow?.company_name ?? 'PT Rayard Deli Indonesia',
    expiryWarnDays: sRow?.expiry_warn_days ?? 30,
    expiryCautionDays: sRow?.expiry_caution_days ?? 90,
    activeRole: actor?.role ?? 'admin',
    activeOperatorName: actor?.displayName ?? 'Admin',
    activeDepartment: sRow?.active_department ?? 'Logistik & Gudang',
  };

  const locations = (
    sqlite
      .prepare('SELECT code, zone, rack, bin, description, is_active FROM locations ORDER BY code ASC')
      .all() as Array<{
      code: string;
      zone: string;
      rack: string;
      bin: string;
      description: string;
      is_active: number;
    }>
  ).map<WarehouseLocation>((r) => ({
    code: r.code,
    zone: r.zone,
    rack: r.rack,
    bin: r.bin,
    description: r.description,
    isActive: r.is_active === 1,
  }));

  const items = (
    sqlite
      .prepare('SELECT data_json, unit_cost, photo_id FROM items ORDER BY sku ASC')
      .all() as Array<{ data_json: string; unit_cost: number; photo_id: string | null }>
  ).map<InventoryItem>((r) => {
    const parsed = JSON.parse(r.data_json) as InventoryItem;
    return {
      ...parsed,
      unitCost: r.unit_cost,
      photoId: r.photo_id ?? parsed.photoId ?? null,
    };
  });

  const batches = (
    sqlite.prepare('SELECT data_json FROM batches').all() as Array<{ data_json: string }>
  ).map<StockBatch>((r) => JSON.parse(r.data_json) as StockBatch);

  const transactions = (
    sqlite
      .prepare('SELECT data_json FROM transactions ORDER BY created_at DESC, id DESC')
      .all() as Array<{ data_json: string }>
  ).map<InventoryTransaction>((r) => JSON.parse(r.data_json) as InventoryTransaction);

  const stockCounts = (
    sqlite
      .prepare('SELECT data_json FROM stock_counts ORDER BY created_at DESC')
      .all() as Array<{ data_json: string }>
  ).map<StockCountSession>((r) => JSON.parse(r.data_json) as StockCountSession);

  const purchaseRequests = (
    sqlite
      .prepare('SELECT data_json, estimated_cost FROM purchase_requests ORDER BY created_at DESC')
      .all() as Array<{ data_json: string; estimated_cost: number }>
  ).map<PurchaseRequest>((r) => {
    const parsed = JSON.parse(r.data_json) as PurchaseRequest;
    return { ...parsed, estimatedCost: r.estimated_cost };
  });

  const media = readMediaList();

  return {
    schemaVersion: 1,
    settings,
    locations,
    items,
    batches,
    transactions,
    stockCounts,
    purchaseRequests,
    media,
  };
}

export function writeWarehouseDatabase(
  db: WarehouseDatabase,
  options: { replaceAll?: boolean } = {}
): void {
  const replaceAll = Boolean(options.replaceAll);
  const now = new Date().toISOString();

  if (replaceAll) {
    sqlite
      .prepare(
        `INSERT OR REPLACE INTO settings (id, company_name, expiry_warn_days, expiry_caution_days, active_department, updated_at)
         VALUES (1, ?, ?, ?, ?, ?)`
      )
      .run(
        db.settings.companyName,
        db.settings.expiryWarnDays,
        db.settings.expiryCautionDays,
        db.settings.activeDepartment,
        now
      );

    // Preserve existing photoId links when replacing items from pure domain ops
    const existingPhotos = new Map<string, string | null>();
    for (const row of sqlite
      .prepare('SELECT id, photo_id FROM items')
      .all() as Array<{ id: string; photo_id: string | null }>) {
      existingPhotos.set(row.id, row.photo_id);
    }

    // Foreign key safe delete order: batches -> items -> locations
    sqlite.exec('DELETE FROM batches;');
    sqlite.exec('DELETE FROM items;');
    sqlite.exec('DELETE FROM locations;');
    sqlite.exec('DELETE FROM transactions;');
    sqlite.exec('DELETE FROM stock_counts;');
    sqlite.exec('DELETE FROM purchase_requests;');

    const insLoc = sqlite.prepare(
      'INSERT INTO locations (code, zone, rack, bin, description, is_active) VALUES (?, ?, ?, ?, ?, ?)'
    );
    for (const loc of db.locations) {
      insLoc.run(loc.code, loc.zone, loc.rack, loc.bin, loc.description, loc.isActive ? 1 : 0);
    }

    const insItem = sqlite.prepare(
      'INSERT INTO items (id, sku, data_json, unit_cost, photo_id, is_active, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    for (const it of db.items) {
      const photoId = it.photoId !== undefined ? it.photoId : existingPhotos.get(it.id) ?? null;
      const record: InventoryItem = { ...it, photoId };
      insItem.run(
        record.id,
        record.sku,
        JSON.stringify(record),
        Number.isFinite(record.unitCost) ? record.unitCost : 0,
        photoId,
        record.isActive ? 1 : 0,
        record.updatedAt || now
      );
    }

    const insBatch = sqlite.prepare(
      'INSERT INTO batches (id, item_id, status, data_json) VALUES (?, ?, ?, ?)'
    );
    for (const b of db.batches) {
      insBatch.run(b.id, b.itemId, b.status, JSON.stringify(b));
    }

    const insTx = sqlite.prepare(
      'INSERT INTO transactions (id, item_id, created_at, data_json) VALUES (?, ?, ?, ?)'
    );
    for (const tx of db.transactions) {
      insTx.run(tx.id, tx.itemId, tx.createdAt, JSON.stringify(tx));
    }

    const insSc = sqlite.prepare(
      'INSERT INTO stock_counts (id, status, created_at, data_json) VALUES (?, ?, ?, ?)'
    );
    for (const sc of db.stockCounts) {
      insSc.run(sc.id, sc.status, sc.createdAt, JSON.stringify(sc));
    }

    const insPr = sqlite.prepare(
      'INSERT INTO purchase_requests (id, status, estimated_cost, created_at, data_json) VALUES (?, ?, ?, ?, ?)'
    );
    for (const pr of db.purchaseRequests) {
      insPr.run(
        pr.id,
        pr.status,
        Number.isFinite(pr.estimatedCost) ? pr.estimatedCost : 0,
        pr.createdAt,
        JSON.stringify(pr)
      );
    }
    return;
  }

  // --- Diff-based write mode (transactions are insert-only) ---
  const curSettings = sqlite
    .prepare(
      'SELECT company_name, expiry_warn_days, expiry_caution_days, active_department FROM settings WHERE id = 1'
    )
    .get() as
    | {
        company_name: string;
        expiry_warn_days: number;
        expiry_caution_days: number;
        active_department: string;
      }
    | undefined;
  if (
    !curSettings ||
    curSettings.company_name !== db.settings.companyName ||
    curSettings.expiry_warn_days !== db.settings.expiryWarnDays ||
    curSettings.expiry_caution_days !== db.settings.expiryCautionDays ||
    curSettings.active_department !== db.settings.activeDepartment
  ) {
    sqlite
      .prepare(
        `INSERT OR REPLACE INTO settings (id, company_name, expiry_warn_days, expiry_caution_days, active_department, updated_at)
         VALUES (1, ?, ?, ?, ?, ?)`
      )
      .run(
        db.settings.companyName,
        db.settings.expiryWarnDays,
        db.settings.expiryCautionDays,
        db.settings.activeDepartment,
        now
      );
  }

  // 1. Locations diff
  const existingLocs = new Map<
    string,
    { zone: string; rack: string; bin: string; description: string; is_active: number }
  >();
  for (const row of sqlite
    .prepare('SELECT code, zone, rack, bin, description, is_active FROM locations')
    .all() as Array<{
    code: string;
    zone: string;
    rack: string;
    bin: string;
    description: string;
    is_active: number;
  }>) {
    existingLocs.set(row.code, row);
  }
  const nextLocCodes = new Set<string>();
  const upsertLoc = sqlite.prepare(
    `INSERT INTO locations (code, zone, rack, bin, description, is_active)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(code) DO UPDATE SET
       zone = excluded.zone,
       rack = excluded.rack,
       bin = excluded.bin,
       description = excluded.description,
       is_active = excluded.is_active`
  );
  for (const loc of db.locations) {
    nextLocCodes.add(loc.code);
    const activeInt = loc.isActive ? 1 : 0;
    const prev = existingLocs.get(loc.code);
    if (
      !prev ||
      prev.zone !== loc.zone ||
      prev.rack !== loc.rack ||
      prev.bin !== loc.bin ||
      prev.description !== loc.description ||
      prev.is_active !== activeInt
    ) {
      upsertLoc.run(loc.code, loc.zone, loc.rack, loc.bin, loc.description, activeInt);
    }
  }
  const delLoc = sqlite.prepare('DELETE FROM locations WHERE code = ?');
  for (const code of existingLocs.keys()) {
    if (!nextLocCodes.has(code)) delLoc.run(code);
  }

  // 2. Snapshot existing items & batches to preserve FK order (delete batches before items; upsert items before batches)
  const existingItems = new Map<
    string,
    { sku: string; data_json: string; unit_cost: number; photo_id: string | null; is_active: number }
  >();
  for (const row of sqlite
    .prepare('SELECT id, sku, data_json, unit_cost, photo_id, is_active FROM items')
    .all() as Array<{
    id: string;
    sku: string;
    data_json: string;
    unit_cost: number;
    photo_id: string | null;
    is_active: number;
  }>) {
    existingItems.set(row.id, row);
  }

  const existingBatches = new Map<
    string,
    { item_id: string; status: string; data_json: string }
  >();
  for (const row of sqlite
    .prepare('SELECT id, item_id, status, data_json FROM batches')
    .all() as Array<{ id: string; item_id: string; status: string; data_json: string }>) {
    existingBatches.set(row.id, row);
  }

  const nextBatchIds = new Set(db.batches.map((b) => b.id));
  const delBatch = sqlite.prepare('DELETE FROM batches WHERE id = ?');
  for (const id of existingBatches.keys()) {
    if (!nextBatchIds.has(id)) delBatch.run(id);
  }

  const nextItemIds = new Set(db.items.map((it) => it.id));
  const delItem = sqlite.prepare('DELETE FROM items WHERE id = ?');
  for (const id of existingItems.keys()) {
    if (!nextItemIds.has(id)) delItem.run(id);
  }

  const upsertItem = sqlite.prepare(
    `INSERT INTO items (id, sku, data_json, unit_cost, photo_id, is_active, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       sku = excluded.sku,
       data_json = excluded.data_json,
       unit_cost = excluded.unit_cost,
       photo_id = excluded.photo_id,
       is_active = excluded.is_active,
       updated_at = excluded.updated_at`
  );
  for (const it of db.items) {
    const prev = existingItems.get(it.id);
    const photoId = it.photoId !== undefined ? it.photoId : prev?.photo_id ?? null;
    const record: InventoryItem = { ...it, photoId };
    const unitCost = Number.isFinite(record.unitCost) ? record.unitCost : 0;
    const isActiveInt = record.isActive ? 1 : 0;
    const dataJson = JSON.stringify(record);
    if (
      !prev ||
      prev.sku !== record.sku ||
      prev.unit_cost !== unitCost ||
      prev.photo_id !== photoId ||
      prev.is_active !== isActiveInt ||
      prev.data_json !== dataJson
    ) {
      upsertItem.run(
        record.id,
        record.sku,
        dataJson,
        unitCost,
        photoId,
        isActiveInt,
        record.updatedAt || now
      );
    }
  }

  const upsertBatch = sqlite.prepare(
    `INSERT INTO batches (id, item_id, status, data_json)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       item_id = excluded.item_id,
       status = excluded.status,
       data_json = excluded.data_json`
  );
  for (const b of db.batches) {
    const prev = existingBatches.get(b.id);
    const dataJson = JSON.stringify(b);
    if (
      !prev ||
      prev.item_id !== b.itemId ||
      prev.status !== b.status ||
      prev.data_json !== dataJson
    ) {
      upsertBatch.run(b.id, b.itemId, b.status, dataJson);
    }
  }

  // 3. Transactions: immutable ledger — INSERT only new rows
  const existingTxIds = new Set<string>();
  for (const row of sqlite
    .prepare('SELECT id FROM transactions')
    .all() as Array<{ id: string }>) {
    existingTxIds.add(row.id);
  }
  const insTx = sqlite.prepare(
    'INSERT INTO transactions (id, item_id, created_at, data_json) VALUES (?, ?, ?, ?)'
  );
  for (const tx of db.transactions) {
    if (!existingTxIds.has(tx.id)) {
      insTx.run(tx.id, tx.itemId, tx.createdAt, JSON.stringify(tx));
    }
  }

  // 4. Stock counts diff
  const existingSc = new Map<string, { status: string; data_json: string }>();
  for (const row of sqlite
    .prepare('SELECT id, status, data_json FROM stock_counts')
    .all() as Array<{ id: string; status: string; data_json: string }>) {
    existingSc.set(row.id, row);
  }
  const nextScIds = new Set<string>();
  const upsertSc = sqlite.prepare(
    `INSERT INTO stock_counts (id, status, created_at, data_json)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       status = excluded.status,
       created_at = excluded.created_at,
       data_json = excluded.data_json`
  );
  for (const sc of db.stockCounts) {
    nextScIds.add(sc.id);
    const prev = existingSc.get(sc.id);
    const dataJson = JSON.stringify(sc);
    if (!prev || prev.status !== sc.status || prev.data_json !== dataJson) {
      upsertSc.run(sc.id, sc.status, sc.createdAt, dataJson);
    }
  }
  const delSc = sqlite.prepare('DELETE FROM stock_counts WHERE id = ?');
  for (const id of existingSc.keys()) {
    if (!nextScIds.has(id)) delSc.run(id);
  }

  // 5. Purchase requests diff
  const existingPr = new Map<string, { status: string; estimated_cost: number; data_json: string }>();
  for (const row of sqlite
    .prepare('SELECT id, status, estimated_cost, data_json FROM purchase_requests')
    .all() as Array<{ id: string; status: string; estimated_cost: number; data_json: string }>) {
    existingPr.set(row.id, row);
  }
  const nextPrIds = new Set<string>();
  const upsertPr = sqlite.prepare(
    `INSERT INTO purchase_requests (id, status, estimated_cost, created_at, data_json)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       status = excluded.status,
       estimated_cost = excluded.estimated_cost,
       created_at = excluded.created_at,
       data_json = excluded.data_json`
  );
  for (const pr of db.purchaseRequests) {
    nextPrIds.add(pr.id);
    const prev = existingPr.get(pr.id);
    const estCost = Number.isFinite(pr.estimatedCost) ? pr.estimatedCost : 0;
    const dataJson = JSON.stringify(pr);
    if (
      !prev ||
      prev.status !== pr.status ||
      prev.estimated_cost !== estCost ||
      prev.data_json !== dataJson
    ) {
      upsertPr.run(pr.id, pr.status, estCost, pr.createdAt, dataJson);
    }
  }
  const delPr = sqlite.prepare('DELETE FROM purchase_requests WHERE id = ?');
  for (const id of existingPr.keys()) {
    if (!nextPrIds.has(id)) delPr.run(id);
  }
}

export function stripPricingForRole(db: WarehouseDatabase, role: UserRole): WarehouseDatabase {
  if (role === 'admin') return db;
  return {
    ...db,
    items: db.items.map((it) => ({ ...it, unitCost: 0 })),
    purchaseRequests: db.purchaseRequests.map((pr) => ({ ...pr, estimatedCost: 0 })),
  };
}

export function detectImageMime(buffer: Buffer): { mime: 'image/webp' | 'image/jpeg' | 'image/png'; ext: string } | null {
  if (buffer.length < 12) return null;
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mime: 'image/jpeg', ext: 'jpg' };
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { mime: 'image/png', ext: 'png' };
  }
  // WebP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { mime: 'image/webp', ext: 'webp' };
  }
  return null;
}

export function resolveSafeUploadPath(storageName: string): string {
  const resolved = path.resolve(UPLOAD_ROOT, storageName);
  if (!resolved.startsWith(UPLOAD_ROOT + path.sep)) {
    throw new Error('Invalid upload path');
  }
  return resolved;
}

export function saveMediaRecord(params: {
  entityType: 'item' | 'receipt';
  entityId: string;
  buffer: Buffer;
  actor: AuthUser;
}): MediaAttachment {
  const detected = detectImageMime(params.buffer);
  if (!detected) {
    throw new Error('Format file harus berupa gambar WebP, JPEG, atau PNG yang valid.');
  }
  const id = crypto.randomUUID();
  const folder = params.entityType === 'item' ? 'items' : 'receipts';
  const storageName = path.posix.join(folder, `${id}.${detected.ext}`);
  const fullPath = resolveSafeUploadPath(storageName);
  fs.writeFileSync(fullPath, params.buffer);

  const now = new Date().toISOString();
  let oldStorageNameToDelete: string | null = null;
  try {
    runInTransaction(() => {
      if (params.entityType === 'item') {
        const itemRow = sqlite
          .prepare('SELECT id, data_json, photo_id FROM items WHERE id = ?')
          .get(params.entityId) as
          | { id: string; data_json: string; photo_id: string | null }
          | undefined;
        if (!itemRow) {
          throw new Error('Barang tidak ditemukan.');
        }
        // Record previous item photo metadata/file so it is deleted only after commit
        if (itemRow.photo_id) {
          const oldMedia = sqlite
            .prepare('SELECT storage_name FROM media WHERE id = ?')
            .get(itemRow.photo_id) as { storage_name: string } | undefined;
          sqlite.prepare('DELETE FROM media WHERE id = ?').run(itemRow.photo_id);
          if (oldMedia) {
            oldStorageNameToDelete = oldMedia.storage_name;
          }
        }
        const parsed = JSON.parse(itemRow.data_json) as InventoryItem;
        parsed.photoId = id;
        parsed.updatedAt = now;
        sqlite
          .prepare('UPDATE items SET photo_id = ?, data_json = ?, updated_at = ? WHERE id = ?')
          .run(id, JSON.stringify(parsed), now, params.entityId);
      } else {
        const txRow = sqlite
          .prepare('SELECT id, data_json FROM transactions WHERE id = ?')
          .get(params.entityId) as { id: string; data_json: string } | undefined;
        if (!txRow) {
          throw new Error('Transaksi tidak ditemukan.');
        }
        const parsed = JSON.parse(txRow.data_json) as InventoryTransaction;
        parsed.attachmentIds = [...(parsed.attachmentIds ?? []), id];
        sqlite
          .prepare('UPDATE transactions SET data_json = ? WHERE id = ?')
          .run(JSON.stringify(parsed), params.entityId);
      }

      sqlite
        .prepare(
          `INSERT INTO media (id, entity_type, entity_id, storage_name, mime_type, size_bytes, uploaded_by, uploaded_by_name, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          params.entityType,
          params.entityId,
          storageName,
          detected.mime,
          params.buffer.length,
          params.actor.id,
          params.actor.displayName,
          now
        );
    });
  } catch (err) {
    try {
      if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
    } catch {
      // Ignore cleanup failure
    }
    throw err;
  }

  if (oldStorageNameToDelete) {
    try {
      const oldPath = resolveSafeUploadPath(oldStorageNameToDelete);
      if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
    } catch {
      // Ignore missing old file
    }
  }

  return {
    id,
    entityType: params.entityType,
    entityId: params.entityId,
    mimeType: detected.mime,
    sizeBytes: params.buffer.length,
    uploadedByName: params.actor.displayName,
    createdAt: now,
  };
}

export function getMediaFileById(id: string): { mimeType: string; fullPath: string } | null {
  const row = sqlite
    .prepare('SELECT mime_type, storage_name FROM media WHERE id = ?')
    .get(id) as { mime_type: string; storage_name: string } | undefined;
  if (!row) return null;
  const fullPath = resolveSafeUploadPath(row.storage_name);
  if (!fs.existsSync(fullPath)) return null;
  return { mimeType: row.mime_type, fullPath };
}

export function deleteMediaRecord(id: string): boolean {
  const row = sqlite
    .prepare('SELECT id, entity_type, entity_id, storage_name FROM media WHERE id = ?')
    .get(id) as
    | { id: string; entity_type: 'item' | 'receipt'; entity_id: string; storage_name: string }
    | undefined;
  if (!row) return false;

  const now = new Date().toISOString();
  runInTransaction(() => {
    sqlite.prepare('DELETE FROM media WHERE id = ?').run(id);
    if (row.entity_type === 'item') {
      const itemRow = sqlite
        .prepare('SELECT data_json FROM items WHERE id = ?')
        .get(row.entity_id) as { data_json: string } | undefined;
      if (itemRow) {
        const parsed = JSON.parse(itemRow.data_json) as InventoryItem;
        if (parsed.photoId === id) {
          parsed.photoId = null;
          parsed.updatedAt = now;
          sqlite
            .prepare('UPDATE items SET photo_id = NULL, data_json = ?, updated_at = ? WHERE id = ?')
            .run(JSON.stringify(parsed), now, row.entity_id);
        }
      }
    } else {
      const txRow = sqlite
        .prepare('SELECT data_json FROM transactions WHERE id = ?')
        .get(row.entity_id) as { data_json: string } | undefined;
      if (txRow) {
        const parsed = JSON.parse(txRow.data_json) as InventoryTransaction;
        parsed.attachmentIds = (parsed.attachmentIds ?? []).filter((a) => a !== id);
        sqlite
          .prepare('UPDATE transactions SET data_json = ? WHERE id = ?')
          .run(JSON.stringify(parsed), row.entity_id);
      }
    }
  });

  try {
    const fullPath = resolveSafeUploadPath(row.storage_name);
    if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
  } catch {
    // Ignore missing physical file
  }
  return true;
}

export function getDbPath(): string {
  return DB_PATH;
}
