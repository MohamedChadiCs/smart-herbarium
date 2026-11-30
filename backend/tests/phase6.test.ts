import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { strFromU8, unzipSync } from 'fflate';
import { db, pool } from '../src/database/db';
import { setFetchForTests } from '../src/services/external/gbif';
import { actor, app, bearer, letters, makeHerbarium } from './helpers';

type A = Awaited<ReturnType<typeof actor>>;
let H: string, tech: A, bot: A, dir: A, res: A, noH: A, stu: A;
let family: string, genus: string, SP: string, SP2: string, SPname: string;
const ids: Record<string, string> = {}; const acc: Record<string, string> = {};
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

const get = (u: string, t: string) => request(app).get(`/api/v1${u}`).set(bearer(t));
const post = (u: string, t: string, b?: object) => request(app).post(`/api/v1${u}`).set(bearer(t)).send(b ?? {});
const put = (u: string, t: string, b: object) => request(app).put(`/api/v1${u}`).set(bearer(t)).send(b);
const patch = (u: string, t: string, b: object) => request(app).patch(`/api/v1${u}`).set(bearer(t)).send(b);
const del = (u: string, t: string) => request(app).delete(`/api/v1${u}`).set(bearer(t));

async function mk(key: string, body: object) {
  const r = await post('/specimens', tech.token, { herbariumId: H, commonName: key, ...body });
  expect(r.status).toBe(201); ids[key] = r.body.data.id; acc[key] = r.body.data.accessionCode;
  return r.body as { data: { id: string; accessionCode: string; version: number }; duplicateWarnings: { specimenId: string; score: number; reasons: string[] }[] };
}
async function identify(sid: string, taxonId: string) {
  const p = await post(`/specimens/${sid}/identifications`, tech.token, { taxonId });
  expect((await post(`/identifications/${p.body.data.id}/approve`, bot.token)).status).toBe(200);
}
async function publish(key: string, extra: object = {}) {
  const cur = (await get(`/specimens/${ids[key]}`, bot.token)).body.data;
  expect((await patch(`/specimens/${ids[key]}`, bot.token, { version: cur.version, visibility: 'public', ...extra })).status).toBe(200);
}
const cond = (field: string, operator: string, value: unknown) => ({ type: 'condition', field, operator, value });
const group = (op: 'and' | 'or', ...children: object[]) => ({ type: 'group', op, children });
const inH = (...more: object[]) => group('and', cond('herbariumId', 'eq', H), ...more);
const run = (q: object, t = res.token, extra: object = {}) => post('/search/run', t, { query: q, ...extra });

beforeAll(async () => {
  H = await makeHerbarium();
  tech = await actor('technician', H); bot = await actor('botanist', H); dir = await actor('director', H); res = await actor('researcher', H);
  stu = await actor('student', H); noH = await actor('researcher');
  const tag = letters(6); SPname = `Adv${tag} alba`;
  const t = async (rank: string, name: string, parentId?: string, extra: object = {}) => (await post('/taxa', bot.token, { rank, scientificName: name, parentId, ...extra })).body.data.id as string;
  family = await t('family', `Adv${tag}aceae`); genus = await t('genus', `Adv${tag}`, family); SP = await t('species', SPname, genus, { authorship: 'L.' }); SP2 = await t('species', `Adv${tag} rubra`, genus);

  await mk('Alpha', { fieldNumber: 'F-100', physicalCondition: 'good', collection: { eventDate: '2020-05-01', locality: 'Hill north of Setif', region: 'Setif', latitude: 36.19, longitude: 5.41, collectors: ['Jane Collector'] } });
  await mk('Beta', { physicalCondition: 'critical', collection: { eventDate: '2021-03-03', region: "M'Sila" } });
  await mk('Gamma', { physicalCondition: 'fair', collection: { eventDate: '2022-07-07', region: 'Setif', latitude: 36.3, longitude: 5.5, collectors: ['Other Person'] } });
  await mk('Delta', { collection: { eventDate: '2019-01-01', region: 'Batna', latitude: 35.5, longitude: 6.1, altitudeM: 1050, collectors: ['Jane Collector'] } });
  await mk('Epsilon', { collection: { eventDate: '2023-04-04', region: 'Setif', locality: '=cmd|calc', latitude: 36.7, longitude: 5.2, collectors: ['A. Botanist', 'B. Helper'] } });
  await identify(ids.Alpha!, SP); await identify(ids.Beta!, SP2); await identify(ids.Delta!, SP); await identify(ids.Epsilon!, SP);
  await post(`/specimens/${ids.Gamma}/identifications`, tech.token, { taxonId: SP }); // pending
  await publish('Epsilon'); await publish('Delta', { restrictedCoordinates: true });
  expect((await request(app).post(`/api/v1/specimens/${ids.Alpha}/files`).set(bearer(tech.token)).field('role', 'main_photo').attach('file', PNG, { filename: 'a.png' })).status).toBe(201);
});
afterEach(() => setFetchForTests(null));
afterAll(async () => { await pool.end(); });

describe('duplicate warnings', () => {
  it('warns about collector+number, same-day-same-place and near-identical records without blocking', async () => {
    const tag = letters(5);
    const base = { fieldNumber: `N-${tag}`, collection: { eventDate: '2018-06-15', locality: `Cliff above the river ${tag}`, latitude: 35.1, longitude: 4.1, collectors: [`Dup ${tag}`] } };
    const first = await mk(`D1${tag}`, base);
    expect(first.duplicateWarnings).toEqual([]);
    const same = await mk(`D2${tag}`, base);
    expect(same.duplicateWarnings[0]).toMatchObject({ specimenId: ids[`D1${tag}`], score: 0.9 });
    expect(same.duplicateWarnings[0]!.reasons).toContain('Same collector and collection number');
    const other = await mk(`D3${tag}`, { collection: { ...base.collection, locality: `Cliff above the river ${tag}`, collectors: [`Dup ${tag}`] }, fieldNumber: `M-${tag}` });
    expect(other.duplicateWarnings.find((w) => w.specimenId === ids[`D1${tag}`])!.score).toBeGreaterThanOrEqual(0.7);
    const near = await mk(`D4${tag}`, { collection: { eventDate: '2018-06-15', latitude: 35.10015, longitude: 4.1, collectors: ['Someone Else'], locality: 'Elsewhere named' } });
    expect(near.duplicateWarnings.some((w) => w.reasons.includes('Same date, within 50 m'))).toBe(true);
    const unrelated = await mk(`D5${tag}`, { collection: { eventDate: '2011-01-02', latitude: 30, longitude: 3, collectors: ['Nobody Known'] } });
    expect(unrelated.duplicateWarnings).toEqual([]);
    expect((await get(`/specimens/${ids[`D2${tag}`]}`, tech.token)).body.data.recordStatus).toBe('active'); // saved regardless of warnings
  });
  it('checks form values before saving and keeps the check staff-only and herbarium-scoped', async () => {
    const probe = { herbariumId: H, fieldNumber: 'F-100', collection: { collectors: ['jane collector'] } };
    const r = await post('/specimens/duplicate-check', tech.token, probe);
    expect(r.status).toBe(200); expect(r.body.data[0]).toMatchObject({ specimenId: ids.Alpha, score: 0.9 });
    expect((await post('/specimens/duplicate-check', stu.token, probe)).status).toBe(403);
    expect((await post('/specimens/duplicate-check', (await actor('technician')).token, probe)).status).toBe(403);
    expect((await post('/specimens/duplicate-check', tech.token, { herbariumId: H, bogus: 1 })).status).toBe(400);
    expect((await post('/specimens/duplicate-check', tech.token, { herbariumId: H })).body.data).toEqual([]);
  });
  it('records human decisions, never merges or deletes, and hides rejected pairs', async () => {
    const tag = letters(5);
    const b = { fieldNumber: `R-${tag}`, collection: { eventDate: '2017-02-02', collectors: [`Rev ${tag}`] } };
    const a1 = await mk(`R1${tag}`, b); const a2 = await mk(`R2${tag}`, b);
    const list = (await get(`/specimens/${a2.data.id}/duplicates`, tech.token)).body.data;
    expect(list).toHaveLength(1); expect(list[0].review).toBe('unreviewed');
    expect((await post(`/specimens/${a2.data.id}/duplicates/${a1.data.id}/review`, stu.token, { decision: 'not_duplicate' })).status).toBe(403);
    expect((await post(`/specimens/${a2.data.id}/duplicates/${a2.data.id}/review`, tech.token, { decision: 'not_duplicate' })).status).toBe(422);
    expect((await post(`/specimens/${a2.data.id}/duplicates/${a1.data.id}/review`, tech.token, { decision: 'confirmed_duplicate', note: 'Same sheet photographed twice' })).status).toBe(204);
    expect((await get(`/specimens/${a2.data.id}/duplicates`, tech.token)).body.data[0].review).toBe('confirmed_duplicate');
    expect((await post(`/specimens/${a1.data.id}/duplicates/${a2.data.id}/review`, tech.token, { decision: 'not_duplicate' })).status).toBe(204);
    expect((await get(`/specimens/${a1.data.id}/duplicates`, tech.token)).body.data).toEqual([]);
    for (const s of [a1, a2]) expect((await get(`/specimens/${s.data.id}`, tech.token)).body.data.recordStatus).toBe('active');
    const audit = await db.selectFrom('audit_logs').select('id').where('action', '=', 'duplicate.confirmed_duplicate').where('entity_id', '=', a1.data.id).executeTakeFirst();
    expect(audit).toBeTruthy();
    expect((await post(`/specimens/${a2.data.id}/duplicates/${ids.Alpha}/review`, (await actor('technician')).token, { decision: 'not_duplicate' })).status).toBe(404);
    await post(`/specimens/${a1.data.id}/archive`, dir.token, { reason: 'duplicate sheet' });
    expect((await get(`/specimens/${a2.data.id}/duplicates`, tech.token)).body.data).toEqual([]); // archived records are not candidates
  });
});

describe('advanced query builder', () => {
  it('publishes its field catalogue and runs nested AND/OR queries with sorting and paging', async () => {
    const cat = (await get('/search/fields', res.token)).body.data;
    expect(cat.family.operators).toContain('in'); expect(cat.hasPhoto.kind).toBe('bool');
    const r = await run(inH(cond('family', 'eq', family), cond('collectionYear', 'between', [2019, 2021]), cond('physicalCondition', 'neq', 'critical')), res.token, { sort: 'collectionDate', order: 'asc' });
    expect(r.status).toBe(200);
    expect(r.body.data.map((x: { id: string }) => x.id)).toEqual([ids.Delta, ids.Alpha]);
    expect(r.body.meta.total).toBe(2);
    const or = await run(inH(group('or', cond('region', 'eq', "M'Sila"), cond('region', 'contains', 'batn'))));
    expect(or.body.data.map((x: { id: string }) => x.id).sort()).toEqual([ids.Beta, ids.Delta].sort());
    const page = await run(inH(), res.token, { pageSize: 2, page: 2, sort: 'accession' });
    expect(page.body.meta).toMatchObject({ page: 2, pageSize: 2, total: expect.any(Number) }); expect(page.body.data).toHaveLength(2);
  });
  it('supports taxon descendants, identification state, coordinates, photos, collectors and the 15 example from the brief', async () => {
    // The herbarium also holds specimens created by the duplicate tests above, so compare only the five fixture specimens.
    const fixtures = [ids.Alpha, ids.Beta, ids.Gamma, ids.Delta, ids.Epsilon];
    const ids_ = async (q: object) => (await run(inH(q), res.token, { pageSize: 100 })).body.data.map((x: { id: string }) => x.id).filter((i: string) => fixtures.includes(i)).sort();
    expect(await ids_(cond('taxon', 'eq', genus))).toEqual([ids.Alpha, ids.Beta, ids.Delta, ids.Epsilon].sort()); // descendants included
    expect(await ids_(cond('taxon', 'eq', SP2))).toEqual([ids.Beta]);
    expect(await ids_(cond('identificationStatus', 'eq', 'pending'))).toEqual([ids.Gamma]);
    expect(await ids_(cond('identificationStatus', 'neq', 'identified'))).toEqual([ids.Gamma]);
    expect((await ids_(cond('hasCoordinates', 'eq', false)))).toEqual([ids.Beta]);
    expect(await ids_(cond('hasPhoto', 'eq', true))).toEqual([ids.Alpha]);
    expect(await ids_(cond('collector', 'contains', 'jane'))).toEqual([ids.Alpha, ids.Delta].sort());
    expect(await ids_(cond('scientificName', 'eq', SPname.toUpperCase()))).toEqual([ids.Alpha, ids.Delta, ids.Epsilon].sort());
    expect(await ids_(cond('physicalCondition', 'in', ['fair', 'good']))).toEqual([ids.Alpha, ids.Gamma].sort());
    // "Family = X, region = Setif, year 2015-2025, verified, condition not Critical"
    expect(await ids_(group('and', cond('family', 'eq', family), cond('region', 'eq', 'Setif'), cond('collectionYear', 'between', [2015, 2025]), cond('identificationStatus', 'eq', 'identified'), cond('physicalCondition', 'neq', 'critical')))).toEqual([ids.Alpha, ids.Epsilon].sort());
  });
  it('rejects anything outside the catalogue and is immune to injection', async () => {
    const bad = [cond('password_hash', 'eq', 'x'), cond('region', 'gte', 'x'), cond('collectionYear', 'eq', 'abc'), cond('family', 'eq', 'not-a-uuid'), cond('physicalCondition', 'eq', 'shiny'), cond('collectionDate', 'between', ['2024-01-01', '2020-01-01']), { type: 'condition', field: 'region', operator: 'eq', value: 'x', extra: 1 }, { type: 'group', op: 'xor', children: [cond('region', 'eq', 'a')] }, { type: 'group', op: 'and', children: [] }];
    for (const q of bad) expect((await run(q)).status, JSON.stringify(q)).toBe(400);
    let deep: object = cond('region', 'eq', 'a'); for (let i = 0; i < 5; i++) deep = group('and', deep);
    expect((await run(deep)).status).toBe(400);
    expect((await run(group('and', ...Array.from({ length: 21 }, () => cond('region', 'eq', 'a'))))).status).toBe(400);
    const inj = await run(inH(cond('scientificName', 'contains', "'; DROP TABLE specimens; --"), cond('region', 'eq', "x' OR '1'='1")));
    expect(inj.status).toBe(200); expect(inj.body.meta.total).toBe(0);
    expect(Number((await db.selectFrom('specimens').select((eb) => eb.fn.countAll<string>().as('n')).executeTakeFirstOrThrow()).n)).toBeGreaterThan(0);
    expect((await run(inH(cond('region', 'contains', '%')))).body.meta.total).toBe(0); // wildcards are literals
    expect((await post('/search/run', res.token, { query: inH(), pageSize: 500 })).status).toBe(400);
    expect((await request(app).post('/api/v1/search/run').send({})).status).toBe(401);
  });
  it('applies each viewer\'s own access, including to shared saved searches', async () => {
    const pub = await run(inH(), noH.token); // only the published specimens of H
    expect(pub.body.data.map((x: { id: string }) => x.id).sort()).toEqual([ids.Delta, ids.Epsilon].sort());
    const saved = await post('/search/saved', res.token, { name: `Region ${letters(4)}`, query: inH(cond('region', 'eq', 'Setif')), shared: true });
    expect(saved.status).toBe(201);
    const mine = await get(`/search/saved/${saved.body.data.id}/run`, res.token);
    expect(mine.body.meta.total).toBe(3);
    const theirs = await get(`/search/saved/${saved.body.data.id}/run`, noH.token);
    expect(theirs.body.data.map((x: { id: string }) => x.id)).toEqual([ids.Epsilon]); // the runner's access, not the owner's
  });
  it('manages saved searches with ownership rules', async () => {
    const name = `Mine ${letters(5)}`; const q = inH(cond('availability', 'eq', 'in_collection'));
    const a = await post('/search/saved', res.token, { name, query: q });
    expect(a.status).toBe(201); expect(a.body.data).toMatchObject({ shared: false, mine: true });
    expect((await post('/search/saved', res.token, { name: name.toUpperCase(), query: q })).status).toBe(409);
    expect((await post('/search/saved', res.token, { name: 'x', query: q })).status).toBe(400);
    expect((await post('/search/saved', res.token, { name: 'Valid name', query: cond('nope', 'eq', 1) })).status).toBe(400);
    expect((await get('/search/saved', noH.token)).body.data.some((s: { id: string }) => s.id === a.body.data.id)).toBe(false);
    expect((await get(`/search/saved/${a.body.data.id}/run`, noH.token)).status).toBe(404);
    expect((await put(`/search/saved/${a.body.data.id}`, res.token, { name, query: q, shared: true })).body.data.shared).toBe(true);
    expect((await put(`/search/saved/${a.body.data.id}`, noH.token, { name: 'Hijack attempt', query: q })).status).toBe(403);
    expect((await del(`/search/saved/${a.body.data.id}`, noH.token)).status).toBe(404);
    expect((await del(`/search/saved/${a.body.data.id}`, res.token)).status).toBe(204);
  });
  it('exports results with the same coordinate and CSV protections as other exports', async () => {
    expect((await post('/search/export.csv', res.token, { query: inH() })).status).toBe(403);
    const csv = (await post('/search/export.csv', dir.token, { query: inH(cond('region', 'contains', 'e')) })).text;
    const row = (k: string) => csv.split('\r\n').find((l) => l.includes(acc[k]!))!;
    expect(row('Alpha')).toContain('36.19,5.41,exact');
    expect(csv).not.toContain('35.5'); // Delta is restricted: director is a member without edit rights
    expect((await post('/search/export.csv', dir.token, { query: { type: 'condition', field: 'nope', operator: 'eq', value: 1 } })).status).toBe(400);
  });
});

describe('Darwin Core export', () => {
  const unzip = (b: Buffer) => Object.fromEntries(Object.entries(unzipSync(new Uint8Array(b))).map(([k, v]) => [k, strFromU8(v)]));
  const parse = (csv: string) => { const [h, ...rows] = csv.trim().split('\r\n'); const cols = h!.split(','); return rows.map((r) => { const cells = r.match(/("([^"]|"")*"|[^,]*)(,|$)/g)!.map((c) => c.replace(/,$/, '').replace(/^"|"$/g, '').replace(/""/g, '"')); return Object.fromEntries(cols.map((c, i) => [c, cells[i] ?? ''])); }); };

  it('documents its mapping and is limited to dataset exporters', async () => {
    const m = await get('/exports/darwin-core/mapping', dir.token);
    expect(m.status).toBe(200); expect(m.body.data.find((t: { term: string }) => t.term === 'occurrenceID').uri).toBe('http://rs.tdwg.org/dwc/terms/occurrenceID');
    expect(m.body.notes.join(' ')).toMatch(/placeholder/);
    for (const t of [stu.token, tech.token]) expect((await get('/exports/darwin-core/mapping', t)).status).toBe(403);
    expect((await get(`/exports/darwin-core?herbariumId=${H}`, noH.token)).status).toBe(403);
  });
  it('validates records and exports only approved identifications', async () => {
    const v = (await get(`/exports/darwin-core?herbariumId=${H}&scope=all&format=validate`, dir.token)).body.data;
    expect(v).toMatchObject({ valid: 4, skipped: 0, licenseSet: false }); // Alpha, Beta, Delta, Epsilon have approved identifications; Gamma only a proposal
  });
  it('builds a Darwin Core Archive whose meta.xml matches its columns', async () => {
    const r = await get(`/exports/darwin-core?herbariumId=${H}&scope=all&license=CC-BY-4.0`, dir.token).buffer(true).parse((res, cb) => { const ch: Buffer[] = []; res.on('data', (c: Buffer) => ch.push(c)); res.on('end', () => cb(null, Buffer.concat(ch))); });
    expect(r.status).toBe(200); expect(r.headers['content-type']).toBe('application/zip');
    const files = unzip(r.body as Buffer);
    expect(Object.keys(files).sort()).toEqual(['eml.xml', 'meta.xml', 'occurrence.csv']);
    const meta = files['meta.xml']!; const rows = parse(files['occurrence.csv']!);
    expect(meta).toContain('rowType="http://rs.tdwg.org/dwc/terms/Occurrence"'); expect(meta).toContain('ignoreHeaderLines="1"'); expect(meta).toContain('<id index="0"/>');
    for (const col of Object.keys(rows[0]!)) if (col !== 'occurrenceID') expect(meta).toContain(`/${col}"`);
    expect(meta).toContain('http://purl.org/dc/terms/license');
    const a = rows.find((x) => x.catalogNumber === acc.Alpha)!;
    expect(a).toMatchObject({ basisOfRecord: 'PreservedSpecimen', scientificName: SPname, scientificNameAuthorship: 'L.', taxonRank: 'species', specificEpithet: 'alba', family: expect.stringContaining('aceae'), eventDate: '2020-05-01', recordedBy: 'Jane Collector', identificationVerificationStatus: 'verified', decimalLatitude: '36.19', decimalLongitude: '5.41', geodeticDatum: 'EPSG:4326', license: 'https://creativecommons.org/licenses/by/4.0/legalcode' });
    expect(a.occurrenceID).toMatch(/^urn:catalog:T[A-Z0-9]+:MAIN:HER-\d{4}-\d{6}$/);
    expect(a.identifiedBy).toBeTruthy();
    const d = rows.find((x) => x.catalogNumber === acc.Delta)!; // restricted
    expect(d.decimalLatitude).toBe(''); expect(d.informationWithheld).toMatch(/withheld/);
    expect(rows.find((x) => x.catalogNumber === acc.Gamma)).toBeUndefined(); // pending identification is not exported as an identification
    expect(files['eml.xml']).toMatch(/must be completed before publication/);
  });
  it('produces public exports as an anonymous viewer would see them', async () => {
    const csv = (await get(`/exports/darwin-core?herbariumId=${H}&scope=public&format=csv`, dir.token)).text;
    const rows = parse(csv);
    expect(rows.map((r) => r.catalogNumber).sort()).toEqual([acc.Delta, acc.Epsilon].sort());
    const e = rows.find((r) => r.catalogNumber === acc.Epsilon)!;
    expect(e).toMatchObject({ decimalLatitude: '36.7', decimalLongitude: '5.2', dataGeneralizations: 'Coordinates rounded to 0.1 degree', identifiedBy: '' });
    expect(Number(e.coordinateUncertaintyInMeters)).toBeGreaterThanOrEqual(8000);
    expect(e.locality).toBe("'=cmd|calc"); // spreadsheet formula neutralised
    expect(rows.find((r) => r.catalogNumber === acc.Delta)!.decimalLatitude).toBe(''); // restricted stays withheld
    expect(csv).not.toContain('Jane Collector Private'); expect(csv).not.toContain('35.5');
    expect((await get(`/exports/darwin-core?herbariumId=${H}&scope=public&format=csv`, dir.token)).headers['x-records-exported']).toBe('2');
  });
  it('validates parameters and audits exports', async () => {
    expect((await get(`/exports/darwin-core?herbariumId=${H}&license=WTFPL`, dir.token)).status).toBe(400);
    expect((await get('/exports/darwin-core', dir.token)).status).toBe(400);
    expect((await get(`/exports/darwin-core?herbariumId=${H}&format=xml`, dir.token)).status).toBe(400);
    const a = await db.selectFrom('audit_logs').select('id').where('action', '=', 'dwc.exported').where('actor_id', '=', dir.id).executeTakeFirst();
    expect(a).toBeTruthy();
  });
});

describe('GBIF integration (mocked responses in the documented v2 format)', () => {
  const mockMatch = (over: Record<string, unknown> = {}, name = SPname) => ({
    usage: { key: '5WZLF', name: `${name} L.`, canonicalName: name, authorship: 'L.', rank: 'SPECIES', code: 'BOTANICAL', status: 'ACCEPTED' },
    classification: [{ key: 'P', name: 'Plantae', rank: 'KINGDOM' }, { key: '623QT', name: 'Fabaceae', rank: 'FAMILY' }, { key: 'C8VYK', name: 'Acacia', rank: 'GENUS' }],
    diagnostics: { matchType: 'EXACT', confidence: 99 }, synonym: false, ...over,
  });
  const respond = (body: unknown, status = 200) => async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const urls: string[] = []; const headers: Record<string, string>[] = [];
  const spy = (impl: typeof fetch): typeof fetch => (async (u, init) => { urls.push(String(u)); headers.push((init?.headers ?? {}) as Record<string, string>); return impl(u, init); }) as typeof fetch;

  it('looks up a name read-only, with attribution, local comparison and a polite User-Agent', async () => {
    urls.length = 0; headers.length = 0; setFetchForTests(spy(respond(mockMatch())));
    const r = await get(`/taxa/external/gbif/match?name=${encodeURIComponent(SPname)}`, bot.token);
    expect(r.status).toBe(200);
    const d = r.body.data;
    expect(d.external).toMatchObject({ matched: true, reliable: true, usageKey: '5WZLF', canonicalName: SPname, rank: 'SPECIES', matchType: 'EXACT' });
    expect(d.external.attribution).toMatchObject({ source: 'GBIF', checklist: 'col', checklistKey: '7ddf754f-d193-4cc9-b351-99906754a03b' });
    expect(urls[0]).toContain('/v2/species/match?scientificName=' + encodeURIComponent(SPname)); expect(urls[0]).toContain('checklistKey=7ddf754f'); expect(urls[0]).toContain('kingdom=Plantae');
    expect(headers[0]!['User-Agent']).toMatch(/^SmartHerbarium\/0\.1/);
    expect(d.localMatches).toEqual([expect.objectContaining({ scientificName: SPname, status: 'accepted', linkedToGbif: false })]);
    expect(d.advisory).toEqual([]);
    expect((await get(`/taxa/external/gbif/match?name=ab`, bot.token)).status).toBe(400);
    expect((await get(`/taxa/external/gbif/match?name=${SPname}&checklist=other`, bot.token)).status).toBe(400);
    expect((await get(`/taxa/external/gbif/match?name=${SPname}`, res.token)).status).toBe(403);
    expect((await get(`/taxa/${SP}`, bot.token)).body.data.status).toBe('accepted'); // lookup changed nothing
  });
  it('flags disagreements and weak matches instead of acting on them', async () => {
    setFetchForTests(respond(mockMatch({ synonym: true })) as unknown as typeof fetch);
    expect((await get(`/taxa/external/gbif/match?name=${SPname}`, bot.token)).body.data.advisory.join(' ')).toMatch(/synonym.*differs|differs/s);
    setFetchForTests(respond(mockMatch({ diagnostics: { matchType: 'FUZZY', confidence: 70 } })) as unknown as typeof fetch);
    const weak = (await get(`/taxa/external/gbif/match?name=${SPname}`, bot.token)).body.data;
    expect(weak.external.reliable).toBe(false); expect(weak.advisory.join(' ')).toMatch(/verify it manually/);
    setFetchForTests(respond({ diagnostics: { matchType: 'NONE', confidence: 100 }, classification: [] }) as unknown as typeof fetch);
    const none = (await get(`/taxa/external/gbif/match?name=${SPname}`, bot.token)).body.data;
    expect(none.external).toMatchObject({ matched: false, usageKey: null }); expect(none.advisory[0]).toMatch(/no match/);
  });
  it('fails safely when GBIF misbehaves: bad shape, rate limits, outages, timeouts, transient errors', async () => {
    setFetchForTests(respond({ leakedsecretfield: true }) as unknown as typeof fetch);
    const bad = await get(`/taxa/external/gbif/match?name=${SPname}`, bot.token);
    expect(bad.status).toBe(502); expect(bad.body.error.code).toBe('EXTERNAL_SERVICE_ERROR'); expect(JSON.stringify(bad.body)).not.toContain('leakedsecretfield');
    setFetchForTests(respond({}, 429) as unknown as typeof fetch);
    expect((await get(`/taxa/external/gbif/match?name=${SPname}`, bot.token)).status).toBe(503);
    let calls = 0; setFetchForTests((async () => { calls++; return new Response('down', { status: 500 }); }) as unknown as typeof fetch);
    expect((await get(`/taxa/external/gbif/match?name=${SPname}`, bot.token)).status).toBe(502); expect(calls).toBe(2); // one retry
    calls = 0; setFetchForTests((async () => { calls++; if (calls === 1) throw new TypeError('network down'); return new Response(JSON.stringify(mockMatch()), { status: 200 }); }) as unknown as typeof fetch);
    expect((await get(`/taxa/external/gbif/match?name=${SPname}`, bot.token)).status).toBe(200); expect(calls).toBe(2);
    setFetchForTests(((_u: unknown, init?: RequestInit) => new Promise((_, rej) => init?.signal?.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' }))))) as unknown as typeof fetch);
    const slow = await get(`/taxa/external/gbif/match?name=${SPname}`, bot.token);
    expect(slow.status).toBe(502); expect(slow.body.error.message).toMatch(/did not respond in time/);
    setFetchForTests(respond({}, 404) as unknown as typeof fetch);
    expect((await get(`/taxa/external/gbif/match?name=${SPname}`, bot.token)).status).toBe(502);
  });
  it('links a GBIF identifier only after server-side re-verification, and never overwrites', async () => {
    setFetchForTests(respond(mockMatch({}, `Adv${SPname.slice(3, 9)} rubra`)) as unknown as typeof fetch);
    const rubra = SPname.replace('alba', 'rubra');
    setFetchForTests(respond(mockMatch({}, rubra)) as unknown as typeof fetch);
    expect((await post(`/taxa/${SP2}/external-link/gbif`, res.token, { usageKey: '5WZLF' })).status).toBe(403);
    expect((await post(`/taxa/${SP2}/external-link/gbif`, bot.token, { usageKey: 'WRONG' })).status).toBe(422); // client claim does not match GBIF
    setFetchForTests(respond(mockMatch({ diagnostics: { matchType: 'FUZZY', confidence: 60 } }, rubra)) as unknown as typeof fetch);
    expect((await post(`/taxa/${SP2}/external-link/gbif`, bot.token, { usageKey: '5WZLF' })).status).toBe(422); // not reliable
    setFetchForTests(respond(mockMatch({}, rubra)) as unknown as typeof fetch);
    const before = (await get(`/taxa/${SP2}`, bot.token)).body.data;
    const ok = await post(`/taxa/${SP2}/external-link/gbif`, bot.token, { usageKey: '5WZLF', checklist: 'col' });
    expect(ok.status).toBe(201); expect(ok.body.data).toMatchObject({ usageKey: '5WZLF', source: 'GBIF', checklist: 'col', matchType: 'EXACT' });
    const after = (await get(`/taxa/${SP2}`, bot.token)).body.data;
    expect(after.externalRefs.gbif.usageKey).toBe('5WZLF'); expect(after.externalRefs.gbif.retrievedAt).toBeTruthy();
    expect({ ...after, externalRefs: null }).toEqual({ ...before, externalRefs: null }); // name, status, hierarchy untouched
    expect((await post(`/taxa/${SP2}/external-link/gbif`, bot.token, { usageKey: '5WZLF' })).status).toBe(409);
    expect((await post(`/taxa/00000000-0000-4000-8000-000000000000/external-link/gbif`, bot.token, { usageKey: 'x' })).status).toBe(404);
    const audit = await db.selectFrom('audit_logs').select('id').where('action', '=', 'taxon.external_linked').where('entity_id', '=', SP2).executeTakeFirst();
    expect(audit).toBeTruthy();
  });
});
