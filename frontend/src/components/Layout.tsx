import React, { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  Archive,
  BarChart3,
  Bell,
  Building2,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  FlaskConical,
  FolderKanban,
  Leaf,
  LogOut,
  MapPin,
  Menu,
  Microscope,
  PlusCircle,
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

interface NavSubsection {
  id: string;
  label: string;
  items: NavItem[];
}

interface NavSection {
  id: string;
  label: string;
  subsections: NavSubsection[];
}

const NAV_SECTIONS: NavSection[] = [
  {
    id: 'overview',
    label: 'Overview',
    subsections: [
      {
        id: 'overview-workspace',
        label: 'Workspace',
        items: [
          { to: '/', label: 'Dashboard', icon: <Activity size={16} />, end: true },
          { to: '/notifications', label: 'Notifications', icon: <Bell size={16} /> },
        ],
      },
    ],
  },
  {
    id: 'collection',
    label: 'Collection',
    subsections: [
      {
        id: 'collection-catalog',
        label: 'Catalog & Lookup',
        items: [
          { to: '/specimens', label: 'Specimens', icon: <Leaf size={16} />, perm: 'specimen:read', end: true },
          { to: '/specimens/new', label: 'Register Specimen', icon: <PlusCircle size={16} />, perm: 'specimen:create' },
          { to: '/search', label: 'Query Builder', icon: <SlidersHorizontal size={16} />, perm: 'specimen:read' },
          { to: '/scan', label: 'QR & Barcode Scan', icon: <QrCode size={16} />, perm: 'specimen:read' },
        ],
      },
      {
        id: 'collection-taxonomy',
        label: 'Taxonomy & Review',
        items: [
          { to: '/taxonomy', label: 'Taxonomy', icon: <Microscope size={16} />, perm: 'taxon:read' },
          { to: '/identifications', label: 'ID Review Queue', icon: <CheckSquare size={16} />, perm: 'identification:review' },
        ],
      },
    ],
  },
  {
    id: 'operations',
    label: 'Operations',
    subsections: [
      {
        id: 'operations-curation',
        label: 'Curation & Inventory',
        items: [
          { to: '/storage', label: 'Storage & Units', icon: <Archive size={16} />, perm: 'storage:read' },
          { to: '/conservation', label: 'Conservation', icon: <AlertTriangle size={16} />, perm: 'conservation:read' },
        ],
      },
      {
        id: 'operations-circulation',
        label: 'Circulation',
        items: [
          { to: '/loans', label: 'Loans', icon: <FileSpreadsheet size={16} />, perm: 'loan:read' },
        ],
      },
    ],
  },
  {
    id: 'research',
    label: 'Research',
    subsections: [
      {
        id: 'research-studies',
        label: 'Field & Studies',
        items: [
          { to: '/projects', label: 'Projects', icon: <FolderKanban size={16} />, perm: 'project:read' },
          { to: '/observations', label: 'Observations', icon: <FlaskConical size={16} />, perm: 'specimen:read' },
        ],
      },
    ],
  },
  {
    id: 'intelligence',
    label: 'Intelligence',
    subsections: [
      {
        id: 'intelligence-maps',
        label: 'Maps & Metrics',
        items: [
          { to: '/map', label: 'GIS Distribution', icon: <MapPin size={16} />, perm: 'gis:read' },
          { to: '/analytics', label: 'Analytics', icon: <BarChart3 size={16} />, perm: 'analytics:read' },
        ],
      },
      {
        id: 'intelligence-data',
        label: 'Reporting & Data',
        items: [
          { to: '/reports', label: 'Reports', icon: <Download size={16} />, perm: 'report:generate' },
          { to: '/exports', label: 'Darwin Core Export', icon: <Download size={16} />, perm: 'dataset:export' },
        ],
      },
    ],
  },
  {
    id: 'administration',
    label: 'Administration',
    subsections: [
      {
        id: 'admin-access',
        label: 'Access & Structure',
        items: [
          { to: '/admin/users', label: 'Users & Roles', icon: <Users size={16} />, perm: 'user:read' },
          { to: '/admin/institutions', label: 'Institutions & Labs', icon: <Building2 size={16} />, perm: 'institution:read' },
        ],
      },
      {
        id: 'admin-compliance',
        label: 'Compliance',
        items: [
          { to: '/admin/audit', label: 'Audit Log', icon: <ShieldCheck size={16} />, perm: 'audit:read' },
        ],
      },
    ],
  },
];

function matchesPath(pathname: string, item: NavItem): boolean {
  if (item.end) return pathname === item.to;
  return pathname === item.to || pathname.startsWith(`${item.to}/`);
}

export function Layout() {
  const { user, logout, hasPermission } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('sh_sidebar_collapsed') === 'true';
    } catch {
      return false;
    }
  });

  const [openSections, setOpenSections] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(NAV_SECTIONS.map((s) => [s.id, true])),
  );
  const [openSubsections, setOpenSubsections] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(NAV_SECTIONS.flatMap((s) => s.subsections.map((sub) => [sub.id, true]))),
  );

  const [quickQuery, setQuickQuery] = useState('');
  const [unreadCount, setUnreadCount] = useState(0);
  const [scanOpen, setScanOpen] = useState(false);

  // Ensure the active route's section & subsection stay expanded when navigating
  useEffect(() => {
    for (const sec of NAV_SECTIONS) {
      for (const sub of sec.subsections) {
        if (sub.items.some((item) => matchesPath(location.pathname, item))) {
          setOpenSections((prev) => (prev[sec.id] ? prev : { ...prev, [sec.id]: true }));
          setOpenSubsections((prev) => (prev[sub.id] ? prev : { ...prev, [sub.id]: true }));
        }
      }
    }
  }, [location.pathname]);

  useEffect(() => {
    try {
      localStorage.setItem('sh_sidebar_collapsed', String(collapsed));
    } catch {
      // ignore storage errors
    }
  }, [collapsed]);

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

  const toggleSidebar = () => {
    if (window.innerWidth <= 820) {
      setMobileOpen((v) => !v);
    } else {
      setCollapsed((v) => !v);
    }
  };

  const toggleSection = (id: string) => {
    setOpenSections((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const toggleSubsection = (id: string) => {
    setOpenSubsections((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div className="app-shell">
      {mobileOpen && <div className="sidebar-backdrop" onClick={() => setMobileOpen(false)} />}

      <aside className={`sidebar ${collapsed ? 'collapsed' : ''} ${mobileOpen ? 'open' : ''}`}>
        <div className="sidebar-brand">
          <div className="sidebar-brand-icon" title="Smart Herbarium">
            <Leaf size={18} />
          </div>
          {!collapsed && (
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="sidebar-brand-title">Smart Herbarium</div>
              <div className="sidebar-brand-sub">Botanical Collection Platform</div>
            </div>
          )}
          {!collapsed && (
            <button
              className="btn btn-ghost btn-sm"
              style={{ color: 'var(--text-on-dark)', padding: '0 6px' }}
              onClick={() => (mobileOpen ? setMobileOpen(false) : setCollapsed(true))}
              aria-label="Collapse navigation"
              title="Collapse sidebar"
            >
              {mobileOpen ? <X size={16} /> : <ChevronLeft size={16} />}
            </button>
          )}
        </div>

        <nav className="sidebar-nav">
          {NAV_SECTIONS.map((section, secIdx) => {
            const visibleSubsections = section.subsections
              .map((sub) => ({
                ...sub,
                items: sub.items.filter((item) => !item.perm || hasPermission(item.perm)),
              }))
              .filter((sub) => sub.items.length > 0);

            if (visibleSubsections.length === 0) return null;

            if (collapsed) {
              return (
                <div key={section.id}>
                  {secIdx > 0 && <div className="nav-rail-divider" />}
                  {visibleSubsections.flatMap((sub) =>
                    sub.items.map((item) => (
                      <NavLink
                        key={item.to}
                        to={item.to}
                        end={item.end}
                        title={`${section.label} › ${item.label}`}
                        className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
                        onClick={() => setMobileOpen(false)}
                      >
                        {item.icon}
                        {item.to === '/notifications' && unreadCount > 0 && (
                          <span
                            style={{
                              position: 'absolute',
                              top: 6,
                              right: 8,
                              width: 8,
                              height: 8,
                              borderRadius: '50%',
                              background: '#fbbf24',
                            }}
                          />
                        )}
                      </NavLink>
                    )),
                  )}
                </div>
              );
            }

            const secOpen = openSections[section.id] ?? true;

            return (
              <div className="nav-section" key={section.id}>
                <button
                  type="button"
                  className="nav-section-header"
                  onClick={() => toggleSection(section.id)}
                  aria-expanded={secOpen}
                >
                  <span>{section.label}</span>
                  {secOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                </button>

                {secOpen &&
                  visibleSubsections.map((sub) => {
                    const subOpen = openSubsections[sub.id] ?? true;
                    return (
                      <div className="nav-subsection" key={sub.id}>
                        <button
                          type="button"
                          className="nav-subsection-header"
                          onClick={() => toggleSubsection(sub.id)}
                          aria-expanded={subOpen}
                        >
                          <span>{sub.label}</span>
                          {subOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                        </button>

                        {subOpen &&
                          sub.items.map((item) => (
                            <NavLink
                              key={item.to}
                              to={item.to}
                              end={item.end}
                              className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
                              onClick={() => setMobileOpen(false)}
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
              </div>
            );
          })}
        </nav>

        <div style={{ padding: collapsed ? '12px 10px' : '12px 14px', borderTop: '1px solid rgba(255,255,255,0.08)' }}>
          {!collapsed && (
            <>
              <div style={{ fontSize: 13, fontWeight: 600 }}>{user?.fullName}</div>
              <div style={{ fontSize: 11.5, color: 'var(--text-on-dark-muted)', marginBottom: 8 }}>
                {user?.roles.map((r) => ROLE_LABELS[r] ?? r).join(', ')}
              </div>
            </>
          )}
          <button
            className="btn btn-secondary btn-sm"
            style={{
              width: '100%',
              padding: collapsed ? 0 : undefined,
              background: 'rgba(255,255,255,0.08)',
              color: '#fff',
              borderColor: 'rgba(255,255,255,0.16)',
            }}
            title="Sign out"
            onClick={() => void logout()}
          >
            <LogOut size={14} />
            {!collapsed && 'Sign out'}
          </button>
        </div>
      </aside>

      <div className="main-column">
        <header className="topbar">
          <div className="topbar-left">
            <button
              className="btn btn-ghost btn-sm"
              onClick={toggleSidebar}
              aria-label="Toggle navigation"
              title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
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
