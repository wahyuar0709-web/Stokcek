import type { WarehouseLocation } from '../types/inventory';
import { normalizeLocationCode, validateLocationCodeFormat } from './validation';

export const ALPHABET_BINS = Array.from({ length: 26 }, (_, i) =>
  String.fromCharCode(65 + i)
);

export const DEFAULT_RACK_START = 1;
export const DEFAULT_RACK_END = 9;
export const DEFAULT_BIN_START = 'A';
export const DEFAULT_BIN_END = 'S';
export const MAX_BULK_LOCATIONS = 500;

export interface RackRangeOptions {
  rackStart: number;
  rackEnd: number;
  binStart: string;
  binEnd: string;
  separator?: '' | '-';
  zonePrefix?: string;
  existingCodes?: Iterable<string>;
}

export interface RackRangePlan {
  allCodes: string[];
  toCreate: WarehouseLocation[];
  skippedCodes: string[];
  error: string | null;
}

export function buildRackRangePlan(opts: RackRangeOptions): RackRangePlan {
  const rackStart = Math.trunc(opts.rackStart);
  const rackEnd = Math.trunc(opts.rackEnd);
  const binStart = opts.binStart.trim().toUpperCase();
  const binEnd = opts.binEnd.trim().toUpperCase();
  const separator = opts.separator ?? '';
  const zonePrefix = (opts.zonePrefix ?? 'Rak ').trimEnd();

  if (!Number.isFinite(rackStart) || !Number.isFinite(rackEnd) || rackStart < 1 || rackEnd > 99) {
    return {
      allCodes: [],
      toCreate: [],
      skippedCodes: [],
      error: 'Nomor rak harus berupa angka antara 1 sampai 99.',
    };
  }
  if (rackStart > rackEnd) {
    return {
      allCodes: [],
      toCreate: [],
      skippedCodes: [],
      error: 'Nomor rak awal tidak boleh lebih besar dari rak akhir.',
    };
  }

  const startIdx = ALPHABET_BINS.indexOf(binStart);
  const endIdx = ALPHABET_BINS.indexOf(binEnd);
  if (startIdx < 0 || endIdx < 0) {
    return {
      allCodes: [],
      toCreate: [],
      skippedCodes: [],
      error: 'Huruf bin awal dan akhir harus di antara A sampai Z.',
    };
  }
  if (startIdx > endIdx) {
    return {
      allCodes: [],
      toCreate: [],
      skippedCodes: [],
      error: 'Huruf bin awal tidak boleh setelah huruf bin akhir.',
    };
  }

  const totalCount = (rackEnd - rackStart + 1) * (endIdx - startIdx + 1);
  if (totalCount > MAX_BULK_LOCATIONS) {
    return {
      allCodes: [],
      toCreate: [],
      skippedCodes: [],
      error: `Maksimal ${MAX_BULK_LOCATIONS} lokasi dalam satu proses (saat ini ${totalCount}).`,
    };
  }

  const existing = new Set<string>();
  if (opts.existingCodes) {
    for (const c of opts.existingCodes) {
      existing.add(normalizeLocationCode(c));
    }
  }

  const allCodes: string[] = [];
  const toCreate: WarehouseLocation[] = [];
  const skippedCodes: string[] = [];

  for (let rack = rackStart; rack <= rackEnd; rack += 1) {
    const rackStr = String(rack);
    const zoneLabel = zonePrefix ? `${zonePrefix} ${rackStr}` : `Rak ${rackStr}`;
    for (let i = startIdx; i <= endIdx; i += 1) {
      const bin = ALPHABET_BINS[i];
      const code = normalizeLocationCode(`${rackStr}${separator}${bin}`);
      const formatErr = validateLocationCodeFormat(code);
      if (formatErr) {
        return {
          allCodes: [],
          toCreate: [],
          skippedCodes: [],
          error: `Kode lokasi "${code}" tidak valid: ${formatErr}`,
        };
      }
      allCodes.push(code);
      if (existing.has(code)) {
        skippedCodes.push(code);
      } else {
        toCreate.push({
          code,
          zone: zoneLabel,
          rack: rackStr,
          bin,
          description: `Rak ${rackStr} Bin ${bin}`,
          isActive: true,
        });
      }
    }
  }

  return { allCodes, toCreate, skippedCodes, error: null };
}

export function sortLocationsNatural(locations: WarehouseLocation[]): WarehouseLocation[] {
  return [...locations].sort((a, b) =>
    a.code.localeCompare(b.code, 'id', { numeric: true, sensitivity: 'base' })
  );
}
