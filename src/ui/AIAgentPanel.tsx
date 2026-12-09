import {
  Bot,
  FastForward,
  Play,
  Power,
  StepForward,
  X,
} from 'lucide-react';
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

const RESERVE_OPTIONS = [2000, 5000, 10000, 20000];

export function AIAgentPanel() {
  const aiPanelOpen = useHudStore((s) => s.aiPanelOpen);
  const toggleAIPanel = useHudStore((s) => s.toggleAIPanel);
  const snapshot = useHudStore((s) => s.snapshot);
  const setAIConfig = useHudStore((s) => s.setAIConfig);
  const stepAINow = useHudStore((s) => s.stepAINow);

  if (!aiPanelOpen) return null;

  const { config, statusText, actionsCount, recentLogs } = snapshot.ai;

  return (
    <aside className="pointer-events-auto fixed left-3.5 top-20 z-20 w-80 max-h-[calc(100vh-8.5rem)] overflow-y-auto rounded-2xl border border-stone-200/70 bg-stone-900/90 p-3 text-stone-100 shadow-2xl backdrop-blur-md">
      <div className="mb-2 flex items-center justify-between border-b border-stone-700/70 pb-2">
        <div className="flex items-center gap-2">
          <div
            className={`flex h-7 w-7 items-center justify-center rounded-lg ${
              config.enabled
                ? 'bg-emerald-400/25 text-emerald-300'
                : 'bg-sky-400/20 text-sky-300'
            }`}
          >
            <Bot className="h-4 w-4" />
          </div>
          <div>
            <div className="text-xs font-semibold text-white">AI 市長代理系統</div>
            <div className="text-[11px] text-stone-300">
              {config.enabled ? `自動執政中 · 已執行 ${actionsCount} 項建設` : '手動模式（可啟用或單步執行）'}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={toggleAIPanel}
          title="關閉 AI 面板"
          className="rounded-lg p-1 text-stone-400 transition hover:bg-stone-800 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Enable / Step Controls */}
      <div className="mb-2 flex items-center gap-2">
        <button
          type="button"
          onClick={() => setAIConfig({ enabled: !config.enabled })}
          className={`flex flex-1 items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold transition ${
            config.enabled
              ? 'bg-rose-500/25 text-rose-200 ring-1 ring-rose-400/50 hover:bg-rose-500/35'
              : 'bg-emerald-400 text-stone-950 shadow-sm hover:bg-emerald-300'
          }`}
        >
          {config.enabled ? <Power className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5 fill-current" />}
          <span>{config.enabled ? '暫停 AI 接管' : '啟動 AI 自動建設'}</span>
        </button>

        <button
          type="button"
          onClick={stepAINow}
          title="立即執行一個 AI 決策步驟"
          className="flex items-center gap-1 rounded-xl border border-stone-600/80 bg-stone-800 px-3 py-2 text-xs font-semibold text-stone-100 transition hover:bg-stone-700"
        >
          <StepForward className="h-3.5 w-3.5 text-amber-300" />
          <span>單步</span>
        </button>
      </div>

      {/* Strategy Selection */}
      <div className="mb-2">
        <div className="mb-1.5 text-[11px] font-semibold text-stone-300">發展方向策略</div>
        <div className="grid grid-cols-2 gap-1.5">
          {AI_STRATEGY_META.map((s) => {
            const active = config.strategy === s.id;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => setAIConfig({ strategy: s.id as AIStrategy })}
                className={`rounded-xl border p-1.5 text-left transition ${
                  active
                    ? 'border-amber-400 bg-amber-400/15 ring-1 ring-amber-400/40'
                    : 'border-stone-700/80 bg-stone-800/70 hover:border-stone-500 hover:bg-stone-800'
                }`}
              >
                <div className={`text-[11px] font-bold ${active ? s.accent : 'text-white'}`}>
                  {s.label}
                </div>
                <div className="mt-0.5 text-[10px] leading-tight text-stone-400">{s.subtitle}</div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Pace & Reserve Budget */}
      <div className="mb-2 space-y-2 rounded-xl bg-stone-800/70 p-2.5 text-xs">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1 text-[11px] text-stone-300">
            <FastForward className="h-3.5 w-3.5 text-sky-300" />
            建設節奏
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

        <div className="flex items-center justify-between">
          <span className="text-[11px] text-stone-300">安全保留金</span>
          <div className="flex items-center gap-1">
            {RESERVE_OPTIONS.map((amt) => (
              <button
                key={amt}
                type="button"
                onClick={() => setAIConfig({ reserveBudget: amt })}
                className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] font-semibold transition ${
                  config.reserveBudget === amt
                    ? 'bg-amber-400 text-stone-950'
                    : 'bg-stone-700/70 text-stone-300 hover:bg-stone-700'
                }`}
              >
                ${amt / 1000}k
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Policy Toggles */}
      <div className="mb-2 grid grid-cols-3 gap-1.5 text-[11px]">
        <button
          type="button"
          onClick={() => setAIConfig({ allowTransit: !config.allowTransit })}
          className={`rounded-lg border px-2 py-1.5 font-semibold transition ${
            config.allowTransit
              ? 'border-emerald-400/60 bg-emerald-400/15 text-emerald-200'
              : 'border-stone-700 bg-stone-800/70 text-stone-400'
          }`}
        >
          公車/捷運
        </button>
        <button
          type="button"
          onClick={() => setAIConfig({ allowTerraform: !config.allowTerraform })}
          className={`rounded-lg border px-2 py-1.5 font-semibold transition ${
            config.allowTerraform
              ? 'border-emerald-400/60 bg-emerald-400/15 text-emerald-200'
              : 'border-stone-700 bg-stone-800/70 text-stone-400'
          }`}
        >
          地形整平
        </button>
        <button
          type="button"
          onClick={() => setAIConfig({ autoTax: !config.autoTax })}
          className={`rounded-lg border px-2 py-1.5 font-semibold transition ${
            config.autoTax
              ? 'border-emerald-400/60 bg-emerald-400/15 text-emerald-200'
              : 'border-stone-700 bg-stone-800/70 text-stone-400'
          }`}
        >
          自動稅率
        </button>
      </div>

      {/* Current Status & Log */}
      <div className="rounded-xl border border-stone-700/70 bg-stone-950/60 p-2.5">
        <div className="mb-1.5 text-[11px] font-medium text-amber-200">{statusText}</div>
        {recentLogs.length > 0 ? (
          <div className="max-h-20 space-y-1 overflow-y-auto pr-1 text-[10px]">
            {recentLogs.slice(0, 6).map((log) => (
              <div
                key={log.id}
                className="flex items-start justify-between gap-2 text-stone-300"
              >
                <span className="truncate">{log.message}</span>
                <span className="shrink-0 font-mono text-stone-500">
                  D{log.day} {log.time}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <div className="text-[10px] text-stone-500">尚無 AI 執行紀錄</div>
        )}
      </div>
    </aside>
  );
}
