import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Camera,
  CheckCircle2,
  Loader2,
  RotateCcw,
  Search,
  Trash2,
  WifiOff,
  X,
} from 'lucide-react';
import {
  buildBulkTransferCandidates,
  buildBulkTransferIdempotencyKey,
  shouldAutoSyncDefaultLocation,
  validateBulkTransferLine,
  type BulkTransferCandidate,
} from '../../domain/bulkTransfer';
import { formatQty, roundQty } from '../../domain/qty';
import { generateIdempotencyKey } from '../../domain/validation';
import { writeService } from '../../services/writeService';
import type { InventoryItem, StockBatch, WarehouseLocation } from '../../types/inventory';
import { EmptyState } from '../ui/EmptyState';
import { LocationPicker } from '../ui/LocationPicker';
import { ConfirmModal, Modal } from '../ui/Modal';

export interface BulkTransferResult {
  movedCount: number;
  duplicateCount: number;
  failedCount: number;
  syncedDefaultCount: number;
  syncFailedCount: number;
  toLocationCode: string;
}

interface FailedRowState {
  posId: string;
  sku: string;
  itemName: string;
  lotNumber: string;
  fromLocationCode: string;
  qty: number;
  unit: string;
  error: string;
  idempotencyKey: string;
}

interface BulkTransferModalProps {
  open: boolean;
  onClose: () => void;
  items: InventoryItem[];
  batches: StockBatch[];
  locations: WarehouseLocation[];
  isOnline: boolean;
  initialFromLocation?: string;
  initialFromLocations?: string[];
  initialToLocation?: string;
  onOpenScanner?: () => void;
  scannedItemSignal?: { itemId: string; seq: number } | null;
  scannedLocationSignal?: { locationCode: string; seq: number } | null;
  onSyncDefaultLocation: (
    item: InventoryItem,
    nextLocationCode: string,
    options?: { silent?: boolean }
  ) => Promise<'updated' | 'skipped' | 'failed'>;
  onNotify: (type: 'success' | 'warning' | 'error' | 'info', msg: string) => void;
  onCompleted: (result: BulkTransferResult) => void;
}

export const BulkTransferModal: React.FC<BulkTransferModalProps> = ({
  open,
  onClose,
  items,
  batches,
  locations,
  isOnline,
  initialFromLocation,
  initialFromLocations,
  initialToLocation,
  onOpenScanner,
  scannedItemSignal,
  scannedLocationSignal,
  onSyncDefaultLocation,
  onNotify,
  onCompleted,
}) => {
  const [toLocationCode, setToLocationCode] = useState('');
  const [fromFilter, setFromFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [quickSku, setQuickSku] = useState('');
  const [referenceDoc, setReferenceDoc] = useState('');
  const [notes, setNotes] = useState('');

  const [selectedQtyMap, setSelectedQtyMap] = useState<Map<string, string>>(() => new Map());
  const [syncOverrideMap, setSyncOverrideMap] = useState<Map<string, boolean>>(() => new Map());

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number; currentSku: string }>({
    done: 0,
    total: 0,
    currentSku: '',
  });
  const [failedRows, setFailedRows] = useState<FailedRowState[]>([]);
  const [lastSummary, setLastSummary] = useState<BulkTransferResult | null>(null);

  const batchKeyRef = useRef('');
  const prevOpenRef = useRef(false);
  const lastScanSeqRef = useRef(0);
  const lastScanLocSeqRef = useRef(0);
  const runningRef = useRef(false);

  const normalizedInitialFrom = initialFromLocation?.trim().toUpperCase() || '';
  const normalizedInitialFromList = useMemo(
    () =>
      Array.from(
        new Set(
          (initialFromLocations ?? [])
            .map((c) => c.trim().toUpperCase())
            .filter(Boolean)
        )
      ),
    [initialFromLocations]
  );
  const useMultiFromFilter = normalizedInitialFromList.length > 1;
  const multiFromLabel = normalizedInitialFromList.join(' + ');
  const normalizedInitialTo = initialToLocation?.trim().toUpperCase() || '';
  const isPlacementMode = Boolean(normalizedInitialFrom) || normalizedInitialFromList.length > 0;
  const placementLabel = useMultiFromFilter
    ? multiFromLabel
    : normalizedInitialFrom || normalizedInitialFromList[0] || '';

  useEffect(() => {
    const justOpened = open && !prevOpenRef.current;
    prevOpenRef.current = open;
    if (!justOpened) return;
    setToLocationCode(normalizedInitialTo);
    setFromFilter(
      useMultiFromFilter
        ? 'MULTI'
        : normalizedInitialFrom || normalizedInitialFromList[0] || 'ALL'
    );
    setSearch('');
    setQuickSku('');
    setReferenceDoc('');
    setNotes(placementLabel ? `Penempatan dari ${placementLabel}` : '');
    setSelectedQtyMap(new Map());
    setSyncOverrideMap(new Map());
    setConfirmOpen(false);
    setRunning(false);
    runningRef.current = false;
    setProgress({ done: 0, total: 0, currentSku: '' });
    setFailedRows([]);
    setLastSummary(null);
    batchKeyRef.current = generateIdempotencyKey('BT').replace(/[^A-Z0-9]/gi, '').slice(0, 12);
    lastScanSeqRef.current = scannedItemSignal?.seq ?? 0;
    lastScanLocSeqRef.current = scannedLocationSignal?.seq ?? 0;
  }, [
    open,
    normalizedInitialFrom,
    normalizedInitialFromList,
    useMultiFromFilter,
    placementLabel,
    normalizedInitialTo,
    scannedItemSignal?.seq,
    scannedLocationSignal?.seq,
  ]);

  const itemMap = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  const allMovableCandidates = useMemo(
    () => buildBulkTransferCandidates(items, batches, { toLocationCode }),
    [items, batches, toLocationCode]
  );

  const candidateByPosId = useMemo(
    () => new Map(allMovableCandidates.map((c) => [c.posId, c])),
    [allMovableCandidates]
  );

  // Source rack chips sorted by number of positions (BELUM-DIATUR & busiest racks first)
  // Always keep active `fromFilter` visible even if it falls outside the top 8.
  const topSourceRacks = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of allMovableCandidates) {
      counts.set(c.fromLocationCode, (counts.get(c.fromLocationCode) ?? 0) + 1);
    }
    const sorted = Array.from(counts.entries()).sort((a, b) => {
      if (a[0] === 'BELUM-DIATUR') return -1;
      if (b[0] === 'BELUM-DIATUR') return 1;
      if (b[1] !== a[1]) return b[1] - a[1];
      return a[0].localeCompare(b[0], 'id', { numeric: true, sensitivity: 'base' });
    });
    const top = sorted.slice(0, 8);
    if (
      fromFilter !== 'ALL' &&
      fromFilter !== 'MULTI' &&
      !top.some(([code]) => code.toUpperCase() === fromFilter.toUpperCase())
    ) {
      const match = sorted.find(([code]) => code.toUpperCase() === fromFilter.toUpperCase());
      if (match) return [match, ...top.slice(0, 7)];
      return [[fromFilter, 0] as [string, number], ...top.slice(0, 7)];
    }
    return top;
  }, [allMovableCandidates, fromFilter]);

  const filteredCandidates = useMemo(
    () =>
      buildBulkTransferCandidates(items, batches, {
        toLocationCode,
        fromLocationFilter: fromFilter === 'MULTI' ? undefined : fromFilter,
        fromLocationCodes: fromFilter === 'MULTI' ? normalizedInitialFromList : undefined,
        search,
      }),
    [items, batches, toLocationCode, fromFilter, normalizedInitialFromList, search]
  );

  const visibleCandidates = useMemo(
    () => filteredCandidates.slice(0, 120),
    [filteredCandidates]
  );

  const selectedEntries = useMemo(() => {
    const list: Array<{
      candidate: BulkTransferCandidate;
      qtyStr: string;
      qtyNum: number;
      error: string | null;
    }> = [];
    for (const [posId, qtyStr] of selectedQtyMap.entries()) {
      const candidate = candidateByPosId.get(posId);
      if (!candidate) continue;
      const qtyNum = Number(qtyStr);
      const error = validateBulkTransferLine(candidate, qtyNum, toLocationCode);
      list.push({ candidate, qtyStr, qtyNum, error });
    }
    return list;
  }, [selectedQtyMap, candidateByPosId, toLocationCode]);

  const selectedNumericMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const entry of selectedEntries) {
      if (Number.isFinite(entry.qtyNum) && entry.qtyNum > 0) {
        map.set(entry.candidate.posId, roundQty(entry.qtyNum));
      }
    }
    return map;
  }, [selectedEntries]);

  const selectedItemsMeta = useMemo(() => {
    const seen = new Map<
      string,
      { item: InventoryItem; autoSync: boolean; syncChecked: boolean; rowCount: number }
    >();
    const destNorm = toLocationCode.trim().toUpperCase();
    for (const entry of selectedEntries) {
      const item = itemMap.get(entry.candidate.itemId);
      if (!item) continue;
      const existing = seen.get(item.id);
      if (existing) {
        existing.rowCount += 1;
        continue;
      }
      if (!destNorm || item.defaultLocationCode.trim().toUpperCase() === destNorm) continue;
      const autoSync = shouldAutoSyncDefaultLocation(
        item,
        batches,
        selectedNumericMap,
        toLocationCode
      );
      const syncChecked = syncOverrideMap.has(item.id)
        ? Boolean(syncOverrideMap.get(item.id))
        : autoSync;
      seen.set(item.id, { item, autoSync, syncChecked, rowCount: 1 });
    }
    return Array.from(seen.values());
  }, [selectedEntries, itemMap, batches, selectedNumericMap, toLocationCode, syncOverrideMap]);

  const invalidCount = selectedEntries.filter((e) => e.error !== null).length;
  const canStart =
    Boolean(toLocationCode) &&
    isOnline &&
    !running &&
    selectedEntries.length > 0 &&
    invalidCount === 0;

  // Handle scanned item barcode from App's CameraScannerModal
  useEffect(() => {
    if (!open || !scannedItemSignal || scannedItemSignal.seq === lastScanSeqRef.current) return;
    lastScanSeqRef.current = scannedItemSignal.seq;
    const item = itemMap.get(scannedItemSignal.itemId);
    if (!item) return;
    addItemPositions(item);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, scannedItemSignal]);

  // Handle scanned location barcode from App's CameraScannerModal to fill destination bin
  useEffect(() => {
    if (
      !open ||
      !scannedLocationSignal ||
      scannedLocationSignal.seq === lastScanLocSeqRef.current
    ) {
      return;
    }
    lastScanLocSeqRef.current = scannedLocationSignal.seq;
    const nextCode = scannedLocationSignal.locationCode.trim().toUpperCase();
    if (!nextCode) return;
    handleDestinationChange(nextCode);
    onNotify('success', `Bin tujuan dipilih dari scan: ${nextCode}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, scannedLocationSignal]);

  const addItemPositions = (item: InventoryItem) => {
    const matches = allMovableCandidates.filter((c) => c.itemId === item.id);
    if (matches.length === 0) {
      const destNorm = toLocationCode.trim().toUpperCase();
      if (destNorm) {
        onNotify(
          'info',
          `Semua stok ${item.sku} sudah berada di ${destNorm} atau stok kosong.`
        );
      } else {
        onNotify('info', `${item.sku} tidak memiliki posisi stok aktif yang bisa dipindah.`);
      }
      return;
    }
    setSelectedQtyMap((prev) => {
      const next = new Map(prev);
      let added = 0;
      for (const m of matches) {
        if (!next.has(m.posId)) {
          next.set(m.posId, String(m.availableQty));
          added += 1;
        }
      }
      if (added > 0) {
        onNotify('success', `${item.sku}: ${added} posisi ditambahkan ke daftar pindah.`);
      } else {
        onNotify('info', `Seluruh posisi ${item.sku} sudah ada di daftar pindah.`);
      }
      return next;
    });
  };

  const handleQuickAddSku = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = quickSku.trim().toUpperCase();
    if (!raw) return;
    const exact = items.find((i) => i.isActive && i.sku.toUpperCase() === raw);
    if (exact) {
      addItemPositions(exact);
      setQuickSku('');
      return;
    }
    const partial = items.filter(
      (i) => i.isActive && (i.sku.toUpperCase().includes(raw) || i.name.toUpperCase().includes(raw))
    );
    if (partial.length === 1) {
      addItemPositions(partial[0]);
      setQuickSku('');
      return;
    }
    setSearch(raw);
    onNotify(
      'info',
      partial.length > 1
        ? `Ditemukan ${partial.length} barang cocok — centang dari daftar di bawah.`
        : `SKU "${raw}" tidak ditemukan.`
    );
  };

  const handleDestinationChange = (nextCode: string) => {
    setToLocationCode(nextCode);
    const destNorm = nextCode.trim().toUpperCase();
    if (!destNorm) return;
    // Remove any selected positions whose source equals the newly chosen destination
    setSelectedQtyMap((prev) => {
      let changed = false;
      const next = new Map(prev);
      for (const posId of prev.keys()) {
        const b = batches.find((x) => x.id === posId);
        if (b && b.locationCode.trim().toUpperCase() === destNorm) {
          next.delete(posId);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
    if (fromFilter.trim().toUpperCase() === destNorm) {
      setFromFilter('ALL');
    }
  };

  const toggleCandidate = (c: BulkTransferCandidate) => {
    setSelectedQtyMap((prev) => {
      const next = new Map(prev);
      if (next.has(c.posId)) next.delete(c.posId);
      else next.set(c.posId, String(c.availableQty));
      return next;
    });
  };

  const handleSelectAllFiltered = () => {
    setSelectedQtyMap((prev) => {
      const next = new Map(prev);
      for (const c of filteredCandidates) {
        if (!next.has(c.posId)) {
          next.set(c.posId, String(c.availableQty));
        }
      }
      return next;
    });
  };

  const executeTransfers = async (
    jobs: Array<{
      posId: string;
      itemId: string;
      sku: string;
      itemName: string;
      lotNumber: string;
      fromLocationCode: string;
      qty: number;
      unit: string;
      idempotencyKey: string;
    }>,
    itemsToSyncDefault: InventoryItem[],
    isRetry = false
  ) => {
    if (runningRef.current || jobs.length === 0) return;
    runningRef.current = true;
    setRunning(true);
    setConfirmOpen(false);
    setFailedRows([]);
    setLastSummary(null);
    setProgress({ done: 0, total: jobs.length, currentSku: jobs[0]?.sku ?? '' });

    let movedCount = 0;
    let duplicateCount = 0;
    const nextFailed: FailedRowState[] = [];
    const failedItemIds = new Set<string>();
    const succeededPosIds = new Set<string>();

    try {
      for (let i = 0; i < jobs.length; i += 1) {
        const job = jobs[i];
        setProgress({ done: i, total: jobs.length, currentSku: job.sku });
        try {
          const res = await writeService.transferStock({
            idempotencyKey: job.idempotencyKey,
            posId: job.posId,
            qty: job.qty,
            toLocationCode,
            referenceDoc: referenceDoc.trim(),
            notes: notes.trim() || `Pindah rak massal → ${toLocationCode}`,
          });
          succeededPosIds.add(job.posId);
          if (res.duplicate) duplicateCount += 1;
          else movedCount += 1;
        } catch (err) {
          failedItemIds.add(job.itemId);
          nextFailed.push({
            posId: job.posId,
            sku: job.sku,
            itemName: job.itemName,
            lotNumber: job.lotNumber,
            fromLocationCode: job.fromLocationCode,
            qty: job.qty,
            unit: job.unit,
            error: err instanceof Error ? err.message : 'Gagal memindahkan posisi.',
            idempotencyKey: job.idempotencyKey,
          });
        }
      }

      // Sync Rak Default once per item whose selected transfers all succeeded
      let syncedDefaultCount = 0;
      let syncFailedCount = 0;
      for (const item of itemsToSyncDefault) {
        if (failedItemIds.has(item.id)) continue;
        const status = await onSyncDefaultLocation(item, toLocationCode, { silent: true });
        if (status === 'updated') syncedDefaultCount += 1;
        else if (status === 'failed') syncFailedCount += 1;
      }

      setProgress({ done: jobs.length, total: jobs.length, currentSku: '' });
      setFailedRows(nextFailed);

      // Remove succeeded rows from selection so user sees only remaining/failed rows
      if (succeededPosIds.size > 0) {
        setSelectedQtyMap((prev) => {
          const next = new Map(prev);
          for (const id of succeededPosIds) next.delete(id);
          return next;
        });
      }

      const result: BulkTransferResult = {
        movedCount,
        duplicateCount,
        failedCount: nextFailed.length,
        syncedDefaultCount,
        syncFailedCount,
        toLocationCode,
      };
      setLastSummary(result);
      if (!isRetry) {
        batchKeyRef.current = generateIdempotencyKey('BT').replace(/[^A-Z0-9]/gi, '').slice(0, 12);
      }
      onCompleted(result);
    } finally {
      runningRef.current = false;
      setRunning(false);
    }
  };

  const handleConfirmExecute = () => {
    const batchId = batchKeyRef.current || generateIdempotencyKey('BT');
    const jobs = selectedEntries.map((entry, idx) => ({
      posId: entry.candidate.posId,
      itemId: entry.candidate.itemId,
      sku: entry.candidate.sku,
      itemName: entry.candidate.itemName,
      lotNumber: entry.candidate.lotNumber,
      fromLocationCode: entry.candidate.fromLocationCode,
      qty: roundQty(entry.qtyNum),
      unit: entry.candidate.unit,
      idempotencyKey: buildBulkTransferIdempotencyKey(batchId, idx),
    }));
    const itemsToSync = selectedItemsMeta
      .filter((m) => m.syncChecked)
      .map((m) => m.item);
    void executeTransfers(jobs, itemsToSync, false);
  };

  const handleRetryFailed = () => {
    if (failedRows.length === 0 || !isOnline || runningRef.current) return;
    const jobs = failedRows.map((row) => ({
      posId: row.posId,
      itemId: candidateByPosId.get(row.posId)?.itemId ?? '',
      sku: row.sku,
      itemName: row.itemName,
      lotNumber: row.lotNumber,
      fromLocationCode: row.fromLocationCode,
      qty: row.qty,
      unit: row.unit,
      idempotencyKey: row.idempotencyKey,
    }));
    void executeTransfers(jobs, [], true);
  };

  const labelCls = 'block text-xs font-semibold text-[var(--color-text-secondary)]';
  const inputCls =
    'mt-1 w-full min-h-[44px] sm:min-h-[40px] rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-base sm:text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--color-primary)]/40';

  const progressPct =
    progress.total > 0 ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : 0;

  return (
    <>
      <Modal
        open={open}
        onClose={() => {
          if (!running) onClose();
        }}
        disableClose={running}
        title={isPlacementMode ? `Penempatan dari ${placementLabel}` : 'Pindah Rak Massal'}
        subtitle={
          isPlacementMode
            ? `Pilih barang dari ${placementLabel}, lalu pilih atau scan bin tujuan untuk memindahkan stok.`
            : 'Pindahkan banyak barang sekaligus ke satu rak tujuan dengan tetap menjaga riwayat & audit.'
        }
        size="xl"
        footer={
          <div className="w-full flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-[var(--color-text-secondary)]">
              <strong className="font-mono text-[var(--color-text-primary)]">
                {selectedEntries.length}
              </strong>{' '}
              posisi dipilih
              {toLocationCode && (
                <>
                  {' '}→ <span className="font-mono font-bold text-[var(--color-primary)]">{toLocationCode}</span>
                </>
              )}
              {invalidCount > 0 && (
                <span className="ml-2 text-[var(--color-danger)] font-semibold">
                  ({invalidCount} perlu diperbaiki)
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 ml-auto">
              <button
                type="button"
                disabled={running}
                onClick={onClose}
                className="min-h-[46px] sm:min-h-[40px] rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-4 text-sm font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] disabled:opacity-50"
              >
                Tutup
              </button>
              <button
                type="button"
                disabled={!canStart}
                onClick={() => setConfirmOpen(true)}
                data-testid="bulk-transfer-submit"
                className="min-h-[46px] sm:min-h-[40px] inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--color-primary)] px-4 text-sm font-semibold text-[var(--color-on-primary)] hover:opacity-95 disabled:opacity-45 disabled:cursor-not-allowed"
              >
                {running && <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />}
                {running
                  ? `Memindahkan ${progress.done}/${progress.total}...`
                  : `Pindahkan ${selectedEntries.length} Posisi`}
              </button>
            </div>
          </div>
        }
      >
        <div className="space-y-5">
          {!isOnline && (
            <div className="flex items-start gap-2.5 rounded-xl border border-[var(--color-warning)]/45 bg-[var(--color-warning-soft)] px-3.5 py-3 text-xs text-[var(--color-warning)]">
              <WifiOff className="h-4 w-4 shrink-0 mt-0.5" strokeWidth={2} />
              <span>
                Pindah Rak Massal memerlukan koneksi internet agar stok dan Rak Default tetap sinkron.
              </span>
            </div>
          )}

          {/* Step 1: Rak Tujuan + Optional Ref */}
          <div className="rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-subtle)]/40 p-4 space-y-3">
            <p className="text-xs font-bold uppercase tracking-wide text-[var(--color-text-secondary)]">
              1. Pilih Rak Tujuan (berlaku untuk semua barang)
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="flex items-end gap-2">
                <div className="flex-1 min-w-0">
                  <LocationPicker
                    id="bulk-transfer-dest"
                    label="Rak / Bin Tujuan *"
                    locations={locations}
                    value={toLocationCode}
                    onChange={handleDestinationChange}
                    disabled={running}
                    placeholder="Ketuk untuk pilih rak..."
                    modalTitle="Pilih Rak Tujuan Massal"
                    onOpenScanner={running ? undefined : onOpenScanner}
                  />
                </div>
                {onOpenScanner && (
                  <button
                    type="button"
                    disabled={running}
                    onClick={onOpenScanner}
                    aria-label="Scan barcode bin tujuan atau SKU"
                    title="Scan Bin Tujuan / SKU"
                    data-testid="bulk-transfer-scan-dest"
                    className="min-h-[48px] min-w-[48px] sm:min-h-[40px] sm:min-w-[40px] shrink-0 inline-flex items-center justify-center rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] text-[var(--color-primary)] hover:bg-[var(--color-bg-subtle)] disabled:opacity-50"
                  >
                    <Camera className="h-5 w-5 sm:h-4 sm:w-4" strokeWidth={1.75} />
                  </button>
                )}
              </div>
              <div>
                <label htmlFor="bulk-transfer-ref" className={labelCls}>
                  No. Dokumen / Ref (Opsional)
                </label>
                <input
                  id="bulk-transfer-ref"
                  type="text"
                  value={referenceDoc}
                  disabled={running}
                  onChange={(e) => setReferenceDoc(e.target.value)}
                  placeholder="Contoh: TATA-1A-DES26"
                  className={inputCls}
                />
              </div>
              <div>
                <label htmlFor="bulk-transfer-notes" className={labelCls}>
                  Catatan (Opsional)
                </label>
                <input
                  id="bulk-transfer-notes"
                  type="text"
                  value={notes}
                  disabled={running}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Penataan ulang rak"
                  className={inputCls}
                />
              </div>
            </div>
          </div>

          {/* Progress Bar */}
          {running && (
            <div className="rounded-xl border border-[var(--color-primary)]/35 bg-[var(--color-primary-soft)]/50 p-3.5 space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold text-[var(--color-primary)]">
                <span>
                  Memindahkan {progress.currentSku || 'barang'}...
                </span>
                <span className="font-mono tabular-nums">
                  {progress.done} / {progress.total} ({progressPct}%)
                </span>
              </div>
              <div className="h-2 w-full rounded-full bg-[var(--color-bg-surface)] overflow-hidden">
                <div
                  className="h-full bg-[var(--color-primary)] transition-all duration-150"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>
          )}

          {/* Summary after run */}
          {!running && lastSummary && (
            <div
              className={`rounded-xl border p-3.5 space-y-2 text-xs ${
                lastSummary.failedCount > 0 || lastSummary.syncFailedCount > 0
                  ? 'border-[var(--color-warning)]/45 bg-[var(--color-warning-soft)] text-[var(--color-text-primary)]'
                  : 'border-[var(--color-success)]/45 bg-[var(--color-success-soft)] text-[var(--color-text-primary)]'
              }`}
            >
              <div className="flex items-start gap-2">
                {lastSummary.failedCount > 0 ? (
                  <AlertTriangle className="h-4 w-4 shrink-0 text-[var(--color-warning)] mt-0.5" strokeWidth={2} />
                ) : (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--color-success)] mt-0.5" strokeWidth={2} />
                )}
                <div className="space-y-0.5">
                  <p className="font-semibold">
                    Selesai diproses ke rak <span className="font-mono">{lastSummary.toLocationCode}</span>: {lastSummary.movedCount} posisi berhasil
                    {lastSummary.duplicateCount > 0 ? `, ${lastSummary.duplicateCount} duplikat dilewati` : ''}
                    {lastSummary.failedCount > 0 ? `, ${lastSummary.failedCount} gagal` : ''}.
                  </p>
                  {(lastSummary.syncedDefaultCount > 0 || lastSummary.syncFailedCount > 0) && (
                    <p className="text-[var(--color-text-secondary)]">
                      Rak Default disamakan untuk {lastSummary.syncedDefaultCount} barang
                      {lastSummary.syncFailedCount > 0
                        ? ` (${lastSummary.syncFailedCount} gagal disamakan — ubah lewat tombol "Samakan" di detail barang).`
                        : '.'}
                    </p>
                  )}
                </div>
              </div>
              {failedRows.length > 0 && (
                <div className="pt-2 border-t border-[var(--color-border-default)] space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[var(--color-danger)]">
                      Baris gagal ({failedRows.length}):
                    </span>
                    <button
                      type="button"
                      disabled={!isOnline}
                      onClick={handleRetryFailed}
                      className="min-h-[34px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-xs font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] disabled:opacity-40"
                    >
                      <RotateCcw className="h-3.5 w-3.5" strokeWidth={2} />
                      Ulangi Baris Gagal
                    </button>
                  </div>
                  <ul className="space-y-1 max-h-32 overflow-y-auto">
                    {failedRows.map((row) => (
                      <li key={row.posId} className="flex items-start justify-between gap-2 text-[11px]">
                        <span className="font-mono">
                          {row.sku} · {row.fromLocationCode} ({formatQty(row.qty, row.unit)})
                        </span>
                        <span className="text-[var(--color-danger)] text-right">{row.error}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {/* Step 2: Gather items (Scan/SKU + Filter Rak Asal + Checklist) */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Left: Candidate Pool */}
            <div className="rounded-xl border border-[var(--color-border-default)] p-3.5 space-y-3 flex flex-col">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold uppercase tracking-wide text-[var(--color-text-secondary)]">
                  2. Pilih Barang
                </p>
                <span className="text-[11px] font-mono text-[var(--color-text-muted)]">
                  {filteredCandidates.length} posisi tersedia
                </span>
              </div>

              {/* Quick SKU / Scanner */}
              <form onSubmit={handleQuickAddSku} className="flex gap-2">
                <input
                  type="text"
                  value={quickSku}
                  disabled={running}
                  onChange={(e) => setQuickSku(e.target.value)}
                  placeholder="Tambah cepat SKU + Enter..."
                  className="flex-1 min-h-[42px] rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-base sm:text-xs font-mono text-[var(--color-text-primary)] placeholder:font-sans placeholder:text-[var(--color-text-muted)]"
                />
                {onOpenScanner && (
                  <button
                    type="button"
                    disabled={running}
                    onClick={onOpenScanner}
                    aria-label="Scan barcode SKU atau bin tujuan"
                    className="min-h-[48px] min-w-[48px] sm:min-h-[42px] sm:min-w-[42px] inline-flex items-center justify-center rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] text-[var(--color-primary)] hover:bg-[var(--color-bg-subtle)]"
                  >
                    <Camera className="h-4 w-4" strokeWidth={1.75} />
                  </button>
                )}
              </form>

              {/* Search + Filter Rak Asal */}
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--color-text-muted)]"
                  strokeWidth={1.75}
                />
                <input
                  type="text"
                  value={search}
                  disabled={running}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Cari nama barang, SKU, atau lot..."
                  className="w-full min-h-[40px] rounded-lg border border-[var(--color-border-default)] bg-[var(--color-bg-surface)] pl-9 pr-8 text-base sm:text-xs text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)]"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    aria-label="Hapus pencarian"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--color-text-muted)]"
                  >
                    <X className="h-3.5 w-3.5" strokeWidth={2} />
                  </button>
                )}
              </div>

              {/* Quick source rack chips */}
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  disabled={running}
                  onClick={() => setFromFilter('ALL')}
                  className={`min-h-[32px] rounded-lg border px-2.5 text-[11px] font-semibold transition-colors ${
                    fromFilter === 'ALL'
                      ? 'border-[var(--color-primary)] bg-[var(--color-primary-soft)] text-[var(--color-primary)]'
                      : 'border-[var(--color-border-default)] bg-[var(--color-bg-surface)] text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)]'
                  }`}
                >
                  Semua
                </button>
                {useMultiFromFilter && (
                  <button
                    type="button"
                    disabled={running}
                    onClick={() => setFromFilter('MULTI')}
                    className={`min-h-[32px] rounded-lg border px-2.5 font-mono text-[11px] font-semibold transition-colors ${
                      fromFilter === 'MULTI'
                        ? 'border-[var(--color-primary)] bg-[var(--color-primary-soft)] text-[var(--color-primary)]'
                        : 'border-[var(--color-border-default)] bg-[var(--color-bg-surface)] text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)]'
                    }`}
                  >
                    {multiFromLabel}
                  </button>
                )}
                {topSourceRacks.map(([code, count]) => (
                  <button
                    key={code}
                    type="button"
                    disabled={running}
                    onClick={() => setFromFilter(code)}
                    className={`min-h-[32px] rounded-lg border px-2 font-mono text-[11px] font-semibold transition-colors ${
                      fromFilter === code
                        ? 'border-[var(--color-primary)] bg-[var(--color-primary-soft)] text-[var(--color-primary)]'
                        : 'border-[var(--color-border-default)] bg-[var(--color-bg-surface)] text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)]'
                    }`}
                  >
                    {code} ({count})
                  </button>
                ))}
              </div>

              <div className="flex items-center justify-between gap-2 text-xs">
                <button
                  type="button"
                  disabled={running || filteredCandidates.length === 0}
                  onClick={handleSelectAllFiltered}
                  className="font-semibold text-[var(--color-primary)] hover:underline disabled:opacity-40"
                >
                  Pilih semua terfilter ({filteredCandidates.length})
                </button>
                {selectedQtyMap.size > 0 && (
                  <button
                    type="button"
                    disabled={running}
                    onClick={() => {
                      setSelectedQtyMap(new Map());
                      setSyncOverrideMap(new Map());
                    }}
                    className="font-medium text-[var(--color-danger)] hover:underline disabled:opacity-40"
                  >
                    Kosongkan
                  </button>
                )}
              </div>

              {/* Candidate list */}
              <div className="max-h-72 overflow-y-auto divide-y divide-[var(--color-border-default)] rounded-lg border border-[var(--color-border-default)]">
                {visibleCandidates.length === 0 ? (
                  <div className="p-4">
                    <EmptyState
                      icon={Search}
                      title="Tidak ada posisi cocok"
                      description="Ubah filter rak asal atau kata kunci pencarian."
                    />
                  </div>
                ) : (
                  visibleCandidates.map((c) => {
                    const checked = selectedQtyMap.has(c.posId);
                    return (
                      <label
                        key={c.posId}
                        className={`flex items-start gap-2.5 px-3 py-2.5 cursor-pointer transition-colors text-xs ${
                          checked
                            ? 'bg-[var(--color-primary-soft)]/45'
                            : 'hover:bg-[var(--color-bg-subtle)]/60'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={running}
                          onChange={() => toggleCandidate(c)}
                          className="mt-0.5 h-4 w-4 shrink-0 rounded accent-[var(--color-primary)]"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="font-semibold text-[var(--color-text-primary)] truncate">
                            {c.itemName}
                          </p>
                          <p className="font-mono text-[11px] text-[var(--color-text-secondary)] truncate">
                            {c.sku} · {c.lotNumber} · <strong>{c.fromLocationCode}</strong>
                            {c.status === 'quarantine' && (
                              <span className="ml-1 font-sans font-semibold text-[var(--color-warning)]">
                                (Karantina)
                              </span>
                            )}
                          </p>
                        </div>
                        <span className="font-mono font-semibold text-[var(--color-text-primary)] shrink-0">
                          {formatQty(c.availableQty, c.unit)}
                        </span>
                      </label>
                    );
                  })
                )}
              </div>
              {filteredCandidates.length > visibleCandidates.length && (
                <p className="text-[11px] text-[var(--color-text-muted)] text-center">
                  Menampilkan {visibleCandidates.length} dari {filteredCandidates.length} — gunakan filter rak/pencarian untuk menyaring.
                </p>
              )}
            </div>

            {/* Right: Selected Review List */}
            <div className="rounded-xl border border-[var(--color-border-default)] p-3.5 space-y-3 flex flex-col">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold uppercase tracking-wide text-[var(--color-text-secondary)]">
                  3. Daftar Siap Dipindah
                </p>
                <span className="font-mono text-[11px] text-[var(--color-text-muted)]">
                  {selectedEntries.length} baris
                </span>
              </div>

              {selectedEntries.length === 0 ? (
                <div className="flex-1 flex items-center justify-center rounded-lg border border-dashed border-[var(--color-border-strong)] p-6 text-center text-xs text-[var(--color-text-muted)]">
                  Centang barang di sebelah kiri atau scan barcode SKU untuk mulai mengisi daftar pindah.
                </div>
              ) : (
                <div className="max-h-72 overflow-y-auto space-y-2 pr-0.5">
                  {selectedEntries.map(({ candidate, qtyStr, error }) => (
                    <div
                      key={candidate.posId}
                      className={`rounded-lg border p-2.5 space-y-2 text-xs ${
                        error
                          ? 'border-[var(--color-danger)]/60 bg-[var(--color-danger-soft)]/30'
                          : 'border-[var(--color-border-default)] bg-[var(--color-bg-surface)]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-semibold text-[var(--color-text-primary)] truncate">
                            {candidate.itemName}
                          </p>
                          <p className="font-mono text-[11px] text-[var(--color-text-secondary)] flex items-center gap-1 flex-wrap">
                            <span>{candidate.sku}</span>
                            <span>·</span>
                            <span>{candidate.fromLocationCode}</span>
                            <ArrowRight className="h-3 w-3 shrink-0" strokeWidth={2} />
                            <span className="font-bold text-[var(--color-primary)]">
                              {toLocationCode || '?'}
                            </span>
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={running}
                          onClick={() => toggleCandidate(candidate)}
                          aria-label={`Hapus ${candidate.sku} dari daftar`}
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--color-text-muted)] hover:bg-[var(--color-danger-soft)] hover:text-[var(--color-danger)]"
                        >
                          <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                        </button>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[11px] text-[var(--color-text-muted)] truncate">
                          Lot {candidate.lotNumber} · Maks {formatQty(candidate.availableQty, candidate.unit)}
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <input
                            type="number"
                            inputMode="decimal"
                            step={candidate.allowDecimal ? '0.001' : '1'}
                            min="0"
                            disabled={running}
                            value={qtyStr}
                            onChange={(e) => {
                              const val = e.target.value;
                              setSelectedQtyMap((prev) => {
                                const next = new Map(prev);
                                next.set(candidate.posId, val);
                                return next;
                              });
                            }}
                            aria-label={`Jumlah pindah ${candidate.sku}`}
                            className="w-24 min-h-[36px] rounded-md border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-2 text-right font-mono text-sm sm:text-xs tabular-nums"
                          />
                          <span className="text-[11px] text-[var(--color-text-secondary)]">
                            {candidate.unit}
                          </span>
                        </div>
                      </div>
                      {error && (
                        <p className="flex items-center gap-1 text-[11px] font-medium text-[var(--color-danger)]">
                          <AlertCircle className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
                          {error}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {/* Rak Default Sync summary per affected item */}
              {toLocationCode && selectedItemsMeta.length > 0 && (
                <div className="pt-2 border-t border-[var(--color-border-default)] space-y-1.5">
                  <p className="text-[11px] font-semibold text-[var(--color-text-secondary)]">
                    Sinkronkan Rak Default ke <span className="font-mono">{toLocationCode}</span>:
                  </p>
                  <div className="max-h-28 overflow-y-auto space-y-1">
                    {selectedItemsMeta.map(({ item, autoSync, syncChecked }) => (
                      <label
                        key={item.id}
                        className="flex items-center justify-between gap-2 text-[11px] cursor-pointer"
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <input
                            type="checkbox"
                            checked={syncChecked}
                            disabled={running}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setSyncOverrideMap((prev) => {
                                const next = new Map(prev);
                                next.set(item.id, checked);
                                return next;
                              });
                            }}
                            className="h-3.5 w-3.5 rounded accent-[var(--color-primary)] shrink-0"
                          />
                          <span className="font-mono truncate">
                            {item.sku} ({item.defaultLocationCode || '—'} → {toLocationCode})
                          </span>
                        </span>
                        <span className="shrink-0 text-[10px] text-[var(--color-text-muted)]">
                          {autoSync ? 'Pindah penuh' : 'Ada sisa'}
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </Modal>

      <ConfirmModal
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={handleConfirmExecute}
        title={`Pindahkan ${selectedEntries.length} posisi ke rak ${toLocationCode}?`}
        description={`Sistem akan mencatat ${selectedEntries.length} transaksi TRANSFER terpisah ke rak ${toLocationCode}${
          selectedItemsMeta.some((m) => m.syncChecked)
            ? ` serta menyamakan Rak Default untuk ${selectedItemsMeta.filter((m) => m.syncChecked).length} barang`
            : ''
        }. Lanjutkan?`}
        confirmLabel="Ya, Pindahkan Semua"
        cancelLabel="Periksa Lagi"
      />
    </>
  );
};
