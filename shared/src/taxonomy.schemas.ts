import { z } from 'zod';

export const TAXONOMIC_RANK_CODES = ['kingdom', 'division', 'class', 'order', 'family', 'genus', 'species', 'subspecies', 'variety'] as const;
export type TaxonomicRankCode = (typeof TAXONOMIC_RANK_CODES)[number];

const optText = (max: number) => z.string().trim().max(max).transform((v) => (v === '' ? null : v)).nullable().optional();

export const taxonCreateSchema = z.object({
  rank: z.enum(TAXONOMIC_RANK_CODES),
  parentId: z.string().uuid().nullable().optional(),
  scientificName: z.string().trim().min(2).max(200).regex(/^[A-Za-z\u00D7][A-Za-z\u00D7.\- ]*$/, 'Letters, spaces, hyphens, and the hybrid sign only'),
  authorship: optText(200),
  status: z.enum(['accepted', 'synonym']).default('accepted'),
  acceptedTaxonId: z.string().uuid().nullable().optional(),
  referenceCitation: optText(500),
}).strict();

export const taxonUpdateSchema = z.object({
  scientificName: taxonCreateSchema.shape.scientificName.optional(),
  authorship: optText(200),
  status: z.enum(['accepted', 'synonym']).optional(),
  acceptedTaxonId: z.string().uuid().nullable().optional(),
  referenceCitation: optText(500),
}).strict();

export const synonymCreateSchema = z.object({
  name: z.string().trim().min(2).max(200),
  type: z.enum(['synonym', 'common', 'alternative']),
  language: z.string().trim().max(10).optional(),
  source: z.string().trim().max(300).optional(),
}).strict();

export const identificationProposeSchema = z.object({
  taxonId: z.string().uuid(),
  identifiedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  evidence: optText(3000),
  referenceCitation: optText(500),
  comments: optText(2000),
}).strict();

export const identificationApproveSchema = z.object({ comment: optText(2000) }).strict();
export const identificationRejectSchema = z.object({ comment: z.string().trim().min(3).max(2000) }).strict();
