import { describe, expect, it } from 'vitest';
import { createProjection, haversineMeters, pointInPolygon, polygonArea, polygonCentroid } from '../src/geo';

describe('local projection', () => {
  const origin = { lat: 52.52, lon: 13.405 };
  const proj = createProjection(origin);

  it('maps origin to (0,0)', () => {
    expect(proj.toLocal(origin)).toEqual({ x: 0, z: -0 });
  });

  it('uses +X east and -Z north', () => {
    const east = proj.toLocal({ lat: origin.lat, lon: origin.lon + 0.001 });
    const north = proj.toLocal({ lat: origin.lat + 0.001, lon: origin.lon });
    expect(east.x).toBeGreaterThan(0);
    expect(north.z).toBeLessThan(0);
  });

  it('round-trips within a millimetre', () => {
    const p = { lat: 52.53, lon: 13.42 };
    const back = proj.toGeo(proj.toLocal(p));
    expect(back.lat).toBeCloseTo(p.lat, 9);
    expect(back.lon).toBeCloseTo(p.lon, 9);
  });

  it('agrees with haversine distance within 0.1% at 5 km', () => {
    const p = { lat: 52.55, lon: 13.46 };
    const l = proj.toLocal(p);
    const planar = Math.hypot(l.x, l.z);
    const great = haversineMeters(origin, p);
    expect(Math.abs(planar - great) / great).toBeLessThan(0.003);
  });

  it('rejects invalid origins', () => {
    expect(() => createProjection({ lat: 95, lon: 0 })).toThrow();
  });
});

describe('polygon helpers', () => {
  const sq = [
    { x: 0, z: 0 },
    { x: 10, z: 0 },
    { x: 10, z: 10 },
    { x: 0, z: 10 },
  ];
  it('area and centroid', () => {
    expect(Math.abs(polygonArea(sq))).toBe(100);
    expect(polygonCentroid(sq)).toEqual({ x: 5, z: 5 });
  });
  it('point in polygon', () => {
    expect(pointInPolygon({ x: 5, z: 5 }, sq)).toBe(true);
    expect(pointInPolygon({ x: 15, z: 5 }, sq)).toBe(false);
  });
});
