import * as THREE from 'three';
import type { WorldSmokeEmitter } from '../assets/SmokeTypes';

const SMOKE_FADE_COLOR = new THREE.Color(0xf8fafc);

interface SmokeParticle {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  maxAge: number;
  baseScale: number;
  rotY: number;
  rotSpeed: number;
  colorHex: number;
}

const MAX_PARTICLES = 640;

/**
 * Instanced low-poly smoke & steam puff renderer for industrial chimneys,
 * coal power plants, incinerators, and nuclear cooling towers.
 */
export class SmokeRenderer {
  public readonly group = new THREE.Group();
  private readonly geo: THREE.BufferGeometry;
  private readonly mat: THREE.MeshStandardMaterial;
  private readonly mesh: THREE.InstancedMesh;
  private readonly particles: SmokeParticle[] = [];
  private readonly spawnAccum = new Map<string, number>();
  private readonly dummy = new THREE.Object3D();
  private readonly tmpColor = new THREE.Color();
  private rng = 49157;

  constructor() {
    this.geo = new THREE.SphereGeometry(0.56, 16, 12);
    this.mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.54,
      roughness: 0.96,
      metalness: 0.0,
      flatShading: false,
      depthWrite: false,
    });

    this.mesh = new THREE.InstancedMesh(this.geo, this.mat, MAX_PARTICLES);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    const white = new THREE.Color(0xffffff);
    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.mesh.setColorAt(i, white);
      this.particles.push({
        active: false,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        age: 0,
        maxAge: 3,
        baseScale: 1,
        rotY: 0,
        rotSpeed: 0,
        colorHex: 0xffffff,
      });
    }
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    this.group.add(this.mesh);
  }

  private rand(): number {
    this.rng = (this.rng * 1664525 + 1013904223) >>> 0;
    return this.rng / 4294967296;
  }

  private spawnParticle(e: WorldSmokeEmitter): void {
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.particles[i];
      if (!p.active) {
        p.active = true;
        p.x = e.x + (this.rand() - 0.5) * 0.25 * e.scale;
        p.y = e.y;
        p.z = e.z + (this.rand() - 0.5) * 0.25 * e.scale;
        p.vx = 0.65 + (this.rand() - 0.35) * 0.45;
        p.vy = (1.45 + this.rand() * 0.85) * (0.85 + e.scale * 0.15);
        p.vz = 0.3 + (this.rand() - 0.4) * 0.4;
        p.age = 0;
        p.maxAge = 3.0 + this.rand() * 1.5;
        p.baseScale = e.scale * (0.65 + this.rand() * 0.35);
        p.rotY = this.rand() * Math.PI * 2;
        p.rotSpeed = (this.rand() - 0.5) * 1.2;
        p.colorHex = e.color;
        return;
      }
    }
  }

  public update(dt: number, emitters: WorldSmokeEmitter[], simSpeed: number): void {
    const clampedDt = Math.min(dt, 0.08);
    const speedFactor = simSpeed === 0 ? 0.35 : Math.min(2.2, 0.7 + simSpeed * 0.35);
    const stepDt = clampedDt * speedFactor;

    // Emit new smoke puffs from active stacks
    const activeKeys = new Set<string>();
    for (let i = 0; i < emitters.length; i++) {
      const e = emitters[i];
      const key = `${Math.round(e.x * 10)}_${Math.round(e.z * 10)}_${i}`;
      activeKeys.add(key);
      const prevAcc = this.spawnAccum.get(key) ?? this.rand() * 0.4;
      let acc = prevAcc + stepDt * e.rate;
      while (acc >= 1) {
        acc -= 1;
        this.spawnParticle(e);
      }
      this.spawnAccum.set(key, acc);
    }

    if (this.spawnAccum.size > emitters.length + 24) {
      for (const k of this.spawnAccum.keys()) {
        if (!activeKeys.has(k)) this.spawnAccum.delete(k);
      }
    }

    // Advance & render active particles
    let activeCount = 0;
    const dummy = this.dummy;
    const col = this.tmpColor;

    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.particles[i];
      if (!p.active) continue;

      p.age += stepDt;
      if (p.age >= p.maxAge) {
        p.active = false;
        continue;
      }

      const life = p.age / p.maxAge;
      p.x += (p.vx + Math.sin(p.age * 2.1 + i) * 0.16) * stepDt;
      p.y += p.vy * stepDt;
      p.z += (p.vz + Math.cos(p.age * 1.8 + i) * 0.14) * stepDt;
      p.rotY += p.rotSpeed * stepDt;

      // Smooth puff curve: quick billow up to 40% life, then gently dissolve
      const grow = life < 0.25 ? 0.45 + (life / 0.25) * 0.95 : 1.4 - ((life - 0.25) / 0.75) * 1.25;
      const scale = Math.max(0.05, p.baseScale * grow);

      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(p.age * 0.5, p.rotY, 0);
      dummy.scale.set(scale, scale * 0.86, scale);
      dummy.updateMatrix();
      this.mesh.setMatrixAt(activeCount, dummy.matrix);

      col.setHex(p.colorHex).lerp(SMOKE_FADE_COLOR, life * 0.4);
      this.mesh.setColorAt(activeCount, col);
      activeCount += 1;
    }

    this.mesh.count = activeCount;
    if (activeCount > 0) {
      this.mesh.instanceMatrix.needsUpdate = true;
      if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    }
  }

  public dispose(): void {
    this.geo.dispose();
    this.mat.dispose();
    this.mesh.dispose();
  }
}
