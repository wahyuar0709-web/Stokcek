import React, { useMemo, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Grid3x3, Info, Loader2 } from 'lucide-react';
import {
  ALPHABET_BINS,
  buildRackRangePlan,
  DEFAULT_BIN_END,
  DEFAULT_BIN_START,
  DEFAULT_RACK_END,
  DEFAULT_RACK_START,
} from '../../domain/locations';
import type { WarehouseLocation } from '../../types/inventory';
import { Modal } from '../ui/Modal';

export interface BulkLocationProgress {
  done: number;
  total: number;
  currentCode: string;
}

export interface BulkLocationResult {
  createdCount: number;
  skippedCount: number;
  errors: Array<{ code: string; message: string }>;
}

interface BulkLocationModalProps {
  open: boolean;
  onClose: () => void;
  existingLocations: WarehouseLocation[];
  onBulkSave: (
    items: WarehouseLocation[],
    onProgress: (p: BulkLocationProgress) => void
  ) => Promise<BulkLocationResult>;
}

export const BulkLocationModal: React.FC<BulkLocationModalProps> = ({
  open,
  onClose,
  existingLocations,
  onBulkSave,
}) => {
  const [rackStart, setRackStart] = useState(String(DEFAULT_RACK_START));
  const [rackEnd, setRackEnd] = useState(String(DEFAULT_RACK_END));
  const [binStart, setBinStart] = useState(DEFAULT_BIN_START);
  const [binEnd, setBinEnd] = useState(DEFAULT_BIN_END);
  const [separator, setSeparator] = useState<'' | '-'>('');
  const [submitting, setSubmitting] = useState(false);
  const [progress, setProgress] = useState<BulkLocationProgress | null>(null);
  const [result, setResult] = useState<BulkLocationResult | null>(null);
  const submittingRef = useRef(false);

  const existingSet = useMemo(
    () => new Set(existingLocations.map((l) => l.code.trim().toUpperCase())),
    [existingLocations]
  );

  const plan = useMemo(
    () =>
      buildRackRangePlan({
        rackStart: Number(rackStart),
        rackEnd: Number(rackEnd),
        binStart,
        binEnd,
        separator,
        zonePrefix: 'Rak ',
        existingCodes: existingSet,
      }),
    [rackStart, rackEnd, binStart, binEnd, separator, existingSet]
  );

  const groupedPreview = useMemo(() => {
    const groups = new Map<string, Array<{ code: string; exists: boolean }>>();
    for (const code of plan.allCodes) {
      const m = code.match(/^(\d+)/);
      const rackKey = m ? `Rak ${m[1]}` : 'Lainnya';
      const arr = groups.get(rackKey) ?? [];
      arr.push({ code, exists: existingSet.has(code) });
      groups.set(rackKey, arr);
    }
    return Array.from(groups.entries());
  }, [plan.allCodes, existingSet]);

  const handleClose = () => {
    if (submittingRef.current) return;
    setResult(null);
    setProgress(null);
    onClose();
  };

  const handleSubmit = async () => {
    if (submittingRef.current || plan.error || plan.toCreate.length === 0) return;
    submittingRef.current = true;
    setSubmitting(true);
    setResult(null);
    setProgress({ done: 0, total: plan.toCreate.length, currentCode: plan.toCreate[0].code });
    try {
      const res = await onBulkSave(plan.toCreate, (p) => setProgress(p));
      setResult({
        createdCount: res.createdCount,
        skippedCount: res.skippedCount + plan.skippedCodes.length,
        errors: res.errors,
      });
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const inputCls =
    'mt-1 w-full min-h-[44px] sm:min-h-[38px] rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-base sm:text-sm font-mono focus:border-[var(--color-primary)] focus:outline-none transition-colors disabled:opacity-60';

  const progressPct =
    progress && progress.total > 0
      ? Math.min(100, Math.round((progress.done / progress.total) * 100))
      : 0;

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title="Tambah Rak & Bin Massal"
      subtitle="Buat otomatis deretan kode lokasi seperti 1A–1S sampai 9A–9S tanpa menimpa rak yang sudah ada."
      size="lg"
      disableClose={submitting}
      footer={
        <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2 w-full">
          <button
            type="button"
            onClick={handleClose}
            disabled={submitting}
            className="min-h-[44px] sm:min-h-[38px] rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-4 text-sm font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] disabled:opacity-50"
          >
            {result ? 'Tutup' : 'Batal'}
          </button>
          {!result && (
            <button
              type="button"
              onClick={() => void handleSubmit()}
              disabled={submitting || Boolean(plan.error) || plan.toCreate.length === 0}
              className="min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--color-primary)] px-4 text-sm font-semibold text-[var(--color-on-primary)] hover:opacity-95 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                  Menambahkan ({progress?.done ?? 0}/{progress?.total ?? 0})
                </>
              ) : (
                <>
                  <Grid3x3 className="h-4 w-4" strokeWidth={1.75} />
                  {plan.toCreate.length > 0
                    ? `Buat ${plan.toCreate.length} Lokasi Baru`
                    : 'Semua Lokasi Sudah Ada'}
                </>
              )}
            </button>
          )}
        </div>
      }
    >
      <div className="space-y-4">
        {/* Range Controls */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          <div>
            <label htmlFor="bulk-rack-start" className="block text-xs font-semibold text-[var(--color-text-secondary)]">
              Rak Awal
            </label>
            <input
              id="bulk-rack-start"
              type="number"
              min={1}
              max={99}
              disabled={submitting || Boolean(result)}
              value={rackStart}
              onChange={(e) => setRackStart(e.target.value)}
              className={inputCls}
            />
          </div>
          <div>
            <label htmlFor="bulk-rack-end" className="block text-xs font-semibold text-[var(--color-text-secondary)]">
              Rak Akhir
            </label>
            <input
              id="bulk-rack-end"
              type="number"
              min={1}
              max={99}
              disabled={submitting || Boolean(result)}
              value={rackEnd}
              onChange={(e) => setRackEnd(e.target.value)}
              className={inputCls}
            />
          </div>
          <div>
            <label htmlFor="bulk-bin-start" className="block text-xs font-semibold text-[var(--color-text-secondary)]">
              Bin Awal
            </label>
            <select
              id="bulk-bin-start"
              disabled={submitting || Boolean(result)}
              value={binStart}
              onChange={(e) => setBinStart(e.target.value)}
              className={inputCls}
            >
              {ALPHABET_BINS.map((letter) => (
                <option key={letter} value={letter}>
                  {letter}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="bulk-bin-end" className="block text-xs font-semibold text-[var(--color-text-secondary)]">
              Bin Akhir
            </label>
            <select
              id="bulk-bin-end"
              disabled={submitting || Boolean(result)}
              value={binEnd}
              onChange={(e) => setBinEnd(e.target.value)}
              className={inputCls}
            >
              {ALPHABET_BINS.map((letter) => (
                <option key={letter} value={letter}>
                  {letter}
                </option>
              ))}
            </select>
          </div>
          <div className="col-span-2 sm:col-span-1">
            <label htmlFor="bulk-sep" className="block text-xs font-semibold text-[var(--color-text-secondary)]">
              Format Kode
            </label>
            <select
              id="bulk-sep"
              disabled={submitting || Boolean(result)}
              value={separator}
              onChange={(e) => setSeparator(e.target.value === '-' ? '-' : '')}
              className={inputCls}
            >
              <option value="">1A (Rapat)</option>
              <option value="-">1-A (Strip)</option>
            </select>
          </div>
        </div>

        {/* Error */}
        {plan.error && (
          <div className="flex items-start gap-2 rounded-xl border border-[var(--color-danger)]/30 bg-[var(--color-danger-soft)] px-3.5 py-2.5 text-xs font-medium text-[var(--color-danger)]">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" strokeWidth={1.75} />
            <span>{plan.error}</span>
          </div>
        )}

        {/* Summary Counters */}
        {!plan.error && (
          <div className="grid grid-cols-3 gap-2.5">
            <div className="rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-subtle)] px-3 py-2.5">
              <p className="text-[11px] font-medium text-[var(--color-text-secondary)]">Total Kombinasi</p>
              <p className="mt-0.5 text-lg font-bold font-mono tabular-nums text-[var(--color-text-primary)]">
                {plan.allCodes.length}
              </p>
            </div>
            <div className="rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-subtle)] px-3 py-2.5">
              <p className="text-[11px] font-medium text-[var(--color-text-secondary)]">Baru (Dibuat)</p>
              <p className="mt-0.5 text-lg font-bold font-mono tabular-nums text-[var(--color-primary)]">
                {plan.toCreate.length}
              </p>
            </div>
            <div className="rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-subtle)] px-3 py-2.5">
              <p className="text-[11px] font-medium text-[var(--color-text-secondary)]">Sudah Ada</p>
              <p className="mt-0.5 text-lg font-bold font-mono tabular-nums text-[var(--color-text-muted)]">
                {plan.skippedCodes.length}
              </p>
            </div>
          </div>
        )}

        {/* Info note on zone naming */}
        <div className="flex items-start gap-2 rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-subtle)] px-3.5 py-2.5 text-xs text-[var(--color-text-secondary)]">
          <Info className="h-4 w-4 shrink-0 mt-0.5 text-[var(--color-primary)]" strokeWidth={1.75} />
          <span>
            Kode yang sudah terdaftar otomatis dilewati. Jika database menggunakan zona{' '}
            <code className="font-mono font-semibold text-[var(--color-text-primary)]">Rak 1–Rak 9</code>{' '}
            dari migrasi lama, Anda juga bisa menjalankan{' '}
            <code className="font-mono font-semibold text-[var(--color-text-primary)]">
              supabase/migrations/010_seed_racks_1_to_9.sql
            </code>{' '}
            di SQL Editor agar huruf besar/kecil zona sama persis.
          </span>
        </div>

        {/* Live Progress */}
        {submitting && progress && (
          <div className="space-y-1.5 rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-surface)] p-3.5">
            <div className="flex items-center justify-between text-xs font-medium">
              <span className="text-[var(--color-text-primary)]">
                Menyimpan lokasi <strong className="font-mono">{progress.currentCode}</strong>...
              </span>
              <span className="font-mono tabular-nums text-[var(--color-text-secondary)]">
                {progress.done}/{progress.total} ({progressPct}%)
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--color-bg-subtle)]">
              <div
                className="h-full bg-[var(--color-primary)] transition-all duration-150"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>
        )}

        {/* Completion Result */}
        {result && (
          <div
            className={`space-y-2 rounded-xl border px-3.5 py-3 text-xs ${
              result.errors.length === 0
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                : 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-200'
            }`}
          >
            <div className="flex items-center gap-2 font-semibold text-sm">
              <CheckCircle2 className="h-4 w-4 shrink-0" strokeWidth={2} />
              <span>
                Selesai: {result.createdCount} lokasi baru ditambahkan, {result.skippedCount} dilewati.
              </span>
            </div>
            {result.errors.length > 0 && (
              <div className="max-h-32 overflow-y-auto rounded-lg bg-[var(--color-bg-surface)]/70 p-2 text-[var(--color-danger)] space-y-1">
                {result.errors.map((err) => (
                  <p key={err.code} className="font-mono">
                    {err.code}: <span className="font-sans">{err.message}</span>
                  </p>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Preview Grid grouped by rack */}
        {!plan.error && !result && (
          <div className="space-y-2">
            <p className="text-xs font-semibold text-[var(--color-text-secondary)]">
              Pratinjau Rak (putih = baru, abu-abu = sudah terdaftar)
            </p>
            <div className="max-h-64 overflow-y-auto rounded-xl border border-[var(--color-border-default)] divide-y divide-[var(--color-border-default)]">
              {groupedPreview.map(([rackLabel, cells]) => {
                const newInRack = cells.filter((c) => !c.exists).length;
                return (
                  <div key={rackLabel} className="p-2.5 space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-[var(--color-text-primary)]">
                        {rackLabel}
                      </span>
                      <span className="font-mono text-[11px] text-[var(--color-text-muted)]">
                        {newInRack} baru / {cells.length} total
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {cells.map((cell) => (
                        <span
                          key={cell.code}
                          className={`rounded border px-1.5 py-0.5 font-mono text-[11px] font-medium ${
                            cell.exists
                              ? 'border-[var(--color-border-default)] bg-[var(--color-bg-subtle)] text-[var(--color-text-muted)] line-through decoration-[var(--color-text-muted)]/60'
                              : 'border-[var(--color-primary)]/40 bg-[var(--color-bg-surface)] text-[var(--color-text-primary)]'
                          }`}
                        >
                          {cell.code}
                        </span>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
};
