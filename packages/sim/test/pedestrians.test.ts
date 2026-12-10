import { describe, expect, it } from 'vitest';
import { Simulation } from '../src/simulation';

const box = (x: number, z: number, h: number) => [
  { x: x - h, z: z - h },
  { x: x + h, z: z - h },
  { x: x + h, z: z + h },
  { x: x - h, z: z + h },
];

describe('pedestrian model', () => {
  const world = {
    roads: [],
    obstacles: [{ id: 'b1', polygon: box(0, 0, 20) }],
    zones: [],
    movers: [],
    originLat: 0,
  };
  const params = { seed: 3, durationSeconds: 0, traffic: { enabled: false }, environment: { enabled: false }, pedestrian: { count: 150, areaHalfSize: 60 } };

  it('spawns the requested agents outside buildings', () => {
    const sim = new Simulation(world, params, 'PEDESTRIAN');
    expect(sim.pedestrians.peds).toHaveLength(150);
    for (const p of sim.pedestrians.peds) expect(sim.pedestrians.insideObstacle(p.x, p.z)).toBe(false);
  });

  it('agents never enter building footprints and walk at plausible speeds', () => {
    const sim = new Simulation(world, params, 'PEDESTRIAN');
    for (let i = 0; i < 1200; i++) {
      sim.step();
      if (i % 100 === 0) for (const p of sim.pedestrians.peds) expect(sim.pedestrians.insideObstacle(p.x, p.z)).toBe(false);
    }
    const m = sim.metrics();
    expect(m['ped.avgSpeed']).toBeGreaterThan(0.6);
    expect(m['ped.avgSpeed']).toBeLessThan(2.2);
    expect(m['ped.goalsReached']).toBeGreaterThan(0);
  });

  it('density grid integrates to the agent count', () => {
    const sim = new Simulation(world, params, 'PEDESTRIAN');
    sim.advance(10);
    const d = sim.pedestrians.computeDensity();
    const cs = sim.params.pedestrian.densityCellSize;
    const total = Array.from(d).reduce((s, v) => s + v * cs * cs, 0);
    expect(Math.round(total)).toBe(150);
  });

  it('agents keep personal distance (social force repulsion)', () => {
    const sim = new Simulation({ ...world, obstacles: [] }, { ...params, pedestrian: { count: 300, areaHalfSize: 20 } }, 'PEDESTRIAN');
    sim.advance(30);
    const ps = sim.pedestrians.peds;
    let overlaps = 0;
    for (let i = 0; i < ps.length; i++)
      for (let j = i + 1; j < ps.length; j++) if (Math.hypot(ps[i]!.x - ps[j]!.x, ps[i]!.z - ps[j]!.z) < 0.2) overlaps++;
    // with 300 agents in 40x40 m (0.19 p/m²) almost none should physically overlap
    expect(overlaps).toBeLessThan(5);
  });
});
