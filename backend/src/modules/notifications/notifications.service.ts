import type { Db } from '../../database/db';
import { db } from '../../database/db';
import { notFound } from '../../utils/errors';
import { offsetOf, pageMeta } from '../../utils/pagination';

export type Category = 'specimen' | 'identification' | 'loan' | 'conservation' | 'project' | 'system';
export interface NotificationInput { category: Category; title: string; body?: string | null; entityType?: string; entityId?: string; dedupeKey?: string }

/**
 * Creates one notification per recipient, honouring each user's category preference.
 * dedupeKey makes repeated calls (e.g. scheduled jobs) idempotent per user. Call inside the caller's transaction.
 */
export async function notify(exec: Db, userIds: string[], n: NotificationInput): Promise<number> {
  const unique = [...new Set(userIds)];
  if (!unique.length) return 0;
  const off = await exec.selectFrom('notification_preferences').select('user_id').where('user_id', 'in', unique).where('category', '=', n.category).where('enabled', '=', false).execute();
  const muted = new Set(off.map((o) => o.user_id));
  const rows = unique.filter((u) => !muted.has(u)).map((user_id) => ({
    user_id, category: n.category, title: n.title, body: n.body ?? null, entity_type: n.entityType ?? null, entity_id: n.entityId ?? null,
    dedupe_key: n.dedupeKey ?? null, read_at: null,
  }));
  if (!rows.length) return 0;
  const res = await exec.insertInto('notifications').values(rows).onConflict((oc) => oc.doNothing()).returning('id').execute();
  return res.length;
}

/** Active users holding a permission through any role, optionally limited to those with access to a herbarium. */
export async function usersWithPermission(exec: Db, permission: string, herbariumId?: string): Promise<string[]> {
  let q = exec.selectFrom('users as u').innerJoin('user_roles as ur', 'ur.user_id', 'u.id').innerJoin('role_permissions as rp', 'rp.role_id', 'ur.role_id')
    .innerJoin('permissions as p', 'p.id', 'rp.permission_id').select('u.id').distinct().where('u.status', '=', 'active').where('p.code', '=', permission);
  if (herbariumId) {
    q = q
      .where('u.id', 'in', exec.selectFrom('user_herbarium_access').select('user_id').where('herbarium_id', '=', herbariumId))
      .where((eb) => eb.or([
        eb('u.institution_id', 'is', null),
        eb('u.institution_id', '=', exec.selectFrom('herbaria').select('institution_id').where('id', '=', herbariumId)),
      ]));
  }
  return (await q.execute()).map((r) => r.id);
}

const dto = (r: { id: string; category: string; title: string; body: string | null; entity_type: string | null; entity_id: string | null; read_at: Date | null; created_at: Date }) =>
  ({ id: r.id, category: r.category, title: r.title, body: r.body, entityType: r.entity_type, entityId: r.entity_id, read: r.read_at !== null, createdAt: r.created_at });

export async function list(userId: string, p: { page: number; pageSize: number; unreadOnly: boolean; category?: string }) {
  let base = db.selectFrom('notifications').where('user_id', '=', userId);
  if (p.unreadOnly) base = base.where('read_at', 'is', null);
  if (p.category) base = base.where('category', '=', p.category as 'loan');
  const total = await base.select((eb) => eb.fn.countAll<string>().as('n')).executeTakeFirstOrThrow();
  const rows = await base.select(['id', 'category', 'title', 'body', 'entity_type', 'entity_id', 'read_at', 'created_at']).orderBy('created_at', 'desc').orderBy('id').limit(p.pageSize).offset(offsetOf(p)).execute();
  return { data: rows.map(dto), meta: pageMeta(p, Number(total.n)) };
}
export async function unreadCount(userId: string) {
  const r = await db.selectFrom('notifications').select((eb) => eb.fn.countAll<string>().as('n')).where('user_id', '=', userId).where('read_at', 'is', null).executeTakeFirstOrThrow();
  return Number(r.n);
}
export async function markRead(userId: string, id: string) {
  const r = await db.updateTable('notifications').set({ read_at: new Date() }).where('id', '=', id).where('user_id', '=', userId).returning('id').executeTakeFirst();
  if (!r) throw notFound('Notification not found');
}
export async function markAllRead(userId: string) {
  const r = await db.updateTable('notifications').set({ read_at: new Date() }).where('user_id', '=', userId).where('read_at', 'is', null).returning('id').execute();
  return r.length;
}
export async function getPreferences(userId: string) {
  const rows = await db.selectFrom('notification_preferences').select(['category', 'enabled']).where('user_id', '=', userId).execute();
  const map = new Map(rows.map((r) => [r.category, r.enabled]));
  return (['specimen', 'identification', 'loan', 'conservation', 'project', 'system'] as const).map((c) => ({ category: c, enabled: map.get(c) ?? true }));
}
export async function setPreferences(userId: string, prefs: { category: string; enabled: boolean }[]) {
  await db.transaction().execute(async (trx) => {
    for (const p of prefs) {
      await trx.insertInto('notification_preferences').values({ user_id: userId, category: p.category, enabled: p.enabled })
        .onConflict((oc) => oc.columns(['user_id', 'category']).doUpdateSet({ enabled: p.enabled })).execute();
    }
  });
  return getPreferences(userId);
}
