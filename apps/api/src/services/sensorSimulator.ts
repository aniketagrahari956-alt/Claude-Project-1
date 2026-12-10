/**
 * Background service that produces SYNTHETIC readings for sensors whose
 * source is SIMULATED. External sensors are never touched except for the
 * offline watchdog (no data for 3× their interval → OFFLINE + alert).
 *
 * Replacing simulated data with real hardware = create the sensor with
 * source EXTERNAL and point the device at POST /api/ingest/readings.
 */
import type { Prisma, Sensor } from '@prisma/client';
import { initialSignalState, nextSensorValue, Rng, type SensorModelConfig, type SensorSignalState } from '@dt/sim';
import { config } from '../config';
import { prisma } from '../db';
import { logger } from '../logger';
import { markOffline, recordReadings } from '../modules/monitoring';
import { hashSeed } from '../modules/sensors';

let timer: NodeJS.Timeout | null = null;
let purgeTimer: NodeJS.Timeout | null = null;
let running = false;
const rng = new Rng(Date.now() & 0x7fffffff);

export async function sensorTick(now = new Date()) {
  if (running) return;
  running = true;
  try {
    const sensors = await prisma.sensor.findMany({
      where: { source: 'SIMULATED', status: { not: 'MAINTENANCE' } },
      include: { environment: { select: { originLon: true } } },
      take: 5000,
    });
    for (const s of sensors) {
      const cfg = (s.config ?? {}) as Record<string, unknown> & {
        _state?: SensorSignalState;
        _offlineUntil?: string;
        dropoutProbability?: number;
      };
      // simulated dropouts
      if (s.status === 'OFFLINE') {
        if (cfg._offlineUntil && new Date(cfg._offlineUntil) > now) continue;
      } else if (rng.next() < (cfg.dropoutProbability ?? 0.0005)) {
        const until = new Date(now.getTime() + (60 + rng.int(240)) * 1000);
        await prisma.sensor.update({ where: { id: s.id }, data: { config: { ...cfg, _offlineUntil: until.toISOString() } as unknown as Prisma.InputJsonValue } });
        await markOffline(s, 'simulated communication dropout');
        continue;
      }
      if (s.lastSeenAt && now.getTime() - s.lastSeenAt.getTime() < s.intervalSeconds * 1000 && s.status !== 'OFFLINE') continue;
      const state = cfg._state ?? initialSignalState(hashSeed(s.id));
      const r = nextSensorValue(s.type, cfg as SensorModelConfig, state, now, s.environment.originLon);
      await prisma.sensor.update({
        where: { id: s.id },
        data: { config: { ...cfg, _state: { ...r.state }, _offlineUntil: undefined } as unknown as Prisma.InputJsonValue },
      });
      await recordReadings(s as Sensor, [{ value: r.value, ts: now, fault: r.fault }], 'ONLINE');
    }
    await externalWatchdog(now);
  } catch (err) {
    logger.error({ err }, 'sensor simulator tick failed');
  } finally {
    running = false;
  }
}

async function externalWatchdog(now: Date) {
  const candidates = await prisma.sensor.findMany({
    where: { source: 'EXTERNAL', status: { in: ['ONLINE', 'DEGRADED'] }, lastSeenAt: { not: null } },
    take: 5000,
  });
  for (const s of candidates) {
    if (now.getTime() - s.lastSeenAt!.getTime() > 3 * s.intervalSeconds * 1000 + 5000) {
      await markOffline(s, `no data for ${Math.round((now.getTime() - s.lastSeenAt!.getTime()) / 1000)} s`);
    }
  }
}

export async function purgeOldReadings() {
  const cutoff = new Date(Date.now() - config.READING_RETENTION_DAYS * 86400_000);
  const r = await prisma.sensorReading.deleteMany({ where: { ts: { lt: cutoff } } });
  if (r.count) logger.info({ count: r.count }, 'purged old sensor readings');
}

export function startSensorSimulator() {
  if (!config.SENSOR_SIMULATOR_ENABLED) return;
  timer = setInterval(() => void sensorTick(), config.SENSOR_SIMULATOR_TICK_MS);
  purgeTimer = setInterval(() => void purgeOldReadings().catch((err) => logger.error({ err }, 'purge failed')), 3600_000);
  logger.info({ tickMs: config.SENSOR_SIMULATOR_TICK_MS }, 'sensor simulator started');
}

export function stopSensorSimulator() {
  if (timer) clearInterval(timer);
  if (purgeTimer) clearInterval(purgeTimer);
  timer = purgeTimer = null;
}
