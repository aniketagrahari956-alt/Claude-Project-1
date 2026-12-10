import { describe, expect, it } from 'vitest';
import { buildRoadNetwork, pointAt, shortestPath } from '../src/network';
import { gridWorld } from './fixtures';

describe('road network', () => {
  it('splits crossing roads into a node at each intersection', () => {
    const net = buildRoadNetwork(gridWorld(3, 100).roads);
    // 3x3 grid -> 9 nodes; 12 segments, two directions each
    expect(net.nodes).toHaveLength(9);
    expect(net.edges).toHaveLength(24);
    for (const e of net.edges) expect(e.length).toBeCloseTo(100, 5);
  });

  it('snaps nearly-touching endpoints and T-junctions', () => {
    const net = buildRoadNetwork([
      { id: 'a', points: [{ x: 0, z: 0 }, { x: 100, z: 0 }], lanes: 2, speedLimitKmh: 50, oneWay: false },
      { id: 'b', points: [{ x: 50, z: 1.5 }, { x: 50, z: 80 }], lanes: 2, speedLimitKmh: 50, oneWay: false },
      { id: 'c', points: [{ x: 101, z: 1 }, { x: 200, z: 0 }], lanes: 2, speedLimitKmh: 50, oneWay: false },
    ]);
    // nodes: (0,0) (50,0) (100,0)≈(101,1) (50,80) (200,0)
    expect(net.nodes).toHaveLength(5);
  });

  it('one-way roads only produce forward edges', () => {
    const net = buildRoadNetwork([
      { id: 'a', points: [{ x: 0, z: 0 }, { x: 100, z: 0 }], lanes: 2, speedLimitKmh: 50, oneWay: true },
    ]);
    expect(net.edges).toHaveLength(1);
    expect(net.edges[0]!.lanes).toBe(2);
    expect(shortestPath(net, 1, 0)).toBeNull();
    expect(shortestPath(net, 0, 1)).toEqual([0]);
  });

  it('A* finds the shortest path on a grid', () => {
    const net = buildRoadNetwork(gridWorld(4, 100).roads);
    const corner = (x: number, z: number) => net.nodes.findIndex((n) => Math.abs(n.x - x) < 1 && Math.abs(n.z - z) < 1);
    const path = shortestPath(net, corner(-150, -150), corner(150, 150))!;
    const len = path.reduce((s, e) => s + net.edges[e]!.length, 0);
    expect(len).toBeCloseTo(600, 3); // Manhattan distance
    // edges are contiguous
    for (let i = 1; i < path.length; i++) expect(net.edges[path[i]!]!.from).toBe(net.edges[path[i - 1]!]!.to);
  });

  it('interpolates positions along polylines', () => {
    const net = buildRoadNetwork([
      { id: 'L', points: [{ x: 0, z: 0 }, { x: 10, z: 0 }, { x: 10, z: 10 }], lanes: 2, speedLimitKmh: 50, oneWay: true },
    ]);
    const e = net.edges[0]!;
    expect(e.length).toBeCloseTo(20);
    const p = pointAt(e, 15);
    expect(p.x).toBeCloseTo(10);
    expect(p.z).toBeCloseTo(5);
  });
});
