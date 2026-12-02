import { Router } from 'express';
import { sql } from 'kysely';
import { z } from 'zod';
import { db } from '../../database/db';
import { authenticate } from '../../middleware/authenticate';
import { requireAnyPermission, requirePermission } from '../../middleware/authorize';
import { conflict, forbidden, notFound } from '../../utils/errors';
import { ctxOf, recordAudit } from '../audit/audit.service';

const code = z.string().trim().regex(/^[A-Z0-9_-]{2,20}$/, 'Use 2-20 characters: A-Z, 0-9, _ or -');
const optText = (max: number) => z.string().trim().max(max).transform((v) => (v === '' ? null : v)).nullable().optional();
const locationSchema = z.object({
  address: optText(300),
  city: optText(120),
  country: optText(120),
  building: optText(160),
  room: optText(80),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
}).strict().nullable().optional();

const institutionCreate = z.object({ name: z.string().trim().min(2).max(200), code, location: locationSchema }).strict();
const institutionPatch = z.object({ name: z.string().trim().min(2).max(200).optional(), isActive: z.boolean().optional(), location: locationSchema }).strict();
const herbariumCreate = z.object({
  institutionId: z.string().uuid(), name: z.string().trim().min(2).max(200), code,
  accessionPrefix: z.string().trim().regex(/^[A-Z]{2,6}$/).default('HER'),
  location: locationSchema,
}).strict();
const herbariumPatch = z.object({ name: z.string().trim().min(2).max(200).optional(), isActive: z.boolean().optional(), location: locationSchema }).strict();
const id = z.object({ id: z.string().uuid() });

const dupe = (err: unknown) => (err as { code?: string })?.code === '23505';
const instDto = (r: { id: string; name: string; code: string; is_active: boolean; settings: unknown }) => ({
  id: r.id, name: r.name, code: r.code, is_active: r.is_active,
  location: ((r.settings as Record<string, unknown> | null)?.location as Record<string, unknown> | undefined) ?? null,
});
const herbDto = (r: { id: string; institution_id: string; name: string; code: string; accession_prefix: string; is_active: boolean; settings: unknown }) => ({
  id: r.id, institution_id: r.institution_id, name: r.name, code: r.code, accession_prefix: r.accession_prefix, is_active: r.is_active,
  location: ((r.settings as Record<string, unknown> | null)?.location as Record<string, unknown> | undefined) ?? null,
});
const jsonb = (v: unknown) => sql`${JSON.stringify(v)}::jsonb` as never;

export const institutionsRouter = Router();
institutionsRouter.use(authenticate);

institutionsRouter.get('/', requirePermission('institution:read'), async (req, res) => {
  const actor = req.auth!;
  let q = db.selectFrom('institutions').select(['id', 'name', 'code', 'is_active', 'settings']).orderBy('name');
  if (!actor.permissions.has('institution:manage') && actor.institutionId) {
    q = q.where('id', '=', actor.institutionId);
  }
  const rows = await q.execute();
  res.json({ data: rows.map(instDto) });
});
institutionsRouter.post('/', requirePermission('institution:manage'), async (req, res) => {
  const b = institutionCreate.parse(req.body);
  try {
    const row = await db.transaction().execute(async (trx) => {
      const settings = jsonb(b.location ? { location: b.location } : {});
      const r = await trx.insertInto('institutions').values({ name: b.name, code: b.code, settings }).returning(['id', 'name', 'code', 'is_active', 'settings']).executeTakeFirstOrThrow();
      await recordAudit(trx, ctxOf(req), { action: 'institution.created', entityType: 'institution', entityId: r.id, after: instDto(r) });
      return instDto(r);
    });
    res.status(201).json({ data: row });
  } catch (err) { throw dupe(err) ? conflict('Institution code already exists') : err; }
});
institutionsRouter.patch('/:id', requirePermission('institution:manage'), async (req, res) => {
  const { id: iid } = id.parse(req.params); const b = institutionPatch.parse(req.body);
  const row = await db.transaction().execute(async (trx) => {
    const before = await trx.selectFrom('institutions').select(['id', 'name', 'is_active', 'settings']).where('id', '=', iid).forUpdate().executeTakeFirst();
    if (!before) throw notFound('Institution not found');
    const nextSettings = b.location !== undefined ? jsonb({ ...(before.settings as Record<string, unknown>), location: b.location }) : undefined;
    const r = await trx.updateTable('institutions').set({ ...(b.name && { name: b.name }), ...(b.isActive !== undefined && { is_active: b.isActive }), ...(nextSettings !== undefined && { settings: nextSettings }) })
      .where('id', '=', iid).returning(['id', 'name', 'code', 'is_active', 'settings']).executeTakeFirstOrThrow();
    await recordAudit(trx, ctxOf(req), { action: 'institution.updated', entityType: 'institution', entityId: iid, before, after: instDto(r) });
    return instDto(r);
  });
  res.json({ data: row });
});

export const herbariaRouter = Router();
herbariaRouter.use(authenticate);
herbariaRouter.get('/', requirePermission('institution:read'), async (req, res) => {
  const actor = req.auth!;
  const q = z.object({ institutionId: z.string().uuid().optional() }).parse(req.query);
  let query = db.selectFrom('herbaria').select(['id', 'institution_id', 'name', 'code', 'accession_prefix', 'is_active', 'settings']).orderBy('name');
  if (!actor.permissions.has('institution:manage') && actor.institutionId) {
    if (q.institutionId && q.institutionId !== actor.institutionId) {
      throw forbidden('You can only access collections within your assigned institution');
    }
    query = query.where('institution_id', '=', actor.institutionId);
  } else if (q.institutionId) {
    query = query.where('institution_id', '=', q.institutionId);
  }
  res.json({ data: (await query.execute()).map(herbDto) });
});
herbariaRouter.post('/', requireAnyPermission('institution:manage', 'collection:manage'), async (req, res) => {
  const actor = req.auth!;
  const b = herbariumCreate.parse(req.body);
  if (!actor.permissions.has('institution:manage')) {
    if (!actor.institutionId) throw forbidden('An assigned institution is required to manage collections');
    if (b.institutionId !== actor.institutionId) throw forbidden('You can only manage collections within your assigned institution');
  }
  try {
    const row = await db.transaction().execute(async (trx) => {
      const inst = await trx.selectFrom('institutions').select('id').where('id', '=', b.institutionId).executeTakeFirst();
      if (!inst) throw notFound('Institution not found');
      const settings = jsonb(b.location ? { location: b.location } : {});
      const r = await trx.insertInto('herbaria').values({ institution_id: b.institutionId, name: b.name, code: b.code, accession_prefix: b.accessionPrefix, settings })
        .returning(['id', 'institution_id', 'name', 'code', 'accession_prefix', 'is_active', 'settings']).executeTakeFirstOrThrow();
      if (!actor.permissions.has('institution:manage')) {
        await trx.insertInto('user_herbarium_access').values({ user_id: actor.userId, herbarium_id: r.id }).onConflict((oc) => oc.doNothing()).execute();
      }
      await recordAudit(trx, ctxOf(req), { action: 'herbarium.created', entityType: 'herbarium', entityId: r.id, after: herbDto(r) });
      return herbDto(r);
    });
    res.status(201).json({ data: row });
  } catch (err) { throw dupe(err) ? conflict('Herbarium code already exists in this institution') : err; }
});
herbariaRouter.patch('/:id', requireAnyPermission('institution:manage', 'collection:manage'), async (req, res) => {
  const actor = req.auth!;
  const { id: hid } = id.parse(req.params); const b = herbariumPatch.parse(req.body);
  const row = await db.transaction().execute(async (trx) => {
    const before = await trx.selectFrom('herbaria').select(['id', 'institution_id', 'name', 'is_active', 'settings']).where('id', '=', hid).forUpdate().executeTakeFirst();
    if (!before) throw notFound('Herbarium not found');
    if (!actor.permissions.has('institution:manage')) {
      if (!actor.institutionId || before.institution_id !== actor.institutionId) {
        throw forbidden('You can only manage collections within your assigned institution');
      }
    }
    const nextSettings = b.location !== undefined ? jsonb({ ...(before.settings as Record<string, unknown>), location: b.location }) : undefined;
    const r = await trx.updateTable('herbaria').set({ ...(b.name && { name: b.name }), ...(b.isActive !== undefined && { is_active: b.isActive }), ...(nextSettings !== undefined && { settings: nextSettings }) })
      .where('id', '=', hid).returning(['id', 'institution_id', 'name', 'code', 'accession_prefix', 'is_active', 'settings']).executeTakeFirstOrThrow();
    await recordAudit(trx, ctxOf(req), { action: 'herbarium.updated', entityType: 'herbarium', entityId: hid, before, after: herbDto(r) });
    return herbDto(r);
  });
  res.json({ data: row });
});
void sql;
