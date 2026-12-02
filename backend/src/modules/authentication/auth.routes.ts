import { Router, type Response } from 'express';
import { loginSchema } from '@herbarium/shared';
import { env } from '../../config/env';
import { db } from '../../database/db';
import { authenticate } from '../../middleware/authenticate';
import { originCheck } from '../../middleware/originCheck';
import { loginLimiter } from '../../middleware/rateLimit';
import { unauthenticated } from '../../utils/errors';
import { ctxOf } from '../audit/audit.service';
import * as service from './auth.service';

const COOKIE = 'hrb_refresh';
const cookieOpts = { httpOnly: true, secure: env.COOKIE_SECURE, sameSite: 'strict' as const, path: '/api/v1/auth' };

const setRefreshCookie = (res: Response, t: service.IssuedTokens) =>
  res.cookie(COOKIE, t.refreshToken, { ...cookieOpts, expires: t.refreshExpiresAt });

export const authRouter = Router();

authRouter.post('/login', loginLimiter, async (req, res) => {
  const { email, password } = loginSchema.parse(req.body);
  const t = await service.login(email, password, { ip: req.ip ?? null, userAgent: req.get('user-agent') ?? null }, ctxOf(req));
  setRefreshCookie(res, t);
  res.json({ data: { accessToken: t.accessToken, expiresInSec: t.accessExpiresInSec } });
});

authRouter.post('/refresh', originCheck, async (req, res) => {
  const presented = req.cookies?.[COOKIE];
  if (typeof presented !== 'string' || !presented) throw unauthenticated('No session');
  try {
    const t = await service.refresh(presented, { ip: req.ip ?? null, userAgent: req.get('user-agent') ?? null }, ctxOf(req));
    setRefreshCookie(res, t);
    res.json({ data: { accessToken: t.accessToken, expiresInSec: t.accessExpiresInSec } });
  } catch (err) {
    res.clearCookie(COOKIE, cookieOpts);
    throw err;
  }
});

authRouter.post('/logout', originCheck, async (req, res) => {
  await service.logout(req.cookies?.[COOKIE], ctxOf(req));
  res.clearCookie(COOKIE, cookieOpts);
  res.status(204).end();
});

authRouter.get('/me', authenticate, async (req, res) => {
  const a = req.auth!;
  const herbaria = a.herbariumIds.length
    ? (await db.selectFrom('herbaria as h').innerJoin('institutions as i', 'i.id', 'h.institution_id')
        .select(['h.id', 'h.name', 'h.code', 'h.accession_prefix', 'h.settings', 'i.name as institution_name'])
        .where('h.id', 'in', a.herbariumIds).where('h.is_active', '=', true).orderBy('h.name').execute())
        .map((h) => ({
          id: h.id, name: h.name, code: h.code, accessionPrefix: h.accession_prefix, institution: h.institution_name,
          location: ((h.settings as Record<string, unknown> | null)?.location as Record<string, unknown> | undefined) ?? null,
        }))
    : [];
  res.json({ data: { id: a.userId, email: a.email, fullName: a.fullName, institutionId: a.institutionId, roles: a.roles, permissions: [...a.permissions].sort(), herbariumIds: a.herbariumIds, herbaria } });
});
