import { Router } from 'express';
import { sql } from 'kysely';
import { z } from 'zod';
import { db } from '../../database/db';
import { authenticate } from '../../middleware/authenticate';
import { requirePermission } from '../../middleware/authorize';
import { conflict, notFound } from '../../utils/errors';
import { ctxOf, recordAudit } from '../audit/audit.service';

const code = z.string().trim().regex(/^[A-Z0-9_-]{2,20}$/, 'Use 2-20 characters: A-Z, 0-9, _ or -');
const institutionCreate = z.object({ name: z.string().trim().min(2).max(200), code }).strict();
const institutionPatch = z.object({ name: z.string().trim().min(2).max(200).optional(), isActive: z.boolean().optional() }).strict();
const herbariumCreate = z.object({
  institutionId: z.string().uuid(), name: z.string().trim().min(2).max(200), code,
  accessionPrefix: z.string().trim().regex(/^[A-Z]{2,6}$/).default('HER'),
}).strict();
const herbariumPatch = z.object({ name: z.string().trim().min(2).max(200).optional(), isActive: z.boolean().optional() }).strict();
const id = z.object({ id: z.string().uuid() });

const dupe = (err: unknown) => (err as { code?: string })?.code === '23505';

export const institutionsRouter = Router();
institutionsRouter.use(authenticate);

institutionsRouter.get('/', requirePermission('institution:read'), async (_req, res) => {
  res.json({ data: await db.selectFrom('institutions').select(['id', 'name', 'code', 'is_active']).orderBy('name').execute() });
});
institutionsRouter.post('/', requirePermission('institution:manage'), async (req, res) => {
  const b = institutionCreate.parse(req.body);
  try {
    const row = await db.transaction().execute(async (trx) => {
      const r = await trx.insertInto('institutions').values({ name: b.name, code: b.code }).returning(['id', 'name', 'code', 'is_active']).executeTakeFirstOrThrow();
      await recordAudit(trx, ctxOf(req), { action: 'institution.created', entityType: 'institution', entityId: r.id, after: r });
      return r;
    });
    res.status(201).json({ data: row });
  } catch (err) { throw dupe(err) ? conflict('Institution code already exists') : err; }
});
institutionsRouter.patch('/:id', requirePermission('institution:manage'), async (req, res) => {
  const { id: iid } = id.parse(req.params); const b = institutionPatch.parse(req.body);
  const row = await db.transaction().execute(async (trx) => {
    const before = await trx.selectFrom('institutions').select(['id', 'name', 'is_active']).where('id', '=', iid).forUpdate().executeTakeFirst();
    if (!before) throw notFound('Institution not found');
    const r = await trx.updateTable('institutions').set({ ...(b.name && { name: b.name }), ...(b.isActive !== undefined && { is_active: b.isActive }) })
      .where('id', '=', iid).returning(['id', 'name', 'code', 'is_active']).executeTakeFirstOrThrow();
    await recordAudit(trx, ctxOf(req), { action: 'institution.updated', entityType: 'institution', entityId: iid, before, after: r });
    return r;
  });
  res.json({ data: row });
});

export const herbariaRouter = Router();
herbariaRouter.use(authenticate);
herbariaRouter.get('/', requirePermission('institution:read'), async (req, res) => {
  const q = z.object({ institutionId: z.string().uuid().optional() }).parse(req.query);
  let query = db.selectFrom('herbaria').select(['id', 'institution_id', 'name', 'code', 'accession_prefix', 'is_active']).orderBy('name');
  if (q.institutionId) query = query.where('institution_id', '=', q.institutionId);
  res.json({ data: await query.execute() });
});
herbariaRouter.post('/', requirePermission('institution:manage'), async (req, res) => {
  const b = herbariumCreate.parse(req.body);
  try {
    const row = await db.transaction().execute(async (trx) => {
      const inst = await trx.selectFrom('institutions').select('id').where('id', '=', b.institutionId).executeTakeFirst();
      if (!inst) throw notFound('Institution not found');
      const r = await trx.insertInto('herbaria').values({ institution_id: b.institutionId, name: b.name, code: b.code, accession_prefix: b.accessionPrefix })
        .returning(['id', 'institution_id', 'name', 'code', 'accession_prefix', 'is_active']).executeTakeFirstOrThrow();
      await recordAudit(trx, ctxOf(req), { action: 'herbarium.created', entityType: 'herbarium', entityId: r.id, after: r });
      return r;
    });
    res.status(201).json({ data: row });
  } catch (err) { throw dupe(err) ? conflict('Herbarium code already exists in this institution') : err; }
});
herbariaRouter.patch('/:id', requirePermission('institution:manage'), async (req, res) => {
  const { id: hid } = id.parse(req.params); const b = herbariumPatch.parse(req.body);
  const row = await db.transaction().execute(async (trx) => {
    const before = await trx.selectFrom('herbaria').select(['id', 'name', 'is_active']).where('id', '=', hid).forUpdate().executeTakeFirst();
    if (!before) throw notFound('Herbarium not found');
    const r = await trx.updateTable('herbaria').set({ ...(b.name && { name: b.name }), ...(b.isActive !== undefined && { is_active: b.isActive }) })
      .where('id', '=', hid).returning(['id', 'institution_id', 'name', 'code', 'accession_prefix', 'is_active']).executeTakeFirstOrThrow();
    await recordAudit(trx, ctxOf(req), { action: 'herbarium.updated', entityType: 'herbarium', entityId: hid, before, after: r });
    return r;
  });
  res.json({ data: row });
});
void sql;
