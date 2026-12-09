import {
  Anchor,
  ArrowDownToLine,
  ArrowUpFromLine,
  ArrowUpRight,
  Atom,
  BookOpen,
  Building,
  Building2,
  Bus,
  CableCar,
  Droplet,
  Droplets,
  Equal,
  Eraser,
  Factory,
  Flame,
  GraduationCap,
  Hammer,
  HeartPulse,
  Home,
  Landmark,
  Layers,
  Minus,
  MousePointer2,
  Mountain,
  MountainSnow,
  Navigation,
  Paintbrush,
  Plane,
  Route,
  Shield,
  ShoppingBag,
  Sparkles,
  Spline,
  Store,
  Sun,
  TrainFront,
  Trash2,
  Trees,
  Trophy,
  Waves,
  Waypoints,
  Zap,
} from 'lucide-react';
import type { TerraformBrushSize } from '../sim/TerrainData';
import type { ActiveTool } from '../sim/WorldState';
import { ROAD_SPECS } from '../sim/road/RoadTypes';
import { SERVICE_SPECS, type OverlayMode } from '../sim/services/ServiceTypes';
import type { ZoneBrushSize } from '../sim/zoning/ZoneTypes';
import { useHudStore } from './store';

const ROAD_TRANSIT_TOOLS: Array<{
  id: ActiveTool;
  label: string;
  sub: string;
  icon: typeof Route;
  accent: string;
}> = [
  { id: 'road_2lane', label: '雙線道路', sub: `$${ROAD_SPECS.road_2lane.costPerMeter}/m`, icon: Route, accent: 'bg-slate-200 text-stone-950' },
  { id: 'road_4lane', label: '四線大道', sub: `$${ROAD_SPECS.road_4lane.costPerMeter}/m`, icon: Waypoints, accent: 'bg-slate-200 text-stone-950' },
  { id: 'road_elevated', label: '高架橋', sub: `$${ROAD_SPECS.road_elevated.costPerMeter}/m`, icon: ArrowUpFromLine, accent: 'bg-amber-300 text-stone-950' },
  { id: 'road_ramp', label: '高架匝道', sub: `$${ROAD_SPECS.road_ramp.costPerMeter}/m`, icon: ArrowUpRight, accent: 'bg-amber-200 text-stone-950' },
  { id: 'road_bridge', label: '景觀大橋', sub: `$${ROAD_SPECS.road_bridge.costPerMeter}/m`, icon: Landmark, accent: 'bg-rose-300 text-stone-950' },
  { id: 'road_tunnel', label: '地下隧道', sub: `$${ROAD_SPECS.road_tunnel.costPerMeter}/m`, icon: MountainSnow, accent: 'bg-cyan-300 text-stone-950' },
  { id: 'metro_track', label: '捷運軌道', sub: `$${ROAD_SPECS.metro_track.costPerMeter}/m`, icon: TrainFront, accent: 'bg-sky-300 text-stone-950' },
  { id: 'service_bus_stop', label: '公車站', sub: `$${(SERVICE_SPECS.bus_stop.cost / 1000).toFixed(1)}k`, icon: Bus, accent: 'bg-yellow-300 text-stone-950' },
  { id: 'service_metro_station', label: '捷運站', sub: `$${(SERVICE_SPECS.metro_station.cost / 1000).toFixed(1)}k`, icon: TrainFront, accent: 'bg-cyan-300 text-stone-950' },
  { id: 'service_ferry_pier', label: '渡輪碼頭', sub: `$${(SERVICE_SPECS.ferry_pier.cost / 1000).toFixed(1)}k`, icon: Anchor, accent: 'bg-teal-300 text-stone-950' },
  { id: 'service_cable_car_station', label: '纜車站', sub: `$${(SERVICE_SPECS.cable_car_station.cost / 1000).toFixed(1)}k`, icon: CableCar, accent: 'bg-rose-300 text-stone-950' },
  { id: 'service_helipad', label: '直升機坪', sub: `$${(SERVICE_SPECS.helipad.cost / 1000).toFixed(1)}k`, icon: Navigation, accent: 'bg-indigo-300 text-stone-950' },
  { id: 'service_airport', label: '城市機場', sub: `$${(SERVICE_SPECS.airport.cost / 1000).toFixed(0)}k`, icon: Plane, accent: 'bg-sky-400 text-stone-950' },
];

const ZONE_TOOLS: Array<{
  id: ActiveTool;
  label: string;
  icon: typeof Home;
  accent: string;
}> = [
  { id: 'zone_r', label: '住宅區', icon: Home, accent: 'bg-emerald-400 text-stone-950' },
  { id: 'zone_c', label: '商業區', icon: Building2, accent: 'bg-sky-400 text-stone-950' },
  { id: 'zone_i', label: '工業區', icon: Factory, accent: 'bg-amber-400 text-stone-950' },
];

const UTILITY_POWER_TOOLS: Array<{
  id: ActiveTool;
  specKey: keyof typeof SERVICE_SPECS;
  icon: typeof Zap;
  accent: string;
}> = [
  { id: 'service_power', specKey: 'power', icon: Zap, accent: 'bg-amber-300 text-stone-950' },
  { id: 'service_power_solar', specKey: 'power_solar', icon: Sun, accent: 'bg-yellow-300 text-stone-950' },
  { id: 'service_power_coal', specKey: 'power_coal', icon: Flame, accent: 'bg-orange-400 text-stone-950' },
  { id: 'service_power_hydro', specKey: 'power_hydro', icon: Waves, accent: 'bg-cyan-300 text-stone-950' },
  { id: 'service_power_nuclear', specKey: 'power_nuclear', icon: Atom, accent: 'bg-lime-300 text-stone-950' },
  { id: 'service_water', specKey: 'water', icon: Droplets, accent: 'bg-sky-400 text-stone-950' },
  { id: 'service_water_treatment', specKey: 'water_treatment', icon: Droplet, accent: 'bg-cyan-400 text-stone-950' },
  { id: 'service_incinerator', specKey: 'incinerator', icon: Trash2, accent: 'bg-rose-300 text-stone-950' },
];

const CIVIC_TOOLS: Array<{
  id: ActiveTool;
  specKey: keyof typeof SERVICE_SPECS;
  icon: typeof Flame;
  accent: string;
}> = [
  { id: 'service_fire', specKey: 'fire', icon: Flame, accent: 'bg-rose-400 text-stone-950' },
  { id: 'service_police', specKey: 'police', icon: Shield, accent: 'bg-indigo-400 text-stone-950' },
  { id: 'service_clinic', specKey: 'clinic', icon: HeartPulse, accent: 'bg-teal-400 text-stone-950' },
  { id: 'service_hospital', specKey: 'hospital', icon: HeartPulse, accent: 'bg-rose-300 text-stone-950' },
  { id: 'service_school', specKey: 'school', icon: BookOpen, accent: 'bg-amber-300 text-stone-950' },
  { id: 'service_university', specKey: 'university', icon: GraduationCap, accent: 'bg-sky-300 text-stone-950' },
  { id: 'service_stadium', specKey: 'stadium', icon: Trophy, accent: 'bg-lime-300 text-stone-950' },
  { id: 'service_city_hall', specKey: 'city_hall', icon: Building, accent: 'bg-yellow-300 text-stone-950' },
  { id: 'service_skyscraper', specKey: 'skyscraper', icon: Building2, accent: 'bg-sky-300 text-stone-950' },
  { id: 'service_skyscraper_twin', specKey: 'skyscraper_twin', icon: Landmark, accent: 'bg-violet-300 text-stone-950' },
  { id: 'service_shop', specKey: 'shop', icon: Store, accent: 'bg-orange-300 text-stone-950' },
  { id: 'service_convenience_store', specKey: 'convenience_store', icon: ShoppingBag, accent: 'bg-emerald-300 text-stone-950' },
  { id: 'service_park', specKey: 'park', icon: Trees, accent: 'bg-emerald-400 text-stone-950' },
];

const TERRAFORM_TOOLS: Array<{
  id: ActiveTool;
  label: string;
  icon: typeof Mountain;
  accent: string;
}> = [
  { id: 'terraform_raise', label: '隆起', icon: ArrowUpFromLine, accent: 'bg-amber-400 text-stone-950' },
  { id: 'terraform_lower', label: '挖掘', icon: ArrowDownToLine, accent: 'bg-rose-400 text-stone-950' },
  { id: 'terraform_flatten', label: '整平', icon: Equal, accent: 'bg-emerald-400 text-stone-950' },
  { id: 'terraform_water', label: '開鑿水域', icon: Waves, accent: 'bg-sky-400 text-stone-950' },
  { id: 'terraform_smooth', label: '平滑', icon: Sparkles, accent: 'bg-violet-400 text-stone-950' },
];

const BRUSH_SIZES: { id: ZoneBrushSize; label: string }[] = [
  { id: 'sm', label: '小' },
  { id: 'md', label: '中' },
  { id: 'lg', label: '大' },
];

const OVERLAY_MODES: Array<{ id: OverlayMode; label: string }> = [
  { id: 'none', label: '一般' },
  { id: 'power', label: '電力' },
  { id: 'water', label: '供水' },
  { id: 'traffic', label: '交通' },
  { id: 'land_value', label: '地價' },
  { id: 'services', label: '服務' },
];

export function ToolDock() {
  const activeTool = useHudStore((s) => s.activeTool);
  const roadDrawMode = useHudStore((s) => s.roadDrawMode);
  const zoneBrushMode = useHudStore((s) => s.zoneBrushMode);
  const zoneBrushSize = useHudStore((s) => s.zoneBrushSize);
  const terraformBrushSize = useHudStore((s) => s.terraformBrushSize);
  const overlayMode = useHudStore((s) => s.overlayMode);
  const toolStatus = useHudStore((s) => s.toolStatus);
  const setActiveTool = useHudStore((s) => s.setActiveTool);
  const setRoadDrawMode = useHudStore((s) => s.setRoadDrawMode);
  const setZoneBrushMode = useHudStore((s) => s.setZoneBrushMode);
  const setZoneBrushSize = useHudStore((s) => s.setZoneBrushSize);
  const setTerraformBrushSize = useHudStore((s) => s.setTerraformBrushSize);
  const setOverlayMode = useHudStore((s) => s.setOverlayMode);

  const isRoadLineTool =
    activeTool === 'road_2lane' ||
    activeTool === 'road_4lane' ||
    activeTool === 'road_elevated' ||
    activeTool === 'road_ramp' ||
    activeTool === 'road_bridge' ||
    activeTool === 'road_tunnel' ||
    activeTool === 'metro_track';
  const isRoadTransitCat = ROAD_TRANSIT_TOOLS.some((t) => t.id === activeTool);
  const isZoneCat = activeTool === 'zone_r' || activeTool === 'zone_c' || activeTool === 'zone_i';
  const isUtilityCat = UTILITY_POWER_TOOLS.some((t) => t.id === activeTool);
  const isCivicCat = CIVIC_TOOLS.some((t) => t.id === activeTool);
  const isTerraformCat = activeTool.startsWith('terraform_');

  const controlsHint =
    activeTool === 'select'
      ? 'WASD / 左鍵平移 · 右鍵或 Q/E 旋轉 · 滾輪縮放 · ESC 關閉視窗'
      : isRoadLineTool
        ? '左鍵築路/軌道 · 右鍵取消/拖曳旋轉 · C 切換直/曲線 · ESC 結束操作'
        : isZoneCat
          ? '左鍵點擊或拖曳塗刷分區 · X 切換清除 · 右鍵旋轉 · ESC 結束操作'
          : isTerraformCat
            ? '左鍵點擊或拖曳雕塑地形 · 右鍵旋轉 · ESC 結束操作'
            : isUtilityCat || isCivicCat || isRoadTransitCat
              ? '左鍵點擊放置設施 · 右鍵旋轉 · ESC 結束操作'
              : '左鍵點擊道路、建築或公共設施拆除 · 右鍵旋轉 · ESC 結束操作';

  return (
    <>
      {/* Subtle bottom-left controls hint */}
      <div className="pointer-events-none fixed bottom-4 left-4 z-20 hidden rounded-xl border border-stone-200/50 bg-stone-900/68 px-3 py-1.5 text-[11px] font-medium text-stone-200 shadow-md backdrop-blur-md lg:block">
        {controlsHint}
      </div>

      {/* Bottom-right Data Overlay Switcher */}
      <div className="pointer-events-auto fixed bottom-4 right-4 z-20 flex flex-col items-end gap-1.5">
        {overlayMode !== 'none' && (
          <div className="flex items-center gap-2 rounded-xl border border-stone-200/50 bg-stone-900/80 px-2.5 py-1 text-[10px] font-medium text-stone-200 shadow-md backdrop-blur-md">
            <span className="flex items-center gap-1">
              <span
                className={`h-2 w-2 rounded-full ${
                  overlayMode === 'land_value' ? 'bg-slate-400' : 'bg-rose-400'
                }`}
              />
              {overlayMode === 'traffic'
                ? '壅塞'
                : overlayMode === 'land_value'
                  ? '低地價'
                  : overlayMode === 'power'
                    ? '缺電'
                    : overlayMode === 'water'
                      ? '缺水'
                      : '未覆蓋'}
            </span>
            <span className="flex items-center gap-1">
              <span
                className={`h-2 w-2 rounded-full ${
                  overlayMode === 'land_value' || overlayMode === 'water'
                    ? 'bg-sky-400'
                    : 'bg-amber-400'
                }`}
              />
              {overlayMode === 'traffic'
                ? '車多'
                : overlayMode === 'land_value'
                  ? '普通'
                  : overlayMode === 'power'
                    ? '緊繃'
                    : overlayMode === 'water'
                      ? '正常'
                      : '部分'}
            </span>
            <span className="flex items-center gap-1">
              <span
                className={`h-2 w-2 rounded-full ${
                  overlayMode === 'water' ? 'bg-cyan-300' : 'bg-emerald-400'
                }`}
              />
              {overlayMode === 'traffic'
                ? '順暢'
                : overlayMode === 'land_value'
                  ? '高地價'
                  : overlayMode === 'power'
                    ? '充足'
                    : overlayMode === 'water'
                      ? '充足'
                      : '良好'}
            </span>
          </div>
        )}

        <div className="flex items-center gap-1 rounded-2xl border border-stone-200/70 bg-stone-900/80 p-1 text-stone-200 shadow-xl backdrop-blur-md">
          <Layers className="ml-1.5 mr-0.5 h-3.5 w-3.5 text-stone-400" />
          {OVERLAY_MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setOverlayMode(m.id)}
              className={`rounded-xl px-2.5 py-1.5 text-[11px] font-semibold transition ${
                overlayMode === m.id
                  ? 'bg-sky-400 text-stone-950 shadow-sm'
                  : 'text-stone-300 hover:bg-stone-800 hover:text-white'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>

      {/* Bottom-center tool dock + contextual sub-bar */}
      <nav className="pointer-events-none fixed inset-x-0 bottom-4 z-20 flex flex-col items-center gap-2 px-4">
        {(isRoadTransitCat ||
          isZoneCat ||
          isUtilityCat ||
          isCivicCat ||
          isTerraformCat ||
          (activeTool === 'bulldoze' && toolStatus)) && (
          <div className="pointer-events-auto flex max-w-[92vw] flex-wrap items-center justify-center gap-2 rounded-xl border border-stone-200/60 bg-stone-900/88 px-2.5 py-1.5 text-xs text-stone-100 shadow-lg backdrop-blur-md">
            {isRoadTransitCat && (
              <>
                <div className="flex flex-wrap items-center gap-1 border-r border-stone-600/70 pr-2">
                  {ROAD_TRANSIT_TOOLS.map((item) => {
                    const Icon = item.icon;
                    const active = activeTool === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setActiveTool(item.id)}
                        className={`flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold transition ${
                          active ? item.accent : 'text-stone-300 hover:bg-stone-800 hover:text-white'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                        <span>{item.label}</span>
                        <span className="font-mono text-[10px] opacity-75">{item.sub}</span>
                      </button>
                    );
                  })}
                </div>

                {isRoadLineTool && (
                  <div className="flex items-center gap-1 border-r border-stone-600/70 pr-2">
                    <button
                      type="button"
                      onClick={() => setRoadDrawMode('straight')}
                      className={`flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold transition ${
                        roadDrawMode === 'straight'
                          ? 'bg-amber-400 text-stone-950'
                          : 'text-stone-300 hover:bg-stone-800 hover:text-white'
                      }`}
                    >
                      <Minus className="h-3.5 w-3.5" />
                      <span>直線</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setRoadDrawMode('curve')}
                      className={`flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold transition ${
                        roadDrawMode === 'curve'
                          ? 'bg-amber-400 text-stone-950'
                          : 'text-stone-300 hover:bg-stone-800 hover:text-white'
                      }`}
                    >
                      <Spline className="h-3.5 w-3.5" />
                      <span>曲線</span>
                    </button>
                    <span className="ml-0.5 rounded bg-stone-800 px-1.5 py-0.5 font-mono text-[10px] text-stone-400">
                      C
                    </span>
                  </div>
                )}
              </>
            )}

            {isZoneCat && (
              <>
                <div className="flex items-center gap-1 border-r border-stone-600/70 pr-2">
                  {ZONE_TOOLS.map((item) => {
                    const Icon = item.icon;
                    const active = activeTool === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setActiveTool(item.id)}
                        className={`flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold transition ${
                          active ? item.accent : 'text-stone-300 hover:bg-stone-800 hover:text-white'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-1 border-r border-stone-600/70 pr-2">
                  <button
                    type="button"
                    onClick={() => setZoneBrushMode('paint')}
                    className={`flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold transition ${
                      zoneBrushMode === 'paint'
                        ? 'bg-emerald-400 text-stone-950'
                        : 'text-stone-300 hover:bg-stone-800 hover:text-white'
                    }`}
                  >
                    <Paintbrush className="h-3.5 w-3.5" />
                    <span>塗刷</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setZoneBrushMode('unzone')}
                    className={`flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold transition ${
                      zoneBrushMode === 'unzone'
                        ? 'bg-rose-400 text-stone-950'
                        : 'text-stone-300 hover:bg-stone-800 hover:text-white'
                    }`}
                  >
                    <Eraser className="h-3.5 w-3.5" />
                    <span>清除</span>
                  </button>
                  <span className="ml-0.5 rounded bg-stone-800 px-1.5 py-0.5 font-mono text-[10px] text-stone-400">
                    X
                  </span>
                </div>

                <div className="flex items-center gap-1 border-r border-stone-600/70 pr-2">
                  {BRUSH_SIZES.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setZoneBrushSize(s.id)}
                      className={`rounded-md px-2 py-0.5 text-[11px] font-semibold transition ${
                        zoneBrushSize === s.id
                          ? 'bg-stone-200 text-stone-950'
                          : 'text-stone-300 hover:bg-stone-800 hover:text-white'
                      }`}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              </>
            )}

            {isUtilityCat && (
              <div className="flex flex-wrap items-center gap-1 border-r border-stone-600/70 pr-2">
                {UTILITY_POWER_TOOLS.map((item) => {
                  const Icon = item.icon;
                  const spec = SERVICE_SPECS[item.specKey];
                  const active = activeTool === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setActiveTool(item.id)}
                      title={`${spec.label} ($${spec.cost.toLocaleString()})`}
                      className={`flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold transition ${
                        active ? item.accent : 'text-stone-300 hover:bg-stone-800 hover:text-white'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      <span>{spec.label}</span>
                      <span className="font-mono text-[10px] opacity-80">
                        ${(spec.cost / 1000).toFixed(1)}k
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {isCivicCat && (
              <div className="flex flex-wrap items-center gap-1 border-r border-stone-600/70 pr-2">
                {CIVIC_TOOLS.map((item) => {
                  const Icon = item.icon;
                  const spec = SERVICE_SPECS[item.specKey];
                  const active = activeTool === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setActiveTool(item.id)}
                      title={`${spec.label} ($${spec.cost.toLocaleString()})`}
                      className={`flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold transition ${
                        active ? item.accent : 'text-stone-300 hover:bg-stone-800 hover:text-white'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      <span>{spec.label}</span>
                      <span className="font-mono text-[10px] opacity-80">
                        ${(spec.cost / 1000).toFixed(1)}k
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {isTerraformCat && (
              <>
                <div className="flex flex-wrap items-center gap-1 border-r border-stone-600/70 pr-2">
                  {TERRAFORM_TOOLS.map((item) => {
                    const Icon = item.icon;
                    const active = activeTool === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setActiveTool(item.id)}
                        className={`flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold transition ${
                          active ? item.accent : 'text-stone-300 hover:bg-stone-800 hover:text-white'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-1 border-r border-stone-600/70 pr-2">
                  {BRUSH_SIZES.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setTerraformBrushSize(s.id as TerraformBrushSize)}
                      className={`rounded-md px-2 py-0.5 text-[11px] font-semibold transition ${
                        terraformBrushSize === s.id
                          ? 'bg-stone-200 text-stone-950'
                          : 'text-stone-300 hover:bg-stone-800 hover:text-white'
                      }`}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              </>
            )}

            {toolStatus && (
              <div
                className={`flex items-center gap-2 text-[11px] font-medium ${
                  toolStatus.valid === false ? 'text-rose-300' : 'text-stone-200'
                }`}
              >
                <span>{toolStatus.hint}</span>
                {toolStatus.snapKind === 'node' && (
                  <span className="rounded bg-amber-400/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                    已吸附節點
                  </span>
                )}
                {toolStatus.snapKind === 'segment' && (
                  <span className="rounded bg-sky-400/20 px-1.5 py-0.5 text-[10px] font-semibold text-sky-300">
                    已吸附路口
                  </span>
                )}
              </div>
            )}
          </div>
        )}

        <div className="pointer-events-auto flex items-center gap-1.5 rounded-2xl border border-stone-200/70 bg-stone-900/80 p-1.5 shadow-xl backdrop-blur-md">
          <button
            type="button"
            onClick={() => setActiveTool('select')}
            className={`group relative flex flex-col items-center gap-1 rounded-xl px-3 py-2 text-[11px] font-semibold transition ${
              activeTool === 'select'
                ? 'bg-amber-400 text-stone-950 shadow-sm'
                : 'text-stone-200 hover:bg-stone-800 hover:text-white'
            }`}
          >
            <MousePointer2 className="h-4 w-4" />
            <span>檢視</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTool(isRoadTransitCat ? activeTool : 'road_2lane')}
            className={`group relative flex flex-col items-center gap-1 rounded-xl px-3 py-2 text-[11px] font-semibold transition ${
              isRoadTransitCat
                ? 'bg-slate-200 text-stone-950 shadow-sm'
                : 'text-stone-200 hover:bg-stone-800 hover:text-white'
            }`}
          >
            <Route className="h-4 w-4" />
            <span>道路交通</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTool(isZoneCat ? activeTool : 'zone_r')}
            className={`group relative flex flex-col items-center gap-1 rounded-xl px-3 py-2 text-[11px] font-semibold transition ${
              isZoneCat
                ? 'bg-emerald-400 text-stone-950 shadow-sm'
                : 'text-stone-200 hover:bg-stone-800 hover:text-white'
            }`}
          >
            <Home className="h-4 w-4" />
            <span>分區</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTool(isUtilityCat ? activeTool : 'service_power')}
            className={`group relative flex flex-col items-center gap-1 rounded-xl px-3 py-2 text-[11px] font-semibold transition ${
              isUtilityCat
                ? 'bg-amber-400 text-stone-950 shadow-sm'
                : 'text-stone-200 hover:bg-stone-800 hover:text-white'
            }`}
          >
            <Zap className="h-4 w-4" />
            <span>水電環保</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTool(isCivicCat ? activeTool : 'service_park')}
            className={`group relative flex flex-col items-center gap-1 rounded-xl px-3 py-2 text-[11px] font-semibold transition ${
              isCivicCat
                ? 'bg-teal-400 text-stone-950 shadow-sm'
                : 'text-stone-200 hover:bg-stone-800 hover:text-white'
            }`}
          >
            <Landmark className="h-4 w-4" />
            <span>公共設施</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTool(isTerraformCat ? activeTool : 'terraform_raise')}
            className={`group relative flex flex-col items-center gap-1 rounded-xl px-3 py-2 text-[11px] font-semibold transition ${
              isTerraformCat
                ? 'bg-violet-400 text-stone-950 shadow-sm'
                : 'text-stone-200 hover:bg-stone-800 hover:text-white'
            }`}
          >
            <Mountain className="h-4 w-4" />
            <span>地形改造</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTool('bulldoze')}
            className={`group relative flex flex-col items-center gap-1 rounded-xl px-3 py-2 text-[11px] font-semibold transition ${
              activeTool === 'bulldoze'
                ? 'bg-rose-400 text-stone-950 shadow-sm'
                : 'text-stone-200 hover:bg-stone-800 hover:text-white'
            }`}
          >
            <Hammer className="h-4 w-4" />
            <span>拆除</span>
          </button>
        </div>
      </nav>
    </>
  );
}
