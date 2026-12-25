import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Ban,
  Camera,
  Paperclip,
  ShieldAlert,
  Trash2,
  WifiOff,
} from 'lucide-react';
import { addDaysISO, formatDateID, getTodayWIB } from '../../domain/dates';
import { allocateFEFO, isPositionExpired, sortPositionsFEFO } from '../../domain/fefo';
import { formatQty, subQty } from '../../domain/qty';
import { generateIdempotencyKey } from '../../domain/validation';
import type {
  InventoryItem,
  PurchaseRequest,
  StockBatch,
  WarehouseLocation,
} from '../../types/inventory';
import { compressImageFile } from '../../utils/imageCompress';
import { Modal } from '../ui/Modal';

export type TxModalMode = 'IN' | 'OUT' | 'TRANSFER';

export interface ReceiptAttachment {
  blob: Blob;
  mimeType: 'image/webp' | 'image/jpeg';
  sizeBytes: number;
}

interface TransactionModalProps {
  open: boolean;
  onClose: () => void;
  initialMode: TxModalMode;
  initialItemId?: string;
  initialPrId?: string;
  initialPosId?: string;
  items: InventoryItem[];
  batches: StockBatch[];
  locations: WarehouseLocation[];
  purchaseRequests: PurchaseRequest[];
  defaultDepartment: string;
  isOnline?: boolean;
  onOpenScanner?: () => void;
  onReceive: (
    payload: {
      idempotencyKey: string;
      itemId: string;
      qty: number;
      locationCode: string;
      lotNumber: string;
      manufactureDate: string | null;
      expiryDate: string | null;
      supplierRef: string;
      counterparty: string;
      prId?: string;
      notes: string;
    },
    receiptPhoto?: ReceiptAttachment | null
  ) => string | null | Promise<string | null>;
  onIssue: (payload: {
    idempotencyKey: string;
    itemId: string;
    qty: number;
    mode: 'normal_fefo' | 'quarantine_scrap';
    specificPosId?: string;
    referenceDoc: string;
    counterparty: string;
    reason: string;
    notes: string;
  }) => string | null | Promise<string | null>;
  onTransfer: (payload: {
    idempotencyKey: string;
    posId: string;
    toLocationCode: string;
    qty: number;
    referenceDoc: string;
    notes: string;
  }) => string | null | Promise<string | null>;
}

export const TransactionModal: React.FC<TransactionModalProps> = ({
  open,
  onClose,
  initialMode,
  initialItemId,
  initialPrId,
  initialPosId,
  items,
  batches,
  locations,
  purchaseRequests,
  defaultDepartment,
  isOnline = true,
  onOpenScanner,
  onReceive,
  onIssue,
  onTransfer,
}) => {
  const activeItems = useMemo(() => items.filter((i) => i.isActive), [items]);
  const [mode, setMode] = useState<TxModalMode>(initialMode);
  const [itemId, setItemId] = useState('');
  const [qty, setQty] = useState('');
  const [locationCode, setLocationCode] = useState('');
  const [lotNumber, setLotNumber] = useState('');
  const [manufactureDate, setManufactureDate] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [supplierRef, setSupplierRef] = useState('');
  const [counterparty, setCounterparty] = useState('');
  const [prId, setPrId] = useState('');
  const [outSubMode, setOutSubMode] = useState<'normal_fefo' | 'quarantine_scrap'>('normal_fefo');
  const [posId, setPosId] = useState('');
  const [toLocationCode, setToLocationCode] = useState('');
  const [reason, setReason] = useState('');
  const [notes, setNotes] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState('');
  const [receiptPhoto, setReceiptPhoto] = useState<ReceiptAttachment | null>(null);
  const [receiptPreview, setReceiptPreview] = useState<string | null>(null);
  const [compressing, setCompressing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const receiptInputRef = useRef<HTMLInputElement>(null);

  const today = getTodayWIB();
  const prevOpenRef = useRef(false);
  const prevInitialItemIdRef = useRef<string | undefined>(initialItemId);

  useEffect(() => {
    return () => {
      if (receiptPreview) URL.revokeObjectURL(receiptPreview);
    };
  }, [receiptPreview]);

  useEffect(() => {
    const justOpened = open && !prevOpenRef.current;
    prevOpenRef.current = open;
    if (!justOpened) return;
    prevInitialItemIdRef.current = initialItemId;

    setError(null);
    setReceiptPhoto(null);
    setReceiptPreview((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setIdempotencyKey(generateIdempotencyKey('TX'));
    setMode(initialMode);

    const chosenItem =
      activeItems.find((i) => i.id === initialItemId) ?? activeItems[0] ?? null;
    setItemId(chosenItem?.id ?? '');
    setLocationCode(chosenItem?.defaultLocationCode ?? locations[0]?.code ?? '');
    setLotNumber('');
    setManufactureDate(today);
    setExpiryDate(
      chosenItem?.trackBatch
        ? addDaysISO(today, chosenItem.shelfLifeDays ?? 180)
        : ''
    );
    setSupplierRef('');
    setCounterparty(
      initialMode === 'IN'
        ? chosenItem?.supplierName ?? ''
        : defaultDepartment
    );
    setPrId(initialPrId ?? '');
    setOutSubMode('normal_fefo');
    setPosId(initialPosId ?? '');
    const initialSrcLoc =
      batches.find((b) => b.id === initialPosId)?.locationCode ??
      chosenItem?.defaultLocationCode;
    setToLocationCode(
      locations.find((l) => l.code !== initialSrcLoc)?.code ?? ''
    );
    setReason('');
    setNotes('');

    if (initialPrId) {
      const pr = purchaseRequests.find((p) => p.id === initialPrId);
      if (pr) {
        const remain = Math.max(0, subQty(pr.requestedQty, pr.receivedQty));
        setQty(remain > 0 ? String(remain) : '');
        setSupplierRef(pr.prNumber);
        setCounterparty(pr.supplierName);
      }
    } else {
      setQty('');
    }
  }, [
    open,
    initialMode,
    initialItemId,
    initialPrId,
    initialPosId,
    activeItems,
    batches,
    locations,
    purchaseRequests,
    defaultDepartment,
    today,
  ]);

  // Update selected item when scanning a barcode while modal is already open
  useEffect(() => {
    if (!open) {
      prevInitialItemIdRef.current = initialItemId;
      return;
    }
    if (initialItemId && initialItemId !== prevInitialItemIdRef.current) {
      prevInitialItemIdRef.current = initialItemId;
      const scanned = activeItems.find((i) => i.id === initialItemId);
      if (scanned) {
        setItemId(scanned.id);
        setLocationCode(scanned.defaultLocationCode ?? locations[0]?.code ?? '');
        setExpiryDate(
          scanned.trackBatch ? addDaysISO(today, scanned.shelfLifeDays ?? 180) : ''
        );
        if (mode === 'IN') {
          setCounterparty(scanned.supplierName ?? '');
        }
        setPosId('');
        setError(null);
      }
    }
  }, [open, initialItemId, activeItems, locations, mode, today]);

  const selectedItem = useMemo(
    () => activeItems.find((i) => i.id === itemId) ?? null,
    [activeItems, itemId]
  );

  const itemPositions = useMemo(
    () =>
      sortPositionsFEFO(
        batches.filter((b) => b.itemId === itemId && b.status !== 'depleted' && b.quantity > 0)
      ),
    [batches, itemId]
  );

  const eligiblePrs = useMemo(
    () =>
      purchaseRequests.filter(
        (p) =>
          p.itemId === itemId && (p.status === 'approved' || p.status === 'partial')
      ),
    [purchaseRequests, itemId]
  );

  const blockedPositions = useMemo(
    () =>
      itemPositions.filter(
        (b) => b.status === 'quarantine' || isPositionExpired(b, today)
      ),
    [itemPositions, today]
  );

  const numericQty = Number(qty);
  const fefoPreview = useMemo(() => {
    if (mode !== 'OUT' || outSubMode !== 'normal_fefo' || !selectedItem) return null;
    if (!Number.isFinite(numericQty) || numericQty <= 0) return null;
    return allocateFEFO(batches, selectedItem.id, numericQty, today);
  }, [mode, outSubMode, selectedItem, numericQty, batches, today]);

  const selectedTransferPos = useMemo(
    () => itemPositions.find((p) => p.id === posId) ?? itemPositions[0] ?? null,
    [itemPositions, posId]
  );

  useEffect(() => {
    if (mode !== 'TRANSFER' || !selectedTransferPos) return;
    if (!toLocationCode || toLocationCode === selectedTransferPos.locationCode) {
      const alt = locations.find((l) => l.code !== selectedTransferPos.locationCode);
      setToLocationCode(alt?.code ?? '');
    }
  }, [mode, selectedTransferPos, toLocationCode, locations]);

  const linkedPr = useMemo(
    () => (prId ? eligiblePrs.find((p) => p.id === prId) ?? null : null),
    [prId, eligiblePrs]
  );
  const prRemaining = linkedPr
    ? Math.max(0, subQty(linkedPr.requestedQty, linkedPr.receivedQty))
    : null;
  const isOverReceiving =
    mode === 'IN' &&
    linkedPr !== null &&
    prRemaining !== null &&
    Number.isFinite(numericQty) &&
    numericQty > prRemaining;

  const handleItemChange = (nextId: string) => {
    setItemId(nextId);
    setError(null);
    const nextItem = activeItems.find((i) => i.id === nextId);
    if (nextItem) {
      setLocationCode(nextItem.defaultLocationCode);
      setCounterparty(mode === 'IN' ? nextItem.supplierName : defaultDepartment);
      if (nextItem.trackBatch) {
        setExpiryDate(addDaysISO(today, nextItem.shelfLifeDays ?? 180));
      } else {
        setExpiryDate('');
      }
    }
    setPrId('');
    setPosId('');
  };

  const handleReceiptSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setCompressing(true);
    setError(null);
    try {
      const compressed = await compressImageFile(file, 'receipt');
      setReceiptPhoto({
        blob: compressed.blob,
        mimeType: compressed.mimeType,
        sizeBytes: compressed.sizeBytes,
      });
      setReceiptPreview((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return URL.createObjectURL(compressed.blob);
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memproses foto surat jalan.');
    } finally {
      setCompressing(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedItem) {
      setError('Pilih barang terlebih dahulu.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      let err: string | null = null;
      if (mode === 'IN') {
        err = await onReceive(
          {
            idempotencyKey,
            itemId: selectedItem.id,
            qty: Number(qty),
            locationCode,
            lotNumber,
            manufactureDate: manufactureDate || null,
            expiryDate: expiryDate || null,
            supplierRef,
            counterparty,
            prId: prId || undefined,
            notes,
          },
          receiptPhoto
        );
      } else if (mode === 'OUT') {
        err = await onIssue({
          idempotencyKey,
          itemId: selectedItem.id,
          qty: Number(qty),
          mode: outSubMode,
          specificPosId: outSubMode === 'quarantine_scrap' ? posId : undefined,
          referenceDoc: supplierRef,
          counterparty,
          reason,
          notes,
        });
      } else {
        if (!selectedTransferPos) {
          setError('Tidak ada posisi stok yang bisa ditransfer.');
          return;
        }
        err = await onTransfer({
          idempotencyKey,
          posId: selectedTransferPos.id,
          toLocationCode,
          qty: Number(qty),
          referenceDoc: supplierRef,
          notes,
        });
      }

      if (err) {
        setError(err);
        return;
      }
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  const inputCls =
    'mt-1 w-full min-h-[44px] sm:min-h-[40px] rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-base sm:text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)]';
  const labelCls = 'block text-xs font-semibold text-[var(--color-text-secondary)]';

  return (
    <Modal
      open={open}
      onClose={onClose}
      disableClose={submitting || compressing}
      title={
        mode === 'IN'
          ? 'Catat Barang Masuk (IN)'
          : mode === 'OUT'
            ? 'Catat Barang Keluar (OUT)'
            : 'Transfer Antar Lokasi Bin'
      }
      subtitle={`ID Transaksi (Idempotency): ${idempotencyKey}`}
      size="lg"
      footer={
        <>
          <button
            type="button"
            disabled={submitting || compressing}
            onClick={onClose}
            className="min-h-[48px] sm:min-h-[40px] rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-4 text-sm font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] disabled:opacity-50"
          >
            Batal
          </button>
          <button
            type="submit"
            form="tx-form"
            disabled={submitting || compressing}
            className={`min-h-[48px] sm:min-h-[40px] rounded-lg px-5 text-sm font-semibold hover:opacity-95 disabled:opacity-60 ${
              mode === 'IN'
                ? 'bg-[var(--color-success)] text-[var(--color-on-success)]'
                : mode === 'OUT'
                  ? 'bg-[var(--color-danger)] text-[var(--color-on-danger)]'
                  : 'bg-[var(--color-primary)] text-[var(--color-on-primary)]'
            }`}
          >
            {submitting
              ? 'Menyimpan...'
              : mode === 'IN'
                ? 'Simpan Barang Masuk'
                : mode === 'OUT'
                  ? outSubMode === 'quarantine_scrap'
                    ? 'Keluarkan Karantina'
                    : 'Simpan Barang Keluar'
                  : 'Proses Transfer Bin'}
          </button>
        </>
      }
    >
      <form id="tx-form" onSubmit={handleSubmit} className="space-y-4">
        {/* Segmented Mode Switch */}
        <div className="grid grid-cols-3 gap-1 rounded-lg bg-[var(--color-bg-subtle)] p-1">
          {(
            [
              ['IN', 'Masuk (IN)'],
              ['OUT', 'Keluar (OUT)'],
              ['TRANSFER', 'Transfer Bin'],
            ] as Array<[TxModalMode, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setMode(id);
                setError(null);
                setSupplierRef('');
                setReason('');
                setPrId('');
                setCounterparty(
                  id === 'IN' ? selectedItem?.supplierName ?? '' : defaultDepartment
                );
              }}
              className={`min-h-[40px] sm:min-h-[36px] rounded-md text-xs sm:text-sm font-semibold whitespace-nowrap transition-colors ${
                mode === id
                  ? 'bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] shadow-xs'
                  : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-lg border border-[var(--color-danger)] bg-[var(--color-danger-soft)] px-3.5 py-2.5 text-sm font-medium text-[var(--color-danger)]"
          >
            {error}
          </div>
        )}

        {!isOnline && (
          <div
            role="status"
            className="flex items-start gap-2 rounded-lg border border-[var(--color-warning)]/50 bg-[var(--color-warning-soft)] px-3 py-2 text-xs font-medium text-[var(--color-warning)]"
          >
            <WifiOff className="h-4 w-4 shrink-0 mt-0.5" strokeWidth={1.75} />
            <span>
              Sedang offline — Transaksi akan disimpan aman di antrean lokal perangkat dan dikirim otomatis saat koneksi kembali.
            </span>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="sm:col-span-2">
            <label htmlFor="tx-item" className={labelCls}>
              Pilih Barang *
            </label>
            <div className="flex gap-2">
              <select
                id="tx-item"
                value={itemId}
                onChange={(e) => handleItemChange(e.target.value)}
                required
                className={`${inputCls} flex-1`}
              >
                {activeItems.map((it) => (
                  <option key={it.id} value={it.id}>
                    {it.sku} — {it.name} (Stok: {formatQty(it.currentStock, it.unit)})
                  </option>
                ))}
              </select>
              {onOpenScanner && (
                <button
                  type="button"
                  onClick={onOpenScanner}
                  aria-label="Scan barcode barang"
                  title="Scan Barcode"
                  className="mt-1 flex h-[44px] w-[44px] sm:h-[40px] sm:w-[40px] shrink-0 items-center justify-center rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] text-[var(--color-primary)] hover:bg-[var(--color-bg-subtle)]"
                >
                  <Camera className="h-4 w-4" strokeWidth={1.75} />
                </button>
              )}
            </div>
          </div>
          <div>
            <label htmlFor="tx-qty" className={labelCls}>
              Jumlah ({selectedItem?.unit ?? ''}) *
            </label>
            <input
              id="tx-qty"
              type="number"
              min={selectedItem?.allowDecimal ? '0.001' : '1'}
              step={selectedItem?.allowDecimal ? '0.001' : '1'}
              value={qty}
              onChange={(e) => setQty(e.target.value)}
              placeholder={selectedItem?.allowDecimal ? '0.000' : '0'}
              required
              className={`${inputCls} font-mono tabular-nums`}
            />
          </div>
        </div>

        {/* IN MODE */}
        {mode === 'IN' && selectedItem && (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="tx-loc-in" className={labelCls}>
                  Lokasi Bin Tujuan *
                </label>
                <select
                  id="tx-loc-in"
                  value={locationCode}
                  onChange={(e) => setLocationCode(e.target.value)}
                  className={`${inputCls} font-mono`}
                >
                  {locations.map((loc) => (
                    <option key={loc.code} value={loc.code}>
                      {loc.code} — {loc.description}
                    </option>
                  ))}
                </select>
              </div>
              {eligiblePrs.length > 0 && (
                <div>
                  <label htmlFor="tx-pr" className={labelCls}>
                    Tautkan ke Permintaan Beli (Opsional)
                  </label>
                  <select
                    id="tx-pr"
                    value={prId}
                    onChange={(e) => {
                      const val = e.target.value;
                      setPrId(val);
                      const pr = eligiblePrs.find((p) => p.id === val);
                      if (pr) {
                        const rem = Math.max(0, subQty(pr.requestedQty, pr.receivedQty));
                        if (!qty) setQty(String(rem));
                        setSupplierRef(pr.prNumber);
                        setCounterparty(pr.supplierName);
                      }
                    }}
                    className={inputCls}
                  >
                    <option value="">Tidak ditautkan</option>
                    {eligiblePrs.map((pr) => (
                      <option key={pr.id} value={pr.id}>
                        {pr.prNumber} (Sisa {formatQty(subQty(pr.requestedQty, pr.receivedQty), pr.unit)})
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {isOverReceiving && linkedPr && prRemaining !== null && (
              <div
                role="status"
                className="flex items-start gap-2 rounded-lg border border-[var(--color-warning)]/50 bg-[var(--color-warning-soft)] px-3 py-2 text-xs font-medium text-[var(--color-warning)]"
              >
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" strokeWidth={2} />
                <span>
                  Jumlah diterima melebihi sisa PR <strong>{linkedPr.prNumber}</strong> ({formatQty(prRemaining, linkedPr.unit)}). Pastikan kelebihan pengiriman sudah dikonfirmasi supplier.
                </span>
              </div>
            )}

            {selectedItem.trackBatch && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 border-t border-[var(--color-border-default)] pt-4">
                <div>
                  <label htmlFor="tx-lot" className={labelCls}>
                    Nomor Lot / Batch *
                  </label>
                  <input
                    id="tx-lot"
                    type="text"
                    value={lotNumber}
                    onChange={(e) => setLotNumber(e.target.value.toUpperCase())}
                    placeholder="LOT-2612-A1"
                    required
                    className={`${inputCls} font-mono`}
                  />
                </div>
                <div>
                  <label htmlFor="tx-mfg" className={labelCls}>
                    Tgl Produksi
                  </label>
                  <input
                    id="tx-mfg"
                    type="date"
                    value={manufactureDate}
                    onChange={(e) => setManufactureDate(e.target.value)}
                    className={`${inputCls} font-mono`}
                  />
                </div>
                <div>
                  <label htmlFor="tx-exp" className={labelCls}>
                    Tgl Kedaluwarsa *
                  </label>
                  <input
                    id="tx-exp"
                    type="date"
                    value={expiryDate}
                    onChange={(e) => setExpiryDate(e.target.value)}
                    required
                    className={`${inputCls} font-mono`}
                  />
                </div>
              </div>
            )}
          </>
        )}

        {/* OUT MODE */}
        {mode === 'OUT' && selectedItem && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-4 text-sm">
              <label className="inline-flex items-center gap-2 cursor-pointer font-medium">
                <input
                  type="radio"
                  name="out-submode"
                  checked={outSubMode === 'normal_fefo'}
                  onChange={() => setOutSubMode('normal_fefo')}
                  className="accent-[var(--color-primary)]"
                />
                Produksi / Normal (FEFO Otomatis)
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer font-medium text-[var(--color-warning)]">
                <input
                  type="radio"
                  name="out-submode"
                  checked={outSubMode === 'quarantine_scrap'}
                  onChange={() => {
                    setOutSubMode('quarantine_scrap');
                    setPosId(blockedPositions[0]?.id ?? '');
                  }}
                  className="accent-[var(--color-warning)]"
                />
                Karantina / Pemusnahan
              </label>
            </div>

            {outSubMode === 'normal_fefo' ? (
              <div className="rounded-lg border border-[var(--color-border-default)] bg-[var(--color-bg-subtle)]/60 p-3.5 text-sm space-y-2">
                {blockedPositions.length > 0 && (
                  <div className="flex items-start gap-2 text-xs text-[var(--color-danger)]">
                    <Ban className="h-4 w-4 shrink-0 mt-0.5" strokeWidth={1.75} />
                    <span>
                      {blockedPositions.length} batch kedaluwarsa/karantina otomatis diblokir dari pengambilan produksi normal.
                    </span>
                  </div>
                )}
                {fefoPreview ? (
                  fefoPreview.shortfall > 0 ? (
                    <div className="flex items-start gap-2 text-xs font-medium text-[var(--color-danger)]">
                      <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" strokeWidth={1.75} />
                      <span>
                        Stok aktif siap pakai tidak cukup. Tersedia{' '}
                        <strong className="font-mono tabular-nums">
                          {formatQty(fefoPreview.availableTotal, selectedItem.unit)}
                        </strong>
                        , kurang{' '}
                        <strong className="font-mono tabular-nums">
                          {formatQty(fefoPreview.shortfall, selectedItem.unit)}
                        </strong>.
                      </span>
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      <p className="text-xs font-semibold text-[var(--color-text-secondary)]">
                        Pratinjau Alokasi FEFO ({fefoPreview.slices.length > 1 ? 'Auto-Split Lintas Batch' : '1 Batch'}):
                      </p>
                      {fefoPreview.slices.map((s) => (
                        <div
                          key={s.batch.id}
                          className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums text-[var(--color-text-primary)]"
                        >
                          <span>
                            {s.batch.lotNumber} · {s.batch.locationCode}
                            {s.batch.expiryDate ? ` · Exp ${formatDateID(s.batch.expiryDate)}` : ''}
                          </span>
                          <span className="font-semibold text-[var(--color-danger)]">
                            −{formatQty(s.qty, selectedItem.unit)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )
                ) : (
                  <p className="text-xs text-[var(--color-text-secondary)]">
                    Masukkan jumlah untuk melihat urutan batch FEFO yang akan diambil otomatis.
                  </p>
                )}
              </div>
            ) : (
              <div className="space-y-3 rounded-lg border border-[var(--color-warning)]/50 bg-[var(--color-warning-soft)] p-3.5">
                <div className="flex items-start gap-2 text-xs text-[var(--color-warning)]">
                  <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" strokeWidth={1.75} />
                  <span>
                    Khusus pemusnahan (scrap) atau retur supplier dari batch berstatus Karantina / Kedaluwarsa.
                  </span>
                </div>
                {blockedPositions.length === 0 ? (
                  <p className="text-xs font-medium text-[var(--color-text-secondary)]">
                    Tidak ada batch karantina atau kedaluwarsa pada barang ini.
                  </p>
                ) : (
                  <select
                    aria-label="Pilih batch karantina atau kedaluwarsa"
                    value={posId}
                    onChange={(e) => setPosId(e.target.value)}
                    className={`${inputCls} font-mono`}
                  >
                    {blockedPositions.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.lotNumber} · {b.locationCode} · {formatQty(b.quantity, selectedItem.unit)}{' '}
                        ({b.status === 'quarantine' ? 'Karantina' : `Exp ${b.expiryDate}`})
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}
          </div>
        )}

        {/* TRANSFER MODE */}
        {mode === 'TRANSFER' && selectedItem && (
          <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr] gap-3 items-end">
            <div>
              <label htmlFor="tx-src-pos" className={labelCls}>
                Posisi Asal (Lot · Bin) *
              </label>
              <select
                id="tx-src-pos"
                value={selectedTransferPos?.id ?? ''}
                onChange={(e) => setPosId(e.target.value)}
                className={`${inputCls} font-mono`}
              >
                {itemPositions.length === 0 && (
                  <option value="">Tidak ada stok aktif</option>
                )}
                {itemPositions.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.lotNumber} · {p.locationCode} ({formatQty(p.quantity, selectedItem.unit)})
                  </option>
                ))}
              </select>
            </div>
            <div className="hidden sm:flex h-10 items-center justify-center text-[var(--color-text-muted)]">
              <ArrowRight className="h-4 w-4" strokeWidth={1.75} />
            </div>
            <div>
              <label htmlFor="tx-dest-loc" className={labelCls}>
                Lokasi Bin Tujuan *
              </label>
              <select
                id="tx-dest-loc"
                value={toLocationCode}
                onChange={(e) => setToLocationCode(e.target.value)}
                className={`${inputCls} font-mono`}
              >
                {locations
                  .filter((l) => l.code !== selectedTransferPos?.locationCode)
                  .map((loc) => (
                    <option key={loc.code} value={loc.code}>
                      {loc.code} — {loc.description}
                    </option>
                  ))}
              </select>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="tx-ref" className={labelCls}>
              {mode === 'IN'
                ? 'Ref. PO / Surat Jalan'
                : mode === 'OUT'
                  ? 'No. Work Order / Ref.'
                  : 'No. Dokumen Transfer'}
            </label>
            <input
              id="tx-ref"
              type="text"
              value={supplierRef}
              onChange={(e) => setSupplierRef(e.target.value)}
              placeholder={mode === 'IN' ? 'PO-2612-018 / SJ-992' : 'WO-MNT-415'}
              className={`${inputCls} font-mono`}
            />
          </div>
          {mode !== 'TRANSFER' && (
            <div>
              <label htmlFor="tx-counter" className={labelCls}>
                {mode === 'IN' ? 'Supplier' : 'Penerima / Departemen'}
              </label>
              <input
                id="tx-counter"
                type="text"
                value={counterparty}
                onChange={(e) => setCounterparty(e.target.value)}
                className={inputCls}
              />
            </div>
          )}
        </div>

        {mode === 'OUT' && (
          <div>
            <label htmlFor="tx-reason" className={labelCls}>
              Alasan Pengeluaran {outSubMode === 'quarantine_scrap' ? '*' : ''}
            </label>
            <input
              id="tx-reason"
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={
                outSubMode === 'quarantine_scrap'
                  ? 'Pemusnahan batch kedaluwarsa / Retur supplier'
                  : 'Pemakaian produksi / Perbaikan mesin'
              }
              required={outSubMode === 'quarantine_scrap'}
              className={inputCls}
            />
          </div>
        )}

        {mode === 'IN' && (
          <div className="rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-subtle)]/40 p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Paperclip className="h-4 w-4 text-[var(--color-primary)]" strokeWidth={1.75} />
                <span className="text-xs font-semibold text-[var(--color-text-primary)]">
                  Foto Surat Jalan / Bukti Terima (Opsional)
                </span>
              </div>
              <input
                ref={receiptInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => void handleReceiptSelected(e)}
              />
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={compressing}
                  onClick={() => receiptInputRef.current?.click()}
                  className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-xs font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
                >
                  <Camera className="h-3.5 w-3.5 text-[var(--color-primary)]" strokeWidth={1.75} />
                  {compressing ? 'Mengompres...' : receiptPhoto ? 'Ganti Foto' : 'Foto Surat Jalan'}
                </button>
                {receiptPhoto && (
                  <button
                    type="button"
                    onClick={() => {
                      setReceiptPhoto(null);
                      setReceiptPreview((prev) => {
                        if (prev) URL.revokeObjectURL(prev);
                        return null;
                      });
                    }}
                    className="min-h-[36px] inline-flex items-center gap-1 rounded-lg px-2 text-xs font-medium text-[var(--color-danger)] hover:bg-[var(--color-danger-soft)]"
                  >
                    <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                    Hapus
                  </button>
                )}
              </div>
            </div>
            {receiptPreview && receiptPhoto && (
              <div className="flex items-center gap-3 pt-1">
                <img
                  src={receiptPreview}
                  alt="Pratinjau foto surat jalan"
                  className="h-16 w-16 rounded-lg border border-[var(--color-border-strong)] object-cover"
                />
                <p className="text-[11px] text-[var(--color-text-secondary)]">
                  Siap dilampirkan ({Math.round(receiptPhoto.sizeBytes / 1024)} KB, sudah dikompres otomatis).
                </p>
              </div>
            )}
          </div>
        )}

        <div>
          <label htmlFor="tx-notes" className={labelCls}>
            Catatan Tambahan
          </label>
          <textarea
            id="tx-notes"
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Catatan kondisi fisik, nomor kendaraan, dsb."
            className="mt-1 w-full rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 py-2 text-base sm:text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)]"
          />
        </div>
      </form>
    </Modal>
  );
};
