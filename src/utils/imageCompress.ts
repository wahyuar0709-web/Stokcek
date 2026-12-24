export interface CompressedImage {
  blob: Blob;
  mimeType: 'image/webp' | 'image/jpeg';
  width: number;
  height: number;
  sizeBytes: number;
}

/**
 * Resizes and compresses an image file in the browser via Canvas.
 * Defaults:
 * - item photos: max 900px, quality 0.78 (~50–100 KB)
 * - receipt photos: max 1400px, quality 0.82 (~150–350 KB)
 */
export async function compressImageFile(
  file: File,
  preset: 'item' | 'receipt' = 'item'
): Promise<CompressedImage> {
  if (!file.type.startsWith('image/')) {
    throw new Error('File yang dipilih harus berupa gambar (JPG, PNG, atau WebP).');
  }
  if (file.size > 15 * 1024 * 1024) {
    throw new Error('Ukuran file asli maksimal 15 MB.');
  }

  const maxDim = preset === 'item' ? 900 : 1400;
  const targetMaxBytes = preset === 'item' ? 140 * 1024 : 420 * 1024;
  let quality = preset === 'item' ? 0.8 : 0.84;

  const bitmap = await loadImageElement(file);
  const scale = Math.min(1, maxDim / Math.max(bitmap.naturalWidth, bitmap.naturalHeight));
  const width = Math.max(1, Math.round(bitmap.naturalWidth * scale));
  const height = Math.max(1, Math.round(bitmap.naturalHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Browser tidak mendukung pemrosesan gambar.');
  }
  ctx.drawImage(bitmap, 0, 0, width, height);

  // Prefer WebP when supported, fallback to JPEG
  let blob = await canvasToBlob(canvas, 'image/webp', quality);
  let mimeType: 'image/webp' | 'image/jpeg' = 'image/webp';
  if (!blob || blob.type !== 'image/webp') {
    mimeType = 'image/jpeg';
    blob = await canvasToBlob(canvas, 'image/jpeg', quality);
  }

  // Lower quality progressively if still larger than target
  while (blob && blob.size > targetMaxBytes && quality > 0.45) {
    quality -= 0.1;
    const next = await canvasToBlob(canvas, mimeType, quality);
    if (next) blob = next;
    else break;
  }

  if (!blob) {
    throw new Error('Gagal mengompres gambar.');
  }

  return {
    blob,
    mimeType,
    width,
    height,
    sizeBytes: blob.size,
  };
}

function loadImageElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Gagal membaca file gambar.'));
    };
    img.src = url;
  });
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mime: string,
  quality: number
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mime, quality);
  });
}
