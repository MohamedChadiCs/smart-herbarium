import { sql, type Expression, type SqlBool } from 'kysely';
import type { SpecimenCreateInput, SpecimenUpdateInput } from '@herbarium/shared';
import { db, type Db } from '../../database/db';
import { businessRule, conflict, forbidden, notFound } from '../../utils/errors';
import { csvRow } from '../../utils/csv';
import { offsetOf, pageMeta } from '../../utils/pagination';
import type { AuthContext } from '../../types/express';
import { recordAudit, type AuditCtx } from '../audit/audit.service';
import { issueCode } from '../codes/codes.service';
import { proposeInTx } from '../identifications/identifications.service';
import { canViewSpecimen, coordinatesFor, hasHerbariumAccess } from './specimens.policy';

type Collection = NonNullable<SpecimenCreateInput['collection']>;

const escLike = (s: string) => s.replace(/[%_\\]/g, '\\$&');

// ---------- shared query pieces ----------
const detailQuery = (exec: Db) => exec.selectFrom('specimens as s')
  .innerJoin('herbaria as h', 'h.id', 's.herbarium_id')
  .leftJoin('collection_events as ce', 'ce.id', 's.collection_event_id')
  .leftJoin('identifications as i', (j) => j.onRef('i.specimen_id', '=', 's.id').on('i.is_current', '=', true))
  .leftJoin('taxa as t', 't.id', 'i.taxon_id')
  .leftJoin('taxa as f', 'f.id', 't.family_id')
  .leftJoin('taxa as g', 'g.id', 't.genus_id')
  .select([
    's.id', 's.herbarium_id', 's.accession_code', 's.field_number', 's.common_name', 's.description', 's.morphology',
    's.preservation_method', 's.preservation_date', 's.physical_condition', 's.damage_observations', 's.conservation_notes',
    's.last_inspection_date', 's.visibility', 's.restricted_coordinates', 's.record_status', 's.archived_at', 's.archive_reason',
    's.availability', 's.digitisation_status', 's.digitisation_submitted_by', 's.digitisation_submitted_at', 's.digitisation_verified_at',
    's.digitisation_published_at', 's.digitisation_notes',
    's.version', 's.created_at', 's.updated_at', 's.collection_event_id', 's.owner_id',
    'h.name as herbarium_name', 'ce.event_date', 'ce.locality', 'ce.region', 'ce.habitat', 'ce.altitude_m',
    'ce.coordinate_uncertainty_m', 'ce.environmental_notes',
    't.id as taxon_id', 't.scientific_name', 't.authorship as taxon_authorship', 'f.scientific_name as family', 'g.scientific_name as genus',
    'i.id as identification_id',
    sql<number | null>`ST_Y(ce.location::geometry)`.as('latitude'),
    sql<number | null>`ST_X(ce.location::geometry)`.as('longitude'),
  ]);
type DetailRow = Awaited<ReturnType<ReturnType<typeof detailQuery>['executeTakeFirstOrThrow']>>;

async function collectorsOf(exec: Db, eventId: string | null): Promise<string[]> {
  if (!eventId) return [];
  const rows = await exec.selectFrom('collection_event_collectors as cc').innerJoin('collectors as c', 'c.id', 'cc.collector_id')
    .select('c.full_name').where('cc.event_id', '=', eventId).orderBy('cc.position').execute();
  return rows.map((r) => r.full_name);
}

/** Editable-field snapshot used for before/after audit diffs. */
async function snapshot(exec: Db, id: string) {
  const r = await detailQuery(exec).where('s.id', '=', id).executeTakeFirstOrThrow();
  return {
    fieldNumber: r.field_number, commonName: r.common_name, description: r.description, morphology: r.morphology,
    preservationMethod: r.preservation_method, preservationDate: r.preservation_date, physicalCondition: r.physical_condition,
    damageObservations: r.damage_observations, conservationNotes: r.conservation_notes, lastInspectionDate: r.last_inspection_date,
    visibility: r.visibility, restrictedCoordinates: r.restricted_coordinates,
    'collection.eventDate': r.event_date, 'collection.locality': r.locality, 'collection.region': r.region, 'collection.habitat': r.habitat,
    'collection.altitudeM': r.altitude_m, 'collection.latitude': r.latitude, 'collection.longitude': r.longitude,
    'collection.coordinateUncertaintyM': r.coordinate_uncertainty_m, 'collection.environmentalNotes': r.environmental_notes,
    'collection.collectors': await collectorsOf(exec, r.collection_event_id),
  } as Record<string, unknown>;
}
function diff(before: Record<string, unknown>, after: Record<string, unknown>) {
  const b: Record<string, unknown> = {}, a: Record<string, unknown> = {};
  for (const k of Object.keys(after)) if (JSON.stringify(before[k]) !== JSON.stringify(after[k])) { b[k] = before[k]; a[k] = after[k]; }
  return { before: b, after: a, changed: Object.keys(a).length > 0 };
}

// ---------- collection events ----------
async function upsertCollectors(trx: Db, eventId: string, names: string[]) {
  await trx.deleteFrom('collection_event_collectors').where('event_id', '=', eventId).execute();
  let pos = 0;
  for (const raw of [...new Set(names.map((n) => n.trim()))]) {
    const c = await sql<{ id: string }>`INSERT INTO collectors (full_name) VALUES (${raw})
      ON CONFLICT ((lower(full_name))) DO UPDATE SET full_name = collectors.full_name RETURNING id`.execute(trx);
    await trx.insertInto('collection_event_collectors').values({ event_id: eventId, collector_id: c.rows[0]!.id, position: pos++ }).execute();
  }
}
const locationExpr = (lat: number, lon: number) => sql`ST_SetSRID(ST_MakePoint(${lon}, ${lat}), 4326)::geography`;

async function createEvent(trx: Db, herbariumId: string, c: Collection, userId: string) {
  const ev = await trx.insertInto('collection_events').values({
    id: crypto.randomUUID(), herbarium_id: herbariumId, event_date: c.eventDate ?? null, locality: c.locality ?? null, region: c.region ?? null,
    habitat: c.habitat ?? null, altitude_m: c.altitudeM ?? null, coordinate_uncertainty_m: c.coordinateUncertaintyM ?? null,
    environmental_notes: c.environmentalNotes ?? null, created_by: userId,
    location: c.latitude != null && c.longitude != null ? locationExpr(c.latitude, c.longitude) : null,
  }).returning('id').executeTakeFirstOrThrow();
  if (c.collectors?.length) await upsertCollectors(trx, ev.id, c.collectors);
  return ev.id;
}

async function updateEvent(trx: Db, eventId: string, c: Collection) {
  const set: Record<string, unknown> = {};
  if (c.eventDate !== undefined) set.event_date = c.eventDate;
  if (c.locality !== undefined) set.locality = c.locality;
  if (c.region !== undefined) set.region = c.region;
  if (c.habitat !== undefined) set.habitat = c.habitat;
  if (c.altitudeM !== undefined) set.altitude_m = c.altitudeM;
  if (c.coordinateUncertaintyM !== undefined) set.coordinate_uncertainty_m = c.coordinateUncertaintyM;
  if (c.environmentalNotes !== undefined) set.environmental_notes = c.environmentalNotes;
  if (c.latitude !== undefined || c.longitude !== undefined) set.location = c.latitude != null && c.longitude != null ? locationExpr(c.latitude, c.longitude) : null;
  if (Object.keys(set).length) await trx.updateTable('collection_events').set(set as never).where('id', '=', eventId).execute();
  if (c.collectors) await upsertCollectors(trx, eventId, c.collectors);
}

// ---------- create ----------
export async function createSpecimen(input: SpecimenCreateInput, actor: AuthContext, ctx: AuditCtx) {
  if (!hasHerbariumAccess(actor, input.herbariumId)) throw forbidden('You do not have access to this herbarium');
  const id = await db.transaction().execute(async (trx) => {
    const h = await trx.selectFrom('herbaria').select(['id', 'accession_prefix', 'is_active']).where('id', '=', input.herbariumId).executeTakeFirst();
    if (!h) throw notFound('Herbarium not found');
    if (!h.is_active) throw businessRule('This herbarium is inactive');
    const year = new Date().getUTCFullYear();
    const n = await sql<{ last_value: number }>`INSERT INTO accession_counters (prefix, year, last_value) VALUES (${h.accession_prefix}, ${year}, 1)
      ON CONFLICT (prefix, year) DO UPDATE SET last_value = accession_counters.last_value + 1 RETURNING last_value`.execute(trx);
    const accession = `${h.accession_prefix}-${year}-${String(n.rows[0]!.last_value).padStart(6, '0')}`;

    const eventId = input.collection ? await createEvent(trx, h.id, input.collection, actor.userId) : null;
    const sid = crypto.randomUUID();
    await trx.insertInto('specimens').values({
      id: sid, herbarium_id: h.id, accession_code: accession, collection_event_id: eventId, field_number: input.fieldNumber ?? null,
      common_name: input.commonName ?? null, description: input.description ?? null,
      morphology: JSON.stringify(Object.fromEntries(Object.entries(input.morphology ?? {}).filter(([, v]) => v != null))),
      preservation_method: input.preservationMethod ?? null, preservation_date: input.preservationDate ?? null,
      physical_condition: input.physicalCondition ?? null, damage_observations: input.damageObservations ?? null,
      conservation_notes: input.conservationNotes ?? null, last_inspection_date: input.lastInspectionDate ?? null,
      archived_at: null, archived_by: null, archive_reason: null, owner_id: actor.userId,
    }).execute();
    await issueCode(trx, sid, 'qr', actor.userId, accession);
    await issueCode(trx, sid, 'code128', actor.userId, accession);
    if (input.initialTaxonId) await proposeInTx(trx, sid, { taxonId: input.initialTaxonId }, actor.userId, ctx);
    await recordAudit(trx, ctx, { action: 'specimen.created', entityType: 'specimen', entityId: sid, after: { accessionCode: accession, herbariumId: h.id } });
    return sid;
  });
  return getSpecimen(id, actor);
}

// ---------- read ----------
async function filesOf(exec: Db, specimenId: string) {
  const rows = await exec.selectFrom('specimen_files as sf').innerJoin('files as f', 'f.id', 'sf.file_id')
    .select(['f.id', 'sf.role', 'sf.category', 'sf.caption', 'f.mime_type', 'f.size_bytes', 'f.original_name', 'f.created_at'])
    .where('sf.specimen_id', '=', specimenId).orderBy('f.created_at').execute();
  return rows.map((r) => ({ id: r.id, role: r.role, category: r.category, caption: r.caption, mimeType: r.mime_type, sizeBytes: Number(r.size_bytes), originalName: r.original_name, url: `/api/v1/files/${r.id}`, createdAt: r.created_at }));
}

function toDto(r: DetailRow, actor: AuthContext) {
  const coords = coordinatesFor(actor, { herbarium_id: r.herbarium_id, restricted_coordinates: r.restricted_coordinates, latitude: r.latitude, longitude: r.longitude });
  return {
    id: r.id, accessionCode: r.accession_code, herbariumId: r.herbarium_id, herbarium: r.herbarium_name,
    fieldNumber: r.field_number, commonName: r.common_name, description: r.description, morphology: r.morphology,
    currentIdentification: r.taxon_id ? { identificationId: r.identification_id, taxonId: r.taxon_id, scientificName: r.scientific_name, authorship: r.taxon_authorship, family: r.family, genus: r.genus } : null,
    collection: r.collection_event_id ? {
      eventDate: r.event_date, locality: r.locality, region: r.region, habitat: r.habitat, altitudeM: r.altitude_m,
      coordinates: coords, coordinateUncertaintyM: coords?.precision === 'exact' ? r.coordinate_uncertainty_m : null, environmentalNotes: r.environmental_notes,
    } : null,
    preservation: { method: r.preservation_method, date: r.preservation_date, physicalCondition: r.physical_condition, damageObservations: r.damage_observations, conservationNotes: r.conservation_notes, lastInspectionDate: r.last_inspection_date },
    visibility: r.visibility, restrictedCoordinates: r.restricted_coordinates, recordStatus: r.record_status, archivedAt: r.archived_at, archiveReason: r.archive_reason,
    availability: r.availability,
    digitisationStatus: r.digitisation_status,
    digitisation: {
      stage: r.digitisation_status,
      submittedById: r.digitisation_submitted_by,
      submittedAt: r.digitisation_submitted_at,
      verifiedAt: r.digitisation_verified_at,
      publishedAt: r.digitisation_published_at,
      notes: r.digitisation_notes,
    },
    version: r.version, createdAt: r.created_at, updatedAt: r.updated_at,
  };
}

async function currentLocationOf(exec: Db, specimenId: string) {
  const loc = await exec.selectFrom('specimen_locations as l').innerJoin('storage_units as u', 'u.id', 'l.storage_unit_id')
    .innerJoin('storage_unit_types as t', 't.id', 'u.type_id')
    .select(['u.id', 'u.code', 'u.name', 'u.path', 't.name as type'])
    .where('l.specimen_id', '=', specimenId).where('l.ended_at', 'is', null).executeTakeFirst();
  if (!loc) return null;
  const pathIds = loc.path.split('/').filter(Boolean);
  const chain = pathIds.length
    ? await exec.selectFrom('storage_units as u').innerJoin('storage_unit_types as t', 't.id', 'u.type_id')
        .select(['u.id', 'u.code', 'u.name', 't.name as type', 't.level_order'])
        .where('u.id', 'in', pathIds).orderBy('t.level_order').execute()
    : [];
  return {
    unitId: loc.id, code: loc.code, name: loc.name, type: loc.type,
    path: chain.map((c) => ({ id: c.id, code: c.code, name: c.name, type: c.type })),
  };
}

export async function getSpecimen(id: string, actor: AuthContext) {
  const r = await detailQuery(db).where('s.id', '=', id).executeTakeFirst();
  if (!r || !canViewSpecimen(actor, r)) throw notFound('Specimen not found');
  const member = hasHerbariumAccess(actor, r.herbarium_id);
  const base = toDto(r, actor);
  const pending = member ? await db.selectFrom('identifications').select((eb) => eb.fn.countAll<string>().as('n')).where('specimen_id', '=', id).where('status', '=', 'proposed').executeTakeFirstOrThrow() : null;
  const codes = member && (actor.permissions.has('code:manage') || actor.permissions.has('label:print'))
    ? await db.selectFrom('specimen_codes').select(['scheme', 'code_value', 'status']).where('specimen_id', '=', id).where('status', '=', 'active').execute() : [];
  const currentLocation = member ? await currentLocationOf(db, id) : null;
  return {
    ...base,
    collection: base.collection && { ...base.collection, collectors: await collectorsOf(db, r.collection_event_id) },
    pendingProposals: pending ? Number(pending.n) : 0,
    activeCodes: codes.map((c) => ({ scheme: c.scheme, codeValue: c.code_value })),
    currentLocation,
    files: await filesOf(db, id),
  };
}

export interface ListQuery {
  page: number; pageSize: number; q?: string; herbariumId?: string; familyId?: string; genusId?: string; taxonId?: string;
  recordStatus: 'active' | 'archived' | 'all'; identification?: 'identified' | 'pending' | 'unidentified';
  digitisationStatus?: string; visibility?: string;
  collectedFrom?: string; collectedTo?: string; region?: string; sort: string; order: 'asc' | 'desc';
}

function listBase(actor: AuthContext, q: ListQuery) {
  let b = db.selectFrom('specimens as s')
    .innerJoin('herbaria as h', 'h.id', 's.herbarium_id')
    .leftJoin('collection_events as ce', 'ce.id', 's.collection_event_id')
    .leftJoin('identifications as i', (j) => j.onRef('i.specimen_id', '=', 's.id').on('i.is_current', '=', true))
    .leftJoin('taxa as t', 't.id', 'i.taxon_id')
    .leftJoin('taxa as f', 'f.id', 't.family_id');
  const ids = actor.herbariumIds;
  b = b.where((eb) => {
    const pub = eb.and([eb('s.visibility', '=', 'public'), eb('s.record_status', '=', 'active')]);
    return ids.length ? eb.or([eb('s.herbarium_id', 'in', ids), pub]) : pub;
  });
  if (q.recordStatus !== 'all') b = b.where('s.record_status', '=', q.recordStatus);
  if (q.herbariumId) b = b.where('s.herbarium_id', '=', q.herbariumId);
  if (q.familyId) b = b.where('t.family_id', '=', q.familyId);
  if (q.genusId) b = b.where('t.genus_id', '=', q.genusId);
  if (q.taxonId) b = b.where('i.taxon_id', '=', q.taxonId);
  if (q.visibility) b = b.where('s.visibility', '=', q.visibility as 'public');
  if (q.digitisationStatus) b = b.where('s.digitisation_status', '=', q.digitisationStatus as 'not_digitised');
  if (q.collectedFrom) b = b.where('ce.event_date', '>=', q.collectedFrom);
  if (q.collectedTo) b = b.where('ce.event_date', '<=', q.collectedTo);
  if (q.region) b = b.where('ce.region', 'ilike', `%${escLike(q.region)}%`);
  if (q.q) {
    // One lookup per field so each can use its own trigram index; an OR across joined tables would force a scan.
    const like = `%${escLike(q.q)}%`;
    b = b.where(sql<SqlBool>`s.id IN (
      SELECT id FROM specimens WHERE accession_code ILIKE ${like}
      UNION SELECT id FROM specimens WHERE common_name ILIKE ${like}
      UNION SELECT id FROM specimens WHERE field_number ILIKE ${like}
      UNION SELECT i2.specimen_id FROM identifications i2 JOIN taxa t2 ON t2.id = i2.taxon_id WHERE i2.is_current AND t2.scientific_name ILIKE ${like}
      UNION SELECT s2.id FROM specimens s2 JOIN collection_events ce2 ON ce2.id = s2.collection_event_id WHERE ce2.locality ILIKE ${like})`);
  }
  if (q.identification === 'identified') b = b.where('i.id', 'is not', null);
  else if (q.identification) {
    const pendingExists = sql<SqlBool>`EXISTS (SELECT 1 FROM identifications p WHERE p.specimen_id = s.id AND p.status = 'proposed')`;
    b = b.where('i.id', 'is', null).where(q.identification === 'pending' ? pendingExists : sql<SqlBool>`NOT ${pendingExists}`);
  }
  return b;
}

const SORTS: Record<string, Expression<unknown>> = {
  accession: sql`s.accession_code`, createdAt: sql`s.created_at`, scientificName: sql`t.scientific_name`, collectionDate: sql`ce.event_date`,
};

export async function listSpecimens(actor: AuthContext, q: ListQuery) {
  const base = listBase(actor, q);
  const total = await base.select((eb) => eb.fn.countAll<string>().as('n')).executeTakeFirstOrThrow();
  const rows = await base.select(['s.id', 's.accession_code', 's.common_name', 's.visibility', 's.record_status', 's.availability', 's.physical_condition', 's.digitisation_status', 's.herbarium_id', 'h.name as herbarium',
    't.scientific_name', 'f.scientific_name as family', 'ce.event_date', 'ce.region', 'ce.locality',
    sql<string | null>`(SELECT sf.file_id::text FROM specimen_files sf JOIN files f2 ON f2.id = sf.file_id WHERE sf.specimen_id = s.id AND sf.role IN ('main_photo','additional_photo') AND f2.mime_type LIKE 'image/%' ORDER BY (sf.role = 'main_photo') DESC, f2.created_at ASC LIMIT 1)`.as('main_photo_id')])
    .orderBy(SORTS[q.sort] ?? SORTS.accession!, (ob) => (q.order === 'asc' ? ob.asc().nullsLast() : ob.desc().nullsLast())).orderBy('s.id')
    .limit(q.pageSize).offset(offsetOf(q)).execute();
  return {
    data: rows.map((r) => ({ id: r.id, accessionCode: r.accession_code, scientificName: r.scientific_name, family: r.family, commonName: r.common_name, herbarium: r.herbarium, collectionDate: r.event_date, region: r.region, locality: r.locality, visibility: r.visibility, recordStatus: r.record_status, availability: r.availability, physicalCondition: r.physical_condition, digitisationStatus: r.digitisation_status, mainPhotoId: r.main_photo_id })),
    meta: pageMeta(q, Number(total.n)),
  };
}

// ---------- update ----------
export async function updateSpecimen(id: string, input: SpecimenUpdateInput, actor: AuthContext, ctx: AuditCtx) {
  await db.transaction().execute(async (trx) => {
    const s = await trx.selectFrom('specimens').select(['id', 'herbarium_id', 'version', 'record_status', 'collection_event_id', 'morphology', 'visibility', 'restricted_coordinates']).where('id', '=', id).forUpdate().executeTakeFirst();
    if (!s || !hasHerbariumAccess(actor, s.herbarium_id)) throw notFound('Specimen not found');
    if (s.version !== input.version) throw conflict('This specimen was modified by someone else; reload and retry');
    if (s.record_status === 'archived') throw businessRule('Archived specimens cannot be edited; restore the specimen first');
    if ((input.visibility !== undefined && input.visibility !== s.visibility) || (input.restrictedCoordinates !== undefined && input.restrictedCoordinates !== s.restricted_coordinates)) {
      if (!actor.permissions.has('specimen:publish')) throw forbidden('Changing visibility or coordinate restriction requires publishing rights');
    }
    const before = await snapshot(trx, id);
    const set: Record<string, unknown> = {};
    const map: Record<string, string> = { fieldNumber: 'field_number', commonName: 'common_name', description: 'description', preservationMethod: 'preservation_method', preservationDate: 'preservation_date', physicalCondition: 'physical_condition', damageObservations: 'damage_observations', conservationNotes: 'conservation_notes', lastInspectionDate: 'last_inspection_date', visibility: 'visibility', restrictedCoordinates: 'restricted_coordinates' };
    for (const [k, col] of Object.entries(map)) { const v = (input as Record<string, unknown>)[k]; if (v !== undefined) set[col] = v; }
    if (input.morphology) {
      const merged = { ...(s.morphology as Record<string, unknown>), ...input.morphology };
      set.morphology = JSON.stringify(Object.fromEntries(Object.entries(merged).filter(([, v]) => v != null)));
    }
    if (input.collection) {
      if (s.collection_event_id) await updateEvent(trx, s.collection_event_id, input.collection);
      else set.collection_event_id = await createEvent(trx, s.herbarium_id, input.collection, actor.userId);
    }
    await trx.updateTable('specimens').set({ ...set, version: sql<number>`version + 1` } as never).where('id', '=', id).execute();
    const d = diff(before, await snapshot(trx, id));
    await recordAudit(trx, ctx, { action: 'specimen.updated', entityType: 'specimen', entityId: id, before: d.before, after: d.after });
  });
  return getSpecimen(id, actor);
}

export async function archiveSpecimen(id: string, reason: string, actor: AuthContext, ctx: AuditCtx) {
  await db.transaction().execute(async (trx) => {
    const s = await trx.selectFrom('specimens').select(['herbarium_id', 'record_status', 'availability']).where('id', '=', id).forUpdate().executeTakeFirst();
    if (!s || !hasHerbariumAccess(actor, s.herbarium_id)) throw notFound('Specimen not found');
    if (s.record_status === 'archived') throw businessRule('Specimen is already archived');
    if (s.availability === 'on_loan') throw businessRule('A specimen on loan cannot be archived');
    await trx.updateTable('specimens').set({ record_status: 'archived', archived_at: new Date(), archived_by: actor.userId, archive_reason: reason, version: sql<number>`version + 1` }).where('id', '=', id).execute();
    await recordAudit(trx, ctx, { action: 'specimen.archived', entityType: 'specimen', entityId: id, after: { reason } });
  });
  return getSpecimen(id, actor);
}

export async function restoreSpecimen(id: string, actor: AuthContext, ctx: AuditCtx) {
  await db.transaction().execute(async (trx) => {
    const s = await trx.selectFrom('specimens').select(['herbarium_id', 'record_status']).where('id', '=', id).forUpdate().executeTakeFirst();
    if (!s || !hasHerbariumAccess(actor, s.herbarium_id)) throw notFound('Specimen not found');
    if (s.record_status !== 'archived') throw businessRule('Specimen is not archived');
    await trx.updateTable('specimens').set({ record_status: 'active', archived_at: null, archived_by: null, archive_reason: null, version: sql<number>`version + 1` }).where('id', '=', id).execute();
    await recordAudit(trx, ctx, { action: 'specimen.restored', entityType: 'specimen', entityId: id });
  });
  return getSpecimen(id, actor);
}

export async function specimenHistory(id: string, actor: AuthContext, p: { page: number; pageSize: number }) {
  const s = await db.selectFrom('specimens').select(['herbarium_id', 'visibility', 'record_status']).where('id', '=', id).executeTakeFirst();
  if (!s || !hasHerbariumAccess(actor, s.herbarium_id)) throw notFound('Specimen not found'); // history is internal
  const base = db.selectFrom('audit_logs as a').leftJoin('users as u', 'u.id', 'a.actor_id').where('a.entity_type', '=', 'specimen').where('a.entity_id', '=', id);
  const total = await base.select((eb) => eb.fn.countAll<string>().as('n')).executeTakeFirstOrThrow();
  const rows = await base.select(['a.id', 'a.action', 'a.before', 'a.after', 'a.created_at', 'u.full_name as actor']).orderBy('a.id', 'desc').limit(p.pageSize).offset(offsetOf(p)).execute();
  return { data: rows.map((r) => ({ id: r.id, action: r.action, actor: r.actor, before: r.before, after: r.after, at: r.created_at })), meta: pageMeta(p, Number(total.n)) };
}

// ---------- export ----------
const EXPORT_LIMIT = 10_000;
export async function exportCsv(actor: AuthContext, q: ListQuery, ctx: AuditCtx): Promise<string> {
  const rows = await listBase(actor, q)
    .select(['s.accession_code', 'h.name as herbarium', 't.scientific_name', 'f.scientific_name as family', 's.common_name', 'ce.event_date', 'ce.region', 'ce.locality', 's.physical_condition', 's.visibility', 's.record_status', 's.herbarium_id', 's.restricted_coordinates',
      sql<number | null>`ST_Y(ce.location::geometry)`.as('latitude'), sql<number | null>`ST_X(ce.location::geometry)`.as('longitude')])
    .orderBy('s.accession_code').limit(EXPORT_LIMIT + 1).execute();
  if (rows.length > EXPORT_LIMIT) throw businessRule(`Export is limited to ${EXPORT_LIMIT} rows; narrow the filters`);
  const lines = [csvRow(['accession_code', 'herbarium', 'scientific_name', 'family', 'common_name', 'collection_date', 'region', 'locality', 'latitude', 'longitude', 'coordinate_precision', 'physical_condition', 'visibility', 'record_status'])];
  for (const r of rows) {
    const c = coordinatesFor(actor, { herbarium_id: r.herbarium_id, restricted_coordinates: r.restricted_coordinates, latitude: r.latitude, longitude: r.longitude });
    const exact = c?.precision === 'exact' ? c : null; // exports never carry generalised or restricted coordinates
    lines.push(csvRow([r.accession_code, r.herbarium, r.scientific_name, r.family, r.common_name, r.event_date, r.region, r.locality, exact?.latitude, exact?.longitude, exact ? 'exact' : '', r.physical_condition, r.visibility, r.record_status]));
  }
  await db.transaction().execute((trx) => recordAudit(trx, ctx, { action: 'specimen.exported', entityType: 'export', entityId: null, after: { rows: rows.length, filters: { ...q, page: undefined, pageSize: undefined } } }));
  return lines.join('\r\n') + '\r\n';
}

// ---------- public projection ----------
/** What an anonymous visitor may see. Built field by field: never spread a database row here. */
export async function publicProjection(id: string) {
  const r = await detailQuery(db).where('s.id', '=', id).where('s.visibility', '=', 'public').where('s.record_status', '=', 'active').executeTakeFirst();
  if (!r) return null;
  const coords = coordinatesFor(null, { herbarium_id: r.herbarium_id, restricted_coordinates: r.restricted_coordinates, latitude: r.latitude, longitude: r.longitude });
  const photos = await db.selectFrom('specimen_files as sf').select(['sf.file_id', 'sf.role']).where('sf.specimen_id', '=', id).where('sf.role', 'in', ['main_photo', 'additional_photo']).execute();
  return {
    accessionCode: r.accession_code, herbarium: r.herbarium_name,
    scientificName: r.scientific_name, family: r.family, genus: r.genus, commonName: r.common_name,
    identificationStatus: r.taxon_id ? 'verified' : 'unverified',
    collection: r.collection_event_id ? { year: r.event_date ? Number(r.event_date.slice(0, 4)) : null, region: r.region, coordinates: coords } : null,
    photos: photos.map((p) => ({ role: p.role, url: `/api/v1/public/files/${p.file_id}` })),
  };
}
