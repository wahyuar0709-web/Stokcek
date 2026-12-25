import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Download,
  History,
  Paperclip,
  Search,
} from 'lucide-react';
import { formatDateTimeID } from '../domain/dates';
import { formatQty } from '../domain/qty';
import type { InventoryTransaction, TransactionType } from '../types/inventory';
import { TX_TYPE_LABELS } from '../types/inventory';
import { AuthImage } from '../components/ui/AuthImage';
import { EmptyState } from '../components/ui/EmptyState';
import { Modal } from '../components/ui/Modal';
import { TxTypeText } from '../components/ui/StatusIndicators';
import type { TxModalMode } from '../components/modals/TransactionModal';

export interface TransactionsServerPagination {
  page: number;
  pageSize: number;
  totalCount: number;
  loading: boolean;
  typeFilter: 'all' | TransactionType;
  search: string;
  onPageChange: (nextPage: number) => void;
  onFilterChange: (nextType: 'all' | TransactionType, nextSearch: string) => void;
}

interface TransactionsViewProps {
  transactions: InventoryTransaction[];
  canEdit: boolean;
  onOpenTx: (mode: TxModalMode) => void;
  onSelectItem: (itemId: string) => void;
  serverPagination?: TransactionsServerPagination;
}

export const TransactionsView: React.FC<TransactionsViewProps> = ({
  transactions,
  canEdit,
  onOpenTx,
  onSelectItem,
  serverPagination,
}) => {
  const [localTypeFilter, setLocalTypeFilter] = useState<'all' | TransactionType>('all');
  const [localQuery, setLocalQuery] = useState('');
  const [serverDraftQuery, setServerDraftQuery] = useState(serverPagination?.search ?? '');
  const [previewTx, setPreviewTx] = useState<InventoryTransaction | null>(null);

  const typeFilter = serverPagination ? serverPagination.typeFilter : localTypeFilter;
  const query = serverPagination ? serverDraftQuery : localQuery;
  const hasServerPagination = Boolean(serverPagination);
  const serverSearch = serverPagination?.search ?? '';
  const serverTypeFilter = serverPagination?.typeFilter ?? 'all';
  const serverOnFilterChange = serverPagination?.onFilterChange;

  // Keep draft search synced if parent resets it externally
  useEffect(() => {
    if (hasServerPagination) {
      setServerDraftQuery(serverSearch);
    }
  }, [hasServerPagination, serverSearch]);

  // Debounce server search calls by 250ms
  useEffect(() => {
    if (!hasServerPagination || !serverOnFilterChange) return;
    const trimmed = serverDraftQuery.trim();
    if (trimmed === serverSearch.trim()) return;
    const timer = window.setTimeout(() => {
      serverOnFilterChange(serverTypeFilter, trimmed);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [hasServerPagination, serverDraftQuery, serverSearch, serverTypeFilter, serverOnFilterChange]);

  const filtered = useMemo(() => {
    if (serverPagination) return transactions;
    const q = localQuery.trim().toLowerCase();
    return transactions.filter((tx) => {
      if (localTypeFilter !== 'all' && tx.type !== localTypeFilter) return false;
      if (q) {
        const hay = [
          tx.id,
          tx.sku,
          tx.itemName,
          tx.lotNumber,
          tx.referenceDoc,
          tx.counterparty,
          tx.actorName,
          tx.fromLocation ?? '',
          tx.toLocation ?? '',
          tx.reason,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [serverPagination, transactions, localTypeFilter, localQuery]);

  const totalPages = serverPagination
    ? Math.max(1, Math.ceil(serverPagination.totalCount / Math.max(1, serverPagination.pageSize)))
    : 1;

  const handleExportCSV = () => {
    const headers = [
      'ID Transaksi',
      'Waktu',
      'Jenis',
      'SKU',
      'Nama Barang',
      'Lot',
      'Jumlah',
      'Satuan',
      'Saldo Sebelum',
      'Saldo Sesudah',
      'Dari Lokasi',
      'Ke Lokasi',
      'Dokumen',
      'Pihak Terkait',
      'Alasan',
      'Petugas',
    ];
    const escape = (val: string | number | undefined) => {
      const raw = String(val ?? '');
      const safe =
        typeof val === 'string' && /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const rows = filtered.map((tx) =>
      [
        tx.id,
        formatDateTimeID(tx.createdAt),
        TX_TYPE_LABELS[tx.type],
        tx.sku,
        tx.itemName,
        tx.lotNumber,
        tx.signedDelta !== 0 ? tx.signedDelta : tx.qty,
        tx.unit,
        tx.balanceBefore,
        tx.balanceAfter,
        tx.fromLocation ?? '',
        tx.toLocation ?? '',
        tx.referenceDoc,
        tx.counterparty,
        tx.reason,
        tx.actorName,
      ]
        .map(escape)
        .join(',')
    );
    const csv = '\uFEFF' + [headers.map(escape).join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `stokcek-ledger-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <p className="text-sm text-[var(--color-text-secondary)]">
          Ledger transaksi bersifat permanen (<em>immutable</em>) — koreksi saldo selalu melalui penyesuaian baru.
        </p>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {canEdit && (
            <>
              <button
                type="button"
                onClick={() => onOpenTx('IN')}
                className="min-h-[48px] sm:min-h-[40px] inline-flex items-center gap-1.5 rounded-lg bg-[var(--color-success)] px-3.5 text-sm font-semibold text-[var(--color-on-success)] hover:opacity-95 whitespace-nowrap"
              >
                <ArrowDownLeft className="h-4 w-4" strokeWidth={2} />
                IN
              </button>
              <button
                type="button"
                onClick={() => onOpenTx('OUT')}
                className="min-h-[48px] sm:min-h-[40px] inline-flex items-center gap-1.5 rounded-lg bg-[var(--color-danger)] px-3.5 text-sm font-semibold text-[var(--color-on-danger)] hover:opacity-95 whitespace-nowrap"
              >
                <ArrowUpRight className="h-4 w-4" strokeWidth={2} />
                OUT
              </button>
              <button
                type="button"
                onClick={() => onOpenTx('TRANSFER')}
                className="min-h-[48px] sm:min-h-[40px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3.5 text-sm font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] whitespace-nowrap"
              >
                <ArrowLeftRight className="h-4 w-4" strokeWidth={1.75} />
                Transfer
              </button>
            </>
          )}
          <button
            type="button"
            onClick={handleExportCSV}
            disabled={filtered.length === 0}
            className="min-h-[48px] sm:min-h-[40px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3.5 text-sm font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] disabled:opacity-40 whitespace-nowrap"
          >
            <Download className="h-4 w-4" strokeWidth={1.75} />
            Ekspor CSV
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-col sm:flex-row gap-2.5">
        <div className="relative flex-1">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[var(--color-text-muted)]"
            strokeWidth={1.75}
          />
          <input
            type="search"
            value={query}
            onChange={(e) => {
              const next = e.target.value;
              if (serverPagination) setServerDraftQuery(next);
              else setLocalQuery(next);
            }}
            placeholder="Cari ID transaksi, SKU, lot, dokumen PO/WO, petugas..."
            aria-label="Cari riwayat transaksi"
            className="min-h-[44px] sm:min-h-[38px] w-full rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] pl-9 pr-3 text-base sm:text-sm"
          />
        </div>
        <select
          aria-label="Filter jenis transaksi"
          value={typeFilter}
          onChange={(e) => {
            const next = e.target.value as 'all' | TransactionType;
            if (serverPagination) {
              serverPagination.onFilterChange(next, serverDraftQuery.trim());
            } else {
              setLocalTypeFilter(next);
            }
          }}
          className="min-h-[44px] sm:min-h-[38px] rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-base sm:text-sm"
        >
          <option value="all">Semua Jenis</option>
          <option value="IN">Barang Masuk (IN)</option>
          <option value="OUT">Barang Keluar (OUT)</option>
          <option value="TRANSFER">Transfer Bin</option>
          <option value="ADJUST">Penyesuaian Opname</option>
          <option value="QUARANTINE">Karantina</option>
        </select>
      </div>

      {serverPagination && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--color-text-secondary)]">
          <span>
            {serverPagination.loading
              ? 'Memuat halaman transaksi...'
              : `Menampilkan ${filtered.length} dari ${serverPagination.totalCount} transaksi (${serverPagination.pageSize} per halaman).`}
          </span>
          <span className="font-mono tabular-nums">
            Halaman {serverPagination.page} / {totalPages}
          </span>
        </div>
      )}

      {serverPagination?.loading && filtered.length === 0 ? (
        <div className="rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-surface)] p-8 text-center text-sm text-[var(--color-text-secondary)]">
          Memuat riwayat transaksi dari Supabase...
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={History}
          title="Belum ada transaksi yang sesuai"
          description="Catat penerimaan atau pengeluaran barang untuk melihat jejak audit."
        />
      ) : (
        <>
          {/* Mobile Card List */}
          <div className="md:hidden space-y-2.5">
            {filtered.map((tx) => (
              <div
                key={tx.id}
                className="rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-surface)] p-3.5 space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <TxTypeText type={tx.type} />
                    <button
                      type="button"
                      onClick={() => onSelectItem(tx.itemId)}
                      className="mt-1 block text-left"
                    >
                      <p className="text-sm font-semibold text-[var(--color-text-primary)] leading-snug">
                        {tx.itemName}
                      </p>
                      <p className="font-mono text-[11px] text-[var(--color-text-muted)]">
                        {tx.sku} · {tx.lotNumber}
                      </p>
                    </button>
                  </div>
                  <div className="text-right shrink-0">
                    <p
                      className={`font-mono text-sm font-bold tabular-nums ${
                        tx.signedDelta > 0
                          ? 'text-[var(--color-success)]'
                          : tx.signedDelta < 0
                            ? 'text-[var(--color-danger)]'
                            : 'text-[var(--color-info)]'
                      }`}
                    >
                      {tx.signedDelta > 0 ? '+' : tx.signedDelta < 0 ? '−' : ''}
                      {formatQty(tx.qty, tx.unit)}
                    </p>
                    <p className="mt-0.5 font-mono text-[11px] tabular-nums text-[var(--color-text-muted)]">
                      Saldo: {formatQty(tx.balanceAfter, tx.unit)}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--color-border-default)] text-[11px] text-[var(--color-text-secondary)]">
                  <div className="min-w-0">
                    <p className="font-mono text-[var(--color-text-primary)] truncate">
                      {tx.fromLocation && tx.toLocation && tx.fromLocation !== tx.toLocation
                        ? `${tx.fromLocation} → ${tx.toLocation}`
                        : tx.toLocation || tx.fromLocation || '—'}{' '}
                      · {tx.referenceDoc || 'Tanpa dok.'}
                    </p>
                    <p className="text-[var(--color-text-muted)] truncate">
                      {formatDateTimeID(tx.createdAt)} · {tx.actorName}
                    </p>
                  </div>
                  {tx.attachmentIds && tx.attachmentIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setPreviewTx(tx)}
                      aria-label={`Lihat lampiran surat jalan ${tx.referenceDoc || tx.id}`}
                      className="inline-flex min-h-[36px] items-center gap-1 rounded-md border border-[var(--color-border-strong)] bg-[var(--color-bg-subtle)] px-2.5 text-xs font-semibold text-[var(--color-primary)]"
                    >
                      <Paperclip className="h-3.5 w-3.5" strokeWidth={2} />
                      {tx.attachmentIds.length}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* Desktop Table */}
          <div className="hidden md:block rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-surface)] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-[var(--color-bg-subtle)] border-b border-[var(--color-border-default)] text-left text-[11px] font-semibold text-[var(--color-text-secondary)]">
                  <tr>
                    <th className="py-3 pl-4 pr-3">Waktu / ID</th>
                    <th className="py-3 px-3">Jenis</th>
                    <th className="py-3 px-3">Barang</th>
                    <th className="py-3 px-3">Lot &amp; Lokasi</th>
                    <th className="py-3 px-3">Dokumen / Petugas</th>
                    <th className="py-3 px-3 text-right">Perubahan</th>
                    <th className="py-3 pl-3 pr-4 text-right">Saldo Akhir</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border-default)]">
                  {filtered.map((tx) => (
                    <tr key={tx.id} className="hover:bg-[var(--color-bg-subtle)]/50">
                      <td className="py-3 pl-4 pr-3 whitespace-nowrap">
                        <p className="text-xs font-medium text-[var(--color-text-primary)]">
                          {formatDateTimeID(tx.createdAt)}
                        </p>
                        <p className="mt-0.5 font-mono text-[11px] text-[var(--color-text-muted)]">
                          {tx.id}
                        </p>
                      </td>
                      <td className="py-3 px-3">
                        <TxTypeText type={tx.type} />
                      </td>
                      <td className="py-3 px-3 max-w-[240px]">
                        <button
                          type="button"
                          onClick={() => onSelectItem(tx.itemId)}
                          className="text-left hover:text-[var(--color-primary)]"
                        >
                          <p className="font-medium text-[var(--color-text-primary)] truncate">
                            {tx.itemName}
                          </p>
                          <p className="font-mono text-[11px] text-[var(--color-text-muted)]">
                            {tx.sku}
                          </p>
                        </button>
                      </td>
                      <td className="py-3 px-3 font-mono text-xs text-[var(--color-text-secondary)] whitespace-nowrap">
                        <p>{tx.lotNumber}</p>
                        <p className="text-[11px] text-[var(--color-text-muted)]">
                          {tx.fromLocation && tx.toLocation && tx.fromLocation !== tx.toLocation
                            ? `${tx.fromLocation} → ${tx.toLocation}`
                            : tx.toLocation || tx.fromLocation || '—'}
                        </p>
                      </td>
                      <td className="py-3 px-3 text-xs text-[var(--color-text-secondary)]">
                        <div className="flex items-center gap-2">
                          <p className="font-mono text-[var(--color-text-primary)] whitespace-nowrap">
                            {tx.referenceDoc}
                          </p>
                          {tx.attachmentIds && tx.attachmentIds.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setPreviewTx(tx)}
                              aria-label={`Lihat lampiran surat jalan ${tx.referenceDoc || tx.id}`}
                              className="inline-flex items-center gap-1 rounded-md border border-[var(--color-border-strong)] bg-[var(--color-bg-subtle)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--color-primary)] hover:opacity-85"
                            >
                              <Paperclip className="h-3 w-3" strokeWidth={2} />
                              {tx.attachmentIds.length}
                            </button>
                          )}
                        </div>
                        <p className="text-[11px] text-[var(--color-text-muted)] truncate max-w-[180px]">
                          {tx.counterparty} · {tx.actorName}
                        </p>
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold whitespace-nowrap">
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
                      <td className="py-3 pl-3 pr-4 text-right font-mono tabular-nums font-medium text-[var(--color-text-primary)] whitespace-nowrap">
                        {formatQty(tx.balanceAfter, tx.unit)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {serverPagination && totalPages > 1 && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-surface)] px-4 py-3">
              <p className="text-xs text-[var(--color-text-secondary)]">
                Halaman <strong className="font-mono text-[var(--color-text-primary)]">{serverPagination.page}</strong> dari{' '}
                <strong className="font-mono text-[var(--color-text-primary)]">{totalPages}</strong> ·{' '}
                <span className="font-mono tabular-nums">{serverPagination.totalCount}</span> transaksi
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={serverPagination.loading || serverPagination.page <= 1}
                  onClick={() => serverPagination.onPageChange(serverPagination.page - 1)}
                  className="min-h-[44px] sm:min-h-[36px] inline-flex items-center gap-1 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-xs font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] disabled:opacity-40"
                >
                  <ChevronLeft className="h-4 w-4" strokeWidth={2} />
                  Sebelumnya
                </button>
                <button
                  type="button"
                  disabled={serverPagination.loading || serverPagination.page >= totalPages}
                  onClick={() => serverPagination.onPageChange(serverPagination.page + 1)}
                  className="min-h-[44px] sm:min-h-[36px] inline-flex items-center gap-1 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-xs font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] disabled:opacity-40"
                >
                  Berikutnya
                  <ChevronRight className="h-4 w-4" strokeWidth={2} />
                </button>
              </div>
            </div>
          )}
        </>
      )}

      <Modal
        open={Boolean(previewTx)}
        onClose={() => setPreviewTx(null)}
        title={previewTx ? `Lampiran Surat Jalan · ${previewTx.referenceDoc || previewTx.id}` : 'Lampiran'}
        subtitle={previewTx ? `${previewTx.sku} — ${previewTx.itemName}` : undefined}
        size="lg"
      >
        <div className="space-y-4">
          {previewTx?.attachmentIds?.map((mediaId) => (
            <div
              key={mediaId}
              className="rounded-xl border border-[var(--color-border-default)] overflow-hidden bg-[var(--color-bg-subtle)]"
            >
              <AuthImage
                mediaId={mediaId}
                alt={`Foto surat jalan ${previewTx.referenceDoc || previewTx.id}`}
                className="w-full max-h-[65vh] object-contain"
              />
            </div>
          ))}
        </div>
      </Modal>
    </div>
  );
};
