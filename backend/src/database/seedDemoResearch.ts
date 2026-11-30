import { db } from './db';
import { actorFor, ctxOf } from './seedDemoSpecimens';
import * as projects from '../modules/projects/projects.service';
import * as observations from '../modules/observations/observations.service';

const TITLE = 'Leaf morphology of steppe shrubs (demonstration project)';

/** DEMONSTRATION DATA: one research project with members, milestones, observations in each review state. Not real research. */
export async function seedDemoResearch(): Promise<{ skipped: boolean }> {
  if (await db.selectFrom('research_projects').select('id').where('title', '=', TITLE).executeTakeFirst()) return { skipped: true };
  const owner = await actorFor(db, 'researcher@demo.example'); const bot = await actorFor(db, 'botanist@demo.example'); const stu = await actorFor(db, 'student@demo.example');
  const ctx = (a: typeof owner) => ctxOf(a);

  const p = await projects.createProject({ title: TITLE, description: 'DEMONSTRATION DATA - not real research.', objectives: 'Compare leaf traits across collection sites (demo).', domain: 'Plant morphology', visibility: 'private', startDate: '2025-01-15', expectedEndDate: '2026-12-31' }, owner, ctx(owner));
  const invite = async (who: typeof owner, role: 'contributor' | 'viewer') => {
    await projects.inviteMember(p.id, { userId: who.userId, role, responsibilities: role === 'contributor' ? 'Field and lab observations (demo)' : null }, owner, ctx(owner));
    await projects.respondToInvitation(p.id, true, who, ctx(who));
  };
  await invite(bot, 'contributor'); await invite(stu, 'contributor');
  await projects.updateProject(p.id, { version: p.version, status: 'active' }, owner, ctx(owner));

  const specs = await db.selectFrom('specimens').select('id').where('description', 'like', '%DEMONSTRATION DATA%').orderBy('accession_code').limit(4).execute();
  for (const s of specs) await projects.addSpecimen(p.id, { specimenId: s.id, note: 'Demo selection' }, owner, ctx(owner));

  await projects.createMilestone(p.id, { title: 'Select specimens', dueOn: '2025-03-01' }, owner, ctx(owner));
  const ms = await projects.createMilestone(p.id, { title: 'Complete measurements', dueOn: '2026-06-30' }, owner, ctx(owner));
  await projects.updateMilestone(p.id, ms[0]!.id, { completed: true }, owner, ctx(owner));
  await projects.addNote(p.id, 'Measure the third leaf from the apex on each sheet (demo).', owner, ctx(owner));
  await projects.addPublication(p.id, { title: 'Demonstration publication record', authors: 'Demo Author', year: 2026, doi: null }, owner, ctx(owner));

  const o = (who: typeof owner, i: number, category: string, description: string) => observations.createObservation({ specimenId: specs[i]!.id, projectId: p.id, categoryCode: category, description }, who, ctx(who));
  const verified = await o(owner, 0, 'morphological', 'Leaves linear, 3-5 cm, glabrous (demo).');
  await observations.reviewObservation(verified.id, { decision: 'verified', comment: 'Consistent with the specimen (demo).' }, bot, ctx(bot));
  const revise = await o(stu, 1, 'phenological', 'Flowering in spring (demo).');
  await observations.reviewObservation(revise.id, { decision: 'needs_revision', comment: 'Add the month and photograph (demo).' }, bot, ctx(bot));
  await o(owner, 2, 'ecological', 'Collected on a rocky slope (demo).');
  await o(bot, 3, 'taxonomic', 'Calyx teeth unequal (demo).');
  return { skipped: false };
}
