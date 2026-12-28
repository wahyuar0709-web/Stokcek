export type FeedbackToastType = 'success' | 'warning' | 'error' | 'info';
export type SoundTone = 'success' | 'transfer' | 'warning' | 'error';

export const SOUND_ENABLED_STORAGE_KEY = 'stokcek_sound_enabled';
const MIN_FEEDBACK_GAP_MS = 180;

let sharedAudioCtx: AudioContext | null = null;
let lastFeedbackAt = 0;

export function isSoundEnabled(): boolean {
  try {
    const raw = window.localStorage.getItem(SOUND_ENABLED_STORAGE_KEY);
    // Default ON sesuai preferensi operasional
    if (raw === null) return true;
    return raw !== 'false' && raw !== '0';
  } catch {
    return true;
  }
}

export function setSoundEnabled(enabled: boolean): void {
  try {
    window.localStorage.setItem(SOUND_ENABLED_STORAGE_KEY, enabled ? 'true' : 'false');
  } catch {
    // Abaikan jika localStorage tidak tersedia (private mode)
  }
}

/**
 * Menentukan jenis nada standar profesional berdasarkan notifikasi transaksi.
 * Mengembalikan `null` untuk notifikasi informatif / sesi agar tidak berisik.
 */
export function resolveFeedbackTone(
  type: FeedbackToastType,
  message: string
): SoundTone | null {
  if (type === 'info') return null;
  const text = message.trim().toLowerCase();
  if (!text) return null;

  if (type === 'success') {
    if (
      text.includes('pindah') ||
      text.includes('transfer') ||
      text.includes('rak default')
    ) {
      return 'transfer';
    }
    return 'success';
  }

  if (type === 'warning') {
    if (
      text.includes('memuat snapshot offline') ||
      text.includes('sesi login') ||
      text.includes('tidak ada barang') ||
      text.includes('belum ada')
    ) {
      return null;
    }
    return 'warning';
  }

  return 'error';
}

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedAudioCtx) {
    try {
      sharedAudioCtx = new Ctx();
    } catch {
      return null;
    }
  }
  if (sharedAudioCtx.state === 'suspended') {
    void sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

function playTone(
  ctx: AudioContext,
  freq: number,
  startOffsetSec: number,
  durationSec: number,
  volume = 0.08,
  wave: OscillatorType = 'sine'
) {
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = wave;
  osc.frequency.setValueAtTime(freq, now + startOffsetSec);
  gain.gain.setValueAtTime(0.0001, now + startOffsetSec);
  gain.gain.exponentialRampToValueAtTime(volume, now + startOffsetSec + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffsetSec + durationSec);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now + startOffsetSec);
  osc.stop(now + startOffsetSec + durationSec + 0.02);
}

/**
 * Nada standar profesional ala terminal barcode / enterprise (tanpa ucapan).
 */
export function playChime(tone: SoundTone): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    if (tone === 'success') {
      // Clean two-note ascending chime (C6 -> E6)
      playTone(ctx, 1046.5, 0, 0.095, 0.075, 'sine');
      playTone(ctx, 1318.5, 0.085, 0.14, 0.075, 'sine');
    } else if (tone === 'transfer') {
      // Distinct crisp rack-move interval (G5 -> D6)
      playTone(ctx, 783.99, 0, 0.085, 0.07, 'sine');
      playTone(ctx, 1174.66, 0.09, 0.135, 0.07, 'sine');
    } else if (tone === 'warning') {
      // Muted double pulse (E5 -> E5)
      playTone(ctx, 659.25, 0, 0.085, 0.06, 'triangle');
      playTone(ctx, 659.25, 0.125, 0.095, 0.06, 'triangle');
    } else {
      // Low muted two-step tone (C4 -> Bb3) — tegas tapi halus
      playTone(ctx, 261.63, 0, 0.11, 0.085, 'triangle');
      playTone(ctx, 233.08, 0.11, 0.18, 0.085, 'triangle');
    }
  } catch {
    // Abaikan jika perangkat memblokir audio
  }
}

function triggerVibrate(tone: SoundTone): void {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
  try {
    if (tone === 'success' || tone === 'transfer') navigator.vibrate(40);
    else if (tone === 'warning') navigator.vibrate([35, 35, 35]);
    else navigator.vibrate([85, 45, 85]);
  } catch {
    // Abaikan jika getar tidak didukung
  }
}

export function playToastFeedback(type: FeedbackToastType, message: string): void {
  if (typeof window === 'undefined' || type === 'info') return;
  if (!isSoundEnabled()) return;

  const tone = resolveFeedbackTone(type, message);
  if (!tone) return;

  const now = Date.now();
  if (now - lastFeedbackAt < MIN_FEEDBACK_GAP_MS) return;
  lastFeedbackAt = now;

  triggerVibrate(tone);
  playChime(tone);
}

export function playTestSound(tone: SoundTone): void {
  if (typeof window === 'undefined') return;
  triggerVibrate(tone);
  playChime(tone);
}
