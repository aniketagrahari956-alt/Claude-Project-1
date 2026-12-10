/**
 * In-process simulation run manager. Each active run owns a Simulation
 * instance advanced on a timer; frames are published over WebSocket and
 * metrics are persisted as a time series.
 *
 * Scaling note: runs live in the memory of one API instance. For horizontal
 * scaling, move runners to dedicated worker processes (see roadmap).
 */
import type { Prisma, SimulationKind } from '@prisma/client';
import { simulationParamsSchema, type SimFrameDTO } from '@dt/shared';
import { Simulation } from '@dt/sim';
import { config } from '../config';
import { prisma } from '../db';
import { HttpError } from '../lib/errors';
import { logger } from '../logger';
import { hub } from '../realtime/hub';
import { buildSimWorld } from './simWorld';

const TICK_MS = 100;
const FRAME_EVERY_MS = 200;
const GRID_EVERY_MS = 1000;
const FLUSH_EVERY_MS = 2000;
/** cap CPU per tick: at most this many integration steps per 100 ms tick */
const MAX_STEPS_PER_TICK = 400;

interface Runner {
  runId: string;
  sim: Simulation;
  timeScale: number;
  paused: boolean;
  timer: NodeJS.Timeout;
  lastFrameAt: number;
  lastGridAt: number;
  lastFlushAt: number;
  nextMetricAt: number;
  metricInterval: number;
  pending: { runId: string; simTime: number; key: string; value: number }[];
  latest: SimFrameDTO | null;
  stopping: boolean;
}

const runners = new Map<string, Runner>();

export function activeRunCount() {
  return runners.size;
}

export function getLiveFrame(runId: string) {
  return runners.get(runId)?.latest ?? null;
}

export function getLiveState(runId: string) {
  const r = runners.get(runId);
  if (!r) return null;
  return { paused: r.paused, timeScale: r.timeScale, simTime: r.sim.simTime, steps: r.sim.steps };
}

export async function startRun(configId: string, userId: string) {
  if (runners.size >= config.MAX_ACTIVE_SIMULATIONS) {
    throw new HttpError(429, `Simulation capacity reached (${config.MAX_ACTIVE_SIMULATIONS} concurrent runs)`, 'capacity');
  }
  const cfg = await prisma.simulationConfig.findUniqueOrThrow({ where: { id: configId } });
  const params = simulationParamsSchema.parse(cfg.params);
  const world = await buildSimWorld(cfg.environmentId);
  const sim = new Simulation(world, params, cfg.kind as SimulationKind);
  const run = await prisma.simulationRun.create({
    data: { configId, params: params as unknown as Prisma.InputJsonValue, startedById: userId, status: 'RUNNING' },
  });
  // aim for ~600 samples per run, but at least every 5 simulated seconds
  const metricInterval = params.durationSeconds > 0 ? Math.max(5, params.durationSeconds / 600) : 10;
  const runner: Runner = {
    runId: run.id,
    sim,
    timeScale: params.timeScale,
    paused: false,
    timer: setInterval(() => tick(runner), TICK_MS),
    lastFrameAt: 0,
    lastGridAt: 0,
    lastFlushAt: Date.now(),
    nextMetricAt: 0,
    metricInterval,
    pending: [],
    latest: null,
    stopping: false,
  };
  runners.set(run.id, runner);
  sample(runner);
  logger.info({ runId: run.id, roads: world.roads.length, nodes: sim.network.nodes.length }, 'simulation started');
  return {
    run,
    network: { nodes: sim.network.nodes.length, edges: sim.network.edges.length },
    world: { roads: world.roads.length, obstacles: world.obstacles.length, zones: world.zones.length, movers: world.movers.length },
  };
}

function sample(r: Runner) {
  if (r.sim.simTime + 1e-9 < r.nextMetricAt) return;
  const m = r.sim.metrics();
  for (const [key, value] of Object.entries(m)) {
    if (key === 'sim.time') continue;
    r.pending.push({ runId: r.runId, simTime: r.sim.simTime, key, value: Number.isFinite(value) ? value : 0 });
  }
  r.nextMetricAt = r.sim.simTime + r.metricInterval;
}

function tick(r: Runner) {
  if (r.stopping) return;
  try {
    const now = Date.now();
    if (!r.paused) {
      const steps = Math.min(MAX_STEPS_PER_TICK, Math.max(1, Math.round((r.timeScale * TICK_MS) / 1000 / r.sim.params.dt)));
      for (let i = 0; i < steps && !r.sim.finished; i++) {
        r.sim.step();
        sample(r);
      }
    }
    const channel = `sim:${r.runId}`;
    if (now - r.lastFrameAt >= FRAME_EVERY_MS || r.sim.finished) {
      const withGrids = now - r.lastGridAt >= GRID_EVERY_MS;
      r.latest = r.sim.frame(r.runId, { includeGrids: withGrids });
      if (withGrids) r.lastGridAt = now;
      r.lastFrameAt = now;
      if (hub.hasSubscribers(channel)) hub.publish(channel, { type: 'sim.frame', channel, frame: r.latest });
    }
    if (now - r.lastFlushAt >= FLUSH_EVERY_MS) {
      r.lastFlushAt = now;
      void flush(r);
    }
    if (r.sim.finished) void finish(r.runId, 'COMPLETED');
  } catch (err) {
    logger.error({ err, runId: r.runId }, 'simulation tick failed');
    void finish(r.runId, 'FAILED', String((err as Error).message ?? err));
  }
}

async function flush(r: Runner) {
  const rows = r.pending.splice(0, r.pending.length);
  if (rows.length) await prisma.simulationMetric.createMany({ data: rows });
  await prisma.simulationRun.update({
    where: { id: r.runId },
    data: { simTimeSeconds: r.sim.simTime, stepCount: r.sim.steps },
  });
}

export async function finish(runId: string, status: 'COMPLETED' | 'STOPPED' | 'FAILED', error?: string) {
  const r = runners.get(runId);
  if (!r || r.stopping) return;
  r.stopping = true;
  clearInterval(r.timer);
  r.nextMetricAt = 0;
  sample(r); // final sample
  try {
    await flush(r);
    const summary = r.sim.summary();
    await prisma.simulationRun.update({
      where: { id: runId },
      data: { status, endedAt: new Date(), summary, error: error ?? null, simTimeSeconds: r.sim.simTime, stepCount: r.sim.steps },
    });
    hub.publish(`sim:${runId}`, { type: 'sim.status', channel: `sim:${runId}`, status, runId, summary });
  } finally {
    runners.delete(runId);
  }
}

export async function controlRun(runId: string, action: 'pause' | 'resume' | 'stop' | 'speed', timeScale?: number) {
  const r = runners.get(runId);
  if (!r) throw new HttpError(409, 'Run is not active', 'not_active');
  const channel = `sim:${runId}`;
  if (action === 'stop') {
    await finish(runId, 'STOPPED');
    return { status: 'STOPPED' };
  }
  if (action === 'pause') r.paused = true;
  if (action === 'resume') r.paused = false;
  if (action === 'speed') {
    if (!timeScale) throw new HttpError(400, 'timeScale required', 'bad_request');
    r.timeScale = timeScale;
  }
  const status = r.paused ? 'PAUSED' : 'RUNNING';
  await prisma.simulationRun.update({ where: { id: runId }, data: { status } });
  hub.publish(channel, { type: 'sim.status', channel, status, runId });
  return { status, timeScale: r.timeScale };
}

/** Runs are in-memory: on boot, mark any run left RUNNING by a previous process as FAILED. */
export async function recoverOrphanedRuns() {
  const r = await prisma.simulationRun.updateMany({
    where: { status: { in: ['RUNNING', 'PAUSED'] } },
    data: { status: 'FAILED', endedAt: new Date(), error: 'Interrupted by server restart' },
  });
  if (r.count) logger.warn({ count: r.count }, 'marked orphaned simulation runs as failed');
}

export async function stopAllRuns() {
  await Promise.all([...runners.keys()].map((id) => finish(id, 'STOPPED', 'Server shutdown')));
}
