import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  Loader2,
  Plus,
  Printer,
  ShoppingCart,
} from 'lucide-react';
import { formatDateID } from '../domain/dates';
import { formatCurrencyIDR, formatQty, subQty } from '../domain/qty';
import { ALLOWED_PR_TRANSITIONS, isActivePRStatus } from '../domain/validation';
import type {
  InventoryItem,
  PRPrintMeta,
  PurchaseRequest,
  PurchaseRequestStatus,
} from '../types/inventory';
import { PR_STATUS_LABELS } from '../types/inventory';
import { PRPrintPreviewModal } from '../components/modals/PRPrintPreviewModal';
import { EmptyState } from '../components/ui/EmptyState';
import { Modal } from '../components/ui/Modal';
import {
  CriticalityLabel,
  PRStatusText,
  StockStatusLabel,
} from '../components/ui/StatusIndicators';

interface ReorderPRViewProps {
  items: InventoryItem[];
  purchaseRequests: PurchaseRequest[];
  canEdit: boolean;
  isAdmin: boolean;
  defaultDepartment?: string;
  onCreatePR: (payload: {
    itemId: string;
    requestedQty: number;
    notes: string;
    supplierName?: string;
  }) => string | null | Promise<string | null>;
  onUpdatePRStatus: (
    prId: string,
    nextStatus: PurchaseRequestStatus
  ) => string | null | Promise<string | null>;
  onReceiveFromPR: (pr: PurchaseRequest) => void;
  onPrintPRs: (prIds: string[], meta?: PRPrintMeta) => void;
}

export const ReorderPRView: React.FC<ReorderPRViewProps> = ({
  items,
  purchaseRequests,
  canEdit,
  isAdmin,
  defaultDepartment,
  onCreatePR,
  onUpdatePRStatus,
  onReceiveFromPR,
  onPrintPRs,
}) => {
  const [tab, setTab] = useState<'alerts' | 'prs'>('alerts');
  const [prModalItem, setPrModalItem] = useState<InventoryItem | null>(null);
  const [reqQty, setReqQty] = useState('');
  const [supplier, setSupplier] = useState('');
  const [notes, setNotes] = useState('');
  const [confirmDuplicatePR, setConfirmDuplicatePR] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [qtyError, setQtyError] = useState<string | null>(null);
  const [creatingPR, setCreatingPR] = useState(false);
  const [busyPrKey, setBusyPrKey] = useState<string | null>(null);
  const [selectedPrintIds, setSelectedPrintIds] = useState<string[]>([]);
  const [previewPrIds, setPreviewPrIds] = useState<string[] | null>(null);
  const creatingPRRef = useRef(false);
  const busyPrRef = useRef<Set<string>>(new Set());
  const prQtyRef = useRef<HTMLInputElement>(null);
  const prNotesRef = useRef<HTMLTextAreaElement>(null);

  const activePrByItem = useMemo(() => {
    const map = new Map<string, PurchaseRequest[]>();
    for (const pr of purchaseRequests) {
      if (!isActivePRStatus(pr.status)) continue;
      const list = map.get(pr.itemId) ?? [];
      list.push(pr);
      map.set(pr.itemId, list);
    }
    return map;
  }, [purchaseRequests]);

  const reorderItems = useMemo(() => {
    return items
      .filter((it) => it.isActive && it.currentStock <= it.reorderPoint)
      .sort((a, b) => {
        const rank = (it: InventoryItem) =>
          (it.currentStock <= 0 ? 0 : 10) +
          (it.criticality === 'critical' ? 0 : it.criticality === 'essential' ? 2 : 4);
        return rank(a) - rank(b);
      });
  }, [items]);

  const openPRModal = (item: InventoryItem) => {
    creatingPRRef.current = false;
    setCreatingPR(false);
    setPrModalItem(item);
    const suggested = Math.max(
      item.reorderPoint > 0 ? item.reorderPoint : 1,
      subQty(item.maxStock, item.currentStock)
    );
    setReqQty(String(suggested > 0 ? suggested : 1));
    setSupplier(item.supplierName);
    setNotes('');
    setConfirmDuplicatePR(false);
    setQtyError(null);
    setError(null);
  };

  const modalActivePRs = prModalItem ? activePrByItem.get(prModalItem.id) ?? [] : [];
  const hasDuplicatePR = modalActivePRs.length > 0;
  const duplicateBlocked = hasDuplicatePR && (!confirmDuplicatePR || notes.trim().length < 5);

  const handleSubmitPR = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prModalItem || creatingPRRef.current) return;

    const parsedQty = Number(reqQty);
    if (!Number.isFinite(parsedQty) || parsedQty <= 0) {
      setQtyError('Jumlah diminta harus lebih dari 0.');
      setError('Mohon isi jumlah permintaan beli yang valid.');
      prQtyRef.current?.focus();
      return;
    }
    if (!prModalItem.allowDecimal && !Number.isInteger(parsedQty)) {
      setQtyError('Satuan ini tidak mengizinkan angka desimal.');
      setError('Gunakan bilangan bulat untuk satuan ini.');
      prQtyRef.current?.focus();
      return;
    }
    setQtyError(null);

    if (hasDuplicatePR && (!confirmDuplicatePR || notes.trim().length < 5)) {
      setError(
        'Item sudah memiliki PR aktif. Centang konfirmasi PR tambahan dan tulis alasan minimal 5 karakter.'
      );
      if (notes.trim().length < 5) prNotesRef.current?.focus();
      return;
    }

    creatingPRRef.current = true;
    setCreatingPR(true);
    setError(null);
    try {
      const err = await onCreatePR({
        itemId: prModalItem.id,
        requestedQty: parsedQty,
        supplierName: supplier,
        notes: hasDuplicatePR
          ? `[PR Tambahan dikonfirmasi] ${notes.trim()}`
          : notes,
      });
      if (err) {
        setError(err);
        return;
      }
      setPrModalItem(null);
      setTab('prs');
    } finally {
      creatingPRRef.current = false;
      setCreatingPR(false);
    }
  };

  const handlePRStatusClick = async (prId: string, nextStatus: PurchaseRequestStatus) => {
    if (busyPrRef.current.has(prId)) return;
    busyPrRef.current.add(prId);
    setBusyPrKey(`${prId}:${nextStatus}`);
    try {
      await onUpdatePRStatus(prId, nextStatus);
    } finally {
      busyPrRef.current.delete(prId);
      setBusyPrKey(null);
    }
  };

  const activePRsForPrint = useMemo(
    () => purchaseRequests.filter((p) => p.status !== 'cancelled').map((p) => p.id),
    [purchaseRequests]
  );

  const selectedValidPrintIds = useMemo(() => {
    const validSet = new Set(purchaseRequests.map((p) => p.id));
    return selectedPrintIds.filter((id) => validSet.has(id));
  }, [purchaseRequests, selectedPrintIds]);

  const toggleSelectPrintId = (prId: string) => {
    setSelectedPrintIds((prev) =>
      prev.includes(prId) ? prev.filter((id) => id !== prId) : [...prev, prId]
    );
  };

  const allActiveSelected =
    activePRsForPrint.length > 0 &&
    activePRsForPrint.every((id) => selectedValidPrintIds.includes(id));

  const toggleSelectAllActive = () => {
    setSelectedPrintIds(allActiveSelected ? [] : activePRsForPrint);
  };

  const openPrintPreview = (prIds: string[]) => {
    if (prIds.length === 0) return;
    setPreviewPrIds(prIds);
  };

  const previewPRs = useMemo(() => {
    if (!previewPrIds || previewPrIds.length === 0) return [];
    const byId = new Map(purchaseRequests.map((p) => [p.id, p]));
    return previewPrIds
      .map((id) => byId.get(id))
      .filter((p): p is PurchaseRequest => Boolean(p));
  }, [previewPrIds, purchaseRequests]);

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div
          role="group"
          aria-label="Pilih tampilan Reorder atau Daftar PR"
          className="flex items-center gap-1 rounded-xl bg-[var(--color-bg-subtle)] p-1 w-fit border border-[var(--color-border-default)]"
        >
          <button
            type="button"
            aria-pressed={tab === 'alerts'}
            onClick={() => setTab('alerts')}
            className={`min-h-[48px] sm:min-h-[40px] rounded-lg px-3.5 text-xs sm:text-sm font-medium whitespace-nowrap transition-all ${
              tab === 'alerts'
                ? 'bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] font-semibold shadow-xs'
                : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
            }`}
          >
            Peringatan Reorder ({reorderItems.length})
          </button>
          <button
            type="button"
            aria-pressed={tab === 'prs'}
            onClick={() => setTab('prs')}
            className={`min-h-[48px] sm:min-h-[40px] rounded-lg px-3.5 text-xs sm:text-sm font-medium whitespace-nowrap transition-all ${
              tab === 'prs'
                ? 'bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] font-semibold shadow-xs'
                : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
            }`}
          >
            Daftar PR ({purchaseRequests.length})
          </button>
        </div>

        {tab === 'prs' && (activePRsForPrint.length > 0 || selectedValidPrintIds.length > 0) && (
          <div className="flex flex-wrap items-center gap-2">
            {selectedValidPrintIds.length > 0 && (
              <button
                type="button"
                onClick={() => setSelectedPrintIds([])}
                className="min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center rounded-xl border border-[var(--color-border-default)] bg-transparent px-3 text-xs font-medium text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)]"
              >
                Batal pilih
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                openPrintPreview(
                  selectedValidPrintIds.length > 0 ? selectedValidPrintIds : activePRsForPrint
                )
              }
              className="min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-2 rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-4 text-sm font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] transition-colors"
            >
              <Printer className="h-4 w-4" strokeWidth={1.75} />
              {selectedValidPrintIds.length > 0
                ? `Cetak PR (${selectedValidPrintIds.length})`
                : 'Cetak Daftar PR'}
            </button>
          </div>
        )}
      </div>

      {tab === 'alerts' ? (
        reorderItems.length === 0 ? (
          <EmptyState
            icon={ShoppingCart}
            title="Tidak ada item di bawah Reorder Point"
            description="Seluruh barang aktif memiliki saldo di atas titik pemesanan ulang."
          />
        ) : (
          <>
            {/* Mobile Reorder Cards */}
            <div className="md:hidden space-y-2.5">
              {reorderItems.map((item) => {
                const existingPRs = activePrByItem.get(item.id) ?? [];
                const suggested = Math.max(0, subQty(item.maxStock, item.currentStock));
                const ropPct =
                  item.reorderPoint > 0
                    ? Math.min(100, Math.round((item.currentStock / item.reorderPoint) * 100))
                    : 0;
                return (
                  <div
                    key={item.id}
                    className="card-surface rounded-2xl p-4 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-[var(--color-text-primary)]">
                          {item.name}
                        </p>
                        <p className="mt-0.5 font-mono text-[11px] text-[var(--color-text-muted)]">
                          {item.sku} · {item.supplierName || 'Tanpa supplier'}
                        </p>
                      </div>
                      <CriticalityLabel level={item.criticality} />
                    </div>
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <StockStatusLabel item={item} />
                        <span className="font-mono tabular-nums text-[var(--color-text-secondary)]">
                          Stok <strong className="text-[var(--color-text-primary)]">{formatQty(item.currentStock)}</strong> / ROP {formatQty(item.reorderPoint)} {item.unit}
                        </span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-[var(--color-bg-subtle)] overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            item.currentStock <= 0 ? 'bg-[var(--color-danger)]' : 'bg-[var(--color-warning)]'
                          }`}
                          style={{ width: `${Math.max(item.currentStock > 0 ? 4 : 0, ropPct)}%` }}
                        />
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--color-border-default)]">
                      <div className="text-xs">
                        <span className="text-[var(--color-text-muted)]">Saran: </span>
                        <strong className="font-mono tabular-nums text-[var(--color-primary)]">
                          {formatQty(suggested, item.unit)}
                        </strong>
                        {existingPRs.length > 0 && (
                          <p className="mt-0.5 text-[11px] font-medium text-[var(--color-warning)]">
                            {existingPRs.length} PR aktif ({existingPRs.map((p) => p.prNumber).join(', ')})
                          </p>
                        )}
                      </div>
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => openPRModal(item)}
                          className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-[var(--color-primary)] px-4 text-xs font-semibold text-[var(--color-on-primary)]"
                        >
                          <Plus className="h-3.5 w-3.5" strokeWidth={2} />
                          Buat PR
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Reorder Table */}
            <div className="hidden md:block card-surface rounded-2xl overflow-hidden lg:overflow-visible">
              <div className="overflow-x-auto max-h-[68vh] overflow-y-auto lg:overflow-visible lg:max-h-none">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 lg:top-14 z-10 bg-[var(--color-bg-subtle)]/95 backdrop-blur-sm border-b border-[var(--color-border-default)] text-left text-[11px] font-semibold text-[var(--color-text-secondary)]">
                    <tr>
                      <th className="py-3 pl-4 pr-3">Barang</th>
                      <th className="py-3 px-3">Kritikalitas</th>
                      <th className="py-3 px-3 text-right">Stok / ROP / Max</th>
                      <th className="py-3 px-3 text-right">Saran Pesan</th>
                      <th className="py-3 px-3">Status PR Aktif</th>
                      {canEdit && <th className="py-3 pl-3 pr-4 text-right">Aksi</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--color-border-default)]">
                    {reorderItems.map((item) => {
                      const existingPRs = activePrByItem.get(item.id) ?? [];
                      const suggested = Math.max(0, subQty(item.maxStock, item.currentStock));
                      return (
                        <tr key={item.id} className="hover:bg-[var(--color-bg-subtle)]/50">
                          <td className="py-3 pl-4 pr-3">
                            <p className="font-semibold text-[var(--color-text-primary)]">
                              {item.name}
                            </p>
                            <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-[var(--color-text-muted)]">
                              <span className="font-mono">{item.sku}</span>
                              <span aria-hidden="true">·</span>
                              <StockStatusLabel item={item} />
                              <span aria-hidden="true">·</span>
                              <span>{item.supplierName || 'Tanpa supplier'}</span>
                            </div>
                          </td>
                          <td className="py-3 px-3">
                            <CriticalityLabel level={item.criticality} />
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums text-xs whitespace-nowrap">
                            <strong className="text-[var(--color-text-primary)]">
                              {formatQty(item.currentStock)}
                            </strong>{' '}
                            / {formatQty(item.reorderPoint)} / {formatQty(item.maxStock)} {item.unit}
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-[var(--color-primary)] whitespace-nowrap">
                            {formatQty(suggested, item.unit)}
                          </td>
                          <td className="py-3 px-3 text-xs">
                            {existingPRs.length > 0 ? (
                              <div className="inline-flex items-center gap-1.5 font-medium text-[var(--color-warning)]">
                                <AlertTriangle className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
                                <span>
                                  {existingPRs.length} PR aktif (
                                  {existingPRs.map((p) => p.prNumber).join(', ')})
                                </span>
                              </div>
                            ) : (
                              <span className="text-[var(--color-text-muted)]">Belum ada PR</span>
                            )}
                          </td>
                          {canEdit && (
                            <td className="py-3 pl-3 pr-4 text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => openPRModal(item)}
                                className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg bg-[var(--color-primary)] px-3 text-xs font-semibold text-[var(--color-on-primary)] hover:opacity-95"
                              >
                                <Plus className="h-3.5 w-3.5" strokeWidth={2} />
                                Buat PR
                              </button>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )
      ) : purchaseRequests.length === 0 ? (
        <EmptyState
          icon={ShoppingCart}
          title="Belum ada Permintaan Beli"
          description="Buat PR dari tab Peringatan Reorder untuk mulai melacak pengadaan barang."
        />
      ) : (
        <>
          {/* Mobile PR Cards */}
          <div className="md:hidden space-y-2.5">
            {purchaseRequests.map((pr) => {
              const nextStates = ALLOWED_PR_TRANSITIONS[pr.status].filter(
                (st) => st !== 'partial' && st !== 'received'
              );
              const canReceive = pr.status === 'approved' || pr.status === 'partial';
              return (
                <div
                  key={pr.id}
                  className="card-surface rounded-2xl p-4 space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <input
                        type="checkbox"
                        checked={selectedValidPrintIds.includes(pr.id)}
                        onChange={() => toggleSelectPrintId(pr.id)}
                        aria-label={`Pilih ${pr.prNumber} untuk dicetak`}
                        className="mt-0.5 h-5 w-5 shrink-0 rounded accent-[var(--color-primary)] cursor-pointer"
                      />
                      <div className="min-w-0">
                        <p className="font-mono text-xs font-bold text-[var(--color-text-primary)]">
                          {pr.prNumber}
                        </p>
                        <p className="text-[11px] text-[var(--color-text-muted)]">
                          {formatDateID(pr.createdAt)} · {pr.requestedByName}
                        </p>
                      </div>
                    </div>
                    <PRStatusText status={pr.status} />
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-[var(--color-text-primary)]">
                      {pr.itemName}
                    </p>
                    <p className="text-xs text-[var(--color-text-muted)]">
                      <span className="font-mono">{pr.sku}</span> · {pr.supplierName || '—'}
                    </p>
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums">
                      <span className="text-[var(--color-text-secondary)]">
                        Diterima: <strong className="text-[var(--color-text-primary)]">{formatQty(pr.receivedQty)}</strong> / {formatQty(pr.requestedQty, pr.unit)}
                      </span>
                      {isAdmin && (
                        <span className="font-semibold text-[var(--color-text-primary)]">
                          {formatCurrencyIDR(pr.estimatedCost)}
                        </span>
                      )}
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-[var(--color-bg-subtle)] overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          pr.status === 'received' ? 'bg-[var(--color-success)]' : 'bg-[var(--color-primary)]'
                        }`}
                        style={{
                          width: `${
                            pr.requestedQty > 0
                              ? Math.min(100, Math.round((pr.receivedQty / pr.requestedQty) * 100))
                              : 0
                          }%`,
                        }}
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--color-border-default)]">
                    <button
                      type="button"
                      onClick={() => openPrintPreview([pr.id])}
                      className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-xs font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
                    >
                      <Printer className="h-3.5 w-3.5" strokeWidth={1.75} />
                      Cetak PR
                    </button>
                    {canEdit && canReceive && (
                      <button
                        type="button"
                        onClick={() => onReceiveFromPR(pr)}
                        className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-[var(--color-success)] px-3.5 text-xs font-semibold text-[var(--color-on-success)]"
                      >
                        <ArrowDownLeft className="h-3.5 w-3.5" strokeWidth={2} />
                        Terima IN
                      </button>
                    )}
                    {canEdit && nextStates.map((st) => {
                      const isThisBusy = busyPrKey === `${pr.id}:${st}`;
                      const isRowBusy = busyPrKey !== null && busyPrKey.startsWith(`${pr.id}:`);
                      return (
                        <button
                          key={st}
                          type="button"
                          disabled={isRowBusy}
                          onClick={() => void handlePRStatusClick(pr.id, st)}
                          className={`min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--color-border-strong)] px-3 text-xs font-medium hover:bg-[var(--color-bg-subtle)] disabled:opacity-50 ${
                            st === 'cancelled'
                              ? 'text-[var(--color-danger)]'
                              : 'text-[var(--color-text-primary)]'
                          }`}
                        >
                          {isThisBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />}
                          {isThisBusy
                            ? 'Memproses...'
                            : st === 'submitted'
                              ? 'Ajukan'
                              : st === 'approved'
                                ? 'Setujui'
                                : st === 'draft'
                                  ? 'Ke Draft'
                                  : PR_STATUS_LABELS[st]}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop PR Table */}
          <div className="hidden md:block card-surface rounded-2xl overflow-hidden lg:overflow-visible">
            <div className="overflow-x-auto max-h-[68vh] overflow-y-auto lg:overflow-visible lg:max-h-none">
              <table className="w-full text-sm">
                <thead className="sticky top-0 lg:top-14 z-10 bg-[var(--color-bg-subtle)]/95 backdrop-blur-sm border-b border-[var(--color-border-default)] text-left text-[11px] font-semibold text-[var(--color-text-secondary)]">
                  <tr>
                    <th className="w-9 py-3 pl-3 pr-1">
                      <input
                        type="checkbox"
                        checked={allActiveSelected}
                        disabled={activePRsForPrint.length === 0}
                        onChange={toggleSelectAllActive}
                        aria-label="Pilih semua PR aktif untuk dicetak"
                        className="h-4 w-4 rounded accent-[var(--color-primary)] cursor-pointer disabled:opacity-40"
                      />
                    </th>
                    <th className="py-3 px-2 xl:px-3">No. PR / Tanggal</th>
                    <th className="py-3 px-2 xl:px-3">Barang</th>
                    <th className="py-3 px-2 xl:px-3">Status</th>
                    <th className="py-3 px-2 xl:px-3 text-right">Diterima / Diminta</th>
                    {isAdmin && (
                      <th className="hidden xl:table-cell py-3 px-3 text-right">Est. Nilai</th>
                    )}
                    <th className="py-3 pl-2 pr-3 xl:pl-3 xl:pr-4 text-right">Tindak Lanjut</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border-default)]">
                  {purchaseRequests.map((pr) => {
                    const nextStates = ALLOWED_PR_TRANSITIONS[pr.status].filter(
                      (st) => st !== 'partial' && st !== 'received'
                    );
                    const canReceive = pr.status === 'approved' || pr.status === 'partial';
                    return (
                      <tr key={pr.id} className="hover:bg-[var(--color-bg-subtle)]/50">
                        <td className="w-9 py-3 pl-3 pr-1 align-top">
                          <input
                            type="checkbox"
                            checked={selectedValidPrintIds.includes(pr.id)}
                            onChange={() => toggleSelectPrintId(pr.id)}
                            aria-label={`Pilih ${pr.prNumber} untuk dicetak`}
                            className="mt-0.5 h-4 w-4 rounded accent-[var(--color-primary)] cursor-pointer"
                          />
                        </td>
                        <td className="py-3 px-2 xl:px-3 align-top max-w-[140px] xl:max-w-none">
                          <p className="font-mono text-xs font-semibold text-[var(--color-text-primary)] whitespace-nowrap">
                            {pr.prNumber}
                          </p>
                          <p className="text-[11px] text-[var(--color-text-muted)] break-words">
                            {formatDateID(pr.createdAt)} · {pr.requestedByName}
                          </p>
                        </td>
                        <td className="py-3 px-2 xl:px-3 align-top min-w-0 max-w-[190px] xl:max-w-none">
                          <p className="font-medium text-[var(--color-text-primary)] break-words">
                            {pr.itemName}
                          </p>
                          <p className="text-xs text-[var(--color-text-muted)] break-words">
                            <span className="font-mono">{pr.sku}</span> · {pr.supplierName || '—'}
                          </p>
                        </td>
                        <td className="py-3 px-2 xl:px-3 align-top whitespace-nowrap">
                          <PRStatusText status={pr.status} />
                        </td>
                        <td className="py-3 px-2 xl:px-3 align-top text-right font-mono tabular-nums text-xs whitespace-nowrap">
                          <div>
                            <strong className="text-[var(--color-text-primary)]">
                              {formatQty(pr.receivedQty)}
                            </strong>{' '}
                            / {formatQty(pr.requestedQty, pr.unit)}
                          </div>
                          {isAdmin && (
                            <p className="xl:hidden mt-0.5 text-[11px] text-[var(--color-text-muted)]">
                              {formatCurrencyIDR(pr.estimatedCost)}
                            </p>
                          )}
                        </td>
                        {isAdmin && (
                          <td className="hidden xl:table-cell py-3 px-3 align-top text-right font-mono tabular-nums text-xs whitespace-nowrap">
                            {formatCurrencyIDR(pr.estimatedCost)}
                          </td>
                        )}
                        <td className="py-3 pl-2 pr-3 xl:pl-3 xl:pr-4 align-top text-right">
                          <div className="flex flex-wrap justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => openPrintPreview([pr.id])}
                              title={`Cetak ${pr.prNumber} (format RDI-A-CG-01)`}
                              aria-label={`Cetak ${pr.prNumber}`}
                              className="min-h-[34px] inline-flex items-center gap-1 rounded-md border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-2 text-xs font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] whitespace-nowrap"
                            >
                              <Printer className="h-3.5 w-3.5" strokeWidth={1.75} />
                              <span className="hidden xl:inline">Cetak</span>
                            </button>
                            {canEdit && canReceive && (
                              <button
                                type="button"
                                onClick={() => onReceiveFromPR(pr)}
                                className="min-h-[34px] inline-flex items-center gap-1 rounded-md bg-[var(--color-success)] px-2.5 text-xs font-semibold text-[var(--color-on-success)] whitespace-nowrap"
                              >
                                <ArrowDownLeft className="h-3.5 w-3.5" strokeWidth={2} />
                                Terima IN
                              </button>
                            )}
                            {canEdit && nextStates.map((st) => {
                              const isThisBusy = busyPrKey === `${pr.id}:${st}`;
                              const isRowBusy = busyPrKey !== null && busyPrKey.startsWith(`${pr.id}:`);
                              return (
                                <button
                                  key={st}
                                  type="button"
                                  disabled={isRowBusy}
                                  onClick={() => void handlePRStatusClick(pr.id, st)}
                                  className={`min-h-[34px] inline-flex items-center gap-1 rounded-md border border-[var(--color-border-strong)] px-2.5 text-xs font-medium hover:bg-[var(--color-bg-subtle)] disabled:opacity-50 whitespace-nowrap ${
                                    st === 'cancelled'
                                      ? 'text-[var(--color-danger)]'
                                      : 'text-[var(--color-text-primary)]'
                                  }`}
                                >
                                  {isThisBusy && <Loader2 className="h-3 w-3 animate-spin" strokeWidth={2} />}
                                  {isThisBusy
                                    ? 'Proses...'
                                    : st === 'submitted'
                                      ? 'Ajukan'
                                      : st === 'approved'
                                        ? 'Setujui'
                                        : st === 'draft'
                                          ? 'Ke Draft'
                                          : PR_STATUS_LABELS[st]}
                                </button>
                              );
                            })}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* Create PR Modal */}
      <Modal
        open={Boolean(prModalItem)}
        onClose={() => {
          if (creatingPRRef.current) return;
          setPrModalItem(null);
        }}
        disableClose={creatingPR}
        title={prModalItem ? `Buat Permintaan Beli · ${prModalItem.sku}` : 'Buat PR'}
        subtitle={prModalItem?.name}
        size="sm"
        footer={
          <div className="w-full space-y-2">
            {duplicateBlocked && (
              <p id="pr-duplicate-hint" className="text-xs text-[var(--color-warning)] sm:text-right">
                Centang konfirmasi PR tambahan dan isi alasan kebutuhan (min. 5 karakter) untuk melanjutkan.
              </p>
            )}
            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
              <button
                type="button"
                disabled={creatingPR}
                onClick={() => {
                  if (creatingPRRef.current) return;
                  setPrModalItem(null);
                }}
                className="min-h-[44px] sm:min-h-[40px] rounded-lg border border-[var(--color-border-strong)] px-4 text-sm font-medium disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="submit"
                form="pr-form"
                disabled={creatingPR || duplicateBlocked}
                aria-describedby={duplicateBlocked ? 'pr-duplicate-hint' : undefined}
                className="min-h-[44px] sm:min-h-[40px] inline-flex items-center justify-center gap-2 rounded-lg bg-[var(--color-primary)] px-4 text-sm font-semibold text-[var(--color-on-primary)] hover:opacity-95 disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {creatingPR && <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />}
                {creatingPR
                  ? 'Menyimpan...'
                  : hasDuplicatePR
                    ? 'Simpan PR Tambahan'
                    : 'Simpan Draft PR'}
              </button>
            </div>
          </div>
        }
      >
        {prModalItem && (
          <form id="pr-form" onSubmit={handleSubmitPR} noValidate className="space-y-4">
            {error && (
              <p
                role="alert"
                className="rounded-lg border border-[var(--color-danger)] bg-[var(--color-danger-soft)] px-3 py-2 text-xs font-medium text-[var(--color-danger)]"
              >
                {error}
              </p>
            )}
            {hasDuplicatePR && (
              <div className="rounded-lg border border-[var(--color-warning)]/60 bg-[var(--color-warning-soft)] p-3 space-y-2.5 text-xs text-[var(--color-warning)]">
                <div className="flex items-start gap-2 font-semibold">
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" strokeWidth={2} />
                  <span>
                    Item ini sudah memiliki {modalActivePRs.length} PR aktif:
                  </span>
                </div>
                <ul className="space-y-1 pl-6 list-disc font-mono text-[11px] text-[var(--color-text-primary)]">
                  {modalActivePRs.map((ap) => (
                    <li key={ap.id}>
                      <strong>{ap.prNumber}</strong> · {PR_STATUS_LABELS[ap.status]} ·{' '}
                      {formatQty(ap.receivedQty)}/{formatQty(ap.requestedQty, ap.unit)}
                      {ap.supplierName ? ` · ${ap.supplierName}` : ''}
                    </li>
                  ))}
                </ul>
                <label className="flex items-start gap-2 pt-1 text-[var(--color-text-primary)] cursor-pointer font-medium">
                  <input
                    type="checkbox"
                    checked={confirmDuplicatePR}
                    onChange={(e) => setConfirmDuplicatePR(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded accent-[var(--color-primary)]"
                  />
                  <span>
                    Saya sudah memeriksa PR aktif di atas dan tetap perlu membuat PR tambahan.
                  </span>
                </label>
              </div>
            )}
            <div>
              <label htmlFor="pr-qty" className="block text-xs font-semibold text-[var(--color-text-secondary)]">
                Jumlah Diminta ({prModalItem.unit}) *
              </label>
              <input
                ref={prQtyRef}
                id="pr-qty"
                type="number"
                min={prModalItem.allowDecimal ? '0.001' : '1'}
                step={prModalItem.allowDecimal ? '0.001' : '1'}
                value={reqQty}
                onChange={(e) => {
                  setReqQty(e.target.value);
                  if (qtyError) setQtyError(null);
                }}
                required
                aria-required="true"
                aria-invalid={Boolean(qtyError)}
                aria-describedby={qtyError ? 'pr-qty-error' : undefined}
                className={`mt-1 w-full min-h-[44px] rounded-lg border bg-[var(--color-bg-surface)] px-3 font-mono text-base sm:text-sm tabular-nums ${
                  qtyError ? 'border-[var(--color-danger)]' : 'border-[var(--color-border-strong)]'
                }`}
              />
              {qtyError && (
                <p id="pr-qty-error" role="alert" className="mt-1 text-xs font-medium text-[var(--color-danger)]">
                  {qtyError}
                </p>
              )}
            </div>
            <div>
              <label htmlFor="pr-supplier" className="block text-xs font-semibold text-[var(--color-text-secondary)]">
                Supplier Tujuan
              </label>
              <input
                id="pr-supplier"
                type="text"
                value={supplier}
                onChange={(e) => setSupplier(e.target.value)}
                className="mt-1 w-full min-h-[44px] rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-base sm:text-sm"
              />
            </div>
            <div>
              <label htmlFor="pr-notes" className="block text-xs font-semibold text-[var(--color-text-secondary)]">
                {hasDuplicatePR
                  ? 'Alasan PR Tambahan / Kebutuhan * (min. 5 karakter)'
                  : 'Catatan Prioritas / Kebutuhan (Purpose/用途)'}
              </label>
              <textarea
                ref={prNotesRef}
                id="pr-notes"
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                required={hasDuplicatePR}
                aria-required={hasDuplicatePR}
                placeholder={
                  hasDuplicatePR
                    ? 'Jelaskan mengapa PR tambahan diperlukan meski sudah ada PR aktif.'
                    : 'Contoh: Diperlukan sebelum jadwal PM minggu depan.'
                }
                className="mt-1 w-full rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 py-2 text-base sm:text-sm"
              />
            </div>
          </form>
        )}
      </Modal>

      <PRPrintPreviewModal
        open={Boolean(previewPrIds && previewPRs.length > 0)}
        onClose={() => setPreviewPrIds(null)}
        selectedPRs={previewPRs}
        allPurchaseRequests={purchaseRequests}
        items={items}
        defaultDepartment={defaultDepartment}
        isAdmin={isAdmin}
        onConfirmPrint={(prIds, meta) => onPrintPRs(prIds, meta)}
      />
    </div>
  );
};
