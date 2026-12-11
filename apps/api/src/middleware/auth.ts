import type { NextFunction, Request, Response } from 'express';
import { prisma } from '../db';
import { forbidden, unauthorized } from '../lib/errors';
import { ACCESS_COOKIE, verifyAccessToken } from '../lib/tokens';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: 'USER' | 'ADMIN';
  sessionId: string;
}

declare module 'express-serve-static-core' {
  interface Request {
    user?: AuthUser;
  }
}

function extractToken(req: Request): string | null {
  const h = req.headers.authorization;
  if (h?.startsWith('Bearer ')) return h.slice(7);
  const c = (req.cookies as Record<string, string> | undefined)?.[ACCESS_COOKIE];
  return c ?? null;
}

/**
 * Verifies the access token and re-checks the user record on every request so
 * that disabling a user or revoking their session takes effect immediately.
 */
export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const token = extractToken(req);
  if (!token) return next(unauthorized());
  const claims = await verifyAccessToken(token);
  if (!claims) return next(unauthorized('Invalid or expired token'));
  const user = await prisma.user.findUnique({
    where: { id: claims.sub },
    select: { id: true, email: true, name: true, role: true, disabled: true },
  });
  if (!user || user.disabled) return next(unauthorized('Account unavailable'));
  if (claims.sid) {
    const s = await prisma.session.findUnique({ where: { id: claims.sid }, select: { revokedAt: true, userId: true } });
    // a revoked session invalidates its access tokens too (logout everywhere)
    if (!s || s.userId !== user.id || (s.revokedAt && s.revokedAt.getTime() < Date.now() - 30_000)) {
      return next(unauthorized('Session ended'));
    }
  }
  req.user = { id: user.id, email: user.email, name: user.name, role: user.role, sessionId: claims.sid };
  next();
}

export function requireAdmin(req: Request, _res: Response, next: NextFunction) {
  if (req.user?.role !== 'ADMIN') return next(forbidden('Administrator role required'));
  next();
}
