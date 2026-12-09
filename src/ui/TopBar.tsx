import {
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
  Footprints,
  Moon,
  Pause,
  Plane,
  Play,
  Rainbow,
  RefreshCw,
  Save,
  Ship,
  Smile,
  Snowflake,
  Sparkles,
  Sun,
  SunMoon,
  ThermometerSun,
  Trash2,
  Users,
  Volume2,
  VolumeX,
  Wallet,
  Wind,
  Zap,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { DayNightMode } from '../engine/LightingRig';
import type { SimSpeed } from '../sim/SimClock';
import { TERRAIN_PRESETS } from '../sim/TerrainData';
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

const SPEEDS: { value: SimSpeed; label: string }[] = [
  { value: 0, label: '暫停' },
  { value: 1, label: '1x' },
  { value: 2, label: '2x' },
  { value: 4, label: '4x' },
];

export function TopBar() {
  const fps = useHudStore((s) => s.fps);
  const snapshot = useHudStore((s) => s.snapshot);
  const budgetOpen = useHudStore((s) => s.budgetOpen);
  const aiPanelOpen = useHudStore((s) => s.aiPanelOpen);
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
  const toggleCheatPanel = useHudStore((s) => s.toggleCheatPanel);
  const toggleSaveModal = useHudStore((s) => s.toggleSaveModal);
  const resetCamera = useHudStore((s) => s.resetCamera);
  const [weatherMenuOpen, setWeatherMenuOpen] = useState(false);
  const weatherMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!weatherMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (weatherMenuRef.current && !weatherMenuRef.current.contains(e.target as Node)) {
        setWeatherMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setWeatherMenuOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [weatherMenuOpen]);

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

  const { clock, weather, demand, utilities, ai, cheat } = snapshot;

  const activeWeatherKind = weather.mode === 'auto' ? weather.current : weather.mode;
  const snowText = weather.snowAccumulation > 0.05 ? ` · 積雪 ${Math.round(weather.snowAccumulation * 100)}%` : '';
  const weatherTitle = `天氣：${weather.mode === 'auto' ? `自動循環（目前${weather.label}）` : weather.label}${snowText} · 潮汐 ${weather.tideLabel} · 點擊展開選單`;
  const powerOk = utilities.powerSupply >= utilities.powerDemand && utilities.unpoweredCount === 0;
  const waterOk = utilities.waterSupply >= utilities.waterDemand && utilities.unwateredCount === 0;
  const wasteOk = utilities.wasteCapacity >= utilities.wasteProduced;
  const unlimitedMoney = cheat.enabled && cheat.unlimitedMoney;
  const terrainLabel =
    TERRAIN_PRESETS.find((t) => t.id === snapshot.terrainType)?.label ?? '河谷溪流';

  return (
    <header className="pointer-events-none fixed inset-x-0 top-0 z-20 flex items-start justify-between gap-3 p-3.5">
      {/* Left: City Stats & RCI Demand */}
      <div className="pointer-events-auto flex flex-wrap items-center gap-3 rounded-2xl border border-stone-200/70 bg-stone-900/78 px-4 py-2.5 text-stone-100 shadow-lg backdrop-blur-md">
        <div className="pr-2 border-r border-stone-600/60">
          <div className="text-[10px] font-medium tracking-wider text-amber-300/90 uppercase">
            TheCity · {terrainLabel} · {snapshot.mapSize}m
          </div>
          <div className="text-sm font-semibold tracking-tight text-white">
            {snapshot.cityName}
          </div>
        </div>

        <div className="flex items-center gap-4 text-xs font-medium">
          <div className="flex items-center gap-1.5" title="市民人口">
            <Users className="h-3.5 w-3.5 text-emerald-300" />
            <span className="tabular-nums">{snapshot.population.toLocaleString()}</span>
          </div>

          <button
            type="button"
            onClick={toggleBudgetPanel}
            title="點擊開啟財政預算與稅率面板"
            className={`flex items-center gap-1.5 rounded-lg px-2 py-1 transition ${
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

          <div className="flex items-center gap-1.5" title="市民滿意度">
            <Smile className="h-3.5 w-3.5 text-sky-300" />
            <span className="tabular-nums">{snapshot.happiness}%</span>
          </div>

          <div className="flex items-center gap-1.5" title="道路行駛車輛">
            <Car className="h-3.5 w-3.5 text-rose-300" />
            <span className="tabular-nums">{snapshot.vehicleCount}</span>
          </div>

          <div className="hidden items-center gap-1.5 sm:flex" title="人行道行人數量">
            <Footprints className="h-3.5 w-3.5 text-amber-200" />
            <span className="tabular-nums">{snapshot.pedestrianCount}</span>
          </div>

          <div
            className="hidden items-center gap-1.5 sm:flex"
            title={`水域航行船隻（搭載 ${snapshot.boatPassengerCount} 名乘客 · 海水潮汐：${weather.tideLabel}）`}
          >
            <Ship className="h-3.5 w-3.5 text-cyan-300" />
            <span className="tabular-nums">{snapshot.boatCount}</span>
            <span className="rounded bg-cyan-500/15 px-1 text-[10px] text-cyan-200">
              {weather.tideLabel}
            </span>
          </div>

          <div
            className="hidden items-center gap-1.5 sm:flex"
            title={`空中飛行器（載客 ${snapshot.airPassengerCount} 人）`}
          >
            <Plane className="h-3.5 w-3.5 text-indigo-300" />
            <span className="tabular-nums">{snapshot.aircraftCount}</span>
          </div>

          {snapshot.cableCarCount > 0 && (
            <div
              className="hidden items-center gap-1.5 sm:flex"
              title={`高空纜車車廂（載客 ${snapshot.cableCarPassengerCount} 人）`}
            >
              <CableCar className="h-3.5 w-3.5 text-rose-300" />
              <span className="tabular-nums">{snapshot.cableCarCount}</span>
            </div>
          )}

          <button
            type="button"
            onClick={() => setOverlayMode(overlayMode === 'power' ? 'none' : 'power')}
            className={`hidden items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] transition sm:flex ${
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
            className={`hidden items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] transition sm:flex ${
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
            className={`hidden items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] sm:flex ${
              wasteOk ? 'bg-teal-500/15 text-teal-300' : 'bg-rose-500/20 text-rose-300'
            }`}
            title={`垃圾處理 ${utilities.wasteProduced}/${utilities.wasteCapacity} t`}
          >
            <Trash2 className="h-3 w-3" />
            <span className="tabular-nums">{wasteOk ? '足' : '滿'}</span>
          </div>
        </div>

        {/* RCI Demand Mini Bars */}
        <div
          className="ml-1 flex items-end gap-1 border-l border-stone-600/60 pl-3"
          title="RCI 需求（住 / 商 / 工）"
        >
          {[
            { key: 'R', value: demand.residential, color: 'bg-emerald-400' },
            { key: 'C', value: demand.commercial, color: 'bg-sky-400' },
            { key: 'I', value: demand.industrial, color: 'bg-amber-400' },
          ].map((bar) => (
            <div key={bar.key} className="flex flex-col items-center gap-0.5">
              <div className="flex h-6 w-2.5 items-end overflow-hidden rounded-sm bg-stone-700/80">
                <div
                  className={`w-full rounded-t-sm transition-all duration-300 ${bar.color}`}
                  style={{ height: `${Math.max(8, Math.round(bar.value * 100))}%` }}
                />
              </div>
              <span className="text-[9px] font-semibold text-stone-300">{bar.key}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Right: Clock, Speed Controls & FPS */}
      <div className="pointer-events-auto flex items-center gap-2.5 rounded-2xl border border-stone-200/70 bg-stone-900/78 px-3.5 py-2 text-stone-100 shadow-lg backdrop-blur-md">
        <div className="pr-2.5 text-right border-r border-stone-600/60">
          <div className="text-[11px] font-medium text-stone-300">{clock.formattedDate}</div>
          <div className="font-mono text-sm font-semibold tabular-nums text-amber-200">
            {clock.formattedTime}
          </div>
        </div>

        <div className="flex items-center gap-1">
          {SPEEDS.map((s) => {
            const active = clock.speed === s.value;
            return (
              <button
                key={s.value}
                type="button"
                onClick={() => setSpeed(s.value)}
                title={s.label}
                className={`flex h-7 items-center gap-1 rounded-lg px-2 text-xs font-semibold transition ${
                  active
                    ? 'bg-amber-400 text-stone-950 shadow-sm'
                    : 'bg-stone-800/80 text-stone-300 hover:bg-stone-700 hover:text-white'
                }`}
              >
                {s.value === 0 && <Pause className="h-3.5 w-3.5" />}
                {s.value === 1 && <Play className="h-3.5 w-3.5" />}
                {s.value === 2 && <FastForward className="h-3.5 w-3.5" />}
                {s.value === 4 && <Zap className="h-3.5 w-3.5" />}
                {s.value > 1 && <span>{s.label}</span>}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={toggleAIPanel}
          title="AI 市長代理設定"
          className={`ml-1 flex h-7 items-center gap-1 rounded-lg px-2 text-xs font-semibold transition ${
            ai.config.enabled
              ? 'bg-emerald-400 text-stone-950 shadow-sm'
              : aiPanelOpen
                ? 'bg-sky-400/25 text-sky-200 ring-1 ring-sky-400/60'
                : 'bg-stone-800/80 text-stone-300 hover:bg-stone-700 hover:text-white'
          }`}
        >
          <Bot className="h-3.5 w-3.5" />
          <span className="hidden md:inline">AI 代理</span>
        </button>

        <button
          type="button"
          onClick={toggleCheatPanel}
          title="作弊模式（Cheat Mode）"
          className={`flex h-7 items-center gap-1 rounded-lg px-2 text-xs font-semibold transition ${
            cheat.enabled
              ? 'bg-fuchsia-400 text-stone-950 shadow-sm'
              : cheatPanelOpen
                ? 'bg-fuchsia-400/25 text-fuchsia-200 ring-1 ring-fuchsia-400/60'
                : 'bg-stone-800/80 text-stone-300 hover:bg-stone-700 hover:text-white'
          }`}
        >
          <Sparkles className="h-3.5 w-3.5" />
          <span className="hidden md:inline">作弊</span>
        </button>

        <button
          type="button"
          onClick={cycleDayNight}
          title={dayNightTitle}
          className={`ml-1 flex h-7 w-7 items-center justify-center rounded-lg transition ${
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

        <div ref={weatherMenuRef} className="relative">
          <button
            type="button"
            onClick={() => setWeatherMenuOpen((open) => !open)}
            title={weatherTitle}
            aria-expanded={weatherMenuOpen}
            aria-haspopup="menu"
            className={`flex h-7 items-center gap-1 rounded-lg px-2 text-[11px] font-semibold transition ${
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
            <span className="hidden lg:inline">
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
          className={`flex h-7 items-center rounded-lg px-2 font-mono text-[10px] font-bold tracking-wider transition ${
            hdrEnabled
              ? 'bg-amber-400/25 text-amber-200 ring-1 ring-amber-400/60 hover:bg-amber-400/35'
              : 'bg-stone-800/80 text-stone-400 hover:bg-stone-700 hover:text-white'
          }`}
        >
          HDR
        </button>

        <div className="group relative flex items-center">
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
          onClick={toggleSaveModal}
          title="存檔與讀檔"
          className={`flex h-7 w-7 items-center justify-center rounded-lg transition ${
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
          className="flex h-7 w-7 items-center justify-center rounded-lg bg-stone-800/80 text-stone-300 transition hover:bg-stone-700 hover:text-white"
        >
          <Compass className="h-4 w-4" />
        </button>

        <div className="ml-1 rounded-md bg-stone-800/90 px-2 py-1 font-mono text-[11px] font-medium tabular-nums text-emerald-300">
          {fps} FPS
        </div>
      </div>
    </header>
  );
}
