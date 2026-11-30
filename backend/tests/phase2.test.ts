import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { db, pool } from '../src/database/db';
import { actor, app, bearer, letters, makeHerbarium } from './helpers';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
let H: string;
let tech: Awaited<ReturnType<typeof actor>>, bot: typeof tech, bot2: typeof tech, dir: typeof tech, res: typeof tech, stu: typeof tech, outsider: typeof tech;
let family: string, genus: string, species1: string, species2: string, synonym: string;

const post = (u: string, t: string, b?: object) => request(app).post(`/api/v1${u}`).set(bearer(t)).send(b ?? {});
const get = (u: string, t: string) => request(app).get(`/api/v1${u}`).set(bearer(t));
const patch = (u: string, t: string, b: object) => request(app).patch(`/api/v1${u}`).set(bearer(t)).send(b);
async function newSpecimen(over: object = {}, token = tech.token) {
  const r = await post('/specimens', token, { herbariumId: H, commonName: 'Test plant', ...over });
  expect(r.status).toBe(201);
  return r.body.data as { id: string; accessionCode: string; version: number; activeCodes: { scheme: string; codeValue: string }[] };
}

beforeAll(async () => {
  H = await makeHerbarium();
  tech = await actor('technician', H); bot = await actor('botanist', H); bot2 = await actor('botanist', H);
  dir = await actor('director', H); res = await actor('researcher', H); stu = await actor('student', H);
  outsider = await actor('technician'); // right permissions, no herbarium access
  const tag = letters(6);
  const mk = async (rank: string, name: string, parentId?: string, extra: object = {}) => {
    const r = await post('/taxa', bot.token, { rank, scientificName: name, parentId, ...extra });
    expect(r.status).toBe(201);
    return r.body.data.id as string;
  };
  family = await mk('family', `Fam${tag}aceae`);
  genus = await mk('genus', `Gen${tag}`, family);
  species1 = await mk('species', `Gen${tag} alba`, genus);
  species2 = await mk('species', `Gen${tag} rubra`, genus);
  synonym = await mk('species', `Gen${tag} oldname`, genus, { status: 'synonym', acceptedTaxonId: species1 });
});
afterAll(async () => { await pool.end(); });

describe('taxonomy', () => {
  it('builds a hierarchy with derived family and genus, and exposes ancestors', async () => {
    const r = await get(`/taxa/${species1}`, stu.token);
    expect(r.status).toBe(200);
    expect(r.body.data.familyId).toBe(family);
    expect(r.body.data.ancestors.map((a: { rank: string }) => a.rank)).toEqual(['family', 'genus']);
  });
  it('enforces rank order, parent rules, name shape and uniqueness', async () => {
    expect((await post('/taxa', bot.token, { rank: 'species', scientificName: `Zz${letters(4)} qq`, parentId: family })).status).toBe(422);
    expect((await post('/taxa', bot.token, { rank: 'genus', scientificName: `Zz${letters(4)}`, parentId: species1 })).status).toBe(422);
    expect((await post('/taxa', bot.token, { rank: 'species', scientificName: 'Onlyoneword', parentId: genus })).status).toBe(400);
    const name = (await get(`/taxa/${species1}`, bot.token)).body.data.scientificName;
    expect((await post('/taxa', bot.token, { rank: 'species', scientificName: name, parentId: genus })).status).toBe(409);
  });
  it('rejects synonym chains and restricts writes to taxon managers', async () => {
    expect((await post('/taxa', bot.token, { rank: 'species', scientificName: `Gen${letters(3)} chain`, parentId: genus, status: 'synonym', acceptedTaxonId: synonym })).status).toBe(422);
    expect((await post('/taxa', stu.token, { rank: 'family', scientificName: `Nope${letters(4)}aceae` })).status).toBe(403);
    expect((await get('/taxa?rank=species&pageSize=5', stu.token)).status).toBe(200);
  });
});

describe('specimen registration', () => {
  it('creates a specimen with a formatted accession number, QR and barcode, collection data and no auto-approved identification', async () => {
    const s = await newSpecimen({ fieldNumber: 'F-1', collection: { eventDate: '2024-05-12', locality: 'Test hill', region: 'Setif', latitude: 36.19, longitude: 5.41, collectors: ['A. Collector', 'B. Helper'] }, initialTaxonId: species1 });
    expect(s.accessionCode).toMatch(/^HER-\d{4}-\d{6}$/);
    expect(s.activeCodes.map((c) => c.scheme).sort()).toEqual(['code128', 'qr']);
    const d = (await get(`/specimens/${s.id}`, tech.token)).body.data;
    expect(d.currentIdentification).toBeNull();
    expect(d.pendingProposals).toBe(1);
    expect(d.collection.collectors).toEqual(['A. Collector', 'B. Helper']);
    expect(d.collection.coordinates).toMatchObject({ latitude: 36.19, precision: 'exact' });
    expect(d.visibility).toBe('private');
  });
  it('never produces duplicate accession numbers under concurrency', async () => {
    const made = await Promise.all(Array.from({ length: 15 }, () => post('/specimens', tech.token, { herbariumId: H })));
    expect(made.every((r) => r.status === 201)).toBe(true);
    const codes = made.map((r) => r.body.data.accessionCode as string);
    expect(new Set(codes).size).toBe(15);
    const nums = codes.map((c) => Number(c.slice(-6))).sort((a, b) => a - b);
    expect(nums[14]! - nums[0]!).toBe(14); // consecutive, no gaps
  });
  it('enforces permissions, herbarium scope and validation on the backend', async () => {
    expect((await post('/specimens', stu.token, { herbariumId: H })).status).toBe(403);
    expect((await post('/specimens', outsider.token, { herbariumId: H })).status).toBe(403);
    expect((await post('/specimens', tech.token, { herbariumId: H, collection: { latitude: 95, longitude: 5 } })).status).toBe(400);
    expect((await post('/specimens', tech.token, { herbariumId: H, collection: { latitude: 30 } })).status).toBe(400);
    expect((await post('/specimens', tech.token, { herbariumId: H, accessionCode: 'HER-2000-000001' })).status).toBe(400);
  });
  it('hides specimens from users without access (404, not 403)', async () => {
    const s = await newSpecimen();
    expect((await get(`/specimens/${s.id}`, outsider.token)).status).toBe(404);
    const list = await get(`/specimens?q=${s.accessionCode}`, outsider.token);
    expect(list.body.meta.total).toBe(0);
  });
});

describe('search, update, archive', () => {
  it('filters server-side by text, identification state and sorts with pagination', async () => {
    const s = await newSpecimen({ commonName: `Zebra-${letters(6)}` });
    const name = (await get(`/specimens/${s.id}`, tech.token)).body.data.commonName as string;
    const r = await get(`/specimens?q=${name}&pageSize=1`, tech.token);
    expect(r.body.meta).toMatchObject({ page: 1, pageSize: 1, total: 1 });
    expect((await get('/specimens?pageSize=101', tech.token)).status).toBe(400);
    expect((await get('/specimens?identification=unidentified&sort=accession&order=asc', tech.token)).status).toBe(200);
    expect((await get("/specimens?q=%25%27;drop", tech.token)).status).toBe(200); // metacharacters are data
  });
  it('updates with optimistic locking, merges morphology and records a before/after audit diff', async () => {
    const s = await newSpecimen();
    const u1 = await patch(`/specimens/${s.id}`, tech.token, { version: s.version, commonName: 'Renamed', morphology: { leaf: 'ovate' }, collection: { locality: 'New place' } });
    expect(u1.status).toBe(200);
    expect(u1.body.data.version).toBe(s.version + 1);
    expect(u1.body.data.morphology).toEqual({ leaf: 'ovate' });
    expect((await patch(`/specimens/${s.id}`, tech.token, { version: s.version, commonName: 'Stale' })).status).toBe(409);
    const hist = await get(`/specimens/${s.id}/history`, tech.token);
    const upd = hist.body.data.find((h: { action: string }) => h.action === 'specimen.updated');
    expect(upd.before.commonName).toBe('Test plant');
    expect(upd.after.commonName).toBe('Renamed');
  });
  it('only publishers can change visibility or coordinate restriction', async () => {
    const s = await newSpecimen();
    expect((await patch(`/specimens/${s.id}`, tech.token, { version: s.version, visibility: 'public' })).status).toBe(403);
    expect((await patch(`/specimens/${s.id}`, bot.token, { version: s.version, visibility: 'public' })).status).toBe(200);
  });
  it('archives instead of deleting, blocks edits while archived, and restores', async () => {
    const s = await newSpecimen();
    expect((await post(`/specimens/${s.id}/archive`, tech.token, { reason: 'duplicate sheet' })).status).toBe(403);
    expect((await post(`/specimens/${s.id}/archive`, dir.token, { reason: 'x' })).status).toBe(400);
    const a = await post(`/specimens/${s.id}/archive`, dir.token, { reason: 'duplicate sheet' });
    expect(a.status).toBe(200); expect(a.body.data.recordStatus).toBe('archived');
    expect((await get(`/specimens?q=${s.accessionCode}`, dir.token)).body.meta.total).toBe(0);
    expect((await get(`/specimens?q=${s.accessionCode}&recordStatus=archived`, dir.token)).body.meta.total).toBe(1);
    expect((await patch(`/specimens/${s.id}`, tech.token, { version: a.body.data.version, commonName: 'x' })).status).toBe(422);
    expect((await post(`/specimens/${s.id}/archive`, dir.token, { reason: 'again' })).status).toBe(422);
    const scan = await get(`/scan?value=${s.activeCodes.find((c) => c.scheme === 'qr')!.codeValue}`, tech.token);
    expect(scan.body.data.recordStatus).toBe('archived');
    expect((await post(`/specimens/${s.id}/restore`, dir.token)).body.data.recordStatus).toBe('active');
    await expect(db.deleteFrom('specimens').where('id', '=', s.id).execute()).rejects.toThrow(); // FK restrict from codes etc.
  });
});

describe('identification workflow', () => {
  it('requires expert review by a different person and preserves full history', async () => {
    const s = await newSpecimen();
    const p1 = await post(`/specimens/${s.id}/identifications`, tech.token, { taxonId: species1, evidence: 'keyed in Flora' });
    expect(p1.status).toBe(201); expect(p1.body.data.status).toBe('proposed');
    expect((await post(`/identifications/${p1.body.data.id}/approve`, tech.token)).status).toBe(403); // no review permission
    expect((await post(`/identifications/${p1.body.data.id}/approve`, res.token)).status).toBe(403);
    const ok = await post(`/identifications/${p1.body.data.id}/approve`, bot.token, { comment: 'confirmed' });
    expect(ok.status).toBe(200); expect(ok.body.data).toMatchObject({ status: 'approved', isCurrent: true });
    expect((await get(`/specimens/${s.id}`, tech.token)).body.data.currentIdentification.taxonId).toBe(species1);
    expect((await post(`/identifications/${p1.body.data.id}/approve`, bot2.token)).status).toBe(422); // already reviewed

    const p2 = await post(`/specimens/${s.id}/identifications`, bot.token, { taxonId: species2 });
    expect((await post(`/identifications/${p2.body.data.id}/approve`, bot.token)).status).toBe(403); // self-approval
    expect((await post(`/identifications/${p2.body.data.id}/approve`, bot2.token)).status).toBe(200);
    const hist = (await get(`/specimens/${s.id}/identifications`, tech.token)).body.data;
    expect(hist).toHaveLength(2);
    const old = hist.find((h: { id: string }) => h.id === p1.body.data.id);
    const cur = hist.find((h: { id: string }) => h.id === p2.body.data.id);
    expect(old).toMatchObject({ status: 'superseded', isCurrent: false });
    expect(cur).toMatchObject({ status: 'approved', isCurrent: true, previousIdentificationId: old.id });
  });
  it('rejections need a comment; synonyms and archived specimens cannot be proposed', async () => {
    const s = await newSpecimen();
    const p = await post(`/specimens/${s.id}/identifications`, tech.token, { taxonId: species1 });
    expect((await post(`/identifications/${p.body.data.id}/reject`, bot.token, {})).status).toBe(400);
    const rj = await post(`/identifications/${p.body.data.id}/reject`, bot.token, { comment: 'Leaves do not match' });
    expect(rj.body.data.status).toBe('rejected');
    expect((await get(`/specimens/${s.id}`, tech.token)).body.data.currentIdentification).toBeNull();
    expect((await post(`/specimens/${s.id}/identifications`, tech.token, { taxonId: synonym })).status).toBe(422);
    await post(`/specimens/${s.id}/archive`, dir.token, { reason: 'test archive' });
    expect((await post(`/specimens/${s.id}/identifications`, tech.token, { taxonId: species1 })).status).toBe(422);
  });
  it('is protected at the database level: history cannot be rewritten or deleted', async () => {
    const s = await newSpecimen();
    const p = await post(`/specimens/${s.id}/identifications`, tech.token, { taxonId: species1 });
    await expect(db.updateTable('identifications').set({ taxon_id: species2 }).where('id', '=', p.body.data.id).execute()).rejects.toThrow(/immutable/);
    await expect(db.deleteFrom('identifications').where('id', '=', p.body.data.id).execute()).rejects.toThrow(/append-only/);
    await expect(db.updateTable('identifications').set({ status: 'superseded' }).where('id', '=', p.body.data.id).execute()).rejects.toThrow(/transition/);
  });
  it('shows the review queue only for the reviewer\'s herbaria', async () => {
    const s = await newSpecimen();
    await post(`/specimens/${s.id}/identifications`, tech.token, { taxonId: species1 });
    const q = await get('/identifications/queue', bot.token);
    expect(q.body.data.some((x: { specimenId: string }) => x.specimenId === s.id)).toBe(true);
    const other = await actor('botanist');
    expect((await get('/identifications/queue', other.token)).body.meta.total).toBe(0);
  });
});

describe('QR, barcode, labels and public access', () => {
  it('uses opaque QR codes and a uniform, minimal public projection', async () => {
    const s = await newSpecimen({ commonName: 'Public common name', description: 'Confidential field note', collection: { latitude: 36.1234, longitude: 5.4321, region: 'Setif', eventDate: '2023-04-01', locality: 'Private locality' } });
    const qr = s.activeCodes.find((c) => c.scheme === 'qr')!.codeValue;
    expect(qr).toMatch(/^[a-z2-7]{16}$/);
    expect(qr).not.toContain(s.accessionCode.toLowerCase());
    const notFound = await request(app).get(`/api/v1/public/specimens/${qr}`);
    expect(notFound.status).toBe(404);
    expect((await request(app).get('/api/v1/public/specimens/aaaaaaaaaaaaaaaa')).body.error.message).toBe(notFound.body.error.message);
    const pub = await patch(`/specimens/${s.id}`, bot.token, { version: s.version, visibility: 'public' });
    expect(pub.status).toBe(200);
    const r = await request(app).get(`/api/v1/public/specimens/${qr}`);
    expect(r.status).toBe(200);
    const json = JSON.stringify(r.body);
    expect(r.body.data.collection.coordinates).toEqual({ latitude: 36.1, longitude: 5.4, precision: 'generalised' });
    for (const secret of ['Private locality', 'Confidential', s.id, 'owner', 'herbarium_id', '36.1234']) expect(json).not.toContain(secret);
    expect(r.body.data.accessionCode).toBe(s.accessionCode);
    // restricted: no coordinates at all
    await patch(`/specimens/${s.id}`, bot.token, { version: pub.body.data.version, restrictedCoordinates: true });
    expect((await request(app).get(`/api/v1/public/specimens/${qr}`)).body.data.collection.coordinates).toBeNull();
  });
  it('regeneration revokes the old QR and issues a new one', async () => {
    const s = await newSpecimen();
    await patch(`/specimens/${s.id}`, bot.token, { version: s.version, visibility: 'public' });
    const old = s.activeCodes.find((c) => c.scheme === 'qr')!.codeValue;
    expect((await request(app).get(`/api/v1/public/specimens/${old}`)).status).toBe(200);
    const g = await post(`/specimens/${s.id}/codes`, tech.token, { scheme: 'qr' });
    expect(g.status).toBe(201); expect(g.body.data.codeValue).not.toBe(old);
    expect((await request(app).get(`/api/v1/public/specimens/${old}`)).status).toBe(404);
    expect((await request(app).get(`/api/v1/public/specimens/${g.body.data.codeValue}`)).status).toBe(200);
    expect((await post(`/specimens/${s.id}/codes`, stu.token, { scheme: 'qr' })).status).toBe(403);
  });
  it('resolves scans by QR code, QR URL and accession number, and denies outsiders', async () => {
    const s = await newSpecimen();
    const qr = s.activeCodes.find((c) => c.scheme === 'qr')!.codeValue;
    for (const v of [qr, `https://herbarium.test/s/${qr}`, s.accessionCode]) {
      const r = await get(`/scan?value=${encodeURIComponent(v)}`, tech.token);
      expect(r.status).toBe(200); expect(r.body.data.specimenId).toBe(s.id);
    }
    expect((await get(`/scan?value=${qr}`, outsider.token)).status).toBe(404);
    expect((await get('/scan?value=zzzzzzzzzzzzzzzz', tech.token)).status).toBe(404);
    expect((await get('/scan?value=not-a-code!', tech.token)).status).toBe(400);
    const n = await db.selectFrom('specimen_scan_events').select((eb) => eb.fn.countAll<string>().as('n')).where('specimen_id', '=', s.id).executeTakeFirstOrThrow();
    expect(Number(n.n)).toBeGreaterThanOrEqual(3);
  });
  it('produces PDF labels (single, both schemes, batch) and code images for authorised staff only', async () => {
    const a = await newSpecimen(); const b = await newSpecimen();
    const one = await get(`/specimens/${a.id}/label.pdf?scheme=both`, tech.token);
    expect(one.status).toBe(200); expect(one.headers['content-type']).toMatch(/pdf/); expect(one.body.subarray(0, 4).toString()).toBe('%PDF');
    const batch = await post('/labels', tech.token, { specimenIds: [a.id, b.id], scheme: 'qr' });
    expect(batch.status).toBe(200); expect(batch.body.subarray(0, 4).toString()).toBe('%PDF');
    expect((await post('/labels', outsider.token, { specimenIds: [a.id] })).status).toBe(404);
    expect((await post('/labels', stu.token, { specimenIds: [a.id] })).status).toBe(403);
    const img = await get(`/specimens/${a.id}/codes/qr/image`, tech.token);
    expect(img.status).toBe(200); expect(img.headers['content-type']).toBe('image/png');
  });
});

describe('files', () => {
  it('validates content, not the claimed type; keeps one main photo; authorises downloads', async () => {
    const s = await newSpecimen();
    const up = (buf: Buffer, name: string, mime: string, role = 'main_photo', t = tech.token) =>
      request(app).post(`/api/v1/specimens/${s.id}/files`).set(bearer(t)).field('role', role).attach('file', buf, { filename: name, contentType: mime });
    const ok = await up(PNG, '../../etc/passwd.png', 'image/png');
    expect(ok.status).toBe(201); expect(ok.body.data.mimeType).toBe('image/png');
    expect((await up(Buffer.from('<?php system($_GET[1]); ?>'), 'evil.png', 'image/png')).status).toBe(415);
    expect((await up(Buffer.concat([PNG, Buffer.alloc(1.2 * 1024 * 1024)]), 'big.png', 'image/png')).status).toBe(413);
    expect((await up(Buffer.from('%PDF-1.4\n%âãÏÓ\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF'), 'x.pdf', 'application/pdf', 'main_photo')).status).toBe(415); // pdf is not a photo
    const second = await up(PNG, 'second.png', 'image/png');
    expect(second.status).toBe(201);
    const d = (await get(`/specimens/${s.id}`, tech.token)).body.data;
    expect(d.files.filter((f: { role: string }) => f.role === 'main_photo')).toHaveLength(1);
    expect(d.files[0].originalName).not.toContain('/');
    const dl = await get(ok.body.data.url.replace('/api/v1', ''), tech.token);
    expect(dl.status).toBe(200); expect(dl.headers['content-type']).toBe('image/png'); expect(dl.headers['x-content-type-options']).toBe('nosniff');
    expect((await get(ok.body.data.url.replace('/api/v1', ''), outsider.token)).status).toBe(404);
    expect((await request(app).get(ok.body.data.url)).status).toBe(401);
    expect((await request(app).get(ok.body.data.url.replace('/files/', '/public/files/'))).status).toBe(404); // private specimen
    expect((await up(PNG, 'a.png', 'image/png', 'main_photo', stu.token)).status).toBe(403);
  });
});

describe('export', () => {
  it('is permission-gated, neutralises formulas, and never leaks restricted coordinates', async () => {
    const open = await newSpecimen({ commonName: '=HYPERLINK("http://evil")', collection: { latitude: 36.5, longitude: 5.5 } });
    const hidden = await newSpecimen({ collection: { latitude: 36.6, longitude: 5.6 } });
    await patch(`/specimens/${hidden.id}`, bot.token, { version: hidden.version, restrictedCoordinates: true });
    expect((await get('/specimens/export.csv', res.token)).status).toBe(403);
    expect((await get('/specimens/export.csv', stu.token)).status).toBe(403);
    const csv = (await get(`/specimens/export.csv?pageSize=100`, dir.token)).text;
    const rowOf = (a: string) => csv.split('\r\n').find((l) => l.includes(a))!;
    expect(rowOf(open.accessionCode)).toContain("'=HYPERLINK");
    expect(rowOf(open.accessionCode)).toContain('36.5,5.5,exact');
    expect(rowOf(hidden.accessionCode)).not.toContain('36.6');
    expect((await get('/specimens/export.csv', outsider.token)).status).toBe(403);
    const audit = await db.selectFrom('audit_logs').select('id').where('action', '=', 'specimen.exported').executeTakeFirst();
    expect(audit).toBeTruthy();
  });
});
