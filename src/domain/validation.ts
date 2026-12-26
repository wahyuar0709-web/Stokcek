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

export interface SkuPrefixOption {
  prefix: string;
  label: string;
  category: 'raw_material' | 'spare_part' | 'tools_indirect';
}

export const SKU_PREFIX_SUGGESTIONS: SkuPrefixOption[] = [
  { prefix: 'MRO-01', label: 'MRO-01 · Mekanikal / Belt / Bearing', category: 'spare_part' },
  { prefix: 'MRO-02', label: 'MRO-02 · Elektrikal / Motor / Sensor', category: 'spare_part' },
  { prefix: 'MRO-03', label: 'MRO-03 · Pneumatik / Hidrolik', category: 'spare_part' },
  { prefix: 'MRO-04', label: 'MRO-04 · Tools / Cutting / Mata Bor', category: 'tools_indirect' },
  { prefix: 'MRO-05', label: 'MRO-05 · Utility / Bangunan / Cat', category: 'tools_indirect' },
  { prefix: 'MRO-06', label: 'MRO-06 · Container / Packaging', category: 'tools_indirect' },
  { prefix: 'MRO-07', label: 'MRO-07 · ATK / Kebersihan / Indirect', category: 'tools_indirect' },
  { prefix: 'MRO-08', label: 'MRO-08 · Lain-lain MRO', category: 'tools_indirect' },
  { prefix: 'HSE-01', label: 'HSE-01 · APD / Safety', category: 'tools_indirect' },
  { prefix: 'HSE-03', label: 'HSE-03 · Rambu / K3', category: 'tools_indirect' },
  { prefix: 'RM-01', label: 'RM-01 · Raw Material', category: 'raw_material' },
  { prefix: 'CAPEX-01', label: 'CAPEX-01 · Aset / Mesin', category: 'tools_indirect' },
];

export function suggestNextSku(prefix: string, existingSkus: string[]): string {
  const cleanPrefix = normalizeSku(prefix).replace(/-+$/, '');
  const used = new Set(existingSkus.map((s) => normalizeSku(s)));
  const escaped = cleanPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`^${escaped}-(\\d+)$`);
  let maxNum = 0;
  for (const sku of used) {
    const match = sku.match(re);
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  let seq = maxNum + 1;
  let candidate = `${cleanPrefix}-${String(seq).padStart(3, '0')}`;
  while (used.has(candidate)) {
    seq += 1;
    candidate = `${cleanPrefix}-${String(seq).padStart(3, '0')}`;
  }
  return candidate;
}

