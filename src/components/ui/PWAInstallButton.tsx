import React, { useState } from 'react';
import { Download } from 'lucide-react';
import { usePWAInstall } from '../../hooks/usePWAInstall';
import { Modal } from './Modal';

export const PWAInstallButton: React.FC<{ compact?: boolean; fullWidth?: boolean }> = ({
  compact = false,
  fullWidth = false,
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  const btnSizeCls = compact
    ? 'h-12 w-12 sm:h-9 sm:w-auto sm:px-3 justify-center'
    : fullWidth
      ? 'w-full min-h-[48px] px-3.5 justify-start'
      : 'min-h-[48px] sm:min-h-[40px] px-3.5 justify-center';

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        aria-label="Pasang aplikasi StokCek"
        className={`inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] text-sm font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] ${btnSizeCls}`}
      >
        <Download className="h-4 w-4 shrink-0" strokeWidth={1.75} />
        <span className={compact ? 'hidden sm:inline' : ''}>Pasang Aplikasi</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          aria-label="Panduan pasang StokCek di iOS"
          className={`inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] text-sm font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] ${btnSizeCls}`}
        >
          <Download className="h-4 w-4 shrink-0" strokeWidth={1.75} />
          <span className={compact ? 'hidden sm:inline' : ''}>Pasang iOS</span>
        </button>
        <Modal
          open={showIOSGuide}
          onClose={() => setShowIOSGuide(false)}
          title="Pasang StokCek di iPhone / iPad"
          size="sm"
          footer={
            <button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              className="min-h-[44px] rounded-lg bg-[var(--color-primary)] px-4 text-sm font-semibold text-[var(--color-on-primary)]"
            >
              Mengerti
            </button>
          }
        >
          <ol className="space-y-2 text-sm text-[var(--color-text-secondary)] list-decimal list-inside">
            <li>Ketuk tombol <strong>Bagikan (Share)</strong> di toolbar Safari.</li>
            <li>Gulir ke bawah lalu pilih <strong>Tambahkan ke Layar Utama</strong>.</li>
            <li>Ketuk <strong>Tambah</strong> untuk membuka StokCek seperti aplikasi native.</li>
          </ol>
        </Modal>
      </>
    );
  }

  return null;
};
