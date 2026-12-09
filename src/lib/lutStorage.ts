import type { LutPreset } from './types';

const DB_NAME = 'kino-lut-storage';
const DB_VERSION = 1;
const STORE_NAME = 'custom_luts';

interface StoredLutRecord {
  id: string;
  code: string;
  name: string;
  subtitle: string;
  size: number;
  buffer: ArrayBuffer;
  swatches: [string, string, string];
  createdAt: number;
}

function openLutDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !('indexedDB' in window)) {
      reject(new Error('IndexedDB tidak tersedia di browser ini.'));
      return;
    }

    const req = window.indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };

    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Gagal membuka penyimpanan lokal LUT.'));
  });
}

export async function loadCustomLuts(): Promise<LutPreset[]> {
  try {
    const db = await openLutDb();
    return await new Promise<LutPreset[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();

      req.onsuccess = () => {
        const rows = (req.result as StoredLutRecord[]) ?? [];
        const presets: LutPreset[] = rows
          .sort((a, b) => b.createdAt - a.createdAt)
          .map((row) => ({
            id: row.id,
            code: row.code,
            name: row.name,
            subtitle: row.subtitle,
            category: 'CUSTOM',
            size: row.size,
            data: new Float32Array(row.buffer),
            swatches: row.swatches,
            isCustom: true,
            createdAt: row.createdAt,
          }));
        resolve(presets);
      };

      req.onerror = () => reject(req.error ?? new Error('Gagal membaca custom LUT.'));
      tx.oncomplete = () => db.close();
    });
  } catch {
    return [];
  }
}

export async function saveCustomLut(preset: LutPreset): Promise<void> {
  const db = await openLutDb();
  const buffer = new ArrayBuffer(preset.data.byteLength);
  new Float32Array(buffer).set(preset.data);

  const record: StoredLutRecord = {
    id: preset.id,
    code: preset.code,
    name: preset.name,
    subtitle: preset.subtitle,
    size: preset.size,
    buffer,
    swatches: preset.swatches,
    createdAt: preset.createdAt ?? Date.now(),
  };

  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.put(record);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error ?? new Error('Gagal menyimpan custom LUT.'));
    tx.oncomplete = () => db.close();
  });
}

export async function deleteCustomLut(id: string): Promise<void> {
  const db = await openLutDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.delete(id);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error ?? new Error('Gagal menghapus custom LUT.'));
    tx.oncomplete = () => db.close();
  });
}
