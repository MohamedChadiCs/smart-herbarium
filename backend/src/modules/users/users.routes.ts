import { Router } from 'express';
import { z } from 'zod';
import { createUserSchema, setRolesSchema, setUserHerbariaSchema, updateUserSchema } from '@herbarium/shared';
import { authenticate } from '../../middleware/authenticate';
import { requireAnyPermission, requirePermission } from '../../middleware/authorize';
import { paginationSchema } from '../../utils/pagination';
import { ctxOf } from '../audit/audit.service';
import * as svc from './users.service';

const idParam = z.object({ id: z.string().uuid() });
const listQuery = paginationSchema.extend({
  q: z.string().trim().max(100).optional(),
  status: z.enum(['pending', 'active', 'disabled']).optional(),
  role: z.string().max(40).optional(),
});

export const usersRouter = Router();
usersRouter.use(authenticate);

usersRouter.get('/', requirePermission('user:read'), async (req, res) => {
  res.json(await svc.listUsers(listQuery.parse(req.query), req.auth!));
});
usersRouter.post('/', requirePermission('user:create'), async (req, res) => {
  res.status(201).json({ data: await svc.createUser(createUserSchema.parse(req.body), req.auth!, ctxOf(req)) });
});
usersRouter.get('/:id', requirePermission('user:read'), async (req, res) => {
  res.json({ data: await svc.getUser(idParam.parse(req.params).id, req.auth!) });
});
usersRouter.patch('/:id', requirePermission('user:update'), async (req, res) => {
  res.json({ data: await svc.updateUser(idParam.parse(req.params).id, updateUserSchema.parse(req.body), req.auth!, ctxOf(req)) });
});
usersRouter.put('/:id/roles', requirePermission('role:assign'), async (req, res) => {
  const { roleCodes } = setRolesSchema.parse(req.body);
  res.json({ data: await svc.setUserRoles(idParam.parse(req.params).id, roleCodes, req.auth!, ctxOf(req)) });
});
usersRouter.put('/:id/herbaria', requireAnyPermission('institution:manage', 'collection:manage'), async (req, res) => {
  const { herbariumIds } = setUserHerbariaSchema.parse(req.body);
  res.json({ data: await svc.setUserHerbaria(idParam.parse(req.params).id, herbariumIds, req.auth!, ctxOf(req)) });
});

export const rolesRouter = Router();
rolesRouter.get('/', authenticate, requirePermission('role:read'), async (_req, res) => {
  res.json({ data: await svc.listRoles() });
});
