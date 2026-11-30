import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { db, pool } from '../src/database/db';
import { actor, app, bearer, letters, makeHerbarium } from './helpers';

type A = Awaited<ReturnType<typeof actor>>;
let H: string, tech: A, owner: A, res2: A, res3: A, stu: A, bot: A, dir: A, admin: A, noH: A;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF');

const call = (m: 'get' | 'post' | 'patch' | 'put' | 'delete', u: string, t: string, b?: object) => { const r = request(app)[m](`/api/v1${u}`).set(bearer(t)); return m === 'get' || m === 'delete' ? r : r.send(b ?? {}); };
const get = (u: string, t: string) => call('get', u, t);
const post = (u: string, t: string, b?: object) => call('post', u, t, b);
const patch = (u: string, t: string, b: object) => call('patch', u, t, b);
const P = '/research/projects';

async function specimen(over: object = {}) {
  const r = await post('/specimens', tech.token, { herbariumId: H, commonName: 'Research test', collection: { latitude: 36.1, longitude: 5.4, region: 'Setif' }, ...over });
  expect(r.status).toBe(201); return r.body.data as { id: string; accessionCode: string; version: number };
}
async function project(over: object = {}, t = owner.token) {
  const r = await post(P, t, { title: `Project ${letters(8)}`, description: 'Study', ...over });
  expect(r.status).toBe(201); return r.body.data as { id: string; version: number };
}
/** invite + accept */
async function join(pid: string, who: A, role: 'lead' | 'contributor' | 'viewer', ownerTok = owner.token) {
  expect((await post(`${P}/${pid}/members`, ownerTok, { userId: who.id, role })).status).toBe(201);
  expect((await post(`${P}/${pid}/invitation/accept`, who.token)).status).toBe(204);
}
const upload = (u: string, t: string, buf: Buffer, name: string, fields: Record<string, string> = {}) => {
  let r = request(app).post(`/api/v1${u}`).set(bearer(t));
  for (const [k, v] of Object.entries(fields)) r = r.field(k, v);
  return r.attach('file', buf, { filename: name });
};
const notes = async (t: string) => (await get('/notifications?pageSize=100', t)).body.data as { title: string }[];

beforeAll(async () => {
  H = await makeHerbarium();
  tech = await actor('technician', H); owner = await actor('researcher', H); res2 = await actor('researcher', H); res3 = await actor('researcher', H);
  stu = await actor('student', H); bot = await actor('botanist', H); dir = await actor('director', H);
  admin = await actor('system_admin'); noH = await actor('researcher');
});
afterAll(async () => { await pool.end(); });

describe('projects and visibility', () => {
  it('creates a project with the creator as owner, validates input, and restricts creation by permission', async () => {
    const p = await post(P, owner.token, { title: `Flora ${letters(6)}`, description: 'd', startDate: '2025-01-01', expectedEndDate: '2026-01-01' });
    expect(p.status).toBe(201);
    expect(p.body.data).toMatchObject({ status: 'planning', visibility: 'private', myMembership: { role: 'owner', status: 'active' }, canAdminister: true });
    expect(p.body.data.progress.percent).toBeNull();
    expect((await post(P, owner.token, { title: 'abc' })).status).toBe(400);
    expect((await post(P, owner.token, { title: 'Valid title here', startDate: '2025-05-01', expectedEndDate: '2025-01-01' })).status).toBe(400);
    expect((await post(P, stu.token, { title: 'Student project attempt' })).status).toBe(403);
    expect((await post(P, owner.token, { title: 'Valid title here', ownerId: res2.id })).status).toBe(400); // no mass assignment
  });
  it('hides private projects entirely; internal ones expose only a summary; administrators see summaries but never contents', async () => {
    const priv = await project(); const internal = await project({ visibility: 'internal' });
    expect((await get(`${P}/${priv.id}`, res3.token)).status).toBe(404);
    expect((await get(`${P}?pageSize=100`, res3.token)).body.data.some((x: { id: string }) => x.id === priv.id)).toBe(false);
    const s = await get(`${P}/${internal.id}`, res3.token);
    expect(s.status).toBe(200); expect(s.body.data.counts).toBeNull(); expect(s.body.data.myMembership).toBeNull();
    for (const sub of ['members', 'notes', 'files', 'milestones', 'specimens', 'publications', 'activity']) expect((await get(`${P}/${internal.id}/${sub}`, res3.token)).status).toBe(403);
    expect((await get(`${P}/${priv.id}`, admin.token)).status).toBe(200);
    expect((await get(`${P}/${priv.id}/members`, admin.token)).status).toBe(200);
    for (const sub of ['notes', 'files', 'specimens']) expect((await get(`${P}/${priv.id}/${sub}`, admin.token)).status).toBe(403);
    expect((await get(`${P}/${priv.id}`, noH.token)).status).toBe(404);
  });
  it('uses optimistic locking, role-limited edits, and records completion', async () => {
    const p = await project(); await join(p.id, res2, 'contributor'); await join(p.id, res3, 'lead');
    expect((await patch(`${P}/${p.id}`, res2.token, { version: p.version, title: 'Contributor edit attempt' })).status).toBe(403);
    expect((await patch(`${P}/${p.id}`, res3.token, { version: p.version, visibility: 'internal' })).status).toBe(403);
    const ok = await patch(`${P}/${p.id}`, res3.token, { version: p.version, status: 'completed' });
    expect(ok.status).toBe(200); expect(ok.body.data.actualEndDate).toBeTruthy();
    expect((await patch(`${P}/${p.id}`, owner.token, { version: p.version, title: 'Stale edit attempt' })).status).toBe(409);
    expect((await patch(`${P}/${p.id}`, owner.token, { version: ok.body.data.version, status: 'active' })).body.data.actualEndDate).toBeNull();
  });
  it('archives read-only, restores, and limits who may do it', async () => {
    const p = await project(); await join(p.id, res2, 'contributor');
    expect((await post(`${P}/${p.id}/archive`, res2.token)).status).toBe(403);
    expect((await post(`${P}/${p.id}/archive`, owner.token)).body.data.status).toBe('archived');
    expect((await post(`${P}/${p.id}/notes`, owner.token, { body: 'cannot write' })).status).toBe(422);
    expect((await get(`${P}?pageSize=100`, owner.token)).body.data.some((x: { id: string }) => x.id === p.id)).toBe(false);
    expect((await get(`${P}?status=archived&pageSize=100`, owner.token)).body.data.some((x: { id: string }) => x.id === p.id)).toBe(true);
    expect((await post(`${P}/${p.id}/restore`, admin.token)).body.data.status).toBe('planning');
  });
  it('searches people by name only and only for project creators', async () => {
    const r = await get(`${P}/people?q=Test researcher`, owner.token);
    expect(r.status).toBe(200); expect(JSON.stringify(r.body)).not.toContain('@');
    expect((await get(`${P}/people?q=ab`, owner.token)).status).toBe(400);
    expect((await get(`${P}/people?q=Test researcher`, stu.token)).status).toBe(403);
  });
});

describe('membership', () => {
  it('runs the invitation workflow with notifications and role control', async () => {
    const p = await project();
    expect((await post(`${P}/${p.id}/members`, res2.token, { userId: res3.id, role: 'viewer' })).status).toBe(404); // not even visible
    const inv = await post(`${P}/${p.id}/members`, owner.token, { userId: res2.id, role: 'contributor', responsibilities: 'Leaf measurements' });
    expect(inv.status).toBe(201);
    expect((await notes(res2.token)).some((n) => n.title === 'Research project invitation')).toBe(true);
    expect((await get(`${P}/${p.id}`, res2.token)).body.data.myMembership).toEqual({ role: 'contributor', status: 'invited' });
    expect((await get(`${P}/${p.id}/notes`, res2.token)).status).toBe(403); // invited is not yet a member
    expect((await post(`${P}/${p.id}/members`, owner.token, { userId: res2.id, role: 'viewer' })).status).toBe(409);
    expect((await post(`${P}/${p.id}/members`, owner.token, { userId: res3.id, role: 'owner' })).status).toBe(400);
    expect((await post(`${P}/${p.id}/invitation/accept`, res2.token)).status).toBe(204);
    expect((await notes(owner.token)).some((n) => n.title === 'Invitation accepted')).toBe(true);
    expect((await post(`${P}/${p.id}/invitation/accept`, res2.token)).status).toBe(404);
    expect((await post(`${P}/${p.id}/members`, res2.token, { userId: res3.id, role: 'viewer' })).status).toBe(403); // contributors cannot invite
    expect((await patch(`${P}/${p.id}/members/${res2.id}`, owner.token, { role: 'viewer' })).status).toBe(200);
    expect((await patch(`${P}/${p.id}/members/${owner.id}`, owner.token, { role: 'viewer' })).status).toBe(422);
    expect((await call('delete', `${P}/${p.id}/members/${owner.id}`, owner.token)).status).toBe(422);
    expect((await call('delete', `${P}/${p.id}/members/${res2.id}`, owner.token)).status).toBe(204);
    expect((await get(`${P}/${p.id}`, res2.token)).status).toBe(404); // removed members lose all access
    const ghost = await post(`${P}/${p.id}/members`, owner.token, { userId: '00000000-0000-4000-8000-000000000000', role: 'viewer' });
    expect(ghost.status).toBe(404);
  });
  it('declined invitations can be re-issued; members can leave; one owner is enforced by the database', async () => {
    const p = await project();
    await post(`${P}/${p.id}/members`, owner.token, { userId: res2.id, role: 'viewer' });
    expect((await post(`${P}/${p.id}/invitation/decline`, res2.token)).status).toBe(204);
    expect((await get(`${P}/${p.id}`, res2.token)).status).toBe(404);
    await join(p.id, res2, 'viewer');
    expect((await call('delete', `${P}/${p.id}/members/${res2.id}`, res2.token)).status).toBe(204);
    await expect(db.insertInto('project_members').values({ project_id: p.id, user_id: res3.id, project_role: 'owner', status: 'active', responsibilities: null, invited_by: null, message: null, responded_at: null }).execute()).rejects.toThrow(/project_one_owner|duplicate/);
  });
  it('supports join requests that the owner approves or rejects', async () => {
    const p = await project({ visibility: 'internal' });
    expect((await post(`${P}/${p.id}/join-request`, res2.token, { message: 'I study this genus' })).status).toBe(204);
    expect((await post(`${P}/${p.id}/join-request`, res2.token, {})).status).toBe(409);
    expect((await notes(owner.token)).some((n) => n.title === 'Request to join your project')).toBe(true);
    expect((await post(`${P}/${p.id}/members/${res2.id}/approve`, res3.token, {})).status).toBe(403);
    const ap = await post(`${P}/${p.id}/members/${res2.id}/approve`, owner.token, { role: 'viewer' });
    expect(ap.body.data.find((m: { userId: string }) => m.userId === res2.id)).toMatchObject({ role: 'viewer', status: 'active' });
    expect((await post(`${P}/${p.id}/notes`, res2.token, { body: 'viewer cannot write' })).status).toBe(403);
    await post(`${P}/${p.id}/join-request`, res3.token, {});
    expect((await post(`${P}/${p.id}/members/${res3.id}/reject`, owner.token)).status).toBe(200);
    expect((await get(`${P}/${p.id}`, res3.token)).body.data.myMembership).toBeNull() ;
    const priv = await project();
    expect((await post(`${P}/${priv.id}/join-request`, res3.token, {})).status).toBe(404);
  });
});

describe('project content', () => {
  it('links specimens without widening access, and protects what a member cannot see', async () => {
    const p = await project(); await join(p.id, res2, 'contributor'); await join(p.id, res3, 'viewer'); await join(p.id, noH, 'contributor');
    const s = await specimen(); const H2 = await makeHerbarium(); const t2 = await actor('technician', H2);
    const foreign = (await post('/specimens', t2.token, { herbariumId: H2 })).body.data;
    expect((await post(`${P}/${p.id}/specimens`, res2.token, { specimenId: s.id, note: 'Type material' })).status).toBe(201);
    expect((await post(`${P}/${p.id}/specimens`, res2.token, { specimenId: s.id })).status).toBe(409);
    expect((await post(`${P}/${p.id}/specimens`, res3.token, { specimenId: s.id })).status).toBe(403);
    expect((await post(`${P}/${p.id}/specimens`, res2.token, { specimenId: foreign.id })).status).toBe(404);
    expect((await post(`${P}/${p.id}/specimens`, noH.token, { specimenId: s.id })).status).toBe(404);
    const mine = (await get(`${P}/${p.id}/specimens`, res2.token)).body.data[0];
    expect(mine).toMatchObject({ accessionCode: s.accessionCode, restricted: false });
    const theirs = (await get(`${P}/${p.id}/specimens`, noH.token)).body.data[0];
    expect(theirs).toMatchObject({ accessionCode: null, commonName: null, restricted: true });
    expect((await get(`/specimens/${s.id}`, noH.token)).status).toBe(404);
    const arch = await specimen(); await post(`/specimens/${arch.id}/archive`, dir.token, { reason: 'test archive' });
    expect((await post(`${P}/${p.id}/specimens`, res2.token, { specimenId: arch.id })).status).toBe(422);
  });
  it('tracks milestones (progress, overdue, notifications) and personal notes', async () => {
    const p = await project(); await join(p.id, res2, 'contributor'); await join(p.id, res3, 'lead');
    expect((await post(`${P}/${p.id}/milestones`, res2.token, { title: 'Collect data' })).status).toBe(403);
    await post(`${P}/${p.id}/milestones`, res3.token, { title: 'Collect data', dueOn: '2020-01-01' });
    const list = (await post(`${P}/${p.id}/milestones`, res3.token, { title: 'Write paper' })).body.data;
    expect(list.find((m: { title: string }) => m.title === 'Collect data').overdue).toBe(true);
    const done = await patch(`${P}/${p.id}/milestones/${list[0].id}`, res3.token, { completed: true });
    expect(done.status).toBe(200);
    expect((await get(`${P}/${p.id}`, owner.token)).body.data.progress).toMatchObject({ milestonesTotal: 2, milestonesDone: 1, percent: 50 });
    expect((await notes(res2.token)).some((n) => n.title === 'Project milestone completed')).toBe(true);
    const n1 = (await post(`${P}/${p.id}/notes`, res2.token, { body: 'Measured 12 leaves' })).body.data[0];
    expect((await patch(`${P}/${p.id}/notes/${n1.id}`, res2.token, { body: 'Measured 14 leaves' })).body.data[0].body).toBe('Measured 14 leaves');
    expect((await patch(`${P}/${p.id}/notes/${n1.id}`, res3.token, { body: 'Hijack' })).status).toBe(404);
  });
  it('controls documents by membership and document access level, and validates content', async () => {
    const p = await project(); await join(p.id, res2, 'contributor'); await join(p.id, res3, 'viewer');
    const shared = await upload(`${P}/${p.id}/files`, res2.token, PDF, 'protocol.pdf', { category: 'protocol' });
    expect(shared.status).toBe(201);
    const leads = await upload(`${P}/${p.id}/files`, res2.token, Buffer.from('a,b\n1,2\n'), 'raw.csv', { access: 'leads' });
    expect(leads.status).toBe(201); expect(leads.body.data.mimeType).toBe('text/csv');
    expect((await upload(`${P}/${p.id}/files`, res3.token, PDF, 'x.pdf')).status).toBe(403);
    expect((await upload(`${P}/${p.id}/files`, res2.token, Buffer.from([0x4d, 0x5a, 0x90, 0, 3, 0]), 'tool.exe')).status).toBe(415);
    expect((await upload(`${P}/${p.id}/files`, res2.token, Buffer.from([0x68, 0x69, 0, 0x6a]), 'binary.txt')).status).toBe(415);
    expect((await upload(`${P}/${p.id}/files`, res2.token, Buffer.concat([PDF, Buffer.from('vbaProject.bin')]), 'macro.pdf')).status).toBe(415);
    const dl = (u: string, t: string) => get(u.replace('/api/v1', ''), t);
    expect((await dl(shared.body.data.url, res3.token)).status).toBe(200);
    expect((await dl(shared.body.data.url, res3.token)).headers['content-disposition']).toMatch(/^attachment/);
    expect((await dl(leads.body.data.url, res3.token)).status).toBe(404); // viewer: members-level only
    expect((await dl(leads.body.data.url, res2.token)).status).toBe(404); // contributor cannot read leads-only, even their own
    expect((await dl(leads.body.data.url, owner.token)).status).toBe(200);
    expect((await dl(shared.body.data.url, admin.token)).status).toBe(404);
    expect((await dl(shared.body.data.url, noH.token)).status).toBe(404);
    expect((await request(app).get(shared.body.data.url)).status).toBe(401);
    expect((await get(`${P}/${p.id}/files`, res3.token)).body.data).toHaveLength(1);
    expect((await get(`${P}/${p.id}/files`, owner.token)).body.data).toHaveLength(2);
  });
  it('manages publications with DOI validation', async () => {
    const p = await project(); await join(p.id, res2, 'contributor'); await join(p.id, res3, 'viewer');
    const pub = { title: 'Leaf variation in a steppe shrub', authors: 'A. Author; B. Author', year: 2025, doi: '10.1234/example.2025.1' };
    expect((await post(`${P}/${p.id}/publications`, res2.token, pub)).status).toBe(201);
    expect((await post(`${P}/${p.id}/publications`, res2.token, pub)).status).toBe(409);
    expect((await post(`${P}/${p.id}/publications`, res2.token, { ...pub, doi: 'not-a-doi' })).status).toBe(400);
    expect((await post(`${P}/${p.id}/publications`, res3.token, { ...pub, doi: null })).status).toBe(403);
    const id = (await get(`${P}/${p.id}/publications`, owner.token)).body.data[0].id;
    expect((await patch(`${P}/${p.id}/publications/${id}`, res2.token, { venue: 'J. Botany' })).status).toBe(403);
    expect((await patch(`${P}/${p.id}/publications/${id}`, owner.token, { venue: 'J. Botany' })).body.data[0].venue).toBe('J. Botany');
  });
});

describe('observations', () => {
  it('requires a project for students, enforces roles, and validates references', async () => {
    const p = await project(); const s = await specimen(); await join(p.id, stu, 'contributor'); await join(p.id, res3, 'viewer');
    const body = { specimenId: s.id, categoryCode: 'morphological', description: 'Leaves ovate, 4 cm long' };
    expect((await post('/observations', stu.token, body)).status).toBe(403);
    expect((await post('/observations', stu.token, { ...body, projectId: p.id })).status).toBe(422); // specimen not yet in project
    await post(`${P}/${p.id}/specimens`, owner.token, { specimenId: s.id });
    expect((await post('/observations', stu.token, { ...body, projectId: p.id })).status).toBe(201);
    expect((await post('/observations', res3.token, { ...body, projectId: p.id })).status).toBe(403); // viewer
    expect((await post('/observations', noH.token, { ...body, projectId: p.id })).status).toBe(404);
    expect((await post('/observations', owner.token, { ...body, categoryCode: 'nonsense' })).status).toBe(404);
    expect((await post('/observations', owner.token, { ...body, observedOn: '2999-01-01' })).status).toBe(422);
    expect((await post('/observations', owner.token, { ...body, authorId: res2.id })).status).toBe(400);
    expect((await post('/observations', owner.token, body)).status).toBe(201); // standalone by a researcher
  });
  it('keeps project observations private to members while standalone ones follow herbarium access', async () => {
    const p = await project(); const s = await specimen(); await post(`${P}/${p.id}/specimens`, owner.token, { specimenId: s.id });
    const inP = (await post('/observations', owner.token, { specimenId: s.id, projectId: p.id, categoryCode: 'ecological', description: 'Grows on north-facing slopes' })).body.data;
    const solo = (await post('/observations', owner.token, { specimenId: s.id, categoryCode: 'phenological', description: 'Flowering in April' })).body.data;
    expect((await get(`/observations/${inP.id}`, res3.token)).status).toBe(404);
    expect((await get(`/observations/${inP.id}`, bot.token)).status).toBe(404);
    expect((await get(`/observations?specimenId=${s.id}`, res3.token)).body.data.map((o: { id: string }) => o.id)).toEqual([solo.id]);
    expect((await get(`/observations/${solo.id}`, res3.token)).status).toBe(200);
    expect((await get(`/observations/${solo.id}`, noH.token)).status).toBe(404);
    expect((await get(`/observations?projectId=${p.id}`, owner.token)).body.data).toHaveLength(1);
  });
  it('supports review, comments, versioned edits with immutable history, and attachments', async () => {
    const p = await project(); const s = await specimen(); await post(`${P}/${p.id}/specimens`, owner.token, { specimenId: s.id });
    await join(p.id, bot, 'contributor'); await join(p.id, res2, 'contributor');
    const o = (await post('/observations', res2.token, { specimenId: s.id, projectId: p.id, categoryCode: 'taxonomic', description: 'Calyx teeth unequal' })).body.data;
    expect((await post(`/observations/${o.id}/review`, owner.token, { decision: 'verified' })).status).toBe(403); // researchers cannot review
    expect((await post(`/observations/${o.id}/review`, bot.token, { decision: 'rejected' })).status).toBe(400); // comment required
    const nr = await post(`/observations/${o.id}/review`, bot.token, { decision: 'needs_revision', comment: 'Measure the calyx teeth' });
    expect(nr.body.data.verificationStatus).toBe('needs_revision');
    expect((await notes(res2.token)).some((n) => n.title === 'Observation needs revision')).toBe(true);
    expect((await patch(`/observations/${o.id}`, bot.token, { version: 1, description: 'Not my observation' })).status).toBe(403);
    const ed = await patch(`/observations/${o.id}`, res2.token, { version: 1, description: 'Calyx teeth unequal, 2-4 mm', interpretation: 'Consistent with section X' });
    expect(ed.status).toBe(200); expect(ed.body.data).toMatchObject({ verificationStatus: 'unverified', version: 2 });
    expect((await patch(`/observations/${o.id}`, res2.token, { version: 1, description: 'Stale edit text' })).status).toBe(409);
    const h = (await get(`/observations/${o.id}/history`, res2.token)).body.data;
    expect(h).toHaveLength(1); expect(h[0].snapshot.description).toBe('Calyx teeth unequal');
    await expect(db.updateTable('observation_revisions').set({ version: 9 }).where('observation_id', '=', o.id).execute()).rejects.toThrow(/append-only/);
    expect((await post(`/observations/${o.id}/comments`, owner.token, { body: 'Please add a photo' })).body.data.comments).toHaveLength(1);
    expect((await post(`/observations/${o.id}/comments`, res3.token, { body: 'I should not see this' })).status).toBe(404);
    const att = await upload(`/observations/${o.id}/files`, res2.token, PNG, 'calyx.png', { caption: 'Calyx' });
    expect(att.status).toBe(201);
    const url = att.body.data.files[0].url.replace('/api/v1', '');
    expect((await get(url, owner.token)).status).toBe(200);
    expect((await get(url, res3.token)).status).toBe(404);
    expect((await upload(`/observations/${o.id}/files`, owner.token, PNG, 'x.png')).status).toBe(403);
    expect((await post(`/observations/${o.id}/review`, res2.token, { decision: 'verified' })).status).toBe(403);
    expect((await post(`/observations/${o.id}/review`, bot.token, { decision: 'verified' })).body.data.verificationStatus).toBe('verified');
    expect((await patch(`/observations/${o.id}`, res2.token, { version: 2, description: 'Edit after verification' })).status).toBe(422);
    expect((await post(`/observations/${o.id}/review`, bot.token, { decision: 'verified' })).status).toBe(422);
  });
  it('forbids self-review and lets administrators add categories', async () => {
    const s = await specimen();
    const mine = (await post('/observations', bot.token, { specimenId: s.id, categoryCode: 'geographical', description: 'Range edge population' })).body.data;
    expect((await post(`/observations/${mine.id}/review`, bot.token, { decision: 'verified' })).status).toBe(403);
    expect((await post('/observations/categories', owner.token, { code: 'chemical', name: 'Chemical' })).status).toBe(403);
    const code = `cat_${letters(5)}`;
    expect((await post('/observations/categories', admin.token, { code, name: 'Added' })).status).toBe(201);
    expect((await post('/observations/categories', admin.token, { code, name: 'Again' })).status).toBe(409);
    expect((await get('/observations/categories', stu.token)).body.data.some((c: { code: string }) => c.code === code)).toBe(true);
  });
});

describe('exports and activity', () => {
  it('exports datasets only for leads with export rights, honouring coordinate protection and CSV safety', async () => {
    const p = await project(); await join(p.id, res2, 'contributor'); await join(p.id, res3, 'lead');
    const open = await specimen(); const hidden = await specimen();
    await patch(`/specimens/${hidden.id}`, bot.token, { version: hidden.version, restrictedCoordinates: true });
    for (const s of [open, hidden]) await post(`${P}/${p.id}/specimens`, owner.token, { specimenId: s.id });
    await post('/observations', owner.token, { specimenId: open.id, projectId: p.id, categoryCode: 'other', description: '=SUM(1+1) injected formula' });
    expect((await get(`${P}/${p.id}/export.csv?type=specimens`, res2.token)).status).toBe(403);
    expect((await get(`${P}/${p.id}/export.csv?type=specimens`, admin.token)).status).toBe(403); // administrators never get project data
    const csv = (await get(`${P}/${p.id}/export.csv?type=specimens`, owner.token)).text;
    const row = (a: string) => csv.split('\r\n').find((l) => l.includes(a))!;
    expect(row(open.accessionCode)).toContain('36.1,5.4,exact');
    expect(row(hidden.accessionCode)).not.toContain('36.1');
    const obs = (await get(`${P}/${p.id}/export.csv?type=observations`, owner.token)).text;
    expect(obs).toContain("'=SUM(1+1)");
    expect((await get(`${P}/${p.id}/export.csv?type=other`, owner.token)).status).toBe(400);
    const audit = await db.selectFrom('audit_logs').select('id').where('action', '=', 'project.dataset_exported').where('entity_id', '=', p.id).executeTakeFirst();
    expect(audit).toBeTruthy();
  });
  it('shows a contribution history to members only', async () => {
    const p = await project(); const s = await specimen(); await post(`${P}/${p.id}/specimens`, owner.token, { specimenId: s.id });
    await post('/observations', owner.token, { specimenId: s.id, projectId: p.id, categoryCode: 'other', description: 'Logged for history' });
    const a = await get(`${P}/${p.id}/activity?pageSize=50`, owner.token);
    const actions = a.body.data.map((x: { action: string }) => x.action);
    expect(actions).toEqual(expect.arrayContaining(['project.created', 'project.specimen_added', 'observation.created']));
    expect((await get(`${P}/${p.id}/activity`, res3.token)).status).toBe(404);
    expect((await get(`${P}/${p.id}/activity`, admin.token)).status).toBe(403);
  });
});
