import { sql } from 'kysely';
import type { z } from 'zod';
import { PHYSICAL_CONDITIONS, type loanApproveSchema, type loanRequestSchema, type loanReturnSchema } from '@herbarium/shared';
import { db, type Db } from '../../database/db';
import { AppError, badRequest, businessRule, conflict, forbidden, notFound } from '../../utils/errors';
import { offsetOf, pageMeta } from '../../utils/pagination';
import type { AuthContext } from '../../types/express';
import { recordAudit, type AuditCtx } from '../audit/audit.service';
import { notify, usersWithPermission } from '../notifications/notifications.service';
import { canViewSpecimen, hasHerbariumAccess } from '../specimens/specimens.policy';
import { moveInTx } from '../storage/storage.service';

type RequestInput = z.infer<typeof loanRequestSchema>;
type ApproveInput = z.infer<typeof loanApproveSchema>;
type ReturnInput = z.infer<typeof loanReturnSchema>;

const today = () => new Date().toISOString().slice(0, 10);
const addDays = (d: string, n: number) => new Date(new Date(`${d}T00:00:00Z`).getTime() + n * 86_400_000).toISOString().slice(0, 10);
const isStaff = (a: AuthContext) => a.permissions.has('loan:review') || a.permissions.has('loan:process');
const worse = (a: string, b: string) => PHYSICAL_CONDITIONS.indexOf(a as 'good') > PHYSICAL_CONDITIONS.indexOf(b as 'good');

/** Loan policy values are configuration (system_settings), with documented defaults until an institution sets them. */
async function policy(exec: Db) {
  const rows = await exec.selectFrom('system_settings').select(['key', 'value']).where('key', 'in', ['loan.max_days', 'loan.max_items']).execute();
  const get = (k: string, d: number) => { const v = rows.find((r) => r.key === k)?.value; return typeof v === 'number' ? v : d; };
  return { maxDays: get('loan.max_days', 90), maxItems: get('loan.max_items', 10) };
}

async function loadItems(exec: Db, loanId: string) {
  return exec.selectFrom('loan_items as li').innerJoin('specimens as s', 's.id', 'li.specimen_id')
    .select(['li.specimen_id', 'li.status', 'li.condition_out', 'li.condition_in', 'li.return_notes', 's.accession_code', 's.common_name']).where('li.loan_id', '=', loanId).orderBy('s.accession_code').execute();
}
async function toDto(exec: Db, l: { id: string; herbarium_id: string; borrower_user_id: string; borrower_institution: string | null; purpose: string; status: string; requested_at: Date; reviewed_at: Date | null; review_comment: string | null; dispatched_at: Date | null; due_on: string | null; returned_at: Date | null; notes: string | null; version: number; borrower?: string | null }) {
  const items = await loadItems(exec, l.id);
  return {
    id: l.id, herbariumId: l.herbarium_id, borrowerId: l.borrower_user_id, borrower: l.borrower ?? null, borrowerInstitution: l.borrower_institution, purpose: l.purpose,
    status: l.status, overdue: l.status === 'dispatched' && l.due_on !== null && l.due_on < today(), requestedAt: l.requested_at, reviewedAt: l.reviewed_at, reviewComment: l.review_comment,
    dispatchedAt: l.dispatched_at, dueOn: l.due_on, returnedAt: l.returned_at, notes: l.notes, version: l.version,
    items: items.map((i) => ({ specimenId: i.specimen_id, accessionCode: i.accession_code, commonName: i.common_name, status: i.status, conditionOut: i.condition_out, conditionIn: i.condition_in, returnNotes: i.return_notes })),
  };
}
const loanSelect = (exec: Db) => exec.selectFrom('loans as l').innerJoin('users as u', 'u.id', 'l.borrower_user_id').selectAll('l').select('u.full_name as borrower');

async function loadVisible(id: string, actor: AuthContext) {
  const l = await loanSelect(db).where('l.id', '=', id).executeTakeFirst();
  if (!l || !(l.borrower_user_id === actor.userId || (isStaff(actor) && hasHerbariumAccess(actor, l.herbarium_id)))) throw notFound('Loan not found');
  return l;
}
async function lockLoan(trx: Db, id: string, actor: AuthContext, mode: 'staff' | 'borrowerOrStaff') {
  const l = await trx.selectFrom('loans').selectAll().where('id', '=', id).forUpdate().executeTakeFirst();
  const staffOk = isStaff(actor) && !!l && hasHerbariumAccess(actor, l.herbarium_id);
  if (!l || !(staffOk || (mode === 'borrowerOrStaff' && l.borrower_user_id === actor.userId))) throw notFound('Loan not found');
  return l;
}

export async function requestLoan(input: RequestInput, actor: AuthContext, ctx: AuditCtx) {
  const ids = [...new Set(input.specimenIds)];
  const id = await db.transaction().execute(async (trx) => {
    const pol = await policy(trx);
    if (ids.length > pol.maxItems) throw businessRule(`A loan may include at most ${pol.maxItems} specimens`);
    const sp = await trx.selectFrom('specimens').select(['id', 'herbarium_id', 'visibility', 'record_status', 'availability', 'accession_code']).where('id', 'in', ids).execute();
    if (sp.length !== ids.length || sp.some((s) => !canViewSpecimen(actor, s))) throw notFound('One or more specimens were not found');
    if (new Set(sp.map((s) => s.herbarium_id)).size !== 1) throw businessRule('A loan request must cover specimens of a single herbarium');
    const bad = sp.filter((s) => s.record_status !== 'active' || s.availability !== 'in_collection');
    if (bad.length) throw businessRule('Some specimens are not available for loan', { unavailable: bad.map((b) => b.accession_code) });
    const taken = await trx.selectFrom('loan_items').select('specimen_id').where('specimen_id', 'in', ids).where('active', '=', true).execute();
    if (taken.length) throw conflict('Some specimens are already reserved or on loan', { specimenIds: taken.map((t) => t.specimen_id) });
    const herbariumId = sp[0]!.herbarium_id;
    const l = await trx.insertInto('loans').values({ herbarium_id: herbariumId, borrower_user_id: actor.userId, borrower_institution: input.borrowerInstitution ?? null, purpose: input.purpose, notes: input.notes ?? null, reviewed_at: null, reviewed_by: null, review_comment: null, dispatched_by: null, dispatched_at: null, due_on: null, returned_at: null, returned_by: null }).returning('id').executeTakeFirstOrThrow();
    await trx.insertInto('loan_items').values(ids.map((specimen_id) => ({ loan_id: l.id, specimen_id, origin_unit_id: null, condition_out: null, condition_in: null, return_notes: null }))).execute();
    await recordAudit(trx, ctx, { action: 'loan.requested', entityType: 'loan', entityId: l.id, after: { specimens: sp.map((s) => s.accession_code), purpose: input.purpose } });
    await notify(trx, (await usersWithPermission(trx, 'loan:review', herbariumId)).filter((u) => u !== actor.userId), { category: 'loan', title: 'New loan request', body: `${actor.fullName} requested ${ids.length} specimen(s).`, entityType: 'loan', entityId: l.id });
    return l.id;
  });
  return getLoan(id, actor);
}

export async function listLoans(actor: AuthContext, q: { page: number; pageSize: number; status?: string; overdue?: boolean; mine?: boolean }) {
  let base = loanSelect(db);
  const staffIds = isStaff(actor) && !q.mine ? actor.herbariumIds : [];
  base = base.where((eb) => (staffIds.length ? eb.or([eb('l.borrower_user_id', '=', actor.userId), eb('l.herbarium_id', 'in', staffIds)]) : eb('l.borrower_user_id', '=', actor.userId)));
  if (q.status) base = base.where('l.status', '=', q.status as 'requested');
  if (q.overdue) base = base.where('l.status', '=', 'dispatched').where('l.due_on', '<', today());
  const total = await db.selectFrom(base.as('x')).select((eb) => eb.fn.countAll<string>().as('n')).executeTakeFirstOrThrow();
  const rows = await base.orderBy('l.requested_at', 'desc').orderBy('l.id').limit(q.pageSize).offset(offsetOf(q)).execute();
  return { data: await Promise.all(rows.map((r) => toDto(db, r))), meta: pageMeta(q, Number(total.n)) };
}
export async function getLoan(id: string, actor: AuthContext) { return toDto(db, await loadVisible(id, actor)); }

export async function approveLoan(id: string, input: ApproveInput, actor: AuthContext, ctx: AuditCtx) {
  try {
    await db.transaction().execute(async (trx) => {
      const l = await lockLoan(trx, id, actor, 'staff');
      if (l.status !== 'requested') throw businessRule(`Only requested loans can be approved (status is '${l.status}')`);
      if (l.borrower_user_id === actor.userId) throw forbidden('You cannot approve your own loan request');
      const pol = await policy(trx);
      const due = input.dueOn ?? addDays(today(), pol.maxDays);
      if (due <= today()) throw badRequest('The due date must be in the future', [{ path: 'dueOn', message: 'Must be after today' }]);
      if (due > addDays(today(), pol.maxDays)) throw businessRule(`The loan period may not exceed ${pol.maxDays} days`);
      const items = await trx.selectFrom('loan_items').select('specimen_id').where('loan_id', '=', id).orderBy('specimen_id').execute();
      for (const it of items) {
        const s = await trx.selectFrom('specimens').select(['record_status', 'availability', 'accession_code']).where('id', '=', it.specimen_id).forUpdate().executeTakeFirstOrThrow();
        if (s.record_status !== 'active' || s.availability !== 'in_collection') throw businessRule(`${s.accession_code} is no longer available`);
      }
      await trx.updateTable('loan_items').set({ status: 'approved', active: true }).where('loan_id', '=', id).execute(); // unique index rejects a second active loan
      await trx.updateTable('loans').set({ status: 'approved', reviewed_by: actor.userId, reviewed_at: new Date(), review_comment: input.comment ?? null, due_on: due, version: sql<number>`version + 1` }).where('id', '=', id).execute();
      await recordAudit(trx, ctx, { action: 'loan.approved', entityType: 'loan', entityId: id, after: { dueOn: due } });
      await notify(trx, [l.borrower_user_id], { category: 'loan', title: 'Loan request approved', body: `Due back by ${due}.`, entityType: 'loan', entityId: id });
    });
  } catch (e) {
    if ((e as { code?: string })?.code === '23505') throw conflict('One or more specimens are already reserved or on loan by another loan');
    throw e;
  }
  return getLoan(id, actor);
}

async function release(trx: Db, loanId: string) {
  await trx.updateTable('loan_items').set({ status: 'released', active: false }).where('loan_id', '=', loanId).where('status', 'in', ['requested', 'approved']).execute();
}

export async function rejectLoan(id: string, comment: string, actor: AuthContext, ctx: AuditCtx) {
  await db.transaction().execute(async (trx) => {
    const l = await lockLoan(trx, id, actor, 'staff');
    if (l.status !== 'requested') throw businessRule(`Only requested loans can be rejected (status is '${l.status}')`);
    if (l.borrower_user_id === actor.userId) throw forbidden('You cannot review your own loan request');
    await release(trx, id);
    await trx.updateTable('loans').set({ status: 'rejected', reviewed_by: actor.userId, reviewed_at: new Date(), review_comment: comment, version: sql<number>`version + 1` }).where('id', '=', id).execute();
    await recordAudit(trx, ctx, { action: 'loan.rejected', entityType: 'loan', entityId: id, after: { comment } });
    await notify(trx, [l.borrower_user_id], { category: 'loan', title: 'Loan request rejected', body: comment, entityType: 'loan', entityId: id });
  });
  return getLoan(id, actor);
}

export async function cancelLoan(id: string, actor: AuthContext, ctx: AuditCtx) {
  await db.transaction().execute(async (trx) => {
    const l = await lockLoan(trx, id, actor, 'borrowerOrStaff');
    if (l.status !== 'requested' && l.status !== 'approved') throw businessRule(`A loan that is '${l.status}' cannot be cancelled`);
    await release(trx, id);
    await trx.updateTable('loans').set({ status: 'cancelled', version: sql<number>`version + 1` }).where('id', '=', id).execute();
    await recordAudit(trx, ctx, { action: 'loan.cancelled', entityType: 'loan', entityId: id });
  });
  return getLoan(id, actor);
}

export async function dispatchLoan(id: string, notes: string | null | undefined, actor: AuthContext, ctx: AuditCtx) {
  await db.transaction().execute(async (trx) => {
    const l = await lockLoan(trx, id, actor, 'staff');
    if (l.status !== 'approved') throw businessRule(`Only approved loans can be dispatched (status is '${l.status}')`);
    const items = await trx.selectFrom('loan_items').select('specimen_id').where('loan_id', '=', id).orderBy('specimen_id').execute();
    for (const it of items) {
      const s = await trx.selectFrom('specimens').select(['record_status', 'availability', 'physical_condition', 'accession_code']).where('id', '=', it.specimen_id).forUpdate().executeTakeFirstOrThrow();
      if (s.record_status !== 'active' || s.availability !== 'in_collection') throw businessRule(`${s.accession_code} is not available for dispatch`);
      const cur = await trx.selectFrom('specimen_locations').select(['id', 'storage_unit_id']).where('specimen_id', '=', it.specimen_id).where('ended_at', 'is', null).executeTakeFirst();
      if (cur) await trx.updateTable('specimen_locations').set({ ended_at: new Date() }).where('id', '=', cur.id).execute();
      await trx.insertInto('specimen_movements').values({ specimen_id: it.specimen_id, from_unit_id: cur?.storage_unit_id ?? null, to_unit_id: null, kind: 'loan_out', reason: `Loan ${id}`, moved_by: actor.userId }).execute();
      await trx.updateTable('specimens').set({ availability: 'on_loan', version: sql<number>`version + 1` }).where('id', '=', it.specimen_id).execute();
      await trx.updateTable('loan_items').set({ status: 'dispatched', origin_unit_id: cur?.storage_unit_id ?? null, condition_out: s.physical_condition as 'good' | null }).where('loan_id', '=', id).where('specimen_id', '=', it.specimen_id).execute();
      await recordAudit(trx, ctx, { action: 'specimen.loaned_out', entityType: 'specimen', entityId: it.specimen_id, after: { loanId: id } });
    }
    await trx.updateTable('loans').set({ status: 'dispatched', dispatched_by: actor.userId, dispatched_at: new Date(), notes: notes ?? l.notes, version: sql<number>`version + 1` }).where('id', '=', id).execute();
    await recordAudit(trx, ctx, { action: 'loan.dispatched', entityType: 'loan', entityId: id, after: { dueOn: l.due_on } });
    await notify(trx, [l.borrower_user_id], { category: 'loan', title: 'Specimens dispatched', body: `Return by ${l.due_on}.`, entityType: 'loan', entityId: id });
  });
  return getLoan(id, actor);
}

export async function returnLoan(id: string, input: ReturnInput, actor: AuthContext, ctx: AuditCtx) {
  await db.transaction().execute(async (trx) => {
    const l = await lockLoan(trx, id, actor, 'staff');
    if (l.status !== 'dispatched') throw businessRule(`Only dispatched loans can be returned (status is '${l.status}')`);
    const ids = input.items.map((i) => i.specimenId);
    if (new Set(ids).size !== ids.length) throw badRequest('Each specimen may appear once');
    const out = await trx.selectFrom('loan_items').select(['specimen_id', 'origin_unit_id', 'condition_out']).where('loan_id', '=', id).where('status', '=', 'dispatched').execute();
    if (ids.some((s) => !out.some((o) => o.specimen_id === s))) throw businessRule('A listed specimen is not currently out on this loan');
    const conservators = await usersWithPermission(trx, 'conservation:manage', l.herbarium_id);
    for (const item of [...input.items].sort((a, b) => a.specimenId.localeCompare(b.specimenId))) {
      const o = out.find((x) => x.specimen_id === item.specimenId)!;
      const target = item.storageUnitId ?? o.origin_unit_id;
      let placed = false;
      if (target) {
        try { await moveInTx(trx, item.specimenId, target, `Returned from loan ${id}`, actor, ctx, 'loan_return'); placed = true; }
        catch (e) { if (!(e instanceof AppError)) throw e; } // unit full/inactive: return is still recorded; specimen appears in the unlocated report
      }
      await trx.updateTable('specimens').set({ availability: 'in_collection', physical_condition: item.condition, last_inspection_date: today(), version: sql<number>`version + 1` }).where('id', '=', item.specimenId).execute();
      await trx.updateTable('loan_items').set({ status: 'returned', active: false, condition_in: item.condition, return_notes: item.notes ?? null }).where('loan_id', '=', id).where('specimen_id', '=', item.specimenId).execute();
      await trx.insertInto('conservation_records').values({ specimen_id: item.specimenId, kind: 'inspection', condition: item.condition, damage_category: null, description: `Return inspection (loan ${id})${item.notes ? `: ${item.notes}` : ''}`, recommendations: null, performed_by: actor.userId, next_inspection_due: null, resolved_at: null, resolved_by: null }).execute();
      await recordAudit(trx, ctx, { action: 'specimen.returned', entityType: 'specimen', entityId: item.specimenId, before: { condition: o.condition_out }, after: { loanId: id, condition: item.condition, placed } });
      if (item.condition === 'critical' || item.condition === 'poor' || (o.condition_out && worse(item.condition, o.condition_out))) {
        const acc = await trx.selectFrom('specimens').select('accession_code').where('id', '=', item.specimenId).executeTakeFirstOrThrow();
        await notify(trx, conservators, { category: 'conservation', title: 'Specimen returned in worse condition', body: `${acc.accession_code}: condition ${item.condition}.`, entityType: 'specimen', entityId: item.specimenId });
      }
    }
    const left = await trx.selectFrom('loan_items').select((eb) => eb.fn.countAll<string>().as('n')).where('loan_id', '=', id).where('status', '=', 'dispatched').executeTakeFirstOrThrow();
    const done = Number(left.n) === 0;
    await trx.updateTable('loans').set({ ...(done && { status: 'returned', returned_at: new Date(), returned_by: actor.userId }), version: sql<number>`version + 1` }).where('id', '=', id).execute();
    await recordAudit(trx, ctx, { action: done ? 'loan.returned' : 'loan.partially_returned', entityType: 'loan', entityId: id, after: { count: input.items.length } });
    await notify(trx, [l.borrower_user_id], { category: 'loan', title: done ? 'Loan closed' : 'Partial return recorded', body: `${input.items.length} specimen(s) received.`, entityType: 'loan', entityId: id });
  });
  return getLoan(id, actor);
}
