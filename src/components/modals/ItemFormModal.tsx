import React, { useEffect, useRef, useState } from 'react';
import { Camera, Loader2, Sparkles, Trash2 } from 'lucide-react';
import type { UpsertItemPayload } from '../../data/repository';
import { isBulkUnit } from '../../domain/qty';
import {
  normalizeSku,
  SKU_PREFIX_SUGGESTIONS,
  suggestNextSku,
  validateSkuFormat,
} from '../../domain/validation';
import type {
  CriticalityLevel,
  InventoryItem,
  ItemCategory,
  WarehouseLocation,
} from '../../types/inventory';
import { UNIT_OPTIONS } from '../../types/inventory';
import { compressImageFile } from '../../utils/imageCompress';
import { AuthImage } from '../ui/AuthImage';
import { ImageLightbox } from '../ui/ImageLightbox';
import { LocationPicker } from '../ui/LocationPicker';
import { ConfirmModal, Modal } from '../ui/Modal';

export interface PendingPhotoUpload {
  blob: Blob;
  mimeType: 'image/webp' | 'image/jpeg';
  sizeBytes: number;
}

export interface ItemFormPrefill {
  sku?: string;
  name?: string;
  specification?: string;
  unit?: string;
  defaultLocationCode?: string;
  supplierName?: string;
}

interface ItemFormModalProps {
  open: boolean;
  onClose: () => void;
  editingItem?: InventoryItem | null;
  prefill?: ItemFormPrefill | null;
  existingItems?: InventoryItem[];
  locations: WarehouseLocation[];
  isAdmin: boolean;
  onSave: (
    payload: UpsertItemPayload,
    pendingPhoto?: PendingPhotoUpload | null
  ) => string | null | Promise<string | null>;
}

export const ItemFormModal: React.FC<ItemFormModalProps> = ({
  open,
  onClose,
  editingItem,
  prefill,
  existingItems = [],
  locations,
  isAdmin,
  onSave,
}) => {
  const [sku, setSku] = useState('');
  const [skuPrefix, setSkuPrefix] = useState('MRO-01');
  const [name, setName] = useState('');
  const [specification, setSpecification] = useState('');
  const [notes, setNotes] = useState('');
  const [category, setCategory] = useState<ItemCategory>('spare_part');
  const [subCategory, setSubCategory] = useState('');
  const [unit, setUnit] = useState('PCS');
  const [allowDecimal, setAllowDecimal] = useState(false);
  const [minStock, setMinStock] = useState('5');
  const [reorderPoint, setReorderPoint] = useState('10');
  const [maxStock, setMaxStock] = useState('30');
  const [defaultLocationCode, setDefaultLocationCode] = useState('');
  const [unitCost, setUnitCost] = useState('0');
  const [trackBatch, setTrackBatch] = useState(false);
  const [shelfLifeDays, setShelfLifeDays] = useState('180');
  const [criticality, setCriticality] = useState<CriticalityLevel>('standard');
  const [machineRef, setMachineRef] = useState('');
  const [leadTimeDays, setLeadTimeDays] = useState('7');
  const [supplierName, setSupplierName] = useState('');
  const [pendingPhoto, setPendingPhoto] = useState<PendingPhotoUpload | null>(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const [compressing, setCompressing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{
    sku?: string;
    name?: string;
    defaultLocationCode?: string;
    numbers?: string;
  }>({});
  const photoInputRef = useRef<HTMLInputElement>(null);
  const skuInputRef = useRef<HTMLInputElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const locInputRef = useRef<HTMLButtonElement>(null);
  const savingRef = useRef(false);
  const prevOpenRef = useRef(false);
  const initialSnapshotRef = useRef('');
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);

  useEffect(() => {
    return () => {
      if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
    };
  }, [photoPreviewUrl]);

  useEffect(() => {
    const justOpened = open && !prevOpenRef.current;
    prevOpenRef.current = open;
    if (!justOpened) return;
    savingRef.current = false;
    setSaving(false);
    setError(null);
    setFieldErrors({});
    setPendingPhoto(null);
    setPhotoPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setConfirmDiscardOpen(false);
    if (editingItem) {
      const nextShelf = editingItem.shelfLifeDays ? String(editingItem.shelfLifeDays) : '180';
      const nextSpec = editingItem.specification ?? '';
      const nextNotes = editingItem.notes ?? '';
      setSku(editingItem.sku);
      setName(editingItem.name);
      setSpecification(nextSpec);
      setNotes(nextNotes);
      setCategory(editingItem.category);
      setSubCategory(editingItem.subCategory);
      setUnit(editingItem.unit);
      setAllowDecimal(editingItem.allowDecimal);
      setMinStock(String(editingItem.minStock));
      setReorderPoint(String(editingItem.reorderPoint));
      setMaxStock(String(editingItem.maxStock));
      setDefaultLocationCode(editingItem.defaultLocationCode);
      setUnitCost(String(editingItem.unitCost));
      setTrackBatch(editingItem.trackBatch);
      setShelfLifeDays(nextShelf);
      setCriticality(editingItem.criticality);
      setMachineRef(editingItem.machineRef);
      setLeadTimeDays(String(editingItem.leadTimeDays));
      setSupplierName(editingItem.supplierName);
      const matchedPrefix = editingItem.sku.match(/^([A-Z]+-\d{2})/)?.[1];
      if (matchedPrefix) setSkuPrefix(matchedPrefix);
      initialSnapshotRef.current = JSON.stringify({
        sku: editingItem.sku,
        name: editingItem.name,
        specification: nextSpec,
        notes: nextNotes,
        category: editingItem.category,
        subCategory: editingItem.subCategory,
        unit: editingItem.unit,
        allowDecimal: editingItem.allowDecimal,
        minStock: String(editingItem.minStock),
        reorderPoint: String(editingItem.reorderPoint),
        maxStock: String(editingItem.maxStock),
        defaultLocationCode: editingItem.defaultLocationCode,
        unitCost: String(editingItem.unitCost),
        trackBatch: editingItem.trackBatch,
        shelfLifeDays: nextShelf,
        criticality: editingItem.criticality,
        machineRef: editingItem.machineRef,
        leadTimeDays: String(editingItem.leadTimeDays),
        supplierName: editingItem.supplierName,
      });
    } else {
      const activeLocCodes = new Set(locations.map((l) => l.code.trim().toUpperCase()));
      const prefillLoc = prefill?.defaultLocationCode?.trim().toUpperCase();
      const nextLoc =
        prefillLoc && activeLocCodes.has(prefillLoc)
          ? locations.find((l) => l.code.trim().toUpperCase() === prefillLoc)?.code ??
            locations[0]?.code ??
            ''
          : locations[0]?.code ?? '';
      const rawPrefillSku = prefill?.sku ? normalizeSku(prefill.sku) : '';
      const nextSku = rawPrefillSku && !validateSkuFormat(rawPrefillSku) ? rawPrefillSku : '';
      const nextName = prefill?.name?.trim() ?? '';
      const nextSpec = prefill?.specification?.trim() ?? '';
      const rawPrefillUnit = prefill?.unit?.trim().toUpperCase() ?? '';
      const matchedUnit = UNIT_OPTIONS.find((u) => u.toUpperCase() === rawPrefillUnit);
      const nextUnit = matchedUnit ?? 'PCS';
      const nextAllowDecimal = isBulkUnit(nextUnit);
      const nextSupplier = prefill?.supplierName?.trim() ?? '';
      const matchedPrefix = nextSku.match(/^([A-Z]+-\d{2})/)?.[1];

      setSku(nextSku);
      setSkuPrefix(matchedPrefix ?? 'MRO-01');
      setName(nextName);
      setSpecification(nextSpec);
      setNotes('');
      setCategory('spare_part');
      setSubCategory('');
      setUnit(nextUnit);
      setAllowDecimal(nextAllowDecimal);
      setMinStock('5');
      setReorderPoint('10');
      setMaxStock('30');
      setDefaultLocationCode(nextLoc);
      setUnitCost('0');
      setTrackBatch(false);
      setShelfLifeDays('180');
      setCriticality('standard');
      setMachineRef('');
      setLeadTimeDays('7');
      setSupplierName(nextSupplier);
      initialSnapshotRef.current = JSON.stringify({
        sku: nextSku,
        name: nextName,
        specification: nextSpec,
        notes: '',
        category: 'spare_part',
        subCategory: '',
        unit: nextUnit,
        allowDecimal: nextAllowDecimal,
        minStock: '5',
        reorderPoint: '10',
        maxStock: '30',
        defaultLocationCode: nextLoc,
        unitCost: '0',
        trackBatch: false,
        shelfLifeDays: '180',
        criticality: 'standard',
        machineRef: '',
        leadTimeDays: '7',
        supplierName: nextSupplier,
      });
    }
  }, [open, editingItem, prefill, locations]);

  const currentSnapshot = JSON.stringify({
    sku,
    name,
    specification,
    notes,
    category,
    subCategory,
    unit,
    allowDecimal,
    minStock,
    reorderPoint,
    maxStock,
    defaultLocationCode,
    unitCost,
    trackBatch,
    shelfLifeDays,
    criticality,
    machineRef,
    leadTimeDays,
    supplierName,
  });

  const isDirty = Boolean(open && (pendingPhoto !== null || currentSnapshot !== initialSnapshotRef.current));

  const requestClose = () => {
    if (savingRef.current || compressing) return;
    if (isDirty) {
      setConfirmDiscardOpen(true);
      return;
    }
    onClose();
  };

  const handleCategoryChange = (next: ItemCategory) => {
    setCategory(next);
    if (!editingItem) {
      if (next === 'raw_material') {
        setSkuPrefix('RM-01');
        setTrackBatch(true);
        setUnit('KG');
        setAllowDecimal(true);
      } else if (next === 'tools_indirect') {
        setSkuPrefix('MRO-04');
        setTrackBatch(false);
        setUnit('PCS');
        setAllowDecimal(false);
      } else {
        setSkuPrefix('MRO-01');
        setTrackBatch(false);
        setUnit('PCS');
        setAllowDecimal(false);
      }
    }
  };

  const findDuplicateItem = (rawSku: string) => {
    const normalized = normalizeSku(rawSku);
    if (!normalized) return null;
    return (
      existingItems.find(
        (it) => normalizeSku(it.sku) === normalized && (!editingItem || it.id !== editingItem.id)
      ) ?? null
    );
  };

  const duplicateMatch = findDuplicateItem(sku);

  const handleGenerateSku = () => {
    const nextCode = suggestNextSku(
      skuPrefix,
      existingItems.map((it) => it.sku)
    );
    setSku(nextCode);
    if (fieldErrors.sku) setFieldErrors((p) => ({ ...p, sku: undefined }));
  };

  const handleUnitChange = (next: string) => {
    setUnit(next);
    setAllowDecimal(isBulkUnit(next));
  };

  const handlePhotoSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setCompressing(true);
    setError(null);
    try {
      const compressed = await compressImageFile(file, 'item');
      setPendingPhoto({
        blob: compressed.blob,
        mimeType: compressed.mimeType,
        sizeBytes: compressed.sizeBytes,
      });
      setPhotoPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return URL.createObjectURL(compressed.blob);
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memproses foto barang.');
    } finally {
      setCompressing(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingRef.current || compressing) return;

    const normalizedSku = normalizeSku(sku);
    const trimmedName = name.trim();
    const nextErrors: typeof fieldErrors = {};

    const skuValidation = validateSkuFormat(normalizedSku);
    const dup = findDuplicateItem(normalizedSku);
    if (skuValidation) nextErrors.sku = skuValidation;
    else if (dup) {
      nextErrors.sku = `Kode SKU "${normalizedSku}" sudah digunakan oleh "${dup.name}".`;
    }
    if (!trimmedName) nextErrors.name = 'Nama barang wajib diisi.';
    if (!defaultLocationCode) nextErrors.defaultLocationCode = 'Pilih lokasi rak default.';

    const parsedMin = Number(minStock);
    const parsedRop = Number(reorderPoint);
    const parsedMax = Number(maxStock);
    const parsedLt = Number(leadTimeDays);
    if (
      !Number.isFinite(parsedMin) ||
      parsedMin < 0 ||
      !Number.isFinite(parsedRop) ||
      parsedRop < 0 ||
      !Number.isFinite(parsedMax) ||
      parsedMax < 0 ||
      !Number.isFinite(parsedLt) ||
      parsedLt < 0
    ) {
      nextErrors.numbers = 'Safety stock, reorder point, stok maksimum, dan lead time harus berupa angka ≥ 0.';
    } else if (!allowDecimal && (!Number.isInteger(parsedMin) || !Number.isInteger(parsedRop) || !Number.isInteger(parsedMax))) {
      nextErrors.numbers = 'Angka desimal tidak diizinkan untuk satuan ini. Aktifkan opsi desimal bila perlu.';
    }

    setFieldErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      setError('Mohon periksa kembali kolom yang ditandai merah sebelum menyimpan.');
      if (nextErrors.sku) skuInputRef.current?.focus();
      else if (nextErrors.name) nameInputRef.current?.focus();
      else if (nextErrors.defaultLocationCode) locInputRef.current?.focus();
      return;
    }

    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      const payload: UpsertItemPayload = {
        id: editingItem?.id,
        sku: normalizedSku,
        name: trimmedName,
        specification: specification.trim(),
        notes: notes.trim(),
        category,
        subCategory,
        unit,
        allowDecimal,
        minStock: Number(minStock) || 0,
        reorderPoint: Number(reorderPoint) || 0,
        maxStock: Number(maxStock) || 0,
        defaultLocationCode,
        unitCost: isAdmin ? Number(unitCost) || 0 : editingItem?.unitCost ?? 0,
        trackBatch,
        shelfLifeDays: trackBatch ? Number(shelfLifeDays) || null : null,
        criticality,
        machineRef,
        leadTimeDays: Number(leadTimeDays) || 0,
        supplierName,
      };
      const err = await onSave(payload, pendingPhoto);
      if (err) {
        setError(err);
        return;
      }
      onClose();
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const inputCls =
    'mt-1 w-full min-h-[44px] sm:min-h-[40px] rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-base sm:text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)]';
  const labelCls = 'block text-xs font-semibold text-[var(--color-text-secondary)]';

  return (
    <>
    <Modal
      open={open}
      onClose={requestClose}
      disableClose={saving || compressing}
      title={editingItem ? `Ubah Barang · ${editingItem.sku}` : 'Tambah Master Barang'}
      subtitle="Kode SKU divalidasi ASCII aman untuk barcode Code-128B dan wajib unik."
      size="lg"
      footer={
        <>
          <button
            type="button"
            disabled={saving || compressing}
            onClick={requestClose}
            className="min-h-[48px] sm:min-h-[40px] rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-4 text-sm font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] disabled:opacity-50"
          >
            Batal
          </button>
          <button
            type="submit"
            form="item-form"
            disabled={saving || compressing}
            className="min-h-[48px] sm:min-h-[40px] inline-flex items-center justify-center gap-2 rounded-lg bg-[var(--color-primary)] px-5 text-sm font-semibold text-[var(--color-on-primary)] hover:opacity-95 disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />}
            {saving
              ? 'Menyimpan...'
              : editingItem
                ? 'Simpan Perubahan'
                : 'Simpan Barang'}
          </button>
        </>
      }
    >
      <form id="item-form" onSubmit={handleSubmit} noValidate className="space-y-4">
        {error && (
          <div
            role="alert"
            aria-live="assertive"
            className="rounded-lg border border-[var(--color-danger)] bg-[var(--color-danger-soft)] px-3.5 py-2.5 text-sm font-medium text-[var(--color-danger)]"
          >
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="item-sku" className={labelCls}>
              Kode SKU (Barcode-Safe) *
            </label>
            <div className="mt-1 flex gap-2">
              <input
                ref={skuInputRef}
                id="item-sku"
                type="text"
                value={sku}
                onChange={(e) => {
                  setSku(e.target.value.toUpperCase());
                  if (fieldErrors.sku) setFieldErrors((p) => ({ ...p, sku: undefined }));
                }}
                placeholder="Contoh: MRO-01-01-001"
                required
                aria-required="true"
                aria-invalid={Boolean(fieldErrors.sku || duplicateMatch)}
                aria-describedby={fieldErrors.sku || duplicateMatch ? 'item-sku-error' : undefined}
                className={`flex-1 min-h-[44px] sm:min-h-[40px] rounded-lg border bg-[var(--color-bg-surface)] px-3 text-base sm:text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] font-mono ${
                  fieldErrors.sku || duplicateMatch
                    ? 'border-[var(--color-danger)]'
                    : 'border-[var(--color-border-strong)]'
                }`}
              />
              <button
                type="button"
                onClick={handleGenerateSku}
                title="Buat kode otomatis berikutnya yang unik"
                className="min-h-[44px] sm:min-h-[40px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-subtle)] px-3 text-xs font-semibold text-[var(--color-primary)] hover:bg-[var(--color-bg-surface)] whitespace-nowrap shrink-0"
              >
                <Sparkles className="h-3.5 w-3.5" strokeWidth={1.75} />
                Auto
              </button>
            </div>
            <div className="mt-1.5 flex items-center gap-2">
              <select
                aria-label="Pilih prefix kode otomatis"
                value={skuPrefix}
                onChange={(e) => setSkuPrefix(e.target.value)}
                className="flex-1 min-h-[32px] rounded-md border border-[var(--color-border-default)] bg-[var(--color-bg-subtle)]/50 px-2 text-xs text-[var(--color-text-secondary)]"
              >
                {SKU_PREFIX_SUGGESTIONS.map((opt) => (
                  <option key={opt.prefix} value={opt.prefix}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            {(fieldErrors.sku || duplicateMatch) && (
              <p id="item-sku-error" role="alert" className="mt-1 text-xs font-medium text-[var(--color-danger)]">
                {fieldErrors.sku ||
                  `Kode SKU "${normalizeSku(sku)}" sudah digunakan oleh "${duplicateMatch?.name}".`}
              </p>
            )}
            {editingItem && normalizeSku(sku) && normalizeSku(sku) !== editingItem.sku && !duplicateMatch && !fieldErrors.sku && (
              <p className="mt-1 text-[11px] text-[var(--color-text-muted)]">
                Riwayat transaksi lama tetap utuh dan terhubung ke barang ini.
              </p>
            )}
          </div>
          <div>
            <label htmlFor="item-category" className={labelCls}>
              Kategori Barang *
            </label>
            <select
              id="item-category"
              value={category}
              onChange={(e) => handleCategoryChange(e.target.value as ItemCategory)}
              className={inputCls}
            >
              <option value="raw_material">Raw Material</option>
              <option value="spare_part">Spare Part / MRO</option>
              <option value="tools_indirect">Tools & Indirect</option>
            </select>
          </div>
        </div>

        <div>
          <label htmlFor="item-name" className={labelCls}>
            Nama Barang *
          </label>
          <input
            ref={nameInputRef}
            id="item-name"
            type="text"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (fieldErrors.name) setFieldErrors((p) => ({ ...p, name: undefined }));
            }}
            placeholder="Contoh: Deep Groove Ball Bearing SKF 6205-2RS"
            required
            aria-required="true"
            aria-invalid={Boolean(fieldErrors.name)}
            aria-describedby={fieldErrors.name ? 'item-name-error' : undefined}
            className={`${inputCls} ${fieldErrors.name ? 'border-[var(--color-danger)]' : ''}`}
          />
          {fieldErrors.name && (
            <p id="item-name-error" role="alert" className="mt-1 text-xs font-medium text-[var(--color-danger)]">
              {fieldErrors.name}
            </p>
          )}
        </div>

        <div>
          <label htmlFor="item-spec" className={labelCls}>
            Spesifikasi Teknis / Ukuran
          </label>
          <input
            id="item-spec"
            type="text"
            value={specification}
            onChange={(e) => setSpecification(e.target.value)}
            placeholder="Contoh: 8x70R / 200x8x60 Z16 / 24V DC"
            className={inputCls}
          />
        </div>

        {/* Optional Photo Upload */}
        <div className="flex items-center gap-4 rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-subtle)]/40 p-3">
          {photoPreviewUrl || editingItem?.photoId ? (
            <button
              type="button"
              onClick={() => setLightboxOpen(true)}
              aria-label="Lihat foto barang ukuran penuh"
              className="h-16 w-16 shrink-0 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] overflow-hidden cursor-zoom-in hover:ring-2 hover:ring-[var(--color-primary)]/60"
            >
              {photoPreviewUrl ? (
                <img
                  src={photoPreviewUrl}
                  alt="Pratinjau foto barang"
                  className="h-full w-full object-cover"
                />
              ) : (
                <AuthImage
                  mediaId={editingItem?.photoId}
                  alt={name || 'Foto barang'}
                />
              )}
            </button>
          ) : (
            <div className="h-16 w-16 shrink-0 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] overflow-hidden">
              <AuthImage
                mediaId={editingItem?.photoId}
                alt={name || 'Foto barang'}
              />
            </div>
          )}
          <div className="flex-1 min-w-0 space-y-1.5">
            <p className="text-xs font-semibold text-[var(--color-text-primary)]">
              Foto Barang (Opsional)
            </p>
            <p className="text-[11px] text-[var(--color-text-muted)]">
              Otomatis diperkecil (~50–120 KB WebP) agar hemat ruang server.
              {pendingPhoto && (
                <strong className="text-[var(--color-success)]">
                  {' '}Siap diunggah ({Math.round(pendingPhoto.sizeBytes / 1024)} KB)
                </strong>
              )}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={photoInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => void handlePhotoSelected(e)}
              />
              <button
                type="button"
                disabled={compressing}
                onClick={() => photoInputRef.current?.click()}
                className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-xs font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
              >
                <Camera className="h-3.5 w-3.5 text-[var(--color-primary)]" strokeWidth={1.75} />
                {compressing
                  ? 'Mengompres...'
                  : editingItem?.photoId || pendingPhoto
                    ? 'Ganti Foto'
                    : 'Ambil / Pilih Foto'}
              </button>
              {pendingPhoto && (
                <button
                  type="button"
                  onClick={() => {
                    setPendingPhoto(null);
                    setPhotoPreviewUrl((prev) => {
                      if (prev) URL.revokeObjectURL(prev);
                      return null;
                    });
                  }}
                  className="min-h-[36px] inline-flex items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-[var(--color-danger)] hover:bg-[var(--color-danger-soft)]"
                >
                  <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                  Batal
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label htmlFor="item-subcat" className={labelCls}>
              Sub-Kategori
            </label>
            <input
              id="item-subcat"
              type="text"
              value={subCategory}
              onChange={(e) => setSubCategory(e.target.value)}
              placeholder="Polimer / Bearing / APD"
              className={inputCls}
            />
          </div>
          <div>
            <label htmlFor="item-unit" className={labelCls}>
              Satuan *
            </label>
            <select
              id="item-unit"
              value={unit}
              onChange={(e) => handleUnitChange(e.target.value)}
              className={inputCls}
            >
              {UNIT_OPTIONS.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
              {unit && !UNIT_OPTIONS.includes(unit) && (
                <option value={unit}>{unit}</option>
              )}
            </select>
          </div>
          <div>
            <LocationPicker
              id="item-loc"
              label="Lokasi Rak Default *"
              locations={locations}
              value={defaultLocationCode}
              onChange={(nextCode) => {
                setDefaultLocationCode(nextCode);
                if (fieldErrors.defaultLocationCode) {
                  setFieldErrors((p) => ({ ...p, defaultLocationCode: undefined }));
                }
              }}
              hasError={Boolean(fieldErrors.defaultLocationCode)}
              ariaInvalid={Boolean(fieldErrors.defaultLocationCode)}
              ariaDescribedBy={fieldErrors.defaultLocationCode ? 'item-loc-error' : undefined}
              triggerRef={locInputRef}
              modalTitle="Pilih Lokasi Rak Default"
            />
            {fieldErrors.defaultLocationCode && (
              <p id="item-loc-error" role="alert" className="mt-1 text-xs font-medium text-[var(--color-danger)]">
                {fieldErrors.defaultLocationCode}
              </p>
            )}
          </div>
        </div>

        <div className="grid grid-cols-3 gap-3">
          <div>
            <label htmlFor="item-min" className={labelCls}>
              Safety Stock
            </label>
            <input
              id="item-min"
              type="number"
              min="0"
              step={allowDecimal ? '0.001' : '1'}
              value={minStock}
              onChange={(e) => setMinStock(e.target.value)}
              className={`${inputCls} font-mono tabular-nums`}
            />
          </div>
          <div>
            <label htmlFor="item-rop" className={labelCls}>
              Reorder Point
            </label>
            <input
              id="item-rop"
              type="number"
              min="0"
              step={allowDecimal ? '0.001' : '1'}
              value={reorderPoint}
              onChange={(e) => setReorderPoint(e.target.value)}
              className={`${inputCls} font-mono tabular-nums`}
            />
          </div>
          <div>
            <label htmlFor="item-max" className={labelCls}>
              Stok Maksimum
            </label>
            <input
              id="item-max"
              type="number"
              min="0"
              step={allowDecimal ? '0.001' : '1'}
              value={maxStock}
              onChange={(e) => setMaxStock(e.target.value)}
              className={`${inputCls} font-mono tabular-nums`}
            />
          </div>
        </div>
        {fieldErrors.numbers && (
          <p role="alert" className="-mt-2 text-xs font-medium text-[var(--color-danger)]">
            {fieldErrors.numbers}
          </p>
        )}

        <div className={`grid grid-cols-1 ${isAdmin ? 'sm:grid-cols-3' : 'sm:grid-cols-2'} gap-4`}>
          <div>
            <label htmlFor="item-crit" className={labelCls}>
              Tingkat Kritikalitas
            </label>
            <select
              id="item-crit"
              value={criticality}
              onChange={(e) => setCriticality(e.target.value as CriticalityLevel)}
              className={inputCls}
            >
              <option value="critical">Kritis (Stop Produksi)</option>
              <option value="essential">Esensial</option>
              <option value="standard">Standar</option>
            </select>
          </div>
          {isAdmin && (
            <div>
              <label htmlFor="item-cost" className={labelCls}>
                Harga Satuan (Rp)
              </label>
              <input
                id="item-cost"
                type="number"
                min="0"
                step="100"
                value={unitCost}
                onChange={(e) => setUnitCost(e.target.value)}
                className={`${inputCls} font-mono tabular-nums`}
              />
            </div>
          )}
          <div>
            <label htmlFor="item-lt" className={labelCls}>
              Lead Time (Hari)
            </label>
            <input
              id="item-lt"
              type="number"
              min="0"
              step="1"
              value={leadTimeDays}
              onChange={(e) => setLeadTimeDays(e.target.value)}
              className={`${inputCls} font-mono tabular-nums`}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="item-machine" className={labelCls}>
              Mesin / Lini Terkait
            </label>
            <input
              id="item-machine"
              type="text"
              value={machineRef}
              onChange={(e) => setMachineRef(e.target.value)}
              placeholder="Contoh: Extruder Line 1"
              className={inputCls}
            />
          </div>
          <div>
            <label htmlFor="item-supplier" className={labelCls}>
              Supplier Utama
            </label>
            <input
              id="item-supplier"
              type="text"
              value={supplierName}
              onChange={(e) => setSupplierName(e.target.value)}
              placeholder="Contoh: PT Bearing Mandiri"
              className={inputCls}
            />
          </div>
        </div>

        <div>
          <label htmlFor="item-notes" className={labelCls}>
            Catatan / Kode Lama / Referensi BC &amp; STO
          </label>
          <textarea
            id="item-notes"
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Contoh: Kode lama 5606-00087 · Invoice · Catatan STO"
            className={`${inputCls} py-2 resize-y`}
          />
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-4 border-t border-[var(--color-border-default)] pt-4">
          <label className="inline-flex items-center gap-2.5 text-sm font-medium text-[var(--color-text-primary)] cursor-pointer min-h-[40px]">
            <input
              type="checkbox"
              checked={trackBatch}
              onChange={(e) => setTrackBatch(e.target.checked)}
              className="h-4 w-4 rounded accent-[var(--color-primary)]"
            />
            Pelacakan Lot/Batch &amp; Kedaluwarsa (FEFO)
          </label>
          <label className="inline-flex items-center gap-2.5 text-sm font-medium text-[var(--color-text-primary)] cursor-pointer min-h-[40px]">
            <input
              type="checkbox"
              checked={allowDecimal}
              onChange={(e) => setAllowDecimal(e.target.checked)}
              className="h-4 w-4 rounded accent-[var(--color-primary)]"
            />
            Izinkan Angka Desimal (maks 3 digit)
          </label>
        </div>

        {trackBatch && (
          <div className="max-w-xs">
            <label htmlFor="item-shelf" className={labelCls}>
              Umur Simpan Default (Hari)
            </label>
            <input
              id="item-shelf"
              type="number"
              min="1"
              step="1"
              value={shelfLifeDays}
              onChange={(e) => setShelfLifeDays(e.target.value)}
              className={`${inputCls} font-mono tabular-nums`}
            />
          </div>
        )}
      </form>
    </Modal>
    <ConfirmModal
      open={confirmDiscardOpen}
      onClose={() => setConfirmDiscardOpen(false)}
      onConfirm={() => {
        setConfirmDiscardOpen(false);
        onClose();
      }}
      title="Buang perubahan yang belum disimpan?"
      description="Isian formulir barang yang sudah diubah akan hilang jika Anda menutup jendela ini sekarang."
      confirmLabel="Ya, Tutup"
      cancelLabel="Lanjutkan Edit"
      danger
    />
    <ImageLightbox
      open={lightboxOpen && Boolean(photoPreviewUrl || editingItem?.photoId)}
      src={photoPreviewUrl}
      mediaId={photoPreviewUrl ? undefined : editingItem?.photoId}
      alt={name || editingItem?.name || 'Foto barang'}
      caption={sku || editingItem?.sku || undefined}
      onClose={() => setLightboxOpen(false)}
    />
    </>
  );
};
