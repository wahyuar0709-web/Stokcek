import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, ZoomIn, ZoomOut } from 'lucide-react';
import { AuthImage } from './AuthImage';
import { useBackClose } from '../../utils/backHistory';

interface ImageLightboxProps {
  open: boolean;
  mediaId?: string | null;
  src?: string | null;
  alt: string;
  caption?: string;
  onClose: () => void;
}

export const ImageLightbox: React.FC<ImageLightboxProps> = ({
  open,
  mediaId,
  src,
  alt,
  caption,
  onClose,
}) => {
  const [zoomed, setZoomed] = useState(false);

  useBackClose(open && Boolean(mediaId || src), onClose);

  useEffect(() => {
    if (!open) {
      setZoomed(false);
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [open, onClose]);

  if (!open || (!mediaId && !src)) return null;

  const content = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Tampilan penuh: ${alt}`}
      data-testid="image-lightbox"
      className="no-print fixed inset-0 z-[120] flex flex-col bg-black/92 text-white anim-fade-in"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {/* Top Bar */}
      <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-white/15 bg-black/60 shrink-0">
        <div className="min-w-0">
          <p className="text-sm font-semibold truncate">{alt}</p>
          {caption && (
            <p className="text-xs text-white/70 font-mono truncate">{caption}</p>
          )}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setZoomed((z) => !z)}
            aria-label={zoomed ? 'Perkecil foto' : 'Perbesar foto'}
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-white/10 px-3 text-xs font-semibold text-white hover:bg-white/20 transition-colors"
          >
            {zoomed ? (
              <>
                <ZoomOut className="h-4 w-4" strokeWidth={1.75} />
                <span className="hidden sm:inline">Pas Layar</span>
              </>
            ) : (
              <>
                <ZoomIn className="h-4 w-4" strokeWidth={1.75} />
                <span className="hidden sm:inline">Perbesar</span>
              </>
            )}
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup tampilan foto penuh"
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl bg-white/10 text-white hover:bg-white/20 transition-colors"
          >
            <X className="h-5 w-5" strokeWidth={2} />
          </button>
        </div>
      </div>

      {/* Image Viewport */}
      <div
        className={`flex-1 flex p-3 sm:p-6 ${
          zoomed
            ? 'overflow-auto items-start justify-start'
            : 'overflow-hidden items-center justify-center'
        }`}
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        {src ? (
          <img
            src={src}
            alt={alt}
            onClick={() => setZoomed((z) => !z)}
            className={
              zoomed
                ? 'max-w-none w-[200%] sm:w-[175%] h-auto rounded-lg cursor-zoom-out select-none m-auto'
                : 'max-w-full max-h-full object-contain rounded-lg cursor-zoom-in select-none'
            }
          />
        ) : (
          <AuthImage
            mediaId={mediaId}
            alt={alt}
            onClick={() => setZoomed((z) => !z)}
            className={
              zoomed
                ? 'max-w-none w-[200%] sm:w-[175%] h-auto rounded-lg cursor-zoom-out select-none m-auto'
                : 'max-w-full max-h-full object-contain rounded-lg cursor-zoom-in select-none'
            }
            fallbackClassName="flex flex-col items-center justify-center gap-2 rounded-xl bg-white/10 px-6 py-8 text-white/70"
          />
        )}
      </div>

      <p className="text-center text-[11px] text-white/60 pb-3 px-4 shrink-0">
        {zoomed
          ? 'Geser untuk melihat detail · Ketuk foto untuk pas layar'
          : 'Ketuk foto untuk memperbesar · Tekan area gelap atau Esc untuk menutup'}
      </p>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
};
