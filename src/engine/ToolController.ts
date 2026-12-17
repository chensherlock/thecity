import * as THREE from 'three';
import { PALETTE } from '../assets/Palette';
import {
  TERRAFORM_BRUSH_RADII,
  type TerraformBrushSize,
  type TerraformMode,
} from '../sim/TerrainData';
import type { WorldState, ActiveTool } from '../sim/WorldState';
import {
  getPreviewDeckY,
  getPreviewPointY,
  getSegmentBridgeClearance,
  isGroundRoadType,
  isTunnelRoadType,
} from '../sim/road/RoadElevation';
import {
  ROAD_SPECS,
  type BridgeStyle,
  type RoadDrawMode,
  type RoadType,
  type Vec2,
} from '../sim/road/RoadTypes';
import {
  planRoadRouteSuggestions,
  type RoadRouteSuggestion,
} from '../sim/road/RoadRoutePlanner';
import { SERVICE_SPECS, type ServiceType } from '../sim/services/ServiceTypes';
import {
  ZONE_BRUSH_RADII,
  type ActiveZoneType,
  type ZoneBrushMode,
  type ZoneBrushSize,
  type ZoneType,
} from '../sim/zoning/ZoneTypes';
import { buildRibbonPreviewGeometry } from './RoadMeshBuilder';
import type { SoundEffectId } from './SoundManager';
import type { TerrainRenderer } from './TerrainRenderer';

export interface ToolStatus {
  hint: string;
  valid?: boolean;
  length?: number;
  cost?: number;
  isBridge?: boolean;
  snapKind?: 'node' | 'segment' | 'ground';
  error?: string;
}

export type SelectionTarget =
  | { kind: 'vehicle'; id: string }
  | { kind: 'boat'; id: string }
  | { kind: 'aircraft'; id: string }
  | { kind: 'cable_car'; id: string }
  | { kind: 'building'; id: string }
  | { kind: 'service'; id: string }
  | { kind: 'road'; id: string }
  | { kind: 'incident'; id: string }
  | { kind: 'disaster'; id: string }
  | null;

type RoadDraftStep =
  | 'idle'
  | 'placing_end'
  | 'placing_control'
  | 'placing_curve_end'
  | 'choosing_suggestion';

const ZONE_LABELS: Record<ActiveZoneType, string> = {
  residential: '住宅區',
  commercial: '商業區',
  industrial: '工業區',
};

/**
 * Handles raycasting, road drawing (straight & quadratic Bezier curve),
 * roadside zone painting/unzoning, snap indicators, and bulldozing.
 */
export class ToolController {
  public readonly group = new THREE.Group();

  private activeTool: ActiveTool = 'select';
  private roadDrawMode: RoadDrawMode = 'straight';
  private bridgeHeightOffset = 0;
  private bridgeStyle: BridgeStyle = 'cable_stayed';
  private zoneBrushMode: ZoneBrushMode = 'paint';
  private zoneBrushSize: ZoneBrushSize = 'md';
  private terraformBrushSize: TerraformBrushSize = 'md';
  private isPaintingZone = false;
  private isTerraforming = false;
  private flattenTargetY = 2.2;
  private lastTerraformTime = 0;
  private lastTerraformPos: Vec2 | null = null;
  private draftStep: RoadDraftStep = 'idle';

  private startPoint: Vec2 | null = null;
  private startSnapNodeId: string | undefined = undefined;
  private startSnapSegId: string | undefined = undefined;
  private controlPoint: Vec2 | null = null;
  private hoverPoint: Vec2 | null = null;

  private readonly suggestionGroup = new THREE.Group();
  private readonly suggestionMaterials: THREE.MeshBasicMaterial[] = [];
  private readonly suggestionMeshesByOpt = new Map<string, THREE.Mesh[]>();
  private roadSuggestions: RoadRouteSuggestion[] = [];
  private highlightedSuggestionId: string | null = null;
  private suggestionErrorReason = '';
  private lastSuggestionQueryPt: Vec2 | null = null;
  private lastSuggestionQueryTime = 0;

  private leftDownPos: { x: number; y: number } | null = null;
  private rightDownPos: { x: number; y: number } | null = null;

  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNdc = new THREE.Vector2();
  private readonly fallbackPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -2.2);

  private readonly snapRing: THREE.Mesh;
  private readonly snapRingMat: THREE.MeshBasicMaterial;
  private readonly controlMarker: THREE.Mesh;
  private readonly previewMesh: THREE.Mesh;
  private readonly previewMat: THREE.MeshBasicMaterial;
  private readonly guideLine: THREE.Line;
  private readonly bulldozeMesh: THREE.Mesh;
  private readonly bulldozeMat: THREE.MeshBasicMaterial;
  private readonly bulldozeBoxMesh: THREE.Mesh;
  private readonly bulldozeBoxMat: THREE.MeshBasicMaterial;
  private readonly zoneBrushRing: THREE.Mesh;
  private readonly zoneBrushRingMat: THREE.MeshBasicMaterial;
  private readonly zoneBrushDisc: THREE.Mesh;
  private readonly zoneBrushDiscMat: THREE.MeshBasicMaterial;
  private readonly serviceGhostBox: THREE.Mesh;
  private readonly serviceGhostMat: THREE.MeshBasicMaterial;
  private readonly serviceCoverageRing: THREE.Mesh;
  private readonly serviceCoverageMat: THREE.MeshBasicMaterial;

  constructor(
    private readonly domElement: HTMLElement,
    private readonly camera: THREE.Camera,
    private readonly world: WorldState,
    private readonly terrainRenderer: TerrainRenderer,
    private readonly onWorldVisualsChanged: () => void,
    private readonly onStatusChanged: (status: ToolStatus | null) => void,
    private readonly onModeChanged: () => void,
    private readonly onSelectionChanged: (target: SelectionTarget) => void,
    private readonly onRequestExitTool?: () => void,
    private readonly onPlaySound?: (sfx: SoundEffectId) => void,
    private readonly onSelectMapPoint?: (pos: Vec2) => boolean,
  ) {
    // Snap cursor ring
    const ringGeo = new THREE.RingGeometry(1.1, 1.75, 24);
    ringGeo.rotateX(-Math.PI / 2);
    this.snapRingMat = new THREE.MeshBasicMaterial({
      color: PALETTE.previewValid,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.snapRing = new THREE.Mesh(ringGeo, this.snapRingMat);
    this.snapRing.visible = false;
    this.group.add(this.snapRing);

    // Curve control point marker
    const ctrlGeo = new THREE.CylinderGeometry(0.9, 0.9, 0.5, 16);
    const ctrlMat = new THREE.MeshBasicMaterial({
      color: 0xfbbf24,
      transparent: true,
      opacity: 0.9,
    });
    this.controlMarker = new THREE.Mesh(ctrlGeo, ctrlMat);
    this.controlMarker.visible = false;
    this.group.add(this.controlMarker);

    // Road draft preview ribbon
    this.previewMat = new THREE.MeshBasicMaterial({
      color: PALETTE.previewValid,
      transparent: true,
      opacity: 0.52,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.previewMesh = new THREE.Mesh(new THREE.BufferGeometry(), this.previewMat);
    this.previewMesh.visible = false;
    this.group.add(this.previewMesh);

    // Guide line for Bezier curve control
    const guideGeo = new THREE.BufferGeometry();
    const guideMat = new THREE.LineBasicMaterial({
      color: 0xfbbf24,
      transparent: true,
      opacity: 0.85,
    });
    this.guideLine = new THREE.Line(guideGeo, guideMat);
    this.guideLine.visible = false;
    this.group.add(this.guideLine);

    // Bulldoze highlight ribbon (roads)
    this.bulldozeMat = new THREE.MeshBasicMaterial({
      color: PALETTE.bulldozeHighlight,
      transparent: true,
      opacity: 0.62,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.bulldozeMesh = new THREE.Mesh(new THREE.BufferGeometry(), this.bulldozeMat);
    this.bulldozeMesh.visible = false;
    this.group.add(this.bulldozeMesh);

    // Bulldoze highlight box (buildings)
    this.bulldozeBoxMat = new THREE.MeshBasicMaterial({
      color: PALETTE.bulldozeHighlight,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    this.bulldozeBoxMesh = new THREE.Mesh(
      new THREE.BoxGeometry(7.2, 7.5, 7.2),
      this.bulldozeBoxMat,
    );
    this.bulldozeBoxMesh.visible = false;
    this.group.add(this.bulldozeBoxMesh);

    // Zone brush ring & disc (unit radius, scaled dynamically)
    const brushRingGeo = new THREE.RingGeometry(0.92, 1.0, 40);
    brushRingGeo.rotateX(-Math.PI / 2);
    this.zoneBrushRingMat = new THREE.MeshBasicMaterial({
      color: PALETTE.zoneR,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.zoneBrushRing = new THREE.Mesh(brushRingGeo, this.zoneBrushRingMat);
    this.zoneBrushRing.visible = false;
    this.group.add(this.zoneBrushRing);

    const brushDiscGeo = new THREE.CircleGeometry(1.0, 40);
    brushDiscGeo.rotateX(-Math.PI / 2);
    this.zoneBrushDiscMat = new THREE.MeshBasicMaterial({
      color: PALETTE.zoneR,
      transparent: true,
      opacity: 0.16,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.zoneBrushDisc = new THREE.Mesh(brushDiscGeo, this.zoneBrushDiscMat);
    this.zoneBrushDisc.visible = false;
    this.group.add(this.zoneBrushDisc);

    // Service placement ghost footprint + coverage ring
    this.serviceGhostMat = new THREE.MeshBasicMaterial({
      color: PALETTE.previewValid,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
    });
    this.serviceGhostBox = new THREE.Mesh(
      new THREE.BoxGeometry(1, 4.8, 1),
      this.serviceGhostMat,
    );
    this.serviceGhostBox.visible = false;
    this.group.add(this.serviceGhostBox);

    const svcRingGeo = new THREE.RingGeometry(0.95, 1.0, 48);
    svcRingGeo.rotateX(-Math.PI / 2);
    this.serviceCoverageMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.serviceCoverageRing = new THREE.Mesh(svcRingGeo, this.serviceCoverageMat);
    this.serviceCoverageRing.visible = false;
    this.group.add(this.serviceCoverageRing);
    this.group.add(this.suggestionGroup);

    this.bindEvents();
  }

  private bindEvents(): void {
    this.domElement.addEventListener('pointermove', this.onPointerMove);
    this.domElement.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('keydown', this.onKeyDown);
  }

  public dispose(): void {
    this.domElement.removeEventListener('pointermove', this.onPointerMove);
    this.domElement.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('keydown', this.onKeyDown);

    this.snapRing.geometry.dispose();
    this.snapRingMat.dispose();
    this.controlMarker.geometry.dispose();
    (this.controlMarker.material as THREE.Material).dispose();
    this.previewMesh.geometry.dispose();
    this.previewMat.dispose();
    this.guideLine.geometry.dispose();
    (this.guideLine.material as THREE.Material).dispose();
    this.bulldozeMesh.geometry.dispose();
    this.bulldozeMat.dispose();
    this.bulldozeBoxMesh.geometry.dispose();
    this.bulldozeBoxMat.dispose();
    this.zoneBrushRing.geometry.dispose();
    this.zoneBrushRingMat.dispose();
    this.zoneBrushDisc.geometry.dispose();
    this.zoneBrushDiscMat.dispose();
    this.serviceGhostBox.geometry.dispose();
    this.serviceGhostMat.dispose();
    this.serviceCoverageRing.geometry.dispose();
    this.serviceCoverageMat.dispose();
    this.clearRoadSuggestions();
  }

  public setActiveTool(tool: ActiveTool): void {
    this.activeTool = tool;
    this.isPaintingZone = false;
    this.isTerraforming = false;
    this.cancelDraft();
    this.hideBulldozeHighlight();
    this.hideZoneBrush();
    this.hideServicePreview();

    if (tool === 'select') {
      this.snapRing.visible = false;
      this.onStatusChanged(null);
    } else if (this.isRoadTool(tool)) {
      const label = ROAD_SPECS[tool].label;
      this.onStatusChanged({ hint: `${label} · 點擊地面或既有節點設定起點` });
    } else if (tool === 'bulldoze') {
      this.onStatusChanged({ hint: '移動滑鼠至道路、建築或公共設施上並點擊拆除' });
    } else {
      const tf = this.getToolTerraform(tool);
      if (tf) {
        this.onStatusChanged({ hint: this.buildTerraformHint(tf) });
        return;
      }
      const svc = this.getToolService(tool);
      if (svc) {
        const spec = SERVICE_SPECS[svc];
        this.onStatusChanged({
          hint: `${spec.label} · 造價 $${spec.cost.toLocaleString()} · 維護 $${spec.upkeep}/週`,
        });
        return;
      }
      const z = this.getToolZone(tool);
      if (z) {
        this.onStatusChanged({
          hint:
            this.world.zones.lots.size === 0
              ? '請先鋪設道路以產生沿路可分區地塊'
              : this.buildZoneHint(z),
        });
      }
    }
  }

  public setRoadDrawMode(mode: RoadDrawMode): void {
    if (this.roadDrawMode === mode) return;
    this.roadDrawMode = mode;
    this.cancelDraft();
    this.onModeChanged();
  }

  public getRoadDrawMode(): RoadDrawMode {
    return this.roadDrawMode;
  }

  public setBridgeHeightOffset(offset: number): void {
    const clamped = Math.max(0, Math.min(10, Math.round(offset)));
    if (this.bridgeHeightOffset === clamped) return;
    this.bridgeHeightOffset = clamped;
    this.onModeChanged();
    if (this.hoverPoint) this.updateHoverPreview(this.hoverPoint);
  }

  public getBridgeHeightOffset(): number {
    return this.bridgeHeightOffset;
  }

  public setBridgeStyle(style: BridgeStyle): void {
    if (this.bridgeStyle === style) return;
    this.bridgeStyle = style;
    this.onModeChanged();
  }

  public getBridgeStyle(): BridgeStyle {
    return this.bridgeStyle;
  }

  public getRoadSuggestions(): {
    suggestions: RoadRouteSuggestion[];
    highlightedId: string | null;
    choosing: boolean;
    reason: string;
  } {
    return {
      suggestions: this.roadSuggestions,
      highlightedId: this.highlightedSuggestionId,
      choosing: this.draftStep === 'choosing_suggestion',
      reason: this.suggestionErrorReason,
    };
  }

  public setHighlightedSuggestion(id: string | null): void {
    if (this.highlightedSuggestionId === id) return;
    this.highlightedSuggestionId = id;
    this.updateSuggestionHighlightMaterials();
    this.onModeChanged();
  }

  public applyRoadSuggestion(id: string): boolean {
    const sug = this.roadSuggestions.find((s) => s.id === id);
    if (!sug) return false;
    const res = this.world.buildRoadRoute(sug.segments);
    if (!res.ok) {
      this.onPlaySound?.('error');
      this.onStatusChanged({
        hint: res.reason ?? '無法建造建議路線',
        valid: false,
        error: res.reason,
      });
      return false;
    }

    const firstType = sug.segments[0].roadType;
    this.onPlaySound?.(
      firstType === 'road_bridge' || firstType === 'road_elevated' || isTunnelRoadType(firstType)
        ? 'bridge_build'
        : 'road_build',
    );
    this.terrainRenderer.clearNatureAlongPoints(
      res.points,
      ROAD_SPECS[firstType].totalWidth * 0.5 + 3.2,
    );

    const lastEnd = sug.segments[sug.segments.length - 1].end;
    const snapEnd = this.world.roads.findSnapTarget(lastEnd, {
      roadType: this.isRoadTool(this.activeTool) ? this.activeTool : firstType,
    });
    this.clearRoadSuggestions();
    this.controlPoint = null;
    this.controlMarker.visible = false;
    this.guideLine.visible = false;
    this.previewMesh.visible = false;
    this.startPoint = { ...snapEnd.point };
    this.startSnapNodeId = snapEnd.nodeId;
    this.startSnapSegId = snapEnd.segmentId;
    this.draftStep = this.roadDrawMode === 'straight' ? 'placing_end' : 'placing_control';
    this.onWorldVisualsChanged();
    if (this.hoverPoint) this.updateHoverPreview(this.hoverPoint);
    this.onModeChanged();
    return true;
  }

  public cancelRoadSuggestions(): void {
    this.clearRoadSuggestions();
    if (this.startPoint) {
      this.draftStep = this.roadDrawMode === 'straight' ? 'placing_end' : 'placing_control';
      this.controlPoint = null;
      this.controlMarker.visible = false;
      this.guideLine.visible = false;
      if (this.hoverPoint) this.updateHoverPreview(this.hoverPoint);
    } else {
      this.draftStep = 'idle';
    }
    this.onPlaySound?.('ui_cancel');
    this.onModeChanged();
  }

  private clearRoadSuggestionMeshes(): void {
    while (this.suggestionGroup.children.length > 0) {
      const child = this.suggestionGroup.children.pop()!;
      if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
      }
      this.suggestionGroup.remove(child);
    }
    for (const mat of this.suggestionMaterials) {
      mat.dispose();
    }
    this.suggestionMaterials.length = 0;
    this.suggestionMeshesByOpt.clear();
  }

  private clearRoadSuggestions(): void {
    this.clearRoadSuggestionMeshes();
    this.roadSuggestions = [];
    this.highlightedSuggestionId = null;
    this.suggestionErrorReason = '';
    this.lastSuggestionQueryPt = null;
  }

  private renderRoadSuggestions3D(): void {
    this.clearRoadSuggestionMeshes();
    if (this.roadSuggestions.length === 0) return;

    const choosing = this.draftStep === 'choosing_suggestion';
    for (const sug of this.roadSuggestions) {
      const isHighlighted = sug.id === this.highlightedSuggestionId;
      const opacity = isHighlighted ? 0.88 : choosing ? 0.52 : 0.34;
      const liftY = isHighlighted ? 0.42 : 0.29;
      const meshes: THREE.Mesh[] = [];
      const mat = new THREE.MeshBasicMaterial({
        color: sug.colorHex,
        transparent: true,
        opacity,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      this.suggestionMaterials.push(mat);

      for (let i = 0; i < sug.segments.length; i++) {
        const seg = sug.segments[i];
        const sSnap =
          i === 0
            ? { nodeId: this.startSnapNodeId, segId: this.startSnapSegId }
            : { nodeId: undefined, segId: undefined };
        const startY = getPreviewPointY(
          seg.start.x,
          seg.start.z,
          this.world.terrain,
          seg.roadType,
          sSnap.nodeId,
          sSnap.segId,
          this.world.roads,
        );
        const endY = getPreviewDeckY(seg.end.x, seg.end.z, this.world.terrain, seg.roadType);
        const geo = buildRibbonPreviewGeometry(
          seg.start,
          seg.control,
          seg.end,
          ROAD_SPECS[seg.roadType].totalWidth,
          this.world.terrain,
          liftY,
          seg.roadType,
          startY,
          endY,
          seg.bridgeHeightOffset ?? 0,
        );
        const mesh = new THREE.Mesh(geo, mat);
        mesh.renderOrder = isHighlighted ? 8 : 6;
        this.suggestionGroup.add(mesh);
        meshes.push(mesh);
      }
      this.suggestionMeshesByOpt.set(sug.id, meshes);
    }
  }

  private updateSuggestionHighlightMaterials(): void {
    const choosing = this.draftStep === 'choosing_suggestion';
    for (const sug of this.roadSuggestions) {
      const meshes = this.suggestionMeshesByOpt.get(sug.id);
      if (!meshes || meshes.length === 0) continue;
      const isHighlighted = sug.id === this.highlightedSuggestionId;
      const mat = meshes[0].material as THREE.MeshBasicMaterial;
      mat.opacity = isHighlighted ? 0.88 : choosing ? 0.52 : 0.34;
      for (const m of meshes) {
        m.renderOrder = isHighlighted ? 8 : 6;
      }
    }
  }

  public setZoneBrushMode(mode: ZoneBrushMode): void {
    if (this.zoneBrushMode === mode) return;
    this.zoneBrushMode = mode;
    this.onModeChanged();
    if (this.hoverPoint) this.updateHoverPreview(this.hoverPoint);
  }

  public getZoneBrushMode(): ZoneBrushMode {
    return this.zoneBrushMode;
  }

  public setZoneBrushSize(size: ZoneBrushSize): void {
    if (this.zoneBrushSize === size) return;
    this.zoneBrushSize = size;
    this.onModeChanged();
    if (this.hoverPoint) this.updateHoverPreview(this.hoverPoint);
  }

  public getZoneBrushSize(): ZoneBrushSize {
    return this.zoneBrushSize;
  }

  public setTerraformBrushSize(size: TerraformBrushSize): void {
    if (this.terraformBrushSize === size) return;
    this.terraformBrushSize = size;
    this.onModeChanged();
    if (this.hoverPoint) this.updateHoverPreview(this.hoverPoint);
  }

  public getTerraformBrushSize(): TerraformBrushSize {
    return this.terraformBrushSize;
  }

  private isRoadTool(
    tool: ActiveTool,
  ): tool is 'road_2lane' | 'road_4lane' | 'road_ramp' | 'road_elevated' | 'metro_track' {
    return (
      tool === 'road_2lane' ||
      tool === 'road_4lane' ||
      tool === 'road_ramp' ||
      tool === 'road_elevated' ||
      tool === 'metro_track'
    );
  }

  private getToolZone(tool: ActiveTool): ActiveZoneType | null {
    if (tool === 'zone_r') return 'residential';
    if (tool === 'zone_c') return 'commercial';
    if (tool === 'zone_i') return 'industrial';
    return null;
  }

  private getToolTerraform(tool: ActiveTool): TerraformMode | null {
    if (tool === 'terraform_raise') return 'raise';
    if (tool === 'terraform_lower') return 'lower';
    if (tool === 'terraform_flatten') return 'flatten';
    if (tool === 'terraform_water') return 'water';
    if (tool === 'terraform_smooth') return 'smooth';
    return null;
  }

  private getToolService(tool: ActiveTool): ServiceType | null {
    switch (tool) {
      case 'service_power':
        return 'power';
      case 'service_power_solar':
        return 'power_solar';
      case 'service_power_coal':
        return 'power_coal';
      case 'service_power_hydro':
        return 'power_hydro';
      case 'service_power_nuclear':
        return 'power_nuclear';
      case 'service_water':
        return 'water';
      case 'service_water_treatment':
        return 'water_treatment';
      case 'service_desalination_plant':
        return 'desalination_plant';
      case 'service_water_well':
        return 'water_well';
      case 'service_moisture_collector':
        return 'moisture_collector';
      case 'service_incinerator':
        return 'incinerator';
      case 'service_metro_station':
        return 'metro_station';
      case 'service_bus_stop':
        return 'bus_stop';
      case 'service_parking_lot':
        return 'parking_lot';
      case 'service_parking_garage':
        return 'parking_garage';
      case 'service_ferry_pier':
        return 'ferry_pier';
      case 'service_lighthouse':
        return 'lighthouse';
      case 'service_cable_car_station':
        return 'cable_car_station';
      case 'service_helipad':
        return 'helipad';
      case 'service_airport':
        return 'airport';
      case 'service_airport_runway':
        return 'airport_runway';
      case 'service_airport_terminal':
        return 'airport_terminal';
      case 'service_airport_tower':
        return 'airport_tower';
      case 'service_fire':
        return 'fire';
      case 'service_police':
        return 'police';
      case 'service_clinic':
        return 'clinic';
      case 'service_hospital':
        return 'hospital';
      case 'service_school':
        return 'school';
      case 'service_university':
        return 'university';
      case 'service_stadium':
        return 'stadium';
      case 'service_dome':
        return 'dome';
      case 'service_city_hall':
        return 'city_hall';
      case 'service_skyscraper':
        return 'skyscraper';
      case 'service_skyscraper_twin':
        return 'skyscraper_twin';
      case 'service_shop':
        return 'shop';
      case 'service_convenience_store':
        return 'convenience_store';
      case 'service_park':
        return 'park';
      default:
        return null;
    }
  }

  private buildTerraformHint(mode: TerraformMode): string {
    const labels: Record<TerraformMode, string> = {
      raise: '隆起地形（墊高山丘）',
      lower: '挖掘地形（降低地表）',
      flatten: '整平地形（依點擊高度推平）',
      water: '開鑿水域（形成湖泊河道）',
      smooth: '平滑地形（柔化坡度）',
    };
    return `${labels[mode]} · 每次施作 $20 · 左鍵點擊或拖曳`;
  }

  private hideServicePreview(): void {
    this.serviceGhostBox.visible = false;
    this.serviceCoverageRing.visible = false;
  }

  private buildZoneHint(zone: ActiveZoneType): string {
    const label = ZONE_LABELS[zone];
    if (this.world.zones.lots.size === 0) {
      return '請先鋪設道路以產生沿路可分區地塊';
    }
    return this.zoneBrushMode === 'paint'
      ? `左鍵點擊或拖曳塗刷${label}（按 X 切換清除）`
      : '左鍵點擊或拖曳清除分區（按 X 切換塗刷）';
  }

  private cancelDraft(): void {
    const hadDraft = this.draftStep !== 'idle';
    const hadSuggestions = this.roadSuggestions.length > 0;
    this.draftStep = 'idle';
    this.startPoint = null;
    this.startSnapNodeId = undefined;
    this.startSnapSegId = undefined;
    this.controlPoint = null;
    this.previewMesh.visible = false;
    this.controlMarker.visible = false;
    this.guideLine.visible = false;
    this.clearRoadSuggestions();
    if (hadDraft) {
      this.onPlaySound?.('ui_cancel');
    }
    if (hadSuggestions) {
      this.onModeChanged();
    }
    if (this.isRoadTool(this.activeTool)) {
      this.onStatusChanged({
        hint: '點擊地面或既有道路設定起點（遇水域/低谷自動架橋 · [ ] 調橋高 · ESC 結束）',
      });
    }
  }

  private hideBulldozeHighlight(): void {
    this.bulldozeMesh.visible = false;
    this.bulldozeBoxMesh.visible = false;
  }

  private hideZoneBrush(): void {
    this.zoneBrushRing.visible = false;
    this.zoneBrushDisc.visible = false;
  }

  private raycastTerrain(clientX: number, clientY: number): Vec2 | null {
    const rect = this.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this.pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;

    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const hits = this.raycaster.intersectObject(this.terrainRenderer.groundMesh, false);
    if (hits.length > 0) {
      return { x: hits[0].point.x, z: hits[0].point.z };
    }
    const fallback = new THREE.Vector3();
    if (this.raycaster.ray.intersectPlane(this.fallbackPlane, fallback)) {
      return { x: fallback.x, z: fallback.z };
    }
    return null;
  }

  private updateHoverPreview(rawPos: Vec2): void {
    this.hoverPoint = rawPos;

    if (this.isRoadTool(this.activeTool)) {
      this.hideBulldozeHighlight();
      this.hideZoneBrush();
      this.hideServicePreview();
      const angleRef =
        this.draftStep === 'placing_end' && this.startPoint ? this.startPoint : undefined;
      const snap = this.world.roads.findSnapTarget(rawPos, {
        angleRef,
        roadType: this.activeTool,
      });
      const pt = snap.point;

      const y =
        getPreviewPointY(
          pt.x,
          pt.z,
          this.world.terrain,
          this.activeTool,
          snap.nodeId,
          snap.segmentId,
          this.world.roads,
        ) + 0.25;
      this.snapRing.position.set(pt.x, y, pt.z);
      this.snapRing.visible = true;

      const inWater =
        (isGroundRoadType(this.activeTool) || snap.kind === 'ground') &&
        this.world.terrain.getHeightAt(pt.x, pt.z) < this.world.terrain.waterLevel + 0.35;

      if (snap.kind === 'node') {
        this.snapRingMat.color.setHex(0xfbbf24);
      } else if (snap.kind === 'segment') {
        this.snapRingMat.color.setHex(0x38bdf8);
      } else if (inWater && this.draftStep === 'idle') {
        this.snapRingMat.color.setHex(PALETTE.previewInvalid);
      } else {
        this.snapRingMat.color.setHex(PALETTE.previewValid);
      }

      if (this.draftStep === 'idle') {
        this.previewMesh.visible = false;
        this.guideLine.visible = false;
        this.controlMarker.visible = false;
        const defaultGroundHint =
          '點擊地面設定道路起點（遇水域/低谷自動架橋 · [ ] 調橋高 · ESC 結束）';
        this.onStatusChanged({
          hint: inWater
            ? '起點不可位於水中'
            : snap.kind === 'node'
              ? '已吸附路網節點 · 點擊設為起點'
              : snap.kind === 'segment'
                ? '已吸附路段 · 點擊建立新路口起點'
                : defaultGroundHint,
          valid: !inWater,
          snapKind: snap.kind,
        });
        return;
      }

      if (this.draftStep === 'placing_end' && this.startPoint) {
        const control = {
          x: (this.startPoint.x + pt.x) * 0.5,
          z: (this.startPoint.z + pt.z) * 0.5,
        };
        this.renderRoadPreview(
          this.startPoint,
          control,
          pt,
          this.activeTool,
          snap.kind,
          snap.nodeId,
          snap.segmentId,
        );
      } else if (this.draftStep === 'placing_control' && this.startPoint) {
        this.previewMesh.visible = false;
        this.controlMarker.position.set(pt.x, y, pt.z);
        this.controlMarker.visible = true;
        this.updateGuideLine([this.startPoint, pt]);
        this.onStatusChanged({
          hint: '點擊設定彎曲弧度控制點（右鍵或 ESC 取消草稿）',
          snapKind: snap.kind,
        });
      } else if (this.draftStep === 'placing_curve_end' && this.startPoint && this.controlPoint) {
        this.updateGuideLine([this.startPoint, this.controlPoint, pt]);
        this.renderRoadPreview(
          this.startPoint,
          this.controlPoint,
          pt,
          this.activeTool,
          snap.kind,
          snap.nodeId,
          snap.segmentId,
        );
      }
      return;
    }

    const toolZone = this.getToolZone(this.activeTool);
    if (toolZone) {
      this.snapRing.visible = false;
      this.previewMesh.visible = false;
      this.hideBulldozeHighlight();
      this.hideServicePreview();

      const radius = ZONE_BRUSH_RADII[this.zoneBrushSize];
      const y = Math.max(this.world.terrain.getHeightAt(rawPos.x, rawPos.z), 0.2) + 0.28;
      const colorHex =
        this.zoneBrushMode === 'unzone'
          ? PALETTE.previewInvalid
          : toolZone === 'residential'
            ? PALETTE.zoneR
            : toolZone === 'commercial'
              ? PALETTE.zoneC
              : PALETTE.zoneI;

      this.zoneBrushRingMat.color.setHex(colorHex);
      this.zoneBrushDiscMat.color.setHex(colorHex);
      this.zoneBrushRing.position.set(rawPos.x, y, rawPos.z);
      this.zoneBrushDisc.position.set(rawPos.x, y - 0.02, rawPos.z);
      this.zoneBrushRing.scale.setScalar(radius);
      this.zoneBrushDisc.scale.setScalar(radius);
      this.zoneBrushRing.visible = true;
      this.zoneBrushDisc.visible = true;

      this.onStatusChanged({
        hint: this.buildZoneHint(toolZone),
        valid: this.world.zones.lots.size > 0,
      });
      return;
    }

    const tfMode = this.getToolTerraform(this.activeTool);
    if (tfMode) {
      this.snapRing.visible = false;
      this.previewMesh.visible = false;
      this.hideBulldozeHighlight();
      this.hideServicePreview();

      const radius = TERRAFORM_BRUSH_RADII[this.terraformBrushSize];
      const y = Math.max(this.world.terrain.getHeightAt(rawPos.x, rawPos.z), 0.1) + 0.32;
      const colorMap: Record<TerraformMode, number> = {
        raise: 0xf59e0b,
        lower: 0xf43f5e,
        flatten: 0x34d399,
        water: 0x38bdf8,
        smooth: 0xa78bfa,
      };
      const colorHex = colorMap[tfMode];

      this.zoneBrushRingMat.color.setHex(colorHex);
      this.zoneBrushDiscMat.color.setHex(colorHex);
      this.zoneBrushRing.position.set(rawPos.x, y, rawPos.z);
      this.zoneBrushDisc.position.set(rawPos.x, y - 0.02, rawPos.z);
      this.zoneBrushRing.scale.setScalar(radius);
      this.zoneBrushDisc.scale.setScalar(radius);
      this.zoneBrushRing.visible = true;
      this.zoneBrushDisc.visible = true;

      this.onStatusChanged({
        hint: this.buildTerraformHint(tfMode),
        valid: this.world.isUnlimitedMoney() || this.world.treasury >= 20,
      });
      return;
    }

    const toolService = this.getToolService(this.activeTool);
    if (toolService) {
      this.snapRing.visible = false;
      this.previewMesh.visible = false;
      this.hideBulldozeHighlight();
      this.hideZoneBrush();

      const available = this.world.isUnlimitedMoney() ? 999_999_999 : this.world.treasury;
      const check = this.world.services.validatePlacement(
        rawPos,
        toolService,
        this.world.roads,
        this.world.terrain,
        available,
      );
      const spec = SERVICE_SPECS[toolService];
      this.serviceGhostMat.color.setHex(check.valid ? PALETTE.previewValid : PALETTE.previewInvalid);
      this.serviceGhostBox.scale.set(spec.size, 1, spec.size);
      this.serviceGhostBox.position.set(rawPos.x, check.y + 2.4, rawPos.z);
      this.serviceGhostBox.rotation.y = check.angle;
      this.serviceGhostBox.visible = true;

      if (spec.coverageRadius > 0) {
        const ringScale =
          toolService === 'park' || toolService === 'bus_stop'
            ? 24
            : toolService === 'metro_station'
              ? 42
              : 34;
        this.serviceCoverageMat.color.setHex(check.valid ? 0x38bdf8 : PALETTE.previewInvalid);
        this.serviceCoverageRing.position.set(rawPos.x, check.y + 0.35, rawPos.z);
        this.serviceCoverageRing.scale.setScalar(ringScale);
        this.serviceCoverageRing.visible = true;
      } else {
        this.serviceCoverageRing.visible = false;
      }

      this.onStatusChanged({
        hint: check.valid
          ? `${spec.label} · 造價 $${spec.cost.toLocaleString()} · 點擊放置`
          : (check.reason ?? '無法放置'),
        valid: check.valid,
        cost: spec.cost,
        error: check.valid ? undefined : check.reason,
      });
      return;
    }

    if (this.activeTool === 'road_smooth') {
      this.previewMesh.visible = false;
      this.hideZoneBrush();
      this.hideServicePreview();
      this.hideBulldozeHighlight();

      const nearSeg = this.world.roads.findSegmentNear(rawPos, 24);
      const y = this.world.terrain.getHeightAt(rawPos.x, rawPos.z);
      if (nearSeg) {
        this.snapRingMat.color.setHex(0x34d399);
        this.snapRing.scale.setScalar(3.6);
        this.snapRing.position.set(rawPos.x, y + 0.35, rawPos.z);
        this.snapRing.visible = true;
        this.onStatusChanged({
          hint: '自動修路：點擊此處即可自動修順周邊道路與路口（不需對準節點）',
          valid: true,
          snapKind: 'segment',
        });
      } else {
        this.snapRingMat.color.setHex(0x94a3b8);
        this.snapRing.scale.setScalar(2.6);
        this.snapRing.position.set(rawPos.x, y + 0.35, rawPos.z);
        this.snapRing.visible = true;
        this.onStatusChanged({
          hint: '自動修路：請移至任意道路附近點擊一下即可自動修順',
          valid: false,
        });
      }
      return;
    }

    if (this.activeTool === 'bulldoze') {
      this.snapRing.visible = false;
      this.previewMesh.visible = false;
      this.hideZoneBrush();
      this.hideServicePreview();

      const svc = this.world.services.findServiceNear(rawPos, 5.4);
      if (svc) {
        this.bulldozeMesh.visible = false;
        const spec = SERVICE_SPECS[svc.type];
        const h = svc.type === 'power' ? 12 : svc.type === 'water' ? 9.5 : 5.5;
        this.bulldozeBoxMesh.scale.set(spec.size / 7.2, h / 7.5, spec.size / 7.2);
        this.bulldozeBoxMesh.position.set(svc.x, svc.y + h * 0.48, svc.z);
        this.bulldozeBoxMesh.rotation.y = svc.angle;
        this.bulldozeBoxMesh.visible = true;
        const refund = Math.round(spec.cost * 0.5);
        this.onStatusChanged({
          hint: `點擊拆除${spec.label}（退還 $${refund.toLocaleString()}）`,
          valid: true,
        });
        return;
      }

      const building = this.world.zones.findBuildingNear(rawPos, 4.6);
      if (building) {
        this.bulldozeMesh.visible = false;
        const h = building.level === 1 ? 4.5 : building.level === 2 ? 6.5 : 10.2;
        this.bulldozeBoxMesh.scale.set(1, h / 7.5, 1);
        this.bulldozeBoxMesh.position.set(building.x, building.y + h * 0.48, building.z);
        this.bulldozeBoxMesh.rotation.y = building.angle;
        this.bulldozeBoxMesh.visible = true;
        this.onStatusChanged({
          hint: `點擊拆除${ZONE_LABELS[building.zone]}建築（Lv.${building.level}）`,
          valid: true,
        });
        return;
      }

      this.bulldozeBoxMesh.visible = false;
      const seg = this.world.roads.findSegmentNear(rawPos, 5.2);
      if (!seg) {
        this.hideBulldozeHighlight();
        this.onStatusChanged({ hint: '移動滑鼠至道路或建築上並點擊拆除' });
        return;
      }
      const curve = this.world.roads.getSegmentCurve(seg);
      const spec = ROAD_SPECS[seg.type];
      this.bulldozeMesh.geometry.dispose();
      this.bulldozeMesh.geometry = buildRibbonPreviewGeometry(
        curve.p0,
        curve.p1,
        curve.p2,
        spec.totalWidth + 0.8,
        this.world.terrain,
        0.34,
        seg.type,
      );
      this.bulldozeMesh.visible = true;
      const refund = Math.round(seg.length * spec.costPerMeter * 0.5);
      this.onStatusChanged({
        hint: `點擊拆除${spec.label}（退還 $${refund.toLocaleString()}）`,
        valid: true,
      });
    }
  }

  private applyTerraformAt(pos: Vec2, mode: TerraformMode, force = false): void {
    const now = performance.now();
    if (!force && now - this.lastTerraformTime < 55) {
      if (
        this.lastTerraformPos &&
        Math.hypot(pos.x - this.lastTerraformPos.x, pos.z - this.lastTerraformPos.z) < 1.8
      ) {
        return;
      }
    }
    this.lastTerraformTime = now;
    this.lastTerraformPos = { ...pos };
    const radius = TERRAFORM_BRUSH_RADII[this.terraformBrushSize];
    const res = this.world.terraform(pos, radius, mode, this.flattenTargetY);
    if (!res.ok) {
      this.onPlaySound?.('error');
      this.onStatusChanged({
        hint: res.reason ?? '資金不足',
        valid: false,
        error: res.reason,
      });
      return;
    }
    if (res.changed) {
      this.onPlaySound?.(mode === 'water' ? 'terraform_water' : 'terraform_earth');
      this.terrainRenderer.sync(this.world.terrain);
      this.onWorldVisualsChanged();
    }
  }

  private applyZoneBrushAt(pos: Vec2, toolZone: ActiveZoneType): void {
    const targetZone: ZoneType = this.zoneBrushMode === 'unzone' ? 'none' : toolZone;
    const radius = ZONE_BRUSH_RADII[this.zoneBrushSize];
    const res = this.world.paintZone(pos, radius, targetZone);
    if (res.changed > 0) {
      this.onPlaySound?.(this.zoneBrushMode === 'unzone' ? 'zone_clear' : 'zone_paint');
      if (res.clearedPoints.length > 0) {
        this.terrainRenderer.clearNatureAlongPoints(res.clearedPoints, 6.2);
      }
      this.onWorldVisualsChanged();
    }
  }

  private updateGuideLine(pts: Vec2[]): void {
    const coords: number[] = [];
    const roadType = this.isRoadTool(this.activeTool) ? this.activeTool : undefined;
    for (const p of pts) {
      coords.push(p.x, getPreviewDeckY(p.x, p.z, this.world.terrain, roadType) + 0.45, p.z);
    }
    this.guideLine.geometry.dispose();
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(coords, 3));
    this.guideLine.geometry = geo;
    this.guideLine.visible = true;
  }

  private renderRoadPreview(
    start: Vec2,
    control: Vec2,
    end: Vec2,
    roadType: RoadType,
    snapKind: 'node' | 'segment' | 'ground',
    endNodeId?: string,
    endSegId?: string,
  ): void {
    const available = this.world.isUnlimitedMoney() ? 999_999_999 : this.world.treasury;
    const check = this.world.roads.validateDraft(
      start,
      control,
      end,
      roadType,
      this.world.terrain,
      available,
    );
    const spec = ROAD_SPECS[roadType];
    const startY = getPreviewPointY(
      start.x,
      start.z,
      this.world.terrain,
      roadType,
      this.startSnapNodeId,
      this.startSnapSegId,
      this.world.roads,
    );
    const endY = getPreviewPointY(
      end.x,
      end.z,
      this.world.terrain,
      roadType,
      endNodeId,
      endSegId,
      this.world.roads,
    );

    this.previewMesh.geometry.dispose();
    this.previewMesh.geometry = buildRibbonPreviewGeometry(
      start,
      control,
      end,
      spec.totalWidth,
      this.world.terrain,
      0.26,
      roadType,
      startY,
      endY,
      this.bridgeHeightOffset,
    );
    this.previewMat.color.setHex(check.valid ? PALETTE.previewValid : PALETTE.previewInvalid);
    this.previewMesh.visible = true;

    if (check.valid) {
      if (this.roadSuggestions.length > 0) {
        this.clearRoadSuggestions();
        this.onModeChanged();
      }
    } else {
      const now = performance.now();
      const movedFar =
        !this.lastSuggestionQueryPt ||
        Math.hypot(end.x - this.lastSuggestionQueryPt.x, end.z - this.lastSuggestionQueryPt.z) >= 3.0;
      if (movedFar || now - this.lastSuggestionQueryTime > 95) {
        this.lastSuggestionQueryPt = { ...end };
        this.lastSuggestionQueryTime = now;
        this.roadSuggestions = planRoadRouteSuggestions(
          start,
          end,
          roadType,
          this.world.roads,
          this.world.terrain,
          available,
          this.bridgeHeightOffset,
          check.reason,
        );
        this.suggestionErrorReason = check.reason ?? '無法建造';
        this.renderRoadSuggestions3D();
        this.onModeChanged();
      }
    }

    const kindBadge = check.isBridge
      ? ` · 自動橋梁${this.bridgeHeightOffset > 0 ? ` (+${this.bridgeHeightOffset}m)` : ''}`
      : '';

    const invalidHint =
      this.roadSuggestions.length > 0
        ? `${check.reason ?? '無法直建'} · 有 ${this.roadSuggestions.length} 條建議路線（最低 $${Math.min(...this.roadSuggestions.map((s) => s.totalCost)).toLocaleString()}）· 點擊或按 1-${this.roadSuggestions.length} 選路`
        : (check.reason ?? '無法建造');

    this.onStatusChanged({
      hint: check.valid
        ? `${Math.round(check.length)}m · $${check.cost.toLocaleString()}${kindBadge}`
        : invalidHint,
      valid: check.valid,
      length: Math.round(check.length),
      cost: check.cost,
      isBridge: check.isBridge,
      snapKind,
      error: check.valid ? undefined : check.reason,
    });
  }

  private commitRoad(start: Vec2, control: Vec2, end: Vec2, roadType: RoadType): boolean {
    const res = this.world.buildRoad(
      start,
      control,
      end,
      roadType,
      this.bridgeHeightOffset,
      this.bridgeStyle,
    );
    if (!res.ok) {
      this.onPlaySound?.('error');
      this.onStatusChanged({
        hint: res.reason ?? '無法建造此路段',
        valid: false,
        error: res.reason,
      });
      return false;
    }

    this.onPlaySound?.(
      roadType === 'road_bridge' || roadType === 'road_elevated' || isTunnelRoadType(roadType)
        ? 'bridge_build'
        : 'road_build',
    );
    const spec = ROAD_SPECS[roadType];
    this.terrainRenderer.clearNatureAlongPoints(res.points, spec.totalWidth * 0.5 + 3.2);
    this.onWorldVisualsChanged();
    return true;
  }

  private readonly onPointerMove = (e: PointerEvent): void => {
    if (this.activeTool === 'select' || this.draftStep === 'choosing_suggestion') return;
    const hit = this.raycastTerrain(e.clientX, e.clientY);
    if (!hit) return;

    const toolZone = this.getToolZone(this.activeTool);
    if (toolZone && this.isPaintingZone) {
      this.applyZoneBrushAt(hit, toolZone);
    }

    const tfMode = this.getToolTerraform(this.activeTool);
    if (tfMode && this.isTerraforming) {
      this.applyTerraformAt(hit, tfMode);
    }

    this.updateHoverPreview(hit);
  };

  private readonly onPointerDown = (e: PointerEvent): void => {
    if (e.target !== this.domElement) return;

    if (e.button === 2) {
      this.rightDownPos = { x: e.clientX, y: e.clientY };
      return;
    }

    if (e.button === 0 && this.activeTool === 'select') {
      this.leftDownPos = { x: e.clientX, y: e.clientY };
      return;
    }

    if (e.button !== 0 || this.activeTool === 'select') return;
    const hit = this.raycastTerrain(e.clientX, e.clientY);
    if (!hit) return;

    const toolZone = this.getToolZone(this.activeTool);
    if (toolZone) {
      this.isPaintingZone = true;
      this.applyZoneBrushAt(hit, toolZone);
      this.updateHoverPreview(hit);
      return;
    }

    const tfMode = this.getToolTerraform(this.activeTool);
    if (tfMode) {
      this.isTerraforming = true;
      this.flattenTargetY = this.world.terrain.getHeightAt(hit.x, hit.z);
      this.applyTerraformAt(hit, tfMode, true);
      this.updateHoverPreview(hit);
      return;
    }

    const toolService = this.getToolService(this.activeTool);
    if (toolService) {
      const res = this.world.placeService(hit, toolService);
      if (res.ok && res.building) {
        const sfx: SoundEffectId =
          toolService === 'water' ||
          toolService === 'water_treatment' ||
          toolService === 'power_hydro' ||
          toolService === 'ferry_pier' ||
          toolService === 'lighthouse'
            ? 'service_water'
            : toolService === 'power' ||
                toolService === 'power_solar' ||
                toolService === 'power_coal' ||
                toolService === 'power_nuclear'
              ? 'service_power'
              : toolService === 'airport' ||
                  toolService === 'stadium' ||
                  toolService === 'dome' ||
                  toolService === 'city_hall' ||
                  toolService === 'university' ||
                  toolService === 'hospital' ||
                  toolService === 'skyscraper' ||
                  toolService === 'skyscraper_twin'
                ? 'service_landmark'
                : 'service_place';
        this.onPlaySound?.(sfx);
        this.terrainRenderer.clearNatureAlongPoints([hit], SERVICE_SPECS[toolService].size * 0.72 + 2.0);
        this.onWorldVisualsChanged();
        this.updateHoverPreview(hit);
      } else {
        this.onPlaySound?.('error');
        this.onStatusChanged({
          hint: res.reason ?? '無法放置',
          valid: false,
          error: res.reason,
        });
      }
      return;
    }

    if (this.activeTool === 'road_smooth') {
      const res = this.world.smoothRoadJunctionAt(hit);
      if (res.ok) {
        this.onPlaySound?.('road_build');
        this.onWorldVisualsChanged();
        const parts: string[] = [];
        if ((res.mergedNodes ?? 0) > 0) parts.push(`合併 ${res.mergedNodes} 個重疊節點`);
        if ((res.removedSegments ?? 0) > 0) parts.push(`移除 ${res.removedSegments} 條重複/畸形路段`);
        if ((res.updatedCount ?? 0) > 0) parts.push(`修順 ${res.updatedCount} 條路段`);
        this.onStatusChanged({
          hint: parts.length > 0 ? `已自動修路：${parts.join('、')}` : '已自動修順周邊道路',
          valid: true,
        });
      } else {
        this.onPlaySound?.('error');
        this.onStatusChanged({
          hint: res.reason ?? '請點擊道路附近位置',
          valid: false,
        });
      }
      return;
    }

    if (this.activeTool === 'bulldoze') {
      const svc = this.world.services.findServiceNear(hit, 5.4);
      if (svc) {
        if (this.world.bulldozeService(svc.id).ok) {
          this.onPlaySound?.('bulldoze');
          this.hideBulldozeHighlight();
          this.onWorldVisualsChanged();
          this.updateHoverPreview(hit);
        }
        return;
      }

      const building = this.world.zones.findBuildingNear(hit, 4.6);
      if (building) {
        if (this.world.bulldozeBuilding(building.id)) {
          this.onPlaySound?.('bulldoze');
          this.hideBulldozeHighlight();
          this.onWorldVisualsChanged();
          this.updateHoverPreview(hit);
        }
        return;
      }

      const seg = this.world.roads.findSegmentNear(hit, 5.2);
      if (seg) {
        const res = this.world.bulldozeSegment(seg.id);
        if (res.ok) {
          this.onPlaySound?.('bulldoze');
          this.hideBulldozeHighlight();
          this.onWorldVisualsChanged();
          this.updateHoverPreview(hit);
        }
      }
      return;
    }

    if (!this.isRoadTool(this.activeTool)) return;

    const angleRef =
      this.draftStep === 'placing_end' && this.startPoint ? this.startPoint : undefined;
    const snap = this.world.roads.findSnapTarget(hit, {
      angleRef,
      roadType: this.activeTool,
    });
    const pt = snap.point;

    if (this.draftStep === 'idle') {
      const inWater =
        (isGroundRoadType(this.activeTool) || snap.kind === 'ground') &&
        this.world.terrain.getHeightAt(pt.x, pt.z) < this.world.terrain.waterLevel + 0.35;
      if (inWater) {
        this.onPlaySound?.('error');
        this.onStatusChanged({ hint: '起點不可位於水中', valid: false, error: '起點不可位於水中' });
        return;
      }
      this.onPlaySound?.('ui_click');
      this.startPoint = { ...pt };
      this.startSnapNodeId = snap.nodeId;
      this.startSnapSegId = snap.segmentId;
      this.controlPoint = null;
      this.draftStep = this.roadDrawMode === 'straight' ? 'placing_end' : 'placing_control';
      this.updateHoverPreview(hit);
      return;
    }

    if (this.draftStep === 'choosing_suggestion') {
      this.cancelRoadSuggestions();
      return;
    }

    if (this.draftStep === 'placing_end' && this.startPoint) {
      const control = {
        x: (this.startPoint.x + pt.x) * 0.5,
        z: (this.startPoint.z + pt.z) * 0.5,
      };
      if (this.commitRoad(this.startPoint, control, pt, this.activeTool)) {
        this.clearRoadSuggestions();
        this.startPoint = { ...pt };
        this.startSnapNodeId = snap.nodeId;
        this.startSnapSegId = snap.segmentId;
        this.updateHoverPreview(hit);
      } else {
        this.enterSuggestionChooser(this.startPoint, pt, this.activeTool);
      }
      return;
    }

    if (this.draftStep === 'placing_control' && this.startPoint) {
      this.controlPoint = { ...pt };
      const y =
        getPreviewPointY(
          pt.x,
          pt.z,
          this.world.terrain,
          this.activeTool,
          snap.nodeId,
          snap.segmentId,
          this.world.roads,
        ) + 0.25;
      this.controlMarker.position.set(pt.x, y, pt.z);
      this.controlMarker.visible = true;
      this.draftStep = 'placing_curve_end';
      this.updateHoverPreview(hit);
      return;
    }

    if (this.draftStep === 'placing_curve_end' && this.startPoint && this.controlPoint) {
      if (this.commitRoad(this.startPoint, this.controlPoint, pt, this.activeTool)) {
        this.clearRoadSuggestions();
        this.startPoint = { ...pt };
        this.startSnapNodeId = snap.nodeId;
        this.startSnapSegId = snap.segmentId;
        this.controlPoint = null;
        this.controlMarker.visible = false;
        this.guideLine.visible = false;
        this.draftStep = 'placing_control';
        this.updateHoverPreview(hit);
      } else {
        this.enterSuggestionChooser(this.startPoint, pt, this.activeTool);
      }
    }
  };

  private enterSuggestionChooser(start: Vec2, end: Vec2, roadType: RoadType): void {
    const available = this.world.isUnlimitedMoney() ? 999_999_999 : this.world.treasury;
    const mid = { x: (start.x + end.x) * 0.5, z: (start.z + end.z) * 0.5 };
    const check = this.world.roads.validateDraft(start, mid, end, roadType, this.world.terrain, available);
    const suggestions = planRoadRouteSuggestions(
      start,
      end,
      roadType,
      this.world.roads,
      this.world.terrain,
      available,
      this.bridgeHeightOffset,
      check.reason,
    );
    if (suggestions.length === 0) return;
    this.roadSuggestions = suggestions;
    this.suggestionErrorReason = check.reason ?? '無法直建';
    this.draftStep = 'choosing_suggestion';
    this.highlightedSuggestionId = (suggestions.find((s) => s.affordable) ?? suggestions[0]).id;
    this.renderRoadSuggestions3D();
    this.onPlaySound?.('ui_click');
    this.onStatusChanged({
      hint: `已鎖定 ${suggestions.length} 條建議路線 · 點擊下方方案或按 1-${suggestions.length} 建造（右鍵/ESC 取消）`,
      valid: false,
      error: this.suggestionErrorReason,
    });
    this.onModeChanged();
  }

  private readonly onPointerUp = (e: PointerEvent): void => {
    if (e.button === 0) {
      this.isPaintingZone = false;
      this.isTerraforming = false;
      this.lastTerraformPos = null;
      if (this.activeTool === 'select' && this.leftDownPos) {
        const dist = Math.hypot(e.clientX - this.leftDownPos.x, e.clientY - this.leftDownPos.y);
        this.leftDownPos = null;
        if (dist < 5) {
          const hit = this.raycastTerrain(e.clientX, e.clientY);
          if (hit && this.onSelectMapPoint?.(hit)) {
            return;
          }
          const airPt = new THREE.Vector3();
          let pickedAircraftId: string | null = null;
          let bestCamDistSq = Infinity;
          for (const ac of this.world.airTraffic.aircraft.values()) {
            airPt.set(ac.x, ac.y, ac.z);
            const hitRadius = ac.kind === 'airplane' ? 7.5 : 5.5;
            if (this.raycaster.ray.distanceSqToPoint(airPt) <= hitRadius * hitRadius) {
              const camDistSq = this.raycaster.ray.origin.distanceToSquared(airPt);
              if (camDistSq < bestCamDistSq) {
                bestCamDistSq = camDistSq;
                pickedAircraftId = ac.id;
              }
            }
          }
          if (pickedAircraftId) {
            this.onPlaySound?.('select_aircraft');
            this.onSelectionChanged({ kind: 'aircraft', id: pickedAircraftId });
          } else {
            let pickedCabinId: string | null = null;
            let bestCabinDistSq = Infinity;
            for (const cc of this.world.cableCars.cabins.values()) {
              airPt.set(cc.x, cc.y - 1.9, cc.z);
              if (this.raycaster.ray.distanceSqToPoint(airPt) <= 3.6 * 3.6) {
                const camDistSq = this.raycaster.ray.origin.distanceToSquared(airPt);
                if (camDistSq < bestCabinDistSq) {
                  bestCabinDistSq = camDistSq;
                  pickedCabinId = cc.id;
                }
              }
            }
            if (pickedCabinId) {
              this.onPlaySound?.('select_entity');
              this.onSelectionChanged({ kind: 'cable_car', id: pickedCabinId });
            } else if (hit) {
            const incident = this.world.emergency.findIncidentNear(hit, 7.2);
            const activeDis = this.world.emergency.activeDisaster;
            const hitDisaster =
              activeDis &&
              Math.hypot(hit.x - activeDis.x, hit.z - activeDis.z) <=
                (activeDis.kind === 'volcano_eruption' ? 28 : 20);
            if (incident) {
              this.onPlaySound?.('select_entity');
              this.onSelectionChanged({ kind: 'incident', id: incident.id });
            } else if (hitDisaster && activeDis) {
              this.onPlaySound?.('select_entity');
              this.onSelectionChanged({ kind: 'disaster', id: activeDis.id });
            } else {
            const vehicle = this.world.traffic.findVehicleNear(hit, 3.8);
            if (vehicle) {
              this.onPlaySound?.('select_vehicle');
              this.onSelectionChanged({ kind: 'vehicle', id: vehicle.id });
            } else {
              const boat = this.world.boats.findBoatNear(hit, 8.5);
              if (boat) {
                this.onPlaySound?.('select_boat');
                this.onSelectionChanged({ kind: 'boat', id: boat.id });
              } else {
                const svc = this.world.services.findServiceNear(hit, 5.4);
                if (svc) {
                  this.onPlaySound?.('select_entity');
                  this.onSelectionChanged({ kind: 'service', id: svc.id });
                } else {
                  const building = this.world.zones.findBuildingNear(hit, 4.6);
                  if (building) {
                    this.onPlaySound?.('select_entity');
                    this.onSelectionChanged({ kind: 'building', id: building.id });
                  } else {
                    const seg = this.world.roads.findSegmentNear(hit, 6.2);
                    const bridgeClr = seg
                      ? getSegmentBridgeClearance(
                          seg,
                          this.world.roads,
                          this.world.terrain,
                          this.world.weather.tideOffset,
                        )
                      : null;
                    if (seg && (isTunnelRoadType(seg.type) || bridgeClr !== null)) {
                      this.onPlaySound?.('select_entity');
                      this.onSelectionChanged({ kind: 'road', id: seg.id });
                    } else {
                      this.onSelectionChanged(null);
                    }
                  }
                }
              }
            }
            }
          }
          }
        }
      }
    }
    if (e.button === 2 && this.rightDownPos) {
      const dist = Math.hypot(e.clientX - this.rightDownPos.x, e.clientY - this.rightDownPos.y);
      this.rightDownPos = null;
      if (dist < 5 && this.draftStep !== 'idle') {
        if (this.draftStep === 'choosing_suggestion') {
          this.cancelRoadSuggestions();
        } else {
          this.cancelDraft();
        }
        if (this.hoverPoint) this.updateHoverPreview(this.hoverPoint);
      }
    }
  };

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if (e.code === 'Escape') {
      if (this.draftStep === 'choosing_suggestion') {
        this.cancelRoadSuggestions();
        e.preventDefault();
      } else if (this.draftStep !== 'idle') {
        this.cancelDraft();
        e.preventDefault();
      } else if (this.activeTool !== 'select') {
        this.isPaintingZone = false;
        this.isTerraforming = false;
        this.lastTerraformPos = null;
        this.onPlaySound?.('ui_cancel');
        this.onRequestExitTool?.();
        e.preventDefault();
      }
    } else if (
      this.isRoadTool(this.activeTool) &&
      this.roadSuggestions.length > 0 &&
      (e.code === 'Digit1' || e.code === 'Digit2' || e.code === 'Digit3' || e.code === 'Digit4')
    ) {
      const idx = Number(e.code.slice(5)) - 1;
      const opt = this.roadSuggestions[idx];
      if (opt) {
        this.applyRoadSuggestion(opt.id);
        e.preventDefault();
      }
    } else if (e.code === 'KeyC' && this.isRoadTool(this.activeTool)) {
      this.setRoadDrawMode(this.roadDrawMode === 'straight' ? 'curve' : 'straight');
    } else if (e.code === 'BracketLeft' && this.isRoadTool(this.activeTool)) {
      this.setBridgeHeightOffset(this.bridgeHeightOffset - 1);
    } else if (e.code === 'BracketRight' && this.isRoadTool(this.activeTool)) {
      this.setBridgeHeightOffset(this.bridgeHeightOffset + 1);
    } else if (e.code === 'KeyX' && this.getToolZone(this.activeTool)) {
      this.setZoneBrushMode(this.zoneBrushMode === 'paint' ? 'unzone' : 'paint');
    }
  };
}
