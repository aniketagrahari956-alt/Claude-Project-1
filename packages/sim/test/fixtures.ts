import type { SimRoad, SimWorld } from '../src/world';

/** n x n grid of two-way streets with given block size. */
export function gridWorld(n = 4, block = 120, extra: Partial<SimWorld> = {}): SimWorld {
  const roads: SimRoad[] = [];
  const span = (n - 1) * block;
  for (let i = 0; i < n; i++) {
    const c = i * block - span / 2;
    roads.push({ id: `h${i}`, points: [{ x: -span / 2, z: c }, { x: span / 2, z: c }], lanes: 2, speedLimitKmh: 50, oneWay: false });
    roads.push({ id: `v${i}`, points: [{ x: c, z: -span / 2 }, { x: c, z: span / 2 }], lanes: 2, speedLimitKmh: 50, oneWay: false });
  }
  return { roads, obstacles: [], zones: [], movers: [], originLat: 45, ...extra };
}
