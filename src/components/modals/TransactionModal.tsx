import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Ban,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Loader2,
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
import { ImageLightbox } from '../ui/ImageLightbox';
import { ItemPicker } from '../ui/ItemPicker';
import { LocationPicker } from '../ui/LocationPicker';
import { ConfirmModal, Modal } from '../ui/Modal';
import { RackCode } from '../ui/RackCode';

const LAST_OUT_COUNTERPARTY_KEY = 'stokcek_last_out_counterparty';

function readLastOutCounterparty(): string {
  try {
    return window.localStorage.getItem(LAST_OUT_COUNTERPARTY_KEY)?.trim() ?? '';
  } catch {
    return '';
  }
}

function saveLastOutCounterparty(value: string): void {
  try {
    const trimmed = value.trim();
    if (trimmed) {
      window.localStorage.setItem(LAST_OUT_COUNTERPARTY_KEY, trimmed);
    }
  } catch {
    // Ignore storage errors (private mode / quota)
  }
}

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
  initialOutSubMode?: 'normal_fefo' | 'quarantine_scrap';
  initialItemId?: string;
  initialPrId?: string;
  initialPosId?: string;
  initialLocationCode?: string;
  originLocationCodes?: string[];
  originLocationLabel?: string;
  items: InventoryItem[];
  batches: StockBatch[];
  locations: WarehouseLocation[];
  purchaseRequests: PurchaseRequest[];
  defaultDepartment: string;
  isOnline?: boolean;
  onOpenScanner?: () => void;
  onOpenLocationScanner?: () => void;
  scannedLocationSignal?: { locationCode: string; seq: number } | null;
  onNotify?: (type: 'success' | 'warning' | 'error' | 'info', msg: string) => void;
  onScanNext?: () => void;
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
    updateDefaultLocation?: boolean;
  }) => string | null | Promise<string | null>;
}

export const TransactionModal: React.FC<TransactionModalProps> = ({
  open,
  onClose,
  initialMode,
  initialOutSubMode = 'normal_fefo',
  initialItemId,
  initialPrId,
  initialPosId,
  initialLocationCode,
  originLocationCodes,
  originLocationLabel,
  items,
  batches,
  locations,
  purchaseRequests,
  defaultDepartment,
  isOnline = true,
  onOpenScanner,
  onOpenLocationScanner,
  scannedLocationSignal,
  onNotify,
  onScanNext,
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
  const [updateDefaultLoc, setUpdateDefaultLoc] = useState(true);
  const [updateDefaultLocTouched, setUpdateDefaultLocTouched] = useState(false);
  const [reason, setReason] = useState('');
  const [notes, setNotes] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState('');
  const [receiptPhoto, setReceiptPhoto] = useState<ReceiptAttachment | null>(null);
  const [receiptPreview, setReceiptPreview] = useState<string | null>(null);
  const [compressing, setCompressing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [savedSummary, setSavedSummary] = useState<{
    mode: TxModalMode;
    isScrap: boolean;
    itemName: string;
    sku: string;
    qtyText: string;
    rackCode: string;
  } | null>(null);
  const [lastOutCounterparty, setLastOutCounterparty] = useState<string>(() =>
    readLastOutCounterparty()
  );
  const receiptInputRef = useRef<HTMLInputElement>(null);
  const qtyInputRef = useRef<HTMLInputElement>(null);
  const submittingRef = useRef(false);
  const initialSnapshotRef = useRef('');
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [receiptLightboxOpen, setReceiptLightboxOpen] = useState(false);

  const today = getTodayWIB();
  const prevOpenRef = useRef(false);
  const prevInitialItemIdRef = useRef<string | undefined>(initialItemId);
  const lockedInitialLocationRef = useRef('');
  const lastScanLocSeqRef = useRef(0);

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
    lastScanLocSeqRef.current = scannedLocationSignal?.seq ?? 0;

    submittingRef.current = false;
    setSubmitting(false);
    setError(null);
    setReceiptPhoto(null);
    setReceiptPreview((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setIdempotencyKey(generateIdempotencyKey('TX'));
    setMode(initialMode);

    const inferredItemId =
      initialItemId ??
      (initialPosId ? batches.find((b) => b.id === initialPosId)?.itemId : undefined) ??
      (initialPrId ? purchaseRequests.find((p) => p.id === initialPrId)?.itemId : undefined);
    const chosenItem = inferredItemId
      ? activeItems.find((i) => i.id === inferredItemId) ?? null
      : null;

    setConfirmDiscardOpen(false);
    const lockedLoc =
      initialMode === 'IN' ? initialLocationCode?.trim().toUpperCase() || '' : '';
    lockedInitialLocationRef.current = lockedLoc;
    const nextItemId = chosenItem?.id ?? '';
    const nextLoc = lockedLoc || chosenItem?.defaultLocationCode || '';
    const nextOutSub = initialMode === 'OUT' ? initialOutSubMode : 'normal_fefo';
    const nextPosId = initialPosId ?? '';
    const initialSrcLoc =
      batches.find((b) => b.id === initialPosId)?.locationCode ??
      chosenItem?.defaultLocationCode;
    const nextToLoc = initialSrcLoc
      ? locations.find((l) => l.code !== initialSrcLoc)?.code ?? ''
      : '';
    const prObj = initialPrId ? purchaseRequests.find((p) => p.id === initialPrId) : undefined;
    const nextQty = prObj
      ? (() => {
          const remain = Math.max(0, subQty(prObj.requestedQty, prObj.receivedQty));
          return remain > 0 ? String(remain) : '';
        })()
      : '';
    const nextSupplierRef = prObj ? prObj.prNumber : '';
    const nextCounterparty = prObj ? prObj.supplierName : '';

    setItemId(nextItemId);
    setLocationCode(nextLoc);
    setLotNumber('');
    setManufactureDate('');
    setExpiryDate('');
    setSupplierRef(nextSupplierRef);
    setCounterparty(nextCounterparty);
    setLastOutCounterparty(readLastOutCounterparty());
    setPrId(initialPrId ?? '');
    setOutSubMode(nextOutSub);
    setSavedSummary(null);
    setDetailsOpen(Boolean(initialPrId));
    setPosId(nextPosId);
    setToLocationCode(nextToLoc);
    setUpdateDefaultLoc(true);
    setUpdateDefaultLocTouched(false);
    setReason('');
    setNotes('');
    setQty(nextQty);

    initialSnapshotRef.current = JSON.stringify({
      mode: initialMode,
      itemId: nextItemId,
      qty: nextQty,
      locationCode: nextLoc,
      lotNumber: '',
      manufactureDate: '',
      expiryDate: '',
      supplierRef: nextSupplierRef,
      counterparty: nextCounterparty,
      prId: initialPrId ?? '',
      outSubMode: nextOutSub,
      posId: nextPosId,
      toLocationCode: nextToLoc,
      reason: '',
      notes: '',
    });

    if (chosenItem) {
      window.setTimeout(() => {
        qtyInputRef.current?.focus();
      }, 80);
    }
  }, [
    open,
    initialMode,
    initialOutSubMode,
    initialItemId,
    initialPrId,
    initialPosId,
    initialLocationCode,
    activeItems,
    batches,
    locations,
    purchaseRequests,
    scannedLocationSignal?.seq,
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
        setLocationCode(
          mode === 'IN' && lockedInitialLocationRef.current
            ? lockedInitialLocationRef.current
            : scanned.defaultLocationCode ?? ''
        );
        setManufactureDate('');
        setExpiryDate('');
        setPosId('');
        setPrId('');
        setError(null);
      }
    }
  }, [open, initialItemId, activeItems]);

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

  // Apply scanned destination rack/bin while TRANSFER mode is open
  useEffect(() => {
    if (
      !open ||
      mode !== 'TRANSFER' ||
      !scannedLocationSignal ||
      scannedLocationSignal.seq === lastScanLocSeqRef.current
    ) {
      return;
    }
    lastScanLocSeqRef.current = scannedLocationSignal.seq;
    const scannedNorm = scannedLocationSignal.locationCode.trim().toUpperCase();
    if (!scannedNorm) return;
    const matched = locations.find((l) => l.code.trim().toUpperCase() === scannedNorm);
    if (!matched) {
      const msg = `Lokasi rak "${scannedNorm}" tidak terdaftar.`;
      setError(msg);
      onNotify?.('warning', msg);
      return;
    }
    const originCode = selectedTransferPos?.locationCode.trim().toUpperCase();
    if (originCode && matched.code.trim().toUpperCase() === originCode) {
      const msg = `Bin tujuan (${matched.code}) sama dengan bin asal. Scan bin lain.`;
      setError(msg);
      onNotify?.('warning', msg);
      return;
    }
    setToLocationCode(matched.code);
    setUpdateDefaultLocTouched(false);
    setError(null);
    onNotify?.('success', `Bin tujuan dipilih dari scan: ${matched.code}`);
  }, [open, mode, scannedLocationSignal, locations, selectedTransferPos, onNotify]);

  const transferDefaultMeta = useMemo(() => {
    if (!selectedItem || !selectedTransferPos || !toLocationCode) {
      return {
        differs: false,
        isFullMoveToDest: false,
        hasOtherLocs: false,
        isPartialQty: false,
        checked: false,
      };
    }
    const destNorm = toLocationCode.trim().toUpperCase();
    const defaultNorm = selectedItem.defaultLocationCode.trim().toUpperCase();
    const differs = destNorm !== defaultNorm;
    const hasOtherLocs = itemPositions.some(
      (p) => p.id !== selectedTransferPos.id && p.locationCode.trim().toUpperCase() !== destNorm
    );
    const isPartialQty =
      Number.isFinite(numericQty) &&
      numericQty > 0 &&
      subQty(selectedTransferPos.quantity, numericQty) > 0;
    const isFullMoveToDest = !hasOtherLocs && !isPartialQty;
    const checked = updateDefaultLocTouched ? Boolean(updateDefaultLoc) : isFullMoveToDest;
    return { differs, isFullMoveToDest, hasOtherLocs, isPartialQty, checked };
  }, [
    selectedItem,
    selectedTransferPos,
    toLocationCode,
    itemPositions,
    numericQty,
    updateDefaultLocTouched,
    updateDefaultLoc,
  ]);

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
      setLocationCode(
        mode === 'IN' && lockedInitialLocationRef.current
          ? lockedInitialLocationRef.current
          : nextItem.defaultLocationCode
      );
    } else {
      setLocationCode(mode === 'IN' ? lockedInitialLocationRef.current : '');
    }
    setManufactureDate('');
    setExpiryDate('');
    if (mode === 'IN') {
      setCounterparty('');
    }
    setPrId('');
    setPosId('');
    setUpdateDefaultLocTouched(false);
  };

  const shelfLifeDays =
    selectedItem?.trackBatch &&
    typeof selectedItem.shelfLifeDays === 'number' &&
    selectedItem.shelfLifeDays > 0
      ? selectedItem.shelfLifeDays
      : null;
  const suggestedExpiry =
    shelfLifeDays !== null
      ? addDaysISO(manufactureDate || today, shelfLifeDays)
      : null;

  const counterpartySuggestions = useMemo(() => {
    if (mode === 'IN') {
      const sup = selectedItem?.supplierName?.trim();
      return sup ? [sup] : [];
    }
    if (mode === 'OUT') {
      const list: string[] = [];
      const last = lastOutCounterparty.trim();
      const def = defaultDepartment.trim();
      if (last) list.push(last);
      if (def && def.toLowerCase() !== last.toLowerCase()) list.push(def);
      return list;
    }
    return [];
  }, [mode, selectedItem, lastOutCounterparty, defaultDepartment]);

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
    if (submittingRef.current || compressing || savedSummary) return;
    if (!selectedItem) {
      setError('Pilih barang terlebih dahulu.');
      return;
    }
    if (!Number.isFinite(Number(qty)) || Number(qty) <= 0) {
      setError('Isi jumlah lebih dari 0 untuk menyimpan transaksi.');
      return;
    }

    submittingRef.current = true;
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
        const canUpdateDefault = transferDefaultMeta.differs && transferDefaultMeta.checked;
        err = await onTransfer({
          idempotencyKey,
          posId: selectedTransferPos.id,
          toLocationCode,
          qty: Number(qty),
          referenceDoc: supplierRef,
          notes,
          updateDefaultLocation: canUpdateDefault,
        });
      }

      if (err) {
        setError(err);
        return;
      }
      if (mode === 'OUT' && counterparty.trim()) {
        saveLastOutCounterparty(counterparty);
        setLastOutCounterparty(counterparty.trim());
      }
      const rackLabel =
        mode === 'IN'
          ? locationCode
          : mode === 'OUT'
            ? outSubMode === 'quarantine_scrap'
              ? batches.find((b) => b.id === posId)?.locationCode ?? selectedItem.defaultLocationCode
              : fefoPreview?.slices[0]?.batch.locationCode ??
                activeFefoPositions[0]?.locationCode ??
                selectedItem.defaultLocationCode
            : selectedTransferPos
              ? `${selectedTransferPos.locationCode} → ${toLocationCode}`
              : toLocationCode;

      setSavedSummary({
        mode,
        isScrap: mode === 'OUT' && outSubMode === 'quarantine_scrap',
        itemName: selectedItem.name,
        sku: selectedItem.sku,
        qtyText: formatQty(Number(qty), selectedItem.unit),
        rackCode: rackLabel,
      });
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const activeFefoPositions = useMemo(
    () =>
      itemPositions.filter(
        (b) => b.status === 'active' && !isPositionExpired(b, today)
      ),
    [itemPositions, today]
  );

  const availableFefoTotal = useMemo(
    () => activeFefoPositions.reduce((acc, b) => acc + b.quantity, 0),
    [activeFefoPositions]
  );

  const displayRackCode = useMemo(() => {
    if (!selectedItem) return '';
    if (mode === 'IN') return locationCode || selectedItem.defaultLocationCode;
    if (mode === 'TRANSFER') return selectedTransferPos?.locationCode ?? selectedItem.defaultLocationCode;
    if (outSubMode === 'quarantine_scrap') {
      return batches.find((b) => b.id === posId)?.locationCode ?? selectedItem.defaultLocationCode;
    }
    return (
      fefoPreview?.slices[0]?.batch.locationCode ??
      activeFefoPositions[0]?.locationCode ??
      selectedItem.defaultLocationCode
    );
  }, [
    selectedItem,
    mode,
    locationCode,
    selectedTransferPos,
    outSubMode,
    batches,
    posId,
    fefoPreview,
    activeFefoPositions,
  ]);

  const hasValidQty = Number.isFinite(numericQty) && numericQty > 0;
  const submitLabel = useMemo(() => {
    if (submitting) return 'Menyimpan...';
    if (!selectedItem || !hasValidQty) {
      if (mode === 'IN') return 'Simpan Barang Masuk';
      if (mode === 'OUT') {
        return outSubMode === 'quarantine_scrap'
          ? 'Keluarkan dari Karantina'
          : 'Simpan Barang Keluar';
      }
      return 'Proses Pindah Rak';
    }
    const qText = `${formatQty(numericQty)} ${selectedItem.unit}`;
    if (mode === 'IN') {
      return `Masukkan ${qText} ke ${displayRackCode}`;
    }
    if (mode === 'OUT') {
      return outSubMode === 'quarantine_scrap'
        ? `Musnahkan ${qText} dari ${displayRackCode}`
        : `Keluarkan ${qText} dari ${displayRackCode}`;
    }
    return `Pindah ${qText} ke ${toLocationCode || 'rak tujuan'}`;
  }, [submitting, selectedItem, hasValidQty, numericQty, mode, outSubMode, displayRackCode, toLocationCode]);

  const currentSnapshot = JSON.stringify({
    mode,
    itemId,
    qty,
    locationCode,
    lotNumber,
    manufactureDate,
    expiryDate,
    supplierRef,
    counterparty,
    prId,
    outSubMode,
    posId,
    toLocationCode,
    reason,
    notes,
  });

  const isDirty = Boolean(
    open && !savedSummary && (receiptPhoto !== null || currentSnapshot !== initialSnapshotRef.current)
  );

  const requestClose = () => {
    if (submittingRef.current || compressing) return;
    if (isDirty) {
      setConfirmDiscardOpen(true);
      return;
    }
    onClose();
  };

  const isScrapMode = mode === 'OUT' && outSubMode === 'quarantine_scrap';
  const inputCls =
    'mt-1 w-full min-h-[48px] sm:min-h-[40px] rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-base sm:text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)]';
  const labelCls = 'block text-xs font-semibold text-[var(--color-text-secondary)]';

  return (
    <>
    <Modal
      open={open}
      onClose={requestClose}
      disableClose={submitting || compressing}
      title={
        savedSummary
          ? 'Transaksi Tersimpan'
          : isScrapMode
            ? 'Keluar Karantina / Pemusnahan'
            : mode === 'IN'
              ? 'Barang Masuk'
              : mode === 'OUT'
                ? 'Barang Keluar'
                : 'Pindah Rak'
      }
      subtitle={
        savedSummary
          ? savedSummary.sku
          : isScrapMode
            ? 'Khusus barang berstatus karantina atau kedaluwarsa'
            : undefined
      }
      size="lg"
      footer={
        savedSummary ? (
          <div className="w-full flex flex-col-reverse sm:flex-row items-stretch sm:items-center sm:justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[48px] sm:min-h-[40px] rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-5 text-sm font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
            >
              Selesai
            </button>
            {onScanNext && (
              <button
                type="button"
                onClick={onScanNext}
                className="min-h-[48px] sm:min-h-[40px] inline-flex items-center justify-center gap-2 rounded-lg bg-[var(--color-primary)] px-5 text-sm font-semibold text-[var(--color-on-primary)] hover:opacity-95"
              >
                <Camera className="h-4 w-4" strokeWidth={2} />
                Scan berikutnya
              </button>
            )}
          </div>
        ) : (
          <div className="w-full space-y-2">
            {(!selectedItem || !hasValidQty) && !submitting && (
              <p
                id="tx-submit-hint"
                className="text-xs text-[var(--color-text-secondary)] sm:text-right"
              >
                {!selectedItem
                  ? 'Pilih barang terlebih dahulu untuk mengaktifkan tombol simpan.'
                  : 'Isi jumlah lebih dari 0 untuk menyimpan transaksi.'}
              </p>
            )}
            <div className="w-full flex flex-col-reverse sm:flex-row items-stretch sm:items-center sm:justify-end gap-2">
              <button
                type="button"
                disabled={submitting || compressing}
                onClick={requestClose}
                className="min-h-[48px] sm:min-h-[40px] rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-4 text-sm font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="submit"
                form="tx-form"
                disabled={submitting || compressing || !selectedItem || !hasValidQty}
                aria-describedby={!selectedItem || !hasValidQty ? 'tx-submit-hint' : undefined}
                className={`min-h-[52px] sm:min-h-[40px] flex-1 sm:flex-none inline-flex items-center justify-center gap-2 rounded-lg px-5 text-sm font-semibold hover:opacity-95 disabled:opacity-60 disabled:cursor-not-allowed ${
                  mode === 'IN'
                    ? 'bg-[var(--color-success)] text-[var(--color-on-success)]'
                    : mode === 'OUT'
                      ? 'bg-[var(--color-danger)] text-[var(--color-on-danger)]'
                      : 'bg-[var(--color-primary)] text-[var(--color-on-primary)]'
                }`}
              >
                {submitting && <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />}
                {submitLabel}
              </button>
            </div>
          </div>
        )
      }
    >
      {savedSummary ? (
        <div className="py-4 text-center space-y-4">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[var(--color-success-soft)] text-[var(--color-success)]">
            <CheckCircle2 className="h-8 w-8" strokeWidth={2} />
          </div>
          <div className="space-y-1">
            <p className="text-lg font-bold text-[var(--color-text-primary)]">
              {savedSummary.mode === 'IN'
                ? 'Barang Masuk tercatat'
                : savedSummary.isScrap
                  ? 'Pengeluaran Karantina tercatat'
                  : savedSummary.mode === 'OUT'
                    ? 'Barang Keluar tercatat'
                    : 'Pindah Rak tercatat'}
            </p>
            <p className="text-sm text-[var(--color-text-secondary)]">
              {savedSummary.itemName}
            </p>
          </div>
          <div className="inline-flex flex-wrap items-center justify-center gap-3 rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-subtle)]/50 px-4 py-3">
            <RackCode code={savedSummary.rackCode} size="md" />
            <span className="font-mono text-xl font-bold tabular-nums text-[var(--color-text-primary)]">
              {savedSummary.qtyText}
            </span>
          </div>
          {!isOnline && (
            <p className="text-xs font-medium text-[var(--color-warning)]">
              Tersimpan di antrean offline dan akan dikirim otomatis saat koneksi kembali.
            </p>
          )}
        </div>
      ) : (
      <form id="tx-form" onSubmit={handleSubmit} className="space-y-4">
        {/* Segmented Mode Switch (hidden in dedicated scrap mode) */}
        {!isScrapMode && (
          <div
            role="group"
            aria-label="Pilih jenis transaksi"
            className="grid grid-cols-3 gap-1 rounded-lg bg-[var(--color-bg-subtle)] p-1"
          >
            {(
              [
                ['IN', 'Masuk'],
                ['OUT', 'Keluar'],
                ['TRANSFER', 'Pindah'],
              ] as Array<[TxModalMode, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={mode === id}
                disabled={submitting}
                onClick={() => {
                  setMode(id);
                  setOutSubMode('normal_fefo');
                  setError(null);
                  setSupplierRef('');
                  setReason('');
                  setPrId('');
                  setCounterparty('');
                }}
                className={`min-h-[48px] sm:min-h-[40px] rounded-md text-sm font-semibold whitespace-nowrap transition-colors disabled:opacity-50 ${
                  mode === id
                    ? 'bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] shadow-xs'
                    : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        )}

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

        {/* Item Picker */}
        <ItemPicker
          id="tx-item"
          items={activeItems}
          batches={batches}
          selectedItemId={itemId}
          onSelect={handleItemChange}
          onOpenScanner={isScrapMode ? undefined : onOpenScanner}
          disabled={isScrapMode}
          label="Barang *"
          placeholder="Cari atau scan barang..."
        />

        {/* Rack Code + Available Stock Summary */}
        {selectedItem && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-subtle)]/50 px-3.5 py-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <RackCode code={displayRackCode} size="md" />
              <span className="text-xs text-[var(--color-text-secondary)]">
                {mode === 'IN' ? 'Rak tujuan' : mode === 'TRANSFER' ? 'Rak asal' : 'Rak utama'}
              </span>
            </div>
            <div className="text-right">
              <p className="text-xs text-[var(--color-text-muted)]">
                {mode === 'OUT' && !isScrapMode ? 'Siap pakai' : 'Total stok'}
              </p>
              <p className="font-mono text-xl font-bold tabular-nums leading-tight text-[var(--color-text-primary)]">
                {formatQty(
                  mode === 'OUT' && !isScrapMode
                    ? availableFefoTotal
                    : selectedItem.currentStock
                )}{' '}
                <span className="text-xs font-medium text-[var(--color-text-secondary)]">
                  {selectedItem.unit}
                </span>
              </p>
            </div>
          </div>
        )}

        {/* Large Quantity Input */}
        <div>
          <label htmlFor="tx-qty" className={labelCls}>
            Jumlah ({selectedItem?.unit ?? 'unit'}) *
          </label>
          <input
            ref={qtyInputRef}
            id="tx-qty"
            type="number"
            inputMode={selectedItem?.allowDecimal ? 'decimal' : 'numeric'}
            min={selectedItem?.allowDecimal ? '0.001' : '1'}
            step={selectedItem?.allowDecimal ? '0.001' : '1'}
            value={qty}
            onChange={(e) => setQty(e.target.value)}
            placeholder={selectedItem?.allowDecimal ? '0.000' : '0'}
            required
            className="mt-1 w-full min-h-[56px] rounded-lg border-2 border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-4 font-mono text-2xl font-bold tabular-nums text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] focus:border-[var(--color-primary)]"
          />
        </div>

        {/* IN MODE */}
        {mode === 'IN' && selectedItem && (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <LocationPicker
                id="tx-loc-in"
                label="Lokasi Bin Tujuan *"
                locations={locations}
                value={locationCode}
                onChange={(nextCode) => {
                  lockedInitialLocationRef.current = '';
                  setLocationCode(nextCode);
                }}
                modalTitle="Pilih Lokasi Bin Tujuan"
              />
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
                  {suggestedExpiry && shelfLifeDays !== null && expiryDate !== suggestedExpiry && (
                    <button
                      type="button"
                      onClick={() => setExpiryDate(suggestedExpiry)}
                      className="mt-1.5 min-h-[36px] inline-flex items-center rounded-md border border-[var(--color-border-strong)] bg-[var(--color-bg-subtle)] px-2.5 py-1 text-left text-xs font-medium text-[var(--color-primary)] hover:bg-[var(--color-primary-soft)]"
                    >
                      Saran {manufactureDate ? `tgl produksi + ${shelfLifeDays} hari` : `hari ini + ${shelfLifeDays} hari`}: {formatDateID(suggestedExpiry)}
                    </button>
                  )}
                </div>
              </div>
            )}
          </>
        )}

        {/* OUT MODE */}
        {mode === 'OUT' && selectedItem && (() => {
          const originLocSet = new Set(
            (originLocationCodes ?? []).map((c) => c.trim().toUpperCase()).filter(Boolean)
          );
          const hasOriginContext = originLocSet.size > 0;
          const originDisplay =
            originLocationLabel?.trim().toUpperCase() ||
            Array.from(originLocSet).join(', ');
          const otherBinLocs =
            hasOriginContext && fefoPreview
              ? Array.from(
                  new Set(
                    fefoPreview.slices
                      .map((s) => s.batch.locationCode.trim().toUpperCase())
                      .filter((loc) => loc && !originLocSet.has(loc))
                  )
                )
              : [];

          return (
          <div className="space-y-3">
            {outSubMode === 'normal_fefo' ? (
              <div className="rounded-lg border border-[var(--color-border-default)] bg-[var(--color-bg-subtle)]/60 p-3.5 text-sm space-y-2">
                {hasOriginContext && (
                  <div
                    role="status"
                    data-testid="tx-fefo-origin-notice"
                    className="flex items-start gap-2 rounded-lg border border-[var(--color-info)]/35 bg-[var(--color-info-soft)] px-2.5 py-2 text-xs text-[var(--color-info)]"
                  >
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" strokeWidth={1.75} />
                    <span>
                      Aturan FEFO tetap berlaku (tidak diubah): sistem bisa mengambil stok dari{' '}
                      <strong>bin lain</strong> di luar <strong className="font-mono">{originDisplay}</strong>{' '}
                      jika ada batch aktif yang lebih dulu kedaluwarsa atau diterima.
                    </span>
                  </div>
                )}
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
                    <div className="space-y-1.5" data-testid="tx-fefo-preview">
                      {otherBinLocs.length > 0 && (
                        <div
                          role="status"
                          data-testid="tx-fefo-cross-bin-warning"
                          className="flex items-start gap-2 rounded-lg border border-[var(--color-warning)]/45 bg-[var(--color-warning-soft)] px-2.5 py-2 text-xs font-medium text-[var(--color-warning)]"
                        >
                          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" strokeWidth={1.75} />
                          <span>
                            FEFO akan memotong stok dari bin lain:{' '}
                            <strong className="font-mono">{otherBinLocs.join(', ')}</strong> (di luar{' '}
                            <strong className="font-mono">{originDisplay}</strong>).
                          </span>
                        </div>
                      )}
                      <p className="text-xs font-semibold text-[var(--color-text-secondary)]">
                        Lokasi yang akan dipotong (FEFO {fefoPreview.slices.length > 1 ? 'Auto-Split Lintas Batch' : '1 Batch'}):
                      </p>
                      {fefoPreview.slices.map((s) => {
                        const locUpper = s.batch.locationCode.trim().toUpperCase();
                        const isOtherBin = hasOriginContext && !originLocSet.has(locUpper);
                        return (
                          <div
                            key={s.batch.id}
                            className={`flex flex-wrap items-center justify-between gap-2 rounded-md px-2 py-1 text-xs font-mono tabular-nums ${
                              isOtherBin
                                ? 'border border-[var(--color-warning)]/40 bg-[var(--color-warning-soft)]/70 text-[var(--color-text-primary)]'
                                : 'text-[var(--color-text-primary)]'
                            }`}
                          >
                            <span className="inline-flex flex-wrap items-center gap-1.5">
                              <span>
                                {s.batch.lotNumber} · <strong>{s.batch.locationCode}</strong>
                                {s.batch.expiryDate ? ` · Exp ${formatDateID(s.batch.expiryDate)}` : ''}
                              </span>
                              {isOtherBin && (
                                <span className="inline-flex items-center gap-0.5 rounded bg-[var(--color-warning-soft)] px-1.5 py-0.5 font-sans text-[10px] font-semibold text-[var(--color-warning)]">
                                  <AlertTriangle className="h-3 w-3 shrink-0" strokeWidth={1.75} />
                                  Bin lain
                                </span>
                              )}
                            </span>
                            <span className="font-semibold text-[var(--color-danger)]">
                              −{formatQty(s.qty, selectedItem.unit)}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )
                ) : (
                  <p className="text-xs text-[var(--color-text-secondary)]">
                    Masukkan jumlah untuk melihat urutan batch dan lokasi FEFO yang akan dipotong otomatis.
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
          );
        })()}

        {/* TRANSFER MODE */}
        {mode === 'TRANSFER' && selectedItem && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr] gap-3 items-end">
              <div>
                <label htmlFor="tx-src-pos" className={labelCls}>
                  Posisi Asal (Lot · Bin) *
                </label>
                <select
                  id="tx-src-pos"
                  value={selectedTransferPos?.id ?? ''}
                  onChange={(e) => {
                    setPosId(e.target.value);
                    setUpdateDefaultLocTouched(false);
                  }}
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
              <div className="flex items-end gap-2 min-w-0">
                <div className="flex-1 min-w-0">
                  <LocationPicker
                    id="tx-dest-loc"
                    label="Lokasi Bin Tujuan *"
                    locations={locations}
                    value={toLocationCode}
                    onChange={setToLocationCode}
                    excludeCode={selectedTransferPos?.locationCode}
                    modalTitle="Pilih Rak / Bin Tujuan"
                    onOpenScanner={onOpenLocationScanner}
                  />
                </div>
                {onOpenLocationScanner && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={onOpenLocationScanner}
                    aria-label="Scan barcode rak tujuan"
                    title="Scan Barcode Rak / Bin Tujuan"
                    data-testid="tx-transfer-scan-dest"
                    className="min-h-[48px] min-w-[48px] sm:min-h-[40px] sm:min-w-[40px] shrink-0 inline-flex items-center justify-center rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] text-[var(--color-primary)] hover:bg-[var(--color-bg-subtle)] disabled:opacity-50"
                  >
                    <Camera className="h-5 w-5 sm:h-4 sm:w-4" strokeWidth={1.75} />
                  </button>
                )}
              </div>
            </div>
            {transferDefaultMeta.differs && (
              <label className="flex items-start gap-2.5 rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-subtle)]/60 px-3 py-2.5 text-xs text-[var(--color-text-primary)] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={transferDefaultMeta.checked}
                  onChange={(e) => {
                    setUpdateDefaultLocTouched(true);
                    setUpdateDefaultLoc(e.target.checked);
                  }}
                  data-testid="tx-transfer-update-default-loc"
                  className="mt-0.5 h-4 w-4 shrink-0 rounded border-[var(--color-border-strong)] accent-[var(--color-primary)]"
                />
                <span className="space-y-0.5">
                  <span className="block">
                    Sekaligus ubah <strong>Rak Default</strong> barang dari{' '}
                    <span className="font-mono font-semibold">
                      {selectedItem.defaultLocationCode || '—'}
                    </span>{' '}
                    menjadi <span className="font-mono font-semibold">{toLocationCode}</span>
                  </span>
                  <span className="block text-[11px] text-[var(--color-text-muted)]">
                    {transferDefaultMeta.isFullMoveToDest
                      ? 'Seluruh stok berpindah ke rak ini — disarankan ikut diperbarui.'
                      : 'Masih ada sisa stok di rak lain — centang hanya jika ingin memindahkan rak utama.'}
                  </span>
                </span>
              </label>
            )}
          </div>
        )}

        {/* Required / Primary Counterparty & Reason */}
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
              placeholder={
                mode === 'IN'
                  ? 'Isi nama supplier'
                  : 'Isi penerima atau departemen'
              }
              className={inputCls}
            />
            {counterpartySuggestions.length > 0 && (
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {counterpartySuggestions.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setCounterparty(s)}
                    className="min-h-[40px] inline-flex items-center rounded-md border border-[var(--color-border-strong)] bg-[var(--color-bg-subtle)] px-3 py-1 text-xs font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-primary-soft)] hover:text-[var(--color-primary)]"
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {isScrapMode && (
          <div>
            <label htmlFor="tx-reason" className={labelCls}>
              Alasan Pengeluaran / Pemusnahan *
            </label>
            <input
              id="tx-reason"
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Pemusnahan batch kedaluwarsa / Retur supplier"
              required
              className={inputCls}
            />
          </div>
        )}

        {/* Collapsible Secondary Details */}
        <div className="rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-subtle)]/30 overflow-hidden">
          <button
            type="button"
            onClick={() => setDetailsOpen((v) => !v)}
            aria-expanded={detailsOpen}
            className="w-full min-h-[48px] flex items-center justify-between gap-2 px-3.5 text-left text-sm font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
          >
            <span>Detail lain</span>
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--color-text-muted)]">
              {(supplierRef || notes || receiptPhoto || (!isScrapMode && reason)) && (
                <span>Terisi</span>
              )}
              {detailsOpen ? (
                <ChevronUp className="h-4 w-4" strokeWidth={2} />
              ) : (
                <ChevronDown className="h-4 w-4" strokeWidth={2} />
              )}
            </span>
          </button>

          {detailsOpen && (
            <div className="space-y-4 border-t border-[var(--color-border-default)] bg-[var(--color-bg-surface)] p-3.5">
              <div>
                <label htmlFor="tx-ref" className={labelCls}>
                  {mode === 'IN'
                    ? 'Ref. PO / Surat Jalan'
                    : mode === 'OUT'
                      ? 'No. Work Order / Ref.'
                      : 'No. Dokumen Pindah'}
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

              {mode === 'OUT' && !isScrapMode && (
                <div>
                  <label htmlFor="tx-reason" className={labelCls}>
                    Alasan Pengeluaran
                  </label>
                  <input
                    id="tx-reason"
                    type="text"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="Pemakaian produksi / Perbaikan mesin"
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
                        Foto Surat Jalan (Opsional)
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
                        className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-xs font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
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
                          className="min-h-[40px] inline-flex items-center gap-1 rounded-lg px-2 text-xs font-medium text-[var(--color-danger)] hover:bg-[var(--color-danger-soft)]"
                        >
                          <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                          Hapus
                        </button>
                      )}
                    </div>
                  </div>
                  {receiptPreview && receiptPhoto && (
                    <div className="flex items-center gap-3 pt-1">
                      <button
                        type="button"
                        onClick={() => setReceiptLightboxOpen(true)}
                        aria-label="Lihat foto surat jalan penuh"
                        className="h-16 w-16 shrink-0 rounded-lg border border-[var(--color-border-strong)] overflow-hidden cursor-zoom-in hover:ring-2 hover:ring-[var(--color-primary)]/60"
                      >
                        <img
                          src={receiptPreview}
                          alt="Pratinjau foto surat jalan"
                          className="h-full w-full object-cover"
                        />
                      </button>
                      <p className="text-xs text-[var(--color-text-secondary)]">
                        Siap dilampirkan ({Math.round(receiptPhoto.sizeBytes / 1024)} KB, sudah dikompres otomatis). Ketuk foto untuk melihat penuh.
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
            </div>
          )}
        </div>
      </form>
      )}
    </Modal>
    <ConfirmModal
      open={confirmDiscardOpen}
      onClose={() => setConfirmDiscardOpen(false)}
      onConfirm={() => {
        setConfirmDiscardOpen(false);
        onClose();
      }}
      title="Buang transaksi yang belum disimpan?"
      description="Isian transaksi yang sudah diubah akan hilang jika Anda menutup jendela ini sekarang."
      confirmLabel="Ya, Tutup"
      cancelLabel="Lanjutkan Isi"
      danger
    />
    <ImageLightbox
      open={receiptLightboxOpen && Boolean(receiptPreview)}
      src={receiptPreview}
      alt="Foto Surat Jalan"
      caption={supplierRef || selectedItem?.sku || undefined}
      onClose={() => setReceiptLightboxOpen(false)}
    />
    </>
  );
};
