import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Plus, QrCode } from 'lucide-react';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { ScanCodeModal } from '../components/ScanCodeModal';
import { Badge, EmptyState, ErrorBanner, Modal, PageHeader, Pagination, Spinner } from '../components/Ui';

interface ObservationRow {
  id: string;
  specimenId: string;
  accessionCode: string;
  category: { code: string; name: string };
  description: string;
  verificationStatus: string;
  observedOn: string | null;
  author: string;
  reviewer: string | null;
}

interface Category {
  code: string;
  name: string;
}

export function ObservationsPage() {
  const { hasPermission } = useAuth();
  const [rows, setRows] = useState<ObservationRow[]>([]);
  const [meta, setMeta] = useState({ page: 1, pageSize: 25, total: 0, totalPages: 1 });
  const [page, setPage] = useState(1);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);
  const [projects, setProjects] = useState<{ id: string; title: string; myMembership: { role: string; status: string } | null }[]>([]);
  const [projectId, setProjectId] = useState('');
  const [specimenId, setSpecimenId] = useState('');
  const [categoryCode, setCategoryCode] = useState('');
  const [description, setDescription] = useState('');

  const load = async (p = page) => {
    setLoading(true);
    setError(null);
    try {
      const [obsRes, catRes] = await Promise.all([
        api.get<{ data: ObservationRow[]; meta: typeof meta }>('/observations', { page: p, pageSize: 25 }),
        api.get<{ data: Category[] }>('/observations/categories'),
      ]);
      setRows(obsRes.data);
      setMeta(obsRes.meta);
      setCategories(catRes.data);
      if (catRes.data[0] && !categoryCode) setCategoryCode(catRes.data[0].code);
      if (hasPermission('observation:create')) {
        const pr = await api.get<{ data: typeof projects }>('/research/projects', { mine: 'true', pageSize: 100 });
        const contrib = pr.data.filter(
          (x) => x.myMembership?.status === 'active' && ['owner', 'lead', 'contributor'].includes(x.myMembership.role),
        );
        setProjects(contrib);
        if (!hasPermission('observation:standalone') && contrib[0] && !projectId) {
          setProjectId(contrib[0].id);
        }
      }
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
      await api.post('/observations', {
        specimenId,
        projectId: projectId || null,
        categoryCode,
        description,
      });
      setCreateOpen(false);
      setSpecimenId('');
      setDescription('');
      await load(1);
    } catch (err) {
      setError(err);
    }
  };

  const verify = async (id: string) => {
    setError(null);
    try {
      await api.post(`/observations/${id}/review`, { decision: 'verified', comment: null });
      await load(page);
    } catch (err) {
      setError(err);
    }
  };

  return (
    <div className="stack">
      <PageHeader
        title="Scientific Observations"
        subtitle="Peer-reviewed botanical observations with append-only revision history"
        actions={
          hasPermission('observation:create') && (
            <button className="btn btn-primary" onClick={() => setCreateOpen(true)}>
              <Plus size={15} /> New Observation
            </button>
          )
        }
      />

      <ErrorBanner error={error} onDismiss={() => setError(null)} />

      {loading ? (
        <Spinner />
      ) : rows.length === 0 ? (
        <EmptyState title="No observations recorded" />
      ) : (
        <div className="card">
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Specimen</th><th>Category</th><th>Author / Date</th><th>Description</th><th>Status</th><th>Actions</th></tr></thead>
              <tbody>
                {rows.map((o) => (
                  <tr key={o.id}>
                    <td><Link to={`/specimens/${o.specimenId}`} className="mono">{o.accessionCode}</Link></td>
                    <td><Badge tone="slate">{o.category.name}</Badge></td>
                    <td>
                      <div>{o.author}</div>
                      <div className="mono text-sm muted">{o.observedOn ?? '—'}</div>
                    </td>
                    <td className="text-sm">{o.description}</td>
                    <td>
                      <Badge tone={o.verificationStatus === 'verified' ? 'green' : o.verificationStatus === 'rejected' ? 'red' : 'amber'}>
                        {o.verificationStatus}
                      </Badge>
                    </td>
                    <td>
                      {o.verificationStatus === 'unverified' && hasPermission('observation:review') && (
                        <button className="btn btn-primary btn-sm" onClick={() => void verify(o.id)}>
                          <Check size={13} /> Verify
                        </button>
                      )}
                    </td>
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

      <Modal title="Record Observation" open={createOpen} onClose={() => setCreateOpen(false)}>
        <form className="stack" onSubmit={handleCreate}>
          <label className="field">
            <span className="field-label">
              Research Project {hasPermission('observation:standalone') ? '(optional)' : '*'}
            </span>
            <select
              className="select"
              required={!hasPermission('observation:standalone')}
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
            >
              {hasPermission('observation:standalone') ? (
                <option value="">Standalone (herbarium-wide)</option>
              ) : (
                <option value="">Select a project you belong to…</option>
              )}
              {projects.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
            </select>
          </label>
          <div className="field">
            <div className="row-between">
              <span className="field-label">Specimen UUID *</span>
              <button type="button" className="btn btn-tonal btn-sm" onClick={() => setScanOpen(true)}>
                <QrCode size={14} /> Scan Specimen
              </button>
            </div>
            <input className="input mono" required value={specimenId} onChange={(e) => setSpecimenId(e.target.value)} />
          </div>
          <label className="field">
            <span className="field-label">Category *</span>
            <select className="select" required value={categoryCode} onChange={(e) => setCategoryCode(e.target.value)}>
              {categories.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
            </select>
          </label>
          <label className="field">
            <span className="field-label">Description (min 5 chars) *</span>
            <textarea className="textarea" required minLength={5} value={description} onChange={(e) => setDescription(e.target.value)} />
          </label>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setCreateOpen(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Save</button>
          </div>
        </form>
      </Modal>

      <ScanCodeModal
        open={scanOpen}
        onClose={() => setScanOpen(false)}
        title="Scan Specimen for Observation"
        onResolved={(res) => setSpecimenId(res.specimenId)}
      />
    </div>
  );
}
