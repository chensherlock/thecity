import type { QuadCurve, Vec2 } from './RoadTypes';

export function evalQuadBezier(p0: Vec2, p1: Vec2, p2: Vec2, t: number): Vec2 {
  const u = 1 - t;
  const uu = u * u;
  const tt = t * t;
  const twoUT = 2 * u * t;
  return {
    x: uu * p0.x + twoUT * p1.x + tt * p2.x,
    z: uu * p0.z + twoUT * p1.z + tt * p2.z,
  };
}

export function evalQuadBezierTangent(p0: Vec2, p1: Vec2, p2: Vec2, t: number): Vec2 {
  const u = 1 - t;
  let dx = 2 * u * (p1.x - p0.x) + 2 * t * (p2.x - p1.x);
  let dz = 2 * u * (p1.z - p0.z) + 2 * t * (p2.z - p1.z);
  let len = Math.hypot(dx, dz);
  if (len < 1e-6) {
    dx = p2.x - p0.x;
    dz = p2.z - p0.z;
    len = Math.hypot(dx, dz);
  }
  if (len < 1e-6) {
    return { x: 1, z: 0 };
  }
  return { x: dx / len, z: dz / len };
}

export function approxQuadBezierLength(p0: Vec2, p1: Vec2, p2: Vec2, samples = 24): number {
  let len = 0;
  let prev = p0;
  for (let i = 1; i <= samples; i++) {
    const pt = evalQuadBezier(p0, p1, p2, i / samples);
    len += Math.hypot(pt.x - prev.x, pt.z - prev.z);
    prev = pt;
  }
  return len;
}

export function splitQuadBezier(p0: Vec2, p1: Vec2, p2: Vec2, t: number): [QuadCurve, QuadCurve] {
  const lerp = (a: Vec2, b: Vec2, s: number): Vec2 => ({
    x: a.x + (b.x - a.x) * s,
    z: a.z + (b.z - a.z) * s,
  });
  const q0 = lerp(p0, p1, t);
  const q1 = lerp(p1, p2, t);
  const m = lerp(q0, q1, t);
  return [
    { p0: { ...p0 }, p1: q0, p2: m },
    { p0: { ...m }, p1: q1, p2: { ...p2 } },
  ];
}

export function closestPointOnQuadBezier(
  p0: Vec2,
  p1: Vec2,
  p2: Vec2,
  target: Vec2,
  samples = 32,
): { t: number; point: Vec2; distSq: number } {
  let bestT = 0;
  let bestPt = p0;
  let bestDistSq = Infinity;

  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const pt = evalQuadBezier(p0, p1, p2, t);
    const dx = pt.x - target.x;
    const dz = pt.z - target.z;
    const d2 = dx * dx + dz * dz;
    if (d2 < bestDistSq) {
      bestDistSq = d2;
      bestT = t;
      bestPt = pt;
    }
  }

  // Local refinement around bestT
  let step = 1 / samples;
  for (let iter = 0; iter < 5; iter++) {
    step *= 0.5;
    for (const candidate of [bestT - step, bestT + step]) {
      if (candidate < 0 || candidate > 1) continue;
      const pt = evalQuadBezier(p0, p1, p2, candidate);
      const dx = pt.x - target.x;
      const dz = pt.z - target.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        bestT = candidate;
        bestPt = pt;
      }
    }
  }

  return { t: bestT, point: bestPt, distSq: bestDistSq };
}

export function isNearlyStraight(p0: Vec2, p1: Vec2, p2: Vec2, eps = 0.25): boolean {
  const midX = (p0.x + p2.x) * 0.5;
  const midZ = (p0.z + p2.z) * 0.5;
  return Math.hypot(p1.x - midX, p1.z - midZ) <= eps;
}

function intersectSegments2D(
  a1: Vec2,
  a2: Vec2,
  b1: Vec2,
  b2: Vec2,
): { u: number; v: number; point: Vec2 } | null {
  const dax = a2.x - a1.x;
  const daz = a2.z - a1.z;
  const dbx = b2.x - b1.x;
  const dbz = b2.z - b1.z;
  const denom = dax * dbz - daz * dbx;
  if (Math.abs(denom) < 1e-7) return null;

  const dx = b1.x - a1.x;
  const dz = b1.z - a1.z;
  const u = (dx * dbz - dz * dbx) / denom;
  const v = (dx * daz - dz * dax) / denom;
  if (u < 0 || u > 1 || v < 0 || v > 1) return null;

  return {
    u,
    v,
    point: {
      x: a1.x + u * dax,
      z: a1.z + u * daz,
    },
  };
}

export function findCurveIntersections(
  curveA: QuadCurve,
  curveB: QuadCurve,
  steps = 24,
): Array<{ tA: number; tB: number; point: Vec2 }> {
  const ptsA: Vec2[] = [];
  const ptsB: Vec2[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    ptsA.push(evalQuadBezier(curveA.p0, curveA.p1, curveA.p2, t));
    ptsB.push(evalQuadBezier(curveB.p0, curveB.p1, curveB.p2, t));
  }

  const hits: Array<{ tA: number; tB: number; point: Vec2 }> = [];
  for (let i = 0; i < steps; i++) {
    const a1 = ptsA[i];
    const a2 = ptsA[i + 1];
    const minAX = Math.min(a1.x, a2.x);
    const maxAX = Math.max(a1.x, a2.x);
    const minAZ = Math.min(a1.z, a2.z);
    const maxAZ = Math.max(a1.z, a2.z);

    for (let j = 0; j < steps; j++) {
      const b1 = ptsB[j];
      const b2 = ptsB[j + 1];
      if (
        Math.max(b1.x, b2.x) < minAX ||
        Math.min(b1.x, b2.x) > maxAX ||
        Math.max(b1.z, b2.z) < minAZ ||
        Math.min(b1.z, b2.z) > maxAZ
      ) {
        continue;
      }

      const hit = intersectSegments2D(a1, a2, b1, b2);
      if (!hit) continue;

      const tA = (i + hit.u) / steps;
      const tB = (j + hit.v) / steps;
      if (tA < 0.04 || tA > 0.96 || tB < 0.04 || tB > 0.96) continue;

      // Deduplicate nearby hits at polyline joints
      const duplicate = hits.some(
        (h) => Math.abs(h.tA - tA) < 0.05 && Math.abs(h.tB - tB) < 0.05,
      );
      if (!duplicate) {
        hits.push({ tA, tB, point: hit.point });
      }
    }
  }

  return hits;
}
