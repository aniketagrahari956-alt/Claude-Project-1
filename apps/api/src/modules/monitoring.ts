/**
 * Reading ingestion pipeline shared by real devices (ingest API) and the
 * sensor simulator: persist → update sensor state → evaluate thresholds →
 * create de-duplicated alerts → publish to WebSocket subscribers.
 */
import type { AlertSeverity, Sensor } from '@prisma/client';
import type { AlertDTO } from '@dt/shared';
import { prisma } from '../db';
import { hub } from '../realtime/hub';

export interface IncomingReading {
  value: number;
  ts: Date;
  fault?: boolean;
}

const ALERT_DEDUPE_MS = 10 * 60_000;

export function classify(sensor: Pick<Sensor, 'thresholdLow' | 'thresholdHigh'>, value: number): AlertSeverity | null {
  const { thresholdLow: lo, thresholdHigh: hi } = sensor;
  const span = lo !== null && hi !== null ? Math.abs(hi - lo) : Math.max(Math.abs(hi ?? 0), Math.abs(lo ?? 0), 1);
  if (hi !== null && value > hi) return value > hi + 0.2 * span ? 'CRITICAL' : 'WARNING';
  if (lo !== null && value < lo) return value < lo - 0.2 * span ? 'CRITICAL' : 'WARNING';
  return null;
}

export function alertToDTO(a: {
  id: string;
  environmentId: string;
  sensorId: string | null;
  severity: AlertSeverity;
  message: string;
  value: number | null;
  createdAt: Date;
  acknowledgedAt: Date | null;
}): AlertDTO {
  return { ...a, createdAt: a.createdAt.toISOString(), acknowledgedAt: a.acknowledgedAt?.toISOString() ?? null };
}

export type AlertKind = 'threshold' | 'offline' | 'online' | 'system';

export async function raiseAlert(
  environmentId: string,
  sensorId: string | null,
  severity: AlertSeverity,
  message: string,
  value: number | null,
  kind: AlertKind = 'threshold',
) {
  if (sensorId) {
    const recent = await prisma.alert.findFirst({
      where: { sensorId, severity, kind, acknowledgedAt: null, createdAt: { gt: new Date(Date.now() - ALERT_DEDUPE_MS) } },
      select: { id: true },
    });
    if (recent) return null;
  }
  const alert = await prisma.alert.create({ data: { environmentId, sensorId, severity, message, value, kind } });
  hub.publish(`env:${environmentId}:alerts`, { type: 'alert', channel: `env:${environmentId}:alerts`, alert: alertToDTO(alert) });
  return alert;
}

export async function recordReadings(sensor: Sensor, readings: IncomingReading[], statusOverride?: Sensor['status']) {
  if (!readings.length) return;
  const sorted = [...readings].sort((a, b) => a.ts.getTime() - b.ts.getTime());
  const flagged = sorted.map((r) => r.fault === true || classify(sensor, r.value) !== null);
  await prisma.sensorReading.createMany({
    data: sorted.map((r, i) => ({ sensorId: sensor.id, ts: r.ts, value: r.value, flagged: flagged[i]! })),
  });
  const last = sorted[sorted.length - 1]!;
  const status = statusOverride ?? (sensor.status === 'OFFLINE' ? 'ONLINE' : sensor.status);
  await prisma.sensor.update({
    where: { id: sensor.id },
    data: { lastValue: last.value, lastSeenAt: last.ts, status: status === 'MAINTENANCE' ? 'MAINTENANCE' : status },
  });
  if (sensor.status === 'OFFLINE' && status === 'ONLINE') {
    await raiseAlert(sensor.environmentId, sensor.id, 'INFO', `${sensor.name} is back online`, null, 'online');
  }
  // alert on the worst reading of the batch
  if (sensor.status !== 'MAINTENANCE') {
    let worst: { sev: AlertSeverity; value: number } | null = null;
    for (const r of sorted) {
      const sev = classify(sensor, r.value);
      if (sev && (!worst || (sev === 'CRITICAL' && worst.sev !== 'CRITICAL'))) worst = { sev, value: r.value };
    }
    if (worst) {
      const dir = sensor.thresholdHigh !== null && worst.value > sensor.thresholdHigh ? 'above' : 'below';
      const limit = dir === 'above' ? sensor.thresholdHigh : sensor.thresholdLow;
      await raiseAlert(
        sensor.environmentId,
        sensor.id,
        worst.sev,
        `${sensor.name}: ${worst.value} ${sensor.unit} is ${dir} threshold ${limit} ${sensor.unit}`,
        worst.value,
      );
    }
  }
  const channel = `env:${sensor.environmentId}:sensors`;
  hub.publish(channel, {
    type: 'sensor.reading',
    channel,
    readings: sorted.slice(-20).map((r) => ({ sensorId: sensor.id, value: r.value, ts: r.ts.toISOString(), status })),
  });
}

export async function markOffline(sensor: Sensor, reason: string) {
  await prisma.sensor.update({ where: { id: sensor.id }, data: { status: 'OFFLINE' } });
  await raiseAlert(sensor.environmentId, sensor.id, 'WARNING', `${sensor.name} went offline (${reason})`, null, 'offline');
  const channel = `env:${sensor.environmentId}:sensors`;
  hub.publish(channel, {
    type: 'sensor.reading',
    channel,
    readings: [{ sensorId: sensor.id, value: sensor.lastValue ?? 0, ts: new Date().toISOString(), status: 'OFFLINE' }],
  });
}
