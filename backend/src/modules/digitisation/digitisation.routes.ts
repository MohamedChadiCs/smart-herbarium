import { Router } from 'express';
import { z } from 'zod';
import { DIGITISATION_STAGES, digitisationBatchSchema, digitisationTransitionSchema } from '@herbarium/shared';
import { authenticate } from '../../middleware/authenticate';
import { requireAnyPermission, requirePermission } from '../../middleware/authorize';
import { paginationSchema } from '../../utils/pagination';
import { ctxOf } from '../audit/audit.service';
import * as svc from './digitisation.service';

const id = z.object({ id: z.string().uuid() });

export const digitisationRouter = Router();
digitisationRouter.use(authenticate);

digitisationRouter.get('/summary', requirePermission('digitisation:read'), async (req, res) => {
  const q = z.object({ herbariumId: z.string().uuid().optional() }).parse(req.query);
  res.json({ data: await svc.summary(req.auth!, q.herbariumId) });
});

digitisationRouter.get('/queue', requirePermission('digitisation:read'), async (req, res) => {
  const q = paginationSchema.extend({
    stage: z.enum(DIGITISATION_STAGES).optional(),
    herbariumId: z.string().uuid().optional(),
    q: z.string().trim().max(100).optional(),
  }).parse(req.query);
  res.json(await svc.queue(req.auth!, q));
});

digitisationRouter.post('/batch', requirePermission('digitisation:manage'), async (req, res) => {
  const b = digitisationBatchSchema.parse(req.body);
  res.json({ data: await svc.batchTransition(b.specimenIds, b.targetStage, b.note, req.auth!, ctxOf(req)) });
});

/** Mounted on /specimens/:id */
export const specimenDigitisationRouter = Router({ mergeParams: true });

specimenDigitisationRouter.get('/digitisation/history', requirePermission('digitisation:read'), async (req, res) => {
  res.json({ data: await svc.history(id.parse(req.params).id, req.auth!) });
});

specimenDigitisationRouter.post(
  '/digitisation/transition',
  requireAnyPermission('digitisation:manage', 'digitisation:verify', 'digitisation:publish'),
  async (req, res) => {
    const b = digitisationTransitionSchema.parse(req.body);
    res.json({ data: await svc.transition(id.parse(req.params).id, b.targetStage, b.note, req.auth!, ctxOf(req)) });
  },
);
