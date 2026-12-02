import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { sql } from 'kysely';
import { PERMISSIONS, ROLE_CODES, ROLE_LABELS, ROLE_PERMISSIONS } from '@herbarium/shared';
import { db, pool, type Db } from './db';
import { hashPassword } from '../utils/security';

/** Idempotent. Permissions and system roles are reference data and are always re-synchronised. */
export async function seedReferenceData(exec: Db) {
  for (const code of PERMISSIONS) {
    await exec.insertInto('permissions').values({ code, description: null }).onConflict((oc) => oc.column('code').doNothing()).execute();
  }
  for (const code of ROLE_CODES) {
    await exec.insertInto('roles').values({ code, name: ROLE_LABELS[code], description: null })
      .onConflict((oc) => oc.column('code').doUpdateSet({ name: ROLE_LABELS[code] })).execute();
  }
  const roles = await exec.selectFrom('roles').select(['id', 'code']).execute();
  const perms = await exec.selectFrom('permissions').select(['id', 'code']).execute();
  const permId = new Map(perms.map((p) => [p.code, p.id]));
  for (const role of roles) {
    const wanted = ROLE_PERMISSIONS[role.code as keyof typeof ROLE_PERMISSIONS];
    if (!wanted) continue;
    const ids = wanted.map((c) => permId.get(c)!);
    await exec.deleteFrom('role_permissions').where('role_id', '=', role.id).where('permission_id', 'not in', ids).execute();
    await exec.insertInto('role_permissions').values(ids.map((pid) => ({ role_id: role.id, permission_id: pid })))
      .onConflict((oc) => oc.doNothing()).execute();
  }
}

async function ensureUser(exec: Db, email: string, fullName: string, password: string, roleCode: string, institutionId: string | null) {
  const existing = await exec.selectFrom('users').select('id').where('email', '=', email).executeTakeFirst();
  if (existing) return false;
  const u = await exec.insertInto('users').values({
    email, password_hash: await hashPassword(password), full_name: fullName, status: 'active',
    institution_id: institutionId, locked_until: null, last_login_at: null,
  }).returning('id').executeTakeFirstOrThrow();
  const role = await exec.selectFrom('roles').select('id').where('code', '=', roleCode).executeTakeFirstOrThrow();
  await exec.insertInto('user_roles').values({ user_id: u.id, role_id: role.id, assigned_by: null }).execute();
  return true;
}

export async function seedDemo(exec: Db, opts: { adminEmail?: string; adminPassword?: string; demoPassword?: string }) {
  // DEMONSTRATION DATA: clearly labelled; never real institutional records.
  const instLoc = sql`${JSON.stringify({
    location: {
      building: 'Faculty of Biological Sciences (demo)',
      address: 'University Botanical Campus, Main Avenue',
      city: 'Algiers',
      country: 'Algeria',
      latitude: 36.7538,
      longitude: 3.0588,
    },
  })}::jsonb` as never;
  const herbLoc = sql`${JSON.stringify({
    location: {
      building: 'Botanical Lab Wing, Building B',
      room: 'Herbarium Vault & Lab 204',
      address: 'University Botanical Campus, Main Avenue',
      city: 'Algiers',
      country: 'Algeria',
      latitude: 36.7542,
      longitude: 3.0594,
    },
  })}::jsonb` as never;
  const inst = await exec.insertInto('institutions').values({ name: 'Demo University (demonstration data)', code: 'DEMO-UNI', settings: instLoc })
    .onConflict((oc) => oc.column('code').doUpdateSet({ name: 'Demo University (demonstration data)', settings: instLoc })).returning('id').executeTakeFirstOrThrow();
  await exec.insertInto('herbaria').values({ institution_id: inst.id, name: 'Demo Herbarium (demonstration data)', code: 'HERB', accession_prefix: 'HER', settings: herbLoc })
    .onConflict((oc) => oc.columns(['institution_id', 'code']).doUpdateSet({ settings: herbLoc })).execute();

  if (opts.adminEmail && opts.adminPassword) {
    await ensureUser(exec, opts.adminEmail.toLowerCase(), 'System Administrator', opts.adminPassword, 'system_admin', inst.id);
  }
  if (opts.demoPassword) {
    const herb = await exec.selectFrom('herbaria').select('id').where('institution_id', '=', inst.id).where('code', '=', 'HERB').executeTakeFirstOrThrow();
    for (const code of ROLE_CODES.filter((c) => c !== 'system_admin')) {
      const email = `${code}@demo.example`;
      await ensureUser(exec, email, `${ROLE_LABELS[code]} (demo)`, opts.demoPassword, code, inst.id);
      const u = await exec.selectFrom('users').select('id').where('email', '=', email).executeTakeFirstOrThrow();
      await exec.insertInto('user_herbarium_access').values({ user_id: u.id, herbarium_id: herb.id }).onConflict((oc) => oc.doNothing()).execute();
    }
    // A second botanist so identifications and digitisation metadata can be peer-reviewed in the demo.
    await ensureUser(exec, 'botanist2@demo.example', 'Second Botanist (demo)', opts.demoPassword, 'botanist', inst.id);
    const b2 = await exec.selectFrom('users').select('id').where('email', '=', 'botanist2@demo.example').executeTakeFirstOrThrow();
    await exec.insertInto('user_herbarium_access').values({ user_id: b2.id, herbarium_id: herb.id }).onConflict((oc) => oc.doNothing()).execute();

    // A second demonstration institution + botanist to exercise cross-institution scope isolation in dev mode.
    const partnerInst = await exec.insertInto('institutions').values({
      name: 'Partner Botanical Institute (demonstration data)',
      code: 'PARTNER-UNI',
      settings: sql`${JSON.stringify({ location: { city: 'Oran', country: 'Algeria', building: 'Botany Annex (demo)', latitude: 35.6971, longitude: -0.6308 } })}::jsonb` as never,
    }).onConflict((oc) => oc.column('code').doUpdateSet({ name: 'Partner Botanical Institute (demonstration data)' })).returning('id').executeTakeFirstOrThrow();
    const partnerHerb = await exec.insertInto('herbaria').values({
      institution_id: partnerInst.id,
      name: 'Partner Herbarium (demonstration data)',
      code: 'PART',
      accession_prefix: 'PRT',
      settings: sql`${JSON.stringify({ location: { city: 'Oran', country: 'Algeria', building: 'Lab Wing C (demo)', room: 'Room 102', latitude: 35.6976, longitude: -0.6301 } })}::jsonb` as never,
    }).onConflict((oc) => oc.columns(['institution_id', 'code']).doNothing()).returning('id').executeTakeFirst();
    const phId = partnerHerb?.id ?? (await exec.selectFrom('herbaria').select('id').where('institution_id', '=', partnerInst.id).where('code', '=', 'PART').executeTakeFirstOrThrow()).id;
    await ensureUser(exec, 'partner-botanist@demo.example', 'Partner Botanist (demo)', opts.demoPassword, 'botanist', partnerInst.id);
    const pb = await exec.selectFrom('users').select('id').where('email', '=', 'partner-botanist@demo.example').executeTakeFirstOrThrow();
    await exec.insertInto('user_herbarium_access').values({ user_id: pb.id, herbarium_id: phId }).onConflict((oc) => oc.doNothing()).execute();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const { SEED_ADMIN_EMAIL, SEED_ADMIN_PASSWORD, SEED_DEMO_PASSWORD } = process.env;
  if (SEED_ADMIN_PASSWORD && SEED_ADMIN_PASSWORD.length < 12) { console.error('SEED_ADMIN_PASSWORD must be at least 12 characters'); process.exit(1); }
  if (SEED_DEMO_PASSWORD && SEED_DEMO_PASSWORD.length < 12) { console.error('SEED_DEMO_PASSWORD must be at least 12 characters'); process.exit(1); }
  (async () => {
    await seedReferenceData(db);
    await seedDemo(db, { adminEmail: SEED_ADMIN_EMAIL, adminPassword: SEED_ADMIN_PASSWORD, demoPassword: SEED_DEMO_PASSWORD });
    if (SEED_DEMO_PASSWORD && process.env.SEED_DEMO_SPECIMENS !== 'false') {
      const { seedDemoSpecimens } = await import('./seedDemoSpecimens');
      const r = await seedDemoSpecimens();
      console.log(r.skipped ? 'Demo specimens already present' : `Created ${r.created} demonstration specimens`);
      const { seedDemoOperations, seedDemoWorkflowsAndMonitoring } = await import('./seedDemoOperations');
      const { seedDemoResearch } = await import('./seedDemoResearch');
      console.log((await seedDemoResearch()).skipped ? 'Demo research project already present' : 'Created demonstration research project');
      const opsRes = await seedDemoOperations();
      console.log(opsRes.skipped ? 'Demo storage and loans already present' : 'Created demonstration storage, loans and conservation records');
      if (opsRes.skipped) await seedDemoWorkflowsAndMonitoring();
    }
    console.log('Seed complete');
  })().catch((e) => { console.error(e); process.exit(1); }).finally(() => pool.end());
}
