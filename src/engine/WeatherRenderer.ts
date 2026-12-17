import * as THREE from 'three';
import { mergeGeometriesSimple } from '../assets/GeoUtils';
import type { WeatherSnapshot } from '../sim/WeatherSystem';

const NIGHT_RAIN_COLOR = new THREE.Color(0x4b6384);
const NIGHT_SNOW_COLOR = new THREE.Color(0x647a99);
const NIGHT_HAIL_COLOR = new THREE.Color(0x556b8a);
const NIGHT_WIND_COLOR = new THREE.Color(0x475569);

interface CloudRecord {
  x: number;
  y: number;
  z: number;
  baseScale: number;
  speed: number;
  rotY: number;
}

interface RainDrop {
  ox: number;
  y: number;
  oz: number;
  speed: number;
  lenScale: number;
}

interface SnowFlake {
  ox: number;
  y: number;
  oz: number;
  speed: number;
  phase: number;
  scale: number;
}

interface HailPellet {
  ox: number;
  y: number;
  oz: number;
  speed: number;
  scale: number;
}

interface WindLeaf {
  ox: number;
  y: number;
  oz: number;
  speed: number;
  phase: number;
  rotSpeed: number;
}

function createRainbowArcGeometry(
  innerR = 215,
  outerR = 262,
  angularSegs = 96,
  radialSegs = 12,
  startAngle = Math.PI * 0.12,
  endAngle = Math.PI * 0.88,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= angularSegs; i++) {
    const u = i / angularSegs;
    const theta = startAngle + (endAngle - startAngle) * u;
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);

    for (let j = 0; j <= radialSegs; j++) {
      const v = j / radialSegs;
      const radius = innerR + (outerR - innerR) * v;
      positions.push(cosT * radius, sinT * radius, 0);
      uvs.push(u, v);
    }
  }

  const stride = radialSegs + 1;
  for (let i = 0; i < angularSegs; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * stride + j;
      const b = a + stride;
      const c = b + 1;
      const d = a + 1;
      indices.push(a, b, d, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

const RAINBOW_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  varying float vWorldY;

  void main() {
    vUv = uv;
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldY = worldPos.y;
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const RAINBOW_FRAGMENT_SHADER = /* glsl */ `
  uniform float uOpacity;
  varying vec2 vUv;
  varying float vWorldY;

  float gauss(float x, float center, float sigma) {
    float d = (x - center) / sigma;
    return exp(-d * d);
  }

  vec4 evalSpectralBand(float v, float centerV, float halfSpan, float flip) {
    float t = (v - centerV) / halfSpan; // -1..+1 across band
    if (abs(t) > 1.35) return vec4(0.0);
    float s = mix(t, -t, flip);
    // Overlapping continuous spectral dispersion curves (inner violet -> outer red)
    float wV = gauss(s, -0.78, 0.25);
    float wI = gauss(s, -0.52, 0.24);
    float wB = gauss(s, -0.26, 0.24);
    float wC = gauss(s,  0.00, 0.24);
    float wG = gauss(s,  0.26, 0.24);
    float wY = gauss(s,  0.50, 0.23);
    float wO = gauss(s,  0.70, 0.22);
    float wR = gauss(s,  0.88, 0.22);

    vec3 col =
      vec3(0.60, 0.36, 0.96) * wV +
      vec3(0.36, 0.42, 0.98) * wI +
      vec3(0.24, 0.62, 1.00) * wB +
      vec3(0.20, 0.86, 0.92) * wC +
      vec3(0.34, 0.92, 0.48) * wG +
      vec3(0.98, 0.92, 0.30) * wY +
      vec3(1.00, 0.60, 0.22) * wO +
      vec3(0.98, 0.30, 0.30) * wR;

    float weightSum = wV + wI + wB + wC + wG + wY + wO + wR;
    vec3 normCol = weightSum > 1e-4 ? col / weightSum : vec3(0.0);
    float envelope = smoothstep(1.3, 0.05, abs(t)) * clamp(weightSum * 0.95, 0.0, 1.0);
    return vec4(normCol, envelope);
  }

  void main() {
    float v = vUv.y;

    // Primary luminous rainbow arc (0.22..0.62) & softer secondary reversed arc (0.76..0.94)
    vec4 primary = evalSpectralBand(v, 0.42, 0.19, 0.0);
    vec4 secondary = evalSpectralBand(v, 0.85, 0.09, 1.0);

    // Subtle bright mist glow inside the primary arc (physical supernumerary sky brightening)
    float innerVeil = (1.0 - smoothstep(0.0, 0.28, v)) * 0.085;
    vec3 veilCol = vec3(1.0, 0.96, 0.90);

    float totalAlpha = primary.a * 0.54 + secondary.a * 0.16 + innerVeil;
    vec3 finalCol =
      (primary.rgb * (primary.a * 0.54) +
       secondary.rgb * (secondary.a * 0.16) +
       veilCol * innerVeil) /
      max(totalAlpha, 1e-4);

    // Softly dissolve ends of the arc and fade into distant horizon haze above ground/buildings
    float endFade = smoothstep(0.0, 0.22, vUv.x) * smoothstep(1.0, 0.78, vUv.x);
    float heightFade = smoothstep(6.0, 38.0, vWorldY);
    float alpha = clamp(totalAlpha * endFade * heightFade * uOpacity, 0.0, 0.58);

    if (alpha < 0.003) discard;
    gl_FragColor = vec4(finalCol, alpha);
  }
`;

/**
 * Stylized low-poly cloud deck and instanced rain, snow, hail, wind leaves,
 * and sunshower rainbow arc reacting to WeatherSnapshot.
 */
export class WeatherRenderer {
  public readonly group = new THREE.Group();

  private readonly cloudGeo: THREE.BufferGeometry;
  private readonly cloudMat: THREE.MeshStandardMaterial;
  private readonly cloudMesh: THREE.InstancedMesh;
  private readonly clouds: CloudRecord[] = [];

  private readonly rainGeo: THREE.BufferGeometry;
  private readonly rainMat: THREE.MeshBasicMaterial;
  private readonly rainMesh: THREE.InstancedMesh;
  private readonly rainDrops: RainDrop[] = [];
  private readonly rainMaxCount = 550;

  private readonly snowGeo: THREE.BufferGeometry;
  private readonly snowMat: THREE.MeshBasicMaterial;
  private readonly snowMesh: THREE.InstancedMesh;
  private readonly snowFlakes: SnowFlake[] = [];
  private readonly snowMaxCount = 850;

  private readonly hailGeo: THREE.BufferGeometry;
  private readonly hailMat: THREE.MeshBasicMaterial;
  private readonly hailMesh: THREE.InstancedMesh;
  private readonly hailPellets: HailPellet[] = [];
  private readonly hailMaxCount = 460;

  private readonly windGeo: THREE.BufferGeometry;
  private readonly windMat: THREE.MeshBasicMaterial;
  private readonly windMesh: THREE.InstancedMesh;
  private readonly windLeaves: WindLeaf[] = [];
  private readonly windMaxCount = 240;

  private readonly rainbowGroup = new THREE.Group();
  private readonly rainbowGeo: THREE.BufferGeometry;
  private readonly rainbowMat: THREE.ShaderMaterial;
  private readonly rainbowMesh: THREE.Mesh;

  private readonly lightningGroup = new THREE.Group();
  private readonly boltCoreMat: THREE.MeshBasicMaterial;
  private readonly boltHaloMat: THREE.MeshBasicMaterial;
  private boltGeos: THREE.BufferGeometry[] = [];
  private prevLightningFlash = 0;
  private boltAge = 99;
  private readonly boltDuration = 0.44;
  private strikeRng = 5151;

  private elapsed = 0;
  private readonly dummy = new THREE.Object3D();
  private readonly cClearCloud = new THREE.Color(0xffffff);
  private readonly cStormCloud = new THREE.Color(0x526072);
  private readonly cFrostCloud = new THREE.Color(0xdfefff);
  private readonly cWarmCloud = new THREE.Color(0xfff1d6);
  private readonly cNightCloud = new THREE.Color(0x28354f);
  private readonly tmpCloudCol = new THREE.Color();

  constructor(worldHalfSize = 160) {
    // 1) Low-poly puffy cloud cluster geometry
    const puffs: THREE.BufferGeometry[] = [];
    const specs = [
      { r: 5.5, x: 0, y: 0.6, z: 0 },
      { r: 4.2, x: -4.8, y: 0, z: 0.8 },
      { r: 4.4, x: 4.9, y: -0.1, z: -0.6 },
      { r: 3.4, x: 1.8, y: 0.8, z: 3.1 },
      { r: 3.2, x: -2.0, y: 0.4, z: -2.9 },
    ];
    for (const sp of specs) {
      const puff = new THREE.SphereGeometry(sp.r, 18, 12);
      puff.scale(1.3, 0.56, 1.05);
      puff.translate(sp.x, sp.y, sp.z);
      puffs.push(puff);
    }
    this.cloudGeo = mergeGeometriesSimple(puffs);
    this.cloudMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.95,
      metalness: 0.0,
      transparent: true,
      opacity: 0.84,
      flatShading: false,
    });

    const cloudCount = 26;
    this.cloudMesh = new THREE.InstancedMesh(this.cloudGeo, this.cloudMat, cloudCount);
    this.cloudMesh.frustumCulled = false;

    const span = Math.max(200, worldHalfSize * 1.45);
    let seed = 31337;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    for (let i = 0; i < cloudCount; i++) {
      this.clouds.push({
        x: (rand() * 2 - 1) * span,
        y: 78 + rand() * 20,
        z: (rand() * 2 - 1) * span,
        baseScale: 0.85 + rand() * 0.9,
        speed: 1.4 + rand() * 2.2,
        rotY: rand() * Math.PI * 2,
      });
    }
    this.group.add(this.cloudMesh);

    // 2) Rain streak instanced geometry
    this.rainGeo = new THREE.BoxGeometry(0.045, 2.4, 0.045);
    this.rainMat = new THREE.MeshBasicMaterial({
      color: 0xcbe8ff,
      transparent: true,
      opacity: 0.46,
      depthWrite: false,
    });
    this.rainMesh = new THREE.InstancedMesh(this.rainGeo, this.rainMat, this.rainMaxCount);
    this.rainMesh.count = 0;
    this.rainMesh.frustumCulled = false;

    for (let i = 0; i < this.rainMaxCount; i++) {
      this.rainDrops.push({
        ox: (rand() * 2 - 1) * 85,
        y: rand() * 68,
        oz: (rand() * 2 - 1) * 85,
        speed: 44 + rand() * 18,
        lenScale: 0.75 + rand() * 0.65,
      });
    }
    this.group.add(this.rainMesh);

    // 3) Swirling snowflakes
    this.snowGeo = new THREE.SphereGeometry(0.095, 6, 5);
    this.snowMat = new THREE.MeshBasicMaterial({
      color: 0xf8fcff,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
    });
    this.snowMesh = new THREE.InstancedMesh(this.snowGeo, this.snowMat, this.snowMaxCount);
    this.snowMesh.count = 0;
    this.snowMesh.frustumCulled = false;
    for (let i = 0; i < this.snowMaxCount; i++) {
      this.snowFlakes.push({
        ox: (rand() * 2 - 1) * 90,
        y: rand() * 72,
        oz: (rand() * 2 - 1) * 90,
        speed: 5.5 + rand() * 4.5,
        phase: rand() * Math.PI * 2,
        scale: 0.65 + rand() * 0.85,
      });
    }
    this.group.add(this.snowMesh);

    // 4) Fast icy hail pellets
    this.hailGeo = new THREE.OctahedronGeometry(0.13, 1);
    this.hailMat = new THREE.MeshBasicMaterial({
      color: 0xdbeafe,
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
    });
    this.hailMesh = new THREE.InstancedMesh(this.hailGeo, this.hailMat, this.hailMaxCount);
    this.hailMesh.count = 0;
    this.hailMesh.frustumCulled = false;
    for (let i = 0; i < this.hailMaxCount; i++) {
      this.hailPellets.push({
        ox: (rand() * 2 - 1) * 85,
        y: rand() * 70,
        oz: (rand() * 2 - 1) * 85,
        speed: 52 + rand() * 20,
        scale: 0.75 + rand() * 0.75,
      });
    }
    this.group.add(this.hailMesh);

    // 5) Wind-blown leaves / blossom petals
    this.windGeo = new THREE.PlaneGeometry(0.28, 0.16);
    this.windMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.windMesh = new THREE.InstancedMesh(this.windGeo, this.windMat, this.windMaxCount);
    this.windMesh.count = 0;
    this.windMesh.frustumCulled = false;
    const leafCol = new THREE.Color();
    const leafPalette = [0x86efac, 0xfde047, 0xfdba74, 0x4ade80, 0xfbbf24];
    for (let i = 0; i < this.windMaxCount; i++) {
      this.windLeaves.push({
        ox: (rand() * 2 - 1) * 90,
        y: 1.5 + rand() * 24,
        oz: (rand() * 2 - 1) * 90,
        speed: 18 + rand() * 14,
        phase: rand() * Math.PI * 2,
        rotSpeed: 2.5 + rand() * 4.5,
      });
      leafCol.setHex(leafPalette[i % leafPalette.length]);
      this.windMesh.setColorAt(i, leafCol);
    }
    if (this.windMesh.instanceColor) this.windMesh.instanceColor.needsUpdate = true;
    this.group.add(this.windMesh);

    // 6) Atmospheric continuous-spectrum primary & secondary sunshower rainbow arc
    this.rainbowGroup.visible = false;
    this.rainbowGeo = createRainbowArcGeometry();
    this.rainbowMat = new THREE.ShaderMaterial({
      uniforms: {
        uOpacity: { value: 0 },
      },
      vertexShader: RAINBOW_VERTEX_SHADER,
      fragmentShader: RAINBOW_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
      blending: THREE.NormalBlending,
    });
    this.rainbowMesh = new THREE.Mesh(this.rainbowGeo, this.rainbowMat);
    this.rainbowMesh.frustumCulled = false;
    this.rainbowMesh.renderOrder = 2;
    this.rainbowGroup.add(this.rainbowMesh);
    this.rainbowGroup.rotation.set(-0.08, Math.PI * 0.14, 0);
    this.group.add(this.rainbowGroup);

    // 7) 3D branching thunderstorm lightning bolt pool
    this.boltCoreMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.boltHaloMat = new THREE.MeshBasicMaterial({
      color: 0x93c5fd,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.lightningGroup.visible = false;
    this.group.add(this.lightningGroup);
  }

  private nextStrikeRand(): number {
    this.strikeRng = (this.strikeRng * 1664525 + 1013904223) >>> 0;
    return this.strikeRng / 4294967296;
  }

  private spawnLightningBolt(targetX: number, targetZ: number, worldHalfSize: number): void {
    this.clearBoltGeos();

    const maxOff = Math.min(82, worldHalfSize * 0.58);
    const angle = this.nextStrikeRand() * Math.PI * 2;
    const dist = 22 + this.nextStrikeRand() * (maxOff - 22);
    const strikeX = Math.max(-worldHalfSize + 10, Math.min(worldHalfSize - 10, targetX + Math.cos(angle) * dist));
    const strikeZ = Math.max(-worldHalfSize + 10, Math.min(worldHalfSize - 10, targetZ + Math.sin(angle) * dist));
    const topY = 82 + this.nextStrikeRand() * 14;

    const mainPts: THREE.Vector3[] = [];
    const segs = 12;
    let curX = strikeX + (this.nextStrikeRand() - 0.5) * 14;
    let curZ = strikeZ + (this.nextStrikeRand() - 0.5) * 14;

    for (let i = 0; i <= segs; i++) {
      const f = i / segs;
      const y = topY * (1 - f);
      const jitter = f === 0 || f === 1 ? 0 : 7.5 * (1 - f * 0.55);
      const px = curX + (strikeX - curX) * (f * 0.35) + (this.nextStrikeRand() - 0.5) * jitter;
      const pz = curZ + (strikeZ - curZ) * (f * 0.35) + (this.nextStrikeRand() - 0.5) * jitter;
      curX = px;
      curZ = pz;
      mainPts.push(new THREE.Vector3(px, y, pz));
    }
    mainPts[segs].set(strikeX, 0.2, strikeZ);

    const addBoltCurve = (pts: THREE.Vector3[], coreRadius: number, haloRadius: number) => {
      const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.08);
      const steps = Math.max(8, pts.length * 2);
      const coreGeo = new THREE.TubeGeometry(curve, steps, coreRadius, 6, false);
      const haloGeo = new THREE.TubeGeometry(curve, steps, haloRadius, 6, false);
      this.boltGeos.push(coreGeo, haloGeo);
      const coreMesh = new THREE.Mesh(coreGeo, this.boltCoreMat);
      const haloMesh = new THREE.Mesh(haloGeo, this.boltHaloMat);
      coreMesh.renderOrder = 4;
      haloMesh.renderOrder = 3;
      this.lightningGroup.add(haloMesh, coreMesh);
    };

    addBoltCurve(mainPts, 0.38, 1.35);

    // Add 3 jagged downward side branches
    for (let b = 0; b < 3; b++) {
      const originIdx = 2 + b * 3;
      if (originIdx >= mainPts.length - 2) continue;
      const origin = mainPts[originIdx];
      const bPts: THREE.Vector3[] = [origin.clone()];
      const bDirX = (this.nextStrikeRand() - 0.5) * 16;
      const bDirZ = (this.nextStrikeRand() - 0.5) * 16;
      const branchLen = 4;
      for (let s = 1; s <= branchLen; s++) {
        const bf = s / branchLen;
        bPts.push(
          new THREE.Vector3(
            origin.x + bDirX * bf + (this.nextStrikeRand() - 0.5) * 3.5,
            Math.max(1.5, origin.y - (20 + this.nextStrikeRand() * 14) * bf),
            origin.z + bDirZ * bf + (this.nextStrikeRand() - 0.5) * 3.5,
          ),
        );
      }
      addBoltCurve(bPts, 0.2, 0.72);
    }

    // Cloud flash orb & ground impact flash disc
    const cloudFlashGeo = new THREE.SphereGeometry(9.5, 14, 10);
    cloudFlashGeo.translate(mainPts[0].x, topY, mainPts[0].z);
    const groundFlashGeo = new THREE.CircleGeometry(5.5, 18);
    groundFlashGeo.rotateX(-Math.PI / 2);
    groundFlashGeo.translate(strikeX, 0.65, strikeZ);
    this.boltGeos.push(cloudFlashGeo, groundFlashGeo);
    const cloudFlash = new THREE.Mesh(cloudFlashGeo, this.boltHaloMat);
    const groundFlash = new THREE.Mesh(groundFlashGeo, this.boltCoreMat);
    cloudFlash.renderOrder = 3;
    groundFlash.renderOrder = 4;
    this.lightningGroup.add(cloudFlash, groundFlash);

    this.boltAge = 0;
    this.lightningGroup.visible = true;
  }

  private clearBoltGeos(): void {
    for (const g of this.boltGeos) g.dispose();
    this.boltGeos = [];
    this.lightningGroup.clear();
  }

  public update(
    dt: number,
    weather: WeatherSnapshot,
    cameraTarget: THREE.Vector3,
    nightFactor: number,
    worldHalfSize = 160,
  ): void {
    this.elapsed += dt;
    const span = Math.max(210, worldHalfSize * 1.5);
    const windDrift = 1 + weather.windStrength * 2.4;

    // Cloud scale & color adapt to cloudCover, rain, snow, hail, heatwave, night, and lightning flash
    const visibleClouds = Math.max(3, Math.round(weather.cloudCover * this.clouds.length));
    const scaleBoost = 0.65 + weather.cloudCover * 0.65;

    const stormDarkness = Math.min(1, weather.rainIntensity * 0.88 + weather.hailIntensity * 0.75);
    this.tmpCloudCol.copy(this.cClearCloud).lerp(this.cStormCloud, stormDarkness);
    if (weather.snowIntensity > 0.05) {
      this.tmpCloudCol.lerp(this.cFrostCloud, weather.snowIntensity * 0.65);
    }
    if (weather.heatHaze > 0.05 || weather.rainbowFactor > 0.05) {
      this.tmpCloudCol.lerp(this.cWarmCloud, Math.max(weather.heatHaze, weather.rainbowFactor) * 0.5);
    }
    this.tmpCloudCol.lerp(this.cNightCloud, nightFactor * 0.72);
    if (weather.lightningFlash > 0.02) {
      this.tmpCloudCol.lerp(this.cClearCloud, weather.lightningFlash * 0.85);
    }
    this.cloudMat.color.copy(this.tmpCloudCol);
    this.cloudMat.opacity = 0.25 + weather.cloudCover * 0.64;

    const dummy = this.dummy;
    for (let i = 0; i < visibleClouds; i++) {
      const c = this.clouds[i];
      c.x += c.speed * windDrift * dt;
      if (c.x > span) c.x = -span;

      dummy.position.set(c.x, c.y, c.z);
      dummy.rotation.set(0, c.rotY, 0);
      dummy.scale.setScalar(c.baseScale * scaleBoost);
      dummy.updateMatrix();
      this.cloudMesh.setMatrixAt(i, dummy.matrix);
    }
    this.cloudMesh.count = visibleClouds;
    if (visibleClouds > 0) this.cloudMesh.instanceMatrix.needsUpdate = true;

    const nightDim = 1 - nightFactor * 0.58;
    // Rain particles around camera target
    const activeRain =
      weather.rainIntensity > 0.03
        ? Math.min(this.rainMaxCount, Math.round(weather.rainIntensity * this.rainMaxCount))
        : 0;

    if (activeRain > 0) {
      const slant = weather.windStrength * 0.16;
      this.rainMat.color.setHex(0xcbe8ff).lerp(NIGHT_RAIN_COLOR, nightFactor * 0.72);
      this.rainMat.opacity = (0.18 + weather.rainIntensity * 0.28) * nightDim;
      for (let i = 0; i < activeRain; i++) {
        const r = this.rainDrops[i];
        r.y -= r.speed * dt;
        r.ox += weather.windStrength * 9.0 * dt;
        if (r.y < 0) r.y = 66 + (i % 5);
        if (r.ox > 85) r.ox -= 170;

        dummy.position.set(cameraTarget.x + r.ox, r.y, cameraTarget.z + r.oz);
        dummy.rotation.set(0, 0, -slant);
        dummy.scale.set(1, r.lenScale, 1);
        dummy.updateMatrix();
        this.rainMesh.setMatrixAt(i, dummy.matrix);
      }
      this.rainMesh.count = activeRain;
      this.rainMesh.instanceMatrix.needsUpdate = true;
    } else {
      this.rainMesh.count = 0;
    }

    // Snowflakes around camera target
    const activeSnow =
      weather.snowIntensity > 0.03
        ? Math.min(this.snowMaxCount, Math.round(weather.snowIntensity * this.snowMaxCount))
        : 0;
    if (activeSnow > 0) {
      this.snowMat.color.setHex(0xf8fcff).lerp(NIGHT_SNOW_COLOR, nightFactor * 0.72);
      this.snowMat.opacity = (0.35 + weather.snowIntensity * 0.42) * nightDim;
      const windX = weather.windStrength * 14.0;
      for (let i = 0; i < activeSnow; i++) {
        const s = this.snowFlakes[i];
        s.y -= s.speed * (1 + weather.windStrength * 0.5) * dt;
        s.ox += (windX + Math.sin(this.elapsed * 2.1 + s.phase) * 2.4) * dt;
        s.oz += Math.cos(this.elapsed * 1.7 + s.phase) * 1.6 * dt;
        if (s.y < 0) s.y = 70 + (i % 6);
        if (s.ox > 90) s.ox -= 180;
        if (s.oz > 90) s.oz -= 180;
        if (s.oz < -90) s.oz += 180;

        dummy.position.set(cameraTarget.x + s.ox, s.y, cameraTarget.z + s.oz);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar(s.scale);
        dummy.updateMatrix();
        this.snowMesh.setMatrixAt(i, dummy.matrix);
      }
      this.snowMesh.count = activeSnow;
      this.snowMesh.instanceMatrix.needsUpdate = true;
    } else {
      this.snowMesh.count = 0;
    }

    // Fast slanted hail pellets
    const activeHail =
      weather.hailIntensity > 0.03
        ? Math.min(this.hailMaxCount, Math.round(weather.hailIntensity * this.hailMaxCount))
        : 0;
    if (activeHail > 0) {
      this.hailMat.color.setHex(0xdbeafe).lerp(NIGHT_HAIL_COLOR, nightFactor * 0.72);
      this.hailMat.opacity = (0.38 + weather.hailIntensity * 0.36) * nightDim;
      for (let i = 0; i < activeHail; i++) {
        const h = this.hailPellets[i];
        h.y -= h.speed * dt;
        h.ox += weather.windStrength * 12.0 * dt;
        if (h.y < 0) h.y = 68 + (i % 7);
        if (h.ox > 85) h.ox -= 170;

        dummy.position.set(cameraTarget.x + h.ox, h.y, cameraTarget.z + h.oz);
        dummy.rotation.set(this.elapsed * 6 + i, i * 0.4, 0);
        dummy.scale.setScalar(h.scale);
        dummy.updateMatrix();
        this.hailMesh.setMatrixAt(i, dummy.matrix);
      }
      this.hailMesh.count = activeHail;
      this.hailMesh.instanceMatrix.needsUpdate = true;
    } else {
      this.hailMesh.count = 0;
    }

    // Wind-drifting leaves & blossoms
    const activeWind =
      weather.windParticles > 0.03
        ? Math.min(this.windMaxCount, Math.round(weather.windParticles * this.windMaxCount))
        : 0;
    if (activeWind > 0) {
      this.windMat.color.setHex(0xffffff).lerp(NIGHT_WIND_COLOR, nightFactor * 0.75);
      this.windMat.opacity = (0.3 + weather.windParticles * 0.42) * nightDim;
      for (let i = 0; i < activeWind; i++) {
        const w = this.windLeaves[i];
        w.ox += w.speed * (0.65 + weather.windStrength) * dt;
        w.oz += Math.sin(this.elapsed * 2.2 + w.phase) * 4.5 * dt;
        w.y += Math.cos(this.elapsed * 3.1 + w.phase) * 1.8 * dt;
        if (w.ox > 90) w.ox -= 180;
        if (w.y < 1.0) w.y = 22;
        if (w.y > 28) w.y = 3;

        dummy.position.set(cameraTarget.x + w.ox, w.y, cameraTarget.z + w.oz);
        dummy.rotation.set(
          this.elapsed * w.rotSpeed,
          this.elapsed * w.rotSpeed * 0.7,
          this.elapsed * w.rotSpeed * 0.5,
        );
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        this.windMesh.setMatrixAt(i, dummy.matrix);
      }
      this.windMesh.count = activeWind;
      this.windMesh.instanceMatrix.needsUpdate = true;
    } else {
      this.windMesh.count = 0;
    }

    // Sunshower atmospheric spectral rainbow arc high across distant horizon (outside playable city)
    const rainbowOpacity = weather.rainbowFactor * Math.max(0, 1 - nightFactor * 1.8);
    if (rainbowOpacity > 0.01) {
      this.rainbowGroup.visible = true;
      const distZ = Math.max(240, worldHalfSize + 135);
      this.rainbowGroup.position.set(cameraTarget.x * 0.35, -18, cameraTarget.z * 0.35 - distZ);
      this.rainbowGroup.rotation.set(-0.06, Math.PI * 0.14, 0);
      this.rainbowMat.uniforms.uOpacity.value = rainbowOpacity;
    } else {
      this.rainbowGroup.visible = false;
    }

    // Visible 3D thunderstorm lightning bolts on rising flash edge
    if (weather.lightningFlash > 0.55 && this.prevLightningFlash <= 0.55) {
      this.spawnLightningBolt(cameraTarget.x, cameraTarget.z, worldHalfSize);
    }
    this.prevLightningFlash = weather.lightningFlash;

    if (this.boltAge < this.boltDuration) {
      this.boltAge += dt;
      const p = this.boltAge / this.boltDuration;
      // Double-strike flicker envelope (bright strike -> brief dip -> restrike -> smooth fade)
      const flicker =
        p < 0.18
          ? 1.0
          : p < 0.28
            ? 0.28
            : p < 0.48
              ? 0.92
              : Math.max(0, 1 - (p - 0.48) / 0.52);
      this.boltCoreMat.opacity = Math.min(1, flicker * 1.15);
      this.boltHaloMat.opacity = Math.min(0.8, flicker * 0.65);
      this.lightningGroup.visible = true;
    } else if (this.lightningGroup.visible) {
      this.lightningGroup.visible = false;
    }
  }

  public dispose(): void {
    this.clearBoltGeos();
    this.boltCoreMat.dispose();
    this.boltHaloMat.dispose();
    this.cloudGeo.dispose();
    this.cloudMat.dispose();
    this.cloudMesh.dispose();
    this.rainGeo.dispose();
    this.rainMat.dispose();
    this.rainMesh.dispose();
    this.snowGeo.dispose();
    this.snowMat.dispose();
    this.snowMesh.dispose();
    this.hailGeo.dispose();
    this.hailMat.dispose();
    this.hailMesh.dispose();
    this.windGeo.dispose();
    this.windMat.dispose();
    this.windMesh.dispose();
    this.rainbowGeo.dispose();
    this.rainbowMat.dispose();
  }
}
