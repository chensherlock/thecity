import type { TerrainPreset } from '../TerrainData';

export type RealWorldDataSource = 'osm_aws' | 'osm_only' | 'aws_dem_only';

export interface RealWorldCityPreset {
  id: string;
  name: string;
  cityName: string;
  country: string;
  lat: number;
  lon: number;
  spanMeters: number;
  subtitle: string;
  fallbackTerrain: TerrainPreset;
}

export interface RealCitySpanOption {
  spanMeters: number;
  label: string;
  subtitle: string;
}

export const REAL_CITY_MIN_SPAN_METERS = 1200;
export const REAL_CITY_MAX_SPAN_METERS = 40_075_000;
export const REAL_CITY_DEFAULT_SPAN_METERS = 50_000;

export const REAL_CITY_SPAN_OPTIONS: RealCitySpanOption[] = [
  { spanMeters: 2_000, label: '2 km', subtitle: '都會街區' },
  { spanMeters: 50_000, label: '50 km', subtitle: '都市盆地' },
  { spanMeters: 1_000_000, label: '1,000 km', subtitle: '國家島嶼' },
  { spanMeters: 40_075_000, label: '全球', subtitle: '40,075 km' },
];

export const REAL_WORLD_CITY_PRESETS: RealWorldCityPreset[] = [
  {
    id: 'taipei',
    name: '台北 · 信義基隆河',
    cityName: '台北市',
    country: '台灣',
    lat: 25.0418,
    lon: 121.5645,
    spanMeters: REAL_CITY_DEFAULT_SPAN_METERS,
    subtitle: '信義計畫區、101 摩天聚落與基隆河走廊',
    fallbackTerrain: 'valley',
  },
  {
    id: 'kaohsiung',
    name: '高雄 · 愛河與亞灣',
    cityName: '高雄市',
    country: '台灣',
    lat: 22.6163,
    lon: 120.2945,
    spanMeters: REAL_CITY_DEFAULT_SPAN_METERS,
    subtitle: '愛河入海口、高雄港埠與亞洲新灣區',
    fallbackTerrain: 'island',
  },
  {
    id: 'tokyo',
    name: '東京 · 汐留隅田川',
    cityName: '東京都',
    country: '日本',
    lat: 35.6675,
    lon: 139.7705,
    spanMeters: REAL_CITY_DEFAULT_SPAN_METERS,
    subtitle: '臨海高架路網、都會運河與超高樓群',
    fallbackTerrain: 'plains',
  },
  {
    id: 'newyork',
    name: '紐約 · 下曼哈頓',
    cityName: '紐約市',
    country: '美國',
    lat: 40.7081,
    lon: -74.0065,
    spanMeters: REAL_CITY_DEFAULT_SPAN_METERS,
    subtitle: '格狀街區、金融中心摩天群與東河水域',
    fallbackTerrain: 'island',
  },
  {
    id: 'sanfrancisco',
    name: '舊金山 · 金融海灣',
    cityName: '舊金山',
    country: '美國',
    lat: 37.7915,
    lon: -122.3985,
    spanMeters: REAL_CITY_DEFAULT_SPAN_METERS,
    subtitle: '丘陵起伏地形、濱海大道與商業樞紐',
    fallbackTerrain: 'hills',
  },
  {
    id: 'london',
    name: '倫敦 · 金絲雀碼頭',
    cityName: '倫敦',
    country: '英國',
    lat: 51.5054,
    lon: -0.0235,
    spanMeters: REAL_CITY_DEFAULT_SPAN_METERS,
    subtitle: '泰晤士河曲折半島、水岸與金融商區',
    fallbackTerrain: 'valley',
  },
  {
    id: 'sydney',
    name: '雪梨 · 環形碼頭',
    cityName: '雪梨',
    country: '澳洲',
    lat: -33.8615,
    lon: 151.209,
    spanMeters: REAL_CITY_DEFAULT_SPAN_METERS,
    subtitle: '海灣岬角、港區水域與海濱商業天際線',
    fallbackTerrain: 'island',
  },
  {
    id: 'hongkong',
    name: '香港 · 中環與維港',
    cityName: '香港',
    country: '香港',
    lat: 22.283,
    lon: 114.1588,
    spanMeters: REAL_CITY_DEFAULT_SPAN_METERS,
    subtitle: '山海夾擊極致密度、太平山麓與維港岸線',
    fallbackTerrain: 'hills',
  },
];
