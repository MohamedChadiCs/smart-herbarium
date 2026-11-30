import { Router } from 'express';
import { z } from 'zod';
import { synonymCreateSchema, taxonCreateSchema, taxonUpdateSchema, TAXONOMIC_RANK_CODES } from '@herbarium/shared';
import { authenticate } from '../../middleware/authenticate';
import { requirePermission } from '../../middleware/authorize';
import { paginationSchema } from '../../utils/pagination';
import { ctxOf } from '../audit/audit.service';
import { externalLimiter } from '../../middleware/rateLimit';
import * as svc from './taxonomy.service';
import * as ext from './external.service';

const id = z.object({ id: z.string().uuid() });
const listQuery = paginationSchema.extend({
  q: z.string().trim().max(100).optional(),
  rank: z.enum(TAXONOMIC_RANK_CODES).optional(),
  parentId: z.string().uuid().optional(),
  familyId: z.string().uuid().optional(),
  status: z.enum(['accepted', 'synonym']).optional(),
});

export const taxonomyRouter = Router();
taxonomyRouter.use(authenticate);
taxonomyRouter.get('/ranks', requirePermission('taxon:read'), async (_req, res) => { res.json({ data: await svc.listRanks() }); });
taxonomyRouter.get('/', requirePermission('taxon:read'), async (req, res) => { res.json(await svc.listTaxa(listQuery.parse(req.query))); });
taxonomyRouter.post('/', requirePermission('taxon:manage'), async (req, res) => {
  res.status(201).json({ data: await svc.createTaxon(taxonCreateSchema.parse(req.body), req.auth!.userId, ctxOf(req)) });
});
taxonomyRouter.get('/external/gbif/match', requirePermission('taxon:manage'), externalLimiter, async (req, res) => {
  const q = z.object({ name: z.string().trim().min(3).max(200), checklist: z.enum(['col', 'backbone']).default('col') }).parse(req.query);
  res.json({ data: await ext.gbifLookup(q.name, q.checklist) });
});
taxonomyRouter.post('/:id/external-link/gbif', requirePermission('taxon:manage'), externalLimiter, async (req, res) => {
  const b = z.object({ usageKey: z.string().trim().min(1).max(40), checklist: z.enum(['col', 'backbone']).default('col') }).strict().parse(req.body);
  res.status(201).json({ data: await ext.linkGbif(id.parse(req.params).id, b.checklist, b.usageKey, ctxOf(req)) });
});
taxonomyRouter.get('/:id', requirePermission('taxon:read'), async (req, res) => { res.json({ data: await svc.getTaxon(id.parse(req.params).id) }); });
taxonomyRouter.patch('/:id', requirePermission('taxon:manage'), async (req, res) => {
  res.json({ data: await svc.updateTaxon(id.parse(req.params).id, taxonUpdateSchema.parse(req.body), ctxOf(req)) });
});
taxonomyRouter.post('/:id/synonyms', requirePermission('taxon:manage'), async (req, res) => {
  res.status(201).json({ data: await svc.addSynonym(id.parse(req.params).id, synonymCreateSchema.parse(req.body), ctxOf(req)) });
});
