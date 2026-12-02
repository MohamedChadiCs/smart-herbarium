import { Router } from 'express';
import { z } from 'zod';
import {
  conservationCreateSchema,
  ENVIRONMENT_ALERT_TYPES,
  environmentAlertResolveSchema,
  environmentReadingCreateSchema,
  STORAGE_CONDITIONS,
  storageThresholdsUpdateSchema,
} from '@herbarium/shared';
import { authenticate } from '../../middleware/authenticate';
import { requirePermission } from '../../middleware/authorize';
import { paginationSchema } from '../../utils/pagination';
import { ctxOf } from '../audit/audit.service';
import * as svc from './conservation.service';
import * as envSvc from './environment.service';

const id = z.object({ id: z.string().uuid() });

export const conservationRouter = Router();
conservationRouter.use(authenticate);
conservationRouter.post('/records', requirePermission('conservation:manage'), async (req, res) => { res.status(201).json({ data: await svc.createRecord(conservationCreateSchema.parse(req.body), req.auth!, ctxOf(req)) }); });
conservationRouter.post('/records/:id/resolve', requirePermission('conservation:manage'), async (req, res) => { res.json({ data: await svc.resolveDamage(id.parse(req.params).id, req.auth!, ctxOf(req)) }); });
conservationRouter.get('/alerts', requirePermission('conservation:read'), async (req, res) => {
  const q = paginationSchema.extend({ type: z.enum(svc.ALERT_TYPES).optional(), herbariumId: z.string().uuid().optional() }).parse(req.query);
  res.json(await svc.alerts(req.auth!, q));
});

// Environmental monitoring
conservationRouter.get('/environment/overview', requirePermission('environment:read'), async (req, res) => {
  const q = z.object({ herbariumId: z.string().uuid().optional() }).parse(req.query);
  res.json({ data: await envSvc.overview(req.auth!, q.herbariumId) });
});
conservationRouter.get('/environment/readings', requirePermission('environment:read'), async (req, res) => {
  const q = paginationSchema.extend({
    herbariumId: z.string().uuid().optional(),
    storageUnitId: z.string().uuid().optional(),
    condition: z.enum(STORAGE_CONDITIONS).optional(),
  }).parse(req.query);
  res.json(await envSvc.listReadings(req.auth!, q));
});
conservationRouter.post('/environment/readings', requirePermission('environment:manage'), async (req, res) => {
  res.status(201).json({ data: await envSvc.recordReading(environmentReadingCreateSchema.parse(req.body), req.auth!, ctxOf(req)) });
});
conservationRouter.get('/environment/alerts', requirePermission('environment:read'), async (req, res) => {
  const q = paginationSchema.extend({
    herbariumId: z.string().uuid().optional(),
    status: z.enum(['open', 'acknowledged', 'resolved']).optional(),
    severity: z.enum(['warning', 'critical']).optional(),
    type: z.enum(ENVIRONMENT_ALERT_TYPES).optional(),
  }).parse(req.query);
  res.json(await envSvc.listAlerts(req.auth!, q));
});
conservationRouter.post('/environment/alerts/:id/acknowledge', requirePermission('environment:manage'), async (req, res) => {
  res.json({ data: await envSvc.acknowledgeAlert(id.parse(req.params).id, req.auth!, ctxOf(req)) });
});
conservationRouter.post('/environment/alerts/:id/resolve', requirePermission('environment:manage'), async (req, res) => {
  const b = environmentAlertResolveSchema.parse(req.body);
  res.json({ data: await envSvc.resolveAlert(id.parse(req.params).id, b.note, req.auth!, ctxOf(req)) });
});
conservationRouter.patch('/environment/units/:id/thresholds', requirePermission('environment:manage'), async (req, res) => {
  res.json({ data: await envSvc.updateUnitThresholds(id.parse(req.params).id, storageThresholdsUpdateSchema.parse(req.body), req.auth!, ctxOf(req)) });
});

/** Mounted on /specimens/:id */
export const specimenConservationRouter = Router({ mergeParams: true });
specimenConservationRouter.get('/conservation', requirePermission('conservation:read'), async (req, res) => { res.json(await svc.listForSpecimen(id.parse(req.params).id, req.auth!, paginationSchema.parse(req.query))); });
