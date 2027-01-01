import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Download,
  Edit3,
  Grid3x3,
  Loader2,
  MapPin,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { sortLocationsNatural } from '../domain/locations';
import { APP_SW_CACHE, APP_VERSION } from '../utils/appVersion';
import { countMediaForBackup, type MediaBackupCounts } from '../services/backupService';
import {
  isSoundEnabled,
  playTestSound,
  setSoundEnabled as persistSoundEnabled,
} from '../utils/soundFeedback';
import type {
  AuthUser,
  WarehouseLocation,
  WarehouseSettings,
} from '../types/inventory';
import {
  BulkLocationModal,
  type BulkLocationProgress,
  type BulkLocationResult,
} from '../components/modals/BulkLocationModal';
import { UserManagementSection } from '../components/settings/UserManagementSection';
import { ConfirmModal } from '../components/ui/Modal';
import { PWAInstallButton } from '../components/ui/PWAInstallButton';

interface SettingsViewProps {
  currentUser: AuthUser;
  settings: WarehouseSettings;
  locations: WarehouseLocation[];
  outboxCount: number;
  onOpenOfflineQueue: () => void;
  onNotify: (type: 'success' | 'error' | 'info', msg: string) => void;
  onUpdateSettings: (patch: Partial<WarehouseSettings>) => string | null | Promise<string | null>;
  onSaveLocation: (
    loc: Omit<WarehouseLocation, 'code'> & { code: string; originalCode?: string }
  ) => string | null | Promise<string | null>;
  onBulkSaveLocations?: (
    items: WarehouseLocation[],
    onProgress: (p: BulkLocationProgress) => void
  ) => Promise<BulkLocationResult>;
  onDeleteLocation: (code: string) => string | null | Promise<string | null>;
  onExportJSON: () => void | Promise<void>;
  onImportJSON: (raw: string) => string | null | Promise<string | null>;
  onResetSeed: () => void | Promise<void>;
  allowDemoReset?: boolean;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  currentUser,
  settings,
  locations,
  outboxCount,
  onOpenOfflineQueue,
  onNotify,
  onUpdateSettings,
  onSaveLocation,
  onBulkSaveLocations,
  onDeleteLocation,
  onExportJSON,
  onImportJSON,
  onResetSeed,
  allowDemoReset = false,
}) => {
  const isAdmin = currentUser.role === 'admin';
  const canEdit = currentUser.role === 'admin' || currentUser.role === 'editor';

  const [department, setDepartment] = useState(settings.activeDepartment);
  const [companyName, setCompanyName] = useState(settings.companyName);
  const [warnDays, setWarnDays] = useState(String(settings.expiryWarnDays));
  const [cautionDays, setCautionDays] = useState(String(settings.expiryCautionDays));

  const [editingLocCode, setEditingLocCode] = useState<string | null>(null);
  const [locCode, setLocCode] = useState('');
  const [locZone, setLocZone] = useState('');
  const [locRack, setLocRack] = useState('');
  const [locBin, setLocBin] = useState('');
  const [locDesc, setLocDesc] = useState('');
  const [locError, setLocError] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [deleteLocTarget, setDeleteLocTarget] = useState<string | null>(null);
  const [bulkLocOpen, setBulkLocOpen] = useState(false);
  const [locSearch, setLocSearch] = useState('');
  const [locZoneFilter, setLocZoneFilter] = useState('all');
  const [savingSettings, setSavingSettings] = useState(false);
  const [savingLoc, setSavingLoc] = useState(false);
  const [exportingBackup, setExportingBackup] = useState(false);
  const [importingBackup, setImportingBackup] = useState(false);
  const [pendingImportRaw, setPendingImportRaw] = useState<string | null>(null);
  const [pendingImportName, setPendingImportName] = useState('');
  const [soundEnabled, setSoundEnabledState] = useState<boolean>(() => isSoundEnabled());
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [photoCounts, setPhotoCounts] = useState<MediaBackupCounts | null>(null);
  const [photoCountsLoading, setPhotoCountsLoading] = useState(false);
  const [photoCountsError, setPhotoCountsError] = useState(false);

  useEffect(() => {
    if (!isAdmin) return;
    let active = true;
    setPhotoCountsLoading(true);
    setPhotoCountsError(false);
    void countMediaForBackup()
      .then((counts) => {
        if (!active) return;
        setPhotoCounts(counts);
      })
      .catch(() => {
        if (!active) return;
        setPhotoCounts(null);
        setPhotoCountsError(true);
      })
      .finally(() => {
        if (!active) return;
        setPhotoCountsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isAdmin]);

  const handleCheckUpdate = async () => {
    if (checkingUpdate) return;
    setCheckingUpdate(true);
    try {
      if (!('serviceWorker' in navigator)) {
        onNotify('info', `Anda memakai StokCek v${APP_VERSION}. Pembaruan otomatis tidak tersedia di browser ini.`);
        return;
      }
      const reg = await navigator.serviceWorker.getRegistration();
      if (!reg) {
        onNotify('info', `StokCek v${APP_VERSION} aktif (mode non-cache). Muat ulang halaman untuk versi terbaru.`);
        return;
      }
      await reg.update();
      if (reg.waiting || reg.installing) {
        onNotify('success', 'Pembaruan ditemukan dan sedang dipasang. Muat ulang halaman setelah selesai.');
      } else {
        onNotify('info', `Versi terbaru sudah aktif (StokCek v${APP_VERSION}).`);
      }
    } catch {
      onNotify('error', 'Gagal memeriksa pembaruan. Periksa koneksi internet Anda.');
    } finally {
      setCheckingUpdate(false);
    }
  };

  const sortedLocations = useMemo(() => sortLocationsNatural(locations), [locations]);
  const locationZones = useMemo(
    () =>
      Array.from(new Set(locations.map((l) => l.zone).filter(Boolean))).sort((a, b) =>
        a.localeCompare(b, 'id', { numeric: true, sensitivity: 'base' })
      ),
    [locations]
  );
  const filteredLocations = useMemo(() => {
    const q = locSearch.trim().toLowerCase();
    return sortedLocations.filter((loc) => {
      if (locZoneFilter !== 'all' && loc.zone !== locZoneFilter) return false;
      if (!q) return true;
      return (
        loc.code.toLowerCase().includes(q) ||
        loc.zone.toLowerCase().includes(q) ||
        loc.description.toLowerCase().includes(q)
      );
    });
  }, [sortedLocations, locSearch, locZoneFilter]);
  const savingSettingsRef = useRef(false);
  const savingLocRef = useRef(false);
  const exportingRef = useRef(false);
  const importingRef = useRef(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setDepartment(settings.activeDepartment);
    setCompanyName(settings.companyName);
    setWarnDays(String(settings.expiryWarnDays));
    setCautionDays(String(settings.expiryCautionDays));
  }, [settings]);

  const inputCls =
    'mt-1 w-full min-h-[44px] sm:min-h-[38px] rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-base sm:text-sm focus:border-[var(--color-primary)] focus:outline-none transition-colors disabled:opacity-60';

  const resetLocForm = () => {
    setEditingLocCode(null);
    setLocError(null);
    setLocCode('');
    setLocZone('');
    setLocRack('');
    setLocBin('');
    setLocDesc('');
  };

  const handleEditLocation = (loc: WarehouseLocation) => {
    setEditingLocCode(loc.code);
    setLocError(null);
    setLocCode(loc.code);
    setLocZone(loc.zone);
    setLocRack(loc.rack);
    setLocBin(loc.bin);
    setLocDesc(loc.description);
  };

  const handleSaveLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingLocRef.current) return;
    savingLocRef.current = true;
    setSavingLoc(true);
    setLocError(null);
    try {
      const err = await onSaveLocation({
        code: locCode,
        originalCode: editingLocCode ?? undefined,
        zone: locZone,
        rack: locRack,
        bin: locBin,
        description: locDesc,
        isActive: true,
      });
      if (err) {
        setLocError(err);
        return;
      }
      resetLocForm();
    } finally {
      savingLocRef.current = false;
      setSavingLoc(false);
    }
  };

  const handleSaveSettings = async () => {
    if (savingSettingsRef.current) return;
    savingSettingsRef.current = true;
    setSavingSettings(true);
    try {
      await onUpdateSettings({
        companyName,
        activeDepartment: department,
        expiryWarnDays: Number(warnDays) || 30,
        expiryCautionDays: Number(cautionDays) || 60,
      });
    } finally {
      savingSettingsRef.current = false;
      setSavingSettings(false);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      {/* Account Security & Admin User Management */}
      <UserManagementSection currentUser={currentUser} onNotify={onNotify} />

      {/* App Install & Offline Queue */}
      <section className="card-surface rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[var(--color-text-primary)]">
              Aplikasi PWA &amp; Antrean Offline
            </h2>
            <p className="text-xs text-[var(--color-text-secondary)]">
              Pasang StokCek di layar utama HP atau kelola transaksi yang tertunda saat koneksi terputus.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onOpenOfflineQueue}
              className="min-h-[44px] sm:min-h-[38px] inline-flex items-center gap-2 rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3.5 text-xs sm:text-sm font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] transition-colors"
            >
              <RefreshCw className="h-4 w-4 text-[var(--color-primary)]" strokeWidth={1.75} />
              Antrean Sinkronisasi ({outboxCount})
            </button>
            <PWAInstallButton />
          </div>
        </div>
      </section>

      {/* Sound / Voice Notification Preference (Per Device) */}
      <section className="card-surface rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex items-start gap-3">
            <div
              className={`mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                soundEnabled
                  ? 'bg-[var(--color-primary-soft)] text-[var(--color-primary)]'
                  : 'bg-[var(--color-bg-subtle)] text-[var(--color-text-muted)]'
              }`}
            >
              {soundEnabled ? (
                <Volume2 className="h-5 w-5" strokeWidth={1.75} />
              ) : (
                <VolumeX className="h-5 w-5" strokeWidth={1.75} />
              )}
            </div>
            <div>
              <h2 className="text-base font-semibold text-[var(--color-text-primary)]">
                Suara Notifikasi Transaksi
              </h2>
              <p className="text-xs text-[var(--color-text-secondary)]">
                Nada pendek standar profesional (tanpa ucapan) + getar singkat saat transaksi berhasil, pindah rak, peringatan, atau gagal.
              </p>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={soundEnabled}
            data-testid="settings-sound-toggle"
            onClick={() => {
              const next = !soundEnabled;
              persistSoundEnabled(next);
              setSoundEnabledState(next);
              if (next) {
                playTestSound('success');
              }
            }}
            className={`min-h-[44px] sm:min-h-[38px] inline-flex items-center gap-2.5 rounded-xl border px-3.5 text-xs sm:text-sm font-semibold transition-colors shrink-0 ${
              soundEnabled
                ? 'border-[var(--color-primary)] bg-[var(--color-primary)] text-[var(--color-on-primary)]'
                : 'border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)]'
            }`}
          >
            {soundEnabled ? 'Suara: ON' : 'Suara: OFF'}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            onClick={() => playTestSound('success')}
            className="min-h-[40px] sm:min-h-[34px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-xs font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
          >
            <Volume2 className="h-3.5 w-3.5 text-[var(--color-success)]" strokeWidth={1.75} />
            Tes Berhasil
          </button>
          <button
            type="button"
            onClick={() => playTestSound('transfer')}
            className="min-h-[40px] sm:min-h-[34px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-xs font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
          >
            <Volume2 className="h-3.5 w-3.5 text-[var(--color-primary)]" strokeWidth={1.75} />
            Tes Pindah Rak
          </button>
          <button
            type="button"
            onClick={() => playTestSound('warning')}
            className="min-h-[40px] sm:min-h-[34px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-xs font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
          >
            <Volume2 className="h-3.5 w-3.5 text-[var(--color-warning)]" strokeWidth={1.75} />
            Tes Peringatan
          </button>
          <button
            type="button"
            onClick={() => playTestSound('error')}
            className="min-h-[40px] sm:min-h-[34px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-xs font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
          >
            <Volume2 className="h-3.5 w-3.5 text-[var(--color-danger)]" strokeWidth={1.75} />
            Tes Gagal
          </button>
        </div>
        <p className="text-[11px] text-[var(--color-text-muted)]">
          Berjalan 100% offline tanpa file audio tambahan. Status suara tersimpan lokal per HP/PC.
        </p>
      </section>

      {/* Company & Thresholds (Admin) */}
      <section className="card-surface rounded-2xl p-5 space-y-4">
        <div>
          <h2 className="text-base font-semibold text-[var(--color-text-primary)]">
            Profil Perusahaan &amp; Ambang Kedaluwarsa
          </h2>
          <p className="text-xs text-[var(--color-text-secondary)]">
            Digunakan pada header cetak Kartu Stok PDF, Label Barcode, dan peringatan FEFO. Khusus peran Admin.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label htmlFor="set-company" className="block text-xs font-semibold text-[var(--color-text-secondary)]">
              Nama Perusahaan
            </label>
            <input
              id="set-company"
              type="text"
              disabled={!isAdmin}
              value={companyName}
              onChange={(e) => setCompanyName(e.target.value)}
              className={inputCls}
            />
          </div>
          <div>
            <label htmlFor="set-dept" className="block text-xs font-semibold text-[var(--color-text-secondary)]">
              Departemen Default
            </label>
            <input
              id="set-dept"
              type="text"
              disabled={!isAdmin}
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
              className={inputCls}
            />
          </div>
          <div>
            <label htmlFor="set-warn" className="block text-xs font-semibold text-[var(--color-text-secondary)]">
              Peringatan FEFO (Hari)
            </label>
            <input
              id="set-warn"
              type="number"
              min="1"
              max="365"
              disabled={!isAdmin}
              value={warnDays}
              onChange={(e) => setWarnDays(e.target.value)}
              className={`${inputCls} font-mono tabular-nums`}
            />
          </div>
          <div>
            <label htmlFor="set-caution" className="block text-xs font-semibold text-[var(--color-text-secondary)]">
              Batas Waspada FEFO (Hari)
            </label>
            <input
              id="set-caution"
              type="number"
              min="1"
              max="730"
              disabled={!isAdmin}
              value={cautionDays}
              onChange={(e) => setCautionDays(e.target.value)}
              className={`${inputCls} font-mono tabular-nums`}
            />
          </div>
        </div>
        {isAdmin && (
          <button
            type="button"
            disabled={savingSettings}
            onClick={() => void handleSaveSettings()}
            className="min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-2 rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-4 text-sm font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] disabled:opacity-60 disabled:cursor-not-allowed transition-colors"
          >
            {savingSettings && <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />}
            {savingSettings ? 'Menyimpan...' : 'Perbarui Profil & Ambang'}
          </button>
        )}
      </section>

      {/* Locations CRUD */}
      <section className="card-surface rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2">
            <MapPin className="h-4 w-4 text-[var(--color-primary)]" strokeWidth={1.75} />
            <h2 className="text-base font-semibold text-[var(--color-text-primary)]">
              Master Lokasi Rak &amp; Bin ({locations.length})
            </h2>
          </div>
          {canEdit && onBulkSaveLocations && (
            <button
              type="button"
              data-testid="settings-bulk-rack-button"
              onClick={() => setBulkLocOpen(true)}
              className="min-h-[44px] sm:min-h-[36px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3.5 text-xs sm:text-sm font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] transition-colors"
            >
              <Grid3x3 className="h-4 w-4 text-[var(--color-primary)]" strokeWidth={1.75} />
              Tambah Rak Massal
            </button>
          )}
        </div>

        {locations.length > 10 && (
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[var(--color-text-muted)]"
                strokeWidth={1.75}
              />
              <input
                type="search"
                placeholder="Cari kode rak atau deskripsi..."
                aria-label="Cari lokasi rak"
                value={locSearch}
                onChange={(e) => setLocSearch(e.target.value)}
                className="w-full min-h-[44px] sm:min-h-[38px] rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] pl-9 pr-3 text-base sm:text-sm focus:border-[var(--color-primary)] focus:outline-none transition-colors"
              />
            </div>
            <select
              aria-label="Filter zona rak"
              value={locZoneFilter}
              onChange={(e) => setLocZoneFilter(e.target.value)}
              className="min-h-[44px] sm:min-h-[38px] sm:w-48 rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-base sm:text-sm focus:border-[var(--color-primary)] focus:outline-none transition-colors"
            >
              <option value="all">Semua Zona ({locations.length})</option>
              {locationZones.map((zone) => (
                <option key={zone} value={zone}>
                  {zone} ({locations.filter((l) => l.zone === zone).length})
                </option>
              ))}
            </select>
          </div>
        )}

        <div
          tabIndex={0}
          aria-label="Daftar lokasi rak gudang"
          className="max-h-[420px] overflow-y-auto divide-y divide-[var(--color-border-default)] rounded-lg border border-[var(--color-border-default)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-primary)]"
        >
          {filteredLocations.length === 0 ? (
            <p className="px-3.5 py-6 text-center text-xs text-[var(--color-text-muted)]">
              Tidak ada lokasi rak yang cocok dengan pencarian/filter.
            </p>
          ) : (
            filteredLocations.map((loc) => (
              <div key={loc.code} className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-sm">
                <div className="min-w-0">
                  <p className="font-mono font-semibold text-[var(--color-text-primary)]">
                    {loc.code}{' '}
                    <span className="font-sans text-xs font-normal text-[var(--color-text-muted)]">
                      · Zona {loc.zone}
                    </span>
                  </p>
                  <p className="text-xs text-[var(--color-text-secondary)] truncate">
                    {loc.description || '—'}
                  </p>
                </div>
                {canEdit && (
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleEditLocation(loc)}
                      aria-label={`Ubah lokasi ${loc.code}`}
                      className="flex h-11 w-11 sm:h-9 sm:w-9 items-center justify-center rounded-md text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-primary)]"
                    >
                      <Edit3 className="h-4 w-4" strokeWidth={1.75} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteLocTarget(loc.code)}
                      aria-label={`Hapus lokasi ${loc.code}`}
                      className="flex h-11 w-11 sm:h-9 sm:w-9 items-center justify-center rounded-md text-[var(--color-text-muted)] hover:bg-[var(--color-danger-soft)] hover:text-[var(--color-danger)]"
                    >
                      <Trash2 className="h-4 w-4" strokeWidth={1.75} />
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>

        {canEdit && (
          <form onSubmit={handleSaveLocation} className="space-y-3 pt-2 border-t border-[var(--color-border-default)]">
            {editingLocCode && (
              <div className="flex items-center justify-between gap-2 text-xs font-medium text-[var(--color-primary)]">
                <span>Mengubah lokasi <strong className="font-mono">{editingLocCode}</strong></span>
                <button
                  type="button"
                  onClick={resetLocForm}
                  className="inline-flex items-center gap-1 text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
                >
                  <X className="h-3.5 w-3.5" strokeWidth={2} />
                  Batal ubah
                </button>
              </div>
            )}
            {locError && (
              <p className="rounded-lg bg-[var(--color-danger-soft)] px-3 py-2 text-xs font-medium text-[var(--color-danger)]">
                {locError}
              </p>
            )}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <input
                type="text"
                placeholder="Kode (A-01-B3)"
                aria-label="Kode lokasi rak baru"
                value={locCode}
                onChange={(e) => setLocCode(e.target.value.toUpperCase())}
                required
                className={`${inputCls} mt-0 font-mono`}
              />
              <input
                type="text"
                placeholder="Zona (SP)"
                aria-label="Zona lokasi"
                value={locZone}
                onChange={(e) => setLocZone(e.target.value.toUpperCase())}
                className={`${inputCls} mt-0 font-mono`}
              />
              <input
                type="text"
                placeholder="Rak (B01)"
                aria-label="Nomor rak"
                value={locRack}
                onChange={(e) => setLocRack(e.target.value.toUpperCase())}
                className={`${inputCls} mt-0 font-mono`}
              />
              <input
                type="text"
                placeholder="Bin (B3)"
                aria-label="Nomor bin"
                value={locBin}
                onChange={(e) => setLocBin(e.target.value.toUpperCase())}
                className={`${inputCls} mt-0 font-mono`}
              />
            </div>
            <div className="flex flex-col sm:flex-row gap-2.5">
              <input
                type="text"
                placeholder="Deskripsi lokasi penyimpanan..."
                aria-label="Deskripsi lokasi"
                value={locDesc}
                onChange={(e) => setLocDesc(e.target.value)}
                className={`${inputCls} mt-0 flex-1`}
              />
              <button
                type="submit"
                disabled={savingLoc}
                className="min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-lg bg-[var(--color-primary)] px-4 text-sm font-semibold text-[var(--color-on-primary)] whitespace-nowrap disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {savingLoc ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                    Menyimpan...
                  </>
                ) : editingLocCode ? (
                  <>
                    <Edit3 className="h-4 w-4" strokeWidth={2} />
                    Simpan Perubahan
                  </>
                ) : (
                  <>
                    <Plus className="h-4 w-4" strokeWidth={2} />
                    Tambah Lokasi
                  </>
                )}
              </button>
            </div>
          </form>
        )}
      </section>

      {/* Backup & Reset (Admin Only — contains full pricing data) */}
      {isAdmin && (
        <section className="card-surface rounded-2xl p-5 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-[var(--color-text-primary)]">
              {allowDemoReset
                ? 'Backup Database Supabase (JSON) & Reset Contoh'
                : 'Backup Database Supabase (JSON)'}
            </h2>
            <p className="text-xs text-[var(--color-text-secondary)]">
              Khusus Admin (memuat seluruh halaman data termasuk harga satuan). Lihat panduan <code>DEPLOYMENT.md</code> untuk prosedur restore.
            </p>
          </div>

          <div
            role="alert"
            data-testid="backup-photo-warning"
            className="flex items-start gap-2.5 rounded-xl border border-[var(--color-warning)]/45 bg-[var(--color-warning-soft)] px-3.5 py-3 text-xs text-[var(--color-text-primary)]"
          >
            <AlertTriangle
              className="h-4 w-4 shrink-0 mt-0.5 text-[var(--color-warning)]"
              strokeWidth={2}
            />
            <div className="space-y-0.5">
              <p className="font-semibold text-[var(--color-warning)]">
                Foto tidak ikut tersimpan dalam file backup JSON
              </p>
              <p className="text-[var(--color-text-primary)]">
                {photoCountsLoading
                  ? 'Menghitung jumlah foto di Supabase Storage...'
                  : photoCounts
                    ? (
                        <>
                          Saat ini terdapat{' '}
                          <strong className="font-mono tabular-nums">{photoCounts.total}</strong> foto
                          di penyimpanan Supabase ({photoCounts.item} foto barang, {photoCounts.receipt}{' '}
                          foto nota/surat jalan) yang tidak masuk ke dalam JSON ini dan harus dicadangkan terpisah.
                        </>
                      )
                    : photoCountsError
                      ? 'Jumlah foto belum dapat dimuat saat ini. Semua foto barang dan nota/surat jalan di Supabase Storage tetap harus dicadangkan terpisah.'
                      : 'Semua foto barang dan nota/surat jalan di Supabase Storage tidak ikut diekspor dan harus dicadangkan terpisah.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2.5">
            <button
              type="button"
              disabled={exportingBackup || importingBackup}
              onClick={() => {
                if (exportingRef.current) return;
                exportingRef.current = true;
                setExportingBackup(true);
                void Promise.resolve(onExportJSON()).finally(() => {
                  exportingRef.current = false;
                  setExportingBackup(false);
                });
              }}
              className="min-h-[44px] sm:min-h-[38px] inline-flex items-center gap-2 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-4 text-sm font-medium hover:bg-[var(--color-bg-subtle)] disabled:opacity-60"
            >
              {exportingBackup ? (
                <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
              ) : (
                <Download className="h-4 w-4" strokeWidth={1.75} />
              )}
              {exportingBackup ? 'Mengekspor...' : 'Ekspor Backup JSON'}
            </button>
            <button
              type="button"
              disabled={exportingBackup || importingBackup}
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[44px] sm:min-h-[38px] inline-flex items-center gap-2 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-4 text-sm font-medium hover:bg-[var(--color-bg-subtle)] disabled:opacity-60"
            >
              {importingBackup ? (
                <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
              ) : (
                <Upload className="h-4 w-4" strokeWidth={1.75} />
              )}
              {importingBackup ? 'Mengimpor...' : 'Impor Backup JSON'}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file) return;
                const reader = new FileReader();
                reader.onload = () => {
                  setPendingImportName(file.name);
                  setPendingImportRaw(String(reader.result ?? ''));
                };
                reader.readAsText(file);
              }}
            />
            {allowDemoReset && (
              <button
                type="button"
                onClick={() => setConfirmReset(true)}
                className="min-h-[44px] sm:min-h-[38px] inline-flex items-center gap-2 rounded-lg border border-[var(--color-danger)] px-4 text-sm font-semibold text-[var(--color-danger)] hover:bg-[var(--color-danger-soft)]"
              >
                <RotateCcw className="h-4 w-4" strokeWidth={1.75} />
                Reset ke Data Contoh
              </button>
            )}
          </div>
        </section>
      )}

      {/* App Version & Update Check */}
      <section
        aria-label="Versi aplikasi"
        className="card-surface rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
      >
        <div className="space-y-0.5">
          <h3 className="text-sm font-semibold text-[var(--color-text-primary)]">
            Versi Aplikasi
          </h3>
          <p
            data-testid="app-version-settings"
            className="text-xs text-[var(--color-text-secondary)]"
          >
            StokCek <span className="font-mono font-semibold text-[var(--color-text-primary)]">v{APP_VERSION}</span>{' '}
            &middot; Cache <span className="font-mono">{APP_SW_CACHE}</span>
          </p>
        </div>
        <button
          type="button"
          disabled={checkingUpdate}
          data-testid="check-app-update-button"
          onClick={() => void handleCheckUpdate()}
          className="min-h-[48px] sm:min-h-[38px] inline-flex items-center justify-center gap-2 rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-4 text-xs sm:text-sm font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] disabled:opacity-55 shrink-0"
        >
          {checkingUpdate ? (
            <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.75} />
          ) : (
            <RefreshCw className="h-4 w-4 text-[var(--color-primary)]" strokeWidth={1.75} />
          )}
          {checkingUpdate ? 'Memeriksa...' : 'Cek Pembaruan'}
        </button>
      </section>

      <ConfirmModal
        open={Boolean(pendingImportRaw)}
        onClose={() => {
          setPendingImportRaw(null);
          setPendingImportName('');
        }}
        onConfirm={async () => {
          if (!pendingImportRaw || importingRef.current) return;
          importingRef.current = true;
          setImportingBackup(true);
          try {
            await onImportJSON(pendingImportRaw);
          } finally {
            importingRef.current = false;
            setImportingBackup(false);
          }
        }}
        title="Pulihkan Data dari Backup JSON?"
        description={`File "${pendingImportName}" akan mengganti seluruh data lokasi, barang, batch, transaksi, PR, dan opname di database dalam satu transaksi atomik. Pastikan Anda sudah mengekspor backup terbaru sebelum melanjutkan.`}
        confirmLabel="Ya, Pulihkan Backup"
        danger
      />

      {allowDemoReset && (
        <ConfirmModal
          open={confirmReset}
          onClose={() => setConfirmReset(false)}
          onConfirm={onResetSeed}
          title="Reset Seluruh Data ke Contoh Awal?"
          description="Semua item, batch, transaksi, PR, dan sesi opname lokal saat ini akan diganti dengan dataset contoh PT Rayard Deli Indonesia. Pastikan Anda sudah mengekspor backup JSON jika diperlukan."
          confirmLabel="Ya, Reset Data"
          danger
        />
      )}

      <ConfirmModal
        open={Boolean(deleteLocTarget)}
        onClose={() => setDeleteLocTarget(null)}
        onConfirm={async () => {
          if (deleteLocTarget) await onDeleteLocation(deleteLocTarget);
        }}
        title={`Hapus Lokasi ${deleteLocTarget ?? ''}?`}
        description="Lokasi rak/bin akan dihapus permanen dari master lokasi. Penghapusan otomatis ditolak jika masih ada stok aktif di lokasi tersebut."
        confirmLabel="Ya, Hapus Lokasi"
        danger
      />

      {canEdit && onBulkSaveLocations && (
        <BulkLocationModal
          open={bulkLocOpen}
          onClose={() => setBulkLocOpen(false)}
          existingLocations={locations}
          onBulkSave={onBulkSaveLocations}
        />
      )}
    </div>
  );
};
