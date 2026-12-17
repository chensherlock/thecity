import * as THREE from 'three';
import { mergeGeometriesSimple } from './GeoUtils';

// All vessels share two instanced draws. The hull and roof stripes take the operator colour.
export function buildPassengerFerry() {
  const hull: THREE.BufferGeometry[] = [];
  const cabin: THREE.BufferGeometry[] = [];
  const colors: number[] = [];
  const white = 0xf4fafc, glass = 0x10314a, rail = 0xb8ccd2, orange = 0xff591c;

  function add(g: THREE.BufferGeometry, color?: number) {
    if (color === undefined) {
      hull.push(g);
    } else {
      cabin.push(g);
      const { r, g: green, b } = new THREE.Color(color);
      const count = g.index?.count ?? g.getAttribute('position').count;
      for (let i = 0; i < count; i++) colors.push(r, green, b);
    }
  }
  function box(w:number,h:number,d:number,x:number,y:number,z:number,color?:number) {
    add(new THREE.BoxGeometry(w,h,d).translate(x,y,z), color);
  }
  // Taper the twin bows and sweep the wheelhouse glazing back towards the roof.
  function shell(w:number,h:number,d:number,x:number,y:number,z:number,taper:number,sweep:number,color?:number) {
    const geo = new THREE.BoxGeometry(w,h,d,1,1,5);
    const pos = geo.getAttribute('position');
    for (let i=0; i<pos.count; i++) {
      const forward = Math.max(0, pos.getZ(i)/d-0.1)/0.4;
      pos.setX(i, pos.getX(i)*(1-taper*forward*forward));
      pos.setZ(i, pos.getZ(i)-sweep*forward*pos.getY(i)/h);
    }
    geo.computeVertexNormals();
    add(geo.translate(x,y,z),color);
  }

  for (const side of [-1,1]) {
    shell(0.78,0.94,8.35,side*1.09,0.26,0.05,0.96,-0.28);
    box(0.05,0.09,6.6,side*1.49,0.47,-0.65,white);
  }
  shell(3.04,0.2,7.76,0,0.76,-0.12,0.32,0,white);
  shell(2.64,0.89,6.25,0,1.27,-0.23,0.23,0.36,white);
  shell(2.7,0.47,6.31,0,1.36,-0.23,0.23,0.19,glass);
  shell(2.93,0.14,6.65,0,1.77,-0.34,0.24,0);
  shell(2.98,0.12,6.74,0,1.88,-0.34,0.24,0,white);
  shell(2.12,0.64,2.55,0,2.2,1.03,0.24,0.32,white);
  shell(2.16,0.36,2.63,0,2.26,1.01,0.24,0.18,glass);
  shell(2.36,0.12,2.85,0,2.56,0.97,0.24,0,white);
  box(0.12,0.4,0.13,0,2.81,0.34,rail);
  box(0.92,0.09,0.16,0,3.04,0.34,white);
  for (const side of [-1,1]) {
    for (let i=0;i<7;i++) box(0.06,0.49,0.055,side*1.35,1.36,-3.15+i*0.68,white);
    box(0.065,0.38,0.065,side*1.08,2.26,1.18,white);
    box(0.12,0.44,0.12,side*1.04,2.15,-2.93,rail);
    box(0.12,0.44,0.12,side*1.04,2.15,-0.6,rail);
    box(0.07,0.07,2.43,side*1.04,2.4,-1.77,white);
    for (let i=0;i<3;i++) box(0.66,0.22,0.32,side*0.59,2.07,-2.56+i*0.66,0x2298ab);
    const buoy = new THREE.TorusGeometry(0.185,0.058,6,20);
    add(buoy.rotateY(Math.PI/2).translate(side*1.4,1.28,-2.83),orange);
    box(0.12,0.09,0.13,side*1.1,2.66,0.72,side>0?0x18d788:0xff3434);
  }
  box(2.12,0.07,0.07,0,2.4,-2.93,white);
  const deck = mergeGeometriesSimple(cabin);
  deck.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  return { hull: mergeGeometriesSimple(hull), cabin: deck };
}
