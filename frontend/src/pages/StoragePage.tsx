import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Archive, Edit3, FolderTree, MapPin, Plus, QrCode } from 'lucide-react';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { ScanCodeModal } from '../components/ScanCodeModal';
import { Badge, EmptyState, ErrorBanner, Modal, PageHeader, Pagination, Spinner, StatCard } from '../components/Ui';

interface Herbarium {
  id: string;
  name: string;
  code: string;
}

interface StorageType {
  id: string;
  name: string;
  levelOrder: number;
}

interface StorageUnit {
  id: string;
  parentId: string | null;
  code: string;
  name: string | null;
  type: string;
  levelOrder: number;
  capacity: number | null;
  occupied: number;
  isActive: boolean;
}

interface UnitDetail extends StorageUnit {
  ancestors: { id: string; code: string; type: string }[];
  occupiedIncludingChildren: number;
  childCount: number;
}

interface UnitSpecimen {
  id: string;
  accessionCode: string;
  commonName: string | null;
  since: string;
}

interface UnlocatedSpecimen {
  id: string;
  accessionCode: string;
  commonName: string | null;
  availability: string;
}

interface InventorySummary {
  units: number;
  unitsWithCapacity: number;
  totalCapacity: number | null;
  occupiedInCappedUnits: number;
  utilization: number | null;
  activeSpecimens: number;
  located: number;
  unlocated: number;
  onLoan: number;
  missing: number;
}

export function StoragePage() {
  const { user, hasPermission } = useAuth();
  const [herbaria, setHerbaria] = useState<Herbarium[]>([]);
  const [herbariumId, setHerbariumId] = useState('');
  const [tab, setTab] = useState<'units' | 'unlocated' | 'inventory'>('units');

  const [types, setTypes] = useState<StorageType[]>([]);
  const [units, setUnits] = useState<StorageUnit[]>([]);
  const [allUnits, setAllUnits] = useState<StorageUnit[]>([]);
  const [meta, setMeta] = useState({ page: 1, pageSize: 25, total: 0, totalPages: 1 });
  const [unlocated, setUnlocated] = useState<UnlocatedSpecimen[]>([]);
  const [inventory, setInventory] = useState<InventorySummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Create unit modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newCode, setNewCode] = useState('');
  const [newName, setNewName] = useState('');
  const [newTypeId, setNewTypeId] = useState('');
  const [newParentId, setNewParentId] = useState('');
  const [newCap, setNewCap] = useState('');

  // Unit inspector modal
  const [activeUnit, setActiveUnit] = useState<UnitDetail | null>(null);
  const [unitSpecimens, setUnitSpecimens] = useState<UnitSpecimen[]>([]);
  const [editUnitName, setEditUnitName] = useState('');
  const [editUnitCap, setEditUnitCap] = useState('');
  const [editUnitActive, setEditUnitActive] = useState(true);
  const [scanForUnitOpen, setScanForUnitOpen] = useState(false);

  // Shelve unlocated specimen modal
  const [shelveSpecimen, setShelveSpecimen] = useState<UnlocatedSpecimen | null>(null);
  const [shelveUnitId, setShelveUnitId] = useState('');
  const [shelveReason, setShelveReason] = useState('');

  useEffect(() => {
    if (hasPermission('institution:read')) {
      api.get<{ data: Herbarium[] }>('/herbaria').then((r) => {
        setHerbaria(r.data);
        if (r.data[0]) setHerbariumId(r.data[0].id);
      }).catch((err) => setError(err));
    } else if (user?.herbaria?.length) {
      setHerbaria(user.herbaria);
      setHerbariumId(user.herbaria[0]!.id);
    } else if (user?.herbariumIds?.length) {
      const fallback = user.herbariumIds.map((id) => ({ id, name: 'Assigned Herbarium', code: id.slice(0, 8) }));
      setHerbaria(fallback);
      setHerbariumId(fallback[0]!.id);
    }
  }, [hasPermission, user]);

  const loadUnits = async (page = 1) => {
    if (!herbariumId) return;
    setLoading(true);
    setError(null);
    try {
      const [tRes, uRes, allRes] = await Promise.all([
        api.get<{ data: StorageType[] }>('/storage/types', { herbariumId }),
        api.get<{ data: StorageUnit[]; meta: typeof meta }>('/storage/units', { herbariumId, page, pageSize: 25 }),
        api.get<{ data: StorageUnit[] }>('/storage/units', { herbariumId, page: 1, pageSize: 100 }),
      ]);
      setTypes(tRes.data);
      if (tRes.data[0] && !newTypeId) setNewTypeId(tRes.data[0].id);
      setUnits(uRes.data);
      setAllUnits(allRes.data);
      setMeta(uRes.meta);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!herbariumId) return;
    if (tab === 'units') void loadUnits(1);
    if (tab === 'unlocated') {
      setLoading(true);
      Promise.all([
        api.get<{ data: UnlocatedSpecimen[] }>('/storage/unlocated', { herbariumId }),
        api.get<{ data: StorageUnit[] }>('/storage/units', { herbariumId, pageSize: 100 }),
      ])
        .then(([uRes, unitsRes]) => {
          setUnlocated(uRes.data);
          setAllUnits(unitsRes.data);
        })
        .catch(setError)
        .finally(() => setLoading(false));
    }
    if (tab === 'inventory') {
      setLoading(true);
      api.get<{ data: InventorySummary }>('/storage/inventory', { herbariumId })
        .then((r) => setInventory(r.data))
        .catch(setError)
        .finally(() => setLoading(false));
    }
  }, [herbariumId, tab]);

  const openUnit = async (unitId: string) => {
    setError(null);
    try {
      const [uRes, sRes] = await Promise.all([
        api.get<{ data: UnitDetail }>(`/storage/units/${unitId}`),
        api.get<{ data: UnitSpecimen[] }>(`/storage/units/${unitId}/specimens`, { pageSize: 50 }),
      ]);
      setActiveUnit(uRes.data);
      setEditUnitName(uRes.data.name ?? '');
      setEditUnitCap(uRes.data.capacity !== null ? String(uRes.data.capacity) : '');
      setEditUnitActive(uRes.data.isActive);
      setUnitSpecimens(sRes.data);
    } catch (err) {
      setError(err);
    }
  };

  const initDefaults = async () => {
    if (!herbariumId) return;
    setError(null);
    try {
      await api.post('/storage/types/defaults', { herbariumId });
      setNotice('Seeded default Room > Cabinet > Shelf > Box hierarchy.');
      await loadUnits(1);
    } catch (err) {
      setError(err);
    }
  };

  const createUnit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api.post('/storage/units', {
        herbariumId,
        typeId: newTypeId,
        parentId: newParentId || null,
        code: newCode,
        name: newName || null,
        capacity: newCap ? Number(newCap) : null,
      });
      setCreateOpen(false);
      setNewCode('');
      setNewName('');
      setNewParentId('');
      setNewCap('');
      setNotice('Storage unit created.');
      await loadUnits(1);
    } catch (err) {
      setError(err);
    }
  };

  const saveUnitEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeUnit) return;
    setError(null);
    try {
      await api.patch(`/storage/units/${activeUnit.id}`, {
        name: editUnitName || null,
        capacity: editUnitCap !== '' ? Number(editUnitCap) : null,
        isActive: editUnitActive,
      });
      setNotice(`Updated unit ${activeUnit.code}.`);
      await openUnit(activeUnit.id);
      await loadUnits(meta.page);
    } catch (err) {
      setError(err);
    }
  };

  const transferScannedIntoUnit = async (specimenId: string, accessionCode: string) => {
    if (!activeUnit) return;
    setError(null);
    try {
      await api.post(`/specimens/${specimenId}/transfer`, {
        storageUnitId: activeUnit.id,
        reason: `Scanned into ${activeUnit.code}`,
      });
      setNotice(`Moved ${accessionCode} into ${activeUnit.code}.`);
      await openUnit(activeUnit.id);
      await loadUnits(meta.page);
    } catch (err) {
      setError(err);
    }
  };

  const shelveUnlocated = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!shelveSpecimen || !shelveUnitId) return;
    setError(null);
    try {
      await api.post(`/specimens/${shelveSpecimen.id}/transfer`, {
        storageUnitId: shelveUnitId,
        reason: shelveReason || 'Initial shelving',
      });
      setNotice(`Shelved ${shelveSpecimen.accessionCode}.`);
      setShelveSpecimen(null);
      setShelveUnitId('');
      setShelveReason('');
      const uRes = await api.get<{ data: UnlocatedSpecimen[] }>('/storage/unlocated', { herbariumId });
      setUnlocated(uRes.data);
    } catch (err) {
      setError(err);
    }
  };

  const unitLabel = (u: StorageUnit) => `${u.code}${u.name ? ` — ${u.name}` : ''} (${u.type})`;

  return (
    <div className="stack">
      <PageHeader
        title="Storage &amp; Units"
        subtitle="Manage lab rooms, cabinets, shelves, boxes, capacity, and specimen shelving"
        actions={
          <div className="row" style={{ flexWrap: 'wrap' }}>
            {herbaria.length > 0 && (
              <select className="select" style={{ width: 240 }} value={herbariumId} onChange={(e) => setHerbariumId(e.target.value)}>
                {herbaria.map((h) => <option key={h.id} value={h.id}>{h.name} ({h.code})</option>)}
              </select>
            )}
            {hasPermission('storage:manage') && types.length === 0 && herbariumId && (
              <button className="btn btn-tonal" onClick={() => void initDefaults()}>
                Seed Default Hierarchy
              </button>
            )}
            {hasPermission('storage:manage') && types.length > 0 && (
              <button className="btn btn-primary" onClick={() => setCreateOpen(true)}>
                <Plus size={15} /> New Unit
              </button>
            )}
          </div>
        }
      />

      <ErrorBanner error={error} onDismiss={() => setError(null)} />
      {notice && <div className="alert alert-success">{notice}</div>}

      <div className="tabs">
        <button className={`tab ${tab === 'units' ? 'active' : ''}`} onClick={() => setTab('units')}>Storage Units</button>
        <button className={`tab ${tab === 'unlocated' ? 'active' : ''}`} onClick={() => setTab('unlocated')}>Unlocated Specimens</button>
        <button className={`tab ${tab === 'inventory' ? 'active' : ''}`} onClick={() => setTab('inventory')}>Inventory Summary</button>
      </div>

      {loading ? (
        <Spinner />
      ) : tab === 'units' ? (
        units.length === 0 ? (
          <EmptyState title="No storage units" description="Create storage units or seed default Room > Cabinet > Shelf > Box types." />
        ) : (
          <div className="card">
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Code</th><th>Name</th><th>Level</th><th>Occupancy</th><th>Status</th><th>Actions</th></tr></thead>
                <tbody>
                  {units.map((u) => (
                    <tr key={u.id}>
                      <td className="mono" style={{ fontWeight: 600 }}>{u.code}</td>
                      <td>{u.name ?? '—'}</td>
                      <td><Badge tone="slate">{u.type}</Badge></td>
                      <td className="mono">{u.capacity !== null ? `${u.occupied} / ${u.capacity}` : `${u.occupied} (Uncapped)`}</td>
                      <td><Badge tone={u.isActive ? 'green' : 'red'}>{u.isActive ? 'active' : 'inactive'}</Badge></td>
                      <td>
                        <button className="btn btn-secondary btn-sm" onClick={() => void openUnit(u.id)}>
                          <FolderTree size={13} /> Inspect
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="card-body" style={{ paddingTop: 6 }}>
              <Pagination page={meta.page} totalPages={meta.totalPages} total={meta.total} onPage={(p) => void loadUnits(p)} />
            </div>
          </div>
        )
      ) : tab === 'unlocated' ? (
        unlocated.length === 0 ? (
          <EmptyState title="All active specimens are located" />
        ) : (
          <div className="card">
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Accession</th><th>Common Name</th><th>Availability</th><th>Actions</th></tr></thead>
                <tbody>
                  {unlocated.map((s) => (
                    <tr key={s.id}>
                      <td><Link to={`/specimens/${s.id}`} className="mono" style={{ fontWeight: 600 }}>{s.accessionCode}</Link></td>
                      <td>{s.commonName ?? '—'}</td>
                      <td><Badge tone={s.availability === 'in_collection' ? 'green' : 'red'}>{s.availability.replace('_', ' ')}</Badge></td>
                      <td>
                        {hasPermission('specimen:move') && s.availability !== 'on_loan' && (
                          <button
                            className="btn btn-tonal btn-sm"
                            onClick={() => {
                              setShelveSpecimen(s);
                              if (allUnits[0]) setShelveUnitId(allUnits[0].id);
                            }}
                          >
                            <MapPin size={13} /> Shelve
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )
      ) : inventory ? (
        <div className="grid grid-4">
          <StatCard label="Active Units" value={inventory.units} hint={`${inventory.unitsWithCapacity} capped`} icon={<Archive size={17} />} />
          <StatCard
            label="Capped Utilization"
            value={inventory.utilization !== null ? `${inventory.utilization}%` : 'Uncapped'}
            hint={inventory.totalCapacity !== null ? `${inventory.occupiedInCappedUnits} / ${inventory.totalCapacity} slots` : 'No capacity limits set'}
          />
          <StatCard label="Located Specimens" value={inventory.located} hint={`${inventory.unlocated} unlocated`} />
          <StatCard label="Out / Missing" value={inventory.onLoan} hint={`${inventory.missing} missing`} />
        </div>
      ) : null}

      <Modal title="New Storage Unit" open={createOpen} onClose={() => setCreateOpen(false)}>
        <form className="stack" onSubmit={createUnit}>
          <label className="field">
            <span className="field-label">Level Type *</span>
            <select className="select" required value={newTypeId} onChange={(e) => setNewTypeId(e.target.value)}>
              {types.map((t) => <option key={t.id} value={t.id}>{t.levelOrder}. {t.name}</option>)}
            </select>
          </label>
          <label className="field">
            <span className="field-label">Parent Unit (optional — leave blank for top-level Room)</span>
            <select className="select" value={newParentId} onChange={(e) => setNewParentId(e.target.value)}>
              <option value="">None (top-level)</option>
              {allUnits.filter((u) => u.isActive).map((u) => (
                <option key={u.id} value={u.id}>{unitLabel(u)}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field-label">Code *</span>
            <input className="input mono" required value={newCode} onChange={(e) => setNewCode(e.target.value)} placeholder="CAB-A1" />
          </label>
          <label className="field">
            <span className="field-label">Name</span>
            <input className="input" value={newName} onChange={(e) => setNewName(e.target.value)} />
          </label>
          <label className="field">
            <span className="field-label">Capacity (optional)</span>
            <input className="input mono" type="number" min={0} value={newCap} onChange={(e) => setNewCap(e.target.value)} />
          </label>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setCreateOpen(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Create Unit</button>
          </div>
        </form>
      </Modal>

      <Modal
        title={activeUnit ? `Unit: ${activeUnit.code} (${activeUnit.type})` : 'Storage Unit'}
        open={Boolean(activeUnit)}
        onClose={() => setActiveUnit(null)}
      >
        {activeUnit && (
          <div className="stack">
            <div className="row" style={{ flexWrap: 'wrap' }}>
              <Badge tone="green">
                Path: {[...activeUnit.ancestors.map((a) => a.code), activeUnit.code].join(' › ')}
              </Badge>
              <Badge tone="slate">{activeUnit.occupiedIncludingChildren} specimen(s) in subtree</Badge>
              <Badge tone="blue">{activeUnit.childCount} child unit(s)</Badge>
            </div>

            {hasPermission('specimen:move') && (
              <div className="row-between" style={{ padding: '10px 12px', borderRadius: 12, background: 'var(--md-sys-color-surface-container-low)' }}>
                <span className="text-sm">Scan a specimen QR/barcode to move it directly into <strong>{activeUnit.code}</strong>.</span>
                <button className="btn btn-tonal btn-sm" onClick={() => setScanForUnitOpen(true)}>
                  <QrCode size={14} /> Scan into Unit
                </button>
              </div>
            )}

            <div>
              <div className="stat-label" style={{ marginBottom: 6 }}>Specimens Currently in {activeUnit.code} ({unitSpecimens.length})</div>
              {unitSpecimens.length === 0 ? (
                <div className="text-sm muted">No specimens directly assigned to this unit.</div>
              ) : (
                <div className="stack" style={{ gap: 6 }}>
                  {unitSpecimens.map((sp) => (
                    <div key={sp.id} className="row-between text-sm" style={{ padding: '6px 10px', borderRadius: 8, background: 'var(--bg-page)' }}>
                      <Link to={`/specimens/${sp.id}`} className="mono" style={{ fontWeight: 600 }}>{sp.accessionCode}</Link>
                      <span className="muted">{sp.commonName ?? '—'}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {hasPermission('storage:manage') && (
              <form className="stack" onSubmit={saveUnitEdit} style={{ paddingTop: 10, borderTop: '1px solid var(--border)' }}>
                <div className="row text-sm" style={{ fontWeight: 600 }}><Edit3 size={14} /> Edit Unit Settings</div>
                <label className="field">
                  <span className="field-label">Name</span>
                  <input className="input" value={editUnitName} onChange={(e) => setEditUnitName(e.target.value)} />
                </label>
                <div className="grid grid-2">
                  <label className="field">
                    <span className="field-label">Capacity</span>
                    <input className="input mono" type="number" min={0} value={editUnitCap} onChange={(e) => setEditUnitCap(e.target.value)} />
                  </label>
                  <label className="row" style={{ alignSelf: 'end', paddingBottom: 10, cursor: 'pointer' }}>
                    <input type="checkbox" checked={editUnitActive} onChange={(e) => setEditUnitActive(e.target.checked)} />
                    <span>Active unit</span>
                  </label>
                </div>
                <div className="row" style={{ justifyContent: 'flex-end' }}>
                  <button type="submit" className="btn btn-primary btn-sm">Save Unit</button>
                </div>
              </form>
            )}
          </div>
        )}
      </Modal>

      <Modal
        title={`Shelve ${shelveSpecimen?.accessionCode ?? ''}`}
        open={Boolean(shelveSpecimen)}
        onClose={() => setShelveSpecimen(null)}
      >
        <form className="stack" onSubmit={shelveUnlocated}>
          <label className="field">
            <span className="field-label">Destination Storage Unit *</span>
            <select className="select" required value={shelveUnitId} onChange={(e) => setShelveUnitId(e.target.value)}>
              <option value="">Select unit…</option>
              {allUnits.filter((u) => u.isActive).map((u) => (
                <option key={u.id} value={u.id}>{unitLabel(u)}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field-label">Reason</span>
            <input className="input" value={shelveReason} onChange={(e) => setShelveReason(e.target.value)} placeholder="Initial shelving" />
          </label>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setShelveSpecimen(null)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Confirm Shelving</button>
          </div>
        </form>
      </Modal>

      <ScanCodeModal
        open={scanForUnitOpen}
        onClose={() => setScanForUnitOpen(false)}
        title={`Scan Specimen into ${activeUnit?.code ?? 'Unit'}`}
        onResolved={(res) => void transferScannedIntoUnit(res.specimenId, res.accessionCode)}
      />
    </div>
  );
}
