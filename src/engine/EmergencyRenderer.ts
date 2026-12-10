import * as THREE from 'three';
import type { EmergencySystem } from '../sim/EmergencySystem';
import type { TerrainData } from '../sim/TerrainData';

/**
 * 3D visual effects for active fires, car accidents, crime alerts, and tornado funnel clouds.
 */
export class EmergencyRenderer {
  public readonly group = new THREE.Group();

  private readonly flameGeo = new THREE.ConeGeometry(1.15, 3.8, 7);
  private readonly smokeGeo = new THREE.SphereGeometry(0.95, 10, 8);
  private readonly ringGeo = new THREE.RingGeometry(2.6, 3.2, 28);
  private readonly beaconGeo = new THREE.OctahedronGeometry(0.95, 0);
  private readonly coneGeo = new THREE.ConeGeometry(0.42, 0.9, 8);
  private readonly funnelRingGeo = new THREE.TorusGeometry(1.0, 0.24, 8, 20);

  private readonly flameMat = new THREE.MeshBasicMaterial({
    color: 0xff7a18,
    transparent: true,
    opacity: 0.9,
  });
  private readonly innerFlameMat = new THREE.MeshBasicMaterial({
    color: 0xfde047,
    transparent: true,
    opacity: 0.95,
  });
  private readonly smokeMat = new THREE.MeshStandardMaterial({
    color: 0x262930,
    roughness: 0.95,
    transparent: true,
    opacity: 0.72,
  });
  private readonly accidentMat = new THREE.MeshBasicMaterial({
    color: 0xf59e0b,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.85,
  });
  private readonly crimeMat = new THREE.MeshBasicMaterial({
    color: 0x3b82f6,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.88,
  });
  private readonly tornadoMat = new THREE.MeshStandardMaterial({
    color: 0x4b5563,
    roughness: 0.9,
    transparent: true,
    opacity: 0.58,
  });

  private readonly incidentPool = new THREE.Group();
  private readonly tornadoGroup = new THREE.Group();

  constructor() {
    this.ringGeo.rotateX(-Math.PI / 2);
    this.funnelRingGeo.rotateX(Math.PI / 2);

    for (let i = 0; i < 6; i++) {
      const tier = i / 5;
      const ring = new THREE.Mesh(this.funnelRingGeo, this.tornadoMat);
      ring.position.y = 2.0 + tier * 24;
      const radiusScale = 1.6 + tier * 7.8;
      ring.scale.set(radiusScale, 1.4, radiusScale);
      this.tornadoGroup.add(ring);
    }
    this.tornadoGroup.visible = false;
    this.group.add(this.incidentPool);
    this.group.add(this.tornadoGroup);
  }

  public update(
    elapsedSeconds: number,
    emergency: EmergencySystem,
    terrain: TerrainData,
  ): void {
    // Ensure incident markers match count
    const active = Array.from(emergency.incidents.values());
    while (this.incidentPool.children.length < active.length) {
      const marker = new THREE.Group();
      const ring = new THREE.Mesh(this.ringGeo, this.accidentMat);
      ring.position.y = 0.25;
      marker.add(ring);

      const f1 = new THREE.Mesh(this.flameGeo, this.flameMat);
      f1.position.y = 2.0;
      const f2 = new THREE.Mesh(this.flameGeo, this.innerFlameMat);
      f2.position.set(0.45, 1.7, 0.3);
      f2.scale.setScalar(0.72);
      const s1 = new THREE.Mesh(this.smokeGeo, this.smokeMat);
      s1.position.y = 4.6;
      const b1 = new THREE.Mesh(this.beaconGeo, this.crimeMat);
      b1.position.y = 4.2;
      const c1 = new THREE.Mesh(this.coneGeo, this.accidentMat);
      c1.position.set(-1.3, 0.5, 1.0);
      const c2 = new THREE.Mesh(this.coneGeo, this.accidentMat);
      c2.position.set(1.3, 0.5, -1.0);
      marker.add(f1, f2, s1, b1, c1, c2);
      this.incidentPool.add(marker);
    }

    for (let i = 0; i < this.incidentPool.children.length; i++) {
      const marker = this.incidentPool.children[i] as THREE.Group;
      if (i >= active.length) {
        marker.visible = false;
        continue;
      }

      const inc = active[i];
      marker.visible = true;
      const baseY = Math.max(inc.y, terrain.getHeightAt(inc.x, inc.z) + 0.15);
      marker.position.set(inc.x, baseY, inc.z);

      const ring = marker.children[0] as THREE.Mesh;
      const f1 = marker.children[1] as THREE.Mesh;
      const f2 = marker.children[2] as THREE.Mesh;
      const s1 = marker.children[3] as THREE.Mesh;
      const b1 = marker.children[4] as THREE.Mesh;
      const c1 = marker.children[5] as THREE.Mesh;
      const c2 = marker.children[6] as THREE.Mesh;

      const pulse = 0.9 + Math.sin(elapsedSeconds * 7 + i) * 0.18;
      ring.scale.setScalar(pulse);

      if (inc.kind === 'fire') {
        ring.material = this.flameMat;
        f1.visible = true;
        f2.visible = true;
        s1.visible = true;
        b1.visible = false;
        c1.visible = false;
        c2.visible = false;

        const fScale = 0.85 + Math.sin(elapsedSeconds * 13 + i * 2) * 0.25;
        f1.scale.set(1, fScale, 1);
        f1.rotation.y = elapsedSeconds * 3.5;
        f2.scale.set(0.7, 0.65 + Math.cos(elapsedSeconds * 16 + i) * 0.2, 0.7);
        s1.position.y = 4.2 + ((elapsedSeconds * 2.2 + i) % 2.8);
        s1.scale.setScalar(0.85 + ((elapsedSeconds * 0.7 + i) % 1.0) * 0.7);
      } else if (inc.kind === 'accident') {
        ring.material = this.accidentMat;
        f1.visible = false;
        f2.visible = false;
        s1.visible = false;
        b1.visible = true;
        c1.visible = true;
        c2.visible = true;
        b1.material = Math.sin(elapsedSeconds * 12) > 0 ? this.flameMat : this.accidentMat;
        b1.position.y = 3.2 + Math.sin(elapsedSeconds * 5) * 0.35;
        b1.rotation.y = elapsedSeconds * 2.5;
      } else {
        ring.material = this.crimeMat;
        f1.visible = false;
        f2.visible = false;
        s1.visible = false;
        b1.visible = true;
        c1.visible = false;
        c2.visible = false;
        b1.material = Math.sin(elapsedSeconds * 14) > 0 ? this.crimeMat : this.flameMat;
        b1.position.y = 4.6 + Math.sin(elapsedSeconds * 5) * 0.45;
        b1.rotation.y = elapsedSeconds * 3.2;
      }
    }

    // Tornado funnel cloud
    const dis = emergency.activeDisaster;
    if (dis && dis.kind === 'tornado') {
      this.tornadoGroup.visible = true;
      const groundY = Math.max(terrain.waterLevel, terrain.getHeightAt(dis.x, dis.z));
      this.tornadoGroup.position.set(dis.x, groundY, dis.z);
      for (let i = 0; i < this.tornadoGroup.children.length; i++) {
        const ring = this.tornadoGroup.children[i];
        const tier = i / 5;
        const sway = Math.sin(elapsedSeconds * 4.5 + i * 0.9) * (0.6 + tier * 2.2);
        const swayZ = Math.cos(elapsedSeconds * 4.0 + i * 0.9) * (0.6 + tier * 2.2);
        ring.position.set(sway, 1.8 + tier * 24, swayZ);
        ring.rotation.y = elapsedSeconds * (6 - tier * 2.5);
      }
    } else {
      this.tornadoGroup.visible = false;
    }
  }

  public dispose(): void {
    this.flameGeo.dispose();
    this.smokeGeo.dispose();
    this.ringGeo.dispose();
    this.beaconGeo.dispose();
    this.coneGeo.dispose();
    this.funnelRingGeo.dispose();
    this.flameMat.dispose();
    this.innerFlameMat.dispose();
    this.smokeMat.dispose();
    this.accidentMat.dispose();
    this.crimeMat.dispose();
    this.tornadoMat.dispose();
  }
}
