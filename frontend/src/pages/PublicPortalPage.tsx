import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, Leaf, Lock, QrCode, Search, ShieldCheck } from 'lucide-react';
import { Badge } from '../components/Ui';

function extractQrCode(raw: string): string {
  return raw.trim().replace(/^https?:\/\/[^/]+\/s\//i, '').replace(/\/$/, '').toLowerCase();
}

export function PublicPortalPage() {
  const navigate = useNavigate();
  const [input, setInput] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);

  const handleLookup = (e: React.FormEvent) => {
    e.preventDefault();
    const code = extractQrCode(input);
    if (!/^[a-z2-7]{16}$/.test(code)) {
      setValidationError(
        'Enter a valid 16-character specimen QR code (letters a–z and digits 2–7) or paste its full /s/<code> URL.',
      );
      return;
    }
    setValidationError(null);
    navigate(`/s/${encodeURIComponent(code)}`);
  };

  return (
    <div
      style={{
        minHeight: '100vh',
        background: 'radial-gradient(circle at top left, #d8f3dc 0%, #f6f5f0 48%, #ebe8de 100%)',
        padding: '28px 16px',
      }}
    >
      <div style={{ maxWidth: 820, margin: '0 auto' }} className="stack">
        <div className="row-between">
          <div className="row">
            <div className="sidebar-brand-icon" style={{ width: 40, height: 40 }}>
              <Leaf size={20} />
            </div>
            <div>
              <div style={{ fontWeight: 700, fontSize: 17 }}>Smart Herbarium</div>
              <div className="text-sm muted">Public Visitor Portal</div>
            </div>
          </div>
          <div className="row">
            <Badge tone="green">Public Access</Badge>
            <Link to="/login" className="btn btn-primary btn-sm">
              Staff Sign In <ArrowRight size={14} />
            </Link>
          </div>
        </div>

        <div className="card" style={{ boxShadow: 'var(--shadow-md)' }}>
          <div className="card-header">
            <h1 className="card-title row" style={{ fontSize: 18 }}>
              <QrCode size={19} /> Open a Public Specimen Sheet
            </h1>
          </div>
          <form className="card-body stack" onSubmit={handleLookup}>
            <p className="text-sm muted" style={{ margin: 0 }}>
              Public visitors can inspect published, active herbarium specimens using the opaque 16-character QR code
              printed on a specimen sheet label (or by scanning its QR link).
            </p>

            {validationError && <div className="alert alert-warn">{validationError}</div>}

            <label className="field">
              <span className="field-label">Specimen QR Code or QR URL</span>
              <div className="row">
                <input
                  className="input mono"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder="e.g. abcdefghij234567 or http://localhost:5173/s/abcdefghij234567"
                  autoFocus
                />
                <button type="submit" className="btn btn-primary">
                  <Search size={15} /> View Sheet
                </button>
              </div>
            </label>
          </form>
        </div>

        <div className="grid grid-2">
          <div className="card">
            <div className="card-header">
              <h2 className="card-title row"><ShieldCheck size={16} /> What Public Visitors Can See</h2>
            </div>
            <div className="card-body">
              <ul className="text-sm" style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 6 }}>
                <li>Accession code and holding herbarium</li>
                <li>Verified taxonomic identification, family, genus, and common name</li>
                <li>Collection year, region, and public specimen photographs</li>
                <li>Coordinates rounded to <span className="mono">0.1°</span> (~11 km) unless restricted</li>
              </ul>
            </div>
          </div>

          <div className="card">
            <div className="card-header">
              <h2 className="card-title row"><Lock size={16} /> Protected Collection Data</h2>
            </div>
            <div className="card-body">
              <ul className="text-sm muted" style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 6 }}>
                <li>Private, institutional, or archived specimens cannot be accessed</li>
                <li>Sensitive or endangered locality coordinates are withheld</li>
                <li>Collector names, storage locations, loans, and research projects require staff sign-in</li>
              </ul>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
