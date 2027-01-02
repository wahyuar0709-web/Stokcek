import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  Box,
  Boxes,
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Clock,
  FileText,
  Flame,
  Grid2X2,
  Layers,
  Loader2,
  MapPin,
  PackagePlus,
  PauseCircle,
  Printer,
  Route,
  Search,
  ShieldAlert,
  Sparkles,
  TrendingUp,
  WifiOff,
  X,
  XCircle,
} from 'lucide-react';
import { OpnameOverlayControls } from '../components/rackMap/OpnameOverlayControls';
import { PickListPanel } from '../components/rackMap/PickListPanel';
import { Modal } from '../components/ui/Modal';
import { addDaysISO, formatDateID, getTodayWIB } from '../domain/dates';
import {
  computeOutActivityStats,
  evaluateBinLayerState,
  evaluateRackLayerBadge,
  loadSavedRackMapLayerMode,
  RACK_MAP_FAST_OUT_HIGH_THRESHOLD,
  RACK_MAP_LAYER_LABELS,
  RACK_MAP_LAYER_MODES,
  saveRackMapLayerMode,
  type BinLayerIconKind,
  type BinLayerState,
  type BinLayerTone,
  type OutActivityStats,
  type RackMapLayerMode,
} from '../domain/rackMapLayers';
import {
  buildPickPlan,
  evaluateOpnameByBin,
  evaluateRackOpnameBadge,
  findOpnameSessionsForRack,
  getBinCountOrderNumber,
  getZoneLabelForRack,
  type OpnameBinStatus,
  type PickListRequest,
  type PickRouteStop,
} from '../domain/rackMapPhase3';
import { dataService } from '../services/dataService';
import {
  buildRackMapIndex,
  filterAndPaginateOtherAreaEntries,
  getBinLetterForSlot,
  getItemMapPlacements,
  getPickableBinItemIds,
  getPositionsForBinCodes,
  getSlotPositionText,
  OTHER_AREA_PAGE_SIZE,
  parseLocationToRackSlot,
  RACK_COLS,
  RACK_LEVELS,
  RACK_NUMBERS,
  resolveRawLocationCodesForBin,
  type ItemMapPlacement,
} from '../domain/rackMap';
import {
  getAisleForRack,
  getRackDisplayColumns,
  getRackEndLabels,
  getRackFacing,
  getRackFacingLabel,
  PICK_ROUTE_LABEL,
  RACK_PLAN_GROUPS,
} from '../domain/warehouseLayout';
import { formatQty } from '../domain/qty';
import type {
  InventoryItem,
  InventoryTransaction,
  StockBatch,
  StockCountSession,
  WarehouseLocation,
} from '../types/inventory';

const LazyRackMap3D = React.lazy(() => import('../components/rackMap/RackMap3D'));

type RackMapViewMode = '2d' | '3d';
const RACK_MAP_VIEW_MODE_STORAGE_KEY = 'stokcek_rack_map_view_mode';

function loadSavedRackMapViewMode(): RackMapViewMode {
  try {
    if (typeof window === 'undefined') return '2d';
    return window.localStorage.getItem(RACK_MAP_VIEW_MODE_STORAGE_KEY) === '3d' ? '3d' : '2d';
  } catch {
    return '2d';
  }
}

function saveRackMapViewMode(mode: RackMapViewMode): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(RACK_MAP_VIEW_MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage errors
  }
}

class RackMap3DErrorBoundary extends React.Component<
  { onFallback: (reason: string) => void; children: React.ReactNode },
  { hasError: boolean }
> {
  constructor(props: { onFallback: (reason: string) => void; children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  componentDidCatch(): void {
    this.props.onFallback(
      'Gagal memuat tampilan 3D. Peta dialihkan kembali ke tampilan 2D.'
    );
  }

  render() {
    if (this.state.hasError) return null;
    return this.props.children;
  }
}

function renderLayerIcon(kind: BinLayerIconKind, className = 'h-3 w-3 shrink-0') {
  switch (kind) {
    case 'x_circle':
      return <XCircle className={className} strokeWidth={1.75} aria-hidden="true" />;
    case 'alert_triangle':
      return <AlertTriangle className={className} strokeWidth={1.75} aria-hidden="true" />;
    case 'shield_alert':
      return <ShieldAlert className={className} strokeWidth={1.75} aria-hidden="true" />;
    case 'clock':
      return <Clock className={className} strokeWidth={1.75} aria-hidden="true" />;
    case 'pause_circle':
      return <PauseCircle className={className} strokeWidth={1.75} aria-hidden="true" />;
    case 'flame':
      return <Flame className={className} strokeWidth={1.75} aria-hidden="true" />;
    case 'trending_up':
      return <TrendingUp className={className} strokeWidth={1.75} aria-hidden="true" />;
    case 'check_circle':
      return <CheckCircle2 className={className} strokeWidth={1.75} aria-hidden="true" />;
    default:
      return null;
  }
}

const BIN_TONE_CLASSES: Record<BinLayerTone, string> = {
  empty:
    'border-[var(--color-border-default)] bg-[var(--color-bg-surface)]/80 text-[var(--color-text-muted)] hover:border-[var(--color-border-strong)]',
  neutral:
    'border-[var(--color-border-strong)]/80 bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] hover:border-[var(--color-primary)]',
  danger:
    'border-[var(--color-danger)]/65 bg-[var(--color-danger-soft)] text-[var(--color-danger)] hover:opacity-95',
  warning:
    'border-[var(--color-warning)]/65 bg-[var(--color-warning-soft)] text-[var(--color-warning)] hover:opacity-95',
  info:
    'border-[var(--color-info)]/65 bg-[var(--color-info-soft)] text-[var(--color-info)] hover:opacity-95',
  success:
    'border-[var(--color-success)]/65 bg-[var(--color-success-soft)] text-[var(--color-success)] hover:opacity-95',
  primary:
    'border-[var(--color-primary)]/55 bg-[var(--color-primary-soft)] text-[var(--color-primary)] hover:opacity-95',
};

const RACK_BADGE_TONE_CLASSES: Record<BinLayerTone, string> = {
  empty: 'text-[var(--color-text-muted)]',
  neutral: 'text-[var(--color-text-muted)]',
  danger: 'text-[var(--color-danger)]',
  warning: 'text-[var(--color-warning)]',
  info: 'text-[var(--color-info)]',
  success: 'text-[var(--color-success)]',
  primary: 'text-[var(--color-primary)]',
};

const OPNAME_STATUS_TONES: Record<OpnameBinStatus, BinLayerTone> = {
  none: 'empty',
  uncounted: 'info',
  partial: 'warning',
  completed: 'success',
  variance: 'danger',
};

const OPNAME_STATUS_ICONS: Record<OpnameBinStatus, BinLayerIconKind> = {
  none: 'none',
  uncounted: 'pause_circle',
  partial: 'clock',
  completed: 'check_circle',
  variance: 'alert_triangle',
};

interface RackMapViewProps {
  items: InventoryItem[];
  batches: StockBatch[];
  locations: WarehouseLocation[];
  stockCounts?: StockCountSession[];
  initialItemId?: string;
  initialLocationCode?: string;
  canEdit?: boolean;
  warnDays?: number;
  cautionDays?: number;
  isOnline?: boolean;
  demoTransactions?: InventoryTransaction[];
  onSelectItem: (itemId: string) => void;
  onPlaceFromLocation?: (fromLocationCode: string) => void;
  onOpenScanner?: () => void;
  scannedLocationSignal?: { locationCode: string; seq: number } | null;
  scannedItemSignal?: { itemId: string; seq: number } | null;
  onBinReceive?: (rawLocationCode: string, itemId?: string) => void;
  onBinIssue?: (itemId: string, rawLocationCodes: string[], binLabel?: string) => void;
  onBinTransfer?: (rawLocationCodes: string[], positions: StockBatch[]) => void;
  onPrintBinLabel?: (rawLocationCodes: string[]) => void;
  onOpenStockCard?: (itemId?: string) => void;
  onOpenOpname?: (sessionId?: string) => void;
  onCreateRackOpname?: (
    rackNumber: number,
    zoneValue: string
  ) => Promise<{ error: string | null; sessionId?: string }>;
  onOpenAiFinder?: () => void;
}

export const RackMapView: React.FC<RackMapViewProps> = ({
  items,
  batches,
  locations,
  stockCounts = [],
  initialItemId,
  initialLocationCode,
  canEdit = false,
  warnDays = 30,
  cautionDays = 60,
  isOnline = true,
  demoTransactions,
  onSelectItem,
  onPlaceFromLocation,
  onOpenScanner,
  scannedLocationSignal,
  scannedItemSignal,
  onBinReceive,
  onBinIssue,
  onBinTransfer,
  onPrintBinLabel,
  onOpenStockCard,
  onOpenOpname,
  onCreateRackOpname,
  onOpenAiFinder,
}) => {
  const index = useMemo(
    () => buildRackMapIndex(items, batches, locations),
    [items, batches, locations]
  );

  const activeItems = useMemo(() => items.filter((i) => i.isActive), [items]);
  const initialItem = useMemo(
    () => (initialItemId ? activeItems.find((i) => i.id === initialItemId) ?? null : null),
    [initialItemId, activeItems]
  );

  const initialPlacements = useMemo(
    () => (initialItem ? getItemMapPlacements(initialItem, batches) : []),
    [initialItem, batches]
  );

  const computeInitialTarget = (): {
    rack: number;
    binCode: string;
    otherArea: string | null;
  } => {
    if (initialLocationCode) {
      const parsed = parseLocationToRackSlot(initialLocationCode);
      if (parsed) {
        return { rack: parsed.rackNumber, binCode: parsed.canonicalCode, otherArea: null };
      }
      return {
        rack: 6,
        binCode: '6N',
        otherArea: initialLocationCode.trim().toUpperCase(),
      };
    }
    if (initialPlacements.length > 0) {
      const first = initialPlacements[0];
      if (first.slot) {
        return {
          rack: first.slot.rackNumber,
          binCode: first.slot.canonicalCode,
          otherArea: null,
        };
      }
      return { rack: 6, binCode: '6N', otherArea: first.rawCode };
    }
    return { rack: 6, binCode: '6N', otherArea: null };
  };

  const initialTarget = computeInitialTarget();
  const [searchQuery, setSearchQuery] = useState(
    initialItem ? `${initialItem.sku} — ${initialItem.name}` : ''
  );
  const [searchFocused, setSearchFocused] = useState(false);
  const [focusedItemId, setFocusedItemId] = useState<string | null>(initialItem?.id ?? null);
  const [selectedRack, setSelectedRack] = useState<number>(initialTarget.rack);
  const [selectedBinCode, setSelectedBinCode] = useState<string>(initialTarget.binCode);
  const [selectedOtherArea, setSelectedOtherArea] = useState<string | null>(
    initialTarget.otherArea
  );
  const [panelTab, setPanelTab] = useState<'item' | 'bin'>(
    initialItem ? 'item' : 'bin'
  );
  const [animNonce, setAnimNonce] = useState(1);
  const [viewMode, setViewMode] = useState<RackMapViewMode>(() => loadSavedRackMapViewMode());
  const [webGLFallbackMsg, setWebGLFallbackMsg] = useState<string | null>(null);
  const [hasExplicit3DFocus, setHasExplicit3DFocus] = useState<boolean>(() =>
    Boolean(initialLocationCode || initialItem)
  );
  const [focused3DRack, setFocused3DRack] = useState<number>(() =>
    initialLocationCode || initialItem ? initialTarget.rack : 0
  );
  const [otherSearch, setOtherSearch] = useState('');
  const [otherPage, setOtherPage] = useState(1);
  const [layerMode, setLayerMode] = useState<RackMapLayerMode>(() => loadSavedRackMapLayerMode());
  const [workflowMode, setWorkflowMode] = useState<'normal' | 'opname' | 'pick'>('normal');
  const [selectedOpnameSessionId, setSelectedOpnameSessionId] = useState<string>('');
  const [opnameCreating, setOpnameCreating] = useState(false);
  const [opnameCreateError, setOpnameCreateError] = useState<string | null>(null);
  const [pickRequests, setPickRequests] = useState<PickListRequest[]>([]);
  const [issuePickerOpen, setIssuePickerOpen] = useState(false);
  const [activityReloadNonce, setActivityReloadNonce] = useState(0);
  const [activityState, setActivityState] = useState<{
    status: 'idle' | 'loading' | 'ready' | 'truncated' | 'error' | 'offline';
    stats: OutActivityStats | null;
    loadedCount: number;
    totalCount: number;
    error: string | null;
  }>({
    status: 'idle',
    stats: null,
    loadedCount: 0,
    totalCount: 0,
    error: null,
  });

  const handleSelectLayerMode = (nextMode: RackMapLayerMode) => {
    setLayerMode(nextMode);
    saveRackMapLayerMode(nextMode);
    setWorkflowMode('normal');
  };

  const today = getTodayWIB();
  const since90d = useMemo(() => addDaysISO(today, -89), [today]);
  const since30d = useMemo(() => addDaysISO(today, -29), [today]);
  const needsActivityData =
    workflowMode === 'normal' && (layerMode === 'idle_90d' || layerMode === 'fast_30d');

  // Fetch full 90-day OUT transaction activity only when needed (avoids misleading 50-row bootstrap sample)
  useEffect(() => {
    if (!needsActivityData) return;

    if (demoTransactions) {
      const outRows = demoTransactions
        .filter((tx) => tx.type === 'OUT')
        .map((tx) => ({ itemId: tx.itemId, createdAt: tx.createdAt }));
      setActivityState({
        status: 'ready',
        stats: computeOutActivityStats(outRows, since90d, since30d),
        loadedCount: outRows.length,
        totalCount: outRows.length,
        error: null,
      });
      return;
    }

    if (!isOnline) {
      setActivityState({
        status: 'offline',
        stats: null,
        loadedCount: 0,
        totalCount: 0,
        error: null,
      });
      return;
    }

    let cancelled = false;
    setActivityState((prev) => ({
      ...prev,
      status: 'loading',
      error: null,
    }));

    dataService
      .fetchOutTransactionActivity(since90d)
      .then((res) => {
        if (cancelled) return;
        if (!res.complete) {
          setActivityState({
            status: 'truncated',
            stats: null,
            loadedCount: res.rows.length,
            totalCount: res.totalCount,
            error: null,
          });
          return;
        }
        setActivityState({
          status: 'ready',
          stats: computeOutActivityStats(res.rows, since90d, since30d),
          loadedCount: res.rows.length,
          totalCount: res.totalCount,
          error: null,
        });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setActivityState({
          status: 'error',
          stats: null,
          loadedCount: 0,
          totalCount: 0,
          error: err instanceof Error ? err.message : 'Gagal memuat riwayat transaksi keluar.',
        });
      });

    return () => {
      cancelled = true;
    };
  }, [needsActivityData, demoTransactions, isOnline, since90d, since30d, activityReloadNonce]);

  const rackBtnRefs = useRef<Record<number, HTMLButtonElement | null>>({});
  const topPlanScrollRef = useRef<HTMLDivElement>(null);
  const lastScanLocSeqRef = useRef(scannedLocationSignal?.seq ?? 0);
  const lastScanItemSeqRef = useRef(scannedItemSignal?.seq ?? 0);
  const prevInitialLocRef = useRef<string | undefined>(initialLocationCode?.trim().toUpperCase());
  const prevInitialItemRef = useRef<string | undefined>(initialItemId);

  // Sync ?loc= deep link / browser Back-Forward location changes without remounting
  // so Daftar Ambil and Opname mode stay preserved.
  useEffect(() => {
    const normalized = initialLocationCode?.trim().toUpperCase() || undefined;
    if (normalized === prevInitialLocRef.current) return;
    prevInitialLocRef.current = normalized;
    if (!normalized) return;

    setFocusedItemId(null);
    setSearchQuery('');
    setSearchFocused(false);
    setPanelTab('bin');
    setIssuePickerOpen(false);

    const slot = parseLocationToRackSlot(normalized);
    if (slot) {
      setSelectedOtherArea(null);
      setSelectedRack(slot.rackNumber);
      setSelectedBinCode(slot.canonicalCode);
    } else {
      setSelectedOtherArea(normalized);
    }
    setHasExplicit3DFocus(true);
    setAnimNonce((n) => n + 1);
  }, [initialLocationCode]);

  // Sync item focus changes (e.g. from SKU scan or Back/Forward) without remounting
  useEffect(() => {
    if (initialItemId === prevInitialItemRef.current) return;
    prevInitialItemRef.current = initialItemId;
    if (!initialItemId) return;
    const item = activeItems.find((i) => i.id === initialItemId);
    if (!item) return;

    setFocusedItemId(item.id);
    setSearchQuery(`${item.sku} — ${item.name}`);
    setSearchFocused(false);
    setPanelTab('item');
    setIssuePickerOpen(false);

    const placements = getItemMapPlacements(item, batches);
    if (placements.length > 0) {
      const first = placements[0];
      if (first.slot) {
        setSelectedOtherArea(null);
        setSelectedRack(first.slot.rackNumber);
        setSelectedBinCode(first.slot.canonicalCode);
      } else {
        setSelectedOtherArea(first.rawCode);
      }
    }
    setHasExplicit3DFocus(true);
    setAnimNonce((n) => n + 1);
  }, [initialItemId, activeItems, batches]);

  // Jump directly to scanned bin code (supports grid bins, legacy 3-A..3-O, and non-grid codes)
  useEffect(() => {
    if (
      !scannedLocationSignal ||
      scannedLocationSignal.seq === lastScanLocSeqRef.current
    ) {
      return;
    }
    lastScanLocSeqRef.current = scannedLocationSignal.seq;
    const raw = scannedLocationSignal.locationCode.trim().toUpperCase();
    if (!raw) return;

    prevInitialLocRef.current = raw;
    prevInitialItemRef.current = undefined;
    setFocusedItemId(null);
    setSearchQuery('');
    setSearchFocused(false);
    setPanelTab('bin');
    setIssuePickerOpen(false);

    const slot = parseLocationToRackSlot(raw);
    if (slot) {
      setSelectedOtherArea(null);
      setSelectedRack(slot.rackNumber);
      setSelectedBinCode(slot.canonicalCode);
    } else {
      setSelectedOtherArea(raw);
    }
    setHasExplicit3DFocus(true);
    setAnimNonce((n) => n + 1);
  }, [scannedLocationSignal]);

  // Highlight scanned SKU repeatedly even if the same SKU was already selected
  useEffect(() => {
    if (
      !scannedItemSignal ||
      scannedItemSignal.seq === lastScanItemSeqRef.current
    ) {
      return;
    }
    lastScanItemSeqRef.current = scannedItemSignal.seq;
    const item = activeItems.find((i) => i.id === scannedItemSignal.itemId);
    if (!item) return;

    prevInitialItemRef.current = item.id;
    prevInitialLocRef.current = undefined;
    setFocusedItemId(item.id);
    setSearchQuery(`${item.sku} — ${item.name}`);
    setSearchFocused(false);
    setPanelTab('item');
    setIssuePickerOpen(false);

    const placements = getItemMapPlacements(item, batches);
    if (placements.length > 0) {
      const first = placements[0];
      if (first.slot) {
        setSelectedOtherArea(null);
        setSelectedRack(first.slot.rackNumber);
        setSelectedBinCode(first.slot.canonicalCode);
      } else {
        setSelectedOtherArea(first.rawCode);
      }
    }
    setHasExplicit3DFocus(true);
    setAnimNonce((n) => n + 1);
  }, [scannedItemSignal, activeItems, batches]);

  // Close issue item picker whenever active bin changes
  useEffect(() => {
    setIssuePickerOpen(false);
  }, [selectedBinCode, selectedOtherArea]);

  // Reset Area Lain search & pagination when switching area
  useEffect(() => {
    setOtherSearch('');
    setOtherPage(1);
  }, [selectedOtherArea]);

  // Keep 2D floorplan starting from left (Dinding + Rak 1) on initial open;
  // auto-center only after user selects a rack, searches, or scans.
  useEffect(() => {
    if (!hasExplicit3DFocus) {
      if (topPlanScrollRef.current) topPlanScrollRef.current.scrollLeft = 0;
      return;
    }
    const el = rackBtnRefs.current[selectedRack];
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    }
  }, [selectedRack, hasExplicit3DFocus]);

  const focusedItem = useMemo(
    () => (focusedItemId ? activeItems.find((i) => i.id === focusedItemId) ?? null : null),
    [focusedItemId, activeItems]
  );

  const focusedPlacements = useMemo<ItemMapPlacement[]>(
    () => (focusedItem ? getItemMapPlacements(focusedItem, batches) : []),
    [focusedItem, batches]
  );

  const activePlacement = useMemo(() => {
    if (!focusedPlacements.length) return null;
    if (selectedOtherArea) {
      return (
        focusedPlacements.find((p) => !p.slot && p.rawCode === selectedOtherArea) ??
        focusedPlacements[0]
      );
    }
    return (
      focusedPlacements.find((p) => p.slot?.canonicalCode === selectedBinCode) ??
      focusedPlacements[0]
    );
  }, [focusedPlacements, selectedBinCode, selectedOtherArea]);

  const itemRackSet = useMemo(() => {
    const s = new Set<number>();
    for (const p of focusedPlacements) {
      if (p.slot) s.add(p.slot.rackNumber);
    }
    return s;
  }, [focusedPlacements]);

  const itemBinSet = useMemo(() => {
    const s = new Set<string>();
    for (const p of focusedPlacements) {
      if (p.slot) s.add(p.slot.canonicalCode);
    }
    return s;
  }, [focusedPlacements]);

  const selectedSlotMap = index.racks.get(selectedRack);
  const selectedBucket = selectedSlotMap?.get(selectedBinCode) ?? null;
  const displayColumns = getRackDisplayColumns(selectedRack);
  const endLabels = getRackEndLabels(selectedRack);
  const selectedAisle = getAisleForRack(selectedRack);
  const selectedFacingLabel = getRackFacingLabel(selectedRack);
  const selectedOtherBucket = useMemo(
    () => index.otherAreas.find((a) => a.code === selectedOtherArea) ?? null,
    [index.otherAreas, selectedOtherArea]
  );

  const otherAreaPageData = useMemo(
    () =>
      selectedOtherBucket
        ? filterAndPaginateOtherAreaEntries(
            selectedOtherBucket.entries,
            otherSearch,
            otherPage,
            OTHER_AREA_PAGE_SIZE
          )
        : null,
    [selectedOtherBucket, otherSearch, otherPage]
  );

  const selectedRackUnbinnedCount = index.rackUnbinnedSkuCounts.get(selectedRack) ?? 0;
  const selectedRackUnbinnedCode =
    index.rackUnbinnedCodes.get(selectedRack) ?? `RAK-${selectedRack}`;
  const canPlace = Boolean(canEdit && onPlaceFromLocation);

  const activityComplete = activityState.status === 'ready' && activityState.stats !== null;

  // Group non-depleted batches by canonical bin code for fast overlay evaluation
  const positionsByCanonicalBin = useMemo(() => {
    const map = new Map<string, StockBatch[]>();
    for (const b of batches) {
      if (b.status === 'depleted' || b.quantity <= 0) continue;
      const slot = parseLocationToRackSlot(b.locationCode);
      if (!slot) continue;
      const arr = map.get(slot.canonicalCode);
      if (arr) arr.push(b);
      else map.set(slot.canonicalCode, [b]);
    }
    return map;
  }, [batches]);

  const binLayerStates = useMemo(() => {
    const map = new Map<string, BinLayerState>();
    for (const num of RACK_NUMBERS) {
      const slotMap = index.racks.get(num);
      if (!slotMap) continue;
      for (const bucket of slotMap.values()) {
        map.set(
          bucket.canonicalCode,
          evaluateBinLayerState({
            bucket,
            binPositions: positionsByCanonicalBin.get(bucket.canonicalCode) ?? [],
            mode: layerMode,
            todayISO: today,
            warnDays,
            cautionDays,
            activityStats: activityState.stats,
            activityComplete,
          })
        );
      }
    }
    return map;
  }, [
    index.racks,
    positionsByCanonicalBin,
    layerMode,
    today,
    warnDays,
    cautionDays,
    activityState.stats,
    activityComplete,
  ]);

  const rackLayerBadges = useMemo(() => {
    const map = new Map<number, ReturnType<typeof evaluateRackLayerBadge>>();
    for (const num of RACK_NUMBERS) {
      const slotMap = index.racks.get(num);
      if (!slotMap) continue;
      const states: BinLayerState[] = [];
      for (const bucket of slotMap.values()) {
        const st = binLayerStates.get(bucket.canonicalCode);
        if (st) states.push(st);
      }
      map.set(num, evaluateRackLayerBadge(states, layerMode, activityComplete));
    }
    return map;
  }, [index.racks, binLayerStates, layerMode, activityComplete]);

  // Fase 3: Opname per rack (scopeType: 'zone')
  const selectedRackZoneLabel = useMemo(
    () => getZoneLabelForRack(selectedRack, locations),
    [selectedRack, locations]
  );

  const opnameSessionsByRack = useMemo(() => {
    const map = new Map<number, StockCountSession[]>();
    for (const num of RACK_NUMBERS) {
      map.set(num, findOpnameSessionsForRack(stockCounts, num, locations));
    }
    return map;
  }, [stockCounts, locations]);

  const selectedRackOpnameSessions = opnameSessionsByRack.get(selectedRack) ?? [];
  const activeOpnameSessionForRack = useMemo(() => {
    if (selectedRackOpnameSessions.length === 0) return null;
    return (
      selectedRackOpnameSessions.find((s) => s.id === selectedOpnameSessionId) ??
      selectedRackOpnameSessions[0]
    );
  }, [selectedRackOpnameSessions, selectedOpnameSessionId]);

  const opnameEvaluation = useMemo(
    () => evaluateOpnameByBin(activeOpnameSessionForRack, selectedRack),
    [activeOpnameSessionForRack, selectedRack]
  );

  const opnameBadgeByRack = useMemo(() => {
    const map = new Map<number, ReturnType<typeof evaluateRackOpnameBadge>>();
    for (const num of RACK_NUMBERS) {
      const sessions = opnameSessionsByRack.get(num) ?? [];
      if (sessions.length === 0) {
        map.set(num, null);
        continue;
      }
      const ev = evaluateOpnameByBin(sessions[0], num);
      map.set(num, evaluateRackOpnameBadge(ev.summary));
    }
    return map;
  }, [opnameSessionsByRack]);

  // Fase 3: State-only FEFO Pick List (entrance-first routing)
  const pickPlan = useMemo(
    () => buildPickPlan(pickRequests, activeItems, batches, today),
    [pickRequests, activeItems, batches, today]
  );

  const handleAddPickRequest = (itemId: string, qty: number) => {
    setPickRequests((prev) => {
      const existing = prev.find((r) => r.itemId === itemId);
      if (existing) {
        return prev.map((r) =>
          r.itemId === itemId ? { ...r, requestedQty: r.requestedQty + qty } : r
        );
      }
      return [...prev, { itemId, requestedQty: qty }];
    });
  };

  const handleRemovePickRequest = (itemId: string) => {
    setPickRequests((prev) => prev.filter((r) => r.itemId !== itemId));
  };

  const handleJumpToPickStop = (stop: PickRouteStop) => {
    setFocusedItemId(null);
    setPanelTab('bin');
    if (stop.slot) {
      setSelectedOtherArea(null);
      setSelectedRack(stop.slot.rackNumber);
      setSelectedBinCode(stop.slot.canonicalCode);
    } else {
      setSelectedOtherArea(stop.rawLocationCodes[0] ?? stop.canonicalCode);
    }
    setAnimNonce((n) => n + 1);
  };

  const handleCreateSelectedRackOpname = async () => {
    if (!onCreateRackOpname || opnameCreating) return;
    setOpnameCreating(true);
    setOpnameCreateError(null);
    try {
      const res = await onCreateRackOpname(selectedRack, selectedRackZoneLabel);
      if (res.error) {
        setOpnameCreateError(res.error);
        return;
      }
      if (res.sessionId) {
        setSelectedOpnameSessionId(res.sessionId);
      }
    } finally {
      setOpnameCreating(false);
    }
  };

  const selectedBinRawCodes = useMemo(
    () => resolveRawLocationCodesForBin(selectedBucket, selectedBinCode),
    [selectedBucket, selectedBinCode]
  );
  const selectedBinPositions = useMemo(
    () => getPositionsForBinCodes(batches, selectedBinRawCodes),
    [batches, selectedBinRawCodes]
  );
  const selectedBinPickableItemIds = useMemo(
    () => getPickableBinItemIds(batches, selectedBinRawCodes, today),
    [batches, selectedBinRawCodes, today]
  );
  const primaryReceiveLocationCode =
    selectedBinRawCodes.length === 1 ? selectedBinRawCodes[0] : selectedBinCode;
  const singleBinItemId =
    selectedBucket && selectedBucket.entries.length === 1
      ? selectedBucket.entries[0].item.id
      : undefined;
  const hasAnyBinAction =
    Boolean(onPrintBinLabel) ||
    (canEdit && Boolean(onBinReceive || onBinIssue || onBinTransfer));

  const searchSuggestions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q || focusedItem) return [];

    const locMatch = parseLocationToRackSlot(q);
    const matchingItems = activeItems
      .filter(
        (it) =>
          it.sku.toLowerCase().includes(q) ||
          it.name.toLowerCase().includes(q) ||
          (it.specification ?? '').toLowerCase().includes(q) ||
          (it.defaultLocationCode ?? '').toLowerCase().includes(q)
      )
      .slice(0, 8);

    return { locMatch, matchingItems };
  }, [searchQuery, focusedItem, activeItems]);

  const handleChangeViewMode = (nextMode: RackMapViewMode) => {
    setViewMode(nextMode);
    saveRackMapViewMode(nextMode);
    if (nextMode === '3d') {
      setWebGLFallbackMsg(null);
      setFocused3DRack(hasExplicit3DFocus ? selectedRack : 0);
    }
  };

  const handleFallbackTo2D = (reason: string) => {
    setViewMode('2d');
    saveRackMapViewMode('2d');
    setWebGLFallbackMsg(reason);
  };

  const jumpToSlot = (rackNumber: number, canonicalCode: string, keepItem = false) => {
    setSelectedOtherArea(null);
    setSelectedRack(rackNumber);
    setSelectedBinCode(canonicalCode);
    if (!keepItem) setPanelTab('bin');
    setHasExplicit3DFocus(true);
    setAnimNonce((n) => n + 1);
  };

  const handlePickItem = (item: InventoryItem) => {
    setFocusedItemId(item.id);
    setSearchQuery(`${item.sku} — ${item.name}`);
    setSearchFocused(false);
    setPanelTab('item');

    const placements = getItemMapPlacements(item, batches);
    if (placements.length > 0) {
      const first = placements[0];
      if (first.slot) {
        setSelectedOtherArea(null);
        setSelectedRack(first.slot.rackNumber);
        setSelectedBinCode(first.slot.canonicalCode);
      } else {
        setSelectedOtherArea(first.rawCode);
      }
    }
    setHasExplicit3DFocus(true);
    setAnimNonce((n) => n + 1);
  };

  const handlePickRackDirect = (rackNumber: number) => {
    setSelectedOtherArea(null);
    setSelectedRack(rackNumber);
    // Keep same bin letter if item has a placement in this rack; otherwise pick first occupied or 'A'
    const matchingPlacement = focusedPlacements.find(
      (p) => p.slot?.rackNumber === rackNumber
    );
    if (matchingPlacement?.slot) {
      setSelectedBinCode(matchingPlacement.slot.canonicalCode);
      setPanelTab('item');
    } else {
      const slotMap = index.racks.get(rackNumber);
      const firstOccupied = slotMap
        ? Array.from(slotMap.values()).find((b) => b.totalSku > 0)
        : undefined;
      setSelectedBinCode(firstOccupied?.canonicalCode ?? `${rackNumber}A`);
      setPanelTab('bin');
    }
    setHasExplicit3DFocus(true);
    setAnimNonce((n) => n + 1);
  };

  const handlePickBinCell = (canonicalCode: string) => {
    setSelectedOtherArea(null);
    setSelectedBinCode(canonicalCode);
    const hasFocusedItemHere = itemBinSet.has(canonicalCode);
    setPanelTab(hasFocusedItemHere && focusedItem ? 'item' : 'bin');
    setAnimNonce((n) => n + 1);
  };

  const handleClearSearch = () => {
    setSearchQuery('');
    setFocusedItemId(null);
    setPanelTab('bin');
    setSelectedOtherArea(null);
  };

  const activeCol = selectedBucket?.col ?? 1;
  const activeLevel = selectedBucket?.level ?? 1;
  const showCrosshair = !selectedOtherArea && Boolean(selectedBucket);

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Search Bar */}
      <div className="card-surface rounded-2xl p-3.5 sm:p-4">
        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
          <div className="relative flex-1 min-w-0">
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[var(--color-text-muted)]"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchQuery}
              aria-label="Cari barang atau kode bin di peta rak"
              onFocus={() => setSearchFocused(true)}
              onBlur={() => window.setTimeout(() => setSearchFocused(false), 160)}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                if (focusedItemId) setFocusedItemId(null);
              }}
              placeholder="Cari SKU, nama barang, atau kode rak (contoh: 6N, 3-A, cylinder)..."
              className="w-full min-h-[48px] sm:min-h-[42px] rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] pl-10 pr-10 text-base sm:text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] focus:border-[var(--color-primary)] focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={handleClearSearch}
                aria-label="Bersihkan pencarian peta rak"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 flex h-9 w-9 items-center justify-center rounded-lg text-[var(--color-text-muted)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)]"
              >
                <X className="h-4 w-4" strokeWidth={2} />
              </button>
            )}

            {/* Instant Suggestion Dropdown */}
            {searchFocused &&
              !Array.isArray(searchSuggestions) &&
              (searchSuggestions.locMatch || searchSuggestions.matchingItems.length > 0) && (
                <div className="absolute left-0 right-0 top-full z-30 mt-1.5 max-h-72 overflow-y-auto rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] shadow-lg divide-y divide-[var(--color-border-default)]">
                  {searchSuggestions.locMatch && (
                    <button
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        const m = searchSuggestions.locMatch!;
                        setSearchFocused(false);
                        setFocusedItemId(null);
                        jumpToSlot(m.rackNumber, m.canonicalCode);
                      }}
                      className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 text-left text-xs hover:bg-[var(--color-primary-soft)]/60"
                    >
                      <span className="inline-flex items-center gap-2 font-semibold text-[var(--color-primary)]">
                        <MapPin className="h-4 w-4 shrink-0" strokeWidth={2} />
                        Lompat ke Bin{' '}
                        <span className="font-mono">{searchSuggestions.locMatch.canonicalCode}</span>
                        {searchSuggestions.locMatch.isLegacy && (
                          <span className="text-[var(--color-warning)]">(kode lama)</span>
                        )}
                      </span>
                      <span className="text-[var(--color-text-muted)]">
                        Rak {searchSuggestions.locMatch.rackNumber} · Kol.{' '}
                        {searchSuggestions.locMatch.col} · Tk. {searchSuggestions.locMatch.level}
                      </span>
                    </button>
                  )}

                  {searchSuggestions.matchingItems.map((it) => {
                    const pl = getItemMapPlacements(it, batches)[0];
                    return (
                      <button
                        key={it.id}
                        type="button"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          handlePickItem(it);
                        }}
                        className="w-full flex items-center justify-between gap-3 px-3.5 py-2.5 text-left hover:bg-[var(--color-bg-subtle)]"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-[var(--color-text-primary)] truncate">
                            {it.name}
                          </p>
                          <p className="text-[11px] font-mono text-[var(--color-text-muted)]">
                            {it.sku} · {formatQty(it.currentStock, it.unit)}
                          </p>
                        </div>
                        <span className="shrink-0 font-mono text-xs font-bold text-[var(--color-primary)]">
                          {pl ? pl.rawCode : '—'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
          </div>

          <div className={`${onOpenAiFinder ? 'flex' : 'hidden lg:flex'} items-center gap-2 shrink-0`}>
            {onOpenScanner && (
              <button
                type="button"
                onClick={onOpenScanner}
                aria-label="Scan barcode label bin rak"
                data-testid="rack-map-scan-button"
                className="hidden lg:inline-flex min-h-[42px] shrink-0 items-center justify-center gap-2 rounded-xl border border-[var(--color-primary)]/45 bg-[var(--color-primary-soft)] px-3.5 text-sm font-semibold text-[var(--color-primary)] hover:opacity-90 transition-opacity"
              >
                <Camera className="h-4 w-4" strokeWidth={1.75} />
                Scan
              </button>
            )}
            {onOpenAiFinder && (
              <button
                type="button"
                onClick={onOpenAiFinder}
                className="flex-1 sm:flex-initial min-h-[48px] sm:min-h-[42px] shrink-0 inline-flex items-center justify-center gap-2 rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3.5 text-xs sm:text-sm font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] transition-colors"
              >
                <Sparkles className="h-4 w-4 text-[var(--color-primary)]" strokeWidth={1.75} />
                Cari pakai AI
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Layer Mode & Fase 3 Workflow Selector */}
      <section
        aria-label="Lapisan warna dan alur kerja peta rak"
        className="card-surface rounded-2xl p-3 sm:p-3.5 space-y-2.5"
      >
        <div
          className={`flex flex-wrap lg:flex-nowrap items-center justify-between gap-2 ${
            workflowMode === 'normal'
              ? 'lg:pb-2 lg:border-b lg:border-[var(--color-border-default)]'
              : 'pb-2 border-b border-[var(--color-border-default)]'
          }`}
        >
          <div className="flex items-center gap-1 lg:gap-1.5 min-w-0">
            <button
              type="button"
              aria-pressed={workflowMode === 'normal'}
              aria-label="Lapisan Peta"
              data-testid="rack-map-workflow-normal"
              onClick={() => setWorkflowMode('normal')}
              className={`min-h-[44px] lg:min-h-[36px] shrink-0 inline-flex items-center gap-1 lg:gap-1.5 rounded-xl border px-2 sm:px-3 text-xs font-semibold whitespace-nowrap transition-colors ${
                workflowMode === 'normal'
                  ? 'border-[var(--color-primary)] bg-[var(--color-primary-soft)] text-[var(--color-primary)]'
                  : 'border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)]'
              }`}
            >
              <Layers className="hidden sm:inline-block h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
              <span className="sm:hidden">Peta</span>
              <span className="hidden sm:inline">Lapisan Peta</span>
            </button>
            <button
              type="button"
              aria-pressed={workflowMode === 'opname'}
              aria-label="Opname Rak"
              data-testid="rack-map-workflow-opname"
              onClick={() => {
                setWorkflowMode('opname');
                setOpnameCreateError(null);
              }}
              className={`min-h-[44px] lg:min-h-[36px] shrink-0 inline-flex items-center gap-1 lg:gap-1.5 rounded-xl border px-2 sm:px-3 text-xs font-semibold whitespace-nowrap transition-colors ${
                workflowMode === 'opname'
                  ? 'border-[var(--color-primary)] bg-[var(--color-primary-soft)] text-[var(--color-primary)]'
                  : 'border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)]'
              }`}
            >
              <ClipboardCheck className="hidden sm:inline-block h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
              <span className="sm:hidden">Opname</span>
              <span className="hidden sm:inline">Opname Rak</span>
            </button>
            <button
              type="button"
              aria-pressed={workflowMode === 'pick'}
              aria-label="Daftar Ambil"
              data-testid="rack-map-workflow-pick"
              onClick={() => setWorkflowMode('pick')}
              className={`min-h-[44px] lg:min-h-[36px] shrink-0 inline-flex items-center gap-1 lg:gap-1.5 rounded-xl border px-2 sm:px-3 text-xs font-semibold whitespace-nowrap transition-colors ${
                workflowMode === 'pick'
                  ? 'border-[var(--color-primary)] bg-[var(--color-primary-soft)] text-[var(--color-primary)]'
                  : 'border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)]'
              }`}
            >
              <Route className="hidden sm:inline-block h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
              <span className="sm:hidden">Ambil</span>
              <span className="hidden sm:inline">Daftar Ambil</span>
              {pickPlan.stops.length > 0 && (
                <span className="rounded-md bg-[var(--color-primary)] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[var(--color-on-primary)]">
                  {pickPlan.stops.length}
                </span>
              )}
            </button>
          </div>

          {workflowMode === 'normal' && (
            <select
              aria-label="Pilih lapisan warna peta rak"
              data-testid="rack-map-layer-select"
              value={layerMode}
              onChange={(e) => handleSelectLayerMode(e.target.value as RackMapLayerMode)}
              className="lg:hidden min-h-[44px] min-w-0 flex-1 max-w-[200px] rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-2 text-base sm:text-xs font-semibold text-[var(--color-text-primary)] focus:border-[var(--color-primary)] focus:outline-none"
            >
              {RACK_MAP_LAYER_MODES.map((m) => (
                <option key={m} value={m}>
                  {RACK_MAP_LAYER_LABELS[m]}
                </option>
              ))}
            </select>
          )}
        </div>

        {workflowMode === 'normal' && (
          <div className="hidden lg:flex items-center gap-2 overflow-x-auto pb-0.5 -mx-1 px-1">
            {RACK_MAP_LAYER_MODES.map((m) => {
              const active = layerMode === m;
              return (
                <button
                  key={m}
                  type="button"
                  aria-pressed={active}
                  data-testid={`rack-map-layer-${m}`}
                  onClick={() => handleSelectLayerMode(m)}
                  className={`min-h-[38px] shrink-0 inline-flex items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold whitespace-nowrap transition-colors ${
                    active
                      ? 'border-[var(--color-primary)] bg-[var(--color-primary)] text-[var(--color-on-primary)]'
                      : 'border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)]'
                  }`}
                >
                  {m === 'low_stock' && <AlertTriangle className="h-3.5 w-3.5" strokeWidth={1.75} />}
                  {m === 'expiry' && <ShieldAlert className="h-3.5 w-3.5" strokeWidth={1.75} />}
                  {m === 'idle_90d' && <PauseCircle className="h-3.5 w-3.5" strokeWidth={1.75} />}
                  {m === 'fast_30d' && <Flame className="h-3.5 w-3.5" strokeWidth={1.75} />}
                  {m === 'fill' && <Boxes className="h-3.5 w-3.5" strokeWidth={1.75} />}
                  <span>{RACK_MAP_LAYER_LABELS[m]}</span>
                </button>
              );
            })}
          </div>
        )}

        {workflowMode === 'opname' && (
          <OpnameOverlayControls
            rackNumber={selectedRack}
            zoneLabel={selectedRackZoneLabel}
            sessions={selectedRackOpnameSessions}
            activeSession={activeOpnameSessionForRack}
            summary={opnameEvaluation.summary}
            canEdit={canEdit}
            creating={opnameCreating}
            createError={opnameCreateError}
            onSelectSession={(id) => {
              setSelectedOpnameSessionId(id);
              setOpnameCreateError(null);
            }}
            onCreateRackOpname={
              onCreateRackOpname ? () => void handleCreateSelectedRackOpname() : undefined
            }
            onOpenOpname={onOpenOpname}
          />
        )}

        {workflowMode === 'pick' && (
          <PickListPanel
            activeItems={activeItems}
            requests={pickRequests}
            pickPlan={pickPlan}
            onAddRequest={handleAddPickRequest}
            onRemoveRequest={handleRemovePickRequest}
            onClearRequests={() => setPickRequests([])}
            onJumpToStop={handleJumpToPickStop}
          />
        )}

        {/* Honest activity completeness status banner */}
        {needsActivityData && activityState.status === 'loading' && (
          <div
            role="status"
            className="flex items-center gap-2 rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-subtle)] px-3 py-2 text-xs text-[var(--color-text-secondary)]"
          >
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[var(--color-primary)]" strokeWidth={1.75} />
            <span>Memuat riwayat transaksi keluar 90 hari dari server...</span>
          </div>
        )}
        {needsActivityData && activityState.status === 'offline' && (
          <div
            role="alert"
            data-testid="rack-map-activity-warning"
            className="flex items-start gap-2 rounded-xl border border-[var(--color-warning)]/45 bg-[var(--color-warning-soft)] px-3 py-2 text-xs text-[var(--color-warning)]"
          >
            <WifiOff className="h-4 w-4 shrink-0 mt-0.5" strokeWidth={1.75} />
            <span>
              Mode offline: riwayat keluar 90 hari tidak tersedia. Penanda warna dinonaktifkan agar
              tidak menampilkan angka menyesatkan.
            </span>
          </div>
        )}
        {needsActivityData && activityState.status === 'truncated' && (
          <div
            role="alert"
            data-testid="rack-map-activity-warning"
            className="flex items-start gap-2 rounded-xl border border-[var(--color-warning)]/45 bg-[var(--color-warning-soft)] px-3 py-2 text-xs text-[var(--color-warning)]"
          >
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" strokeWidth={1.75} />
            <span>
              Data transaksi keluar 90 hari melebihi batas muat klien ({activityState.loadedCount}{' '}
              dari {activityState.totalCount} baris). Penanda warna dinonaktifkan agar tidak
              menyesatkan.
            </span>
          </div>
        )}
        {needsActivityData && activityState.status === 'error' && (
          <div
            role="alert"
            data-testid="rack-map-activity-warning"
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--color-danger)]/45 bg-[var(--color-danger-soft)] px-3 py-2 text-xs text-[var(--color-danger)]"
          >
            <span className="flex items-start gap-2 min-w-0">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" strokeWidth={1.75} />
              <span>
                {activityState.error || 'Gagal memuat riwayat transaksi keluar.'} Warna
                dinonaktifkan.
              </span>
            </span>
            <button
              type="button"
              onClick={() => setActivityReloadNonce((n) => n + 1)}
              className="min-h-[36px] rounded-lg border border-[var(--color-danger)]/50 bg-[var(--color-bg-surface)] px-3 text-xs font-semibold text-[var(--color-danger)] hover:opacity-90"
            >
              Coba lagi
            </button>
          </div>
        )}
      </section>

      {/* WebGL fallback notice when 3D fails or loses context */}
      {webGLFallbackMsg && (
        <div
          role="alert"
          data-testid="rack-map-3d-fallback-banner"
          className="flex items-center justify-between gap-2.5 rounded-xl border border-[var(--color-warning)]/45 bg-[var(--color-warning-soft)] px-3.5 py-2.5 text-xs text-[var(--color-text-primary)]"
        >
          <span className="flex items-start gap-2 min-w-0">
            <AlertTriangle className="h-4 w-4 shrink-0 text-[var(--color-warning)] mt-0.5" strokeWidth={1.75} />
            <span>{webGLFallbackMsg}</span>
          </span>
          <button
            type="button"
            onClick={() => setWebGLFallbackMsg(null)}
            aria-label="Tutup peringatan tampilan 3D"
            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-surface)]/70 shrink-0"
          >
            <X className="h-4 w-4" strokeWidth={2} />
          </button>
        </div>
      )}

      {/* Layer 1: Mode Toggle (2D | 3D) + Denah Atas Gudang (saat 2D) */}
      <section className="card-surface rounded-2xl p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Layers className="h-4 w-4 text-[var(--color-primary)] shrink-0" strokeWidth={1.75} />
            <h2 className="text-sm sm:text-base font-semibold text-[var(--color-text-primary)] truncate">
              {viewMode === '3d' ? 'Peta Rak 3D' : 'Denah Atas Gudang (Kiri → Kanan)'}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] text-[var(--color-text-muted)] hidden sm:inline">
              {workflowMode === 'opname'
                ? 'Mode: Opname Rak (Kol. 1→5, Tk. 1→4)'
                : workflowMode === 'pick'
                  ? `Rute per lorong: ${PICK_ROUTE_LABEL}`
                  : focusedItem
                    ? `Menyorot lokasi ${focusedItem.sku}`
                    : `Mode: ${RACK_MAP_LAYER_LABELS[layerMode]}`}
            </span>

            {/* 2D | 3D Toggle (default 2D, persisted in localStorage) */}
            <div
              role="group"
              aria-label="Mode tampilan peta rak"
              className="inline-flex items-center rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-subtle)] p-0.5"
            >
              <button
                type="button"
                data-testid="rack-map-mode-2d"
                aria-pressed={viewMode === '2d'}
                onClick={() => handleChangeViewMode('2d')}
                className={`min-h-[40px] sm:min-h-[34px] inline-flex items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-colors ${
                  viewMode === '2d'
                    ? 'bg-[var(--color-primary)] text-[var(--color-on-primary)] shadow-xs'
                    : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
                }`}
              >
                <Grid2X2 className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                2D
              </button>
              <button
                type="button"
                data-testid="rack-map-mode-3d"
                aria-pressed={viewMode === '3d'}
                onClick={() => handleChangeViewMode('3d')}
                className={`min-h-[40px] sm:min-h-[34px] inline-flex items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-colors ${
                  viewMode === '3d'
                    ? 'bg-[var(--color-primary)] text-[var(--color-on-primary)] shadow-xs'
                    : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
                }`}
              >
                <Box className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                3D
              </button>
            </div>
          </div>
        </div>

        {viewMode === '2d' && (
        <div ref={topPlanScrollRef} className="overflow-x-auto pb-1 -mx-1 px-1">
          <div className="min-w-[760px] lg:min-w-0 space-y-2">
            <div className="flex items-center justify-between text-[10px] font-medium text-[var(--color-text-muted)] px-1">
              <span>Belakang (Kol. 5)</span>
              <span>Panah (&rarr;/&larr;) = arah muka rak ke lorongnya</span>
            </div>

            <div className="flex items-stretch gap-1 sm:gap-1.5" data-testid="rack-map-top-plan">
              {/* Left warehouse wall attached to Rak 1 */}
              <div
                aria-label="Dinding kiri gudang"
                title="Dinding kiri (Rak 1 menempel di dinding ini)"
                className="w-5 sm:w-6 shrink-0 rounded-lg bg-slate-600 dark:bg-slate-500 text-white flex items-center justify-center select-none"
              >
                <span className="[writing-mode:vertical-rl] rotate-180 text-[9px] font-bold uppercase tracking-wider leading-none opacity-95">
                  Dinding
                </span>
              </div>

              {RACK_PLAN_GROUPS.map((group) => {
                const isPair = group.racks.length === 2;
                return (
                  <React.Fragment key={group.id}>
                    <div
                      data-testid={`rack-map-group-${group.id}`}
                      className={`flex flex-col gap-1 min-w-0 ${isPair ? 'flex-[2]' : 'flex-1'}`}
                    >
                      <div
                        className={`flex items-stretch flex-1 rounded-xl border p-0.5 sm:p-1 gap-0.5 ${
                          group.attachedToLeftWall
                            ? 'border-slate-500/70 bg-[var(--color-bg-subtle)]/70'
                            : 'border-[var(--color-border-strong)]/80 bg-[var(--color-bg-subtle)]/70'
                        }`}
                      >
                        {group.racks.map((num, idx) => {
                          const isSelected = !selectedOtherArea && selectedRack === num;
                          const hasItem = itemRackSet.has(num);
                          const skuCount = index.rackSkuCounts.get(num) ?? 0;
                          const unbinnedCount = index.rackUnbinnedSkuCounts.get(num) ?? 0;
                          const layerBadge =
                            workflowMode === 'normal' ? rackLayerBadges.get(num) ?? null : null;
                          const opnameBadge =
                            workflowMode === 'opname' ? opnameBadgeByRack.get(num) ?? null : null;
                          const pickStops =
                            workflowMode === 'pick' ? pickPlan.stopNumbersByRack.get(num) ?? [] : [];
                          const facing = getRackFacing(num);
                          const facingLabel = getRackFacingLabel(num);

                          return (
                            <button
                              key={num}
                              ref={(el) => {
                                rackBtnRefs.current[num] = el;
                              }}
                              type="button"
                              aria-pressed={isSelected}
                              aria-label={`Rak ${num}, ${facingLabel.toLowerCase()}, ${
                                hasItem ? 'barang dicari ada di sini' : `${skuCount} SKU di bin`
                              }${unbinnedCount > 0 ? `, ditambah ${unbinnedCount} SKU tanpa bin` : ''}${
                                layerBadge ? `, ${layerBadge.label}` : ''
                              }${opnameBadge ? `, opname ${opnameBadge.label}` : ''}${
                                pickStops.length > 0 ? `, titik ambil nomor ${pickStops.join(', ')}` : ''
                              }`}
                              data-testid={`rack-map-strip-${num}`}
                              onClick={() => handlePickRackDirect(num)}
                              className={`relative flex-1 min-w-0 min-h-[78px] sm:min-h-[86px] px-1 py-2 flex flex-col items-center justify-center transition-all border ${
                                isPair
                                  ? idx === 0
                                    ? 'rounded-l-lg rounded-r-[3px]'
                                    : 'rounded-r-lg rounded-l-[3px]'
                                  : 'rounded-lg'
                              } ${
                                isSelected
                                  ? 'z-10 border-[var(--color-primary)] bg-[var(--color-primary)] text-[var(--color-on-primary)] shadow-md ring-2 ring-[var(--color-focus-ring)]'
                                  : pickStops.length > 0
                                    ? 'border-[var(--color-primary)] bg-[var(--color-primary-soft)] text-[var(--color-primary)] hover:opacity-90'
                                    : hasItem
                                      ? 'border-[var(--color-primary)] bg-[var(--color-primary-soft)] text-[var(--color-primary)] hover:opacity-90'
                                      : 'border-[var(--color-border-strong)]/60 bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] hover:border-[var(--color-primary)]/60 hover:bg-[var(--color-bg-subtle)]'
                              }`}
                            >
                              <span
                                aria-hidden="true"
                                className={`text-[9px] font-mono font-bold leading-none opacity-80 ${
                                  facing === 'right' ? 'self-end pr-0.5' : 'self-start pl-0.5'
                                }`}
                              >
                                {facing === 'right' ? 'Rak →' : '← Rak'}
                              </span>
                              <span className="font-mono text-xl sm:text-2xl font-black leading-tight">
                                {num}
                              </span>
                              <span
                                className={`text-[10px] leading-none mt-0.5 whitespace-nowrap ${
                                  hasItem ? 'font-semibold' : 'font-mono tabular-nums'
                                } ${
                                  isSelected
                                    ? 'opacity-95'
                                    : hasItem
                                      ? ''
                                      : 'text-[var(--color-text-muted)]'
                                }`}
                              >
                                {hasItem ? 'Ada' : `${skuCount} SKU`}
                              </span>
                              {layerBadge && (
                                <span
                                  data-testid={`rack-map-badge-${num}`}
                                  className={`mt-1 inline-flex items-center gap-0.5 text-[9px] font-semibold leading-none whitespace-nowrap ${
                                    isSelected ? 'opacity-95' : RACK_BADGE_TONE_CLASSES[layerBadge.tone]
                                  }`}
                                >
                                  {renderLayerIcon(layerBadge.icon, 'h-2.5 w-2.5 shrink-0')}
                                  <span className="font-mono tabular-nums">{layerBadge.label}</span>
                                </span>
                              )}
                              {opnameBadge && (
                                <span
                                  data-testid={`rack-map-opname-badge-${num}`}
                                  className={`mt-1 inline-flex items-center gap-0.5 text-[9px] font-semibold leading-none whitespace-nowrap ${
                                    isSelected ? 'opacity-95' : RACK_BADGE_TONE_CLASSES[opnameBadge.tone]
                                  }`}
                                >
                                  <ClipboardCheck className="h-2.5 w-2.5 shrink-0" strokeWidth={1.75} />
                                  <span className="font-mono tabular-nums">{opnameBadge.label}</span>
                                </span>
                              )}
                              {pickStops.length > 0 && (
                                <span
                                  data-testid={`rack-map-pick-badge-${num}`}
                                  className={`mt-1 inline-flex items-center gap-0.5 text-[9px] font-mono font-bold leading-none whitespace-nowrap ${
                                    isSelected ? 'opacity-95' : 'text-[var(--color-primary)]'
                                  }`}
                                >
                                  <Route className="h-2.5 w-2.5 shrink-0" strokeWidth={1.75} />
                                  <span>
                                    #{pickStops.length <= 2
                                      ? pickStops.join(',')
                                      : `${pickStops[0]}–${pickStops[pickStops.length - 1]}`}
                                  </span>
                                </span>
                              )}
                              {unbinnedCount > 0 && (
                                <span
                                  data-testid={`rack-map-unbinned-${num}`}
                                  className={`mt-1 text-[9px] font-mono font-semibold tabular-nums leading-none whitespace-nowrap ${
                                    isSelected ? 'opacity-90' : 'text-[var(--color-warning)]'
                                  }`}
                                >
                                  +{unbinnedCount} tanpa bin
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                      <span className="text-center text-[9px] leading-none text-[var(--color-text-muted)] whitespace-nowrap">
                        {group.attachedToLeftWall ? 'Menempel dinding' : 'Menempel punggung'}
                      </span>
                    </div>

                    {/* Aisle between facing racks (or right of Rak 9) */}
                    <div
                      data-testid={`rack-map-aisle-${group.aisleAfter.id}`}
                      title={group.aisleAfter.label}
                      className="w-7 sm:w-9 shrink-0 rounded-lg border border-dashed border-[var(--color-border-strong)]/70 bg-[var(--color-bg-subtle)]/35 flex flex-col items-center justify-center gap-0.5 py-1.5 select-none"
                    >
                      <span className="text-[8px] font-semibold uppercase tracking-wide text-[var(--color-text-muted)] leading-none">
                        Lrg
                      </span>
                      <span className="font-mono text-[10px] font-bold text-[var(--color-text-secondary)] leading-none whitespace-nowrap">
                        {group.aisleAfter.shortLabel}
                      </span>
                    </div>
                  </React.Fragment>
                );
              })}
            </div>

            {/* Bottom row: Entrance door strictly in front of pair Rak 6–7 */}
            <div className="flex items-start gap-1 sm:gap-1.5">
              <div className="w-5 sm:w-6 shrink-0" />
              {RACK_PLAN_GROUPS.map((group) => (
                <React.Fragment key={`${group.id}-front`}>
                  <div
                    className={`flex justify-center min-w-0 ${
                      group.racks.length === 2 ? 'flex-[2]' : 'flex-1'
                    }`}
                  >
                    {group.hasEntranceInFront ? (
                      <div
                        data-testid="rack-map-entrance"
                        className="inline-flex items-center gap-1 rounded-full bg-[var(--color-success)] px-3 py-1 text-[10px] sm:text-[11px] font-bold uppercase tracking-wide text-[var(--color-on-success)] shadow-xs whitespace-nowrap"
                      >
                        <ArrowUp className="h-3.5 w-3.5" strokeWidth={2.5} />
                        Pintu Masuk
                      </div>
                    ) : group.attachedToLeftWall ? (
                      <span className="text-[10px] text-[var(--color-text-muted)] pt-1 whitespace-nowrap">
                        Depan (Kol. 1)
                      </span>
                    ) : null}
                  </div>
                  <div className="w-7 sm:w-9 shrink-0" />
                </React.Fragment>
              ))}
            </div>
          </div>
        </div>
        )}
      </section>

      {/* Layer 2: Tampak Rak 2D atau Kanvas 3D + Detail Card (panel bin identik untuk 2D & 3D) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <section className="lg:col-span-8 card-surface rounded-2xl p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base sm:text-lg font-bold text-[var(--color-text-primary)]">
                {viewMode === '3d' && focused3DRack === 0 ? (
                  'Tampilan 3D: Semua Rak'
                ) : (
                  <>
                    {viewMode === '3d' ? 'Tampilan 3D:' : 'Tampak Rak:'}{' '}
                    <span className="font-mono">Rak {selectedRack}</span>
                  </>
                )}
              </h2>
              {!(viewMode === '3d' && focused3DRack === 0) && (
                <p className="text-xs text-[var(--color-text-muted)]">
                  Dilihat dari {selectedAisle.label} &middot; {selectedFacingLabel} &middot; 5 kolom &times; 4 tingkat
                </p>
              )}
            </div>
            {!(viewMode === '3d' && focused3DRack === 0) && !selectedOtherArea && selectedBucket && (
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--color-primary)]/30 bg-[var(--color-primary-soft)] px-2.5 py-1 text-xs font-semibold text-[var(--color-primary)]">
                <MapPin className="h-3.5 w-3.5" strokeWidth={2} />
                Bin {selectedBucket.canonicalCode} &middot; Kol. {selectedBucket.col} &middot; Tk.{' '}
                {selectedBucket.level}
              </span>
            )}
          </div>

          {/* Unbinned rack banner (RAK-1..RAK-9) */}
          {selectedRackUnbinnedCount > 0 && (
            <div
              role="status"
              data-testid="rack-unbinned-banner"
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-xl border border-[var(--color-warning)]/45 bg-[var(--color-warning-soft)] px-3.5 py-3"
            >
              <div className="flex items-start gap-2.5 min-w-0">
                <AlertTriangle
                  className="h-4 w-4 shrink-0 text-[var(--color-warning)] mt-0.5"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <div className="min-w-0 text-xs">
                  <p className="font-semibold text-[var(--color-text-primary)]">
                    <span className="font-mono tabular-nums">{selectedRackUnbinnedCount}</span> SKU di{' '}
                    Rak {selectedRack} belum punya bin
                  </p>
                  <p className="text-[11px] text-[var(--color-text-secondary)]">
                    Masih tercatat di lokasi umum{' '}
                    <span className="font-mono font-semibold">{selectedRackUnbinnedCode}</span> (tidak
                    dihitung ganda dengan isi bin).
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedOtherArea(selectedRackUnbinnedCode);
                    setPanelTab('bin');
                  }}
                  className="min-h-[48px] sm:min-h-[38px] flex-1 sm:flex-initial inline-flex items-center justify-center rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-xs font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] whitespace-nowrap"
                >
                  Lihat daftar
                </button>
                {canPlace && (
                  <button
                    type="button"
                    data-testid="rack-unbinned-place-button"
                    onClick={() => onPlaceFromLocation!(selectedRackUnbinnedCode)}
                    className="min-h-[48px] sm:min-h-[38px] flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 rounded-lg bg-[var(--color-primary)] px-3.5 text-xs font-semibold text-[var(--color-on-primary)] hover:opacity-95 whitespace-nowrap"
                  >
                    <PackagePlus className="h-4 w-4" strokeWidth={1.75} />
                    Tempatkan
                  </button>
                )}
              </div>
            </div>
          )}

          {/* 3D WebGL View (lazy-loaded only when 3D selected) OR 2D Steel Shelving Elevation */}
          {viewMode === '3d' ? (
            <RackMap3DErrorBoundary onFallback={handleFallbackTo2D}>
              <React.Suspense
                fallback={
                  <div className="w-full h-[420px] sm:h-[500px] lg:h-[540px] rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-subtle)] flex flex-col items-center justify-center gap-2 text-xs text-[var(--color-text-muted)]">
                    <Loader2 className="h-6 w-6 animate-spin text-[var(--color-primary)]" strokeWidth={1.75} />
                    <span>Memuat peta rak 3D...</span>
                  </div>
                }
              >
                <LazyRackMap3D
                  index={index}
                  selectedRack={selectedRack}
                  selectedBinCode={selectedBinCode}
                  focusSeq={animNonce}
                  autoFocusOnMount={hasExplicit3DFocus}
                  workflowMode={workflowMode}
                  layerMode={layerMode}
                  binLayerStates={binLayerStates}
                  opnameByBin={opnameEvaluation.byBin}
                  pickStopsByBin={pickPlan.stopNumbersByBin}
                  pickStops={pickPlan.stops}
                  focusedItemBinSet={itemBinSet}
                  onSelectBin={handlePickBinCell}
                  onSelectRack={handlePickRackDirect}
                  onFocusedRackChange={setFocused3DRack}
                  onFallbackTo2D={handleFallbackTo2D}
                />
              </React.Suspense>
            </RackMap3DErrorBoundary>
          ) : (
          <div className="overflow-x-auto pb-1">
            <div className="min-w-0">
              {/* End Labels: Depan (pintu) <-> Belakang matching aisle viewpoint */}
              <div className="flex items-center gap-1.5 sm:gap-3 mb-1.5">
                <div className="w-11 sm:w-[74px] shrink-0" />
                <div className="flex-1 flex items-center justify-between gap-2 px-1 text-[11px] font-semibold text-[var(--color-text-secondary)]">
                  <span
                    data-testid="rack-elevation-end-left"
                    className={
                      endLabels.left === 'Depan (pintu)'
                        ? 'text-[var(--color-success)]'
                        : 'text-[var(--color-text-muted)]'
                    }
                  >
                    &larr; {endLabels.left}
                  </span>
                  <span
                    data-testid="rack-elevation-end-right"
                    className={
                      endLabels.right === 'Depan (pintu)'
                        ? 'text-[var(--color-success)]'
                        : 'text-[var(--color-text-muted)]'
                    }
                  >
                    {endLabels.right} &rarr;
                  </span>
                </div>
              </div>

              <div className="flex items-stretch gap-1.5 sm:gap-3">
                {/* Left Level Labels (Tk. 4 Atas down to Tk. 1 Bawah) */}
                <div className="flex flex-col justify-between w-11 sm:w-[74px] shrink-0 py-1.5">
                  {[4, 3, 2, 1].map((level) => {
                    const isActiveRow = showCrosshair && activeLevel === level;
                    return (
                      <div
                        key={level}
                        className={`flex-1 flex flex-col justify-center pr-0.5 sm:pr-1 text-right transition-colors ${
                          isActiveRow
                            ? 'text-[var(--color-primary)] font-bold'
                            : 'text-[var(--color-text-muted)]'
                        }`}
                      >
                        <span className="text-[10px] sm:text-xs font-mono leading-tight whitespace-nowrap">
                          Tk. {level}
                        </span>
                        {(level === RACK_LEVELS || level === 1) && (
                          <span className="text-[9px] sm:text-[10px] leading-tight">
                            {level === RACK_LEVELS ? 'Atas' : 'Bawah'}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Main Steel Frame */}
                <div className="flex-1 min-w-0 rounded-xl border-[3px] border-slate-400 dark:border-slate-600 bg-[var(--color-bg-subtle)]/70 p-1 sm:p-2">
                  <div className="grid grid-cols-5 gap-1 sm:gap-2">
                    {[4, 3, 2, 1].map((level) =>
                      displayColumns.map((col) => {
                        const letter = getBinLetterForSlot(col, level);
                        const canonicalCode = `${selectedRack}${letter}`;
                        const bucket = selectedSlotMap?.get(canonicalCode);
                        const isSelected =
                          !selectedOtherArea && selectedBinCode === canonicalCode;
                        const isCrosshairBand =
                          showCrosshair && (col === activeCol || level === activeLevel);
                        const hasFocusedItem = itemBinSet.has(canonicalCode);
                        const skuCount = bucket?.totalSku ?? 0;
                        const hasLegacy = Boolean(bucket?.hasLegacy);
                        const binState =
                          workflowMode === 'normal' ? binLayerStates.get(canonicalCode) : undefined;
                        const opnameBin =
                          workflowMode === 'opname'
                            ? opnameEvaluation.byBin.get(canonicalCode)
                            : undefined;
                        const pickStops =
                          workflowMode === 'pick'
                            ? pickPlan.stopNumbersByBin.get(canonicalCode) ?? []
                            : [];
                        const countOrder = getBinCountOrderNumber(col, level);

                        const useNormalOverlay =
                          workflowMode === 'normal' &&
                          layerMode !== 'fill' &&
                          binState &&
                          binState.tone !== 'empty' &&
                          binState.tone !== 'neutral';
                        const useOpnameOverlay =
                          workflowMode === 'opname' && opnameBin && opnameBin.status !== 'none';
                        const usePickOverlay = workflowMode === 'pick' && pickStops.length > 0;

                        return (
                          <button
                            key={
                              isSelected
                                ? `${canonicalCode}-${animNonce}`
                                : canonicalCode
                            }
                            type="button"
                            data-testid={`rack-bin-${canonicalCode}`}
                            aria-label={`Rak ${selectedRack} Kolom ${col} Tingkat ${level}, Bin ${canonicalCode}, ${skuCount} jenis barang${
                              workflowMode === 'opname' && opnameBin
                                ? `, urutan hitung ${countOrder}, opname ${opnameBin.shortLabel}`
                                : workflowMode === 'pick' && pickStops.length > 0
                                  ? `, urutan ambil ${pickStops.join(', ')}`
                                  : binState && layerMode !== 'fill'
                                    ? `, ${binState.shortLabel}`
                                    : ''
                            }`}
                            aria-pressed={isSelected}
                            onClick={() => handlePickBinCell(canonicalCode)}
                            className={`relative w-full min-w-0 h-[58px] rounded-lg border flex flex-col items-center justify-center overflow-hidden px-0.5 transition-colors ${
                              isSelected
                                ? 'z-10 border-[var(--color-primary)] bg-[var(--color-primary)] text-[var(--color-on-primary)] anim-bin-focus'
                                : usePickOverlay
                                  ? 'border-2 border-[var(--color-primary)] bg-[var(--color-primary-soft)] text-[var(--color-primary)]'
                                  : useOpnameOverlay
                                    ? BIN_TONE_CLASSES[OPNAME_STATUS_TONES[opnameBin.status]]
                                    : hasFocusedItem
                                      ? 'border-2 border-[var(--color-primary)] bg-[var(--color-primary-soft)] text-[var(--color-primary)]'
                                      : useNormalOverlay
                                        ? BIN_TONE_CLASSES[binState.tone]
                                        : isCrosshairBand && workflowMode === 'normal'
                                          ? 'border-[var(--color-primary)]/45 bg-[var(--color-primary-soft)]/70 text-[var(--color-text-primary)] anim-guide-in'
                                          : skuCount > 0
                                            ? 'border-[var(--color-border-strong)]/80 bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] hover:border-[var(--color-primary)]'
                                            : 'border-[var(--color-border-default)] bg-[var(--color-bg-surface)]/80 text-[var(--color-text-muted)] hover:border-[var(--color-border-strong)]'
                            }`}
                          >
                            {workflowMode === 'opname' && (
                              <span
                                data-testid={`rack-bin-order-${canonicalCode}`}
                                className={`absolute top-1 left-1 font-mono text-[9px] font-bold leading-none ${
                                  isSelected ? 'opacity-90' : 'text-[var(--color-text-muted)]'
                                }`}
                              >
                                #{countOrder}
                              </span>
                            )}
                            {usePickOverlay && !isSelected && (
                              <span
                                data-testid={`rack-bin-pick-${canonicalCode}`}
                                className="absolute top-1 left-1 inline-flex items-center justify-center rounded bg-[var(--color-primary)] px-1 py-0.5 font-mono text-[9px] font-bold leading-none text-[var(--color-on-primary)]"
                              >
                                {pickStops.join(',')}
                              </span>
                            )}
                            {isSelected && (
                              <MapPin
                                className="absolute top-1 right-1 h-3 w-3 sm:h-3.5 sm:w-3.5 opacity-90"
                                strokeWidth={2.25}
                                aria-hidden="true"
                              />
                            )}
                            {hasLegacy && !isSelected && (
                              <span
                                title="Memuat stok kode lama (3-A s.d. 3-O)"
                                className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-[var(--color-warning)]"
                              />
                            )}
                            <span
                              className={`font-mono leading-none ${
                                isSelected
                                  ? 'text-base sm:text-xl font-black tracking-tight'
                                  : 'text-base sm:text-xl font-bold'
                              }`}
                            >
                              {isSelected ? canonicalCode : letter}
                            </span>
                            <span
                              className={`mt-1 inline-flex items-center gap-0.5 text-[10px] font-mono tabular-nums leading-none whitespace-nowrap ${
                                isSelected
                                  ? 'opacity-90 font-semibold'
                                  : useOpnameOverlay || usePickOverlay || useNormalOverlay
                                    ? 'font-semibold'
                                    : skuCount > 0
                                      ? 'text-[var(--color-text-secondary)] font-semibold'
                                      : 'text-[var(--color-text-secondary)] font-medium'
                              }`}
                            >
                              {workflowMode === 'opname' && opnameBin ? (
                                <>
                                  {opnameBin.status !== 'none' &&
                                    renderLayerIcon(
                                      OPNAME_STATUS_ICONS[opnameBin.status],
                                      'h-2.5 w-2.5 shrink-0'
                                    )}
                                  <span>{opnameBin.shortLabel}</span>
                                </>
                              ) : workflowMode === 'pick' && pickStops.length > 0 ? (
                                <>
                                  <Route className="h-2.5 w-2.5 shrink-0" strokeWidth={1.75} />
                                  <span>Ambil #{pickStops.join(',')}</span>
                                </>
                              ) : (
                                <>
                                  {binState && layerMode !== 'fill' && binState.icon !== 'none' && (
                                    renderLayerIcon(binState.icon, 'h-2.5 w-2.5 shrink-0')
                                  )}
                                  <span>
                                    {binState && layerMode !== 'fill'
                                      ? binState.shortLabel
                                      : skuCount > 0
                                        ? `${skuCount} SKU`
                                        : 'Kosong'}
                                  </span>
                                </>
                              )}
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>

              {/* Bottom Column Labels matching aisle viewpoint */}
              <div className="flex items-center gap-1.5 sm:gap-3 mt-1.5">
                <div className="w-11 sm:w-[74px] shrink-0" />
                <div
                  data-testid="rack-col-labels"
                  className="flex-1 min-w-0 grid grid-cols-5 gap-1 sm:gap-2 px-1 sm:px-2"
                >
                  {displayColumns.map((col) => {
                    const isActiveCol = showCrosshair && activeCol === col;
                    return (
                      <div
                        key={col}
                        data-testid={`rack-col-label-${col}`}
                        className={`text-center font-mono text-[10px] sm:text-xs transition-colors truncate ${
                          isActiveCol
                            ? 'text-[var(--color-primary)] font-bold'
                            : 'text-[var(--color-text-muted)]'
                        }`}
                      >
                        Kol. {col}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
          )}

          {/* Dynamic Legend matching active layer mode */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-[var(--color-text-muted)] pt-2 border-t border-[var(--color-border-default)]">
            <span className="inline-flex items-center gap-1.5">
              <span
                className={`h-3 w-3 rounded inline-block ${
                  viewMode === '3d' ? 'bg-sky-500' : 'bg-[var(--color-primary)]'
                }`}
              />
              Bin terpilih
            </span>
            {workflowMode === 'opname' && (
              <>
                <span className="inline-flex items-center gap-1 text-[var(--color-info)] font-medium">
                  <PauseCircle className="h-3.5 w-3.5" strokeWidth={1.75} />
                  Belum dihitung (0/N)
                </span>
                <span className="inline-flex items-center gap-1 text-[var(--color-warning)] font-medium">
                  <Clock className="h-3.5 w-3.5" strokeWidth={1.75} />
                  Sebagian (X/N)
                </span>
                <span className="inline-flex items-center gap-1 text-[var(--color-success)] font-medium">
                  <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                  Selesai
                </span>
                <span className="inline-flex items-center gap-1 text-[var(--color-danger)] font-medium">
                  <AlertTriangle className="h-3.5 w-3.5" strokeWidth={1.75} />
                  Ada selisih
                </span>
                <span className="inline-flex items-center gap-1">
                  #1&ndash;#20 = urutan hitung (Kol. 1&rarr;5, Tk. 1&rarr;4)
                </span>
              </>
            )}
            {workflowMode === 'pick' && (
              <>
                <span className="inline-flex items-center gap-1 text-[var(--color-primary)] font-medium">
                  <Route className="h-3.5 w-3.5" strokeWidth={1.75} />
                  Titik ambil bernomor (rute per lorong dari Pintu Masuk: {PICK_ROUTE_LABEL})
                </span>
                <span>Dalam lorong: Kol. 1&rarr;5, lalu rak, Tk. 1 (bawah)&rarr;4 (atas)</span>
              </>
            )}
            {workflowMode === 'normal' && layerMode === 'fill' && (
              viewMode === '3d' ? (
                <>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-3 w-3 rounded bg-[#9aa7b5] dark:bg-[#475569] inline-block" />
                    Kosong
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-3 w-3 rounded bg-[#dcb57c] inline-block" />
                    1&ndash;4 SKU
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-3 w-3 rounded bg-[#b4762f] inline-block" />
                    5&ndash;14 SKU
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-3 w-3 rounded bg-[#7c3f12] inline-block" />
                    &ge;15 SKU
                  </span>
                </>
              ) : (
                <>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-3 w-3 rounded border border-[var(--color-primary)]/50 bg-[var(--color-primary-soft)] inline-block" />
                    Panduan kolom &amp; tingkat
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-full bg-[var(--color-warning)] inline-block" />
                    Ada stok kode lama (3-A&ndash;3-O)
                  </span>
                </>
              )
            )}
            {workflowMode === 'normal' && layerMode === 'low_stock' && (
              <>
                <span className="inline-flex items-center gap-1 text-[var(--color-danger)] font-medium">
                  <XCircle className="h-3.5 w-3.5" strokeWidth={1.75} />
                  Stok habis (0)
                </span>
                <span className="inline-flex items-center gap-1 text-[var(--color-warning)] font-medium">
                  <AlertTriangle className="h-3.5 w-3.5" strokeWidth={1.75} />
                  Di bawah ROP
                </span>
                <span className="inline-flex items-center gap-1 text-[var(--color-success)] font-medium">
                  <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                  Stok aman
                </span>
              </>
            )}
            {workflowMode === 'normal' && layerMode === 'expiry' && (
              <>
                <span className="inline-flex items-center gap-1 text-[var(--color-danger)] font-medium">
                  <XCircle className="h-3.5 w-3.5" strokeWidth={1.75} />
                  Kedaluwarsa (WIB)
                </span>
                <span className="inline-flex items-center gap-1 text-[var(--color-warning)] font-medium">
                  <ShieldAlert className="h-3.5 w-3.5" strokeWidth={1.75} />
                  Karantina / &le;{warnDays} hari
                </span>
                <span className="inline-flex items-center gap-1 text-[var(--color-info)] font-medium">
                  <Clock className="h-3.5 w-3.5" strokeWidth={1.75} />
                  Akan ED (&le;{cautionDays} hari)
                </span>
              </>
            )}
            {workflowMode === 'normal' && layerMode === 'idle_90d' && (
              <>
                <span className="inline-flex items-center gap-1 text-[var(--color-info)] font-medium">
                  <PauseCircle className="h-3.5 w-3.5" strokeWidth={1.75} />
                  Tanpa OUT 90 hari (per SKU)
                </span>
                <span className="inline-flex items-center gap-1 text-[var(--color-success)] font-medium">
                  <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                  Semua SKU aktif keluar
                </span>
              </>
            )}
            {workflowMode === 'normal' && layerMode === 'fast_30d' && (
              <>
                <span className="inline-flex items-center gap-1 text-[var(--color-success)] font-medium">
                  <Flame className="h-3.5 w-3.5" strokeWidth={1.75} />
                  &ge;{RACK_MAP_FAST_OUT_HIGH_THRESHOLD}&times; OUT / 30 hari
                </span>
                <span className="inline-flex items-center gap-1 text-[var(--color-primary)] font-medium">
                  <TrendingUp className="h-3.5 w-3.5" strokeWidth={1.75} />
                  1&ndash;{RACK_MAP_FAST_OUT_HIGH_THRESHOLD - 1}&times; OUT / 30 hari
                </span>
                <span className="inline-flex items-center gap-1">
                  0&times; tidak ada OUT (per SKU)
                </span>
              </>
            )}
          </div>
        </section>

        {/* Right / Bottom Detail Panel */}
        <aside className="lg:col-span-4 card-surface rounded-2xl p-4 sm:p-5 space-y-4">
          {focusedItem && (
            <div className="grid grid-cols-2 gap-1 rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-subtle)] p-1">
              <button
                type="button"
                onClick={() => setPanelTab('item')}
                className={`min-h-[38px] sm:min-h-[32px] rounded-lg text-xs font-semibold transition-all ${
                  panelTab === 'item'
                    ? 'bg-[var(--color-bg-surface)] text-[var(--color-primary)] shadow-xs'
                    : 'text-[var(--color-text-secondary)]'
                }`}
              >
                Barang Dicari
              </button>
              <button
                type="button"
                onClick={() => setPanelTab('bin')}
                className={`min-h-[38px] sm:min-h-[32px] rounded-lg text-xs font-semibold transition-all ${
                  panelTab === 'bin'
                    ? 'bg-[var(--color-bg-surface)] text-[var(--color-primary)] shadow-xs'
                    : 'text-[var(--color-text-secondary)]'
                }`}
              >
                Isi {selectedOtherArea ?? selectedBinCode}
              </button>
            </div>
          )}

          {focusedItem && panelTab === 'item' ? (
            <div className="space-y-3.5">
              <div>
                <h3 className="text-base font-bold text-[var(--color-text-primary)] leading-snug">
                  {focusedItem.name}
                </h3>
                <p className="mt-1 inline-block rounded-md border border-[var(--color-border-default)] bg-[var(--color-bg-subtle)] px-2 py-0.5 font-mono text-xs font-semibold text-[var(--color-text-secondary)]">
                  {focusedItem.sku}
                </p>
              </div>

              {activePlacement ? (
                <div className="rounded-xl border border-[var(--color-primary)]/25 bg-[var(--color-primary-soft)]/55 p-3 space-y-1">
                  <p className="text-xs font-semibold text-[var(--color-primary)] flex items-center gap-1.5">
                    <MapPin className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
                    {activePlacement.slot
                      ? getSlotPositionText(activePlacement.slot)
                      : `Area Lain: ${activePlacement.rawCode}`}
                  </p>
                  {activePlacement.slot?.isLegacy && (
                    <p className="text-[11px] font-medium text-[var(--color-warning)]">
                      Tercatat dengan kode lama <span className="font-mono">{activePlacement.rawCode}</span>{' '}
                      (dipetakan ke posisi {activePlacement.canonicalCode}).
                    </p>
                  )}
                  <p className="text-sm font-bold text-[var(--color-text-primary)] font-mono tabular-nums pt-0.5">
                    {activePlacement.isDefaultFallback
                      ? `Stok 0 ${focusedItem.unit} (rak default)`
                      : `Stok di bin: ${formatQty(activePlacement.qty, focusedItem.unit)}`}
                  </p>
                  {activePlacement.quarantineQty > 0 && (
                    <p className="text-[11px] text-[var(--color-warning)]">
                      Termasuk {formatQty(activePlacement.quarantineQty, focusedItem.unit)} karantina
                    </p>
                  )}
                </div>
              ) : (
                <p className="text-xs text-[var(--color-text-muted)]">
                  Barang ini belum memiliki posisi stok atau rak default.
                </p>
              )}

              {/* Multi-batch placement jump chips */}
              {focusedPlacements.length > 1 && (
                <div className="space-y-1.5">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--color-text-muted)]">
                    Tersebar di {focusedPlacements.length} lokasi
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {focusedPlacements.map((p) => {
                      const isCurrent = p.rawCode === activePlacement?.rawCode;
                      return (
                        <button
                          key={p.rawCode}
                          type="button"
                          onClick={() => {
                            if (p.slot) {
                              jumpToSlot(p.slot.rackNumber, p.slot.canonicalCode, true);
                            } else {
                              setSelectedOtherArea(p.rawCode);
                              setAnimNonce((n) => n + 1);
                            }
                          }}
                          className={`min-h-[34px] rounded-lg px-2.5 text-xs font-mono font-semibold border transition-colors ${
                            isCurrent
                              ? 'border-[var(--color-primary)] bg-[var(--color-primary)] text-[var(--color-on-primary)]'
                              : 'border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]'
                          }`}
                        >
                          {p.rawCode} ({formatQty(p.qty)})
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="flex flex-col gap-2 pt-1">
                {!selectedOtherArea && (
                  <button
                    type="button"
                    onClick={() => setPanelTab('bin')}
                    className="w-full min-h-[46px] sm:min-h-[40px] inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--color-primary)] px-4 text-sm font-semibold text-[var(--color-on-primary)] hover:opacity-95"
                  >
                    <Boxes className="h-4 w-4" strokeWidth={2} />
                    Lihat Isi Bin {selectedBinCode}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onSelectItem(focusedItem.id)}
                  className="w-full min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-2 rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-4 text-sm font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
                >
                  Detail Lengkap Barang
                  <ArrowRight className="h-4 w-4" strokeWidth={2} />
                </button>
              </div>
            </div>
          ) : selectedOtherArea && selectedOtherBucket && otherAreaPageData ? (
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--color-text-muted)]">
                    {selectedOtherBucket.unbinnedRackNumber
                      ? `Rak ${selectedOtherBucket.unbinnedRackNumber} · Belum Punya Bin`
                      : 'Area Lain / Non-Grid'}
                  </p>
                  <h3 className="text-lg font-mono font-bold text-[var(--color-text-primary)] truncate">
                    {selectedOtherBucket.code}
                  </h3>
                  <p className="text-xs text-[var(--color-text-secondary)]">
                    {selectedOtherBucket.description} &middot;{' '}
                    <span className="font-mono tabular-nums">{selectedOtherBucket.totalSku}</span> SKU
                  </p>
                </div>
              </div>

              {canPlace && (
                <button
                  type="button"
                  data-testid="other-area-place-button"
                  onClick={() => onPlaceFromLocation!(selectedOtherBucket.code)}
                  className="w-full min-h-[48px] sm:min-h-[40px] inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--color-primary)] px-4 text-sm font-semibold text-[var(--color-on-primary)] hover:opacity-95"
                >
                  <PackagePlus className="h-4 w-4" strokeWidth={1.75} />
                  Tempatkan dari {selectedOtherBucket.code}
                </button>
              )}

              {/* Search SKU / Nama inside Area Lain */}
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[var(--color-text-muted)]"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={otherSearch}
                  aria-label={`Cari SKU atau nama di ${selectedOtherBucket.code}`}
                  data-testid="other-area-search-input"
                  onChange={(e) => {
                    setOtherSearch(e.target.value);
                    setOtherPage(1);
                  }}
                  placeholder="Cari SKU atau nama barang..."
                  className="w-full min-h-[48px] sm:min-h-[40px] rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] pl-9 pr-10 text-base sm:text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] focus:border-[var(--color-primary)] focus:outline-none"
                />
                {otherSearch && (
                  <button
                    type="button"
                    onClick={() => {
                      setOtherSearch('');
                      setOtherPage(1);
                    }}
                    aria-label="Bersihkan pencarian area lain"
                    className="absolute right-1 top-1/2 -translate-y-1/2 flex h-10 w-10 sm:h-8 sm:w-8 items-center justify-center rounded-lg text-[var(--color-text-muted)] hover:bg-[var(--color-bg-subtle)]"
                  >
                    <X className="h-4 w-4" strokeWidth={1.75} />
                  </button>
                )}
              </div>

              <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--color-text-muted)]">
                <span>
                  {otherAreaPageData.filteredCount === 0
                    ? '0 barang cocok'
                    : `Menampilkan ${otherAreaPageData.startIndex + 1}–${otherAreaPageData.endIndex} dari ${otherAreaPageData.filteredCount} SKU`}
                </span>
                {otherAreaPageData.totalPages > 1 && (
                  <span className="font-mono tabular-nums">
                    Hal. {otherAreaPageData.page}/{otherAreaPageData.totalPages}
                  </span>
                )}
              </div>

              {otherAreaPageData.items.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[var(--color-border-strong)] p-5 text-center text-xs text-[var(--color-text-muted)]">
                  Tidak ada barang yang cocok dengan &ldquo;{otherSearch}&rdquo;.
                </div>
              ) : (
                <div className="max-h-80 overflow-y-auto divide-y divide-[var(--color-border-default)] rounded-xl border border-[var(--color-border-default)]">
                  {otherAreaPageData.items.map((entry) => (
                    <button
                      key={entry.item.id}
                      type="button"
                      onClick={() => onSelectItem(entry.item.id)}
                      className="w-full min-h-[48px] flex items-center justify-between gap-2 px-3 py-2.5 text-left hover:bg-[var(--color-bg-subtle)]"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[var(--color-text-primary)] truncate">
                          {entry.item.name}
                        </p>
                        <p className="text-[11px] font-mono text-[var(--color-text-muted)]">
                          {entry.item.sku}
                        </p>
                      </div>
                      <span className="shrink-0 font-mono text-xs font-bold tabular-nums text-[var(--color-primary)]">
                        {formatQty(entry.qty, entry.item.unit)}
                      </span>
                    </button>
                  ))}
                </div>
              )}

              {otherAreaPageData.totalPages > 1 && (
                <div className="flex items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    disabled={otherAreaPageData.page <= 1}
                    onClick={() => setOtherPage((p) => Math.max(1, p - 1))}
                    data-testid="other-area-prev-page"
                    className="min-h-[48px] sm:min-h-[38px] inline-flex items-center gap-1 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-xs font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] disabled:opacity-40"
                  >
                    <ChevronLeft className="h-4 w-4" strokeWidth={1.75} />
                    Sebelumnya
                  </button>
                  <button
                    type="button"
                    disabled={otherAreaPageData.page >= otherAreaPageData.totalPages}
                    onClick={() =>
                      setOtherPage((p) => Math.min(otherAreaPageData.totalPages, p + 1))
                    }
                    data-testid="other-area-next-page"
                    className="min-h-[48px] sm:min-h-[38px] inline-flex items-center gap-1 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-xs font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] disabled:opacity-40"
                  >
                    Berikutnya
                    <ChevronRight className="h-4 w-4" strokeWidth={1.75} />
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-lg font-mono font-bold text-[var(--color-text-primary)]">
                    Bin {selectedBinCode}
                  </h3>
                  {selectedBucket && (
                    <p className="text-xs text-[var(--color-text-secondary)]">
                      {getSlotPositionText(selectedBucket)}
                    </p>
                  )}
                </div>
                <span className="shrink-0 font-mono text-xs font-semibold text-[var(--color-primary)]">
                  {selectedBucket?.totalSku ?? 0} SKU
                </span>
              </div>

              {selectedBucket && selectedBucket.entries.length > 0 ? (
                <div className="max-h-80 overflow-y-auto divide-y divide-[var(--color-border-default)] rounded-xl border border-[var(--color-border-default)]">
                  {selectedBucket.entries.map((entry) => (
                    <button
                      key={entry.item.id}
                      type="button"
                      onClick={() => onSelectItem(entry.item.id)}
                      className="w-full flex items-center justify-between gap-2 px-3 py-2.5 text-left hover:bg-[var(--color-bg-subtle)] transition-colors"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[var(--color-text-primary)] truncate">
                          {entry.item.name}
                        </p>
                        <p className="text-[11px] font-mono text-[var(--color-text-muted)] flex flex-wrap items-center gap-x-1.5">
                          <span>{entry.item.sku}</span>
                          {entry.legacyCodes.length > 0 && (
                            <span className="text-[var(--color-warning)] font-sans font-medium">
                              (kode lama: {entry.legacyCodes.join(', ')})
                            </span>
                          )}
                        </p>
                      </div>
                      <span className="shrink-0 font-mono text-xs font-bold tabular-nums text-[var(--color-primary)]">
                        {formatQty(entry.qty, entry.item.unit)}
                      </span>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-[var(--color-border-strong)] p-5 text-center text-xs text-[var(--color-text-muted)]">
                  Belum ada stok aktif di bin <span className="font-mono font-semibold">{selectedBinCode}</span>.
                </div>
              )}

              {hasAnyBinAction && (
                <div className="space-y-2 pt-1">
                  <div className="grid grid-cols-2 gap-2">
                    {canEdit && onBinReceive && (
                      <button
                        type="button"
                        data-testid="bin-action-in"
                        onClick={() => onBinReceive(primaryReceiveLocationCode, singleBinItemId)}
                        className="min-h-[48px] sm:min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--color-success)]/45 bg-[var(--color-success-soft)] px-3 text-xs font-semibold text-[var(--color-success)] hover:opacity-90"
                      >
                        <ArrowDownLeft className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                        Masuk
                      </button>
                    )}
                    {canEdit && onBinIssue && (
                      <button
                        type="button"
                        data-testid="bin-action-out"
                        disabled={selectedBinPickableItemIds.length === 0}
                        aria-label={
                          selectedBinPickableItemIds.length > 1
                            ? `Pilih barang untuk keluar dari bin ${selectedBinCode}`
                            : `Catat pengeluaran dari bin ${selectedBinCode}`
                        }
                        onClick={() => {
                          if (selectedBinPickableItemIds.length === 1) {
                            onBinIssue(
                              selectedBinPickableItemIds[0],
                              selectedBinRawCodes,
                              selectedBinCode
                            );
                          } else if (selectedBinPickableItemIds.length > 1) {
                            setIssuePickerOpen(true);
                          }
                        }}
                        title={
                          selectedBinPickableItemIds.length === 0
                            ? 'Tidak ada stok aktif non-kedaluwarsa yang bisa dikeluarkan lewat FEFO'
                            : selectedBinPickableItemIds.length > 1
                              ? 'Pilih barang yang akan dikeluarkan (FEFO tetap berlaku)'
                              : 'Catat pengeluaran mengikuti aturan FEFO'
                        }
                        className="min-h-[48px] sm:min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--color-danger)]/45 bg-[var(--color-danger-soft)] px-3 text-xs font-semibold text-[var(--color-danger)] hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        <ArrowUpRight className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                        Keluar
                      </button>
                    )}
                    {canEdit && onBinTransfer && (
                      <button
                        type="button"
                        data-testid="bin-action-transfer"
                        disabled={selectedBinPositions.length === 0}
                        onClick={() => onBinTransfer(selectedBinRawCodes, selectedBinPositions)}
                        className="min-h-[48px] sm:min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--color-primary)]/40 bg-[var(--color-primary-soft)] px-3 text-xs font-semibold text-[var(--color-primary)] hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        <ArrowLeftRight className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                        Pindah
                      </button>
                    )}
                    {onPrintBinLabel && (
                      <button
                        type="button"
                        data-testid="bin-action-print-label"
                        onClick={() => onPrintBinLabel(selectedBinRawCodes)}
                        className={`min-h-[48px] sm:min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-xs font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] ${
                          !canEdit ? 'col-span-2' : ''
                        }`}
                      >
                        <Printer className="h-4 w-4 shrink-0 text-[var(--color-primary)]" strokeWidth={1.75} />
                        Cetak Label
                      </button>
                    )}
                  </div>

                  {canEdit &&
                    selectedBinPositions.length > 0 &&
                    selectedBinPickableItemIds.length === 0 && (
                      <p className="flex items-start gap-1.5 rounded-lg border border-[var(--color-warning)]/40 bg-[var(--color-warning-soft)] px-2.5 py-2 text-[11px] text-[var(--color-warning)]">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" strokeWidth={1.75} />
                        <span>
                          Stok di bin ini hanya berisi batch karantina atau kedaluwarsa, sehingga
                          tidak dapat dikeluarkan lewat pengeluaran normal FEFO.
                        </span>
                      </p>
                    )}
                </div>
              )}

              {onOpenStockCard && (
                <button
                  type="button"
                  onClick={() => onOpenStockCard(selectedBucket?.entries[0]?.item.id)}
                  className="w-full min-h-[48px] sm:min-h-[38px] inline-flex items-center justify-center gap-2 rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3.5 text-xs sm:text-sm font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
                >
                  <FileText className="h-4 w-4 text-[var(--color-primary)]" strokeWidth={1.75} />
                  Buka Kartu Stok / Daftar Isi Rak
                </button>
              )}
            </div>
          )}
        </aside>
      </div>

      {/* Other / Legacy Non-Grid Areas */}
      {index.otherAreas.length > 0 && (
        <section className="card-surface rounded-2xl p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--color-text-muted)]">
              Area Lain / Belum Masuk Rak 1&ndash;9
            </h3>
            <span className="text-[11px] text-[var(--color-text-muted)]">
              Kode lama <span className="font-mono">3-A..3-O</span> otomatis tampil di Rak 3
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {index.otherAreas.map((area) => {
              const active = selectedOtherArea === area.code;
              return (
                <button
                  key={area.code}
                  type="button"
                  onClick={() => {
                    setSelectedOtherArea(area.code);
                    setPanelTab('bin');
                  }}
                  className={`min-h-[40px] sm:min-h-[34px] inline-flex items-center gap-2 rounded-lg border px-3 text-xs font-semibold transition-colors ${
                    active
                      ? 'border-[var(--color-primary)] bg-[var(--color-primary)] text-[var(--color-on-primary)]'
                      : 'border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]'
                  }`}
                >
                  <span className="font-mono">{area.code}</span>
                  <span className={active ? 'opacity-85' : 'text-[var(--color-text-muted)]'}>
                    {area.totalSku} SKU
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Picker modal when bin holds >1 pickable item (never auto-selects) */}
      {canEdit && onBinIssue && (
        <Modal
          open={issuePickerOpen && selectedBinPickableItemIds.length > 1}
          onClose={() => setIssuePickerOpen(false)}
          title={`Pilih Barang untuk Keluar — Bin ${selectedBinCode}`}
          subtitle="Bin ini berisi lebih dari 1 barang siap pakai. Pilih salah satu terlebih dahulu."
          size="sm"
        >
          <div className="space-y-3" data-testid="bin-issue-picker-modal">
            <div
              role="status"
              className="flex items-start gap-2 rounded-lg border border-[var(--color-info)]/35 bg-[var(--color-info-soft)] px-3 py-2 text-xs text-[var(--color-info)]"
            >
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" strokeWidth={1.75} />
              <span>
                Aturan FEFO tidak diubah: setelah barang dipilih, sistem bisa memotong stok dari{' '}
                <strong>bin lain</strong> bila ada batch aktif yang lebih dulu kedaluwarsa atau
                diterima. Pratinjau lokasi yang dipotong ditampilkan sebelum Anda menyimpan.
              </span>
            </div>

            <div className="divide-y divide-[var(--color-border-default)] rounded-xl border border-[var(--color-border-default)] overflow-hidden">
              {selectedBinPickableItemIds.map((itemId) => {
                const entry = selectedBucket?.entries.find((e) => e.item.id === itemId);
                const item = entry?.item ?? activeItems.find((i) => i.id === itemId);
                if (!item) return null;
                const pickableInBin = selectedBinPositions.filter(
                  (b) =>
                    b.itemId === itemId &&
                    b.status === 'active' &&
                    (b.expiryDate === null || b.expiryDate >= today)
                );
                const binPickableQty = pickableInBin.reduce((sum, b) => sum + b.quantity, 0);
                const earliestExp = pickableInBin
                  .map((b) => b.expiryDate)
                  .filter((d): d is string => Boolean(d))
                  .sort()[0];
                return (
                  <button
                    key={itemId}
                    type="button"
                    data-testid={`bin-issue-pick-${item.sku}`}
                    onClick={() => {
                      setIssuePickerOpen(false);
                      onBinIssue(itemId, selectedBinRawCodes, selectedBinCode);
                    }}
                    className="w-full min-h-[56px] flex items-center justify-between gap-3 px-3.5 py-2.5 text-left hover:bg-[var(--color-bg-subtle)] transition-colors"
                  >
                    <div className="min-w-0">
                      <p className="text-xs sm:text-sm font-semibold text-[var(--color-text-primary)] truncate">
                        {item.name}
                      </p>
                      <p className="text-[11px] font-mono text-[var(--color-text-muted)] truncate">
                        {item.sku}
                        {earliestExp ? ` · Exp terdekat ${formatDateID(earliestExp)}` : ''}
                      </p>
                    </div>
                    <span className="shrink-0 font-mono text-xs font-bold tabular-nums text-[var(--color-primary)]">
                      {formatQty(binPickableQty, item.unit)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
};
