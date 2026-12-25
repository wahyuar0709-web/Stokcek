import React, { useEffect, useState } from 'react';
import { KeyRound, Shield, UserCheck, UserPlus, UserX } from 'lucide-react';
import { authService } from '../../services/authService';
import type { AuthUser, UserRole } from '../../types/inventory';
import { ROLE_LABELS } from '../../types/inventory';
import { Modal } from '../ui/Modal';

interface UserManagementSectionProps {
  currentUser: AuthUser;
  onNotify: (type: 'success' | 'error' | 'info', msg: string) => void;
}

export const UserManagementSection: React.FC<UserManagementSectionProps> = ({
  currentUser,
  onNotify,
}) => {
  const isAdmin = currentUser.role === 'admin';
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Create user modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newUsername, setNewUsername] = useState('');
  const [newName, setNewName] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('viewer');
  const [newPass, setNewPass] = useState('');
  const [formErr, setFormErr] = useState<string | null>(null);

  // Reset password modal
  const [resetTarget, setResetTarget] = useState<AuthUser | null>(null);
  const [resetPass, setResetPass] = useState('');

  // Own password change
  const [currPass, setCurrPass] = useState('');
  const [ownNewPass, setOwnNewPass] = useState('');
  const [ownConfirmPass, setOwnConfirmPass] = useState('');
  const [ownBusy, setOwnBusy] = useState(false);

  const loadUsers = async () => {
    if (!isAdmin) return;
    setLoading(true);
    setLoadError(null);
    try {
      const list = await authService.listUsers();
      setUsers(list);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal memuat daftar pengguna.';
      setLoadError(msg);
      onNotify('error', msg);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadUsers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin]);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormErr(null);
    try {
      const created = await authService.createUser({
        username: newUsername,
        displayName: newName,
        role: newRole,
        password: newPass,
      });
      setUsers((prev) => [...prev, created]);
      setCreateOpen(false);
      setNewUsername('');
      setNewName('');
      setNewRole('viewer');
      setNewPass('');
      onNotify('success', `Akun ${created.username} (${ROLE_LABELS[created.role]}) berhasil dibuat.`);
    } catch (err) {
      setFormErr(err instanceof Error ? err.message : 'Gagal membuat akun.');
    }
  };

  const handleToggleActive = async (target: AuthUser) => {
    try {
      const updated = await authService.updateUser(target.id, { isActive: !target.isActive });
      setUsers((prev) => prev.map((u) => (u.id === target.id ? updated : u)));
      onNotify(
        'info',
        updated.isActive
          ? `Akun ${updated.username} diaktifkan kembali.`
          : `Akun ${updated.username} dinonaktifkan & sesinya diputus.`
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal mengubah status akun.');
    }
  };

  const handleChangeRole = async (target: AuthUser, role: UserRole) => {
    try {
      const updated = await authService.updateUser(target.id, { role });
      setUsers((prev) => prev.map((u) => (u.id === target.id ? updated : u)));
      onNotify('success', `Peran ${updated.username} diubah menjadi ${ROLE_LABELS[role]}.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal mengubah peran.');
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    setFormErr(null);
    try {
      await authService.resetUserPassword(resetTarget.id, resetPass);
      onNotify('success', `Password untuk ${resetTarget.username} berhasil direset.`);
      setResetTarget(null);
      setResetPass('');
    } catch (err) {
      setFormErr(err instanceof Error ? err.message : 'Gagal mereset password.');
    }
  };

  const handleOwnPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (ownNewPass !== ownConfirmPass) {
      onNotify('error', 'Konfirmasi password baru tidak cocok.');
      return;
    }
    setOwnBusy(true);
    try {
      await authService.changeOwnPassword(currPass, ownNewPass);
      setCurrPass('');
      setOwnNewPass('');
      setOwnConfirmPass('');
      onNotify('success', 'Password akun Anda berhasil diperbarui.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal mengganti password.');
    } finally {
      setOwnBusy(false);
    }
  };

  const inputCls =
    'mt-1 w-full min-h-[44px] sm:min-h-[40px] rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-base sm:text-sm';

  return (
    <div className="space-y-6">
      {/* Own Password Change (All Users) */}
      <section className="rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-surface)] p-5 space-y-4">
        <div>
          <h2 className="text-base font-bold text-[var(--color-text-primary)] flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-[var(--color-primary)]" strokeWidth={2} />
            Keamanan Akun Saya ({currentUser.username})
          </h2>
          <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
            Ganti password pribadi Anda secara berkala (minimal 8 karakter).
          </p>
        </div>

        <form onSubmit={handleOwnPasswordSubmit} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
          <div>
            <label htmlFor="own-curr-pass" className="block text-xs font-semibold text-[var(--color-text-secondary)]">
              Password Saat Ini
            </label>
            <input
              id="own-curr-pass"
              type="password"
              required
              autoComplete="current-password"
              value={currPass}
              onChange={(e) => setCurrPass(e.target.value)}
              className={inputCls}
            />
          </div>
          <div>
            <label htmlFor="own-new-pass" className="block text-xs font-semibold text-[var(--color-text-secondary)]">
              Password Baru
            </label>
            <input
              id="own-new-pass"
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              value={ownNewPass}
              onChange={(e) => setOwnNewPass(e.target.value)}
              className={inputCls}
            />
          </div>
          <div>
            <label htmlFor="own-confirm-pass" className="block text-xs font-semibold text-[var(--color-text-secondary)]">
              Ulangi Password Baru
            </label>
            <input
              id="own-confirm-pass"
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              value={ownConfirmPass}
              onChange={(e) => setOwnConfirmPass(e.target.value)}
              className={inputCls}
            />
          </div>
          <button
            type="submit"
            disabled={ownBusy}
            className="min-h-[48px] sm:min-h-[40px] rounded-lg bg-[var(--color-primary)] px-4 text-sm font-semibold text-[var(--color-on-primary)] disabled:opacity-50"
          >
            {ownBusy ? 'Menyimpan...' : 'Simpan Password'}
          </button>
        </form>
      </section>

      {/* Admin User Management */}
      {isAdmin && (
        <section className="rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-surface)] p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-[var(--color-text-primary)] flex items-center gap-2">
                <Shield className="h-4 w-4 text-[var(--color-primary)]" strokeWidth={2} />
                Kelola Akun Pengguna
              </h2>
              <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
                Buat akun Editor dan Viewer. Data harga satuan &amp; nilai total stok hanya terlihat oleh peran <strong>Admin</strong>.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setFormErr(null);
                setCreateOpen(true);
              }}
              className="min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-2 rounded-lg bg-[var(--color-primary)] px-4 text-xs sm:text-sm font-semibold text-[var(--color-on-primary)] whitespace-nowrap"
            >
              <UserPlus className="h-4 w-4" strokeWidth={2} />
              Tambah Akun
            </button>
          </div>

          {loading ? (
            <p className="text-xs text-[var(--color-text-muted)]">Memuat daftar akun...</p>
          ) : loadError ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--color-danger)]/40 bg-[var(--color-danger-soft)] px-4 py-3 text-xs text-[var(--color-danger)]">
              <span>{loadError}</span>
              <button
                type="button"
                onClick={() => void loadUsers()}
                className="min-h-[36px] rounded-md border border-[var(--color-danger)] bg-[var(--color-bg-surface)] px-3 font-semibold text-[var(--color-danger)] hover:opacity-90"
              >
                Coba Lagi
              </button>
            </div>
          ) : (
            <div className="divide-y divide-[var(--color-border-default)] rounded-lg border border-[var(--color-border-default)]">
              {users.map((u) => {
                const isSelf = u.id === currentUser.id;
                return (
                  <div
                    key={u.id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-[var(--color-text-primary)]">
                          {u.displayName}
                        </span>
                        <span className="font-mono text-xs text-[var(--color-text-secondary)]">
                          @{u.username}
                        </span>
                        {isSelf && (
                          <span className="text-[11px] font-semibold text-[var(--color-primary)]">
                            (Anda)
                          </span>
                        )}
                        {!u.isActive && (
                          <span className="text-[11px] font-semibold text-[var(--color-danger)]">
                            · Nonaktif
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <select
                        aria-label={`Peran untuk ${u.username}`}
                        disabled={isSelf}
                        value={u.role}
                        onChange={(e) => void handleChangeRole(u, e.target.value as UserRole)}
                        className="min-h-[38px] rounded-md border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-2.5 text-xs font-medium disabled:opacity-50"
                      >
                        <option value="viewer">Viewer (Baca Saja)</option>
                        <option value="editor">Editor (Operator)</option>
                        <option value="admin">Admin (Penuh + Harga)</option>
                      </select>

                      <button
                        type="button"
                        onClick={() => {
                          setFormErr(null);
                          setResetPass('');
                          setResetTarget(u);
                        }}
                        className="min-h-[38px] inline-flex items-center gap-1 rounded-md border border-[var(--color-border-strong)] px-2.5 text-xs font-medium hover:bg-[var(--color-bg-subtle)]"
                      >
                        <KeyRound className="h-3.5 w-3.5" strokeWidth={1.75} />
                        Reset Password
                      </button>

                      {!isSelf && (
                        <button
                          type="button"
                          onClick={() => void handleToggleActive(u)}
                          className={`min-h-[38px] inline-flex items-center gap-1 rounded-md border px-2.5 text-xs font-semibold ${
                            u.isActive
                              ? 'border-[var(--color-danger)]/40 text-[var(--color-danger)] hover:bg-[var(--color-danger-soft)]'
                              : 'border-[var(--color-success)]/40 text-[var(--color-success)] hover:bg-[var(--color-success-soft)]'
                          }`}
                        >
                          {u.isActive ? (
                            <>
                              <UserX className="h-3.5 w-3.5" strokeWidth={1.75} />
                              Nonaktifkan
                            </>
                          ) : (
                            <>
                              <UserCheck className="h-3.5 w-3.5" strokeWidth={1.75} />
                              Aktifkan
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Create User Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Tambah Akun Pengguna Baru"
        subtitle="Password awal dapat diganti sendiri oleh pengguna setelah login."
        size="sm"
        footer={
          <>
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="min-h-[40px] rounded-lg border border-[var(--color-border-strong)] px-4 text-sm font-medium"
            >
              Batal
            </button>
            <button
              type="submit"
              form="create-user-form"
              className="min-h-[40px] rounded-lg bg-[var(--color-primary)] px-4 text-sm font-semibold text-[var(--color-on-primary)]"
            >
              Buat Akun
            </button>
          </>
        }
      >
        <form id="create-user-form" onSubmit={handleCreateUser} className="space-y-3.5">
          {formErr && (
            <p className="rounded-lg bg-[var(--color-danger-soft)] px-3 py-2 text-xs font-medium text-[var(--color-danger)]">
              {formErr}
            </p>
          )}
          <div>
            <label htmlFor="nu-name" className="block text-xs font-semibold text-[var(--color-text-secondary)]">
              Nama Tampilan *
            </label>
            <input
              id="nu-name"
              type="text"
              required
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Contoh: Budi Santoso"
              className={inputCls}
            />
          </div>
          <div>
            <label htmlFor="nu-user" className="block text-xs font-semibold text-[var(--color-text-secondary)]">
              Username *
            </label>
            <input
              id="nu-user"
              type="text"
              required
              value={newUsername}
              onChange={(e) => setNewUsername(e.target.value.toLowerCase())}
              placeholder="contoh: budi.gudang"
              className={`${inputCls} font-mono`}
            />
          </div>
          <div>
            <label htmlFor="nu-role" className="block text-xs font-semibold text-[var(--color-text-secondary)]">
              Peran Akses *
            </label>
            <select
              id="nu-role"
              value={newRole}
              onChange={(e) => setNewRole(e.target.value as UserRole)}
              className={inputCls}
            >
              <option value="viewer">Viewer (Hanya lihat stok, foto, &amp; cetak)</option>
              <option value="editor">Editor (Catat transaksi, foto, opname, PR)</option>
              <option value="admin">Admin (Akses penuh termasuk harga &amp; akun)</option>
            </select>
          </div>
          <div>
            <label htmlFor="nu-pass" className="block text-xs font-semibold text-[var(--color-text-secondary)]">
              Password Awal (min. 8 karakter) *
            </label>
            <input
              id="nu-pass"
              type="password"
              required
              minLength={8}
              value={newPass}
              onChange={(e) => setNewPass(e.target.value)}
              className={inputCls}
            />
          </div>
        </form>
      </Modal>

      {/* Reset Password Modal */}
      <Modal
        open={Boolean(resetTarget)}
        onClose={() => setResetTarget(null)}
        title={`Reset Password: ${resetTarget?.username ?? ''}`}
        subtitle="Semua sesi login lama akun ini akan diputus otomatis."
        size="sm"
        footer={
          <>
            <button
              type="button"
              onClick={() => setResetTarget(null)}
              className="min-h-[40px] rounded-lg border border-[var(--color-border-strong)] px-4 text-sm font-medium"
            >
              Batal
            </button>
            <button
              type="submit"
              form="reset-pass-form"
              className="min-h-[40px] rounded-lg bg-[var(--color-primary)] px-4 text-sm font-semibold text-[var(--color-on-primary)]"
            >
              Simpan Password Baru
            </button>
          </>
        }
      >
        <form id="reset-pass-form" onSubmit={handleResetPassword} className="space-y-3">
          {formErr && (
            <p className="rounded-lg bg-[var(--color-danger-soft)] px-3 py-2 text-xs font-medium text-[var(--color-danger)]">
              {formErr}
            </p>
          )}
          <div>
            <label htmlFor="rp-new" className="block text-xs font-semibold text-[var(--color-text-secondary)]">
              Password Baru (min. 8 karakter) *
            </label>
            <input
              id="rp-new"
              type="password"
              required
              minLength={8}
              value={resetPass}
              onChange={(e) => setResetPass(e.target.value)}
              className={inputCls}
            />
          </div>
        </form>
      </Modal>
    </div>
  );
};
