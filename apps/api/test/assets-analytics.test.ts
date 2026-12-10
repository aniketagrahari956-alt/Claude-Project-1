import { beforeAll, describe, expect, it } from 'vitest';
import { createProject, resetDb, signup } from './helpers';

let s: Awaited<ReturnType<typeof signup>>;
let projectId: string;
let envId: string;

/** Minimal valid GLB: 12-byte header + JSON chunk containing an empty asset. */
function tinyGlb(): Buffer {
  const json = Buffer.from(JSON.stringify({ asset: { version: '2.0' } }).padEnd(28, ' '));
  const header = Buffer.alloc(12);
  header.write('glTF', 0, 'latin1');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + json.length, 8);
  const chunkHeader = Buffer.alloc(8);
  chunkHeader.writeUInt32LE(json.length, 0);
  chunkHeader.write('JSON', 4, 'latin1');
  return Buffer.concat([header, chunkHeader, json]);
}

beforeAll(async () => {
  await resetDb();
  await signup('PlatformAdmin'); // first user is admin and would see every project
  s = await signup('Assets');
  const p = await createProject(s.c, s.orgId, { name: '=HYPERLINK("evil")' });
  projectId = p.project.id;
  envId = p.envId;
});

describe('assets', () => {
  it('uploads a GLB model, de-duplicates identical content, and links it to a MODEL object', async () => {
    const up = await s.c.upload(`/api/projects/${projectId}/assets`, 'file', tinyGlb(), 'crane.glb');
    expect(up.status).toBe(201);
    expect(up.body.asset).toMatchObject({ kind: 'MODEL', mimeType: 'model/gltf-binary', filename: 'crane.glb' });
    expect(up.body.asset.storageKey).toBeUndefined();
    const dup = await s.c.upload(`/api/projects/${projectId}/assets`, 'file', tinyGlb(), 'copy.glb');
    expect(dup.status).toBe(200);
    expect(dup.body.deduplicated).toBe(true);
    const obj = await s.c.post(`/api/environments/${envId}/objects`, { type: 'MODEL', name: 'Crane', assetId: up.body.asset.id });
    expect(obj.status).toBe(201);
  });

  it('downloads with safe headers only for authorized users', async () => {
    const assets = (await s.c.get(`/api/projects/${projectId}/assets`)).body.assets;
    const res = await s.c.get(`/api/assets/${assets[0].id}/file`);
    expect(res.status).toBe(200);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toMatch(/sandbox/);
    const other = await signup('Other');
    expect((await other.c.get(`/api/assets/${assets[0].id}/file`)).status).toBe(404);
    // cross-project asset linking is refused
    const otherEnv = (await createProject(other.c, other.orgId)).envId;
    expect((await other.c.post(`/api/environments/${otherEnv}/objects`, { type: 'MODEL', name: 'Stolen', assetId: assets[0].id })).status).toBe(400);
  });

  it('rejects disguised and disallowed uploads', async () => {
    const html = await s.c.upload(`/api/projects/${projectId}/assets`, 'file', Buffer.from('<html><script>alert(1)</script>'), 'image.png');
    expect(html.status).toBe(400);
    const svg = await s.c.upload(`/api/projects/${projectId}/assets`, 'file', Buffer.from('<svg/>'), 'logo.svg');
    expect(svg.status).toBe(400);
    const gisAsModel = await s.c.upload(`/api/projects/${projectId}/assets`, 'file', Buffer.from('{"type":"Point"}'), 'x.geojson');
    expect(gisAsModel.status).toBe(400);
    const traversal = await s.c.upload(`/api/projects/${projectId}/assets`, 'file', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]), '../../etc/passwd.png');
    expect(traversal.status).toBe(201);
    expect(traversal.body.asset.filename).not.toContain('/');
  });

  it('refuses to delete assets in use unless forced', async () => {
    const assets = (await s.c.get(`/api/projects/${projectId}/assets`)).body.assets;
    const model = assets.find((a: { kind: string }) => a.kind === 'MODEL');
    expect((await s.c.delete(`/api/assets/${model.id}`)).status).toBe(409);
    expect((await s.c.delete(`/api/assets/${model.id}?force=true`)).status).toBe(204);
  });
});

describe('analytics', () => {
  beforeAll(async () => {
    await s.c.post(`/api/environments/${envId}/sensors`, { name: 'T1', type: 'TEMPERATURE' });
    await s.c.post(`/api/environments/${envId}/sensors`, { name: 'H1', type: 'HUMIDITY' });
    await s.c.post(`/api/environments/${envId}/objects`, { type: 'BUILDING', name: 'B', building: { floors: 10, height: 35, occupancyCapacity: 400 } });
  });

  it('overview aggregates over readable projects', async () => {
    const res = await s.c.get('/api/analytics/overview');
    expect(res.status).toBe(200);
    expect(res.body.projects).toBe(1);
    expect(res.body.sensors.ONLINE).toBe(2);
    expect(res.body.objects.BUILDING).toBe(1);
    const total = res.body.readingsPerHour.reduce((a: number, b: { n: number }) => a + b.n, 0);
    // 2 sensors x 288 backfilled readings; up to one per sensor can sit on the 24 h window edge
    expect(total).toBeGreaterThanOrEqual(574);
    expect(total).toBeLessThanOrEqual(576);
  });

  it('project analytics compute environmental statistics and trends', async () => {
    const res = await s.c.get(`/api/analytics/projects/${projectId}?hours=24`);
    expect(res.body.buildings).toMatchObject({ count: 1, totalFloors: 10, maxHeight: 35, occupancyCapacity: 400 });
    const temp = res.body.environmentalMetrics.find((m: { type: string }) => m.type === 'TEMPERATURE');
    // 288 backfilled readings at 5-min spacing; the oldest may fall exactly on the window edge
    expect(temp.readings).toBeGreaterThanOrEqual(287);
    expect(temp.readings).toBeLessThanOrEqual(288);
    expect(temp.min).toBeLessThan(temp.max);
    expect(res.body.trends.HUMIDITY.length).toBeGreaterThanOrEqual(24);
    expect(res.body.sensors.onlineRatio).toBe(1);
  });

  it('exports CSV reports with spreadsheet formula injection neutralised', async () => {
    const res = await s.c.get(`/api/analytics/projects/${projectId}/report?format=csv`);
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="report-/);
    expect(res.text).toContain(`project,name,"'=HYPERLINK(""evil"")"`);
    expect(res.text).toContain('metric,unit,avg,min,max,readings,flagged');
    const json = await s.c.get(`/api/analytics/projects/${projectId}/report?format=json`);
    expect(json.body.project.name).toBe('=HYPERLINK("evil")');
  });
});
