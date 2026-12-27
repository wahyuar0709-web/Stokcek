import { getDateKeyWIB, getTodayWIB } from '../domain/dates';
import { addQty, roundQty, subQty } from '../domain/qty';
import type { InventoryItem, InventoryTransaction } from '../types/inventory';
import {
  buildXlsxBlob,
  buildXlsxBytes,
  cellRef,
  colIndexToLetters,
  type XlsxCell,
  type XlsxSheet,
} from '../utils/xlsxWriter';
import { mapTransaction, type TransactionRow } from './mappers';
import { getSupabaseClient } from './supabase';

export type InventoryExcelTab = 'Spare Part' | 'Tools' | 'Indirect' | 'Consumable';

export const INVENTORY_EXCEL_TABS: InventoryExcelTab[] = [
  'Spare Part',
  'Tools',
  'Indirect',
  'Consumable',
];

const TAB_COLORS: Record<InventoryExcelTab | 'Ringkasan', string> = {
  Ringkasan: '0F2744',
  'Spare Part': '0F4C81',
  Tools: '0D6E6E',
  Indirect: '5B4B8A',
  Consumable: 'B45309',
};

const CHUNK_SIZE = 500;

export interface LegacyNotesMeta {
  oldCode: string;
  noDaftarBc: string;
  invoice: string;
  statusBc: string;
  tglLama: string;
  sourceTab: string;
  bcFlag: string;
  auditNotes: string;
}

export interface InventoryExcelBuildParams {
  items: InventoryItem[];
  transactions: InventoryTransaction[];
  companyName: string;
  exportedAt?: Date;
}

export interface InventoryExcelStats {
  counts: Record<InventoryExcelTab, number>;
  outDateCols: Record<InventoryExcelTab, number>;
  totalItems: number;
  totalTransactions: number;
  totalQtyIn: number;
  totalQtyOut: number;
  totalAdjustment: number;
  totalEndingFormula: number;
  totalSystemStock: number;
  reconciliationDiff: number;
}

export interface InventoryExcelBuildResult {
  sheets: XlsxSheet[];
  stats: InventoryExcelStats;
}

function cleanSegment(val: string): string {
  return val.replace(/\s+/g, ' ').trim();
}

export function formatDateDDMMYYYY(isoDate: string): string {
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return isoDate;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

export function formatTimestampWIB(date: Date): string {
  return (
    new Intl.DateTimeFormat('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Asia/Jakarta',
      hour12: false,
    }).format(date) + ' WIB'
  );
}

/** Ekstrak metadata legacy BC / Invoice / Sumber tab dari catatan item hasil migrasi. */
export function parseLegacyNotesMeta(notes?: string): LegacyNotesMeta {
  const empty: LegacyNotesMeta = {
    oldCode: '',
    noDaftarBc: '',
    invoice: '',
    statusBc: '',
    tglLama: '',
    sourceTab: '',
    bcFlag: '',
    auditNotes: '',
  };
  if (!notes || !notes.trim()) return empty;

  const segments = notes
    .split('|')
    .map((s) => cleanSegment(s))
    .filter(Boolean);

  const rest: string[] = [];
  for (const seg of segments) {
    const oldCodeM = seg.match(/^(?:Kode Lama\/BC|Kode BC)\s*:\s*(.+)$/i);
    if (oldCodeM) {
      empty.oldCode = cleanSegment(oldCodeM[1]);
      continue;
    }
    const noBcM = seg.match(/^No\.?\s*Daftar\s*BC\s*:\s*(.+)$/i);
    if (noBcM) {
      empty.noDaftarBc = cleanSegment(noBcM[1]);
      continue;
    }
    const invM = seg.match(/^Invoice\s*:\s*(.+)$/i);
    if (invM) {
      empty.invoice = cleanSegment(invM[1]);
      continue;
    }
    const statusM = seg.match(/^Status\s*BC\s*:\s*(.+)$/i);
    if (statusM) {
      empty.statusBc = cleanSegment(statusM[1]);
      continue;
    }
    const tglM = seg.match(/^Tgl\s*Lama(?:\s*\([^)]*\))?\s*:\s*(.+)$/i);
    if (tglM) {
      empty.tglLama = cleanSegment(tglM[1]);
      continue;
    }
    const srcM = seg.match(/^Sumber\s*tab\s*:\s*(.+)$/i);
    if (srcM) {
      empty.sourceTab = cleanSegment(srcM[1]).toUpperCase();
      continue;
    }
    rest.push(seg);
  }

  if (empty.statusBc) {
    if (/tidak ada di bc|non[\s-]?bc/i.test(empty.statusBc)) {
      empty.bcFlag = 'Non BC';
    } else if (/ada di bc|baru dari bc|sinkron/i.test(empty.statusBc)) {
      empty.bcFlag = 'BC';
    }
  } else if (empty.oldCode || empty.noDaftarBc) {
    empty.bcFlag = 'BC';
  } else if (empty.sourceTab === 'INDIRECT' || empty.sourceTab === 'CONSUMABLE') {
    empty.bcFlag = 'Non BC';
  } else if (empty.sourceTab === 'SPARE' || empty.sourceTab === 'TOOLS') {
    empty.bcFlag = 'Non BC';
  }

  empty.auditNotes = rest.join(' | ');
  return empty;
}

/** Klasifikasikan item ke 1 dari 4 tab Inventory Record migrasi lama. */
export function classifyInventoryRecordTab(item: InventoryItem): InventoryExcelTab {
  const meta = parseLegacyNotesMeta(item.notes);
  if (meta.sourceTab === 'SPARE') return 'Spare Part';
  if (meta.sourceTab === 'TOOLS') return 'Tools';
  if (meta.sourceTab === 'INDIRECT') return 'Indirect';
  if (meta.sourceTab === 'CONSUMABLE') return 'Consumable';

  const sub = (item.subCategory || '').toLowerCase();
  if (sub.includes('tools') || sub.includes('cutting')) return 'Tools';
  if (sub.includes('spare')) return 'Spare Part';
  if (sub.includes('consumable')) return 'Consumable';
  if (sub.includes('indirect')) return 'Indirect';

  if (item.category === 'spare_part') return 'Spare Part';
  if (item.category === 'raw_material') return 'Consumable';
  return 'Indirect';
}

interface ItemLedgerAgg {
  qtyIn: number;
  adjNet: number;
  totalOut: number;
  outByDate: Map<string, number>;
  firstInDate: string | null;
  latestInRef: string;
  latestOutUser: string;
  latestOutTime: string;
  txOldCode: string;
  txNoDaftarBc: string;
}

function getOrCreateAgg(map: Map<string, ItemLedgerAgg>, itemId: string): ItemLedgerAgg {
  let agg = map.get(itemId);
  if (!agg) {
    agg = {
      qtyIn: 0,
      adjNet: 0,
      totalOut: 0,
      outByDate: new Map<string, number>(),
      firstInDate: null,
      latestInRef: '',
      latestOutUser: '',
      latestOutTime: '',
      txOldCode: '',
      txNoDaftarBc: '',
    };
    map.set(itemId, agg);
  }
  return agg;
}

function hasBcColumns(tab: InventoryExcelTab): boolean {
  return tab === 'Spare Part' || tab === 'Tools';
}

function getLeftHeaders(tab: InventoryExcelTab): string[] {
  if (tab === 'Spare Part') {
    return [
      'No.',
      'Material code',
      'Kode Lama (BC)',
      'Material name',
      'Material specification',
      'User',
      'BC/Non BC',
      'Vendor',
      'Invoice No.',
      'Indate',
      'RAK',
      'QTY In',
      'UNIT',
    ];
  }
  if (tab === 'Tools') {
    return [
      'No.',
      'Material code',
      'Kode Lama (BC)',
      'Material name',
      'Material specification',
      'User',
      'BC/Non BC',
      'Vendor',
      'No. invoice',
      'Received Date',
      'RAK',
      'Qty In',
      'Unit',
    ];
  }
  if (tab === 'Indirect') {
    return [
      'No.',
      'Material code',
      'Material name',
      'Material Specification',
      'User',
      'BC/Non BC',
      'Vendor',
      'Nomor PO / packing List',
      'Received Date',
      'Rak',
      'Qty In',
      'Unit',
    ];
  }
  return [
    'No',
    'Material code',
    'Material name',
    'Material Specification',
    'User',
    'BC/Non BC',
    'Vendor',
    'Nomor PO / packing List',
    'Received Date',
    'RAK',
    'Qty In',
    'Unit',
  ];
}

function buildTabWidths(tab: InventoryExcelTab, outDatesCount: number): number[] {
  const withBc = hasBcColumns(tab);
  const left = withBc
    ? [6, 18, 16, 34, 28, 16, 10, 28, 22, 13, 13, 11, 8]
    : [6, 18, 34, 28, 16, 10, 28, 22, 13, 13, 11, 8];
  const dates = Array.from({ length: outDatesCount }, () => 11.5);
  const trailing = withBc ? [12, 13, 24, 16, 16, 42] : [12, 13, 42];
  return [...left, ...dates, ...trailing];
}

function estimateRowHeight(header: string): number {
  return header.length > 18 ? 36 : 30;
}

function quoteSheetName(name: string): string {
  return `'${name.replace(/'/g, "''")}'`;
}

/** Bangun workbook Inventory Record (Ringkasan + 4 tab legacy + formula hidup). */
export function buildInventoryRecordWorkbook(
  params: InventoryExcelBuildParams
): InventoryExcelBuildResult {
  const exportedAt = params.exportedAt ?? new Date();
  const itemIds = new Set(params.items.map((it) => it.id));

  // Kelompokkan item per tab sesuai urutan migrasi
  const itemsByTab: Record<InventoryExcelTab, InventoryItem[]> = {
    'Spare Part': [],
    Tools: [],
    Indirect: [],
    Consumable: [],
  };

  const itemTabMap = new Map<string, InventoryExcelTab>();
  for (const item of params.items) {
    const tab = classifyInventoryRecordTab(item);
    itemsByTab[tab].push(item);
    itemTabMap.set(item.id, tab);
  }

  for (const tab of INVENTORY_EXCEL_TABS) {
    itemsByTab[tab].sort((a, b) => a.sku.localeCompare(b.sku, 'id-ID'));
  }

  // Agregasi transaksi hanya untuk item yang diekspor
  const aggByItem = new Map<string, ItemLedgerAgg>();
  const outDatesByTab: Record<InventoryExcelTab, Set<string>> = {
    'Spare Part': new Set<string>(),
    Tools: new Set<string>(),
    Indirect: new Set<string>(),
    Consumable: new Set<string>(),
  };

  let usedTxCount = 0;
  for (const tx of params.transactions) {
    if (!itemIds.has(tx.itemId)) continue;
    const tab = itemTabMap.get(tx.itemId);
    if (!tab) continue;
    usedTxCount += 1;

    const agg = getOrCreateAgg(aggByItem, tx.itemId);
    const txDateISO = getDateKeyWIB(tx.createdAt);

    if (tx.notes) {
      const txMeta = parseLegacyNotesMeta(tx.notes);
      if (!agg.txOldCode && txMeta.oldCode) agg.txOldCode = txMeta.oldCode;
      if (!agg.txNoDaftarBc && txMeta.noDaftarBc) agg.txNoDaftarBc = txMeta.noDaftarBc;
    }

    if (tx.type === 'IN') {
      const mag = Math.abs(roundQty(tx.signedDelta || tx.qty));
      agg.qtyIn = addQty(agg.qtyIn, mag);
      if (!agg.firstInDate || txDateISO < agg.firstInDate) {
        agg.firstInDate = txDateISO;
      }
      if (tx.referenceDoc && tx.referenceDoc.trim()) {
        agg.latestInRef = tx.referenceDoc.trim();
      }
    } else if (tx.type === 'OUT') {
      const mag = Math.abs(roundQty(tx.signedDelta || tx.qty));
      if (mag > 0) {
        agg.totalOut = addQty(agg.totalOut, mag);
        agg.outByDate.set(txDateISO, addQty(agg.outByDate.get(txDateISO) ?? 0, mag));
        outDatesByTab[tab].add(txDateISO);
      }
      if (tx.counterparty && tx.counterparty.trim() && tx.createdAt >= agg.latestOutTime) {
        agg.latestOutTime = tx.createdAt;
        agg.latestOutUser = tx.counterparty.trim();
      }
    } else if (tx.type === 'ADJUST') {
      agg.adjNet = addQty(agg.adjNet, roundQty(tx.signedDelta));
    }
  }

  interface TabSummaryMeta {
    tab: InventoryExcelTab;
    skuCount: number;
    outDatesCount: number;
    totalRowNum: number;
    qtyInColIdx: number;
    firstOutColIdx: number;
    lastOutColIdx: number;
    adjColIdx: number;
    endColIdx: number;
    totalQtyIn: number;
    totalQtyOut: number;
    totalAdj: number;
    totalEndingFormula: number;
    totalSystemStock: number;
  }

  const dataSheets: XlsxSheet[] = [];
  const summaryMetas: TabSummaryMeta[] = [];

  for (const tab of INVENTORY_EXCEL_TABS) {
    const tabItems = itemsByTab[tab];
    const sortedOutDates = Array.from(outDatesByTab[tab]).sort();
    const withBc = hasBcColumns(tab);
    const leftHeaders = getLeftHeaders(tab);
    const qtyInColIdx = withBc ? 11 : 10;
    const firstOutColIdx = leftHeaders.length;
    const lastOutColIdx = firstOutColIdx + sortedOutDates.length - 1;
    const adjColIdx = firstOutColIdx + sortedOutDates.length;
    const endColIdx = adjColIdx + 1;

    const endingHeader = tab === 'Indirect' ? 'STOK AKHIR' : 'Stok Akhir';
    const trailingHeaders = withBc
      ? ['Penyesuaian', endingHeader, 'Status BC', 'No Daftar BC', 'Tgl Lama (Jika Beda)', 'Catatan Audit']
      : ['Penyesuaian', endingHeader, 'Catatan Audit'];

    const headerRow: XlsxCell[] = [
      ...leftHeaders.map((h) => ({ v: h, s: 1 })),
      ...sortedOutDates.map((iso) => ({ v: formatDateDDMMYYYY(iso), s: 2 })),
      ...trailingHeaders.map((h) => ({ v: h, s: 1 })),
    ];

    const rows: XlsxCell[][] = [headerRow];
    const outColTotals = new Array<number>(sortedOutDates.length).fill(0);
    let tabTotalIn = 0;
    let tabTotalOut = 0;
    let tabTotalAdj = 0;
    let tabTotalEndFormula = 0;
    let tabTotalSystem = 0;

    for (let i = 0; i < tabItems.length; i += 1) {
      const item = tabItems[i];
      const agg = aggByItem.get(item.id);
      const meta = parseLegacyNotesMeta(item.notes);
      const zebra = i % 2 === 1;
      const textStyle = zebra ? 4 : 0;
      const centerStyle = zebra ? 11 : 10;
      const numStyle = zebra ? 5 : 3;
      const rowNum = i + 2;

      const qtyIn = agg ? agg.qtyIn : 0;
      const adjNet = agg ? agg.adjNet : 0;
      const itemOut = agg ? agg.totalOut : 0;
      const endFormulaVal = addQty(subQty(qtyIn, itemOut), adjNet);

      tabTotalIn = addQty(tabTotalIn, qtyIn);
      tabTotalOut = addQty(tabTotalOut, itemOut);
      tabTotalAdj = addQty(tabTotalAdj, adjNet);
      tabTotalEndFormula = addQty(tabTotalEndFormula, endFormulaVal);
      tabTotalSystem = addQty(tabTotalSystem, roundQty(item.currentStock));

      const receivedDateStr = agg?.firstInDate
        ? formatDateDDMMYYYY(agg.firstInDate)
        : item.lastInAt
          ? formatDateDDMMYYYY(getDateKeyWIB(item.lastInAt))
          : '';
      const userCol = agg?.latestOutUser || item.machineRef || '';
      const invoiceCol = meta.invoice || agg?.latestInRef || '';
      const oldCodeCol = meta.oldCode || agg?.txOldCode || '';
      const noDaftarBcCol = meta.noDaftarBc || agg?.txNoDaftarBc || '';
      const auditCol = meta.auditNotes;

      const row: XlsxCell[] = [
        { v: i + 1, s: centerStyle },
        { v: item.sku, s: textStyle },
      ];
      if (withBc) {
        row.push({ v: oldCodeCol, s: textStyle });
      }
      row.push(
        { v: item.name, s: textStyle },
        { v: item.specification ?? '', s: textStyle },
        { v: userCol, s: textStyle },
        { v: meta.bcFlag, s: centerStyle },
        { v: item.supplierName ?? '', s: textStyle },
        { v: invoiceCol, s: textStyle },
        { v: receivedDateStr, s: centerStyle },
        { v: item.defaultLocationCode, s: centerStyle },
        { v: qtyIn, s: numStyle },
        { v: item.unit, s: centerStyle }
      );

      for (let d = 0; d < sortedOutDates.length; d += 1) {
        const q = agg?.outByDate.get(sortedOutDates[d]) ?? 0;
        if (q > 0) {
          outColTotals[d] = addQty(outColTotals[d], q);
          row.push({ v: q, s: numStyle });
        } else {
          row.push(null);
        }
      }

      row.push({ v: adjNet !== 0 ? adjNet : 0, s: numStyle });

      const inRef = cellRef(rowNum, qtyInColIdx);
      const adjRef = cellRef(rowNum, adjColIdx);
      const endFormula =
        sortedOutDates.length > 0
          ? `${inRef}-SUM(${cellRef(rowNum, firstOutColIdx)}:${cellRef(rowNum, lastOutColIdx)})+${adjRef}`
          : `${inRef}+${adjRef}`;

      const endStyle = endFormulaVal < 0 ? 15 : 12;
      row.push({ f: endFormula, v: endFormulaVal, s: endStyle });

      if (withBc) {
        row.push(
          { v: meta.statusBc, s: textStyle },
          { v: noDaftarBcCol, s: textStyle },
          { v: meta.tglLama, s: centerStyle },
          { v: auditCol, s: textStyle }
        );
      } else {
        row.push({ v: auditCol, s: textStyle });
      }

      rows.push(row);
    }

    // Baris TOTAL menggunakan rumus SUM hidup
    const totalRowNum = tabItems.length + 2;
    const totalColCount = headerRow.length;
    const totalRow: XlsxCell[] = Array.from({ length: totalColCount }, (_, c) => {
      if (c === 1) return { v: `TOTAL (${tabItems.length} SKU)`, s: 6 };
      return { s: 6 };
    });

    if (tabItems.length > 0) {
      const firstDataRow = 2;
      const lastDataRow = tabItems.length + 1;
      const sumFormula = (colIdx: number) => {
        const L = colIndexToLetters(colIdx);
        return `SUM(${L}${firstDataRow}:${L}${lastDataRow})`;
      };

      totalRow[qtyInColIdx] = { f: sumFormula(qtyInColIdx), v: tabTotalIn, s: 7 };
      for (let d = 0; d < sortedOutDates.length; d += 1) {
        const colIdx = firstOutColIdx + d;
        totalRow[colIdx] = { f: sumFormula(colIdx), v: outColTotals[d], s: 7 };
      }
      totalRow[adjColIdx] = { f: sumFormula(adjColIdx), v: tabTotalAdj, s: 7 };
      totalRow[endColIdx] = { f: sumFormula(endColIdx), v: tabTotalEndFormula, s: 7 };
    } else {
      totalRow[qtyInColIdx] = { v: 0, s: 7 };
      totalRow[adjColIdx] = { v: 0, s: 7 };
      totalRow[endColIdx] = { v: 0, s: 7 };
    }
    rows.push(totalRow);

    const lastColLetter = colIndexToLetters(totalColCount - 1);
    const maxHeaderHeight = Math.max(...headerRow.map((h) => estimateRowHeight(String((h as { v?: string })?.v ?? ''))));

    dataSheets.push({
      name: tab,
      rows,
      colWidths: buildTabWidths(tab, sortedOutDates.length),
      rowHeights: { 1: maxHeaderHeight },
      freezeRows: 1,
      freezeCols: withBc ? 4 : 3,
      autoFilterRange: tabItems.length > 0 ? `A1:${lastColLetter}${tabItems.length + 1}` : undefined,
      tabColor: TAB_COLORS[tab],
    });

    summaryMetas.push({
      tab,
      skuCount: tabItems.length,
      outDatesCount: sortedOutDates.length,
      totalRowNum,
      qtyInColIdx,
      firstOutColIdx,
      lastOutColIdx,
      adjColIdx,
      endColIdx,
      totalQtyIn: tabTotalIn,
      totalQtyOut: tabTotalOut,
      totalAdj: tabTotalAdj,
      totalEndingFormula: tabTotalEndFormula,
      totalSystemStock: tabTotalSystem,
    });
  }

  // Hitung total agregat untuk statistik return value
  const counts: Record<InventoryExcelTab, number> = {
    'Spare Part': 0,
    Tools: 0,
    Indirect: 0,
    Consumable: 0,
  };
  const outDateCols: Record<InventoryExcelTab, number> = {
    'Spare Part': 0,
    Tools: 0,
    Indirect: 0,
    Consumable: 0,
  };

  let grandIn = 0;
  let grandOut = 0;
  let grandAdj = 0;
  let grandEnd = 0;
  let grandSys = 0;
  for (const m of summaryMetas) {
    counts[m.tab] = m.skuCount;
    outDateCols[m.tab] = m.outDatesCount;
    grandIn = addQty(grandIn, m.totalQtyIn);
    grandOut = addQty(grandOut, m.totalQtyOut);
    grandAdj = addQty(grandAdj, m.totalAdj);
    grandEnd = addQty(grandEnd, m.totalEndingFormula);
    grandSys = addQty(grandSys, m.totalSystemStock);
  }
  const grandDiff = subQty(grandSys, grandEnd);

  // Sheet Ringkasan (sheet pertama)
  const summaryRows: XlsxCell[][] = [
    [{ v: `INVENTORY RECORD — ${params.companyName || 'PT Rayard Deli Indonesia'}`, s: 8 }],
    [
      {
        v: `Diekspor pada ${formatTimestampWIB(exportedAt)} | Format kompatibel migrasi database (Spare Part, Tools, Indirect, Consumable) | Transaksi teragregasi: ${usedTxCount}`,
        s: 9,
      },
    ],
    [],
    [
      { v: 'Tab Kategori', s: 1 },
      { v: 'Jumlah SKU', s: 1 },
      { v: 'Total Qty In', s: 1 },
      { v: 'Total Qty Out', s: 1 },
      { v: 'Penyesuaian (Opname)', s: 1 },
      { v: 'Stok Akhir (Rumus)', s: 1 },
      { v: 'Stok Sistem', s: 1 },
      { v: 'Selisih Rekonsiliasi', s: 1 },
      { v: 'Kolom Tgl OUT', s: 1 },
    ],
  ];

  for (let i = 0; i < summaryMetas.length; i += 1) {
    const m = summaryMetas[i];
    const r = 5 + i;
    const qs = quoteSheetName(m.tab);
    const inRef = `${qs}!${cellRef(m.totalRowNum, m.qtyInColIdx)}`;
    const adjRef = `${qs}!${cellRef(m.totalRowNum, m.adjColIdx)}`;
    const endRef = `${qs}!${cellRef(m.totalRowNum, m.endColIdx)}`;
    const outFormula =
      m.outDatesCount > 0 && m.skuCount > 0
        ? `SUM(${qs}!${cellRef(m.totalRowNum, m.firstOutColIdx)}:${cellRef(m.totalRowNum, m.lastOutColIdx)})`
        : undefined;
    const diff = subQty(m.totalSystemStock, m.totalEndingFormula);

    summaryRows.push([
      { v: m.tab, s: 13 },
      { v: m.skuCount, s: i % 2 === 1 ? 5 : 3 },
      { f: inRef, v: m.totalQtyIn, s: i % 2 === 1 ? 5 : 3 },
      outFormula
        ? { f: outFormula, v: m.totalQtyOut, s: i % 2 === 1 ? 5 : 3 }
        : { v: 0, s: i % 2 === 1 ? 5 : 3 },
      { f: adjRef, v: m.totalAdj, s: i % 2 === 1 ? 5 : 3 },
      { f: endRef, v: m.totalEndingFormula, s: 12 },
      { v: m.totalSystemStock, s: i % 2 === 1 ? 5 : 3 },
      { f: `G${r}-F${r}`, v: diff, s: Math.abs(diff) > 0.0005 ? 15 : i % 2 === 1 ? 5 : 3 },
      { v: m.outDatesCount, s: i % 2 === 1 ? 5 : 3 },
    ]);
  }

  summaryRows.push([
    { v: 'GRAND TOTAL', s: 6 },
    { f: 'SUM(B5:B8)', v: params.items.length, s: 7 },
    { f: 'SUM(C5:C8)', v: grandIn, s: 7 },
    { f: 'SUM(D5:D8)', v: grandOut, s: 7 },
    { f: 'SUM(E5:E8)', v: grandAdj, s: 7 },
    { f: 'SUM(F5:F8)', v: grandEnd, s: 7 },
    { f: 'SUM(G5:G8)', v: grandSys, s: 7 },
    { f: 'SUM(H5:H8)', v: grandDiff, s: Math.abs(grandDiff) > 0.0005 ? 15 : 7 },
    { f: 'SUM(I5:I8)', v: summaryMetas.reduce((s, m) => s + m.outDatesCount, 0), s: 7 },
  ]);

  summaryRows.push(
    [],
    [{ v: 'Catatan Format & Audit', s: 13 }],
    [{ v: '1. Pengelompokan tab mengikuti tag "Sumber tab" pada catatan migrasi (SPARE / TOOLS / INDIRECT / CONSUMABLE), lalu subkategori barang.', s: 0 }],
    [{ v: '2. Kolom tanggal pengeluaran (DD/MM/YYYY) dikelompokkan per zona waktu Asia/Jakarta (WIB) dan disusun berurutan secara kronologis.', s: 0 }],
    [{ v: '3. Kolom Stok Akhir memakai rumus Excel hidup: =QTY In - SUM(semua kolom tanggal OUT) + Penyesuaian (Stock Opname / ADJUST).', s: 0 }],
    [{ v: '4. Mutasi TRANSFER antar rak dan QUARANTINE tidak mengubah total saldo barang sehingga tidak mengurangi Qty In/Out.', s: 0 }],
    [{ v: '5. Kolom Selisih Rekonsiliasi membandingkan saldo sistem saat ekspor dengan hasil perhitungan buku besar transaksi.', s: 0 }],
    [{ v: '6. Ekspor ini tidak menyertakan kolom harga satuan maupun estimasi biaya.', s: 0 }]
  );

  const summarySheet: XlsxSheet = {
    name: 'Ringkasan',
    rows: summaryRows,
    colWidths: [20, 13, 15, 15, 20, 18, 15, 20, 15],
    rowHeights: { 1: 28, 2: 20, 4: 30 },
    merges: ['A1:I1', 'A2:I2', 'A11:I11', 'A12:I12', 'A13:I13', 'A14:I14', 'A15:I15', 'A16:I16', 'A17:I17'],
    tabColor: TAB_COLORS.Ringkasan,
  };

  return {
    sheets: [summarySheet, ...dataSheets],
    stats: {
      counts,
      outDateCols,
      totalItems: params.items.length,
      totalTransactions: usedTxCount,
      totalQtyIn: grandIn,
      totalQtyOut: grandOut,
      totalAdjustment: grandAdj,
      totalEndingFormula: grandEnd,
      totalSystemStock: grandSys,
      reconciliationDiff: grandDiff,
    },
  };
}

/** Ambil seluruh riwayat transaksi dari Supabase dalam potongan 500 baris. */
export async function fetchAllTransactionsForExport(): Promise<InventoryTransaction[]> {
  const supabase = getSupabaseClient();
  const rows: TransactionRow[] = [];
  let from = 0;

  while (true) {
    const to = from + CHUNK_SIZE - 1;
    const { data, error } = await supabase
      .from('transactions')
      .select('*')
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .range(from, to);

    if (error) {
      throw new Error(error.message || 'Gagal mengambil riwayat transaksi untuk ekspor Excel.');
    }

    const page = (data ?? []) as TransactionRow[];
    rows.push(...page);
    if (page.length < CHUNK_SIZE) break;
    from += CHUNK_SIZE;
  }

  return rows.map((row) => mapTransaction(row));
}

export function buildInventoryRecordExcelBytes(params: InventoryExcelBuildParams): {
  bytes: Uint8Array;
  stats: InventoryExcelStats;
} {
  const { sheets, stats } = buildInventoryRecordWorkbook(params);
  return { bytes: buildXlsxBytes(sheets), stats };
}

export async function exportInventoryRecordExcel(params: {
  items: InventoryItem[];
  companyName: string;
  overrideTransactions?: InventoryTransaction[];
}): Promise<{ filename: string; stats: InventoryExcelStats }> {
  const transactions =
    params.overrideTransactions ?? (await fetchAllTransactionsForExport());
  const { sheets, stats } = buildInventoryRecordWorkbook({
    items: params.items,
    transactions,
    companyName: params.companyName,
  });

  const blob = buildXlsxBlob(sheets);
  const filename = `stokcek-inventory-record-${getTodayWIB()}.xlsx`;
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);

  return { filename, stats };
}
