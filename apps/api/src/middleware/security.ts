import type { NextFunction, Request, Response } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { config, corsOrigins } from '../config';
import { forbidden } from '../lib/errors';

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CSRF defence for cookie-authenticated, state-changing requests: the
 * Origin (or Referer) header must match an allowed origin. Requests carrying
 * a Bearer token or device key (non-browser clients) are exempt because
 * browsers never attach those automatically.
 */
export function originCheck(req: Request, _res: Response, next: NextFunction) {
  if (SAFE.has(req.method)) return next();
  if (req.headers.authorization?.startsWith('Bearer ') || req.headers['x-sensor-key']) return next();
  const origin = req.headers.origin ?? (req.headers.referer ? safeOrigin(req.headers.referer) : undefined);
  if (!origin) {
    // non-browser clients without cookies are fine; browsers always send Origin on POST
    if (!req.headers.cookie) return next();
    return next(forbidden('Missing Origin header'));
  }
  const self = `${req.protocol}://${req.get('host')}`;
  if (origin === self || corsOrigins.includes(origin)) return next();
  next(forbidden('Cross-origin request rejected'));
}

function safeOrigin(url: string): string | undefined {
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
}

const isTest = config.NODE_ENV === 'test' && process.env.RATE_LIMIT_TEST !== '1';

export const globalLimiter = rateLimit({
  windowMs: 60_000,
  limit: 600,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skip: () => isTest,
  message: { error: { code: 'rate_limited', message: 'Too many requests, slow down' } },
});

/** Strict limiter for credential endpoints (brute-force protection). */
export const authLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: config.AUTH_RATE_LIMIT,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skip: () => isTest,
  message: { error: { code: 'rate_limited', message: 'Too many authentication attempts, try again later' } },
});

export const uploadLimiter = rateLimit({
  windowMs: 60_000,
  limit: 30,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skip: () => isTest,
  message: { error: { code: 'rate_limited', message: 'Too many uploads' } },
});

/** Device ingestion: keyed per sensor key rather than IP. */
export const ingestLimiter = rateLimit({
  windowMs: 60_000,
  limit: 240,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skip: () => isTest,
  keyGenerator: (req) => {
    const k = req.headers['x-sensor-key'];
    return typeof k === 'string' && k ? `key:${k.slice(0, 80)}` : ipKeyGenerator(req.ip ?? '');
  },
  message: { error: { code: 'rate_limited', message: 'Ingestion rate exceeded' } },
});
