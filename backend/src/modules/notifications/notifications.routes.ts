import { Router } from 'express';
import { z } from 'zod';
import { NOTIFICATION_CATEGORIES, preferencesSchema } from '@herbarium/shared';
import { authenticate } from '../../middleware/authenticate';
import { paginationSchema } from '../../utils/pagination';
import * as svc from './notifications.service';

const id = z.object({ id: z.string().uuid() });
const q = paginationSchema.extend({
  unreadOnly: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  category: z.enum(NOTIFICATION_CATEGORIES).optional(),
});

/** Everything here is scoped to the signed-in user; there is no way to read another user's notifications. */
export const notificationsRouter = Router();
notificationsRouter.use(authenticate);
notificationsRouter.get('/', async (req, res) => { res.json(await svc.list(req.auth!.userId, q.parse(req.query))); });
notificationsRouter.get('/unread-count', async (req, res) => { res.json({ data: { count: await svc.unreadCount(req.auth!.userId) } }); });
notificationsRouter.post('/read-all', async (req, res) => { res.json({ data: { updated: await svc.markAllRead(req.auth!.userId) } }); });
notificationsRouter.get('/preferences', async (req, res) => { res.json({ data: await svc.getPreferences(req.auth!.userId) }); });
notificationsRouter.put('/preferences', async (req, res) => { res.json({ data: await svc.setPreferences(req.auth!.userId, preferencesSchema.parse(req.body).preferences) }); });
notificationsRouter.post('/:id/read', async (req, res) => { await svc.markRead(req.auth!.userId, id.parse(req.params).id); res.status(204).end(); });
