import type {GenealogyDataset} from '../types/genealogy';

const DB_NAME = 'chronoatlas_dataset_cache_v1';
const STORE_NAME = 'datasets';
const DB_VERSION = 1;
const ACTIVE_KEY = 'active_dataset';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDatasetDb(): Promise<IDBDatabase> | null {
  if (typeof window === 'undefined' || !('indexedDB' in window)) return null;
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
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

export async function saveCachedDataset(dataset: GenealogyDataset): Promise<void> {
  try {
    const db = await openDatasetDb();
    if (!db) return;
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(dataset, ACTIVE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed to cache dataset'));
    });
  } catch {
    // Ignore IndexedDB quota/privacy errors cleanly
  }
}

export async function loadCachedDataset(): Promise<GenealogyDataset | null> {
  try {
    const db = await openDatasetDb();
    if (!db) return null;
    return await new Promise<GenealogyDataset | null>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(ACTIVE_KEY);
      req.onsuccess = () => {
        const val = req.result as GenealogyDataset | undefined;
        if (val?.people?.length && val?.events?.length) {
          resolve(val);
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

export async function clearCachedDataset(): Promise<void> {
  try {
    const db = await openDatasetDb();
    if (!db) return;
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.delete(ACTIVE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore
  }
}
