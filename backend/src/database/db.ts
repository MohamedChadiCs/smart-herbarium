import { Kysely, PostgresDialect } from 'kysely';
import pg from 'pg';
import { env } from '../config/env';
import type { Database } from './types';

// DATE columns stay plain 'YYYY-MM-DD' strings (no timezone shifts); NUMERIC becomes a JS number.
pg.types.setTypeParser(1082, (v) => v);
pg.types.setTypeParser(1700, (v) => parseFloat(v));

export const pool = new pg.Pool({ connectionString: env.DATABASE_URL, max: 10 });
export const db = new Kysely<Database>({ dialect: new PostgresDialect({ pool }) });
export type Db = Kysely<Database>;
