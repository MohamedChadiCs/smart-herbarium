import { z } from 'zod';
import { PHYSICAL_CONDITIONS, VISIBILITIES } from './specimen.schemas';

/** Field catalogue for the advanced query builder: the ONLY fields and operators a query may use. */
export const SEARCH_FIELDS = {
  family: { kind: 'uuid', operators: ['eq', 'in'] },
  genus: { kind: 'uuid', operators: ['eq', 'in'] },
  taxon: { kind: 'uuid', operators: ['eq'] }, // matches the taxon and all its descendants
  scientificName: { kind: 'text', operators: ['eq', 'contains'] },
  commonName: { kind: 'text', operators: ['contains'] },
  fieldNumber: { kind: 'text', operators: ['eq'] },
  region: { kind: 'text', operators: ['eq', 'contains'] },
  locality: { kind: 'text', operators: ['contains'] },
  collector: { kind: 'text', operators: ['contains'] },
  collectionYear: { kind: 'int', operators: ['eq', 'gte', 'lte', 'between'] },
  collectionDate: { kind: 'date', operators: ['gte', 'lte', 'between'] },
  identificationStatus: { kind: 'enum', values: ['identified', 'pending', 'unidentified'], operators: ['eq', 'neq'] },
  physicalCondition: { kind: 'enum', values: PHYSICAL_CONDITIONS, operators: ['eq', 'neq', 'in'] },
  availability: { kind: 'enum', values: ['in_collection', 'on_loan', 'missing'], operators: ['eq', 'neq', 'in'] },
  recordStatus: { kind: 'enum', values: ['active', 'archived'], operators: ['eq'] },
  visibility: { kind: 'enum', values: VISIBILITIES, operators: ['eq', 'neq'] },
  hasCoordinates: { kind: 'bool', operators: ['eq'] },
  hasPhoto: { kind: 'bool', operators: ['eq'] },
  herbariumId: { kind: 'uuid', operators: ['eq'] },
} as const;
export type SearchField = keyof typeof SEARCH_FIELDS;
export const SEARCH_FIELD_NAMES = Object.keys(SEARCH_FIELDS) as [SearchField, ...SearchField[]];
export const SEARCH_OPERATORS = ['eq', 'neq', 'in', 'contains', 'gte', 'lte', 'between'] as const;

const uuid = z.string().uuid();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export interface ConditionNode { type: 'condition'; field: SearchField; operator: (typeof SEARCH_OPERATORS)[number]; value: unknown }
export interface GroupNode { type: 'group'; op: 'and' | 'or'; children: QueryNode[] }
export type QueryNode = ConditionNode | GroupNode;

/** Checks operator and value shape against the catalogue. Returns an error message or null. */
export function validateCondition(c: ConditionNode): string | null {
  const spec = SEARCH_FIELDS[c.field] as { kind: string; operators: readonly string[]; values?: readonly string[] };
  if (!spec.operators.includes(c.operator)) return `Operator '${c.operator}' is not allowed for '${c.field}'`;
  const one = (v: unknown): boolean => {
    switch (spec.kind) {
      case 'uuid': return uuid.safeParse(v).success;
      case 'text': return typeof v === 'string' && v.trim().length > 0 && v.length <= 200;
      case 'int': return Number.isInteger(v) && (v as number) >= 1000 && (v as number) <= 3000;
      case 'date': return isoDate.safeParse(v).success;
      case 'bool': return typeof v === 'boolean';
      case 'enum': return typeof v === 'string' && !!spec.values?.includes(v);
      default: return false;
    }
  };
  if (c.operator === 'in') return Array.isArray(c.value) && c.value.length > 0 && c.value.length <= 50 && c.value.every(one) ? null : `'${c.field}' expects a non-empty list of valid values`;
  if (c.operator === 'between') return Array.isArray(c.value) && c.value.length === 2 && c.value.every(one) && (c.value[0] as string | number) <= (c.value[1] as string | number) ? null : `'${c.field}' between expects [from, to] in order`;
  return one(c.value) ? null : `Invalid value for '${c.field}'`;
}

const MAX_DEPTH = 4, MAX_CONDITIONS = 20;
const node: z.ZodType<QueryNode> = z.lazy(() => z.union([
  z.object({ type: z.literal('condition'), field: z.enum(SEARCH_FIELD_NAMES), operator: z.enum(SEARCH_OPERATORS), value: z.unknown() }).strict(),
  z.object({ type: z.literal('group'), op: z.enum(['and', 'or']), children: z.array(node).min(1).max(20) }).strict(),
]) as z.ZodType<QueryNode>);

function inspect(n: QueryNode, depth: number, acc: { count: number }, ctx: z.RefinementCtx) {
  if (depth > MAX_DEPTH) { ctx.addIssue({ code: 'custom', message: `Groups may nest at most ${MAX_DEPTH} levels` }); return; }
  if (n.type === 'condition') { acc.count++; const e = validateCondition(n); if (e) ctx.addIssue({ code: 'custom', message: e }); return; }
  n.children.forEach((c) => inspect(c, depth + 1, acc, ctx));
}
export const queryTreeSchema = node.superRefine((n, ctx) => { const acc = { count: 0 }; inspect(n, 1, acc, ctx); if (acc.count > MAX_CONDITIONS) ctx.addIssue({ code: 'custom', message: `At most ${MAX_CONDITIONS} conditions` }); });

export const searchRunSchema = z.object({
  query: queryTreeSchema, page: z.number().int().min(1).default(1), pageSize: z.number().int().min(1).max(100).default(25),
  sort: z.enum(['accession', 'scientificName', 'collectionDate', 'createdAt']).default('accession'), order: z.enum(['asc', 'desc']).default('asc'),
}).strict();
export const savedSearchSchema = z.object({ name: z.string().trim().min(2).max(100), query: queryTreeSchema, shared: z.boolean().default(false) }).strict();
export const duplicateProbeSchema = z.object({
  herbariumId: uuid, fieldNumber: z.string().trim().max(50).nullable().optional(), initialTaxonId: uuid.optional(),
  collection: z.object({ eventDate: isoDate.nullable().optional(), locality: z.string().trim().max(300).nullable().optional(), latitude: z.number().min(-90).max(90).nullable().optional(), longitude: z.number().min(-180).max(180).nullable().optional(), collectors: z.array(z.string().trim().min(2).max(150)).max(20).optional() }).strict().optional(),
}).strict();
export const duplicateReviewSchema = z.object({ decision: z.enum(['not_duplicate', 'confirmed_duplicate']), note: z.string().trim().max(500).nullable().optional() }).strict();
