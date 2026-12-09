import type { SerializedWorldV1 } from './WorldState';

export type SaveSlotId = 'autosave' | 'slot_1' | 'slot_2' | 'slot_3';

export interface SaveSlotMeta {
  id: SaveSlotId;
  label: string;
  cityName: string;
  savedAt: string;
  population: number;
  treasury: number;
  day: number;
}

export interface StoredSaveEntry {
  meta: SaveSlotMeta;
  data: SerializedWorldV1;
}

export const SAVE_SLOT_DEFINITIONS: Array<{ id: SaveSlotId; label: string; isAuto?: boolean }> = [
  { id: 'autosave', label: '自動存檔', isAuto: true },
  { id: 'slot_1', label: '存檔槽 1' },
  { id: 'slot_2', label: '存檔槽 2' },
  { id: 'slot_3', label: '存檔槽 3' },
];

const DB_NAME = 'thecity_saves_v1';
const STORE_NAME = 'slots';
const LS_PREFIX = 'thecity_save_';

function hasIndexedDB(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'meta.id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function lsGet(slotId: SaveSlotId): StoredSaveEntry | null {
  try {
    const raw = localStorage.getItem(`${LS_PREFIX}${slotId}`);
    if (!raw) return null;
    return JSON.parse(raw) as StoredSaveEntry;
  } catch {
    return null;
  }
}

function lsSet(slotId: SaveSlotId, entry: StoredSaveEntry): void {
  localStorage.setItem(`${LS_PREFIX}${slotId}`, JSON.stringify(entry));
}

function lsDelete(slotId: SaveSlotId): void {
  localStorage.removeItem(`${LS_PREFIX}${slotId}`);
}

export async function saveToSlot(
  slotId: SaveSlotId,
  data: SerializedWorldV1,
  meta: SaveSlotMeta,
): Promise<void> {
  const entry: StoredSaveEntry = { meta, data };
  if (!hasIndexedDB()) {
    lsSet(slotId, entry);
    return;
  }
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(entry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    lsSet(slotId, entry);
  }
}

export async function loadFromSlot(slotId: SaveSlotId): Promise<StoredSaveEntry | null> {
  if (!hasIndexedDB()) {
    return lsGet(slotId);
  }
  try {
    const db = await openDB();
    const entry = await new Promise<StoredSaveEntry | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(slotId);
      req.onsuccess = () => resolve(req.result as StoredSaveEntry | undefined);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return entry ?? lsGet(slotId);
  } catch {
    return lsGet(slotId);
  }
}

export async function listSaveSlots(): Promise<Record<SaveSlotId, SaveSlotMeta | null>> {
  const result: Record<SaveSlotId, SaveSlotMeta | null> = {
    autosave: null,
    slot_1: null,
    slot_2: null,
    slot_3: null,
  };
  for (const def of SAVE_SLOT_DEFINITIONS) {
    const entry = await loadFromSlot(def.id);
    if (entry?.meta) {
      result[def.id] = entry.meta;
    }
  }
  return result;
}

export async function deleteSaveSlot(slotId: SaveSlotId): Promise<void> {
  lsDelete(slotId);
  if (!hasIndexedDB()) return;
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(slotId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore fallback cleanup error
  }
}

export function parseImportedWorldJson(rawText: string): SerializedWorldV1 {
  const parsed = JSON.parse(rawText) as Partial<SerializedWorldV1>;
  if (
    !parsed ||
    parsed.version !== 1 ||
    typeof parsed.cityName !== 'string' ||
    typeof parsed.treasury !== 'number' ||
    typeof parsed.clockTick !== 'number' ||
    !parsed.taxRates ||
    !parsed.roads ||
    !Array.isArray(parsed.roads.nodes) ||
    !Array.isArray(parsed.roads.segments) ||
    !parsed.zones ||
    !Array.isArray(parsed.zones.lots) ||
    !Array.isArray(parsed.zones.buildings) ||
    !Array.isArray(parsed.services)
  ) {
    throw new Error('存檔檔案格式不正確或已損壞');
  }
  return parsed as SerializedWorldV1;
}
