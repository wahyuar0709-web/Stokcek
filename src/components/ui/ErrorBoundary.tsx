import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  State
> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error.message || 'Terjadi kesalahan aplikasi.' };
  }

  componentDidCatch(error: Error) {
    console.error('StokCek ErrorBoundary:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center p-6 bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)]">
          <div className="max-w-md w-full rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-surface)] p-6 text-center">
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-[var(--color-danger-soft)] text-[var(--color-danger)]">
              <AlertTriangle className="h-6 w-6" strokeWidth={1.75} />
            </div>
            <h1 className="text-lg font-semibold">Terjadi Kendala Tampilan</h1>
            <p className="mt-2 text-sm text-[var(--color-text-secondary)]">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[var(--color-primary)] px-4 py-2 text-sm font-semibold text-[var(--color-on-primary)] hover:opacity-95"
            >
              <RotateCcw className="h-4 w-4" strokeWidth={1.75} />
              Muat Ulang Aplikasi
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
