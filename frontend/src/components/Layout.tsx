import React, { useEffect, useMemo, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  Archive,
  BarChart3,
  Bell,
  Building2,
  Camera,
  CheckCircle2,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Compass,
  Download,
  FileSpreadsheet,
  FlaskConical,
  FolderKanban,
  Layers,
  Leaf,
  LogOut,
  MapPin,
  Menu,
  Microscope,
  PlusCircle,
  QrCode,
  Search,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Thermometer,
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
  perm?: Permission | Permission[];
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
  icon: React.ReactNode;
  subsections: NavSubsection[];
}

const NAV_SECTIONS: NavSection[] = [
  {
    id: 'overview',
    label: 'Overview',
    icon: <Activity size={18} />,
    subsections: [
      {
        id: 'overview-workspace',
        label: 'Workspace',
        items: [
          { to: '/', label: 'Dashboard', icon: <Activity size={15} />, end: true },
          { to: '/notifications', label: 'Notifications', icon: <Bell size={15} /> },
        ],
      },
    ],
  },
  {
    id: 'collection',
    label: 'Collection',
    icon: <Leaf size={18} />,
    subsections: [
      {
        id: 'collection-catalog',
        label: 'Catalog & Lookup',
        items: [
          { to: '/specimens', label: 'Specimens', icon: <Leaf size={15} />, perm: 'specimen:read', end: true },
          { to: '/specimens/new', label: 'Register Specimen', icon: <PlusCircle size={15} />, perm: 'specimen:create' },
          { to: '/search', label: 'Query Builder', icon: <SlidersHorizontal size={15} />, perm: 'specimen:read' },
          { to: '/scan', label: 'QR & Barcode Scan', icon: <QrCode size={15} />, perm: 'specimen:read' },
        ],
      },
      {
        id: 'collection-taxonomy',
        label: 'Taxonomy & QA',
        items: [
          { to: '/digitisation', label: 'Digitisation', icon: <Camera size={15} />, perm: 'digitisation:read' },
          { to: '/quality', label: 'Data Quality', icon: <CheckCircle2 size={15} />, perm: 'quality:read' },
          { to: '/taxonomy', label: 'Taxonomy', icon: <Microscope size={15} />, perm: 'taxon:read' },
          { to: '/identifications', label: 'ID Review Queue', icon: <CheckSquare size={15} />, perm: 'identification:review' },
        ],
      },
    ],
  },
  {
    id: 'operations',
    label: 'Operations',
    icon: <Layers size={18} />,
    subsections: [
      {
        id: 'operations-curation',
        label: 'Curation & Monitoring',
        items: [
          { to: '/storage', label: 'Storage & Units', icon: <Archive size={15} />, perm: 'storage:read' },
          { to: '/conservation', label: 'Conservation', icon: <AlertTriangle size={15} />, perm: 'conservation:read' },
          { to: '/environment', label: 'Environment', icon: <Thermometer size={15} />, perm: 'environment:read' },
        ],
      },
      {
        id: 'operations-circulation',
        label: 'Circulation',
        items: [
          { to: '/loans', label: 'Loans', icon: <FileSpreadsheet size={15} />, perm: 'loan:read' },
        ],
      },
    ],
  },
  {
    id: 'research',
    label: 'Research',
    icon: <FlaskConical size={18} />,
    subsections: [
      {
        id: 'research-studies',
        label: 'Field & Studies',
        items: [
          { to: '/projects', label: 'Projects', icon: <FolderKanban size={15} />, perm: 'project:read' },
          { to: '/observations', label: 'Observations', icon: <FlaskConical size={15} />, perm: ['observation:create', 'observation:review'] },
        ],
      },
    ],
  },
  {
    id: 'intelligence',
    label: 'Intelligence',
    icon: <Compass size={18} />,
    subsections: [
      {
        id: 'intelligence-maps',
        label: 'Maps & Metrics',
        items: [
          { to: '/map', label: 'GIS Distribution', icon: <MapPin size={15} />, perm: 'gis:read' },
          { to: '/analytics', label: 'Analytics', icon: <BarChart3 size={15} />, perm: 'analytics:read' },
        ],
      },
      {
        id: 'intelligence-data',
        label: 'Reporting & Data',
        items: [
          { to: '/reports', label: 'Reports', icon: <Download size={15} />, perm: 'report:generate' },
          { to: '/exports', label: 'Darwin Core Export', icon: <Download size={15} />, perm: 'dataset:export' },
        ],
      },
    ],
  },
  {
    id: 'administration',
    label: 'Administration',
    icon: <Settings size={18} />,
    subsections: [
      {
        id: 'admin-access',
        label: 'Access & Structure',
        items: [
          { to: '/admin/users', label: 'Users & Roles', icon: <Users size={15} />, perm: 'user:read' },
          { to: '/admin/institutions', label: 'Institutions & Labs', icon: <Building2 size={15} />, perm: 'institution:read' },
        ],
      },
      {
        id: 'admin-compliance',
        label: 'Compliance',
        items: [
          { to: '/admin/audit', label: 'Audit Log', icon: <ShieldCheck size={15} />, perm: 'audit:read' },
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
  const { user, logout, hasPermission, hasAnyPermission } = useAuth();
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

  const visibleSections = useMemo(
    () =>
      NAV_SECTIONS.map((sec) => ({
        ...sec,
        subsections: sec.subsections
          .map((sub) => ({
            ...sub,
            items: sub.items.filter((item) => {
              if (!item.perm) return true;
              return Array.isArray(item.perm)
                ? hasAnyPermission(...item.perm)
                : hasPermission(item.perm);
            }),
          }))
          .filter((sub) => sub.items.length > 0),
      })).filter((sec) => sec.subsections.length > 0),
    [hasPermission, hasAnyPermission],
  );

  const routeSectionId = useMemo(() => {
    for (const sec of visibleSections) {
      if (sec.subsections.some((sub) => sub.items.some((item) => matchesPath(location.pathname, item)))) {
        return sec.id;
      }
    }
    return visibleSections[0]?.id ?? null;
  }, [visibleSections, location.pathname]);

  const [activeSectionId, setActiveSectionId] = useState<string | null>(routeSectionId);
  const [quickQuery, setQuickQuery] = useState('');
  const [unreadCount, setUnreadCount] = useState(0);
  const [scanOpen, setScanOpen] = useState(false);

  // Sync active section whenever the user navigates to a different area
  useEffect(() => {
    if (routeSectionId) setActiveSectionId(routeSectionId);
  }, [routeSectionId]);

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

  const activeSection = visibleSections.find((s) => s.id === activeSectionId) ?? null;

  const toggleMainRail = () => {
    if (window.innerWidth <= 820) {
      setMobileOpen((v) => !v);
    } else {
      setCollapsed((v) => !v);
    }
  };

  return (
    <div className="app-shell">
      {mobileOpen && <div className="sidebar-backdrop" onClick={() => setMobileOpen(false)} />}

      <div className={`nav-rail-shell ${mobileOpen ? 'open' : ''}`}>
        {/* Primary Sidebar: Main Sections (collapsible & always extendable) */}
        <aside className={`sidebar ${collapsed ? 'collapsed' : ''}`}>
          <div className="sidebar-brand">
            <div className="sidebar-brand-icon" title="Smart Herbarium">
              <Leaf size={18} />
            </div>
            {!collapsed && (
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="sidebar-brand-title">Smart Herbarium</div>
                <div className="sidebar-brand-sub">Collection Platform</div>
              </div>
            )}
            <button
              type="button"
              className="sidebar-toggle-btn"
              onClick={() => setCollapsed((v) => !v)}
              aria-label={collapsed ? 'Extend main sidebar' : 'Collapse main sidebar'}
              title={collapsed ? 'Extend sidebar' : 'Collapse sidebar'}
            >
              {collapsed ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
            </button>
          </div>

          <nav className="sidebar-nav">
            {visibleSections.map((section) => {
              const isActive = activeSectionId === section.id;
              const hasUnread =
                section.id === 'overview' && unreadCount > 0;
              return (
                <button
                  key={section.id}
                  type="button"
                  title={section.label}
                  className={`section-btn ${isActive ? 'active' : ''}`}
                  onClick={() =>
                    setActiveSectionId((cur) => (cur === section.id ? null : section.id))
                  }
                >
                  {section.icon}
                  {!collapsed && <span style={{ flex: 1 }}>{section.label}</span>}
                  {!collapsed && hasUnread && <Badge tone="amber">{unreadCount}</Badge>}
                  {collapsed && hasUnread && (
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
                </button>
              );
            })}
          </nav>

          <div style={{ padding: collapsed ? '12px 10px' : '12px 14px', borderTop: '1px solid rgba(255,255,255,0.08)' }}>
            {!collapsed && (
              <>
                <div style={{ fontSize: 13, fontWeight: 600 }}>{user?.fullName}</div>
                <div style={{ fontSize: 11, color: 'var(--text-on-dark-muted)', marginBottom: 8 }}>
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

        {/* Smaller Secondary Sidebar: Subsections shown ONLY when a Main Section is active */}
        {activeSection && (
          <aside className="sub-sidebar" aria-label={`${activeSection.label} subsections`}>
            <div className="sub-sidebar-header">
              <span className="sub-sidebar-title">{activeSection.label}</span>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                style={{ width: 28, height: 28, padding: 0 }}
                onClick={() => setActiveSectionId(null)}
                title="Close subsection panel"
                aria-label="Close subsection panel"
              >
                <X size={14} />
              </button>
            </div>
            <nav className="sub-sidebar-nav">
              {activeSection.subsections.map((sub) => (
                <div key={sub.id}>
                  <div className="sub-group-label">{sub.label}</div>
                  {sub.items.map((item) => (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      end={item.end}
                      className={({ isActive }) => `sub-nav-link ${isActive ? 'active' : ''}`}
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
              ))}
            </nav>
          </aside>
        )}
      </div>

      <div className="main-column">
        <header className="topbar">
          <div className="topbar-left">
            <button
              className="btn btn-ghost btn-sm"
              onClick={toggleMainRail}
              aria-label={collapsed ? 'Extend navigation' : 'Collapse navigation'}
              title={collapsed ? 'Extend navigation' : 'Collapse navigation'}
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
