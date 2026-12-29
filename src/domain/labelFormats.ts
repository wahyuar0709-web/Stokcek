export type LabelFormat = 'a4-24' | 'a4-12' | 'a5-12' | 'a5-8' | 'rack-100x50';

export type LabelInfoMode = 'stock' | 'minmax';

export interface LabelFormatMeta {
  id: LabelFormat;
  optionLabel: string;
  paperName: string;
  paperShort: string;
  cols: number;
  rows: number;
  perSheet: number;
  approxSize: string;
  description: string;
  pageCss: string;
  printGridCls: string;
  previewGridCls: string;
  printCardHeightCls: string;
  barcodeHeight: number;
  previewBarcodeHeight: number;
  compact: boolean;
  isThermal: boolean;
}

export const LABEL_FORMAT_META: Record<LabelFormat, LabelFormatMeta> = {
  'a4-24': {
    id: 'a4-24',
    optionLabel: 'A4 — 3 Kolom Padat (24 label/lembar)',
    paperName: 'A4 (210×297 mm)',
    paperShort: 'A4',
    cols: 3,
    rows: 8,
    perSheet: 24,
    approxSize: '±63 × 33 mm',
    description: '1 lembar A4 muat 24 label (3 kolom × 8 baris).',
    pageCss: '@media print { @page { size: A4 portrait; margin: 8mm; } }',
    printGridCls: 'grid-cols-3 gap-[2mm]',
    previewGridCls: 'grid-cols-1 sm:grid-cols-3',
    printCardHeightCls: 'h-[33mm]',
    barcodeHeight: 28,
    previewBarcodeHeight: 32,
    compact: true,
    isThermal: false,
  },
  'a4-12': {
    id: 'a4-12',
    optionLabel: 'A4 — 2 Kolom Sedang (12 label/lembar)',
    paperName: 'A4 (210×297 mm)',
    paperShort: 'A4',
    cols: 2,
    rows: 6,
    perSheet: 12,
    approxSize: '±93 × 43 mm',
    description: '1 lembar A4 muat 12 label (2 kolom × 6 baris).',
    pageCss: '@media print { @page { size: A4 portrait; margin: 10mm; } }',
    printGridCls: 'grid-cols-2 gap-[3mm]',
    previewGridCls: 'grid-cols-1 sm:grid-cols-2',
    printCardHeightCls: 'h-[43mm]',
    barcodeHeight: 38,
    previewBarcodeHeight: 42,
    compact: false,
    isThermal: false,
  },
  'a5-12': {
    id: 'a5-12',
    optionLabel: 'A5 — 3 Kolom Padat (12 label/lembar)',
    paperName: 'A5 (148×210 mm)',
    paperShort: 'A5',
    cols: 3,
    rows: 4,
    perSheet: 12,
    approxSize: '±44 × 47 mm',
    description: '1 lembar A5 muat 12 label (3 kolom × 4 baris).',
    pageCss: '@media print { @page { size: A5 portrait; margin: 6mm; } }',
    printGridCls: 'grid-cols-3 gap-[2mm]',
    previewGridCls: 'grid-cols-1 sm:grid-cols-3',
    printCardHeightCls: 'h-[47mm]',
    barcodeHeight: 26,
    previewBarcodeHeight: 30,
    compact: true,
    isThermal: false,
  },
  'a5-8': {
    id: 'a5-8',
    optionLabel: 'A5 — 2 Kolom Sedang (8 label/lembar)',
    paperName: 'A5 (148×210 mm)',
    paperShort: 'A5',
    cols: 2,
    rows: 4,
    perSheet: 8,
    approxSize: '±67 × 47 mm',
    description: '1 lembar A5 muat 8 label (2 kolom × 4 baris).',
    pageCss: '@media print { @page { size: A5 portrait; margin: 6mm; } }',
    printGridCls: 'grid-cols-2 gap-[2mm]',
    previewGridCls: 'grid-cols-1 sm:grid-cols-2',
    printCardHeightCls: 'h-[47mm]',
    barcodeHeight: 34,
    previewBarcodeHeight: 38,
    compact: false,
    isThermal: false,
  },
  'rack-100x50': {
    id: 'rack-100x50',
    optionLabel: 'Thermal 100×50 mm (1 label/lembar)',
    paperName: 'Thermal 100×50 mm',
    paperShort: 'stiker thermal',
    cols: 1,
    rows: 1,
    perSheet: 1,
    approxSize: '100 × 50 mm',
    description: '1 lembar stiker thermal = 1 label (otomatis ganti halaman per label).',
    pageCss: '@media print { @page { size: 100mm 50mm; margin: 2.5mm; } }',
    printGridCls: 'grid-cols-1 gap-0 max-w-[95mm]',
    previewGridCls: 'grid-cols-1 max-w-sm',
    printCardHeightCls: 'h-[45mm] break-after-page',
    barcodeHeight: 42,
    previewBarcodeHeight: 42,
    compact: false,
    isThermal: true,
  },
};

export const LABEL_FORMAT_LIST: LabelFormatMeta[] = [
  LABEL_FORMAT_META['a4-24'],
  LABEL_FORMAT_META['a4-12'],
  LABEL_FORMAT_META['a5-12'],
  LABEL_FORMAT_META['a5-8'],
  LABEL_FORMAT_META['rack-100x50'],
];

export function isValidLabelFormat(raw: string | null | undefined): raw is LabelFormat {
  return Boolean(raw && raw in LABEL_FORMAT_META);
}

export function calculateLabelSheets(
  totalLabels: number,
  format: LabelFormat
): { sheetsNeeded: number; leftoverSlots: number } {
  const meta = LABEL_FORMAT_META[format];
  if (totalLabels <= 0) return { sheetsNeeded: 0, leftoverSlots: 0 };
  const sheetsNeeded = Math.ceil(totalLabels / meta.perSheet);
  const leftoverSlots = sheetsNeeded * meta.perSheet - totalLabels;
  return { sheetsNeeded, leftoverSlots };
}

export function formatRackZoneBadge(zone: string): string {
  const clean = zone.trim().toUpperCase();
  if (!clean) return 'RAK';
  if (/^(RAK|ZONA)\b/.test(clean)) return clean;
  return `ZONA ${clean}`;
}

export function formatRackLabelSubtitle(loc: {
  description?: string | null;
  rack?: string | null;
  bin?: string | null;
}): string {
  const cleanedDesc = (loc.description ?? '')
    .replace(/\s*\(asal:\s*[^)]*\)\s*/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleanedDesc) return cleanedDesc;
  return `Rak ${loc.rack || '—'} · Bin ${loc.bin || '—'}`;
}

