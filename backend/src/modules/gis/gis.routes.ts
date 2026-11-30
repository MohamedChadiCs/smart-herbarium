import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../../middleware/authenticate';
import { requirePermission } from '../../middleware/authorize';
import * as svc from './gis.service';

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const bbox = z.string().transform((v, ctx) => {
  const n = v.split(',').map(Number);
  if (n.length !== 4 || n.some((x) => !Number.isFinite(x)) || n[0]! < -180 || n[2]! > 180 || n[1]! < -90 || n[3]! > 90 || n[0]! >= n[2]! || n[1]! >= n[3]!) { ctx.addIssue({ code: 'custom', message: 'Use minLon,minLat,maxLon,maxLat within valid ranges' }); return z.NEVER; }
  return n as [number, number, number, number];
});
const near = z.string().transform((v, ctx) => {
  const n = v.split(',').map(Number);
  if (n.length !== 3 || n.some((x) => !Number.isFinite(x)) || Math.abs(n[0]!) > 180 || Math.abs(n[1]!) > 90 || n[2]! <= 0 || n[2]! > 2000) { ctx.addIssue({ code: 'custom', message: 'Use lon,lat,radiusKm (radius 0-2000)' }); return z.NEVER; }
  return { lon: n[0]!, lat: n[1]!, radiusKm: n[2]! };
});
const filters = z.object({
  bbox: bbox.optional(), near: near.optional(), familyId: z.string().uuid().optional(), genusId: z.string().uuid().optional(), taxonId: z.string().uuid().optional(),
  herbariumId: z.string().uuid().optional(), collectedFrom: date.optional(), collectedTo: date.optional(), region: z.string().trim().max(100).optional(),
});
const cell = z.coerce.number().refine((v) => [0.1, 0.25, 0.5, 1, 2].includes(v), 'cellSize must be one of 0.1, 0.25, 0.5, 1, 2');

export const gisRouter = Router();
gisRouter.use(authenticate, requirePermission('gis:read'));
gisRouter.get('/specimens', async (req, res) => {
  const q = filters.extend({ zoom: z.coerce.number().int().min(0).max(20).default(8), mode: z.enum(['auto', 'points', 'clusters']).default('auto') }).parse(req.query);
  res.json({ data: await svc.specimenPoints(req.auth!, q, q.zoom, q.mode) });
});
gisRouter.get('/density', async (req, res) => { const q = filters.extend({ cellSize: cell.default(0.5) }).parse(req.query); res.json({ data: await svc.density(req.auth!, q, q.cellSize) }); });
gisRouter.get('/regions', async (req, res) => { res.json({ data: await svc.regions(req.auth!, filters.parse(req.query)) }); });
gisRouter.get('/compare-periods', async (req, res) => {
  const q = z.object({ fromA: date, toA: date, fromB: date, toB: date, herbariumId: z.string().uuid().optional(), familyId: z.string().uuid().optional() })
    .refine((p) => p.fromA <= p.toA && p.fromB <= p.toB, 'A period must not end before it starts').parse(req.query);
  res.json({ data: await svc.comparePeriods(req.auth!, { from: q.fromA, to: q.toA }, { from: q.fromB, to: q.toB }, { herbariumId: q.herbariumId, familyId: q.familyId }) });
});
gisRouter.get('/coverage', async (req, res) => { const q = filters.extend({ cellSize: cell.default(0.5) }).parse(req.query); res.json({ data: await svc.coverage(req.auth!, q, q.cellSize) }); });
gisRouter.get('/distribution', async (req, res) => { const q = filters.extend({ taxonId: z.string().uuid() }).parse(req.query); res.json({ data: await svc.distribution(req.auth!, q.taxonId, q) }); });
