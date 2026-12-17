import { useState } from 'react';
import { MapPin } from 'lucide-react';
import type { roadControls, TrafficRule } from '../sim/traffic/TrafficRules';
import { useHudStore } from './store';

const choice = 'flex-1 rounded-md bg-stone-700 py-1 hover:bg-stone-600 aria-pressed:bg-sky-800 aria-pressed:text-white';
type Controls = NonNullable<ReturnType<typeof roadControls>>;

export function RoadControls({ data }: { data: Controls }) {
  const engine = useHudStore(s => s.engine);
  const focus = useHudStore(s => s.focusCameraAt);
  const [end, setEnd] = useState<'start' | 'end'>(data.direction === -1 ? 'start' : 'end');
  const node = data[end];
  const apply = (rule: TrafficRule) => engine?.setTrafficRule(data.id, rule);
  const changeSeconds = (seconds: number) => apply({ type: 'signal', end, mode: 'fixed', seconds });
  return (
    <section className="space-y-2 rounded-xl border border-stone-600 bg-stone-950/40 p-2 text-stone-200" aria-label="路段交通管理">
      <h3 className="font-semibold text-white">行車方向</h3>
      <div className="flex gap-1">
        {([0, 1, -1] as const).map(direction => (
          <button key={direction} type="button" className={choice} aria-pressed={data.direction === direction}
            onClick={() => {
              apply({ type: 'direction', direction });
              if (direction) setEnd(direction === 1 ? 'end' : 'start');
            }}>
            {direction === 0 ? '雙向' : direction === 1 ? 'A → B' : 'B → A'}
          </button>
        ))}
      </div>
      <div className="flex items-center justify-between border-t border-stone-700 pt-2">
        <h3 className="font-semibold text-white">路口管制</h3>
        <button type="button" onClick={() => focus(node.x, node.z)} className="flex items-center gap-1 text-sky-300">
          <MapPin size={12} />定位路口
        </button>
      </div>
      <div className="flex gap-1">
        {(['start', 'end'] as const).map(k => (
          <button key={k} type="button" aria-pressed={end === k} className={choice} onClick={() => setEnd(k)}>
            {k === 'start' ? 'A' : 'B'} ({Math.round(data[k].x)}, {Math.round(data[k].z)})
          </button>
        ))}
      </div>
      {node.canSignal && (
        <>
          <div className="flex justify-between">
            <span>路口號誌</span>
            {node.light && <span className={node.light === 'green' ? 'text-emerald-300' : node.light === 'red' ? 'text-rose-300' : 'text-amber-300'}>
              本路段{node.light === 'green' ? '綠燈' : node.light === 'red' ? '紅燈' : '黃燈'}
            </span>}
          </div>
          <div className="flex gap-1">
            {(['auto', 'fixed', 'off'] as const).map(mode => (
              <button key={mode} type="button" className={choice} aria-pressed={node.mode === mode}
                onClick={() => apply({ type: 'signal', end, mode, seconds: node.seconds })}>
                {{ auto: '感應', fixed: '定時', off: '關閉' }[mode]}
              </button>
            ))}
          </div>
          {node.mode === 'fixed' && (
            <label className="flex items-center justify-between gap-1">
              綠燈 {node.seconds} 秒
              <select className="rounded bg-stone-700 px-2 py-1" aria-label="綠燈秒數"
                value={node.seconds} onChange={event => changeSeconds(Number(event.target.value))}>
                {Array.from({ length: 28 }, (_, i) => <option key={i} value={i + 3}>{i + 3} 秒</option>)}
              </select>
            </label>
          )}
        </>
      )}
      {!node.incoming ? <p>目前單行方向無法駛入此路口。</p> : !node.turns.length ?
        <p className="text-stone-400">此端沒有可設定的轉向。</p> :
        <div className="space-y-1">
          <p className="text-stone-400">從本路段駛入，勾選允許的方向</p>
          {node.turns.map(t => (
            <div key={t.id} className="flex items-center justify-between">
              <label className="flex items-center gap-1.5 py-1">
                <input type="checkbox" className="accent-emerald-500" disabled={t.blocked} checked={!t.blocked && t.allowed}
                  onChange={e => apply({ type: 'turn', end, target: t.id, allowed: e.target.checked })} />
                {t.label} · {t.id}{t.blocked && '（逆向）'}
              </label>
              <button type="button" className="text-sky-300" onClick={() => focus(t.x, t.z)}>定位出口</button>
            </div>
          ))}
          {node.turns.every(t => !t.allowed || t.blocked) && <p className="text-amber-300">本端沒有可通行的地面街道出口。</p>}
        </div>}
    </section>
  );
}
