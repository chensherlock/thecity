import type { WorldSnapshot } from './WorldState';
import type { OverlayMode } from './services/ServiceTypes';

export interface CityAdvice {
  id: string;
  priority: 'urgent' | 'watch' | 'plan';
  title: string;
  detail: string;
  action?: Exclude<OverlayMode, 'none' | 'land_value'> | 'budget' | 'commute';
}

const rank = { urgent: 0, watch: 1, plan: 2 };

export function getCommuteTip({ commute, congestion, floodedRoadCount, travel, parking, transit }: WorldSnapshot): string {
  if (floodedRoadCount) return '先檢查淹水路段，沿高地規劃替代道路，避免通勤車流中斷。';
  if (!commute.workers) return '沿路劃設住宅區，等居民入住後再查看通勤需求。';
  if (commute.disconnected > 0) return '先接通住宅區與有空缺的工商區，讓居民能沿道路到達職場。';
  if (commute.workers > commute.jobs) return '在住宅區可通達的道路旁劃設商業或工業區，增加工作機會。';
  if (travel.delayed) return '事故正在影響車流。查看交通瓶頸，讓警車能抵達現場疏導並保留替代路線。';
  if (travel.waiting) return '有乘客在轉乘站候車。若長時間排隊，檢查接續路線是否中斷，或縮短發車間隔。';
  if (transit.routes.some(r => r.enabled && !r.connected)) return '公車路線中斷。請確認站點仍在，並檢查單行道和路口禁轉。';
  if (commute.transfer > 0) return '可將繁忙住宅區與職場設在同一條公車線上，減少轉乘等待。';
  if (parking.overflow && commute.bus > 0) return '職場附近公共車位不足。可增設停車場，或啟用免費大眾運輸吸引更多人搭公車。';
  if (commute.car > commute.employed / 2) return '過半通勤者開車。優先在最繁忙路線的住宅和職場兩端設公車站。';
  if (congestion >= 0.45) return '開啟交通圖層檢查瓶頸，為繁忙路段增設平行道路。';
  return '早上 7–10 時、傍晚 16–19 時查看交通圖層，確認上下班車流是否順暢。';
}

export function getCityAdvice(city: WorldSnapshot): CityAdvice[] {
  const { utilities: u, housing: h, budget, cheat, demand } = city;
  const items: CityAdvice[] = [];
  const add = (id: string, priority: CityAdvice['priority'], title: string, detail: string, action?: CityAdvice['action']) =>
    items.push({ id, priority, title, detail, action });

  if (city.floodedRoadCount > 0) {
    add('flood', 'urgent', `${city.floodedRoadCount} 段道路淹水`,
      `其中 ${city.floodedTunnelCount} 段為隧道。檢查受阻路段，沿高地規劃替代路線。`, 'traffic');
  }

  if (!(cheat.enabled && cheat.infiniteUtilities)) {
    const powerGap = u.powerDemand - u.powerSupply;
    const waterGap = u.waterDemand - u.waterSupply;
    if (powerGap > 0) {
      add('power', 'urgent', `缺電 ${powerGap} MW`, '在缺電區附近增設發電設施，確認道路連通。', 'power');
    } else if (u.unpoweredCount > 0) {
      add('power', 'urgent', `${u.unpoweredCount} 棟未通電`, '全市電量足夠，請檢查供電範圍與斷開的道路。', 'power');
    }
    if (waterGap > 0) {
      add('water', 'urgent', `缺水 ${waterGap} kL`, '沿岸可建淨水場，內陸可打井。水塔只能儲水。', 'water');
    } else if (u.unwateredCount > 0) {
      add('water', 'urgent', `${u.unwateredCount} 棟未供水`, '全市水量足夠，請檢查供水範圍與道路連接。', 'water');
    }
    if (u.wasteProduced > u.wasteCapacity) {
      add('waste', 'watch', `垃圾處理量不足 ${u.wasteProduced - u.wasteCapacity}`,
        '在遠離住宅的道路旁增設焚化爐，減少污染影響。', 'budget');
    }
  }

  if (budget.netIncome < 0 && !(cheat.enabled && cheat.unlimitedMoney)) {
    const loss = -budget.netIncome;
    const weeks = Math.floor(city.treasury / loss);
    const time = weeks ? `約可支應 ${weeks} 週` : '不足一週';
    add('deficit', weeks < 2 ? 'urgent' : 'watch', `每週赤字 $${loss.toLocaleString('zh-TW')}`,
      `維持目前收支，市庫${time}。先檢查維護費與政策支出。`, 'budget');
  }

  const vacancy = h.capacity > 0 ? h.vacant / h.capacity : 0;
  const housingStress = h.abandoned > 0 || h.declining > 0 || h.netMigration < 0 || vacancy >= 0.2;
  if (housingStress) {
    const migration = h.netMigration < 0 ? `近期淨遷出 ${-h.netMigration} 人。` : '';
    add('housing', 'watch', `住宅空置率 ${Math.round(vacancy * 100)}%`,
      `${migration}衰退 ${h.declining} 棟、廢棄 ${h.abandoned} 棟。暫緩住宅擴張，先補足現有社區服務。`, 'services');
  }
  if (city.population > 0 && city.happiness < 60) {
    add('happiness', 'watch', `滿意度 ${Math.round(city.happiness)}%`,
      '查看服務薄弱區，優先補足醫療與公園，再檢查住宅稅率。', 'services');
  }
  if (city.commute.disconnected > 0) {
    add('commute', 'watch', `${city.commute.disconnected} 人因道路不通而無法就業`,
      '連接住宅區和有職缺的工商區，讓居民能抵達工作地點。', 'commute');
  }
  if (city.congestion >= 0.45) {
    add('traffic', 'watch', `平均車道占用率 ${Math.round(city.congestion * 100)}%`,
      '找出壅塞路段，增設平行道路或公車站分流。', 'traffic');
  }

  if (!city.roadCount) {
    add('road', 'plan', '建造第一條道路', '在平坦陸地鋪設雙線道路，沿路劃設住宅區。');
  } else if (!items.some(item => item.priority === 'urgent')) {
    const zones = [
      { label: '住宅', value: housingStress ? 0 : demand.residential },
      { label: '商業', value: demand.commercial },
      { label: '工業', value: demand.industrial },
    ];
    const best = zones.reduce((a, b) => a.value >= b.value ? a : b);
    if (best.value > 0.05) {
      add('growth', 'plan', `${best.label}需求 +${Math.round(best.value * 1000) / 10}%`,
        `在水電充足的道路旁少量劃設${best.label}區，再觀察需求變化。`);
    }
  }
  return items.sort((a, b) => rank[a.priority] - rank[b.priority]);
}
