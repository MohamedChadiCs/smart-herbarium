import React, { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { api, triggerDownload } from '../api/client';
import { ErrorBanner, PageHeader, Spinner } from '../components/Ui';

interface Herbarium {
  id: string;
  name: string;
  code: string;
}

export function ReportsPage() {
  const [types, setTypes] = useState<string[]>([]);
  const [herbaria, setHerbaria] = useState<Herbarium[]>([]);
  const [herbariumId, setHerbariumId] = useState('');
  const [type, setType] = useState('');
  const [format, setFormat] = useState<'csv' | 'pdf'>('pdf');
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    Promise.all([
      api.get<{ data: string[] }>('/reports/types'),
      api.get<{ data: Herbarium[] }>('/herbaria'),
    ])
      .then(([t, h]) => {
        setTypes(t.data);
        if (t.data[0]) setType(t.data[0]);
        setHerbaria(h.data);
        if (h.data[0]) setHerbariumId(h.data[0].id);
      })
      .catch(setError)
      .finally(() => setLoading(false));
  }, []);

  const generate = async (e: React.FormEvent) => {
    e.preventDefault();
    setGenerating(true);
    setError(null);
    try {
      await triggerDownload('/reports', `report-${type}.${format}`, {
        method: 'POST',
        body: { type, format, herbariumId },
      });
    } catch (err) {
      setError(err);
    } finally {
      setGenerating(false);
    }
  };

  if (loading) return <Spinner />;

  return (
    <div className="stack">
      <PageHeader title="Reports" subtitle="Generate audited CSV and PDF administrative and collection reports" />
      <ErrorBanner error={error} onDismiss={() => setError(null)} />

      <div className="card" style={{ maxWidth: 560 }}>
        <form className="card-body stack" onSubmit={generate}>
          <label className="field">
            <span className="field-label">Herbarium *</span>
            <select className="select" required value={herbariumId} onChange={(e) => setHerbariumId(e.target.value)}>
              {herbaria.map((h) => <option key={h.id} value={h.id}>{h.name} ({h.code})</option>)}
            </select>
          </label>
          <label className="field">
            <span className="field-label">Report Type *</span>
            <select className="select" required value={type} onChange={(e) => setType(e.target.value)}>
              {types.map((t) => <option key={t} value={t}>{t.replace(/_/g, ' ')}</option>)}
            </select>
          </label>
          <label className="field">
            <span className="field-label">Format</span>
            <select className="select" value={format} onChange={(e) => setFormat(e.target.value as 'csv' | 'pdf')}>
              <option value="pdf">PDF</option>
              <option value="csv">CSV</option>
            </select>
          </label>
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button className="btn btn-primary" type="submit" disabled={generating}>
              <Download size={15} /> {generating ? 'Generating…' : 'Generate Report'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
