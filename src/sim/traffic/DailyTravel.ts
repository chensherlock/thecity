import type { SimClockSnapshot } from '../SimClock';
import type { ZoneSystem } from '../zoning/ZoneSystem';
import type { Vehicle } from './TrafficSystem';
import type { ServiceBuilding } from '../services/ServiceTypes';
import type { ServiceSystem } from '../services/ServiceSystem';
import { releaseParking } from './DriverParking';

export interface Driver {
  home: string;
  work: string;
  day: number;
  stop?: string;
  parking?: { siteId: string; carId: string };
  stage: 'work' | 'shopping' | 'home';
  ready: number;
}

export const EMPTY_DAY = { arrived: 0, shopping: 0, returned: 0, diverted: 0 };

// A vehicle that reached work retains its home assignment even when the planner
// later reallocates jobs. Trips that were not individually simulated still use
// the aggregate evening demand.
export class DailyTravel {
  public totals = { ...EMPTY_DAY };
  public day = 0;
  public minute = 0;
  private waiting: Driver[] = [];
  private reserved = new Map<string, number>();

  clock(clock: SimClockSnapshot, services?: ServiceSystem) {
    if (this.day !== clock.day) {
      // A late shopper may still be waiting for the last leg after midnight.
      const late: Driver[] = [];
      for (const driver of this.waiting) {
        if (driver.day === clock.day - 1 && clock.hour < 6) late.push(driver);
        else releaseParking(driver, services);
      }
      this.reset();
      this.day = clock.day;
      this.waiting = late.map(d => ({ ...d, ready: Math.max(0, d.ready - 1440) }));
    }
    // A saturated road network may have prevented a departure all night.
    // Expire those holds even if no new vehicle can spawn this morning.
    if (this.minute < 360 && clock.hour >= 6) {
      this.waiting = this.waiting.filter(driver => {
        if (driver.day === this.day) return true;
        releaseParking(driver, services);
        return false;
      });
    }
    this.minute = clock.hour * 60 + clock.minute;
  }

  reset() {
    this.day = this.minute = 0;
    this.totals = { ...EMPTY_DAY };
    this.waiting = [];
    this.reserved.clear();
  }

  save() {
    return { day: this.day, minute: this.minute, totals: this.totals, waiting: this.waiting,
      reserved: Array.from(this.reserved.entries()) };
  }

  load(data?: ReturnType<DailyTravel['save']>) {
    this.reset();
    if (!data) return;
    this.day = data.day;
    this.minute = data.minute;
    this.totals = data.totals;
    this.waiting = data.waiting;
    this.reserved = new Map(data.reserved);
  }

  remaining(key: string, count: number) {
    return Math.max(0, count - (this.reserved.get(key) ?? 0));
  }

  arrive(v: Vehicle, site?: ServiceBuilding, slotIndex?: number) {
    if (!this.day || v.kind === 'bus') return;
    const driver = v.driver;
    if (driver) {
      if (driver.day < this.day - 1) return;
      if (driver.stage === 'shopping') {
        if (driver.day === this.day) this.totals.shopping++;
        this.waiting.push({ ...driver, ready: this.minute + 30 });
      } else if (driver.stage === 'home' && driver.day === this.day) this.totals.returned++;
    } else if (v.commutePeriod === 'morning' && this.minute < 16 * 60) {
      const home = v.originBuildingId;
      const work = v.destBuildingId;
      const key = home + '>' + work;
      this.reserved.set(key, (this.reserved.get(key) ?? 0) + 1);
      const index = this.totals.arrived++;
      const arriving: Driver = { home, work, day: this.day, stage: 'work', ready: 16 * 60 + (index * 37) % 150 };
      const car = site?.parkedCars?.find(c => c.slotIndex === slotIndex);
      if (site && car) {
        car.commuter = { home, work, id: v.id };
        arriving.parking = { siteId: site.id, carId: v.id };
      }
      this.waiting.push(arriving);
    }
  }

  dispatch(zones: ZoneSystem, spawn: (from: string, to: string, driver: Driver) => boolean, services?: ServiceSystem,
    openings?: ReadonlyMap<string, number>) {
    if (!this.waiting.length || (this.minute >= 6 * 60 && this.minute < 16 * 60)) return;
    for (let i = 0; i < this.waiting.length; i++) {
      const d = this.waiting[i];
      if (d.ready > this.minute) continue;
      const from = d.stop ?? d.work;
      const start = zones.buildings.get(from);
      const home = zones.buildings.get(d.home);
      if (!start || !home || (d.day !== this.day && this.minute >= 6 * 60)) {
        releaseParking(d, services);
        this.waiting.splice(i--, 1);
        continue;
      }
      // Every third tracked driver tries a grocery stop with a modest detour.
      if (d.day === this.day && !d.stop && d.ready % 3 === 0 && this.minute < 19 * 60) {
        let best = Math.hypot(start.x - home.x, start.z - home.z) + 50;
        let shop: string | undefined;
        for (const b of zones.buildings.values()) {
          if (b.zone !== 'commercial' || b.id === from || !(openings?.get(b.id) ?? b.jobs)) continue;
          const distance = Math.hypot(start.x - b.x, start.z - b.z) + Math.hypot(home.x - b.x, home.z - b.z);
          if (distance < best) { best = distance; shop = b.id; }
        }
        if (shop && spawn(from, shop, { ...d, stage: 'shopping', stop: shop })) {
          this.waiting.splice(i, 1);
          return;
        }
      }
      if (spawn(from, d.home, { ...d, stage: 'home' })) this.waiting.splice(i, 1);
      else {
        // Retry after a short delay without starving workers behind this one.
        this.waiting.splice(i, 1);
        this.waiting.push({ ...d, ready: this.minute + 3 });
      }
      return;
    }
  }
}
