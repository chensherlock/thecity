import type { SimSpeed } from './SimClock';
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
  speed?: SimSpeed;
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
  try {
    return typeof indexedDB !== 'undefined';
  } catch {
    return false;
  }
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

async function runTransaction<T>(
  mode: 'readonly' | 'readwrite',
  request: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openDB();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, mode);
      tx.onerror = tx.onabort = () => reject(tx.error ?? new Error('存檔交易中止'));
      const req = request(tx.objectStore(STORE_NAME));
      // A request can succeed before the transaction aborts, e.g. on quota exhaustion.
      tx.oncomplete = () => resolve(req.result);
    });
  } finally {
    db.close();
  }
}

function lsGet(slotId: SaveSlotId): StoredSaveEntry | null {
  try {
    const raw = localStorage.getItem(`${LS_PREFIX}${slotId}`);
    if (!raw) return null;
    const entry = JSON.parse(raw) as StoredSaveEntry;
    return entry?.meta?.id === slotId && entry.data?.version === 1 &&
      typeof entry.meta.savedAt === 'string' ? entry : null;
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

// pagehide cannot wait for an IndexedDB transaction. loadFromSlot compares both timestamps.
export function saveBeforeExit(entry: StoredSaveEntry): void {
  lsSet('autosave', entry);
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
    await runTransaction('readwrite', (store) => store.put(entry));
  } catch {
    lsSet(slotId, entry);
  }
}

export async function loadFromSlot(slotId: SaveSlotId): Promise<StoredSaveEntry | null> {
  if (!hasIndexedDB()) {
    return lsGet(slotId);
  }
  try {
    const entry = await runTransaction<StoredSaveEntry | undefined>('readonly', (store) => store.get(slotId));
    const fallback = lsGet(slotId);
    if (!entry || (fallback && Date.parse(fallback.meta.savedAt) > Date.parse(entry.meta.savedAt))) return fallback;
    return entry;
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
  await runTransaction('readwrite', (store) => store.delete(slotId));
}

export function parseImportedWorldJson(rawText: string): SerializedWorldV1 {
  return validateWorldSave(JSON.parse(rawText));
}

export function validateWorldSave(parsed: Partial<SerializedWorldV1>): SerializedWorldV1 {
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
