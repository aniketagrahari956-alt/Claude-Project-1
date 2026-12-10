import express, { Router } from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { config, corsOrigins } from './config';
import { prisma } from './db';
import { errorHandler, notFoundHandler } from './lib/errors';
import { logger } from './logger';
import { requireAuth } from './middleware/auth';
import { globalLimiter, originCheck } from './middleware/security';
import { adminRouter } from './modules/admin';
import { analyticsRouter } from './modules/analytics';
import { assetsRouter } from './modules/assets';
import { authRouter } from './modules/auth';
import { gisRouter } from './modules/gis';
import { orgsRouter } from './modules/orgs';
import { environmentsRouter, projectsRouter } from './modules/projects';
import { sceneRouter } from './modules/scene';
import { ingestRouter, sensorsRouter } from './modules/sensors';
import { simulationsRouter } from './modules/simulations';

export function createApp() {
  const app = express();
  app.set('trust proxy', config.TRUST_PROXY);
  app.disable('x-powered-by');

  app.use(
    helmet({
      // API only serves JSON / binary assets; lock everything down
      contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
      crossOriginResourcePolicy: { policy: 'same-site' },
    }),
  );
  app.use(cors({ origin: corsOrigins, credentials: true }));
  if (config.NODE_ENV !== 'test') {
    app.use(pinoHttp({ logger, autoLogging: { ignore: (req) => req.url === '/api/health' } }));
  }
  app.use(cookieParser());
  app.use(express.json({ limit: '5mb' }));
  app.use(originCheck);
  app.use('/api', globalLimiter);

  app.get('/api/health', async (_req, res) => {
    let db = 'ok';
    try {
      await prisma.$queryRaw`SELECT 1`;
    } catch {
      db = 'error';
    }
    res.status(db === 'ok' ? 200 : 503).json({ status: db === 'ok' ? 'ok' : 'degraded', db, time: new Date().toISOString() });
  });

  // Unauthenticated (device-key authenticated) ingestion endpoint
  app.use('/api/ingest', ingestRouter);
  app.use('/api/auth', authRouter);

  const authed = Router();
  authed.use(requireAuth);
  authed.use('/orgs', orgsRouter);
  authed.use('/projects', projectsRouter);
  authed.use('/environments', environmentsRouter);
  authed.use('/', sceneRouter);
  authed.use('/', gisRouter);
  authed.use('/', sensorsRouter);
  authed.use('/', simulationsRouter);
  authed.use('/', assetsRouter);
  authed.use('/analytics', analyticsRouter);
  authed.use('/admin', adminRouter);
  app.use('/api', authed);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
