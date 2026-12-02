import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../../middleware/authenticate';
import { requirePermission } from '../../middleware/authorize';
import { ctxOf } from '../audit/audit.service';
import * as dwc from './darwincore.service';

export const exportsRouter = Router();
exportsRouter.use(authenticate, requirePermission('dataset:export'));
exportsRouter.get('/darwin-core/mapping', (_req, res) => {
  res.json({ data: dwc.TERMS.map(([term, ns]) => ({ term, uri: `${ns}${term}` })), notes: ['Coordinates are exported only as the public would see them (public scope) or per your access (all scope); restricted coordinates are withheld and flagged in informationWithheld.', 'identifiedBy is omitted from public exports. recordedBy (collector names) is included in every export, as is customary for specimen data; review this against your institution\'s privacy policy.', 'eml.xml is a minimal placeholder that the institution must complete before publishing.'] });
});
exportsRouter.get('/darwin-core', async (req, res) => {
  const q = z.object({
    herbariumId: z.string().uuid(),
    scope: z.enum(['public', 'all']).default('public'),
    format: z.enum(['archive', 'csv', 'validate']).default('archive'),
    license: z.enum(Object.keys(dwc.LICENSES) as [keyof typeof dwc.LICENSES, ...(keyof typeof dwc.LICENSES)[]]).optional(),
    strictQuality: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
  }).parse(req.query);
  const b = await dwc.exportDwc(req.auth!, { herbariumId: q.herbariumId, scope: q.scope, license: q.license, strictQuality: q.strictQuality }, q.format, ctxOf(req));
  if (q.format === 'validate') return void res.json({ data: { considered: b.totalConsidered, valid: b.records.length, skipped: b.issues.length, issues: b.issues.slice(0, 200), licenseSet: !!q.license, qualitySummary: b.qualitySummary } });
  res.setHeader('X-Records-Exported', String(b.records.length)); res.setHeader('X-Records-Skipped', String(b.issues.length));
  if (q.format === 'csv') { res.setHeader('Content-Type', 'text/csv; charset=utf-8'); res.setHeader('Content-Disposition', 'attachment; filename="occurrence.csv"'); return void res.send(dwc.toCsv(b.records)); }
  res.setHeader('Content-Type', 'application/zip'); res.setHeader('Content-Disposition', 'attachment; filename="darwin-core-archive.zip"'); res.send(dwc.archive(b));
});
