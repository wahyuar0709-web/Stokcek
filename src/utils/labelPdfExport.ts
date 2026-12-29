import type {
  InventoryItem,
  WarehouseLocation,
  WarehouseSettings,
} from '../types/inventory';
import { CATEGORY_LABELS } from '../types/inventory';
import { formatQty } from '../domain/qty';
import {
  formatRackLabelSubtitle,
  formatRackZoneBadge,
  LABEL_FORMAT_META,
  type LabelFormat,
  type LabelInfoMode,
} from '../domain/labelFormats';
import { buildPrintPdfTitle } from './printTitle';
import {
  PdfDocumentBuilder,
  triggerPdfDownload,
  truncatePdfText,
  wrapPdfText,
  estimateTextWidthMm,
} from './pdfWriter';

interface LabelPageGeometry {
  pageW: number;
  pageH: number;
  marginX: number;
  marginY: number;
  gapX: number;
  gapY: number;
  cols: number;
  rows: number;
  pad: number;
}

const GEOMETRY_BY_FORMAT: Record<LabelFormat, LabelPageGeometry> = {
  'a4-24': { pageW: 210, pageH: 297, marginX: 8, marginY: 8, gapX: 2, gapY: 2, cols: 3, rows: 8, pad: 2 },
  'a4-12': { pageW: 210, pageH: 297, marginX: 10, marginY: 10, gapX: 3, gapY: 3, cols: 2, rows: 6, pad: 2.8 },
  'a5-12': { pageW: 148, pageH: 210, marginX: 6, marginY: 6, gapX: 2, gapY: 2, cols: 3, rows: 4, pad: 1.8 },
  'a5-8': { pageW: 148, pageH: 210, marginX: 6, marginY: 6, gapX: 2, gapY: 2, cols: 2, rows: 4, pad: 2.5 },
  'rack-100x50': { pageW: 100, pageH: 50, marginX: 2.5, marginY: 2.5, gapX: 0, gapY: 0, cols: 1, rows: 1, pad: 2.8 },
};

function cardRect(geo: LabelPageGeometry, slotIndex: number): { x: number; y: number; w: number; h: number } {
  const usableW = geo.pageW - geo.marginX * 2 - geo.gapX * (geo.cols - 1);
  const usableH = geo.pageH - geo.marginY * 2 - geo.gapY * (geo.rows - 1);
  const w = usableW / geo.cols;
  const h = usableH / geo.rows;
  const col = slotIndex % geo.cols;
  const row = Math.floor(slotIndex / geo.cols);
  return {
    x: geo.marginX + col * (w + geo.gapX),
    y: geo.marginY + row * (h + geo.gapY),
    w,
    h,
  };
}

export function buildSkuLabelsPdfBlob(params: {
  items: InventoryItem[];
  format: LabelFormat;
  copies: number;
  infoMode: LabelInfoMode;
  settings: WarehouseSettings;
}): Blob {
  const { items, format, copies, infoMode, settings } = params;
  const meta = LABEL_FORMAT_META[format];
  const geo = GEOMETRY_BY_FORMAT[format];
  const isNarrowA5 = format === 'a5-12';
  const pdf = new PdfDocumentBuilder(geo.pageW, geo.pageH);

  const expanded: InventoryItem[] = [];
  for (const it of items) {
    for (let c = 0; c < copies; c++) expanded.push(it);
  }

  const perPage = geo.cols * geo.rows;
  const headerFontPt = isNarrowA5 ? 5.6 : meta.compact ? 6.4 : 7.2;
  const titleFontPt = isNarrowA5 ? 6.8 : meta.compact ? 7.8 : 9.4;
  const metaFontPt = isNarrowA5 ? 5.6 : meta.compact ? 6.2 : 7.2;
  const skuLabelPt = isNarrowA5 ? 6.0 : meta.compact ? 6.6 : 7.8;

  let pageIndex = -1;
  expanded.forEach((it, idx) => {
    const slot = idx % perPage;
    if (slot === 0) pageIndex = pdf.addPage();
    const rect = cardRect(geo, slot);
    const innerX = rect.x + geo.pad;
    const innerW = rect.w - geo.pad * 2;

    // Card border
    pdf.drawRectTop(pageIndex, rect.x, rect.y, rect.w, rect.h, {
      strokeWidthPt: 0.7,
      strokeGray: 0,
      fillGray: 1,
    });

    // Header row: Company name | Default location code
    const locText = it.defaultLocationCode || '-';
    const locW = estimateTextWidthMm(locText, headerFontPt, 'F4') + 1.5;
    const headerBaseline = rect.y + geo.pad + 2.2;
    pdf.drawTextTop(
      pageIndex,
      truncatePdfText(settings.companyName.toUpperCase(), innerW - locW, headerFontPt, 'F2'),
      innerX,
      headerBaseline,
      'F2',
      headerFontPt
    );
    pdf.drawTextTop(pageIndex, locText, rect.x + rect.w - geo.pad, headerBaseline, 'F4', headerFontPt, {
      align: 'right',
    });

    // Divider line
    const lineY = headerBaseline + 1.1;
    pdf.drawLineTop(pageIndex, innerX, lineY, innerX + innerW, lineY, 0.6, 0);

    // Item name (up to 2 lines)
    const nameLines = wrapPdfText(it.name, innerW, titleFontPt, 'F2', 2);
    const lineStepMm = isNarrowA5 ? 2.8 : meta.compact ? 3.2 : 3.9;
    let cursorY = lineY + (isNarrowA5 ? 2.8 : 3.2);
    for (const line of nameLines) {
      pdf.drawTextTop(pageIndex, line, innerX, cursorY, 'F2', titleFontPt);
      cursorY += lineStepMm;
    }

    // Category + stock / min-max info
    const infoText =
      infoMode === 'stock'
        ? `${CATEGORY_LABELS[it.category]} · Stok ${formatQty(it.currentStock)} ${it.unit}`
        : `${CATEGORY_LABELS[it.category]} · Min ${formatQty(it.minStock)} / Max ${formatQty(it.maxStock)} ${it.unit}`;
    pdf.drawTextTop(
      pageIndex,
      truncatePdfText(infoText, innerW, metaFontPt, 'F3'),
      innerX,
      cursorY - 0.3,
      'F3',
      metaFontPt,
      { gray: 0.25 }
    );

    // Barcode anchored at bottom of card
    const barcodeTop = Math.max(cursorY + 1.0, rect.y + rect.h - geo.pad - (isNarrowA5 ? 16 : meta.compact ? 12.5 : 18));
    const barcodeH = Math.max(8, rect.y + rect.h - geo.pad - barcodeTop);
    pdf.drawBarcodeTop(pageIndex, it.sku, innerX, barcodeTop, innerW, barcodeH, skuLabelPt);
  });

  return pdf.toBlob();
}

export function buildRackLabelsPdfBlob(params: {
  locations: WarehouseLocation[];
  format: LabelFormat;
  copies: number;
  settings: WarehouseSettings;
}): Blob {
  const { locations, format, copies, settings } = params;
  const meta = LABEL_FORMAT_META[format];
  const geo = GEOMETRY_BY_FORMAT[format];
  const isNarrowA5 = format === 'a5-12';
  const pdf = new PdfDocumentBuilder(geo.pageW, geo.pageH);

  const expanded: WarehouseLocation[] = [];
  for (const loc of locations) {
    for (let c = 0; c < copies; c++) expanded.push(loc);
  }

  const perPage = geo.cols * geo.rows;
  const headerFontPt = isNarrowA5 ? 5.6 : meta.compact ? 6.4 : 7.4;
  const baseCodeFontPt = isNarrowA5 ? 22 : format === 'a4-24' ? 22 : meta.isThermal ? 42 : 36;
  const descFontPt = isNarrowA5 ? 6.8 : meta.compact ? 7.6 : 9.2;

  let pageIndex = -1;
  expanded.forEach((loc, idx) => {
    const slot = idx % perPage;
    if (slot === 0) pageIndex = pdf.addPage();
    const rect = cardRect(geo, slot);
    const innerX = rect.x + geo.pad;
    const innerW = rect.w - geo.pad * 2;
    const centerX = rect.x + rect.w / 2;

    pdf.drawRectTop(pageIndex, rect.x, rect.y, rect.w, rect.h, {
      strokeWidthPt: 1.0,
      strokeGray: 0,
      fillGray: 1,
    });

    const zoneText = formatRackZoneBadge(loc.zone);
    const zoneW = estimateTextWidthMm(zoneText, headerFontPt, 'F4') + 1.5;
    const headerBaseline = rect.y + geo.pad + 2.2;
    pdf.drawTextTop(
      pageIndex,
      truncatePdfText(settings.companyName.toUpperCase(), innerW - zoneW, headerFontPt, 'F2'),
      innerX,
      headerBaseline,
      'F2',
      headerFontPt
    );
    pdf.drawTextTop(pageIndex, zoneText, rect.x + rect.w - geo.pad, headerBaseline, 'F4', headerFontPt, {
      align: 'right',
    });

    const lineY = headerBaseline + 1.1;
    pdf.drawLineTop(pageIndex, innerX, lineY, innerX + innerW, lineY, 0.7, 0);

    // Auto-fit giant centered rack location code so long codes never clip
    let codeFontPt = baseCodeFontPt;
    while (codeFontPt > 12 && estimateTextWidthMm(loc.code, codeFontPt, 'F4') > innerW - 2) {
      codeFontPt -= 1;
    }
    const codeHeightMm = (codeFontPt * 0.72) / 2.83464567;
    const barcodeReserveMm = isNarrowA5 ? 15 : format === 'a4-24' ? 11.5 : 15;
    const descReserveMm = (descFontPt * 1.4) / 2.83464567;
    const freeBandMm = rect.y + rect.h - geo.pad - barcodeReserveMm - lineY;
    const blockH = codeHeightMm + 1.6 + descReserveMm;
    const blockTop = lineY + Math.max(1.5, (freeBandMm - blockH) / 2);

    const codeBaseline = blockTop + codeHeightMm;
    pdf.drawTextTop(pageIndex, loc.code, centerX, codeBaseline, 'F4', codeFontPt, {
      align: 'center',
      gray: 0,
    });

    const subtitle = formatRackLabelSubtitle(loc);
    const descBaseline = codeBaseline + (isNarrowA5 ? 3.0 : format === 'a4-24' ? 3.1 : 3.9);
    pdf.drawTextTop(
      pageIndex,
      truncatePdfText(subtitle, innerW, descFontPt, 'F2'),
      centerX,
      descBaseline,
      'F2',
      descFontPt,
      { align: 'center', gray: 0.08 }
    );

    const barcodeTop = Math.max(descBaseline + 1.4, rect.y + rect.h - geo.pad - barcodeReserveMm);
    const barcodeH = Math.max(8, rect.y + rect.h - geo.pad - barcodeTop);
    pdf.drawBarcodeTop(pageIndex, loc.code, innerX, barcodeTop, innerW, barcodeH, 0);
  });

  return pdf.toBlob();
}

export function downloadSkuLabelsPdf(params: {
  items: InventoryItem[];
  format: LabelFormat;
  copies: number;
  infoMode: LabelInfoMode;
  settings: WarehouseSettings;
}): string {
  const filename =
    buildPrintPdfTitle(
      {
        kind: 'labels',
        itemIds: params.items.map((i) => i.id),
        format: params.format,
        copies: params.copies,
        infoMode: params.infoMode,
      },
      { items: params.items, purchaseRequests: [] }
    ) + '.pdf';
  const blob = buildSkuLabelsPdfBlob(params);
  triggerPdfDownload(blob, filename);
  return filename;
}

export function downloadRackLabelsPdf(params: {
  locations: WarehouseLocation[];
  format: LabelFormat;
  copies: number;
  settings: WarehouseSettings;
}): string {
  const filename =
    buildPrintPdfTitle(
      {
        kind: 'rack-labels',
        locationCodes: params.locations.map((l) => l.code),
        format: params.format,
        copies: params.copies,
      },
      null
    ) + '.pdf';
  const blob = buildRackLabelsPdfBlob(params);
  triggerPdfDownload(blob, filename);
  return filename;
}
