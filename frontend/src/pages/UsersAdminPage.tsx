import React, { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { ROLE_CODES, ROLE_LABELS, type RoleCode } from '@herbarium/shared';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { Badge, ErrorBanner, Modal, PageHeader, Pagination, Spinner } from '../components/Ui';

interface UserRow {
  id: string;
  email: string;
  fullName: string;
  status: 'pending' | 'active' | 'disabled';
  roles: RoleCode[];
  version: number;
}

export function UsersAdminPage() {
  const { hasPermission } = useAuth();
  const [rows, setRows] = useState<UserRow[]>([]);
  const [meta, setMeta] = useState({ page: 1, pageSize: 25, total: 0, totalPages: 1 });
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [roleCode, setRoleCode] = useState<RoleCode>('researcher');

  const load = async (p = page) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<{ data: UserRow[]; meta: typeof meta }>('/users', {
        q: q.trim() || undefined,
        page: p,
        pageSize: 25,
      });
      setRows(res.data);
      setMeta(res.meta);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load(page);
  }, [page, q]);

  const createUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api.post('/users', { email, fullName, password, roleCodes: [roleCode] });
      setCreateOpen(false);
      setEmail('');
      setFullName('');
      setPassword('');
      await load(1);
    } catch (err) {
      setError(err);
    }
  };

  const toggleStatus = async (u: UserRow) => {
    setError(null);
    try {
      await api.patch(`/users/${u.id}`, {
        status: u.status === 'active' ? 'disabled' : 'active',
        version: u.version,
      });
      await load(page);
    } catch (err) {
      setError(err);
    }
  };

  return (
    <div className="stack">
      <PageHeader
        title="Users &amp; Roles"
        subtitle="Manage staff accounts, statuses, and role assignments"
        actions={
          hasPermission('user:create') && (
            <button className="btn btn-primary" onClick={() => setCreateOpen(true)}>
              <Plus size={15} /> Create User
            </button>
          )
        }
      />

      <ErrorBanner error={error} onDismiss={() => setError(null)} />

      <div className="card">
        <div className="card-body">
          <input
            className="input"
            style={{ maxWidth: 340 }}
            value={q}
            onChange={(e) => { setQ(e.target.value); setPage(1); }}
            placeholder="Filter by name or email…"
          />
        </div>
      </div>

      {loading ? (
        <Spinner />
      ) : (
        <div className="card">
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Name</th><th>Email</th><th>Roles</th><th>Status</th><th>Actions</th></tr></thead>
              <tbody>
                {rows.map((u) => (
                  <tr key={u.id}>
                    <td style={{ fontWeight: 500 }}>{u.fullName}</td>
                    <td className="mono text-sm">{u.email}</td>
                    <td>
                      <div className="row" style={{ flexWrap: 'wrap' }}>
                        {u.roles.map((r) => <Badge key={r} tone="blue">{ROLE_LABELS[r] ?? r}</Badge>)}
                      </div>
                    </td>
                    <td><Badge tone={u.status === 'active' ? 'green' : 'red'}>{u.status}</Badge></td>
                    <td>
                      {hasPermission('user:update') && (
                        <button className="btn btn-secondary btn-sm" onClick={() => void toggleStatus(u)}>
                          {u.status === 'active' ? 'Disable' : 'Enable'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="card-body" style={{ paddingTop: 6 }}>
            <Pagination page={meta.page} totalPages={meta.totalPages} total={meta.total} onPage={setPage} />
          </div>
        </div>
      )}

      <Modal title="Create User" open={createOpen} onClose={() => setCreateOpen(false)}>
        <form className="stack" onSubmit={createUser}>
          <label className="field">
            <span className="field-label">Full Name *</span>
            <input className="input" required minLength={2} value={fullName} onChange={(e) => setFullName(e.target.value)} />
          </label>
          <label className="field">
            <span className="field-label">Email *</span>
            <input className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <label className="field">
            <span className="field-label">Password (min 12 chars) *</span>
            <input className="input" type="password" required minLength={12} value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          <label className="field">
            <span className="field-label">Initial Role</span>
            <select className="select" value={roleCode} onChange={(e) => setRoleCode(e.target.value as RoleCode)}>
              {ROLE_CODES.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
            </select>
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
