import { Router } from 'express';
import { z } from 'zod';
import { ORG_ROLES, addOrgMemberSchema, createOrgSchema } from '@dt/shared';
import { prisma } from '../db';
import { audit } from '../lib/audit';
import { badRequest, notFound } from '../lib/errors';
import { param, slugify } from '../lib/util';
import { requireOrgRole } from './access';

export const orgsRouter = Router();

orgsRouter.get('/', async (req, res) => {
  const orgs = await prisma.organization.findMany({
    where: req.user!.role === 'ADMIN' ? {} : { members: { some: { userId: req.user!.id } } },
    include: {
      members: { where: { userId: req.user!.id }, select: { role: true } },
      _count: { select: { members: true, projects: true } },
    },
    orderBy: { name: 'asc' },
  });
  res.json({
    organizations: orgs.map((o) => ({
      id: o.id,
      name: o.name,
      slug: o.slug,
      role: o.members[0]?.role ?? null,
      memberCount: o._count.members,
      projectCount: o._count.projects,
    })),
  });
});

orgsRouter.post('/', async (req, res) => {
  const input = createOrgSchema.parse(req.body);
  const org = await prisma.organization.create({
    data: {
      name: input.name,
      slug: `${slugify(input.name)}-${Date.now().toString(36)}`,
      members: { create: { userId: req.user!.id, role: 'OWNER' } },
    },
  });
  await audit(req, { action: 'org.create', entityType: 'Organization', entityId: org.id, orgId: org.id });
  res.status(201).json({ organization: org });
});

orgsRouter.get('/:orgId', async (req, res) => {
  const orgId = param(req.params.orgId);
  const role = await requireOrgRole(req, orgId, ['OWNER', 'ADMIN', 'MEMBER']);
  const org = await prisma.organization.findUnique({
    where: { id: orgId },
    include: {
      members: { include: { user: { select: { id: true, email: true, name: true } } }, orderBy: { createdAt: 'asc' } },
      _count: { select: { projects: true } },
    },
  });
  if (!org) throw notFound('Organization');
  res.json({
    organization: {
      id: org.id,
      name: org.name,
      slug: org.slug,
      role,
      projectCount: org._count.projects,
      members: org.members.map((m) => ({ ...m.user, role: m.role, joinedAt: m.createdAt })),
    },
  });
});

orgsRouter.patch('/:orgId', async (req, res) => {
  const orgId = param(req.params.orgId);
  await requireOrgRole(req, orgId, ['OWNER', 'ADMIN']);
  const input = createOrgSchema.parse(req.body);
  const org = await prisma.organization.update({ where: { id: orgId }, data: { name: input.name } });
  await audit(req, { action: 'org.update', entityType: 'Organization', entityId: orgId, orgId });
  res.json({ organization: org });
});

orgsRouter.post('/:orgId/members', async (req, res) => {
  const orgId = param(req.params.orgId);
  const myRole = await requireOrgRole(req, orgId, ['OWNER', 'ADMIN']);
  const input = addOrgMemberSchema.parse(req.body);
  if (input.role === 'OWNER' && myRole !== 'OWNER') throw badRequest('Only owners can add owners');
  const user = await prisma.user.findUnique({ where: { email: input.email } });
  if (!user) throw notFound('User with that email');
  const m = await prisma.orgMember.upsert({
    where: { orgId_userId: { orgId, userId: user.id } },
    create: { orgId, userId: user.id, role: input.role },
    update: { role: input.role },
  });
  await audit(req, { action: 'org.member_add', entityType: 'OrgMember', entityId: user.id, orgId, metadata: { role: input.role } });
  res.status(201).json({ member: { id: user.id, email: user.email, name: user.name, role: m.role } });
});

orgsRouter.patch('/:orgId/members/:userId', async (req, res) => {
  const orgId = param(req.params.orgId);
  const userId = param(req.params.userId);
  const myRole = await requireOrgRole(req, orgId, ['OWNER', 'ADMIN']);
  const { role } = z.object({ role: z.enum(ORG_ROLES) }).parse(req.body);
  const target = await prisma.orgMember.findUnique({ where: { orgId_userId: { orgId, userId } } });
  if (!target) throw notFound('Member');
  if ((target.role === 'OWNER' || role === 'OWNER') && myRole !== 'OWNER') throw badRequest('Only owners can change owner roles');
  if (target.role === 'OWNER' && role !== 'OWNER') await assertAnotherOwner(orgId, userId);
  await prisma.orgMember.update({ where: { orgId_userId: { orgId, userId } }, data: { role } });
  await audit(req, { action: 'org.member_role', entityType: 'OrgMember', entityId: userId, orgId, metadata: { role } });
  res.json({ ok: true });
});

orgsRouter.delete('/:orgId/members/:userId', async (req, res) => {
  const orgId = param(req.params.orgId);
  const userId = param(req.params.userId);
  const self = userId === req.user!.id;
  const myRole = self
    ? await requireOrgRole(req, orgId, ['OWNER', 'ADMIN', 'MEMBER'])
    : await requireOrgRole(req, orgId, ['OWNER', 'ADMIN']);
  const target = await prisma.orgMember.findUnique({ where: { orgId_userId: { orgId, userId } } });
  if (!target) throw notFound('Member');
  if (target.role === 'OWNER') {
    if (!self && myRole !== 'OWNER') throw badRequest('Only owners can remove owners');
    await assertAnotherOwner(orgId, userId);
  }
  await prisma.orgMember.delete({ where: { orgId_userId: { orgId, userId } } });
  await audit(req, { action: 'org.member_remove', entityType: 'OrgMember', entityId: userId, orgId });
  res.status(204).end();
});

async function assertAnotherOwner(orgId: string, excludingUserId: string) {
  const owners = await prisma.orgMember.count({ where: { orgId, role: 'OWNER', NOT: { userId: excludingUserId } } });
  if (owners === 0) throw badRequest('An organization must keep at least one owner');
}
