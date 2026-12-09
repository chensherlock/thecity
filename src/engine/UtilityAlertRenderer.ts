import * as THREE from 'three';
import type { ServiceSystem } from '../sim/services/ServiceSystem';
import type { ZoneSystem } from '../sim/zoning/ZoneSystem';

type AlertKind = 'power' | 'water' | 'both';

interface AlertEntry {
  sprite: THREE.Sprite;
  kind: AlertKind;
  phase: number;
}

function createAlertTexture(kind: AlertKind): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const w = kind === 'both' ? 176 : 128;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, w, h);

  // Drop shadow + rounded red pill/circle badge
  const pad = 12;
  const rw = w - pad * 2;
  const rh = h - pad * 2;
  const r = rh / 2;

  ctx.beginPath();
  ctx.moveTo(pad + r, pad);
  ctx.lineTo(pad + rw - r, pad);
  ctx.arcTo(pad + rw, pad, pad + rw, pad + r, r);
  ctx.arcTo(pad + rw, pad + rh, pad + rw - r, pad + rh, r);
  ctx.lineTo(pad + r, pad + rh);
  ctx.arcTo(pad, pad + rh, pad, pad + r, r);
  ctx.arcTo(pad, pad, pad + r, pad, r);
  ctx.closePath();

  ctx.fillStyle = 'rgba(220, 38, 38, 0.94)';
  ctx.fill();
  ctx.lineWidth = 8;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();

  const drawLightning = (cx: number, cy: number, scale: number) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(scale, scale);
    ctx.beginPath();
    ctx.moveTo(4, -28);
    ctx.lineTo(-16, 4);
    ctx.lineTo(-2, 4);
    ctx.lineTo(-8, 28);
    ctx.lineTo(16, -4);
    ctx.lineTo(2, -4);
    ctx.closePath();
    ctx.fillStyle = '#fde047';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#78350f';
    ctx.stroke();
    ctx.restore();
  };

  const drawWaterDrop = (cx: number, cy: number, scale: number) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(scale, scale);
    ctx.beginPath();
    ctx.moveTo(0, -26);
    ctx.bezierCurveTo(18, -2, 20, 14, 0, 26);
    ctx.bezierCurveTo(-20, 14, -18, -2, 0, -26);
    ctx.closePath();
    ctx.fillStyle = '#38bdf8';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#0c4a6e';
    ctx.stroke();
    ctx.restore();
  };

  if (kind === 'power') {
    drawLightning(w / 2, h / 2, 1.15);
  } else if (kind === 'water') {
    drawWaterDrop(w / 2, h / 2, 1.15);
  } else {
    drawLightning(w * 0.34, h / 2, 0.95);
    drawWaterDrop(w * 0.66, h / 2, 0.95);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Renders floating 3D alert sprites above any building lacking power or water.
 */
export class UtilityAlertRenderer {
  public readonly group = new THREE.Group();
  private readonly entries = new Map<string, AlertEntry>();
  private readonly textures: Record<AlertKind, THREE.CanvasTexture | null>;
  private readonly materials: Record<AlertKind, THREE.SpriteMaterial>;

  constructor() {
    this.textures = {
      power: createAlertTexture('power'),
      water: createAlertTexture('water'),
      both: createAlertTexture('both'),
    };
    this.materials = {
      power: new THREE.SpriteMaterial({
        map: this.textures.power ?? undefined,
        color: 0xffffff,
        transparent: true,
        depthTest: true,
        depthWrite: false,
      }),
      water: new THREE.SpriteMaterial({
        map: this.textures.water ?? undefined,
        color: 0xffffff,
        transparent: true,
        depthTest: true,
        depthWrite: false,
      }),
      both: new THREE.SpriteMaterial({
        map: this.textures.both ?? undefined,
        color: 0xffffff,
        transparent: true,
        depthTest: true,
        depthWrite: false,
      }),
    };
  }

  public update(elapsedSeconds: number, zones: ZoneSystem, services: ServiceSystem): void {
    // Remove resolved or deleted buildings
    for (const [id, entry] of this.entries) {
      const b = zones.buildings.get(id);
      const st = services.buildingUtilityStatus.get(id);
      if (!b || !st || (st.hasPower && st.hasWater)) {
        this.group.remove(entry.sprite);
        this.entries.delete(id);
      }
    }

    // Add or animate shortage badges
    for (const b of zones.buildings.values()) {
      const st = services.buildingUtilityStatus.get(b.id);
      if (!st || (st.hasPower && st.hasWater)) continue;

      const kind: AlertKind = !st.hasPower && !st.hasWater ? 'both' : !st.hasPower ? 'power' : 'water';
      let entry = this.entries.get(b.id);
      if (!entry) {
        const sprite = new THREE.Sprite(this.materials[kind]);
        const phase = Math.abs(b.x * 0.17 + b.z * 0.23);
        entry = { sprite, kind, phase };
        this.entries.set(b.id, entry);
        this.group.add(sprite);
      } else if (entry.kind !== kind) {
        entry.kind = kind;
        entry.sprite.material = this.materials[kind];
      }

      const roofH = b.level === 1 ? 4.8 : b.level === 2 ? 7.2 : 11.4;
      const bob = Math.sin(elapsedSeconds * 3.4 + entry.phase) * 0.28;
      const pulse = 1 + Math.sin(elapsedSeconds * 4.6 + entry.phase) * 0.08;
      entry.sprite.position.set(b.x, b.y + roofH + 2.0 + bob, b.z);
      entry.sprite.scale.set((kind === 'both' ? 3.3 : 2.4) * pulse, 2.4 * pulse, 1);
    }
  }

  public dispose(): void {
    this.group.clear();
    this.entries.clear();
    (Object.keys(this.materials) as AlertKind[]).forEach((k) => {
      this.materials[k].dispose();
      this.textures[k]?.dispose();
    });
  }
}
