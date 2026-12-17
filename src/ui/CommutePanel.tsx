import { MapPin } from 'lucide-react';
import { getCommuteTip } from '../sim/CityAdvisor';
import { useHudStore } from './store';

const periods = {
  morning: '早尖峰 · 住宅 → 職場',
  evening: '晚尖峰 · 職場 → 住宅',
  offpeak: '離峰 · 無固定方向',
};

export function CommutePanel() {
  const snapshot = useHudStore(s => s.snapshot);
  const focusCameraAt = useHudStore(s => s.focusCameraAt);
  const setOverlayMode = useHudStore(s => s.setOverlayMode);
  const trafficVisible = useHudStore(s => s.overlayMode === 'traffic');
  const { commute: c, clock, parking, travel } = snapshot;
  const modes = [
    { mode: '開車', count: c.car, color: 'bg-amber-300' },
    { mode: '公車', count: c.bus, color: 'bg-sky-400' },
    { mode: '捷運', count: c.metro, color: 'bg-violet-400' },
    { mode: '步行', count: c.walk, color: 'bg-emerald-400' },
  ];
  const total = c.car + c.bus + c.walk + c.metro;
  const routes = [...c.topRoutes].sort((a, b) => b.workers - a.workers).slice(0, 3);

  return (
    <section
      aria-label="通勤分析"
      className="pointer-events-auto mt-1.5 max-h-[min(52dvh,27rem)] w-80 max-w-full divide-y divide-stone-700 overflow-y-auto overscroll-contain rounded-xl border border-stone-200/50 bg-stone-900/95 px-3 text-xs leading-5 text-stone-200 tabular-nums shadow-lg backdrop-blur-md"
    >
      <div className="py-2">
        <div className="flex items-center justify-between font-semibold text-white">
          <span>{clock.formattedTime}　{periods[c.period]}</span>
          <span className="text-sky-300">強度 {Math.round(c.intensity * 100)}%</span>
        </div>
        <p className="text-stone-300">早尖峰 07–10 時　晚尖峰 16–19 時</p>
        <p>路上通勤中　汽車 {c.activeCars} 輛 · 公車 {c.activeBuses} 輛 · 捷運 {c.activeTrains} 列 · 步行 {c.activeWalkers} 人</p>
      </div>

      <div className="py-2">
        <p className="flex justify-between">
          <span>勞動人口 {c.workers}</span>
          <span>職位 {c.jobs}</span>
          <span>已就業 {c.employed}</span>
        </p>
        <p className={c.disconnected > 0 ? 'text-amber-300' : 'text-stone-300'}>
          因路網不通而無法就業 {c.disconnected} 人
        </p>
        <h3 className="mt-1.5 font-semibold text-white">每日預估通勤人數</h3>
        <div className="my-1 flex h-1.5 overflow-hidden rounded-full bg-stone-700" aria-hidden="true">
          {modes.map(({ mode, count, color }) => (
            <span key={mode} className={color} style={{ width: `${total ? count / total * 100 : 0}%` }} />
          ))}
        </div>
        <div className="flex flex-wrap justify-between gap-x-2">
          {modes.map(({ mode, count, color }) => (
            <span key={mode} className="flex items-center gap-1">
              <span className={`size-2 rounded-full ${color}`} />
              {mode} {count} 人
            </span>
          ))}
        </div>
        <p className="mt-1 text-sky-200">公車轉乘 {c.transfer} 人 · 捷運接駁 {c.metroTransfers} 人 · 候車 {travel.waiting} 人</p>
      </div>

      <div className="py-2">
        <h3 className="font-semibold text-white">今日追蹤行程 · 通勤汽車</h3>
        <p>已到職場 {travel.arrived} · 途中購物 {travel.shopping} · 已返家 {travel.returned}</p>
        <p className="text-stone-400">追蹤早上實際抵達職場的車輛，16 時起分批返家。</p>
        <p className={travel.delayed ? 'text-amber-300' : 'text-stone-300'}>
          事故影響中 {travel.delayed} 輛 · 今日動態改道 {travel.diverted} 次
        </p>
      </div>

      <div className="py-2">
        <h3 className="font-semibold text-white">職場停車需求 · 預估 {parking.demand} 輛</h3>
        <p>公共車位 {parking.capacity} 格 · 已停 {parking.occupied} 輛</p>
        <p>通勤車已停 {parking.commuterParked} 輛 · 預估可容納 {parking.allocated} 輛</p>
        <p>改搭公車 {parking.shiftedBus} 人 · 改步行 {parking.shiftedWalk} 人</p>
        {parking.overflow > 0 && <p className="text-amber-300">
          {parking.overflow} 輛需另找車位，可在職場附近增設停車場。
        </p>}
      </div>

      <div className="py-2">
        <h3 className="font-semibold text-white">最繁忙通勤路線 · 直線距離</h3>
        {!routes.length && <p className="text-stone-300">目前沒有可顯示的通勤路線。</p>}
        <ol>
          {routes.map((route, i) => {
            const endpoints = [
              { label: '住宅', x: route.homeX, z: route.homeZ },
              { label: '職場', x: route.workX, z: route.workZ },
            ];
            if (c.period === 'evening') endpoints.reverse();
            return (
              <li className="mt-1 flex flex-wrap items-center justify-between gap-x-1" key={route.homeId + ':' + route.workId}>
                <span>{i + 1}.　{route.workers} 人 · {Math.round(route.distance)} 公尺</span>
                <div className="flex items-center gap-1">
                  {endpoints.map(({ label, x, z }) => (
                    <button
                      type="button"
                      key={label}
                      onClick={() => focusCameraAt(x, z)}
                      aria-label={`定位第 ${i + 1} 條路線的${label}`}
                      className="flex items-center gap-0.5 rounded-md bg-stone-700 px-1.5 py-0.5 text-sky-200 hover:bg-stone-600"
                    >
                      <MapPin size={12} />
                      {label}
                    </button>
                  ))}
                </div>
              </li>
            );
          })}
        </ol>
      </div>

      <div className="py-2">
        <h3 className="font-semibold text-white">今日商業配送</h3>
        <p>貨車在途 {snapshot.activities.trucks} 輛 · 已送達 {snapshot.activities.deliveries} 家 · 待送 {snapshot.activities.pending} 家</p>
        {snapshot.activities.pending > 0 && <p className="text-stone-400">06–21 時由可往返的工業區出貨，每間商店每天一單。</p>}
        <p className="mt-1">{getCommuteTip(snapshot)}</p>
        <button
          type="button"
          aria-pressed={trafficVisible}
          onClick={() => setOverlayMode(trafficVisible ? 'none' : 'traffic')}
          className="mt-1 rounded-md bg-sky-900 px-2 py-1 font-medium text-sky-100 hover:bg-sky-800"
        >
          {trafficVisible ? '關閉交通圖層' : '開啟交通圖層'}
        </button>
      </div>
    </section>
  );
}
