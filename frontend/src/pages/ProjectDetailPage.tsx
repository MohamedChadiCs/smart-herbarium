import React, { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Download, Plus } from 'lucide-react';
import { api, triggerDownload } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { Badge, ErrorBanner, PageHeader, Spinner } from '../components/Ui';

interface ProjectDetail {
  id: string;
  title: string;
  description: string | null;
  objectives: string | null;
  domain: string | null;
  status: string;
  visibility: string;
  version: number;
  myMembership: { role: 'owner' | 'lead' | 'contributor' | 'viewer'; status: string } | null;
  canAdminister: boolean;
}

export function ProjectDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { hasPermission } = useAuth();
  const [tab, setTab] = useState<'overview' | 'members' | 'milestones' | 'notes' | 'publications' | 'specimens'>('overview');
  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [members, setMembers] = useState<{ userId: string; name: string; role: string; status: string; responsibilities: string | null }[]>([]);
  const [milestones, setMilestones] = useState<{ id: string; title: string; dueOn: string | null; completed: boolean }[]>([]);
  const [notes, setNotes] = useState<{ id: string; body: string; author: string; createdAt: string }[]>([]);
  const [pubs, setPubs] = useState<{ id: string; title: string; authors: string; year: number; doi: string | null }[]>([]);
  const [specimens, setSpecimens] = useState<{ specimenId: string; accessionCode: string | null; commonName: string | null; note: string | null; restricted: boolean }[]>([]);

  const [newMilestone, setNewMilestone] = useState('');
  const [newNote, setNewNote] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  const loadProject = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<{ data: ProjectDetail }>(`/research/projects/${id}`);
      setProject(res.data);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void loadProject();
  }, [loadProject]);

  useEffect(() => {
    if (!id) return;
    if (tab === 'members') api.get<{ data: typeof members }>(`/research/projects/${id}/members`).then((r) => setMembers(r.data)).catch(() => {});
    if (tab === 'milestones') api.get<{ data: typeof milestones }>(`/research/projects/${id}/milestones`).then((r) => setMilestones(r.data)).catch(() => {});
    if (tab === 'notes') api.get<{ data: typeof notes }>(`/research/projects/${id}/notes`).then((r) => setNotes(r.data)).catch(() => {});
    if (tab === 'publications') api.get<{ data: typeof pubs }>(`/research/projects/${id}/publications`).then((r) => setPubs(r.data)).catch(() => {});
    if (tab === 'specimens') api.get<{ data: typeof specimens }>(`/research/projects/${id}/specimens`).then((r) => setSpecimens(r.data)).catch(() => {});
  }, [tab, id]);

  const addMilestone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!id || !newMilestone.trim()) return;
    await api.post(`/research/projects/${id}/milestones`, { title: newMilestone.trim() });
    setNewMilestone('');
    const r = await api.get<{ data: typeof milestones }>(`/research/projects/${id}/milestones`);
    setMilestones(r.data);
  };

  const toggleMilestone = async (m: { id: string; completed: boolean }) => {
    if (!id) return;
    await api.patch(`/research/projects/${id}/milestones/${m.id}`, { completed: !m.completed });
    const r = await api.get<{ data: typeof milestones }>(`/research/projects/${id}/milestones`);
    setMilestones(r.data);
  };

  const addNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!id || !newNote.trim()) return;
    await api.post(`/research/projects/${id}/notes`, { body: newNote.trim() });
    setNewNote('');
    const r = await api.get<{ data: typeof notes }>(`/research/projects/${id}/notes`);
    setNotes(r.data);
  };

  if (loading) return <Spinner />;
  if (!project) return <ErrorBanner error={error ?? 'Project not found'} />;

  const isMember = project.myMembership?.status === 'active';
  const isLead = isMember && (project.myMembership?.role === 'owner' || project.myMembership?.role === 'lead');
  const isContributor = isLead || (isMember && project.myMembership?.role === 'contributor');
  const canSeeMembers = isMember || project.canAdminister;

  return (
    <div className="stack">
      <PageHeader
        title={project.title}
        subtitle={project.domain ?? 'Research Project'}
        actions={
          isLead &&
          hasPermission('dataset:export') && (
            <button
              className="btn btn-secondary"
              onClick={() => void triggerDownload(`/research/projects/${project.id}/export.csv`, `project-${project.id}.csv`)}
            >
              <Download size={15} /> Export Dataset CSV
            </button>
          )
        }
      />

      <ErrorBanner error={error} onDismiss={() => setError(null)} />

      <div className="tabs">
        <button className={`tab ${tab === 'overview' ? 'active' : ''}`} onClick={() => setTab('overview')}>Overview</button>
        {canSeeMembers && (
          <button className={`tab ${tab === 'members' ? 'active' : ''}`} onClick={() => setTab('members')}>Members</button>
        )}
        {isMember && (
          <>
            <button className={`tab ${tab === 'milestones' ? 'active' : ''}`} onClick={() => setTab('milestones')}>Milestones</button>
            <button className={`tab ${tab === 'notes' ? 'active' : ''}`} onClick={() => setTab('notes')}>Notes</button>
            <button className={`tab ${tab === 'publications' ? 'active' : ''}`} onClick={() => setTab('publications')}>Publications</button>
            <button className={`tab ${tab === 'specimens' ? 'active' : ''}`} onClick={() => setTab('specimens')}>Specimens</button>
          </>
        )}
      </div>

      {tab === 'overview' && (
        <div className="card">
          <div className="card-body stack">
            <div className="row">
              <Badge tone="green">{project.status}</Badge>
              <Badge tone="slate">{project.visibility}</Badge>
            </div>
            <div><div className="stat-label">Description</div><div>{project.description ?? '—'}</div></div>
            <div><div className="stat-label">Objectives</div><div>{project.objectives ?? '—'}</div></div>
          </div>
        </div>
      )}

      {tab === 'members' && (
        <div className="card">
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Name</th><th>Role</th><th>Responsibilities</th><th>Status</th></tr></thead>
              <tbody>
                {members.map((m) => (
                  <tr key={m.userId}>
                    <td>{m.name}</td>
                    <td><Badge tone="blue">{m.role}</Badge></td>
                    <td className="text-sm muted">{m.responsibilities ?? '—'}</td>
                    <td><Badge tone={m.status === 'active' ? 'green' : 'amber'}>{m.status}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'milestones' && isMember && (
        <div className="stack">
          {isLead && (
            <form className="card card-body row" onSubmit={addMilestone}>
              <input className="input" placeholder="New milestone title…" value={newMilestone} onChange={(e) => setNewMilestone(e.target.value)} />
              <button className="btn btn-primary" type="submit"><Plus size={14} /> Add</button>
            </form>
          )}
          <div className="card card-body stack">
            {milestones.map((m) => (
              <label key={m.id} className="row-between" style={{ cursor: isLead ? 'pointer' : 'default' }}>
                <span className="row">
                  <input type="checkbox" disabled={!isLead} checked={m.completed} onChange={() => void toggleMilestone(m)} />
                  <span style={{ textDecoration: m.completed ? 'line-through' : 'none' }}>{m.title}</span>
                </span>
                <span className="mono text-sm muted">{m.dueOn ?? ''}</span>
              </label>
            ))}
          </div>
        </div>
      )}

      {tab === 'notes' && isMember && (
        <div className="stack">
          {isContributor && (
            <form className="card card-body stack" onSubmit={addNote}>
              <textarea className="textarea" placeholder="Add research note…" value={newNote} onChange={(e) => setNewNote(e.target.value)} />
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button className="btn btn-primary" type="submit">Post Note</button>
              </div>
            </form>
          )}
          {notes.map((n) => (
            <div className="card card-body" key={n.id}>
              <div className="text-sm muted">{n.author} · {new Date(n.createdAt).toLocaleString()}</div>
              <div style={{ marginTop: 6 }}>{n.body}</div>
            </div>
          ))}
        </div>
      )}

      {tab === 'publications' && (
        <div className="card">
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Title</th><th>Authors</th><th>Year</th><th>DOI</th></tr></thead>
              <tbody>
                {pubs.map((p) => (
                  <tr key={p.id}>
                    <td>{p.title}</td>
                    <td>{p.authors}</td>
                    <td className="mono">{p.year}</td>
                    <td className="mono text-sm">{p.doi ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'specimens' && (
        <div className="card">
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Accession</th><th>Common Name</th><th>Note</th></tr></thead>
              <tbody>
                {specimens.map((s) => (
                  <tr key={s.specimenId}>
                    <td>
                      {s.restricted || !s.accessionCode ? (
                        <span className="muted">Restricted specimen</span>
                      ) : (
                        <Link to={`/specimens/${s.specimenId}`} className="mono">{s.accessionCode}</Link>
                      )}
                    </td>
                    <td>{s.commonName ?? '—'}</td>
                    <td className="text-sm muted">{s.note ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
