import PDFDocument from 'pdfkit';
import { sql } from 'kysely';
import { db } from '../../database/db';
import { businessRule, forbidden, notFound } from '../../utils/errors';
import { csvRow } from '../../utils/csv';
import type { AuthContext } from '../../types/express';
import { recordAudit, type AuditCtx } from '../audit/audit.service';
import { hasHerbariumAccess } from '../specimens/specimens.policy';
import * as gis from '../gis/gis.service';

export const REPORT_TYPES = ['specimen_inventory', 'taxonomic_inventory', 'storage_inventory', 'loans', 'conservation', 'collection_statistics', 'geographical_summary'] as const;
export type ReportType = (typeof REPORT_TYPES)[number];
interface Table { title: string; columns: string[]; rows: unknown[][] }

const TITLES: Record<ReportType, string> = {
  specimen_inventory: 'Specimen inventory', taxonomic_inventory: 'Taxonomic inventory', storage_inventory: 'Storage inventory', loans: 'Loans report',
  conservation: 'Conservation report', collection_statistics: 'Collection statistics', geographical_summary: 'Geographical summary (by region)',
};
const PDF_ROW_LIMIT = 2000, CSV_ROW_LIMIT = 100_000;

async function build(type: ReportType, h: string, actor: AuthContext): Promise<Table> {
  const title = TITLES[type];
  const q = async <T extends object>(s: ReturnType<typeof sql<T>>) => (await s.execute(db)).rows as T[];
  switch (type) {
    case 'specimen_inventory': {
      const r = await q<Record<string, unknown>>(sql`
        SELECT s.accession_code, t.scientific_name, f.scientific_name family, s.common_name, ce.event_date::text collected, ce.region, s.physical_condition, s.availability, s.record_status, u.code location
        FROM specimens s LEFT JOIN collection_events ce ON ce.id = s.collection_event_id
        LEFT JOIN identifications i ON i.specimen_id = s.id AND i.is_current LEFT JOIN taxa t ON t.id = i.taxon_id LEFT JOIN taxa f ON f.id = t.family_id
        LEFT JOIN specimen_locations l ON l.specimen_id = s.id AND l.ended_at IS NULL LEFT JOIN storage_units u ON u.id = l.storage_unit_id
        WHERE s.herbarium_id = ${h} ORDER BY s.accession_code LIMIT ${CSV_ROW_LIMIT + 1}`);
      return { title, columns: ['Accession', 'Scientific name', 'Family', 'Common name', 'Collected', 'Region', 'Condition', 'Availability', 'Status', 'Location'], rows: r.map((x) => Object.values(x)) };
    }
    case 'taxonomic_inventory': {
      const r = await q<Record<string, unknown>>(sql`
        SELECT rk.name rank, t.scientific_name, f.scientific_name family, count(*)::int specimens FROM specimens s
        JOIN identifications i ON i.specimen_id = s.id AND i.is_current JOIN taxa t ON t.id = i.taxon_id JOIN taxonomic_ranks rk ON rk.id = t.rank_id LEFT JOIN taxa f ON f.id = t.family_id
        WHERE s.herbarium_id = ${h} AND s.record_status = 'active' GROUP BY rk.name, rk.rank_order, t.scientific_name, f.scientific_name ORDER BY f.scientific_name NULLS LAST, t.scientific_name`);
      return { title, columns: ['Rank', 'Scientific name', 'Family', 'Active specimens'], rows: r.map((x) => Object.values(x)) };
    }
    case 'storage_inventory': {
      const r = await q<Record<string, unknown>>(sql`
        SELECT tp.name level, u.code, u.name, u.capacity, (SELECT count(*) FROM specimen_locations l WHERE l.storage_unit_id = u.id AND l.ended_at IS NULL)::int occupied, u.is_active
        FROM storage_units u JOIN storage_unit_types tp ON tp.id = u.type_id WHERE u.herbarium_id = ${h} ORDER BY u.path`);
      return { title, columns: ['Level', 'Code', 'Name', 'Capacity', 'Occupied', 'Active'], rows: r.map((x) => Object.values(x)) };
    }
    case 'loans': {
      const r = await q<Record<string, unknown>>(sql`
        SELECT l.id, b.full_name borrower, l.borrower_institution, l.status, l.requested_at::date::text requested, l.due_on::text due, (l.status = 'dispatched' AND l.due_on < current_date) overdue,
          (SELECT count(*) FROM loan_items li WHERE li.loan_id = l.id)::int items, l.purpose
        FROM loans l JOIN users b ON b.id = l.borrower_user_id WHERE l.herbarium_id = ${h} ORDER BY l.requested_at DESC`);
      return { title, columns: ['Loan', 'Borrower', 'Institution', 'Status', 'Requested', 'Due', 'Overdue', 'Items', 'Purpose'], rows: r.map((x) => Object.values(x)) };
    }
    case 'conservation': {
      const r = await q<Record<string, unknown>>(sql`
        SELECT s.accession_code, s.physical_condition, s.last_inspection_date::text, s.availability,
          (SELECT count(*) FROM conservation_records c WHERE c.specimen_id = s.id AND c.kind = 'damage_report' AND NOT c.resolved)::int open_damage
        FROM specimens s WHERE s.herbarium_id = ${h} AND s.record_status = 'active' AND (s.physical_condition IN ('poor','critical') OR s.last_inspection_date IS NULL
          OR EXISTS (SELECT 1 FROM conservation_records c WHERE c.specimen_id = s.id AND c.kind = 'damage_report' AND NOT c.resolved)) ORDER BY s.accession_code`);
      return { title, columns: ['Accession', 'Condition', 'Last inspection', 'Availability', 'Open damage reports'], rows: r.map((x) => Object.values(x)) };
    }
    case 'collection_statistics': {
      const byRegion = await q<{ k: string; n: number }>(sql`SELECT coalesce(ce.region, 'Unknown') k, count(*)::int n FROM specimens s LEFT JOIN collection_events ce ON ce.id = s.collection_event_id WHERE s.herbarium_id = ${h} AND s.record_status = 'active' GROUP BY 1 ORDER BY n DESC, k`);
      const byYear = await q<{ k: string; n: number }>(sql`SELECT coalesce(extract(year FROM ce.event_date)::text, 'Unknown') k, count(*)::int n FROM specimens s LEFT JOIN collection_events ce ON ce.id = s.collection_event_id WHERE s.herbarium_id = ${h} AND s.record_status = 'active' GROUP BY 1 ORDER BY 1`);
      const tot = await q<{ total: number; active: number; archived: number }>(sql`SELECT count(*)::int total, count(*) FILTER (WHERE record_status = 'active')::int active, count(*) FILTER (WHERE record_status = 'archived')::int archived FROM specimens WHERE herbarium_id = ${h}`);
      return { title, columns: ['Section', 'Item', 'Specimens'], rows: [['Totals', 'All records', tot[0]!.total], ['Totals', 'Active', tot[0]!.active], ['Totals', 'Archived', tot[0]!.archived], ...byRegion.map((x) => ['By region', x.k, x.n]), ...byYear.map((x) => ['By collection year', x.k, x.n])] };
    }
    case 'geographical_summary': {
      const r = await gis.regions(actor, { herbariumId: h });
      return { title, columns: ['Region', 'Specimens', 'Species richness', 'Genera', 'Families', 'First collected', 'Last collected'], rows: r.map((x) => [x.region, x.specimens, x.speciesRichness, x.genera, x.families, x.firstCollected, x.lastCollected]) };
    }
  }
}

const fmt = (v: unknown) => (v === null || v === undefined ? '' : v instanceof Date ? v.toISOString().slice(0, 10) : String(v));

function toPdf(t: Table, meta: { herbarium: string; by: string; at: string }): Promise<Buffer> {
  return new Promise((resolve) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 36, info: { Title: t.title } });
    const chunks: Buffer[] = []; doc.on('data', (c: Buffer) => chunks.push(c)); doc.on('end', () => resolve(Buffer.concat(chunks)));
    const width = doc.page.width - 72, colW = width / t.columns.length;
    const header = () => { doc.font('Helvetica-Bold').fontSize(8); t.columns.forEach((c, i) => doc.text(c, 36 + i * colW, doc.y, { width: colW - 4, continued: i < t.columns.length - 1, lineBreak: false })); doc.moveDown(0.2); doc.moveTo(36, doc.y).lineTo(36 + width, doc.y).stroke(); doc.moveDown(0.3); };
    doc.font('Helvetica-Bold').fontSize(14).text(t.title); doc.font('Helvetica').fontSize(8).fillColor('#444').text(`${meta.herbarium}  |  Generated ${meta.at} UTC by ${meta.by}  |  ${t.rows.length} row(s)`).fillColor('#000').moveDown();
    header();
    doc.font('Helvetica').fontSize(7.5);
    for (const row of t.rows) {
      if (doc.y > doc.page.height - 60) { doc.addPage(); header(); doc.font('Helvetica').fontSize(7.5); }
      const y = doc.y;
      row.forEach((c, i) => doc.text(fmt(c).slice(0, 60), 36 + i * colW, y, { width: colW - 4, lineBreak: false, ellipsis: true }));
      doc.y = y + 11;
    }
    if (!t.rows.length) doc.text('No records.');
    doc.end();
  });
}

export async function generate(type: ReportType, format: 'csv' | 'pdf', herbariumId: string, actor: AuthContext, ctx: AuditCtx) {
  if (!hasHerbariumAccess(actor, herbariumId)) throw forbidden('You do not have access to this herbarium');
  const h = await db.selectFrom('herbaria').select('name').where('id', '=', herbariumId).executeTakeFirst();
  if (!h) throw notFound('Herbarium not found');
  const t = await build(type, herbariumId, actor);
  if (t.rows.length > CSV_ROW_LIMIT) throw businessRule(`Report exceeds ${CSV_ROW_LIMIT} rows; split it by filtering`);
  if (format === 'pdf' && t.rows.length > PDF_ROW_LIMIT) throw businessRule(`PDF reports are limited to ${PDF_ROW_LIMIT} rows (this one has ${t.rows.length}); use CSV`);
  const at = new Date().toISOString().slice(0, 16).replace('T', ' ');
  const body = format === 'pdf' ? await toPdf(t, { herbarium: h.name, by: actor.fullName, at }) : Buffer.from('\uFEFF' + [csvRow(t.columns), ...t.rows.map(csvRow)].join('\r\n') + '\r\n', 'utf8');
  await db.transaction().execute((trx) => recordAudit(trx, ctx, { action: 'report.generated', entityType: 'report', entityId: null, after: { type, format, herbariumId, rows: t.rows.length } }));
  return { body, filename: `${type}.${format}`, contentType: format === 'pdf' ? 'application/pdf' : 'text/csv; charset=utf-8' };
}
