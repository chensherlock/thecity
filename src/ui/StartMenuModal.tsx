import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Coins,
  Compass,
  Flame,
  FolderOpen,
  Globe,
  Layers,
  Loader2,
  MapPin,
  Maximize2,
  Mountain,
  Play,
  Search,
  Shuffle,
  Sparkles,
  Sun,
  Trees,
  Waves,
  X,
} from 'lucide-react';
import {
  fetchRealWorldCity,
  reverseGeocodeCity,
  searchRealCities,
} from '../engine/RealWorldMapClient';
import {
  BIOME_LABELS,
  MAP_SIZE_OPTIONS,
  TERRAIN_PRESETS,
  generateRandomSeed,
  inferBiomeFromLocation,
  inferBiomeFromPreset,
  type MapSizeOption,
  type TerrainPreset,
} from '../sim/TerrainData';
import {
  REAL_CITY_DEFAULT_SPAN_METERS,
  REAL_CITY_MAX_SPAN_METERS,
  REAL_CITY_MIN_SPAN_METERS,
  REAL_CITY_SPAN_OPTIONS,
  REAL_WORLD_CITY_PRESETS,
  type RealWorldCityPreset,
} from '../sim/realworld/CityPresets';
import { formatSpanKm, type RealCityMapData } from '../sim/realworld/OsmParser';
import type { RealCityImportSummary } from '../sim/realworld/RealCityBuilder';
import { WorldMapPicker } from './WorldMapPicker';
import { useHudStore } from './store';

interface TreasuryOption {
  label: string;
  subtitle: string;
  amount: number;
}

const TREASURY_OPTIONS: TreasuryOption[] = [
  { label: '挑戰', subtitle: '精打細算起步', amount: 50000 },
  { label: '標準', subtitle: '經典平衡開局', amount: 100000 },
  { label: '充裕', subtitle: '輕鬆建設擴張', amount: 250000 },
  { label: '沙盒', subtitle: '自由規劃大城', amount: 500000 },
];

type StartTabMode = 'procedural' | 'realworld';

const SLIDER_MAX = 1000;

function spanToSlider(spanMeters: number): number {
  const clamped = Math.max(
    REAL_CITY_MIN_SPAN_METERS,
    Math.min(REAL_CITY_MAX_SPAN_METERS, spanMeters),
  );
  const ratio =
    Math.log(clamped / REAL_CITY_MIN_SPAN_METERS) /
    Math.log(REAL_CITY_MAX_SPAN_METERS / REAL_CITY_MIN_SPAN_METERS);
  return Math.round(ratio * SLIDER_MAX);
}

function sliderToSpan(sliderVal: number): number {
  const t = Math.max(0, Math.min(1, sliderVal / SLIDER_MAX));
  if (t <= 0) return REAL_CITY_MIN_SPAN_METERS;
  if (t >= 1) return REAL_CITY_MAX_SPAN_METERS;
  const raw =
    REAL_CITY_MIN_SPAN_METERS *
    Math.pow(REAL_CITY_MAX_SPAN_METERS / REAL_CITY_MIN_SPAN_METERS, t);
  if (raw < 10_000) return Math.round(raw / 200) * 200;
  if (raw < 100_000) return Math.round(raw / 1000) * 1000;
  if (raw < 1_000_000) return Math.round(raw / 10_000) * 10_000;
  if (raw < 10_000_000) return Math.round(raw / 100_000) * 100_000;
  return Math.min(REAL_CITY_MAX_SPAN_METERS, Math.round(raw / 500_000) * 500_000);
}

interface FetchedRealCityEntry {
  key: string;
  data: RealCityMapData;
  summary: RealCityImportSummary | null;
}

function renderTerrainIcon(id: TerrainPreset) {
  switch (id) {
    case 'valley':
      return <Waves className="h-4 w-4 text-sky-300" />;
    case 'plains':
      return <Trees className="h-4 w-4 text-emerald-300" />;
    case 'island':
      return <Compass className="h-4 w-4 text-cyan-300" />;
    case 'hills':
      return <Mountain className="h-4 w-4 text-amber-300" />;
    case 'plateau':
      return <Layers className="h-4 w-4 text-lime-300" />;
    case 'desert':
      return <Sun className="h-4 w-4 text-yellow-300" />;
    case 'volcano':
      return <Flame className="h-4 w-4 text-orange-400" />;
    case 'canyon':
      return <Mountain className="h-4 w-4 text-rose-300" />;
  }
}

export function StartMenuModal() {
  const startMenuOpen = useHudStore((s) => s.startMenuOpen);
  const canReturnToCity = useHudStore((s) => s.previousCityBackup !== null);
  const cancelStartMenu = useHudStore((s) => s.cancelStartMenu);
  const snapshot = useHudStore((s) => s.snapshot);
  const previewMapConfig = useHudStore((s) => s.previewMapConfig);
  const startNewCity = useHudStore((s) => s.startNewCity);
  const previewRealCity = useHudStore((s) => s.previewRealCity);
  const startRealCity = useHudStore((s) => s.startRealCity);
  const toggleSaveModal = useHudStore((s) => s.toggleSaveModal);

  const [tabMode, setTabMode] = useState<StartTabMode>('procedural');

  // Shared options
  const [mapSize, setMapSize] = useState<MapSizeOption>(
    (snapshot.mapSize === 240 || snapshot.mapSize === 440 ? snapshot.mapSize : 320) as MapSizeOption,
  );
  const [startingTreasury, setStartingTreasury] = useState<number>(100000);
  const [cityName, setCityName] = useState<string>(snapshot.cityName || '晨曦河谷');
  const [nameEdited, setNameEdited] = useState<boolean>(false);

  // Procedural tab state
  const [terrainType, setTerrainType] = useState<TerrainPreset>(snapshot.terrainType);
  const [seed, setSeed] = useState<number>(snapshot.terrainSeed || generateRandomSeed());

  // Real-world city tab state
  const [selectedRealCity, setSelectedRealCity] = useState<RealWorldCityPreset>(
    REAL_WORLD_CITY_PRESETS[0],
  );
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [searching, setSearching] = useState<boolean>(false);
  const [searchResults, setSearchResults] = useState<RealWorldCityPreset[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [spanMeters, setSpanMeters] = useState<number>(REAL_CITY_DEFAULT_SPAN_METERS);
  const [fetchingMap, setFetchingMap] = useState<boolean>(false);
  const [fetchProgress, setFetchProgress] = useState<string>('');
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [fetchedEntry, setFetchedEntry] = useState<FetchedRealCityEntry | null>(null);
  const [mapFocusToken, setMapFocusToken] = useState<number>(0);

  const fetchAbortRef = useRef<AbortController | null>(null);
  const searchAbortRef = useRef<AbortController | null>(null);
  const reverseAbortRef = useRef<AbortController | null>(null);

  const currentRealKey = `${selectedRealCity.lat.toFixed(4)},${selectedRealCity.lon.toFixed(4)},${mapSize},${spanMeters},aws_dem_only`;
  const isFetchedReady = fetchedEntry?.key === currentRealKey;
  const proceduralBiome = inferBiomeFromPreset(terrainType);
  const realBiome =
    isFetchedReady && fetchedEntry?.summary?.biome
      ? fetchedEntry.summary.biome
      : inferBiomeFromLocation(selectedRealCity.lat, selectedRealCity.lon);

  useEffect(() => {
    if (startMenuOpen) {
      const freshSeed = generateRandomSeed();
      setSeed(freshSeed);
      setTerrainType(snapshot.terrainType);
      const sizeOpt = (snapshot.mapSize === 240 || snapshot.mapSize === 440
        ? snapshot.mapSize
        : 320) as MapSizeOption;
      setMapSize(sizeOpt);
      const matchingPreset = TERRAIN_PRESETS.find((t) => t.id === snapshot.terrainType);
      setCityName(
        tabMode === 'realworld'
          ? selectedRealCity.cityName
          : snapshot.cityName || matchingPreset?.defaultCityName || '晨曦河谷',
      );
      setNameEdited(false);
      setFetchError(null);
      setSearchError(null);
      if (tabMode === 'procedural') {
        previewMapConfig(snapshot.terrainType, sizeOpt, freshSeed);
      }
    } else {
      fetchAbortRef.current?.abort();
      searchAbortRef.current?.abort();
      reverseAbortRef.current?.abort();
    }
    // Sync form state only when the modal opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startMenuOpen]);

  useEffect(() => {
    if (!startMenuOpen || tabMode !== 'realworld') return;
    if (fetchedEntry?.key === currentRealKey) return;
    const timer = window.setTimeout(() => {
      void runFetchRealCity(false);
    }, 400);
    return () => {
      window.clearTimeout(timer);
      fetchAbortRef.current?.abort();
    };
    // Auto-preview AWS 3D terrain & biome whenever selected location, span, or mapSize changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startMenuOpen, tabMode, currentRealKey]);

  if (!startMenuOpen) return null;

  const handleTabSwitch = (nextTab: StartTabMode) => {
    if (nextTab === tabMode) return;
    setTabMode(nextTab);
    setFetchError(null);
    if (nextTab === 'procedural') {
      if (!nameEdited) {
        const meta = TERRAIN_PRESETS.find((t) => t.id === terrainType);
        if (meta) setCityName(meta.defaultCityName);
      }
      previewMapConfig(terrainType, mapSize, seed);
    } else {
      if (!nameEdited) {
        setCityName(selectedRealCity.cityName);
      }
      if (fetchedEntry?.key === currentRealKey) {
        previewRealCity(fetchedEntry.data, {
          cityName: cityName.trim() || selectedRealCity.cityName,
          mapSize,
          startingTreasury,
          seed,
          importCityState: false,
        });
      }
    }
  };

  const handleSelectTerrain = (next: TerrainPreset) => {
    setTerrainType(next);
    if (!nameEdited) {
      const meta = TERRAIN_PRESETS.find((t) => t.id === next);
      if (meta) setCityName(meta.defaultCityName);
    }
    previewMapConfig(next, mapSize, seed);
  };

  const handleSelectSize = (nextSize: MapSizeOption) => {
    setMapSize(nextSize);
    if (tabMode === 'procedural') {
      previewMapConfig(terrainType, nextSize, seed);
    }
  };

  const handleRandomizeTerrain = () => {
    const nextSeed = generateRandomSeed();
    setSeed(nextSeed);
    previewMapConfig(terrainType, mapSize, nextSeed);
  };

  const handleTreasuryInput = (raw: string) => {
    const parsed = Number(raw.replace(/[^\d]/g, ''));
    if (Number.isFinite(parsed)) {
      setStartingTreasury(Math.min(9999999, Math.max(0, Math.round(parsed))));
    } else {
      setStartingTreasury(0);
    }
  };

  const handleSelectRealCity = (city: RealWorldCityPreset, flyMap = true) => {
    reverseAbortRef.current?.abort();
    setSelectedRealCity(city);
    setFetchError(null);
    if (!nameEdited) {
      setCityName(city.cityName);
    }
    if (flyMap) {
      setMapFocusToken((n) => n + 1);
    }
  };

  const handleMapPickLocation = (
    lat: number,
    lon: number,
    matchedPreset?: RealWorldCityPreset,
    overrideSpanMeters?: number,
  ) => {
    const nextSpan = overrideSpanMeters ?? spanMeters;
    if (overrideSpanMeters !== undefined) {
      setSpanMeters(overrideSpanMeters);
    }
    if (matchedPreset) {
      handleSelectRealCity(matchedPreset, false);
      return;
    }

    reverseAbortRef.current?.abort();
    const ac = new AbortController();
    reverseAbortRef.current = ac;

    const customId = `custom_${lat.toFixed(4)}_${lon.toFixed(4)}_${nextSpan}`;
    const fallbackLabel = `地圖選點 (${lat.toFixed(2)}, ${lon.toFixed(2)})`;
    setSelectedRealCity({
      id: customId,
      name: fallbackLabel,
      cityName: '地圖自訂位置',
      country: 'AWS Open Data',
      lat,
      lon,
      spanMeters: nextSpan,
      subtitle: `${lat.toFixed(4)}, ${lon.toFixed(4)}`,
      fallbackTerrain: 'plains',
    });
    setFetchError(null);
    if (!nameEdited) {
      setCityName('地圖自訂位置');
    }

    void reverseGeocodeCity(lat, lon, ac.signal).then((geo) => {
      if (!geo || ac.signal.aborted) return;
      setSelectedRealCity((prev) =>
        prev.id === customId
          ? {
              ...prev,
              name: `${geo.cityName} (${geo.country})`,
              cityName: geo.cityName,
              country: geo.country,
              subtitle: geo.subtitle,
            }
          : prev,
      );
      if (!nameEdited) {
        setCityName(geo.cityName);
      }
    });
  };

  const handleMapBoxSelect = (lat: number, lon: number, nextSpanMeters: number) => {
    handleMapPickLocation(lat, lon, undefined, nextSpanMeters);
  };

  const handleSearchCity = async () => {
    const q = searchQuery.trim();
    if (!q) return;
    searchAbortRef.current?.abort();
    const ac = new AbortController();
    searchAbortRef.current = ac;
    setSearching(true);
    setSearchError(null);
    try {
      const list = await searchRealCities(q, ac.signal);
      setSearchResults(list);
      if (list.length === 0) {
        setSearchError('找不到符合的城市，請嘗試改用英文地名或更大區域名稱');
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setSearchError(err instanceof Error ? err.message : '城市搜尋失敗');
    } finally {
      setSearching(false);
    }
  };

  const runFetchRealCity = async (autoEnter: boolean) => {
    fetchAbortRef.current?.abort();
    const ac = new AbortController();
    fetchAbortRef.current = ac;

    setFetchingMap(true);
    setFetchError(null);
    setFetchProgress('準備擷取 AWS 地形高程...');

    try {
      const data = await fetchRealWorldCity(
        selectedRealCity,
        mapSize,
        spanMeters,
        'aws_dem_only',
        (msg) => setFetchProgress(msg),
        ac.signal,
      );

      const cfg = {
        cityName: cityName.trim() || selectedRealCity.cityName,
        mapSize,
        startingTreasury,
        seed,
        importCityState: false,
      };

      if (autoEnter) {
        startRealCity(data, cfg);
      } else {
        const summary = previewRealCity(data, cfg);
        setFetchedEntry({
          key: currentRealKey,
          data,
          summary,
        });
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setFetchError(err instanceof Error ? err.message : '圖資載入失敗');
    } finally {
      if (fetchAbortRef.current === ac) {
        setFetchingMap(false);
        setFetchProgress('');
      }
    }
  };

  const handleStart = () => {
    if (tabMode === 'procedural') {
      startNewCity({
        cityName: cityName.trim() || '晨曦河谷',
        terrainType,
        mapSize,
        startingTreasury,
        seed,
      });
      return;
    }

    if (isFetchedReady && fetchedEntry) {
      startRealCity(fetchedEntry.data, {
        cityName: cityName.trim() || selectedRealCity.cityName,
        mapSize,
        startingTreasury,
        seed,
        importCityState: false,
      });
    } else {
      void runFetchRealCity(true);
    }
  };

  const activeTerrainLabel = TERRAIN_PRESETS.find((t) => t.id === terrainType)?.label;

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-stone-950/35 p-2 sm:p-3">
      <div
        className={`relative flex max-h-[96vh] w-full flex-col overflow-hidden rounded-3xl border border-stone-200/70 bg-stone-900/92 px-5 py-3.5 text-stone-100 shadow-2xl backdrop-blur-md transition-[max-width] duration-200 ${
          tabMode === 'realworld' ? 'max-w-5xl' : 'max-w-3xl'
        }`}
      >
        {/* Combined Header + Mode Switch */}
        <div className="mb-3 flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-stone-700/70 pb-2.5">
          <div>
            <div className="text-[10px] font-semibold tracking-wider text-amber-300 uppercase">
              TheCity · 微縮城市模擬
            </div>
            <h1 className="text-lg font-bold leading-tight tracking-tight text-white">
              新城市建設設定
            </h1>
          </div>

          {/* Mode Switch */}
          <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-stone-700/80 bg-stone-950/60 p-1">
            <button
              type="button"
              onClick={() => handleTabSwitch('procedural')}
              className={`flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                tabMode === 'procedural'
                  ? 'bg-amber-400 text-stone-950 shadow'
                  : 'text-stone-300 hover:bg-stone-800/70 hover:text-white'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>隨機程序地形</span>
            </button>
            <button
              type="button"
              onClick={() => handleTabSwitch('realworld')}
              className={`flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                tabMode === 'realworld'
                  ? 'bg-sky-400 text-stone-950 shadow'
                  : 'text-stone-300 hover:bg-stone-800/70 hover:text-white'
              }`}
            >
              <Globe className="h-3.5 w-3.5" />
              <span>真實地形 (AWS)</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            <div className="hidden rounded-xl border border-stone-700 bg-stone-800/80 px-2.5 py-1 text-right text-[11px] text-stone-300 sm:block">
              <div className="text-[10px] text-stone-400">目前預覽 · 地貌</div>
              <div className="font-semibold text-amber-200">
                {tabMode === 'procedural'
                  ? `${activeTerrainLabel} · ${BIOME_LABELS[proceduralBiome]} · ${mapSize}m`
                  : `${selectedRealCity.cityName} · ${BIOME_LABELS[realBiome]} · ${mapSize}m`}
              </div>
            </div>
            {canReturnToCity && (
              <button
                type="button"
                onClick={cancelStartMenu}
                title="返回目前城市"
                aria-label="返回目前城市"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-stone-700 bg-stone-800/80 text-stone-300 transition hover:bg-stone-700 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        {/* Scrollable Fallback Body (fits without scroll on desktop/laptop viewports) */}
        <div className="min-h-0 flex-1 overflow-y-auto">
          {tabMode === 'procedural' ? (
            <div className="space-y-3">
              {/* Row 1: Procedural Terrain Type */}
              <div>
                <div className="mb-1.5 flex items-center justify-between text-xs font-semibold text-stone-200">
                  <span>1. 選擇地型（隨機種子 #{seed}）</span>
                  <button
                    type="button"
                    onClick={handleRandomizeTerrain}
                    className="flex items-center gap-1 rounded-lg border border-amber-400/40 bg-amber-400/15 px-2.5 py-1 text-[11px] font-semibold text-amber-200 transition hover:bg-amber-400/25 hover:text-white"
                  >
                    <Shuffle className="h-3 w-3" />
                    <span>隨機新地形</span>
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {TERRAIN_PRESETS.map((preset) => {
                    const active = terrainType === preset.id;
                    const presetBiome = BIOME_LABELS[inferBiomeFromPreset(preset.id)];
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => handleSelectTerrain(preset.id)}
                        aria-pressed={active}
                        className={`flex flex-col items-start gap-1.5 rounded-2xl border p-2.5 text-left transition ${
                          active
                            ? 'border-amber-400 bg-amber-400/15 shadow-sm ring-1 ring-amber-400/40'
                            : 'border-stone-700/80 bg-stone-800/70 hover:border-stone-500 hover:bg-stone-800'
                        }`}
                      >
                        <div className="flex w-full items-center justify-between gap-1.5">
                          <div className="flex items-center gap-2">
                            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-stone-900/80">
                              {renderTerrainIcon(preset.id)}
                            </div>
                            <div className="text-xs font-bold text-white">{preset.label}</div>
                          </div>
                          <span className="rounded-md bg-stone-950/70 px-1.5 py-0.5 text-[10px] font-medium text-amber-200">
                            {presetBiome}
                          </span>
                        </div>
                        <div className="text-[11px] leading-snug text-stone-400">
                          {preset.subtitle}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Row 2: City Name + Land Size */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                <div className="flex flex-col justify-between sm:col-span-5">
                  <label
                    htmlFor="start-city-name"
                    className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-stone-200"
                  >
                    <MapPin className="h-3.5 w-3.5 text-amber-300" />
                    <span>城市名稱</span>
                  </label>
                  <input
                    id="start-city-name"
                    type="text"
                    maxLength={24}
                    value={cityName}
                    onChange={(e) => {
                      setCityName(e.target.value);
                      setNameEdited(true);
                    }}
                    placeholder="輸入城市名稱..."
                    className="w-full rounded-2xl border border-stone-700 bg-stone-800/90 px-3.5 py-2.5 text-sm text-white outline-none transition focus:border-amber-400"
                  />
                </div>

                <div className="sm:col-span-7">
                  <div className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-stone-200">
                    <Maximize2 className="h-3.5 w-3.5 text-sky-300" />
                    <span>2. 土地面積</span>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {MAP_SIZE_OPTIONS.map((opt) => {
                      const active = mapSize === opt.size;
                      return (
                        <button
                          key={opt.size}
                          type="button"
                          onClick={() => handleSelectSize(opt.size)}
                          aria-pressed={active}
                          className={`rounded-2xl border px-2.5 py-2 text-left transition ${
                            active
                              ? 'border-amber-400 bg-amber-400/15 ring-1 ring-amber-400/40'
                              : 'border-stone-700/80 bg-stone-800/70 hover:border-stone-500 hover:bg-stone-800'
                          }`}
                        >
                          <div className="text-xs font-bold text-white">{opt.label}</div>
                          <div className="mt-0.5 text-[11px] text-stone-400">{opt.subtitle}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Row 3: Starting Money */}
              <div>
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-stone-200">
                    <Coins className="h-3.5 w-3.5 text-emerald-300" />
                    <span>3. 一開始的錢（初始資金）</span>
                  </div>
                  <div className="flex items-center gap-2 rounded-xl border border-stone-700/80 bg-stone-800/70 px-2.5 py-1">
                    <label htmlFor="custom-treasury" className="text-[11px] text-stone-300">
                      自訂金額 ($)
                    </label>
                    <input
                      id="custom-treasury"
                      type="number"
                      min={0}
                      max={9999999}
                      step={5000}
                      value={startingTreasury}
                      onChange={(e) => handleTreasuryInput(e.target.value)}
                      className="w-24 bg-transparent text-right font-mono text-xs font-semibold tabular-nums text-amber-200 outline-none"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {TREASURY_OPTIONS.map((opt) => {
                    const active = startingTreasury === opt.amount;
                    return (
                      <button
                        key={opt.amount}
                        type="button"
                        onClick={() => setStartingTreasury(opt.amount)}
                        aria-pressed={active}
                        className={`rounded-2xl border px-2.5 py-2 text-left transition ${
                          active
                            ? 'border-emerald-400 bg-emerald-400/15 ring-1 ring-emerald-400/40'
                            : 'border-stone-700/80 bg-stone-800/70 hover:border-stone-500 hover:bg-stone-800'
                        }`}
                      >
                        <div className="text-xs font-bold text-white">{opt.label}</div>
                        <div className="font-mono text-xs font-semibold tabular-nums text-emerald-300">
                          ${opt.amount.toLocaleString()}
                        </div>
                        <div className="mt-0.5 text-[10px] text-stone-400">{opt.subtitle}</div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : (
            /* Real-World Tab: 2-Column Compact Cockpit */
            <div className="grid grid-cols-1 gap-3.5 md:grid-cols-12">
              {/* Left Column: Search + Map Picker + Quick Chips + Status Strip */}
              <div className="flex flex-col gap-2 md:col-span-7">
                {/* Search Bar with Floating Overlay Results/Errors */}
                <div className="relative">
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleSearchCity();
                        }
                      }}
                      placeholder="搜尋城市或地區飛往地圖（例如：Taipei, Kyoto, Paris, Seattle）..."
                      className="flex-1 rounded-xl border border-stone-700 bg-stone-800/90 px-3 py-1.5 text-xs text-white outline-none transition focus:border-sky-400"
                    />
                    <button
                      type="button"
                      disabled={searching || !searchQuery.trim()}
                      onClick={() => void handleSearchCity()}
                      className="flex items-center gap-1.5 rounded-xl border border-sky-400/40 bg-sky-400/15 px-3 py-1.5 text-xs font-semibold text-sky-200 transition hover:bg-sky-400/25 disabled:opacity-50"
                    >
                      {searching ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Search className="h-3.5 w-3.5" />
                      )}
                      <span>搜尋</span>
                    </button>
                  </div>

                  {searchError && (
                    <div className="absolute inset-x-0 top-full z-40 mt-1 flex items-center justify-between gap-2 rounded-xl border border-amber-400/50 bg-stone-900/95 px-3 py-1.5 text-[11px] text-amber-300 shadow-2xl backdrop-blur-md">
                      <span>{searchError}</span>
                      <button
                        type="button"
                        onClick={() => setSearchError(null)}
                        title="關閉訊息"
                        className="rounded p-0.5 text-stone-400 transition hover:bg-stone-800 hover:text-white"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}

                  {searchResults.length > 0 && (
                    <div className="absolute inset-x-0 top-full z-40 mt-1 rounded-xl border border-stone-600/90 bg-stone-900/95 p-1.5 shadow-2xl backdrop-blur-md">
                      <div className="mb-1 flex items-center justify-between px-1 text-[10px] text-stone-400">
                        <span>搜尋結果（{searchResults.length}）</span>
                        <button
                          type="button"
                          onClick={() => setSearchResults([])}
                          title="關閉搜尋結果"
                          className="rounded p-0.5 text-stone-400 transition hover:bg-stone-800 hover:text-white"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <div className="grid max-h-36 grid-cols-2 gap-1 overflow-y-auto">
                        {searchResults.map((item) => {
                          const active = selectedRealCity.id === item.id;
                          return (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => {
                                handleSelectRealCity(item, true);
                                setSearchResults([]);
                              }}
                              className={`truncate rounded-lg px-2 py-1 text-left text-[11px] transition ${
                                active
                                  ? 'bg-sky-400/25 font-bold text-sky-100 ring-1 ring-sky-400/60'
                                  : 'text-stone-300 hover:bg-stone-800'
                              }`}
                              title={item.subtitle}
                            >
                              {item.name}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                {/* Interactive World Map Picker */}
                <div className="min-h-[250px] flex-1">
                  <WorldMapPicker
                    selectedLat={selectedRealCity.lat}
                    selectedLon={selectedRealCity.lon}
                    spanMeters={spanMeters}
                    presets={REAL_WORLD_CITY_PRESETS}
                    focusToken={mapFocusToken}
                    fillHeight
                    onSelectLocation={(lat, lon, matched) => handleMapPickLocation(lat, lon, matched)}
                    onSelectRegion={handleMapBoxSelect}
                  />
                </div>

                {/* Quick-Jump Preset Chips */}
                <div className="flex flex-wrap items-center gap-1">
                  <span className="text-[10px] font-semibold text-stone-400">快速飛往：</span>
                  {REAL_WORLD_CITY_PRESETS.map((city) => {
                    const active = selectedRealCity.id === city.id;
                    return (
                      <button
                        key={city.id}
                        type="button"
                        onClick={() => handleSelectRealCity(city, true)}
                        className={`rounded-lg border px-2 py-0.5 text-[11px] font-semibold transition ${
                          active
                            ? 'border-sky-400 bg-sky-400/20 text-sky-100'
                            : 'border-stone-700/80 bg-stone-800/70 text-stone-300 hover:border-stone-500 hover:text-white'
                        }`}
                      >
                        {city.cityName}
                      </button>
                    );
                  })}
                </div>

                {/* Compact Bottom Status Strip */}
                {fetchError ? (
                  <div
                    title={fetchError}
                    className="flex items-center gap-2 rounded-xl border border-rose-500/40 bg-rose-950/40 px-2.5 py-1.5 text-[11px] text-rose-200"
                  >
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                    <span className="truncate">AWS 高程載入失敗：{fetchError}</span>
                  </div>
                ) : isFetchedReady && fetchedEntry ? (
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-500/35 bg-emerald-950/35 px-2.5 py-1.5 text-[11px] text-emerald-100">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
                      <span className="truncate font-semibold text-emerald-300">
                        {fetchedEntry.data.stats.sourcesUsed.join(' + ')}
                      </span>
                      <span className="truncate text-stone-300">
                        · 取樣 {formatSpanKm(spanMeters)} × {formatSpanKm(spanMeters)}
                        {fetchedEntry.data.stats.demMinMeters !== null &&
                          ` · 海拔 ${fetchedEntry.data.stats.demMinMeters}~${fetchedEntry.data.stats.demMaxMeters}m`}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-stone-800 bg-stone-950/50 px-2.5 py-1.5 text-[10px] text-stone-400">
                    <span className="truncate font-mono text-stone-300">
                      {selectedRealCity.name} · {selectedRealCity.lat.toFixed(4)}, {selectedRealCity.lon.toFixed(4)}
                    </span>
                    <span className="shrink-0">左鍵框選範圍・右鍵平移・滾輪縮放</span>
                  </div>
                )}
              </div>

              {/* Right Column: Compact Settings Card */}
              <div className="flex flex-col justify-between gap-2 rounded-2xl border border-stone-700/70 bg-stone-950/40 p-2.5 md:col-span-5">
                {/* City Name Inline */}
                <div className="flex items-center gap-2">
                  <label
                    htmlFor="start-city-name"
                    className="flex shrink-0 items-center gap-1 text-[11px] font-semibold text-stone-200"
                  >
                    <MapPin className="h-3.5 w-3.5 text-amber-300" />
                    <span>城市名稱</span>
                  </label>
                  <input
                    id="start-city-name"
                    type="text"
                    maxLength={24}
                    value={cityName}
                    onChange={(e) => {
                      setCityName(e.target.value);
                      setNameEdited(true);
                    }}
                    placeholder="輸入城市名稱..."
                    className="min-w-0 flex-1 rounded-xl border border-stone-700 bg-stone-800/90 px-2.5 py-1 text-xs text-white outline-none transition focus:border-sky-400"
                  />
                </div>

                {/* Data Source & Auto-Determined Biome Banner */}
                <div className="flex items-center justify-between gap-2 rounded-xl border border-sky-400/30 bg-sky-500/10 px-2.5 py-1.5 text-[11px]">
                  <div className="flex items-center gap-1.5 font-semibold text-sky-200">
                    <Mountain className="h-3.5 w-3.5 shrink-0 text-sky-300" />
                    <span>AWS Open Data</span>
                  </div>
                  <span className="rounded-md bg-sky-950/70 px-1.5 py-0.5 text-[10px] font-bold text-amber-200">
                    地貌：{BIOME_LABELS[realBiome]}
                  </span>
                </div>

                {/* 1. Real-World Sampling Span (up to Earth max 40,075 km) */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-1 text-[11px] font-semibold text-stone-300">
                    <span>1. 取樣範圍</span>
                    <span className="font-mono text-sky-300">
                      {formatSpanKm(spanMeters)} × {formatSpanKm(spanMeters)}
                    </span>
                  </div>
                  <div className="grid grid-cols-4 gap-1">
                    {REAL_CITY_SPAN_OPTIONS.map((opt) => {
                      const active = spanMeters === opt.spanMeters;
                      return (
                        <button
                          key={opt.spanMeters}
                          type="button"
                          onClick={() => {
                            setSpanMeters(opt.spanMeters);
                            setMapFocusToken((n) => n + 1);
                          }}
                          className={`rounded-xl border px-1 py-1 text-center transition ${
                            active
                              ? 'border-sky-400 bg-sky-400/15'
                              : 'border-stone-700/80 bg-stone-800/70 hover:border-stone-500'
                          }`}
                        >
                          <div className="text-[11px] font-bold text-white">{opt.label}</div>
                          <div className="truncate text-[9px] text-stone-400">{opt.subtitle}</div>
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex items-center gap-2 rounded-lg border border-stone-800 bg-stone-900/70 px-2 py-0.5">
                    <span className="shrink-0 text-[10px] text-stone-400">1.2 km</span>
                    <input
                      type="range"
                      aria-label="真實地形取樣寬高"
                      min={0}
                      max={SLIDER_MAX}
                      step={1}
                      value={spanToSlider(spanMeters)}
                      onChange={(e) => setSpanMeters(sliderToSpan(Number(e.target.value)))}
                      className="h-1.5 flex-1 cursor-pointer accent-sky-400"
                    />
                    <span className="shrink-0 text-[10px] text-stone-400">40,075 km</span>
                  </div>
                </div>

                {/* 2. Land Size */}
                <div>
                  <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold text-stone-300">
                    <Maximize2 className="h-3.5 w-3.5 text-sky-300" />
                    <span>2. 土地面積</span>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {MAP_SIZE_OPTIONS.map((opt) => {
                      const active = mapSize === opt.size;
                      return (
                        <button
                          key={opt.size}
                          type="button"
                          onClick={() => handleSelectSize(opt.size)}
                          aria-pressed={active}
                          className={`rounded-xl border px-2 py-1 text-left transition ${
                            active
                              ? 'border-amber-400 bg-amber-400/15 ring-1 ring-amber-400/40'
                              : 'border-stone-700/80 bg-stone-800/70 hover:border-stone-500 hover:bg-stone-800'
                          }`}
                        >
                          <div className="truncate text-[11px] font-bold text-white">{opt.label}</div>
                          <div className="truncate text-[9px] text-stone-400">{opt.subtitle}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 4. Starting Money */}
                <div>
                  <div className="mb-1 flex items-center justify-between gap-1">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-stone-300">
                      <Coins className="h-3.5 w-3.5 text-emerald-300" />
                      <span>3. 初始資金</span>
                    </div>
                    <div className="flex items-center gap-1 rounded-lg border border-stone-700/80 bg-stone-800/70 px-2 py-0.5">
                      <label htmlFor="custom-treasury" className="text-[10px] text-stone-300">
                        自訂 $
                      </label>
                      <input
                        id="custom-treasury"
                        type="number"
                        min={0}
                        max={9999999}
                        step={5000}
                        value={startingTreasury}
                        onChange={(e) => handleTreasuryInput(e.target.value)}
                        className="w-20 bg-transparent text-right font-mono text-[11px] font-semibold tabular-nums text-amber-200 outline-none"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-4 gap-1">
                    {TREASURY_OPTIONS.map((opt) => {
                      const active = startingTreasury === opt.amount;
                      return (
                        <button
                          key={opt.amount}
                          type="button"
                          onClick={() => setStartingTreasury(opt.amount)}
                          aria-pressed={active}
                          title={`${opt.label} — $${opt.amount.toLocaleString()}（${opt.subtitle}）`}
                          className={`rounded-xl border px-1.5 py-1 text-left transition ${
                            active
                              ? 'border-emerald-400 bg-emerald-400/15 ring-1 ring-emerald-400/40'
                              : 'border-stone-700/80 bg-stone-800/70 hover:border-stone-500 hover:bg-stone-800'
                          }`}
                        >
                          <div className="text-[11px] font-bold text-white">{opt.label}</div>
                          <div className="truncate font-mono text-[10px] font-semibold tabular-nums text-emerald-300">
                            ${(opt.amount / 1000).toFixed(0)}k
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Pinned Bottom Actions */}
        <div className="mt-3 flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-stone-700/70 pt-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleSaveModal}
              className="flex items-center gap-1.5 rounded-xl border border-stone-600/80 bg-stone-800/90 px-3.5 py-2 text-xs font-semibold text-stone-200 transition hover:bg-stone-700 hover:text-white"
            >
              <FolderOpen className="h-4 w-4 text-sky-300" />
              <span>讀取存檔</span>
            </button>

            {canReturnToCity && (
              <button
                type="button"
                onClick={cancelStartMenu}
                className="flex items-center gap-1.5 rounded-xl border border-stone-600/80 bg-stone-800/90 px-3.5 py-2 text-xs font-semibold text-stone-200 transition hover:bg-stone-700 hover:text-white"
              >
                <span>返回目前城市</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            {tabMode === 'realworld' && (
              <button
                type="button"
                disabled={fetchingMap}
                onClick={() => void runFetchRealCity(false)}
                className="flex max-w-xs items-center gap-1.5 rounded-xl border border-sky-400/50 bg-sky-500/20 px-3.5 py-2 text-xs font-bold text-sky-100 transition hover:bg-sky-500/30 disabled:opacity-60"
              >
                {fetchingMap ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                    <span className="truncate">{fetchProgress || '正在下載圖資...'}</span>
                  </>
                ) : (
                  <>
                    <Globe className="h-3.5 w-3.5 shrink-0" />
                    <span>重新擷取 AWS 3D 預覽</span>
                  </>
                )}
              </button>
            )}

            <button
              type="button"
              disabled={tabMode === 'realworld' && fetchingMap}
              onClick={handleStart}
              className={`flex items-center gap-2 rounded-xl px-5 py-2 text-sm font-bold text-stone-950 shadow-lg transition active:scale-[0.99] disabled:opacity-60 ${
                tabMode === 'realworld'
                  ? 'bg-sky-400 hover:bg-sky-300'
                  : 'bg-amber-400 hover:bg-amber-300'
              }`}
            >
              {tabMode === 'realworld' && fetchingMap ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Play className="h-4 w-4 fill-current" />
              )}
              <span>
                {tabMode === 'procedural'
                  ? '開始建造城市'
                  : isFetchedReady
                    ? '進入真實地形'
                    : '下載 AWS 地形並開始'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
