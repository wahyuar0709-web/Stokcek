import React from 'react';
import { formatDateID, formatDateTimeID } from '../../domain/dates';
import { calculateStockCard, sortPositionsFEFO, type StockCardSummary } from '../../domain/fefo';
import { formatCurrencyIDR, formatQty } from '../../domain/qty';
import {
  formatRackLabelSubtitle,
  formatRackZoneBadge,
  LABEL_FORMAT_META,
} from '../../domain/labelFormats';
import { buildRackManifests, type RackManifest } from '../../domain/rackList';
import type {
  InventoryItem,
  InventoryTransaction,
  PrintDocument,
  PurchaseRequest,
  StockBatch,
  StockCardTemplate,
  WarehouseLocation,
  WarehouseSettings,
} from '../../types/inventory';
import { CATEGORY_LABELS, PR_STATUS_LABELS, TX_TYPE_LABELS } from '../../types/inventory';
import { BarcodeSvg } from '../ui/BarcodeSvg';

const BIN_CARD_TOTAL_ROWS: Record<'A4' | 'A5', number> = {
  A4: 24,
  A5: 16,
};
const BIN_CARD_MIN_BLANK_ROWS = 8;

interface PrintRootProps {
  doc: PrintDocument | null;
  settings: WarehouseSettings;
  locations: WarehouseLocation[];
  items: InventoryItem[];
  batches: StockBatch[];
  transactions: InventoryTransaction[];
  purchaseRequests: PurchaseRequest[];
  stockCardSummaryOverride?: StockCardSummary | null;
  stockCardBatchSummaries?: Record<string, StockCardSummary> | null;
}

interface StockCardSheetProps {
  item: InventoryItem;
  summary: StockCardSummary;
  activeBatches: StockBatch[];
  settings: WarehouseSettings;
  startDate: string;
  endDate: string;
  printedAt: string;
  paperSize: 'A4' | 'A5';
  template: StockCardTemplate;
  pageBreakBefore?: boolean;
}

const BinCardSheet: React.FC<{
  item: InventoryItem;
  summary: StockCardSummary;
  settings: WarehouseSettings;
  startDate: string;
  endDate: string;
  paperSize: 'A4' | 'A5';
  pageBreakBefore?: boolean;
}> = ({
  item,
  summary,
  settings,
  startDate,
  endDate,
  paperSize,
  pageBreakBefore = false,
}) => {
  const isA5 = paperSize === 'A5';
  const metaCellCls = isA5 ? 'border border-black px-1.5 py-0.5' : 'border border-black px-2 py-1';
  const metaLabelCls = isA5
    ? 'border border-black px-1.5 py-0.5 font-semibold bg-neutral-100 w-[88px] whitespace-nowrap'
    : 'border border-black px-2 py-1 font-semibold bg-neutral-100 w-[116px] whitespace-nowrap';
  const headCls = isA5
    ? 'border border-black px-1 py-1 text-[8.5px] font-bold bg-neutral-100'
    : 'border border-black px-2 py-1.5 text-[10.5px] font-bold bg-neutral-100';
  const rowHeightCls = isA5 ? 'h-[8.1mm]' : 'h-[8.5mm]';
  const cellCls = isA5
    ? 'border border-black px-1 py-0.5 text-[8.5px] leading-tight align-middle'
    : 'border border-black px-2 py-1 text-[10.5px] leading-tight align-middle';

  // Determine pre-filled rows so the printed card starts accurately with IN/saldo awal
  type FilledRow = {
    key: string;
    dateLabel: string;
    desc: string;
    subRef?: string;
    inText: string;
    outText: string;
    balanceText: string;
  };

  const filledRows: FilledRow[] = [];
  if (summary.rows.length === 0) {
    const refDate = item.lastInAt ? formatDateID(item.lastInAt) : formatDateID(endDate);
    filledRows.push({
      key: 'init-stock',
      dateLabel: refDate,
      desc: `Stok Awal Kartu${item.defaultLocationCode ? ` · Rak ${item.defaultLocationCode}` : ''}`,
      subRef: item.lastInAt ? 'Tgl masuk terakhir' : 'Posisi saat cetak',
      inText: '',
      outText: '',
      balanceText: formatQty(summary.openingBalance),
    });
  } else {
    if (summary.openingBalance !== 0) {
      filledRows.push({
        key: 'opening',
        dateLabel: formatDateID(startDate),
        desc: 'Saldo Awal Periode',
        inText: '',
        outText: '',
        balanceText: formatQty(summary.openingBalance),
      });
    }
    for (const tx of summary.rows) {
      const party = [tx.counterparty, tx.reason].filter(Boolean).join(' · ');
      const typeLabel = TX_TYPE_LABELS[tx.type];
      const docPart =
        tx.referenceDoc && tx.referenceDoc !== '—' && tx.referenceDoc !== typeLabel
          ? tx.referenceDoc
          : '';
      filledRows.push({
        key: tx.id,
        dateLabel: formatDateID(tx.createdAt),
        desc: `${typeLabel}${docPart ? ` · ${docPart}` : ''}`,
        subRef: party || (tx.lotNumber && tx.lotNumber !== 'STD' ? `Lot ${tx.lotNumber}` : undefined),
        inText: tx.signedDelta > 0 ? formatQty(tx.signedDelta) : '',
        outText: tx.signedDelta < 0 ? formatQty(Math.abs(tx.signedDelta)) : '',
        balanceText: formatQty(tx.balanceAfter),
      });
    }
  }

  const targetTotal = BIN_CARD_TOTAL_ROWS[paperSize];
  const blankRowCount = Math.max(BIN_CARD_MIN_BLANK_ROWS, targetTotal - filledRows.length);

  return (
    <section className={pageBreakBefore ? 'print-page-break' : undefined}>
      {/* Compact Bin Card Header */}
      <div
        className={`flex items-start justify-between gap-2 border-b-2 border-black ${
          isA5 ? 'pb-1.5 mb-2' : 'pb-2 mb-2.5'
        }`}
      >
        <div className="min-w-0">
          <p className={`${isA5 ? 'text-[9px]' : 'text-[11px]'} font-bold uppercase tracking-wider`}>
            {settings.companyName}
          </p>
          <h1 className={`${isA5 ? 'text-sm' : 'text-lg'} font-bold leading-tight mt-0.5`}>
            KARTU STOK BARANG (BIN CARD)
          </h1>
          <p className={`${isA5 ? 'text-[8px]' : 'text-[10px]'} mt-0.5 text-neutral-700`}>
            Kode SKU: <span className="font-mono font-bold text-black">{item.sku}</span> · Satuan:{' '}
            <span className="font-semibold text-black">{item.unit}</span> · Lembar ke: <span className="inline-block border-b border-black w-8" />
          </p>
        </div>
        <div className={`${isA5 ? 'w-28' : 'w-36'} shrink-0`}>
          <BarcodeSvg value={item.sku} height={isA5 ? 26 : 32} />
        </div>
      </div>

      {/* Item Identity Box */}
      <table
        className={`w-full ${isA5 ? 'text-[8.5px] mb-2' : 'text-[10.5px] mb-2.5'} border border-black border-collapse`}
      >
        <tbody>
          <tr>
            <td className={metaLabelCls}>Nama Barang</td>
            <td colSpan={3} className={`${metaCellCls} font-bold`}>
              {item.name}
              {item.specification ? (
                <span className="font-normal text-neutral-800"> — {item.specification}</span>
              ) : null}
            </td>
          </tr>
          <tr>
            <td className={metaLabelCls}>Lokasi Rak</td>
            <td className={`${metaCellCls} font-mono font-bold`}>
              {item.defaultLocationCode || '—'}
            </td>
            <td className={metaLabelCls}>Min / ROP / Max</td>
            <td className={`${metaCellCls} font-mono tabular-nums`}>
              {formatQty(item.minStock)} / {formatQty(item.reorderPoint)} / {formatQty(item.maxStock)} {item.unit}
            </td>
          </tr>
        </tbody>
      </table>

      {/* Classic Bin Card Write-in Table */}
      <table className="w-full border border-black border-collapse table-fixed">
        <thead>
          <tr>
            <th className={`${headCls} text-center ${isA5 ? 'w-[76px]' : 'w-[98px]'}`}>Tanggal</th>
            <th className={`${headCls} text-left`}>Uraian / No. Dok. / Penerima</th>
            <th className={`${headCls} text-right ${isA5 ? 'w-[42px]' : 'w-[58px]'}`}>Masuk</th>
            <th className={`${headCls} text-right ${isA5 ? 'w-[42px]' : 'w-[58px]'}`}>Keluar</th>
            <th className={`${headCls} text-right ${isA5 ? 'w-[44px]' : 'w-[60px]'}`}>Sisa</th>
            <th className={`${headCls} text-center ${isA5 ? 'w-[40px]' : 'w-[56px]'}`}>Paraf</th>
          </tr>
        </thead>
        <tbody>
          {filledRows.map((row) => (
            <tr key={row.key} className={`${rowHeightCls} bg-neutral-50/60`}>
              <td className={`${cellCls} text-center font-mono whitespace-nowrap`}>
                {row.dateLabel}
              </td>
              <td className={`${cellCls} break-words`}>
                <span className="font-semibold">{row.desc}</span>
                {row.subRef ? (
                  <span className="text-neutral-700"> · {row.subRef}</span>
                ) : null}
              </td>
              <td className={`${cellCls} text-right font-mono tabular-nums whitespace-nowrap`}>
                {row.inText}
              </td>
              <td className={`${cellCls} text-right font-mono tabular-nums whitespace-nowrap`}>
                {row.outText}
              </td>
              <td className={`${cellCls} text-right font-mono tabular-nums font-bold whitespace-nowrap`}>
                {row.balanceText}
              </td>
              <td className={cellCls} />
            </tr>
          ))}
          {Array.from({ length: blankRowCount }).map((_, idx) => (
            <tr key={`blank-${idx}`} className={rowHeightCls}>
              <td className={cellCls}>&nbsp;</td>
              <td className={cellCls}>&nbsp;</td>
              <td className={cellCls}>&nbsp;</td>
              <td className={cellCls}>&nbsp;</td>
              <td className={cellCls}>&nbsp;</td>
              <td className={cellCls}>&nbsp;</td>
            </tr>
          ))}
        </tbody>
      </table>

      <p className={`${isA5 ? 'text-[7.5px] mt-1.5' : 'text-[9px] mt-2'} text-neutral-700 flex items-center justify-between gap-2`}>
        <span>Jika lembar penuh, salin angka Sisa terakhir ke baris paling atas lembar berikutnya.</span>
        <span className="font-mono shrink-0">{CATEGORY_LABELS[item.category]}</span>
      </p>
    </section>
  );
};

const RackListSheet: React.FC<{
  manifest: RackManifest;
  settings: WarehouseSettings;
  printedAt: string;
  paperSize: 'A4' | 'A5';
  pageBreakBefore?: boolean;
}> = ({ manifest, settings, printedAt, paperSize, pageBreakBefore = false }) => {
  const isA5 = paperSize === 'A5';
  const headCls = isA5
    ? 'border border-black px-1 py-1 text-[8px] font-bold bg-neutral-100'
    : 'border border-black px-1.5 py-1.5 text-[10px] font-bold bg-neutral-100';
  const cellCls = isA5
    ? 'border border-black px-1 py-0.5 text-[8px] leading-tight align-middle'
    : 'border border-black px-1.5 py-1 text-[9.5px] leading-tight align-middle';
  const rowHeightCls = isA5 ? 'h-[8.5mm]' : 'h-[10mm]';
  const zoneBadge = formatRackZoneBadge(manifest.zone);
  const subtitle = formatRackLabelSubtitle(manifest);

  return (
    <section className={pageBreakBefore ? 'print-page-break' : undefined}>
      <div
        className={`flex items-start justify-between gap-2 border-b-2 border-black ${
          isA5 ? 'pb-1.5 mb-2' : 'pb-2 mb-2.5'
        }`}
      >
        <div className="min-w-0">
          <p className={`${isA5 ? 'text-[9px]' : 'text-[11px]'} font-bold uppercase tracking-wider`}>
            {settings.companyName}
          </p>
          <h1 className={`${isA5 ? 'text-sm' : 'text-lg'} font-bold leading-tight mt-0.5`}>
            DAFTAR ISI RAK: <span className="font-mono">{manifest.locationCode}</span>
          </h1>
          <p className={`${isA5 ? 'text-[8px]' : 'text-[10px]'} mt-0.5 text-neutral-800`}>
            {zoneBadge} · {subtitle} ·{' '}
            <span className="font-semibold">{manifest.items.length} SKU</span> · Dicetak: {printedAt}
          </p>
          <p className={`${isA5 ? 'text-[7px]' : 'text-[9px]'} text-neutral-600`}>
            Log Ambil Cepat (Model B) — Khusus Sparepart &amp; Slow-Moving
          </p>
        </div>
        <div className={`${isA5 ? 'w-28' : 'w-36'} shrink-0`}>
          <BarcodeSvg value={manifest.locationCode} height={isA5 ? 24 : 30} />
        </div>
      </div>

      <table className="w-full border border-black border-collapse table-fixed">
        <thead>
          <tr>
            <th className={`${headCls} text-center ${isA5 ? 'w-[22px]' : 'w-[28px]'}`}>No</th>
            <th className={`${headCls} text-left ${isA5 ? 'w-[72px]' : 'w-[96px]'}`}>SKU</th>
            <th className={`${headCls} text-left`}>Nama Barang</th>
            <th className={`${headCls} text-right ${isA5 ? 'w-[42px]' : 'w-[56px]'}`}>Stok</th>
            <th className={`${headCls} text-center ${isA5 ? 'w-[48px]' : 'w-[66px]'}`}>Tgl Ambil</th>
            <th className={`${headCls} text-center ${isA5 ? 'w-[28px]' : 'w-[36px]'}`}>Qty</th>
            <th className={`${headCls} text-center ${isA5 ? 'w-[58px]' : 'w-[86px]'}`}>Penerima / Mesin</th>
            <th className={`${headCls} text-center ${isA5 ? 'w-[32px]' : 'w-[44px]'}`}>Paraf</th>
          </tr>
        </thead>
        <tbody>
          {manifest.items.map((it, idx) => (
            <tr key={it.itemId} className={`${rowHeightCls} print-avoid-break`}>
              <td className={`${cellCls} text-center font-mono text-neutral-600`}>{idx + 1}</td>
              <td className={`${cellCls} font-mono font-bold break-all`}>{it.sku}</td>
              <td className={`${cellCls} break-words`}>
                <span className="font-semibold">{it.name}</span>
                {it.specification ? (
                  <span className="text-neutral-700"> — {it.specification}</span>
                ) : null}
              </td>
              <td className={`${cellCls} text-right font-mono tabular-nums font-bold whitespace-nowrap`}>
                {formatQty(it.qtyInRack)} {it.unit}
              </td>
              <td className={cellCls}>&nbsp;</td>
              <td className={cellCls}>&nbsp;</td>
              <td className={cellCls}>&nbsp;</td>
              <td className={cellCls}>&nbsp;</td>
            </tr>
          ))}
          {[0, 1].map((blankIdx) => (
            <tr key={`blank-${blankIdx}`} className={`${rowHeightCls} print-avoid-break`}>
              <td className={`${cellCls} text-center font-mono text-neutral-400`}>
                {manifest.items.length + blankIdx + 1}
              </td>
              <td className={cellCls}>&nbsp;</td>
              <td className={cellCls}>&nbsp;</td>
              <td className={cellCls}>&nbsp;</td>
              <td className={cellCls}>&nbsp;</td>
              <td className={cellCls}>&nbsp;</td>
              <td className={cellCls}>&nbsp;</td>
              <td className={cellCls}>&nbsp;</td>
            </tr>
          ))}
        </tbody>
      </table>

      <p className={`${isA5 ? 'text-[7px] mt-1.5' : 'text-[9px] mt-2'} text-neutral-700`}>
        Saat mengambil barang, catat Tgl Ambil, Qty, Penerima/Mesin &amp; Paraf (atau scan barcode rak di atas).
      </p>
    </section>
  );
};

const StockCardSheet: React.FC<StockCardSheetProps> = ({
  item,
  summary,
  activeBatches,
  settings,
  startDate,
  endDate,
  printedAt,
  paperSize,
  template,
  pageBreakBefore = false,
}) => {
  if (template === 'bin-card') {
    return (
      <BinCardSheet
        item={item}
        summary={summary}
        settings={settings}
        startDate={startDate}
        endDate={endDate}
        paperSize={paperSize}
        pageBreakBefore={pageBreakBefore}
      />
    );
  }

  const isA5 = paperSize === 'A5';
  const metaCellCls = isA5 ? 'border border-black px-1.5 py-1' : 'border border-black px-2 py-1.5';
  const metaLabelCls = isA5
    ? 'border border-black px-1.5 py-1 font-semibold bg-neutral-100 w-20'
    : 'border border-black px-2 py-1.5 font-semibold bg-neutral-100 w-28';
  const cellCls = isA5 ? 'border border-black px-1 py-1' : 'border border-black px-2 py-1.5';
  const batchCellCls = isA5 ? 'border border-black px-1 py-0.5' : 'border border-black px-2 py-1';

  return (
    <section className={pageBreakBefore ? 'print-page-break' : undefined}>
      {/* Official Letterhead */}
      <div
        className={`flex items-start justify-between gap-2 border-b-2 border-black ${
          isA5 ? 'pb-2 mb-2.5' : 'pb-3 mb-4'
        }`}
      >
        <div className="min-w-0">
          <p className={`${isA5 ? 'text-[10px]' : 'text-xs'} font-bold uppercase tracking-wider`}>
            {settings.companyName}
          </p>
          <h1 className={`${isA5 ? 'text-base' : 'text-xl'} font-bold mt-0.5 leading-tight`}>
            LAPORAN MUTASI KARTU STOK
          </h1>
          <p className={`${isA5 ? 'text-[9px]' : 'text-xs'} mt-1`}>
            Periode: {formatDateID(startDate)} s.d. {formatDateID(endDate)} · Dicetak: {printedAt}
          </p>
        </div>
        <div className={`${isA5 ? 'w-28' : 'w-40'} shrink-0`}>
          <BarcodeSvg value={item.sku} height={isA5 ? 28 : 36} />
        </div>
      </div>

      {/* Item Meta Grid */}
      <table
        className={`w-full ${isA5 ? 'text-[9px] mb-2.5' : 'text-xs mb-4'} border border-black border-collapse`}
      >
        <tbody>
          <tr>
            <td className={metaLabelCls}>Kode SKU</td>
            <td className={`${metaCellCls} font-mono font-bold`}>{item.sku}</td>
            <td className={metaLabelCls}>Kategori</td>
            <td className={metaCellCls}>{CATEGORY_LABELS[item.category]}</td>
          </tr>
          <tr>
            <td className={`${metaCellCls} font-semibold bg-neutral-100`}>Nama Barang</td>
            <td className={`${metaCellCls} font-semibold`}>{item.name}</td>
            <td className={`${metaCellCls} font-semibold bg-neutral-100`}>Rak Default</td>
            <td className={`${metaCellCls} font-mono`}>{item.defaultLocationCode}</td>
          </tr>
          <tr>
            <td className={`${metaCellCls} font-semibold bg-neutral-100`}>Satuan</td>
            <td className={metaCellCls}>{item.unit}</td>
            <td className={`${metaCellCls} font-semibold bg-neutral-100`}>Min / ROP / Max</td>
            <td className={`${metaCellCls} font-mono tabular-nums`}>
              {formatQty(item.minStock)} / {formatQty(item.reorderPoint)} / {formatQty(item.maxStock)}
            </td>
          </tr>
        </tbody>
      </table>

      {/* Ledger Table */}
      <table
        className={`w-full ${isA5 ? 'text-[8.5px] leading-snug mb-2.5' : 'text-[11px] mb-4'} border border-black border-collapse`}
      >
        <thead>
          <tr className="bg-neutral-100">
            <th className={`${cellCls} text-left`}>Tanggal</th>
            <th className={`${cellCls} text-left`}>Jenis / Dok.</th>
            <th className={`${cellCls} text-left`}>Lot / Bin</th>
            <th className={`${cellCls} text-left`}>Pihak / Keterangan</th>
            <th className={`${cellCls} text-right`}>Masuk</th>
            <th className={`${cellCls} text-right`}>Keluar</th>
            <th className={`${cellCls} text-right`}>Saldo</th>
          </tr>
        </thead>
        <tbody>
          <tr className="font-semibold bg-neutral-50">
            <td colSpan={6} className={cellCls}>
              Saldo Awal per {formatDateID(startDate)}
            </td>
            <td className={`${cellCls} text-right font-mono tabular-nums whitespace-nowrap`}>
              {formatQty(summary.openingBalance)}
            </td>
          </tr>
          {summary.rows.length === 0 ? (
            <tr>
              <td colSpan={7} className={`${cellCls} py-3 text-center`}>
                Tidak ada mutasi dalam periode ini.
              </td>
            </tr>
          ) : (
            summary.rows.map((tx) => (
              <tr key={tx.id}>
                <td className={`${cellCls} whitespace-nowrap`}>
                  {formatDateID(tx.createdAt)}
                </td>
                <td className={cellCls}>
                  {TX_TYPE_LABELS[tx.type]} · <span className="font-mono break-words">{tx.referenceDoc}</span>
                </td>
                <td className={`${cellCls} font-mono ${isA5 ? 'break-words' : 'whitespace-nowrap'}`}>
                  {tx.lotNumber} (
                  {tx.fromLocation && tx.toLocation && tx.fromLocation !== tx.toLocation
                    ? `${tx.fromLocation} → ${tx.toLocation}`
                    : tx.toLocation || tx.fromLocation || '—'}
                  )
                </td>
                <td className={`${cellCls} break-words`}>
                  {tx.counterparty} {tx.reason ? `· ${tx.reason}` : ''}
                </td>
                <td className={`${cellCls} text-right font-mono tabular-nums whitespace-nowrap`}>
                  {tx.signedDelta > 0 ? formatQty(tx.signedDelta) : '—'}
                </td>
                <td className={`${cellCls} text-right font-mono tabular-nums whitespace-nowrap`}>
                  {tx.signedDelta < 0 ? formatQty(Math.abs(tx.signedDelta)) : '—'}
                </td>
                <td className={`${cellCls} text-right font-mono tabular-nums font-semibold whitespace-nowrap`}>
                  {formatQty(tx.balanceAfter)}
                </td>
              </tr>
            ))
          )}
          <tr className={`bg-neutral-50 ${isA5 ? 'text-[8px]' : 'text-[11px]'}`}>
            <td colSpan={4} className={`${batchCellCls} font-medium`}>
              Ringkasan Penyesuaian Opname (Net ADJUST)
            </td>
            <td
              colSpan={2}
              className={`${batchCellCls} text-right font-mono tabular-nums font-semibold whitespace-nowrap`}
            >
              {summary.totalAdjustNet > 0 ? '+' : summary.totalAdjustNet < 0 ? '−' : ''}
              {formatQty(Math.abs(summary.totalAdjustNet), item.unit)}
            </td>
            <td
              className={`${batchCellCls} text-right font-mono ${isA5 ? 'text-[7.5px]' : 'text-[10px]'} text-neutral-700`}
            >
              Awal + In − Out
            </td>
          </tr>
          <tr className="font-bold bg-neutral-100">
            <td colSpan={4} className={cellCls}>
              Saldo Akhir Periode
            </td>
            <td className={`${cellCls} text-right font-mono tabular-nums whitespace-nowrap`}>
              {formatQty(summary.totalIn)}
            </td>
            <td className={`${cellCls} text-right font-mono tabular-nums whitespace-nowrap`}>
              {formatQty(summary.totalOut)}
            </td>
            <td className={`${cellCls} text-right font-mono tabular-nums whitespace-nowrap`}>
              {formatQty(summary.closingBalance)}
            </td>
          </tr>
        </tbody>
      </table>

      {/* Active Positions Summary */}
      {activeBatches.length > 0 && (
        <div className="print-avoid-break">
          <p className={`${isA5 ? 'text-[9.5px]' : 'text-xs'} font-bold mb-1`}>
            Rincian Posisi Lot / Bin Aktif Saat Cetak
          </p>
          <table
            className={`w-full ${isA5 ? 'text-[8.5px]' : 'text-[11px]'} border border-black border-collapse`}
          >
            <thead>
              <tr className="bg-neutral-100">
                <th className={`${batchCellCls} text-left`}>Lot / Batch</th>
                <th className={`${batchCellCls} text-left`}>Lokasi Bin</th>
                <th className={`${batchCellCls} text-left`}>Kedaluwarsa</th>
                <th className={`${batchCellCls} text-left`}>Status</th>
                <th className={`${batchCellCls} text-right`}>Saldo</th>
              </tr>
            </thead>
            <tbody>
              {activeBatches.map((b) => (
                <tr key={b.id}>
                  <td className={`${batchCellCls} font-mono break-words`}>{b.lotNumber}</td>
                  <td className={`${batchCellCls} font-mono`}>{b.locationCode}</td>
                  <td className={`${batchCellCls} whitespace-nowrap`}>{formatDateID(b.expiryDate)}</td>
                  <td className={batchCellCls}>
                    {b.status === 'quarantine' ? 'Karantina' : 'Aktif'}
                  </td>
                  <td className={`${batchCellCls} text-right font-mono tabular-nums whitespace-nowrap`}>
                    {formatQty(b.quantity, item.unit)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};

export const PrintRoot: React.FC<PrintRootProps> = ({
  doc,
  settings,
  locations,
  items,
  batches,
  transactions,
  purchaseRequests,
  stockCardSummaryOverride,
  stockCardBatchSummaries,
}) => {
  if (!doc) return <div id="print-root" />;

  const printedAt = formatDateTimeID(new Date().toISOString());

  if (doc.kind === 'stock-card' || doc.kind === 'stock-cards') {
    const targetItems =
      doc.kind === 'stock-card'
        ? items.filter((i) => i.id === doc.itemId)
        : doc.itemIds
            .map((id) => items.find((i) => i.id === id))
            .filter((it): it is InventoryItem => Boolean(it));

    if (targetItems.length === 0) return <div id="print-root" />;

    const paperSize = doc.paperSize ?? 'A4';
    const template: StockCardTemplate = doc.template ?? 'bin-card';
    const isA5 = paperSize === 'A5';

    return (
      <div
        id="print-root"
        data-paper-size={paperSize}
        data-stockcard-template={template}
        className="text-black bg-white"
      >
        <style>{
          isA5
            ? '@media print { @page { size: A5 portrait; margin: 7mm; } }'
            : '@media print { @page { size: A4 portrait; margin: 10mm; } }'
        }</style>

        {targetItems.map((item, idx) => {
          const summary =
            doc.kind === 'stock-card'
              ? (stockCardSummaryOverride ??
                calculateStockCard(transactions, item.id, doc.startDate, doc.endDate))
              : (stockCardBatchSummaries?.[item.id] ??
                calculateStockCard(transactions, item.id, doc.startDate, doc.endDate));
          const activeBatches = sortPositionsFEFO(
            batches.filter((b) => b.itemId === item.id && b.status !== 'depleted' && b.quantity > 0)
          );

          return (
            <StockCardSheet
              key={item.id}
              item={item}
              summary={summary}
              activeBatches={activeBatches}
              settings={settings}
              startDate={doc.startDate}
              endDate={doc.endDate}
              printedAt={printedAt}
              paperSize={paperSize}
              template={template}
              pageBreakBefore={idx > 0}
            />
          );
        })}
      </div>
    );
  }

  if (doc.kind === 'rack-lists') {
    const paperSize = doc.paperSize ?? 'A4';
    const isA5 = paperSize === 'A5';
    const manifests = buildRackManifests(items, batches, locations, {
      locationCodes: doc.locationCodes,
      onlyLowQty: doc.onlyLowQty,
      includeZeroDefault: doc.includeZeroDefault,
    });
    if (manifests.length === 0) return <div id="print-root" />;

    return (
      <div
        id="print-root"
        data-paper-size={paperSize}
        data-stockcard-template="rack-list"
        className="text-black bg-white"
      >
        <style>{
          isA5
            ? '@media print { @page { size: A5 portrait; margin: 7mm; } }'
            : '@media print { @page { size: A4 portrait; margin: 10mm; } }'
        }</style>

        {manifests.map((manifest, idx) => (
          <RackListSheet
            key={manifest.locationCode}
            manifest={manifest}
            settings={settings}
            printedAt={printedAt}
            paperSize={paperSize}
            pageBreakBefore={idx > 0}
          />
        ))}
      </div>
    );
  }

  if (doc.kind === 'labels') {
    const selectedItems = doc.itemIds
      .map((id) => items.find((i) => i.id === id))
      .filter((it): it is InventoryItem => Boolean(it));
    const expanded: InventoryItem[] = [];
    for (const it of selectedItems) {
      for (let c = 0; c < doc.copies; c++) expanded.push(it);
    }

    const meta = LABEL_FORMAT_META[doc.format];
    const infoMode = doc.infoMode ?? 'stock';
    const isNarrowA5 = doc.format === 'a5-12';

    return (
      <div id="print-root" data-label-format={doc.format} className="bg-white text-black">
        <style>{meta.pageCss}</style>
        <div className={`grid ${meta.printGridCls}`}>
          {expanded.map((it, idx) => (
            <div
              key={`${it.id}-${idx}`}
              className={`print-avoid-break border border-black rounded ${
                isNarrowA5 ? 'p-1.5' : 'p-2.5'
              } flex flex-col justify-between bg-white overflow-hidden ${meta.printCardHeightCls}`}
            >
              <div className="min-w-0">
                <div
                  className={`flex items-center justify-between ${
                    isNarrowA5 ? 'text-[7px]' : 'text-[9px]'
                  } font-semibold uppercase tracking-wide border-b border-black pb-0.5`}
                >
                  <span className="truncate">{settings.companyName}</span>
                  <span className="font-mono shrink-0 ml-1">{it.defaultLocationCode || '—'}</span>
                </div>
                <p
                  className={`mt-1 font-bold leading-tight line-clamp-2 ${
                    isNarrowA5 ? 'text-[8.5px]' : meta.compact ? 'text-[10px]' : 'text-xs'
                  }`}
                >
                  {it.name}
                </p>
                <p
                  className={`${
                    isNarrowA5 ? 'text-[7px]' : 'text-[9px]'
                  } text-neutral-700 mt-0.5 font-mono truncate`}
                >
                  {CATEGORY_LABELS[it.category]} ·{' '}
                  {infoMode === 'stock'
                    ? `Stok ${formatQty(it.currentStock)} ${it.unit}`
                    : `Min ${formatQty(it.minStock)} / Max ${formatQty(it.maxStock)} ${it.unit}`}
                </p>
              </div>
              <div className={`${isNarrowA5 ? 'mt-1' : 'mt-1.5'} pt-0.5`}>
                <BarcodeSvg
                  value={it.sku}
                  height={meta.barcodeHeight}
                  className="w-full"
                />
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (doc.kind === 'rack-labels') {
    const selectedLocs = doc.locationCodes
      .map((code) => locations.find((l) => l.code === code))
      .filter((loc): loc is WarehouseLocation => Boolean(loc));
    const expanded: WarehouseLocation[] = [];
    for (const loc of selectedLocs) {
      for (let c = 0; c < doc.copies; c++) expanded.push(loc);
    }

    const meta = LABEL_FORMAT_META[doc.format];
    const isNarrowA5 = doc.format === 'a5-12';

    return (
      <div id="print-root" data-label-format={doc.format} className="bg-white text-black">
        <style>{meta.pageCss}</style>
        <div className={`grid ${meta.printGridCls}`}>
          {expanded.map((loc, idx) => {
            const isLong = loc.code.length > 5;
            const codeSizeCls = isNarrowA5
              ? isLong
                ? 'text-lg'
                : 'text-2xl'
              : meta.compact
                ? isLong
                  ? 'text-xl'
                  : 'text-[28px]'
                : meta.isThermal
                  ? isLong
                    ? 'text-3xl'
                    : 'text-[46px]'
                  : isLong
                    ? 'text-2xl'
                    : 'text-[38px]';
            return (
              <div
                key={`${loc.code}-${idx}`}
                className={`print-avoid-break border-[1.5px] border-black rounded ${
                  isNarrowA5 ? 'p-1.5' : 'p-2'
                } flex flex-col justify-between bg-white overflow-hidden text-center ${meta.printCardHeightCls}`}
              >
                <div className="min-w-0">
                  <div
                    className={`flex items-center justify-between ${
                      isNarrowA5 ? 'text-[6.5px]' : 'text-[8.5px]'
                    } font-bold uppercase tracking-wide border-b border-black pb-0.5 text-left`}
                  >
                    <span className="truncate">{settings.companyName}</span>
                    <span className="font-mono shrink-0 ml-1">
                      {formatRackZoneBadge(loc.zone)}
                    </span>
                  </div>
                  <p
                    className={`mt-1.5 font-mono font-black tracking-tight leading-none text-black truncate ${codeSizeCls}`}
                  >
                    {loc.code}
                  </p>
                  <p
                    className={`${
                      isNarrowA5 ? 'text-[7.5px]' : meta.compact ? 'text-[8.5px]' : 'text-[10.5px]'
                    } font-semibold text-black mt-0.5 leading-tight truncate`}
                  >
                    {formatRackLabelSubtitle(loc)}
                  </p>
                </div>
                <div className={`${isNarrowA5 ? 'mt-0.5' : 'mt-1'}`}>
                  <BarcodeSvg
                    value={loc.code}
                    height={meta.barcodeHeight + (isNarrowA5 ? 4 : 8)}
                    showText={false}
                    className="w-full"
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  // Purchase Requests A4 Summary
  const prs = purchaseRequests.filter((p) => doc.prIds.includes(p.id));
  const showCost = settings.activeRole === 'admin';
  const totalEst = prs.reduce((s, p) => s + p.estimatedCost, 0);

  return (
    <div id="print-root" className="bg-white text-black">
      <div className="border-b-2 border-black pb-3 mb-4">
        <p className="text-xs font-bold uppercase tracking-wider">{settings.companyName}</p>
        <h1 className="text-xl font-bold mt-0.5">DAFTAR PERMINTAAN PEMBELIAN (PR)</h1>
        <p className="text-xs mt-1">Dicetak: {printedAt} · Petugas: {settings.activeOperatorName}</p>
      </div>
      <table className="w-full text-[11px] border border-black border-collapse mb-6">
        <thead>
          <tr className="bg-neutral-100">
            <th className="border border-black px-2 py-1.5 text-left">No. PR</th>
            <th className="border border-black px-2 py-1.5 text-left">SKU &amp; Barang</th>
            <th className="border border-black px-2 py-1.5 text-left">Supplier</th>
            <th className="border border-black px-2 py-1.5 text-left">Status</th>
            <th className="border border-black px-2 py-1.5 text-right">Diterima / Diminta</th>
            {showCost && <th className="border border-black px-2 py-1.5 text-right">Est. Biaya</th>}
          </tr>
        </thead>
        <tbody>
          {prs.map((pr) => (
            <tr key={pr.id}>
              <td className="border border-black px-2 py-1.5 font-mono font-semibold">{pr.prNumber}</td>
              <td className="border border-black px-2 py-1.5">
                <span className="font-mono">{pr.sku}</span> — {pr.itemName}
              </td>
              <td className="border border-black px-2 py-1.5">{pr.supplierName || '—'}</td>
              <td className="border border-black px-2 py-1.5">{PR_STATUS_LABELS[pr.status]}</td>
              <td className="border border-black px-2 py-1.5 text-right font-mono tabular-nums">
                {formatQty(pr.receivedQty)} / {formatQty(pr.requestedQty, pr.unit)}
              </td>
              {showCost && (
                <td className="border border-black px-2 py-1.5 text-right font-mono tabular-nums">
                  {formatCurrencyIDR(pr.estimatedCost)}
                </td>
              )}
            </tr>
          ))}
          {showCost && (
            <tr className="font-bold bg-neutral-100">
              <td colSpan={5} className="border border-black px-2 py-1.5 text-right">
                Total Estimasi Pembelian
              </td>
              <td className="border border-black px-2 py-1.5 text-right font-mono tabular-nums">
                {formatCurrencyIDR(totalEst)}
              </td>
            </tr>
          )}
        </tbody>
      </table>
      <div className="print-avoid-break grid grid-cols-2 gap-12 mt-10 text-xs text-center">
        <div>
          <p>Diajukan oleh,</p>
          <div className="h-16" />
          <p className="border-t border-black pt-1 font-semibold">{settings.activeOperatorName}</p>
        </div>
        <div>
          <p>Disetujui oleh,</p>
          <div className="h-16" />
          <p className="border-t border-black pt-1 font-semibold">Purchasing / Manajemen</p>
        </div>
      </div>
    </div>
  );
};
