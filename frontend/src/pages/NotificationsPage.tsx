import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Bell, CheckCheck } from 'lucide-react';
import { NOTIFICATION_CATEGORIES } from '@herbarium/shared';
import { api } from '../api/client';
import { Badge, EmptyState, ErrorBanner, PageHeader, Pagination, Spinner } from '../components/Ui';

interface NotificationRow {
  id: string;
  category: string;
  title: string;
  body: string | null;
  entityType: string | null;
  entityId: string | null;
  read: boolean;
  createdAt: string;
}

interface PreferenceRow {
  category: (typeof NOTIFICATION_CATEGORIES)[number];
  enabled: boolean;
}

function targetFor(n: NotificationRow): { path: string; label: string } | null {
  if (n.entityType === 'specimen' && n.entityId) {
    return { path: `/specimens/${n.entityId}`, label: 'View specimen' };
  }
  if (n.entityType === 'project' && n.entityId) {
    return { path: `/projects/${n.entityId}`, label: 'View project' };
  }
  if (n.entityType === 'loan') {
    return { path: '/loans', label: 'View loans' };
  }
  if (n.entityType === 'observation') {
    return { path: '/observations', label: 'View observations' };
  }
  if (n.entityType === 'herbarium') {
    return { path: '/conservation', label: 'View conservation alerts' };
  }
  return null;
}

export function NotificationsPage() {
  const navigate = useNavigate();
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
    setItems((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
    window.dispatchEvent(new Event('notifications:changed'));
  };

  const openNotification = async (n: NotificationRow) => {
    const target = targetFor(n);
    if (!n.read) {
      try {
        await markRead(n.id);
      } catch {
        // still navigate even if marking read fails
      }
    }
    if (target) {
      navigate(target.path);
    }
  };

  const markAllRead = async () => {
    await api.post('/notifications/read-all');
    window.dispatchEvent(new Event('notifications:changed'));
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
                {items.map((n) => {
                  const target = targetFor(n);
                  const created = n.createdAt ? new Date(n.createdAt) : null;
                  const formattedDate =
                    created && !Number.isNaN(created.getTime()) ? created.toLocaleString() : '—';

                  return (
                    <div
                      key={n.id}
                      onClick={() => target && void openNotification(n)}
                      role={target ? 'button' : undefined}
                      tabIndex={target ? 0 : undefined}
                      onKeyDown={(e) => {
                        if (target && (e.key === 'Enter' || e.key === ' ')) {
                          e.preventDefault();
                          void openNotification(n);
                        }
                      }}
                      style={{
                        padding: 12,
                        borderRadius: 8,
                        border: '1px solid var(--border)',
                        background: n.read ? 'var(--bg-surface)' : 'var(--brand-50)',
                        cursor: target ? 'pointer' : 'default',
                      }}
                    >
                      <div className="row-between">
                        <div className="row">
                          <Bell size={14} className={n.read ? 'muted' : ''} />
                          <strong>{n.title}</strong>
                          <Badge tone={n.read ? 'slate' : 'green'}>{n.category}</Badge>
                        </div>
                        <div className="row">
                          <span className="text-sm muted">{formattedDate}</span>
                          {!n.read && (
                            <button
                              className="btn btn-ghost btn-sm"
                              onClick={(e) => {
                                e.stopPropagation();
                                void markRead(n.id);
                              }}
                            >
                              Mark read
                            </button>
                          )}
                        </div>
                      </div>
                      <div className="row-between" style={{ marginTop: 6 }}>
                        <div className="text-sm">{n.body ?? ''}</div>
                        {target && (
                          <span className="row text-sm" style={{ color: 'var(--brand-600)', fontWeight: 500 }}>
                            {target.label} <ArrowRight size={13} />
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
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
