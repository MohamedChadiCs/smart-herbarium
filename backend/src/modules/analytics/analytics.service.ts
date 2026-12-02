import { sql } from 'kysely';
import { db } from '../../database/db';
import type { AuthContext } from '../../types/express';
import { isProjectAdmin } from '../projects/projects.policy';

const n = (v: unknown) => Number(v ?? 0);

async function inspectionDays() {
  const r = await db.selectFrom('system_settings').select('value').where('key', '=', 'conservation.inspection_interval_days').executeTakeFirst();
  return typeof r?.value === 'number' ? r.value : 365;
}
const scope = (actor: AuthContext) => (actor.herbariumIds.length ? sql`s.herbarium_id IN (${sql.join(actor.herbariumIds)})` : sql`false`);

/** Administrative indicators. Every number is a live count over the actor's herbaria; no estimates, no placeholders. */
export async function overview(actor: AuthContext) {
  const ids = actor.herbariumIds;
  const days = await inspectionDays();
  const sp = await sql<Record<string, string>>`
    SELECT count(*) total, count(*) FILTER (WHERE s.record_status = 'active') active, count(*) FILTER (WHERE s.record_status = 'archived') archived,
      count(*) FILTER (WHERE s.record_status = 'active' AND NOT coalesce(i.cur, false) AND NOT coalesce(i.pend, false)) awaiting_identification,
      count(*) FILTER (WHERE s.record_status = 'active' AND coalesce(i.pend, false)) awaiting_verification,
      count(*) FILTER (WHERE s.record_status = 'active' AND s.availability = 'on_loan') on_loan,
      count(*) FILTER (WHERE s.record_status = 'active' AND s.availability = 'missing') missing,
      count(*) FILTER (WHERE s.record_status = 'active' AND s.availability = 'in_collection' AND l.specimen_id IS NULL) unlocated,
      count(*) FILTER (WHERE s.record_status = 'active' AND (s.physical_condition IN ('poor','critical') OR d.specimen_id IS NOT NULL)) needing_conservation,
      count(*) FILTER (WHERE s.record_status = 'active' AND (s.last_inspection_date IS NULL OR s.last_inspection_date < current_date - ${days}::int)) inspection_due,
      count(*) FILTER (WHERE s.record_status = 'active' AND s.digitisation_status IN ('digitised','published')) digitised_total,
      count(*) FILTER (WHERE s.record_status = 'active' AND s.digitisation_status = 'metadata_verification') digitisation_pending_verify,
      count(*) FILTER (WHERE s.record_status = 'active' AND s.digitisation_status = 'published') digitisation_published
    FROM specimens s
    LEFT JOIN (SELECT specimen_id, bool_or(is_current) cur, bool_or(status = 'proposed') pend FROM identifications GROUP BY specimen_id) i ON i.specimen_id = s.id
    LEFT JOIN (SELECT DISTINCT specimen_id FROM specimen_locations WHERE ended_at IS NULL) l ON l.specimen_id = s.id
    LEFT JOIN (SELECT DISTINCT specimen_id FROM conservation_records WHERE kind = 'damage_report' AND NOT resolved) d ON d.specimen_id = s.id
    WHERE ${scope(actor)}`.execute(db);
  const envAlerts = ids.length
    ? await sql<{ open_alerts: string; crit_alerts: string }>`SELECT count(*) open_alerts, count(*) FILTER (WHERE severity = 'critical') crit_alerts FROM environmental_alerts WHERE herbarium_id IN (${sql.join(ids)}) AND status IN ('open','acknowledged')`.execute(db)
    : { rows: [{ open_alerts: '0', crit_alerts: '0' }] };
  const qual = ids.length
    ? await sql<{ avg_score: string | null; export_ready: string; checked: string }>`SELECT round(avg(score), 1) avg_score, count(*) FILTER (WHERE export_ready) export_ready, count(*) checked FROM specimen_quality_checks q JOIN specimens s ON s.id = q.specimen_id WHERE s.record_status = 'active' AND q.herbarium_id IN (${sql.join(ids)})`.execute(db)
    : { rows: [{ avg_score: null, export_ready: '0', checked: '0' }] };
  const loans = ids.length ? await db.selectFrom('loans').select(['status']).select((eb) => eb.fn.countAll<string>().as('n')).where('herbarium_id', 'in', ids).groupBy('status').execute() : [];
  const overdue = ids.length ? await sql<{ n: string }>`SELECT count(*) n FROM loans WHERE herbarium_id IN (${sql.join(ids)}) AND status = 'dispatched' AND due_on < current_date`.execute(db) : { rows: [{ n: '0' }] };
  const st = ids.length ? await sql<{ units: string; capacity: string | null; occupied: string }>`
    SELECT count(*) units, sum(u.capacity) capacity,
      coalesce(sum((SELECT count(*) FROM specimen_locations l WHERE l.storage_unit_id = u.id AND l.ended_at IS NULL)) FILTER (WHERE u.capacity IS NOT NULL), 0) occupied
    FROM storage_units u WHERE u.is_active AND u.herbarium_id IN (${sql.join(ids)})`.execute(db) : { rows: [{ units: '0', capacity: null, occupied: '0' }] };
  const s = sp.rows[0]!; const t = st.rows[0]!; const ea = envAlerts.rows[0]!; const qr = qual.rows[0]!; const cap = t.capacity === null ? null : n(t.capacity);
  const actCount = n(s.active);
  return {
    empty: n(s.total) === 0,
    specimens: { total: n(s.total), active: actCount, archived: n(s.archived), awaitingIdentification: n(s.awaiting_identification), awaitingVerification: n(s.awaiting_verification), onLoan: n(s.on_loan), missing: n(s.missing), unlocated: n(s.unlocated), needingConservation: n(s.needing_conservation), inspectionDue: n(s.inspection_due) },
    digitisation: { completed: n(s.digitised_total), published: n(s.digitisation_published), awaitingVerification: n(s.digitisation_pending_verify), completionPercent: actCount ? Math.round((n(s.digitised_total) / actCount) * 1000) / 10 : 0 },
    environment: { openAlerts: n(ea.open_alerts), criticalAlerts: n(ea.crit_alerts) },
    quality: { checked: n(qr.checked), exportReady: n(qr.export_ready), averageScore: qr.avg_score != null ? Number(qr.avg_score) : null },
    loans: { byStatus: Object.fromEntries(loans.map((l) => [l.status, n(l.n)])), overdue: n(overdue.rows[0]!.n) },
    storage: { units: n(t.units), totalCapacity: cap, occupiedInCappedUnits: n(t.occupied), utilizationPercent: cap ? Math.round((n(t.occupied) / cap) * 1000) / 10 : null },
    definitions: { needingConservation: 'Active specimens in poor or critical condition, or with an unresolved damage report.', awaitingIdentification: 'Active specimens with neither an accepted identification nor a pending proposal.' },
  };
}

/** Scientific indicators. Taxon statistics count only APPROVED current identifications. */
export async function taxonomy(actor: AuthContext) {
  const tree = await sql<{ code: string; n: string }>`SELECT r.code, count(*) n FROM taxa t JOIN taxonomic_ranks r ON r.id = t.rank_id WHERE t.status = 'accepted' GROUP BY r.code, r.rank_order ORDER BY r.rank_order`.execute(db);
  const base = sql`FROM specimens s JOIN identifications i ON i.specimen_id = s.id AND i.is_current JOIN taxa t ON t.id = i.taxon_id WHERE s.record_status = 'active' AND ${scope(actor)}`;
  const rec = await sql<{ families: string; genera: string; species: string }>`
    SELECT count(DISTINCT t.family_id) families, count(DISTINCT t.genus_id) genera, count(DISTINCT t.id) FILTER (WHERE (SELECT rank_order FROM taxonomic_ranks WHERE id = t.rank_id) >= 7) species ${base}`.execute(db);
  const perFamily = await sql<{ id: string; name: string; n: string }>`SELECT f.id, f.scientific_name name, count(*) n FROM specimens s JOIN identifications i ON i.specimen_id = s.id AND i.is_current JOIN taxa t ON t.id = i.taxon_id JOIN taxa f ON f.id = t.family_id WHERE s.record_status = 'active' AND ${scope(actor)} GROUP BY f.id, f.scientific_name ORDER BY n DESC, name LIMIT 15`.execute(db);
  const perGenus = await sql<{ id: string; name: string; n: string }>`SELECT g.id, g.scientific_name name, count(*) n FROM specimens s JOIN identifications i ON i.specimen_id = s.id AND i.is_current JOIN taxa t ON t.id = i.taxon_id JOIN taxa g ON g.id = t.genus_id WHERE s.record_status = 'active' AND ${scope(actor)} GROUP BY g.id, g.scientific_name ORDER BY n DESC, name LIMIT 15`.execute(db);
  const rate = await sql<{ active: string; identified: string }>`SELECT count(*) active, count(*) FILTER (WHERE EXISTS (SELECT 1 FROM identifications i WHERE i.specimen_id = s.id AND i.is_current)) identified FROM specimens s WHERE s.record_status = 'active' AND ${scope(actor)}`.execute(db);
  const r = rec.rows[0]!; const a = n(rate.rows[0]!.active), idn = n(rate.rows[0]!.identified);
  return {
    empty: a === 0,
    taxonomicTree: { acceptedTaxaByRank: Object.fromEntries(tree.rows.map((x) => [x.code, n(x.n)])), note: 'Reference taxa in the database, whether or not specimens exist.' },
    recordedInCollection: { families: n(r.families), genera: n(r.genera), species: n(r.species) },
    specimensPerFamily: perFamily.rows.map((x) => ({ taxonId: x.id, name: x.name, specimens: n(x.n) })),
    specimensPerGenus: perGenus.rows.map((x) => ({ taxonId: x.id, name: x.name, specimens: n(x.n) })),
    identification: { activeSpecimens: a, identified: idn, percent: a ? Math.round((idn / a) * 1000) / 10 : null },
  };
}

export async function collections(actor: AuthContext) {
  const sc = scope(actor);
  const region = await sql<{ region: string; n: string }>`SELECT coalesce(ce.region, 'Unknown') region, count(*) n FROM specimens s LEFT JOIN collection_events ce ON ce.id = s.collection_event_id WHERE s.record_status = 'active' AND ${sc} GROUP BY 1 ORDER BY n DESC, region LIMIT 20`.execute(db);
  const byYear = await sql<{ y: number | null; n: string }>`SELECT extract(year FROM ce.event_date)::int y, count(*) n FROM specimens s LEFT JOIN collection_events ce ON ce.id = s.collection_event_id WHERE s.record_status = 'active' AND ${sc} GROUP BY 1 ORDER BY 1 NULLS LAST`.execute(db);
  const reg = await sql<{ y: number; n: string }>`SELECT extract(year FROM s.created_at)::int y, count(*) n FROM specimens s WHERE ${sc} GROUP BY 1 ORDER BY 1`.execute(db);
  const cond = await sql<{ c: string | null; n: string }>`SELECT s.physical_condition c, count(*) n FROM specimens s WHERE s.record_status = 'active' AND ${sc} GROUP BY 1`.execute(db);
  const geo = await sql<{ with_coords: string; total: string; regions: string }>`SELECT count(*) FILTER (WHERE ce.location IS NOT NULL) with_coords, count(*) total, count(DISTINCT ce.region) regions FROM specimens s LEFT JOIN collection_events ce ON ce.id = s.collection_event_id WHERE s.record_status = 'active' AND ${sc}`.execute(db);
  const g = geo.rows[0]!;
  return {
    empty: n(g.total) === 0,
    specimensByRegion: region.rows.map((r) => ({ region: r.region, specimens: n(r.n) })),
    specimensByCollectionYear: byYear.rows.map((r) => ({ year: r.y, specimens: n(r.n) })),
    registrationsByYear: reg.rows.map((r) => ({ year: r.y, specimens: n(r.n) })),
    conditionCounts: Object.fromEntries(cond.rows.map((r) => [r.c ?? 'not_recorded', n(r.n)])),
    geographicCoverage: { specimensWithCoordinates: n(g.with_coords), activeSpecimens: n(g.total), regions: n(g.regions) },
  };
}

/** Project statistics are aggregate counts only, limited to projects the actor belongs to (or all, for system project admins). */
export async function research(actor: AuthContext) {
  const all = isProjectAdmin(actor);
  const pid = all ? sql`true` : sql`p.id IN (SELECT project_id FROM project_members WHERE user_id = ${actor.userId} AND status = 'active')`;
  const proj = await sql<{ status: string; n: string }>`SELECT p.status, count(*) n FROM research_projects p WHERE ${pid} GROUP BY p.status`.execute(db);
  const mem = await sql<{ n: string }>`SELECT count(DISTINCT pm.user_id) n FROM project_members pm JOIN research_projects p ON p.id = pm.project_id WHERE pm.status = 'active' AND ${pid}`.execute(db);
  const obs = await sql<{ s: string; n: string }>`SELECT o.verification_status s, count(*) n FROM observations o JOIN research_projects p ON p.id = o.project_id WHERE ${pid} GROUP BY 1`.execute(db);
  const cat = await sql<{ c: string; n: string }>`SELECT c.name c, count(*) n FROM observations o JOIN research_projects p ON p.id = o.project_id JOIN observation_categories c ON c.id = o.category_id WHERE ${pid} GROUP BY 1 ORDER BY n DESC, c`.execute(db);
  const month = await sql<{ m: string; n: string }>`SELECT to_char(date_trunc('month', o.created_at), 'YYYY-MM') m, count(*) n FROM observations o JOIN research_projects p ON p.id = o.project_id WHERE ${pid} AND o.created_at >= date_trunc('month', now()) - interval '11 months' GROUP BY 1 ORDER BY 1`.execute(db);
  const pubs = await sql<{ n: string }>`SELECT count(*) n FROM publications pb JOIN research_projects p ON p.id = pb.project_id WHERE ${pid}`.execute(db);
  const projects = Object.fromEntries(proj.rows.map((r) => [r.status, n(r.n)]));
  return {
    empty: Object.keys(projects).length === 0,
    scope: all ? 'all projects (aggregate counts only)' : 'projects you belong to',
    projectsByStatus: projects, activeMembers: n(mem.rows[0]!.n),
    observationsByStatus: Object.fromEntries(obs.rows.map((r) => [r.s, n(r.n)])), observationsByCategory: cat.rows.map((r) => ({ category: r.c, observations: n(r.n) })),
    observationsPerMonth: month.rows.map((r) => ({ month: r.m, observations: n(r.n) })), publications: n(pubs.rows[0]!.n),
  };
}
