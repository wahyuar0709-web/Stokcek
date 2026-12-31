import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  ExternalLink,
  Loader2,
  Plus,
} from 'lucide-react';
import { formatDateTimeID } from '../../domain/dates';
import type { RackOpnameSummary } from '../../domain/rackMapPhase3';
import {
  OPNAME_STATUS_LABELS,
  type StockCountSession,
} from '../../types/inventory';

interface OpnameOverlayControlsProps {
  rackNumber: number;
  zoneLabel: string;
  sessions: StockCountSession[];
  activeSession: StockCountSession | null;
  summary: RackOpnameSummary;
  canEdit: boolean;
  creating: boolean;
  createError: string | null;
  onSelectSession: (sessionId: string) => void;
  onCreateRackOpname?: () => void;
  onOpenOpname?: (sessionId?: string) => void;
}

export const OpnameOverlayControls: React.FC<OpnameOverlayControlsProps> = ({
  rackNumber,
  zoneLabel,
  sessions,
  activeSession,
  summary,
  canEdit,
  creating,
  createError,
  onSelectSession,
  onCreateRackOpname,
  onOpenOpname,
}) => {
  return (
    <div
      data-testid="rack-map-opname-panel"
      className="rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-subtle)]/70 p-3 space-y-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--color-text-primary)]">
            <ClipboardCheck className="h-4 w-4 text-[var(--color-primary)] shrink-0" strokeWidth={1.75} />
            <span>
              Opname Zona <span className="font-mono">{zoneLabel}</span>
            </span>
          </p>
          <p className="text-[11px] text-[var(--color-text-secondary)]">
            Urutan hitung: Kolom 1&rarr;5, Tingkat 1 (bawah)&rarr;4 (atas) &middot; angka urut #1&ndash;#20 tampil di tiap bin.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {activeSession && onOpenOpname && (
            <button
              type="button"
              data-testid="rack-map-open-opname"
              onClick={() => onOpenOpname(activeSession.id)}
              className="min-h-[48px] sm:min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-xs font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] whitespace-nowrap"
            >
              <ExternalLink className="h-3.5 w-3.5 text-[var(--color-primary)]" strokeWidth={1.75} />
              Buka di Opname
            </button>
          )}
          {canEdit && onCreateRackOpname && (
            <button
              type="button"
              disabled={creating}
              data-testid="rack-map-create-opname"
              onClick={onCreateRackOpname}
              className="min-h-[48px] sm:min-h-[38px] inline-flex items-center gap-1.5 rounded-xl bg-[var(--color-primary)] px-3.5 text-xs font-semibold text-[var(--color-on-primary)] hover:opacity-95 disabled:opacity-55 whitespace-nowrap"
            >
              {creating ? (
                <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.75} />
              ) : (
                <Plus className="h-4 w-4" strokeWidth={1.75} />
              )}
              {creating ? 'Membuat...' : `Opname Rak ${rackNumber}`}
            </button>
          )}
        </div>
      </div>

      {createError && (
        <div
          role="alert"
          data-testid="rack-map-opname-error"
          className="flex items-start gap-2 rounded-lg border border-[var(--color-danger)]/45 bg-[var(--color-danger-soft)] px-3 py-2 text-xs text-[var(--color-danger)]"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" strokeWidth={1.75} />
          <span>{createError}</span>
        </div>
      )}

      {sessions.length > 0 ? (
        <div className="space-y-2">
          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
            <label
              htmlFor="rack-map-opname-session"
              className="text-[11px] font-semibold text-[var(--color-text-secondary)] shrink-0"
            >
              Sesi zona:
            </label>
            <select
              id="rack-map-opname-session"
              value={activeSession?.id ?? ''}
              onChange={(e) => onSelectSession(e.target.value)}
              className="flex-1 min-h-[48px] sm:min-h-[36px] rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-2.5 text-base sm:text-xs font-medium text-[var(--color-text-primary)] focus:border-[var(--color-primary)] focus:outline-none"
            >
              {sessions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code} — {s.title} ({OPNAME_STATUS_LABELS[s.status]})
                </option>
              ))}
            </select>
          </div>

          {activeSession && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[var(--color-text-secondary)]">
              <span className="inline-flex items-center gap-1 font-medium text-[var(--color-text-primary)]">
                <Clock className="h-3.5 w-3.5 text-[var(--color-info)]" strokeWidth={1.75} />
                <span className="font-mono tabular-nums">
                  {summary.countedEntries}/{summary.totalEntries}
                </span>{' '}
                posisi dihitung
              </span>
              <span className="inline-flex items-center gap-1 text-[var(--color-success)] font-medium">
                <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span className="font-mono tabular-nums">{summary.completedBins}</span> bin selesai
              </span>
              {summary.partialBins > 0 && (
                <span className="inline-flex items-center gap-1 text-[var(--color-warning)] font-medium">
                  <Clock className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span className="font-mono tabular-nums">{summary.partialBins}</span> bin sebagian
                </span>
              )}
              {summary.varianceBins > 0 && (
                <span className="inline-flex items-center gap-1 text-[var(--color-danger)] font-medium">
                  <AlertTriangle className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span className="font-mono tabular-nums">{summary.varianceBins}</span> bin ada selisih
                </span>
              )}
              {summary.unbinnedEntries > 0 && (
                <span className="inline-flex items-center gap-1 text-[var(--color-warning)]">
                  <AlertTriangle className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span className="font-mono tabular-nums">{summary.unbinnedEntries}</span> posisi di luar grid bin
                </span>
              )}
              <span className="text-[var(--color-text-muted)]">
                Diperbarui {formatDateTimeID(activeSession.updatedAt)}
              </span>
            </div>
          )}
        </div>
      ) : (
        <p className="text-xs text-[var(--color-text-secondary)]">
          Belum ada sesi stock opname zona untuk <strong className="font-mono">{zoneLabel}</strong>.
          {canEdit
            ? ` Klik "Opname Rak ${rackNumber}" untuk membuat sesi baru dengan cakupan zona ini.`
            : ' Hubungi Editor/Admin untuk membuat sesi opname.'}
        </p>
      )}
    </div>
  );
};
