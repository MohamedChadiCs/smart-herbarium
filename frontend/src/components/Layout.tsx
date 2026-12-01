import React, { useEffect, useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  Archive,
  BarChart3,
  Bell,
  Building2,
  CheckSquare,
  Download,
  FileSpreadsheet,
  FlaskConical,
  FolderKanban,
  Leaf,
  LogOut,
  MapPin,
  Menu,
  Microscope,
  QrCode,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Users,
  X,
} from 'lucide-react';
import { ROLE_LABELS, type Permission } from '@herbarium/shared';
import { useAuth } from '../auth/AuthContext';
import { api } from '../api/client';
import { ScanCodeModal } from './ScanCodeModal';
import { Badge } from './Ui';

interface NavItem {
  to: string;
  label: string;
  icon: React.ReactNode;
  perm?: Permission;
  end?: boolean;
}

interface NavGroup {
  label: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Overview',
    items: [
      { to: '/', label: 'Dashboard', icon: <Activity size={16} />, end: true },
      { to: '/notifications', label: 'Notifications', icon: <Bell size={16} /> },
    ],
  },
  {
    label: 'Collection',
    items: [
      { to: '/specimens', label: 'Specimens', icon: <Leaf size={16} />, perm: 'specimen:read' },
      { to: '/search', label: 'Query Builder', icon: <SlidersHorizontal size={16} />, perm: 'specimen:read' },
      { to: '/scan', label: 'QR & Barcode Scan', icon: <QrCode size={16} />, perm: 'specimen:read' },
      { to: '/taxonomy', label: 'Taxonomy', icon: <Microscope size={16} />, perm: 'taxon:read' },
      { to: '/identifications', label: 'ID Review Queue', icon: <CheckSquare size={16} />, perm: 'identification:review' },
    ],
  },
  {
    label: 'Operations',
    items: [
      { to: '/storage', label: 'Storage & Units', icon: <Archive size={16} />, perm: 'storage:read' },
      { to: '/loans', label: 'Loans', icon: <FileSpreadsheet size={16} />, perm: 'loan:read' },
      { to: '/conservation', label: 'Conservation', icon: <AlertTriangle size={16} />, perm: 'conservation:read' },
    ],
  },
  {
    label: 'Research',
    items: [
      { to: '/projects', label: 'Projects', icon: <FolderKanban size={16} />, perm: 'project:read' },
      { to: '/observations', label: 'Observations', icon: <FlaskConical size={16} />, perm: 'specimen:read' },
    ],
  },
  {
    label: 'Intelligence',
    items: [
      { to: '/map', label: 'GIS Distribution', icon: <MapPin size={16} />, perm: 'gis:read' },
      { to: '/analytics', label: 'Analytics', icon: <BarChart3 size={16} />, perm: 'analytics:read' },
      { to: '/reports', label: 'Reports', icon: <Download size={16} />, perm: 'report:generate' },
      { to: '/exports', label: 'Darwin Core Export', icon: <Download size={16} />, perm: 'dataset:export' },
    ],
  },
  {
    label: 'Administration',
    items: [
      { to: '/admin/users', label: 'Users & Roles', icon: <Users size={16} />, perm: 'user:read' },
      { to: '/admin/institutions', label: 'Institutions & Herbaria', icon: <Building2 size={16} />, perm: 'institution:read' },
      { to: '/admin/audit', label: 'Audit Log', icon: <ShieldCheck size={16} />, perm: 'audit:read' },
    ],
  },
];

export function Layout() {
  const { user, logout, hasPermission } = useAuth();
  const navigate = useNavigate();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [quickQuery, setQuickQuery] = useState('');
  const [unreadCount, setUnreadCount] = useState(0);
  const [scanOpen, setScanOpen] = useState(false);

  useEffect(() => {
    let active = true;
    const loadUnread = async () => {
      try {
        const res = await api.get<{ data: { count: number } }>('/notifications/unread-count');
        if (active) setUnreadCount(res.data.count);
      } catch {
        // ignore transient errors
      }
    };
    void loadUnread();
    const onChanged = () => void loadUnread();
    window.addEventListener('notifications:changed', onChanged);
    const timer = window.setInterval(loadUnread, 60_000);
    return () => {
      active = false;
      window.removeEventListener('notifications:changed', onChanged);
      window.clearInterval(timer);
    };
  }, []);

  const handleQuickSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = quickQuery.trim();
    if (!trimmed) return;
    navigate(`/specimens?q=${encodeURIComponent(trimmed)}`);
  };

  return (
    <div className="app-shell">
      <aside className={`sidebar ${sidebarOpen ? 'open' : ''}`}>
        <div className="sidebar-brand">
          <div className="sidebar-brand-icon">
            <Leaf size={18} />
          </div>
          <div style={{ flex: 1 }}>
            <div className="sidebar-brand-title">Smart Herbarium</div>
            <div className="sidebar-brand-sub">Botanical Collection Platform</div>
          </div>
          <button
            className="btn btn-ghost btn-sm"
            style={{ color: '#fff', display: sidebarOpen ? 'inline-flex' : 'none' }}
            onClick={() => setSidebarOpen(false)}
            aria-label="Close navigation"
          >
            <X size={16} />
          </button>
        </div>

        <nav className="sidebar-nav">
          {NAV_GROUPS.map((group) => {
            const visible = group.items.filter((item) => !item.perm || hasPermission(item.perm));
            if (visible.length === 0) return null;
            return (
              <div className="nav-group" key={group.label}>
                <div className="nav-group-label">{group.label}</div>
                {visible.map((item) => (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.end}
                    className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
                    onClick={() => setSidebarOpen(false)}
                  >
                    {item.icon}
                    <span style={{ flex: 1 }}>{item.label}</span>
                    {item.to === '/notifications' && unreadCount > 0 && (
                      <Badge tone="amber">{unreadCount}</Badge>
                    )}
                  </NavLink>
                ))}
              </div>
            );
          })}
        </nav>

        <div style={{ padding: '12px 14px', borderTop: '1px solid rgba(255,255,255,0.08)' }}>
          <div style={{ fontSize: 13, fontWeight: 600 }}>{user?.fullName}</div>
          <div style={{ fontSize: 11.5, color: 'var(--text-on-dark-muted)', marginBottom: 8 }}>
            {user?.roles.map((r) => ROLE_LABELS[r] ?? r).join(', ')}
          </div>
          <button
            className="btn btn-secondary btn-sm"
            style={{ width: '100%', background: 'rgba(255,255,255,0.08)', color: '#fff', borderColor: 'rgba(255,255,255,0.16)' }}
            onClick={() => void logout()}
          >
            <LogOut size={14} /> Sign out
          </button>
        </div>
      </aside>

      <div className="main-column">
        <header className="topbar">
          <div className="topbar-left">
            <button
              className="btn btn-ghost btn-sm"
              onClick={() => setSidebarOpen((v) => !v)}
              aria-label="Toggle navigation"
            >
              <Menu size={18} />
            </button>
            {hasPermission('specimen:read') && (
              <form className="topbar-search" onSubmit={handleQuickSearch}>
                <Search size={15} className="muted" />
                <input
                  value={quickQuery}
                  onChange={(e) => setQuickQuery(e.target.value)}
                  placeholder="Quick search accession, taxon, collector, locality…"
                />
              </form>
            )}
          </div>
          <div className="topbar-right">
            <NavLink to="/notifications" className="btn btn-ghost btn-sm" title="Notifications">
              <Bell size={16} />
              {unreadCount > 0 && <Badge tone="amber">{unreadCount}</Badge>}
            </NavLink>
            {hasPermission('specimen:read') && (
              <button type="button" className="btn btn-tonal btn-sm" onClick={() => setScanOpen(true)}>
                <QrCode size={15} /> Scan Code
              </button>
            )}
          </div>
        </header>

        <main className="page-content">
          <Outlet />
        </main>
      </div>

      <ScanCodeModal
        open={scanOpen}
        onClose={() => setScanOpen(false)}
        onResolved={(res) => navigate(`/specimens/${res.specimenId}`)}
      />
    </div>
  );
}
