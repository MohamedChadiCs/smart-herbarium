import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import bwipjs from 'bwip-js/node';
import { db, type Db } from '../../database/db';
import { env } from '../../config/env';
import { ACCESSION_RE, QR_CODE_RE, randomQrCode } from '../../utils/codes';
import { badRequest, notFound } from '../../utils/errors';
import type { AuthContext } from '../../types/express';
import { recordAudit, type AuditCtx } from '../audit/audit.service';
import { canViewSpecimen, hasHerbariumAccess } from '../specimens/specimens.policy';

export type Scheme = 'qr' | 'code128';
export const qrUrl = (code: string) => `${env.PUBLIC_BASE_URL.replace(/\/$/, '')}/s/${code}`;

/** Revokes any active code of the scheme and issues a new one. Call inside the caller's transaction. */
export async function issueCode(exec: Db, specimenId: string, scheme: Scheme, userId: string | null, accession: string) {
  const active = await exec.selectFrom('specimen_codes').select(['id', 'code_value']).where('specimen_id', '=', specimenId).where('scheme', '=', scheme).where('status', '=', 'active').executeTakeFirst();
  if (scheme === 'code128' && active) return { id: active.id, scheme, codeValue: active.code_value, replaced: false };
  if (active) await exec.updateTable('specimen_codes').set({ status: 'revoked', revoked_at: new Date() }).where('id', '=', active.id).execute();
  const value = scheme === 'qr' ? randomQrCode() : accession;
  const row = await exec.insertInto('specimen_codes').values({ specimen_id: specimenId, scheme, code_value: value, issued_by: userId, revoked_at: null }).returning('id').executeTakeFirstOrThrow();
  return { id: row.id, scheme, codeValue: value, replaced: !!active };
}

async function loadSpecimen(id: string) {
  const s = await db.selectFrom('specimens').select(['id', 'herbarium_id', 'accession_code', 'visibility', 'record_status']).where('id', '=', id).executeTakeFirst();
  return s;
}

export async function listCodes(specimenId: string, actor: AuthContext) {
  const s = await loadSpecimen(specimenId);
  if (!s || !hasHerbariumAccess(actor, s.herbarium_id)) throw notFound('Specimen not found');
  const rows = await db.selectFrom('specimen_codes').select(['id', 'scheme', 'code_value', 'status', 'issued_at', 'revoked_at']).where('specimen_id', '=', specimenId).orderBy('issued_at', 'desc').execute();
  return rows.map((r) => ({ id: r.id, scheme: r.scheme, codeValue: r.code_value, status: r.status, issuedAt: r.issued_at, revokedAt: r.revoked_at, url: r.scheme === 'qr' ? qrUrl(r.code_value) : null }));
}

export async function regenerate(specimenId: string, scheme: Scheme, actor: AuthContext, ctx: AuditCtx) {
  return db.transaction().execute(async (trx) => {
    const s = await trx.selectFrom('specimens').select(['id', 'herbarium_id', 'accession_code']).where('id', '=', specimenId).forUpdate().executeTakeFirst();
    if (!s || !hasHerbariumAccess(actor, s.herbarium_id)) throw notFound('Specimen not found');
    const c = await issueCode(trx, specimenId, scheme, actor.userId, s.accession_code);
    if (c.replaced) await recordAudit(trx, ctx, { action: 'code.regenerated', entityType: 'specimen', entityId: specimenId, after: { scheme } });
    return { scheme: c.scheme, codeValue: c.codeValue, url: scheme === 'qr' ? qrUrl(c.codeValue) : null };
  });
}

/** Resolves what a scanner read: a QR URL or code, or an accession number (Code 128). Authenticated. */
export async function resolveScan(raw: string, actor: AuthContext) {
  const value = raw.trim().replace(/^https?:\/\/[^/]+\/s\//i, '').replace(/\/$/, '');
  let code: { id: string; specimen_id: string; status: string; scheme: string } | undefined;
  if (QR_CODE_RE.test(value)) {
    code = await db.selectFrom('specimen_codes').select(['id', 'specimen_id', 'status', 'scheme']).where('scheme', '=', 'qr').where('code_value', '=', value).executeTakeFirst();
  } else if (ACCESSION_RE.test(value.toUpperCase())) {
    code = await db.selectFrom('specimen_codes').select(['id', 'specimen_id', 'status', 'scheme']).where('scheme', '=', 'code128').where('code_value', '=', value.toUpperCase()).executeTakeFirst();
  } else throw badRequest('Unrecognised code format');
  const s = code ? await loadSpecimen(code.specimen_id) : undefined;
  // Unknown, revoked-to-nobody and inaccessible all look the same to the caller.
  if (!code || !s || !canViewSpecimen(actor, s)) throw notFound('This code is not valid');
  if (code.status === 'active') {
    await db.insertInto('specimen_scan_events').values({ specimen_id: s.id, code_id: code.id, user_id: actor.userId }).execute();
  }
  return { specimenId: s.id, accessionCode: s.accession_code, codeStatus: code.status, recordStatus: s.record_status };
}

export async function resolvePublicQr(value: string): Promise<string | null> {
  if (!QR_CODE_RE.test(value)) return null;
  const row = await db.selectFrom('specimen_codes as c').innerJoin('specimens as s', 's.id', 'c.specimen_id')
    .select('s.id').where('c.scheme', '=', 'qr').where('c.code_value', '=', value).where('c.status', '=', 'active')
    .where('s.visibility', '=', 'public').where('s.record_status', '=', 'active').executeTakeFirst();
  return row?.id ?? null;
}

export async function codeImage(specimenId: string, scheme: Scheme, actor: AuthContext) {
  const s = await loadSpecimen(specimenId);
  if (!s || !hasHerbariumAccess(actor, s.herbarium_id)) throw notFound('Specimen not found');
  const c = await db.selectFrom('specimen_codes').select('code_value').where('specimen_id', '=', specimenId).where('scheme', '=', scheme).where('status', '=', 'active').executeTakeFirst();
  if (!c) throw notFound('No active code of this type');
  return scheme === 'qr'
    ? QRCode.toBuffer(qrUrl(c.code_value), { errorCorrectionLevel: 'M', margin: 1, width: 400 })
    : bwipjs.toBuffer({ bcid: 'code128', text: c.code_value, scale: 3, height: 12, includetext: true });
}

/** One label (80 x 50 mm) per page. Content: QR/Code128 + accession number + herbarium + accepted name. */
export async function buildLabelsPdf(specimenIds: string[], scheme: Scheme | 'both', actor: AuthContext, ctx: AuditCtx): Promise<Buffer> {
  const rows = await db.selectFrom('specimens as s').innerJoin('herbaria as h', 'h.id', 's.herbarium_id')
    .leftJoin('identifications as i', (j) => j.onRef('i.specimen_id', '=', 's.id').on('i.is_current', '=', true))
    .leftJoin('taxa as t', 't.id', 'i.taxon_id')
    .select(['s.id', 's.herbarium_id', 's.accession_code', 'h.name as herbarium', 't.scientific_name as taxon'])
    .where('s.id', 'in', specimenIds).execute();
  const allowed = rows.filter((r) => hasHerbariumAccess(actor, r.herbarium_id));
  if (allowed.length !== new Set(specimenIds).size) throw notFound('One or more specimens were not found');
  const codes = await db.selectFrom('specimen_codes').select(['specimen_id', 'scheme', 'code_value']).where('specimen_id', 'in', specimenIds).where('status', '=', 'active').execute();

  const mm = (n: number) => (n / 25.4) * 72;
  const doc = new PDFDocument({ size: [mm(80), mm(50)], margin: 0, autoFirstPage: false, info: { Title: 'Specimen labels' } });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));

  for (const id of specimenIds) {
    const r = allowed.find((x) => x.id === id)!;
    const qr = codes.find((c) => c.specimen_id === id && c.scheme === 'qr');
    const bar = codes.find((c) => c.specimen_id === id && c.scheme === 'code128');
    doc.addPage();
    const hasBarcode = (scheme === 'code128' || scheme === 'both') && Boolean(bar);
    const textBottomLimit = hasBarcode ? mm(34.5) : mm(46);
    let textX = mm(4);
    if ((scheme === 'qr' || scheme === 'both') && qr) {
      doc.image(await QRCode.toBuffer(qrUrl(qr.code_value), { errorCorrectionLevel: 'M', margin: 0, width: 300 }), mm(4), mm(4), { width: mm(28) });
      textX = mm(34.5);
    }
    const textWidth = mm(80) - textX - mm(3.5);

    doc.font('Courier-Bold').fontSize(9).fillColor('#000')
      .text(r.accession_code, textX, mm(4.5), { width: textWidth, height: mm(5), ellipsis: true });

    const herbY = Math.max(doc.y + mm(1), mm(10.5));
    const herbMaxH = Math.min(mm(10), Math.max(mm(4), textBottomLimit - herbY));
    doc.font('Helvetica').fontSize(7).fillColor('#222')
      .text(r.herbarium, textX, herbY, { width: textWidth, height: herbMaxH, ellipsis: true });

    if (r.taxon) {
      const taxonY = doc.y + mm(1.5);
      const taxonMaxH = textBottomLimit - taxonY;
      if (taxonMaxH >= mm(3.5)) {
        doc.font('Helvetica-Oblique').fontSize(8).fillColor('#000')
          .text(r.taxon, textX, taxonY, { width: textWidth, height: taxonMaxH, ellipsis: true });
      }
    }

    if (hasBarcode && bar) {
      doc.image(await bwipjs.toBuffer({ bcid: 'code128', text: bar.code_value, scale: 2, height: 8, includetext: false }), mm(4), mm(36), { width: mm(72), height: mm(9) });
    }
  }
  doc.end();
  const pdf = await done;
  await db.transaction().execute((trx) => recordAudit(trx, ctx, { action: 'labels.printed', entityType: 'specimen', entityId: specimenIds.length === 1 ? specimenIds[0] : null, after: { count: specimenIds.length, scheme } }));
  return pdf;
}
