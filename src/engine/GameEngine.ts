import { supportLabel } from '../sim/RescueSupport';
import { stageLabel } from '../sim/FootRescue';
import { commandFacility, facilities } from '../sim/traffic/FacilityCommand';
import * as THREE from 'three';
import { setBuildingSnowLevel, setBuildingWindowGlow } from '../assets/BuildingFactory';
import { setCivicSnowLevel, setCivicWindowGlow } from '../assets/CivicFactory';
import { externalModels } from '../assets/ExternalModelLibrary';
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
import type { PolicyId } from '../sim/MilestonePolicySystem';
import type { AIConfig } from '../sim/ai/CityAIAgent';
import type { RealCityMapData } from '../sim/realworld/OsmParser';
import type {
  RealCityImportConfig,
  RealCityImportSummary,
} from '../sim/realworld/RealCityBuilder';
import { saveToSlot, type StoredSaveEntry } from '../sim/SaveStorage';
import type { SimSpeed } from '../sim/SimClock';
import { evalQuadBezier } from '../sim/road/BezierMath';
import { getSegmentBridgeClearance, isTunnelRoadType } from '../sim/road/RoadElevation';
import type { RoadRouteSuggestion } from '../sim/road/RoadRoutePlanner';
import {
  ROAD_SPECS,
  type BridgeStyle,
  type RoadDrawMode,
  type Vec2,
} from '../sim/road/RoadTypes';
import {
  DOME_CROWD_PHASE_LABELS,
  DOME_EVENT_LABELS,
  SERVICE_SPECS,
  type DomeEventKind,
  type OverlayMode,
  type TaxRates,
} from '../sim/services/ServiceTypes';
import { getParkingSlotsForService } from '../sim/services/ParkingSlots';
import type { AircraftKind, AircraftMission, AircraftPhase } from '../sim/traffic/AirTrafficSystem';
import { BOAT_AIR_DRAFT, type BoatKind } from '../sim/traffic/BoatSystem';
import type { TripPurpose, VehicleKind, VehicleState } from '../sim/traffic/TrafficSystem';
import {
  getBuildingStats,
  getBuildingStyleName,
  type ActiveZoneType,
  type ZoneBrushMode,
  type ZoneBrushSize,
} from '../sim/zoning/ZoneTypes';
import { roadControls, type TrafficRule } from '../sim/traffic/TrafficRules';
import type { BusRoute } from '../sim/traffic/BusRoutes';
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
      vehicleKind: VehicleKind;
      facility?: ReturnType<typeof facilities>;
      facilityTarget?: string;
      maneuver?: boolean;
      isEmergencyControllable: boolean;
      commandingDestination: boolean;
      activeIncidents: Array<{ id: string; label: string }>;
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
      commute: ReturnType<WorldState['getBuildingCommute']>;
      residents: number;
      capacity: number;
      abandoned: boolean;
      declining: boolean;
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
      waterStorage?: number;
      wasteOutput: number;
      coverageRadius: number;
      refund: number;
      pierLabel?: string;
      waitingPassengers?: number;
      servedPassengers?: number;
      cableLabel?: string;
      cableLines?: number;
      cableServed?: number;
      isDome?: boolean;
      domeEvent?: DomeEventKind;
      domeEventLabel?: string;
      domeCrowdPhaseLabel?: string;
      domeAttendance?: number;
      parkingOccupied?: number;
      parkingCapacity?: number;
      parkingServed?: number;
    }
  | {
      kind: 'road';
      id: string;
      roadLabel: string;
      controls: ReturnType<typeof roadControls>;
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
      bridgeStyle: BridgeStyle;
      bridgeClearanceM: number | null;
      passableBoats: Array<{ label: string; airDraft: number; passable: boolean }>;
      refund: number;
    }
  | {
      kind: 'incident';
      id: string;
      incidentKind: IncidentKind;
      support?: string;
      label: string;
      statusLabel: string;
      progressPercent: number;
      ageSeconds: number;
      policeStatus?: string;
      policeOnScene?: boolean;
      ambulanceStatus?: string;
      ambulancePhase?: string;
      hospitalLabel?: string;
      policeVehicleId?: string | null;
      ambulanceVehicleId?: string | null;
      x: number;
      z: number;
    }
  | {
      kind: 'disaster';
      id: string;
      disasterKind: DisasterKind;
      label: string;
      statusLabel: string;
      description: string;
      guidance: string;
      remainingSeconds: number;
      durationSeconds: number;
      progressPercent: number;
      intensityPercent: number;
      lavaStreamCount: number;
      destroyedBuildings: number;
      destroyedServices: number;
      destroyedRoads: number;
      destroyedVehicles: number;
      destroyedPeople: number;
      floodedRoadCount: number;
      floodedTunnelCount: number;
      relatedIncidents: Array<{ id: string; label: string }>;
      x: number;
      z: number;
    };

export interface EngineTelemetry {
  fps: number;
  activeTool: ActiveTool;
  snapshot: WorldSnapshot;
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
  school: '校車接送',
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
  sailboat: '現代遊艇',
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
  private readonly endpointLabels: THREE.Sprite[] = [];
  private readonly selectionRing: THREE.Mesh;
  private readonly selectionRingMat: THREE.MeshBasicMaterial;

  private activeTool: ActiveTool = 'select';
  private dayNightMode: DayNightMode = 'auto';
  private hdrEnabled = true;
  private toolStatus: ToolStatus | null = null;
  private selection: SelectionTarget = null;
  private placingIncident?: IncidentKind;
  private commandingVehicleId: string | null = null;
  private tunnelXrayEnabled = false;
  private followCamera = false;

  private rafId: number | null = null;
  private lastFrameTime = 0;
  private elapsedSeconds = 0;
  private autoSaveAccumulator = 0;
  public onAutoSaveError?: (failed: boolean) => void;

  // FPS & throttled HUD sync (~5 Hz) + adaptive pixel ratio + render caches
  private frameCounter = 0;
  private shadowFrameCounter = 0;
  private lastGlowFactor = -1;
  private lastNightFactor = -1;
  private lastSnowLevel = -1;
  private lastWetness = -1;
  private cachedSmokeBuildingVersion = -1;
  private cachedSmokeServiceVersion = -1;
  private cachedSmokeModelVersion = -1;
  private cachedSmokeEmitters: ReturnType<BuildingRenderer['getWorldSmokeEmitters']> = [];
  private fpsAccumulator = 0;
  private currentFps = 60;
  private currentDpr = 1;
  private lowFpsStreak = 0;
  private highFpsStreak = 0;
  private hudSyncAccumulator = 0;
  private readonly listeners = new Set<TelemetryListener>();
  private readonly resizeObserver: ResizeObserver;
  private readonly unsubscribeModels: () => void;

  constructor(private readonly container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.currentDpr = Math.min(window.devicePixelRatio || 1, 1.25);
    this.renderer.setPixelRatio(this.currentDpr);
    this.renderer.setSize(
      container.clientWidth || window.innerWidth,
      container.clientHeight || window.innerHeight,
    );
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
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
    for (const letter of ['A', 'B']) {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 96;
      const ctx = canvas.getContext('2d')!;
      ctx.beginPath();
      ctx.arc(48, 48, 42, 0, Math.PI * 2);
      ctx.fillStyle = letter === 'A' ? '#0c4a6e' : '#78350f';
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 5;
      ctx.stroke();
      ctx.font = 'bold 54px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(letter, 48, 67);
      const map = new THREE.CanvasTexture(canvas);
      map.colorSpace = THREE.SRGBColorSpace;
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
        map, depthTest: false, depthWrite: false, sizeAttenuation: false, toneMapped: false,
      }));
      sprite.visible = false;
      sprite.renderOrder = 1000;
      sprite.scale.setScalar(0.032);
      this.endpointLabels.push(sprite);
      this.scene.add(sprite);
    }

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
        this.commandingVehicleId = null;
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
        if (this.commandingVehicleId || this.placingIncident) {
          this.placingIncident = undefined;
          this.commandingVehicleId = null;
          this.toolStatus = null;
          this.emitTelemetry();
        } else if (this.activeTool !== 'select') {
          this.setActiveTool('select', true);
        } else if (this.selection) {
          this.clearSelection();
        }
      },
      (sfx) => this.sound.play(sfx),
      (pos) => {
        if (this.placingIncident) {
          const inc = this.world.emergency.triggerIncident(this.placingIncident, this.world, pos);
          if (inc) {
            this.placingIncident = undefined;
            this.toolStatus = null;
            this.selectIncident(inc.id);
          } else {
            this.toolStatus = { valid:false, hint:'請選擇陸地，水域限事故救援，按 Esc 取消' };
            this.emitTelemetry();
          }
          return true;
        }
        if (!this.commandingVehicleId) return false;
        const vehicleId = this.commandingVehicleId;
        this.commandingVehicleId = null;
        const vehicle = this.world.traffic.vehicles.get(vehicleId);
        const options = vehicle && facilities(this.world, vehicle);
        const site = this.world.services.findServiceNear(pos, 6);
        const res = site && options?.sites.some(s => s.id === site.id)
          ? commandFacility(this.world, vehicleId, site.id)
          : options?.parking || vehicle?.kind === 'garbage_truck'
            ? { ok: false, message: options?.parking ? '請點選停車場或立體停車場' : '請點選焚化爐' }
            : this.world.emergency.manualCommandVehicleToPoint(vehicleId, pos, this.world);
        this.sound.play(res.ok ? 'ui_click' : 'error');
        this.toolStatus = {
          hint: res.message,
          valid: res.ok,
        };
        this.emitTelemetry();
        return true;
      },
    );
    this.scene.add(this.toolController.group);

    window.addEventListener('pointerdown', this.onUserAudioUnlock, { passive: true });
    window.addEventListener('keydown', this.onUserAudioUnlock, { passive: true });

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);

    this.unsubscribeModels = externalModels.onLoaded(() => {
      this.syncWorldRenderers();
    });
    externalModels.preloadAll();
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
    this.placingIncident = undefined;
    if (!silent && this.activeTool !== tool) {
      this.sound.play('ui_click');
    }
    this.activeTool = tool;
    this.cameraController.allowLeftDragPan = tool === 'select';
    if (tool !== 'select') {
      this.commandingVehicleId = null;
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

  public setBridgeStyle(style: BridgeStyle): void {
    this.sound.play('ui_click');
    this.toolController.setBridgeStyle(style);
    this.emitTelemetry();
  }

  public togglePolicy(id: PolicyId): void {
    this.sound.play('ui_click');
    this.world.togglePolicy(id);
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

  private lastNatureRoadVersion = -1;
  private lastNatureServiceVersion = -1;

  private clearNatureForWorldEntities(): void {
    this.lastNatureRoadVersion = this.world.roads.version;
    this.lastNatureServiceVersion = this.world.services.version;
    for (const seg of this.world.roads.segments.values()) {
      const curve = this.world.roads.getSegmentCurve(seg);
      if (isTunnelRoadType(seg.type)) {
        this.terrainRenderer.clearNatureAlongPoints(
          [curve.p0, curve.p2],
          ROAD_SPECS[seg.type].totalWidth * 0.5 + 4.2,
        );
        continue;
      }
      const pts: Vec2[] = [];
      const steps = Math.max(12, Math.ceil(seg.length / 1.5));
      for (let i = 0; i <= steps; i++) {
        pts.push(evalQuadBezier(curve.p0, curve.p1, curve.p2, i / steps));
      }
      this.terrainRenderer.clearNatureAlongPoints(
        pts,
        ROAD_SPECS[seg.type].totalWidth * 0.5 + 3.8,
      );
    }
    // Also clear intersection hub aprons
    for (const [nodeId, node] of this.world.roads.nodes) {
      const conn = this.world.roads.getConnectedSegments(nodeId);
      if (conn.length < 3) continue;
      let maxHalf = 0;
      for (const s of conn) maxHalf = Math.max(maxHalf, ROAD_SPECS[s.type].totalWidth * 0.5);
      this.terrainRenderer.clearNatureAlongPoints([{ x: node.x, z: node.z }], maxHalf + 4.0);
    }
    const bPts: Vec2[] = Array.from(this.world.zones.buildings.values()).map((b) => ({
      x: b.x,
      z: b.z,
    }));
    if (bPts.length > 0) this.terrainRenderer.clearNatureAlongPoints(bPts, 6.6);
    for (const svc of this.world.services.buildings.values()) {
      if (svc.type === 'airport_runway' || svc.type === 'airport') {
        const fwdX = Math.sin(svc.angle);
        const fwdZ = Math.cos(svc.angle);
        const rightX = Math.cos(svc.angle);
        const rightZ = -Math.sin(svc.angle);
        const halfLen = svc.type === 'airport_runway' ? 27 : 18;
        const pts: Vec2[] = [];
        for (let d = -halfLen; d <= halfLen; d += 3) {
          pts.push({ x: svc.x + fwdX * d, z: svc.z + fwdZ * d });
          if (svc.type === 'airport') {
            pts.push({ x: svc.x + fwdX * d + rightX * 5, z: svc.z + fwdZ * d + rightZ * 5 });
            pts.push({ x: svc.x + fwdX * d - rightX * 5, z: svc.z + fwdZ * d - rightZ * 5 });
          }
        }
        this.terrainRenderer.clearNatureAlongPoints(pts, svc.type === 'airport_runway' ? 10.5 : 9.5);
      } else {
        this.terrainRenderer.clearNatureAlongPoints(
          [{ x: svc.x, z: svc.z }],
          SERVICE_SPECS[svc.type].size * 0.78 + 2.4,
        );
      }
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
    this.commandingVehicleId = null;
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
    this.commandingVehicleId = null;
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
    this.commandingVehicleId = null;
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
    this.commandingVehicleId = null;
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

  public setSelectedDomeEvent(event: DomeEventKind): void {
    if (this.selection?.kind !== 'service') return;
    if (this.world.services.setDomeEvent(this.selection.id, event)) {
      this.sound.play('service_landmark');
      this.emitTelemetry();
    }
  }

  public commandEmergencyUnitToIncident(
    incidentId: string,
    unitKind: 'police_car' | 'ambulance' | 'fire_truck',
  ): void {
    const res = this.world.emergency.manualCommandUnitToIncident(incidentId, unitKind, this.world);
    this.sound.play(res.ok ? 'ui_click' : 'error');
    this.toolStatus = {
      hint: res.message,
      valid: res.ok,
    };
    this.emitTelemetry();
  }

  public commandSelectedFacility(target: string) {
    if (this.selection?.kind !== 'vehicle') return;
    this.commandingVehicleId = null;
    const res = commandFacility(this.world, this.selection.id, target);
    this.sound.play(res.ok ? 'ui_click' : 'error');
    this.toolStatus = { hint: res.message, valid: res.ok };
    this.emitTelemetry();
    return res;
  }

  public commandSelectedVehicleToIncident(incidentId: string): void {
    if (this.selection?.kind !== 'vehicle') return;
    this.commandingVehicleId = null;
    const res = this.world.emergency.manualCommandVehicleToIncident(
      this.selection.id,
      incidentId,
      this.world,
    );
    this.sound.play(res.ok ? 'ui_click' : 'error');
    this.toolStatus = {
      hint: res.message,
      valid: res.ok,
    };
    this.emitTelemetry();
  }

  public toggleManualVehicleCommand(): void {
    if (this.selection?.kind !== 'vehicle') return;
    const v = this.world.traffic.vehicles.get(this.selection.id);
    if (!v) return;
    const options = facilities(this.world, v);
    if (!options || v.parkingManeuver) return;

    if (this.commandingVehicleId === v.id) {
      this.commandingVehicleId = null;
      this.toolStatus = null;
    } else {
      this.commandingVehicleId = v.id;
      this.setActiveTool('select', true);
      this.selection = { kind: 'vehicle', id: v.id };
      this.toolStatus = {
        hint: options.parking ? '點選停車場或立體停車場（右鍵或 Esc 取消）' :
          v.kind === 'garbage_truck' ? '點選焚化爐（右鍵或 Esc 取消）' :
          '點選勤務據點返站，或點選事故現場及道路（右鍵或 Esc 取消）',
        valid: true,
      };
    }
    this.sound.play('ui_click');
    this.emitTelemetry();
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

  public setTrafficRule(id: string, rule: TrafficRule): void {
    if (this.world.setTrafficRule(id, rule)) {
      this.syncWorldRenderers();
      this.emitTelemetry();
    }
  }

  public inspectRoad(id: string): void {
    const seg = this.world.roads.segments.get(id);
    if (!seg) return;
    const curve = this.world.roads.getSegmentCurve(seg);
    const mid = evalQuadBezier(curve.p0, curve.p1, curve.p2, 0.5);
    this.focusCameraAt(mid.x, mid.z);
    this.selection = { kind: 'road', id };
    this.emitTelemetry();
  }

  public setMetroEnabled(enabled: boolean): void {
    this.world.metroEnabled = enabled;
    this.emitTelemetry();
  }

  public saveBusRoute(route: BusRoute): boolean {
    const saved = this.world.saveBusRoute(route);
    this.emitTelemetry();
    return saved;
  }

  public deleteBusRoute(id: string): void {
    this.world.deleteBusRoute(id);
    this.emitTelemetry();
  }

  public setSelectedBridgeHeight(heightOffset: number): void {
    if (this.selection?.kind !== 'road') return;
    if (this.world.setBridgeHeight(this.selection.id, heightOffset)) {
      this.sound.play('bridge_build');
      this.syncWorldRenderers();
      this.emitTelemetry();
    }
  }

  public setSelectedBridgeStyle(style: BridgeStyle): void {
    if (this.selection?.kind !== 'road') return;
    if (this.world.setBridgeStyle(this.selection.id, style)) {
      this.sound.play('bridge_build');
      this.syncWorldRenderers();
      this.emitTelemetry();
    }
  }

  public smoothSelectedRoadJunctions(): void {
    if (this.selection?.kind !== 'road') return;
    const res = this.world.smoothRoadSegmentEndpoints(this.selection.id);
    this.sound.play(res.ok ? 'road_build' : 'error');
    this.toolStatus = {
      hint: res.ok
        ? `已修順此路段兩端共 ${res.smoothedCount} 處交接點`
        : '此路段兩端目前沒有可修順的交接點',
      valid: res.ok,
    };
    if (res.ok) {
      this.syncWorldRenderers();
    }
    this.emitTelemetry();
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

  public placeIncident(kind: IncidentKind) {
    this.clearSelection();
    this.setActiveTool('select', true);
    this.placingIncident = kind;
    this.toolStatus = { valid:true, hint:kind==='accident'?'點選陸地模擬車禍，或點選水面模擬落水，按 Esc 取消':'在地圖上點選事故位置，按 Esc 取消' };
    this.emitTelemetry();
  }

  public triggerIncident(kind: IncidentKind): void {
    this.placingIncident = undefined;
    this.sound.play('ui_click');
    this.world.triggerIncident(kind);
    this.emitTelemetry();
  }

  public triggerDisaster(kind: DisasterKind): void {
    this.sound.play('thunder');
    this.world.triggerDisaster(kind);
    const dis = this.world.emergency.activeDisaster;
    if (dis) {
      this.selection = { kind: 'disaster', id: dis.id };
      this.followCamera = false;
      this.cameraController.followTarget(dis.x, this.world.terrain.getHeightAt(dis.x, dis.z), dis.z);
    }
    this.emitTelemetry();
  }

  public selectDisaster(): void {
    const dis = this.world.emergency.activeDisaster;
    if (!dis) return;
    this.selection = { kind: 'disaster', id: dis.id };
    this.followCamera = false;
    this.cameraController.followTarget(dis.x, this.world.terrain.getHeightAt(dis.x, dis.z), dis.z);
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

  public selectIncident(incidentId: string): void {
    const inc = this.world.emergency.incidents.get(incidentId);
    if (!inc) return;
    this.selection = { kind: 'incident', id: inc.id };
    this.followCamera = false;
    this.cameraController.followTarget(inc.x, this.world.terrain.getHeightAt(inc.x, inc.z), inc.z);
    this.emitTelemetry();
  }

  public followVehicleById(vehicleId: string): void {
    const v = this.world.traffic.vehicles.get(vehicleId);
    if (!v) return;
    this.selection = { kind: 'vehicle', id: v.id };
    this.followCamera = true;
    this.sound.play('select_vehicle');
    this.emitTelemetry();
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
    if (this.tunnelXrayEnabled) {
      this.syncTunnelXrayVisuals();
    }
  }

  private buildInspectorData(): InspectorData | null {
    if (!this.selection) return null;
    if (this.selection.kind === 'disaster') {
      const dis = this.world.emergency.activeDisaster;
      if (!dis || dis.id !== this.selection.id) return null;
      const elapsed = Math.max(0, dis.durationSeconds - dis.remainingSeconds);
      const progressPercent = Math.round(
        Math.min(1, Math.max(0, elapsed / Math.max(1, dis.durationSeconds))) * 100,
      );
      const meta: Record<
        DisasterKind,
        { statusLabel: string; description: string; guidance: string }
      > = {
        earthquake: {
          statusLabel: '劇烈地震搖晃中',
          description: '強震波及市區，引發多處建築火災與重大車禍事故。',
          guidance: '請確保消防局、警察局與醫院覆蓋，或直接點選下方衍生事故進行手動指揮救援。',
        },
        typhoon: {
          statusLabel: '強風豪雨與暴潮侵襲中',
          description: '豪雨與海水倒灌造成低窪道路與地下隧道積水封閉。',
          guidance: '留意低窪路段淹水狀況，待颱風過境後積水與暴潮將逐漸消退。',
        },
        wildfire: {
          statusLabel: '高溫熱浪野火延燒中',
          description: '持續高溫乾燥導致市區多處同時爆發火警。',
          guidance: '立即派遣消防車前往各起火點滅火，避免火勢擴大影響市民滿意度。',
        },
        tornado: {
          statusLabel: '強烈龍捲風橫掃市區中',
          description: '漏斗雲正高速移動穿越城市，沿途持續引發車禍與火警。',
          guidance: '點擊聚焦追蹤龍捲風路徑，並即時調度警消醫護處理衍生災情。',
        },
        volcano_eruption: {
          statusLabel: '火山劇烈噴發・熔岩下流中',
          description: '火山口噴出火山灰與灼熱熔岩，熔岩正沿地形往低處緩慢流淌。',
          guidance: '熔岩將摧毀流經的建築、道路與車輛，建議將城市建築規劃於遠離火山口的區域。',
        },
      };
      const info = meta[dis.kind];
      let floodedTunnelCount = 0;
      for (const f of this.world.floodedSegments.values()) {
        if (f.reason === 'tunnel_flood') floodedTunnelCount += 1;
      }
      return {
        kind: 'disaster',
        id: dis.id,
        disasterKind: dis.kind,
        label: dis.label,
        statusLabel: info.statusLabel,
        description: info.description,
        guidance: info.guidance,
        remainingSeconds: Math.max(0, Math.ceil(dis.remainingSeconds)),
        durationSeconds: Math.round(dis.durationSeconds),
        progressPercent,
        intensityPercent: Math.round(Math.min(1, Math.max(0, dis.intensity)) * 100),
        lavaStreamCount: this.world.emergency.lavaFlows.filter((f) => f.active).length,
        destroyedBuildings: dis.destroyedBuildings ?? 0,
        destroyedServices: dis.destroyedServices ?? 0,
        destroyedRoads: dis.destroyedRoads ?? 0,
        destroyedVehicles: dis.destroyedVehicles ?? 0,
        destroyedPeople: dis.destroyedPeople ?? 0,
        floodedRoadCount: this.world.floodedSegments.size,
        floodedTunnelCount,
        relatedIncidents: Array.from(this.world.emergency.incidents.values()).map((inc) => ({
          id: inc.id,
          label: inc.label,
        })),
        x: dis.x,
        z: dis.z,
      };
    }

    if (this.selection.kind === 'incident') {
      const inc = this.world.emergency.incidents.get(this.selection.id);
      if (!inc) return null;
      const activeTeam = inc.teams?.find(t => t.phase !== 'done');
      const support=inc.support ? supportLabel(inc.support,inc.kind==='fire') : undefined;
      const footStatus = inc.teams && (activeTeam ? stageLabel(activeTeam) :
        inc.teams.length ? '等待醫療支援' : '待命 · 請檢查據點及通行路線');
      if (inc.kind === 'accident') {
        const police = inc.teams?.find(t=>t.kind==='police_car');
        const medic = inc.teams?.find(t=>t.kind==='ambulance' || t.kind==='fire_truck');
        const policeStatus = inc.policeOnScene
          ? '警察現場指揮交通中'
          : inc.policeVehicleId
            ? '警車鳴笛趕赴現場中'
            : '待命（請興建警察局）';
        const ambulanceStatus =
          inc.ambulancePhase === 'loading'
            ? '救護人員以擔架搬運傷患上車中'
            : inc.ambulancePhase === 'transporting'
              ? `救護車鳴笛送往${inc.hospitalLabel ?? '醫院'}中`
              : inc.ambulancePhase === 'delivered'
                ? `傷患已安全送達${inc.hospitalLabel ?? '醫院'}`
                : inc.ambulanceVehicleId
                  ? '救護車鳴笛趕赴現場中'
                  : '待命（請興建醫院或診所）';
        const statusLabel =
          inc.ambulancePhase === 'transporting'
            ? inc.policeOnScene
              ? '警察指揮交通・救護車送醫中'
              : '救護車運送傷患至醫院中'
            : inc.ambulancePhase === 'loading'
              ? '救護人員擔架載運傷患中'
              : inc.ambulancePhase === 'delivered'
                ? '傷患已送醫・現場收尾中'
                : inc.policeOnScene
                  ? '警察指揮交通・等待救護車'
                  : inc.status === 'dispatched'
                    ? '警車與救護車出勤中'
                    : '等待警消醫護單位支援';
        return {
          kind: 'incident',
          id: inc.id,
          incidentKind: inc.kind,
          label: inc.label,
          support, statusLabel: support ?? footStatus ?? statusLabel,
          progressPercent: Math.round(Math.min(1, Math.max(0, inc.progress)) * 100),
          ageSeconds: Math.round(inc.ageSeconds),
          policeStatus: police ? stageLabel(police) : policeStatus,
          policeOnScene: Boolean(inc.policeOnScene),
          ambulanceStatus: medic ? (medic.kind==='fire_truck' ? '消防急救 · ' : '') + stageLabel(medic) : ambulanceStatus,
          ambulancePhase: inc.ambulancePhase,
          hospitalLabel: inc.hospitalLabel,
          policeVehicleId: inc.policeVehicleId ?? null,
          ambulanceVehicleId: inc.ambulanceVehicleId ?? null,
          x: inc.x,
          z: inc.z,
        };
      }
      const statusLabel =
        inc.status === 'on_scene'
          ? '緊急單位現場處理中'
          : inc.status === 'dispatched'
            ? '緊急車輛鳴笛趕赴中'
            : inc.kind === 'fire'
              ? '待命（需興建消防局）'
              : '待命（需興建警察局）';
      return {
        kind: 'incident',
        id: inc.id,
        incidentKind: inc.kind,
        label: inc.label,
        support, statusLabel: support ?? footStatus ?? statusLabel,
        progressPercent: Math.round(Math.min(1, Math.max(0, inc.progress)) * 100),
        ageSeconds: Math.round(inc.ageSeconds),
        x: inc.x,
        z: inc.z,
      };
    }

    if (this.selection.kind === 'vehicle') {
      const v = this.world.traffic.vehicles.get(this.selection.id);
      if (!v) return null;
      const responder = [...this.world.emergency.incidents.values()]
        .flatMap(inc=>inc.teams ?? []).find(t=>t.id===v.id);
      const isEmergencyControllable =
        v.kind === 'police_car' || v.kind === 'ambulance' || v.kind === 'fire_truck';
      const activeIncidents = isEmergencyControllable
        ? Array.from(this.world.emergency.incidents.values()).map((inc) => ({
            id: inc.id,
            label: inc.label,
          }))
        : [];
      return {
        kind: 'vehicle',
        id: v.id,
        vehicleLabel: VEHICLE_KIND_LABELS[v.kind],
        purposeLabel: responder ? stageLabel(responder) : v.returnStationId ? '返回勤務據點' : v.parkingTargetId || v.parkingManeuver?.mode === 'entering' ? '前往停車位' :
          v.activity === 'delivery' ? '商店補貨配送' : v.activity === 'school' ? '校車 · 前往學校' :
          v.activity === 'dismissal' ? '校車 · 放學返家' :
          v.driver?.stage === 'shopping' ? '下班購物' : v.commutePeriod
          ? (v.commutePeriod === 'morning' ? '早尖峰 · 前往職場' : '晚尖峰 · 返回住宅')
          : TRIP_PURPOSE_LABELS[v.purpose],
        speedKmh: Math.round(v.speed * 3.6),
        passengers: v.passengers,
        capacity: v.capacity,
        stateLabel: VEHICLE_STATE_LABELS[v.state],
        following: this.followCamera,
        vehicleKind: v.kind,
        facility: responder ? undefined : facilities(this.world, v),
        facilityTarget: v.parkingManeuver?.mode === 'exiting' ? undefined :
          v.parkingManeuver?.serviceId ?? v.returnStationId ?? v.parkingTargetId,
        maneuver: Boolean(v.parkingManeuver),
        isEmergencyControllable: !responder && isEmergencyControllable && !v.parkingManeuver,
        commandingDestination: this.commandingVehicleId === v.id,
        activeIncidents,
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
        boatLabel: b.rescueId ? '救援艇' : BOAT_KIND_LABELS[b.kind],
        speedKnots:
          b.state === 'boarding' || b.blockedByBridge
            ? 0
            : Math.max(1, Math.round(b.speed * 1.94)),
        passengers: b.passengers,
        capacity: b.capacity,
        blockedByBridge: b.blockedByBridge,
        stateLabel: b.rescueId ? (b.state==='boarding'?'現場救援':b.passengers?'載送傷患返航':'救援勤務') : b.blockedByBridge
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
        aircraftLabel: ac.rescueId ? '救援直升機' : AIRCRAFT_KIND_LABELS[ac.kind],
        missionLabel: ac.rescueId ? '空中救援' : AIRCRAFT_MISSION_LABELS[ac.mission],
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
        waterStorage: spec.waterStorage ?? 0,
        wasteOutput: spec.wasteOutput ?? 0,
        coverageRadius: spec.coverageRadius,
        refund: Math.round(spec.cost * 0.5),
        pierLabel: pStats?.label,
        waitingPassengers: pStats?.waiting,
        servedPassengers: pStats?.served,
        cableLabel: cStats?.label,
        cableLines: cStats?.connectedLines,
        cableServed: cStats?.served,
        isDome: svc.type === 'dome',
        domeEvent: svc.type === 'dome' ? (svc.domeEvent ?? 'none') : undefined,
        domeEventLabel:
          svc.type === 'dome' ? DOME_EVENT_LABELS[svc.domeEvent ?? 'none'] : undefined,
        domeCrowdPhaseLabel:
          svc.type === 'dome'
            ? DOME_CROWD_PHASE_LABELS[svc.domeCrowdPhase ?? 'idle']
            : undefined,
        domeAttendance: svc.type === 'dome' ? (svc.domeAttendance ?? 0) : undefined,
        parkingOccupied:
          svc.type === 'parking_lot' || svc.type === 'parking_garage'
            ? (svc.parkedCars?.length ?? 0)
            : undefined,
        parkingCapacity:
          svc.type === 'parking_lot' || svc.type === 'parking_garage'
            ? getParkingSlotsForService(svc.type).length
            : undefined,
        parkingServed:
          svc.type === 'parking_lot' || svc.type === 'parking_garage'
            ? (svc.parkingServed ?? 0)
            : undefined,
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
        controls: roadControls(this.world.roads, this.world.traffic, seg),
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
        bridgeStyle: seg.bridgeStyle ?? 'cable_stayed',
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
      commute: this.world.getBuildingCommute(b.id),
      residents: b.residents,
      capacity: getBuildingStats(b.zone, b.level).residents,
      abandoned: Boolean(b.abandoned),
      declining: Boolean(b.declineTicks),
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
      bridgeStyle: this.toolController.getBridgeStyle(),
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
    if (
      this.world.roads.version !== this.lastNatureRoadVersion ||
      this.world.services.version !== this.lastNatureServiceVersion
    ) {
      this.clearNatureForWorldEntities();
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
    if (!this.cameraController.autoOrbit) {
      for (const siren of this.world.emergency.drainDispatchedSirens()) {
        if (siren === 'fire') this.sound.play('siren_fire');
        else if (siren === 'police') this.sound.play('siren_police');
        else this.sound.play('siren_ambulance');
      }
      for (const evSfx of this.world.emergency.drainEmergencySounds()) {
        if (evSfx === 'car_crash') this.sound.play('car_crash');
        else if (evSfx === 'police_whistle') this.sound.play('police_whistle');
        else if (evSfx === 'stretcher_load') this.sound.play('stretcher_load');
        else if (evSfx === 'hospital_arrival') this.sound.play('hospital_arrival');
        else if (evSfx === 'volcano_eruption') this.sound.play('volcano_eruption');
      }
      if (this.world.milestones.consumeUnlockChime()) {
        this.sound.play('service_landmark');
      }
    } else {
      this.world.emergency.drainDispatchedSirens();
      this.world.emergency.drainEmergencySounds();
      this.world.milestones.consumeUnlockChime();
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
    if (Math.abs(glowFactor - this.lastGlowFactor) > 0.005) {
      this.lastGlowFactor = glowFactor;
      setBuildingWindowGlow(glowFactor);
      setCivicWindowGlow(glowFactor);
    }
    if (Math.abs(nightFactor - this.lastNightFactor) > 0.005) {
      this.lastNightFactor = nightFactor;
      this.buildingRenderer.setNightFactor(nightFactor);
      this.roadMeshBuilder.setNightFactor(nightFactor);
    }
    if (Math.abs(weatherSnap.snowAccumulation - this.lastSnowLevel) > 0.005) {
      this.lastSnowLevel = weatherSnap.snowAccumulation;
      setBuildingSnowLevel(weatherSnap.snowAccumulation);
      setCivicSnowLevel(weatherSnap.snowAccumulation);
      this.roadMeshBuilder.setSnowAccumulation(weatherSnap.snowAccumulation);
    }
    if (Math.abs(this.world.surfaceWater.wetness - this.lastWetness) > 0.005) {
      this.lastWetness = this.world.surfaceWater.wetness;
      this.roadMeshBuilder.setRainWetness(this.world.surfaceWater.wetness);
    }
    this.roadMeshBuilder.updateBasculeBridges(this.world.basculeStates);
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
    this.serviceRenderer.update(rawDt, this.world.services, this.elapsedSeconds);
    if (
      this.cachedSmokeBuildingVersion !== this.world.zones.buildingVersion ||
      this.cachedSmokeServiceVersion !== this.world.services.version ||
      this.cachedSmokeModelVersion !== externalModels.version
    ) {
      this.cachedSmokeBuildingVersion = this.world.zones.buildingVersion;
      this.cachedSmokeServiceVersion = this.world.services.version;
      this.cachedSmokeModelVersion = externalModels.version;
      this.cachedSmokeEmitters = [
        ...this.buildingRenderer.getWorldSmokeEmitters(),
        ...this.serviceRenderer.getWorldSmokeEmitters(),
      ];
    }
    this.smokeRenderer.update(rawDt, this.cachedSmokeEmitters, clockSnap.speed);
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

    for (const label of this.endpointLabels) label.visible = false;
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
        if (seg.type === 'road_2lane' || seg.type === 'road_4lane') {
          for (const [i, pt] of [curve.p0, curve.p2].entries()) {
            const label = this.endpointLabels[i];
            label.position.set(pt.x, this.world.terrain.getHeightAt(pt.x, pt.z) + 1.6, pt.z);
            label.visible = true;
          }
        }
        const my = this.world.terrain.getHeightAt(mid.x, mid.z);
        this.selectionRing.position.set(mid.x, my + 0.35, mid.z);
        this.selectionRing.scale.setScalar(5.5);
        this.selectionRing.visible = true;
        if (this.tunnelXrayEnabled && isTunnelRoadType(seg.type)) {
          this.syncTunnelXrayVisuals();
        }
      }
    } else if (this.selection?.kind === 'incident') {
      const inc = this.world.emergency.incidents.get(this.selection.id);
      if (!inc) {
        this.selection = null;
        this.selectionRing.visible = false;
        this.emitTelemetry();
      } else {
        const iy = Math.max(inc.y, this.world.terrain.getHeightAt(inc.x, inc.z) + 0.25);
        this.selectionRing.position.set(inc.x, iy, inc.z);
        this.selectionRing.scale.setScalar(5.0);
        this.selectionRing.visible = true;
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

    // 4) Render 3D scene (throttle shadow map re-renders to ~20 Hz to save ~66% GPU shadow pass cost)
    this.shadowFrameCounter = (this.shadowFrameCounter + 1) % 3;
    if (this.shadowFrameCounter === 0) {
      this.renderer.shadowMap.needsUpdate = true;
    }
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

      // Smooth adaptive DPR to keep interactive 50-60 FPS on HiDPI or integrated GPUs
      const maxDpr = Math.min(window.devicePixelRatio || 1, 1.25);
      if (this.currentFps < 42 && this.currentDpr > 0.75) {
        this.lowFpsStreak += 1;
        this.highFpsStreak = 0;
        if (this.lowFpsStreak >= 2) {
          this.lowFpsStreak = 0;
          this.currentDpr = Math.max(0.75, Number((this.currentDpr - 0.15).toFixed(2)));
          this.renderer.setPixelRatio(this.currentDpr);
        }
      } else if (this.currentFps >= 55 && this.currentDpr < maxDpr) {
        this.highFpsStreak += 1;
        this.lowFpsStreak = 0;
        if (this.highFpsStreak >= 4) {
          this.highFpsStreak = 0;
          this.currentDpr = Math.min(maxDpr, Number((this.currentDpr + 0.1).toFixed(2)));
          this.renderer.setPixelRatio(this.currentDpr);
        }
      } else {
        this.lowFpsStreak = 0;
        this.highFpsStreak = 0;
      }
    }

    this.hudSyncAccumulator += rawDt;
    if (this.hudSyncAccumulator >= 0.2) {
      this.hudSyncAccumulator = 0;
      this.emitTelemetry();
    }

    // Periodic auto-save every 60s when city has roads
    if (this.cameraController.autoOrbit) {
      this.autoSaveAccumulator = 0;
      return;
    }
    this.autoSaveAccumulator += rawDt;
    if (this.autoSaveAccumulator >= 60) {
      this.autoSaveAccumulator = 0;
      if (this.world.roads.segments.size > 0) {
        void this.autoSave();
      }
    }
  };

  public captureAutoSave(): StoredSaveEntry {
    const snap = this.world.getSnapshot();
    const data = this.world.serialize();
    return {
      data,
      meta: {
        id: 'autosave',
        label: '自動存檔',
        cityName: snap.cityName,
        savedAt: data.savedAt,
        population: snap.population,
        treasury: snap.treasury,
        day: snap.clock.day,
        speed: snap.clock.speed,
      },
    };
  }

  public async autoSave(): Promise<void> {
    try {
      const { data, meta } = this.captureAutoSave();
      await saveToSlot('autosave', data, meta);
      this.onAutoSaveError?.(false);
    } catch {
      this.onAutoSaveError?.(true);
    }
  }

  public dispose(): void {
    this.onAutoSaveError = undefined;
    this.unsubscribeModels();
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
    for (const label of this.endpointLabels) {
      label.material.map?.dispose();
      label.material.dispose();
    }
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
