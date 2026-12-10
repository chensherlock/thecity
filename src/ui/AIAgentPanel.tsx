import { Bot, FastForward, X } from 'lucide-react';
import {
  AI_STRATEGY_META,
  type AIPace,
  type AIStrategy,
} from '../sim/ai/CityAIAgent';
import { useHudStore } from './store';

const PACE_OPTIONS: Array<{ id: AIPace; label: string }> = [
  { id: 'slow', label: '慢速' },
  { id: 'normal', label: '標準' },
  { id: 'fast', label: '快速' },
];

export function AIAgentPanel() {
  const aiPanelOpen = useHudStore((s) => s.aiPanelOpen);
  const closeAIPanel = useHudStore((s) => s.closeAIPanel);
  const snapshot = useHudStore((s) => s.snapshot);
  const setAIConfig = useHudStore((s) => s.setAIConfig);

  const { config, statusText, actionsCount } = snapshot.ai;

  if (!aiPanelOpen || !config.enabled) return null;

  return (
    <aside className="pointer-events-auto w-64 shrink-0 rounded-2xl border border-stone-200/70 bg-stone-900/90 p-3 text-stone-100 shadow-2xl backdrop-blur-md">
      <div className="mb-2.5 flex items-center justify-between border-b border-stone-700/70 pb-2">
        <div className="flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-400/25 text-emerald-300">
            <Bot className="h-4 w-4" />
          </div>
          <div>
            <div className="text-xs font-semibold text-white">AI 代理</div>
            <div className="text-[11px] text-stone-300">
              運作中 · 已建 {actionsCount} 項
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={closeAIPanel}
          title="收合選單（代理仍持續運作）"
          className="rounded-lg p-1 text-stone-400 transition hover:bg-stone-800 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="mb-2.5 grid grid-cols-2 gap-1.5">
        {AI_STRATEGY_META.map((s) => {
          const active = config.strategy === s.id;
          return (
            <button
              key={s.id}
              type="button"
              title={s.subtitle}
              onClick={() => setAIConfig({ strategy: s.id as AIStrategy })}
              className={`rounded-xl border px-2 py-1.5 text-center text-[11px] font-bold transition ${
                active
                  ? `border-amber-400 bg-amber-400/15 ring-1 ring-amber-400/40 ${s.accent}`
                  : 'border-stone-700/80 bg-stone-800/70 text-stone-200 hover:border-stone-500 hover:bg-stone-800'
              }`}
            >
              {s.label}
            </button>
          );
        })}
      </div>

      <div className="mb-2 flex items-center justify-between rounded-xl bg-stone-800/70 px-2.5 py-1.5 text-xs">
        <span className="flex items-center gap-1 text-[11px] text-stone-300">
          <FastForward className="h-3.5 w-3.5 text-sky-300" />
          節奏
        </span>
        <div className="flex items-center gap-1">
          {PACE_OPTIONS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setAIConfig({ pace: p.id })}
              className={`rounded-md px-2 py-0.5 text-[11px] font-semibold transition ${
                config.pace === p.id
                  ? 'bg-sky-400 text-stone-950'
                  : 'bg-stone-700/70 text-stone-300 hover:bg-stone-700'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      <div
        title={statusText}
        className="truncate rounded-lg bg-stone-950/60 px-2.5 py-1.5 text-[10px] font-medium text-amber-200"
      >
        {statusText}
      </div>
    </aside>
  );
}
