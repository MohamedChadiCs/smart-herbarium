import type { RequestHandler } from 'express';
import { unauthenticated } from '../utils/errors';
import { verifyAccessToken } from '../utils/security';
import { loadAuthContext } from '../modules/authentication/auth.repository';

/**
 * Token proves identity only. Status, roles and permissions are re-read from the database on every
 * request, so disabling a user or changing a role takes effect immediately.
 */
export const authenticate: RequestHandler = async (req, _res, next) => {
  try {
    const header = req.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
    const claims = token ? verifyAccessToken(token) : null;
    if (!claims) throw unauthenticated();
    const ctx = await loadAuthContext(claims.sub, claims.sid);
    if (!ctx) throw unauthenticated();
    req.auth = ctx;
    next();
  } catch (err) { next(err); }
};
(authenticate as unknown as { isAuthenticate: boolean }).isAuthenticate = true; // read by the route inventory
