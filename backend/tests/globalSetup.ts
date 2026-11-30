import { testEnv } from './testEnv';

export default async function setup() {
  Object.assign(process.env, testEnv);
  const { migrate } = await import('../src/database/migrate');
  const { db, pool } = await import('../src/database/db');
  const { seedReferenceData } = await import('../src/database/seed');
  await migrate('up');
  await seedReferenceData(db);
  await pool.end();
}
