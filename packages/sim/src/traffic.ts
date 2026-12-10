/**
 * Microscopic traffic simulation.
 *
 * Car following: Intelligent Driver Model (Treiber, Hennecke & Helbing 2000)
 *   a = a_max * [1 - (v/v0)^4 - (s*(v,Δv)/s)^2]
 *   s* = s0 + v*T + v*Δv / (2*sqrt(a_max*b))
 *
 * Junctions: unsignalised first-come-first-served reservation. A vehicle
 * approaching a junction node requests it; it is granted only when the node
 * is free and the vehicle's next edge has room at its entry. Otherwise the
 * stop line acts as a stationary virtual leader.
 *
 * Curves/turns: approach speed is limited so the vehicle can reach the
 * comfortable turning speed at the node (v ≤ sqrt(v_turn² + 2·b·d)).
 *
 * Lanes are modelled as independent queues; lane changing is not modelled.
 */
import type { SimulationParams } from '@dt/shared';
import { pointAt, shortestPath, type RoadNetwork } from './network';
import type { Rng } from './rng';

export interface Vehicle {
  id: number;
  route: number[];
  ri: number;
  s: number;
  v: number;
  a: number;
  lane: number;
  length: number;
  speedFactor: number;
  spawnTime: number;
  distance: number;
  holds: number; // node id reserved, or -1
}

type TrafficParams = SimulationParams['traffic'];

const LANE_WIDTH = 3.5;
const RESERVATION_TIMEOUT = 20;
const CLEARANCE = 6;

export class TrafficModel {
  vehicles: Vehicle[] = [];
  private nextId = 1;
  private nextSpawnAt = 0;
  private reservations = new Map<number, { vehicle: number; at: number }>();
  private junction: Uint8Array;
  private turnSpeed = new Map<string, number>();
  private sources: number[];
  private sinks: number[];
  private routeCache = new Map<string, number[] | null>();

  // cumulative statistics
  completedTrips = 0;
  totalTravelTime = 0;
  totalTripDistance = 0;
  spawnedVehicles = 0;
  rejectedSpawns = 0;
  private completionsWindow: number[] = [];

  constructor(
    private net: RoadNetwork,
    private p: TrafficParams,
    private rng: Rng,
  ) {
    this.junction = new Uint8Array(net.nodes.length);
    for (const n of net.nodes) {
      const neighbours = new Set<number>();
      for (const e of n.out) neighbours.add(net.edges[e]!.to);
      for (const e of n.in) neighbours.add(net.edges[e]!.from);
      this.junction[n.id] = neighbours.size > 2 ? 1 : 0;
    }
    const withOut = net.nodes.filter((n) => n.out.length > 0).map((n) => n.id);
    const withIn = net.nodes.filter((n) => n.in.length > 0).map((n) => n.id);
    const boundary = (n: number) => {
      const node = net.nodes[n]!;
      const nb = new Set([...node.out.map((e) => net.edges[e]!.to), ...node.in.map((e) => net.edges[e]!.from)]);
      return nb.size === 1;
    };
    const bOut = withOut.filter(boundary);
    const bIn = withIn.filter(boundary);
    this.sources = bOut.length >= 2 ? bOut : withOut;
    this.sinks = bIn.length >= 2 ? bIn : withIn;
  }

  get hasNetwork(): boolean {
    return this.net.edges.length > 0 && this.sources.length > 0;
  }

  /** Allowed speed when passing from edge a to edge b, from the turning angle. */
  private turnLimit(a: number, b: number): number {
    const key = `${a}>${b}`;
    let v = this.turnSpeed.get(key);
    if (v !== undefined) return v;
    const ea = this.net.edges[a]!;
    const eb = this.net.edges[b]!;
    const p1 = ea.points[ea.points.length - 2]!;
    const p2 = ea.points[ea.points.length - 1]!;
    const q2 = eb.points[1]!;
    const h1 = Math.atan2(p2.x - p1.x, p2.z - p1.z);
    const h2 = Math.atan2(q2.x - p2.x, q2.z - p2.z);
    let d = Math.abs(h2 - h1);
    if (d > Math.PI) d = 2 * Math.PI - d;
    // approx. curve radius of a turn through a junction ≈ 10 m; lateral accel 2.5 m/s²
    if (d < 0.3) v = Math.min(ea.speedLimit, eb.speedLimit);
    else if (d > 2.8) v = 3; // U-turn
    else v = Math.min(eb.speedLimit, Math.max(4, Math.sqrt(2.5 * (12 / Math.max(0.3, d)))));
    this.turnSpeed.set(key, v);
    return v;
  }

  private route(from: number, to: number): number[] | null {
    const key = `${from}-${to}`;
    if (this.routeCache.has(key)) return this.routeCache.get(key)!;
    const r = shortestPath(this.net, from, to);
    if (this.routeCache.size > 20_000) this.routeCache.clear();
    this.routeCache.set(key, r);
    return r;
  }

  private entryGap(edge: number, lane: number): number {
    let min = Infinity;
    for (const v of this.vehicles) {
      if (v.route[v.ri] === edge && v.lane === lane && v.s - v.length < min) min = v.s - v.length;
    }
    return min;
  }

  private trySpawn(t: number): boolean {
    if (this.vehicles.length >= this.p.maxVehicles) return false;
    for (let attempt = 0; attempt < 6; attempt++) {
      const from = this.rng.pick(this.sources);
      const to = this.rng.pick(this.sinks);
      if (from === to) continue;
      const r = this.route(from, to);
      if (!r || r.length === 0) continue;
      const first = this.net.edges[r[0]!]!;
      const lane = this.rng.int(first.lanes);
      const gap = this.entryGap(r[0]!, lane);
      if (gap < 2 * this.p.minGap + 4) continue;
      // enter at a speed from which the vehicle can stop within the available gap
      const v0 = Math.min(first.speedLimit * 0.6, 10, Math.sqrt(2 * this.p.comfortableDecel * Math.max(0, gap - this.p.minGap)));
      this.vehicles.push({
        id: this.nextId++,
        route: r,
        ri: 0,
        s: 0,
        v: v0,
        a: 0,
        lane,
        length: this.rng.next() < 0.08 ? 10 : 4.5,
        speedFactor: 0.85 + this.rng.next() * 0.25,
        spawnTime: t,
        distance: 0,
        holds: -1,
      });
      this.spawnedVehicles++;
      return true;
    }
    this.rejectedSpawns++;
    return false;
  }

  private idm(v: number, v0: number, gap: number, dv: number): number {
    const { maxAcceleration: a, comfortableDecel: b, minGap: s0, desiredTimeHeadway: T } = this.p;
    const sStar = s0 + Math.max(0, v * T + (v * dv) / (2 * Math.sqrt(a * b)));
    const free = 1 - Math.pow(v / Math.max(0.1, v0), 4);
    const interaction = gap > 0 ? (sStar / Math.max(0.1, gap)) ** 2 : 1e6;
    return a * (free - interaction);
  }

  step(t: number, dt: number): void {
    if (!this.hasNetwork || !this.p.enabled) return;
    // Poisson arrivals
    const rate = this.p.spawnRatePerMin / 60;
    if (rate > 0) {
      if (this.nextSpawnAt === 0) this.nextSpawnAt = t + this.rng.exp(rate);
      let guard = 0;
      while (this.nextSpawnAt <= t && guard++ < 50) {
        this.trySpawn(t);
        this.nextSpawnAt += this.rng.exp(rate);
      }
    }

    // Lane queues: key = edge * 16 + lane, sorted ascending by s
    const queues = new Map<number, Vehicle[]>();
    for (const v of this.vehicles) {
      const k = v.route[v.ri]! * 16 + v.lane;
      let q = queues.get(k);
      if (!q) queues.set(k, (q = []));
      q.push(v);
    }
    for (const q of queues.values()) q.sort((a, b) => a.s - b.s);

    const lastOnEdge = (edge: number, lane: number): Vehicle | undefined => {
      const lanes = this.net.edges[edge]!.lanes;
      const q = queues.get(edge * 16 + Math.min(lane, lanes - 1));
      return q?.[0];
    };

    // drop reservations whose holder no longer exists (safety net; holders release on clearing)
    if (this.reservations.size) {
      const alive = new Set(this.vehicles.map((x) => x.id));
      for (const [node, r] of this.reservations) {
        if (!alive.has(r.vehicle) || t - r.at > RESERVATION_TIMEOUT * 30) this.reservations.delete(node);
      }
    }

    for (const q of queues.values()) {
      for (let i = 0; i < q.length; i++) {
        const veh = q[i]!;
        const ei = veh.route[veh.ri]!;
        const edge = this.net.edges[ei]!;
        const remaining = edge.length - veh.s;
        const nextEi = veh.route[veh.ri + 1];
        let v0 = edge.speedLimit * veh.speedFactor;

        let gap = Infinity;
        let dv = 0;
        const leader = q[i + 1];
        if (leader) {
          gap = leader.s - leader.length - veh.s;
          dv = veh.v - leader.v;
        } else if (nextEi !== undefined) {
          const l2 = lastOnEdge(nextEi, veh.lane);
          if (l2) {
            gap = remaining + l2.s - l2.length;
            dv = veh.v - l2.v;
          }
        }

        if (nextEi !== undefined) {
          // speed limit for the turn at the end of this edge
          const vt = this.turnLimit(ei, nextEi);
          const allowed = Math.sqrt(vt * vt + 2 * this.p.comfortableDecel * Math.max(0, remaining - 2));
          v0 = Math.min(v0, allowed);

          // junction control
          const node = edge.to;
          // only the first vehicle of a lane queue may request the junction
          if (this.junction[node] && veh.holds !== node && !leader) {
            const look = Math.max(25, (veh.v * veh.v) / (2 * this.p.comfortableDecel) + 10);
            if (remaining < look) {
              const res = this.reservations.get(node);
              const nextEdge = this.net.edges[nextEi]!;
              const l2 = lastOnEdge(nextEi, veh.lane);
              const room = !l2 || l2.s - l2.length > veh.length + this.p.minGap;
              if (!res && room && nextEdge) {
                this.reservations.set(node, { vehicle: veh.id, at: t });
                veh.holds = node;
              } else {
                const stopGap = Math.max(0.01, remaining - 1);
                if (stopGap < gap) {
                  gap = stopGap;
                  dv = veh.v;
                }
              }
            }
          }
        }

        veh.a = Math.max(-20, this.idm(veh.v, v0, gap, dv));
      }
    }

    // integrate (ballistic update)
    const survivors: Vehicle[] = [];
    for (const veh of this.vehicles) {
      const vNew = Math.max(0, veh.v + veh.a * dt);
      const ds = vNew <= 0 ? (-0.5 * veh.v * veh.v) / Math.min(-1e-6, veh.a) : veh.v * dt + 0.5 * veh.a * dt * dt;
      veh.v = vNew;
      veh.s += Math.max(0, ds);
      veh.distance += Math.max(0, ds);
      let done = false;
      for (;;) {
        const edge = this.net.edges[veh.route[veh.ri]!]!;
        if (veh.s < edge.length) break;
        veh.s -= edge.length;
        veh.ri++;
        if (veh.ri >= veh.route.length) {
          done = true;
          break;
        }
        const ne = this.net.edges[veh.route[veh.ri]!]!;
        if (veh.lane >= ne.lanes) veh.lane = ne.lanes - 1;
      }
      // release junction after clearing it
      if (veh.holds >= 0 && !done) {
        const cur = this.net.edges[veh.route[veh.ri]!]!;
        if (cur.from === veh.holds && veh.s > CLEARANCE) this.release(veh);
      }
      if (done) {
        this.release(veh);
        this.completedTrips++;
        this.totalTravelTime += t - veh.spawnTime;
        this.totalTripDistance += veh.distance;
        this.completionsWindow.push(t);
      } else survivors.push(veh);
    }
    // positional safety constraint: never overlap the leader on the same lane
    const lanes = new Map<number, Vehicle[]>();
    for (const v of survivors) {
      const k = v.route[v.ri]! * 16 + v.lane;
      const q = lanes.get(k);
      if (q) q.push(v);
      else lanes.set(k, [v]);
    }
    for (const q of lanes.values()) {
      if (q.length < 2) continue;
      q.sort((a, b) => b.s - a.s);
      for (let i = 1; i < q.length; i++) {
        const lead = q[i - 1]!;
        const f = q[i]!;
        const maxS = lead.s - lead.length - 0.2;
        if (f.s > maxS) {
          f.distance -= f.s - Math.max(0, maxS);
          f.s = Math.max(0, maxS);
          f.v = Math.min(f.v, lead.v);
        }
      }
    }
    this.vehicles = survivors;
    while (this.completionsWindow.length && this.completionsWindow[0]! < t - 60) this.completionsWindow.shift();
  }

  private release(veh: Vehicle) {
    if (veh.holds >= 0) {
      const r = this.reservations.get(veh.holds);
      if (r && r.vehicle === veh.id) this.reservations.delete(veh.holds);
      veh.holds = -1;
    }
  }

  /** Flattened [x, z, heading]* positions with lane offsets. */
  positions(): { coords: number[]; ids: number[] } {
    const coords: number[] = [];
    const ids: number[] = [];
    for (const v of this.vehicles) {
      const edge = this.net.edges[v.route[v.ri]!]!;
      const p = pointAt(edge, v.s - v.length / 2);
      const offset = edge.oneWay ? (v.lane - (edge.lanes - 1) / 2) * LANE_WIDTH : (v.lane + 0.5) * LANE_WIDTH;
      // right-hand normal of heading (sin h, cos h) in XZ is (-cos h, sin h)
      const nx = -Math.cos(p.heading);
      const nz = Math.sin(p.heading);
      coords.push(round2(p.x + nx * offset), round2(p.z + nz * offset), round3(p.heading));
      ids.push(v.id);
    }
    return { coords, ids };
  }

  metrics(): Record<string, number> {
    const n = this.vehicles.length;
    let sumV = 0;
    let sumFree = 0;
    let stopped = 0;
    for (const v of this.vehicles) {
      sumV += v.v;
      sumFree += this.net.edges[v.route[v.ri]!]!.speedLimit;
      if (v.v < 0.5) stopped++;
    }
    return {
      'traffic.vehicles': n,
      'traffic.avgSpeedKmh': n ? (sumV / n) * 3.6 : 0,
      'traffic.congestionIndex': n && sumFree > 0 ? Math.max(0, 1 - sumV / sumFree) : 0,
      'traffic.stoppedVehicles': stopped,
      'traffic.completedTrips': this.completedTrips,
      'traffic.throughputPerMin': this.completionsWindow.length,
      'traffic.meanTravelTimeS': this.completedTrips ? this.totalTravelTime / this.completedTrips : 0,
    };
  }

  /** Vehicles per km per edge (for congestion visualisation). */
  edgeDensity(): Map<number, number> {
    const m = new Map<number, number>();
    for (const v of this.vehicles) {
      const e = v.route[v.ri]!;
      m.set(e, (m.get(e) ?? 0) + 1);
    }
    for (const [e, c] of m) m.set(e, (c / this.net.edges[e]!.length) * 1000);
    return m;
  }
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const round3 = (n: number) => Math.round(n * 1000) / 1000;
