import { sql } from 'kysely';
import type { EnvironmentReadingCreateInput, StorageThresholdsUpdateInput } from '@herbarium/shared';
import { db } from '../../database/db';
import { businessRule, forbidden, notFound } from '../../utils/errors';
import { offsetOf, pageMeta } from '../../utils/pagination';
import type { AuthContext } from '../../types/express';
import { recordAudit, type AuditCtx } from '../audit/audit.service';
import { notify, usersWithPermission } from '../notifications/notifications.service';
import { hasHerbariumAccess } from '../specimens/specimens.policy';

const DEFAULT_THRESHOLDS = {
  tempMin: 15,
  tempMax: 22,
  tempCriticalLow: 10,
  tempCriticalHigh: 26,
  humidityMin: 30,
  humidityMax: 55,
  humidityCriticalLow: 20,
  humidityCriticalHigh: 65,
  inspectionIntervalDays: 30,
};

const todayIso = () => new Date().toISOString().slice(0, 10);
const addDays = (dateStr: string, days: number) =>
  new Date(new Date(`${dateStr}T00:00:00Z`).getTime() + days * 86_400_000).toISOString().slice(0, 10);

function assertHerbarium(actor: AuthContext, herbariumId: string) {
  if (!hasHerbariumAccess(actor, herbariumId)) throw forbidden('You do not have access to this herbarium');
}

export async function recordReading(input: EnvironmentReadingCreateInput, actor: AuthContext, ctx: AuditCtx) {
  assertHerbarium(actor, input.herbariumId);

  return db.transaction().execute(async (trx) => {
    const h = await trx.selectFrom('herbaria').select(['id', 'is_active', 'name']).where('id', '=', input.herbariumId).executeTakeFirst();
    if (!h) throw notFound('Herbarium not found');
    if (!h.is_active) throw businessRule('This herbarium is inactive');

    let unit: {
      id: string;
      code: string;
      name: string | null;
      herbarium_id: string;
      target_temp_min: number | null;
      target_temp_max: number | null;
      target_humidity_min: number | null;
      target_humidity_max: number | null;
      inspection_interval_days: number | null;
    } | null = null;

    if (input.storageUnitId) {
      unit = (await trx
        .selectFrom('storage_units')
        .select([
          'id',
          'code',
          'name',
          'herbarium_id',
          'target_temp_min',
          'target_temp_max',
          'target_humidity_min',
          'target_humidity_max',
          'inspection_interval_days',
        ])
        .where('id', '=', input.storageUnitId)
        .executeTakeFirst()) ?? null;
      if (!unit || unit.herbarium_id !== input.herbariumId) {
        throw notFound('Storage unit not found in this herbarium');
      }
    }

    const tempMin = unit?.target_temp_min != null ? Number(unit.target_temp_min) : DEFAULT_THRESHOLDS.tempMin;
    const tempMax = unit?.target_temp_max != null ? Number(unit.target_temp_max) : DEFAULT_THRESHOLDS.tempMax;
    const humMin = unit?.target_humidity_min != null ? Number(unit.target_humidity_min) : DEFAULT_THRESHOLDS.humidityMin;
    const humMax = unit?.target_humidity_max != null ? Number(unit.target_humidity_max) : DEFAULT_THRESHOLDS.humidityMax;
    const intervalDays = unit?.inspection_interval_days ?? DEFAULT_THRESHOLDS.inspectionIntervalDays;

    const inspectedOn = input.inspectedOn ?? todayIso();
    const nextDue = input.nextInspectionDue === undefined ? addDays(inspectedOn, intervalDays) : input.nextInspectionDue;
    if (nextDue && nextDue < inspectedOn) {
      throw businessRule('Next inspection due date cannot precede the inspection date');
    }

    const r = await trx
      .insertInto('environmental_readings')
      .values({
        herbarium_id: input.herbariumId,
        storage_unit_id: input.storageUnitId ?? null,
        temperature_c: input.temperatureC,
        humidity_pct: input.humidityPct,
        storage_condition: input.storageCondition,
        inspected_on: inspectedOn,
        next_inspection_due: nextDue ?? null,
        notes: input.notes ?? null,
        recorded_by: actor.userId,
      })
      .returningAll()
      .executeTakeFirstOrThrow();

    // Evaluate proactive alerts against thresholds & condition
    const pendingAlerts: {
      alertType: 'temperature_high' | 'temperature_low' | 'humidity_high' | 'humidity_low' | 'storage_condition_risk';
      severity: 'warning' | 'critical';
      message: string;
      measuredValue: number | null;
      thresholdRange: string | null;
    }[] = [];

    const locLabel = unit ? `${unit.code}${unit.name ? ` (${unit.name})` : ''}` : h.name;

    if (input.temperatureC > tempMax) {
      const crit = input.temperatureC >= Math.max(tempMax + 4, DEFAULT_THRESHOLDS.tempCriticalHigh);
      pendingAlerts.push({
        alertType: 'temperature_high',
        severity: crit ? 'critical' : 'warning',
        message: `${locLabel}: temperature ${input.temperatureC}°C exceeds maximum ${tempMax}°C`,
        measuredValue: input.temperatureC,
        thresholdRange: `${tempMin}–${tempMax}°C`,
      });
    } else if (input.temperatureC < tempMin) {
      const crit = input.temperatureC <= Math.min(tempMin - 5, DEFAULT_THRESHOLDS.tempCriticalLow);
      pendingAlerts.push({
        alertType: 'temperature_low',
        severity: crit ? 'critical' : 'warning',
        message: `${locLabel}: temperature ${input.temperatureC}°C is below minimum ${tempMin}°C`,
        measuredValue: input.temperatureC,
        thresholdRange: `${tempMin}–${tempMax}°C`,
      });
    }

    if (input.humidityPct > humMax) {
      const crit = input.humidityPct >= Math.max(humMax + 10, DEFAULT_THRESHOLDS.humidityCriticalHigh);
      pendingAlerts.push({
        alertType: 'humidity_high',
        severity: crit ? 'critical' : 'warning',
        message: `${locLabel}: relative humidity ${input.humidityPct}% exceeds maximum ${humMax}% (mold risk)`,
        measuredValue: input.humidityPct,
        thresholdRange: `${humMin}–${humMax}% RH`,
      });
    } else if (input.humidityPct < humMin) {
      const crit = input.humidityPct <= Math.min(humMin - 10, DEFAULT_THRESHOLDS.humidityCriticalLow);
      pendingAlerts.push({
        alertType: 'humidity_low',
        severity: crit ? 'critical' : 'warning',
        message: `${locLabel}: relative humidity ${input.humidityPct}% is below minimum ${humMin}% (brittleness risk)`,
        measuredValue: input.humidityPct,
        thresholdRange: `${humMin}–${humMax}% RH`,
      });
    }

    if (input.storageCondition === 'suboptimal' || input.storageCondition === 'critical') {
      pendingAlerts.push({
        alertType: 'storage_condition_risk',
        severity: input.storageCondition === 'critical' ? 'critical' : 'warning',
        message: `${locLabel}: storage condition reported as '${input.storageCondition}'${input.notes ? ` — ${input.notes}` : ''}`,
        measuredValue: null,
        thresholdRange: 'optimal / acceptable',
      });
    }

    const createdAlerts = [];
    for (const al of pendingAlerts) {
      const inserted = await trx
        .insertInto('environmental_alerts')
        .values({
          herbarium_id: input.herbariumId,
          storage_unit_id: input.storageUnitId ?? null,
          reading_id: r.id,
          alert_type: al.alertType,
          severity: al.severity,
          message: al.message,
          measured_value: al.measuredValue,
          threshold_range: al.thresholdRange,
          status: 'open',
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      createdAlerts.push(inserted);
    }

    await recordAudit(trx, ctx, {
      action: 'environment.reading_recorded',
      entityType: input.storageUnitId ? 'storage_unit' : 'herbarium',
      entityId: input.storageUnitId ?? input.herbariumId,
      after: {
        readingId: r.id,
        temperatureC: Number(r.temperature_c),
        humidityPct: Number(r.humidity_pct),
        storageCondition: r.storage_condition,
        alertsGenerated: createdAlerts.length,
      },
    });

    const critical = createdAlerts.filter((a) => a.severity === 'critical');
    if (critical.length) {
      const recipients = (await usersWithPermission(trx, 'environment:read', input.herbariumId)).filter((u) => u !== actor.userId);
      await notify(trx, recipients, {
        category: 'conservation',
        title: `Critical environmental alert: ${locLabel}`,
        body: critical.map((c) => c.message).join('; ').slice(0, 240),
        entityType: input.storageUnitId ? 'storage_unit' : 'herbarium',
        entityId: input.storageUnitId ?? input.herbariumId,
        dedupeKey: `env:${r.id}`,
      });
    }

    return {
      reading: {
        id: r.id,
        herbariumId: r.herbarium_id,
        storageUnitId: r.storage_unit_id,
        temperatureC: Number(r.temperature_c),
        humidityPct: Number(r.humidity_pct),
        storageCondition: r.storage_condition,
        inspectedOn: r.inspected_on,
        nextInspectionDue: r.next_inspection_due,
        notes: r.notes,
        createdAt: r.created_at,
      },
      alertsGenerated: createdAlerts.map((a) => ({
        id: a.id,
        alertType: a.alert_type,
        severity: a.severity,
        message: a.message,
        status: a.status,
      })),
    };
  });
}

export async function listReadings(
  actor: AuthContext,
  q: { page: number; pageSize: number; herbariumId?: string; storageUnitId?: string; condition?: string },
) {
  if (q.herbariumId) assertHerbarium(actor, q.herbariumId);
  const ids = q.herbariumId ? [q.herbariumId] : actor.herbariumIds;
  if (!ids.length) return { data: [], meta: pageMeta(q, 0) };

  let base = db
    .selectFrom('environmental_readings as r')
    .innerJoin('herbaria as h', 'h.id', 'r.herbarium_id')
    .leftJoin('storage_units as su', 'su.id', 'r.storage_unit_id')
    .leftJoin('users as u', 'u.id', 'r.recorded_by')
    .where('r.herbarium_id', 'in', ids);

  if (q.storageUnitId) base = base.where('r.storage_unit_id', '=', q.storageUnitId);
  if (q.condition) base = base.where('r.storage_condition', '=', q.condition as 'optimal');

  const total = await base.select((eb) => eb.fn.countAll<string>().as('n')).executeTakeFirstOrThrow();
  const rows = await base
    .select([
      'r.id',
      'r.herbarium_id',
      'h.name as herbarium_name',
      'r.storage_unit_id',
      'su.code as unit_code',
      'su.name as unit_name',
      'r.temperature_c',
      'r.humidity_pct',
      'r.storage_condition',
      'r.inspected_on',
      'r.next_inspection_due',
      'r.notes',
      'u.full_name as recorded_by',
      'r.created_at',
    ])
    .orderBy('r.inspected_on', 'desc')
    .orderBy('r.created_at', 'desc')
    .limit(q.pageSize)
    .offset(offsetOf(q))
    .execute();

  return {
    data: rows.map((r) => ({
      id: r.id,
      herbariumId: r.herbarium_id,
      herbarium: r.herbarium_name,
      storageUnitId: r.storage_unit_id,
      unitCode: r.unit_code,
      unitName: r.unit_name,
      temperatureC: Number(r.temperature_c),
      humidityPct: Number(r.humidity_pct),
      storageCondition: r.storage_condition,
      inspectedOn: r.inspected_on,
      nextInspectionDue: r.next_inspection_due,
      notes: r.notes,
      recordedBy: r.recorded_by,
      createdAt: r.created_at,
    })),
    meta: pageMeta(q, Number(total.n)),
  };
}

export async function listAlerts(
  actor: AuthContext,
  q: { page: number; pageSize: number; herbariumId?: string; status?: 'open' | 'acknowledged' | 'resolved'; severity?: 'warning' | 'critical'; type?: string },
) {
  if (q.herbariumId) assertHerbarium(actor, q.herbariumId);
  const ids = q.herbariumId ? [q.herbariumId] : actor.herbariumIds;
  if (!ids.length) return { data: [], meta: pageMeta(q, 0) };

  let base = db
    .selectFrom('environmental_alerts as a')
    .innerJoin('herbaria as h', 'h.id', 'a.herbarium_id')
    .leftJoin('storage_units as su', 'su.id', 'a.storage_unit_id')
    .leftJoin('users as ack', 'ack.id', 'a.acknowledged_by')
    .leftJoin('users as res', 'res.id', 'a.resolved_by')
    .where('a.herbarium_id', 'in', ids);

  if (q.status) base = base.where('a.status', '=', q.status);
  if (q.severity) base = base.where('a.severity', '=', q.severity);
  if (q.type) base = base.where('a.alert_type', '=', q.type as 'temperature_high');

  const total = await base.select((eb) => eb.fn.countAll<string>().as('n')).executeTakeFirstOrThrow();
  const rows = await base
    .select([
      'a.id',
      'a.herbarium_id',
      'h.name as herbarium_name',
      'a.storage_unit_id',
      'su.code as unit_code',
      'su.name as unit_name',
      'a.alert_type',
      'a.severity',
      'a.message',
      'a.measured_value',
      'a.threshold_range',
      'a.status',
      'a.acknowledged_at',
      'ack.full_name as acknowledged_by',
      'a.resolved_at',
      'res.full_name as resolved_by',
      'a.resolution_note',
      'a.created_at',
    ])
    .orderBy(sql`CASE WHEN a.status = 'open' THEN 0 WHEN a.status = 'acknowledged' THEN 1 ELSE 2 END`, 'asc')
    .orderBy(sql`CASE WHEN a.severity = 'critical' THEN 0 ELSE 1 END`, 'asc')
    .orderBy('a.created_at', 'desc')
    .limit(q.pageSize)
    .offset(offsetOf(q))
    .execute();

  return {
    data: rows.map((r) => ({
      id: r.id,
      herbariumId: r.herbarium_id,
      herbarium: r.herbarium_name,
      storageUnitId: r.storage_unit_id,
      unitCode: r.unit_code,
      unitName: r.unit_name,
      alertType: r.alert_type,
      severity: r.severity,
      message: r.message,
      measuredValue: r.measured_value != null ? Number(r.measured_value) : null,
      thresholdRange: r.threshold_range,
      status: r.status,
      acknowledgedBy: r.acknowledged_by,
      acknowledgedAt: r.acknowledged_at,
      resolvedBy: r.resolved_by,
      resolvedAt: r.resolved_at,
      resolutionNote: r.resolution_note,
      createdAt: r.created_at,
    })),
    meta: pageMeta(q, Number(total.n)),
  };
}

export async function acknowledgeAlert(id: string, actor: AuthContext, ctx: AuditCtx) {
  return db.transaction().execute(async (trx) => {
    const a = await trx.selectFrom('environmental_alerts').selectAll().where('id', '=', id).forUpdate().executeTakeFirst();
    if (!a || !hasHerbariumAccess(actor, a.herbarium_id)) throw notFound('Environmental alert not found');
    if (a.status === 'resolved') throw businessRule('This environmental alert is already resolved');
    if (a.status === 'acknowledged') throw businessRule('This environmental alert is already acknowledged');
    await trx
      .updateTable('environmental_alerts')
      .set({ status: 'acknowledged', acknowledged_by: actor.userId, acknowledged_at: new Date() })
      .where('id', '=', id)
      .execute();
    await recordAudit(trx, ctx, { action: 'environment.alert_acknowledged', entityType: 'environmental_alert', entityId: id });
    return { id, status: 'acknowledged' as const };
  });
}

export async function resolveAlert(id: string, note: string | null | undefined, actor: AuthContext, ctx: AuditCtx) {
  return db.transaction().execute(async (trx) => {
    const a = await trx.selectFrom('environmental_alerts').selectAll().where('id', '=', id).forUpdate().executeTakeFirst();
    if (!a || !hasHerbariumAccess(actor, a.herbarium_id)) throw notFound('Environmental alert not found');
    if (a.status === 'resolved') throw businessRule('This environmental alert is already resolved');
    await trx
      .updateTable('environmental_alerts')
      .set({ status: 'resolved', resolved_by: actor.userId, resolved_at: new Date(), resolution_note: note ?? null })
      .where('id', '=', id)
      .execute();
    await recordAudit(trx, ctx, {
      action: 'environment.alert_resolved',
      entityType: 'environmental_alert',
      entityId: id,
      after: { note: note ?? null },
    });
    return { id, status: 'resolved' as const };
  });
}

export async function updateUnitThresholds(
  unitId: string,
  input: StorageThresholdsUpdateInput,
  actor: AuthContext,
  ctx: AuditCtx,
) {
  return db.transaction().execute(async (trx) => {
    const u = await trx
      .selectFrom('storage_units')
      .select([
        'id',
        'herbarium_id',
        'code',
        'name',
        'target_temp_min',
        'target_temp_max',
        'target_humidity_min',
        'target_humidity_max',
        'inspection_interval_days',
      ])
      .where('id', '=', unitId)
      .forUpdate()
      .executeTakeFirst();
    if (!u || !hasHerbariumAccess(actor, u.herbarium_id)) throw notFound('Storage unit not found');

    const patch: Record<string, unknown> = {};
    if (input.targetTempMin !== undefined) patch.target_temp_min = input.targetTempMin;
    if (input.targetTempMax !== undefined) patch.target_temp_max = input.targetTempMax;
    if (input.targetHumidityMin !== undefined) patch.target_humidity_min = input.targetHumidityMin;
    if (input.targetHumidityMax !== undefined) patch.target_humidity_max = input.targetHumidityMax;
    if (input.inspectionIntervalDays !== undefined) patch.inspection_interval_days = input.inspectionIntervalDays;

    const updated = Object.keys(patch).length
      ? await trx.updateTable('storage_units').set(patch as never).where('id', '=', unitId).returningAll().executeTakeFirstOrThrow()
      : u;

    await recordAudit(trx, ctx, {
      action: 'environment.thresholds_updated',
      entityType: 'storage_unit',
      entityId: unitId,
      after: input,
    });

    return {
      unitId: updated.id,
      code: updated.code,
      name: updated.name,
      targetTempMin: updated.target_temp_min != null ? Number(updated.target_temp_min) : null,
      targetTempMax: updated.target_temp_max != null ? Number(updated.target_temp_max) : null,
      targetHumidityMin: updated.target_humidity_min != null ? Number(updated.target_humidity_min) : null,
      targetHumidityMax: updated.target_humidity_max != null ? Number(updated.target_humidity_max) : null,
      inspectionIntervalDays: updated.inspection_interval_days ?? DEFAULT_THRESHOLDS.inspectionIntervalDays,
    };
  });
}

export async function overview(actor: AuthContext, herbariumId?: string) {
  if (herbariumId) assertHerbarium(actor, herbariumId);
  const ids = herbariumId ? [herbariumId] : actor.herbariumIds;
  if (!ids.length) {
    return {
      defaults: DEFAULT_THRESHOLDS,
      metrics: { readingsCount: 0, openAlerts: 0, criticalAlerts: 0, overdueInspections: 0, avgTemperatureC: null, avgHumidityPct: null },
      overdueUnits: [],
    };
  }

  const agg = await sql<{
    readings_count: string;
    avg_temp: string | null;
    avg_hum: string | null;
    open_alerts: string;
    crit_alerts: string;
  }>`
    SELECT
      (SELECT count(*) FROM environmental_readings WHERE herbarium_id IN (${sql.join(ids)})) readings_count,
      (SELECT round(avg(temperature_c), 1) FROM environmental_readings WHERE herbarium_id IN (${sql.join(ids)}) AND inspected_on >= current_date - 30) avg_temp,
      (SELECT round(avg(humidity_pct), 1) FROM environmental_readings WHERE herbarium_id IN (${sql.join(ids)}) AND inspected_on >= current_date - 30) avg_hum,
      (SELECT count(*) FROM environmental_alerts WHERE herbarium_id IN (${sql.join(ids)}) AND status IN ('open','acknowledged')) open_alerts,
      (SELECT count(*) FROM environmental_alerts WHERE herbarium_id IN (${sql.join(ids)}) AND status IN ('open','acknowledged') AND severity = 'critical') crit_alerts
  `.execute(db);

  // Storage units whose latest inspection is overdue or that belong to Room/Cabinet level and have never been inspected
  const overdue = await sql<{
    unit_id: string;
    herbarium_id: string;
    code: string;
    name: string | null;
    type_name: string;
    last_inspected: string | null;
    next_due: string | null;
  }>`
    WITH latest AS (
      SELECT DISTINCT ON (storage_unit_id) storage_unit_id, inspected_on, next_inspection_due
      FROM environmental_readings
      WHERE storage_unit_id IS NOT NULL
      ORDER BY storage_unit_id, inspected_on DESC, created_at DESC
    )
    SELECT su.id unit_id, su.herbarium_id, su.code, su.name, tp.name type_name,
      l.inspected_on::text last_inspected, l.next_inspection_due::text next_due
    FROM storage_units su
    JOIN storage_unit_types tp ON tp.id = su.type_id
    LEFT JOIN latest l ON l.storage_unit_id = su.id
    WHERE su.herbarium_id IN (${sql.join(ids)})
      AND su.is_active
      AND (
        (l.next_inspection_due IS NOT NULL AND l.next_inspection_due < current_date)
        OR (l.storage_unit_id IS NULL AND tp.level_order <= 2)
      )
    ORDER BY l.next_inspection_due ASC NULLS LAST, su.code
    LIMIT 25
  `.execute(db);

  const m = agg.rows[0]!;
  return {
    defaults: DEFAULT_THRESHOLDS,
    metrics: {
      readingsCount: Number(m.readings_count),
      openAlerts: Number(m.open_alerts),
      criticalAlerts: Number(m.crit_alerts),
      overdueInspections: overdue.rows.length,
      avgTemperatureC: m.avg_temp != null ? Number(m.avg_temp) : null,
      avgHumidityPct: m.avg_hum != null ? Number(m.avg_hum) : null,
    },
    overdueUnits: overdue.rows.map((u) => ({
      unitId: u.unit_id,
      herbariumId: u.herbarium_id,
      code: u.code,
      name: u.name,
      type: u.type_name,
      lastInspected: u.last_inspected,
      nextDue: u.next_due,
    })),
  };
}
