import { describe, expect, it } from 'vitest';
import { Simulation } from '../src/simulation';
import { gridWorld } from './fixtures';

const base = { seed: 7, dt: 0.1, durationSeconds: 0, pedestrian: { enabled: false }, environment: { enabled: false } };

describe('traffic model', () => {
  it('a single vehicle on an empty straight road accelerates to the speed limit', () => {
    const sim = new Simulation(
      {
        roads: [{ id: 'r', points: [{ x: 0, z: 0 }, { x: 5000, z: 0 }], lanes: 1, speedLimitKmh: 54, oneWay: true }],
        obstacles: [], zones: [], movers: [], originLat: 0,
      },
      { ...base, traffic: { spawnRatePerMin: 600, maxVehicles: 1 } },
      'TRAFFIC',
    );
    sim.advance(60);
    const v = sim.traffic.vehicles[0]!;
    expect(v).toBeDefined();
    // 15 m/s limit, speed factor 0.85..1.1
    expect(v.v).toBeGreaterThan(15 * 0.8);
    expect(v.v).toBeLessThan(15 * 1.11);
  });

  it('vehicles never overlap on the same lane (no collisions)', () => {
    const sim = new Simulation(gridWorld(4, 150), { ...base, traffic: { spawnRatePerMin: 300, maxVehicles: 200 } }, 'TRAFFIC');
    for (let k = 0; k < 600; k++) {
      sim.step();
      if (k % 20 !== 0) continue;
      const byLane = new Map<string, { s: number; len: number }[]>();
      for (const v of sim.traffic.vehicles) {
        const key = `${v.route[v.ri]}:${v.lane}`;
        (byLane.get(key) ?? byLane.set(key, []).get(key)!).push({ s: v.s, len: v.length });
      }
      for (const arr of byLane.values()) {
        arr.sort((a, b) => a.s - b.s);
        for (let i = 1; i < arr.length; i++) expect(arr[i]!.s - arr[i]!.len - arr[i - 1]!.s).toBeGreaterThan(-0.5);
      }
    }
  });

  it('completes trips and reports consistent metrics', () => {
    const sim = new Simulation(gridWorld(4, 150), { ...base, traffic: { spawnRatePerMin: 60, maxVehicles: 100 } }, 'TRAFFIC');
    sim.advance(600);
    const m = sim.metrics();
    expect(m['traffic.completedTrips']).toBeGreaterThan(10);
    expect(m['traffic.avgSpeedKmh']).toBeGreaterThan(0);
    expect(m['traffic.avgSpeedKmh']).toBeLessThan(60);
    expect(m['traffic.meanTravelTimeS']).toBeGreaterThan(10);
    expect(m['traffic.congestionIndex']).toBeGreaterThanOrEqual(0);
    expect(m['traffic.congestionIndex']).toBeLessThanOrEqual(1);
  });

  it('higher demand produces more congestion (lower average speed)', () => {
    const run = (rate: number) => {
      const sim = new Simulation(gridWorld(3, 150), { ...base, traffic: { spawnRatePerMin: rate, maxVehicles: 1000 } }, 'TRAFFIC');
      let sum = 0;
      let n = 0;
      for (let t = 0; t < 600; t += 10) {
        sim.advance(10);
        if (t > 200) {
          sum += sim.metrics()['traffic.avgSpeedKmh']!;
          n++;
        }
      }
      return sum / n;
    };
    expect(run(300)).toBeLessThan(run(10));
  });

  it('is deterministic for a given seed', () => {
    const a = new Simulation(gridWorld(3), { ...base, traffic: { spawnRatePerMin: 100 } }, 'TRAFFIC');
    const b = new Simulation(gridWorld(3), { ...base, traffic: { spawnRatePerMin: 100 } }, 'TRAFFIC');
    a.advance(120);
    b.advance(120);
    expect(a.frame('x').vehicles).toEqual(b.frame('x').vehicles);
  });

  it('does nothing without roads', () => {
    const sim = new Simulation({ roads: [], obstacles: [], zones: [], movers: [], originLat: 0 }, base, 'TRAFFIC');
    sim.advance(30);
    expect(sim.traffic.vehicles).toHaveLength(0);
  });
});
