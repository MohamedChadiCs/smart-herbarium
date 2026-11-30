// Latency check against a loaded database (see scripts/perf-load.sql). Not part of the normal test run.
process.env.RATE_LIMIT_ENABLED = 'false';
import request from 'supertest';
const { buildApp } = await import('../src/app');
const { db, pool } = await import('../src/database/db');
const app = buildApp();
const PW = process.env.SEED_DEMO_PASSWORD!;
const login = async (email: string) => (await request(app).post('/api/v1/auth/login').send({ email, password: PW })).body.data.accessToken as string;
const bot = await login('botanist@demo.example'), dir = await login('director@demo.example');
const fam = (await db.selectFrom('taxa').select('id').where('scientific_name', '=', 'Fam7aceae').executeTakeFirstOrThrow()).id;
const genus = (await db.selectFrom('taxa').select('id').where('scientific_name', '=', 'Gen7x3').executeTakeFirstOrThrow()).id;
const herb = (await db.selectFrom('herbaria').select('id').where('code', '=', 'HERB').executeTakeFirstOrThrow()).id;
const qr = (await db.selectFrom('specimen_codes').select('code_value').where('scheme', '=', 'qr').offset(54321).limit(1).executeTakeFirstOrThrow()).code_value;
const pubQr = (await db.selectFrom('specimen_codes as c').innerJoin('specimens as s', 's.id', 'c.specimen_id').select('c.code_value').where('s.visibility', '=', 'public').where('c.scheme', '=', 'qr').limit(1).executeTakeFirstOrThrow()).code_value;
const sid = (await db.selectFrom('specimens').select('id').offset(777).limit(1).executeTakeFirstOrThrow()).id;
const cond = (field: string, operator: string, value: unknown) => ({ type: 'condition', field, operator, value });

type Sc = { name: string; n?: number; run: () => Promise<{ status: number; bytes: number }> };
const g = (u: string, t = bot) => async () => { const r = await request(app).get(`/api/v1${u}`).set('Authorization', `Bearer ${t}`); return { status: r.status, bytes: JSON.stringify(r.body ?? '').length || (r.text?.length ?? 0) }; };
const p = (u: string, b: object, t = bot) => async () => { const r = await request(app).post(`/api/v1${u}`).set('Authorization', `Bearer ${t}`).send(b); return { status: r.status, bytes: r.text?.length ?? 0 }; };
const scenarios: Sc[] = [
  { name: 'list: page 1 (sort accession desc)', run: g('/specimens?pageSize=25') },
  { name: 'list: page 2000 (deep offset)', run: g('/specimens?pageSize=25&page=2000') },
  { name: 'list: q = exact accession', run: g('/specimens?q=HER-2026-050000') },
  { name: 'list: q = common name', run: g('/specimens?q=Plant%205000') },
  { name: 'list: q = scientific name', run: g('/specimens?q=Gen7x3') },
  { name: 'list: family filter', run: g(`/specimens?familyId=${fam}`) },
  { name: 'list: region filter', run: g('/specimens?region=Region%207') },
  { name: 'list: unidentified', run: g('/specimens?identification=unidentified') },
  { name: 'list: sort by scientific name', run: g('/specimens?sort=scientificName&order=asc') },
  { name: 'specimen detail', run: g(`/specimens/${sid}`) },
  { name: 'scan: resolve QR', run: g(`/scan?value=${qr}`) },
  { name: 'public: resolve QR', run: async () => { const r = await request(app).get(`/api/v1/public/specimens/${pubQr}`); return { status: r.status, bytes: r.text.length }; } },
  { name: 'gis: points, small bbox', run: g('/gis/specimens?bbox=2,33,2.5,33.5&zoom=10') },
  { name: 'gis: whole region (auto -> clusters)', run: g('/gis/specimens?bbox=-2,30,8,37&zoom=5') },
  { name: 'gis: density 0.5 deg', run: g('/gis/density?cellSize=0.5') },
  { name: 'gis: regions', run: g('/gis/regions') },
  { name: 'gis: coverage', run: g('/gis/coverage?cellSize=0.5') },
  { name: 'gis: distribution (genus)', run: g(`/gis/distribution?taxonId=${genus}`) },
  { name: 'search: family + year + condition', run: p('/search/run', { query: { type: 'group', op: 'and', children: [cond('family', 'eq', fam), cond('collectionYear', 'between', [2005, 2020]), cond('physicalCondition', 'neq', 'critical')] } }) },
  { name: 'search: taxon (descendants) + region', run: p('/search/run', { query: { type: 'group', op: 'and', children: [cond('taxon', 'eq', genus), cond('region', 'contains', 'Region 1')] } }) },
  { name: 'search: collector/photo/status mix', run: p('/search/run', { query: { type: 'group', op: 'or', children: [cond('identificationStatus', 'eq', 'pending'), cond('hasPhoto', 'eq', true)] } }) },
  { name: 'analytics: overview', run: g('/analytics/overview') },
  { name: 'analytics: taxonomy', run: g('/analytics/taxonomy') },
  { name: 'analytics: collections', run: g('/analytics/collections') },
  { name: 'duplicate-check (probe)', run: p('/specimens/duplicate-check', { herbariumId: herb, fieldNumber: 'F-12345', collection: { eventDate: '2010-05-05', latitude: 33, longitude: 2, collectors: ['A Person'] } }) },
  { name: 'export CSV (family, ~2.5k rows)', n: 5, run: g(`/specimens/export.csv?familyId=${fam}`, dir) },
  { name: 'report: specimen inventory CSV (100k rows)', n: 2, run: p('/reports', { type: 'specimen_inventory', format: 'csv', herbariumId: herb }, dir) },
  { name: 'darwin core validate (public scope, ~4k rows)', n: 3, run: g(`/exports/darwin-core?herbariumId=${herb}&scope=public&format=validate`, dir) },
  { name: 'darwin core validate (all, 80k > 50k limit)', n: 1, run: g(`/exports/darwin-core?herbariumId=${herb}&scope=all&format=validate`, dir) },
];

const pct = (a: number[], q: number) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(q * a.length))]!;
console.log(`${'scenario'.padEnd(46)} ${'status'.padStart(6)} ${'p50 ms'.padStart(8)} ${'p95 ms'.padStart(8)} ${'max ms'.padStart(8)} ${'KB'.padStart(7)}`);
for (const s of scenarios) {
  const times: number[] = []; let last = { status: 0, bytes: 0 };
  await s.run(); // warm-up
  for (let i = 0; i < (s.n ?? 15); i++) { const t = performance.now(); last = await s.run(); times.push(performance.now() - t); }
  console.log(`${s.name.padEnd(46)} ${String(last.status).padStart(6)} ${pct(times, 0.5).toFixed(0).padStart(8)} ${pct(times, 0.95).toFixed(0).padStart(8)} ${Math.max(...times).toFixed(0).padStart(8)} ${(last.bytes / 1024).toFixed(0).padStart(7)}`);
}
await pool.end();
