import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/db';
import { stopAllRuns } from '../src/services/simManager';
import { createProject, resetDb, roadGrid, signup, sleep } from './helpers';

let s: Awaited<ReturnType<typeof signup>>;
let envId: string;
let projectId: string;
let configId: string;

beforeAll(async () => {
  await resetDb();
  s = await signup('Sim');
  const p = await createProject(s.c, s.orgId);
  envId = p.envId;
  projectId = p.project.id;
  const create = [
    ...roadGrid(3, 150).map((data, i) => ({ tempId: `r${i}`, data })),
    { tempId: 'b1', data: { type: 'BUILDING', name: 'Block', position: [75, 0, 75], building: { floors: 3, height: 10, footprint: [{ x: -30, z: -30 }, { x: 30, z: -30 }, { x: 30, z: 30 }, { x: -30, z: 30 }] } } },
    { tempId: 'm1', data: { type: 'PROP', name: 'Shuttle', properties: { path: [{ x: 0, z: 0 }, { x: 100, z: 0 }], speed: 5 } } },
  ];
  expect((await s.c.post(`/api/environments/${envId}/objects/batch`, { create })).status).toBe(200);
});

afterAll(async () => {
  await stopAllRuns();
});

describe('simulation API', () => {
  it('builds the simulation world from scene objects', async () => {
    const res = await s.c.get(`/api/environments/${envId}/simulation-world`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ roads: 6, obstacles: 1, movers: 1 });
    expect(res.body.network.nodes).toHaveLength(9);
    expect(res.body.network.junctions).toBe(5);
    expect(res.body.network.totalLengthKm).toBeCloseTo(3.6, 1);
  });

  it('creates and validates configurations', async () => {
    expect((await s.c.post(`/api/environments/${envId}/simulations`, { name: 'Bad', params: { dt: 5 } })).status).toBe(400);
    const res = await s.c.post(`/api/environments/${envId}/simulations`, {
      name: 'Morning peak',
      kind: 'COMBINED',
      params: { timeScale: 60, durationSeconds: 600, traffic: { spawnRatePerMin: 120 }, pedestrian: { count: 50, areaHalfSize: 120 } },
    });
    expect(res.status).toBe(201);
    configId = res.body.simulation.id;
    expect(res.body.simulation.params.traffic.desiredTimeHeadway).toBe(1.5);
  });

  it('partial param updates are merged and re-validated', async () => {
    const res = await s.c.patch(`/api/simulations/${configId}`, { params: { traffic: { spawnRatePerMin: 90 } } });
    expect(res.status).toBe(200);
    expect(res.body.simulation.params.traffic.spawnRatePerMin).toBe(90);
    expect(res.body.simulation.params.pedestrian.count).toBe(50);
    expect((await s.c.patch(`/api/simulations/${configId}`, { params: { traffic: { spawnRatePerMin: -1 } } })).status).toBe(400);
  });

  it('runs a simulation to completion with persisted metrics and summary', async () => {
    const start = await s.c.post(`/api/simulations/${configId}/runs`);
    expect(start.status).toBe(201);
    expect(start.body.network).toEqual({ nodes: 9, edges: 24 });
    const runId = start.body.run.id;

    // timeScale 60 → 600 s of simulated time takes ~10 s real time
    let run;
    for (let i = 0; i < 40; i++) {
      await sleep(500);
      run = (await s.c.get(`/api/runs/${runId}`)).body.run;
      if (run.status === 'COMPLETED') break;
    }
    expect(run.status).toBe('COMPLETED');
    expect(run.simTimeSeconds).toBeCloseTo(600, 0);
    expect(run.summary['traffic.spawned']).toBeGreaterThan(20);
    expect(run.summary['traffic.completedTrips']).toBeGreaterThan(5);
    expect(run.summary['ped.count']).toBe(50);

    const metrics = await s.c.get(`/api/runs/${runId}/metrics?keys=traffic.vehicles,env.temperatureC`);
    expect(Object.keys(metrics.body.series).sort()).toEqual(['env.temperatureC', 'traffic.vehicles']);
    expect(metrics.body.series['traffic.vehicles'].length).toBeGreaterThan(50);

    const csv = await s.c.get(`/api/runs/${runId}/export`);
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    expect(csv.text.split('\n')[0]).toMatch(/^simTime,/);
  }, 30_000);

  it('supports pause / resume / speed / stop of a live run and serves frames', async () => {
    const cfg = await s.c.post(`/api/environments/${envId}/simulations`, { name: 'Long', kind: 'TRAFFIC', params: { durationSeconds: 0, traffic: { spawnRatePerMin: 200 } } });
    const start = await s.c.post(`/api/simulations/${cfg.body.simulation.id}/runs`);
    const runId = start.body.run.id;
    await sleep(600);
    const frame = (await s.c.get(`/api/runs/${runId}/frame`)).body.frame;
    expect(frame.runId).toBe(runId);
    expect(frame.vehicles.length % 3).toBe(0);
    expect(frame.pedestrians).toEqual([]); // TRAFFIC kind disables pedestrians

    expect((await s.c.post(`/api/runs/${runId}/control`, { action: 'pause' })).body.status).toBe('PAUSED');
    const t1 = (await s.c.get(`/api/runs/${runId}`)).body.live.simTime;
    await sleep(400);
    const t2 = (await s.c.get(`/api/runs/${runId}`)).body.live.simTime;
    expect(t2).toBe(t1);
    expect((await s.c.post(`/api/runs/${runId}/control`, { action: 'resume' })).body.status).toBe('RUNNING');
    expect((await s.c.post(`/api/runs/${runId}/control`, { action: 'speed', timeScale: 10 })).body.timeScale).toBe(10);
    expect((await s.c.post(`/api/runs/${runId}/control`, { action: 'stop' })).body.status).toBe('STOPPED');
    const run = (await s.c.get(`/api/runs/${runId}`)).body.run;
    expect(run.status).toBe('STOPPED');
    expect(run.summary).toBeTruthy();
    expect((await s.c.post(`/api/runs/${runId}/control`, { action: 'resume' })).status).toBe(409);
  });

  it('viewers cannot start runs; outsiders cannot see runs', async () => {
    const viewer = await signup('SimViewer');
    await s.c.post(`/api/projects/${projectId}/members`, { email: viewer.email, role: 'VIEWER' });
    expect((await viewer.c.post(`/api/simulations/${configId}/runs`)).status).toBe(403);
    const runs = (await viewer.c.get(`/api/simulations/${configId}/runs`)).body.runs;
    expect(runs.length).toBeGreaterThan(0);
    const outsider = await signup('SimOutsider');
    expect((await outsider.c.get(`/api/runs/${runs[0].id}`)).status).toBe(404);
  });

  it('cannot delete a configuration with active runs', async () => {
    const cfg = await s.c.post(`/api/environments/${envId}/simulations`, { name: 'Busy', params: { durationSeconds: 0 } });
    const start = await s.c.post(`/api/simulations/${cfg.body.simulation.id}/runs`);
    expect((await s.c.delete(`/api/simulations/${cfg.body.simulation.id}`)).status).toBe(409);
    await s.c.post(`/api/runs/${start.body.run.id}/control`, { action: 'stop' });
    expect((await s.c.delete(`/api/simulations/${cfg.body.simulation.id}`)).status).toBe(204);
  });

  it('marks orphaned runs as failed on restart', async () => {
    const cfg = await prisma.simulationConfig.findFirstOrThrow({ where: { environmentId: envId } });
    await prisma.simulationRun.create({ data: { configId: cfg.id, params: {}, status: 'RUNNING' } });
    const { recoverOrphanedRuns } = await import('../src/services/simManager');
    await recoverOrphanedRuns();
    expect(await prisma.simulationRun.count({ where: { status: 'RUNNING' } })).toBe(0);
  });
});
