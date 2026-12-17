import { Droplets, Trash2, Wallet, X, Zap } from 'lucide-react';
import type { TaxRates } from '../sim/services/ServiceTypes';
import { useHudStore } from './store';

export function BudgetPanel() {
  const budgetOpen = useHudStore((s) => s.budgetOpen);
  const toggleBudgetPanel = useHudStore((s) => s.toggleBudgetPanel);
  const snapshot = useHudStore((s) => s.snapshot);
  const setTaxRate = useHudStore((s) => s.setTaxRate);

  if (!budgetOpen) return null;

  const { utilities, budget } = snapshot;
  const powerOk = utilities.powerSupply >= utilities.powerDemand;
  const waterOk = utilities.waterSupply >= utilities.waterDemand;
  const wasteOk = utilities.wasteCapacity >= utilities.wasteProduced;

  const powerPct = Math.min(
    100,
    Math.round((utilities.powerDemand / Math.max(1, utilities.powerSupply)) * 100),
  );
  const waterPct = Math.min(
    100,
    Math.round((utilities.waterDemand / Math.max(1, utilities.waterSupply)) * 100),
  );
  const wastePct = Math.min(
    100,
    Math.round((utilities.wasteProduced / Math.max(1, utilities.wasteCapacity)) * 100),
  );

  const taxRows: Array<{ key: keyof TaxRates; label: string; income: number; accent: string }> = [
    { key: 'residential', label: '住宅稅率', income: budget.taxIncomeR, accent: 'accent-emerald-400' },
    { key: 'commercial', label: '商業稅率', income: budget.taxIncomeC, accent: 'accent-sky-400' },
    { key: 'industrial', label: '工業稅率', income: budget.taxIncomeI, accent: 'accent-amber-400' },
  ];

  return (
    <aside className="pointer-events-auto absolute left-3 top-0 z-20 w-72 max-h-[calc(100%-6.5rem)] overflow-y-auto rounded-2xl border border-stone-200/70 bg-stone-900/86 p-3.5 text-stone-100 shadow-xl backdrop-blur-md">
      <div className="mb-3 flex items-center justify-between border-b border-stone-700/70 pb-2">
        <div className="flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-400/20 text-amber-300">
            <Wallet className="h-4 w-4" />
          </div>
          <div>
            <div className="text-xs font-semibold text-white">財政預算與水電</div>
            <div className="text-[11px] text-stone-300">每週收支與稅率調整</div>
          </div>
        </div>

        <button
          type="button"
          onClick={toggleBudgetPanel}
          title="關閉預算面板"
          className="rounded-lg p-1 text-stone-400 transition hover:bg-stone-800 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>


      {/* Utilities */}
      <div className="mb-3 space-y-2 rounded-xl bg-stone-800/70 p-2.5 text-xs">
        <div>
          <div className="mb-1 flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-stone-200">
              <Zap className={`h-3.5 w-3.5 ${powerOk ? 'text-amber-300' : 'text-rose-400'}`} />
              電力負載
            </span>
            <span className="font-mono text-[11px] tabular-nums text-stone-300">
              {utilities.powerDemand} / {utilities.powerSupply} MW
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-stone-700">
            <div
              className={`h-full transition-all ${powerOk ? 'bg-amber-400' : 'bg-rose-500'}`}
              style={{ width: `${powerPct}%` }}
            />
          </div>
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-stone-200">
              <Droplets className={`h-3.5 w-3.5 ${waterOk ? 'text-sky-300' : 'text-rose-400'}`} />
              供水負載
            </span>
            <span className="font-mono text-[11px] tabular-nums text-stone-300">
              {utilities.waterDemand} / {utilities.waterSupply} kL
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-stone-700">
            <div
              className={`h-full transition-all ${waterOk ? 'bg-sky-400' : 'bg-rose-500'}`}
              style={{ width: `${waterPct}%` }}
            />
          </div>
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-stone-200">
              <Trash2 className={`h-3.5 w-3.5 ${wasteOk ? 'text-teal-300' : 'text-rose-400'}`} />
              垃圾焚化處理
            </span>
            <span className="font-mono text-[11px] tabular-nums text-stone-300">
              {utilities.wasteProduced} / {utilities.wasteCapacity} t
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-stone-700">
            <div
              className={`h-full transition-all ${wasteOk ? 'bg-teal-400' : 'bg-rose-500'}`}
              style={{ width: `${wastePct}%` }}
            />
          </div>
        </div>
      </div>

      {/* Tax Rate Sliders */}
      <div className="mb-3 space-y-2 text-xs">
        {taxRows.map((row) => {
          const rate = budget.taxRates[row.key];
          return (
            <div key={row.key} className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-stone-200">{row.label}</span>
                <span className="font-mono text-[11px] tabular-nums text-stone-300">
                  {rate}% · <span className="text-emerald-300">+${row.income}</span>
                </span>
              </div>
              <input
                type="range"
                min={5}
                max={20}
                step={1}
                value={rate}
                aria-label={row.label}
                onChange={(e) => setTaxRate(row.key, Number(e.target.value))}
                className={`h-1.5 w-full cursor-pointer rounded-lg bg-stone-700 ${row.accent}`}
              />
            </div>
          );
        })}
      </div>

      {/* Ledger Summary */}
      <div className="space-y-1.5 border-t border-stone-700/70 pt-2.5 text-xs">
        <div className="flex items-center justify-between text-stone-300">
          <span title="每 1.45 名居民估算一名勞動人口，僅計入有往返路線的就業配對">已就業 / 總職位</span>
          <span className="font-mono tabular-nums">{budget.filledJobs} / {budget.totalJobs}</span>
        </div>
        <div className="flex items-center justify-between text-stone-300">
          <span>總收入</span>
          <span className="font-mono tabular-nums text-emerald-300">+${budget.totalIncome}</span>
        </div>
        <div className="flex items-center justify-between text-stone-300">
          <span>道路維護費</span>
          <span className="font-mono tabular-nums text-rose-300">-${budget.roadUpkeep}</span>
        </div>
        <div className="flex items-center justify-between text-stone-300">
          <span>公共設施維護</span>
          <span className="font-mono tabular-nums text-rose-300">-${budget.serviceUpkeep}</span>
        </div>
        <div className="flex items-center justify-between border-t border-stone-700/70 pt-1.5 font-semibold">
          <span className="text-white">每週淨收支</span>
          <span
            className={`font-mono tabular-nums ${
              budget.netIncome >= 0 ? 'text-emerald-300' : 'text-rose-400'
            }`}
          >
            {budget.netIncome >= 0 ? `+$${budget.netIncome}` : `-$${Math.abs(budget.netIncome)}`}
          </span>
        </div>
      </div>
    </aside>
  );
}
