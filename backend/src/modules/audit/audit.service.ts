import type { Request } from 'express';
import type { Db } from '../../database/db';

export interface AuditCtx { actorId: string | null; ip: string | null; requestId: string | null }
export interface AuditEntry {
  action: string; entityType: string; entityId?: string | null;
  before?: unknown; after?: unknown;
}

export const ctxOf = (req: Request): AuditCtx => ({
  actorId: req.auth?.userId ?? null, ip: req.ip ?? null, requestId: req.requestId ?? null,
});

const SENSITIVE = new Set(['password', 'password_hash', 'passwordHash', 'token', 'token_hash', 'refreshToken', 'accessToken']);
function scrub(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(scrub);
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    return Object.fromEntries(Object.entries(value).filter(([k]) => !SENSITIVE.has(k)).map(([k, v]) => [k, scrub(v)]));
  }
  return value;
}

/** Pass the active transaction so the audit row commits or rolls back with the change it describes. */
export async function recordAudit(exec: Db, ctx: AuditCtx, e: AuditEntry): Promise<void> {
  await exec.insertInto('audit_logs').values({
    actor_id: ctx.actorId, action: e.action, entity_type: e.entityType,
    entity_id: e.entityId ?? null,
    before: e.before === undefined ? null : JSON.stringify(scrub(e.before)),
    after: e.after === undefined ? null : JSON.stringify(scrub(e.after)),
    ip: ctx.ip, request_id: ctx.requestId,
  }).execute();
}
