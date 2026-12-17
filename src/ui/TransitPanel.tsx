import { useState } from 'react';
import { ArrowDown, ArrowUp, MapPin, Plus, X } from 'lucide-react';
import type { BusRoute, TransitSnapshot } from '../sim/traffic/BusRoutes';
import { useHudStore } from './store';

const button = 'rounded-md bg-stone-700 px-2 py-1 text-stone-100 hover:bg-stone-600 disabled:cursor-not-allowed disabled:opacity-40';
const primary = 'rounded-md bg-emerald-800 px-2 py-1 text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-40';
const locate = 'flex min-w-0 items-center gap-1 rounded px-1 text-sky-200 hover:bg-sky-900';
type Stop = TransitSnapshot['stops'][number];

function stopName(stop: Stop) {
  return `站 ${stop.id.replace(/^svc_/, '')}（${Math.round(stop.x)}, ${Math.round(stop.z)}）`;
}

function draftOf({ id, name, stopIds, intervalSeconds, enabled }: BusRoute): BusRoute {
  return { id, name, stopIds: [...stopIds], intervalSeconds, enabled };
}

export function TransitPanel() {
  const { routes, stops, bottlenecks } = useHudStore(s => s.snapshot.transit);
  const metroEnabled = useHudStore(s => s.snapshot.metroEnabled);
  const commute = useHudStore(s => s.snapshot.commute);
  const waiting = useHudStore(s => s.snapshot.travel.waiting);
  const transfers = useHudStore(s => s.snapshot.commute.transfer);
  const served = new Map<string, number>();
  for (const route of routes) {
    if (!route.connected || !route.enabled) continue;
    for (const id of route.stopIds) served.set(id, (served.get(id) ?? 0) + 1);
  }
  const engine = useHudStore(s => s.engine);
  const focus = useHudStore(s => s.focusCameraAt);
  const setTool = useHudStore(s => s.setActiveTool);
  const traffic = useHudStore(s => s.overlayMode === 'traffic');
  const setOverlay = useHudStore(s => s.setOverlayMode);
  const [draft, setDraft] = useState<BusRoute | null>(null);
  const [removeId, setRemoveId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const byId = new Map(stops.map(stop => [stop.id, stop]));
  const missing = draft?.stopIds.some(id => !byId.has(id));
  const valid = draft && draft.name.trim() && !missing && draft.stopIds.length >= 2 &&
    draft.stopIds.length <= 12 && Number.isInteger(draft.intervalSeconds) &&
    draft.intervalSeconds >= 10 && draft.intervalSeconds <= 120;

  function edit(next: BusRoute | null) {
    setDraft(next);
    setRemoveId(null);
    setError('');
  }

  function save(route: BusRoute) {
    if (engine?.saveBusRoute({ ...draftOf(route), name: route.name.trim() })) {
      edit(null);
    } else {
      setError('無法儲存，請確認站點、路網連接與班距。');
    }
  }

  function move(index: number, step: number) {
    if (!draft) return;
    const stopIds = [...draft.stopIds];
    const target = index + step;
    [stopIds[index], stopIds[target]] = [stopIds[target], stopIds[index]];
    edit({ ...draft, stopIds });
  }

  function marker(stop: Stop) {
    return (
      <button type="button" className={locate} onClick={() => focus(stop.x, stop.z)}
        aria-label={`定位公車${stopName(stop)}`}>
        <MapPin size={13} />{stopName(stop)}
      </button>
    );
  }

  return (
    <section aria-label="公車與路況" onKeyDown={e => e.stopPropagation()}
      className="pointer-events-auto mt-1.5 max-h-[min(56dvh,30rem)] w-84 max-w-full overflow-y-auto overscroll-contain rounded-xl border border-stone-200/50 bg-stone-900/95 px-3 py-2.5 text-xs leading-5 text-stone-200 tabular-nums shadow-lg backdrop-blur-md">
      {draft ? (
        <form onSubmit={e => { e.preventDefault(); if (valid) save(draft); }} className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="font-semibold text-white">{draft.id ? '編輯路線' : '新增往返路線'}</h3>
            <button type="button" className={button} onClick={() => edit(null)}>取消</button>
          </div>
          <div className="flex gap-2">
            <label className="min-w-0 flex-1">路線名稱
              <input className="block w-full rounded bg-stone-800 px-2 py-1 text-white" required maxLength={24}
                value={draft.name} onChange={e => edit({ ...draft, name: e.target.value })} />
            </label>
            <label>班距（模擬秒）
              <input type="number" className="block w-24 rounded bg-stone-800 px-2 py-1 text-white"
                required min={10} max={120} step={1} value={draft.intervalSeconds || ''}
                onChange={e => edit({ ...draft, intervalSeconds: Number(e.target.value) })} />
            </label>
          </div>
          <div className="flex items-center justify-between">
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={draft.enabled} onChange={e => edit({ ...draft, enabled: e.target.checked })} />
              啟用路線
            </label>
            <span className="text-stone-300">班距可設 10 至 120 秒</span>
          </div>
          <h4 className="font-semibold">停靠順序 · {draft.stopIds.length} / 12 站</h4>
          <ol className="space-y-1">
            {draft.stopIds.map((id, i) => {
              const stop = byId.get(id);
              return (
                <li key={id} className="flex items-center gap-1">
                  <span>{i + 1}.</span>
                  {stop ? marker(stop) : <span className="text-rose-300">已拆除（{id}）</span>}
                  <button type="button" className={button + ' ml-auto'} disabled={i === 0}
                    aria-label={`上移第 ${i + 1} 站`} onClick={() => move(i, -1)}><ArrowUp size={13} /></button>
                  <button type="button" className={button} disabled={i === draft.stopIds.length - 1}
                    aria-label={`下移第 ${i + 1} 站`} onClick={() => move(i, 1)}><ArrowDown size={13} /></button>
                  <button type="button" className={button} aria-label={`移除第 ${i + 1} 站`}
                    onClick={() => edit({ ...draft, stopIds: draft.stopIds.filter(s => s !== id) })}><X size={13} /></button>
                </li>
              );
            })}
          </ol>
          {missing && <p className="text-rose-300">請先移除已拆除的站點，再補上替代站。</p>}
          <p className="text-stone-300">選取 2 至 12 個不同站點。點站名定位，按箭頭調整順序，回程自動反向行駛。</p>
          {draft.stopIds.length < 12 && (
            <ul className="max-h-32 overflow-y-auto rounded-lg bg-stone-800 px-2">
              {stops.filter(stop => !draft.stopIds.includes(stop.id)).map(stop => (
                <li key={stop.id} className="flex items-center justify-between py-1">
                  {marker(stop)}
                  <button type="button" className={button} aria-label={`加入公車${stopName(stop)}`}
                    onClick={() => edit({ ...draft, stopIds: [...draft.stopIds, stop.id] })}>加入</button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex justify-between">
            <button type="button" className={button} onClick={() => setTool('service_bus_stop')}>建造公車站</button>
            <button type="submit" className={primary} disabled={!valid}>儲存路線</button>
          </div>
        </form>
      ) : (
        <>
          <div className="flex items-center justify-between">
            <h3 className="font-semibold text-white">公車路線 · {routes.length} 線 · {stops.length} 站</h3>
            <button type="button" className={primary + ' flex items-center gap-1'} disabled={stops.length < 2}
              onClick={() => edit({ id: '', name: `公車 ${routes.length + 1} 線`, stopIds: [], intervalSeconds: 30, enabled: true })}>
              <Plus size={13} />新增路線
            </button>
          </div>
          <p className="my-1 text-stone-300">
            {routes.length ? '目前採用自訂路線。刪除所有路線才會恢復自動公車。' : '目前使用自動公車。建立路線後改由自訂路線發車。'}
          </p>
          {routes.length >= 2 && (
            <div className="my-2 rounded-md bg-sky-950/60 p-2">
              <p className="text-sky-200">公車間轉乘 {transfers} 人</p>
              <p>優先搭直達車，可在共用站轉乘一次。</p>
              {stops.filter(stop => (served.get(stop.id) ?? 0) > 1).map(stop => (
                <button key={stop.id} className={locate} type="button" onClick={() => focus(stop.x, stop.z)}>
                  <MapPin size={12} />轉乘{stopName(stop)} · {served.get(stop.id)} 線
                </button>
              ))}
            </div>
          )}
          {stops.length < 2 && (
            <button type="button" className={button} onClick={() => setTool('service_bus_stop')}>
              建造公車站（至少需要 2 站）
            </button>
          )}
          <ul className="divide-y divide-stone-700">
            {routes.map(r => (
              <li key={r.id} className="py-2">
                <div className="flex items-center justify-between gap-2">
                  <strong className="truncate text-white" title={r.name}>{r.name}</strong>
                  <span className={r.enabled ? 'text-emerald-300' : 'text-stone-400'}>{r.enabled ? '啟用' : '停用'}</span>
                </div>
                <p>{r.stopIds.length} 站 · 每 {r.intervalSeconds} 模擬秒一班 · 行駛中 {r.activeBuses} 輛</p>
                {r.stopIds.some(id => !byId.has(id))
                  ? <p className="text-rose-300">路線中斷，請編輯並移除已拆除的站點。</p>
                  : !r.connected && <p className="text-amber-300">路線中斷，請檢查站間往返道路。</p>}
                {removeId === r.id ? (
                  <div className="mt-1 flex items-center gap-2">
                    刪除這條路線？
                    <button type="button" className={button} onClick={() => setRemoveId(null)}>取消</button>
                    <button type="button" className="rounded bg-rose-900 px-2 py-1 text-white"
                      onClick={() => { engine?.deleteBusRoute(r.id); edit(null); }}>確認刪除</button>
                  </div>
                ) : (
                  <div className="mt-1 flex gap-1.5">
                    <button type="button" className={button} onClick={() => edit(draftOf(r))}>編輯站序</button>
                    <button type="button" className={button} disabled={r.stopIds.some(id => !byId.has(id))}
                      onClick={() => save({ ...r, enabled: !r.enabled })}>
                      {r.enabled ? '停用' : '啟用'}
                    </button>
                    <button type="button" className={button + ' ml-auto'} onClick={() => setRemoveId(r.id)}>刪除</button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="mt-2 border-t border-stone-700 pt-2">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold text-violet-200">捷運通勤 · {commute.activeTrains} 列行駛中</h3>
          <button type="button" className={button} aria-pressed={metroEnabled}
            onClick={() => engine?.setMetroEnabled(!metroEnabled)}>{metroEnabled ? '停駛捷運' : '啟用捷運'}</button>
        </div>
        <p>捷運 {commute.metro} 人 · 其中公車接駁 {commute.metroTransfers} 人</p>
        <p className="text-sky-200">全市轉乘候車 {waiting} 人</p>
        <p className="text-stone-300">在相連軌道旁設兩站，靠近住宅和職場。可用自訂公車線接駁。</p>
        <div className="mt-1 flex gap-2">
          <button className={button} onClick={() => setTool('metro_track')}>鋪設捷運軌道</button>
          <button className={button} onClick={() => setTool('service_metro_station')}>建造捷運站</button>
        </div>
      </div>
      {error && <p role="alert" className="mt-1 text-rose-300">{error}</p>}
      <div className="mt-2 border-t border-stone-700 pt-2">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold text-white">交通瓶頸</h3>
          <button type="button" className={button} aria-pressed={traffic}
            onClick={() => setOverlay(traffic ? 'none' : 'traffic')}>
            {traffic ? '關閉交通圖層' : '開啟交通圖層'}
          </button>
        </div>
        {!bottlenecks.length ? <p className="text-stone-300">目前沒有車道占用率達 25% 或有車排隊的路段。</p> : (
          <>
            <p className="my-1 text-stone-300">點選路段定位，優先檢查排隊路口及替代道路。</p>
            <ol>
              {bottlenecks.slice(0, 5).map(b => (
                <li key={b.id}>
                  <button type="button" className={locate + ' w-full justify-between py-1'}
                    onClick={() => { setOverlay('traffic'); engine?.inspectRoad(b.id); }}>
                    <MapPin size={13} />
                    <span className="mr-auto truncate">{b.label} #{b.id.replace(/^s_/, '')}</span>
                    <span className="shrink-0 text-stone-200">占用 {Math.round(b.congestion * 100)}% · 排隊 {b.queued} 輛</span>
                  </button>
                </li>
              ))}
            </ol>
          </>
        )}
      </div>
    </section>
  );
}
