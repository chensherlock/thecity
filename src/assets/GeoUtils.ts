import * as THREE from 'three';

/**
 * Merges an array of BufferGeometries (ensuring non-indexed position, normal, uv)
 * into a single BufferGeometry for low-draw-call InstancedMesh rendering.
 * Disposes the source geometries after merging.
 */
export function mergeGeometriesSimple(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const prepared: THREE.BufferGeometry[] = [];
  let totalVerts = 0;

  for (const raw of geos) {
    const g = raw.index ? raw.toNonIndexed() : raw;
    if (!g.getAttribute('normal')) {
      g.computeVertexNormals();
    }
    const pos = g.getAttribute('position');
    if (pos) {
      totalVerts += pos.count;
      prepared.push(g);
    }
    if (g !== raw) {
      raw.dispose();
    }
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);

  let offset = 0;
  for (const g of prepared) {
    const pos = g.getAttribute('position');
    const norm = g.getAttribute('normal');
    const uv = g.getAttribute('uv');
    const count = pos.count;

    for (let i = 0; i < count; i++) {
      const i3 = (offset + i) * 3;
      const i2 = (offset + i) * 2;
      positions[i3] = pos.getX(i);
      positions[i3 + 1] = pos.getY(i);
      positions[i3 + 2] = pos.getZ(i);

      if (norm) {
        normals[i3] = norm.getX(i);
        normals[i3 + 1] = norm.getY(i);
        normals[i3 + 2] = norm.getZ(i);
      }
      if (uv) {
        uvs[i2] = uv.getX(i);
        uvs[i2 + 1] = uv.getY(i);
      }
    }

    offset += count;
    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return merged;
}
