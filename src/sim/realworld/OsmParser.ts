import type { MapSizeOption } from '../TerrainData';
import type { RoadType, Vec2 } from '../road/RoadTypes';
import type { ServiceType } from '../services/ServiceTypes';
import type { ActiveZoneType, BuildingLevel } from '../zoning/ZoneTypes';
import type { RealWorldCityPreset, RealWorldDataSource } from './CityPresets';

export interface GeoBounds {
  south: number;
  west: number;
  north: number;
  east: number;
}

export interface ImportedRoadPolyline {
  type: RoadType;
  points: Vec2[];
  isBridge: boolean;
  priority: number;
}

export interface ImportedBuildingHint {
  x: number;
  z: number;
  zone: ActiveZoneType;
  level: BuildingLevel;
  isSupertall: boolean;
}

export interface ImportedLandusePolygon {
  polygon: Vec2[];
  zone: ActiveZoneType;
}

export interface ImportedServiceHint {
  x: number;
  z: number;
  type: ServiceType;
  priority: number;
}

export interface ImportedCityStats {
  rawOsmElements: number;
  roadWays: number;
  waterFeatures: number;
  buildingFootprints: number;
  poiCount: number;
  demMinMeters: number | null;
  demMaxMeters: number | null;
  sourcesUsed: string[];
  warnings: string[];
}

export interface RealCityMapData {
  preset: RealWorldCityPreset;
  mapSize: MapSizeOption;
  spanMeters: number;
  source: RealWorldDataSource;
  demGridMeters: Float32Array | null;
  gridCols: number;
  roads: ImportedRoadPolyline[];
  waterPolygons: Vec2[][];
  waterLines: Array<{ points: Vec2[]; halfWidth: number }>;
  landusePolygons: ImportedLandusePolygon[];
  buildings: ImportedBuildingHint[];
  services: ImportedServiceHint[];
  stats: ImportedCityStats;
}

const EARTH_METERS_PER_DEG_LAT = 111_320;
export const EARTH_EQUATORIAL_CIRCUMFERENCE_METERS = 40_075_017;

/**
 * Formats a real-world sampling span in kilometers with clean precision.
 */
export function formatSpanKm(spanMeters: number): string {
  if (spanMeters < 10_000) {
    return `${(spanMeters / 1000).toFixed(1)} km`;
  }
  return `${Math.round(spanMeters / 1000).toLocaleString()} km`;
}

export function computeBoundingBox(lat: number, lon: number, spanMeters: number): GeoBounds {
  const halfM = spanMeters * 0.5;
  const latRad = (lat * Math.PI) / 180;
  const metersPerDegLon = Math.max(10_000, EARTH_METERS_PER_DEG_LAT * Math.cos(latRad));
  const dLat = halfM / EARTH_METERS_PER_DEG_LAT;
  const dLon = halfM / metersPerDegLon;
  return {
    south: lat - dLat,
    west: lon - dLon,
    north: lat + dLat,
    east: lon + dLon,
  };
}

/**
 * Projects WGS84 lat/lon to local world (X = East, Z = South, centered at origin).
 */
export function latLonToWorld(
  lat: number,
  lon: number,
  centerLat: number,
  centerLon: number,
  spanMeters: number,
  mapSize: number,
): Vec2 {
  const cosLat = Math.max(0.15, Math.cos((centerLat * Math.PI) / 180));
  const metersEast = (lon - centerLon) * EARTH_METERS_PER_DEG_LAT * cosLat;
  const metersNorth = (lat - centerLat) * EARTH_METERS_PER_DEG_LAT;
  const scale = mapSize / Math.max(200, spanMeters);
  return {
    x: metersEast * scale,
    z: -metersNorth * scale,
  };
}

/**
 * Converts world (x, z) back to approximate WGS84 lat/lon for AWS elevation tile lookup.
 */
export function worldToLatLon(
  x: number,
  z: number,
  centerLat: number,
  centerLon: number,
  spanMeters: number,
  mapSize: number,
): { lat: number; lon: number } {
  const scale = mapSize / Math.max(200, spanMeters);
  const metersEast = x / scale;
  const metersNorth = -z / scale;
  const cosLat = Math.max(0.15, Math.cos((centerLat * Math.PI) / 180));
  return {
    lat: centerLat + metersNorth / EARTH_METERS_PER_DEG_LAT,
    lon: centerLon + metersEast / (EARTH_METERS_PER_DEG_LAT * cosLat),
  };
}

/**
 * Floating-point Web Mercator slippy-map tile coordinates at zoom z.
 */
export function latLonToTileFloat(
  lat: number,
  lon: number,
  zoom: number,
): { tx: number; ty: number } {
  const n = Math.pow(2, zoom);
  const clampedLat = Math.max(-85.0511, Math.min(85.0511, lat));
  const latRad = (clampedLat * Math.PI) / 180;
  const tx = ((lon + 180) / 360) * n;
  const ty =
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  return { tx, ty };
}

/**
 * Inverse Web Mercator projection from floating-point tile coordinates back to WGS84 lat/lon.
 */
export function tileFloatToLatLon(
  tx: number,
  ty: number,
  zoom: number,
): { lat: number; lon: number } {
  const n = Math.pow(2, zoom);
  const clampedTy = Math.max(0, Math.min(n, ty));
  const rawLon = (tx / n) * 360 - 180;
  // Normalize longitude cleanly into [-180, 180)
  const lon = ((((rawLon + 180) % 360) + 360) % 360) - 180;
  const mercN = Math.PI - (2 * Math.PI * clampedTy) / n;
  const latRad = Math.atan(Math.sinh(mercN));
  const lat = Math.max(-85.0511, Math.min(85.0511, (latRad * 180) / Math.PI));
  return { lat, lon };
}

/**
 * Ground resolution in meters per 256px Web Mercator tile pixel at latitude and zoom.
 */
export function metersPerPixelAtLat(lat: number, zoom: number): number {
  const cosLat = Math.max(0.15, Math.cos((lat * Math.PI) / 180));
  return (156543.03392 * cosLat) / Math.pow(2, zoom);
}

/**
 * Computes a Web Mercator sampling window centered around (lat, lon) for a given span,
 * clamping vertically so planetary-scale spans (up to 40,075 km) cover the full Mercator globe.
 */
export function computeMercatorSamplingWindow(
  lat: number,
  lon: number,
  spanMeters: number,
  zoom: number,
): { n: number; centerTx: number; centerTy: number; spanTiles: number } {
  const n = Math.pow(2, zoom);
  const clampedSpan = Math.max(200, Math.min(EARTH_EQUATORIAL_CIRCUMFERENCE_METERS, spanMeters));
  const rawCos = Math.max(0.15, Math.cos((lat * Math.PI) / 180));
  const globalBlend = Math.max(0, Math.min(1, (clampedSpan - 2_000_000) / 18_000_000));
  const effectiveCos = rawCos * (1 - globalBlend) + globalBlend;
  const spanTiles = Math.min(
    n,
    (clampedSpan / (EARTH_EQUATORIAL_CIRCUMFERENCE_METERS * effectiveCos)) * n,
  );
  const centerTf = latLonToTileFloat(lat, lon, zoom);
  const halfSpan = spanTiles * 0.5;
  const centerTy =
    spanTiles >= n
      ? n * 0.5
      : Math.max(halfSpan, Math.min(n - halfSpan, centerTf.ty));
  return { n, centerTx: centerTf.tx, centerTy, spanTiles };
}

/**
 * Converts a dragged Web Mercator tile bounding box [tx0..tx1, ty0..ty1] at `zoom`
 * back into the centered square real-world sampling location and spanMeters.
 */
export function computeSelectionFromTileBox(
  tx0: number,
  ty0: number,
  tx1: number,
  ty1: number,
  zoom: number,
  minSpanMeters = 1200,
): { lat: number; lon: number; spanMeters: number } {
  const n = Math.pow(2, zoom);
  const clampedTy0 = Math.max(0, Math.min(n, ty0));
  const clampedTy1 = Math.max(0, Math.min(n, ty1));
  const midTx = (tx0 + tx1) * 0.5;
  const midTy = (clampedTy0 + clampedTy1) * 0.5;
  const center = tileFloatToLatLon(midTx, midTy, zoom);
  const lat = Math.max(-80, Math.min(80, center.lat));

  const spanTiles = Math.min(
    n,
    Math.max(Math.abs(tx1 - tx0), Math.abs(clampedTy1 - clampedTy0)),
  );
  const rawCos = Math.max(0.15, Math.cos((lat * Math.PI) / 180));
  let spanMeters = (spanTiles / n) * EARTH_EQUATORIAL_CIRCUMFERENCE_METERS * rawCos;
  for (let iter = 0; iter < 3; iter++) {
    const globalBlend = Math.max(0, Math.min(1, (spanMeters - 2_000_000) / 18_000_000));
    const effectiveCos = rawCos * (1 - globalBlend) + globalBlend;
    spanMeters = (spanTiles / n) * EARTH_EQUATORIAL_CIRCUMFERENCE_METERS * effectiveCos;
  }

  let rounded: number;
  if (spanMeters < 10_000) {
    rounded = Math.round(spanMeters / 200) * 200;
  } else if (spanMeters < 100_000) {
    rounded = Math.round(spanMeters / 1000) * 1000;
  } else if (spanMeters < 1_000_000) {
    rounded = Math.round(spanMeters / 10_000) * 10_000;
  } else {
    rounded = Math.round(spanMeters / 50_000) * 50_000;
  }

  return {
    lat,
    lon: center.lon,
    spanMeters: Math.max(minSpanMeters, Math.min(EARTH_EQUATORIAL_CIRCUMFERENCE_METERS, rounded)),
  };
}

/**
 * Selects an AWS Terrarium DEM zoom level whose 256px tiles keep tile requests bounded (<= ~16)
 * at every scale from 1.2 km neighborhoods up to the full 40,075 km Earth span.
 */
export function recommendedAwsDemZoom(lat: number, spanMeters: number): number {
  const clampedSpan = Math.max(200, Math.min(EARTH_EQUATORIAL_CIRCUMFERENCE_METERS, spanMeters));
  const rawCos = Math.max(0.2, Math.cos((lat * Math.PI) / 180));
  const globalBlend = Math.max(0, Math.min(1, (clampedSpan - 2_000_000) / 18_000_000));
  const effectiveCos = rawCos * (1 - globalBlend) + globalBlend;
  const rawZoom = Math.round(Math.log2((156543.03392 * effectiveCos * 320) / clampedSpan));
  return Math.max(1, Math.min(13, rawZoom));
}

/**
 * Picks a comfortable initial slippy-map zoom level for a given real-world span.
 */
export function recommendedZoomForSpan(spanMeters: number): number {
  if (spanMeters <= 2200) return 13;
  if (spanMeters <= 4500) return 12;
  if (spanMeters <= 8000) return 11;
  if (spanMeters <= 16_000) return 10;
  if (spanMeters <= 35_000) return 9;
  if (spanMeters <= 75_000) return 8;
  if (spanMeters <= 160_000) return 7;
  if (spanMeters <= 350_000) return 6;
  if (spanMeters <= 750_000) return 5;
  if (spanMeters <= 1_600_000) return 4;
  if (spanMeters <= 3_500_000) return 3;
  if (spanMeters <= 8_000_000) return 2;
  if (spanMeters <= 20_000_000) return 1;
  return 0;
}

/**
 * Decodes AWS Open Data Mapzen Terrarium RGB elevation in meters.
 */
export function decodeTerrariumPixel(r: number, g: number, b: number): number {
  return r * 256 + g + b / 256 - 32768;
}

export function pointInPolygon(pt: Vec2, poly: Vec2[]): boolean {
  if (poly.length < 3) return false;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const zi = poly[i].z;
    const xj = poly[j].x;
    const zj = poly[j].z;
    const intersects =
      zi > pt.z !== zj > pt.z &&
      pt.x < ((xj - xi) * (pt.z - zi)) / (zj - zi + 1e-12) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

function perpDistSq(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const lenSq = dx * dx + dz * dz;
  if (lenSq < 1e-9) {
    return (p.x - a.x) * (p.x - a.x) + (p.z - a.z) * (p.z - a.z);
  }
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / lenSq));
  const px = a.x + dx * t;
  const pz = a.z + dz * t;
  return (p.x - px) * (p.x - px) + (p.z - pz) * (p.z - pz);
}

/**
 * Ramer-Douglas-Peucker polyline simplification in world meters.
 */
export function rdpSimplify(points: Vec2[], epsilon: number): Vec2[] {
  if (points.length <= 2) return points.slice();
  const epsSq = epsilon * epsilon;
  let maxDistSq = 0;
  let maxIdx = 0;
  const first = points[0];
  const last = points[points.length - 1];

  for (let i = 1; i < points.length - 1; i++) {
    const dSq = perpDistSq(points[i], first, last);
    if (dSq > maxDistSq) {
      maxDistSq = dSq;
      maxIdx = i;
    }
  }

  if (maxDistSq > epsSq) {
    const left = rdpSimplify(points.slice(0, maxIdx + 1), epsilon);
    const right = rdpSimplify(points.slice(maxIdx), epsilon);
    return [...left.slice(0, -1), ...right];
  }
  return [first, last];
}

export type OverpassQueryDetail = 'standard' | 'lite';

export function buildOverpassQuery(
  bounds: GeoBounds,
  spanMeters = 1800,
  detail: OverpassQueryDetail = 'standard',
): string {
  const b = `${bounds.south.toFixed(5)},${bounds.west.toFixed(5)},${bounds.north.toFixed(5)},${bounds.east.toFixed(5)}`;

  if (detail === 'lite') {
    // Emergency lightweight fallback: backbone roads, main rivers/water, landuse & key POIs only
    return `[out:json][timeout:15][maxsize:4194304][bbox:${b}];
(
  way["highway"~"^(motorway|trunk|primary|secondary)$"];
  way["railway"~"^(subway|light_rail|monorail)$"];
);
out geom(${b}) qt 120;
(
  way["natural"="water"];
  way["waterway"~"^(river|riverbank|canal)$"];
  way["landuse"~"^(residential|commercial|retail|industrial)$"];
);
out geom(${b}) qt 60;
(
  nw["amenity"~"^(hospital|university|townhall|ferry_terminal)$"];
  nw["leisure"="stadium"];
  nw["railway"="station"];
  nw["aeroway"~"^(aerodrome|helipad)$"];
);
out center qt 80;`;
  }

  if (spanMeters > 5500) {
    // Macro (5.6–10 km): clipped backbone geometry + centroid-only skyscrapers & regional POIs
    return `[out:json][timeout:28][maxsize:8388608][bbox:${b}];
(
  way["highway"~"^(motorway|trunk|primary|secondary|motorway_link|trunk_link)$"];
  way["railway"~"^(subway|light_rail|monorail|rail)$"];
);
out geom(${b}) qt 180;
(
  way["natural"="water"];
  way["waterway"~"^(river|riverbank|canal)$"];
  way["landuse"~"^(residential|commercial|retail|industrial|reservoir|basin)$"];
);
out geom(${b}) qt 80;
(
  way["building"]["height"];
  way["building"="skyscraper"];
  nw["amenity"~"^(hospital|university|townhall|ferry_terminal)$"];
  nw["leisure"="stadium"];
  nw["railway"="station"];
  nw["aeroway"~"^(aerodrome|helipad)$"];
  nw["power"="plant"];
);
out center qt 240;`;
  }

  if (spanMeters > 2500) {
    // Mid-range (2.6–5.5 km): arterials + tertiary roads, water/landuse & centroid buildings/POIs
    return `[out:json][timeout:24][maxsize:8388608][bbox:${b}];
(
  way["highway"~"^(motorway|trunk|primary|secondary|tertiary|motorway_link|trunk_link)$"];
  way["railway"~"^(subway|light_rail|monorail|rail)$"];
);
out geom(${b}) qt 160;
(
  way["natural"="water"];
  way["waterway"~"^(river|riverbank|canal)$"];
  way["landuse"~"^(residential|commercial|retail|industrial|reservoir|basin)$"];
);
out geom(${b}) qt 80;
(
  way["building"]["height"];
  way["building"]["building:levels"];
  nw["amenity"~"^(hospital|clinic|school|college|university|fire_station|police|townhall|ferry_terminal)$"];
  nw["leisure"~"^(park|stadium)$"];
  nw["railway"~"^(station|subway_entrance)$"];
  nw["aeroway"~"^(aerodrome|helipad)$"];
  nw["power"="plant"];
);
out center qt 240;`;
  }

  return `[out:json][timeout:20][maxsize:8388608][bbox:${b}];
(
  way["highway"~"^(motorway|trunk|primary|secondary|tertiary|residential|unclassified|living_street)$"];
  way["railway"~"^(subway|light_rail|monorail)$"];
);
out geom(${b}) qt 160;
(
  way["natural"="water"];
  way["waterway"~"^(river|riverbank|canal|stream)$"];
  way["landuse"~"^(residential|commercial|retail|industrial|reservoir|basin)$"];
);
out geom(${b}) qt 80;
(
  way["building"];
  nw["amenity"~"^(hospital|clinic|school|college|university|fire_station|police|townhall|ferry_terminal)$"];
  nw["leisure"~"^(park|stadium)$"];
  nw["railway"~"^(station|subway_entrance)$"];
  node["highway"="bus_stop"];
  nw["aeroway"~"^(aerodrome|helipad)$"];
  nw["power"="plant"];
);
out center qt 240;`;
}

interface OsmLatLon {
  lat: number;
  lon: number;
}

interface OsmElement {
  type?: string;
  id?: number;
  lat?: number;
  lon?: number;
  center?: OsmLatLon;
  tags?: Record<string, string>;
  geometry?: OsmLatLon[];
  members?: Array<{ type?: string; role?: string; geometry?: OsmLatLon[] }>;
}

function classifyRoad(tags: Record<string, string>): {
  type: RoadType;
  isBridge: boolean;
  priority: number;
} | null {
  const hw = tags.highway;
  const rw = tags.railway;
  const isBridge = tags.bridge === 'yes' || tags.bridge === 'viaduct';
  const layerNum = tags.layer ? Number(tags.layer) : 0;

  if (rw === 'subway' || rw === 'light_rail' || rw === 'monorail' || rw === 'rail') {
    if (tags.tunnel === 'yes') return null; // Keep above-ground / viaduct rails visible
    return { type: 'metro_track', isBridge, priority: 85 };
  }

  if (!hw) return null;
  if (hw === 'motorway' || hw === 'trunk' || hw === 'motorway_link' || hw === 'trunk_link') {
    if (tags.tunnel === 'yes') return null;
    if (isBridge || (Number.isFinite(layerNum) && layerNum >= 1)) {
      return { type: 'road_elevated', isBridge: true, priority: hw === 'motorway' || hw === 'trunk' ? 100 : 92 };
    }
    return { type: 'road_4lane', isBridge: false, priority: hw === 'motorway' || hw === 'trunk' ? 98 : 90 };
  }
  if (hw === 'primary' || hw === 'secondary') {
    return { type: 'road_4lane', isBridge, priority: 88 };
  }
  if (
    hw === 'tertiary' ||
    hw === 'residential' ||
    hw === 'unclassified' ||
    hw === 'living_street'
  ) {
    return { type: 'road_2lane', isBridge, priority: 60 };
  }
  return null;
}

function classifyLanduse(tags: Record<string, string>): ActiveZoneType | null {
  const lu = tags.landuse ?? '';
  if (lu === 'residential') return 'residential';
  if (lu === 'commercial' || lu === 'retail') return 'commercial';
  if (lu === 'industrial') return 'industrial';
  return null;
}

function inferBuildingInfo(tags: Record<string, string>): {
  zone: ActiveZoneType;
  level: BuildingLevel;
  isSupertall: boolean;
} {
  const b = (tags.building ?? '').toLowerCase();
  const amenity = (tags.amenity ?? '').toLowerCase();

  let zone: ActiveZoneType = 'commercial';
  if (
    b === 'apartments' ||
    b === 'residential' ||
    b === 'house' ||
    b === 'detached' ||
    b === 'semidetached_house' ||
    b === 'terrace' ||
    b === 'dormitory'
  ) {
    zone = 'residential';
  } else if (
    b === 'industrial' ||
    b === 'warehouse' ||
    b === 'factory' ||
    b === 'manufacture'
  ) {
    zone = 'industrial';
  } else if (
    b === 'commercial' ||
    b === 'office' ||
    b === 'retail' ||
    b === 'hotel' ||
    b === 'supermarket' ||
    b === 'skyscraper' ||
    amenity === 'bank'
  ) {
    zone = 'commercial';
  }

  const rawLevels = tags['building:levels'] ? Number.parseFloat(tags['building:levels']) : NaN;
  const rawHeight = tags.height
    ? Number.parseFloat(tags.height.replace(/[^\d.-]/g, ''))
    : NaN;

  const estMeters = Number.isFinite(rawHeight)
    ? rawHeight
    : Number.isFinite(rawLevels)
      ? rawLevels * 3.3
      : b === 'apartments'
        ? 18
        : b === 'office' || b === 'commercial'
          ? 24
          : 9;

  let level: BuildingLevel = 1;
  if (estMeters >= 52 || (Number.isFinite(rawLevels) && rawLevels >= 16)) {
    level = 4;
  } else if (estMeters >= 26 || (Number.isFinite(rawLevels) && rawLevels >= 8)) {
    level = 3;
  } else if (estMeters >= 13 || (Number.isFinite(rawLevels) && rawLevels >= 4)) {
    level = 2;
  }

  const isSupertall =
    estMeters >= 95 || (Number.isFinite(rawLevels) && rawLevels >= 28);

  if (b === 'yes' && level <= 2 && zone === 'commercial') {
    // Generic footprints with <= 2 levels lean residential when ambiguous
    zone = estMeters < 11 ? 'residential' : 'commercial';
  }

  return { zone, level, isSupertall };
}

function classifyService(tags: Record<string, string>): {
  type: ServiceType;
  priority: number;
} | null {
  const amenity = tags.amenity;
  const leisure = tags.leisure;
  const railway = tags.railway;
  const highway = tags.highway;
  const aeroway = tags.aeroway;
  const power = tags.power;

  if (amenity === 'hospital') return { type: 'hospital', priority: 95 };
  if (amenity === 'clinic') return { type: 'clinic', priority: 75 };
  if (amenity === 'university' || amenity === 'college') {
    return { type: 'university', priority: 90 };
  }
  if (amenity === 'school') return { type: 'school', priority: 72 };
  if (amenity === 'fire_station') return { type: 'fire', priority: 84 };
  if (amenity === 'police') return { type: 'police', priority: 84 };
  if (amenity === 'townhall') return { type: 'city_hall', priority: 98 };
  if (amenity === 'ferry_terminal') return { type: 'ferry_pier', priority: 92 };
  if (leisure === 'stadium') return { type: 'stadium', priority: 94 };
  if (leisure === 'park') return { type: 'park', priority: 55 };
  if (railway === 'station' || railway === 'subway_entrance') {
    return { type: 'metro_station', priority: 88 };
  }
  if (highway === 'bus_stop') return { type: 'bus_stop', priority: 50 };
  if (aeroway === 'aerodrome') return { type: 'airport', priority: 99 };
  if (aeroway === 'helipad') return { type: 'helipad', priority: 80 };
  if (power === 'plant') {
    const src = (tags['plant:source'] ?? '').toLowerCase();
    if (src.includes('solar')) return { type: 'power_solar', priority: 86 };
    if (src.includes('wind')) return { type: 'power', priority: 86 };
    if (src.includes('hydro')) return { type: 'power_hydro', priority: 86 };
    if (src.includes('nuclear')) return { type: 'power_nuclear', priority: 86 };
    return { type: 'power_coal', priority: 86 };
  }
  return null;
}

function getElementCentroid(
  el: OsmElement,
  centerLat: number,
  centerLon: number,
  spanMeters: number,
  mapSize: number,
): Vec2 | null {
  if (typeof el.lat === 'number' && typeof el.lon === 'number') {
    return latLonToWorld(el.lat, el.lon, centerLat, centerLon, spanMeters, mapSize);
  }
  if (el.center && typeof el.center.lat === 'number' && typeof el.center.lon === 'number') {
    return latLonToWorld(el.center.lat, el.center.lon, centerLat, centerLon, spanMeters, mapSize);
  }
  const geom = el.geometry;
  if (Array.isArray(geom) && geom.length > 0) {
    let sumLat = 0;
    let sumLon = 0;
    for (const pt of geom) {
      sumLat += pt.lat;
      sumLon += pt.lon;
    }
    return latLonToWorld(
      sumLat / geom.length,
      sumLon / geom.length,
      centerLat,
      centerLon,
      spanMeters,
      mapSize,
    );
  }
  return null;
}

function clipPolylineToMap(points: Vec2[], maxCoord: number): Vec2[] {
  return points.filter((p) => Math.abs(p.x) <= maxCoord && Math.abs(p.z) <= maxCoord);
}

/**
 * Parses an Overpass API JSON payload into local world geometry & city state hints.
 */
export function parseOverpassResponse(
  raw: unknown,
  params: { centerLat: number; centerLon: number; spanMeters: number; mapSize: number },
): Omit<RealCityMapData, 'preset' | 'source' | 'demGridMeters' | 'gridCols'> {
  const { centerLat, centerLon, spanMeters, mapSize } = params;
  const halfSize = mapSize * 0.5;
  const marginCoord = halfSize - 10;
  const scale = mapSize / Math.max(200, spanMeters);

  const elements: OsmElement[] =
    raw && typeof raw === 'object' && Array.isArray((raw as { elements?: unknown }).elements)
      ? ((raw as { elements: OsmElement[] }).elements)
      : [];

  const roads: ImportedRoadPolyline[] = [];
  const waterPolygons: Vec2[][] = [];
  const waterLines: Array<{ points: Vec2[]; halfWidth: number }> = [];
  const landusePolygons: ImportedLandusePolygon[] = [];
  const buildings: ImportedBuildingHint[] = [];
  const services: ImportedServiceHint[] = [];

  for (const el of elements) {
    const tags = el.tags;
    if (!tags) continue;

    // 1. Relations (e.g., water lakes / rivers)
    if (el.type === 'relation' && Array.isArray(el.members)) {
      if (tags.natural === 'water' || tags.waterway === 'riverbank') {
        for (const mem of el.members) {
          if (mem.role === 'outer' && Array.isArray(mem.geometry) && mem.geometry.length >= 3) {
            const poly = rdpSimplify(
              mem.geometry.map((g) =>
                latLonToWorld(g.lat, g.lon, centerLat, centerLon, spanMeters, mapSize),
              ),
              1.8,
            );
            if (poly.length >= 3) {
              waterPolygons.push(poly);
            }
          }
        }
      }
    }

    // 2. Ways (roads, water, landuse, buildings)
    if (el.type === 'way' && Array.isArray(el.geometry) && el.geometry.length >= 2) {
      const roadClass = classifyRoad(tags);
      if (roadClass) {
        const projected = el.geometry.map((g) =>
          latLonToWorld(g.lat, g.lon, centerLat, centerLon, spanMeters, mapSize),
        );
        const clipped = clipPolylineToMap(rdpSimplify(projected, 2.3), marginCoord);
        if (clipped.length >= 2) {
          roads.push({
            type: roadClass.type,
            points: clipped,
            isBridge: roadClass.isBridge,
            priority: roadClass.priority,
          });
        }
        continue;
      }

      if (
        tags.natural === 'water' ||
        tags.waterway === 'riverbank' ||
        tags.landuse === 'reservoir' ||
        tags.landuse === 'basin'
      ) {
        if (el.geometry.length >= 3) {
          const poly = rdpSimplify(
            el.geometry.map((g) =>
              latLonToWorld(g.lat, g.lon, centerLat, centerLon, spanMeters, mapSize),
            ),
            1.8,
          );
          if (poly.length >= 3) waterPolygons.push(poly);
        }
        continue;
      }

      if (tags.waterway === 'river' || tags.waterway === 'canal' || tags.waterway === 'stream') {
        const line = rdpSimplify(
          el.geometry.map((g) =>
            latLonToWorld(g.lat, g.lon, centerLat, centerLon, spanMeters, mapSize),
          ),
          2.0,
        );
        if (line.length >= 2) {
          const rawW = tags.waterway === 'river' ? 32 : tags.waterway === 'canal' ? 18 : 10;
          waterLines.push({
            points: line,
            halfWidth: Math.max(2.6, Math.min(14, rawW * 0.5 * scale)),
          });
        }
        continue;
      }

      const luZone = classifyLanduse(tags);
      if (luZone && el.geometry.length >= 3 && landusePolygons.length < 180) {
        const poly = rdpSimplify(
          el.geometry.map((g) =>
            latLonToWorld(g.lat, g.lon, centerLat, centerLon, spanMeters, mapSize),
          ),
          2.5,
        );
        if (poly.length >= 3) {
          landusePolygons.push({ polygon: poly, zone: luZone });
        }
      }
    }

    // 2b. Buildings (works for both out geom ways and lightweight out center ways)
    if (el.type === 'way' && tags.building && buildings.length < 650) {
      const centroid = getElementCentroid(el, centerLat, centerLon, spanMeters, mapSize);
      if (
        centroid &&
        Math.abs(centroid.x) <= marginCoord &&
        Math.abs(centroid.z) <= marginCoord
      ) {
        const info = inferBuildingInfo(tags);
        buildings.push({
          x: centroid.x,
          z: centroid.z,
          zone: info.zone,
          level: info.level,
          isSupertall: info.isSupertall,
        });
      }
    }

    // 3. POIs (node / way / relation)
    const svc = classifyService(tags);
    if (svc) {
      const centroid = getElementCentroid(el, centerLat, centerLon, spanMeters, mapSize);
      if (
        centroid &&
        Math.abs(centroid.x) <= marginCoord &&
        Math.abs(centroid.z) <= marginCoord
      ) {
        services.push({
          x: centroid.x,
          z: centroid.z,
          type: svc.type,
          priority: svc.priority,
        });
      }
    }
  }

  // Promote up to 4 well-spaced supertall skyscrapers to skyscraper landmark hints
  let supertallCount = 0;
  const supertallSpots: Vec2[] = [];
  for (const b of buildings) {
    if (!b.isSupertall || supertallCount >= 4) continue;
    if (supertallSpots.some((p) => Math.hypot(p.x - b.x, p.z - b.z) < 26)) continue;
    supertallSpots.push({ x: b.x, z: b.z });
    services.push({
      x: b.x,
      z: b.z,
      type: supertallCount % 2 === 1 ? 'skyscraper_twin' : 'skyscraper',
      priority: 91,
    });
    supertallCount += 1;
  }

  roads.sort((a, b) => b.priority - a.priority);
  services.sort((a, b) => b.priority - a.priority);

  const roadCap = spanMeters > 5500 ? 160 : 140;
  const cappedRoads = roads.slice(0, roadCap);
  const cappedServices = services.slice(0, 48);

  return {
    mapSize: (mapSize === 240 || mapSize === 440 ? mapSize : 320) as MapSizeOption,
    spanMeters,
    roads: cappedRoads,
    waterPolygons,
    waterLines,
    landusePolygons,
    buildings: buildings.slice(0, 480),
    services: cappedServices,
    stats: {
      rawOsmElements: elements.length,
      roadWays: cappedRoads.length,
      waterFeatures: waterPolygons.length + waterLines.length,
      buildingFootprints: buildings.length,
      poiCount: cappedServices.length,
      demMinMeters: null,
      demMaxMeters: null,
      sourcesUsed: [],
      warnings: [],
    },
  };
}
