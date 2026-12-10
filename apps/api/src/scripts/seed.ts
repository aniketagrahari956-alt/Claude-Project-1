/**
 * Optional demo seed. Creates a demo account, organization and project with
 * a small synthetic district (from samples/demo-district.geojson), simulated
 * sensors with 24 h of synthetic history, and a simulation configuration.
 *
 * Everything created here is clearly demo/synthetic data. The application
 * does not depend on it: every feature works on data users create or import.
 *
 *   SEED_EMAIL=demo@example.com SEED_PASSWORD='choose-a-password-1' npm run db:seed
 *
 * Idempotent: re-running skips if the demo project already exists.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createEnvironmentSchema, geoJsonToSceneObjects, SENSOR_UNITS, simulationParamsSchema, validateGeoJson, type SensorType } from '@dt/shared';
import type { Prisma } from '@prisma/client';
import { prisma } from '../db';
import { hashPassword, randomToken } from '../lib/crypto';
import { slugify } from '../lib/util';
import { createObjects } from '../modules/scene';
import { backfillSimulated } from '../modules/sensors';

const ORIGIN = { lat: 52.37, lon: 4.89 };
const PROJECT_NAME = 'Demo District (synthetic)';

function findSample(): string | null {
  const candidates = [
    process.env.SEED_GEOJSON,
    path.resolve(process.cwd(), 'samples/demo-district.geojson'),
    path.resolve(process.cwd(), '../../samples/demo-district.geojson'),
    path.resolve(import.meta.dirname, '../../../../samples/demo-district.geojson'),
  ].filter(Boolean) as string[];
  return candidates.find((p) => existsSync(p)) ?? null;
}

async function main() {
  const email = (process.env.SEED_EMAIL ?? 'demo@twinforge.local').toLowerCase();
  let password = process.env.SEED_PASSWORD;
  const generated = !password;
  if (!password) password = `Demo-${randomToken(9)}1`;

  let user = await prisma.user.findUnique({ where: { email } });
  if (!user) {
    const isFirst = (await prisma.user.count()) === 0;
    user = await prisma.user.create({ data: { email, name: 'Demo User', passwordHash: await hashPassword(password), role: isFirst ? 'ADMIN' : 'USER' } });
    console.log(`created user ${email}${isFirst ? ' (platform admin: first account)' : ''}`);
    if (generated) console.log(`generated password: ${password}  (set SEED_PASSWORD to choose one)`);
  } else console.log(`user ${email} already exists — password unchanged`);

  let membership = await prisma.orgMember.findFirst({ where: { userId: user.id, role: 'OWNER' }, include: { org: true } });
  if (!membership) {
    const name = 'Demo Organization';
    const org = await prisma.organization.create({ data: { name, slug: `${slugify(name)}-${user.id.slice(-6)}`, members: { create: { userId: user.id, role: 'OWNER' } } } });
    membership = await prisma.orgMember.findFirstOrThrow({ where: { orgId: org.id, userId: user.id }, include: { org: true } });
  }

  const existing = await prisma.project.findFirst({ where: { orgId: membership.orgId, name: PROJECT_NAME } });
  if (existing) {
    console.log('demo project already exists — nothing to do');
    return;
  }

  const project = await prisma.project.create({
    data: {
      orgId: membership.orgId,
      ownerId: user.id,
      name: PROJECT_NAME,
      description: 'Synthetic street grid with buildings, a park and simulated sensors, generated for demonstration. Not a real place model.',
      kind: 'CITY',
      latitude: ORIGIN.lat,
      longitude: ORIGIN.lon,
      members: { create: { userId: user.id, role: 'OWNER' } },
      environments: {
        create: {
          name: 'Main environment',
          originLat: ORIGIN.lat,
          originLon: ORIGIN.lon,
          terrain: createEnvironmentSchema.shape.terrain.parse({}),
          lighting: createEnvironmentSchema.shape.lighting.parse({ timeOfDay: 16 }),
        },
      },
    },
    include: { environments: true },
  });
  const env = project.environments[0]!;

  const sample = findSample();
  if (sample) {
    const fc = validateGeoJson(JSON.parse(readFileSync(sample, 'utf8')));
    const objects = geoJsonToSceneObjects(fc, ORIGIN, { defaultBuildingHeight: 12, metersPerFloor: 3.2 }, 'demo');
    await prisma.$transaction((tx) => createObjects(tx, env.id, project.id, objects), { timeout: 60_000 });
    console.log(`imported ${objects.length} scene objects from ${path.basename(sample)}`);
  } else console.log('samples/demo-district.geojson not found — skipping scene import');

  const sensors: { name: string; type: SensorType; pos: [number, number, number]; high?: number }[] = [
    { name: 'Central square temperature', type: 'TEMPERATURE', pos: [0, 3, 0], high: 30 },
    { name: 'Central square humidity', type: 'HUMIDITY', pos: [4, 3, 0] },
    { name: 'Avenue air quality', type: 'AIR_QUALITY', pos: [60, 3, 0], high: 25 },
    { name: 'Avenue noise', type: 'NOISE', pos: [-60, 3, 0], high: 75 },
    { name: 'Park footfall counter', type: 'OCCUPANCY', pos: [180, 1, 180] },
  ];
  for (const s of sensors) {
    const sensor = await prisma.sensor.create({
      data: {
        environmentId: env.id,
        name: s.name,
        type: s.type,
        unit: SENSOR_UNITS[s.type],
        source: 'SIMULATED',
        status: 'ONLINE',
        posX: s.pos[0],
        posY: s.pos[1],
        posZ: s.pos[2],
        intervalSeconds: 10,
        thresholdHigh: s.high ?? null,
        config: { faultProbability: 0.002, dropoutProbability: 0.0005 } as Prisma.InputJsonValue,
      },
    });
    await backfillSimulated(sensor, ORIGIN.lon, 24 * 3600, 300);
  }
  console.log(`created ${sensors.length} simulated sensors with 24 h synthetic history`);

  await prisma.simulationConfig.create({
    data: {
      environmentId: env.id,
      name: 'Morning peak (demo)',
      kind: 'COMBINED',
      params: simulationParamsSchema.parse({ startHour: 8, traffic: { spawnRatePerMin: 60, maxVehicles: 400 }, pedestrian: { count: 300 } }) as unknown as Prisma.InputJsonValue,
    },
  });
  console.log(`done — project "${PROJECT_NAME}" ready for ${email}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
