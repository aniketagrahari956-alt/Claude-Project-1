import { Router } from 'express';
import { z } from 'zod';
import {
  addProjectMemberSchema,
  createEnvironmentSchema,
  createProjectSchema,
  paginationSchema,
  updateEnvironmentSchema,
  updateProjectMemberSchema,
  updateProjectSchema,
} from '@dt/shared';
import { prisma } from '../db';
import { audit } from '../lib/audit';
import { badRequest, notFound } from '../lib/errors';
import { param } from '../lib/util';
import { authorizeEnvironment, authorizeProject, readableProjectsWhere, requireOrgRole, resolveProjectRole } from './access';

export const projectsRouter = Router();

const listQuery = z.object({
  q: z.string().max(100).optional(),
  orgId: z.string().max(64).optional(),
  archived: z.enum(['true', 'false']).optional(),
  kind: z.string().max(32).optional(),
});

projectsRouter.get('/', async (req, res) => {
  const q = listQuery.parse(req.query);
  const { limit, offset } = paginationSchema.parse(req.query);
  const where = {
    AND: [
      readableProjectsWhere(req.user!),
      q.orgId ? { orgId: q.orgId } : {},
      { archived: q.archived === 'true' },
      q.q ? { OR: [{ name: { contains: q.q, mode: 'insensitive' as const } }, { description: { contains: q.q, mode: 'insensitive' as const } }] } : {},
      q.kind ? { kind: q.kind as never } : {},
    ],
  };
  const [total, projects] = await Promise.all([
    prisma.project.count({ where }),
    prisma.project.findMany({
      where,
      include: {
        org: { select: { id: true, name: true } },
        owner: { select: { id: true, name: true } },
        _count: { select: { environments: true, members: true } },
      },
      orderBy: { updatedAt: 'desc' },
      take: limit,
      skip: offset,
    }),
  ]);
  const withRoles = await Promise.all(
    projects.map(async (p) => ({ ...p, myRole: (await resolveProjectRole(req.user!, p.id))?.role ?? null })),
  );
  res.json({ projects: withRoles, total });
});

projectsRouter.post('/', async (req, res) => {
  const input = createProjectSchema.parse(req.body);
  // every org member (owner, admin or member) may create projects in the org
  await requireOrgRole(req, input.organizationId, ['OWNER', 'ADMIN', 'MEMBER']);
  const project = await prisma.$transaction(async (tx) => {
    const p = await tx.project.create({
      data: {
        orgId: input.organizationId,
        ownerId: req.user!.id,
        name: input.name,
        description: input.description,
        kind: input.kind,
        latitude: input.latitude,
        longitude: input.longitude,
        members: { create: { userId: req.user!.id, role: 'OWNER' } },
        // every project starts with a default environment at its location
        environments: {
          create: {
            name: 'Main environment',
            originLat: input.latitude,
            originLon: input.longitude,
            terrain: createEnvironmentSchema.shape.terrain.parse({}),
            lighting: createEnvironmentSchema.shape.lighting.parse({}),
          },
        },
      },
      include: { environments: true },
    });
    await audit(req, { action: 'project.create', entityType: 'Project', entityId: p.id, projectId: p.id, orgId: p.orgId }, tx);
    return p;
  });
  res.status(201).json({ project });
});

projectsRouter.get('/:projectId', async (req, res) => {
  const projectId = param(req.params.projectId);
  const access = await authorizeProject(req, projectId, 'project:read');
  const project = await prisma.project.findUniqueOrThrow({
    where: { id: projectId },
    include: {
      org: { select: { id: true, name: true } },
      owner: { select: { id: true, name: true, email: true } },
      environments: {
        orderBy: { createdAt: 'asc' },
        include: { _count: { select: { objects: true, sensors: true, layers: true, simConfigs: true } } },
      },
      _count: { select: { members: true, assets: true } },
    },
  });
  res.json({ project: { ...project, myRole: access.role } });
});

projectsRouter.patch('/:projectId', async (req, res) => {
  const projectId = param(req.params.projectId);
  const access = await authorizeProject(req, projectId, 'project:update');
  const input = updateProjectSchema.parse(req.body);
  if (input.archived !== undefined && access.role !== 'OWNER') throw badRequest('Only owners can archive projects');
  const project = await prisma.project.update({ where: { id: projectId }, data: input });
  await audit(req, { action: 'project.update', entityType: 'Project', entityId: projectId, projectId, orgId: access.orgId, metadata: { fields: Object.keys(input) } });
  res.json({ project });
});

projectsRouter.delete('/:projectId', async (req, res) => {
  const projectId = param(req.params.projectId);
  const access = await authorizeProject(req, projectId, 'project:delete');
  await prisma.project.delete({ where: { id: projectId } });
  await audit(req, { action: 'project.delete', entityType: 'Project', entityId: projectId, orgId: access.orgId });
  res.status(204).end();
});

/* ─── Members ──────────────────────────────────────────────────────────── */

projectsRouter.get('/:projectId/members', async (req, res) => {
  const projectId = param(req.params.projectId);
  await authorizeProject(req, projectId, 'project:read');
  const members = await prisma.projectMember.findMany({
    where: { projectId },
    include: { user: { select: { id: true, email: true, name: true } } },
    orderBy: { createdAt: 'asc' },
  });
  res.json({ members: members.map((m) => ({ ...m.user, role: m.role, addedAt: m.createdAt })) });
});

projectsRouter.post('/:projectId/members', async (req, res) => {
  const projectId = param(req.params.projectId);
  const access = await authorizeProject(req, projectId, 'project:manage_members');
  const input = addProjectMemberSchema.parse(req.body);
  const user = await prisma.user.findUnique({ where: { email: input.email } });
  if (!user || user.disabled) throw notFound('User with that email');
  const m = await prisma.projectMember.upsert({
    where: { projectId_userId: { projectId, userId: user.id } },
    create: { projectId, userId: user.id, role: input.role },
    update: { role: input.role },
  });
  await audit(req, { action: 'project.member_add', entityType: 'ProjectMember', entityId: user.id, projectId, orgId: access.orgId, metadata: { role: input.role } });
  res.status(201).json({ member: { id: user.id, email: user.email, name: user.name, role: m.role } });
});

projectsRouter.patch('/:projectId/members/:userId', async (req, res) => {
  const projectId = param(req.params.projectId);
  const userId = param(req.params.userId);
  const access = await authorizeProject(req, projectId, 'project:manage_members');
  const { role } = updateProjectMemberSchema.parse(req.body);
  const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId } });
  if (userId === project.ownerId && role !== 'OWNER') throw badRequest('Transfer ownership before demoting the project owner');
  await prisma.projectMember.update({ where: { projectId_userId: { projectId, userId } }, data: { role } });
  await audit(req, { action: 'project.member_role', entityType: 'ProjectMember', entityId: userId, projectId, orgId: access.orgId, metadata: { role } });
  res.json({ ok: true });
});

projectsRouter.delete('/:projectId/members/:userId', async (req, res) => {
  const projectId = param(req.params.projectId);
  const userId = param(req.params.userId);
  const access = await authorizeProject(req, projectId, 'project:manage_members');
  const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId } });
  if (userId === project.ownerId) throw badRequest('The project owner cannot be removed');
  await prisma.projectMember.delete({ where: { projectId_userId: { projectId, userId } } });
  await audit(req, { action: 'project.member_remove', entityType: 'ProjectMember', entityId: userId, projectId, orgId: access.orgId });
  res.status(204).end();
});

projectsRouter.post('/:projectId/transfer', async (req, res) => {
  const projectId = param(req.params.projectId);
  const access = await authorizeProject(req, projectId, 'project:delete');
  const { userId } = z.object({ userId: z.string().max(64) }).parse(req.body);
  const target = await prisma.projectMember.findUnique({ where: { projectId_userId: { projectId, userId } } });
  if (!target) throw badRequest('New owner must already be a project member');
  await prisma.$transaction([
    prisma.project.update({ where: { id: projectId }, data: { ownerId: userId } }),
    prisma.projectMember.update({ where: { projectId_userId: { projectId, userId } }, data: { role: 'OWNER' } }),
  ]);
  await audit(req, { action: 'project.transfer', entityType: 'Project', entityId: projectId, projectId, orgId: access.orgId, metadata: { to: userId } });
  res.json({ ok: true });
});

projectsRouter.get('/:projectId/audit', async (req, res) => {
  const projectId = param(req.params.projectId);
  await authorizeProject(req, projectId, 'audit:read');
  const { limit, offset } = paginationSchema.parse(req.query);
  const logs = await prisma.auditLog.findMany({
    where: { projectId },
    include: { user: { select: { id: true, name: true, email: true } } },
    orderBy: { createdAt: 'desc' },
    take: limit,
    skip: offset,
  });
  res.json({ logs: logs.map((l) => ({ ...l, id: l.id.toString() })) });
});

/* ─── Environments ─────────────────────────────────────────────────────── */

projectsRouter.get('/:projectId/environments', async (req, res) => {
  const projectId = param(req.params.projectId);
  await authorizeProject(req, projectId, 'project:read');
  const environments = await prisma.environment.findMany({
    where: { projectId },
    include: { _count: { select: { objects: true, sensors: true, layers: true, simConfigs: true } } },
    orderBy: { createdAt: 'asc' },
  });
  res.json({ environments });
});

projectsRouter.post('/:projectId/environments', async (req, res) => {
  const projectId = param(req.params.projectId);
  const access = await authorizeProject(req, projectId, 'environment:write');
  const input = createEnvironmentSchema.parse(req.body);
  const env = await prisma.environment.create({ data: { ...input, projectId } });
  await audit(req, { action: 'environment.create', entityType: 'Environment', entityId: env.id, projectId, orgId: access.orgId });
  res.status(201).json({ environment: env });
});

export const environmentsRouter = Router();

environmentsRouter.get('/:envId', async (req, res) => {
  const { env, access } = await authorizeEnvironment(req, param(req.params.envId), 'project:read');
  const project = await prisma.project.findUniqueOrThrow({ where: { id: env.projectId }, select: { id: true, name: true, kind: true, archived: true } });
  const counts = await prisma.sceneObject.groupBy({ by: ['type'], where: { environmentId: env.id }, _count: true });
  const layers = await prisma.sceneObject.groupBy({ by: ['layer'], where: { environmentId: env.id }, _count: true });
  res.json({
    environment: env,
    project,
    myRole: access.role,
    objectCounts: Object.fromEntries(counts.map((c) => [c.type, c._count])),
    sceneLayers: layers.map((l) => ({ name: l.layer, count: l._count })),
  });
});

environmentsRouter.patch('/:envId', async (req, res) => {
  const { env, access } = await authorizeEnvironment(req, param(req.params.envId), 'environment:write');
  const input = updateEnvironmentSchema.parse(req.body);
  const updated = await prisma.environment.update({ where: { id: env.id }, data: input });
  await audit(req, { action: 'environment.update', entityType: 'Environment', entityId: env.id, projectId: access.projectId, orgId: access.orgId, metadata: { fields: Object.keys(input) } });
  res.json({ environment: updated });
});

environmentsRouter.delete('/:envId', async (req, res) => {
  const { env, access } = await authorizeEnvironment(req, param(req.params.envId), 'project:delete');
  await prisma.environment.delete({ where: { id: env.id } });
  await audit(req, { action: 'environment.delete', entityType: 'Environment', entityId: env.id, projectId: access.projectId, orgId: access.orgId });
  res.status(204).end();
});
