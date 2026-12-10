/**
 * Pedestrian dynamics: Social Force Model (Helbing & Molnár 1995).
 *
 *   dv/dt = (v0·e - v)/τ + Σ_j A·exp((r_ij - d_ij)/B)·n_ij + Σ_W A_w·exp((r_i - d_iW)/B_w)·n_iW
 *
 * Agents walk towards randomly sampled goals inside walkable zones, avoid each
 * other and building footprints. Neighbour search uses a uniform spatial hash.
 * Agents re-plan (pick a new goal) when they make no progress for a while —
 * there is no global path-finding around obstacles (documented limitation).
 *
 * Crowd density is aggregated on a regular grid (persons/m²) and classified
 * using Fruin's walkway Levels of Service.
 */
import { pointInPolygon, bboxOf, type BBox, type LocalXZ, type SimulationParams } from '@dt/shared';
import type { Rng } from './rng';
import type { SimObstacle, SimZone } from './world';

type PedParams = SimulationParams['pedestrian'];

export interface Pedestrian {
  x: number;
  z: number;
  vx: number;
  vz: number;
  gx: number;
  gz: number;
  v0: number;
  radius: number;
  bestDist: number;
  stuckTime: number;
}

const TAU = 0.5;
const A_PED = 2.1; // m/s²
const B_PED = 0.3; // m
const A_WALL = 5;
const B_WALL = 0.2;
const INTERACTION_RANGE = 2.5;
const OBSTACLE_RANGE = 1.5;

interface Seg {
  ax: number;
  az: number;
  bx: number;
  bz: number;
}

export class PedestrianModel {
  peds: Pedestrian[] = [];
  private areas: { poly: LocalXZ[] | null; bbox: BBox; weight: number }[] = [];
  private obstacleSegs: Seg[] = [];
  private segGrid = new Map<string, number[]>();
  private obstacles: { poly: LocalXZ[]; bbox: BBox }[] = [];
  private readonly SEG_CELL = 10;
  readonly densityBounds: BBox;
  readonly densityCols: number;
  readonly densityRows: number;
  density: Float32Array;
  goalsReached = 0;

  constructor(
    private p: PedParams,
    obstacles: SimObstacle[],
    zones: SimZone[],
    private rng: Rng,
  ) {
    for (const o of obstacles) {
      if (o.polygon.length < 3) continue;
      this.obstacles.push({ poly: o.polygon, bbox: bboxOf(o.polygon) });
      for (let i = 0; i < o.polygon.length; i++) {
        const a = o.polygon[i]!;
        const b = o.polygon[(i + 1) % o.polygon.length]!;
        this.addSeg({ ax: a.x, az: a.z, bx: b.x, bz: b.z });
      }
    }
    if (zones.length) {
      for (const z of zones) {
        if (z.polygon.length < 3) continue;
        const bb = bboxOf(z.polygon);
        this.areas.push({ poly: z.polygon, bbox: bb, weight: Math.max(1, (bb.maxX - bb.minX) * (bb.maxZ - bb.minZ)) });
      }
    }
    if (!this.areas.length) {
      const h = p.areaHalfSize;
      this.areas.push({ poly: null, bbox: { minX: -h, minZ: -h, maxX: h, maxZ: h }, weight: 1 });
    }
    const all = this.areas.map((a) => a.bbox);
    this.densityBounds = {
      minX: Math.min(...all.map((b) => b.minX)),
      minZ: Math.min(...all.map((b) => b.minZ)),
      maxX: Math.max(...all.map((b) => b.maxX)),
      maxZ: Math.max(...all.map((b) => b.maxZ)),
    };
    const cs = p.densityCellSize;
    this.densityCols = Math.max(1, Math.min(400, Math.ceil((this.densityBounds.maxX - this.densityBounds.minX) / cs)));
    this.densityRows = Math.max(1, Math.min(400, Math.ceil((this.densityBounds.maxZ - this.densityBounds.minZ) / cs)));
    this.density = new Float32Array(this.densityCols * this.densityRows);

    if (p.enabled) {
      for (let i = 0; i < p.count; i++) {
        const s = this.samplePoint();
        if (!s) break;
        const g = this.samplePoint() ?? s;
        this.peds.push({
          x: s.x,
          z: s.z,
          vx: 0,
          vz: 0,
          gx: g.x,
          gz: g.z,
          v0: Math.max(0.5, p.desiredSpeed + this.rng.gauss() * 0.26),
          radius: 0.25 + this.rng.next() * 0.1,
          bestDist: Infinity,
          stuckTime: 0,
        });
      }
    }
  }

  private addSeg(s: Seg) {
    const idx = this.obstacleSegs.length;
    this.obstacleSegs.push(s);
    const c = this.SEG_CELL;
    const x0 = Math.floor((Math.min(s.ax, s.bx) - OBSTACLE_RANGE) / c);
    const x1 = Math.floor((Math.max(s.ax, s.bx) + OBSTACLE_RANGE) / c);
    const z0 = Math.floor((Math.min(s.az, s.bz) - OBSTACLE_RANGE) / c);
    const z1 = Math.floor((Math.max(s.az, s.bz) + OBSTACLE_RANGE) / c);
    for (let x = x0; x <= x1; x++)
      for (let z = z0; z <= z1; z++) {
        const k = `${x},${z}`;
        const arr = this.segGrid.get(k);
        if (arr) arr.push(idx);
        else this.segGrid.set(k, [idx]);
      }
  }

  insideObstacle(x: number, z: number): boolean {
    for (const o of this.obstacles) {
      if (x < o.bbox.minX || x > o.bbox.maxX || z < o.bbox.minZ || z > o.bbox.maxZ) continue;
      if (pointInPolygon({ x, z }, o.poly)) return true;
    }
    return false;
  }

  private samplePoint(): LocalXZ | null {
    const total = this.areas.reduce((s, a) => s + a.weight, 0);
    for (let attempt = 0; attempt < 60; attempt++) {
      let r = this.rng.next() * total;
      let area = this.areas[0]!;
      for (const a of this.areas) {
        r -= a.weight;
        if (r <= 0) {
          area = a;
          break;
        }
      }
      const x = this.rng.range(area.bbox.minX, area.bbox.maxX);
      const z = this.rng.range(area.bbox.minZ, area.bbox.maxZ);
      if (area.poly && !pointInPolygon({ x, z }, area.poly)) continue;
      if (this.insideObstacle(x, z)) continue;
      return { x, z };
    }
    return null;
  }

  step(dt: number): void {
    if (!this.p.enabled || !this.peds.length) return;
    // spatial hash of pedestrians
    const cell = INTERACTION_RANGE;
    const grid = new Map<number, number[]>();
    const key = (cx: number, cz: number) => (cx + 32768) * 65536 + (cz + 32768);
    this.peds.forEach((p, i) => {
      const k = key(Math.floor(p.x / cell), Math.floor(p.z / cell));
      const arr = grid.get(k);
      if (arr) arr.push(i);
      else grid.set(k, [i]);
    });

    const ax = new Float64Array(this.peds.length);
    const az = new Float64Array(this.peds.length);
    for (let i = 0; i < this.peds.length; i++) {
      const p = this.peds[i]!;
      const dxg = p.gx - p.x;
      const dzg = p.gz - p.z;
      const dg = Math.hypot(dxg, dzg) || 1;
      // driving force
      let fx = (p.v0 * (dxg / dg) - p.vx) / TAU;
      let fz = (p.v0 * (dzg / dg) - p.vz) / TAU;
      // pedestrian repulsion
      const cx = Math.floor(p.x / cell);
      const cz = Math.floor(p.z / cell);
      for (let gx = cx - 1; gx <= cx + 1; gx++)
        for (let gz = cz - 1; gz <= cz + 1; gz++) {
          const arr = grid.get(key(gx, gz));
          if (!arr) continue;
          for (const j of arr) {
            if (j === i) continue;
            const q = this.peds[j]!;
            const dx = p.x - q.x;
            const dz = p.z - q.z;
            const d = Math.hypot(dx, dz);
            if (d > INTERACTION_RANGE || d < 1e-6) continue;
            const mag = A_PED * Math.exp((p.radius + q.radius - d) / B_PED);
            // anisotropy: agents react more to what is in front of them
            const cosPhi = -(dx * p.vx + dz * p.vz) / (d * (Math.hypot(p.vx, p.vz) || 1));
            const w = 0.3 + 0.7 * ((1 + cosPhi) / 2);
            fx += ((mag * dx) / d) * w;
            fz += ((mag * dz) / d) * w;
          }
        }
      // obstacle repulsion
      const segs = this.segGrid.get(`${Math.floor(p.x / this.SEG_CELL)},${Math.floor(p.z / this.SEG_CELL)}`);
      if (segs) {
        for (const si of segs) {
          const s = this.obstacleSegs[si]!;
          const ex = s.bx - s.ax;
          const ez = s.bz - s.az;
          const l2 = ex * ex + ez * ez || 1;
          const t = Math.max(0, Math.min(1, ((p.x - s.ax) * ex + (p.z - s.az) * ez) / l2));
          const dx = p.x - (s.ax + t * ex);
          const dz = p.z - (s.az + t * ez);
          const d = Math.hypot(dx, dz);
          if (d > OBSTACLE_RANGE || d < 1e-6) continue;
          const mag = A_WALL * Math.exp((p.radius - d) / B_WALL);
          fx += (mag * dx) / d;
          fz += (mag * dz) / d;
        }
      }
      ax[i] = fx;
      az[i] = fz;
    }

    for (let i = 0; i < this.peds.length; i++) {
      const p = this.peds[i]!;
      p.vx += ax[i]! * dt;
      p.vz += az[i]! * dt;
      const sp = Math.hypot(p.vx, p.vz);
      const vmax = 1.3 * p.v0;
      if (sp > vmax) {
        p.vx *= vmax / sp;
        p.vz *= vmax / sp;
      }
      const nx = p.x + p.vx * dt;
      const nz = p.z + p.vz * dt;
      // hard constraint: never step into a building
      if (!this.insideObstacle(nx, nz)) {
        p.x = nx;
        p.z = nz;
      } else {
        p.vx *= -0.2;
        p.vz *= -0.2;
      }
      const dist = Math.hypot(p.gx - p.x, p.gz - p.z);
      if (dist < 1.0) {
        this.goalsReached++;
        this.newGoal(p);
      } else if (dist < p.bestDist - 0.5) {
        p.bestDist = dist;
        p.stuckTime = 0;
      } else {
        p.stuckTime += dt;
        if (p.stuckTime > 15) this.newGoal(p);
      }
    }
  }

  private newGoal(p: Pedestrian) {
    const g = this.samplePoint();
    if (g) {
      p.gx = g.x;
      p.gz = g.z;
    }
    p.bestDist = Infinity;
    p.stuckTime = 0;
  }

  computeDensity(): Float32Array {
    this.density.fill(0);
    const cs = this.p.densityCellSize;
    const b = this.densityBounds;
    for (const p of this.peds) {
      const cx = Math.floor((p.x - b.minX) / cs);
      const cz = Math.floor((p.z - b.minZ) / cs);
      if (cx < 0 || cz < 0 || cx >= this.densityCols || cz >= this.densityRows) continue;
      this.density[cz * this.densityCols + cx]! += 1;
    }
    const area = cs * cs;
    for (let i = 0; i < this.density.length; i++) this.density[i] = this.density[i]! / area;
    return this.density;
  }

  positions(): number[] {
    const out: number[] = [];
    for (const p of this.peds) out.push(Math.round(p.x * 100) / 100, Math.round(p.z * 100) / 100, Math.round(Math.atan2(p.vx, p.vz) * 1000) / 1000);
    return out;
  }

  metrics(): Record<string, number> {
    const n = this.peds.length;
    const d = this.computeDensity();
    let max = 0;
    let occupied = 0;
    let sumOcc = 0;
    let losE = 0;
    for (const v of d) {
      if (v > max) max = v;
      if (v > 0) {
        occupied++;
        sumOcc += v;
      }
      if (v > 1.08) losE++; // Fruin walkway LoS E/F threshold (persons/m²)
    }
    let sumV = 0;
    for (const p of this.peds) sumV += Math.hypot(p.vx, p.vz);
    return {
      'ped.count': n,
      'ped.avgSpeed': n ? sumV / n : 0,
      'ped.maxDensity': max,
      'ped.meanOccupiedDensity': occupied ? sumOcc / occupied : 0,
      'ped.congestedCells': losE,
      'ped.goalsReached': this.goalsReached,
    };
  }
}
