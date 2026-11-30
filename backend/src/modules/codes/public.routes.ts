import { Router } from 'express';
import { publicLimiter } from '../../middleware/rateLimit';
import { notFound } from '../../utils/errors';
import { publicProjection } from '../specimens/specimens.service';
import { publicFilesRouter } from '../files/files.routes';
import { resolvePublicQr } from './codes.service';

/** Anonymous endpoints. Everything returned is a deliberate projection, never a raw record. */
export const publicRouter = Router();
publicRouter.get('/specimens/:code', publicLimiter, async (req, res) => {
  const specimenId = await resolvePublicQr(String(req.params.code));
  const data = specimenId ? await publicProjection(specimenId) : null;
  // Unknown, revoked, private and archived are indistinguishable on purpose.
  if (!data) throw notFound('This code is not valid or the record is not public');
  res.json({ data });
});
publicRouter.use('/files', publicFilesRouter);
