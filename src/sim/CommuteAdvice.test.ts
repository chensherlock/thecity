import { describe, expect, it } from 'vitest';
import { getCityAdvice, getCommuteTip } from './CityAdvisor';
import { WorldState } from './WorldState';
import { EMPTY_COMMUTE } from './traffic/CommuteTypes';

describe('Commute advice', () => {
  it('prioritizes unreachable jobs over new jobs and links to the commute panel', () => {
    const snapshot = {
      ...new WorldState().getSnapshot(),
      commute: { ...EMPTY_COMMUTE, workers: 50, jobs: 35, disconnected: 10 },
    };
    expect(getCommuteTip(snapshot)).toContain('接通');
    expect(getCityAdvice(snapshot).find(item => item.id === 'commute')).toMatchObject({
      title: '10 人因道路不通而無法就業',
      action: 'commute',
    });
    snapshot.commute.disconnected = 0;
    expect(getCommuteTip(snapshot)).toContain('工作機會');
    expect(getCityAdvice(snapshot).some(item => item.id === 'commute')).toBe(false);
  });

  it('recommends a connection for waiting riders and prioritizes crash delays', () => {
    const city = new WorldState().getSnapshot();
    city.commute = { ...EMPTY_COMMUTE, workers: 20, jobs: 25, employed: 20, car: 11, bus: 9, transfer: 9 };
    expect(getCommuteTip(city)).toContain('同一條');
    city.travel.waiting = 9;
    expect(getCommuteTip(city)).toContain('候車');
    city.travel.delayed = 3;
    expect(getCommuteTip(city)).toContain('事故');
  });

  it('suggests bus stops for car-heavy routes and gives flooding precedence', () => {
    const snapshot = {
      ...new WorldState().getSnapshot(),
      commute: { ...EMPTY_COMMUTE, workers: 40, jobs: 40, employed: 40, walk: 5, car: 35 },
    };
    expect(getCommuteTip(snapshot)).toContain('公車站');
    snapshot.floodedRoadCount = 1;
    expect(getCommuteTip(snapshot)).toContain('淹水');
  });
});
