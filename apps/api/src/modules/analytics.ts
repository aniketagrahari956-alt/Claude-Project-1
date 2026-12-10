import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db';
import { param } from '../lib/util';
import { activeRunCount } from '../services/simManager';
import { authorizeProject, readableProjectsWhere } from './access';

export const analyticsRouter = Router();

/** Cross-project overview for the main dashboard (only readable projects are counted). */
analyticsRouter.get('/overview', async (req, res) => {
  const projectWhere = { ...readableProjectsWhere(req.user!), archived: false };
  const projects = await prisma.project.findMany({ where: projectWhere, select: { id: true } });
  const projectIds = projects.map((p) => p.id);
  const envWhere = { projectId: { in: projectIds } };
  const [environments, objectsByType, sensorsByStatus, openAlerts, runsByStatus, recentAlerts, recentRuns] = await Promise.all([
    prisma.environment.count({ where: envWhere }),
    prisma.sceneObject.groupBy({ by: ['type'], where: { environment: envWhere }, _count: true }),
    prisma.sensor.groupBy({ by: ['status'], where: { environment: envWhere }, _count: true }),
    prisma.alert.groupBy({ by: ['severity'], where: { environment: envWhere, acknowledgedAt: null }, _count: true }),
    prisma.simulationRun.groupBy({ by: ['status'], where: { config: { environment: envWhere } }, _count: true }),
    prisma.alert.findMany({
      where: { environment: envWhere },
      orderBy: { createdAt: 'desc' },
      take: 8,
      include: { environment: { select: { id: true, name: true, projectId: true } } },
    }),
    prisma.simulationRun.findMany({
      where: { config: { environment: envWhere } },
      orderBy: { startedAt: 'desc' },
      take: 6,
      omit: { params: true },
      include: { config: { select: { name: true, kind: true, environmentId: true, environment: { select: { projectId: true, name: true } } } } },
    }),
  ]);
  // readings ingested per hour over the last 24 h
  const ids = projectIds.length ? projectIds : ['__none__'];
  const throughput = await prisma.$queryRaw<{ t: Date; n: bigint }[]>`
    SELECT date_trunc('hour', r.ts) AS t, count(*) AS n
    FROM "SensorReading" r
    JOIN "Sensor" s ON s.id = r."sensorId"
    JOIN "Environment" e ON e.id = s."environmentId"
    WHERE e."projectId" = ANY(${ids}) AND r.ts > now() - interval '24 hours'
    GROUP BY 1 ORDER BY 1`;
  res.json({
    projects: projectIds.length,
    environments,
    objects: Object.fromEntries(objectsByType.map((o) => [o.type, o._count])),
    sensors: Object.fromEntries(sensorsByStatus.map((s) => [s.status, s._count])),
    openAlerts: Object.fromEntries(openAlerts.map((a) => [a.severity, a._count])),
    simulationRuns: Object.fromEntries(runsByStatus.map((r) => [r.status, r._count])),
    activeSimulationsOnServer: activeRunCount(),
    readingsPerHour: throughput.map((r) => ({ t: r.t, n: Number(r.n) })),
    recentAlerts,
    recentRuns,
  });
});

async function projectAnalytics(projectId: string, hours: number) {
  const since = new Date(Date.now() - hours * 3600_000);
  const envs = await prisma.environment.findMany({
    where: { projectId },
    select: { id: true, name: true, _count: { select: { objects: true, sensors: true, layers: true } } },
  });
  const envIds = envs.map((e) => e.id);
  const ids = envIds.length ? envIds : ['__none__'];
  const [objectsByType, buildingStats, sensors, alertsBySeverity, runs] = await Promise.all([
    prisma.sceneObject.groupBy({ by: ['type'], where: { environmentId: { in: envIds } }, _count: true }),
    prisma.building.aggregate({
      where: { object: { environmentId: { in: envIds } } },
      _sum: { floors: true, occupancyCapacity: true },
      _avg: { height: true },
      _max: { height: true },
      _count: true,
    }),
    prisma.sensor.findMany({
      where: { environmentId: { in: envIds } },
      select: { id: true, name: true, type: true, unit: true, status: true, source: true, lastValue: true, lastSeenAt: true, environmentId: true },
    }),
    prisma.alert.groupBy({ by: ['severity'], where: { environmentId: { in: envIds }, createdAt: { gte: since } }, _count: true }),
    prisma.simulationRun.findMany({
      where: { config: { environmentId: { in: envIds } } },
      orderBy: { startedAt: 'desc' },
      take: 20,
      omit: { params: true },
      include: { config: { select: { name: true, kind: true } } },
    }),
  ]);
  // environmental metric statistics by sensor type
  const stats = await prisma.$queryRaw<{ type: string; unit: string; avg: number; min: number; max: number; n: bigint; flagged: bigint }[]>`
    SELECT s.type::text AS type, s.unit, avg(r.value)::float8 AS avg, min(r.value)::float8 AS min, max(r.value)::float8 AS max,
           count(*) AS n, count(*) FILTER (WHERE r.flagged) AS flagged
    FROM "SensorReading" r JOIN "Sensor" s ON s.id = r."sensorId"
    WHERE s."environmentId" = ANY(${ids}) AND r.ts >= ${since}
    GROUP BY s.type, s.unit ORDER BY s.type`;
  // hourly trend per sensor type
  const trends = await prisma.$queryRaw<{ type: string; t: Date; avg: number }[]>`
    SELECT s.type::text AS type, date_trunc('hour', r.ts) AS t, avg(r.value)::float8 AS avg
    FROM "SensorReading" r JOIN "Sensor" s ON s.id = r."sensorId"
    WHERE s."environmentId" = ANY(${ids}) AND r.ts >= ${since}
    GROUP BY 1, 2 ORDER BY 1, 2`;
  const trendByType: Record<string, { t: Date; avg: number }[]> = {};
  for (const r of trends) (trendByType[r.type] ??= []).push({ t: r.t, avg: Math.round(r.avg * 100) / 100 });
  const uptime = sensors.length ? sensors.filter((s) => s.status === 'ONLINE').length / sensors.length : null;
  return {
    generatedAt: new Date().toISOString(),
    windowHours: hours,
    environments: envs.map((e) => ({ id: e.id, name: e.name, ...e._count })),
    objects: Object.fromEntries(objectsByType.map((o) => [o.type, o._count])),
    buildings: {
      count: buildingStats._count,
      totalFloors: buildingStats._sum.floors ?? 0,
      avgHeight: buildingStats._avg.height ? Math.round(buildingStats._avg.height * 10) / 10 : 0,
      maxHeight: buildingStats._max.height ?? 0,
      occupancyCapacity: buildingStats._sum.occupancyCapacity ?? 0,
    },
    sensors: {
      total: sensors.length,
      onlineRatio: uptime,
      bySource: countBy(sensors, (s) => s.source),
      byStatus: countBy(sensors, (s) => s.status),
      list: sensors,
    },
    environmentalMetrics: stats.map((s) => ({
      type: s.type,
      unit: s.unit,
      avg: Math.round(s.avg * 100) / 100,
      min: s.min,
      max: s.max,
      readings: Number(s.n),
      flagged: Number(s.flagged),
    })),
    trends: trendByType,
    alerts: Object.fromEntries(alertsBySeverity.map((a) => [a.severity, a._count])),
    simulations: runs.map((r) => ({
      id: r.id,
      name: r.config.name,
      kind: r.config.kind,
      status: r.status,
      startedAt: r.startedAt,
      simTimeSeconds: r.simTimeSeconds,
      summary: r.summary,
    })),
  };
}

function countBy<T>(arr: T[], f: (x: T) => string) {
  const m: Record<string, number> = {};
  for (const x of arr) m[f(x)] = (m[f(x)] ?? 0) + 1;
  return m;
}

const PROVENANCE =
  'Readings from sensors with source=SIMULATED are synthetic and generated by the platform; simulation results are outputs of uncalibrated models. Only source=EXTERNAL sensors carry device data.';

const windowQuery = z.object({ hours: z.coerce.number().int().min(1).max(24 * 90).default(24) });

analyticsRouter.get('/projects/:projectId', async (req, res) => {
  const projectId = param(req.params.projectId);
  await authorizeProject(req, projectId, 'project:read');
  const { hours } = windowQuery.parse(req.query);
  res.json(await projectAnalytics(projectId, hours));
});

/** Exportable report (JSON or CSV). */
analyticsRouter.get('/projects/:projectId/report', async (req, res) => {
  const projectId = param(req.params.projectId);
  await authorizeProject(req, projectId, 'project:read');
  const { hours } = windowQuery.parse(req.query);
  const format = req.query.format === 'csv' ? 'csv' : 'json';
  const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId }, select: { name: true, kind: true, latitude: true, longitude: true } });
  const a = await projectAnalytics(projectId, hours);
  const filename = `report-${project.name.replace(/[^a-zA-Z0-9]+/g, '-').slice(0, 40)}-${new Date().toISOString().slice(0, 10)}`;
  if (format === 'json') {
    res.setHeader('Content-Disposition', `attachment; filename="${filename}.json"`);
    res.json({ project, ...a, notes: { dataProvenance: PROVENANCE } });
    return;
  }
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? '' : String(v);
    // neutralise spreadsheet formula injection
    const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const lines: string[] = [];
  lines.push('section,key,value');
  lines.push(`notes,dataProvenance,${esc(PROVENANCE)}`);
  lines.push(`project,name,${esc(project.name)}`, `project,kind,${project.kind}`, `project,generatedAt,${a.generatedAt}`, `project,windowHours,${hours}`);
  for (const [k, v] of Object.entries(a.objects)) lines.push(`objects,${k},${v}`);
  for (const [k, v] of Object.entries(a.buildings)) lines.push(`buildings,${k},${v}`);
  lines.push(`sensors,total,${a.sensors.total}`, `sensors,onlineRatio,${a.sensors.onlineRatio ?? ''}`);
  for (const [k, v] of Object.entries(a.alerts)) lines.push(`alerts,${k},${v}`);
  lines.push('', 'metric,unit,avg,min,max,readings,flagged');
  for (const m of a.environmentalMetrics) lines.push([m.type, esc(m.unit), m.avg, m.min, m.max, m.readings, m.flagged].join(','));
  lines.push('', 'sensor,type,source,status,lastValue,lastSeenAt');
  for (const s of a.sensors.list) lines.push([esc(s.name), s.type, s.source, s.status, s.lastValue ?? '', s.lastSeenAt?.toISOString() ?? ''].join(','));
  lines.push('', 'simulation,kind,status,startedAt,simTimeSeconds');
  for (const r of a.simulations) lines.push([esc(r.name), r.kind, r.status, r.startedAt.toISOString(), r.simTimeSeconds].join(','));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}.csv"`);
  res.send(lines.join('\n'));
});
