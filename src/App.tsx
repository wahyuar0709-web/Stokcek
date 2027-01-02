import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { UpsertItemPayload } from './data/repository';
import type * as QaDemoModule from './data/qaDemo';

function isQaDemoEnabled(): boolean {
  const flag = (import.meta.env.VITE_ENABLE_QA_DEMO as string | undefined)
    ?.trim()
    .toLowerCase();
  if (flag === 'true' || flag === '1') return true;
  if (flag === 'false' || flag === '0') return false;
  return Boolean(import.meta.env.DEV);
}

function sanitizeSnapshotForRole(
  snapshot: WarehouseDatabase,
  role: AuthUser['role']
): WarehouseDatabase {
  if (role === 'admin') return snapshot;
  return {
    ...snapshot,
    items: snapshot.items.map((item) => (item.unitCost ? { ...item, unitCost: 0 } : item)),
    purchaseRequests: snapshot.purchaseRequests.map((pr) =>
      pr.estimatedCost ? { ...pr, estimatedCost: 0 } : pr
    ),
  };
}
import { MapPin } from 'lucide-react';
import { classifyExpiry, formatDateTimeID, getTodayWIB } from './domain/dates';
import { isPositionExpired, sortPositionsFEFO, type StockCardSummary } from './domain/fefo';
import { formatQty } from './domain/qty';
import { parseLocationToRackSlot } from './domain/rackMap';
import { canWrite, generateIdempotencyKey, isActivePRStatus } from './domain/validation';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { useTheme } from './hooks/useTheme';
import { buildAppUrl, parseAppUrl } from './utils/urlRoute';
import { buildPrintPdfTitle } from './utils/printTitle';
import { downloadRackLabelsPdf, downloadSkuLabelsPdf } from './utils/labelPdfExport';
import { downloadRackListsPdf } from './utils/rackListPdfExport';
import { playToastFeedback } from './utils/soundFeedback';
import { authService, AuthServiceError } from './services/authService';
import { backupService } from './services/backupService';
import { exportInventoryRecordExcel } from './services/inventoryExcelExport';
import { dataService, TRANSACTIONS_PAGE_SIZE } from './services/dataService';
import type { DashboardSummary } from './services/mappers';
import { mediaService } from './services/mediaService';
import {
  cacheWarehouseSnapshot,
  clearOfflineProfile,
  clearUserCache,
  deleteOutboxItem,
  getOutboxItems,
  isLogoutPending,
  loadCachedWarehouseSnapshot,
  loadOfflineProfile,
  putOutboxItem,
  saveOfflineProfile,
  setLogoutPending,
} from './services/offlineStore';
import { writeService, WriteRpcError } from './services/writeService';
import type {
  AppNotification,
  AppRoute,
  AuthUser,
  InventoryItem,
  InventoryTransaction,
  PrintDocument,
  PurchaseRequest,
  PurchaseRequestStatus,
  StockCardTemplate,
  SyncQueueItem,
  TransactionType,
  WarehouseDatabase,
  WarehouseLocation,
  WarehouseSettings,
} from './types/inventory';
import { AppShell } from './components/layout/AppShell';
import {
  handleOverlayPopState,
  notifyRoutePushed,
  notifyRouteQueryUpdated,
  resetOverlayHistory,
} from './utils/backHistory';
import { ItemDetailDrawer } from './components/modals/ItemDetailDrawer';
import {
  ItemFormModal,
  type PendingPhotoUpload,
} from './components/modals/ItemFormModal';
import { AiInvoiceAssistantPanel } from './components/modals/AiInvoiceAssistantPanel';
import { AiItemFinderModal } from './components/modals/AiItemFinderModal';
import { BulkTransferModal } from './components/modals/BulkTransferModal';
import { ImportExcelModal } from './components/modals/ImportExcelModal';
import type {
  BulkLocationProgress,
  BulkLocationResult,
} from './components/modals/BulkLocationModal';
import { OfflineQueueDrawer } from './components/modals/OfflineQueueDrawer';
import {
  TransactionModal,
  type ReceiptAttachment,
  type TxModalMode,
} from './components/modals/TransactionModal';
import { PrintRoot } from './components/print/PrintRoot';
import { AppLoadingSkeleton } from './components/ui/AppLoadingSkeleton';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { ConfirmModal, Modal } from './components/ui/Modal';
import { RackCode } from './components/ui/RackCode';
import { ToastContainer, type ToastMessage } from './components/ui/Toast';
import { AuthView } from './views/AuthView';

const CameraScannerModal = lazy(() =>
  import('./components/modals/CameraScannerModal').then((m) => ({
    default: m.CameraScannerModal,
  }))
);
const DashboardView = lazy(() =>
  import('./views/DashboardView').then((m) => ({ default: m.DashboardView }))
);
const InventoryView = lazy(() =>
  import('./views/InventoryView').then((m) => ({ default: m.InventoryView }))
);
const LabelsPrintView = lazy(() =>
  import('./views/LabelsPrintView').then((m) => ({ default: m.LabelsPrintView }))
);
const RackMapView = lazy(() =>
  import('./views/RackMapView').then((m) => ({ default: m.RackMapView }))
);
const OpnameView = lazy(() =>
  import('./views/OpnameView').then((m) => ({ default: m.OpnameView }))
);
const ReorderPRView = lazy(() =>
  import('./views/ReorderPRView').then((m) => ({ default: m.ReorderPRView }))
);
const SettingsView = lazy(() =>
  import('./views/SettingsView').then((m) => ({ default: m.SettingsView }))
);
const StockCardView = lazy(() =>
  import('./views/StockCardView').then((m) => ({ default: m.StockCardView }))
);
const TransactionsView = lazy(() =>
  import('./views/TransactionsView').then((m) => ({ default: m.TransactionsView }))
);

function StokCekApp() {
  const isOnline = useOnlineStatus();
  const { theme, toggleTheme } = useTheme();

  // Auth & boot state
  const [bootLoading, setBootLoading] = useState(true);
  const [bootSlow, setBootSlow] = useState(false);
  const [bootError, setBootError] = useState<string | null>(null);
  const [allowDemoReset, setAllowDemoReset] = useState(false);
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [db, setDb] = useState<WarehouseDatabase | null>(null);
  const [dataLoading, setDataLoading] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(() => {
    try {
      return window.localStorage.getItem('stokcek_last_synced_at');
    } catch {
      return null;
    }
  });
  const [qaDemoActive, setQaDemoActive] = useState(false);
  const qaDemoDbRef = useRef<WarehouseDatabase | null>(null);
  const qaDemoModRef = useRef<typeof QaDemoModule | null>(null);

  // Initial URL parse (preserves deep link across auth redirect)
  const initialUrlRef = useRef(parseAppUrl());
  const isPopStateRef = useRef(false);

  // Fase 3 Supabase read state (paginated transactions & RPC summaries)
  const [dashboardSummary, setDashboardSummary] = useState<DashboardSummary | null>(null);
  const [readRpcMissing, setReadRpcMissing] = useState(false);
  const [rpcBannerDismissed, setRpcBannerDismissed] = useState(false);

  const [txRows, setTxRows] = useState<InventoryTransaction[]>([]);
  const [txPage, setTxPage] = useState(() => initialUrlRef.current.txPage ?? 1);
  const [txTotalCount, setTxTotalCount] = useState(0);
  const [txFilter, setTxFilter] = useState<'all' | TransactionType>(
    () => initialUrlRef.current.txType ?? 'all'
  );
  const [txSearch, setTxSearch] = useState(() =>
    initialUrlRef.current.route === 'transactions' ? initialUrlRef.current.search ?? '' : ''
  );
  const [txDateFrom, setTxDateFrom] = useState('');
  const [txDateTo, setTxDateTo] = useState('');
  const [txDept, setTxDept] = useState('');
  const [txLoading, setTxLoading] = useState(false);

  const [stockCardSummary, setStockCardSummary] = useState<StockCardSummary | null>(null);
  const [stockCardSummaryKey, setStockCardSummaryKey] = useState<string | null>(null);
  const [stockCardBatchSummaries, setStockCardBatchSummaries] = useState<Record<
    string,
    StockCardSummary
  > | null>(null);
  const [stockCardBatchPrinting, setStockCardBatchPrinting] = useState<{
    done: number;
    total: number;
  } | null>(null);
  const [stockCardLoading, setStockCardLoading] = useState(false);
  const [stockCardError, setStockCardError] = useState<string | null>(null);
  const stockCardReqSeqRef = useRef(0);
  const stockCardBatchBusyRef = useRef(false);
  const txReqSeqRef = useRef(0);
  const refreshSeqRef = useRef(0);
  const writeVersionRef = useRef(0);
  const fullLoadInFlightRef = useRef(false);
  const fullLoadNeedsRerunRef = useRef(false);
  const activeFullLoadsWithSpinnerRef = useRef(0);
  const partialQueueRef = useRef<Promise<void>>(Promise.resolve());
  const bootSeqRef = useRef(0);
  const inFlightKeysRef = useRef<Set<string>>(new Set());
  const inFlightOpsRef = useRef<Set<string>>(new Set());
  const txPageRef = useRef(1);
  const txFilterRef = useRef<'all' | TransactionType>('all');
  const txSearchRef = useRef('');
  const txDateFromRef = useRef('');
  const txDateToRef = useRef('');
  const txDeptRef = useRef('');
  txPageRef.current = txPage;
  txFilterRef.current = txFilter;
  txSearchRef.current = txSearch;
  txDateFromRef.current = txDateFrom;
  txDateToRef.current = txDateTo;
  txDeptRef.current = txDept;

  // Navigation & UI state (hydrated from URL for bookmarking & refresh)
  const [route, setRoute] = useState<AppRoute>(() => initialUrlRef.current.route);
  const [globalSearch, setGlobalSearch] = useState(() =>
    initialUrlRef.current.route === 'inventory' ? initialUrlRef.current.search ?? '' : ''
  );
  const [inventoryStatusPreset, setInventoryStatusPreset] = useState<'all' | 'low' | 'out' | 'fefo'>(
    () => initialUrlRef.current.inventoryStatus ?? 'all'
  );
  const [stockCardItemId, setStockCardItemId] = useState<string | undefined>(() =>
    initialUrlRef.current.route === 'stock-card' ? initialUrlRef.current.itemId : undefined
  );
  const [labelsItemId, setLabelsItemId] = useState<string | undefined>(() =>
    initialUrlRef.current.route === 'labels' ? initialUrlRef.current.itemId : undefined
  );
  const [labelsInitialTab, setLabelsInitialTab] = useState<'sku' | 'rack'>('sku');
  const [labelsLocationCodes, setLabelsLocationCodes] = useState<string[] | undefined>(undefined);
  const [rackMapItemId, setRackMapItemId] = useState<string | undefined>(() =>
    initialUrlRef.current.route === 'rack-map' ? initialUrlRef.current.itemId : undefined
  );
  const [rackMapLocationCode, setRackMapLocationCode] = useState<string | undefined>(() =>
    initialUrlRef.current.route === 'rack-map' ? initialUrlRef.current.locationCode : undefined
  );
  const [opnameInitialSessionId, setOpnameInitialSessionId] = useState<string | undefined>(
    undefined
  );

  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [itemFormOpen, setItemFormOpen] = useState(false);
  const [importExcelOpen, setImportExcelOpen] = useState(false);
  const [aiInvoiceOpen, setAiInvoiceOpen] = useState(false);
  const [aiFinderOpen, setAiFinderOpen] = useState(false);
  const [aiFinderInitialQuery, setAiFinderInitialQuery] = useState('');
  const [editingItem, setEditingItem] = useState<InventoryItem | null>(null);
  const [txModal, setTxModal] = useState<{
    open: boolean;
    mode: TxModalMode;
    outSubMode?: 'normal_fefo' | 'quarantine_scrap';
    itemId?: string;
    prId?: string;
    posId?: string;
    locationCode?: string;
    originLocationCodes?: string[];
    originLocationLabel?: string;
  }>({ open: false, mode: 'IN' });

  const [scannerOpen, setScannerOpen] = useState(false);
  const [scannerTarget, setScannerTarget] = useState<
    'global' | 'tx' | 'tx_dest' | 'bulk_transfer' | 'rack_map'
  >('global');
  const [txDestLocScanSignal, setTxDestLocScanSignal] = useState<{
    locationCode: string;
    seq: number;
  } | null>(null);
  const [rackMapLocScanSignal, setRackMapLocScanSignal] = useState<{
    locationCode: string;
    seq: number;
  } | null>(null);
  const [rackMapItemScanSignal, setRackMapItemScanSignal] = useState<{
    itemId: string;
    seq: number;
  } | null>(null);
  const [bulkTransferOpen, setBulkTransferOpen] = useState(false);
  const [bulkTransferConfig, setBulkTransferConfig] = useState<{
    fromLocation?: string;
    fromLocations?: string[];
    toLocation?: string;
  }>({});
  const [bulkTransferScanSignal, setBulkTransferScanSignal] = useState<{
    itemId: string;
    seq: number;
  } | null>(null);
  const [bulkTransferLocScanSignal, setBulkTransferLocScanSignal] = useState<{
    locationCode: string;
    seq: number;
  } | null>(null);
  const [scanResult, setScanResult] = useState<
    | { kind: 'item'; item: InventoryItem; rackHint?: string; posIdHint?: string }
    | { kind: 'rack'; location: WarehouseLocation }
    | { kind: 'unknown'; code: string }
    | null
  >(null);

  const [outboxItems, setOutboxItems] = useState<SyncQueueItem[]>([]);
  const [outboxOpen, setOutboxOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const syncingRef = useRef(false);
  const currentUserIdRef = useRef<string | null>(null);
  currentUserIdRef.current = currentUser?.id ?? null;
  const needsOnlineRevalidateRef = useRef(false);
  const prevOnlineRef = useRef(isOnline);
  const autoSyncedUserRef = useRef<string | null>(null);
  const dbRef = useRef<WarehouseDatabase | null>(null);
  dbRef.current = db;
  const dataLoadingRef = useRef(false);
  dataLoadingRef.current = dataLoading;
  const lastFullSyncedAtRef = useRef<number>(
    (() => {
      try {
        const saved = window.localStorage.getItem('stokcek_last_synced_at');
        const parsed = saved ? Date.parse(saved) : NaN;
        return Number.isFinite(parsed) ? parsed : 0;
      } catch {
        return 0;
      }
    })()
  );
  const resumeRefreshInFlightRef = useRef(false);

  const [readNotifIds, setReadNotifIds] = useState<Set<string>>(() => new Set());
  const [toggleActiveTarget, setToggleActiveTarget] = useState<InventoryItem | null>(null);
  const [printDoc, setPrintDoc] = useState<PrintDocument | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const pushToast = useCallback((type: ToastMessage['type'], message: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev, { id, type, message }]);
    playToastFeedback(type, message);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const applyServerDb = useCallback(
    (next: WarehouseDatabase, userIdOverride?: string) => {
      setDb(next);
      const uid = userIdOverride ?? currentUserIdRef.current;
      if (uid) {
        void cacheWarehouseSnapshot(uid, next);
      }
    },
    []
  );

  const refreshOutbox = useCallback(async (userIdOverride?: string) => {
    const uid = userIdOverride ?? currentUserIdRef.current;
    if (!uid) {
      setOutboxItems([]);
      return;
    }
    const list = await getOutboxItems(uid);
    setOutboxItems(list);
  }, []);

  const loadWarehouseData = useCallback(
    async (
      user: AuthUser,
      opts?: { preserveFilters?: boolean; quiet?: boolean; isBackgroundRevalidate?: boolean }
    ) => {
      if (qaDemoDbRef.current) return;
      const seq = ++refreshSeqRef.current;
      fullLoadNeedsRerunRef.current = false;
      fullLoadInFlightRef.current = true;
      const isQuiet = Boolean(opts?.quiet);
      if (!isQuiet) {
        activeFullLoadsWithSpinnerRef.current += 1;
        setDataLoading(true);
      }
      setDataError(null);
      try {
        let shouldRerun = true;
        let rerunsDone = 0;

        while (shouldRerun) {
          shouldRerun = false;
          const startWriteVersion = writeVersionRef.current;
          fullLoadNeedsRerunRef.current = false;
          try {
            const res = await dataService.fetchInitialWarehouseData(user);
            if (seq !== refreshSeqRef.current) return;
            if (
              writeVersionRef.current !== startWriteVersion ||
              fullLoadNeedsRerunRef.current
            ) {
              // A write finished while this full load was in flight:
              // discard this stale snapshot and rerun full load once.
              if (rerunsDone === 0) {
                rerunsDone += 1;
                shouldRerun = true;
                continue;
              }
              return;
            }
            applyServerDb(res.db, user.id);
            const userMovedTxFilters =
              opts?.isBackgroundRevalidate &&
              (txPageRef.current !== 1 ||
                txFilterRef.current !== 'all' ||
                txSearchRef.current !== '' ||
                txDateFromRef.current !== '' ||
                txDateToRef.current !== '' ||
                txDeptRef.current !== '');
            if (!opts?.preserveFilters && !userMovedTxFilters) {
              setTxRows(res.db.transactions);
              setTxPage(1);
              setTxTotalCount(res.txTotalCount);
              setTxFilter('all');
              setTxSearch('');
              setTxDateFrom('');
              setTxDateTo('');
              setTxDept('');
            }
            setDashboardSummary(res.dashboardSummary);
            setReadRpcMissing(res.readRpcMissing);
            setLastSyncedAt(res.syncedAt);
            const syncedMs = Date.parse(res.syncedAt);
            lastFullSyncedAtRef.current = Number.isFinite(syncedMs) ? syncedMs : Date.now();
            try {
              window.localStorage.setItem('stokcek_last_synced_at', res.syncedAt);
            } catch {
              // Ignore storage errors
            }
            if (!opts?.preserveFilters && !opts?.isBackgroundRevalidate) {
              setStockCardSummary(null);
              setStockCardError(null);
            }
          } catch (err) {
            if (seq !== refreshSeqRef.current) return;
            if (
              (writeVersionRef.current !== startWriteVersion ||
                fullLoadNeedsRerunRef.current) &&
              rerunsDone === 0
            ) {
              rerunsDone += 1;
              shouldRerun = true;
              continue;
            }
            if (opts?.quiet) {
              pushToast(
                'warning',
                'Data berhasil disimpan, namun tampilan belum sempat disegarkan. Muat ulang bila diperlukan.'
              );
              return;
            }
            if (opts?.isBackgroundRevalidate) {
              pushToast(
                'warning',
                'Menampilkan data tersimpan terakhir. Belum dapat menyegarkan dari server.'
              );
              return;
            }
            const cached = await loadCachedWarehouseSnapshot(user.id);
            if (seq !== refreshSeqRef.current) return;
            if (cached) {
              const safeCached = sanitizeSnapshotForRole(cached, user.role);
              setDb(safeCached);
              setTxRows(safeCached.transactions);
              setTxTotalCount(safeCached.transactions.length);
              setTxPage(1);
              pushToast('warning', 'Memuat snapshot offline terakhir dari perangkat.');
            } else {
              const msg =
                err instanceof Error
                  ? err.message
                  : 'Gagal memuat data inventaris gudang dari Supabase.';
              setDataError(msg);
              pushToast('error', msg);
            }
          }
        }
      } finally {
        if (seq === refreshSeqRef.current) {
          fullLoadInFlightRef.current = false;
          fullLoadNeedsRerunRef.current = false;
        }
        if (!isQuiet) {
          activeFullLoadsWithSpinnerRef.current = Math.max(
            0,
            activeFullLoadsWithSpinnerRef.current - 1
          );
          if (activeFullLoadsWithSpinnerRef.current === 0) {
            setDataLoading(false);
          }
        }
      }
    },
    [applyServerDb, pushToast]
  );

  const loadTransactionsPage = useCallback(
    async (
      page: number,
      typeFilter: 'all' | TransactionType,
      search: string,
      extra?: { dateFrom?: string; dateTo?: string; department?: string }
    ) => {
      const dateFrom = extra?.dateFrom ?? '';
      const dateTo = extra?.dateTo ?? '';
      const department = extra?.department ?? '';
      if (dateFrom && dateTo && dateFrom > dateTo) {
        return;
      }
      if (qaDemoDbRef.current && qaDemoModRef.current) {
        const res = qaDemoModRef.current.filterQaDemoTransactions(
          qaDemoDbRef.current.transactions,
          page,
          TRANSACTIONS_PAGE_SIZE,
          typeFilter,
          search,
          { dateFrom, dateTo, department }
        );
        setTxRows(res.rows);
        setTxPage(res.page);
        setTxTotalCount(res.totalCount);
        setTxLoading(false);
        return;
      }
      const seq = ++txReqSeqRef.current;
      setTxLoading(true);
      try {
        const res = await dataService.fetchTransactionsPage({
          page,
          pageSize: TRANSACTIONS_PAGE_SIZE,
          typeFilter,
          search,
          dateFrom,
          dateTo,
          department,
        });
        if (seq !== txReqSeqRef.current) return;
        setTxRows(res.rows);
        setTxPage(res.page);
        setTxTotalCount(res.totalCount);
      } catch (err) {
        if (seq !== txReqSeqRef.current) return;
        pushToast(
          'error',
          err instanceof Error ? err.message : 'Gagal memuat halaman riwayat transaksi.'
        );
      } finally {
        if (seq === txReqSeqRef.current) {
          setTxLoading(false);
        }
      }
    },
    [pushToast]
  );

  const handleTxPageChange = useCallback(
    (nextPage: number) => {
      setTxPage(nextPage);
      void loadTransactionsPage(nextPage, txFilter, txSearch, {
        dateFrom: txDateFrom,
        dateTo: txDateTo,
        department: txDept,
      });
    },
    [loadTransactionsPage, txFilter, txSearch, txDateFrom, txDateTo, txDept]
  );

  const handleTxFilterChange = useCallback(
    (
      nextType: 'all' | TransactionType,
      nextSearch: string,
      extra?: { dateFrom?: string; dateTo?: string; department?: string }
    ) => {
      const nextFrom = extra?.dateFrom ?? txDateFromRef.current;
      const nextTo = extra?.dateTo ?? txDateToRef.current;
      const nextDept = extra?.department ?? txDeptRef.current;
      setTxFilter(nextType);
      setTxSearch(nextSearch);
      setTxDateFrom(nextFrom);
      setTxDateTo(nextTo);
      setTxDept(nextDept);
      setTxPage(1);
      void loadTransactionsPage(1, nextType, nextSearch, {
        dateFrom: nextFrom,
        dateTo: nextTo,
        department: nextDept,
      });
    },
    [loadTransactionsPage]
  );

  const handleStockCardQueryChange = useCallback(
    (itemId: string, startDate: string, endDate: string) => {
      const key = `${itemId}|${startDate}|${endDate}`;
      if (qaDemoDbRef.current && qaDemoModRef.current) {
        setStockCardError(null);
        setStockCardLoading(false);
        setStockCardSummary(
          qaDemoModRef.current.calculateQaDemoStockCard(
            qaDemoDbRef.current,
            itemId,
            startDate,
            endDate
          )
        );
        setStockCardSummaryKey(key);
        return;
      }
      const seq = ++stockCardReqSeqRef.current;
      setStockCardLoading(true);
      setStockCardError(null);
      void (async () => {
        try {
          const res = await dataService.fetchStockCard(itemId, startDate, endDate);
          if (seq !== stockCardReqSeqRef.current) return;
          if (res.rpcMissing) {
            setReadRpcMissing(true);
            setStockCardSummary(null);
            setStockCardSummaryKey(null);
          } else {
            setStockCardSummary(res.summary);
            setStockCardSummaryKey(res.summary ? key : null);
          }
        } catch (err) {
          if (seq !== stockCardReqSeqRef.current) return;
          setStockCardSummary(null);
          setStockCardSummaryKey(null);
          setStockCardError(
            err instanceof Error
              ? err.message
              : 'Gagal menghitung kartu stok dari Supabase.'
          );
        } finally {
          if (seq === stockCardReqSeqRef.current) {
            setStockCardLoading(false);
          }
        }
      })();
    },
    []
  );

  const handlePrintStockCardsBatch = useCallback(
    async (
      itemIds: string[],
      startDate: string,
      endDate: string,
      paperSize: 'A4' | 'A5',
      template: StockCardTemplate = 'bin-card'
    ) => {
      if (stockCardBatchBusyRef.current) return;
      const uniqueIds = Array.from(new Set(itemIds.filter(Boolean)));
      if (uniqueIds.length === 0) {
        pushToast('warning', 'Pilih minimal satu barang untuk mencetak kartu stok.');
        return;
      }
      if (!startDate || !endDate || startDate > endDate) {
        pushToast('warning', 'Rentang tanggal tidak valid.');
        return;
      }

      // Fast path: single item already loaded in preview state
      if (uniqueIds.length === 1) {
        const singleId = uniqueIds[0];
        const expectedKey = `${singleId}|${startDate}|${endDate}`;
        if (stockCardSummary && stockCardSummaryKey === expectedKey) {
          setStockCardBatchSummaries({ [singleId]: stockCardSummary });
          setPrintDoc({
            kind: 'stock-card',
            itemId: singleId,
            startDate,
            endDate,
            paperSize,
            template,
          });
          return;
        }
      }

      // QA Demo mode: compute all summaries synchronously from local synthetic dataset
      if (qaDemoDbRef.current && qaDemoModRef.current) {
        const map: Record<string, StockCardSummary> = {};
        for (const id of uniqueIds) {
          map[id] = qaDemoModRef.current.calculateQaDemoStockCard(
            qaDemoDbRef.current,
            id,
            startDate,
            endDate
          );
        }
        setStockCardBatchSummaries(map);
        setPrintDoc(
          uniqueIds.length === 1
            ? { kind: 'stock-card', itemId: uniqueIds[0], startDate, endDate, paperSize, template }
            : { kind: 'stock-cards', itemIds: uniqueIds, startDate, endDate, paperSize, template }
        );
        return;
      }

      // Live Supabase mode: fetch stock card summaries in bounded parallel batches
      stockCardBatchBusyRef.current = true;
      setStockCardBatchPrinting({ done: 0, total: uniqueIds.length });
      const map: Record<string, StockCardSummary> = {};
      const succeededIds: string[] = [];
      let failedCount = 0;
      let missingRpc = false;
      let done = 0;

      try {
        const CONCURRENCY = 5;
        for (let i = 0; i < uniqueIds.length; i += CONCURRENCY) {
          const chunk = uniqueIds.slice(i, i + CONCURRENCY);
          await Promise.all(
            chunk.map(async (id) => {
              try {
                const expectedKey = `${id}|${startDate}|${endDate}`;
                if (stockCardSummary && stockCardSummaryKey === expectedKey) {
                  map[id] = stockCardSummary;
                  succeededIds.push(id);
                  return;
                }
                const res = await dataService.fetchStockCard(id, startDate, endDate);
                if (res.rpcMissing) {
                  missingRpc = true;
                  succeededIds.push(id);
                } else if (res.summary) {
                  map[id] = res.summary;
                  succeededIds.push(id);
                } else {
                  failedCount++;
                }
              } catch {
                failedCount++;
              } finally {
                done += 1;
                setStockCardBatchPrinting({ done, total: uniqueIds.length });
              }
            })
          );
        }

        if (missingRpc) {
          setReadRpcMissing(true);
          pushToast(
            'warning',
            'RPC rpc_stock_card belum aktif; menggunakan transaksi yang sudah dimuat di layar.'
          );
        }

        if (succeededIds.length === 0) {
          pushToast('error', 'Gagal memuat data kartu stok dari server. Coba lagi.');
          return;
        }

        if (failedCount > 0) {
          pushToast(
            'warning',
            `${failedCount} kartu stok gagal dimuat dan dilewati. Mencetak ${succeededIds.length} kartu stok.`
          );
        }

        const orderedSucceeded = uniqueIds.filter((id) => succeededIds.includes(id));
        setStockCardBatchSummaries(map);
        setPrintDoc(
          orderedSucceeded.length === 1
            ? {
                kind: 'stock-card',
                itemId: orderedSucceeded[0],
                startDate,
                endDate,
                paperSize,
                template,
              }
            : {
                kind: 'stock-cards',
                itemIds: orderedSucceeded,
                startDate,
                endDate,
                paperSize,
                template,
              }
        );
      } finally {
        stockCardBatchBusyRef.current = false;
        setStockCardBatchPrinting(null);
      }
    },
    [pushToast, stockCardSummary, stockCardSummaryKey]
  );

  const handleAuthenticated = useCallback(
    async (user: AuthUser) => {
      qaDemoDbRef.current = null;
      setQaDemoActive(false);
      setLogoutPending(false);
      saveOfflineProfile(user);
      needsOnlineRevalidateRef.current = false;
      currentUserIdRef.current = user.id;
      setCurrentUser(user);
      setBootLoading(false);
      setRpcBannerDismissed(false);

      const [, cached] = await Promise.all([
        refreshOutbox(user.id),
        loadCachedWarehouseSnapshot(user.id),
      ]);
      if (currentUserIdRef.current !== user.id) return;

      if (cached) {
        const safeCached = sanitizeSnapshotForRole(cached, user.role);
        setDb(safeCached);
        setTxRows(safeCached.transactions);
        setTxPage(1);
        setTxTotalCount(safeCached.transactions.length);
        setDataError(null);
      }

      void loadWarehouseData(user, { isBackgroundRevalidate: Boolean(cached) });
    },
    [loadWarehouseData, refreshOutbox]
  );

  const handleEnterQaDemo = useCallback(() => {
    void import('./data/qaDemo').then((mod) => {
      qaDemoModRef.current = mod;
      const demoDb = mod.createQaDemoDatabase();
      const demoUser = mod.createQaDemoUser();
      qaDemoDbRef.current = demoDb;
      setQaDemoActive(true);
      needsOnlineRevalidateRef.current = false;
      currentUserIdRef.current = demoUser.id;
      setCurrentUser(demoUser);
      setDb(demoDb);
      setDataError(null);
      setDataLoading(false);
      setDashboardSummary(null);
      setReadRpcMissing(false);
      setRpcBannerDismissed(true);
      setTxRows(demoDb.transactions.slice(0, TRANSACTIONS_PAGE_SIZE));
      setTxPage(1);
      setTxTotalCount(demoDb.transactions.length);
      setTxFilter('all');
      setTxSearch('');
      setStockCardSummary(null);
      setStockCardError(null);
      setOutboxItems([]);
      setRoute('dashboard');
      pushToast('info', 'Mode Demo QA aktif — data sintetis, baca saja, tanpa harga.');
    });
  }, [pushToast]);

  const tryOpenOfflineSession = useCallback(async (): Promise<boolean> => {
    if (isLogoutPending()) return false;
    const profile = loadOfflineProfile();
    if (!profile) return false;
    const cached = await loadCachedWarehouseSnapshot(profile.id);

    const offlineUser: AuthUser = {
      id: profile.id,
      username: '',
      displayName: profile.displayName,
      role: profile.role,
      isActive: true,
      createdAt: new Date(profile.savedAt).toISOString(),
      updatedAt: new Date(profile.savedAt).toISOString(),
    };
    currentUserIdRef.current = offlineUser.id;
    needsOnlineRevalidateRef.current = true;
    setCurrentUser(offlineUser);
    if (cached) {
      setDb(cached);
      setTxRows(cached.transactions);
      setTxTotalCount(cached.transactions.length);
      setTxPage(1);
    } else {
      setDataError('Mode offline aktif dan belum ada snapshot data tersimpan di perangkat ini.');
    }
    await refreshOutbox(offlineUser.id);
    pushToast(
      'warning',
      cached
        ? 'Mode offline — menampilkan snapshot terakhir dari perangkat.'
        : 'Mode offline — sesi profil lokal aktif (menunggu koneksi).'
    );
    return true;
  }, [pushToast, refreshOutbox]);

  const loadAuthStatus = useCallback(async () => {
    const seq = ++bootSeqRef.current;
    setBootLoading(true);
    setBootError(null);
    setAllowDemoReset(false);
    try {
      // 2a: If a previous offline logout is pending, finish sign-out first and NEVER auto-login
      if (isLogoutPending()) {
        clearOfflineProfile();
        try {
          await authService.signOut();
          setLogoutPending(false);
        } catch (err) {
          if (!(err instanceof AuthServiceError && err.isNetwork)) {
            setLogoutPending(false);
          }
        }
        if (seq !== bootSeqRef.current) return;
        currentUserIdRef.current = null;
        setCurrentUser(null);
        setDb(null);
        setDataError(null);
        setOutboxItems([]);
        return;
      }

      if (!authService.isConfigured()) {
        if (seq !== bootSeqRef.current) return;
        currentUserIdRef.current = null;
        setCurrentUser(null);
        setDb(null);
        setDataError(null);
        return;
      }

      try {
        const user = await authService.getSessionUser();
        if (seq !== bootSeqRef.current) return;
        if (user) {
          await handleAuthenticated(user);
        } else {
          clearOfflineProfile();
        }
      } catch (err) {
        if (seq !== bootSeqRef.current) return;
        if (err instanceof AuthServiceError && err.isNetwork) {
          const opened = await tryOpenOfflineSession();
          if (seq !== bootSeqRef.current) return;
          if (!opened) {
            setBootError(err.message);
          }
        } else {
          // Invalid, expired, or deactivated session — clear offline profile and stay on AuthView
          clearOfflineProfile();
        }
      }
    } catch (err) {
      if (seq !== bootSeqRef.current) return;
      if (err instanceof AuthServiceError && err.isNetwork) {
        const opened = await tryOpenOfflineSession();
        if (seq !== bootSeqRef.current) return;
        if (opened) return;
      }
      setBootError(
        err instanceof Error
          ? err.message
          : 'Gagal terhubung ke layanan autentikasi Supabase.'
      );
    } finally {
      if (seq === bootSeqRef.current) {
        setBootLoading(false);
      }
    }
  }, [handleAuthenticated, tryOpenOfflineSession]);

  // 2b: Run boot strictly once on mount
  useEffect(() => {
    void loadAuthStatus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // F-01: Offer recovery actions only when bootstrap or initial data fetch takes > 6 seconds
  useEffect(() => {
    const waiting = bootLoading || Boolean(currentUser && !db && !dataError);
    if (!waiting) {
      setBootSlow(false);
      return;
    }
    const timer = window.setTimeout(() => setBootSlow(true), 6_000);
    return () => window.clearTimeout(timer);
  }, [bootLoading, currentUser, db, dataError]);

  // F-04: Sync active route and key filters to browser URL (bookmarkable + Back/Forward)
  useEffect(() => {
    if (!currentUser || typeof window === 'undefined') return;
    if (isPopStateRef.current) {
      isPopStateRef.current = false;
      return;
    }
    const nextUrl = buildAppUrl({
      route,
      search: route === 'inventory' ? globalSearch : route === 'transactions' ? txSearch : undefined,
      inventoryStatus: route === 'inventory' ? inventoryStatusPreset : undefined,
      itemId:
        route === 'stock-card'
          ? stockCardItemId
          : route === 'labels'
            ? labelsItemId
            : route === 'rack-map'
              ? rackMapItemId
              : undefined,
      locationCode: route === 'rack-map' ? rackMapLocationCode : undefined,
      txType: route === 'transactions' ? txFilter : undefined,
      txPage: route === 'transactions' ? txPage : undefined,
    });
    const currentUrl = `${window.location.pathname}${window.location.search}`;
    if (currentUrl !== nextUrl) {
      const nextPath = nextUrl.split('?')[0];
      if (nextPath !== window.location.pathname) {
        window.history.pushState(null, '', nextUrl);
        notifyRoutePushed();
      } else {
        window.history.replaceState(window.history.state ?? null, '', nextUrl);
        notifyRouteQueryUpdated(nextUrl);
      }
    }
  }, [
    currentUser,
    route,
    globalSearch,
    inventoryStatusPreset,
    stockCardItemId,
    labelsItemId,
    rackMapItemId,
    rackMapLocationCode,
    txFilter,
    txSearch,
    txPage,
  ]);

  // F-04: Handle browser/mobile Back/Forward buttons (close topmost open overlay first)
  useEffect(() => {
    const handlePopState = () => {
      if (handleOverlayPopState()) return;
      const parsed = parseAppUrl();
      isPopStateRef.current = true;
      setRoute(parsed.route);
      if (parsed.route === 'inventory') {
        setGlobalSearch(parsed.search ?? '');
        setInventoryStatusPreset(parsed.inventoryStatus ?? 'all');
      } else if (parsed.route === 'transactions') {
        setTxSearch(parsed.search ?? '');
        setTxFilter(parsed.txType ?? 'all');
        setTxPage(parsed.txPage ?? 1);
      } else if (parsed.route === 'stock-card') {
        setStockCardItemId(parsed.itemId);
      } else if (parsed.route === 'labels') {
        setLabelsItemId(parsed.itemId);
      } else if (parsed.route === 'rack-map') {
        setRackMapItemId(parsed.itemId);
        setRackMapLocationCode(parsed.locationCode);
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const handleLogout = useCallback(async () => {
    if (qaDemoDbRef.current) {
      qaDemoDbRef.current = null;
      setQaDemoActive(false);
      currentUserIdRef.current = null;
      setCurrentUser(null);
      setDb(null);
      setDataError(null);
      setDashboardSummary(null);
      setReadRpcMissing(false);
      setTxRows([]);
      setTxPage(1);
      setTxTotalCount(0);
      setTxFilter('all');
      setTxSearch('');
      setStockCardSummary(null);
      setStockCardError(null);
      setOutboxItems([]);
      setSelectedItemId(null);
      setItemFormOpen(false);
      setTxModal({ open: false, mode: 'IN' });
      setOutboxOpen(false);
      setRoute('dashboard');
      setGlobalSearch('');
      setReadNotifIds(new Set());
      resetOverlayHistory();
      if (typeof window !== 'undefined' && window.history.state) {
        window.history.replaceState(null, '', window.location.href);
      }
      return;
    }

    bootSeqRef.current++;
    refreshSeqRef.current++;
    fullLoadInFlightRef.current = false;
    fullLoadNeedsRerunRef.current = false;
    const prevUid = currentUserIdRef.current;
    try {
      await authService.signOut();
      setLogoutPending(false);
    } catch (err) {
      if (err instanceof AuthServiceError && err.isNetwork) {
        setLogoutPending(true);
      } else {
        setLogoutPending(false);
      }
    }
    clearOfflineProfile();
    needsOnlineRevalidateRef.current = false;
    if (prevUid) {
      await clearUserCache(prevUid);
    }
    try {
      window.localStorage.removeItem('stokcek_last_synced_at');
    } catch {
      // Ignore storage errors
    }
    setLastSyncedAt(null);
    setBootLoading(false);
    setBootSlow(false);
    setBootError(null);
    currentUserIdRef.current = null;
    setCurrentUser(null);
    setDb(null);
    setDataError(null);
    setDashboardSummary(null);
    setReadRpcMissing(false);
    setTxRows([]);
    setTxPage(1);
    setTxTotalCount(0);
    setTxFilter('all');
    setTxSearch('');
    setTxDateFrom('');
    setTxDateTo('');
    setTxDept('');
    setStockCardSummary(null);
    setStockCardError(null);
    setOutboxItems([]);
    setSelectedItemId(null);
    setItemFormOpen(false);
    setTxModal({ open: false, mode: 'IN' });
    setOutboxOpen(false);
    setRoute('dashboard');
    setGlobalSearch('');
    setReadNotifIds(new Set());
    resetOverlayHistory();
    if (typeof window !== 'undefined' && (window.location.pathname !== '/' || window.history.state)) {
      window.history.replaceState(null, '', '/');
    }
  }, []);

  const currentUserRef = useRef<AuthUser | null>(null);
  currentUserRef.current = currentUser;

  const refreshAfterWrite = useCallback(
    async (userOverride?: AuthUser | null) => {
      const targetUser = userOverride ?? currentUserRef.current;
      if (!targetUser) return;
      const hasCustomTxView =
        txPageRef.current !== 1 ||
        txFilterRef.current !== 'all' ||
        txSearchRef.current !== '' ||
        txDateFromRef.current !== '' ||
        txDateToRef.current !== '' ||
        txDeptRef.current !== '';
      await Promise.all([
        loadWarehouseData(targetUser, { quiet: true, preserveFilters: hasCustomTxView }),
        hasCustomTxView
          ? loadTransactionsPage(
              txPageRef.current,
              txFilterRef.current,
              txSearchRef.current,
              {
                dateFrom: txDateFromRef.current,
                dateTo: txDateToRef.current,
                department: txDeptRef.current,
              }
            )
          : Promise.resolve(),
      ]);
    },
    [loadTransactionsPage, loadWarehouseData]
  );

  const refreshPartialAfterWrite = useCallback(
    async (
      target: { itemIds: string[]; prIds?: string[]; includeLastInAt?: boolean },
      userOverride?: AuthUser | null
    ) => {
      const targetUser = userOverride ?? currentUserRef.current;
      if (!targetUser || qaDemoDbRef.current) return;

      // Mark this completed write immediately so any in-flight full load discards
      // its stale snapshot and reloads once more.
      writeVersionRef.current += 1;
      if (fullLoadInFlightRef.current) {
        fullLoadNeedsRerunRef.current = true;
      }

      const uniqueItemIds = Array.from(
        new Set(target.itemIds.map((id) => id.trim()).filter(Boolean))
      );
      if (!dbRef.current || uniqueItemIds.length === 0) {
        await refreshAfterWrite(targetUser);
        return;
      }

      const runPartial = async () => {
        if (qaDemoDbRef.current) return;
        const activeUser = currentUserRef.current;
        if (!activeUser || activeUser.id !== targetUser.id) return;
        const currentDb = dbRef.current;
        if (!currentDb) {
          await refreshAfterWrite(targetUser);
          return;
        }

        const fullSeqAtStart = refreshSeqRef.current;
        const txSeqAtStart = txReqSeqRef.current;
        const hasCustomTxView =
          txPageRef.current !== 1 ||
          txFilterRef.current !== 'all' ||
          txSearchRef.current !== '' ||
          txDateFromRef.current !== '' ||
          txDateToRef.current !== '' ||
          txDeptRef.current !== '';

        try {
          const res = await dataService.fetchPartialWarehouseUpdate({
            user: targetUser,
            itemIds: uniqueItemIds,
            prIds: target.prIds,
            warnDays: currentDb.settings.expiryWarnDays,
            cautionDays: currentDb.settings.expiryCautionDays,
            includeLastInAt: target.includeLastInAt,
            txParams: {
              page: txPageRef.current,
              pageSize: TRANSACTIONS_PAGE_SIZE,
              typeFilter: txFilterRef.current,
              search: txSearchRef.current,
              dateFrom: txDateFromRef.current,
              dateTo: txDateToRef.current,
              department: txDeptRef.current,
            },
          });
          if (fullSeqAtStart !== refreshSeqRef.current) return;
          const canApplyTx = txSeqAtStart === txReqSeqRef.current;
          setDb((prev) => {
            if (!prev) return prev;
            const next = dataService.mergePartialWarehouseUpdate(prev, res, {
              updateDefaultTransactions: canApplyTx && !hasCustomTxView,
            });
            void cacheWarehouseSnapshot(targetUser.id, next);
            return next;
          });
          if (canApplyTx) {
            setTxRows(res.txPage.rows);
            setTxPage(res.txPage.page);
            setTxTotalCount(res.txPage.totalCount);
          }
          setDashboardSummary(res.dashboardSummary);
          setReadRpcMissing(res.readRpcMissing);
        } catch {
          if (fullSeqAtStart !== refreshSeqRef.current) return;
          // Partial refresh failed -> fall back to full warehouse reload
          await refreshAfterWrite(targetUser);
        }
      };

      const queued = partialQueueRef.current.then(runPartial, runPartial);
      partialQueueRef.current = queued.catch(() => undefined);
      await queued;
    },
    [refreshAfterWrite]
  );

  // Flush offline outbox FIFO against Supabase Fase 4 write RPCs (same idempotencyKey on retry)
  const syncOutbox = useCallback(
    async (silent = false) => {
      if (qaDemoDbRef.current) return;
      const uid = currentUserIdRef.current;
      const activeUser = currentUserRef.current;
      if (!uid || !activeUser || syncingRef.current) return;
      const queue = await getOutboxItems(uid);
      const pending = queue.filter((q) => q.status !== 'conflict');
      if (pending.length === 0) {
        setOutboxItems(queue);
        return;
      }

      syncingRef.current = true;
      setSyncing(true);
      let syncedCount = 0;
      let conflictCount = 0;

      try {
        for (const entry of pending) {
          const markSyncing: SyncQueueItem = { ...entry, status: 'syncing' };
          await putOutboxItem(markSyncing);
          setOutboxItems((prev) =>
            prev.map((x) => (x.idempotencyKey === entry.idempotencyKey ? markSyncing : x))
          );

          try {
            if (entry.kind === 'receive') {
              const recvRes = await writeService.receiveStock({
                ...(entry.payload as Parameters<typeof writeService.receiveStock>[0]),
                idempotencyKey: entry.idempotencyKey,
              });
              if (!recvRes.duplicate && entry.receiptBlob) {
                try {
                  await mediaService.uploadReceiptPhoto(
                    recvRes.txId,
                    entry.receiptBlob,
                    entry.receiptMime || 'image/webp'
                  );
                } catch (mediaErr) {
                  pushToast(
                    'warning',
                    `Transaksi ${entry.label} tersinkron, namun foto surat jalan gagal diunggah: ${
                      mediaErr instanceof Error ? mediaErr.message : 'kesalahan jaringan.'
                    }`
                  );
                }
              }
            } else if (entry.kind === 'issue') {
              await writeService.issueStock({
                ...(entry.payload as Parameters<typeof writeService.issueStock>[0]),
                idempotencyKey: entry.idempotencyKey,
              });
            } else if (entry.kind === 'transfer') {
              await writeService.transferStock({
                ...(entry.payload as Parameters<typeof writeService.transferStock>[0]),
                idempotencyKey: entry.idempotencyKey,
              });
            } else {
              const qp = entry.payload as {
                posId: string;
                target: 'active' | 'quarantine';
                reason: string;
              };
              await writeService.toggleQuarantine({
                idempotencyKey: entry.idempotencyKey,
                posId: qp.posId,
                target: qp.target,
                reason: qp.reason,
              });
            }
            await deleteOutboxItem(entry.idempotencyKey);
            syncedCount++;
          } catch (err) {
            if (err instanceof WriteRpcError && err.isNetwork) {
              const backToPending: SyncQueueItem = {
                ...entry,
                status: 'pending',
                errorMessage: 'Koneksi kembali terputus. Akan dicoba lagi saat online.',
              };
              await putOutboxItem(backToPending);
              break;
            }
            const conflictItem: SyncQueueItem = {
              ...entry,
              status: 'conflict',
              errorMessage:
                err instanceof Error ? err.message : 'Konflik validasi di server.',
            };
            await putOutboxItem(conflictItem);
            conflictCount++;
          }
        }

        if (syncedCount > 0) {
          await refreshAfterWrite(activeUser);
        }
        await refreshOutbox(uid);

        if (!silent || syncedCount > 0 || conflictCount > 0) {
          if (conflictCount > 0) {
            pushToast(
              'warning',
              `${syncedCount} transaksi tersinkron, ${conflictCount} ditandai Perlu Tinjau.`
            );
          } else if (syncedCount > 0) {
            pushToast('success', `${syncedCount} transaksi offline berhasil disinkronkan.`);
          }
        }
      } finally {
        syncingRef.current = false;
        setSyncing(false);
      }
    },
    [pushToast, refreshAfterWrite, refreshOutbox]
  );

  // Revalidate session, reload reads, & flush offline outbox on login or offline -> online transition
  useEffect(() => {
    const wasOnline = prevOnlineRef.current;
    prevOnlineRef.current = isOnline;

    if (!currentUser || qaDemoActive) {
      autoSyncedUserRef.current = null;
      return;
    }
    if (!isOnline) return;

    const justLoggedIn = autoSyncedUserRef.current !== currentUser.id;
    const justReconnected = !wasOnline && isOnline;
    if (!justLoggedIn && !justReconnected) return;

    autoSyncedUserRef.current = currentUser.id;

    if (needsOnlineRevalidateRef.current) {
      void (async () => {
        try {
          const liveUser = await authService.getSessionUser();
          if (!liveUser) {
            clearOfflineProfile();
            pushToast('warning', 'Sesi login Anda berakhir. Silakan masuk kembali.');
            void handleLogout();
            return;
          }
          saveOfflineProfile(liveUser);
          needsOnlineRevalidateRef.current = false;
          currentUserIdRef.current = liveUser.id;
          currentUserRef.current = liveUser;
          setCurrentUser(liveUser);
          await loadWarehouseData(liveUser);
          await syncOutbox(true);
        } catch (err) {
          if (err instanceof AuthServiceError && (err.status === 401 || err.status === 403)) {
            clearOfflineProfile();
            pushToast('warning', err.message || 'Sesi login Anda berakhir. Silakan masuk kembali.');
            void handleLogout();
          }
        }
      })();
      return;
    }

    if (db) {
      void syncOutbox(true);
    }
  }, [currentUser, db, handleLogout, isOnline, loadWarehouseData, pushToast, qaDemoActive, syncOutbox]);

  // Full reload when app becomes active again and last full sync is older than 5 minutes
  useEffect(() => {
    const STALE_MS = 5 * 60 * 1000;
    const maybeFullReload = () => {
      if (document.visibilityState !== 'visible') return;
      const activeUser = currentUserRef.current;
      if (
        !activeUser ||
        qaDemoDbRef.current ||
        !isOnline ||
        !dbRef.current ||
        dataLoadingRef.current ||
        syncingRef.current ||
        resumeRefreshInFlightRef.current
      ) {
        return;
      }
      if (lastFullSyncedAtRef.current > 0 && Date.now() - lastFullSyncedAtRef.current <= STALE_MS) {
        return;
      }
      resumeRefreshInFlightRef.current = true;
      void refreshAfterWrite(activeUser).finally(() => {
        resumeRefreshInFlightRef.current = false;
      });
    };
    document.addEventListener('visibilitychange', maybeFullReload);
    window.addEventListener('focus', maybeFullReload);
    return () => {
      document.removeEventListener('visibilitychange', maybeFullReload);
      window.removeEventListener('focus', maybeFullReload);
    };
  }, [isOnline, refreshAfterWrite]);

  const printDbRef = useRef<WarehouseDatabase | null>(db);
  const originalTitleRef = useRef<string | null>(null);
  useEffect(() => {
    printDbRef.current = db;
  }, [db]);

  // Trigger window.print cleanly once PrintRoot commits, setting document.title so Save as PDF matches the printed code
  useEffect(() => {
    if (!printDoc) return;
    if (originalTitleRef.current === null) {
      originalTitleRef.current = document.title;
    }
    const nextTitle = buildPrintPdfTitle(printDoc, printDbRef.current);
    document.title = nextTitle;

    const restoreTitle = () => {
      if (originalTitleRef.current !== null) {
        document.title = originalTitleRef.current;
        originalTitleRef.current = null;
      }
    };
    window.addEventListener('afterprint', restoreTitle, { once: true });

    let timer: number | undefined;
    const frame = window.requestAnimationFrame(() => {
      timer = window.setTimeout(() => {
        document.title = nextTitle;
        window.print();
      }, 120);
    });
    return () => {
      window.cancelAnimationFrame(frame);
      if (timer !== undefined) window.clearTimeout(timer);
      window.removeEventListener('afterprint', restoreTitle);
    };
  }, [printDoc]);

  const isAdmin = currentUser?.role === 'admin';
  const canEdit = currentUser ? canWrite(currentUser.role) : false;

  const effectiveSettings = useMemo<WarehouseSettings | null>(() => {
    if (!db || !currentUser) return null;
    return {
      ...db.settings,
      activeRole: currentUser.role,
      activeOperatorName: currentUser.displayName,
    };
  }, [db, currentUser]);

  const selectedItem = useMemo(
    () => db?.items.find((i) => i.id === selectedItemId) ?? null,
    [db?.items, selectedItemId]
  );

  const reorderAlertCount = useMemo(
    () =>
      db ? db.items.filter((i) => i.isActive && i.currentStock <= i.reorderPoint).length : 0,
    [db]
  );

  const activeOpnameCount = useMemo(
    () =>
      db
        ? db.stockCounts.filter((s) => s.status === 'in_progress' || s.status === 'draft').length
        : 0,
    [db]
  );

  const conflictCount = useMemo(
    () => outboxItems.filter((q) => q.status === 'conflict').length,
    [outboxItems]
  );

  const notifications = useMemo<AppNotification[]>(() => {
    if (!db) return [];
    const list: AppNotification[] = [];
    const today = getTodayWIB();
    const nowIso = new Date().toISOString();

    for (const q of outboxItems) {
      if (q.status === 'conflict') {
        list.push({
          id: `sync-conflict:${q.idempotencyKey}`,
          severity: 'critical',
          kind: 'sync_conflict',
          title: 'Sinkronisasi Perlu Tinjau',
          message: `${q.label} — ${q.errorMessage || 'Periksa stok di server.'}`,
          createdAt: q.createdAt,
        });
      }
    }

    for (const it of db.items) {
      if (!it.isActive) continue;
      if (it.currentStock <= 0) {
        list.push({
          id: `out:${it.id}`,
          severity: 'critical',
          kind: 'out_of_stock',
          title: `Stok Habis · ${it.sku}`,
          message: `${it.name} berada pada saldo 0 ${it.unit}.`,
          itemId: it.id,
          createdAt: it.updatedAt || nowIso,
        });
      } else if (it.currentStock <= it.reorderPoint) {
        list.push({
          id: `low:${it.id}`,
          severity: 'warning',
          kind: 'low_stock',
          title: `Di Bawah ROP · ${it.sku}`,
          message: `${it.name} tersisa ${formatQty(it.currentStock, it.unit)} (ROP ${formatQty(it.reorderPoint)}).`,
          itemId: it.id,
          createdAt: it.updatedAt || nowIso,
        });
      }
    }

    const itemMap = new Map(db.items.map((i) => [i.id, i]));
    for (const b of db.batches) {
      if (b.status !== 'active' || b.quantity <= 0 || !b.expiryDate) continue;
      const exp = classifyExpiry(
        b.expiryDate,
        db.settings.expiryWarnDays,
        db.settings.expiryCautionDays,
        today
      );
      const it = itemMap.get(b.itemId);
      if (!it) continue;
      if (exp.status === 'expired') {
        list.push({
          id: `exp:${b.id}`,
          severity: 'critical',
          kind: 'expired',
          title: `Batch Kedaluwarsa · ${b.lotNumber}`,
          message: `${it.sku} (${it.name}) melewati tanggal ${b.expiryDate}.`,
          itemId: it.id,
          createdAt: b.updatedAt || nowIso,
        });
      } else if (exp.status === 'critical') {
        list.push({
          id: `expsoon:${b.id}`,
          severity: 'warning',
          kind: 'expiring_soon',
          title: `Segera Kedaluwarsa · ${b.lotNumber}`,
          message: `${it.sku} kedaluwarsa dalam ${exp.daysLeft ?? 0} hari (${b.expiryDate}).`,
          itemId: it.id,
          createdAt: b.updatedAt || nowIso,
        });
      }
    }

    return list.slice(0, 40);
  }, [db, outboxItems]);

  const handleSelectNotification = (notif: AppNotification) => {
    setReadNotifIds((prev) => new Set(prev).add(notif.id));
    if (notif.kind === 'sync_conflict') {
      setOutboxOpen(true);
    } else if (notif.itemId) {
      setSelectedItemId(notif.itemId);
    } else if (notif.route) {
      setRoute(notif.route);
    }
  };

  // --- Camera Scan Handler ---
  const handleBarcodeDetected = (rawCode: string) => {
    setScannerOpen(false);
    const code = rawCode.trim().toUpperCase();
    if (!code || !db) return;

    if (scannerTarget === 'rack_map' && route === 'rack-map') {
      const locMatch = db.locations.find((l) => l.code.toUpperCase() === code);
      const slotMatch = parseLocationToRackSlot(code);
      if (locMatch || slotMatch) {
        const chosenCode = locMatch?.code ?? slotMatch!.rawCode;
        setRackMapItemId(undefined);
        setRackMapLocationCode(chosenCode);
        setRackMapLocScanSignal((prev) => ({
          locationCode: chosenCode,
          seq: (prev?.seq ?? 0) + 1,
        }));
        pushToast('success', `Menuju lokasi ${chosenCode} di peta rak.`);
        return;
      }
      const itemMatch = db.items.find((i) => i.sku.toUpperCase() === code);
      if (itemMatch) {
        setRackMapLocationCode(undefined);
        setRackMapItemId(itemMatch.id);
        setRackMapItemScanSignal((prev) => ({
          itemId: itemMatch.id,
          seq: (prev?.seq ?? 0) + 1,
        }));
        pushToast('success', `Menyorot barang ${itemMatch.sku} di peta rak.`);
        return;
      }
      pushToast('warning', `Kode "${code}" tidak cocok dengan lokasi rak atau SKU barang.`);
      return;
    }

    if (scannerTarget === 'tx_dest' && txModal.open) {
      let resolvedLoc = db.locations.find((l) => l.code.trim().toUpperCase() === code);
      if (!resolvedLoc) {
        const slotMatch = parseLocationToRackSlot(code);
        if (slotMatch) {
          const canon = slotMatch.canonicalCode.toUpperCase();
          const canonMatches = db.locations.filter((l) => {
            const locUpper = l.code.trim().toUpperCase();
            if (locUpper === canon) return true;
            return parseLocationToRackSlot(locUpper)?.canonicalCode.toUpperCase() === canon;
          });
          if (canonMatches.length === 1) {
            resolvedLoc = canonMatches[0];
          }
        }
      }
      if (resolvedLoc) {
        setTxDestLocScanSignal((prev) => ({
          locationCode: resolvedLoc.code,
          seq: (prev?.seq ?? 0) + 1,
        }));
      } else {
        pushToast('warning', `Kode "${code}" tidak cocok dengan lokasi rak terdaftar.`);
      }
      return;
    }

    const matchedItem = db.items.find((i) => i.sku.toUpperCase() === code);
    if (matchedItem) {
      if (scannerTarget === 'tx' && txModal.open) {
        setTxModal((prev) => ({ ...prev, itemId: matchedItem.id }));
        pushToast('success', `Barang dipilih: ${matchedItem.sku} — ${matchedItem.name}`);
      } else if (scannerTarget === 'bulk_transfer' && bulkTransferOpen) {
        setBulkTransferScanSignal((prev) => ({
          itemId: matchedItem.id,
          seq: (prev?.seq ?? 0) + 1,
        }));
      } else {
        setScanResult({ kind: 'item', item: matchedItem });
      }
      return;
    }

    if (scannerTarget === 'tx' && txModal.open) {
      pushToast('warning', `Kode "${code}" tidak cocok dengan SKU barang.`);
      return;
    }

    const matchedLoc = db.locations.find((l) => l.code.toUpperCase() === code);
    if (scannerTarget === 'bulk_transfer' && bulkTransferOpen) {
      if (matchedLoc) {
        setBulkTransferLocScanSignal((prev) => ({
          locationCode: matchedLoc.code,
          seq: (prev?.seq ?? 0) + 1,
        }));
      } else {
        pushToast('warning', `Kode "${code}" tidak cocok dengan SKU barang atau lokasi rak.`);
      }
      return;
    }

    if (matchedLoc) {
      setScanResult({ kind: 'rack', location: matchedLoc });
      return;
    }

    setScanResult({ kind: 'unknown', code });
  };

  // --- Fase 4 Supabase Write RPC Handlers (Storage in Fase 5, backup JSON in Fase 6) ---
  const handleWriteError = useCallback(
    (err: unknown): string => {
      const msg = err instanceof Error ? err.message : String(err);
      pushToast('error', msg);
      return msg;
    },
    [pushToast]
  );

  const enqueueOffline = useCallback(
    async (
      kind: SyncQueueItem['kind'],
      idempotencyKey: string,
      label: string,
      payload: Record<string, unknown>,
      receiptPhoto?: ReceiptAttachment | null
    ) => {
      const createdAt = new Date().toISOString();
      const uid = currentUserIdRef.current ?? undefined;
      const offlineNote = `[Offline, dibuat ${formatDateTimeID(createdAt)}]`;
      const existingNotes = typeof payload.notes === 'string' ? payload.notes.trim() : '';
      const nextPayload: Record<string, unknown> = {
        ...payload,
        notes: existingNotes ? `${existingNotes}\n${offlineNote}` : offlineNote,
      };
      const item: SyncQueueItem = {
        idempotencyKey,
        userId: uid,
        kind,
        label,
        payload: nextPayload,
        receiptBlob: receiptPhoto?.blob,
        receiptMime: receiptPhoto?.mimeType,
        status: 'pending',
        createdAt,
      };
      await putOutboxItem(item);
      await refreshOutbox(uid);
      pushToast(
        'warning',
        `Sedang offline — ${label} disimpan ke antrean sinkronisasi lokal.`
      );
    },
    [pushToast, refreshOutbox]
  );

  const handleUpdateSettings = async (
    patch: Partial<WarehouseSettings>
  ): Promise<string | null> => {
    const opKey = 'settings:update';
    if (inFlightOpsRef.current.has(opKey)) {
      pushToast('info', 'Perubahan pengaturan sedang diproses, mohon tunggu...');
      return null;
    }
    inFlightOpsRef.current.add(opKey);
    try {
      await writeService.updateSettings(patch);
      setDb((prev) =>
        prev ? { ...prev, settings: { ...prev.settings, ...patch } } : prev
      );
      pushToast('success', 'Pengaturan berhasil disimpan.');
      void refreshAfterWrite();
      return null;
    } catch (err) {
      return handleWriteError(err);
    } finally {
      inFlightOpsRef.current.delete(opKey);
    }
  };

  const handleSaveItem = async (
    payload: UpsertItemPayload,
    pendingPhoto?: PendingPhotoUpload | null
  ): Promise<string | null> => {
    const opKey = `item:${payload.id ?? payload.sku}`;
    if (inFlightOpsRef.current.has(opKey)) {
      pushToast('info', 'Penyimpanan barang sedang diproses, mohon tunggu...');
      return null;
    }
    inFlightOpsRef.current.add(opKey);
    try {
      const res = await writeService.upsertItem(payload);
      if (pendingPhoto) {
        try {
          const uploaded = await mediaService.uploadItemPhotoFromBlob(
            res.itemId,
            pendingPhoto.blob,
            pendingPhoto.mimeType
          );
          setDb((prev) =>
            prev
              ? {
                  ...prev,
                  items: prev.items.map((it) =>
                    it.id === res.itemId ? { ...it, photoId: uploaded.id } : it
                  ),
                }
              : prev
          );
          pushToast(
            'success',
            payload.id
              ? `Barang ${res.sku} & foto diperbarui.`
              : `Barang ${res.sku} & foto ditambahkan.`
          );
        } catch (mediaErr) {
          pushToast(
            'warning',
            `Barang ${res.sku} tersimpan, namun foto gagal diunggah: ${
              mediaErr instanceof Error ? mediaErr.message : 'terjadi kesalahan.'
            }`
          );
        }
      } else {
        pushToast(
          'success',
          payload.id ? `Barang ${res.sku} diperbarui.` : `Barang ${res.sku} ditambahkan.`
        );
      }
      void refreshAfterWrite();
      return null;
    } catch (err) {
      return handleWriteError(err);
    } finally {
      inFlightOpsRef.current.delete(opKey);
    }
  };

  const handleUploadItemPhoto = async (itemId: string, file: File) => {
    const opKey = `media:item:${itemId}`;
    if (inFlightOpsRef.current.has(opKey)) {
      pushToast('info', 'Unggah foto barang sedang diproses, mohon tunggu...');
      return;
    }
    inFlightOpsRef.current.add(opKey);
    try {
      const uploaded = await mediaService.uploadItemPhotoFromFile(itemId, file);
      setDb((prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((it) =>
                it.id === itemId ? { ...it, photoId: uploaded.id } : it
              ),
            }
          : prev
      );
      pushToast('success', 'Foto barang berhasil diunggah.');
      void refreshAfterWrite();
    } catch (err) {
      handleWriteError(err);
    } finally {
      inFlightOpsRef.current.delete(opKey);
    }
  };

  const handleDeleteItemPhoto = async (mediaId: string) => {
    const opKey = `media:del:${mediaId}`;
    if (inFlightOpsRef.current.has(opKey)) {
      pushToast('info', 'Penghapusan foto sedang diproses, mohon tunggu...');
      return;
    }
    inFlightOpsRef.current.add(opKey);
    try {
      await mediaService.deleteMedia(mediaId);
      setDb((prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((it) =>
                it.photoId === mediaId ? { ...it, photoId: null } : it
              ),
            }
          : prev
      );
      pushToast('info', 'Foto barang dihapus.');
      void refreshAfterWrite();
    } catch (err) {
      handleWriteError(err);
    } finally {
      inFlightOpsRef.current.delete(opKey);
    }
  };

  const handleReceive = async (
    payload: {
      idempotencyKey: string;
      itemId: string;
      qty: number;
      locationCode: string;
      lotNumber: string;
      manufactureDate: string | null;
      expiryDate: string | null;
      supplierRef: string;
      counterparty: string;
      prId?: string;
      notes: string;
    },
    receiptPhoto?: ReceiptAttachment | null
  ): Promise<string | null> => {
    if (inFlightKeysRef.current.has(payload.idempotencyKey)) {
      pushToast('info', 'Transaksi sedang diproses, mohon tunggu...');
      return 'Permintaan sedang diproses.';
    }
    const sku = db?.items.find((i) => i.id === payload.itemId)?.sku ?? 'ITEM';
    if (!isOnline) {
      inFlightKeysRef.current.add(payload.idempotencyKey);
      try {
        await enqueueOffline(
          'receive',
          payload.idempotencyKey,
          `IN ${sku} (+${payload.qty})`,
          payload,
          receiptPhoto
        );
        return null;
      } finally {
        inFlightKeysRef.current.delete(payload.idempotencyKey);
      }
    }

    inFlightKeysRef.current.add(payload.idempotencyKey);
    try {
      const res = await writeService.receiveStock(payload);
      if (res.duplicate) {
        pushToast('warning', 'Transaksi sudah pernah tercatat — klik ganda dicegah.');
        void refreshPartialAfterWrite({
          itemIds: [payload.itemId],
          prIds: payload.prId ? [payload.prId] : undefined,
          includeLastInAt: true,
        });
        return null;
      }
      const receivedNowIso = new Date().toISOString();
      setDb((prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((it) =>
                it.id === payload.itemId ? { ...it, lastInAt: receivedNowIso } : it
              ),
            }
          : prev
      );
      if (receiptPhoto) {
        try {
          const uploaded = await mediaService.uploadReceiptPhoto(
            res.txId,
            receiptPhoto.blob,
            receiptPhoto.mimeType
          );
          setTxRows((prev) =>
            prev.map((tx) =>
              tx.id === res.txId
                ? {
                    ...tx,
                    attachmentIds: [...(tx.attachmentIds ?? []), uploaded.id],
                  }
                : tx
            )
          );
          pushToast('success', 'Barang masuk & foto surat jalan berhasil dicatat.');
        } catch (mediaErr) {
          pushToast(
            'warning',
            `Barang masuk tercatat, namun foto surat jalan gagal diunggah: ${
              mediaErr instanceof Error ? mediaErr.message : 'terjadi kesalahan.'
            }`
          );
        }
      } else {
        pushToast('success', 'Barang masuk berhasil dicatat.');
      }
      void refreshPartialAfterWrite({
        itemIds: [payload.itemId],
        prIds: payload.prId ? [payload.prId] : undefined,
        includeLastInAt: true,
      });
      return null;
    } catch (err) {
      if (err instanceof WriteRpcError && err.isNetwork) {
        await enqueueOffline(
          'receive',
          payload.idempotencyKey,
          `IN ${sku} (+${payload.qty})`,
          payload,
          receiptPhoto
        );
        return null;
      }
      return handleWriteError(err);
    } finally {
      inFlightKeysRef.current.delete(payload.idempotencyKey);
    }
  };

  const handleIssue = async (payload: {
    idempotencyKey: string;
    itemId: string;
    qty: number;
    mode: 'normal_fefo' | 'quarantine_scrap';
    specificPosId?: string;
    referenceDoc: string;
    counterparty: string;
    reason: string;
    notes: string;
  }): Promise<string | null> => {
    if (inFlightKeysRef.current.has(payload.idempotencyKey)) {
      pushToast('info', 'Transaksi sedang diproses, mohon tunggu...');
      return 'Permintaan sedang diproses.';
    }
    const sku = db?.items.find((i) => i.id === payload.itemId)?.sku ?? 'ITEM';
    if (!isOnline) {
      inFlightKeysRef.current.add(payload.idempotencyKey);
      try {
        await enqueueOffline(
          'issue',
          payload.idempotencyKey,
          `OUT ${sku} (−${payload.qty})`,
          payload
        );
        return null;
      } finally {
        inFlightKeysRef.current.delete(payload.idempotencyKey);
      }
    }

    inFlightKeysRef.current.add(payload.idempotencyKey);
    try {
      const res = await writeService.issueStock(payload);
      if (res.duplicate) {
        pushToast('warning', 'Transaksi sudah pernah tercatat — klik ganda dicegah.');
        void refreshPartialAfterWrite({ itemIds: [payload.itemId] });
        return null;
      }
      pushToast(
        'success',
        res.count > 1
          ? `Barang keluar dicatat (auto-split FEFO ke ${res.count} batch).`
          : 'Barang keluar berhasil dicatat.'
      );
      void refreshPartialAfterWrite({ itemIds: [payload.itemId] });
      return null;
    } catch (err) {
      if (err instanceof WriteRpcError && err.isNetwork) {
        await enqueueOffline(
          'issue',
          payload.idempotencyKey,
          `OUT ${sku} (−${payload.qty})`,
          payload
        );
        return null;
      }
      return handleWriteError(err);
    } finally {
      inFlightKeysRef.current.delete(payload.idempotencyKey);
    }
  };

  const handleSyncDefaultLocation = async (
    item: InventoryItem,
    nextLocationCode: string,
    options?: { silent?: boolean }
  ): Promise<'updated' | 'skipped' | 'failed'> => {
    const cleanLoc = nextLocationCode.trim().toUpperCase();
    if (!cleanLoc || cleanLoc === item.defaultLocationCode.trim().toUpperCase()) return 'skipped';
    if (!isOnline) {
      if (!options?.silent) {
        pushToast('warning', 'Perlu koneksi internet untuk memperbarui Rak Default.');
      }
      return 'failed';
    }
    const locRegistered = db?.locations.some((l) => l.code.trim().toUpperCase() === cleanLoc);
    if (db && !locRegistered) {
      if (!options?.silent) {
        pushToast('error', `Lokasi rak "${cleanLoc}" belum terdaftar di Pengaturan Lokasi.`);
      }
      return 'failed';
    }
    const opKey = `item:loc:${item.id}:${cleanLoc}`;
    if (inFlightOpsRef.current.has(opKey)) return 'skipped';
    inFlightOpsRef.current.add(opKey);
    try {
      await writeService.upsertItem({
        id: item.id,
        sku: item.sku,
        name: item.name,
        specification: item.specification ?? '',
        notes: item.notes ?? '',
        category: item.category,
        subCategory: item.subCategory,
        unit: item.unit,
        allowDecimal: item.allowDecimal,
        minStock: item.minStock,
        reorderPoint: item.reorderPoint,
        maxStock: item.maxStock,
        defaultLocationCode: cleanLoc,
        unitCost: isAdmin ? item.unitCost : 0,
        trackBatch: item.trackBatch,
        shelfLifeDays: item.shelfLifeDays,
        criticality: item.criticality,
        machineRef: item.machineRef,
        leadTimeDays: item.leadTimeDays,
        supplierName: item.supplierName,
      });
      setDb((prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((it) =>
                it.id === item.id ? { ...it, defaultLocationCode: cleanLoc } : it
              ),
            }
          : prev
      );
      if (!options?.silent) {
        pushToast('success', `Rak Default ${item.sku} diperbarui ke ${cleanLoc}.`);
        void refreshAfterWrite();
      }
      return 'updated';
    } catch (err) {
      if (!options?.silent) {
        handleWriteError(err);
      }
      return 'failed';
    } finally {
      inFlightOpsRef.current.delete(opKey);
    }
  };

  const handleTransfer = async (payload: {
    idempotencyKey: string;
    posId: string;
    toLocationCode: string;
    qty: number;
    referenceDoc: string;
    notes: string;
    updateDefaultLocation?: boolean;
  }): Promise<string | null> => {
    if (inFlightKeysRef.current.has(payload.idempotencyKey)) {
      pushToast('info', 'Transfer sedang diproses, mohon tunggu...');
      return 'Permintaan sedang diproses.';
    }
    const { updateDefaultLocation, ...transferReq } = payload;
    const cleanDest = payload.toLocationCode.trim().toUpperCase();
    if (!isOnline) {
      inFlightKeysRef.current.add(payload.idempotencyKey);
      try {
        await enqueueOffline(
          'transfer',
          payload.idempotencyKey,
          `TRANSFER → ${payload.toLocationCode} (${payload.qty})`,
          transferReq
        );
        if (updateDefaultLocation) {
          pushToast(
            'info',
            'Transfer masuk antrean offline. Ubah Rak Default secara manual setelah kembali online.'
          );
        }
        return null;
      } finally {
        inFlightKeysRef.current.delete(payload.idempotencyKey);
      }
    }

    inFlightKeysRef.current.add(payload.idempotencyKey);
    try {
      const res = await writeService.transferStock(transferReq);
      const srcBatch = dbRef.current?.batches.find((b) => b.id === payload.posId);
      const transferItemIds = srcBatch ? [srcBatch.itemId] : [];
      if (res.duplicate) {
        pushToast('warning', 'Transfer sudah pernah tercatat — klik ganda dicegah.');
        void refreshPartialAfterWrite({ itemIds: transferItemIds });
        return null;
      }
      if (updateDefaultLocation && db) {
        const srcItem = srcBatch ? db.items.find((it) => it.id === srcBatch.itemId) : undefined;
        if (srcItem && srcItem.defaultLocationCode.trim().toUpperCase() !== cleanDest) {
          const syncResult = await handleSyncDefaultLocation(srcItem, payload.toLocationCode, {
            silent: true,
          });
          if (syncResult === 'updated') {
            pushToast(
              'success',
              `Transfer berhasil & Rak Default ${srcItem.sku} diperbarui ke ${cleanDest}.`
            );
          } else if (syncResult === 'failed') {
            pushToast(
              'warning',
              `Transfer stok ke ${cleanDest} berhasil, namun Rak Default gagal diperbarui — klik "Samakan ke ${cleanDest}" di detail barang.`
            );
          } else {
            pushToast('success', 'Transfer antar lokasi bin berhasil.');
          }
          void refreshPartialAfterWrite({ itemIds: transferItemIds });
          return null;
        }
      }
      pushToast('success', 'Transfer antar lokasi bin berhasil.');
      void refreshPartialAfterWrite({ itemIds: transferItemIds });
      return null;
    } catch (err) {
      if (err instanceof WriteRpcError && err.isNetwork) {
        await enqueueOffline(
          'transfer',
          payload.idempotencyKey,
          `TRANSFER → ${payload.toLocationCode} (${payload.qty})`,
          transferReq
        );
        if (updateDefaultLocation) {
          pushToast(
            'info',
            'Koneksi terputus — transfer masuk antrean offline. Ubah Rak Default secara manual setelah kembali online.'
          );
        }
        return null;
      }
      return handleWriteError(err);
    } finally {
      inFlightKeysRef.current.delete(payload.idempotencyKey);
    }
  };

  const handleToggleQuarantine = async (
    posId: string,
    target: 'active' | 'quarantine',
    reason: string,
    providedKey?: string
  ): Promise<string | null> => {
    const idempotencyKey = providedKey || generateIdempotencyKey('QR');
    if (inFlightKeysRef.current.has(idempotencyKey)) {
      pushToast('info', 'Perubahan status karantina sedang diproses, mohon tunggu...');
      return 'Permintaan sedang diproses.';
    }
    if (!isOnline) {
      inFlightKeysRef.current.add(idempotencyKey);
      try {
        await enqueueOffline(
          'quarantine',
          idempotencyKey,
          `${target === 'quarantine' ? 'KARANTINA' : 'RILIS-QC'}`,
          { posId, target, reason }
        );
        return null;
      } finally {
        inFlightKeysRef.current.delete(idempotencyKey);
      }
    }

    inFlightKeysRef.current.add(idempotencyKey);
    try {
      const res = await writeService.toggleQuarantine({ idempotencyKey, posId, target, reason });
      const targetBatch = dbRef.current?.batches.find((b) => b.id === posId);
      const quarantineItemIds = targetBatch ? [targetBatch.itemId] : [];
      if (res.duplicate) {
        pushToast('warning', 'Status karantina sudah tercatat — klik ganda dicegah.');
        void refreshPartialAfterWrite({ itemIds: quarantineItemIds });
        return null;
      }
      setDb((prev) =>
        prev
          ? {
              ...prev,
              batches: prev.batches.map((b) =>
                b.id === posId ? { ...b, status: target } : b
              ),
            }
          : prev
      );
      pushToast(
        'success',
        target === 'quarantine'
          ? 'Batch dipindahkan ke status Karantina.'
          : 'Batch dikembalikan ke status Aktif.'
      );
      void refreshPartialAfterWrite({ itemIds: quarantineItemIds });
      return null;
    } catch (err) {
      if (err instanceof WriteRpcError && err.isNetwork) {
        await enqueueOffline(
          'quarantine',
          idempotencyKey,
          `${target === 'quarantine' ? 'KARANTINA' : 'RILIS-QC'}`,
          { posId, target, reason }
        );
        return null;
      }
      return handleWriteError(err);
    } finally {
      inFlightKeysRef.current.delete(idempotencyKey);
    }
  };

  const handleCreateSession = async (payload: {
    title: string;
    scopeType: 'all' | 'zone' | 'category' | 'critical';
    scopeValue: string;
  }): Promise<{ error: string | null; sessionId?: string }> => {
    const opKey = 'opname:create';
    if (inFlightOpsRef.current.has(opKey)) {
      pushToast('info', 'Sesi opname sedang dibuat, mohon tunggu...');
      return { error: 'Permintaan sedang diproses.' };
    }
    inFlightOpsRef.current.add(opKey);
    try {
      const res = await writeService.createOpname(payload);
      pushToast('success', `Sesi opname ${res.sessionCode} dibuat.`);
      await refreshAfterWrite();
      return { error: null, sessionId: res.sessionId };
    } catch (err) {
      return { error: handleWriteError(err) };
    } finally {
      inFlightOpsRef.current.delete(opKey);
    }
  };

  const handleUpdateOpnameEntry = async (
    sessionId: string,
    entryId: string,
    physicalQty: number | null,
    reason: string
  ): Promise<string | null> => {
    try {
      await writeService.updateOpnameEntry(sessionId, entryId, physicalQty, reason);
      await refreshAfterWrite();
      return null;
    } catch (err) {
      return handleWriteError(err);
    }
  };

  const handlePostSession = async (sessionId: string): Promise<string | null> => {
    const opKey = `opname:post:${sessionId}`;
    if (inFlightOpsRef.current.has(opKey)) {
      pushToast('info', 'Posting opname sedang diproses, mohon tunggu...');
      return 'Permintaan sedang diproses.';
    }
    inFlightOpsRef.current.add(opKey);
    try {
      const res = await writeService.postOpname(sessionId);
      setDb((prev) =>
        prev
          ? {
              ...prev,
              stockCounts: prev.stockCounts.map((s) =>
                s.id === sessionId ? { ...s, status: 'completed' } : s
              ),
            }
          : prev
      );
      pushToast(
        res.conflictCount > 0 ? 'warning' : 'success',
        res.conflictCount > 0
          ? `Opname diposting (${res.adjustedCount} penyesuaian, ${res.conflictCount} konflik live terdeteksi & disesuaikan).`
          : `Opname selesai & dikunci (${res.adjustedCount} penyesuaian).`
      );
      void refreshAfterWrite();
      return null;
    } catch (err) {
      return handleWriteError(err);
    } finally {
      inFlightOpsRef.current.delete(opKey);
    }
  };

  const handleCancelSession = async (sessionId: string): Promise<string | null> => {
    const opKey = `opname:cancel:${sessionId}`;
    if (inFlightOpsRef.current.has(opKey)) {
      pushToast('info', 'Pembatalan opname sedang diproses, mohon tunggu...');
      return 'Permintaan sedang diproses.';
    }
    inFlightOpsRef.current.add(opKey);
    try {
      await writeService.cancelOpname(sessionId);
      setDb((prev) =>
        prev
          ? {
              ...prev,
              stockCounts: prev.stockCounts.map((s) =>
                s.id === sessionId ? { ...s, status: 'cancelled' } : s
              ),
            }
          : prev
      );
      pushToast('info', 'Sesi opname dibatalkan.');
      void refreshAfterWrite();
      return null;
    } catch (err) {
      return handleWriteError(err);
    } finally {
      inFlightOpsRef.current.delete(opKey);
    }
  };

  const handleCreatePR = async (payload: {
    itemId: string;
    requestedQty: number;
    notes: string;
    supplierName?: string;
  }): Promise<string | null> => {
    const opKey = `pr:create:${payload.itemId}`;
    if (inFlightOpsRef.current.has(opKey)) {
      pushToast('info', 'Draft PR sedang dibuat, mohon tunggu...');
      return 'Permintaan sedang diproses.';
    }
    const hasActivePr = Boolean(
      db?.purchaseRequests.some(
        (pr) => pr.itemId === payload.itemId && isActivePRStatus(pr.status)
      )
    );
    if (hasActivePr && !payload.notes.includes('[PR Tambahan dikonfirmasi]')) {
      return 'Item sudah memiliki PR aktif. Gunakan konfirmasi PR tambahan beserta alasan kebutuhan.';
    }
    inFlightOpsRef.current.add(opKey);
    try {
      const res = await writeService.createPR(payload);
      pushToast('success', `Draft PR ${res.prNumber} berhasil dibuat.`);
      void refreshAfterWrite();
      return null;
    } catch (err) {
      return handleWriteError(err);
    } finally {
      inFlightOpsRef.current.delete(opKey);
    }
  };

  const handleUpdatePRStatus = async (
    prId: string,
    nextStatus: PurchaseRequestStatus
  ): Promise<string | null> => {
    const opKey = `pr:status:${prId}`;
    if (inFlightOpsRef.current.has(opKey)) {
      pushToast('info', 'Status PR sedang diperbarui, mohon tunggu...');
      return 'Permintaan sedang diproses.';
    }
    inFlightOpsRef.current.add(opKey);
    try {
      await writeService.updatePRStatus(prId, nextStatus);
      setDb((prev) =>
        prev
          ? {
              ...prev,
              purchaseRequests: prev.purchaseRequests.map((p) =>
                p.id === prId ? { ...p, status: nextStatus } : p
              ),
            }
          : prev
      );
      pushToast('success', 'Status PR berhasil diperbarui.');
      void refreshAfterWrite();
      return null;
    } catch (err) {
      return handleWriteError(err);
    } finally {
      inFlightOpsRef.current.delete(opKey);
    }
  };

  const handleReceiveFromPR = (pr: PurchaseRequest) => {
    setTxModal({
      open: true,
      mode: 'IN',
      itemId: pr.itemId,
      prId: pr.id,
    });
  };

  const handleSaveLocation = async (
    loc: Omit<WarehouseLocation, 'code'> & { code: string; originalCode?: string }
  ): Promise<string | null> => {
    const opKey = `loc:save:${loc.originalCode ?? loc.code}`;
    if (inFlightOpsRef.current.has(opKey)) {
      pushToast('info', 'Penyimpanan lokasi sedang diproses, mohon tunggu...');
      return 'Permintaan sedang diproses.';
    }
    inFlightOpsRef.current.add(opKey);
    try {
      const res = await writeService.upsertLocation(loc);
      pushToast(
        'success',
        loc.originalCode ? `Lokasi ${res.code} diperbarui.` : `Lokasi ${res.code} disimpan.`
      );
      void refreshAfterWrite();
      return null;
    } catch (err) {
      return handleWriteError(err);
    } finally {
      inFlightOpsRef.current.delete(opKey);
    }
  };

  const handleBulkSaveLocations = async (
    items: WarehouseLocation[],
    onProgress: (p: BulkLocationProgress) => void
  ): Promise<BulkLocationResult> => {
    const opKey = 'loc:bulk';
    if (inFlightOpsRef.current.has(opKey)) {
      pushToast('info', 'Pembuatan rak massal sedang diproses, mohon tunggu...');
      return {
        createdCount: 0,
        skippedCount: 0,
        errors: [{ code: 'PROSES', message: 'Permintaan lain masih berjalan.' }],
      };
    }
    inFlightOpsRef.current.add(opKey);
    let createdCount = 0;
    let skippedCount = 0;
    let done = 0;
    const errors: Array<{ code: string; message: string }> = [];
    const CONCURRENCY = 5;

    try {
      for (let i = 0; i < items.length; i += CONCURRENCY) {
        const batch = items.slice(i, i + CONCURRENCY);
        await Promise.all(
          batch.map(async (loc) => {
            try {
              await writeService.upsertLocation(loc);
              createdCount += 1;
            } catch (err) {
              if (err instanceof WriteRpcError && err.code === '23505') {
                skippedCount += 1;
              } else {
                const msg =
                  err instanceof Error ? err.message : 'Gagal menyimpan lokasi rak.';
                errors.push({ code: loc.code, message: msg });
              }
            } finally {
              done += 1;
              onProgress({ done, total: items.length, currentCode: loc.code });
            }
          })
        );
      }

      if (createdCount > 0) {
        pushToast(
          'success',
          `${createdCount} lokasi rak baru berhasil ditambahkan${skippedCount > 0 ? ` (${skippedCount} dilewati)` : ''}.`
        );
        void refreshAfterWrite();
      } else if (errors.length > 0) {
        pushToast('error', `Gagal menambahkan rak massal (${errors.length} error).`);
      } else {
        pushToast('info', 'Semua lokasi rak yang dipilih sudah terdaftar.');
      }

      return { createdCount, skippedCount, errors };
    } finally {
      inFlightOpsRef.current.delete(opKey);
    }
  };

  const handleDeleteLocation = async (code: string): Promise<string | null> => {
    const opKey = `loc:del:${code}`;
    if (inFlightOpsRef.current.has(opKey)) {
      pushToast('info', 'Penghapusan lokasi sedang diproses, mohon tunggu...');
      return 'Permintaan sedang diproses.';
    }
    inFlightOpsRef.current.add(opKey);
    try {
      await writeService.deleteLocation(code);
      setDb((prev) =>
        prev
          ? { ...prev, locations: prev.locations.filter((l) => l.code !== code) }
          : prev
      );
      pushToast('info', `Lokasi ${code} dihapus.`);
      void refreshAfterWrite();
      return null;
    } catch (err) {
      return handleWriteError(err);
    } finally {
      inFlightOpsRef.current.delete(opKey);
    }
  };

  const handleExportJSON = async () => {
    const activeUser = currentUserRef.current;
    if (!activeUser) return;
    const opKey = 'backup:export';
    if (inFlightOpsRef.current.has(opKey)) {
      pushToast('info', 'Ekspor backup sedang diproses, mohon tunggu...');
      return;
    }
    inFlightOpsRef.current.add(opKey);
    try {
      const res = await backupService.exportBackupJSON(activeUser);
      const photoNote = res.excludedPhotos
        ? ` Peringatan: ${res.excludedPhotos.total} foto (${res.excludedPhotos.item} barang, ${res.excludedPhotos.receipt} nota) tidak ikut tersimpan.`
        : ' Peringatan: foto di Storage tidak ikut tersimpan.';
      pushToast(
        res.excludedPhotos && res.excludedPhotos.total > 0 ? 'warning' : 'success',
        `Backup ${res.filename} diunduh (${res.counts.items} barang, ${res.counts.transactions} transaksi).${photoNote}`
      );
    } catch (err) {
      handleWriteError(err);
    } finally {
      inFlightOpsRef.current.delete(opKey);
    }
  };

  const handleImportJSON = async (raw: string): Promise<string | null> => {
    const activeUser = currentUserRef.current;
    if (!activeUser) return 'Sesi login tidak ditemukan.';
    const opKey = 'backup:import';
    if (inFlightOpsRef.current.has(opKey)) {
      pushToast('info', 'Impor backup sedang diproses, mohon tunggu...');
      return 'Permintaan sedang diproses.';
    }
    inFlightOpsRef.current.add(opKey);
    try {
      const counts = await backupService.importBackupJSON(activeUser, raw);
      pushToast(
        'success',
        `Backup berhasil dipulihkan (${counts.items} barang, ${counts.batches} batch, ${counts.transactions} transaksi).`
      );
      await loadWarehouseData(activeUser);
      return null;
    } catch (err) {
      return handleWriteError(err);
    } finally {
      inFlightOpsRef.current.delete(opKey);
    }
  };

  const handleResetSeed = async () => {
    pushToast('info', 'Reset data contoh tidak tersedia pada mode Supabase produksi.');
  };

  const openStockCardFor = (id: string) => {
    setStockCardItemId(id);
    setSelectedItemId(null);
    setRoute('stock-card');
  };

  const openLabelsFor = (id: string) => {
    setLabelsItemId(id);
    setLabelsInitialTab('sku');
    setLabelsLocationCodes(undefined);
    setSelectedItemId(null);
    setRoute('labels');
  };
  const openRackLabelsFor = (codes: string[]) => {
    setLabelsItemId(undefined);
    setLabelsInitialTab('rack');
    setLabelsLocationCodes(codes);
    setSelectedItemId(null);
    setRoute('labels');
  };
  const openRackMapFor = (id: string) => {
    setRackMapLocationCode(undefined);
    setRackMapItemId(id);
    setSelectedItemId(null);
    setRoute('rack-map');
  };
  const openRackMapForLocation = (locationCode: string) => {
    setRackMapItemId(undefined);
    setRackMapLocationCode(locationCode.trim().toUpperCase());
    setSelectedItemId(null);
    setRoute('rack-map');
  };

  const handleExportInventoryExcel = async (itemsToExport: InventoryItem[]) => {
    if (itemsToExport.length === 0) {
      pushToast('warning', 'Tidak ada barang yang sesuai filter untuk diekspor.');
      return;
    }
    try {
      const { filename, stats } = await exportInventoryRecordExcel({
        items: itemsToExport,
        companyName: db?.settings.companyName || 'PT Rayard Deli Indonesia',
        overrideTransactions: qaDemoDbRef.current?.transactions,
      });
      pushToast(
        'success',
        `Berhasil mengekspor ${filename} (${stats.totalItems} SKU, ${stats.totalTransactions} transaksi — Spare Part: ${stats.counts['Spare Part']}, Tools: ${stats.counts.Tools}, Indirect: ${stats.counts.Indirect}, Consumable: ${stats.counts.Consumable}).`
      );
      if (Math.abs(stats.reconciliationDiff) > 0.0005) {
        pushToast(
          'warning',
          `Perhatian rekonsiliasi: selisih saldo sistem vs buku besar sebesar ${formatQty(stats.reconciliationDiff)}. Lihat tab Ringkasan pada file Excel.`
        );
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Gagal mengekspor Excel Inventory Record.';
      pushToast('error', msg);
    }
  };

  // --- Boot & Auth Screens ---
  if (bootLoading) {
    return (
      <AppLoadingSkeleton
        variant="boot"
        slow={bootSlow}
        lastSyncedAt={lastSyncedAt}
        onRetry={() => void loadAuthStatus()}
        onBackToLogin={() => void handleLogout()}
      />
    );
  }

  if (bootError) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--color-bg-canvas)] px-4">
        <div className="max-w-md w-full rounded-2xl border border-[var(--color-border-default)] bg-[var(--color-bg-surface)] p-6 text-center space-y-4">
          <h1 className="text-lg font-bold text-[var(--color-text-primary)]">
            Tidak Dapat Terhubung ke Server
          </h1>
          <p role="alert" className="text-xs leading-relaxed text-[var(--color-text-secondary)]">
            {bootError}
          </p>
          {lastSyncedAt && (
            <p className="text-[11px] font-mono text-[var(--color-text-muted)]">
              Sinkron terakhir: {formatDateTimeID(lastSyncedAt)}
            </p>
          )}
          <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={() => void loadAuthStatus()}
              className="w-full sm:w-auto min-h-[44px] rounded-lg bg-[var(--color-primary)] px-5 text-sm font-semibold text-[var(--color-on-primary)]"
            >
              Coba Lagi
            </button>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="w-full sm:w-auto min-h-[44px] rounded-lg border border-[var(--color-danger)]/50 px-5 text-sm font-semibold text-[var(--color-danger)] hover:bg-[var(--color-danger-soft)]"
            >
              Keluar
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!currentUser) {
    return (
      <>
        <AuthView
          onAuthenticated={(u) => void handleAuthenticated(u)}
          onEnterQaDemo={isQaDemoEnabled() ? handleEnterQaDemo : undefined}
        />
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  if (!db && dataError && !dataLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--color-bg-canvas)] px-4">
        <div className="max-w-md w-full rounded-2xl border border-[var(--color-border-default)] bg-[var(--color-bg-surface)] p-6 text-center space-y-4">
          <h1 className="text-lg font-bold text-[var(--color-text-primary)]">
            Gagal Memuat Data Gudang
          </h1>
          <p role="alert" className="text-xs leading-relaxed text-[var(--color-text-secondary)]">
            {dataError}
          </p>
          {lastSyncedAt && (
            <p className="text-[11px] font-mono text-[var(--color-text-muted)]">
              Sinkron terakhir: {formatDateTimeID(lastSyncedAt)}
            </p>
          )}
          <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={() => void loadWarehouseData(currentUser)}
              className="w-full sm:w-auto min-h-[44px] rounded-lg bg-[var(--color-primary)] px-5 text-sm font-semibold text-[var(--color-on-primary)]"
            >
              Coba Lagi
            </button>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="w-full sm:w-auto min-h-[44px] rounded-lg border border-[var(--color-danger)]/50 px-5 text-sm font-semibold text-[var(--color-danger)] hover:bg-[var(--color-danger-soft)]"
            >
              Keluar
            </button>
          </div>
        </div>
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </div>
    );
  }

  if (!db || !effectiveSettings) {
    return (
      <>
        <AppLoadingSkeleton
          variant="workspace"
          user={currentUser}
          route={route}
          slow={bootSlow}
          lastSyncedAt={lastSyncedAt}
          onRetry={() => void loadWarehouseData(currentUser)}
          onBackToLogin={() => void handleLogout()}
        />
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  return (
    <>
      {dataLoading && (
        <div
          aria-hidden="true"
          className="fixed top-0 inset-x-0 z-50 h-[2px] progress-indeterminate pointer-events-none"
        />
      )}
      <AppShell
        route={route}
        onNavigate={(nextRoute) => {
          if (nextRoute !== 'inventory') setInventoryStatusPreset('all');
          setRoute(nextRoute);
        }}
        companyName={effectiveSettings.companyName}
        currentUser={currentUser}
        onLogout={() => void handleLogout()}
        theme={theme}
        onToggleTheme={toggleTheme}
        globalSearch={globalSearch}
        onGlobalSearchChange={setGlobalSearch}
        onSubmitGlobalSearch={() => setRoute('inventory')}
        onOpenScanner={() => {
          setScannerTarget('global');
          setScannerOpen(true);
        }}
        isOnline={isOnline}
        outboxCount={outboxItems.length}
        conflictCount={conflictCount}
        onOpenOfflineQueue={() => setOutboxOpen(true)}
        notifications={notifications}
        readNotifIds={readNotifIds}
        onMarkAllNotifRead={() => setReadNotifIds(new Set(notifications.map((n) => n.id)))}
        onSelectNotification={handleSelectNotification}
        reorderAlertCount={reorderAlertCount}
        activeOpnameCount={activeOpnameCount}
        canEdit={canEdit}
        onQuickTx={(mode) => setTxModal({ open: true, mode })}
      >
        {qaDemoActive && (
          <div
            role="status"
            data-testid="qa-demo-banner"
            className="mb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border border-[var(--color-info)]/40 bg-[var(--color-info-soft)] px-4 py-3 text-xs text-[var(--color-text-primary)]"
          >
            <span>
              <strong>Mode Demo QA (Baca Saja · Data Sintetis)</strong> — Tidak terhubung ke database produksi dan tidak menampilkan harga.
            </span>
            <button
              type="button"
              onClick={() => void handleLogout()}
              data-testid="qa-demo-exit-button"
              className="self-start sm:self-auto shrink-0 min-h-[36px] rounded-md border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-xs font-semibold hover:bg-[var(--color-bg-subtle)]"
            >
              Keluar Demo
            </button>
          </div>
        )}

        {readRpcMissing && !rpcBannerDismissed && (
          <div
            role="status"
            className="mb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border border-[var(--color-warning)]/40 bg-[var(--color-warning-soft)] px-4 py-3 text-xs text-[var(--color-text-primary)]"
          >
            <span>
              Fungsi agregasi server (<span className="font-mono font-semibold">002_read_rpc.sql</span>) belum dijalankan di Supabase SQL Editor. Ringkasan dasbor &amp; kartu stok sementara memakai data halaman yang dimuat.
            </span>
            <button
              type="button"
              onClick={() => setRpcBannerDismissed(true)}
              className="self-start sm:self-auto shrink-0 rounded-md border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-2.5 py-1 text-xs font-semibold hover:bg-[var(--color-bg-subtle)]"
            >
              Tutup
            </button>
          </div>
        )}

        <ErrorBoundary key={route}>
        <Suspense fallback={<AppLoadingSkeleton variant="section" />}>
        {route === 'dashboard' && (
          <DashboardView
            items={db.items}
            batches={db.batches}
            transactions={txRows}
            purchaseRequests={db.purchaseRequests}
            warnDays={effectiveSettings.expiryWarnDays}
            cautionDays={effectiveSettings.expiryCautionDays}
            canEdit={canEdit}
            summary={dashboardSummary}
            onNavigate={setRoute}
            onOpenTx={(mode, itemId) => setTxModal({ open: true, mode, itemId })}
            onSelectItem={setSelectedItemId}
            onJumpLowStock={() => {
              setInventoryStatusPreset('low');
              setRoute('inventory');
            }}
            onJumpFEFO={() => {
              setInventoryStatusPreset('fefo');
              setRoute('inventory');
            }}
          />
        )}

        {route === 'inventory' && (
          <InventoryView
            key={inventoryStatusPreset}
            items={db.items}
            batches={db.batches}
            locations={db.locations}
            searchQuery={globalSearch}
            onSearchChange={setGlobalSearch}
            initialStatusFilter={inventoryStatusPreset}
            warnDays={effectiveSettings.expiryWarnDays}
            cautionDays={effectiveSettings.expiryCautionDays}
            canEdit={canEdit}
            onAddItem={() => {
              setEditingItem(null);
              setItemFormOpen(true);
            }}
            onSelectItem={setSelectedItemId}
            onOpenTx={(mode, itemId) => setTxModal({ open: true, mode, itemId })}
            onOpenScanner={() => {
              setScannerTarget('global');
              setScannerOpen(true);
            }}
            onExportExcel={handleExportInventoryExcel}
            onImportExcel={canEdit && !qaDemoActive ? () => setImportExcelOpen(true) : undefined}
            onOpenAiInvoice={canEdit && !qaDemoActive ? () => setAiInvoiceOpen(true) : undefined}
            onOpenAiFinder={
              !qaDemoActive
                ? (q) => {
                    setAiFinderInitialQuery(q ?? '');
                    setAiFinderOpen(true);
                  }
                : undefined
            }
            onOpenBulkTransfer={canEdit && !qaDemoActive ? () => setBulkTransferOpen(true) : undefined}
          />
        )}

        {route === 'transactions' && (
          <TransactionsView
            transactions={txRows}
            canEdit={canEdit}
            onOpenTx={(mode) => setTxModal({ open: true, mode })}
            onOpenAiInvoice={canEdit && !qaDemoActive ? () => setAiInvoiceOpen(true) : undefined}
            onOpenBulkTransfer={canEdit && !qaDemoActive ? () => setBulkTransferOpen(true) : undefined}
            onSelectItem={setSelectedItemId}
            departmentSuggestions={[
              effectiveSettings.activeDepartment,
              ...db.items.map((it) => it.supplierName),
            ].filter(Boolean)}
            serverPagination={{
              page: txPage,
              pageSize: TRANSACTIONS_PAGE_SIZE,
              totalCount: txTotalCount,
              loading: txLoading,
              typeFilter: txFilter,
              search: txSearch,
              dateFrom: txDateFrom,
              dateTo: txDateTo,
              department: txDept,
              onPageChange: handleTxPageChange,
              onFilterChange: handleTxFilterChange,
            }}
          />
        )}

        {route === 'opname' && (
          <OpnameView
            sessions={db.stockCounts}
            batches={db.batches}
            locations={db.locations}
            canEdit={canEdit}
            initialSessionId={opnameInitialSessionId}
            onCreateSession={handleCreateSession}
            onUpdateEntry={handleUpdateOpnameEntry}
            onPostSession={handlePostSession}
            onCancelSession={handleCancelSession}
          />
        )}

        {route === 'reorder' && (
          <ReorderPRView
            items={db.items}
            purchaseRequests={db.purchaseRequests}
            canEdit={canEdit}
            isAdmin={Boolean(isAdmin)}
            defaultDepartment={effectiveSettings.activeDepartment}
            onCreatePR={handleCreatePR}
            onUpdatePRStatus={handleUpdatePRStatus}
            onReceiveFromPR={handleReceiveFromPR}
            onPrintPRs={(prIds, meta) =>
              setPrintDoc({ kind: 'purchase-requests', prIds, meta })
            }
          />
        )}

        {route === 'stock-card' && (
          <StockCardView
            key={stockCardItemId ?? 'default'}
            items={db.items}
            batches={db.batches}
            locations={db.locations}
            transactions={txRows}
            companyName={effectiveSettings.companyName}
            initialItemId={stockCardItemId}
            remoteSummary={stockCardSummary}
            remoteSummaryKey={stockCardSummaryKey}
            remoteLoading={stockCardLoading}
            remoteError={stockCardError}
            batchPrinting={stockCardBatchPrinting}
            onQueryChange={handleStockCardQueryChange}
            onPrintBatch={(itemIds, startDate, endDate, paperSize, template) =>
              void handlePrintStockCardsBatch(itemIds, startDate, endDate, paperSize, template)
            }
            onPrintRackLists={({ locationCodes, paperSize, onlyLowQty, includeZeroDefault }) =>
              setPrintDoc({
                kind: 'rack-lists',
                locationCodes,
                paperSize,
                onlyLowQty,
                includeZeroDefault,
              })
            }
            onDownloadRackListsPdf={(manifests, paperSize) => {
              if (manifests.length === 0) return;
              const filename = downloadRackListsPdf({
                manifests,
                settings: effectiveSettings,
                paperSize,
                printedDateISO: getTodayWIB(),
              });
              pushToast('success', `PDF daftar isi rak tersimpan: ${filename}`);
            }}
          />
        )}

        {route === 'rack-map' && (
          <RackMapView
            key="rack-map"
            items={db.items}
            batches={db.batches}
            locations={db.locations}
            stockCounts={db.stockCounts}
            initialItemId={rackMapItemId}
            initialLocationCode={rackMapLocationCode}
            canEdit={canEdit && !qaDemoActive}
            warnDays={effectiveSettings.expiryWarnDays}
            cautionDays={effectiveSettings.expiryCautionDays}
            isOnline={isOnline}
            demoTransactions={qaDemoActive ? qaDemoDbRef.current?.transactions : undefined}
            onOpenOpname={(sessionId) => {
              setOpnameInitialSessionId(sessionId);
              setRoute('opname');
            }}
            onCreateRackOpname={
              canEdit && !qaDemoActive
                ? (rackNumber, zoneValue) =>
                    handleCreateSession({
                      title: `Opname Rak ${rackNumber} (${getTodayWIB()})`,
                      scopeType: 'zone',
                      scopeValue: zoneValue,
                    })
                : undefined
            }
            onSelectItem={setSelectedItemId}
            onOpenScanner={() => {
              setScannerTarget('rack_map');
              setScannerOpen(true);
            }}
            scannedLocationSignal={rackMapLocScanSignal}
            scannedItemSignal={rackMapItemScanSignal}
            onPlaceFromLocation={
              canEdit && !qaDemoActive
                ? (fromLocation) => {
                    setBulkTransferConfig({ fromLocation });
                    setBulkTransferOpen(true);
                  }
                : undefined
            }
            onBinReceive={
              canEdit && !qaDemoActive
                ? (rawLocationCode, itemId) => {
                    setTxModal({
                      open: true,
                      mode: 'IN',
                      itemId,
                      locationCode: rawLocationCode,
                    });
                  }
                : undefined
            }
            onBinIssue={
              canEdit && !qaDemoActive
                ? (itemId, rawLocationCodes, binLabel) => {
                    setTxModal({
                      open: true,
                      mode: 'OUT',
                      outSubMode: 'normal_fefo',
                      itemId,
                      originLocationCodes: rawLocationCodes,
                      originLocationLabel: binLabel,
                    });
                  }
                : undefined
            }
            onBinTransfer={
              canEdit && !qaDemoActive
                ? (rawLocationCodes, positions) => {
                    if (positions.length === 1) {
                      const pos = positions[0];
                      setTxModal({
                        open: true,
                        mode: 'TRANSFER',
                        itemId: pos.itemId,
                        posId: pos.id,
                      });
                      return;
                    }
                    setBulkTransferConfig(
                      rawLocationCodes.length > 1
                        ? { fromLocations: rawLocationCodes }
                        : { fromLocation: rawLocationCodes[0] }
                    );
                    setBulkTransferOpen(true);
                  }
                : undefined
            }
            onPrintBinLabel={(rawLocationCodes) => openRackLabelsFor(rawLocationCodes)}
            onOpenStockCard={(itemId) => {
              if (itemId) openStockCardFor(itemId);
              else setRoute('stock-card');
            }}
            onOpenAiFinder={
              !qaDemoActive
                ? () => {
                    setAiFinderInitialQuery('');
                    setAiFinderOpen(true);
                  }
                : undefined
            }
          />
        )}

        {route === 'labels' && (
          <LabelsPrintView
            key={`${labelsItemId ?? ''}|${labelsInitialTab}|${(labelsLocationCodes ?? []).join(',')}` || 'default'}
            items={db.items}
            locations={db.locations}
            companyName={effectiveSettings.companyName}
            initialItemId={labelsItemId}
            initialTab={labelsInitialTab}
            initialLocationCodes={labelsLocationCodes}
            onPrintLabels={(itemIds, format, copies, infoMode) =>
              setPrintDoc({ kind: 'labels', itemIds, format, copies, infoMode })
            }
            onPrintRackLabels={(locationCodes, format, copies) =>
              setPrintDoc({ kind: 'rack-labels', locationCodes, format, copies })
            }
            onDownloadLabelsPdf={(itemIds, format, copies, infoMode) => {
              const selected = itemIds
                .map((id) => db.items.find((i) => i.id === id))
                .filter((it): it is InventoryItem => Boolean(it));
              if (selected.length === 0) return;
              const filename = downloadSkuLabelsPdf({
                items: selected,
                format,
                copies,
                infoMode,
                settings: effectiveSettings,
              });
              pushToast('success', `PDF label tersimpan: ${filename}`);
            }}
            onDownloadRackLabelsPdf={(locationCodes, format, copies) => {
              const selected = locationCodes
                .map((code) => db.locations.find((l) => l.code === code))
                .filter((loc): loc is WarehouseLocation => Boolean(loc));
              if (selected.length === 0) return;
              const filename = downloadRackLabelsPdf({
                locations: selected,
                format,
                copies,
                settings: effectiveSettings,
              });
              pushToast('success', `PDF label rak tersimpan: ${filename}`);
            }}
            onOpenStockCard={(itemId) => {
              if (itemId) openStockCardFor(itemId);
              else setRoute('stock-card');
            }}
          />
        )}

        {route === 'settings' && (
          <SettingsView
            currentUser={currentUser}
            settings={effectiveSettings}
            locations={db.locations}
            outboxCount={outboxItems.length}
            onOpenOfflineQueue={() => setOutboxOpen(true)}
            onNotify={pushToast}
            onUpdateSettings={handleUpdateSettings}
            onSaveLocation={handleSaveLocation}
            onBulkSaveLocations={canEdit && !qaDemoActive ? handleBulkSaveLocations : undefined}
            onDeleteLocation={handleDeleteLocation}
            onExportJSON={handleExportJSON}
            onImportJSON={handleImportJSON}
            onResetSeed={handleResetSeed}
            allowDemoReset={allowDemoReset}
          />
        )}
        </Suspense>
        </ErrorBoundary>
      </AppShell>

      <ItemDetailDrawer
        item={selectedItem}
        batches={db.batches}
        warnDays={effectiveSettings.expiryWarnDays}
        cautionDays={effectiveSettings.expiryCautionDays}
        canEdit={canEdit}
        isAdmin={Boolean(isAdmin)}
        onClose={() => setSelectedItemId(null)}
        onSyncDefaultLocation={
          canEdit && !qaDemoActive
            ? async (item, nextLoc) => {
                await handleSyncDefaultLocation(item, nextLoc);
              }
            : undefined
        }
        onEditItem={(it) => {
          setEditingItem(it);
          setItemFormOpen(true);
        }}
        onOpenTx={(mode, itemId, posId) =>
          setTxModal({ open: true, mode, outSubMode: 'normal_fefo', itemId, posId })
        }
        onOpenScrap={(itemId, posId) => {
          setSelectedItemId(null);
          setTxModal({
            open: true,
            mode: 'OUT',
            outSubMode: 'quarantine_scrap',
            itemId,
            posId,
          });
        }}
        onOpenStockCard={openStockCardFor}
        onOpenLabels={openLabelsFor}
        onOpenRackMap={openRackMapFor}
        onUploadItemPhoto={handleUploadItemPhoto}
        onDeleteItemPhoto={handleDeleteItemPhoto}
        onToggleQuarantine={handleToggleQuarantine}
        onToggleActive={(it) => setToggleActiveTarget(it)}
      />

      <ItemFormModal
        open={itemFormOpen}
        onClose={() => setItemFormOpen(false)}
        editingItem={editingItem}
        existingItems={db.items}
        locations={db.locations}
        isAdmin={Boolean(isAdmin)}
        onSave={handleSaveItem}
      />

      <ImportExcelModal
        open={importExcelOpen}
        onClose={() => setImportExcelOpen(false)}
        existingItems={db.items}
        locations={db.locations}
        role={currentUser.role}
        onToast={(type, msg) => pushToast(type, msg)}
        onImported={(res) => {
          const totalOk = res.itemsCreated + res.itemsUpdated + res.inCreated;
          if (totalOk > 0) {
            pushToast(
              'success',
              `Impor Excel selesai: ${res.itemsCreated} baru, ${res.itemsUpdated} diperbarui, ${res.inCreated} transaksi IN tercatat.`
            );
            void refreshAfterWrite();
          } else if (res.inDuplicates > 0 && res.failed.length === 0) {
            pushToast('info', `${res.inDuplicates} baris IN duplikat dilewati otomatis.`);
          }
          if (res.failed.length > 0) {
            pushToast('warning', `${res.failed.length} baris gagal diimpor. Periksa rincian di jendela impor.`);
          }
        }}
      />

      {canEdit && !qaDemoActive && (
        <BulkTransferModal
          open={bulkTransferOpen}
          onClose={() => {
            setBulkTransferOpen(false);
            setBulkTransferConfig({});
          }}
          items={db.items}
          batches={db.batches}
          locations={db.locations}
          isOnline={isOnline}
          initialFromLocation={bulkTransferConfig.fromLocation}
          initialFromLocations={bulkTransferConfig.fromLocations}
          initialToLocation={bulkTransferConfig.toLocation}
          onOpenScanner={() => {
            setScannerTarget('bulk_transfer');
            setScannerOpen(true);
          }}
          scannedItemSignal={bulkTransferScanSignal}
          scannedLocationSignal={bulkTransferLocScanSignal}
          onSyncDefaultLocation={handleSyncDefaultLocation}
          onNotify={(type, msg) => pushToast(type, msg)}
          onCompleted={(res) => {
            if (res.movedCount > 0 || res.syncedDefaultCount > 0) {
              pushToast(
                res.failedCount > 0 || res.syncFailedCount > 0 ? 'warning' : 'success',
                `Pindah rak massal ke ${res.toLocationCode}: ${res.movedCount} posisi berhasil${
                  res.syncedDefaultCount > 0 ? `, ${res.syncedDefaultCount} Rak Default disamakan` : ''
                }${res.failedCount > 0 ? `, ${res.failedCount} gagal` : ''}.`
              );
              void refreshAfterWrite();
            } else if (res.duplicateCount > 0 && res.failedCount === 0) {
              pushToast('info', `${res.duplicateCount} transfer duplikat dilewati otomatis.`);
            }
          }}
        />
      )}

      {canEdit && !qaDemoActive && (
        <AiInvoiceAssistantPanel
          open={aiInvoiceOpen}
          onClose={() => setAiInvoiceOpen(false)}
          items={db.items}
          batches={db.batches}
          locations={db.locations}
          isOnline={isOnline}
          isAdmin={Boolean(isAdmin)}
          onCreateItem={async (payload, pendingPhoto) => {
            const opKey = `item:${payload.id ?? payload.sku}`;
            if (inFlightOpsRef.current.has(opKey)) {
              return { error: 'Penyimpanan barang sedang diproses, mohon tunggu...' };
            }
            inFlightOpsRef.current.add(opKey);
            try {
              const res = await writeService.upsertItem(payload);
              let uploadedPhotoId: string | null = null;
              if (pendingPhoto) {
                try {
                  const uploaded = await mediaService.uploadItemPhotoFromBlob(
                    res.itemId,
                    pendingPhoto.blob,
                    pendingPhoto.mimeType
                  );
                  uploadedPhotoId = uploaded.id;
                  pushToast('success', `Barang ${res.sku} & foto ditambahkan.`);
                } catch (mediaErr) {
                  pushToast(
                    'warning',
                    `Barang ${res.sku} tersimpan, namun foto gagal diunggah: ${
                      mediaErr instanceof Error ? mediaErr.message : 'terjadi kesalahan.'
                    }`
                  );
                }
              } else {
                pushToast('success', `Barang ${res.sku} ditambahkan ke katalog.`);
              }
              const nowIso = new Date().toISOString();
              const optimisticItem: InventoryItem = {
                id: res.itemId,
                sku: res.sku,
                name: payload.name,
                specification: payload.specification ?? '',
                notes: payload.notes ?? '',
                category: payload.category,
                subCategory: payload.subCategory,
                unit: payload.unit,
                allowDecimal: payload.allowDecimal,
                currentStock: 0,
                minStock: payload.minStock,
                reorderPoint: payload.reorderPoint,
                maxStock: payload.maxStock,
                defaultLocationCode: payload.defaultLocationCode,
                unitCost: isAdmin ? payload.unitCost : 0,
                photoId: uploadedPhotoId,
                trackBatch: payload.trackBatch,
                shelfLifeDays: payload.shelfLifeDays,
                criticality: payload.criticality,
                machineRef: payload.machineRef,
                leadTimeDays: payload.leadTimeDays,
                supplierName: payload.supplierName,
                isActive: true,
                lastInAt: null,
                createdAt: nowIso,
                updatedAt: nowIso,
              };
              setDb((prev) =>
                prev
                  ? {
                      ...prev,
                      items: [
                        optimisticItem,
                        ...prev.items.filter((it) => it.id !== optimisticItem.id),
                      ],
                    }
                  : prev
              );
              void refreshAfterWrite();
              return { error: null, item: optimisticItem };
            } catch (err) {
              return { error: handleWriteError(err) };
            } finally {
              inFlightOpsRef.current.delete(opKey);
            }
          }}
          onNotify={(type, msg) => pushToast(type, msg)}
          onPosted={(res) => {
            if (res.savedCount > 0) {
              pushToast(
                'success',
                `Surat jalan tercatat: ${res.savedCount} baris IN disimpan${
                  res.duplicateCount > 0 ? ` (${res.duplicateCount} duplikat dilewati)` : ''
                }${res.receiptAttached ? ' · foto terlampir' : ''}.`
              );
              void refreshAfterWrite();
            } else if (res.duplicateCount > 0 && res.errorCount === 0) {
              pushToast('info', `${res.duplicateCount} baris sudah pernah tercatat (dilewati).`);
            }
            if (res.receiptError) {
              pushToast('warning', res.receiptError);
            }
            if (res.errorCount > 0) {
              pushToast('warning', `${res.errorCount} baris gagal disimpan. Cek rincian di panel AI.`);
            }
          }}
        />
      )}

      {!qaDemoActive && (
        <AiItemFinderModal
          open={aiFinderOpen}
          onClose={() => setAiFinderOpen(false)}
          initialQuery={aiFinderInitialQuery}
          items={db.items}
          batches={db.batches}
          locations={db.locations}
          isOnline={isOnline}
          canEdit={canEdit}
          isAdmin={Boolean(isAdmin)}
          onSelectItem={(itemId) => setSelectedItemId(itemId)}
          onOpenRackMap={openRackMapFor}
          onApplySearchFilter={(skuOrQuery) => {
            setGlobalSearch(skuOrQuery);
            setRoute('inventory');
          }}
          onCreateItem={
            canEdit
              ? async (payload, pendingPhoto) => {
                  const opKey = `item:${payload.id ?? payload.sku}`;
                  if (inFlightOpsRef.current.has(opKey)) {
                    return { error: 'Penyimpanan barang sedang diproses, mohon tunggu...' };
                  }
                  inFlightOpsRef.current.add(opKey);
                  try {
                    const res = await writeService.upsertItem(payload);
                    let uploadedPhotoId: string | null = null;
                    if (pendingPhoto) {
                      try {
                        const uploaded = await mediaService.uploadItemPhotoFromBlob(
                          res.itemId,
                          pendingPhoto.blob,
                          pendingPhoto.mimeType
                        );
                        uploadedPhotoId = uploaded.id;
                        pushToast('success', `Barang ${res.sku} & foto ditambahkan.`);
                      } catch (mediaErr) {
                        pushToast(
                          'warning',
                          `Barang ${res.sku} tersimpan, namun foto gagal diunggah: ${
                            mediaErr instanceof Error ? mediaErr.message : 'terjadi kesalahan.'
                          }`
                        );
                      }
                    } else {
                      pushToast('success', `Barang ${res.sku} ditambahkan ke katalog.`);
                    }
                    const nowIso = new Date().toISOString();
                    const optimisticItem: InventoryItem = {
                      id: res.itemId,
                      sku: res.sku,
                      name: payload.name,
                      specification: payload.specification ?? '',
                      notes: payload.notes ?? '',
                      category: payload.category,
                      subCategory: payload.subCategory,
                      unit: payload.unit,
                      allowDecimal: payload.allowDecimal,
                      currentStock: 0,
                      minStock: payload.minStock,
                      reorderPoint: payload.reorderPoint,
                      maxStock: payload.maxStock,
                      defaultLocationCode: payload.defaultLocationCode,
                      unitCost: isAdmin ? payload.unitCost : 0,
                      photoId: uploadedPhotoId,
                      trackBatch: payload.trackBatch,
                      shelfLifeDays: payload.shelfLifeDays,
                      criticality: payload.criticality,
                      machineRef: payload.machineRef,
                      leadTimeDays: payload.leadTimeDays,
                      supplierName: payload.supplierName,
                      isActive: true,
                      lastInAt: null,
                      createdAt: nowIso,
                      updatedAt: nowIso,
                    };
                    setDb((prev) =>
                      prev
                        ? {
                            ...prev,
                            items: [
                              optimisticItem,
                              ...prev.items.filter((it) => it.id !== optimisticItem.id),
                            ],
                          }
                        : prev
                    );
                    void refreshAfterWrite();
                    return { error: null, item: optimisticItem };
                  } catch (err) {
                    return { error: handleWriteError(err) };
                  } finally {
                    inFlightOpsRef.current.delete(opKey);
                  }
                }
              : undefined
          }
          onNotify={(type, msg) => pushToast(type, msg)}
        />
      )}

      <TransactionModal
        open={txModal.open}
        onClose={() =>
          setTxModal((prev) => ({
            ...prev,
            open: false,
            outSubMode: 'normal_fefo',
            locationCode: undefined,
            originLocationCodes: undefined,
            originLocationLabel: undefined,
          }))
        }
        initialMode={txModal.mode}
        initialOutSubMode={txModal.outSubMode}
        initialItemId={txModal.itemId}
        initialPrId={txModal.prId}
        initialPosId={txModal.posId}
        initialLocationCode={txModal.locationCode}
        originLocationCodes={txModal.originLocationCodes}
        originLocationLabel={txModal.originLocationLabel}
        items={db.items}
        batches={db.batches}
        locations={db.locations}
        purchaseRequests={db.purchaseRequests}
        defaultDepartment={effectiveSettings.activeDepartment}
        isOnline={isOnline}
        onOpenScanner={() => {
          setScannerTarget('tx');
          setScannerOpen(true);
        }}
        onOpenLocationScanner={() => {
          setScannerTarget('tx_dest');
          setScannerOpen(true);
        }}
        scannedLocationSignal={txDestLocScanSignal}
        onNotify={(type, msg) => pushToast(type, msg)}
        onScanNext={() => {
          setTxModal((prev) => ({
            ...prev,
            open: false,
            outSubMode: 'normal_fefo',
            originLocationCodes: undefined,
            originLocationLabel: undefined,
          }));
          setScannerTarget('global');
          setScannerOpen(true);
        }}
        onReceive={handleReceive}
        onIssue={handleIssue}
        onTransfer={handleTransfer}
      />

      {scannerOpen && (
        <Suspense fallback={null}>
          <CameraScannerModal
            open={scannerOpen}
            onClose={() => setScannerOpen(false)}
            onDetected={handleBarcodeDetected}
            title={scannerTarget === 'tx_dest' ? 'Scan Rak / Bin Tujuan' : undefined}
            subtitle={
              scannerTarget === 'tx_dest'
                ? 'Arahkan kamera ke barcode atau QR label rak tujuan'
                : undefined
            }
            manualPlaceholder={
              scannerTarget === 'tx_dest'
                ? 'Contoh: 6E, 3-A, atau BELUM-DIATUR'
                : undefined
            }
            onOpenAiFinder={
              !qaDemoActive && scannerTarget !== 'tx_dest'
                ? () => {
                    setAiFinderInitialQuery('');
                    setAiFinderOpen(true);
                  }
                : undefined
            }
          />
        </Suspense>
      )}

      {/* Scan Result Bottom Sheet: Item / Rack / Unknown */}
      {scanResult && scanResult.kind === 'item' && (() => {
        const liveItem = db.items.find((i) => i.id === scanResult.item.id) ?? scanResult.item;
        const todayKey = getTodayWIB();
        const itemBatches = sortPositionsFEFO(
          db.batches.filter((b) => b.itemId === liveItem.id && b.status !== 'depleted' && b.quantity > 0)
        );
        const usableBatches = itemBatches.filter(
          (b) => b.status === 'active' && !isPositionExpired(b, todayKey)
        );
        const usableTotal = usableBatches.reduce((sum, b) => sum + b.quantity, 0);
        const blockedCount = itemBatches.length - usableBatches.length;
        const mainRack =
          scanResult.rackHint ??
          usableBatches[0]?.locationCode ??
          itemBatches[0]?.locationCode ??
          liveItem.defaultLocationCode;

        return (
          <Modal
            open
            onClose={() => setScanResult(null)}
            title={liveItem.name}
            subtitle={liveItem.sku}
            size="sm"
          >
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-subtle)]/50 p-3.5">
                <RackCode code={mainRack} size="lg" />
                <div className="text-right">
                  <p className="text-xs text-[var(--color-text-muted)]">Siap pakai</p>
                  <p className="font-mono text-2xl font-bold tabular-nums text-[var(--color-text-primary)] leading-tight">
                    {formatQty(usableTotal)}{' '}
                    <span className="text-xs font-medium text-[var(--color-text-secondary)]">
                      {liveItem.unit}
                    </span>
                  </p>
                </div>
              </div>

              {blockedCount > 0 && (
                <p className="text-xs font-medium text-[var(--color-warning)]">
                  {blockedCount} batch karantina/kedaluwarsa tidak dihitung dalam stok siap pakai.
                </p>
              )}

              {canEdit && liveItem.isActive && (
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setScanResult(null);
                      setTxModal({
                        open: true,
                        mode: 'OUT',
                        outSubMode: 'normal_fefo',
                        itemId: liveItem.id,
                      });
                    }}
                    className="min-h-[52px] rounded-lg bg-[var(--color-danger)] px-4 text-base font-semibold text-[var(--color-on-danger)] hover:opacity-95"
                  >
                    Keluar
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setScanResult(null);
                      setTxModal({
                        open: true,
                        mode: 'IN',
                        outSubMode: 'normal_fefo',
                        itemId: liveItem.id,
                      });
                    }}
                    className="min-h-[52px] rounded-lg bg-[var(--color-success)] px-4 text-base font-semibold text-[var(--color-on-success)] hover:opacity-95"
                  >
                    Masuk
                  </button>
                </div>
              )}

              <div className="flex items-center justify-center gap-6 pt-1 border-t border-[var(--color-border-default)]">
                {canEdit && liveItem.isActive && itemBatches.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setScanResult(null);
                      setTxModal({
                        open: true,
                        mode: 'TRANSFER',
                        outSubMode: 'normal_fefo',
                        itemId: liveItem.id,
                        posId: scanResult.posIdHint ?? itemBatches[0]?.id,
                      });
                    }}
                    className="min-h-[44px] px-2 text-sm font-semibold text-[var(--color-primary)] hover:underline"
                  >
                    Pindah
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setScanResult(null);
                    setSelectedItemId(liveItem.id);
                  }}
                  className="min-h-[44px] px-2 text-sm font-semibold text-[var(--color-text-primary)] hover:underline"
                >
                  Detail
                </button>
              </div>
            </div>
          </Modal>
        );
      })()}

      {scanResult && scanResult.kind === 'rack' && (() => {
        const rackPositions = db.batches.filter(
          (b) =>
            b.locationCode.toUpperCase() === scanResult.location.code.toUpperCase() &&
            b.status !== 'depleted' &&
            b.quantity > 0
        );
        return (
          <Modal
            open
            onClose={() => setScanResult(null)}
            title={`Isi Rak ${scanResult.location.code}`}
            subtitle={scanResult.location.description || `Zona ${scanResult.location.zone}`}
            size="md"
          >
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <RackCode code={scanResult.location.code} size="lg" />
                <button
                  type="button"
                  data-testid="scan-rack-open-map-button"
                  onClick={() => {
                    const code = scanResult.location.code;
                    setScanResult(null);
                    openRackMapForLocation(code);
                  }}
                  className="min-h-[48px] sm:min-h-[40px] inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--color-primary)] px-4 text-sm font-semibold text-[var(--color-on-primary)] hover:opacity-95"
                >
                  <MapPin className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                  Lihat di Peta
                </button>
              </div>
              {rackPositions.length === 0 ? (
                <p className="rounded-lg border border-dashed border-[var(--color-border-strong)] p-4 text-sm text-[var(--color-text-secondary)]">
                  Tidak ada posisi stok aktif atau karantina di rak ini.
                </p>
              ) : (
                <div className="divide-y divide-[var(--color-border-default)] rounded-xl border border-[var(--color-border-default)] overflow-hidden">
                  {rackPositions.map((pos) => {
                    const it = db.items.find((i) => i.id === pos.itemId);
                    if (!it) return null;
                    return (
                      <button
                        key={pos.id}
                        type="button"
                        onClick={() =>
                          setScanResult({
                            kind: 'item',
                            item: it,
                            rackHint: pos.locationCode,
                            posIdHint: pos.id,
                          })
                        }
                        className="w-full min-h-[60px] flex items-center justify-between gap-3 px-3.5 py-2.5 text-left hover:bg-[var(--color-bg-subtle)]"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-[var(--color-text-primary)] truncate">
                            {it.name}
                          </p>
                          <p className="font-mono text-xs text-[var(--color-text-secondary)] truncate">
                            {it.sku} · Lot {pos.lotNumber}
                            {pos.status === 'quarantine' ? ' · Karantina' : ''}
                          </p>
                        </div>
                        <span className="font-mono text-lg font-bold tabular-nums text-[var(--color-text-primary)] shrink-0">
                          {formatQty(pos.quantity)}{' '}
                          <span className="text-xs font-medium text-[var(--color-text-secondary)]">
                            {it.unit}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </Modal>
        );
      })()}

      {scanResult && scanResult.kind === 'unknown' && (
        <Modal
          open
          onClose={() => setScanResult(null)}
          title="Kode tidak dikenal"
          subtitle="Kode tidak cocok dengan SKU barang atau label rak"
          size="sm"
        >
          <div className="space-y-4">
            <div className="rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-subtle)] px-4 py-3 text-center">
              <p className="font-mono text-lg font-bold text-[var(--color-text-primary)] break-all">
                {scanResult.code}
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  const code = scanResult.code;
                  setScanResult(null);
                  setGlobalSearch(code);
                  setRoute('inventory');
                }}
                className="min-h-[48px] rounded-lg bg-[var(--color-primary)] px-4 text-sm font-semibold text-[var(--color-on-primary)] hover:opacity-95"
              >
                Cari manual di Stok
              </button>
              <button
                type="button"
                onClick={() => {
                  setScanResult(null);
                  setScannerTarget('global');
                  setScannerOpen(true);
                }}
                className="min-h-[48px] rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-4 text-sm font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
              >
                Scan ulang
              </button>
            </div>
          </div>
        </Modal>
      )}

      <OfflineQueueDrawer
        open={outboxOpen}
        onClose={() => setOutboxOpen(false)}
        items={outboxItems}
        syncing={syncing}
        isOnline={isOnline}
        onSyncNow={() => void syncOutbox(false)}
        onRemoveItem={(key) => {
          void deleteOutboxItem(key).then(() => refreshOutbox());
        }}
      />

      <ConfirmModal
        open={Boolean(toggleActiveTarget)}
        onClose={() => setToggleActiveTarget(null)}
        onConfirm={async () => {
          if (!toggleActiveTarget) return;
          const target = toggleActiveTarget;
          const opKey = `item-active:${target.id}`;
          if (inFlightOpsRef.current.has(opKey)) return;
          inFlightOpsRef.current.add(opKey);
          try {
            await writeService.setItemActive(target.id, !target.isActive);
            setDb((prev) =>
              prev
                ? {
                    ...prev,
                    items: prev.items.map((it) =>
                      it.id === target.id ? { ...it, isActive: !target.isActive } : it
                    ),
                  }
                : prev
            );
            pushToast(
              'info',
              target.isActive
                ? `${target.sku} dinonaktifkan.`
                : `${target.sku} diaktifkan kembali.`
            );
            void refreshAfterWrite();
          } catch (err) {
            handleWriteError(err);
          } finally {
            inFlightOpsRef.current.delete(opKey);
          }
        }}
        title={
          toggleActiveTarget?.isActive ? 'Nonaktifkan Barang?' : 'Aktifkan Kembali Barang?'
        }
        description={
          toggleActiveTarget?.isActive
            ? `Barang ${toggleActiveTarget.sku} hanya dapat dinonaktifkan bila saldo stok bernilai 0. Riwayat transaksi tetap tersimpan utuh.`
            : `Barang ${toggleActiveTarget?.sku} akan kembali muncul di katalog aktif dan transaksi.`
        }
        confirmLabel={toggleActiveTarget?.isActive ? 'Nonaktifkan' : 'Aktifkan'}
        danger={Boolean(toggleActiveTarget?.isActive)}
      />

      <PrintRoot
        doc={printDoc}
        settings={effectiveSettings}
        items={db.items}
        batches={db.batches}
        locations={db.locations}
        transactions={txRows}
        purchaseRequests={db.purchaseRequests}
        stockCardSummaryOverride={
          printDoc?.kind === 'stock-card'
            ? (stockCardBatchSummaries?.[printDoc.itemId] ?? stockCardSummary)
            : null
        }
        stockCardBatchSummaries={
          printDoc?.kind === 'stock-cards' ? stockCardBatchSummaries : null
        }
      />

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <StokCekApp />
    </ErrorBoundary>
  );
}
