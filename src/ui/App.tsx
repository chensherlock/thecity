import { useEffect, useRef } from 'react';
import { GameEngine } from '../engine/GameEngine';
import { useHudStore } from './store';
import { AIAgentPanel } from './AIAgentPanel';
import { BudgetPanel } from './BudgetPanel';
import { CheatPanel } from './CheatPanel';
import { InspectorPanel } from './InspectorPanel';
import { SaveLoadModal } from './SaveLoadModal';
import { StartMenuModal } from './StartMenuModal';
import { ToolDock } from './ToolDock';
import { TopBar } from './TopBar';

export function App() {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const attachEngine = useHudStore((s) => s.attachEngine);
  const activeTool = useHudStore((s) => s.activeTool);
  const startMenuOpen = useHudStore((s) => s.startMenuOpen);

  useEffect(() => {
    const container = viewportRef.current;
    if (!container) return;

    const engine = new GameEngine(container);
    const detach = attachEngine(engine);
    if (useHudStore.getState().startMenuOpen) {
      engine.setStartMenuActive(true);
    }
    engine.start();

    return () => {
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
      if (state.saveModalOpen || state.budgetOpen || state.aiPanelOpen || state.cheatPanelOpen) {
        state.closeAllPanels();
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
      {!startMenuOpen && (
        <>
          <div className="pointer-events-none fixed inset-0 z-20 flex flex-col">
            <TopBar />
            <div className="pointer-events-none relative min-h-0 flex-1">
              <BudgetPanel />
              <CheatPanel />
              <div className="pointer-events-none absolute right-3 top-0 z-20 flex max-h-[calc(100%-6.5rem)] flex-col items-end gap-2">
                <AIAgentPanel />
                <InspectorPanel />
              </div>
            </div>
          </div>
          <ToolDock />
        </>
      )}
      <StartMenuModal />
      <SaveLoadModal />
    </div>
  );
}
