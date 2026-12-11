/**
 * Pure geometry builders for the editor (no React). Scene convention:
 * +X east, +Y up, +Z south; footprints/centrelines are {x, z} points.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { SceneObject } from './types';

export type XZ = { x: number; z: number };

export const DEFAULT_FOOTPRINT: XZ[] = [
  { x: -10, z: -10 },
  { x: 10, z: -10 },
  { x: 10, z: 10 },
  { x: -10, z: 10 },
];

export function rectFootprint(w: number, d: number): XZ[] {
  return [
    { x: -w / 2, z: -d / 2 },
    { x: w / 2, z: -d / 2 },
    { x: w / 2, z: d / 2 },
    { x: -w / 2, z: d / 2 },
  ];
}

/** Extruded prism from a footprint (local coords), base at y=0. */
export function buildingGeometry(footprint: XZ[] | null | undefined, height: number): THREE.BufferGeometry {
  const fp = footprint && footprint.length >= 3 ? footprint : DEFAULT_FOOTPRINT;
  const shape = new THREE.Shape(fp.map((p) => new THREE.Vector2(p.x, -p.z)));
  const g = new THREE.ExtrudeGeometry(shape, { depth: Math.max(0.5, height), bevelEnabled: false });
  g.rotateX(-Math.PI / 2);
  g.computeVertexNormals();
  return g;
}

/** Flat ribbon along a polyline (world coords), slightly above ground. */
export function roadGeometry(points: XZ[], width: number, y = 0.05): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  let dist = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!;
    const prev = points[Math.max(0, i - 1)]!;
    const next = points[Math.min(points.length - 1, i + 1)]!;
    let dx = next.x - prev.x;
    let dz = next.z - prev.z;
    const len = Math.hypot(dx, dz) || 1;
    dx /= len;
    dz /= len;
    // miter-ish join: use averaged direction
    const nx = -dz;
    const nz = dx;
    if (i > 0) dist += Math.hypot(p.x - points[i - 1]!.x, p.z - points[i - 1]!.z);
    pos.push(p.x + (nx * width) / 2, y, p.z + (nz * width) / 2, p.x - (nx * width) / 2, y, p.z - (nz * width) / 2);
    uv.push(0, dist / width, 1, dist / width);
    if (i > 0) {
      const a = (i - 1) * 2;
      idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Dashed centre-line segments for a road (LineSegments positions). */
export function centreLine(points: XZ[], dash = 3, gap = 4, y = 0.08): Float32Array {
  const out: number[] = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    for (let s = 0; s < len; s += dash + gap) {
      const e = Math.min(len, s + dash);
      out.push(a.x + ((b.x - a.x) * s) / len, y, a.z + ((b.z - a.z) * s) / len, a.x + ((b.x - a.x) * e) / len, y, a.z + ((b.z - a.z) * e) / len);
    }
  }
  return new Float32Array(out);
}

export function zoneGeometry(points: XZ[], y = 0.03): THREE.BufferGeometry {
  const shape = new THREE.Shape(points.map((p) => new THREE.Vector2(p.x, -p.z)));
  const g = new THREE.ShapeGeometry(shape);
  g.rotateX(-Math.PI / 2);
  g.translate(0, y, 0);
  return g;
}

export function objectMatrix(o: Pick<SceneObject, 'position' | 'rotation' | 'scale'>, baseY = 0): THREE.Matrix4 {
  const m = new THREE.Matrix4();
  m.compose(
    new THREE.Vector3(o.position[0], o.position[1] + baseY, o.position[2]),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(o.rotation[0], o.rotation[1], o.rotation[2])),
    new THREE.Vector3(o.scale[0], o.scale[1], o.scale[2]),
  );
  return m;
}

export const USAGE_COLORS: Record<string, string> = {
  residential: '#7aa2c4',
  house: '#7aa2c4',
  apartments: '#7aa2c4',
  commercial: '#c49a6c',
  retail: '#c49a6c',
  office: '#8fb3d9',
  industrial: '#9a8f7a',
  education: '#b89ad6',
  university: '#b89ad6',
  school: '#b89ad6',
  hospital: '#d98f8f',
  mixed: '#9fb0c2',
};

export function buildingColor(o: SceneObject): string {
  return o.color ?? USAGE_COLORS[o.building?.usage ?? 'mixed'] ?? '#9fb0c2';
}

/**
 * Merges many buildings into one geometry with vertex colours. Returns the
 * triangle ranges so a raycast faceIndex can be mapped back to the object id.
 */
export function mergeBuildings(objs: SceneObject[], heightAt: (x: number, z: number) => number) {
  const geoms: THREE.BufferGeometry[] = [];
  const ranges: { start: number; end: number; id: string }[] = [];
  let tri = 0;
  const color = new THREE.Color();
  for (const o of objs) {
    const g = buildingGeometry(o.building?.footprint, o.building?.height ?? 14);
    g.applyMatrix4(objectMatrix(o, heightAt(o.position[0], o.position[2])));
    const ng = g.index ? g.toNonIndexed() : g;
    g.dispose();
    const n = ng.getAttribute('position').count;
    const cols = new Float32Array(n * 3);
    color.set(buildingColor(o));
    // darken lower floors slightly via normal-based shading is done by lighting; keep flat colour
    for (let i = 0; i < n; i++) {
      cols[i * 3] = color.r;
      cols[i * 3 + 1] = color.g;
      cols[i * 3 + 2] = color.b;
    }
    ng.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    ng.deleteAttribute('uv');
    const tris = n / 3;
    ranges.push({ start: tri, end: tri + tris, id: o.id });
    tri += tris;
    geoms.push(ng);
  }
  if (!geoms.length) return null;
  const merged = mergeGeometries(geoms, false);
  geoms.forEach((g) => g.dispose());
  if (!merged) return null;
  merged.computeBoundingSphere();
  return { geometry: merged, ranges };
}

export function idForFace(ranges: { start: number; end: number; id: string }[], faceIndex: number): string | null {
  let lo = 0;
  let hi = ranges.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const r = ranges[mid]!;
    if (faceIndex < r.start) hi = mid - 1;
    else if (faceIndex >= r.end) lo = mid + 1;
    else return r.id;
  }
  return null;
}

/** Bilinear terrain sampler over a square heightfield centred on the origin. */
export function createTerrainSampler(t: { size: number; resolution: number; heights: number[] } | null) {
  if (!t || !t.heights.length) return () => 0;
  const n = t.resolution;
  return (x: number, z: number) => {
    const fx = ((x + t.size / 2) / t.size) * (n - 1);
    const fz = ((z + t.size / 2) / t.size) * (n - 1);
    if (fx < 0 || fz < 0 || fx > n - 1 || fz > n - 1) return 0;
    const x0 = Math.floor(fx);
    const z0 = Math.floor(fz);
    const x1 = Math.min(n - 1, x0 + 1);
    const z1 = Math.min(n - 1, z0 + 1);
    const tx = fx - x0;
    const tz = fz - z0;
    const h = (c: number, r: number) => t.heights[r * n + c]!;
    return h(x0, z0) * (1 - tx) * (1 - tz) + h(x1, z0) * tx * (1 - tz) + h(x0, z1) * (1 - tx) * tz + h(x1, z1) * tx * tz;
  };
}

export const CHUNK_SIZE = 400;
export function chunkKey(x: number, z: number) {
  return `${Math.floor(x / CHUNK_SIZE)},${Math.floor(z / CHUNK_SIZE)}`;
}
