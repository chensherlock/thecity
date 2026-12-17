import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Download, FolderOpen, RotateCcw, Save, Trash2, Upload, X } from 'lucide-react';
import {
  SAVE_SLOT_DEFINITIONS,
  deleteSaveSlot,
  listSaveSlots,
  loadFromSlot,
  parseImportedWorldJson,
  saveToSlot,
  type SaveSlotId,
  type SaveSlotMeta,
} from '../sim/SaveStorage';
import { useHudStore } from './store';

export function SaveLoadModal() {
  const saveModalOpen = useHudStore((s) => s.saveModalOpen);
  const toggleSaveModal = useHudStore((s) => s.toggleSaveModal);
  const snapshot = useHudStore((s) => s.snapshot);
  const setCityName = useHudStore((s) => s.setCityName);
  const exportWorldState = useHudStore((s) => s.exportWorldState);
  const loadWorldState = useHudStore((s) => s.loadWorldState);
  const openStartMenu = useHudStore((s) => s.openStartMenu);

  const [slots, setSlots] = useState<Record<SaveSlotId, SaveSlotMeta | null>>({
    autosave: null,
    slot_1: null,
    slot_2: null,
    slot_3: null,
  });
  const [nameInput, setNameInput] = useState(snapshot.cityName);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const refreshSlots = async () => {
    const listed = await listSaveSlots();
    setSlots(listed);
  };

  useEffect(() => {
    if (saveModalOpen) {
      setNameInput(snapshot.cityName);
      setStatusMsg(null);
      void refreshSlots().catch(() => setStatusMsg('無法取得存檔清單，請確認瀏覽器的儲存權限。'));
    }
  }, [saveModalOpen, snapshot.cityName]);

  if (!saveModalOpen) return null;

  const handleSaveSlot = async (slotId: SaveSlotId, label: string) => {
    try {
      const data = exportWorldState();
      if (!data) return;
      const meta: SaveSlotMeta = {
        id: slotId,
        label,
        cityName: snapshot.cityName,
        savedAt: data.savedAt,
        population: snapshot.population,
        treasury: snapshot.treasury,
        day: snapshot.clock.day,
      };
      await saveToSlot(slotId, data, meta);
      await refreshSlots();
      setStatusMsg(`已儲存至${label}`);
    } catch {
      setStatusMsg('儲存失敗，請先匯出城市 JSON 備份，並檢查瀏覽器儲存空間。');
    }
  };

  const handleLoadSlot = async (slotId: SaveSlotId, label: string) => {
    try {
      const entry = await loadFromSlot(slotId);
      if (!entry) {
        setStatusMsg(`${label}目前無存檔資料`);
        return;
      }
      loadWorldState(entry.data);
      setStatusMsg(`已成功讀取${label}`);
    } catch {
      setStatusMsg('讀取失敗，請確認存檔完整或改用其他備份。');
    }
  };

  const handleDeleteSlot = async (slotId: SaveSlotId, label: string) => {
    try {
      await deleteSaveSlot(slotId);
      await refreshSlots();
      setStatusMsg(`已刪除${label}`);
    } catch {
      setStatusMsg('刪除失敗，請確認瀏覽器的儲存權限。');
    }
  };

  const handleExportJson = () => {
    const data = exportWorldState();
    if (!data) return;
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${snapshot.cityName || 'thecity'}-day${snapshot.clock.day}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setStatusMsg('已匯出城市存檔 JSON');
  };

  const handleImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseImportedWorldJson(text);
      loadWorldState(parsed);
      setStatusMsg(`已匯入城市「${parsed.cityName}」`);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : '匯入失敗：檔案格式錯誤');
    }
  };

  const handleResetCity = () => {
    openStartMenu();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/55 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-2xl border border-stone-200/70 bg-stone-900/95 p-5 text-stone-100 shadow-2xl">
        <div className="mb-4 flex items-center justify-between border-b border-stone-700/70 pb-3">
          <div>
            <h2 className="text-base font-bold text-white">城市存檔與管理</h2>
            <p className="text-xs text-stone-400">支援瀏覽器本地存檔槽與 JSON 檔案匯出匯入</p>
          </div>
          <button
            type="button"
            onClick={toggleSaveModal}
            title="關閉"
            className="rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* City Name */}
        <div className="mb-4 flex items-center gap-2">
          <label htmlFor="city-name-input" className="text-xs font-medium text-stone-300">
            城市名稱
          </label>
          <input
            id="city-name-input"
            type="text"
            value={nameInput}
            onChange={(e) => setNameInput(e.target.value)}
            onBlur={() => setCityName(nameInput)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') setCityName(nameInput);
            }}
            className="flex-1 rounded-lg border border-stone-700 bg-stone-800 px-3 py-1.5 text-xs text-white outline-none focus:border-amber-400"
          />
          <button
            type="button"
            onClick={() => {
              setCityName(nameInput);
              setStatusMsg('已更新城市名稱');
            }}
            className="rounded-lg bg-stone-700 px-2.5 py-1.5 text-xs font-semibold text-stone-100 hover:bg-stone-600"
          >
            套用
          </button>
        </div>

        {/* Save Slots */}
        <div className="mb-4 space-y-2">
          {SAVE_SLOT_DEFINITIONS.map((def) => {
            const meta = slots[def.id];
            return (
              <div
                key={def.id}
                className="flex items-center justify-between gap-2 rounded-xl border border-stone-700/80 bg-stone-800/70 px-3 py-2.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                    <span>{def.label}</span>
                    {meta && (
                      <span className="truncate font-normal text-amber-300">· {meta.cityName}</span>
                    )}
                  </div>
                  <div className="text-[11px] text-stone-400">
                    {meta
                      ? `第 ${meta.day} 天 · ${meta.population} 人 · $${meta.treasury.toLocaleString()}`
                      : '尚無存檔紀錄'}
                  </div>
                </div>

                <div className="flex items-center gap-1">
                  {!def.isAuto && (
                    <button
                      type="button"
                      onClick={() => void handleSaveSlot(def.id, def.label)}
                      className="flex items-center gap-1 rounded-lg bg-emerald-500/20 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-300 transition hover:bg-emerald-500/35"
                    >
                      <Save className="h-3.5 w-3.5" />
                      <span>儲存</span>
                    </button>
                  )}

                  {meta && (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleLoadSlot(def.id, def.label)}
                        className="flex items-center gap-1 rounded-lg bg-sky-500/20 px-2.5 py-1.5 text-[11px] font-semibold text-sky-300 transition hover:bg-sky-500/35"
                      >
                        <FolderOpen className="h-3.5 w-3.5" />
                        <span>讀取</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteSlot(def.id, def.label)}
                        title="刪除存檔"
                        className="rounded-lg p-1.5 text-stone-400 transition hover:bg-rose-500/25 hover:text-rose-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Bottom Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-stone-700/70 pt-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleExportJson}
              className="flex items-center gap-1.5 rounded-xl bg-stone-800 px-3 py-1.5 text-xs font-semibold text-stone-200 transition hover:bg-stone-700"
            >
              <Download className="h-3.5 w-3.5 text-sky-300" />
              <span>匯出 JSON</span>
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex items-center gap-1.5 rounded-xl bg-stone-800 px-3 py-1.5 text-xs font-semibold text-stone-200 transition hover:bg-stone-700"
            >
              <Upload className="h-3.5 w-3.5 text-emerald-300" />
              <span>匯入 JSON</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={(e) => void handleImportFile(e)}
              className="hidden"
            />
          </div>

          <button
            type="button"
            onClick={handleResetCity}
            className="flex items-center gap-1.5 rounded-xl bg-rose-500/20 px-3 py-1.5 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/35 hover:text-white"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>重新開始新城市</span>
          </button>
        </div>

        {statusMsg && (
          <div role="status" className="mt-3 rounded-lg bg-amber-400/15 px-3 py-1.5 text-center text-xs font-medium text-amber-200">
            {statusMsg}
          </div>
        )}
      </div>
    </div>
  );
}
