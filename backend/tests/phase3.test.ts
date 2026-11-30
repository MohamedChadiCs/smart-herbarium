import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { db, pool } from '../src/database/db';
import { runScheduledChecks } from '../src/jobs/scheduler';
import { actor, app, bearer, letters, makeHerbarium } from './helpers';

type A = Awaited<ReturnType<typeof actor>>;
let H: string, tech: A, tech2: A, bot: A, dir: A, res: A, res2: A, stu: A, outsider: A;
let types: { id: string; levelOrder: number }[];
let room: string, B1: string, B2: string, B3: string; // B1 capacity 2, B2 capacity 1, B3 unlimited

const call = (m: 'get' | 'post' | 'patch' | 'put', u: string, t: string, b?: object) => {
  const r = request(app)[m](`/api/v1${u}`).set(bearer(t));
  return m === 'get' ? r : r.send(b ?? {});
};
const get = (u: string, t: string) => call('get', u, t);
const post = (u: string, t: string, b?: object) => call('post', u, t, b);
async function specimen(over: object = {}) {
  const r = await post('/specimens', tech.token, { herbariumId: H, commonName: 'Loan test', preservationMethod: 'Pressed', preservationDate: '2020-01-01', ...over });
  expect(r.status).toBe(201);
  return r.body.data as { id: string; accessionCode: string; version: number };
}
async function unit(code: string, typeLevel: number, parentId: string | null, capacity: number | null = null) {
  const r = await post('/storage/units', tech.token, { herbariumId: H, typeId: types.find((t) => t.levelOrder === typeLevel)!.id, parentId, code: `${code}${letters(3)}`, capacity });
  expect(r.status).toBe(201);
  return r.body.data.id as string;
}
const move = (sid: string, uid: string, t = tech.token) => post(`/specimens/${sid}/transfer`, t, { storageUnitId: uid });
const currentCount = async (sid: string) => Number((await db.selectFrom('specimen_locations').select((eb) => eb.fn.countAll<string>().as('n')).where('specimen_id', '=', sid).where('ended_at', 'is', null).executeTakeFirstOrThrow()).n);
const notes = async (t: string) => (await get('/notifications?pageSize=100', t)).body.data as { title: string; category: string; read: boolean; id: string }[];
async function approvedLoan(specs: string[], extra: object = {}) {
  const l = await post('/loans', res.token, { specimenIds: specs, purpose: 'Comparative morphology study', ...extra });
  expect(l.status).toBe(201);
  const a = await post(`/loans/${l.body.data.id}/approve`, dir.token, {});
  expect(a.status).toBe(200);
  return a.body.data as { id: string; dueOn: string };
}

beforeAll(async () => {
  H = await makeHerbarium();
  tech = await actor('technician', H); tech2 = await actor('technician', H); bot = await actor('botanist', H); dir = await actor('director', H);
  res = await actor('researcher', H); res2 = await actor('researcher', H); stu = await actor('student', H); outsider = await actor('technician');
  types = (await post('/storage/types/defaults', tech.token, { herbariumId: H })).body.data;
  room = await unit('R', 1, null);
  const cab = await unit('C', 2, room), shelf = await unit('S', 3, cab);
  B1 = await unit('B', 4, shelf, 2); B2 = await unit('B', 4, shelf, 1); B3 = await unit('B', 4, shelf, null);
});
afterAll(async () => { await pool.end(); });

describe('storage hierarchy', () => {
  it('builds the default Room > Cabinet > Shelf > Box hierarchy with ancestors and rejects bad structure', async () => {
    expect(types.map((t) => t.levelOrder)).toEqual([1, 2, 3, 4]);
    const u = await get(`/storage/units/${B1}`, tech.token);
    expect(u.body.data.ancestors.map((a: { type: string }) => a.type)).toEqual(['Room', 'Cabinet', 'Shelf']);
    expect((await post('/storage/units', tech.token, { herbariumId: H, typeId: types[3]!.id, parentId: B1, code: 'X1' })).status).toBe(422); // same level as parent
    expect((await post('/storage/units', tech.token, { herbariumId: H, typeId: types[0]!.id, parentId: null, code: 'dup' })).status).toBe(201);
    expect((await post('/storage/units', tech.token, { herbariumId: H, typeId: types[0]!.id, parentId: null, code: 'DUP' })).status).toBe(409);
    expect((await post('/storage/units', stu.token, { herbariumId: H, typeId: types[0]!.id, code: 'Z' })).status).toBe(403);
    expect((await post('/storage/units', outsider.token, { herbariumId: H, typeId: types[0]!.id, code: 'Z' })).status).toBe(403);
  });
});

describe('locating and transferring specimens', () => {
  it('reports unlocated specimens, records assignment and transfer history, and blocks no-op moves', async () => {
    const s = await specimen();
    const un = await get(`/storage/unlocated?herbariumId=${H}&pageSize=100`, tech.token);
    expect(un.body.data.some((x: { id: string }) => x.id === s.id)).toBe(true);
    expect((await move(s.id, B3)).status).toBe(204);
    expect((await get(`/storage/unlocated?herbariumId=${H}&pageSize=100`, tech.token)).body.data.some((x: { id: string }) => x.id === s.id)).toBe(false);
    expect((await move(s.id, B3)).status).toBe(422);
    expect((await move(s.id, B1)).status).toBe(204);
    const h = (await get(`/specimens/${s.id}/movements`, tech.token)).body.data;
    expect(h.map((m: { kind: string }) => m.kind)).toEqual(['transfer', 'assignment']);
    expect((await get(`/storage/units/${B1}/specimens`, tech.token)).body.data.some((x: { id: string }) => x.id === s.id)).toBe(true);
    expect((await move(s.id, B3, stu.token)).status).toBe(403);
    expect((await move(s.id, B3, outsider.token)).status).toBe(404);
  });
  it('enforces capacity, refuses lowering it below occupancy, and bulk moves are all-or-nothing', async () => {
    const cap = await unit('CAP', 4, (await get(`/storage/units/${B1}`, tech.token)).body.data.parentId, 1);
    const [a, b] = [await specimen(), await specimen()];
    expect((await move(a.id, cap)).status).toBe(204);
    expect((await move(b.id, cap)).status).toBe(422);
    expect((await call('patch', `/storage/units/${B3}`, tech.token, { capacity: 0 })).status).toBe(200); // B3 may be emptied of capacity only if occupancy allows
    const unlim = await unit('U', 4, (await get(`/storage/units/${B1}`, tech.token)).body.data.parentId, null);
    expect((await call('patch', `/storage/units/${cap}`, tech.token, { capacity: 0 })).status).toBe(422);
    await call('patch', `/storage/units/${B3}`, tech.token, { capacity: null });
    const [c, d] = [await specimen(), await specimen()];
    const full = await unit('FULL', 4, (await get(`/storage/units/${B1}`, tech.token)).body.data.parentId, 1);
    const bulk = await post('/storage/transfers', tech.token, { specimenIds: [c.id, d.id], storageUnitId: full });
    expect(bulk.status).toBe(422);
    expect(await currentCount(c.id)).toBe(0); expect(await currentCount(d.id)).toBe(0);
    expect((await post('/storage/transfers', tech.token, { specimenIds: [c.id, d.id], storageUnitId: unlim })).body.data.moved).toBe(2);
  });
  it('never exceeds capacity or creates two current locations under concurrency', async () => {
    const one = await unit('RACE', 4, (await get(`/storage/units/${B1}`, tech.token)).body.data.parentId, 1);
    const specs = await Promise.all(Array.from({ length: 5 }, () => specimen()));
    const results = await Promise.all(specs.map((s) => move(s.id, one)));
    expect(results.filter((r) => r.status === 204)).toHaveLength(1);
    expect(results.filter((r) => r.status === 422)).toHaveLength(4);
    const n = await db.selectFrom('specimen_locations').select((eb) => eb.fn.countAll<string>().as('n')).where('storage_unit_id', '=', one).where('ended_at', 'is', null).executeTakeFirstOrThrow();
    expect(Number(n.n)).toBe(1);
    const s = await specimen(); const parent = (await get(`/storage/units/${B1}`, tech.token)).body.data.parentId;
    const [x, y] = [await unit('PX', 4, parent), await unit('PY', 4, parent)];
    const both = await Promise.all([move(s.id, x), move(s.id, y)]);
    expect(both.every((r) => r.status === 204 || r.status === 422)).toBe(true);
    expect(await currentCount(s.id)).toBe(1);
  });
  it('is protected by the database: a second current location cannot be inserted', async () => {
    const s = await specimen(); await move(s.id, B3);
    await expect(db.insertInto('specimen_locations').values({ specimen_id: s.id, storage_unit_id: B3, assigned_by: null, ended_at: null }).execute()).rejects.toThrow(/one_current|duplicate/);
  });
  it('refuses units of another herbarium and supports missing then found', async () => {
    const H2 = await makeHerbarium(); const other = await actor('technician', H2);
    const t2 = (await post('/storage/types/defaults', other.token, { herbariumId: H2 })).body.data;
    const foreign = (await post('/storage/units', other.token, { herbariumId: H2, typeId: t2[0].id, code: 'F1' })).body.data.id;
    const s = await specimen();
    expect((await move(s.id, foreign)).status).toBe(404);
    await move(s.id, B3);
    expect((await post(`/specimens/${s.id}/missing`, tech.token, { note: 'Not on shelf during audit' })).status).toBe(204);
    expect((await get(`/specimens/${s.id}`, tech.token)).body.data.availability).toBe('missing');
    expect(await currentCount(s.id)).toBe(0);
    expect((await move(s.id, B3)).status).toBe(204);
    expect((await get(`/specimens/${s.id}`, tech.token)).body.data.availability).toBe('in_collection');
    expect((await get(`/specimens/${s.id}/movements`, tech.token)).body.data.map((m: { kind: string }) => m.kind)).toEqual(['found', 'missing', 'assignment']);
  });
  it('summarises inventory from real rows', async () => {
    const inv = (await get(`/storage/inventory?herbariumId=${H}`, tech.token)).body.data;
    expect(inv.activeSpecimens).toBeGreaterThan(0);
    expect(inv.located + inv.unlocated + inv.onLoan).toBe(inv.activeSpecimens);
    expect((await get(`/storage/inventory?herbariumId=${H}`, outsider.token)).status).toBe(403);
  });
});

describe('loans', () => {
  it('validates requests, notifies reviewers, and limits who sees a loan', async () => {
    const [a, b] = [await specimen(), await specimen()];
    const r = await post('/loans', res.token, { specimenIds: [a.id, b.id], purpose: 'Morphological comparison of leaves', borrowerInstitution: 'Partner University' });
    expect(r.status).toBe(201); expect(r.body.data).toMatchObject({ status: 'requested', borrowerInstitution: 'Partner University' });
    expect((await notes(dir.token)).some((n) => n.title === 'New loan request' && n.category === 'loan')).toBe(true);
    expect((await get(`/loans/${r.body.data.id}`, res2.token)).status).toBe(404);
    expect((await get('/loans?pageSize=100', res2.token)).body.data.some((l: { id: string }) => l.id === r.body.data.id)).toBe(false);
    expect((await get(`/loans/${r.body.data.id}`, dir.token)).status).toBe(200);
    expect((await get('/loans?pageSize=100', dir.token)).body.data.some((l: { id: string }) => l.id === r.body.data.id)).toBe(true);
    expect((await post('/loans', res.token, { specimenIds: [a.id], purpose: 'short' })).status).toBe(400);
    const many = await Promise.all(Array.from({ length: 11 }, () => specimen()));
    expect((await post('/loans', res.token, { specimenIds: many.map((m) => m.id), purpose: 'A very long list of specimens' })).status).toBe(422);
    expect((await post('/loans', outsider.token, { specimenIds: [a.id], purpose: 'Should not be able to see it' })).status).toBe(403);
    const arch = await specimen(); await post(`/specimens/${arch.id}/archive`, dir.token, { reason: 'test archive' });
    expect((await post('/loans', res.token, { specimenIds: [arch.id], purpose: 'Archived specimen request' })).status).toBe(422);
  });
  it('lets only reviewers decide, bounds the loan period, and prevents conflicting active loans', async () => {
    const s = await specimen();
    const l1 = (await post('/loans', res.token, { specimenIds: [s.id], purpose: 'First loan request here' })).body.data.id;
    const l2 = (await post('/loans', res2.token, { specimenIds: [s.id], purpose: 'Second loan request here' })).body.data.id;
    expect((await post(`/loans/${l1}/approve`, stu.token, {})).status).toBe(403);
    expect((await post(`/loans/${l1}/approve`, res.token, {})).status).toBe(403);
    const far = new Date(Date.now() + 200 * 86400000).toISOString().slice(0, 10);
    expect((await post(`/loans/${l1}/approve`, dir.token, { dueOn: far })).status).toBe(422);
    expect((await post(`/loans/${l1}/approve`, dir.token, { dueOn: '2020-01-01' })).status).toBe(400);
    expect((await post(`/loans/${l1}/approve`, dir.token, { comment: 'ok' })).status).toBe(200);
    expect((await post(`/loans/${l2}/approve`, dir.token, {})).status).toBe(409);
    expect((await get(`/loans/${l2}`, dir.token)).body.data.status).toBe('requested');
    const rej = await post(`/loans/${l2}/reject`, dir.token, {});
    expect(rej.status).toBe(400);
    const rj = await post(`/loans/${l2}/reject`, dir.token, { comment: 'Specimen reserved for another study' });
    expect(rj.body.data.status).toBe('rejected');
    expect((await notes(res2.token)).some((n) => n.title === 'Loan request rejected')).toBe(true);
    await expect(db.insertInto('loan_items').values({ loan_id: l2, specimen_id: s.id, active: true, origin_unit_id: null, condition_out: null, condition_in: null, return_notes: null }).execute()).rejects.toThrow(/loan_items_one_active|duplicate/);
  });
  it('dispatches: marks on loan, closes the location, and freezes risky operations', async () => {
    const s = await specimen({ physicalCondition: 'good' }); await move(s.id, B3);
    const loan = await approvedLoan([s.id]);
    expect((await post(`/loans/${loan.id}/dispatch`, res.token, {})).status).toBe(403);
    expect((await post(`/loans/${loan.id}/dispatch`, tech.token, {})).body.data).toMatchObject({ status: 'dispatched' });
    const d = (await get(`/specimens/${s.id}`, tech.token)).body.data;
    expect(d.availability).toBe('on_loan');
    expect(await currentCount(s.id)).toBe(0);
    expect((await post(`/loans/${loan.id}/dispatch`, tech.token, {})).status).toBe(422);
    expect((await post(`/specimens/${s.id}/archive`, dir.token, { reason: 'must be refused' })).status).toBe(422);
    expect((await move(s.id, B3)).status).toBe(422);
    expect((await post(`/specimens/${s.id}/missing`, tech.token, { note: 'cannot be missing while out' })).status).toBe(422);
    expect((await post('/loans', res2.token, { specimenIds: [s.id], purpose: 'Specimen already out on loan' })).status).toBe(422);
    expect((await post(`/loans/${loan.id}/cancel`, res.token)).status).toBe(422);
  });
  it('records returns with condition, restores the shelf location, and alerts conservators about deterioration', async () => {
    const [a, b] = [await specimen({ physicalCondition: 'good' }), await specimen({ physicalCondition: 'good' })];
    await move(a.id, B3); await move(b.id, B3);
    const loan = await approvedLoan([a.id, b.id]);
    await post(`/loans/${loan.id}/dispatch`, tech.token, {});
    expect((await post(`/loans/${loan.id}/return`, tech.token, { items: [{ specimenId: (await specimen()).id, condition: 'good' }] })).status).toBe(422);
    const part = await post(`/loans/${loan.id}/return`, tech.token, { items: [{ specimenId: a.id, condition: 'good' }] });
    expect(part.body.data.status).toBe('dispatched');
    expect(await currentCount(a.id)).toBe(1);
    const fin = await post(`/loans/${loan.id}/return`, tech.token, { items: [{ specimenId: b.id, condition: 'poor', notes: 'Fragment detached' }] });
    expect(fin.body.data.status).toBe('returned');
    const sb = (await get(`/specimens/${b.id}`, tech.token)).body.data;
    expect(sb).toMatchObject({ availability: 'in_collection' }); expect(sb.preservation.physicalCondition).toBe('poor');
    expect(await currentCount(b.id)).toBe(1);
    const cons = (await get(`/specimens/${b.id}/conservation`, tech.token)).body.data;
    expect(cons[0]).toMatchObject({ kind: 'inspection', condition: 'poor' });
    expect((await notes(tech2.token)).some((n) => n.title === 'Specimen returned in worse condition')).toBe(true);
    expect((await notes(res.token)).some((n) => n.title === 'Loan closed')).toBe(true);
    expect((await post(`/loans/${loan.id}/return`, tech.token, { items: [{ specimenId: b.id, condition: 'good' }] })).status).toBe(422);
  });
  it('derives overdue status, notifies once per day, and lets requesters cancel only before dispatch', async () => {
    const s = await specimen(); const loan = await approvedLoan([s.id]);
    await post(`/loans/${loan.id}/dispatch`, tech.token, {});
    await db.updateTable('loans').set({ due_on: new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10) }).where('id', '=', loan.id).execute();
    expect((await get(`/loans/${loan.id}`, dir.token)).body.data.overdue).toBe(true);
    expect((await get('/loans?overdue=true&pageSize=100', dir.token)).body.data.some((l: { id: string }) => l.id === loan.id)).toBe(true);
    const first = await runScheduledChecks();
    expect(first.overdueNotified).toBeGreaterThanOrEqual(2);
    expect((await notes(res.token)).filter((n) => n.title === 'Loan overdue')).toHaveLength(1);
    expect((await runScheduledChecks()).overdueNotified).toBe(0);
    expect((await notes(res.token)).filter((n) => n.title === 'Loan overdue')).toHaveLength(1);

    const c = await specimen(); const rq = await post('/loans', res.token, { specimenIds: [c.id], purpose: 'Will be cancelled soon' });
    expect((await post(`/loans/${rq.body.data.id}/cancel`, res2.token)).status).toBe(404);
    expect((await post(`/loans/${rq.body.data.id}/cancel`, res.token)).body.data.status).toBe('cancelled');
    expect((await post('/loans', res2.token, { specimenIds: [c.id], purpose: 'Now available again' })).status).toBe(201);
  });
});

describe('conservation', () => {
  it('tracks damage and conditions, drives rule-based alerts, and scopes them to the herbarium', async () => {
    const s = await specimen();
    expect((await post('/conservation/records', tech.token, { specimenId: s.id, kind: 'inspection' })).status).toBe(400);
    expect((await post('/conservation/records', stu.token, { specimenId: s.id, kind: 'damage_report', description: 'x' })).status).toBe(403);
    expect((await post('/conservation/records', outsider.token, { specimenId: s.id, kind: 'damage_report', description: 'Insect holes' })).status).toBe(404);
    const dmg = await post('/conservation/records', tech.token, { specimenId: s.id, kind: 'damage_report', damageCategory: 'insects', description: 'Insect damage on leaves' });
    expect(dmg.status).toBe(201);
    const al = async (type: string, t = tech.token) => (await get(`/conservation/alerts?type=${type}&pageSize=100`, t)).body.data.map((a: { specimenId: string }) => a.specimenId);
    expect(await al('unresolved_damage')).toContain(s.id);
    expect((await post(`/conservation/records/${dmg.body.data.id}/resolve`, tech.token)).body.data.resolved).toBe(true);
    expect(await al('unresolved_damage')).not.toContain(s.id);
    expect((await post(`/conservation/records/${dmg.body.data.id}/resolve`, tech.token)).status).toBe(422);
    expect(await al('missing_preservation_info')).not.toContain(s.id);
    const noPres = await specimen({ preservationMethod: undefined, preservationDate: undefined }); // created with helper defaults overridden below
    await db.updateTable('specimens').set({ preservation_method: null }).where('id', '=', noPres.id).execute();
    expect(await al('missing_preservation_info')).toContain(noPres.id);
    const crit = await post('/conservation/records', tech.token, { specimenId: s.id, kind: 'inspection', condition: 'critical', recommendations: 'Remount urgently', nextInspectionDue: '2020-01-01' });
    expect(crit.status).toBe(201);
    const d = (await get(`/specimens/${s.id}`, tech.token)).body.data;
    expect(d.preservation.physicalCondition).toBe('critical'); expect(d.version).toBeGreaterThan(s.version);
    expect(await al('critical_condition')).toContain(s.id);
    expect(await al('overdue_conservation')).toContain(s.id);
    expect((await notes(tech2.token)).some((n) => n.title === 'Specimen in critical condition')).toBe(true);
    expect((await get('/conservation/alerts', outsider.token)).body.data).toEqual([]);
    expect((await get('/conservation/alerts?type=bogus', tech.token)).status).toBe(400);
  });
});

describe('notifications and scheduled checks', () => {
  it('are private to the user, support read state and category preferences', async () => {
    const before = (await get('/notifications/unread-count', dir.token)).body.data.count;
    const s = await specimen();
    await post('/loans', res.token, { specimenIds: [s.id], purpose: 'Notification count check' });
    const after = (await get('/notifications/unread-count', dir.token)).body.data.count;
    expect(after).toBe(before + 1);
    const mine = await notes(dir.token); const first = mine.find((n) => !n.read)!;
    expect((await post(`/notifications/${first.id}/read`, res.token)).status).toBe(404);
    expect((await post(`/notifications/${first.id}/read`, dir.token)).status).toBe(204);
    expect((await get('/notifications/unread-count', dir.token)).body.data.count).toBe(after - 1);
    const off = await call('put', '/notifications/preferences', dir.token, { preferences: [{ category: 'loan', enabled: false }] });
    expect(off.body.data.find((p: { category: string }) => p.category === 'loan').enabled).toBe(false);
    const s2 = await specimen();
    await post('/loans', res.token, { specimenIds: [s2.id], purpose: 'Muted category check' });
    expect((await get('/notifications/unread-count', dir.token)).body.data.count).toBe(after - 1);
    expect((await post('/notifications/read-all', dir.token)).body.data.updated).toBeGreaterThanOrEqual(0);
    expect((await get('/notifications/unread-count', dir.token)).body.data.count).toBe(0);
    expect((await request(app).get('/api/v1/notifications')).status).toBe(401);
  });
  it('raises one inspection-due summary per herbarium per week', async () => {
    await specimen(); // never inspected
    await runScheduledChecks(); // may already have fired earlier this week in this file; dedupe makes that safe
    expect((await notes(tech.token)).filter((n) => n.title === 'Specimens need inspection')).toHaveLength(1);
    expect((await runScheduledChecks()).inspectionSummaries).toBe(0);
  });
  it('sends identification events to the right people', async () => {
    const tag = letters(5);
    const fam = (await post('/taxa', bot.token, { rank: 'family', scientificName: `Nt${tag}aceae` })).body.data.id;
    const gen = (await post('/taxa', bot.token, { rank: 'genus', scientificName: `Nt${tag}`, parentId: fam })).body.data.id;
    const sp = (await post('/taxa', bot.token, { rank: 'species', scientificName: `Nt${tag} alba`, parentId: gen })).body.data.id;
    const s = await specimen();
    const p = await post(`/specimens/${s.id}/identifications`, tech.token, { taxonId: sp });
    expect((await notes(bot.token)).some((n) => n.title === 'Identification awaiting review')).toBe(true);
    await post(`/identifications/${p.body.data.id}/approve`, bot.token, {});
    expect((await notes(tech.token)).some((n) => n.title === 'Identification approved')).toBe(true);
  });
});
