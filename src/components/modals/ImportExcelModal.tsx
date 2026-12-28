import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  Upload,
  XCircle,
} from 'lucide-react';
import { formatQty } from '../../domain/qty';
import {
  downloadInventoryImportTemplate,
  executeInventoryExcelImport,
  parseInventoryExcelImport,
  type InventoryExcelImportPreview,
  type InventoryExcelImportProgress,
  type InventoryExcelImportResult,
} from '../../services/inventoryExcelImport';
import type { InventoryItem, UserRole, WarehouseLocation } from '../../types/inventory';
import { Modal } from '../ui/Modal';

interface ImportExcelModalProps {
  open: boolean;
  onClose: () => void;
  existingItems: InventoryItem[];
  locations: WarehouseLocation[];
  role: UserRole;
  onImported: (result: InventoryExcelImportResult) => void;
  onToast: (type: 'success' | 'warning' | 'error' | 'info', msg: string) => void;
}

const PREVIEW_ROW_LIMIT = 80;

export const ImportExcelModal: React.FC<ImportExcelModalProps> = ({
  open,
  onClose,
  existingItems,
  locations,
  role,
  onImported,
  onToast,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [parsing, setParsing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [preview, setPreview] = useState<InventoryExcelImportPreview | null>(null);
  const [activeTab, setActiveTab] = useState<'master' | 'in'>('master');
  const [includeMaster, setIncludeMaster] = useState(true);
  const [includeIn, setIncludeIn] = useState(true);
  const [parseError, setParseError] = useState<string | null>(null);
  const [progress, setProgress] = useState<InventoryExcelImportProgress | null>(null);
  const [result, setResult] = useState<InventoryExcelImportResult | null>(null);

  const resetState = () => {
    setParsing(false);
    setImporting(false);
    setPreview(null);
    setParseError(null);
    setProgress(null);
    setResult(null);
    setIncludeMaster(true);
    setIncludeIn(true);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleClose = () => {
    if (importing) return;
    resetState();
    onClose();
  };

  const handleFileSelected = async (file: File | null | undefined) => {
    if (!file) return;
    setParseError(null);
    setResult(null);
    setPreview(null);

    if (!file.name.toLowerCase().endsWith('.xlsx')) {
      setParseError('Format file harus Excel (.xlsx). Gunakan template atau hasil Ekspor Excel StokCek.');
      return;
    }

    setParsing(true);
    try {
      const parsed = await parseInventoryExcelImport({
        file,
        existingItems,
        locations,
      });
      setPreview(parsed);
      const hasMaster = parsed.masterRows.length > 0;
      const hasIn = parsed.inRows.length > 0;
      setIncludeMaster(hasMaster);
      setIncludeIn(hasIn);
      setActiveTab(hasMaster ? 'master' : 'in');
    } catch (err) {
      setParseError(
        err instanceof Error ? err.message : 'Gagal membaca file Excel (.xlsx).'
      );
    } finally {
      setParsing(false);
    }
  };

  const runnableMaster = useMemo(() => {
    if (!preview || !includeMaster) return 0;
    return preview.stats.masterCreate + preview.stats.masterUpdate;
  }, [preview, includeMaster]);

  const runnableIn = useMemo(() => {
    if (!preview || !includeIn) return 0;
    return preview.stats.inReady;
  }, [preview, includeIn]);

  const totalRunnable = runnableMaster + runnableIn;

  const handleStartImport = async () => {
    if (!preview || totalRunnable === 0 || importing) return;
    setImporting(true);
    setProgress(null);
    try {
      const res = await executeInventoryExcelImport({
        preview,
        existingItems,
        role,
        includeMaster,
        includeIn,
        onProgress: (p) => setProgress(p),
      });
      setResult(res);
      onImported(res);
    } catch (err) {
      onToast(
        'error',
        err instanceof Error ? err.message : 'Terjadi kesalahan saat mengimpor Excel.'
      );
    } finally {
      setImporting(false);
      setProgress(null);
    }
  };

  const handleDownloadTemplate = () => {
    try {
      const filename = downloadInventoryImportTemplate(locations);
      onToast('success', `Template ${filename} berhasil diunduh.`);
    } catch (err) {
      onToast(
        'error',
        err instanceof Error ? err.message : 'Gagal mengunduh template Excel.'
      );
    }
  };

  const masterPreviewRows = preview?.masterRows.slice(0, PREVIEW_ROW_LIMIT) ?? [];
  const inPreviewRows = preview?.inRows.slice(0, PREVIEW_ROW_LIMIT) ?? [];

  const footer = result ? (
    <button
      type="button"
      onClick={handleClose}
      className="min-h-[48px] sm:min-h-[40px] rounded-xl bg-[var(--color-primary)] px-5 text-sm font-semibold text-[var(--color-on-primary)] hover:opacity-95 transition-all"
    >
      Selesai
    </button>
  ) : preview ? (
    <>
      <button
        type="button"
        disabled={importing}
        onClick={resetState}
        className="min-h-[48px] sm:min-h-[40px] rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-4 text-sm font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] disabled:opacity-40 transition-all"
      >
        Ganti File
      </button>
      <button
        type="button"
        disabled={importing || totalRunnable === 0}
        onClick={() => void handleStartImport()}
        data-testid="import-excel-submit-button"
        className="min-h-[48px] sm:min-h-[40px] inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--color-primary)] px-5 text-sm font-semibold text-[var(--color-on-primary)] hover:opacity-95 disabled:opacity-40 transition-all"
      >
        {importing ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
            Mengimpor...
          </>
        ) : (
          <>
            <Upload className="h-4 w-4" strokeWidth={1.75} />
            Impor {totalRunnable} Baris Valid
          </>
        )}
      </button>
    </>
  ) : (
    <button
      type="button"
      onClick={handleClose}
      className="min-h-[48px] sm:min-h-[40px] rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-4 text-sm font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] transition-all"
    >
      Tutup
    </button>
  );

  return (
    <Modal
      open={open}
      onClose={handleClose}
      disableClose={importing}
      title="Impor Excel (Master Barang & Barang Masuk)"
      subtitle="Tambah/perbarui master barang sekaligus catat transaksi IN secara aman dengan pratinjau & validasi."
      size="xl"
      footer={footer}
    >
      <div className="space-y-4">
        {/* Step 1: Pilih file + tombol unduh template */}
        {!preview && !result && (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-4 py-3">
              <div className="text-xs text-[var(--color-text-secondary)] leading-relaxed">
                Belum punya format file? Unduh template Excel resmi berisi tab{' '}
                <strong className="text-[var(--color-text-primary)]">Master Barang</strong>,{' '}
                <strong className="text-[var(--color-text-primary)]">Riwayat IN</strong>, dan daftar lokasi rak aktif. File hasil Ekspor Excel StokCek juga langsung didukung.
              </div>
              <button
                type="button"
                onClick={handleDownloadTemplate}
                data-testid="import-excel-template-button"
                className="min-h-[48px] sm:min-h-[40px] shrink-0 inline-flex items-center justify-center gap-2 rounded-xl border border-[var(--color-primary)]/40 bg-[var(--color-bg-surface)] px-3.5 text-sm font-semibold text-[var(--color-primary)] hover:bg-[var(--color-primary)]/8 whitespace-nowrap transition-all"
              >
                <Download className="h-4 w-4" strokeWidth={1.75} />
                Unduh Template
              </button>
            </div>

            <label
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const file = e.dataTransfer.files?.[0];
                void handleFileSelected(file);
              }}
              className="flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-6 py-10 text-center cursor-pointer hover:border-[var(--color-primary)] hover:bg-[var(--color-primary)]/5 transition-colors"
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx"
                className="sr-only"
                onChange={(e) => void handleFileSelected(e.target.files?.[0])}
                data-testid="import-excel-file-input"
              />
              {parsing ? (
                <>
                  <Loader2 className="h-8 w-8 animate-spin text-[var(--color-primary)]" strokeWidth={1.75} />
                  <p className="text-sm font-medium text-[var(--color-text-primary)]">
                    Membaca & memvalidasi file Excel...
                  </p>
                </>
              ) : (
                <>
                  <FileSpreadsheet className="h-9 w-9 text-[var(--color-primary)]" strokeWidth={1.5} />
                  <p className="text-sm font-semibold text-[var(--color-text-primary)]">
                    Pilih atau tarik file Excel (.xlsx) ke sini
                  </p>
                  <p className="text-xs text-[var(--color-text-muted)]">
                    Maksimal 15 MB · Baris duplikat pada file yang sama otomatis dilewati saat diimpor ulang
                  </p>
                </>
              )}
            </label>

            {parseError && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-xl border border-[var(--color-danger)]/40 bg-[var(--color-danger-soft)] px-3.5 py-3 text-xs text-[var(--color-danger-text)]"
              >
                <XCircle className="h-4 w-4 shrink-0 mt-0.5" strokeWidth={1.75} />
                <span>{parseError}</span>
              </div>
            )}
          </div>
        )}

        {/* Step 2: Pratinjau & Validasi */}
        {preview && !result && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--color-text-secondary)]">
              <span>
                File: <strong className="text-[var(--color-text-primary)]">{preview.fileName}</strong>
              </span>
              <span>
                Tab terbaca: <strong className="text-[var(--color-text-primary)]">{preview.sheetNames.join(', ')}</strong>
              </span>
            </div>

            {/* Ringkasan validasi */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 py-2.5">
                <div className="text-[11px] font-medium text-[var(--color-text-muted)]">Barang Baru</div>
                <div className="text-lg font-bold tabular-nums text-[var(--color-success-text)]">
                  {preview.stats.masterCreate}
                </div>
              </div>
              <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 py-2.5">
                <div className="text-[11px] font-medium text-[var(--color-text-muted)]">Perbarui Barang</div>
                <div className="text-lg font-bold tabular-nums text-[var(--color-info-text)]">
                  {preview.stats.masterUpdate}
                </div>
              </div>
              <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 py-2.5">
                <div className="text-[11px] font-medium text-[var(--color-text-muted)]">Transaksi IN Siap</div>
                <div className="text-lg font-bold tabular-nums text-[var(--color-primary)]">
                  {preview.stats.inReady}
                </div>
              </div>
              <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 py-2.5">
                <div className="text-[11px] font-medium text-[var(--color-text-muted)]">Baris Error</div>
                <div className="text-lg font-bold tabular-nums text-[var(--color-danger-text)]">
                  {preview.stats.masterError + preview.stats.inError}
                </div>
              </div>
            </div>

            {/* Pilihan bagian yang akan diimpor */}
            <div className="flex flex-col sm:flex-row gap-3">
              <label className="flex items-center gap-2 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-3 py-2 text-sm text-[var(--color-text-primary)] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includeMaster}
                  disabled={importing || preview.stats.masterCreate + preview.stats.masterUpdate === 0}
                  onChange={(e) => setIncludeMaster(e.target.checked)}
                  className="h-4 w-4 accent-[var(--color-primary)]"
                />
                <span>
                  Impor Master Barang ({preview.stats.masterCreate + preview.stats.masterUpdate} valid)
                </span>
              </label>
              <label className="flex items-center gap-2 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-3 py-2 text-sm text-[var(--color-text-primary)] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includeIn}
                  disabled={importing || preview.stats.inReady === 0}
                  onChange={(e) => setIncludeIn(e.target.checked)}
                  className="h-4 w-4 accent-[var(--color-primary)]"
                />
                <span>Impor Riwayat IN ({preview.stats.inReady} valid)</span>
              </label>
            </div>

            {/* Progress bar saat menyimpan */}
            {importing && progress && (
              <div className="rounded-xl border border-[var(--color-primary)]/30 bg-[var(--color-primary)]/5 px-4 py-3 space-y-2">
                <div className="flex items-center justify-between text-xs font-medium text-[var(--color-text-primary)]">
                  <span>
                    {progress.phase === 'master'
                      ? 'Menyimpan Master Barang...'
                      : 'Mencatat Transaksi Barang Masuk (IN)...'}{' '}
                    ({progress.currentSku})
                  </span>
                  <span className="tabular-nums">
                    {progress.done + 1} / {progress.total}
                  </span>
                </div>
                <div className="h-2 w-full rounded-full bg-[var(--color-bg-subtle)] overflow-hidden">
                  <div
                    className="h-full bg-[var(--color-primary)] transition-all duration-150"
                    style={{
                      width: `${Math.min(100, Math.round(((progress.done + 1) / Math.max(1, progress.total)) * 100))}%`,
                    }}
                  />
                </div>
              </div>
            )}

            {/* Tab switch tabel pratinjau */}
            <div className="flex gap-2 border-b border-[var(--color-border)]">
              <button
                type="button"
                aria-pressed={activeTab === 'master'}
                onClick={() => setActiveTab('master')}
                className={`min-h-[40px] px-3.5 text-sm font-semibold border-b-2 transition-colors ${
                  activeTab === 'master'
                    ? 'border-[var(--color-primary)] text-[var(--color-primary)]'
                    : 'border-transparent text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)]'
                }`}
              >
                Master Barang ({preview.masterRows.length})
              </button>
              <button
                type="button"
                aria-pressed={activeTab === 'in'}
                onClick={() => setActiveTab('in')}
                className={`min-h-[40px] px-3.5 text-sm font-semibold border-b-2 transition-colors ${
                  activeTab === 'in'
                    ? 'border-[var(--color-primary)] text-[var(--color-primary)]'
                    : 'border-transparent text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)]'
                }`}
              >
                Riwayat IN ({preview.inRows.length})
              </button>
            </div>

            {/* Tabel Pratinjau Master Barang */}
            {activeTab === 'master' && (
              <div className="rounded-xl border border-[var(--color-border)] overflow-x-auto max-h-72 overflow-y-auto">
                {preview.masterRows.length === 0 ? (
                  <p className="p-4 text-xs text-[var(--color-text-muted)]">
                    Tidak ada tab Master Barang / kategori pada file ini.
                  </p>
                ) : (
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="sticky top-0 bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)]">
                      <tr>
                        <th className="px-3 py-2 font-semibold whitespace-nowrap">Baris</th>
                        <th className="px-3 py-2 font-semibold whitespace-nowrap">Status</th>
                        <th className="px-3 py-2 font-semibold whitespace-nowrap">SKU</th>
                        <th className="px-3 py-2 font-semibold whitespace-nowrap">Nama Barang</th>
                        <th className="px-3 py-2 font-semibold whitespace-nowrap">Rak</th>
                        <th className="px-3 py-2 font-semibold whitespace-nowrap">Unit</th>
                        <th className="px-3 py-2 font-semibold">Catatan Validasi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--color-border)]">
                      {masterPreviewRows.map((row) => (
                        <tr key={`${row.sheetName}-${row.rowNum}-${row.sku}`}>
                          <td className="px-3 py-2 tabular-nums text-[var(--color-text-muted)] whitespace-nowrap">
                            {row.sheetName} #{row.rowNum}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap font-semibold">
                            {row.action === 'create' && (
                              <span className="inline-flex items-center gap-1 text-[var(--color-success-text)]">
                                <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={2} /> Baru
                              </span>
                            )}
                            {row.action === 'update' && (
                              <span className="inline-flex items-center gap-1 text-[var(--color-info-text)]">
                                <AlertCircle className="h-3.5 w-3.5" strokeWidth={2} /> Perbarui
                              </span>
                            )}
                            {row.action === 'error' && (
                              <span className="inline-flex items-center gap-1 text-[var(--color-danger-text)]">
                                <XCircle className="h-3.5 w-3.5" strokeWidth={2} /> Error
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2 font-mono text-[var(--color-text-primary)] whitespace-nowrap">
                            {row.sku || '—'}
                          </td>
                          <td className="px-3 py-2 text-[var(--color-text-primary)] max-w-[200px] truncate">
                            {row.name || '—'}
                          </td>
                          <td className="px-3 py-2 font-mono whitespace-nowrap">
                            {row.defaultLocationCode || '—'}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap">{row.unit || '—'}</td>
                          <td className="px-3 py-2 text-[var(--color-danger-text)]">
                            {row.errors.length > 0
                              ? row.errors.join(' ')
                              : row.warnings.length > 0
                                ? <span className="text-[var(--color-warning-text)]">{row.warnings.join(' ')}</span>
                                : <span className="text-[var(--color-text-muted)]">Siap</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                {preview.masterRows.length > PREVIEW_ROW_LIMIT && (
                  <p className="border-t border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 py-2 text-[11px] text-[var(--color-text-muted)]">
                    Menampilkan {PREVIEW_ROW_LIMIT} dari {preview.masterRows.length} baris Master Barang. Seluruh baris valid tetap ikut diimpor.
                  </p>
                )}
              </div>
            )}

            {/* Tabel Pratinjau Riwayat IN */}
            {activeTab === 'in' && (
              <div className="rounded-xl border border-[var(--color-border)] overflow-x-auto max-h-72 overflow-y-auto">
                {preview.inRows.length === 0 ? (
                  <p className="p-4 text-xs text-[var(--color-text-muted)]">
                    Tidak ada tab Riwayat IN pada file ini.
                  </p>
                ) : (
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="sticky top-0 bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)]">
                      <tr>
                        <th className="px-3 py-2 font-semibold whitespace-nowrap">Baris</th>
                        <th className="px-3 py-2 font-semibold whitespace-nowrap">Status</th>
                        <th className="px-3 py-2 font-semibold whitespace-nowrap">SKU</th>
                        <th className="px-3 py-2 font-semibold whitespace-nowrap text-right">Qty IN</th>
                        <th className="px-3 py-2 font-semibold whitespace-nowrap">Rak</th>
                        <th className="px-3 py-2 font-semibold whitespace-nowrap">Lot</th>
                        <th className="px-3 py-2 font-semibold whitespace-nowrap">Ref / Invoice</th>
                        <th className="px-3 py-2 font-semibold">Catatan Validasi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--color-border)]">
                      {inPreviewRows.map((row) => (
                        <tr key={`${row.sheetName}-${row.rowNum}-${row.idempotencyKey}`}>
                          <td className="px-3 py-2 tabular-nums text-[var(--color-text-muted)] whitespace-nowrap">
                            #{row.rowNum}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap font-semibold">
                            {row.status === 'ready' ? (
                              <span className="inline-flex items-center gap-1 text-[var(--color-success-text)]">
                                <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={2} />
                                {row.usesNewMasterItem ? 'Siap (SKU baru)' : 'Siap IN'}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[var(--color-danger-text)]">
                                <XCircle className="h-3.5 w-3.5" strokeWidth={2} /> Error
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2 font-mono text-[var(--color-text-primary)] whitespace-nowrap">
                            {row.sku || '—'}
                          </td>
                          <td className="px-3 py-2 text-right font-semibold tabular-nums whitespace-nowrap">
                            {row.qty > 0 ? `${formatQty(row.qty)} ${row.unit}` : '—'}
                          </td>
                          <td className="px-3 py-2 font-mono whitespace-nowrap">
                            {row.locationCode || '—'}
                          </td>
                          <td className="px-3 py-2 font-mono whitespace-nowrap">{row.lotNumber}</td>
                          <td className="px-3 py-2 max-w-[140px] truncate">
                            {row.referenceDoc || '—'}
                          </td>
                          <td className="px-3 py-2 text-[var(--color-danger-text)]">
                            {row.errors.length > 0
                              ? row.errors.join(' ')
                              : row.warnings.length > 0
                                ? <span className="text-[var(--color-warning-text)]">{row.warnings.join(' ')}</span>
                                : <span className="text-[var(--color-text-muted)]">Siap</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                {preview.inRows.length > PREVIEW_ROW_LIMIT && (
                  <p className="border-t border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 py-2 text-[11px] text-[var(--color-text-muted)]">
                    Menampilkan {PREVIEW_ROW_LIMIT} dari {preview.inRows.length} baris Riwayat IN. Seluruh baris valid tetap ikut diimpor.
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        {/* Step 3: Hasil Impor */}
        {result && (
          <div className="space-y-4">
            <div className="flex items-start gap-3 rounded-xl border border-[var(--color-success)]/40 bg-[var(--color-success-soft)] px-4 py-3 text-sm text-[var(--color-success-text)]">
              <CheckCircle2 className="h-5 w-5 shrink-0 mt-0.5" strokeWidth={2} />
              <div>
                <p className="font-semibold">Proses impor Excel selesai</p>
                <p className="text-xs mt-1">
                  Barang baru: <strong>{result.itemsCreated}</strong> · Barang diperbarui:{' '}
                  <strong>{result.itemsUpdated}</strong> · Transaksi IN tercatat:{' '}
                  <strong>{result.inCreated}</strong> · Duplikat dilewati:{' '}
                  <strong>{result.inDuplicates}</strong> · Gagal:{' '}
                  <strong>{result.failed.length}</strong>
                </p>
              </div>
            </div>

            {result.failed.length > 0 && (
              <div className="rounded-xl border border-[var(--color-danger)]/40 overflow-hidden">
                <div className="bg-[var(--color-danger-soft)] px-3.5 py-2 text-xs font-semibold text-[var(--color-danger-text)]">
                  Baris yang gagal disimpan ({result.failed.length})
                </div>
                <ul className="divide-y divide-[var(--color-border)] max-h-48 overflow-y-auto text-xs">
                  {result.failed.map((f, idx) => (
                    <li key={`${f.phase}-${f.rowNum}-${idx}`} className="px-3.5 py-2">
                      <strong className="font-mono">{f.sku}</strong> ({f.sheetName} #{f.rowNum}):{' '}
                      <span className="text-[var(--color-danger-text)]">{f.message}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
};
