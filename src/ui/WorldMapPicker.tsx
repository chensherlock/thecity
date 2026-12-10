import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Crosshair,
  Globe2,
  Hand,
  Layers,
  Loader2,
  LocateFixed,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  Scan,
} from 'lucide-react';
import type { RealWorldCityPreset } from '../sim/realworld/CityPresets';
import {
  computeMercatorSamplingWindow,
  computeSelectionFromTileBox,
  formatSpanKm,
  latLonToTileFloat,
  recommendedZoomForSpan,
  tileFloatToLatLon,
} from '../sim/realworld/OsmParser';

export interface WorldMapPickerProps {
  selectedLat: number;
  selectedLon: number;
  spanMeters: number;
  presets: RealWorldCityPreset[];
  focusToken: number;
  fillHeight?: boolean;
  onSelectLocation: (lat: number, lon: number, matchedPreset?: RealWorldCityPreset) => void;
  onSelectRegion?: (lat: number, lon: number, spanMeters: number) => void;
}

type MapLayerMode = 'satellite' | 'topo';
type MapInteractionMode = 'box' | 'pan';

const TILE_SIZE = 256;
const MIN_ZOOM = 0;
const MAX_ZOOM = 15;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function getTileUrl(layer: MapLayerMode, z: number, tx: number, ty: number): string {
  if (layer === 'topo') {
    return `https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/${z}/${ty}/${tx}`;
  }
  return `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${ty}/${tx}`;
}

export function WorldMapPicker({
  selectedLat,
  selectedLon,
  spanMeters,
  presets,
  focusToken,
  fillHeight = false,
  onSelectLocation,
  onSelectRegion,
}: WorldMapPickerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState<{ width: number; height: number }>({
    width: 620,
    height: 256,
  });
  const [zoom, setZoom] = useState<number>(() => recommendedZoomForSpan(spanMeters));
  const [viewCenter, setViewCenter] = useState<{ lat: number; lon: number }>({
    lat: selectedLat,
    lon: selectedLon,
  });
  const [layer, setLayer] = useState<MapLayerMode>('satellite');
  const [interactionMode, setInteractionMode] = useState<MapInteractionMode>('box');
  const [expanded, setExpanded] = useState<boolean>(false);
  const [isPanning, setIsPanning] = useState<boolean>(false);
  const [boxDraft, setBoxDraft] = useState<{
    startX: number;
    startY: number;
    currX: number;
    currY: number;
  } | null>(null);
  const [hoverGeo, setHoverGeo] = useState<{ lat: number; lon: number } | null>(null);
  const [settledTileUrls, setSettledTileUrls] = useState<Set<string>>(() => new Set());

  const markTileSettled = (url: string) => {
    setSettledTileUrls((prev) => {
      if (prev.has(url)) return prev;
      const next = new Set(prev);
      next.add(url);
      return next;
    });
  };

  const prevFocusTokenRef = useRef<number>(focusToken);
  const dragRef = useRef<{
    pointerId: number;
    mode: 'box' | 'pan';
    startClientX: number;
    startClientY: number;
    startLocalX: number;
    startLocalY: number;
    startTx: number;
    startTy: number;
    moved: boolean;
  } | null>(null);

  // Track container dimensions for crisp tile positioning
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setSize({ width: rect.width, height: rect.height });
      }
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [expanded, fillHeight]);

  // Allow closing expanded map overlay with Escape
  useEffect(() => {
    if (!expanded) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.code === 'Escape') {
        e.preventDefault();
        setExpanded(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [expanded]);

  // Fly map viewport when caller increments focusToken (preset click / search pick)
  useEffect(() => {
    if (focusToken !== prevFocusTokenRef.current) {
      prevFocusTokenRef.current = focusToken;
      setViewCenter({ lat: selectedLat, lon: selectedLon });
      setZoom(recommendedZoomForSpan(spanMeters));
    }
  }, [focusToken, selectedLat, selectedLon, spanMeters]);

  // Non-passive wheel listener to zoom smoothly around the mouse cursor
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const delta = e.deltaY < 0 ? 1 : -1;
      const nextZoom = clamp(zoom + delta, MIN_ZOOM, MAX_ZOOM);
      if (nextZoom === zoom) return;

      const rect = el.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;

      const centerTf = latLonToTileFloat(viewCenter.lat, viewCenter.lon, zoom);
      const cursorTx = centerTf.tx + (mx - rect.width * 0.5) / TILE_SIZE;
      const cursorTy = centerTf.ty + (my - rect.height * 0.5) / TILE_SIZE;
      const anchorGeo = tileFloatToLatLon(cursorTx, cursorTy, zoom);

      const newAnchorTf = latLonToTileFloat(anchorGeo.lat, anchorGeo.lon, nextZoom);
      const nextCenterTx = newAnchorTf.tx - (mx - rect.width * 0.5) / TILE_SIZE;
      const nextCenterTy = newAnchorTf.ty - (my - rect.height * 0.5) / TILE_SIZE;
      const nextCenter = tileFloatToLatLon(nextCenterTx, nextCenterTy, nextZoom);

      setZoom(nextZoom);
      setViewCenter({
        lat: clamp(nextCenter.lat, -82, 82),
        lon: nextCenter.lon,
      });
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoom, viewCenter]);

  const n = Math.pow(2, zoom);
  const centerTf = useMemo(
    () => latLonToTileFloat(viewCenter.lat, viewCenter.lon, zoom),
    [viewCenter.lat, viewCenter.lon, zoom],
  );

  const tiles = useMemo(() => {
    const halfW = size.width * 0.5;
    const halfH = size.height * 0.5;
    const minTx = Math.floor(centerTf.tx - halfW / TILE_SIZE);
    const maxTx = Math.floor(centerTf.tx + halfW / TILE_SIZE);
    const minTy = Math.max(0, Math.floor(centerTf.ty - halfH / TILE_SIZE));
    const maxTy = Math.min(n - 1, Math.floor(centerTf.ty + halfH / TILE_SIZE));

    const out: Array<{
      key: string;
      url: string;
      left: number;
      top: number;
    }> = [];

    for (let ty = minTy; ty <= maxTy; ty++) {
      for (let tx = minTx; tx <= maxTx; tx++) {
        const wrappedTx = ((tx % n) + n) % n;
        const left = halfW + (tx - centerTf.tx) * TILE_SIZE;
        const top = halfH + (ty - centerTf.ty) * TILE_SIZE;
        out.push({
          key: `${layer}_${zoom}_${tx}_${ty}`,
          url: getTileUrl(layer, zoom, wrappedTx, ty),
          left,
          top,
        });
      }
    }
    return out;
  }, [centerTf.tx, centerTf.ty, layer, n, size.height, size.width, zoom]);

  const projectToScreen = (lat: number, lon: number): { x: number; y: number } => {
    const tf = latLonToTileFloat(lat, lon, zoom);
    let dx = tf.tx - centerTf.tx;
    if (dx > n * 0.5) dx -= n;
    if (dx < -n * 0.5) dx += n;
    return {
      x: size.width * 0.5 + dx * TILE_SIZE,
      y: size.height * 0.5 + (tf.ty - centerTf.ty) * TILE_SIZE,
    };
  };

  const sampling = useMemo(
    () => computeMercatorSamplingWindow(selectedLat, selectedLon, spanMeters, zoom),
    [selectedLat, selectedLon, spanMeters, zoom],
  );
  const selectedPx = projectToScreen(selectedLat, selectedLon);
  let boxDx = sampling.centerTx - centerTf.tx;
  if (boxDx > n * 0.5) boxDx -= n;
  if (boxDx < -n * 0.5) boxDx += n;
  const boxCenterPx = {
    x: size.width * 0.5 + boxDx * TILE_SIZE,
    y: size.height * 0.5 + (sampling.centerTy - centerTf.ty) * TILE_SIZE,
  };
  const boxPx = sampling.spanTiles * TILE_SIZE;
  const showBox = boxPx >= 12;
  const hasSettledTile = tiles.length === 0 || tiles.some((t) => settledTileUrls.has(t.url));

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = containerRef.current;
    if (!el) return;
    if (e.button !== 0 && e.button !== 2) return;
    const rect = el.getBoundingClientRect();
    const mx = clamp(e.clientX - rect.left, 0, rect.width);
    const my = clamp(e.clientY - rect.top, 0, rect.height);
    const useBox = e.button === 0 && (interactionMode === 'box' || e.shiftKey);

    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      mode: useBox ? 'box' : 'pan',
      startClientX: e.clientX,
      startClientY: e.clientY,
      startLocalX: mx,
      startLocalY: my,
      startTx: centerTf.tx,
      startTy: centerTf.ty,
      moved: false,
    };
    if (useBox) {
      setIsPanning(false);
    } else {
      setIsPanning(true);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = containerRef.current;
    let mx = 0;
    let my = 0;
    if (el) {
      const rect = el.getBoundingClientRect();
      mx = e.clientX - rect.left;
      my = e.clientY - rect.top;
      const tfX = centerTf.tx + (mx - rect.width * 0.5) / TILE_SIZE;
      const tfY = centerTf.ty + (my - rect.height * 0.5) / TILE_SIZE;
      if (tfY >= 0 && tfY <= n) {
        setHoverGeo(tileFloatToLatLon(tfX, tfY, zoom));
      } else {
        setHoverGeo(null);
      }
    }

    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startClientX;
    const dy = e.clientY - drag.startClientY;
    if (!drag.moved && Math.hypot(dx, dy) > 5) {
      drag.moved = true;
    }
    if (!drag.moved) return;

    if (drag.mode === 'pan') {
      const nextTx = drag.startTx - dx / TILE_SIZE;
      const nextTy = clamp(drag.startTy - dy / TILE_SIZE, 0.25, n - 0.25);
      const nextCenter = tileFloatToLatLon(nextTx, nextTy, zoom);
      setViewCenter({
        lat: clamp(nextCenter.lat, -82, 82),
        lon: nextCenter.lon,
      });
    } else if (el) {
      const rect = el.getBoundingClientRect();
      setBoxDraft({
        startX: drag.startLocalX,
        startY: drag.startLocalY,
        currX: clamp(mx, 0, rect.width),
        currY: clamp(my, 0, rect.height),
      });
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragRef.current = null;
    setIsPanning(false);
    setBoxDraft(null);

    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const mx = clamp(e.clientX - rect.left, 0, rect.width);
    const my = clamp(e.clientY - rect.top, 0, rect.height);

    if (drag.mode === 'box' && drag.moved) {
      const boxW = Math.abs(mx - drag.startLocalX);
      const boxH = Math.abs(my - drag.startLocalY);
      if (Math.max(boxW, boxH) >= 10) {
        const tx0 = centerTf.tx + (drag.startLocalX - rect.width * 0.5) / TILE_SIZE;
        const ty0 = centerTf.ty + (drag.startLocalY - rect.height * 0.5) / TILE_SIZE;
        const tx1 = centerTf.tx + (mx - rect.width * 0.5) / TILE_SIZE;
        const ty1 = centerTf.ty + (my - rect.height * 0.5) / TILE_SIZE;
        const sel = computeSelectionFromTileBox(tx0, ty0, tx1, ty1, zoom);
        if (onSelectRegion) {
          onSelectRegion(sel.lat, sel.lon, sel.spanMeters);
        } else {
          onSelectLocation(sel.lat, sel.lon);
        }
        return;
      }
    }

    if (!drag.moved && e.button === 0) {
      const clickTx = centerTf.tx + (mx - rect.width * 0.5) / TILE_SIZE;
      const clickTy = centerTf.ty + (my - rect.height * 0.5) / TILE_SIZE;
      if (clickTy >= 0 && clickTy <= n) {
        const picked = tileFloatToLatLon(clickTx, clickTy, zoom);
        onSelectLocation(clamp(picked.lat, -80, 80), picked.lon);
      }
    }
  };

  const handleZoomStep = (delta: number) => {
    setZoom((z) => clamp(z + delta, MIN_ZOOM, MAX_ZOOM));
  };

  const handleGlobalView = () => {
    setZoom(1);
    setViewCenter({ lat: 20, lon: 15 });
  };

  const handleRecenterSelection = () => {
    setViewCenter({ lat: selectedLat, lon: selectedLon });
    setZoom(recommendedZoomForSpan(spanMeters));
  };

  const wrapperClass = expanded
    ? 'fixed inset-3 z-50 flex flex-col overflow-hidden rounded-2xl border border-sky-400/70 bg-stone-950 shadow-2xl'
    : fillHeight
      ? 'flex h-full flex-col overflow-hidden rounded-2xl border border-stone-700/90 bg-stone-950 shadow-inner'
      : 'overflow-hidden rounded-2xl border border-stone-700/90 bg-stone-950 shadow-inner';

  const containerHeightClass = expanded
    ? 'h-full w-full flex-1'
    : fillHeight
      ? 'h-full min-h-[250px] flex-1'
      : 'h-60';

  const draftBoxPreview = useMemo(() => {
    if (!boxDraft) return null;
    const left = Math.min(boxDraft.startX, boxDraft.currX);
    const top = Math.min(boxDraft.startY, boxDraft.currY);
    const width = Math.abs(boxDraft.currX - boxDraft.startX);
    const height = Math.abs(boxDraft.currY - boxDraft.startY);
    const sidePx = Math.max(width, height);
    const cx = (boxDraft.startX + boxDraft.currX) * 0.5;
    const cy = (boxDraft.startY + boxDraft.currY) * 0.5;
    const tx0 = centerTf.tx + (boxDraft.startX - size.width * 0.5) / TILE_SIZE;
    const ty0 = centerTf.ty + (boxDraft.startY - size.height * 0.5) / TILE_SIZE;
    const tx1 = centerTf.tx + (boxDraft.currX - size.width * 0.5) / TILE_SIZE;
    const ty1 = centerTf.ty + (boxDraft.currY - size.height * 0.5) / TILE_SIZE;
    const sel = computeSelectionFromTileBox(tx0, ty0, tx1, ty1, zoom);
    return { left, top, width, height, sidePx, cx, cy, spanMeters: sel.spanMeters };
  }, [boxDraft, centerTf.tx, centerTf.ty, size.height, size.width, zoom]);

  return (
    <div className={wrapperClass}>
      <div
        ref={containerRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={() => {
          dragRef.current = null;
          setIsPanning(false);
          setBoxDraft(null);
        }}
        onContextMenu={(e) => e.preventDefault()}
        onPointerLeave={() => setHoverGeo(null)}
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(148,163,184,0.08) 1px, transparent 1px), linear-gradient(to bottom, rgba(148,163,184,0.08) 1px, transparent 1px)',
          backgroundSize: '32px 32px',
        }}
        className={`relative w-full touch-none select-none overflow-hidden bg-slate-900 transition-[height] duration-200 ${containerHeightClass} ${
          isPanning ? 'cursor-grabbing' : interactionMode === 'box' ? 'cursor-crosshair' : 'cursor-grab'
        }`}
      >
        {/* Slippy Map Tiles */}
        <div className="pointer-events-none absolute inset-0">
          {tiles.map((t) => (
            <img
              key={t.key}
              src={t.url}
              alt=""
              draggable={false}
              loading="eager"
              onLoad={() => markTileSettled(t.url)}
              onError={() => markTileSettled(t.url)}
              style={{
                position: 'absolute',
                left: `${t.left}px`,
                top: `${t.top}px`,
                width: `${TILE_SIZE + 0.75}px`,
                height: `${TILE_SIZE + 0.75}px`,
                maxWidth: 'none',
              }}
              className="select-none"
            />
          ))}
        </div>

        {!hasSettledTile && (
          <div className="pointer-events-none absolute bottom-8 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-sky-400/40 bg-stone-950/85 px-2.5 py-1 text-[10px] font-medium text-sky-200 shadow backdrop-blur-sm">
            <Loader2 className="h-3 w-3 animate-spin" />
            <span>載入地圖圖磚中...</span>
          </div>
        )}

        {/* Preset City Pins */}
        {presets.map((city) => {
          const p = projectToScreen(city.lat, city.lon);
          if (p.x < -30 || p.x > size.width + 30 || p.y < -20 || p.y > size.height + 20) {
            return null;
          }
          const isSelected =
            Math.abs(city.lat - selectedLat) < 0.002 &&
            Math.abs(city.lon - selectedLon) < 0.002;
          return (
            <button
              key={city.id}
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onSelectLocation(city.lat, city.lon, city);
              }}
              style={{ left: `${p.x}px`, top: `${p.y}px` }}
              className={`absolute z-10 -translate-x-1/2 -translate-y-1/2 rounded-full border px-2 py-0.5 text-[10px] font-bold shadow-md transition ${
                isSelected
                  ? 'border-amber-200 bg-amber-400 text-stone-950'
                  : 'border-stone-200/70 bg-stone-900/85 text-white hover:border-sky-300 hover:bg-sky-500 hover:text-stone-950'
              }`}
              title={`${city.name}（點擊選取）`}
            >
              {city.cityName}
            </button>
          );
        })}

        {/* Selected Sampling Area Box */}
        {showBox && (
          <div
            style={{ left: `${boxCenterPx.x}px`, top: `${boxCenterPx.y}px` }}
            className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-1/2"
          >
            <div
              style={{
                width: `${Math.min(boxPx, size.width * 1.6)}px`,
                height: `${Math.min(boxPx, size.height * 1.6)}px`,
              }}
              className="relative flex items-center justify-center rounded border-2 border-sky-300 bg-sky-400/20 shadow-[0_0_16px_rgba(56,189,248,0.45)]"
            >
              <span className="absolute -top-5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-stone-950/90 px-1.5 py-0.5 font-mono text-[10px] font-bold text-sky-200 shadow">
                {formatSpanKm(spanMeters)} × {formatSpanKm(spanMeters)}
              </span>
            </div>
          </div>
        )}

        {/* Live Marquee Box Selection Preview */}
        {draftBoxPreview && draftBoxPreview.sidePx >= 8 && (
          <div className="pointer-events-none absolute inset-0 z-20">
            <div
              style={{
                left: `${draftBoxPreview.left}px`,
                top: `${draftBoxPreview.top}px`,
                width: `${draftBoxPreview.width}px`,
                height: `${draftBoxPreview.height}px`,
              }}
              className="absolute rounded border-2 border-dashed border-amber-300 bg-amber-400/15"
            />
            <div
              style={{
                left: `${draftBoxPreview.cx - draftBoxPreview.sidePx * 0.5}px`,
                top: `${draftBoxPreview.cy - draftBoxPreview.sidePx * 0.5}px`,
                width: `${draftBoxPreview.sidePx}px`,
                height: `${draftBoxPreview.sidePx}px`,
              }}
              className="absolute rounded border border-sky-300/80 bg-sky-400/10"
            >
              <span className="absolute -top-5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-amber-400 px-1.5 py-0.5 font-mono text-[10px] font-bold text-stone-950 shadow">
                框選 {formatSpanKm(draftBoxPreview.spanMeters)} × {formatSpanKm(draftBoxPreview.spanMeters)}
              </span>
            </div>
          </div>
        )}

        {/* Selected Center Crosshair */}
        <div
          style={{ left: `${selectedPx.x}px`, top: `${selectedPx.y}px` }}
          className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-1/2"
        >
          <div className="flex items-center justify-center">
            <span className="h-5 w-5 animate-ping rounded-full bg-amber-400/50" />
            <Crosshair className="absolute h-4 w-4 text-amber-300 drop-shadow-[0_1px_3px_rgba(0,0,0,0.95)]" />
          </div>
        </div>

        {/* Top-Left Toolbar */}
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute left-2.5 top-2.5 z-30 flex flex-wrap items-center gap-1.5"
        >
          <div className="flex overflow-hidden rounded-lg border border-stone-600/80 bg-stone-900/90 shadow-lg backdrop-blur-sm">
            <button
              type="button"
              onClick={() => handleZoomStep(1)}
              className="px-2 py-1 text-stone-200 transition hover:bg-stone-700 hover:text-white"
              title="放大"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
            <div className="border-x border-stone-700 px-2 py-1 font-mono text-[10px] font-semibold text-stone-300">
              Z{zoom}
            </div>
            <button
              type="button"
              onClick={() => handleZoomStep(-1)}
              className="px-2 py-1 text-stone-200 transition hover:bg-stone-700 hover:text-white"
              title="縮小"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="flex overflow-hidden rounded-lg border border-stone-600/80 bg-stone-900/90 shadow-lg backdrop-blur-sm">
            <button
              type="button"
              onClick={() => setInteractionMode('box')}
              className={`flex items-center gap-1 px-2 py-1 text-[10px] font-semibold transition ${
                interactionMode === 'box'
                  ? 'bg-amber-400 text-stone-950'
                  : 'text-stone-300 hover:bg-stone-700 hover:text-white'
              }`}
              title="左鍵拖曳框選取樣區域（右鍵可平移）"
            >
              <Scan className="h-3 w-3" />
              <span>框選</span>
            </button>
            <button
              type="button"
              onClick={() => setInteractionMode('pan')}
              className={`flex items-center gap-1 border-l border-stone-700 px-2 py-1 text-[10px] font-semibold transition ${
                interactionMode === 'pan'
                  ? 'bg-sky-400 text-stone-950'
                  : 'text-stone-300 hover:bg-stone-700 hover:text-white'
              }`}
              title="左鍵拖曳平移地圖（Shift+拖曳可框選）"
            >
              <Hand className="h-3 w-3" />
              <span>平移</span>
            </button>
          </div>

          <button
            type="button"
            onClick={handleGlobalView}
            className="flex items-center gap-1 rounded-lg border border-stone-600/80 bg-stone-900/90 px-2 py-1 text-[10px] font-semibold text-stone-200 shadow-lg backdrop-blur-sm transition hover:bg-stone-700 hover:text-white"
            title="切換全球視角挑選任何大洲或城市"
          >
            <Globe2 className="h-3 w-3 text-sky-300" />
            <span>全球視野</span>
          </button>

          <button
            type="button"
            onClick={handleRecenterSelection}
            className="flex items-center gap-1 rounded-lg border border-stone-600/80 bg-stone-900/90 px-2 py-1 text-[10px] font-semibold text-stone-200 shadow-lg backdrop-blur-sm transition hover:bg-stone-700 hover:text-white"
            title="回到目前選取座標"
          >
            <LocateFixed className="h-3 w-3 text-amber-300" />
            <span>定位選取框</span>
          </button>
        </div>

        {/* Top-Right Layer & Expand Controls */}
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute right-2.5 top-2.5 z-30 flex items-center gap-1.5"
        >
          <button
            type="button"
            onClick={() => setLayer((l) => (l === 'satellite' ? 'topo' : 'satellite'))}
            className="flex items-center gap-1 rounded-lg border border-stone-600/80 bg-stone-900/90 px-2 py-1 text-[10px] font-semibold text-stone-200 shadow-lg backdrop-blur-sm transition hover:bg-stone-700 hover:text-white"
            title="切換衛星影像／地形圖"
          >
            <Layers className="h-3 w-3 text-emerald-300" />
            <span>{layer === 'satellite' ? '地形圖' : '衛星圖'}</span>
          </button>

          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="rounded-lg border border-stone-600/80 bg-stone-900/90 p-1 text-stone-200 shadow-lg backdrop-blur-sm transition hover:bg-stone-700 hover:text-white"
            title={expanded ? '收合地圖' : '展開地圖'}
          >
            {expanded ? (
              <Minimize2 className="h-3.5 w-3.5" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" />
            )}
          </button>
        </div>

        {/* Bottom Status & Attribution */}
        <div className="pointer-events-none absolute inset-x-2 bottom-1.5 z-20 flex items-center justify-between gap-2 text-[10px]">
          <div className="rounded bg-stone-950/80 px-2 py-0.5 font-mono text-stone-200 backdrop-blur-sm">
            {hoverGeo
              ? `游標 ${hoverGeo.lat.toFixed(4)}, ${hoverGeo.lon.toFixed(4)}`
              : `中心 ${selectedLat.toFixed(4)}, ${selectedLon.toFixed(4)}`}
          </div>
          <div className="hidden rounded bg-stone-950/80 px-2 py-0.5 text-stone-300 sm:block">
            {interactionMode === 'box'
              ? '左鍵框選範圍・右鍵平移・滾輪縮放'
              : '左鍵平移・Shift+拖曳框選・滾輪縮放'}
          </div>
          <div className="rounded bg-stone-950/80 px-1.5 py-0.5 text-[9px] text-stone-300">
            {layer === 'satellite' ? '© Esri World Imagery' : '© Esri World Topo'}
          </div>
        </div>
      </div>
    </div>
  );
}
