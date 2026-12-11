import { beforeAll, describe, expect, it } from 'vitest';
import { createProject, resetDb, signup } from './helpers';

let s: Awaited<ReturnType<typeof signup>>;
let envId: string;

beforeAll(async () => {
  await resetDb();
  s = await signup('Scene');
  envId = (await createProject(s.c, s.orgId)).envId;
});

describe('scene objects', () => {
  it('creates a building with details and returns the DTO', async () => {
    const res = await s.c.post(`/api/environments/${envId}/objects`, {
      type: 'BUILDING',
      name: 'Library',
      position: [10, 0, -20],
      building: { floors: 6, height: 21, usage: 'education', footprint: [{ x: -5, z: -5 }, { x: 5, z: -5 }, { x: 5, z: 5 }, { x: -5, z: 5 }] },
    });
    expect(res.status).toBe(201);
    expect(res.body.object).toMatchObject({ type: 'BUILDING', name: 'Library', position: [10, 0, -20], scale: [1, 1, 1], building: { floors: 6, height: 21, usage: 'education' } });
  });

  it('validates object payloads', async () => {
    expect((await s.c.post(`/api/environments/${envId}/objects`, { type: 'ROAD', name: 'r' })).status).toBe(400);
    expect((await s.c.post(`/api/environments/${envId}/objects`, { type: 'SPACESHIP', name: 'x' })).status).toBe(400);
    expect((await s.c.post(`/api/environments/${envId}/objects`, { type: 'TREE', name: 'x', scale: [0, 1, 1] })).status).toBe(400);
    expect((await s.c.post(`/api/environments/${envId}/objects`, { type: 'TREE', name: 'x', color: 'red;drop' })).status).toBe(400);
    expect((await s.c.post(`/api/environments/${envId}/objects`, { type: 'MODEL', name: 'x', assetId: 'doesnotexist' })).status).toBe(400);
  });

  it('batch save applies creates/updates/deletes atomically and maps temp ids', async () => {
    const list = await s.c.get(`/api/environments/${envId}/objects`);
    const lib = list.body.objects[0];
    const res = await s.c.post(`/api/environments/${envId}/objects/batch`, {
      create: [
        { tempId: 'tmp-1', data: { type: 'TREE', name: 'Oak', position: [1, 0, 1] } },
        { tempId: 'tmp-2', data: { type: 'ROAD', name: 'Main St', geometry: [{ x: -100, z: 0 }, { x: 100, z: 0 }], properties: { lanes: 2 } } },
      ],
      update: [{ id: lib.id, data: { position: [12, 0, -18], building: { floors: 7, height: 24.5 } } }],
      delete: [],
    });
    expect(res.status).toBe(200);
    expect(Object.keys(res.body.idMap)).toEqual(['tmp-1', 'tmp-2']);
    expect(res.body.updated[0]).toMatchObject({ position: [12, 0, -18], building: { floors: 7, height: 24.5 } });
    const after = await s.c.get(`/api/environments/${envId}/objects`);
    expect(after.body.objects).toHaveLength(3);
  });

  it('rejects a batch that references objects from another environment (whole batch rolled back)', async () => {
    const other = await signup('Other');
    const otherEnv = (await createProject(other.c, other.orgId)).envId;
    const foreign = await other.c.post(`/api/environments/${otherEnv}/objects`, { type: 'TREE', name: 'Foreign' });
    const before = (await s.c.get(`/api/environments/${envId}/objects`)).body.objects.length;
    const res = await s.c.post(`/api/environments/${envId}/objects/batch`, {
      create: [{ tempId: 'x', data: { type: 'TREE', name: 'Should not persist' } }],
      delete: [foreign.body.object.id],
    });
    expect(res.status).toBe(400);
    expect((await s.c.get(`/api/environments/${envId}/objects`)).body.objects.length).toBe(before);
    expect((await other.c.get(`/api/objects/${foreign.body.object.id}`)).status).toBe(200);
  });

  it('supports bbox queries and cursor pagination for chunked streaming', async () => {
    const create = Array.from({ length: 50 }, (_, i) => ({ tempId: `t${i}`, data: { type: 'TREE', name: `T${i}`, position: [i * 10 + 1000, 0, 0] } }));
    expect((await s.c.post(`/api/environments/${envId}/objects/batch`, { create })).status).toBe(200);
    const bbox = await s.c.get(`/api/environments/${envId}/objects?minX=1000&maxX=1095&minZ=-5&maxZ=5`);
    expect(bbox.body.objects).toHaveLength(10);
    const ids = new Set<string>();
    let cursor: string | null = null;
    let pages = 0;
    do {
      const r = await s.c.get(`/api/environments/${envId}/objects?type=TREE&limit=20${cursor ? `&cursor=${cursor}` : ''}`);
      r.body.objects.forEach((o: { id: string }) => ids.add(o.id));
      cursor = r.body.nextCursor;
      pages++;
    } while (cursor);
    expect(ids.size).toBe(51);
    expect(pages).toBe(3);
    const extent = await s.c.get(`/api/environments/${envId}/objects/extent`);
    expect(extent.body.bbox.maxX).toBe(1490);
  });

  it('locked objects cannot be moved until unlocked', async () => {
    const t = await s.c.post(`/api/environments/${envId}/objects`, { type: 'PROP', name: 'Bench', locked: true });
    expect((await s.c.patch(`/api/objects/${t.body.object.id}`, { position: [5, 0, 5] })).status).toBe(400);
    expect((await s.c.patch(`/api/objects/${t.body.object.id}`, { locked: false, position: [5, 0, 5] })).status).toBe(200);
  });

  it('environment summary reports counts per type and layer', async () => {
    const res = await s.c.get(`/api/environments/${envId}`);
    expect(res.body.objectCounts.TREE).toBe(51);
    expect(res.body.sceneLayers).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'default' })]));
  });

  it('deletes objects', async () => {
    const t = await s.c.post(`/api/environments/${envId}/objects`, { type: 'MARKER', name: 'Pin' });
    expect((await s.c.delete(`/api/objects/${t.body.object.id}`)).status).toBe(204);
    expect((await s.c.get(`/api/objects/${t.body.object.id}`)).status).toBe(404);
  });
});
