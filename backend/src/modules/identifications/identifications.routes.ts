import { Router } from 'express';
import { z } from 'zod';
import { identificationApproveSchema, identificationProposeSchema, identificationRejectSchema } from '@herbarium/shared';
import { authenticate } from '../../middleware/authenticate';
import { requirePermission } from '../../middleware/authorize';
import { paginationSchema } from '../../utils/pagination';
import { ctxOf } from '../audit/audit.service';
import * as svc from './identifications.service';

const id = z.object({ id: z.string().uuid() });

export const identificationsRouter = Router();
identificationsRouter.use(authenticate);
identificationsRouter.get('/queue', requirePermission('identification:review'), async (req, res) => {
  res.json(await svc.reviewQueue(req.auth!, paginationSchema.parse(req.query)));
});
identificationsRouter.post('/:id/approve', requirePermission('identification:review'), async (req, res) => {
  res.json({ data: await svc.approve(id.parse(req.params).id, identificationApproveSchema.parse(req.body ?? {}).comment, req.auth!, ctxOf(req)) });
});
identificationsRouter.post('/:id/reject', requirePermission('identification:review'), async (req, res) => {
  res.json({ data: await svc.reject(id.parse(req.params).id, identificationRejectSchema.parse(req.body).comment, req.auth!, ctxOf(req)) });
});

/** Mounted under /specimens/:id by the specimens router. */
export const specimenIdentificationsRouter = Router({ mergeParams: true });
specimenIdentificationsRouter.get('/', requirePermission('specimen:read'), async (req, res) => {
  res.json({ data: await svc.listForSpecimen(id.parse(req.params).id, req.auth!) });
});
specimenIdentificationsRouter.post('/', requirePermission('identification:propose'), async (req, res) => {
  res.status(201).json({ data: await svc.propose(id.parse(req.params).id, identificationProposeSchema.parse(req.body), req.auth!, ctxOf(req)) });
});
