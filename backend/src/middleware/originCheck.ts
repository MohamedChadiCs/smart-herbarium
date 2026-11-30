import type { RequestHandler } from 'express';
import { env } from '../config/env';
import { forbidden } from '../utils/errors';

/** Defence in depth for cookie-authenticated endpoints (refresh/logout) on top of SameSite=Strict. */
export const originCheck: RequestHandler = (req, _res, next) => {
  const origin = req.headers.origin;
  if (origin && !env.corsOrigins.includes(origin)) return next(forbidden('Origin not allowed'));
  next();
};
