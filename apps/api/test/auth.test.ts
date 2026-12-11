import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { prisma } from '../src/db';
import { app, client, resetDb, signup } from './helpers';

beforeAll(resetDb);

describe('authentication', () => {
  it('first registered user becomes platform admin, later users do not', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    expect(a.user.role).toBe('ADMIN');
    expect(b.user.role).toBe('USER');
  });

  it('creates a personal organization owned by the new user', async () => {
    const { c } = await signup('Carol', { organizationName: 'Carol Labs' });
    const me = await c.get('/api/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.organizations).toEqual([expect.objectContaining({ name: 'Carol Labs', role: 'OWNER' })]);
  });

  it('sets HttpOnly, SameSite=Lax cookies and never returns the password hash', async () => {
    const c = client();
    const res = await c.post('/api/auth/register', { email: 'cookie@example.com', name: 'Cookie', password: 'Password1234' });
    expect(res.status).toBe(201);
    const cookies = res.headers['set-cookie'] as unknown as string[];
    expect(cookies.some((x) => x.startsWith('dt_access=') && /HttpOnly/i.test(x) && /SameSite=Lax/i.test(x))).toBe(true);
    expect(cookies.some((x) => x.startsWith('dt_refresh=') && /Path=\/api\/auth/.test(x))).toBe(true);
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|scrypt/);
  });

  it('stores passwords hashed with scrypt', async () => {
    const u = await prisma.user.findUniqueOrThrow({ where: { email: 'cookie@example.com' } });
    expect(u.passwordHash).toMatch(/^scrypt\$/);
    expect(u.passwordHash).not.toContain('Password1234');
  });

  it('rejects duplicate emails (case-insensitive) and weak passwords', async () => {
    const c = client();
    expect((await c.post('/api/auth/register', { email: 'COOKIE@example.com', name: 'X', password: 'Password1234' })).status).toBe(409);
    const weak = await c.post('/api/auth/register', { email: 'weak@example.com', name: 'X', password: 'password' });
    expect(weak.status).toBe(400);
    expect(weak.body.error.code).toBe('validation_error');
  });

  it('login succeeds with correct credentials and fails generically otherwise', async () => {
    const c = client();
    const ok = await c.post('/api/auth/login', { email: 'cookie@example.com', password: 'Password1234' });
    expect(ok.status).toBe(200);
    const bad = await client().post('/api/auth/login', { email: 'cookie@example.com', password: 'WrongPass123' });
    const none = await client().post('/api/auth/login', { email: 'nobody@example.com', password: 'WrongPass123' });
    expect(bad.status).toBe(401);
    expect(none.status).toBe(401);
    expect(bad.body.error.message).toBe(none.body.error.message);
    const failed = await prisma.auditLog.count({ where: { action: 'user.login_failed' } });
    expect(failed).toBeGreaterThanOrEqual(2);
  });

  it('protected routes require authentication', async () => {
    const res = await request(app()).get('/api/projects');
    expect(res.status).toBe(401);
    const forged = await request(app()).get('/api/projects').set('Authorization', 'Bearer eyJhbGciOiJub25lIn0.eyJzdWIiOiJ4In0.');
    expect(forged.status).toBe(401);
  });

  it('accepts Bearer tokens for API clients', async () => {
    const res = await client().post('/api/auth/login', { email: 'cookie@example.com', password: 'Password1234' });
    const me = await request(app()).get('/api/auth/me').set('Authorization', `Bearer ${res.body.accessToken}`);
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe('cookie@example.com');
  });

  it('rotates refresh tokens and detects reuse (revokes the family)', async () => {
    const c = client();
    const login = await c.post('/api/auth/login', { email: 'cookie@example.com', password: 'Password1234' });
    const firstRefresh = (login.headers['set-cookie'] as unknown as string[]).find((x) => x.startsWith('dt_refresh='))!.split(';')[0]!.split('=')[1]!;
    const r1 = await c.post('/api/auth/refresh');
    expect(r1.status).toBe(200);
    // replaying the old token = theft signal
    const replay = await client().agent.post('/api/auth/refresh').set('Origin', 'http://localhost:3000').send({ refreshToken: firstRefresh });
    expect(replay.status).toBe(401);
    // the legitimately rotated token is now revoked too
    const r2 = await c.post('/api/auth/refresh');
    expect(r2.status).toBe(401);
    expect(await prisma.auditLog.count({ where: { action: 'auth.refresh_reuse_detected' } })).toBe(1);
  });

  it('logout revokes the session', async () => {
    const c = client();
    await c.post('/api/auth/login', { email: 'cookie@example.com', password: 'Password1234' });
    expect((await c.post('/api/auth/logout')).status).toBe(204);
    expect((await c.post('/api/auth/refresh')).status).toBe(401);
  });

  it('password change requires the current password and revokes other sessions', async () => {
    const { c, email } = await signup('Pw');
    const other = client();
    await other.post('/api/auth/login', { email, password: 'Password1234' });
    expect((await c.patch('/api/auth/me', { newPassword: 'NewPassword999', currentPassword: 'nope' })).status).toBe(400);
    expect((await c.patch('/api/auth/me', { newPassword: 'NewPassword999', currentPassword: 'Password1234' })).status).toBe(200);
    expect((await other.post('/api/auth/refresh')).status).toBe(401);
    expect((await client().post('/api/auth/login', { email, password: 'NewPassword999' })).status).toBe(200);
  });

  it('disabled users cannot log in and their tokens stop working', async () => {
    const { c, user, email } = await signup('Disabled');
    await prisma.user.update({ where: { id: user.id }, data: { disabled: true } });
    expect((await c.get('/api/auth/me')).status).toBe(401);
    expect((await client().post('/api/auth/login', { email, password: 'Password1234' })).status).toBe(401);
  });

  it('rejects cross-origin state-changing requests with cookies (CSRF)', async () => {
    const { c } = await signup('Csrf');
    const res = await c.agent.post('/api/orgs').set('Origin', 'https://evil.example').send({ name: 'Evil' });
    expect(res.status).toBe(403);
    const ok = await c.post('/api/orgs', { name: 'Good' });
    expect(ok.status).toBe(201);
  });

  it('issues single-use websocket tickets', async () => {
    const { c } = await signup('Ws');
    const res = await c.post('/api/auth/ws-ticket');
    expect(res.status).toBe(200);
    const { consumeWsTicket } = await import('../src/lib/tokens');
    expect(await consumeWsTicket(res.body.ticket)).toBeTruthy();
    expect(await consumeWsTicket(res.body.ticket)).toBeNull();
  });

  it('rejects malformed JSON with 400', async () => {
    const res = await request(app()).post('/api/auth/login').set('Content-Type', 'application/json').send('{bad');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('bad_json');
  });
});
