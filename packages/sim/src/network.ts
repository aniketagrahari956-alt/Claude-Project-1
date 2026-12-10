/**
 * Road network graph built from road centrelines.
 *
 * - Endpoints within SNAP_TOLERANCE are merged into a single node.
 * - Crossing segments (X-junctions) and endpoints touching another road's
 *   interior (T-junctions) split the roads into separate edges at a node.
 * - Each road direction becomes a directed edge with polyline geometry.
 */
import type { LocalXZ } from '@dt/shared';
import type { SimRoad } from './world';

export const SNAP_TOLERANCE = 3; // metres

export interface NetNode {
  id: number;
  x: number;
  z: number;
  out: number[]; // edge indices
  in: number[];
}

export interface NetEdge {
  id: number;
  roadId: string;
  from: number;
  to: number;
  points: LocalXZ[];
  /** cumulative distance at each point */
  cum: number[];
  length: number;
  speedLimit: number; // m/s
  lanes: number; // lanes in this direction
  oneWay: boolean;
}

export interface RoadNetwork {
  nodes: NetNode[];
  edges: NetEdge[];
}

interface SplitPoint {
  t: number; // param along polyline: segmentIndex + fraction
  p: LocalXZ;
}

function segIntersect(a: LocalXZ, b: LocalXZ, c: LocalXZ, d: LocalXZ): { t: number; u: number } | null {
  const r = { x: b.x - a.x, z: b.z - a.z };
  const s = { x: d.x - c.x, z: d.z - c.z };
  const den = r.x * s.z - r.z * s.x;
  if (Math.abs(den) < 1e-9) return null;
  const qp = { x: c.x - a.x, z: c.z - a.z };
  const t = (qp.x * s.z - qp.z * s.x) / den;
  const u = (qp.x * r.z - qp.z * r.x) / den;
  if (t < -1e-9 || t > 1 + 1e-9 || u < -1e-9 || u > 1 + 1e-9) return null;
  return { t: Math.min(1, Math.max(0, t)), u: Math.min(1, Math.max(0, u)) };
}

function projectOnSegment(p: LocalXZ, a: LocalXZ, b: LocalXZ): { t: number; dist: number } {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const len2 = dx * dx + dz * dz;
  let t = len2 > 0 ? ((p.x - a.x) * dx + (p.z - a.z) * dz) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  const qx = a.x + t * dx;
  const qz = a.z + t * dz;
  return { t, dist: Math.hypot(p.x - qx, p.z - qz) };
}

function dedupePoints(points: LocalXZ[]): LocalXZ[] {
  const out: LocalXZ[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (!last || Math.hypot(p.x - last.x, p.z - last.z) > 0.01) out.push({ x: p.x, z: p.z });
  }
  return out;
}

export function buildRoadNetwork(roads: SimRoad[]): RoadNetwork {
  const polys = roads
    .map((r) => ({ road: r, pts: dedupePoints(r.points) }))
    .filter((r) => r.pts.length >= 2);
  const splits: SplitPoint[][] = polys.map((p) => [
    { t: 0, p: p.pts[0]! },
    { t: p.pts.length - 1, p: p.pts[p.pts.length - 1]! },
  ]);

  // Spatial hash of segments for O(n) average intersection detection.
  const CELL = 50;
  const grid = new Map<string, { r: number; s: number }[]>();
  polys.forEach((poly, ri) => {
    for (let si = 0; si < poly.pts.length - 1; si++) {
      const a = poly.pts[si]!;
      const b = poly.pts[si + 1]!;
      const x0 = Math.floor((Math.min(a.x, b.x) - SNAP_TOLERANCE) / CELL);
      const x1 = Math.floor((Math.max(a.x, b.x) + SNAP_TOLERANCE) / CELL);
      const z0 = Math.floor((Math.min(a.z, b.z) - SNAP_TOLERANCE) / CELL);
      const z1 = Math.floor((Math.max(a.z, b.z) + SNAP_TOLERANCE) / CELL);
      for (let gx = x0; gx <= x1; gx++)
        for (let gz = z0; gz <= z1; gz++) {
          const k = `${gx},${gz}`;
          let arr = grid.get(k);
          if (!arr) grid.set(k, (arr = []));
          arr.push({ r: ri, s: si });
        }
    }
  });

  const seen = new Set<string>();
  for (const bucket of grid.values()) {
    for (let i = 0; i < bucket.length; i++) {
      for (let j = i + 1; j < bucket.length; j++) {
        const A = bucket[i]!;
        const B = bucket[j]!;
        if (A.r === B.r && Math.abs(A.s - B.s) <= 1) continue;
        const key = A.r < B.r || (A.r === B.r && A.s < B.s) ? `${A.r}:${A.s}|${B.r}:${B.s}` : `${B.r}:${B.s}|${A.r}:${A.s}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const pa = polys[A.r]!.pts;
        const pb = polys[B.r]!.pts;
        const a1 = pa[A.s]!,
          a2 = pa[A.s + 1]!,
          b1 = pb[B.s]!,
          b2 = pb[B.s + 1]!;
        const hit = segIntersect(a1, a2, b1, b2);
        if (hit) {
          const p = { x: a1.x + hit.t * (a2.x - a1.x), z: a1.z + hit.t * (a2.z - a1.z) };
          splits[A.r]!.push({ t: A.s + hit.t, p });
          splits[B.r]!.push({ t: B.s + hit.u, p });
          continue;
        }
        // T-junctions: endpoints of one polyline near the other's segment
        const tryEnd = (fromR: number, fromSeg: number, ptsFrom: LocalXZ[], toR: number, toSeg: number, ptsTo: LocalXZ[]) => {
          const isFirst = fromSeg === 0;
          const isLast = fromSeg === ptsFrom.length - 2;
          const ends: { p: LocalXZ; t: number }[] = [];
          if (isFirst) ends.push({ p: ptsFrom[0]!, t: 0 });
          if (isLast) ends.push({ p: ptsFrom[ptsFrom.length - 1]!, t: ptsFrom.length - 1 });
          for (const e of ends) {
            const pr = projectOnSegment(e.p, ptsTo[toSeg]!, ptsTo[toSeg + 1]!);
            if (pr.dist <= SNAP_TOLERANCE) {
              const q = ptsTo[toSeg]!;
              const w = ptsTo[toSeg + 1]!;
              const p = { x: q.x + pr.t * (w.x - q.x), z: q.z + pr.t * (w.z - q.z) };
              splits[toR]!.push({ t: toSeg + pr.t, p });
              void fromR;
            }
          }
        };
        tryEnd(A.r, A.s, pa, B.r, B.s, pb);
        tryEnd(B.r, B.s, pb, A.r, A.s, pa);
      }
    }
  }

  // Create nodes with snapping.
  const nodes: NetNode[] = [];
  const nodeGrid = new Map<string, number[]>();
  const getNode = (p: LocalXZ): number => {
    const gx = Math.floor(p.x / SNAP_TOLERANCE);
    const gz = Math.floor(p.z / SNAP_TOLERANCE);
    for (let dx = -1; dx <= 1; dx++)
      for (let dz = -1; dz <= 1; dz++) {
        for (const id of nodeGrid.get(`${gx + dx},${gz + dz}`) ?? []) {
          const n = nodes[id]!;
          if (Math.hypot(n.x - p.x, n.z - p.z) <= SNAP_TOLERANCE) return id;
        }
      }
    const id = nodes.length;
    nodes.push({ id, x: p.x, z: p.z, out: [], in: [] });
    const k = `${gx},${gz}`;
    const arr = nodeGrid.get(k);
    if (arr) arr.push(id);
    else nodeGrid.set(k, [id]);
    return id;
  };

  const edges: NetEdge[] = [];
  const addEdge = (road: SimRoad, from: number, to: number, pts: LocalXZ[], lanes: number) => {
    if (from === to) return;
    const cum = [0];
    for (let i = 1; i < pts.length; i++) {
      cum.push(cum[i - 1]! + Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.z - pts[i - 1]!.z));
    }
    const length = cum[cum.length - 1]!;
    if (length < 0.5) return;
    const id = edges.length;
    edges.push({
      id,
      roadId: road.id,
      from,
      to,
      points: pts,
      cum,
      length,
      speedLimit: Math.max(1, road.speedLimitKmh / 3.6),
      lanes,
      oneWay: road.oneWay,
    });
    nodes[from]!.out.push(id);
    nodes[to]!.in.push(id);
  };

  polys.forEach((poly, ri) => {
    const sp = splits[ri]!.sort((a, b) => a.t - b.t);
    const uniq: SplitPoint[] = [];
    for (const s of sp) {
      const last = uniq[uniq.length - 1];
      if (!last || s.t - last.t > 1e-6) uniq.push(s);
    }
    const road = poly.road;
    const lanesPerDir = road.oneWay ? Math.max(1, road.lanes) : Math.max(1, Math.floor(road.lanes / 2));
    for (let k = 0; k < uniq.length - 1; k++) {
      const a = uniq[k]!;
      const b = uniq[k + 1]!;
      const pts: LocalXZ[] = [a.p];
      for (let i = Math.floor(a.t) + 1; i <= Math.ceil(b.t) - 1; i++) {
        if (i > a.t && i < b.t) pts.push(poly.pts[i]!);
      }
      pts.push(b.p);
      const clean = dedupePoints(pts);
      if (clean.length < 2) continue;
      const n1 = getNode(clean[0]!);
      const n2 = getNode(clean[clean.length - 1]!);
      // snap end coordinates to the node position
      clean[0] = { x: nodes[n1]!.x, z: nodes[n1]!.z };
      clean[clean.length - 1] = { x: nodes[n2]!.x, z: nodes[n2]!.z };
      addEdge(road, n1, n2, clean, lanesPerDir);
      if (!road.oneWay) addEdge(road, n2, n1, [...clean].reverse(), lanesPerDir);
    }
  });

  return { nodes, edges };
}

/** Position and heading at distance s along an edge. */
export function pointAt(edge: NetEdge, s: number): { x: number; z: number; heading: number } {
  const d = Math.max(0, Math.min(edge.length, s));
  const cum = edge.cum;
  let lo = 0;
  let hi = cum.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid]! <= d) lo = mid;
    else hi = mid;
  }
  const a = edge.points[lo]!;
  const b = edge.points[hi]!;
  const segLen = cum[hi]! - cum[lo]! || 1;
  const t = (d - cum[lo]!) / segLen;
  return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, heading: Math.atan2(b.x - a.x, b.z - a.z) };
}

/** A* shortest path by free-flow travel time. Returns edge indices, or null if unreachable. */
export function shortestPath(net: RoadNetwork, fromNode: number, toNode: number): number[] | null {
  if (fromNode === toNode) return [];
  const maxSpeed = net.edges.reduce((m, e) => Math.max(m, e.speedLimit), 1);
  const target = net.nodes[toNode]!;
  const h = (n: number) => Math.hypot(net.nodes[n]!.x - target.x, net.nodes[n]!.z - target.z) / maxSpeed;
  const g = new Float64Array(net.nodes.length).fill(Infinity);
  const via = new Int32Array(net.nodes.length).fill(-1);
  const closed = new Uint8Array(net.nodes.length);
  const heap = new MinHeap();
  g[fromNode] = 0;
  heap.push(fromNode, h(fromNode));
  while (heap.size) {
    const n = heap.pop()!;
    if (n === toNode) break;
    if (closed[n]) continue;
    closed[n] = 1;
    for (const ei of net.nodes[n]!.out) {
      const e = net.edges[ei]!;
      const ng = g[n]! + e.length / e.speedLimit;
      if (ng < g[e.to]!) {
        g[e.to] = ng;
        via[e.to] = ei;
        heap.push(e.to, ng + h(e.to));
      }
    }
  }
  if (!Number.isFinite(g[toNode]!)) return null;
  const path: number[] = [];
  let cur = toNode;
  while (cur !== fromNode) {
    const ei = via[cur]!;
    if (ei < 0) return null;
    path.push(ei);
    cur = net.edges[ei]!.from;
  }
  return path.reverse();
}

class MinHeap {
  private items: number[] = [];
  private prio: number[] = [];
  get size() {
    return this.items.length;
  }
  push(item: number, p: number) {
    this.items.push(item);
    this.prio.push(p);
    let i = this.items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.prio[parent]! <= this.prio[i]!) break;
      this.swap(i, parent);
      i = parent;
    }
  }
  pop(): number | undefined {
    if (!this.items.length) return undefined;
    const top = this.items[0];
    const lastI = this.items.pop()!;
    const lastP = this.prio.pop()!;
    if (this.items.length) {
      this.items[0] = lastI;
      this.prio[0] = lastP;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < this.items.length && this.prio[l]! < this.prio[m]!) m = l;
        if (r < this.items.length && this.prio[r]! < this.prio[m]!) m = r;
        if (m === i) break;
        this.swap(i, m);
        i = m;
      }
    }
    return top;
  }
  private swap(a: number, b: number) {
    [this.items[a], this.items[b]] = [this.items[b]!, this.items[a]!];
    [this.prio[a], this.prio[b]] = [this.prio[b]!, this.prio[a]!];
  }
}
