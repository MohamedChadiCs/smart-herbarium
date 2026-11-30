import { Router } from 'express';
import { z } from 'zod';
import { queryTreeSchema, savedSearchSchema, searchRunSchema, SEARCH_FIELDS } from '@herbarium/shared';
import { authenticate } from '../../middleware/authenticate';
import { requirePermission } from '../../middleware/authorize';
import { paginationSchema } from '../../utils/pagination';
import { ctxOf } from '../audit/audit.service';
import * as svc from './search.service';

const id = z.object({ id: z.string().uuid() });

export const searchRouter = Router();
searchRouter.use(authenticate);
/** Lets a UI build the query form from the server's own catalogue. */
searchRouter.get('/fields', requirePermission('specimen:read'), (_req, res) => { res.json({ data: SEARCH_FIELDS }); });
searchRouter.post('/run', requirePermission('specimen:read'), async (req, res) => { res.json(await svc.run(req.auth!, searchRunSchema.parse(req.body))); });
searchRouter.post('/export.csv', requirePermission('specimen:export'), async (req, res) => {
  const csv = await svc.exportCsv(req.auth!, z.object({ query: queryTreeSchema }).strict().parse(req.body).query, ctxOf(req));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8'); res.setHeader('Content-Disposition', 'attachment; filename="search-results.csv"'); res.send('\uFEFF' + csv);
});
searchRouter.get('/saved', requirePermission('specimen:read'), async (req, res) => { res.json({ data: await svc.listSaved(req.auth!) }); });
searchRouter.post('/saved', requirePermission('specimen:read'), async (req, res) => { res.status(201).json({ data: await svc.saveSearch(savedSearchSchema.parse(req.body), req.auth!, ctxOf(req)) }); });
searchRouter.put('/saved/:id', requirePermission('specimen:read'), async (req, res) => { res.json({ data: await svc.saveSearch(savedSearchSchema.parse(req.body), req.auth!, ctxOf(req), id.parse(req.params).id) }); });
searchRouter.delete('/saved/:id', requirePermission('specimen:read'), async (req, res) => { await svc.deleteSaved(id.parse(req.params).id, req.auth!, ctxOf(req)); res.status(204).end(); });
searchRouter.get('/saved/:id/run', requirePermission('specimen:read'), async (req, res) => { res.json(await svc.runSaved(id.parse(req.params).id, req.auth!, paginationSchema.parse(req.query))); });
