import type { ZoneSystem } from '../zoning/ZoneSystem';
import type { ServiceSystem } from '../services/ServiceSystem';
import { SERVICE_SPECS } from '../services/ServiceTypes';
import type { Vehicle } from './TrafficSystem';
import { index, nearest, type Site } from './SiteIndex';
import type { Vec2 } from '../road/RoadTypes';

export type Activity = 'school' | 'dismissal' | 'delivery';
export const EMPTY_ACTIVITIES = {
  assigned: 0, atSchool: 0, returned: 0, schoolBuses: 0, trucks: 0, deliveries: 0, pending: 0,
};
interface Journey { from: string; to: string; riders: number }
type RecordOfTrips = Record<string, number>;
type Source = Vec2 & { id: string; remaining: number; road?: string | null };

// The plan is derived from buildings. Only completed visits and live vehicles
// belong to the save, so failed trips leave their request available for retry.
export class CityActivities {
  private homes = new Map<string, Journey>();
  private orders = new Map<string, Journey>();
  private components?: Map<string, Set<string>>;
  private day = 0;
  private present: RecordOfTrips = {};
  private returned: RecordOfTrips = {};
  private delivered: RecordOfTrips = {};
  private cursor = 0;
  private assigned = 0;

  attendance(home: string) {
    return this.present[home + '>' + this.schoolFor(home)] ?? 0;
  }

  schoolFor(home: string) { return this.homes.get(home)?.to; }

  save() {
    return { day: this.day, present: this.present, returned: this.returned, delivered: this.delivered,
      cursor: this.cursor };
  }

  load(data?: ReturnType<CityActivities['save']>) {
    this.day = data?.day ?? 0;
    this.present = data?.present ?? {};
    this.returned = data?.returned ?? {};
    this.delivered = data?.delivered ?? {};
    this.cursor = data?.cursor ?? 0;
    this.components = undefined;
    this.homes.clear();
    this.orders.clear();
    this.assigned = 0;
  }

  update(zones: ZoneSystem, services: ServiceSystem,
    components: Map<string, Set<string>>) {
    if (this.components === components) return;
    this.components = components;
    this.homes.clear();
    this.orders.clear();
    this.assigned = 0;
    const schools: Source[] = [];
    const factories: Source[] = [];
    for (const s of services.buildings.values()) {
      if (s.type === 'school') schools.push({ id: s.id, x: s.x, z: s.z, remaining: 180, road: s.nearestSegmentId });
    }
    for (const b of zones.buildings.values()) {
      const jobs = b.jobs;
      if (b.zone === 'industrial' && jobs) factories.push({ id: b.id, x: b.x, z: b.z,
        remaining: Math.ceil(jobs / 5), road: zones.lots.get(b.lotId)?.segmentId });
    }
    function byComponent(sources: Source[]) {
      const groups = new Map<string, Site[]>();
      for (const s of sources) {
        if (!s.road) continue;
        for (const id of components.get(s.road) ?? []) {
          const sites = groups.get(id) ?? [];
          sites.push(s);
          groups.set(id, sites);
        }
      }
      return new Map(Array.from(groups, ([id, sites]) => [id, index(sites)] as const));
    }
    const suppliers = byComponent(factories);
    const campuses = byComponent(schools);
    function assign(target: Vec2, road: string | undefined, sources: ReturnType<typeof byComponent>,
      need: number, range: number) {
      if (!road) return;
      let best: Site | undefined;
      for (const id of components.get(road) ?? []) {
        const site = nearest(sources.get(id), target, range, undefined, need);
        if (site) {
          best = site;
          range = Math.hypot(site.x - target.x, site.z - target.z);
        }
      }
      if (best) best.remaining -= need;
      return best;
    }
    for (const b of zones.buildings.values()) {
      const road = zones.lots.get(b.lotId)?.segmentId;
      const riders = b.zone === 'residential' ? Math.round(b.residents / 5) : 0;
      if (riders) {
        const school = assign(b, road, campuses, riders, SERVICE_SPECS.school.coverageRadius);
        if (!school) continue;
        this.assigned += riders;
        this.homes.set(b.id, { from: b.id, to: school.id, riders });
      } else if (b.zone === 'commercial' && b.jobs) {
        const supplier = assign(b, road, suppliers, 1, Infinity);
        this.orders.set(b.id, { from: supplier?.id ?? '', to: b.id, riders: 0 });
      }
    }
  }

  arrive(v: Vehicle) {
    if (v.activity === 'delivery') {
      // Freight is still valid after midnight, unlike yesterday's school roster.
      if (this.orders.has(v.destBuildingId)) this.delivered[v.destBuildingId] = 1;
      return;
    }
    if (v.activityDay !== this.day) return;
    if (v.activity === 'school') {
      const key = v.originBuildingId + '>' + v.destBuildingId;
      this.present[key] = (this.present[key] ?? 0) + v.passengers;
    } else if (v.activity === 'dismissal') {
      const key = v.destBuildingId + '>' + v.originBuildingId;
      this.returned[key] = (this.returned[key] ?? 0) + v.passengers;
    }
  }

  dispatch(day: number, minute: number, vehicles: Map<string, Vehicle>, capacity: number,
    spawn: (trip: Journey, activity: Activity) => number) {
    if (!day) return;
    if (this.day !== day) this.loadDay(day);
    if (vehicles.size >= capacity || minute < 360 || minute >= 1260) return;
    const school = minute >= 420 && minute < 600;
    const dismissal = minute >= 900 && minute < 1140;
    const busy = new Set<string>();
    let active = 0;
    for (const v of vehicles.values()) {
      if (!v.activity) continue;
      active++;
      busy.add(v.activity === 'school' ? v.originBuildingId : v.destBuildingId);
    }
    if (active >= Math.ceil(capacity * 0.2)) return;
    // Rotate priority between school runs and deliveries when both are due.
    const schoolRun = () => {
      if (!school && !dismissal) return false;
      for (const [home, trip] of this.homes) {
        if (busy.has(home)) continue;
        const key = home + '>' + trip.to;
        const arrived = this.present[key] ?? 0;
        const riders = school ? trip.riders - arrived : arrived - (this.returned[key] ?? 0);
        if (riders <= 0) continue;
        if (spawn(school ? { ...trip, riders } : { from: trip.to, to: home, riders },
          school ? 'school' : 'dismissal')) return true;
      }
      return false;
    };
    const freightFirst = this.cursor++ % 3 === 0;
    if (!freightFirst && schoolRun()) return;
    for (const [shop, trip] of this.orders) {
      if (trip.from && !busy.has(shop) && !this.delivered[shop] &&
          spawn(trip, 'delivery')) return;
    }
    if (freightFirst) schoolRun();
  }

  private loadDay(day: number) {
    this.day = day;
    this.present = {};
    this.returned = {};
    this.delivered = {};
    this.cursor = 0;
  }

  snapshot(vehicles: Map<string, Vehicle>) {
    const result = { ...EMPTY_ACTIVITIES, assigned: this.assigned };
    for (const v of vehicles.values()) {
      if (v.activity === 'delivery') result.trucks++;
      else if (v.activity) result.schoolBuses++;
    }
    for (const shop of this.orders.keys()) if (!this.delivered[shop]) result.pending++;
    result.deliveries = Object.keys(this.delivered).length;
    result.returned = Object.values(this.returned).reduce((a, b) => a + b, 0);
    result.atSchool = Object.values(this.present).reduce((a, b) => a + b, 0) - result.returned;
    for (const v of vehicles.values()) {
      if (v.activity === 'dismissal' && v.activityDay === this.day) result.atSchool -= v.passengers;
    }
    return result;
  }
}
