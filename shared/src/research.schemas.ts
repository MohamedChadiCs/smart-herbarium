import { z } from 'zod';

const optText = (max: number) => z.string().trim().max(max).transform((v) => (v === '' ? null : v)).nullable().optional();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');

export const PROJECT_STATUSES = ['planning', 'active', 'on_hold', 'completed', 'archived'] as const;
export const PROJECT_ROLES = ['owner', 'lead', 'contributor', 'viewer'] as const;
export const ASSIGNABLE_ROLES = ['lead', 'contributor', 'viewer'] as const;
export const OBSERVATION_STATUSES = ['unverified', 'verified', 'rejected', 'needs_revision'] as const;

export const projectCreateSchema = z.object({
  title: z.string().trim().min(5).max(200), description: optText(5000), objectives: optText(5000), domain: optText(120),
  startDate: isoDate.nullable().optional(), expectedEndDate: isoDate.nullable().optional(),
  visibility: z.enum(['private', 'internal']).default('private'),
}).strict().refine((p) => !p.startDate || !p.expectedEndDate || p.expectedEndDate >= p.startDate, { message: 'Expected end must not precede the start', path: ['expectedEndDate'] });

export const projectUpdateSchema = z.object({
  title: z.string().trim().min(5).max(200).optional(), description: optText(5000), objectives: optText(5000), domain: optText(120),
  startDate: isoDate.nullable().optional(), expectedEndDate: isoDate.nullable().optional(),
  status: z.enum(['planning', 'active', 'on_hold', 'completed']).optional(), visibility: z.enum(['private', 'internal']).optional(),
  version: z.number().int().positive(),
}).strict();

export const memberInviteSchema = z.object({ userId: z.string().uuid(), role: z.enum(ASSIGNABLE_ROLES), responsibilities: optText(500) }).strict();
export const memberUpdateSchema = z.object({ role: z.enum(ASSIGNABLE_ROLES).optional(), responsibilities: optText(500) }).strict();
export const joinRequestSchema = z.object({ message: optText(500) }).strict();
export const approveMemberSchema = z.object({ role: z.enum(ASSIGNABLE_ROLES).default('contributor') }).strict();

export const milestoneCreateSchema = z.object({ title: z.string().trim().min(3).max(200), description: optText(1000), dueOn: isoDate.nullable().optional() }).strict();
export const milestoneUpdateSchema = z.object({ title: z.string().trim().min(3).max(200).optional(), description: optText(1000), dueOn: isoDate.nullable().optional(), completed: z.boolean().optional() }).strict();
export const noteSchema = z.object({ body: z.string().trim().min(1).max(5000) }).strict();
export const projectSpecimenSchema = z.object({ specimenId: z.string().uuid(), note: optText(300) }).strict();

export const publicationSchema = z.object({
  title: z.string().trim().min(3).max(300), authors: z.string().trim().min(2).max(500), venue: optText(200),
  year: z.number().int().min(1700).max(2100), doi: z.string().trim().regex(/^10\.\d{4,9}\/\S+$/, 'Not a valid DOI').nullable().optional(),
  url: z.string().trim().url().max(500).nullable().optional(), abstract: optText(3000),
}).strict();
export const publicationUpdateSchema = publicationSchema.partial().strict();

export const observationCreateSchema = z.object({
  specimenId: z.string().uuid(), projectId: z.string().uuid().nullable().optional(), observedOn: isoDate.optional(),
  categoryCode: z.string().trim().min(2).max(40), description: z.string().trim().min(5).max(5000), interpretation: optText(5000),
}).strict();
export const observationUpdateSchema = z.object({
  observedOn: isoDate.optional(), categoryCode: z.string().trim().min(2).max(40).optional(),
  description: z.string().trim().min(5).max(5000).optional(), interpretation: optText(5000), version: z.number().int().positive(),
}).strict();
export const observationReviewSchema = z.object({ decision: z.enum(['verified', 'rejected', 'needs_revision']), comment: optText(2000) }).strict()
  .refine((r) => r.decision === 'verified' || !!r.comment, { message: 'A comment is required unless the observation is verified', path: ['comment'] });
export const commentSchema = z.object({ body: z.string().trim().min(1).max(2000) }).strict();
export const observationCategorySchema = z.object({ code: z.string().trim().regex(/^[a-z_]{2,40}$/), name: z.string().trim().min(2).max(80) }).strict();
