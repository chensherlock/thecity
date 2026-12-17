import type { Vec2 } from '../road/RoadTypes';

export interface Site extends Vec2 {
  id: string;
  remaining: number;
}

// A balanced spatial index for each component avoids scanning every workplace
// for each household. Trees share Site instances to enforce capacity globally.
export interface Node {
  site: Site;
  axis: 'x' | 'z';
  left?: Node;
  right?: Node;
  empty?: boolean;
}

export function index(sites: Site[], axis: 'x' | 'z' = 'x'): Node | undefined {
  if (!sites.length) return;
  sites.sort((a, b) => a[axis] - b[axis] || compareId(a, b));
  const mid = sites.length >> 1;
  const next = axis === 'x' ? 'z' : 'x';
  return {
    site: sites[mid], axis,
    left: index(sites.slice(0, mid), next),
    right: index(sites.slice(mid + 1), next),
  };
}

export function compareId(a: { id: string }, b: { id: string }): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function nearest(root: Node | undefined, from: Vec2, limit = Infinity, skip?: string, minimum = 1) {
  let best: Site | undefined;
  let distance = limit;
  function visit(node?: Node) {
    if (!node || node.empty) return;
    const { site, axis, left, right } = node;
    const offset = from[axis] - site[axis];
    visit(offset < 0 ? left : right);
    if (site.remaining >= minimum && site.id !== skip) {
      const d = Math.hypot(site.x - from.x, site.z - from.z);
      if (d < distance || (d === distance && (!best || compareId(site, best) < 0))) {
        best = site;
        distance = d;
      }
    }
    if (Math.abs(offset) <= distance) visit(offset < 0 ? right : left);
    node.empty = !site.remaining && (!left || left.empty) && (!right || right.empty);
  }
  visit(root);
  return best;
}
