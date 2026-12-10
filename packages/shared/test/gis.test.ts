import { describe, expect, it } from 'vitest';
import {
  GisValidationError,
  classifyFeature,
  csvPointsToGeoJson,
  geoJsonBBox,
  geoJsonToSceneObjects,
  parseAsciiGrid,
  sampleGrid,
  validateGeoJson,
} from '../src/gis';

const origin = { lat: 40.0, lon: -74.0 };
const square = (lon: number, lat: number, d = 0.0002) => [
  [
    [lon, lat],
    [lon + d, lat],
    [lon + d, lat + d],
    [lon, lat + d],
    [lon, lat],
  ],
];

const fc = {
  type: 'FeatureCollection',
  features: [
    { type: 'Feature', properties: { building: 'office', 'building:levels': '5', name: 'HQ' }, geometry: { type: 'Polygon', coordinates: square(-74.0, 40.0) } },
    { type: 'Feature', properties: { highway: 'primary', lanes: 4, maxspeed: '60 km/h' }, geometry: { type: 'LineString', coordinates: [[-74.001, 40.0], [-73.999, 40.0]] } },
    { type: 'Feature', properties: { natural: 'tree' }, geometry: { type: 'Point', coordinates: [-74.0001, 40.0001] } },
    { type: 'Feature', properties: { landuse: 'grass' }, geometry: { type: 'Polygon', coordinates: square(-74.002, 40.001) } },
    { type: 'Feature', properties: { waterway: 'river' }, geometry: { type: 'LineString', coordinates: [[-74.0, 40.0], [-74.0, 40.01]] } },
    { type: 'Feature', properties: {}, geometry: null },
  ],
};

describe('GeoJSON validation', () => {
  it('accepts a valid FeatureCollection and drops null geometries', () => {
    const v = validateGeoJson(fc);
    expect(v.features).toHaveLength(5);
  });

  it('accepts a bare geometry', () => {
    expect(validateGeoJson({ type: 'Point', coordinates: [1, 2] }).features).toHaveLength(1);
  });

  it('rejects non-GeoJSON', () => {
    expect(() => validateGeoJson({ foo: 1 })).toThrow(GisValidationError);
    expect(() => validateGeoJson(null)).toThrow(GisValidationError);
    expect(() => validateGeoJson({ type: 'FeatureCollection', features: [] })).toThrow(/no features/);
  });

  it('rejects out-of-range coordinates (lat/lon swapped)', () => {
    try {
      validateGeoJson({ type: 'Point', coordinates: [40, 200] });
      throw new Error('should fail');
    } catch (e) {
      expect(e).toBeInstanceOf(GisValidationError);
      expect((e as GisValidationError).details[0]).toMatch(/invalid/);
    }
  });

  it('rejects unclosed polygon rings', () => {
    expect(() =>
      validateGeoJson({ type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1]]] }),
    ).toThrow(GisValidationError);
  });

  it('rejects unsupported geometry types', () => {
    expect(() => validateGeoJson({ type: 'GeometryCollection', coordinates: [] })).toThrow(GisValidationError);
  });

  it('computes bbox', () => {
    const [w, s, e, n] = geoJsonBBox(validateGeoJson(fc));
    expect(w).toBeCloseTo(-74.002);
    expect(e).toBeCloseTo(-73.999);
    expect(s).toBe(40);
    expect(n).toBeCloseTo(40.01);
  });
});

describe('GeoJSON to scene conversion', () => {
  const objs = geoJsonToSceneObjects(validateGeoJson(fc), origin, { defaultBuildingHeight: 12, metersPerFloor: 3.2 });

  it('classifies features', () => {
    expect(objs.map((o) => o.type)).toEqual(['BUILDING', 'ROAD', 'TREE', 'ZONE']);
    expect(classifyFeature(fc.features[4] as never)).toBe('SKIP');
  });

  it('derives building height from levels', () => {
    const b = objs[0]!;
    expect(b.name).toBe('HQ');
    expect(b.building!.floors).toBe(5);
    expect(b.building!.height).toBeCloseTo(16);
    expect(b.building!.usage).toBe('office');
    // footprint is relative to the centroid and ~17 m wide
    const xs = b.building!.footprint!.map((p) => p.x);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(15);
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(18);
    expect(Math.abs(xs.reduce((a, c) => a + c, 0) / xs.length)).toBeLessThan(1);
  });

  it('parses road attributes', () => {
    const r = objs[1]!;
    expect(r.geometry).toHaveLength(2);
    expect(r.properties).toMatchObject({ roadClass: 'primary', lanes: 4, speedLimitKmh: 60, oneWay: false });
    // ~170 m long east-west road
    const g = r.geometry!;
    expect(g[1]!.x - g[0]!.x).toBeGreaterThan(160);
    expect(Math.abs(g[1]!.z - g[0]!.z)).toBeLessThan(0.01);
  });
});

describe('ESRI ASCII grid', () => {
  const asc = `ncols 3
nrows 2
xllcorner -74.0
yllcorner 40.0
cellsize 0.001
NODATA_value -9999
10 20 30
40 -9999 60`;

  it('parses header and values', () => {
    const g = parseAsciiGrid(asc);
    expect(g.ncols).toBe(3);
    expect(g.nrows).toBe(2);
    expect(g.min).toBe(10);
    expect(g.max).toBe(60);
    expect(g.values[4]).toBe(10); // nodata replaced by min
  });

  it('samples bilinearly', () => {
    const g = parseAsciiGrid(asc);
    // centre of top-left cell
    expect(sampleGrid(g, { lon: -73.9995, lat: 40.0015 })).toBeCloseTo(10);
    expect(sampleGrid(g, { lon: -80, lat: 40 })).toBeNull();
  });

  it('rejects malformed grids', () => {
    expect(() => parseAsciiGrid('hello')).toThrow(GisValidationError);
    expect(() => parseAsciiGrid(asc.replace('60', ''))).toThrow(/Expected 6 values/);
    expect(() => parseAsciiGrid(asc.replace('cellsize 0.001', 'cellsize 30'))).toThrow(/decimal degrees/);
  });
});

describe('CSV points', () => {
  it('converts lat/lon rows', () => {
    const r = csvPointsToGeoJson('name,lat,lon\n"Sensor, A",40.1,-74.2\nB,40.2,-74.3');
    expect(r.features).toHaveLength(2);
    expect(r.features[0]!.properties).toEqual({ name: 'Sensor, A' });
  });
  it('rejects missing columns and bad values', () => {
    expect(() => csvPointsToGeoJson('a,b\n1,2')).toThrow(/latitude/);
    expect(() => csvPointsToGeoJson('lat,lon\n100,5')).toThrow(GisValidationError);
  });
});
