import * as THREE from 'three';
import { PALETTE } from '../assets/Palette';
import type { TerrainData } from '../sim/TerrainData';
import type { RoadGraph } from '../sim/road/RoadGraph';
import { ROAD_SPECS } from '../sim/road/RoadTypes';
import type { ServiceSystem } from '../sim/services/ServiceSystem';
import type { OverlayMode } from '../sim/services/ServiceTypes';
import { SERVICE_SPECS } from '../sim/services/ServiceTypes';
import type { TrafficSystem } from '../sim/traffic/TrafficSystem';
import type { ZoneSystem } from '../sim/zoning/ZoneSystem';
import { buildRibbonPreviewGeometry } from './RoadMeshBuilder';

function lerpColorHex(hexA: number, hexB: number, t: number, out: THREE.Color): THREE.Color {
  const cA = new THREE.Color(hexA);
  const cB = new THREE.Color(hexB);
  return out.copy(cA).lerp(cB, Math.max(0, Math.min(1, t)));
}

/**
 * Renders toggleable 3D heatmap overlays (Traffic Congestion, Land Value, Service Coverage).
 */
export class OverlayRenderer {
  public readonly group = new THREE.Group();
  private mode: OverlayMode = 'none';
  private builtRoadVersion = -1;
  private builtServiceVersion = -1;
  private refreshTimer = 0;

  private readonly overlayMeshes: THREE.Mesh[] = [];
  private readonly mat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.72,
    side: THREE.DoubleSide,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });

  public setMode(mode: OverlayMode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    this.builtRoadVersion = -1;
    this.builtServiceVersion = -1;
    this.refreshTimer = 0;
    if (mode === 'none') {
      this.clearMeshes();
    }
  }

  public getMode(): OverlayMode {
    return this.mode;
  }

  public update(
    dt: number,
    roads: RoadGraph,
    terrain: TerrainData,
    traffic: TrafficSystem,
    services: ServiceSystem,
    zones?: ZoneSystem,
  ): void {
    if (this.mode === 'none') return;

    this.refreshTimer += dt;
    const needsVersionRebuild =
      this.builtRoadVersion !== roads.version || this.builtServiceVersion !== services.version;
    const needsTrafficRefresh = this.mode === 'traffic' && this.refreshTimer >= 0.45;

    if (!needsVersionRebuild && !needsTrafficRefresh) return;

    this.builtRoadVersion = roads.version;
    this.builtServiceVersion = services.version;
    this.refreshTimer = 0;

    this.rebuild(roads, terrain, traffic, services, zones);
  }

  private rebuild(
    roads: RoadGraph,
    terrain: TerrainData,
    traffic: TrafficSystem,
    services: ServiceSystem,
    zones?: ZoneSystem,
  ): void {
    this.clearMeshes();
    if (
      roads.segments.size === 0 &&
      this.mode !== 'services' &&
      this.mode !== 'power' &&
      this.mode !== 'water'
    ) {
      return;
    }

    const tmpColor = new THREE.Color();

    for (const seg of roads.segments.values()) {
      const curve = roads.getSegmentCurve(seg);
      const spec = ROAD_SPECS[seg.type];
      const geo = buildRibbonPreviewGeometry(
        curve.p0,
        curve.p1,
        curve.p2,
        spec.totalWidth + 0.4,
        terrain,
        0.38,
        seg.type,
      );

      if (this.mode === 'traffic') {
        const cong = traffic.getSegmentCongestion(seg.id);
        if (cong < 0.45) {
          lerpColorHex(PALETTE.signalGreen, PALETTE.signalYellow, cong / 0.45, tmpColor);
        } else {
          lerpColorHex(PALETTE.signalYellow, PALETTE.signalRed, (cong - 0.45) / 0.55, tmpColor);
        }
      } else if (this.mode === 'land_value') {
        const lv = services.segmentLandValue.get(seg.id) ?? 40;
        const t = Math.max(0, Math.min(1, (lv - 25) / 65));
        if (t < 0.5) {
          lerpColorHex(0x64748b, 0x38bdf8, t * 2, tmpColor);
        } else {
          lerpColorHex(0x38bdf8, 0x34d399, (t - 0.5) * 2, tmpColor);
        }
      } else if (this.mode === 'power') {
        const pCov = services.segmentCoverage.get(seg.id)?.power ?? 0;
        if (pCov <= 0.05) {
          tmpColor.setHex(PALETTE.signalRed);
        } else if (pCov < 0.5) {
          lerpColorHex(PALETTE.signalYellow, 0xfbbf24, pCov * 2, tmpColor);
        } else {
          lerpColorHex(0xfbbf24, 0x34d399, (pCov - 0.5) * 2, tmpColor);
        }
      } else if (this.mode === 'water') {
        const wCov = services.segmentCoverage.get(seg.id)?.water ?? 0;
        if (wCov <= 0.05) {
          tmpColor.setHex(PALETTE.signalRed);
        } else if (wCov < 0.5) {
          lerpColorHex(0xf59e0b, 0x38bdf8, wCov * 2, tmpColor);
        } else {
          lerpColorHex(0x38bdf8, 0x22d3ee, (wCov - 0.5) * 2, tmpColor);
        }
      } else {
        const avgCov = services.getAverageSegmentCoverage(seg.id);
        if (avgCov < 0.5) {
          lerpColorHex(PALETTE.signalRed, PALETTE.signalYellow, avgCov * 2, tmpColor);
        } else {
          lerpColorHex(PALETTE.signalYellow, PALETTE.signalGreen, (avgCov - 0.5) * 2, tmpColor);
        }
      }

      const mesh = new THREE.Mesh(
        geo,
        new THREE.MeshBasicMaterial({
          color: tmpColor.getHex(),
          transparent: true,
          opacity: 0.74,
          side: THREE.DoubleSide,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -4,
          polygonOffsetUnits: -4,
        }),
      );
      this.group.add(mesh);
      this.overlayMeshes.push(mesh);
    }

    // Power & Water mode: show supply reach rings + red footprint markers under unpowered/unwatered buildings
    if (this.mode === 'power' || this.mode === 'water') {
      for (const b of services.buildings.values()) {
        const spec = SERVICE_SPECS[b.type];
        const isMatch = this.mode === 'power' ? spec.powerOutput > 0 : spec.waterOutput > 0;
        if (!isMatch) continue;
        const radius = spec.utilityRadius ?? 95;
        const ringGeo = new THREE.RingGeometry(radius - 1.8, radius, 56);
        ringGeo.rotateX(-Math.PI / 2);
        const ringMesh = new THREE.Mesh(
          ringGeo,
          new THREE.MeshBasicMaterial({
            color: this.mode === 'power' ? 0xfbbf24 : 0x38bdf8,
            transparent: true,
            opacity: 0.55,
            side: THREE.DoubleSide,
            depthWrite: false,
          }),
        );
        ringMesh.position.set(b.x, b.y + 0.4, b.z);
        this.group.add(ringMesh);
        this.overlayMeshes.push(ringMesh);
      }

      if (zones) {
        for (const b of zones.buildings.values()) {
          const st = services.buildingUtilityStatus.get(b.id);
          if (!st) continue;
          const lacking = this.mode === 'power' ? !st.hasPower : !st.hasWater;
          if (!lacking) continue;

          const padGeo = new THREE.RingGeometry(3.5, 4.7, 24);
          padGeo.rotateX(-Math.PI / 2);
          const padMesh = new THREE.Mesh(
            padGeo,
            new THREE.MeshBasicMaterial({
              color: 0xef4444,
              transparent: true,
              opacity: 0.85,
              side: THREE.DoubleSide,
              depthWrite: false,
            }),
          );
          padMesh.position.set(b.x, b.y + 0.3, b.z);
          this.group.add(padMesh);
          this.overlayMeshes.push(padMesh);
        }
      }
      return;
    }

    // In services overlay, also draw subtle ground aura rings around civic & transit stations
    if (this.mode === 'services') {
      for (const b of services.buildings.values()) {
        if (
          b.type !== 'fire' &&
          b.type !== 'police' &&
          b.type !== 'clinic' &&
          b.type !== 'park' &&
          b.type !== 'bus_stop' &&
          b.type !== 'metro_station' &&
          b.type !== 'incinerator'
        ) {
          continue;
        }
        const ringColor =
          b.type === 'fire'
            ? 0xf43f5e
            : b.type === 'police'
              ? 0x38bdf8
              : b.type === 'clinic'
                ? 0x2dd4bf
                : b.type === 'park'
                  ? 0x34d399
                  : b.type === 'incinerator'
                    ? 0xf97316
                    : 0xfacc15;
        const radius =
          b.type === 'park' || b.type === 'bus_stop'
            ? 24
            : b.type === 'metro_station'
              ? 42
              : 34;
        const ringGeo = new THREE.RingGeometry(radius - 1.2, radius, 48);
        ringGeo.rotateX(-Math.PI / 2);
        const ringMesh = new THREE.Mesh(
          ringGeo,
          new THREE.MeshBasicMaterial({
            color: ringColor,
            transparent: true,
            opacity: 0.45,
            side: THREE.DoubleSide,
            depthWrite: false,
          }),
        );
        ringMesh.position.set(b.x, b.y + 0.35, b.z);
        this.group.add(ringMesh);
        this.overlayMeshes.push(ringMesh);
      }
    }
  }

  private clearMeshes(): void {
    for (const mesh of this.overlayMeshes) {
      this.group.remove(mesh);
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    }
    this.overlayMeshes.length = 0;
  }

  public dispose(): void {
    this.clearMeshes();
    this.mat.dispose();
  }
}
