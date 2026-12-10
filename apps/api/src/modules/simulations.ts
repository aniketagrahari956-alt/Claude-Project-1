import { Router } from 'express';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import {
  createSimulationConfigSchema,
  simulationControlSchema,
  simulationParamsSchema,
  updateSimulationConfigSchema,
} from '@dt/shared';
import { buildRoadNetwork } from '@dt/sim';
import { prisma } from '../db';
import { audit } from '../lib/audit';
import { param } from '../lib/util';
import { controlRun, getLiveFrame, getLiveState, startRun } from '../services/simManager';
import { buildSimWorld } from '../services/simWorld';
import { authorizeEnvironment, authorizeRun, authorizeSimConfig } from './access';

export const simulationsRouter = Router();

simulationsRouter.get('/environments/:envId/simulations', async (req, res) => {
  const { env } = await authorizeEnvironment(req, param(req.params.envId), 'project:read');
  const configs = await prisma.simulationConfig.findMany({
    where: { environmentId: env.id },
    include: {
      runs: { orderBy: { startedAt: 'desc' }, take: 1, omit: { params: true } },
      _count: { select: { runs: true } },
    },
    orderBy: { createdAt: 'asc' },
  });
  res.json({ simulations: configs.map(({ runs, ...c }) => ({ ...c, latestRun: runs[0] ?? null })) });
});

simulationsRouter.post('/environments/:envId/simulations', async (req, res) => {
  const { env, access } = await authorizeEnvironment(req, param(req.params.envId), 'simulation:configure');
  const input = createSimulationConfigSchema.parse(req.body);
  const cfg = await prisma.simulationConfig.create({
    data: { environmentId: env.id, name: input.name, kind: input.kind, params: input.params as unknown as Prisma.InputJsonValue, createdById: req.user!.id },
  });
  await audit(req, { action: 'simulation.create', entityType: 'SimulationConfig', entityId: cfg.id, projectId: access.projectId });
  res.status(201).json({ simulation: cfg });
});

/** Inspect the road network / obstacles the simulation would use (validation aid for the UI). */
simulationsRouter.get('/environments/:envId/simulation-world', async (req, res) => {
  const { env } = await authorizeEnvironment(req, param(req.params.envId), 'project:read');
  const world = await buildSimWorld(env.id);
  const net = buildRoadNetwork(world.roads);
  const junctions = net.nodes.filter((n) => new Set([...n.out.map((e) => net.edges[e]!.to), ...n.in.map((e) => net.edges[e]!.from)]).size > 2).length;
  res.json({
    roads: world.roads.length,
    obstacles: world.obstacles.length,
    zones: world.zones.length,
    movers: world.movers.length,
    network: {
      nodes: net.nodes.map((n) => ({ x: n.x, z: n.z, degree: n.out.length + n.in.length })),
      edges: net.edges.length,
      junctions,
      totalLengthKm: Math.round(net.edges.reduce((s, e) => s + e.length, 0) / 10) / 100,
    },
  });
});

simulationsRouter.get('/simulations/:id', async (req, res) => {
  const { entity } = await authorizeSimConfig(req, param(req.params.id), 'project:read');
  res.json({ simulation: entity });
});

simulationsRouter.patch('/simulations/:id', async (req, res) => {
  const { entity, access } = await authorizeSimConfig(req, param(req.params.id), 'simulation:configure');
  const input = updateSimulationConfigSchema.parse(req.body);
  // merge param patches onto the stored params, then re-validate the whole object
  const params = input.params
    ? simulationParamsSchema.parse(deepMerge(entity.params as Record<string, unknown>, req.body.params ?? {}))
    : undefined;
  const cfg = await prisma.simulationConfig.update({
    where: { id: entity.id },
    data: { name: input.name, kind: input.kind, params: params as unknown as Prisma.InputJsonValue | undefined },
  });
  await audit(req, { action: 'simulation.update', entityType: 'SimulationConfig', entityId: cfg.id, projectId: access.projectId });
  res.json({ simulation: cfg });
});

simulationsRouter.delete('/simulations/:id', async (req, res) => {
  const { entity, access } = await authorizeSimConfig(req, param(req.params.id), 'simulation:configure');
  const active = await prisma.simulationRun.count({ where: { configId: entity.id, status: { in: ['RUNNING', 'PAUSED'] } } });
  if (active) {
    res.status(409).json({ error: { code: 'active_runs', message: 'Stop active runs before deleting this simulation' } });
    return;
  }
  await prisma.simulationConfig.delete({ where: { id: entity.id } });
  await audit(req, { action: 'simulation.delete', entityType: 'SimulationConfig', entityId: entity.id, projectId: access.projectId });
  res.status(204).end();
});

simulationsRouter.post('/simulations/:id/runs', async (req, res) => {
  const { entity, access } = await authorizeSimConfig(req, param(req.params.id), 'simulation:run');
  const result = await startRun(entity.id, req.user!.id);
  await audit(req, { action: 'simulation.run_start', entityType: 'SimulationRun', entityId: result.run.id, projectId: access.projectId });
  res.status(201).json(result);
});

simulationsRouter.get('/simulations/:id/runs', async (req, res) => {
  const { entity } = await authorizeSimConfig(req, param(req.params.id), 'project:read');
  const runs = await prisma.simulationRun.findMany({
    where: { configId: entity.id },
    orderBy: { startedAt: 'desc' },
    take: 50,
    omit: { params: true },
    include: { startedBy: { select: { name: true } } },
  });
  res.json({ runs });
});

simulationsRouter.get('/runs/:id', async (req, res) => {
  const { run } = await authorizeRun(req, param(req.params.id), 'project:read');
  res.json({ run, live: getLiveState(run.id) });
});

simulationsRouter.get('/runs/:id/frame', async (req, res) => {
  const { run } = await authorizeRun(req, param(req.params.id), 'project:read');
  res.json({ frame: getLiveFrame(run.id) });
});

simulationsRouter.post('/runs/:id/control', async (req, res) => {
  const { run, access } = await authorizeRun(req, param(req.params.id), 'simulation:run');
  const input = simulationControlSchema.parse(req.body);
  const result = await controlRun(run.id, input.action, input.timeScale);
  await audit(req, { action: `simulation.run_${input.action}`, entityType: 'SimulationRun', entityId: run.id, projectId: access.projectId });
  res.json(result);
});

const metricsQuery = z.object({
  keys: z.string().max(1000).optional(),
  maxPoints: z.coerce.number().int().min(10).max(5000).default(600),
});

simulationsRouter.get('/runs/:id/metrics', async (req, res) => {
  const { run } = await authorizeRun(req, param(req.params.id), 'project:read');
  const q = metricsQuery.parse(req.query);
  const keys = q.keys?.split(',').map((k) => k.trim()).filter(Boolean).slice(0, 30);
  const rows = await prisma.simulationMetric.findMany({
    where: { runId: run.id, ...(keys?.length ? { key: { in: keys } } : {}) },
    orderBy: [{ key: 'asc' }, { simTime: 'asc' }],
    select: { key: true, simTime: true, value: true },
  });
  const series: Record<string, [number, number][]> = {};
  for (const r of rows) (series[r.key] ??= []).push([r.simTime, r.value]);
  // uniform decimation to maxPoints per series
  for (const k of Object.keys(series)) {
    const s = series[k]!;
    if (s.length > q.maxPoints) {
      const step = s.length / q.maxPoints;
      series[k] = Array.from({ length: q.maxPoints }, (_, i) => s[Math.floor(i * step)]!);
    }
  }
  res.json({ series });
});

simulationsRouter.get('/runs/:id/export', async (req, res) => {
  const { run } = await authorizeRun(req, param(req.params.id), 'project:read');
  const rows = await prisma.simulationMetric.findMany({
    where: { runId: run.id },
    orderBy: [{ simTime: 'asc' }, { key: 'asc' }],
    select: { key: true, simTime: true, value: true },
  });
  const keys = [...new Set(rows.map((r) => r.key))].sort();
  const byTime = new Map<number, Record<string, number>>();
  for (const r of rows) {
    const t = Math.round(r.simTime * 10) / 10;
    (byTime.get(t) ?? byTime.set(t, {}).get(t)!)[r.key] = r.value;
  }
  const lines = [['simTime', ...keys].join(',')];
  for (const [t, vals] of byTime) lines.push([t, ...keys.map((k) => vals[k] ?? '')].join(','));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="simulation-${run.id}.csv"`);
  res.send(lines.join('\n'));
});

function deepMerge(a: Record<string, unknown>, b: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...a };
  for (const [k, v] of Object.entries(b)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    out[k] = v && typeof v === 'object' && !Array.isArray(v) && a[k] && typeof a[k] === 'object' ? deepMerge(a[k] as Record<string, unknown>, v as Record<string, unknown>) : v;
  }
  return out;
}
