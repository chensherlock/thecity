import { RescueEffects } from './RescueEffects';
import * as THREE from 'three';
import { externalModels } from '../assets/ExternalModelLibrary';
import type { EmergencySystem } from '../sim/EmergencySystem';
import type { TerrainData } from '../sim/TerrainData';

function createMoltenLavaTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Base dark volcanic basalt crust
  ctx.fillStyle = '#2a0d06';
  ctx.fillRect(0, 0, size, size);

  // Glowing molten orange magma pools
  for (let i = 0; i < 42; i++) {
    const cx = ((i * 73) % size);
    const cy = ((i * 137) % size);
    const r = 18 + (i % 5) * 10;
    const grad = ctx.createRadialGradient(cx, cy, 2, cx, cy, r);
    grad.addColorStop(0, 'rgba(254, 240, 138, 0.95)');
    grad.addColorStop(0.35, 'rgba(249, 115, 22, 0.85)');
    grad.addColorStop(0.75, 'rgba(185, 28, 28, 0.45)');
    grad.addColorStop(1, 'rgba(42, 13, 6, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Cracked incandescent magma veins
  ctx.strokeStyle = 'rgba(253, 224, 71, 0.82)';
  ctx.lineWidth = 3.2;
  for (let i = 0; i < 18; i++) {
    ctx.beginPath();
    let px = (i * 47) % size;
    let py = (i * 29) % size;
    ctx.moveTo(px, py);
    for (let s = 0; s < 5; s++) {
      px = (px + 28 + ((i + s * 13) % 24) - 12);
      py = (py + 22 + ((i * 7 + s * 19) % 26) - 10);
      ctx.lineTo(px, py);
    }
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 3D visual effects for active fires, realistic car crash scenes (crashed vehicles +
 * injured pedestrian + medical alert), crime alerts, and tornado funnel clouds.
 */
export class EmergencyRenderer {
  public readonly group = new THREE.Group();

  private readonly flameGeo = new THREE.ConeGeometry(1.15, 3.8, 7);
  private readonly smokeGeo = new THREE.SphereGeometry(0.95, 10, 8);
  private readonly ringGeo = new THREE.RingGeometry(2.8, 3.45, 28);
  private readonly beaconGeo = new THREE.OctahedronGeometry(0.9, 0);
  private readonly coneGeo = new THREE.ConeGeometry(0.36, 0.82, 8);
  private readonly funnelRingGeo = new THREE.TorusGeometry(1.0, 0.24, 8, 20);
  private readonly carHullGeo = new THREE.BoxGeometry(1.75, 0.56, 3.2);
  private readonly carRoofGeo = new THREE.BoxGeometry(1.38, 0.44, 1.55);
  private readonly personBodyGeo = new THREE.CapsuleGeometry(0.22, 0.65, 6, 8);
  private readonly personHeadGeo = new THREE.SphereGeometry(0.24, 10, 8);
  private readonly crossBarHGeo = new THREE.BoxGeometry(1.1, 0.34, 0.22);
  private readonly crossBarVGeo = new THREE.BoxGeometry(0.34, 1.1, 0.22);
  private readonly officerVestGeo = new THREE.BoxGeometry(0.54, 0.58, 0.36);
  private readonly officerCapGeo = new THREE.CylinderGeometry(0.25, 0.27, 0.14, 10);
  private readonly officerCapBandGeo = new THREE.CylinderGeometry(0.265, 0.265, 0.05, 10);
  private readonly officerArmGeo = new THREE.BoxGeometry(0.15, 0.56, 0.15);
  private readonly batonGeo = new THREE.CylinderGeometry(0.055, 0.055, 0.68, 8);
  private readonly stretcherFrameGeo = new THREE.BoxGeometry(0.76, 0.1, 1.95);
  private readonly stretcherPadGeo = new THREE.BoxGeometry(0.68, 0.14, 1.82);
  private readonly stretcherLegGeo = new THREE.CylinderGeometry(0.04, 0.04, 0.58, 6);
  private readonly lavaPoolGeo = new THREE.CircleGeometry(10.5, 24);
  private readonly lavaBombGeo = new THREE.DodecahedronGeometry(0.65, 0);
  private readonly lavaNodeGeo = new THREE.CylinderGeometry(1.0, 1.15, 0.42, 12);
  private readonly ashPlumeGeo = new THREE.SphereGeometry(2.6, 10, 8);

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
  private readonly redCrossMat = new THREE.MeshBasicMaterial({
    color: 0xef4444,
  });
  private readonly crashCarAMat = new THREE.MeshStandardMaterial({
    color: 0xe11d48,
    roughness: 0.45,
  });
  private readonly crashCarBMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    roughness: 0.45,
  });
  private readonly crashGlassMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.25,
  });
  private readonly injuredMat = new THREE.MeshStandardMaterial({
    color: 0xf97316,
    roughness: 0.75,
  });
  private readonly skinMat = new THREE.MeshStandardMaterial({
    color: 0xf5d0a9,
    roughness: 0.7,
  });
  private readonly policeUniformMat = new THREE.MeshStandardMaterial({
    color: 0x1e3a8a,
    roughness: 0.65,
  });
  private readonly hiVisVestMat = new THREE.MeshStandardMaterial({
    color: 0xd9f99d,
    emissive: 0xa3e635,
    emissiveIntensity: 0.55,
    roughness: 0.45,
  });
  private readonly whiteTrimMat = new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    roughness: 0.45,
  });
  private readonly paramedicCoatMat = new THREE.MeshStandardMaterial({
    color: 0xf1f5f9,
    roughness: 0.5,
  });
  private readonly stretcherMetalMat = new THREE.MeshStandardMaterial({
    color: 0xcbd5e1,
    roughness: 0.3,
    metalness: 0.72,
  });
  private readonly stretcherPadMat = new THREE.MeshStandardMaterial({
    color: 0xf97316,
    roughness: 0.7,
  });
  private readonly batonMat = new THREE.MeshBasicMaterial({
    color: 0xff3b30,
  });
  private readonly lavaGlowMat = new THREE.MeshBasicMaterial({
    color: 0xff5a1f,
    transparent: true,
    opacity: 0.92,
  });
  private readonly lavaBombMat = new THREE.MeshBasicMaterial({
    color: 0xfacc15,
  });
  private readonly ashPlumeMat = new THREE.MeshStandardMaterial({
    color: 0x2c282b,
    roughness: 0.96,
    transparent: true,
    opacity: 0.76,
  });
  private readonly tornadoMat = new THREE.MeshStandardMaterial({
    color: 0x4b5563,
    roughness: 0.9,
    transparent: true,
    opacity: 0.58,
  });

  private readonly rescueEffects=new RescueEffects();
  private readonly responderBox = new THREE.BoxGeometry(1,1,1);
  private readonly teams = new Map<string, THREE.Group>();
  private readonly incidentPool = new THREE.Group();
  private readonly tornadoGroup = new THREE.Group();
  private readonly volcanoGroup = new THREE.Group();
  private readonly lavaFlowOuterMesh: THREE.InstancedMesh;
  private readonly lavaFlowCoreMesh: THREE.InstancedMesh;
  private readonly lavaCraterMesh: THREE.Mesh;
  private readonly lavaTex = createMoltenLavaTexture();
  private readonly lavaCrustMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xff6a00,
    emissiveIntensity: 1.25,
    roughness: 0.68,
    metalness: 0.08,
  });
  private readonly lavaCoreStdMat = new THREE.MeshStandardMaterial({
    color: 0xffedd5,
    emissive: 0xfde047,
    emissiveIntensity: 1.45,
    roughness: 0.4,
  });
  private lavaModelsAppliedVersion = -1;
  private readonly lavaDummy = new THREE.Object3D();
  private readonly volcanoPlumes: THREE.Mesh[] = [];
  private readonly volcanoBombs: THREE.Mesh[] = [];

  constructor() {
    if (this.lavaTex) {
      this.lavaCrustMat.map = this.lavaTex;
      this.lavaCrustMat.emissiveMap = this.lavaTex;
      this.lavaCoreStdMat.map = this.lavaTex;
      this.lavaCoreStdMat.emissiveMap = this.lavaTex;
    }
    this.ringGeo.rotateX(-Math.PI / 2);
    this.funnelRingGeo.rotateX(Math.PI / 2);
    this.lavaPoolGeo.rotateX(-Math.PI / 2);

    for (let i = 0; i < 6; i++) {
      const tier = i / 5;
      const ring = new THREE.Mesh(this.funnelRingGeo, this.tornadoMat);
      ring.position.y = 2.0 + tier * 24;
      const radiusScale = 1.6 + tier * 7.8;
      ring.scale.set(radiusScale, 1.4, radiusScale);
      this.tornadoGroup.add(ring);
    }
    this.tornadoGroup.visible = false;

    // Volcano eruption crater magma glow + 3D crater rim + billowing ash column + ballistic lava bombs
    const lavaPool = new THREE.Mesh(this.lavaPoolGeo, this.lavaGlowMat);
    lavaPool.position.y = 0.85;
    this.volcanoGroup.add(lavaPool);
    this.lavaCraterMesh = new THREE.Mesh(this.lavaNodeGeo, this.lavaCrustMat);
    this.lavaCraterMesh.position.y = 0.25;
    this.lavaCraterMesh.visible = false;
    this.volcanoGroup.add(this.lavaCraterMesh);
    for (let i = 0; i < 8; i++) {
      const puff = new THREE.Mesh(this.ashPlumeGeo, this.ashPlumeMat);
      this.volcanoPlumes.push(puff);
      this.volcanoGroup.add(puff);
    }
    for (let i = 0; i < 12; i++) {
      const bomb = new THREE.Mesh(this.lavaBombGeo, i % 2 === 0 ? this.lavaGlowMat : this.lavaBombMat);
      this.volcanoBombs.push(bomb);
      this.volcanoGroup.add(bomb);
    }
    this.volcanoGroup.visible = false;

    const maxLavaNodes = 180;
    this.lavaFlowOuterMesh = new THREE.InstancedMesh(
      this.lavaNodeGeo,
      this.lavaCrustMat,
      maxLavaNodes,
    );
    this.lavaFlowOuterMesh.count = 0;
    this.lavaFlowOuterMesh.frustumCulled = false;
    this.lavaFlowCoreMesh = new THREE.InstancedMesh(
      this.lavaNodeGeo,
      this.lavaCoreStdMat,
      maxLavaNodes,
    );
    this.lavaFlowCoreMesh.count = 0;
    this.lavaFlowCoreMesh.frustumCulled = false;

    this.group.add(this.incidentPool,this.rescueEffects);
    this.group.add(this.tornadoGroup);
    this.group.add(this.volcanoGroup);
    this.group.add(this.lavaFlowOuterMesh);
    this.group.add(this.lavaFlowCoreMesh);
  }

  private buildCrashScene(): THREE.Group {
    const crashGroup = new THREE.Group();

    // Crashed Car A (real textured CC0 3D sedan/suv model, fallback to procedural box while loading)
    const carA = new THREE.Group();
    const extCarA = externalModels.cloneVehicleModel('sedan') ?? externalModels.cloneVehicleModel('hatchback');
    if (extCarA) {
      carA.add(extCarA);
    } else {
      const hullA = new THREE.Mesh(this.carHullGeo, this.crashCarAMat);
      hullA.position.y = 0.42;
      const roofA = new THREE.Mesh(this.carRoofGeo, this.crashGlassMat);
      roofA.position.set(0, 0.88, -0.15);
      carA.add(hullA, roofA);
    }
    carA.position.set(-1.15, 0.04, 0.4);
    carA.rotation.set(0.06, 0.55, -0.1);
    crashGroup.add(carA);

    // Crashed Car B (real textured CC0 3D SUV/taxi model angled into Car A)
    const carB = new THREE.Group();
    const extCarB = externalModels.cloneVehicleModel('suv') ?? externalModels.cloneVehicleModel('taxi');
    if (extCarB) {
      carB.add(extCarB);
    } else {
      const hullB = new THREE.Mesh(this.carHullGeo, this.crashCarBMat);
      hullB.position.y = 0.42;
      const roofB = new THREE.Mesh(this.carRoofGeo, this.crashGlassMat);
      roofB.position.set(0, 0.88, -0.15);
      carB.add(hullB, roofB);
    }
    carB.position.set(1.1, 0.04, -0.35);
    carB.rotation.set(-0.05, -1.15, 0.09);
    crashGroup.add(carB);

    // Injured pedestrian lying beside the collision
    const injured = new THREE.Group();
    const body = new THREE.Mesh(this.personBodyGeo, this.injuredMat);
    body.rotation.z = Math.PI / 2;
    body.position.set(0, 0.24, 0);
    const head = new THREE.Mesh(this.personHeadGeo, this.skinMat);
    head.position.set(0.62, 0.26, 0);
    injured.add(body, head);
    injured.position.set(-0.2, 0.04, 2.05);
    injured.rotation.y = 0.4;
    injured.name = 'injuredPerson';
    crashGroup.add(injured);

    // Floating 3D Red Cross medical alert above the injured person
    const cross = new THREE.Group();
    cross.add(
      new THREE.Mesh(this.crossBarHGeo, this.redCrossMat),
      new THREE.Mesh(this.crossBarVGeo, this.redCrossMat),
    );
    cross.position.set(-0.2, 3.2, 2.05);
    cross.name = 'medCross';
    crashGroup.add(cross);

    // Traffic-directing police officer (CC0 3D character model + animated traffic baton)
    const officer = new THREE.Group();
    officer.name = 'trafficOfficer';
    const extOfficer = externalModels.clonePoliceOfficerModel();
    if (extOfficer) {
      officer.add(extOfficer);
    } else {
      const officerBody = new THREE.Mesh(this.personBodyGeo, this.policeUniformMat);
      officerBody.position.set(0, 0.72, 0);
      const officerVest = new THREE.Mesh(this.officerVestGeo, this.hiVisVestMat);
      officerVest.position.set(0, 0.88, 0);
      const officerHead = new THREE.Mesh(this.personHeadGeo, this.skinMat);
      officerHead.position.set(0, 1.38, 0);
      const officerCap = new THREE.Mesh(this.officerCapGeo, this.policeUniformMat);
      officerCap.position.set(0, 1.56, 0);
      const officerCapBand = new THREE.Mesh(this.officerCapBandGeo, this.whiteTrimMat);
      officerCapBand.position.set(0, 1.51, 0);
      officer.add(officerBody, officerVest, officerHead, officerCap, officerCapBand);
    }

    // Animated waving right arm holding a glowing red traffic baton
    const armPivot = new THREE.Group();
    armPivot.name = 'officerArm';
    armPivot.position.set(0.34, 1.12, 0);
    const baton = new THREE.Mesh(this.batonGeo, this.batonMat);
    baton.position.set(0, 0.42, 0.14);
    armPivot.add(baton);

    // Animated left arm marker
    const leftArmPivot = new THREE.Group();
    leftArmPivot.name = 'officerLeftArm';
    leftArmPivot.position.set(-0.34, 1.12, 0);

    officer.add(armPivot, leftArmPivot);
    officer.scale.setScalar(1.22);
    officer.position.set(2.75, 0.04, 1.45);
    officer.rotation.y = -0.5;
    officer.visible = false;
    crashGroup.add(officer);

    // Paramedic stretcher team (2 EMTs carrying wheeled stretcher + patient into ambulance)
    const stretcherTeam = new THREE.Group();
    stretcherTeam.name = 'stretcherTeam';

    const makeParamedic = (zPos: number, facing: number) => {
      const emt = new THREE.Group();
      const torso = new THREE.Mesh(this.personBodyGeo, this.paramedicCoatMat);
      torso.position.set(0, 0.72, 0);
      const stripe = new THREE.Mesh(this.officerVestGeo, this.redCrossMat);
      stripe.scale.set(1.02, 0.28, 1.04);
      stripe.position.set(0, 0.9, 0);
      const head = new THREE.Mesh(this.personHeadGeo, this.skinMat);
      head.position.set(0, 1.38, 0);
      const cap = new THREE.Mesh(this.officerCapGeo, this.paramedicCoatMat);
      cap.position.set(0, 1.56, 0);
      emt.add(torso, stripe, head, cap);
      emt.position.set(0, 0, zPos);
      emt.rotation.y = facing;
      return emt;
    };

    const frontEmt = makeParamedic(1.32, 0);
    const rearEmt = makeParamedic(-1.32, 0);

    const stretcherFrame = new THREE.Mesh(this.stretcherFrameGeo, this.stretcherMetalMat);
    stretcherFrame.position.set(0, 0.66, 0);
    const stretcherPad = new THREE.Mesh(this.stretcherPadGeo, this.stretcherPadMat);
    stretcherPad.position.set(0, 0.76, 0);
    for (const [lx, lz] of [
      [-0.3, -0.7],
      [0.3, -0.7],
      [-0.3, 0.7],
      [0.3, 0.7],
    ]) {
      const leg = new THREE.Mesh(this.stretcherLegGeo, this.stretcherMetalMat);
      leg.position.set(lx, 0.34, lz);
      stretcherTeam.add(leg);
    }

    // Patient lying on top of the stretcher (shown once lifted off ground)
    const stretcherPatient = new THREE.Group();
    stretcherPatient.name = 'stretcherPatient';
    const pBody = new THREE.Mesh(this.personBodyGeo, this.injuredMat);
    pBody.rotation.x = Math.PI / 2;
    pBody.position.set(0, 0.96, -0.05);
    const pHead = new THREE.Mesh(this.personHeadGeo, this.skinMat);
    pHead.position.set(0, 0.98, 0.62);
    stretcherPatient.add(pBody, pHead);

    stretcherTeam.add(frontEmt, rearEmt, stretcherFrame, stretcherPad, stretcherPatient);
    stretcherTeam.scale.setScalar(1.12);
    stretcherTeam.visible = false;
    crashGroup.add(stretcherTeam);

    // Warning cones framing the accident
    for (const [cx, cz] of [
      [-2.4, 1.8],
      [2.4, -1.8],
      [2.2, 1.9],
    ]) {
      const cone = new THREE.Mesh(this.coneGeo, this.accidentMat);
      cone.position.set(cx, 0.42, cz);
      crashGroup.add(cone);
    }

    return crashGroup;
  }

  private drawTeams(emergency: EmergencySystem, terrain: TerrainData) {
    const visible = new Set<string>();
    for (const incident of emergency.incidents.values()) for (const t of incident.teams ?? []) {
      if (t.phase !== 'walking' && t.phase !== 'working' && t.phase !== 'boarding') continue;
      visible.add(t.id);
      const medical = t.kind === 'ambulance';
      const firefighter = t.kind === 'fire_truck';
      let group = this.teams.get(t.id);
      if (!group) {
        group = new THREE.Group();
        this.teams.set(t.id, group);
        this.group.add(group);
        const box = (parent: THREE.Group, mat: THREE.Material, x:number,y:number,z:number,
          width:number,height:number,depth:number) => {
          const m = new THREE.Mesh(this.responderBox,mat);
          m.position.set(x,y,z);
          m.scale.set(width,height,depth);
          m.castShadow = true;
          parent.add(m);
          return m;
        };
        const coat = medical ? this.paramedicCoatMat : firefighter ? this.stretcherPadMat : this.policeUniformMat;
        for (const offset of medical ? [-1.18,1.18] : [0]) {
          const person = new THREE.Group();
          person.position.z = offset;
          group.add(person);
          box(person,coat,0,1.03,0,0.48,0.69,0.33);
          box(person,this.hiVisVestMat,0,0.92,0,0.5,0.11,0.35);
          const head = new THREE.Mesh(this.personHeadGeo,this.skinMat);
          head.position.y = 1.58;
          person.add(head);
          const helmet = new THREE.Mesh(this.officerCapGeo,firefighter ? this.hiVisVestMat : coat);
          helmet.position.y = 1.78;
          person.add(helmet);
          if (firefighter) box(person,this.stretcherMetalMat,0,1.15,-0.28,0.31,0.62,0.22);
          if (medical) {
            box(person,this.batonMat,0,1.17,0.18,0.23,0.065,0.04);
            box(person,this.batonMat,0,1.17,0.18,0.065,0.23,0.04);
          }
          for (const sign of [-1,1]) {
            const leg = new THREE.Group();
            leg.position.set(sign*0.13,0.72,0);
            leg.userData.swing=sign;
            person.add(leg);
            box(leg,this.policeUniformMat,0,-0.34,0,0.18,0.68,0.22);
            const arm = new THREE.Group();
            arm.position.set(sign*0.31,1.29,0);
            arm.userData.hose=firefighter;
            arm.userData.swing=medical ? 0 : -sign;
            person.add(arm);
            box(arm,coat,0,-0.28,0,0.14,0.56,0.16);
          }
        }
        if (medical) {
          box(group,this.stretcherPadMat,0,0.81,0,0.78,0.11,1.95);
          for (const x of [-0.34,0.34]) box(group,this.stretcherMetalMat,x,0.75,0,0.06,0.08,2.55);
          const patient = new THREE.Group();
          patient.name='patient';
          group.add(patient);
          box(patient,this.injuredMat,0,1,0.16,0.46,0.28,1.36);
          const head = new THREE.Mesh(this.personHeadGeo,this.skinMat);
          head.position.set(0,1.05,-0.72);
          patient.add(head);
        }
      }
      group.position.set(t.x,terrain.getHeightAt(t.x,t.z)+0.1,t.z);
      group.rotation.y=t.angle;
      const carrying = group.getObjectByName('patient');
      if (carrying) carrying.visible=t.phase==='boarding';
      const swing = t.phase==='working' ? 0 : Math.sin(t.stride*4)*0.52;
      group.traverse(part=>{ if (part.userData.swing) part.rotation.x=t.hose && part.userData.hose ? -1.32 : part.userData.swing*swing; });
    }
    for (const [id,group] of this.teams) if (!visible.has(id)) {
      this.group.remove(group);
      this.teams.delete(id);
    }
  }

  public update(
    elapsedSeconds: number,
    emergency: EmergencySystem,
    terrain: TerrainData,
  ): void {
    this.drawTeams(emergency,terrain);
    this.rescueEffects.update(emergency,terrain);
    const active = Array.from(emergency.incidents.values());
    while (this.incidentPool.children.length < active.length) {
      const marker = new THREE.Group();
      const ring = new THREE.Mesh(this.ringGeo, this.accidentMat);
      ring.position.y = 0.22;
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
      const crashScene = this.buildCrashScene();
      marker.add(f1, f2, s1, b1, crashScene);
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
      const baseY = Math.max(inc.y, terrain.getHeightAt(inc.x, inc.z) + 0.14);
      marker.position.set(inc.x, baseY, inc.z);

      const ring = marker.children[0] as THREE.Mesh;
      const f1 = marker.children[1] as THREE.Mesh;
      const f2 = marker.children[2] as THREE.Mesh;
      const s1 = marker.children[3] as THREE.Mesh;
      const b1 = marker.children[4] as THREE.Mesh;
      const crashScene = marker.children[5] as THREE.Group;

      const pulse = 0.9 + Math.sin(elapsedSeconds * 7 + i) * 0.16;
      ring.scale.setScalar(pulse);

      if (inc.kind === 'fire') {
        ring.material = this.flameMat;
        const intensity=1-(inc.support?.work ?? inc.teams?.[0]?.work ?? 0);
        const extinguished = intensity<=0;
        f1.visible = !extinguished;
        f2.visible = !extinguished;
        s1.visible = !extinguished;
        b1.visible = false;
        crashScene.visible = false;

        const fScale = 0.85 + Math.sin(elapsedSeconds * 13 + i * 2) * 0.25;
        f1.scale.set(1, fScale, 1);
        f1.rotation.y = elapsedSeconds * 3.5;
        f2.scale.set(0.7, 0.65 + Math.cos(elapsedSeconds * 16 + i) * 0.2, 0.7);
        s1.position.set(0, 4.2 + ((elapsedSeconds * 2.2 + i) % 2.8), 0);
        s1.scale.setScalar(0.85 + ((elapsedSeconds * 0.7 + i) % 1.0) * 0.7);
        for (const mesh of [f1,f2,s1]) mesh.scale.multiplyScalar(Math.sqrt(intensity));
      } else if (inc.kind === 'accident') {
        ring.material = this.accidentMat;
        f1.visible = false;
        f2.visible = false;
        s1.visible = true;
        b1.visible = false;
        crashScene.visible = true;
        const water=inc.waterRescue===true;
        crashScene.children[0].visible=crashScene.children[1].visible=!water;
        s1.visible=!water;

        // Hood smoke rising gently from the crashed cars
        s1.position.set(-0.1, 1.5 + ((elapsedSeconds * 1.4 + i) % 2.0), 0);
        s1.scale.setScalar(0.45 + ((elapsedSeconds * 0.5 + i) % 0.75) * 0.5);

        // Hide injured person & red cross once lifted onto stretcher or loaded into ambulance
        const loadP = inc.ambulanceLoadingProgress ?? 0;
        const liftedOntoStretcher = inc.teams ? inc.teams.some(t=>t.kind==='ambulance' && t.phase==='boarding') : inc.ambulancePhase === 'loading' && loadP >= 0.32;
        const showGroundInjured = !inc.patientLoaded && !liftedOntoStretcher && (inc.support?.work ?? 0)<=0.6;
        const injuredObj = crashScene.getObjectByName('injuredPerson');
        if (injuredObj) {
          injuredObj.visible = showGroundInjured;
        }
        const medCross = crashScene.getObjectByName('medCross');
        if (medCross) {
          medCross.visible = !inc.patientLoaded;
          if (!inc.patientLoaded) {
            medCross.position.y = 2.9 + Math.sin(elapsedSeconds * 5 + i) * 0.3;
            medCross.rotation.y = elapsedSeconds * 2.4;
          }
        }

        // Show animated traffic-directing police officer once police unit arrives on scene
        const officer = crashScene.getObjectByName('trafficOfficer');
        if (officer) {
          officer.visible = !inc.teams && Boolean(inc.policeOnScene);
          if (officer.visible) {
            const armPivot = officer.getObjectByName('officerArm');
            if (armPivot) {
              armPivot.rotation.z = -0.5 + Math.sin(elapsedSeconds * 7.8 + i) * 0.78;
              armPivot.rotation.x = Math.cos(elapsedSeconds * 3.9 + i) * 0.28;
            }
            const leftArm = officer.getObjectByName('officerLeftArm');
            if (leftArm) {
              leftArm.rotation.z = 0.55 + Math.cos(elapsedSeconds * 5.2 + i) * 0.45;
            }
          }
        }

        // Show animated paramedic stretcher team loading the injured person into the ambulance
        const stretcherTeam = crashScene.getObjectByName('stretcherTeam');
        if (stretcherTeam) {
          const isLoading = !inc.teams && inc.ambulancePhase === 'loading' && !inc.patientLoaded;
          stretcherTeam.visible = isLoading;
          if (isLoading) {
            const dx = (inc.ambulanceX ?? inc.x + 5.5) - inc.x;
            const dz = (inc.ambulanceZ ?? inc.z + 3.5) - inc.z;
            const rawDist = Math.hypot(dx, dz);
            const clampDist = Math.max(3.8, Math.min(8.5, rawDist || 5.5));
            const dirX = rawDist > 0.1 ? dx / rawDist : 0.85;
            const dirZ = rawDist > 0.1 ? dz / rawDist : 0.52;
            const ambRelX = dirX * clampDist;
            const ambRelZ = dirZ * clampDist;
            const startX = -0.2;
            const startZ = 2.05;

            let moveT = 0;
            if (loadP < 0.32) {
              // Rushing from ambulance to injured person
              moveT = 1 - loadP / 0.32;
            } else if (loadP < 0.45) {
              // Lifting patient onto stretcher
              moveT = 0;
            } else {
              // Carrying stretcher with patient to the ambulance rear door
              moveT = (loadP - 0.45) / 0.55;
            }

            const curX = startX + (ambRelX - startX) * moveT;
            const curZ = startZ + (ambRelZ - startZ) * moveT;
            const bob = loadP >= 0.32 && loadP < 0.45 ? 0 : Math.abs(Math.sin(elapsedSeconds * 10)) * 0.1;
            stretcherTeam.position.set(curX, 0.04 + bob, curZ);
            const heading = Math.atan2(ambRelX - startX, ambRelZ - startZ);
            stretcherTeam.rotation.y = loadP < 0.32 ? heading + Math.PI : heading;

            const stretcherPatient = stretcherTeam.getObjectByName('stretcherPatient');
            if (stretcherPatient) {
              stretcherPatient.visible = loadP >= 0.32;
            }
          }
        }
      } else {
        ring.material = this.crimeMat;
        f1.visible = false;
        f2.visible = false;
        s1.visible = false;
        b1.visible = true;
        crashScene.visible = false;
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

    // Upgrade volcano crater, lava bombs, and lava streams to downloaded CC0 3D lava meshes once loaded
    if (externalModels.version !== this.lavaModelsAppliedVersion) {
      this.lavaModelsAppliedVersion = externalModels.version;
      const flowA = externalModels.getLavaGeometry('flow_a');
      const flowB = externalModels.getLavaGeometry('flow_b') ?? externalModels.getLavaGeometry('crust');
      const bombGeo = externalModels.getLavaGeometry('bomb');
      const craterGeo = externalModels.getLavaGeometry('crater');
      if (flowA) {
        this.lavaFlowOuterMesh.geometry = flowA;
      }
      if (flowB) {
        this.lavaFlowCoreMesh.geometry = flowB;
      }
      if (bombGeo) {
        for (const bomb of this.volcanoBombs) {
          bomb.geometry = bombGeo;
        }
      }
      if (craterGeo) {
        this.lavaCraterMesh.geometry = craterGeo;
        this.lavaCraterMesh.visible = true;
      }
    }

    // Pulse molten magma emissive glow and slowly scroll lava texture UVs
    this.lavaCrustMat.emissiveIntensity = 1.15 + Math.sin(elapsedSeconds * 3.4) * 0.25;
    this.lavaCoreStdMat.emissiveIntensity = 1.4 + Math.sin(elapsedSeconds * 5.2 + 0.8) * 0.3;
    if (this.lavaTex) {
      this.lavaTex.offset.set(elapsedSeconds * 0.06, elapsedSeconds * 0.04);
    }

    // Volcano eruption plume & ballistic lava bombs
    if (dis && dis.kind === 'volcano_eruption') {
      this.volcanoGroup.visible = true;
      const craterY = terrain.getHeightAt(dis.x, dis.z);
      this.volcanoGroup.position.set(dis.x, craterY, dis.z);

      for (let i = 0; i < this.volcanoPlumes.length; i++) {
        const puff = this.volcanoPlumes[i];
        const phase = (elapsedSeconds * 0.42 + i / this.volcanoPlumes.length) % 1;
        const riseY = 2.0 + phase * 34;
        const driftX = Math.sin(elapsedSeconds * 0.9 + i * 1.7) * (1.2 + phase * 7.5);
        const driftZ = Math.cos(elapsedSeconds * 0.8 + i * 1.3) * (1.2 + phase * 7.5);
        puff.position.set(driftX, riseY, driftZ);
        puff.scale.setScalar((0.8 + phase * 2.6) * (0.65 + dis.intensity * 0.55));
      }

      for (let i = 0; i < this.volcanoBombs.length; i++) {
        const bomb = this.volcanoBombs[i];
        const phase = (elapsedSeconds * 0.78 + i * 0.23) % 1;
        const ang = i * 2.39996 + Math.floor(elapsedSeconds * 0.78 + i * 0.23) * 0.5;
        const speedR = 14 + (i % 4) * 5.5;
        const r = phase * speedR;
        const arcY = 2.0 + 26 * phase - 31 * phase * phase;
        bomb.position.set(Math.cos(ang) * r, arcY, Math.sin(ang) * r);
        bomb.rotation.set(elapsedSeconds * 4 + i, elapsedSeconds * 3, 0);
        bomb.scale.setScalar(Math.max(0.2, 1.15 - phase * 0.65));
      }
    } else {
      this.volcanoGroup.visible = false;
    }

    // Molten lava streams flowing downhill across terrain
    let lavaCount = 0;
    const maxLava = this.lavaFlowOuterMesh.instanceMatrix.count;
    if (emergency.lavaFlows.length > 0) {
      for (const stream of emergency.lavaFlows) {
        for (let ni = 0; ni < stream.nodes.length; ni++) {
          if (lavaCount >= maxLava) break;
          const n = stream.nodes[ni];
          const pulse = 0.94 + Math.sin(elapsedSeconds * 4.2 + ni * 0.7) * 0.07;
          const has3DLava = this.lavaFlowOuterMesh.geometry !== this.lavaNodeGeo;
          const horizScale = has3DLava ? n.radius * 0.92 * pulse : n.radius * pulse;
          const vertScale = has3DLava ? 0.82 * pulse : 1.0;
          this.lavaDummy.position.set(n.x, n.y + (has3DLava ? 0.04 : 0.14), n.z);
          this.lavaDummy.rotation.set(0, ni * 1.15, 0);
          this.lavaDummy.scale.set(horizScale, vertScale, horizScale);
          this.lavaDummy.updateMatrix();
          this.lavaFlowOuterMesh.setMatrixAt(lavaCount, this.lavaDummy.matrix);

          this.lavaDummy.position.set(n.x, n.y + (has3DLava ? 0.18 : 0.24), n.z);
          this.lavaDummy.rotation.set(0, ni * 1.15 + 0.9, 0);
          this.lavaDummy.scale.set(horizScale * 0.62, vertScale * 0.9, horizScale * 0.62);
          this.lavaDummy.updateMatrix();
          this.lavaFlowCoreMesh.setMatrixAt(lavaCount, this.lavaDummy.matrix);
          lavaCount += 1;
        }
      }
    }
    this.lavaFlowOuterMesh.count = lavaCount;
    this.lavaFlowCoreMesh.count = lavaCount;
    if (lavaCount > 0) {
      this.lavaFlowOuterMesh.instanceMatrix.needsUpdate = true;
      this.lavaFlowCoreMesh.instanceMatrix.needsUpdate = true;
    }
  }

  public dispose(): void {
    this.rescueEffects.dispose();
    this.responderBox.dispose();
    this.teams.clear();
    this.flameGeo.dispose();
    this.smokeGeo.dispose();
    this.ringGeo.dispose();
    this.beaconGeo.dispose();
    this.coneGeo.dispose();
    this.funnelRingGeo.dispose();
    this.carHullGeo.dispose();
    this.carRoofGeo.dispose();
    this.personBodyGeo.dispose();
    this.personHeadGeo.dispose();
    this.crossBarHGeo.dispose();
    this.crossBarVGeo.dispose();
    this.officerVestGeo.dispose();
    this.officerCapGeo.dispose();
    this.officerCapBandGeo.dispose();
    this.officerArmGeo.dispose();
    this.batonGeo.dispose();
    this.stretcherFrameGeo.dispose();
    this.stretcherPadGeo.dispose();
    this.stretcherLegGeo.dispose();
    this.lavaPoolGeo.dispose();
    this.lavaBombGeo.dispose();
    this.lavaNodeGeo.dispose();
    this.ashPlumeGeo.dispose();
    this.lavaFlowOuterMesh.dispose();
    this.lavaFlowCoreMesh.dispose();
    this.flameMat.dispose();
    this.innerFlameMat.dispose();
    this.smokeMat.dispose();
    this.accidentMat.dispose();
    this.crimeMat.dispose();
    this.redCrossMat.dispose();
    this.crashCarAMat.dispose();
    this.crashCarBMat.dispose();
    this.crashGlassMat.dispose();
    this.injuredMat.dispose();
    this.skinMat.dispose();
    this.policeUniformMat.dispose();
    this.hiVisVestMat.dispose();
    this.whiteTrimMat.dispose();
    this.paramedicCoatMat.dispose();
    this.stretcherMetalMat.dispose();
    this.stretcherPadMat.dispose();
    this.batonMat.dispose();
    this.lavaGlowMat.dispose();
    this.lavaBombMat.dispose();
    this.lavaCrustMat.dispose();
    this.lavaCoreStdMat.dispose();
    this.lavaTex?.dispose();
    this.ashPlumeMat.dispose();
    this.tornadoMat.dispose();
  }
}
