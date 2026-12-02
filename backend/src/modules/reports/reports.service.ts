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

const fmt = (v: unknown) => {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const s = String(v);
  // Shorten full UUIDs in narrow ID columns so they stay legible without wrapping into adjacent cells
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s) ? s.slice(0, 8) : s;
};

function computeColumnWidths(t: Table, totalWidth: number): number[] {
  const weights = t.columns.map((col, i) => {
    const sampleMax = t.rows.slice(0, 40).reduce((mx, r) => Math.max(mx, fmt(r[i]).length), col.length);
    return Math.min(34, Math.max(7, sampleMax + 2));
  });
  const sum = weights.reduce((a, b) => a + b, 0) || 1;
  return weights.map((w) => (w / sum) * totalWidth);
}

function toPdf(t: Table, meta: { herbarium: string; by: string; at: string }): Promise<Buffer> {
  return new Promise((resolve) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 36, bufferPages: true, info: { Title: t.title } });
    const chunks: Buffer[] = []; doc.on('data', (c: Buffer) => chunks.push(c)); doc.on('end', () => resolve(Buffer.concat(chunks)));

    const left = 36;
    const width = doc.page.width - 72;
    const bottomLimit = doc.page.height - 46;
    const colWidths = computeColumnWidths(t, width);
    const colOffsets = colWidths.reduce<number[]>((acc, _w, i) => {
      acc.push(i === 0 ? left : acc[i - 1]! + colWidths[i - 1]!);
      return acc;
    }, []);

    const drawHeader = () => {
      doc.font('Helvetica-Bold').fontSize(8).fillColor('#111');
      const headerHeights = t.columns.map((c, i) => doc.heightOfString(c, { width: colWidths[i]! - 6 }));
      const headerH = Math.max(11, ...headerHeights);
      const hy = doc.y;
      doc.save().rect(left, hy - 3, width, headerH + 6).fill('#edf2ed').restore();
      t.columns.forEach((c, i) => {
        doc.fillColor('#111').text(c, colOffsets[i]! + 3, hy, { width: colWidths[i]! - 6, height: headerH + 2, ellipsis: true });
      });
      const ruleY = hy + headerH + 3;
      doc.save().lineWidth(0.8).strokeColor('#4b5c50').moveTo(left, ruleY).lineTo(left + width, ruleY).stroke().restore();
      doc.y = ruleY + 5;
    };

    doc.font('Helvetica-Bold').fontSize(14).fillColor('#111').text(t.title, left, 36, { width });
    doc.font('Helvetica').fontSize(8).fillColor('#444')
      .text(`${meta.herbarium}  |  Generated ${meta.at} UTC by ${meta.by}  |  ${t.rows.length} row(s)`, left, doc.y + 2, { width });
    doc.fillColor('#000');
    doc.y += 10;

    drawHeader();

    t.rows.forEach((row, idx) => {
      doc.font('Helvetica').fontSize(7.5);
      const cellTexts = row.map((c) => fmt(c).slice(0, 120));
      const cellHeights = cellTexts.map((txt, i) => doc.heightOfString(txt, { width: colWidths[i]! - 6 }));
      const rowH = Math.min(26, Math.max(10, ...cellHeights));

      if (doc.y + rowH + 6 > bottomLimit) {
        doc.addPage();
        drawHeader();
      }

      const y = doc.y;
      if (idx % 2 === 1) {
        doc.save().rect(left, y - 2, width, rowH + 4).fill('#f8faf8').restore();
      }
      doc.font('Helvetica').fontSize(7.5).fillColor('#111');
      cellTexts.forEach((txt, i) => {
        doc.text(txt, colOffsets[i]! + 3, y, { width: colWidths[i]! - 6, height: rowH + 1, ellipsis: true });
      });
      const sepY = y + rowH + 2;
      doc.save().lineWidth(0.35).strokeColor('#e2e7e2').moveTo(left, sepY).lineTo(left + width, sepY).stroke().restore();
      doc.y = sepY + 3;
    });

    if (!t.rows.length) {
      doc.font('Helvetica-Oblique').fontSize(9).fillColor('#555').text('No records.', left, doc.y + 6);
    }

    const pages = doc.bufferedPageRange();
    for (let i = 0; i < pages.count; i++) {
      doc.switchToPage(pages.start + i);
      const oldBottom = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      doc.font('Helvetica').fontSize(7.5).fillColor('#666')
        .text(`Page ${i + 1} of ${pages.count}`, left, doc.page.height - 26, { width, align: 'right', lineBreak: false });
      doc.page.margins.bottom = oldBottom;
    }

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
