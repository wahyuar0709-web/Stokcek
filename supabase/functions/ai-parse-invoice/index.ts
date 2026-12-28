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

const SYSTEM_INSTRUCTION = [
  'Anda adalah asisten ekstraksi dokumen gudang industri (Bahasa Indonesia & Inggris).',
  'Tugas Anda: baca foto surat jalan (delivery note), DO, atau invoice supplier dan ekstrak informasi secara akurat ke JSON sesuai skema.',
  'Aturan ketat:',
  '1. Jangan mengarang data atau menebak kode barang/angka yang tidak tertulis. Jika tidak terbaca, isi string kosong "" atau qty 0 lalu tulis peringatan di array warnings.',
  '2. Abaikan baris subtotal, PPN, diskon, ongkos kirim, materai, atau total pembayaran — hanya ekstrak baris barang fisik.',
  '3. Jangan ekstrak harga satuan atau nominal uang.',
  '4. Konversi tanggal dokumen dan expiry date ke format YYYY-MM-DD bila jelas; jika ragu tahun/bulan/harinya, kosongkan dan tambahkan peringatan.',
  '5. Gunakan Bahasa Indonesia singkat dan jelas pada warnings dan note.',
].join('\n');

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
          'Layanan pembaca dokumen AI belum aktif. Tambahkan secret GEMINI_API_KEY pada pengaturan Edge Function Supabase terlebih dahulu.',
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

  // 2. Verify caller profile is active & role is admin or editor
  const adminClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: callerProfile, error: profileErr } = await adminClient
    .from('profiles')
    .select('id, role, is_active')
    .eq('id', callerAuth.user.id)
    .single();

  if (
    profileErr ||
    !callerProfile ||
    !callerProfile.is_active ||
    (callerProfile.role !== 'admin' && callerProfile.role !== 'editor')
  ) {
    return jsonResponse(
      { error: 'Akses ditolak. Fitur scan dokumen AI hanya untuk Admin dan Editor aktif.' },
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

  const mimeType = String(body.mimeType ?? '').trim().toLowerCase();
  if (!ALLOWED_MIME_TYPES.has(mimeType)) {
    return jsonResponse(
      { error: 'Format gambar harus JPG, PNG, atau WebP.' },
      400,
      origin
    );
  }

  const rawBase64 = typeof body.imageBase64 === 'string' ? body.imageBase64.trim() : '';
  const imageBase64 = rawBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
  if (!imageBase64) {
    return jsonResponse({ error: 'Data gambar tidak ditemukan.' }, 400, origin);
  }
  if (imageBase64.length > MAX_BASE64_LENGTH) {
    return jsonResponse(
      { error: 'Ukuran gambar terlalu besar. Gunakan foto yang lebih kecil (maksimal 2 MB).' },
      413,
      origin
    );
  }
  if (!/^[A-Za-z0-9+/=]+$/.test(imageBase64)) {
    return jsonResponse({ error: 'Encoding gambar base64 tidak valid.' }, 400, origin);
  }

  try {
    const ai = new GoogleGenAI({
      apiKey: GEMINI_API_KEY,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction: SYSTEM_INSTRUCTION,
      input: [
        {
          type: 'image',
          mime_type: mimeType,
          data: imageBase64,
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
        data: sanitized,
        model: 'gemini-helium',
      },
      200,
      origin
    );
  } catch (err) {
    const obj = (err ?? {}) as { status?: number; message?: string };
    const status = Number(obj.status ?? 0);
    const msg = String(obj.message ?? '').toLowerCase();

    if (status === 429 || msg.includes('resource_exhausted') || msg.includes('quota')) {
      return jsonResponse(
        { error: 'Kuota pembacaan AI sedang penuh atau habis. Silakan coba beberapa saat lagi.' },
        429,
        origin
      );
    }
    if (status === 401 || status === 403 || msg.includes('api_key_invalid') || msg.includes('permission_denied')) {
      return jsonResponse(
        { error: 'Konfigurasi kunci layanan AI ditolak. Periksa secret GEMINI_API_KEY di Supabase.' },
        502,
        origin
      );
    }
    return jsonResponse(
      { error: 'Gagal membaca dokumen menggunakan layanan AI. Silakan coba lagi.' },
      502,
      origin
    );
  }
});
