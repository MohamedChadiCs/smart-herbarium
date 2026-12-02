import { z } from 'zod';
import { ROLE_CODES } from './permissions';

export const emailSchema = z.string().trim().toLowerCase().email().max(254);
export const passwordSchema = z.string().min(12, 'Password must be at least 12 characters').max(128);

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(256),
}).strict();

export const roleCodeSchema = z.enum(ROLE_CODES);

export const createUserSchema = z.object({
  email: emailSchema,
  fullName: z.string().trim().min(2).max(150),
  password: passwordSchema,
  roleCodes: z.array(roleCodeSchema).min(1).max(ROLE_CODES.length),
  institutionId: z.string().uuid().nullable().optional(),
}).strict();

export const updateUserSchema = z.object({
  fullName: z.string().trim().min(2).max(150).optional(),
  status: z.enum(['active', 'disabled']).optional(),
  institutionId: z.string().uuid().nullable().optional(),
  version: z.number().int().positive(),
}).strict();

export const setRolesSchema = z.object({
  roleCodes: z.array(roleCodeSchema).min(1).max(ROLE_CODES.length),
}).strict();

export const setUserHerbariaSchema = z.object({
  herbariumIds: z.array(z.string().uuid()).max(100),
}).strict();

export type LoginInput = z.infer<typeof loginSchema>;
export type CreateUserInput = z.infer<typeof createUserSchema>;
export type UpdateUserInput = z.infer<typeof updateUserSchema>;
