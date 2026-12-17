import { useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CableCar,
  Car,
  Droplets,
  Eye,
  Gauge,
  Hammer,
  Landmark,
  Minus,
  MountainSnow,
  Navigation,
  Plane,
  Plus,
  Radio,
  RefreshCw,
  Route,
  Ship,
  Trash2,
  Users,
  Wallet,
  X,
  Zap,
} from 'lucide-react';
import { RoadControls } from './RoadControls';
import { BRIDGE_STYLES, BRIDGE_STYLE_LABELS, BRIDGE_STYLE_SPECS } from '../sim/road/RoadTypes';
import { DOME_EVENT_LABELS, type DomeEventKind } from '../sim/services/ServiceTypes';
import { useHudStore } from './store';

export function InspectorPanel() {
  const engine = useHudStore(s => s.engine);
  const [reply, setReply] = useState<{ id: string; message: string; ok: boolean }>();
  const inspector = useHudStore((s) => s.inspector);
  const clearSelection = useHudStore((s) => s.clearSelection);
  const toggleFollowCamera = useHudStore((s) => s.toggleFollowCamera);
  const followVehicleById = useHudStore((s) => s.followVehicleById);
  const selectIncident = useHudStore((s) => s.selectIncident);
  const focusCameraAt = useHudStore((s) => s.focusCameraAt);
  const cycleSelectedBuildingVariant = useHudStore((s) => s.cycleSelectedBuildingVariant);
  const demolishSelectedBuilding = useHudStore((s) => s.demolishSelectedBuilding);
  const demolishSelectedService = useHudStore((s) => s.demolishSelectedService);
  const setSelectedDomeEvent = useHudStore((s) => s.setSelectedDomeEvent);
  const commandEmergencyUnitToIncident = useHudStore((s) => s.commandEmergencyUnitToIncident);
  const commandSelectedVehicleToIncident = useHudStore((s) => s.commandSelectedVehicleToIncident);
  const toggleManualVehicleCommand = useHudStore((s) => s.toggleManualVehicleCommand);
  const setSelectedBridgeHeight = useHudStore((s) => s.setSelectedBridgeHeight);
  const setSelectedBridgeStyle = useHudStore((s) => s.setSelectedBridgeStyle);
  const smoothSelectedRoadJunctions = useHudStore((s) => s.smoothSelectedRoadJunctions);
  const demolishSelectedRoad = useHudStore((s) => s.demolishSelectedRoad);

  if (!inspector) return null;

  return (
    <aside className="pointer-events-auto min-h-0 w-64 overflow-y-auto rounded-2xl border border-stone-200/70 bg-stone-900/84 p-3.5 text-stone-100 shadow-xl backdrop-blur-md">
      <div className="mb-2.5 flex items-start justify-between gap-2 border-b border-stone-700/70 pb-2">
        <div className="flex items-center gap-2">
          {inspector.kind === 'disaster' ? (
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-rose-600/35 text-amber-300">
              <AlertTriangle className="h-4 w-4" />
            </div>
          ) : inspector.kind === 'incident' ? (
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-rose-500/25 text-rose-300">
              <AlertTriangle className="h-4 w-4" />
            </div>
          ) : inspector.kind === 'vehicle' ? (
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
          ) : inspector.kind === 'road' ? (
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-cyan-400/20 text-cyan-300">
              {inspector.isTunnel ? (
                <MountainSnow className="h-4 w-4" />
              ) : (
                <Route className="h-4 w-4" />
              )}
            </div>
          ) : (
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-400/20 text-emerald-300">
              <Building2 className="h-4 w-4" />
            </div>
          )}
          <div>
            <div className="text-xs font-semibold text-white">
              {inspector.kind === 'disaster'
                ? inspector.label
                : inspector.kind === 'incident'
                  ? inspector.label
                : inspector.kind === 'vehicle'
                  ? inspector.vehicleLabel
                : inspector.kind === 'boat'
                  ? inspector.boatLabel
                  : inspector.kind === 'aircraft'
                    ? inspector.aircraftLabel
                    : inspector.kind === 'cable_car'
                      ? '高空觀光纜車'
                      : inspector.kind === 'service'
                        ? inspector.label
                        : inspector.kind === 'road'
                          ? inspector.roadLabel
                          : inspector.zoneLabel}
            </div>
            <div className="text-[11px] text-stone-300">
              {inspector.kind === 'disaster'
                ? inspector.statusLabel
                : inspector.kind === 'incident'
                  ? inspector.statusLabel
                : inspector.kind === 'vehicle'
                  ? inspector.purposeLabel
                : inspector.kind === 'boat'
                  ? '水域航運船隻'
                  : inspector.kind === 'aircraft'
                    ? inspector.missionLabel
                    : inspector.kind === 'cable_car'
                      ? inspector.routeLabel
                      : inspector.kind === 'service'
                        ? '城市公共設施'
                        : inspector.kind === 'road'
                          ? inspector.isMountainTunnel
                            ? '貫山隧道路段'
                            : inspector.isTunnel
                              ? '地下隧道路段'
                              : inspector.isBridge
                                ? '跨水 / 谷地橋梁'
                                : '道路路段'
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

      {inspector.kind === 'disaster' ? (
        <div className="space-y-2.5 text-xs">
          <div>
            <div className="mb-1 flex items-center justify-between text-[11px] text-stone-300">
              <span>災害進度（剩餘 {inspector.remainingSeconds} 秒）</span>
              <span className="font-mono font-semibold tabular-nums text-rose-300">
                強度 {inspector.intensityPercent}%
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-stone-800">
              <div
                className="h-full rounded-full bg-gradient-to-r from-rose-500 via-amber-400 to-emerald-400 transition-all duration-300"
                style={{ width: `${inspector.progressPercent}%` }}
              />
            </div>
          </div>

          <div className="rounded-xl border border-rose-400/25 bg-rose-950/35 p-2 text-[11px] leading-relaxed text-stone-100">
            <div>{inspector.description}</div>
            <div className="mt-1 text-[10px] text-amber-200/90">{inspector.guidance}</div>
          </div>

          {inspector.disasterKind === 'volcano_eruption' && (
            <div className="space-y-1 rounded-xl border border-orange-400/30 bg-orange-950/30 p-2 text-[11px]">
              <div className="flex items-center justify-between text-orange-200">
                <span>活躍熔岩流</span>
                <span className="font-mono font-semibold tabular-nums">
                  {inspector.lavaStreamCount} 條
                </span>
              </div>
              <div className="flex items-center justify-between text-stone-300">
                <span>損毀建築 / 設施 / 道路</span>
                <span className="font-mono tabular-nums text-rose-300">
                  {inspector.destroyedBuildings} / {inspector.destroyedServices} / {inspector.destroyedRoads}
                </span>
              </div>
              <div className="flex items-center justify-between text-stone-300">
                <span>受災車輛 / 市民</span>
                <span className="font-mono tabular-nums text-rose-300">
                  {inspector.destroyedVehicles} 輛 / {inspector.destroyedPeople} 人
                </span>
              </div>
            </div>
          )}

          {inspector.disasterKind === 'typhoon' && (
            <div className="space-y-1 rounded-xl border border-sky-400/30 bg-sky-950/30 p-2 text-[11px]">
              <div className="flex items-center justify-between text-sky-200">
                <span>積水受阻道路</span>
                <span className="font-mono font-semibold tabular-nums">
                  {inspector.floodedRoadCount} 條
                </span>
              </div>
              <div className="flex items-center justify-between text-stone-300">
                <span>積水地下隧道</span>
                <span className="font-mono font-semibold tabular-nums text-amber-300">
                  {inspector.floodedTunnelCount} 條
                </span>
              </div>
            </div>
          )}

          {inspector.relatedIncidents.length > 0 && (
            <div className="space-y-1 rounded-xl border border-amber-400/25 bg-stone-800/70 p-2">
              <div className="text-[10px] font-semibold text-amber-300">
                衍生進行中事件（{inspector.relatedIncidents.length} 件）
              </div>
              <div className="max-h-24 space-y-1 overflow-y-auto">
                {inspector.relatedIncidents.map((inc) => (
                  <button
                    key={inc.id}
                    type="button"
                    onClick={() => selectIncident(inc.id)}
                    className="flex w-full items-center justify-between rounded-lg bg-stone-900/80 px-2 py-1 text-[11px] text-stone-100 transition hover:bg-stone-700"
                  >
                    <span className="truncate">{inc.label}</span>
                    <span className="text-[10px] text-amber-300">檢視 →</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={() => focusCameraAt(inspector.x, inspector.z)}
            className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-rose-500/30 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-rose-500/45"
          >
            <Navigation className="h-3.5 w-3.5 text-amber-300" />
            <span>聚焦災害現場</span>
          </button>
        </div>
      ) : inspector.kind === 'incident' ? (
        <div className="space-y-2.5 text-xs">
          <div>
            <div className="mb-1 flex items-center justify-between text-[11px] text-stone-300">
              <span>處理進度</span>
              <span className="font-mono font-semibold tabular-nums text-amber-300">
                {inspector.progressPercent}%
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-stone-800">
              <div
                className="h-full rounded-full bg-gradient-to-r from-amber-400 to-emerald-400 transition-all duration-300"
                style={{ width: `${inspector.progressPercent}%` }}
              />
            </div>
          </div>

          {inspector.support && <div className="rounded-xl bg-sky-950/50 p-2 text-sky-200">{inspector.support} · 救援完成後自動返航</div>}
          {!inspector.support && inspector.incidentKind === 'accident' && (
            <div className="space-y-2">
              <div className="rounded-xl border border-sky-400/25 bg-sky-950/35 p-2">
                <div className="mb-0.5 flex items-center justify-between text-[10px] font-semibold text-sky-300">
                  <span>警察局・交通指揮</span>
                  <span>{inspector.policeOnScene ? '已到場' : inspector.policeVehicleId ? '出勤中' : '待命'}</span>
                </div>
                <div className="text-[11px] text-stone-100">{inspector.policeStatus}</div>
                {inspector.policeVehicleId && (
                  <button
                    type="button"
                    onClick={() => followVehicleById(inspector.policeVehicleId!)}
                    className="mt-1.5 flex w-full items-center justify-center gap-1 rounded-lg bg-sky-500/20 px-2 py-1 text-[11px] font-semibold text-sky-200 transition hover:bg-sky-500/35"
                  >
                    <Eye className="h-3 w-3" />
                    <span>鏡頭跟隨警車</span>
                  </button>
                )}
                {!inspector.policeOnScene && (
                  <button
                    type="button"
                    onClick={() => commandEmergencyUnitToIncident(inspector.id, 'police_car')}
                    className="mt-1.5 flex w-full items-center justify-center gap-1 rounded-lg bg-sky-500/35 px-2 py-1 text-[11px] font-semibold text-white transition hover:bg-sky-500/55"
                  >
                    <Navigation className="h-3 w-3" />
                    <span>手動指揮警車前往現場</span>
                  </button>
                )}
              </div>

              <div className="rounded-xl border border-rose-400/25 bg-rose-950/35 p-2">
                <div className="mb-0.5 flex items-center justify-between text-[10px] font-semibold text-rose-300">
                  <span>救護車・傷患送醫</span>
                  <span>
                    {inspector.ambulancePhase === 'delivered'
                      ? '已送達'
                      : inspector.ambulancePhase === 'transporting'
                        ? '送醫中'
                        : inspector.ambulancePhase === 'loading'
                          ? '擔架搬運'
                          : inspector.ambulanceVehicleId
                            ? '出勤中'
                            : '待命'}
                  </span>
                </div>
                <div className="text-[11px] text-stone-100">{inspector.ambulanceStatus}</div>
                {inspector.ambulanceVehicleId && (
                  <button
                    type="button"
                    onClick={() => followVehicleById(inspector.ambulanceVehicleId!)}
                    className="mt-1.5 flex w-full items-center justify-center gap-1 rounded-lg bg-rose-500/20 px-2 py-1 text-[11px] font-semibold text-rose-200 transition hover:bg-rose-500/35"
                  >
                    <Eye className="h-3 w-3" />
                    <span>鏡頭跟隨救護車</span>
                  </button>
                )}
                {inspector.ambulancePhase !== 'loading' &&
                  inspector.ambulancePhase !== 'transporting' &&
                  inspector.ambulancePhase !== 'delivered' && (
                    <button
                      type="button"
                      onClick={() => commandEmergencyUnitToIncident(inspector.id, 'ambulance')}
                      className="mt-1.5 flex w-full items-center justify-center gap-1 rounded-lg bg-rose-500/35 px-2 py-1 text-[11px] font-semibold text-white transition hover:bg-rose-500/55"
                    >
                      <Navigation className="h-3 w-3" />
                      <span>手動指揮救護車前往現場</span>
                    </button>
                  )}
              </div>
            </div>
          )}

          {!inspector.support && inspector.incidentKind !== 'accident' && (
            <button
              type="button"
              onClick={() =>
                commandEmergencyUnitToIncident(
                  inspector.id,
                  inspector.incidentKind === 'fire' ? 'fire_truck' : 'police_car',
                )
              }
              className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-amber-500/30 px-3 py-1.5 text-xs font-semibold text-amber-100 transition hover:bg-amber-500/45"
            >
              <Navigation className="h-3.5 w-3.5" />
              <span>
                {inspector.incidentKind === 'fire'
                  ? '手動指揮消防車前往現場'
                  : '手動指揮警車前往現場'}
              </span>
            </button>
          )}

          <div className="flex items-center justify-between text-[11px] text-stone-400">
            <span>事故發生時間</span>
            <span className="font-mono tabular-nums text-stone-200">{inspector.ageSeconds} 秒</span>
          </div>

          <button
            type="button"
            onClick={() => focusCameraAt(inspector.x, inspector.z)}
            className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-stone-800 px-3 py-1.5 text-xs font-semibold text-stone-100 transition hover:bg-stone-700"
          >
            <Navigation className="h-3.5 w-3.5 text-amber-300" />
            <span>聚焦事故現場</span>
          </button>
        </div>
      ) : inspector.kind === 'vehicle' ? (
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
              <Navigation className="h-3.5 w-3.5 text-emerald-300" />
              行駛狀態
            </span>
            <span className="rounded-md bg-stone-800 px-2 py-0.5 text-[11px] font-medium text-amber-200">
              {inspector.stateLabel}
            </span>
          </div>

          {inspector.facility && (
            <div className="space-y-1.5 rounded-xl border border-teal-400/25 bg-teal-950/30 p-2 text-[11px]">
              <div className="font-semibold text-teal-200">
                {inspector.facility.parking ? '指定停車場' : '指揮返站'}
              </div>
              {!inspector.isEmergencyControllable && !inspector.maneuver && inspector.facility.sites.length > 0 && (
                <button type="button" onClick={toggleManualVehicleCommand}
                  className="w-full rounded-md bg-sky-600/40 py-1.5 hover:bg-sky-500/50">
                  {inspector.commandingDestination ? '取消地圖指定' : '在地圖上指定設施'}
                </button>
              )}
              {!inspector.facility.sites.length && <p>目前沒有可用的目的地，請先興建對應設施。</p>}
              <div className="max-h-40 space-y-1 overflow-y-auto">
                {inspector.facility.sites.map(site => (
                  <button key={site.id} type="button"
                    className="block w-full rounded-md bg-teal-700/40 px-2 py-1.5 text-left hover:bg-teal-600/60 disabled:opacity-60"
                    disabled={inspector.maneuver || site.free === 0 || inspector.facilityTarget === site.id}
                    onClick={() => {
                      const result = engine?.commandSelectedFacility(site.id);
                      if (result) setReply({ id: inspector.id, ...result });
                    }}>
                    {inspector.facilityTarget === site.id ? '前往中 · ' : inspector.facility?.parking ? '駛入' : '返回'}
                    {site.label} {site.id}
                    <span className="block text-[10px] text-stone-300">{site.home ? '原派出站 · ' : ''}{site.distance} m
                      {site.free !== undefined && ' · 剩餘 ' + site.free + ' 位'}</span>
                  </button>
                ))}
              </div>
              {reply?.id === inspector.id && <p role="status" className={reply.ok ? 'text-teal-200' : 'text-amber-300'}>{reply.message}</p>}
            </div>
          )}

          {inspector.isEmergencyControllable && (
            <div className="space-y-1.5 rounded-xl border border-sky-400/30 bg-sky-950/30 p-2">
              <div className="text-[10px] font-semibold text-sky-300">手動緊急指揮控制</div>
              <button
                type="button"
                onClick={toggleManualVehicleCommand}
                className={`flex w-full items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition ${
                  inspector.commandingDestination
                    ? 'bg-amber-400 text-stone-950 shadow-sm'
                    : 'bg-sky-500/30 text-white hover:bg-sky-500/45'
                }`}
              >
                <Navigation className="h-3.5 w-3.5" />
                <span>
                  {inspector.commandingDestination
                    ? '取消指定（請點選地圖目標）'
                    : '點選地圖指定據點或現場'}
                </span>
              </button>
              {inspector.activeIncidents.length > 0 && (
                <div className="space-y-1 pt-0.5">
                  {inspector.activeIncidents.map((inc) => (
                    <button
                      key={inc.id}
                      type="button"
                      onClick={() => commandSelectedVehicleToIncident(inc.id)}
                      className="flex w-full items-center justify-between gap-1 rounded-lg bg-rose-500/25 px-2 py-1 text-[11px] font-semibold text-rose-100 transition hover:bg-rose-500/40"
                    >
                      <span className="truncate">指揮前往：{inc.label}</span>
                      <AlertTriangle className="h-3 w-3 shrink-0 text-amber-300" />
                    </button>
                  ))}
                </div>
              )}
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
            <span
              className={`rounded-md px-2 py-0.5 text-[11px] font-medium ${
                inspector.blockedByBridge
                  ? 'bg-rose-500/25 text-rose-200 ring-1 ring-rose-400/50'
                  : 'bg-stone-800 text-cyan-200'
              }`}
            >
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

          {inspector.isDome && (
            <div className="rounded-xl border border-fuchsia-400/30 bg-fuchsia-950/30 p-2">
              <div className="mb-1 flex items-center justify-between text-[10px] font-semibold text-fuchsia-300">
                <span>巨蛋目前活動</span>
                <span className="text-amber-200">{inspector.domeEventLabel}</span>
              </div>
              {inspector.domeCrowdPhaseLabel && (
                <div className="mb-1.5 flex items-center justify-between text-[10px] text-stone-300">
                  <span>{inspector.domeCrowdPhaseLabel}</span>
                  <span className="font-mono font-semibold text-emerald-300">
                    {(inspector.domeAttendance ?? 0).toLocaleString()} 人
                  </span>
                </div>
              )}
              <div className="grid grid-cols-2 gap-1">
                {(
                  [
                    { id: 'concert', label: '演唱會' },
                    { id: 'baseball', label: '職棒賽' },
                    { id: 'esports', label: '電競大賽' },
                    { id: 'expo', label: '科技博覽' },
                    { id: 'none', label: '休館' },
                  ] as Array<{ id: DomeEventKind; label: string }>
                ).map((ev) => (
                  <button
                    key={ev.id}
                    type="button"
                    onClick={() => setSelectedDomeEvent(ev.id)}
                    title={DOME_EVENT_LABELS[ev.id]}
                    className={`rounded-lg px-2 py-1 text-[11px] font-semibold transition ${
                      inspector.domeEvent === ev.id
                        ? 'bg-fuchsia-400 text-stone-950 shadow-sm'
                        : 'bg-stone-800/90 text-stone-200 hover:bg-stone-700'
                    }`}
                  >
                    {ev.label}
                  </button>
                ))}
              </div>
            </div>
          )}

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

          {inspector.parkingCapacity !== undefined && (
            <div className="space-y-1 rounded-xl border border-sky-400/25 bg-sky-950/30 p-2 text-[11px]">
              <div className="flex items-center justify-between text-sky-200">
                <span>目前停放車輛</span>
                <span className="font-mono font-semibold tabular-nums">
                  {inspector.parkingOccupied ?? 0} / {inspector.parkingCapacity} 輛
                </span>
              </div>
              <div className="flex items-center justify-between text-stone-300">
                <span>累計進出場車次</span>
                <span className="font-mono font-semibold tabular-nums text-emerald-300">
                  {(inspector.parkingServed ?? 0).toLocaleString()} 輛次
                </span>
              </div>
            </div>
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

          {(inspector.waterStorage ?? 0) > 0 && (
            <div className="rounded-xl border border-sky-400/25 bg-sky-950/30 p-2 text-[11px]">
              <div className="flex items-center justify-between text-sky-200">
                <span>儲水配水容量</span>
                <span className="font-mono font-semibold tabular-nums">
                  {inspector.waterStorage} kL
                </span>
              </div>
              <div className="mt-0.5 text-[10px] text-stone-300">
                僅具儲水與配水功能，無法產水；需搭配海水淡化廠、地下水井或水分收集器。
              </div>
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
      ) : inspector.kind === 'road' ? (
        <div className="space-y-2.5 text-xs">
          <div className="flex items-center justify-between text-stone-300">
            <span>路段長度</span>
            <span className="font-mono font-semibold tabular-nums text-white">
              {inspector.lengthM}m
            </span>
          </div>

          <div className="flex items-center justify-between text-stone-300">
            <span>目前行駛車輛</span>
            <span className="font-mono font-semibold tabular-nums text-amber-200">
              {inspector.vehiclesInside} 輛
            </span>
          </div>

          <div className="flex items-center justify-between text-stone-300">
            <span className="flex items-center gap-1.5">
              <Droplets className={`h-3.5 w-3.5 ${inspector.flooded ? 'text-rose-400' : 'text-sky-300'}`} />
              積水 / 潮汐狀態
            </span>
            <span
              className={`rounded-md px-2 py-0.5 text-[11px] font-medium ${
                inspector.flooded
                  ? 'bg-rose-500/25 text-rose-200 ring-1 ring-rose-400/50'
                  : 'bg-emerald-500/20 text-emerald-300'
              }`}
            >
              {inspector.flooded
                ? inspector.floodReason === 'tide'
                  ? `漲潮淹沒 (${inspector.floodDepthCm}cm)`
                  : `積水阻斷 (${inspector.floodDepthCm}cm)`
                : '乾燥暢通'}
            </span>
          </div>

          {inspector.controls && <RoadControls key={inspector.id} data={inspector.controls} />}

          {inspector.isBridge && inspector.bridgeClearanceM !== null && (
            <div className="space-y-2 rounded-xl border border-stone-700/70 bg-stone-800/60 p-2.5">
              <div className="flex items-center justify-between">
                <span className="text-stone-300">橋下實際淨高</span>
                <span className="font-mono font-semibold text-cyan-200 tabular-nums">
                  {inspector.bridgeClearanceM.toFixed(1)}m (+{inspector.bridgeHeightOffset}m)
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setSelectedBridgeHeight(inspector.bridgeHeightOffset - 1)}
                  disabled={inspector.bridgeHeightOffset <= 0}
                  className="flex h-6 w-6 items-center justify-center rounded bg-stone-700 text-stone-200 transition hover:bg-stone-600 disabled:opacity-35"
                >
                  <Minus className="h-3.5 w-3.5" />
                </button>
                <input
                  type="range"
                  min={0}
                  max={10}
                  step={1}
                  value={inspector.bridgeHeightOffset}
                  onChange={(e) => setSelectedBridgeHeight(Number(e.target.value))}
                  aria-label="調整橋梁高度"
                  className="h-1.5 flex-1 cursor-pointer accent-amber-400"
                />
                <button
                  type="button"
                  onClick={() => setSelectedBridgeHeight(inspector.bridgeHeightOffset + 1)}
                  disabled={inspector.bridgeHeightOffset >= 10}
                  className="flex h-6 w-6 items-center justify-center rounded bg-stone-700 text-stone-200 transition hover:bg-stone-600 disabled:opacity-35"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="space-y-1 border-t border-stone-700/60 pt-1.5">
                <div className="text-[11px] text-stone-300">橋梁型式</div>
                <div className="grid grid-cols-3 gap-1">
                  {BRIDGE_STYLES.map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setSelectedBridgeStyle(st)}
                      title={BRIDGE_STYLE_SPECS[st].traitLabel}
                      className={`rounded-md px-1.5 py-1 text-[10px] font-semibold transition ${
                        inspector.bridgeStyle === st
                          ? 'bg-cyan-400 text-stone-950 shadow-sm'
                          : 'bg-stone-700/80 text-stone-200 hover:bg-stone-600'
                      }`}
                    >
                      {BRIDGE_STYLE_LABELS[st]}
                    </button>
                  ))}
                </div>
                <div className="mt-1.5 text-[10px] text-cyan-200/90">
                  橋型特性：{BRIDGE_STYLE_SPECS[inspector.bridgeStyle].traitLabel}
                </div>
              </div>
              <div className="space-y-1 border-t border-stone-700/60 pt-1.5 text-[11px]">
                {inspector.passableBoats.map((row) => (
                  <div key={row.label} className="flex items-center justify-between">
                    <span className="text-stone-300">
                      {row.label} ({row.airDraft.toFixed(1)}m)
                    </span>
                    <span
                      className={
                        row.passable
                          ? 'font-medium text-emerald-300'
                          : 'flex items-center gap-0.5 font-medium text-rose-300'
                      }
                    >
                      {!row.passable && <AlertTriangle className="h-3 w-3" />}
                      {row.passable ? '可通行' : '淨高不足'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={smoothSelectedRoadJunctions}
            className="mt-1 flex w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-500/25 px-3 py-2 text-xs font-semibold text-emerald-100 transition hover:bg-emerald-500/40 hover:text-white"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>修順路段兩端交接點</span>
          </button>

          <button
            type="button"
            onClick={demolishSelectedRoad}
            className="mt-1 flex w-full items-center justify-center gap-1.5 rounded-xl bg-rose-500/20 px-3 py-2 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/35 hover:text-white"
          >
            <Hammer className="h-3.5 w-3.5" />
            <span>拆除路段（退還 ${inspector.refund.toLocaleString()}）</span>
          </button>
        </div>
      ) : (
        <div className="space-y-2.5 text-xs">
          <div className="flex items-center justify-between text-stone-300">
            <span className="flex items-center gap-1.5">
              <Users className="h-3.5 w-3.5 text-emerald-300" />
              {inspector.capacity > 0 ? '居住市民' : '提供職位'}
            </span>
            <span className="font-mono font-semibold tabular-nums text-white">
              {inspector.capacity > 0 ? `${inspector.residents} / ${inspector.capacity} 人` : `${inspector.jobs} 職缺`}
            </span>
          </div>

          <div className="rounded-lg bg-sky-950/60 px-2.5 py-2 text-stone-200">
            <div className="flex justify-between">
              <span>{inspector.capacity ? '外出工作' : '已就業'}</span>
              <span>{inspector.commute.workers} 人</span>
            </div>
            {inspector.commute.main && (
              <>
                <div className="mt-1 text-[11px] text-stone-300">
                  開車 {inspector.commute.car} · 公車 {inspector.commute.bus} · 捷運 {inspector.commute.metro} · 步行 {inspector.commute.walk}
                </div>
                <button
                  type="button"
                  className="mt-1.5 w-full rounded bg-sky-800/60 px-1.5 py-1 text-sky-100 hover:bg-sky-700"
                  onClick={() => {
                    const target = inspector.commute.main;
                    if (target) focusCameraAt(target.x, target.z);
                  }}
                >
                  定位主要{inspector.capacity ? '職場' : '住宅'} · {inspector.commute.main.people} 人
                  （直線 {Math.round(inspector.commute.main.distance)} m）
                </button>
              </>
            )}
          </div>
          {inspector.capacity > 0 && (
            <div className="rounded-lg bg-black/20 px-2.5 py-2 text-stone-300">
              <div className="flex items-center justify-between">
                <span className={inspector.abandoned ? 'text-rose-300' : inspector.declining ? 'text-amber-300' : ''}>
                  {inspector.abandoned ? '已廢棄' : inspector.declining ? '住宅衰退中' :
                    inspector.residents === 0 ? '空置' : '入住率'}
                </span>
                <span>{Math.round(100 * inspector.residents / inspector.capacity)}%</span>
              </div>
              <div className="mt-1.5 h-1 overflow-hidden rounded bg-stone-700">
                <div className="h-full rounded bg-teal-400" style={{ width: `${100 * inspector.residents / inspector.capacity}%` }} />
              </div>
              {inspector.residents < inspector.capacity && (
                <p className="mt-1.5 text-[11px]">
                  {!inspector.hasWater || !inspector.hasPower
                    ? '優先恢復水電，讓居民搬回。'
                    : '維持住宅需求與市民滿意度，有助吸引居民入住。'}
                </p>
              )}
            </div>
          )}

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
