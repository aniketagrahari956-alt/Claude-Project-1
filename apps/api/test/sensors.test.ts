import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { prisma } from '../src/db';
import { sensorTick } from '../src/services/sensorSimulator';
import { app, createProject, resetDb, signup } from './helpers';

let s: Awaited<ReturnType<typeof signup>>;
let envId: string;

beforeAll(async () => {
  await resetDb();
  s = await signup('Sensors');
  envId = (await createProject(s.c, s.orgId)).envId;
});

describe('sensors & monitoring', () => {
  it('creates a simulated sensor with 24 h of generated history', async () => {
    const res = await s.c.post(`/api/environments/${envId}/sensors`, { name: 'Roof temp', type: 'TEMPERATURE', position: [0, 20, 0], thresholdHigh: 30 });
    expect(res.status).toBe(201);
    expect(res.body.sensor).toMatchObject({ source: 'SIMULATED', status: 'ONLINE', unit: '°C', hasApiKey: false });
    expect(res.body.apiKey).toBeNull();
    const n = await prisma.sensorReading.count({ where: { sensorId: res.body.sensor.id } });
    expect(n).toBe(288);
  });

  it('serves raw and time-bucketed readings', async () => {
    const sensor = (await s.c.get(`/api/environments/${envId}/sensors`)).body.sensors[0];
    const raw = await s.c.get(`/api/sensors/${sensor.id}/readings?limit=50`);
    expect(raw.body.readings).toHaveLength(50);
    const ts = raw.body.readings.map((r: { ts: string }) => Date.parse(r.ts));
    expect([...ts].sort((a, b) => a - b)).toEqual(ts);
    const hourly = await s.c.get(`/api/sensors/${sensor.id}/readings?bucket=3600`);
    expect(hourly.body.series.length).toBeGreaterThanOrEqual(24);
    expect(hourly.body.series.length).toBeLessThanOrEqual(25);
    for (const b of hourly.body.series) expect(b.min).toBeLessThanOrEqual(b.avg);
  });

  it('the simulator generates new readings for due simulated sensors', async () => {
    const sensor = (await s.c.get(`/api/environments/${envId}/sensors`)).body.sensors[0];
    const before = await prisma.sensorReading.count({ where: { sensorId: sensor.id } });
    await sensorTick(new Date(Date.now() + 60_000));
    const after = await prisma.sensorReading.count({ where: { sensorId: sensor.id } });
    // either a reading was produced or the sensor dropped out (both are simulated behaviours)
    const s2 = await prisma.sensor.findUniqueOrThrow({ where: { id: sensor.id } });
    expect(after === before + 1 || s2.status === 'OFFLINE').toBe(true);
  });

  it('external sensors ingest via per-sensor API key, raising threshold alerts', async () => {
    const res = await s.c.post(`/api/environments/${envId}/sensors`, {
      name: 'Gateway PM2.5',
      type: 'AIR_QUALITY',
      source: 'EXTERNAL',
      thresholdHigh: 25,
      intervalSeconds: 30,
    });
    expect(res.status).toBe(201);
    const key: string = res.body.apiKey;
    expect(key).toMatch(/^dtk_/);
    expect(res.body.sensor.status).toBe('OFFLINE');
    const db = await prisma.sensor.findUniqueOrThrow({ where: { id: res.body.sensor.id } });
    expect(db.apiKeyHash).not.toContain(key);

    const unauth = await request(app()).post('/api/ingest/readings').send({ readings: [{ value: 1 }] });
    expect(unauth.status).toBe(401);
    const wrong = await request(app()).post('/api/ingest/readings').set('X-Sensor-Key', 'dtk_wrong').send({ readings: [{ value: 1 }] });
    expect(wrong.status).toBe(401);

    const ok = await request(app()).post('/api/ingest/readings').set('X-Sensor-Key', key).send({ readings: [{ value: 12 }, { value: 28 }] });
    expect(ok.status).toBe(202);
    const sensor = await prisma.sensor.findUniqueOrThrow({ where: { id: res.body.sensor.id } });
    expect(sensor.status).toBe('ONLINE');
    expect(sensor.lastValue).toBe(28);
    const alerts = (await s.c.get(`/api/environments/${envId}/alerts?open=true`)).body.alerts;
    expect(alerts.some((a: { severity: string; sensorId: string }) => a.severity === 'WARNING' && a.sensorId === sensor.id)).toBe(true);
    // way above threshold → CRITICAL; repeated WARNINGs are de-duplicated
    await request(app()).post('/api/ingest/readings').set('X-Sensor-Key', key).send({ readings: [{ value: 27 }] });
    await request(app()).post('/api/ingest/readings').set('X-Sensor-Key', key).send({ readings: [{ value: 90 }] });
    const after = (await s.c.get(`/api/environments/${envId}/alerts?open=true`)).body.alerts.filter((a: { sensorId: string }) => a.sensorId === sensor.id);
    expect(after.filter((a: { severity: string }) => a.severity === 'WARNING')).toHaveLength(1);
    expect(after.filter((a: { severity: string }) => a.severity === 'CRITICAL')).toHaveLength(1);
    expect(await prisma.sensorReading.count({ where: { sensorId: sensor.id, flagged: true } })).toBe(3);
  });

  it('validates ingestion payloads and timestamps', async () => {
    const res = await s.c.post(`/api/environments/${envId}/sensors`, { name: 'Ext2', type: 'NOISE', source: 'EXTERNAL' });
    const key = res.body.apiKey;
    expect((await request(app()).post('/api/ingest/readings').set('X-Sensor-Key', key).send({ readings: [{ value: 'loud' }] })).status).toBe(400);
    expect((await request(app()).post('/api/ingest/readings').set('X-Sensor-Key', key).send({ readings: [{ value: 1, ts: '2099-01-01T00:00:00Z' }] })).status).toBe(400);
  });

  it('key rotation invalidates the old key', async () => {
    const res = await s.c.post(`/api/environments/${envId}/sensors`, { name: 'Ext3', type: 'ENERGY', source: 'EXTERNAL' });
    const old = res.body.apiKey;
    const rot = await s.c.post(`/api/sensors/${res.body.sensor.id}/rotate-key`);
    expect(rot.body.apiKey).not.toBe(old);
    expect((await request(app()).post('/api/ingest/readings').set('X-Sensor-Key', old).send({ readings: [{ value: 1 }] })).status).toBe(401);
    expect((await request(app()).post('/api/ingest/readings').set('X-Sensor-Key', rot.body.apiKey).send({ readings: [{ value: 1 }] })).status).toBe(202);
  });

  it('watchdog marks silent external sensors offline with an alert (even with synthetic generation off)', async () => {
    const ext = await prisma.sensor.findFirstOrThrow({ where: { name: 'Gateway PM2.5' } });
    const simCountBefore = await prisma.sensorReading.count({ where: { sensor: { source: 'SIMULATED' } } });
    await sensorTick(new Date(Date.now() + 10 * 60_000), { simulate: false });
    expect(await prisma.sensorReading.count({ where: { sensor: { source: 'SIMULATED' } } })).toBe(simCountBefore);
    const after = await prisma.sensor.findUniqueOrThrow({ where: { id: ext.id } });
    expect(after.status).toBe('OFFLINE');
    expect(await prisma.alert.count({ where: { sensorId: ext.id, message: { contains: 'went offline' } } })).toBe(1);
  });

  it('acknowledges alerts', async () => {
    const open = (await s.c.get(`/api/environments/${envId}/alerts?open=true`)).body.alerts;
    expect(open.length).toBeGreaterThan(0);
    const ack = await s.c.post(`/api/alerts/${open[0].id}/ack`);
    expect(ack.body.alert.acknowledgedAt).toBeTruthy();
    const all = await s.c.post(`/api/environments/${envId}/alerts/ack-all`);
    expect(all.body.acknowledged).toBe(open.length - 1);
    expect((await s.c.get(`/api/environments/${envId}/alerts?open=true`)).body.alerts).toHaveLength(0);
  });

  it('rejects inconsistent thresholds', async () => {
    const r = await s.c.post(`/api/environments/${envId}/sensors`, { name: 'x', type: 'HUMIDITY', thresholdLow: 80, thresholdHigh: 20 });
    expect(r.status).toBe(400);
    const sensor = (await s.c.get(`/api/environments/${envId}/sensors`)).body.sensors[0];
    expect((await s.c.patch(`/api/sensors/${sensor.id}`, { thresholdLow: 50, thresholdHigh: 10 })).status).toBe(400);
  });
});
