import React, { useState } from 'react';
import { Eye, EyeOff, Lock, ShieldCheck, UserPlus, Warehouse } from 'lucide-react';
import { api } from '../services/api';
import type { AuthUser } from '../types/inventory';

interface AuthViewProps {
  needsSetup: boolean;
  onAuthenticated: (user: AuthUser) => void;
}

export const AuthView: React.FC<AuthViewProps> = ({ needsSetup, onAuthenticated }) => {
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (needsSetup && password !== confirmPassword) {
      setError('Konfirmasi password tidak cocok.');
      return;
    }

    setLoading(true);
    try {
      const user = needsSetup
        ? await api.setupAdmin({ username, displayName, password })
        : await api.login({ username, password });
      onAuthenticated(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memproses permintaan.');
    } finally {
      setLoading(false);
    }
  };

  const inputCls =
    'mt-1.5 w-full min-h-[48px] sm:min-h-[42px] rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3.5 text-base sm:text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)]';

  return (
    <div className="min-h-screen flex items-center justify-center bg-[var(--color-bg-canvas)] px-4 py-10">
      <div className="w-full max-w-md rounded-2xl border border-[var(--color-border-default)] bg-[var(--color-bg-surface)] p-6 sm:p-8 shadow-sm">
        <div className="flex items-center gap-3 mb-6">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--color-primary)] text-[var(--color-on-primary)]">
            <Warehouse className="h-6 w-6" strokeWidth={1.75} />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-[var(--color-text-primary)]">
              StokCek
            </h1>
            <p className="text-xs text-[var(--color-text-secondary)]">
              PT Rayard Deli Indonesia
            </p>
          </div>
        </div>

        <div className="mb-5">
          <h2 className="text-base font-bold text-[var(--color-text-primary)] flex items-center gap-2">
            {needsSetup ? (
              <>
                <UserPlus className="h-4 w-4 text-[var(--color-primary)]" strokeWidth={2} />
                Setup Akun Admin Pertama
              </>
            ) : (
              <>
                <Lock className="h-4 w-4 text-[var(--color-primary)]" strokeWidth={2} />
                Masuk ke Sistem Gudang
              </>
            )}
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-[var(--color-text-secondary)]">
            {needsSetup
              ? 'Belum ada akun terdaftar di server ini. Buat akun Admin pertama untuk mengelola stok dan membuat akun Editor atau Viewer. Halaman ini akan terkunci otomatis setelah digunakan.'
              : 'Masukkan username dan password yang dibuat oleh Admin untuk mengakses katalog, transaksi, dan laporan stok.'}
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="mb-4 rounded-lg border border-[var(--color-danger)] bg-[var(--color-danger-soft)] px-3.5 py-2.5 text-xs font-medium text-[var(--color-danger)]"
          >
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {needsSetup && (
            <div>
              <label htmlFor="auth-name" className="block text-xs font-semibold text-[var(--color-text-secondary)]">
                Nama Lengkap Admin *
              </label>
              <input
                id="auth-name"
                type="text"
                autoComplete="name"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Misal: Joko Susilo"
                className={inputCls}
              />
            </div>
          )}

          <div>
            <label htmlFor="auth-username" className="block text-xs font-semibold text-[var(--color-text-secondary)]">
              Username *
            </label>
            <input
              id="auth-username"
              name="username"
              type="text"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              required
              value={username}
              onChange={(e) => setUsername(e.target.value.toLowerCase())}
              placeholder={needsSetup ? 'admin' : 'Masukkan username'}
              className={`${inputCls} font-mono`}
            />
          </div>

          <div>
            <label htmlFor="auth-password" className="block text-xs font-semibold text-[var(--color-text-secondary)]">
              Password *
            </label>
            <div className="relative">
              <input
                id="auth-password"
                name="password"
                type={showPass ? 'text' : 'password'}
                autoComplete={needsSetup ? 'new-password' : 'current-password'}
                required
                minLength={needsSetup ? 8 : 1}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={needsSetup ? 'Minimal 8 karakter' : 'Masukkan password'}
                className={`${inputCls} pr-12`}
              />
              <button
                type="button"
                onClick={() => setShowPass((v) => !v)}
                aria-label={showPass ? 'Sembunyikan password' : 'Tampilkan password'}
                className="absolute right-1.5 bottom-1 flex h-10 w-10 items-center justify-center rounded-md text-[var(--color-text-muted)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)]"
              >
                {showPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {needsSetup && (
            <div>
              <label htmlFor="auth-confirm" className="block text-xs font-semibold text-[var(--color-text-secondary)]">
                Ulangi Password *
              </label>
              <input
                id="auth-confirm"
                name="confirm-password"
                type={showPass ? 'text' : 'password'}
                autoComplete="new-password"
                required
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Ketik ulang password"
                className={inputCls}
              />
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full min-h-[48px] rounded-lg bg-[var(--color-primary)] px-4 text-sm font-semibold text-[var(--color-on-primary)] hover:opacity-95 disabled:opacity-60 inline-flex items-center justify-center gap-2"
          >
            {needsSetup ? (
              <>
                <ShieldCheck className="h-4 w-4" strokeWidth={2} />
                {loading ? 'Menyimpan...' : 'Buat Akun Admin & Masuk'}
              </>
            ) : (
              loading ? 'Memeriksa...' : 'Masuk'
            )}
          </button>
        </form>

        <p className="mt-6 text-center text-[11px] text-[var(--color-text-muted)]">
          Mode server pribadi · Data harga hanya terlihat oleh akun Admin
        </p>
      </div>
    </div>
  );
};
