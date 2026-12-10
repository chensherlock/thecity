import type { MapSizeOption } from '../sim/TerrainData';
import {
  REAL_CITY_DEFAULT_SPAN_METERS,
  type RealWorldCityPreset,
  type RealWorldDataSource,
} from '../sim/realworld/CityPresets';
import {
  computeMercatorSamplingWindow,
  decodeTerrariumPixel,
  parseOverpassResponse,
  recommendedAwsDemZoom,
  type RealCityMapData,
} from '../sim/realworld/OsmParser';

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
      spanMeters: REAL_CITY_DEFAULT_SPAN_METERS,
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
 * Fetches AWS Open Data (Mapzen Terrarium) DEM tiles for the target sampling window
 * and samples exact meter elevations onto TerrainData's heightGrid coordinates.
 */
async function fetchAwsTerrariumDem(
  lat: number,
  lon: number,
  spanMeters: number,
  gridCols: number,
  signal?: AbortSignal,
): Promise<{ elevations: Float32Array; minMeters: number; maxMeters: number }> {
  const zoom = recommendedAwsDemZoom(lat, spanMeters);
  const win = computeMercatorSamplingWindow(lat, lon, spanMeters, zoom);
  const halfSpan = win.spanTiles * 0.5;
  const txStart = Math.floor(win.centerTx - halfSpan);
  const txEnd = Math.floor(win.centerTx + halfSpan - 1e-6);
  const tyStart = Math.max(0, Math.floor(win.centerTy - halfSpan));
  const tyEnd = Math.min(win.n - 1, Math.floor(win.centerTy + halfSpan - 1e-6));

  const uniqueTileCoords = new Map<string, { tx: number; ty: number }>();
  for (let ty = tyStart; ty <= tyEnd; ty++) {
    for (let txRaw = txStart; txRaw <= txEnd; txRaw++) {
      const tx = ((txRaw % win.n) + win.n) % win.n;
      const key = `${tx}_${ty}`;
      if (!uniqueTileCoords.has(key)) {
        uniqueTileCoords.set(key, { tx, ty });
      }
    }
  }

  const tileDataMap = new Map<string, ImageData>();
  const tileFetches: Array<Promise<void>> = [];

  for (const [key, { tx, ty }] of uniqueTileCoords) {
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

  await Promise.all(tileFetches);

  const elevations = new Float32Array(gridCols * gridCols);
  let minMeters = Infinity;
  let maxMeters = -Infinity;
  const denom = Math.max(1, gridCols - 1);

  for (let gz = 0; gz < gridCols; gz++) {
    const v = gz / denom - 0.5;
    const sampleTy = Math.max(0, Math.min(win.n - 1e-6, win.centerTy + v * win.spanTiles));
    const ty = Math.min(win.n - 1, Math.floor(sampleTy));
    for (let gx = 0; gx < gridCols; gx++) {
      const u = gx / denom - 0.5;
      const sampleTx = (((win.centerTx + u * win.spanTiles) % win.n) + win.n) % win.n;
      const tx = Math.floor(sampleTx) % win.n;
      const imgData = tileDataMap.get(`${tx}_${ty}`);

      if (!imgData) {
        elevations[gz * gridCols + gx] = 5;
        continue;
      }

      const px = Math.max(0, Math.min(imgData.width - 1, Math.floor((sampleTx - tx) * imgData.width)));
      const py = Math.max(0, Math.min(imgData.height - 1, Math.floor((sampleTy - ty) * imgData.height)));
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

/**
 * Fetches and parses real-world terrain solely from AWS Open Data (Terrarium DEM).
 */
export async function fetchRealWorldCity(
  preset: RealWorldCityPreset,
  mapSize: MapSizeOption,
  spanMeters: number,
  _source: RealWorldDataSource = 'aws_dem_only',
  onProgress?: (msg: string) => void,
  signal?: AbortSignal,
): Promise<RealCityMapData> {
  const cacheKey = `${preset.lat.toFixed(4)},${preset.lon.toFixed(4)},${mapSize},${spanMeters},aws_dem_only`;
  const cached = cityCache.get(cacheKey);
  if (cached) {
    onProgress?.('已從快取載入 AWS 地形高程');
    return cached;
  }

  const gridCols = Math.round(mapSize * 0.4) + 1;
  onProgress?.('正在從 AWS Open Data 下載 Terrarium 地形圖磚...');

  const awsVal = await fetchAwsTerrariumDem(
    preset.lat,
    preset.lon,
    spanMeters,
    gridCols,
    signal,
  );

  if (signal?.aborted) {
    throw new DOMException('已取消圖資擷取', 'AbortError');
  }

  const baseParsed = parseOverpassResponse(
    { elements: [] },
    { centerLat: preset.lat, centerLon: preset.lon, spanMeters, mapSize },
  );

  const result: RealCityMapData = {
    ...baseParsed,
    preset,
    source: 'aws_dem_only',
    demGridMeters: awsVal.elevations,
    gridCols,
    stats: {
      ...baseParsed.stats,
      demMinMeters: awsVal.minMeters,
      demMaxMeters: awsVal.maxMeters,
      sourcesUsed: ['AWS Open Data (Terrarium DEM)'],
      warnings: [],
    },
  };

  cityCache.set(cacheKey, result);
  return result;
}
