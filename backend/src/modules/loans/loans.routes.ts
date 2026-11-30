import { Router } from 'express';
import { z } from 'zod';
import { loanApproveSchema, loanDispatchSchema, loanRejectSchema, loanRequestSchema, loanReturnSchema } from '@herbarium/shared';
import { authenticate } from '../../middleware/authenticate';
import { requirePermission } from '../../middleware/authorize';
import { paginationSchema } from '../../utils/pagination';
import { ctxOf } from '../audit/audit.service';
import * as svc from './loans.service';

const id = z.object({ id: z.string().uuid() });
const bool = z.enum(['true', 'false']).transform((v) => v === 'true');
const listQuery = paginationSchema.extend({
  status: z.enum(['requested', 'approved', 'rejected', 'dispatched', 'returned', 'cancelled']).optional(),
  overdue: bool.optional(), mine: bool.optional(),
});

export const loansRouter = Router();
loansRouter.use(authenticate);
loansRouter.get('/', requirePermission('loan:read'), async (req, res) => { res.json(await svc.listLoans(req.auth!, listQuery.parse(req.query))); });
loansRouter.post('/', requirePermission('loan:request'), async (req, res) => { res.status(201).json({ data: await svc.requestLoan(loanRequestSchema.parse(req.body), req.auth!, ctxOf(req)) }); });
loansRouter.get('/:id', requirePermission('loan:read'), async (req, res) => { res.json({ data: await svc.getLoan(id.parse(req.params).id, req.auth!) }); });
loansRouter.post('/:id/approve', requirePermission('loan:review'), async (req, res) => { res.json({ data: await svc.approveLoan(id.parse(req.params).id, loanApproveSchema.parse(req.body ?? {}), req.auth!, ctxOf(req)) }); });
loansRouter.post('/:id/reject', requirePermission('loan:review'), async (req, res) => { res.json({ data: await svc.rejectLoan(id.parse(req.params).id, loanRejectSchema.parse(req.body).comment, req.auth!, ctxOf(req)) }); });
loansRouter.post('/:id/cancel', requirePermission('loan:read'), async (req, res) => { res.json({ data: await svc.cancelLoan(id.parse(req.params).id, req.auth!, ctxOf(req)) }); });
loansRouter.post('/:id/dispatch', requirePermission('loan:process'), async (req, res) => { res.json({ data: await svc.dispatchLoan(id.parse(req.params).id, loanDispatchSchema.parse(req.body ?? {}).notes, req.auth!, ctxOf(req)) }); });
loansRouter.post('/:id/return', requirePermission('loan:process'), async (req, res) => { res.json({ data: await svc.returnLoan(id.parse(req.params).id, loanReturnSchema.parse(req.body), req.auth!, ctxOf(req)) }); });
