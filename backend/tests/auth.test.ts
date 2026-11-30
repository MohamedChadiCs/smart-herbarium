import { describe, expect, it, afterAll } from 'vitest';
import request from 'supertest';
import { pool, db } from '../src/database/db';
import { app, bearer, loginAs, makeUser, PASSWORD } from './helpers';

afterAll(async () => { await pool.end(); });

describe('authentication', () => {
  it('logs in, sets an httpOnly strict refresh cookie, and never returns the hash', async () => {
    const u = await makeUser('researcher');
    const { res, cookie } = await loginAs(u.email);
    expect(res.status).toBe(200);
    expect(res.body.data.accessToken).toBeTruthy();
    expect(JSON.stringify(res.body)).not.toMatch(/password/i);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
  });

  it('gives the same generic error for wrong password and unknown email', async () => {
    const u = await makeUser('student');
    const a = await request(app).post('/api/v1/auth/login').send({ email: u.email, password: 'wrong-password-123' });
    const b = await request(app).post('/api/v1/auth/login').send({ email: 'nobody@test.example', password: 'wrong-password-123' });
    expect(a.status).toBe(401); expect(b.status).toBe(401);
    expect(a.body.error.message).toBe(b.body.error.message);
  });

  it('locks the account after repeated failures, even for the right password', async () => {
    const u = await makeUser('student');
    for (let i = 0; i < 3; i++) await request(app).post('/api/v1/auth/login').send({ email: u.email, password: 'wrong-password-123' });
    const { res } = await loginAs(u.email, PASSWORD);
    expect(res.status).toBe(401);
  });

  it('rejects malformed login bodies and extra fields', async () => {
    const r1 = await request(app).post('/api/v1/auth/login').send({ email: 'not-an-email', password: 'x' });
    const r2 = await request(app).post('/api/v1/auth/login').send({ email: 'a@b.co', password: 'x', role: 'system_admin' });
    expect(r1.status).toBe(400); expect(r2.status).toBe(400);
    expect(r1.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('rejects requests without or with a tampered token', async () => {
    expect((await request(app).get('/api/v1/auth/me')).status).toBe(401);
    expect((await request(app).get('/api/v1/auth/me').set(bearer('abc.def.ghi'))).status).toBe(401);
  });

  it('/me returns server-side roles and permissions', async () => {
    const u = await makeUser('technician');
    const { token } = await loginAs(u.email);
    const me = await request(app).get('/api/v1/auth/me').set(bearer(token));
    expect(me.status).toBe(200);
    expect(me.body.data.roles).toEqual(['technician']);
    expect(me.body.data.permissions).toContain('specimen:move');
    expect(me.body.data.permissions).not.toContain('user:create');
  });

  it('rotates refresh tokens and revokes the family on reuse', async () => {
    const u = await makeUser('researcher');
    const { cookie, token } = await loginAs(u.email);
    const r1 = await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie!);
    expect(r1.status).toBe(200);
    const newCookie = (r1.headers['set-cookie'] as unknown as string[])[0]!;
    // Replaying the OLD token is theft: everything in the family dies.
    const replay = await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie!);
    expect(replay.status).toBe(401);
    const afterReplay = await request(app).post('/api/v1/auth/refresh').set('Cookie', newCookie);
    expect(afterReplay.status).toBe(401);
    expect((await request(app).get('/api/v1/auth/me').set(bearer(token))).status).toBe(401);
  });

  it('logout revokes the session immediately', async () => {
    const u = await makeUser('researcher');
    const { cookie, token } = await loginAs(u.email);
    expect((await request(app).post('/api/v1/auth/logout').set('Cookie', cookie!)).status).toBe(204);
    expect((await request(app).get('/api/v1/auth/me').set(bearer(token))).status).toBe(401);
  });

  it('refresh refuses a foreign Origin', async () => {
    const u = await makeUser('researcher');
    const { cookie } = await loginAs(u.email);
    const r = await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie!).set('Origin', 'https://evil.example');
    expect(r.status).toBe(403);
  });
});

describe('authorization and user administration', () => {
  it('enforces permissions on the backend', async () => {
    const r = await makeUser('researcher'); const a = await makeUser('system_admin');
    const rt = (await loginAs(r.email)).token; const at = (await loginAs(a.email)).token;
    expect((await request(app).get('/api/v1/users').set(bearer(rt))).status).toBe(403);
    expect((await request(app).get('/api/v1/users').set(bearer(at))).status).toBe(200);
    expect((await request(app).get('/api/v1/audit-logs').set(bearer(rt))).status).toBe(403);
  });

  it('admin creates a user; weak passwords and duplicate emails are refused', async () => {
    const a = await makeUser('system_admin'); const t = (await loginAs(a.email)).token;
    const body = { email: `new-${Date.now()}@test.example`, fullName: 'New Person', password: 'a-long-enough-pass-1', roleCodes: ['student'] };
    const ok = await request(app).post('/api/v1/users').set(bearer(t)).send(body);
    expect(ok.status).toBe(201);
    expect(ok.body.data.roles).toEqual(['student']);
    expect(JSON.stringify(ok.body)).not.toMatch(/password/i);
    expect((await request(app).post('/api/v1/users').set(bearer(t)).send(body)).status).toBe(409);
    expect((await request(app).post('/api/v1/users').set(bearer(t)).send({ ...body, email: 'x@test.example', password: 'short' })).status).toBe(400);
  });

  it('cannot escalate: a non-admin cannot reach role assignment, and unknown fields are rejected', async () => {
    const d = await makeUser('director'); const s = await makeUser('student');
    const dt = (await loginAs(d.email)).token;
    const put = await request(app).put(`/api/v1/users/${s.id}/roles`).set(bearer(dt)).send({ roleCodes: ['system_admin'] });
    expect(put.status).toBe(403);
    const a = await makeUser('system_admin'); const at = (await loginAs(a.email)).token;
    const patch = await request(app).patch(`/api/v1/users/${s.id}`).set(bearer(at)).send({ version: 1, roleCodes: ['system_admin'] });
    expect(patch.status).toBe(400);
  });

  it('disabling a user kills their live sessions at once, and uses optimistic locking', async () => {
    const a = await makeUser('system_admin'); const at = (await loginAs(a.email)).token;
    const v = await makeUser('researcher'); const vt = (await loginAs(v.email)).token;
    const dis = await request(app).patch(`/api/v1/users/${v.id}`).set(bearer(at)).send({ status: 'disabled', version: 1 });
    expect(dis.status).toBe(200);
    expect((await request(app).get('/api/v1/auth/me').set(bearer(vt))).status).toBe(401);
    const stale = await request(app).patch(`/api/v1/users/${v.id}`).set(bearer(at)).send({ fullName: 'Stale Edit', version: 1 });
    expect(stale.status).toBe(409);
  });

  it('refuses to disable your own account', async () => {
    const a = await makeUser('system_admin'); const at = (await loginAs(a.email)).token;
    const r = await request(app).patch(`/api/v1/users/${a.id}`).set(bearer(at)).send({ status: 'disabled', version: 1 });
    expect(r.status).toBe(422);
  });

  it('writes audit entries and the audit table cannot be altered', async () => {
    const a = await makeUser('system_admin'); const at = (await loginAs(a.email)).token;
    const log = await request(app).get('/api/v1/audit-logs?action=auth.login&pageSize=5').set(bearer(at));
    expect(log.status).toBe(200);
    expect(log.body.data.length).toBeGreaterThan(0);
    await expect(db.updateTable('audit_logs').set({ action: 'tampered' }).execute()).rejects.toThrow(/append-only/);
    await expect(db.deleteFrom('audit_logs').execute()).rejects.toThrow(/append-only/);
  });
});

describe('platform', () => {
  it('returns the standard error shape for unknown routes and exposes health', async () => {
    const nf = await request(app).get('/api/v1/nope');
    expect(nf.status).toBe(404);
    expect(nf.body.error).toMatchObject({ code: 'NOT_FOUND' });
    expect((await request(app).get('/api/v1/health')).body.data.status).toBe('ok');
  });
});
