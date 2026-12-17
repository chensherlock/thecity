import { Award, CheckCircle2, ScrollText, Sparkles, X } from 'lucide-react';
import { CITY_MILESTONES, CITY_POLICIES } from '../sim/MilestonePolicySystem';
import { useHudStore } from './store';

export function MilestonePolicyPanel() {
  const open = useHudStore((s) => s.policyPanelOpen);
  const closePolicyPanel = useHudStore((s) => s.closePolicyPanel);
  const togglePolicy = useHudStore((s) => s.togglePolicy);
  const population = useHudStore((s) => s.snapshot.population);
  const milestones = useHudStore((s) => s.snapshot.milestones);

  if (!open) return null;

  const unlockedSet = new Set(milestones.unlockedIds);
  const activePolicies = new Set(milestones.activePolicies);
  const nextReq = milestones.nextMilestone?.requiredPopulation ?? 1;
  const progressPct = milestones.nextMilestone
    ? Math.max(0, Math.min(100, Math.round((population / nextReq) * 100)))
    : 100;

  return (
    <aside className="pointer-events-auto flex max-h-[calc(100vh-11rem)] w-80 flex-col overflow-hidden rounded-2xl border border-stone-200/70 bg-stone-900/90 text-stone-100 shadow-2xl backdrop-blur-md">
      <div className="flex items-center justify-between border-b border-stone-700/70 px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-400/20 text-amber-300">
            <Award className="h-4 w-4" />
          </div>
          <div>
            <div className="text-xs font-bold tracking-wide text-white">城市里程碑與市政政策</div>
            <div className="text-[10px] text-amber-200/90">
              目前層級：{milestones.currentTierLabel} · 人口 {population.toLocaleString()}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={closePolicyPanel}
          aria-label="關閉政策與里程碑視窗"
          className="rounded-lg p-1 text-stone-400 transition hover:bg-stone-800 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="space-y-3 overflow-y-auto p-3.5 text-xs">
        {/* Next Milestone Progress */}
        <div className="rounded-xl border border-amber-400/30 bg-amber-400/10 p-2.5">
          {milestones.nextMilestone ? (
            <>
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-amber-200">
                  下一階段：{milestones.nextMilestone.label}
                </span>
                <span className="font-mono text-amber-100 tabular-nums">
                  {population.toLocaleString()} /{' '}
                  {milestones.nextMilestone.requiredPopulation.toLocaleString()}
                </span>
              </div>
              <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-stone-800">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-amber-400 to-emerald-400 transition-all duration-300"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
              <div className="mt-1.5 flex items-center justify-between text-[10px] text-stone-300">
                <span>{milestones.nextMilestone.perkText}</span>
                <span className="font-mono font-semibold text-emerald-300">
                  +${milestones.nextMilestone.rewardTreasury.toLocaleString()}
                </span>
              </div>
            </>
          ) : (
            <div className="flex items-center gap-2 text-[11px] font-semibold text-emerald-300">
              <Sparkles className="h-4 w-4 shrink-0" />
              <span>已達成最高城市里程碑「超級都會」！</span>
            </div>
          )}
        </div>

        {/* Milestone Badges */}
        <div className="space-y-1">
          <div className="text-[11px] font-semibold text-stone-300">里程碑進度</div>
          <div className="grid grid-cols-2 gap-1.5">
            {CITY_MILESTONES.map((m) => {
              const unlocked = unlockedSet.has(m.id);
              return (
                <div
                  key={m.id}
                  className={`flex items-center justify-between rounded-lg border px-2 py-1.5 text-[10px] ${
                    unlocked
                      ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
                      : 'border-stone-700/70 bg-stone-800/60 text-stone-400'
                  }`}
                >
                  <div className="flex items-center gap-1 truncate">
                    <CheckCircle2
                      className={`h-3 w-3 shrink-0 ${
                        unlocked ? 'text-emerald-300' : 'text-stone-600'
                      }`}
                    />
                    <span className="truncate font-semibold">{m.label}</span>
                  </div>
                  <span className="font-mono tabular-nums">{m.requiredPopulation}</span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Toggleable Municipal Policies */}
        <div className="space-y-1.5 border-t border-stone-700/70 pt-2.5">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-[11px] font-semibold text-stone-200">
              <ScrollText className="h-3.5 w-3.5 text-sky-300" />
              市政政策（即時生效）
            </span>
            <span className="font-mono text-[10px] text-amber-200 tabular-nums">
              政策支出 ${milestones.weeklyPolicyUpkeep.toLocaleString()}/週
            </span>
          </div>

          <div className="space-y-1.5">
            {CITY_POLICIES.map((policy) => {
              const active = activePolicies.has(policy.id);
              return (
                <button
                  key={policy.id}
                  type="button"
                  onClick={() => togglePolicy(policy.id)}
                  className={`flex w-full items-start justify-between gap-2 rounded-xl border p-2.5 text-left transition ${
                    active
                      ? 'border-sky-400/60 bg-sky-400/15 text-white shadow-sm'
                      : 'border-stone-700/70 bg-stone-800/65 text-stone-300 hover:border-stone-500 hover:bg-stone-800'
                  }`}
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-[11px] font-bold">{policy.label}</div>
                    <p className="text-[10px] leading-snug text-stone-400">{policy.subtitle}</p>
                    <div className="font-mono text-[10px] text-amber-200/90 tabular-nums">
                      維護費 ${policy.weeklyCost.toLocaleString()}/週
                    </div>
                  </div>
                  <div
                    className={`mt-0.5 flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition ${
                      active ? 'justify-end bg-sky-400' : 'justify-start bg-stone-700'
                    }`}
                  >
                    <div className="h-4 w-4 rounded-full bg-white shadow" />
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </aside>
  );
}
