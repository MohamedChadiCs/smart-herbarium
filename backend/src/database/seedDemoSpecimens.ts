import fs from 'node:fs';
import path from 'node:path';
import { sql } from 'kysely';
import type { RoleCode } from '@herbarium/shared';
import { db, type Db } from './db';
import type { AuthContext } from '../types/express';
import type { AuditCtx } from '../modules/audit/audit.service';
import * as taxonomy from '../modules/taxonomy/taxonomy.service';
import * as specimens from '../modules/specimens/specimens.service';
import * as identifications from '../modules/identifications/identifications.service';
import * as files from '../modules/files/files.service';

/**
 * DEMONSTRATION DATA. Names are real botanical taxa, but every specimen record, locality,
 * date, collector and coordinate below is invented for development. Never present as real inventory.
 */
const MARK = 'DEMONSTRATION DATA - not a real record.';

const TAXA: { family: string; genus: string; species: string; common: string }[] = [
  { family: 'Fabaceae', genus: 'Retama', species: 'Retama raetam', common: 'White broom' },
  { family: 'Fabaceae', genus: 'Ceratonia', species: 'Ceratonia siliqua', common: 'Carob' },
  { family: 'Fabaceae', genus: 'Medicago', species: 'Medicago sativa', common: 'Alfalfa' },
  { family: 'Lamiaceae', genus: 'Rosmarinus', species: 'Rosmarinus officinalis', common: 'Rosemary' },
  { family: 'Lamiaceae', genus: 'Thymus', species: 'Thymus vulgaris', common: 'Common thyme' },
  { family: 'Lamiaceae', genus: 'Lavandula', species: 'Lavandula stoechas', common: 'French lavender' },
  { family: 'Lamiaceae', genus: 'Marrubium', species: 'Marrubium vulgare', common: 'White horehound' },
  { family: 'Asteraceae', genus: 'Artemisia', species: 'Artemisia herba-alba', common: 'White wormwood' },
  { family: 'Asteraceae', genus: 'Centaurea', species: 'Centaurea calcitrapa', common: 'Red star-thistle' },
  { family: 'Pinaceae', genus: 'Pinus', species: 'Pinus halepensis', common: 'Aleppo pine' },
  { family: 'Pinaceae', genus: 'Cedrus', species: 'Cedrus atlantica', common: 'Atlas cedar' },
  { family: 'Fagaceae', genus: 'Quercus', species: 'Quercus ilex', common: 'Holm oak' },
  { family: 'Fagaceae', genus: 'Quercus', species: 'Quercus suber', common: 'Cork oak' },
  { family: 'Poaceae', genus: 'Macrochloa', species: 'Macrochloa tenacissima', common: 'Esparto grass' },
  { family: 'Poaceae', genus: 'Lygeum', species: 'Lygeum spartum', common: 'Albardine' },
  { family: 'Cupressaceae', genus: 'Juniperus', species: 'Juniperus phoenicea', common: 'Phoenicean juniper' },
  { family: 'Oleaceae', genus: 'Olea', species: 'Olea europaea', common: 'Olive' },
  { family: 'Anacardiaceae', genus: 'Pistacia', species: 'Pistacia atlantica', common: 'Atlas pistachio' },
];
const PLACES = [
  { region: 'Setif', locality: 'Hills north of Setif (demo)', lat: 36.19, lon: 5.41, alt: 1080 },
  { region: "M'Sila", locality: "Steppe south of M'Sila (demo)", lat: 35.7, lon: 4.54, alt: 480 },
  { region: 'Batna', locality: 'Aures foothills (demo)', lat: 35.56, lon: 6.17, alt: 1050 },
  { region: 'Djelfa', locality: 'High plateau near Djelfa (demo)', lat: 34.67, lon: 3.26, alt: 1180 },
  { region: 'Tipaza', locality: 'Coastal scrub (demo)', lat: 36.59, lon: 2.44, alt: 40 },
  { region: 'Tlemcen', locality: 'Forest edge (demo)', lat: 34.88, lon: -1.32, alt: 800 },
  { region: 'Bejaia', locality: 'Coastal mountains (demo)', lat: 36.75, lon: 5.06, alt: 300 },
  { region: 'Biskra', locality: 'Pre-Saharan margin (demo)', lat: 34.85, lon: 5.73, alt: 130 },
];
const CONDITIONS = ['excellent', 'good', 'good', 'fair', 'fair', 'poor', 'critical'] as const;

export async function actorFor(exec: Db, email: string): Promise<AuthContext> {
  const u = await exec.selectFrom('users').select(['id', 'email', 'full_name', 'institution_id']).where('email', '=', email).executeTakeFirstOrThrow();
  const roles = await exec.selectFrom('user_roles as ur').innerJoin('roles as r', 'r.id', 'ur.role_id').select('r.code').where('ur.user_id', '=', u.id).execute();
  const perms = await exec.selectFrom('user_roles as ur').innerJoin('role_permissions as rp', 'rp.role_id', 'ur.role_id').innerJoin('permissions as p', 'p.id', 'rp.permission_id').select('p.code').distinct().where('ur.user_id', '=', u.id).execute();
  let herbQ = exec.selectFrom('user_herbarium_access as uha').innerJoin('herbaria as h', 'h.id', 'uha.herbarium_id').select('uha.herbarium_id').where('uha.user_id', '=', u.id).where('h.is_active', '=', true);
  if (u.institution_id && !roles.some((r) => r.code === 'system_admin')) herbQ = herbQ.where('h.institution_id', '=', u.institution_id);
  const herb = await herbQ.execute();
  return { userId: u.id, sessionFamilyId: 'seed', email: u.email, fullName: u.full_name, institutionId: u.institution_id, roles: roles.map((r) => r.code as RoleCode), permissions: new Set(perms.map((p) => p.code)), herbariumIds: herb.map((h) => h.herbarium_id) };
}
export const ctxOf = (a: AuthContext): AuditCtx => ({ actorId: a.userId, ip: null, requestId: 'seed' });

function resolveDemoImage(species: string): { buffer: Buffer; originalname: string } | null {
  const filename = `${species.toLowerCase().replace(/\s+/g, '-')}.jpg`;
  const candidates = [
    path.resolve(process.cwd(), 'assets/demo-specimens', filename),
    path.resolve(process.cwd(), 'backend/assets/demo-specimens', filename),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return { buffer: fs.readFileSync(p), originalname: filename };
  }
  return null;
}

async function attachPhotoIfPresent(specimenId: string, species: string, common: string, tech: AuthContext) {
  const img = resolveDemoImage(species);
  if (!img) return;
  await files.upload(
    specimenId,
    img,
    { role: 'main_photo', caption: `${species} (${common}) — demonstration specimen photograph` },
    tech,
    ctxOf(tech),
  );
}

export async function seedDemoSpecimens(count = 32): Promise<{ created: number; skipped: boolean }> {
  const tech = await actorFor(db, 'technician@demo.example');
  const already = await db.selectFrom('specimens').select('id').where('description', 'like', `%${MARK}%`).limit(1).executeTakeFirst();
  if (already) {
    // Backfill relevant photos onto existing demo specimens that do not yet have any files.
    const missing = await db
      .selectFrom('specimens as s')
      .select(['s.id', 's.common_name'])
      .where('s.description', 'like', `%${MARK}%`)
      .where('s.record_status', '=', 'active')
      .where((eb) => eb.not(eb.exists(eb.selectFrom('specimen_files as sf').select('sf.file_id').whereRef('sf.specimen_id', '=', 's.id'))))
      .execute();
    for (const row of missing) {
      const t = TAXA.find((x) => x.common === row.common_name);
      if (t) await attachPhotoIfPresent(row.id, t.species, t.common, tech);
    }
    return { created: 0, skipped: true };
  }

  const bot = await actorFor(db, 'botanist@demo.example');
  const bot2 = await actorFor(db, 'botanist2@demo.example');
  const herbariumId = tech.herbariumIds[0]!;

  // Taxonomy (idempotent: reuse existing names).
  const find = async (rank: string, name: string) => (await taxonomy.listTaxa({ page: 1, pageSize: 1, q: name, rank })).data.find((t) => t.scientificName === name)?.id;
  const ids: string[] = [];
  for (const t of TAXA) {
    const fam = (await find('family', t.family)) ?? (await taxonomy.createTaxon({ rank: 'family', scientificName: t.family, status: 'accepted' }, bot.userId, ctxOf(bot))).id;
    const gen = (await find('genus', t.genus)) ?? (await taxonomy.createTaxon({ rank: 'genus', scientificName: t.genus, parentId: fam, status: 'accepted' }, bot.userId, ctxOf(bot))).id;
    ids.push((await find('species', t.species)) ?? (await taxonomy.createTaxon({ rank: 'species', scientificName: t.species, parentId: gen, status: 'accepted' }, bot.userId, ctxOf(bot))).id);
  }
  // A synonym example: Stipa tenacissima is a historical name for Macrochloa tenacissima.
  const macro = ids[TAXA.findIndex((t) => t.genus === 'Macrochloa')]!;
  if (!(await find('species', 'Stipa tenacissima'))) {
    const stipa = (await find('genus', 'Stipa')) ?? (await taxonomy.createTaxon({ rank: 'genus', scientificName: 'Stipa', parentId: (await find('family', 'Poaceae'))!, status: 'accepted' }, bot.userId, ctxOf(bot))).id;
    await taxonomy.createTaxon({ rank: 'species', scientificName: 'Stipa tenacissima', parentId: stipa, status: 'synonym', acceptedTaxonId: macro }, bot.userId, ctxOf(bot));
  }

  let created = 0;
  for (let i = 0; i < count; i++) {
    const t = TAXA[i % TAXA.length]!; const place = PLACES[i % PLACES.length]!;
    const taxonId = ids[i % TAXA.length]!; const wrongId = ids[(i + 5) % TAXA.length]!;
    const year = 2015 + (i * 7) % 11; const month = 1 + (i * 5) % 12; const day = 1 + (i * 11) % 28;
    const jitter = ((i * 37) % 100) / 1000; // < 0.1 degree, deterministic
    const firstTaxon = i % 8 === 7 ? undefined : i % 5 === 0 ? wrongId : taxonId;
    const s = await specimens.createSpecimen({
      herbariumId, fieldNumber: `DEMO-${String(i + 1).padStart(3, '0')}`, commonName: t.common,
      description: `${MARK} Pressed flowering branch.`,
      morphology: { leaf: i % 2 ? 'Simple, entire margin' : 'Compound, alternate', flower: 'Present' },
      preservationMethod: 'Pressed and dried', preservationDate: `${year}-${String(month).padStart(2, '0')}-${String(Math.min(28, day + 3)).padStart(2, '0')}`,
      physicalCondition: CONDITIONS[i % CONDITIONS.length], lastInspectionDate: i % 4 === 0 ? undefined : '2025-03-10',
      collection: {
        eventDate: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
        locality: place.locality, region: place.region, habitat: i % 2 ? 'Rocky slope' : 'Open steppe', altitudeM: place.alt,
        latitude: Math.round((place.lat + jitter) * 1e5) / 1e5, longitude: Math.round((place.lon + jitter) * 1e5) / 1e5,
        coordinateUncertaintyM: 50, collectors: [i % 2 ? 'Demo Collector A' : 'Demo Collector B'],
      },
      initialTaxonId: firstTaxon,
    }, tech, ctxOf(tech));
    created++;

    await attachPhotoIfPresent(s.id, t.species, t.common, tech);

    const pending = await identifications.listForSpecimen(s.id, bot);
    const first = pending[0];
    if (i % 8 === 6) { /* leave the proposal pending for the review queue */ }
    else if (first && i % 5 === 0) {
      await identifications.reject(first.id, 'Leaf and fruit characters do not match the proposed taxon (demo).', bot, ctxOf(bot));
      const p = await identifications.propose(s.id, { taxonId, evidence: 'Re-keyed against regional flora (demo).' }, tech, ctxOf(tech));
      await identifications.approve(p.id, 'Confirmed (demo).', bot2, ctxOf(bot2));
    } else if (first) {
      await identifications.approve(first.id, 'Confirmed (demo).', bot, ctxOf(bot));
      if (i % 9 === 4) { // re-identification: previous approval is superseded, not erased
        const p = await identifications.propose(s.id, { taxonId: wrongId, evidence: 'Revised after re-examination (demo).' }, bot2, ctxOf(bot2));
        await identifications.approve(p.id, 'Revised (demo).', bot, ctxOf(bot));
      }
    }
    if (i % 3 === 0 || t.species === 'Cedrus atlantica') {
      const cur = await specimens.getSpecimen(s.id, bot);
      await specimens.updateSpecimen(s.id, { version: cur.version, visibility: i % 3 === 0 ? 'public' : 'private', restrictedCoordinates: t.species === 'Cedrus atlantica' }, bot, ctxOf(bot));
    }
  }
  void sql;
  return { created, skipped: false };
}
