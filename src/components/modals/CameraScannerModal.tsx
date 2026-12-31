import React, { useEffect, useRef, useState } from 'react';
import { BrowserMultiFormatReader } from '@zxing/browser';
import { Camera, CameraOff, Keyboard, RefreshCw, Sparkles } from 'lucide-react';
import { Modal } from '../ui/Modal';

interface CameraScannerModalProps {
  open: boolean;
  onClose: () => void;
  onDetected: (code: string) => void;
  onOpenAiFinder?: () => void;
  title?: string;
  subtitle?: string;
  manualPlaceholder?: string;
}

export const CameraScannerModal: React.FC<CameraScannerModalProps> = ({
  open,
  onClose,
  onDetected,
  onOpenAiFinder,
  title = 'Scan Barcode / Label Rak',
  subtitle,
  manualPlaceholder = 'Contoh: RDI-SP-001 atau A-01-B2',
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const manualInputRef = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<'starting' | 'active' | 'error'>('starting');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [manualCode, setManualCode] = useState('');
  const [engineLabel, setEngineLabel] = useState('');
  const [retryTick, setRetryTick] = useState(0);
  const detectedRef = useRef(false);
  const onDetectedRef = useRef(onDetected);
  onDetectedRef.current = onDetected;

  useEffect(() => {
    if (open && status === 'error') {
      const t = window.setTimeout(() => {
        manualInputRef.current?.focus();
      }, 60);
      return () => window.clearTimeout(t);
    }
  }, [open, status]);

  useEffect(() => {
    if (!open) return;
    detectedRef.current = false;
    setStatus('starting');
    setErrorMsg(null);
    setManualCode('');

    let stream: MediaStream | null = null;
    let rafId: number | null = null;
    let zxingControls: { stop: () => void } | null = null;
    let cancelled = false;

    const triggerResult = (raw: string) => {
      const cleaned = raw.trim().toUpperCase();
      if (!cleaned || detectedRef.current) return;
      detectedRef.current = true;
      try {
        if (navigator.vibrate) navigator.vibrate(60);
      } catch {
        // Ignore vibrate failures
      }
      onDetectedRef.current(cleaned);
    };

    const start = async () => {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setStatus('error');
        setErrorMsg(
          'Browser tidak mengizinkan akses kamera (pastikan halaman dibuka melalui HTTPS atau localhost).'
        );
        return;
      }

      try {
        const hasNativeDetector = typeof (window as unknown as { BarcodeDetector?: unknown }).BarcodeDetector === 'function';

        if (hasNativeDetector) {
          setEngineLabel('Pemindai Native');
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: 'environment' },
              width: { ideal: 1280 },
              height: { ideal: 720 },
            },
            audio: false,
          });
          if (cancelled) {
            stream.getTracks().forEach((t) => t.stop());
            return;
          }
          const video = videoRef.current;
          if (!video) return;
          video.srcObject = stream;
          await video.play();
          setStatus('active');

          const DetectorCtor = (window as unknown as {
            BarcodeDetector: new (opts?: { formats?: string[] }) => {
              detect: (source: HTMLVideoElement) => Promise<Array<{ rawValue?: string }>>;
            };
          }).BarcodeDetector;
          const detector = new DetectorCtor({
            formats: ['code_128', 'code_39', 'ean_13', 'ean_8', 'qr_code'],
          });

          const loop = async () => {
            if (cancelled || detectedRef.current) return;
            try {
              if (video.readyState >= 2) {
                const results = await detector.detect(video);
                if (results.length > 0 && results[0].rawValue) {
                  triggerResult(results[0].rawValue);
                  return;
                }
              }
            } catch {
              // Ignore single-frame detection errors
            }
            rafId = requestAnimationFrame(() => {
              void loop();
            });
          };
          rafId = requestAnimationFrame(() => {
            void loop();
          });
        } else {
          // Fallback using @zxing/browser for iOS Safari & desktop browsers without BarcodeDetector
          setEngineLabel('Pemindai ZXing');
          const reader = new BrowserMultiFormatReader();
          const video = videoRef.current;
          if (!video) return;
          zxingControls = await reader.decodeFromConstraints(
            {
              video: { facingMode: { ideal: 'environment' } },
              audio: false,
            },
            video,
            (result) => {
              if (result && !cancelled) {
                triggerResult(result.getText());
              }
            }
          );
          if (cancelled && zxingControls) {
            zxingControls.stop();
          } else if (!cancelled) {
            setStatus('active');
          }
        }
      } catch (err) {
        if (cancelled) return;
        setStatus('error');
        const msg =
          err instanceof Error && err.name === 'NotAllowedError'
            ? 'Izin kamera ditolak. Aktifkan izin kamera pada browser lalu coba lagi.'
            : 'Tidak dapat membuka kamera perangkat. Anda tetap dapat mengetik SKU atau memakai scanner USB/Bluetooth.';
        setErrorMsg(msg);
      }
    };

    void start();

    return () => {
      cancelled = true;
      if (rafId !== null) cancelAnimationFrame(rafId);
      if (zxingControls) {
        try {
          zxingControls.stop();
        } catch {
          // Ignore stop errors
        }
      }
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
      }
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }
    };
  }, [open, retryTick]);

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const code = manualCode.trim().toUpperCase();
    if (!code) return;
    onDetected(code);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      subtitle={
        subtitle
          ? engineLabel
            ? `${subtitle} (${engineLabel})`
            : subtitle
          : engineLabel
            ? `Arahkan kamera ke barcode SKU atau lokasi rak (${engineLabel})`
            : 'Arahkan kamera belakang ke barcode Code-128B'
      }
      size="md"
    >
      <div className="space-y-4">
        <div className="relative aspect-[4/3] w-full overflow-hidden rounded-xl border border-[var(--color-border-strong)] bg-slate-950">
          <video
            ref={videoRef}
            playsInline
            muted
            className="h-full w-full object-cover"
          />

          {status === 'active' && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="h-36 w-[80%] max-w-xs rounded-xl border-2 border-white/80 shadow-[0_0_0_9999px_rgba(2,6,23,0.38)] flex items-center">
                <div className="w-full h-0.5 bg-[var(--color-danger)]/90 animate-pulse" />
              </div>
            </div>
          )}

          {status === 'starting' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-slate-950/85 text-white text-sm">
              <Camera className="h-7 w-7 animate-pulse" strokeWidth={1.75} />
              <span>Menyalakan kamera...</span>
            </div>
          )}

          {status === 'error' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-slate-950/92 px-6 text-center text-white">
              <CameraOff className="h-8 w-8 text-[var(--color-warning)]" strokeWidth={1.75} />
              <p className="text-xs leading-relaxed text-slate-200">{errorMsg}</p>
              <button
                type="button"
                onClick={() => setRetryTick((t) => t + 1)}
                className="min-h-[44px] inline-flex items-center gap-2 rounded-lg bg-[var(--color-primary)] px-4 text-xs font-semibold text-[var(--color-on-primary)]"
              >
                <RefreshCw className="h-4 w-4" strokeWidth={2} />
                Coba Nyalakan Lagi
              </button>
            </div>
          )}
        </div>

        <form onSubmit={handleManualSubmit} className="space-y-2 border-t border-[var(--color-border-default)] pt-4">
          <label htmlFor="manual-scan-code" className="flex items-center gap-1.5 text-xs font-semibold text-[var(--color-text-secondary)]">
            <Keyboard className="h-3.5 w-3.5" strokeWidth={1.75} />
            Input Manual / Scanner USB-Bluetooth HID
          </label>
          <div className="flex gap-2">
            <input
              ref={manualInputRef}
              id="manual-scan-code"
              type="text"
              value={manualCode}
              onChange={(e) => setManualCode(e.target.value.toUpperCase())}
              placeholder={manualPlaceholder}
              className="flex-1 min-h-[48px] sm:min-h-[40px] rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 font-mono text-base sm:text-sm uppercase"
            />
            <button
              type="submit"
              className="min-h-[48px] sm:min-h-[40px] rounded-lg bg-[var(--color-primary)] px-4 text-sm font-semibold text-[var(--color-on-primary)] shrink-0"
            >
              Cari
            </button>
          </div>
        </form>

        {onOpenAiFinder && (
          <div className="border-t border-[var(--color-border-default)] pt-3">
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenAiFinder();
              }}
              data-testid="scanner-ai-finder-button"
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-[var(--color-primary)]/35 bg-[var(--color-primary-soft)] px-3 text-xs font-semibold text-[var(--color-primary)] hover:opacity-90 transition-opacity"
            >
              <Sparkles className="h-4 w-4 shrink-0" strokeWidth={2} />
              Bukan barcode? Cari pakai Foto / Tulisan AI
            </button>
          </div>
        )}
      </div>
    </Modal>
  );
};
