import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { archiveSchema, DIGITISATION_STAGES, FILE_ROLES, specimenCreateSchema, specimenUpdateSchema, VISIBILITIES } from '@herbarium/shared';
import { env } from '../../config/env';
import { authenticate } from '../../middleware/authenticate';
import { requirePermission } from '../../middleware/authorize';
import { badRequest } from '../../utils/errors';
import { paginationSchema } from '../../utils/pagination';
import { ctxOf } from '../audit/audit.service';
import * as codes from '../codes/codes.service';
import * as files from '../files/files.service';
import { specimenIdentificationsRouter } from '../identifications/identifications.routes';
import * as svc from './specimens.service';
import * as dupes from '../duplicates/duplicates.service';
import { specimenDuplicatesRouter } from '../duplicates/duplicates.routes';
import { specimenStorageRouter } from '../storage/storage.routes';
import { specimenConservationRouter } from '../conservation/conservation.routes';
import { specimenDigitisationRouter } from '../digitisation/digitisation.routes';
import { specimenQualityRouter } from '../quality/quality.routes';

const id = z.object({ id: z.string().uuid() });
const listQuery = paginationSchema.extend({
  q: z.string().trim().max(100).optional(),
  herbariumId: z.string().uuid().optional(), familyId: z.string().uuid().optional(), genusId: z.string().uuid().optional(), taxonId: z.string().uuid().optional(),
  recordStatus: z.enum(['active', 'archived', 'all']).default('active'),
  identification: z.enum(['identified', 'pending', 'unidentified']).optional(),
  digitisationStatus: z.enum(DIGITISATION_STAGES).optional(),
  visibility: z.enum(VISIBILITIES).optional(),
  collectedFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), collectedTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  region: z.string().trim().max(100).optional(),
  sort: z.enum(['accession', 'createdAt', 'scientificName', 'collectionDate']).default('accession'),
  order: z.enum(['asc', 'desc']).default('desc'),
});
const uploadMeta = z.object({ role: z.enum(FILE_ROLES), category: z.string().trim().max(60).optional(), caption: z.string().trim().max(300).optional() }).strict();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: env.MAX_UPLOAD_MB * 1024 * 1024, files: 1, fields: 5 } });

export const specimensRouter = Router();
specimensRouter.use(authenticate);

specimensRouter.get('/', requirePermission('specimen:read'), async (req, res) => { res.json(await svc.listSpecimens(req.auth!, listQuery.parse(req.query))); });
specimensRouter.post('/', requirePermission('specimen:create'), async (req, res) => {
  const created = await svc.createSpecimen(specimenCreateSchema.parse(req.body), req.auth!, ctxOf(req));
  // Warnings are advisory and for human review; the specimen is already saved. Staff only, because the comparison uses exact coordinates.
  const duplicateWarnings = req.auth!.permissions.has('specimen:update') ? await dupes.forSpecimen(created.id, req.auth!) : [];
  res.status(201).json({ data: created, duplicateWarnings });
});
specimensRouter.get('/export.csv', requirePermission('specimen:export'), async (req, res) => {
  const csv = await svc.exportCsv(req.auth!, listQuery.parse(req.query), ctxOf(req));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="specimens.csv"');
  res.send('\uFEFF' + csv);
});
specimensRouter.get('/:id', requirePermission('specimen:read'), async (req, res) => { res.json({ data: await svc.getSpecimen(id.parse(req.params).id, req.auth!) }); });
specimensRouter.patch('/:id', requirePermission('specimen:update'), async (req, res) => {
  res.json({ data: await svc.updateSpecimen(id.parse(req.params).id, specimenUpdateSchema.parse(req.body), req.auth!, ctxOf(req)) });
});
specimensRouter.post('/:id/archive', requirePermission('specimen:archive'), async (req, res) => {
  res.json({ data: await svc.archiveSpecimen(id.parse(req.params).id, archiveSchema.parse(req.body).reason, req.auth!, ctxOf(req)) });
});
specimensRouter.post('/:id/restore', requirePermission('specimen:archive'), async (req, res) => {
  res.json({ data: await svc.restoreSpecimen(id.parse(req.params).id, req.auth!, ctxOf(req)) });
});
specimensRouter.get('/:id/history', requirePermission('specimen:read'), async (req, res) => {
  res.json(await svc.specimenHistory(id.parse(req.params).id, req.auth!, paginationSchema.parse(req.query)));
});
specimensRouter.use('/:id/identifications', specimenIdentificationsRouter);
specimensRouter.use('/:id', specimenDuplicatesRouter);
specimensRouter.use('/:id', specimenStorageRouter);
specimensRouter.use('/:id', specimenConservationRouter);
specimensRouter.use('/:id', specimenDigitisationRouter);
specimensRouter.use('/:id', specimenQualityRouter);

// codes and labels
const scheme = z.enum(['qr', 'code128']);
specimensRouter.get('/:id/codes', requirePermission('code:manage'), async (req, res) => { res.json({ data: await codes.listCodes(id.parse(req.params).id, req.auth!) }); });
specimensRouter.post('/:id/codes', requirePermission('code:manage'), async (req, res) => {
  res.status(201).json({ data: await codes.regenerate(id.parse(req.params).id, z.object({ scheme }).strict().parse(req.body).scheme, req.auth!, ctxOf(req)) });
});
specimensRouter.get('/:id/codes/:scheme/image', requirePermission('label:print'), async (req, res) => {
  const png = await codes.codeImage(id.parse(req.params).id, scheme.parse(req.params.scheme), req.auth!);
  res.type('image/png').send(png);
});
specimensRouter.get('/:id/label.pdf', requirePermission('label:print'), async (req, res) => {
  const pdf = await codes.buildLabelsPdf([id.parse(req.params).id], z.enum(['qr', 'code128', 'both']).default('qr').parse(req.query.scheme), req.auth!, ctxOf(req));
  res.type('application/pdf').setHeader('Content-Disposition', 'inline; filename="label.pdf"');
  res.send(pdf);
});

// files
specimensRouter.post('/:id/files', requirePermission('file:upload'), upload.single('file'), async (req, res) => {
  if (!req.file) throw badRequest('A file is required', [{ path: 'file', message: 'Required' }]);
  const meta = uploadMeta.parse(req.body);
  res.status(201).json({ data: await files.upload(id.parse(req.params).id, req.file, meta, req.auth!, ctxOf(req)) });
});

/** /labels (batch) and /scan live beside specimens because they are specimen-centred workflows. */
export const labelsRouter = Router();
labelsRouter.post('/', authenticate, requirePermission('label:print'), async (req, res) => {
  const b = z.object({ specimenIds: z.array(z.string().uuid()).min(1).max(100), scheme: z.enum(['qr', 'code128', 'both']).default('qr') }).strict().parse(req.body);
  const pdf = await codes.buildLabelsPdf(b.specimenIds, b.scheme, req.auth!, ctxOf(req));
  res.type('application/pdf').setHeader('Content-Disposition', 'inline; filename="labels.pdf"');
  res.send(pdf);
});

export const scanRouter = Router();
scanRouter.get('/', authenticate, requirePermission('specimen:read'), async (req, res) => {
  res.json({ data: await codes.resolveScan(z.object({ value: z.string().trim().min(8).max(300) }).parse(req.query).value, req.auth!) });
});
