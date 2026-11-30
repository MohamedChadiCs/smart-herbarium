import { sql } from 'kysely';
import { db } from '../../database/db';
import { businessRule, conflict, notFound } from '../../utils/errors';
import { recordAudit, type AuditCtx } from '../audit/audit.service';
import { matchName, type Checklist } from '../../services/external/gbif';

/** Read-only lookup. Nothing is written; the result is a suggestion with its source attached. */
export async function gbifLookup(name: string, checklist: Checklist) {
  const ext = await matchName(name, checklist);
  const target = (ext.canonicalName ?? name).toLowerCase();
  const local = await db.selectFrom('taxa as t').innerJoin('taxonomic_ranks as r', 'r.id', 't.rank_id').select(['t.id', 't.scientific_name', 't.status', 'r.code as rank', 't.external_refs'])
    .where(sql<boolean>`lower(t.scientific_name) = ${target}`).limit(10).execute();
  const hints: string[] = [];
  if (!ext.matched) hints.push('GBIF found no match for this name.');
  else if (!ext.reliable) hints.push(`The match is '${ext.matchType}' with confidence ${ext.confidence ?? 'unknown'}; verify it manually before relying on it.`);
  if (ext.synonym) hints.push('GBIF treats this name as a synonym; check the accepted name before proposing it for an identification.');
  for (const l of local) if (ext.synonym !== null && ((l.status === 'synonym') !== ext.synonym)) hints.push(`Local status (${l.status}) differs from GBIF (${ext.synonym ? 'synonym' : 'accepted'}). Local records are never changed automatically.`);
  return { external: ext, localMatches: local.map((l) => ({ taxonId: l.id, scientificName: l.scientific_name, status: l.status, rank: l.rank, linkedToGbif: !!(l.external_refs as Record<string, unknown>)?.gbif })), advisory: hints };
}

/**
 * Stores a GBIF identifier on an existing LOCAL taxon after re-verifying it server-side (the client's claim is not trusted).
 * It never changes the local name, status or hierarchy, and never overwrites an existing link.
 */
export async function linkGbif(taxonId: string, checklist: Checklist, usageKey: string, ctx: AuditCtx) {
  const t = await db.selectFrom('taxa').select(['id', 'scientific_name', 'external_refs']).where('id', '=', taxonId).executeTakeFirst();
  if (!t) throw notFound('Taxon not found');
  if ((t.external_refs as Record<string, unknown>)?.gbif) throw conflict('This taxon is already linked to GBIF; existing links are never overwritten');
  const ext = await matchName(t.scientific_name, checklist);
  if (!ext.matched || ext.usageKey !== usageKey) throw businessRule('GBIF does not confirm this identifier for the taxon name');
  if (!ext.reliable) throw businessRule(`The GBIF match is not reliable enough to store automatically (${ext.matchType}, confidence ${ext.confidence ?? 'unknown'})`);
  const ref = { usageKey: ext.usageKey, checklist, checklistKey: ext.attribution.checklistKey, matchType: ext.matchType, confidence: ext.confidence, status: ext.status, matchedName: ext.scientificName, source: 'GBIF', retrievedAt: ext.attribution.retrievedAt };
  await db.transaction().execute(async (trx) => {
    await trx.updateTable('taxa').set({ external_refs: sql`external_refs || ${JSON.stringify({ gbif: ref })}::jsonb` }).where('id', '=', taxonId).execute();
    await recordAudit(trx, ctx, { action: 'taxon.external_linked', entityType: 'taxon', entityId: taxonId, after: { gbif: ref } });
  });
  return ref;
}
