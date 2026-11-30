import React, { useEffect, useState } from 'react';
import { Bell, CheckCheck } from 'lucide-react';
import { NOTIFICATION_CATEGORIES } from '@herbarium/shared';
import { api } from '../api/client';
import { Badge, EmptyState, ErrorBanner, PageHeader, Pagination, Spinner } from '../components/Ui';

interface NotificationRow {
  id: string;
  category: string;
  title: string;
  body: string | null;
  link: string | null;
  read_at: string | null;
  created_at: string;
}

interface PreferenceRow {
  category: (typeof NOTIFICATION_CATEGORIES)[number];
  enabled: boolean;
}

export function NotificationsPage() {
  const [items, setItems] = useState<NotificationRow[]>([]);
  const [meta, setMeta] = useState({ page: 1, pageSize: 20, total: 0, totalPages: 1 });
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [category, setCategory] = useState('');
  const [prefs, setPrefs] = useState<PreferenceRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  const load = async (page = 1) => {
    setLoading(true);
    setError(null);
    try {
      const [listRes, prefRes] = await Promise.all([
        api.get<{ data: NotificationRow[]; meta: typeof meta }>('/notifications', {
          page,
          pageSize: 20,
          unreadOnly,
          category: category || undefined,
        }),
        api.get<{ data: PreferenceRow[] }>('/notifications/preferences'),
      ]);
      setItems(listRes.data);
      setMeta(listRes.meta);
      setPrefs(prefRes.data);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load(1);
  }, [unreadOnly, category]);

  const markRead = async (id: string) => {
    await api.post(`/notifications/${id}/read`);
    setItems((prev) => prev.map((n) => (n.id === id ? { ...n, read_at: new Date().toISOString() } : n)));
  };

  const markAllRead = async () => {
    await api.post('/notifications/read-all');
    void load(meta.page);
  };

  const togglePref = async (cat: PreferenceRow['category'], enabled: boolean) => {
    const next = prefs.map((p) => (p.category === cat ? { ...p, enabled } : p));
    setPrefs(next);
    await api.put('/notifications/preferences', { preferences: next });
  };

  return (
    <div className="stack">
      <PageHeader
        title="Notifications"
        subtitle="In-app alerts for identifications, loans, conservation checks, and research activity"
        actions={
          <button className="btn btn-secondary" onClick={() => void markAllRead()}>
            <CheckCheck size={15} /> Mark all read
          </button>
        }
      />

      <ErrorBanner error={error} onDismiss={() => setError(null)} />

      <div className="grid grid-3" style={{ alignItems: 'start' }}>
        <div className="stack" style={{ gridColumn: 'span 2' }}>
          <div className="card">
            <div className="card-header">
              <div className="row">
                <select className="select" style={{ width: 170 }} value={category} onChange={(e) => setCategory(e.target.value)}>
                  <option value="">All categories</option>
                  {NOTIFICATION_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <label className="row text-sm" style={{ cursor: 'pointer' }}>
                  <input type="checkbox" checked={unreadOnly} onChange={(e) => setUnreadOnly(e.target.checked)} />
                  Unread only
                </label>
              </div>
            </div>

            {loading ? (
              <Spinner />
            ) : items.length === 0 ? (
              <div className="card-body">
                <EmptyState title="No notifications" description="You are all caught up." />
              </div>
            ) : (
              <div className="card-body stack">
                {items.map((n) => (
                  <div
                    key={n.id}
                    style={{
                      padding: 12,
                      borderRadius: 8,
                      border: '1px solid var(--border)',
                      background: n.read_at ? 'var(--bg-surface)' : 'var(--brand-50)',
                    }}
                  >
                    <div className="row-between">
                      <div className="row">
                        <Bell size={14} className={n.read_at ? 'muted' : ''} />
                        <strong>{n.title}</strong>
                        <Badge tone={n.read_at ? 'slate' : 'green'}>{n.category}</Badge>
                      </div>
                      <div className="row">
                        <span className="text-sm muted">{new Date(n.created_at).toLocaleString()}</span>
                        {!n.read_at && (
                          <button className="btn btn-ghost btn-sm" onClick={() => void markRead(n.id)}>
                            Mark read
                          </button>
                        )}
                      </div>
                    </div>
                    {n.body && <div className="text-sm" style={{ marginTop: 6 }}>{n.body}</div>}
                  </div>
                ))}
                <Pagination page={meta.page} totalPages={meta.totalPages} total={meta.total} onPage={(p) => void load(p)} />
              </div>
            )}
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <h3 className="card-title">Preferences</h3>
          </div>
          <div className="card-body stack">
            {prefs.map((p) => (
              <label key={p.category} className="row-between" style={{ cursor: 'pointer' }}>
                <span style={{ textTransform: 'capitalize' }}>{p.category}</span>
                <input
                  type="checkbox"
                  checked={p.enabled}
                  onChange={(e) => void togglePref(p.category, e.target.checked)}
                />
              </label>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
