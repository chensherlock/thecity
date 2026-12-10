import {
  ArrowUpCircle,
  Building2,
  Coins,
  Flame,
  Infinity as InfinityIcon,
  Sparkles,
  TrendingUp,
  X,
  Zap,
} from 'lucide-react';
import { useHudStore } from './store';

export function CheatPanel() {
  const cheatPanelOpen = useHudStore((s) => s.cheatPanelOpen);
  const toggleCheatPanel = useHudStore((s) => s.toggleCheatPanel);
  const snapshot = useHudStore((s) => s.snapshot);
  const setCheatState = useHudStore((s) => s.setCheatState);
  const cheatAddMoney = useHudStore((s) => s.cheatAddMoney);
  const cheatFillEmptyZones = useHudStore((s) => s.cheatFillEmptyZones);
  const cheatUpgradeAllBuildings = useHudStore((s) => s.cheatUpgradeAllBuildings);

  if (!cheatPanelOpen) return null;

  const { cheat } = snapshot;

  const toggleMaster = () => {
    const nextEnabled = !cheat.enabled;
    if (nextEnabled && !cheat.unlimitedMoney && !cheat.infiniteUtilities && !cheat.maxDemand && !cheat.instantGrowth) {
      setCheatState({
        enabled: true,
        unlimitedMoney: true,
        infiniteUtilities: true,
        maxDemand: true,
        instantGrowth: true,
      });
    } else {
      setCheatState({ enabled: nextEnabled });
    }
  };

  const toggles: Array<{
    key: 'unlimitedMoney' | 'infiniteUtilities' | 'maxDemand' | 'instantGrowth';
    label: string;
    subtitle: string;
    icon: typeof InfinityIcon;
  }> = [
    {
      key: 'unlimitedMoney',
      label: '無限資金',
      subtitle: '鋪路與興建設施免費不扣款',
      icon: InfinityIcon,
    },
    {
      key: 'infiniteUtilities',
      label: '無限水電環保',
      subtitle: '全城供電、供水與垃圾處理無虞',
      icon: Zap,
    },
    {
      key: 'maxDemand',
      label: 'RCI 需求全滿',
      subtitle: '住商工開發需求鎖定 100%',
      icon: TrendingUp,
    },
    {
      key: 'instantGrowth',
      label: '極速成長升級',
      subtitle: '建築高速長出並迅速升至 Lv.3',
      icon: Flame,
    },
  ];

  return (
    <aside className="pointer-events-auto absolute left-3 top-0 z-20 w-76 max-h-[calc(100%-6.5rem)] overflow-y-auto rounded-2xl border border-fuchsia-300/60 bg-stone-900/90 p-3.5 text-stone-100 shadow-2xl backdrop-blur-md">
      <div className="mb-3 flex items-center justify-between border-b border-stone-700/70 pb-2">
        <div className="flex items-center gap-2">
          <div
            className={`flex h-7 w-7 items-center justify-center rounded-lg ${
              cheat.enabled
                ? 'bg-fuchsia-400/25 text-fuchsia-300'
                : 'bg-stone-800 text-stone-300'
            }`}
          >
            <Sparkles className="h-4 w-4" />
          </div>
          <div>
            <div className="text-xs font-semibold text-white">作弊模式（Cheat Mode）</div>
            <div className="text-[11px] text-stone-300">
              {cheat.enabled ? '沙盒作弊已啟用' : '點擊下方啟用沙盒特權'}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={toggleCheatPanel}
          title="關閉作弊面板"
          className="rounded-lg p-1 text-stone-400 transition hover:bg-stone-800 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Master Switch */}
      <button
        type="button"
        onClick={toggleMaster}
        className={`mb-3 flex w-full items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-bold transition ${
          cheat.enabled
            ? 'bg-fuchsia-400 text-stone-950 shadow-sm hover:bg-fuchsia-300'
            : 'bg-stone-800 text-stone-200 hover:bg-stone-700'
        }`}
      >
        <Sparkles className="h-3.5 w-3.5" />
        <span>{cheat.enabled ? '關閉作弊模式' : '一鍵開啟全功能作弊'}</span>
      </button>

      {/* Feature Toggles */}
      <div className="mb-3 space-y-1.5">
        {toggles.map((item) => {
          const Icon = item.icon;
          const active = cheat.enabled && cheat[item.key];
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setCheatState({ enabled: true, [item.key]: !cheat[item.key] })}
              className={`flex w-full items-center justify-between rounded-xl border px-2.5 py-2 text-left transition ${
                active
                  ? 'border-fuchsia-400/70 bg-fuchsia-400/15 text-white'
                  : 'border-stone-700/80 bg-stone-800/60 text-stone-300 hover:border-stone-500'
              }`}
            >
              <div className="flex items-center gap-2">
                <Icon className={`h-3.5 w-3.5 ${active ? 'text-fuchsia-300' : 'text-stone-400'}`} />
                <div>
                  <div className="text-[11px] font-semibold">{item.label}</div>
                  <div className="text-[10px] text-stone-400">{item.subtitle}</div>
                </div>
              </div>
              <span
                className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                  active ? 'bg-fuchsia-400 text-stone-950' : 'bg-stone-700 text-stone-400'
                }`}
              >
                {active ? 'ON' : 'OFF'}
              </span>
            </button>
          );
        })}
      </div>

      {/* Instant Actions */}
      <div className="space-y-1.5 border-t border-stone-700/70 pt-2.5 text-xs">
        <div className="text-[11px] font-semibold text-stone-300">即時指令</div>
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => cheatAddMoney(100000)}
            className="flex items-center justify-center gap-1 rounded-xl bg-emerald-500/20 px-2.5 py-2 text-[11px] font-semibold text-emerald-200 transition hover:bg-emerald-500/35 hover:text-white"
          >
            <Coins className="h-3.5 w-3.5" />
            <span>+$100,000</span>
          </button>
          <button
            type="button"
            onClick={() => cheatAddMoney(1000000)}
            className="flex items-center justify-center gap-1 rounded-xl bg-amber-500/20 px-2.5 py-2 text-[11px] font-semibold text-amber-200 transition hover:bg-amber-500/35 hover:text-white"
          >
            <Coins className="h-3.5 w-3.5" />
            <span>+$1,000,000</span>
          </button>
          <button
            type="button"
            onClick={cheatFillEmptyZones}
            className="flex items-center justify-center gap-1 rounded-xl bg-sky-500/20 px-2.5 py-2 text-[11px] font-semibold text-sky-200 transition hover:bg-sky-500/35 hover:text-white"
          >
            <Building2 className="h-3.5 w-3.5" />
            <span>蓋滿已劃分區</span>
          </button>
          <button
            type="button"
            onClick={cheatUpgradeAllBuildings}
            className="flex items-center justify-center gap-1 rounded-xl bg-fuchsia-500/20 px-2.5 py-2 text-[11px] font-semibold text-fuchsia-200 transition hover:bg-fuchsia-500/35 hover:text-white"
          >
            <ArrowUpCircle className="h-3.5 w-3.5" />
            <span>全城建築升級</span>
          </button>
        </div>
      </div>
    </aside>
  );
}
