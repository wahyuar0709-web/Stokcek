import type { SyncQueueItem, WarehouseDatabase } from '../types/inventory';

const IDB_NAME = 'stokcek_offline_v1';
const IDB_VERSION = 1;

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB tidak tersedia di browser ini.'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('cache')) {
        db.createObjectStore('cache', { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains('outbox')) {
        db.createObjectStore('outbox', { keyPath: 'idempotencyKey' });
      }
      if (!db.objectStoreNames.contains('mediaCache')) {
        db.createObjectStore('mediaCache', { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function cacheWarehouseSnapshot(
  userId: string,
  db: WarehouseDatabase
): Promise<void> {
  try {
    const idb = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = idb.transaction('cache', 'readwrite');
      tx.objectStore('cache').put({
        key: `snapshot:${userId}`,
        db,
        updatedAt: new Date().toISOString(),
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    idb.close();
  } catch {
    // Ignore cache write errors in restricted storage environments
  }
}

export async function loadCachedWarehouseSnapshot(
  userId: string
): Promise<WarehouseDatabase | null> {
  try {
    const idb = await openDB();
    const result = await new Promise<{ db: WarehouseDatabase } | undefined>((resolve, reject) => {
      const tx = idb.transaction('cache', 'readonly');
      const req = tx.objectStore('cache').get(`snapshot:${userId}`);
      req.onsuccess = () => resolve(req.result as { db: WarehouseDatabase } | undefined);
      req.onerror = () => reject(req.error);
    });
    idb.close();
    return result?.db ?? null;
  } catch {
    return null;
  }
}

export async function clearUserCache(userId: string): Promise<void> {
  try {
    const idb = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = idb.transaction(['cache', 'mediaCache'], 'readwrite');
      tx.objectStore('cache').delete(`snapshot:${userId}`);
      tx.objectStore('mediaCache').clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    idb.close();
  } catch {
    // Ignore
  }
}

export async function getOutboxItems(): Promise<SyncQueueItem[]> {
  try {
    const idb = await openDB();
    const items = await new Promise<SyncQueueItem[]>((resolve, reject) => {
      const tx = idb.transaction('outbox', 'readonly');
      const req = tx.objectStore('outbox').getAll();
      req.onsuccess = () => resolve((req.result as SyncQueueItem[]) ?? []);
      req.onerror = () => reject(req.error);
    });
    idb.close();
    return items.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  } catch {
    return [];
  }
}

export async function putOutboxItem(item: SyncQueueItem): Promise<void> {
  const idb = await openDB();
  await new Promise<void>((resolve, reject) => {
    const tx = idb.transaction('outbox', 'readwrite');
    tx.objectStore('outbox').put(item);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  idb.close();
}

export async function deleteOutboxItem(idempotencyKey: string): Promise<void> {
  const idb = await openDB();
  await new Promise<void>((resolve, reject) => {
    const tx = idb.transaction('outbox', 'readwrite');
    tx.objectStore('outbox').delete(idempotencyKey);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  idb.close();
}

export async function cacheMediaBlob(id: string, blob: Blob): Promise<void> {
  try {
    const idb = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = idb.transaction('mediaCache', 'readwrite');
      tx.objectStore('mediaCache').put({
        id,
        blob,
        cachedAt: Date.now(),
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    idb.close();
  } catch {
    // Ignore quota errors
  }
}

export async function getCachedMediaBlob(id: string): Promise<Blob | null> {
  try {
    const idb = await openDB();
    const rec = await new Promise<{ blob: Blob } | undefined>((resolve, reject) => {
      const tx = idb.transaction('mediaCache', 'readonly');
      const req = tx.objectStore('mediaCache').get(id);
      req.onsuccess = () => resolve(req.result as { blob: Blob } | undefined);
      req.onerror = () => reject(req.error);
    });
    idb.close();
    return rec?.blob ?? null;
  } catch {
    return null;
  }
}
