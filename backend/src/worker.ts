import { sql } from 'kysely';
import { db, pool } from './database/db';
import { logger } from './config/logger';
import { runScheduledChecks } from './jobs/scheduler';

const LOCK_KEY = 872_001; // advisory lock id: only one worker runs checks at a time
const INTERVAL_MS = 60 * 60 * 1000;

async function tick() {
  const got = await sql<{ ok: boolean }>`SELECT pg_try_advisory_lock(${LOCK_KEY}) AS ok`.execute(db);
  if (!got.rows[0]?.ok) return;
  try { logger.info(await runScheduledChecks(), 'scheduled checks finished'); }
  catch (err) { logger.error({ err: { message: (err as Error).message } }, 'scheduled checks failed'); }
  finally { await sql`SELECT pg_advisory_unlock(${LOCK_KEY})`.execute(db); }
}

void tick();
const timer = setInterval(() => void tick(), INTERVAL_MS);
const stop = () => { clearInterval(timer); void pool.end().then(() => process.exit(0)); };
process.on('SIGTERM', stop); process.on('SIGINT', stop);
