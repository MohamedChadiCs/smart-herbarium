import React, { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { Badge, ErrorBanner, Modal, PageHeader, Spinner } from '../components/Ui';

interface Institution {
  id: string;
  name: string;
  code: string;
  is_active: boolean;
}

interface Herbarium {
  id: string;
  institution_id: string;
  name: string;
  code: string;
  accession_prefix: string;
  is_active: boolean;
}

export function InstitutionsAdminPage() {
  const { hasPermission } = useAuth();
  const [institutions, setInstitutions] = useState<Institution[]>([]);
  const [herbaria, setHerbaria] = useState<Herbarium[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  const [instOpen, setInstOpen] = useState(false);
  const [instName, setInstName] = useState('');
  const [instCode, setInstCode] = useState('');

  const [herbOpen, setHerbOpen] = useState(false);
  const [herbInstId, setHerbInstId] = useState('');
  const [herbName, setHerbName] = useState('');
  const [herbCode, setHerbCode] = useState('');
  const [herbPrefix, setHerbPrefix] = useState('HER');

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

  if (loading) return <Spinner />;

  return (
    <div className="stack">
      <PageHeader
        title="Institutions &amp; Herbaria"
        subtitle="Manage botanical institutions and collection accession prefixes"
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

      <div className="grid grid-2">
        <div className="card">
          <div className="card-header"><h3 className="card-title">Institutions</h3></div>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Name</th><th>Code</th><th>Status</th></tr></thead>
              <tbody>
                {institutions.map((i) => (
                  <tr key={i.id}>
                    <td>{i.name}</td>
                    <td className="mono">{i.code}</td>
                    <td><Badge tone={i.is_active ? 'green' : 'slate'}>{i.is_active ? 'active' : 'inactive'}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card">
          <div className="card-header"><h3 className="card-title">Herbaria</h3></div>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Name</th><th>Code</th><th>Prefix</th><th>Status</th></tr></thead>
              <tbody>
                {herbaria.map((h) => (
                  <tr key={h.id}>
                    <td>{h.name}</td>
                    <td className="mono">{h.code}</td>
                    <td className="mono">{h.accession_prefix}</td>
                    <td><Badge tone={h.is_active ? 'green' : 'slate'}>{h.is_active ? 'active' : 'inactive'}</Badge></td>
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
    </div>
  );
}
