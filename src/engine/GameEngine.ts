import * as THREE from 'three';
import { setBuildingSnowLevel, setBuildingWindowGlow } from '../assets/BuildingFactory';
import { setCivicSnowLevel, setCivicWindowGlow } from '../assets/CivicFactory';
import {
  WorldState,
  type ActiveTool,
  type CheatState,
  type NewCityConfig,
  type SerializedWorldV1,
  type WorldSnapshot,
} from '../sim/WorldState';
import {
  TerrainData,
  generateRandomSeed,
  type MapSizeOption,
  type TerrainPreset,
  type TerraformBrushSize,
} from '../sim/TerrainData';
import type { WeatherMode } from '../sim/WeatherSystem';
import type { DisasterKind, IncidentKind } from '../sim/EmergencySystem';
import type { AIConfig } from '../sim/ai/CityAIAgent';
import type { RealCityMapData } from '../sim/realworld/OsmParser';
import type {
  RealCityImportConfig,
  RealCityImportSummary,
} from '../sim/realworld/RealCityBuilder';
import { saveToSlot } from '../sim/SaveStorage';
import type { SimSpeed } from '../sim/SimClock';
import { evalQuadBezier } from '../sim/road/BezierMath';
import { getSegmentBridgeClearance, isTunnelRoadType } from '../sim/road/RoadElevation';
import type { RoadRouteSuggestion } from '../sim/road/RoadRoutePlanner';
import { ROAD_SPECS, type RoadDrawMode, type Vec2 } from '../sim/road/RoadTypes';
import { SERVICE_SPECS, type OverlayMode, type TaxRates } from '../sim/services/ServiceTypes';
import type { AircraftKind, AircraftMission, AircraftPhase } from '../sim/traffic/AirTrafficSystem';
import { BOAT_AIR_DRAFT, type BoatKind } from '../sim/traffic/BoatSystem';
import type { TripPurpose, VehicleKind, VehicleState } from '../sim/traffic/TrafficSystem';
import {
  getBuildingStyleName,
  type ActiveZoneType,
  type ZoneBrushMode,
  type ZoneBrushSize,
} from '../sim/zoning/ZoneTypes';
import { AirTrafficRenderer } from './AirTrafficRenderer';
import { BoatRenderer } from './BoatRenderer';
import { BuildingRenderer } from './BuildingRenderer';
import { CableCarRenderer } from './CableCarRenderer';
import { CameraController } from './CameraController';
import { EmergencyRenderer } from './EmergencyRenderer';
import { LightingRig, type DayNightMode } from './LightingRig';
import { OverlayRenderer } from './OverlayRenderer';
import { PedestrianRenderer } from './PedestrianRenderer';
import { RoadMeshBuilder } from './RoadMeshBuilder';
import { ServiceRenderer } from './ServiceRenderer';
import { SmokeRenderer } from './SmokeRenderer';
import { SoundManager } from './SoundManager';
import { TerrainRenderer } from './TerrainRenderer';
import { ToolController, type SelectionTarget, type ToolStatus } from './ToolController';
import { TrafficRenderer } from './TrafficRenderer';
import { UtilityAlertRenderer } from './UtilityAlertRenderer';
import { WeatherRenderer } from './WeatherRenderer';
import { ZoneRenderer } from './ZoneRenderer';

export type InspectorData =
  | {
      kind: 'vehicle';
      id: string;
      vehicleLabel: string;
      purposeLabel: string;
      speedKmh: number;
      passengers: number;
      capacity: number;
      stateLabel: string;
      following: boolean;
    }
  | {
      kind: 'boat';
      id: string;
      boatLabel: string;
      speedKnots: number;
      passengers: number;
      capacity: number;
      blockedByBridge?: boolean;
      stateLabel: string;
      routeLabel?: string;
      completedTrips?: number;
      following: boolean;
    }
  | {
      kind: 'aircraft';
      id: string;
      aircraftLabel: string;
      missionLabel: string;
      speedKmh: number;
      altitudeM: number;
      passengers: number;
      capacity: number;
      phaseLabel: string;
      following: boolean;
    }
  | {
      kind: 'cable_car';
      id: string;
      routeLabel: string;
      speedKmh: number;
      altitudeM: number;
      passengers: number;
      capacity: number;
      completedTrips: number;
      following: boolean;
    }
  | {
      kind: 'building';
      id: string;
      zoneLabel: string;
      styleName: string;
      level: number;
      residents: number;
      jobs: number;
      hasPower: boolean;
      hasWater: boolean;
      powerReason?: 'no_coverage' | 'overload';
      waterReason?: 'no_coverage' | 'overload';
    }
  | {
      kind: 'service';
      id: string;
      label: string;
      upkeep: number;
      powerOutput: number;
      waterOutput: number;
      wasteOutput: number;
      coverageRadius: number;
      refund: number;
      pierLabel?: string;
      waitingPassengers?: number;
      servedPassengers?: number;
      cableLabel?: string;
      cableLines?: number;
      cableServed?: number;
    }
  | {
      kind: 'road';
      id: string;
      roadLabel: string;
      isTunnel: boolean;
      isMountainTunnel: boolean;
      isBridge: boolean;
      lengthM: number;
      vehiclesInside: number;
      flooded: boolean;
      floodReason: 'rain' | 'tide' | 'tunnel_flood' | null;
      floodDepthCm: number;
      xrayActive: boolean;
      bridgeHeightOffset: number;
      bridgeClearanceM: number | null;
      passableBoats: Array<{ label: string; airDraft: number; passable: boolean }>;
      refund: number;
    };

export interface EngineTelemetry {
  fps: number;
  activeTool: ActiveTool;
  snapshot: WorldSnapshot;
  roadDrawMode: RoadDrawMode;
  bridgeHeightOffset: number;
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
  toolStatus: ToolStatus | null;
  inspector: InspectorData | null;
}

type TelemetryListener = (telemetry: EngineTelemetry) => void;

const VEHICLE_KIND_LABELS: Record<VehicleKind, string> = {
  sedan: '房車',
  hatchback: '掀背車',
  suv: '休旅車',
  taxi: '計程車',
  motorcycle: '機車',
  bicycle: '腳踏車',
  truck: '貨運卡車',
  tanker_truck: '油罐車',
  bus: '市區公車',
  metro_train: '捷運列車',
  garbage_truck: '垃圾車',
  fire_truck: '消防車',
  police_car: '警車',
  ambulance: '救護車',
};

const TRIP_PURPOSE_LABELS: Record<TripPurpose, string> = {
  commute: '通勤上班',
  shop: '購物出行',
  freight: '商業貨運',
  visit: '鄰里拜訪',
  service_patrol: '公共服務巡邏',
  public_transit: '大眾運輸',
  emergency: '緊急救援出勤',
};

const VEHICLE_STATE_LABELS: Record<VehicleState, string> = {
  moving: '行駛中',
  waiting_signal: '停等紅燈',
  queued: '緩行排隊',
  flood_blocked: '積水受阻',
  on_scene: '現場執勤中',
};

const BOAT_KIND_LABELS: Record<BoatKind, string> = {
  sailboat: '休閒帆船',
  ferry: '水上渡輪',
  cargo_ship: '內河貨輪',
  cruise_ship: '豪華郵輪',
};

const AIRCRAFT_KIND_LABELS: Record<AircraftKind, string> = {
  helicopter: '都市直升機',
  airplane: '商用客機',
};

const AIRCRAFT_MISSION_LABELS: Record<AircraftMission, string> = {
  patrol: '空中警備巡邏',
  medical: '緊急醫療救護',
  news: '新聞空拍採訪',
  charter: '商務包機接駁',
  commercial_flight: '定期民航客運',
};

const AIRCRAFT_PHASE_LABELS: Record<AircraftPhase, string> = {
  takeoff: '起飛爬升中',
  cruise: '高空巡航中',
  landing: '進場降落中',
  parked: '停機坪上下客',
};

const BUILDING_ZONE_LABELS: Record<ActiveZoneType, string> = {
  residential: '住宅區',
  commercial: '商業區',
  industrial: '工業區',
};

/**
 * Imperative Three.js engine bridging the 3D scene and pure-TS WorldState.
 */
export class GameEngine {
  public readonly world = new WorldState();
  public readonly scene = new THREE.Scene();
  public readonly renderer: THREE.WebGLRenderer;
  public readonly cameraController: CameraController;
  private readonly lightingRig: LightingRig;
  private readonly terrainRenderer: TerrainRenderer;
  private readonly roadMeshBuilder: RoadMeshBuilder;
  private readonly zoneRenderer: ZoneRenderer;
  private readonly buildingRenderer: BuildingRenderer;
  private readonly serviceRenderer: ServiceRenderer;
  private readonly smokeRenderer: SmokeRenderer;
  private readonly overlayRenderer: OverlayRenderer;
  private readonly trafficRenderer: TrafficRenderer;
  private readonly pedestrianRenderer: PedestrianRenderer;
  private readonly boatRenderer: BoatRenderer;
  private readonly airTrafficRenderer: AirTrafficRenderer;
  private readonly cableCarRenderer: CableCarRenderer;
  private readonly utilityAlertRenderer: UtilityAlertRenderer;
  private readonly weatherRenderer: WeatherRenderer;
  private readonly emergencyRenderer: EmergencyRenderer;
  private readonly sound = new SoundManager();
  private readonly toolController: ToolController;
  private readonly selectionRing: THREE.Mesh;
  private readonly selectionRingMat: THREE.MeshBasicMaterial;

  private activeTool: ActiveTool = 'select';
  private dayNightMode: DayNightMode = 'auto';
  private hdrEnabled = true;
  private toolStatus: ToolStatus | null = null;
  private selection: SelectionTarget = null;
  private tunnelXrayEnabled = false;
  private followCamera = false;

  private rafId: number | null = null;
  private lastFrameTime = 0;
  private elapsedSeconds = 0;
  private autoSaveAccumulator = 0;

  // FPS & throttled HUD sync (~5 Hz)
  private frameCounter = 0;
  private fpsAccumulator = 0;
  private currentFps = 60;
  private hudSyncAccumulator = 0;
  private readonly listeners = new Set<TelemetryListener>();
  private readonly resizeObserver: ResizeObserver;

  constructor(private readonly container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(
      container.clientWidth || window.innerWidth,
      container.clientHeight || window.innerHeight,
    );
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;

    container.appendChild(this.renderer.domElement);

    this.world.terrain = new TerrainData(320, generateRandomSeed(), 'valley');
    this.lightingRig = new LightingRig(this.scene);
    this.terrainRenderer = new TerrainRenderer(this.world.terrain);
    this.scene.add(this.terrainRenderer.group);

    this.cameraController = new CameraController(
      this.renderer.domElement,
      this.world.terrain.halfSize,
    );
    this.cameraController.onManualPan = () => {
      if (this.followCamera) {
        this.followCamera = false;
        this.emitTelemetry();
      }
    };

    this.roadMeshBuilder = new RoadMeshBuilder();
    this.scene.add(this.roadMeshBuilder.group);

    this.zoneRenderer = new ZoneRenderer();
    this.scene.add(this.zoneRenderer.group);

    this.buildingRenderer = new BuildingRenderer();
    this.scene.add(this.buildingRenderer.group);

    this.serviceRenderer = new ServiceRenderer();
    this.scene.add(this.serviceRenderer.group);

    this.smokeRenderer = new SmokeRenderer();
    this.scene.add(this.smokeRenderer.group);

    this.overlayRenderer = new OverlayRenderer();
    this.scene.add(this.overlayRenderer.group);

    this.trafficRenderer = new TrafficRenderer();
    this.scene.add(this.trafficRenderer.group);

    this.pedestrianRenderer = new PedestrianRenderer();
    this.scene.add(this.pedestrianRenderer.group);

    this.boatRenderer = new BoatRenderer();
    this.scene.add(this.boatRenderer.group);

    this.airTrafficRenderer = new AirTrafficRenderer();
    this.scene.add(this.airTrafficRenderer.group);

    this.cableCarRenderer = new CableCarRenderer();
    this.scene.add(this.cableCarRenderer.group);

    this.utilityAlertRenderer = new UtilityAlertRenderer();
    this.scene.add(this.utilityAlertRenderer.group);

    this.weatherRenderer = new WeatherRenderer(this.world.terrain.halfSize);
    this.scene.add(this.weatherRenderer.group);

    this.emergencyRenderer = new EmergencyRenderer();
    this.scene.add(this.emergencyRenderer.group);

    this.hdrEnabled = this.loadHdrPref();

    const selRingGeo = new THREE.RingGeometry(0.82, 1.0, 32);
    selRingGeo.rotateX(-Math.PI / 2);
    this.selectionRingMat = new THREE.MeshBasicMaterial({
      color: 0xfbbf24,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.selectionRing = new THREE.Mesh(selRingGeo, this.selectionRingMat);
    this.selectionRing.visible = false;
    this.scene.add(this.selectionRing);

    this.toolController = new ToolController(
      this.renderer.domElement,
      this.cameraController.camera,
      this.world,
      this.terrainRenderer,
      () => {
        this.syncWorldRenderers();
        this.emitTelemetry();
      },
      (status) => {
        this.toolStatus = status;
        this.emitTelemetry();
      },
      () => {
        this.emitTelemetry();
      },
      (target) => {
        this.selection = target;
        this.followCamera = false;
        if (target?.kind === 'road') {
          const seg = this.world.roads.segments.get(target.id);
          this.tunnelXrayEnabled = Boolean(seg && isTunnelRoadType(seg.type));
        } else {
          this.tunnelXrayEnabled = false;
        }
        this.syncTunnelXrayVisuals();
        this.emitTelemetry();
      },
      () => {
        if (this.activeTool !== 'select') {
          this.setActiveTool('select', true);
        } else if (this.selection) {
          this.clearSelection();
        }
      },
      (sfx) => this.sound.play(sfx),
    );
    this.scene.add(this.toolController.group);

    window.addEventListener('pointerdown', this.onUserAudioUnlock, { passive: true });
    window.addEventListener('keydown', this.onUserAudioUnlock, { passive: true });

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);
  }

  private readonly onUserAudioUnlock = (): void => {
    this.sound.unlock();
  };

  private loadHdrPref(): boolean {
    try {
      const raw = window.localStorage?.getItem('thecity_gfx_v1');
      if (!raw) return true;
      const parsed = JSON.parse(raw) as { hdrEnabled?: boolean };
      return parsed.hdrEnabled ?? true;
    } catch {
      return true;
    }
  }

  public toggleHdr(): void {
    this.sound.play('ui_click');
    this.hdrEnabled = !this.hdrEnabled;
    try {
      window.localStorage?.setItem('thecity_gfx_v1', JSON.stringify({ hdrEnabled: this.hdrEnabled }));
    } catch {
      // Ignore storage errors
    }
    this.emitTelemetry();
  }

  public setWeatherMode(mode: WeatherMode): void {
    this.sound.play('ui_click');
    this.world.setWeatherMode(mode);
    this.emitTelemetry();
  }

  public toggleSoundMute(): void {
    this.sound.unlock();
    this.sound.toggleMute();
    this.emitTelemetry();
  }

  public setSoundVolume(volume: number): void {
    this.sound.unlock();
    this.sound.setVolume(volume);
    this.emitTelemetry();
  }

  public start(): void {
    if (this.rafId !== null) return;
    this.lastFrameTime = performance.now();
    this.emitTelemetry();
    this.rafId = requestAnimationFrame(this.loop);
  }

  public subscribe(listener: TelemetryListener): () => void {
    this.listeners.add(listener);
    listener(this.buildTelemetry());
    return () => {
      this.listeners.delete(listener);
    };
  }

  public setSpeed(speed: SimSpeed): void {
    if (this.world.clock.getSnapshot().speed !== speed) {
      this.sound.play('ui_click');
    }
    this.world.setSpeed(speed);
    this.emitTelemetry();
  }

  public setActiveTool(tool: ActiveTool, silent = false): void {
    if (!silent && this.activeTool !== tool) {
      this.sound.play('ui_click');
    }
    this.activeTool = tool;
    this.cameraController.allowLeftDragPan = tool === 'select';
    if (tool !== 'select') {
      this.selection = null;
      this.tunnelXrayEnabled = false;
      this.followCamera = false;
      this.selectionRing.visible = false;
      this.syncTunnelXrayVisuals();
    }
    this.toolController.setActiveTool(tool);
    this.syncWorldRenderers();
    this.emitTelemetry();
  }

  public setRoadDrawMode(mode: RoadDrawMode): void {
    this.toolController.setRoadDrawMode(mode);
    this.emitTelemetry();
  }

  public setBridgeHeightOffset(offset: number): void {
    this.toolController.setBridgeHeightOffset(offset);
    this.emitTelemetry();
  }

  public hoverRoadSuggestion(id: string | null): void {
    this.toolController.setHighlightedSuggestion(id);
  }

  public applyRoadSuggestion(id: string): void {
    this.toolController.applyRoadSuggestion(id);
  }

  public cancelRoadSuggestions(): void {
    this.toolController.cancelRoadSuggestions();
  }

  public setZoneBrushMode(mode: ZoneBrushMode): void {
    this.toolController.setZoneBrushMode(mode);
    this.emitTelemetry();
  }

  public setZoneBrushSize(size: ZoneBrushSize): void {
    this.toolController.setZoneBrushSize(size);
    this.emitTelemetry();
  }

  public setTerraformBrushSize(size: TerraformBrushSize): void {
    this.toolController.setTerraformBrushSize(size);
    this.emitTelemetry();
  }

  public setAIConfig(partial: Partial<AIConfig>): void {
    this.world.setAIConfig(partial);
    this.emitTelemetry();
  }

  public stepAINow(): void {
    if (this.world.stepAINow()) {
      for (const item of this.world.drainNatureClearQueue()) {
        this.terrainRenderer.clearNatureAlongPoints(item.points, item.radius);
      }
      this.terrainRenderer.sync(this.world.terrain);
      this.syncWorldRenderers();
    }
    this.emitTelemetry();
  }

  public setOverlayMode(mode: OverlayMode): void {
    this.sound.play('ui_click');
    this.overlayRenderer.setMode(mode);
    this.overlayRenderer.update(
      0,
      this.world.roads,
      this.world.terrain,
      this.world.traffic,
      this.world.services,
      this.world.zones,
    );
    this.emitTelemetry();
  }

  public setCheatState(partial: Partial<CheatState>): void {
    this.world.setCheatState(partial);
    this.overlayRenderer.update(
      0,
      this.world.roads,
      this.world.terrain,
      this.world.traffic,
      this.world.services,
      this.world.zones,
    );
    this.emitTelemetry();
  }

  public cheatAddMoney(amount: number): void {
    this.sound.play('cash_chime');
    this.world.cheatAddMoney(amount);
    this.emitTelemetry();
  }

  public cheatFillEmptyZones(): void {
    const count = this.world.cheatFillEmptyZones();
    if (count > 0) {
      const spawned = this.world.drainSpawnedBuildingPositions();
      if (spawned.length > 0) {
        this.terrainRenderer.clearNatureAlongPoints(spawned, 6.4);
      }
      this.syncWorldRenderers();
    }
    this.emitTelemetry();
  }

  public cheatUpgradeAllBuildings(): void {
    if (this.world.cheatUpgradeAllBuildings() > 0) {
      this.syncWorldRenderers();
    }
    this.emitTelemetry();
  }

  public setTaxRate(zone: keyof TaxRates, rate: number): void {
    this.world.setTaxRate(zone, rate);
    this.emitTelemetry();
  }

  public setDayNightMode(mode: DayNightMode): void {
    this.sound.play('ui_click');
    this.dayNightMode = mode;
    this.emitTelemetry();
  }

  public setCityName(name: string): void {
    this.world.setCityName(name);
    this.emitTelemetry();
  }

  public setStartMenuActive(active: boolean): void {
    this.cameraController.autoOrbit = active;
    if (active) {
      this.selection = null;
      this.tunnelXrayEnabled = false;
      this.followCamera = false;
      this.selectionRing.visible = false;
      this.syncTunnelXrayVisuals();
      this.setActiveTool('select', true);
      this.world.setSpeed(0);
    }
    this.emitTelemetry();
  }

  public previewMapConfig(
    terrainType: TerrainPreset,
    mapSize: MapSizeOption,
    seed?: number,
  ): void {
    const nextSeed = seed ?? this.world.terrain.seed;
    const hadImportedEntities =
      this.world.roads.segments.size > 0 ||
      this.world.zones.buildings.size > 0 ||
      this.world.services.buildings.size > 0;
    if (
      !hadImportedEntities &&
      this.world.terrain.preset === terrainType &&
      this.world.terrain.size === mapSize &&
      this.world.terrain.seed === nextSeed
    ) {
      return;
    }
    this.world.configureNewCity({
      cityName: this.world.cityName,
      terrainType,
      mapSize,
      startingTreasury: this.world.treasury,
      seed: nextSeed,
    });
    this.terrainRenderer.rebuild(this.world.terrain);
    this.cameraController.setWorldHalfSize(this.world.terrain.halfSize, true);
    if (hadImportedEntities) {
      this.syncWorldRenderers();
      this.overlayRenderer.update(
        0,
        this.world.roads,
        this.world.terrain,
        this.world.traffic,
        this.world.services,
        this.world.zones,
      );
    }
    this.emitTelemetry();
  }

  private clearNatureForWorldEntities(): void {
    for (const seg of this.world.roads.segments.values()) {
      const curve = this.world.roads.getSegmentCurve(seg);
      if (isTunnelRoadType(seg.type)) {
        this.terrainRenderer.clearNatureAlongPoints(
          [curve.p0, curve.p2],
          ROAD_SPECS[seg.type].totalWidth * 0.5 + 4.0,
        );
        continue;
      }
      const pts: Vec2[] = [];
      const steps = Math.max(10, Math.ceil(seg.length / 1.8));
      for (let i = 0; i <= steps; i++) {
        pts.push(evalQuadBezier(curve.p0, curve.p1, curve.p2, i / steps));
      }
      this.terrainRenderer.clearNatureAlongPoints(
        pts,
        ROAD_SPECS[seg.type].totalWidth * 0.5 + 3.2,
      );
    }
    const bPts: Vec2[] = Array.from(this.world.zones.buildings.values()).map((b) => ({
      x: b.x,
      z: b.z,
    }));
    if (bPts.length > 0) this.terrainRenderer.clearNatureAlongPoints(bPts, 6.4);
    for (const svc of this.world.services.buildings.values()) {
      this.terrainRenderer.clearNatureAlongPoints(
        [{ x: svc.x, z: svc.z }],
        SERVICE_SPECS[svc.type].size * 0.72 + 2.0,
      );
    }
  }

  public previewRealCity(
    data: RealCityMapData,
    config: RealCityImportConfig,
  ): RealCityImportSummary {
    this.selection = null;
    this.followCamera = false;
    this.selectionRing.visible = false;
    this.cameraController.autoOrbit = true;

    const summary = this.world.importRealCity(data, config);
    this.terrainRenderer.rebuild(this.world.terrain);
    this.cameraController.setWorldHalfSize(this.world.terrain.halfSize, true);
    this.clearNatureForWorldEntities();
    this.world.setSpeed(0);
    this.syncWorldRenderers();
    this.overlayRenderer.update(
      0,
      this.world.roads,
      this.world.terrain,
      this.world.traffic,
      this.world.services,
      this.world.zones,
    );
    this.emitTelemetry();
    return summary;
  }

  public startRealCity(
    data: RealCityMapData,
    config: RealCityImportConfig,
  ): RealCityImportSummary {
    this.selection = null;
    this.followCamera = false;
    this.selectionRing.visible = false;
    this.cameraController.autoOrbit = false;

    const summary = this.world.importRealCity(data, config);
    this.terrainRenderer.rebuild(this.world.terrain);
    this.cameraController.setWorldHalfSize(this.world.terrain.halfSize, true);
    this.clearNatureForWorldEntities();

    this.setActiveTool('select', true);
    this.world.setSpeed(1);
    this.sound.play('cash_chime');
    this.syncWorldRenderers();
    this.overlayRenderer.update(
      0,
      this.world.roads,
      this.world.terrain,
      this.world.traffic,
      this.world.services,
      this.world.zones,
    );
    this.emitTelemetry();
    return summary;
  }

  public startNewCity(config: NewCityConfig): void {
    this.selection = null;
    this.followCamera = false;
    this.selectionRing.visible = false;
    this.cameraController.autoOrbit = false;

    const prevPreset = this.world.terrain.preset;
    const prevSize = this.world.terrain.size;
    const prevSeed = this.world.terrain.seed;
    this.world.configureNewCity(config);

    if (
      prevPreset !== this.world.terrain.preset ||
      prevSize !== this.world.terrain.size ||
      prevSeed !== this.world.terrain.seed
    ) {
      this.terrainRenderer.rebuild(this.world.terrain);
      this.cameraController.setWorldHalfSize(this.world.terrain.halfSize, true);
    } else {
      this.terrainRenderer.restoreAllNature();
      this.cameraController.resetView();
    }

    this.setActiveTool('select', true);
    this.world.setSpeed(1);
    this.sound.play('cash_chime');
    this.syncWorldRenderers();
    this.overlayRenderer.update(
      0,
      this.world.roads,
      this.world.terrain,
      this.world.traffic,
      this.world.services,
      this.world.zones,
    );
    this.emitTelemetry();
  }

  public exportWorldState(): SerializedWorldV1 {
    return this.world.serialize();
  }

  public loadWorldState(data: SerializedWorldV1): void {
    this.selection = null;
    this.followCamera = false;
    this.selectionRing.visible = false;
    this.cameraController.autoOrbit = false;

    const prevPreset = this.world.terrain.preset;
    const prevSize = this.world.terrain.size;
    const prevSeed = this.world.terrain.seed;
    this.world.deserialize(data);

    if (
      prevPreset !== this.world.terrain.preset ||
      prevSize !== this.world.terrain.size ||
      prevSeed !== this.world.terrain.seed
    ) {
      this.terrainRenderer.rebuild(this.world.terrain);
      this.cameraController.setWorldHalfSize(this.world.terrain.halfSize, true);
    } else {
      this.terrainRenderer.restoreAllNature();
      this.terrainRenderer.sync(this.world.terrain);
    }

    if (this.world.clock.getSnapshot().speed === 0) {
      this.world.setSpeed(1);
    }
    this.clearNatureForWorldEntities();

    this.sound.play('cash_chime');
    this.syncWorldRenderers();
    this.overlayRenderer.update(
      0,
      this.world.roads,
      this.world.terrain,
      this.world.traffic,
      this.world.services,
      this.world.zones,
    );
    this.emitTelemetry();
  }

  public resetCity(): void {
    this.selection = null;
    this.followCamera = false;
    this.selectionRing.visible = false;
    const prevPreset = this.world.terrain.preset;
    const prevSize = this.world.terrain.size;
    const prevSeed = this.world.terrain.seed;
    this.world.resetCity();
    if (
      prevPreset !== this.world.terrain.preset ||
      prevSize !== this.world.terrain.size ||
      prevSeed !== this.world.terrain.seed
    ) {
      this.terrainRenderer.rebuild(this.world.terrain);
      this.cameraController.setWorldHalfSize(this.world.terrain.halfSize, true);
    } else {
      this.terrainRenderer.restoreAllNature();
      this.terrainRenderer.sync(this.world.terrain);
    }
    this.syncWorldRenderers();
    this.overlayRenderer.update(
      0,
      this.world.roads,
      this.world.terrain,
      this.world.traffic,
      this.world.services,
      this.world.zones,
    );
    this.emitTelemetry();
  }

  public clearSelection(): void {
    this.selection = null;
    this.tunnelXrayEnabled = false;
    this.followCamera = false;
    this.selectionRing.visible = false;
    this.syncTunnelXrayVisuals();
    this.emitTelemetry();
  }

  public toggleFollowCamera(): void {
    if (
      this.selection?.kind === 'vehicle' ||
      this.selection?.kind === 'boat' ||
      this.selection?.kind === 'aircraft'
    ) {
      this.followCamera = !this.followCamera;
      this.emitTelemetry();
    }
  }

  public demolishSelectedBuilding(): void {
    if (this.selection?.kind !== 'building') return;
    if (this.world.bulldozeBuilding(this.selection.id)) {
      this.sound.play('bulldoze');
      this.selection = null;
      this.selectionRing.visible = false;
      this.syncWorldRenderers();
      this.emitTelemetry();
    }
  }

  public cycleSelectedBuildingVariant(): void {
    if (this.selection?.kind !== 'building') return;
    if (this.world.cycleBuildingVariant(this.selection.id)) {
      this.sound.play('ui_click');
      this.syncWorldRenderers();
      this.emitTelemetry();
    }
  }

  public demolishSelectedService(): void {
    if (this.selection?.kind !== 'service') return;
    if (this.world.bulldozeService(this.selection.id).ok) {
      this.sound.play('bulldoze');
      this.selection = null;
      this.selectionRing.visible = false;
      this.syncWorldRenderers();
      this.emitTelemetry();
    }
  }

  public setSelectedBridgeHeight(heightOffset: number): void {
    if (this.selection?.kind !== 'road') return;
    if (this.world.setBridgeHeight(this.selection.id, heightOffset)) {
      this.sound.play('bridge_build');
      this.syncWorldRenderers();
      this.emitTelemetry();
    }
  }

  public toggleTunnelXray(): void {
    if (this.selection?.kind !== 'road') return;
    const seg = this.world.roads.segments.get(this.selection.id);
    if (!seg || !isTunnelRoadType(seg.type)) return;
    this.tunnelXrayEnabled = !this.tunnelXrayEnabled;
    this.sound.play('ui_click');
    this.syncTunnelXrayVisuals();
    this.emitTelemetry();
  }

  public demolishSelectedRoad(): void {
    if (this.selection?.kind !== 'road') return;
    if (this.world.bulldozeSegment(this.selection.id).ok) {
      this.sound.play('bulldoze');
      this.selection = null;
      this.tunnelXrayEnabled = false;
      this.selectionRing.visible = false;
      this.syncTunnelXrayVisuals();
      this.syncWorldRenderers();
      this.emitTelemetry();
    }
  }

  public triggerIncident(kind: IncidentKind): void {
    this.sound.play('ui_click');
    this.world.triggerIncident(kind);
    this.emitTelemetry();
  }

  public triggerDisaster(kind: DisasterKind): void {
    this.sound.play('thunder');
    this.world.triggerDisaster(kind);
    this.emitTelemetry();
  }

  public setAutoEventsEnabled(enabled: boolean): void {
    this.sound.play('ui_click');
    this.world.setAutoEventsEnabled(enabled);
    this.emitTelemetry();
  }

  public focusCameraAt(x: number, z: number): void {
    this.followCamera = false;
    this.cameraController.followTarget(x, this.world.terrain.getHeightAt(x, z), z);
  }

  private syncTunnelXrayVisuals(): void {
    const seg =
      this.selection?.kind === 'road'
        ? this.world.roads.segments.get(this.selection.id)
        : undefined;
    const active = Boolean(this.tunnelXrayEnabled && seg && isTunnelRoadType(seg.type));
    this.terrainRenderer.setTunnelXray(active);
    if (active && seg) {
      const tunnelDepth = this.world.surfaceWater.getTunnelDepth(seg.id);
      this.roadMeshBuilder.setXrayTunnel(
        seg.id,
        tunnelDepth,
        this.world.roads,
        this.world.terrain,
      );
    } else {
      this.roadMeshBuilder.setXrayTunnel(null, 0, this.world.roads, this.world.terrain);
    }
  }

  public getActiveTool(): ActiveTool {
    return this.activeTool;
  }

  public resetCamera(): void {
    this.sound.play('ui_click');
    this.cameraController.resetView();
  }

  private syncWorldRenderers(): void {
    const isZoneTool =
      this.activeTool === 'zone_r' ||
      this.activeTool === 'zone_c' ||
      this.activeTool === 'zone_i';
    this.terrainRenderer.sync(this.world.terrain);
    this.roadMeshBuilder.sync(this.world.roads, this.world.terrain);
    this.zoneRenderer.sync(this.world.zones, isZoneTool);
    this.buildingRenderer.sync(this.world.zones);
    this.serviceRenderer.sync(this.world.services);
    this.syncTunnelXrayVisuals();
  }

  private buildInspectorData(): InspectorData | null {
    if (!this.selection) return null;
    if (this.selection.kind === 'vehicle') {
      const v = this.world.traffic.vehicles.get(this.selection.id);
      if (!v) return null;
      return {
        kind: 'vehicle',
        id: v.id,
        vehicleLabel: VEHICLE_KIND_LABELS[v.kind],
        purposeLabel: TRIP_PURPOSE_LABELS[v.purpose],
        speedKmh: Math.round(v.speed * 3.6),
        passengers: v.passengers,
        capacity: v.capacity,
        stateLabel: VEHICLE_STATE_LABELS[v.state],
        following: this.followCamera,
      };
    }

    if (this.selection.kind === 'boat') {
      const b = this.world.boats.boats.get(this.selection.id);
      if (!b) return null;
      const routeLabel =
        b.kind === 'ferry' && b.targetPierLabel
          ? b.originPierLabel && b.originPierLabel !== b.targetPierLabel
            ? `${b.originPierLabel} → ${b.targetPierLabel}`
            : `駛往 ${b.targetPierLabel}`
          : undefined;
      return {
        kind: 'boat',
        id: b.id,
        boatLabel: BOAT_KIND_LABELS[b.kind],
        speedKnots:
          b.state === 'boarding' || b.blockedByBridge
            ? 0
            : Math.max(1, Math.round(b.speed * 1.94)),
        passengers: b.passengers,
        capacity: b.capacity,
        blockedByBridge: b.blockedByBridge,
        stateLabel: b.blockedByBridge
          ? '橋梁淨高不足受阻'
          : b.state === 'boarding'
            ? '靠岸上下客'
            : b.kind === 'ferry' || b.kind === 'cruise_ship'
              ? '載客航行中'
              : '水域巡航中',
        routeLabel,
        completedTrips: b.completedTrips > 0 ? b.completedTrips : undefined,
        following: this.followCamera,
      };
    }

    if (this.selection.kind === 'aircraft') {
      const ac = this.world.airTraffic.aircraft.get(this.selection.id);
      if (!ac) return null;
      return {
        kind: 'aircraft',
        id: ac.id,
        aircraftLabel: AIRCRAFT_KIND_LABELS[ac.kind],
        missionLabel: AIRCRAFT_MISSION_LABELS[ac.mission],
        speedKmh: Math.round(ac.speed * 3.6),
        altitudeM: Math.max(0, Math.round(ac.y - ac.groundY)),
        passengers: ac.passengers,
        capacity: ac.capacity,
        phaseLabel: AIRCRAFT_PHASE_LABELS[ac.phase],
        following: this.followCamera,
      };
    }

    if (this.selection.kind === 'cable_car') {
      const cc = this.world.cableCars.cabins.get(this.selection.id);
      if (!cc) return null;
      const groundY = this.world.terrain.getHeightAt(cc.x, cc.z);
      return {
        kind: 'cable_car',
        id: cc.id,
        routeLabel: cc.routeLabel,
        speedKmh: Math.round(cc.speed * 3.6),
        altitudeM: Math.max(0, Math.round(cc.y - 2.2 - groundY)),
        passengers: cc.passengers,
        capacity: cc.capacity,
        completedTrips: cc.tripsCompleted,
        following: this.followCamera,
      };
    }

    if (this.selection.kind === 'service') {
      const svc = this.world.services.buildings.get(this.selection.id);
      if (!svc) return null;
      const spec = SERVICE_SPECS[svc.type];
      const pStats = svc.type === 'ferry_pier' ? this.world.boats.getPierStats(svc.id) : null;
      const cStats =
        svc.type === 'cable_car_station' ? this.world.cableCars.getStationStats(svc.id) : null;
      return {
        kind: 'service',
        id: svc.id,
        label: spec.label,
        upkeep: spec.upkeep,
        powerOutput: spec.powerOutput,
        waterOutput: spec.waterOutput,
        wasteOutput: spec.wasteOutput ?? 0,
        coverageRadius: spec.coverageRadius,
        refund: Math.round(spec.cost * 0.5),
        pierLabel: pStats?.label,
        waitingPassengers: pStats?.waiting,
        servedPassengers: pStats?.served,
        cableLabel: cStats?.label,
        cableLines: cStats?.connectedLines,
        cableServed: cStats?.served,
      };
    }

    if (this.selection.kind === 'road') {
      const seg = this.world.roads.segments.get(this.selection.id);
      if (!seg) return null;
      const spec = ROAD_SPECS[seg.type];
      const isTunnel = isTunnelRoadType(seg.type);
      const bridgeClearanceM = getSegmentBridgeClearance(
        seg,
        this.world.roads,
        this.world.terrain,
        this.world.weather.tideOffset,
      );
      const floodInfo = this.world.floodedSegments.get(seg.id);
      const segLaneIds = new Set(this.world.traffic.laneGraph.lanesBySegment.get(seg.id) ?? []);
      let vehiclesInside = 0;
      for (const v of this.world.traffic.vehicles.values()) {
        if (segLaneIds.has(v.route[v.routeIndex])) vehiclesInside += 1;
      }
      const passableBoats =
        bridgeClearanceM !== null
          ? (['ferry', 'cargo_ship', 'sailboat', 'cruise_ship'] as BoatKind[]).map((bk) => ({
              label: BOAT_KIND_LABELS[bk],
              airDraft: BOAT_AIR_DRAFT[bk],
              passable: bridgeClearanceM >= BOAT_AIR_DRAFT[bk],
            }))
          : [];
      return {
        kind: 'road',
        id: seg.id,
        roadLabel: spec.label,
        isTunnel,
        isMountainTunnel: seg.type === 'road_mountain_tunnel',
        isBridge: bridgeClearanceM !== null,
        lengthM: Math.round(seg.length),
        vehiclesInside,
        flooded: Boolean(floodInfo),
        floodReason: floodInfo?.reason ?? null,
        floodDepthCm: floodInfo ? Math.round(floodInfo.depth * 100) : 0,
        xrayActive: this.tunnelXrayEnabled && isTunnel,
        bridgeHeightOffset: seg.bridgeHeightOffset ?? 0,
        bridgeClearanceM,
        passableBoats,
        refund: Math.round(seg.length * spec.costPerMeter * 0.5),
      };
    }

    const b = this.world.zones.buildings.get(this.selection.id);
    if (!b) return null;
    const utilSt = this.world.services.buildingUtilityStatus.get(b.id);
    return {
      kind: 'building',
      id: b.id,
      zoneLabel: BUILDING_ZONE_LABELS[b.zone],
      styleName: getBuildingStyleName(b.zone, b.level, b.variant),
      level: b.level,
      residents: b.residents,
      jobs: b.jobs,
      hasPower: utilSt?.hasPower ?? true,
      hasWater: utilSt?.hasWater ?? true,
      powerReason: utilSt?.powerReason,
      waterReason: utilSt?.waterReason,
    };
  }

  private buildTelemetry(): EngineTelemetry {
    const sug = this.toolController.getRoadSuggestions();
    return {
      fps: this.currentFps,
      activeTool: this.activeTool,
      snapshot: this.world.getSnapshot(),
      roadDrawMode: this.toolController.getRoadDrawMode(),
      bridgeHeightOffset: this.toolController.getBridgeHeightOffset(),
      roadSuggestions: sug.suggestions,
      highlightedSuggestionId: sug.highlightedId,
      choosingRoadSuggestion: sug.choosing,
      roadSuggestionReason: sug.reason,
      zoneBrushMode: this.toolController.getZoneBrushMode(),
      zoneBrushSize: this.toolController.getZoneBrushSize(),
      terraformBrushSize: this.toolController.getTerraformBrushSize(),
      overlayMode: this.overlayRenderer.getMode(),
      dayNightMode: this.dayNightMode,
      hdrEnabled: this.hdrEnabled,
      soundMuted: this.sound.isMuted(),
      soundVolume: this.sound.getVolume(),
      toolStatus: this.toolStatus,
      inspector: this.buildInspectorData(),
    };
  }

  private handleResize(): void {
    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;
    this.renderer.setSize(width, height);
    this.cameraController.resize(width, height);
  }

  private emitTelemetry(): void {
    const payload = this.buildTelemetry();
    this.listeners.forEach((fn) => fn(payload));
  }

  private readonly loop = (now: number): void => {
    this.rafId = requestAnimationFrame(this.loop);

    const rawDt = Math.min((now - this.lastFrameTime) / 1000, 0.1);
    this.lastFrameTime = now;
    this.elapsedSeconds += rawDt;

    // 1) Advance fixed-timestep simulation
    this.world.step(rawDt);

    const spawned = this.world.drainSpawnedBuildingPositions();
    if (spawned.length > 0) {
      this.terrainRenderer.clearNatureAlongPoints(spawned, 6.4);
      if (!this.cameraController.autoOrbit) {
        this.sound.play('building_pop');
      }
    }
    for (const item of this.world.drainNatureClearQueue()) {
      this.terrainRenderer.clearNatureAlongPoints(item.points, item.radius);
    }

    // 2) Day/night lighting, HDR clarity, weather atmosphere & soundscape
    const clockSnap = this.world.clock.getSnapshot();
    const weatherSnap = this.world.weather.getSnapshot();
    const nightFactor = this.lightingRig.updateTimeOfDay(
      clockSnap.dayProgress,
      this.dayNightMode,
      this.hdrEnabled,
      weatherSnap,
    );
    this.renderer.toneMappingExposure = this.hdrEnabled
      ? 1.14 + nightFactor * 0.42
      : 1.04;
    if (!this.cameraController.autoOrbit && this.world.weather.consumeThunderTrigger()) {
      this.sound.play('thunder');
    }
    this.sound.updateAmbience({
      dt: rawDt,
      paused: clockSnap.speed === 0 || this.cameraController.autoOrbit,
      cameraHeight: this.cameraController.camera.position.y,
      nightFactor,
      rainIntensity: weatherSnap.rainIntensity,
      windStrength: weatherSnap.windStrength,
      hailIntensity: weatherSnap.hailIntensity,
      vehicleCount: this.world.traffic.vehicles.size,
      boatCount: this.world.boats.boats.size,
      aircraftCount: this.world.airTraffic.aircraft.size,
      population: this.world.population,
    });
    const glowFactor = this.hdrEnabled ? Math.min(1.4, nightFactor * 1.35) : nightFactor;
    setBuildingWindowGlow(glowFactor);
    setCivicWindowGlow(glowFactor);
    setBuildingSnowLevel(weatherSnap.snowAccumulation);
    setCivicSnowLevel(weatherSnap.snowAccumulation);
    this.roadMeshBuilder.setNightFactor(nightFactor);
    this.roadMeshBuilder.setSnowAccumulation(weatherSnap.snowAccumulation);
    this.roadMeshBuilder.setRainWetness(this.world.surfaceWater.wetness);
    this.weatherRenderer.update(
      rawDt,
      weatherSnap,
      this.cameraController.target,
      nightFactor,
      this.world.terrain.halfSize,
    );

    // 3) Sync 3D renderers, interpolated traffic, chimney smoke & selection ring
    this.syncWorldRenderers();
    this.buildingRenderer.update(this.world.zones);
    this.serviceRenderer.update(rawDt);
    const smokeEmitters = [
      ...this.buildingRenderer.getWorldSmokeEmitters(),
      ...this.serviceRenderer.getWorldSmokeEmitters(),
    ];
    this.smokeRenderer.update(rawDt, smokeEmitters, clockSnap.speed);
    this.utilityAlertRenderer.update(this.elapsedSeconds, this.world.zones, this.world.services);
    this.emergencyRenderer.update(this.elapsedSeconds, this.world.emergency, this.world.terrain);
    this.overlayRenderer.update(
      rawDt,
      this.world.roads,
      this.world.terrain,
      this.world.traffic,
      this.world.services,
      this.world.zones,
    );

    const alpha = this.world.clock.getAlpha();
    this.trafficRenderer.update(
      this.world.traffic,
      this.world.terrain,
      alpha,
      nightFactor,
      this.elapsedSeconds,
    );
    this.pedestrianRenderer.update(this.world.pedestrians, alpha);
    this.boatRenderer.update(
      this.world.boats,
      alpha,
      this.elapsedSeconds,
      nightFactor,
      weatherSnap.tideOffset,
    );
    this.airTrafficRenderer.update(this.world.airTraffic, alpha, this.elapsedSeconds);
    this.cableCarRenderer.update(
      this.world.cableCars,
      alpha,
      this.elapsedSeconds,
      nightFactor,
      weatherSnap.windStrength,
    );

    if (this.selection?.kind === 'vehicle') {
      const v = this.world.traffic.vehicles.get(this.selection.id);
      if (!v) {
        this.selection = null;
        this.followCamera = false;
        this.selectionRing.visible = false;
        this.emitTelemetry();
      } else {
        const pose = this.trafficRenderer.getInterpolatedPose(v, this.world.terrain, alpha);
        this.selectionRing.position.set(pose.x, pose.y + 0.14, pose.z);
        this.selectionRing.scale.setScalar(2.8);
        this.selectionRing.visible = true;
        if (this.followCamera) {
          this.cameraController.followTarget(pose.x, pose.y, pose.z);
        }
      }
    } else if (this.selection?.kind === 'boat') {
      const b = this.world.boats.boats.get(this.selection.id);
      if (!b) {
        this.selection = null;
        this.followCamera = false;
        this.selectionRing.visible = false;
        this.emitTelemetry();
      } else {
        const pose = this.boatRenderer.getInterpolatedPose(
          b,
          alpha,
          this.elapsedSeconds,
          weatherSnap.tideOffset,
        );
        this.selectionRing.position.set(pose.x, pose.y + 0.08, pose.z);
        this.selectionRing.scale.setScalar(
          b.kind === 'cruise_ship'
            ? 7.0
            : b.kind === 'cargo_ship'
              ? 5.6
              : b.kind === 'ferry'
                ? 4.4
                : 3.2,
        );
        this.selectionRing.visible = true;
        if (this.followCamera) {
          this.cameraController.followTarget(pose.x, pose.y, pose.z);
        }
      }
    } else if (this.selection?.kind === 'aircraft') {
      const ac = this.world.airTraffic.aircraft.get(this.selection.id);
      if (!ac) {
        this.selection = null;
        this.followCamera = false;
        this.selectionRing.visible = false;
        this.emitTelemetry();
      } else {
        const pose = this.airTrafficRenderer.getInterpolatedPose(ac, alpha);
        this.selectionRing.position.set(pose.x, pose.y - 0.1, pose.z);
        this.selectionRing.scale.setScalar(ac.kind === 'airplane' ? 6.2 : 4.0);
        this.selectionRing.visible = true;
        if (this.followCamera) {
          this.cameraController.followTarget(pose.x, pose.y, pose.z);
        }
      }
    } else if (this.selection?.kind === 'cable_car') {
      const cc = this.world.cableCars.cabins.get(this.selection.id);
      if (!cc) {
        this.selection = null;
        this.followCamera = false;
        this.selectionRing.visible = false;
        this.emitTelemetry();
      } else {
        const pose = this.cableCarRenderer.getInterpolatedPose(cc, alpha);
        this.selectionRing.position.set(pose.x, pose.y - 2.9, pose.z);
        this.selectionRing.scale.setScalar(3.0);
        this.selectionRing.visible = true;
        if (this.followCamera) {
          this.cameraController.followTarget(pose.x, pose.y - 1.9, pose.z);
        }
      }
    } else if (this.selection?.kind === 'service') {
      const svc = this.world.services.buildings.get(this.selection.id);
      if (!svc) {
        this.selection = null;
        this.selectionRing.visible = false;
        this.emitTelemetry();
      } else {
        this.selectionRing.position.set(svc.x, svc.y + 0.2, svc.z);
        this.selectionRing.scale.setScalar(svc.size * 0.68);
        this.selectionRing.visible = true;
      }
    } else if (this.selection?.kind === 'building') {
      const b = this.world.zones.buildings.get(this.selection.id);
      if (!b) {
        this.selection = null;
        this.selectionRing.visible = false;
        this.emitTelemetry();
      } else {
        this.selectionRing.position.set(b.x, b.y + 0.2, b.z);
        this.selectionRing.scale.setScalar(4.2);
        this.selectionRing.visible = true;
      }
    } else if (this.selection?.kind === 'road') {
      const seg = this.world.roads.segments.get(this.selection.id);
      if (!seg) {
        this.selection = null;
        this.tunnelXrayEnabled = false;
        this.selectionRing.visible = false;
        this.syncTunnelXrayVisuals();
        this.emitTelemetry();
      } else {
        const curve = this.world.roads.getSegmentCurve(seg);
        const mid = evalQuadBezier(curve.p0, curve.p1, curve.p2, 0.5);
        const my = this.world.terrain.getHeightAt(mid.x, mid.z);
        this.selectionRing.position.set(mid.x, my + 0.35, mid.z);
        this.selectionRing.scale.setScalar(5.5);
        this.selectionRing.visible = true;
        if (this.tunnelXrayEnabled && isTunnelRoadType(seg.type)) {
          this.syncTunnelXrayVisuals();
        }
      }
    } else {
      this.selectionRing.visible = false;
    }

    // 3) Camera, lighting focus, Gerstner ocean waves, ocean tides, and terrain snow
    this.cameraController.update(rawDt);
    this.lightingRig.updateFocus(this.cameraController.target);
    const oceanLight = this.lightingRig.getOceanLighting();
    this.terrainRenderer.update(
      this.elapsedSeconds,
      weatherSnap.windStrength,
      weatherSnap.tideOffset,
      weatherSnap.snowAccumulation,
      oceanLight.sunDir,
      oceanLight.sunColor,
      oceanLight.skyColor,
      oceanLight.fogColor,
      oceanLight.fogDensity,
      this.world.surfaceWater,
      weatherSnap.rainIntensity,
    );

    // 4) Render 3D scene (with optional earthquake tremor)
    const shake = this.world.emergency.shakeIntensity;
    if (shake > 0.01) {
      const sx = Math.sin(this.elapsedSeconds * 58) * shake * 1.45;
      const sy = Math.cos(this.elapsedSeconds * 47) * shake * 0.95;
      const sz = Math.sin(this.elapsedSeconds * 63 + 1.3) * shake * 1.45;
      this.cameraController.camera.position.x += sx;
      this.cameraController.camera.position.y += sy;
      this.cameraController.camera.position.z += sz;
      this.renderer.render(this.scene, this.cameraController.camera);
      this.cameraController.camera.position.x -= sx;
      this.cameraController.camera.position.y -= sy;
      this.cameraController.camera.position.z -= sz;
    } else {
      this.renderer.render(this.scene, this.cameraController.camera);
    }

    // 5) FPS & throttled HUD sync (~5 Hz)
    this.frameCounter += 1;
    this.fpsAccumulator += rawDt;
    if (this.fpsAccumulator >= 0.5) {
      this.currentFps = Math.round(this.frameCounter / this.fpsAccumulator);
      this.frameCounter = 0;
      this.fpsAccumulator = 0;
    }

    this.hudSyncAccumulator += rawDt;
    if (this.hudSyncAccumulator >= 0.2) {
      this.hudSyncAccumulator = 0;
      this.emitTelemetry();
    }

    // Periodic auto-save every 60s when city has roads
    this.autoSaveAccumulator += rawDt;
    if (this.autoSaveAccumulator >= 60) {
      this.autoSaveAccumulator = 0;
      if (this.world.roads.segments.size > 0) {
        const snap = this.world.getSnapshot();
        const data = this.world.serialize();
        void saveToSlot('autosave', data, {
          id: 'autosave',
          label: '自動存檔',
          cityName: snap.cityName,
          savedAt: data.savedAt,
          population: snap.population,
          treasury: snap.treasury,
          day: snap.clock.day,
        }).catch(() => {});
      }
    }
  };

  public dispose(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.resizeObserver.disconnect();
    window.removeEventListener('pointerdown', this.onUserAudioUnlock);
    window.removeEventListener('keydown', this.onUserAudioUnlock);
    this.sound.dispose();
    this.toolController.dispose();
    this.trafficRenderer.dispose();
    this.pedestrianRenderer.dispose();
    this.boatRenderer.dispose();
    this.airTrafficRenderer.dispose();
    this.cableCarRenderer.dispose();
    this.utilityAlertRenderer.dispose();
    this.weatherRenderer.dispose();
    this.emergencyRenderer.dispose();
    this.smokeRenderer.dispose();
    this.overlayRenderer.dispose();
    this.serviceRenderer.dispose();
    this.buildingRenderer.dispose();
    this.zoneRenderer.dispose();
    this.roadMeshBuilder.dispose();
    this.selectionRing.geometry.dispose();
    this.selectionRingMat.dispose();
    this.cameraController.dispose();
    this.terrainRenderer.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
    this.listeners.clear();
  }
}
