import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { db, pool } from '../src/database/db';
import { hashPassword } from '../src/utils/security';
import { actor, app, bearer, grantAccess, letters, loginAs, makeHerbarium, PASSWORD } from './helpers';

type A = Awaited<ReturnType<typeof actor>>;
let instA: string, instB: string, H_A: string, H_B: string;
let dirA: A, techA: A, botA: A, botB: A, stuA: A, resA: A, admin: A;
let speciesId: string;

const get = (u: string, t: string) => request(app).get(`/api/v1${u}`).set(bearer(t));
const post = (u: string, t: string, b?: object) => request(app).post(`/api/v1${u}`).set(bearer(t)).send(b ?? {});
const patch = (u: string, t: string, b: object) => request(app).patch(`/api/v1${u}`).set(bearer(t)).send(b);
const put = (u: string, t: string, b: object) => request(app).put(`/api/v1${u}`).set(bearer(t)).send(b);

async function makeInstUser(role: string, institutionId: string | null, herbariumId?: string) {
  const email = `${role}-${crypto.randomUUID().slice(0, 8)}@test.example`;
  const u = await db
    .insertInto('users')
    .values({
      email,
      password_hash: await hashPassword(PASSWORD),
      full_name: `Test ${role}`,
      status: 'active',
      institution_id: institutionId,
      locked_until: null,
      last_login_at: null,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  const r = await db.selectFrom('roles').select('id').where('code', '=', role).executeTakeFirstOrThrow();
  await db.insertInto('user_roles').values({ user_id: u.id, role_id: r.id, assigned_by: null }).execute();
  if (herbariumId) await grantAccess(u.id, herbariumId);
  const { token } = await loginAs(email);
  return { id: u.id, email, token: token! };
}

beforeAll(async () => {
  const tagA = letters(5).toUpperCase();
  const tagB = letters(5).toUpperCase();
  instA = (await db.insertInto('institutions').values({ name: `Inst ${tagA}`, code: `IA${tagA}` }).returning('id').executeTakeFirstOrThrow()).id;
  instB = (await db.insertInto('institutions').values({ name: `Inst ${tagB}`, code: `IB${tagB}` }).returning('id').executeTakeFirstOrThrow()).id;
  H_A = (await db.insertInto('herbaria').values({ institution_id: instA, name: `Herbarium ${tagA}`, code: 'HA', accession_prefix: 'HA' }).returning('id').executeTakeFirstOrThrow()).id;
  H_B = (await db.insertInto('herbaria').values({ institution_id: instB, name: `Herbarium ${tagB}`, code: 'HB', accession_prefix: 'HB' }).returning('id').executeTakeFirstOrThrow()).id;

  dirA = await makeInstUser('director', instA, H_A);
  techA = await makeInstUser('technician', instA, H_A);
  botA = await makeInstUser('botanist', instA, H_A);
  botB = await makeInstUser('botanist', instB, H_B);
  stuA = await makeInstUser('student', instA, H_A);
  resA = await makeInstUser('researcher', instA, H_A);
  admin = await actor('system_admin');

  const txTag = letters(6);
  const fam = (await post('/taxa', botA.token, { rank: 'family', scientificName: `Wf${txTag}aceae` })).body.data.id as string;
  const gen = (await post('/taxa', botA.token, { rank: 'genus', scientificName: `Wf${txTag}`, parentId: fam })).body.data.id as string;
  speciesId = (await post('/taxa', botA.token, { rank: 'species', scientificName: `Wf${txTag} vera`, parentId: gen, authorship: 'L.' })).body.data.id as string;
});

afterAll(async () => {
  await pool.end();
});

describe('1. Digitisation workflow', () => {
  it('tracks specimens across all 6 stages, enforces self-verification prohibition, and computes progress', async () => {
    const sp = (await post('/specimens', techA.token, { herbariumId: H_A, commonName: 'Digitisation leaf' })).body.data as { id: string; accessionCode: string };
    expect((await get(`/specimens/${sp.id}`, techA.token)).body.data.digitisationStatus).toBe('not_digitised');

    expect((await post(`/specimens/${sp.id}/digitisation/transition`, techA.token, { targetStage: 'published' })).status).toBe(422);
    expect((await post(`/specimens/${sp.id}/digitisation/transition`, techA.token, { targetStage: 'pending_digitisation' })).status).toBe(200);
    expect((await post(`/specimens/${sp.id}/digitisation/transition`, techA.token, { targetStage: 'photographing' })).status).toBe(200);
    expect((await post(`/specimens/${sp.id}/digitisation/transition`, botA.token, { targetStage: 'metadata_verification' })).status).toBe(200);

    // Self-verification is forbidden even with digitisation:verify permission
    expect((await post(`/specimens/${sp.id}/digitisation/transition`, botA.token, { targetStage: 'digitised' })).status).toBe(403);

    // Another verifier (director) verifies -> digitised, then botanist/director publishes -> published + public visibility
    expect((await post(`/specimens/${sp.id}/digitisation/transition`, dirA.token, { targetStage: 'digitised' })).status).toBe(200);
    expect((await post(`/specimens/${sp.id}/digitisation/transition`, dirA.token, { targetStage: 'published' })).status).toBe(200);

    const updated = (await get(`/specimens/${sp.id}`, dirA.token)).body.data;
    expect(updated.digitisationStatus).toBe('published');
    expect(updated.visibility).toBe('public');

    const hist = (await get(`/specimens/${sp.id}/digitisation/history`, dirA.token)).body.data as { toStage: string }[];
    expect(hist.map((h) => h.toStage)).toEqual(['published', 'digitised', 'metadata_verification', 'photographing', 'pending_digitisation']);

    const sum = (await get(`/digitisation/summary?herbariumId=${H_A}`, dirA.token)).body.data;
    expect(sum.byStage.published).toBeGreaterThanOrEqual(1);
    expect(sum.completionPercent).toBeGreaterThan(0);

    // Unpublishing requires a note
    expect((await post(`/specimens/${sp.id}/digitisation/transition`, dirA.token, { targetStage: 'digitised' })).status).toBe(422);
    expect((await post(`/specimens/${sp.id}/digitisation/transition`, dirA.token, { targetStage: 'digitised', note: 'Rechecking label' })).status).toBe(200);
  });
});

describe('2. Environmental monitoring', () => {
  it('tracks temperature, humidity, storage conditions, inspection dates, and auto-alerts within scope', async () => {
    const types = (await post('/storage/types/defaults', techA.token, { herbariumId: H_A })).body.data as { id: string; levelOrder: number }[];
    const room = (await post('/storage/units', techA.token, { herbariumId: H_A, typeId: types[0]!.id, code: `VR-${letters(3)}` })).body.data.id as string;

    // Configure unit thresholds
    const th = await patch(`/conservation/environment/units/${room}/thresholds`, techA.token, {
      targetTempMin: 16,
      targetTempMax: 21,
      targetHumidityMin: 35,
      targetHumidityMax: 50,
      inspectionIntervalDays: 14,
    });
    expect(th.status).toBe(200);

    // Out-of-range reading should trigger temperature_high, humidity_high, and storage_condition_risk
    const bad = await post('/conservation/environment/readings', techA.token, {
      herbariumId: H_A,
      storageUnitId: room,
      temperatureC: 27.5,
      humidityPct: 68.0,
      storageCondition: 'critical',
      inspectedOn: '2025-01-01',
      nextInspectionDue: '2025-01-15',
      notes: 'Dehumidifier fault',
    });
    expect(bad.status).toBe(201);
    expect(bad.body.data.alertsGenerated.map((a: { alertType: string }) => a.alertType).sort()).toEqual([
      'humidity_high',
      'storage_condition_risk',
      'temperature_high',
    ]);

    const alertId = bad.body.data.alertsGenerated[0].id as string;
    expect((await post(`/conservation/environment/alerts/${alertId}/acknowledge`, techA.token, {})).status).toBe(200);
    expect((await post(`/conservation/environment/alerts/${alertId}/resolve`, techA.token, { note: 'Fixed HVAC' })).status).toBe(200);

    const ov = (await get(`/conservation/environment/overview?herbariumId=${H_A}`, dirA.token)).body.data;
    expect(ov.metrics.overdueInspections).toBeGreaterThanOrEqual(1);
    expect(ov.metrics.openAlerts).toBeGreaterThanOrEqual(2);

    // Botanist from Institution B cannot read Institution A's environmental alerts or log there
    expect((await get(`/conservation/environment/alerts?herbariumId=${H_A}`, botB.token)).status).toBe(403);
    expect((await post('/conservation/environment/readings', botB.token, {
      herbariumId: H_A,
      temperatureC: 20,
      humidityPct: 45,
      storageCondition: 'optimal',
    })).status).toBe(403);
  });
});

describe('3. Scientific data quality & validation', () => {
  it('validates names, dates, coordinates, collectors, duplicates, and metadata, and gates strict Darwin Core exports', async () => {
    const clean = (await post('/specimens', techA.token, {
      herbariumId: H_A,
      fieldNumber: `Q-${letters(4)}`,
      commonName: 'Valid specimen',
      preservationMethod: 'Pressed',
      preservationDate: '2024-06-01',
      physicalCondition: 'excellent',
      collection: {
        eventDate: '2024-05-15',
        locality: 'Cedar forest',
        region: 'Batna',
        habitat: 'Montane forest',
        latitude: 35.56,
        longitude: 6.17,
        coordinateUncertaintyM: 25,
        collectors: ['Dr. Nadia Botanist'],
      },
    })).body.data as { id: string; accessionCode: string; version: number };

    // Approve identification cleanly via second botanist / self-proposed by techA approved by botA
    const prop = (await post(`/specimens/${clean.id}/identifications`, techA.token, { taxonId: speciesId })).body.data as { id: string };
    expect((await post(`/identifications/${prop.id}/approve`, botA.token, {})).status).toBe(200);

    const incomplete = (await post('/specimens', techA.token, {
      herbariumId: H_A,
      collection: {
        eventDate: '2099-01-01', // future date error
        latitude: 0,
        longitude: 0, // (0, 0) coordinate error
        collectors: ['unknown'], // placeholder collector warning
      },
    })).body.data as { id: string; accessionCode: string };

    const qClean = (await get(`/specimens/${clean.id}/quality`, botA.token)).body.data;
    expect(qClean.exportReady).toBe(true);
    expect(qClean.errorCount).toBe(0);

    const qBad = (await get(`/specimens/${incomplete.id}/quality`, botA.token)).body.data;
    expect(qBad.exportReady).toBe(false);
    const codes = qBad.issues.map((i: { code: string }) => i.code);
    expect(codes).toEqual(expect.arrayContaining([
      'missing_identification',
      'future_collection_date',
      'zero_island_coordinates',
      'invalid_collector_name',
      'missing_preservation_metadata',
    ]));

    // Strict Darwin Core export excludes incomplete / error-containing records even if identified
    const propBad = (await post(`/specimens/${incomplete.id}/identifications`, techA.token, { taxonId: speciesId })).body.data as { id: string };
    expect((await post(`/identifications/${propBad.id}/approve`, botA.token, {})).status).toBe(200);
    const valStrict = (await get(`/exports/darwin-core?herbariumId=${H_A}&scope=all&format=validate&strictQuality=true`, dirA.token)).body.data;
    expect(valStrict.issues.some((i: { accessionCode: string; problem: string }) => i.accessionCode === incomplete.accessionCode && i.problem.includes('invalid (0, 0) coordinates'))).toBe(true);

    const batch = await post('/quality/validate', botA.token, { herbariumId: H_A });
    expect(batch.status).toBe(200);
    expect(batch.body.data.validated).toBeGreaterThanOrEqual(2);
  });
});

describe('4. Granular security, scope & visibility rules', () => {
  it('prevents Directors from automatically accessing private research projects', async () => {
    const priv = (await post('/research/projects', resA.token, { title: `Secret Flora ${letters(5)}`, visibility: 'private' })).body.data as { id: string };
    const pub = (await post('/research/projects', resA.token, { title: `Internal Flora ${letters(5)}`, visibility: 'internal' })).body.data as { id: string };

    expect((await get(`/research/projects/${priv.id}`, dirA.token)).status).toBe(404);
    expect((await get(`/research/projects/${pub.id}`, dirA.token)).status).toBe(200);
    expect((await get(`/research/projects/${priv.id}`, admin.token)).status).toBe(200);
  });

  it('prevents Botanists from accessing other institutions specimens even with stray grant rows', async () => {
    const spB = (await post('/specimens', botB.token, { herbariumId: H_B, commonName: 'Private InstB' })).body.data as { id: string };
    // Even if a DB row exists in user_herbarium_access for H_B, instA assignment isolates botA from instB!
    await grantAccess(botA.id, H_B);
    expect((await get(`/specimens/${spB.id}`, botA.token)).status).toBe(404);
    expect((await post(`/specimens/${spB.id}/identifications`, botA.token, { taxonId: speciesId })).status).toBe(404);
  });

  it('allows Technicians to manage storage only in authorised herbaria', async () => {
    expect((await post('/storage/types/defaults', techA.token, { herbariumId: H_B })).status).toBe(403);
    const foreignH = await makeHerbarium();
    expect((await post('/storage/units', techA.token, { herbariumId: foreignH, typeId: crypto.randomUUID(), code: 'X' })).status).toBe(403);
  });

  it('restricts Students to observations inside projects they actively belong to', async () => {
    const sp = (await post('/specimens', techA.token, { herbariumId: H_A, commonName: 'Student obs target' })).body.data as { id: string };
    const p = (await post('/research/projects', resA.token, { title: `Student Study ${letters(5)}`, visibility: 'private' })).body.data as { id: string };
    await post(`/research/projects/${p.id}/specimens`, resA.token, { specimenId: sp.id });

    // Standalone observation denied
    expect((await post('/observations', stuA.token, { specimenId: sp.id, categoryCode: 'morphological', description: 'Leaf shape' })).status).toBe(403);
    // Non-member project denied
    expect((await post('/observations', stuA.token, { specimenId: sp.id, projectId: p.id, categoryCode: 'morphological', description: 'Leaf shape' })).status).toBe(404);

    // Join as contributor -> allowed
    await post(`/research/projects/${p.id}/members`, resA.token, { userId: stuA.id, role: 'contributor' });
    await post(`/research/projects/${p.id}/invitation/accept`, stuA.token, {});
    const created = await post('/observations', stuA.token, { specimenId: sp.id, projectId: p.id, categoryCode: 'morphological', description: 'Leaf margins serrate' });
    expect(created.status).toBe(201);

    // Removing student revokes project observation access
    await request(app).delete(`/api/v1/research/projects/${p.id}/members/${stuA.id}`).set(bearer(resA.token));
    expect((await get(`/observations/${created.body.data.id}`, stuA.token)).status).toBe(404);
  });

  it('scopes Collection Managers to manage collections only within their assigned institution', async () => {
    const ownHerb = await post('/herbaria', dirA.token, {
      institutionId: instA,
      name: `Managed Annex ${letters(4)}`,
      code: `ANX${letters(3).toUpperCase()}`,
      accessionPrefix: 'ANX',
    });
    expect(ownHerb.status).toBe(201);
    expect((await patch(`/herbaria/${ownHerb.body.data.id}`, dirA.token, { name: 'Updated Annex Name' })).status).toBe(200);

    // Cross-institution herbarium creation & editing forbidden
    expect((await post('/herbaria', dirA.token, {
      institutionId: instB,
      name: 'Cross Inst Herbarium',
      code: `X${letters(4).toUpperCase()}`,
      accessionPrefix: 'XHB',
    })).status).toBe(403);
    expect((await patch(`/herbaria/${H_B}`, dirA.token, { name: 'Hijacked InstB' })).status).toBe(403);

    // Managing user collection access is also institution-scoped
    expect((await put(`/users/${techA.id}/herbaria`, dirA.token, { herbariumIds: [H_A, ownHerb.body.data.id] })).status).toBe(200);
    expect((await put(`/users/${techA.id}/herbaria`, dirA.token, { herbariumIds: [H_B] })).status).toBe(403);
    expect((await put(`/users/${botB.id}/herbaria`, dirA.token, { herbariumIds: [H_A] })).status).toBe(403);
  });
});
