import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import type { Prisma, SceneObject, Building } from '@prisma/client';
import {
  createSceneObjectSchema,
  objectQuerySchema,
  sceneBatchSchema,
  updateSceneObjectSchema,
  type CreateSceneObjectInput,
} from '@dt/shared';
import { z } from 'zod';
import { prisma } from '../db';
import { audit } from '../lib/audit';
import { badRequest } from '../lib/errors';
import { param } from '../lib/util';
import { authorizeEnvironment, authorizeObject } from './access';

export const sceneRouter = Router();

export type SceneObjectDTO = ReturnType<typeof toDTO>;

export function toDTO(o: SceneObject & { building?: Building | null }) {
  return {
    id: o.id,
    environmentId: o.environmentId,
    type: o.type,
    name: o.name,
    layer: o.layer,
    position: [o.posX, o.posY, o.posZ] as [number, number, number],
    rotation: [o.rotX, o.rotY, o.rotZ] as [number, number, number],
    scale: [o.scaleX, o.scaleY, o.scaleZ] as [number, number, number],
    color: o.color,
    geometry: o.geometry as { x: number; z: number }[] | null,
    properties: o.properties as Record<string, unknown>,
    assetId: o.assetId,
    visible: o.visible,
    locked: o.locked,
    building: o.building
      ? {
          floors: o.building.floors,
          height: o.building.height,
          footprint: o.building.footprint as { x: number; z: number }[] | null,
          usage: o.building.usage,
          yearBuilt: o.building.yearBuilt,
          occupancyCapacity: o.building.occupancyCapacity,
        }
      : null,
    updatedAt: o.updatedAt,
  };
}

type Parsed = z.infer<typeof createSceneObjectSchema>;
type ParsedUpdate = z.infer<typeof updateSceneObjectSchema>;

function toData(input: Partial<Parsed>) {
  const d: Prisma.SceneObjectUncheckedUpdateInput & Record<string, unknown> = {};
  if (input.name !== undefined) d.name = input.name;
  if (input.layer !== undefined) d.layer = input.layer;
  if (input.position) [d.posX, d.posY, d.posZ] = input.position;
  if (input.rotation) [d.rotX, d.rotY, d.rotZ] = input.rotation;
  if (input.scale) [d.scaleX, d.scaleY, d.scaleZ] = input.scale;
  if (input.color !== undefined) d.color = input.color;
  if (input.geometry !== undefined) d.geometry = input.geometry === null ? (null as never) : input.geometry;
  if (input.properties !== undefined) d.properties = input.properties as Prisma.InputJsonValue;
  if (input.assetId !== undefined) d.assetId = input.assetId;
  if (input.visible !== undefined) d.visible = input.visible;
  if (input.locked !== undefined) d.locked = input.locked;
  return d;
}

/** Ensures referenced assets belong to the same project (prevents cross-tenant asset linking). */
async function checkAssets(tx: Prisma.TransactionClient, projectId: string, ids: (string | null | undefined)[]) {
  const wanted = [...new Set(ids.filter((x): x is string => !!x))];
  if (!wanted.length) return;
  const found = await tx.asset.count({ where: { id: { in: wanted }, projectId } });
  if (found !== wanted.length) throw badRequest('Referenced asset does not exist in this project');
}

export async function createObjects(
  tx: Prisma.TransactionClient,
  environmentId: string,
  projectId: string,
  inputs: CreateSceneObjectInput[],
) {
  const parsed = inputs.map((i) => createSceneObjectSchema.parse(i));
  await checkAssets(tx, projectId, parsed.map((p) => p.assetId));
  // Bulk insert with pre-generated ids (keeps input order and avoids N round trips).
  const rows = parsed.map((p) => ({
    ...(toData(p) as Prisma.SceneObjectCreateManyInput),
    id: newId(),
    environmentId,
    type: p.type,
    name: p.name,
  }));
  const buildings: Prisma.BuildingCreateManyInput[] = [];
  parsed.forEach((p, i) => {
    if (p.type !== 'BUILDING') return;
    buildings.push({
      objectId: rows[i]!.id!,
      floors: p.building?.floors ?? 4,
      height: p.building?.height ?? 14,
      footprint: (p.building?.footprint ?? undefined) as Prisma.InputJsonValue | undefined,
      usage: p.building?.usage ?? 'mixed',
      yearBuilt: p.building?.yearBuilt,
      occupancyCapacity: p.building?.occupancyCapacity,
    });
  });
  const CHUNK = 1000;
  for (let i = 0; i < rows.length; i += CHUNK) await tx.sceneObject.createMany({ data: rows.slice(i, i + CHUNK) });
  for (let i = 0; i < buildings.length; i += CHUNK) await tx.building.createMany({ data: buildings.slice(i, i + CHUNK) });
  const ids = rows.map((r) => r.id!);
  const found = await tx.sceneObject.findMany({ where: { id: { in: ids } }, include: { building: true } });
  const byId = new Map(found.map((f) => [f.id, f]));
  return ids.map((id) => byId.get(id)!);
}

export function newId(): string {
  return `c${Date.now().toString(36)}${randomBytes(9).toString('base64url')}`;
}

async function updateObject(tx: Prisma.TransactionClient, existing: SceneObject, input: ParsedUpdate) {
  const data = toData(input);
  if (input.building && existing.type === 'BUILDING') {
    const b = input.building;
    data.building = {
      upsert: {
        create: { floors: b.floors, height: b.height, footprint: b.footprint as Prisma.InputJsonValue | undefined, usage: b.usage, yearBuilt: b.yearBuilt, occupancyCapacity: b.occupancyCapacity },
        update: { floors: b.floors, height: b.height, footprint: b.footprint as Prisma.InputJsonValue | undefined, usage: b.usage, yearBuilt: b.yearBuilt ?? null, occupancyCapacity: b.occupancyCapacity ?? null },
      },
    };
  }
  return tx.sceneObject.update({ where: { id: existing.id }, data, include: { building: true } });
}

/**
 * Object query with optional bbox (chunk streaming). Results are ordered by id
 * and paginated with a cursor so the client never needs to load a whole city.
 */
sceneRouter.get('/environments/:envId/objects', async (req, res) => {
  const { env } = await authorizeEnvironment(req, param(req.params.envId), 'project:read');
  const q = objectQuerySchema.parse(req.query);
  const where: Prisma.SceneObjectWhereInput = { environmentId: env.id };
  if (q.type) where.type = q.type;
  if (q.layer) where.layer = q.layer;
  if (q.minX !== undefined) where.posX = { gte: q.minX, ...(q.maxX !== undefined ? { lte: q.maxX } : {}) };
  else if (q.maxX !== undefined) where.posX = { lte: q.maxX };
  if (q.minZ !== undefined) where.posZ = { gte: q.minZ, ...(q.maxZ !== undefined ? { lte: q.maxZ } : {}) };
  else if (q.maxZ !== undefined) where.posZ = { lte: q.maxZ };
  const objects = await prisma.sceneObject.findMany({
    where,
    include: { building: true },
    orderBy: { id: 'asc' },
    take: q.limit + 1,
    ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
  });
  const hasMore = objects.length > q.limit;
  const page = hasMore ? objects.slice(0, q.limit) : objects;
  res.json({ objects: page.map(toDTO), nextCursor: hasMore ? page[page.length - 1]!.id : null });
});

/** Spatial extent + count summary used by the client to plan chunk loading. */
sceneRouter.get('/environments/:envId/objects/extent', async (req, res) => {
  const { env } = await authorizeEnvironment(req, param(req.params.envId), 'project:read');
  const agg = await prisma.sceneObject.aggregate({
    where: { environmentId: env.id },
    _min: { posX: true, posZ: true },
    _max: { posX: true, posZ: true },
    _count: true,
  });
  res.json({
    count: agg._count,
    bbox: agg._count ? { minX: agg._min.posX, minZ: agg._min.posZ, maxX: agg._max.posX, maxZ: agg._max.posZ } : null,
  });
});

sceneRouter.post('/environments/:envId/objects', async (req, res) => {
  const { env, access } = await authorizeEnvironment(req, param(req.params.envId), 'scene:write');
  const [obj] = await prisma.$transaction((tx) => createObjects(tx, env.id, access.projectId, [req.body]));
  await audit(req, { action: 'object.create', entityType: 'SceneObject', entityId: obj!.id, projectId: access.projectId, metadata: { type: obj!.type } });
  res.status(201).json({ object: toDTO(obj!) });
});

/**
 * Editor save: applies creates, updates and deletes atomically. Every id
 * referenced must belong to this environment, otherwise the whole batch is
 * rejected.
 */
sceneRouter.post('/environments/:envId/objects/batch', async (req, res) => {
  const { env, access } = await authorizeEnvironment(req, param(req.params.envId), 'scene:write');
  const batch = sceneBatchSchema.parse(req.body);
  const ids = [...batch.update.map((u) => u.id), ...batch.delete];
  const result = await prisma.$transaction(
    async (tx) => {
      const existing = await tx.sceneObject.findMany({ where: { id: { in: ids }, environmentId: env.id } });
      const byId = new Map(existing.map((e) => [e.id, e]));
      const missing = ids.filter((id) => !byId.has(id));
      if (missing.length) throw badRequest('Some objects do not exist in this environment', { missing: missing.slice(0, 20) });
      await checkAssets(tx, access.projectId, batch.update.map((u) => u.data.assetId));
      const created = await createObjects(tx, env.id, access.projectId, batch.create.map((c) => c.data));
      const idMap: Record<string, string> = {};
      batch.create.forEach((c, i) => (idMap[c.tempId] = created[i]!.id));
      const updated = [];
      for (const u of batch.update) updated.push(await updateObject(tx, byId.get(u.id)!, u.data));
      if (batch.delete.length) await tx.sceneObject.deleteMany({ where: { id: { in: batch.delete }, environmentId: env.id } });
      return { created, updated, idMap };
    },
    { timeout: 60_000 },
  );
  await audit(req, {
    action: 'scene.batch_save',
    entityType: 'Environment',
    entityId: env.id,
    projectId: access.projectId,
    metadata: { created: result.created.length, updated: result.updated.length, deleted: batch.delete.length },
  });
  res.json({
    created: result.created.map(toDTO),
    updated: result.updated.map(toDTO),
    deleted: batch.delete,
    idMap: result.idMap,
  });
});

sceneRouter.get('/objects/:id', async (req, res) => {
  const { entity } = await authorizeObject(req, param(req.params.id), 'project:read');
  res.json({ object: toDTO(entity) });
});

sceneRouter.patch('/objects/:id', async (req, res) => {
  const { entity, access } = await authorizeObject(req, param(req.params.id), 'scene:write');
  const input = updateSceneObjectSchema.parse(req.body);
  if (entity.locked && input.locked !== false && (input.position || input.rotation || input.scale)) {
    throw badRequest('Object is locked');
  }
  const updated = await prisma.$transaction(async (tx) => {
    await checkAssets(tx, access.projectId, [input.assetId]);
    return updateObject(tx, entity, input);
  });
  res.json({ object: toDTO(updated) });
});

sceneRouter.delete('/objects/:id', async (req, res) => {
  const { entity, access } = await authorizeObject(req, param(req.params.id), 'scene:write');
  await prisma.sceneObject.delete({ where: { id: entity.id } });
  await audit(req, { action: 'object.delete', entityType: 'SceneObject', entityId: entity.id, projectId: access.projectId });
  res.status(204).end();
});
