import type { RequestHandler } from 'express';
import type { Permission } from '@herbarium/shared';
import { forbidden, unauthenticated } from '../utils/errors';

export const requirePermission = (...perms: Permission[]): RequestHandler => {
  const handler: RequestHandler = (req, _res, next) => {
    if (!req.auth) return next(unauthenticated());
    if (!perms.every((p) => req.auth!.permissions.has(p))) return next(forbidden());
    next();
  };
  (handler as unknown as { permissions: string[] }).permissions = perms; // read by the route inventory
  return handler;
};

export const requireAnyPermission = (...perms: Permission[]): RequestHandler => {
  const handler: RequestHandler = (req, _res, next) => {
    if (!req.auth) return next(unauthenticated());
    if (!perms.some((p) => req.auth!.permissions.has(p))) return next(forbidden());
    next();
  };
  (handler as unknown as { permissions: string[] }).permissions = perms; // read by the route inventory
  return handler;
};
