import { z } from 'zod';
import { PHYSICAL_CONDITIONS } from './specimen.schemas';

const optText = (max: number) => z.string().trim().max(max).transform((v) => (v === '' ? null : v)).nullable().optional();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');

export const NOTIFICATION_CATEGORIES = ['specimen', 'identification', 'loan', 'conservation', 'project', 'system'] as const;

export const storageTypeCreateSchema = z.object({
  herbariumId: z.string().uuid(), name: z.string().trim().min(2).max(60), levelOrder: z.number().int().min(1).max(20),
}).strict();
export const storageUnitCreateSchema = z.object({
  herbariumId: z.string().uuid(), typeId: z.string().uuid(), parentId: z.string().uuid().nullable().optional(),
  code: z.string().trim().min(1).max(30).regex(/^[A-Za-z0-9._-]+$/, 'Letters, digits, dot, underscore, hyphen'),
  name: optText(120), capacity: z.number().int().min(0).max(100000).nullable().optional(),
}).strict();
export const storageUnitUpdateSchema = z.object({
  name: optText(120), capacity: z.number().int().min(0).max(100000).nullable().optional(), isActive: z.boolean().optional(),
}).strict();
export const transferSchema = z.object({ storageUnitId: z.string().uuid(), reason: optText(300) }).strict();
export const bulkTransferSchema = z.object({
  specimenIds: z.array(z.string().uuid()).min(1).max(100), storageUnitId: z.string().uuid(), reason: optText(300),
}).strict();
export const markMissingSchema = z.object({ note: z.string().trim().min(3).max(300) }).strict();

export const loanRequestSchema = z.object({
  specimenIds: z.array(z.string().uuid()).min(1).max(50), purpose: z.string().trim().min(10).max(2000),
  borrowerInstitution: optText(200), notes: optText(1000),
}).strict();
export const loanApproveSchema = z.object({ dueOn: isoDate.optional(), comment: optText(1000) }).strict();
export const loanRejectSchema = z.object({ comment: z.string().trim().min(3).max(1000) }).strict();
export const loanDispatchSchema = z.object({ notes: optText(1000) }).strict();
export const loanReturnSchema = z.object({
  items: z.array(z.object({
    specimenId: z.string().uuid(), condition: z.enum(PHYSICAL_CONDITIONS), notes: optText(1000), storageUnitId: z.string().uuid().optional(),
  }).strict()).min(1).max(50),
}).strict();

export const conservationCreateSchema = z.object({
  specimenId: z.string().uuid(), kind: z.enum(['inspection', 'intervention', 'damage_report']),
  condition: z.enum(PHYSICAL_CONDITIONS).optional(), damageCategory: optText(80), description: optText(2000),
  recommendations: optText(2000), performedOn: isoDate.optional(), nextInspectionDue: isoDate.nullable().optional(),
}).strict().refine((c) => c.kind !== 'inspection' || c.condition !== undefined, { message: 'An inspection must record a condition', path: ['condition'] })
  .refine((c) => c.kind !== 'damage_report' || !!c.description, { message: 'A damage report needs a description', path: ['description'] });

export const preferencesSchema = z.object({
  preferences: z.array(z.object({ category: z.enum(NOTIFICATION_CATEGORIES), enabled: z.boolean() }).strict()).min(1).max(NOTIFICATION_CATEGORIES.length),
}).strict();
