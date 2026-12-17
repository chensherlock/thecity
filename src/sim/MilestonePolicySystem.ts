export type PolicyId =
  | 'high_density_upzone'
  | 'free_public_transit'
  | 'smart_utility_grid'
  | 'tech_innovation_grant'
  | 'tourism_campaign';

export interface PolicySpec {
  id: PolicyId;
  label: string;
  subtitle: string;
  weeklyCost: number;
}

export interface MilestoneSpec {
  id: string;
  tier: number;
  label: string;
  requiredPopulation: number;
  rewardTreasury: number;
  perkText: string;
}

export interface PolicyEffects {
  upgradeSpeedMult: number;
  lv5LandValueThreshold: number;
  happinessBonus: number;
  utilityRadiusMult: number;
  utilitySupplyMult: number;
  demandBonusR: number;
  demandBonusC: number;
  demandBonusI: number;
  taxBonusMult: number;
  tourismBonusMult: number;
  weeklyPolicyUpkeep: number;
}

export interface MilestonePolicySnapshot {
  currentTierLabel: string;
  currentTier: number;
  unlockedIds: string[];
  nextMilestone: MilestoneSpec | null;
  activePolicies: PolicyId[];
  weeklyPolicyUpkeep: number;
  latestNotification: string | null;
}

export const CITY_MILESTONES: MilestoneSpec[] = [
  {
    id: 'hamlet',
    tier: 1,
    label: '新興聚落',
    requiredPopulation: 25,
    rewardTreasury: 8000,
    perkText: '獎勵 $8,000 市政建設金',
  },
  {
    id: 'town',
    tier: 2,
    label: '繁榮市鎮',
    requiredPopulation: 80,
    rewardTreasury: 15000,
    perkText: '獎勵 $15,000 · 解鎖進階成長動能',
  },
  {
    id: 'city',
    tier: 3,
    label: '現代都市',
    requiredPopulation: 200,
    rewardTreasury: 30000,
    perkText: '獎勵 $30,000 · 摩天商辦加速成形',
  },
  {
    id: 'metropolis',
    tier: 4,
    label: '區域都會',
    requiredPopulation: 450,
    rewardTreasury: 60000,
    perkText: '獎勵 $60,000 · 區域樞紐紅利提升',
  },
  {
    id: 'megacity',
    tier: 5,
    label: '國際大城',
    requiredPopulation: 900,
    rewardTreasury: 120000,
    perkText: '獎勵 $120,000 · 超高摩天雲集',
  },
  {
    id: 'megalopolis',
    tier: 6,
    label: '超級都會',
    requiredPopulation: 1800,
    rewardTreasury: 250000,
    perkText: '獎勵 $250,000 · 頂尖世界級都會',
  },
];

export const CITY_POLICIES: PolicySpec[] = [
  {
    id: 'high_density_upzone',
    label: '高密度都更獎勵',
    subtitle: '建築升級 +60%，降低 Lv.5 超高摩天樓門檻',
    weeklyCost: 180,
  },
  {
    id: 'free_public_transit',
    label: '大眾運輸免費',
    subtitle: '滿意度 +6，帶動住商需求。有公車接駁的通勤路線約四成開車者改搭公車',
    weeklyCost: 240,
  },
  {
    id: 'smart_utility_grid',
    label: '智慧電網與增壓供水',
    subtitle: '水電覆蓋半徑 +45%、總供給量 +15%',
    weeklyCost: 260,
  },
  {
    id: 'tech_innovation_grant',
    label: '高科技與教育補助',
    subtitle: '商工需求 +0.18、高階稅收 +12%',
    weeklyCost: 220,
  },
  {
    id: 'tourism_campaign',
    label: '國際觀光推廣',
    subtitle: '地標與海空旅客收益 +45%、商業需求 +0.14',
    weeklyCost: 160,
  },
];

/**
 * Pure TypeScript city progression milestones and toggleable municipal policies.
 */
export class MilestonePolicySystem {
  public readonly unlockedIds = new Set<string>();
  public readonly activePolicies = new Set<PolicyId>();
  public latestNotification: string | null = null;
  private notificationTimer = 0;
  private pendingUnlockChimes = 0;

  public reset(): void {
    this.unlockedIds.clear();
    this.activePolicies.clear();
    this.latestNotification = null;
    this.notificationTimer = 0;
    this.pendingUnlockChimes = 0;
  }

  public togglePolicy(id: PolicyId): boolean {
    if (this.activePolicies.has(id)) {
      this.activePolicies.delete(id);
      return false;
    }
    this.activePolicies.add(id);
    return true;
  }

  public setPolicy(id: PolicyId, enabled: boolean): void {
    if (enabled) this.activePolicies.add(id);
    else this.activePolicies.delete(id);
  }

  public evaluate(population: number, dt = 0): { rewardTreasury: number; unlocked: MilestoneSpec[] } {
    if (this.notificationTimer > 0 && dt > 0) {
      this.notificationTimer = Math.max(0, this.notificationTimer - dt);
      if (this.notificationTimer === 0) {
        this.latestNotification = null;
      }
    }

    let rewardTreasury = 0;
    const unlocked: MilestoneSpec[] = [];
    for (const m of CITY_MILESTONES) {
      if (!this.unlockedIds.has(m.id) && population >= m.requiredPopulation) {
        this.unlockedIds.add(m.id);
        rewardTreasury += m.rewardTreasury;
        unlocked.push(m);
        this.latestNotification = `達成里程碑「${m.label}」(${m.requiredPopulation} 人) · 獲得 $${m.rewardTreasury.toLocaleString()}`;
        this.notificationTimer = 9;
        this.pendingUnlockChimes += 1;
      }
    }
    return { rewardTreasury, unlocked };
  }

  public consumeUnlockChime(): boolean {
    if (this.pendingUnlockChimes > 0) {
      this.pendingUnlockChimes -= 1;
      return true;
    }
    return false;
  }

  public getPolicyEffects(): PolicyEffects {
    const highDensity = this.activePolicies.has('high_density_upzone');
    const freeTransit = this.activePolicies.has('free_public_transit');
    const smartGrid = this.activePolicies.has('smart_utility_grid');
    const techGrant = this.activePolicies.has('tech_innovation_grant');
    const tourism = this.activePolicies.has('tourism_campaign');

    let weeklyPolicyUpkeep = 0;
    for (const p of CITY_POLICIES) {
      if (this.activePolicies.has(p.id)) {
        weeklyPolicyUpkeep += p.weeklyCost;
      }
    }

    return {
      upgradeSpeedMult: highDensity ? 1.6 : 1.0,
      lv5LandValueThreshold: highDensity ? 50 : 62,
      happinessBonus: freeTransit ? 6 : 0,
      utilityRadiusMult: smartGrid ? 1.45 : 1.0,
      utilitySupplyMult: smartGrid ? 1.15 : 1.0,
      demandBonusR: (freeTransit ? 0.08 : 0) + (highDensity ? 0.06 : 0),
      demandBonusC: (freeTransit ? 0.06 : 0) + (techGrant ? 0.14 : 0) + (tourism ? 0.14 : 0),
      demandBonusI: techGrant ? 0.18 : 0,
      taxBonusMult: techGrant ? 1.12 : 1.0,
      tourismBonusMult: tourism ? 1.45 : 1.0,
      weeklyPolicyUpkeep,
    };
  }

  public exportState(): { unlockedIds: string[]; activePolicies: PolicyId[] } {
    return {
      unlockedIds: Array.from(this.unlockedIds),
      activePolicies: Array.from(this.activePolicies),
    };
  }

  public loadState(data?: { unlockedIds?: string[]; activePolicies?: PolicyId[] }): void {
    this.reset();
    if (!data) return;
    if (Array.isArray(data.unlockedIds)) {
      for (const id of data.unlockedIds) this.unlockedIds.add(id);
    }
    if (Array.isArray(data.activePolicies)) {
      for (const pid of data.activePolicies) this.activePolicies.add(pid);
    }
  }

  public getSnapshot(): MilestonePolicySnapshot {
    let currentTier = 0;
    let currentTierLabel = '開拓村莊';
    let nextMilestone: MilestoneSpec | null = null;
    for (const m of CITY_MILESTONES) {
      if (this.unlockedIds.has(m.id)) {
        currentTier = m.tier;
        currentTierLabel = m.label;
      } else if (!nextMilestone) {
        nextMilestone = m;
      }
    }
    return {
      currentTierLabel,
      currentTier,
      unlockedIds: Array.from(this.unlockedIds),
      nextMilestone,
      activePolicies: Array.from(this.activePolicies),
      weeklyPolicyUpkeep: this.getPolicyEffects().weeklyPolicyUpkeep,
      latestNotification: this.latestNotification,
    };
  }
}
