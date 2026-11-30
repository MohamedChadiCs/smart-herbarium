import { afterAll, describe, expect, it } from 'vitest';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { pool } from '../src/database/db';
import { app, bearer, loginAs, makeUser } from './helpers';
import { testEnv } from './testEnv';

afterAll(async () => { await pool.end(); });

describe('HTTP hardening', () => {
  it('sets security headers and does not advertise the framework', async () => {
    const r = await request(app).get('/api/v1/health');
    expect(r.headers['x-powered-by']).toBeUndefined();
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['x-frame-options']).toBeTruthy();
    expect(r.headers['content-security-policy']).toBeTruthy();
    expect(r.headers['strict-transport-security']).toBeTruthy();
    expect(r.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });
  it('restricts CORS to configured origins', async () => {
    const ok = await request(app).get('/api/v1/health').set('Origin', 'http://localhost:5173');
    expect(ok.headers['access-control-allow-origin']).toBe('http://localhost:5173'); expect(ok.headers['access-control-allow-credentials']).toBe('true');
    const evil = await request(app).get('/api/v1/health').set('Origin', 'https://evil.example');
    expect(evil.headers['access-control-allow-origin']).toBeUndefined();
    const pre = await request(app).options('/api/v1/specimens').set('Origin', 'https://evil.example').set('Access-Control-Request-Method', 'POST');
    expect(pre.headers['access-control-allow-origin']).toBeUndefined();
  });
  it('returns uniform, non-leaky errors for malformed, oversized and unknown requests', async () => {
    const bad = await request(app).post('/api/v1/auth/login').set('Content-Type', 'application/json').send('{"email": ');
    expect(bad.status).toBe(400); expect(bad.body.error).toMatchObject({ code: 'VALIDATION_ERROR' });
    const big = await request(app).post('/api/v1/auth/login').send({ email: 'a@b.co', password: 'x'.repeat(1_200_000) });
    expect(big.status).toBe(413);
    const nf = await request(app).get('/api/v1/../../etc/passwd');
    expect([400, 404]).toContain(nf.status);
    for (const r of [bad, big, nf]) { const t = JSON.stringify(r.body); expect(t).not.toMatch(/node_modules|at \w+ \(|stack|SELECT |postgres/i); }
  });
  it('treats path parameters as untrusted', async () => {
    const u = await makeUser('system_admin'); const t = (await loginAs(u.email)).token;
    for (const p of ["/specimens/1'%20OR%20'1'='1", '/specimens/../users', '/research/projects/%00', '/public/specimens/%27%3B%20DROP%20TABLE%20users']) {
      const r = await request(app).get(`/api/v1${p}`).set(bearer(t));
      expect([400, 404]).toContain(r.status);
    }
  });
});

describe('token handling', () => {
  const sign = (claims: object, secret = testEnv.JWT_ACCESS_SECRET!, opts: jwt.SignOptions = {}) => jwt.sign(claims, secret, { issuer: 'smart-herbarium', ...opts });
  it('rejects forged, unsigned, expired and foreign-issuer tokens', async () => {
    const u = await makeUser('researcher'); const { token } = await loginAs(u.email);
    const decoded = jwt.decode(token!) as { sub: string; sid: string };
    const claims = { sub: decoded.sub, sid: decoded.sid };
    const cases: Record<string, string> = {
      'valid control': sign(claims, undefined, { algorithm: 'HS256', expiresIn: 60 }),
      'wrong secret': sign(claims, 'another-secret-another-secret-another-1', { expiresIn: 60 }),
      'alg none': `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${Buffer.from(JSON.stringify({ ...claims, iss: 'smart-herbarium', exp: Math.floor(Date.now() / 1000) + 60 })).toString('base64url')}.`,
      expired: sign(claims, undefined, { expiresIn: -10 }),
      'wrong issuer': jwt.sign(claims, testEnv.JWT_ACCESS_SECRET!, { issuer: 'someone-else', expiresIn: 60 }),
      'missing session id': sign({ sub: decoded.sub }, undefined, { expiresIn: 60 }),
      'unknown session family': sign({ sub: decoded.sub, sid: '00000000-0000-4000-8000-000000000000' }, undefined, { expiresIn: 60 }),
    };
    const status: Record<string, number> = {};
    for (const [k, v] of Object.entries(cases)) status[k] = (await request(app).get('/api/v1/auth/me').set(bearer(v))).status;
    expect(status).toEqual({ 'valid control': 200, 'wrong secret': 401, 'alg none': 401, expired: 401, 'wrong issuer': 401, 'missing session id': 401, 'unknown session family': 401 });
  });
  it('does not accept tokens in places other than the Authorization header', async () => {
    const u = await makeUser('researcher'); const { token } = await loginAs(u.email);
    expect((await request(app).get(`/api/v1/auth/me?access_token=${token}`)).status).toBe(401);
    expect((await request(app).get('/api/v1/auth/me').set('Cookie', `token=${token}`)).status).toBe(401);
  });
  it('never returns secrets or hashes in any user-facing response', async () => {
    const u = await makeUser('system_admin'); const t = (await loginAs(u.email)).token;
    for (const p of ['/auth/me', '/users?pageSize=5', '/audit-logs?pageSize=5']) {
      const body = JSON.stringify((await request(app).get(`/api/v1${p}`).set(bearer(t))).body);
      expect(body).not.toMatch(/password_hash|passwordHash|\$argon2|token_hash|JWT_ACCESS_SECRET/);
    }
  });
});
