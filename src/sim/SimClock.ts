export type SimSpeed = 0 | 1 | 2 | 4 | 8 | 16;

export interface SimClockSnapshot {
  tick: number;
  day: number;
  hour: number;
  minute: number;
  /** 0.0 (midnight) to 1.0 (next midnight) */
  dayProgress: number;
  speed: SimSpeed;
  formattedTime: string;
  formattedDate: string;
}

/**
 * Fixed-timestep simulation clock decoupled from frame rate.
 * Base rate: 10 ticks/sec. 1 in-game day = 2400 ticks (4 real minutes at 1x).
 */
export class SimClock {
  public static readonly TICKS_PER_SECOND = 10;
  public static readonly FIXED_DT = 1 / SimClock.TICKS_PER_SECOND;
  public static readonly TICKS_PER_DAY = 2400;

  private tickCount = 0;
  private speed: SimSpeed = 1;
  private accumulator = 0;
  /** Start at 09:30 AM on Day 1 for warm morning light */
  private readonly initialOffsetTicks = Math.floor((9.5 / 24) * SimClock.TICKS_PER_DAY);

  public getSpeed(): SimSpeed {
    return this.speed;
  }

  public setSpeed(speed: SimSpeed): void {
    this.speed = speed;
    if (speed === 0) {
      this.accumulator = 0;
    }
  }

  public getTick(): number {
    return this.tickCount;
  }

  public setTick(tick: number): void {
    this.tickCount = Math.max(0, Math.floor(tick));
    this.accumulator = 0;
  }

  /** Interpolation fraction [0..1] between fixed ticks for smooth 60 FPS rendering */
  public getAlpha(): number {
    if (this.speed === 0) return 1;
    return Math.max(0, Math.min(1, this.accumulator / SimClock.FIXED_DT));
  }

  /**
   * Advances the clock by real-world delta seconds and invokes `onTick`
   * for each fixed simulation step due. Returns number of ticks executed.
   */
  public advance(realDeltaSeconds: number, onTick: (dt: number, tick: number) => void): number {
    if (this.speed === 0) return 0;

    // Clamp huge deltas (e.g. tab backgrounded) to avoid spiral of death
    const clampedDelta = Math.min(realDeltaSeconds, 0.25);
    this.accumulator += clampedDelta * this.speed;

    let steps = 0;
    const maxStepsPerFrame = Math.max(8, this.speed);
    // Repeated subtraction at 16x can leave 0.0999999999999998s for the last tick.
    while (this.accumulator + 1e-12 >= SimClock.FIXED_DT && steps < maxStepsPerFrame) {
      this.accumulator = Math.max(0, this.accumulator - SimClock.FIXED_DT);
      this.tickCount += 1;
      onTick(SimClock.FIXED_DT, this.tickCount);
      steps += 1;
    }
    if (steps === maxStepsPerFrame && this.accumulator > SimClock.FIXED_DT) {
      this.accumulator = SimClock.FIXED_DT;
    }
    return steps;
  }

  public getSnapshot(): SimClockSnapshot {
    const totalTicks = this.tickCount + this.initialOffsetTicks;
    const day = Math.floor(totalTicks / SimClock.TICKS_PER_DAY) + 1;
    const dayTicks = totalTicks % SimClock.TICKS_PER_DAY;
    const dayProgress = dayTicks / SimClock.TICKS_PER_DAY;

    const totalMinutes = Math.floor((dayTicks * 1440) / SimClock.TICKS_PER_DAY);
    const hour = Math.floor(totalMinutes / 60);
    const minute = totalMinutes % 60;

    const hh = String(hour).padStart(2, '0');
    const mm = String(minute).padStart(2, '0');

    return {
      tick: this.tickCount,
      day,
      hour,
      minute,
      dayProgress,
      speed: this.speed,
      formattedTime: `${hh}:${mm}`,
      formattedDate: `第 ${day} 天`,
    };
  }
}
