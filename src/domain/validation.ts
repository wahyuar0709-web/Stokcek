import type { PurchaseRequestStatus, UserRole } from '../types/inventory';

export const SKU_REGEX = /^[A-Z0-9][A-Z0-9._-]{1,23}$/;
export const LOCATION_CODE_REGEX = /^[A-Z0-9][A-Z0-9_-]{1,19}$/;

export function normalizeSku(raw: string): string {
  return raw.trim().toUpperCase();
}

export function normalizeLocationCode(raw: string): string {
  return raw.trim().toUpperCase();
}

export function validateSkuFormat(raw: string): string | null {
  const sku = normalizeSku(raw);
  if (!sku) return 'Kode SKU wajib diisi.';
  if (sku.length < 2 || sku.length > 24) {
    return 'Kode SKU harus terdiri dari 2–24 karakter.';
  }
  if (!SKU_REGEX.test(sku)) {
    return 'Kode SKU hanya boleh huruf kapital (A–Z), angka, titik, strip, atau garis bawah (ASCII aman untuk barcode).';
  }
  return null;
}

export function validateLocationCodeFormat(raw: string): string | null {
  const code = normalizeLocationCode(raw);
  if (!code) return 'Kode lokasi rak wajib diisi.';
  if (!LOCATION_CODE_REGEX.test(code)) {
    return 'Kode lokasi hanya boleh huruf kapital, angka, strip (-), atau garis bawah (_), maks 20 karakter.';
  }
  return null;
}

export function canWrite(role: UserRole): boolean {
  return role === 'admin' || role === 'editor';
}

export function isAdminRole(role: UserRole): boolean {
  return role === 'admin';
}

export const ALLOWED_PR_TRANSITIONS: Record<PurchaseRequestStatus, PurchaseRequestStatus[]> = {
  draft: ['submitted', 'cancelled'],
  submitted: ['approved', 'draft', 'cancelled'],
  approved: ['partial', 'received', 'cancelled'],
  partial: ['partial', 'received', 'cancelled'],
  received: [],
  cancelled: [],
};

export function isActivePRStatus(status: PurchaseRequestStatus): boolean {
  return (
    status === 'draft' ||
    status === 'submitted' ||
    status === 'approved' ||
    status === 'partial'
  );
}

export function generateIdempotencyKey(prefix = 'TX'): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8).toUpperCase()
      : Math.random().toString(36).slice(2, 10).toUpperCase();
  const ts = Date.now().toString(36).toUpperCase();
  return `${prefix}-${ts}-${rand}`;
}

export function generateDocCode(prefix: string): string {
  const now = new Date();
  const yy = String(now.getFullYear()).slice(-2);
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 4; i++) {
    suffix += chars[Math.floor(Math.random() * chars.length)];
  }
  return `${prefix}-${yy}${mm}-${suffix}`;
}
