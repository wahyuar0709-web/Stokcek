import { getTodayWIB } from '../domain/dates';
import { roundQty, validateQty } from '../domain/qty';
import type { InventoryItem, WarehouseLocation } from '../types/inventory';
import { compressImageFile, type CompressedImage } from '../utils/imageCompress';
import { mediaService } from './mediaService';
import { getSupabaseClient } from './supabase';
import { writeService } from './writeService';

export interface AiInvoiceHeader {
  supplierName: string;
  referenceDoc: string;
  documentDate: string; // YYYY-MM-DD or ''
}

export interface AiInvoiceRawLine {
  rawCode: string;
  rawName: string;
  qty: number;
  rawUnit: string;
  lotNumber: string;
  expiryDate: string;
  note: string;
}

export interface AiInvoiceExtraction {
  header: AiInvoiceHeader;
  items: AiInvoiceRawLine[];
  warnings: string[];
  model: string;
}

export type AiMatchStatus = 'matched' | 'needs_review' | 'unmatched';
export type AiPostStatus = 'idle' | 'saved' | 'duplicate' | 'error';

export interface AiInvoiceDraftLine {
  id: string;
  index: number;
  rawCode: string;
  rawName: string;
  rawUnit: string;
  rawNote: string;
  matchedItemId: string;
  matchStatus: AiMatchStatus;
  matchScore: number;
  matchReason: string;
  qtyInput: string;
  locationCode: string;
  lotNumber: string;
  manufactureDate: string;
  expiryDate: string;
  include: boolean;
  postStatus: AiPostStatus;
  postMessage: string;
  savedTxId?: string;
}

export interface AiDraftPostProgress {
  done: number;
  total: number;
  currentLabel: string;
}

export interface AiDraftPostResult {
  savedCount: number;
  duplicateCount: number;
  errorCount: number;
  receiptAttached: boolean;
  receiptError: string | null;
  updatedLines: AiInvoiceDraftLine[];
}

export class AiInvoiceError extends Error {
  status: number;
  isOffline: boolean;
  isNotConfigured: boolean;

  constructor(
    message: string,
    opts?: { status?: number; isOffline?: boolean; isNotConfigured?: boolean }
  ) {
    super(message);
    this.name = 'AiInvoiceError';
    this.status = opts?.status ?? 500;
    this.isOffline = Boolean(opts?.isOffline);
    this.isNotConfigured = Boolean(opts?.isNotConfigured);
  }
}

const STOP_WORDS = new Set([
  'FOR',
  'THE',
  'AND',
  'WITH',
  'DAN',
  'UNTUK',
  'DENGAN',
  'YANG',
  'DARI',
  'PCS',
  'SET',
  'UNIT',
  'BOX',
  'KG',
  'LITER',
  'LTR',
  'MTR',
  'ROLL',
  'PACK',
  'TYPE',
  'SIZE',
  'MODEL',
]);

function normalizeCodeKey(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function normalizeNameText(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenizeName(raw: string): string[] {
  const normalized = normalizeNameText(raw);
  if (!normalized) return [];
  const seen = new Set<string>();
  const tokens: string[] = [];
  for (const part of normalized.split(' ')) {
    if (part.length < 2) continue;
    if (STOP_WORDS.has(part)) continue;
    if (!seen.has(part)) {
      seen.add(part);
      tokens.push(part);
    }
  }
  return tokens;
}

function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).toUpperCase().padStart(8, '0');
}

export function buildAiDraftIdempotencyKey(params: {
  referenceDoc: string;
  documentDate: string;
  rowIndex: number;
  sku: string;
  qty: number;
  lotNumber: string;
  locationCode: string;
}): string {
  const canonical = [
    params.referenceDoc.trim().toUpperCase(),
    params.documentDate.trim(),
    String(params.rowIndex),
    params.sku.trim().toUpperCase(),
    String(roundQty(params.qty)),
    params.lotNumber.trim().toUpperCase(),
    params.locationCode.trim().toUpperCase(),
  ].join('|');
  return `AIIN-${fnv1aHex(canonical)}-${String(params.rowIndex + 1).padStart(2, '0')}`;
}

export async function compressInvoiceImage(file: File): Promise<CompressedImage> {
  return compressImageFile(file, 'receipt');
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? '');
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Gagal membaca data gambar terkompresi.'));
    reader.readAsDataURL(blob);
  });
}

async function parseInvokeError(error: unknown, fallback: string): Promise<AiInvoiceError> {
  const errObj = (error ?? {}) as {
    message?: string;
    context?: Response;
  };
  const ctx = errObj.context;
  if (ctx && typeof ctx.json === 'function') {
    const status = ctx.status || 500;
    try {
      const payload = (await ctx.clone().json()) as { error?: string };
      if (payload?.error) {
        return new AiInvoiceError(payload.error, {
          status,
          isNotConfigured: status === 503 || status === 404,
        });
      }
    } catch {
      // Fallback below
    }
    if (status === 404) {
      return new AiInvoiceError(
        'Fungsi server ai-parse-invoice belum di-deploy ke Supabase.',
        { status: 404, isNotConfigured: true }
      );
    }
    if (status === 401 || status === 403) {
      return new AiInvoiceError(
        'Akses ditolak. Fitur scan AI hanya tersedia untuk Admin dan Editor aktif.',
        { status }
      );
    }
  }

  const rawMsg = typeof errObj.message === 'string' ? errObj.message : fallback;
  const lower = rawMsg.toLowerCase();
  if (
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('failed to send a request to the edge function')
  ) {
    return new AiInvoiceError(
      'Tidak dapat terhubung ke layanan scan AI. Pastikan koneksi internet aktif dan Edge Function ai-parse-invoice sudah di-deploy.',
      { status: 0, isOffline: true }
    );
  }
  return new AiInvoiceError(rawMsg || fallback, { status: 500 });
}

export async function parseInvoiceImageWithAI(
  compressed: CompressedImage
): Promise<AiInvoiceExtraction> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new AiInvoiceError(
      'Perangkat sedang offline. Sambungkan ke internet untuk membaca foto surat jalan dengan AI.',
      { status: 0, isOffline: true }
    );
  }

  const imageBase64 = await blobToBase64(compressed.blob);
  const supabase = getSupabaseClient();

  const { data, error } = await supabase.functions.invoke<{
    data?: {
      supplierName?: string;
      referenceDoc?: string;
      documentDate?: string;
      items?: AiInvoiceRawLine[];
      warnings?: string[];
    };
    model?: string;
  }>('ai-parse-invoice', {
    body: {
      mimeType: compressed.mimeType,
      imageBase64,
    },
  });

  if (error) {
    throw await parseInvokeError(error, 'Gagal membaca foto dokumen.');
  }

  const payload = data?.data;
  if (!payload || !Array.isArray(payload.items)) {
    throw new AiInvoiceError('Respons layanan AI tidak lengkap. Silakan coba lagi.', {
      status: 502,
    });
  }

  return {
    header: {
      supplierName: String(payload.supplierName ?? '').trim(),
      referenceDoc: String(payload.referenceDoc ?? '').trim(),
      documentDate: String(payload.documentDate ?? '').trim(),
    },
    items: payload.items,
    warnings: Array.isArray(payload.warnings) ? payload.warnings : [],
    model: data?.model || 'gemini-helium',
  };
}

export function matchInvoiceLinesToCatalog(
  rawLines: AiInvoiceRawLine[],
  items: InventoryItem[],
  locations: WarehouseLocation[]
): AiInvoiceDraftLine[] {
  const activeItems = items.filter((it) => it.isActive);
  const activeLocSet = new Set(
    locations.filter((l) => l.isActive).map((l) => l.code.trim().toUpperCase())
  );
  const fallbackLoc =
    locations.find((l) => l.isActive)?.code ?? locations[0]?.code ?? '';

  const indexed = activeItems.map((item) => ({
    item,
    skuKey: normalizeCodeKey(item.sku),
    nameNorm: normalizeNameText(item.name),
    specNorm: normalizeNameText(item.specification ?? ''),
    tokens: new Set([
      ...tokenizeName(item.name),
      ...tokenizeName(item.specification ?? ''),
      ...tokenizeName(item.sku),
    ]),
  }));

  return rawLines.map((raw, index) => {
    const rawCodeKey = normalizeCodeKey(raw.rawCode);
    const rawNameNorm = normalizeNameText(raw.rawName);
    const rawTokens = tokenizeName(`${raw.rawCode} ${raw.rawName}`);

    let bestItem: InventoryItem | null = null;
    let bestScore = 0;
    let runnerUpScore = 0;
    let bestReason = 'Belum ditemukan kecocokan di katalog aktif';

    for (const candidate of indexed) {
      let score = 0;
      let reason = '';

      if (rawCodeKey && rawCodeKey === candidate.skuKey) {
        score = 1;
        reason = 'Kode SKU cocok persis';
      } else if (
        candidate.skuKey.length >= 4 &&
        ((rawCodeKey && (rawCodeKey.includes(candidate.skuKey) || candidate.skuKey.includes(rawCodeKey))) ||
          normalizeCodeKey(raw.rawName).includes(candidate.skuKey))
      ) {
        score = 0.9;
        reason = 'Kode barang cocok sebagian dengan SKU';
      } else if (rawNameNorm && rawNameNorm === candidate.nameNorm) {
        score = 0.95;
        reason = 'Nama barang cocok persis';
      } else if (rawNameNorm.length >= 6 && candidate.nameNorm.length >= 6) {
        if (
          rawNameNorm.includes(candidate.nameNorm) ||
          candidate.nameNorm.includes(rawNameNorm)
        ) {
          score = 0.72;
          reason = 'Nama barang mirip langsung';
        }
      }

      if (score < 0.7 && rawTokens.length > 0 && candidate.tokens.size > 0) {
        let overlap = 0;
        for (const tok of rawTokens) {
          if (candidate.tokens.has(tok)) overlap += 1;
        }
        if (overlap > 0) {
          const recall = overlap / rawTokens.length;
          const jaccard = overlap / (rawTokens.length + candidate.tokens.size - overlap);
          const tokenScore = Math.round((recall * 0.65 + jaccard * 0.35) * 100) / 100;
          if (tokenScore > score) {
            score = tokenScore;
            reason = `Kemiripan kata (${overlap}/${rawTokens.length} kata cocok)`;
          }
        }
      }

      if (score > bestScore) {
        runnerUpScore = bestScore;
        bestScore = score;
        bestItem = candidate.item;
        bestReason = reason;
      } else if (score > runnerUpScore) {
        runnerUpScore = score;
      }
    }

    let matchStatus: AiMatchStatus = 'unmatched';
    let matchedItemId = '';
    if (bestItem && (bestScore >= 0.9 || (bestScore >= 0.65 && bestScore - runnerUpScore >= 0.12))) {
      matchStatus = 'matched';
      matchedItemId = bestItem.id;
    } else if (bestItem && bestScore >= 0.35) {
      matchStatus = 'needs_review';
      matchedItemId = bestItem.id;
      bestReason = `${bestReason} — mohon cek ulang`;
    } else {
      bestReason = 'Belum ada kecocokan jelas di katalog';
    }

    const defaultLoc =
      bestItem && activeLocSet.has(bestItem.defaultLocationCode.trim().toUpperCase())
        ? bestItem.defaultLocationCode
        : fallbackLoc;

    const validQty = Number.isFinite(raw.qty) && raw.qty > 0 ? roundQty(raw.qty) : 0;

    return {
      id: `ai-line-${index}-${fnv1aHex(`${raw.rawCode}|${raw.rawName}|${index}`)}`,
      index,
      rawCode: raw.rawCode,
      rawName: raw.rawName,
      rawUnit: raw.rawUnit,
      rawNote: raw.note,
      matchedItemId,
      matchStatus,
      matchScore: bestScore,
      matchReason: bestReason,
      qtyInput: validQty > 0 ? String(validQty) : '',
      locationCode: defaultLoc,
      lotNumber: raw.lotNumber,
      manufactureDate: '',
      expiryDate: raw.expiryDate,
      include: matchStatus === 'matched' && validQty > 0,
      postStatus: 'idle',
      postMessage: '',
    };
  });
}

export function validateDraftLine(
  line: AiInvoiceDraftLine,
  itemMap: Map<string, InventoryItem>,
  activeLocationCodes: Set<string>
): string | null {
  const item = itemMap.get(line.matchedItemId);
  if (!item) return 'Pilih barang di katalog terlebih dahulu.';
  if (!item.isActive) return 'Barang sedang nonaktif.';
  const qty = Number(line.qtyInput.replace(',', '.'));
  const qtyErr = validateQty(qty, item.allowDecimal);
  if (qtyErr) return qtyErr;
  const loc = line.locationCode.trim().toUpperCase();
  if (!loc || !activeLocationCodes.has(loc)) {
    return 'Pilih lokasi rak aktif yang valid.';
  }
  if (item.trackBatch && !line.lotNumber.trim()) {
    return 'Nomor Lot/Batch wajib diisi untuk barang ini.';
  }
  if (line.expiryDate && !/^\d{4}-\d{2}-\d{2}$/.test(line.expiryDate)) {
    return 'Format Exp. Date harus YYYY-MM-DD.';
  }
  return null;
}

export async function postAiInvoiceDraft(params: {
  header: AiInvoiceHeader;
  lines: AiInvoiceDraftLine[];
  items: InventoryItem[];
  locations: WarehouseLocation[];
  receiptImage?: CompressedImage | null;
  attachReceipt?: boolean;
  onProgress?: (p: AiDraftPostProgress) => void;
}): Promise<AiDraftPostResult> {
  const itemMap = new Map(params.items.map((it) => [it.id, it]));
  const activeLocSet = new Set(
    params.locations.filter((l) => l.isActive).map((l) => l.code.trim().toUpperCase())
  );

  const selectedIndices: number[] = [];
  params.lines.forEach((line, idx) => {
    if (line.include && line.postStatus !== 'saved' && line.postStatus !== 'duplicate') {
      selectedIndices.push(idx);
    }
  });

  const updated = params.lines.map((l) => ({ ...l }));
  let savedCount = 0;
  let duplicateCount = 0;
  let errorCount = 0;
  let firstSavedTxId: string | null = null;

  const docDateNote = params.header.documentDate
    ? `Tgl dokumen: ${params.header.documentDate}`
    : `Tgl input AI: ${getTodayWIB()}`;

  for (let step = 0; step < selectedIndices.length; step += 1) {
    const idx = selectedIndices[step];
    const line = updated[idx];
    const item = itemMap.get(line.matchedItemId);

    params.onProgress?.({
      done: step,
      total: selectedIndices.length,
      currentLabel: item ? `${item.sku} — ${item.name}` : line.rawName,
    });

    const validationErr = validateDraftLine(line, itemMap, activeLocSet);
    if (validationErr || !item) {
      updated[idx] = {
        ...line,
        postStatus: 'error',
        postMessage: validationErr || 'Data baris tidak valid.',
      };
      errorCount += 1;
      continue;
    }

    const qty = roundQty(Number(line.qtyInput.replace(',', '.')));
    const loc = line.locationCode.trim().toUpperCase();
    const lot = item.trackBatch ? line.lotNumber.trim().toUpperCase() : 'STD';
    const idempotencyKey = buildAiDraftIdempotencyKey({
      referenceDoc: params.header.referenceDoc,
      documentDate: params.header.documentDate,
      rowIndex: line.index,
      sku: item.sku,
      qty,
      lotNumber: lot,
      locationCode: loc,
    });

    const notesParts = ['[Scan AI Surat Jalan]', docDateNote];
    if (line.rawNote) notesParts.push(line.rawNote);
    if (line.rawName && line.rawName.toUpperCase() !== item.name.toUpperCase()) {
      notesParts.push(`Teks nota: ${line.rawName}`);
    }

    try {
      const res = await writeService.receiveStock({
        idempotencyKey,
        itemId: item.id,
        qty,
        locationCode: loc,
        lotNumber: lot,
        manufactureDate: item.trackBatch && line.manufactureDate ? line.manufactureDate : null,
        expiryDate: item.trackBatch && line.expiryDate ? line.expiryDate : null,
        supplierRef: params.header.referenceDoc.trim(),
        counterparty: params.header.supplierName.trim() || item.supplierName || '',
        notes: notesParts.join(' | '),
      });

      if (res.duplicate) {
        duplicateCount += 1;
        updated[idx] = {
          ...line,
          postStatus: 'duplicate',
          postMessage: 'Sudah pernah tercatat sebelumnya (dilewati).',
          savedTxId: res.txId,
        };
      } else {
        savedCount += 1;
        if (!firstSavedTxId) firstSavedTxId = res.txId;
        updated[idx] = {
          ...line,
          postStatus: 'saved',
          postMessage: `Tercatat (${res.txId})`,
          savedTxId: res.txId,
        };
      }
    } catch (err) {
      errorCount += 1;
      updated[idx] = {
        ...line,
        postStatus: 'error',
        postMessage: err instanceof Error ? err.message : 'Gagal menyimpan transaksi IN.',
      };
    }
  }

  let receiptAttached = false;
  let receiptError: string | null = null;
  if (params.attachReceipt && params.receiptImage && firstSavedTxId) {
    try {
      await mediaService.uploadReceiptPhoto(
        firstSavedTxId,
        params.receiptImage.blob,
        params.receiptImage.mimeType
      );
      receiptAttached = true;
    } catch (err) {
      receiptError =
        err instanceof Error
          ? err.message
          : 'Foto surat jalan gagal dilampirkan, namun stok masuk tetap tersimpan.';
    }
  }

  params.onProgress?.({
    done: selectedIndices.length,
    total: selectedIndices.length,
    currentLabel: 'Selesai',
  });

  return {
    savedCount,
    duplicateCount,
    errorCount,
    receiptAttached,
    receiptError,
    updatedLines: updated,
  };
}
