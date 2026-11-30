import crypto from 'node:crypto';
import { sql } from 'kysely';
import type { z } from 'zod';
import type { taxonCreateSchema, taxonUpdateSchema, synonymCreateSchema } from '@herbarium/shared';
import { db, type Db } from '../../database/db';
import { badRequest, businessRule, conflict, notFound } from '../../utils/errors';
import { offsetOf, pageMeta } from '../../utils/pagination';
import { recordAudit, type AuditCtx } from '../audit/audit.service';

type CreateInput = z.infer<typeof taxonCreateSchema>;
type UpdateInput = z.infer<typeof taxonUpdateSchema>;
type SynonymInput = z.infer<typeof synonymCreateSchema>;

const dupe = (e: unknown) => (e as { code?: string })?.code === '23505';
const words = (s: string) => s.trim().split(/\s+/).length;

/** Name shape by rank: single word above species, binomial for species, 3+ words below. */
function assertNameShape(rank: string, name: string) {
  const n = words(name);
  const ok = rank === 'species' ? n === 2 : rank === 'subspecies' || rank === 'variety' ? n >= 3 : n === 1;
  if (!ok) throw badRequest(`Scientific name does not fit rank '${rank}'`, [{ path: 'scientificName', message: 'Check the number of words for this rank' }]);
}

const toListDto = (t: { id: string; scientific_name: string; authorship: string | null; status: string; parent_id: string | null; accepted_taxon_id: string | null; family_id: string | null; genus_id: string | null; rank: string }) => ({
  id: t.id, scientificName: t.scientific_name, authorship: t.authorship, status: t.status, parentId: t.parent_id,
  acceptedTaxonId: t.accepted_taxon_id, familyId: t.family_id, genusId: t.genus_id, rank: t.rank,
});

export async function listRanks() {
  return db.selectFrom('taxonomic_ranks').select(['id', 'code', 'name', 'rank_order']).orderBy('rank_order').execute();
}

export async function listTaxa(q: { page: number; pageSize: number; q?: string; rank?: string; parentId?: string; status?: string; familyId?: string }) {
  let base = db.selectFrom('taxa as t').innerJoin('taxonomic_ranks as r', 'r.id', 't.rank_id');
  if (q.q) base = base.where('t.scientific_name', 'ilike', `%${q.q.replace(/[%_\\]/g, '\\$&')}%`);
  if (q.rank) base = base.where('r.code', '=', q.rank);
  if (q.parentId) base = base.where('t.parent_id', '=', q.parentId);
  if (q.status) base = base.where('t.status', '=', q.status as 'accepted');
  if (q.familyId) base = base.where('t.family_id', '=', q.familyId);
  const total = await base.select((eb) => eb.fn.countAll<string>().as('n')).executeTakeFirstOrThrow();
  const rows = await base.select(['t.id', 't.scientific_name', 't.authorship', 't.status', 't.parent_id', 't.accepted_taxon_id', 't.family_id', 't.genus_id', 'r.code as rank'])
    .orderBy('r.rank_order').orderBy('t.scientific_name').limit(q.pageSize).offset(offsetOf(q)).execute();
  return { data: rows.map(toListDto), meta: pageMeta(q, Number(total.n)) };
}

export async function getTaxon(id: string) {
  const t = await db.selectFrom('taxa as t').innerJoin('taxonomic_ranks as r', 'r.id', 't.rank_id')
    .select(['t.id', 't.scientific_name', 't.authorship', 't.status', 't.parent_id', 't.accepted_taxon_id', 't.path', 't.family_id', 't.genus_id', 't.reference_citation', 't.external_refs', 'r.code as rank'])
    .where('t.id', '=', id).executeTakeFirst();
  if (!t) throw notFound('Taxon not found');
  const ancestorIds = t.path.split('/').filter(Boolean).filter((x) => x !== id);
  const ancestors = ancestorIds.length
    ? await db.selectFrom('taxa as a').innerJoin('taxonomic_ranks as r', 'r.id', 'a.rank_id').select(['a.id', 'a.scientific_name', 'r.code as rank', 'r.rank_order'])
      .where('a.id', 'in', ancestorIds).orderBy('r.rank_order').execute()
    : [];
  const synonyms = await db.selectFrom('taxon_synonyms').select(['id', 'name', 'type', 'language', 'source']).where('taxon_id', '=', id).orderBy('name').execute();
  const children = await db.selectFrom('taxa').select((eb) => eb.fn.countAll<string>().as('n')).where('parent_id', '=', id).executeTakeFirstOrThrow();
  return {
    ...toListDto(t), referenceCitation: t.reference_citation, externalRefs: t.external_refs,
    ancestors: ancestors.map((a) => ({ id: a.id, scientificName: a.scientific_name, rank: a.rank })),
    synonyms, childCount: Number(children.n),
  };
}

async function validateAccepted(exec: Db, status: string, acceptedTaxonId: string | null | undefined, selfId?: string) {
  if (status === 'synonym') {
    if (!acceptedTaxonId) throw badRequest('A synonym must reference an accepted taxon', [{ path: 'acceptedTaxonId', message: 'Required' }]);
    if (acceptedTaxonId === selfId) throw businessRule('A taxon cannot be a synonym of itself');
    const a = await exec.selectFrom('taxa').select(['id', 'status']).where('id', '=', acceptedTaxonId).executeTakeFirst();
    if (!a) throw notFound('Accepted taxon not found');
    if (a.status !== 'accepted') throw businessRule('The referenced taxon must itself be accepted (no synonym chains)');
  } else if (acceptedTaxonId) {
    throw badRequest('acceptedTaxonId is only valid for synonyms');
  }
}

export async function createTaxon(input: CreateInput, actorId: string, ctx: AuditCtx) {
  const id = crypto.randomUUID();
  try {
    await db.transaction().execute(async (trx) => {
      const rank = await trx.selectFrom('taxonomic_ranks').select(['id', 'code', 'rank_order']).where('code', '=', input.rank).executeTakeFirstOrThrow();
      assertNameShape(rank.code, input.scientificName);
      let parent: { path: string; family_id: string | null; genus_id: string | null; rank_order: number } | undefined;
      if (input.parentId) {
        parent = await trx.selectFrom('taxa as p').innerJoin('taxonomic_ranks as r', 'r.id', 'p.rank_id')
          .select(['p.path', 'p.family_id', 'p.genus_id', 'r.rank_order']).where('p.id', '=', input.parentId).executeTakeFirst();
        if (!parent) throw notFound('Parent taxon not found');
        if (parent.rank_order >= rank.rank_order) throw businessRule('The parent must have a higher rank than the taxon');
        if (rank.rank_order >= 7 && parent.rank_order < 6) throw businessRule('Species and infraspecific taxa must sit under a genus or species');
        if (rank.rank_order >= 8 && parent.rank_order < 7) throw businessRule('Subspecies and varieties must sit under a species');
      } else if (rank.rank_order >= 6) {
        throw businessRule('Genera, species, subspecies and varieties require a parent taxon');
      }
      await validateAccepted(trx, input.status, input.acceptedTaxonId);
      await trx.insertInto('taxa').values({
        id, rank_id: rank.id, parent_id: input.parentId ?? null, scientific_name: input.scientificName, authorship: input.authorship ?? null,
        status: input.status, accepted_taxon_id: input.status === 'synonym' ? input.acceptedTaxonId ?? null : null,
        path: `${parent?.path ?? '/'}${id}/`,
        family_id: rank.code === 'family' ? id : parent?.family_id ?? null,
        genus_id: rank.code === 'genus' ? id : parent?.genus_id ?? null,
        reference_citation: input.referenceCitation ?? null, created_by: actorId,
      }).execute();
      await recordAudit(trx, ctx, { action: 'taxon.created', entityType: 'taxon', entityId: id, after: { rank: rank.code, scientificName: input.scientificName, status: input.status } });
    });
  } catch (e) { throw dupe(e) ? conflict('This taxon already exists under the same parent') : e; }
  return getTaxon(id);
}

export async function updateTaxon(id: string, input: UpdateInput, ctx: AuditCtx) {
  try {
    await db.transaction().execute(async (trx) => {
      const before = await trx.selectFrom('taxa as t').innerJoin('taxonomic_ranks as r', 'r.id', 't.rank_id')
        .select(['t.scientific_name', 't.authorship', 't.status', 't.accepted_taxon_id', 't.reference_citation', 'r.code as rank'])
        .where('t.id', '=', id).forUpdate().executeTakeFirst();
      if (!before) throw notFound('Taxon not found');
      const name = input.scientificName ?? before.scientific_name;
      if (input.scientificName) assertNameShape(before.rank, name);
      const status = input.status ?? before.status;
      const accepted = input.status === 'accepted' ? null : input.acceptedTaxonId !== undefined ? input.acceptedTaxonId : before.accepted_taxon_id;
      await validateAccepted(trx, status, accepted, id);
      await trx.updateTable('taxa').set({
        scientific_name: name,
        ...(input.authorship !== undefined && { authorship: input.authorship }),
        ...(input.referenceCitation !== undefined && { reference_citation: input.referenceCitation }),
        status, accepted_taxon_id: status === 'synonym' ? accepted : null,
      }).where('id', '=', id).execute();
      await recordAudit(trx, ctx, { action: 'taxon.updated', entityType: 'taxon', entityId: id, before, after: { ...input } });
    });
  } catch (e) { throw dupe(e) ? conflict('This taxon already exists under the same parent') : e; }
  return getTaxon(id);
}

export async function addSynonym(taxonId: string, input: SynonymInput, ctx: AuditCtx) {
  try {
    return await db.transaction().execute(async (trx) => {
      const t = await trx.selectFrom('taxa').select('id').where('id', '=', taxonId).executeTakeFirst();
      if (!t) throw notFound('Taxon not found');
      const row = await trx.insertInto('taxon_synonyms').values({ taxon_id: taxonId, name: input.name, type: input.type, language: input.language ?? null, source: input.source ?? null })
        .returning(['id', 'name', 'type', 'language', 'source']).executeTakeFirstOrThrow();
      await recordAudit(trx, ctx, { action: 'taxon.synonym_added', entityType: 'taxon', entityId: taxonId, after: row });
      return row;
    });
  } catch (e) { throw dupe(e) ? conflict('This name is already recorded for the taxon') : e; }
}
void sql;
