import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, FileText, Printer } from 'lucide-react';
import { addDaysISO, formatDateID, getTodayWIB } from '../domain/dates';
import { calculateStockCard, sortPositionsFEFO, type StockCardSummary } from '../domain/fefo';
import { formatQty } from '../domain/qty';
import type {
  InventoryItem,
  InventoryTransaction,
  StockBatch,
} from '../types/inventory';
import { CATEGORY_LABELS } from '../types/inventory';
import { BarcodeSvg } from '../components/ui/BarcodeSvg';
import { EmptyState } from '../components/ui/EmptyState';
import { TxTypeText } from '../components/ui/StatusIndicators';

interface StockCardViewProps {
  items: InventoryItem[];
  batches: StockBatch[];
  transactions: InventoryTransaction[];
  companyName: string;
  initialItemId?: string;
  remoteSummary?: StockCardSummary | null;
  remoteLoading?: boolean;
  remoteError?: string | null;
  onQueryChange?: (itemId: string, startDate: string, endDate: string) => void;
  onPrint: (itemId: string, startDate: string, endDate: string) => void;
}

export const StockCardView: React.FC<StockCardViewProps> = ({
  items,
  batches,
  transactions,
  companyName,
  initialItemId,
  remoteSummary,
  remoteLoading,
  remoteError,
  onQueryChange,
  onPrint,
}) => {
  const today = getTodayWIB();
  const [itemId, setItemId] = useState(initialItemId || items[0]?.id || '');
  const [startDate, setStartDate] = useState(addDaysISO(today, -30));
  const [endDate, setEndDate] = useState(today);

  const selectedItem = useMemo(
    () => items.find((i) => i.id === itemId) ?? items[0] ?? null,
    [items, itemId]
  );

  const invalidRange = Boolean(startDate && endDate && startDate > endDate);

  useEffect(() => {
    if (!onQueryChange || !selectedItem || !startDate || !endDate || invalidRange) return;
    onQueryChange(selectedItem.id, startDate, endDate);
  }, [onQueryChange, selectedItem?.id, startDate, endDate, invalidRange]);

  const summary = useMemo(() => {
    if (!selectedItem) return null;
    if (remoteSummary) return remoteSummary;
    return calculateStockCard(transactions, selectedItem.id, startDate, endDate);
  }, [remoteSummary, transactions, selectedItem, startDate, endDate]);

  const activePositions = useMemo(() => {
    if (!selectedItem) return [];
    return sortPositionsFEFO(
      batches.filter(
        (b) => b.itemId === selectedItem.id && b.status !== 'depleted' && b.quantity > 0
      )
    );
  }, [batches, selectedItem]);

  if (!selectedItem || !summary) {
    return (
      <EmptyState
        icon={FileText}
        title="Belum ada barang untuk Kartu Stok"
        description="Tambahkan master barang terlebih dahulu agar kartu stok dan laporan PDF A4 dapat dibuat."
      />
    );
  }

  const inputCls =
    'mt-1 w-full min-h-[44px] sm:min-h-[38px] rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-base sm:text-sm text-[var(--color-text-primary)] focus:border-[var(--color-primary)] focus:outline-none transition-colors';

  return (
    <div className="space-y-5">
      {/* Controls */}
      <div className="card-surface rounded-2xl p-4 sm:p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-4 items-end">
        <div className="sm:col-span-2 lg:col-span-5">
          <label htmlFor="sc-item" className="block text-xs font-semibold text-[var(--color-text-secondary)]">
            Pilih Barang
          </label>
          <select
            id="sc-item"
            value={selectedItem.id}
            onChange={(e) => setItemId(e.target.value)}
            className={inputCls}
          >
            {items.map((it) => (
              <option key={it.id} value={it.id}>
                {it.sku} — {it.name}
              </option>
            ))}
          </select>
        </div>
        <div className="lg:col-span-2">
          <label htmlFor="sc-start" className="block text-xs font-semibold text-[var(--color-text-secondary)]">
            Dari Tanggal
          </label>
          <input
            id="sc-start"
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className={`${inputCls} font-mono`}
          />
        </div>
        <div className="lg:col-span-2">
          <label htmlFor="sc-end" className="block text-xs font-semibold text-[var(--color-text-secondary)]">
            Sampai Tanggal
          </label>
          <input
            id="sc-end"
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            className={`${inputCls} font-mono`}
          />
        </div>
        <div className="lg:col-span-3">
          <button
            type="button"
            disabled={invalidRange}
            onClick={() => onPrint(selectedItem.id, startDate, endDate)}
            className="w-full min-h-[48px] sm:min-h-[38px] inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--color-primary)] px-4 text-sm font-semibold text-[var(--color-on-primary)] hover:opacity-95 active:scale-[0.98] transition-all disabled:opacity-45 whitespace-nowrap"
          >
            <Printer className="h-4 w-4" strokeWidth={2} />
            Cetak / Simpan PDF (A4)
          </button>
        </div>
        {invalidRange && (
          <div
            role="alert"
            className="sm:col-span-2 lg:col-span-12 flex items-center gap-2 rounded-lg border border-[var(--color-danger)]/40 bg-[var(--color-danger-soft)] px-3 py-2 text-xs font-medium text-[var(--color-danger)]"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" strokeWidth={2} />
            Rentang tanggal tidak valid: "Dari Tanggal" tidak boleh lebih baru dari "Sampai Tanggal".
          </div>
        )}
        {remoteError && !invalidRange && (
          <div
            role="alert"
            className="sm:col-span-2 lg:col-span-12 flex items-center gap-2 rounded-lg border border-[var(--color-warning)]/40 bg-[var(--color-warning-soft)] px-3 py-2 text-xs font-medium text-[var(--color-warning)]"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" strokeWidth={2} />
            {remoteError}
          </div>
        )}
        {remoteLoading && !invalidRange && (
          <div className="sm:col-span-2 lg:col-span-12 text-xs text-[var(--color-text-secondary)]">
            Menghitung saldo awal &amp; mutasi dari Supabase...
          </div>
        )}
      </div>

      {/* Preview Sheet */}
      <div className="card-surface rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-[var(--color-border-default)] pb-4">
          <div>
            <p className="text-xs font-semibold text-[var(--color-text-muted)]">
              {companyName}
            </p>
            <h2 className="mt-0.5 text-lg font-bold text-[var(--color-text-primary)]">
              Kartu Stok — {selectedItem.name}
            </h2>
            <p className="mt-1 text-xs text-[var(--color-text-secondary)]">
              <span className="font-mono font-semibold">{selectedItem.sku}</span> ·{' '}
              {CATEGORY_LABELS[selectedItem.category]} · Rak{' '}
              <span className="font-mono">{selectedItem.defaultLocationCode}</span> · Satuan{' '}
              {selectedItem.unit}
            </p>
          </div>
          <div className="w-40 rounded-xl border border-[var(--color-border-default)] bg-white p-2 shrink-0">
            <BarcodeSvg value={selectedItem.sku} height={36} />
          </div>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-sm">
          <div className="rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-subtle)] p-3.5">
            <p className="text-[11px] font-medium text-[var(--color-text-secondary)]">Saldo Awal</p>
            <p className="mt-1 font-mono text-lg font-bold tabular-nums">
              {formatQty(summary.openingBalance, selectedItem.unit)}
            </p>
          </div>
          <div className="rounded-xl border border-[var(--color-success)]/20 bg-[var(--color-success-soft)] p-3.5">
            <p className="text-[11px] font-medium text-[var(--color-success)]">Total Masuk</p>
            <p className="mt-1 font-mono text-lg font-bold tabular-nums text-[var(--color-success)]">
              +{formatQty(summary.totalIn)}
            </p>
          </div>
          <div className="rounded-xl border border-[var(--color-danger)]/20 bg-[var(--color-danger-soft)] p-3.5">
            <p className="text-[11px] font-medium text-[var(--color-danger)]">Total Keluar</p>
            <p className="mt-1 font-mono text-lg font-bold tabular-nums text-[var(--color-danger)]">
              −{formatQty(summary.totalOut)}
            </p>
          </div>
          <div className="rounded-xl border border-[var(--color-warning)]/20 bg-[var(--color-warning-soft)] p-3.5">
            <p className="text-[11px] font-medium text-[var(--color-warning)]">Penyesuaian</p>
            <p className="mt-1 font-mono text-lg font-bold tabular-nums text-[var(--color-warning)]">
              {summary.totalAdjustNet > 0 ? '+' : summary.totalAdjustNet < 0 ? '−' : ''}
              {formatQty(Math.abs(summary.totalAdjustNet))}
            </p>
          </div>
          <div className="col-span-2 sm:col-span-1 rounded-xl border border-[var(--color-primary)]/20 bg-[var(--color-primary-soft)] p-3.5">
            <p className="text-[11px] font-medium text-[var(--color-primary)]">Saldo Akhir</p>
            <p className="mt-1 font-mono text-lg font-bold tabular-nums text-[var(--color-primary)]">
              {formatQty(summary.closingBalance, selectedItem.unit)}
            </p>
          </div>
        </div>

        {/* Ledger Table */}
        <div className="overflow-x-auto rounded-xl border border-[var(--color-border-default)]">
          <table className="w-full text-sm">
            <thead className="sticky top-0 z-10 bg-[var(--color-bg-subtle)]/95 backdrop-blur-sm">
              <tr className="border-b border-[var(--color-border-default)] text-left text-[11px] font-semibold text-[var(--color-text-secondary)]">
                <th className="py-2.5 pl-3.5 pr-3">Tanggal</th>
                <th className="py-2.5 px-3">Jenis</th>
                <th className="py-2.5 px-3">Lot / Lokasi</th>
                <th className="py-2.5 px-3">Dokumen &amp; Keterangan</th>
                <th className="py-2.5 px-3 text-right">Masuk</th>
                <th className="py-2.5 px-3 text-right">Keluar</th>
                <th className="py-2.5 pl-3 pr-3.5 text-right">Saldo</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--color-border-default)]">
              <tr className="bg-[var(--color-bg-subtle)]/50 text-xs font-semibold">
                <td colSpan={6} className="py-2.5 pr-3">
                  Saldo Awal per {formatDateID(startDate)}
                </td>
                <td className="py-2.5 pl-3 text-right font-mono tabular-nums">
                  {formatQty(summary.openingBalance)}
                </td>
              </tr>
              {summary.rows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-6 text-center text-sm text-[var(--color-text-muted)]">
                    Tidak ada pergerakan pada rentang tanggal ini.
                  </td>
                </tr>
              ) : (
                summary.rows.map((tx) => (
                  <tr key={tx.id}>
                    <td className="py-2.5 pr-3 text-xs whitespace-nowrap">
                      {formatDateID(tx.createdAt)}
                    </td>
                    <td className="py-2.5 px-3">
                      <TxTypeText type={tx.type} />
                    </td>
                    <td className="py-2.5 px-3 font-mono text-xs whitespace-nowrap text-[var(--color-text-secondary)]">
                      {tx.lotNumber} ·{' '}
                      {tx.fromLocation && tx.toLocation && tx.fromLocation !== tx.toLocation
                        ? `${tx.fromLocation} → ${tx.toLocation}`
                        : tx.toLocation || tx.fromLocation || '—'}
                    </td>
                    <td className="py-2.5 px-3 text-xs text-[var(--color-text-secondary)]">
                      <span className="font-mono text-[var(--color-text-primary)]">{tx.referenceDoc}</span> · {tx.counterparty}
                      {tx.reason ? ` (${tx.reason})` : ''}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[var(--color-success)]">
                      {tx.signedDelta > 0 ? `+${formatQty(tx.signedDelta)}` : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[var(--color-danger)]">
                      {tx.signedDelta < 0 ? `−${formatQty(Math.abs(tx.signedDelta))}` : '—'}
                    </td>
                    <td className="py-2.5 pl-3 text-right font-mono tabular-nums font-semibold">
                      {formatQty(tx.balanceAfter)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Active Positions Snapshot */}
        {activePositions.length > 0 && (
          <div className="border-t border-[var(--color-border-default)] pt-4">
            <h3 className="text-xs font-semibold text-[var(--color-text-secondary)] mb-2">
              Posisi Lot / Bin Aktif Saat Ini (Urutan FEFO)
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {activePositions.map((pos) => (
                <div
                  key={pos.id}
                  className="rounded-lg border border-[var(--color-border-default)] px-3 py-2 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0 font-mono">
                    <p className="font-semibold text-[var(--color-text-primary)] truncate">
                      {pos.lotNumber}
                    </p>
                    <p className="text-[var(--color-text-muted)] truncate">
                      {pos.locationCode}
                      {pos.expiryDate ? ` · Exp ${formatDateID(pos.expiryDate)}` : ''}
                    </p>
                  </div>
                  <span className="font-mono font-bold tabular-nums shrink-0">
                    {formatQty(pos.quantity, selectedItem.unit)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
