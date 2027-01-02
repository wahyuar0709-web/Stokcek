import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Loader2,
  Minus,
  Plus,
  Trash2,
} from 'lucide-react';
import { formatDateTimeID } from '../domain/dates';
import { addQty, formatQty, subQty } from '../domain/qty';
import { sortOpnameEntriesByRackOrder } from '../domain/rackMapPhase3';
import type {
  ItemCategory,
  StockBatch,
  StockCountSession,
  WarehouseLocation,
} from '../types/inventory';
import { CATEGORY_LABELS } from '../types/inventory';
import { EmptyState } from '../components/ui/EmptyState';
import { ConfirmModal, Modal } from '../components/ui/Modal';
import { OpnameStatusText } from '../components/ui/StatusIndicators';

interface OpnameViewProps {
  sessions: StockCountSession[];
  batches: StockBatch[];
  locations: WarehouseLocation[];
  canEdit: boolean;
  initialSessionId?: string;
  onCreateSession: (payload: {
    title: string;
    scopeType: 'all' | 'zone' | 'category' | 'critical';
    scopeValue: string;
  }) =>
    | { error: string | null; sessionId?: string }
    | Promise<{ error: string | null; sessionId?: string }>;
  onUpdateEntry: (
    sessionId: string,
    entryId: string,
    physicalQty: number | null,
    reason: string
  ) => string | null | Promise<string | null>;
  onPostSession: (sessionId: string) => string | null | Promise<string | null>;
  onCancelSession: (sessionId: string) => string | null | Promise<string | null>;
}

export const OpnameView: React.FC<OpnameViewProps> = ({
  sessions,
  batches,
  locations,
  canEdit,
  initialSessionId,
  onCreateSession,
  onUpdateEntry,
  onPostSession,
  onCancelSession,
}) => {
  const [selectedId, setSelectedId] = useState<string>(
    initialSessionId || sessions[0]?.id || ''
  );

  useEffect(() => {
    if (initialSessionId && sessions.some((s) => s.id === initialSessionId)) {
      setSelectedId(initialSessionId);
    }
  }, [initialSessionId, sessions]);
  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [scopeType, setScopeType] = useState<'all' | 'zone' | 'category' | 'critical'>('zone');
  const [scopeValue, setScopeValue] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmPost, setConfirmPost] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [reasonDrafts, setReasonDrafts] = useState<Record<string, string>>({});
  const [busyAction, setBusyAction] = useState<'post' | 'cancel' | null>(null);
  const [creating, setCreating] = useState(false);
  const [busyEntryIds, setBusyEntryIds] = useState<Set<string>>(() => new Set());
  // Blind count: tahap default selalu "Hitung" agar stok sistem tersembunyi saat menghitung.
  // Ini hanya penyembunyian di UI, bukan pembatasan data di server/API.
  const [stage, setStage] = useState<'count' | 'review'>('count');
  const busyActionRef = useRef<'post' | 'cancel' | null>(null);
  const creatingRef = useRef(false);
  const busyEntryIdsRef = useRef<Set<string>>(new Set());
  const reasonTimersRef = useRef<Record<string, number>>({});

  useEffect(() => {
    const timers = reasonTimersRef.current;
    return () => {
      Object.values(timers).forEach((t) => window.clearTimeout(t));
    };
  }, []);

  const zones = useMemo(
    () => Array.from(new Set(locations.map((l) => l.zone))).sort(),
    [locations]
  );

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === selectedId) ?? sessions[0] ?? null,
    [sessions, selectedId]
  );

  const activeSessionId = activeSession?.id ?? '';
  useEffect(() => {
    setStage('count');
  }, [activeSessionId]);

  const livePosMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const b of batches) {
      map.set(b.id, b.status === 'depleted' ? 0 : b.quantity);
    }
    return map;
  }, [batches]);

  const locationMap = useMemo(() => {
    const map = new Map<string, WarehouseLocation>();
    for (const loc of locations) {
      map.set(loc.code, loc);
    }
    return map;
  }, [locations]);

  const sortedEntries = useMemo(() => {
    if (!activeSession) return [];
    // Sort grid rack bins by rack -> column 1..5 -> level 1..4 (bottom -> top)
    // so opname count order matches the Rack Map grid.
    const byRackOrder = sortOpnameEntriesByRackOrder(activeSession.entries);
    if (activeSession.scopeType === 'zone') {
      return byRackOrder;
    }
    const cmp = (a: string, b: string) =>
      a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
    return byRackOrder.sort((a, b) => {
      const la = locationMap.get(a.locationCode);
      const lb = locationMap.get(b.locationCode);
      const zDiff = cmp(la?.zone ?? a.locationCode, lb?.zone ?? b.locationCode);
      if (zDiff !== 0) return zDiff;
      return 0;
    });
  }, [activeSession, locationMap]);

  const handleOpenCreate = () => {
    creatingRef.current = false;
    setCreating(false);
    setFormError(null);
    setTitle('');
    setScopeType('zone');
    setScopeValue(zones[0] ?? 'RM');
    setCreateOpen(true);
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creatingRef.current) return;
    creatingRef.current = true;
    setCreating(true);
    setFormError(null);
    try {
      const res = await onCreateSession({
        title,
        scopeType,
        scopeValue: scopeType === 'all' ? 'all' : scopeType === 'critical' ? 'critical' : scopeValue,
      });
      if (res.error) {
        setFormError(res.error);
        return;
      }
      if (res.sessionId) setSelectedId(res.sessionId);
      setCreateOpen(false);
    } finally {
      creatingRef.current = false;
      setCreating(false);
    }
  };

  const runEntryUpdate = async (
    sessionId: string,
    entryId: string,
    physicalQty: number | null,
    reason: string
  ): Promise<string | null> => {
    if (busyEntryIdsRef.current.has(entryId)) return null;
    busyEntryIdsRef.current.add(entryId);
    setBusyEntryIds(new Set(busyEntryIdsRef.current));
    try {
      return await onUpdateEntry(sessionId, entryId, physicalQty, reason);
    } finally {
      busyEntryIdsRef.current.delete(entryId);
      setBusyEntryIds(new Set(busyEntryIdsRef.current));
    }
  };

  const countedCount = activeSession
    ? activeSession.entries.filter((e) => e.physicalQty !== null).length
    : 0;
  const isLocked =
    activeSession?.status === 'completed' || activeSession?.status === 'cancelled';
  const canUseStages = Boolean(activeSession && canEdit && !isLocked);
  const isCountingStage = canUseStages && stage === 'count';

  const inputCls =
    'mt-1 w-full min-h-[44px] sm:min-h-[40px] rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-base sm:text-sm focus:border-[var(--color-primary)] focus:outline-none transition-colors';

  const progressPct =
    activeSession && activeSession.entries.length > 0
      ? Math.round((countedCount / activeSession.entries.length) * 100)
      : 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <p className="text-sm text-[var(--color-text-secondary)]">
          Hitung fisik per zona, kategori, atau spare part kritis dengan deteksi konflik stok <em>live</em> sebelum posting.
        </p>
        {canEdit && (
          <button
            type="button"
            onClick={handleOpenCreate}
            className="min-h-[48px] sm:min-h-[40px] inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--color-primary)] px-4 text-sm font-semibold text-[var(--color-on-primary)] hover:opacity-95 active:scale-[0.98] transition-all whitespace-nowrap shrink-0"
          >
            <Plus className="h-4 w-4" strokeWidth={2} />
            Buat Sesi Opname
          </button>
        )}
      </div>

      {sessions.length === 0 ? (
        <EmptyState
          icon={ClipboardCheck}
          title="Belum ada sesi Stock Opname"
          description="Buat sesi cycle count untuk mencocokkan stok fisik di rak dengan saldo sistem."
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Session List */}
          <div className="lg:col-span-4 card-surface rounded-2xl divide-y divide-[var(--color-border-default)] overflow-hidden">
            {sessions.map((session) => {
              const selected = activeSession?.id === session.id;
              const done = session.entries.filter((e) => e.physicalQty !== null).length;
              const pct = session.entries.length > 0 ? Math.round((done / session.entries.length) * 100) : 0;
              return (
                <button
                  key={session.id}
                  type="button"
                  onClick={() => setSelectedId(session.id)}
                  className={`w-full text-left p-4 transition-colors space-y-1.5 ${
                    selected
                      ? 'bg-[var(--color-primary-soft)]/70'
                      : 'hover:bg-[var(--color-bg-subtle)]/60'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-semibold text-[var(--color-text-secondary)]">
                      {session.code}
                    </span>
                    <OpnameStatusText status={session.status} />
                  </div>
                  <p className="text-sm font-semibold text-[var(--color-text-primary)] leading-snug">
                    {session.title}
                  </p>
                  <div className="h-1.5 w-full rounded-full bg-[var(--color-bg-subtle)] overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        session.status === 'completed'
                          ? 'bg-[var(--color-success)]'
                          : 'bg-[var(--color-primary)]'
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <p className="text-xs text-[var(--color-text-muted)]">
                    <span className="font-mono tabular-nums font-medium text-[var(--color-text-secondary)]">
                      {done}/{session.entries.length}
                    </span>{' '}
                    posisi dihitung · {session.createdByName}
                  </p>
                </button>
              );
            })}
          </div>

          {/* Active Session Detail */}
          {activeSession && (
            <div className="lg:col-span-8 card-surface rounded-2xl overflow-hidden">
              <div className="p-4 sm:p-5 border-b border-[var(--color-border-default)] flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--color-text-muted)]">
                    <span className="font-mono font-semibold text-[var(--color-text-primary)]">
                      {activeSession.code}
                    </span>
                    <span aria-hidden="true">·</span>
                    <OpnameStatusText status={activeSession.status} />
                    <span aria-hidden="true">·</span>
                    <span>{formatDateTimeID(activeSession.createdAt)}</span>
                  </div>
                  <h2 className="mt-1 text-base font-bold text-[var(--color-text-primary)]">
                    {activeSession.title}
                  </h2>
                  <div className="mt-2 flex items-center gap-2.5 max-w-sm">
                    <div className="h-2 flex-1 rounded-full bg-[var(--color-bg-subtle)] overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          activeSession.status === 'completed'
                            ? 'bg-[var(--color-success)]'
                            : 'bg-[var(--color-primary)]'
                        }`}
                        style={{ width: `${progressPct}%` }}
                      />
                    </div>
                    <span className="font-mono text-xs font-semibold tabular-nums text-[var(--color-text-secondary)] shrink-0">
                      {isCountingStage
                        ? `${countedCount} dari ${activeSession.entries.length} dihitung`
                        : `${countedCount}/${activeSession.entries.length} (${progressPct}%)`}
                    </span>
                  </div>
                  {activeSession.postedAt && (
                    <p className="mt-1 text-xs text-[var(--color-text-muted)]">
                      Diposting {formatDateTimeID(activeSession.postedAt)}
                    </p>
                  )}
                  {canEdit && !isLocked && (
                    <p className="mt-1.5 text-xs text-[var(--color-text-muted)]">
                      Untuk hitung ulang posisi yang sudah diisi, kosongkan angka fisik lalu isi lagi agar acuan saldo diperbarui.
                    </p>
                  )}
                </div>
                {canEdit && !isLocked && (
                  <div className="flex flex-wrap gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => setConfirmCancel(true)}
                      aria-label="Batalkan sesi opname"
                      className="min-h-[48px] sm:min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--color-border-strong)] px-3 text-xs font-semibold text-[var(--color-danger)] hover:bg-[var(--color-danger-soft)] disabled:opacity-45 transition-colors"
                    >
                      {busyAction === 'cancel' ? (
                        <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                      ) : (
                        <Trash2 className="h-4 w-4" strokeWidth={1.75} />
                      )}
                      {busyAction === 'cancel' ? 'Membatalkan...' : 'Batalkan'}
                    </button>
                    {!isCountingStage && (
                      <button
                        type="button"
                        disabled={countedCount < activeSession.entries.length || busyAction !== null}
                        onClick={() => setConfirmPost(true)}
                        className="min-h-[48px] sm:min-h-[38px] inline-flex items-center gap-1.5 rounded-xl bg-[var(--color-primary)] px-4 text-xs sm:text-sm font-semibold text-[var(--color-on-primary)] hover:opacity-95 disabled:opacity-40 whitespace-nowrap transition-all"
                      >
                        {busyAction === 'post' ? (
                          <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                        ) : (
                          <CheckCircle2 className="h-4 w-4" strokeWidth={2} />
                        )}
                        {busyAction === 'post' ? 'Memposting...' : 'Posting Penyesuaian'}
                      </button>
                    )}
                  </div>
                )}
              </div>

              {canUseStages && (
                <div className="px-4 py-3 border-b border-[var(--color-border-default)] bg-[var(--color-bg-subtle)]/40">
                  <div
                    role="group"
                    aria-label="Tahap stock opname"
                    className="grid grid-cols-2 gap-1 rounded-xl bg-[var(--color-bg-subtle)] p-1 max-w-md"
                  >
                    <button
                      type="button"
                      aria-pressed={stage === 'count'}
                      onClick={() => setStage('count')}
                      className={`min-h-[44px] sm:min-h-[38px] rounded-lg px-3 text-sm font-semibold transition-colors ${
                        stage === 'count'
                          ? 'bg-[var(--color-bg-surface)] text-[var(--color-primary)] shadow-xs'
                          : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
                      }`}
                    >
                      Hitung
                    </button>
                    <button
                      type="button"
                      aria-pressed={stage === 'review'}
                      onClick={() => setStage('review')}
                      className={`min-h-[44px] sm:min-h-[38px] rounded-lg px-3 text-sm font-semibold transition-colors ${
                        stage === 'review'
                          ? 'bg-[var(--color-bg-surface)] text-[var(--color-primary)] shadow-xs'
                          : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
                      }`}
                    >
                      Tinjau Selisih
                    </button>
                  </div>
                </div>
              )}

              <div
                data-testid="stock-opname-table"
                role="region"
                aria-label="Daftar posisi stock opname"
                className="divide-y divide-[var(--color-border-default)]"
              >
                {sortedEntries.map((entry) => {
                  const liveQty = livePosMap.get(entry.posId) ?? 0;
                  const hasCountRef =
                    entry.systemQtyAtCount !== null &&
                    entry.systemQtyAtCount !== undefined &&
                    Number.isFinite(entry.systemQtyAtCount);
                  const missingCountRef =
                    !isLocked && entry.physicalQty !== null && !hasCountRef;
                  const compareQty = isLocked
                    ? hasCountRef
                      ? entry.systemQtyAtCount!
                      : entry.liveStockAtPost ?? entry.snapshotSystemQty
                    : hasCountRef
                      ? entry.systemQtyAtCount!
                      : liveQty;
                  const drift =
                    !isLocked &&
                    (hasCountRef
                      ? liveQty !== entry.systemQtyAtCount
                      : liveQty !== entry.snapshotSystemQty);
                  const variance =
                    entry.physicalQty !== null && (!isLocked && entry.physicalQty !== null && !hasCountRef ? false : true)
                      ? subQty(entry.physicalQty, compareQty)
                      : null;
                  const projectedNextQty =
                    !isLocked && variance !== null && hasCountRef
                      ? addQty(liveQty, variance)
                      : null;
                  const willGoNegative = projectedNextQty !== null && projectedNextQty < 0;
                  const step = entry.allowDecimal ? 0.5 : 1;

                  return (
                    <div key={entry.id} className="p-4 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-[var(--color-text-primary)]">
                            {entry.itemName}
                          </p>
                          <p className="mt-0.5 text-xs font-mono text-[var(--color-text-secondary)]">
                            {entry.sku} · {entry.lotNumber} · {entry.locationCode}
                            {isCountingStage ? ` · ${entry.unit}` : ''}
                          </p>
                          {!isCountingStage && (
                            <p className="mt-1 text-xs text-[var(--color-text-muted)]">
                              Snapshot: <strong className="font-mono tabular-nums">{formatQty(entry.snapshotSystemQty, entry.unit)}</strong>
                              {hasCountRef && (
                                <>
                                  {' '}· Acuan hitung: <strong className="font-mono tabular-nums">{formatQty(entry.systemQtyAtCount!, entry.unit)}</strong>
                                </>
                              )}
                              {!isLocked && (
                                <>
                                  {' '}· Stok Live: <strong className="font-mono tabular-nums">{formatQty(liveQty, entry.unit)}</strong>
                                </>
                              )}
                              {entry.hadConflict && (
                                <span className="ml-2 inline-flex items-center gap-1 font-semibold text-[var(--color-warning)]">
                                  <AlertTriangle className="h-3.5 w-3.5" strokeWidth={2} />
                                  Konflik live terdeteksi saat posting
                                </span>
                              )}
                            </p>
                          )}
                          {missingCountRef && (
                            <p className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-[var(--color-danger)]">
                              <AlertTriangle className="h-3.5 w-3.5" strokeWidth={2} />
                              Acuan saldo saat dihitung belum terekam — kosongkan angka fisik lalu isi lagi sebelum posting.
                            </p>
                          )}
                          {!isCountingStage && drift && !willGoNegative && (
                            <p className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-[var(--color-warning)]">
                              <AlertTriangle className="h-3.5 w-3.5" strokeWidth={2} />
                              {hasCountRef
                                ? `Stok berubah setelah dihitung — saat posting, selisih (${variance !== null && variance > 0 ? '+' : ''}${variance !== null ? formatQty(variance, entry.unit) : '0'}) ditambahkan ke stok live menjadi ${projectedNextQty !== null ? formatQty(projectedNextQty, entry.unit) : ''}.`
                                : 'Stok berubah selama sesi berlangsung — acuan akan memakai stok live saat angka fisik diisi.'}
                            </p>
                          )}
                          {!isCountingStage && willGoNegative && (
                            <p className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-[var(--color-danger)]">
                              <AlertTriangle className="h-3.5 w-3.5" strokeWidth={2} />
                              Posting akan ditolak: stok live ({formatQty(liveQty, entry.unit)}) + selisih ({variance !== null && variance > 0 ? '+' : ''}{variance !== null ? formatQty(variance, entry.unit) : '0'}) = {formatQty(projectedNextQty!, entry.unit)} (negatif). Kosongkan lalu hitung ulang.
                            </p>
                          )}
                        </div>

                        {/* Count Input (>=48px stepper on mobile) */}
                        <div className="flex items-center gap-1.5 shrink-0">
                          {canEdit && !isLocked ? (() => {
                            const draftRaw = drafts[entry.id];
                            const hasDraftNumber =
                              draftRaw !== undefined &&
                              draftRaw.trim() !== '' &&
                              Number.isFinite(Number(draftRaw));
                            const currentVal = hasDraftNumber
                              ? Number(draftRaw)
                              : entry.physicalQty;
                            const isEmptyCount = currentVal === null;
                            const isBusy = busyEntryIds.has(entry.id);
                            return (
                              <>
                                <button
                                  type="button"
                                  disabled={isBusy || isEmptyCount || currentVal <= 0}
                                  aria-label={`Kurangi hitung ${entry.sku}`}
                                  title={
                                    isEmptyCount
                                      ? 'Isi angka hasil hitung fisik terlebih dahulu'
                                      : `Kurangi ${step}`
                                  }
                                  onClick={() => {
                                    if (currentVal === null) return;
                                    const next = Math.max(0, subQty(currentVal, step));
                                    setDrafts((prev) => {
                                      const copy = { ...prev };
                                      delete copy[entry.id];
                                      return copy;
                                    });
                                    void runEntryUpdate(activeSession.id, entry.id, next, entry.reason);
                                  }}
                                  className="flex h-12 w-12 sm:h-10 sm:w-10 items-center justify-center rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] active:scale-95 transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                                >
                                  <Minus className="h-4 w-4" strokeWidth={2} />
                                </button>
                                <input
                                  type="number"
                                  disabled={isBusy}
                                  aria-label={`Hasil hitung fisik ${entry.sku}`}
                                  min="0"
                                  step={entry.allowDecimal ? '0.001' : '1'}
                                  value={
                                    draftRaw !== undefined
                                      ? draftRaw
                                      : entry.physicalQty === null
                                        ? ''
                                        : String(entry.physicalQty)
                                  }
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    setDrafts((prev) => ({ ...prev, [entry.id]: raw }));
                                  }}
                                  onBlur={() => {
                                    const raw = drafts[entry.id];
                                    if (raw === undefined) return;
                                    const trimmed = raw.trim();
                                    void (async () => {
                                      const err = await runEntryUpdate(
                                        activeSession.id,
                                        entry.id,
                                        trimmed === '' ? null : Number(trimmed),
                                        entry.reason
                                      );
                                      if (!err) {
                                        setDrafts((prev) => {
                                          const copy = { ...prev };
                                          delete copy[entry.id];
                                          return copy;
                                        });
                                      }
                                    })();
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      (e.target as HTMLInputElement).blur();
                                    }
                                  }}
                                  placeholder="Fisik"
                                  className="h-12 sm:h-10 w-24 rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-2.5 text-center font-mono text-base sm:text-sm tabular-nums font-semibold focus:border-[var(--color-primary)] focus:outline-none disabled:opacity-60"
                                />
                                <button
                                  type="button"
                                  disabled={isBusy || isEmptyCount}
                                  aria-label={`Tambah hitung ${entry.sku}`}
                                  title={
                                    isEmptyCount
                                      ? 'Isi angka hasil hitung fisik terlebih dahulu'
                                      : `Tambah ${step}`
                                  }
                                  onClick={() => {
                                    if (currentVal === null) return;
                                    const next = addQty(currentVal, step);
                                    setDrafts((prev) => {
                                      const copy = { ...prev };
                                      delete copy[entry.id];
                                      return copy;
                                    });
                                    void runEntryUpdate(activeSession.id, entry.id, next, entry.reason);
                                  }}
                                  className="flex h-12 w-12 sm:h-10 sm:w-10 items-center justify-center rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] active:scale-95 transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                                >
                                  <Plus className="h-4 w-4" strokeWidth={2} />
                                </button>
                              </>
                            );
                          })() : (
                            <span className="font-mono text-sm font-bold tabular-nums text-[var(--color-text-primary)]">
                              Fisik: {entry.physicalQty === null ? '—' : formatQty(entry.physicalQty, entry.unit)}
                            </span>
                          )}
                        </div>
                      </div>

                      {!isCountingStage && variance !== null && (
                        <div className="flex flex-col sm:flex-row sm:items-center gap-2 text-xs">
                          <span
                            className={`font-mono font-semibold tabular-nums whitespace-nowrap ${
                              variance === 0
                                ? 'text-[var(--color-success)]'
                                : variance > 0
                                  ? 'text-[var(--color-info)]'
                                  : 'text-[var(--color-danger)]'
                            }`}
                          >
                            Selisih: {variance > 0 ? '+' : ''}
                            {formatQty(variance, entry.unit)}
                          </span>
                          {canEdit && !isLocked && variance !== 0 && (
                            <input
                              type="text"
                              value={
                                reasonDrafts[entry.id] !== undefined
                                  ? reasonDrafts[entry.id]
                                  : entry.reason
                              }
                              onChange={(e) => {
                                const val = e.target.value;
                                setReasonDrafts((prev) => ({ ...prev, [entry.id]: val }));
                                const prevTimer = reasonTimersRef.current[entry.id];
                                if (prevTimer) window.clearTimeout(prevTimer);
                                reasonTimersRef.current[entry.id] = window.setTimeout(() => {
                                  delete reasonTimersRef.current[entry.id];
                                  void (async () => {
                                    const err = await onUpdateEntry(
                                      activeSession.id,
                                      entry.id,
                                      entry.physicalQty,
                                      val
                                    );
                                    if (!err) {
                                      setReasonDrafts((prev) => {
                                        if (prev[entry.id] !== val) return prev;
                                        const copy = { ...prev };
                                        delete copy[entry.id];
                                        return copy;
                                      });
                                    }
                                  })();
                                }, 450);
                              }}
                              onBlur={() => {
                                const val = reasonDrafts[entry.id];
                                if (val === undefined) return;
                                const prevTimer = reasonTimersRef.current[entry.id];
                                if (prevTimer) {
                                  window.clearTimeout(prevTimer);
                                  delete reasonTimersRef.current[entry.id];
                                }
                                void (async () => {
                                  const err = await onUpdateEntry(
                                    activeSession.id,
                                    entry.id,
                                    entry.physicalQty,
                                    val
                                  );
                                  if (!err) {
                                    setReasonDrafts((prev) => {
                                      if (prev[entry.id] !== val) return prev;
                                      const copy = { ...prev };
                                      delete copy[entry.id];
                                      return copy;
                                    });
                                  }
                                })();
                              }}
                              placeholder="Alasan selisih (mis. susut / salah catat)..."
                              className="flex-1 min-h-[44px] sm:min-h-[38px] rounded-md border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-2.5 text-base sm:text-sm"
                            />
                          )}
                          {isLocked && entry.adjustmentTxId && (
                            <span className="font-mono text-[var(--color-text-muted)]">
                              · ID Adjust: {entry.adjustmentTxId}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Create Opname Modal */}
      <Modal
        open={createOpen}
        onClose={() => {
          if (creatingRef.current) return;
          setCreateOpen(false);
        }}
        disableClose={creating}
        title="Buat Sesi Stock Opname"
        subtitle="Snapshot saldo saat ini akan direkam sebagai acuan deteksi konflik live."
        size="sm"
        footer={
          <>
            <button
              type="button"
              disabled={creating}
              onClick={() => {
                if (creatingRef.current) return;
                setCreateOpen(false);
              }}
              className="min-h-[44px] sm:min-h-[40px] rounded-lg border border-[var(--color-border-strong)] px-4 text-sm font-medium disabled:opacity-50"
            >
              Batal
            </button>
            <button
              type="submit"
              form="opname-create-form"
              disabled={creating}
              className="min-h-[44px] sm:min-h-[40px] inline-flex items-center justify-center gap-2 rounded-lg bg-[var(--color-primary)] px-4 text-sm font-semibold text-[var(--color-on-primary)] hover:opacity-95 disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {creating && <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />}
              {creating ? 'Membuat...' : 'Mulai Hitung'}
            </button>
          </>
        }
      >
        <form id="opname-create-form" onSubmit={handleCreateSubmit} className="space-y-4">
          {formError && (
            <p className="rounded-lg bg-[var(--color-danger-soft)] px-3 py-2 text-xs font-medium text-[var(--color-danger)]">
              {formError}
            </p>
          )}
          <div>
            <label htmlFor="so-title" className="block text-xs font-semibold text-[var(--color-text-secondary)]">
              Judul Sesi *
            </label>
            <input
              id="so-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Contoh: Cycle Count Zona RM — Akhir Bulan"
              required
              className={inputCls}
            />
          </div>
          <div>
            <label htmlFor="so-scope" className="block text-xs font-semibold text-[var(--color-text-secondary)]">
              Cakupan Hitung
            </label>
            <select
              id="so-scope"
              value={scopeType}
              onChange={(e) => {
                const next = e.target.value as 'all' | 'zone' | 'category' | 'critical';
                setScopeType(next);
                if (next === 'zone') setScopeValue(zones[0] ?? 'RM');
                if (next === 'category') setScopeValue('spare_part');
              }}
              className={inputCls}
            >
              <option value="zone">Per Zona Rak</option>
              <option value="category">Per Kategori Barang</option>
              <option value="critical">Spare Part &amp; Bahan Kritis</option>
              <option value="all">Seluruh Gudang</option>
            </select>
          </div>
          {scopeType === 'zone' && (
            <div>
              <label htmlFor="so-zone" className="block text-xs font-semibold text-[var(--color-text-secondary)]">
                Pilih Zona
              </label>
              <select
                id="so-zone"
                value={scopeValue}
                onChange={(e) => setScopeValue(e.target.value)}
                className={`${inputCls} font-mono`}
              >
                {zones.map((z) => (
                  <option key={z} value={z}>
                    Zona {z}
                  </option>
                ))}
              </select>
            </div>
          )}
          {scopeType === 'category' && (
            <div>
              <label htmlFor="so-cat" className="block text-xs font-semibold text-[var(--color-text-secondary)]">
                Pilih Kategori
              </label>
              <select
                id="so-cat"
                value={scopeValue}
                onChange={(e) => setScopeValue(e.target.value)}
                className={inputCls}
              >
                {(Object.keys(CATEGORY_LABELS) as ItemCategory[]).map((cat) => (
                  <option key={cat} value={cat}>
                    {CATEGORY_LABELS[cat]}
                  </option>
                ))}
              </select>
            </div>
          )}
        </form>
      </Modal>

      <ConfirmModal
        open={confirmPost && !isCountingStage}
        onClose={() => setConfirmPost(false)}
        onConfirm={async () => {
          if (!activeSession || busyActionRef.current) return;
          busyActionRef.current = 'post';
          setBusyAction('post');
          try {
            await onPostSession(activeSession.id);
          } finally {
            busyActionRef.current = null;
            setBusyAction(null);
          }
        }}
        title="Setujui & Posting Stock Opname?"
        description="Sistem akan membaca ulang stok live setiap posisi, mencatat transaksi penyesuaian (ADJUST) bagi item berselisih, dan mengunci sesi ini secara permanen."
        confirmLabel="Posting Penyesuaian"
      />

      <ConfirmModal
        open={confirmCancel}
        onClose={() => setConfirmCancel(false)}
        onConfirm={async () => {
          if (!activeSession || busyActionRef.current) return;
          busyActionRef.current = 'cancel';
          setBusyAction('cancel');
          try {
            await onCancelSession(activeSession.id);
          } finally {
            busyActionRef.current = null;
            setBusyAction(null);
          }
        }}
        title="Batalkan Sesi Opname?"
        description="Sesi akan dikunci sebagai dibatalkan tanpa mengubah saldo stok."
        confirmLabel="Ya, Batalkan"
        danger
      />
    </div>
  );
};
