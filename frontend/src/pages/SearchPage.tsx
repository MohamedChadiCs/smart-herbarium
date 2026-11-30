import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Download, Play, Plus, Save, Trash2 } from 'lucide-react';
import { SEARCH_FIELDS, type ConditionNode, type GroupNode, type SearchField } from '@herbarium/shared';
import { api, triggerDownload } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { Badge, EmptyState, ErrorBanner, Modal, PageHeader, Pagination, Spinner } from '../components/Ui';

interface SavedSearch {
  id: string;
  name: string;
  shared: boolean;
  query: GroupNode;
}

interface SearchHit {
  id: string;
  accessionCode: string;
  scientificName: string | null;
  family: string | null;
  region: string | null;
  collectionDate: string | null;
  availability: string;
}

const FIELD_KEYS = Object.keys(SEARCH_FIELDS) as SearchField[];

function defaultValueFor(field: SearchField, op: string): unknown {
  const spec = SEARCH_FIELDS[field] as { kind: string; values?: readonly string[] };
  if (op === 'between') return spec.kind === 'int' ? [2000, 2026] : ['2020-01-01', '2026-12-31'];
  if (op === 'in') return spec.values ? [spec.values[0]] : [''];
  if (spec.kind === 'bool') return true;
  if (spec.kind === 'int') return 2024;
  if (spec.kind === 'enum' && spec.values) return spec.values[0];
  return '';
}

export function SearchPage() {
  const { hasPermission } = useAuth();
  const [groupOp, setGroupOp] = useState<'and' | 'or'>('and');
  const [conditions, setConditions] = useState<ConditionNode[]>([
    { type: 'condition', field: 'scientificName', operator: 'contains', value: '' },
  ]);

  const [results, setResults] = useState<SearchHit[]>([]);
  const [meta, setMeta] = useState({ page: 1, pageSize: 25, total: 0, totalPages: 1 });
  const [saved, setSaved] = useState<SavedSearch[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const [saveOpen, setSaveOpen] = useState(false);
  const [saveName, setSaveName] = useState('');
  const [saveShared, setSaveShared] = useState(false);

  const loadSaved = () => {
    api.get<{ data: SavedSearch[] }>('/search/saved').then((r) => setSaved(r.data)).catch(() => {});
  };

  useEffect(() => {
    loadSaved();
  }, []);

  const buildQuery = (): GroupNode => ({
    type: 'group',
    op: groupOp,
    children: conditions,
  });

  const runSearch = async (page = 1) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.post<{ data: SearchHit[]; meta: typeof meta }>('/search/run', {
        query: buildQuery(),
        page,
        pageSize: 25,
        sort: 'accession',
        order: 'asc',
      });
      setResults(res.data);
      setMeta(res.meta);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  };

  const addCondition = () => {
    setConditions((prev) => [...prev, { type: 'condition', field: 'region', operator: 'contains', value: '' }]);
  };

  const updateCondition = (idx: number, patch: Partial<ConditionNode>) => {
    setConditions((prev) =>
      prev.map((c, i) => {
        if (i !== idx) return c;
        const nextField = patch.field ?? c.field;
        const spec = SEARCH_FIELDS[nextField];
        const nextOp = patch.operator ?? (patch.field ? spec.operators[0] : c.operator);
        const nextVal =
          patch.value !== undefined
            ? patch.value
            : patch.field || patch.operator
              ? defaultValueFor(nextField, nextOp)
              : c.value;
        return { type: 'condition', field: nextField, operator: nextOp, value: nextVal };
      }),
    );
  };

  const removeCondition = (idx: number) => {
    setConditions((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api.post('/search/saved', { name: saveName, shared: saveShared, query: buildQuery() });
      setSaveOpen(false);
      setSaveName('');
      loadSaved();
    } catch (err) {
      setError(err);
    }
  };

  const runSaved = async (s: SavedSearch) => {
    setGroupOp(s.query.op);
    const flat = s.query.children.filter((c): c is ConditionNode => c.type === 'condition');
    if (flat.length > 0) setConditions(flat);
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<{ data: SearchHit[]; meta: typeof meta }>(`/search/saved/${s.id}/run`);
      setResults(res.data);
      setMeta(res.meta);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  };

  const deleteSaved = async (id: string) => {
    await api.del(`/search/saved/${id}`);
    loadSaved();
  };

  return (
    <div className="stack">
      <PageHeader
        title="Advanced Query Builder"
        subtitle="Build structured AND/OR queries over the whitelisted specimen catalogue"
        actions={
          <>
            <button className="btn btn-secondary" onClick={() => setSaveOpen(true)}>
              <Save size={15} /> Save Query
            </button>
            {hasPermission('specimen:export') && (
              <button
                className="btn btn-secondary"
                onClick={() =>
                  void triggerDownload('/search/export.csv', 'search-results.csv', {
                    method: 'POST',
                    body: { query: buildQuery() },
                  })
                }
              >
                <Download size={15} /> Export CSV
              </button>
            )}
            <button className="btn btn-primary" onClick={() => void runSearch(1)}>
              <Play size={15} /> Run Query
            </button>
          </>
        }
      />

      <ErrorBanner error={error} onDismiss={() => setError(null)} />

      <div className="grid grid-3" style={{ alignItems: 'start' }}>
        <div className="card" style={{ gridColumn: 'span 2' }}>
          <div className="card-header">
            <div className="row">
              <span className="card-title">Match</span>
              <select className="select" style={{ width: 110 }} value={groupOp} onChange={(e) => setGroupOp(e.target.value as 'and' | 'or')}>
                <option value="and">ALL (AND)</option>
                <option value="or">ANY (OR)</option>
              </select>
            </div>
            <button className="btn btn-secondary btn-sm" onClick={addCondition}>
              <Plus size={14} /> Add Condition
            </button>
          </div>
          <div className="card-body stack">
            {conditions.map((c, idx) => {
              const spec = SEARCH_FIELDS[c.field] as { kind: string; operators: readonly string[]; values?: readonly string[] };
              return (
                <div className="row" key={idx} style={{ flexWrap: 'wrap' }}>
                  <select
                    className="select"
                    style={{ width: 185 }}
                    value={c.field}
                    onChange={(e) => updateCondition(idx, { field: e.target.value as SearchField })}
                  >
                    {FIELD_KEYS.map((f) => (
                      <option key={f} value={f}>{f}</option>
                    ))}
                  </select>

                  <select
                    className="select"
                    style={{ width: 120 }}
                    value={c.operator}
                    onChange={(e) => updateCondition(idx, { operator: e.target.value as ConditionNode['operator'] })}
                  >
                    {spec.operators.map((op) => (
                      <option key={op} value={op}>{op}</option>
                    ))}
                  </select>

                  {spec.kind === 'bool' ? (
                    <select
                      className="select"
                      style={{ flex: 1, minWidth: 140 }}
                      value={String(c.value)}
                      onChange={(e) => updateCondition(idx, { value: e.target.value === 'true' })}
                    >
                      <option value="true">true</option>
                      <option value="false">false</option>
                    </select>
                  ) : spec.kind === 'enum' && spec.values && c.operator !== 'in' ? (
                    <select
                      className="select"
                      style={{ flex: 1, minWidth: 160 }}
                      value={String(c.value ?? '')}
                      onChange={(e) => updateCondition(idx, { value: e.target.value })}
                    >
                      {spec.values.map((v) => (
                        <option key={v} value={v}>{v}</option>
                      ))}
                    </select>
                  ) : (
                    <input
                      className="input"
                      style={{ flex: 1, minWidth: 180 }}
                      value={Array.isArray(c.value) ? c.value.join(',') : String(c.value ?? '')}
                      onChange={(e) => {
                        const raw = e.target.value;
                        if (c.operator === 'in') {
                          updateCondition(idx, { value: raw.split(',').map((s) => s.trim()).filter(Boolean) });
                        } else if (c.operator === 'between') {
                          const parts = raw.split(',').map((s) => s.trim());
                          updateCondition(idx, {
                            value: spec.kind === 'int' ? parts.map(Number) : parts,
                          });
                        } else if (spec.kind === 'int') {
                          updateCondition(idx, { value: Number(raw) });
                        } else {
                          updateCondition(idx, { value: raw });
                        }
                      }}
                      placeholder={c.operator === 'between' || c.operator === 'in' ? 'comma-separated' : 'value…'}
                    />
                  )}

                  <button className="btn btn-ghost btn-sm" onClick={() => removeCondition(idx)} aria-label="Remove">
                    <Trash2 size={14} />
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        <div className="card">
          <div className="card-header"><h3 className="card-title">Saved Searches</h3></div>
          <div className="card-body stack">
            {saved.length === 0 ? (
              <span className="muted text-sm">No saved queries yet.</span>
            ) : (
              saved.map((s) => (
                <div className="row-between" key={s.id}>
                  <button className="btn btn-ghost btn-sm" style={{ justifyContent: 'flex-start', flex: 1 }} onClick={() => void runSaved(s)}>
                    {s.name} {s.shared && <Badge tone="blue">shared</Badge>}
                  </button>
                  <button className="btn btn-ghost btn-sm" onClick={() => void deleteSaved(s.id)}>
                    <Trash2 size={13} />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {loading ? (
        <Spinner />
      ) : results.length === 0 ? (
        <EmptyState title="No results" description="Run a query above to view matching specimens." />
      ) : (
        <div className="card">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr><th>Accession</th><th>Scientific Name</th><th>Family</th><th>Region</th><th>Date</th><th>Availability</th></tr>
              </thead>
              <tbody>
                {results.map((r) => (
                  <tr key={r.id}>
                    <td><Link to={`/specimens/${r.id}`} className="mono" style={{ fontWeight: 600 }}>{r.accessionCode}</Link></td>
                    <td className="serif italic">{r.scientificName ?? 'Unidentified'}</td>
                    <td>{r.family ?? '—'}</td>
                    <td>{r.region ?? '—'}</td>
                    <td className="mono text-sm">{r.collectionDate ?? '—'}</td>
                    <td><Badge tone={r.availability === 'in_collection' ? 'green' : 'amber'}>{r.availability}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="card-body" style={{ paddingTop: 6 }}>
            <Pagination page={meta.page} totalPages={meta.totalPages} total={meta.total} onPage={(p) => void runSearch(p)} />
          </div>
        </div>
      )}

      <Modal title="Save Search" open={saveOpen} onClose={() => setSaveOpen(false)}>
        <form className="stack" onSubmit={handleSave}>
          <label className="field">
            <span className="field-label">Query Name *</span>
            <input className="input" required minLength={2} value={saveName} onChange={(e) => setSaveName(e.target.value)} />
          </label>
          <label className="row" style={{ cursor: 'pointer' }}>
            <input type="checkbox" checked={saveShared} onChange={(e) => setSaveShared(e.target.checked)} />
            <span>Share with team (always runs with runner&apos;s own permissions)</span>
          </label>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setSaveOpen(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Save</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
