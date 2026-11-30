import crypto from 'node:crypto';
import path from 'node:path';
import { fileTypeFromBuffer } from 'file-type';
import type { Db } from '../../database/db';
import { storage } from '../../services/storage/storage';
import { AppError } from '../../utils/errors';

export const IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const DOC_MIMES = new Set([
  ...IMAGE_MIMES, 'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.oasis.opendocument.text', 'application/vnd.oasis.opendocument.spreadsheet',
]);

/** Display-only name: strip any path, control characters, and overlong input. Never used on disk. */
export const safeName = (n: string) => path.basename(n).replace(/[\u0000-\u001f\u007f"<>|:*?\\/]/g, '_').slice(0, 200) || 'file';

const isPlainText = (b: Buffer) => { if (b.includes(0)) return false; try { new TextDecoder('utf-8', { fatal: true }).decode(b); return true; } catch { return false; } };

/** The bytes decide the type. The browser's MIME type and the extension are only hints for plain text, which has no signature. */
export async function detectUpload(buffer: Buffer, filename: string, kind: 'image' | 'document'): Promise<string> {
  const detected = await fileTypeFromBuffer(buffer);
  const allowed = kind === 'image' ? IMAGE_MIMES : DOC_MIMES;
  if (detected && allowed.has(detected.mime)) {
    if (buffer.includes('vbaProject.bin')) throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Macro-enabled Office files are not accepted');
    return detected.mime;
  }
  const ext = path.extname(filename).toLowerCase();
  if (kind === 'document' && !detected && (ext === '.txt' || ext === '.csv') && isPlainText(buffer)) return ext === '.csv' ? 'text/csv' : 'text/plain';
  throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', kind === 'image' ? 'Only JPEG, PNG or WebP images are accepted' : 'Accepted: images, PDF, Word/Excel/PowerPoint/OpenDocument files without macros, and .txt/.csv');
}

export interface StoredFile { id: string; key: string; mime: string; size: number }
/** Writes bytes and the files row. The caller must delete `key` if its surrounding transaction later fails. */
export async function persistFile(trx: Db, buffer: Buffer, mime: string, originalName: string, userId: string): Promise<StoredFile> {
  const key = `${new Date().getUTCFullYear()}/${crypto.randomUUID()}`;
  const id = crypto.randomUUID();
  await storage.put(key, buffer);
  await trx.insertInto('files').values({ id, storage_key: key, original_name: safeName(originalName), mime_type: mime, size_bytes: buffer.length, sha256: crypto.createHash('sha256').update(buffer).digest('hex'), uploaded_by: userId }).execute();
  return { id, key, mime, size: buffer.length };
}
