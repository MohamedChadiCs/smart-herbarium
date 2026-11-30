import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate';
import { requirePermission } from '../../middleware/authorize';
import * as svc from './analytics.service';

export const analyticsRouter = Router();
analyticsRouter.use(authenticate, requirePermission('analytics:read'));
analyticsRouter.get('/overview', async (req, res) => { res.json({ data: await svc.overview(req.auth!) }); });
analyticsRouter.get('/taxonomy', async (req, res) => { res.json({ data: await svc.taxonomy(req.auth!) }); });
analyticsRouter.get('/collections', async (req, res) => { res.json({ data: await svc.collections(req.auth!) }); });
analyticsRouter.get('/research', async (req, res) => { res.json({ data: await svc.research(req.auth!) }); });
