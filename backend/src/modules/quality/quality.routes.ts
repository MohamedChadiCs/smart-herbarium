import { Router } from 'express';
import { z } from 'zod';
import { QUALITY_CATEGORIES, QUALITY_SEVERITIES, qualityValidateRequestSchema } from '@herbarium/shared';
import { authenticate } from '../../middleware/authenticate';
import { requirePermission } from '../../middleware/authorize';
import { paginationSchema } from '../../utils/pagination';
import { ctxOf } from '../audit/audit.service';
import * as svc from './quality.service';

const id = z.object({ id: z.string().uuid() });

export const qualityRouter = Router();
qualityRouter.use(authenticate);

qualityRouter.get('/overview', requirePermission('quality:read'), async (req, res) => {
  const q = z.object({ herbariumId: z.string().uuid().optional() }).parse(req.query);
  res.json({ data: await svc.overview(req.auth!, q.herbariumId) });
});

qualityRouter.get('/issues', requirePermission('quality:read'), async (req, res) => {
  const q = paginationSchema.extend({
    herbariumId: z.string().uuid().optional(),
    category: z.enum(QUALITY_CATEGORIES).optional(),
    severity: z.enum(QUALITY_SEVERITIES).optional(),
    exportReady: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
    q: z.string().trim().max(100).optional(),
  }).parse(req.query);
  res.json(await svc.listIssues(req.auth!, q));
});

qualityRouter.post('/validate', requirePermission('quality:validate'), async (req, res) => {
  const b = qualityValidateRequestSchema.parse(req.body);
  res.json({ data: await svc.validateBatch(b, req.auth!, ctxOf(req)) });
});

/** Mounted on /specimens/:id */
export const specimenQualityRouter = Router({ mergeParams: true });

specimenQualityRouter.get('/quality', requirePermission('quality:read'), async (req, res) => {
  res.json({ data: await svc.forSpecimen(id.parse(req.params).id, req.auth!) });
});
