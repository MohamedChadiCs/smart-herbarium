import { sql } from 'kysely';
import type { QualityCategory, QualityGrade, QualitySeverity } from '@herbarium/shared';
import { db } from '../../database/db';
import { forbidden, notFound } from '../../utils/errors';
import { offsetOf, pageMeta } from '../../utils/pagination';
import type { AuthContext } from '../../types/express';
import { recordAudit, type AuditCtx } from '../audit/audit.service';
import * as dupes from '../duplicates/duplicates.service';
import { canViewSpecimen, hasHerbariumAccess } from '../specimens/specimens.policy';

export interface QualityIssue {
  category: QualityCategory;
  code: string;
  severity: QualitySeverity;
  message: string;
  field: string;
}

export interface SpecimenQualityReport {
  specimenId: string;
  accessionCode: string;
  herbariumId: string;
  herbarium: string;
  scientificName: string | null;
  commonName: string | null;
  score: number;
  grade: QualityGrade;
  errorCount: number;
  warningCount: number;
  infoCount: number;
  exportReady: boolean;
  issues: QualityIssue[];
  checkedAt: string;
}

const todayIso = () => new Date().toISOString().slice(0, 10);
const PLACEHOLDER_COLLECTOR = /^(unknown|n\/?a|none|test|tbd|anonymous|anon|-+|\.+|\d+)$/i;

function computeScore(issues: QualityIssue[]): { score: number; grade: QualityGrade; errorCount: number; warningCount: number; infoCount: number; exportReady: boolean } {
  let errorCount = 0;
  let warningCount = 0;
  let infoCount = 0;
  for (const iss of issues) {
    if (iss.severity === 'error') errorCount++;
    else if (iss.severity === 'warning') warningCount++;
    else infoCount++;
  }
  const penalty = errorCount * 15 + warningCount * 6 + infoCount * 2;
  const score = Math.max(0, Math.min(100, 100 - penalty));
  const exportReady = errorCount === 0;
  const grade: QualityGrade =
    errorCount === 0 && score >= 90 ? 'excellent' :
    errorCount === 0 && score >= 75 ? 'good' :
    score >= 50 ? 'fair' : 'poor';
  return { score, grade, errorCount, warningCount, infoCount, exportReady };
}

interface RawSpecRow {
  id: string;
  accession_code: string;
  herbarium_id: string;
  herbarium_name: string;
  common_name: string | null;
  description: string | null;
  field_number: string | null;
  collection_event_id: string | null;
  preservation_method: string | null;
  preservation_date: string | null;
  physical_condition: string | null;
  event_date: string | null;
  locality: string | null;
  region: string | null;
  habitat: string | null;
  coordinate_uncertainty_m: number | null;
  lat: number | null;
  lon: number | null;
  taxon_id: string | null;
  scientific_name: string | null;
  authorship: string | null;
  taxon_status: string | null;
  taxon_rank: string | null;
  pending_id_count: number;
  photo_count: number;
  collectors: string[] | null;
  confirmed_dupes: number;
}

async function evaluateRow(r: RawSpecRow, checkDuplicateCandidates: boolean): Promise<SpecimenQualityReport> {
  const issues: QualityIssue[] = [];
  const today = todayIso();

  // 1. Scientific names
  if (!r.taxon_id) {
    issues.push({
      category: 'scientific_name',
      code: r.pending_id_count > 0 ? 'pending_identification_only' : 'missing_identification',
      severity: r.pending_id_count > 0 ? 'warning' : 'error',
      message: r.pending_id_count > 0
        ? 'Only an unverified identification proposal exists (no approved taxon)'
        : 'No approved taxonomic identification recorded',
      field: 'currentIdentification',
    });
  } else {
    if (r.taxon_status && r.taxon_status !== 'accepted') {
      issues.push({
        category: 'scientific_name',
        code: 'non_accepted_taxon',
        severity: 'error',
        message: `Current identification points to a ${r.taxon_status} instead of an accepted taxon`,
        field: 'scientificName',
      });
    }
    if (
      r.scientific_name &&
      r.taxon_rank &&
      ['species', 'subspecies', 'variety'].includes(r.taxon_rank) &&
      !/^[A-Z][a-z-]+(?:\s+(?:subsp\.|var\.|f\.|[a-z-]+)){1,3}$/.test(r.scientific_name.trim())
    ) {
      issues.push({
        category: 'scientific_name',
        code: 'invalid_scientific_name_format',
        severity: 'warning',
        message: 'Scientific name does not follow standard botanical binomial nomenclature',
        field: 'scientificName',
      });
    }
    if (r.taxon_rank === 'species' && !r.authorship) {
      issues.push({
        category: 'scientific_name',
        code: 'missing_authorship',
        severity: 'info',
        message: 'Species-level taxon lacks botanical authorship',
        field: 'scientificNameAuthorship',
      });
    }
  }

  // 2. Collection dates
  if (!r.event_date) {
    issues.push({
      category: 'collection_date',
      code: 'missing_collection_date',
      severity: 'error',
      message: 'Collection date (eventDate) is missing',
      field: 'collection.eventDate',
    });
  } else {
    if (r.event_date > today) {
      issues.push({
        category: 'collection_date',
        code: 'future_collection_date',
        severity: 'error',
        message: `Collection date (${r.event_date}) is in the future`,
        field: 'collection.eventDate',
      });
    }
    if (r.event_date < '1700-01-01') {
      issues.push({
        category: 'collection_date',
        code: 'implausible_collection_date',
        severity: 'warning',
        message: `Collection date (${r.event_date}) precedes 1700; verify historical year`,
        field: 'collection.eventDate',
      });
    }
    if (r.preservation_date && r.event_date > r.preservation_date) {
      issues.push({
        category: 'collection_date',
        code: 'date_after_preservation',
        severity: 'error',
        message: `Collection date (${r.event_date}) is later than preservation date (${r.preservation_date})`,
        field: 'collection.eventDate',
      });
    }
  }

  // 3. Geographic coordinates
  if (r.lat == null || r.lon == null) {
    issues.push({
      category: 'coordinates',
      code: 'missing_coordinates',
      severity: 'warning',
      message: 'Geographic coordinates (latitude/longitude) are missing',
      field: 'collection.coordinates',
    });
  } else {
    if (r.lat === 0 && r.lon === 0) {
      issues.push({
        category: 'coordinates',
        code: 'zero_island_coordinates',
        severity: 'error',
        message: 'Coordinates are (0, 0), likely an unset default GPS reading',
        field: 'collection.coordinates',
      });
    }
    if (r.lat < -90 || r.lat > 90 || r.lon < -180 || r.lon > 180) {
      issues.push({
        category: 'coordinates',
        code: 'out_of_bounds_coordinates',
        severity: 'error',
        message: 'Coordinates fall outside valid WGS84 latitude/longitude bounds',
        field: 'collection.coordinates',
      });
    }
    if (r.coordinate_uncertainty_m == null) {
      issues.push({
        category: 'coordinates',
        code: 'missing_coordinate_uncertainty',
        severity: 'info',
        message: 'Coordinate uncertainty in meters is not recorded',
        field: 'collection.coordinateUncertaintyM',
      });
    }
  }
  if (r.collection_event_id && !r.locality && !r.region) {
    issues.push({
      category: 'coordinates',
      code: 'missing_locality',
      severity: 'warning',
      message: 'Both locality and region are missing from collection location',
      field: 'collection.locality',
    });
  }

  // 4. Collector information
  const collectors = r.collectors ?? [];
  if (!collectors.length) {
    issues.push({
      category: 'collector',
      code: 'missing_collector',
      severity: 'error',
      message: 'Collector information (recordedBy) is missing',
      field: 'collection.collectors',
    });
  } else {
    const bad = collectors.filter((c) => c.trim().length < 3 || PLACEHOLDER_COLLECTOR.test(c.trim()));
    if (bad.length) {
      issues.push({
        category: 'collector',
        code: 'invalid_collector_name',
        severity: 'warning',
        message: `Collector name looks incomplete or placeholder (${bad.join(', ')})`,
        field: 'collection.collectors',
      });
    }
    if (!r.field_number) {
      issues.push({
        category: 'collector',
        code: 'missing_field_number',
        severity: 'info',
        message: 'Collector field/record number is not recorded',
        field: 'fieldNumber',
      });
    }
  }

  // 5. Duplicate specimens
  if (r.confirmed_dupes > 0) {
    issues.push({
      category: 'duplicates',
      code: 'confirmed_duplicate',
      severity: 'warning',
      message: `Linked to ${r.confirmed_dupes} confirmed duplicate specimen review(s)`,
      field: 'duplicates',
    });
  } else if (checkDuplicateCandidates) {
    const candidates = await dupes.findCandidates({
      herbariumId: r.herbarium_id,
      excludeId: r.id,
      fieldNumber: r.field_number,
      date: r.event_date,
      collectors,
      locality: r.locality,
      lat: r.lat,
      lon: r.lon,
      taxonId: r.taxon_id,
    });
    const high = candidates.filter((c) => c.score >= 0.7 && c.review === 'unreviewed');
    if (high.length) {
      issues.push({
        category: 'duplicates',
        code: 'unreviewed_duplicate_candidate',
        severity: 'warning',
        message: `Potential unreviewed duplicate match with ${high.map((h) => h.accessionCode).slice(0, 3).join(', ')}`,
        field: 'duplicates',
      });
    }
  }

  // 6. Missing metadata
  if (!r.collection_event_id) {
    issues.push({
      category: 'metadata',
      code: 'missing_collection_event',
      severity: 'error',
      message: 'Collection event record is missing',
      field: 'collection',
    });
  }
  if (!r.preservation_method || !r.preservation_date) {
    issues.push({
      category: 'metadata',
      code: 'missing_preservation_metadata',
      severity: 'warning',
      message: 'Preservation method or preservation date is missing',
      field: 'preservation',
    });
  }
  if (!r.physical_condition) {
    issues.push({
      category: 'metadata',
      code: 'missing_physical_condition',
      severity: 'warning',
      message: 'Physical condition has not been assessed',
      field: 'preservation.physicalCondition',
    });
  }
  if (r.photo_count === 0) {
    issues.push({
      category: 'metadata',
      code: 'missing_specimen_photo',
      severity: 'warning',
      message: 'No specimen photograph attached',
      field: 'files',
    });
  }
  if (!r.habitat && !r.description && !r.common_name) {
    issues.push({
      category: 'metadata',
      code: 'missing_descriptive_metadata',
      severity: 'info',
      message: 'Habitat, description, and common name are all empty',
      field: 'description',
    });
  }

  const scored = computeScore(issues);
  return {
    specimenId: r.id,
    accessionCode: r.accession_code,
    herbariumId: r.herbarium_id,
    herbarium: r.herbarium_name,
    scientificName: r.scientific_name,
    commonName: r.common_name,
    ...scored,
    issues,
    checkedAt: new Date().toISOString(),
  };
}

async function fetchSpecimensForValidation(opts: { specimenId?: string; herbariumIds?: string[]; limit?: number }): Promise<RawSpecRow[]> {
  const where = opts.specimenId
    ? sql`s.id = ${opts.specimenId}`
    : opts.herbariumIds?.length
      ? sql`s.record_status = 'active' AND s.herbarium_id IN (${sql.join(opts.herbariumIds)})`
      : sql`false`;
  const res = await sql<RawSpecRow>`
    SELECT
      s.id,
      s.accession_code,
      s.herbarium_id,
      h.name AS herbarium_name,
      s.common_name,
      s.description,
      s.field_number,
      s.collection_event_id,
      s.preservation_method,
      s.preservation_date::text AS preservation_date,
      s.physical_condition,
      ce.event_date::text AS event_date,
      ce.locality,
      ce.region,
      ce.habitat,
      ce.coordinate_uncertainty_m,
      ST_Y(ce.location::geometry) AS lat,
      ST_X(ce.location::geometry) AS lon,
      t.id AS taxon_id,
      t.scientific_name,
      t.authorship,
      t.status AS taxon_status,
      rk.code AS taxon_rank,
      (SELECT count(*)::int FROM identifications p WHERE p.specimen_id = s.id AND p.status = 'proposed') AS pending_id_count,
      (SELECT count(*)::int FROM specimen_files sf JOIN files f ON f.id = sf.file_id WHERE sf.specimen_id = s.id AND f.mime_type LIKE 'image/%') AS photo_count,
      (SELECT array_agg(c.full_name ORDER BY cc.position) FROM collection_event_collectors cc JOIN collectors c ON c.id = cc.collector_id WHERE cc.event_id = ce.id) AS collectors,
      (SELECT count(*)::int FROM duplicate_reviews dr WHERE dr.decision = 'confirmed_duplicate' AND (dr.specimen_a_id = s.id OR dr.specimen_b_id = s.id)) AS confirmed_dupes
    FROM specimens s
    JOIN herbaria h ON h.id = s.herbarium_id
    LEFT JOIN collection_events ce ON ce.id = s.collection_event_id
    LEFT JOIN identifications i ON i.specimen_id = s.id AND i.is_current
    LEFT JOIN taxa t ON t.id = i.taxon_id
    LEFT JOIN taxonomic_ranks rk ON rk.id = t.rank_id
    WHERE ${where}
    ORDER BY s.accession_code
    LIMIT ${opts.limit ?? 1000}
  `.execute(db);
  return res.rows;
}

async function persistCheck(report: SpecimenQualityReport, actorId: string | null) {
  await db
    .insertInto('specimen_quality_checks')
    .values({
      specimen_id: report.specimenId,
      herbarium_id: report.herbariumId,
      score: report.score,
      grade: report.grade,
      error_count: report.errorCount,
      warning_count: report.warningCount,
      export_ready: report.exportReady,
      issues: JSON.stringify(report.issues),
      checked_by: actorId,
      checked_at: new Date(),
    })
    .onConflict((oc) =>
      oc.column('specimen_id').doUpdateSet({
        herbarium_id: report.herbariumId,
        score: report.score,
        grade: report.grade,
        error_count: report.errorCount,
        warning_count: report.warningCount,
        export_ready: report.exportReady,
        issues: JSON.stringify(report.issues),
        checked_by: actorId,
        checked_at: new Date(),
      }),
    )
    .execute();
}

export async function forSpecimen(specimenId: string, actor: AuthContext, persist = true): Promise<SpecimenQualityReport> {
  const s = await db.selectFrom('specimens').select(['id', 'herbarium_id', 'visibility', 'record_status']).where('id', '=', specimenId).executeTakeFirst();
  if (!s || !canViewSpecimen(actor, s)) throw notFound('Specimen not found');
  const rows = await fetchSpecimensForValidation({ specimenId, limit: 1 });
  if (!rows[0]) throw notFound('Specimen not found');
  const member = hasHerbariumAccess(actor, s.herbarium_id);
  const report = await evaluateRow(rows[0], member && actor.permissions.has('specimen:update'));
  if (persist && member) await persistCheck(report, actor.userId);
  return report;
}

export async function validateBatch(
  input: { specimenId?: string; herbariumId?: string },
  actor: AuthContext,
  ctx: AuditCtx,
) {
  if (input.specimenId) {
    const s = await db.selectFrom('specimens').select(['id', 'herbarium_id']).where('id', '=', input.specimenId).executeTakeFirst();
    if (!s || !hasHerbariumAccess(actor, s.herbarium_id)) throw notFound('Specimen not found');
    const report = await forSpecimen(input.specimenId, actor, true);
    await db.transaction().execute((trx) =>
      recordAudit(trx, ctx, { action: 'quality.specimen_validated', entityType: 'specimen', entityId: input.specimenId, after: { score: report.score, errors: report.errorCount, exportReady: report.exportReady } }),
    );
    return { validated: 1, exportReady: report.exportReady ? 1 : 0, reports: [report] };
  }

  const hid = input.herbariumId!;
  if (!hasHerbariumAccess(actor, hid)) throw forbidden('You do not have access to this herbarium');
  const rows = await fetchSpecimensForValidation({ herbariumIds: [hid], limit: 2000 });
  const reports: SpecimenQualityReport[] = [];
  for (const r of rows) {
    const rep = await evaluateRow(r, true);
    await persistCheck(rep, actor.userId);
    reports.push(rep);
  }
  await db.transaction().execute((trx) =>
    recordAudit(trx, ctx, { action: 'quality.herbarium_validated', entityType: 'herbarium', entityId: hid, after: { validated: reports.length, exportReady: reports.filter((x) => x.exportReady).length } }),
  );
  return {
    validated: reports.length,
    exportReady: reports.filter((x) => x.exportReady).length,
    withErrors: reports.filter((x) => x.errorCount > 0).length,
    reports: reports.slice(0, 50),
  };
}

/** Ensures active specimens in the actor's scope have up-to-date validation rows (runs missing/stale checks). */
async function ensureFresh(herbariumIds: string[], actorId: string) {
  if (!herbariumIds.length) return;
  const stale = await sql<{ id: string }>`
    SELECT s.id
    FROM specimens s
    LEFT JOIN specimen_quality_checks q ON q.specimen_id = s.id
    WHERE s.record_status = 'active'
      AND s.herbarium_id IN (${sql.join(herbariumIds)})
      AND (q.specimen_id IS NULL OR q.checked_at < s.updated_at)
    LIMIT 200
  `.execute(db);
  for (const row of stale.rows) {
    const fetched = await fetchSpecimensForValidation({ specimenId: row.id, limit: 1 });
    if (fetched[0]) await persistCheck(await evaluateRow(fetched[0], true), actorId);
  }
}

export async function overview(actor: AuthContext, herbariumId?: string) {
  if (herbariumId && !hasHerbariumAccess(actor, herbariumId)) throw forbidden('You do not have access to this herbarium');
  const ids = herbariumId ? [herbariumId] : actor.herbariumIds;
  if (!ids.length) {
    return {
      totalChecked: 0,
      exportReady: 0,
      blockedForExport: 0,
      averageScore: null,
      byGrade: { excellent: 0, good: 0, fair: 0, poor: 0 },
      byCategory: {},
    };
  }

  await ensureFresh(ids, actor.userId);

  const rows = await db
    .selectFrom('specimen_quality_checks as q')
    .innerJoin('specimens as s', 's.id', 'q.specimen_id')
    .select(['q.score', 'q.grade', 'q.export_ready', 'q.issues'])
    .where('s.record_status', '=', 'active')
    .where('q.herbarium_id', 'in', ids)
    .execute();

  const byGrade = { excellent: 0, good: 0, fair: 0, poor: 0 };
  const byCategory: Record<string, { total: number; errors: number; warnings: number }> = {};
  let sum = 0;
  let exportReady = 0;

  for (const r of rows) {
    sum += r.score;
    if (r.export_ready) exportReady++;
    byGrade[r.grade]++;
    const list = (Array.isArray(r.issues) ? r.issues : []) as QualityIssue[];
    for (const iss of list) {
      const c = (byCategory[iss.category] ??= { total: 0, errors: 0, warnings: 0 });
      c.total++;
      if (iss.severity === 'error') c.errors++;
      else if (iss.severity === 'warning') c.warnings++;
    }
  }

  return {
    totalChecked: rows.length,
    exportReady,
    blockedForExport: rows.length - exportReady,
    averageScore: rows.length ? Math.round((sum / rows.length) * 10) / 10 : null,
    byGrade,
    byCategory,
  };
}

export async function listIssues(
  actor: AuthContext,
  q: { page: number; pageSize: number; herbariumId?: string; category?: string; severity?: string; exportReady?: boolean; q?: string },
) {
  if (q.herbariumId && !hasHerbariumAccess(actor, q.herbariumId)) throw forbidden('You do not have access to this herbarium');
  const ids = q.herbariumId ? [q.herbariumId] : actor.herbariumIds;
  if (!ids.length) return { data: [], meta: pageMeta(q, 0) };

  await ensureFresh(ids, actor.userId);

  let base = db
    .selectFrom('specimen_quality_checks as qc')
    .innerJoin('specimens as s', 's.id', 'qc.specimen_id')
    .innerJoin('herbaria as h', 'h.id', 'qc.herbarium_id')
    .leftJoin('identifications as i', (j) => j.onRef('i.specimen_id', '=', 's.id').on('i.is_current', '=', true))
    .leftJoin('taxa as t', 't.id', 'i.taxon_id')
    .where('s.record_status', '=', 'active')
    .where('qc.herbarium_id', 'in', ids);

  if (q.exportReady !== undefined) base = base.where('qc.export_ready', '=', q.exportReady);
  if (q.category) base = base.where(sql<boolean>`EXISTS (SELECT 1 FROM jsonb_array_elements(qc.issues) el WHERE el->>'category' = ${q.category})`);
  if (q.severity) base = base.where(sql<boolean>`EXISTS (SELECT 1 FROM jsonb_array_elements(qc.issues) el WHERE el->>'severity' = ${q.severity})`);
  if (q.q) {
    const like = `%${q.q.replace(/[%_\\]/g, '\\$&')}%`;
    base = base.where((eb) =>
      eb.or([eb('s.accession_code', 'ilike', like), eb('s.common_name', 'ilike', like), eb('t.scientific_name', 'ilike', like)]),
    );
  }

  const total = await base.select((eb) => eb.fn.countAll<string>().as('n')).executeTakeFirstOrThrow();
  const rows = await base
    .select([
      'qc.specimen_id',
      's.accession_code',
      's.common_name',
      'h.name as herbarium_name',
      't.scientific_name',
      'qc.score',
      'qc.grade',
      'qc.error_count',
      'qc.warning_count',
      'qc.export_ready',
      'qc.issues',
      'qc.checked_at',
    ])
    .orderBy('qc.score', 'asc')
    .orderBy('s.accession_code', 'asc')
    .limit(q.pageSize)
    .offset(offsetOf(q))
    .execute();

  return {
    data: rows.map((r) => ({
      specimenId: r.specimen_id,
      accessionCode: r.accession_code,
      commonName: r.common_name,
      scientificName: r.scientific_name,
      herbarium: r.herbarium_name,
      score: r.score,
      grade: r.grade,
      errorCount: r.error_count,
      warningCount: r.warning_count,
      exportReady: r.export_ready,
      issues: (Array.isArray(r.issues) ? r.issues : []) as QualityIssue[],
      checkedAt: r.checked_at,
    })),
    meta: pageMeta(q, Number(total.n)),
  };
}
