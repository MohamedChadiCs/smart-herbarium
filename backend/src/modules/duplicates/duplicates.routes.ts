import { Router } from 'express';
import { z } from 'zod';
import { duplicateProbeSchema, duplicateReviewSchema } from '@herbarium/shared';
import { authenticate } from '../../middleware/authenticate';
import { requirePermission } from '../../middleware/authorize';
import { ctxOf } from '../audit/audit.service';
import * as svc from './duplicates.service';

const uuid = z.string().uuid();

export const duplicateCheckRouter = Router();
duplicateCheckRouter.post('/', authenticate, requirePermission('specimen:create'), async (req, res) => { res.json({ data: await svc.checkProbe(duplicateProbeSchema.parse(req.body), req.auth!) }); });

/** Mounted on /specimens/:id */
export const specimenDuplicatesRouter = Router({ mergeParams: true });
specimenDuplicatesRouter.get('/duplicates', requirePermission('specimen:update'), async (req, res) => { res.json({ data: await svc.forSpecimen(uuid.parse(req.params.id), req.auth!) }); });
specimenDuplicatesRouter.post('/duplicates/:otherId/review', requirePermission('specimen:update'), async (req, res) => {
  await svc.review(uuid.parse(req.params.id), uuid.parse(req.params.otherId), duplicateReviewSchema.parse(req.body), req.auth!, ctxOf(req));
  res.status(204).end();
});
