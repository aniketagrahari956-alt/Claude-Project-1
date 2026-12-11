import { SignJWT, jwtVerify } from 'jose';
import type { Response } from 'express';
import { config } from '../config';
import { prisma } from '../db';
import { randomToken, sha256 } from './crypto';

const secret = new TextEncoder().encode(config.JWT_SECRET);
export const ACCESS_TTL_S = 15 * 60;
export const REFRESH_TTL_S = 14 * 24 * 3600;
export const ACCESS_COOKIE = 'dt_access';
export const REFRESH_COOKIE = 'dt_refresh';
const ISSUER = 'digital-twin-api';

export interface AccessClaims {
  sub: string;
  role: 'USER' | 'ADMIN';
  sid: string;
}

export async function signAccessToken(c: AccessClaims): Promise<string> {
  return new SignJWT({ role: c.role, sid: c.sid })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(c.sub)
    .setIssuer(ISSUER)
    .setAudience('access')
    .setIssuedAt()
    .setExpirationTime(`${ACCESS_TTL_S}s`)
    .sign(secret);
}

export async function verifyAccessToken(token: string): Promise<AccessClaims | null> {
  try {
    const { payload } = await jwtVerify(token, secret, { issuer: ISSUER, audience: 'access', algorithms: ['HS256'] });
    if (typeof payload.sub !== 'string') return null;
    return { sub: payload.sub, role: payload.role === 'ADMIN' ? 'ADMIN' : 'USER', sid: String(payload.sid ?? '') };
  } catch {
    return null;
  }
}

/** Single-use, 60 s WebSocket tickets (the WS upgrade cannot carry our SameSite cookies cross-origin). */
export async function signWsTicket(userId: string): Promise<string> {
  return new SignJWT({ jti: randomToken(12) })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(userId)
    .setIssuer(ISSUER)
    .setAudience('ws')
    .setIssuedAt()
    .setExpirationTime('60s')
    .sign(secret);
}

const usedTickets = new Map<string, number>();
export async function consumeWsTicket(ticket: string): Promise<string | null> {
  try {
    const { payload } = await jwtVerify(ticket, secret, { issuer: ISSUER, audience: 'ws', algorithms: ['HS256'] });
    const jti = String(payload.jti ?? '');
    if (!jti || usedTickets.has(jti) || typeof payload.sub !== 'string') return null;
    const now = Date.now();
    usedTickets.set(jti, now + 120_000);
    for (const [k, exp] of usedTickets) if (exp < now) usedTickets.delete(k);
    return payload.sub;
  } catch {
    return null;
  }
}

/** Creates a refresh-token session. familyId groups rotated tokens for reuse detection. */
export async function createSession(userId: string, meta: { ua?: string; ip?: string }, familyId?: string) {
  const token = randomToken(48);
  const session = await prisma.session.create({
    data: {
      userId,
      tokenHash: sha256(token),
      familyId: familyId ?? randomToken(12),
      expiresAt: new Date(Date.now() + REFRESH_TTL_S * 1000),
      userAgent: meta.ua?.slice(0, 300),
      ip: meta.ip,
    },
  });
  return { token, session };
}

export function setAuthCookies(res: Response, access: string, refresh: string) {
  const base = { httpOnly: true, secure: config.COOKIE_SECURE, sameSite: 'lax' as const };
  res.cookie(ACCESS_COOKIE, access, { ...base, path: '/', maxAge: ACCESS_TTL_S * 1000 });
  res.cookie(REFRESH_COOKIE, refresh, { ...base, path: '/api/auth', maxAge: REFRESH_TTL_S * 1000 });
}

export function clearAuthCookies(res: Response) {
  const base = { httpOnly: true, secure: config.COOKIE_SECURE, sameSite: 'lax' as const };
  res.clearCookie(ACCESS_COOKIE, { ...base, path: '/' });
  res.clearCookie(REFRESH_COOKIE, { ...base, path: '/api/auth' });
}
