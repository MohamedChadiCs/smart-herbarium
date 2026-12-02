import { db } from './db';
import { actorFor, ctxOf } from './seedDemoSpecimens';
import * as storage from '../modules/storage/storage.service';
import * as loans from '../modules/loans/loans.service';
import * as conservation from '../modules/conservation/conservation.service';
import * as digitisation from '../modules/digitisation/digitisation.service';
import * as environment from '../modules/conservation/environment.service';
import * as quality from '../modules/quality/quality.service';

/** DEMONSTRATION DATA: shelving, loans and conservation records around the demo specimens. Not real inventory. */
export async function seedDemoOperations(): Promise<{ skipped: boolean }> {
  const exists = await db.selectFrom('storage_units').select('id').where('code', '=', 'DEMO-ROOM').limit(1).executeTakeFirst();
  if (exists) return { skipped: true };
  const tech = await actorFor(db, 'technician@demo.example'); const dir = await actorFor(db, 'director@demo.example');
  const res = await actorFor(db, 'researcher@demo.example');
  const H = tech.herbariumIds[0]!; const c = ctxOf(tech);

  const types = await storage.createDefaultTypes(H, tech, c);
  const t = (n: number) => types.find((x) => x.levelOrder === n)!.id;
  const room = await storage.createUnit({ herbariumId: H, typeId: t(1), parentId: null, code: 'DEMO-ROOM', name: 'Demo collection room' }, tech, c);
  const boxes: string[] = [];
  for (const cab of ['C1', 'C2']) {
    const cabinet = await storage.createUnit({ herbariumId: H, typeId: t(2), parentId: room.id, code: cab }, tech, c);
    for (const sh of ['S1', 'S2']) {
      const shelf = await storage.createUnit({ herbariumId: H, typeId: t(3), parentId: cabinet.id, code: sh }, tech, c);
      for (const bx of ['B1', 'B2']) boxes.push((await storage.createUnit({ herbariumId: H, typeId: t(4), parentId: shelf.id, code: bx, capacity: 8 }, tech, c)).id);
    }
  }
  const specs = await db.selectFrom('specimens').select(['id', 'accession_code']).where('description', 'like', '%DEMONSTRATION DATA%').orderBy('accession_code').execute();
  const shelved = specs.slice(0, specs.length - 4); // the last four stay unlocated for the report
  for (const [i, s] of shelved.entries()) await storage.transfer(s.id, boxes[i % boxes.length]!, 'Initial shelving (demo)', tech, c);

  // Loans in different states.
  const pick = (n: number) => shelved[n]!.id;
  await loans.requestLoan({ specimenIds: [pick(0), pick(1)], purpose: 'Leaf morphology comparison (demo)', borrowerInstitution: 'Demo Partner University' }, res, ctxOf(res));
  const l2 = await loans.requestLoan({ specimenIds: [pick(2)], purpose: 'Seed anatomy study (demo)' }, res, ctxOf(res));
  await loans.approveLoan(l2.id, {}, dir, ctxOf(dir));
  const l3 = await loans.requestLoan({ specimenIds: [pick(3)], purpose: 'Phenology study (demo)' }, res, ctxOf(res));
  await loans.approveLoan(l3.id, {}, dir, ctxOf(dir)); await loans.dispatchLoan(l3.id, null, tech, c);
  await db.updateTable('loans').set({ due_on: new Date(Date.now() - 10 * 86_400_000).toISOString().slice(0, 10) }).where('id', '=', l3.id).execute(); // overdue, for the demo
  const l4 = await loans.requestLoan({ specimenIds: [pick(4)], purpose: 'DNA sampling (demo)' }, res, ctxOf(res));
  await loans.approveLoan(l4.id, {}, dir, ctxOf(dir)); await loans.dispatchLoan(l4.id, null, tech, c);
  await loans.returnLoan(l4.id, { items: [{ specimenId: pick(4), condition: 'poor', notes: 'Small fragment removed for sampling (demo)' }] }, tech, c);

  // Conservation.
  const d1 = await conservation.createRecord({ specimenId: pick(5), kind: 'damage_report', damageCategory: 'insects', description: 'Insect damage on leaves (demo)' }, tech, c);
  await conservation.createRecord({ specimenId: pick(6), kind: 'damage_report', damageCategory: 'mould', description: 'Surface mould (demo)' }, tech, c);
  await conservation.resolveDamage(d1.id, tech, c);
  await conservation.createRecord({ specimenId: pick(7), kind: 'inspection', condition: 'critical', recommendations: 'Remount and re-mount urgently (demo)' }, tech, c);

  await seedDemoWorkflowsAndMonitoring(H);
  return { skipped: false };
}

/** Idempotently seeds digitisation stages, environmental readings/alerts, and quality checks for existing demo data. */
export async function seedDemoWorkflowsAndMonitoring(herbariumId?: string) {
  const tech = await actorFor(db, 'technician@demo.example');
  const bot = await actorFor(db, 'botanist@demo.example');
  const H = herbariumId ?? tech.herbariumIds[0];
  if (!H) return;
  const cTech = ctxOf(tech);
  const cBot = ctxOf(bot);

  const hasEnv = await db.selectFrom('environmental_readings').select('id').where('herbarium_id', '=', H).limit(1).executeTakeFirst();
  if (!hasEnv) {
    const room = await db.selectFrom('storage_units').select('id').where('herbarium_id', '=', H).where('code', '=', 'DEMO-ROOM').executeTakeFirst();
    const cab1 = await db.selectFrom('storage_units').select('id').where('herbarium_id', '=', H).where('code', '=', 'C1').executeTakeFirst();
    await environment.recordReading(
      { herbariumId: H, storageUnitId: room?.id ?? null, temperatureC: 19.4, humidityPct: 44.5, storageCondition: 'optimal', notes: 'Routine vault check (demo)' },
      tech,
      cTech,
    );
    if (cab1) {
      await environment.recordReading(
        { herbariumId: H, storageUnitId: cab1.id, temperatureC: 24.8, humidityPct: 67.2, storageCondition: 'suboptimal', notes: 'Elevated humidity detected near exterior wall (demo)' },
        tech,
        cTech,
      );
    }
  }

  const progressed = await db.selectFrom('specimen_digitisation_history').select('id').limit(1).executeTakeFirst();
  if (!progressed) {
    const specs = await db.selectFrom('specimens').select('id').where('herbarium_id', '=', H).where('record_status', '=', 'active').orderBy('accession_code').execute();
    for (const [idx, s] of specs.entries()) {
      const targetGroup = idx % 6;
      if (targetGroup === 0) continue; // stays not_digitised
      await digitisation.transition(s.id, 'pending_digitisation', 'Queued for demo imaging', tech, cTech);
      if (targetGroup === 1) continue;
      await digitisation.transition(s.id, 'photographing', 'In imaging booth', tech, cTech);
      if (targetGroup === 2) continue;
      await digitisation.transition(s.id, 'metadata_verification', 'Imaging complete; submitted for QA', tech, cTech);
      if (targetGroup === 3) continue;
      await digitisation.transition(s.id, 'digitised', 'Metadata verified by botanist', bot, cBot);
      if (targetGroup === 4) continue;
      await digitisation.transition(s.id, 'published', 'Published to institutional portal', bot, cBot);
    }
  }

  await quality.validateBatch({ herbariumId: H }, bot, cBot);
}
