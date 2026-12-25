import React from 'react';
import { formatDateID, formatDateTimeID } from '../../domain/dates';
import { calculateStockCard, sortPositionsFEFO, type StockCardSummary } from '../../domain/fefo';
import { formatCurrencyIDR, formatQty } from '../../domain/qty';
import type {
  InventoryItem,
  InventoryTransaction,
  PrintDocument,
  PurchaseRequest,
  StockBatch,
  WarehouseLocation,
  WarehouseSettings,
} from '../../types/inventory';
import { CATEGORY_LABELS, PR_STATUS_LABELS, TX_TYPE_LABELS } from '../../types/inventory';
import { BarcodeSvg } from '../ui/BarcodeSvg';

interface PrintRootProps {
  doc: PrintDocument | null;
  settings: WarehouseSettings;
  locations: WarehouseLocation[];
  items: InventoryItem[];
  batches: StockBatch[];
  transactions: InventoryTransaction[];
  purchaseRequests: PurchaseRequest[];
  stockCardSummaryOverride?: StockCardSummary | null;
}

export const PrintRoot: React.FC<PrintRootProps> = ({
  doc,
  settings,
  locations,
  items,
  batches,
  transactions,
  purchaseRequests,
  stockCardSummaryOverride,
}) => {
  if (!doc) return <div id="print-root" />;

  const printedAt = formatDateTimeID(new Date().toISOString());

  if (doc.kind === 'stock-card') {
    const item = items.find((i) => i.id === doc.itemId);
    if (!item) return <div id="print-root" />;
    const summary =
      stockCardSummaryOverride ??
      calculateStockCard(transactions, item.id, doc.startDate, doc.endDate);
    const activeBatches = sortPositionsFEFO(
      batches.filter((b) => b.itemId === item.id && b.status !== 'depleted' && b.quantity > 0)
    );

    return (
      <div id="print-root" className="text-black bg-white">
        {/* Official Letterhead */}
        <div className="flex items-start justify-between border-b-2 border-black pb-3 mb-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider">{settings.companyName}</p>
            <h1 className="text-xl font-bold mt-0.5">KARTU STOK BARANG GUDANG</h1>
            <p className="text-xs mt-1">
              Periode: {formatDateID(doc.startDate)} s.d. {formatDateID(doc.endDate)} · Dicetak: {printedAt}
            </p>
          </div>
          <div className="w-40">
            <BarcodeSvg value={item.sku} height={36} />
          </div>
        </div>

        {/* Item Meta Grid */}
        <table className="w-full text-xs border border-black border-collapse mb-4">
          <tbody>
            <tr>
              <td className="border border-black px-2 py-1.5 font-semibold bg-neutral-100 w-28">Kode SKU</td>
              <td className="border border-black px-2 py-1.5 font-mono font-bold">{item.sku}</td>
              <td className="border border-black px-2 py-1.5 font-semibold bg-neutral-100 w-28">Kategori</td>
              <td className="border border-black px-2 py-1.5">{CATEGORY_LABELS[item.category]}</td>
            </tr>
            <tr>
              <td className="border border-black px-2 py-1.5 font-semibold bg-neutral-100">Nama Barang</td>
              <td className="border border-black px-2 py-1.5 font-semibold">{item.name}</td>
              <td className="border border-black px-2 py-1.5 font-semibold bg-neutral-100">Rak Default</td>
              <td className="border border-black px-2 py-1.5 font-mono">{item.defaultLocationCode}</td>
            </tr>
            <tr>
              <td className="border border-black px-2 py-1.5 font-semibold bg-neutral-100">Satuan</td>
              <td className="border border-black px-2 py-1.5">{item.unit}</td>
              <td className="border border-black px-2 py-1.5 font-semibold bg-neutral-100">Min / ROP / Max</td>
              <td className="border border-black px-2 py-1.5 font-mono tabular-nums">
                {formatQty(item.minStock)} / {formatQty(item.reorderPoint)} / {formatQty(item.maxStock)}
              </td>
            </tr>
          </tbody>
        </table>

        {/* Ledger Table */}
        <table className="w-full text-[11px] border border-black border-collapse mb-4">
          <thead>
            <tr className="bg-neutral-100">
              <th className="border border-black px-2 py-1.5 text-left">Tanggal</th>
              <th className="border border-black px-2 py-1.5 text-left">Jenis / Dok.</th>
              <th className="border border-black px-2 py-1.5 text-left">Lot / Bin</th>
              <th className="border border-black px-2 py-1.5 text-left">Pihak / Keterangan</th>
              <th className="border border-black px-2 py-1.5 text-right">Masuk</th>
              <th className="border border-black px-2 py-1.5 text-right">Keluar</th>
              <th className="border border-black px-2 py-1.5 text-right">Saldo</th>
            </tr>
          </thead>
          <tbody>
            <tr className="font-semibold bg-neutral-50">
              <td colSpan={6} className="border border-black px-2 py-1.5">
                Saldo Awal per {formatDateID(doc.startDate)}
              </td>
              <td className="border border-black px-2 py-1.5 text-right font-mono tabular-nums">
                {formatQty(summary.openingBalance)}
              </td>
            </tr>
            {summary.rows.length === 0 ? (
              <tr>
                <td colSpan={7} className="border border-black px-2 py-3 text-center">
                  Tidak ada mutasi dalam periode ini.
                </td>
              </tr>
            ) : (
              summary.rows.map((tx) => (
                <tr key={tx.id}>
                  <td className="border border-black px-2 py-1.5 whitespace-nowrap">
                    {formatDateID(tx.createdAt)}
                  </td>
                  <td className="border border-black px-2 py-1.5">
                    {TX_TYPE_LABELS[tx.type]} · <span className="font-mono">{tx.referenceDoc}</span>
                  </td>
                  <td className="border border-black px-2 py-1.5 font-mono whitespace-nowrap">
                    {tx.lotNumber} (
                    {tx.fromLocation && tx.toLocation && tx.fromLocation !== tx.toLocation
                      ? `${tx.fromLocation} → ${tx.toLocation}`
                      : tx.toLocation || tx.fromLocation || '—'}
                    )
                  </td>
                  <td className="border border-black px-2 py-1.5">
                    {tx.counterparty} {tx.reason ? `· ${tx.reason}` : ''}
                  </td>
                  <td className="border border-black px-2 py-1.5 text-right font-mono tabular-nums">
                    {tx.signedDelta > 0 ? formatQty(tx.signedDelta) : '—'}
                  </td>
                  <td className="border border-black px-2 py-1.5 text-right font-mono tabular-nums">
                    {tx.signedDelta < 0 ? formatQty(Math.abs(tx.signedDelta)) : '—'}
                  </td>
                  <td className="border border-black px-2 py-1.5 text-right font-mono tabular-nums font-semibold">
                    {formatQty(tx.balanceAfter)}
                  </td>
                </tr>
              ))
            )}
            <tr className="bg-neutral-50 text-[11px]">
              <td colSpan={4} className="border border-black px-2 py-1 font-medium">
                Ringkasan Penyesuaian Opname (Net ADJUST)
              </td>
              <td colSpan={2} className="border border-black px-2 py-1 text-right font-mono tabular-nums font-semibold">
                {summary.totalAdjustNet > 0 ? '+' : summary.totalAdjustNet < 0 ? '−' : ''}
                {formatQty(Math.abs(summary.totalAdjustNet), item.unit)}
              </td>
              <td className="border border-black px-2 py-1 text-right font-mono text-[10px] text-neutral-700">
                Awal + In − Out
              </td>
            </tr>
            <tr className="font-bold bg-neutral-100">
              <td colSpan={4} className="border border-black px-2 py-1.5">
                Saldo Akhir Periode
              </td>
              <td className="border border-black px-2 py-1.5 text-right font-mono tabular-nums">
                {formatQty(summary.totalIn)}
              </td>
              <td className="border border-black px-2 py-1.5 text-right font-mono tabular-nums">
                {formatQty(summary.totalOut)}
              </td>
              <td className="border border-black px-2 py-1.5 text-right font-mono tabular-nums">
                {formatQty(summary.closingBalance)}
              </td>
            </tr>
          </tbody>
        </table>

        {/* Active Positions Summary */}
        {activeBatches.length > 0 && (
          <div className="print-avoid-break mb-6">
            <p className="text-xs font-bold mb-1">Rincian Posisi Lot / Bin Aktif Saat Cetak</p>
            <table className="w-full text-[11px] border border-black border-collapse">
              <thead>
                <tr className="bg-neutral-100">
                  <th className="border border-black px-2 py-1 text-left">Lot / Batch</th>
                  <th className="border border-black px-2 py-1 text-left">Lokasi Bin</th>
                  <th className="border border-black px-2 py-1 text-left">Kedaluwarsa</th>
                  <th className="border border-black px-2 py-1 text-left">Status</th>
                  <th className="border border-black px-2 py-1 text-right">Saldo</th>
                </tr>
              </thead>
              <tbody>
                {activeBatches.map((b) => (
                  <tr key={b.id}>
                    <td className="border border-black px-2 py-1 font-mono">{b.lotNumber}</td>
                    <td className="border border-black px-2 py-1 font-mono">{b.locationCode}</td>
                    <td className="border border-black px-2 py-1">{formatDateID(b.expiryDate)}</td>
                    <td className="border border-black px-2 py-1">
                      {b.status === 'quarantine' ? 'Karantina' : 'Aktif'}
                    </td>
                    <td className="border border-black px-2 py-1 text-right font-mono tabular-nums">
                      {formatQty(b.quantity, item.unit)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Signature Block */}
        <div className="print-avoid-break grid grid-cols-2 gap-12 mt-10 text-xs text-center">
          <div>
            <p>Disiapkan oleh,</p>
            <div className="h-16" />
            <p className="border-t border-black pt-1 font-semibold">
              {settings.activeOperatorName} (Petugas Gudang)
            </p>
          </div>
          <div>
            <p>Diperiksa &amp; Disetujui oleh,</p>
            <div className="h-16" />
            <p className="border-t border-black pt-1 font-semibold">
              Supervisor / Manajer Gudang
            </p>
          </div>
        </div>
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

    const gridCls =
      doc.format === 'a4-24'
        ? 'grid-cols-3 gap-2'
        : doc.format === 'a4-12'
          ? 'grid-cols-2 gap-3'
          : 'grid-cols-1 gap-4 max-w-[100mm]';

    const isThermal = doc.format === 'rack-100x50';
    return (
      <div id="print-root" className="bg-white text-black">
        {isThermal && (
          <style>{`@media print { @page { size: 100mm 50mm; margin: 2.5mm; } }`}</style>
        )}
        <div className={`grid ${gridCls}`}>
          {expanded.map((it, idx) => (
            <div
              key={`${it.id}-${idx}`}
              className={`print-avoid-break border border-black rounded p-2.5 flex flex-col justify-between bg-white ${
                isThermal ? 'h-[45mm] break-after-page' : ''
              }`}
            >
              <div>
                <div className="flex items-center justify-between text-[9px] font-semibold uppercase tracking-wide border-b border-black pb-0.5">
                  <span>{settings.companyName}</span>
                  <span className="font-mono">{it.defaultLocationCode}</span>
                </div>
                <p className={`mt-1 font-bold leading-tight ${doc.format === 'a4-24' ? 'text-[10px]' : 'text-xs'}`}>
                  {it.name}
                </p>
                <p className="text-[9px] text-neutral-700 mt-0.5 font-mono">
                  {CATEGORY_LABELS[it.category]} · Min {formatQty(it.minStock)} / Max {formatQty(it.maxStock)} {it.unit}
                </p>
              </div>
              <div className="mt-2 pt-1">
                <BarcodeSvg
                  value={it.sku}
                  height={doc.format === 'a4-24' ? 30 : 42}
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
    const gridCls =
      doc.format === 'a4-24'
        ? 'grid-cols-3 gap-2'
        : doc.format === 'a4-12'
          ? 'grid-cols-2 gap-3'
          : 'grid-cols-1 gap-4 max-w-[100mm]';
    const isThermal = doc.format === 'rack-100x50';

    return (
      <div id="print-root" className="bg-white text-black">
        {isThermal && (
          <style>{`@media print { @page { size: 100mm 50mm; margin: 2.5mm; } }`}</style>
        )}
        <div className={`grid ${gridCls}`}>
          {expanded.map((loc, idx) => (
            <div
              key={`${loc.code}-${idx}`}
              className={`print-avoid-break border border-black rounded p-2.5 flex flex-col justify-between bg-white ${
                isThermal ? 'h-[45mm] break-after-page' : ''
              }`}
            >
              <div>
                <div className="flex items-center justify-between text-[9px] font-semibold uppercase tracking-wide border-b border-black pb-0.5">
                  <span>{settings.companyName}</span>
                  <span className="font-mono">ZONA {loc.zone}</span>
                </div>
                <p className={`mt-1 font-mono font-bold tracking-tight ${doc.format === 'a4-24' ? 'text-base' : 'text-xl'}`}>
                  {loc.code}
                </p>
                <p className="text-[9px] text-neutral-700 mt-0.5 leading-tight">
                  {loc.description || `Rak ${loc.rack || '—'} · Bin ${loc.bin || '—'}`}
                </p>
              </div>
              <div className="mt-2 pt-1">
                <BarcodeSvg
                  value={loc.code}
                  height={doc.format === 'a4-24' ? 30 : 42}
                />
              </div>
            </div>
          ))}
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
