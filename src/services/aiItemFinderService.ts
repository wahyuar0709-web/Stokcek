import type { InventoryItem } from '../types/inventory';
import { compressImageFile, type CompressedImage } from '../utils/imageCompress';
import { getSupabaseClient } from './supabase';

export type AiItemConfidence = 'high' | 'medium' | 'low';

export interface AiItemMatch {
  item: InventoryItem;
  score: number; // 0..100
  confidence: AiItemConfidence;
  reason: string;
}

export interface AiItemFinderResult {
  source: 'ai' | 'local';
  understoodQuery: string;
  extractedKeywords: string[];
  matches: AiItemMatch[];
  warnings: string[];
  model: string;
}

export class AiItemFinderError extends Error {
  status: number;
  isOffline: boolean;
  needsRedeploy: boolean;

  constructor(
    message: string,
    opts?: { status?: number; isOffline?: boolean; needsRedeploy?: boolean }
  ) {
    super(message);
    this.name = 'AiItemFinderError';
    this.status = opts?.status ?? 500;
    this.isOffline = Boolean(opts?.isOffline);
    this.needsRedeploy = Boolean(opts?.needsRedeploy);
  }
}

export async function compressItemSearchImage(file: File): Promise<CompressedImage> {
  // Use 'receipt' preset (max 1400px, <=420KB) so small printed part labels stay sharp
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

async function parseInvokeError(error: unknown): Promise<AiItemFinderError> {
  const errObj = (error ?? {}) as {
    message?: string;
    context?: Response;
  };
  const ctx = errObj.context;
  if (ctx && typeof ctx.json === 'function') {
    const status = ctx.status || 500;
    try {
      const payload = (await ctx.clone().json()) as { error?: string };
      const msg = String(payload?.error ?? '').trim();
      if (msg) {
        const lowerMsg = msg.toLowerCase();
        // Old deployed ai-parse-invoice returns "Format gambar harus JPG, PNG, atau WebP." on text-only find_item requests
        const looksOutdated =
          status === 400 &&
          (lowerMsg.includes('format gambar harus') || lowerMsg.includes('data gambar tidak ditemukan'));
        if (looksOutdated) {
          return new AiItemFinderError(
            'Fungsi server ai-parse-invoice di Supabase masih versi lama. Deploy ulang fungsi ai-parse-invoice untuk mengaktifkan pencarian barang AI.',
            { status, needsRedeploy: true }
          );
        }
        return new AiItemFinderError(msg, {
          status,
          needsRedeploy: status === 404,
        });
      }
    } catch {
      // Fallback below
    }
    if (status === 404) {
      return new AiItemFinderError(
        'Fungsi server ai-parse-invoice belum di-deploy ke Supabase.',
        { status: 404, needsRedeploy: true }
      );
    }
    if (status === 401 || status === 403) {
      return new AiItemFinderError(
        'Sesi tidak valid atau akses ditolak. Silakan masuk kembali.',
        { status }
      );
    }
  }

  const rawMsg = typeof errObj.message === 'string' ? errObj.message : 'Gagal mencari barang dengan AI.';
  const lower = rawMsg.toLowerCase();
  if (
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('failed to send a request to the edge function')
  ) {
    return new AiItemFinderError(
      'Tidak dapat terhubung ke layanan AI. Pastikan koneksi internet aktif dan Edge Function ai-parse-invoice sudah diperbarui.',
      { status: 0, isOffline: true }
    );
  }
  return new AiItemFinderError(rawMsg, { status: 500 });
}

export async function findItemsWithAI(params: {
  queryText: string;
  image?: CompressedImage | null;
  items: InventoryItem[];
}): Promise<AiItemFinderResult> {
  const cleanedText = params.queryText.trim();
  if (!cleanedText && !params.image) {
    throw new AiItemFinderError('Masukkan tulisan atau unggah foto barang terlebih dahulu.', {
      status: 400,
    });
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new AiItemFinderError(
      'Perangkat sedang offline. Sambungkan ke internet untuk mencari dengan AI, atau gunakan tombol Cari Lokal.',
      { status: 0, isOffline: true }
    );
  }

  const body: Record<string, string> = {
    mode: 'find_item',
  };
  if (cleanedText) body.queryText = cleanedText.slice(0, 500);
  if (params.image) {
    body.mimeType = params.image.mimeType;
    body.imageBase64 = await blobToBase64(params.image.blob);
  }

  const supabase = getSupabaseClient();
  const { data, error } = await supabase.functions.invoke<{
    mode?: string;
    data?: {
      understoodQuery?: string;
      extractedKeywords?: string[];
      matches?: Array<{
        sku?: string;
        score?: number;
        confidence?: AiItemConfidence;
        reason?: string;
      }>;
      warnings?: string[];
    };
    model?: string;
  }>('ai-parse-invoice', { body });

  if (error) {
    throw await parseInvokeError(error);
  }

  // Detect old deployed ai-parse-invoice returning invoice schema instead of find_item schema
  const payload = data?.data;
  if (!payload || !Array.isArray(payload.matches) || (data?.mode && data.mode !== 'find_item')) {
    throw new AiItemFinderError(
      'Fungsi server ai-parse-invoice di Supabase masih versi lama. Deploy ulang fungsi ai-parse-invoice untuk mengaktifkan pencarian barang AI.',
      { status: 501, needsRedeploy: true }
    );
  }

  const skuMap = new Map<string, InventoryItem>();
  for (const item of params.items) {
    if (item.isActive) {
      skuMap.set(item.sku.trim().toUpperCase(), item);
    }
  }

  const seen = new Set<string>();
  const matches: AiItemMatch[] = [];
  for (const raw of payload.matches) {
    const sku = String(raw.sku ?? '').trim().toUpperCase();
    const item = skuMap.get(sku);
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    const score = Number.isFinite(Number(raw.score))
      ? Math.max(0, Math.min(100, Math.round(Number(raw.score))))
      : 50;
    const confidence: AiItemConfidence =
      raw.confidence === 'high' || raw.confidence === 'medium' || raw.confidence === 'low'
        ? raw.confidence
        : score >= 75
        ? 'high'
        : score >= 45
        ? 'medium'
        : 'low';
    matches.push({
      item,
      score,
      confidence,
      reason: String(raw.reason ?? '').trim() || 'Mirip dengan kata kunci atau foto yang dicari.',
    });
  }

  matches.sort((a, b) => b.score - a.score);

  return {
    source: 'ai',
    understoodQuery: String(payload.understoodQuery ?? '').trim() || cleanedText || 'Foto barang',
    extractedKeywords: Array.isArray(payload.extractedKeywords)
      ? payload.extractedKeywords.map((k) => String(k).trim()).filter(Boolean).slice(0, 8)
      : [],
    matches,
    warnings: Array.isArray(payload.warnings)
      ? payload.warnings.map((w) => String(w).trim()).filter(Boolean)
      : [],
    model: data?.model || 'gemini-helium',
  };
}

// Explicit offline / local multi-keyword matcher (never disguised as AI output)
const STOP_WORDS = new Set([
  'DAN',
  'YANG',
  'UNTUK',
  'DENGAN',
  'DARI',
  'FOR',
  'THE',
  'AND',
  'WITH',
  'PCS',
  'SET',
  'UNIT',
  'BOX',
  'KG',
  'LTR',
  'MTR',
  'ROLL',
  'PACK',
  'UK',
  'UKURAN',
  'TIPE',
  'TYPE',
]);

function normalizeText(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenizeQuery(raw: string): string[] {
  const norm = normalizeText(raw);
  if (!norm) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const tok of norm.split(' ')) {
    if (tok.length < 2 || STOP_WORDS.has(tok) || seen.has(tok)) continue;
    seen.add(tok);
    out.push(tok);
  }
  return out;
}

export function searchItemsLocallyFuzzy(
  queryText: string,
  items: InventoryItem[],
  limit = 8
): AiItemFinderResult {
  const cleaned = queryText.trim();
  const normQuery = normalizeText(cleaned);
  const compactQuery = normQuery.replace(/\s+/g, '');
  const tokens = tokenizeQuery(cleaned);

  if (!normQuery) {
    return {
      source: 'local',
      understoodQuery: '',
      extractedKeywords: [],
      matches: [],
      warnings: ['Ketik minimal satu kata kunci untuk pencarian lokal.'],
      model: 'local',
    };
  }

  const scored: AiItemMatch[] = [];

  for (const item of items) {
    if (!item.isActive) continue;
    const skuNorm = normalizeText(item.sku);
    const skuCompact = skuNorm.replace(/\s+/g, '');
    const haystack = normalizeText(
      [
        item.sku,
        item.name,
        item.specification ?? '',
        item.subCategory ?? '',
        item.machineRef ?? '',
        item.supplierName ?? '',
        item.defaultLocationCode ?? '',
        item.notes ?? '',
      ].join(' ')
    );

    let score = 0;
    const hitTokens: string[] = [];

    if (compactQuery && skuCompact === compactQuery) {
      score = 100;
    } else if (compactQuery.length >= 3 && skuCompact.includes(compactQuery)) {
      score = 88;
    } else if (normQuery.length >= 4 && haystack.includes(normQuery)) {
      score = 82;
    }

    if (tokens.length > 0) {
      for (const tok of tokens) {
        if (haystack.includes(tok)) hitTokens.push(tok);
      }
      if (hitTokens.length > 0) {
        const recall = hitTokens.length / tokens.length;
        const tokenScore = Math.round(28 + recall * 64);
        if (tokenScore > score) score = tokenScore;
      }
    }

    if (score >= 30) {
      const confidence: AiItemConfidence =
        score >= 75 ? 'high' : score >= 50 ? 'medium' : 'low';
      const reason =
        compactQuery && skuCompact === compactQuery
          ? 'Kode SKU cocok persis'
          : hitTokens.length > 0
          ? `Cocok ${hitTokens.length}/${tokens.length} kata: ${hitTokens.slice(0, 4).join(', ')}`
          : 'Frasa ditemukan di nama, spesifikasi, atau catatan barang';
      scored.push({
        item,
        score: Math.min(100, score),
        confidence,
        reason,
      });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name, 'id'));
  const top = scored.slice(0, limit);

  return {
    source: 'local',
    understoodQuery: cleaned,
    extractedKeywords: tokens.slice(0, 8),
    matches: top,
    warnings:
      top.length === 0
        ? ['Tidak ada kecocokan kata kunci di katalog lokal. Coba gunakan AI atau kata kunci lebih umum.']
        : [],
    model: 'local',
  };
}
