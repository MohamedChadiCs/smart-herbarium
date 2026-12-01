import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { QrCode } from 'lucide-react';
import { ScanCodePanel, type ScannedSpecimen } from '../components/ScanCodeModal';
import { Badge, PageHeader } from '../components/Ui';

export function ScanPage() {
  const [result, setResult] = useState<ScannedSpecimen | null>(null);

  return (
    <div className="stack">
      <PageHeader
        title="QR &amp; Barcode Scanner"
        subtitle="Scan with your camera, upload a label photo, or enter a QR URL / Code 128 accession number"
      />

      <div className="card" style={{ maxWidth: 680 }}>
        <div className="card-header">
          <h3 className="card-title row">
            <QrCode size={18} /> Scan or Resolve Code
          </h3>
        </div>
        <div className="card-body">
          <ScanCodePanel onResolved={(res) => setResult(res)} />
        </div>
      </div>

      {result && (
        <div className="card" style={{ maxWidth: 680 }}>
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
