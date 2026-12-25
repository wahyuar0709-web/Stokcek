import { compressImageFile } from '../utils/imageCompress';
import { cacheMediaBlob, deleteCachedMediaBlob } from './offlineStore';
import { getSupabaseClient } from './supabase';

export const MEDIA_BUCKET = 'media';
export const MAX_MEDIA_BYTES = 2 * 1024 * 1024; // 2 MB (matches Supabase Storage bucket limit)

export type MediaMimeType = 'image/webp' | 'image/jpeg' | 'image/png';

interface AttachMediaResult {
  id: string;
  storage_path: string;
  previous_photo_id: string | null;
  previous_photo_path: string | null;
}

interface DeleteMediaResult {
  id: string;
  storage_path: string;
}

function normalizeMimeType(raw: string): MediaMimeType {
  const lower = (raw || '').toLowerCase();
  if (lower === 'image/webp') return 'image/webp';
  if (lower === 'image/jpeg' || lower === 'image/jpg') return 'image/jpeg';
  if (lower === 'image/png') return 'image/png';
  throw new Error('Format gambar harus WebP, JPEG, atau PNG.');
}

function extensionFromMime(mimeType: MediaMimeType): string {
  if (mimeType === 'image/webp') return 'webp';
  if (mimeType === 'image/png') return 'png';
  return 'jpg';
}

function generateObjectId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function removeStoragePathsBestEffort(paths: Array<string | null | undefined>): Promise<void> {
  const valid = paths.filter((p): p is string => typeof p === 'string' && p.length > 0);
  if (valid.length === 0) return;
  try {
    const supabase = getSupabaseClient();
    await supabase.storage.from(MEDIA_BUCKET).remove(valid);
  } catch {
    // Best-effort cleanup; ignore secondary removal failure
  }
}

function toFriendlyStorageError(err: unknown, fallback: string): Error {
  const obj = (err ?? {}) as { message?: string; statusCode?: string | number };
  const msg = typeof obj.message === 'string' ? obj.message : fallback;
  const lower = msg.toLowerCase();

  if (lower.includes('bucket not found')) {
    return new Error('Bucket penyimpanan foto "media" belum tersedia di Supabase Storage.');
  }
  if (lower.includes('row-level security') || lower.includes('permission') || lower.includes('akses ditolak')) {
    return new Error('Akses ditolak saat mengakses penyimpanan foto. Pastikan akun aktif ber-peran Editor/Admin.');
  }
  if (lower.includes('payload too large') || lower.includes('exceeded the maximum allowed size')) {
    return new Error('Ukuran file foto melebihi batas maksimal 2 MB.');
  }
  if (lower.includes('failed to fetch') || lower.includes('network')) {
    return new Error('Koneksi terputus saat mengunggah/mengunduh foto.');
  }
  return new Error(msg || fallback);
}

export async function uploadAndAttachMedia(params: {
  entityType: 'item' | 'receipt';
  entityId: string;
  blob: Blob;
  mimeType: string;
}): Promise<{ id: string; storagePath: string }> {
  const mimeType = normalizeMimeType(params.mimeType || params.blob.type);
  if (!params.entityId.trim()) {
    throw new Error('ID entitas media tidak valid.');
  }
  if (params.blob.size <= 0 || params.blob.size > MAX_MEDIA_BYTES) {
    throw new Error('Ukuran file gambar harus antara 1 byte dan 2 MB.');
  }

  const folder = params.entityType === 'item' ? 'items' : 'receipts';
  const storagePath = `${folder}/${generateObjectId()}.${extensionFromMime(mimeType)}`;
  const supabase = getSupabaseClient();

  const { error: uploadError } = await supabase.storage
    .from(MEDIA_BUCKET)
    .upload(storagePath, params.blob, {
      contentType: mimeType,
      upsert: false,
    });

  if (uploadError) {
    throw toFriendlyStorageError(uploadError, 'Gagal mengunggah file foto ke Supabase Storage.');
  }

  let rpcData: AttachMediaResult;
  try {
    const { data, error: rpcError } = await supabase.rpc('rpc_attach_media', {
      p_entity_type: params.entityType,
      p_entity_id: params.entityId,
      p_storage_path: storagePath,
      p_mime_type: mimeType,
      p_size_bytes: params.blob.size,
    });
    if (rpcError || !data) {
      throw rpcError ?? new Error('Respons server tidak lengkap saat menyimpan metadata foto.');
    }
    rpcData = data as AttachMediaResult;
  } catch (err) {
    // Roll back uploaded file so no orphaned objects remain in Storage
    await removeStoragePathsBestEffort([storagePath]);
    throw toFriendlyStorageError(err, 'Gagal menautkan foto ke data.');
  }

  // Cache new blob locally for immediate offline-ready display
  await cacheMediaBlob(rpcData.id, params.blob);

  // Clean up previous item photo only AFTER the replacement metadata succeeded
  if (params.entityType === 'item' && rpcData.previous_photo_id && rpcData.previous_photo_id !== rpcData.id) {
    let oldPath = rpcData.previous_photo_path;
    try {
      const { data: delData } = await supabase.rpc('rpc_delete_media', {
        p_media_id: rpcData.previous_photo_id,
      });
      const parsed = delData as DeleteMediaResult | null;
      if (parsed?.storage_path) {
        oldPath = parsed.storage_path;
      }
    } catch {
      // Non-fatal: replacement photo is already saved and linked
    }
    await removeStoragePathsBestEffort([oldPath]);
    await deleteCachedMediaBlob(rpcData.previous_photo_id);
  }

  return { id: rpcData.id, storagePath: rpcData.storage_path };
}

export async function uploadItemPhotoFromFile(
  itemId: string,
  file: File
): Promise<{ id: string; storagePath: string }> {
  const compressed = await compressImageFile(file, 'item');
  return uploadAndAttachMedia({
    entityType: 'item',
    entityId: itemId,
    blob: compressed.blob,
    mimeType: compressed.mimeType,
  });
}

export async function uploadItemPhotoFromBlob(
  itemId: string,
  blob: Blob,
  mimeType: string
): Promise<{ id: string; storagePath: string }> {
  return uploadAndAttachMedia({
    entityType: 'item',
    entityId: itemId,
    blob,
    mimeType,
  });
}

export async function uploadReceiptPhoto(
  txId: string,
  blob: Blob,
  mimeType: string
): Promise<{ id: string; storagePath: string }> {
  return uploadAndAttachMedia({
    entityType: 'receipt',
    entityId: txId,
    blob,
    mimeType,
  });
}

export async function deleteMedia(mediaId: string): Promise<void> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('rpc_delete_media', {
    p_media_id: mediaId,
  });
  if (error) {
    throw toFriendlyStorageError(error, 'Gagal menghapus metadata foto.');
  }
  const deleted = data as DeleteMediaResult | null;
  await removeStoragePathsBestEffort([deleted?.storage_path]);
  await deleteCachedMediaBlob(mediaId);
}

export async function fetchMediaBlob(mediaId: string): Promise<Blob> {
  const supabase = getSupabaseClient();
  const { data: row, error: metaError } = await supabase
    .from('media')
    .select('storage_path, mime_type')
    .eq('id', mediaId)
    .maybeSingle();

  if (metaError) {
    throw toFriendlyStorageError(metaError, 'Gagal membaca metadata foto.');
  }
  if (!row || !row.storage_path) {
    throw new Error('Data foto tidak ditemukan.');
  }

  const { data: blob, error: dlError } = await supabase.storage
    .from(MEDIA_BUCKET)
    .download(row.storage_path);

  if (dlError || !blob) {
    throw toFriendlyStorageError(dlError, 'Gagal mengunduh foto dari Supabase Storage.');
  }

  if (row.mime_type && blob.type !== row.mime_type) {
    return blob.slice(0, blob.size, row.mime_type);
  }
  return blob;
}

export const mediaService = {
  uploadAndAttachMedia,
  uploadItemPhotoFromFile,
  uploadItemPhotoFromBlob,
  uploadReceiptPhoto,
  deleteMedia,
  fetchMediaBlob,
};
