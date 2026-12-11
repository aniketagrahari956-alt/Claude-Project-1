import { createProjection } from '@dt/shared';
import { describe, expect, it } from 'vitest';
import { localBBox, sceneToGeoJson, transformPoint } from '@/lib/geoScene';
import { rectFootprint } from '@/lib/geometry';
import type { SceneObject } from '@/lib/types';

const origin = { lat: 52.37, lon: 4.89 };
const base: SceneObject = {
  id: 'b1', type: 'BUILDING', name: 'B', layer: 'default', position: [100, 0, -50], rotation: [0, 0, 0], scale: [1, 1, 1],
  color: null, geometry: null, properties: {}, assetId: null, visible: true, locked: false,
  building: { floors: 4, height: 14, footprint: rectFootprint(20, 10), usage: 'office', yearBuilt: null, occupancyCapacity: null },
};

describe('scene → GeoJSON', () => {
  it('rotates footprints like three.js (Y rotation)', () => {
    const p = transformPoint({ x: 10, z: 0 }, { position: [0, 0, 0], rotation: [0, Math.PI / 2, 0], scale: [1, 1, 1] });
    // +X rotated 90° about +Y points to -Z
    expect(p.x).toBeCloseTo(0);
    expect(p.z).toBeCloseTo(-10);
  });

  it('projects buildings to closed WGS84 rings that round-trip', () => {
    const fc = sceneToGeoJson([base], origin);
    const f = fc.features[0]!;
    expect(f.geometry.type).toBe('Polygon');
    const ring = (f.geometry as { coordinates: [number, number][][] }).coordinates[0]!;
    expect(ring).toHaveLength(5);
    expect(ring[0]).toEqual(ring[4]);
    const proj = createProjection(origin);
    const local = proj.toLocal({ lon: ring[0]![0], lat: ring[0]![1] });
    expect(local.x).toBeCloseTo(90, 1);
    expect(local.z).toBeCloseTo(-55, 1);
    expect(f.properties.height).toBe(14);
  });

  it('skips hidden objects and maps roads/points', () => {
    const road: SceneObject = { ...base, id: 'r', type: 'ROAD', building: null, geometry: [{ x: 0, z: 0 }, { x: 10, z: 0 }], properties: { lanes: 2 } };
    const tree: SceneObject = { ...base, id: 't', type: 'TREE', building: null };
    const hidden: SceneObject = { ...tree, id: 'h', visible: false };
    const fc = sceneToGeoJson([road, tree, hidden], origin);
    expect(fc.features.map((f) => f.geometry.type)).toEqual(['LineString', 'Point']);
  });

  it('converts a map bbox into a local bbox containing the origin', () => {
    const bb = localBBox(origin, 4.88, 52.36, 4.9, 52.38);
    expect(bb.minX).toBeLessThan(0);
    expect(bb.maxX).toBeGreaterThan(0);
    expect(bb.maxZ - bb.minZ).toBeGreaterThan(2000);
  });
});
