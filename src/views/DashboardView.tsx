import React, { useMemo } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Boxes,
  Clock,
  ShieldAlert,
  ShoppingCart,
} from 'lucide-react';
import { addDaysISO, classifyExpiry, formatDateID, getDateKeyWIB, getTodayWIB } from '../domain/dates';
import { formatQty } from '../domain/qty';
import { isActivePRStatus } from '../domain/validation';
import type {
  AppRoute,
  InventoryItem,
  InventoryTransaction,
  PurchaseRequest,
  StockBatch,
} from '../types/inventory';
import type { DashboardSummary } from '../services/mappers';
import { ExpiryLabel, StockStatusLabel, TxTypeText } from '../components/ui/StatusIndicators';
import type { TxModalMode } from '../components/modals/TransactionModal';

interface DashboardViewProps {
  items: InventoryItem[];
  batches: StockBatch[];
  transactions: InventoryTransaction[];
  purchaseRequests: PurchaseRequest[];
  warnDays: number;
  cautionDays: number;
  canEdit: boolean;
  summary?: DashboardSummary | null;
  onNavigate: (route: AppRoute) => void;
  onOpenTx: (mode: TxModalMode, itemId?: string) => void;
  onSelectItem: (itemId: string) => void;
  onJumpLowStock: () => void;
  onJumpFEFO: () => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  items,
  batches,
  transactions,
  purchaseRequests,
  warnDays,
  cautionDays,
  canEdit,
  summary,
  onNavigate,
  onOpenTx,
  onSelectItem,
  onJumpLowStock,
  onJumpFEFO,
}) => {
  const today = getTodayWIB();
  const activeItems = useMemo(() => items.filter((i) => i.isActive), [items]);
  const itemMap = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  const kpis = useMemo(() => {
    if (summary) {
      return {
        totalSkus: summary.totalSkus,
        lowOrOut: summary.lowOrOut,
        criticalAlert: summary.criticalAlert,
        expiringCount: summary.expiringCount,
        openPRs: summary.openPRs,
      };
    }
    const lowOrOut = activeItems.filter((i) => i.currentStock <= i.reorderPoint).length;
    const criticalAlert = activeItems.filter(
      (i) => i.criticality === 'critical' && i.currentStock <= i.reorderPoint
    ).length;
    const expiringCount = batches.filter((b) => {
      if (b.status === 'depleted' || b.quantity <= 0) return false;
      const cls = classifyExpiry(b.expiryDate, warnDays, cautionDays, today);
      return cls.status === 'expired' || cls.status === 'critical' || cls.status === 'warning';
    }).length;
    const openPRs = purchaseRequests.filter((p) => isActivePRStatus(p.status)).length;
    return {
      totalSkus: activeItems.length,
      lowOrOut,
      criticalAlert,
      expiringCount,
      openPRs,
    };
  }, [summary, activeItems, batches, purchaseRequests, warnDays, cautionDays, today]);

  const chartDays = useMemo(() => {
    if (summary && summary.chartDays.length > 0) {
      return summary.chartDays;
    }
    const days: Array<{ key: string; label: string; inCount: number; outCount: number }> = [];
    for (let i = 6; i >= 0; i--) {
      const key = addDaysISO(today, -i);
      const [y, m, d] = key.split('-').map(Number);
      const label = new Intl.DateTimeFormat('id-ID', {
        day: '2-digit',
        month: 'short',
        timeZone: 'UTC',
      }).format(new Date(Date.UTC(y, m - 1, d)));
      days.push({ key, label, inCount: 0, outCount: 0 });
    }
    const dayMap = new Map(days.map((d) => [d.key, d]));
    for (const tx of transactions) {
      const bucket = dayMap.get(getDateKeyWIB(tx.createdAt));
      if (!bucket) continue;
      if (tx.type === 'IN') bucket.inCount += 1;
      else if (tx.type === 'OUT') bucket.outCount += 1;
    }
    return days;
  }, [summary, transactions, today]);

  const maxBar = Math.max(
    1,
    ...chartDays.map((d) => Math.max(d.inCount, d.outCount))
  );

  const fefoAlerts = useMemo(() => {
    if (summary) {
      return summary.fefoAlerts.map((entry) => ({
        batch: entry.batch,
        item: {
          id: entry.itemId,
          name: entry.itemName,
          unit: entry.itemUnit,
        },
        exp: classifyExpiry(entry.batch.expiryDate, warnDays, cautionDays, today),
      }));
    }
    return batches
      .filter((b) => b.status !== 'depleted' && b.quantity > 0 && (b.expiryDate || b.status === 'quarantine'))
      .map((b) => ({
        batch: b,
        item: itemMap.get(b.itemId),
        exp: classifyExpiry(b.expiryDate, warnDays, cautionDays, today),
      }))
      .filter(
        (entry) =>
          entry.item &&
          (entry.batch.status === 'quarantine' ||
            entry.exp.status === 'expired' ||
            entry.exp.status === 'critical' ||
            entry.exp.status === 'warning')
      )
      .sort((a, b) => (a.exp.daysLeft ?? 999) - (b.exp.daysLeft ?? 999))
      .slice(0, 6);
  }, [summary, batches, itemMap, warnDays, cautionDays, today]);

  const priorityStock = useMemo(() => {
    if (summary) return summary.priorityStock;
    return activeItems
      .filter((i) => i.currentStock <= i.reorderPoint)
      .sort((a, b) => {
        const score = (it: InventoryItem) =>
          (it.currentStock <= 0 ? 0 : 10) + (it.criticality === 'critical' ? 0 : it.criticality === 'essential' ? 2 : 4);
        return score(a) - score(b);
      })
      .slice(0, 5);
  }, [summary, activeItems]);

  const recentTxs = summary ? summary.recentTransactions : transactions.slice(0, 6);

  return (
    <div className="space-y-6">
      {/* Action Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-sm text-[var(--color-text-secondary)]">
            Pantau saldo stok, antrean FEFO, spare part kritis, dan pergerakan harian gudang.
          </p>
        </div>
        {canEdit && (
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onOpenTx('IN')}
              className="min-h-[48px] sm:min-h-[40px] flex-1 sm:flex-none inline-flex items-center justify-center gap-2 rounded-lg bg-[var(--color-primary)] px-4 text-sm font-semibold text-[var(--color-on-primary)] hover:opacity-95 whitespace-nowrap"
            >
              <ArrowDownLeft className="h-4 w-4" strokeWidth={2} />
              Barang Masuk
            </button>
            <button
              type="button"
              onClick={() => onOpenTx('OUT')}
              className="min-h-[48px] sm:min-h-[40px] flex-1 sm:flex-none inline-flex items-center justify-center gap-2 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-4 text-sm font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] whitespace-nowrap"
            >
              <ArrowUpRight className="h-4 w-4" strokeWidth={2} />
              Barang Keluar
            </button>
          </div>
        )}
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <button
          type="button"
          onClick={() => onNavigate('inventory')}
          className="text-left rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-surface)] p-4 hover:border-[var(--color-border-strong)] transition-colors"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[var(--color-text-secondary)]">
              SKU Aktif
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--color-primary-soft)] text-[var(--color-primary)]">
              <Boxes className="h-4 w-4" strokeWidth={1.75} />
            </span>
          </div>
          <p className="mt-2 font-mono text-2xl sm:text-[28px] font-bold tabular-nums text-[var(--color-text-primary)]">
            {kpis.totalSkus}
          </p>
          <p className="mt-1 text-xs text-[var(--color-text-muted)]">
            Raw Material · MRO · Tools
          </p>
        </button>

        <button
          type="button"
          onClick={onJumpLowStock}
          className="text-left rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-surface)] p-4 hover:border-[var(--color-border-strong)] transition-colors"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[var(--color-text-secondary)]">
              Di Bawah ROP
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--color-warning-soft)] text-[var(--color-warning)]">
              <AlertTriangle className="h-4 w-4" strokeWidth={1.75} />
            </span>
          </div>
          <p className="mt-2 font-mono text-2xl sm:text-[28px] font-bold tabular-nums text-[var(--color-text-primary)]">
            {kpis.lowOrOut}
          </p>
          <p className="mt-1 text-xs text-[var(--color-danger)] font-medium">
            {kpis.criticalAlert} spare part / bahan kritis
          </p>
        </button>

        <button
          type="button"
          onClick={onJumpFEFO}
          className="text-left rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-surface)] p-4 hover:border-[var(--color-border-strong)] transition-colors"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[var(--color-text-secondary)]">
              Perhatian FEFO
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--color-danger-soft)] text-[var(--color-danger)]">
              <Clock className="h-4 w-4" strokeWidth={1.75} />
            </span>
          </div>
          <p className="mt-2 font-mono text-2xl sm:text-[28px] font-bold tabular-nums text-[var(--color-text-primary)]">
            {kpis.expiringCount}
          </p>
          <p className="mt-1 text-xs text-[var(--color-text-muted)]">
            Batch ≤ {cautionDays} hr / expired
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('reorder')}
          className="text-left rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-surface)] p-4 hover:border-[var(--color-border-strong)] transition-colors"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[var(--color-text-secondary)]">
              PR Aktif
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--color-info-soft)] text-[var(--color-info)]">
              <ShoppingCart className="h-4 w-4" strokeWidth={1.75} />
            </span>
          </div>
          <p className="mt-2 font-mono text-2xl sm:text-[28px] font-bold tabular-nums text-[var(--color-text-primary)]">
            {kpis.openPRs}
          </p>
          <p className="mt-1 text-xs text-[var(--color-text-muted)]">
            Draft, diajukan &amp; parsial
          </p>
        </button>
      </div>

      {/* Main Split: 7-day movement + FEFO Queue */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <section className="lg:col-span-7 rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-surface)] p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-5">
            <div>
              <h2 className="text-base font-semibold text-[var(--color-text-primary)]">
                Aktivitas Pergerakan 7 Hari Terakhir
              </h2>
              <p className="text-xs text-[var(--color-text-muted)]">
                Jumlah transaksi Barang Masuk (IN) dan Keluar (OUT)
              </p>
            </div>
            <div className="flex items-center gap-4 text-xs font-medium text-[var(--color-text-secondary)]">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs bg-[var(--color-success)]" />
                Masuk
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs bg-[var(--color-danger)]" />
                Keluar
              </span>
            </div>
          </div>

          <div className="w-full h-44">
            <svg
              viewBox="0 0 700 170"
              className="w-full h-full"
              role="img"
              aria-label="Grafik aktivitas barang masuk dan keluar 7 hari terakhir"
            >
              <line x1="0" y1="136" x2="700" y2="136" stroke="var(--color-border-default)" strokeWidth="1" />
              {chartDays.map((day, idx) => {
                const centerX = idx * 100 + 50;
                const inH = day.inCount > 0 ? Math.max(12, Math.round((day.inCount / maxBar) * 98)) : 3;
                const outH = day.outCount > 0 ? Math.max(12, Math.round((day.outCount / maxBar) * 98)) : 3;
                return (
                  <g key={day.key}>
                    <rect
                      x={centerX - 18}
                      y={136 - inH}
                      width="15"
                      height={inH}
                      rx="3"
                      fill="var(--color-success)"
                      opacity={day.inCount > 0 ? 1 : 0.2}
                    >
                      <title>{`${day.label} — Masuk: ${day.inCount}`}</title>
                    </rect>
                    {day.inCount > 0 && (
                      <text
                        x={centerX - 10.5}
                        y={131 - inH}
                        textAnchor="middle"
                        fontSize="11"
                        fontWeight="600"
                        fill="var(--color-success)"
                        fontFamily="var(--font-mono)"
                      >
                        {day.inCount}
                      </text>
                    )}
                    <rect
                      x={centerX + 3}
                      y={136 - outH}
                      width="15"
                      height={outH}
                      rx="3"
                      fill="var(--color-danger)"
                      opacity={day.outCount > 0 ? 1 : 0.2}
                    >
                      <title>{`${day.label} — Keluar: ${day.outCount}`}</title>
                    </rect>
                    {day.outCount > 0 && (
                      <text
                        x={centerX + 10.5}
                        y={131 - outH}
                        textAnchor="middle"
                        fontSize="11"
                        fontWeight="600"
                        fill="var(--color-danger)"
                        fontFamily="var(--font-mono)"
                      >
                        {day.outCount}
                      </text>
                    )}
                    <text
                      x={centerX}
                      y="158"
                      textAnchor="middle"
                      fontSize="12"
                      fill="var(--color-text-muted)"
                      fontFamily="var(--font-mono)"
                    >
                      {day.label}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        </section>

        <section className="lg:col-span-5 rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-surface)] p-5 flex flex-col">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h2 className="text-base font-semibold text-[var(--color-text-primary)]">
              Antrean FEFO &amp; Karantina
            </h2>
            <span className="text-xs text-[var(--color-text-muted)]">Prioritas tanggal</span>
          </div>

          {fefoAlerts.length === 0 ? (
            <p className="text-sm text-[var(--color-text-secondary)] py-6">
              Semua batch aktif berada dalam masa simpan aman.
            </p>
          ) : (
            <div className="divide-y divide-[var(--color-border-default)] flex-1">
              {fefoAlerts.map(({ batch, item, exp }) => (
                <button
                  key={batch.id}
                  type="button"
                  onClick={() => item && onSelectItem(item.id)}
                  className="w-full py-3 text-left hover:bg-[var(--color-bg-subtle)]/60 -mx-2 px-2 rounded-lg transition-colors flex items-start justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[var(--color-text-primary)] truncate">
                      {item?.name}
                    </p>
                    <p className="mt-0.5 text-xs font-mono text-[var(--color-text-secondary)] truncate">
                      {batch.lotNumber} · {batch.locationCode}
                      {batch.expiryDate ? ` · ${formatDateID(batch.expiryDate)}` : ''}
                    </p>
                    <div className="mt-1">
                      {batch.status === 'quarantine' ? (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--color-info)]">
                          <ShieldAlert className="h-3.5 w-3.5" strokeWidth={2} />
                          Karantina
                        </span>
                      ) : (
                        <ExpiryLabel status={exp.status} daysLeft={exp.daysLeft} />
                      )}
                    </div>
                  </div>
                  <span className="font-mono text-xs font-semibold tabular-nums text-[var(--color-text-primary)] shrink-0">
                    {formatQty(batch.quantity, item?.unit)}
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Bottom Split: Priority Reorder & Recent Ledger */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <section className="lg:col-span-5 rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-surface)] p-5">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h2 className="text-base font-semibold text-[var(--color-text-primary)]">
              Prioritas Reorder
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('reorder')}
              className="text-xs font-semibold text-[var(--color-primary)] hover:underline whitespace-nowrap"
            >
              Kelola PR
            </button>
          </div>
          {priorityStock.length === 0 ? (
            <p className="text-sm text-[var(--color-text-secondary)] py-4">
              Seluruh stok berada di atas Reorder Point.
            </p>
          ) : (
            <div className="divide-y divide-[var(--color-border-default)]">
              {priorityStock.map((it) => (
                <button
                  key={it.id}
                  type="button"
                  onClick={() => onSelectItem(it.id)}
                  className="w-full py-3 text-left hover:bg-[var(--color-bg-subtle)]/60 -mx-2 px-2 rounded-lg flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[var(--color-text-primary)] truncate">
                      {it.name}
                    </p>
                    <div className="mt-0.5 flex items-center gap-2 text-xs text-[var(--color-text-muted)]">
                      <span className="font-mono">{it.sku}</span>
                      <span aria-hidden="true">·</span>
                      <StockStatusLabel item={it} />
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="font-mono text-sm font-bold tabular-nums text-[var(--color-text-primary)]">
                      {formatQty(it.currentStock, it.unit)}
                    </p>
                    <p className="font-mono text-[11px] tabular-nums text-[var(--color-text-muted)]">
                      ROP {formatQty(it.reorderPoint)}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="lg:col-span-7 rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-surface)] p-5">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h2 className="text-base font-semibold text-[var(--color-text-primary)]">
              Mutasi Terbaru
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('transactions')}
              className="text-xs font-semibold text-[var(--color-primary)] hover:underline whitespace-nowrap"
            >
              Lihat Semua
            </button>
          </div>
          {recentTxs.length === 0 ? (
            <p className="text-sm text-[var(--color-text-secondary)] py-4">
              Belum ada mutasi stok tercatat.
            </p>
          ) : (
            <>
              {/* Mobile Cards — prevents horizontal clipping of Jumlah */}
              <div className="md:hidden divide-y divide-[var(--color-border-default)]">
                {recentTxs.map((tx) => (
                  <div key={tx.id} className="py-3 flex items-start justify-between gap-3">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2">
                        <TxTypeText type={tx.type} />
                      </div>
                      <p className="text-sm font-medium text-[var(--color-text-primary)] truncate">
                        {tx.itemName}
                      </p>
                      <p className="font-mono text-[11px] text-[var(--color-text-muted)] truncate">
                        {tx.lotNumber} · {tx.referenceDoc || '—'}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 font-mono text-sm tabular-nums font-bold whitespace-nowrap ${
                        tx.signedDelta > 0
                          ? 'text-[var(--color-success)]'
                          : tx.signedDelta < 0
                            ? 'text-[var(--color-danger)]'
                            : 'text-[var(--color-info)]'
                      }`}
                    >
                      {tx.signedDelta > 0 ? '+' : tx.signedDelta < 0 ? '−' : ''}
                      {formatQty(tx.qty, tx.unit)}
                    </span>
                  </div>
                ))}
              </div>

              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-[var(--color-border-default)] text-left text-[11px] font-semibold text-[var(--color-text-muted)]">
                      <th className="py-2 pr-3">Jenis</th>
                      <th className="py-2 pr-3">Barang</th>
                      <th className="py-2 pr-3">Lot / Ref</th>
                      <th className="py-2 text-right">Jumlah</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--color-border-default)]">
                    {recentTxs.map((tx) => (
                      <tr key={tx.id} className="hover:bg-[var(--color-bg-subtle)]/50">
                        <td className="py-2.5 pr-3">
                          <TxTypeText type={tx.type} />
                        </td>
                        <td className="py-2.5 pr-3 max-w-[200px] truncate text-[var(--color-text-primary)]">
                          {tx.itemName}
                        </td>
                        <td className="py-2.5 pr-3 font-mono text-xs text-[var(--color-text-secondary)] whitespace-nowrap">
                          {tx.lotNumber} · {tx.referenceDoc}
                        </td>
                        <td className="py-2.5 text-right font-mono tabular-nums font-semibold whitespace-nowrap">
                          <span
                            className={
                              tx.signedDelta > 0
                                ? 'text-[var(--color-success)]'
                                : tx.signedDelta < 0
                                  ? 'text-[var(--color-danger)]'
                                  : 'text-[var(--color-info)]'
                            }
                          >
                            {tx.signedDelta > 0 ? '+' : tx.signedDelta < 0 ? '−' : ''}
                            {formatQty(tx.qty, tx.unit)}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
};
