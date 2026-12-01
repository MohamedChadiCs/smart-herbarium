import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { PROJECT_STATUSES } from '@herbarium/shared';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { Badge, EmptyState, ErrorBanner, Modal, PageHeader, Pagination, Spinner } from '../components/Ui';

interface ProjectRow {
  id: string;
  title: string;
  domain: string | null;
  status: string;
  visibility: string;
  owner: string;
  myMembership: { role: string; status: string } | null;
}

export function ProjectsPage() {
  const { hasPermission } = useAuth();
  const [status, setStatus] = useState('');
  const [rows, setRows] = useState<ProjectRow[]>([]);
  const [meta, setMeta] = useState({ page: 1, pageSize: 25, total: 0, totalPages: 1 });
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [domain, setDomain] = useState('');
  const [description, setDescription] = useState('');
  const [visibility, setVisibility] = useState<'private' | 'internal'>('private');

  const load = async (p = page) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<{ data: ProjectRow[]; meta: typeof meta }>('/research/projects', {
        status: status || undefined,
        page: p,
        pageSize: 25,
      });
      setRows(res.data);
      setMeta(res.meta);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load(page);
  }, [status, page]);

  const createProject = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api.post('/research/projects', {
        title,
        domain: domain || null,
        description: description || null,
        visibility,
      });
      setCreateOpen(false);
      setTitle('');
      setDomain('');
      setDescription('');
      await load(1);
    } catch (err) {
      setError(err);
    }
  };

  return (
    <div className="stack">
      <PageHeader
        title="Research Projects"
        subtitle="Collaborative botanical studies, milestones, notes, publications, and observations"
        actions={
          hasPermission('project:create') && (
            <button className="btn btn-primary" onClick={() => setCreateOpen(true)}>
              <Plus size={15} /> New Project
            </button>
          )
        }
      />

      <ErrorBanner error={error} onDismiss={() => setError(null)} />

      <div className="card">
        <div className="card-body row">
          <select className="select" style={{ width: 180 }} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
            <option value="">All statuses</option>
            {PROJECT_STATUSES.map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}
          </select>
        </div>
      </div>

      {loading ? (
        <Spinner />
      ) : rows.length === 0 ? (
        <EmptyState title="No research projects found" />
      ) : (
        <div className="grid grid-3">
          {rows.map((p) => (
            <Link to={`/projects/${p.id}`} key={p.id} style={{ textDecoration: 'none', color: 'inherit' }}>
              <div className="card" style={{ height: '100%' }}>
                <div className="card-body stack">
                  <div className="row-between">
                    <Badge tone={p.status === 'active' ? 'green' : p.status === 'archived' ? 'slate' : 'blue'}>
                      {p.status.replace('_', ' ')}
                    </Badge>
                    <Badge tone="slate">{p.visibility}</Badge>
                  </div>
                  <div style={{ fontWeight: 600, fontSize: 16 }}>{p.title}</div>
                  <div className="text-sm muted">
                    {p.domain ?? 'General Botany'} · Owner: {p.owner}
                  </div>
                  {p.myMembership && (
                    <div>
                      <Badge tone="blue">{p.myMembership.role} ({p.myMembership.status})</Badge>
                    </div>
                  )}
                </div>
              </div>
            </Link>
          ))}
        </div>
      )}

      <Pagination page={meta.page} totalPages={meta.totalPages} total={meta.total} onPage={setPage} />

      <Modal title="Create Research Project" open={createOpen} onClose={() => setCreateOpen(false)}>
        <form className="stack" onSubmit={createProject}>
          <label className="field">
            <span className="field-label">Title (min 5 chars) *</span>
            <input className="input" required minLength={5} value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <label className="field">
            <span className="field-label">Domain</span>
            <input className="input" value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="e.g. Alpine Flora" />
          </label>
          <label className="field">
            <span className="field-label">Visibility</span>
            <select className="select" value={visibility} onChange={(e) => setVisibility(e.target.value as 'private' | 'internal')}>
              <option value="private">Private (members only)</option>
              <option value="internal">Internal (discoverable)</option>
            </select>
          </label>
          <label className="field">
            <span className="field-label">Description</span>
            <textarea className="textarea" value={description} onChange={(e) => setDescription(e.target.value)} />
          </label>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setCreateOpen(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Create</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
