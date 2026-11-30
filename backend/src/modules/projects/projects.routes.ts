import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { approveMemberSchema, joinRequestSchema, memberInviteSchema, memberUpdateSchema, milestoneCreateSchema, milestoneUpdateSchema, noteSchema, projectCreateSchema, projectSpecimenSchema, projectUpdateSchema, publicationSchema, publicationUpdateSchema, PROJECT_STATUSES } from '@herbarium/shared';
import { env } from '../../config/env';
import { authenticate } from '../../middleware/authenticate';
import { requirePermission } from '../../middleware/authorize';
import { badRequest } from '../../utils/errors';
import { paginationSchema } from '../../utils/pagination';
import { ctxOf } from '../audit/audit.service';
import * as svc from './projects.service';

const uuid = z.string().uuid();
const id = z.object({ id: uuid });
const bool = z.enum(['true', 'false']).transform((v) => v === 'true');
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: env.MAX_UPLOAD_MB * 1024 * 1024, files: 1, fields: 5 } });

export const projectsRouter = Router();
projectsRouter.use(authenticate);
const read = requirePermission('project:read');

projectsRouter.get('/people', requirePermission('project:create'), async (req, res) => { res.json({ data: await svc.searchPeople(z.object({ q: z.string().trim().min(3).max(60) }).parse(req.query).q, req.auth!) }); });
projectsRouter.get('/', read, async (req, res) => { res.json(await svc.listProjects(req.auth!, paginationSchema.extend({ q: z.string().trim().max(100).optional(), status: z.enum(PROJECT_STATUSES).optional(), mine: bool.optional() }).parse(req.query))); });
projectsRouter.post('/', requirePermission('project:create'), async (req, res) => { res.status(201).json({ data: await svc.createProject(projectCreateSchema.parse(req.body), req.auth!, ctxOf(req)) }); });
projectsRouter.get('/:id', read, async (req, res) => { res.json({ data: await svc.getProject(id.parse(req.params).id, req.auth!) }); });
projectsRouter.patch('/:id', read, async (req, res) => { res.json({ data: await svc.updateProject(id.parse(req.params).id, projectUpdateSchema.parse(req.body), req.auth!, ctxOf(req)) }); });
projectsRouter.post('/:id/archive', read, async (req, res) => { res.json({ data: await svc.archiveProject(id.parse(req.params).id, true, req.auth!, ctxOf(req)) }); });
projectsRouter.post('/:id/restore', read, async (req, res) => { res.json({ data: await svc.archiveProject(id.parse(req.params).id, false, req.auth!, ctxOf(req)) }); });
projectsRouter.get('/:id/activity', read, async (req, res) => { res.json(await svc.activity(id.parse(req.params).id, req.auth!, paginationSchema.parse(req.query))); });
projectsRouter.get('/:id/export.csv', read, async (req, res) => {
  const type = z.object({ type: z.enum(['specimens', 'observations']) }).parse(req.query).type;
  const csv = await svc.exportDataset(id.parse(req.params).id, type, req.auth!, ctxOf(req));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8'); res.setHeader('Content-Disposition', `attachment; filename="project-${type}.csv"`); res.send('\uFEFF' + csv);
});

// members
projectsRouter.get('/:id/members', read, async (req, res) => { res.json({ data: await svc.listMembers(id.parse(req.params).id, req.auth!) }); });
projectsRouter.post('/:id/members', read, async (req, res) => { res.status(201).json({ data: await svc.inviteMember(id.parse(req.params).id, memberInviteSchema.parse(req.body), req.auth!, ctxOf(req)) }); });
projectsRouter.patch('/:id/members/:userId', read, async (req, res) => { res.json({ data: await svc.updateMember(id.parse(req.params).id, uuid.parse(req.params.userId), memberUpdateSchema.parse(req.body), req.auth!, ctxOf(req)) }); });
projectsRouter.delete('/:id/members/:userId', read, async (req, res) => { await svc.removeMember(id.parse(req.params).id, uuid.parse(req.params.userId), req.auth!, ctxOf(req)); res.status(204).end(); });
projectsRouter.post('/:id/members/:userId/approve', read, async (req, res) => { res.json({ data: await svc.decideJoinRequest(id.parse(req.params).id, uuid.parse(req.params.userId), true, approveMemberSchema.parse(req.body ?? {}).role, req.auth!, ctxOf(req)) }); });
projectsRouter.post('/:id/members/:userId/reject', read, async (req, res) => { res.json({ data: await svc.decideJoinRequest(id.parse(req.params).id, uuid.parse(req.params.userId), false, 'viewer', req.auth!, ctxOf(req)) }); });
projectsRouter.post('/:id/invitation/accept', read, async (req, res) => { await svc.respondToInvitation(id.parse(req.params).id, true, req.auth!, ctxOf(req)); res.status(204).end(); });
projectsRouter.post('/:id/invitation/decline', read, async (req, res) => { await svc.respondToInvitation(id.parse(req.params).id, false, req.auth!, ctxOf(req)); res.status(204).end(); });
projectsRouter.post('/:id/join-request', read, async (req, res) => { await svc.requestToJoin(id.parse(req.params).id, joinRequestSchema.parse(req.body ?? {}).message, req.auth!, ctxOf(req)); res.status(204).end(); });

// specimens, milestones, notes, publications, documents
projectsRouter.get('/:id/specimens', read, async (req, res) => { res.json({ data: await svc.listSpecimens(id.parse(req.params).id, req.auth!) }); });
projectsRouter.post('/:id/specimens', read, async (req, res) => { res.status(201).json({ data: await svc.addSpecimen(id.parse(req.params).id, projectSpecimenSchema.parse(req.body), req.auth!, ctxOf(req)) }); });
projectsRouter.delete('/:id/specimens/:specimenId', read, async (req, res) => { await svc.removeSpecimen(id.parse(req.params).id, uuid.parse(req.params.specimenId), req.auth!, ctxOf(req)); res.status(204).end(); });
projectsRouter.get('/:id/milestones', read, async (req, res) => { res.json({ data: await svc.listMilestones(id.parse(req.params).id, req.auth!) }); });
projectsRouter.post('/:id/milestones', read, async (req, res) => { res.status(201).json({ data: await svc.createMilestone(id.parse(req.params).id, milestoneCreateSchema.parse(req.body), req.auth!, ctxOf(req)) }); });
projectsRouter.patch('/:id/milestones/:mid', read, async (req, res) => { res.json({ data: await svc.updateMilestone(id.parse(req.params).id, uuid.parse(req.params.mid), milestoneUpdateSchema.parse(req.body), req.auth!, ctxOf(req)) }); });
projectsRouter.get('/:id/notes', read, async (req, res) => { res.json({ data: await svc.listNotes(id.parse(req.params).id, req.auth!) }); });
projectsRouter.post('/:id/notes', read, async (req, res) => { res.status(201).json({ data: await svc.addNote(id.parse(req.params).id, noteSchema.parse(req.body).body, req.auth!, ctxOf(req)) }); });
projectsRouter.patch('/:id/notes/:noteId', read, async (req, res) => { res.json({ data: await svc.editNote(id.parse(req.params).id, uuid.parse(req.params.noteId), noteSchema.parse(req.body).body, req.auth!, ctxOf(req)) }); });
projectsRouter.get('/:id/publications', read, async (req, res) => { res.json({ data: await svc.listPublications(id.parse(req.params).id, req.auth!) }); });
projectsRouter.post('/:id/publications', read, async (req, res) => { res.status(201).json({ data: await svc.addPublication(id.parse(req.params).id, publicationSchema.parse(req.body), req.auth!, ctxOf(req)) }); });
projectsRouter.patch('/:id/publications/:pubId', read, async (req, res) => { res.json({ data: await svc.updatePublication(id.parse(req.params).id, uuid.parse(req.params.pubId), publicationUpdateSchema.parse(req.body), req.auth!, ctxOf(req)) }); });
projectsRouter.get('/:id/files', read, async (req, res) => { res.json({ data: await svc.listDocuments(id.parse(req.params).id, req.auth!) }); });
projectsRouter.post('/:id/files', requirePermission('file:upload'), upload.single('file'), async (req, res) => {
  if (!req.file) throw badRequest('A file is required', [{ path: 'file', message: 'Required' }]);
  const meta = z.object({ category: z.string().trim().max(60).optional(), caption: z.string().trim().max(300).optional(), access: z.enum(['members', 'leads']).default('members') }).strict().parse(req.body);
  res.status(201).json({ data: await svc.uploadDocument(id.parse(req.params).id, req.file, meta, req.auth!, ctxOf(req)) });
});
