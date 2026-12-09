import {
  Building2,
  CableCar,
  Car,
  Droplets,
  Eye,
  Gauge,
  Hammer,
  Landmark,
  Navigation,
  Plane,
  Radio,
  RefreshCw,
  Ship,
  Trash2,
  Users,
  Wallet,
  X,
  Zap,
} from 'lucide-react';
import { useHudStore } from './store';

export function InspectorPanel() {
  const inspector = useHudStore((s) => s.inspector);
  const clearSelection = useHudStore((s) => s.clearSelection);
  const toggleFollowCamera = useHudStore((s) => s.toggleFollowCamera);
  const cycleSelectedBuildingVariant = useHudStore((s) => s.cycleSelectedBuildingVariant);
  const demolishSelectedBuilding = useHudStore((s) => s.demolishSelectedBuilding);
  const demolishSelectedService = useHudStore((s) => s.demolishSelectedService);

  if (!inspector) return null;

  return (
    <aside className="pointer-events-auto fixed right-3.5 top-20 z-20 w-64 rounded-2xl border border-stone-200/70 bg-stone-900/84 p-3.5 text-stone-100 shadow-xl backdrop-blur-md">
      <div className="mb-2.5 flex items-start justify-between gap-2 border-b border-stone-700/70 pb-2">
        <div className="flex items-center gap-2">
          {inspector.kind === 'vehicle' ? (
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-400/20 text-amber-300">
              <Car className="h-4 w-4" />
            </div>
          ) : inspector.kind === 'boat' ? (
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-cyan-400/20 text-cyan-300">
              <Ship className="h-4 w-4" />
            </div>
          ) : inspector.kind === 'aircraft' ? (
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-400/20 text-indigo-300">
              <Plane className="h-4 w-4" />
            </div>
          ) : inspector.kind === 'cable_car' ? (
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-rose-400/20 text-rose-300">
              <CableCar className="h-4 w-4" />
            </div>
          ) : inspector.kind === 'service' ? (
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-teal-400/20 text-teal-300">
              <Landmark className="h-4 w-4" />
            </div>
          ) : (
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-400/20 text-emerald-300">
              <Building2 className="h-4 w-4" />
            </div>
          )}
          <div>
            <div className="text-xs font-semibold text-white">
              {inspector.kind === 'vehicle'
                ? inspector.vehicleLabel
                : inspector.kind === 'boat'
                  ? inspector.boatLabel
                  : inspector.kind === 'aircraft'
                    ? inspector.aircraftLabel
                    : inspector.kind === 'cable_car'
                      ? '高空觀光纜車'
                      : inspector.kind === 'service'
                        ? inspector.label
                        : inspector.zoneLabel}
            </div>
            <div className="text-[11px] text-stone-300">
              {inspector.kind === 'vehicle'
                ? inspector.purposeLabel
                : inspector.kind === 'boat'
                  ? '水域航運船隻'
                  : inspector.kind === 'aircraft'
                    ? inspector.missionLabel
                    : inspector.kind === 'cable_car'
                      ? inspector.routeLabel
                      : inspector.kind === 'service'
                        ? '城市公共設施'
                        : `Lv.${inspector.level} · ${inspector.styleName}`}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={clearSelection}
          title="關閉檢視"
          className="rounded-lg p-1 text-stone-400 transition hover:bg-stone-800 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {inspector.kind === 'vehicle' ? (
        <div className="space-y-2.5 text-xs">
          <div className="flex items-center justify-between text-stone-300">
            <span className="flex items-center gap-1.5">
              <Gauge className="h-3.5 w-3.5 text-sky-300" />
              即時車速
            </span>
            <span className="font-mono font-semibold tabular-nums text-white">
              {inspector.speedKmh} km/h
            </span>
          </div>

          <div className="flex items-center justify-between text-stone-300">
            <span className="flex items-center gap-1.5">
              <Navigation className="h-3.5 w-3.5 text-emerald-300" />
              行駛狀態
            </span>
            <span className="rounded-md bg-stone-800 px-2 py-0.5 text-[11px] font-medium text-amber-200">
              {inspector.stateLabel}
            </span>
          </div>

          <button
            type="button"
            onClick={toggleFollowCamera}
            className={`mt-1 flex w-full items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition ${
              inspector.following
                ? 'bg-amber-400 text-stone-950 shadow-sm'
                : 'bg-stone-800 text-stone-100 hover:bg-stone-700'
            }`}
          >
            <Eye className="h-3.5 w-3.5" />
            <span>{inspector.following ? '停止跟隨鏡頭' : '鏡頭跟隨車輛'}</span>
          </button>
        </div>
      ) : inspector.kind === 'boat' ? (
        <div className="space-y-2.5 text-xs">
          <div className="flex items-center justify-between text-stone-300">
            <span className="flex items-center gap-1.5">
              <Gauge className="h-3.5 w-3.5 text-sky-300" />
              航行速度
            </span>
            <span className="font-mono font-semibold tabular-nums text-white">
              {inspector.speedKnots} 節
            </span>
          </div>

          {inspector.capacity > 0 && (
            <div className="flex items-center justify-between text-stone-300">
              <span className="flex items-center gap-1.5">
                <Users className="h-3.5 w-3.5 text-emerald-300" />
                載客人數
              </span>
              <span className="font-mono font-semibold tabular-nums text-white">
                {inspector.passengers} / {inspector.capacity}
              </span>
            </div>
          )}

          <div className="flex items-center justify-between text-stone-300">
            <span className="flex items-center gap-1.5">
              <Navigation className="h-3.5 w-3.5 text-cyan-300" />
              航行狀態
            </span>
            <span className="rounded-md bg-stone-800 px-2 py-0.5 text-[11px] font-medium text-cyan-200">
              {inspector.stateLabel}
            </span>
          </div>

          {inspector.routeLabel && (
            <div className="flex items-center justify-between text-stone-300">
              <span>定期航線</span>
              <span className="font-medium text-amber-200">{inspector.routeLabel}</span>
            </div>
          )}

          {inspector.completedTrips !== undefined && (
            <div className="flex items-center justify-between text-stone-300">
              <span>完成靠泊航次</span>
              <span className="font-mono font-semibold tabular-nums text-white">
                {inspector.completedTrips} 趟
              </span>
            </div>
          )}

          <button
            type="button"
            onClick={toggleFollowCamera}
            className={`mt-1 flex w-full items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition ${
              inspector.following
                ? 'bg-amber-400 text-stone-950 shadow-sm'
                : 'bg-stone-800 text-stone-100 hover:bg-stone-700'
            }`}
          >
            <Eye className="h-3.5 w-3.5" />
            <span>{inspector.following ? '停止跟隨鏡頭' : '鏡頭跟隨船隻'}</span>
          </button>
        </div>
      ) : inspector.kind === 'aircraft' ? (
        <div className="space-y-2.5 text-xs">
          <div className="flex items-center justify-between text-stone-300">
            <span className="flex items-center gap-1.5">
              <Gauge className="h-3.5 w-3.5 text-sky-300" />
              巡航速度 / 高度
            </span>
            <span className="font-mono font-semibold tabular-nums text-white">
              {inspector.speedKmh} km/h · {inspector.altitudeM}m
            </span>
          </div>

          <div className="flex items-center justify-between text-stone-300">
            <span className="flex items-center gap-1.5">
              <Users className="h-3.5 w-3.5 text-emerald-300" />
              機上乘員
            </span>
            <span className="font-mono font-semibold tabular-nums text-white">
              {inspector.passengers} / {inspector.capacity}
            </span>
          </div>

          <div className="flex items-center justify-between text-stone-300">
            <span className="flex items-center gap-1.5">
              <Navigation className="h-3.5 w-3.5 text-indigo-300" />
              飛行狀態
            </span>
            <span className="rounded-md bg-stone-800 px-2 py-0.5 text-[11px] font-medium text-indigo-200">
              {inspector.phaseLabel}
            </span>
          </div>

          <button
            type="button"
            onClick={toggleFollowCamera}
            className={`mt-1 flex w-full items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition ${
              inspector.following
                ? 'bg-amber-400 text-stone-950 shadow-sm'
                : 'bg-stone-800 text-stone-100 hover:bg-stone-700'
            }`}
          >
            <Eye className="h-3.5 w-3.5" />
            <span>{inspector.following ? '停止跟隨鏡頭' : '鏡頭跟隨飛行器'}</span>
          </button>
        </div>
      ) : inspector.kind === 'cable_car' ? (
        <div className="space-y-2.5 text-xs">
          <div className="flex items-center justify-between text-stone-300">
            <span className="flex items-center gap-1.5">
              <Gauge className="h-3.5 w-3.5 text-sky-300" />
              運行速度 / 離地高度
            </span>
            <span className="font-mono font-semibold tabular-nums text-white">
              {inspector.speedKmh} km/h · {inspector.altitudeM}m
            </span>
          </div>

          <div className="flex items-center justify-between text-stone-300">
            <span className="flex items-center gap-1.5">
              <Users className="h-3.5 w-3.5 text-emerald-300" />
              車廂載客
            </span>
            <span className="font-mono font-semibold tabular-nums text-white">
              {inspector.passengers} / {inspector.capacity}
            </span>
          </div>

          <div className="flex items-center justify-between text-stone-300">
            <span>完成營運班次</span>
            <span className="font-mono font-semibold tabular-nums text-amber-200">
              {inspector.completedTrips} 趟
            </span>
          </div>

          <button
            type="button"
            onClick={toggleFollowCamera}
            className={`mt-1 flex w-full items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition ${
              inspector.following
                ? 'bg-amber-400 text-stone-950 shadow-sm'
                : 'bg-stone-800 text-stone-100 hover:bg-stone-700'
            }`}
          >
            <Eye className="h-3.5 w-3.5" />
            <span>{inspector.following ? '停止跟隨鏡頭' : '鏡頭跟隨纜車'}</span>
          </button>
        </div>
      ) : inspector.kind === 'service' ? (
        <div className="space-y-2.5 text-xs">
          <div className="flex items-center justify-between text-stone-300">
            <span className="flex items-center gap-1.5">
              <Wallet className="h-3.5 w-3.5 text-rose-300" />
              每週維護費
            </span>
            <span className="font-mono font-semibold tabular-nums text-white">
              ${inspector.upkeep}/週
            </span>
          </div>

          {inspector.pierLabel && (
            <>
              <div className="flex items-center justify-between text-stone-300">
                <span>碼頭編號</span>
                <span className="font-semibold text-cyan-200">{inspector.pierLabel}</span>
              </div>
              <div className="flex items-center justify-between text-stone-300">
                <span>候船旅客</span>
                <span className="font-mono font-semibold tabular-nums text-amber-200">
                  {inspector.waitingPassengers ?? 0} 人
                </span>
              </div>
              <div className="flex items-center justify-between text-stone-300">
                <span>累計疏運人次</span>
                <span className="font-mono font-semibold tabular-nums text-emerald-300">
                  {(inspector.servedPassengers ?? 0).toLocaleString()} 人
                </span>
              </div>
            </>
          )}

          {inspector.cableLabel && (
            <>
              <div className="flex items-center justify-between text-stone-300">
                <span>纜車站編號</span>
                <span className="font-semibold text-rose-200">{inspector.cableLabel}</span>
              </div>
              <div className="flex items-center justify-between text-stone-300">
                <span>連接纜索線</span>
                <span className="font-mono font-semibold tabular-nums text-amber-200">
                  {inspector.cableLines ?? 0} 條
                </span>
              </div>
              <div className="flex items-center justify-between text-stone-300">
                <span>累計載客人次</span>
                <span className="font-mono font-semibold tabular-nums text-emerald-300">
                  {(inspector.cableServed ?? 0).toLocaleString()} 人
                </span>
              </div>
            </>
          )}

          {inspector.powerOutput > 0 && (
            <div className="flex items-center justify-between text-stone-300">
              <span className="flex items-center gap-1.5">
                <Zap className="h-3.5 w-3.5 text-amber-300" />
                供電量
              </span>
              <span className="font-mono font-semibold tabular-nums text-amber-200">
                +{inspector.powerOutput} MW
              </span>
            </div>
          )}

          {inspector.waterOutput > 0 && (
            <div className="flex items-center justify-between text-stone-300">
              <span className="flex items-center gap-1.5">
                <Droplets className="h-3.5 w-3.5 text-sky-300" />
                供水量
              </span>
              <span className="font-mono font-semibold tabular-nums text-sky-200">
                +{inspector.waterOutput} kL
              </span>
            </div>
          )}

          {inspector.wasteOutput > 0 && (
            <div className="flex items-center justify-between text-stone-300">
              <span className="flex items-center gap-1.5">
                <Trash2 className="h-3.5 w-3.5 text-teal-300" />
                垃圾處理量
              </span>
              <span className="font-mono font-semibold tabular-nums text-teal-200">
                +{inspector.wasteOutput} t
              </span>
            </div>
          )}

          {inspector.coverageRadius > 0 && (
            <div className="flex items-center justify-between text-stone-300">
              <span className="flex items-center gap-1.5">
                <Radio className="h-3.5 w-3.5 text-teal-300" />
                路網服務半徑
              </span>
              <span className="font-mono font-semibold tabular-nums text-white">
                {inspector.coverageRadius}m
              </span>
            </div>
          )}

          <button
            type="button"
            onClick={demolishSelectedService}
            className="mt-1 flex w-full items-center justify-center gap-1.5 rounded-xl bg-rose-500/20 px-3 py-2 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/35 hover:text-white"
          >
            <Hammer className="h-3.5 w-3.5" />
            <span>拆除設施（退還 ${inspector.refund.toLocaleString()}）</span>
          </button>
        </div>
      ) : (
        <div className="space-y-2.5 text-xs">
          <div className="flex items-center justify-between text-stone-300">
            <span className="flex items-center gap-1.5">
              <Users className="h-3.5 w-3.5 text-emerald-300" />
              {inspector.residents > 0 ? '居住市民' : '提供職位'}
            </span>
            <span className="font-mono font-semibold tabular-nums text-white">
              {inspector.residents > 0 ? `${inspector.residents} 人` : `${inspector.jobs} 職缺`}
            </span>
          </div>

          <div className="flex items-center justify-between text-stone-300">
            <span className="flex items-center gap-1.5">
              <Zap className={`h-3.5 w-3.5 ${inspector.hasPower ? 'text-amber-300' : 'text-rose-400'}`} />
              供電狀態
            </span>
            <span
              className={`rounded-md px-2 py-0.5 text-[11px] font-medium ${
                inspector.hasPower
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'bg-rose-500/25 text-rose-200'
              }`}
            >
              {inspector.hasPower
                ? '正常供電'
                : inspector.powerReason === 'no_coverage'
                  ? '缺電（未達電網）'
                  : '缺電（電力超載）'}
            </span>
          </div>

          <div className="flex items-center justify-between text-stone-300">
            <span className="flex items-center gap-1.5">
              <Droplets className={`h-3.5 w-3.5 ${inspector.hasWater ? 'text-sky-300' : 'text-rose-400'}`} />
              供水狀態
            </span>
            <span
              className={`rounded-md px-2 py-0.5 text-[11px] font-medium ${
                inspector.hasWater
                  ? 'bg-sky-500/20 text-sky-300'
                  : 'bg-rose-500/25 text-rose-200'
              }`}
            >
              {inspector.hasWater
                ? '正常供水'
                : inspector.waterReason === 'no_coverage'
                  ? '缺水（未達水網）'
                  : '缺水（供水不足）'}
            </span>
          </div>

          <button
            type="button"
            onClick={cycleSelectedBuildingVariant}
            className="mt-1 flex w-full items-center justify-center gap-1.5 rounded-xl bg-amber-400/20 px-3 py-2 text-xs font-semibold text-amber-200 transition hover:bg-amber-400/35 hover:text-white"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>更換建築造型</span>
          </button>

          <button
            type="button"
            onClick={demolishSelectedBuilding}
            className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-rose-500/20 px-3 py-2 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/35 hover:text-white"
          >
            <Hammer className="h-3.5 w-3.5" />
            <span>拆除建築</span>
          </button>
        </div>
      )}
    </aside>
  );
}
