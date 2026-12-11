import request from 'supertest';
import type { Express } from 'express';
import { createApp } from '../src/app';
import { prisma } from '../src/db';

export const ORIGIN = 'http://localhost:3000';
let appInstance: Express | null = null;
export function app() {
  appInstance ??= createApp();
  return appInstance;
}

/** Truncates every application table (fast reset between test files). */
export async function resetDb() {
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public'
      AND tablename NOT IN ('_prisma_migrations', 'spatial_ref_sys')`;
  if (tables.length) {
    await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`);
  }
}

/** Cookie-keeping client that sends a same-site Origin header like a browser. */
export function client() {
  const agent = request.agent(app());
  const wrap = (r: request.Test) => r.set('Origin', ORIGIN);
  return {
    agent,
    get: (url: string) => wrap(agent.get(url)),
    post: (url: string, body?: object) => wrap(agent.post(url)).send(body ?? {}),
    patch: (url: string, body?: object) => wrap(agent.patch(url)).send(body ?? {}),
    put: (url: string, body?: object) => wrap(agent.put(url)).send(body ?? {}),
    delete: (url: string) => wrap(agent.delete(url)),
    upload: (url: string, field: string, buf: Buffer, filename: string, fields: Record<string, string> = {}) => {
      let r = wrap(agent.post(url));
      for (const [k, v] of Object.entries(fields)) r = r.field(k, v);
      return r.attach(field, buf, filename);
    },
  };
}

export type Client = ReturnType<typeof client>;

let counter = 0;
export async function signup(name = 'User', extra: Record<string, string> = {}) {
  const c = client();
  const email = `${name.toLowerCase().replace(/\W/g, '')}${++counter}${Date.now()}@example.com`;
  const res = await c.post('/api/auth/register', { email, name, password: 'Password1234', ...extra });
  if (res.status !== 201) throw new Error(`signup failed: ${res.status} ${JSON.stringify(res.body)}`);
  const me = await c.get('/api/auth/me');
  return { c, user: res.body.user as { id: string; email: string; role: string }, email, orgId: me.body.organizations[0].id as string };
}

export async function createProject(c: Client, orgId: string, extra: object = {}) {
  const res = await c.post('/api/projects', { organizationId: orgId, name: 'Test City', latitude: 40.0, longitude: -74.0, ...extra });
  if (res.status !== 201) throw new Error(`project create failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { project: res.body.project, envId: res.body.project.environments[0].id as string };
}

/** A grid of two-way roads in local coordinates. */
export function roadGrid(n = 3, block = 120) {
  const span = (n - 1) * block;
  const roads = [];
  for (let i = 0; i < n; i++) {
    const c = i * block - span / 2;
    roads.push({ type: 'ROAD', name: `H${i}`, geometry: [{ x: -span / 2, z: c }, { x: span / 2, z: c }], properties: { lanes: 2, speedLimitKmh: 50 } });
    roads.push({ type: 'ROAD', name: `V${i}`, geometry: [{ x: c, z: -span / 2 }, { x: c, z: span / 2 }], properties: { lanes: 2, speedLimitKmh: 50 } });
  }
  return roads;
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
