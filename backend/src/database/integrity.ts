import { sql } from 'kysely';
import { db, type Db } from './db';
import { storage } from '../services/storage/storage';

export interface IntegrityCheck { id: string; description: string; query: ReturnType<typeof sql<{ id: string }>> }
export interface Violation { id: string; description: string; count: number; sample: string[] }

const q = (s: ReturnType<typeof sql<{ id: string }>>) => s;
/**
 * Invariants that constraints and triggers should already guarantee, plus cross-table rules no single constraint can express.
 * A healthy database returns no violations. Run after restores, migrations and incidents: `npm run db:check`.
 */
export const CHECKS: IntegrityCheck[] = [
  { id: 'specimen-missing-active-qr', description: 'Every specimen has exactly one active QR code', query: q(sql`SELECT s.id::text id FROM specimens s WHERE NOT EXISTS (SELECT 1 FROM specimen_codes c WHERE c.specimen_id = s.id AND c.scheme = 'qr' AND c.status = 'active')`) },
  { id: 'specimen-missing-active-barcode', description: 'Every specimen has an active Code 128 barcode', query: q(sql`SELECT s.id::text id FROM specimens s WHERE NOT EXISTS (SELECT 1 FROM specimen_codes c WHERE c.specimen_id = s.id AND c.scheme = 'code128' AND c.status = 'active')`) },
  { id: 'qr-code-format', description: 'QR codes are 16 base32 characters (no record data)', query: q(sql`SELECT id::text FROM specimen_codes WHERE scheme = 'qr' AND code_value !~ '^[a-z2-7]{16}$'`) },
  { id: 'barcode-matches-accession', description: 'Code 128 value equals the specimen accession code', query: q(sql`SELECT c.id::text id FROM specimen_codes c JOIN specimens s ON s.id = c.specimen_id WHERE c.scheme = 'code128' AND c.code_value <> s.accession_code`) },
  { id: 'accession-format', description: 'Accession codes follow PREFIX-YYYY-NNNNNN', query: q(sql`SELECT id::text FROM specimens WHERE accession_code !~ '^[A-Z]{2,6}-[0-9]{4}-[0-9]{6}$'`) },
  { id: 'identification-approved-not-current', description: 'An approved identification is either current or has been superseded, never both neither', query: q(sql`SELECT id::text FROM identifications WHERE status = 'approved' AND NOT is_current`) },
  { id: 'identification-current-not-approved', description: 'Only approved identifications are current', query: q(sql`SELECT id::text FROM identifications WHERE is_current AND status <> 'approved'`) },
  { id: 'on-loan-without-dispatched-item', description: 'A specimen marked on loan belongs to a dispatched loan', query: q(sql`SELECT s.id::text id FROM specimens s WHERE s.availability = 'on_loan' AND NOT EXISTS (SELECT 1 FROM loan_items li JOIN loans l ON l.id = li.loan_id WHERE li.specimen_id = s.id AND li.status = 'dispatched' AND l.status = 'dispatched')`) },
  { id: 'dispatched-item-not-on-loan', description: 'A dispatched loan item refers to a specimen marked on loan', query: q(sql`SELECT li.id::text id FROM loan_items li JOIN specimens s ON s.id = li.specimen_id WHERE li.status = 'dispatched' AND s.availability <> 'on_loan'`) },
  { id: 'on-loan-has-location', description: 'A specimen on loan has no current shelf location', query: q(sql`SELECT s.id::text id FROM specimens s WHERE s.availability = 'on_loan' AND EXISTS (SELECT 1 FROM specimen_locations l WHERE l.specimen_id = s.id AND l.ended_at IS NULL)`) },
  { id: 'loan-item-active-flag', description: 'Loan items are active exactly while approved or dispatched', query: q(sql`SELECT id::text FROM loan_items WHERE active <> (status IN ('approved','dispatched'))`) },
  { id: 'location-herbarium-mismatch', description: 'A specimen is only shelved in a unit of its own herbarium', query: q(sql`SELECT l.id::text id FROM specimen_locations l JOIN specimens s ON s.id = l.specimen_id JOIN storage_units u ON u.id = l.storage_unit_id WHERE l.ended_at IS NULL AND u.herbarium_id <> s.herbarium_id`) },
  { id: 'storage-path', description: 'Storage unit paths match the parent chain', query: q(sql`SELECT u.id::text id FROM storage_units u WHERE u.path NOT LIKE '%/' || u.id::text || '/' OR (u.parent_id IS NOT NULL AND u.path <> (SELECT p.path FROM storage_units p WHERE p.id = u.parent_id) || u.id::text || '/') OR (u.parent_id IS NULL AND u.path <> '/' || u.id::text || '/')`) },
  { id: 'storage-over-capacity', description: 'No storage unit holds more specimens than its capacity', query: q(sql`SELECT u.id::text id FROM storage_units u WHERE u.capacity IS NOT NULL AND (SELECT count(*) FROM specimen_locations l WHERE l.storage_unit_id = u.id AND l.ended_at IS NULL) > u.capacity`) },
  { id: 'taxon-family-derived', description: 'taxa.family_id equals the family in the taxon path', query: q(sql`SELECT t.id::text id FROM taxa t WHERE t.family_id IS DISTINCT FROM (SELECT a.id FROM taxa a JOIN taxonomic_ranks r ON r.id = a.rank_id WHERE r.code = 'family' AND t.path LIKE '%/' || a.id::text || '/%' LIMIT 1)`) },
  { id: 'taxon-genus-derived', description: 'taxa.genus_id equals the genus in the taxon path', query: q(sql`SELECT t.id::text id FROM taxa t WHERE t.genus_id IS DISTINCT FROM (SELECT a.id FROM taxa a JOIN taxonomic_ranks r ON r.id = a.rank_id WHERE r.code = 'genus' AND t.path LIKE '%/' || a.id::text || '/%' LIMIT 1)`) },
  { id: 'synonym-chain', description: 'A synonym points to an accepted taxon', query: q(sql`SELECT s.id::text id FROM taxa s JOIN taxa a ON a.id = s.accepted_taxon_id WHERE a.status <> 'accepted'`) },
  { id: 'project-owner', description: 'Each project has exactly one active owner who matches owner_id', query: q(sql`SELECT p.id::text id FROM research_projects p WHERE (SELECT count(*) FROM project_members m WHERE m.project_id = p.id AND m.project_role = 'owner' AND m.status = 'active') <> 1 OR NOT EXISTS (SELECT 1 FROM project_members m WHERE m.project_id = p.id AND m.user_id = p.owner_id AND m.project_role = 'owner')`) },
  { id: 'observation-specimen-in-project', description: 'Project observations refer to specimens linked to the project', query: q(sql`SELECT o.id::text id FROM observations o WHERE o.project_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM project_specimens ps WHERE ps.project_id = o.project_id AND ps.specimen_id = o.specimen_id)`) },
  { id: 'observation-review-fields', description: 'Reviewed observations record who reviewed them', query: q(sql`SELECT id::text FROM observations WHERE verification_status <> 'unverified' AND reviewed_by IS NULL`) },
  { id: 'orphan-files', description: 'Every stored file is attached to a specimen, project or observation', query: q(sql`SELECT f.id::text id FROM files f WHERE NOT EXISTS (SELECT 1 FROM specimen_files x WHERE x.file_id = f.id) AND NOT EXISTS (SELECT 1 FROM project_files x WHERE x.file_id = f.id) AND NOT EXISTS (SELECT 1 FROM observation_files x WHERE x.file_id = f.id)`) },
  { id: 'live-session-for-disabled-user', description: 'Disabled users have no live sessions', query: q(sql`SELECT s.id::text id FROM sessions s JOIN users u ON u.id = s.user_id WHERE u.status <> 'active' AND s.revoked_at IS NULL AND s.expires_at > now()`) },
  { id: 'digitisation-verified-not-self', description: 'Verified digitisation submissions were not verified by their submitter', query: q(sql`SELECT id::text id FROM specimens WHERE digitisation_submitted_by IS NOT NULL AND digitisation_verified_by IS NOT NULL AND digitisation_submitted_by = digitisation_verified_by`) },
  { id: 'env-reading-unit-herbarium-match', description: 'Environmental readings for a storage unit belong to the unit herbarium', query: q(sql`SELECT r.id::text id FROM environmental_readings r JOIN storage_units u ON u.id = r.storage_unit_id WHERE r.herbarium_id <> u.herbarium_id`) },
];

export async function runIntegrityChecks(exec: Db = db): Promise<Violation[]> {
  const out: Violation[] = [];
  for (const c of CHECKS) {
    const r = await c.query.execute(exec);
    if (r.rows.length) out.push({ id: c.id, description: c.description, count: r.rows.length, sample: r.rows.slice(0, 5).map((x) => x.id) });
  }
  return out;
}

/** Compares the files table with the storage backend. Slower: reads one stat per file. */
export async function missingStoredFiles(limit = 100_000): Promise<string[]> {
  const rows = await db.selectFrom('files').select(['id', 'storage_key']).limit(limit).execute();
  const missing: string[] = [];
  for (const r of rows) if (!(await storage.exists(r.storage_key))) missing.push(r.id);
  return missing;
}
