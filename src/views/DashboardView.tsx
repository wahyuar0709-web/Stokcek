import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  BarChart3,
  Boxes,
  Clock,
  List,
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
  const [activeChartIdx, setActiveChartIdx] = useState<number | null>(null);
  const [chartMode, setChartMode] = useState<'chart' | 'summary'>('chart');
  const activeItems = useMemo(() => items.filter((i) => i.isActive), [items]);
  const itemMap = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  const todayFormatted = useMemo(() => {
    const [y, m, d] = today.split('-').map(Number);
    return new Intl.DateTimeFormat('id-ID', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(Date.UTC(y, m - 1, d)));
  }, [today]);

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

  const activeBatchCount = useMemo(
    () => batches.filter((b) => b.status !== 'depleted' && b.quantity > 0).length,
    [batches]
  );

  const stockHealthPct =
    kpis.totalSkus > 0
      ? Math.max(0, Math.min(100, Math.round(((kpis.totalSkus - kpis.lowOrOut) / kpis.totalSkus) * 100)))
      : 100;
  const lowPct =
    kpis.totalSkus > 0 ? Math.min(100, Math.round((kpis.lowOrOut / kpis.totalSkus) * 100)) : 0;
  const fefoPct =
    activeBatchCount > 0 ? Math.min(100, Math.round((kpis.expiringCount / activeBatchCount) * 100)) : 0;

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
  const yTickMax = Math.max(2, Math.ceil(maxBar / 2) * 2);
  const yTickMid = Math.round(yTickMax / 2);

  const chartTotals = useMemo(() => {
    let totalIn = 0;
    let totalOut = 0;
    let busiest = chartDays[0] ?? null;
    for (const d of chartDays) {
      totalIn += d.inCount;
      totalOut += d.outCount;
      if (busiest && d.inCount + d.outCount > busiest.inCount + busiest.outCount) {
        busiest = d;
      }
    }
    return {
      totalIn,
      totalOut,
      net: totalIn - totalOut,
      busiestLabel: busiest && busiest.inCount + busiest.outCount > 0 ? busiest.label : '—',
      busiestCount: busiest ? busiest.inCount + busiest.outCount : 0,
    };
  }, [chartDays]);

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

  const activeDay = activeChartIdx !== null ? chartDays[activeChartIdx] : null;

  return (
    <div className="space-y-6">
      {/* Operational Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-1">
        <div className="space-y-1">
          <p className="text-xs font-semibold text-[var(--color-primary)]">
            {todayFormatted}
          </p>
          <p className="text-sm leading-relaxed text-[var(--color-text-secondary)] max-w-2xl">
            Pantau kesehatan stok, antrean FEFO, spare part kritis, dan pergerakan harian gudang dalam satu layar.
          </p>
        </div>
        {canEdit && (
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onOpenTx('IN')}
              className="min-h-[48px] sm:min-h-[40px] flex-1 sm:flex-none inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--color-primary)] px-4 text-sm font-semibold text-[var(--color-on-primary)] shadow-sm hover:bg-[var(--color-primary-hover)] active:scale-[0.985] transition-all whitespace-nowrap"
            >
              <ArrowDownLeft className="h-4 w-4" strokeWidth={2} />
              Barang Masuk
            </button>
            <button
              type="button"
              onClick={() => onOpenTx('OUT')}
              className="min-h-[48px] sm:min-h-[40px] flex-1 sm:flex-none inline-flex items-center justify-center gap-2 rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-4 text-sm font-semibold text-[var(--color-text-primary)] shadow-[var(--color-shadow-card)] hover:bg-[var(--color-bg-subtle)] active:scale-[0.985] transition-all whitespace-nowrap"
            >
              <ArrowUpRight className="h-4 w-4" strokeWidth={2} />
              Barang Keluar
            </button>
          </div>
        )}
      </div>

      {/* KPI Strip with Micro Ratio Bars */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <button
          type="button"
          onClick={() => onNavigate('inventory')}
          className="text-left rounded-2xl card-interactive p-4 sm:p-5 flex flex-col justify-between"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[var(--color-text-secondary)]">
              SKU Aktif
            </span>
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--color-primary-soft)] text-[var(--color-primary)]">
              <Boxes className="h-[18px] w-[18px]" strokeWidth={1.75} />
            </span>
          </div>
          <p className="mt-3 font-mono text-2xl sm:text-[30px] font-bold tracking-tight tabular-nums text-[var(--color-text-primary)]">
            {kpis.totalSkus.toLocaleString('id-ID')}
          </p>
          <div className="mt-3 space-y-1.5">
            <div className="h-1.5 w-full rounded-full bg-[var(--color-bg-subtle)] overflow-hidden">
              <div
                className="h-full rounded-full bg-[var(--color-success)]"
                style={{ width: `${stockHealthPct}%` }}
              />
            </div>
            <p className="text-xs text-[var(--color-text-muted)]">
              <span className="font-mono font-semibold text-[var(--color-text-primary)]">{stockHealthPct}%</span> di atas ROP
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={onJumpLowStock}
          className="text-left rounded-2xl card-interactive p-4 sm:p-5 flex flex-col justify-between"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[var(--color-text-secondary)]">
              Di Bawah ROP
            </span>
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--color-warning-soft)] text-[var(--color-warning)]">
              <AlertTriangle className="h-[18px] w-[18px]" strokeWidth={1.75} />
            </span>
          </div>
          <p className="mt-3 font-mono text-2xl sm:text-[30px] font-bold tracking-tight tabular-nums text-[var(--color-text-primary)]">
            {kpis.lowOrOut.toLocaleString('id-ID')}
          </p>
          <div className="mt-3 space-y-1.5">
            <div className="h-1.5 w-full rounded-full bg-[var(--color-bg-subtle)] overflow-hidden">
              <div
                className="h-full rounded-full bg-[var(--color-warning)]"
                style={{ width: `${lowPct}%` }}
              />
            </div>
            <p className="text-xs text-[var(--color-danger)] font-medium truncate">
              {kpis.criticalAlert} spare part / bahan kritis
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={onJumpFEFO}
          className="text-left rounded-2xl card-interactive p-4 sm:p-5 flex flex-col justify-between"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[var(--color-text-secondary)]">
              Perhatian FEFO
            </span>
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--color-danger-soft)] text-[var(--color-danger)]">
              <Clock className="h-[18px] w-[18px]" strokeWidth={1.75} />
            </span>
          </div>
          <p className="mt-3 font-mono text-2xl sm:text-[30px] font-bold tracking-tight tabular-nums text-[var(--color-text-primary)]">
            {kpis.expiringCount.toLocaleString('id-ID')}
          </p>
          <div className="mt-3 space-y-1.5">
            <div className="h-1.5 w-full rounded-full bg-[var(--color-bg-subtle)] overflow-hidden">
              <div
                className="h-full rounded-full bg-[var(--color-danger)]"
                style={{ width: `${kpis.expiringCount > 0 ? Math.max(4, fefoPct) : 0}%` }}
              />
            </div>
            <p className="text-xs text-[var(--color-text-muted)] truncate">
              Batch ≤ {cautionDays} hr / expired
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('reorder')}
          className="text-left rounded-2xl card-interactive p-4 sm:p-5 flex flex-col justify-between"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[var(--color-text-secondary)]">
              PR Aktif
            </span>
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--color-info-soft)] text-[var(--color-info)]">
              <ShoppingCart className="h-[18px] w-[18px]" strokeWidth={1.75} />
            </span>
          </div>
          <p className="mt-3 font-mono text-2xl sm:text-[30px] font-bold tracking-tight tabular-nums text-[var(--color-text-primary)]">
            {kpis.openPRs.toLocaleString('id-ID')}
          </p>
          <p className="mt-3 text-xs text-[var(--color-text-muted)] truncate">
            Draft, diajukan &amp; parsial
          </p>
        </button>
      </div>

      {/* Main Split: Interactive 7-day movement + FEFO Queue */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <section className="lg:col-span-7 rounded-2xl card-surface p-5 flex flex-col">
          <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
            <div>
              <h2 className="text-base font-bold tracking-tight text-[var(--color-text-primary)]">
                Aktivitas Pergerakan 7 Hari Terakhir
              </h2>
              <p className="text-xs text-[var(--color-text-muted)]">
                Transaksi Barang Masuk (IN) dan Keluar (OUT) · ketuk batang untuk rincian
              </p>
            </div>
            <div className="flex items-center gap-1 rounded-xl bg-[var(--color-bg-subtle)] p-1">
              <button
                type="button"
                aria-pressed={chartMode === 'chart'}
                onClick={() => setChartMode('chart')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-all whitespace-nowrap ${
                  chartMode === 'chart'
                    ? 'bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] shadow-xs'
                    : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
                }`}
              >
                <BarChart3 className="h-3.5 w-3.5" strokeWidth={1.75} />
                Grafik
              </button>
              <button
                type="button"
                aria-pressed={chartMode === 'summary'}
                onClick={() => setChartMode('summary')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-all whitespace-nowrap ${
                  chartMode === 'summary'
                    ? 'bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] shadow-xs'
                    : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
                }`}
              >
                <List className="h-3.5 w-3.5" strokeWidth={1.75} />
                Ringkasan
              </button>
            </div>
          </div>

          {chartMode === 'summary' ? (
            <div className="flex-1 flex flex-col justify-between gap-4 py-1 anim-fade-in">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="rounded-xl bg-[var(--color-bg-subtle)]/70 p-3.5">
                  <p className="text-[11px] font-semibold text-[var(--color-text-muted)]">Total Masuk</p>
                  <p className="mt-1 font-mono text-xl font-bold tabular-nums text-[var(--color-success)]">
                    +{chartTotals.totalIn}
                  </p>
                </div>
                <div className="rounded-xl bg-[var(--color-bg-subtle)]/70 p-3.5">
                  <p className="text-[11px] font-semibold text-[var(--color-text-muted)]">Total Keluar</p>
                  <p className="mt-1 font-mono text-xl font-bold tabular-nums text-[var(--color-danger)]">
                    −{chartTotals.totalOut}
                  </p>
                </div>
                <div className="rounded-xl bg-[var(--color-bg-subtle)]/70 p-3.5">
                  <p className="text-[11px] font-semibold text-[var(--color-text-muted)]">Arus Bersih</p>
                  <p className="mt-1 font-mono text-xl font-bold tabular-nums text-[var(--color-text-primary)]">
                    {chartTotals.net > 0 ? `+${chartTotals.net}` : chartTotals.net}
                  </p>
                </div>
                <div className="rounded-xl bg-[var(--color-bg-subtle)]/70 p-3.5">
                  <p className="text-[11px] font-semibold text-[var(--color-text-muted)]">Tersibuk</p>
                  <p className="mt-1 font-mono text-base font-bold text-[var(--color-primary)]">
                    {chartTotals.busiestLabel}
                  </p>
                  <p className="text-[11px] font-mono text-[var(--color-text-muted)]">
                    {chartTotals.busiestCount} transaksi
                  </p>
                </div>
              </div>
              <div className="divide-y divide-[var(--color-border-default)] text-xs">
                {chartDays.map((d) => (
                  <div key={d.key} className="flex items-center justify-between py-2 font-mono tabular-nums">
                    <span className="text-[var(--color-text-secondary)]">{d.label}</span>
                    <div className="flex items-center gap-4">
                      <span className="text-[var(--color-success)]">IN {d.inCount}</span>
                      <span className="text-[var(--color-danger)]">OUT {d.outCount}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="flex-1 flex flex-col justify-between gap-3 anim-fade-in">
              {/* Interactive Legend / Active Day Readout */}
              <div className="flex flex-wrap items-center justify-between gap-2 min-h-[28px] text-xs">
                <div className="flex items-center gap-4 font-medium text-[var(--color-text-secondary)]">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-xs bg-[var(--color-success)]" />
                    Masuk ({chartTotals.totalIn})
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-xs bg-[var(--color-danger)]" />
                    Keluar ({chartTotals.totalOut})
                  </span>
                </div>
                {activeDay ? (
                  <div className="inline-flex items-center gap-2 font-mono tabular-nums rounded-lg bg-[var(--color-bg-subtle)] px-2.5 py-1 text-[11px] text-[var(--color-text-primary)] anim-fade-in">
                    <span className="font-semibold">{activeDay.label}</span>
                    <span aria-hidden="true" className="text-[var(--color-text-muted)]">·</span>
                    <span className="text-[var(--color-success)] font-semibold">IN {activeDay.inCount}</span>
                    <span className="text-[var(--color-danger)] font-semibold">OUT {activeDay.outCount}</span>
                    <span aria-hidden="true" className="text-[var(--color-text-muted)]">·</span>
                    <span>
                      Δ {activeDay.inCount - activeDay.outCount > 0 ? `+${activeDay.inCount - activeDay.outCount}` : activeDay.inCount - activeDay.outCount}
                    </span>
                  </div>
                ) : (
                  <span className="text-[11px] text-[var(--color-text-muted)]">
                    Sorot / ketuk batang untuk detail harian
                  </span>
                )}
              </div>

              <div className="w-full h-52">
                <svg
                  viewBox="0 0 700 200"
                  className="w-full h-full"
                  role="group"
                  aria-label="Grafik aktivitas barang masuk dan keluar 7 hari terakhir"
                  onMouseLeave={() => setActiveChartIdx(null)}
                >
                  {/* Gridlines + Y-axis labels */}
                  {[
                    { y: 24, val: yTickMax },
                    { y: 92, val: yTickMid },
                    { y: 160, val: 0 },
                  ].map((tick) => (
                    <g key={tick.val}>
                      <line
                        x1="36"
                        y1={tick.y}
                        x2="692"
                        y2={tick.y}
                        stroke="var(--color-border-default)"
                        strokeWidth="1"
                        strokeDasharray={tick.val === 0 ? undefined : '4 4'}
                      />
                      <text
                        x="28"
                        y={tick.y + 4}
                        textAnchor="end"
                        fontSize="11"
                        fill="var(--color-text-muted)"
                        fontFamily="var(--font-mono)"
                      >
                        {tick.val}
                      </text>
                    </g>
                  ))}

                  {chartDays.map((day, idx) => {
                    const slotW = (692 - 36) / chartDays.length;
                    const slotX = 36 + idx * slotW;
                    const centerX = slotX + slotW / 2;
                    const inH = day.inCount > 0 ? Math.max(8, Math.round((day.inCount / yTickMax) * 136)) : 3;
                    const outH = day.outCount > 0 ? Math.max(8, Math.round((day.outCount / yTickMax) * 136)) : 3;
                    const isFocused = activeChartIdx === idx;
                    const dimmed = activeChartIdx !== null && !isFocused;

                    return (
                      <g
                        key={day.key}
                        tabIndex={0}
                        role="button"
                        aria-label={`${day.label}: Masuk ${day.inCount}, Keluar ${day.outCount}`}
                        className="cursor-pointer"
                        onMouseEnter={() => setActiveChartIdx(idx)}
                        onFocus={() => setActiveChartIdx(idx)}
                        onBlur={() => setActiveChartIdx(null)}
                        onClick={() => setActiveChartIdx((prev) => (prev === idx ? null : idx))}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setActiveChartIdx((prev) => (prev === idx ? null : idx));
                          }
                        }}
                      >
                        <rect
                          x={slotX + 4}
                          y={16}
                          width={slotW - 8}
                          height={176}
                          rx="10"
                          fill="var(--color-primary-soft)"
                          opacity={isFocused ? 0.55 : 0}
                          style={{ transition: 'opacity 150ms ease' }}
                        />
                        <rect
                          x={centerX - 18}
                          y={160 - inH}
                          width="15"
                          height={inH}
                          rx="4"
                          fill="var(--color-success)"
                          opacity={day.inCount > 0 ? (dimmed ? 0.45 : 1) : 0.18}
                          style={{ transition: 'opacity 150ms ease' }}
                        />
                        {day.inCount > 0 && (isFocused || activeChartIdx === null) && (
                          <text
                            x={centerX - 10.5}
                            y={154 - inH}
                            textAnchor="middle"
                            fontSize="10.5"
                            fontWeight="600"
                            fill="var(--color-success)"
                            fontFamily="var(--font-mono)"
                          >
                            {day.inCount}
                          </text>
                        )}
                        <rect
                          x={centerX + 3}
                          y={160 - outH}
                          width="15"
                          height={outH}
                          rx="4"
                          fill="var(--color-danger)"
                          opacity={day.outCount > 0 ? (dimmed ? 0.45 : 1) : 0.18}
                          style={{ transition: 'opacity 150ms ease' }}
                        />
                        {day.outCount > 0 && (isFocused || activeChartIdx === null) && (
                          <text
                            x={centerX + 10.5}
                            y={154 - outH}
                            textAnchor="middle"
                            fontSize="10.5"
                            fontWeight="600"
                            fill="var(--color-danger)"
                            fontFamily="var(--font-mono)"
                          >
                            {day.outCount}
                          </text>
                        )}
                        <text
                          x={centerX}
                          y="182"
                          textAnchor="middle"
                          fontSize="11.5"
                          fontWeight={isFocused ? '700' : '500'}
                          fill={isFocused ? 'var(--color-text-primary)' : 'var(--color-text-muted)'}
                          fontFamily="var(--font-mono)"
                        >
                          {day.label}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              </div>
            </div>
          )}
        </section>

        <section className="lg:col-span-5 rounded-2xl card-surface p-5 flex flex-col">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h2 className="text-base font-bold tracking-tight text-[var(--color-text-primary)]">
              Antrean FEFO &amp; Karantina
            </h2>
            <span className="text-xs text-[var(--color-text-muted)]">Prioritas tanggal</span>
          </div>

          {fefoAlerts.length === 0 ? (
            <div className="flex-1 flex items-center justify-center py-8 text-center">
              <p className="text-sm text-[var(--color-text-secondary)]">
                Semua batch aktif berada dalam masa simpan aman.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[var(--color-border-default)] flex-1">
              {fefoAlerts.map(({ batch, item, exp }) => (
                <button
                  key={batch.id}
                  type="button"
                  onClick={() => item && onSelectItem(item.id)}
                  className="w-full py-3 text-left hover:bg-[var(--color-bg-subtle)]/65 -mx-2 px-2 rounded-xl transition-colors flex items-start justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[var(--color-text-primary)] truncate">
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
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <section className="xl:col-span-5 rounded-2xl card-surface p-5">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h2 className="text-base font-bold tracking-tight text-[var(--color-text-primary)]">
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
            <p className="text-sm text-[var(--color-text-secondary)] py-6 text-center">
              Seluruh stok berada di atas Reorder Point.
            </p>
          ) : (
            <div className="divide-y divide-[var(--color-border-default)]">
              {priorityStock.map((it) => {
                const ratio =
                  it.reorderPoint > 0
                    ? Math.max(0, Math.min(100, Math.round((it.currentStock / it.reorderPoint) * 100)))
                    : 0;
                return (
                  <button
                    key={it.id}
                    type="button"
                    onClick={() => onSelectItem(it.id)}
                    className="w-full py-3 text-left hover:bg-[var(--color-bg-subtle)]/65 -mx-2 px-2 rounded-xl transition-colors flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div>
                        <p className="text-sm font-semibold text-[var(--color-text-primary)] truncate">
                          {it.name}
                        </p>
                        <div className="mt-0.5 flex items-center gap-2 text-xs text-[var(--color-text-muted)]">
                          <span className="font-mono">{it.sku}</span>
                          <span aria-hidden="true">·</span>
                          <StockStatusLabel item={it} />
                        </div>
                      </div>
                      <div className="h-1 w-full max-w-[180px] rounded-full bg-[var(--color-bg-subtle)] overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            it.currentStock <= 0 ? 'bg-[var(--color-danger)]' : 'bg-[var(--color-warning)]'
                          }`}
                          style={{ width: `${ratio}%` }}
                        />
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
                );
              })}
            </div>
          )}
        </section>

        <section className="xl:col-span-7 rounded-2xl card-surface p-5">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h2 className="text-base font-bold tracking-tight text-[var(--color-text-primary)]">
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
                      <th className="py-2 pr-3 xl:hidden 2xl:table-cell">Lot / Ref</th>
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
                        <td className="py-2.5 pr-3 font-mono text-xs text-[var(--color-text-secondary)] whitespace-nowrap xl:hidden 2xl:table-cell">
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
