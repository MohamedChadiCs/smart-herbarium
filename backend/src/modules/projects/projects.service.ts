import { sql } from 'kysely';
import type { z } from 'zod';
import type { memberInviteSchema, memberUpdateSchema, milestoneCreateSchema, milestoneUpdateSchema, projectCreateSchema, projectSpecimenSchema, projectUpdateSchema, publicationSchema, publicationUpdateSchema } from '@herbarium/shared';
import { db, type Db } from '../../database/db';
import { badRequest, businessRule, conflict, forbidden, notFound } from '../../utils/errors';
import { csvRow } from '../../utils/csv';
import { offsetOf, pageMeta } from '../../utils/pagination';
import { storage } from '../../services/storage/storage';
import type { AuthContext } from '../../types/express';
import { recordAudit, type AuditCtx } from '../audit/audit.service';
import { detectUpload, persistFile } from '../files/files.shared';
import { notify } from '../notifications/notifications.service';
import { canViewSpecimen, coordinatesFor } from '../specimens/specimens.policy';
import { canAdminister, canArchive, canContribute, canLead, canSeeProject, isActiveMember, isOwner, isProjectAdmin, membershipOf, type Membership } from './projects.policy';

type Create = z.infer<typeof projectCreateSchema>; type Update = z.infer<typeof projectUpdateSchema>;
type Invite = z.infer<typeof memberInviteSchema>; type MemberUpdate = z.infer<typeof memberUpdateSchema>;
type MsCreate = z.infer<typeof milestoneCreateSchema>; type MsUpdate = z.infer<typeof milestoneUpdateSchema>;
type SpecInput = z.infer<typeof projectSpecimenSchema>; type PubInput = z.infer<typeof publicationSchema>; type PubUpdate = z.infer<typeof publicationUpdateSchema>;

const today = () => new Date().toISOString().slice(0, 10);
const E = (id: string) => ({ entityType: 'project', entityId: id });

interface Loaded { p: Awaited<ReturnType<typeof loadRow>>; m?: Membership }
const loadRow = (exec: Db, id: string) => exec.selectFrom('research_projects as p').innerJoin('users as o', 'o.id', 'p.owner_id').selectAll('p').select('o.full_name as owner_name').where('p.id', '=', id).executeTakeFirst();

/** Loads a project the actor is allowed to see; otherwise 404 so private projects are not revealed. */
async function load(id: string, actor: AuthContext, exec: Db = db): Promise<{ p: NonNullable<Loaded['p']>; m?: Membership }> {
  const p = await loadRow(exec, id);
  const m = p ? await membershipOf(exec, id, actor.userId) : undefined;
  if (!p || !canSeeProject(actor, p, m)) throw notFound('Project not found');
  return { p, m };
}
const needActive = (m?: Membership) => { if (!isActiveMember(m)) throw forbidden('Project members only'); };
const writable = (p: { status: string }) => { if (p.status === 'archived') throw businessRule('This project is archived and read-only'); };
async function activeMemberIds(exec: Db, projectId: string, except?: string) {
  return (await exec.selectFrom('project_members').select('user_id').where('project_id', '=', projectId).where('status', '=', 'active').execute()).map((r) => r.user_id).filter((u) => u !== except);
}

// ---------- projects ----------
async function dto(p: NonNullable<Loaded['p']>, m: Membership | undefined, actor: AuthContext) {
  const member = isActiveMember(m);
  const ms = await db.selectFrom('project_milestones').select((eb) => [eb.fn.countAll<string>().as('total'), eb.fn.count<string>('completed_at').as('done')]).where('project_id', '=', p.id).executeTakeFirstOrThrow();
  const counts = member ? await sql<{ specimens: string; observations: string; members: string }>`
    SELECT (SELECT count(*) FROM project_specimens WHERE project_id = ${p.id}) specimens, (SELECT count(*) FROM observations WHERE project_id = ${p.id}) observations,
           (SELECT count(*) FROM project_members WHERE project_id = ${p.id} AND status = 'active') members`.execute(db) : null;
  const total = Number(ms.total), done = Number(ms.done);
  return {
    id: p.id, title: p.title, description: p.description, objectives: p.objectives, domain: p.domain, status: p.status, visibility: p.visibility,
    ownerId: p.owner_id, owner: p.owner_name, startDate: p.start_date, expectedEndDate: p.expected_end_date, actualEndDate: p.actual_end_date, version: p.version,
    myMembership: m && ['active', 'invited', 'requested'].includes(m.status) ? m : null, canAdminister: canAdminister(actor, m),
    progress: { milestonesTotal: total, milestonesDone: done, percent: total ? Math.round((done / total) * 100) : null },
    counts: counts ? { specimens: Number(counts.rows[0]!.specimens), observations: Number(counts.rows[0]!.observations), members: Number(counts.rows[0]!.members) } : null,
  };
}

export async function createProject(input: Create, actor: AuthContext, ctx: AuditCtx) {
  const id = await db.transaction().execute(async (trx) => {
    const r = await trx.insertInto('research_projects').values({
      title: input.title, description: input.description ?? null, objectives: input.objectives ?? null, domain: input.domain ?? null, status: 'planning', visibility: input.visibility,
      owner_id: actor.userId, start_date: input.startDate ?? null, expected_end_date: input.expectedEndDate ?? null, actual_end_date: null, archived_from: null,
    }).returning('id').executeTakeFirstOrThrow();
    await trx.insertInto('project_members').values({ project_id: r.id, user_id: actor.userId, project_role: 'owner', status: 'active', responsibilities: null, invited_by: null, message: null, responded_at: new Date() }).execute();
    await recordAudit(trx, ctx, { action: 'project.created', ...E(r.id), after: { title: input.title } });
    return r.id;
  });
  return getProject(id, actor);
}

export async function listProjects(actor: AuthContext, q: { page: number; pageSize: number; q?: string; status?: string; mine?: boolean }) {
  let base = db.selectFrom('research_projects as p').innerJoin('users as o', 'o.id', 'p.owner_id')
    .leftJoin('project_members as pm', (j) => j.onRef('pm.project_id', '=', 'p.id').on('pm.user_id', '=', actor.userId));
  const seeAll = isProjectAdmin(actor);
  if (q.mine) base = base.where('pm.status', 'in', ['active', 'invited', 'requested']);
  else if (!seeAll) base = base.where((eb) => eb.or([eb('pm.status', 'in', ['active', 'invited', 'requested']), ...(actor.permissions.has('project:read') ? [eb('p.visibility', '=', 'internal')] : [])]));
  if (q.status) base = base.where('p.status', '=', q.status as 'active'); else base = base.where('p.status', '!=', 'archived');
  if (q.q) base = base.where('p.title', 'ilike', `%${q.q.replace(/[%_\\]/g, '\\$&')}%`);
  const total = await base.select((eb) => eb.fn.countAll<string>().as('n')).executeTakeFirstOrThrow();
  const rows = await base.select(['p.id', 'p.title', 'p.domain', 'p.status', 'p.visibility', 'p.owner_id', 'o.full_name as owner', 'pm.project_role', 'pm.status as membership_status', 'p.start_date', 'p.expected_end_date'])
    .orderBy('p.created_at', 'desc').orderBy('p.id').limit(q.pageSize).offset(offsetOf(q)).execute();
  return { data: rows.map((r) => ({ id: r.id, title: r.title, domain: r.domain, status: r.status, visibility: r.visibility, owner: r.owner, startDate: r.start_date, expectedEndDate: r.expected_end_date, myMembership: r.project_role ? { role: r.project_role, status: r.membership_status } : null })), meta: pageMeta(q, Number(total.n)) };
}

export async function getProject(id: string, actor: AuthContext) { const { p, m } = await load(id, actor); return dto(p, m, actor); }

export async function updateProject(id: string, input: Update, actor: AuthContext, ctx: AuditCtx) {
  await db.transaction().execute(async (trx) => {
    const { p, m } = await load(id, actor, trx);
    await trx.selectFrom('research_projects').select('id').where('id', '=', id).forUpdate().execute();
    if (!canLead(m)) throw forbidden('Only the project owner or a lead can edit the project');
    writable(p);
    if (p.version !== input.version) throw conflict('This project was modified by someone else; reload and retry');
    if (input.visibility && input.visibility !== p.visibility && !isOwner(m)) throw forbidden('Only the owner can change visibility');
    const start = input.startDate !== undefined ? input.startDate : p.start_date; const end = input.expectedEndDate !== undefined ? input.expectedEndDate : p.expected_end_date;
    if (start && end && end < start) throw badRequest('Expected end must not precede the start', [{ path: 'expectedEndDate', message: 'Before start' }]);
    const set: Record<string, unknown> = { version: sql`version + 1` };
    for (const [k, c] of Object.entries({ title: 'title', description: 'description', objectives: 'objectives', domain: 'domain', startDate: 'start_date', expectedEndDate: 'expected_end_date', status: 'status', visibility: 'visibility' })) {
      const v = (input as Record<string, unknown>)[k]; if (v !== undefined) set[c] = v;
    }
    if (input.status === 'completed' && p.status !== 'completed') set.actual_end_date = today();
    if (input.status && input.status !== 'completed' && p.status === 'completed') set.actual_end_date = null;
    await trx.updateTable('research_projects').set(set as never).where('id', '=', id).execute();
    await recordAudit(trx, ctx, { action: 'project.updated', ...E(id), before: { title: p.title, status: p.status, visibility: p.visibility }, after: { ...input, version: undefined } });
  });
  return getProject(id, actor);
}

export async function archiveProject(id: string, archive: boolean, actor: AuthContext, ctx: AuditCtx) {
  await db.transaction().execute(async (trx) => {
    const { p, m } = await load(id, actor, trx);
    if (!canArchive(actor, m)) throw forbidden('Only the owner or a system administrator can archive or restore a project');
    if (archive && p.status === 'archived') throw businessRule('Already archived');
    if (!archive && p.status !== 'archived') throw businessRule('The project is not archived');
    await trx.updateTable('research_projects').set(archive ? { status: 'archived', archived_from: p.status, version: sql`version + 1` } : { status: (p.archived_from ?? 'active') as 'active', archived_from: null, version: sql`version + 1` }).where('id', '=', id).execute();
    await recordAudit(trx, ctx, { action: archive ? 'project.archived' : 'project.restored', ...E(id) });
  });
  return getProject(id, actor);
}

// ---------- membership ----------
export async function listMembers(id: string, actor: AuthContext) {
  const { m } = await load(id, actor);
  if (!isActiveMember(m) && !actor.permissions.has('project:manage')) throw forbidden('Project members only');
  const rows = await db.selectFrom('project_members as pm').innerJoin('users as u', 'u.id', 'pm.user_id').select(['pm.user_id', 'u.full_name', 'pm.project_role', 'pm.status', 'pm.responsibilities', 'pm.created_at'])
    .where('pm.project_id', '=', id).where('pm.status', 'in', ['active', 'invited', 'requested']).orderBy('pm.created_at').execute();
  return rows.map((r) => ({ userId: r.user_id, name: r.full_name, role: r.project_role, status: r.status, responsibilities: r.responsibilities, since: r.created_at }));
}

export async function inviteMember(id: string, input: Invite, actor: AuthContext, ctx: AuditCtx) {
  await db.transaction().execute(async (trx) => {
    const { p, m } = await load(id, actor, trx);
    if (!canAdminister(actor, m)) throw forbidden('Only the owner or an administrator can invite members');
    writable(p);
    const u = await trx.selectFrom('users').select(['id', 'status']).where('id', '=', input.userId).executeTakeFirst();
    if (!u || u.status !== 'active') throw notFound('User not found');
    const existing = await membershipOf(trx, id, input.userId);
    if (existing && (existing.status === 'active' || existing.status === 'invited')) throw conflict('This user is already a member or has a pending invitation');
    if (existing) await trx.updateTable('project_members').set({ project_role: input.role, status: 'invited', responsibilities: input.responsibilities ?? null, invited_by: actor.userId, responded_at: null }).where('project_id', '=', id).where('user_id', '=', input.userId).execute();
    else await trx.insertInto('project_members').values({ project_id: id, user_id: input.userId, project_role: input.role, status: 'invited', responsibilities: input.responsibilities ?? null, invited_by: actor.userId, message: null, responded_at: null }).execute();
    await recordAudit(trx, ctx, { action: 'project.member_invited', ...E(id), after: { userId: input.userId, role: input.role } });
    await notify(trx, [input.userId], { category: 'project', title: 'Research project invitation', body: p.title, entityType: 'project', entityId: id });
  });
  return listMembers(id, actor);
}

export async function respondToInvitation(id: string, accept: boolean, actor: AuthContext, ctx: AuditCtx) {
  await db.transaction().execute(async (trx) => {
    const p = await loadRow(trx, id);
    const m = p ? await membershipOf(trx, id, actor.userId) : undefined;
    if (!p || m?.status !== 'invited') throw notFound('Invitation not found');
    await trx.updateTable('project_members').set({ status: accept ? 'active' : 'declined', responded_at: new Date() }).where('project_id', '=', id).where('user_id', '=', actor.userId).execute();
    await recordAudit(trx, ctx, { action: accept ? 'project.invitation_accepted' : 'project.invitation_declined', ...E(id) });
    await notify(trx, [p.owner_id], { category: 'project', title: accept ? 'Invitation accepted' : 'Invitation declined', body: `${actor.fullName} - ${p.title}`, entityType: 'project', entityId: id });
  });
}

export async function requestToJoin(id: string, message: string | null | undefined, actor: AuthContext, ctx: AuditCtx) {
  await db.transaction().execute(async (trx) => {
    const { p, m } = await load(id, actor, trx);
    if (m && (m.status === 'active' || m.status === 'invited' || m.status === 'requested')) throw conflict('You already belong to or have a pending request for this project');
    writable(p);
    if (m) await trx.updateTable('project_members').set({ status: 'requested', message: message ?? null, responded_at: null }).where('project_id', '=', id).where('user_id', '=', actor.userId).execute();
    else await trx.insertInto('project_members').values({ project_id: id, user_id: actor.userId, project_role: 'viewer', status: 'requested', responsibilities: null, invited_by: null, message: message ?? null, responded_at: null }).execute();
    await recordAudit(trx, ctx, { action: 'project.join_requested', ...E(id) });
    await notify(trx, [p.owner_id], { category: 'project', title: 'Request to join your project', body: `${actor.fullName} - ${p.title}`, entityType: 'project', entityId: id });
  });
}

export async function decideJoinRequest(id: string, userId: string, approve: boolean, role: 'lead' | 'contributor' | 'viewer', actor: AuthContext, ctx: AuditCtx) {
  await db.transaction().execute(async (trx) => {
    const { p, m } = await load(id, actor, trx);
    if (!canAdminister(actor, m)) throw forbidden('Only the owner or an administrator can decide join requests');
    const t = await membershipOf(trx, id, userId);
    if (t?.status !== 'requested') throw notFound('No pending request from this user');
    await trx.updateTable('project_members').set(approve ? { status: 'active', project_role: role, responded_at: new Date() } : { status: 'declined', responded_at: new Date() }).where('project_id', '=', id).where('user_id', '=', userId).execute();
    await recordAudit(trx, ctx, { action: approve ? 'project.join_approved' : 'project.join_rejected', ...E(id), after: { userId, role: approve ? role : null } });
    await notify(trx, [userId], { category: 'project', title: approve ? 'Join request approved' : 'Join request declined', body: p.title, entityType: 'project', entityId: id });
  });
  return listMembers(id, actor);
}

export async function updateMember(id: string, userId: string, input: MemberUpdate, actor: AuthContext, ctx: AuditCtx) {
  await db.transaction().execute(async (trx) => {
    const { p, m } = await load(id, actor, trx);
    if (!canAdminister(actor, m)) throw forbidden('Only the owner or an administrator can change members');
    writable(p);
    const t = await membershipOf(trx, id, userId);
    if (!t || t.status !== 'active') throw notFound('Active member not found');
    if (t.role === 'owner') throw businessRule('The owner role cannot be changed');
    await trx.updateTable('project_members').set({ ...(input.role && { project_role: input.role }), ...(input.responsibilities !== undefined && { responsibilities: input.responsibilities }) }).where('project_id', '=', id).where('user_id', '=', userId).execute();
    await recordAudit(trx, ctx, { action: 'project.member_updated', ...E(id), before: { role: t.role }, after: { userId, ...input } });
  });
  return listMembers(id, actor);
}

export async function removeMember(id: string, userId: string, actor: AuthContext, ctx: AuditCtx) {
  await db.transaction().execute(async (trx) => {
    const { m } = await load(id, actor, trx);
    const self = userId === actor.userId;
    if (!self && !canAdminister(actor, m)) throw forbidden('Only the owner or an administrator can remove members');
    const t = await membershipOf(trx, id, userId);
    if (!t || !['active', 'invited', 'requested'].includes(t.status)) throw notFound('Member not found');
    if (t.role === 'owner') throw businessRule('The owner cannot be removed or leave; archive the project instead');
    await trx.updateTable('project_members').set({ status: 'removed', responded_at: new Date() }).where('project_id', '=', id).where('user_id', '=', userId).execute();
    await recordAudit(trx, ctx, { action: self ? 'project.member_left' : 'project.member_removed', ...E(id), after: { userId } });
  });
}

export async function searchPeople(q: string, actor: AuthContext) {
  const rows = await db.selectFrom('users').select(['id', 'full_name']).where('status', '=', 'active').where('id', '!=', actor.userId)
    .where('full_name', 'ilike', `%${q.replace(/[%_\\]/g, '\\$&')}%`).orderBy('full_name').limit(10).execute();
  return rows.map((r) => ({ id: r.id, name: r.full_name })); // names only: e-mail addresses are never exposed here
}

// ---------- associated specimens ----------
export async function listSpecimens(id: string, actor: AuthContext) {
  const { m } = await load(id, actor); needActive(m);
  const rows = await db.selectFrom('project_specimens as ps').innerJoin('specimens as s', 's.id', 'ps.specimen_id').select(['s.id', 's.accession_code', 's.common_name', 's.herbarium_id', 's.visibility', 's.record_status', 'ps.note', 'ps.added_at']).where('ps.project_id', '=', id).orderBy('s.accession_code').execute();
  return rows.map((r) => canViewSpecimen(actor, r) ? { specimenId: r.id, accessionCode: r.accession_code, commonName: r.common_name, note: r.note, addedAt: r.added_at, restricted: false } : { specimenId: r.id, accessionCode: null, commonName: null, note: r.note, addedAt: r.added_at, restricted: true });
}
export async function addSpecimen(id: string, input: SpecInput, actor: AuthContext, ctx: AuditCtx) {
  await db.transaction().execute(async (trx) => {
    const { p, m } = await load(id, actor, trx);
    if (!canContribute(m)) throw forbidden('Contributors only'); writable(p);
    const s = await trx.selectFrom('specimens').select(['id', 'herbarium_id', 'visibility', 'record_status', 'accession_code']).where('id', '=', input.specimenId).executeTakeFirst();
    if (!s || !canViewSpecimen(actor, s)) throw notFound('Specimen not found'); // association never widens access to a specimen
    if (s.record_status !== 'active') throw businessRule('Archived specimens cannot be added');
    const ins = await trx.insertInto('project_specimens').values({ project_id: id, specimen_id: s.id, added_by: actor.userId, note: input.note ?? null }).onConflict((oc) => oc.doNothing()).returning('specimen_id').execute();
    if (!ins.length) throw conflict('The specimen is already part of this project');
    await recordAudit(trx, ctx, { action: 'project.specimen_added', ...E(id), after: { accessionCode: s.accession_code } });
  });
  return listSpecimens(id, actor);
}
export async function removeSpecimen(id: string, specimenId: string, actor: AuthContext, ctx: AuditCtx) {
  await db.transaction().execute(async (trx) => {
    const { p, m } = await load(id, actor, trx);
    if (!canContribute(m)) throw forbidden('Contributors only'); writable(p);
    const used = await trx.selectFrom('observations').select('id').where('project_id', '=', id).where('specimen_id', '=', specimenId).limit(1).executeTakeFirst();
    if (used) throw businessRule('Observations in this project refer to the specimen; it cannot be removed');
    const r = await trx.deleteFrom('project_specimens').where('project_id', '=', id).where('specimen_id', '=', specimenId).returning('specimen_id').execute();
    if (!r.length) throw notFound('Specimen is not part of this project');
    await recordAudit(trx, ctx, { action: 'project.specimen_removed', ...E(id), after: { specimenId } });
  });
}

// ---------- milestones, notes ----------
const msDto = (r: { id: string; title: string; description: string | null; due_on: string | null; completed_at: Date | null }) => ({ id: r.id, title: r.title, description: r.description, dueOn: r.due_on, completed: r.completed_at !== null, completedAt: r.completed_at, overdue: r.completed_at === null && r.due_on !== null && r.due_on < today() });
export async function listMilestones(id: string, actor: AuthContext) {
  const { m } = await load(id, actor); needActive(m);
  return (await db.selectFrom('project_milestones').select(['id', 'title', 'description', 'due_on', 'completed_at']).where('project_id', '=', id).orderBy('due_on', (o) => o.asc().nullsLast()).orderBy('created_at').execute()).map(msDto);
}
export async function createMilestone(id: string, input: MsCreate, actor: AuthContext, ctx: AuditCtx) {
  await db.transaction().execute(async (trx) => {
    const { p, m } = await load(id, actor, trx);
    if (!canLead(m)) throw forbidden('Owner or lead only'); writable(p);
    const r = await trx.insertInto('project_milestones').values({ project_id: id, title: input.title, description: input.description ?? null, due_on: input.dueOn ?? null, completed_at: null, completed_by: null, created_by: actor.userId }).returning('id').executeTakeFirstOrThrow();
    await recordAudit(trx, ctx, { action: 'project.milestone_created', ...E(id), after: { id: r.id, title: input.title } });
  });
  return listMilestones(id, actor);
}
export async function updateMilestone(id: string, mid: string, input: MsUpdate, actor: AuthContext, ctx: AuditCtx) {
  await db.transaction().execute(async (trx) => {
    const { p, m } = await load(id, actor, trx);
    if (!canLead(m)) throw forbidden('Owner or lead only'); writable(p);
    const cur = await trx.selectFrom('project_milestones').select(['id', 'title', 'completed_at']).where('id', '=', mid).where('project_id', '=', id).forUpdate().executeTakeFirst();
    if (!cur) throw notFound('Milestone not found');
    const set: Record<string, unknown> = {};
    if (input.title) set.title = input.title; if (input.description !== undefined) set.description = input.description; if (input.dueOn !== undefined) set.due_on = input.dueOn;
    const completing = input.completed === true && cur.completed_at === null;
    if (completing) { set.completed_at = new Date(); set.completed_by = actor.userId; } else if (input.completed === false) { set.completed_at = null; set.completed_by = null; }
    if (Object.keys(set).length) await trx.updateTable('project_milestones').set(set as never).where('id', '=', mid).execute();
    await recordAudit(trx, ctx, { action: completing ? 'project.milestone_completed' : 'project.milestone_updated', ...E(id), after: { id: mid, ...input } });
    if (completing) await notify(trx, await activeMemberIds(trx, id, actor.userId), { category: 'project', title: 'Project milestone completed', body: `${p.title}: ${cur.title}`, entityType: 'project', entityId: id });
  });
  return listMilestones(id, actor);
}
export async function listNotes(id: string, actor: AuthContext) {
  const { m } = await load(id, actor); needActive(m);
  return (await db.selectFrom('project_notes as n').innerJoin('users as u', 'u.id', 'n.author_id').select(['n.id', 'n.body', 'n.author_id', 'u.full_name', 'n.created_at', 'n.updated_at']).where('n.project_id', '=', id).orderBy('n.created_at', 'desc').execute())
    .map((r) => ({ id: r.id, body: r.body, authorId: r.author_id, author: r.full_name, createdAt: r.created_at, updatedAt: r.updated_at }));
}
export async function addNote(id: string, body: string, actor: AuthContext, ctx: AuditCtx) {
  await db.transaction().execute(async (trx) => {
    const { p, m } = await load(id, actor, trx);
    if (!canContribute(m)) throw forbidden('Contributors only'); writable(p);
    const r = await trx.insertInto('project_notes').values({ project_id: id, author_id: actor.userId, body }).returning('id').executeTakeFirstOrThrow();
    await recordAudit(trx, ctx, { action: 'project.note_added', ...E(id), after: { id: r.id } });
  });
  return listNotes(id, actor);
}
export async function editNote(id: string, noteId: string, body: string, actor: AuthContext, ctx: AuditCtx) {
  await db.transaction().execute(async (trx) => {
    const { p, m } = await load(id, actor, trx);
    if (!canContribute(m)) throw forbidden('Contributors only'); writable(p);
    const r = await trx.updateTable('project_notes').set({ body }).where('id', '=', noteId).where('project_id', '=', id).where('author_id', '=', actor.userId).returning('id').execute();
    if (!r.length) throw notFound('Note not found (you can only edit your own notes)');
    await recordAudit(trx, ctx, { action: 'project.note_edited', ...E(id), after: { id: noteId } });
  });
  return listNotes(id, actor);
}

// ---------- documents ----------
export async function uploadDocument(id: string, file: { buffer: Buffer; originalname: string }, meta: { category?: string | null; caption?: string | null; access: 'members' | 'leads' }, actor: AuthContext, ctx: AuditCtx) {
  const mime = await detectUpload(file.buffer, file.originalname, 'document');
  let key: string | null = null;
  try {
    return await db.transaction().execute(async (trx) => {
      const { p, m } = await load(id, actor, trx);
      if (!canContribute(m)) throw forbidden('Contributors only'); writable(p);
      const f = await persistFile(trx, file.buffer, mime, file.originalname, actor.userId); key = f.key;
      await trx.insertInto('project_files').values({ project_id: id, file_id: f.id, category: meta.category ?? null, caption: meta.caption ?? null, access: meta.access }).execute();
      await recordAudit(trx, ctx, { action: 'project.file_added', ...E(id), after: { fileId: f.id, mimeType: mime, access: meta.access } });
      return { id: f.id, mimeType: mime, sizeBytes: f.size, access: meta.access, url: `/api/v1/files/${f.id}` };
    });
  } catch (e) { if (key) await storage.delete(key).catch(() => undefined); throw e; }
}
export async function listDocuments(id: string, actor: AuthContext) {
  const { m } = await load(id, actor); needActive(m);
  const lead = canLead(m);
  const rows = await db.selectFrom('project_files as pf').innerJoin('files as f', 'f.id', 'pf.file_id').innerJoin('users as u', 'u.id', 'f.uploaded_by').select(['f.id', 'f.original_name', 'f.mime_type', 'f.size_bytes', 'pf.category', 'pf.caption', 'pf.access', 'f.created_at', 'u.full_name']).where('pf.project_id', '=', id).orderBy('f.created_at', 'desc').execute();
  return rows.filter((r) => lead || r.access === 'members').map((r) => ({ id: r.id, name: r.original_name, mimeType: r.mime_type, sizeBytes: Number(r.size_bytes), category: r.category, caption: r.caption, access: r.access, uploadedBy: r.full_name, uploadedAt: r.created_at, url: `/api/v1/files/${r.id}` }));
}

// ---------- publications ----------
const pubDto = (r: { id: string; title: string; authors: string; venue: string | null; year: number; doi: string | null; url: string | null; abstract: string | null }) => ({ id: r.id, title: r.title, authors: r.authors, venue: r.venue, year: r.year, doi: r.doi, url: r.url, abstract: r.abstract });
export async function listPublications(id: string, actor: AuthContext) {
  const { m } = await load(id, actor); needActive(m);
  return (await db.selectFrom('publications').selectAll().where('project_id', '=', id).orderBy('year', 'desc').orderBy('title').execute()).map(pubDto);
}
export async function addPublication(id: string, input: PubInput, actor: AuthContext, ctx: AuditCtx) {
  try {
    await db.transaction().execute(async (trx) => {
      const { p, m } = await load(id, actor, trx);
      if (!canContribute(m)) throw forbidden('Contributors only'); writable(p);
      const r = await trx.insertInto('publications').values({ project_id: id, title: input.title, authors: input.authors, venue: input.venue ?? null, year: input.year, doi: input.doi ?? null, url: input.url ?? null, abstract: input.abstract ?? null, created_by: actor.userId }).returning('id').executeTakeFirstOrThrow();
      await recordAudit(trx, ctx, { action: 'project.publication_added', ...E(id), after: { id: r.id, title: input.title } });
    });
  } catch (e) { throw (e as { code?: string }).code === '23505' ? conflict('A publication with this DOI is already listed') : e; }
  return listPublications(id, actor);
}
export async function updatePublication(id: string, pubId: string, input: PubUpdate, actor: AuthContext, ctx: AuditCtx) {
  await db.transaction().execute(async (trx) => {
    const { p, m } = await load(id, actor, trx);
    if (!canLead(m)) throw forbidden('Owner or lead only'); writable(p);
    const set: Record<string, unknown> = {};
    for (const [k, c] of Object.entries({ title: 'title', authors: 'authors', venue: 'venue', year: 'year', doi: 'doi', url: 'url', abstract: 'abstract' })) { const v = (input as Record<string, unknown>)[k]; if (v !== undefined) set[c] = v; }
    const r = await trx.updateTable('publications').set(set as never).where('id', '=', pubId).where('project_id', '=', id).returning('id').execute();
    if (!r.length) throw notFound('Publication not found');
    await recordAudit(trx, ctx, { action: 'project.publication_updated', ...E(id), after: { id: pubId } });
  });
  return listPublications(id, actor);
}

// ---------- activity & export ----------
export async function activity(id: string, actor: AuthContext, p: { page: number; pageSize: number }) {
  const { m } = await load(id, actor); needActive(m);
  const base = db.selectFrom('audit_logs as a').leftJoin('users as u', 'u.id', 'a.actor_id')
    .where((eb) => eb.or([eb.and([eb('a.entity_type', '=', 'project'), eb('a.entity_id', '=', id)]), eb.and([eb('a.entity_type', '=', 'observation'), sql<boolean>`a.after->>'projectId' = ${id}`])]));
  const total = await base.select((eb) => eb.fn.countAll<string>().as('n')).executeTakeFirstOrThrow();
  const rows = await base.select(['a.id', 'a.action', 'a.created_at', 'u.full_name as actor']).orderBy('a.id', 'desc').limit(p.pageSize).offset(offsetOf(p)).execute();
  return { data: rows.map((r) => ({ id: r.id, action: r.action, actor: r.actor, at: r.created_at })), meta: pageMeta(p, Number(total.n)) };
}

/** Dataset export: leads/owner with dataset:export only. Coordinates follow the same per-specimen policy as everywhere else. */
export async function exportDataset(id: string, type: 'specimens' | 'observations', actor: AuthContext, ctx: AuditCtx) {
  const { p, m } = await load(id, actor);
  if (!canLead(m) || !actor.permissions.has('dataset:export')) throw forbidden('Exporting project data requires lead access and export rights');
  let lines: string[];
  if (type === 'specimens') {
    const rows = await db.selectFrom('project_specimens as ps').innerJoin('specimens as s', 's.id', 'ps.specimen_id').leftJoin('collection_events as ce', 'ce.id', 's.collection_event_id')
      .leftJoin('identifications as i', (j) => j.onRef('i.specimen_id', '=', 's.id').on('i.is_current', '=', true)).leftJoin('taxa as t', 't.id', 'i.taxon_id')
      .select(['s.accession_code', 's.herbarium_id', 's.visibility', 's.record_status', 's.restricted_coordinates', 't.scientific_name', 'ce.event_date', 'ce.region',
        sql<number | null>`ST_Y(ce.location::geometry)`.as('latitude'), sql<number | null>`ST_X(ce.location::geometry)`.as('longitude')]).where('ps.project_id', '=', id).orderBy('s.accession_code').execute();
    lines = [csvRow(['accession_code', 'scientific_name', 'collection_date', 'region', 'latitude', 'longitude', 'coordinate_precision'])];
    for (const r of rows) {
      if (!canViewSpecimen(actor, r)) continue; // never export what the exporter could not see
      const c = coordinatesFor(actor, { herbarium_id: r.herbarium_id, restricted_coordinates: r.restricted_coordinates, latitude: r.latitude, longitude: r.longitude });
      const exact = c?.precision === 'exact' ? c : null;
      lines.push(csvRow([r.accession_code, r.scientific_name, r.event_date, r.region, exact?.latitude, exact?.longitude, exact ? 'exact' : '']));
    }
  } else {
    const rows = await db.selectFrom('observations as o').innerJoin('specimens as s', 's.id', 'o.specimen_id').innerJoin('observation_categories as c', 'c.id', 'o.category_id').innerJoin('users as u', 'u.id', 'o.author_id')
      .select(['s.accession_code', 's.herbarium_id', 's.visibility', 's.record_status', 'c.name as category', 'o.observed_on', 'o.description', 'o.interpretation', 'o.verification_status', 'u.full_name']).where('o.project_id', '=', id).orderBy('o.observed_on').execute();
    lines = [csvRow(['accession_code', 'observed_on', 'category', 'description', 'interpretation', 'verification_status', 'author'])];
    for (const r of rows) if (canViewSpecimen(actor, r)) lines.push(csvRow([r.accession_code, r.observed_on, r.category, r.description, r.interpretation, r.verification_status, r.full_name]));
  }
  await db.transaction().execute((trx) => recordAudit(trx, ctx, { action: 'project.dataset_exported', ...E(id), after: { type, rows: lines.length - 1, title: p.title } }));
  return lines.join('\r\n') + '\r\n';
}
