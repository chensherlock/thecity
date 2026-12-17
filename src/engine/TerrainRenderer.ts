import * as THREE from 'three';
import { mergeGeometriesSimple } from '../assets/GeoUtils';
import { PALETTE } from '../assets/Palette';
import { applySnowShader } from '../assets/SnowMaterial';
import type { SurfaceWaterSystem } from '../sim/SurfaceWaterSystem';
import type { TerrainBiome, TerrainData } from '../sim/TerrainData';

interface PropGroupRecord {
  meshes: THREE.InstancedMesh[];
  spots: Array<{
    x: number;
    z: number;
    scale: number;
    rotY: number;
    yOffset: number;
    rotX: number;
    cleared: boolean;
    matrix: THREE.Matrix4;
  }>;
}

const OCEAN_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uWindStrength;
  uniform float uWaterLevel;
  uniform float uHalfSize;
  uniform float uMapSize;
  uniform sampler2D uTerrainHeightTex;

  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying float vCrest;
  varying float vGroundH;

  float sampleGroundH(vec2 xz) {
    vec2 hUv = clamp((xz + uHalfSize) / uMapSize, 0.002, 0.998);
    vec4 texel = texture2D(uTerrainHeightTex, hUv);
    float norm = (texel.r * 255.0 * 256.0 + texel.g * 255.0) / 65535.0;
    return -14.0 + norm * 38.0;
  }

  vec3 gerstnerWave(
    vec2 xz,
    vec2 dir,
    float steepness,
    float wavelength,
    float speedMul,
    float t,
    inout vec3 tangent,
    inout vec3 binormal
  ) {
    float k = 6.2831853 / wavelength;
    float c = sqrt(9.8 / k) * speedMul;
    vec2 d = normalize(dir);
    float f = k * (dot(d, xz) - c * t);
    float a = steepness / k;

    float sinF = sin(f);
    float cosF = cos(f);

    tangent += vec3(
      -d.x * d.x * (steepness * sinF),
      d.x * (steepness * cosF),
      -d.x * d.y * (steepness * sinF)
    );
    binormal += vec3(
      -d.x * d.y * (steepness * sinF),
      d.y * (steepness * cosF),
      -d.y * d.y * (steepness * sinF)
    );

    return vec3(d.x * (a * cosF), a * sinF, d.y * (a * cosF));
  }

  void main() {
    vec3 basePos = position;
    float groundH = sampleGroundH(basePos.xz);
    vGroundH = groundH;

    float rawDepth = max(0.0, uWaterLevel - groundH);
    float depthAtten = smoothstep(0.0, 1.05, rawDepth);
    float windScale = (0.72 + uWindStrength * 1.15) * depthAtten;
    float t = uTime * (0.9 + uWindStrength * 0.45);

    vec3 tangent = vec3(1.0, 0.0, 0.0);
    vec3 binormal = vec3(0.0, 0.0, 1.0);
    vec3 offset = vec3(0.0);

    offset += gerstnerWave(basePos.xz, vec2(0.86, 0.51), 0.14 * windScale, 28.0, 0.92, t, tangent, binormal);
    offset += gerstnerWave(basePos.xz, vec2(0.35, -0.94), 0.11 * windScale, 18.0, 1.05, t, tangent, binormal);
    offset += gerstnerWave(basePos.xz, vec2(-0.78, 0.62), 0.08 * windScale, 11.5, 1.12, t, tangent, binormal);
    offset += gerstnerWave(basePos.xz, vec2(0.95, -0.31), 0.05 * windScale, 7.2, 1.25, t, tangent, binormal);

    vec3 displaced = vec3(basePos.x + offset.x, uWaterLevel + offset.y, basePos.z + offset.z);
    vNormal = normalize(cross(binormal, tangent));
    vCrest = clamp(offset.y / max(0.18, 0.42 * windScale) * 0.5 + 0.5, 0.0, 1.0) * depthAtten;

    vec4 worldPos = modelMatrix * vec4(displaced, 1.0);
    vWorldPos = worldPos.xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const OCEAN_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uWindStrength;
  uniform float uWaterLevel;
  uniform float uHalfSize;
  uniform float uMapSize;
  uniform sampler2D uTerrainHeightTex;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uSkyColor;
  uniform vec3 uFogColor;
  uniform float uFogDensity;

  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying float vCrest;
  varying float vGroundH;

  float sampleGroundHPixel(vec2 xz) {
    vec2 hUv = clamp((xz + uHalfSize) / uMapSize, 0.002, 0.998);
    vec4 texel = texture2D(uTerrainHeightTex, hUv);
    float norm = (texel.r * 255.0 * 256.0 + texel.g * 255.0) / 65535.0;
    return -14.0 + norm * 38.0;
  }

  vec2 rippleGrad(vec2 p, vec2 dir, float freq, float speed, float t) {
    float ph = dot(p, dir) * freq - t * speed;
    return dir * (cos(ph) * freq);
  }

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float foamFbm(vec2 p) {
    float v = 0.0;
    float amp = 0.55;
    mat2 rot = mat2(0.8, -0.6, 0.6, 0.8);
    for (int i = 0; i < 3; i++) {
      v += amp * vnoise(p);
      p = rot * p * 2.07;
      amp *= 0.5;
    }
    return v;
  }

  void main() {
    float groundH = sampleGroundHPixel(vWorldPos.xz);
    float depth = vWorldPos.y - groundH;
    if (depth <= 0.004) discard;

    // 3 crisp capillary & chop wave octaves for silky shimmering water ripples
    float rt = uTime * (0.95 + uWindStrength * 0.5);
    vec2 g = vec2(0.0);
    g += rippleGrad(vWorldPos.xz, normalize(vec2(0.84, 0.54)), 0.72, 1.85, rt) * 0.08;
    g += rippleGrad(vWorldPos.xz, normalize(vec2(-0.62, 0.78)), 1.25, 2.35, rt) * 0.055;
    g += rippleGrad(vWorldPos.xz, normalize(vec2(0.28, -0.96)), 2.15, 2.95, rt) * 0.032;
    g *= (0.7 + uWindStrength * 0.9);

    vec3 N = normalize(vNormal + vec3(-g.x, 0.0, -g.y));
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(uSunDir);
    vec3 H = normalize(L + V);

    // Depth-based optical ocean absorption (shallow reef turquoise -> mid coastal -> deep navy)
    vec3 cShallow = vec3(0.22, 0.76, 0.82);
    vec3 cMid = vec3(0.08, 0.45, 0.67);
    vec3 cDeep = vec3(0.03, 0.21, 0.39);
    float shallowT = smoothstep(0.08, 0.95, depth);
    float deepT = smoothstep(0.95, 3.6, depth);
    vec3 waterCol = mix(cShallow, cMid, shallowT);
    waterCol = mix(waterCol, cDeep, deepT);

    // Subtle diffuse wave shading
    float ndl = max(dot(N, L), 0.0);
    waterCol *= 0.68 + ndl * 0.48;

    // Fresnel sky reflection
    float ndv = max(dot(N, V), 0.0);
    float fresnel = 0.04 + 0.96 * pow(1.0 - ndv, 4.4);
    vec3 baseCol = mix(waterCol, uSkyColor, clamp(fresnel * 0.78, 0.0, 0.82));

    // Crisp sunlit glints + broad specular sheen
    float specTight = pow(max(dot(N, H), 0.0), 190.0) * 1.4;
    float specSoft = pow(max(dot(N, H), 0.0), 26.0) * 0.24;
    baseCol += uSunColor * (specTight + specSoft);

    // Organic fBm shoreline surf foam (skip fBm in deep water for much higher GPU FPS)
    float shoreFoam = 0.0;
    if (depth < 1.35) {
      float shoreOrganic = (foamFbm(vWorldPos.xz * 0.28 + vec2(uTime * 0.12, -uTime * 0.09)) - 0.5) * 0.42;
      float surfZone = 1.0 - smoothstep(0.04, 0.88, depth + shoreOrganic);
      float surfBand = pow(0.5 + 0.5 * sin(depth * 11.5 - uTime * 2.6 + shoreOrganic * 6.0), 2.4);
      float edgeLip = 1.0 - smoothstep(0.01, 0.16, depth);
      shoreFoam = max(edgeLip * 0.84, surfZone * surfBand * 0.62);
    }

    // Organic wind-swept open-sea whitecaps (only evaluate fBm near wave crests)
    float whitecap = 0.0;
    float crestFactor = smoothstep(0.72 - uWindStrength * 0.16, 0.98, vCrest);
    if (crestFactor > 0.01) {
      float chopNoise = foamFbm(vWorldPos.xz * 0.32 + vec2(-uTime * 0.18, uTime * 0.14));
      whitecap = crestFactor * smoothstep(0.56, 0.82, chopNoise) * (0.14 + uWindStrength * 0.55);
    }

    float totalFoam = clamp(shoreFoam + whitecap, 0.0, 1.0);
    vec3 foamColor = mix(vec3(0.86, 0.95, 1.0), vec3(0.98, 0.99, 1.0), ndl);
    vec3 finalCol = mix(baseCol, foamColor, totalFoam * 0.86);

    // FogExp2 matching scene atmosphere
    float fogDist = length(cameraPosition - vWorldPos);
    float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * fogDist * fogDist);
    finalCol = mix(finalCol, uFogColor, clamp(fogFactor, 0.0, 1.0));

    float shoreAlpha = smoothstep(0.01, 0.15, depth);
    float alpha = clamp(mix(0.66, 0.95, smoothstep(0.15, 2.2, depth)) + totalFoam * 0.28 + fresnel * 0.18, 0.0, 0.97) * shoreAlpha;

    gl_FragColor = vec4(finalCol, alpha);
  }
`;

const RAINWATER_VERTEX_SHADER = /* glsl */ `
  uniform float uHalfSize;
  uniform float uMapSize;
  uniform sampler2D uTerrainHeightTex;
  uniform sampler2D uWaterDepthTex;

  varying vec3 vWorldPos;
  varying float vDepth;
  varying float vGroundH;
  varying vec2 vFlowDir;

  float sampleGroundH(vec2 xz) {
    vec2 hUv = clamp((xz + uHalfSize) / uMapSize, 0.002, 0.998);
    vec4 texel = texture2D(uTerrainHeightTex, hUv);
    float norm = (texel.r * 255.0 * 256.0 + texel.g * 255.0) / 65535.0;
    return -14.0 + norm * 38.0;
  }

  void main() {
    vec3 pos = position;
    vec2 uv = clamp((pos.xz + uHalfSize) / uMapSize, 0.002, 0.998);
    vec4 wTex = texture2D(uWaterDepthTex, uv);
    float depth = ((wTex.r * 255.0 * 256.0 + wTex.g * 255.0) / 65535.0) * 2.2;
    vec2 flow = vec2(wTex.b * 2.0 - 1.0, wTex.a * 2.0 - 1.0);
    float groundH = sampleGroundH(pos.xz);

    vDepth = depth;
    vGroundH = groundH;
    vFlowDir = flow;

    vec3 displaced = vec3(pos.x, groundH + depth + 0.03, pos.z);
    vec4 worldPos = modelMatrix * vec4(displaced, 1.0);
    vWorldPos = worldPos.xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const RAINWATER_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uRainIntensity;
  uniform float uWaterLevel;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uSkyColor;
  uniform vec3 uFogColor;
  uniform float uFogDensity;

  varying vec3 vWorldPos;
  varying float vDepth;
  varying float vGroundH;
  varying vec2 vFlowDir;

  void main() {
    if (vDepth < 0.018 || vGroundH <= uWaterLevel + 0.02) discard;

    float flowSpeed = length(vFlowDir);
    vec2 flowNorm = flowSpeed > 0.01 ? vFlowDir / flowSpeed : vec2(0.7, 0.7);
    vec2 flowUv = vWorldPos.xz - flowNorm * (uTime * (0.45 + min(1.5, flowSpeed * 2.2)));

    float r1 = sin(dot(flowUv, vec2(3.6, 2.2)) + uTime * 2.1);
    float r2 = cos(dot(flowUv, vec2(-2.4, 4.1)) - uTime * 1.7);
    float rainDrop = uRainIntensity > 0.18
      ? sin(length(fract(vWorldPos.xz * 0.45) - 0.5) * 22.0 - uTime * 8.5) * 0.04 * uRainIntensity
      : 0.0;

    vec3 N = normalize(vec3(
      -(r1 * 0.06 + r2 * 0.04 + rainDrop),
      1.0,
      -(r2 * 0.06 - r1 * 0.04 + rainDrop)
    ));
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(uSunDir);
    vec3 H = normalize(L + V);

    vec3 shallowCol = vec3(0.24, 0.56, 0.66);
    vec3 deepCol = vec3(0.10, 0.34, 0.48);
    vec3 waterCol = mix(shallowCol, deepCol, smoothstep(0.03, 0.45, vDepth));

    float ndv = max(dot(N, V), 0.0);
    float fresnel = 0.08 + 0.92 * pow(1.0 - ndv, 4.0);
    vec3 col = mix(waterCol, uSkyColor, clamp(fresnel * 0.75, 0.0, 0.8));

    float spec = pow(max(dot(N, H), 0.0), 140.0) * 1.1;
    col += uSunColor * spec;

    float fogDist = length(cameraPosition - vWorldPos);
    float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * fogDist * fogDist);
    col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

    float alpha = smoothstep(0.018, 0.09, vDepth) * mix(0.42, 0.82, smoothstep(0.04, 0.45, vDepth));
    gl_FragColor = vec4(col, alpha);
  }
`;

/**
 * Builds the stylized low-poly valley terrain, Gerstner ocean shader surface,
 * diorama base skirt, and instanced trees & rocks with dynamic snow & tide support.
 */
export class TerrainRenderer {
  public readonly group = new THREE.Group();
  public groundMesh!: THREE.Mesh;
  private waterMesh!: THREE.Mesh;
  private puddleMesh!: THREE.Mesh;
  private strataMesh!: THREE.Mesh;
  private waterWallMesh!: THREE.Mesh;
  private waterShaderMat!: THREE.ShaderMaterial;
  private puddleShaderMat!: THREE.ShaderMaterial;
  private heightTex!: THREE.DataTexture;
  private puddleTex!: THREE.DataTexture;
  private readonly heightTexSize = 128;
  private readonly puddleTexSize = 65;
  private foliageMat: THREE.MeshStandardMaterial | null = null;
  private rockMat: THREE.MeshStandardMaterial | null = null;
  private readonly propGroups: PropGroupRecord[] = [];
  private builtTerrainVersion = -1;
  private lastWaterTexVersion = -1;
  private lastColorSnow = -1;
  private lastColorTide = 0;
  private lastColorWetness = 0;
  private xrayActive = false;

  constructor(private terrain: TerrainData) {
    this.buildAll();
  }

  public rebuild(terrain: TerrainData): void {
    this.dispose();
    this.group.clear();
    this.propGroups.length = 0;
    this.foliageMat = null;
    this.rockMat = null;
    this.xrayActive = false;
    this.terrain = terrain;
    this.buildAll();
  }

  public setTunnelXray(active: boolean): void {
    if (this.xrayActive === active) return;
    this.xrayActive = active;
    const mat = this.groundMesh.material as THREE.MeshStandardMaterial;
    mat.transparent = active;
    mat.opacity = active ? 0.28 : 1.0;
    mat.depthWrite = !active;
    mat.needsUpdate = true;

    if (this.foliageMat) {
      this.foliageMat.transparent = active;
      this.foliageMat.opacity = active ? 0.22 : 1.0;
      this.foliageMat.depthWrite = !active;
      this.foliageMat.needsUpdate = true;
    }
    if (this.rockMat) {
      this.rockMat.transparent = active;
      this.rockMat.opacity = active ? 0.22 : 1.0;
      this.rockMat.depthWrite = !active;
      this.rockMat.needsUpdate = true;
    }
  }

  private buildAll(): void {
    this.heightTex = this.createHeightTexture();
    this.puddleTex = this.createPuddleTexture();
    this.groundMesh = this.buildTerrainMesh();
    this.group.add(this.groundMesh);

    const { mesh, mat } = this.buildWaterMesh();
    this.waterMesh = mesh;
    this.waterShaderMat = mat;
    this.group.add(this.waterMesh);

    const puddle = this.buildPuddleMesh();
    this.puddleMesh = puddle.mesh;
    this.puddleShaderMat = puddle.mat;
    this.group.add(this.puddleMesh);

    this.strataMesh = this.buildGeologicalStrata();
    this.group.add(this.strataMesh);

    this.waterWallMesh = this.buildWaterCrossSection();
    this.group.add(this.waterWallMesh);

    this.populateNature();
    this.builtTerrainVersion = this.terrain.version;
    this.lastWaterTexVersion = -1;
    this.lastColorSnow = 0;
    this.lastColorTide = 0;
    this.lastColorWetness = 0;
  }

  private createPuddleTexture(): THREE.DataTexture {
    const n = this.puddleTexSize;
    const data = new Uint8Array(n * n * 4);
    for (let i = 0; i < n * n; i++) {
      data[i * 4 + 2] = 128;
      data[i * 4 + 3] = 128;
    }
    const tex = new THREE.DataTexture(data, n, n, THREE.RGBAFormat, THREE.UnsignedByteType);
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearFilter;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.needsUpdate = true;
    return tex;
  }

  private bakePuddleTexture(surfaceWater: SurfaceWaterSystem): void {
    const n = this.puddleTexSize;
    const data = this.puddleTex.image.data as Uint8Array;
    const cols = surfaceWater.cols;
    for (let i = 0; i < n * n; i++) {
      const d = i < cols * cols ? surfaceWater.waterDepth[i] : 0;
      const norm = Math.max(0, Math.min(1, d / 2.2));
      const val = Math.round(norm * 65535);
      const fx = i < cols * cols ? surfaceWater.flowX[i] : 0;
      const fz = i < cols * cols ? surfaceWater.flowZ[i] : 0;
      const off = i * 4;
      data[off] = (val >> 8) & 255;
      data[off + 1] = val & 255;
      data[off + 2] = Math.round((Math.max(-1, Math.min(1, fx * 2.5)) * 0.5 + 0.5) * 255);
      data[off + 3] = Math.round((Math.max(-1, Math.min(1, fz * 2.5)) * 0.5 + 0.5) * 255);
    }
    this.puddleTex.needsUpdate = true;
  }

  private createHeightTexture(): THREE.DataTexture {
    const n = this.heightTexSize;
    const data = new Uint8Array(n * n * 4);
    const tex = new THREE.DataTexture(data, n, n, THREE.RGBAFormat, THREE.UnsignedByteType);
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearFilter;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    this.bakeHeightTexture(tex);
    return tex;
  }

  private bakeHeightTexture(tex: THREE.DataTexture): void {
    const n = this.heightTexSize;
    const data = tex.image.data as Uint8Array;
    const half = this.terrain.halfSize;
    const size = this.terrain.size;
    for (let iz = 0; iz < n; iz++) {
      const z = -half + (iz / (n - 1)) * size;
      for (let ix = 0; ix < n; ix++) {
        const x = -half + (ix / (n - 1)) * size;
        const h = this.terrain.getHeightAt(x, z);
        const norm = Math.max(0, Math.min(1, (h + 14.0) / 38.0));
        const val = Math.round(norm * 65535);
        const idx = (iz * n + ix) * 4;
        data[idx] = (val >> 8) & 255;
        data[idx + 1] = val & 255;
        data[idx + 2] = 0;
        data[idx + 3] = 255;
      }
    }
    tex.needsUpdate = true;
  }

  private buildTerrainMesh(): THREE.Mesh {
    const segments = this.terrain.gridSegments;
    const indexedGeo = new THREE.PlaneGeometry(
      this.terrain.size,
      this.terrain.size,
      segments,
      segments,
    );
    indexedGeo.rotateX(-Math.PI / 2);

    const pos = indexedGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      pos.setY(i, this.terrain.getHeightAt(x, z));
    }

    // Keep indexed geometry for smooth interpolated normals
    indexedGeo.computeVertexNormals();

    const posCount = pos.count;
    const colors = new Float32Array(posCount * 3);
    indexedGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    this.updateVertexColors(indexedGeo);

    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.9,
      metalness: 0.02,
      flatShading: false,
    });

    const mesh = new THREE.Mesh(indexedGeo, mat);
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    mesh.name = 'terrain';
    return mesh;
  }

  private updateVertexColors(
    geo: THREE.BufferGeometry,
    snowAccumulation = 0,
    tideOffset = 0,
    rainWetness = 0,
  ): void {
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const colorAttr = geo.attributes.color as THREE.BufferAttribute;
    const colors = colorAttr.array as Float32Array;

    const biome: TerrainBiome = this.terrain.biome ?? 'temperate';
    const cRiver = new THREE.Color(PALETTE.riverBed);
    const cWetSand = new THREE.Color(
      biome === 'volcanic'
        ? 0x2c2a2c
        : biome === 'arid'
          ? 0xa48050
          : biome === 'polar'
            ? 0x6c777e
            : biome === 'alpine'
              ? 0x898477
              : 0x9a8967,
    );
    const cSand = new THREE.Color(
      biome === 'volcanic'
        ? 0x3f3c3e
        : biome === 'tropical'
          ? 0xe6d6a6
          : biome === 'arid'
            ? 0xdcb97a
            : biome === 'alpine'
              ? 0xb8b2a2
              : biome === 'polar'
                ? 0x95a0a6
                : PALETTE.sandBank,
    );
    const cValley = new THREE.Color(
      biome === 'volcanic'
        ? 0x525748
        : biome === 'tropical'
          ? 0x4e9f52
          : biome === 'arid'
            ? 0xd2a868
            : biome === 'alpine'
              ? 0x698856
              : biome === 'polar'
                ? 0x889b92
                : PALETTE.grassValley,
    );
    const cMeadow = new THREE.Color(
      biome === 'volcanic'
        ? 0x454942
        : biome === 'tropical'
          ? 0x3e8d4d
          : biome === 'arid'
            ? 0xb39a62
            : biome === 'alpine'
              ? 0x56774d
              : biome === 'polar'
                ? 0x768b85
                : PALETTE.grassMeadow,
    );
    const cHill = new THREE.Color(
      biome === 'volcanic'
        ? 0x3d3838
        : biome === 'tropical'
          ? 0x337243
          : biome === 'arid'
            ? 0xb6764c
            : biome === 'alpine'
              ? 0x4c6847
              : biome === 'polar'
                ? 0x6e807a
                : PALETTE.hillGrass,
    );
    const cRock = new THREE.Color(
      biome === 'volcanic'
        ? 0x2b272a
        : biome === 'tropical'
          ? 0x667067
          : biome === 'arid'
            ? 0x8e674c
            : biome === 'alpine'
              ? 0x767d84
              : biome === 'polar'
                ? 0x5b646e
                : PALETTE.hillRock,
    );
    const cLava = new THREE.Color(0xff5a1f);
    const cOasisGrass = new THREE.Color(0x3f9d47);
    const cCanyonBand = new THREE.Color(0xa64d32);
    const cSnow = new THREE.Color(0xf4f8fd);
    const tmp = new THREE.Color();

    const liveWater = this.terrain.waterLevel + tideOffset;
    const smooth = (a: number, b: number, x: number): number => {
      const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
      return t * t * (3 - 2 * t);
    };

    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);
      const slope = this.terrain.getSlopeAt(vx, vz);

      const patch = Math.sin(vx * 0.055) * Math.cos(vz * 0.055) * 0.5 + 0.5;
      tmp.copy(cValley).lerp(cMeadow, patch * 0.65);

      const hillBlend = smooth(5.5, 10.5, vy);
      if (hillBlend > 0) {
        tmp.lerp(cHill, hillBlend);
      }

      if (vy > 4.2) {
        const rockBlend = smooth(0.28, 0.46, slope) * smooth(4.2, 6.2, vy);
        if (rockBlend > 0) {
          tmp.lerp(cRock, rockBlend);
        }
      }

      if (biome === 'alpine' && vy > 7.8) {
        const peakSnow = smooth(7.8, 12.6, vy) * (1 - smooth(0.45, 0.78, slope) * 0.65);
        if (peakSnow > 0) tmp.lerp(cSnow, peakSnow * 0.88);
      } else if (biome === 'polar' && vy > 2.2) {
        const tundraSnow = smooth(2.2, 6.5, vy) * (1 - smooth(0.45, 0.78, slope) * 0.5);
        if (tundraSnow > 0) tmp.lerp(cSnow, tundraSnow * 0.78);
      } else if (biome === 'volcanic' && vy > 11.5) {
        // Dark basalt near upper cone + glowing orange-red magma inside high caldera rim
        const ashBlend = smooth(11.5, 16.5, vy);
        tmp.lerp(cRock, ashBlend * 0.75);
        const calderaGlow =
          smooth(13.2, 18.8, vy) * (1 - smooth(0.18, 0.58, slope)) * (0.55 + patch * 0.45);
        if (calderaGlow > 0.08) {
          tmp.lerp(cLava, Math.min(0.9, calderaGlow * 1.15));
        }
      } else if (this.terrain.preset === 'canyon' && vy > 3.5) {
        // Horizontal sedimentary terracotta striations along canyon walls
        const strataWave = Math.sin(vy * 1.45) * 0.5 + 0.5;
        const wallMask = smooth(0.2, 0.55, slope) * smooth(3.5, 6.5, vy);
        if (wallMask > 0) {
          tmp.lerp(cCanyonBand, wallMask * (0.35 + strataWave * 0.5));
        }
      }

      // Broad golden sandy beaches along gentle coastal shores (steep cliffs stay rocky)
      const beachNoise = Math.sin(vx * 0.045 + vz * 0.032) * 0.38 + Math.cos(vx * 0.025 - vz * 0.05) * 0.22;
      const beachTop =
        biome === 'tropical'
          ? liveWater + 1.95 + beachNoise
          : biome === 'volcanic'
            ? liveWater + 1.35 + beachNoise * 0.7
            : liveWater + 1.5 + beachNoise * 0.85;
      const gentleShore = 1 - smooth(0.24, 0.44, slope);
      const baseBankMask = 1 - smooth(liveWater + 0.16, liveWater + 1.05, vy);
      const beachMask = (1 - smooth(liveWater + 0.1, beachTop, vy)) * gentleShore;
      const sandMask = Math.max(baseBankMask, beachMask);
      if (sandMask > 0) {
        tmp.lerp(cSand, sandMask);
      }

      // Lush emerald grass halo around desert oasis shorelines
      if (this.terrain.oasisCenter && vy > liveWater + 0.06) {
        const oasisF = this.terrain.getOasisFactor(vx, vz);
        if (oasisF > 0.01) {
          const bankGreen = smooth(liveWater + 0.06, liveWater + 0.55, vy);
          tmp.lerp(cOasisGrass, oasisF * bankGreen * 0.9);
        }
      }

      // Darken intertidal sand freshly washed or exposed by ocean tides
      const wetBand =
        smooth(liveWater - 0.55, liveWater - 0.05, vy) *
        (1 - smooth(liveWater + 0.1, liveWater + 0.52, vy));
      if (wetBand > 0) {
        tmp.lerp(cWetSand, wetBand * 0.58);
      }

      const riverMask = 1 - smooth(-0.9, -0.05, vy);
      if (riverMask > 0) {
        tmp.lerp(cRiver, riverMask);
      }

      // Subtle soil darkening when rain-soaked
      if (rainWetness > 0.05 && vy > liveWater + 0.15) {
        const wetMask = rainWetness * (1 - Math.min(1, snowAccumulation * 1.5)) * 0.24;
        if (wetMask > 0) {
          tmp.multiplyScalar(1 - wetMask);
        }
      }

      // Progressive winter snow accumulation above the tide line
      if (snowAccumulation > 0.01 && vy > liveWater + 0.35) {
        const dryHeightMask = smooth(liveWater + 0.35, liveWater + 1.35, vy);
        const slopeMask = 1 - smooth(0.42, 0.74, slope) * 0.55;
        const snowPatch = Math.sin(vx * 0.09 + 1.2) * Math.cos(vz * 0.085) * 0.14 + 0.86;
        const elevBoost = 0.82 + smooth(4.0, 12.0, vy) * 0.18;
        const snowCover = Math.min(
          0.97,
          snowAccumulation * dryHeightMask * slopeMask * snowPatch * elevBoost * 1.08,
        );
        if (snowCover > 0) {
          tmp.lerp(cSnow, snowCover);
        }
      }

      const idx = i * 3;
      colors[idx] = tmp.r;
      colors[idx + 1] = tmp.g;
      colors[idx + 2] = tmp.b;
    }

    colorAttr.needsUpdate = true;
  }

  public sync(terrain: TerrainData): void {
    this.terrain = terrain;
    if (terrain.version === this.builtTerrainVersion) return;
    this.builtTerrainVersion = terrain.version;

    this.bakeHeightTexture(this.heightTex);
    this.waterShaderMat.uniforms.uHalfSize.value = terrain.halfSize;
    this.waterShaderMat.uniforms.uMapSize.value = terrain.size;
    this.puddleShaderMat.uniforms.uHalfSize.value = terrain.halfSize;
    this.puddleShaderMat.uniforms.uMapSize.value = terrain.size;
    this.puddleShaderMat.uniforms.uWaterLevel.value = terrain.waterLevel;
    this.lastWaterTexVersion = -1;

    const geo = this.groundMesh.geometry;
    const pos = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      pos.setY(i, terrain.getHeightAt(pos.getX(i), pos.getZ(i)));
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
    this.updateVertexColors(geo, this.lastColorSnow, this.lastColorTide, this.lastColorWetness);

    this.strataMesh.geometry.dispose();
    this.strataMesh.geometry = this.createGeologicalStrataGeometry();
    this.waterWallMesh.geometry.dispose();
    this.waterWallMesh.geometry = this.createWaterCrossSectionGeometry();

    const dummy = new THREE.Object3D();
    const zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
    for (const group of this.propGroups) {
      let dirty = false;
      for (let i = 0; i < group.spots.length; i++) {
        const spot = group.spots[i];
        if (spot.cleared) continue;
        const groundY = terrain.getHeightAt(spot.x, spot.z);
        if (groundY < 0.85) {
          for (const mesh of group.meshes) {
            mesh.setMatrixAt(i, zeroMat);
          }
          dirty = true;
          continue;
        }
        dummy.position.set(spot.x, groundY + spot.yOffset, spot.z);
        dummy.rotation.set(spot.rotX, spot.rotY, 0);
        dummy.scale.setScalar(spot.scale);
        dummy.updateMatrix();
        spot.matrix.copy(dummy.matrix);
        for (const mesh of group.meshes) {
          mesh.setMatrixAt(i, spot.matrix);
        }
        dirty = true;
      }
      if (dirty) {
        for (const mesh of group.meshes) {
          mesh.instanceMatrix.needsUpdate = true;
        }
      }
    }
  }

  private buildWaterMesh(): {
    mesh: THREE.Mesh;
    mat: THREE.ShaderMaterial;
  } {
    const waterSegs = Math.min(96, Math.max(56, Math.round(this.terrain.size * 0.22)));
    const geo = new THREE.PlaneGeometry(
      this.terrain.size - 0.6,
      this.terrain.size - 0.6,
      waterSegs,
      waterSegs,
    );
    geo.rotateX(-Math.PI / 2);

    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uWindStrength: { value: 0.2 },
        uWaterLevel: { value: this.terrain.waterLevel },
        uHalfSize: { value: this.terrain.halfSize },
        uMapSize: { value: this.terrain.size },
        uTerrainHeightTex: { value: this.heightTex },
        uSunDir: { value: new THREE.Vector3(0.55, 0.72, 0.42).normalize() },
        uSunColor: { value: new THREE.Color(PALETTE.sunLight) },
        uSkyColor: { value: new THREE.Color(PALETTE.skyHorizon) },
        uFogColor: { value: new THREE.Color(PALETTE.fog) },
        uFogDensity: { value: 0.0022 },
      },
      vertexShader: OCEAN_VERTEX_SHADER,
      fragmentShader: OCEAN_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.y = 0;
    mesh.renderOrder = 1;
    return { mesh, mat };
  }

  private buildPuddleMesh(): {
    mesh: THREE.Mesh;
    mat: THREE.ShaderMaterial;
  } {
    const segs = Math.max(72, Math.round(this.terrain.size * 0.34));
    const geo = new THREE.PlaneGeometry(
      this.terrain.size - 0.8,
      this.terrain.size - 0.8,
      segs,
      segs,
    );
    geo.rotateX(-Math.PI / 2);

    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uRainIntensity: { value: 0 },
        uWaterLevel: { value: this.terrain.waterLevel },
        uHalfSize: { value: this.terrain.halfSize },
        uMapSize: { value: this.terrain.size },
        uTerrainHeightTex: { value: this.heightTex },
        uWaterDepthTex: { value: this.puddleTex },
        uSunDir: { value: new THREE.Vector3(0.55, 0.72, 0.42).normalize() },
        uSunColor: { value: new THREE.Color(PALETTE.sunLight) },
        uSkyColor: { value: new THREE.Color(PALETTE.skyHorizon) },
        uFogColor: { value: new THREE.Color(PALETTE.fog) },
        uFogDensity: { value: 0.0022 },
      },
      vertexShader: RAINWATER_VERTEX_SHADER,
      fragmentShader: RAINWATER_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.y = 0;
    mesh.renderOrder = 2;
    mesh.visible = false;
    return { mesh, mat };
  }

  private getBorderSegments(): Array<Array<{ x: number; z: number; u: number }>> {
    const half = this.terrain.halfSize;
    const segs = this.terrain.gridSegments;
    const step = this.terrain.size / segs;

    // Ordered so (p1 - p0) x +Y always points outward from the map perimeter
    const south: Array<{ x: number; z: number; u: number }> = [];
    for (let i = 0; i <= segs; i++) {
      const x = -half + i * step;
      south.push({ x, z: half, u: i * step });
    }
    const east: Array<{ x: number; z: number; u: number }> = [];
    for (let i = 0; i <= segs; i++) {
      const z = half - i * step;
      east.push({ x: half, z, u: this.terrain.size + i * step });
    }
    const north: Array<{ x: number; z: number; u: number }> = [];
    for (let i = 0; i <= segs; i++) {
      const x = half - i * step;
      north.push({ x, z: -half, u: this.terrain.size * 2 + i * step });
    }
    const west: Array<{ x: number; z: number; u: number }> = [];
    for (let i = 0; i <= segs; i++) {
      const z = -half + i * step;
      west.push({ x: -half, z, u: this.terrain.size * 3 + i * step });
    }
    return [south, east, north, west];
  }

  private createGeologicalStrataGeometry(): THREE.BufferGeometry {
    const BASE_Y = -14.0;
    const positions: number[] = [];
    const colors: number[] = [];

    const cTopGrass = new THREE.Color(0x6a994e);
    const cTopSand = new THREE.Color(0xd8c292);
    const cTopMud = new THREE.Color(0x85755c);
    const cSubsoil = new THREE.Color(0x9c6b49);
    const cSandstone = new THREE.Color(0xbfa57a);
    const cLimestone = new THREE.Color(0x7b766e);
    const cBedrock = new THREE.Color(0x474950);
    const cBottom = new THREE.Color(0x34363c);
    const tmpCol = new THREE.Color();

    const pushTri = (
      ax: number,
      ay: number,
      az: number,
      bx: number,
      by: number,
      bz: number,
      cx: number,
      cy: number,
      cz: number,
      col: THREE.Color,
    ) => {
      positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
      colors.push(col.r, col.g, col.b, col.r, col.g, col.b, col.r, col.g, col.b);
    };

    const sampleColumn = (x: number, z: number, u: number) => {
      const yTop = this.terrain.getHeightAt(x, z);
      const wave = Math.sin(u * 0.055) * 0.45 + Math.cos(u * 0.13) * 0.18;
      const y1 = Math.max(BASE_Y + 0.45, yTop - Math.max(0.45, 0.8 + wave * 0.25));
      const y2 = Math.max(BASE_Y + 0.32, Math.min(y1 - 0.2, y1 - (2.1 + wave * 0.45)));
      const y3 = Math.max(BASE_Y + 0.2, Math.min(y2 - 0.2, y2 - (3.1 - wave * 0.35)));
      const y4 = Math.max(BASE_Y + 0.1, Math.min(y3 - 0.2, y3 - (3.4 + wave * 0.4)));
      return [yTop, y1, y2, y3, y4, BASE_Y];
    };

    for (const side of this.getBorderSegments()) {
      for (let i = 0; i < side.length - 1; i++) {
        const p0 = side[i];
        const p1 = side[i + 1];
        const col0 = sampleColumn(p0.x, p0.z, p0.u);
        const col1 = sampleColumn(p1.x, p1.z, p1.u);
        const avgTop = (col0[0] + col1[0]) * 0.5;
        const rimCol =
          avgTop < -0.35 ? cTopMud : avgTop < 0.72 ? cTopSand : cTopGrass;

        const layerColors = [rimCol, cSubsoil, cSandstone, cLimestone, cBedrock];
        const shade = ((Math.sin(p0.u * 0.71) + 1) * 0.5 - 0.5) * 0.035;

        for (let l = 0; l < 5; l++) {
          const ay0 = col0[l];
          const by0 = col0[l + 1];
          const ay1 = col1[l];
          const by1 = col1[l + 1];
          if (ay0 <= by0 + 1e-3 && ay1 <= by1 + 1e-3) continue;

          tmpCol.copy(layerColors[l]).offsetHSL(0, 0, shade);
          // Outward CCW quad (p0.top -> p0.bot -> p1.bot -> p1.top)
          pushTri(p0.x, ay0, p0.z, p0.x, by0, p0.z, p1.x, by1, p1.z, tmpCol);
          pushTri(p0.x, ay0, p0.z, p1.x, by1, p1.z, p1.x, ay1, p1.z, tmpCol);
        }
      }
    }

    // Dark bottom underside cap
    const h = this.terrain.halfSize;
    pushTri(-h, BASE_Y, -h, h, BASE_Y, -h, h, BASE_Y, h, cBottom);
    pushTri(-h, BASE_Y, -h, h, BASE_Y, h, -h, BASE_Y, h, cBottom);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    return geo;
  }

  private buildGeologicalStrata(): THREE.Mesh {
    const geo = this.createGeologicalStrataGeometry();
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.94,
      metalness: 0.02,
      flatShading: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    mesh.name = 'geologicalStrata';
    return mesh;
  }

  private createWaterCrossSectionGeometry(): THREE.BufferGeometry {
    const wl = this.terrain.waterLevel;
    const positions: number[] = [];

    for (const side of this.getBorderSegments()) {
      for (let i = 0; i < side.length - 1; i++) {
        const p0 = side[i];
        const p1 = side[i + 1];
        const y0 = this.terrain.getHeightAt(p0.x, p0.z);
        const y1 = this.terrain.getHeightAt(p1.x, p1.z);
        if (y0 >= wl - 0.03 && y1 >= wl - 0.03) continue;

        const bot0 = Math.min(wl, y0);
        const bot1 = Math.min(wl, y1);
        positions.push(
          p0.x, wl, p0.z,
          p0.x, bot0, p0.z,
          p1.x, bot1, p1.z,
          p0.x, wl, p0.z,
          p1.x, bot1, p1.z,
          p1.x, wl, p1.z,
        );
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.computeVertexNormals();
    return geo;
  }

  private buildWaterCrossSection(): THREE.Mesh {
    const geo = this.createWaterCrossSectionGeometry();
    const mat = new THREE.MeshStandardMaterial({
      color: 0x3b8ea5,
      roughness: 0.25,
      metalness: 0.08,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
      flatShading: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'waterCrossSection';
    return mesh;
  }

  private populateNature(): void {
    // Deterministic PRNG (Mulberry32) seeded by terrain seed so each map has unique foliage
    let seed = ((this.terrain.seed * 2654435761) ^ 13379) | 0;
    const rand = () => {
      seed |= 0;
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };

    interface PropSpot {
      x: number;
      y: number;
      z: number;
      scale: number;
      rotY: number;
      colorHex: number;
    }

    const pineSpots: PropSpot[] = [];
    const roundSpots: PropSpot[] = [];
    const rockSpots: PropSpot[] = [];
    const flowerSpots: PropSpot[] = [];

    const biome: TerrainBiome = this.terrain.biome ?? 'temperate';
    const half = this.terrain.halfSize - 8;
    const areaFactor = (this.terrain.size / 320) ** 2;
    const attempts = Math.round(1800 * areaFactor);
    const maxRocks = Math.round(
      (biome === 'arid' || biome === 'alpine' || biome === 'volcanic'
        ? 175
        : biome === 'polar'
          ? 140
          : 130) * areaFactor,
    );
    const maxPines = Math.round(
      (biome === 'arid'
        ? 0
        : biome === 'volcanic'
          ? 95
          : biome === 'polar'
            ? 65
            : biome === 'alpine'
              ? 480
              : biome === 'tropical'
                ? 90
                : 420) * areaFactor,
    );
    const maxRounds = Math.round(
      (biome === 'arid'
        ? this.terrain.oasisCenter
          ? 76
          : 24
        : biome === 'volcanic'
          ? 60
          : biome === 'polar'
            ? 0
            : biome === 'tropical'
              ? 420
              : 280) * areaFactor,
    );
    const maxFlowers = Math.round(
      (biome === 'polar' || biome === 'volcanic'
        ? 0
        : biome === 'arid'
          ? this.terrain.oasisCenter
            ? 48
            : 0
          : biome === 'tropical'
            ? 280
            : 220) * areaFactor,
    );
    const openCenterRadius = Math.min(42, this.terrain.halfSize * 0.26);
    const flowerPalette = [0xfef08a, 0xf9a8d4, 0xfb923c, 0xfaf5ff];
    const scrubLeaves = [0x8b9454, 0x9ea15f, 0x7b884c];
    const desertRocks = [0xb98258, 0xa87148, 0xc9966b];
    const alpineRocks = [0x7e858c, 0x6b727a, 0x90979e];
    const volcanicRocks = [0x332f33, 0x433d42, 0x262326];
    const rockPalette =
      biome === 'volcanic'
        ? volcanicRocks
        : biome === 'arid'
          ? desertRocks
          : biome === 'alpine' || biome === 'polar'
            ? alpineRocks
            : PALETTE.rock;

    // Dedicated lush oasis grove (emerald trees + wildflowers) ringing desert oases
    if (this.terrain.preset === 'desert' && this.terrain.oasisCenter) {
      const oasis = this.terrain.oasisCenter;
      const oasisLeaves = [0x2e8b47, 0x3da352, 0x4db85c, 0x22763b];
      for (let i = 0; i < 160; i++) {
        const ang = rand() * Math.PI * 2;
        const r = oasis.radius * (0.85 + rand() * 1.1);
        const ox = oasis.x + Math.cos(ang) * r;
        const oz = oasis.z + Math.sin(ang) * r;
        if (Math.abs(ox) > half || Math.abs(oz) > half) continue;
        const oy = this.terrain.getHeightAt(ox, oz);
        if (oy < this.terrain.waterLevel + 0.25) continue;
        if (this.terrain.getSlopeAt(ox, oz) > 0.45) continue;
        if (roundSpots.length < maxRounds) {
          roundSpots.push({
            x: ox,
            y: oy - 0.08,
            z: oz,
            scale: 0.85 + rand() * 0.55,
            rotY: rand() * Math.PI * 2,
            colorHex: oasisLeaves[Math.floor(rand() * oasisLeaves.length)],
          });
        } else if (flowerSpots.length < maxFlowers) {
          flowerSpots.push({
            x: ox,
            y: oy - 0.02,
            z: oz,
            scale: 0.85 + rand() * 0.55,
            rotY: rand() * Math.PI * 2,
            colorHex: flowerPalette[Math.floor(rand() * flowerPalette.length)],
          });
        }
      }
    }

    for (let i = 0; i < attempts; i++) {
      const x = (rand() * 2 - 1) * half;
      const z = (rand() * 2 - 1) * half;
      const y = this.terrain.getHeightAt(x, z);

      // Keep underwater and sandy banks clear
      if (y < 0.95) continue;

      const distFromCenter = Math.hypot(x, z);
      // Leave central starter valley mostly open for city building
      if (distFromCenter < openCenterRadius && rand() < 0.92) continue;

      const slope = this.terrain.getSlopeAt(x, z);
      if (slope > 0.52) continue;

      if (slope > 0.34 || rand() < (biome === 'arid' || biome === 'polar' ? 0.22 : 0.08)) {
        if (rockSpots.length < maxRocks) {
          rockSpots.push({
            x,
            y: y - 0.15,
            z,
            scale: 0.6 + rand() * 1.15,
            rotY: rand() * Math.PI * 2,
            colorHex: rockPalette[Math.floor(rand() * rockPalette.length)],
          });
        }
        continue;
      }

      if (biome === 'arid' && rand() < 0.72) continue;
      if (biome === 'volcanic' && (y > 9.5 || rand() < 0.55)) continue;

      // Biome-specific pine vs broadleaf mix
      const isPine =
        biome === 'polar'
          ? true
          : biome === 'arid'
            ? false
            : biome === 'alpine'
              ? y > 3.0
                ? rand() < 0.9
                : rand() < 0.72
              : biome === 'tropical'
                ? rand() < 0.14
                : y > 5.0
                  ? rand() < 0.78
                  : rand() < 0.45;

      if (isPine && pineSpots.length < maxPines) {
        pineSpots.push({
          x,
          y: y - 0.1,
          z,
          scale: 0.78 + rand() * 0.65,
          rotY: rand() * Math.PI * 2,
          colorHex: PALETTE.pineLeaves[Math.floor(rand() * PALETTE.pineLeaves.length)],
        });
      } else if (!isPine && roundSpots.length < maxRounds) {
        const roundPalette = biome === 'arid' ? scrubLeaves : PALETTE.roundLeaves;
        roundSpots.push({
          x,
          y: y - 0.1,
          z,
          scale: biome === 'arid' ? 0.48 + rand() * 0.35 : 0.8 + rand() * 0.55,
          rotY: rand() * Math.PI * 2,
          colorHex: roundPalette[Math.floor(rand() * roundPalette.length)],
        });
      } else if (y < 5.5 && flowerSpots.length < maxFlowers && rand() < 0.45) {
        flowerSpots.push({
          x,
          y: y - 0.02,
          z,
          scale: 0.75 + rand() * 0.55,
          rotY: rand() * Math.PI * 2,
          colorHex: flowerPalette[Math.floor(rand() * flowerPalette.length)],
        });
      }
    }

    const dummy = new THREE.Object3D();
    const color = new THREE.Color();

    // Shared trunk material
    const trunkMat = new THREE.MeshStandardMaterial({
      color: PALETTE.treeTrunk,
      roughness: 0.9,
      flatShading: false,
    });
    const foliageMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xdcebf7,
      emissiveIntensity: 0,
      roughness: 0.86,
      flatShading: false,
    });
    applySnowShader(foliageMat, { isInstanced: true, liftMeters: 0.06 });
    this.foliageMat = foliageMat;

    // 1) Pine trees (flared trunk + 3 layered staggered needle tiers)
    if (pineSpots.length > 0) {
      const trunkGeo = new THREE.CylinderGeometry(0.16, 0.34, 1.45, 7);
      trunkGeo.translate(0, 0.72, 0);
      const lowerConeGeo = new THREE.ConeGeometry(1.42, 2.3, 9);
      lowerConeGeo.translate(0, 2.0, 0);
      const midConeGeo = new THREE.ConeGeometry(1.12, 2.05, 9);
      midConeGeo.rotateY(0.45);
      midConeGeo.translate(0, 3.1, 0);
      const upperConeGeo = new THREE.ConeGeometry(0.76, 1.75, 9);
      upperConeGeo.rotateY(0.9);
      upperConeGeo.translate(0, 4.15, 0);

      const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, pineSpots.length);
      const lowers = new THREE.InstancedMesh(lowerConeGeo, foliageMat, pineSpots.length);
      const mids = new THREE.InstancedMesh(midConeGeo, foliageMat, pineSpots.length);
      const uppers = new THREE.InstancedMesh(upperConeGeo, foliageMat, pineSpots.length);

      trunks.castShadow = false;
      lowers.castShadow = true;
      lowers.receiveShadow = true;
      mids.castShadow = false;
      mids.receiveShadow = true;
      uppers.castShadow = false;

      const pineRecords: PropGroupRecord['spots'] = [];
      pineSpots.forEach((s, idx) => {
        dummy.position.set(s.x, s.y, s.z);
        dummy.rotation.set(0, s.rotY, 0);
        dummy.scale.setScalar(s.scale);
        dummy.updateMatrix();
        trunks.setMatrixAt(idx, dummy.matrix);
        lowers.setMatrixAt(idx, dummy.matrix);
        mids.setMatrixAt(idx, dummy.matrix);
        uppers.setMatrixAt(idx, dummy.matrix);
        pineRecords.push({
          x: s.x,
          z: s.z,
          scale: s.scale,
          rotY: s.rotY,
          yOffset: -0.1,
          rotX: 0,
          cleared: false,
          matrix: dummy.matrix.clone(),
        });

        color.setHex(s.colorHex);
        lowers.setColorAt(idx, color);
        mids.setColorAt(idx, color.clone().offsetHSL(0, 0, 0.025));
        uppers.setColorAt(idx, color.clone().offsetHSL(0, 0, 0.055));
      });

      this.group.add(trunks, lowers, mids, uppers);
      this.propGroups.push({
        meshes: [trunks, lowers, mids, uppers],
        spots: pineRecords,
      });
    }

    // 2) Broadleaf stylized trees (tapered trunk + 3-cluster smooth canopy)
    if (roundSpots.length > 0) {
      const trunkGeo = new THREE.CylinderGeometry(0.15, 0.3, 1.7, 7);
      trunkGeo.translate(0, 0.85, 0);
      const cMain = new THREE.SphereGeometry(1.18, 8, 6);
      cMain.scale(1.0, 0.9, 1.0);
      cMain.translate(0, 2.65, 0);
      const cLeft = new THREE.SphereGeometry(0.84, 7, 5);
      cLeft.translate(-0.62, 2.3, 0.38);
      const cRight = new THREE.SphereGeometry(0.82, 7, 5);
      cRight.translate(0.58, 2.36, -0.34);
      const crownGeo = mergeGeometriesSimple([cMain, cLeft, cRight]);

      const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, roundSpots.length);
      const crowns = new THREE.InstancedMesh(crownGeo, foliageMat, roundSpots.length);
      trunks.castShadow = false;
      crowns.castShadow = true;
      crowns.receiveShadow = true;

      const roundRecords: PropGroupRecord['spots'] = [];
      roundSpots.forEach((s, idx) => {
        dummy.position.set(s.x, s.y, s.z);
        dummy.rotation.set(0, s.rotY, 0);
        dummy.scale.setScalar(s.scale);
        dummy.updateMatrix();
        trunks.setMatrixAt(idx, dummy.matrix);
        crowns.setMatrixAt(idx, dummy.matrix);
        crowns.setColorAt(idx, color.setHex(s.colorHex));
        roundRecords.push({
          x: s.x,
          z: s.z,
          scale: s.scale,
          rotY: s.rotY,
          yOffset: -0.1,
          rotX: 0,
          cleared: false,
          matrix: dummy.matrix.clone(),
        });
      });

      this.group.add(trunks, crowns);
      this.propGroups.push({
        meshes: [trunks, crowns],
        spots: roundRecords,
      });
    }

    // 3) Smooth twin-rock clusters
    if (rockSpots.length > 0) {
      const rMain = new THREE.IcosahedronGeometry(0.92, 1);
      rMain.scale(1.22, 0.72, 1.0);
      const rSub = new THREE.IcosahedronGeometry(0.54, 1);
      rSub.scale(1.1, 0.8, 0.95);
      rSub.translate(0.68, -0.14, 0.42);
      const rockGeo = mergeGeometriesSimple([rMain, rSub]);
      const rockMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: 0xdcebf7,
        emissiveIntensity: 0,
        roughness: 0.94,
        flatShading: false,
      });
      applySnowShader(rockMat, { isInstanced: true, liftMeters: 0.06 });
      this.rockMat = rockMat;
      const rocks = new THREE.InstancedMesh(rockGeo, rockMat, rockSpots.length);
      rocks.castShadow = false;
      rocks.receiveShadow = true;

      const rockRecords: PropGroupRecord['spots'] = [];
      rockSpots.forEach((s, idx) => {
        dummy.position.set(s.x, s.y + 0.25 * s.scale, s.z);
        dummy.rotation.set(s.rotY * 0.3, s.rotY, 0);
        dummy.scale.setScalar(s.scale);
        dummy.updateMatrix();
        rocks.setMatrixAt(idx, dummy.matrix);
        rocks.setColorAt(idx, color.setHex(s.colorHex));
        rockRecords.push({
          x: s.x,
          z: s.z,
          scale: s.scale,
          rotY: s.rotY,
          yOffset: -0.15 + 0.25 * s.scale,
          rotX: s.rotY * 0.3,
          cleared: false,
          matrix: dummy.matrix.clone(),
        });
      });

      this.group.add(rocks);
      this.propGroups.push({
        meshes: [rocks],
        spots: rockRecords,
      });
    }

    // 4) Meadow wildflower & grass tuft clusters
    if (flowerSpots.length > 0) {
      const f1 = new THREE.SphereGeometry(0.22, 6, 5);
      f1.translate(-0.24, 0.24, 0.14);
      const f2 = new THREE.SphereGeometry(0.18, 6, 5);
      f2.translate(0.22, 0.2, -0.16);
      const f3 = new THREE.SphereGeometry(0.16, 6, 5);
      f3.translate(0.05, 0.28, 0.24);
      const flowerGeo = mergeGeometriesSimple([f1, f2, f3]);
      const flowers = new THREE.InstancedMesh(flowerGeo, foliageMat, flowerSpots.length);
      flowers.receiveShadow = true;

      const flowerRecords: PropGroupRecord['spots'] = [];
      flowerSpots.forEach((s, idx) => {
        dummy.position.set(s.x, s.y, s.z);
        dummy.rotation.set(0, s.rotY, 0);
        dummy.scale.setScalar(s.scale);
        dummy.updateMatrix();
        flowers.setMatrixAt(idx, dummy.matrix);
        flowers.setColorAt(idx, color.setHex(s.colorHex));
        flowerRecords.push({
          x: s.x,
          z: s.z,
          scale: s.scale,
          rotY: s.rotY,
          yOffset: -0.02,
          rotX: 0,
          cleared: false,
          matrix: dummy.matrix.clone(),
        });
      });

      this.group.add(flowers);
      this.propGroups.push({
        meshes: [flowers],
        spots: flowerRecords,
      });
    }
  }

  /** Restores all trees and rocks (called before loading or resetting a city) */
  public restoreAllNature(): void {
    for (const group of this.propGroups) {
      let dirty = false;
      for (let i = 0; i < group.spots.length; i++) {
        const spot = group.spots[i];
        if (!spot.cleared) continue;
        spot.cleared = false;
        for (const mesh of group.meshes) {
          mesh.setMatrixAt(i, spot.matrix);
        }
        dirty = true;
      }
      if (dirty) {
        for (const mesh of group.meshes) {
          mesh.instanceMatrix.needsUpdate = true;
        }
      }
    }
  }

  /** Hides trees and rocks overlapping newly constructed roads */
  public clearNatureAlongPoints(
    points: Array<{ x: number; z: number }>,
    clearanceRadius: number,
  ): void {
    if (points.length === 0) return;
    const rSq = clearanceRadius * clearanceRadius;
    const zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);

    for (const group of this.propGroups) {
      let dirty = false;
      for (let i = 0; i < group.spots.length; i++) {
        const spot = group.spots[i];
        if (spot.cleared) continue;

        for (let p = 0; p < points.length; p++) {
          const dx = spot.x - points[p].x;
          const dz = spot.z - points[p].z;
          if (dx * dx + dz * dz <= rSq) {
            spot.cleared = true;
            for (const mesh of group.meshes) {
              mesh.setMatrixAt(i, zeroMat);
            }
            dirty = true;
            break;
          }
        }
      }

      if (dirty) {
        for (const mesh of group.meshes) {
          mesh.instanceMatrix.needsUpdate = true;
        }
      }
    }
  }

  /** Updates Gerstner ocean shader uniforms, live tidal surface, rainwater pools, and gradual terrain snow */
  public update(
    elapsedSeconds: number,
    windStrength = 0.25,
    tideOffset = 0,
    snowAccumulation = 0,
    sunDir?: THREE.Vector3,
    sunColor?: THREE.Color,
    skyColor?: THREE.Color,
    fogColor?: THREE.Color,
    fogDensity = 0.0022,
    surfaceWater?: SurfaceWaterSystem,
    rainIntensity = 0,
  ): void {
    const u = this.waterShaderMat.uniforms;
    u.uTime.value = elapsedSeconds;
    u.uWindStrength.value = windStrength;
    u.uWaterLevel.value = this.terrain.waterLevel + tideOffset;
    if (sunDir) (u.uSunDir.value as THREE.Vector3).copy(sunDir).normalize();
    if (sunColor) (u.uSunColor.value as THREE.Color).copy(sunColor);
    if (skyColor) (u.uSkyColor.value as THREE.Color).copy(skyColor);
    if (fogColor) (u.uFogColor.value as THREE.Color).copy(fogColor);
    u.uFogDensity.value = fogDensity;

    // Update downhill-flowing rainwater accumulation surface
    if (surfaceWater && surfaceWater.maxDepth > 0.015) {
      this.puddleMesh.visible = true;
      if (surfaceWater.version !== this.lastWaterTexVersion) {
        this.lastWaterTexVersion = surfaceWater.version;
        this.bakePuddleTexture(surfaceWater);
      }
      const pu = this.puddleShaderMat.uniforms;
      pu.uTime.value = elapsedSeconds;
      pu.uRainIntensity.value = rainIntensity;
      pu.uWaterLevel.value = this.terrain.waterLevel + tideOffset;
      if (sunDir) (pu.uSunDir.value as THREE.Vector3).copy(sunDir).normalize();
      if (sunColor) (pu.uSunColor.value as THREE.Color).copy(sunColor);
      if (skyColor) (pu.uSkyColor.value as THREE.Color).copy(skyColor);
      if (fogColor) (pu.uFogColor.value as THREE.Color).copy(fogColor);
      pu.uFogDensity.value = fogDensity;
    } else {
      this.puddleMesh.visible = false;
    }

    // Raise/lower diorama edge cross-section water wall smoothly with tide
    this.waterWallMesh.position.y = tideOffset;

    // Dust foliage & rocks gently with accumulating snow
    if (this.foliageMat) {
      this.foliageMat.emissiveIntensity = snowAccumulation * 0.42;
    }
    if (this.rockMat) {
      this.rockMat.emissiveIntensity = snowAccumulation * 0.35;
    }

    const wetness = surfaceWater?.wetness ?? 0;

    // Recompute terrain vertex colors when snow, wetness, or intertidal tide shifts meaningfully
    if (
      Math.abs(snowAccumulation - this.lastColorSnow) > 0.015 ||
      Math.abs(tideOffset - this.lastColorTide) > 0.025 ||
      Math.abs(wetness - this.lastColorWetness) > 0.05
    ) {
      this.lastColorSnow = snowAccumulation;
      this.lastColorTide = tideOffset;
      this.lastColorWetness = wetness;
      this.updateVertexColors(this.groundMesh.geometry, snowAccumulation, tideOffset, wetness);
    }
  }

  public dispose(): void {
    this.heightTex?.dispose();
    this.puddleTex?.dispose();
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => m.dispose());
        } else {
          obj.material.dispose();
        }
      }
    });
  }
}
