import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  cancelStockCountOp,
  createPurchaseRequestOp,
  createStockCountOp,
  deleteLocationOp,
  DomainError,
  exportDatabaseJSON,
  importDatabaseJSON,
  issueStockOp,
  loadDatabase,
  postStockCountOp,
  receiveStockOp,
  saveDatabase,
  setItemActiveOp,
  toggleQuarantineOp,
  transferStockOp,
  updatePRStatusOp,
  updateSettingsOp,
  updateStockCountEntryOp,
  upsertItemOp,
  upsertLocationOp,
  type UpsertItemPayload,
} from './data/repository';
import { createSeedDatabase } from './data/seed';
import { canWrite } from './domain/validation';
import { useTheme } from './hooks/useTheme';
import type {
  AppRoute,
  InventoryItem,
  PrintDocument,
  PurchaseRequest,
  PurchaseRequestStatus,
  UserRole,
  WarehouseDatabase,
  WarehouseLocation,
  WarehouseSettings,
} from './types/inventory';
import { AppShell } from './components/layout/AppShell';
import { ItemDetailDrawer } from './components/modals/ItemDetailDrawer';
import { ItemFormModal } from './components/modals/ItemFormModal';
import {
  TransactionModal,
  type TxModalMode,
} from './components/modals/TransactionModal';
import { PrintRoot } from './components/print/PrintRoot';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { ConfirmModal } from './components/ui/Modal';
import { ToastContainer, type ToastMessage } from './components/ui/Toast';
import { DashboardView } from './views/DashboardView';
import { InventoryView } from './views/InventoryView';
import { LabelsPrintView } from './views/LabelsPrintView';
import { OpnameView } from './views/OpnameView';
import { ReorderPRView } from './views/ReorderPRView';
import { SettingsView } from './views/SettingsView';
import { StockCardView } from './views/StockCardView';
import { TransactionsView } from './views/TransactionsView';

function StokCekApp() {
  const [db, setDb] = useState<WarehouseDatabase>(() => loadDatabase());
  const { theme, toggleTheme } = useTheme();
  const [route, setRoute] = useState<AppRoute>('dashboard');
  const [globalSearch, setGlobalSearch] = useState('');
  const [inventoryStatusPreset, setInventoryStatusPreset] = useState<'all' | 'low' | 'out'>('all');
  const [stockCardItemId, setStockCardItemId] = useState<string | undefined>(undefined);
  const [labelsItemId, setLabelsItemId] = useState<string | undefined>(undefined);

  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [itemFormOpen, setItemFormOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<InventoryItem | null>(null);
  const [txModal, setTxModal] = useState<{
    open: boolean;
    mode: TxModalMode;
    itemId?: string;
    prId?: string;
    posId?: string;
  }>({ open: false, mode: 'IN' });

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

  const commitDb = useCallback(
    (next: WarehouseDatabase): string | null => {
      try {
        saveDatabase(next);
        setDb(next);
        return null;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Gagal menyimpan ke penyimpanan lokal.';
        pushToast('error', msg);
        return msg;
      }
    },
    [pushToast]
  );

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

  const canEdit = canWrite(db.settings.activeRole);

  const selectedItem = useMemo(
    () => db.items.find((i) => i.id === selectedItemId) ?? null,
    [db.items, selectedItemId]
  );

  const reorderAlertCount = useMemo(
    () =>
      db.items.filter((i) => i.isActive && i.currentStock <= i.reorderPoint).length,
    [db.items]
  );

  const activeOpnameCount = useMemo(
    () =>
      db.stockCounts.filter(
        (s) => s.status === 'in_progress' || s.status === 'draft'
      ).length,
    [db.stockCounts]
  );

  const handleError = (err: unknown): string => {
    const msg = err instanceof DomainError || err instanceof Error ? err.message : String(err);
    pushToast('error', msg);
    return msg;
  };

  const handleRoleChange = (role: UserRole) => {
    try {
      const next = updateSettingsOp(db, { activeRole: role });
      commitDb(next);
      pushToast('info', `Peran aktif diubah menjadi ${role.toUpperCase()}.`);
    } catch (err) {
      handleError(err);
    }
  };

  const handleUpdateSettings = (patch: Partial<WarehouseSettings>): string | null => {
    try {
      const next = updateSettingsOp(db, patch);
      const err = commitDb(next);
      if (!err) pushToast('success', 'Pengaturan berhasil disimpan.');
      return err;
    } catch (err) {
      return handleError(err);
    }
  };

  const handleSaveItem = (payload: UpsertItemPayload): string | null => {
    try {
      const { db: next, item } = upsertItemOp(db, payload);
      const err = commitDb(next);
      if (!err) {
        pushToast(
          'success',
          payload.id ? `Barang ${item.sku} diperbarui.` : `Barang ${item.sku} ditambahkan.`
        );
      }
      return err;
    } catch (err) {
      return handleError(err);
    }
  };

  const handleReceive = (payload: Parameters<typeof receiveStockOp>[1]): string | null => {
    try {
      const { db: next, duplicate } = receiveStockOp(db, payload);
      if (duplicate) {
        pushToast('warning', 'Transaksi sudah pernah tercatat (dicegah idempotency).');
        return null;
      }
      const err = commitDb(next);
      if (!err) pushToast('success', 'Barang masuk berhasil dicatat.');
      return err;
    } catch (err) {
      return handleError(err);
    }
  };

  const handleIssue = (payload: Parameters<typeof issueStockOp>[1]): string | null => {
    try {
      const { db: next, txs, duplicate } = issueStockOp(db, payload);
      if (duplicate) {
        pushToast('warning', 'Transaksi sudah pernah tercatat (dicegah idempotency).');
        return null;
      }
      const err = commitDb(next);
      if (!err) {
        pushToast(
          'success',
          txs.length > 1
            ? `Barang keluar dicatat (auto-split FEFO ke ${txs.length} batch).`
            : 'Barang keluar berhasil dicatat.'
        );
      }
      return err;
    } catch (err) {
      return handleError(err);
    }
  };

  const handleTransfer = (payload: Parameters<typeof transferStockOp>[1]): string | null => {
    try {
      const { db: next } = transferStockOp(db, payload);
      const err = commitDb(next);
      if (!err) pushToast('success', 'Transfer antar lokasi bin berhasil.');
      return err;
    } catch (err) {
      return handleError(err);
    }
  };

  const handleToggleQuarantine = (
    posId: string,
    target: 'active' | 'quarantine',
    reason: string
  ): string | null => {
    try {
      const next = toggleQuarantineOp(db, posId, target, reason);
      const err = commitDb(next);
      if (!err) {
        pushToast(
          'success',
          target === 'quarantine'
            ? 'Batch dipindahkan ke status Karantina.'
            : 'Batch dikembalikan ke status Aktif.'
        );
      }
      return err;
    } catch (err) {
      return handleError(err);
    }
  };

  const handleCreateSession = (payload: Parameters<typeof createStockCountOp>[1]) => {
    try {
      const { db: next, session } = createStockCountOp(db, payload);
      const err = commitDb(next);
      if (!err) pushToast('success', `Sesi opname ${session.code} dibuat.`);
      return { error: err, sessionId: session.id };
    } catch (err) {
      return { error: handleError(err) };
    }
  };

  const handleUpdateOpnameEntry = (
    sessionId: string,
    entryId: string,
    physicalQty: number | null,
    reason: string
  ): string | null => {
    try {
      const next = updateStockCountEntryOp(db, sessionId, entryId, physicalQty, reason);
      return commitDb(next);
    } catch (err) {
      return handleError(err);
    }
  };

  const handlePostSession = (sessionId: string): string | null => {
    try {
      const { db: next, adjustedCount, conflictCount } = postStockCountOp(db, sessionId);
      const err = commitDb(next);
      if (!err) {
        pushToast(
          conflictCount > 0 ? 'warning' : 'success',
          conflictCount > 0
            ? `Opname diposting (${adjustedCount} penyesuaian, ${conflictCount} konflik live terdeteksi & disesuaikan).`
            : `Opname selesai & dikunci (${adjustedCount} penyesuaian).`
        );
      }
      return err;
    } catch (err) {
      return handleError(err);
    }
  };

  const handleCancelSession = (sessionId: string): string | null => {
    try {
      const next = cancelStockCountOp(db, sessionId);
      const err = commitDb(next);
      if (!err) pushToast('info', 'Sesi opname dibatalkan.');
      return err;
    } catch (err) {
      return handleError(err);
    }
  };

  const handleCreatePR = (payload: Parameters<typeof createPurchaseRequestOp>[1]): string | null => {
    try {
      const { db: next, pr } = createPurchaseRequestOp(db, payload);
      const err = commitDb(next);
      if (!err) pushToast('success', `Draft PR ${pr.prNumber} berhasil dibuat.`);
      return err;
    } catch (err) {
      return handleError(err);
    }
  };

  const handleUpdatePRStatus = (
    prId: string,
    nextStatus: PurchaseRequestStatus
  ): string | null => {
    try {
      const next = updatePRStatusOp(db, prId, nextStatus);
      const err = commitDb(next);
      if (!err) pushToast('success', 'Status PR berhasil diperbarui.');
      return err;
    } catch (err) {
      return handleError(err);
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

  const handleSaveLocation = (
    loc: Omit<WarehouseLocation, 'code'> & { code: string }
  ): string | null => {
    try {
      const next = upsertLocationOp(db, loc);
      const err = commitDb(next);
      if (!err) pushToast('success', `Lokasi ${loc.code.toUpperCase()} disimpan.`);
      return err;
    } catch (err) {
      return handleError(err);
    }
  };

  const handleDeleteLocation = (code: string): string | null => {
    try {
      const next = deleteLocationOp(db, code);
      const err = commitDb(next);
      if (!err) pushToast('info', `Lokasi ${code} dihapus.`);
      return err;
    } catch (err) {
      return handleError(err);
    }
  };

  const handleExportJSON = () => {
    const json = exportDatabaseJSON(db);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `stokcek-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    pushToast('success', 'Backup JSON berhasil diunduh.');
  };

  const handleImportJSON = (raw: string): string | null => {
    try {
      const imported = importDatabaseJSON(raw);
      const err = commitDb(imported);
      if (!err) pushToast('success', 'Backup JSON berhasil dipulihkan.');
      return err;
    } catch (err) {
      return handleError(err);
    }
  };

  const handleResetSeed = () => {
    const seed = createSeedDatabase();
    const err = commitDb(seed);
    if (!err) {
      setSelectedItemId(null);
      pushToast('success', 'Database direset ke data contoh PT Rayard Deli Indonesia.');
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

  return (
    <>
      <AppShell
        route={route}
        onNavigate={(nextRoute) => {
          if (nextRoute !== 'inventory') setInventoryStatusPreset('all');
          setRoute(nextRoute);
        }}
        companyName={db.settings.companyName}
        activeRole={db.settings.activeRole}
        operatorName={db.settings.activeOperatorName}
        onRoleChange={handleRoleChange}
        theme={theme}
        onToggleTheme={toggleTheme}
        globalSearch={globalSearch}
        onGlobalSearchChange={setGlobalSearch}
        onSubmitGlobalSearch={() => setRoute('inventory')}
        reorderAlertCount={reorderAlertCount}
        activeOpnameCount={activeOpnameCount}
      >
        {route === 'dashboard' && (
          <DashboardView
            items={db.items}
            batches={db.batches}
            transactions={db.transactions}
            purchaseRequests={db.purchaseRequests}
            warnDays={db.settings.expiryWarnDays}
            cautionDays={db.settings.expiryCautionDays}
            canEdit={canEdit}
            onNavigate={setRoute}
            onOpenTx={(mode, itemId) => setTxModal({ open: true, mode, itemId })}
            onSelectItem={setSelectedItemId}
            onJumpLowStock={() => {
              setInventoryStatusPreset('low');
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
            warnDays={db.settings.expiryWarnDays}
            cautionDays={db.settings.expiryCautionDays}
            canEdit={canEdit}
            onAddItem={() => {
              setEditingItem(null);
              setItemFormOpen(true);
            }}
            onSelectItem={setSelectedItemId}
            onOpenTx={(mode, itemId) => setTxModal({ open: true, mode, itemId })}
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
            companyName={db.settings.companyName}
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
            companyName={db.settings.companyName}
            initialItemId={labelsItemId}
            onPrintLabels={(itemIds, format, copies) =>
              setPrintDoc({ kind: 'labels', itemIds, format, copies })
            }
          />
        )}

        {route === 'settings' && (
          <SettingsView
            settings={db.settings}
            locations={db.locations}
            onUpdateSettings={handleUpdateSettings}
            onSaveLocation={handleSaveLocation}
            onDeleteLocation={handleDeleteLocation}
            onExportJSON={handleExportJSON}
            onImportJSON={handleImportJSON}
            onResetSeed={handleResetSeed}
          />
        )}
      </AppShell>

      <ItemDetailDrawer
        item={selectedItem}
        batches={db.batches}
        warnDays={db.settings.expiryWarnDays}
        cautionDays={db.settings.expiryCautionDays}
        canEdit={canEdit}
        onClose={() => setSelectedItemId(null)}
        onEditItem={(it) => {
          setEditingItem(it);
          setItemFormOpen(true);
        }}
        onOpenTx={(mode, itemId, posId) => setTxModal({ open: true, mode, itemId, posId })}
        onOpenStockCard={openStockCardFor}
        onOpenLabels={openLabelsFor}
        onToggleQuarantine={handleToggleQuarantine}
        onToggleActive={(it) => setToggleActiveTarget(it)}
      />

      <ItemFormModal
        open={itemFormOpen}
        onClose={() => setItemFormOpen(false)}
        editingItem={editingItem}
        locations={db.locations}
        onSave={handleSaveItem}
      />

      <TransactionModal
        open={txModal.open}
        onClose={() => setTxModal((prev) => ({ ...prev, open: false }))}
        initialMode={txModal.mode}
        initialItemId={txModal.itemId}
        initialPrId={txModal.prId}
        initialPosId={txModal.posId}
        items={db.items}
        batches={db.batches}
        locations={db.locations}
        purchaseRequests={db.purchaseRequests}
        defaultDepartment={db.settings.activeDepartment}
        onReceive={handleReceive}
        onIssue={handleIssue}
        onTransfer={handleTransfer}
      />

      <ConfirmModal
        open={Boolean(toggleActiveTarget)}
        onClose={() => setToggleActiveTarget(null)}
        onConfirm={() => {
          if (!toggleActiveTarget) return;
          try {
            const next = setItemActiveOp(
              db,
              toggleActiveTarget.id,
              !toggleActiveTarget.isActive
            );
            const err = commitDb(next);
            if (!err) {
              pushToast(
                'info',
                toggleActiveTarget.isActive
                  ? `${toggleActiveTarget.sku} dinonaktifkan.`
                  : `${toggleActiveTarget.sku} diaktifkan kembali.`
              );
            }
          } catch (err) {
            handleError(err);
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
        settings={db.settings}
        items={db.items}
        batches={db.batches}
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
