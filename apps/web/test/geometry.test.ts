import { describe, expect, it } from 'vitest';
import { buildingGeometry, chunkKey, createTerrainSampler, idForFace, mergeBuildings, rectFootprint, roadGeometry } from '@/lib/geometry';
import type { SceneObject } from '@/lib/types';

const bld = (id: string, x: number, h: number): SceneObject => ({
  id,
  type: 'BUILDING',
  name: id,
  layer: 'default',
  position: [x, 0, 0],
  rotation: [0, 0, 0],
  scale: [1, 1, 1],
  color: null,
  geometry: null,
  properties: {},
  assetId: null,
  visible: true,
  locked: false,
  building: { floors: 3, height: h, footprint: rectFootprint(10, 20), usage: 'office', yearBuilt: null, occupancyCapacity: null },
});

describe('geometry', () => {
  it('extrudes a footprint upwards with the footprint in the XZ plane', () => {
    const g = buildingGeometry(rectFootprint(10, 20), 30);
    g.computeBoundingBox();
    const b = g.boundingBox!;
    expect(b.min.y).toBeCloseTo(0);
    expect(b.max.y).toBeCloseTo(30);
    expect(b.max.x - b.min.x).toBeCloseTo(10);
    expect(b.max.z - b.min.z).toBeCloseTo(20);
  });

  it('keeps footprint orientation (+z stays +z)', () => {
    const g = buildingGeometry([{ x: 0, z: 0 }, { x: 4, z: 0 }, { x: 4, z: 10 }, { x: 0, z: 10 }], 5);
    g.computeBoundingBox();
    expect(g.boundingBox!.min.z).toBeCloseTo(0);
    expect(g.boundingBox!.max.z).toBeCloseTo(10);
  });

  it('builds a road ribbon of the right width', () => {
    const g = roadGeometry([{ x: 0, z: 0 }, { x: 100, z: 0 }], 7);
    g.computeBoundingBox();
    expect(g.boundingBox!.max.z - g.boundingBox!.min.z).toBeCloseTo(7);
    expect(g.index!.count).toBe(6);
  });

  it('maps merged faces back to object ids', () => {
    const m = mergeBuildings([bld('a', 0, 10), bld('b', 50, 20), bld('c', 100, 5)], () => 0)!;
    expect(m.ranges.map((r) => r.id)).toEqual(['a', 'b', 'c']);
    const total = m.geometry.getAttribute('position').count / 3;
    expect(m.ranges[2]!.end).toBe(total);
    expect(idForFace(m.ranges, 0)).toBe('a');
    expect(idForFace(m.ranges, m.ranges[1]!.start)).toBe('b');
    expect(idForFace(m.ranges, total - 1)).toBe('c');
    expect(idForFace(m.ranges, total)).toBeNull();
  });

  it('places merged buildings on the terrain', () => {
    const m = mergeBuildings([bld('a', 0, 10)], () => 7)!;
    m.geometry.computeBoundingBox();
    expect(m.geometry.boundingBox!.min.y).toBeCloseTo(7);
  });

  it('samples terrain bilinearly', () => {
    // 3x3 grid over 200 m: corners 0, centre 10
    const s = createTerrainSampler({ size: 200, resolution: 3, heights: [0, 0, 0, 0, 10, 0, 0, 0, 0] });
    expect(s(0, 0)).toBeCloseTo(10);
    expect(s(50, 0)).toBeCloseTo(5);
    expect(s(-100, -100)).toBeCloseTo(0);
    expect(s(500, 0)).toBe(0);
  });

  it('computes chunk keys', () => {
    expect(chunkKey(10, 10)).toBe('0,0');
    expect(chunkKey(-1, 401)).toBe('-1,1');
  });
});
