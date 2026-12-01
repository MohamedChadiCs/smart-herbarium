import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { Building2, Edit3, MapPin, Plus } from 'lucide-react';
import { api } from '../api/client';
import { useAuth, type LabLocation } from '../auth/AuthContext';
import { Badge, ErrorBanner, Modal, PageHeader, Spinner } from '../components/Ui';

interface Institution {
  id: string;
  name: string;
  code: string;
  is_active: boolean;
  location: LabLocation | null;
}

interface Herbarium {
  id: string;
  institution_id: string;
  name: string;
  code: string;
  accession_prefix: string;
  is_active: boolean;
  location: LabLocation | null;
}

function formatLocation(loc: LabLocation | null): string {
  if (!loc) return 'No lab location set';
  const parts = [loc.building, loc.room, loc.address, loc.city, loc.country].filter(Boolean);
  return parts.length ? parts.join(', ') : 'No lab location set';
}

export function InstitutionsAdminPage() {
  const { hasPermission } = useAuth();
  const [institutions, setInstitutions] = useState<Institution[]>([]);
  const [herbaria, setHerbaria] = useState<Herbarium[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  const mapEl = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);

  const [instOpen, setInstOpen] = useState(false);
  const [instName, setInstName] = useState('');
  const [instCode, setInstCode] = useState('');

  const [herbOpen, setHerbOpen] = useState(false);
  const [herbInstId, setHerbInstId] = useState('');
  const [herbName, setHerbName] = useState('');
  const [herbCode, setHerbCode] = useState('');
  const [herbPrefix, setHerbPrefix] = useState('HER');

  // Edit location modal (works for both institution and herbarium)
  const [locTarget, setLocTarget] = useState<{ kind: 'institution' | 'herbarium'; id: string; name: string } | null>(null);
  const [locForm, setLocForm] = useState({
    building: '',
    room: '',
    address: '',
    city: '',
    country: '',
    latitude: '',
    longitude: '',
  });

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const [i, h] = await Promise.all([
        api.get<{ data: Institution[] }>('/institutions'),
        api.get<{ data: Herbarium[] }>('/herbaria'),
      ]);
      setInstitutions(i.data);
      setHerbaria(h.data);
      if (i.data[0] && !herbInstId) setHerbInstId(i.data[0].id);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    if (loading || !mapEl.current) return;
    if (!mapRef.current) {
      const map = L.map(mapEl.current).setView([36.75, 3.05], 5);
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors',
      }).addTo(map);
      layerRef.current = L.layerGroup().addTo(map);
      mapRef.current = map;
    }

    const group = layerRef.current;
    if (group) {
      group.clearLayers();
      const bounds: [number, number][] = [];
      for (const inst of institutions) {
        if (inst.location?.latitude != null && inst.location?.longitude != null) {
          bounds.push([inst.location.latitude, inst.location.longitude]);
          L.circleMarker([inst.location.latitude, inst.location.longitude], {
            radius: 8,
            color: '#0b1f13',
            fillColor: '#4e6354',
            fillOpacity: 0.85,
            weight: 2,
          })
            .bindPopup(`<strong>Institution: ${inst.name}</strong><br/>${formatLocation(inst.location)}`)
            .addTo(group);
        }
      }
      for (const herb of herbaria) {
        if (herb.location?.latitude != null && herb.location?.longitude != null) {
          bounds.push([herb.location.latitude, herb.location.longitude]);
          L.circleMarker([herb.location.latitude, herb.location.longitude], {
            radius: 9,
            color: '#002110',
            fillColor: '#1e6b43',
            fillOpacity: 0.9,
            weight: 2,
          })
            .bindPopup(`<strong>Herbarium Lab: ${herb.name}</strong><br/>${formatLocation(herb.location)}`)
            .addTo(group);
        }
      }
      if (bounds.length > 0) {
        mapRef.current.fitBounds(bounds, { padding: [36, 36], maxZoom: 14 });
      }
    }
  }, [loading, institutions, herbaria]);

  useEffect(() => () => {
    mapRef.current?.remove();
    mapRef.current = null;
    layerRef.current = null;
  }, []);

  const createInstitution = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api.post('/institutions', { name: instName, code: instCode.toUpperCase() });
      setInstOpen(false);
      setInstName('');
      setInstCode('');
      await load();
    } catch (err) {
      setError(err);
    }
  };

  const createHerbarium = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api.post('/herbaria', {
        institutionId: herbInstId,
        name: herbName,
        code: herbCode.toUpperCase(),
        accessionPrefix: herbPrefix.toUpperCase(),
      });
      setHerbOpen(false);
      setHerbName('');
      setHerbCode('');
      await load();
    } catch (err) {
      setError(err);
    }
  };

  const openLocationEditor = (kind: 'institution' | 'herbarium', id: string, name: string, loc: LabLocation | null) => {
    setLocTarget({ kind, id, name });
    setLocForm({
      building: loc?.building ?? '',
      room: loc?.room ?? '',
      address: loc?.address ?? '',
      city: loc?.city ?? '',
      country: loc?.country ?? '',
      latitude: loc?.latitude != null ? String(loc.latitude) : '',
      longitude: loc?.longitude != null ? String(loc.longitude) : '',
    });
  };

  const saveLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!locTarget) return;
    setError(null);
    try {
      const path = locTarget.kind === 'institution' ? `/institutions/${locTarget.id}` : `/herbaria/${locTarget.id}`;
      await api.patch(path, {
        location: {
          building: locForm.building || null,
          room: locForm.room || null,
          address: locForm.address || null,
          city: locForm.city || null,
          country: locForm.country || null,
          latitude: locForm.latitude ? Number(locForm.latitude) : null,
          longitude: locForm.longitude ? Number(locForm.longitude) : null,
        },
      });
      setLocTarget(null);
      await load();
    } catch (err) {
      setError(err);
    }
  };

  if (loading) return <Spinner />;

  return (
    <div className="stack">
      <PageHeader
        title="Institutions, Herbaria &amp; Lab Locations"
        subtitle="Manage botanical institutions, herbarium accession prefixes, and physical lab addresses & coordinates"
        actions={
          hasPermission('institution:manage') && (
            <>
              <button className="btn btn-secondary" onClick={() => setInstOpen(true)}>
                <Plus size={15} /> New Institution
              </button>
              <button className="btn btn-primary" onClick={() => setHerbOpen(true)}>
                <Plus size={15} /> New Herbarium
              </button>
            </>
          )
        }
      />

      <ErrorBanner error={error} onDismiss={() => setError(null)} />

      <div className="card" style={{ overflow: 'hidden' }}>
        <div className="card-header">
          <h3 className="card-title row"><MapPin size={16} /> Lab &amp; Herbarium Locations Map</h3>
        </div>
        <div ref={mapEl} style={{ height: 280, width: '100%' }} />
      </div>

      <div className="grid grid-2">
        <div className="card">
          <div className="card-header"><h3 className="card-title row"><Building2 size={16} /> Institutions</h3></div>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Name</th><th>Lab / Campus Location</th><th>Status</th><th></th></tr></thead>
              <tbody>
                {institutions.map((i) => (
                  <tr key={i.id}>
                    <td>
                      <div style={{ fontWeight: 600 }}>{i.name}</div>
                      <div className="mono text-sm muted">{i.code}</div>
                    </td>
                    <td className="text-sm">
                      <div>{formatLocation(i.location)}</div>
                      {i.location?.latitude != null && i.location?.longitude != null && (
                        <div className="mono text-sm muted">{i.location.latitude}, {i.location.longitude}</div>
                      )}
                    </td>
                    <td><Badge tone={i.is_active ? 'green' : 'slate'}>{i.is_active ? 'active' : 'inactive'}</Badge></td>
                    <td>
                      {hasPermission('institution:manage') && (
                        <button
                          className="btn btn-ghost btn-sm"
                          onClick={() => openLocationEditor('institution', i.id, i.name, i.location)}
                        >
                          <Edit3 size={13} /> Location
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card">
          <div className="card-header"><h3 className="card-title row"><MapPin size={16} /> Herbaria &amp; Labs</h3></div>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Name</th><th>Lab Location</th><th>Status</th><th></th></tr></thead>
              <tbody>
                {herbaria.map((h) => (
                  <tr key={h.id}>
                    <td>
                      <div style={{ fontWeight: 600 }}>{h.name}</div>
                      <div className="mono text-sm muted">{h.code} · prefix {h.accession_prefix}</div>
                    </td>
                    <td className="text-sm">
                      <div>{formatLocation(h.location)}</div>
                      {h.location?.latitude != null && h.location?.longitude != null && (
                        <div className="mono text-sm muted">{h.location.latitude}, {h.location.longitude}</div>
                      )}
                    </td>
                    <td><Badge tone={h.is_active ? 'green' : 'slate'}>{h.is_active ? 'active' : 'inactive'}</Badge></td>
                    <td>
                      {hasPermission('institution:manage') && (
                        <button
                          className="btn btn-ghost btn-sm"
                          onClick={() => openLocationEditor('herbarium', h.id, h.name, h.location)}
                        >
                          <Edit3 size={13} /> Location
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <Modal title="New Institution" open={instOpen} onClose={() => setInstOpen(false)}>
        <form className="stack" onSubmit={createInstitution}>
          <label className="field">
            <span className="field-label">Name *</span>
            <input className="input" required value={instName} onChange={(e) => setInstName(e.target.value)} />
          </label>
          <label className="field">
            <span className="field-label">Code (2–20 chars A-Z, 0-9, _ or -) *</span>
            <input className="input mono" required value={instCode} onChange={(e) => setInstCode(e.target.value)} />
          </label>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setInstOpen(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Create</button>
          </div>
        </form>
      </Modal>

      <Modal title="New Herbarium" open={herbOpen} onClose={() => setHerbOpen(false)}>
        <form className="stack" onSubmit={createHerbarium}>
          <label className="field">
            <span className="field-label">Institution *</span>
            <select className="select" required value={herbInstId} onChange={(e) => setHerbInstId(e.target.value)}>
              {institutions.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
            </select>
          </label>
          <label className="field">
            <span className="field-label">Name *</span>
            <input className="input" required value={herbName} onChange={(e) => setHerbName(e.target.value)} />
          </label>
          <label className="field">
            <span className="field-label">Code *</span>
            <input className="input mono" required value={herbCode} onChange={(e) => setHerbCode(e.target.value)} />
          </label>
          <label className="field">
            <span className="field-label">Accession Prefix (2–6 uppercase letters) *</span>
            <input className="input mono" required value={herbPrefix} onChange={(e) => setHerbPrefix(e.target.value)} />
          </label>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setHerbOpen(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Create</button>
          </div>
        </form>
      </Modal>

      <Modal
        title={`Edit Lab Location — ${locTarget?.name ?? ''}`}
        open={Boolean(locTarget)}
        onClose={() => setLocTarget(null)}
      >
        <form className="stack" onSubmit={saveLocation}>
          <div className="grid grid-2">
            <label className="field">
              <span className="field-label">Building / Wing</span>
              <input className="input" value={locForm.building} onChange={(e) => setLocForm({ ...locForm, building: e.target.value })} />
            </label>
            <label className="field">
              <span className="field-label">Room / Lab</span>
              <input className="input" value={locForm.room} onChange={(e) => setLocForm({ ...locForm, room: e.target.value })} />
            </label>
          </div>
          <label className="field">
            <span className="field-label">Street Address</span>
            <input className="input" value={locForm.address} onChange={(e) => setLocForm({ ...locForm, address: e.target.value })} />
          </label>
          <div className="grid grid-2">
            <label className="field">
              <span className="field-label">City</span>
              <input className="input" value={locForm.city} onChange={(e) => setLocForm({ ...locForm, city: e.target.value })} />
            </label>
            <label className="field">
              <span className="field-label">Country</span>
              <input className="input" value={locForm.country} onChange={(e) => setLocForm({ ...locForm, country: e.target.value })} />
            </label>
            <label className="field">
              <span className="field-label">Latitude</span>
              <input className="input mono" type="number" step="any" value={locForm.latitude} onChange={(e) => setLocForm({ ...locForm, latitude: e.target.value })} />
            </label>
            <label className="field">
              <span className="field-label">Longitude</span>
              <input className="input mono" type="number" step="any" value={locForm.longitude} onChange={(e) => setLocForm({ ...locForm, longitude: e.target.value })} />
            </label>
          </div>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setLocTarget(null)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Save Location</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
