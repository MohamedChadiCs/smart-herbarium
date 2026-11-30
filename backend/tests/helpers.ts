import crypto from 'node:crypto';
import request from 'supertest';
import { db } from '../src/database/db';
import { buildApp } from '../src/app';
import { hashPassword } from '../src/utils/security';

export const app = buildApp();
export const PASSWORD = 'correct-horse-battery-1';

export async function makeUser(role: string, opts: { password?: string } = {}) {
  const email = `${role}-${crypto.randomUUID().slice(0, 8)}@test.example`;
  const u = await db.insertInto('users').values({
    email, password_hash: await hashPassword(opts.password ?? PASSWORD), full_name: `Test ${role}`,
    status: 'active', institution_id: null, locked_until: null, last_login_at: null,
  }).returning('id').executeTakeFirstOrThrow();
  const r = await db.selectFrom('roles').select('id').where('code', '=', role).executeTakeFirstOrThrow();
  await db.insertInto('user_roles').values({ user_id: u.id, role_id: r.id, assigned_by: null }).execute();
  return { id: u.id, email };
}

export async function loginAs(email: string, password = PASSWORD) {
  const res = await request(app).post('/api/v1/auth/login').send({ email, password });
  const cookie = (res.headers['set-cookie'] as unknown as string[] | undefined)?.find((c) => c.startsWith('hrb_refresh='));
  return { res, token: res.body?.data?.accessToken as string | undefined, cookie };
}
export const bearer = (t?: string) => ({ Authorization: `Bearer ${t}` });

export async function makeHerbarium() {
  const tag = crypto.randomUUID().slice(0, 6).toUpperCase();
  const inst = await db.insertInto('institutions').values({ name: `Test Inst ${tag}`, code: `T${tag}` }).returning('id').executeTakeFirstOrThrow();
  const h = await db.insertInto('herbaria').values({ institution_id: inst.id, name: `Test Herbarium ${tag}`, code: 'MAIN', accession_prefix: 'HER' }).returning('id').executeTakeFirstOrThrow();
  return h.id;
}
export async function grantAccess(userId: string, herbariumId: string) {
  await db.insertInto('user_herbarium_access').values({ user_id: userId, herbarium_id: herbariumId }).onConflict((oc) => oc.doNothing()).execute();
}
/** Creates a user with the role, optional herbarium access, and logs in. */
export async function actor(role: string, herbariumId?: string) {
  const u = await makeUser(role);
  if (herbariumId) await grantAccess(u.id, herbariumId);
  const { token } = await loginAs(u.email);
  return { ...u, token: token! };
}
export const letters = (n = 8) => Array.from({ length: n }, () => 'abcdefghijklmnopqrstuvwxyz'[Math.floor(Math.random() * 26)]).join('');
