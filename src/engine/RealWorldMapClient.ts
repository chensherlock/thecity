import type { MapSizeOption } from '../sim/TerrainData';
import type { RealWorldCityPreset, RealWorldDataSource } from '../sim/realworld/CityPresets';
import {
  buildOverpassQuery,
  computeBoundingBox,
  decodeTerrariumPixel,
  latLonToTileFloat,
  parseOverpassResponse,
  worldToLatLon,
  type GeoBounds,
  type RealCityMapData,
} from '../sim/realworld/OsmParser';

const OVERPASS_MIRRORS: ReadonlyArray<{ name: string; url: string }> = [
  { name: 'OSM France', url: 'https://overpass.openstreetmap.fr/api/interpreter' },
  { name: 'Overpass DE', url: 'https://overpass-api.de/api/interpreter' },
  { name: 'Private.coffee OSM', url: 'https://overpass.private.coffee/api/interpreter' },
  { name: 'VK Maps OSM', url: 'https://maps.mail.ru/osm/tools/overpass/api/interpreter' },
];

const cityCache = new Map<string, RealCityMapData>();

interface NominatimItem {
  place_id?: number;
  display_name?: string;
  name?: string;
  lat?: string;
  lon?: string;
  address?: {
    city?: string;
    town?: string;
    suburb?: string;
    city_district?: string;
    county?: string;
    state?: string;
    country?: string;
  };
}

/**
 * Searches real-world cities globally via OpenStreetMap Nominatim.
 */
export async function searchRealCities(
  query: string,
  signal?: AbortSignal,
): Promise<RealWorldCityPreset[]> {
  const q = query.trim();
  if (!q) return [];
  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&q=${encodeURIComponent(
    q,
  )}&limit=6&addressdetails=1&accept-language=zh-TW,en`;

  const res = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal,
  });
  if (!res.ok) {
    throw new Error(`地名搜尋失敗 (HTTP ${res.status})`);
  }

  const items = (await res.json()) as NominatimItem[];
  const out: RealWorldCityPreset[] = [];
  for (const item of items) {
    const lat = Number(item.lat);
    const lon = Number(item.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const shortName =
      item.name?.trim() ||
      item.address?.city ||
      item.address?.town ||
      item.display_name?.split(',')[0]?.trim() ||
      q;
    const country = item.address?.country ?? 'World';
    out.push({
      id: `nominatim_${item.place_id ?? `${lat.toFixed(4)}_${lon.toFixed(4)}`}`,
      name: `${shortName} (${country})`,
      cityName: shortName.slice(0, 24),
      country,
      lat,
      lon,
      spanMeters: 1800,
      subtitle: item.display_name ?? `${lat.toFixed(4)}, ${lon.toFixed(4)}`,
      fallbackTerrain: 'plains',
    });
  }
  return out;
}

/**
 * Reverse-geocodes arbitrary world map coordinates into a concise display label via Nominatim.
 */
export async function reverseGeocodeCity(
  lat: number,
  lon: number,
  signal?: AbortSignal,
): Promise<{ cityName: string; country: string; subtitle: string } | null> {
  const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat.toFixed(
    5,
  )}&lon=${lon.toFixed(5)}&zoom=12&addressdetails=1&accept-language=zh-TW,en`;
  try {
    const res = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal,
    });
    if (!res.ok) return null;
    const item = (await res.json()) as NominatimItem & { error?: string };
    if (item.error) return null;
    const addr = item.address;
    const shortName =
      addr?.city ||
      addr?.town ||
      addr?.suburb ||
      addr?.city_district ||
      addr?.county ||
      addr?.state ||
      item.name?.trim() ||
      item.display_name?.split(',')[0]?.trim();
    if (!shortName) return null;
    const country = addr?.country ?? 'World';
    return {
      cityName: shortName.slice(0, 24),
      country,
      subtitle: item.display_name ?? `${lat.toFixed(4)}, ${lon.toFixed(4)}`,
    };
  } catch {
    return null;
  }
}

function linkTimeoutSignal(timeoutMs: number, parent?: AbortSignal): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  const onParentAbort = () => controller.abort();
  if (parent) {
    if (parent.aborted) controller.abort();
    else parent.addEventListener('abort', onParentAbort, { once: true });
  }
  return {
    signal: controller.signal,
    cleanup: () => {
      window.clearTimeout(timer);
      if (parent) parent.removeEventListener('abort', onParentAbort);
    },
  };
}

/**
 * Fetches AWS Open Data (Mapzen Terrarium) DEM tiles for the city viewport
 * and samples exact meter elevations onto TerrainData's heightGrid coordinates.
 */
async function fetchAwsTerrariumDem(
  lat: number,
  lon: number,
  spanMeters: number,
  mapSize: MapSizeOption,
  gridCols: number,
  signal?: AbortSignal,
): Promise<{ elevations: Float32Array; minMeters: number; maxMeters: number }> {
  const zoom = spanMeters <= 1600 ? 13 : spanMeters <= 5500 ? 12 : 11;
  const maxTileIdx = Math.pow(2, zoom) - 1;
  const bounds = computeBoundingBox(lat, lon, spanMeters * 1.05);

  const tl = latLonToTileFloat(bounds.north, bounds.west, zoom);
  const br = latLonToTileFloat(bounds.south, bounds.east, zoom);
  const txMin = Math.max(0, Math.floor(tl.tx));
  const txMax = Math.min(maxTileIdx, Math.floor(br.tx));
  const tyMin = Math.max(0, Math.floor(tl.ty));
  const tyMax = Math.min(maxTileIdx, Math.floor(br.ty));

  const tileDataMap = new Map<string, ImageData>();
  const tileFetches: Array<Promise<void>> = [];

  for (let ty = tyMin; ty <= tyMax; ty++) {
    for (let tx = txMin; tx <= txMax; tx++) {
      const key = `${tx}_${ty}`;
      const tileUrl = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${zoom}/${tx}/${ty}.png`;
      tileFetches.push(
        (async () => {
          const linked = linkTimeoutSignal(15_000, signal);
          try {
            const resp = await fetch(tileUrl, { mode: 'cors', signal: linked.signal });
            if (!resp.ok) {
              throw new Error(`AWS DEM HTTP ${resp.status}`);
            }
            const blob = await resp.blob();
            const bitmap = await createImageBitmap(blob);
            const canvas = document.createElement('canvas');
            canvas.width = bitmap.width;
            canvas.height = bitmap.height;
            const ctx = canvas.getContext('2d');
            if (!ctx) {
              bitmap.close();
              throw new Error('無法建立 Canvas 2D 讀取高程圖磚');
            }
            ctx.drawImage(bitmap, 0, 0);
            const imgData = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
            bitmap.close();
            tileDataMap.set(key, imgData);
          } finally {
            linked.cleanup();
          }
        })(),
      );
    }
  }

  await Promise.all(tileFetches);

  const halfSize = mapSize * 0.5;
  const step = mapSize / (gridCols - 1);
  const elevations = new Float32Array(gridCols * gridCols);
  let minMeters = Infinity;
  let maxMeters = -Infinity;

  for (let gz = 0; gz < gridCols; gz++) {
    const wz = -halfSize + gz * step;
    for (let gx = 0; gx < gridCols; gx++) {
      const wx = -halfSize + gx * step;
      const geo = worldToLatLon(wx, wz, lat, lon, spanMeters, mapSize);
      const tf = latLonToTileFloat(geo.lat, geo.lon, zoom);
      const tx = Math.max(txMin, Math.min(txMax, Math.floor(tf.tx)));
      const ty = Math.max(tyMin, Math.min(tyMax, Math.floor(tf.ty)));
      const imgData = tileDataMap.get(`${tx}_${ty}`);

      if (!imgData) {
        elevations[gz * gridCols + gx] = 5;
        continue;
      }

      const px = Math.max(0, Math.min(imgData.width - 1, Math.floor((tf.tx - tx) * imgData.width)));
      const py = Math.max(0, Math.min(imgData.height - 1, Math.floor((tf.ty - ty) * imgData.height)));
      const off = (py * imgData.width + px) * 4;
      const elev = decodeTerrariumPixel(
        imgData.data[off],
        imgData.data[off + 1],
        imgData.data[off + 2],
      );
      elevations[gz * gridCols + gx] = elev;
      if (elev < minMeters) minMeters = elev;
      if (elev > maxMeters) maxMeters = elev;
    }
  }

  return {
    elevations,
    minMeters: Number.isFinite(minMeters) ? Math.round(minMeters * 10) / 10 : 0,
    maxMeters: Number.isFinite(maxMeters) ? Math.round(maxMeters * 10) / 10 : 0,
  };
}

async function tryOverpassMirror(
  mirror: { name: string; url: string },
  body: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<{ ok: true; json: unknown } | { ok: false; error: string }> {
  const linked = linkTimeoutSignal(timeoutMs, signal);
  try {
    const resp = await fetch(mirror.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        Accept: 'application/json',
      },
      body,
      signal: linked.signal,
    });
    if (!resp.ok) {
      return { ok: false, error: `${mirror.name} HTTP ${resp.status}` };
    }
    const text = await resp.text();
    const trimmed = text.trim();
    if (!trimmed.startsWith('{')) {
      return { ok: false, error: `${mirror.name} 繁忙（非 JSON 回應）` };
    }
    const parsed = JSON.parse(text) as { elements?: unknown[]; remark?: string };
    if (parsed.remark && (!Array.isArray(parsed.elements) || parsed.elements.length === 0)) {
      return { ok: false, error: `${mirror.name} 查詢逾時` };
    }
    return { ok: true, json: parsed };
  } catch (err) {
    if (signal?.aborted) throw err;
    const isTimeout = err instanceof DOMException && err.name === 'AbortError';
    return {
      ok: false,
      error: `${mirror.name} ${isTimeout ? '連線逾時' : err instanceof Error ? err.message : '網路錯誤'}`,
    };
  } finally {
    linked.cleanup();
  }
}

/**
 * Fetches OpenStreetMap features from Overpass API mirrors with automatic fallback
 * and a lightweight emergency retry if standard queries hit gateway timeouts.
 */
async function fetchOverpassJson(
  bounds: GeoBounds,
  spanMeters: number,
  onProgress?: (msg: string) => void,
  signal?: AbortSignal,
): Promise<{ json: unknown; mirrorName: string; isLiteFallback: boolean }> {
  const stdQuery = buildOverpassQuery(bounds, spanMeters, 'standard');
  const stdBody = new URLSearchParams({ data: stdQuery }).toString();
  const mirrorTimeout = spanMeters > 5500 ? 32_000 : 24_000;
  const errors: string[] = [];

  for (const mirror of OVERPASS_MIRRORS) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    onProgress?.(`正在從 ${mirror.name} 擷取 OpenStreetMap 圖資...`);
    const res = await tryOverpassMirror(mirror, stdBody, mirrorTimeout, signal);
    if (res.ok) {
      return { json: res.json, mirrorName: mirror.name, isLiteFallback: false };
    }
    errors.push(res.error);
  }

  // Fallback pass: lightweight backbone-only query on primary mirrors
  const liteQuery = buildOverpassQuery(bounds, spanMeters, 'lite');
  const liteBody = new URLSearchParams({ data: liteQuery }).toString();
  for (const mirror of OVERPASS_MIRRORS.slice(0, 2)) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    onProgress?.(`切換精簡圖資模式重試 ${mirror.name}...`);
    const res = await tryOverpassMirror(mirror, liteBody, 18_000, signal);
    if (res.ok) {
      return { json: res.json, mirrorName: mirror.name, isLiteFallback: true };
    }
    errors.push(`${mirror.name}(精簡) 失敗`);
  }

  throw new Error(errors.join('；'));
}

/**
 * Fetches and parses real-world terrain (AWS Open Data) and/or city map (OpenStreetMap).
 */
export async function fetchRealWorldCity(
  preset: RealWorldCityPreset,
  mapSize: MapSizeOption,
  spanMeters: number,
  source: RealWorldDataSource,
  onProgress?: (msg: string) => void,
  signal?: AbortSignal,
): Promise<RealCityMapData> {
  const cacheKey = `${preset.lat.toFixed(4)},${preset.lon.toFixed(4)},${mapSize},${spanMeters},${source}`;
  const cached = cityCache.get(cacheKey);
  if (cached) {
    onProgress?.('已從快取載入圖資與高程');
    return cached;
  }

  const gridCols = Math.round(mapSize * 0.4) + 1;
  const needAws = source === 'osm_aws' || source === 'aws_dem_only';
  const needOsm = source === 'osm_aws' || source === 'osm_only';

  const bounds = computeBoundingBox(preset.lat, preset.lon, spanMeters);
  onProgress?.(
    needAws && needOsm
      ? '正在連線 AWS Open Data 高程與 OpenStreetMap 圖資...'
      : needAws
        ? '正在從 AWS Open Data 下載 Terrarium 地形圖磚...'
        : '正在從 OpenStreetMap Overpass 擷取道路與建築...',
  );

  const [awsRes, osmRes] = await Promise.allSettled([
    needAws
      ? fetchAwsTerrariumDem(preset.lat, preset.lon, spanMeters, mapSize, gridCols, signal)
      : Promise.resolve(null),
    needOsm ? fetchOverpassJson(bounds, spanMeters, onProgress, signal) : Promise.resolve(null),
  ]);

  if (signal?.aborted) {
    throw new DOMException('已取消圖資擷取', 'AbortError');
  }

  const sourcesUsed: string[] = [];
  const warnings: string[] = [];

  let demGridMeters: Float32Array | null = null;
  let demMinMeters: number | null = null;
  let demMaxMeters: number | null = null;

  if (needAws) {
    if (awsRes.status === 'fulfilled' && awsRes.value) {
      demGridMeters = awsRes.value.elevations;
      demMinMeters = awsRes.value.minMeters;
      demMaxMeters = awsRes.value.maxMeters;
      sourcesUsed.push('AWS Open Data (Terrarium DEM)');
    } else if (awsRes.status === 'rejected') {
      warnings.push(
        `AWS 地形下載失敗：${awsRes.reason instanceof Error ? awsRes.reason.message : '未知錯誤'}`,
      );
    }
  }

  let parsedOsm: Omit<RealCityMapData, 'preset' | 'source' | 'demGridMeters' | 'gridCols'> | null =
    null;

  if (needOsm) {
    if (osmRes.status === 'fulfilled' && osmRes.value) {
      parsedOsm = parseOverpassResponse(osmRes.value.json, {
        centerLat: preset.lat,
        centerLon: preset.lon,
        spanMeters,
        mapSize,
      });
      sourcesUsed.push(`OpenStreetMap (${osmRes.value.mirrorName})`);
      if (osmRes.value.isLiteFallback) {
        warnings.push('因公開伺服器繁忙，已自動改用精簡圖資模式載入主要道路、水系與分區');
      }
    } else if (osmRes.status === 'rejected') {
      warnings.push(
        `OSM 圖資下載失敗：${osmRes.reason instanceof Error ? osmRes.reason.message : '未知錯誤'}`,
      );
    }
  }

  if (sourcesUsed.length === 0) {
    throw new Error(warnings.join('；') || '無法連線取得任何外部圖資');
  }

  const baseParsed =
    parsedOsm ??
    parseOverpassResponse(
      { elements: [] },
      { centerLat: preset.lat, centerLon: preset.lon, spanMeters, mapSize },
    );

  const result: RealCityMapData = {
    ...baseParsed,
    preset,
    source,
    demGridMeters,
    gridCols,
    stats: {
      ...baseParsed.stats,
      demMinMeters,
      demMaxMeters,
      sourcesUsed,
      warnings,
    },
  };

  cityCache.set(cacheKey, result);
  return result;
}
