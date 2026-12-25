import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import express, { type NextFunction, type Request, type Response } from 'express';
import {
  createSession,
  deleteMediaRecord,
  findUserById,
  findUserByUsername,
  getMediaFileById,
  getUserBySessionToken,
  getUserCount,
  insertUser,
  listUsers,
  readWarehouseDatabase,
  revokeSessionByToken,
  revokeSessionsForUser,
  runInTransaction,
  saveMediaRecord,
  sqlite,
  stripPricingForRole,
  writeWarehouseDatabase,
} from './server/db';
import {
  generateSessionToken,
  hashPassword,
  normalizeUsername,
  validatePassword,
  validateUsername,
  verifyPassword,
} from './server/auth';
import {
  cancelStockCountOp,
  createPurchaseRequestOp,
  createStockCountOp,
  deleteLocationOp,
  DomainError,
  importDatabaseJSON,
  issueStockOp,
  postStockCountOp,
  receiveStockOp,
  setItemActiveOp,
  toggleQuarantineOp,
  transferStockOp,
  updatePRStatusOp,
  updateSettingsOp,
  updateStockCountEntryOp,
  upsertItemOp,
  upsertLocationOp,
} from './src/data/repository';
import { createSeedDatabase } from './src/data/seed';
import type { AuthUser, UserRole } from './src/types/inventory';

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
      sessionToken?: string;
    }
  }
}

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

// Simple in-memory login throttling (resets on restart)
const loginAttempts = new Map<string, { count: number; resetAt: number }>();
const MAX_LOGIN_ATTEMPTS = 12;
const LOGIN_WINDOW_MS = 5 * 60 * 1000;

function checkLoginLimit(key: string): boolean {
  const now = Date.now();
  const entry = loginAttempts.get(key);
  if (!entry || entry.resetAt <= now) {
    return true;
  }
  return entry.count < MAX_LOGIN_ATTEMPTS;
}

function recordFailedLogin(key: string): void {
  const now = Date.now();
  const entry = loginAttempts.get(key);
  if (!entry || entry.resetAt <= now) {
    loginAttempts.set(key, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

function clearLoginAttempts(key: string): void {
  loginAttempts.delete(key);
}

// Optional env-based initial admin override (never hardcoded)
async function maybeBootstrapEnvAdmin(): Promise<void> {
  const envPass = process.env.ADMIN_INITIAL_PASSWORD?.trim();
  if (!envPass) return;
  const envUser = normalizeUsername(process.env.ADMIN_INITIAL_USERNAME?.trim() || 'admin');
  if (validateUsername(envUser) || validatePassword(envPass)) return;

  const existing = findUserByUsername(envUser);
  const hash = await hashPassword(envPass);
  const now = new Date().toISOString();
  if (!existing) {
    insertUser({
      id: `usr-${crypto.randomUUID()}`,
      username: envUser,
      displayName: 'Administrator',
      role: 'admin',
      passwordHash: hash,
    });
  } else {
    sqlite
      .prepare('UPDATE users SET password_hash = ?, role = ?, is_active = 1, updated_at = ? WHERE id = ?')
      .run(hash, 'admin', now, existing.id);
  }
}

const SESSION_COOKIE_NAME = 'stokcek_session';
const SESSION_COOKIE_MAX_AGE = 60 * 60 * 24 * 7; // 7 days

function parseCookies(header?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  }
  return out;
}

function setSessionCookie(req: Request, res: Response, token: string): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${SESSION_COOKIE_MAX_AGE}`,
  ];
  if (isHttps) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req: Request, res: Response): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ];
  if (isHttps) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function extractToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) {
    const token = header.slice('Bearer '.length).trim();
    if (token) return token;
  }
  const cookies = parseCookies(req.headers.cookie);
  return cookies[SESSION_COOKIE_NAME] || null;
}

function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const token = extractToken(req);
  if (!token) {
    res.status(401).json({ error: 'Sesi tidak ditemukan. Silakan masuk terlebih dahulu.' });
    return;
  }
  const user = getUserBySessionToken(token);
  if (!user) {
    clearSessionCookie(req, res);
    res.status(401).json({ error: 'Sesi telah berakhir atau akun dinonaktifkan. Silakan masuk kembali.' });
    return;
  }
  req.user = user;
  req.sessionToken = token;
  next();
}

function requireRole(...roles: UserRole[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user || !roles.includes(req.user.role)) {
      res.status(403).json({ error: 'Akses ditolak. Peran akun Anda tidak diizinkan melakukan aksi ini.' });
      return;
    }
    next();
  };
}

function sendError(res: Response, err: unknown): void {
  if (err instanceof DomainError) {
    res.status(400).json({ error: err.message });
    return;
  }
  const msg = err instanceof Error ? err.message : 'Terjadi kesalahan pada server.';
  res.status(400).json({ error: msg });
}

function cleanUserResponse(u: AuthUser): AuthUser {
  return {
    id: u.id,
    username: u.username,
    displayName: u.displayName,
    role: u.role,
    isActive: u.isActive,
    createdAt: u.createdAt,
    updatedAt: u.updatedAt,
  };
}

async function createServer() {
  await maybeBootstrapEnvAdmin();

  const app = express();
  app.disable('x-powered-by');
  function parseTrustProxy(raw: string | undefined): string | number | boolean {
    const val = raw?.trim();
    if (!val) return 'loopback';
    if (val === 'true') return true;
    if (val === 'false') return false;
    if (/^\d+$/.test(val)) return Number(val);
    return val;
  }

  app.set('trust proxy', parseTrustProxy(process.env.TRUST_PROXY));

  // Security headers (no X-Frame-Options so iframe preview works cleanly)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    next();
  });

  // Gzip compression for large JSON responses (>= 1 KB)
  app.use((req, res, next) => {
    const acceptEncoding = String(req.headers['accept-encoding'] || '');
    if (!/\bgzip\b/i.test(acceptEncoding)) {
      next();
      return;
    }
    const origSend = res.send.bind(res);
    res.send = function gzipSend(body?: unknown): Response {
      if (
        res.headersSent ||
        res.getHeader('Content-Encoding') ||
        body === undefined ||
        body === null
      ) {
        return origSend(body as Parameters<typeof origSend>[0]);
      }
      const contentType = String(res.getHeader('Content-Type') || '');
      const isJson = contentType.includes('application/json');
      if (!isJson) {
        return origSend(body as Parameters<typeof origSend>[0]);
      }
      const buf = Buffer.isBuffer(body)
        ? body
        : typeof body === 'string'
          ? Buffer.from(body, 'utf8')
          : null;
      if (!buf || buf.length < 1024) {
        return origSend(body as Parameters<typeof origSend>[0]);
      }
      const compressed = zlib.gzipSync(buf, { level: 6 });
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      res.setHeader('Content-Length', String(compressed.length));
      return origSend(compressed);
    } as typeof res.send;
    next();
  });

  // Raw image upload route BEFORE json parser
  app.post(
    '/api/media',
    requireAuth,
    requireRole('admin', 'editor'),
    express.raw({ type: ['image/webp', 'image/jpeg', 'image/png'], limit: '2mb' }),
    (req, res) => {
      try {
        const entityType = String(req.query.entityType || '');
        const entityId = String(req.query.entityId || '').trim();
        if (entityType !== 'item' && entityType !== 'receipt') {
          res.status(400).json({ error: 'Tipe lampiran harus item atau receipt.' });
          return;
        }
        if (!entityId) {
          res.status(400).json({ error: 'ID target lampiran wajib diisi.' });
          return;
        }
        if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
          res.status(400).json({ error: 'File gambar kosong atau format tidak didukung.' });
          return;
        }
        const record = saveMediaRecord({
          entityType,
          entityId,
          buffer: req.body,
          actor: req.user!,
        });
        res.status(201).json({ media: record });
      } catch (err) {
        sendError(res, err);
      }
    }
  );

  // Large backup import route: authenticate & authorize Admin BEFORE 100 MB JSON parser
  app.post(
    '/api/backup/import',
    requireAuth,
    requireRole('admin'),
    express.json({ limit: '100mb' }),
    (req, res) => {
      try {
        const raw = typeof req.body?.raw === 'string' ? req.body.raw : JSON.stringify(req.body);
        const imported = importDatabaseJSON(raw);
        const db = runInTransaction(() => {
          writeWarehouseDatabase(imported, { replaceAll: true });
          return readWarehouseDatabase(req.user!);
        });
        res.json({ db });
      } catch (err) {
        sendError(res, err);
      }
    }
  );

  const globalJsonParser = express.json({ limit: '10mb' });
  app.use((req, res, next) => {
    if (req.path === '/api/backup/import') {
      next();
      return;
    }
    globalJsonParser(req, res, next);
  });

  // --- Health & Auth Status ---
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, timestamp: new Date().toISOString() });
  });

  app.get('/api/auth/status', (_req, res) => {
    res.json({
      needsSetup: getUserCount() === 0,
      hasEnvAdmin: Boolean(process.env.ADMIN_INITIAL_PASSWORD?.trim()),
      allowDemoReset: !IS_PROD,
    });
  });

  app.post('/api/auth/setup', async (req, res) => {
    try {
      if (process.env.ADMIN_INITIAL_PASSWORD?.trim()) {
        res.status(403).json({
          error: 'Setup awal dikunci karena password admin diatur melalui konfigurasi server.',
        });
        return;
      }
      const { username, displayName, password } = req.body as {
        username?: string;
        displayName?: string;
        password?: string;
      };
      const normUser = normalizeUsername(String(username ?? ''));
      const uErr = validateUsername(normUser);
      if (uErr) {
        res.status(400).json({ error: uErr });
        return;
      }
      const pErr = validatePassword(String(password ?? ''));
      if (pErr) {
        res.status(400).json({ error: pErr });
        return;
      }
      const name = String(displayName ?? '').trim() || 'Administrator';
      const passwordHash = await hashPassword(String(password));

      const result = runInTransaction(() => {
        if (getUserCount() > 0) {
          throw new DomainError('Akun Admin pertama sudah dibuat. Silakan masuk melalui halaman login.');
        }
        const user = insertUser({
          id: `usr-${crypto.randomUUID()}`,
          username: normUser,
          displayName: name.slice(0, 80),
          role: 'admin',
          passwordHash,
        });
        const token = generateSessionToken();
        createSession(user.id, token);
        return { user, token };
      });

      setSessionCookie(req, res, result.token);
      res.status(201).json({
        token: result.token,
        user: cleanUserResponse(result.user),
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/auth/login', async (req, res) => {
    try {
      const { username, password } = req.body as { username?: string; password?: string };
      const normUser = normalizeUsername(String(username ?? ''));
      const limitKey = `${req.ip}:${normUser}`;
      if (!checkLoginLimit(limitKey)) {
        res.status(429).json({
          error: 'Terlalu banyak percobaan login gagal. Coba lagi dalam 5 menit.',
        });
        return;
      }

      const found = findUserByUsername(normUser);
      if (!found || !found.isActive) {
        recordFailedLogin(limitKey);
        res.status(401).json({ error: 'Username atau password tidak sesuai.' });
        return;
      }

      const ok = await verifyPassword(String(password ?? ''), found.passwordHash);
      if (!ok) {
        recordFailedLogin(limitKey);
        res.status(401).json({ error: 'Username atau password tidak sesuai.' });
        return;
      }

      clearLoginAttempts(limitKey);
      const token = generateSessionToken();
      createSession(found.id, token);
      setSessionCookie(req, res, token);
      res.json({ token, user: cleanUserResponse(found) });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/auth/logout', requireAuth, (req, res) => {
    if (req.sessionToken) revokeSessionByToken(req.sessionToken);
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, (req, res) => {
    res.json({ user: cleanUserResponse(req.user!) });
  });

  app.post('/api/auth/change-password', requireAuth, async (req, res) => {
    try {
      const { currentPassword, newPassword } = req.body as {
        currentPassword?: string;
        newPassword?: string;
      };
      const found = findUserById(req.user!.id);
      if (!found) {
        res.status(404).json({ error: 'Akun tidak ditemukan.' });
        return;
      }
      const ok = await verifyPassword(String(currentPassword ?? ''), found.passwordHash);
      if (!ok) {
        res.status(400).json({ error: 'Password saat ini tidak sesuai.' });
        return;
      }
      const pErr = validatePassword(String(newPassword ?? ''));
      if (pErr) {
        res.status(400).json({ error: pErr });
        return;
      }
      const nextHash = await hashPassword(String(newPassword));
      const now = new Date().toISOString();
      runInTransaction(() => {
        sqlite
          .prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?')
          .run(nextHash, now, found.id);
        // Keep current session valid, revoke other devices atomically
        if (req.sessionToken) {
          revokeSessionsForUser(found.id);
          createSession(found.id, req.sessionToken);
        }
      });
      res.json({ ok: true });
    } catch (err) {
      sendError(res, err);
    }
  });

  // --- Admin User Management ---
  app.get('/api/users', requireAuth, requireRole('admin'), (_req, res) => {
    res.json({ users: listUsers().map(cleanUserResponse) });
  });

  app.post('/api/users', requireAuth, requireRole('admin'), async (req, res) => {
    try {
      const { username, displayName, role, password } = req.body as {
        username?: string;
        displayName?: string;
        role?: UserRole;
        password?: string;
      };
      const normUser = normalizeUsername(String(username ?? ''));
      const uErr = validateUsername(normUser);
      if (uErr) {
        res.status(400).json({ error: uErr });
        return;
      }
      if (role !== 'admin' && role !== 'editor' && role !== 'viewer') {
        res.status(400).json({ error: 'Peran pengguna harus admin, editor, atau viewer.' });
        return;
      }
      const pErr = validatePassword(String(password ?? ''));
      if (pErr) {
        res.status(400).json({ error: pErr });
        return;
      }
      if (findUserByUsername(normUser)) {
        res.status(409).json({ error: `Username "${normUser}" sudah digunakan.` });
        return;
      }
      const name = String(displayName ?? '').trim();
      if (!name) {
        res.status(400).json({ error: 'Nama tampilan wajib diisi.' });
        return;
      }
      const passwordHash = await hashPassword(String(password));
      const user = insertUser({
        id: `usr-${crypto.randomUUID()}`,
        username: normUser,
        displayName: name.slice(0, 80),
        role,
        passwordHash,
      });
      res.status(201).json({ user: cleanUserResponse(user) });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.patch('/api/users/:id', requireAuth, requireRole('admin'), (req, res) => {
    try {
      const target = findUserById(req.params.id);
      if (!target) {
        res.status(404).json({ error: 'Akun tidak ditemukan.' });
        return;
      }
      const { displayName, role, isActive } = req.body as {
        displayName?: string;
        role?: UserRole;
        isActive?: boolean;
      };
      const nextRole = role ?? target.role;
      if (nextRole !== 'admin' && nextRole !== 'editor' && nextRole !== 'viewer') {
        res.status(400).json({ error: 'Peran tidak valid.' });
        return;
      }
      const nextActive = typeof isActive === 'boolean' ? isActive : target.isActive;
      const nextName = (displayName ?? target.displayName).trim().slice(0, 80) || target.displayName;

      if (target.id === req.user!.id && (!nextActive || nextRole !== 'admin')) {
        res.status(400).json({
          error: 'Anda tidak dapat menonaktifkan atau menurunkan peran akun Admin yang sedang digunakan.',
        });
        return;
      }

      const now = new Date().toISOString();
      sqlite
        .prepare(
          'UPDATE users SET display_name = ?, role = ?, is_active = ?, updated_at = ? WHERE id = ?'
        )
        .run(nextName, nextRole, nextActive ? 1 : 0, now, target.id);

      if (!nextActive || nextRole !== target.role) {
        revokeSessionsForUser(target.id);
      }
      const updated = findUserById(target.id)!;
      res.json({ user: cleanUserResponse(updated) });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/users/:id/reset-password', requireAuth, requireRole('admin'), async (req, res) => {
    try {
      const target = findUserById(req.params.id);
      if (!target) {
        res.status(404).json({ error: 'Akun tidak ditemukan.' });
        return;
      }
      const { newPassword } = req.body as { newPassword?: string };
      const pErr = validatePassword(String(newPassword ?? ''));
      if (pErr) {
        res.status(400).json({ error: pErr });
        return;
      }
      const nextHash = await hashPassword(String(newPassword));
      const now = new Date().toISOString();
      sqlite
        .prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?')
        .run(nextHash, now, target.id);
      revokeSessionsForUser(target.id);
      res.json({ ok: true });
    } catch (err) {
      sendError(res, err);
    }
  });

  // --- Protected Media Read & Delete ---
  app.get('/api/media/:id', requireAuth, (req, res) => {
    try {
      const file = getMediaFileById(req.params.id);
      if (!file) {
        res.status(404).json({ error: 'File gambar tidak ditemukan.' });
        return;
      }
      res.setHeader('Content-Type', file.mimeType);
      res.setHeader('Cache-Control', 'private, max-age=86400');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      fs.createReadStream(file.fullPath).pipe(res);
    } catch {
      res.status(400).json({ error: 'Permintaan file tidak valid.' });
    }
  });

  app.delete('/api/media/:id', requireAuth, requireRole('admin', 'editor'), (req, res) => {
    try {
      const deleted = deleteMediaRecord(req.params.id);
      if (!deleted) {
        res.status(404).json({ error: 'Lampiran tidak ditemukan.' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      sendError(res, err);
    }
  });

  // --- Warehouse Read State ---
  app.get('/api/state', requireAuth, (req, res) => {
    const db = readWarehouseDatabase(req.user!);
    res.json({ db: stripPricingForRole(db, req.user!.role) });
  });

  // --- Settings (Admin Only) ---
  app.put('/api/settings', requireAuth, requireRole('admin'), (req, res) => {
    try {
      const db = runInTransaction(() => {
        const current = readWarehouseDatabase(req.user!);
        const next = updateSettingsOp(current, {
          companyName: req.body.companyName,
          expiryWarnDays: req.body.expiryWarnDays,
          expiryCautionDays: req.body.expiryCautionDays,
          activeDepartment: req.body.activeDepartment,
        });
        writeWarehouseDatabase(next);
        return readWarehouseDatabase(req.user!);
      });
      res.json({ db: stripPricingForRole(db, req.user!.role) });
    } catch (err) {
      sendError(res, err);
    }
  });

  // --- Locations ---
  app.post('/api/locations', requireAuth, requireRole('admin', 'editor'), (req, res) => {
    try {
      const db = runInTransaction(() => {
        const current = readWarehouseDatabase(req.user!);
        const next = upsertLocationOp(current, req.body);
        writeWarehouseDatabase(next);
        return readWarehouseDatabase(req.user!);
      });
      res.json({ db: stripPricingForRole(db, req.user!.role) });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.delete('/api/locations/:code', requireAuth, requireRole('admin', 'editor'), (req, res) => {
    try {
      const db = runInTransaction(() => {
        const current = readWarehouseDatabase(req.user!);
        const next = deleteLocationOp(current, req.params.code);
        writeWarehouseDatabase(next);
        return readWarehouseDatabase(req.user!);
      });
      res.json({ db: stripPricingForRole(db, req.user!.role) });
    } catch (err) {
      sendError(res, err);
    }
  });

  // --- Items (Preserve Admin pricing when Editor edits) ---
  app.post('/api/items', requireAuth, requireRole('admin', 'editor'), (req, res) => {
    try {
      const result = runInTransaction(() => {
        const current = readWarehouseDatabase(req.user!);
        const payload = { ...req.body };
        if (req.user!.role !== 'admin') {
          if (payload.id) {
            const existing = current.items.find((i) => i.id === payload.id);
            payload.unitCost = existing ? existing.unitCost : 0;
          } else {
            payload.unitCost = 0;
          }
        }
        const { db: next, item } = upsertItemOp(current, payload);
        writeWarehouseDatabase(next);
        return { db: readWarehouseDatabase(req.user!), item };
      });
      res.json({
        db: stripPricingForRole(result.db, req.user!.role),
        itemId: result.item.id,
        sku: result.item.sku,
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.patch('/api/items/:id/active', requireAuth, requireRole('admin', 'editor'), (req, res) => {
    try {
      const db = runInTransaction(() => {
        const current = readWarehouseDatabase(req.user!);
        const next = setItemActiveOp(current, req.params.id, Boolean(req.body.isActive));
        writeWarehouseDatabase(next);
        return readWarehouseDatabase(req.user!);
      });
      res.json({ db: stripPricingForRole(db, req.user!.role) });
    } catch (err) {
      sendError(res, err);
    }
  });

  // --- Transactions (Idempotent) ---
  app.post('/api/tx/receive', requireAuth, requireRole('admin', 'editor'), (req, res) => {
    try {
      const out = runInTransaction(() => {
        const current = readWarehouseDatabase(req.user!);
        const { db: next, tx, duplicate } = receiveStockOp(current, req.body);
        if (!duplicate) writeWarehouseDatabase(next);
        return { db: readWarehouseDatabase(req.user!), tx, duplicate: Boolean(duplicate) };
      });
      res.json({
        db: stripPricingForRole(out.db, req.user!.role),
        txId: out.tx.id,
        duplicate: out.duplicate,
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/tx/issue', requireAuth, requireRole('admin', 'editor'), (req, res) => {
    try {
      const out = runInTransaction(() => {
        const current = readWarehouseDatabase(req.user!);
        const { db: next, txs, duplicate } = issueStockOp(current, req.body);
        if (!duplicate) writeWarehouseDatabase(next);
        return { db: readWarehouseDatabase(req.user!), count: txs.length, duplicate: Boolean(duplicate) };
      });
      res.json({
        db: stripPricingForRole(out.db, req.user!.role),
        count: out.count,
        duplicate: out.duplicate,
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/tx/transfer', requireAuth, requireRole('admin', 'editor'), (req, res) => {
    try {
      const out = runInTransaction(() => {
        const current = readWarehouseDatabase(req.user!);
        const { db: next, tx } = transferStockOp(current, req.body);
        writeWarehouseDatabase(next);
        return { db: readWarehouseDatabase(req.user!), txId: tx.id };
      });
      res.json({
        db: stripPricingForRole(out.db, req.user!.role),
        txId: out.txId,
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/tx/quarantine', requireAuth, requireRole('admin', 'editor'), (req, res) => {
    try {
      const { posId, target, reason } = req.body as {
        posId: string;
        target: 'active' | 'quarantine';
        reason: string;
      };
      if (target !== 'active' && target !== 'quarantine') {
        res.status(400).json({ error: 'Status target karantina harus "active" atau "quarantine".' });
        return;
      }
      const db = runInTransaction(() => {
        const current = readWarehouseDatabase(req.user!);
        const next = toggleQuarantineOp(current, posId, target, reason);
        writeWarehouseDatabase(next);
        return readWarehouseDatabase(req.user!);
      });
      res.json({ db: stripPricingForRole(db, req.user!.role) });
    } catch (err) {
      sendError(res, err);
    }
  });

  // --- Stock Opname ---
  app.post('/api/opname', requireAuth, requireRole('admin', 'editor'), (req, res) => {
    try {
      const out = runInTransaction(() => {
        const current = readWarehouseDatabase(req.user!);
        const { db: next, session } = createStockCountOp(current, req.body);
        writeWarehouseDatabase(next);
        return { db: readWarehouseDatabase(req.user!), session };
      });
      res.json({
        db: stripPricingForRole(out.db, req.user!.role),
        sessionId: out.session.id,
        sessionCode: out.session.code,
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.patch(
    '/api/opname/:sessionId/entry/:entryId',
    requireAuth,
    requireRole('admin', 'editor'),
    (req, res) => {
      try {
        const { physicalQty, reason } = req.body as {
          physicalQty: number | null;
          reason: string;
        };
        const db = runInTransaction(() => {
          const current = readWarehouseDatabase(req.user!);
          const next = updateStockCountEntryOp(
            current,
            req.params.sessionId,
            req.params.entryId,
            physicalQty,
            String(reason ?? '')
          );
          writeWarehouseDatabase(next);
          return readWarehouseDatabase(req.user!);
        });
        res.json({ db: stripPricingForRole(db, req.user!.role) });
      } catch (err) {
        sendError(res, err);
      }
    }
  );

  app.post('/api/opname/:sessionId/post', requireAuth, requireRole('admin', 'editor'), (req, res) => {
    try {
      const out = runInTransaction(() => {
        const current = readWarehouseDatabase(req.user!);
        const resOp = postStockCountOp(current, req.params.sessionId);
        writeWarehouseDatabase(resOp.db);
        return {
          db: readWarehouseDatabase(req.user!),
          adjustedCount: resOp.adjustedCount,
          conflictCount: resOp.conflictCount,
        };
      });
      res.json({
        db: stripPricingForRole(out.db, req.user!.role),
        adjustedCount: out.adjustedCount,
        conflictCount: out.conflictCount,
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/opname/:sessionId/cancel', requireAuth, requireRole('admin', 'editor'), (req, res) => {
    try {
      const db = runInTransaction(() => {
        const current = readWarehouseDatabase(req.user!);
        const next = cancelStockCountOp(current, req.params.sessionId);
        writeWarehouseDatabase(next);
        return readWarehouseDatabase(req.user!);
      });
      res.json({ db: stripPricingForRole(db, req.user!.role) });
    } catch (err) {
      sendError(res, err);
    }
  });

  // --- Purchase Requests ---
  app.post('/api/prs', requireAuth, requireRole('admin', 'editor'), (req, res) => {
    try {
      const out = runInTransaction(() => {
        const current = readWarehouseDatabase(req.user!);
        const { db: next, pr } = createPurchaseRequestOp(current, req.body);
        writeWarehouseDatabase(next);
        return { db: readWarehouseDatabase(req.user!), prNumber: pr.prNumber };
      });
      res.json({
        db: stripPricingForRole(out.db, req.user!.role),
        prNumber: out.prNumber,
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.patch('/api/prs/:id/status', requireAuth, requireRole('admin', 'editor'), (req, res) => {
    try {
      const db = runInTransaction(() => {
        const current = readWarehouseDatabase(req.user!);
        const next = updatePRStatusOp(current, req.params.id, req.body.nextStatus);
        writeWarehouseDatabase(next);
        return readWarehouseDatabase(req.user!);
      });
      res.json({ db: stripPricingForRole(db, req.user!.role) });
    } catch (err) {
      sendError(res, err);
    }
  });

  // --- Backup / Import / Reset (Admin Only) ---
  app.get('/api/backup/export', requireAuth, requireRole('admin'), (req, res) => {
    const db = readWarehouseDatabase(req.user!);
    res.setHeader('Content-Type', 'application/json');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="stokcek-backup-${new Date().toISOString().slice(0, 10)}.json"`
    );
    res.send(JSON.stringify(db, null, 2));
  });

  app.post('/api/backup/reset-seed', requireAuth, requireRole('admin'), (req, res) => {
    if (IS_PROD) {
      res.status(403).json({ error: 'Reset ke data contoh dinonaktifkan di lingkungan produksi.' });
      return;
    }
    try {
      const seed = createSeedDatabase();
      const db = runInTransaction(() => {
        writeWarehouseDatabase(seed, { replaceAll: true });
        return readWarehouseDatabase(req.user!);
      });
      res.json({ db });
    } catch (err) {
      sendError(res, err);
    }
  });

  // Unknown API route 404
  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'Endpoint API tidak ditemukan.' });
  });

  // --- Vite middleware in dev, static dist/ in prod ---
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const localDist = path.resolve(import.meta.dirname, 'dist');
    const parentDist = path.resolve(import.meta.dirname, '..', 'dist');
    const distDir = fs.existsSync(localDist) ? localDist : parentDist;
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`StokCek server berjalan di http://0.0.0.0:${PORT} (${IS_PROD ? 'production' : 'development'})`);
  });
}

createServer().catch((err) => {
  console.error('Gagal menjalankan server StokCek:', err);
  process.exit(1);
});
