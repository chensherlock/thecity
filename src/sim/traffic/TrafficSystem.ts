import { seekParking, isCommuterCar, parkingOrigin, exitParking } from './DriverParking';
import { CityActivities, type Activity } from './CityActivities';
import { DailyTravel, type Driver } from './DailyTravel';
import { LiveRouting } from './LiveRouting';
import { arriveAtStop, waitingTransfers, BusOperations, type BusTrip } from './BusOperations';
import type { BusRoute } from './BusRoutes';
import type { CommuteFlow } from './CommuteTypes';
import type { TerrainData } from '../TerrainData';
import { accidentApproach, accidentZones, type IncidentSite } from './AccidentTraffic';
import { closestPointOnQuadBezier } from '../road/BezierMath';
import { LaneGraph, sampleLaneAt, type DirectedLane } from '../road/LaneGraph';
import type { RoadGraph } from '../road/RoadGraph';
import { ROAD_SPECS, type Vec2 } from '../road/RoadTypes';
import type { ServiceSystem } from '../services/ServiceSystem';
import type { ServiceBuilding } from '../services/ServiceTypes';
import {
  getParkingEntranceWorld,
  getParkingSlotsForService,
  parkingLocalToWorld,
} from '../services/ParkingSlots';
import type { ZoneSystem } from '../zoning/ZoneSystem';
import type { Building } from '../zoning/ZoneTypes';
import { findLanePath, findReturnPath, laneSeconds } from './Pathfinder';

export type VehicleKind =
  | 'sedan'
  | 'hatchback'
  | 'suv'
  | 'taxi'
  | 'motorcycle'
  | 'bicycle'
  | 'truck'
  | 'tanker_truck'
  | 'bus'
  | 'metro_train'
  | 'garbage_truck'
  | 'fire_truck'
  | 'police_car'
  | 'ambulance';
export type TripPurpose =
  | 'commute'
  | 'shop'
  | 'school'
  | 'freight'
  | 'visit'
  | 'service_patrol'
  | 'public_transit'
  | 'emergency';
export type VehicleState =
  | 'moving'
  | 'waiting_signal'
  | 'queued'
  | 'flood_blocked'
  | 'on_scene';

export interface Vehicle {
  id: string;
  kind: VehicleKind;
  purpose: TripPurpose;
  colorIndex: number;
  originBuildingId: string;
  destBuildingId: string;
  route: string[];
  routeIndex: number;
  distOnLane: number;
  speed: number;
  maxSpeed: number;
  length: number;
  passengers: number;
  capacity: number;
  commutePeriod?: Exclude<CommuteFlow['period'], 'offpeak'>;
  nextRouteCheck?: number;
  activity?: Activity;
  activityDay?: number;
  driver?: Driver;
  busRouteId?: string;
  busTrip?: BusTrip;
  commuteDestination?: Vec2 & { distanceOnLane: number };
  emergencyIncidentId?: string;
  accidentSegmentId?: string;
  emergencyTargetX?: number;
  emergencyTargetZ?: number;
  emergencyRole?: 'respond' | 'traffic_control' | 'transport_hospital';
  returnStationId?: string;
  parkingTargetId?: string;
  parkingManeuver?: {
    mode: 'entering' | 'exiting' | 'returning';
    serviceId: string;
    slotIndex: number;
    progress: number;
    duration: number;
    p0: { x: number; y: number; z: number };
    p1: { x: number; y: number; z: number };
    p2: { x: number; y: number; z: number };
  };
  state: VehicleState;
  stuckSeconds: number;
  ageSeconds: number;
  x: number;
  y: number;
  z: number;
  angle: number;
  pitch?: number;
  prevX: number;
  prevY: number;
  prevZ: number;
  prevAngle: number;
  prevPitch?: number;
}

export interface SignalArmVisual {
  segmentId: string;
  x: number;
  y: number;
  z: number;
  angle: number;
}

export interface IntersectionSignal {
  nodeId: string;
  phases: string[][];
  activePhase: number;
  timer: number;
  greenDuration: number;
  yellowDuration: number;
  isYellow: boolean;
  armPositions: SignalArmVisual[];
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export class TrafficSystem {
  public readonly laneGraph = new LaneGraph();
  public readonly vehicles = new Map<string, Vehicle>();
  public readonly signals = new Map<string, IntersectionSignal>();
  public completedTrips = 0;
  public totalPassengersCarried = 0;

  private nextVehicleSeq = 1;
  private spawnSeed = 9173;
  private commutePeriod: CommuteFlow['period'] = 'offpeak';
  private readonly buses = new BusOperations();
  readonly activities = new CityActivities();
  readonly daily = new DailyTravel();
  private readonly routing = new LiveRouting();

  public get travel() {
    let delayed = 0;
    for (const v of this.vehicles.values()) if (v.accidentSegmentId) delayed++;
    return { ...this.daily.totals, delayed, waiting: waitingTransfers(this.departures) };
  }

  private readonly departures = new Map<string, number>();

  public getActivePassengers(): number {
    let total = 0;
    for (const v of this.vehicles.values()) {
      total += v.passengers;
    }
    return total;
  }

  public saveState() {
    return structuredClone({
      nextVehicleSeq: this.nextVehicleSeq,
      spawnSeed: this.spawnSeed,
      commutePeriod: this.commutePeriod,
      activities: this.activities.save(),
      daily: this.daily.save(),
      departures: Array.from(this.departures.entries()),
      busCountdown: Array.from(this.buses.countdown.entries()),
      completedTrips: this.completedTrips,
      totalPassengersCarried: this.totalPassengersCarried,
      vehicles: Array.from(this.vehicles.entries()),
      signals: Array.from(this.signals.entries()),
    });
  }

  public loadState(saved: ReturnType<TrafficSystem['saveState']>): void {
    const data = structuredClone(saved);
    this.activities.load(data.activities);
    this.daily.load(data.daily);
    this.nextVehicleSeq = data.nextVehicleSeq;
    this.spawnSeed = data.spawnSeed;
    this.commutePeriod = data.commutePeriod ?? 'offpeak';
    this.departures.clear();
    this.buses.countdown.clear();
    for (const [id, schedule] of data.busCountdown ?? []) this.buses.countdown.set(id, schedule);
    for (const [id, count] of data.departures ?? []) this.departures.set(id, count);
    this.completedTrips = data.completedTrips;
    this.totalPassengersCarried = data.totalPassengersCarried;
    this.vehicles.clear();
    for (const [id, value] of data.vehicles) {
      // Retire legacy intercity vehicles without touching local buses and trains.
      if ('landLink' in value && value.landLink) continue;
      this.vehicles.set(id, value);
    }
    this.signals.clear();
    for (const [id, value] of data.signals) this.signals.set(id, value);
    this.updateLaneOccupancy();
  }

  private rand(): number {
    this.spawnSeed = (this.spawnSeed * 1664525 + 1013904223) >>> 0;
    return this.spawnSeed / 4294967296;
  }

  private sampleVehiclePose(
    route: string[],
    routeIndex: number,
    activeLane: DirectedLane,
    dist: number,
    vehicleLength: number,
  ): { x: number; y: number; z: number; angle: number; pitch: number } {
    const center = sampleLaneAt(activeLane, dist);
    const halfSpan = Math.min(3.0, Math.max(0.85, vehicleLength * 0.46));

    // Sample front axle Y (advancing onto next lane if needed)
    let frontY = center.y;
    const dFront = dist + halfSpan;
    if (dFront <= activeLane.length) {
      frontY = sampleLaneAt(activeLane, dFront).y;
    } else {
      const nextId = route[routeIndex + 1];
      const nextLane = nextId ? this.laneGraph.lanes.get(nextId) : undefined;
      frontY = nextLane
        ? sampleLaneAt(nextLane, Math.min(nextLane.length, dFront - activeLane.length)).y
        : sampleLaneAt(activeLane, activeLane.length).y;
    }

    // Sample rear axle Y (stepping onto previous lane if needed)
    let rearY = center.y;
    const dRear = dist - halfSpan;
    if (dRear >= 0) {
      rearY = sampleLaneAt(activeLane, dRear).y;
    } else if (routeIndex > 0) {
      const prevId = route[routeIndex - 1];
      const prevLane = prevId ? this.laneGraph.lanes.get(prevId) : undefined;
      rearY = prevLane
        ? sampleLaneAt(prevLane, Math.max(0, prevLane.length + dRear)).y
        : sampleLaneAt(activeLane, 0).y;
    } else {
      rearY = sampleLaneAt(activeLane, 0).y;
    }

    const chordY = (frontY + rearY) * 0.5;
    const safeY = Math.max(center.y, chordY);
    const pitch = clamp(-Math.atan2(frontY - rearY, halfSpan * 2), -0.58, 0.58);
    return { x: center.x, y: safeY, z: center.z, angle: center.angle, pitch };
  }

  private findNearestMatchingLane(
    x: number,
    z: number,
    angle: number,
    isMetro: boolean,
  ): { lane: DirectedLane; dist: number; distanceSq: number } | null {
    const fwdX = Math.sin(angle);
    const fwdZ = Math.cos(angle);
    let bestAligned: { lane: DirectedLane; dist: number; distanceSq: number } | null = null;
    let bestAny: { lane: DirectedLane; dist: number; distanceSq: number } | null = null;

    for (const lane of this.laneGraph.lanes.values()) {
      if (lane.isMetro !== isMetro || lane.samples.length === 0) continue;
      for (const s of lane.samples) {
        const dx = s.x - x;
        const dz = s.z - z;
        const d2 = dx * dx + dz * dz;
        if (d2 > 6.5 * 6.5) continue;

        const dot = Math.sin(s.angle) * fwdX + Math.cos(s.angle) * fwdZ;
        if (dot > 0.15 && (!bestAligned || d2 < bestAligned.distanceSq)) {
          bestAligned = { lane, dist: s.dist, distanceSq: d2 };
        }
        if (d2 <= 4.5 * 4.5 && (!bestAny || d2 < bestAny.distanceSq)) {
          bestAny = { lane, dist: s.dist, distanceSq: d2 };
        }
      }
    }

    return bestAligned ?? bestAny;
  }

  public syncWithRoads(roads: RoadGraph, terrain?: TerrainData): void {
    this.laneGraph.rebuild(roads, terrain);
    this.rebuildSignals(roads);

    // Preserve active vehicles on surviving or newly split/upgraded lanes
    const allSegIds = Array.from(this.laneGraph.segmentMidpoints.keys());
    for (const [id, v] of this.vehicles) {
      if (v.busRouteId) continue; // Route operations validate the complete itinerary.
      let currLaneId = v.route[v.routeIndex];
      let currLane = currLaneId ? this.laneGraph.lanes.get(currLaneId) : undefined;
      let laneReplaced = false;

      if (!currLane) {
        const nearest = this.findNearestMatchingLane(
          v.x,
          v.z,
          v.angle,
          v.kind === 'metro_train',
        );
        if (!nearest) {
          this.vehicles.delete(id);
          continue;
        }
        currLane = nearest.lane;
        currLaneId = currLane.id;
        v.distOnLane = Math.max(0, Math.min(nearest.dist, Math.max(0, currLane.length - 0.01)));
        const chained =
          currLane.outgoing.length > 0 ? this.findContinuationRoute(currLane) : null;
        v.route = chained && chained.length > 0 ? [currLane.id, ...chained] : [currLane.id];
        v.routeIndex = 0;
        laneReplaced = true;
      }

      v.distOnLane = Math.max(0, Math.min(v.distOnLane, Math.max(0, currLane.length - 0.01)));
      const pose = this.sampleVehiclePose(v.route, v.routeIndex, currLane, v.distOnLane, v.length);
      if (Math.hypot(pose.x - v.prevX, pose.z - v.prevZ) > 3.5) {
        v.prevX = pose.x;
        v.prevY = pose.y;
        v.prevZ = pose.z;
        v.prevAngle = pose.angle;
        v.prevPitch = pose.pitch;
      }
      v.x = pose.x;
      v.y = pose.y;
      v.z = pose.z;
      v.angle = pose.angle;
      v.pitch = pose.pitch;

      // Emergency vehicles must always re-path toward their emergency target when roads change
      if (v.emergencyIncidentId && v.state !== 'on_scene') {
        const targetSegId =
          (v.destBuildingId && roads.segments.has(v.destBuildingId) ? v.destBuildingId : null) ??
          (v.emergencyTargetX !== undefined && v.emergencyTargetZ !== undefined
            ? roads.findSegmentNear({ x: v.emergencyTargetX, z: v.emergencyTargetZ }, 48)?.id ?? null
            : null);

        if (targetSegId) {
          const segCandidates = currLane.segmentId
            ? this.laneGraph.lanesBySegment.get(currLane.segmentId) ?? [currLane.id]
            : [currLane.id];
          let emergencyRoute: string[] | null = null;
          if (currLane.segmentId === targetSegId) {
            emergencyRoute = [currLane.id];
          } else {
            emergencyRoute = findLanePath(this.laneGraph, currLane.id, targetSegId, 900);
            if (!emergencyRoute || emergencyRoute.length === 0) {
              for (const candLaneId of segCandidates) {
                if (candLaneId === currLane.id) continue;
                const alt = findLanePath(this.laneGraph, candLaneId, targetSegId, 900);
                if (alt && alt.length > 0) {
                  emergencyRoute = alt;
                  break;
                }
              }
            }
          }

          if (emergencyRoute && emergencyRoute.length > 0) {
            const firstNewLane = this.laneGraph.lanes.get(emergencyRoute[0]);
            if (firstNewLane) {
              let nextDist = v.distOnLane;
              if (firstNewLane.id !== currLane.id && firstNewLane.samples.length > 0) {
                let bestD2 = Infinity;
                for (const s of firstNewLane.samples) {
                  const d2 = (s.x - v.x) ** 2 + (s.z - v.z) ** 2;
                  if (d2 < bestD2) {
                    bestD2 = d2;
                    nextDist = s.dist;
                  }
                }
              }
              v.route = emergencyRoute;
              v.routeIndex = 0;
              v.distOnLane = Math.max(0.2, Math.min(nextDist, Math.max(0.2, firstNewLane.length - 0.4)));
              v.destBuildingId = targetSegId;
              v.state = 'moving';
              v.speed = Math.max(v.speed, 6.5);
              v.stuckSeconds = 0;
              const updatedPose = this.sampleVehiclePose(
                v.route,
                0,
                firstNewLane,
                v.distOnLane,
                v.length,
              );
              v.x = updatedPose.x;
              v.y = updatedPose.y;
              v.z = updatedPose.z;
              v.angle = updatedPose.angle;
              v.pitch = updatedPose.pitch;
              continue;
            }
          }
        }
      }

      if (v.commuteDestination) {
        // Edits may split a commuter's destination segment. Do not turn it into a random trip.
        const target = roads.findSegmentNear(v.commuteDestination, 26, s => s.type !== 'metro_track');
        const route = target && findLanePath(this.laneGraph, currLane.id, target.id);
        const endLane = route && this.laneGraph.lanes.get(route[route.length - 1]);
        if (!route || !endLane) {
          this.vehicles.delete(id);
          continue;
        }
        v.route = route;
        v.routeIndex = 0;
        v.commuteDestination.distanceOnLane = this.nearestLaneDistance(endLane, v.commuteDestination);
        continue;
      }

      if (laneReplaced) continue;

      let firstMissing = -1;
      for (let i = v.routeIndex + 1; i < v.route.length; i++) {
        if (!this.laneGraph.lanes.has(v.route[i])) {
          firstMissing = i;
          break;
        }
      }
      if (firstMissing !== -1) {
        let rerouted: string[] | null = null;
        if (allSegIds.length > 0) {
          for (let attempt = 0; attempt < 3; attempt++) {
            const targetSeg = allSegIds[Math.floor(this.rand() * allSegIds.length)];
            if (targetSeg === currLane.segmentId && allSegIds.length > 1) continue;
            const path = findLanePath(this.laneGraph, currLane.id, targetSeg);
            if (path && path.length > 0) {
              rerouted = path;
              break;
            }
          }
        }
        if (rerouted) {
          v.route = rerouted;
          v.routeIndex = 0;
        } else {
          v.route = v.route.slice(0, firstMissing);
        }
      }
    }
    this.updateLaneOccupancy();
  }

  private updateLaneOccupancy() {
    const laneBuckets = new Map<string, Vehicle[]>();
    for (const v of this.vehicles.values()) {
      // Responders pull off the running lane while treating patients or directing traffic.
      if (v.state === 'on_scene') continue;
      const laneId = v.route[v.routeIndex];
      if (!laneId) continue;
      let list = laneBuckets.get(laneId);
      if (!list) {
        list = [];
        laneBuckets.set(laneId, list);
      }
      list.push(v);
    }

    for (const lane of this.laneGraph.lanes.values()) {
      const bucket = laneBuckets.get(lane.id);
      if (!bucket || bucket.length === 0) {
        lane.congestion = 0;
        continue;
      }
      bucket.sort((a, b) => a.distOnLane - b.distOnLane);
      let occupied = 0;
      for (const v of bucket) occupied += v.length + 1.5;
      lane.congestion = Math.min(1, occupied / Math.max(10, lane.length));
    }

    return laneBuckets;
  }

  private rebuildSignals(roads: RoadGraph): void {
    const prevStates = new Map<string, { activePhase: number; timer: number; isYellow: boolean }>();
    for (const [nodeId, sig] of this.signals) {
      prevStates.set(nodeId, {
        activePhase: sig.activePhase,
        timer: sig.timer,
        isYellow: sig.isYellow,
      });
    }
    this.signals.clear();

    for (const [nodeId, node] of roads.nodes) {
      const connected = roads.getConnectedSegments(nodeId);
      if (connected.length < 3 || node.signalMode === 'off') continue;
      if (connected.some((s) => s.type === 'metro_track')) continue;

      // Collect outgoing radial angles from node for each connected segment
      const arms: Array<{ segmentId: string; angle: number }> = [];
      for (const seg of connected) {
        // An exit-only arm has no approaching traffic to release.
        if (seg.oneWay === (seg.startNodeId === nodeId ? 1 : -1)) continue;
        const otherId = seg.startNodeId === nodeId ? seg.endNodeId : seg.startNodeId;
        const other = roads.nodes.get(otherId);
        if (!other) continue;
        arms.push({
          segmentId: seg.id,
          angle: Math.atan2(other.z - node.z, other.x - node.x),
        });
      }
      arms.sort((a, b) => a.angle - b.angle);

      // Pair opposite arms (145 deg to 215 deg apart) into shared phases
      const used = new Set<number>();
      const phases: string[][] = [];
      for (let i = 0; i < arms.length; i++) {
        if (used.has(i)) continue;
        used.add(i);
        const phase = [arms[i].segmentId];
        let bestMate = -1;
        let bestDiff = Infinity;
        for (let j = i + 1; j < arms.length; j++) {
          if (used.has(j)) continue;
          let diff = Math.abs(arms[j].angle - arms[i].angle);
          if (diff > Math.PI) diff = Math.PI * 2 - diff;
          const errFromOpposite = Math.abs(diff - Math.PI);
          if (errFromOpposite < 0.62 && errFromOpposite < bestDiff) {
            bestDiff = errFromOpposite;
            bestMate = j;
          }
        }
        if (bestMate !== -1) {
          used.add(bestMate);
          phase.push(arms[bestMate].segmentId);
        }
        phases.push(phase);
      }

      if (phases.length < 2) continue;

      // Determine stop-line pole visual positions on the outer sidewalk from outermost incoming lane
      const armPositions: SignalArmVisual[] = [];
      const outerIncomingBySeg = new Map<string, DirectedLane>();
      for (const lane of this.laneGraph.lanes.values()) {
        if (lane.kind !== 'segment' || lane.toNodeId !== nodeId || !lane.segmentId) continue;
        const prevLane = outerIncomingBySeg.get(lane.segmentId);
        if (!prevLane || (lane.laneIndex ?? 0) > (prevLane.laneIndex ?? 0)) {
          outerIncomingBySeg.set(lane.segmentId, lane);
        }
      }

      const isPoleInOtherRoad = (px: number, pz: number, ownSegId: string): boolean => {
        for (const [otherNodeId, otherNode] of roads.nodes) {
          const conn = roads.getConnectedSegments(otherNodeId);
          if (conn.length < 3) continue;
          let maxHalf = 0;
          for (const s of conn) {
            if (s.type === 'metro_track' || s.type === 'road_tunnel' || s.type === 'road_mountain_tunnel') continue;
            maxHalf = Math.max(maxHalf, ROAD_SPECS[s.type].totalWidth * 0.5);
          }
          if (maxHalf <= 0) continue;
          const r = otherNodeId === nodeId ? maxHalf * 1.35 : maxHalf * 1.45;
          const dx = px - otherNode.x;
          const dz = pz - otherNode.z;
          if (dx * dx + dz * dz < r * r) return true;
        }
        for (const other of roads.segments.values()) {
          if (other.type === 'metro_track' || other.type === 'road_tunnel' || other.type === 'road_mountain_tunnel') {
            continue;
          }
          const clear =
            other.id === ownSegId
              ? ROAD_SPECS[other.type].asphaltWidth * 0.5 + 0.15
              : ROAD_SPECS[other.type].asphaltWidth * 0.5 + 0.45;
          const curve = roads.getSegmentCurve(other);
          const minX = Math.min(curve.p0.x, curve.p1.x, curve.p2.x) - clear;
          const maxX = Math.max(curve.p0.x, curve.p1.x, curve.p2.x) + clear;
          const minZ = Math.min(curve.p0.z, curve.p1.z, curve.p2.z) - clear;
          const maxZ = Math.max(curve.p0.z, curve.p1.z, curve.p2.z) + clear;
          if (px < minX || px > maxX || pz < minZ || pz > maxZ) continue;
          const hit = closestPointOnQuadBezier(curve.p0, curve.p1, curve.p2, { x: px, z: pz }, 10);
          if (hit.distSq < clear * clear) return true;
        }
        return false;
      };

      for (const [segId, lane] of outerIncomingBySeg) {
        const endSample = lane.samples[lane.samples.length - 1];
        if (!endSample) continue;
        const seg = roads.segments.get(segId);
        const segType = seg ? seg.type : 'road_2lane';
        const spec = ROAD_SPECS[segType];
        const outerOffset =
          segType === 'road_4lane'
            ? 3.45
            : segType === 'road_elevated'
              ? 3.1
              : segType === 'road_bridge'
                ? 2.85
                : segType === 'road_tunnel' || segType === 'road_mountain_tunnel'
                  ? 1.45
                  : 1.25;
        const sidewalkCenter = spec.asphaltWidth * 0.5 + spec.sidewalkWidth * 0.55;
        const extraOutward = Math.max(0.95, sidewalkCenter - outerOffset);

        let placedX: number | null = null;
        let placedY = endSample.y;
        let placedZ: number | null = null;
        let placedAngle = endSample.angle;
        for (const backDist of [1.15, 2.6, 4.2, 6.0]) {
          // Sample along the actual lane curve so curved approaches stay on the outer sidewalk
          const sample =
            lane.length > backDist + 0.5
              ? sampleLaneAt(lane, Math.max(0, lane.length - backDist))
              : endSample;
          const srx = -Math.cos(sample.angle);
          const srz = Math.sin(sample.angle);
          const cx = sample.x + srx * extraOutward;
          const cz = sample.z + srz * extraOutward;
          if (!isPoleInOtherRoad(cx, cz, segId)) {
            placedX = cx;
            placedY = sample.y;
            placedZ = cz;
            placedAngle = sample.angle;
            break;
          }
        }
        if (placedX === null || placedZ === null) continue;

        armPositions.push({
          segmentId: segId,
          x: placedX,
          y: placedY,
          z: placedZ,
          angle: placedAngle,
        });
      }

      const prev = prevStates.get(nodeId);
      const activePhase = prev ? prev.activePhase % phases.length : 0;

      this.signals.set(nodeId, {
        nodeId,
        phases,
        activePhase,
        timer: prev ? prev.timer : 0,
        greenDuration: node.signalMode === 'fixed' ? (node.greenSeconds ?? 8) : 8,
        yellowDuration: 1.6,
        isYellow: prev ? prev.isYellow : false,
        armPositions,
      });
    }
  }

  public getSignalState(nodeId: string, segmentId: string): 'green' | 'yellow' | 'red' {
    const sig = this.signals.get(nodeId);
    if (!sig) return 'green';
    const currentArms = sig.phases[sig.activePhase] ?? [];
    if (!currentArms.includes(segmentId)) return 'red';
    return sig.isYellow ? 'yellow' : 'green';
  }

  public tick(
    dt: number,
    tickCount: number,
    roads: RoadGraph,
    zones: ZoneSystem,
    services?: ServiceSystem,
    terrain?: TerrainData,
    floodedSegments?: ReadonlyMap<string, { depth: number; reason: string }>,
    accidentSegments?: ReadonlySet<string>,
    policeDirectedSegments?: ReadonlySet<string>,
    flow?: CommuteFlow,
    busRoutes: readonly BusRoute[] = [],
    incidentSites?: Iterable<IncidentSite>,
    basculeBlockedSegments?: ReadonlySet<string>,
  ): void {
    if (this.laneGraph.builtRoadVersion !== roads.version) {
      this.syncWithRoads(roads, terrain);
    }

    const blockedSet = new Set<string>();
    if (floodedSegments) {
      for (const segId of floodedSegments.keys()) {
        blockedSet.add(segId);
      }
    }

    // 1) Update intersection signal timers (with actuated green demand yield)
    const waitingAtNodeSeg = new Map<string, Map<string, number>>();
    for (const v of this.vehicles.values()) {
      const laneId = v.route[v.routeIndex];
      const lane = laneId ? this.laneGraph.lanes.get(laneId) : undefined;
      if (!lane || lane.kind !== 'segment' || !lane.toNodeId || !lane.segmentId) continue;
      if (lane.length - v.distOnLane > 24) continue;
      let segCounts = waitingAtNodeSeg.get(lane.toNodeId);
      if (!segCounts) {
        segCounts = new Map<string, number>();
        waitingAtNodeSeg.set(lane.toNodeId, segCounts);
      }
      segCounts.set(lane.segmentId, (segCounts.get(lane.segmentId) ?? 0) + 1);
    }

    for (const sig of this.signals.values()) {
      if (!sig.isYellow && sig.timer >= 2.2 && sig.phases.length > 1 &&
          roads.nodes.get(sig.nodeId)?.signalMode !== 'fixed') {
        const segCounts = waitingAtNodeSeg.get(sig.nodeId);
        if (segCounts) {
          let activeDemand = 0;
          let otherDemand = false;
          for (let p = 0; p < sig.phases.length; p++) {
            let phaseCnt = 0;
            for (const segId of sig.phases[p]) {
              phaseCnt += segCounts.get(segId) ?? 0;
            }
            if (p === sig.activePhase) activeDemand += phaseCnt;
            else if (phaseCnt > 0) otherDemand = true;
          }
          if (activeDemand === 0 && otherDemand) {
            sig.timer = sig.greenDuration;
          }
        }
      }

      sig.timer += dt;
      if (!sig.isYellow && sig.timer >= sig.greenDuration) {
        sig.timer = 0;
        sig.isYellow = true;
      } else if (sig.isYellow && sig.timer >= sig.yellowDuration) {
        sig.timer = 0;
        sig.isYellow = false;
        sig.activePhase = (sig.activePhase + 1) % sig.phases.length;
      }
    }

    // 2) Spawn citizen, freight, public transit, dome event & civic service patrol trips periodically
    if (this.commutePeriod !== (flow?.period ?? 'offpeak')) {
      this.commutePeriod = flow?.period ?? 'offpeak';
      for (const key of this.departures.keys()) if (!key.startsWith('transfer:')) this.departures.delete(key);
    }
    this.routing.update(this.laneGraph, accidentSegments, policeDirectedSegments);
    if (tickCount % 10 === 0) {
      this.daily.totals.diverted += this.routing.divert(this.laneGraph, this.vehicles.values(), blockedSet, tickCount);
    }
    const customBuses = busRoutes.length > 0;
    if (customBuses || this.buses.countdown.size || flow?.hasMetro ||
        (flow?.hasMetro === undefined && flow?.pairs.some(p => p.metro))) {
      this.buses.tick(dt, busRoutes, services, this.laneGraph, this.vehicles, blockedSet,
        () => `v_${this.nextVehicleSeq++}`, this.departures, flow);
    }
    if (tickCount % 5 === 0) {
      // Trains run on their own tracks and do not use road capacity.
      let capacity = this.roadVehicleCapacity();
      for (const v of this.vehicles.values()) if (v.kind === 'metro_train') capacity++;
      this.activities.dispatch(this.daily.day, this.daily.minute, this.vehicles, capacity,
        (trip, activity) => this.spawnLeg(trip, undefined, false, zones, services, blockedSet, undefined, activity));
      if (this.vehicles.size < capacity) {
        this.daily.dispatch(zones, (from, to, driver) =>
          this.spawnLeg({ from, to, riders: 1 }, 'evening', false, zones, services, blockedSet, driver) > 0, services);
      }
      if (flow && flow.period !== 'offpeak' && flow.intensity > 0 && flow.pairs.length) {
        this.spawnCommutes(flow, zones, services, blockedSet, capacity, customBuses);
      }
      // Keep some road space free even before rush hour. Never evict existing traffic.
      this.spawnTrips(zones, services, blockedSet, flow ? Math.ceil(capacity * 0.65) : capacity, !!flow);
    }
    if (services && tickCount % 12 === 0) {
      this.spawnDomeEventTrips(services, blockedSet);
    }
    if (services && tickCount % 10 === 0) {
      // Background parking turnover must leave room for scheduled deliveries and school runs.
      const limit = flow ? Math.min(145, Math.ceil(this.roadVehicleCapacity() * 0.75)) : 145;
      this.spawnParkingTrips(services, blockedSet, limit);
    }
    if (services && tickCount % 18 === 0) {
      this.spawnServicePatrols(zones, services, blockedSet);
    }
    if (!customBuses && services && tickCount % 14 === 0 && (!flow || flow.period === 'offpeak')) {
      const limit = flow ? Math.floor(this.roadVehicleCapacity() * 0.8) : Infinity;
      this.spawnBuses(zones, services, blockedSet, limit);
    }


    // 3) Bucket vehicles by current lane, sorted ascending by distOnLane
    const laneBuckets = this.updateLaneOccupancy();
    const slowZones = accidentSegments?.size
      ? accidentZones(this.laneGraph, accidentSegments, policeDirectedSegments, incidentSites)
      : undefined;

    // 4) IDM-lite vehicle integration
    for (const v of this.vehicles.values()) {
      v.accidentSegmentId = undefined;
      // Smooth drive-in / drive-out maneuver for parking lots & parking garages
      if (v.parkingManeuver) {
        const m = v.parkingManeuver;
        v.prevX = v.x;
        v.prevY = v.y;
        v.prevZ = v.z;
        v.prevAngle = v.angle;
        v.prevPitch = v.pitch;
        v.ageSeconds += dt;
        m.progress = Math.min(1, m.progress + dt / Math.max(0.2, m.duration));
        const t = m.progress;
        const u = 1 - t;
        const nx = u * u * m.p0.x + 2 * u * t * m.p1.x + t * t * m.p2.x;
        const ny = u * u * m.p0.y + 2 * u * t * m.p1.y + t * t * m.p2.y;
        const nz = u * u * m.p0.z + 2 * u * t * m.p1.z + t * t * m.p2.z;
        const tx = 2 * u * (m.p1.x - m.p0.x) + 2 * t * (m.p2.x - m.p1.x);
        const tz = 2 * u * (m.p1.z - m.p0.z) + 2 * t * (m.p2.z - m.p1.z);
        v.x = nx;
        v.y = ny;
        v.z = nz;
        if (Math.hypot(tx, tz) > 0.01) {
          v.angle = Math.atan2(tx, tz);
        }
        v.pitch = 0;
        v.speed = 4.2;
        v.state = 'moving';

        if (m.progress >= 1) {
          if (m.mode === 'returning') {
            this.completedTrips++;
            this.vehicles.delete(v.id);
          } else if (m.mode === 'entering') {
            const svc = services?.buildings.get(m.serviceId);
            if (svc && (svc.type === 'parking_lot' || svc.type === 'parking_garage')) {
              if (!svc.parkedCars) svc.parkedCars = [];
              const slots = getParkingSlotsForService(svc.type);
              const taken = new Set(svc.parkedCars.map((c) => c.slotIndex));
              let chosenSlot = m.slotIndex;
              if (taken.has(chosenSlot)) {
                const free = slots.find((s) => !taken.has(s.index));
                chosenSlot = free ? free.index : -1;
              }
              if (chosenSlot >= 0) {
                const parkKind: 'sedan' | 'hatchback' | 'suv' | 'taxi' =
                  v.kind === 'hatchback' || v.kind === 'suv' || v.kind === 'taxi'
                    ? v.kind
                    : 'sedan';
                svc.parkedCars.push({
                  slotIndex: chosenSlot,
                  kind: parkKind,
                  colorIndex: v.colorIndex,
                });
                if (v.commutePeriod) {
                  this.daily.arrive(v, svc, chosenSlot);
                  this.totalPassengersCarried += v.passengers;
                }
                svc.parkingServed = (svc.parkingServed ?? 0) + 1;
              }
            }
            this.completedTrips += 1;
            this.vehicles.delete(v.id);
          } else {
            // Finished pulling out onto road: seamlessly resume road driving
            v.parkingManeuver = undefined;
            v.speed = 5.0;
            v.state = 'moving';
          }
        }
        continue;
      }

      if (v.busTrip && v.busTrip.dwell > 0) {
        v.prevX = v.x;
        v.prevY = v.y;
        v.prevZ = v.z;
        v.prevAngle = v.angle;
        v.prevPitch = v.pitch;
        v.ageSeconds += dt;
        continue;
      }
      const currLaneId = v.route[v.routeIndex];
      const currLane = currLaneId ? this.laneGraph.lanes.get(currLaneId) : undefined;
      if (!currLane) {
        this.vehicles.delete(v.id);
        continue;
      }

      if (v.returnStationId) {
        const station = services?.buildings.get(v.returnStationId);
        if (!station || v.emergencyIncidentId) {
          v.returnStationId = undefined;
          v.commuteDestination = undefined;
        } else if (v.routeIndex === v.route.length - 1 && v.commuteDestination &&
            v.distOnLane + 3 >= v.commuteDestination.distanceOnLane) {
          v.parkingManeuver = {
            mode: 'returning', serviceId: station.id, slotIndex: -1, progress: 0,
            duration: Math.max(1, Math.hypot(v.x - station.x, v.z - station.z) / 6),
            p0: { x: v.x, y: v.y, z: v.z },
            p1: { x: (v.x + station.x) / 2, y: v.y, z: (v.z + station.z) / 2 },
            p2: { x: station.x, y: station.y + 0.15, z: station.z },
          };
          continue;
        }
      }
      // Check if a car heading to a parking lot/garage has reached its entrance on the road
      if (v.parkingTargetId && services) {
        const parkSvc = services.buildings.get(v.parkingTargetId);
        if (!parkSvc) {
          v.parkingTargetId = undefined;
          if (!v.commutePeriod) v.commuteDestination = undefined;
        }
        if (
          parkSvc &&
          (parkSvc.type === 'parking_lot' || parkSvc.type === 'parking_garage') &&
          currLane.segmentId === parkSvc.nearestSegmentId
        ) {
          const entrance = getParkingEntranceWorld(parkSvc);
          if (Math.hypot(v.x - entrance.x, v.z - entrance.z) <= 13.5 ||
              (v.routeIndex === v.route.length - 1 &&
               v.distOnLane + 3 >= (v.commuteDestination?.distanceOnLane ?? Infinity))) {
            const slots = getParkingSlotsForService(parkSvc.type);
            const taken = new Set((parkSvc.parkedCars ?? []).map((c) => c.slotIndex));
            for (const other of this.vehicles.values()) {
              if (other.parkingManeuver?.serviceId === parkSvc.id) taken.add(other.parkingManeuver.slotIndex);
            }
            const freeSlot = slots.find((s) => !taken.has(s.index));
            if (freeSlot) {
              const targetPt =
                parkSvc.type === 'parking_lot'
                  ? parkingLocalToWorld(parkSvc, freeSlot.x, freeSlot.y, freeSlot.z)
                  : parkingLocalToWorld(parkSvc, 0, 0.35, 1.2);
              v.parkingTargetId = undefined;
              v.parkingManeuver = {
                mode: 'entering',
                serviceId: parkSvc.id,
                slotIndex: freeSlot.index,
                progress: 0,
                duration: 1.5,
                p0: { x: v.x, y: v.y, z: v.z },
                p1: entrance,
                p2: targetPt,
              };
              continue;
            } else {
              v.parkingTargetId = undefined;
            }
          }
        }
      }

      v.prevX = v.x;
      v.prevY = v.y;
      v.prevZ = v.z;
      v.prevAngle = v.angle;
      v.prevPitch = v.pitch;

      const bucket = laneBuckets.get(currLane.id) ?? [];
      const idxInBucket = bucket.indexOf(v);

      const isEmergency = Boolean(v.emergencyIncidentId);
      if (isEmergency && v.state === 'on_scene') {
        v.speed = 0;
        v.ageSeconds += dt;
        continue;
      }

      if (!isEmergency && currLane.segmentId && blockedSet.has(currLane.segmentId)) {
        v.speed = Math.max(0, v.speed - 16 * dt);
        v.state = 'flood_blocked';
        v.ageSeconds += dt;
        continue;
      }

      let gap = 60;
      let leadSpeed = currLane.speedLimit;
      let blockedBySignal = false;
      let blockedByFlood = false;
      let queuedAtSignal = false;
      let queueSource: string | undefined;

      // Earlier vehicles may already have entered the next lane this tick.
      const leader = idxInBucket >= 0 ? bucket[idxInBucket + 1] : undefined;
      const ahead = leader?.route[leader.routeIndex] === currLane.id ? leader : undefined;
      if (ahead) {
        gap = ahead.distOnLane - ahead.length * 0.5 - (v.distOnLane + v.length * 0.5);
        leadSpeed = ahead.speed;
        if (gap < 8 && leadSpeed < 2) queueSource = ahead.accidentSegmentId;
        if (ahead.state === 'waiting_signal' && gap < 6.0) {
          queuedAtSignal = true;
        }
      } else {
        // Scan upcoming lanes (including short intersection connectors) up to 24m ahead
        let accumDist = currLane.length - v.distOnLane;
        for (let step = 1; step <= 2 && accumDist < 24; step += 1) {
          const lookLaneId = v.route[v.routeIndex + step];
          if (!lookLaneId) break;
          const firstAhead = laneBuckets.get(lookLaneId)?.find(car => car.route[car.routeIndex] === lookLaneId);
          if (firstAhead) {
            const candidateGap =
              accumDist + firstAhead.distOnLane - firstAhead.length * 0.5 - v.length * 0.5;
            if (candidateGap < gap) {
              gap = candidateGap;
              leadSpeed = firstAhead.speed;
              if (candidateGap < 8 && leadSpeed < 2) queueSource = firstAhead.accidentSegmentId;
              if (firstAhead.state === 'waiting_signal' && candidateGap < 6.0) {
                queuedAtSignal = true;
              }
            }
            break;
          }
          const lookLane = this.laneGraph.lanes.get(lookLaneId);
          if (!lookLane) break;
          accumDist += lookLane.length;
        }
      }

      // Flood barrier ahead: do not enter flooded roads or flooded underground tunnels
      if (!isEmergency) {
        const remainingOnCurr = currLane.length - v.distOnLane;
        const nextLaneId = v.route[v.routeIndex + 1];
        const nextLane = nextLaneId ? this.laneGraph.lanes.get(nextLaneId) : undefined;
        const lookAheadId = v.route[v.routeIndex + 2];
        const lookAheadLane = lookAheadId ? this.laneGraph.lanes.get(lookAheadId) : undefined;
        const nextBlocked = Boolean(
          (nextLane?.segmentId && blockedSet.has(nextLane.segmentId)) ||
            (lookAheadLane?.segmentId &&
              nextLane?.kind === 'connector' &&
              blockedSet.has(lookAheadLane.segmentId)),
        );
        if (nextBlocked && remainingOnCurr < 18) {
          const stopGap = remainingOnCurr - v.length * 0.5 - 1.0;
          if (stopGap < gap) {
            gap = stopGap;
            leadSpeed = 0;
            blockedByFlood = true;
          }
        }
      }

      // Bascule drawbridge barrier: stop vehicles before the movable span while clearing/open/closing
      let basculeHardLimit: number | null = null;
      if (!currLane.isMetro && basculeBlockedSegments && basculeBlockedSegments.size > 0) {
        if (currLane.segmentId && basculeBlockedSegments.has(currLane.segmentId)) {
          const gatePos = currLane.length * 0.18;
          if (v.distOnLane < gatePos) {
            const stopGap = gatePos - v.distOnLane - v.length * 0.5 - 0.7;
            if (stopGap < gap) {
              gap = stopGap;
              leadSpeed = 0;
              blockedBySignal = true;
              queuedAtSignal = true;
            }
            basculeHardLimit = Math.max(0, gatePos - v.length * 0.5 - 0.4);
          }
        } else {
          const remainingOnCurr = currLane.length - v.distOnLane;
          const nextLaneId = v.route[v.routeIndex + 1];
          const nextLane = nextLaneId ? this.laneGraph.lanes.get(nextLaneId) : undefined;
          const lookAheadId = v.route[v.routeIndex + 2];
          const lookAheadLane = lookAheadId ? this.laneGraph.lanes.get(lookAheadId) : undefined;
          const nextIsBascule = Boolean(
            (nextLane?.segmentId && basculeBlockedSegments.has(nextLane.segmentId)) ||
              (lookAheadLane?.segmentId &&
                nextLane?.kind === 'connector' &&
                basculeBlockedSegments.has(lookAheadLane.segmentId)),
          );
          if (nextIsBascule && remainingOnCurr < 22) {
            const stopGap = remainingOnCurr - v.length * 0.5 - 1.0;
            if (stopGap < gap) {
              gap = stopGap;
              leadSpeed = 0;
              blockedBySignal = true;
              queuedAtSignal = true;
            }
            basculeHardLimit = Math.max(0, currLane.length - v.length * 0.5 - 0.6);
          }
        }
      }

      // Traffic signal check only when approaching an intersection on a segment lane
      if (!isEmergency && currLane.kind === 'segment' && currLane.toNodeId && currLane.segmentId) {
        const sigState = this.getSignalState(currLane.toNodeId, currLane.segmentId);
        if (sigState !== 'green') {
          const distToStop = currLane.length - v.distOnLane;
          if (sigState === 'red' || distToStop > 3.2) {
            const stopGap = distToStop - v.length * 0.5 - 0.6;
            if (stopGap < gap) {
              gap = stopGap;
              leadSpeed = 0;
              blockedBySignal = true;
              queuedAtSignal = true;
            }
          }
        }
      }

      // Anti-spillback: do not block the box if exit segment immediately beyond intersection is jammed
      if (currLane.kind === 'segment' && !blockedBySignal && v.stuckSeconds < 6) {
        const remainingOnCurr = currLane.length - v.distOnLane;
        const nextConnectorId = v.route[v.routeIndex + 1];
        const exitLaneId = v.route[v.routeIndex + 2];
        if (nextConnectorId && exitLaneId && remainingOnCurr < 10) {
          const firstExit = laneBuckets.get(exitLaneId)?.find(car => car.route[car.routeIndex] === exitLaneId);
          if (firstExit) {
            const crashQueue = firstExit.accidentSegmentId && accidentSegments?.has(firstExit.accidentSegmentId);
            const spaceNeeded = crashQueue ? firstExit.length / 2 + v.length + 2 : 6.5;
            if (firstExit.speed < (crashQueue ? 2 : 0.8) && firstExit.distOnLane < spaceNeeded) {
              const stopGap = remainingOnCurr - v.length * 0.5 - 0.8;
              if (stopGap < gap) {
                gap = stopGap;
                leadSpeed = 0;
                if (crashQueue) queueSource = firstExit.accidentSegmentId;
              }
            }
          }
        }
      }

      // Cross-lane 2D oriented bounding box (OBB) intersection & merge proximity yielding
      let hardCrossBlock = false;
      if (!currLane.isMetro) {
        const fwdX = Math.sin(v.angle);
        const fwdZ = Math.cos(v.angle);
        const rightX = -fwdZ;
        const rightZ = fwdX;
        const vHalfW = v.kind === 'bus' || v.kind === 'truck' || v.kind === 'fire_truck' || v.kind === 'garbage_truck' ? 1.15 : 0.98;
        const scanRange = Math.max(12.0, v.speed * 1.35 + 4.5);
        const scanRangeSq = scanRange * scanRange;
        for (const other of this.vehicles.values()) {
          if (other.id === v.id || other.state === 'on_scene') continue;
          const dx = other.x - v.x;
          const dz = other.z - v.z;
          const d2 = dx * dx + dz * dz;
          if (d2 > scanRangeSq) continue;
          if (Math.abs(v.y - other.y) > 2.2) continue;

          const fwdProj = dx * fwdX + dz * fwdZ;
          if (fwdProj <= -0.35) continue;

          const otherLaneId = other.route[other.routeIndex];
          if (otherLaneId === currLane.id) continue;

          const otherLane = otherLaneId ? this.laneGraph.lanes.get(otherLaneId) : undefined;
          const otherFwdX = Math.sin(other.angle);
          const otherFwdZ = Math.cos(other.angle);
          const dotHeading = otherFwdX * fwdX + otherFwdZ * fwdZ;
          // Skip opposite-direction lanes on the same straight segment (separated by centerline)
          if (currLane.segmentId && otherLane?.segmentId === currLane.segmentId && dotHeading < -0.35) {
            continue;
          }
          // A vehicle stopped at a red light or flood barrier on another approach should not block an exiting vehicle
          if (
            (other.state === 'waiting_signal' || other.state === 'flood_blocked') &&
            otherLane?.kind === 'segment' &&
            currLane.kind === 'connector'
          ) {
            continue;
          }
          if (currLane.kind === 'segment' && otherLane?.kind === 'segment' && dotHeading < -0.35) {
            continue;
          }

          // Project other vehicle's oriented half-length and half-width onto our local axes
          const otherHalfL = other.length * 0.5;
          const otherHalfW =
            other.kind === 'bus' || other.kind === 'truck' || other.kind === 'fire_truck' || other.kind === 'garbage_truck'
              ? 1.15
              : 0.98;
          const otherLatExtent =
            Math.abs(otherFwdX * rightX + otherFwdZ * rightZ) * otherHalfL +
            Math.abs(-otherFwdZ * rightX + otherFwdX * rightZ) * otherHalfW;
          const otherFwdExtent =
            Math.abs(otherFwdX * fwdX + otherFwdZ * fwdZ) * otherHalfL +
            Math.abs(-otherFwdZ * fwdX + otherFwdX * fwdZ) * otherHalfW;

          const latProj = Math.abs(dx * rightX + dz * rightZ);
          if (latProj > vHalfW + otherLatExtent + 0.15) continue;

          const minCenters = v.length * 0.5 + otherFwdExtent + 0.85;
          const crossGap = fwdProj - minCenters;

          // Deterministic deadlock tie-breaker ONLY when both vehicles are stopped and not already overlapping
          if (
            crossGap > -0.35 &&
            v.speed < 0.6 &&
            other.speed < 0.6 &&
            v.stuckSeconds >= 3.5 &&
            v.id < other.id
          ) {
            continue;
          }

          if (crossGap <= 0.05) {
            hardCrossBlock = true;
          }
          if (crossGap < gap) {
            gap = Math.max(0.02, crossGap);
            leadSpeed = Math.min(leadSpeed, Math.max(0, other.speed * 0.4));
          }
        }
      }

      const busLeg = v.busTrip?.legs[v.busTrip.index - 1];
      const busStopDistance = busLeg && v.routeIndex === v.route.length - 1
        ? Math.max(0, busLeg.end - v.distOnLane) : Infinity;
      const speedLimit = Math.min(v.maxSpeed, currLane.speedLimit, Math.max(1, Math.sqrt(12 * busStopDistance)));
      let v0 = speedLimit;
      if (slowZones && !isEmergency && !currLane.isMetro) {
        const approach = accidentApproach(slowZones, this.laneGraph, v.route, v.routeIndex, v.distOnLane, v0);
        v0 = approach.speedLimit;
        v.accidentSegmentId = !blockedBySignal && !blockedByFlood && queueSource && accidentSegments?.has(queueSource)
          ? queueSource : approach.segmentId;
      }
      const maxAccel = 4.6;
      const comfortDecel = 7.5;
      const deltaV = v.speed - leadSpeed;
      const sStar =
        2.0 +
        v.speed * 0.72 +
        (v.speed * deltaV) / (2 * Math.sqrt(maxAccel * comfortDecel));
      const desiredTerm = Math.pow(v.speed / Math.max(1, v0), 4);
      const interactionTerm = Math.pow(Math.max(0, sStar) / Math.max(0.3, gap), 2);
      const accel = clamp(maxAccel * (1 - desiredTerm - interactionTerm), -11, maxAccel);

      // A new incident can appear beside a moving vehicle. Relax toward its
      // target speed within the braking limit rather than stopping in one tick.
      if (hardCrossBlock) {
        v.speed = Math.max(0, v.speed - 16 * dt);
      } else {
        v.speed = clamp(v.speed + accel * dt, 0, speedLimit);
      }
      v.distOnLane += hardCrossBlock ? 0 : v.speed * dt;
      if (basculeHardLimit !== null && v.distOnLane > basculeHardLimit) {
        v.distOnLane = basculeHardLimit;
        v.speed = 0;
      }
      v.ageSeconds += dt;

      // Hard physical bumper clamp against lead vehicle on the same lane (prevents telescoping)
      if (ahead) {
        const maxDist = ahead.distOnLane - (ahead.length * 0.5 + v.length * 0.5 + 0.85);
        if (v.distOnLane > maxDist) {
          v.distOnLane = Math.max(0, Math.min(v.distOnLane, maxDist));
          v.speed = Math.min(v.speed, ahead.speed * 0.9);
        }
      } else {
        const remainingOnCurr = currLane.length - v.distOnLane;
        const nextLaneId = v.route[v.routeIndex + 1];
        if (remainingOnCurr < 0 && nextLaneId) {
          const firstAhead = laneBuckets.get(nextLaneId)?.find(car => car.route[car.routeIndex] === nextLaneId);
          if (firstAhead) {
            const enterDist = -remainingOnCurr;
            const maxEnter = firstAhead.distOnLane - (firstAhead.length * 0.5 + v.length * 0.5 + 0.85);
            if (enterDist > maxEnter) {
              v.distOnLane = Math.max(0, Math.min(v.distOnLane, currLane.length + maxEnter));
              v.speed = Math.min(v.speed, firstAhead.speed * 0.9);
            }
          }
        }
      }

      // A long commute can legitimately queue. Only age out trips whose
      // original buildings have both disappeared.
      const orphanedTrip =
        v.ageSeconds >= 180 && v.stuckSeconds >= 4.5 &&
        v.originBuildingId.startsWith('b') && v.destBuildingId.startsWith('b') &&
        !zones.buildings.has(v.originBuildingId) && !zones.buildings.has(v.destBuildingId);
      if (blockedBySignal || v.accidentSegmentId) {
        v.stuckSeconds = 0;
      } else if (v.speed < 0.6) {
        v.stuckSeconds += dt;
      } else if (v.speed >= 2.2) {
        v.stuckSeconds = Math.max(0, v.stuckSeconds - dt * 1.8);
      }
      void queuedAtSignal;

      if (
        !isEmergency &&
        (orphanedTrip || (!blockedBySignal && v.stuckSeconds >= 24))
      ) {
        this.vehicles.delete(v.id);
        continue;
      }

      if (blockedByFlood && v.speed < 0.8) {
        v.state = 'flood_blocked';
      } else if (blockedBySignal && v.speed < 0.8) {
        v.state = 'waiting_signal';
      } else if (v.speed < 1.5) {
        v.state = 'queued';
      } else {
        v.state = 'moving';
      }

      // Advance across lane transitions
      let activeLane: DirectedLane = currLane;
      let finished = false;
      let lastOvershoot = 0;
      while (v.distOnLane >= activeLane.length) {
        const overshoot = v.distOnLane - activeLane.length;
        v.routeIndex += 1;
        if (v.routeIndex >= v.route.length) {
          lastOvershoot = overshoot;
          finished = true;
          break;
        }
        const nextLane = this.laneGraph.lanes.get(v.route[v.routeIndex]);
        if (!nextLane) {
          lastOvershoot = overshoot;
          finished = true;
          break;
        }
        activeLane = nextLane;
        v.distOnLane = overshoot;
      }

      if (v.busTrip && busLeg && (finished ||
          (v.routeIndex === v.route.length - 1 && v.distOnLane >= busLeg.end))) {
        this.totalPassengersCarried += arriveAtStop(v, this.laneGraph, this.departures, flow);
        if (v.busTrip.index === v.busTrip.legs.length) this.completedTrips += 1;
        continue;
      }
      if (v.commuteDestination && v.routeIndex === v.route.length - 1 &&
          v.distOnLane >= v.commuteDestination.distanceOnLane) {
        finished = true;
      }
      if (finished) {
        if (v.emergencyIncidentId) {
          v.routeIndex = Math.max(0, v.route.length - 1);
          v.distOnLane = Math.max(0, activeLane.length - 0.5);
          v.speed = 0;
          const pose = this.sampleVehiclePose(v.route, v.routeIndex, activeLane, v.distOnLane, v.length);
          v.x = pose.x;
          v.y = pose.y;
          v.z = pose.z;
          v.angle = pose.angle;
          v.pitch = pose.pitch;
          const distToTarget =
            v.emergencyTargetX !== undefined && v.emergencyTargetZ !== undefined
              ? Math.hypot(pose.x - v.emergencyTargetX, pose.z - v.emergencyTargetZ)
              : 0;
          // Only mark on_scene when actually near the destination; otherwise wait for road connection/reroute
          v.state = distToTarget <= 22 ? 'on_scene' : 'queued';
          continue;
        }
        this.completedTrips += 1;
        this.totalPassengersCarried += v.passengers;
        if (v.activity || v.commutePeriod) {
          if (v.activity) this.activities.arrive(v);
          else this.daily.arrive(v);
          this.vehicles.delete(v.id);
          continue;
        }
        let chained = false;
        if (activeLane.outgoing.length > 0) {
          const chainedRoute = this.findContinuationRoute(activeLane, blockedSet);
          if (chainedRoute && chainedRoute.length > 0) {
            const firstNext = this.laneGraph.lanes.get(chainedRoute[0]);
            if (firstNext) {
              v.route = chainedRoute;
              v.routeIndex = 0;
              v.distOnLane = Math.min(lastOvershoot, firstNext.length * 0.5);
              v.ageSeconds = Math.max(1, Math.min(v.ageSeconds, 1));
              if (v.kind === 'taxi') {
                v.passengers = 1 + Math.floor(this.rand() * v.capacity);
              } else if (v.kind === 'bus') {
                v.passengers = 6 + Math.floor(this.rand() * Math.max(1, v.capacity - 5));
              }
              activeLane = firstNext;
              chained = true;
            }
          }
        }
        if (!chained) {
          this.vehicles.delete(v.id);
          continue;
        }
      }

      const pose = this.sampleVehiclePose(v.route, v.routeIndex, activeLane, v.distOnLane, v.length);
      v.x = pose.x;
      v.y = pose.y;
      v.z = pose.z;
      v.angle = pose.angle;
      v.pitch = pose.pitch;
    }
  }

  private roadVehicleCapacity(): number {
    let laneMeters = 0;
    for (const lane of this.laneGraph.lanes.values()) {
      if (lane.kind === 'segment' && !lane.isMetro) laneMeters += lane.length;
    }
    return clamp(Math.floor(laneMeters / 12), 2, 180);
  }

  private nearestLaneDistance(lane: DirectedLane, point: Vec2): number {
    let nearest = Infinity;
    let distance = 0;
    for (const sample of lane.samples) {
      const d = (sample.x - point.x) ** 2 + (sample.z - point.z) ** 2;
      if (d < nearest) {
        nearest = d;
        distance = sample.dist;
      }
    }
    return distance;
  }

  private spawnCommutes(
    flow: CommuteFlow,
    zones: ZoneSystem,
    services: ServiceSystem | undefined,
    blocked: ReadonlySet<string>,
    capacity: number,
    customBuses: boolean,
  ): void {
    const period = flow.period;
    if (period === 'offpeak') return;
    const inbound = period === 'morning';
    const maxActive = Math.ceil(capacity * 0.35 * clamp(flow.intensity, 0, 1));
    let active = 0;
    for (const v of this.vehicles.values()) if (v.commutePeriod && v.kind !== 'metro_train') active++;

    // Pool riders per stop pair. A worker can depart at most once per peak.
    for (const bus of [true, false]) {
      if (bus && customBuses) continue;
      if (active >= maxActive || this.vehicles.size >= capacity) break;
      const groups = new Map<string, { from: string; to: string; riders: number }>();
      for (const pair of flow.pairs) {
        const count = bus ? pair.bus : pair.car;
        if (count <= 0 || !zones.buildings.get(pair.homeId)?.residents ||
            !zones.buildings.get(pair.workId)?.jobs) continue;
        const home = bus ? pair.homeStopId : pair.homeId;
        const work = bus ? pair.workStopId : pair.workId;
        if (!home || !work || home === work) continue;
        const key = home + '>' + work;
        const existing = groups.get(key);
        if (existing) existing.riders += count;
        else groups.set(key, { from: inbound ? home : work, to: inbound ? work : home, riders: count });
      }
      let total = 0;
      for (const [key, group] of groups) {
        if (!bus && !inbound) group.riders = this.daily.remaining(key, group.riders);
        group.riders = Math.max(0, group.riders - (this.departures.get(key) ?? 0));
        total += group.riders;
      }
      if (!total) continue;
      let pick = this.rand() * total;
      for (const [key, group] of groups) {
        pick -= group.riders;
        if (pick >= 0) continue;
        const passengers = this.spawnLeg(group, period, bus, zones, services, blocked);
        if (!passengers) break;
        this.departures.set(key, (this.departures.get(key) ?? 0) + passengers);
        active++;
        break;
      }
    }
  }

  private spawnLeg(
    group: { from: string; to: string; riders: number }, period: 'morning' | 'evening' | undefined,
    bus: boolean, zones: ZoneSystem, services: ServiceSystem | undefined,
    blocked: ReadonlySet<string>, driver?: Driver, activity?: Activity,
  ): number {
    // Delivery legs can also start or end at airport and ferry warehouses.
    const endpoint = (id: string, service: boolean) => service ? services?.buildings.get(id) :
      zones.buildings.get(id) ?? (activity === 'delivery' ? services?.buildings.get(id) : undefined);
    const origin = parkingOrigin(driver, services) ?? endpoint(group.from, bus || activity === 'dismissal');
    const dest = endpoint(group.to, bus || activity === 'school');
    if (!origin || !dest) return 0;
    const segment = (site: Building | ServiceBuilding) => 'lotId' in site
      ? zones.lots.get(site.lotId)?.segmentId
      : site.nearestSegmentId;
    const from = segment(origin);
    const to = segment(dest);
    if (!from || !to || blocked.has(from) || blocked.has(to)) return 0;

    let best: { route: string[]; lane: DirectedLane; start: number; end: number; cost: number } | undefined;
    for (const laneId of this.laneGraph.lanesBySegment.get(from) ?? []) {
      const lane = this.laneGraph.lanes.get(laneId);
      if (!lane || lane.isMetro || lane.congestion > 0.72) continue;
      const start = this.nearestLaneDistance(lane, origin);
      let clear = true;
      for (const v of this.vehicles.values()) {
        if (v.route[v.routeIndex] === laneId && Math.abs(v.distOnLane - start) < 8) {
          clear = false;
          break;
        }
      }
      if (!clear) continue;
      const route = from === to && this.nearestLaneDistance(lane, dest) < start
        ? findReturnPath(this.laneGraph, laneId, blocked)
        : findLanePath(this.laneGraph, laneId, to, 600, blocked);
      if (!route?.length) continue;
      const last = this.laneGraph.lanes.get(route[route.length - 1])!;
      const end = this.nearestLaneDistance(last, dest);
      if (route.length === 1 && end - start <= 1) continue;
      const cost = route.reduce((sum, id) => sum + laneSeconds(this.laneGraph.lanes.get(id)!), 0)
        - start / lane.length * laneSeconds(lane) - (1 - end / last.length) * laneSeconds(last);
      if (!best || cost < best.cost) best = { route, lane, start, end, cost };
    }
    if (!best) return 0;
    const school = activity === 'school' || activity === 'dismissal';
    const delivery = activity === 'delivery';
    const length = bus || school ? 5.6 : delivery ? 4.6 : 3.4;
    const pose = this.sampleVehiclePose(best.route, 0, best.lane, best.start, length);
    const capacity = school ? 36 : bus ? 45 : delivery ? 0 : 4;
    const passengers = Math.min(group.riders, bus || school ? capacity : 1);
    const id = 'v_' + this.nextVehicleSeq++;
    this.vehicles.set(id, {
      id, kind: bus || school ? 'bus' : delivery ? 'truck' : 'sedan', driver,
      activity, activityDay: activity ? this.daily.day : undefined,
      purpose: school ? 'school' : delivery ? 'freight' : bus ? 'public_transit' : driver?.stage === 'shopping' ? 'shop' : 'commute',
      commutePeriod: period, commuteDestination: { x: dest.x, z: dest.z, distanceOnLane: best.end },
      originBuildingId: origin.id, destBuildingId: dest.id,
      colorIndex: Math.floor(this.rand() * (bus ? 3 : 7)), route: best.route, routeIndex: 0,
      distOnLane: best.start, speed: 4.5, maxSpeed: bus ? 13.5 : 16, length,
      passengers, capacity, state: 'moving', stuckSeconds: 0, ageSeconds: 0,
      ...pose, prevX: pose.x, prevY: pose.y, prevZ: pose.z, prevAngle: pose.angle, prevPitch: pose.pitch,
    });
    const v = this.vehicles.get(id)!;
    if (!bus && period === 'morning' && services) seekParking(v, this.laneGraph, zones, services, blocked, this.vehicles);
    if (driver) exitParking(v, driver, services);
    return delivery ? 1 : passengers;
  }

  private spawnTrips(
    zones: ZoneSystem,
    services: ServiceSystem | undefined,
    blockedSet: ReadonlySet<string>,
    limit: number,
    hasPlan: boolean,
  ): void {
    const buildingCount = zones.buildings.size;
    if (buildingCount < 2 || this.laneGraph.lanes.size === 0) return;

    let transitStops = 0;
    if (services) {
      for (const s of services.buildings.values()) {
        if (s.type === 'bus_stop') transitStops += 1;
        else if (s.type === 'ferry_pier') transitStops += 1.5;
        else if (s.type === 'cable_car_station') transitStops += 1.5;
        else if (s.type === 'helipad') transitStops += 1;
        else if (s.type === 'airport') transitStops += 2.5;
      }
    }
    const transitRelief = Math.min(0.25, transitStops * 0.04);
    const targetVehicles = Math.min(
      limit,
      Math.max(5, Math.floor(buildingCount * 2.4 * (1 - transitRelief))),
    );
    if (this.vehicles.size >= targetVehicles) return;

    const res: Building[] = [];
    const com: Building[] = [];
    const ind: Building[] = [];
    for (const b of zones.buildings.values()) {
      if (b.zone === 'residential' && b.residents === 0) continue;
      if (b.zone === 'residential') res.push(b);
      else if (b.zone === 'commercial') com.push(b);
      else ind.push(b);
    }

    const attempts = Math.min(2, targetVehicles - this.vehicles.size);
    const distinctSegCount = new Set(
      Array.from(zones.buildings.values())
        .map((b) => zones.lots.get(b.lotId)?.segmentId)
        .filter((s): s is string => Boolean(s)),
    ).size;
    for (let a = 0; a < attempts; a++) {
      let pair = this.pickOriginDestPair(res, com, ind, hasPlan);
      if (!pair) break;

      let originLot = zones.lots.get(pair.origin.lotId);
      let destLot = zones.lots.get(pair.dest.lotId);
      if (distinctSegCount > 1 && originLot && destLot && originLot.segmentId === destLot.segmentId) {
        for (let retry = 0; retry < 3; retry++) {
          const nextPair = this.pickOriginDestPair(res, com, ind, hasPlan);
          if (!nextPair) break;
          const nextOrigin = zones.lots.get(nextPair.origin.lotId);
          const nextDest = zones.lots.get(nextPair.dest.lotId);
          if (nextOrigin && nextDest && nextOrigin.segmentId !== nextDest.segmentId) {
            pair = nextPair;
            originLot = nextOrigin;
            destLot = nextDest;
            break;
          }
        }
      }
      if (!originLot || !destLot) continue;
      if (blockedSet && (blockedSet.has(originLot.segmentId) || blockedSet.has(destLot.segmentId))) {
        continue;
      }

      const startCandidates = this.laneGraph.lanesBySegment.get(originLot.segmentId);
      if (!startCandidates || startCandidates.length === 0) continue;

      const startLaneId = startCandidates[Math.floor(this.rand() * startCandidates.length)];
      const startLane = this.laneGraph.lanes.get(startLaneId);
      if (!startLane || startLane.isMetro) continue;

      const route = findLanePath(
        this.laneGraph,
        startLaneId,
        destLot.segmentId,
        600,
        blockedSet,
      );
      if (!route || route.length === 0) continue;

      // Ensure clear spawn space near start of lane and avoid saturated gridlock
      const firstLane = this.laneGraph.lanes.get(route[0]);
      if (!firstLane || firstLane.congestion > 0.72) continue;
      let spaceClear = true;
      for (const existing of this.vehicles.values()) {
        if (existing.route[existing.routeIndex] === firstLane.id && existing.distOnLane < 7.5) {
          spaceClear = false;
          break;
        }
      }
      if (!spaceClear) continue;

      const isFreight = pair.purpose === 'freight';
      const rollKind = this.rand();
      let kind: VehicleKind;
      if (isFreight) {
        kind = rollKind < 0.68 ? 'truck' : 'tanker_truck';
      } else {
        kind =
          rollKind < 0.22
            ? 'sedan'
            : rollKind < 0.37
              ? 'hatchback'
              : rollKind < 0.55
                ? 'suv'
                : rollKind < 0.7
                  ? 'taxi'
                  : rollKind < 0.86
                    ? 'motorcycle'
                    : 'bicycle';
      }
      const maxSpeed =
        kind === 'bicycle'
          ? 5.6 + this.rand() * 1.4
          : kind === 'motorcycle'
            ? 14.5 + this.rand() * 3.5
            : kind === 'tanker_truck'
              ? 10.6 + this.rand() * 1.5
              : kind === 'truck'
                ? 11.5 + this.rand() * 1.5
                : kind === 'suv'
                  ? 13.5 + this.rand() * 3.0
                  : 14 + this.rand() * 3.5;
      const length =
        kind === 'bicycle'
          ? 1.9
          : kind === 'motorcycle'
            ? 2.2
            : kind === 'tanker_truck'
              ? 5.1
              : kind === 'truck'
                ? 4.6
                : kind === 'suv'
                  ? 3.7
                  : 3.4;

      const initDist = Math.min(2.0, firstLane.length * 0.25);
      const pose = this.sampleVehiclePose(route, 0, firstLane, initDist, length);
      const id = `v_${this.nextVehicleSeq++}`;
      const capacity = kind === 'taxi' ? 4 : 0;
      const passengers = kind === 'taxi' ? 1 + Math.floor(this.rand() * 4) : 0;

      this.vehicles.set(id, {
        id,
        kind,
        purpose: pair.purpose,
        colorIndex: Math.floor(this.rand() * 7),
        originBuildingId: pair.origin.id,
        destBuildingId: pair.dest.id,
        route,
        routeIndex: 0,
        distOnLane: initDist,
        speed: 4.5,
        maxSpeed,
        length,
        passengers,
        capacity,
        state: 'moving',
        stuckSeconds: 0,
        ageSeconds: 0,
        x: pose.x,
        y: pose.y,
        z: pose.z,
        angle: pose.angle,
        pitch: pose.pitch,
        prevX: pose.x,
        prevY: pose.y,
        prevZ: pose.z,
        prevAngle: pose.angle,
        prevPitch: pose.pitch,
      });
    }
  }

  private spawnDomeEventTrips(services: ServiceSystem, blockedSet: ReadonlySet<string>): void {
    const allSegIds = Array.from(this.laneGraph.segmentMidpoints.keys()).filter(
      (sid) => !blockedSet.has(sid),
    );
    if (allSegIds.length < 2 || this.vehicles.size >= 145) return;

    for (const s of services.buildings.values()) {
      if (s.type !== 'dome' || !s.nearestSegmentId) continue;
      if (blockedSet.has(s.nearestSegmentId)) continue;
      const isEventActive = Boolean(s.domeEvent && s.domeEvent !== 'none');
      const isDispersing = s.domeCrowdPhase === 'dispersing';
      if (!isEventActive && !isDispersing) continue;

      const spawnCount = isDispersing ? 2 : 1;
      for (let i = 0; i < spawnCount && this.vehicles.size < 145; i++) {
        const otherSegId = allSegIds[Math.floor(this.rand() * allSegIds.length)];
        if (otherSegId === s.nearestSegmentId) continue;

        const originSegId = isDispersing ? s.nearestSegmentId : otherSegId;
        const destSegId = isDispersing ? otherSegId : s.nearestSegmentId;
        const startLanes = this.laneGraph.lanesBySegment.get(originSegId);
        if (!startLanes || startLanes.length === 0) continue;

        const startLaneId = startLanes[Math.floor(this.rand() * startLanes.length)];
        const route = findLanePath(this.laneGraph, startLaneId, destSegId, 600, blockedSet);
        if (!route || route.length === 0) continue;

        const firstLane = this.laneGraph.lanes.get(route[0]);
        if (!firstLane || firstLane.isMetro || firstLane.congestion > 0.78) continue;

        let spaceClear = true;
        for (const existing of this.vehicles.values()) {
          if (existing.route[existing.routeIndex] === firstLane.id && existing.distOnLane < 7.0) {
            spaceClear = false;
            break;
          }
        }
        if (!spaceClear) continue;

        const r = this.rand();
        const kind: VehicleKind = r < 0.35 ? 'taxi' : r < 0.65 ? 'sedan' : r < 0.85 ? 'suv' : 'bus';
        const length = kind === 'bus' ? 5.6 : kind === 'suv' ? 3.7 : 3.4;
        const maxSpeed = kind === 'bus' ? 12.2 : 14.5 + this.rand() * 2.5;
        const capacity = kind === 'bus' ? 36 : kind === 'taxi' ? 4 : 0;
        const passengers =
          kind === 'bus'
            ? 14 + Math.floor(this.rand() * 22)
            : kind === 'taxi'
              ? 2 + Math.floor(this.rand() * 3)
              : 0;
        const initDist = Math.min(2.0, firstLane.length * 0.25);
        const pose = this.sampleVehiclePose(route, 0, firstLane, initDist, length);
        const id = `v_${this.nextVehicleSeq++}`;

        this.vehicles.set(id, {
          id,
          kind,
          purpose: 'visit',
          colorIndex: Math.floor(this.rand() * 7),
          originBuildingId: isDispersing ? s.id : originSegId,
          destBuildingId: isDispersing ? destSegId : s.id,
          route,
          routeIndex: 0,
          distOnLane: initDist,
          speed: 5.0,
          maxSpeed,
          length,
          passengers,
          capacity,
          state: 'moving',
          stuckSeconds: 0,
          ageSeconds: 0,
          x: pose.x,
          y: pose.y,
          z: pose.z,
          angle: pose.angle,
          pitch: pose.pitch,
          prevX: pose.x,
          prevY: pose.y,
          prevZ: pose.z,
          prevAngle: pose.angle,
          prevPitch: pose.pitch,
        });
      }
    }
  }

  private spawnParkingTrips(services: ServiceSystem, blockedSet: ReadonlySet<string>, limit: number): void {
    const allSegIds = Array.from(this.laneGraph.segmentMidpoints.keys()).filter(
      (sid) => !blockedSet.has(sid),
    );
    if (allSegIds.length === 0 || this.vehicles.size >= limit) return;

    for (const svc of services.buildings.values()) {
      if ((svc.type !== 'parking_lot' && svc.type !== 'parking_garage') || !svc.nearestSegmentId) {
        continue;
      }
      if (blockedSet.has(svc.nearestSegmentId)) continue;

      const slots = getParkingSlotsForService(svc.type);
      if (slots.length === 0) continue;
      if (!svc.parkedCars) svc.parkedCars = [];

      // Count cars currently en route to or entering this parking facility
      let inboundCount = 0;
      for (const v of this.vehicles.values()) {
        if (
          v.parkingTargetId === svc.id ||
          (v.parkingManeuver?.serviceId === svc.id && v.parkingManeuver.mode === 'entering')
        ) {
          inboundCount += 1;
        }
      }

      // 1) Spawn a car driving INTO this parking lot/garage when stalls are open
      const freeStalls = slots.length - svc.parkedCars.length - inboundCount;
      if (freeStalls > 0 && inboundCount < 2 && this.vehicles.size < limit && this.rand() < 0.72) {
        let originSegId = svc.nearestSegmentId;
        if (allSegIds.length > 1) {
          for (let tries = 0; tries < 4; tries++) {
            const pick = allSegIds[Math.floor(this.rand() * allSegIds.length)];
            if (pick !== svc.nearestSegmentId) {
              originSegId = pick;
              break;
            }
          }
        }
        const startLanes = this.laneGraph.lanesBySegment.get(originSegId);
        if (startLanes && startLanes.length > 0) {
          const startLaneId = startLanes[Math.floor(this.rand() * startLanes.length)];
          const route =
            originSegId === svc.nearestSegmentId
              ? [startLaneId]
              : findLanePath(this.laneGraph, startLaneId, svc.nearestSegmentId, 600, blockedSet);
          if (route && route.length > 0) {
            const firstLane = this.laneGraph.lanes.get(route[0]);
            if (firstLane && !firstLane.isMetro && firstLane.congestion < 0.78) {
              const kinds: Array<'sedan' | 'hatchback' | 'suv' | 'taxi'> = [
                'sedan',
                'hatchback',
                'suv',
                'taxi',
              ];
              const kind = kinds[Math.floor(this.rand() * kinds.length)];
              const length = kind === 'suv' ? 3.7 : 3.4;
              const initDist = Math.min(2.0, firstLane.length * 0.2);
              const pose = this.sampleVehiclePose(route, 0, firstLane, initDist, length);
              const id = `v_${this.nextVehicleSeq++}`;
              this.vehicles.set(id, {
                id,
                kind,
                purpose: 'shop',
                colorIndex: Math.floor(this.rand() * 7),
                originBuildingId: originSegId,
                destBuildingId: svc.id,
                parkingTargetId: svc.id,
                route,
                routeIndex: 0,
                distOnLane: initDist,
                speed: 5.5,
                maxSpeed: 14.5 + this.rand() * 2.5,
                length,
                passengers: kind === 'taxi' ? 1 + Math.floor(this.rand() * 3) : 0,
                capacity: kind === 'taxi' ? 4 : 0,
                state: 'moving',
                stuckSeconds: 0,
                ageSeconds: 0,
                x: pose.x,
                y: pose.y,
                z: pose.z,
                angle: pose.angle,
                pitch: pose.pitch,
                prevX: pose.x,
                prevY: pose.y,
                prevZ: pose.z,
                prevAngle: pose.angle,
                prevPitch: pose.pitch,
              });
            }
          }
        }
      }

      // 2) Spawn a parked car pulling OUT of this parking lot/garage onto the road
      const shouldExit =
        svc.parkedCars.length >= Math.max(2, Math.floor(slots.length * 0.45))
          ? this.rand() < 0.55
          : svc.parkedCars.length > 0 && this.rand() < 0.22;
      if (shouldExit && this.vehicles.size < limit) {
        const segLanes = this.laneGraph.lanesBySegment.get(svc.nearestSegmentId);
        if (segLanes && segLanes.length > 0) {
          const exitLaneId = segLanes[Math.floor(this.rand() * segLanes.length)];
          const exitLane = this.laneGraph.lanes.get(exitLaneId);
          if (exitLane && !exitLane.isMetro) {
            const entrance = getParkingEntranceWorld(svc);
            let bestDist = Math.min(2.5, exitLane.length * 0.3);
            let bestD2 = Infinity;
            for (const s of exitLane.samples) {
              const d2 = (s.x - entrance.x) ** 2 + (s.z - entrance.z) ** 2;
              if (d2 < bestD2) {
                bestD2 = d2;
                bestDist = s.dist;
              }
            }
            const available = svc.parkedCars.filter(car => !isCommuterCar(car));
            if (!available.length) continue;
            const carIdx = svc.parkedCars.indexOf(available[Math.floor(this.rand() * available.length)]);
            const departing = svc.parkedCars.splice(carIdx, 1)[0];
            const slot = slots.find((s) => s.index === departing.slotIndex) ?? slots[0];
            const startPt =
              svc.type === 'parking_lot'
                ? parkingLocalToWorld(svc, slot.x, slot.y, slot.z)
                : parkingLocalToWorld(svc, 0, 0.35, 1.2);

            const cont = this.findContinuationRoute(exitLane, blockedSet);
            const route = cont && cont.length > 0 ? [exitLane.id, ...cont] : [exitLane.id];
            const length = departing.kind === 'suv' ? 3.7 : 3.4;
            const mergePose = this.sampleVehiclePose(route, 0, exitLane, bestDist, length);
            const id = `v_${this.nextVehicleSeq++}`;
            this.vehicles.set(id, {
              id,
              kind: departing.kind,
              purpose: 'visit',
              colorIndex: departing.colorIndex,
              originBuildingId: svc.id,
              destBuildingId: route[route.length - 1],
              parkingManeuver: {
                mode: 'exiting',
                serviceId: svc.id,
                slotIndex: departing.slotIndex,
                progress: 0,
                duration: 1.5,
                p0: startPt,
                p1: entrance,
                p2: { x: mergePose.x, y: mergePose.y, z: mergePose.z },
              },
              route,
              routeIndex: 0,
              distOnLane: bestDist,
              speed: 4.0,
              maxSpeed: 14.5 + this.rand() * 2.5,
              length,
              passengers: departing.kind === 'taxi' ? 1 + Math.floor(this.rand() * 3) : 0,
              capacity: departing.kind === 'taxi' ? 4 : 0,
              state: 'moving',
              stuckSeconds: 0,
              ageSeconds: 0,
              x: startPt.x,
              y: startPt.y,
              z: startPt.z,
              angle: svc.angle,
              pitch: 0,
              prevX: startPt.x,
              prevY: startPt.y,
              prevZ: startPt.z,
              prevAngle: svc.angle,
              prevPitch: 0,
            });
          }
        }
      }
    }
  }

  private findContinuationRoute(
    lastLane: DirectedLane,
    blockedSet?: ReadonlySet<string>,
  ): string[] | null {
    if (lastLane.outgoing.length === 0) return null;
    const candidateSegIds: string[] = [];
    for (const segId of this.laneGraph.segmentMidpoints.keys()) {
      if (segId === lastLane.segmentId) continue;
      if (blockedSet && blockedSet.has(segId)) continue;
      const segLanes = this.laneGraph.lanesBySegment.get(segId);
      if (!segLanes || segLanes.length === 0) continue;
      const sample = this.laneGraph.lanes.get(segLanes[0]);
      if (sample && sample.isMetro === lastLane.isMetro) {
        candidateSegIds.push(segId);
      }
    }
    if (candidateSegIds.length === 0 && lastLane.segmentId && !blockedSet?.has(lastLane.segmentId)) {
      candidateSegIds.push(lastLane.segmentId);
    }
    if (candidateSegIds.length === 0) return null;

    const connCount = lastLane.outgoing.length;
    const startOffset = Math.floor(this.rand() * connCount);
    for (let c = 0; c < connCount; c++) {
      const startConnId = lastLane.outgoing[(startOffset + c) % connCount];
      const conn = this.laneGraph.lanes.get(startConnId);
      if (conn?.segmentId && blockedSet?.has(conn.segmentId)) continue;
      const maxDest = Math.min(6, candidateSegIds.length);
      for (let i = 0; i < maxDest; i++) {
        const destSegId = candidateSegIds[Math.floor(this.rand() * candidateSegIds.length)];
        const path = findLanePath(this.laneGraph, startConnId, destSegId, 600, blockedSet);
        if (path && path.length > 0) {
          return path;
        }
      }
    }

    // Immediate connected fallback so vehicles with a valid outgoing lane keep circulating
    for (let c = 0; c < connCount; c++) {
      const startConnId = lastLane.outgoing[(startOffset + c) % connCount];
      const conn = this.laneGraph.lanes.get(startConnId);
      if (!conn || (conn.segmentId && blockedSet?.has(conn.segmentId))) continue;
      if (conn.outgoing.length > 0 && this.laneGraph.lanes.has(conn.outgoing[0])) {
        return [startConnId, conn.outgoing[0]];
      }
      return [startConnId];
    }
    return null;
  }

  private pickOriginDestPair(
    res: Building[],
    com: Building[],
    ind: Building[],
    hasPlan: boolean,
  ): { origin: Building; dest: Building; purpose: TripPurpose } | null {
    const pick = <T>(arr: T[]): T => arr[Math.floor(this.rand() * arr.length)];
    const roll = this.rand();

    if (res.length > 0 && com.length > 0 && roll < 0.34) {
      return { origin: pick(res), dest: pick(com), purpose: 'shop' };
    }
    if (!hasPlan && res.length > 0 && ind.length > 0 && roll < 0.62) {
      return { origin: pick(res), dest: pick(ind), purpose: 'commute' };
    }
    if (ind.length > 0 && com.length > 0 && roll < 0.8) {
      return { origin: pick(ind), dest: pick(com), purpose: 'freight' };
    }
    if (!hasPlan && res.length > 0 && (com.length > 0 || ind.length > 0)) {
      const workPool = com.length > 0 && (ind.length === 0 || this.rand() < 0.5) ? com : ind;
      return { origin: pick(workPool), dest: pick(res), purpose: 'commute' };
    }
    if (res.length >= 2) {
      const o = pick(res);
      let d = pick(res);
      if (d.id === o.id) d = res[(res.indexOf(o) + 1) % res.length];
      return { origin: o, dest: d, purpose: 'visit' };
    }
    const all = [...res, ...com, ...ind];
    if (all.length >= 2) {
      const o = pick(all);
      const d = all[(all.indexOf(o) + 1) % all.length];
      return { origin: o, dest: d, purpose: 'visit' };
    }
    return null;
  }

  private spawnServicePatrols(
    zones: ZoneSystem,
    services: ServiceSystem,
    blockedSet?: ReadonlySet<string>,
  ): void {
    if (zones.buildings.size === 0 || this.laneGraph.lanes.size === 0) return;

    const stations = Array.from(services.buildings.values()).filter(
      (s) =>
        (s.type === 'fire' ||
          s.type === 'police' ||
          s.type === 'clinic' ||
          s.type === 'hospital' ||
          s.type === 'incinerator') &&
        s.nearestSegmentId !== null &&
        !blockedSet?.has(s.nearestSegmentId),
    );
    if (stations.length === 0) return;

    const buildings = Array.from(zones.buildings.values());
    let totalGarbageTrucks = 0;
    let totalPatrolFire = 0;
    let totalPatrolPolice = 0;
    let totalPatrolAmbulance = 0;
    for (const v of this.vehicles.values()) {
      if (v.emergencyIncidentId) continue;
      if (v.kind === 'garbage_truck') totalGarbageTrucks += 1;
      else if (v.kind === 'fire_truck') totalPatrolFire += 1;
      else if (v.kind === 'police_car') totalPatrolPolice += 1;
      else if (v.kind === 'ambulance') totalPatrolAmbulance += 1;
    }
    for (const station of stations) {
      if (station.type === 'incinerator' && totalGarbageTrucks >= 3) continue;
      if (station.type === 'fire' && totalPatrolFire >= 4) continue;
      if (station.type === 'police' && totalPatrolPolice >= 5) continue;
      if ((station.type === 'clinic' || station.type === 'hospital') && totalPatrolAmbulance >= 4) continue;
      let activeFromStation = 0;
      for (const v of this.vehicles.values()) {
        if (v.originBuildingId === station.id && !v.emergencyIncidentId) activeFromStation += 1;
      }
      const stationCap = station.type === 'incinerator' ? 1 : 2;
      if (activeFromStation >= stationCap) continue;

      const startCandidates = this.laneGraph.lanesBySegment.get(station.nearestSegmentId!);
      if (!startCandidates || startCandidates.length === 0) continue;

      const destBuilding = buildings[Math.floor(this.rand() * buildings.length)];
      const destLot = zones.lots.get(destBuilding.lotId);
      if (!destLot || blockedSet?.has(destLot.segmentId)) continue;

      const startLaneId = startCandidates[Math.floor(this.rand() * startCandidates.length)];
      const route = findLanePath(this.laneGraph, startLaneId, destLot.segmentId, 600, blockedSet);
      if (!route || route.length === 0) continue;

      const firstLane = this.laneGraph.lanes.get(route[0]);
      if (!firstLane || firstLane.congestion > 0.72) continue;
      let spaceClear = true;
      for (const existing of this.vehicles.values()) {
        if (existing.route[existing.routeIndex] === firstLane.id && existing.distOnLane < 7.5) {
          spaceClear = false;
          break;
        }
      }
      if (!spaceClear) continue;

      const kind: VehicleKind =
        station.type === 'fire'
          ? 'fire_truck'
          : station.type === 'police'
            ? 'police_car'
            : station.type === 'incinerator'
              ? 'garbage_truck'
              : 'ambulance';
      const initDist = Math.min(2.0, firstLane.length * 0.25);
      const svcLen = kind === 'fire_truck' || kind === 'garbage_truck' ? 4.4 : 3.5;
      const pose = this.sampleVehiclePose(route, 0, firstLane, initDist, svcLen);
      const id = `v_${this.nextVehicleSeq++}`;
      if (kind === 'garbage_truck') totalGarbageTrucks += 1;
      else if (kind === 'fire_truck') totalPatrolFire += 1;
      else if (kind === 'police_car') totalPatrolPolice += 1;
      else if (kind === 'ambulance') totalPatrolAmbulance += 1;

      this.vehicles.set(id, {
        id,
        kind,
        purpose: 'service_patrol',
        colorIndex: 0,
        originBuildingId: station.id,
        destBuildingId: destBuilding.id,
        route,
        routeIndex: 0,
        distOnLane: initDist,
        speed: 6.0,
        maxSpeed: kind === 'garbage_truck' ? 12.5 : 17.5,
        length: svcLen,
        passengers: 0,
        capacity: 0,
        state: 'moving',
        stuckSeconds: 0,
        ageSeconds: 0,
        x: pose.x,
        y: pose.y,
        z: pose.z,
        angle: pose.angle,
        pitch: pose.pitch,
        prevX: pose.x,
        prevY: pose.y,
        prevZ: pose.z,
        prevAngle: pose.angle,
        prevPitch: pose.pitch,
      });
    }
  }

  private spawnBuses(
    zones: ZoneSystem,
    services: ServiceSystem,
    blockedSet: ReadonlySet<string>,
    limit: number,
  ): void {
    if (this.laneGraph.lanes.size === 0) return;
    const busStops = Array.from(services.buildings.values()).filter(
      (s) => s.type === 'bus_stop' && s.nearestSegmentId !== null && !blockedSet?.has(s.nearestSegmentId),
    );
    if (busStops.length === 0) return;

    let activeBuses = 0;
    for (const v of this.vehicles.values()) {
      if (v.kind === 'bus') activeBuses += 1;
    }
    const maxBuses = Math.min(20, busStops.length * 2);
    if (activeBuses >= maxBuses) return;

    const lots = Array.from(zones.lots.values()).filter((l) => !blockedSet?.has(l.segmentId));
    for (const stop of busStops) {
      if (activeBuses >= maxBuses || this.vehicles.size >= limit) break;
      const startCandidates = this.laneGraph.lanesBySegment.get(stop.nearestSegmentId!);
      if (!startCandidates || startCandidates.length === 0) continue;

      let destSegId: string | null = null;
      if (busStops.length >= 2) {
        const others = busStops.filter((o) => o.id !== stop.id && o.nearestSegmentId);
        if (others.length > 0) {
          destSegId = others[Math.floor(this.rand() * others.length)].nearestSegmentId;
        }
      } else if (lots.length > 0) {
        destSegId = lots[Math.floor(this.rand() * lots.length)].segmentId;
      }
      if (!destSegId) continue;

      const startLaneId = startCandidates[Math.floor(this.rand() * startCandidates.length)];
      const route = findLanePath(this.laneGraph, startLaneId, destSegId, 600, blockedSet);
      if (!route || route.length === 0) continue;

      const firstLane = this.laneGraph.lanes.get(route[0]);
      if (!firstLane || firstLane.congestion > 0.72) continue;
      let spaceClear = true;
      for (const existing of this.vehicles.values()) {
        if (existing.route[existing.routeIndex] === firstLane.id && existing.distOnLane < 9.0) {
          spaceClear = false;
          break;
        }
      }
      if (!spaceClear) continue;

      const initDist = Math.min(2.5, firstLane.length * 0.25);
      const pose = this.sampleVehiclePose(route, 0, firstLane, initDist, 5.6);
      const id = `v_${this.nextVehicleSeq++}`;
      const capacity = 45;
      const passengers = 8 + Math.floor(this.rand() * 34);
      this.vehicles.set(id, {
        id,
        kind: 'bus',
        purpose: 'public_transit',
        colorIndex: Math.floor(this.rand() * 3),
        originBuildingId: stop.id,
        destBuildingId: destSegId,
        route,
        routeIndex: 0,
        distOnLane: initDist,
        speed: 5.0,
        maxSpeed: 13.5,
        length: 5.6,
        passengers,
        capacity,
        state: 'moving',
        stuckSeconds: 0,
        ageSeconds: 0,
        x: pose.x,
        y: pose.y,
        z: pose.z,
        angle: pose.angle,
        pitch: pose.pitch,
        prevX: pose.x,
        prevY: pose.y,
        prevZ: pose.z,
        prevAngle: pose.angle,
        prevPitch: pose.pitch,
      });
      activeBuses += 1;
    }
  }

  public dispatchEmergencyVehicle(
    kind: 'fire_truck' | 'ambulance' | 'police_car',
    station: ServiceBuilding,
    targetSegId: string,
    incidentId: string,
    targetPos: Vec2,
    roads: RoadGraph,
    planned?: string[],
  ): Vehicle | null {
    if (this.laneGraph.lanes.size === 0) {
      this.syncWithRoads(roads);
    }
    const startSegId = station.nearestSegmentId ?? roads.findSegmentNear({ x: station.x, z: station.z }, 32)?.id ?? null;
    if (!startSegId) return null;

    const startCandidates = this.laneGraph.lanesBySegment.get(startSegId);
    if (!startCandidates || startCandidates.length === 0) return null;

    let route: string[] | null = null;
    if (planned) route = planned;
    else if (startSegId === targetSegId) {
      const toTargetX = targetPos.x - station.x;
      const toTargetZ = targetPos.z - station.z;
      let bestLane: DirectedLane | null = null;
      let bestScore = -Infinity;
      for (const candLaneId of startCandidates) {
        const lane = this.laneGraph.lanes.get(candLaneId);
        if (!lane || lane.samples.length === 0) continue;
        const mid = lane.samples[Math.floor(lane.samples.length / 2)];
        const dot = Math.sin(mid.angle) * toTargetX + Math.cos(mid.angle) * toTargetZ;
        if (dot > bestScore) {
          bestScore = dot;
          bestLane = lane;
        }
      }
      if (bestLane) route = [bestLane.id];
    } else {
      for (const candLaneId of startCandidates) {
        route = findLanePath(this.laneGraph, candLaneId, targetSegId, 900);
        if (route && route.length > 0) break;
      }
    }
    if (!route || route.length === 0) return null;

    const firstLane = this.laneGraph.lanes.get(route[0]);
    if (!firstLane) return null;

    let initDist = Math.min(2.0, firstLane.length * 0.25);
    if ((planned || startSegId === targetSegId) && firstLane.samples.length > 0) {
      let bestD2 = Infinity;
      for (const s of firstLane.samples) {
        const d2 = (s.x - station.x) ** 2 + (s.z - station.z) ** 2;
        if (d2 < bestD2) {
          bestD2 = d2;
          initDist = s.dist;
        }
      }
      initDist = clamp(initDist, 0.5, Math.max(0.5, firstLane.length - 1.0));
    }
    const length = kind === 'fire_truck' ? 4.4 : 3.6;
    const pose = this.sampleVehiclePose(route, 0, firstLane, initDist, length);
    const id = `v_${this.nextVehicleSeq++}`;
    const vehicle: Vehicle = {
      id,
      kind,
      purpose: 'emergency',
      colorIndex: 0,
      originBuildingId: station.id,
      destBuildingId: targetSegId,
      route,
      routeIndex: 0,
      distOnLane: initDist,
      speed: 8.0,
      maxSpeed: 21.5,
      length,
      passengers: 0,
      capacity: 0,
      emergencyIncidentId: incidentId,
      emergencyTargetX: targetPos.x,
      emergencyTargetZ: targetPos.z,
      emergencyRole: 'respond',
      state: 'moving',
      stuckSeconds: 0,
      ageSeconds: 0,
      x: pose.x,
      y: pose.y,
      z: pose.z,
      angle: pose.angle,
      pitch: pose.pitch,
      prevX: pose.x,
      prevY: pose.y,
      prevZ: pose.z,
      prevAngle: pose.angle,
      prevPitch: pose.pitch,
    };
    this.vehicles.set(id, vehicle);
    return vehicle;
  }

  /**
   * Reroutes an on-scene emergency vehicle (e.g., ambulance transporting an injured patient
   * from a crash site back to a hospital/clinic).
   */
  public rerouteEmergencyVehicle(
    vehicle: Vehicle,
    targetSegId: string,
    targetPos: Vec2,
    roads: RoadGraph,
    role: 'respond' | 'traffic_control' | 'transport_hospital' = 'transport_hospital',
  ): boolean {
    if (this.laneGraph.lanes.size === 0) {
      this.syncWithRoads(roads);
    }
    const currLaneId = vehicle.route[vehicle.routeIndex];
    const currLane = currLaneId ? this.laneGraph.lanes.get(currLaneId) : undefined;
    const currSegId =
      currLane?.segmentId ?? roads.findSegmentNear({ x: vehicle.x, z: vehicle.z }, 32)?.id ?? null;
    if (!currSegId) return false;

    const startCandidates = this.laneGraph.lanesBySegment.get(currSegId);
    if (!startCandidates || startCandidates.length === 0) return false;

    let route: string[] | null = null;
    if (currSegId === targetSegId) {
      const toTargetX = targetPos.x - vehicle.x;
      const toTargetZ = targetPos.z - vehicle.z;
      let bestLane: DirectedLane | null = null;
      let bestScore = -Infinity;
      for (const candLaneId of startCandidates) {
        const lane = this.laneGraph.lanes.get(candLaneId);
        if (!lane || lane.samples.length === 0) continue;
        const mid = lane.samples[Math.floor(lane.samples.length / 2)];
        const dot = Math.sin(mid.angle) * toTargetX + Math.cos(mid.angle) * toTargetZ;
        if (dot > bestScore) {
          bestScore = dot;
          bestLane = lane;
        }
      }
      if (bestLane) route = [bestLane.id];
    } else {
      if (currLaneId && this.laneGraph.lanes.has(currLaneId)) {
        route = findLanePath(this.laneGraph, currLaneId, targetSegId, 900);
      }
      if (!route || route.length === 0) {
        for (const candLaneId of startCandidates) {
          route = findLanePath(this.laneGraph, candLaneId, targetSegId, 900);
          if (route && route.length > 0) break;
        }
      }
    }

    if (!route || route.length === 0) return false;
    const firstLane = this.laneGraph.lanes.get(route[0]);
    if (!firstLane) return false;

    let startDist = Math.min(2.0, firstLane.length * 0.25);
    if (firstLane.samples.length > 0) {
      let bestD2 = Infinity;
      for (const s of firstLane.samples) {
        const d2 = (s.x - vehicle.x) ** 2 + (s.z - vehicle.z) ** 2;
        if (d2 < bestD2) {
          bestD2 = d2;
          startDist = s.dist;
        }
      }
      startDist = clamp(startDist, 0.25, Math.max(0.25, firstLane.length - 0.5));
    }

    vehicle.route = route;
    vehicle.routeIndex = 0;
    vehicle.distOnLane = startDist;
    vehicle.destBuildingId = targetSegId;
    vehicle.emergencyTargetX = targetPos.x;
    vehicle.emergencyTargetZ = targetPos.z;
    vehicle.emergencyRole = role;
    vehicle.state = 'moving';
    vehicle.speed = Math.max(vehicle.speed, 7.5);
    vehicle.stuckSeconds = 0;

    const pose = this.sampleVehiclePose(route, 0, firstLane, startDist, vehicle.length);
    vehicle.x = pose.x;
    vehicle.y = pose.y;
    vehicle.z = pose.z;
    vehicle.angle = pose.angle;
    vehicle.pitch = pose.pitch;
    return true;
  }

  /**
   * Manually redirects an emergency vehicle directly onto the target segment's approach lane
   * when no continuous road path exists from its previous isolated road.
   */
  public relocateEmergencyVehicleToSegment(
    vehicle: Vehicle,
    targetSegId: string,
    targetPos: Vec2,
    roads: RoadGraph,
    role: 'respond' | 'traffic_control' | 'transport_hospital' = 'respond',
  ): boolean {
    if (this.laneGraph.lanes.size === 0) {
      this.syncWithRoads(roads);
    }
    const targetLanes = this.laneGraph.lanesBySegment.get(targetSegId);
    if (!targetLanes || targetLanes.length === 0) return false;

    const firstLane = this.laneGraph.lanes.get(targetLanes[0]);
    if (!firstLane) return false;

    const startDist = Math.min(2.0, firstLane.length * 0.2);
    vehicle.route = [firstLane.id];
    vehicle.routeIndex = 0;
    vehicle.distOnLane = startDist;
    vehicle.destBuildingId = targetSegId;
    vehicle.emergencyTargetX = targetPos.x;
    vehicle.emergencyTargetZ = targetPos.z;
    vehicle.emergencyRole = role;
    vehicle.purpose = 'emergency';
    vehicle.maxSpeed = Math.max(vehicle.maxSpeed, 21.5);
    vehicle.state = 'moving';
    vehicle.speed = 9.0;
    vehicle.stuckSeconds = 0;

    const pose = this.sampleVehiclePose(vehicle.route, 0, firstLane, startDist, vehicle.length);
    vehicle.x = pose.x;
    vehicle.y = pose.y;
    vehicle.z = pose.z;
    vehicle.angle = pose.angle;
    vehicle.pitch = pose.pitch;
    vehicle.prevX = pose.x;
    vehicle.prevY = pose.y;
    vehicle.prevZ = pose.z;
    vehicle.prevAngle = pose.angle;
    vehicle.prevPitch = pose.pitch;
    return true;
  }

  public getSegmentCongestion(segmentId: string): number {
    const laneIds = this.laneGraph.lanesBySegment.get(segmentId);
    if (!laneIds || laneIds.length === 0) return 0;
    let maxCong = 0;
    for (const id of laneIds) {
      const l = this.laneGraph.lanes.get(id);
      if (l && l.congestion > maxCong) {
        maxCong = l.congestion;
      }
    }
    return maxCong;
  }

  public getAverageCongestion(): number {
    let sum = 0;
    let count = 0;
    for (const lane of this.laneGraph.lanes.values()) {
      if (lane.kind !== 'segment' || lane.isMetro) continue;
      sum += lane.congestion;
      count += 1;
    }
    return count > 0 ? sum / count : 0;
  }

  public findVehicleNear(pos: Vec2, maxDist = 3.8): Vehicle | null {
    let best: Vehicle | null = null;
    let bestDistSq = maxDist * maxDist;
    for (const v of this.vehicles.values()) {
      const dx = v.x - pos.x;
      const dz = v.z - pos.z;
      const d2 = dx * dx + dz * dz;
      if (d2 <= bestDistSq) {
        bestDistSq = d2;
        best = v;
      }
    }
    return best;
  }

  public clear(roads: RoadGraph, terrain?: TerrainData): void {
    this.vehicles.clear();
    this.completedTrips = 0;
    this.totalPassengersCarried = 0;
    this.activities.load();
    this.daily.reset();
    this.nextVehicleSeq = 1;
    this.commutePeriod = 'offpeak';
    this.departures.clear();
    this.buses.countdown.clear();
    this.syncWithRoads(roads, terrain);
  }
}
