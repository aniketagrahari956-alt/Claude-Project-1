import { Router } from 'express';
import type { Prisma } from '@prisma/client';
import {
  SENSOR_UNITS,
  createSensorSchema,
  ingestReadingsSchema,
  paginationSchema,
  readingsQuerySchema,
  updateSensorSchema,
} from '@dt/shared';
import { defaultSensorProfile, initialSignalState, nextSensorValue } from '@dt/sim';
import { prisma } from '../db';
import { audit } from '../lib/audit';
import { randomToken, sha256 } from '../lib/crypto';
import { badRequest, unauthorized } from '../lib/errors';
import { param } from '../lib/util';
import { ingestLimiter } from '../middleware/security';
import { authorizeAlert, authorizeEnvironment, authorizeSensor } from './access';
import { alertToDTO, recordReadings } from './monitoring';

export const sensorsRouter = Router();
export const ingestRouter = Router();

type SensorRow = Prisma.SensorGetPayload<object>;

export function sensorDTO(s: SensorRow) {
  const { apiKeyHash, config, ...rest } = s;
  const cfg = { ...(config as Record<string, unknown>) };
  delete cfg._state;
  delete cfg._offlineUntil;
  return { ...rest, position: [s.posX, s.posY, s.posZ], config: cfg, hasApiKey: !!apiKeyHash };
}

sensorsRouter.get('/environments/:envId/sensors', async (req, res) => {
  const { env } = await authorizeEnvironment(req, param(req.params.envId), 'project:read');
  const sensors = await prisma.sensor.findMany({ where: { environmentId: env.id }, orderBy: { createdAt: 'asc' } });
  res.json({ sensors: sensors.map(sensorDTO) });
});

sensorsRouter.post('/environments/:envId/sensors', async (req, res) => {
  const { env, access } = await authorizeEnvironment(req, param(req.params.envId), 'sensor:write');
  const input = createSensorSchema.parse(req.body);
  if (input.thresholdLow != null && input.thresholdHigh != null && input.thresholdLow > input.thresholdHigh) {
    throw badRequest('thresholdLow must be <= thresholdHigh');
  }
  if (input.objectId) {
    const o = await prisma.sceneObject.findFirst({ where: { id: input.objectId, environmentId: env.id } });
    if (!o) throw badRequest('Attached object does not exist in this environment');
  }
  const apiKey = input.source === 'EXTERNAL' ? `dtk_${randomToken(32)}` : null;
  const sensor = await prisma.sensor.create({
    data: {
      environmentId: env.id,
      objectId: input.objectId ?? null,
      name: input.name,
      type: input.type,
      unit: SENSOR_UNITS[input.type],
      source: input.source,
      status: input.source === 'EXTERNAL' ? 'OFFLINE' : 'ONLINE',
      posX: input.position[0],
      posY: input.position[1],
      posZ: input.position[2],
      intervalSeconds: input.intervalSeconds,
      thresholdLow: input.thresholdLow ?? null,
      thresholdHigh: input.thresholdHigh ?? null,
      config: input.config as Prisma.InputJsonValue,
      apiKeyHash: apiKey ? sha256(apiKey) : null,
    },
  });
  // Simulated sensors get 24 h of generated history so trends are visible immediately.
  if (sensor.source === 'SIMULATED') await backfillSimulated(sensor, env.originLon, 24 * 3600, 300);
  await audit(req, { action: 'sensor.create', entityType: 'Sensor', entityId: sensor.id, projectId: access.projectId, metadata: { type: sensor.type, source: sensor.source } });
  res.status(201).json({ sensor: sensorDTO(sensor), apiKey });
});

export async function backfillSimulated(sensor: SensorRow, longitude: number, spanS: number, stepS: number) {
  let state = initialSignalState(hashSeed(sensor.id));
  const cfg = sensor.config as Record<string, unknown>;
  const now = Date.now();
  const rows: { sensorId: string; ts: Date; value: number; flagged: boolean }[] = [];
  for (let t = now - spanS * 1000; t < now; t += stepS * 1000) {
    const r = nextSensorValue(sensor.type, { ...cfg, faultProbability: 0 }, state, new Date(t), longitude);
    state = r.state;
    rows.push({ sensorId: sensor.id, ts: new Date(t), value: r.value, flagged: false });
  }
  await prisma.sensorReading.createMany({ data: rows });
  await prisma.sensor.update({
    where: { id: sensor.id },
    data: { lastValue: rows.at(-1)?.value, lastSeenAt: rows.at(-1)?.ts, config: { ...cfg, _state: { ...state } } as Prisma.InputJsonValue },
  });
}

export function hashSeed(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

sensorsRouter.get('/sensors/:id', async (req, res) => {
  const { entity } = await authorizeSensor(req, param(req.params.id), 'project:read');
  const profile = defaultSensorProfile(entity.type);
  res.json({ sensor: sensorDTO(entity), defaults: profile });
});

sensorsRouter.patch('/sensors/:id', async (req, res) => {
  const { entity, env, access } = await authorizeSensor(req, param(req.params.id), 'sensor:write');
  const input = updateSensorSchema.parse(req.body);
  if (input.objectId) {
    const o = await prisma.sceneObject.findFirst({ where: { id: input.objectId, environmentId: env.id } });
    if (!o) throw badRequest('Attached object does not exist in this environment');
  }
  const lo = input.thresholdLow !== undefined ? input.thresholdLow : entity.thresholdLow;
  const hi = input.thresholdHigh !== undefined ? input.thresholdHigh : entity.thresholdHigh;
  if (lo !== null && hi !== null && lo !== undefined && hi !== undefined && lo > hi) throw badRequest('thresholdLow must be <= thresholdHigh');
  const prevCfg = entity.config as Record<string, unknown>;
  const sensor = await prisma.sensor.update({
    where: { id: entity.id },
    data: {
      name: input.name,
      objectId: input.objectId,
      status: input.status,
      intervalSeconds: input.intervalSeconds,
      thresholdLow: input.thresholdLow,
      thresholdHigh: input.thresholdHigh,
      ...(input.position ? { posX: input.position[0], posY: input.position[1], posZ: input.position[2] } : {}),
      ...(input.config ? { config: { ...prevCfg, ...input.config } as Prisma.InputJsonValue } : {}),
    },
  });
  await audit(req, { action: 'sensor.update', entityType: 'Sensor', entityId: sensor.id, projectId: access.projectId, metadata: { fields: Object.keys(input) } });
  res.json({ sensor: sensorDTO(sensor) });
});

sensorsRouter.delete('/sensors/:id', async (req, res) => {
  const { entity, access } = await authorizeSensor(req, param(req.params.id), 'sensor:write');
  await prisma.sensor.delete({ where: { id: entity.id } });
  await audit(req, { action: 'sensor.delete', entityType: 'Sensor', entityId: entity.id, projectId: access.projectId });
  res.status(204).end();
});

sensorsRouter.post('/sensors/:id/rotate-key', async (req, res) => {
  const { entity, access } = await authorizeSensor(req, param(req.params.id), 'sensor:write');
  if (entity.source !== 'EXTERNAL') throw badRequest('Only external sensors have ingestion keys');
  const apiKey = `dtk_${randomToken(32)}`;
  await prisma.sensor.update({ where: { id: entity.id }, data: { apiKeyHash: sha256(apiKey) } });
  await audit(req, { action: 'sensor.rotate_key', entityType: 'Sensor', entityId: entity.id, projectId: access.projectId });
  res.json({ apiKey });
});

/** Raw or time-bucketed (avg/min/max) readings. */
sensorsRouter.get('/sensors/:id/readings', async (req, res) => {
  const { entity } = await authorizeSensor(req, param(req.params.id), 'project:read');
  const q = readingsQuerySchema.parse(req.query);
  const to = q.to ?? new Date();
  const from = q.from ?? new Date(to.getTime() - 24 * 3600 * 1000);
  if (from > to) throw badRequest('from must be before to');
  if (q.bucket > 0) {
    const rows = await prisma.$queryRaw<{ t: Date; avg: number; min: number; max: number; n: bigint }[]>`
      SELECT date_bin(make_interval(secs => ${q.bucket}), ts, TIMESTAMPTZ '2000-01-01') AS t,
             avg(value)::float8 AS avg, min(value)::float8 AS min, max(value)::float8 AS max, count(*) AS n
      FROM "SensorReading"
      WHERE "sensorId" = ${entity.id} AND ts >= ${from} AND ts <= ${to}
      GROUP BY 1 ORDER BY 1 LIMIT ${q.limit}`;
    res.json({ bucket: q.bucket, series: rows.map((r) => ({ ts: r.t, avg: round(r.avg), min: round(r.min), max: round(r.max), n: Number(r.n) })) });
    return;
  }
  const readings = await prisma.sensorReading.findMany({
    where: { sensorId: entity.id, ts: { gte: from, lte: to } },
    orderBy: { ts: 'desc' },
    take: q.limit,
    select: { ts: true, value: true, flagged: true },
  });
  res.json({ bucket: 0, readings: readings.reverse() });
});

sensorsRouter.get('/environments/:envId/alerts', async (req, res) => {
  const { env } = await authorizeEnvironment(req, param(req.params.envId), 'project:read');
  const { limit, offset } = paginationSchema.parse(req.query);
  const open = req.query.open === 'true';
  const alerts = await prisma.alert.findMany({
    where: { environmentId: env.id, ...(open ? { acknowledgedAt: null } : {}) },
    orderBy: { createdAt: 'desc' },
    take: limit,
    skip: offset,
    include: { sensor: { select: { name: true, type: true } }, acknowledgedBy: { select: { name: true } } },
  });
  res.json({ alerts: alerts.map((a) => ({ ...alertToDTO(a), sensor: a.sensor, acknowledgedBy: a.acknowledgedBy?.name ?? null })) });
});

sensorsRouter.post('/alerts/:id/ack', async (req, res) => {
  const { entity, access } = await authorizeAlert(req, param(req.params.id), 'alert:acknowledge');
  const alert = await prisma.alert.update({
    where: { id: entity.id },
    data: { acknowledgedAt: entity.acknowledgedAt ?? new Date(), acknowledgedById: entity.acknowledgedById ?? req.user!.id },
  });
  await audit(req, { action: 'alert.ack', entityType: 'Alert', entityId: alert.id, projectId: access.projectId });
  res.json({ alert: alertToDTO(alert) });
});

sensorsRouter.post('/environments/:envId/alerts/ack-all', async (req, res) => {
  const { env, access } = await authorizeEnvironment(req, param(req.params.envId), 'alert:acknowledge');
  const r = await prisma.alert.updateMany({
    where: { environmentId: env.id, acknowledgedAt: null },
    data: { acknowledgedAt: new Date(), acknowledgedById: req.user!.id },
  });
  await audit(req, { action: 'alert.ack_all', entityType: 'Environment', entityId: env.id, projectId: access.projectId, metadata: { count: r.count } });
  res.json({ acknowledged: r.count });
});

/**
 * Device ingestion — the integration point for real IoT hardware / gateways.
 * Auth: `X-Sensor-Key: dtk_...` (per-sensor key, stored hashed).
 */
ingestRouter.post('/readings', ingestLimiter, async (req, res) => {
  const key = req.headers['x-sensor-key'];
  if (typeof key !== 'string' || !key.startsWith('dtk_') || key.length > 100) throw unauthorized('Missing or invalid X-Sensor-Key');
  const sensor = await prisma.sensor.findUnique({ where: { apiKeyHash: sha256(key) } });
  if (!sensor || sensor.source !== 'EXTERNAL') throw unauthorized('Unknown sensor key');
  const input = ingestReadingsSchema.parse(req.body);
  const now = Date.now();
  const readings = input.readings.map((r) => ({ value: r.value, ts: r.ts ?? new Date() }));
  // reject timestamps from the future (clock skew > 5 min) or older than 7 days
  for (const r of readings) {
    if (r.ts.getTime() > now + 5 * 60_000 || r.ts.getTime() < now - 7 * 86400_000) throw badRequest('Reading timestamp out of accepted range');
  }
  await recordReadings(sensor, readings);
  res.status(202).json({ accepted: readings.length });
});

const round = (n: number) => Math.round(n * 1000) / 1000;
