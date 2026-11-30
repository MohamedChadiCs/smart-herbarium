import { sql } from 'kysely';
import type { z } from 'zod';
import type { duplicateProbeSchema, duplicateReviewSchema } from '@herbarium/shared';
import { db } from '../../database/db';
import { forbidden, notFound, businessRule } from '../../utils/errors';
import type { AuthContext } from '../../types/express';
import { recordAudit, type AuditCtx } from '../audit/audit.service';
import { hasHerbariumAccess } from '../specimens/specimens.policy';

export interface Probe { herbariumId: string; excludeId?: string; fieldNumber?: string | null; date?: string | null; collectors: string[]; locality?: string | null; lat?: number | null; lon?: number | null; taxonId?: string | null }
export interface DuplicateCandidate { specimenId: string; accessionCode: string; scientificName: string | null; collectionDate: string | null; locality: string | null; fieldNumber: string | null; score: number; reasons: string[]; review: 'unreviewed' | 'confirmed_duplicate' }

const NEAR_100 = 100, NEAR_50 = 50, THRESHOLD = 0.4;

/**
 * Heuristic warnings for HUMAN review. Scoring is transparent (each reason is listed) and nothing is merged,
 * hidden, or deleted. Candidates are limited to the same herbarium, and callers need edit rights because the
 * comparison uses exact coordinates.
 */
export async function findCandidates(p: Probe): Promise<DuplicateCandidate[]> {
  const names = p.collectors.map((c) => c.trim().toLowerCase()).filter(Boolean);
  const hasPoint = p.lat != null && p.lon != null;
  const point = hasPoint ? sql`ST_SetSRID(ST_MakePoint(${p.lon}, ${p.lat}), 4326)::geography` : sql`NULL::geography`;
  const num = p.fieldNumber?.trim() || null;
  const pre = [
    ...(num ? [sql`lower(s.field_number) = ${num.toLowerCase()}`] : []),
    ...(p.date ? [sql`ce.event_date = ${p.date}::date`] : []),
    ...(hasPoint ? [sql`ST_DWithin(ce.location, ${point}, ${NEAR_100})`] : []),
  ];
  if (!pre.length) return [];
  const rows = await sql<{ id: string; accession_code: string; field_number: string | null; d: string | null; locality: string | null; taxon_id: string | null; scientific_name: string | null; shared_collector: boolean; loc_sim: number; near100: boolean; near50: boolean; review: string | null }>`
    SELECT s.id, s.accession_code, s.field_number, ce.event_date::text d, ce.locality, t.id taxon_id, t.scientific_name,
      ${names.length ? sql`EXISTS (SELECT 1 FROM collection_event_collectors cc JOIN collectors c ON c.id = cc.collector_id WHERE cc.event_id = ce.id AND lower(c.full_name) IN (${sql.join(names)}))` : sql`false`} AS shared_collector,
      ${p.locality ? sql`similarity(coalesce(ce.locality, ''), ${p.locality})` : sql`0`}::float8 AS loc_sim,
      ${hasPoint ? sql`coalesce(ST_DWithin(ce.location, ${point}, ${NEAR_100}), false)` : sql`false`} AS near100,
      ${hasPoint ? sql`coalesce(ST_DWithin(ce.location, ${point}, ${NEAR_50}), false)` : sql`false`} AS near50,
      (SELECT dr.decision FROM duplicate_reviews dr WHERE dr.specimen_a_id = least(s.id, ${p.excludeId ?? '00000000-0000-0000-0000-000000000000'}::uuid) AND dr.specimen_b_id = greatest(s.id, ${p.excludeId ?? '00000000-0000-0000-0000-000000000000'}::uuid)) AS review
    FROM specimens s LEFT JOIN collection_events ce ON ce.id = s.collection_event_id
    LEFT JOIN identifications i ON i.specimen_id = s.id AND i.is_current LEFT JOIN taxa t ON t.id = i.taxon_id
    WHERE s.herbarium_id = ${p.herbariumId} AND s.record_status = 'active' ${p.excludeId ? sql`AND s.id <> ${p.excludeId}` : sql``}
      AND (${sql.join(pre, sql` OR `)}) LIMIT 200`.execute(db);

  const out: DuplicateCandidate[] = [];
  for (const r of rows.rows) {
    if (r.review === 'not_duplicate') continue;
    const sameNumber = !!num && r.field_number?.toLowerCase() === num.toLowerCase();
    const sameDate = !!p.date && r.d === p.date;
    const sameTaxon = !!p.taxonId && r.taxon_id === p.taxonId;
    const reasons: [number, string][] = [];
    if (sameNumber && r.shared_collector) reasons.push([0.9, 'Same collector and collection number']);
    else if (sameNumber) reasons.push([0.5, 'Same field/collection number']);
    if (sameDate && r.shared_collector && r.loc_sim >= 0.5) reasons.push([0.7, 'Same date, same collector and a similar locality']);
    else if (sameDate && r.shared_collector) reasons.push([0.5, 'Same date and same collector']);
    if (sameTaxon && sameDate && r.near100) reasons.push([0.6, 'Same taxon, same date, within 100 m']);
    else if (sameDate && r.near50) reasons.push([0.4, 'Same date, within 50 m']);
    if (!reasons.length) continue;
    const score = Math.max(...reasons.map((x) => x[0]));
    if (score < THRESHOLD) continue;
    out.push({ specimenId: r.id, accessionCode: r.accession_code, scientificName: r.scientific_name, collectionDate: r.d, locality: r.locality, fieldNumber: r.field_number, score, reasons: reasons.map((x) => x[1]), review: r.review === 'confirmed_duplicate' ? 'confirmed_duplicate' : 'unreviewed' });
  }
  return out.sort((a, b) => b.score - a.score || a.accessionCode.localeCompare(b.accessionCode)).slice(0, 20);
}

/** Pre-registration check from form values (nothing is saved). */
export async function checkProbe(input: z.infer<typeof duplicateProbeSchema>, actor: AuthContext) {
  if (!hasHerbariumAccess(actor, input.herbariumId)) throw forbidden('You do not have access to this herbarium');
  const c = input.collection ?? {};
  return findCandidates({ herbariumId: input.herbariumId, fieldNumber: input.fieldNumber, date: c.eventDate, collectors: c.collectors ?? [], locality: c.locality, lat: c.latitude, lon: c.longitude, taxonId: input.initialTaxonId });
}

async function probeOf(specimenId: string) {
  const s = await db.selectFrom('specimens as s').leftJoin('collection_events as ce', 'ce.id', 's.collection_event_id').leftJoin('identifications as i', (j) => j.onRef('i.specimen_id', '=', 's.id').on('i.is_current', '=', true))
    .select(['s.id', 's.herbarium_id', 's.field_number', 'ce.event_date', 'ce.locality', 'ce.id as event_id', 'i.taxon_id', sql<number | null>`ST_Y(ce.location::geometry)`.as('lat'), sql<number | null>`ST_X(ce.location::geometry)`.as('lon')])
    .where('s.id', '=', specimenId).executeTakeFirst();
  if (!s) return undefined;
  const col = s.event_id ? await db.selectFrom('collection_event_collectors as cc').innerJoin('collectors as c', 'c.id', 'cc.collector_id').select('c.full_name').where('cc.event_id', '=', s.event_id).execute() : [];
  return { herbariumId: s.herbarium_id, excludeId: s.id, fieldNumber: s.field_number, date: s.event_date, collectors: col.map((x) => x.full_name), locality: s.locality, lat: s.lat, lon: s.lon, taxonId: s.taxon_id } satisfies Probe;
}

export async function forSpecimen(specimenId: string, actor: AuthContext) {
  const p = await probeOf(specimenId);
  if (!p || !hasHerbariumAccess(actor, p.herbariumId)) throw notFound('Specimen not found');
  return findCandidates(p);
}

export async function review(specimenId: string, otherId: string, input: z.infer<typeof duplicateReviewSchema>, actor: AuthContext, ctx: AuditCtx) {
  if (specimenId === otherId) throw businessRule('A specimen cannot be a duplicate of itself');
  await db.transaction().execute(async (trx) => {
    const rows = await trx.selectFrom('specimens').select(['id', 'herbarium_id']).where('id', 'in', [specimenId, otherId]).execute();
    if (rows.length !== 2 || rows.some((r) => !hasHerbariumAccess(actor, r.herbarium_id))) throw notFound('Specimen not found');
    const [a, b] = specimenId < otherId ? [specimenId, otherId] : [otherId, specimenId];
    await trx.insertInto('duplicate_reviews').values({ specimen_a_id: a, specimen_b_id: b, decision: input.decision, note: input.note ?? null, reviewed_by: actor.userId })
      .onConflict((oc) => oc.columns(['specimen_a_id', 'specimen_b_id']).doUpdateSet({ decision: input.decision, note: input.note ?? null, reviewed_by: actor.userId, reviewed_at: new Date() })).execute();
    for (const id of [specimenId, otherId]) await recordAudit(trx, ctx, { action: `duplicate.${input.decision}`, entityType: 'specimen', entityId: id, after: { otherSpecimenId: id === specimenId ? otherId : specimenId, note: input.note ?? null } });
  });
}
