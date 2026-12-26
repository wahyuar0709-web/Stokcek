import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  ClipboardCheck,
  Eye,
  EyeOff,
  Layers,
  Loader2,
  Lock,
  Printer,
  RotateCcw,
} from 'lucide-react';
import loginWarehouseHero from '../assets/images/login_warehouse_hero_1798299011884.jpg';
import { authService, AuthServiceError } from '../services/authService';
import { isSupabaseConfigured, USER_EMAIL_DOMAIN } from '../services/supabase';
import type { AuthUser } from '../types/inventory';

interface AuthViewProps {
  onAuthenticated: (user: AuthUser) => void;
  onEnterQaDemo?: () => void;
}

export const AuthView: React.FC<AuthViewProps> = ({ onAuthenticated, onEnterQaDemo }) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryableError, setRetryableError] = useState(false);
  const [usernameError, setUsernameError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [heroFailed, setHeroFailed] = useState(false);
  const usernameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const errorAlertRef = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const submittingRef = useRef(false);
  const configured = isSupabaseConfigured();

  const focusErrorAlert = () => {
    window.requestAnimationFrame(() => {
      errorAlertRef.current?.focus();
    });
  };

  const performLogin = async () => {
    if (submittingRef.current) return;

    setError(null);
    setRetryableError(false);
    const trimmedUsername = username.trim();
    const nextUsernameError = trimmedUsername ? null : 'Email atau username wajib diisi.';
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
      const isRetryable = err instanceof AuthServiceError && err.isNetwork;
      setRetryableError(isRetryable);
      setError(err instanceof Error ? err.message : 'Gagal masuk ke sistem.');
      focusErrorAlert();
    } finally {
      submittingRef.current = false;
      setLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void performLogin();
  };

  const inputBaseCls =
    'w-full min-h-[48px] sm:min-h-[44px] rounded-xl border bg-[var(--color-bg-surface)] px-3.5 text-base sm:text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] disabled:opacity-60 transition-colors';
  const inputBorderCls = (hasError: boolean) =>
    hasError
      ? 'border-[var(--color-danger)] focus:border-[var(--color-danger)]'
      : 'border-[var(--color-border-strong)] hover:border-[var(--color-text-muted)]/60';

  return (
    <div className="min-h-screen bg-[var(--color-bg-canvas)] lg:grid lg:grid-cols-12 items-stretch">
      <a
        href="#main-content"
        className="skip-link"
        onClick={(e) => {
          e.preventDefault();
          const target = mainRef.current ?? document.getElementById('main-content');
          target?.focus();
        }}
      >
        Lewati ke form masuk
      </a>

      {/* Desktop Architectural Visual Panel */}
      <aside
        aria-label="Gambaran fasilitas gudang StokCek"
        className="hidden lg:flex lg:col-span-6 xl:col-span-7 relative overflow-hidden bg-slate-900 text-white"
      >
        {!heroFailed && (
          <img
            src={loginWarehouseHero}
            alt="Lorong rak gudang spare part dan material industri yang tertata rapi"
            referrerPolicy="no-referrer"
            onError={() => setHeroFailed(true)}
            className="absolute inset-0 h-full w-full object-cover object-center"
          />
        )}
        <div
          aria-hidden="true"
          className={`absolute inset-0 ${
            heroFailed
              ? 'bg-gradient-to-br from-[#0f4c81] via-slate-900 to-slate-950'
              : 'bg-gradient-to-t from-slate-950/90 via-slate-950/40 to-slate-950/20'
          }`}
        />

        <div className="relative z-10 flex flex-col justify-between w-full p-10 xl:p-14">
          <div className="flex items-center gap-3">
            <img
              src="/icon.svg"
              alt="Logo StokCek"
              className="h-9 w-9 rounded-lg ring-1 ring-white/25 bg-white/10"
            />
            <span className="text-lg font-bold tracking-tight text-white">StokCek</span>
          </div>

          <div className="max-w-xl space-y-6">
            <div className="space-y-2.5">
              <p className="text-xs font-semibold tracking-wider text-sky-200">
                PT Rayard Deli Indonesia
              </p>
              <h2 className="text-3xl xl:text-4xl font-bold leading-tight tracking-tight text-white text-balance">
                Kendali stok gudang industri yang presisi dan siap audit.
              </h2>
              <p className="text-sm xl:text-base leading-relaxed text-slate-200 max-w-lg">
                Satu ruang kerja terpadu untuk Raw Material, Spare Part/MRO, dan Tools/Indirect — dari penerimaan barang hingga cetak kartu stok.
              </p>
            </div>

            <div className="grid grid-cols-3 gap-4 border-t border-white/20 pt-5">
              <div className="space-y-1">
                <Layers className="h-4 w-4 text-sky-300" strokeWidth={1.75} aria-hidden="true" />
                <p className="text-xs font-semibold text-white">FEFO Multi-Batch</p>
                <p className="text-[11px] leading-snug text-slate-300">
                  Prioritas kedaluwarsa otomatis dan pemisahan batch karantina.
                </p>
              </div>
              <div className="space-y-1">
                <ClipboardCheck className="h-4 w-4 text-sky-300" strokeWidth={1.75} aria-hidden="true" />
                <p className="text-xs font-semibold text-white">Opname Dinamis</p>
                <p className="text-[11px] leading-snug text-slate-300">
                  Isolasi zona rak dengan penyesuaian stok tahan konflik.
                </p>
              </div>
              <div className="space-y-1">
                <Printer className="h-4 w-4 text-sky-300" strokeWidth={1.75} aria-hidden="true" />
                <p className="text-xs font-semibold text-white">Barcode &amp; PDF</p>
                <p className="text-[11px] leading-snug text-slate-300">
                  Label rak Code-128B dan kartu stok A4 siap cetak.
                </p>
              </div>
            </div>
          </div>
        </div>
      </aside>

      {/* Form Panel */}
      <div className="lg:col-span-6 xl:col-span-5 flex flex-col justify-center min-h-screen lg:min-h-0 bg-[var(--color-bg-canvas)] lg:bg-[var(--color-bg-surface)]">
        {/* Compact Mobile Visual Banner */}
        <div className="lg:hidden relative h-40 overflow-hidden bg-slate-900">
          {!heroFailed && (
            <img
              src={loginWarehouseHero}
              alt="Lorong rak gudang industri"
              referrerPolicy="no-referrer"
              onError={() => setHeroFailed(true)}
              className="absolute inset-0 h-full w-full object-cover object-center"
            />
          )}
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/45 to-slate-950/20"
          />
          <div className="relative z-10 flex h-full flex-col justify-end px-5 pb-5">
            <div className="flex items-center gap-2.5">
              <img
                src="/icon.svg"
                alt="Logo StokCek"
                className="h-9 w-9 rounded-lg ring-1 ring-white/25"
              />
              <div>
                <h1 className="text-lg font-bold leading-tight text-white">StokCek</h1>
                <p className="text-xs text-slate-200">PT Rayard Deli Indonesia</p>
              </div>
            </div>
          </div>
        </div>

        <main
          ref={mainRef}
          id="main-content"
          tabIndex={-1}
          aria-labelledby="auth-page-title"
          className="flex-1 lg:flex-none flex flex-col justify-start lg:justify-center w-full max-w-md mx-auto px-5 py-7 sm:px-8 sm:py-10 -mt-3 lg:mt-0 rounded-t-2xl lg:rounded-none bg-[var(--color-bg-surface)] shadow-sm lg:shadow-none relative z-10 anim-fade-up focus:outline-none"
        >
          <header aria-label="Identitas aplikasi StokCek" className="hidden lg:flex items-center gap-3 mb-7">
            <img src="/icon.svg" alt="Logo StokCek" className="h-10 w-10 shrink-0 rounded-xl" />
            <div>
              <h1
                id="auth-page-title"
                className="text-xl font-bold tracking-tight text-[var(--color-text-primary)]"
              >
                StokCek
              </h1>
              <p className="text-xs text-[var(--color-text-secondary)]">
                Inventaris Gudang · PT Rayard Deli Indonesia
              </p>
            </div>
          </header>

          <section aria-labelledby="auth-form-heading">
            <div className="mb-6">
              <h2
                id="auth-form-heading"
                className="text-lg font-bold tracking-tight text-[var(--color-text-primary)] flex items-center gap-2"
              >
                <Lock className="h-4 w-4 text-[var(--color-primary)]" strokeWidth={2} aria-hidden="true" />
                Masuk ke Sistem Gudang
              </h2>
              <p className="mt-1.5 text-sm leading-relaxed text-[var(--color-text-secondary)]">
                Gunakan akun yang terdaftar oleh Admin untuk mengakses katalog, transaksi, dan laporan stok.
              </p>
            </div>

          {!configured && (
            <div
              role="alert"
              className="mb-4 flex items-start gap-2.5 rounded-lg border border-[var(--color-warning)]/50 bg-[var(--color-warning-soft)] px-3.5 py-3 text-xs leading-relaxed text-[var(--color-warning)]"
            >
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" strokeWidth={2} aria-hidden="true" />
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
              className="mb-4 rounded-lg border border-[var(--color-danger)] bg-[var(--color-danger-soft)] px-3.5 py-2.5 text-xs font-medium text-[var(--color-danger)] focus:outline-none space-y-2"
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" strokeWidth={2} aria-hidden="true" />
                <span>{error}</span>
              </div>
              {retryableError && configured && (
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void performLogin()}
                  data-testid="login-retry-button"
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-[var(--color-danger)]/50 bg-[var(--color-bg-surface)] px-3 text-xs font-semibold text-[var(--color-danger)] hover:bg-[var(--color-bg-canvas)] disabled:opacity-60"
                >
                  <RotateCcw className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                  Coba Lagi
                </button>
              )}
            </div>
          )}

          <form method="post" onSubmit={handleSubmit} noValidate className="space-y-4">
            <div>
              <label htmlFor="auth-username" className="block text-xs font-semibold text-[var(--color-text-secondary)]">
                Email atau username *
              </label>
              <input
                ref={usernameRef}
                id="auth-username"
                name="username"
                type="text"
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                required
                aria-required="true"
                aria-invalid={Boolean(usernameError)}
                aria-describedby={usernameError ? 'auth-username-error' : undefined}
                data-testid="login-username-input"
                disabled={!configured || loading}
                value={username}
                onChange={(e) => {
                  setUsername(e.target.value.toLowerCase());
                  if (usernameError) setUsernameError(null);
                  if (error) {
                    setError(null);
                    setRetryableError(false);
                  }
                }}
                placeholder="Masukkan email atau username"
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
                  required
                  aria-required="true"
                  aria-invalid={Boolean(passwordError)}
                  aria-describedby={passwordError ? 'auth-password-error' : undefined}
                  data-testid="login-password-input"
                  disabled={!configured || loading}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (passwordError) setPasswordError(null);
                    if (error) {
                      setError(null);
                      setRetryableError(false);
                    }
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
              className="w-full min-h-[48px] rounded-xl bg-[var(--color-primary)] px-4 text-sm font-semibold text-[var(--color-on-primary)] shadow-sm hover:bg-[var(--color-primary-hover)] active:scale-[0.985] transition-all disabled:opacity-60 disabled:cursor-not-allowed inline-flex items-center justify-center gap-2"
            >
              {loading && <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} aria-hidden="true" />}
              {loading ? 'Memeriksa...' : 'Masuk'}
            </button>

            <div className="pt-1 text-center">
              <button
                type="button"
                aria-expanded={helpOpen}
                aria-controls="auth-help-panel"
                onClick={() => setHelpOpen((v) => !v)}
                className="text-xs font-medium text-[var(--color-primary)] hover:underline"
              >
                {helpOpen ? 'Sembunyikan bantuan login' : 'Lupa password atau butuh bantuan login?'}
              </button>
              {helpOpen && (
                <div
                  id="auth-help-panel"
                  className="mt-2.5 rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-subtle)] px-3.5 py-2.5 text-left text-xs leading-relaxed text-[var(--color-text-secondary)] anim-fade-in"
                >
                  Pendaftaran publik dan reset password mandiri dinonaktifkan demi keamanan gudang. Hubungi Admin gudang PT Rayard Deli Indonesia untuk reset password atau aktivasi akun.
                </div>
              )}
            </div>
          </form>
        </section>

        <footer aria-label="Informasi autentikasi">
          {onEnterQaDemo && (
            <div className="mt-5 border-t border-[var(--color-border-default)] pt-4 space-y-2">
              <p className="text-center text-[11px] text-[var(--color-text-muted)]">
                Mode audit tanpa kredensial produksi (data sintetis, baca saja, tanpa harga):
              </p>
              <button
                type="button"
                onClick={onEnterQaDemo}
                disabled={loading}
                data-testid="qa-demo-login-button"
                className="w-full min-h-[44px] rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-subtle)] px-4 text-xs sm:text-sm font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-canvas)] active:scale-[0.985] transition-all disabled:opacity-60 inline-flex items-center justify-center gap-2"
              >
                Masuk Mode Demo QA (Baca Saja)
              </button>
            </div>
          )}

          <p className="mt-6 text-center text-[11px] text-[var(--color-text-muted)]">
            Autentikasi Supabase (@{USER_EMAIL_DOMAIN}) · Data harga khusus akun Admin
          </p>
        </footer>
        </main>
      </div>
    </div>
  );
};
