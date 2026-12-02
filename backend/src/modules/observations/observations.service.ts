import { sql } from 'kysely';
import type { z } from 'zod';
import type { observationCreateSchema, observationReviewSchema, observationUpdateSchema } from '@herbarium/shared';
import { db, type Db } from '../../database/db';
import { businessRule, conflict, forbidden, notFound } from '../../utils/errors';
import { offsetOf, pageMeta } from '../../utils/pagination';
import { storage } from '../../services/storage/storage';
import type { AuthContext } from '../../types/express';
import { recordAudit, type AuditCtx } from '../audit/audit.service';
import { detectUpload, persistFile } from '../files/files.shared';
import { notify } from '../notifications/notifications.service';
import { canContribute, isActiveMember, membershipOf } from '../projects/projects.policy';
import { canViewSpecimen } from '../specimens/specimens.policy';
import { canViewObservation, loadObservationRow } from './observations.policy';

type Create = z.infer<typeof observationCreateSchema>; type Update = z.infer<typeof observationUpdateSchema>; type Review = z.infer<typeof observationReviewSchema>;
const today = () => new Date().toISOString().slice(0, 10);

const base = (exec: Db) => exec.selectFrom('observations as o').innerJoin('specimens as s', 's.id', 'o.specimen_id').innerJoin('observation_categories as c', 'c.id', 'o.category_id').innerJoin('users as u', 'u.id', 'o.author_id')
  .leftJoin('users as rv', 'rv.id', 'o.reviewed_by').select(['o.id', 'o.specimen_id', 'o.project_id', 'o.author_id', 'o.observed_on', 'o.description', 'o.interpretation', 'o.verification_status', 'o.review_comment', 'o.reviewed_at', 'o.version', 'o.created_at',
    's.accession_code', 'c.code as category_code', 'c.name as category', 'u.full_name as author', 'rv.full_name as reviewer']);
const dto = (r: Awaited<ReturnType<ReturnType<typeof base>['executeTakeFirstOrThrow']>>) => ({
  id: r.id, specimenId: r.specimen_id, accessionCode: r.accession_code, projectId: r.project_id, authorId: r.author_id, author: r.author, observedOn: r.observed_on,
  category: { code: r.category_code, name: r.category }, description: r.description, interpretation: r.interpretation, verificationStatus: r.verification_status,
  reviewer: r.reviewer, reviewComment: r.review_comment, reviewedAt: r.reviewed_at, version: r.version, createdAt: r.created_at,
});

async function category(exec: Db, code: string) {
  const c = await exec.selectFrom('observation_categories').select('id').where('code', '=', code).where('is_active', '=', true).executeTakeFirst();
  if (!c) throw notFound('Unknown observation category'); return c.id;
}
async function visible(exec: Db, actor: AuthContext, id: string) {
  const o = await loadObservationRow(exec, id);
  if (!o || !(await canViewObservation(exec, actor, o))) throw notFound('Observation not found');
  return o;
}

export const listCategories = async () => (await db.selectFrom('observation_categories').select(['code', 'name']).where('is_active', '=', true).orderBy('name').execute());
export async function createCategory(input: { code: string; name: string }, ctx: AuditCtx) {
  try {
    await db.transaction().execute(async (trx) => { await trx.insertInto('observation_categories').values({ code: input.code, name: input.name }).execute(); await recordAudit(trx, ctx, { action: 'observation_category.created', entityType: 'setting', entityId: input.code, after: input }); });
  } catch (e) { throw (e as { code?: string }).code === '23505' ? conflict('Category code already exists') : e; }
  return listCategories();
}

export async function createObservation(input: Create, actor: AuthContext, ctx: AuditCtx) {
  const id = await db.transaction().execute(async (trx) => {
    const s = await trx.selectFrom('specimens').select(['id', 'herbarium_id', 'visibility', 'record_status']).where('id', '=', input.specimenId).executeTakeFirst();
    if (!s || !canViewSpecimen(actor, s)) throw notFound('Specimen not found');
    if (s.record_status !== 'active') throw businessRule('Observations cannot be added to archived specimens');
    if (input.observedOn && input.observedOn > today()) throw businessRule('The observation date cannot be in the future');
    if (input.projectId) {
      const p = await trx.selectFrom('research_projects').select(['id', 'status']).where('id', '=', input.projectId).executeTakeFirst();
      const m = p ? await membershipOf(trx, input.projectId, actor.userId) : undefined;
      if (!p || !isActiveMember(m)) throw notFound('Project not found');
      if (!canContribute(m)) throw forbidden('Viewers cannot add observations');
      if (p.status === 'archived') throw businessRule('This project is archived and read-only');
      const linked = await trx.selectFrom('project_specimens').select('specimen_id').where('project_id', '=', input.projectId).where('specimen_id', '=', s.id).executeTakeFirst();
      if (!linked) throw businessRule('Add the specimen to the project before recording observations on it');
    } else if (!actor.permissions.has('observation:standalone')) {
      throw forbidden('Observations by your role must belong to a project you participate in');
    }
    const r = await trx.insertInto('observations').values({ specimen_id: s.id, project_id: input.projectId ?? null, author_id: actor.userId, category_id: await category(trx, input.categoryCode), observed_on: input.observedOn ?? today(), description: input.description, interpretation: input.interpretation ?? null, reviewed_by: null, reviewed_at: null, review_comment: null }).returning('id').executeTakeFirstOrThrow();
    await recordAudit(trx, ctx, { action: 'observation.created', entityType: 'observation', entityId: r.id, after: { specimenId: s.id, projectId: input.projectId ?? null, category: input.categoryCode } });
    return r.id;
  });
  return getObservation(id, actor);
}

export async function listObservations(actor: AuthContext, q: { page: number; pageSize: number; specimenId?: string; projectId?: string; status?: string; category?: string; mine?: boolean }) {
  let b = base(db).where(sql<boolean>`(
      (o.project_id IS NULL AND o.author_id = ${actor.userId})
      OR (o.project_id IS NULL AND s.herbarium_id IN (${actor.herbariumIds.length ? sql.join(actor.herbariumIds) : sql`NULL`}))
      OR o.project_id IN (SELECT project_id FROM project_members WHERE user_id = ${actor.userId} AND status = 'active'))`);
  if (q.specimenId) b = b.where('o.specimen_id', '=', q.specimenId);
  if (q.projectId) b = b.where('o.project_id', '=', q.projectId);
  if (q.status) b = b.where('o.verification_status', '=', q.status as 'verified');
  if (q.category) b = b.where('c.code', '=', q.category);
  if (q.mine) b = b.where('o.author_id', '=', actor.userId);
  const total = await db.selectFrom(b.as('x')).select((eb) => eb.fn.countAll<string>().as('n')).executeTakeFirstOrThrow();
  const rows = await b.orderBy('o.created_at', 'desc').orderBy('o.id').limit(q.pageSize).offset(offsetOf(q)).execute();
  return { data: rows.map(dto), meta: pageMeta(q, Number(total.n)) };
}

export async function getObservation(id: string, actor: AuthContext) {
  await visible(db, actor, id);
  const r = await base(db).where('o.id', '=', id).executeTakeFirstOrThrow();
  const files = await db.selectFrom('observation_files as of').innerJoin('files as f', 'f.id', 'of.file_id').select(['f.id', 'f.original_name', 'f.mime_type', 'of.caption']).where('of.observation_id', '=', id).execute();
  const comments = await db.selectFrom('observation_comments as c').innerJoin('users as u', 'u.id', 'c.author_id').select(['c.id', 'c.body', 'c.created_at', 'u.full_name']).where('c.observation_id', '=', id).orderBy('c.created_at').execute();
  return { ...dto(r), files: files.map((f) => ({ id: f.id, name: f.original_name, mimeType: f.mime_type, caption: f.caption, url: `/api/v1/files/${f.id}` })), comments: comments.map((c) => ({ id: c.id, body: c.body, author: c.full_name, createdAt: c.created_at })) };
}

export async function updateObservation(id: string, input: Update, actor: AuthContext, ctx: AuditCtx) {
  await db.transaction().execute(async (trx) => {
    await visible(trx, actor, id);
    const cur = await trx.selectFrom('observations').selectAll().where('id', '=', id).forUpdate().executeTakeFirstOrThrow();
    if (cur.author_id !== actor.userId) throw forbidden('Only the author can edit an observation');
    if (cur.version !== input.version) throw conflict('This observation was modified; reload and retry');
    if (cur.verification_status === 'verified' || cur.verification_status === 'rejected') throw businessRule(`A ${cur.verification_status} observation can no longer be edited`);
    if (input.observedOn && input.observedOn > today()) throw businessRule('The observation date cannot be in the future');
    await trx.insertInto('observation_revisions').values({ observation_id: id, version: cur.version, snapshot: JSON.stringify({ observedOn: cur.observed_on, categoryId: cur.category_id, description: cur.description, interpretation: cur.interpretation, verificationStatus: cur.verification_status, reviewComment: cur.review_comment }), edited_by: actor.userId }).execute();
    await trx.updateTable('observations').set({
      ...(input.observedOn && { observed_on: input.observedOn }), ...(input.description && { description: input.description }), ...(input.interpretation !== undefined && { interpretation: input.interpretation }),
      ...(input.categoryCode && { category_id: await category(trx, input.categoryCode) }), verification_status: 'unverified', version: sql<number>`version + 1`,
    }).where('id', '=', id).execute();
    await recordAudit(trx, ctx, { action: 'observation.updated', entityType: 'observation', entityId: id, after: { projectId: cur.project_id, version: cur.version + 1 } });
  });
  return getObservation(id, actor);
}

export async function history(id: string, actor: AuthContext) {
  await visible(db, actor, id);
  return (await db.selectFrom('observation_revisions as r').leftJoin('users as u', 'u.id', 'r.edited_by').select(['r.version', 'r.snapshot', 'r.edited_at', 'u.full_name']).where('r.observation_id', '=', id).orderBy('r.version', 'desc').execute())
    .map((r) => ({ version: r.version, snapshot: r.snapshot, editedBy: r.full_name, editedAt: r.edited_at }));
}

export async function reviewObservation(id: string, input: Review, actor: AuthContext, ctx: AuditCtx) {
  await db.transaction().execute(async (trx) => {
    const o = await visible(trx, actor, id);
    const cur = await trx.selectFrom('observations').select(['author_id', 'verification_status', 'version']).where('id', '=', id).forUpdate().executeTakeFirstOrThrow();
    if (cur.author_id === actor.userId) throw forbidden('You cannot review your own observation');
    if (cur.verification_status !== 'unverified') throw businessRule(`Only unverified observations can be reviewed (status is '${cur.verification_status}')`);
    if (o.project_id) { const p = await trx.selectFrom('research_projects').select('status').where('id', '=', o.project_id).executeTakeFirstOrThrow(); if (p.status === 'archived') throw businessRule('This project is archived and read-only'); }
    await trx.updateTable('observations').set({ verification_status: input.decision, reviewed_by: actor.userId, reviewed_at: new Date(), review_comment: input.comment ?? null }).where('id', '=', id).execute();
    await recordAudit(trx, ctx, { action: `observation.${input.decision}`, entityType: 'observation', entityId: id, after: { projectId: o.project_id, comment: input.comment ?? null } });
    await notify(trx, [cur.author_id], { category: 'project', title: `Observation ${input.decision.replace('_', ' ')}`, body: input.comment ?? null, entityType: 'observation', entityId: id });
  });
  return getObservation(id, actor);
}

export async function addComment(id: string, body: string, actor: AuthContext, ctx: AuditCtx) {
  await db.transaction().execute(async (trx) => {
    const o = await visible(trx, actor, id);
    await trx.insertInto('observation_comments').values({ observation_id: id, author_id: actor.userId, body }).execute();
    await recordAudit(trx, ctx, { action: 'observation.commented', entityType: 'observation', entityId: id, after: { projectId: o.project_id } });
    if (o.author_id !== actor.userId) await notify(trx, [o.author_id], { category: 'project', title: 'New comment on your observation', body: body.slice(0, 200), entityType: 'observation', entityId: id });
  });
  return getObservation(id, actor);
}

export async function attachFile(id: string, file: { buffer: Buffer; originalname: string }, caption: string | null, actor: AuthContext, ctx: AuditCtx) {
  const mime = await detectUpload(file.buffer, file.originalname, 'document');
  let key: string | null = null;
  try {
    await db.transaction().execute(async (trx) => {
      await visible(trx, actor, id);
      const cur = await trx.selectFrom('observations').select(['author_id', 'verification_status', 'project_id']).where('id', '=', id).forUpdate().executeTakeFirstOrThrow();
      if (cur.author_id !== actor.userId) throw forbidden('Only the author can attach files');
      if (cur.verification_status === 'verified' || cur.verification_status === 'rejected') throw businessRule('This observation is closed');
      const f = await persistFile(trx, file.buffer, mime, file.originalname, actor.userId); key = f.key;
      await trx.insertInto('observation_files').values({ observation_id: id, file_id: f.id, caption }).execute();
      await recordAudit(trx, ctx, { action: 'observation.file_added', entityType: 'observation', entityId: id, after: { projectId: cur.project_id, fileId: f.id } });
    });
  } catch (e) { if (key) await storage.delete(key).catch(() => undefined); throw e; }
  return getObservation(id, actor);
}
