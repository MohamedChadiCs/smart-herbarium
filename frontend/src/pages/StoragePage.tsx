import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { Badge, EmptyState, ErrorBanner, Modal, PageHeader, Pagination, Spinner } from '../components/Ui';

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
  code: string;
  name: string | null;
  type: string;
  levelOrder: number;
  capacity: number | null;
  occupied: number;
  isActive: boolean;
}

interface UnlocatedSpecimen {
  id: string;
  accessionCode: string;
  commonName: string | null;
  availability: string;
}

export function StoragePage() {
  const { hasPermission } = useAuth();
  const [herbaria, setHerbaria] = useState<Herbarium[]>([]);
  const [herbariumId, setHerbariumId] = useState('');
  const [tab, setTab] = useState<'units' | 'unlocated' | 'inventory'>('units');

  const [types, setTypes] = useState<StorageType[]>([]);
  const [units, setUnits] = useState<StorageUnit[]>([]);
  const [meta, setMeta] = useState({ page: 1, pageSize: 25, total: 0, totalPages: 1 });
  const [unlocated, setUnlocated] = useState<UnlocatedSpecimen[]>([]);
  const [inventory, setInventory] = useState<Record<string, unknown> | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [newCode, setNewCode] = useState('');
  const [newName, setNewName] = useState('');
  const [newTypeId, setNewTypeId] = useState('');
  const [newCap, setNewCap] = useState('');

  useEffect(() => {
    api.get<{ data: Herbarium[] }>('/herbaria').then((r) => {
      setHerbaria(r.data);
      if (r.data[0]) setHerbariumId(r.data[0].id);
    }).catch(() => {});
  }, []);

  const loadUnits = async (page = 1) => {
    if (!herbariumId) return;
    setLoading(true);
    setError(null);
    try {
      const [tRes, uRes] = await Promise.all([
        api.get<{ data: StorageType[] }>('/storage/types', { herbariumId }),
        api.get<{ data: StorageUnit[]; meta: typeof meta }>('/storage/units', { herbariumId, page, pageSize: 25 }),
      ]);
      setTypes(tRes.data);
      if (tRes.data[0] && !newTypeId) setNewTypeId(tRes.data[0].id);
      setUnits(uRes.data);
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
      api.get<{ data: UnlocatedSpecimen[] }>('/storage/unlocated', { herbariumId })
        .then((r) => setUnlocated(r.data))
        .catch(setError)
        .finally(() => setLoading(false));
    }
    if (tab === 'inventory') {
      setLoading(true);
      api.get<{ data: Record<string, unknown> }>('/storage/inventory', { herbariumId })
        .then((r) => setInventory(r.data))
        .catch(setError)
        .finally(() => setLoading(false));
    }
  }, [herbariumId, tab]);

  const initDefaults = async () => {
    if (!herbariumId) return;
    await api.post('/storage/types/defaults', undefined, { herbariumId });
    await loadUnits(1);
  };

  const createUnit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api.post('/storage/units', {
        herbariumId,
        typeId: newTypeId,
        code: newCode,
        name: newName || null,
        capacity: newCap ? Number(newCap) : null,
      });
      setCreateOpen(false);
      setNewCode('');
      setNewName('');
      setNewCap('');
      await loadUnits(1);
    } catch (err) {
      setError(err);
    }
  };

  return (
    <div className="stack">
      <PageHeader
        title="Storage &amp; Locations"
        subtitle="Configurable storage hierarchy, capacity tracking, and unlocated specimens"
        actions={
          <div className="row">
            <select className="select" style={{ width: 220 }} value={herbariumId} onChange={(e) => setHerbariumId(e.target.value)}>
              {herbaria.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
            </select>
            {hasPermission('storage:manage') && types.length === 0 && (
              <button className="btn btn-secondary" onClick={() => void initDefaults()}>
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
                <thead><tr><th>Code</th><th>Name</th><th>Type</th><th>Capacity</th><th>Status</th></tr></thead>
                <tbody>
                  {units.map((u) => (
                    <tr key={u.id}>
                      <td className="mono" style={{ fontWeight: 600 }}>{u.code}</td>
                      <td>{u.name ?? '—'}</td>
                      <td>{u.type}</td>
                      <td className="mono">{u.capacity !== null ? `${u.occupied} / ${u.capacity}` : `${u.occupied} (Uncapped)`}</td>
                      <td><Badge tone={u.isActive ? 'green' : 'slate'}>{u.isActive ? 'active' : 'inactive'}</Badge></td>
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
                <thead><tr><th>Accession</th><th>Common Name</th><th>Availability</th></tr></thead>
                <tbody>
                  {unlocated.map((s) => (
                    <tr key={s.id}>
                      <td><Link to={`/specimens/${s.id}`} className="mono">{s.accessionCode}</Link></td>
                      <td>{s.commonName ?? '—'}</td>
                      <td><Badge tone={s.availability === 'in_collection' ? 'green' : 'red'}>{s.availability.replace('_', ' ')}</Badge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )
      ) : (
        <div className="card">
          <div className="card-body">
            <pre className="mono text-sm" style={{ margin: 0, overflowX: 'auto' }}>
              {JSON.stringify(inventory, null, 2)}
            </pre>
          </div>
        </div>
      )}

      <Modal title="New Storage Unit" open={createOpen} onClose={() => setCreateOpen(false)}>
        <form className="stack" onSubmit={createUnit}>
          <label className="field">
            <span className="field-label">Type *</span>
            <select className="select" required value={newTypeId} onChange={(e) => setNewTypeId(e.target.value)}>
              {types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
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
            <button type="submit" className="btn btn-primary">Create</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
