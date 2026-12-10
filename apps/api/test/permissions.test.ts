import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/db';
import { createProject, resetDb, signup } from './helpers';

let owner: Awaited<ReturnType<typeof signup>>;
let stranger: Awaited<ReturnType<typeof signup>>;
let viewer: Awaited<ReturnType<typeof signup>>;
let editor: Awaited<ReturnType<typeof signup>>;
let projectId: string;
let envId: string;

beforeAll(async () => {
  await resetDb();
  await signup('Admin'); // first user = platform admin
  owner = await signup('Owner');
  stranger = await signup('Stranger');
  viewer = await signup('Viewer');
  editor = await signup('Editor');
  const p = await createProject(owner.c, owner.orgId);
  projectId = p.project.id;
  envId = p.envId;
  expect((await owner.c.post(`/api/projects/${projectId}/members`, { email: viewer.email, role: 'VIEWER' })).status).toBe(201);
  expect((await owner.c.post(`/api/projects/${projectId}/members`, { email: editor.email, role: 'EDITOR' })).status).toBe(201);
});

describe('project isolation and RBAC', () => {
  it('non-members get 404 (no existence leak) on every project-scoped resource', async () => {
    const { c } = stranger;
    expect((await c.get(`/api/projects/${projectId}`)).status).toBe(404);
    expect((await c.get(`/api/environments/${envId}`)).status).toBe(404);
    expect((await c.get(`/api/environments/${envId}/objects`)).status).toBe(404);
    expect((await c.post(`/api/environments/${envId}/objects`, { type: 'TREE', name: 't' })).status).toBe(404);
    expect((await c.get(`/api/environments/${envId}/sensors`)).status).toBe(404);
    expect((await c.get(`/api/analytics/projects/${projectId}`)).status).toBe(404);
    const list = await c.get('/api/projects');
    expect(list.body.projects.map((p: { id: string }) => p.id)).not.toContain(projectId);
  });

  it('viewers can read but not write', async () => {
    const { c } = viewer;
    expect((await c.get(`/api/projects/${projectId}`)).body.project.myRole).toBe('VIEWER');
    expect((await c.get(`/api/environments/${envId}/objects`)).status).toBe(200);
    expect((await c.post(`/api/environments/${envId}/objects`, { type: 'TREE', name: 't' })).status).toBe(403);
    expect((await c.patch(`/api/projects/${projectId}`, { name: 'Hacked' })).status).toBe(403);
    expect((await c.post(`/api/environments/${envId}/sensors`, { name: 's', type: 'TEMPERATURE' })).status).toBe(403);
    expect((await c.post(`/api/environments/${envId}/simulations`, { name: 's' })).status).toBe(403);
  });

  it('editors can edit content but not manage members or delete the project', async () => {
    const { c } = editor;
    expect((await c.post(`/api/environments/${envId}/objects`, { type: 'TREE', name: 'Oak' })).status).toBe(201);
    expect((await c.post(`/api/projects/${projectId}/members`, { email: stranger.email, role: 'VIEWER' })).status).toBe(403);
    expect((await c.delete(`/api/projects/${projectId}`)).status).toBe(403);
    expect((await c.get(`/api/projects/${projectId}/audit`)).status).toBe(403);
  });

  it('owners can read the project audit log', async () => {
    const res = await owner.c.get(`/api/projects/${projectId}/audit`);
    expect(res.status).toBe(200);
    expect(res.body.logs.map((l: { action: string }) => l.action)).toEqual(expect.arrayContaining(['project.create', 'project.member_add', 'object.create']));
  });

  it('organization members inherit VIEWER access to org projects', async () => {
    const member = await signup('OrgMember');
    expect((await member.c.get(`/api/projects/${projectId}`)).status).toBe(404);
    expect((await owner.c.post(`/api/orgs/${owner.orgId}/members`, { email: member.email, role: 'MEMBER' })).status).toBe(201);
    const res = await member.c.get(`/api/projects/${projectId}`);
    expect(res.status).toBe(200);
    expect(res.body.project.myRole).toBe('VIEWER');
  });

  it('organization admins inherit OWNER', async () => {
    const orgAdmin = await signup('OrgAdmin');
    await owner.c.post(`/api/orgs/${owner.orgId}/members`, { email: orgAdmin.email, role: 'ADMIN' });
    expect((await orgAdmin.c.get(`/api/projects/${projectId}`)).body.project.myRole).toBe('OWNER');
  });

  it('cannot create projects in an organization you do not belong to', async () => {
    const res = await stranger.c.post('/api/projects', { organizationId: owner.orgId, name: 'Intrusion', latitude: 1, longitude: 1 });
    expect(res.status).toBe(404);
  });

  it('the project owner cannot be removed or demoted', async () => {
    expect((await owner.c.delete(`/api/projects/${projectId}/members/${owner.user.id}`)).status).toBe(400);
    expect((await owner.c.patch(`/api/projects/${projectId}/members/${owner.user.id}`, { role: 'VIEWER' })).status).toBe(400);
  });

  it('an organization must keep at least one owner', async () => {
    expect((await owner.c.delete(`/api/orgs/${owner.orgId}/members/${owner.user.id}`)).status).toBe(400);
  });

  it('archived projects are read-only', async () => {
    expect((await owner.c.patch(`/api/projects/${projectId}`, { archived: true })).status).toBe(200);
    expect((await editor.c.post(`/api/environments/${envId}/objects`, { type: 'TREE', name: 'x' })).status).toBe(403);
    expect((await editor.c.get(`/api/environments/${envId}/objects`)).status).toBe(200);
    expect((await owner.c.patch(`/api/projects/${projectId}`, { archived: false })).status).toBe(200);
  });

  it('removing a member revokes access immediately', async () => {
    expect((await owner.c.delete(`/api/projects/${projectId}/members/${viewer.user.id}`)).status).toBe(204);
    expect((await viewer.c.get(`/api/projects/${projectId}`)).status).toBe(404);
  });

  it('system admin endpoints require the ADMIN role', async () => {
    expect((await owner.c.get('/api/admin/users')).status).toBe(403);
    const admin = await prisma.user.findFirstOrThrow({ where: { role: 'ADMIN' } });
    expect(admin).toBeTruthy();
  });

  it('ownership transfer requires membership and makes the target OWNER', async () => {
    expect((await owner.c.post(`/api/projects/${projectId}/transfer`, { userId: stranger.user.id })).status).toBe(400);
    expect((await owner.c.post(`/api/projects/${projectId}/transfer`, { userId: editor.user.id })).status).toBe(200);
    expect((await editor.c.get(`/api/projects/${projectId}`)).body.project.myRole).toBe('OWNER');
    const p = await prisma.project.findUniqueOrThrow({ where: { id: projectId } });
    expect(p.ownerId).toBe(editor.user.id);
  });
});
