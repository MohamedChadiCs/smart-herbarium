import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Leaf, MapPin } from 'lucide-react';
import { api } from '../api/client';
import { Badge, ErrorBanner, Spinner } from '../components/Ui';

interface PublicSpecimen {
  accessionCode: string;
  herbarium: string;
  scientificName: string | null;
  family: string | null;
  genus: string | null;
  commonName: string | null;
  identificationStatus: 'verified' | 'unverified';
  collection: {
    year: number | null;
    region: string | null;
    coordinates: { latitude: number; longitude: number; precision: 'exact' | 'generalised' } | null;
  } | null;
  photos: { role: string; url: string }[];
}

export function PublicSpecimenPage() {
  const { code } = useParams<{ code: string }>();
  const [data, setData] = useState<PublicSpecimen | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    if (!code) return;
    setLoading(true);
    api
      .get<{ data: PublicSpecimen }>(`/public/specimens/${encodeURIComponent(code)}`, undefined, false)
      .then((res) => setData(res.data))
      .catch((err) => setError(err))
      .finally(() => setLoading(false));
  }, [code]);

  return (
    <div style={{ minHeight: '100vh', background: 'var(--bg-page)', padding: '28px 16px' }}>
      <div style={{ maxWidth: 820, margin: '0 auto' }} className="stack">
        <div className="row-between">
          <div className="row">
            <div className="sidebar-brand-icon">
              <Leaf size={18} />
            </div>
            <div>
              <div style={{ fontWeight: 700, fontSize: 16 }}>Smart Herbarium</div>
              <div className="text-sm muted">Public Specimen Sheet</div>
            </div>
          </div>
          <div className="row">
            <Link to="/public" className="btn btn-ghost btn-sm">
              Public Lookup
            </Link>
            <Link to="/login" className="btn btn-secondary btn-sm">
              Staff Sign In
            </Link>
          </div>
        </div>

        {loading && <Spinner label="Resolving specimen code…" />}
        <ErrorBanner error={error} />

        {data && (
          <div className="card">
            <div className="card-header">
              <div>
                <div className="mono text-sm muted">{data.accessionCode}</div>
                <h1 className="serif italic" style={{ margin: '2px 0 0', fontSize: 24 }}>
                  {data.scientificName ?? 'Unidentified specimen'}
                </h1>
              </div>
              <Badge tone={data.identificationStatus === 'verified' ? 'green' : 'amber'}>
                {data.identificationStatus}
              </Badge>
            </div>
            <div className="card-body stack">
              <div className="grid grid-2">
                <div className="stack">
                  <div>
                    <div className="stat-label">Herbarium</div>
                    <div>{data.herbarium}</div>
                  </div>
                  <div>
                    <div className="stat-label">Family / Genus</div>
                    <div>
                      {data.family ?? '—'} {data.genus ? `/ ${data.genus}` : ''}
                    </div>
                  </div>
                  {data.commonName && (
                    <div>
                      <div className="stat-label">Common Name</div>
                      <div>{data.commonName}</div>
                    </div>
                  )}
                </div>

                <div className="stack">
                  <div>
                    <div className="stat-label">Collection Year</div>
                    <div>{data.collection?.year ?? '—'}</div>
                  </div>
                  <div>
                    <div className="stat-label">Region</div>
                    <div>{data.collection?.region ?? '—'}</div>
                  </div>
                  <div>
                    <div className="stat-label">Coordinates</div>
                    {data.collection?.coordinates ? (
                      <div className="row mono text-sm">
                        <MapPin size={14} />
                        {data.collection.coordinates.latitude}, {data.collection.coordinates.longitude}
                        <Badge tone="slate">{data.collection.coordinates.precision}</Badge>
                      </div>
                    ) : (
                      <span className="muted text-sm">Withheld or unavailable</span>
                    )}
                  </div>
                </div>
              </div>

              {data.photos.length > 0 && (
                <div>
                  <div className="stat-label" style={{ marginBottom: 8 }}>Specimen Photographs</div>
                  <div className="grid grid-2">
                    {data.photos.map((p, idx) => (
                      <img
                        key={idx}
                        src={p.url}
                        alt={`Specimen ${data.accessionCode}`}
                        style={{
                          width: '100%',
                          maxHeight: 360,
                          objectFit: 'cover',
                          borderRadius: 8,
                          border: '1px solid var(--border)',
                        }}
                      />
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
