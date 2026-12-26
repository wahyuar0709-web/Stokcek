export const QTY_SCALE = 1000;

const BULK_UNITS = new Set(['KG', 'GRAM', 'GR', 'LITER', 'ML', 'METER', 'M', 'CM', 'MM', 'ROLL']);

export function isBulkUnit(unit: string): boolean {
  return BULK_UNITS.has(unit.trim().toUpperCase());
}

export function roundQty(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * QTY_SCALE) / QTY_SCALE;
}

export function addQty(a: number, b: number): number {
  return Math.round((roundQty(a) + roundQty(b)) * QTY_SCALE) / QTY_SCALE;
}

export function subQty(a: number, b: number): number {
  return Math.round((roundQty(a) - roundQty(b)) * QTY_SCALE) / QTY_SCALE;
}

export function validateQty(
  qty: number,
  allowDecimal: boolean,
  options?: { allowZero?: boolean }
): string | null {
  if (!Number.isFinite(qty) || Number.isNaN(qty)) {
    return 'Jumlah harus berupa angka yang valid.';
  }
  const minAllowed = options?.allowZero ? 0 : 0.001;
  if (qty < minAllowed) {
    return options?.allowZero
      ? 'Jumlah tidak boleh negatif.'
      : 'Jumlah harus lebih besar dari 0.';
  }
  if (!allowDecimal && !Number.isInteger(roundQty(qty))) {
    return 'Satuan barang ini hanya menerima bilangan bulat.';
  }
  const scaled = Math.round(qty * QTY_SCALE);
  if (Math.abs(scaled / QTY_SCALE - qty) > 1e-9) {
    return 'Maksimal 3 angka di belakang koma.';
  }
  return null;
}

export function formatQty(value: number, unit?: string): string {
  const safe = roundQty(value);
  const formatted = new Intl.NumberFormat('id-ID', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 3,
  }).format(safe);
  return unit ? `${formatted} ${unit}` : formatted;
}

export function formatCurrencyIDR(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(safe);
}
