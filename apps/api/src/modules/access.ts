/**
 * Central authorization. Every project-scoped resource is resolved to its
 * owning project, then the caller's effective role is checked against the
 * RBAC matrix in @dt/shared.
 *
 * Callers without read access receive 404 (not 403) so that resource IDs
 * belonging to other tenants cannot be probed.
 */
import type { Request } from 'express';
import type { Prisma } from '@prisma/client';
import { effectiveProjectRole, projectRoleAllows, type ProjectAction, type ProjectRole } from '@dt/shared';
import { prisma } from '../db';
import { forbidden, notFound, unauthorized } from '../lib/errors';

export interface ProjectAccess {
  projectId: string;
  orgId: string;
  role: ProjectRole;
}

export async function resolveProjectRole(
  user: { id: string; role: 'USER' | 'ADMIN' },
  projectId: string,
): Promise<{ orgId: string; role: ProjectRole | null; archived: boolean } | null> {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: {
      orgId: true,
      archived: true,
      members: { where: { userId: user.id }, select: { role: true } },
      org: { select: { members: { where: { userId: user.id }, select: { role: true } } } },
    },
  });
  if (!project) return null;
  const role = effectiveProjectRole({
    systemRole: user.role,
    orgRole: project.org.members[0]?.role ?? null,
    projectRole: project.members[0]?.role ?? null,
  });
  return { orgId: project.orgId, role, archived: project.archived };
}

export async function authorizeProject(req: Request, projectId: string, action: ProjectAction): Promise<ProjectAccess> {
  if (!req.user) throw unauthorized();
  const r = await resolveProjectRole(req.user, projectId);
  if (!r || !projectRoleAllows(r.role, 'project:read')) throw notFound('Project');
  if (!projectRoleAllows(r.role, action)) throw forbidden();
  // archived projects are read-only except for un-archiving / deletion by owners
  if (r.archived && action !== 'project:read' && action !== 'project:update' && action !== 'project:delete' && action !== 'audit:read') {
    throw forbidden('Project is archived (read-only)');
  }
  return { projectId, orgId: r.orgId, role: r.role! };
}

export async function authorizeEnvironment(req: Request, environmentId: string, action: ProjectAction) {
  const env = await prisma.environment.findUnique({ where: { id: environmentId } });
  if (!env) throw notFound('Environment');
  const access = await authorizeProject(req, env.projectId, action).catch((e) => {
    throw e.status === 404 ? notFound('Environment') : e;
  });
  return { env, access };
}

async function viaEnvironment<T extends { environmentId: string }>(
  req: Request,
  entity: T | null,
  label: string,
  action: ProjectAction,
) {
  if (!entity) throw notFound(label);
  const { env, access } = await authorizeEnvironment(req, entity.environmentId, action).catch((e) => {
    throw e.status === 404 ? notFound(label) : e;
  });
  return { entity, env, access };
}

export const authorizeObject = async (req: Request, id: string, action: ProjectAction) =>
  viaEnvironment(req, await prisma.sceneObject.findUnique({ where: { id }, include: { building: true } }), 'Object', action);

export const authorizeSensor = async (req: Request, id: string, action: ProjectAction) =>
  viaEnvironment(req, await prisma.sensor.findUnique({ where: { id } }), 'Sensor', action);

export const authorizeAlert = async (req: Request, id: string, action: ProjectAction) =>
  viaEnvironment(req, await prisma.alert.findUnique({ where: { id } }), 'Alert', action);

export const authorizeLayer = async (req: Request, id: string, action: ProjectAction) =>
  viaEnvironment(req, await prisma.geoLayer.findUnique({ where: { id }, omit: { raster: true } }), 'Layer', action);

export const authorizeSimConfig = async (req: Request, id: string, action: ProjectAction) =>
  viaEnvironment(req, await prisma.simulationConfig.findUnique({ where: { id } }), 'Simulation', action);

export async function authorizeRun(req: Request, runId: string, action: ProjectAction) {
  const run = await prisma.simulationRun.findUnique({ where: { id: runId }, include: { config: true } });
  if (!run) throw notFound('Run');
  const r = await viaEnvironment(req, run.config, 'Run', action);
  return { run, ...r };
}

export async function authorizeAsset(req: Request, id: string, action: ProjectAction) {
  const asset = await prisma.asset.findUnique({ where: { id } });
  if (!asset) throw notFound('Asset');
  const access = await authorizeProject(req, asset.projectId, action).catch((e) => {
    throw e.status === 404 ? notFound('Asset') : e;
  });
  return { asset, access };
}

/** Prisma filter for projects the user can read. */
export function readableProjectsWhere(user: { id: string; role: 'USER' | 'ADMIN' }): Prisma.ProjectWhereInput {
  if (user.role === 'ADMIN') return {};
  return {
    OR: [{ members: { some: { userId: user.id } } }, { org: { members: { some: { userId: user.id } } } }],
  };
}

export async function requireOrgRole(req: Request, orgId: string, roles: ('OWNER' | 'ADMIN' | 'MEMBER')[]) {
  if (!req.user) throw unauthorized();
  if (req.user.role === 'ADMIN') return 'OWNER' as const;
  const m = await prisma.orgMember.findUnique({ where: { orgId_userId: { orgId, userId: req.user.id } } });
  if (!m) throw notFound('Organization');
  if (!roles.includes(m.role)) throw forbidden();
  return m.role;
}
