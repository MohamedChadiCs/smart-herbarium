import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { db, pool } from '../src/database/db';
import { actor, app, bearer, letters, makeHerbarium } from './helpers';

type A = Awaited<ReturnType<typeof actor>>;
let H: string, tech: A, bot: A, dir: A, res: A, noH: A, admin: A, stu: A;
let family: string, genus: string, S1: string, S2: string;
const ids: Record<string, string> = {};

const get = (u: string, t: string) => request(app).get(`/api/v1${u}`).set(bearer(t));
const post = (u: string, t: string, b?: object) => request(app).post(`/api/v1${u}`).set(bearer(t)).send(b ?? {});
const patch = (u: string, t: string, b: object) => request(app).patch(`/api/v1${u}`).set(bearer(t)).send(b);

async function mk(key: string, lat: number, lon: number, region: string, date: string, extra: object = {}) {
  const r = await post('/specimens', tech.token, { herbariumId: H, commonName: key, collection: { latitude: lat, longitude: lon, region, eventDate: date }, ...extra });
  expect(r.status).toBe(201); ids[key] = r.body.data.id; return r.body.data as { id: string; accessionCode: string; version: number };
}
async function identify(sid: string, taxonId: string) {
  const p = await post(`/specimens/${sid}/identifications`, tech.token, { taxonId });
  expect((await post(`/identifications/${p.body.data.id}/approve`, bot.token)).status).toBe(200);
}
const pts = async (q: string, t: string) => (await get(`/gis/specimens?${q}&herbariumId=${H}`, t)).body.data;
const acc: Record<string, string> = {};

beforeAll(async () => {
  H = await makeHerbarium();
  tech = await actor('technician', H); bot = await actor('botanist', H); dir = await actor('director', H); res = await actor('researcher', H);
  stu = await actor('student', H); noH = await actor('researcher'); admin = await actor('system_admin');
  const tag = letters(6); const t = async (rank: string, name: string, parentId?: string) => (await post('/taxa', bot.token, { rank, scientificName: name, parentId })).body.data.id as string;
  family = await t('family', `Geo${tag}aceae`); genus = await t('genus', `Geo${tag}`, family); S1 = await t('species', `Geo${tag} alba`, genus); S2 = await t('species', `Geo${tag} rubra`, genus);

  const A1 = await mk('A1', 36.19, 5.41, 'Setif', '2019-05-01'); const A2 = await mk('A2', 36.19, 5.42, 'Setif', '2019-06-01');
  const A3 = await mk('A3', 36.2, 5.41, 'Setif', '2019-07-01', { commonName: '=1+1' }); const B1 = await mk('B1', 35.7, 4.54, "M'Sila", '2024-03-01');
  const B2 = await mk('B2', 35.71, 4.55, "M'Sila", '2024-04-01'); const R1 = await mk('R1', 36.9, 7.1, 'Batna', '2022-02-01');
  const E = await mk('E', 36.5, 6.5, 'Tipaza', '2021-01-01');
  Object.assign(acc, { A1: A1.accessionCode, A2: A2.accessionCode, A3: A3.accessionCode });
  await identify(A1.id, S1); await identify(A2.id, S2); await identify(B1.id, S1); await identify(B2.id, S1); await identify(R1.id, S2);
  await patch(`/specimens/${A1.id}`, bot.token, { version: A1.version + 0, visibility: 'public' }).then(async (r) => expect(r.status).toBe(200));
  const r1 = (await get(`/specimens/${R1.id}`, bot.token)).body.data;
  expect((await patch(`/specimens/${R1.id}`, bot.token, { version: r1.version, visibility: 'public', restrictedCoordinates: true })).status).toBe(200);
  expect((await post(`/specimens/${E.id}/archive`, dir.token, { reason: 'test archive' })).status).toBe(200);
  await post(`/specimens/${A3.id}/identifications`, tech.token, { taxonId: S1 }); // pending proposal
  expect((await post('/conservation/records', tech.token, { specimenId: A2.id, kind: 'inspection', condition: 'poor' })).status).toBe(201);
});
afterAll(async () => { await pool.end(); });

describe('GIS visibility and coordinate protection', () => {
  it('shows each viewer only what the coordinate policy allows', async () => {
    const m = await pts('mode=points', res.token);
    expect(m.total).toBe(5); // the restricted specimen is hidden from a member without edit rights; the archived one is not mapped
    expect(m.points.find((p: { accessionCode: string }) => p.accessionCode === acc.A1)).toMatchObject({ latitude: 36.19, longitude: 5.41, precision: 'exact' });
    const s = await pts('mode=points', tech.token);
    expect(s.total).toBe(6); // staff additionally see the restricted one (exact); the archived specimen is not mapped
    expect(s.points.some((p: { latitude: number }) => p.latitude === 36.9)).toBe(true);
    const pub = await pts('mode=points', noH.token);
    expect(pub.total).toBe(1);
    expect(pub.points[0]).toMatchObject({ accessionCode: acc.A1, latitude: 36.2, longitude: 5.4, precision: 'generalised' });
    expect(JSON.stringify(pub)).not.toContain('36.19');
  });
  it('cannot be used to probe hidden locations through radius, bbox or aggregates', async () => {
    expect((await pts('mode=points&near=7.1,36.9,5', noH.token)).total).toBe(0);
    expect((await pts('mode=points&near=7.1,36.9,5', res.token)).total).toBe(0);
    expect((await pts('mode=points&near=7.1,36.9,5', tech.token)).total).toBe(1);
    expect((await pts('mode=points&bbox=7.0,36.8,7.2,37.0', noH.token)).total).toBe(0);
    const d = (await get(`/gis/density?cellSize=0.1&herbariumId=${H}`, noH.token)).body.data;
    expect(d.cells.reduce((s: number, c: { specimens: number }) => s + c.specimens, 0)).toBe(1);
    const prox = (await pts('mode=points&near=5.4,36.2,1', noH.token)); // generalised point is 36.2,5.4
    expect(prox.total).toBe(1);
  });
  it('supports bbox, filters, clustering and validation', async () => {
    expect((await pts('mode=points&bbox=5.0,36.0,6.0,36.5', res.token)).total).toBe(3);
    expect((await pts('mode=points&taxonId=' + S1, res.token)).total).toBe(3);
    expect((await pts('mode=points&familyId=' + family, res.token)).total).toBe(4);
    expect((await pts('mode=points&genusId=' + genus, res.token)).total).toBe(4);
    expect((await pts('mode=points&collectedFrom=2024-01-01', res.token)).total).toBe(2);
    expect((await pts('mode=points&region=setif', res.token)).total).toBe(3);
    const c = await pts('mode=clusters&zoom=2', res.token);
    expect(c.mode).toBe('clusters');
    expect(c.clusters.reduce((s: number, x: { count: number }) => s + x.count, 0)).toBe(5);
    expect((await pts('zoom=8', res.token)).mode).toBe('points'); // small result sets are returned as points
    for (const bad of ['bbox=1,2,3', 'bbox=10,0,5,5', 'zoom=25', 'near=1,2,-5', 'taxonId=nope']) expect((await get(`/gis/specimens?${bad}`, res.token)).status).toBe(400);
    expect((await get(`/gis/specimens?taxonId=00000000-0000-4000-8000-000000000000`, res.token)).status).toBe(404);
    expect((await request(app).get('/api/v1/gis/specimens')).status).toBe(401);
    expect((await get('/gis/specimens?mode=points', stu.token)).status).toBe(200);
  });
});

describe('GIS analysis', () => {
  it('computes density and species richness from visible points', async () => {
    const d = (await get(`/gis/density?cellSize=0.5&herbariumId=${H}`, res.token)).body.data;
    expect(d.cells.reduce((s: number, c: { specimens: number }) => s + c.specimens, 0)).toBe(5);
    const setif = d.cells.find((c: { specimens: number }) => c.specimens === 3);
    expect(setif.speciesRichness).toBe(2);
    expect(d.note).toMatch(/not where species occur/);
    expect((await get('/gis/density?cellSize=0.3', res.token)).status).toBe(400);
  });
  it('compares regions and periods without presenting effort as change', async () => {
    const r = (await get(`/gis/regions?herbariumId=${H}`, res.token)).body.data;
    expect(r.find((x: { region: string }) => x.region === 'Setif')).toMatchObject({ specimens: 3, speciesRichness: 2, genera: 1, families: 1 });
    expect(r.find((x: { region: string }) => x.region === "M'Sila")).toMatchObject({ specimens: 2, speciesRichness: 1 });
    const pubRegions = (await get(`/gis/regions?herbariumId=${H}`, noH.token)).body.data;
    expect(pubRegions.map((x: { region: string }) => x.region).sort()).toEqual(['Batna', 'Setif']);
    const cmp = (await get(`/gis/compare-periods?fromA=2019-01-01&toA=2019-12-31&fromB=2024-01-01&toB=2024-12-31&herbariumId=${H}`, res.token)).body.data;
    expect(cmp.regions.find((x: { region: string }) => x.region === 'Setif')).toMatchObject({ specimensA: 3, specimensB: 0, speciesA: 2 });
    expect(cmp.regions.find((x: { region: string }) => x.region === "M'Sila")).toMatchObject({ specimensA: 0, specimensB: 2, speciesOnlyInB: 1 });
    expect(cmp.note).toMatch(/collecting effort/);
    expect((await get('/gis/compare-periods?fromA=2020-01-01&toA=2019-01-01&fromB=2024-01-01&toB=2024-12-31', res.token)).status).toBe(400);
  });
  it('reports sampling coverage honestly, including the empty case', async () => {
    const c = (await get(`/gis/coverage?cellSize=0.5&herbariumId=${H}`, res.token)).body.data;
    expect(c.coveragePercent).toBeGreaterThan(0); expect(c.coveragePercent).toBeLessThanOrEqual(100);
    expect(c.occupiedCells).toBeLessThanOrEqual(c.totalCells); expect(c.note).toMatch(/not a biological estimate/);
    const none = (await get('/gis/coverage?region=zzzz', res.token)).body.data;
    expect(none).toMatchObject({ specimens: 0, coveragePercent: null });
  });
  it('keeps observed, known and modelled distribution strictly separate', async () => {
    const d = (await get(`/gis/distribution?taxonId=${S1}`, res.token)).body.data;
    expect(d.layers.observedCollectionLocations).toMatchObject({ available: true, specimens: 3 });
    expect(d.layers.knownDistribution.available).toBe(false); expect(d.layers.modelledDistribution.available).toBe(false);
    expect(d.layers.knownDistribution.reason).toMatch(/No external distribution source/);
    expect(d.disclaimer).toMatch(/not evidence of the complete range/);
    expect((await get(`/gis/distribution?taxonId=${genus}`, res.token)).body.data.layers.observedCollectionLocations.specimens).toBe(4); // descendants included
    expect((await get(`/gis/distribution?taxonId=${genus}`, noH.token)).body.data.layers.observedCollectionLocations.specimens).toBe(1);
    expect((await get('/gis/distribution', res.token)).status).toBe(400);
  });
});

describe('analytics', () => {
  it('computes administrative indicators from live data with documented definitions', async () => {
    const o = (await get('/analytics/overview', dir.token)).body.data;
    expect(o.empty).toBe(false);
    expect(o.specimens).toMatchObject({ total: 7, active: 6, archived: 1, awaitingIdentification: 0, awaitingVerification: 1, onLoan: 0, needingConservation: 1, inspectionDue: 5, unlocated: 6 });
    expect(o.loans.overdue).toBe(0); expect(o.storage.utilizationPercent).toBeNull();
    expect(o.definitions.needingConservation).toMatch(/poor or critical/);
    expect((await get('/analytics/overview', tech.token)).status).toBe(403);
  });
  it('returns meaningful empty states instead of invented numbers', async () => {
    for (const k of ['overview', 'taxonomy', 'collections']) expect((await get(`/analytics/${k}`, noH.token)).body.data.empty).toBe(true);
    const o = (await get('/analytics/overview', noH.token)).body.data;
    expect(Object.values(o.specimens).every((v) => v === 0)).toBe(true);
    expect((await get('/analytics/research', noH.token)).body.data.empty).toBe(true);
    expect((await get('/analytics/research', stu.token)).status).toBe(403); // students have no analytics permission
    expect((await get('/analytics/overview', admin.token)).body.data.empty).toBe(true); // no herbarium scope: no collection data
  });
  it('counts taxa from approved identifications only', async () => {
    const t = (await get('/analytics/taxonomy', dir.token)).body.data;
    expect(t.recordedInCollection).toEqual({ families: 1, genera: 1, species: 2 });
    expect(t.specimensPerFamily[0]).toMatchObject({ name: expect.stringContaining('aceae'), specimens: 5 });
    expect(t.identification).toMatchObject({ activeSpecimens: 6, identified: 5, percent: 83.3 });
    expect(t.taxonomicTree.acceptedTaxaByRank.species).toBeGreaterThanOrEqual(2);
  });
  it('summarises collections by region, year and condition', async () => {
    const c = (await get('/analytics/collections', dir.token)).body.data;
    expect(c.specimensByRegion).toEqual([{ region: 'Setif', specimens: 3 }, { region: "M'Sila", specimens: 2 }, { region: 'Batna', specimens: 1 }]);
    expect(c.specimensByCollectionYear).toEqual([{ year: 2019, specimens: 3 }, { year: 2022, specimens: 1 }, { year: 2024, specimens: 2 }]);
    expect(c.conditionCounts.poor).toBe(1);
    expect(c.geographicCoverage).toMatchObject({ specimensWithCoordinates: 6, activeSpecimens: 6, regions: 3 });
    expect(c.registrationsByYear.reduce((s: number, y: { specimens: number }) => s + y.specimens, 0)).toBe(7);
  });
  it('summarises research activity for the projects a user belongs to', async () => {
    const p = (await post('/research/projects', res.token, { title: `Analytics project ${letters(5)}` })).body.data;
    await post(`/research/projects/${p.id}/specimens`, res.token, { specimenId: ids.A1 });
    await post('/observations', res.token, { specimenId: ids.A1, projectId: p.id, categoryCode: 'morphological', description: 'Leaves ovate, glabrous' });
    const r = (await get('/analytics/research', res.token)).body.data;
    expect(r).toMatchObject({ empty: false, projectsByStatus: { planning: 1 }, observationsByStatus: { unverified: 1 }, publications: 0, activeMembers: 1 });
    expect(r.observationsByCategory[0]).toEqual({ category: 'Morphological', observations: 1 });
    expect(r.observationsPerMonth).toHaveLength(1);
    expect((await get('/analytics/research', admin.token)).body.data.scope).toMatch(/all projects/);
  });
});

describe('reports', () => {
  it('generates every report type as CSV and PDF for authorised users, with auditing', async () => {
    const types = (await get('/reports/types', dir.token)).body.data as string[];
    expect(types).toHaveLength(7);
    for (const type of types) {
      const c = await post('/reports', dir.token, { type, format: 'csv', herbariumId: H });
      expect(c.status, type).toBe(200); expect(c.headers['content-type']).toMatch(/text\/csv/);
      const p = await post('/reports', dir.token, { type, format: 'pdf', herbariumId: H });
      expect(p.status, type).toBe(200); expect(p.body.subarray(0, 4).toString()).toBe('%PDF');
    }
    const audit = await db.selectFrom('audit_logs').select('id').where('action', '=', 'report.generated').where('actor_id', '=', dir.id).executeTakeFirst();
    expect(audit).toBeTruthy();
  });
  it('contains real rows, scopes to the herbarium, and neutralises spreadsheet formulas', async () => {
    const inv = (await post('/reports', dir.token, { type: 'specimen_inventory', format: 'csv', herbariumId: H })).text.split('\r\n').filter(Boolean);
    expect(inv).toHaveLength(8); // header + 7 specimens (including the archived one)
    expect(inv.find((l) => l.includes(acc.A3!))).toContain("'=1+1");
    const geo = (await post('/reports', dir.token, { type: 'geographical_summary', format: 'csv', herbariumId: H })).text.split('\r\n').filter(Boolean);
    expect(geo.length).toBe(1 + 3); // header + Setif, M'Sila, Batna (archived specimens are not part of the active collection)
    const stats = (await post('/reports', dir.token, { type: 'collection_statistics', format: 'csv', herbariumId: H })).text;
    expect(stats).toContain('Totals,Archived,1');
  });
  it('enforces permission and herbarium scope and validates input', async () => {
    expect((await post('/reports', res.token, { type: 'loans', herbariumId: H })).status).toBe(403);
    expect((await post('/reports', tech.token, { type: 'loans', herbariumId: H })).status).toBe(403);
    expect((await post('/reports', admin.token, { type: 'loans', herbariumId: H })).status).toBe(403); // permission but no herbarium access
    expect((await post('/reports', dir.token, { type: 'nonsense', herbariumId: H })).status).toBe(400);
    expect((await post('/reports', dir.token, { type: 'loans' })).status).toBe(400);
    expect((await post('/reports', dir.token, { type: 'loans', herbariumId: H, extra: 1 })).status).toBe(400);
    expect((await request(app).post('/api/v1/reports').send({})).status).toBe(401);
  });
});
