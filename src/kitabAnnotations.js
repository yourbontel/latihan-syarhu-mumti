// Penyimpanan lokal (IndexedDB) + sinkronisasi server per siswa untuk coretan kitab

const DB_NAME = 'mumti_kitab_annotations_v1';
const STORE_NAME = 'pages';
const memoryFallback = new Map();

export function clearMemoryAnnotationCache() {
  memoryFallback.clear();
}

function openAnnotationDb() {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      resolve(null);
      return;
    }
    const req = window.indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function makeRecordKey(userKey, pageKey) {
  return `${userKey || 'guest'}::${pageKey}`;
}

export async function loadLocalAnnotation(userKey, pageKey) {
  const key = makeRecordKey(userKey, pageKey);
  try {
    const db = await openAnnotationDb();
    if (!db) {
      return memoryFallback.get(key) || { strokes: [], updatedAt: null };
    }
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => {
        const record = req.result;
        resolve(record ? { strokes: record.strokes || [], updatedAt: record.updatedAt || null } : { strokes: [], updatedAt: null });
      };
      req.onerror = () => resolve({ strokes: [], updatedAt: null });
    });
  } catch {
    return memoryFallback.get(key) || { strokes: [], updatedAt: null };
  }
}

export async function saveLocalAnnotation(userKey, pageKey, strokes, updatedAt = new Date().toISOString()) {
  const key = makeRecordKey(userKey, pageKey);
  const record = { key, userKey, pageKey, strokes, updatedAt };
  memoryFallback.set(key, { strokes, updatedAt });
  try {
    const db = await openAnnotationDb();
    if (!db) return record;
    await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore IndexedDB quota/privacy errors; memoryFallback already updated
  }
  return record;
}

export async function fetchServerAnnotation(pageKey) {
  const response = await fetch(`/api/kitab-annotations?pageKey=${encodeURIComponent(pageKey)}`, {
    method: 'GET',
    credentials: 'same-origin',
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    const err = new Error(data.error || `HTTP ${response.status}`);
    err.status = response.status;
    throw err;
  }
  return response.json();
}

export async function saveServerAnnotation(pageKey, strokes) {
  const response = await fetch('/api/kitab-annotations', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pageKey, strokes }),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    const err = new Error(data.error || `HTTP ${response.status}`);
    err.status = response.status;
    throw err;
  }
  return response.json();
}
