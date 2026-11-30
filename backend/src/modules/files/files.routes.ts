import { Router, type Response } from 'express';
import { z } from 'zod';
import { authenticate } from '../../middleware/authenticate';
import { publicLimiter } from '../../middleware/rateLimit';
import * as svc from './files.service';

const id = z.object({ id: z.string().uuid() });

async function send(res: Response, fileId: string, actor: Parameters<typeof svc.openFile>[1], publicOnly: boolean) {
  const f = await svc.openFile(fileId, actor, publicOnly);
  res.setHeader('Content-Type', f.mimeType);
  res.setHeader('Content-Disposition', `${f.inline ? 'inline' : 'attachment'}; filename="${f.name.replace(/[^\x20-\x7e]/g, '_')}"`);
  res.setHeader('Cache-Control', publicOnly ? 'public, max-age=300' : 'private, max-age=0');
  f.stream.on('error', () => res.destroy()).pipe(res);
}

export const filesRouter = Router();
filesRouter.get('/:id', authenticate, async (req, res) => { await send(res, id.parse(req.params).id, req.auth!, false); });

export const publicFilesRouter = Router();
publicFilesRouter.get('/:id', publicLimiter, async (req, res) => { await send(res, id.parse(req.params).id, null, true); });
