import { sql } from 'kysely';
import { strToU8, zipSync } from 'fflate';
import { db } from '../../database/db';
import { env } from '../../config/env';
import { businessRule, forbidden, notFound } from '../../utils/errors';
import { csvRow } from '../../utils/csv';
import type { AuthContext } from '../../types/express';
import { recordAudit, type AuditCtx } from '../audit/audit.service';
import { coordinatesFor, hasHerbariumAccess } from '../specimens/specimens.policy';

/**
 * Darwin Core mapping. Internal columns are NOT assumed to be compliant: each record is mapped explicitly and validated.
 * Term names and the Occurrence row type follow the TDWG Darwin Core Text Guide; the archive layout (meta.xml with a
 * core, id index, field index/term entries, ignoreHeaderLines) follows the same guide.
 */
export const DWC = 'http://rs.tdwg.org/dwc/terms/';
export const DCTERMS = 'http://purl.org/dc/terms/';
export const TERMS = [
  ['occurrenceID', DWC], ['basisOfRecord', DWC], ['institutionCode', DWC], ['collectionCode', DWC], ['catalogNumber', DWC], ['recordNumber', DWC], ['recordedBy', DWC],
  ['scientificName', DWC], ['scientificNameAuthorship', DWC], ['taxonRank', DWC], ['kingdom', DWC], ['family', DWC], ['genus', DWC], ['specificEpithet', DWC],
  ['identificationVerificationStatus', DWC], ['dateIdentified', DWC], ['identifiedBy', DWC], ['identificationReferences', DWC],
  ['eventDate', DWC], ['locality', DWC], ['habitat', DWC], ['minimumElevationInMeters', DWC], ['verbatimElevation', DWC],
  ['decimalLatitude', DWC], ['decimalLongitude', DWC], ['geodeticDatum', DWC], ['coordinateUncertaintyInMeters', DWC], ['dataGeneralizations', DWC], ['informationWithheld', DWC],
  ['preparations', DWC], ['occurrenceStatus', DWC], ['rightsHolder', DCTERMS], ['license', DCTERMS], ['modified', DCTERMS],
] as const;
export type TermName = (typeof TERMS)[number][0];
export const LICENSES = { 'CC0-1.0': 'https://creativecommons.org/publicdomain/zero/1.0/legalcode', 'CC-BY-4.0': 'https://creativecommons.org/licenses/by/4.0/legalcode', 'CC-BY-NC-4.0': 'https://creativecommons.org/licenses/by-nc/4.0/legalcode' } as const;
const REQUIRED: TermName[] = ['occurrenceID', 'basisOfRecord', 'scientificName'];
const GENERALISED_UNCERTAINTY_M = 8000; // half-diagonal of a 0.1 degree cell is under 8 km

export interface DwcOptions { herbariumId: string; scope: 'public' | 'all'; license?: keyof typeof LICENSES; strictQuality?: boolean }
type Rec = Partial<Record<TermName, string | number | null>>;

async function load(actor: AuthContext, o: DwcOptions) {
  if (!hasHerbariumAccess(actor, o.herbariumId)) throw forbidden('You do not have access to this herbarium');
  const h = await db.selectFrom('herbaria as h').innerJoin('institutions as i', 'i.id', 'h.institution_id').select(['h.name', 'h.code', 'i.name as institution', 'i.code as institution_code']).where('h.id', '=', o.herbariumId).executeTakeFirst();
  if (!h) throw notFound('Herbarium not found');
  const rows = await sql<{ id: string; accession_code: string; field_number: string | null; common_name: string | null; preservation_method: string | null; updated_at: Date; herbarium_id: string; restricted: boolean; visibility: string;
    d: string | null; locality: string | null; habitat: string | null; alt: number | null; unc: number | null; lat: number | null; lon: number | null; scientific_name: string | null; authorship: string | null; rank: string | null; family: string | null; genus: string | null;
    kingdom: string | null; identified_on: string | null; identified_by: string | null; reference_citation: string | null; collectors: string[] | null }>`
    SELECT s.id, s.accession_code, s.field_number, s.common_name, s.preservation_method, s.updated_at, s.herbarium_id, s.restricted_coordinates restricted, s.visibility,
      ce.event_date::text d, ce.locality, ce.habitat, ce.altitude_m alt, ce.coordinate_uncertainty_m unc, ST_Y(ce.location::geometry) lat, ST_X(ce.location::geometry) lon,
      t.scientific_name, t.authorship, rk.code rank, f.scientific_name family, g.scientific_name genus,
      CASE WHEN kr.code = 'kingdom' THEN k.scientific_name END kingdom,
      i.identified_on::text identified_on, u.full_name identified_by, i.reference_citation,
      (SELECT array_agg(c.full_name ORDER BY cc.position) FROM collection_event_collectors cc JOIN collectors c ON c.id = cc.collector_id WHERE cc.event_id = ce.id) collectors
    FROM specimens s LEFT JOIN collection_events ce ON ce.id = s.collection_event_id
    JOIN identifications i ON i.specimen_id = s.id AND i.is_current JOIN taxa t ON t.id = i.taxon_id JOIN taxonomic_ranks rk ON rk.id = t.rank_id
    LEFT JOIN taxa f ON f.id = t.family_id LEFT JOIN taxa g ON g.id = t.genus_id LEFT JOIN users u ON u.id = i.identified_by
    LEFT JOIN taxa k ON k.id = nullif(split_part(t.path, '/', 2), '')::uuid LEFT JOIN taxonomic_ranks kr ON kr.id = k.rank_id -- the root of the path is the kingdom when the tree is rooted there
    WHERE s.herbarium_id = ${o.herbariumId} AND s.record_status = 'active' ${o.scope === 'public' ? sql`AND s.visibility = 'public'` : sql``}
    ORDER BY s.accession_code LIMIT 50001`.execute(db);
  return { h, rows: rows.rows };
}

export async function build(actor: AuthContext, o: DwcOptions) {
  const { h, rows } = await load(actor, o);
  if (rows.length > 50_000) throw businessRule('Export is limited to 50,000 records; export a single herbarium at a time');
  const records: Rec[] = []; const issues: { accessionCode: string; problem: string }[] = [];
  for (const r of rows) {
    const aud = o.scope === 'public' ? null : actor; // public exports are produced as an anonymous viewer would see them
    const c = coordinatesFor(aud, { herbarium_id: r.herbarium_id, restricted_coordinates: r.restricted, latitude: r.lat, longitude: r.lon });
    const epithet = r.rank && ['species', 'subspecies', 'variety'].includes(r.rank) && r.scientific_name ? r.scientific_name.split(/\s+/)[1] ?? null : null;
    const rec: Rec = {
      occurrenceID: `urn:catalog:${h.institution_code}:${h.code}:${r.accession_code}`, basisOfRecord: 'PreservedSpecimen', institutionCode: h.institution_code, collectionCode: h.code, catalogNumber: r.accession_code,
      recordNumber: r.field_number, recordedBy: r.collectors?.join(' | ') ?? null, scientificName: r.scientific_name, scientificNameAuthorship: r.authorship, taxonRank: r.rank, kingdom: r.kingdom, family: r.family, genus: r.genus, specificEpithet: epithet,
      identificationVerificationStatus: 'verified', dateIdentified: r.identified_on, identifiedBy: o.scope === 'all' ? r.identified_by : null, identificationReferences: r.reference_citation,
      eventDate: r.d, locality: r.locality, habitat: r.habitat, minimumElevationInMeters: r.alt, preparations: r.preservation_method, occurrenceStatus: 'present',
      rightsHolder: h.institution, license: o.license ? LICENSES[o.license] : null, modified: r.updated_at.toISOString(),
    };
    if (c) {
      rec.decimalLatitude = c.latitude; rec.decimalLongitude = c.longitude; rec.geodeticDatum = 'EPSG:4326';
      if (c.precision === 'exact') rec.coordinateUncertaintyInMeters = r.unc;
      else { rec.coordinateUncertaintyInMeters = GENERALISED_UNCERTAINTY_M + (r.unc ?? 0); rec.dataGeneralizations = 'Coordinates rounded to 0.1 degree'; }
    } else if (r.lat != null) rec.informationWithheld = 'Coordinates withheld: sensitive record';
    const missing = REQUIRED.filter((t) => rec[t] === null || rec[t] === undefined || rec[t] === '');
    if (missing.length) { issues.push({ accessionCode: r.accession_code, problem: `Missing required term(s): ${missing.join(', ')}` }); continue; }
    if (rec.eventDate && !/^\d{4}(-\d{2}(-\d{2})?)?$/.test(String(rec.eventDate))) { issues.push({ accessionCode: r.accession_code, problem: 'eventDate is not ISO 8601' }); continue; }
    if (o.strictQuality) {
      const qProblems: string[] = [];
      if (!r.d) qProblems.push('missing collection date');
      if (!r.collectors?.length) qProblems.push('missing collector');
      if (r.lat != null && r.lon != null && r.lat === 0 && r.lon === 0) qProblems.push('invalid (0, 0) coordinates');
      if (qProblems.length) { issues.push({ accessionCode: r.accession_code, problem: `Scientific quality gate: ${qProblems.join(', ')}` }); continue; }
    }
    records.push(rec);
  }
  const missingDate = rows.filter((r) => !r.d).length;
  const missingCollector = rows.filter((r) => !r.collectors?.length).length;
  const missingCoords = rows.filter((r) => r.lat == null || r.lon == null).length;
  return {
    institution: h.institution,
    herbarium: h.name,
    records,
    issues,
    totalConsidered: rows.length,
    qualitySummary: {
      missingCollectionDate: missingDate,
      missingCollector,
      missingCoordinates: missingCoords,
      withCoreErrors: rows.filter((r) => !r.d || !r.collectors?.length || (r.lat === 0 && r.lon === 0)).length,
    },
  };
}

const cols = TERMS.map(([t]) => t);
export const toCsv = (recs: Rec[]) => [csvRow(cols), ...recs.map((r) => csvRow(cols.map((c) => r[c])))].join('\r\n') + '\r\n';
const x = (s: string) => s.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]!);

export function metaXml() {
  const fields = TERMS.map(([t, ns], i) => (i === 0 ? '' : `    <field index="${i}" term="${ns}${t}"/>\n`)).join('');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<archive xmlns="http://rs.tdwg.org/dwc/text/" metadata="eml.xml">\n  <core encoding="UTF-8" linesTerminatedBy="\\r\\n" fieldsTerminatedBy="," fieldsEnclosedBy="&quot;" ignoreHeaderLines="1" rowType="${DWC}Occurrence">\n    <files>\n      <location>occurrence.csv</location>\n    </files>\n    <id index="0"/>\n${fields}  </core>\n</archive>\n`;
}
/** MINIMAL dataset metadata stub. The institution must complete it (contacts, coverage, rights) before publishing anywhere. */
export function emlXml(title: string, institution: string) {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<eml:eml xmlns:eml="eml://ecoinformatics.org/eml-2.1.1" packageId="${x(title)}" system="smart-herbarium">\n  <dataset>\n    <title>${x(title)}</title>\n    <creator><organizationName>${x(institution)}</organizationName></creator>\n    <abstract><para>Specimen records exported from Smart Herbarium. This metadata is a minimal placeholder and must be completed before publication.</para></abstract>\n  </dataset>\n</eml:eml>\n`;
}
export function archive(b: Awaited<ReturnType<typeof build>>) {
  const files = { 'occurrence.csv': strToU8(toCsv(b.records)), 'meta.xml': strToU8(metaXml()), 'eml.xml': strToU8(emlXml(`${b.herbarium} specimen records`, b.institution)) };
  return Buffer.from(zipSync(files));
}

export async function exportDwc(actor: AuthContext, o: DwcOptions, format: 'archive' | 'csv' | 'validate', ctx: AuditCtx) {
  const b = await build(actor, o);
  await db.transaction().execute((trx) => recordAudit(trx, ctx, { action: 'dwc.exported', entityType: 'export', entityId: null, after: { format, scope: o.scope, herbariumId: o.herbariumId, records: b.records.length, skipped: b.issues.length } }));
  return b;
}
