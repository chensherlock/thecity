import { describe, expect, it } from 'vitest';
import { WorldState } from '../WorldState';
import { REAL_CITY_MAX_SPAN_METERS, REAL_WORLD_CITY_PRESETS } from './CityPresets';
import {
  buildOverpassQuery,
  computeBoundingBox,
  computeMercatorSamplingWindow,
  decodeTerrariumPixel,
  formatSpanKm,
  latLonToTileFloat,
  latLonToWorld,
  metersPerPixelAtLat,
  parseOverpassResponse,
  pointInPolygon,
  rdpSimplify,
  recommendedAwsDemZoom,
  recommendedZoomForSpan,
  tileFloatToLatLon,
  worldToLatLon,
  type RealCityMapData,
} from './OsmParser';
import { buildCustomTerrainGrid } from './RealCityBuilder';

describe('Real-world OSM & AWS Open Data import', () => {
  it('projects coordinates accurately, decodes AWS Terrarium pixels, and simplifies polylines', () => {
    const centerLat = 25.0418;
    const centerLon = 121.5645;
    const spanMeters = 1800;
    const mapSize = 320;

    const bounds = computeBoundingBox(centerLat, centerLon, spanMeters);
    expect(bounds.north).toBeGreaterThan(centerLat);
    expect(bounds.south).toBeLessThan(centerLat);
    expect(bounds.east).toBeGreaterThan(centerLon);
    expect(bounds.west).toBeLessThan(centerLon);

    const origin = latLonToWorld(centerLat, centerLon, centerLat, centerLon, spanMeters, mapSize);
    expect(origin.x).toBeCloseTo(0, 6);
    expect(origin.z).toBeCloseTo(0, 6);

    const ne = latLonToWorld(bounds.north, bounds.east, centerLat, centerLon, spanMeters, mapSize);
    expect(ne.x).toBeGreaterThan(100);
    expect(ne.z).toBeLessThan(-100);

    const back = worldToLatLon(ne.x, ne.z, centerLat, centerLon, spanMeters, mapSize);
    expect(back.lat).toBeCloseTo(bounds.north, 4);
    expect(back.lon).toBeCloseTo(bounds.east, 4);

    const tf = latLonToTileFloat(centerLat, centerLon, 13);
    expect(tf.tx).toBeGreaterThan(6800);
    expect(tf.ty).toBeGreaterThan(3400);

    const inv = tileFloatToLatLon(tf.tx, tf.ty, 13);
    expect(inv.lat).toBeCloseTo(centerLat, 5);
    expect(inv.lon).toBeCloseTo(centerLon, 5);

    // Longitude wrapping beyond 180 deg
    const wrapped = tileFloatToLatLon(Math.pow(2, 4) + 1.5, 4, 4);
    expect(wrapped.lon).toBeGreaterThanOrEqual(-180);
    expect(wrapped.lon).toBeLessThan(180);

    expect(metersPerPixelAtLat(0, 12)).toBeCloseTo(156543.03392 / 4096, 3);
    expect(recommendedZoomForSpan(1800)).toBe(13);
    expect(recommendedZoomForSpan(3500)).toBe(12);
    expect(recommendedZoomForSpan(6000)).toBe(11);
    expect(recommendedZoomForSpan(10000)).toBe(10);

    // Terrarium: (R*256 + G + B/256) - 32768
    expect(decodeTerrariumPixel(128, 0, 0)).toBeCloseTo(0, 5);
    expect(decodeTerrariumPixel(128, 42, 128)).toBeCloseTo(42.5, 4);
    expect(decodeTerrariumPixel(127, 250, 0)).toBeCloseTo(-6, 4);

    const square = [
      { x: -10, z: -10 },
      { x: 10, z: -10 },
      { x: 10, z: 10 },
      { x: -10, z: 10 },
    ];
    expect(pointInPolygon({ x: 0, z: 0 }, square)).toBe(true);
    expect(pointInPolygon({ x: 25, z: 0 }, square)).toBe(false);

    const line = [
      { x: 0, z: 0 },
      { x: 25, z: 0.2 },
      { x: 50, z: 0 },
    ];
    const simplified = rdpSimplify(line, 1.5);
    expect(simplified.length).toBe(2);

    const ql = buildOverpassQuery(bounds);
    expect(ql).toContain('[bbox:');
    expect(ql).toContain('out geom(');
    expect(ql).toContain('out center qt');
    expect(ql).toContain('[maxsize:');
    expect(ql).toContain('highway');
    expect(ql).toContain('building');
    expect(ql).not.toContain('relation["natural"="water"]');
  });

  it('parses synthetic Overpass JSON into roads, rivers, buildings, skyscrapers, and civic POIs', () => {
    const centerLat = 25.0418;
    const centerLon = 121.5645;
    const offsetLat = (m: number) => centerLat + m / 111_320;
    const offsetLon = (m: number) =>
      centerLon + m / (111_320 * Math.cos((centerLat * Math.PI) / 180));

    const syntheticOsm = {
      elements: [
        {
          type: 'way',
          id: 1,
          tags: { highway: 'primary', name: '忠孝東路' },
          geometry: [
            { lat: offsetLat(0), lon: offsetLon(-450) },
            { lat: offsetLat(0), lon: offsetLon(450) },
          ],
        },
        {
          type: 'way',
          id: 2,
          tags: { highway: 'motorway', bridge: 'yes' },
          geometry: [
            { lat: offsetLat(-300), lon: offsetLon(200) },
            { lat: offsetLat(300), lon: offsetLon(200) },
          ],
        },
        {
          type: 'way',
          id: 3,
          tags: { railway: 'light_rail' },
          geometry: [
            { lat: offsetLat(-260), lon: offsetLon(-180) },
            { lat: offsetLat(260), lon: offsetLon(-180) },
          ],
        },
        {
          type: 'way',
          id: 4,
          tags: { natural: 'water' },
          geometry: [
            { lat: offsetLat(120), lon: offsetLon(-400) },
            { lat: offsetLat(260), lon: offsetLon(-400) },
            { lat: offsetLat(260), lon: offsetLon(-100) },
            { lat: offsetLat(120), lon: offsetLon(-100) },
          ],
        },
        {
          type: 'way',
          id: 5,
          tags: { building: 'office', 'building:levels': '42', height: '165' },
          geometry: [
            { lat: offsetLat(-60), lon: offsetLon(-60) },
            { lat: offsetLat(-40), lon: offsetLon(-60) },
            { lat: offsetLat(-40), lon: offsetLon(-40) },
            { lat: offsetLat(-60), lon: offsetLon(-40) },
          ],
        },
        {
          type: 'way',
          id: 6,
          tags: { building: 'apartments', 'building:levels': '10' },
          geometry: [
            { lat: offsetLat(-90), lon: offsetLon(70) },
            { lat: offsetLat(-75), lon: offsetLon(70) },
            { lat: offsetLat(-75), lon: offsetLon(85) },
            { lat: offsetLat(-90), lon: offsetLon(85) },
          ],
        },
        {
          type: 'node',
          id: 7,
          lat: offsetLat(-45),
          lon: offsetLon(-120),
          tags: { amenity: 'hospital' },
        },
        {
          type: 'node',
          id: 8,
          lat: offsetLat(180),
          lon: offsetLon(-90),
          tags: { amenity: 'ferry_terminal' },
        },
        {
          type: 'way',
          id: 9,
          tags: { building: 'industrial', 'building:levels': '3' },
          center: { lat: offsetLat(55), lon: offsetLon(95) },
        },
      ],
    };

    const parsed = parseOverpassResponse(syntheticOsm, {
      centerLat,
      centerLon,
      spanMeters: 1800,
      mapSize: 320,
    });

    expect(parsed.roads.length).toBe(3);
    expect(parsed.roads.some((r) => r.type === 'road_4lane')).toBe(true);
    expect(parsed.roads.some((r) => r.type === 'road_elevated' && r.isBridge)).toBe(true);
    expect(parsed.roads.some((r) => r.type === 'metro_track')).toBe(true);
    expect(parsed.waterPolygons.length).toBe(1);
    expect(parsed.buildings.length).toBe(3);
    expect(parsed.buildings.some((b) => b.level === 4 && b.isSupertall)).toBe(true);
    expect(parsed.buildings.some((b) => b.zone === 'residential' && b.level === 3)).toBe(true);
    expect(parsed.buildings.some((b) => b.zone === 'industrial' && b.level === 1)).toBe(true);
    expect(parsed.services.some((s) => s.type === 'hospital')).toBe(true);
    expect(parsed.services.some((s) => s.type === 'ferry_pier')).toBe(true);
    expect(parsed.services.some((s) => s.type === 'skyscraper')).toBe(true);
  });

  it('imports custom AWS DEM, river carving, OSM city state into WorldState and round-trips saves', () => {
    const world = new WorldState();
    const mapSize = 240 as const;
    const gridCols = Math.round(mapSize * 0.4) + 1;
    const total = gridCols * gridCols;
    const demGrid = new Float32Array(total);
    for (let gz = 0; gz < gridCols; gz++) {
      for (let gx = 0; gx < gridCols; gx++) {
        // Gentle hillside eastwards + coastal dip on south-west
        demGrid[gz * gridCols + gx] = 6 + (gx / gridCols) * 35;
      }
    }

    const preset = REAL_WORLD_CITY_PRESETS[0];
    const buildings = [];
    for (let x = -48; x <= 48; x += 12) {
      buildings.push({
        x,
        z: 10,
        zone: x < 0 ? ('residential' as const) : ('commercial' as const),
        level: (Math.abs(x) < 20 ? 4 : 2) as 1 | 2 | 3 | 4,
        isSupertall: Math.abs(x) < 10,
      });
    }

    const mapData: RealCityMapData = {
      preset,
      mapSize,
      spanMeters: 1800,
      source: 'osm_aws',
      demGridMeters: demGrid,
      gridCols,
      roads: [
        {
          type: 'road_4lane',
          points: [
            { x: -75, z: 0 },
            { x: 0, z: 0 },
            { x: 75, z: 0 },
          ],
          isBridge: false,
          priority: 95,
        },
        {
          type: 'road_2lane',
          points: [
            { x: -24, z: -60 },
            { x: -24, z: 60 },
          ],
          isBridge: false,
          priority: 75,
        },
      ],
      waterPolygons: [
        [
          { x: 25, z: -80 },
          { x: 45, z: -80 },
          { x: 45, z: 80 },
          { x: 25, z: 80 },
        ],
      ],
      waterLines: [],
      landusePolygons: [],
      buildings,
      services: [
        { x: -40, z: -12, type: 'hospital', priority: 95 },
        { x: 0, z: -14, type: 'skyscraper', priority: 90 },
      ],
      stats: {
        rawOsmElements: 20,
        roadWays: 2,
        waterFeatures: 1,
        buildingFootprints: buildings.length,
        poiCount: 2,
        demMinMeters: 6,
        demMaxMeters: 41,
        sourcesUsed: ['AWS Open Data (Terrarium DEM)', 'OpenStreetMap (Overpass)'],
        warnings: [],
      },
    };

    const summary = world.importRealCity(mapData, {
      cityName: '實景測試台北',
      mapSize,
      startingTreasury: 123_456,
      seed: 99,
      importCityState: true,
    });

    expect(summary.roadsBuilt).toBeGreaterThan(2);
    expect(summary.buildingsSpawned).toBeGreaterThan(0);
    expect(summary.hasWater).toBe(true);
    expect(world.cityName).toBe('實景測試台北');
    expect(world.treasury).toBe(123_456);
    expect(world.terrain.isWater(35, 20)).toBe(true);
    expect(world.terrain.isWater(-40, 20)).toBe(false);
    // Road crossing carved river auto-promoted to bridge
    expect(Array.from(world.roads.segments.values()).some((s) => s.type === 'road_bridge')).toBe(
      true,
    );
    // Imported buildings should be supplied by starter/imported utilities
    expect(world.services.utilities.powerSupply).toBeGreaterThanOrEqual(
      world.services.utilities.powerDemand,
    );
    expect(world.services.utilities.waterSupply).toBeGreaterThanOrEqual(
      world.services.utilities.waterDemand,
    );

    // Verify custom DEM terrain + city buildings survive save/load roundtrip
    const waterHBefore = world.terrain.getHeightAt(35, 20);
    const hillHBefore = world.terrain.getHeightAt(80, 0);
    const saved = world.serialize();
    const restored = new WorldState();
    restored.deserialize(saved);

    expect(restored.terrain.getHeightAt(35, 20)).toBeCloseTo(waterHBefore, 1);
    expect(restored.terrain.getHeightAt(80, 0)).toBeCloseTo(hillHBefore, 1);
    expect(restored.zones.buildings.size).toBe(world.zones.buildings.size);
    expect(restored.roads.segments.size).toBe(world.roads.segments.size);
  });

  it('supports 10 km macro Overpass queries and populates district fabric from landuse polygons', () => {
    const bounds = computeBoundingBox(25.0418, 121.5645, 10000);
    // 10 km span ≈ ~0.09 deg latitude total
    expect(bounds.north - bounds.south).toBeGreaterThan(0.085);

    const macroQl = buildOverpassQuery(bounds, 10000);
    expect(macroQl).toContain('[timeout:28]');
    expect(macroQl).toContain('[bbox:');
    expect(macroQl).toContain('motorway_link');
    expect(macroQl).not.toContain('living_street');
    expect(macroQl).not.toContain('bus_stop');
    expect(macroQl).not.toContain('relation["natural"="water"]');

    const liteQl = buildOverpassQuery(bounds, 10000, 'lite');
    expect(liteQl).toContain('[timeout:15]');
    expect(liteQl).not.toContain('way["building"]');

    const world = new WorldState();
    const mapSize = 320 as const;
    const preset = REAL_WORLD_CITY_PRESETS[0];
    const macroData: RealCityMapData = {
      preset,
      mapSize,
      spanMeters: 10000,
      source: 'osm_aws',
      demGridMeters: null,
      gridCols: Math.round(mapSize * 0.4) + 1,
      roads: [
        {
          type: 'road_4lane',
          points: [
            { x: -110, z: 0 },
            { x: 110, z: 0 },
          ],
          isBridge: false,
          priority: 98,
        },
        {
          type: 'road_4lane',
          points: [
            { x: 0, z: -110 },
            { x: 0, z: 110 },
          ],
          isBridge: false,
          priority: 95,
        },
      ],
      waterPolygons: [],
      waterLines: [],
      landusePolygons: [
        {
          zone: 'commercial',
          polygon: [
            { x: -120, z: -120 },
            { x: 120, z: -120 },
            { x: 120, z: 120 },
            { x: -120, z: 120 },
          ],
        },
      ],
      buildings: [],
      services: [],
      stats: {
        rawOsmElements: 4,
        roadWays: 2,
        waterFeatures: 0,
        buildingFootprints: 0,
        poiCount: 0,
        demMinMeters: null,
        demMaxMeters: null,
        sourcesUsed: ['OpenStreetMap (Overpass DE)'],
        warnings: [],
      },
    };

    const summary = world.importRealCity(macroData, {
      cityName: '大都會測試 10km',
      mapSize,
      startingTreasury: 250_000,
      seed: 10,
      importCityState: true,
    });

    expect(summary.roadsBuilt).toBeGreaterThanOrEqual(4);
    expect(summary.buildingsSpawned).toBeGreaterThan(0);
    expect(world.population >= 0).toBe(true);
  });

  it('supports Earth-scale AWS DEM sampling, zoom scaling, span formatting, and continental relief normalization', () => {
    expect(REAL_CITY_MAX_SPAN_METERS).toBe(40_075_000);
    expect(formatSpanKm(2000)).toBe('2.0 km');
    expect(formatSpanKm(50_000)).toBe('50 km');
    expect(formatSpanKm(40_075_000)).toBe('40,075 km');

    expect(recommendedZoomForSpan(50_000)).toBe(8);
    expect(recommendedZoomForSpan(1_000_000)).toBe(4);
    expect(recommendedZoomForSpan(40_075_000)).toBe(0);

    const localZoom = recommendedAwsDemZoom(25.04, 2_000);
    const regionalZoom = recommendedAwsDemZoom(25.04, 1_000_000);
    const earthZoom = recommendedAwsDemZoom(25.04, 40_075_000);
    expect(localZoom).toBe(13);
    expect(regionalZoom).toBeGreaterThanOrEqual(1);
    expect(regionalZoom).toBeLessThan(localZoom);
    expect(earthZoom).toBeGreaterThanOrEqual(1);
    expect(earthZoom).toBeLessThanOrEqual(3);

    const earthWin = computeMercatorSamplingWindow(25.04, 121.56, 40_075_000, earthZoom);
    expect(earthWin.spanTiles).toBeCloseTo(earthWin.n, 2);
    expect(earthWin.centerTy).toBeCloseTo(earthWin.n * 0.5, 4);

    // Continental relief (>300m range) normalizes smoothly without clipping mountains into a flat plateau
    const gridCols = 9;
    const dem = new Float32Array(gridCols * gridCols);
    for (let i = 0; i < dem.length; i++) {
      dem[i] = i === 0 ? -50 : i === dem.length - 1 ? 6500 : 120 + i * 30;
    }
    const heights = buildCustomTerrainGrid(320, gridCols, dem, [], []);
    expect(heights[0]).toBeLessThan(0);
    expect(heights[dem.length - 1]).toBeGreaterThan(15);
    expect(heights[dem.length - 1]).toBeLessThanOrEqual(18.2);
    expect(heights[Math.floor(dem.length / 2)]).toBeLessThan(heights[dem.length - 1]);
  });
});
