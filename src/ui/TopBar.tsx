import {
  Activity,
  AlertTriangle,
  Award,
  Bot,
  CableCar,
  Car,
  Check,
  ChevronDown,
  Cloud,
  CloudDrizzle,
  CloudFog,
  CloudHail,
  CloudLightning,
  CloudRain,
  CloudSnow,
  Compass,
  Droplets,
  FastForward,
  FilePlus2,
  Flame,
  Footprints,
  MapPin,
  Moon,
  Pause,
  Plane,
  Play,
  Rainbow,
  RefreshCw,
  Save,
  ShieldAlert,
  Ship,
  Siren,
  Smile,
  Snowflake,
  Sparkles,
  Sun,
  SunMoon,
  ThermometerSun,
  Trash2,
  Trees,
  Users,
  Volume2,
  VolumeX,
  Wallet,
  Wind,
  Zap,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { DayNightMode } from '../engine/LightingRig';
import type { DisasterKind, IncidentKind } from '../sim/EmergencySystem';
import type { SimSpeed } from '../sim/SimClock';
import { BIOME_LABELS, TERRAIN_PRESETS } from '../sim/TerrainData';
import { WEATHER_LABELS, type WeatherMode, type WeatherType } from '../sim/WeatherSystem';
import { useHudStore } from './store';

const WEATHER_TYPES: WeatherType[] = [
  'clear',
  'cloudy',
  'drizzle',
  'rain',
  'storm',
  'hail',
  'fog',
  'snow',
  'blizzard',
  'windy',
  'sunshower',
  'heatwave',
];

function renderWeatherIcon(kind: WeatherType, className = 'h-3.5 w-3.5') {
  switch (kind) {
    case 'clear':
      return <Sun className={`${className} text-amber-300`} />;
    case 'cloudy':
      return <Cloud className={`${className} text-stone-200`} />;
    case 'drizzle':
      return <CloudDrizzle className={`${className} text-sky-200`} />;
    case 'rain':
      return <CloudRain className={`${className} text-sky-300`} />;
    case 'storm':
      return <CloudLightning className={`${className} text-violet-300`} />;
    case 'hail':
      return <CloudHail className={`${className} text-indigo-200`} />;
    case 'fog':
      return <CloudFog className={`${className} text-slate-300`} />;
    case 'snow':
      return <CloudSnow className={`${className} text-cyan-200`} />;
    case 'blizzard':
      return <Snowflake className={`${className} text-cyan-100`} />;
    case 'windy':
      return <Wind className={`${className} text-emerald-300`} />;
    case 'sunshower':
      return <Rainbow className={`${className} text-amber-200`} />;
    case 'heatwave':
      return <ThermometerSun className={`${className} text-orange-300`} />;
  }
}

const SPEED_CYCLE: SimSpeed[] = [0, 1, 2, 4, 8, 16];

export function TopBar() {
  const fps = useHudStore((s) => s.fps);
  const snapshot = useHudStore((s) => s.snapshot);
  const budgetOpen = useHudStore((s) => s.budgetOpen);
  const aiPanelOpen = useHudStore((s) => s.aiPanelOpen);
  const policyPanelOpen = useHudStore((s) => s.policyPanelOpen);
  const cheatPanelOpen = useHudStore((s) => s.cheatPanelOpen);
  const saveModalOpen = useHudStore((s) => s.saveModalOpen);
  const overlayMode = useHudStore((s) => s.overlayMode);
  const dayNightMode = useHudStore((s) => s.dayNightMode);
  const hdrEnabled = useHudStore((s) => s.hdrEnabled);
  const soundMuted = useHudStore((s) => s.soundMuted);
  const soundVolume = useHudStore((s) => s.soundVolume);
  const setSpeed = useHudStore((s) => s.setSpeed);
  const setOverlayMode = useHudStore((s) => s.setOverlayMode);
  const setDayNightMode = useHudStore((s) => s.setDayNightMode);
  const toggleHdr = useHudStore((s) => s.toggleHdr);
  const setWeatherMode = useHudStore((s) => s.setWeatherMode);
  const toggleSoundMute = useHudStore((s) => s.toggleSoundMute);
  const setSoundVolume = useHudStore((s) => s.setSoundVolume);
  const toggleBudgetPanel = useHudStore((s) => s.toggleBudgetPanel);
  const toggleAIPanel = useHudStore((s) => s.toggleAIPanel);
  const togglePolicyPanel = useHudStore((s) => s.togglePolicyPanel);
  const toggleCheatPanel = useHudStore((s) => s.toggleCheatPanel);
  const toggleSaveModal = useHudStore((s) => s.toggleSaveModal);
  const openStartMenu = useHudStore((s) => s.openStartMenu);
  const resetCamera = useHudStore((s) => s.resetCamera);
  const [onMap, setOnMap] = useState(false);
  const engine = useHudStore(s=>s.engine);
  const triggerIncident = useHudStore((s) => s.triggerIncident);
  const triggerDisaster = useHudStore((s) => s.triggerDisaster);
  const setAutoEventsEnabled = useHudStore((s) => s.setAutoEventsEnabled);
  const selectIncident = useHudStore((s) => s.selectIncident);
  const selectDisaster = useHudStore((s) => s.selectDisaster);
  const [weatherMenuOpen, setWeatherMenuOpen] = useState(false);
  const [eventMenuOpen, setEventMenuOpen] = useState(false);
  const weatherMenuRef = useRef<HTMLDivElement>(null);
  const eventMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!weatherMenuOpen && !eventMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (weatherMenuRef.current && !weatherMenuRef.current.contains(e.target as Node)) {
        setWeatherMenuOpen(false);
      }
      if (eventMenuRef.current && !eventMenuRef.current.contains(e.target as Node)) {
        setEventMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setWeatherMenuOpen(false);
        setEventMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [weatherMenuOpen, eventMenuOpen]);

  const cycleDayNight = () => {
    const next: DayNightMode =
      dayNightMode === 'auto' ? 'day' : dayNightMode === 'day' ? 'night' : 'auto';
    setDayNightMode(next);
  };

  const dayNightTitle =
    dayNightMode === 'auto'
      ? '晝夜：自動循環（點擊切換白天）'
      : dayNightMode === 'day'
        ? '晝夜：鎖定白天（點擊切換夜景）'
        : '晝夜：夜景模式（點擊切換自動）';

  const { clock, weather, demand, utilities, ai, cheat, emergency } = snapshot;
  const floodedTotal = snapshot.floodedRoadCount + snapshot.floodedTunnelCount;
  const activeAlertCount = emergency.activeIncidents.length + (emergency.activeDisaster ? 1 : 0);
  const currentSpeedIdx = SPEED_CYCLE.indexOf(clock.speed);
  const nextSpeed = SPEED_CYCLE[(currentSpeedIdx + 1) % SPEED_CYCLE.length];
  const cycleSpeed = () => {
    setSpeed(nextSpeed);
  };

  const activeWeatherKind = weather.mode === 'auto' ? weather.current : weather.mode;
  const snowText = weather.snowAccumulation > 0.05 ? ` · 積雪 ${Math.round(weather.snowAccumulation * 100)}%` : '';
  const weatherTitle = `天氣：${weather.mode === 'auto' ? `自動循環（目前${weather.label}）` : weather.label}${snowText} · 潮汐 ${weather.tideLabel} · 點擊展開選單`;
  const powerOk = utilities.powerSupply >= utilities.powerDemand && utilities.unpoweredCount === 0;
  const waterOk = utilities.waterSupply >= utilities.waterDemand && utilities.unwateredCount === 0;
  const wasteOk = utilities.wasteCapacity >= utilities.wasteProduced;
  const unlimitedMoney = cheat.enabled && cheat.unlimitedMoney;
  const terrainLabel =
    TERRAIN_PRESETS.find((t) => t.id === snapshot.terrainType)?.label ?? '河谷溪流';
  const biomeLabel = BIOME_LABELS[snapshot.terrainBiome ?? 'temperate'];
  const terrainSummary = snapshot.isRealWorld
    ? `AWS · ${biomeLabel}`
    : `${terrainLabel} · ${biomeLabel}`;

  return (
    <header className="pointer-events-none relative z-30 flex shrink-0 flex-wrap items-start justify-between gap-2 p-2.5 xl:p-3">
      {/* Left: City Stats & RCI Demand */}
      <div className="pointer-events-auto flex max-w-full flex-wrap items-center gap-x-1.5 gap-y-1.5 rounded-2xl border border-stone-200/70 bg-stone-900/78 px-2 py-1.5 text-stone-100 shadow-lg backdrop-blur-md 2xl:gap-x-3 2xl:px-3.5 2xl:py-2">
        <div className="shrink-0 whitespace-nowrap pr-1.5 border-r border-stone-600/60 2xl:pr-2">
          <div className="text-[10px] font-medium tracking-wider text-amber-300/90 uppercase">
            TheCity · {terrainSummary} · {snapshot.mapSize}m
          </div>
          <div className="text-sm font-semibold tracking-tight text-white">
            {snapshot.cityName}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs font-medium 2xl:gap-x-3">
          <div className="flex shrink-0 items-center gap-1 whitespace-nowrap" title="市民人口">
            <Users className="h-3.5 w-3.5 text-emerald-300" />
            <span className="tabular-nums">{snapshot.population.toLocaleString()}</span>
          </div>

          <button
            type="button"
            onClick={toggleBudgetPanel}
            title="點擊開啟財政預算與稅率面板"
            className={`flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-1.5 py-1 transition 2xl:px-2 ${
              budgetOpen ? 'bg-amber-400/20 text-amber-200 ring-1 ring-amber-400/50' : 'hover:bg-stone-800'
            }`}
          >
            <Wallet className="h-3.5 w-3.5 text-amber-300" />
            <span className="tabular-nums">
              {unlimitedMoney ? '∞ 無限' : `$${snapshot.treasury.toLocaleString()}`}
            </span>
            {!unlimitedMoney && (
              <span
                className={`font-mono text-[10px] tabular-nums ${
                  snapshot.weeklyIncome >= 0 ? 'text-emerald-300' : 'text-rose-300'
                }`}
              >
                {snapshot.weeklyIncome >= 0 ? `+${snapshot.weeklyIncome}` : snapshot.weeklyIncome}
              </span>
            )}
          </button>

          <div className="flex shrink-0 items-center gap-1.5 whitespace-nowrap" title="市民滿意度">
            <Smile className="h-3.5 w-3.5 text-sky-300" />
            <span className="tabular-nums">{snapshot.happiness}%</span>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 whitespace-nowrap" title="道路行駛車輛">
            <Car className="h-3.5 w-3.5 text-rose-300" />
            <span className="tabular-nums">{snapshot.vehicleCount}</span>
          </div>

          <div className="hidden shrink-0 items-center gap-1.5 whitespace-nowrap 2xl:flex" title="人行道行人數量">
            <Footprints className="h-3.5 w-3.5 text-amber-200" />
            <span className="tabular-nums">{snapshot.pedestrianCount}</span>
          </div>

          <div
            className="hidden shrink-0 items-center gap-1.5 whitespace-nowrap 2xl:flex"
            title={`水域航行船隻（搭載 ${snapshot.boatPassengerCount} 名乘客 · 海水潮汐：${weather.tideLabel}）`}
          >
            <Ship className="h-3.5 w-3.5 text-cyan-300" />
            <span className="tabular-nums">{snapshot.boatCount}</span>
            <span className="hidden whitespace-nowrap rounded bg-cyan-500/15 px-1 text-[10px] text-cyan-200 2xl:inline">
              {weather.tideLabel}
            </span>
          </div>

          <div
            className="hidden shrink-0 items-center gap-1.5 whitespace-nowrap 2xl:flex"
            title={`空中飛行器（載客 ${snapshot.airPassengerCount} 人）`}
          >
            <Plane className="h-3.5 w-3.5 text-indigo-300" />
            <span className="tabular-nums">{snapshot.aircraftCount}</span>
          </div>

          {snapshot.cableCarCount > 0 && (
            <div
              className="hidden shrink-0 items-center gap-1.5 whitespace-nowrap 2xl:flex"
              title={`高空纜車車廂（載客 ${snapshot.cableCarPassengerCount} 人）`}
            >
              <CableCar className="h-3.5 w-3.5 text-rose-300" />
              <span className="tabular-nums">{snapshot.cableCarCount}</span>
            </div>
          )}

          <button
            type="button"
            onClick={() => setOverlayMode(overlayMode === 'power' ? 'none' : 'power')}
            className={`hidden shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] transition sm:flex ${
              overlayMode === 'power'
                ? 'bg-amber-400 text-stone-950 font-semibold'
                : powerOk
                  ? 'bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                  : 'bg-rose-500/25 text-rose-200 ring-1 ring-rose-400/50 hover:bg-rose-500/35'
            }`}
            title={`電力供給 ${utilities.powerDemand}/${utilities.powerSupply} MW（點擊顯示缺電分佈）`}
          >
            <Zap className="h-3 w-3" />
            <span className="tabular-nums">
              {utilities.unpoweredCount > 0
                ? `缺${utilities.unpoweredCount}`
                : utilities.powerSupply - utilities.powerDemand >= 0
                  ? '足'
                  : '缺'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setOverlayMode(overlayMode === 'water' ? 'none' : 'water')}
            className={`hidden shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] transition sm:flex ${
              overlayMode === 'water'
                ? 'bg-sky-400 text-stone-950 font-semibold'
                : waterOk
                  ? 'bg-sky-500/15 text-sky-300 hover:bg-sky-500/25'
                  : 'bg-rose-500/25 text-rose-200 ring-1 ring-rose-400/50 hover:bg-rose-500/35'
            }`}
            title={`供水負載 ${utilities.waterDemand}/${utilities.waterSupply} kL（點擊顯示缺水分佈）`}
          >
            <Droplets className="h-3 w-3" />
            <span className="tabular-nums">
              {utilities.unwateredCount > 0
                ? `缺${utilities.unwateredCount}`
                : utilities.waterSupply - utilities.waterDemand >= 0
                  ? '足'
                  : '缺'}
            </span>
          </button>

          <div
            className={`hidden shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] sm:flex ${
              wasteOk ? 'bg-teal-500/15 text-teal-300' : 'bg-rose-500/20 text-rose-300'
            }`}
            title={`垃圾處理 ${utilities.wasteProduced}/${utilities.wasteCapacity} t`}
          >
            <Trash2 className="h-3 w-3" />
            <span className="tabular-nums">{wasteOk ? '足' : '滿'}</span>
          </div>

          {floodedTotal > 0 && (
            <div
              className="hidden shrink-0 items-center gap-0.5 whitespace-nowrap rounded-md bg-rose-500/25 px-1 py-0.5 text-[10px] font-medium text-rose-200 ring-1 ring-rose-400/50 sm:flex"
              title={`路面/隧道積水 ${snapshot.floodedRoadCount} 段 · 隧道淹水 ${snapshot.floodedTunnelCount} 段（車輛與行人無法通行，影響市民滿意度）`}
            >
              <Droplets className="h-3 w-3 text-cyan-300" />
              <span className="tabular-nums">淹{floodedTotal}</span>
            </div>
          )}
        </div>

        {/* RCI Demand Mini Bars */}
        <div
          className="ml-0.5 flex shrink-0 items-end gap-1 border-l border-stone-600/60 pl-1.5 2xl:pl-2.5"
          title="RCI 需求（住 / 商 / 工）"
        >
          {[
            { key: 'R', label: '住宅', value: demand.residential, color: 'bg-emerald-400' },
            { key: 'C', label: '商業', value: demand.commercial, color: 'bg-sky-400' },
            { key: 'I', label: '工業', value: demand.industrial, color: 'bg-amber-400' },
          ].map(({ key, label, value, color }) => {
            const percent = Math.round(value * 1000) / 10;
            const hint = [
              `${label}需求 ${percent > 0 ? '+' : ''}${percent}%（${value > 0.05 ? '已達新建需求門檻' : '未達新建需求門檻'}）`,
              '中線為零，向上代表需求，向下代表供過於求。',
              '新建需超過 5%，升至 2～3 級需超過 10%，4 級需超過 16%，5 級需超過 15%。',
            ].join('\n');
            return (
              <div key={key} role="img" title={hint} aria-label={hint} className="flex flex-col items-center gap-0.5">
                <div className="relative h-6 w-2.5 overflow-hidden rounded-sm bg-stone-700/80">
                  <div
                    className={`absolute w-full transition-[height] duration-300 ${value < 0 ? 'top-1/2 rounded-b-sm bg-rose-400' : `bottom-1/2 rounded-t-sm ${color}`}`}
                    style={{ height: `${Math.abs(value) * 50}%` }}
                  />
                  <div className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-stone-100" />
                </div>
                <span className="text-[9px] font-semibold text-stone-300">{key}</span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Right: Clock, Speed Controls & FPS */}
      <div className="pointer-events-auto ml-auto flex max-w-full flex-wrap items-center gap-1 rounded-2xl border border-stone-200/70 bg-stone-900/78 px-2 py-1.5 text-stone-100 shadow-lg backdrop-blur-md 2xl:gap-2 2xl:px-3 2xl:py-2">
        <div className="shrink-0 whitespace-nowrap pr-1.5 text-right border-r border-stone-600/60 2xl:pr-2">
          <div className="text-[11px] font-medium text-stone-300">{clock.formattedDate}</div>
          <div className="font-mono text-sm font-semibold tabular-nums text-amber-200">
            {clock.formattedTime}
          </div>
        </div>

        <button
          type="button"
          onClick={cycleSpeed}
          title={
            clock.speed === 0
              ? '目前 0x（暫停，點擊切換 1x）'
              : `目前 ${clock.speed}x（點擊切換 ${nextSpeed}x）`
          }
          className={`flex h-7 min-w-[3.25rem] shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-lg px-2 font-mono text-xs font-semibold tabular-nums transition ${
            clock.speed === 0
              ? 'bg-stone-700/90 text-stone-200 ring-1 ring-stone-500/60 hover:bg-stone-600'
              : clock.speed >= 8
                ? 'bg-orange-400 text-stone-950 shadow-sm hover:bg-orange-300'
                : 'bg-amber-400 text-stone-950 shadow-sm hover:bg-amber-300'
          }`}
        >
          {clock.speed === 0 && <Pause className="h-3.5 w-3.5" />}
          {clock.speed === 1 && <Play className="h-3.5 w-3.5" />}
          {(clock.speed === 2 || clock.speed === 4) && <FastForward className="h-3.5 w-3.5" />}
          {(clock.speed === 8 || clock.speed === 16) && <Zap className="h-3.5 w-3.5" />}
          <span>{clock.speed}x</span>
        </button>

        <button
          type="button"
          onClick={toggleAIPanel}
          title={ai.config.enabled ? 'AI 市長代理運作中（點擊停止代理）' : '點擊開啟 AI 市長代理並顯示選單'}
          className={`flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2 text-xs font-semibold transition ${
            ai.config.enabled
              ? 'bg-emerald-400 text-stone-950 shadow-sm'
              : aiPanelOpen
                ? 'bg-sky-400/25 text-sky-200 ring-1 ring-sky-400/60'
                : 'bg-stone-800/80 text-stone-300 hover:bg-stone-700 hover:text-white'
          }`}
        >
          <Bot className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">代理</span>
        </button>

        <button
          type="button"
          onClick={togglePolicyPanel}
          title={`城市里程碑與政策（${snapshot.milestones.currentTierLabel} · 已啟用 ${snapshot.milestones.activePolicies.length} 項政策）`}
          className={`flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2 text-xs font-semibold transition ${
            policyPanelOpen
              ? 'bg-amber-400 text-stone-950 shadow-sm'
              : snapshot.milestones.activePolicies.length > 0
                ? 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/50 hover:bg-amber-500/30'
                : 'bg-stone-800/80 text-stone-300 hover:bg-stone-700 hover:text-white'
          }`}
        >
          <Award className="h-3.5 w-3.5" />
          <span className="hidden 2xl:inline">政策</span>
          {snapshot.milestones.activePolicies.length > 0 && (
            <span className="font-mono text-[10px] tabular-nums">
              {snapshot.milestones.activePolicies.length}
            </span>
          )}
        </button>

        <div ref={eventMenuRef} className="relative shrink-0">
          <button
            type="button"
            onClick={() => setEventMenuOpen((open) => !open)}
            title={
              activeAlertCount > 0
                ? `緊急事故與天災（進行中 ${activeAlertCount} 件 · 點擊開啟防災選單）`
                : '緊急事故與天災演練選單（點擊觸發火災、車禍、犯罪或天然災害）'
            }
            aria-expanded={eventMenuOpen}
            aria-haspopup="menu"
            className={`flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2 text-xs font-semibold transition ${
              activeAlertCount > 0
                ? 'bg-rose-500 text-white shadow-sm ring-1 ring-rose-300/70'
                : eventMenuOpen
                  ? 'bg-amber-400/25 text-amber-200 ring-1 ring-amber-400/60'
                  : 'bg-stone-800/80 text-stone-300 hover:bg-stone-700 hover:text-white'
            }`}
          >
            <Siren className="h-3.5 w-3.5" />
            <span className="hidden 2xl:inline">防災</span>
            {activeAlertCount > 0 && (
              <span className="rounded bg-black/30 px-1 font-mono text-[10px] tabular-nums">
                {activeAlertCount}
              </span>
            )}
          </button>

          {eventMenuOpen && (
            <div
              role="menu"
              aria-label="防災與突發事件選單"
              className="pointer-events-auto absolute right-0 top-full z-40 mt-2 w-[288px] rounded-2xl border border-stone-200/70 bg-stone-900/95 p-3 text-stone-100 shadow-2xl backdrop-blur-md"
            >
              <div className="mb-2 flex items-center justify-between text-[11px] font-semibold text-stone-200">
                <span className="flex items-center gap-1.5">
                  <Siren className="h-3.5 w-3.5 text-rose-400" />
                  城市災害與勤務派遣
                </span>
                <button
                  type="button"
                  onClick={() => setAutoEventsEnabled(!emergency.autoEventsEnabled)}
                  className={`rounded-md px-2 py-0.5 text-[10px] font-semibold transition ${
                    emergency.autoEventsEnabled
                      ? 'bg-emerald-500/25 text-emerald-300 ring-1 ring-emerald-400/50'
                      : 'bg-stone-800 text-stone-400 hover:text-white'
                  }`}
                >
                  自動事件：{emergency.autoEventsEnabled ? '開' : '關'}
                </button>
              </div>

              {emergency.activeDisaster && (
                <button
                  type="button"
                  onClick={() => {
                    selectDisaster();
                    setEventMenuOpen(false);
                  }}
                  className="mb-2 flex w-full items-center justify-between rounded-xl border border-rose-400/50 bg-rose-500/20 px-2.5 py-1.5 text-left text-xs text-rose-100 transition hover:bg-rose-500/35"
                >
                  <span className="flex items-center gap-1.5 font-semibold">
                    <AlertTriangle className="h-3.5 w-3.5 text-amber-300" />
                    天災：{emergency.activeDisaster.label}
                  </span>
                  <span className="font-mono text-[11px] tabular-nums">
                    剩 {Math.ceil(emergency.activeDisaster.remainingSeconds)}s
                  </span>
                </button>
              )}

              {emergency.activeIncidents.length > 0 && (
                <div className="mb-2 max-h-28 space-y-1 overflow-y-auto pr-0.5">
                  {emergency.activeIncidents.map((inc) => (
                    <button
                      key={inc.id}
                      type="button"
                      onClick={() => {
                        selectIncident(inc.id);
                        setEventMenuOpen(false);
                      }}
                      className="flex w-full items-center justify-between rounded-lg bg-stone-800/90 px-2 py-1 text-left text-[11px] transition hover:bg-stone-700"
                    >
                      <span className="flex items-center gap-1.5 text-amber-200">
                        <MapPin className="h-3 w-3 text-rose-400" />
                        {inc.label}
                      </span>
                      <span className="text-[10px] text-stone-300">
                        {inc.kind === 'accident'
                          ? inc.ambulancePhase === 'transporting'
                            ? inc.policeOnScene
                              ? '警指揮交通・送醫中'
                              : '救護車送醫中'
                            : inc.ambulancePhase === 'loading'
                              ? inc.policeOnScene
                                ? '警指揮交通・急救中'
                                : '現場急救載運中'
                              : inc.ambulancePhase === 'delivered'
                                ? inc.policeOnScene
                                  ? '傷患送達・警疏導中'
                                  : '傷患已送醫'
                                : inc.policeOnScene
                                  ? '警指揮交通・待救護'
                                  : inc.status === 'dispatched'
                                    ? '警車/救護車趕赴中'
                                    : '待命（需警局與醫院）'
                          : inc.status === 'on_scene'
                            ? '現場處理中'
                            : inc.status === 'dispatched'
                              ? '出勤趕赴中'
                              : inc.kind === 'fire'
                                ? '待命（需消防局）'
                                : '待命（需警察局）'}
                      </span>
                    </button>
                  ))}
                </div>
              )}

              <div className="mb-1 flex items-center justify-between text-[11px] text-stone-300">
                緊急出勤演練
                <button type="button" aria-pressed={onMap} onClick={()=>setOnMap(!onMap)}
                  className="flex items-center gap-1 rounded bg-stone-700 px-2 py-1 aria-pressed:bg-teal-700">
                  <MapPin size={12}/>地圖選點 {onMap ? '開' : '關'}
                </button>
              </div>
              {onMap && <p className="mb-2 text-xs text-sky-200">選「事故」可點水面演練。陸路不通時，由渡輪碼頭派艇，或由停機坪、醫院、機場派直升機。</p>}
              <div className="mb-2 grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: 'fire', label: '火災', icon: Flame, cls: 'text-orange-300' },
                    { id: 'accident', label: onMap ? '事故' : '車禍', icon: Car, cls: 'text-amber-300' },
                    { id: 'crime', label: '犯罪', icon: ShieldAlert, cls: 'text-sky-300' },
                  ] as Array<{ id: IncidentKind; label: string; icon: typeof Flame; cls: string }>
                ).map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        if (!onMap) return triggerIncident(item.id);
                        setEventMenuOpen(false);
                        engine?.placeIncident(item.id);
                      }}
                      className="flex items-center justify-center gap-1 rounded-xl bg-stone-800/85 px-2 py-1.5 text-xs font-medium text-stone-200 transition hover:bg-stone-700 hover:text-white"
                    >
                      <Icon className={`h-3.5 w-3.5 ${item.cls}`} />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="mb-1 text-[10px] font-medium text-stone-400">觸發天然災害</div>
              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    { id: 'earthquake', label: '城市地震', icon: Activity, cls: 'text-amber-300' },
                    { id: 'typhoon', label: '颱風暴潮', icon: CloudLightning, cls: 'text-cyan-300' },
                    { id: 'wildfire', label: '森林野火', icon: Trees, cls: 'text-rose-300' },
                    { id: 'tornado', label: '極端龍捲風', icon: Wind, cls: 'text-slate-200' },
                    ...(snapshot.terrainType === 'volcano'
                      ? [
                          {
                            id: 'volcano_eruption' as DisasterKind,
                            label: '火山噴發',
                            icon: Flame,
                            cls: 'text-orange-400',
                          },
                        ]
                      : []),
                  ] as Array<{ id: DisasterKind; label: string; icon: typeof Wind; cls: string }>
                ).map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => triggerDisaster(item.id)}
                      className="flex items-center gap-1.5 rounded-xl bg-stone-800/85 px-2.5 py-1.5 text-xs font-medium text-stone-200 transition hover:bg-rose-500/30 hover:text-white"
                    >
                      <Icon className={`h-3.5 w-3.5 ${item.cls}`} />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="mt-2 flex items-center justify-between border-t border-stone-700/70 pt-1.5 text-[10px] text-stone-400">
                <span>累計已處理事件</span>
                <span className="font-mono font-semibold text-emerald-300 tabular-nums">
                  {emergency.resolvedCount} 件
                </span>
              </div>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={toggleCheatPanel}
          title="作弊模式（Cheat Mode）"
          className={`flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2 text-xs font-semibold transition ${
            cheat.enabled
              ? 'bg-fuchsia-400 text-stone-950 shadow-sm'
              : cheatPanelOpen
                ? 'bg-fuchsia-400/25 text-fuchsia-200 ring-1 ring-fuchsia-400/60'
                : 'bg-stone-800/80 text-stone-300 hover:bg-stone-700 hover:text-white'
          }`}
        >
          <Sparkles className="h-3.5 w-3.5" />
          <span className="hidden 2xl:inline">作弊</span>
        </button>

        <button
          type="button"
          onClick={cycleDayNight}
          title={dayNightTitle}
          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition ${
            dayNightMode === 'night'
              ? 'bg-indigo-500/35 text-indigo-200 ring-1 ring-indigo-400/60'
              : dayNightMode === 'day'
                ? 'bg-amber-400/25 text-amber-200 ring-1 ring-amber-400/50'
                : 'bg-stone-800/80 text-stone-300 hover:bg-stone-700 hover:text-white'
          }`}
        >
          {dayNightMode === 'auto' && <SunMoon className="h-4 w-4" />}
          {dayNightMode === 'day' && <Sun className="h-4 w-4" />}
          {dayNightMode === 'night' && <Moon className="h-4 w-4" />}
        </button>

        <div ref={weatherMenuRef} className="relative shrink-0">
          <button
            type="button"
            onClick={() => setWeatherMenuOpen((open) => !open)}
            title={weatherTitle}
            aria-expanded={weatherMenuOpen}
            aria-haspopup="menu"
            className={`flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2 text-[11px] font-semibold transition ${
              activeWeatherKind === 'storm' || activeWeatherKind === 'hail'
                ? 'bg-violet-500/30 text-violet-200 ring-1 ring-violet-400/50'
                : activeWeatherKind === 'rain' || activeWeatherKind === 'drizzle'
                  ? 'bg-sky-500/25 text-sky-200 ring-1 ring-sky-400/50'
                  : activeWeatherKind === 'snow' || activeWeatherKind === 'blizzard'
                    ? 'bg-cyan-400/25 text-cyan-100 ring-1 ring-cyan-300/50'
                    : activeWeatherKind === 'sunshower'
                      ? 'bg-amber-400/25 text-amber-100 ring-1 ring-pink-300/50'
                      : activeWeatherKind === 'heatwave'
                        ? 'bg-orange-500/25 text-orange-200 ring-1 ring-orange-400/50'
                        : activeWeatherKind === 'windy'
                          ? 'bg-emerald-500/25 text-emerald-200 ring-1 ring-emerald-400/50'
                          : activeWeatherKind === 'fog'
                            ? 'bg-slate-400/25 text-slate-200'
                            : 'bg-stone-800/80 text-stone-200 hover:bg-stone-700 hover:text-white'
            }`}
          >
            {renderWeatherIcon(activeWeatherKind)}
            <span className="hidden 2xl:inline">
              {weather.mode === 'auto' ? `自動 · ${weather.label}` : weather.label}
            </span>
            <ChevronDown
              className={`h-3 w-3 opacity-75 transition-transform ${
                weatherMenuOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          {weatherMenuOpen && (
            <div
              role="menu"
              aria-label="天氣選擇選單"
              className="pointer-events-auto absolute right-0 top-full z-40 mt-2 w-[268px] rounded-2xl border border-stone-200/70 bg-stone-900/95 p-2.5 text-stone-100 shadow-2xl backdrop-blur-md"
            >
              <div className="mb-2 flex items-center justify-between px-1 text-[10px] font-medium text-stone-300">
                <span>選擇城市天氣</span>
                <span className="text-cyan-200">
                  潮汐：{weather.tideLabel}
                  {snowText}
                </span>
              </div>

              <button
                type="button"
                role="menuitemradio"
                aria-checked={weather.mode === 'auto'}
                onClick={() => {
                  setWeatherMode('auto' as WeatherMode);
                  setWeatherMenuOpen(false);
                }}
                className={`flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-xs font-medium transition ${
                  weather.mode === 'auto'
                    ? 'bg-amber-400/20 text-amber-200 ring-1 ring-amber-400/60'
                    : 'bg-stone-800/85 text-stone-200 hover:bg-stone-700'
                }`}
              >
                <span className="flex items-center gap-1.5">
                  <RefreshCw className="h-3.5 w-3.5 text-amber-300" />
                  <span>自動循環（目前：{weather.label}）</span>
                </span>
                {weather.mode === 'auto' && <Check className="h-3.5 w-3.5 text-amber-300" />}
              </button>

              <div className="mt-2 grid grid-cols-2 gap-1.5">
                {WEATHER_TYPES.map((kind) => {
                  const selected = weather.mode === kind;
                  return (
                    <button
                      key={kind}
                      type="button"
                      role="menuitemradio"
                      aria-checked={selected}
                      onClick={() => {
                        setWeatherMode(kind);
                        setWeatherMenuOpen(false);
                      }}
                      className={`flex items-center justify-between rounded-xl px-2 py-1.5 text-xs font-medium transition ${
                        selected
                          ? 'bg-sky-500/25 text-white ring-1 ring-sky-400/70'
                          : 'bg-stone-800/75 text-stone-200 hover:bg-stone-700 hover:text-white'
                      }`}
                    >
                      <span className="flex items-center gap-1.5">
                        {renderWeatherIcon(kind)}
                        <span>{WEATHER_LABELS[kind]}</span>
                      </span>
                      {selected && <Check className="h-3 w-3 shrink-0 text-sky-300" />}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={toggleHdr}
          title={hdrEnabled ? 'HDR 高動態夜晚清晰增強：開啟（點擊關閉）' : 'HDR 高動態增強：關閉（點擊開啟）'}
          className={`flex h-7 shrink-0 items-center whitespace-nowrap rounded-lg px-2 font-mono text-[10px] font-bold tracking-wider transition ${
            hdrEnabled
              ? 'bg-amber-400/25 text-amber-200 ring-1 ring-amber-400/60 hover:bg-amber-400/35'
              : 'bg-stone-800/80 text-stone-400 hover:bg-stone-700 hover:text-white'
          }`}
        >
          HDR
        </button>

        <div className="group relative flex shrink-0 items-center">
          <button
            type="button"
            onClick={toggleSoundMute}
            title={
              soundMuted
                ? '音效已靜音（點擊開啟）'
                : `城市音效 ${Math.round(soundVolume * 100)}%（點擊靜音 / 懸停調音量）`
            }
            className={`flex h-7 w-7 items-center justify-center rounded-lg transition ${
              soundMuted
                ? 'bg-rose-500/25 text-rose-300 ring-1 ring-rose-400/40 hover:bg-rose-500/35'
                : 'bg-stone-800/80 text-sky-300 hover:bg-stone-700 hover:text-white'
            }`}
          >
            {soundMuted || soundVolume <= 0.01 ? (
              <VolumeX className="h-4 w-4" />
            ) : (
              <Volume2 className="h-4 w-4" />
            )}
          </button>

          <div className="pointer-events-auto absolute right-0 top-full z-30 hidden pt-1.5 group-hover:flex group-focus-within:flex">
            <div className="flex items-center gap-2 rounded-xl border border-stone-200/70 bg-stone-900/92 px-3 py-2 text-xs text-stone-200 shadow-xl backdrop-blur-md">
              <Volume2 className="h-3.5 w-3.5 shrink-0 text-sky-300" />
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={soundMuted ? 0 : soundVolume}
                onChange={(e) => setSoundVolume(Number(e.target.value))}
                aria-label="遊戲音效音量"
                className="h-1.5 w-24 cursor-pointer accent-amber-400"
              />
              <span className="w-8 text-right font-mono text-[10px] tabular-nums text-stone-300">
                {soundMuted ? '靜音' : `${Math.round(soundVolume * 100)}%`}
              </span>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={openStartMenu}
          title="開新局（建立新城市）"
          className="flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-stone-800/80 px-2 text-xs font-semibold text-amber-200 transition hover:bg-amber-400 hover:text-stone-950"
        >
          <FilePlus2 className="h-3.5 w-3.5" />
          <span>開新局</span>
        </button>

        <button
          type="button"
          onClick={toggleSaveModal}
          title="存檔與讀檔"
          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition ${
            saveModalOpen
              ? 'bg-emerald-400 text-stone-950'
              : 'bg-stone-800/80 text-stone-300 hover:bg-stone-700 hover:text-white'
          }`}
        >
          <Save className="h-4 w-4" />
        </button>

        <button
          type="button"
          onClick={resetCamera}
          title="重設攝影機視角"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-stone-800/80 text-stone-300 transition hover:bg-stone-700 hover:text-white"
        >
          <Compass className="h-4 w-4" />
        </button>

        <div className="shrink-0 whitespace-nowrap rounded-md bg-stone-800/90 px-2 py-1 font-mono text-[11px] font-medium tabular-nums text-emerald-300">
          {fps} FPS
        </div>
      </div>

      {snapshot.milestones.latestNotification && (
        <div className="pointer-events-none fixed left-1/2 top-16 z-30 -translate-x-1/2">
          <div className="flex items-center gap-2 rounded-full border border-amber-300/70 bg-stone-900/92 px-4 py-1.5 text-xs font-semibold text-amber-200 shadow-xl backdrop-blur-md">
            <Award className="h-4 w-4 text-amber-300" />
            <span>{snapshot.milestones.latestNotification}</span>
          </div>
        </div>
      )}
    </header>
  );
}
