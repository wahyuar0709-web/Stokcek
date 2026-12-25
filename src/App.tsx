import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { UpsertItemPayload } from './data/repository';
import { classifyExpiry, formatDateTimeID, getTodayWIB } from './domain/dates';
import { isPositionExpired, sortPositionsFEFO } from './domain/fefo';
import { formatQty } from './domain/qty';
import { canWrite } from './domain/validation';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { useTheme } from './hooks/useTheme';
import { api, ApiError } from './services/api';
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
import type {
  AppNotification,
  AppRoute,
  AuthUser,
  InventoryItem,
  PrintDocument,
  PurchaseRequest,
  PurchaseRequestStatus,
  SyncQueueItem,
  WarehouseDatabase,
  WarehouseLocation,
  WarehouseSettings,
} from './types/inventory';
import { compressImageFile } from './utils/imageCompress';
import { AppShell } from './components/layout/AppShell';
import { CameraScannerModal } from './components/modals/CameraScannerModal';
import { ItemDetailDrawer } from './components/modals/ItemDetailDrawer';
import {
  ItemFormModal,
  type PendingPhotoUpload,
} from './components/modals/ItemFormModal';
import { OfflineQueueDrawer } from './components/modals/OfflineQueueDrawer';
import {
  TransactionModal,
  type ReceiptAttachment,
  type TxModalMode,
} from './components/modals/TransactionModal';
import { PrintRoot } from './components/print/PrintRoot';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { ConfirmModal, Modal } from './components/ui/Modal';
import { RackCode } from './components/ui/RackCode';
import { ToastContainer, type ToastMessage } from './components/ui/Toast';
import { AuthView } from './views/AuthView';
import { DashboardView } from './views/DashboardView';
import { InventoryView } from './views/InventoryView';
import { LabelsPrintView } from './views/LabelsPrintView';
import { OpnameView } from './views/OpnameView';
import { ReorderPRView } from './views/ReorderPRView';
import { SettingsView } from './views/SettingsView';
import { StockCardView } from './views/StockCardView';
import { TransactionsView } from './views/TransactionsView';

function StokCekApp() {
  const isOnline = useOnlineStatus();
  const { theme, toggleTheme } = useTheme();

  // Auth & boot state
  const [bootLoading, setBootLoading] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [allowDemoReset, setAllowDemoReset] = useState(false);
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [db, setDb] = useState<WarehouseDatabase | null>(null);

  // Navigation & UI state
  const [route, setRoute] = useState<AppRoute>('dashboard');
  const [globalSearch, setGlobalSearch] = useState('');
  const [inventoryStatusPreset, setInventoryStatusPreset] = useState<'all' | 'low' | 'out' | 'fefo'>('all');
  const [stockCardItemId, setStockCardItemId] = useState<string | undefined>(undefined);
  const [labelsItemId, setLabelsItemId] = useState<string | undefined>(undefined);

  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [itemFormOpen, setItemFormOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<InventoryItem | null>(null);
  const [txModal, setTxModal] = useState<{
    open: boolean;
    mode: TxModalMode;
    outSubMode?: 'normal_fefo' | 'quarantine_scrap';
    itemId?: string;
    prId?: string;
    posId?: string;
  }>({ open: false, mode: 'IN' });

  const [scannerOpen, setScannerOpen] = useState(false);
  const [scannerTarget, setScannerTarget] = useState<'global' | 'tx'>('global');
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

  const [readNotifIds, setReadNotifIds] = useState<Set<string>>(() => new Set());
  const [toggleActiveTarget, setToggleActiveTarget] = useState<InventoryItem | null>(null);
  const [printDoc, setPrintDoc] = useState<PrintDocument | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const pushToast = useCallback((type: ToastMessage['type'], message: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev, { id, type, message }]);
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

  const handleAuthenticated = useCallback(
    async (user: AuthUser) => {
      setLogoutPending(false);
      saveOfflineProfile(user);
      needsOnlineRevalidateRef.current = false;
      currentUserIdRef.current = user.id;
      setCurrentUser(user);
      setNeedsSetup(false);
      await refreshOutbox(user.id);
      try {
        const res = await api.getState();
        applyServerDb(res.db, user.id);
      } catch (err) {
        const cached = await loadCachedWarehouseSnapshot(user.id);
        if (cached) {
          setDb(cached);
          pushToast('warning', 'Memuat snapshot offline terakhir dari perangkat.');
        } else {
          pushToast(
            'error',
            err instanceof Error ? err.message : 'Gagal memuat data gudang.'
          );
        }
      }
    },
    [applyServerDb, pushToast, refreshOutbox]
  );

  const tryOpenOfflineSession = useCallback(async (): Promise<boolean> => {
    if (isLogoutPending()) return false;
    const profile = loadOfflineProfile();
    if (!profile) return false;
    const cached = await loadCachedWarehouseSnapshot(profile.id);
    if (!cached) return false;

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
    setNeedsSetup(false);
    setDb(cached);
    await refreshOutbox(offlineUser.id);
    pushToast('warning', 'Mode offline — menampilkan snapshot terakhir dari perangkat.');
    return true;
  }, [pushToast, refreshOutbox]);

  const loadAuthStatus = useCallback(async () => {
    setBootLoading(true);
    setBootError(null);
    try {
      // 2a: If a previous offline logout is pending, try logging out first and NEVER auto-login
      if (isLogoutPending()) {
        clearOfflineProfile();
        try {
          await api.logout();
          setLogoutPending(false);
        } catch (err) {
          if (!(err instanceof ApiError && err.isNetwork)) {
            setLogoutPending(false);
          }
        }
        try {
          const status = await api.authStatus();
          setNeedsSetup(status.needsSetup);
          setAllowDemoReset(Boolean(status.allowDemoReset));
        } catch {
          setNeedsSetup(false);
        }
        currentUserIdRef.current = null;
        setCurrentUser(null);
        setDb(null);
        setOutboxItems([]);
        return;
      }

      const status = await api.authStatus();
      setNeedsSetup(status.needsSetup);
      setAllowDemoReset(Boolean(status.allowDemoReset));
      if (!status.needsSetup) {
        try {
          const meRes = await api.me();
          await handleAuthenticated(meRes.user);
        } catch (err) {
          if (err instanceof ApiError && err.isNetwork) {
            const opened = await tryOpenOfflineSession();
            if (!opened) {
              setBootError(err.message);
            }
          } else {
            // 401 or invalid session — clear offline profile and stay on AuthView
            clearOfflineProfile();
          }
        }
      }
    } catch (err) {
      if (err instanceof ApiError && err.isNetwork) {
        const opened = await tryOpenOfflineSession();
        if (opened) return;
      }
      setBootError(
        err instanceof Error
          ? err.message
          : 'Gagal terhubung ke server StokCek. Pastikan server aktif.'
      );
    } finally {
      setBootLoading(false);
    }
  }, [handleAuthenticated, tryOpenOfflineSession]);

  // 2b: Run boot strictly once on mount
  useEffect(() => {
    void loadAuthStatus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleLogout = useCallback(async () => {
    const prevUid = currentUserIdRef.current;
    try {
      await api.logout();
      setLogoutPending(false);
    } catch (err) {
      if (err instanceof ApiError && err.isNetwork) {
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
    currentUserIdRef.current = null;
    setCurrentUser(null);
    setDb(null);
    setOutboxItems([]);
    setSelectedItemId(null);
    setItemFormOpen(false);
    setTxModal({ open: false, mode: 'IN' });
    setOutboxOpen(false);
    setRoute('dashboard');
    setGlobalSearch('');
    setReadNotifIds(new Set());
  }, []);

  // Handle expired/revoked session token gracefully
  const handleApiError = useCallback(
    (err: unknown): string => {
      if (err instanceof ApiError && err.status === 401) {
        pushToast('warning', 'Sesi login Anda berakhir. Silakan masuk kembali.');
        void handleLogout();
        return 'Sesi berakhir.';
      }
      const msg = err instanceof Error ? err.message : String(err);
      pushToast('error', msg);
      return msg;
    },
    [handleLogout, pushToast]
  );

  // Flush offline outbox FIFO (scoped strictly to the logged-in user)
  const syncOutbox = useCallback(
    async (silent = false) => {
      const uid = currentUserIdRef.current;
      if (!uid || syncingRef.current) return;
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
      let latestDb: WarehouseDatabase | null = null;

      try {
        for (const entry of pending) {
          const markSyncing: SyncQueueItem = { ...entry, status: 'syncing' };
          await putOutboxItem(markSyncing);
          setOutboxItems((prev) =>
            prev.map((x) => (x.idempotencyKey === entry.idempotencyKey ? markSyncing : x))
          );

          try {
            if (entry.kind === 'receive') {
              const res = await api.receiveStock(entry.payload);
              latestDb = res.db;
              if (entry.receiptBlob && entry.receiptMime && res.txId) {
                try {
                  await api.uploadMedia('receipt', res.txId, entry.receiptBlob, entry.receiptMime);
                  const refreshed = await api.getState();
                  latestDb = refreshed.db;
                } catch {
                  // Transaction itself already synced safely
                }
              }
            } else if (entry.kind === 'issue') {
              const res = await api.issueStock(entry.payload);
              latestDb = res.db;
            } else if (entry.kind === 'transfer') {
              const res = await api.transferStock(entry.payload);
              latestDb = res.db;
            } else {
              const res = await api.toggleQuarantine(
                entry.payload as {
                  posId: string;
                  target: 'active' | 'quarantine';
                  reason: string;
                }
              );
              latestDb = res.db;
            }
            await deleteOutboxItem(entry.idempotencyKey);
            syncedCount++;
          } catch (err) {
            if (err instanceof ApiError && err.isNetwork) {
              const backToPending: SyncQueueItem = {
                ...entry,
                status: 'pending',
                errorMessage: 'Koneksi kembali terputus. Akan dicoba lagi saat online.',
              };
              await putOutboxItem(backToPending);
              break;
            }
            if (err instanceof ApiError && err.status === 401) {
              await putOutboxItem({ ...entry, status: 'pending' });
              handleApiError(err);
              return;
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

        if (latestDb) {
          applyServerDb(latestDb, uid);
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
    [applyServerDb, handleApiError, pushToast, refreshOutbox]
  );

  // Auto-sync once when authenticated while online, or revalidate & sync on offline -> online transition
  useEffect(() => {
    const wasOnline = prevOnlineRef.current;
    prevOnlineRef.current = isOnline;

    if (!currentUser) {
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
          const meRes = await api.me();
          saveOfflineProfile(meRes.user);
          needsOnlineRevalidateRef.current = false;
          currentUserIdRef.current = meRes.user.id;
          setCurrentUser(meRes.user);
          const stateRes = await api.getState();
          applyServerDb(stateRes.db, meRes.user.id);
          await syncOutbox(true);
        } catch (err) {
          if (err instanceof ApiError && err.status === 401) {
            clearOfflineProfile();
            pushToast('warning', 'Sesi login Anda berakhir. Silakan masuk kembali.');
            void handleLogout();
          }
        }
      })();
      return;
    }

    void syncOutbox(true);
  }, [applyServerDb, currentUser, handleLogout, isOnline, pushToast, syncOutbox]);

  // Trigger window.print cleanly once PrintRoot commits
  useEffect(() => {
    if (!printDoc) return;
    let timer: number | undefined;
    const frame = window.requestAnimationFrame(() => {
      timer = window.setTimeout(() => {
        window.print();
      }, 120);
    });
    return () => {
      window.cancelAnimationFrame(frame);
      if (timer !== undefined) window.clearTimeout(timer);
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

    const matchedItem = db.items.find((i) => i.sku.toUpperCase() === code);
    if (matchedItem) {
      if (scannerTarget === 'tx' && txModal.open) {
        setTxModal((prev) => ({ ...prev, itemId: matchedItem.id }));
        pushToast('success', `Barang dipilih: ${matchedItem.sku} — ${matchedItem.name}`);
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
    if (matchedLoc) {
      setScanResult({ kind: 'rack', location: matchedLoc });
      return;
    }

    setScanResult({ kind: 'unknown', code });
  };

  // --- Server API Mutation Handlers ---
  const handleUpdateSettings = async (
    patch: Partial<WarehouseSettings>
  ): Promise<string | null> => {
    try {
      const res = await api.updateSettings(patch);
      applyServerDb(res.db);
      pushToast('success', 'Pengaturan berhasil disimpan.');
      return null;
    } catch (err) {
      return handleApiError(err);
    }
  };

  const handleSaveItem = async (
    payload: UpsertItemPayload,
    pendingPhoto?: PendingPhotoUpload | null
  ): Promise<string | null> => {
    try {
      const res = await api.saveItem(payload as unknown as Record<string, unknown>);
      applyServerDb(res.db);

      if (pendingPhoto && res.itemId) {
        try {
          await api.uploadMedia(
            'item',
            res.itemId,
            pendingPhoto.blob,
            pendingPhoto.mimeType
          );
          const refreshed = await api.getState();
          applyServerDb(refreshed.db);
        } catch (photoErr) {
          pushToast(
            'warning',
            `Barang tersimpan, tetapi foto gagal diunggah: ${
              photoErr instanceof Error ? photoErr.message : 'coba unggah ulang dari detail barang'
            }.`
          );
        }
      }

      pushToast(
        'success',
        payload.id ? `Barang ${res.sku} diperbarui.` : `Barang ${res.sku} ditambahkan.`
      );
      return null;
    } catch (err) {
      return handleApiError(err);
    }
  };

  const handleUploadItemPhoto = async (itemId: string, file: File) => {
    try {
      const compressed = await compressImageFile(file, 'item');
      await api.uploadMedia('item', itemId, compressed.blob, compressed.mimeType);
      const refreshed = await api.getState();
      applyServerDb(refreshed.db);
      pushToast('success', `Foto barang diperbarui (${Math.round(compressed.sizeBytes / 1024)} KB).`);
    } catch (err) {
      handleApiError(err);
    }
  };

  const handleDeleteItemPhoto = async (mediaId: string) => {
    try {
      await api.deleteMedia(mediaId);
      const refreshed = await api.getState();
      applyServerDb(refreshed.db);
      pushToast('info', 'Foto barang dihapus.');
    } catch (err) {
      handleApiError(err);
    }
  };

  const enqueueOffline = async (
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
    const sku = db?.items.find((i) => i.id === payload.itemId)?.sku ?? 'ITEM';
    if (!isOnline) {
      await enqueueOffline(
        'receive',
        payload.idempotencyKey,
        `IN ${sku} (+${payload.qty})`,
        payload,
        receiptPhoto
      );
      return null;
    }

    try {
      const res = await api.receiveStock(payload);
      if (res.duplicate) {
        pushToast('warning', 'Transaksi sudah pernah tercatat (dicegah idempotency).');
        return null;
      }
      applyServerDb(res.db);
      if (receiptPhoto && res.txId) {
        try {
          await api.uploadMedia(
            'receipt',
            res.txId,
            receiptPhoto.blob,
            receiptPhoto.mimeType
          );
          const refreshed = await api.getState();
          applyServerDb(refreshed.db);
        } catch {
          pushToast('warning', 'Barang masuk tercatat, namun foto surat jalan gagal diunggah.');
        }
      }
      pushToast('success', 'Barang masuk berhasil dicatat.');
      return null;
    } catch (err) {
      if (err instanceof ApiError && err.isNetwork) {
        await enqueueOffline(
          'receive',
          payload.idempotencyKey,
          `IN ${sku} (+${payload.qty})`,
          payload,
          receiptPhoto
        );
        return null;
      }
      return handleApiError(err);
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
    const sku = db?.items.find((i) => i.id === payload.itemId)?.sku ?? 'ITEM';
    if (!isOnline) {
      await enqueueOffline(
        'issue',
        payload.idempotencyKey,
        `OUT ${sku} (−${payload.qty})`,
        payload
      );
      return null;
    }

    try {
      const res = await api.issueStock(payload);
      if (res.duplicate) {
        pushToast('warning', 'Transaksi sudah pernah tercatat (dicegah idempotency).');
        return null;
      }
      applyServerDb(res.db);
      pushToast(
        'success',
        res.count > 1
          ? `Barang keluar dicatat (auto-split FEFO ke ${res.count} batch).`
          : 'Barang keluar berhasil dicatat.'
      );
      return null;
    } catch (err) {
      if (err instanceof ApiError && err.isNetwork) {
        await enqueueOffline(
          'issue',
          payload.idempotencyKey,
          `OUT ${sku} (−${payload.qty})`,
          payload
        );
        return null;
      }
      return handleApiError(err);
    }
  };

  const handleTransfer = async (payload: {
    idempotencyKey: string;
    posId: string;
    toLocationCode: string;
    qty: number;
    referenceDoc: string;
    notes: string;
  }): Promise<string | null> => {
    if (!isOnline) {
      await enqueueOffline(
        'transfer',
        payload.idempotencyKey,
        `TRANSFER → ${payload.toLocationCode} (${payload.qty})`,
        payload
      );
      return null;
    }

    try {
      const res = await api.transferStock(payload);
      applyServerDb(res.db);
      pushToast('success', 'Transfer antar lokasi bin berhasil.');
      return null;
    } catch (err) {
      if (err instanceof ApiError && err.isNetwork) {
        await enqueueOffline(
          'transfer',
          payload.idempotencyKey,
          `TRANSFER → ${payload.toLocationCode} (${payload.qty})`,
          payload
        );
        return null;
      }
      return handleApiError(err);
    }
  };

  const handleToggleQuarantine = async (
    posId: string,
    target: 'active' | 'quarantine',
    reason: string
  ): Promise<string | null> => {
    try {
      const res = await api.toggleQuarantine({ posId, target, reason });
      applyServerDb(res.db);
      pushToast(
        'success',
        target === 'quarantine'
          ? 'Batch dipindahkan ke status Karantina.'
          : 'Batch dikembalikan ke status Aktif.'
      );
      return null;
    } catch (err) {
      return handleApiError(err);
    }
  };

  const handleCreateSession = async (payload: {
    title: string;
    scopeType: 'all' | 'zone' | 'category' | 'critical';
    scopeValue: string;
  }) => {
    try {
      const res = await api.createOpname(payload);
      applyServerDb(res.db);
      pushToast('success', `Sesi opname ${res.sessionCode} dibuat.`);
      return { error: null, sessionId: res.sessionId };
    } catch (err) {
      return { error: handleApiError(err) };
    }
  };

  const handleUpdateOpnameEntry = async (
    sessionId: string,
    entryId: string,
    physicalQty: number | null,
    reason: string
  ): Promise<string | null> => {
    try {
      const res = await api.updateOpnameEntry(sessionId, entryId, physicalQty, reason);
      applyServerDb(res.db);
      return null;
    } catch (err) {
      return handleApiError(err);
    }
  };

  const handlePostSession = async (sessionId: string): Promise<string | null> => {
    try {
      const res = await api.postOpname(sessionId);
      applyServerDb(res.db);
      pushToast(
        res.conflictCount > 0 ? 'warning' : 'success',
        res.conflictCount > 0
          ? `Opname diposting (${res.adjustedCount} penyesuaian, ${res.conflictCount} konflik live terdeteksi & disesuaikan).`
          : `Opname selesai & dikunci (${res.adjustedCount} penyesuaian).`
      );
      return null;
    } catch (err) {
      return handleApiError(err);
    }
  };

  const handleCancelSession = async (sessionId: string): Promise<string | null> => {
    try {
      const res = await api.cancelOpname(sessionId);
      applyServerDb(res.db);
      pushToast('info', 'Sesi opname dibatalkan.');
      return null;
    } catch (err) {
      return handleApiError(err);
    }
  };

  const handleCreatePR = async (payload: {
    itemId: string;
    requestedQty: number;
    notes: string;
    supplierName?: string;
  }): Promise<string | null> => {
    try {
      const res = await api.createPR(payload);
      applyServerDb(res.db);
      pushToast('success', `Draft PR ${res.prNumber} berhasil dibuat.`);
      return null;
    } catch (err) {
      return handleApiError(err);
    }
  };

  const handleUpdatePRStatus = async (
    prId: string,
    nextStatus: PurchaseRequestStatus
  ): Promise<string | null> => {
    try {
      const res = await api.updatePRStatus(prId, nextStatus);
      applyServerDb(res.db);
      pushToast('success', 'Status PR berhasil diperbarui.');
      return null;
    } catch (err) {
      return handleApiError(err);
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
    try {
      const res = await api.saveLocation(loc);
      applyServerDb(res.db);
      pushToast(
        'success',
        loc.originalCode
          ? `Lokasi ${loc.code.toUpperCase()} diperbarui.`
          : `Lokasi ${loc.code.toUpperCase()} disimpan.`
      );
      return null;
    } catch (err) {
      return handleApiError(err);
    }
  };

  const handleDeleteLocation = async (code: string): Promise<string | null> => {
    try {
      const res = await api.deleteLocation(code);
      applyServerDb(res.db);
      pushToast('info', `Lokasi ${code} dihapus.`);
      return null;
    } catch (err) {
      return handleApiError(err);
    }
  };

  const handleExportJSON = async () => {
    try {
      const json = await api.exportBackup();
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `stokcek-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      pushToast('success', 'Backup JSON database berhasil diunduh.');
    } catch (err) {
      handleApiError(err);
    }
  };

  const handleImportJSON = async (raw: string): Promise<string | null> => {
    try {
      const res = await api.importBackup(raw);
      applyServerDb(res.db);
      setSelectedItemId(null);
      pushToast('success', 'Backup JSON berhasil dipulihkan.');
      return null;
    } catch (err) {
      return handleApiError(err);
    }
  };

  const handleResetSeed = async () => {
    try {
      const res = await api.resetSeed();
      applyServerDb(res.db);
      setSelectedItemId(null);
      pushToast('success', 'Database direset ke data contoh PT Rayard Deli Indonesia.');
    } catch (err) {
      handleApiError(err);
    }
  };

  const openStockCardFor = (id: string) => {
    setStockCardItemId(id);
    setSelectedItemId(null);
    setRoute('stock-card');
  };

  const openLabelsFor = (id: string) => {
    setLabelsItemId(id);
    setSelectedItemId(null);
    setRoute('labels');
  };

  // --- Boot & Auth Screens ---
  if (bootLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--color-bg-canvas)] text-sm text-[var(--color-text-secondary)]">
        Menghubungkan ke server StokCek...
      </div>
    );
  }

  if (bootError) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--color-bg-canvas)] px-4">
        <div className="max-w-md w-full rounded-2xl border border-[var(--color-border-default)] bg-[var(--color-bg-surface)] p-6 text-center space-y-4">
          <h1 className="text-lg font-bold text-[var(--color-text-primary)]">
            Tidak Dapat Terhubung ke Server
          </h1>
          <p className="text-xs leading-relaxed text-[var(--color-text-secondary)]">
            {bootError}
          </p>
          <button
            type="button"
            onClick={() => void loadAuthStatus()}
            className="min-h-[44px] rounded-lg bg-[var(--color-primary)] px-5 text-sm font-semibold text-[var(--color-on-primary)]"
          >
            Coba Lagi
          </button>
        </div>
      </div>
    );
  }

  if (!currentUser) {
    return (
      <>
        <AuthView needsSetup={needsSetup} onAuthenticated={(u) => void handleAuthenticated(u)} />
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  if (!db || !effectiveSettings) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--color-bg-canvas)] text-sm text-[var(--color-text-secondary)]">
        Memuat data inventaris gudang...
      </div>
    );
  }

  return (
    <>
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
      >
        {route === 'dashboard' && (
          <DashboardView
            items={db.items}
            batches={db.batches}
            transactions={db.transactions}
            purchaseRequests={db.purchaseRequests}
            warnDays={effectiveSettings.expiryWarnDays}
            cautionDays={effectiveSettings.expiryCautionDays}
            canEdit={canEdit}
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
          />
        )}

        {route === 'transactions' && (
          <TransactionsView
            transactions={db.transactions}
            canEdit={canEdit}
            onOpenTx={(mode) => setTxModal({ open: true, mode })}
            onSelectItem={setSelectedItemId}
          />
        )}

        {route === 'opname' && (
          <OpnameView
            sessions={db.stockCounts}
            batches={db.batches}
            locations={db.locations}
            canEdit={canEdit}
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
            onCreatePR={handleCreatePR}
            onUpdatePRStatus={handleUpdatePRStatus}
            onReceiveFromPR={handleReceiveFromPR}
            onPrintPRs={(prIds) => setPrintDoc({ kind: 'purchase-requests', prIds })}
          />
        )}

        {route === 'stock-card' && (
          <StockCardView
            key={stockCardItemId ?? 'default'}
            items={db.items}
            batches={db.batches}
            transactions={db.transactions}
            companyName={effectiveSettings.companyName}
            initialItemId={stockCardItemId}
            onPrint={(itemId, startDate, endDate) =>
              setPrintDoc({ kind: 'stock-card', itemId, startDate, endDate })
            }
          />
        )}

        {route === 'labels' && (
          <LabelsPrintView
            key={labelsItemId ?? 'default'}
            items={db.items}
            locations={db.locations}
            companyName={effectiveSettings.companyName}
            initialItemId={labelsItemId}
            onPrintLabels={(itemIds, format, copies) =>
              setPrintDoc({ kind: 'labels', itemIds, format, copies })
            }
            onPrintRackLabels={(locationCodes, format, copies) =>
              setPrintDoc({ kind: 'rack-labels', locationCodes, format, copies })
            }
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
            onDeleteLocation={handleDeleteLocation}
            onExportJSON={handleExportJSON}
            onImportJSON={handleImportJSON}
            onResetSeed={handleResetSeed}
            allowDemoReset={allowDemoReset}
          />
        )}
      </AppShell>

      <ItemDetailDrawer
        item={selectedItem}
        batches={db.batches}
        warnDays={effectiveSettings.expiryWarnDays}
        cautionDays={effectiveSettings.expiryCautionDays}
        canEdit={canEdit}
        isAdmin={Boolean(isAdmin)}
        onClose={() => setSelectedItemId(null)}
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
        onUploadItemPhoto={handleUploadItemPhoto}
        onDeleteItemPhoto={handleDeleteItemPhoto}
        onToggleQuarantine={handleToggleQuarantine}
        onToggleActive={(it) => setToggleActiveTarget(it)}
      />

      <ItemFormModal
        open={itemFormOpen}
        onClose={() => setItemFormOpen(false)}
        editingItem={editingItem}
        locations={db.locations}
        isAdmin={Boolean(isAdmin)}
        onSave={handleSaveItem}
      />

      <TransactionModal
        open={txModal.open}
        onClose={() => setTxModal((prev) => ({ ...prev, open: false, outSubMode: 'normal_fefo' }))}
        initialMode={txModal.mode}
        initialOutSubMode={txModal.outSubMode}
        initialItemId={txModal.itemId}
        initialPrId={txModal.prId}
        initialPosId={txModal.posId}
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
        onScanNext={() => {
          setTxModal((prev) => ({ ...prev, open: false, outSubMode: 'normal_fefo' }));
          setScannerTarget('global');
          setScannerOpen(true);
        }}
        onReceive={handleReceive}
        onIssue={handleIssue}
        onTransfer={handleTransfer}
      />

      <CameraScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onDetected={handleBarcodeDetected}
      />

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
              <RackCode code={scanResult.location.code} size="lg" />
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
          try {
            const res = await api.setItemActive(
              toggleActiveTarget.id,
              !toggleActiveTarget.isActive
            );
            applyServerDb(res.db);
            pushToast(
              'info',
              toggleActiveTarget.isActive
                ? `${toggleActiveTarget.sku} dinonaktifkan.`
                : `${toggleActiveTarget.sku} diaktifkan kembali.`
            );
          } catch (err) {
            handleApiError(err);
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
        transactions={db.transactions}
        purchaseRequests={db.purchaseRequests}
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
