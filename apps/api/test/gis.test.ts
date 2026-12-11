import { beforeAll, describe, expect, it } from 'vitest';
import { createProject, resetDb, signup } from './helpers';

let s: Awaited<ReturnType<typeof signup>>;
let envId: string;

const sq = (lon: number, lat: number, d = 0.0003) => [[[lon, lat], [lon + d, lat], [lon + d, lat + d], [lon, lat + d], [lon, lat]]];
const geojson = {
  type: 'FeatureCollection',
  features: [
    { type: 'Feature', properties: { building: 'yes', height: 30, name: 'Tower' }, geometry: { type: 'Polygon', coordinates: sq(-74.0005, 40.0005) } },
    { type: 'Feature', properties: { building: 'house', 'building:levels': 2 }, geometry: { type: 'Polygon', coordinates: sq(-74.003, 40.002) } },
    { type: 'Feature', properties: { highway: 'residential', name: 'Elm St' }, geometry: { type: 'LineString', coordinates: [[-74.002, 40.0], [-73.998, 40.0]] } },
    { type: 'Feature', properties: { natural: 'tree' }, geometry: { type: 'Point', coordinates: [-74.0001, 40.0002] } },
  ],
};

beforeAll(async () => {
  await resetDb();
  s = await signup('Gis');
  envId = (await createProject(s.c, s.orgId, { latitude: 40, longitude: -74 })).envId;
});

describe('GIS import', () => {
  it('imports GeoJSON into PostGIS and creates scene objects', async () => {
    const res = await s.c.upload(`/api/environments/${envId}/gis/import`, 'file', Buffer.from(JSON.stringify(geojson)), 'district.geojson');
    expect(res.status).toBe(201);
    expect(res.body.layer).toMatchObject({ name: 'district', kind: 'VECTOR', featureCount: 4 });
    expect(res.body.createdObjects).toBe(4);
    const objs = (await s.c.get(`/api/environments/${envId}/objects?layer=district`)).body.objects;
    const tower = objs.find((o: { name: string }) => o.name === 'Tower');
    expect(tower.building.height).toBe(30);
    // ~ (−74.00035, 40.00065) relative to origin (−74, 40): west and north of origin
    expect(tower.position[0]).toBeLessThan(0);
    expect(tower.position[2]).toBeLessThan(0);
    const house = objs.find((o: { building: { usage: string } | null }) => o.building?.usage === 'house');
    expect(house.building.floors).toBe(2);
    expect(objs.find((o: { type: string }) => o.type === 'ROAD').geometry).toHaveLength(2);
  });

  it('serves features by bbox via the spatial index', async () => {
    const layers = (await s.c.get(`/api/environments/${envId}/layers`)).body.layers;
    const id = layers[0].id;
    const all = await s.c.get(`/api/layers/${id}/features?west=-75&south=39&east=-73&north=41`);
    expect(all.body.features).toHaveLength(4);
    const small = await s.c.get(`/api/layers/${id}/features?west=-74.001&south=40.0004&east=-73.9999&north=40.001`);
    expect(small.body.features.map((f: { properties: { name?: string } }) => f.properties.name)).toContain('Tower');
    expect(small.body.features.length).toBeLessThan(4);
    expect(small.body.features[0].geometry.type).toBeDefined();
  });

  it('finds nearby features with geodesic distance', async () => {
    const res = await s.c.get(`/api/environments/${envId}/gis/nearby?lat=40.0002&lon=-74.0001&radius=20`);
    expect(res.status).toBe(200);
    expect(res.body.features[0].geomType).toBe('Point');
    expect(res.body.features[0].distance).toBeLessThan(1);
  });

  it('rejects invalid GeoJSON with detailed 422 errors', async () => {
    const bad = { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [200, 95] } }] };
    const res = await s.c.upload(`/api/environments/${envId}/gis/import`, 'file', Buffer.from(JSON.stringify(bad)), 'bad.geojson');
    expect(res.status).toBe(422);
    expect(res.body.error.details[0]).toMatch(/features\[0\]: invalid/);
    const notJson = await s.c.upload(`/api/environments/${envId}/gis/import`, 'file', Buffer.from('{not json'), 'bad.json');
    expect(notJson.status).toBe(422);
  });

  it('rejects disallowed file types and content/extension mismatches', async () => {
    const exe = await s.c.upload(`/api/environments/${envId}/gis/import`, 'file', Buffer.from('MZ\x90\x00'), 'evil.exe');
    expect(exe.status).toBe(400);
    const disguised = await s.c.upload(`/api/environments/${envId}/gis/import`, 'file', Buffer.from([0x89, 0x50, 0x00, 0x01, 0xff]), 'data.geojson');
    expect(disguised.status).toBe(400);
    expect(disguised.body.error.message).toMatch(/does not match/);
  });

  it('refuses to create objects far from the environment origin', async () => {
    const far = { type: 'Feature', properties: { natural: 'tree' }, geometry: { type: 'Point', coordinates: [10, 50] } };
    const res = await s.c.upload(`/api/environments/${envId}/gis/import`, 'file', Buffer.from(JSON.stringify(far)), 'far.geojson');
    expect(res.status).toBe(400);
    const layerOnly = await s.c.upload(`/api/environments/${envId}/gis/import`, 'file', Buffer.from(JSON.stringify(far)), 'far.geojson', { createSceneObjects: 'false' });
    expect(layerOnly.status).toBe(201);
    expect(layerOnly.body.createdObjects).toBe(0);
  });

  it('imports CSV point data', async () => {
    const csv = 'name,lat,lon,kind\nStation A,40.001,-74.001,air\nStation B,40.0015,-74.0005,noise\n';
    const res = await s.c.upload(`/api/environments/${envId}/gis/import`, 'file', Buffer.from(csv), 'stations.csv');
    expect(res.status).toBe(201);
    expect(res.body.createdObjects).toBe(2);
  });

  it('imports an ESRI ASCII elevation grid and uses it as terrain', async () => {
    const rows = 20;
    const cols = 20;
    const lines = [`ncols ${cols}`, `nrows ${rows}`, 'xllcorner -74.01', 'yllcorner 39.99', 'cellsize 0.001', 'NODATA_value -9999'];
    for (let r = 0; r < rows; r++) lines.push(Array.from({ length: cols }, (_, c) => (100 + c * 2).toFixed(1)).join(' '));
    const res = await s.c.upload(`/api/environments/${envId}/gis/import`, 'file', Buffer.from(lines.join('\n')), 'dem.asc');
    expect(res.status).toBe(201);
    expect(res.body.layer.kind).toBe('ELEVATION');
    expect(res.body.elevation).toEqual({ min: 100, max: 138 });
    const env = await s.c.get(`/api/environments/${envId}`);
    expect(env.body.environment.terrain.mode).toBe('grid');
    const t = await s.c.get(`/api/environments/${envId}/terrain?res=33`);
    expect(t.body.mode).toBe('grid');
    expect(t.body.heights).toHaveLength(33 * 33);
    // elevation increases eastwards (+X): last column higher than first in a row
    const mid = 16 * 33;
    expect(t.body.heights[mid + 32]).toBeGreaterThan(t.body.heights[mid]);
    // relative to origin elevation
    expect(Math.abs(t.body.heights[mid + 16])).toBeLessThan(2);
  });

  it('deleting the elevation layer resets terrain to flat', async () => {
    const layers = (await s.c.get(`/api/environments/${envId}/layers`)).body.layers;
    const dem = layers.find((l: { kind: string }) => l.kind === 'ELEVATION');
    expect((await s.c.delete(`/api/layers/${dem.id}`)).status).toBe(204);
    const env = await s.c.get(`/api/environments/${envId}`);
    expect(env.body.environment.terrain.mode).toBe('flat');
  });

  it('procedural terrain produces deterministic heights', async () => {
    await s.c.patch(`/api/environments/${envId}`, { terrain: { mode: 'procedural', size: 1000, seed: 7, amplitude: 40 } });
    const a = await s.c.get(`/api/environments/${envId}/terrain?res=17`);
    const b = await s.c.get(`/api/environments/${envId}/terrain?res=17`);
    expect(a.body.heights).toEqual(b.body.heights);
    expect(Math.max(...a.body.heights)).toBeGreaterThan(0);
  });
});
