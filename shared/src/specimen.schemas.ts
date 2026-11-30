import { z } from 'zod';

export const PHYSICAL_CONDITIONS = ['excellent', 'good', 'fair', 'poor', 'critical'] as const;
export const VISIBILITIES = ['private', 'institutional', 'public'] as const;
export const FILE_ROLES = ['main_photo', 'additional_photo', 'attachment'] as const;

const text = (max: number) =>
  z.string().trim().max(max).transform((v) => (v === '' ? null : v)).nullable().optional();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
  .refine((v) => { const d = new Date(`${v}T00:00:00Z`); return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v; }, 'Invalid date');
const nullableDate = isoDate.nullable().optional();

export const collectionSchema = z.object({
  eventDate: nullableDate,
  locality: text(300),
  region: text(150),
  habitat: text(500),
  altitudeM: z.number().min(-500).max(9000).nullable().optional(),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  coordinateUncertaintyM: z.number().int().min(0).max(1_000_000).nullable().optional(),
  environmentalNotes: text(2000),
  collectors: z.array(z.string().trim().min(2).max(150)).max(20).optional(),
}).strict().refine(
  (c) => (c.latitude == null) === (c.longitude == null),
  { message: 'Latitude and longitude must be provided together', path: ['latitude'] },
);

export const morphologySchema = z.object({
  leaf: text(2000), flower: text(2000), fruit: text(2000), root: text(2000), other: text(2000),
}).strict();

const body = {
  fieldNumber: text(50),
  commonName: text(200),
  description: text(5000),
  morphology: morphologySchema.optional(),
  preservationMethod: text(100),
  preservationDate: nullableDate,
  physicalCondition: z.enum(PHYSICAL_CONDITIONS).nullable().optional(),
  damageObservations: text(2000),
  conservationNotes: text(2000),
  lastInspectionDate: nullableDate,
};

export const specimenCreateSchema = z.object({
  herbariumId: z.string().uuid(),
  ...body,
  collection: collectionSchema.optional(),
  /** Optional first identification: stored as a PROPOSAL, never auto-approved. */
  initialTaxonId: z.string().uuid().optional(),
}).strict();

export const specimenUpdateSchema = z.object({
  ...body,
  collection: collectionSchema.optional(),
  visibility: z.enum(VISIBILITIES).optional(),
  restrictedCoordinates: z.boolean().optional(),
  version: z.number().int().positive(),
}).strict();

export const archiveSchema = z.object({ reason: z.string().trim().min(3).max(500) }).strict();

export type SpecimenCreateInput = z.infer<typeof specimenCreateSchema>;
export type SpecimenUpdateInput = z.infer<typeof specimenUpdateSchema>;
