import { getDateKeyWIB, getTodayWIB } from '../domain/dates';
import { addQty, roundQty, subQty } from '../domain/qty';
import type { InventoryItem, InventoryTransaction } from '../types/inventory';
import {
  buildXlsxBlob,
  buildXlsxBytes,
  cellRef,
  colIndexToLetters,
  qtyStyleIndex,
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

const TAB_COLORS: Record<InventoryExcelTab | 'Ringkasan' | 'Riwayat IN', string> = {
  Ringkasan: '0F2744',
  'Spare Part': '0F4C81',
  Tools: '0D6E6E',
  Indirect: '5B4B8A',
  Consumable: 'B45309',
  'Riwayat IN': '15803D',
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
  inDateCols: Record<InventoryExcelTab, number>;
  outDateCols: Record<InventoryExcelTab, number>;
  inHistoryCount: number;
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

function formatTimeWIB(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  return new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Jakarta',
    hour12: false,
  }).format(dt);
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
  inByDate: Map<string, number>;
  outByDate: Map<string, number>;
  lastInDate: string | null;
  latestInTime: string;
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
      inByDate: new Map<string, number>(),
      outByDate: new Map<string, number>(),
      lastInDate: null,
      latestInTime: '',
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
      'No Daftar BC',
      'Material name',
      'Material specification',
      'User',
      'BC/Non BC',
      'Vendor',
      'Invoice No.',
      'Indate (IN Terakhir)',
      'RAK',
      'UNIT',
    ];
  }
  if (tab === 'Tools') {
    return [
      'No.',
      'Material code',
      'Kode Lama (BC)',
      'No Daftar BC',
      'Material name',
      'Material specification',
      'User',
      'BC/Non BC',
      'Vendor',
      'No. invoice',
      'Received Date (IN Terakhir)',
      'RAK',
      'Unit',
    ];
  }
  if (tab === 'Indirect') {
    return [
      'No.',
      'Material code',
      'No Daftar BC',
      'Material name',
      'Material Specification',
      'User',
      'BC/Non BC',
      'Vendor',
      'Nomor PO / packing List',
      'Received Date (IN Terakhir)',
      'Rak',
      'Unit',
    ];
  }
  return [
    'No',
    'Material code',
    'No Daftar BC',
    'Material name',
    'Material Specification',
    'User',
    'BC/Non BC',
    'Vendor',
    'Nomor PO / packing List',
    'Received Date (IN Terakhir)',
    'RAK',
    'Unit',
  ];
}

function buildTabWidths(
  tab: InventoryExcelTab,
  inDatesCount: number,
  outDatesCount: number
): number[] {
  const withBc = hasBcColumns(tab);
  const left = withBc
    ? [6, 18, 16, 14, 34, 28, 16, 10, 28, 22, 16, 13, 8]
    : [6, 18, 14, 34, 28, 16, 10, 28, 22, 16, 13, 8];
  // Total In, Total Out, Penyesuaian, Stok Akhir
  const saldoSummary = [12, 12, 12.5, 13];
  const inDates = Array.from({ length: inDatesCount }, () => 11.5);
  const outDates = Array.from({ length: outDatesCount }, () => 11.5);
  return [...left, ...saldoSummary, ...inDates, ...outDates];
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
  const inDatesByTab: Record<InventoryExcelTab, Set<string>> = {
    'Spare Part': new Set<string>(),
    Tools: new Set<string>(),
    Indirect: new Set<string>(),
    Consumable: new Set<string>(),
  };
  const outDatesByTab: Record<InventoryExcelTab, Set<string>> = {
    'Spare Part': new Set<string>(),
    Tools: new Set<string>(),
    Indirect: new Set<string>(),
    Consumable: new Set<string>(),
  };

  const inHistoryTxs: Array<{ tx: InventoryTransaction; tab: InventoryExcelTab; qty: number }> = [];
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
      if (mag > 0) {
        agg.qtyIn = addQty(agg.qtyIn, mag);
        agg.inByDate.set(txDateISO, addQty(agg.inByDate.get(txDateISO) ?? 0, mag));
        inDatesByTab[tab].add(txDateISO);
        inHistoryTxs.push({ tx, tab, qty: mag });
      }
      if (!agg.lastInDate || txDateISO > agg.lastInDate) {
        agg.lastInDate = txDateISO;
      }
      if (tx.referenceDoc && tx.referenceDoc.trim() && tx.createdAt >= agg.latestInTime) {
        agg.latestInTime = tx.createdAt;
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
    inDatesCount: number;
    outDatesCount: number;
    totalRowNum: number;
    totalInColIdx: number;
    totalOutColIdx: number;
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
    const sortedInDates = Array.from(inDatesByTab[tab]).sort();
    const sortedOutDates = Array.from(outDatesByTab[tab]).sort();
    const withBc = hasBcColumns(tab);
    const leftHeaders = getLeftHeaders(tab);

    // Tata letak: INFORMASI BARANG | RINGKASAN SALDO (Total In, Total Out, Penyesuaian, Stok Akhir) | RINCIAN MASUK (IN) | RINCIAN KELUAR (OUT)
    const totalInColIdx = leftHeaders.length;
    const totalOutColIdx = totalInColIdx + 1;
    const adjColIdx = totalOutColIdx + 1;
    const endColIdx = adjColIdx + 1;
    const firstInColIdx = endColIdx + 1;
    const lastInColIdx = firstInColIdx + sortedInDates.length - 1;
    const firstOutColIdx = firstInColIdx + sortedInDates.length;
    const lastOutColIdx = firstOutColIdx + sortedOutDates.length - 1;
    const totalColCount = firstOutColIdx + sortedOutDates.length;

    const endingHeader = tab === 'Indirect' ? 'STOK AKHIR' : 'Stok Akhir';

    // Baris 1: Banner grup berwarna agar IN (hijau) & OUT (biru) langsung terlihat
    const groupRow: XlsxCell[] = Array.from({ length: totalColCount }, () => null);
    const merges: string[] = [];
    const pushGroup = (startCol: number, endCol: number, label: string, style: number) => {
      if (endCol < startCol) return;
      for (let c = startCol; c <= endCol; c += 1) {
        groupRow[c] = c === startCol ? { v: label, s: style } : { s: style };
      }
      if (endCol > startCol) {
        merges.push(`${cellRef(1, startCol)}:${cellRef(1, endCol)}`);
      }
    };

    pushGroup(0, leftHeaders.length - 1, 'INFORMASI BARANG', 1);
    pushGroup(totalInColIdx, endColIdx, 'RINGKASAN SALDO', 29);
    if (sortedInDates.length > 0) {
      pushGroup(firstInColIdx, lastInColIdx, 'RINCIAN MASUK (IN) — PER TANGGAL', 27);
    }
    if (sortedOutDates.length > 0) {
      pushGroup(firstOutColIdx, lastOutColIdx, 'RINCIAN KELUAR (OUT) — PER TANGGAL', 28);
    }

    // Baris 2: Header kolom asli + tanggal IN (hijau) & OUT (biru)
    const headerRow: XlsxCell[] = [
      ...leftHeaders.map((h) => ({ v: h, s: 1 })),
      { v: 'Total In', s: 27 },
      { v: 'Total Out', s: 28 },
      { v: 'Penyesuaian', s: 29 },
      { v: endingHeader, s: 29 },
      ...sortedInDates.map((iso) => ({ v: formatDateDDMMYYYY(iso), s: 26 })),
      ...sortedOutDates.map((iso) => ({ v: formatDateDDMMYYYY(iso), s: 2 })),
    ];

    const rows: XlsxCell[][] = [groupRow, headerRow];
    const inColTotals = new Array<number>(sortedInDates.length).fill(0);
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
      const numVariant = zebra ? 'zebra' : 'normal';
      const rowNum = i + 3;

      const qtyIn = agg ? agg.qtyIn : 0;
      const adjNet = agg ? agg.adjNet : 0;
      const itemOut = agg ? agg.totalOut : 0;
      const endFormulaVal = addQty(subQty(qtyIn, itemOut), adjNet);

      tabTotalIn = addQty(tabTotalIn, qtyIn);
      tabTotalOut = addQty(tabTotalOut, itemOut);
      tabTotalAdj = addQty(tabTotalAdj, adjNet);
      tabTotalEndFormula = addQty(tabTotalEndFormula, endFormulaVal);
      tabTotalSystem = addQty(tabTotalSystem, roundQty(item.currentStock));

      const receivedDateStr = agg?.lastInDate
        ? formatDateDDMMYYYY(agg.lastInDate)
        : item.lastInAt
          ? formatDateDDMMYYYY(getDateKeyWIB(item.lastInAt))
          : '';
      const userCol = agg?.latestOutUser || item.machineRef || '';
      const invoiceCol = meta.invoice || agg?.latestInRef || '';
      const oldCodeCol = meta.oldCode || agg?.txOldCode || '';
      const noDaftarBcCol = meta.noDaftarBc || agg?.txNoDaftarBc || '';

      const row: XlsxCell[] = [
        { v: i + 1, s: centerStyle },
        { v: item.sku, s: textStyle },
      ];
      if (withBc) {
        row.push({ v: oldCodeCol, s: textStyle });
      }
      row.push(
        { v: noDaftarBcCol, s: centerStyle },
        { v: item.name, s: textStyle },
        { v: item.specification ?? '', s: textStyle },
        { v: userCol, s: textStyle },
        { v: meta.bcFlag, s: centerStyle },
        { v: item.supplierName ?? '', s: textStyle },
        { v: invoiceCol, s: textStyle },
        { v: receivedDateStr, s: centerStyle },
        { v: item.defaultLocationCode, s: centerStyle },
        { v: item.unit, s: centerStyle }
      );

      // Total In otomatis mengikuti tab Riwayat IN melalui SUMIFS berdasarkan Material code
      if (inHistoryTxs.length > 0) {
        const inHistLastRow = inHistoryTxs.length + 2;
        const inSumifsFormula = `SUMIFS('Riwayat IN'!$J$3:$J$${inHistLastRow},'Riwayat IN'!$E$3:$E$${inHistLastRow},B${rowNum})`;
        row.push({ f: inSumifsFormula, v: qtyIn, s: qtyStyleIndex(qtyIn, 'inTotal') });
      } else {
        row.push({ v: 0, s: qtyStyleIndex(0, 'inTotal') });
      }

      // Total Out (rumus hidup dari matriks OUT biru)
      if (sortedOutDates.length > 0) {
        const outSumFormula = `SUM(${cellRef(rowNum, firstOutColIdx)}:${cellRef(rowNum, lastOutColIdx)})`;
        row.push({ f: outSumFormula, v: itemOut, s: qtyStyleIndex(itemOut, 'outTotal') });
      } else {
        row.push({ v: 0, s: qtyStyleIndex(0, 'outTotal') });
      }

      // Penyesuaian
      row.push({ v: adjNet !== 0 ? adjNet : 0, s: qtyStyleIndex(adjNet, numVariant) });

      // Stok Akhir = Total In - Total Out + Penyesuaian
      const inRef = cellRef(rowNum, totalInColIdx);
      const outRef = cellRef(rowNum, totalOutColIdx);
      const adjRef = cellRef(rowNum, adjColIdx);
      const endFormula = `${inRef}-${outRef}+${adjRef}`;
      const endStyle = qtyStyleIndex(endFormulaVal, endFormulaVal < 0 ? 'danger' : 'highlight');
      row.push({ f: endFormula, v: endFormulaVal, s: endStyle });

      // Matriks tanggal IN (hijau, sparse)
      for (let d = 0; d < sortedInDates.length; d += 1) {
        const q = agg?.inByDate.get(sortedInDates[d]) ?? 0;
        if (q > 0) {
          inColTotals[d] = addQty(inColTotals[d], q);
          row.push({ v: q, s: qtyStyleIndex(q, 'inCell') });
        } else {
          row.push(null);
        }
      }

      // Matriks tanggal OUT (biru, sparse)
      for (let d = 0; d < sortedOutDates.length; d += 1) {
        const q = agg?.outByDate.get(sortedOutDates[d]) ?? 0;
        if (q > 0) {
          outColTotals[d] = addQty(outColTotals[d], q);
          row.push({ v: q, s: qtyStyleIndex(q, 'outCell') });
        } else {
          row.push(null);
        }
      }

      rows.push(row);
    }

    // Baris TOTAL menggunakan rumus SUM hidup
    const totalRowNum = tabItems.length + 3;
    const totalRow: XlsxCell[] = Array.from({ length: totalColCount }, (_, c) => {
      if (c === 1) return { v: `TOTAL (${tabItems.length} SKU)`, s: 6 };
      return { s: 6 };
    });

    if (tabItems.length > 0) {
      const firstDataRow = 3;
      const lastDataRow = tabItems.length + 2;
      const sumFormula = (colIdx: number) => {
        const L = colIndexToLetters(colIdx);
        return `SUM(${L}${firstDataRow}:${L}${lastDataRow})`;
      };

      totalRow[totalInColIdx] = {
        f: sumFormula(totalInColIdx),
        v: tabTotalIn,
        s: qtyStyleIndex(tabTotalIn, 'total'),
      };
      totalRow[totalOutColIdx] = {
        f: sumFormula(totalOutColIdx),
        v: tabTotalOut,
        s: qtyStyleIndex(tabTotalOut, 'total'),
      };
      totalRow[adjColIdx] = {
        f: sumFormula(adjColIdx),
        v: tabTotalAdj,
        s: qtyStyleIndex(tabTotalAdj, 'total'),
      };
      totalRow[endColIdx] = {
        f: sumFormula(endColIdx),
        v: tabTotalEndFormula,
        s: qtyStyleIndex(tabTotalEndFormula, 'total'),
      };
      for (let d = 0; d < sortedInDates.length; d += 1) {
        const colIdx = firstInColIdx + d;
        totalRow[colIdx] = {
          f: sumFormula(colIdx),
          v: inColTotals[d],
          s: qtyStyleIndex(inColTotals[d], 'total'),
        };
      }
      for (let d = 0; d < sortedOutDates.length; d += 1) {
        const colIdx = firstOutColIdx + d;
        totalRow[colIdx] = {
          f: sumFormula(colIdx),
          v: outColTotals[d],
          s: qtyStyleIndex(outColTotals[d], 'total'),
        };
      }
    } else {
      totalRow[totalInColIdx] = { v: 0, s: 7 };
      totalRow[totalOutColIdx] = { v: 0, s: 7 };
      totalRow[adjColIdx] = { v: 0, s: 7 };
      totalRow[endColIdx] = { v: 0, s: 7 };
    }
    rows.push(totalRow);

    const lastColLetter = colIndexToLetters(totalColCount - 1);
    const maxHeaderHeight = Math.max(
      ...headerRow.map((h) => estimateRowHeight(String((h as { v?: string })?.v ?? '')))
    );

    dataSheets.push({
      name: tab,
      rows,
      colWidths: buildTabWidths(tab, sortedInDates.length, sortedOutDates.length),
      rowHeights: { 1: 24, 2: maxHeaderHeight },
      freezeRows: 2,
      freezeCols: withBc ? 5 : 4,
      autoFilterRange: tabItems.length > 0 ? `A2:${lastColLetter}${tabItems.length + 2}` : undefined,
      merges,
      tabColor: TAB_COLORS[tab],
    });

    summaryMetas.push({
      tab,
      skuCount: tabItems.length,
      inDatesCount: sortedInDates.length,
      outDatesCount: sortedOutDates.length,
      totalRowNum,
      totalInColIdx,
      totalOutColIdx,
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
  const inDateCols: Record<InventoryExcelTab, number> = {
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
    inDateCols[m.tab] = m.inDatesCount;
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
        v: `Diekspor pada ${formatTimestampWIB(exportedAt)} | Format standar inventori (Spare Part, Tools, Indirect, Consumable) | Transaksi teragregasi: ${usedTxCount}`,
        s: 9,
      },
    ],
    [],
    [
      { v: 'Tab Kategori', s: 1 },
      { v: 'Jumlah SKU', s: 1 },
      { v: 'Total In', s: 27 },
      { v: 'Total Out', s: 28 },
      { v: 'Penyesuaian (Opname)', s: 1 },
      { v: 'Stok Akhir (Rumus)', s: 1 },
      { v: 'Stok Sistem', s: 1 },
      { v: 'Selisih Rekonsiliasi', s: 1 },
      { v: 'Kolom Tgl IN', s: 27 },
      { v: 'Kolom Tgl OUT', s: 28 },
    ],
  ];

  for (let i = 0; i < summaryMetas.length; i += 1) {
    const m = summaryMetas[i];
    const r = 5 + i;
    const zebra = i % 2 === 1;
    const nv = zebra ? 'zebra' : 'normal';
    const qs = quoteSheetName(m.tab);
    const inRef = `${qs}!${cellRef(m.totalRowNum, m.totalInColIdx)}`;
    const outRef = `${qs}!${cellRef(m.totalRowNum, m.totalOutColIdx)}`;
    const adjRef = `${qs}!${cellRef(m.totalRowNum, m.adjColIdx)}`;
    const endRef = `${qs}!${cellRef(m.totalRowNum, m.endColIdx)}`;
    const diff = subQty(m.totalSystemStock, m.totalEndingFormula);

    summaryRows.push([
      { v: m.tab, s: 13 },
      { v: m.skuCount, s: qtyStyleIndex(m.skuCount, nv) },
      { f: inRef, v: m.totalQtyIn, s: qtyStyleIndex(m.totalQtyIn, 'inTotal') },
      { f: outRef, v: m.totalQtyOut, s: qtyStyleIndex(m.totalQtyOut, 'outTotal') },
      { f: adjRef, v: m.totalAdj, s: qtyStyleIndex(m.totalAdj, nv) },
      { f: endRef, v: m.totalEndingFormula, s: qtyStyleIndex(m.totalEndingFormula, 'highlight') },
      { v: m.totalSystemStock, s: qtyStyleIndex(m.totalSystemStock, nv) },
      {
        f: `G${r}-F${r}`,
        v: diff,
        s: qtyStyleIndex(diff, Math.abs(diff) > 0.0005 ? 'danger' : nv),
      },
      { v: m.inDatesCount, s: qtyStyleIndex(m.inDatesCount, 'inCell') },
      { v: m.outDatesCount, s: qtyStyleIndex(m.outDatesCount, 'outCell') },
    ]);
  }

  summaryRows.push([
    { v: 'GRAND TOTAL', s: 6 },
    { f: 'SUM(B5:B8)', v: params.items.length, s: qtyStyleIndex(params.items.length, 'total') },
    { f: 'SUM(C5:C8)', v: grandIn, s: qtyStyleIndex(grandIn, 'total') },
    { f: 'SUM(D5:D8)', v: grandOut, s: qtyStyleIndex(grandOut, 'total') },
    { f: 'SUM(E5:E8)', v: grandAdj, s: qtyStyleIndex(grandAdj, 'total') },
    { f: 'SUM(F5:F8)', v: grandEnd, s: qtyStyleIndex(grandEnd, 'total') },
    { f: 'SUM(G5:G8)', v: grandSys, s: qtyStyleIndex(grandSys, 'total') },
    {
      f: 'SUM(H5:H8)',
      v: grandDiff,
      s: qtyStyleIndex(grandDiff, Math.abs(grandDiff) > 0.0005 ? 'danger' : 'total'),
    },
    {
      f: 'SUM(I5:I8)',
      v: summaryMetas.reduce((s, m) => s + m.inDatesCount, 0),
      s: 7,
    },
    {
      f: 'SUM(J5:J8)',
      v: summaryMetas.reduce((s, m) => s + m.outDatesCount, 0),
      s: 7,
    },
  ]);

  // Sheet Riwayat IN: detail lengkap 1 baris per transaksi barang masuk (urut kronologis)
  const itemById = new Map(params.items.map((it) => [it.id, it]));
  inHistoryTxs.sort((a, b) => {
    const cmpDate = a.tx.createdAt.localeCompare(b.tx.createdAt);
    if (cmpDate !== 0) return cmpDate;
    return a.tx.sku.localeCompare(b.tx.sku, 'id-ID');
  });

  const inHistHeaders = [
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
    'Saldo Sebelum',
    'Saldo Sesudah',
    'Lokasi Rak',
    'No. Invoice / PO / Ref',
    'Supplier / Asal',
    'Alasan',
    'Operator',
    'Catatan',
  ];
  const inHistColCount = inHistHeaders.length;
  const inHistLastCol = colIndexToLetters(inHistColCount - 1);
  const inHistGroupRow: XlsxCell[] = Array.from({ length: inHistColCount }, (_, c) =>
    c === 0
      ? { v: `RIWAYAT BARANG MASUK (IN) — DETAIL PER TRANSAKSI (${inHistoryTxs.length} baris)`, s: 27 }
      : { s: 27 }
  );
  const inHistHeaderRow: XlsxCell[] = inHistHeaders.map((h, c) => ({
    v: h,
    s: c === 9 ? 27 : 1,
  }));

  const inHistRows: XlsxCell[][] = [inHistGroupRow, inHistHeaderRow];
  let inHistTotalQty = 0;

  for (let i = 0; i < inHistoryTxs.length; i += 1) {
    const { tx, tab, qty } = inHistoryTxs[i];
    const item = itemById.get(tx.itemId);
    const txMeta = parseLegacyNotesMeta(tx.notes);
    const itemMeta = parseLegacyNotesMeta(item?.notes);
    const zebra = i % 2 === 1;
    const textStyle = zebra ? 4 : 0;
    const centerStyle = zebra ? 11 : 10;
    const numVariant = zebra ? 'zebra' : 'normal';
    const noDaftarBc = txMeta.noDaftarBc || itemMeta.noDaftarBc || '';
    const dateStr = formatDateDDMMYYYY(getDateKeyWIB(tx.createdAt));
    const timeStr = formatTimeWIB(tx.createdAt);
    const expStr = tx.expiryDate ? formatDateDDMMYYYY(tx.expiryDate) : '';
    const balBefore = roundQty(tx.balanceBefore);
    const balAfter = roundQty(tx.balanceAfter);

    inHistTotalQty = addQty(inHistTotalQty, qty);

    inHistRows.push([
      { v: i + 1, s: centerStyle },
      { v: dateStr, s: centerStyle },
      { v: timeStr, s: centerStyle },
      { v: tab, s: centerStyle },
      { v: tx.sku, s: textStyle },
      { v: noDaftarBc, s: centerStyle },
      { v: tx.itemName, s: textStyle },
      { v: tx.lotNumber || 'STD', s: centerStyle },
      { v: expStr, s: centerStyle },
      { v: qty, s: qtyStyleIndex(qty, 'inCell') },
      { v: tx.unit, s: centerStyle },
      { v: balBefore, s: qtyStyleIndex(balBefore, numVariant) },
      { v: balAfter, s: qtyStyleIndex(balAfter, numVariant) },
      { v: tx.toLocation || item?.defaultLocationCode || '', s: centerStyle },
      { v: tx.referenceDoc || itemMeta.invoice || '', s: textStyle },
      { v: tx.counterparty || item?.supplierName || '', s: textStyle },
      { v: tx.reason || '', s: textStyle },
      { v: tx.actorName || '', s: textStyle },
      { v: txMeta.auditNotes, s: textStyle },
    ]);
  }

  const inHistTotalRowNum = inHistoryTxs.length + 3;
  const inHistTotalRow: XlsxCell[] = Array.from({ length: inHistColCount }, (_, c) => {
    if (c === 1) return { v: `TOTAL (${inHistoryTxs.length} tx IN)`, s: 6 };
    return { s: 6 };
  });
  if (inHistoryTxs.length > 0) {
    inHistTotalRow[9] = {
      f: `SUM(J3:J${inHistoryTxs.length + 2})`,
      v: inHistTotalQty,
      s: qtyStyleIndex(inHistTotalQty, 'total'),
    };
  } else {
    inHistTotalRow[9] = { v: 0, s: 7 };
  }
  inHistRows.push(inHistTotalRow);

  const inHistorySheet: XlsxSheet = {
    name: 'Riwayat IN',
    rows: inHistRows,
    colWidths: [6, 13, 9, 13, 18, 14, 34, 16, 12, 12, 8, 13, 13, 13, 22, 26, 18, 16, 30],
    rowHeights: { 1: 24, 2: 30 },
    freezeRows: 2,
    freezeCols: 5,
    autoFilterRange:
      inHistoryTxs.length > 0 ? `A2:${inHistLastCol}${inHistoryTxs.length + 2}` : undefined,
    merges: [`A1:${inHistLastCol}1`],
    tabColor: TAB_COLORS['Riwayat IN'],
  };

  summaryRows.push(
    [],
    [{ v: 'Catatan Format Standar', s: 13 }],
    [{ v: '1. Kolom No Daftar BC ditempatkan di bagian depan bersama kode material dan identitas barang agar mudah dicocokkan.', s: 0 }],
    [{ v: '2. Ringkasan Saldo (Total In hijau, Total Out biru, Penyesuaian, dan Stok Akhir) langsung tampil tepat setelah kolom Unit tanpa perlu menggeser jauh.', s: 0 }],
    [{ v: '3. Rincian tanggal Masuk (IN, hijau) dan Keluar (OUT, biru) berformat DD/MM/YYYY (WIB), dikelompokkan terpisah dan diurutkan kronologis.', s: 0 }],
    [{ v: '4. Total In terhubung otomatis via =SUMIFS(...) ke tab Riwayat IN berdasarkan Material code; Total Out memakai =SUM(...) matriks OUT; Stok Akhir = Total In - Total Out + Penyesuaian.', s: 0 }],
    [{ v: '5. Kolom Indate / Received Date menampilkan tanggal IN terakhir (WIB). Bilangan bulat memakai format Excel standar tanpa koma di belakang angka (#,##0).', s: 0 }],
    [{ v: '6. Tab Riwayat IN memuat seluruh transaksi barang masuk per baris (tanggal, jam WIB, invoice/PO, supplier, lot/expired, lokasi rak, saldo sebelum/sesudah).', s: 0 }],
    [{ v: '7. Mutasi TRANSFER antar rak dan QUARANTINE tidak mengubah total saldo barang. Kolom Status BC, Tgl Lama, Catatan Audit, dan harga tidak disertakan.', s: 0 }],
    [],
    [
      { v: 'Rekonsiliasi Tab Riwayat IN', s: 13 },
      { v: inHistoryTxs.length, s: qtyStyleIndex(inHistoryTxs.length, 'normal') },
      { f: `'Riwayat IN'!J${inHistTotalRowNum}`, v: inHistTotalQty, s: qtyStyleIndex(inHistTotalQty, 'inTotal') },
      { f: 'C9-C20', v: subQty(grandIn, inHistTotalQty), s: qtyStyleIndex(subQty(grandIn, inHistTotalQty), Math.abs(subQty(grandIn, inHistTotalQty)) > 0.0005 ? 'danger' : 'normal') },
      { v: '← Selisih Grand Total In vs Tab Riwayat IN (harus 0)', s: 9 },
    ]
  );

  const summarySheet: XlsxSheet = {
    name: 'Ringkasan',
    rows: summaryRows,
    colWidths: [24, 13, 15, 15, 20, 18, 15, 20, 14, 15],
    rowHeights: { 1: 28, 2: 20, 4: 30 },
    merges: [
      'A1:J1',
      'A2:J2',
      'A11:J11',
      'A12:J12',
      'A13:J13',
      'A14:J14',
      'A15:J15',
      'A16:J16',
      'A17:J17',
      'A18:J18',
      'E20:J20',
    ],
    tabColor: TAB_COLORS.Ringkasan,
  };

  return {
    sheets: [summarySheet, ...dataSheets, inHistorySheet],
    stats: {
      counts,
      inDateCols,
      outDateCols,
      inHistoryCount: inHistoryTxs.length,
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
