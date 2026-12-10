/**
 * Large-scene benchmark: creates an environment with N synthetic buildings
 * (default 20 000) on a grid, then times bulk insert, extent, bbox chunk
 * queries and full cursor pagination. Cleans up afterwards.
 *
 *   npx tsx --env-file=.env src/scripts/bench-scene.ts [count]
 *
 * BENCH_KEEP_FOR=<email of an existing user> keeps the environment and adds
 * that user as project owner, so the editor's chunk streaming can be tried.
 */
import { performance } from 'node:perf_hooks';
import { createEnvironmentSchema, type CreateSceneObjectInput } from '@dt/shared';
import { prisma } from '../db';
import { createObjects } from '../modules/scene';

async function main() {
  const n = Number(process.argv[2] ?? 20_000);
  const user = await prisma.user.create({ data: { email: `bench-${Date.now()}@example.test`, name: 'Bench', passwordHash: 'x' } });
  const org = await prisma.organization.create({ data: { name: 'Bench', slug: `bench-${Date.now()}` } });
  const project = await prisma.project.create({
    data: {
      orgId: org.id,
      ownerId: user.id,
      name: 'Bench',
      latitude: 0,
      longitude: 0,
      environments: { create: { name: 'Bench', originLat: 0, originLon: 0, terrain: createEnvironmentSchema.shape.terrain.parse({}), lighting: createEnvironmentSchema.shape.lighting.parse({}) } },
    },
    include: { environments: true },
  });
  const env = project.environments[0]!;
  const side = Math.ceil(Math.sqrt(n));
  const inputs: CreateSceneObjectInput[] = Array.from({ length: n }, (_, i) => ({
    type: 'BUILDING',
    name: `B${i}`,
    position: [(i % side) * 30 - (side * 30) / 2, 0, Math.floor(i / side) * 30 - (side * 30) / 2],
    building: { floors: 1 + (i % 12), height: 3.5 * (1 + (i % 12)), usage: 'mixed', footprint: [{ x: -10, z: -10 }, { x: 10, z: -10 }, { x: 10, z: 10 }, { x: -10, z: 10 }] },
  })) as CreateSceneObjectInput[];

  const timings: Record<string, string> = {};
  let t = performance.now();
  await prisma.$transaction((tx) => createObjects(tx, env.id, project.id, inputs), { timeout: 600_000 });
  timings[`bulk insert ${n} buildings`] = `${((performance.now() - t) / 1000).toFixed(2)} s`;

  t = performance.now();
  await prisma.sceneObject.aggregate({ where: { environmentId: env.id }, _min: { posX: true }, _max: { posX: true }, _count: true });
  timings['extent aggregate'] = `${(performance.now() - t).toFixed(1)} ms`;

  // 400 m chunk query (what the editor streams)
  const samples: number[] = [];
  for (let k = 0; k < 20; k++) {
    const x0 = -200 + (k % 5) * 400;
    const z0 = -200 + Math.floor(k / 5) * 400;
    t = performance.now();
    await prisma.sceneObject.findMany({ where: { environmentId: env.id, posX: { gte: x0, lte: x0 + 400 }, posZ: { gte: z0, lte: z0 + 400 } }, include: { building: true }, take: 5000 });
    samples.push(performance.now() - t);
  }
  samples.sort((a, b) => a - b);
  timings['400 m chunk query (p50 / p95, ~180 objects each)'] = `${samples[10]!.toFixed(1)} / ${samples[18]!.toFixed(1)} ms`;

  t = performance.now();
  let cursor: string | undefined;
  let pages = 0;
  do {
    const page = await prisma.sceneObject.findMany({ where: { environmentId: env.id }, include: { building: true }, orderBy: { id: 'asc' }, take: 2000, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}) });
    pages++;
    cursor = page.length === 2000 ? page[page.length - 1]!.id : undefined;
  } while (cursor);
  timings[`full cursor pagination (${pages} pages of 2000)`] = `${((performance.now() - t) / 1000).toFixed(2)} s`;

  console.table(timings);
  const keepFor = process.env.BENCH_KEEP_FOR;
  if (keepFor) {
    const owner = await prisma.user.findUniqueOrThrow({ where: { email: keepFor.toLowerCase() } });
    await prisma.projectMember.create({ data: { projectId: project.id, userId: owner.id, role: 'OWNER' } });
    console.log(`kept environment ${env.id} for ${keepFor}`);
    return;
  }
  await prisma.project.delete({ where: { id: project.id } });
  await prisma.organization.delete({ where: { id: org.id } });
  await prisma.user.delete({ where: { id: user.id } });
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
