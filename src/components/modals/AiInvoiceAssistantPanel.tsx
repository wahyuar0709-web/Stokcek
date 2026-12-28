import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useBackClose } from '../../utils/backHistory';
import {
  AlertCircle,
  AlertTriangle,
  Camera,
  CheckCircle2,
  FileCheck2,
  ImagePlus,
  Loader2,
  Paperclip,
  Plus,
  ScanText,
  Sparkles,
  Trash2,
  Upload,
  WifiOff,
  X,
  ZoomIn,
} from 'lucide-react';
import type { UpsertItemPayload } from '../../data/repository';
import { sortLocationsNatural } from '../../domain/locations';
import {
  AiInvoiceError,
  compressInvoiceImage,
  matchInvoiceLinesToCatalog,
  parseInvoiceImageWithAI,
  postAiInvoiceDraft,
  validateDraftLine,
  type AiDraftPostProgress,
  type AiDraftPostResult,
  type AiInvoiceDraftLine,
  type AiInvoiceHeader,
} from '../../services/aiInvoiceService';
import type {
  InventoryItem,
  StockBatch,
  WarehouseLocation,
} from '../../types/inventory';
import type { CompressedImage } from '../../utils/imageCompress';
import { ItemPicker } from '../ui/ItemPicker';
import { LocationPicker } from '../ui/LocationPicker';
import { ConfirmModal, Modal } from '../ui/Modal';
import {
  ItemFormModal,
  type ItemFormPrefill,
  type PendingPhotoUpload,
} from './ItemFormModal';

interface AiInvoiceAssistantPanelProps {
  open: boolean;
  onClose: () => void;
  items: InventoryItem[];
  batches: StockBatch[];
  locations: WarehouseLocation[];
  isOnline: boolean;
  isAdmin?: boolean;
  onCreateItem?: (
    payload: UpsertItemPayload,
    pendingPhoto?: PendingPhotoUpload | null
  ) => Promise<{ error: string | null; item?: InventoryItem }>;
  onPosted: (summary: {
    savedCount: number;
    duplicateCount: number;
    errorCount: number;
    receiptAttached: boolean;
    receiptError: string | null;
  }) => void;
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', msg: string) => void;
}

type PanelStage = 'idle' | 'compressing' | 'parsing' | 'draft' | 'posting' | 'done';

export const AiInvoiceAssistantPanel: React.FC<AiInvoiceAssistantPanelProps> = ({
  open,
  onClose,
  items,
  batches,
  locations,
  isOnline,
  isAdmin = false,
  onCreateItem,
  onPosted,
  onNotify,
}) => {
  const [stage, setStage] = useState<PanelStage>('idle');
  const [compressed, setCompressed] = useState<CompressedImage | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [fileName, setFileName] = useState('');
  const [zoomOpen, setZoomOpen] = useState(false);

  const [header, setHeader] = useState<AiInvoiceHeader>({
    supplierName: '',
    referenceDoc: '',
    documentDate: '',
  });
  const [lines, setLines] = useState<AiInvoiceDraftLine[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [attachReceipt, setAttachReceipt] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmPostOpen, setConfirmPostOpen] = useState(false);
  const [postProgress, setPostProgress] = useState<AiDraftPostProgress | null>(null);
  const [postResult, setPostResult] = useState<AiDraftPostResult | null>(null);
  const [createForLineId, setCreateForLineId] = useState<string | null>(null);
  const [createdItems, setCreatedItems] = useState<InventoryItem[]>([]);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const busyRef = useRef(false);
  const scanTokenRef = useRef(0);

  const mergedItems = useMemo(() => {
    if (createdItems.length === 0) return items;
    const existingIds = new Set(items.map((it) => it.id));
    const extras = createdItems.filter((it) => !existingIds.has(it.id));
    return extras.length > 0 ? [...extras, ...items] : items;
  }, [items, createdItems]);

  const activeItems = useMemo(() => mergedItems.filter((it) => it.isActive), [mergedItems]);
  const itemMap = useMemo(() => new Map(mergedItems.map((it) => [it.id, it])), [mergedItems]);
  const activeLocations = useMemo(
    () => sortLocationsNatural(locations.filter((l) => l.isActive)),
    [locations]
  );
  const activeLocationCodes = useMemo(
    () => new Set(activeLocations.map((l) => l.code.trim().toUpperCase())),
    [activeLocations]
  );

  const createLine = useMemo(
    () => (createForLineId ? lines.find((l) => l.id === createForLineId) ?? null : null),
    [createForLineId, lines]
  );

  const createPrefill: ItemFormPrefill | null = useMemo(() => {
    if (!createLine) return null;
    return {
      sku: createLine.rawCode || undefined,
      name: createLine.rawName || undefined,
      unit: createLine.rawUnit || undefined,
      defaultLocationCode: createLine.locationCode || undefined,
      supplierName: header.supplierName || undefined,
    };
  }, [createLine, header.supplierName]);

  // Revoke object URL cleanly on replace/unmount
  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  // ESC closes panel when not busy
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !zoomOpen && !confirmPostOpen && !createForLineId && !busyRef.current) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, zoomOpen, confirmPostOpen, createForLineId, onClose]);

  const resetAll = () => {
    scanTokenRef.current += 1;
    busyRef.current = false;
    setStage('idle');
    setCompressed(null);
    setPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setFileName('');
    setHeader({ supplierName: '', referenceDoc: '', documentDate: '' });
    setLines([]);
    setWarnings([]);
    setErrorMsg(null);
    setPostProgress(null);
    setPostResult(null);
    setConfirmPostOpen(false);
    setZoomOpen(false);
    setCreateForLineId(null);
  };

  const handleClose = () => {
    if (busyRef.current) return;
    onClose();
  };

  useBackClose(open, handleClose, busyRef);

  const handleSelectFile = async (file: File | undefined) => {
    if (!file || busyRef.current) return;
    const token = ++scanTokenRef.current;
    setErrorMsg(null);
    setWarnings([]);
    setLines([]);
    setPostResult(null);
    setStage('compressing');
    busyRef.current = true;
    try {
      const nextCompressed = await compressInvoiceImage(file);
      if (token !== scanTokenRef.current) return;
      const nextUrl = URL.createObjectURL(nextCompressed.blob);
      setPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return nextUrl;
      });
      setCompressed(nextCompressed);
      setFileName(file.name);
      setStage('idle');
    } catch (err) {
      if (token !== scanTokenRef.current) return;
      setStage('idle');
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memproses file gambar.');
    } finally {
      if (token === scanTokenRef.current) busyRef.current = false;
    }
  };

  const handleParseWithAI = async () => {
    if (!compressed || busyRef.current) return;
    if (!isOnline) {
      setErrorMsg('Perangkat sedang offline. Sambungkan ke internet untuk membaca foto dokumen.');
      return;
    }
    const token = ++scanTokenRef.current;
    busyRef.current = true;
    setErrorMsg(null);
    setWarnings([]);
    setPostResult(null);
    setStage('parsing');
    try {
      const extracted = await parseInvoiceImageWithAI(compressed);
      if (token !== scanTokenRef.current) return;
      const matchedLines = matchInvoiceLinesToCatalog(extracted.items, items, locations);
      setHeader(extracted.header);
      setWarnings(extracted.warnings);
      setLines(matchedLines);
      setStage('draft');
      if (matchedLines.length === 0) {
        setErrorMsg(
          'AI tidak menemukan baris barang fisik pada foto ini. Pastikan foto menampilkan tabel barang dengan jelas.'
        );
      }
    } catch (err) {
      if (token !== scanTokenRef.current) return;
      setStage('idle');
      if (err instanceof AiInvoiceError) {
        setErrorMsg(err.message);
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Gagal membaca dokumen.');
      }
    } finally {
      if (token === scanTokenRef.current) busyRef.current = false;
    }
  };

  const handleCancelParsing = () => {
    scanTokenRef.current += 1;
    busyRef.current = false;
    setStage('idle');
    onNotify('info', 'Pembacaan dokumen dibatalkan.');
  };

  const updateLine = (id: string, patch: Partial<AiInvoiceDraftLine>) => {
    setLines((prev) => prev.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  };

  const handleSelectItemForLine = (lineId: string, nextItemId: string) => {
    const nextItem = itemMap.get(nextItemId);
    setLines((prev) =>
      prev.map((l) => {
        if (l.id !== lineId) return l;
        if (!nextItem) {
          return {
            ...l,
            matchedItemId: '',
            matchStatus: 'unmatched',
            matchReason: 'Belum dipilih',
            include: false,
          };
        }
        const defaultLoc = activeLocationCodes.has(nextItem.defaultLocationCode.toUpperCase())
          ? nextItem.defaultLocationCode
          : activeLocations[0]?.code ?? l.locationCode;
        return {
          ...l,
          matchedItemId: nextItem.id,
          matchStatus: 'matched',
          matchReason: 'Dipilih manual',
          locationCode: defaultLoc,
          include: true,
          postStatus: 'idle',
          postMessage: '',
        };
      })
    );
  };

  const removeLine = (lineId: string) => {
    setLines((prev) => prev.filter((l) => l.id !== lineId));
  };

  const lineValidationMap = useMemo(() => {
    const map = new Map<string, string | null>();
    for (const line of lines) {
      map.set(line.id, validateDraftLine(line, itemMap, activeLocationCodes));
    }
    return map;
  }, [lines, itemMap, activeLocationCodes]);

  const draftStats = useMemo(() => {
    let matched = 0;
    let review = 0;
    let unmatched = 0;
    let selected = 0;
    let readyToPost = 0;
    let selectedErrors = 0;
    for (const line of lines) {
      if (line.matchStatus === 'matched') matched += 1;
      else if (line.matchStatus === 'needs_review') review += 1;
      else unmatched += 1;
      if (line.include && line.postStatus !== 'saved' && line.postStatus !== 'duplicate') {
        selected += 1;
        const err = lineValidationMap.get(line.id);
        if (err) selectedErrors += 1;
        else readyToPost += 1;
      }
    }
    return { matched, review, unmatched, selected, readyToPost, selectedErrors };
  }, [lines, lineValidationMap]);

  const handleConfirmPost = async () => {
    if (busyRef.current || draftStats.selected === 0) return;
    busyRef.current = true;
    setStage('posting');
    setErrorMsg(null);
    setPostProgress({ done: 0, total: draftStats.selected, currentLabel: 'Menyiapkan...' });
    try {
      const res = await postAiInvoiceDraft({
        header,
        lines,
        items: mergedItems,
        locations,
        receiptImage: compressed,
        attachReceipt,
        onProgress: (p) => setPostProgress(p),
      });
      setLines(res.updatedLines);
      setPostResult(res);
      setStage('done');
      onPosted({
        savedCount: res.savedCount,
        duplicateCount: res.duplicateCount,
        errorCount: res.errorCount,
        receiptAttached: res.receiptAttached,
        receiptError: res.receiptError,
      });
    } catch (err) {
      setStage('draft');
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan draf ke stok masuk.');
    } finally {
      busyRef.current = false;
    }
  };

  if (!open) return null;

  const isBusy = stage === 'compressing' || stage === 'parsing' || stage === 'posting';
  const postPct =
    postProgress && postProgress.total > 0
      ? Math.min(100, Math.round((postProgress.done / postProgress.total) * 100))
      : 0;

  const inputCls =
    'w-full min-h-[44px] sm:min-h-[36px] rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-2.5 text-base sm:text-xs text-[var(--color-text-primary)] focus:border-[var(--color-primary)] focus:outline-none transition-colors disabled:opacity-60';

  return (
    <>
      <div
        className="no-print fixed inset-0 z-50 flex justify-end bg-slate-950/45 backdrop-blur-[2px] anim-fade-in"
        role="dialog"
        aria-modal="true"
        aria-label="Asisten AI Scan Surat Jalan"
        onClick={(e) => {
          if (e.target === e.currentTarget && !isBusy) handleClose();
        }}
      >
        <div className="w-full max-w-3xl h-[96vh] sm:h-full mt-auto sm:mt-0 flex flex-col rounded-t-3xl sm:rounded-none sm:border-l border-[var(--color-border-default)] bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] shadow-2xl overflow-hidden">
          {/* Header */}
          <div className="flex items-start justify-between gap-2.5 border-b border-[var(--color-border-default)] px-3.5 sm:px-5 py-3.5 sm:py-4 shrink-0">
            <div className="flex items-start gap-2.5 min-w-0">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--color-primary-soft)] text-[var(--color-primary)]">
                <Sparkles className="h-4.5 w-4.5" strokeWidth={1.75} />
              </div>
              <div className="min-w-0">
                <h2 className="text-[15px] sm:text-base font-bold tracking-tight leading-snug">
                  Asisten AI — Scan Surat Jalan &amp; Invoice
                </h2>
                <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
                  Foto dokumen dibaca menjadi draf Barang Masuk (IN). Stok hanya berubah setelah Anda konfirmasi.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleClose}
              disabled={isBusy}
              aria-label="Tutup panel asisten AI"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)] disabled:opacity-40"
            >
              <X className="h-5 w-5" strokeWidth={1.75} />
            </button>
          </div>

          {/* Body */}
          <div className="flex-1 overflow-y-auto overflow-x-hidden px-3.5 sm:px-5 py-4 space-y-4">
            {!isOnline && (
              <div className="flex items-start gap-2.5 rounded-xl border border-[var(--color-warning)]/40 bg-[var(--color-warning-soft)] px-3.5 py-2.5 text-xs text-[var(--color-warning)]">
                <WifiOff className="h-4 w-4 shrink-0 mt-0.5" strokeWidth={1.75} />
                <span>
                  Perangkat sedang offline. Sambungkan ke internet untuk memakai pembaca dokumen AI.
                </span>
              </div>
            )}

            {/* Upload / Preview Zone */}
            <section className="rounded-2xl border border-[var(--color-border-default)] bg-[var(--color-bg-subtle)]/60 p-4 space-y-3">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  void handleSelectFile(file);
                }}
              />
              <input
                ref={cameraInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                capture="environment"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  void handleSelectFile(file);
                }}
              />

              {!previewUrl ? (
                <div className="flex flex-col items-center justify-center gap-3 py-5 text-center">
                  <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[var(--color-border-default)] bg-[var(--color-bg-surface)] text-[var(--color-primary)]">
                    <ImagePlus className="h-6 w-6" strokeWidth={1.6} />
                  </div>
                  <div className="space-y-1 max-w-md">
                    <p className="text-sm font-semibold text-[var(--color-text-primary)]">
                      Ambil atau unggah foto surat jalan / invoice
                    </p>
                    <p className="text-xs text-[var(--color-text-secondary)]">
                      Tips hasil akurat: pencahayaan cukup, posisi kertas lurus, seluruh kolom kode, nama barang, dan qty terlihat tajam.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => cameraInputRef.current?.click()}
                      className="min-h-[48px] sm:min-h-[40px] inline-flex items-center gap-2 rounded-xl bg-[var(--color-primary)] px-4 text-sm font-semibold text-[var(--color-on-primary)] hover:opacity-95 disabled:opacity-50"
                    >
                      <Camera className="h-4 w-4" strokeWidth={1.75} />
                      Ambil Foto
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => fileInputRef.current?.click()}
                      className="min-h-[48px] sm:min-h-[40px] inline-flex items-center gap-2 rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-4 text-sm font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] disabled:opacity-50"
                    >
                      <Upload className="h-4 w-4" strokeWidth={1.75} />
                      Pilih Gambar
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col sm:flex-row gap-3 items-start">
                  <button
                    type="button"
                    onClick={() => setZoomOpen(true)}
                    className="group relative h-28 w-full sm:w-36 shrink-0 overflow-hidden rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)]"
                    aria-label="Perbesar pratinjau foto dokumen"
                  >
                    <img
                      src={previewUrl}
                      alt="Pratinjau surat jalan"
                      className="h-full w-full object-cover"
                    />
                    <span className="absolute bottom-1.5 right-1.5 inline-flex items-center gap-1 rounded-md bg-slate-900/75 px-2 py-0.5 text-[11px] font-medium text-white">
                      <ZoomIn className="h-3 w-3" strokeWidth={2} />
                      Zoom
                    </span>
                  </button>
                  <div className="flex-1 min-w-0 space-y-2 w-full">
                    <div>
                      <p className="text-xs font-semibold text-[var(--color-text-primary)] truncate">
                        {fileName || 'Foto Dokumen'}
                      </p>
                      <p className="text-[11px] text-[var(--color-text-muted)] font-mono tabular-nums">
                        {compressed
                          ? `Siap dibaca · ${compressed.width}×${compressed.height} px · ${Math.max(1, Math.round(compressed.sizeBytes / 1024))} KB`
                          : 'Mengompres foto...'}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {stage !== 'parsing' && (
                        <button
                          type="button"
                          disabled={isBusy || !compressed || !isOnline}
                          onClick={() => void handleParseWithAI()}
                          data-testid="ai-invoice-parse-button"
                          className="min-h-[44px] sm:min-h-[38px] inline-flex items-center gap-2 rounded-xl bg-[var(--color-primary)] px-3.5 text-xs sm:text-sm font-semibold text-[var(--color-on-primary)] hover:opacity-95 disabled:opacity-50"
                        >
                          <ScanText className="h-4 w-4" strokeWidth={1.75} />
                          {lines.length > 0 ? 'Baca Ulang dengan AI' : 'Baca Dokumen dengan AI'}
                        </button>
                      )}
                      {stage === 'parsing' && (
                        <button
                          type="button"
                          onClick={handleCancelParsing}
                          className="min-h-[44px] sm:min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3.5 text-xs sm:text-sm font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
                        >
                          Batal Baca
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => fileInputRef.current?.click()}
                        className="min-h-[44px] sm:min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-xs font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] disabled:opacity-50"
                      >
                        Ganti Foto
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={resetAll}
                        className="min-h-[44px] sm:min-h-[38px] inline-flex items-center gap-1 rounded-xl px-2.5 text-xs font-medium text-[var(--color-text-muted)] hover:text-[var(--color-danger)] disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                        Hapus
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {(stage === 'compressing' || stage === 'parsing') && (
                <div className="flex items-center gap-2.5 rounded-xl border border-[var(--color-primary)]/30 bg-[var(--color-primary-soft)] px-3.5 py-2.5 text-xs font-medium text-[var(--color-primary)]">
                  <Loader2 className="h-4 w-4 animate-spin shrink-0" strokeWidth={2} />
                  <span>
                    {stage === 'compressing'
                      ? 'Mengompres foto agar cepat diunggah...'
                      : 'Membaca surat jalan dan mencocokkan barang dengan katalog SKU...'}
                  </span>
                </div>
              )}
            </section>

            {/* Error Alert */}
            {errorMsg && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-xl border border-[var(--color-danger)]/35 bg-[var(--color-danger-soft)] px-3.5 py-3 text-xs font-medium text-[var(--color-danger)]"
              >
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" strokeWidth={1.75} />
                <span>{errorMsg}</span>
              </div>
            )}

            {/* AI Warnings */}
            {warnings.length > 0 && (
              <div className="rounded-xl border border-[var(--color-warning)]/35 bg-[var(--color-warning-soft)] px-3.5 py-3 text-xs text-[var(--color-warning)] space-y-1">
                <div className="flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                  Catatan Pemeriksaan AI
                </div>
                <ul className="list-disc pl-5 space-y-0.5 text-[var(--color-text-primary)]">
                  {warnings.map((w, idx) => (
                    <li key={idx}>{w}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* Post Progress */}
            {stage === 'posting' && postProgress && (
              <div className="space-y-2 rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-subtle)] p-4">
                <div className="flex items-center justify-between text-xs font-medium">
                  <span className="truncate pr-2 text-[var(--color-text-primary)]">
                    Mencatat IN: <strong className="font-mono">{postProgress.currentLabel}</strong>
                  </span>
                  <span className="font-mono tabular-nums text-[var(--color-text-secondary)] shrink-0">
                    {postProgress.done}/{postProgress.total} ({postPct}%)
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--color-bg-surface)]">
                  <div
                    className="h-full bg-[var(--color-primary)] transition-all duration-150"
                    style={{ width: `${postPct}%` }}
                  />
                </div>
              </div>
            )}

            {/* Completion Summary */}
            {postResult && (
              <div
                className={`rounded-xl border px-4 py-3 text-xs space-y-1.5 ${
                  postResult.errorCount === 0
                    ? 'border-[var(--color-success)]/35 bg-[var(--color-success-soft)] text-[var(--color-success)]'
                    : 'border-[var(--color-warning)]/35 bg-[var(--color-warning-soft)] text-[var(--color-warning)]'
                }`}
              >
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <FileCheck2 className="h-4 w-4 shrink-0" strokeWidth={2} />
                  <span>
                    Hasil Simpan: {postResult.savedCount} tercatat, {postResult.duplicateCount} dilewati (duplikat), {postResult.errorCount} gagal.
                  </span>
                </div>
                {postResult.receiptAttached && (
                  <p className="text-[var(--color-text-primary)]">
                    Foto surat jalan berhasil dilampirkan ke transaksi masuk pertama.
                  </p>
                )}
                {postResult.receiptError && (
                  <p className="text-[var(--color-danger)]">{postResult.receiptError}</p>
                )}
              </div>
            )}

            {/* Editable Draft Section */}
            {lines.length > 0 && (
              <div className="space-y-4">
                {/* Header Dokumen */}
                <section className="rounded-2xl border border-[var(--color-border-default)] p-4 space-y-3">
                  <h3 className="text-sm font-semibold text-[var(--color-text-primary)]">
                    Header Dokumen (Bisa Diedit)
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label htmlFor="ai-supplier" className="block text-[11px] font-semibold text-[var(--color-text-secondary)] mb-1">
                        Supplier / Pengirim
                      </label>
                      <input
                        id="ai-supplier"
                        type="text"
                        disabled={isBusy}
                        value={header.supplierName}
                        onChange={(e) => setHeader((h) => ({ ...h, supplierName: e.target.value }))}
                        placeholder="Nama supplier..."
                        className={inputCls}
                      />
                    </div>
                    <div>
                      <label htmlFor="ai-ref" className="block text-[11px] font-semibold text-[var(--color-text-secondary)] mb-1">
                        No. Invoice / Surat Jalan
                      </label>
                      <input
                        id="ai-ref"
                        type="text"
                        disabled={isBusy}
                        value={header.referenceDoc}
                        onChange={(e) => setHeader((h) => ({ ...h, referenceDoc: e.target.value }))}
                        placeholder="INV / DO / SJ..."
                        className={`${inputCls} font-mono`}
                      />
                    </div>
                    <div>
                      <label htmlFor="ai-doc-date" className="block text-[11px] font-semibold text-[var(--color-text-secondary)] mb-1">
                        Tanggal Dokumen
                      </label>
                      <input
                        id="ai-doc-date"
                        type="date"
                        disabled={isBusy}
                        value={header.documentDate}
                        onChange={(e) => setHeader((h) => ({ ...h, documentDate: e.target.value }))}
                        className={`${inputCls} font-mono`}
                      />
                    </div>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs text-[var(--color-text-secondary)] cursor-pointer select-none pt-0.5">
                    <input
                      type="checkbox"
                      checked={attachReceipt}
                      disabled={isBusy}
                      onChange={(e) => setAttachReceipt(e.target.checked)}
                      className="h-4 w-4 rounded border-[var(--color-border-strong)] accent-[var(--color-primary)]"
                    />
                    <Paperclip className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                    Lampirkan foto surat jalan sebagai bukti transaksi masuk
                  </label>
                </section>

                {/* KPI Mini Summary */}
                <div className="grid grid-cols-3 gap-2">
                  <div className="rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-subtle)] px-3 py-2">
                    <p className="text-[11px] text-[var(--color-text-secondary)]">Cocok</p>
                    <p className="font-mono text-base font-bold tabular-nums text-[var(--color-success)]">
                      {draftStats.matched}
                    </p>
                  </div>
                  <div className="rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-subtle)] px-3 py-2">
                    <p className="text-[11px] text-[var(--color-text-secondary)]">Perlu Dicek</p>
                    <p className="font-mono text-base font-bold tabular-nums text-[var(--color-warning)]">
                      {draftStats.review}
                    </p>
                  </div>
                  <div className="rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-subtle)] px-3 py-2">
                    <p className="text-[11px] text-[var(--color-text-secondary)]">Belum Ada</p>
                    <p className="font-mono text-base font-bold tabular-nums text-[var(--color-danger)]">
                      {draftStats.unmatched}
                    </p>
                  </div>
                </div>

                {/* Editable Lines */}
                <section className="space-y-2.5">
                  <h3 className="text-sm font-semibold text-[var(--color-text-primary)]">
                    Draf Barang Masuk ({lines.length} baris)
                  </h3>
                  <div className="space-y-3">
                    {lines.map((line) => {
                      const matchedItem = itemMap.get(line.matchedItemId);
                      const rowError = line.include ? lineValidationMap.get(line.id) : null;
                      const isLocked = line.postStatus === 'saved' || line.postStatus === 'duplicate';

                      return (
                        <div
                          key={line.id}
                          className={`rounded-2xl border p-3 sm:p-3.5 space-y-3 overflow-hidden transition-colors ${
                            line.postStatus === 'saved'
                              ? 'border-[var(--color-success)]/40 bg-[var(--color-success-soft)]/35'
                              : line.postStatus === 'error'
                                ? 'border-[var(--color-danger)]/40 bg-[var(--color-danger-soft)]/25'
                                : line.include
                                  ? 'border-[var(--color-border-strong)] bg-[var(--color-bg-surface)]'
                                  : 'border-[var(--color-border-default)] bg-[var(--color-bg-subtle)]/50 opacity-85'
                          }`}
                        >
                          {/* Top row: checkbox + source text + match status + delete */}
                          <div className="flex items-start gap-2.5 min-w-0">
                            <input
                              type="checkbox"
                              aria-label={`Pilih baris ${line.index + 1}`}
                              checked={line.include}
                              disabled={isBusy || isLocked}
                              onChange={(e) => updateLine(line.id, { include: e.target.checked })}
                              className="mt-0.5 h-5 w-5 shrink-0 rounded border-[var(--color-border-strong)] accent-[var(--color-primary)]"
                            />
                            <div className="flex-1 min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                <span className="font-mono text-[11px] font-semibold text-[var(--color-text-muted)]">
                                  #{line.index + 1}
                                </span>
                                {line.rawCode && (
                                  <span className="font-mono text-xs font-semibold text-[var(--color-text-primary)] break-all">
                                    {line.rawCode}
                                  </span>
                                )}
                                <span className="text-xs font-semibold text-[var(--color-text-primary)] break-words leading-snug">
                                  {line.rawName}
                                </span>
                                {line.rawUnit && (
                                  <span className="font-mono text-[11px] text-[var(--color-text-muted)]">
                                    ({line.rawUnit})
                                  </span>
                                )}
                              </div>
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
                                {line.matchStatus === 'matched' && (
                                  <span className="inline-flex items-center gap-1 font-semibold text-[var(--color-success)]">
                                    <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={2} />
                                    Cocok
                                  </span>
                                )}
                                {line.matchStatus === 'needs_review' && (
                                  <span className="inline-flex items-center gap-1 font-semibold text-[var(--color-warning)]">
                                    <AlertTriangle className="h-3.5 w-3.5" strokeWidth={2} />
                                    Perlu Dicek
                                  </span>
                                )}
                                {line.matchStatus === 'unmatched' && (
                                  <span className="inline-flex items-center gap-1 font-semibold text-[var(--color-danger)]">
                                    <AlertCircle className="h-3.5 w-3.5" strokeWidth={2} />
                                    Belum Ada di Katalog
                                  </span>
                                )}
                                <span className="text-[var(--color-text-muted)]">· {line.matchReason}</span>
                              </div>
                            </div>
                            {!isLocked && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => removeLine(line.id)}
                                aria-label={`Hapus baris ${line.index + 1}`}
                                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[var(--color-text-muted)] hover:bg-[var(--color-danger-soft)] hover:text-[var(--color-danger)] disabled:opacity-40"
                              >
                                <Trash2 className="h-4 w-4" strokeWidth={1.75} />
                              </button>
                            )}
                          </div>

                          {/* Item picker & add new item shortcut */}
                          <div className="sm:pl-7 space-y-2.5 min-w-0">
                            <div className="min-w-0 space-y-2">
                              <ItemPicker
                                id={`ai-item-picker-${line.id}`}
                                label="Barang di Katalog StokCek"
                                placeholder="Pilih barang dari katalog..."
                                items={activeItems}
                                batches={batches}
                                selectedItemId={line.matchedItemId}
                                disabled={isBusy || isLocked}
                                onSelect={(itemId) => handleSelectItemForLine(line.id, itemId)}
                              />

                              {onCreateItem && !isLocked && line.matchStatus !== 'matched' && (
                                <button
                                  type="button"
                                  disabled={isBusy || !isOnline}
                                  onClick={() => setCreateForLineId(line.id)}
                                  data-testid={`ai-line-add-item-${line.index + 1}`}
                                  className={`w-full sm:w-auto min-h-[44px] sm:min-h-[36px] inline-flex items-center justify-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition-colors disabled:opacity-50 ${
                                    line.matchStatus === 'unmatched'
                                      ? 'border-[var(--color-primary)]/45 bg-[var(--color-primary-soft)] text-[var(--color-primary)] hover:opacity-90'
                                      : 'border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]'
                                  }`}
                                >
                                  <Plus className="h-3.5 w-3.5 shrink-0" strokeWidth={2.25} />
                                  Tambah Barang Baru ke Katalog
                                </button>
                              )}
                            </div>

                            <div className="grid grid-cols-[minmax(84px,0.72fr)_minmax(0,1.28fr)] sm:grid-cols-4 gap-2 min-w-0">
                              <div className="min-w-0">
                                <label
                                  htmlFor={`ai-qty-${line.id}`}
                                  className="block text-xs font-semibold text-[var(--color-text-secondary)] truncate"
                                >
                                  Qty {matchedItem ? `(${matchedItem.unit})` : ''}
                                </label>
                                <input
                                  id={`ai-qty-${line.id}`}
                                  type="text"
                                  inputMode="decimal"
                                  disabled={isBusy || isLocked}
                                  value={line.qtyInput}
                                  onChange={(e) => updateLine(line.id, { qtyInput: e.target.value })}
                                  placeholder="0"
                                  className="mt-1 w-full min-w-0 min-h-[48px] sm:min-h-[40px] rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-2.5 text-base sm:text-sm font-mono tabular-nums text-[var(--color-text-primary)] focus:border-[var(--color-primary)] focus:outline-none transition-colors disabled:opacity-60"
                                />
                              </div>
                              <div className="min-w-0">
                                <LocationPicker
                                  id={`ai-loc-${line.id}`}
                                  label="Lokasi Rak"
                                  locations={activeLocations}
                                  value={line.locationCode}
                                  onChange={(nextCode) => updateLine(line.id, { locationCode: nextCode })}
                                  disabled={isBusy || isLocked}
                                  placeholder="Pilih rak..."
                                  modalTitle="Pilih Lokasi Rak"
                                />
                              </div>
                              {matchedItem?.trackBatch && (
                                <div className="col-span-2 grid grid-cols-2 gap-2 sm:contents min-w-0">
                                  <div className="min-w-0">
                                    <label
                                      htmlFor={`ai-lot-${line.id}`}
                                      className="block text-xs font-semibold text-[var(--color-text-secondary)] truncate"
                                    >
                                      Lot / Batch *
                                    </label>
                                    <input
                                      id={`ai-lot-${line.id}`}
                                      type="text"
                                      disabled={isBusy || isLocked}
                                      value={line.lotNumber}
                                      onChange={(e) =>
                                        updateLine(line.id, { lotNumber: e.target.value.toUpperCase() })
                                      }
                                      placeholder="LOT-..."
                                      className="mt-1 w-full min-w-0 min-h-[48px] sm:min-h-[40px] rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-2.5 text-base sm:text-sm font-mono text-[var(--color-text-primary)] focus:border-[var(--color-primary)] focus:outline-none transition-colors disabled:opacity-60"
                                    />
                                  </div>
                                  <div className="min-w-0">
                                    <label
                                      htmlFor={`ai-exp-${line.id}`}
                                      className="block text-xs font-semibold text-[var(--color-text-secondary)] truncate"
                                    >
                                      Exp. Date
                                    </label>
                                    <input
                                      id={`ai-exp-${line.id}`}
                                      type="date"
                                      disabled={isBusy || isLocked}
                                      value={line.expiryDate}
                                      onChange={(e) => updateLine(line.id, { expiryDate: e.target.value })}
                                      className="mt-1 w-full min-w-0 min-h-[48px] sm:min-h-[40px] rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-2.5 text-base sm:text-sm font-mono text-[var(--color-text-primary)] focus:border-[var(--color-primary)] focus:outline-none transition-colors disabled:opacity-60"
                                    />
                                  </div>
                                </div>
                              )}
                            </div>

                            {rowError && (
                              <p className="text-[11px] font-medium text-[var(--color-danger)]">
                                {rowError}
                              </p>
                            )}
                            {line.postMessage && (
                              <p
                                className={`text-[11px] font-medium ${
                                  line.postStatus === 'saved'
                                    ? 'text-[var(--color-success)]'
                                    : line.postStatus === 'duplicate'
                                      ? 'text-[var(--color-info)]'
                                      : 'text-[var(--color-danger)]'
                                }`}
                              >
                                {line.postMessage}
                              </p>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-2.5 border-t border-[var(--color-border-default)] bg-[var(--color-bg-surface)] px-3.5 sm:px-5 py-3.5 shrink-0">
            <button
              type="button"
              onClick={handleClose}
              disabled={isBusy}
              className="min-h-[48px] sm:min-h-[40px] rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-4 text-sm font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] disabled:opacity-50"
            >
              Tutup
            </button>

            {lines.length > 0 && (
              <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                {draftStats.selectedErrors > 0 && (
                  <span className="text-xs font-medium text-[var(--color-danger)]">
                    {draftStats.selectedErrors} baris terpilih perlu dilengkapi
                  </span>
                )}
                <button
                  type="button"
                  disabled={
                    isBusy ||
                    !isOnline ||
                    draftStats.selected === 0 ||
                    draftStats.selectedErrors > 0
                  }
                  onClick={() => setConfirmPostOpen(true)}
                  data-testid="ai-invoice-submit-button"
                  className="min-h-[48px] sm:min-h-[40px] inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--color-success)] px-4 text-sm font-semibold text-[var(--color-on-success)] hover:opacity-95 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <CheckCircle2 className="h-4 w-4" strokeWidth={2} />
                  Simpan {draftStats.readyToPost} Baris ke Stok Masuk (IN)
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Confirm posting modal */}
      <ConfirmModal
        open={confirmPostOpen}
        onClose={() => setConfirmPostOpen(false)}
        onConfirm={handleConfirmPost}
        title="Simpan Draf ke Stok Masuk (IN)?"
        description={`Sebanyak ${draftStats.readyToPost} baris barang terpilih akan dicatat permanen sebagai transaksi IN${
          header.referenceDoc ? ` dengan referensi "${header.referenceDoc}"` : ''
        }. Pastikan nama barang, qty, dan lokasi rak sudah sesuai dengan fisik barang.`}
        confirmLabel="Ya, Catat Barang Masuk"
      />

      {/* Image Zoom modal */}
      <Modal
        open={zoomOpen && Boolean(previewUrl)}
        onClose={() => setZoomOpen(false)}
        title={fileName || 'Pratinjau Dokumen'}
        size="xl"
      >
        {previewUrl && (
          <div className="flex items-center justify-center bg-[var(--color-bg-subtle)] rounded-xl overflow-hidden">
            <img
              src={previewUrl}
              alt="Foto surat jalan diperbesar"
              className="max-h-[72vh] w-auto object-contain"
            />
          </div>
        )}
      </Modal>

      {/* Create New Item modal triggered from an unmatched/review draft line */}
      {onCreateItem && (
        <ItemFormModal
          open={Boolean(createForLineId)}
          onClose={() => setCreateForLineId(null)}
          prefill={createPrefill}
          existingItems={mergedItems}
          locations={locations}
          isAdmin={isAdmin}
          onSave={async (payload, pendingPhoto) => {
            const targetLineId = createForLineId;
            const res = await onCreateItem(payload, pendingPhoto);
            if (res.error) return res.error;
            if (res.item) {
              const savedItem = res.item;
              setCreatedItems((prev) => [
                savedItem,
                ...prev.filter((it) => it.id !== savedItem.id),
              ]);
              if (targetLineId) {
                setLines((prev) =>
                  prev.map((l) =>
                    l.id === targetLineId
                      ? {
                          ...l,
                          matchedItemId: savedItem.id,
                          matchStatus: 'matched',
                          matchReason: 'Baru ditambahkan ke katalog',
                          locationCode: activeLocationCodes.has(
                            savedItem.defaultLocationCode.toUpperCase()
                          )
                            ? savedItem.defaultLocationCode
                            : l.locationCode,
                          include: true,
                          postStatus: 'idle',
                          postMessage: '',
                        }
                      : l
                  )
                );
              }
            }
            return null;
          }}
        />
      )}
    </>
  );
};
