import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Boxes,
  Camera,
  CheckCircle2,
  Filter,
  HelpCircle,
  ImagePlus,
  Loader2,
  MapPin,
  Plus,
  Search,
  Sparkles,
  Trash2,
  WifiOff,
  ZoomIn,
} from 'lucide-react';
import type { UpsertItemPayload } from '../../data/repository';
import { formatQty } from '../../domain/qty';
import {
  AiItemFinderError,
  compressItemSearchImage,
  findItemsWithAI,
  searchItemsLocallyFuzzy,
  type AiItemConfidence,
  type AiItemFinderResult,
} from '../../services/aiItemFinderService';
import {
  CATEGORY_LABELS,
  type InventoryItem,
  type StockBatch,
  type WarehouseLocation,
} from '../../types/inventory';
import type { CompressedImage } from '../../utils/imageCompress';
import { AuthImage } from '../ui/AuthImage';
import { Modal } from '../ui/Modal';
import {
  ItemFormModal,
  type ItemFormPrefill,
  type PendingPhotoUpload,
} from './ItemFormModal';

interface AiItemFinderModalProps {
  open: boolean;
  onClose: () => void;
  initialQuery?: string;
  items: InventoryItem[];
  batches: StockBatch[];
  locations: WarehouseLocation[];
  isOnline: boolean;
  canEdit: boolean;
  isAdmin?: boolean;
  onSelectItem: (itemId: string) => void;
  onApplySearchFilter: (skuOrQuery: string) => void;
  onOpenRackMap?: (itemId: string) => void;
  onCreateItem?: (
    payload: UpsertItemPayload,
    pendingPhoto?: PendingPhotoUpload | null
  ) => Promise<{ error: string | null; item?: InventoryItem }>;
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', msg: string) => void;
}

const CONFIDENCE_META: Record<
  AiItemConfidence,
  { label: string; icon: React.ComponentType<{ className?: string; strokeWidth?: number }>; cls: string }
> = {
  high: {
    label: 'Sangat Cocok',
    icon: CheckCircle2,
    cls: 'text-[var(--color-success)] bg-[var(--color-success-soft)] border-[var(--color-success)]/30',
  },
  medium: {
    label: 'Cukup Mirip',
    icon: AlertTriangle,
    cls: 'text-[var(--color-warning)] bg-[var(--color-warning-soft)] border-[var(--color-warning)]/35',
  },
  low: {
    label: 'Kemungkinan',
    icon: HelpCircle,
    cls: 'text-[var(--color-text-secondary)] bg-[var(--color-bg-subtle)] border-[var(--color-border-strong)]',
  },
};

export const AiItemFinderModal: React.FC<AiItemFinderModalProps> = ({
  open,
  onClose,
  initialQuery = '',
  items,
  batches,
  locations,
  isOnline,
  canEdit,
  isAdmin = false,
  onSelectItem,
  onApplySearchFilter,
  onOpenRackMap,
  onCreateItem,
  onNotify,
}) => {
  const [queryText, setQueryText] = useState('');
  const [compressed, setCompressed] = useState<CompressedImage | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [fileName, setFileName] = useState('');
  const [zoomOpen, setZoomOpen] = useState(false);

  const [compressing, setCompressing] = useState(false);
  const [searching, setSearching] = useState(false);
  const [result, setResult] = useState<AiItemFinderResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [errorNeedsRedeploy, setErrorNeedsRedeploy] = useState(false);

  const [createModalOpen, setCreateModalOpen] = useState(false);

  const prevOpenRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const reqTokenRef = useRef(0);

  // Build live rack locations per item (active + quarantine positions with qty > 0)
  const itemLocationsMap = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const batch of batches) {
      if (batch.status === 'depleted' || batch.quantity <= 0) continue;
      const code = batch.locationCode.trim();
      if (!code) continue;
      const list = map.get(batch.itemId) ?? [];
      if (!list.includes(code)) list.push(code);
      map.set(batch.itemId, list);
    }
    return map;
  }, [batches]);

  const clearImage = () => {
    setCompressed(null);
    setFileName('');
    setPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (cameraInputRef.current) cameraInputRef.current.value = '';
  };

  useEffect(() => {
    const justOpened = open && !prevOpenRef.current;
    prevOpenRef.current = open;
    if (justOpened) {
      const cleaned = initialQuery.trim();
      setQueryText(cleaned);
      setResult(null);
      setErrorMsg(null);
      setErrorNeedsRedeploy(false);
      setCreateModalOpen(false);
      setZoomOpen(false);
      clearImage();
      window.setTimeout(() => {
        if (!cleaned) textareaRef.current?.focus();
      }, 120);
    }
    if (!open) {
      reqTokenRef.current += 1;
      setSearching(false);
      setCompressing(false);
    }
  }, [open, initialQuery]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const handleSelectFile = async (file: File | undefined) => {
    if (!file) return;
    setErrorMsg(null);
    setErrorNeedsRedeploy(false);
    setCompressing(true);
    try {
      const next = await compressItemSearchImage(file);
      const nextUrl = URL.createObjectURL(next.blob);
      setPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return nextUrl;
      });
      setCompressed(next);
      setFileName(file.name);
      setResult(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal memproses file foto.';
      setErrorMsg(msg);
      onNotify('error', msg);
    } finally {
      setCompressing(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
      if (cameraInputRef.current) cameraInputRef.current.value = '';
    }
  };

  const handleAiSearch = async () => {
    const cleaned = queryText.trim();
    if (!cleaned && !compressed) {
      setErrorMsg('Tulis deskripsi/teks barang atau unggah foto terlebih dahulu.');
      return;
    }
    if (searching || compressing) return;

    const myToken = ++reqTokenRef.current;
    setSearching(true);
    setErrorMsg(null);
    setErrorNeedsRedeploy(false);
    setResult(null);

    try {
      const res = await findItemsWithAI({
        queryText: cleaned,
        image: compressed,
        items,
      });
      if (reqTokenRef.current !== myToken) return;
      setResult(res);
      if (res.matches.length === 0) {
        onNotify('info', 'AI tidak menemukan barang yang cocok di katalog.');
      }
    } catch (err) {
      if (reqTokenRef.current !== myToken) return;
      const msg =
        err instanceof Error ? err.message : 'Gagal mencari barang menggunakan AI.';
      setErrorMsg(msg);
      setErrorNeedsRedeploy(err instanceof AiItemFinderError && err.needsRedeploy);
    } finally {
      if (reqTokenRef.current === myToken) {
        setSearching(false);
      }
    }
  };

  const handleLocalSearch = () => {
    const cleaned = queryText.trim();
    if (!cleaned) {
      setErrorMsg('Ketik kata kunci tulisan untuk melakukan pencarian lokal.');
      return;
    }
    setErrorMsg(null);
    setErrorNeedsRedeploy(false);
    const res = searchItemsLocallyFuzzy(cleaned, items, 8);
    setResult(res);
  };

  const createPrefill: ItemFormPrefill | null = useMemo(() => {
    const baseName = (result?.understoodQuery || queryText).trim();
    if (!baseName) return null;
    const shortName = baseName.slice(0, 120);
    return {
      name: shortName,
      specification:
        queryText.trim() && queryText.trim() !== shortName
          ? queryText.trim().slice(0, 200)
          : undefined,
    };
  }, [result?.understoodQuery, queryText]);

  const canSubmitAi = Boolean(queryText.trim() || compressed) && !searching && !compressing;
  const canSubmitLocal = Boolean(queryText.trim()) && !searching && !compressing;

  return (
    <>
      <Modal
        open={open}
        onClose={() => {
          if (!searching) onClose();
        }}
        title="Cari Barang AI"
        subtitle="Cari berdasarkan tulisan non-barcode, deskripsi bebas, atau foto barang/label"
        size="lg"
      >
        <div className="space-y-4 min-w-0 overflow-x-hidden">
          {!isOnline && (
            <div className="flex items-start gap-2.5 rounded-xl border border-[var(--color-warning)]/40 bg-[var(--color-warning-soft)] p-3 text-xs text-[var(--color-text-primary)]">
              <WifiOff className="h-4 w-4 shrink-0 mt-0.5 text-[var(--color-warning)]" strokeWidth={1.75} />
              <p className="leading-relaxed">
                Perangkat sedang <strong>offline</strong>. Pencarian foto/AI butuh internet — Anda tetap bisa memakai tombol <strong>Cari Lokal</strong> untuk teks.
              </p>
            </div>
          )}

          {/* Input Panel */}
          <div className="rounded-2xl border border-[var(--color-border-default)] bg-[var(--color-bg-subtle)]/60 p-3 sm:p-4 space-y-3 min-w-0">
            <div className="min-w-0">
              <label
                htmlFor="ai-finder-query"
                className="block text-xs font-semibold text-[var(--color-text-secondary)]"
              >
                Tulisan / Nama / Ciri Barang (bukan barcode)
              </label>
              <textarea
                ref={textareaRef}
                id="ai-finder-query"
                rows={2}
                value={queryText}
                onChange={(e) => setQueryText(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && canSubmitAi) {
                    e.preventDefault();
                    void handleAiSearch();
                  }
                }}
                placeholder="Contoh: pelat baja 120x120 tebal 8mm lubang baut 13, bearing 6204, wadah lem mesin karton..."
                className="mt-1.5 w-full min-w-0 rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 py-2.5 text-base sm:text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] focus:border-[var(--color-primary)] focus:outline-none resize-none"
              />
            </div>

            {/* Photo Picker */}
            <div className="space-y-2 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[var(--color-text-secondary)]">
                  Foto Barang atau Label Tulisan (opsional)
                </span>
                {compressed && (
                  <span className="text-[11px] font-mono text-[var(--color-text-muted)] shrink-0">
                    {Math.round(compressed.sizeBytes / 1024)} KB
                  </span>
                )}
              </div>

              <input
                ref={cameraInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => void handleSelectFile(e.target.files?.[0])}
              />
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={(e) => void handleSelectFile(e.target.files?.[0])}
              />

              {previewUrl ? (
                <div className="flex items-center gap-3 rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] p-2 min-w-0">
                  <button
                    type="button"
                    onClick={() => setZoomOpen(true)}
                    className="group relative h-16 w-16 shrink-0 overflow-hidden rounded-lg border border-[var(--color-border-default)] bg-[var(--color-bg-subtle)]"
                    aria-label="Perbesar foto pencarian"
                  >
                    <img
                      src={previewUrl}
                      alt="Foto pencarian barang"
                      className="h-full w-full object-cover"
                    />
                    <span className="absolute inset-0 flex items-center justify-center bg-black/0 group-hover:bg-black/35 transition-colors">
                      <ZoomIn className="h-4 w-4 text-white opacity-0 group-hover:opacity-100" strokeWidth={2} />
                    </span>
                  </button>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-[var(--color-text-primary)] truncate">
                      {fileName || 'Foto terlampir'}
                    </p>
                    <p className="text-[11px] text-[var(--color-text-muted)] mt-0.5">
                      Ketuk foto untuk memperbesar atau ganti foto.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={clearImage}
                    disabled={searching}
                    aria-label="Hapus foto pencarian"
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[var(--color-border-default)] text-[var(--color-danger)] hover:bg-[var(--color-danger-soft)] disabled:opacity-50"
                  >
                    <Trash2 className="h-4 w-4" strokeWidth={1.75} />
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={compressing || searching}
                    onClick={() => cameraInputRef.current?.click()}
                    data-testid="ai-finder-camera-button"
                    className="min-h-[48px] sm:min-h-[40px] inline-flex items-center justify-center gap-2 rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-xs sm:text-sm font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] disabled:opacity-50 transition-colors"
                  >
                    {compressing ? (
                      <Loader2 className="h-4 w-4 animate-spin text-[var(--color-primary)]" strokeWidth={1.75} />
                    ) : (
                      <Camera className="h-4 w-4 text-[var(--color-primary)]" strokeWidth={1.75} />
                    )}
                    Ambil Foto
                  </button>
                  <button
                    type="button"
                    disabled={compressing || searching}
                    onClick={() => fileInputRef.current?.click()}
                    data-testid="ai-finder-upload-button"
                    className="min-h-[48px] sm:min-h-[40px] inline-flex items-center justify-center gap-2 rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-xs sm:text-sm font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] disabled:opacity-50 transition-colors"
                  >
                    <ImagePlus className="h-4 w-4 text-[var(--color-primary)]" strokeWidth={1.75} />
                    Pilih Galeri
                  </button>
                </div>
              )}
            </div>

            {/* Action Buttons */}
            <div className="flex flex-col sm:flex-row gap-2 pt-1">
              <button
                type="button"
                disabled={!canSubmitAi || !isOnline}
                onClick={() => void handleAiSearch()}
                data-testid="ai-finder-submit-button"
                className="flex-1 min-h-[48px] sm:min-h-[42px] inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--color-primary)] px-4 text-sm font-semibold text-[var(--color-on-primary)] hover:opacity-95 active:scale-[0.99] disabled:opacity-50 transition-all"
              >
                {searching ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                    Mencari barang di katalog...
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4" strokeWidth={2} />
                    Cari dengan AI
                  </>
                )}
              </button>
              <button
                type="button"
                disabled={!canSubmitLocal}
                onClick={handleLocalSearch}
                data-testid="ai-finder-local-button"
                className="min-h-[48px] sm:min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-4 text-sm font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] disabled:opacity-50 transition-colors whitespace-nowrap"
              >
                <Search className="h-4 w-4 text-[var(--color-text-secondary)]" strokeWidth={1.75} />
                Cari Lokal
              </button>
            </div>
          </div>

          {/* Error Banner */}
          {errorMsg && (
            <div
              role="alert"
              className="rounded-xl border border-[var(--color-danger)]/40 bg-[var(--color-danger-soft)] p-3 text-xs text-[var(--color-text-primary)] space-y-2"
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-[var(--color-danger)]" strokeWidth={1.75} />
                <p className="leading-relaxed">{errorMsg}</p>
              </div>
              {errorNeedsRedeploy && canSubmitLocal && (
                <button
                  type="button"
                  onClick={handleLocalSearch}
                  className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-xs font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
                >
                  <Search className="h-3.5 w-3.5" strokeWidth={1.75} />
                  Coba Cari Lokal Sementara
                </button>
              )}
            </div>
          )}

          {/* Results */}
          {result && (
            <div className="space-y-3 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-[var(--color-text-primary)] flex items-center gap-1.5">
                    {result.source === 'ai' ? (
                      <>
                        <Sparkles className="h-3.5 w-3.5 text-[var(--color-primary)] shrink-0" strokeWidth={2} />
                        <span>Hasil Rekomendasi AI ({result.matches.length})</span>
                      </>
                    ) : (
                      <>
                        <Search className="h-3.5 w-3.5 text-[var(--color-text-secondary)] shrink-0" strokeWidth={2} />
                        <span>Hasil Pencarian Kata Kunci Lokal ({result.matches.length})</span>
                      </>
                    )}
                  </p>
                  {result.understoodQuery && (
                    <p className="text-[11px] text-[var(--color-text-secondary)] mt-0.5 break-words">
                      Terbaca: <span className="font-medium text-[var(--color-text-primary)]">{result.understoodQuery}</span>
                    </p>
                  )}
                </div>
              </div>

              {result.extractedKeywords.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {result.extractedKeywords.map((kw) => (
                    <span
                      key={kw}
                      className="rounded-md border border-[var(--color-border-default)] bg-[var(--color-bg-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--color-text-secondary)]"
                    >
                      {kw}
                    </span>
                  ))}
                </div>
              )}

              {result.warnings.length > 0 && (
                <div className="rounded-xl border border-[var(--color-warning)]/35 bg-[var(--color-warning-soft)] p-2.5 text-xs text-[var(--color-text-primary)] space-y-1">
                  {result.warnings.map((w, i) => (
                    <p key={i} className="flex items-start gap-1.5 leading-relaxed">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-[var(--color-warning)]" strokeWidth={1.75} />
                      <span>{w}</span>
                    </p>
                  ))}
                </div>
              )}

              {result.matches.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[var(--color-border-strong)] bg-[var(--color-bg-subtle)]/50 p-5 text-center space-y-3">
                  <Boxes className="h-8 w-8 mx-auto text-[var(--color-text-muted)]" strokeWidth={1.5} />
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-[var(--color-text-primary)]">
                      Belum ada barang yang cocok di katalog
                    </p>
                    <p className="text-xs text-[var(--color-text-secondary)]">
                      Coba tambahkan ciri ukuran, merek, atau foto dari sudut yang lebih terang.
                    </p>
                  </div>
                  {canEdit && onCreateItem && (
                    <button
                      type="button"
                      onClick={() => setCreateModalOpen(true)}
                      data-testid="ai-finder-add-item-button"
                      className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--color-primary)] px-4 text-xs font-semibold text-[var(--color-on-primary)] hover:opacity-95"
                    >
                      <Plus className="h-4 w-4" strokeWidth={2} />
                      Daftarkan sebagai Barang Baru
                    </button>
                  )}
                </div>
              ) : (
                <div className="space-y-2.5 min-w-0">
                  {result.matches.map((match) => {
                    const { item } = match;
                    const meta = CONFIDENCE_META[match.confidence];
                    const ConfIcon = meta.icon;
                    const liveRacks = itemLocationsMap.get(item.id) ?? [];
                    const displayRacks =
                      liveRacks.length > 0
                        ? liveRacks.slice(0, 3).join(', ') + (liveRacks.length > 3 ? ` +${liveRacks.length - 3}` : '')
                        : item.defaultLocationCode || 'Belum diatur';

                    return (
                      <div
                        key={item.id}
                        data-testid={`ai-finder-match-${item.sku}`}
                        className="rounded-2xl border border-[var(--color-border-default)] bg-[var(--color-bg-surface)] p-3 space-y-2.5 min-w-0 overflow-hidden hover:border-[var(--color-primary)]/50 transition-colors"
                      >
                        <div className="flex items-start gap-3 min-w-0">
                          <div className="h-12 w-12 shrink-0 overflow-hidden rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-subtle)] flex items-center justify-center">
                            {item.photoId ? (
                              <AuthImage
                                mediaId={item.photoId}
                                alt={item.name}
                                category={item.category}
                              />
                            ) : (
                              <Boxes className="h-5 w-5 text-[var(--color-text-muted)]" strokeWidth={1.5} />
                            )}
                          </div>

                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                              <span
                                className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-semibold ${meta.cls}`}
                              >
                                <ConfIcon className="h-3 w-3 shrink-0" strokeWidth={2} />
                                <span>{meta.label}</span>
                                <span className="font-mono tabular-nums">{match.score}%</span>
                              </span>
                              <span className="font-mono text-[11px] font-semibold text-[var(--color-text-secondary)] truncate">
                                {item.sku}
                              </span>
                            </div>

                            <p className="text-sm font-bold text-[var(--color-text-primary)] leading-snug break-words">
                              {item.name}
                            </p>

                            {item.specification && (
                              <p className="text-xs text-[var(--color-text-secondary)] line-clamp-2 break-words">
                                {item.specification}
                              </p>
                            )}

                            <p className="text-[11px] text-[var(--color-text-muted)] leading-relaxed break-words">
                              {match.reason}
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--color-border-default)]">
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--color-text-secondary)] min-w-0">
                            <span className="inline-flex items-center gap-1 font-mono font-semibold tabular-nums text-[var(--color-text-primary)]">
                              <Boxes className="h-3.5 w-3.5 text-[var(--color-primary)] shrink-0" strokeWidth={1.75} />
                              {formatQty(item.currentStock, item.unit)}
                            </span>
                            <span className="inline-flex items-center gap-1 min-w-0">
                              <MapPin className="h-3.5 w-3.5 text-[var(--color-text-muted)] shrink-0" strokeWidth={1.75} />
                              <span className="font-mono truncate">{displayRacks}</span>
                            </span>
                            <span className="text-[var(--color-text-muted)]">
                              {CATEGORY_LABELS[item.category]}
                            </span>
                          </div>

                          <div className="flex items-center gap-2 w-full sm:w-auto">
                            {onOpenRackMap && (
                              <button
                                type="button"
                                onClick={() => {
                                  onOpenRackMap(item.id);
                                  onClose();
                                }}
                                aria-label={`Lihat lokasi ${item.sku} di Peta Rak`}
                                className="min-h-[40px] sm:min-h-[34px] inline-flex items-center justify-center gap-1 rounded-lg border border-[var(--color-primary)]/40 bg-[var(--color-primary-soft)]/70 px-2.5 text-xs font-semibold text-[var(--color-primary)] hover:opacity-90"
                              >
                                <MapPin className="h-3.5 w-3.5" strokeWidth={1.75} />
                                Peta
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                onApplySearchFilter(item.sku);
                                onClose();
                              }}
                              className="flex-1 sm:flex-initial min-h-[40px] sm:min-h-[34px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-xs font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
                            >
                              <Filter className="h-3.5 w-3.5" strokeWidth={1.75} />
                              Filter
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                onSelectItem(item.id);
                                onClose();
                              }}
                              className="flex-1 sm:flex-initial min-h-[40px] sm:min-h-[34px] inline-flex items-center justify-center gap-1.5 rounded-lg bg-[var(--color-primary)] px-3 text-xs font-semibold text-[var(--color-on-primary)] hover:opacity-95"
                            >
                              Lihat Detail
                              <ArrowRight className="h-3.5 w-3.5" strokeWidth={2} />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}

                  {canEdit && onCreateItem && (
                    <div className="pt-1 flex justify-end">
                      <button
                        type="button"
                        onClick={() => setCreateModalOpen(true)}
                        className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-xs font-semibold text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
                      >
                        <Plus className="h-3.5 w-3.5" strokeWidth={2} />
                        Bukan salah satu di atas? Tambah Barang Baru
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </Modal>

      {/* Zoom preview of search photo */}
      <Modal
        open={zoomOpen && Boolean(previewUrl)}
        onClose={() => setZoomOpen(false)}
        title="Pratinjau Foto Pencarian"
        size="lg"
      >
        {previewUrl && (
          <div className="flex items-center justify-center bg-[var(--color-bg-subtle)] rounded-xl overflow-hidden">
            <img
              src={previewUrl}
              alt="Foto pencarian diperbesar"
              className="max-h-[75vh] w-auto object-contain"
            />
          </div>
        )}
      </Modal>

      {/* Nested ItemFormModal to register a truly new item */}
      {canEdit && onCreateItem && (
        <ItemFormModal
          open={createModalOpen}
          onClose={() => setCreateModalOpen(false)}
          editingItem={null}
          prefill={createPrefill}
          existingItems={items}
          locations={locations}
          isAdmin={isAdmin}
          onSave={async (payload, pendingPhoto) => {
            const res = await onCreateItem(payload, pendingPhoto);
            if (res.error) return res.error;
            setCreateModalOpen(false);
            if (res.item) {
              onSelectItem(res.item.id);
              onClose();
            }
            return null;
          }}
        />
      )}
    </>
  );
};
