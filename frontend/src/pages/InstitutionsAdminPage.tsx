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
  const { user, hasPermission, hasAnyPermission } = useAuth();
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

  // Edit institution / herbarium details & lab location modal
  const [editTarget, setEditTarget] = useState<{ kind: 'institution' | 'herbarium'; id: string; name: string } | null>(null);
  const [editForm, setEditForm] = useState({
    name: '',
    isActive: true,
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

  useEffect(() => {
    if (loading || !mapEl.current) return;
    const el = mapEl.current;
    const observer = new ResizeObserver(() => {
      mapRef.current?.invalidateSize();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [loading]);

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

  const openEditor = (
    kind: 'institution' | 'herbarium',
    item: { id: string; name: string; is_active: boolean; location: LabLocation | null },
  ) => {
    setEditTarget({ kind, id: item.id, name: item.name });
    setEditForm({
      name: item.name,
      isActive: item.is_active,
      building: item.location?.building ?? '',
      room: item.location?.room ?? '',
      address: item.location?.address ?? '',
      city: item.location?.city ?? '',
      country: item.location?.country ?? '',
      latitude: item.location?.latitude != null ? String(item.location.latitude) : '',
      longitude: item.location?.longitude != null ? String(item.location.longitude) : '',
    });
  };

  const saveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    setError(null);
    try {
      const path = editTarget.kind === 'institution' ? `/institutions/${editTarget.id}` : `/herbaria/${editTarget.id}`;
      await api.patch(path, {
        name: editForm.name.trim(),
        isActive: editForm.isActive,
        location: {
          building: editForm.building || null,
          room: editForm.room || null,
          address: editForm.address || null,
          city: editForm.city || null,
          country: editForm.country || null,
          latitude: editForm.latitude ? Number(editForm.latitude) : null,
          longitude: editForm.longitude ? Number(editForm.longitude) : null,
        },
      });
      setEditTarget(null);
      await load();
    } catch (err) {
      setError(err);
    }
  };

  if (loading) return <Spinner />;

  const institutionById = new Map(institutions.map((i) => [i.id, i]));

  return (
    <div className="stack">
      <PageHeader
        title="Institutions, Herbaria &amp; Lab Locations"
        subtitle="Manage botanical institutions, herbarium accession prefixes, and physical lab addresses & coordinates"
        actions={
          hasAnyPermission('institution:manage', 'collection:manage') && (
            <>
              {hasPermission('institution:manage') && (
                <button className="btn btn-secondary" onClick={() => setInstOpen(true)}>
                  <Plus size={15} /> New Institution
                </button>
              )}
              <button className="btn btn-primary" onClick={() => setHerbOpen(true)}>
                <Plus size={15} /> New Herbarium
              </button>
            </>
          )
        }
      />

      <ErrorBanner error={error} onDismiss={() => setError(null)} />

      <div className="card" style={{ overflow: 'hidden', isolation: 'isolate' }}>
        <div className="card-header">
          <h3 className="card-title row"><MapPin size={16} /> Lab &amp; Herbarium Locations Map</h3>
          <div className="row text-sm muted" style={{ gap: 14 }}>
            <span className="row" style={{ gap: 6 }}>
              <span style={{ width: 10, height: 10, borderRadius: '50%', background: '#146c38', display: 'inline-block' }} />
              Institution
            </span>
            <span className="row" style={{ gap: 6 }}>
              <span style={{ width: 10, height: 10, borderRadius: '50%', background: '#0f766e', display: 'inline-block' }} />
              Herbarium Lab
            </span>
          </div>
        </div>
        <div ref={mapEl} style={{ height: 300, width: '100%' }} />
      </div>

      <div className="stack">
        <div className="card">
          <div className="card-header">
            <h3 className="card-title row"><Building2 size={16} /> Institutions</h3>
            <span className="text-sm muted">{institutions.length} total</span>
          </div>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Institution</th>
                  <th>Code</th>
                  <th>Campus / Lab Location</th>
                  <th>Status</th>
                  <th style={{ width: 96 }}></th>
                </tr>
              </thead>
              <tbody>
                {institutions.map((i) => (
                  <tr key={i.id}>
                    <td style={{ fontWeight: 600 }}>{i.name}</td>
                    <td className="mono text-sm">{i.code}</td>
                    <td className="text-sm">
                      <div>{formatLocation(i.location)}</div>
                      {i.location?.latitude != null && i.location?.longitude != null && (
                        <div className="mono text-sm muted">{i.location.latitude}, {i.location.longitude}</div>
                      )}
                    </td>
                    <td><Badge tone={i.is_active ? 'green' : 'slate'}>{i.is_active ? 'active' : 'inactive'}</Badge></td>
                    <td style={{ textAlign: 'right' }}>
                      {hasPermission('institution:manage') && (
                        <button
                          className="btn btn-ghost btn-sm"
                          onClick={() => openEditor('institution', i)}
                        >
                          <Edit3 size={13} /> Edit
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
          <div className="card-header">
            <h3 className="card-title row"><MapPin size={16} /> Herbaria &amp; Labs</h3>
            <span className="text-sm muted">{herbaria.length} total</span>
          </div>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Herbarium / Lab</th>
                  <th>Code &amp; Prefix</th>
                  <th>Institution</th>
                  <th>Lab Location</th>
                  <th>Status</th>
                  <th style={{ width: 96 }}></th>
                </tr>
              </thead>
              <tbody>
                {herbaria.map((h) => {
                  const inst = institutionById.get(h.institution_id);
                  return (
                    <tr key={h.id}>
                      <td style={{ fontWeight: 600 }}>{h.name}</td>
                      <td className="mono text-sm">
                        <div>{h.code}</div>
                        <div className="muted">prefix {h.accession_prefix}</div>
                      </td>
                      <td className="text-sm">{inst ? `${inst.name} (${inst.code})` : h.institution_id}</td>
                      <td className="text-sm">
                        <div>{formatLocation(h.location)}</div>
                        {h.location?.latitude != null && h.location?.longitude != null && (
                          <div className="mono text-sm muted">{h.location.latitude}, {h.location.longitude}</div>
                        )}
                      </td>
                      <td><Badge tone={h.is_active ? 'green' : 'slate'}>{h.is_active ? 'active' : 'inactive'}</Badge></td>
                      <td style={{ textAlign: 'right' }}>
                        {(hasPermission('institution:manage') || (hasPermission('collection:manage') && user?.institutionId === h.institution_id)) && (
                          <button
                            className="btn btn-ghost btn-sm"
                            onClick={() => openEditor('herbarium', h)}
                          >
                            <Edit3 size={13} /> Edit
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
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
        title={`Edit ${editTarget?.kind === 'institution' ? 'Institution' : 'Herbarium / Lab'} — ${editTarget?.name ?? ''}`}
        open={Boolean(editTarget)}
        onClose={() => setEditTarget(null)}
      >
        <form className="stack" onSubmit={saveEdit}>
          <div className="grid grid-2">
            <label className="field">
              <span className="field-label">Name *</span>
              <input className="input" required value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} />
            </label>
            <label className="field">
              <span className="field-label">Status</span>
              <select
                className="select"
                value={editForm.isActive ? 'active' : 'inactive'}
                onChange={(e) => setEditForm({ ...editForm, isActive: e.target.value === 'active' })}
              >
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </label>
          </div>
          <div className="grid grid-2">
            <label className="field">
              <span className="field-label">Building / Wing</span>
              <input className="input" value={editForm.building} onChange={(e) => setEditForm({ ...editForm, building: e.target.value })} />
            </label>
            <label className="field">
              <span className="field-label">Room / Lab</span>
              <input className="input" value={editForm.room} onChange={(e) => setEditForm({ ...editForm, room: e.target.value })} />
            </label>
          </div>
          <label className="field">
            <span className="field-label">Street Address</span>
            <input className="input" value={editForm.address} onChange={(e) => setEditForm({ ...editForm, address: e.target.value })} />
          </label>
          <div className="grid grid-2">
            <label className="field">
              <span className="field-label">City</span>
              <input className="input" value={editForm.city} onChange={(e) => setEditForm({ ...editForm, city: e.target.value })} />
            </label>
            <label className="field">
              <span className="field-label">Country</span>
              <input className="input" value={editForm.country} onChange={(e) => setEditForm({ ...editForm, country: e.target.value })} />
            </label>
            <label className="field">
              <span className="field-label">Latitude</span>
              <input className="input mono" type="number" step="any" value={editForm.latitude} onChange={(e) => setEditForm({ ...editForm, latitude: e.target.value })} />
            </label>
            <label className="field">
              <span className="field-label">Longitude</span>
              <input className="input mono" type="number" step="any" value={editForm.longitude} onChange={(e) => setEditForm({ ...editForm, longitude: e.target.value })} />
            </label>
          </div>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setEditTarget(null)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Save Changes</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
