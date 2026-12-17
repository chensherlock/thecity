import { useState } from 'react';
import { BusFront, ChevronDown, Lightbulb, Route } from 'lucide-react';
import { getCityAdvice, type CityAdvice } from '../sim/CityAdvisor';
import { CommutePanel } from './CommutePanel';
import { TransitPanel } from './TransitPanel';
import { useHudStore } from './store';

const actions = {
  budget: '查看預算', power: '供電分布', water: '供水分布', traffic: '交通流量', services: '服務範圍', commute: '通勤分析',
};
const priority = {
  urgent: ['優先', 'text-rose-300'],
  watch: ['留意', 'text-amber-300'],
  plan: ['規劃', 'text-emerald-300'],
};

const panels = [
  { id: 'advisor', label: '城市顧問', Icon: Lightbulb, tint: 'text-amber-300' },
  { id: 'commute', label: '通勤分析', Icon: Route, tint: 'text-sky-300' },
  { id: 'transit', label: '公車與路況', Icon: BusFront, tint: 'text-emerald-300' },
] as const;

export function CityAdvisor() {
  const [open, setOpen] = useState<(typeof panels)[number]['id'] | null>(null);
  const snapshot = useHudStore(s => s.snapshot);
  const hidden = useHudStore(s => s.budgetOpen || s.cheatPanelOpen || s.choosingRoadSuggestion);
  const rightPanel = useHudStore(s => Boolean(s.inspector || s.policyPanelOpen || s.aiPanelOpen));
  const setOverlayMode = useHudStore(s => s.setOverlayMode);
  const toggleBudgetPanel = useHudStore(s => s.toggleBudgetPanel);
  if (hidden) return null;

  const advice = getCityAdvice(snapshot);
  const urgent = advice.filter(item => item.priority === 'urgent').length;
  function explore(action: CityAdvice['action']) {
    if (!action) return;
    const panel = panels.find(p => p.id === action);
    if (panel) {
      setOpen(panel.id);
      return;
    }
    setOpen(null);
    if (action === 'budget') toggleBudgetPanel();
    else if (action === 'power' || action === 'water' || action === 'traffic' || action === 'services') setOverlayMode(action);
  }

  return (
    <aside className={`absolute left-3 top-0 z-10 flex max-h-[calc(100%-7rem)] max-w-[calc(100%-1.5rem)] flex-col items-start ${rightPanel ? 'max-md:hidden' : ''}`}>
      <div className="pointer-events-auto flex max-h-[26dvh] shrink-0 flex-wrap gap-1.5 overflow-y-auto max-sm:gap-1 overscroll-contain">
        {panels.map(({ id, label, Icon, tint }) => (
          <button
            key={id}
            type="button"
            aria-expanded={open === id}
            onClick={() => setOpen(open === id ? null : id)}
            className="pointer-events-auto flex items-center gap-1 rounded-xl border border-stone-200/60 bg-stone-900/90 px-2 py-2 text-xs font-semibold text-white shadow-lg max-sm:px-1.5 max-sm:py-1.5 backdrop-blur-md hover:bg-stone-800 aria-expanded:border-sky-300"
          >
            <Icon size={15} className={tint} />
            {label}
            {id === 'advisor' && urgent > 0 && (
              <span className="rounded-md bg-rose-900 px-1.5 text-rose-100">{urgent} 優先</span>
            )}
            <ChevronDown size={14} className={open === id ? 'rotate-180 max-sm:hidden' : 'max-sm:hidden'} />
          </button>
        ))}
      </div>
      {open === 'commute' && <CommutePanel />}
      {open === 'transit' && <TransitPanel />}
      {open === 'advisor' && (
        <div className="pointer-events-auto mt-1.5 max-h-[min(40dvh,22rem)] w-72 max-w-full overflow-y-auto overscroll-contain rounded-xl border border-stone-200/50 bg-stone-900/95 px-3 text-xs leading-5 text-stone-200 shadow-lg backdrop-blur-md">
          {snapshot.housing.capacity > 0 && (
            <div className="border-b border-stone-700 py-2 text-stone-300">
              <div className="flex justify-between">
                <span>住宅入住人數</span>
                <span className="tabular-nums">{snapshot.population} / {snapshot.housing.capacity}</span>
              </div>
              <div className="flex justify-between">
                <span>最近一次淨遷移</span>
                <span className={snapshot.housing.netMigration < 0 ? 'text-amber-300' : 'text-teal-300'}>
                  {snapshot.housing.netMigration > 0 ? '+' : ''}{snapshot.housing.netMigration} 人
                </span>
              </div>
            </div>
          )}
          {advice.length === 0 && <p className="py-3">目前沒有待處理的建議。</p>}
          <ol className="divide-y divide-stone-700">
            {advice.map(({ id, priority: level, title, detail, action }) => (
              <li key={id} className="py-2">
                <div className="flex items-center gap-2 font-semibold text-white">
                  <span className={priority[level][1]}>{priority[level][0]}</span>
                  {title}
                </div>
                <p>{detail}</p>
                {action && (
                  <button
                    type="button"
                    className="mt-1 rounded-md bg-stone-700 px-2 py-0.5 text-sky-200 hover:bg-stone-600"
                    onClick={() => explore(action)}
                  >
                    {actions[action]}
                  </button>
                )}
              </li>
            ))}
          </ol>
        </div>
      )}
    </aside>
  );
}
