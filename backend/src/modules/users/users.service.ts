import { sql } from 'kysely';
import type { CreateUserInput, RoleCode, UpdateUserInput } from '@herbarium/shared';
import { db, type Db } from '../../database/db';
import { badRequest, businessRule, conflict, forbidden, notFound } from '../../utils/errors';
import { hashPassword } from '../../utils/security';
import { recordAudit, type AuditCtx } from '../audit/audit.service';
import { revokeAllForUser } from '../authentication/auth.repository';
import { offsetOf, pageMeta } from '../../utils/pagination';
import type { AuthContext } from '../../types/express';

const PUBLIC_COLS = ['id', 'email', 'full_name', 'status', 'institution_id', 'last_login_at', 'version', 'created_at', 'updated_at'] as const;

const toDto = (u: { id: string; email: string; full_name: string; status: string; institution_id: string | null; last_login_at: Date | null; version: number; created_at: Date; updated_at: Date }, roles: string[]) => ({
  id: u.id, email: u.email, fullName: u.full_name, status: u.status, institutionId: u.institution_id,
  lastLoginAt: u.last_login_at, version: u.version, createdAt: u.created_at, updatedAt: u.updated_at, roles,
});

async function rolesOf(exec: Db, userIds: string[]) {
  const map = new Map<string, string[]>();
  if (!userIds.length) return map;
  const rows = await exec.selectFrom('user_roles as ur').innerJoin('roles as r', 'r.id', 'ur.role_id')
    .select(['ur.user_id', 'r.code']).where('ur.user_id', 'in', userIds).orderBy('r.code').execute();
  for (const r of rows) map.set(r.user_id, [...(map.get(r.user_id) ?? []), r.code]);
  return map;
}

async function resolveRoleIds(exec: Db, codes: RoleCode[]) {
  const unique = [...new Set(codes)];
  const rows = await exec.selectFrom('roles').select(['id', 'code']).where('code', 'in', unique).execute();
  if (rows.length !== unique.length) throw badRequest('Unknown role code');
  return rows;
}

/** Roles that may be granted by this actor: only a system administrator may grant system_admin. */
function assertCanGrant(actor: AuthContext, codes: RoleCode[]) {
  if (codes.includes('system_admin') && !actor.roles.includes('system_admin')) {
    throw forbidden('Only a system administrator can grant the administrator role');
  }
}

/** Business rule: the system must always keep at least one active system administrator. */
async function assertAnotherActiveAdmin(exec: Db, excludingUserId: string) {
  const row = await exec.selectFrom('user_roles as ur').innerJoin('roles as r', 'r.id', 'ur.role_id')
    .innerJoin('users as u', 'u.id', 'ur.user_id')
    .select((eb) => eb.fn.countAll<string>().as('n'))
    .where('r.code', '=', 'system_admin').where('u.status', '=', 'active').where('u.id', '!=', excludingUserId)
    .executeTakeFirstOrThrow();
  if (Number(row.n) < 1) throw businessRule('At least one active system administrator must remain');
}

export async function listUsers(q: { page: number; pageSize: number; q?: string; status?: string; role?: string }) {
  let base = db.selectFrom('users');
  if (q.q) base = base.where((eb) => eb.or([eb('email', 'ilike', `%${q.q}%`), eb('full_name', 'ilike', `%${q.q}%`)]));
  if (q.status) base = base.where('status', '=', q.status as 'active');
  if (q.role) base = base.where('id', 'in', db.selectFrom('user_roles as ur').innerJoin('roles as r', 'r.id', 'ur.role_id').select('ur.user_id').where('r.code', '=', q.role));
  const total = await base.select((eb) => eb.fn.countAll<string>().as('n')).executeTakeFirstOrThrow();
  const rows = await base.select([...PUBLIC_COLS]).orderBy('created_at', 'desc').limit(q.pageSize).offset(offsetOf(q)).execute();
  const roles = await rolesOf(db, rows.map((r) => r.id));
  return { data: rows.map((r) => toDto(r, roles.get(r.id) ?? [])), meta: pageMeta(q, Number(total.n)) };
}

export async function getUser(id: string) {
  const u = await db.selectFrom('users').select([...PUBLIC_COLS]).where('id', '=', id).executeTakeFirst();
  if (!u) throw notFound('User not found');
  return toDto(u, (await rolesOf(db, [id])).get(id) ?? []);
}

export async function createUser(input: CreateUserInput, actor: AuthContext, ctx: AuditCtx) {
  assertCanGrant(actor, input.roleCodes);
  const passwordHash = await hashPassword(input.password);
  try {
    const id = await db.transaction().execute(async (trx) => {
      const roles = await resolveRoleIds(trx, input.roleCodes);
      const u = await trx.insertInto('users').values({
        email: input.email, password_hash: passwordHash, full_name: input.fullName, status: 'active',
        institution_id: input.institutionId ?? null, locked_until: null, last_login_at: null,
      }).returning('id').executeTakeFirstOrThrow();
      await trx.insertInto('user_roles').values(roles.map((r) => ({ user_id: u.id, role_id: r.id, assigned_by: actor.userId }))).execute();
      await recordAudit(trx, ctx, { action: 'user.created', entityType: 'user', entityId: u.id, after: { email: input.email, fullName: input.fullName, roles: input.roleCodes } });
      return u.id;
    });
    return getUser(id);
  } catch (err: unknown) {
    if ((err as { code?: string })?.code === '23505') throw conflict('A user with this email already exists');
    throw err;
  }
}

export async function updateUser(id: string, input: UpdateUserInput, actor: AuthContext, ctx: AuditCtx) {
  await db.transaction().execute(async (trx) => {
    const before = await trx.selectFrom('users').select(['id', 'full_name', 'status', 'version']).where('id', '=', id).forUpdate().executeTakeFirst();
    if (!before) throw notFound('User not found');
    if (before.version !== input.version) throw conflict('This user was modified by someone else; reload and retry');
    if (input.status === 'disabled' && before.status !== 'disabled') {
      if (id === actor.userId) throw businessRule('You cannot disable your own account');
      const isAdmin = (await rolesOf(trx, [id])).get(id)?.includes('system_admin');
      if (isAdmin) await assertAnotherActiveAdmin(trx, id);
    }
    await trx.updateTable('users').set({
      ...(input.fullName !== undefined && { full_name: input.fullName }),
      ...(input.status !== undefined && { status: input.status }),
      version: sql<number>`version + 1`,
    }).where('id', '=', id).execute();
    if (input.status === 'disabled') await revokeAllForUser(trx, id);
    await recordAudit(trx, ctx, {
      action: input.status && input.status !== before.status ? `user.${input.status === 'active' ? 'activated' : 'deactivated'}` : 'user.updated',
      entityType: 'user', entityId: id,
      before: { fullName: before.full_name, status: before.status },
      after: { fullName: input.fullName ?? before.full_name, status: input.status ?? before.status },
    });
  });
  return getUser(id);
}

export async function setUserRoles(id: string, roleCodes: RoleCode[], actor: AuthContext, ctx: AuditCtx) {
  assertCanGrant(actor, roleCodes);
  await db.transaction().execute(async (trx) => {
    const target = await trx.selectFrom('users').select('id').where('id', '=', id).forUpdate().executeTakeFirst();
    if (!target) throw notFound('User not found');
    const current = (await rolesOf(trx, [id])).get(id) ?? [];
    // Removing the administrator role from an administrator is also guarded by assertCanGrant's inverse:
    if (current.includes('system_admin') && !roleCodes.includes('system_admin')) {
      if (!actor.roles.includes('system_admin')) throw forbidden('Only a system administrator can remove the administrator role');
      await assertAnotherActiveAdmin(trx, id);
    }
    const wanted = await resolveRoleIds(trx, roleCodes);
    await trx.deleteFrom('user_roles').where('user_id', '=', id).execute();
    await trx.insertInto('user_roles').values(wanted.map((r) => ({ user_id: id, role_id: r.id, assigned_by: actor.userId }))).execute();
    await recordAudit(trx, ctx, { action: 'user.roles_changed', entityType: 'user', entityId: id, before: { roles: current }, after: { roles: [...new Set(roleCodes)] } });
  });
  return getUser(id);
}

export async function listRoles() {
  const roles = await db.selectFrom('roles').selectAll().orderBy('code').execute();
  const rp = await db.selectFrom('role_permissions as rp').innerJoin('permissions as p', 'p.id', 'rp.permission_id')
    .select(['rp.role_id', 'p.code']).orderBy('p.code').execute();
  return roles.map((r) => ({ id: r.id, code: r.code, name: r.name, description: r.description, permissions: rp.filter((x) => x.role_id === r.id).map((x) => x.code) }));
}
