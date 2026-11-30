import { sql } from 'kysely';
import { db } from '../database/db';
import { notify, usersWithPermission } from '../modules/notifications/notifications.service';

export interface CheckResult { overdueNotified: number; dueSoonNotified: number; inspectionSummaries: number }

/**
 * Idempotent: every notification carries a dedupe key, so running this twice (or from two workers) never duplicates.
 * Overdue status itself is derived from due_on, never stored, so it cannot go stale.
 */
export async function runScheduledChecks(): Promise<CheckResult> {
  const result: CheckResult = { overdueNotified: 0, dueSoonNotified: 0, inspectionSummaries: 0 };

  const overdue = await sql<{ id: string; herbarium_id: string; borrower_user_id: string; due_on: string; d: string }>`
    SELECT id, herbarium_id, borrower_user_id, due_on::text AS due_on, current_date::text AS d FROM loans WHERE status = 'dispatched' AND due_on < current_date`.execute(db);
  for (const l of overdue.rows) {
    result.overdueNotified += await db.transaction().execute(async (trx) => {
      const staff = await usersWithPermission(trx, 'loan:process', l.herbarium_id);
      return notify(trx, [l.borrower_user_id, ...staff], { category: 'loan', title: 'Loan overdue', body: `Was due on ${l.due_on}.`, entityType: 'loan', entityId: l.id, dedupeKey: `overdue:${l.id}:${l.d}` });
    });
  }

  const soon = await sql<{ id: string; borrower_user_id: string; due_on: string }>`
    SELECT id, borrower_user_id, due_on::text AS due_on FROM loans WHERE status = 'dispatched' AND due_on >= current_date AND due_on <= current_date + 3`.execute(db);
  for (const l of soon.rows) {
    result.dueSoonNotified += await notify(db, [l.borrower_user_id], { category: 'loan', title: 'Loan due soon', body: `Return by ${l.due_on}.`, entityType: 'loan', entityId: l.id, dedupeKey: `due-soon:${l.id}:${l.due_on}` });
  }

  const interval = await db.selectFrom('system_settings').select('value').where('key', '=', 'conservation.inspection_interval_days').executeTakeFirst();
  const days = typeof interval?.value === 'number' ? interval.value : 365;
  const due = await sql<{ herbarium_id: string; n: string; wk: string }>`
    SELECT herbarium_id, count(*) AS n, to_char(current_date, 'IYYY-"W"IW') AS wk FROM specimens
    WHERE record_status = 'active' AND (last_inspection_date IS NULL OR last_inspection_date < current_date - ${days}::int) GROUP BY herbarium_id`.execute(db);
  for (const h of due.rows) {
    const users = await usersWithPermission(db, 'conservation:manage', h.herbarium_id);
    result.inspectionSummaries += await notify(db, users, { category: 'conservation', title: 'Specimens need inspection', body: `${h.n} specimen(s) are past the inspection interval.`, entityType: 'herbarium', entityId: h.herbarium_id, dedupeKey: `inspection-due:${h.herbarium_id}:${h.wk}` });
  }
  return result;
}
