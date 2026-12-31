import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Camera,
  Edit3,
  FileText,
  Loader2,
  MapPin,
  Printer,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
  ZoomIn,
} from 'lucide-react';
import { classifyExpiry, formatDateID, getTodayWIB } from '../../domain/dates';
import { sortPositionsFEFO } from '../../domain/fefo';
import { formatCurrencyIDR, formatQty } from '../../domain/qty';
import { generateIdempotencyKey } from '../../domain/validation';
import type { InventoryItem, StockBatch } from '../../types/inventory';
import { CATEGORY_LABELS } from '../../types/inventory';
import { AuthImage } from '../ui/AuthImage';
import { BarcodeSvg } from '../ui/BarcodeSvg';
import { ImageLightbox } from '../ui/ImageLightbox';
import { ConfirmModal, Modal } from '../ui/Modal';
import { CriticalityLabel, ExpiryLabel, StockStatusLabel } from '../ui/StatusIndicators';
import { useBackClose } from '../../utils/backHistory';
import type { TxModalMode } from './TransactionModal';

interface ItemDetailDrawerProps {
  item: InventoryItem | null;
  batches: StockBatch[];
  warnDays: number;
  cautionDays: number;
  canEdit: boolean;
  isAdmin: boolean;
  onClose: () => void;
  onEditItem: (item: InventoryItem) => void;
  onOpenTx: (mode: TxModalMode, itemId: string, posId?: string) => void;
  onOpenScrap?: (itemId: string, posId: string) => void;
  onOpenStockCard: (itemId: string) => void;
  onOpenLabels: (itemId: string) => void;
  onOpenRackMap?: (itemId: string) => void;
  onUploadItemPhoto: (itemId: string, file: File) => Promise<void>;
  onDeleteItemPhoto: (mediaId: string) => Promise<void>;
  onToggleQuarantine: (
    posId: string,
    target: 'active' | 'quarantine',
    reason: string,
    idempotencyKey?: string
  ) => string | null | Promise<string | null>;
  onToggleActive: (item: InventoryItem) => void;
  onSyncDefaultLocation?: (item: InventoryItem, nextLocationCode: string) => Promise<void>;
}

export const ItemDetailDrawer: React.FC<ItemDetailDrawerProps> = ({
  item,
  batches,
  warnDays,
  cautionDays,
  canEdit,
  isAdmin,
  onClose,
  onEditItem,
  onOpenTx,
  onOpenScrap,
  onOpenStockCard,
  onOpenLabels,
  onOpenRackMap,
  onUploadItemPhoto,
  onDeleteItemPhoto,
  onToggleQuarantine,
  onToggleActive,
  onSyncDefaultLocation,
}) => {
  const [quarantineTarget, setQuarantineTarget] = useState<{
    pos: StockBatch;
    next: 'active' | 'quarantine';
  } | null>(null);
  const [scrapConfirmPos, setScrapConfirmPos] = useState<StockBatch | null>(null);
  const [quarantineReason, setQuarantineReason] = useState('');
  const [qError, setQError] = useState<string | null>(null);
  const [quarantineBusy, setQuarantineBusy] = useState(false);
  const quarantineBusyRef = useRef(false);
  const quarantineKeyRef = useRef('');
  const [photoBusy, setPhotoBusy] = useState(false);
  const photoBusyRef = useRef(false);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const [syncingLoc, setSyncingLoc] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);

  const today = getTodayWIB();

  const positions = useMemo(() => {
    if (!item) return [];
    return sortPositionsFEFO(
      batches.filter((b) => b.itemId === item.id && b.status !== 'depleted' && b.quantity > 0)
    );
  }, [batches, item]);

  const singleStockLocation = useMemo(() => {
    if (!item || !item.isActive || positions.length === 0) return null;
    const uniqueLocs = new Set(positions.map((p) => p.locationCode.trim().toUpperCase()));
    if (uniqueLocs.size !== 1) return null;
    const onlyLoc = positions[0].locationCode;
    if (onlyLoc.trim().toUpperCase() === item.defaultLocationCode.trim().toUpperCase()) {
      return null;
    }
    return onlyLoc;
  }, [item, positions]);

  const latestReceivedAt = item?.lastInAt ?? null;

  const drawerRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  const hasQuarantineModalRef = useRef(false);
  onCloseRef.current = onClose;
  hasQuarantineModalRef.current = Boolean(quarantineTarget || scrapConfirmPos);

  const itemId = item?.id ?? null;

  useBackClose(Boolean(itemId), () => onCloseRef.current());

  useEffect(() => {
    if (!itemId) return;
    const prevOverflow = document.body.style.overflow;
    const prevFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    document.body.style.overflow = 'hidden';

    const panel = drawerRef.current;
    if (panel && !panel.contains(document.activeElement)) {
      panel.focus();
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (hasQuarantineModalRef.current) return;
      const openDialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
      const myDialog = drawerRef.current?.closest('[role="dialog"]');
      if (openDialogs.length > 0 && myDialog && openDialogs[openDialogs.length - 1] !== myDialog) {
        return;
      }
      if (e.key === 'Escape') {
        onCloseRef.current();
        return;
      }
      if (e.key === 'Tab' && drawerRef.current) {
        const focusables = Array.from(
          drawerRef.current.querySelectorAll<HTMLElement>(
            'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        ).filter((el) => el.offsetParent !== null);
        if (focusables.length === 0) {
          e.preventDefault();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;
        if (e.shiftKey) {
          if (active === first || active === drawerRef.current || !drawerRef.current.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else if (active === last || !drawerRef.current.contains(active)) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
      if (prevFocused && document.contains(prevFocused)) {
        prevFocused.focus();
      }
    };
  }, [itemId]);

  if (!item) return null;

  return (
    <div
      className="no-print fixed inset-0 z-40 flex justify-end bg-slate-950/45 backdrop-blur-[2px] anim-fade-in"
      role="dialog"
      aria-modal="true"
      aria-label={`Detail ${item.name}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={drawerRef}
        tabIndex={-1}
        className="w-full max-w-xl h-full flex flex-col border-l border-[var(--color-border-default)] bg-[var(--color-bg-surface)] shadow-2xl anim-drawer-in focus:outline-none"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[var(--color-border-default)] px-5 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--color-text-secondary)]">
              <span className="font-mono font-semibold text-[var(--color-text-primary)]">
                {item.sku}
              </span>
              <span aria-hidden="true">·</span>
              <span>{CATEGORY_LABELS[item.category]}</span>
              {!item.isActive && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-semibold text-[var(--color-danger)]">Nonaktif</span>
                </>
              )}
            </div>
            <h2 className="mt-1 text-lg font-bold leading-snug text-[var(--color-text-primary)]">
              {item.name}
            </h2>
            {item.specification && (
              <p className="mt-0.5 text-sm text-[var(--color-text-secondary)]">
                {item.specification}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup panel detail"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)]"
          >
            <X className="h-5 w-5" strokeWidth={1.75} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-5 space-y-6">
          {/* Item Photo Preview */}
          <div className="flex items-center gap-4 rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-subtle)]/40 p-3">
            {item.photoId ? (
              <button
                type="button"
                onClick={() => setLightboxOpen(true)}
                aria-label={`Lihat foto penuh ${item.name}`}
                data-testid="item-detail-photo-btn"
                className="group relative h-20 w-20 shrink-0 rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-surface)] overflow-hidden cursor-zoom-in focus:outline-none focus:ring-2 focus:ring-[var(--color-primary)]"
              >
                <AuthImage mediaId={item.photoId} alt={item.name} category={item.category} />
                <span className="pointer-events-none absolute bottom-1 right-1 flex h-6 w-6 items-center justify-center rounded-md bg-black/60 text-white shadow-sm">
                  <ZoomIn className="h-3.5 w-3.5" strokeWidth={2} />
                </span>
              </button>
            ) : (
              <div className="h-20 w-20 shrink-0 rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-surface)] overflow-hidden">
                <AuthImage mediaId={item.photoId} alt={item.name} category={item.category} />
              </div>
            )}
            <div className="flex-1 min-w-0 space-y-2">
              <p className="text-xs font-semibold text-[var(--color-text-primary)]">
                Foto Fisik Barang
              </p>
              {canEdit ? (
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={photoInputRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (!file || photoBusyRef.current) return;
                      photoBusyRef.current = true;
                      setPhotoBusy(true);
                      try {
                        await onUploadItemPhoto(item.id, file);
                      } finally {
                        photoBusyRef.current = false;
                        setPhotoBusy(false);
                      }
                    }}
                  />
                  <button
                    type="button"
                    disabled={photoBusy}
                    onClick={() => {
                      if (photoBusyRef.current) return;
                      photoInputRef.current?.click();
                    }}
                    className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-xs font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] disabled:opacity-50"
                  >
                    {photoBusy ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--color-primary)]" strokeWidth={2} />
                    ) : (
                      <Camera className="h-3.5 w-3.5 text-[var(--color-primary)]" strokeWidth={1.75} />
                    )}
                    {photoBusy ? 'Memproses...' : item.photoId ? 'Ganti Foto' : 'Unggah Foto'}
                  </button>
                  {item.photoId && (
                    <button
                      type="button"
                      disabled={photoBusy}
                      onClick={async () => {
                        if (!item.photoId || photoBusyRef.current) return;
                        photoBusyRef.current = true;
                        setPhotoBusy(true);
                        try {
                          await onDeleteItemPhoto(item.photoId);
                        } finally {
                          photoBusyRef.current = false;
                          setPhotoBusy(false);
                        }
                      }}
                      className="min-h-[36px] inline-flex items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-[var(--color-danger)] hover:bg-[var(--color-danger-soft)] disabled:opacity-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                      Hapus
                    </button>
                  )}
                </div>
              ) : (
                <p className="text-[11px] text-[var(--color-text-muted)]">
                  {item.photoId
                    ? 'Foto tersimpan di server gudang untuk referensi identifikasi.'
                    : 'Belum ada foto untuk barang ini.'}
                </p>
              )}
            </div>
          </div>

          {/* Primary Stock Summary */}
          <div className="space-y-4 border-b border-[var(--color-border-default)] pb-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="text-xs font-medium text-[var(--color-text-secondary)]">
                  Total Saldo Saat Ini
                </p>
                <p className="mt-1 font-mono text-3xl font-bold tracking-tight tabular-nums text-[var(--color-text-primary)]">
                  {formatQty(item.currentStock)}{' '}
                  <span className="text-base font-medium text-[var(--color-text-secondary)]">
                    {item.unit}
                  </span>
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-3">
                  <StockStatusLabel item={item} />
                  <span aria-hidden="true" className="text-[var(--color-border-strong)]">·</span>
                  <CriticalityLabel level={item.criticality} />
                </div>
              </div>
              <div className="w-40 rounded-xl border border-[var(--color-border-default)] bg-white p-2 shadow-xs">
                <BarcodeSvg value={item.sku} height={36} />
              </div>
            </div>

            {(() => {
              const refMax = Math.max(item.maxStock, item.reorderPoint * 2, item.currentStock, 1);
              const fillPct = Math.max(0, Math.min(100, Math.round((item.currentStock / refMax) * 100)));
              const ropPct = item.reorderPoint > 0 ? Math.min(100, Math.round((item.reorderPoint / refMax) * 100)) : null;
              const barColor =
                item.currentStock <= 0
                  ? 'bg-[var(--color-danger)]'
                  : item.currentStock <= item.reorderPoint
                    ? 'bg-[var(--color-warning)]'
                    : 'bg-[var(--color-success)]';
              return (
                <div className="space-y-1.5">
                  <div className="relative h-2 w-full rounded-full bg-[var(--color-bg-subtle)] overflow-visible">
                    <div
                      className={`h-full rounded-full transition-all duration-200 ${barColor}`}
                      style={{ width: `${fillPct}%` }}
                    />
                    {ropPct !== null && (
                      <div
                        aria-hidden="true"
                        title={`ROP: ${formatQty(item.reorderPoint)}`}
                        className="absolute -top-0.5 h-3 w-0.5 rounded-full bg-[var(--color-text-primary)]/70"
                        style={{ left: `${ropPct}%` }}
                      />
                    )}
                  </div>
                  <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-[var(--color-text-muted)]">
                    <span>Min {formatQty(item.minStock)}</span>
                    <span>ROP {formatQty(item.reorderPoint)}</span>
                    <span>Max {item.maxStock > 0 ? formatQty(item.maxStock) : '—'}</span>
                  </div>
                </div>
              );
            })()}
          </div>

          {/* Quick Actions */}
          <div className="flex flex-wrap gap-2">
            {canEdit && item.isActive && (
              <>
                <button
                  type="button"
                  onClick={() => onOpenTx('IN', item.id)}
                  className="min-h-[48px] sm:min-h-[38px] inline-flex items-center gap-2 rounded-lg bg-[var(--color-success)] px-3.5 text-sm font-semibold text-[var(--color-on-success)] hover:opacity-95"
                >
                  <ArrowDownLeft className="h-4 w-4" strokeWidth={2} />
                  Masuk (IN)
                </button>
                <button
                  type="button"
                  onClick={() => onOpenTx('OUT', item.id)}
                  className="min-h-[48px] sm:min-h-[38px] inline-flex items-center gap-2 rounded-lg bg-[var(--color-danger)] px-3.5 text-sm font-semibold text-[var(--color-on-danger)] hover:opacity-95"
                >
                  <ArrowUpRight className="h-4 w-4" strokeWidth={2} />
                  Keluar (OUT)
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => onOpenStockCard(item.id)}
              className="min-h-[44px] sm:min-h-[38px] inline-flex items-center gap-2 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3.5 text-sm font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
            >
              <FileText className="h-4 w-4" strokeWidth={1.75} />
              Kartu Stok PDF
            </button>
            <button
              type="button"
              onClick={() => onOpenLabels(item.id)}
              className="min-h-[44px] sm:min-h-[38px] inline-flex items-center gap-2 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3.5 text-sm font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
            >
              <Printer className="h-4 w-4" strokeWidth={1.75} />
              Label Barcode
            </button>
            {onOpenRackMap && (
              <button
                type="button"
                onClick={() => onOpenRackMap(item.id)}
                className="min-h-[44px] sm:min-h-[38px] inline-flex items-center gap-2 rounded-lg border border-[var(--color-primary)]/40 bg-[var(--color-primary-soft)]/70 px-3.5 text-sm font-semibold text-[var(--color-primary)] hover:opacity-90"
              >
                <MapPin className="h-4 w-4" strokeWidth={1.75} />
                Peta Rak
              </button>
            )}
            {canEdit && (
              <button
                type="button"
                onClick={() => onEditItem(item)}
                className="min-h-[44px] sm:min-h-[38px] inline-flex items-center gap-2 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3.5 text-sm font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
              >
                <Edit3 className="h-4 w-4" strokeWidth={1.75} />
                Ubah Data
              </button>
            )}
          </div>

          {/* Specification Metadata */}
          <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm border-b border-[var(--color-border-default)] pb-5">
            <div>
              <dt className="text-xs text-[var(--color-text-muted)]">Safety / ROP / Max</dt>
              <dd className="mt-0.5 font-mono tabular-nums font-medium">
                {formatQty(item.minStock)} / {formatQty(item.reorderPoint)} / {formatQty(item.maxStock)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[var(--color-text-muted)]">Rak Default</dt>
              <dd className="mt-0.5 font-mono font-medium">{item.defaultLocationCode || '—'}</dd>
              {canEdit && singleStockLocation && onSyncDefaultLocation && (
                <button
                  type="button"
                  disabled={syncingLoc}
                  data-testid="item-detail-sync-default-loc"
                  onClick={async () => {
                    if (syncingLoc) return;
                    setSyncingLoc(true);
                    try {
                      await onSyncDefaultLocation(item, singleStockLocation);
                    } finally {
                      setSyncingLoc(false);
                    }
                  }}
                  className="mt-1.5 inline-flex min-h-[34px] items-center gap-1 rounded-md border border-[var(--color-primary)]/40 bg-[var(--color-primary-soft)] px-2.5 py-1 text-xs font-semibold text-[var(--color-primary)] hover:opacity-90 disabled:opacity-50 transition-opacity"
                >
                  {syncingLoc ? 'Menyimpan...' : `Samakan ke ${singleStockLocation}`}
                </button>
              )}
            </div>
            {isAdmin && (
              <div>
                <dt className="text-xs text-[var(--color-text-muted)]">Estimasi Nilai Stok</dt>
                <dd className="mt-0.5 font-mono tabular-nums font-medium">
                  {formatCurrencyIDR(item.currentStock * item.unitCost)}
                </dd>
              </div>
            )}
            <div>
              <dt className="text-xs text-[var(--color-text-muted)]">Lead Time Supplier</dt>
              <dd className="mt-0.5 tabular-nums font-medium">{item.leadTimeDays} hari</dd>
            </div>
            <div>
              <dt className="text-xs text-[var(--color-text-muted)]">Mesin / Area</dt>
              <dd className="mt-0.5 font-medium">{item.machineRef || '—'}</dd>
            </div>
            <div>
              <dt className="text-xs text-[var(--color-text-muted)]">Supplier Utama</dt>
              <dd className="mt-0.5 font-medium">{item.supplierName || '—'}</dd>
            </div>
            <div>
              <dt className="text-xs text-[var(--color-text-muted)]">Kedatangan Terakhir</dt>
              <dd className="mt-0.5 font-mono font-medium">
                {latestReceivedAt ? formatDateID(latestReceivedAt) : '—'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[var(--color-text-muted)]">Spesifikasi</dt>
              <dd className="mt-0.5 font-medium">{item.specification || '—'}</dd>
            </div>
          </dl>

          {item.notes && (
            <div className="rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-subtle)]/40 px-4 py-3">
              <p className="text-xs font-semibold text-[var(--color-text-secondary)]">
                Catatan &amp; Referensi Audit
              </p>
              <p className="mt-1 text-xs leading-relaxed text-[var(--color-text-primary)] whitespace-pre-line break-words">
                {item.notes}
              </p>
            </div>
          )}

          {/* Positions (Unified Lot & Bin, sorted FEFO) */}
          <div>
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-semibold text-[var(--color-text-primary)]">
                Posisi Stok per Lot &amp; Lokasi Bin
              </h3>
              <span className="text-xs text-[var(--color-text-muted)]">
                Urutan FEFO
              </span>
            </div>

            {positions.length === 0 ? (
              <p className="rounded-lg border border-dashed border-[var(--color-border-strong)] p-4 text-sm text-[var(--color-text-secondary)]">
                Tidak ada saldo aktif di rak mana pun.
              </p>
            ) : (
              <div className="divide-y divide-[var(--color-border-default)] rounded-xl border border-[var(--color-border-default)]">
                {positions.map((pos, idx) => {
                  const exp = classifyExpiry(pos.expiryDate, warnDays, cautionDays, today);
                  return (
                    <div key={pos.id} className="p-3.5 space-y-2">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="font-mono font-semibold text-[var(--color-text-primary)]">
                              {pos.lotNumber}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono text-[var(--color-text-secondary)]">
                              {pos.locationCode}
                            </span>
                            {idx === 0 && pos.status === 'active' && exp.status !== 'expired' && item.trackBatch && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-semibold text-[var(--color-primary)]">
                                  Ambil Pertama (FEFO)
                                </span>
                              </>
                            )}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                            {pos.status === 'quarantine' ? (
                              <span className="inline-flex items-center gap-1 font-semibold text-[var(--color-info)]">
                                <ShieldAlert className="h-3.5 w-3.5" strokeWidth={2} />
                                Karantina
                              </span>
                            ) : (
                              <ExpiryLabel status={exp.status} daysLeft={exp.daysLeft} />
                            )}
                            <span aria-hidden="true" className="text-[var(--color-border-strong)]">·</span>
                            <span className="font-mono text-[var(--color-text-secondary)]">
                              Masuk {formatDateID(pos.receivedAt)}
                            </span>
                            {pos.supplierRef && (
                              <>
                                <span aria-hidden="true" className="text-[var(--color-border-strong)]">·</span>
                                <span className="font-mono text-[var(--color-text-muted)]">
                                  {pos.supplierRef}
                                </span>
                              </>
                            )}
                            {pos.expiryDate && (
                              <>
                                <span aria-hidden="true" className="text-[var(--color-border-strong)]">·</span>
                                <span className="text-[var(--color-text-muted)]">
                                  Exp {formatDateID(pos.expiryDate)}
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                        <span className="font-mono text-sm font-bold tabular-nums text-[var(--color-text-primary)] shrink-0">
                          {formatQty(pos.quantity, item.unit)}
                        </span>
                      </div>

                      {canEdit && item.isActive && (
                        <div className="flex flex-wrap gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => onOpenTx('TRANSFER', item.id, pos.id)}
                            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-[var(--color-border-strong)] px-2.5 text-xs font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
                          >
                            <ArrowLeftRight className="h-3.5 w-3.5" strokeWidth={1.75} />
                            Pindah Bin
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              quarantineKeyRef.current = generateIdempotencyKey('QR');
                              quarantineBusyRef.current = false;
                              setQuarantineBusy(false);
                              setQuarantineReason('');
                              setQError(null);
                              setQuarantineTarget({
                                pos,
                                next: pos.status === 'quarantine' ? 'active' : 'quarantine',
                              });
                            }}
                            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-[var(--color-border-strong)] px-2.5 text-xs font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
                          >
                            {pos.status === 'quarantine' ? (
                              <>
                                <ShieldCheck className="h-3.5 w-3.5 text-[var(--color-success)]" strokeWidth={1.75} />
                                Lepas Karantina
                              </>
                            ) : (
                              <>
                                <ShieldAlert className="h-3.5 w-3.5 text-[var(--color-warning)]" strokeWidth={1.75} />
                                Karantina
                              </>
                            )}
                          </button>
                          {onOpenScrap && (pos.status === 'quarantine' || exp.status === 'expired') && (
                            <button
                              type="button"
                              onClick={() => setScrapConfirmPos(pos)}
                              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-[var(--color-danger)]/50 bg-[var(--color-danger-soft)] px-2.5 text-xs font-semibold text-[var(--color-danger)] hover:opacity-90"
                            >
                              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                              Keluar / Musnahkan
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {canEdit && (
            <div className="pt-2 border-t border-[var(--color-border-default)] flex justify-between items-center">
              <span className="text-xs text-[var(--color-text-muted)]">
                Status Katalog: {item.isActive ? 'Aktif' : 'Nonaktif'}
              </span>
              <button
                type="button"
                onClick={() => onToggleActive(item)}
                className="min-h-[36px] rounded-md px-3 text-xs font-semibold text-[var(--color-danger)] hover:bg-[var(--color-danger-soft)]"
              >
                {item.isActive ? 'Nonaktifkan Barang' : 'Aktifkan Kembali'}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Quarantine Reason Modal */}
      <Modal
        open={Boolean(quarantineTarget)}
        onClose={() => {
          if (quarantineBusyRef.current) return;
          setQuarantineTarget(null);
        }}
        disableClose={quarantineBusy}
        title={
          quarantineTarget?.next === 'quarantine'
            ? 'Pindahkan ke Karantina'
            : 'Lepas Status Karantina'
        }
        subtitle={
          quarantineTarget
            ? `${quarantineTarget.pos.lotNumber} · ${quarantineTarget.pos.locationCode}`
            : ''
        }
        size="sm"
        footer={
          <>
            <button
              type="button"
              disabled={quarantineBusy}
              onClick={() => {
                if (quarantineBusyRef.current) return;
                setQuarantineTarget(null);
              }}
              className="min-h-[44px] sm:min-h-[40px] rounded-lg border border-[var(--color-border-strong)] px-4 text-sm font-medium disabled:opacity-50"
            >
              Batal
            </button>
            <button
              type="submit"
              form="quarantine-form"
              disabled={quarantineBusy}
              className="min-h-[48px] sm:min-h-[40px] inline-flex items-center justify-center gap-2 rounded-lg bg-[var(--color-primary)] px-4 text-sm font-semibold text-[var(--color-on-primary)] hover:opacity-95 disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {quarantineBusy && <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />}
              {quarantineBusy ? 'Menyimpan...' : 'Simpan Status'}
            </button>
          </>
        }
      >
        <form
          id="quarantine-form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!quarantineTarget || quarantineBusyRef.current) return;
            quarantineBusyRef.current = true;
            setQuarantineBusy(true);
            setQError(null);
            try {
              const key = quarantineKeyRef.current || generateIdempotencyKey('QR');
              quarantineKeyRef.current = key;
              const err = await onToggleQuarantine(
                quarantineTarget.pos.id,
                quarantineTarget.next,
                quarantineReason,
                key
              );
              if (err) {
                setQError(err);
                return;
              }
              setQuarantineTarget(null);
            } finally {
              quarantineBusyRef.current = false;
              setQuarantineBusy(false);
            }
          }}
          className="space-y-3"
        >
          {qError && (
            <p className="rounded-lg bg-[var(--color-danger-soft)] px-3 py-2 text-xs font-medium text-[var(--color-danger)]">
              {qError}
            </p>
          )}
          <label htmlFor="q-reason" className="block text-xs font-semibold text-[var(--color-text-secondary)]">
            Alasan Audit *
          </label>
          <input
            id="q-reason"
            type="text"
            disabled={quarantineBusy}
            value={quarantineReason}
            onChange={(e) => setQuarantineReason(e.target.value)}
            placeholder={
              quarantineTarget?.next === 'quarantine'
                ? 'Contoh: Kemasan rusak / Menunggu uji QC'
                : 'Contoh: Lulus verifikasi ulang QC'
            }
            className="w-full min-h-[44px] rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-base sm:text-sm disabled:opacity-60"
          />
        </form>
      </Modal>

      <ConfirmModal
        open={Boolean(scrapConfirmPos)}
        onClose={() => setScrapConfirmPos(null)}
        onConfirm={() => {
          if (!scrapConfirmPos || !onOpenScrap) return;
          onOpenScrap(item.id, scrapConfirmPos.id);
        }}
        title="Keluarkan dari Karantina / Kedaluwarsa?"
        description={
          scrapConfirmPos
            ? `Batch ${scrapConfirmPos.lotNumber} (${scrapConfirmPos.locationCode}) akan dibuka di form khusus pemusnahan atau retur supplier. Lanjutkan?`
            : ''
        }
        confirmLabel="Lanjutkan"
        danger
      />

      <ImageLightbox
        open={lightboxOpen && Boolean(item.photoId)}
        mediaId={item.photoId}
        alt={item.name}
        caption={item.sku}
        onClose={() => setLightboxOpen(false)}
      />
    </div>
  );
};
