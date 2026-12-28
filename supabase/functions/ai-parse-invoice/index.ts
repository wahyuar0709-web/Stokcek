import { createClient } from 'npm:@supabase/supabase-js@2';
import { GoogleGenAI } from 'npm:@google/genai@^2.4.0';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const GEMINI_API_KEY = (Deno.env.get('GEMINI_API_KEY') ?? '').trim();

const ALLOWED_ORIGINS = (Deno.env.get('ALLOWED_ORIGINS') ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_BASE64_LENGTH = 2_800_000; // ~2 MB decoded binary max (client compresses to <=420 KB)
const MAX_ITEMS = 80;
const MAX_CATALOG_ITEMS = 1500;
const MAX_FIND_MATCHES = 8;
const MAX_QUERY_TEXT_LEN = 500;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const INVOICE_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    supplierName: {
      type: 'string',
      description: 'Nama perusahaan supplier/pengirim pada surat jalan atau invoice. Kosong jika tidak terbaca.',
    },
    referenceDoc: {
      type: 'string',
      description: 'Nomor invoice, surat jalan, DO, atau PO utama pada dokumen. Kosong jika tidak terbaca.',
    },
    documentDate: {
      type: 'string',
      description: 'Tanggal dokumen dalam format YYYY-MM-DD (konversi dari format tanggal Indonesia/Inggris). Kosong jika tidak terbaca.',
    },
    items: {
      type: 'array',
      description: 'Daftar seluruh baris barang fisik yang diterima/tertulis pada dokumen.',
      items: {
        type: 'object',
        properties: {
          rawCode: {
            type: 'string',
            description: 'Kode barang / part number / SKU jika tercetak di dokumen. Kosong jika tidak ada.',
          },
          rawName: {
            type: 'string',
            description: 'Nama dan spesifikasi singkat barang sesuai teks pada dokumen.',
          },
          qty: {
            type: 'number',
            description: 'Jumlah/kuantitas barang yang dikirim/diterima (angka positif). Gunakan 0 jika benar-benar tidak terbaca.',
          },
          rawUnit: {
            type: 'string',
            description: 'Satuan barang (PCS, SET, UNIT, BOX, KG, LITER, MTR, ROLL, dll).',
          },
          lotNumber: {
            type: 'string',
            description: 'Nomor lot/batch jika tertera. Kosong jika tidak ada.',
          },
          expiryDate: {
            type: 'string',
            description: 'Tanggal kedaluwarsa format YYYY-MM-DD jika tertera. Kosong jika tidak ada.',
          },
          note: {
            type: 'string',
            description: 'Catatan singkat baris bila tulisan kurang jelas atau ada keterangan khusus.',
          },
        },
        required: ['rawCode', 'rawName', 'qty', 'rawUnit', 'lotNumber', 'expiryDate', 'note'],
      },
    },
    warnings: {
      type: 'array',
      items: { type: 'string' },
      description: 'Daftar peringatan dalam Bahasa Indonesia bila foto buram, terpotong, atau ada angka/teks yang perlu dicek ulang.',
    },
  },
  required: ['supplierName', 'referenceDoc', 'documentDate', 'items', 'warnings'],
};

const INVOICE_SYSTEM_INSTRUCTION = [
  'Anda adalah asisten ekstraksi dokumen gudang industri (Bahasa Indonesia & Inggris).',
  'Tugas Anda: baca foto surat jalan (delivery note), DO, atau invoice supplier dan ekstrak informasi secara akurat ke JSON sesuai skema.',
  'Aturan ketat:',
  '1. Jangan mengarang data atau menebak kode barang/angka yang tidak tertulis. Jika tidak terbaca, isi string kosong "" atau qty 0 lalu tulis peringatan di array warnings.',
  '2. Abaikan baris subtotal, PPN, diskon, ongkos kirim, materai, atau total pembayaran — hanya ekstrak baris barang fisik.',
  '3. Jangan ekstrak harga satuan atau nominal uang.',
  '4. Konversi tanggal dokumen dan expiry date ke format YYYY-MM-DD bila jelas; jika ragu tahun/bulan/harinya, kosongkan dan tambahkan peringatan.',
  '5. Gunakan Bahasa Indonesia singkat dan jelas pada warnings dan note.',
].join('\n');

const FIND_ITEM_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    understoodQuery: {
      type: 'string',
      description:
        'Ringkasan singkat Bahasa Indonesia mengenai tulisan, kode, atau ciri fisik barang yang terbaca dari foto/input pengguna.',
    },
    extractedKeywords: {
      type: 'array',
      items: { type: 'string' },
      description: 'Maksimal 8 kata kunci penting (nama, ukuran, material, tipe, kode part) untuk pencarian.',
    },
    matches: {
      type: 'array',
      description:
        'Daftar maksimal 8 kandidat barang paling mungkin dari KATALOG GUDANG, diurutkan dari paling cocok. Wajib kosong jika tidak ada yang relevan.',
      items: {
        type: 'object',
        properties: {
          sku: {
            type: 'string',
            description: 'Kode SKU persis seperti yang tertulis pada KATALOG GUDANG.',
          },
          score: {
            type: 'integer',
            description: 'Tingkat kemiripan 0 sampai 100.',
          },
          confidence: {
            type: 'string',
            enum: ['high', 'medium', 'low'],
            description: 'high jika sangat yakin (>=75), medium jika cukup mirip (45-74), low jika kemungkinan (<45).',
          },
          reason: {
            type: 'string',
            description: 'Alasan singkat Bahasa Indonesia (maks 1 kalimat) mengapa barang ini cocok atau mirip.',
          },
        },
        required: ['sku', 'score', 'confidence', 'reason'],
      },
    },
    warnings: {
      type: 'array',
      items: { type: 'string' },
      description: 'Peringatan singkat Bahasa Indonesia bila foto buram, sudut kurang jelas, atau tidak ada kecocokan kuat.',
    },
  },
  required: ['understoodQuery', 'extractedKeywords', 'matches', 'warnings'],
};

const FIND_ITEM_SYSTEM_INSTRUCTION = [
  'Anda adalah asisten pencari barang gudang industri (Bahasa Indonesia & Inggris).',
  'Pengguna memberikan tulisan non-barcode, deskripsi bebas, foto barang fisik, dan/atau foto label/kemasan.',
  'Tugas Anda: kenali barang atau teks tersebut, lalu cocokkan dengan daftar KATALOG GUDANG yang diberikan.',
  'Aturan ketat:',
  '1. Hanya pilih nilai `sku` yang BENAR-BENAR ADA secara persis di daftar KATALOG GUDANG. Jangan mengarang SKU.',
  '2. Pahami sinonim Indonesia-Inggris dan singkatan industri (contoh: bearing/laher, seal/sil, belt/vanbelt/sabuk, pelat/plate, tbk/thk/tebal, glue pot/wadah lem, nozzle/nosel, screw/baut/sekrup, blade/pisau).',
  '3. Berikan maksimal 8 opsi terbaik diurutkan dari skor tertinggi ke terendah.',
  '4. Jika hanya ada kemiripan parsial (fungsi/jenis/ukuran mendekati), tetap tampilkan sebagai opsi dengan confidence `medium` atau `low` dan jelaskan perbedaannya singkat.',
  '5. Jika benar-benar tidak ada barang yang relevan di katalog, kembalikan `matches: []` dan jelaskan di `warnings`.',
  '6. Semua penjelasan `understoodQuery`, `reason`, dan `warnings` harus ringkas dalam Bahasa Indonesia.',
].join('\n');

interface CatalogRow {
  sku: string;
  name: string;
  specification: string | null;
  category: string;
  sub_category: string | null;
  unit: string;
  default_location_code: string | null;
  machine_ref: string | null;
}

function resolveCorsOrigin(origin: string | null): string | null {
  if (!origin) return null;
  if (ALLOWED_ORIGINS.length > 0) {
    return ALLOWED_ORIGINS.includes(origin) ? origin : null;
  }
  try {
    const parsed = new URL(origin);
    if (
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname.endsWith('.pages.dev') ||
      parsed.hostname.endsWith('.run.app')
    ) {
      return origin;
    }
  } catch {
    return null;
  }
  return null;
}

function corsHeaders(origin: string | null): Record<string, string> {
  const allowed = resolveCorsOrigin(origin);
  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
  if (allowed) {
    headers['Access-Control-Allow-Origin'] = allowed;
  }
  return headers;
}

function jsonResponse(
  body: Record<string, unknown>,
  status: number,
  origin: string | null
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...corsHeaders(origin),
    },
  });
}

function cleanText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function cleanDate(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const val = raw.trim().slice(0, 10);
  if (!ISO_DATE_RE.test(val)) return '';
  const [y, m, d] = val.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    return '';
  }
  return val;
}

function cleanQty(raw: unknown): number {
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.round(num * 1000) / 1000;
}

function sanitizeExtracted(raw: Record<string, unknown>) {
  const rawItems = Array.isArray(raw.items) ? raw.items.slice(0, MAX_ITEMS) : [];
  const items = rawItems
    .map((entry) => {
      const row = (entry ?? {}) as Record<string, unknown>;
      const rawName = cleanText(row.rawName, 180);
      const rawCode = cleanText(row.rawCode, 40).toUpperCase();
      if (!rawName && !rawCode) return null;
      return {
        rawCode,
        rawName: rawName || rawCode,
        qty: cleanQty(row.qty),
        rawUnit: cleanText(row.rawUnit, 20).toUpperCase(),
        lotNumber: cleanText(row.lotNumber, 48).toUpperCase(),
        expiryDate: cleanDate(row.expiryDate),
        note: cleanText(row.note, 200),
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  const rawWarnings = Array.isArray(raw.warnings) ? raw.warnings.slice(0, 10) : [];
  const warnings = rawWarnings
    .map((w) => cleanText(w, 240))
    .filter(Boolean);

  if (Array.isArray(raw.items) && raw.items.length > MAX_ITEMS) {
    warnings.push(`Dokumen memiliki lebih dari ${MAX_ITEMS} baris; hanya ${MAX_ITEMS} baris pertama yang ditampilkan.`);
  }

  return {
    supplierName: cleanText(raw.supplierName, 140),
    referenceDoc: cleanText(raw.referenceDoc, 80),
    documentDate: cleanDate(raw.documentDate),
    items,
    warnings,
  };
}

function formatCatalogLine(row: CatalogRow): string {
  const parts = [row.sku, row.name];
  const spec = cleanText(row.specification, 90);
  if (spec) parts.push(spec);
  const sub = cleanText(row.sub_category, 40);
  parts.push(sub ? `${row.category}/${sub}` : row.category);
  const machine = cleanText(row.machine_ref, 40);
  if (machine) parts.push(`mesin:${machine}`);
  if (row.unit) parts.push(row.unit);
  return parts.join(' | ');
}

function sanitizeFindResult(raw: Record<string, unknown>, validSkus: Set<string>) {
  const understoodQuery = cleanText(raw.understoodQuery, 260);
  const rawKeywords = Array.isArray(raw.extractedKeywords) ? raw.extractedKeywords.slice(0, 8) : [];
  const extractedKeywords = rawKeywords
    .map((k) => cleanText(k, 40))
    .filter(Boolean);

  const seenSku = new Set<string>();
  const rawMatches = Array.isArray(raw.matches) ? raw.matches : [];
  const matches = rawMatches
    .map((entry) => {
      const row = (entry ?? {}) as Record<string, unknown>;
      const sku = cleanText(row.sku, 40).toUpperCase();
      if (!sku || !validSkus.has(sku) || seenSku.has(sku)) return null;
      seenSku.add(sku);
      const numScore = Number(row.score);
      const score = Number.isFinite(numScore)
        ? Math.max(0, Math.min(100, Math.round(numScore)))
        : 50;
      const confRaw = cleanText(row.confidence, 12).toLowerCase();
      const confidence: 'high' | 'medium' | 'low' =
        confRaw === 'high' || confRaw === 'medium' || confRaw === 'low'
          ? confRaw
          : score >= 75
          ? 'high'
          : score >= 45
          ? 'medium'
          : 'low';
      return {
        sku,
        score,
        confidence,
        reason: cleanText(row.reason, 220) || 'Memiliki kemiripan dengan input pencarian.',
      };
    })
    .filter((m): m is NonNullable<typeof m> => m !== null)
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_FIND_MATCHES);

  const rawWarnings = Array.isArray(raw.warnings) ? raw.warnings.slice(0, 6) : [];
  const warnings = rawWarnings
    .map((w) => cleanText(w, 240))
    .filter(Boolean);

  return {
    understoodQuery,
    extractedKeywords,
    matches,
    warnings,
  };
}

function handleGeminiError(err: unknown, origin: string | null, fallbackMsg: string): Response {
  const obj = (err ?? {}) as { status?: number; message?: string };
  const status = Number(obj.status ?? 0);
  const msg = String(obj.message ?? '').toLowerCase();

  if (status === 429 || msg.includes('resource_exhausted') || msg.includes('quota')) {
    return jsonResponse(
      { error: 'Kuota layanan AI sedang penuh atau habis. Silakan coba beberapa saat lagi.' },
      429,
      origin
    );
  }
  if (
    status === 401 ||
    status === 403 ||
    msg.includes('api_key_invalid') ||
    msg.includes('permission_denied')
  ) {
    return jsonResponse(
      { error: 'Konfigurasi kunci layanan AI ditolak. Periksa secret GEMINI_API_KEY di Supabase.' },
      502,
      origin
    );
  }
  return jsonResponse({ error: fallbackMsg }, 502, origin);
}

function validateImageInput(
  rawMime: unknown,
  rawBase64Input: unknown,
  origin: string | null
): { mimeType: string; imageBase64: string } | { errorResponse: Response } {
  const mimeType = String(rawMime ?? '').trim().toLowerCase();
  if (!ALLOWED_MIME_TYPES.has(mimeType)) {
    return {
      errorResponse: jsonResponse(
        { error: 'Format gambar harus JPG, PNG, atau WebP.' },
        400,
        origin
      ),
    };
  }

  const rawBase64 = typeof rawBase64Input === 'string' ? rawBase64Input.trim() : '';
  const imageBase64 = rawBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
  if (!imageBase64) {
    return {
      errorResponse: jsonResponse({ error: 'Data gambar tidak ditemukan.' }, 400, origin),
    };
  }
  if (imageBase64.length > MAX_BASE64_LENGTH) {
    return {
      errorResponse: jsonResponse(
        { error: 'Ukuran gambar terlalu besar. Gunakan foto yang lebih kecil (maksimal 2 MB).' },
        413,
        origin
      ),
    };
  }
  if (!/^[A-Za-z0-9+/=]+$/.test(imageBase64)) {
    return {
      errorResponse: jsonResponse({ error: 'Encoding gambar base64 tidak valid.' }, 400, origin),
    };
  }
  return { mimeType, imageBase64 };
}

async function fetchActiveCatalog(
  adminClient: ReturnType<typeof createClient>
): Promise<{ rows: CatalogRow[]; truncated: boolean }> {
  const pageSize = 500;
  const rows: CatalogRow[] = [];
  for (let from = 0; from < MAX_CATALOG_ITEMS; from += pageSize) {
    const to = Math.min(from + pageSize - 1, MAX_CATALOG_ITEMS - 1);
    const { data, error } = await adminClient
      .from('items')
      .select('sku, name, specification, category, sub_category, unit, default_location_code, machine_ref')
      .eq('is_active', true)
      .order('sku', { ascending: true })
      .range(from, to);

    if (error) {
      throw new Error('Gagal membaca katalog inventaris.');
    }
    const batch = (data ?? []) as CatalogRow[];
    rows.push(...batch);
    if (batch.length < pageSize) {
      return { rows, truncated: false };
    }
  }
  return { rows, truncated: true };
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get('Origin');

  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders(origin) });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Metode tidak diizinkan.' }, 405, origin);
  }

  if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !SUPABASE_SERVICE_ROLE_KEY) {
    return jsonResponse(
      { error: 'Konfigurasi server Edge Function belum lengkap.' },
      500,
      origin
    );
  }

  if (!GEMINI_API_KEY) {
    return jsonResponse(
      {
        error:
          'Layanan AI belum aktif. Tambahkan secret GEMINI_API_KEY pada pengaturan Edge Function Supabase terlebih dahulu.',
      },
      503,
      origin
    );
  }

  const authHeader = req.headers.get('Authorization') ?? '';
  if (!authHeader.startsWith('Bearer ')) {
    return jsonResponse({ error: 'Token sesi tidak ditemukan.' }, 401, origin);
  }
  const jwt = authHeader.slice('Bearer '.length).trim();
  if (!jwt) {
    return jsonResponse({ error: 'Token sesi tidak valid.' }, 401, origin);
  }

  // 1. Verify caller JWT via anon client
  const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: callerAuth, error: callerErr } = await userClient.auth.getUser(jwt);
  if (callerErr || !callerAuth.user) {
    return jsonResponse(
      { error: 'Sesi tidak valid atau telah berakhir. Silakan masuk kembali.' },
      401,
      origin
    );
  }

  // 2. Verify caller profile is active
  const adminClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: callerProfile, error: profileErr } = await adminClient
    .from('profiles')
    .select('id, role, is_active')
    .eq('id', callerAuth.user.id)
    .single();

  if (profileErr || !callerProfile || !callerProfile.is_active) {
    return jsonResponse(
      { error: 'Akses ditolak. Akun Anda tidak aktif.' },
      403,
      origin
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return jsonResponse({ error: 'Payload JSON tidak valid.' }, 400, origin);
  }

  const mode = String(body.mode ?? 'parse_invoice').trim().toLowerCase();

  // Mode: Find Item (read-only search — available to admin, editor, AND viewer)
  if (mode === 'find_item') {
    const queryText = cleanText(body.queryText, MAX_QUERY_TEXT_LEN);
    const hasImage = typeof body.imageBase64 === 'string' && body.imageBase64.trim().length > 0;

    if (!queryText && !hasImage) {
      return jsonResponse(
        { error: 'Masukkan tulisan atau unggah foto barang/label yang ingin dicari.' },
        400,
        origin
      );
    }

    let imgPayload: { mimeType: string; imageBase64: string } | null = null;
    if (hasImage) {
      const validated = validateImageInput(body.mimeType, body.imageBase64, origin);
      if ('errorResponse' in validated) return validated.errorResponse;
      imgPayload = validated;
    }

    let catalogRows: CatalogRow[] = [];
    let catalogTruncated = false;
    try {
      const fetched = await fetchActiveCatalog(adminClient);
      catalogRows = fetched.rows;
      catalogTruncated = fetched.truncated;
    } catch {
      return jsonResponse(
        { error: 'Gagal memuat daftar katalog inventaris untuk pencocokan.' },
        500,
        origin
      );
    }

    if (catalogRows.length === 0) {
      return jsonResponse(
        {
          mode: 'find_item',
          data: {
            understoodQuery: queryText || 'Foto barang',
            extractedKeywords: [],
            matches: [],
            warnings: ['Katalog inventaris aktif masih kosong.'],
          },
          model: 'gemini-helium',
        },
        200,
        origin
      );
    }

    const validSkus = new Set(catalogRows.map((r) => r.sku.toUpperCase()));
    const catalogText = catalogRows.map(formatCatalogLine).join('\n');

    const promptParts: string[] = [];
    if (queryText) {
      promptParts.push(`TULISAN / DESKRIPSI DARI PENGGUNA:\n${queryText}`);
    } else {
      promptParts.push('Pengguna hanya mengirim foto tanpa teks tambahan. Kenali isi foto (tulisan label, kode part, atau benda fisik).');
    }
    promptParts.push(`\nKATALOG GUDANG (${catalogRows.length} barang aktif, format: SKU | Nama | Spesifikasi | Kategori | Mesin | Satuan):\n${catalogText}`);
    promptParts.push('\nCari maksimal 8 barang yang paling cocok/mirip dari KATALOG GUDANG di atas dan kembalikan JSON sesuai skema.');

    const inputBlocks: Array<Record<string, unknown>> = [];
    if (imgPayload) {
      inputBlocks.push({
        type: 'image',
        mime_type: imgPayload.mimeType,
        data: imgPayload.imageBase64,
      });
    }
    inputBlocks.push({
      type: 'text',
      text: promptParts.join('\n'),
    });

    try {
      const ai = new GoogleGenAI({
        apiKey: GEMINI_API_KEY,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        system_instruction: FIND_ITEM_SYSTEM_INSTRUCTION,
        input: inputBlocks,
        generation_config: {
          thinking_level: 'low',
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: FIND_ITEM_RESPONSE_SCHEMA,
        },
        store: false,
      });

      const text = interaction.output_text?.trim();
      if (!text) {
        return jsonResponse(
          { error: 'AI tidak dapat mengenali input tersebut. Coba foto yang lebih jelas atau tambahkan keterangan.' },
          422,
          origin
        );
      }

      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(text) as Record<string, unknown>;
      } catch {
        return jsonResponse(
          { error: 'Format respons pencarian AI belum sesuai. Silakan coba lagi.' },
          502,
          origin
        );
      }

      const sanitized = sanitizeFindResult(parsed, validSkus);
      if (catalogTruncated) {
        sanitized.warnings.push(
          `Pencarian AI memindai ${MAX_CATALOG_ITEMS} barang aktif pertama berdasarkan urutan SKU.`
        );
      }

      return jsonResponse(
        {
          mode: 'find_item',
          data: sanitized,
          model: 'gemini-helium',
        },
        200,
        origin
      );
    } catch (err) {
      return handleGeminiError(
        err,
        origin,
        'Gagal mencari barang menggunakan layanan AI. Silakan coba lagi.'
      );
    }
  }

  // Default Mode: Parse Invoice / Surat Jalan (admin & editor only)
  if (callerProfile.role !== 'admin' && callerProfile.role !== 'editor') {
    return jsonResponse(
      { error: 'Akses ditolak. Fitur scan dokumen AI hanya untuk Admin dan Editor aktif.' },
      403,
      origin
    );
  }

  const validatedImg = validateImageInput(body.mimeType, body.imageBase64, origin);
  if ('errorResponse' in validatedImg) return validatedImg.errorResponse;

  try {
    const ai = new GoogleGenAI({
      apiKey: GEMINI_API_KEY,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction: INVOICE_SYSTEM_INSTRUCTION,
      input: [
        {
          type: 'image',
          mime_type: validatedImg.mimeType,
          data: validatedImg.imageBase64,
        },
        {
          type: 'text',
          text: 'Ekstrak header dokumen (supplier, nomor invoice/surat jalan, tanggal) dan seluruh baris barang fisik dari foto ini ke format JSON.',
        },
      ],
      generation_config: {
        thinking_level: 'low',
      },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: INVOICE_RESPONSE_SCHEMA,
      },
      store: false,
    });

    const text = interaction.output_text?.trim();
    if (!text) {
      return jsonResponse(
        { error: 'Dokumen tidak menghasilkan teks yang dapat dibaca. Coba unggah foto yang lebih terang dan tajam.' },
        422,
        origin
      );
    }

    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      return jsonResponse(
        { error: 'Format pembacaan dokumen belum sesuai. Silakan coba foto ulang dokumen.' },
        502,
        origin
      );
    }

    const sanitized = sanitizeExtracted(parsed);
    return jsonResponse(
      {
        mode: 'parse_invoice',
        data: sanitized,
        model: 'gemini-helium',
      },
      200,
      origin
    );
  } catch (err) {
    return handleGeminiError(
      err,
      origin,
      'Gagal membaca dokumen menggunakan layanan AI. Silakan coba lagi.'
    );
  }
});
