import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Plus } from 'lucide-react';
import { PHYSICAL_CONDITIONS } from '@herbarium/shared';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { Badge, EmptyState, ErrorBanner, Modal, PageHeader, Pagination, Spinner } from '../components/Ui';

interface AlertRow {
  type: string;
  specimenId: string;
  accessionCode: string;
  condition: string | null;
  lastInspectionDate: string | null;
}

export function ConservationPage() {
  const { hasPermission } = useAuth();
  const [alerts, setAlerts] = useState<AlertRow[]>([]);
  const [meta, setMeta] = useState({ page: 1, pageSize: 25, total: 0, totalPages: 1 });
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [specimenId, setSpecimenId] = useState('');
  const [kind, setKind] = useState<'inspection' | 'intervention' | 'damage_report'>('inspection');
  const [condition, setCondition] = useState('good');
  const [description, setDescription] = useState('');

  const load = async (p = page) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<{ data: AlertRow[]; meta: typeof meta }>('/conservation/alerts', { page: p, pageSize: 25 });
      setAlerts(res.data);
      setMeta(res.meta);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load(page);
  }, [page]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api.post('/conservation/records', {
        specimenId,
        kind,
        condition: kind === 'inspection' ? condition : undefined,
        description: description || null,
      });
      setCreateOpen(false);
      setSpecimenId('');
      setDescription('');
      await load(1);
    } catch (err) {
      setError(err);
    }
  };

  return (
    <div className="stack">
      <PageHeader
        title="Conservation &amp; Alerts"
        subtitle="Rule-based conservation alerts, condition inspections, and damage reports"
        actions={
          hasPermission('conservation:manage') && (
            <button className="btn btn-primary" onClick={() => setCreateOpen(true)}>
              <Plus size={15} /> Log Record
            </button>
          )
        }
      />

      <ErrorBanner error={error} onDismiss={() => setError(null)} />

      {loading ? (
        <Spinner />
      ) : alerts.length === 0 ? (
        <EmptyState title="No active conservation alerts" description="All inspected specimens are in good standing." />
      ) : (
        <div className="card">
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Alert Type</th><th>Specimen</th><th>Condition</th><th>Last Inspection</th></tr></thead>
              <tbody>
                {alerts.map((a, idx) => (
                  <tr key={`${a.specimenId}-${idx}`}>
                    <td>
                      <Badge tone="amber">
                        <AlertTriangle size={12} /> {a.type.replace(/_/g, ' ')}
                      </Badge>
                    </td>
                    <td><Link to={`/specimens/${a.specimenId}`} className="mono">{a.accessionCode}</Link></td>
                    <td>{a.condition ? <Badge tone={a.condition === 'critical' || a.condition === 'poor' ? 'red' : 'slate'}>{a.condition}</Badge> : '—'}</td>
                    <td className="mono text-sm muted">{a.lastInspectionDate ?? 'Never'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="card-body" style={{ paddingTop: 6 }}>
            <Pagination page={meta.page} totalPages={meta.totalPages} total={meta.total} onPage={setPage} />
          </div>
        </div>
      )}

      <Modal title="Log Conservation Record" open={createOpen} onClose={() => setCreateOpen(false)}>
        <form className="stack" onSubmit={handleCreate}>
          <label className="field">
            <span className="field-label">Specimen UUID *</span>
            <input className="input mono" required value={specimenId} onChange={(e) => setSpecimenId(e.target.value)} />
          </label>
          <label className="field">
            <span className="field-label">Kind *</span>
            <select className="select" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
              <option value="inspection">Inspection</option>
              <option value="intervention">Intervention</option>
              <option value="damage_report">Damage Report</option>
            </select>
          </label>
          {kind === 'inspection' && (
            <label className="field">
              <span className="field-label">Condition *</span>
              <select className="select" value={condition} onChange={(e) => setCondition(e.target.value)}>
                {PHYSICAL_CONDITIONS.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>
          )}
          <label className="field">
            <span className="field-label">Description {kind === 'damage_report' ? '*' : ''}</span>
            <textarea className="textarea" required={kind === 'damage_report'} value={description} onChange={(e) => setDescription(e.target.value)} />
          </label>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setCreateOpen(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Save Record</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
