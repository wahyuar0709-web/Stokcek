#!/usr/bin/env node
/**
 * StokCek — Tahap 1 Legacy Spreadsheet Migration Processor
 * Pure Node.js (zero dependencies), RFC-4180 CSV parser, ×1000 integer-scaled math.
 *
 * Outputs:
 *   - migration/output/locations_clean.csv
 *   - migration/output/items_clean.csv
 *   - migration/output/batches_clean.csv
 *   - migration/output/transactions_clean.csv
 *   - migration/output/migration_summary.json
 *   - migration/output/LAPORAN_AUDIT_FINAL.md
 *   - supabase/migrations/007_items_spec_notes.sql
 *   - supabase/migrations/008_legacy_migration.sql
 */

import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'migration', 'output');
const SQL_DIR = path.join(ROOT, 'supabase', 'migrations');
fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(SQL_DIR, { recursive: true });

const INPUTS = {
  MASTER: path.join(ROOT, 'public/assets/aistudio/Tools___Spare_Part_Inventory_b67db917'),
  SPARE: path.join(ROOT, 'public/assets/aistudio/Tools___Spare_Part_Inventory_-_Spare_Part_81178d04.csv'),
  INDIRECT: path.join(ROOT, 'public/assets/aistudio/Tools___Spare_Part_Inventory_-_Indirect_2aefaeaa.csv'),
  CONSUMABLE: path.join(ROOT, 'public/assets/aistudio/Tools___Spare_Part_Inventory_-_Consumable_09a3cf2e.csv'),
  TOOLS: path.join(ROOT, 'public/assets/aistudio/Tools___Spare_Part_Inventory_-_Tools_6b2f52e9.csv'),
};

const SKU_REGEX = /^[A-Z0-9][A-Z0-9._-]{1,23}$/;
const DEFAULT_LOCATION = 'BELUM-DIATUR';
const DEFAULT_FALLBACK_DATE = '2025-03-01';

// Integer-scaled math (×1000) to avoid floating-point ghost stock
const toScaled = (v) => Math.round(Number(v) * 1000);
const fromScaled = (s) => Number((s / 1000).toFixed(3));
const fmtQty = (s) => {
  const n = fromScaled(s);
  return Number.isInteger(n) ? String(n) : n.toFixed(3).replace(/\.?0+$/, '');
};

function parseCSV(text) {
  const rows = [];
  let row = [];
  let cur = '';
  let inQ = false;
  // Strip UTF-8 BOM if present
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"' && text[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQ = false;
      } else {
        cur += ch;
      }
    } else {
      if (ch === '"') {
        inQ = true;
      } else if (ch === ',') {
        row.push(cur);
        cur = '';
      } else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(cur);
        cur = '';
        if (row.some((c) => c !== '')) rows.push(row);
        row = [];
      } else {
        cur += ch;
      }
    }
  }
  if (cur.length > 0 || row.length > 0) {
    row.push(cur);
    if (row.some((c) => c !== '')) rows.push(row);
  }
  return rows;
}

function csvEscape(val) {
  if (val === null || val === undefined) return '';
  const s = String(val);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function writeCSV(filePath, headers, rows) {
  const lines = [headers.map(csvEscape).join(',')];
  for (const r of rows) {
    lines.push(headers.map((h) => csvEscape(r[h])).join(','));
  }
  fs.writeFileSync(filePath, '\uFEFF' + lines.join('\n') + '\n', 'utf8');
}

function sqlLit(val) {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'number') return Number.isFinite(val) ? String(val) : 'NULL';
  if (typeof val === 'boolean') return val ? 'TRUE' : 'FALSE';
  return `'${String(val).replace(/'/g, "''")}'`;
}

function pad2(n) {
  return String(n).padStart(2, '0');
}
function pad3(n) {
  return String(n).padStart(3, '0');
}

function cleanText(s) {
  return String(s || '').replace(/\s+/g, ' ').trim();
}

function normalizeUnit(raw) {
  const u = cleanText(raw).toUpperCase();
  if (!u) return '';
  const map = {
    PC: 'PCS',
    PCS: 'PCS',
    PCE: 'PCS',
    PZ: 'PCS',
    BUAH: 'PCS',
    BH: 'PCS',
    SET: 'SET',
    SETS: 'SET',
    ROLL: 'ROLL',
    ROLLS: 'ROLL',
    ROL: 'ROLL',
    PAIR: 'PSG',
    PAIRS: 'PSG',
    PSG: 'PSG',
    PASANG: 'PSG',
    JRG: 'JERIGEN',
    JRGN: 'JERIGEN',
    JERIGEN: 'JERIGEN',
    BTG: 'BATANG',
    BATANG: 'BATANG',
    LBR: 'LEMBAR',
    LEMBAR: 'LEMBAR',
    SHT: 'LEMBAR',
    SHEET: 'LEMBAR',
    UNT: 'UNIT',
    UNIT: 'UNIT',
    MT: 'M',
    MTR: 'M',
    METER: 'M',
    M: 'M',
    MM: 'MM',
    CM: 'CM',
    KG: 'KG',
    GRAM: 'GR',
    GR: 'GR',
    G: 'GR',
    LTR: 'LITER',
    LITER: 'LITER',
    L: 'LITER',
    BTL: 'BOTOL',
    BOTOL: 'BOTOL',
    PACK: 'PACK',
    PK: 'PACK',
    PAX: 'PACK',
    BOX: 'BOX',
    BOKS: 'BOX',
    DUS: 'DUS',
    CTN: 'DUS',
    KARTON: 'DUS',
    KOTAK: 'BOX',
    RIM: 'RIM',
    DZ: 'DZ',
    LUSIN: 'DZ',
    PAIL: 'PAIL',
    PAL: 'PAIL',
    CAN: 'CAN',
    KLG: 'CAN',
    KALENG: 'CAN',
    BUKU: 'BUKU',
    BK: 'BUKU',
    TABUNG: 'TABUNG',
    TBG: 'TABUNG',
    GALON: 'GALON',
    GLN: 'GALON',
    BAG: 'BAG',
    SAK: 'SAK',
    KARUNG: 'SAK',
    IKAT: 'IKAT',
    BUNGKUS: 'BUNGKUS',
    BKS: 'BUNGKUS',
    LOT: 'LOT',
    TUBE: 'TUBE',
    STRIP: 'STRIP',
    CAP: 'CAP',
    LEMBAR: 'LEMBAR',
    KG: 'KG',
  };
  return map[u] || u;
}

function normalizeLocationCode(rawRak) {
  const s = cleanText(rawRak).toUpperCase();
  if (!s || s === '-' || s === 'N/A') return DEFAULT_LOCATION;
  // Normalize spaces to hyphen, keep safe chars
  const norm = s.replace(/\s+/g, '-').replace(/[^A-Z0-9._-]/g, '');
  if (!norm) return DEFAULT_LOCATION;
  if (/^\d+$/.test(norm)) return `RAK-${norm}`;
  return norm;
}

function deriveLocationMeta(code, rawRak) {
  if (code === DEFAULT_LOCATION) {
    return {
      code,
      zone: 'Belum Diatur',
      rack: '',
      bin: '',
      description: 'Lokasi default untuk barang migrasi tanpa nomor rak',
    };
  }
  const orig = cleanText(rawRak).toUpperCase();
  if (/^RAK-\d+$/.test(code)) {
    const n = code.split('-')[1];
    return {
      code,
      zone: `Rak ${n}`,
      rack: n,
      bin: '',
      description: `Rak ${n} (Spare Part)`,
    };
  }
  const m1 = code.match(/^(\d+)-?([A-Z]+)$/);
  if (m1) {
    return {
      code,
      zone: `Rak ${m1[1]}`,
      rack: m1[1],
      bin: m1[2],
      description: `Rak ${m1[1]} Bin ${m1[2]} (asal: ${orig || code})`,
    };
  }
  return {
    code,
    zone: code.slice(0, 1) || 'Umum',
    rack: code,
    bin: '',
    description: `Lokasi ${orig || code}`,
  };
}

// Parse header OUT dates (DD/MM/YYYY with typo fixes per Q5)
function parseOutHeaderDate(rawHeader, tabName) {
  const orig = cleanText(rawHeader);
  let fixed = orig;
  let note = null;

  // Known typo fixes approved in Q5
  if (tabName === 'SPARE' && orig === '19/08/20262') {
    fixed = '19/08/2026';
    note = `Header "${orig}" -> "${fixed}"`;
  } else if (tabName === 'INDIRECT' && orig === '25-Agu-252') {
    fixed = '25/08/2025';
    note = `Header "${orig}" -> "${fixed}"`;
  } else if (tabName === 'INDIRECT' && orig === '2026-06-11 00:00:00.1') {
    fixed = '11/06/2026';
    note = `Header "${orig}" -> "${fixed}"`;
  } else if (tabName === 'CONSUMABLE' && orig === '2026-03-04 00:00:00.1') {
    fixed = '04/03/2026';
    note = `Header "${orig}" -> "${fixed}"`;
  } else if (tabName === 'CONSUMABLE' && orig === '21/09/2027') {
    fixed = '21/09/2026';
    note = `Header "${orig}" -> "${fixed}" (typo tahun)`;
  } else if (tabName === 'CONSUMABLE' && orig === '05/10/2027') {
    fixed = '05/10/2026';
    note = `Header "${orig}" -> "${fixed}" (typo tahun)`;
  } else if (tabName === 'CONSUMABLE' && orig === '06/10/2028') {
    fixed = '06/10/2026';
    note = `Header "${orig}" -> "${fixed}" (typo tahun)`;
  } else if (tabName === 'CONSUMABLE' && orig === '9/10/2027') {
    fixed = '09/10/2026';
    note = `Header "${orig}" -> "${fixed}" (typo tahun)`;
  } else if (tabName === 'TOOLS' && orig === '05/10/2027') {
    fixed = '05/10/2026';
    note = `Header "${orig}" -> "${fixed}" (typo tahun)`;
  } else if (tabName === 'INDIRECT' && orig === '04/03/2027') {
    fixed = '04/03/2026';
    note = `Header "${orig}" -> "${fixed}" (kosong)`;
  }

  // Parse DD/MM/YYYY
  const m = fixed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) {
    const d = Number(m[1]);
    const mo = Number(m[2]);
    const y = Number(m[3]);
    return { iso: `${y}-${pad2(mo)}-${pad2(d)}`, orig, fixed, note };
  }
  const isoM = fixed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoM) {
    return { iso: `${isoM[1]}-${isoM[2]}-${isoM[3]}`, orig, fixed: `${isoM[3]}/${isoM[2]}/${isoM[1]}`, note };
  }
  // Indonesian month abbr fallback (e.g. 25-Agu-25)
  const monMap = { jan: 1, feb: 2, mar: 3, apr: 4, mei: 5, may: 5, jun: 6, jul: 7, agu: 8, aug: 8, sep: 9, okt: 10, oct: 10, nov: 11, des: 12, dec: 12 };
  const idM = fixed.match(/^(\d{1,2})-([A-Za-z]{3})-(\d{2,4})$/);
  if (idM && monMap[idM[2].toLowerCase()]) {
    const d = Number(idM[1]);
    const mo = monMap[idM[2].toLowerCase()];
    const y = idM[3].length === 2 ? 2000 + Number(idM[3]) : Number(idM[3]);
    return { iso: `${y}-${pad2(mo)}-${pad2(d)}`, orig, fixed, note };
  }
  throw new Error(`Unparseable OUT header date in ${tabName}: "${orig}"`);
}

// Parse Received Date / Indate (ISO YYYY-MM-DD or MM/DD/YYYY per Q5)
function parseReceivedDate(raw) {
  const s = cleanText(raw);
  if (!s) return { iso: null, fallback: true };
  const isoM = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoM) return { iso: `${isoM[1]}-${isoM[2]}-${isoM[3]}`, fallback: false };
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) {
    const mo = Number(m[1]);
    const d = Number(m[2]);
    const y = Number(m[3]);
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return { iso: `${y}-${pad2(mo)}-${pad2(d)}`, fallback: false };
    }
    // Safety fallback if d/m swapped
    if (d >= 1 && d <= 12 && mo >= 1 && mo <= 31) {
      return { iso: `${y}-${pad2(d)}-${pad2(mo)}`, fallback: false };
    }
  }
  return { iso: null, fallback: true };
}

function categoryFromPrefix(sku, tabName) {
  if (tabName === 'SPARE') return 'spare_part';
  if (tabName === 'TOOLS' || tabName === 'INDIRECT' || tabName === 'CONSUMABLE') return 'tools_indirect';
  if (/^MRO-0[123]-/.test(sku)) return 'spare_part';
  return 'tools_indirect';
}

function subCategoryFromTab(tabName, sku, masterKat) {
  if (tabName === 'SPARE') return 'Spare Part';
  if (tabName === 'TOOLS') return 'Tools & Cutting';
  if (tabName === 'CONSUMABLE') return 'Consumable';
  if (tabName === 'INDIRECT') return 'Indirect';
  if (sku.startsWith('HSE-')) return 'HSE / K3';
  if (sku.startsWith('CAPEX-')) return 'CAPEX / Aset';
  if (sku.startsWith('SERV-')) return 'Service / Jasa';
  if (/^MRO-04/.test(sku)) return 'Tools & Cutting';
  if (/^MRO-0[123]/.test(sku)) return 'Spare Part';
  return masterKat || 'Umum';
}

function makeItemId(sku) {
  return `item-${sku.toLowerCase().replace(/[^a-z0-9._-]/g, '-')}`;
}

function sanitizeQty(raw) {
  const s = cleanText(raw);
  if (!s) return 0;
  // Normalize comma decimal only if no dot present and looks like decimal
  const cleaned = s.includes(',') && !s.includes('.') && /^\d+,\d{1,3}$/.test(s)
    ? s.replace(',', '.')
    : s.replace(/,/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : NaN;
}

// =========================================================================
// 1. Parse Master Catalog
// =========================================================================
const masterRows = parseCSV(fs.readFileSync(INPUTS.MASTER, 'utf8'));
const masterLv4 = new Map();
const usedSkus = new Set();

for (const r of masterRows.slice(1)) {
  const lv = cleanText(r[1]);
  const code = cleanText(r[2]).toUpperCase();
  if (!code) continue;
  if (lv === 'Lv - 4') {
    if (!masterLv4.has(code)) {
      masterLv4.set(code, {
        code,
        name: cleanText(r[3]),
        spec: cleanText(r[4]) === '-' ? '' : cleanText(r[4]),
        kat: cleanText(r[5]),
      });
    }
    usedSkus.add(code);
  }
}

// Helper to allocate next sequential code under a prefix (e.g. MRO-04-02-XXX)
function nextSku(prefix) {
  let maxN = 0;
  const re = new RegExp(`^${prefix.replace(/[-.]/g, '\\$&')}-(\\d+)$`);
  for (const s of usedSkus) {
    const m = s.match(re);
    if (m) maxN = Math.max(maxN, Number(m[1]));
  }
  const candidate = `${prefix}-${String(maxN + 1).padStart(3, '0')}`;
  usedSkus.add(candidate);
  return candidate;
}

// =========================================================================
// 2. Audit logs to populate LAPORAN_AUDIT_FINAL.md
// =========================================================================
const audit = {
  headerFixes: [],
  excelDateGlitchFixes: [],
  nonNumericOutSkipped: [],
  archivedSpareExcluded: [],
  conflictingSkuRemaps: [],
  emptyCodeAssigned: [],
  missingUnitFilled: [],
  suspectedDuplicateReceipts: [],
  gearPullerNote: null,
  clampedInDates: [],
  stoNotesCount: 0,
  bcTempSkus: new Set(),
  multiUnitSkus: [],
  outTotalByTab: {},
  inTotalByTab: {},
  stokTotalByTab: {},
  rowsByTab: {},
  outEventsByTab: {},
};

// Track all raw rows we will process
const ledgerEntries = [];
const locationsMap = new Map();
locationsMap.set(DEFAULT_LOCATION, deriveLocationMeta(DEFAULT_LOCATION, ''));

function ensureLocation(rawRak) {
  const code = normalizeLocationCode(rawRak);
  if (!locationsMap.has(code)) {
    locationsMap.set(code, deriveLocationMeta(code, rawRak));
  }
  return code;
}

// Pre-register all SKUs from the 4 tabs so nextSku never collides with them
for (const [tabName, filePath] of [
  ['SPARE', INPUTS.SPARE],
  ['INDIRECT', INPUTS.INDIRECT],
  ['CONSUMABLE', INPUTS.CONSUMABLE],
  ['TOOLS', INPUTS.TOOLS],
]) {
  const rows = parseCSV(fs.readFileSync(filePath, 'utf8'));
  const h = rows[0];
  const ci = h.findIndex((x) => /material code/i.test(x));
  for (const r of rows.slice(1)) {
    const code = cleanText(r[ci]).toUpperCase();
    if (code) usedSkus.add(code);
  }
}

// Pre-allocate deterministic replacement SKUs for the 5 confirmed conflicting SKU groups (Q2)
// Primary owner keeps original SKU; colliding distinct items get next sequential code.
const CONFLICT_REMAPS = {
  'SPARE:MRO-04-02-158': { from: 'MRO-04-02-158', to: nextSku('MRO-04-02'), reason: 'Bentrok dg Tools (Milling Cutter 200x8x60) vs Spare Part (BRUSH 3814022550)' },
  'SPARE:MRO-04-02-159': { from: 'MRO-04-02-159', to: nextSku('MRO-04-02'), reason: 'Bentrok dg Tools (Milling Cutter 200x6.5x60) vs Spare Part (SCRAPER 31*0.4*27.5)' },
  'SPARE:MRO-04-02-160': { from: 'MRO-04-02-160', to: nextSku('MRO-04-02'), reason: 'Bentrok dg Tools (Cutter 76x23xHSK25R RH) vs Spare Part (CUTTER BLADE 14.3x14.3x2.5mm)' },
  'INDIRECT:MRO-04-02-161:SANDPAPER': { from: 'MRO-04-02-161', to: nextSku('MRO-04-02'), reason: 'Bentrok 3 item: Tools (Cutter 76x23xHSK25R LH) vs Indirect (Flocked Sandpaper 180mesh)' },
  'INDIRECT:MRO-04-02-161:VELCRO': { from: 'MRO-04-02-161', to: nextSku('MRO-04-02'), reason: 'Bentrok 3 item: Tools (Cutter 76x23xHSK25R LH) vs Indirect (Amplas Velcro Deli P180)' },
  'INDIRECT:MRO-07-08-077:SIFON': { from: 'MRO-07-08-077', to: nextSku('MRO-07-08'), reason: 'Bentrok internal Indirect: Gantungan baju/celana vs Sifon leher angsa wastafel Toto' },
};
for (const [k, v] of Object.entries(CONFLICT_REMAPS)) {
  audit.conflictingSkuRemaps.push({ key: k, ...v });
}

// Empty-code items in Spare Part (Q6 item 3)
const EMPTY_CODE_MASSBAND = nextSku('MRO-01-09');
const EMPTY_CODE_GREASE = nextSku('MRO-01-09');

// =========================================================================
// 3. Parse Each of the 4 Transaction Tabs
// =========================================================================
const ARCHIVED_SKUS = new Set();

function processTab(tabName, filePath, tabOrder) {
  const rows = parseCSV(fs.readFileSync(filePath, 'utf8'));
  const hdr = rows[0];
  const data = rows.slice(1);

  const idxNo = 0;
  const idxCode = hdr.findIndex((x) => /material code/i.test(x));
  const idxOldCode = hdr.findIndex((x) => /kode lama/i.test(x));
  const idxName = hdr.findIndex((x) => /material name/i.test(x));
  const idxSpec = hdr.findIndex((x) => /material spec/i.test(x));
  const idxUser = hdr.findIndex((x) => /^user$/i.test(cleanText(x)));
  const idxBcFlag = hdr.findIndex((x) => /bc\/non bc/i.test(x));
  const idxVendor = hdr.findIndex((x) => /vendor/i.test(x));
  const idxInv = hdr.findIndex((x) => /invoice/i.test(x));
  const idxDate = hdr.findIndex((x) => /indate|received date/i.test(x));
  const idxRak = hdr.findIndex((x) => /^rak/i.test(cleanText(x)));
  const idxQtyIn = hdr.findIndex((x) => /qty in/i.test(x));
  const idxUnit = hdr.findIndex((x) => /^unit$/i.test(cleanText(x)));
  const idxStok = hdr.findIndex((x) => /stok akhir/i.test(x));
  const idxStatusBc = hdr.findIndex((x) => /status bc/i.test(x));
  const idxNoDaftar = hdr.findIndex((x) => /no daftar bc/i.test(x));
  const idxCatatan = hdr.findIndex((x) => /catatan/i.test(x));

  const dateStart = idxUnit + 1;
  const dateEnd = idxStok;
  const parsedHeaders = [];
  for (let c = dateStart; c < dateEnd; c++) {
    const p = parseOutHeaderDate(hdr[c], tabName);
    parsedHeaders.push({ colIdx: c, ...p });
    if (p.note) {
      audit.headerFixes.push({ tab: tabName, col: c + 1, ...p });
    }
  }

  let tabInScaled = 0;
  let tabOutScaled = 0;
  let tabStokScaled = 0;
  let tabRowCount = 0;
  let tabOutEvents = 0;

  // Detect identical receipt groups within tab
  const receiptKeyMap = new Map();

  for (let ri = 0; ri < data.length; ri++) {
    const r = data[ri];
    const rowNo = cleanText(r[idxNo]) || `auto${ri + 1}`;
    const rawCode = cleanText(r[idxCode]).toUpperCase();
    const oldCode = idxOldCode >= 0 ? cleanText(r[idxOldCode]) : '';
    const name = cleanText(r[idxName]);
    const specRaw = idxSpec >= 0 ? cleanText(r[idxSpec]) : '';
    const spec = specRaw === '-' ? '' : specRaw;
    const deptUser = idxUser >= 0 ? cleanText(r[idxUser]) : '';
    const bcFlag = idxBcFlag >= 0 ? cleanText(r[idxBcFlag]) : '';
    const vendor = idxVendor >= 0 ? cleanText(r[idxVendor]) : '';
    const invoice = idxInv >= 0 ? cleanText(r[idxInv]) : '';
    const rawDate = idxDate >= 0 ? cleanText(r[idxDate]) : '';
    const rawRak = idxRak >= 0 ? cleanText(r[idxRak]) : '';
    const rawQtyIn = cleanText(r[idxQtyIn]);
    const rawUnit = cleanText(r[idxUnit]);
    const rawStok = cleanText(r[idxStok]);
    const statusBc = idxStatusBc >= 0 ? cleanText(r[idxStatusBc]) : '';
    const noDaftarBc = idxNoDaftar >= 0 ? cleanText(r[idxNoDaftar]) : '';
    const catatan = idxCatatan >= 0 ? cleanText(r[idxCatatan]) : '';

    // Q3: Exclude 13 archived duplicate-Tools rows in Spare Part
    if (tabName === 'SPARE' && statusBc.startsWith('5 -')) {
      if (rawCode.startsWith('MRO-')) ARCHIVED_SKUS.add(rawCode);
      audit.archivedSpareExcluded.push({
        rowNo,
        sku: rawCode,
        name,
        qtyIn: sanitizeQty(rawQtyIn),
        stok: sanitizeQty(rawStok),
        note: catatan,
      });
      continue;
    }

    // Determine final SKU (apply Q2 conflict remaps & Q6 empty-code assignments)
    let sku = rawCode;
    const extraNotes = [];

    if (!sku) {
      if (/massband/i.test(name)) {
        sku = EMPTY_CODE_MASSBAND;
      } else if (/thermal grease/i.test(name)) {
        sku = EMPTY_CODE_GREASE;
      } else {
        sku = nextSku('MRO-01-09');
      }
      audit.emptyCodeAssigned.push({ tab: tabName, rowNo, newSku: sku, name, spec, qtyIn: sanitizeQty(rawQtyIn), unit: rawUnit });
      extraNotes.push(`[Kode sementara dibuat otomatis; kode asli di spreadsheet kosong]`);
    } else if (tabName === 'SPARE' && (sku === 'MRO-04-02-158' || sku === 'MRO-04-02-159' || sku === 'MRO-04-02-160')) {
      const rm = CONFLICT_REMAPS[`SPARE:${sku}`];
      sku = rm.to;
      extraNotes.push(`[Dipisah dari kode lama ${rm.from} karena bentrok dengan item berbeda di tab Tools]`);
    } else if (tabName === 'INDIRECT' && sku === 'MRO-04-02-161') {
      if (/sandpaper|flocked/i.test(name)) {
        const rm = CONFLICT_REMAPS['INDIRECT:MRO-04-02-161:SANDPAPER'];
        sku = rm.to;
        extraNotes.push(`[Dipisah dari kode lama ${rm.from} karena bentrok dengan item berbeda di tab Tools]`);
      } else if (/velcro|amplas/i.test(name)) {
        const rm = CONFLICT_REMAPS['INDIRECT:MRO-04-02-161:VELCRO'];
        sku = rm.to;
        extraNotes.push(`[Dipisah dari kode lama ${rm.from} karena bentrok dengan item berbeda di tab Tools]`);
      }
    } else if (tabName === 'INDIRECT' && sku === 'MRO-07-08-077' && /sifon|wastafel/i.test(name)) {
      const rm = CONFLICT_REMAPS['INDIRECT:MRO-07-08-077:SIFON'];
      sku = rm.to;
      extraNotes.push(`[Dipisah dari kode lama ${rm.from} karena bentrok dengan Gantungan baju/celana]`);
    }

    // Validate SKU regex
    if (!SKU_REGEX.test(sku)) {
      throw new Error(`Invalid SKU regex in ${tabName} r${rowNo}: "${sku}"`);
    }

    if (statusBc.startsWith('2 -')) {
      audit.bcTempSkus.add(sku);
    }

    // Unit normalization & missing unit fill (Q9, Q10)
    let unit = normalizeUnit(rawUnit);
    if (!unit) {
      if (sku === 'HSE-01-03-044' || sku === 'HSE-01-03-045') {
        unit = 'PSG';
        audit.missingUnitFilled.push({ tab: tabName, rowNo, sku, name, filledUnit: unit });
        extraNotes.push(`[Satuan kosong di spreadsheet; diisi sementara PSG]`);
      } else {
        unit = 'PCS';
        audit.missingUnitFilled.push({ tab: tabName, rowNo, sku, name, filledUnit: unit });
      }
    }

    // Quantities (×1000 scaled)
    const qtyInScaled = toScaled(sanitizeQty(rawQtyIn));
    const stokScaled = toScaled(sanitizeQty(rawStok));
    let rowOutScaled = 0;

    // Receipt date
    const parsedRec = parseReceivedDate(rawDate);
    let recDate = parsedRec.iso || DEFAULT_FALLBACK_DATE;

    // OUT events
    const outEvents = [];
    for (const h of parsedHeaders) {
      const rawCell = cleanText(r[h.colIdx]);
      if (!rawCell) continue;

      let outNum = NaN;
      let cellFixNote = null;

      // Q5: 6 Excel date-glitch cells in Spare Part (1900-01-01 = 2, 1899-12-31 = 1)
      if (tabName === 'SPARE' && rawCell === '1900-01-01') {
        outNum = 2;
        cellFixNote = `Koreksi error tanggal Excel "1900-01-01" -> 2`;
        audit.excelDateGlitchFixes.push({ tab: tabName, rowNo, sku, date: h.iso, raw: rawCell, fixedQty: 2 });
      } else if (tabName === 'SPARE' && rawCell === '1899-12-31') {
        outNum = 1;
        cellFixNote = `Koreksi error tanggal Excel "1899-12-31" -> 1`;
        audit.excelDateGlitchFixes.push({ tab: tabName, rowNo, sku, date: h.iso, raw: rawCell, fixedQty: 1 });
      } else {
        outNum = sanitizeQty(rawCell);
        if (Number.isNaN(outNum)) {
          audit.nonNumericOutSkipped.push({ tab: tabName, rowNo, sku, name, date: h.iso, raw: rawCell });
          continue;
        }
      }

      const qtyScaled = toScaled(outNum);
      if (qtyScaled === 0) continue;
      rowOutScaled += qtyScaled;
      outEvents.push({
        date: h.iso,
        origDateHeader: h.orig,
        headerNote: h.note,
        cellFixNote,
        qtyScaled,
      });
    }

    // Clamp recDate if any OUT happens earlier than recDate
    if (outEvents.length > 0) {
      const minOutDate = outEvents.reduce((min, e) => (e.date < min ? e.date : min), outEvents[0].date);
      if (minOutDate < recDate) {
        audit.clampedInDates.push({ tab: tabName, rowNo, sku, origRecDate: rawDate || '(kosong)', minOutDate, usedInDate: minOutDate });
        recDate = minOutDate;
      }
    }

    // Verify per-row math!
    if (qtyInScaled - rowOutScaled !== stokScaled) {
      throw new Error(
        `MATH MISMATCH in ${tabName} r${rowNo} (${sku}): in=${fromScaled(qtyInScaled)} out=${fromScaled(rowOutScaled)} stok=${fromScaled(stokScaled)}`
      );
    }

    if (stokScaled < 0) {
      throw new Error(`NEGATIVE STOCK in ${tabName} r${rowNo} (${sku}): stok=${fromScaled(stokScaled)}`);
    }

    if (/STO\s+18\s+Des\s+2026/i.test(catatan)) {
      audit.stoNotesCount++;
    }

    // Flag suspected duplicate receipts inside same invoice (Q6)
    const dupKey = `${rawCode}|${invoice}|${rawDate}|${fromScaled(qtyInScaled)}|${spec}`;
    if (invoice && rawCode) {
      if (!receiptKeyMap.has(dupKey)) receiptKeyMap.set(dupKey, []);
      receiptKeyMap.get(dupKey).push({ rowNo, sku, name, spec, invoice, recDate, qtyIn: fromScaled(qtyInScaled), stok: fromScaled(stokScaled), outCount: outEvents.length, outSum: fromScaled(rowOutScaled) });
    }

    // Flag Gear Puller r7/r11
    if (tabName === 'TOOLS' && rawCode === 'MRO-01-04-028') {
      extraNotes.push(`[Cek fisik Gear puller: r7="100" & r11="100 MM" sama-sama memakai MRO-01-04-028 di inv ${invoice}; kode MRO-01-04-023 ada di Master sbg Gear puller 100mm]`);
    }

    const locationCode = ensureLocation(rawRak);
    const hasDecimal = !Number.isInteger(fromScaled(qtyInScaled)) || outEvents.some((e) => !Number.isInteger(fromScaled(e.qtyScaled)));

    ledgerEntries.push({
      tabName,
      tabOrder,
      rowNo,
      rowIdx: ri + 1,
      origCode: rawCode,
      sku,
      oldCode,
      name,
      spec,
      deptUser,
      bcFlag,
      vendor,
      invoice,
      recDate,
      recDateOrig: rawDate,
      recDateFallback: parsedRec.fallback,
      locationCode,
      rawRak,
      qtyInScaled,
      unit,
      rawUnit,
      stokScaled,
      outEvents,
      statusBc,
      noDaftarBc,
      catatan,
      extraNotes,
      hasDecimal,
    });

    tabInScaled += qtyInScaled;
    tabOutScaled += rowOutScaled;
    tabStokScaled += stokScaled;
    tabRowCount++;
    tabOutEvents += outEvents.length;
  }

  // Record suspected duplicate receipt groups
  for (const [, list] of receiptKeyMap.entries()) {
    if (list.length > 1) {
      audit.suspectedDuplicateReceipts.push({ tab: tabName, items: list });
    }
  }

  audit.rowsByTab[tabName] = tabRowCount;
  audit.outEventsByTab[tabName] = tabOutEvents;
  audit.inTotalByTab[tabName] = fromScaled(tabInScaled);
  audit.outTotalByTab[tabName] = fromScaled(tabOutScaled);
  audit.stokTotalByTab[tabName] = fromScaled(tabStokScaled);
}

processTab('SPARE', INPUTS.SPARE, 1);
processTab('TOOLS', INPUTS.TOOLS, 2);
processTab('INDIRECT', INPUTS.INDIRECT, 3);
processTab('CONSUMABLE', INPUTS.CONSUMABLE, 4);

// Mark suspected duplicate notes directly on entries
const dupRowKeys = new Set();
for (const g of audit.suspectedDuplicateReceipts) {
  for (const item of g.items) dupRowKeys.add(`${g.tab}:${item.rowNo}`);
}
for (const e of ledgerEntries) {
  if (dupRowKeys.has(`${e.tabName}:${e.rowNo}`)) {
    e.extraNotes.push(`[CEK DOBEL: baris identik dalam invoice ${e.invoice}]`);
  }
}

// =========================================================================
// 4. Build Consolidated Items, Batches, and Chronological Transactions
// =========================================================================
const itemsMap = new Map();
const batchesList = [];
const transactionsList = [];

// Group ledger entries by final SKU
const entriesBySku = new Map();
for (const e of ledgerEntries) {
  if (!entriesBySku.has(e.sku)) entriesBySku.set(e.sku, []);
  entriesBySku.get(e.sku).push(e);
}

// Also ensure all 537 zero-stock Master Lv-4 SKUs are added (Q11 Opsi A; skip 3 archived duplicates)
let zeroStockMasterCount = 0;
for (const [sku, m] of masterLv4.entries()) {
  if (entriesBySku.has(sku)) continue;
  if (ARCHIVED_SKUS.has(sku)) continue;
  if (!SKU_REGEX.test(sku)) continue;
  const itemId = makeItemId(sku);
  const noteParts = ['[Master Catalog tanpa histori transaksi pada 4 tab migrasi; stok awal = 0]'];
  itemsMap.set(sku, {
    id: itemId,
    sku,
    name: m.name || sku,
    specification: m.spec || '',
    category: categoryFromPrefix(sku, null),
    sub_category: subCategoryFromTab(null, sku, m.kat),
    unit: 'PCS',
    allow_decimal: false,
    current_stock: 0,
    min_stock: 0,
    reorder_point: 0,
    max_stock: 0,
    default_location_code: DEFAULT_LOCATION,
    track_batch: false,
    criticality: 'standard',
    supplier_name: '',
    notes: noteParts.join(' | '),
    is_active: true,
    created_at: '2025-03-01T00:00:00.000+07:00',
    updated_at: '2026-12-26T00:00:00.000+07:00',
  });
  zeroStockMasterCount++;
}

// Build items, batches, and transactions for every active ledger SKU
let batchSeq = 0;
for (const [sku, rows] of entriesBySku.entries()) {
  const m = masterLv4.get(sku);
  const first = rows[0];
  const itemId = makeItemId(sku);

  // Pick most frequent normalized unit (Q10)
  const unitFreq = new Map();
  for (const r of rows) {
    unitFreq.set(r.unit, (unitFreq.get(r.unit) || 0) + 1);
  }
  const sortedUnits = [...unitFreq.entries()].sort((a, b) => b[1] - a[1]);
  const primaryUnit = sortedUnits[0][0];
  const altUnits = sortedUnits.slice(1).map((x) => x[0]);
  if (altUnits.length > 0) {
    audit.multiUnitSkus.push({
      sku,
      name: first.name,
      primaryUnit,
      altUnits,
      rawUnits: [...new Set(rows.map((r) => r.rawUnit).filter(Boolean))],
    });
  }

  // allow_decimal = true if unit is KG/LITER/M/MM/CM/GR or any row had decimal values
  const allowDecimal =
    ['KG', 'LITER', 'M', 'MM', 'CM', 'GR'].includes(primaryUnit) ||
    rows.some((r) => r.hasDecimal);

  // Preferred location (first non-default, else BELUM-DIATUR)
  const nonDefaultLoc = rows.find((r) => r.locationCode !== DEFAULT_LOCATION)?.locationCode;
  const defaultLoc = nonDefaultLoc || DEFAULT_LOCATION;

  // Prefer cleaner/longer display name (keep spreadsheet name, fallback Master)
  const name = first.name || m?.name || sku;
  const spec = rows.find((r) => r.spec)?.spec || m?.spec || '';
  const supplier = rows.find((r) => r.vendor)?.vendor || '';

  // Aggregate unique notes metadata (kode lama, BC, invoice, STO notes, alt units, audit notes)
  const oldCodes = [...new Set(rows.map((r) => r.oldCode).filter(Boolean))];
  const noDaftarList = [...new Set(rows.map((r) => r.noDaftarBc).filter(Boolean))];
  const invoices = [...new Set(rows.map((r) => r.invoice).filter(Boolean))];
  const statusBcSet = [...new Set(rows.map((r) => r.statusBc).filter(Boolean))];
  const tabsUsed = [...new Set(rows.map((r) => r.tabName))];
  const catNotes = [...new Set(rows.map((r) => r.catatan).filter(Boolean))];
  const xNotes = [...new Set(rows.flatMap((r) => r.extraNotes))];

  const itemNotesParts = [];
  if (oldCodes.length) itemNotesParts.push(`Kode Lama/BC: ${oldCodes.join(', ')}`);
  if (noDaftarList.length) itemNotesParts.push(`No Daftar BC: ${noDaftarList.join(', ')}`);
  if (invoices.length) itemNotesParts.push(`Invoice: ${invoices.slice(0, 6).join(', ')}${invoices.length > 6 ? ` (+${invoices.length - 6})` : ''}`);
  if (statusBcSet.length) itemNotesParts.push(`Status BC: ${statusBcSet.join('; ')}`);
  if (altUnits.length) itemNotesParts.push(`Satuan lain di sumber: ${altUnits.join(', ')} (cek konversi)`);
  if (tabsUsed.length) itemNotesParts.push(`Sumber tab: ${tabsUsed.join('+')}`);
  for (const cn of catNotes.slice(0, 5)) itemNotesParts.push(cn);
  for (const xn of xNotes) itemNotesParts.push(xn);

  const totalStokScaled = rows.reduce((acc, r) => acc + r.stokScaled, 0);

  // Build batch + collect events for this SKU
  const skuEvents = [];
  for (const r of rows) {
    batchSeq++;
    const lotNumber = r.invoice
      ? `${r.invoice.slice(0, 28)}-${r.tabName.slice(0, 2)}${r.rowIdx}`.toUpperCase()
      : `STD-${r.tabName.slice(0, 2)}${r.rowIdx}`;
    const posId = `bat-${r.tabName.slice(0, 2).toLowerCase()}-${pad3(r.rowIdx)}`;
    const status = r.stokScaled > 0 ? 'active' : 'depleted';

    batchesList.push({
      id: posId,
      item_id: itemId,
      lot_number: lotNumber,
      location_code: r.locationCode,
      manufacture_date: null,
      expiry_date: null,
      quantity: fromScaled(r.stokScaled),
      status,
      supplier_ref: r.invoice || r.vendor || '',
      received_at: `${r.recDate}T08:00:00.000+07:00`,
      updated_at: '2026-12-26T00:00:00.000+07:00',
      _qtyScaled: r.stokScaled,
    });

    if (r.qtyInScaled > 0) {
      const inNotes = [];
      if (r.recDateFallback) inNotes.push('Tgl terima kosong di spreadsheet (pakai 2025-03-01)');
      if (r.oldCode) inNotes.push(`Kode BC: ${r.oldCode}`);
      if (r.noDaftarBc) inNotes.push(`No Daftar BC: ${r.noDaftarBc}`);
      if (r.rawUnit && normalizeUnit(r.rawUnit) !== primaryUnit) inNotes.push(`Satuan asli: ${r.rawUnit}`);
      inNotes.push(`Sumber: ${r.tabName} baris ${r.rowNo}`);

      skuEvents.push({
        sortDate: r.recDate,
        typeOrder: 0, // IN before OUT on same day
        tabOrder: r.tabOrder,
        rowIdx: r.rowIdx,
        id: `mig-in-${r.tabName.slice(0, 2).toLowerCase()}-${r.rowIdx}`,
        type: 'IN',
        posId,
        lotNumber,
        qtyScaled: r.qtyInScaled,
        signedDeltaScaled: r.qtyInScaled,
        fromLocation: null,
        toLocation: r.locationCode,
        referenceDoc: r.invoice || (r.noDaftarBc ? `BC ${r.noDaftarBc}` : ''),
        counterparty: r.vendor || '',
        reason: `Migrasi Saldo Awal / Penerimaan (${r.tabName})`,
        notes: inNotes.join(' | '),
      });
    }

    r.outEvents.forEach((oe, oi) => {
      const outNotes = [];
      if (oe.headerNote) outNotes.push(oe.headerNote);
      if (oe.cellFixNote) outNotes.push(oe.cellFixNote);
      if (r.rawUnit && normalizeUnit(r.rawUnit) !== primaryUnit) outNotes.push(`Satuan asli: ${r.rawUnit}`);
      outNotes.push(`Sumber: ${r.tabName} baris ${r.rowNo}`);

      skuEvents.push({
        sortDate: oe.date,
        typeOrder: 1,
        tabOrder: r.tabOrder,
        rowIdx: r.rowIdx,
        outIdx: oi + 1,
        id: `mig-out-${r.tabName.slice(0, 2).toLowerCase()}-${r.rowIdx}-${oe.date.replace(/-/g, '')}-${oi + 1}`,
        type: 'OUT',
        posId,
        lotNumber,
        qtyScaled: oe.qtyScaled,
        signedDeltaScaled: -oe.qtyScaled,
        fromLocation: r.locationCode,
        toLocation: null,
        referenceDoc: r.invoice || '',
        counterparty: r.deptUser || r.tabName,
        reason: `Migrasi Pengeluaran (${r.tabName})`,
        notes: outNotes.join(' | '),
      });
    });
  }

  // Sort events chronologically; assign strictly monotonic +1ms timestamps
  skuEvents.sort((a, b) => {
    if (a.sortDate !== b.sortDate) return a.sortDate < b.sortDate ? -1 : 1;
    if (a.typeOrder !== b.typeOrder) return a.typeOrder - b.typeOrder;
    if (a.tabOrder !== b.tabOrder) return a.tabOrder - b.tabOrder;
    if (a.rowIdx !== b.rowIdx) return a.rowIdx - b.rowIdx;
    return (a.outIdx || 0) - (b.outIdx || 0);
  });

  // Compute running balance; if any intermediate event dips negative (e.g. an OUT on tab B dated before tab A IN),
  // move the chronologically earliest needed IN to just before the negative dip? Actually first check count!
  let runningScaled = 0;
  let minRunning = 0;
  for (const ev of skuEvents) {
    runningScaled += ev.signedDeltaScaled;
    if (runningScaled < minRunning) minRunning = runningScaled;
  }
  if (minRunning < 0) {
    // Reorder IN events before OUT events of the same SKU so all opening stock exists prior to issue
    skuEvents.sort((a, b) => {
      if (a.typeOrder !== b.typeOrder) return a.typeOrder - b.typeOrder;
      if (a.sortDate !== b.sortDate) return a.sortDate < b.sortDate ? -1 : 1;
      if (a.tabOrder !== b.tabOrder) return a.tabOrder - b.tabOrder;
      return a.rowIdx - b.rowIdx;
    });
  }

  // Monotonic timestamp counter per item
  const dateMsCounter = new Map();
  runningScaled = 0;
  let lastCreatedAt = '2025-03-01T08:00:00.000+07:00';
  for (const ev of skuEvents) {
    const baseHour = ev.type === 'IN' ? 8 : 13;
    const key = `${ev.sortDate}:${baseHour}`;
    const msOffset = dateMsCounter.get(key) || 0;
    dateMsCounter.set(key, msOffset + 1);
    const secs = Math.floor(msOffset / 1000);
    const ms = msOffset % 1000;
    const mins = Math.floor(secs / 60);
    const s = secs % 60;
    const createdAt = `${ev.sortDate}T${pad2(baseHour)}:${pad2(mins)}:${pad2(s)}.${pad3(ms)}+07:00`;

    const balBefore = runningScaled;
    runningScaled += ev.signedDeltaScaled;
    if (runningScaled < 0) {
      throw new Error(`NEGATIVE RUNNING BALANCE for ${sku} at ${ev.id}: ${fromScaled(runningScaled)}`);
    }

    transactionsList.push({
      id: ev.id,
      group_ref: null,
      type: ev.type,
      item_id: itemId,
      sku,
      item_name: name,
      unit: primaryUnit,
      pos_id: ev.posId,
      lot_number: ev.lotNumber,
      expiry_date: null,
      qty: fromScaled(ev.qtyScaled),
      signed_delta: fromScaled(ev.signedDeltaScaled),
      balance_before: fromScaled(balBefore),
      balance_after: fromScaled(runningScaled),
      from_location: ev.fromLocation,
      to_location: ev.toLocation,
      pr_id: null,
      reference_doc: ev.referenceDoc,
      counterparty: ev.counterparty,
      reason: ev.reason,
      notes: ev.notes,
      actor_name: 'Migrasi Spreadsheet',
      actor_role: 'admin',
      created_at: createdAt,
    });
    lastCreatedAt = createdAt;
  }

  // Final strict invariant assertion per SKU
  if (runningScaled !== totalStokScaled) {
    throw new Error(`FINAL BALANCE MISMATCH for ${sku}: running=${fromScaled(runningScaled)} vs stok=${fromScaled(totalStokScaled)}`);
  }

  itemsMap.set(sku, {
    id: itemId,
    sku,
    name,
    specification: spec,
    category: categoryFromPrefix(sku, first.tabName),
    sub_category: subCategoryFromTab(first.tabName, sku, m?.kat),
    unit: primaryUnit,
    allow_decimal: allowDecimal,
    current_stock: fromScaled(totalStokScaled),
    min_stock: 0,
    reorder_point: 0,
    max_stock: 0,
    default_location_code: defaultLoc,
    track_batch: false,
    criticality: 'standard',
    supplier_name: supplier,
    notes: itemNotesParts.join(' | '),
    is_active: true,
    created_at: skuEvents.length ? `${skuEvents[0].sortDate}T08:00:00.000+07:00` : '2025-03-01T00:00:00.000+07:00',
    updated_at: lastCreatedAt,
    _stokScaled: totalStokScaled,
  });
}

// =========================================================================
// 5. Global Invariant Checks
// =========================================================================
const itemsList = [...itemsMap.values()].sort((a, b) => a.sku.localeCompare(b.sku));
const locationsList = [...locationsMap.values()].sort((a, b) => a.code.localeCompare(b.code));

// Assert unique IDs & SKUs
const checkUnique = (arr, key, label) => {
  const s = new Set();
  for (const x of arr) {
    if (s.has(x[key])) throw new Error(`DUPLICATE ${label}.${key}: ${x[key]}`);
    s.add(x[key]);
  }
};
checkUnique(locationsList, 'code', 'locations');
checkUnique(itemsList, 'id', 'items');
checkUnique(itemsList, 'sku', 'items');
checkUnique(batchesList, 'id', 'batches');
checkUnique(transactionsList, 'id', 'transactions');

// Assert item.current_stock === sum(batches.quantity) for every item
const batchSumByItem = new Map();
for (const b of batchesList) {
  batchSumByItem.set(b.item_id, (batchSumByItem.get(b.item_id) || 0) + b._qtyScaled);
}
let totalItemStockScaled = 0;
let totalBatchStockScaled = 0;
for (const it of itemsList) {
  const expected = it._stokScaled || 0;
  const actual = batchSumByItem.get(it.id) || 0;
  if (expected !== actual) {
    throw new Error(`BATCH INVARIANT BROKEN for ${it.sku}: item=${fromScaled(expected)} batchSum=${fromScaled(actual)}`);
  }
  totalItemStockScaled += expected;
  totalBatchStockScaled += actual;
}

const totalInTxScaled = transactionsList.filter((t) => t.type === 'IN').reduce((a, t) => a + toScaled(t.qty), 0);
const totalOutTxScaled = transactionsList.filter((t) => t.type === 'OUT').reduce((a, t) => a + toScaled(t.qty), 0);
if (totalInTxScaled - totalOutTxScaled !== totalItemStockScaled) {
  throw new Error(`GLOBAL LEDGER MISMATCH: in-out=${fromScaled(totalInTxScaled - totalOutTxScaled)} vs stock=${fromScaled(totalItemStockScaled)}`);
}

// =========================================================================
// 6. Write Clean CSV Outputs
// =========================================================================
writeCSV(
  path.join(OUT_DIR, 'locations_clean.csv'),
  ['code', 'zone', 'rack', 'bin', 'description', 'is_active'],
  locationsList.map((l) => ({ ...l, is_active: true }))
);

writeCSV(
  path.join(OUT_DIR, 'items_clean.csv'),
  [
    'id', 'sku', 'name', 'specification', 'category', 'sub_category',
    'unit', 'allow_decimal', 'current_stock', 'default_location_code',
    'supplier_name', 'notes', 'is_active',
  ],
  itemsList
);

writeCSV(
  path.join(OUT_DIR, 'batches_clean.csv'),
  ['id', 'item_id', 'lot_number', 'location_code', 'quantity', 'status', 'supplier_ref', 'received_at'],
  batchesList
);

writeCSV(
  path.join(OUT_DIR, 'transactions_clean.csv'),
  [
    'id', 'type', 'item_id', 'sku', 'item_name', 'unit', 'pos_id',
    'lot_number', 'qty', 'signed_delta', 'balance_before', 'balance_after',
    'from_location', 'to_location', 'reference_doc', 'counterparty',
    'reason', 'notes', 'created_at',
  ],
  transactionsList
);

// =========================================================================
// 7. Write SQL Migrations (007_items_spec_notes.sql & 008_legacy_migration.sql)
// =========================================================================
const sql007 = `-- StokCek — Fase 7: Tambah kolom specification & notes pada public.items
-- Idempoten: aman dijalankan ulang di Supabase SQL Editor.
-- Jalankan migrasi ini SEBELUM 008_legacy_migration.sql.

alter table public.items
  add column if not exists specification text not null default '';

alter table public.items
  add column if not exists notes text not null default '';

comment on column public.items.specification is 'Spesifikasi teknis / ukuran barang (terpisah dari nama barang)';
comment on column public.items.notes is 'Catatan audit, kode lama/BC, no daftar BC, invoice, vendor, dan referensi STO';
`;
fs.writeFileSync(path.join(SQL_DIR, '007_items_spec_notes.sql'), sql007, 'utf8');

function chunkInsert(table, cols, rows, mapFn, conflictClause, chunkSize = 200) {
  const parts = [];
  for (let i = 0; i < rows.length; i += chunkSize) {
    const slice = rows.slice(i, i + chunkSize);
    const values = slice.map((r) => `  (${mapFn(r).map(sqlLit).join(', ')})`).join(',\n');
    parts.push(`insert into public.${table} (${cols.join(', ')}) values\n${values}\n${conflictClause};\n`);
  }
  return parts.join('\n');
}

const sql008Parts = [
  `-- StokCek — Fase 8: Migrasi Data Legacy Spreadsheet (4 Tab + Master Catalog)`,
  `-- Generated: ${new Date().toISOString()}`,
  `-- Idempoten: menggunakan ON CONFLICT DO NOTHING agar aman dijalankan ulang.`,
  `-- Prasyarat: 001_schema.sql s.d. 007_items_spec_notes.sql sudah dijalankan.`,
  `--`,
  `-- Ringkasan terverifikasi:`,
  `--   locations    : ${locationsList.length} baris (default kosong: ${DEFAULT_LOCATION})`,
  `--   items        : ${itemsList.length} baris (${entriesBySku.size} aktif dari 4 tab + ${zeroStockMasterCount} Master stok 0)`,
  `--   batches      : ${batchesList.length} baris (${batchesList.filter((b) => b.status === 'active').length} active, ${batchesList.filter((b) => b.status === 'depleted').length} depleted)`,
  `--   transactions : ${transactionsList.length} baris (${transactionsList.filter((t) => t.type === 'IN').length} IN, ${transactionsList.filter((t) => t.type === 'OUT').length} OUT)`,
  `--   Total IN     : ${fromScaled(totalInTxScaled)}`,
  `--   Total OUT    : ${fromScaled(totalOutTxScaled)}`,
  `--   Total Stok   : ${fromScaled(totalItemStockScaled)} (selisih = 0)`,
  ``,
  `begin;`,
  ``,
  `-- 1. Lokasi / Rak`,
  chunkInsert(
    'locations',
    ['code', 'zone', 'rack', 'bin', 'description', 'is_active'],
    locationsList,
    (l) => [l.code, l.zone, l.rack, l.bin, l.description, true],
    'on conflict (code) do nothing',
    200
  ),
  `-- 2. Master Barang (items)`,
  chunkInsert(
    'items',
    [
      'id', 'sku', 'name', 'specification', 'category', 'sub_category',
      'unit', 'allow_decimal', 'current_stock', 'min_stock', 'reorder_point',
      'max_stock', 'default_location_code', 'track_batch', 'criticality',
      'supplier_name', 'notes', 'is_active', 'created_at', 'updated_at',
    ],
    itemsList,
    (it) => [
      it.id, it.sku, it.name, it.specification, it.category, it.sub_category,
      it.unit, it.allow_decimal, it.current_stock, it.min_stock, it.reorder_point,
      it.max_stock, it.default_location_code, it.track_batch, it.criticality,
      it.supplier_name, it.notes, it.is_active, it.created_at, it.updated_at,
    ],
    'on conflict (sku) do nothing',
    150
  ),
  `-- 3. Posisi Stok (batches)`,
  chunkInsert(
    'batches',
    ['id', 'item_id', 'lot_number', 'location_code', 'manufacture_date', 'expiry_date', 'quantity', 'status', 'supplier_ref', 'received_at', 'updated_at'],
    batchesList,
    (b) => [b.id, b.item_id, b.lot_number, b.location_code, null, null, b.quantity, b.status, b.supplier_ref, b.received_at, b.updated_at],
    'on conflict (id) do nothing',
    200
  ),
  `-- 4. Histori Transaksi (transactions — immutable ledger)`,
  chunkInsert(
    'transactions',
    [
      'id', 'group_ref', 'type', 'item_id', 'sku', 'item_name', 'unit',
      'pos_id', 'lot_number', 'expiry_date', 'qty', 'signed_delta',
      'balance_before', 'balance_after', 'from_location', 'to_location',
      'pr_id', 'reference_doc', 'counterparty', 'reason', 'notes',
      'actor_name', 'actor_role', 'created_at',
    ],
    transactionsList,
    (t) => [
      t.id, null, t.type, t.item_id, t.sku, t.item_name, t.unit,
      t.pos_id, t.lot_number, null, t.qty, t.signed_delta,
      t.balance_before, t.balance_after, t.from_location, t.to_location,
      null, t.reference_doc, t.counterparty, t.reason, t.notes,
      t.actor_name, t.actor_role, t.created_at,
    ],
    'on conflict (id) do nothing',
    200
  ),
  `commit;`,
  ``,
];
fs.writeFileSync(path.join(SQL_DIR, '008_legacy_migration.sql'), sql008Parts.join('\n'), 'utf8');

// =========================================================================
// 8. Summary JSON + Indonesian Audit Report
// =========================================================================
const summary = {
  generatedAt: new Date().toISOString(),
  counts: {
    locations: locationsList.length,
    itemsTotal: itemsList.length,
    itemsFromLedger: entriesBySku.size,
    itemsZeroStockMaster: zeroStockMasterCount,
    archivedSpareExcluded: audit.archivedSpareExcluded.length,
    archivedMasterSkusSkipped: ARCHIVED_SKUS.size,
    batchesTotal: batchesList.length,
    batchesActive: batchesList.filter((b) => b.status === 'active').length,
    batchesDepleted: batchesList.filter((b) => b.status === 'depleted').length,
    transactionsTotal: transactionsList.length,
    txIn: transactionsList.filter((t) => t.type === 'IN').length,
    txOut: transactionsList.filter((t) => t.type === 'OUT').length,
    bcTempSkus: audit.bcTempSkus.size,
    stoNotesCount: audit.stoNotesCount,
  },
  totals: {
    totalIn: fromScaled(totalInTxScaled),
    totalOut: fromScaled(totalOutTxScaled),
    totalItemStock: fromScaled(totalItemStockScaled),
    totalBatchStock: fromScaled(totalBatchStockScaled),
    diff: fromScaled(totalInTxScaled - totalOutTxScaled - totalItemStockScaled),
    batchDiff: fromScaled(totalItemStockScaled - totalBatchStockScaled),
  },
  byTab: {
    rows: audit.rowsByTab,
    outEvents: audit.outEventsByTab,
    qtyIn: audit.inTotalByTab,
    qtyOut: audit.outTotalByTab,
    stokAkhir: audit.stokTotalByTab,
  },
  fixes: {
    headerFixes: audit.headerFixes.length,
    excelDateGlitchFixes: audit.excelDateGlitchFixes.length,
    nonNumericOutSkipped: audit.nonNumericOutSkipped.length,
    conflictingSkuRemaps: audit.conflictingSkuRemaps.length,
    emptyCodeAssigned: audit.emptyCodeAssigned.length,
    missingUnitFilled: audit.missingUnitFilled.length,
    clampedInDates: audit.clampedInDates.length,
    suspectedDuplicateGroups: audit.suspectedDuplicateReceipts.length,
    multiUnitSkus: audit.multiUnitSkus.length,
  },
  sqlBytes: {
    sql007: fs.statSync(path.join(SQL_DIR, '007_items_spec_notes.sql')).size,
    sql008: fs.statSync(path.join(SQL_DIR, '008_legacy_migration.sql')).size,
  },
};
fs.writeFileSync(path.join(OUT_DIR, 'migration_summary.json'), JSON.stringify(summary, null, 2), 'utf8');

const md = [];
md.push('# Laporan Audit & Anomali Final — Migrasi Data Legacy StokCek (Tahap 1)');
md.push('');
md.push(`**Tanggal generasi:** ${summary.generatedAt}`);
md.push('**Status:** File staging siap ditinjau (**belum dieksekusi ke Supabase produksi**).');
md.push('');
md.push('## 1. Ringkasan Verifikasi Matematika & Invarian');
md.push('');
md.push('| Entitas | Jumlah | Catatan |');
md.push('|---|---:|---|');
md.push(`| Lokasi (\`locations\`) | **${summary.counts.locations}** | Termasuk lokasi default \`${DEFAULT_LOCATION}\` untuk baris tanpa rak |`);
md.push(`| Barang (\`items\`) | **${summary.counts.itemsTotal}** | ${summary.counts.itemsFromLedger} SKU dari 4 tab + ${summary.counts.itemsZeroStockMaster} SKU Master stok 0 (3 SKU arsip duplikat dilewati) |`);
md.push(`| Posisi stok (\`batches\`) | **${summary.counts.batchesTotal}** | ${summary.counts.batchesActive} \`active\`, ${summary.counts.batchesDepleted} \`depleted\` |`);
md.push(`| Transaksi (\`transactions\`) | **${summary.counts.transactionsTotal}** | ${summary.counts.txIn} \`IN\` + ${summary.counts.txOut} \`OUT\` (ledger imutabel, timestamp \`+1 ms\`) |`);
md.push(`| **Total Qty IN** | **${summary.totals.totalIn.toLocaleString('id-ID')}** | Sesudah mengecualikan 13 baris arsip \`Spare Part\` |`);
md.push(`| **Total Qty OUT** | **${summary.totals.totalOut.toLocaleString('id-ID')}** | Sesudah koreksi 6 sel tanggal Excel (\`-12\`) |`);
md.push(`| **Total Stok Akhir (\`items\`)** | **${summary.totals.totalItemStock.toLocaleString('id-ID')}** | Selisih IN−OUT−Stok = **${summary.totals.diff}** |`);
md.push(`| **Total Stok Posisi (\`batches\`)** | **${summary.totals.totalBatchStock.toLocaleString('id-ID')}** | Selisih items−batches = **${summary.totals.batchDiff}** |`);
md.push('');
md.push('### Breakdown per Tab (Aktif)');
md.push('| Tab | Baris | Event OUT | Qty In | Qty Out | Stok Akhir |');
md.push('|---|---:|---:|---:|---:|---:|');
for (const t of ['SPARE', 'TOOLS', 'INDIRECT', 'CONSUMABLE']) {
  md.push(`| ${t} | ${audit.rowsByTab[t]} | ${audit.outEventsByTab[t]} | ${audit.inTotalByTab[t].toLocaleString('id-ID')} | ${audit.outTotalByTab[t].toLocaleString('id-ID')} | ${audit.stokTotalByTab[t].toLocaleString('id-ID')} |`);
}
md.push('');
md.push('## 2. Pemisahan 5 SKU Bentrok (Item Berbeda — Keputusan Q2)');
md.push('');
md.push('| Kode Asli | Kode Baru | Tab / Keterangan |');
md.push('|---|---|---|');
for (const c of audit.conflictingSkuRemaps) {
  md.push(`| \`${c.from}\` | \`${c.to}\` | ${c.reason} |`);
}
md.push('');
md.push('## 3. Barang Tanpa Kode yang Diberi Kode Otomatis (Q6)');
md.push('');
md.push('| Tab | Kode Baru | Nama Barang | Spek | Qty Awal |');
md.push('|---|---|---|---|---:|');
for (const e of audit.emptyCodeAssigned) {
  md.push(`| ${e.tab} | \`${e.newSku}\` | ${e.name} | ${e.spec || '-'} | ${e.qtyIn} ${e.unit} |`);
}
md.push('');
md.push('## 4. Perbaikan Error Format Excel (Q5)');
md.push('');
md.push('### 4.1 6 Sel Tanggal Excel di `Spare Part` (Total `-12`)');
md.push('| Baris | SKU | Tanggal | Isi Asli | Diperbaiki Jadi |');
md.push('|---|---|---|---|---:|');
for (const f of audit.excelDateGlitchFixes) {
  md.push(`| r${f.rowNo} | \`${f.sku}\` | ${f.date} | \`${f.raw}\` | **${f.fixedQty}** |`);
}
md.push('');
md.push('### 4.2 Header Tanggal Typo');
md.push('| Tab | Header Asli | Diperbaiki Jadi |');
md.push('|---|---|---|');
for (const h of audit.headerFixes) {
  md.push(`| ${h.tab} | \`${h.orig}\` | \`${h.fixed}\` |`);
}
md.push('');
md.push('### 4.3 7 Sel OUT Non-Angka Dilewati (`Indirect`)');
md.push('| Baris | SKU | Nama | Tanggal | Isi Asli |');
md.push('|---|---|---|---|---|');
for (const n of audit.nonNumericOutSkipped) {
  md.push(`| r${n.rowNo} | \`${n.sku}\` | ${n.name} | ${n.date} | \`${n.raw}\` |`);
}
md.push('');
md.push('## 5. Daftar Dugaan Baris Dobel dalam 1 Invoice (WAJIB DICEK MANUAL)');
md.push('');
md.push('> **Catatan Penting:** Semua baris di bawah tetap diimpor sesuai stok buku spreadsheet dan diberi penanda `[CEK DOBEL]` di `notes` supaya **tidak ada stok nyata yang terhapus otomatis** (perhatikan `MRO-03-01-135`, `MRO-03-01-153`, dan `Tools MRO-04-02-028` yang punya pergerakan/qty berbeda).');
md.push('');
for (const g of audit.suspectedDuplicateReceipts) {
  md.push(`- **${g.tab} — \`${g.items[0].sku}\`** (${g.items[0].name} | inv \`${g.items[0].invoice}\`):`);
  for (const it of g.items) {
    md.push(`  - baris \`${it.rowNo}\`: masuk **${it.qtyIn}**, keluar **${it.outSum}** (${it.outCount} event), sisa **${it.stok}**`);
  }
}
md.push(`- **TOOLS — \`MRO-01-04-028\`** (*Gear puller 100 / 100 MM* | inv \`WXZL-RDI250815\`): baris \`r7\` dan \`r11\` keduanya \`1 Pc\`. Kode \`MRO-01-04-023\` ada di Master sebagai \`Gear puller | 100mm\`.`);
md.push('');
md.push('## 6. 13 Baris Arsip `Spare Part` yang Dikecualikan (Q3)');
md.push('');
md.push('| Baris | Kode | Nama | Qty | Catatan |');
md.push('|---|---|---|---:|---|');
for (const a of audit.archivedSpareExcluded) {
  md.push(`| r${a.rowNo} | \`${a.sku}\` | ${a.name} | ${a.qtyIn} | ${a.note || 'Merujuk tab Tools'} |`);
}
md.push('');
md.push(`## 7. Multi-Satuan (${audit.multiUnitSkus.length} SKU)`);
md.push('');
md.push('| SKU | Nama | Satuan Utama | Satuan Lain | Variasi Mentah |');
md.push('|---|---|---|---|---|');
for (const u of audit.multiUnitSkus) {
  md.push(`| \`${u.sku}\` | ${u.name} | **${u.primaryUnit}** | ${u.altUnits.join(', ')} | ${u.rawUnits.join(' / ')} |`);
}
md.push('');
md.push('## 8. File Output Tahap 1');
md.push('');
md.push(`- \`supabase/migrations/007_items_spec_notes.sql\` (${(summary.sqlBytes.sql007 / 1024).toFixed(1)} KB)`);
md.push(`- \`supabase/migrations/008_legacy_migration.sql\` (${(summary.sqlBytes.sql008 / 1024).toFixed(1)} KB)`);
md.push('- `migration/output/locations_clean.csv`');
md.push('- `migration/output/items_clean.csv`');
md.push('- `migration/output/batches_clean.csv`');
md.push('- `migration/output/transactions_clean.csv`');
md.push('- `migration/output/migration_summary.json`');
md.push('');
md.push('## 9. Cara Menjalankan di Supabase SQL Editor (Setelah Tinjauan Anda)');
md.push('');
md.push('1. Pastikan migrasi `001`–`006` sudah dijalankan.');
md.push('2. Jalankan `supabase/migrations/007_items_spec_notes.sql`.');
md.push('3. Jalankan `supabase/migrations/008_legacy_migration.sql` (sudah dibungkus `BEGIN; ... COMMIT;` dan idempoten `ON CONFLICT DO NOTHING`).');
md.push('4. Setelah itu, jalankan query cek cepat di SQL Editor:');
md.push('   ```sql');
md.push('   select count(*) as items, sum(current_stock) as total_stock from public.items;');
md.push('   select count(*) as batches, sum(quantity) as total_batch_qty from public.batches;');
md.push('   select count(*) as txs, sum(signed_delta) as net_tx from public.transactions;');
md.push('   ```');
md.push(`5. Catatan \`STO 18 Des 2026\` (**${audit.stoNotesCount} baris** di \`Tools\`) sudah tersimpan di kolom \`notes\` untuk diverifikasi lewat modul **Stok Opname**.`);
md.push(`6. **${audit.clampedInDates.length} baris** memiliki tanggal keluar lebih awal daripada tanggal terima di spreadsheet (tanggal \`IN\` digeser tepat sebelum \`OUT\` pertama agar saldo berjalan tidak negatif).`);
md.push(`7. **${audit.missingUnitFilled.length} item** tanpa satuan di \`Consumable\` (\`HSE-01-03-044/045\`) diisi sementara \`PSG\`.`);
md.push(`8. **${audit.bcTempSkus.size} SKU** berstatus \`2 - BARU DARI BC\` memakai kode BC asli sebagai SKU sementara (Q7 Opsi A).`);
fs.writeFileSync(path.join(OUT_DIR, 'LAPORAN_AUDIT_FINAL.md'), md.join('\n') + '\n', 'utf8');

console.log('=== MIGRATION BUILD SUCCESS ===');
console.log(JSON.stringify(summary, null, 2));
