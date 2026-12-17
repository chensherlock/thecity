/// <reference types="vite/client" />
import { loadFromSlot, saveBeforeExit, validateWorldSave, type StoredSaveEntry } from '../sim/SaveStorage';
import { useEffect, useRef, useState } from 'react';
import { GameEngine } from '../engine/GameEngine';
import { useHudStore } from './store';
import { AIAgentPanel } from './AIAgentPanel';
import { CityAdvisor } from './CityAdvisor';
import { BudgetPanel } from './BudgetPanel';
import { CheatPanel } from './CheatPanel';
import { InspectorPanel } from './InspectorPanel';
import { MilestonePolicyPanel } from './MilestonePolicyPanel';
import { SaveLoadModal } from './SaveLoadModal';
import { StartMenuModal } from './StartMenuModal';
import { ToolDock } from './ToolDock';
import { TopBar } from './TopBar';

export function App() {
  const [restoring, setRestoring] = useState(true);
  const [restoreFailed, setRestoreFailed] = useState(false);
  const remountSave = useRef<StoredSaveEntry | null>(null);
  const [autoSaveFailed, setAutoSaveFailed] = useState(false);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const attachEngine = useHudStore((s) => s.attachEngine);
  const activeTool = useHudStore((s) => s.activeTool);
  const startMenuOpen = useHudStore((s) => s.startMenuOpen);

  useEffect(() => {
    const container = viewportRef.current;
    if (!container) return;

    const engine = new GameEngine(container);
    engine.onAutoSaveError = setAutoSaveFailed;
    const detach = attachEngine(engine);
    let ready = false;
    let disposed = false;
    engine.setStartMenuActive(true);
    engine.start();

    const playing = () => ready && !disposed && !useHudStore.getState().startMenuOpen;
    const beforeUpdate = async () => {
      if (playing()) await engine.autoSave();
    };
    const beforeExit = () => {
      if (!playing()) return;
      try {
        saveBeforeExit(engine.captureAutoSave());
      } catch {
        setAutoSaveFailed(true);
      }
    };
    import.meta.hot?.on('vite:beforeUpdate', beforeUpdate);
    import.meta.hot?.on('vite:beforeFullReload', beforeUpdate);
    window.addEventListener('pagehide', beforeExit);

    async function resume() {
      try {
        const entry = remountSave.current ?? await loadFromSlot('autosave');
        if (disposed || !entry) return;
        const state = useHudStore.getState();
        state.loadWorldState(validateWorldSave(entry.data));
        const speed = entry.meta.speed;
        if (speed !== undefined && [0, 1, 2, 4, 8, 16].includes(speed)) engine.setSpeed(speed);
        remountSave.current = null;
      } catch {
        if (!disposed) {
          useHudStore.getState().openStartMenu();
          setRestoreFailed(true);
        }
      } finally {
        if (!disposed) {
          ready = true;
          setRestoring(false);
        }
      }
    }
    void resume();

    return () => {
      // React Fast Refresh can replace the engine without a page navigation.
      if (playing()) {
        try {
          remountSave.current = engine.captureAutoSave();
        } catch {
          remountSave.current = null;
        }
      }
      disposed = true;
      import.meta.hot?.off('vite:beforeUpdate', beforeUpdate);
      import.meta.hot?.off('vite:beforeFullReload', beforeUpdate);
      window.removeEventListener('pagehide', beforeExit);
      detach();
      engine.dispose();
    };
  }, [attachEngine]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Escape' || e.defaultPrevented) return;
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      const state = useHudStore.getState();
      if (
        state.saveModalOpen ||
        state.budgetOpen ||
        state.aiPanelOpen ||
        state.policyPanelOpen ||
        state.cheatPanelOpen
      ) {
        state.closeAllPanels();
      } else if (state.startMenuOpen && state.previousCityBackup) {
        state.cancelStartMenu();
      } else if (!state.startMenuOpen && state.inspector) {
        state.clearSelection();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const cursorClass =
    activeTool === 'select' ? 'cursor-grab active:cursor-grabbing' : 'cursor-crosshair';

  return (
    <div className="relative h-full w-full overflow-hidden">
      <div ref={viewportRef} className={`h-full w-full ${cursorClass}`} />
      {!restoring && !startMenuOpen && (
        <>
          <div className="pointer-events-none fixed inset-0 z-20 flex flex-col">
            <TopBar />
            {autoSaveFailed && (
              <div role="alert" className="mx-auto rounded-lg bg-red-950 px-4 py-2 text-sm text-white">
                自動存檔失敗，請先匯出城市 JSON 備份，並確認瀏覽器儲存空間。
              </div>
            )}
            <div className="pointer-events-none relative min-h-0 flex-1">
              <CityAdvisor />
              <BudgetPanel />
              <CheatPanel />
              <div className="pointer-events-none absolute right-3 top-0 z-20 flex max-h-[calc(100%-6.5rem)] flex-col items-end gap-2">
                <MilestonePolicyPanel />
                <AIAgentPanel />
                <InspectorPanel />
              </div>
            </div>
          </div>
          <ToolDock />
        </>
      )}
      {restoring ? (
        <div className="absolute inset-0 z-50 grid place-items-center bg-stone-950 text-white">正在讀取城市…</div>
      ) : <StartMenuModal />}
      {startMenuOpen && restoreFailed && (
        <div role="alert" className="fixed inset-x-0 top-2 z-[100] mx-auto w-fit rounded-lg bg-red-950 px-4 py-2 text-sm text-white">
          無法自動恢復城市，請選擇其他存檔。
          <button className="ml-3 underline" onClick={() => setRestoreFailed(false)}>關閉</button>
        </div>
      )}
      <SaveLoadModal />
    </div>
  );
}
