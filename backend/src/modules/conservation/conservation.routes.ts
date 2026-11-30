import { Router } from 'express';
import { z } from 'zod';
import { conservationCreateSchema } from '@herbarium/shared';
import { authenticate } from '../../middleware/authenticate';
import { requirePermission } from '../../middleware/authorize';
import { paginationSchema } from '../../utils/pagination';
import { ctxOf } from '../audit/audit.service';
import * as svc from './conservation.service';

const id = z.object({ id: z.string().uuid() });

export const conservationRouter = Router();
conservationRouter.use(authenticate);
conservationRouter.post('/records', requirePermission('conservation:manage'), async (req, res) => { res.status(201).json({ data: await svc.createRecord(conservationCreateSchema.parse(req.body), req.auth!, ctxOf(req)) }); });
conservationRouter.post('/records/:id/resolve', requirePermission('conservation:manage'), async (req, res) => { res.json({ data: await svc.resolveDamage(id.parse(req.params).id, req.auth!, ctxOf(req)) }); });
conservationRouter.get('/alerts', requirePermission('conservation:read'), async (req, res) => {
  const q = paginationSchema.extend({ type: z.enum(svc.ALERT_TYPES).optional(), herbariumId: z.string().uuid().optional() }).parse(req.query);
  res.json(await svc.alerts(req.auth!, q));
});

/** Mounted on /specimens/:id */
export const specimenConservationRouter = Router({ mergeParams: true });
specimenConservationRouter.get('/conservation', requirePermission('conservation:read'), async (req, res) => { res.json(await svc.listForSpecimen(id.parse(req.params).id, req.auth!, paginationSchema.parse(req.query))); });
