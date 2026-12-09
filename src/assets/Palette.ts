/**
 * Curated warm stylized low-poly color palette.
 */
export const PALETTE = {
  // Sky & atmosphere
  skyTop: 0x8ec5d6,
  skyHorizon: 0xefe3cf,
  fog: 0xe6dfd1,
  sunLight: 0xfff1d6,
  hemiSky: 0xb7d9eb,
  hemiGround: 0xc29e75,

  // Terrain elevation bands
  riverBed: 0x9c8b70,
  sandBank: 0xe6d3a7,
  grassValley: 0x8ebc6b,
  grassMeadow: 0x79ab5c,
  hillGrass: 0x679652,
  hillRock: 0x8e8b82,

  // Water
  waterSurface: 0x5ca9b8,
  waterFoam: 0xdff4f7,

  // Foliage & props
  treeTrunk: 0x7a573e,
  pineLeaves: [0x4c7c48, 0x5d8f52, 0x3f6b3e],
  roundLeaves: [0x7eb052, 0x96bf5c, 0xd4a448, 0xc97b4b],
  rock: [0x9a958c, 0x858178, 0xaba59b],

  // Roads & tool previews
  roadAsphalt: 0x4b4f56,
  roadSidewalk: 0xd9d2c5,
  roadCurb: 0xbcb4a6,
  roadLineYellow: 0xe9bf5a,
  roadLineWhite: 0xefede7,
  roadBridgePillar: 0x8f8373,
  previewValid: 0x34d399,
  previewInvalid: 0xf43f5e,
  bulldozeHighlight: 0xfb7185,

  // Zoning tiles
  zoneR: 0x34d399,
  zoneC: 0x38bdf8,
  zoneI: 0xf59e0b,
  lotEmpty: 0xf5efe2,

  // Modular building materials
  resWalls: [0xf4ece0, 0xe8b28e, 0xcad8be, 0xf0d99e, 0xe6d3d0, 0xd8dfd5],
  resRoofs: [0xc76444, 0x5d7082, 0x8b5d44, 0x6b7f58, 0xa85848, 0x4e666b],
  comWalls: [0xede7dd, 0xe69c8e, 0xc0d6e0, 0xf2e1ad, 0xd8d2e1, 0xe6d7c3],
  comAwnings: [0xd95f52, 0x3b9694, 0xe0a43b, 0x5d7bb8, 0xc76d86, 0x5d9464],
  indWalls: [0xb9b3a8, 0xa86858, 0x8c97a0, 0xc2b59f, 0x9aa3ab, 0xb5957b],
  indRoofs: [0x585d66, 0x706962, 0x616c75, 0x7d6552, 0x4c5863, 0x665e57],
  windowGlass: 0x486278,
  shopGlass: 0x689db8,
  doorWood: 0x6f4c39,
  plinthStone: 0x9c9589,

  // Vehicles & traffic signals
  vehicleColors: [0xd95f52, 0xe8b948, 0x4b8fa8, 0x67a372, 0xf2ebe1, 0x6f7c91, 0xd98448],
  truckCargo: 0xf0ece4,
  signalGreen: 0x34d399,
  signalYellow: 0xfbbf24,
  signalRed: 0xf43f5e,
} as const;
