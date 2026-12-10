import type { TerrainData } from '../TerrainData';
import { LaneGraph, sampleLaneAt, type DirectedLane } from '../road/LaneGraph';
import type { RoadGraph } from '../road/RoadGraph';
import { ROAD_SPECS, type Vec2 } from '../road/RoadTypes';
import type { ServiceSystem } from '../services/ServiceSystem';
import type { ServiceBuilding } from '../services/ServiceTypes';
import type { ZoneSystem } from '../zoning/ZoneSystem';
import type { Building } from '../zoning/ZoneTypes';
import { findLanePath } from './Pathfinder';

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
  emergencyIncidentId?: string;
  emergencyTargetX?: number;
  emergencyTargetZ?: number;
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

  public getActivePassengers(): number {
    let total = 0;
    for (const v of this.vehicles.values()) {
      total += v.passengers;
    }
    return total;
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
    const halfSpan = Math.min(2.6, Math.max(0.75, vehicleLength * 0.42));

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
    const pitch = clamp(-Math.atan2(frontY - rearY, halfSpan * 2), -0.42, 0.42);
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
      if (connected.length < 3) continue;
      if (connected.some((s) => s.type === 'metro_track')) continue;

      // Collect outgoing radial angles from node for each connected segment
      const arms: Array<{ segmentId: string; angle: number }> = [];
      for (const seg of connected) {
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

      if (phases.length === 0) continue;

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
        // Outward right of vehicle heading (sin(angle), cos(angle)) is (-cos(angle), sin(angle))
        const rx = -Math.cos(endSample.angle);
        const rz = Math.sin(endSample.angle);
        const backX = -Math.sin(endSample.angle) * 1.15;
        const backZ = -Math.cos(endSample.angle) * 1.15;
        armPositions.push({
          segmentId: segId,
          x: endSample.x + rx * extraOutward + backX,
          y: endSample.y,
          z: endSample.z + rz * extraOutward + backZ,
          angle: endSample.angle,
        });
      }

      const prev = prevStates.get(nodeId);
      const activePhase = prev ? prev.activePhase % phases.length : 0;

      this.signals.set(nodeId, {
        nodeId,
        phases,
        activePhase,
        timer: prev ? prev.timer : 0,
        greenDuration: 8.0,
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
      if (!sig.isYellow && sig.timer >= 2.2 && sig.phases.length > 1) {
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

    // 2) Spawn citizen, freight, public transit & civic service patrol trips periodically
    if (tickCount % 5 === 0) {
      this.spawnTrips(zones, services, blockedSet);
    }
    if (services && tickCount % 18 === 0) {
      this.spawnServicePatrols(zones, services, blockedSet);
    }
    if (services && tickCount % 14 === 0) {
      this.spawnBuses(zones, services, blockedSet);
    }

    // 3) Bucket vehicles by current lane, sorted ascending by distOnLane
    const laneBuckets = new Map<string, Vehicle[]>();
    for (const v of this.vehicles.values()) {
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

    // 4) IDM-lite vehicle integration
    for (const v of this.vehicles.values()) {
      const currLaneId = v.route[v.routeIndex];
      const currLane = currLaneId ? this.laneGraph.lanes.get(currLaneId) : undefined;
      if (!currLane) {
        this.vehicles.delete(v.id);
        continue;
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

      // Lead vehicle on same lane
      if (idxInBucket >= 0 && idxInBucket + 1 < bucket.length) {
        const ahead = bucket[idxInBucket + 1];
        gap = ahead.distOnLane - ahead.length * 0.5 - (v.distOnLane + v.length * 0.5);
        leadSpeed = ahead.speed;
        if (ahead.state === 'waiting_signal' && gap < 6.0) {
          queuedAtSignal = true;
        }
      } else {
        // Check first vehicle on next lane
        const remainingOnCurr = currLane.length - v.distOnLane;
        const nextLaneId = v.route[v.routeIndex + 1];
        if (nextLaneId && remainingOnCurr < 18) {
          const nextBucket = laneBuckets.get(nextLaneId);
          if (nextBucket && nextBucket.length > 0) {
            const firstAhead = nextBucket[0];
            const candidateGap =
              remainingOnCurr + firstAhead.distOnLane - firstAhead.length * 0.5 - v.length * 0.5;
            if (candidateGap < gap) {
              gap = candidateGap;
              leadSpeed = firstAhead.speed;
              if (firstAhead.state === 'waiting_signal' && candidateGap < 6.0) {
                queuedAtSignal = true;
              }
            }
          }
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

      // Accident slowdown on active crash segments
      const onAccidentSeg = Boolean(
        !isEmergency && currLane.segmentId && accidentSegments?.has(currLane.segmentId),
      );
      if (onAccidentSeg) {
        leadSpeed = Math.min(leadSpeed, 2.2);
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
          const exitBucket = laneBuckets.get(exitLaneId);
          if (exitBucket && exitBucket.length > 0) {
            const firstExit = exitBucket[0];
            if (firstExit.speed < 0.8 && firstExit.distOnLane < 6.5) {
              const stopGap = remainingOnCurr - v.length * 0.5 - 0.8;
              if (stopGap < gap) {
                gap = stopGap;
                leadSpeed = 0;
              }
            }
          }
        }
      }

      // Cross-lane 2D intersection & merge proximity yielding (prevents cars passing through each other)
      if (!currLane.isMetro) {
        const fwdX = Math.sin(v.angle);
        const fwdZ = Math.cos(v.angle);
        const rightX = -fwdZ;
        const rightZ = fwdX;
        for (const other of this.vehicles.values()) {
          if (other.id === v.id) continue;
          const otherLaneId = other.route[other.routeIndex];
          if (otherLaneId === currLane.id) continue;
          if (Math.abs(v.y - other.y) > 2.2) continue;

          const otherLane = otherLaneId ? this.laneGraph.lanes.get(otherLaneId) : undefined;
          if (currLane.segmentId && otherLane?.segmentId === currLane.segmentId) {
            continue;
          }
          const dotHeading = Math.sin(other.angle) * fwdX + Math.cos(other.angle) * fwdZ;
          if (currLane.kind === 'segment' && otherLane?.kind === 'segment' && dotHeading < -0.35) {
            continue;
          }

          const dx = other.x - v.x;
          const dz = other.z - v.z;
          const d2 = dx * dx + dz * dz;
          if (d2 > 8.5 * 8.5) continue;

          const fwdProj = dx * fwdX + dz * fwdZ;
          if (fwdProj <= 0.15) continue;

          const latProj = Math.abs(dx * rightX + dz * rightZ);
          if (latProj > 2.15) continue;

          // Deterministic tie-breaker when two crossing vehicles face/block each other at low speed
          if (v.speed < 0.8 && other.speed < 0.8 && (v.id < other.id || v.stuckSeconds > 8)) {
            continue;
          }

          const minCenters = (v.length + other.length) * 0.5 + 1.05;
          const crossGap = fwdProj - minCenters;
          if (crossGap < gap) {
            gap = Math.max(0.05, crossGap);
            leadSpeed = Math.min(leadSpeed, Math.max(0, other.speed * 0.5));
          }
        }
      }

      const v0 = Math.min(v.maxSpeed, currLane.speedLimit);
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

      v.speed = clamp(v.speed + accel * dt, 0, v0);
      v.distOnLane += v.speed * dt;
      v.ageSeconds += dt;

      // Hard physical bumper clamp against lead vehicle on the same lane (prevents telescoping)
      if (idxInBucket >= 0 && idxInBucket + 1 < bucket.length) {
        const ahead = bucket[idxInBucket + 1];
        const maxDist = ahead.distOnLane - (ahead.length * 0.5 + v.length * 0.5 + 0.85);
        if (v.distOnLane > maxDist) {
          v.distOnLane = Math.max(0, Math.min(v.distOnLane, maxDist));
          v.speed = Math.min(v.speed, ahead.speed * 0.9);
        }
      } else {
        const remainingOnCurr = currLane.length - v.distOnLane;
        const nextLaneId = v.route[v.routeIndex + 1];
        if (remainingOnCurr < 0 && nextLaneId) {
          const nextBucket = laneBuckets.get(nextLaneId);
          if (nextBucket && nextBucket.length > 0) {
            const firstAhead = nextBucket[0];
            const enterDist = -remainingOnCurr;
            const maxEnter = firstAhead.distOnLane - (firstAhead.length * 0.5 + v.length * 0.5 + 0.85);
            if (enterDist > maxEnter) {
              v.distOnLane = Math.max(0, Math.min(v.distOnLane, currLane.length + maxEnter));
              v.speed = Math.min(v.speed, firstAhead.speed * 0.9);
            }
          }
        }
      }

      const prevStuck = v.stuckSeconds;
      if (queuedAtSignal) {
        v.stuckSeconds = 0;
      } else if (v.speed < 0.45) {
        v.stuckSeconds += dt;
      } else if (v.speed >= 0.9) {
        v.stuckSeconds = Math.max(0, v.stuckSeconds - dt * 1.8);
      }

      if ((!queuedAtSignal && v.stuckSeconds >= 45) || (v.ageSeconds >= 180 && prevStuck >= 4.5)) {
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

      if (finished) {
        if (v.emergencyIncidentId) {
          v.routeIndex = Math.max(0, v.route.length - 1);
          v.distOnLane = Math.max(0, activeLane.length - 0.5);
          v.speed = 0;
          v.state = 'on_scene';
          const pose = this.sampleVehiclePose(v.route, v.routeIndex, activeLane, v.distOnLane, v.length);
          v.x = pose.x;
          v.y = pose.y;
          v.z = pose.z;
          v.angle = pose.angle;
          v.pitch = pose.pitch;
          continue;
        }
        this.completedTrips += 1;
        this.totalPassengersCarried += v.passengers;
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

  private spawnTrips(
    zones: ZoneSystem,
    services?: ServiceSystem,
    blockedSet?: ReadonlySet<string>,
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
      180,
      Math.max(5, Math.floor(buildingCount * 2.4 * (1 - transitRelief))),
    );
    if (this.vehicles.size >= targetVehicles) return;

    const res: Building[] = [];
    const com: Building[] = [];
    const ind: Building[] = [];
    for (const b of zones.buildings.values()) {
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
      let pair = this.pickOriginDestPair(res, com, ind);
      if (!pair) break;

      let originLot = zones.lots.get(pair.origin.lotId);
      let destLot = zones.lots.get(pair.dest.lotId);
      if (distinctSegCount > 1 && originLot && destLot && originLot.segmentId === destLot.segmentId) {
        for (let retry = 0; retry < 3; retry++) {
          const nextPair = this.pickOriginDestPair(res, com, ind);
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
        kind = rollKind < 0.55 ? 'truck' : rollKind < 0.85 ? 'tanker_truck' : 'garbage_truck';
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
            : kind === 'tanker_truck' || kind === 'garbage_truck'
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
            : kind === 'tanker_truck' || kind === 'garbage_truck'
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
  ): { origin: Building; dest: Building; purpose: TripPurpose } | null {
    const pick = <T>(arr: T[]): T => arr[Math.floor(this.rand() * arr.length)];
    const roll = this.rand();

    if (res.length > 0 && com.length > 0 && roll < 0.34) {
      return { origin: pick(res), dest: pick(com), purpose: 'shop' };
    }
    if (res.length > 0 && ind.length > 0 && roll < 0.62) {
      return { origin: pick(res), dest: pick(ind), purpose: 'commute' };
    }
    if (ind.length > 0 && com.length > 0 && roll < 0.8) {
      return { origin: pick(ind), dest: pick(com), purpose: 'freight' };
    }
    if (res.length > 0 && (com.length > 0 || ind.length > 0)) {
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
    for (const station of stations) {
      let activeFromStation = 0;
      for (const v of this.vehicles.values()) {
        if (v.originBuildingId === station.id && !v.emergencyIncidentId) activeFromStation += 1;
      }
      if (activeFromStation >= 2) continue;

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
    blockedSet?: ReadonlySet<string>,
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
      if (activeBuses >= maxBuses) break;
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
  ): Vehicle | null {
    if (this.laneGraph.lanes.size === 0) {
      this.syncWithRoads(roads);
    }
    const startSegId = station.nearestSegmentId ?? roads.findSegmentNear({ x: station.x, z: station.z }, 32)?.id ?? null;
    if (!startSegId) return null;

    const startCandidates = this.laneGraph.lanesBySegment.get(startSegId);
    if (!startCandidates || startCandidates.length === 0) return null;

    let route: string[] | null = null;
    for (const candLaneId of startCandidates) {
      route = findLanePath(this.laneGraph, candLaneId, targetSegId, 900);
      if (route && route.length > 0) break;
    }
    if (!route || route.length === 0) return null;

    const firstLane = this.laneGraph.lanes.get(route[0]);
    if (!firstLane) return null;

    const initDist = Math.min(2.0, firstLane.length * 0.25);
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
      if (lane.kind !== 'segment') continue;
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
    this.nextVehicleSeq = 1;
    this.syncWithRoads(roads, terrain);
  }
}
