import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Droplets, Plus, SlidersHorizontal, Thermometer } from 'lucide-react';
import { STORAGE_CONDITIONS, type StorageConditionStatus } from '@herbarium/shared';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { Badge, EmptyState, ErrorBanner, Modal, PageHeader, Pagination, Spinner, StatCard } from '../components/Ui';

interface EnvOverview {
  defaults: {
    tempMin: number;
    tempMax: number;
    humidityMin: number;
    humidityMax: number;
    inspectionIntervalDays: number;
  };
  metrics: {
    readingsCount: number;
    openAlerts: number;
    criticalAlerts: number;
    overdueInspections: number;
    avgTemperatureC: number | null;
    avgHumidityPct: number | null;
  };
  overdueUnits: {
    unitId: string;
    herbariumId: string;
    code: string;
    name: string | null;
    type: string;
    lastInspected: string | null;
    nextDue: string | null;
  }[];
}

interface ReadingRow {
  id: string;
  herbariumId: string;
  herbarium: string;
  storageUnitId: string | null;
  unitCode: string | null;
  unitName: string | null;
  temperatureC: number;
  humidityPct: number;
  storageCondition: StorageConditionStatus;
  inspectedOn: string;
  nextInspectionDue: string | null;
  notes: string | null;
  recordedBy: string | null;
}

interface AlertRow {
  id: string;
  herbarium: string;
  unitCode: string | null;
  unitName: string | null;
  alertType: string;
  severity: 'warning' | 'critical';
  message: string;
  measuredValue: number | null;
  thresholdRange: string | null;
  status: 'open' | 'acknowledged' | 'resolved';
  acknowledgedBy: string | null;
  resolvedBy: string | null;
  resolutionNote: string | null;
  createdAt: string;
}

interface StorageUnit {
  id: string;
  herbariumId: string;
  code: string;
  name: string | null;
  type: string;
}

const condTone = (c: StorageConditionStatus): 'green' | 'blue' | 'amber' | 'red' =>
  c === 'optimal' ? 'green' : c === 'acceptable' ? 'blue' : c === 'suboptimal' ? 'amber' : 'red';

export function EnvironmentPage() {
  const { user, hasPermission } = useAuth();
  const [herbariumId, setHerbariumId] = useState(user?.herbariumIds[0] ?? '');
  const [tab, setTab] = useState<'alerts' | 'readings'>('alerts');
  const [alertStatus, setAlertStatus] = useState<'open' | 'acknowledged' | 'resolved' | ''>('open');

  const [overview, setOverview] = useState<EnvOverview | null>(null);
  const [readings, setReadings] = useState<ReadingRow[]>([]);
  const [readingsMeta, setReadingsMeta] = useState({ page: 1, pageSize: 20, total: 0, totalPages: 1 });
  const [alerts, setAlerts] = useState<AlertRow[]>([]);
  const [alertsMeta, setAlertsMeta] = useState({ page: 1, pageSize: 20, total: 0, totalPages: 1 });
  const [units, setUnits] = useState<StorageUnit[]>([]);
  const [page, setPage] = useState(1);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Log reading modal
  const [logOpen, setLogOpen] = useState(false);
  const [logUnitId, setLogUnitId] = useState('');
  const [logTemp, setLogTemp] = useState('19.5');
  const [logHum, setLogHum] = useState('45.0');
  const [logCond, setLogCond] = useState<StorageConditionStatus>('optimal');
  const [logDate, setLogDate] = useState(new Date().toISOString().slice(0, 10));
  const [logNextDue, setLogNextDue] = useState('');
  const [logNotes, setLogNotes] = useState('');

  // Thresholds modal
  const [threshOpen, setThreshOpen] = useState(false);
  const [threshUnitId, setThreshUnitId] = useState('');
  const [tMin, setTMin] = useState('15');
  const [tMax, setTMax] = useState('22');
  const [hMin, setHMin] = useState('30');
  const [hMax, setHMax] = useState('55');
  const [intervalDays, setIntervalDays] = useState('30');

  // Resolve modal
  const [resolveTarget, setResolveTarget] = useState<AlertRow | null>(null);
  const [resolveNote, setResolveNote] = useState('');

  const load = async (p = page) => {
    setLoading(true);
    setError(null);
    try {
      const hid = herbariumId || undefined;
      const [ovRes, alRes, rdRes] = await Promise.all([
        api.get<{ data: EnvOverview }>('/conservation/environment/overview', { herbariumId: hid }),
        api.get<{ data: AlertRow[]; meta: typeof alertsMeta }>('/conservation/environment/alerts', {
          herbariumId: hid,
          status: alertStatus || undefined,
          page: tab === 'alerts' ? p : 1,
          pageSize: 20,
        }),
        api.get<{ data: ReadingRow[]; meta: typeof readingsMeta }>('/conservation/environment/readings', {
          herbariumId: hid,
          page: tab === 'readings' ? p : 1,
          pageSize: 20,
        }),
      ]);
      setOverview(ovRes.data);
      setAlerts(alRes.data);
      setAlertsMeta(alRes.meta);
      setReadings(rdRes.data);
      setReadingsMeta(rdRes.meta);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (hasPermission('storage:read')) {
      api
        .get<{ data: StorageUnit[] }>('/storage/units', { herbariumId: herbariumId || undefined, pageSize: 100 })
        .then((r) => {
          setUnits(r.data);
          if (r.data[0] && !threshUnitId) setThreshUnitId(r.data[0].id);
        })
        .catch(() => {});
    }
  }, [herbariumId, hasPermission]);

  useEffect(() => {
    void load(page);
  }, [herbariumId, tab, alertStatus, page]);

  const submitReading = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetHerb = herbariumId || user?.herbariumIds[0];
    if (!targetHerb) return;
    setError(null);
    setNotice(null);
    try {
      const res = await api.post<{ data: { alertsGenerated: { id: string; severity: string }[] } }>(
        '/conservation/environment/readings',
        {
          herbariumId: targetHerb,
          storageUnitId: logUnitId || null,
          temperatureC: Number(logTemp),
          humidityPct: Number(logHum),
          storageCondition: logCond,
          inspectedOn: logDate || undefined,
          nextInspectionDue: logNextDue || undefined,
          notes: logNotes.trim() || null,
        },
      );
      setLogOpen(false);
      setLogNotes('');
      const gen = res.data.alertsGenerated.length;
      setNotice(
        gen > 0
          ? `Environmental reading logged (${gen} alert(s) triggered by thresholds or condition).`
          : 'Environmental reading logged within target conservation range.',
      );
      await load(1);
    } catch (err) {
      setError(err);
    }
  };

  const saveThresholds = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!threshUnitId) return;
    setError(null);
    setNotice(null);
    try {
      await api.patch(`/conservation/environment/units/${threshUnitId}/thresholds`, {
        targetTempMin: tMin ? Number(tMin) : null,
        targetTempMax: tMax ? Number(tMax) : null,
        targetHumidityMin: hMin ? Number(hMin) : null,
        targetHumidityMax: hMax ? Number(hMax) : null,
        inspectionIntervalDays: intervalDays ? Number(intervalDays) : null,
      });
      setThreshOpen(false);
      setNotice('Updated storage unit environmental thresholds.');
      await load(page);
    } catch (err) {
      setError(err);
    }
  };

  const acknowledge = async (id: string) => {
    setError(null);
    try {
      await api.post(`/conservation/environment/alerts/${id}/acknowledge`, {});
      await load(page);
    } catch (err) {
      setError(err);
    }
  };

  const resolve = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resolveTarget) return;
    setError(null);
    try {
      await api.post(`/conservation/environment/alerts/${resolveTarget.id}/resolve`, {
        note: resolveNote.trim() || null,
      });
      setResolveTarget(null);
      setResolveNote('');
      await load(page);
    } catch (err) {
      setError(err);
    }
  };

  return (
    <div className="stack">
      <PageHeader
        title="Environmental Monitoring"
        subtitle="Track temperature, humidity, storage conditions, inspection schedules, and proactive conservation alerts"
        actions={
          hasPermission('environment:manage') && (
            <>
              {units.length > 0 && (
                <button className="btn btn-secondary" onClick={() => setThreshOpen(true)}>
                  <SlidersHorizontal size={15} /> Unit Thresholds
                </button>
              )}
              <button className="btn btn-primary" onClick={() => setLogOpen(true)}>
                <Plus size={15} /> Log Reading
              </button>
            </>
          )
        }
      />

      <ErrorBanner error={error} onDismiss={() => setError(null)} />
      {notice && <div className="alert alert-success">{notice}</div>}

      {overview && (
        <div className="grid grid-4">
          <StatCard
            label="30-Day Avg Temp"
            value={overview.metrics.avgTemperatureC != null ? `${overview.metrics.avgTemperatureC}°C` : '—'}
            hint={`Safe range: ${overview.defaults.tempMin}–${overview.defaults.tempMax}°C`}
            icon={<Thermometer size={18} />}
          />
          <StatCard
            label="30-Day Avg Humidity"
            value={overview.metrics.avgHumidityPct != null ? `${overview.metrics.avgHumidityPct}%` : '—'}
            hint={`Safe range: ${overview.defaults.humidityMin}–${overview.defaults.humidityMax}% RH`}
            icon={<Droplets size={18} />}
          />
          <StatCard
            label="Active Env Alerts"
            value={overview.metrics.openAlerts}
            hint={
              overview.metrics.criticalAlerts > 0
                ? `${overview.metrics.criticalAlerts} critical alert(s)`
                : 'No critical alerts'
            }
            icon={<AlertTriangle size={18} />}
          />
          <StatCard
            label="Inspections Due"
            value={overview.metrics.overdueInspections}
            hint={`${overview.metrics.readingsCount} total readings logged`}
            icon={<CheckCircle2 size={18} />}
          />
        </div>
      )}

      {overview && overview.overdueUnits.length > 0 && (
        <div className="card">
          <div className="card-header">
            <h3 className="card-title row"><AlertTriangle size={16} /> Storage Units Needing Inspection</h3>
            <Badge tone="amber">{overview.overdueUnits.length} unit(s)</Badge>
          </div>
          <div className="card-body row" style={{ flexWrap: 'wrap', gap: 10 }}>
            {overview.overdueUnits.map((u) => (
              <Badge key={u.unitId} tone="amber">
                {u.type} {u.code}{u.name ? ` (${u.name})` : ''} · {u.nextDue ? `due ${u.nextDue}` : 'never inspected'}
              </Badge>
            ))}
          </div>
        </div>
      )}

      <div className="row-between" style={{ flexWrap: 'wrap' }}>
        <div className="tabs">
          <button className={`tab ${tab === 'alerts' ? 'active' : ''}`} onClick={() => { setTab('alerts'); setPage(1); }}>
            Environmental Alerts ({alertsMeta.total})
          </button>
          <button className={`tab ${tab === 'readings' ? 'active' : ''}`} onClick={() => { setTab('readings'); setPage(1); }}>
            Inspection Readings ({readingsMeta.total})
          </button>
        </div>

        <div className="row">
          {user && user.herbaria.length > 1 && (
            <select
              className="select"
              style={{ width: 230 }}
              value={herbariumId}
              onChange={(e) => { setHerbariumId(e.target.value); setPage(1); }}
            >
              <option value="">All accessible herbaria</option>
              {user.herbaria.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
            </select>
          )}
          {tab === 'alerts' && (
            <select
              className="select"
              style={{ width: 170 }}
              value={alertStatus}
              onChange={(e) => { setAlertStatus(e.target.value as typeof alertStatus); setPage(1); }}
            >
              <option value="open">Open alerts</option>
              <option value="acknowledged">Acknowledged</option>
              <option value="resolved">Resolved</option>
              <option value="">All alerts</option>
            </select>
          )}
        </div>
      </div>

      {loading ? (
        <Spinner />
      ) : tab === 'alerts' ? (
        alerts.length === 0 ? (
          <EmptyState title="No environmental alerts" description="Vault temperature, humidity, and storage conditions are within safe conservation limits." />
        ) : (
          <div className="card">
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Severity</th>
                    <th>Type</th>
                    <th>Location</th>
                    <th>Details &amp; Threshold</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {alerts.map((a) => (
                    <tr key={a.id}>
                      <td><Badge tone={a.severity === 'critical' ? 'red' : 'amber'}>{a.severity}</Badge></td>
                      <td className="text-sm">{a.alertType.replace(/_/g, ' ')}</td>
                      <td className="text-sm">
                        <div style={{ fontWeight: 500 }}>{a.unitCode ? `${a.unitCode}${a.unitName ? ` — ${a.unitName}` : ''}` : 'Herbarium-wide'}</div>
                        <div className="muted">{a.herbarium}</div>
                      </td>
                      <td className="text-sm">
                        <div>{a.message}</div>
                        {a.thresholdRange && <div className="mono muted">Target: {a.thresholdRange}</div>}
                      </td>
                      <td>
                        <Badge tone={a.status === 'resolved' ? 'green' : a.status === 'acknowledged' ? 'blue' : 'red'}>
                          {a.status}
                        </Badge>
                        {a.resolutionNote && <div className="text-sm muted">{a.resolutionNote}</div>}
                      </td>
                      <td>
                        {hasPermission('environment:manage') && a.status !== 'resolved' && (
                          <div className="row" style={{ gap: 6 }}>
                            {a.status === 'open' && (
                              <button className="btn btn-secondary btn-sm" onClick={() => void acknowledge(a.id)}>
                                Acknowledge
                              </button>
                            )}
                            <button className="btn btn-primary btn-sm" onClick={() => { setResolveTarget(a); setResolveNote(''); }}>
                              Resolve
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="card-body" style={{ paddingTop: 6 }}>
              <Pagination page={alertsMeta.page} totalPages={alertsMeta.totalPages} total={alertsMeta.total} onPage={setPage} />
            </div>
          </div>
        )
      ) : readings.length === 0 ? (
        <EmptyState title="No readings recorded" description="Log temperature, humidity, and storage conditions to track conservation history." />
      ) : (
        <div className="card">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Inspection Date</th>
                  <th>Location</th>
                  <th>Temperature</th>
                  <th>Humidity</th>
                  <th>Storage Condition</th>
                  <th>Next Inspection Due</th>
                  <th>Recorded By</th>
                </tr>
              </thead>
              <tbody>
                {readings.map((r) => (
                  <tr key={r.id}>
                    <td className="mono text-sm">{r.inspectedOn}</td>
                    <td className="text-sm">
                      <div style={{ fontWeight: 500 }}>{r.unitCode ? `${r.unitCode}${r.unitName ? ` — ${r.unitName}` : ''}` : r.herbarium}</div>
                      {r.notes && <div className="muted">{r.notes}</div>}
                    </td>
                    <td className="mono">{r.temperatureC}°C</td>
                    <td className="mono">{r.humidityPct}%</td>
                    <td><Badge tone={condTone(r.storageCondition)}>{r.storageCondition}</Badge></td>
                    <td className="mono text-sm muted">{r.nextInspectionDue ?? '—'}</td>
                    <td className="text-sm muted">{r.recordedBy ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="card-body" style={{ paddingTop: 6 }}>
            <Pagination page={readingsMeta.page} totalPages={readingsMeta.totalPages} total={readingsMeta.total} onPage={setPage} />
          </div>
        </div>
      )}

      <Modal title="Log Environmental Reading" open={logOpen} onClose={() => setLogOpen(false)}>
        <form className="stack" onSubmit={submitReading}>
          {units.length > 0 && (
            <label className="field">
              <span className="field-label">Storage Unit (optional — defaults to herbarium-wide)</span>
              <select className="select" value={logUnitId} onChange={(e) => setLogUnitId(e.target.value)}>
                <option value="">Herbarium-wide reading</option>
                {units.map((u) => <option key={u.id} value={u.id}>{u.type}: {u.code}{u.name ? ` (${u.name})` : ''}</option>)}
              </select>
            </label>
          )}
          <div className="grid grid-2">
            <label className="field">
              <span className="field-label">Temperature (°C) *</span>
              <input className="input mono" type="number" step="0.1" required value={logTemp} onChange={(e) => setLogTemp(e.target.value)} />
            </label>
            <label className="field">
              <span className="field-label">Relative Humidity (%) *</span>
              <input className="input mono" type="number" step="0.1" min={0} max={100} required value={logHum} onChange={(e) => setLogHum(e.target.value)} />
            </label>
            <label className="field">
              <span className="field-label">Storage Condition *</span>
              <select className="select" value={logCond} onChange={(e) => setLogCond(e.target.value as StorageConditionStatus)}>
                {STORAGE_CONDITIONS.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>
            <label className="field">
              <span className="field-label">Inspection Date *</span>
              <input className="input mono" type="date" required value={logDate} onChange={(e) => setLogDate(e.target.value)} />
            </label>
          </div>
          <label className="field">
            <span className="field-label">Next Inspection Due (optional — auto-calculated from interval if blank)</span>
            <input className="input mono" type="date" value={logNextDue} onChange={(e) => setLogNextDue(e.target.value)} />
          </label>
          <label className="field">
            <span className="field-label">Notes</span>
            <textarea className="textarea" value={logNotes} onChange={(e) => setLogNotes(e.target.value)} placeholder="HVAC check, silica gel desiccant status, seals…" />
          </label>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setLogOpen(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Save Reading</button>
          </div>
        </form>
      </Modal>

      <Modal title="Configure Storage Unit Thresholds" open={threshOpen} onClose={() => setThreshOpen(false)}>
        <form className="stack" onSubmit={saveThresholds}>
          <label className="field">
            <span className="field-label">Storage Unit *</span>
            <select className="select" required value={threshUnitId} onChange={(e) => setThreshUnitId(e.target.value)}>
              {units.map((u) => <option key={u.id} value={u.id}>{u.type}: {u.code}{u.name ? ` (${u.name})` : ''}</option>)}
            </select>
          </label>
          <div className="grid grid-2">
            <label className="field">
              <span className="field-label">Min Temp (°C)</span>
              <input className="input mono" type="number" step="0.1" value={tMin} onChange={(e) => setTMin(e.target.value)} />
            </label>
            <label className="field">
              <span className="field-label">Max Temp (°C)</span>
              <input className="input mono" type="number" step="0.1" value={tMax} onChange={(e) => setTMax(e.target.value)} />
            </label>
            <label className="field">
              <span className="field-label">Min Humidity (% RH)</span>
              <input className="input mono" type="number" step="0.1" value={hMin} onChange={(e) => setHMin(e.target.value)} />
            </label>
            <label className="field">
              <span className="field-label">Max Humidity (% RH)</span>
              <input className="input mono" type="number" step="0.1" value={hMax} onChange={(e) => setHMax(e.target.value)} />
            </label>
          </div>
          <label className="field">
            <span className="field-label">Inspection Interval (days)</span>
            <input className="input mono" type="number" min={1} max={365} value={intervalDays} onChange={(e) => setIntervalDays(e.target.value)} />
          </label>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setThreshOpen(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Save Thresholds</button>
          </div>
        </form>
      </Modal>

      <Modal title="Resolve Environmental Alert" open={Boolean(resolveTarget)} onClose={() => setResolveTarget(null)}>
        <form className="stack" onSubmit={resolve}>
          <div className="text-sm">{resolveTarget?.message}</div>
          <label className="field">
            <span className="field-label">Corrective Action Note</span>
            <textarea className="textarea" value={resolveNote} onChange={(e) => setResolveNote(e.target.value)} placeholder="Replaced desiccant, adjusted HVAC dehumidifier…" />
          </label>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setResolveTarget(null)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Mark Resolved</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
