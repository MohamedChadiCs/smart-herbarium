import type { z } from 'zod';
import type { identificationProposeSchema } from '@herbarium/shared';
import { db, type Db } from '../../database/db';
import { businessRule, forbidden, notFound } from '../../utils/errors';
import { offsetOf, pageMeta } from '../../utils/pagination';
import type { AuthContext } from '../../types/express';
import { recordAudit, type AuditCtx } from '../audit/audit.service';
import { canViewSpecimen, hasHerbariumAccess } from '../specimens/specimens.policy';
import { notify, usersWithPermission } from '../notifications/notifications.service';

type ProposeInput = z.infer<typeof identificationProposeSchema>;

/** Inserts a PROPOSAL. Nothing here changes the specimen's accepted identification. */
export async function proposeInTx(trx: Db, specimenId: string, input: ProposeInput, actorId: string, ctx: AuditCtx) {
  const taxon = await trx.selectFrom('taxa').select(['id', 'status', 'scientific_name']).where('id', '=', input.taxonId).executeTakeFirst();
  if (!taxon) throw notFound('Taxon not found');
  if (taxon.status !== 'accepted') throw businessRule('Propose the accepted name, not a synonym', { taxonId: taxon.id });
  const row = await trx.insertInto('identifications').values({
    specimen_id: specimenId, taxon_id: taxon.id, identified_by: actorId,
    identified_on: input.identifiedOn ?? new Date().toISOString().slice(0, 10),
    evidence: input.evidence ?? null, reference_citation: input.referenceCitation ?? null, comments: input.comments ?? null,
    reviewed_by: null, reviewed_at: null, review_comment: null, previous_identification_id: null,
  } as never).returning('id').executeTakeFirstOrThrow();
  await recordAudit(trx, ctx, { action: 'identification.proposed', entityType: 'specimen', entityId: specimenId, after: { identificationId: row.id, taxon: taxon.scientific_name } });
  const sp = await trx.selectFrom('specimens').select(['herbarium_id', 'accession_code']).where('id', '=', specimenId).executeTakeFirstOrThrow();
  await notify(trx, (await usersWithPermission(trx, 'identification:review', sp.herbarium_id)).filter((u) => u !== actorId), { category: 'identification', title: 'Identification awaiting review', body: `${sp.accession_code}: ${taxon.scientific_name}`, entityType: 'specimen', entityId: specimenId });
  return row.id;
}

const select = (exec: Db) => exec.selectFrom('identifications as i').innerJoin('taxa as t', 't.id', 'i.taxon_id')
  .innerJoin('users as u', 'u.id', 'i.identified_by').leftJoin('users as rv', 'rv.id', 'i.reviewed_by')
  .select(['i.id', 'i.specimen_id', 'i.status', 'i.is_current', 'i.identified_on', 'i.evidence', 'i.reference_citation', 'i.comments',
    'i.reviewed_at', 'i.review_comment', 'i.previous_identification_id', 'i.created_at', 't.id as taxon_id', 't.scientific_name',
    'u.id as identified_by', 'u.full_name as identified_by_name', 'rv.full_name as reviewed_by_name']);

const dto = (r: Awaited<ReturnType<ReturnType<typeof select>['execute']>>[number]) => ({
  id: r.id, specimenId: r.specimen_id, status: r.status, isCurrent: r.is_current, taxonId: r.taxon_id, scientificName: r.scientific_name,
  identifiedOn: r.identified_on, identifiedBy: { id: r.identified_by, name: r.identified_by_name }, evidence: r.evidence,
  referenceCitation: r.reference_citation, comments: r.comments, reviewedBy: r.reviewed_by_name, reviewedAt: r.reviewed_at,
  reviewComment: r.review_comment, previousIdentificationId: r.previous_identification_id, createdAt: r.created_at,
});

export async function propose(specimenId: string, input: ProposeInput, actor: AuthContext, ctx: AuditCtx) {
  return db.transaction().execute(async (trx) => {
    const s = await trx.selectFrom('specimens').select(['id', 'herbarium_id', 'visibility', 'record_status']).where('id', '=', specimenId).forUpdate().executeTakeFirst();
    if (!s || !hasHerbariumAccess(actor, s.herbarium_id)) throw notFound('Specimen not found');
    if (s.record_status !== 'active') throw businessRule('Archived specimens cannot receive new identifications');
    const id = await proposeInTx(trx, specimenId, input, actor.userId, ctx);
    return dto((await select(trx).where('i.id', '=', id).executeTakeFirstOrThrow()));
  });
}

export async function listForSpecimen(specimenId: string, actor: AuthContext) {
  const s = await db.selectFrom('specimens').select(['id', 'herbarium_id', 'visibility', 'record_status']).where('id', '=', specimenId).executeTakeFirst();
  if (!s || !canViewSpecimen(actor, s)) throw notFound('Specimen not found');
  const member = hasHerbariumAccess(actor, s.herbarium_id);
  let q = select(db).where('i.specimen_id', '=', specimenId);
  if (!member) q = q.where('i.status', 'in', ['approved', 'superseded']); // non-members never see unreviewed proposals
  return (await q.orderBy('i.created_at', 'desc').execute()).map(dto);
}

export async function reviewQueue(actor: AuthContext, p: { page: number; pageSize: number }) {
  if (!actor.herbariumIds.length) return { data: [], meta: pageMeta(p, 0) };
  const base = select(db).innerJoin('specimens as s', 's.id', 'i.specimen_id')
    .where('i.status', '=', 'proposed').where('s.record_status', '=', 'active').where('s.herbarium_id', 'in', actor.herbariumIds);
  const total = await db.selectFrom('identifications as i').innerJoin('specimens as s', 's.id', 'i.specimen_id')
    .select((eb) => eb.fn.countAll<string>().as('n')).where('i.status', '=', 'proposed').where('s.record_status', '=', 'active').where('s.herbarium_id', 'in', actor.herbariumIds).executeTakeFirstOrThrow();
  const rows = await base.select('s.accession_code').orderBy('i.created_at', 'asc').limit(p.pageSize).offset(offsetOf(p)).execute();
  return { data: rows.map((r) => ({ ...dto(r), accessionCode: (r as { accession_code: string }).accession_code })), meta: pageMeta(p, Number(total.n)) };
}

async function lockProposal(trx: Db, id: string, actor: AuthContext) {
  const row = await trx.selectFrom('identifications as i').innerJoin('specimens as s', 's.id', 'i.specimen_id')
    .select(['i.id', 'i.specimen_id', 'i.status', 'i.identified_by', 'i.taxon_id', 's.herbarium_id', 's.record_status'])
    .where('i.id', '=', id).forUpdate().executeTakeFirst();
  if (!row || !hasHerbariumAccess(actor, row.herbarium_id)) throw notFound('Identification not found');
  if (row.status !== 'proposed') throw businessRule('Only proposed identifications can be reviewed');
  if (row.record_status !== 'active') throw businessRule('Archived specimens cannot be reviewed');
  if (row.identified_by === actor.userId) throw forbidden('You cannot review your own identification proposal');
  return row;
}

export async function approve(id: string, comment: string | null | undefined, actor: AuthContext, ctx: AuditCtx) {
  return db.transaction().execute(async (trx) => {
    const p = await lockProposal(trx, id, actor);
    // Serialise per specimen so two reviewers cannot both become "current".
    await trx.selectFrom('specimens').select('id').where('id', '=', p.specimen_id).forUpdate().executeTakeFirst();
    const prev = await trx.selectFrom('identifications').select(['id', 'taxon_id']).where('specimen_id', '=', p.specimen_id).where('is_current', '=', true).executeTakeFirst();
    if (prev) await trx.updateTable('identifications').set({ status: 'superseded', is_current: false }).where('id', '=', prev.id).execute();
    await trx.updateTable('identifications').set({
      status: 'approved', is_current: true, reviewed_by: actor.userId, reviewed_at: new Date(),
      review_comment: comment ?? null, previous_identification_id: prev?.id ?? null,
    }).where('id', '=', id).execute();
    await recordAudit(trx, ctx, { action: 'identification.approved', entityType: 'specimen', entityId: p.specimen_id, before: { previousTaxonId: prev?.taxon_id ?? null }, after: { identificationId: id, taxonId: p.taxon_id } });
    await notify(trx, [p.identified_by], { category: 'identification', title: 'Identification approved', entityType: 'specimen', entityId: p.specimen_id });
    return dto(await select(trx).where('i.id', '=', id).executeTakeFirstOrThrow());
  });
}

export async function reject(id: string, comment: string, actor: AuthContext, ctx: AuditCtx) {
  return db.transaction().execute(async (trx) => {
    const p = await lockProposal(trx, id, actor);
    await trx.updateTable('identifications').set({ status: 'rejected', reviewed_by: actor.userId, reviewed_at: new Date(), review_comment: comment }).where('id', '=', id).execute();
    await recordAudit(trx, ctx, { action: 'identification.rejected', entityType: 'specimen', entityId: p.specimen_id, after: { identificationId: id, taxonId: p.taxon_id } });
    await notify(trx, [p.identified_by], { category: 'identification', title: 'Identification rejected', body: comment, entityType: 'specimen', entityId: p.specimen_id });
    return dto(await select(trx).where('i.id', '=', id).executeTakeFirstOrThrow());
  });
}
