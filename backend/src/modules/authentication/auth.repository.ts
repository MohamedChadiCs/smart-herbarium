import { sql } from 'kysely';
import { db, type Db } from '../../database/db';
import type { AuthContext } from '../../types/express';
import type { RoleCode } from '@herbarium/shared';

export const findUserByEmail = (email: string) =>
  db.selectFrom('users').selectAll().where('email', '=', email).executeTakeFirst();

/** Atomic counter; locks the account when the threshold is reached. */
export async function registerFailedLogin(userId: string, maxAttempts: number, lockMinutes: number) {
  await sql`
    UPDATE users SET
      failed_login_count = CASE WHEN failed_login_count + 1 >= ${maxAttempts} THEN 0 ELSE failed_login_count + 1 END,
      locked_until = CASE WHEN failed_login_count + 1 >= ${maxAttempts}
                          THEN now() + make_interval(mins => ${lockMinutes}) ELSE locked_until END
    WHERE id = ${userId}`.execute(db);
}

export const registerSuccessfulLogin = (exec: Db, userId: string) =>
  exec.updateTable('users').set({ failed_login_count: 0, locked_until: null, last_login_at: new Date() })
    .where('id', '=', userId).execute();

export interface NewSession {
  userId: string; familyId: string; tokenHash: string; expiresAt: Date; ip: string | null; userAgent: string | null;
}
export const insertSession = (exec: Db, s: NewSession) =>
  exec.insertInto('sessions').values({
    user_id: s.userId, family_id: s.familyId, token_hash: s.tokenHash, expires_at: s.expiresAt,
    revoked_at: null, replaced_by: null, user_agent: s.userAgent, ip: s.ip,
  }).returning('id').executeTakeFirstOrThrow();

export const findSessionByHash = (exec: Db, hash: string) =>
  exec.selectFrom('sessions').selectAll().where('token_hash', '=', hash).forUpdate().executeTakeFirst();

export const markSessionRotated = (exec: Db, id: string, replacedBy: string) =>
  exec.updateTable('sessions').set({ revoked_at: new Date(), replaced_by: replacedBy }).where('id', '=', id).execute();

export const revokeFamily = (exec: Db, familyId: string) =>
  exec.updateTable('sessions').set({ revoked_at: new Date() })
    .where('family_id', '=', familyId).where('revoked_at', 'is', null).execute();

export const revokeAllForUser = (exec: Db, userId: string) =>
  exec.updateTable('sessions').set({ revoked_at: new Date() })
    .where('user_id', '=', userId).where('revoked_at', 'is', null).execute();

/** Returns null unless the user is active AND the login family still has a live session. */
export async function loadAuthContext(userId: string, familyId: string): Promise<AuthContext | null> {
  const user = await db.selectFrom('users').select(['id', 'email', 'full_name', 'status', 'locked_until', 'institution_id'])
    .where('id', '=', userId).executeTakeFirst();
  if (!user || user.status !== 'active') return null;
  const live = await db.selectFrom('sessions').select('id').where('family_id', '=', familyId)
    .where('user_id', '=', userId).where('revoked_at', 'is', null).where('expires_at', '>', new Date()).limit(1).executeTakeFirst();
  if (!live) return null;
  const roles = await db.selectFrom('user_roles as ur').innerJoin('roles as r', 'r.id', 'ur.role_id')
    .select('r.code').where('ur.user_id', '=', userId).execute();
  const perms = await db.selectFrom('user_roles as ur').innerJoin('role_permissions as rp', 'rp.role_id', 'ur.role_id')
    .innerJoin('permissions as p', 'p.id', 'rp.permission_id').select('p.code').distinct()
    .where('ur.user_id', '=', userId).execute();
  const permSet = new Set(perms.map((p) => p.code));
  // Users assigned to an institution may only hold herbarium access belonging to that institution (unless system-wide admin).
  let herbQ = db.selectFrom('user_herbarium_access as uha').innerJoin('herbaria as h', 'h.id', 'uha.herbarium_id')
    .select('uha.herbarium_id').where('uha.user_id', '=', userId).where('h.is_active', '=', true);
  if (user.institution_id && !permSet.has('institution:manage')) {
    herbQ = herbQ.where('h.institution_id', '=', user.institution_id);
  }
  const herb = await herbQ.execute();
  return {
    userId: user.id, sessionFamilyId: familyId, email: user.email, fullName: user.full_name,
    institutionId: user.institution_id,
    roles: roles.map((r) => r.code as RoleCode), permissions: permSet,
    herbariumIds: herb.map((h) => h.herbarium_id),
  };
}
