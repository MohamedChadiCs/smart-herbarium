import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../../middleware/authenticate';
import { requirePermission } from '../../middleware/authorize';
import { ctxOf } from '../audit/audit.service';
import * as svc from './reports.service';

export const reportsRouter = Router();
reportsRouter.use(authenticate, requirePermission('report:generate'));
reportsRouter.get('/types', (_req, res) => { res.json({ data: svc.REPORT_TYPES, formats: ['csv', 'pdf'] }); });
reportsRouter.post('/', async (req, res) => {
  const b = z.object({ type: z.enum(svc.REPORT_TYPES), format: z.enum(['csv', 'pdf']).default('csv'), herbariumId: z.string().uuid() }).strict().parse(req.body);
  const r = await svc.generate(b.type, b.format, b.herbariumId, req.auth!, ctxOf(req));
  res.setHeader('Content-Type', r.contentType); res.setHeader('Content-Disposition', `attachment; filename="${r.filename}"`); res.send(r.body);
});
