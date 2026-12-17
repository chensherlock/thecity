import { afterEach, describe, expect, it, vi } from 'vitest';
import { saveBeforeExit, validateWorldSave, deleteSaveSlot, loadFromSlot, saveToSlot, type StoredSaveEntry } from './SaveStorage';
import { WorldState } from './WorldState';

function entry(day: number): StoredSaveEntry {
  const data = new WorldState().serialize();
  data.savedAt = new Date(2026, 0, day).toISOString();
  return {
    data,
    meta: {
      id: 'autosave', label: 'test', cityName: data.cityName, savedAt: data.savedAt,
      population: 0, treasury: data.treasury, day,
    },
  };
}

function mockStores(primary: StoredSaveEntry) {
  let local: string | null = null;
  const storage = {
    getItem: () => local,
    setItem: vi.fn((_key: string, value: string) => { local = value; }),
    removeItem: () => { local = null; },
  };
  const tx = {
    abort: false,
    onabort: () => {},
    oncomplete: () => {},
    objectStore: () => ({
      get: () => ({ result: primary }),
      put: () => ({ result: 'autosave' }),
      delete: () => ({ result: undefined }),
    }),
  };
  const db = {
    close: vi.fn(),
    transaction: () => {
      queueMicrotask(() => tx.abort ? tx.onabort() : tx.oncomplete());
      return tx;
    },
  };
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('indexedDB', {
    open: () => {
      const req = { result: db, onsuccess: () => {} };
      queueMicrotask(() => req.onsuccess());
      return req;
    },
  });
  return { tx, db, storage };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('save slot recovery', () => {
  it('resumes the newer page-exit snapshot including pause state before the next periodic save', async () => {
    const primary = entry(1);
    const { storage } = mockStores(primary);
    const latest = entry(2);
    latest.meta.speed = 0;
    latest.data.treasury = 876543;
    saveBeforeExit(latest);
    expect(storage.setItem).toHaveBeenCalledWith('thecity_save_autosave', expect.any(String));
    const restored = await loadFromSlot('autosave');
    expect(restored?.meta.speed).toBe(0);
    expect(validateWorldSave(restored!.data).treasury).toBe(876543);
    Object.assign(primary, entry(3));
    expect((await loadFromSlot('autosave'))?.meta.day).toBe(3);
  });

  it('rejects incomplete snapshots before loading them into the active engine', () => {
    expect(() => validateWorldSave({ version: 1 })).toThrow('存檔檔案格式');
  });

  it('keeps the latest save readable after an aborted write and a subsequent recovery', async () => {
    const primary = entry(1);
    const backup = entry(2);
    const { tx, db } = mockStores(primary);
    tx.abort = true;
    await saveToSlot('autosave', backup.data, backup.meta);
    expect((await loadFromSlot('autosave'))?.meta.day).toBe(2);
    tx.abort = false;
    expect((await loadFromSlot('autosave'))?.meta.day).toBe(2);
    Object.assign(primary, entry(3));
    expect((await loadFromSlot('autosave'))?.meta.day).toBe(3);
    expect(db.close).toHaveBeenCalledTimes(4);
  });

  it('ignores malformed fallback data when the primary save is available', async () => {
    const { storage } = mockStores(entry(1));
    storage.setItem('thecity_save_autosave', '{}');
    expect((await loadFromSlot('autosave'))?.meta.day).toBe(1);
  });

  it('rejects when neither store can commit, and reports failed deletion', async () => {
    const primary = entry(1);
    const { tx, storage } = mockStores(primary);
    tx.abort = true;
    storage.setItem.mockImplementation(() => { throw new Error('quota'); });
    await expect(saveToSlot('autosave', primary.data, primary.meta)).rejects.toThrow('quota');
    await expect(deleteSaveSlot('autosave')).rejects.toThrow('存檔交易中止');
  });
});
