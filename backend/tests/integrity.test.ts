import { afterAll, describe, expect, it } from 'vitest';
import { db, pool } from '../src/database/db';
import { CHECKS, missingStoredFiles, runIntegrityChecks } from '../src/database/integrity';
import { actor, makeHerbarium, app, bearer } from './helpers';
import request from 'supertest';

afterAll(async () => { await pool.end(); });

describe('database integrity', () => {
  it('finds no violations after everything the other test files did to the database', async () => {
    const v = await runIntegrityChecks();
    expect(v, JSON.stringify(v)).toEqual([]);
    expect(CHECKS.length).toBeGreaterThanOrEqual(20);
  });
  it('finds no stored file that is missing from the storage backend', async () => {
    expect(await missingStoredFiles()).toEqual([]);
  });
  it('actually detects corruption (and the checks are not vacuous)', async () => {
    const H = await makeHerbarium(); const tech = await actor('technician', H);
    const s = (await request(app).post('/api/v1/specimens').set(bearer(tech.token)).send({ herbariumId: H })).body.data;
    const seen: string[][] = [];
    // Everything below happens inside a transaction that is always rolled back, so no corruption can leak into other tests.
    await db.transaction().execute(async (trx) => {
      await trx.updateTable('specimens').set({ availability: 'on_loan' }).where('id', '=', s.id).execute(); // on loan with no loan
      seen.push((await runIntegrityChecks(trx)).map((x) => x.id));
      await trx.updateTable('specimens').set({ availability: 'in_collection' }).where('id', '=', s.id).execute();
      await trx.updateTable('specimen_codes').set({ code_value: 'BADCODE' }).where('specimen_id', '=', s.id).where('scheme', '=', 'qr').execute();
      seen.push((await runIntegrityChecks(trx)).map((x) => x.id));
      await trx.updateTable('specimen_codes').set({ status: 'revoked' }).where('specimen_id', '=', s.id).where('scheme', '=', 'code128').execute();
      seen.push((await runIntegrityChecks(trx)).map((x) => x.id));
      throw new Error('rollback');
    }).catch((e: Error) => { if (e.message !== 'rollback') throw e; });
    expect(seen[0]).toContain('on-loan-without-dispatched-item');
    expect(seen[1]).toContain('qr-code-format'); expect(seen[1]).not.toContain('on-loan-without-dispatched-item');
    expect(seen[2]).toContain('specimen-missing-active-barcode');
    expect(await runIntegrityChecks()).toEqual([]); // the database is clean again
  });
});
