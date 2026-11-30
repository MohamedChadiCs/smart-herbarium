import crypto from 'node:crypto';
import { db } from '../../database/db';
import { env } from '../../config/env';
import { unauthenticated, AppError } from '../../utils/errors';
import { dummyHash, hashToken, newRefreshToken, signAccessToken, verifyPassword } from '../../utils/security';
import { recordAudit, type AuditCtx } from '../audit/audit.service';
import * as repo from './auth.repository';

export interface ClientInfo { ip: string | null; userAgent: string | null }
export interface IssuedTokens { accessToken: string; refreshToken: string; refreshExpiresAt: Date; accessExpiresInSec: number }

const refreshExpiry = () => new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 86_400_000);
const invalidCredentials = () => unauthenticated('Invalid email or password');

export async function login(email: string, password: string, client: ClientInfo, ctx: AuditCtx): Promise<IssuedTokens> {
  const user = await repo.findUserByEmail(email);
  const hash = user?.password_hash ?? (await dummyHash());
  const passwordOk = await verifyPassword(hash, password);

  const locked = !!user?.locked_until && user.locked_until > new Date();
  if (!user || locked || user.status !== 'active' || !passwordOk) {
    if (user && user.status === 'active' && !locked && !passwordOk) {
      await repo.registerFailedLogin(user.id, env.LOCKOUT_MAX_ATTEMPTS, env.LOCKOUT_MINUTES);
    }
    await recordAudit(db, { ...ctx, actorId: user?.id ?? null }, {
      action: 'auth.login_failed', entityType: 'user', entityId: user?.id ?? null,
      after: { reason: !user ? 'unknown_user' : locked ? 'locked' : user.status !== 'active' ? 'inactive' : 'bad_password' },
    });
    // Same response for every failure so accounts cannot be enumerated.
    throw invalidCredentials();
  }

  const familyId = crypto.randomUUID();
  const refreshToken = newRefreshToken();
  const refreshExpiresAt = refreshExpiry();
  await db.transaction().execute(async (trx) => {
    await repo.registerSuccessfulLogin(trx, user.id);
    await repo.insertSession(trx, { userId: user.id, familyId, tokenHash: hashToken(refreshToken), expiresAt: refreshExpiresAt, ...client });
    await recordAudit(trx, { ...ctx, actorId: user.id }, { action: 'auth.login', entityType: 'user', entityId: user.id });
  });
  return { accessToken: signAccessToken({ sub: user.id, sid: familyId }), refreshToken, refreshExpiresAt, accessExpiresInSec: env.ACCESS_TOKEN_TTL_MIN * 60 };
}

/** Rotates the refresh token. Presenting an already-used token revokes the entire login family. */
export async function refresh(presented: string, client: ClientInfo, ctx: AuditCtx): Promise<IssuedTokens> {
  type Outcome = { tokens: IssuedTokens } | { reuse: string };
  const outcome: Outcome = await db.transaction().execute(async (trx) => {
    const s = await repo.findSessionByHash(trx, hashToken(presented));
    if (!s) throw unauthenticated('Invalid session');
    if (s.revoked_at) {
      await repo.revokeFamily(trx, s.family_id);
      await recordAudit(trx, { ...ctx, actorId: s.user_id }, { action: 'auth.refresh_reuse_detected', entityType: 'user', entityId: s.user_id });
      return { reuse: s.family_id };
    }
    if (s.expires_at <= new Date()) throw unauthenticated('Session expired');
    const user = await trx.selectFrom('users').select(['id', 'status']).where('id', '=', s.user_id).executeTakeFirst();
    if (!user || user.status !== 'active') throw unauthenticated('Invalid session');

    const next = newRefreshToken();
    const refreshExpiresAt = refreshExpiry();
    const created = await repo.insertSession(trx, { userId: s.user_id, familyId: s.family_id, tokenHash: hashToken(next), expiresAt: refreshExpiresAt, ...client });
    await repo.markSessionRotated(trx, s.id, created.id);
    return { tokens: { accessToken: signAccessToken({ sub: s.user_id, sid: s.family_id }), refreshToken: next, refreshExpiresAt, accessExpiresInSec: env.ACCESS_TOKEN_TTL_MIN * 60 } };
  });
  if ('reuse' in outcome) throw new AppError(401, 'UNAUTHENTICATED', 'Invalid session');
  return outcome.tokens;
}

export async function logout(presented: string | undefined, ctx: AuditCtx): Promise<void> {
  if (!presented) return;
  await db.transaction().execute(async (trx) => {
    const s = await repo.findSessionByHash(trx, hashToken(presented));
    if (!s) return;
    await repo.revokeFamily(trx, s.family_id);
    await recordAudit(trx, { ...ctx, actorId: s.user_id }, { action: 'auth.logout', entityType: 'user', entityId: s.user_id });
  });
}
