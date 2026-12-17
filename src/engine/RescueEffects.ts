import * as THREE from 'three';
import { hosePath } from '../sim/FootRescue';
import type { EmergencySystem } from '../sim/EmergencySystem';
import type { TerrainData } from '../sim/TerrainData';

const up=new THREE.Vector3(0,1,0);
const V=THREE.Vector3;

export class RescueEffects extends THREE.Group {
  private geometry=new THREE.CylinderGeometry(1,1,1,8);
  private material=new THREE.MeshBasicMaterial();
  private dummy=new THREE.Object3D();
  private color=new THREE.Color();
  private batches:THREE.InstancedMesh[]=[];
  private segmentCount=0;

  private segment(a:THREE.Vector3,b:THREE.Vector3,r:number,color:number) {
    const direction=b.clone().sub(a);
    const length=direction.length();
    if (length<0.001) return;
    const i=Math.floor(this.segmentCount/256);
    if (!this.batches[i]) {
      const batch=new THREE.InstancedMesh(this.geometry,this.material,256);
      batch.frustumCulled=false;
      batch.count=0;
      this.add(batch);
      this.batches.push(batch);
    }
    const batch=this.batches[i];
    this.dummy.position.lerpVectors(a,b,0.5);
    this.dummy.scale.set(r,length+0.015,r);
    this.dummy.quaternion.setFromUnitVectors(up,direction.normalize());
    this.dummy.updateMatrix();
    batch.setMatrixAt(batch.count,this.dummy.matrix);
    batch.setColorAt(batch.count++,this.color.setHex(color));
    this.segmentCount++;
  }

  private spray(from:THREE.Vector3,to:THREE.Vector3,time:number,r:number) {
    let last=from;
    for(let i=1;i<=16;i++) {
      const u=i/16;
      const next=from.clone().lerp(to,u);
      next.y+=4*u*(1-u)*1.45;
      next.x+=Math.sin(time*9+i/3)*u*0.22;
      this.segment(last,next,r*(1+u), (i+Math.floor(time*20))%4 ? 0x66d5ff:0xf0ffff);
      last=next;
    }
    for(let i=0;i<12;i++) {
      const f=(time*1.8+i*0.37)%1;
      const p=last.clone().add(new V(Math.sin(i*5)*f,3*f*(1-f)-f*0.6,Math.cos(i*5)*f));
      this.segment(p,p.clone().addScaledVector(up,0.12),0.065,0xb6eeff);
    }
  }

  update(system:EmergencySystem,terrain:TerrainData) {
    this.segmentCount=0;
    for(const b of this.batches) b.count=0;
    for(const inc of system.incidents.values()) {
      const goal=new V(inc.x,inc.y+0.7,inc.z);
      const s=inc.support;
      if (s?.phase==='working') {
        const end=s.route[s.route.length-1];
        const source=new V(end.x,s.mode==='air'?inc.y+13:terrain.waterLevel+2,end.z);
        if (inc.kind==='fire') this.spray(source,goal,inc.ageSeconds,0.22);
        else {
          if (inc.kind==='accident') goal.add(new V(-0.2,0,2.05));
          const hook=source.clone().lerp(goal,Math.min(1,s.work*2.5,(1-s.work)*2.5));
          this.segment(source,hook,0.06,0x334155);
          this.segment(hook,hook.clone().addScaledVector(up,0.25),0.58,0xff6824);
          if (s.work>0.6 && inc.kind==='accident') {
            this.segment(hook.clone().add(new V(-0.6,0.4,0)),hook.clone().add(new V(0.6,0.4,0)),0.21,0xfbd56b);
          }
        }
      }
      for(const t of inc.teams ?? []) {
        if (!t.hose || !['walking','working','boarding'].includes(t.phase)) continue;
        const points=hosePath(t);
        const ground=(x:number,z:number)=>new V(x,terrain.getHeightAt(x,z)+0.14,z);
        let last=ground(points[0].x,points[0].z);
        this.segment(last.clone().addScaledVector(up,0.8),last,0.12,0xfba81b);
        for(let i=1;i<points.length;i++) {
          const a=points[i-1],b=points[i];
          const n=Math.ceil(Math.hypot(b.x-a.x,b.z-a.z)/1.5);
          for(let j=1;j<=n;j++) {
            const next=ground(a.x+(b.x-a.x)*j/n,a.z+(b.z-a.z)*j/n);
            this.segment(last,next,0.095,0xffb120);
            last=next;
          }
        }
        const hand=last.clone().add(new V(0,1.02,0));
        const tip=hand.clone().add(new V(Math.sin(t.angle)*0.88,0.18,Math.cos(t.angle)*0.88));
        this.segment(last,hand,0.095,0xffb120);
        this.segment(hand,tip,0.12,0x374151);
        if (t.hose.flow>0) this.spray(tip,goal,inc.ageSeconds,0.09*t.hose.flow);
      }
    }
    for(const b of this.batches) if (b.count) {
      b.instanceMatrix.needsUpdate=true;
      if (b.instanceColor) b.instanceColor.needsUpdate=true;
    }
  }

  dispose() {
    this.geometry.dispose();
    this.material.dispose();
    for(const b of this.batches) b.dispose();
    this.clear();
  }
}
