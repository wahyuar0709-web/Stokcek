import React, { useRef, useState } from 'react';
import {
  Download,
  MapPin,
  Plus,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  UserRole,
  WarehouseLocation,
  WarehouseSettings,
} from '../types/inventory';
import { ROLE_LABELS } from '../types/inventory';
import { ConfirmModal } from '../components/ui/Modal';
import { PWAInstallButton } from '../components/ui/PWAInstallButton';

interface SettingsViewProps {
  settings: WarehouseSettings;
  locations: WarehouseLocation[];
  onUpdateSettings: (patch: Partial<WarehouseSettings>) => string | null;
  onSaveLocation: (loc: Omit<WarehouseLocation, 'code'> & { code: string }) => string | null;
  onDeleteLocation: (code: string) => string | null;
  onExportJSON: () => void;
  onImportJSON: (raw: string) => string | null;
  onResetSeed: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  locations,
  onUpdateSettings,
  onSaveLocation,
  onDeleteLocation,
  onExportJSON,
  onImportJSON,
  onResetSeed,
}) => {
  const isAdmin = settings.activeRole === 'admin';
  const canEdit = settings.activeRole === 'admin' || settings.activeRole === 'editor';

  const [operatorName, setOperatorName] = useState(settings.activeOperatorName);
  const [department, setDepartment] = useState(settings.activeDepartment);
  const [companyName, setCompanyName] = useState(settings.companyName);
  const [warnDays, setWarnDays] = useState(String(settings.expiryWarnDays));
  const [cautionDays, setCautionDays] = useState(String(settings.expiryCautionDays));

  const [locCode, setLocCode] = useState('');
  const [locZone, setLocZone] = useState('');
  const [locRack, setLocRack] = useState('');
  const [locBin, setLocBin] = useState('');
  const [locDesc, setLocDesc] = useState('');
  const [locError, setLocError] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const inputCls =
    'mt-1 w-full min-h-[44px] sm:min-h-[38px] rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-base sm:text-sm disabled:opacity-60';

  const handleAddLocation = (e: React.FormEvent) => {
    e.preventDefault();
    const err = onSaveLocation({
      code: locCode,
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
    setLocError(null);
    setLocCode('');
    setLocZone('');
    setLocRack('');
    setLocBin('');
    setLocDesc('');
  };

  return (
    <div className="space-y-6 max-w-4xl">
      {/* Session & Role Switcher */}
      <section className="rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-surface)] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[var(--color-text-primary)]">
              Sesi Operator &amp; Simulasi Peran
            </h2>
            <p className="text-xs text-[var(--color-text-secondary)]">
              Tahap 1 berjalan tanpa login — ganti peran untuk menguji batas akses UI dan audit log.
            </p>
          </div>
          <PWAInstallButton />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label htmlFor="set-role" className="block text-xs font-semibold text-[var(--color-text-secondary)]">
              Peran Aktif
            </label>
            <select
              id="set-role"
              value={settings.activeRole}
              onChange={(e) => onUpdateSettings({ activeRole: e.target.value as UserRole })}
              className={inputCls}
            >
              {(['admin', 'editor', 'viewer'] as UserRole[]).map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="set-opname" className="block text-xs font-semibold text-[var(--color-text-secondary)]">
              Nama Operator Aktif
            </label>
            <input
              id="set-opname"
              type="text"
              value={operatorName}
              onChange={(e) => setOperatorName(e.target.value)}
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
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
              className={inputCls}
            />
          </div>
        </div>
        <button
          type="button"
          onClick={() =>
            onUpdateSettings({
              activeOperatorName: operatorName,
              activeDepartment: department,
            })
          }
          className="min-h-[44px] sm:min-h-[38px] rounded-lg bg-[var(--color-primary)] px-4 text-sm font-semibold text-[var(--color-on-primary)] hover:opacity-95"
        >
          Simpan Konteks Operator
        </button>
      </section>

      {/* Company & Thresholds (Admin) */}
      <section className="rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-surface)] p-5 space-y-4">
        <div>
          <h2 className="text-base font-semibold text-[var(--color-text-primary)]">
            Profil Perusahaan &amp; Ambang Kedaluwarsa
          </h2>
          <p className="text-xs text-[var(--color-text-secondary)]">
            Digunakan pada header cetak Kartu Stok PDF, Label Barcode, dan peringatan FEFO. Khusus peran Admin.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="sm:col-span-1">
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
            onClick={() =>
              onUpdateSettings({
                companyName,
                expiryWarnDays: Number(warnDays) || 30,
                expiryCautionDays: Number(cautionDays) || 60,
              })
            }
            className="min-h-[44px] sm:min-h-[38px] rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-4 text-sm font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
          >
            Perbarui Profil &amp; Ambang
          </button>
        )}
      </section>

      {/* Locations CRUD */}
      <section className="rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-surface)] p-5 space-y-4">
        <div className="flex items-center gap-2">
          <MapPin className="h-4 w-4 text-[var(--color-primary)]" strokeWidth={1.75} />
          <h2 className="text-base font-semibold text-[var(--color-text-primary)]">
            Master Lokasi Rak &amp; Bin ({locations.length})
          </h2>
        </div>

        <div className="divide-y divide-[var(--color-border-default)] rounded-lg border border-[var(--color-border-default)]">
          {locations.map((loc) => (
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
                <button
                  type="button"
                  onClick={() => onDeleteLocation(loc.code)}
                  aria-label={`Hapus lokasi ${loc.code}`}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-[var(--color-text-muted)] hover:bg-[var(--color-danger-soft)] hover:text-[var(--color-danger)]"
                >
                  <Trash2 className="h-4 w-4" strokeWidth={1.75} />
                </button>
              )}
            </div>
          ))}
        </div>

        {canEdit && (
          <form onSubmit={handleAddLocation} className="space-y-3 pt-2 border-t border-[var(--color-border-default)]">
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
                className="min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-lg bg-[var(--color-primary)] px-4 text-sm font-semibold text-[var(--color-on-primary)] whitespace-nowrap"
              >
                <Plus className="h-4 w-4" strokeWidth={2} />
                Tambah Lokasi
              </button>
            </div>
          </form>
        )}
      </section>

      {/* Backup & Reset */}
      <section className="rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-surface)] p-5 space-y-4">
        <div>
          <h2 className="text-base font-semibold text-[var(--color-text-primary)]">
            Backup Data Lokal (JSON) &amp; Reset Contoh
          </h2>
          <p className="text-xs text-[var(--color-text-secondary)]">
            Simpan snapshot database browser untuk dipindahkan ke perangkat lain atau diarsipkan ke GitHub/internal.
          </p>
        </div>

        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            onClick={onExportJSON}
            className="min-h-[44px] sm:min-h-[38px] inline-flex items-center gap-2 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-4 text-sm font-medium hover:bg-[var(--color-bg-subtle)]"
          >
            <Download className="h-4 w-4" strokeWidth={1.75} />
            Ekspor Backup JSON
          </button>
          {isAdmin && (
            <>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="min-h-[44px] sm:min-h-[38px] inline-flex items-center gap-2 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-4 text-sm font-medium hover:bg-[var(--color-bg-subtle)]"
              >
                <Upload className="h-4 w-4" strokeWidth={1.75} />
                Impor Backup JSON
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  const reader = new FileReader();
                  reader.onload = () => {
                    onImportJSON(String(reader.result ?? ''));
                  };
                  reader.readAsText(file);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => setConfirmReset(true)}
                className="min-h-[44px] sm:min-h-[38px] inline-flex items-center gap-2 rounded-lg border border-[var(--color-danger)] px-4 text-sm font-semibold text-[var(--color-danger)] hover:bg-[var(--color-danger-soft)]"
              >
                <RotateCcw className="h-4 w-4" strokeWidth={1.75} />
                Reset ke Data Contoh
              </button>
            </>
          )}
        </div>
      </section>

      <ConfirmModal
        open={confirmReset}
        onClose={() => setConfirmReset(false)}
        onConfirm={onResetSeed}
        title="Reset Seluruh Data ke Contoh Awal?"
        description="Semua item, batch, transaksi, PR, dan sesi opname lokal saat ini akan diganti dengan dataset contoh PT Rayard Deli Indonesia. Pastikan Anda sudah mengekspor backup JSON jika diperlukan."
        confirmLabel="Ya, Reset Data"
        danger
      />
    </div>
  );
};
