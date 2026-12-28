import type { UpsertItemPayload } from '../data/repository';
import { getTodayWIB } from '../domain/dates';
import { roundQty } from '../domain/qty';
import {
  canWrite,
  normalizeLocationCode,
  normalizeSku,
  validateSkuFormat,
} from '../domain/validation';
import type {
  InventoryItem,
  ItemCategory,
  UserRole,
  WarehouseLocation,
} from '../types/inventory';
import { parseXlsxBytes } from '../utils/xlsxReader';
import { buildXlsxBlob, type XlsxCell, type XlsxSheet } from '../utils/xlsxWriter';
import { parseLegacyNotesMeta } from './inventoryExcelExport';
import { writeService } from './writeService';

export interface ParsedMasterImportRow {
  sheetName: string;
  rowNum: number;
  action: 'create' | 'update' | 'error';
  sku: string;
  noDaftarBc: string;
  name: string;
  specification: string;
  category: ItemCategory;
  subCategory: string;
  unit: string;
  allowDecimal: boolean;
  defaultLocationCode: string;
  supplierName: string;
  minStock: number | null;
  reorderPoint: number | null;
  notes: string;
  existingItemId?: string;
  errors: string[];
  warnings: string[];
}

export interface ParsedInImportRow {
  sheetName: string;
  rowNum: number;
  status: 'ready' | 'error';
  sku: string;
  itemName: string;
  qty: number;
  unit: string;
  locationCode: string;
  lotNumber: string;
  expiryDate: string | null;
  dateISO: string;
  referenceDoc: string;
  counterparty: string;
  notes: string;
  idempotencyKey: string;
  usesNewMasterItem: boolean;
  errors: string[];
  warnings: string[];
}

export interface InventoryExcelImportPreview {
  fileName: string;
  sheetNames: string[];
  masterRows: ParsedMasterImportRow[];
  inRows: ParsedInImportRow[];
  stats: {
    masterCreate: number;
    masterUpdate: number;
    masterError: number;
    inReady: number;
    inError: number;
  };
}

export interface InventoryExcelImportProgress {
  phase: 'master' | 'in';
  done: number;
  total: number;
  currentSku: string;
}

export interface InventoryExcelImportResult {
  itemsCreated: number;
  itemsUpdated: number;
  inCreated: number;
  inDuplicates: number;
  failed: Array<{
    phase: 'master' | 'in';
    sheetName: string;
    rowNum: number;
    sku: string;
    message: string;
  }>;
}

function normHeader(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function getCell(row: string[], colIdx: number): string {
  if (colIdx < 0 || colIdx >= row.length) return '';
  return (row[colIdx] ?? '').trim();
}

function findCol(headers: string[], aliases: string[]): number {
  const norm = headers.map((h) => normHeader(h));
  for (const alias of aliases) {
    const target = normHeader(alias);
    const exact = norm.indexOf(target);
    if (exact >= 0) return exact;
  }
  return -1;
}

function findHeaderRow(rows: string[][], keyAliases: string[], maxScan = 5): number {
  const limit = Math.min(rows.length, maxScan);
  for (let r = 0; r < limit; r += 1) {
    const row = rows[r];
    if (!row || row.length === 0) continue;
    if (findCol(row, keyAliases) >= 0) return r;
  }
  return -1;
}

function parseExcelNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Normalisasi format angka lokal (1.250,5 -> 1250.5 atau 1,250.5 -> 1250.5)
  let s = trimmed.replace(/\s+/g, '');
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) {
    s = s.replace(/\./g, '').replace(',', '.');
  } else if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) {
    s = s.replace(/,/g, '');
  } else if (s.includes(',') && !s.includes('.')) {
    s = s.replace(',', '.');
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function parseBooleanFlag(raw: string): boolean | null {
  const v = raw.trim().toLowerCase();
  if (!v) return null;
  if (['ya', 'yes', 'y', 'true', '1', 'boleh'].includes(v)) return true;
  if (['tidak', 'no', 'n', 'false', '0', 'bukan'].includes(v)) return false;
  return null;
}

/** Konversi DD/MM/YYYY, YYYY-MM-DD, atau Excel serial date ke YYYY-MM-DD. */
export function parseExcelDateToISO(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;

  const isoM = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoM) {
    return `${isoM[1]}-${isoM[2]}-${isoM[3]}`;
  }

  const dmyM = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmyM) {
    const dd = dmyM[1].padStart(2, '0');
    const mm = dmyM[2].padStart(2, '0');
    const yyyy = dmyM[3];
    const d = Number(dd);
    const m = Number(mm);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${yyyy}-${mm}-${dd}`;
    }
    return null;
  }

  // Serial number Excel (epoch 1899-12-30)
  if (/^\d{4,6}(\.\d+)?$/.test(s)) {
    const serial = Math.floor(Number(s));
    if (serial > 20000 && serial < 100000) {
      const utcMs = Date.UTC(1899, 11, 30) + serial * 86400000;
      const dt = new Date(utcMs);
      const y = dt.getUTCFullYear();
      const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
      const d = String(dt.getUTCDate()).padStart(2, '0');
      return `${y}-${m}-${d}`;
    }
  }

  return null;
}

function mapCategoryAndSub(
  rawCat: string,
  sheetName: string
): { category: ItemCategory; subCategory: string } {
  const lower = `${rawCat} ${sheetName}`.toLowerCase();
  if (lower.includes('spare')) return { category: 'spare_part', subCategory: 'Spare Part' };
  if (lower.includes('tools') || lower.includes('cutting')) {
    return { category: 'tools_indirect', subCategory: 'Tools' };
  }
  if (lower.includes('consumable') || lower.includes('raw') || lower.includes('bahan')) {
    return { category: 'raw_material', subCategory: 'Consumable' };
  }
  if (lower.includes('indirect') || lower.includes('apd') || lower.includes('atk')) {
    return { category: 'tools_indirect', subCategory: 'Indirect' };
  }
  return { category: 'spare_part', subCategory: 'Spare Part' };
}

function mergeNoDaftarBcIntoNotes(existingNotes: string | undefined, noDaftarBc: string, extraNotes: string): string {
  const cleanBc = noDaftarBc.replace(/\|/g, ' ').trim();
  const cleanExtra = extraNotes.replace(/\|/g, ' ').trim();
  if (!existingNotes || !existingNotes.trim()) {
    const parts: string[] = [];
    if (cleanBc) parts.push(`No Daftar BC: ${cleanBc}`);
    if (cleanExtra) parts.push(cleanExtra);
    return parts.join(' | ');
  }

  const segments = existingNotes
    .split('|')
    .map((s) => s.trim())
    .filter(Boolean);

  let bcReplaced = false;
  const next = segments.map((seg) => {
    if (/^No\.?\s*Daftar\s*BC\s*:/i.test(seg)) {
      if (cleanBc) {
        bcReplaced = true;
        return `No Daftar BC: ${cleanBc}`;
      }
    }
    return seg;
  });

  if (cleanBc && !bcReplaced) {
    next.unshift(`No Daftar BC: ${cleanBc}`);
  }
  if (cleanExtra && !next.some((s) => s.toLowerCase() === cleanExtra.toLowerCase())) {
    next.push(cleanExtra);
  }
  return next.join(' | ');
}

function hashKey(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).toUpperCase().padStart(8, '0');
}

function isMasterSheetName(name: string): boolean {
  const n = name.trim().toLowerCase();
  return (
    n === 'master barang' ||
    n === 'master' ||
    n === 'barang' ||
    n === 'spare part' ||
    n === 'tools' ||
    n === 'indirect' ||
    n === 'consumable'
  );
}

function isInSheetName(name: string): boolean {
  const n = name.trim().toLowerCase();
  return n === 'riwayat in' || n === 'barang masuk' || n === 'in' || n === 'transaksi in';
}

/** Parsing dan validasi file Excel (.xlsx) untuk pratinjau Master Barang + Riwayat IN. */
export async function parseInventoryExcelImport(params: {
  file: File;
  existingItems: InventoryItem[];
  locations: WarehouseLocation[];
}): Promise<InventoryExcelImportPreview> {
  const buffer = await params.file.arrayBuffer();
  const sheets = await parseXlsxBytes(new Uint8Array(buffer));

  const itemBySku = new Map<string, InventoryItem>();
  for (const it of params.existingItems) {
    itemBySku.set(normalizeSku(it.sku), it);
  }

  const activeLocationCodes = new Set(
    params.locations.filter((l) => l.isActive).map((l) => normalizeLocationCode(l.code))
  );
  const allLocationCodes = new Set(
    params.locations.map((l) => normalizeLocationCode(l.code))
  );
  const fallbackLocation =
    params.locations.find((l) => l.isActive)?.code ?? params.locations[0]?.code ?? '';

  const masterRows: ParsedMasterImportRow[] = [];
  const seenMasterSkus = new Set<string>();
  const newMasterSkuMeta = new Map<string, { name: string; unit: string; allowDecimal: boolean; defaultLoc: string }>();

  // 1. Parse tab Master Barang (atau tab kategori hasil ekspor StokCek)
  const masterSheets = sheets.filter((s) => isMasterSheetName(s.name));
  for (const sheet of masterSheets) {
    const headerRowIdx = findHeaderRow(sheet.rows, [
      'material code',
      'sku',
      'kode sku',
      'kode barang',
    ]);
    if (headerRowIdx < 0) continue;

    const headers = sheet.rows[headerRowIdx];
    const colSku = findCol(headers, ['material code', 'sku', 'kode sku', 'kode barang']);
    const colBc = findCol(headers, ['no daftar bc', 'no bc', 'daftar bc']);
    const colName = findCol(headers, ['material name', 'nama barang', 'nama']);
    const colSpec = findCol(headers, ['material specification', 'spesifikasi', 'spec']);
    const colCat = findCol(headers, ['kategori', 'tab kategori', 'category', 'sub kategori']);
    const colUnit = findCol(headers, ['unit', 'satuan']);
    const colAllowDec = findCol(headers, ['boleh desimal', 'desimal', 'allow decimal']);
    const colLoc = findCol(headers, ['kode rak', 'rak', 'lokasi rak', 'location', 'default location']);
    const colVendor = findCol(headers, ['vendor', 'supplier', 'pemasok', 'supplier name']);
    const colMin = findCol(headers, ['min stok', 'min stock', 'minimum']);
    const colRop = findCol(headers, ['rop', 'reorder point', 'titik pesan ulang']);
    const colNotes = findCol(headers, ['catatan', 'notes', 'keterangan']);

    for (let r = headerRowIdx + 1; r < sheet.rows.length; r += 1) {
      const row = sheet.rows[r];
      if (!row || row.every((v) => !v || !v.trim())) continue;

      const rawSku = getCell(row, colSku);
      if (!rawSku || /^total\b/i.test(rawSku)) continue;

      const sku = normalizeSku(rawSku);
      const errors: string[] = [];
      const warnings: string[] = [];
      const skuErr = validateSkuFormat(sku);
      if (skuErr) errors.push(skuErr);
      if (seenMasterSkus.has(sku)) {
        errors.push(`SKU duplikat di dalam file (${sku}).`);
      }

      const existing = itemBySku.get(sku);
      const rawName = getCell(row, colName);
      const name = rawName || existing?.name || '';
      if (!name) errors.push('Nama barang wajib diisi.');

      const specification = getCell(row, colSpec);
      const noDaftarBc = getCell(row, colBc);
      const rawUnit = getCell(row, colUnit).toUpperCase();
      const unit = rawUnit || existing?.unit || '';
      if (!unit) errors.push('Satuan (Unit) wajib diisi.');

      const rawAllowDec = parseBooleanFlag(getCell(row, colAllowDec));
      const allowDecimal =
        rawAllowDec ??
        existing?.allowDecimal ??
        ['KG', 'GRAM', 'G', 'LITER', 'L', 'ML', 'M', 'METER', 'MM', 'CM'].includes(unit);

      const rawLoc = normalizeLocationCode(getCell(row, colLoc));
      let loc = rawLoc || existing?.defaultLocationCode || fallbackLocation;
      if (rawLoc) {
        if (!activeLocationCodes.has(rawLoc)) {
          if (allLocationCodes.has(rawLoc)) {
            errors.push(`Lokasi rak "${rawLoc}" tidak aktif.`);
          } else {
            errors.push(`Lokasi rak "${rawLoc}" belum terdaftar di Master Lokasi.`);
          }
        }
      } else if (!existing && loc) {
        warnings.push(`Rak kosong, otomatis pakai "${loc}".`);
      }

      const rawMin = getCell(row, colMin);
      const parsedMin = rawMin ? parseExcelNumber(rawMin) : null;
      if (rawMin && (parsedMin === null || parsedMin < 0)) {
        errors.push('Min Stok harus berupa angka >= 0.');
      }

      const rawRop = getCell(row, colRop);
      const parsedRop = rawRop ? parseExcelNumber(rawRop) : null;
      if (rawRop && (parsedRop === null || parsedRop < 0)) {
        errors.push('ROP harus berupa angka >= 0.');
      }

      const rawCat = getCell(row, colCat);
      const catInfo =
        existing && !rawCat
          ? { category: existing.category, subCategory: existing.subCategory }
          : mapCategoryAndSub(rawCat, sheet.name);

      const supplierName = getCell(row, colVendor);
      const notesRaw = getCell(row, colNotes);

      if (!errors.length) {
        seenMasterSkus.add(sku);
        if (!existing) {
          newMasterSkuMeta.set(sku, { name, unit, allowDecimal, defaultLoc: loc });
        }
      }

      masterRows.push({
        sheetName: sheet.name,
        rowNum: r + 1,
        action: errors.length > 0 ? 'error' : existing ? 'update' : 'create',
        sku,
        noDaftarBc,
        name,
        specification,
        category: catInfo.category,
        subCategory: catInfo.subCategory,
        unit,
        allowDecimal,
        defaultLocationCode: loc,
        supplierName,
        minStock: parsedMin,
        reorderPoint: parsedRop,
        notes: notesRaw,
        existingItemId: existing?.id,
        errors,
        warnings,
      });
    }
  }

  // 2. Parse tab Riwayat IN (barang masuk memanjang ke bawah)
  const inRows: ParsedInImportRow[] = [];
  const inOccurrence = new Map<string, number>();
  const inSheets = sheets.filter((s) => isInSheetName(s.name));

  for (const sheet of inSheets) {
    const headerRowIdx = findHeaderRow(sheet.rows, [
      'material code',
      'sku',
      'kode sku',
      'kode barang',
    ]);
    if (headerRowIdx < 0) continue;

    const headers = sheet.rows[headerRowIdx];
    const colDate = findCol(headers, ['tanggal wib', 'tanggal', 'date', 'tgl masuk']);
    const colSku = findCol(headers, ['material code', 'sku', 'kode sku', 'kode barang']);
    const colName = findCol(headers, ['material name', 'nama barang', 'nama']);
    const colLot = findCol(headers, ['lot batch', 'lot', 'batch', 'no lot']);
    const colExp = findCol(headers, ['exp date', 'expired date', 'expired', 'tgl expired', 'kedaluwarsa']);
    const colQty = findCol(headers, ['qty in', 'qty', 'jumlah masuk', 'jumlah']);
    const colUnit = findCol(headers, ['unit', 'satuan']);
    const colLoc = findCol(headers, ['lokasi rak', 'rak', 'lokasi', 'location']);
    const colRef = findCol(headers, ['no invoice po ref', 'no invoice', 'invoice', 'po', 'referensi', 'ref']);
    const colSupplier = findCol(headers, ['supplier asal', 'supplier', 'vendor', 'pengirim']);
    const colNotes = findCol(headers, ['catatan', 'notes', 'keterangan']);

    for (let r = headerRowIdx + 1; r < sheet.rows.length; r += 1) {
      const row = sheet.rows[r];
      if (!row || row.every((v) => !v || !v.trim())) continue;

      const colBText = getCell(row, 1);
      const rawSku = getCell(row, colSku);
      if (/^total\b/i.test(colBText) || /^total\b/i.test(rawSku)) continue;
      if (!rawSku && !getCell(row, colQty)) continue;

      const sku = normalizeSku(rawSku);
      const errors: string[] = [];
      const warnings: string[] = [];

      const skuErr = validateSkuFormat(sku);
      if (skuErr) errors.push(skuErr);

      const existing = itemBySku.get(sku);
      const newMeta = newMasterSkuMeta.get(sku);
      if (!skuErr && !existing && !newMeta) {
        errors.push(`SKU "${sku}" belum terdaftar (tambahkan dulu di tab Master Barang).`);
      }
      if (existing && !existing.isActive) {
        errors.push(`Barang "${sku}" sedang nonaktif sehingga tidak boleh menerima stok.`);
      }

      const rawQty = getCell(row, colQty);
      const parsedQty = parseExcelNumber(rawQty);
      const qty = parsedQty !== null ? roundQty(parsedQty) : 0;
      if (parsedQty === null || qty <= 0) {
        errors.push('Qty IN harus berupa angka > 0.');
      }

      const allowDecimal = existing?.allowDecimal ?? newMeta?.allowDecimal ?? false;
      if (parsedQty !== null && qty > 0 && !allowDecimal && Math.round(qty * 1000) % 1000 !== 0) {
        errors.push(`Barang "${sku}" tidak mengizinkan kuantitas desimal (${qty}).`);
      }

      const rawLoc = normalizeLocationCode(getCell(row, colLoc));
      const loc = rawLoc || existing?.defaultLocationCode || newMeta?.defaultLoc || fallbackLocation;
      if (rawLoc) {
        if (!activeLocationCodes.has(rawLoc)) {
          errors.push(
            allLocationCodes.has(rawLoc)
              ? `Lokasi rak "${rawLoc}" tidak aktif.`
              : `Lokasi rak "${rawLoc}" belum terdaftar di Master Lokasi.`
          );
        }
      } else if (!loc) {
        errors.push('Lokasi rak tujuan wajib diisi.');
      }

      const rawDate = getCell(row, colDate);
      const parsedDate = rawDate ? parseExcelDateToISO(rawDate) : getTodayWIB();
      const dateISO = parsedDate ?? getTodayWIB();
      if (rawDate && !parsedDate) {
        warnings.push(`Format tanggal "${rawDate}" tidak dikenali, dipakai tanggal hari ini.`);
      }

      const rawExp = getCell(row, colExp);
      const expISO = rawExp ? parseExcelDateToISO(rawExp) : null;
      if (rawExp && !expISO) {
        errors.push(`Format Exp. Date "${rawExp}" tidak valid (gunakan DD/MM/YYYY atau YYYY-MM-DD).`);
      }

      const lotNumber = getCell(row, colLot).toUpperCase() || 'STD';
      const referenceDoc = getCell(row, colRef);
      const counterparty = getCell(row, colSupplier);
      const notes = getCell(row, colNotes);
      const itemName = getCell(row, colName) || existing?.name || newMeta?.name || sku;
      const unit = getCell(row, colUnit).toUpperCase() || existing?.unit || newMeta?.unit || '';

      // Kunci idempotensi deterministik agar impor ulang file yang sama tidak menggandakan stok
      const baseSig = `${sku}|${dateISO}|${lotNumber}|${Math.round(qty * 1000)}|${loc}|${referenceDoc.trim().toUpperCase()}`;
      const occ = (inOccurrence.get(baseSig) ?? 0) + 1;
      inOccurrence.set(baseSig, occ);
      const idempotencyKey = `IMP-${hashKey(`${baseSig}|${occ}`)}`;

      inRows.push({
        sheetName: sheet.name,
        rowNum: r + 1,
        status: errors.length > 0 ? 'error' : 'ready',
        sku,
        itemName,
        qty,
        unit,
        locationCode: loc,
        lotNumber,
        expiryDate: expISO,
        dateISO,
        referenceDoc,
        counterparty,
        notes,
        idempotencyKey,
        usesNewMasterItem: Boolean(!existing && newMeta),
        errors,
        warnings,
      });
    }
  }

  if (masterRows.length === 0 && inRows.length === 0) {
    throw new Error(
      'Tidak ditemukan data valid. Pastikan file memiliki tab "Master Barang" (atau tab kategori StokCek) dan/atau "Riwayat IN".'
    );
  }

  const masterCreate = masterRows.filter((r) => r.action === 'create').length;
  const masterUpdate = masterRows.filter((r) => r.action === 'update').length;
  const masterError = masterRows.filter((r) => r.action === 'error').length;
  const inReady = inRows.filter((r) => r.status === 'ready').length;
  const inError = inRows.filter((r) => r.status === 'error').length;

  return {
    fileName: params.file.name,
    sheetNames: sheets.map((s) => s.name),
    masterRows,
    inRows,
    stats: {
      masterCreate,
      masterUpdate,
      masterError,
      inReady,
      inError,
    },
  };
}

/** Jalankan impor Master Barang diikuti Riwayat IN melalui RPC Supabase yang aman. */
export async function executeInventoryExcelImport(params: {
  preview: InventoryExcelImportPreview;
  existingItems: InventoryItem[];
  role: UserRole;
  includeMaster: boolean;
  includeIn: boolean;
  onProgress?: (p: InventoryExcelImportProgress) => void;
}): Promise<InventoryExcelImportResult> {
  if (!canWrite(params.role)) {
    throw new Error('Peran Anda hanya baca-saja dan tidak diizinkan mengimpor data.');
  }

  const itemBySku = new Map<string, InventoryItem>();
  for (const it of params.existingItems) {
    itemBySku.set(normalizeSku(it.sku), it);
  }
  const resolvedItemIds = new Map<string, string>();
  for (const it of params.existingItems) {
    resolvedItemIds.set(normalizeSku(it.sku), it.id);
  }

  const result: InventoryExcelImportResult = {
    itemsCreated: 0,
    itemsUpdated: 0,
    inCreated: 0,
    inDuplicates: 0,
    failed: [],
  };

  const masterToRun = params.includeMaster
    ? params.preview.masterRows.filter((r) => r.action === 'create' || r.action === 'update')
    : [];
  const inToRun = params.includeIn
    ? params.preview.inRows.filter((r) => r.status === 'ready')
    : [];

  // Tahap 1: Upsert Master Barang lebih dulu agar transaksi IN untuk barang baru langsung terhubung
  for (let i = 0; i < masterToRun.length; i += 1) {
    const row = masterToRun[i];
    params.onProgress?.({
      phase: 'master',
      done: i,
      total: masterToRun.length,
      currentSku: row.sku,
    });

    const existing = itemBySku.get(row.sku);
    const mergedNotes = mergeNoDaftarBcIntoNotes(existing?.notes, row.noDaftarBc, row.notes);

    const payload: UpsertItemPayload = {
      id: existing?.id,
      sku: row.sku,
      name: row.name,
      specification: row.specification || existing?.specification || '',
      notes: mergedNotes,
      category: row.category,
      subCategory: row.subCategory,
      unit: row.unit,
      allowDecimal: row.allowDecimal,
      minStock: row.minStock ?? existing?.minStock ?? 0,
      reorderPoint: row.reorderPoint ?? existing?.reorderPoint ?? 0,
      maxStock: existing?.maxStock ?? 0,
      defaultLocationCode: row.defaultLocationCode,
      unitCost: existing?.unitCost ?? 0,
      trackBatch: existing?.trackBatch ?? false,
      shelfLifeDays: existing?.shelfLifeDays ?? null,
      criticality: existing?.criticality ?? 'standard',
      machineRef: existing?.machineRef ?? '',
      leadTimeDays: existing?.leadTimeDays ?? 0,
      supplierName: row.supplierName || existing?.supplierName || '',
    };

    try {
      const res = await writeService.upsertItem(payload);
      resolvedItemIds.set(row.sku, res.itemId);
      if (existing) {
        result.itemsUpdated += 1;
      } else {
        result.itemsCreated += 1;
      }
    } catch (err) {
      result.failed.push({
        phase: 'master',
        sheetName: row.sheetName,
        rowNum: row.rowNum,
        sku: row.sku,
        message: err instanceof Error ? err.message : 'Gagal menyimpan master barang.',
      });
    }
  }

  // Tahap 2: Catat transaksi barang masuk (IN) dengan kunci idempotensi deterministik
  for (let i = 0; i < inToRun.length; i += 1) {
    const row = inToRun[i];
    params.onProgress?.({
      phase: 'in',
      done: i,
      total: inToRun.length,
      currentSku: row.sku,
    });

    const itemId = resolvedItemIds.get(row.sku);
    if (!itemId) {
      result.failed.push({
        phase: 'in',
        sheetName: row.sheetName,
        rowNum: row.rowNum,
        sku: row.sku,
        message: `SKU "${row.sku}" belum tersimpan di master barang.`,
      });
      continue;
    }

    const noteParts: string[] = [];
    if (row.dateISO) noteParts.push(`Tgl dokumen: ${row.dateISO}`);
    const cleanTxNotes = parseLegacyNotesMeta(row.notes).auditNotes || row.notes;
    if (cleanTxNotes.trim()) noteParts.push(cleanTxNotes.trim());

    try {
      const res = await writeService.receiveStock({
        idempotencyKey: row.idempotencyKey,
        itemId,
        qty: row.qty,
        locationCode: row.locationCode,
        lotNumber: row.lotNumber,
        manufactureDate: null,
        expiryDate: row.expiryDate,
        supplierRef: row.referenceDoc,
        counterparty: row.counterparty,
        notes: noteParts.join(' | '),
      });
      if (res.duplicate) {
        result.inDuplicates += 1;
      } else {
        result.inCreated += 1;
      }
    } catch (err) {
      result.failed.push({
        phase: 'in',
        sheetName: row.sheetName,
        rowNum: row.rowNum,
        sku: row.sku,
        message: err instanceof Error ? err.message : 'Gagal mencatat barang masuk.',
      });
    }
  }

  return result;
}

/** Unduh template Excel resmi untuk impor Master Barang dan Riwayat IN sekaligus. */
export function downloadInventoryImportTemplate(locations: WarehouseLocation[]): string {
  const activeLocs = locations.filter((l) => l.isActive);
  const sampleLoc = activeLocs[0]?.code ?? 'BELUM-DIATUR';

  const guideRows: XlsxCell[][] = [
    [{ v: 'TEMPLATE IMPOR EXCEL — STOKCEK', s: 8 }],
    [{ v: 'Gunakan tab "Master Barang" untuk tambah/perbarui barang dan tab "Riwayat IN" untuk mencatat barang masuk secara massal.', s: 9 }],
    [],
    [{ v: 'Panduan Singkat', s: 13 }],
    [{ v: '1. Anda bisa mengisi tab "Master Barang" saja, "Riwayat IN" saja, atau keduanya sekaligus (barang baru dibuat dulu lalu stok IN masuk otomatis).', s: 0 }],
    [{ v: '2. Kolom Kode SKU / Material code wajib unik, huruf kapital/angka/titik/strip/garis bawah (2–24 karakter).', s: 0 }],
    [{ v: '3. Kategori yang dikenali: Spare Part, Tools, Indirect, atau Consumable.', s: 0 }],
    [{ v: '4. Kode Rak harus sudah terdaftar & aktif di menu Lokasi Rak StokCek. Daftar lokasi aktif saat ini:', s: 0 }],
    [{ v: activeLocs.map((l) => l.code).join(', ') || '(belum ada lokasi aktif)', s: 4 }],
    [{ v: '5. Format tanggal: DD/MM/YYYY (mis. 27/12/2026). Baris duplikat pada file yang sama akan otomatis dilewati saat diimpor ulang.', s: 0 }],
    [{ v: '6. Hapus baris contoh (baris 2) sebelum mengisi data Anda yang sebenarnya.', s: 0 }],
  ];

  const guideSheet: XlsxSheet = {
    name: 'Petunjuk',
    rows: guideRows,
    colWidths: [96],
    rowHeights: { 1: 28, 2: 20, 9: 32 },
    tabColor: '0F2744',
  };

  const masterHeaders = [
    'Material code',
    'No Daftar BC',
    'Material name',
    'Material specification',
    'Kategori',
    'Unit',
    'Boleh Desimal',
    'RAK',
    'Vendor',
    'Min Stok',
    'ROP',
    'Catatan',
  ];
  const masterSheet: XlsxSheet = {
    name: 'Master Barang',
    rows: [
      masterHeaders.map((h) => ({ v: h, s: 1 })),
      [
        { v: 'MRO-01-999', s: 0 },
        { v: 'BC-123456', s: 10 },
        { v: 'Bearing 6205-2RS (CONTOH - HAPUS)', s: 0 },
        { v: '25x52x15mm', s: 0 },
        { v: 'Spare Part', s: 10 },
        { v: 'PCS', s: 10 },
        { v: 'Tidak', s: 10 },
        { v: sampleLoc, s: 10 },
        { v: 'PT Contoh Supplier', s: 0 },
        { v: 2, s: 3 },
        { v: 5, s: 3 },
        { v: 'Hapus baris contoh ini sebelum impor', s: 0 },
      ],
    ],
    colWidths: [18, 14, 34, 24, 14, 8, 13, 14, 24, 10, 10, 30],
    rowHeights: { 1: 28 },
    freezeRows: 1,
    tabColor: '0F4C81',
  };

  const inHeaders = [
    'No.',
    'Tanggal (WIB)',
    'Jam (WIB)',
    'Tab Kategori',
    'Material code',
    'No Daftar BC',
    'Material name',
    'Lot / Batch',
    'Exp. Date',
    'Qty IN',
    'Unit',
    'Lokasi Rak',
    'No. Invoice / PO / Ref',
    'Supplier / Asal',
    'Catatan',
  ];
  const inSheet: XlsxSheet = {
    name: 'Riwayat IN',
    rows: [
      inHeaders.map((h, i) => ({ v: h, s: i === 9 ? 27 : 1 })),
      [
        { v: 1, s: 10 },
        { v: '27/12/2026', s: 10 },
        { v: '09:00', s: 10 },
        { v: 'Spare Part', s: 10 },
        { v: 'MRO-01-999', s: 0 },
        { v: 'BC-123456', s: 10 },
        { v: 'Bearing 6205-2RS (CONTOH - HAPUS)', s: 0 },
        { v: 'STD', s: 10 },
        { v: '', s: 10 },
        { v: 10, s: 30 },
        { v: 'PCS', s: 10 },
        { v: sampleLoc, s: 10 },
        { v: 'INV-2026-001', s: 0 },
        { v: 'PT Contoh Supplier', s: 0 },
        { v: 'Hapus baris contoh ini sebelum impor', s: 0 },
      ],
    ],
    colWidths: [6, 13, 9, 13, 18, 14, 34, 14, 12, 11, 8, 14, 22, 24, 30],
    rowHeights: { 1: 28 },
    freezeRows: 1,
    tabColor: '15803D',
  };

  const blob = buildXlsxBlob([guideSheet, masterSheet, inSheet]);
  const filename = `template-impor-stokcek-${getTodayWIB()}.xlsx`;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  return filename;
}
