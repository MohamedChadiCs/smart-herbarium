import React, { useEffect, useState } from 'react';
import { api } from '../api/client';
import { Badge, ErrorBanner, PageHeader, Pagination, Spinner } from '../components/Ui';

interface AuditRow {
  id: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  actor_id: string | null;
  created_at: string;
}

export function AuditLogPage() {
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [meta, setMeta] = useState({ page: 1, pageSize: 25, total: 0, totalPages: 1 });
  const [page, setPage] = useState(1);
  const [entityType, setEntityType] = useState('');
  const [action, setAction] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    setLoading(true);
    setError(null);
    api
      .get<{ data: AuditRow[]; meta: typeof meta }>('/audit-logs', {
        entityType: entityType.trim() || undefined,
        action: action.trim() || undefined,
        page,
        pageSize: 25,
      })
      .then((res) => {
        setRows(res.data);
        setMeta(res.meta);
      })
      .catch(setError)
      .finally(() => setLoading(false));
  }, [page, entityType, action]);

  return (
    <div className="stack">
      <PageHeader title="Audit Log" subtitle="Append-only security and domain event log" />
      <ErrorBanner error={error} onDismiss={() => setError(null)} />

      <div className="card">
        <div className="card-body row">
          <input
            className="input"
            style={{ maxWidth: 220 }}
            value={entityType}
            onChange={(e) => { setEntityType(e.target.value); setPage(1); }}
            placeholder="Entity type (e.g. specimen)"
          />
          <input
            className="input"
            style={{ maxWidth: 240 }}
            value={action}
            onChange={(e) => { setAction(e.target.value); setPage(1); }}
            placeholder="Action (e.g. specimen.created)"
          />
        </div>
      </div>

      {loading ? (
        <Spinner />
      ) : (
        <div className="card">
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Action</th><th>Entity</th><th>Entity ID</th><th>Timestamp</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="mono">{r.action}</td>
                    <td><Badge tone="slate">{r.entity_type}</Badge></td>
                    <td className="mono text-sm muted">{r.entity_id ?? '—'}</td>
                    <td className="text-sm muted">{new Date(r.created_at).toLocaleString()}</td>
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
    </div>
  );
}
