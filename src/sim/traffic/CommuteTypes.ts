export interface MetroTrip {
  from: string;
  to: string;
  /** Morning direction. The same service is taken in reverse after work. */
  feeder?: { from: string; to: string; side: 'home' | 'work' };
}

export interface CommutePair {
  homeId: string;
  workId: string;
  workers: number;
  walk: number;
  bus: number;
  car: number;
  metro?: number;
  metroTrip?: MetroTrip;
  homeStopId?: string;
  transferStopId?: string;
  workStopId?: string;
  /** Estimated one-way distance in map metres. */
  distance: number;
}

export interface CommutePlan {
  workers: number;
  jobs: number;
  pairs: CommutePair[];
}

export interface CommuteFlow {
  hasMetro?: boolean;
  pairs: CommutePair[];
  period: 'morning' | 'evening' | 'offpeak';
  intensity: number;
}

export interface CommuteSummary {
  period: CommuteFlow['period'];
  intensity: number;
  workers: number;
  jobs: number;
  employed: number;
  disconnected: number;
  car: number;
  bus: number;
  transfer: number;
  walk: number;
  activeWalkers: number;
  activeCars: number;
  activeBuses: number;
  activeTrains: number;
  metro: number;
  metroTransfers: number;
  topRoutes: Array<{
    homeId: string;
    workId: string;
    workers: number;
    distance: number;
    homeX: number;
    homeZ: number;
    workX: number;
    workZ: number;
  }>;
}

export const EMPTY_COMMUTE: CommuteSummary = {
  period: 'offpeak', intensity: 0,
  workers: 0, jobs: 0, employed: 0, disconnected: 0,
  metro: 0, activeTrains: 0, metroTransfers: 0, car: 0, bus: 0, transfer: 0, walk: 0, activeWalkers: 0, activeCars: 0, activeBuses: 0, topRoutes: [],
};
