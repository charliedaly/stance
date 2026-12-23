const DB_NAME = 'chronoatlas_media_cache_v1';
const STORE_NAME = 'thumbnails';
const DB_VERSION = 1;
const MAX_CACHED_ITEMS = 180;

interface CachedThumbnailRecord {
  key: string;
  blob: Blob;
  mime: string;
  updatedAt: number;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openCacheDb(): Promise<IDBDatabase> | null {
  if (typeof window === 'undefined' || !('indexedDB' in window)) return null;
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, {keyPath: 'key'});
        store.createIndex('updatedAt', 'updatedAt', {unique: false});
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error || new Error('IndexedDB unavailable'));
    };
  });
  return dbPromise;
}

export function makeMediaCacheKey(
  mediaId: string,
  rect?: [number, number, number, number]
): string {
  return `${mediaId}|${rect ? rect.join(',') : 'full'}`;
}

export async function getCachedMediaThumbnail(key: string): Promise<Blob | null> {
  try {
    const db = await openCacheDb();
    if (!db) return null;
    return await new Promise<Blob | null>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => {
        const rec = req.result as CachedThumbnailRecord | undefined;
        if (rec?.blob instanceof Blob && rec.blob.type.startsWith('image/')) {
          resolve(rec.blob);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

async function compressToThumbnailBlob(
  sourceBlob: Blob,
  maxEdge: number
): Promise<Blob | null> {
  if (!sourceBlob.type.startsWith('image/')) return null;
  const objUrl = URL.createObjectURL(sourceBlob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image decode failed'));
      el.src = objUrl;
    });
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    if (!w || !h) return null;
    const scale = Math.min(1, maxEdge / Math.max(w, h));
    const tw = Math.max(1, Math.round(w * scale));
    const th = Math.max(1, Math.round(h * scale));
    const canvas = document.createElement('canvas');
    canvas.width = tw;
    canvas.height = th;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, tw, th);
    return await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.78);
    });
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(objUrl);
  }
}

async function pruneOldEntries(db: IDBDatabase): Promise<void> {
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const countReq = store.count();
    countReq.onsuccess = () => {
      const total = countReq.result;
      if (total <= MAX_CACHED_ITEMS) {
        resolve();
        return;
      }
      let toDelete = total - MAX_CACHED_ITEMS;
      const idx = store.index('updatedAt');
      const cursorReq = idx.openCursor();
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (!cursor || toDelete <= 0) {
          resolve();
          return;
        }
        cursor.delete();
        toDelete -= 1;
        cursor.continue();
      };
      cursorReq.onerror = () => resolve();
    };
    countReq.onerror = () => resolve();
  });
}

export async function saveCachedMediaThumbnail(
  key: string,
  sourceUrlOrBlob: string | Blob,
  maxEdge = 640
): Promise<void> {
  try {
    const db = await openCacheDb();
    if (!db) return;
    const rawBlob =
      typeof sourceUrlOrBlob === 'string'
        ? await fetch(sourceUrlOrBlob).then((r) => r.blob())
        : sourceUrlOrBlob;
    const thumb = await compressToThumbnailBlob(rawBlob, maxEdge);
    if (!thumb) return;
    const record: CachedThumbnailRecord = {
      key,
      blob: thumb,
      mime: 'image/jpeg',
      updatedAt: Date.now(),
    };
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    await pruneOldEntries(db);
  } catch {
    // Cache writes are strictly best-effort
  }
}

export async function countCachedMediaThumbnails(): Promise<number> {
  try {
    const db = await openCacheDb();
    if (!db) return 0;
    return await new Promise<number>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).count();
      req.onsuccess = () => resolve(req.result || 0);
      req.onerror = () => resolve(0);
    });
  } catch {
    return 0;
  }
}

export async function clearCachedMediaThumbnails(): Promise<void> {
  try {
    const db = await openCacheDb();
    if (!db) return;
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore clear errors
  }
}
