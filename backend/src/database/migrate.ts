import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runner } from 'node-pg-migrate';
import { env } from '../config/env';

// Run from the backend directory (npm scripts and the container WORKDIR both do).
const dir = path.resolve(process.cwd(), 'migrations');

export async function migrate(direction: 'up' | 'down' = 'up', count = Infinity) {
  return runner({
    databaseUrl: env.DATABASE_URL,
    dir,
    direction,
    count,
    migrationsTable: 'pgmigrations',
    log: () => undefined,
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const direction = process.argv[2] === 'down' ? 'down' : 'up';
  migrate(direction, direction === 'down' ? 1 : Infinity)
    .then((m) => { console.log(`${direction}: ${m.length} migration(s) applied`); })
    .catch((err) => { console.error(err); process.exit(1); });
}
