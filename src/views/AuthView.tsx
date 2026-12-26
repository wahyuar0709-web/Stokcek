import React, { useRef, useState } from 'react';
import { AlertCircle, Eye, EyeOff, Loader2, Lock, Warehouse } from 'lucide-react';
import { authService } from '../services/authService';
import { isSupabaseConfigured, USER_EMAIL_DOMAIN } from '../services/supabase';
import type { AuthUser } from '../types/inventory';

interface AuthViewProps {
  onAuthenticated: (user: AuthUser) => void;
}

export const AuthView: React.FC<AuthViewProps> = ({ onAuthenticated }) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [usernameError, setUsernameError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const usernameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const errorAlertRef = useRef<HTMLDivElement>(null);
  const submittingRef = useRef(false);
  const configured = isSupabaseConfigured();

  const focusErrorAlert = () => {
    window.requestAnimationFrame(() => {
      errorAlertRef.current?.focus();
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current) return;

    setError(null);
    const trimmedUsername = username.trim();
    const nextUsernameError = trimmedUsername ? null : 'Username wajib diisi.';
    const nextPasswordError = password ? null : 'Password wajib diisi.';

    setUsernameError(nextUsernameError);
    setPasswordError(nextPasswordError);

    if (nextUsernameError) {
      usernameRef.current?.focus();
      return;
    }
    if (nextPasswordError) {
      passwordRef.current?.focus();
      return;
    }

    if (!configured) {
      setError('Konfigurasi Supabase belum diatur pada environment aplikasi.');
      focusErrorAlert();
      return;
    }

    submittingRef.current = true;
    setLoading(true);
    try {
      const user = await authService.signInWithUsername(trimmedUsername, password);
      onAuthenticated(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal masuk ke sistem.');
      focusErrorAlert();
    } finally {
      submittingRef.current = false;
      setLoading(false);
    }
  };

  const inputBaseCls =
    'w-full min-h-[48px] sm:min-h-[44px] rounded-lg border bg-[var(--color-bg-surface)] px-3.5 text-base sm:text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] disabled:opacity-60';
  const inputBorderCls = (hasError: boolean) =>
    hasError
      ? 'border-[var(--color-danger)] focus:border-[var(--color-danger)]'
      : 'border-[var(--color-border-strong)]';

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
            <Lock className="h-4 w-4 text-[var(--color-primary)]" strokeWidth={2} />
            Masuk ke Sistem Gudang
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-[var(--color-text-secondary)]">
            Masukkan username dan password yang dibuat oleh Admin untuk mengakses katalog, transaksi, dan laporan stok.
          </p>
        </div>

        {!configured && (
          <div
            role="alert"
            className="mb-4 flex items-start gap-2.5 rounded-lg border border-[var(--color-warning)]/50 bg-[var(--color-warning-soft)] px-3.5 py-3 text-xs leading-relaxed text-[var(--color-warning)]"
          >
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" strokeWidth={2} />
            <span>
              Koneksi Supabase belum dikonfigurasi. Atur environment variable{' '}
              <code className="font-mono font-semibold">VITE_SUPABASE_URL</code> dan{' '}
              <code className="font-mono font-semibold">VITE_SUPABASE_ANON_KEY</code> lalu muat ulang aplikasi.
            </span>
          </div>
        )}

        {error && (
          <div
            ref={errorAlertRef}
            tabIndex={-1}
            role="alert"
            aria-live="assertive"
            data-testid="login-error-alert"
            className="mb-4 flex items-start gap-2 rounded-lg border border-[var(--color-danger)] bg-[var(--color-danger-soft)] px-3.5 py-2.5 text-xs font-medium text-[var(--color-danger)] focus:outline-none"
          >
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" strokeWidth={2} aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <div>
            <label htmlFor="auth-username" className="block text-xs font-semibold text-[var(--color-text-secondary)]">
              Username *
            </label>
            <input
              ref={usernameRef}
              id="auth-username"
              name="username"
              type="text"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              aria-required="true"
              aria-invalid={Boolean(usernameError)}
              aria-describedby={usernameError ? 'auth-username-error' : undefined}
              data-testid="login-username-input"
              disabled={!configured || loading}
              value={username}
              onChange={(e) => {
                setUsername(e.target.value.toLowerCase());
                if (usernameError) setUsernameError(null);
                if (error) setError(null);
              }}
              placeholder="Masukkan username"
              className={`mt-1.5 ${inputBaseCls} ${inputBorderCls(Boolean(usernameError))} font-mono`}
            />
            {usernameError && (
              <p
                id="auth-username-error"
                role="alert"
                className="mt-1.5 flex items-center gap-1.5 text-xs font-medium text-[var(--color-danger)]"
              >
                <AlertCircle className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
                <span>{usernameError}</span>
              </p>
            )}
          </div>

          <div>
            <label htmlFor="auth-password" className="block text-xs font-semibold text-[var(--color-text-secondary)]">
              Password *
            </label>
            <div className="relative mt-1.5">
              <input
                ref={passwordRef}
                id="auth-password"
                name="password"
                type={showPass ? 'text' : 'password'}
                autoComplete="current-password"
                aria-required="true"
                aria-invalid={Boolean(passwordError)}
                aria-describedby={passwordError ? 'auth-password-error' : undefined}
                data-testid="login-password-input"
                disabled={!configured || loading}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (passwordError) setPasswordError(null);
                  if (error) setError(null);
                }}
                placeholder="Masukkan password"
                className={`${inputBaseCls} ${inputBorderCls(Boolean(passwordError))} pr-12`}
              />
              <button
                type="button"
                disabled={!configured}
                onClick={() => setShowPass((v) => !v)}
                aria-label={showPass ? 'Sembunyikan password' : 'Tampilkan password'}
                aria-pressed={showPass}
                data-testid="login-password-toggle"
                className="absolute right-0.5 top-1/2 -translate-y-1/2 flex h-11 w-11 items-center justify-center rounded-md text-[var(--color-text-muted)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)] disabled:opacity-50"
              >
                {showPass ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
              </button>
            </div>
            {passwordError && (
              <p
                id="auth-password-error"
                role="alert"
                className="mt-1.5 flex items-center gap-1.5 text-xs font-medium text-[var(--color-danger)]"
              >
                <AlertCircle className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
                <span>{passwordError}</span>
              </p>
            )}
          </div>

          <button
            type="submit"
            disabled={!configured || loading}
            aria-busy={loading}
            data-testid="login-submit-button"
            className="w-full min-h-[48px] rounded-lg bg-[var(--color-primary)] px-4 text-sm font-semibold text-[var(--color-on-primary)] hover:opacity-95 disabled:opacity-60 disabled:cursor-not-allowed inline-flex items-center justify-center gap-2"
          >
            {loading && <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} aria-hidden="true" />}
            {loading ? 'Memeriksa...' : 'Masuk'}
          </button>
        </form>

        <p className="mt-6 text-center text-[11px] text-[var(--color-text-muted)]">
          Autentikasi Supabase (@{USER_EMAIL_DOMAIN}) · Data harga khusus akun Admin
        </p>
      </div>
    </div>
  );
};
