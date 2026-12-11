import { Router } from 'express';
import { loginSchema, registerSchema, updateProfileSchema } from '@dt/shared';
import { prisma } from '../db';
import { audit } from '../lib/audit';
import { getDummyHash, hashPassword, sha256, verifyPassword } from '../lib/crypto';
import { badRequest, conflict, unauthorized } from '../lib/errors';
import {
  REFRESH_COOKIE,
  clearAuthCookies,
  createSession,
  setAuthCookies,
  signAccessToken,
  signWsTicket,
} from '../lib/tokens';
import { requireAuth } from '../middleware/auth';
import { authLimiter } from '../middleware/security';
import { slugify } from '../lib/util';

export const authRouter = Router();

function publicUser(u: { id: string; email: string; name: string; role: string; createdAt: Date }) {
  return { id: u.id, email: u.email, name: u.name, role: u.role, createdAt: u.createdAt };
}

async function issue(res: import('express').Response, user: { id: string; role: 'USER' | 'ADMIN' }, meta: { ua?: string; ip?: string }, familyId?: string) {
  const { token, session } = await createSession(user.id, meta, familyId);
  const access = await signAccessToken({ sub: user.id, role: user.role, sid: session.id });
  setAuthCookies(res, access, token);
  return { access, session };
}

authRouter.post('/register', authLimiter, async (req, res) => {
  const input = registerSchema.parse(req.body);
  const existing = await prisma.user.findUnique({ where: { email: input.email } });
  if (existing) throw conflict('An account with this email already exists');
  const passwordHash = await hashPassword(input.password);
  // First user of the platform becomes system administrator (bootstrap).
  const isFirst = (await prisma.user.count()) === 0;
  const orgName = input.organizationName ?? `${input.name}'s Organization`;
  const user = await prisma.$transaction(async (tx) => {
    const u = await tx.user.create({
      data: { email: input.email, name: input.name, passwordHash, role: isFirst ? 'ADMIN' : 'USER' },
    });
    const org = await tx.organization.create({
      data: { name: orgName, slug: `${slugify(orgName)}-${u.id.slice(-6)}`, members: { create: { userId: u.id, role: 'OWNER' } } },
    });
    await audit(req, { action: 'user.register', entityType: 'User', entityId: u.id, orgId: org.id, userId: u.id }, tx);
    return u;
  });
  const { access } = await issue(res, user, { ua: req.get('user-agent'), ip: req.ip });
  res.status(201).json({ user: publicUser(user), accessToken: access });
});

authRouter.post('/login', authLimiter, async (req, res) => {
  const input = loginSchema.parse(req.body);
  const user = await prisma.user.findUnique({ where: { email: input.email } });
  // verify against a dummy hash when the user doesn't exist (timing equalisation)
  const ok = await verifyPassword(input.password, user?.passwordHash ?? (await getDummyHash()));
  if (!user || !ok || user.disabled) {
    await audit(req, { action: 'user.login_failed', entityType: 'User', entityId: user?.id ?? null, metadata: { email: input.email }, userId: user?.id ?? null });
    throw unauthorized('Invalid email or password');
  }
  await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
  const { access } = await issue(res, user, { ua: req.get('user-agent'), ip: req.ip });
  await audit(req, { action: 'user.login', entityType: 'User', entityId: user.id, userId: user.id });
  res.json({ user: publicUser(user), accessToken: access });
});

/**
 * Refresh-token rotation with reuse detection: presenting an already-rotated
 * token revokes the whole token family (likely theft).
 */
authRouter.post('/refresh', authLimiter, async (req, res) => {
  const token = (req.cookies as Record<string, string>)[REFRESH_COOKIE] ?? (req.body?.refreshToken as string | undefined);
  if (!token || typeof token !== 'string') throw unauthorized('No refresh token');
  const session = await prisma.session.findUnique({ where: { tokenHash: sha256(token) }, include: { user: true } });
  if (!session) {
    clearAuthCookies(res);
    throw unauthorized('Invalid refresh token');
  }
  if (session.revokedAt) {
    if (session.replacedBy) {
      await prisma.session.updateMany({ where: { familyId: session.familyId, revokedAt: null }, data: { revokedAt: new Date() } });
      await audit(req, { action: 'auth.refresh_reuse_detected', entityType: 'Session', entityId: session.id, userId: session.userId });
    }
    clearAuthCookies(res);
    throw unauthorized('Refresh token revoked');
  }
  if (session.expiresAt < new Date() || session.user.disabled) {
    clearAuthCookies(res);
    throw unauthorized('Session expired');
  }
  const { access, session: next } = await issue(res, session.user, { ua: req.get('user-agent'), ip: req.ip }, session.familyId);
  await prisma.session.update({ where: { id: session.id }, data: { revokedAt: new Date(), replacedBy: next.id } });
  res.json({ user: publicUser(session.user), accessToken: access });
});

authRouter.post('/logout', async (req, res) => {
  const token = (req.cookies as Record<string, string>)[REFRESH_COOKIE];
  if (token) {
    const s = await prisma.session.findUnique({ where: { tokenHash: sha256(token) } });
    if (s) await prisma.session.updateMany({ where: { familyId: s.familyId, revokedAt: null }, data: { revokedAt: new Date() } });
  }
  clearAuthCookies(res);
  res.status(204).end();
});

authRouter.get('/me', requireAuth, async (req, res) => {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: req.user!.id },
    include: { orgMemberships: { include: { org: true } } },
  });
  res.json({
    user: publicUser(user),
    organizations: user.orgMemberships.map((m) => ({ id: m.org.id, name: m.org.name, slug: m.org.slug, role: m.role })),
  });
});

authRouter.patch('/me', requireAuth, async (req, res) => {
  const input = updateProfileSchema.parse(req.body);
  const data: { name?: string; passwordHash?: string } = {};
  if (input.name) data.name = input.name;
  if (input.newPassword) {
    const user = await prisma.user.findUniqueOrThrow({ where: { id: req.user!.id } });
    if (!input.currentPassword || !(await verifyPassword(input.currentPassword, user.passwordHash))) {
      throw badRequest('Current password is incorrect');
    }
    data.passwordHash = await hashPassword(input.newPassword);
  }
  const user = await prisma.user.update({ where: { id: req.user!.id }, data });
  if (data.passwordHash) {
    // revoke all other sessions after a password change
    await prisma.session.updateMany({
      where: { userId: user.id, revokedAt: null, NOT: { id: req.user!.sessionId } },
      data: { revokedAt: new Date() },
    });
    await audit(req, { action: 'user.password_change', entityType: 'User', entityId: user.id });
  }
  res.json({ user: publicUser(user) });
});

authRouter.get('/sessions', requireAuth, async (req, res) => {
  const sessions = await prisma.session.findMany({
    where: { userId: req.user!.id, revokedAt: null, expiresAt: { gt: new Date() } },
    select: { id: true, createdAt: true, userAgent: true, ip: true, expiresAt: true },
    orderBy: { createdAt: 'desc' },
  });
  res.json({ sessions: sessions.map((s) => ({ ...s, current: s.id === req.user!.sessionId })) });
});

authRouter.post('/sessions/revoke-all', requireAuth, async (req, res) => {
  await prisma.session.updateMany({ where: { userId: req.user!.id, revokedAt: null }, data: { revokedAt: new Date() } });
  await audit(req, { action: 'user.sessions_revoked', entityType: 'User', entityId: req.user!.id });
  clearAuthCookies(res);
  res.status(204).end();
});

authRouter.post('/ws-ticket', requireAuth, async (req, res) => {
  res.json({ ticket: await signWsTicket(req.user!.id) });
});
