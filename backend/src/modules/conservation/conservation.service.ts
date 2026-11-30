import { sql } from 'kysely';
import type { z } from 'zod';
import type { conservationCreateSchema } from '@herbarium/shared';
import { db } from '../../database/db';
import { businessRule, notFound } from '../../utils/errors';
import { offsetOf, pageMeta } from '../../utils/pagination';
import type { AuthContext } from '../../types/express';
import { recordAudit, type AuditCtx } from '../audit/audit.service';
import { notify, usersWithPermission } from '../notifications/notifications.service';
import { hasHerbariumAccess } from '../specimens/specimens.policy';

type CreateInput = z.infer<typeof conservationCreateSchema>;
const today = () => new Date().toISOString().slice(0, 10);

const dto = (r: { id: string; specimen_id: string; kind: string; condition: string | null; damage_category: string | null; description: string | null; recommendations: string | null; performed_on: string; next_inspection_due: string | null; resolved: boolean; resolved_at: Date | null; by?: string | null }) => ({
  id: r.id, specimenId: r.specimen_id, kind: r.kind, condition: r.condition, damageCategory: r.damage_category, description: r.description, recommendations: r.recommendations,
  performedOn: r.performed_on, nextInspectionDue: r.next_inspection_due, resolved: r.resolved, resolvedAt: r.resolved_at, performedBy: r.by ?? null,
});

export async function createRecord(input: CreateInput, actor: AuthContext, ctx: AuditCtx) {
  return db.transaction().execute(async (trx) => {
    const s = await trx.selectFrom('specimens').select(['id', 'herbarium_id', 'record_status', 'availability', 'accession_code']).where('id', '=', input.specimenId).forUpdate().executeTakeFirst();
    if (!s || !hasHerbariumAccess(actor, s.herbarium_id)) throw notFound('Specimen not found');
    if (s.record_status !== 'active') throw businessRule('Archived specimens cannot receive conservation records');
    if (input.kind === 'inspection' && s.availability === 'on_loan') throw businessRule('A specimen on loan cannot be inspected');
    const r = await trx.insertInto('conservation_records').values({
      specimen_id: s.id, kind: input.kind, condition: input.condition ?? null, damage_category: input.damageCategory ?? null, description: input.description ?? null,
      recommendations: input.recommendations ?? null, performed_by: actor.userId, performed_on: input.performedOn, next_inspection_due: input.nextInspectionDue ?? null,
      resolved_at: null, resolved_by: null,
    }).returning(['id', 'specimen_id', 'kind', 'condition', 'damage_category', 'description', 'recommendations', 'performed_on', 'next_inspection_due', 'resolved', 'resolved_at']).executeTakeFirstOrThrow();
    if (input.condition) {
      await trx.updateTable('specimens').set({ physical_condition: input.condition, ...(input.kind === 'inspection' && { last_inspection_date: input.performedOn ?? today() }), version: sql<number>`version + 1` }).where('id', '=', s.id).execute();
    }
    await recordAudit(trx, ctx, { action: `conservation.${input.kind}`, entityType: 'specimen', entityId: s.id, after: { recordId: r.id, condition: input.condition ?? null, damageCategory: input.damageCategory ?? null } });
    if (input.condition === 'critical' || input.kind === 'damage_report') {
      await notify(trx, (await usersWithPermission(trx, 'conservation:manage', s.herbarium_id)).filter((u) => u !== actor.userId), {
        category: 'conservation', title: input.condition === 'critical' ? 'Specimen in critical condition' : 'Damage reported', body: `${s.accession_code}`, entityType: 'specimen', entityId: s.id, dedupeKey: `cons:${r.id}`,
      });
    }
    return dto(r);
  });
}

export async function resolveDamage(id: string, actor: AuthContext, ctx: AuditCtx) {
  return db.transaction().execute(async (trx) => {
    const r = await trx.selectFrom('conservation_records as c').innerJoin('specimens as s', 's.id', 'c.specimen_id').select(['c.id', 'c.kind', 'c.resolved', 's.id as specimen_id', 's.herbarium_id']).where('c.id', '=', id).forUpdate('c').executeTakeFirst();
    if (!r || !hasHerbariumAccess(actor, r.herbarium_id)) throw notFound('Record not found');
    if (r.kind !== 'damage_report') throw businessRule('Only damage reports can be resolved');
    if (r.resolved) throw businessRule('This damage report is already resolved');
    await trx.updateTable('conservation_records').set({ resolved: true, resolved_at: new Date(), resolved_by: actor.userId }).where('id', '=', id).execute();
    await recordAudit(trx, ctx, { action: 'conservation.damage_resolved', entityType: 'specimen', entityId: r.specimen_id, after: { recordId: id } });
    const out = await trx.selectFrom('conservation_records').selectAll().where('id', '=', id).executeTakeFirstOrThrow();
    return dto(out);
  });
}

export async function listForSpecimen(specimenId: string, actor: AuthContext, p: { page: number; pageSize: number }) {
  const s = await db.selectFrom('specimens').select('herbarium_id').where('id', '=', specimenId).executeTakeFirst();
  if (!s || !hasHerbariumAccess(actor, s.herbarium_id)) throw notFound('Specimen not found');
  const base = db.selectFrom('conservation_records as c').leftJoin('users as u', 'u.id', 'c.performed_by').where('c.specimen_id', '=', specimenId);
  const total = await base.select((eb) => eb.fn.countAll<string>().as('n')).executeTakeFirstOrThrow();
  const rows = await base.select(['c.id', 'c.specimen_id', 'c.kind', 'c.condition', 'c.damage_category', 'c.description', 'c.recommendations', 'c.performed_on', 'c.next_inspection_due', 'c.resolved', 'c.resolved_at', 'u.full_name as by'])
    .orderBy('c.performed_on', 'desc').orderBy('c.created_at', 'desc').limit(p.pageSize).offset(offsetOf(p)).execute();
  return { data: rows.map(dto), meta: pageMeta(p, Number(total.n)) };
}

export const ALERT_TYPES = ['critical_condition', 'inspection_due', 'unresolved_damage', 'missing_preservation_info', 'overdue_conservation'] as const;

async function inspectionIntervalDays() {
  const r = await db.selectFrom('system_settings').select('value').where('key', '=', 'conservation.inspection_interval_days').executeTakeFirst();
  return typeof r?.value === 'number' ? r.value : 365;
}

/** Rule-based alerts computed from real rows. Nothing here reads sensors or environmental data. */
export async function alerts(actor: AuthContext, q: { page: number; pageSize: number; type?: string; herbariumId?: string }) {
  const ids = q.herbariumId ? (hasHerbariumAccess(actor, q.herbariumId) ? [q.herbariumId] : []) : actor.herbariumIds;
  if (!ids.length) return { data: [], meta: pageMeta(q, 0) };
  const days = await inspectionIntervalDays();
  const idList = sql.join(ids);
  const typeFilter = q.type ? sql`WHERE a.type = ${q.type}` : sql``;
  const body = sql`
    WITH s AS (SELECT id, accession_code, herbarium_id, physical_condition, last_inspection_date, preservation_method, preservation_date
               FROM specimens WHERE record_status = 'active' AND herbarium_id IN (${idList})),
    a AS (
      SELECT id, 'critical_condition' AS type FROM s WHERE physical_condition = 'critical'
      UNION ALL SELECT id, 'inspection_due' FROM s WHERE last_inspection_date IS NULL OR last_inspection_date < current_date - ${days}::int
      UNION ALL SELECT s.id, 'unresolved_damage' FROM s WHERE EXISTS (SELECT 1 FROM conservation_records c WHERE c.specimen_id = s.id AND c.kind = 'damage_report' AND NOT c.resolved)
      UNION ALL SELECT id, 'missing_preservation_info' FROM s WHERE preservation_method IS NULL OR preservation_date IS NULL
      UNION ALL SELECT s.id, 'overdue_conservation' FROM s WHERE
        (SELECT c.next_inspection_due FROM conservation_records c WHERE c.specimen_id = s.id AND c.next_inspection_due IS NOT NULL ORDER BY c.performed_on DESC, c.created_at DESC LIMIT 1) < current_date
    )`;
  const total = await sql<{ n: string }>`${body} SELECT count(*) n FROM a ${typeFilter}`.execute(db);
  const rows = await sql<{ id: string; type: string; accession_code: string; physical_condition: string | null; last_inspection_date: string | null }>`
    ${body} SELECT a.type, s.id, s.accession_code, s.physical_condition, s.last_inspection_date FROM a JOIN s ON s.id = a.id ${typeFilter}
    ORDER BY CASE a.type WHEN 'critical_condition' THEN 0 WHEN 'unresolved_damage' THEN 1 WHEN 'overdue_conservation' THEN 2 WHEN 'inspection_due' THEN 3 ELSE 4 END, s.accession_code
    LIMIT ${q.pageSize} OFFSET ${offsetOf(q)}`.execute(db);
  return { data: rows.rows.map((r) => ({ type: r.type, specimenId: r.id, accessionCode: r.accession_code, condition: r.physical_condition, lastInspectionDate: r.last_inspection_date })), meta: pageMeta(q, Number(total.rows[0]!.n)) };
}
