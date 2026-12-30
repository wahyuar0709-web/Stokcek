import type { WarehouseSettings } from '../types/inventory';
import type { RackManifest, RackManifestItem } from '../domain/rackList';
import { formatRackLabelSubtitle, formatRackZoneBadge } from '../domain/labelFormats';
import { formatDateID } from '../domain/dates';
import { formatQty } from '../domain/qty';
import { buildPrintPdfTitle } from './printTitle';
import {
  PdfDocumentBuilder,
  triggerPdfDownload,
  truncatePdfText,
  wrapPdfText,
} from './pdfWriter';

export interface RackListRowSpec {
  key: 'no' | 'sku' | 'name' | 'stock' | 'date' | 'qty' | 'recipient' | 'sign';
  label: string;
  widthMm: number;
  align: 'left' | 'center' | 'right';
}

export const RACK_LIST_EXTRA_BLANK_ROWS = 2;

export function getRackListPdfLayout(paperSize: 'A4' | 'A5') {
  if (paperSize === 'A5') {
    return {
      pageW: 148,
      pageH: 210,
      marginMm: 7,
      rowHeightMm: 8.5,
      headerHeightMm: 20,
      theadHeightMm: 6.5,
      footerReserveMm: 6,
      fontPt: {
        company: 6.5,
        title: 11.5,
        meta: 6.3,
        thead: 5.8,
        no: 6,
        sku: 5.8,
        name: 6.3,
        stock: 6.0,
        footer: 5.8,
      },
      barcodeW: 28,
      barcodeH: 13,
      columns: [
        { key: 'no', label: 'No', widthMm: 7, align: 'center' },
        { key: 'sku', label: 'SKU', widthMm: 25, align: 'left' },
        { key: 'name', label: 'Nama Barang', widthMm: 36, align: 'left' },
        { key: 'stock', label: 'Stok', widthMm: 14, align: 'right' },
        { key: 'date', label: 'Tgl Ambil', widthMm: 16, align: 'center' },
        { key: 'qty', label: 'Qty', widthMm: 9, align: 'center' },
        { key: 'recipient', label: 'Penerima / Mesin', widthMm: 18, align: 'center' },
        { key: 'sign', label: 'Paraf', widthMm: 9, align: 'center' },
      ] as RackListRowSpec[],
    };
  }

  return {
    pageW: 210,
    pageH: 297,
    marginMm: 10,
    rowHeightMm: 10,
    headerHeightMm: 24,
    theadHeightMm: 8,
    footerReserveMm: 8,
    fontPt: {
      company: 8,
      title: 15,
      meta: 8,
      thead: 7.4,
      no: 7.5,
      sku: 7.2,
      name: 7.6,
      stock: 7.5,
      footer: 7,
    },
    barcodeW: 38,
    barcodeH: 16.5,
    columns: [
      { key: 'no', label: 'No', widthMm: 9, align: 'center' },
      { key: 'sku', label: 'SKU', widthMm: 31, align: 'left' },
      { key: 'name', label: 'Nama Barang', widthMm: 56, align: 'left' },
      { key: 'stock', label: 'Stok', widthMm: 18, align: 'right' },
      { key: 'date', label: 'Tgl Ambil', widthMm: 22, align: 'center' },
      { key: 'qty', label: 'Qty', widthMm: 11, align: 'center' },
      { key: 'recipient', label: 'Penerima / Mesin', widthMm: 29, align: 'center' },
      { key: 'sign', label: 'Paraf', widthMm: 14, align: 'center' },
    ] as RackListRowSpec[],
  };
}

export function buildRackListsPdfBlob(params: {
  manifests: RackManifest[];
  settings: WarehouseSettings;
  paperSize: 'A4' | 'A5';
  printedDateISO: string;
}): Blob {
  const { manifests, settings, paperSize, printedDateISO } = params;
  const layout = getRackListPdfLayout(paperSize);
  const pdf = new PdfDocumentBuilder(layout.pageW, layout.pageH);
  const usableW = layout.pageW - layout.marginMm * 2;
  const usableBodyH =
    layout.pageH -
    layout.marginMm * 2 -
    layout.headerHeightMm -
    layout.theadHeightMm -
    layout.footerReserveMm;
  const rowsPerPage = Math.max(6, Math.floor(usableBodyH / layout.rowHeightMm));
  const dateLabel = formatDateID(printedDateISO);

  for (const manifest of manifests) {
    type DisplayEntry = { indexNo: number; item: RackManifestItem | null };
    const entries: DisplayEntry[] = manifest.items.map((item, idx) => ({
      indexNo: idx + 1,
      item,
    }));
    for (let b = 0; b < RACK_LIST_EXTRA_BLANK_ROWS; b++) {
      entries.push({ indexNo: manifest.items.length + b + 1, item: null });
    }

    const totalPagesForRack = Math.max(1, Math.ceil(entries.length / rowsPerPage));
    const zoneBadge = formatRackZoneBadge(manifest.zone);
    const subtitle = formatRackLabelSubtitle(manifest);

    for (let p = 0; p < totalPagesForRack; p++) {
      const pageIndex = pdf.addPage();
      const slice = entries.slice(p * rowsPerPage, (p + 1) * rowsPerPage);
      const topY = layout.marginMm;

      // Header
      pdf.drawTextTop(
        pageIndex,
        settings.companyName.toUpperCase(),
        layout.marginMm,
        topY + (paperSize === 'A5' ? 3 : 3.6),
        'F2',
        layout.fontPt.company
      );
      pdf.drawTextTop(
        pageIndex,
        `DAFTAR ISI RAK: ${manifest.locationCode}`,
        layout.marginMm,
        topY + (paperSize === 'A5' ? 8.2 : 10),
        'F2',
        layout.fontPt.title
      );
      const metaLine = `${zoneBadge} · ${subtitle} · ${manifest.items.length} SKU · Dicetak: ${dateLabel}`;
      pdf.drawTextTop(
        pageIndex,
        truncatePdfText(metaLine, usableW - layout.barcodeW - 4, layout.fontPt.meta, 'F1'),
        layout.marginMm,
        topY + (paperSize === 'A5' ? 12.6 : 15),
        'F1',
        layout.fontPt.meta,
        { gray: 0.25 }
      );
      pdf.drawTextTop(
        pageIndex,
        'Log Ambil Cepat (Model B) — Khusus Sparepart & Slow-Moving',
        layout.marginMm,
        topY + (paperSize === 'A5' ? 16 : 19),
        'F1',
        layout.fontPt.meta - 0.5,
        { gray: 0.35 }
      );

      // Right barcode of the rack/bin code
      pdf.drawBarcodeTop(
        pageIndex,
        manifest.locationCode,
        layout.pageW - layout.marginMm - layout.barcodeW,
        topY + 1,
        layout.barcodeW,
        layout.barcodeH,
        paperSize === 'A5' ? 5.8 : 6.8
      );

      // Header divider
      const headerLineY = topY + layout.headerHeightMm - 2;
      pdf.drawLineTop(pageIndex, layout.marginMm, headerLineY, layout.pageW - layout.marginMm, headerLineY, 1.2, 0);

      // Table Header
      const tableTopY = topY + layout.headerHeightMm;
      let colX = layout.marginMm;
      for (const col of layout.columns) {
        pdf.drawRectTop(pageIndex, colX, tableTopY, col.widthMm, layout.theadHeightMm, {
          fillGray: 0.93,
          strokeGray: 0,
          strokeWidthPt: 0.6,
        });
        const tx =
          col.align === 'center'
            ? colX + col.widthMm / 2
            : col.align === 'right'
              ? colX + col.widthMm - 1.4
              : colX + 1.4;
        pdf.drawTextTop(
          pageIndex,
          col.label,
          tx,
          tableTopY + layout.theadHeightMm * 0.65,
          'F2',
          layout.fontPt.thead,
          { align: col.align }
        );
        colX += col.widthMm;
      }

      // Table Rows
      let rowY = tableTopY + layout.theadHeightMm;
      for (const entry of slice) {
        colX = layout.marginMm;
        for (const col of layout.columns) {
          pdf.drawRectTop(pageIndex, colX, rowY, col.widthMm, layout.rowHeightMm, {
            fillGray: 1,
            strokeGray: 0,
            strokeWidthPt: 0.5,
          });

          if (entry.item) {
            const it = entry.item;
            const centerBaseline = rowY + layout.rowHeightMm * 0.6;
            if (col.key === 'no') {
              pdf.drawTextTop(pageIndex, String(entry.indexNo), colX + col.widthMm / 2, centerBaseline, 'F3', layout.fontPt.no, {
                align: 'center',
                gray: 0.35,
              });
            } else if (col.key === 'sku') {
              pdf.drawTextTop(
                pageIndex,
                truncatePdfText(it.sku, col.widthMm - 2.4, layout.fontPt.sku, 'F4'),
                colX + 1.2,
                centerBaseline,
                'F4',
                layout.fontPt.sku
              );
            } else if (col.key === 'name') {
              const label = it.specification ? `${it.name} — ${it.specification}` : it.name;
              const lines = wrapPdfText(label, col.widthMm - 2.4, layout.fontPt.name, 'F1', 2);
              if (lines.length === 1) {
                pdf.drawTextTop(pageIndex, lines[0], colX + 1.2, centerBaseline, 'F1', layout.fontPt.name);
              } else {
                const lineStep = paperSize === 'A5' ? 2.8 : 3.2;
                const firstBaseline = rowY + layout.rowHeightMm / 2 - 0.5;
                pdf.drawTextTop(pageIndex, lines[0], colX + 1.2, firstBaseline, 'F1', layout.fontPt.name);
                pdf.drawTextTop(pageIndex, lines[1], colX + 1.2, firstBaseline + lineStep, 'F1', layout.fontPt.name, {
                  gray: 0.15,
                });
              }
            } else if (col.key === 'stock') {
              const stockText = `${formatQty(it.qtyInRack)} ${it.unit}`;
              pdf.drawTextTop(
                pageIndex,
                truncatePdfText(stockText, col.widthMm - 2.2, layout.fontPt.stock, 'F4'),
                colX + col.widthMm - 1.1,
                centerBaseline,
                'F4',
                layout.fontPt.stock,
                { align: 'right' }
              );
            }
          } else if (col.key === 'no') {
            pdf.drawTextTop(
              pageIndex,
              String(entry.indexNo),
              colX + col.widthMm / 2,
              rowY + layout.rowHeightMm * 0.6,
              'F3',
              layout.fontPt.no,
              { align: 'center', gray: 0.55 }
            );
          }

          colX += col.widthMm;
        }
        rowY += layout.rowHeightMm;
      }

      // Subtle footer (no SPV signature block)
      const footerY = layout.pageH - layout.marginMm - 1.5;
      pdf.drawTextTop(
        pageIndex,
        'Saat mengambil barang, catat Tgl Ambil, Qty, Penerima/Mesin & Paraf (atau scan barcode rak di atas).',
        layout.marginMm,
        footerY,
        'F1',
        layout.fontPt.footer,
        { gray: 0.35 }
      );
      pdf.drawTextTop(
        pageIndex,
        `Hal. ${p + 1}/${totalPagesForRack}`,
        layout.pageW - layout.marginMm,
        footerY,
        'F3',
        layout.fontPt.footer,
        { align: 'right', gray: 0.35 }
      );
    }
  }

  return pdf.toBlob();
}

export function downloadRackListsPdf(params: {
  manifests: RackManifest[];
  settings: WarehouseSettings;
  paperSize: 'A4' | 'A5';
  printedDateISO: string;
}): string {
  const filename =
    buildPrintPdfTitle(
      {
        kind: 'rack-lists',
        locationCodes: params.manifests.map((m) => m.locationCode),
        paperSize: params.paperSize,
      },
      null
    ) + '.pdf';
  const blob = buildRackListsPdfBlob(params);
  triggerPdfDownload(blob, filename);
  return filename;
}
