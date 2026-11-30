import { sql, type RawBuilder } from 'kysely';
import type { z } from 'zod';
import type { ConditionNode, QueryNode, savedSearchSchema, searchRunSchema } from '@herbarium/shared';
import { db } from '../../database/db';
import { businessRule, conflict, forbidden, notFound } from '../../utils/errors';
import { csvRow } from '../../utils/csv';
import { offsetOf, pageMeta } from '../../utils/pagination';
import type { AuthContext } from '../../types/express';
import { recordAudit, type AuditCtx } from '../audit/audit.service';
import { coordinatesFor } from '../specimens/specimens.policy';

type Run = z.infer<typeof searchRunSchema>; type Saved = z.infer<typeof savedSearchSchema>;
const esc = (s: string) => s.replace(/[%_\\]/g, '\\$&');
const J = (parts: RawBuilder<unknown>[], sep: RawBuilder<unknown>) => sql.join(parts, sep);

/**
 * Field expressions are fixed SQL fragments chosen from a whitelist; user input only ever appears as bound parameters.
 * The result is therefore safe against injection however the query tree is crafted.
 */
function condition(c: ConditionNode): RawBuilder<unknown> {
  const v = c.value;
  const col: Record<string, RawBuilder<unknown>> = {
    family: sql`t.family_id`, genus: sql`t.genus_id`, scientificName: sql`t.scientific_name`, commonName: sql`s.common_name`, fieldNumber: sql`s.field_number`,
    region: sql`ce.region`, locality: sql`ce.locality`, collectionYear: sql`extract(year FROM ce.event_date)`, collectionDate: sql`ce.event_date`,
    physicalCondition: sql`s.physical_condition`, availability: sql`s.availability`, recordStatus: sql`s.record_status`, visibility: sql`s.visibility`, herbariumId: sql`s.herbarium_id`,
  };
  const f = c.field;
  if (f === 'taxon') return sql`t.path LIKE (SELECT path FROM taxa WHERE id = ${v as string}) || '%'`;
  if (f === 'collector') return sql`EXISTS (SELECT 1 FROM collection_event_collectors cc JOIN collectors co ON co.id = cc.collector_id WHERE cc.event_id = ce.id AND co.full_name ILIKE ${'%' + esc(v as string) + '%'})`;
  if (f === 'hasCoordinates') return v ? sql`ce.location IS NOT NULL` : sql`ce.location IS NULL`;
  if (f === 'hasPhoto') { const e = sql`EXISTS (SELECT 1 FROM specimen_files sf WHERE sf.specimen_id = s.id AND sf.role = 'main_photo')`; return v ? e : sql`NOT ${e}`; }
  if (f === 'identificationStatus') {
    const cur = sql`EXISTS (SELECT 1 FROM identifications x WHERE x.specimen_id = s.id AND x.is_current)`;
    const pend = sql`EXISTS (SELECT 1 FROM identifications x WHERE x.specimen_id = s.id AND x.status = 'proposed')`;
    const e = v === 'identified' ? cur : v === 'pending' ? sql`(NOT ${cur} AND ${pend})` : sql`(NOT ${cur} AND NOT ${pend})`;
    return c.operator === 'neq' ? sql`NOT ${e}` : e;
  }
  const x = col[f]!;
  switch (c.operator) {
    case 'eq': return typeof v === 'string' && f === 'scientificName' ? sql`lower(${x}) = lower(${v})` : sql`${x} = ${v as string}`;
    case 'neq': return sql`${x} IS DISTINCT FROM ${v as string}`;
    case 'in': return sql`${x} IN (${sql.join(v as string[])})`;
    case 'contains': return sql`${x} ILIKE ${'%' + esc(v as string) + '%'}`;
    case 'gte': return sql`${x} >= ${v as string}`;
    case 'lte': return sql`${x} <= ${v as string}`;
    case 'between': return sql`${x} BETWEEN ${(v as string[])[0]!} AND ${(v as string[])[1]!}`;
  }
}
const compile = (n: QueryNode): RawBuilder<unknown> => n.type === 'condition' ? condition(n) : sql`(${J(n.children.map(compile), n.op === 'and' ? sql` AND ` : sql` OR `)})`;

const mentionsRecordStatus = (n: QueryNode): boolean => n.type === 'condition' ? n.field === 'recordStatus' : n.children.some(mentionsRecordStatus);

function fromWhere(actor: AuthContext, query: QueryNode) {
  const ids = actor.herbariumIds;
  const scope = ids.length ? sql`(s.herbarium_id IN (${sql.join(ids)}) OR (s.visibility = 'public' AND s.record_status = 'active'))` : sql`(s.visibility = 'public' AND s.record_status = 'active')`;
  return sql`FROM specimens s JOIN herbaria h ON h.id = s.herbarium_id LEFT JOIN collection_events ce ON ce.id = s.collection_event_id
    LEFT JOIN identifications i ON i.specimen_id = s.id AND i.is_current LEFT JOIN taxa t ON t.id = i.taxon_id LEFT JOIN taxa f ON f.id = t.family_id
    WHERE ${scope} ${mentionsRecordStatus(query) ? sql`` : sql`AND s.record_status = 'active'`} AND (${compile(query)})`;
}
const SORT: Record<string, RawBuilder<unknown>> = { accession: sql`s.accession_code`, scientificName: sql`t.scientific_name`, collectionDate: sql`ce.event_date`, createdAt: sql`s.created_at` };

export async function run(actor: AuthContext, input: Run) {
  const from = fromWhere(actor, input.query);
  const total = await sql<{ n: string }>`SELECT count(*) n ${from}`.execute(db);
  const rows = await sql<{ id: string; accession_code: string; scientific_name: string | null; family: string | null; region: string | null; d: string | null; physical_condition: string | null; visibility: string; availability: string; record_status: string }>`
    SELECT s.id, s.accession_code, t.scientific_name, f.scientific_name family, ce.region, ce.event_date::text d, s.physical_condition, s.visibility, s.availability, s.record_status ${from}
    ORDER BY ${SORT[input.sort]!} ${input.order === 'asc' ? sql`ASC` : sql`DESC`} NULLS LAST, s.id LIMIT ${input.pageSize} OFFSET ${offsetOf(input)}`.execute(db);
  return { data: rows.rows.map((r) => ({ id: r.id, accessionCode: r.accession_code, scientificName: r.scientific_name, family: r.family, region: r.region, collectionDate: r.d, physicalCondition: r.physical_condition, visibility: r.visibility, availability: r.availability, recordStatus: r.record_status })), meta: pageMeta(input, Number(total.rows[0]!.n)) };
}

const EXPORT_LIMIT = 10_000;
export async function exportCsv(actor: AuthContext, query: QueryNode, ctx: AuditCtx) {
  const from = fromWhere(actor, query);
  const rows = await sql<{ accession_code: string; herbarium: string; scientific_name: string | null; family: string | null; common_name: string | null; d: string | null; region: string | null; physical_condition: string | null; herbarium_id: string; restricted: boolean; lat: number | null; lon: number | null }>`
    SELECT s.accession_code, h.name herbarium, t.scientific_name, f.scientific_name family, s.common_name, ce.event_date::text d, ce.region, s.physical_condition, s.herbarium_id, s.restricted_coordinates restricted,
      ST_Y(ce.location::geometry) lat, ST_X(ce.location::geometry) lon ${from} ORDER BY s.accession_code LIMIT ${EXPORT_LIMIT + 1}`.execute(db);
  if (rows.rows.length > EXPORT_LIMIT) throw businessRule(`Export is limited to ${EXPORT_LIMIT} rows; narrow the query`);
  const out = [csvRow(['accession_code', 'herbarium', 'scientific_name', 'family', 'common_name', 'collection_date', 'region', 'latitude', 'longitude', 'coordinate_precision', 'physical_condition'])];
  for (const r of rows.rows) {
    const c = coordinatesFor(actor, { herbarium_id: r.herbarium_id, restricted_coordinates: r.restricted, latitude: r.lat, longitude: r.lon });
    const exact = c?.precision === 'exact' ? c : null; // exports never carry generalised or restricted coordinates
    out.push(csvRow([r.accession_code, r.herbarium, r.scientific_name, r.family, r.common_name, r.d, r.region, exact?.latitude, exact?.longitude, exact ? 'exact' : '', r.physical_condition]));
  }
  await db.transaction().execute((trx) => recordAudit(trx, ctx, { action: 'search.exported', entityType: 'export', entityId: null, after: { rows: rows.rows.length } }));
  return out.join('\r\n') + '\r\n';
}

// ---- saved searches ----
const dto = (r: { id: string; name: string; query: unknown; shared: boolean; owner_id: string; owner: string }, actor: AuthContext) => ({ id: r.id, name: r.name, query: r.query, shared: r.shared, mine: r.owner_id === actor.userId, owner: r.owner });
export async function listSaved(actor: AuthContext) {
  const rows = await db.selectFrom('saved_searches as q').innerJoin('users as u', 'u.id', 'q.owner_id').select(['q.id', 'q.name', 'q.query', 'q.shared', 'q.owner_id', 'u.full_name as owner'])
    .where((eb) => eb.or([eb('q.owner_id', '=', actor.userId), eb('q.shared', '=', true)])).orderBy('q.name').execute();
  return rows.map((r) => dto(r, actor));
}
async function loadSaved(id: string, actor: AuthContext) {
  const r = await db.selectFrom('saved_searches as q').innerJoin('users as u', 'u.id', 'q.owner_id').select(['q.id', 'q.name', 'q.query', 'q.shared', 'q.owner_id', 'u.full_name as owner']).where('q.id', '=', id).executeTakeFirst();
  if (!r || (r.owner_id !== actor.userId && !r.shared)) throw notFound('Saved search not found');
  return r;
}
export async function saveSearch(input: Saved, actor: AuthContext, ctx: AuditCtx, id?: string) {
  try {
    const savedId = await db.transaction().execute(async (trx) => {
      if (id) {
        const cur = await trx.selectFrom('saved_searches').select('owner_id').where('id', '=', id).forUpdate().executeTakeFirst();
        if (!cur) throw notFound('Saved search not found');
        if (cur.owner_id !== actor.userId) throw forbidden('Only the owner can change a saved search');
        await trx.updateTable('saved_searches').set({ name: input.name, query: JSON.stringify(input.query), shared: input.shared }).where('id', '=', id).execute();
        return id;
      }
      const r = await trx.insertInto('saved_searches').values({ owner_id: actor.userId, name: input.name, query: JSON.stringify(input.query), shared: input.shared }).returning('id').executeTakeFirstOrThrow();
      await recordAudit(trx, ctx, { action: 'search.saved', entityType: 'saved_search', entityId: r.id, after: { name: input.name, shared: input.shared } });
      return r.id;
    });
    return dto(await loadSaved(savedId, actor), actor);
  } catch (e) { throw (e as { code?: string }).code === '23505' ? conflict('You already have a saved search with this name') : e; }
}
export async function deleteSaved(id: string, actor: AuthContext, ctx: AuditCtx) {
  await db.transaction().execute(async (trx) => {
    const r = await trx.deleteFrom('saved_searches').where('id', '=', id).where('owner_id', '=', actor.userId).returning('id').execute();
    if (!r.length) throw notFound('Saved search not found');
    await recordAudit(trx, ctx, { action: 'search.deleted', entityType: 'saved_search', entityId: id });
  });
}
export async function runSaved(id: string, actor: AuthContext, page: { page: number; pageSize: number }) {
  const r = await loadSaved(id, actor); // runs with the RUNNER's access, never the owner's
  return run(actor, { query: r.query as QueryNode, page: page.page, pageSize: page.pageSize, sort: 'accession', order: 'asc' });
}
