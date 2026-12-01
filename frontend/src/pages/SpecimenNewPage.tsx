import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, Save } from 'lucide-react';
import { PHYSICAL_CONDITIONS } from '@herbarium/shared';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { ErrorBanner, PageHeader } from '../components/Ui';

interface Herbarium {
  id: string;
  name: string;
  code: string;
}

interface Taxon {
  id: string;
  scientificName: string;
  rank: string;
}

export function SpecimenNewPage() {
  const navigate = useNavigate();
  const { user, hasPermission } = useAuth();
  const [herbaria, setHerbaria] = useState<Herbarium[]>([]);
  const [taxa, setTaxa] = useState<Taxon[]>([]);

  const [herbariumId, setHerbariumId] = useState('');
  const [fieldNumber, setFieldNumber] = useState('');
  const [commonName, setCommonName] = useState('');
  const [description, setDescription] = useState('');
  const [physicalCondition, setPhysicalCondition] = useState('');
  const [preservationMethod, setPreservationMethod] = useState('');
  const [initialTaxonId, setInitialTaxonId] = useState('');

  const [eventDate, setEventDate] = useState('');
  const [locality, setLocality] = useState('');
  const [region, setRegion] = useState('');
  const [habitat, setHabitat] = useState('');
  const [latitude, setLatitude] = useState('');
  const [longitude, setLongitude] = useState('');
  const [collectorsText, setCollectorsText] = useState('');

  const [dupes, setDupes] = useState<{ id: string; accessionCode: string; reasons?: string[] }[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    if (hasPermission('institution:read')) {
      api.get<{ data: Herbarium[] }>('/herbaria').then((r) => {
        setHerbaria(r.data);
        if (r.data[0]) setHerbariumId(r.data[0].id);
      }).catch(() => {});
    } else if (user?.herbaria?.length) {
      setHerbaria(user.herbaria);
      setHerbariumId(user.herbaria[0]!.id);
    }
    api.get<{ data: Taxon[] }>('/taxa', { pageSize: 100, status: 'accepted' }).then((r) => setTaxa(r.data)).catch(() => {});
  }, [hasPermission, user]);

  const buildPayload = () => {
    const collectors = collectorsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const hasCollection =
      eventDate || locality || region || habitat || latitude || longitude || collectors.length > 0;

    return {
      herbariumId,
      fieldNumber: fieldNumber || null,
      commonName: commonName || null,
      description: description || null,
      physicalCondition: physicalCondition || null,
      preservationMethod: preservationMethod || null,
      ...(initialTaxonId ? { initialTaxonId } : {}),
      ...(hasCollection
        ? {
            collection: {
              eventDate: eventDate || null,
              locality: locality || null,
              region: region || null,
              habitat: habitat || null,
              latitude: latitude ? Number(latitude) : null,
              longitude: longitude ? Number(longitude) : null,
              ...(collectors.length > 0 ? { collectors } : {}),
            },
          }
        : {}),
    };
  };

  const checkDuplicates = async () => {
    if (!herbariumId) return;
    setError(null);
    try {
      const p = buildPayload();
      const res = await api.post<{ data: { candidates?: typeof dupes } | typeof dupes }>(
        '/specimens/duplicate-check',
        {
          herbariumId: p.herbariumId,
          fieldNumber: p.fieldNumber,
          initialTaxonId: p.initialTaxonId,
          collection: p.collection,
        },
      );
      const list = Array.isArray(res.data) ? res.data : res.data?.candidates ?? [];
      setDupes(list);
    } catch (err) {
      setError(err);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await api.post<{ data: { id: string } }>('/specimens', buildPayload());
      navigate(`/specimens/${res.data.id}`);
    } catch (err) {
      setError(err);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="stack">
      <PageHeader
        title="Register New Specimen"
        subtitle="Accession numbers (HER-YYYY-NNNNNN) are assigned automatically by the server"
      />

      <ErrorBanner error={error} onDismiss={() => setError(null)} />

      {dupes.length > 0 && (
        <div className="alert alert-warn">
          <AlertTriangle size={18} />
          <div>
            <strong>Possible duplicate specimens detected:</strong>{' '}
            {dupes.map((d) => d.accessionCode).join(', ')}
          </div>
        </div>
      )}

      <form className="stack" onSubmit={handleSubmit}>
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">1. Specimen &amp; Taxon Proposal</h3>
          </div>
          <div className="card-body grid grid-2">
            <label className="field">
              <span className="field-label">Herbarium *</span>
              <select className="select" required value={herbariumId} onChange={(e) => setHerbariumId(e.target.value)}>
                <option value="">Select herbarium…</option>
                {herbaria.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.name} ({h.code})
                  </option>
                ))}
              </select>
            </label>

            <label className="field">
              <span className="field-label">Initial Taxon (stored as proposal)</span>
              <select className="select" value={initialTaxonId} onChange={(e) => setInitialTaxonId(e.target.value)}>
                <option value="">Leave unidentified</option>
                {taxa.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.scientificName} ({t.rank})
                  </option>
                ))}
              </select>
            </label>

            <label className="field">
              <span className="field-label">Field Number</span>
              <input className="input" value={fieldNumber} onChange={(e) => setFieldNumber(e.target.value)} />
            </label>

            <label className="field">
              <span className="field-label">Common Name</span>
              <input className="input" value={commonName} onChange={(e) => setCommonName(e.target.value)} />
            </label>

            <label className="field">
              <span className="field-label">Physical Condition</span>
              <select className="select" value={physicalCondition} onChange={(e) => setPhysicalCondition(e.target.value)}>
                <option value="">Not recorded</option>
                {PHYSICAL_CONDITIONS.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>

            <label className="field">
              <span className="field-label">Preservation Method</span>
              <input
                className="input"
                value={preservationMethod}
                onChange={(e) => setPreservationMethod(e.target.value)}
                placeholder="e.g. Pressed and dried"
              />
            </label>

            <label className="field" style={{ gridColumn: '1 / -1' }}>
              <span className="field-label">Description</span>
              <textarea className="textarea" value={description} onChange={(e) => setDescription(e.target.value)} />
            </label>
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <h3 className="card-title">2. Collection Event</h3>
          </div>
          <div className="card-body grid grid-3">
            <label className="field">
              <span className="field-label">Collection Date (YYYY-MM-DD)</span>
              <input className="input" type="date" value={eventDate} onChange={(e) => setEventDate(e.target.value)} />
            </label>
            <label className="field">
              <span className="field-label">Region</span>
              <input className="input" value={region} onChange={(e) => setRegion(e.target.value)} />
            </label>
            <label className="field">
              <span className="field-label">Locality</span>
              <input className="input" value={locality} onChange={(e) => setLocality(e.target.value)} />
            </label>
            <label className="field">
              <span className="field-label">Latitude</span>
              <input className="input mono" type="number" step="any" value={latitude} onChange={(e) => setLatitude(e.target.value)} />
            </label>
            <label className="field">
              <span className="field-label">Longitude</span>
              <input className="input mono" type="number" step="any" value={longitude} onChange={(e) => setLongitude(e.target.value)} />
            </label>
            <label className="field">
              <span className="field-label">Habitat</span>
              <input className="input" value={habitat} onChange={(e) => setHabitat(e.target.value)} />
            </label>
            <label className="field" style={{ gridColumn: '1 / -1' }}>
              <span className="field-label">Collectors (comma-separated)</span>
              <input
                className="input"
                value={collectorsText}
                onChange={(e) => setCollectorsText(e.target.value)}
                placeholder="e.g. Dr. Jane Doe, A. Botanist"
              />
            </label>
          </div>
        </div>

        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-secondary" onClick={() => void checkDuplicates()}>
            Check Potential Duplicates
          </button>
          <button type="submit" className="btn btn-primary" disabled={submitting}>
            <Save size={15} /> {submitting ? 'Saving…' : 'Create Specimen'}
          </button>
        </div>
      </form>
    </div>
  );
}
