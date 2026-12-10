/**
 * Simulation orchestrator: fixed-step clock driving the traffic, pedestrian,
 * environmental and mover sub-models. Deterministic for a given seed + world.
 */
import { simulationParamsSchema, type SimFrameDTO, type SimulationKind, type SimulationParams, type SimulationParamsInput, type BBox } from '@dt/shared';
import { AtmosphereModel } from './atmosphere';
import { MoverModel } from './movers';
import { buildRoadNetwork, type RoadNetwork } from './network';
import { PedestrianModel } from './pedestrians';
import { Rng } from './rng';
import { TrafficModel } from './traffic';
import type { SimWorld } from './world';

export class Simulation {
  readonly params: SimulationParams;
  readonly network: RoadNetwork;
  readonly traffic: TrafficModel;
  readonly pedestrians: PedestrianModel;
  readonly atmosphere: AtmosphereModel;
  readonly movers: MoverModel;
  simTime = 0;
  steps = 0;
  private lastVehicleCoords: number[] = [];

  constructor(
    world: SimWorld,
    params: SimulationParamsInput,
    readonly kind: SimulationKind = 'COMBINED',
  ) {
    const p = simulationParamsSchema.parse(params);
    // kind narrows which sub-models run
    if (kind === 'TRAFFIC') {
      p.pedestrian.enabled = false;
    } else if (kind === 'PEDESTRIAN') {
      p.traffic.enabled = false;
      p.environment.enabled = false;
    } else if (kind === 'ENVIRONMENT') {
      p.pedestrian.enabled = false;
    }
    this.params = p;
    const rng = new Rng(p.seed);
    this.network = buildRoadNetwork(world.roads);
    this.traffic = new TrafficModel(this.network, p.traffic, new Rng(p.seed ^ 0x51ed));
    this.pedestrians = new PedestrianModel(p.pedestrian, world.obstacles, world.zones, new Rng(p.seed ^ 0xbeef));
    this.movers = new MoverModel(world.movers);
    this.atmosphere = new AtmosphereModel(p.environment, world.originLat, worldBounds(world, p.pedestrian.areaHalfSize));
    void rng;
  }

  get clockHour(): number {
    return (((this.params.startHour + this.simTime / 3600) % 24) + 24) % 24;
  }

  get finished(): boolean {
    return this.params.durationSeconds > 0 && this.simTime >= this.params.durationSeconds - 1e-9;
  }

  step(): void {
    const dt = this.params.dt;
    this.simTime += dt;
    this.steps++;
    this.traffic.step(this.simTime, dt);
    this.pedestrians.step(dt);
    this.movers.step(dt);
    if (this.params.environment.enabled) {
      const { coords } = this.traffic.positions();
      this.lastVehicleCoords = coords;
      this.atmosphere.addVehicleEmissions(coords, dt);
      this.atmosphere.step(this.simTime, this.clockHour, dt);
    }
  }

  /** Advance by a span of simulated seconds (fixed sub-steps). */
  advance(seconds: number): void {
    const n = Math.max(0, Math.round(seconds / this.params.dt));
    for (let i = 0; i < n && !this.finished; i++) this.step();
  }

  metrics(): Record<string, number> {
    return {
      'sim.time': this.simTime,
      'sim.clockHour': this.clockHour,
      ...(this.params.traffic.enabled ? this.traffic.metrics() : {}),
      ...(this.params.pedestrian.enabled ? this.pedestrians.metrics() : {}),
      ...(this.params.environment.enabled ? this.atmosphere.metrics() : {}),
    };
  }

  frame(runId: string, opts: { includeGrids?: boolean } = {}): SimFrameDTO {
    const v = this.params.traffic.enabled ? this.traffic.positions() : { coords: [], ids: [] };
    void this.lastVehicleCoords;
    const frame: SimFrameDTO = {
      runId,
      simTime: Math.round(this.simTime * 10) / 10,
      clockHour: Math.round(this.clockHour * 1000) / 1000,
      vehicles: v.coords,
      vehicleIds: v.ids,
      pedestrians: this.params.pedestrian.enabled ? this.pedestrians.positions() : [],
      movers: this.movers.positions(),
      metrics: roundMetrics(this.metrics()),
    };
    if (opts.includeGrids) {
      if (this.params.pedestrian.enabled) {
        const d = this.pedestrians.computeDensity();
        frame.density = {
          cellSize: this.params.pedestrian.densityCellSize,
          originX: this.pedestrians.densityBounds.minX,
          originZ: this.pedestrians.densityBounds.minZ,
          cols: this.pedestrians.densityCols,
          rows: this.pedestrians.densityRows,
          values: Array.from(d, (x) => Math.round(x * 1000) / 1000),
        };
      }
      if (this.params.environment.enabled) {
        frame.pollution = {
          cellSize: this.atmosphere.cell,
          originX: this.atmosphere.bounds.minX,
          originZ: this.atmosphere.bounds.minZ,
          cols: this.atmosphere.cols,
          rows: this.atmosphere.rows,
          values: this.atmosphere.pm25Grid(),
        };
      }
    }
    return frame;
  }

  summary(): Record<string, number> {
    const m = this.metrics();
    return roundMetrics({
      ...m,
      'traffic.spawned': this.traffic.spawnedVehicles,
      'traffic.rejectedSpawns': this.traffic.rejectedSpawns,
      'traffic.meanTripDistanceM': this.traffic.completedTrips ? this.traffic.totalTripDistance / this.traffic.completedTrips : 0,
      'network.nodes': this.network.nodes.length,
      'network.edges': this.network.edges.length,
      steps: this.steps,
    });
  }
}

function roundMetrics(m: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(m)) out[k] = Number.isFinite(v) ? Math.round(v * 1000) / 1000 : 0;
  return out;
}

function worldBounds(world: SimWorld, fallbackHalf: number): BBox {
  const pts = [
    ...world.roads.flatMap((r) => r.points),
    ...world.zones.flatMap((z) => z.polygon),
    ...world.obstacles.flatMap((o) => o.polygon),
  ];
  if (!pts.length) return { minX: -fallbackHalf, minZ: -fallbackHalf, maxX: fallbackHalf, maxZ: fallbackHalf };
  const b = { minX: Infinity, minZ: Infinity, maxX: -Infinity, maxZ: -Infinity };
  for (const p of pts) {
    b.minX = Math.min(b.minX, p.x);
    b.minZ = Math.min(b.minZ, p.z);
    b.maxX = Math.max(b.maxX, p.x);
    b.maxZ = Math.max(b.maxZ, p.z);
  }
  return b;
}
