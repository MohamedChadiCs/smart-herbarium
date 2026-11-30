import crypto from 'node:crypto';
import path from 'node:path';
import { fileTypeFromBuffer } from 'file-type';
import { db } from '../../database/db';
import { storage } from '../../services/storage/storage';
import { AppError, businessRule, notFound } from '../../utils/errors';
import type { AuthContext } from '../../types/express';
import { recordAudit, type AuditCtx } from '../audit/audit.service';
import { canViewSpecimen, hasHerbariumAccess } from '../specimens/specimens.policy';
import { canLead, isActiveMember, membershipOf } from '../projects/projects.policy';
import { canViewObservationById } from '../observations/observations.policy';

const IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const DOC_MIMES = new Set([...IMAGE_MIMES, 'application/pdf']);

/** Display-only name: strip any path, control characters and overlong input. Never used on disk. */
const safeName = (n: string) => path.basename(n).replace(/[\u0000-\u001f\u007f"<>|:*?\\/]/g, '_').slice(0, 200) || 'file';

export async function upload(specimenId: string, file: { buffer: Buffer; originalname: string }, meta: { role: 'main_photo' | 'additional_photo' | 'attachment'; category?: string | null; caption?: string | null }, actor: AuthContext, ctx: AuditCtx) {
  // The browser-supplied MIME type and extension are ignored; the bytes decide.
  const detected = await fileTypeFromBuffer(file.buffer);
  const allowed = meta.role === 'attachment' ? DOC_MIMES : IMAGE_MIMES;
  if (!detected || !allowed.has(detected.mime)) throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', meta.role === 'attachment' ? 'Only JPEG, PNG, WebP or PDF files are accepted' : 'Photographs must be JPEG, PNG or WebP images');

  const key = `${new Date().getUTCFullYear()}/${crypto.randomUUID()}`;
  const fileId = crypto.randomUUID();
  let stored = false;
  try {
    await db.transaction().execute(async (trx) => {
      const s = await trx.selectFrom('specimens').select(['id', 'herbarium_id', 'record_status']).where('id', '=', specimenId).forUpdate().executeTakeFirst();
      if (!s || !hasHerbariumAccess(actor, s.herbarium_id)) throw notFound('Specimen not found');
      if (s.record_status !== 'active') throw businessRule('Files cannot be added to an archived specimen');
      await storage.put(key, file.buffer); stored = true;
      await trx.insertInto('files').values({ id: fileId, storage_key: key, original_name: safeName(file.originalname), mime_type: detected.mime, size_bytes: file.buffer.length, sha256: crypto.createHash('sha256').update(file.buffer).digest('hex'), uploaded_by: actor.userId }).execute();
      if (meta.role === 'main_photo') await trx.updateTable('specimen_files').set({ role: 'additional_photo' }).where('specimen_id', '=', specimenId).where('role', '=', 'main_photo').execute();
      await trx.insertInto('specimen_files').values({ specimen_id: specimenId, file_id: fileId, role: meta.role, category: meta.category ?? null, caption: meta.caption ?? null }).execute();
      await recordAudit(trx, ctx, { action: 'file.added', entityType: 'specimen', entityId: specimenId, after: { fileId, role: meta.role, mimeType: detected.mime, sizeBytes: file.buffer.length } });
    });
  } catch (e) {
    if (stored) await storage.delete(key).catch(() => undefined); // do not leave orphan bytes behind
    throw e;
  }
  return { id: fileId, role: meta.role, mimeType: detected.mime, sizeBytes: file.buffer.length, url: `/api/v1/files/${fileId}` };
}

/** Streams a file if the viewer may see its owner record (specimen, project, or observation). publicOnly: anonymous route. */
export async function openFile(fileId: string, actor: AuthContext | null, publicOnly: boolean) {
  const f = await db.selectFrom('files').select(['storage_key', 'mime_type', 'original_name']).where('id', '=', fileId).executeTakeFirst();
  if (!f) throw notFound('File not found');
  let visible = false;
  const sp = await db.selectFrom('specimen_files as sf').innerJoin('specimens as s', 's.id', 'sf.specimen_id').select(['sf.role', 's.herbarium_id', 's.visibility', 's.record_status']).where('sf.file_id', '=', fileId).executeTakeFirst();
  if (sp) {
    visible = publicOnly
      ? sp.visibility === 'public' && sp.record_status === 'active' && sp.role !== 'attachment'
      : hasHerbariumAccess(actor, sp.herbarium_id) || (canViewSpecimen(actor, sp) && sp.role !== 'attachment');
  } else if (!publicOnly && actor) {
    const pf = await db.selectFrom('project_files').select(['project_id', 'access']).where('file_id', '=', fileId).executeTakeFirst();
    if (pf) {
      const m = await membershipOf(db, pf.project_id, actor.userId);
      visible = isActiveMember(m) && (pf.access === 'members' || canLead(m)); // administrators do not get document access
    } else {
      const of = await db.selectFrom('observation_files').select('observation_id').where('file_id', '=', fileId).executeTakeFirst();
      visible = !!of && (await canViewObservationById(actor, of.observation_id));
    }
  }
  if (!visible || !(await storage.exists(f.storage_key))) throw notFound('File not found');
  return { stream: storage.getStream(f.storage_key), mimeType: f.mime_type, name: f.original_name, inline: f.mime_type.startsWith('image/') };
}
