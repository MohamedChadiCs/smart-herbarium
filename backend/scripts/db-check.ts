import { CHECKS, missingStoredFiles, runIntegrityChecks } from '../src/database/integrity';
import { pool } from '../src/database/db';

const withFiles = process.argv.includes('--files');
const violations = await runIntegrityChecks();
const missing = withFiles ? await missingStoredFiles() : [];
console.log(JSON.stringify({ checks: CHECKS.length, violations, ...(withFiles ? { missingStoredFiles: missing.length, sample: missing.slice(0, 5) } : {}) }, null, 2));
await pool.end();
process.exit(violations.length || missing.length ? 1 : 0);
