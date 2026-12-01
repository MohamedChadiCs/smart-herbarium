import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { QrCode, Search } from 'lucide-react';
import { api } from '../api/client';
import { Badge, ErrorBanner, PageHeader } from '../components/Ui';

interface ScanResult {
  specimenId: string;
  accessionCode: string;
  codeStatus: string;
  recordStatus: string;
}

export function ScanPage() {
  const [value, setValue] = useState('');
  const [result, setResult] = useState<ScanResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const handleScan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!value.trim()) return;
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const res = await api.get<{ data: ScanResult }>('/scan', { value: value.trim() });
      setResult(res.data);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="stack">
      <PageHeader
        title="QR &amp; Barcode Scanner"
        subtitle="Resolve a scanned QR URL, opaque QR token, or Code 128 accession number"
      />

      <ErrorBanner error={error} onDismiss={() => setError(null)} />

      <div className="card" style={{ maxWidth: 640 }}>
        <div className="card-header">
          <h3 className="card-title row">
            <QrCode size={18} /> Enter or Scan Code
          </h3>
        </div>
        <form className="card-body stack" onSubmit={handleScan}>
          <label className="field">
            <span className="field-label">Scanned value (QR URL, 16-char code, or HER-YYYY-NNNNNN)</span>
            <div className="row">
              <input
                className="input mono"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                placeholder="HER-2026-000001 or http://localhost:5173/s/..."
                autoFocus
              />
              <button className="btn btn-primary" type="submit" disabled={loading}>
                <Search size={15} /> {loading ? 'Resolving…' : 'Resolve'}
              </button>
            </div>
          </label>
        </form>
      </div>

      {result && (
        <div className="card" style={{ maxWidth: 640 }}>
          <div className="card-header">
            <h3 className="card-title mono">{result.accessionCode}</h3>
            <Badge tone={result.codeStatus === 'active' ? 'green' : 'amber'}>{result.codeStatus}</Badge>
          </div>
          <div className="card-body row-between">
            <div>
              <div className="stat-label">Record Status</div>
              <Badge tone={result.recordStatus === 'active' ? 'green' : 'slate'}>{result.recordStatus}</Badge>
            </div>
            <Link to={`/specimens/${result.specimenId}`} className="btn btn-primary">
              Open Specimen →
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
