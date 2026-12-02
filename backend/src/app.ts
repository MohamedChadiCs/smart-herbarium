import './utils/routeRegistry'; // must come first: records routes as they are declared
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { sql } from 'kysely';
import { env } from './config/env';
import { db } from './database/db';
import { requestId } from './middleware/requestId';
import { globalLimiter } from './middleware/rateLimit';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import { authRouter } from './modules/authentication/auth.routes';
import { usersRouter, rolesRouter } from './modules/users/users.routes';
import { institutionsRouter, herbariaRouter } from './modules/institutions/institutions.routes';
import { auditRouter } from './modules/audit/audit.routes';
import { taxonomyRouter } from './modules/taxonomy/taxonomy.routes';
import { specimensRouter, labelsRouter, scanRouter } from './modules/specimens/specimens.routes';
import { identificationsRouter } from './modules/identifications/identifications.routes';
import { filesRouter } from './modules/files/files.routes';
import { publicRouter } from './modules/codes/public.routes';
import { storageRouter } from './modules/storage/storage.routes';
import { loansRouter } from './modules/loans/loans.routes';
import { conservationRouter } from './modules/conservation/conservation.routes';
import { notificationsRouter } from './modules/notifications/notifications.routes';
import { projectsRouter } from './modules/projects/projects.routes';
import { observationsRouter } from './modules/observations/observations.routes';
import { gisRouter } from './modules/gis/gis.routes';
import { analyticsRouter } from './modules/analytics/analytics.routes';
import { reportsRouter } from './modules/reports/reports.routes';
import { searchRouter } from './modules/search/search.routes';
import { exportsRouter } from './modules/exports/exports.routes';
import { duplicateCheckRouter } from './modules/duplicates/duplicates.routes';
import { digitisationRouter } from './modules/digitisation/digitisation.routes';
import { qualityRouter } from './modules/quality/quality.routes';

export function buildApp() {
  const app = express();
  app.disable('x-powered-by');
  if (env.TRUST_PROXY) app.set('trust proxy', 1);
  app.use(requestId);
  app.use(helmet());
  app.use(cors({
    origin: (origin, cb) => cb(null, !origin || env.corsOrigins.includes(origin)),
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'],
  }));
  app.use(globalLimiter);
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  app.get('/api/v1/health', async (_req, res) => {
    try { await sql`select 1`.execute(db); res.json({ data: { status: 'ok' } }); }
    catch { res.status(503).json({ data: { status: 'degraded' } }); }
  });

  const v1 = express.Router();
  v1.use('/auth', authRouter);
  v1.use('/users', usersRouter);
  v1.use('/roles', rolesRouter);
  v1.use('/institutions', institutionsRouter);
  v1.use('/herbaria', herbariaRouter);
  v1.use('/audit-logs', auditRouter);
  v1.use('/taxa', taxonomyRouter);
  v1.use('/specimens/duplicate-check', duplicateCheckRouter);
  v1.use('/specimens', specimensRouter);
  v1.use('/identifications', identificationsRouter);
  v1.use('/labels', labelsRouter);
  v1.use('/scan', scanRouter);
  v1.use('/files', filesRouter);
  v1.use('/public', publicRouter);
  v1.use('/storage', storageRouter);
  v1.use('/loans', loansRouter);
  v1.use('/conservation', conservationRouter);
  v1.use('/notifications', notificationsRouter);
  v1.use('/research/projects', projectsRouter);
  v1.use('/observations', observationsRouter);
  v1.use('/gis', gisRouter);
  v1.use('/analytics', analyticsRouter);
  v1.use('/reports', reportsRouter);
  v1.use('/search', searchRouter);
  v1.use('/exports', exportsRouter);
  v1.use('/digitisation', digitisationRouter);
  v1.use('/quality', qualityRouter);
  app.use('/api/v1', v1);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
