import { sql } from 'kysely';
import {
  DIGITISATION_STAGE_LABELS,
  DIGITISATION_STAGES,
  type DigitisationStage,
  type Permission,
} from '@herbarium/shared';
import { db, type Db } from '../../database/db';
import { businessRule, forbidden, notFound } from '../../utils/errors';
import { offsetOf, pageMeta } from '../../utils/pagination';
import type { AuthContext } from '../../types/express';
import { recordAudit, type AuditCtx } from '../audit/audit.service';
import { notify, usersWithPermission } from '../notifications/notifications.service';
import { hasHerbariumAccess } from '../specimens/specimens.policy';

const TRANSITIONS: Record<DigitisationStage, DigitisationStage[]> = {
  not_digitised: ['pending_digitisation'],
  pending_digitisation: ['photographing', 'not_digitised'],
  photographing: ['metadata_verification', 'pending_digitisation'],
  metadata_verification: ['digitised', 'photographing', 'pending_digitisation'],
  digitised: ['published', 'metadata_verification'],
  published: ['digitised'],
};

function requiredPermissionFor(from: DigitisationStage, to: DigitisationStage): Permission {
  if (to === 'published' || (from === 'published' && to === 'digitised')) return 'digitisation:publish';
  if (from === 'metadata_verification' && to === 'digitised') return 'digitisation:verify';
  if (from === 'digitised' && to === 'metadata_verification') return 'digitisation:verify';
  return 'digitisation:manage';
}

function assertStagePermission(actor: AuthContext, from: DigitisationStage, to: DigitisationStage) {
  // Returning from metadata_verification for rework may be done by verifiers or digitisation staff.
  if (from === 'metadata_verification' && (to === 'photographing' || to === 'pending_digitisation')) {
    if (!actor.permissions.has('digitisation:verify') && !actor.permissions.has('digitisation:manage')) {
      throw forbidden('You do not have permission to return a digitisation submission for rework');
    }
    return;
  }
  const reqPerm = requiredPermissionFor(from, to);
  if (!actor.permissions.has(reqPerm)) {
    throw forbidden(`Transition to ${DIGITISATION_STAGE_LABELS[to]} requires ${reqPerm}`);
  }
}

export async function transitionInTx(
  trx: Db,
  specimenId: string,
  targetStage: DigitisationStage,
  note: string | null | undefined,
  actor: AuthContext,
  ctx: AuditCtx,
) {
  const s = await trx
    .selectFrom('specimens')
    .select([
      'id',
      'herbarium_id',
      'accession_code',
      'record_status',
      'visibility',
      'digitisation_status',
      'digitisation_submitted_by',
      'digitisation_verified_by',
    ])
    .where('id', '=', specimenId)
    .forUpdate()
    .executeTakeFirst();
  if (!s || !hasHerbariumAccess(actor, s.herbarium_id)) throw notFound('Specimen not found');
  if (s.record_status !== 'active') throw businessRule('Archived specimens cannot change digitisation stage');

  const from = s.digitisation_status as DigitisationStage;
  if (from === targetStage) throw businessRule(`Specimen is already at stage '${DIGITISATION_STAGE_LABELS[targetStage]}'`);

  const allowed = TRANSITIONS[from] ?? [];
  if (!allowed.includes(targetStage)) {
    throw businessRule(
      `Cannot transition directly from '${DIGITISATION_STAGE_LABELS[from]}' to '${DIGITISATION_STAGE_LABELS[targetStage]}'`,
      { from, to: targetStage, allowed },
    );
  }

  assertStagePermission(actor, from, targetStage);

  const isReturn = from === 'metadata_verification' && (targetStage === 'photographing' || targetStage === 'pending_digitisation');
  const isUnpublish = from === 'published' && targetStage === 'digitised';
  if ((isReturn || isUnpublish) && (!note || !note.trim())) {
    throw businessRule('A note is required when returning or unpublishing a specimen');
  }

  // Scientific self-approval prohibition
  if (from === 'metadata_verification' && targetStage === 'digitised' && s.digitisation_submitted_by === actor.userId) {
    throw forbidden('You cannot verify your own digitisation submission');
  }
  if (targetStage === 'published' && s.digitisation_verified_by == null) {
    throw businessRule('A specimen must pass metadata verification before publication');
  }

  const now = new Date();
  const patch: Record<string, unknown> = {
    digitisation_status: targetStage,
    ...(note !== undefined && { digitisation_notes: note ?? null }),
    version: sql<number>`version + 1`,
  };

  if (targetStage === 'metadata_verification') {
    patch.digitisation_submitted_by = actor.userId;
    patch.digitisation_submitted_at = now;
  } else if (targetStage === 'digitised' && from === 'metadata_verification') {
    patch.digitisation_verified_by = actor.userId;
    patch.digitisation_verified_at = now;
  } else if (targetStage === 'published') {
    patch.digitisation_published_by = actor.userId;
    patch.digitisation_published_at = now;
    patch.visibility = 'public';
  } else if (isReturn) {
    patch.digitisation_verified_by = null;
    patch.digitisation_verified_at = null;
  }

  await trx.updateTable('specimens').set(patch as never).where('id', '=', s.id).execute();
  await trx
    .insertInto('specimen_digitisation_history')
    .values({
      specimen_id: s.id,
      from_stage: from,
      to_stage: targetStage,
      note: note ?? null,
      changed_by: actor.userId,
    })
    .execute();

  await recordAudit(trx, ctx, {
    action: `digitisation.${targetStage}`,
    entityType: 'specimen',
    entityId: s.id,
    before: { stage: from },
    after: { stage: targetStage, note: note ?? null },
  });

  if (targetStage === 'metadata_verification') {
    const reviewers = (await usersWithPermission(trx, 'digitisation:verify', s.herbarium_id)).filter((u) => u !== actor.userId);
    await notify(trx, reviewers, {
      category: 'specimen',
      title: 'Digitisation verification requested',
      body: `${s.accession_code} is ready for metadata verification`,
      entityType: 'specimen',
      entityId: s.id,
    });
  } else if (targetStage === 'digitised' && s.digitisation_submitted_by && s.digitisation_submitted_by !== actor.userId) {
    await notify(trx, [s.digitisation_submitted_by], {
      category: 'specimen',
      title: 'Digitisation metadata verified',
      body: `${s.accession_code} has been verified and marked Digitised`,
      entityType: 'specimen',
      entityId: s.id,
    });
  } else if (isReturn && s.digitisation_submitted_by && s.digitisation_submitted_by !== actor.userId) {
    await notify(trx, [s.digitisation_submitted_by], {
      category: 'specimen',
      title: 'Digitisation returned for rework',
      body: `${s.accession_code}: ${note}`,
      entityType: 'specimen',
      entityId: s.id,
    });
  } else if (targetStage === 'published') {
    const recipients = [s.digitisation_submitted_by, s.digitisation_verified_by].filter(
      (u): u is string => Boolean(u && u !== actor.userId),
    );
    await notify(trx, recipients, {
      category: 'specimen',
      title: 'Digitised specimen published',
      body: `${s.accession_code} is now published`,
      entityType: 'specimen',
      entityId: s.id,
    });
  }

  return { specimenId: s.id, accessionCode: s.accession_code, fromStage: from, stage: targetStage };
}

export async function transition(
  specimenId: string,
  targetStage: DigitisationStage,
  note: string | null | undefined,
  actor: AuthContext,
  ctx: AuditCtx,
) {
  return db.transaction().execute((trx) => transitionInTx(trx, specimenId, targetStage, note, actor, ctx));
}

export async function batchTransition(
  specimenIds: string[],
  targetStage: 'pending_digitisation' | 'photographing' | 'metadata_verification',
  note: string | null | undefined,
  actor: AuthContext,
  ctx: AuditCtx,
) {
  const unique = [...new Set(specimenIds)];
  const results = await db.transaction().execute(async (trx) => {
    const out = [];
    for (const sid of unique) {
      out.push(await transitionInTx(trx, sid, targetStage, note, actor, ctx));
    }
    return out;
  });
  return { updated: results.length, specimens: results };
}

export async function summary(actor: AuthContext, herbariumId?: string) {
  const ids = herbariumId ? (hasHerbariumAccess(actor, herbariumId) ? [herbariumId] : []) : actor.herbariumIds;
  if (herbariumId && !hasHerbariumAccess(actor, herbariumId)) throw forbidden('You do not have access to this herbarium');
  if (!ids.length) {
    return {
      totalActive: 0,
      completedCount: 0,
      completionPercent: 0,
      publishedPercent: 0,
      byStage: Object.fromEntries(DIGITISATION_STAGES.map((s) => [s, 0])),
      byHerbarium: [],
    };
  }

  const rows = await sql<{ herbarium_id: string; herbarium_name: string; stage: string; n: string }>`
    SELECT h.id AS herbarium_id, h.name AS herbarium_name, s.digitisation_status AS stage, count(*)::text AS n
    FROM specimens s
    JOIN herbaria h ON h.id = s.herbarium_id
    WHERE s.record_status = 'active' AND s.herbarium_id IN (${sql.join(ids)})
    GROUP BY h.id, h.name, s.digitisation_status
    ORDER BY h.name
  `.execute(db);

  const byStage: Record<string, number> = Object.fromEntries(DIGITISATION_STAGES.map((s) => [s, 0]));
  const herbMap = new Map<string, { herbariumId: string; herbariumName: string; total: number; byStage: Record<string, number> }>();

  for (const r of rows.rows) {
    const cnt = Number(r.n);
    byStage[r.stage] = (byStage[r.stage] ?? 0) + cnt;
    let entry = herbMap.get(r.herbarium_id);
    if (!entry) {
      entry = {
        herbariumId: r.herbarium_id,
        herbariumName: r.herbarium_name,
        total: 0,
        byStage: Object.fromEntries(DIGITISATION_STAGES.map((s) => [s, 0])),
      };
      herbMap.set(r.herbarium_id, entry);
    }
    entry.total += cnt;
    entry.byStage[r.stage] = (entry.byStage[r.stage] ?? 0) + cnt;
  }

  const totalActive = Object.values(byStage).reduce((a, b) => a + b, 0);
  const completedCount = (byStage.digitised ?? 0) + (byStage.published ?? 0);
  const completionPercent = totalActive ? Math.round((completedCount / totalActive) * 1000) / 10 : 0;
  const publishedPercent = totalActive ? Math.round(((byStage.published ?? 0) / totalActive) * 1000) / 10 : 0;

  return {
    totalActive,
    completedCount,
    completionPercent,
    publishedPercent,
    byStage,
    byHerbarium: [...herbMap.values()].map((h) => {
      const done = (h.byStage.digitised ?? 0) + (h.byStage.published ?? 0);
      return {
        ...h,
        completedCount: done,
        completionPercent: h.total ? Math.round((done / h.total) * 1000) / 10 : 0,
      };
    }),
  };
}

export async function queue(
  actor: AuthContext,
  q: { page: number; pageSize: number; stage?: DigitisationStage; herbariumId?: string; q?: string },
) {
  if (q.herbariumId && !hasHerbariumAccess(actor, q.herbariumId)) {
    throw forbidden('You do not have access to this herbarium');
  }
  const ids = q.herbariumId ? [q.herbariumId] : actor.herbariumIds;
  if (!ids.length) return { data: [], meta: pageMeta(q, 0) };

  let base = db
    .selectFrom('specimens as s')
    .innerJoin('herbaria as h', 'h.id', 's.herbarium_id')
    .leftJoin('identifications as i', (j) => j.onRef('i.specimen_id', '=', 's.id').on('i.is_current', '=', true))
    .leftJoin('taxa as t', 't.id', 'i.taxon_id')
    .leftJoin('users as sub', 'sub.id', 's.digitisation_submitted_by')
    .leftJoin('users as ver', 'ver.id', 's.digitisation_verified_by')
    .where('s.record_status', '=', 'active')
    .where('s.herbarium_id', 'in', ids);

  if (q.stage) base = base.where('s.digitisation_status', '=', q.stage);
  if (q.q) {
    const like = `%${q.q.replace(/[%_\\]/g, '\\$&')}%`;
    base = base.where((eb) =>
      eb.or([eb('s.accession_code', 'ilike', like), eb('s.common_name', 'ilike', like), eb('t.scientific_name', 'ilike', like)]),
    );
  }

  const total = await base.select((eb) => eb.fn.countAll<string>().as('n')).executeTakeFirstOrThrow();
  const rows = await base
    .select([
      's.id',
      's.accession_code',
      's.common_name',
      's.herbarium_id',
      'h.name as herbarium_name',
      't.scientific_name',
      's.digitisation_status',
      's.digitisation_submitted_by',
      's.digitisation_submitted_at',
      's.digitisation_verified_at',
      's.digitisation_published_at',
      's.digitisation_notes',
      's.visibility',
      'sub.full_name as submitted_by_name',
      'ver.full_name as verified_by_name',
      sql<number>`(SELECT count(*)::int FROM specimen_files sf JOIN files f ON f.id = sf.file_id WHERE sf.specimen_id = s.id AND f.mime_type LIKE 'image/%')`.as('photo_count'),
    ])
    .orderBy('s.updated_at', 'desc')
    .orderBy('s.accession_code', 'asc')
    .limit(q.pageSize)
    .offset(offsetOf(q))
    .execute();

  return {
    data: rows.map((r) => ({
      id: r.id,
      accessionCode: r.accession_code,
      commonName: r.common_name,
      scientificName: r.scientific_name,
      herbariumId: r.herbarium_id,
      herbarium: r.herbarium_name,
      stage: r.digitisation_status,
      stageLabel: DIGITISATION_STAGE_LABELS[r.digitisation_status as DigitisationStage],
      visibility: r.visibility,
      photoCount: Number(r.photo_count ?? 0),
      submittedById: r.digitisation_submitted_by,
      submittedBy: r.submitted_by_name,
      submittedAt: r.digitisation_submitted_at,
      verifiedBy: r.verified_by_name,
      verifiedAt: r.digitisation_verified_at,
      publishedAt: r.digitisation_published_at,
      notes: r.digitisation_notes,
      allowedTransitions: (TRANSITIONS[r.digitisation_status as DigitisationStage] ?? []).filter((next) => {
        try {
          assertStagePermission(actor, r.digitisation_status as DigitisationStage, next);
          if (r.digitisation_status === 'metadata_verification' && next === 'digitised' && r.digitisation_submitted_by === actor.userId) {
            return false;
          }
          return true;
        } catch {
          return false;
        }
      }),
    })),
    meta: pageMeta(q, Number(total.n)),
  };
}

export async function history(specimenId: string, actor: AuthContext) {
  const s = await db.selectFrom('specimens').select(['id', 'herbarium_id']).where('id', '=', specimenId).executeTakeFirst();
  if (!s || !hasHerbariumAccess(actor, s.herbarium_id)) throw notFound('Specimen not found');
  const rows = await db
    .selectFrom('specimen_digitisation_history as h')
    .leftJoin('users as u', 'u.id', 'h.changed_by')
    .select(['h.id', 'h.from_stage', 'h.to_stage', 'h.note', 'h.changed_at', 'u.full_name as changed_by_name'])
    .where('h.specimen_id', '=', specimenId)
    .orderBy('h.changed_at', 'desc')
    .execute();
  return rows.map((r) => ({
    id: r.id,
    fromStage: r.from_stage,
    toStage: r.to_stage,
    note: r.note,
    changedBy: r.changed_by_name,
    changedAt: r.changed_at,
  }));
}
