export type ZoneType = 'none' | 'residential' | 'commercial' | 'industrial';
export type ActiveZoneType = Exclude<ZoneType, 'none'>;

export type ZoneBrushMode = 'paint' | 'unzone';
export type ZoneBrushSize = 'sm' | 'md' | 'lg';

export const LOT_SIZE = 7.2;
export const LOT_SPACING = 7.8;

export const ZONE_BRUSH_RADII: Record<ZoneBrushSize, number> = {
  sm: 6,
  md: 11,
  lg: 18,
};

export interface Lot {
  id: string;
  segmentId: string;
  side: -1 | 1;
  x: number;
  y: number;
  z: number;
  angle: number;
  width: number;
  depth: number;
  zone: ZoneType;
  buildingId: string | null;
}

export const RESIDENTS_PER_JOB = 1.45;

export type BuildingLevel = 1 | 2 | 3 | 4 | 5;

export interface Building {
  id: string;
  lotId: string;
  zone: ActiveZoneType;
  level: BuildingLevel;
  variant: number;
  x: number;
  y: number;
  z: number;
  angle: number;
  width: number;
  depth: number;
  progress: number;
  ageTicks: number;
  residents: number;
  /** Fractional residential occupancy retained between migration updates. */
  occupancy?: number;
  declineTicks?: number;
  abandoned?: boolean;
  jobs: number;
}

export const BUILDING_VARIANTS_PER_LEVEL = 6;

export const BUILDING_STYLE_NAMES: Record<
  ActiveZoneType,
  Record<BuildingLevel, [string, string, string, string, string, string]>
> = {
  residential: {
    1: [
      '經典山牆農舍',
      'L 型庭院洋房',
      '現代平頂日光宅',
      'A 字斜頂木屋',
      '都會磚造聯排別墅',
      '鄉村車庫庭園宅',
    ],
    2: [
      '歐風四角頂透天',
      '雙拼彩色連棟屋',
      '階梯露台公寓',
      '木格柵日系集合宅',
      'SimCity 褐石街屋',
      '中庭天井花園宅',
    ],
    3: [
      '空中花園公寓',
      '雙塔天橋公寓',
      '圓角現代住宅塔',
      '錯層陽台綠建築',
      '新古典星級豪宅',
      '未來膠囊生態大廈',
    ],
    4: [
      '雲端天際住宅塔',
      '百層玻璃全景宅邸',
      '垂直森林摩天公寓',
      '雙子天橋雲邸',
      '新裝飾皇冠摩天樓',
      '未來螺旋生態高塔',
    ],
    5: [
      '星際雲霄超級住宅塔',
      '雙峰天際空中官邸',
      '翡翠天空生態巨塔',
      '黃金皇冠百層地標宅',
      '鑽石螺旋全景超高塔',
      '極光玻璃巨型雲端城',
    ],
  },
  commercial: {
    1: [
      '轉角精品店',
      '露天咖啡館',
      '歐風烘焙坊',
      '街角便利商店',
      '復古霓虹小戲院',
      '街區加油補給站',
    ],
    2: [
      '復古騎樓商辦',
      '玻璃中庭藝廊',
      '裝飾藝術百貨',
      '街角餐酒館大樓',
      '星級商務旅店',
      '都會銀行與證券行',
    ],
    3: [
      '階梯玻璃百貨',
      '斜頂現代摩天樓',
      '尖頂金融大廈',
      '露台科技總部',
      '帝國雙尖頂摩天塔',
      '環球媒體中心大廈',
    ],
    4: [
      '國際金融雲頂中心',
      '101 節節高升摩天塔',
      '鑽石切面超高商辦',
      '雙翼空中走廊總部',
      '環球企業總部巨塔',
      '天穹觀景訊號摩天樓',
    ],
    5: [
      '雲端哈里發超級摩天塔',
      '雙子星天橋金融巨塔',
      '千禧鑽石尖頂世貿中心',
      '環球天際觀景總部大廈',
      '黃金帝國超高層總部',
      '天穹極光國際地標巨塔',
    ],
  },
  industrial: {
    1: [
      '斜頂倉儲工坊',
      '圓拱機庫倉庫',
      '貨櫃轉運場',
      '紅磚手工作坊',
      '精密機械維修廠',
      '穀倉與食品加工坊',
    ],
    2: [
      '鋸齒屋頂工廠',
      '儲槽能源廠',
      '冷鏈物流中心',
      '溫室農科園區',
      '汽車裝配線廠房',
      '都市電力印刷廠',
    ],
    3: [
      '雙煙囪重工廠',
      '冷卻塔工業園區',
      '科技無塵室廠區',
      '高架自動化倉儲',
      '高爐鋼鐵鑄造廠',
      '石化裂解精煉園區',
    ],
    4: [
      '垂直智慧超級工廠',
      '聚變能源研發巨塔',
      '超高自動化物流塔',
      '跨區能源冶煉複合體',
      '晶圓奈米無塵摩天廠',
      '生態循環工業生態塔',
    ],
    5: [
      '超導量子垂直製造巨塔',
      '次世代核融合能源高塔',
      '立體星艦自動化物流塔',
      '重工航太超大型總裝塔',
      '奈米光刻無塵超高園區',
      '零碳垂直循環生態巨廠',
    ],
  },
};

export function getBuildingStyleName(
  zone: ActiveZoneType,
  level: BuildingLevel,
  variant: number,
): string {
  const idx = ((variant % BUILDING_VARIANTS_PER_LEVEL) + BUILDING_VARIANTS_PER_LEVEL) % BUILDING_VARIANTS_PER_LEVEL;
  return BUILDING_STYLE_NAMES[zone][level][idx];
}

export function getBuildingStats(
  zone: ActiveZoneType,
  level: BuildingLevel,
): { residents: number; jobs: number } {
  if (zone === 'residential') {
    const residents =
      level === 1 ? 6 : level === 2 ? 16 : level === 3 ? 34 : level === 4 ? 72 : 165;
    return { residents, jobs: 0 };
  }
  if (zone === 'commercial') {
    const jobs =
      level === 1 ? 5 : level === 2 ? 13 : level === 3 ? 26 : level === 4 ? 58 : 135;
    return { residents: 0, jobs };
  }
  const jobs =
    level === 1 ? 7 : level === 2 ? 16 : level === 3 ? 30 : level === 4 ? 62 : 140;
  return { residents: 0, jobs };
}
