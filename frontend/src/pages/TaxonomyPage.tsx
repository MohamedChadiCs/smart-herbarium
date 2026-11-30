import React, { useEffect, useState } from 'react';
import { Globe, Plus, Search } from 'lucide-react';
import { TAXONOMIC_RANK_CODES, type TaxonomicRankCode } from '@herbarium/shared';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { Badge, EmptyState, ErrorBanner, Modal, PageHeader, Pagination, Spinner } from '../components/Ui';

interface TaxonRow {
  id: string;
  scientificName: string;
  authorship: string | null;
  rank: string;
  status: 'accepted' | 'synonym';
  parentName?: string | null;
}

export function TaxonomyPage() {
  const { hasPermission } = useAuth();
  const [q, setQ] = useState('');
  const [rank, setRank] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);

  const [rows, setRows] = useState<TaxonRow[]>([]);
  const [meta, setMeta] = useState({ page: 1, pageSize: 25, total: 0, totalPages: 1 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [newRank, setNewRank] = useState<TaxonomicRankCode>('species');
  const [newName, setNewName] = useState('');
  const [newAuthorship, setNewAuthorship] = useState('');

  const [gbifOpen, setGbifOpen] = useState(false);
  const [gbifQuery, setGbifQuery] = useState('');
  const [gbifResult, setGbifResult] = useState<Record<string, unknown> | null>(null);

  const load = async (p = page) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<{ data: TaxonRow[]; meta: typeof meta }>('/taxa', {
        q: q.trim() || undefined,
        rank: rank || undefined,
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
  }, [q, rank, status, page]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api.post('/taxa', {
        rank: newRank,
        scientificName: newName,
        authorship: newAuthorship || null,
        status: 'accepted',
      });
      setCreateOpen(false);
      setNewName('');
      setNewAuthorship('');
      await load(1);
    } catch (err) {
      setError(err);
    }
  };

  const runGbifLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const res = await api.get<{ data: Record<string, unknown> }>('/taxa/external/gbif/match', {
        name: gbifQuery,
        checklist: 'col',
      });
      setGbifResult(res.data);
    } catch (err) {
      setError(err);
    }
  };

  return (
    <div className="stack">
      <PageHeader
        title="Taxonomy"
        subtitle="Hierarchical botanical nomenclature, synonyms, and GBIF Backbone matching"
        actions={
          hasPermission('taxon:manage') && (
            <>
              <button className="btn btn-secondary" onClick={() => setGbifOpen(true)}>
                <Globe size={15} /> GBIF Lookup
              </button>
              <button className="btn btn-primary" onClick={() => setCreateOpen(true)}>
                <Plus size={15} /> New Taxon
              </button>
            </>
          )
        }
      />

      <ErrorBanner error={error} onDismiss={() => setError(null)} />

      <div className="card">
        <div className="card-body grid grid-3">
          <label className="field">
            <span className="field-label">Search Scientific Name</span>
            <div className="row" style={{ position: 'relative' }}>
              <Search size={14} className="muted" style={{ position: 'absolute', left: 10 }} />
              <input
                className="input"
                style={{ paddingLeft: 30 }}
                value={q}
                onChange={(e) => {
                  setQ(e.target.value);
                  setPage(1);
                }}
                placeholder="e.g. Quercus, Rosaceae…"
              />
            </div>
          </label>
          <label className="field">
            <span className="field-label">Rank</span>
            <select className="select" value={rank} onChange={(e) => { setRank(e.target.value); setPage(1); }}>
              <option value="">All ranks</option>
              {TAXONOMIC_RANK_CODES.map((r) => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field-label">Status</span>
            <select className="select" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
              <option value="">All statuses</option>
              <option value="accepted">Accepted</option>
              <option value="synonym">Synonym</option>
            </select>
          </label>
        </div>
      </div>

      {loading ? (
        <Spinner />
      ) : rows.length === 0 ? (
        <EmptyState title="No taxa found" />
      ) : (
        <div className="card">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr><th>Scientific Name</th><th>Authorship</th><th>Rank</th><th>Status</th></tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="serif italic" style={{ fontSize: 15 }}>{r.scientificName}</td>
                    <td>{r.authorship ?? '—'}</td>
                    <td><Badge tone="slate">{r.rank}</Badge></td>
                    <td><Badge tone={r.status === 'accepted' ? 'green' : 'amber'}>{r.status}</Badge></td>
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

      <Modal title="New Taxon" open={createOpen} onClose={() => setCreateOpen(false)}>
        <form className="stack" onSubmit={handleCreate}>
          <label className="field">
            <span className="field-label">Rank</span>
            <select className="select" value={newRank} onChange={(e) => setNewRank(e.target.value as TaxonomicRankCode)}>
              {TAXONOMIC_RANK_CODES.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </label>
          <label className="field">
            <span className="field-label">Scientific Name *</span>
            <input className="input" required value={newName} onChange={(e) => setNewName(e.target.value)} />
          </label>
          <label className="field">
            <span className="field-label">Authorship</span>
            <input className="input" value={newAuthorship} onChange={(e) => setNewAuthorship(e.target.value)} />
          </label>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setCreateOpen(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Create Taxon</button>
          </div>
        </form>
      </Modal>

      <Modal title="GBIF Species Match (Read-only)" open={gbifOpen} onClose={() => setGbifOpen(false)}>
        <form className="stack" onSubmit={runGbifLookup}>
          <div className="row">
            <input
              className="input"
              required
              minLength={3}
              value={gbifQuery}
              onChange={(e) => setGbifQuery(e.target.value)}
              placeholder="Enter scientific name…"
            />
            <button type="submit" className="btn btn-primary">Match</button>
          </div>
          {gbifResult && (
            <pre className="mono text-sm" style={{ background: 'var(--bg-page)', padding: 12, borderRadius: 8, overflowX: 'auto' }}>
              {JSON.stringify(gbifResult, null, 2)}
            </pre>
          )}
        </form>
      </Modal>
    </div>
  );
}
