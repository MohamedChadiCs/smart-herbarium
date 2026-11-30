import { sql, type RawBuilder } from 'kysely';
import { db } from '../../database/db';
import { notFound } from '../../utils/errors';
import type { AuthContext } from '../../types/express';

export interface GeoFilter {
  bbox?: [number, number, number, number]; familyId?: string; genusId?: string; taxonId?: string; herbariumId?: string;
  collectedFrom?: string; collectedTo?: string; region?: string; near?: { lon: number; lat: number; radiusKm: number };
}

const escLike = (s: string) => s.replace(/[%_\\]/g, '\\$&');

/**
 * The single source of map points. Display coordinates are decided HERE, in SQL, by the same rules as
 * specimens.policy.coordinatesFor: staff exact; members exact unless restricted; everyone else generalised
 * to 0.1 degree, and restricted specimens never appear. All aggregates (clusters, density, richness, radius
 * search) are computed from these display coordinates so they cannot be used to probe hidden locations.
 */
async function pointsCte(actor: AuthContext, f: GeoFilter, withCoordinates = true, needTaxon = true): Promise<RawBuilder<unknown>> {
  const joinTaxon = needTaxon || !!(f.familyId || f.genusId || f.taxonId);
  const ids = actor.herbariumIds;
  const member: RawBuilder<boolean> = ids.length ? sql<boolean>`s.herbarium_id IN (${sql.join(ids)})` : sql<boolean>`false`;
  const staff = actor.permissions.has('specimen:update');
  // Maps and statistics describe the ACTIVE collection; archived records stay in the registry but not on the map.
  const conds: RawBuilder<unknown>[] = [sql`s.record_status = 'active'`, sql`(${member} OR s.visibility = 'public')`];
  if (withCoordinates) conds.push(sql`ce.location IS NOT NULL`);
  // Index prefilters on the stored location. Margins cover the up-to-0.1 degree rounding applied to displayed points;
  // the exact test is applied afterwards on the DISPLAY coordinates, so these never reveal anything extra.
  if (withCoordinates && f.bbox) conds.push(sql`ce.location && ST_MakeEnvelope(${Math.max(-180, f.bbox[0] - 0.06)}, ${Math.max(-90, f.bbox[1] - 0.06)}, ${Math.min(180, f.bbox[2] + 0.06)}, ${Math.min(90, f.bbox[3] + 0.06)}, 4326)::geography`);
  if (withCoordinates && f.near) conds.push(sql`ST_DWithin(ce.location, ST_SetSRID(ST_MakePoint(${f.near.lon}, ${f.near.lat}), 4326)::geography, ${f.near.radiusKm * 1000 + 9000})`);
  if (f.herbariumId) conds.push(sql`s.herbarium_id = ${f.herbariumId}`);
  if (f.familyId) conds.push(sql`t.family_id = ${f.familyId}`);
  if (f.genusId) conds.push(sql`t.genus_id = ${f.genusId}`);
  if (f.taxonId) {
    const t = await db.selectFrom('taxa').select('path').where('id', '=', f.taxonId).executeTakeFirst();
    if (!t) throw notFound('Taxon not found');
    conds.push(sql`t.path LIKE ${t.path.replace(/[%_\\]/g, '\\$&') + '%'}`);
  }
  if (f.collectedFrom) conds.push(sql`ce.event_date >= ${f.collectedFrom}::date`);
  if (f.collectedTo) conds.push(sql`ce.event_date <= ${f.collectedTo}::date`);
  if (f.region) conds.push(sql`ce.region ILIKE ${'%' + escLike(f.region) + '%'}`);
  return sql`
    WITH base AS (
      SELECT s.id, s.accession_code, s.herbarium_id, s.restricted_coordinates AS restricted, ${member} AS is_member,
             ST_X(ce.location::geometry) AS lon0, ST_Y(ce.location::geometry) AS lat0, ce.region, ce.event_date,
             ${joinTaxon ? sql`t.id` : sql`NULL::uuid`} AS taxon_id, ${joinTaxon ? sql`t.scientific_name` : sql`NULL::text`} AS scientific_name,
             ${joinTaxon ? sql`t.family_id` : sql`NULL::uuid`} AS family_id, ${joinTaxon ? sql`t.genus_id` : sql`NULL::uuid`} AS genus_id, ${joinTaxon ? sql`r.rank_order` : sql`NULL::int`} AS rank_order
      FROM specimens s
      LEFT JOIN collection_events ce ON ce.id = s.collection_event_id
      ${joinTaxon ? sql`LEFT JOIN identifications i ON i.specimen_id = s.id AND i.is_current LEFT JOIN taxa t ON t.id = i.taxon_id LEFT JOIN taxonomic_ranks r ON r.id = t.rank_id` : sql``}
      WHERE ${sql.join(conds, sql` AND `)}
    ), pts AS (
      SELECT *,
        CASE WHEN lon0 IS NULL THEN NULL WHEN is_member AND ${staff} THEN lon0 WHEN restricted THEN NULL WHEN is_member THEN lon0 ELSE round(lon0::numeric, 1)::float8 END AS lon,
        CASE WHEN lat0 IS NULL THEN NULL WHEN is_member AND ${staff} THEN lat0 WHEN restricted THEN NULL WHEN is_member THEN lat0 ELSE round(lat0::numeric, 1)::float8 END AS lat,
        CASE WHEN is_member AND (${staff} OR NOT restricted) THEN 'exact' ELSE 'generalised' END AS precision
      FROM base
    )`;
}

function spatial(f: GeoFilter): RawBuilder<unknown>[] {
  const c: RawBuilder<unknown>[] = [sql`lon IS NOT NULL AND lat IS NOT NULL`];
  if (f.bbox) c.push(sql`lon BETWEEN ${f.bbox[0]} AND ${f.bbox[2]} AND lat BETWEEN ${f.bbox[1]} AND ${f.bbox[3]}`);
  if (f.near) c.push(sql`ST_DWithin(ST_SetSRID(ST_MakePoint(lon, lat), 4326)::geography, ST_SetSRID(ST_MakePoint(${f.near.lon}, ${f.near.lat}), 4326)::geography, ${f.near.radiusKm * 1000})`);
  return c;
}
const where = (c: RawBuilder<unknown>[]) => sql`WHERE ${sql.join(c, sql` AND `)}`;

const POINT_LIMIT = 1000;

export async function specimenPoints(actor: AuthContext, f: GeoFilter, zoom: number, mode: 'auto' | 'points' | 'clusters') {
  const lite = await pointsCte(actor, f, true, false); // taxon data is only joined when points are returned
  const w = where(spatial(f));
  // Bounded probe: decides points vs clusters without counting every row.
  const probe = Number((await sql<{ n: string }>`${lite} SELECT count(*) n FROM (SELECT 1 FROM pts ${w} LIMIT ${POINT_LIMIT + 1}) x`.execute(db)).rows[0]!.n);
  const small = probe <= POINT_LIMIT;
  const asPoints = mode === 'points' || (mode === 'auto' && (small || zoom >= 12));
  if (asPoints) {
    const cte = await pointsCte(actor, f);
    const rows = await sql<{ id: string; accession_code: string; scientific_name: string | null; lon: number; lat: number; precision: string }>`
      ${cte} SELECT id, accession_code, scientific_name, lon, lat, precision FROM pts ${w} ORDER BY accession_code LIMIT ${POINT_LIMIT}`.execute(db);
    const total = small ? probe : Number((await sql<{ n: string }>`${lite} SELECT count(*) n FROM pts ${w}`.execute(db)).rows[0]!.n);
    return { mode: 'points' as const, total, truncated: total > POINT_LIMIT, points: rows.rows.map((r) => ({ specimenId: r.id, accessionCode: r.accession_code, scientificName: r.scientific_name, longitude: r.lon, latitude: r.lat, precision: r.precision })) };
  }
  const cell = 60 * (360 / (256 * 2 ** zoom)); // roughly 60 screen pixels
  const rows = await sql<{ n: string; lon: number; lat: number; sample: string }>`
    ${lite} SELECT count(*) n, avg(lon) lon, avg(lat) lat, min(id::text) sample FROM pts ${w}
    GROUP BY floor((lon + 180) / ${cell}), floor((lat + 90) / ${cell})`.execute(db);
  const clusters = rows.rows.map((r) => ({ count: Number(r.n), longitude: r.lon, latitude: r.lat, sampleSpecimenId: r.sample }));
  return { mode: 'clusters' as const, total: clusters.reduce((t, c) => t + c.count, 0), truncated: false, clusters };
}

export async function density(actor: AuthContext, f: GeoFilter, cellSize: number) {
  const cte = await pointsCte(actor, f);
  const rows = await sql<{ cx: number; cy: number; n: string; species: string }>`
    ${cte} SELECT floor((lon + 180) / ${cellSize}) AS cx, floor((lat + 90) / ${cellSize}) AS cy, count(*) n,
      count(DISTINCT taxon_id) FILTER (WHERE rank_order >= 7) AS species
    FROM pts ${where(spatial(f))} GROUP BY 1, 2 ORDER BY 3 DESC, 1, 2`.execute(db);
  const cells = rows.rows.map((r) => ({ longitude: (r.cx + 0.5) * cellSize - 180, latitude: (r.cy + 0.5) * cellSize - 90, specimens: Number(r.n), speciesRichness: Number(r.species) }));
  return { cellSizeDegrees: cellSize, cells, maxSpecimens: cells.reduce((m, c) => Math.max(m, c.specimens), 0), note: 'Density reflects where specimens were collected, not where species occur.' };
}

const regionRows = async (actor: AuthContext, f: GeoFilter) => {
  const cte = await pointsCte(actor, f, false);
  return sql<{ region: string; specimens: string; species: string; genera: string; families: string; first: string | null; last: string | null }>`
    ${cte} SELECT region, count(*) specimens, count(DISTINCT taxon_id) FILTER (WHERE rank_order >= 7) species, count(DISTINCT genus_id) genera,
      count(DISTINCT family_id) families, min(event_date)::text first, max(event_date)::text last
    FROM pts WHERE region IS NOT NULL GROUP BY region ORDER BY count(*) DESC, region`.execute(db);
};
export async function regions(actor: AuthContext, f: GeoFilter) {
  return (await regionRows(actor, f)).rows.map((r) => ({ region: r.region, specimens: Number(r.specimens), speciesRichness: Number(r.species), genera: Number(r.genera), families: Number(r.families), firstCollected: r.first, lastCollected: r.last }));
}

export async function comparePeriods(actor: AuthContext, a: { from: string; to: string }, b: { from: string; to: string }, base: GeoFilter) {
  const per = async (p: { from: string; to: string }) => {
    const cte = await pointsCte(actor, { ...base, collectedFrom: p.from, collectedTo: p.to }, false);
    const rows = await sql<{ region: string; specimens: string; taxa: string[] | null }>`
      ${cte} SELECT region, count(*) specimens, array_agg(DISTINCT taxon_id::text) FILTER (WHERE rank_order >= 7) taxa FROM pts WHERE region IS NOT NULL GROUP BY region`.execute(db);
    return new Map(rows.rows.map((r) => [r.region, { specimens: Number(r.specimens), taxa: new Set(r.taxa ?? []) }]));
  };
  const [A, B] = [await per(a), await per(b)];
  const names = [...new Set([...A.keys(), ...B.keys()])].sort();
  return {
    periodA: a, periodB: b,
    regions: names.map((region) => {
      const x = A.get(region) ?? { specimens: 0, taxa: new Set<string>() }, y = B.get(region) ?? { specimens: 0, taxa: new Set<string>() };
      return { region, specimensA: x.specimens, specimensB: y.specimens, speciesA: x.taxa.size, speciesB: y.taxa.size, speciesOnlyInB: [...y.taxa].filter((t) => !x.taxa.has(t)).length, speciesOnlyInA: [...x.taxa].filter((t) => !y.taxa.has(t)).length };
    }),
    note: 'Differences between periods reflect collecting effort as well as any real change.',
  };
}

export async function coverage(actor: AuthContext, f: GeoFilter, cellSize: number) {
  const cte = await pointsCte(actor, f, true, false);
  const r = await sql<{ n: string; minx: number | null; maxx: number | null; miny: number | null; maxy: number | null; occ: string }>`
    ${cte} SELECT count(*) n, min(lon) minx, max(lon) maxx, min(lat) miny, max(lat) maxy,
      count(DISTINCT (floor((lon + 180) / ${cellSize}), floor((lat + 90) / ${cellSize}))) occ FROM pts ${where(spatial(f))}`.execute(db);
  const x = r.rows[0]!;
  if (!Number(x.n)) return { specimens: 0, occupiedCells: 0, totalCells: 0, coveragePercent: null, cellSizeDegrees: cellSize, extent: null, note: NOTE };
  const [x0, x1, y0, y1] = f.bbox ? [f.bbox[0], f.bbox[2], f.bbox[1], f.bbox[3]] : [x.minx!, x.maxx!, x.miny!, x.maxy!];
  const total = (Math.floor((x1 + 180) / cellSize) - Math.floor((x0 + 180) / cellSize) + 1) * (Math.floor((y1 + 90) / cellSize) - Math.floor((y0 + 90) / cellSize) + 1);
  return { specimens: Number(x.n), occupiedCells: Number(x.occ), totalCells: total, coveragePercent: Math.round((Number(x.occ) / total) * 1000) / 10, cellSizeDegrees: cellSize, extent: { minLon: x0, minLat: y0, maxLon: x1, maxLat: y1 }, note: NOTE };
}
const NOTE = 'Share of grid cells in the extent that contain at least one specimen. It describes sampling coverage, not a biological estimate.';

export async function distribution(actor: AuthContext, taxonId: string, f: GeoFilter) {
  const t = await db.selectFrom('taxa as t').innerJoin('taxonomic_ranks as r', 'r.id', 't.rank_id').select(['t.id', 't.scientific_name', 'r.code as rank']).where('t.id', '=', taxonId).executeTakeFirst();
  if (!t) throw notFound('Taxon not found');
  const pts = await specimenPoints(actor, { ...f, taxonId }, 12, 'points');
  return {
    taxon: { id: t.id, scientificName: t.scientific_name, rank: t.rank },
    layers: {
      observedCollectionLocations: { available: true, specimens: pts.total, truncated: pts.truncated, points: 'points' in pts ? pts.points : [] },
      knownDistribution: { available: false, reason: 'No external distribution source (for example GBIF or a flora) has been integrated or verified yet.' },
      modelledDistribution: { available: false, reason: 'No distribution model has been built; none is estimated or implied.' },
    },
    disclaimer: 'Collection locations show where this institution\'s specimens were collected. They are not evidence of the complete range of the taxon.',
  };
}
