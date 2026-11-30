import { Router } from 'express';
import { z } from 'zod';
import { db } from '../../database/db';
import { authenticate } from '../../middleware/authenticate';
import { requirePermission } from '../../middleware/authorize';
import { paginationSchema, offsetOf, pageMeta } from '../../utils/pagination';

const querySchema = paginationSchema.extend({
  entityType: z.string().max(60).optional(),
  action: z.string().max(80).optional(),
  actorId: z.string().uuid().optional(),
});

export const auditRouter = Router();
auditRouter.get('/', authenticate, requirePermission('audit:read'), async (req, res) => {
  const q = querySchema.parse(req.query);
  let base = db.selectFrom('audit_logs');
  if (q.entityType) base = base.where('entity_type', '=', q.entityType);
  if (q.action) base = base.where('action', '=', q.action);
  if (q.actorId) base = base.where('actor_id', '=', q.actorId);
  const [{ total }] = await base.select((eb) => eb.fn.countAll<string>().as('total')).execute() as [{ total: string }];
  const rows = await base.selectAll().orderBy('id', 'desc').limit(q.pageSize).offset(offsetOf(q)).execute();
  res.json({ data: rows, meta: pageMeta(q, Number(total)) });
});
