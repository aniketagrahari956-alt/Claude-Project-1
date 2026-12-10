import { describe, expect, it } from 'vitest';
import { Simulation } from '../src/simulation';
import { buildRoadNetwork } from '../src/network';
import { gridWorld } from './fixtures';

/**
 * Performance budget tests. Thresholds are generous to stay stable on CI
 * hardware; the measured numbers are printed for the testing report.
 */
describe('performance', () => {
  it('builds a 30x30 street grid (1800 roads) quickly', () => {
    const world = gridWorld(30, 100);
    const t0 = performance.now();
    const net = buildRoadNetwork(world.roads);
    const ms = performance.now() - t0;
    console.log(`[perf] network 30x30: ${net.nodes.length} nodes, ${net.edges.length} edges in ${ms.toFixed(1)} ms`);
    expect(net.nodes.length).toBe(900);
    expect(ms).toBeLessThan(3000);
  });

  it('steps 1000 vehicles + 1000 pedestrians within real-time budget', () => {
    const sim = new Simulation(gridWorld(12, 120), {
      seed: 1,
      dt: 0.1,
      durationSeconds: 0,
      traffic: { spawnRatePerMin: 2000, maxVehicles: 1000 },
      pedestrian: { count: 1000, areaHalfSize: 400 },
    });
    sim.advance(120); // warm-up / fill network
    const n = 100;
    const t0 = performance.now();
    for (let i = 0; i < n; i++) sim.step();
    const perStep = (performance.now() - t0) / n;
    console.log(`[perf] ${sim.traffic.vehicles.length} vehicles, ${sim.pedestrians.peds.length} peds: ${perStep.toFixed(2)} ms/step (dt=0.1s)`);
    expect(sim.traffic.vehicles.length).toBeGreaterThan(500);
    // must be faster than real time (100 ms per 0.1 s step)
    expect(perStep).toBeLessThan(100);
  });
});
