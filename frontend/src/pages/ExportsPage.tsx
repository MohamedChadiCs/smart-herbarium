import React, { useEffect, useState } from 'react';
import { CheckCircle2, Download } from 'lucide-react';
import { api, triggerDownload } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { ErrorBanner, PageHeader, Spinner } from '../components/Ui';

interface Herbarium {
  id: string;
  name: string;
  code: string;
}

export function ExportsPage() {
  const { user, hasPermission } = useAuth();
  const [herbaria, setHerbaria] = useState<Herbarium[]>([]);
  const [herbariumId, setHerbariumId] = useState('');
  const [scope, setScope] = useState<'public' | 'all'>('public');
  const [validation, setValidation] = useState<{ considered: number; valid: number; skipped: number } | null>(null);
  const [mappingNotes, setMappingNotes] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    Promise.all([
      hasPermission('institution:read')
        ? api.get<{ data: Herbarium[] }>('/herbaria')
        : Promise.resolve({ data: user?.herbaria ?? [] }),
      api.get<{ notes: string[] }>('/exports/darwin-core/mapping'),
    ])
      .then(([h, m]) => {
        setHerbaria(h.data);
        if (h.data[0]) setHerbariumId(h.data[0].id);
        setMappingNotes(m.notes ?? []);
      })
      .catch(setError)
      .finally(() => setLoading(false));
  }, [hasPermission, user]);

  const validate = async () => {
    if (!herbariumId) return;
    setError(null);
    try {
      const res = await api.get<{ data: typeof validation }>('/exports/darwin-core', {
        herbariumId,
        scope,
        format: 'validate',
      });
      setValidation(res.data);
    } catch (err) {
      setError(err);
    }
  };

  if (loading) return <Spinner />;

  return (
    <div className="stack">
      <PageHeader
        title="Darwin Core Export"
        subtitle="Validate and export biodiversity occurrence archives (DwC-A ZIP or CSV)"
      />
      <ErrorBanner error={error} onDismiss={() => setError(null)} />

      <div className="card" style={{ maxWidth: 620 }}>
        <div className="card-body stack">
          <label className="field">
            <span className="field-label">Herbarium *</span>
            <select className="select" value={herbariumId} onChange={(e) => setHerbariumId(e.target.value)}>
              {herbaria.map((h) => <option key={h.id} value={h.id}>{h.name} ({h.code})</option>)}
            </select>
          </label>
          <label className="field">
            <span className="field-label">Scope</span>
            <select className="select" value={scope} onChange={(e) => setScope(e.target.value as 'public' | 'all')}>
              <option value="public">Public (generalised/withheld restricted coordinates)</option>
              <option value="all">All accessible records</option>
            </select>
          </label>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <button className="btn btn-secondary" onClick={() => void validate()}>
              <CheckCircle2 size={15} /> Validate Dataset
            </button>
            <button
              className="btn btn-secondary"
              onClick={() => void triggerDownload('/exports/darwin-core', 'occurrence.csv', { query: { herbariumId, scope, format: 'csv' } })}
            >
              <Download size={15} /> Download CSV
            </button>
            <button
              className="btn btn-primary"
              onClick={() => void triggerDownload('/exports/darwin-core', 'darwin-core-archive.zip', { query: { herbariumId, scope, format: 'archive' } })}
            >
              <Download size={15} /> Download DwC-A ZIP
            </button>
          </div>

          {validation && (
            <div className="alert alert-info">
              Considered: <strong>{validation.considered}</strong> · Valid: <strong>{validation.valid}</strong> · Skipped: <strong>{validation.skipped}</strong>
            </div>
          )}

          {mappingNotes.length > 0 && (
            <ul className="text-sm muted" style={{ margin: 0, paddingLeft: 18 }}>
              {mappingNotes.map((n, i) => <li key={i}>{n}</li>)}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
