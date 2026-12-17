import { EMPTY_ACTIVITIES } from '../sim/traffic/CityActivities';
import { EMPTY_PARKING } from '../sim/traffic/CommuteParking';
import { EMPTY_DAY } from '../sim/traffic/DailyTravel';
import { EMPTY_COMMUTE } from '../sim/traffic/CommuteTypes';
import { create } from 'zustand';
import type { GameEngine, InspectorData } from '../engine/GameEngine';
import type { StoredSaveEntry } from '../sim/SaveStorage';
import type { DayNightMode } from '../engine/LightingRig';
import type { ToolStatus } from '../engine/ToolController';
import type { SimSpeed } from '../sim/SimClock';
import type {
  MapSizeOption,
  TerrainPreset,
  TerraformBrushSize,
} from '../sim/TerrainData';
import type { AIConfig } from '../sim/ai/CityAIAgent';
import type { RealCityMapData } from '../sim/realworld/OsmParser';
import type {
  RealCityImportConfig,
  RealCityImportSummary,
} from '../sim/realworld/RealCityBuilder';
import type { DisasterKind, IncidentKind } from '../sim/EmergencySystem';
import { CITY_MILESTONES, type PolicyId } from '../sim/MilestonePolicySystem';
import type { WeatherMode } from '../sim/WeatherSystem';
import type {
  ActiveTool,
  CheatState,
  NewCityConfig,
  SerializedWorldV1,
  WorldSnapshot,
} from '../sim/WorldState';
import type { RoadRouteSuggestion } from '../sim/road/RoadRoutePlanner';
import type { BridgeStyle, RoadDrawMode } from '../sim/road/RoadTypes';
import type { DomeEventKind, OverlayMode, TaxRates } from '../sim/services/ServiceTypes';
import type { ZoneBrushMode, ZoneBrushSize } from '../sim/zoning/ZoneTypes';

interface HudState {
  engine: GameEngine | null;
  fps: number;
  activeTool: ActiveTool;
  roadDrawMode: RoadDrawMode;
  bridgeHeightOffset: number;
  bridgeStyle: BridgeStyle;
  roadSuggestions: RoadRouteSuggestion[];
  highlightedSuggestionId: string | null;
  choosingRoadSuggestion: boolean;
  roadSuggestionReason: string;
  zoneBrushMode: ZoneBrushMode;
  zoneBrushSize: ZoneBrushSize;
  terraformBrushSize: TerraformBrushSize;
  overlayMode: OverlayMode;
  dayNightMode: DayNightMode;
  hdrEnabled: boolean;
  soundMuted: boolean;
  soundVolume: number;
  startMenuOpen: boolean;
  previousCityBackup: StoredSaveEntry | null;
  budgetOpen: boolean;
  aiPanelOpen: boolean;
  policyPanelOpen: boolean;
  cheatPanelOpen: boolean;
  saveModalOpen: boolean;
  toolStatus: ToolStatus | null;
  inspector: InspectorData | null;
  snapshot: WorldSnapshot;
  attachEngine: (engine: GameEngine) => () => void;
  openStartMenu: () => void;
  cancelStartMenu: () => void;
  previewMapConfig: (terrainType: TerrainPreset, mapSize: MapSizeOption, seed?: number) => void;
  startNewCity: (config: NewCityConfig) => void;
  previewRealCity: (
    data: RealCityMapData,
    config: RealCityImportConfig,
  ) => RealCityImportSummary | null;
  startRealCity: (
    data: RealCityMapData,
    config: RealCityImportConfig,
  ) => RealCityImportSummary | null;
  setSpeed: (speed: SimSpeed) => void;
  setActiveTool: (tool: ActiveTool) => void;
  setRoadDrawMode: (mode: RoadDrawMode) => void;
  setBridgeHeightOffset: (offset: number) => void;
  setBridgeStyle: (style: BridgeStyle) => void;
  hoverRoadSuggestion: (id: string | null) => void;
  applyRoadSuggestion: (id: string) => void;
  cancelRoadSuggestions: () => void;
  setSelectedBridgeHeight: (offset: number) => void;
  setSelectedBridgeStyle: (style: BridgeStyle) => void;
  smoothSelectedRoadJunctions: () => void;
  toggleTunnelXray: () => void;
  demolishSelectedRoad: () => void;
  triggerIncident: (kind: IncidentKind) => void;
  triggerDisaster: (kind: DisasterKind) => void;
  setAutoEventsEnabled: (enabled: boolean) => void;
  focusCameraAt: (x: number, z: number) => void;
  selectIncident: (incidentId: string) => void;
  selectDisaster: () => void;
  followVehicleById: (vehicleId: string) => void;
  setZoneBrushMode: (mode: ZoneBrushMode) => void;
  setZoneBrushSize: (size: ZoneBrushSize) => void;
  setTerraformBrushSize: (size: TerraformBrushSize) => void;
  setOverlayMode: (mode: OverlayMode) => void;
  setDayNightMode: (mode: DayNightMode) => void;
  toggleHdr: () => void;
  setWeatherMode: (mode: WeatherMode) => void;
  toggleSoundMute: () => void;
  setSoundVolume: (volume: number) => void;
  toggleBudgetPanel: () => void;
  toggleAIPanel: () => void;
  closeAIPanel: () => void;
  togglePolicyPanel: () => void;
  closePolicyPanel: () => void;
  togglePolicy: (id: PolicyId) => void;
  toggleCheatPanel: () => void;
  toggleSaveModal: () => void;
  closeAllPanels: () => void;
  setAIConfig: (partial: Partial<AIConfig>) => void;
  stepAINow: () => void;
  setCheatState: (partial: Partial<CheatState>) => void;
  cheatAddMoney: (amount: number) => void;
  cheatFillEmptyZones: () => void;
  cheatUpgradeAllBuildings: () => void;
  setCityName: (name: string) => void;
  exportWorldState: () => SerializedWorldV1 | null;
  loadWorldState: (data: SerializedWorldV1) => void;
  resetCity: () => void;
  setTaxRate: (zone: keyof TaxRates, rate: number) => void;
  clearSelection: () => void;
  toggleFollowCamera: () => void;
  cycleSelectedBuildingVariant: () => void;
  demolishSelectedBuilding: () => void;
  demolishSelectedService: () => void;
  setSelectedDomeEvent: (event: DomeEventKind) => void;
  commandEmergencyUnitToIncident: (
    incidentId: string,
    unitKind: 'police_car' | 'ambulance' | 'fire_truck',
  ) => void;
  commandSelectedVehicleToIncident: (incidentId: string) => void;
  toggleManualVehicleCommand: () => void;
  resetCamera: () => void;
}

const initialSnapshot: WorldSnapshot = {
  cityName: '晨曦河谷',
  terrainType: 'valley',
  terrainBiome: 'temperate',
  isRealWorld: false,
  mapSize: 320,
  terrainSeed: 42,
  treasury: 100000,
  weeklyIncome: 0,
  population: 0,
  happiness: 76,
  congestion: 0,
  activities: EMPTY_ACTIVITIES,
  metroEnabled: false,
  commute: EMPTY_COMMUTE,
  parking: EMPTY_PARKING,
  travel: { ...EMPTY_DAY, delayed: 0, waiting: 0 },
  transit: { stops: [], routes: [], bottlenecks: [] },
  housing: { capacity: 0, vacant: 0, abandoned: 0, declining: 0, netMigration: 0 },
  roadCount: 0,
  floodedRoadCount: 0,
  floodedTunnelCount: 0,
  buildingCount: 0,
  serviceCount: 0,
  vehicleCount: 0,
  roadPassengerCount: 0,
  pedestrianCount: 0,
  boatCount: 0,
  boatPassengerCount: 0,
  aircraftCount: 0,
  airPassengerCount: 0,
  cableCarCount: 0,
  cableCarPassengerCount: 0,
  demand: { residential: 0.65, commercial: 0.35, industrial: 0.45 },
  utilities: {
    powerSupply: 25,
    powerDemand: 0,
    waterSupply: 25,
    waterDemand: 0,
    wasteCapacity: 30,
    wasteProduced: 0,
    unpoweredCount: 0,
    unwateredCount: 0,
  },
  budget: {
    taxRates: { residential: 9, commercial: 9, industrial: 9 },
    filledJobs: 0,
    totalJobs: 0,
    taxIncomeR: 0,
    taxIncomeC: 0,
    taxIncomeI: 0,
    totalIncome: 0,
    roadUpkeep: 0,
    serviceUpkeep: 0,
    totalExpenses: 0,
    netIncome: 0,
  },
  clock: {
    tick: 0,
    day: 1,
    hour: 9,
    minute: 30,
    dayProgress: 9.5 / 24,
    speed: 1,
    formattedTime: '09:30',
    formattedDate: '第 1 天',
  },
  weather: {
    mode: 'auto',
    current: 'clear',
    next: 'cloudy',
    transition: 1,
    rainIntensity: 0,
    cloudCover: 0.14,
    fogFactor: 0.18,
    windStrength: 0.2,
    lightningFlash: 0,
    snowIntensity: 0,
    hailIntensity: 0,
    rainbowFactor: 0,
    windParticles: 0,
    heatHaze: 0,
    snowAccumulation: 0,
    tideOffset: 0,
    tideLevel: 0,
    tideLabel: '漲潮',
    label: '晴朗',
  },
  emergency: {
    autoEventsEnabled: true,
    activeIncidents: [],
    activeDisaster: null,
    lavaFlows: [],
    resolvedCount: 0,
    shakeIntensity: 0,
  },
  milestones: {
    currentTierLabel: '新興開拓地',
    currentTier: 0,
    unlockedIds: [],
    nextMilestone: CITY_MILESTONES[0],
    activePolicies: [],
    weeklyPolicyUpkeep: 0,
    latestNotification: null,
  },
  ai: {
    config: {
      enabled: false,
      strategy: 'balanced',
      pace: 'normal',
      reserveBudget: 5000,
      allowTransit: true,
      allowTerraform: true,
      autoTax: true,
    },
    statusText: '待機中（未啟用）',
    actionsCount: 0,
    recentLogs: [],
  },
  cheat: {
    enabled: false,
    unlimitedMoney: false,
    infiniteUtilities: false,
    maxDemand: false,
    instantGrowth: false,
  },
};

export const useHudStore = create<HudState>((set, get) => ({
  engine: null,
  fps: 60,
  activeTool: 'select',
  roadDrawMode: 'straight',
  bridgeHeightOffset: 0,
  bridgeStyle: 'cable_stayed',
  roadSuggestions: [],
  highlightedSuggestionId: null,
  choosingRoadSuggestion: false,
  roadSuggestionReason: '',
  zoneBrushMode: 'paint',
  zoneBrushSize: 'md',
  terraformBrushSize: 'md',
  overlayMode: 'none',
  dayNightMode: 'auto',
  hdrEnabled: true,
  soundMuted: false,
  soundVolume: 0.7,
  startMenuOpen: true,
  previousCityBackup: null,
  budgetOpen: false,
  aiPanelOpen: false,
  policyPanelOpen: false,
  cheatPanelOpen: false,
  saveModalOpen: false,
  toolStatus: null,
  inspector: null,
  snapshot: initialSnapshot,

  attachEngine: (engine) => {
    set({ engine });
    const unsub = engine.subscribe(
      ({
        fps,
        activeTool,
        snapshot,
        roadDrawMode,
        bridgeHeightOffset,
        bridgeStyle,
        roadSuggestions,
        highlightedSuggestionId,
        choosingRoadSuggestion,
        roadSuggestionReason,
        zoneBrushMode,
        zoneBrushSize,
        terraformBrushSize,
        overlayMode,
        dayNightMode,
        hdrEnabled,
        soundMuted,
        soundVolume,
        toolStatus,
        inspector,
      }) => {
        set({
          fps,
          activeTool,
          snapshot,
          roadDrawMode,
          bridgeHeightOffset,
          bridgeStyle,
          roadSuggestions,
          highlightedSuggestionId,
          choosingRoadSuggestion,
          roadSuggestionReason,
          zoneBrushMode,
          zoneBrushSize,
          terraformBrushSize,
          overlayMode,
          dayNightMode,
          hdrEnabled,
          soundMuted,
          soundVolume,
          toolStatus,
          inspector,
        });
      },
    );
    return () => {
      unsub();
      set({ engine: null, previousCityBackup: null });
    };
  },

  openStartMenu: () => {
    const { engine, startMenuOpen, previousCityBackup } = get();
    let backup = previousCityBackup;
    if (!startMenuOpen && engine) {
      try {
        backup = engine.captureAutoSave();
      } catch {
        backup = null;
      }
    }
    set({
      startMenuOpen: true,
      previousCityBackup: backup,
      saveModalOpen: false,
      budgetOpen: false,
      aiPanelOpen: false,
      policyPanelOpen: false,
      cheatPanelOpen: false,
      activeTool: 'select',
    });
    engine?.setStartMenuActive(true);
  },

  cancelStartMenu: () => {
    const { engine, previousCityBackup } = get();
    if (!engine || !previousCityBackup) return;
    engine.loadWorldState(previousCityBackup.data);
    const speed = previousCityBackup.meta.speed;
    if (speed !== undefined && [0, 1, 2, 4, 8, 16].includes(speed)) {
      engine.setSpeed(speed);
    }
    set({
      startMenuOpen: false,
      previousCityBackup: null,
      saveModalOpen: false,
    });
  },

  previewMapConfig: (terrainType, mapSize, seed) => {
    get().engine?.previewMapConfig(terrainType, mapSize, seed);
  },

  startNewCity: (config) => {
    get().engine?.startNewCity(config);
    set({
      startMenuOpen: false,
      previousCityBackup: null,
      saveModalOpen: false,
      budgetOpen: false,
      aiPanelOpen: false,
      policyPanelOpen: false,
      cheatPanelOpen: false,
      activeTool: 'select',
    });
  },

  previewRealCity: (data, config) => {
    return get().engine?.previewRealCity(data, config) ?? null;
  },

  startRealCity: (data, config) => {
    const summary = get().engine?.startRealCity(data, config) ?? null;
    set({
      startMenuOpen: false,
      previousCityBackup: null,
      saveModalOpen: false,
      budgetOpen: false,
      aiPanelOpen: false,
      policyPanelOpen: false,
      cheatPanelOpen: false,
      activeTool: 'select',
    });
    return summary;
  },

  setSpeed: (speed) => {
    get().engine?.setSpeed(speed);
  },

  setActiveTool: (tool) => {
    set({ activeTool: tool });
    get().engine?.setActiveTool(tool);
  },

  setRoadDrawMode: (mode) => {
    set({ roadDrawMode: mode });
    get().engine?.setRoadDrawMode(mode);
  },

  setBridgeHeightOffset: (offset) => {
    set({ bridgeHeightOffset: offset });
    get().engine?.setBridgeHeightOffset(offset);
  },

  setBridgeStyle: (style) => {
    set({ bridgeStyle: style });
    get().engine?.setBridgeStyle(style);
  },

  hoverRoadSuggestion: (id) => {
    get().engine?.hoverRoadSuggestion(id);
  },

  applyRoadSuggestion: (id) => {
    get().engine?.applyRoadSuggestion(id);
  },

  cancelRoadSuggestions: () => {
    get().engine?.cancelRoadSuggestions();
  },

  setSelectedBridgeHeight: (offset) => {
    get().engine?.setSelectedBridgeHeight(offset);
  },

  setSelectedBridgeStyle: (style) => {
    get().engine?.setSelectedBridgeStyle(style);
  },

  smoothSelectedRoadJunctions: () => {
    get().engine?.smoothSelectedRoadJunctions();
  },

  toggleTunnelXray: () => {
    get().engine?.toggleTunnelXray();
  },

  demolishSelectedRoad: () => {
    get().engine?.demolishSelectedRoad();
  },

  triggerIncident: (kind) => {
    get().engine?.triggerIncident(kind);
  },

  triggerDisaster: (kind) => {
    get().engine?.triggerDisaster(kind);
  },

  setAutoEventsEnabled: (enabled) => {
    get().engine?.setAutoEventsEnabled(enabled);
  },

  focusCameraAt: (x, z) => {
    get().engine?.focusCameraAt(x, z);
  },

  selectIncident: (incidentId) => {
    get().engine?.selectIncident(incidentId);
  },

  selectDisaster: () => {
    get().engine?.selectDisaster();
  },

  followVehicleById: (vehicleId) => {
    get().engine?.followVehicleById(vehicleId);
  },

  setZoneBrushMode: (mode) => {
    set({ zoneBrushMode: mode });
    get().engine?.setZoneBrushMode(mode);
  },

  setZoneBrushSize: (size) => {
    set({ zoneBrushSize: size });
    get().engine?.setZoneBrushSize(size);
  },

  setTerraformBrushSize: (size) => {
    set({ terraformBrushSize: size });
    get().engine?.setTerraformBrushSize(size);
  },

  setOverlayMode: (mode) => {
    set({ overlayMode: mode });
    get().engine?.setOverlayMode(mode);
  },

  setDayNightMode: (mode) => {
    set({ dayNightMode: mode });
    get().engine?.setDayNightMode(mode);
  },

  toggleHdr: () => {
    get().engine?.toggleHdr();
  },

  setWeatherMode: (mode) => {
    get().engine?.setWeatherMode(mode);
  },

  toggleSoundMute: () => {
    get().engine?.toggleSoundMute();
  },

  setSoundVolume: (volume) => {
    get().engine?.setSoundVolume(volume);
  },

  toggleBudgetPanel: () => {
    set((s) => ({
      budgetOpen: !s.budgetOpen,
      cheatPanelOpen: !s.budgetOpen ? false : s.cheatPanelOpen,
    }));
  },

  toggleAIPanel: () => {
    const state = get();
    const nextEnabled = !state.snapshot.ai.config.enabled;
    if (nextEnabled && state.snapshot.clock.speed === 0) {
      state.engine?.setSpeed(1);
    }
    state.engine?.setAIConfig({ enabled: nextEnabled });
    set({ aiPanelOpen: nextEnabled });
  },

  closeAIPanel: () => {
    set({ aiPanelOpen: false });
  },

  togglePolicyPanel: () => {
    set((s) => ({
      policyPanelOpen: !s.policyPanelOpen,
      budgetOpen: !s.policyPanelOpen ? false : s.budgetOpen,
      cheatPanelOpen: !s.policyPanelOpen ? false : s.cheatPanelOpen,
    }));
  },

  closePolicyPanel: () => {
    set({ policyPanelOpen: false });
  },

  togglePolicy: (id) => {
    get().engine?.togglePolicy(id);
  },

  toggleCheatPanel: () => {
    set((s) => ({
      cheatPanelOpen: !s.cheatPanelOpen,
      budgetOpen: !s.cheatPanelOpen ? false : s.budgetOpen,
    }));
  },

  toggleSaveModal: () => {
    set((s) => ({ saveModalOpen: !s.saveModalOpen }));
  },

  closeAllPanels: () => {
    set({
      budgetOpen: false,
      aiPanelOpen: false,
      policyPanelOpen: false,
      cheatPanelOpen: false,
      saveModalOpen: false,
    });
  },

  setAIConfig: (partial) => {
    get().engine?.setAIConfig(partial);
  },

  stepAINow: () => {
    get().engine?.stepAINow();
  },

  setCheatState: (partial) => {
    get().engine?.setCheatState(partial);
  },

  cheatAddMoney: (amount) => {
    get().engine?.cheatAddMoney(amount);
  },

  cheatFillEmptyZones: () => {
    get().engine?.cheatFillEmptyZones();
  },

  cheatUpgradeAllBuildings: () => {
    get().engine?.cheatUpgradeAllBuildings();
  },

  setCityName: (name) => {
    get().engine?.setCityName(name);
  },

  exportWorldState: () => {
    return get().engine?.exportWorldState() ?? null;
  },

  loadWorldState: (data) => {
    get().engine?.loadWorldState(data);
    set({
      startMenuOpen: false,
      previousCityBackup: null,
      saveModalOpen: false,
    });
  },

  resetCity: () => {
    get().engine?.resetCity();
  },

  setTaxRate: (zone, rate) => {
    get().engine?.setTaxRate(zone, rate);
  },

  clearSelection: () => {
    get().engine?.clearSelection();
  },

  toggleFollowCamera: () => {
    get().engine?.toggleFollowCamera();
  },

  cycleSelectedBuildingVariant: () => {
    get().engine?.cycleSelectedBuildingVariant();
  },

  demolishSelectedBuilding: () => {
    get().engine?.demolishSelectedBuilding();
  },

  demolishSelectedService: () => {
    get().engine?.demolishSelectedService();
  },

  setSelectedDomeEvent: (event) => {
    get().engine?.setSelectedDomeEvent(event);
  },

  commandEmergencyUnitToIncident: (incidentId, unitKind) => {
    get().engine?.commandEmergencyUnitToIncident(incidentId, unitKind);
  },

  commandSelectedVehicleToIncident: (incidentId) => {
    get().engine?.commandSelectedVehicleToIncident(incidentId);
  },

  toggleManualVehicleCommand: () => {
    get().engine?.toggleManualVehicleCommand();
  },

  resetCamera: () => {
    get().engine?.resetCamera();
  },
}));
