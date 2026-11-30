import path from 'node:path';
import dotenv from 'dotenv';
import { z } from 'zod';

// Values already in the process environment win (docker, CI, tests).
dotenv.config({ path: path.resolve(process.cwd(), '../.env') });
dotenv.config();

const bool = (def: string) => z.string().default(def).transform((v) => v.toLowerCase() === 'true');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  LOG_LEVEL: z.string().default('info'),
  DATABASE_URL: z.string().min(1),
  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  ACCESS_TOKEN_TTL_MIN: z.coerce.number().int().positive().default(15),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(7),
  LOCKOUT_MAX_ATTEMPTS: z.coerce.number().int().positive().default(5),
  LOCKOUT_MINUTES: z.coerce.number().int().positive().default(15),
  CORS_ORIGINS: z.string().default('http://localhost:5173'),
  COOKIE_SECURE: bool('false'),
  TRUST_PROXY: bool('false'),
  RATE_LIMIT_ENABLED: bool('true'),
  STORAGE_DIR: z.string().default('./storage'),
  MAX_UPLOAD_MB: z.coerce.number().positive().default(10),
  GBIF_BASE_URL: z.string().url().default('https://api.gbif.org'),
  EXTERNAL_TIMEOUT_MS: z.coerce.number().int().positive().default(8000),
  EXTERNAL_SERVICES_ENABLED: bool('true'),
  PUBLIC_BASE_URL: z.string().url().default('http://localhost:5173'),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  // Fail fast, and never print secret values.
  const problems = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('\n  ');
  throw new Error(`Invalid environment configuration:\n  ${problems}`);
}
const e = parsed.data;
if (e.NODE_ENV === 'production' && !e.COOKIE_SECURE) {
  throw new Error('COOKIE_SECURE must be true in production');
}

export const env = {
  ...e,
  corsOrigins: e.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean),
};
export type Env = typeof env;
