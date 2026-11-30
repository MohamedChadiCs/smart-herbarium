import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { commentSchema, observationCategorySchema, observationCreateSchema, observationReviewSchema, observationUpdateSchema, OBSERVATION_STATUSES } from '@herbarium/shared';
import { env } from '../../config/env';
import { authenticate } from '../../middleware/authenticate';
import { requirePermission } from '../../middleware/authorize';
import { badRequest } from '../../utils/errors';
import { paginationSchema } from '../../utils/pagination';
import { ctxOf } from '../audit/audit.service';
import * as svc from './observations.service';

const id = z.object({ id: z.string().uuid() });
const bool = z.enum(['true', 'false']).transform((v) => v === 'true');
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: env.MAX_UPLOAD_MB * 1024 * 1024, files: 1, fields: 3 } });
const write = requirePermission('observation:create');

export const observationsRouter = Router();
observationsRouter.use(authenticate);
observationsRouter.get('/categories', async (_req, res) => { res.json({ data: await svc.listCategories() }); });
observationsRouter.post('/categories', requirePermission('setting:manage'), async (req, res) => { res.status(201).json({ data: await svc.createCategory(observationCategorySchema.parse(req.body), ctxOf(req)) }); });
observationsRouter.get('/', requirePermission('specimen:read'), async (req, res) => {
  res.json(await svc.listObservations(req.auth!, paginationSchema.extend({ specimenId: z.string().uuid().optional(), projectId: z.string().uuid().optional(), status: z.enum(OBSERVATION_STATUSES).optional(), category: z.string().max(40).optional(), mine: bool.optional() }).parse(req.query)));
});
observationsRouter.post('/', write, async (req, res) => { res.status(201).json({ data: await svc.createObservation(observationCreateSchema.parse(req.body), req.auth!, ctxOf(req)) }); });
observationsRouter.get('/:id', requirePermission('specimen:read'), async (req, res) => { res.json({ data: await svc.getObservation(id.parse(req.params).id, req.auth!) }); });
observationsRouter.patch('/:id', write, async (req, res) => { res.json({ data: await svc.updateObservation(id.parse(req.params).id, observationUpdateSchema.parse(req.body), req.auth!, ctxOf(req)) }); });
observationsRouter.get('/:id/history', requirePermission('specimen:read'), async (req, res) => { res.json({ data: await svc.history(id.parse(req.params).id, req.auth!) }); });
observationsRouter.post('/:id/review', requirePermission('observation:review'), async (req, res) => { res.json({ data: await svc.reviewObservation(id.parse(req.params).id, observationReviewSchema.parse(req.body), req.auth!, ctxOf(req)) }); });
observationsRouter.post('/:id/comments', requirePermission('specimen:read'), async (req, res) => { res.status(201).json({ data: await svc.addComment(id.parse(req.params).id, commentSchema.parse(req.body).body, req.auth!, ctxOf(req)) }); });
observationsRouter.post('/:id/files', requirePermission('file:upload'), upload.single('file'), async (req, res) => {
  if (!req.file) throw badRequest('A file is required', [{ path: 'file', message: 'Required' }]);
  const caption = z.object({ caption: z.string().trim().max(300).optional() }).strict().parse(req.body).caption ?? null;
  res.status(201).json({ data: await svc.attachFile(id.parse(req.params).id, req.file, caption, req.auth!, ctxOf(req)) });
});
