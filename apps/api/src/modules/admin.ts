import { Router } from 'express';
import { z } from 'zod';
import { SYSTEM_ROLES, paginationSchema } from '@dt/shared';
import { prisma } from '../db';
import { audit } from '../lib/audit';
import { badRequest } from '../lib/errors';
import { param } from '../lib/util';
import { requireAdmin } from '../middleware/auth';
import { activeRunCount } from '../services/simManager';

export const adminRouter = Router();
adminRouter.use(requireAdmin);

adminRouter.get('/stats', async (_req, res) => {
  const [users, orgs, projects, environments, objects, sensors, readings, runs, assets, assetBytes] = await Promise.all([
    prisma.user.count(),
    prisma.organization.count(),
    prisma.project.count(),
    prisma.environment.count(),
    prisma.sceneObject.count(),
    prisma.sensor.count(),
    prisma.sensorReading.count(),
    prisma.simulationRun.count(),
    prisma.asset.count(),
    prisma.asset.aggregate({ _sum: { sizeBytes: true } }),
  ]);
  const dbSize = await prisma.$queryRaw<{ size: bigint }[]>`SELECT pg_database_size(current_database()) AS size`;
  res.json({
    users,
    organizations: orgs,
    projects,
    environments,
    objects,
    sensors,
    readings,
    simulationRuns: runs,
    activeSimulations: activeRunCount(),
    assets,
    assetBytes: assetBytes._sum.sizeBytes ?? 0,
    databaseBytes: Number(dbSize[0]?.size ?? 0),
  });
});

adminRouter.get('/users', async (req, res) => {
  const { limit, offset } = paginationSchema.parse(req.query);
  const q = typeof req.query.q === 'string' ? req.query.q.slice(0, 100) : undefined;
  const where = q ? { OR: [{ email: { contains: q, mode: 'insensitive' as const } }, { name: { contains: q, mode: 'insensitive' as const } }] } : {};
  const [total, users] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({
      where,
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        disabled: true,
        createdAt: true,
        lastLoginAt: true,
        _count: { select: { projectMembers: true, orgMemberships: true } },
      },
      orderBy: { createdAt: 'asc' },
      take: limit,
      skip: offset,
    }),
  ]);
  res.json({ users, total });
});

adminRouter.patch('/users/:id', async (req, res) => {
  const id = param(req.params.id);
  const input = z.object({ role: z.enum(SYSTEM_ROLES).optional(), disabled: z.boolean().optional() }).parse(req.body);
  if (id === req.user!.id && (input.disabled || input.role === 'USER')) throw badRequest('You cannot disable or demote yourself');
  if (input.role === 'USER' || input.disabled) {
    const admins = await prisma.user.count({ where: { role: 'ADMIN', disabled: false, NOT: { id } } });
    const target = await prisma.user.findUniqueOrThrow({ where: { id } });
    if (target.role === 'ADMIN' && admins === 0) throw badRequest('At least one active administrator is required');
  }
  const user = await prisma.user.update({ where: { id }, data: input, select: { id: true, email: true, name: true, role: true, disabled: true } });
  if (input.disabled) await prisma.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
  await audit(req, { action: 'admin.user_update', entityType: 'User', entityId: id, metadata: input });
  res.json({ user });
});

adminRouter.get('/audit', async (req, res) => {
  const { limit, offset } = paginationSchema.parse(req.query);
  const action = typeof req.query.action === 'string' ? req.query.action.slice(0, 64) : undefined;
  const logs = await prisma.auditLog.findMany({
    where: action ? { action: { startsWith: action } } : {},
    include: { user: { select: { name: true, email: true } } },
    orderBy: { createdAt: 'desc' },
    take: limit,
    skip: offset,
  });
  res.json({ logs: logs.map((l) => ({ ...l, id: l.id.toString() })) });
});
