import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Archive,
  BarChart3,
  Building2,
  CheckSquare,
  FileSpreadsheet,
  FolderKanban,
  Leaf,
  MapPin,
  QrCode,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { useAuth } from '../auth/AuthContext';
import { api } from '../api/client';
import { Badge, ErrorBanner, PageHeader, Spinner, StatCard } from '../components/Ui';

interface OverviewData {
  empty: boolean;
  specimens: {
    total: number;
    active: number;
    archived: number;
    awaitingIdentification: number;
    awaitingVerification: number;
    onLoan: number;
    missing: number;
    unlocated: number;
    needingConservation: number;
    inspectionDue: number;
  };
  digitisation?: {
    completed: number;
    published: number;
    awaitingVerification: number;
    completionPercent: number;
  };
  environment?: {
    openAlerts: number;
    criticalAlerts: number;
  };
  quality?: {
    checked: number;
    exportReady: number;
    averageScore: number | null;
  };
  loans: {
    byStatus: Record<string, number>;
    overdue: number;
  };
  storage: {
    units: number;
    totalCapacity: number | null;
    occupiedInCappedUnits: number;
    utilizationPercent: number | null;
  };
}

export function DashboardPage() {
  const { user, hasPermission } = useAuth();
  const [overview, setOverview] = useState<OverviewData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    if (!hasPermission('analytics:read')) return;
    let active = true;
    setLoading(true);
    api
      .get<{ data: OverviewData }>('/analytics/overview')
      .then((res) => {
        if (active) setOverview(res.data);
      })
      .catch((err) => {
        if (active) setError(err);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [hasPermission]);

  return (
    <div className="stack">
      <PageHeader
        title={`Welcome, ${user?.fullName ?? 'Researcher'}`}
        subtitle="Smart Herbarium collection overview and operational shortcuts"
        actions={
          <div className="row">
            {hasPermission('specimen:create') && (
              <Link to="/specimens/new" className="btn btn-primary">
                <Leaf size={15} /> Register specimen
              </Link>
            )}
            {hasPermission('specimen:read') && (
              <Link to="/scan" className="btn btn-secondary">
                <QrCode size={15} /> Scan code
              </Link>
            )}
          </div>
        }
      />

      <ErrorBanner error={error} onDismiss={() => setError(null)} />

      {hasPermission('analytics:read') ? (
        loading ? (
          <Spinner />
        ) : overview ? (
          <>
            {(hasPermission('specimen:read') || hasPermission('loan:read') || hasPermission('conservation:read')) && (
              <div className="grid grid-4">
                {hasPermission('specimen:read') && (
                  <StatCard
                    label="Active Specimens"
                    value={overview.specimens.active}
                    hint={`${overview.specimens.total} total (${overview.specimens.archived} archived)`}
                    icon={<Leaf size={18} />}
                  />
                )}
                {hasPermission('specimen:read') && (
                  <StatCard
                    label="Awaiting Verification"
                    value={overview.specimens.awaitingVerification}
                    hint={`${overview.specimens.awaitingIdentification} unidentified`}
                    icon={<CheckSquare size={18} />}
                  />
                )}
                {hasPermission('loan:read') && (
                  <StatCard
                    label="Loans & Overdue"
                    value={overview.specimens.onLoan}
                    hint={
                      overview.loans.overdue > 0
                        ? `${overview.loans.overdue} overdue loan(s)`
                        : 'No overdue loans'
                    }
                    icon={<FileSpreadsheet size={18} />}
                  />
                )}
                {hasPermission('conservation:read') && (
                  <StatCard
                    label="Conservation Attention"
                    value={overview.specimens.needingConservation}
                    hint={`${overview.specimens.inspectionDue} inspection(s) due`}
                    icon={<AlertTriangle size={18} />}
                  />
                )}
              </div>
            )}

            {(hasPermission('specimen:read') || hasPermission('loan:read')) && (
              <div className="grid grid-2">
                {hasPermission('specimen:read') && (
                  <div className="card">
                    <div className="card-header">
                      <h3 className="card-title">Collection Health</h3>
                    </div>
                    <div className="card-body stack">
                      {hasPermission('storage:read') && (
                        <>
                          <div className="row-between">
                            <span>Unlocated specimens (in collection)</span>
                            <Badge tone={overview.specimens.unlocated > 0 ? 'amber' : 'green'}>
                              {overview.specimens.unlocated}
                            </Badge>
                          </div>
                          <div className="row-between">
                            <span>Missing specimens</span>
                            <Badge tone={overview.specimens.missing > 0 ? 'red' : 'green'}>
                              {overview.specimens.missing}
                            </Badge>
                          </div>
                          <div className="row-between">
                            <span>Active storage units</span>
                            <span className="mono">{overview.storage.units}</span>
                          </div>
                          <div className="row-between">
                            <span>Capped storage utilization</span>
                            <span className="mono">
                              {overview.storage.utilizationPercent !== null
                                ? `${overview.storage.utilizationPercent}% (${overview.storage.occupiedInCappedUnits}/${overview.storage.totalCapacity})`
                                : 'Uncapped'}
                            </span>
                          </div>
                        </>
                      )}
                      {hasPermission('digitisation:read') && overview.digitisation && (
                        <div className="row-between">
                          <span>Collection digitisation progress</span>
                          <Link to="/digitisation">
                            <Badge tone="green">
                              {overview.digitisation.completionPercent}% ({overview.digitisation.completed}/{overview.specimens.active})
                            </Badge>
                          </Link>
                        </div>
                      )}
                      {hasPermission('environment:read') && overview.environment && (
                        <div className="row-between">
                          <span>Open environmental alerts</span>
                          <Link to="/environment">
                            <Badge tone={overview.environment.criticalAlerts > 0 ? 'red' : overview.environment.openAlerts > 0 ? 'amber' : 'green'}>
                              {overview.environment.openAlerts}
                            </Badge>
                          </Link>
                        </div>
                      )}
                      {hasPermission('quality:read') && overview.quality && (
                        <div className="row-between">
                          <span>Scientific data quality</span>
                          <Link to="/quality">
                            <Badge tone={overview.quality.averageScore != null && overview.quality.averageScore >= 75 ? 'green' : 'amber'}>
                              {overview.quality.averageScore != null ? `${overview.quality.averageScore}/100` : 'Unchecked'} · {overview.quality.exportReady} ready
                            </Badge>
                          </Link>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {hasPermission('loan:read') && (
                  <div className="card">
                    <div className="card-header">
                      <h3 className="card-title">Loan Pipeline</h3>
                    </div>
                    <div className="card-body stack">
                      {Object.keys(overview.loans.byStatus).length === 0 ? (
                        <span className="muted text-sm">No loans recorded yet.</span>
                      ) : (
                        Object.entries(overview.loans.byStatus).map(([status, count]) => (
                          <div className="row-between" key={status}>
                            <span style={{ textTransform: 'capitalize' }}>{status}</span>
                            <Badge tone={status === 'dispatched' && overview.loans.overdue > 0 ? 'amber' : 'slate'}>
                              {count}
                            </Badge>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </>
        ) : null
      ) : null}

      {user?.herbaria && user.herbaria.length > 0 && (
        <div className="card">
          <div className="card-header">
            <h3 className="card-title row"><MapPin size={16} /> Your Herbarium &amp; Lab Locations</h3>
          </div>
          <div className="card-body grid grid-2">
            {user.herbaria.map((h) => {
              const loc = h.location;
              const addressLine = [loc?.building, loc?.room, loc?.address, loc?.city, loc?.country]
                .filter(Boolean)
                .join(', ');
              return (
                <div
                  key={h.id}
                  style={{
                    padding: 14,
                    borderRadius: 12,
                    border: '1px solid var(--border)',
                    background: 'var(--md-sys-color-surface-container-low)',
                  }}
                  className="stack"
                >
                  <div className="row-between">
                    <strong>{h.name}</strong>
                    <Badge tone="green">{h.code}</Badge>
                  </div>
                  <div className="text-sm muted">{h.institution}</div>
                  <div className="text-sm">{addressLine || 'Lab address not yet configured'}</div>
                  {loc?.latitude != null && loc?.longitude != null && (
                    <div className="mono text-sm muted">
                      GPS: {loc.latitude}, {loc.longitude}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="card">
        <div className="card-header">
          <h3 className="card-title">Quick Workspace Shortcuts</h3>
        </div>
        <div className="card-body">
          <div className="grid grid-4">
            {hasPermission('specimen:read') && (
              <Link to="/specimens" className="btn btn-secondary">
                <Leaf size={15} /> Browse Specimens
              </Link>
            )}
            {hasPermission('gis:read') && (
              <Link to="/map" className="btn btn-secondary">
                <MapPin size={15} /> Distribution Map
              </Link>
            )}
            {hasPermission('storage:read') && (
              <Link to="/storage" className="btn btn-secondary">
                <Archive size={15} /> Storage Hierarchy
              </Link>
            )}
            {hasPermission('project:read') && (
              <Link to="/projects" className="btn btn-secondary">
                <FolderKanban size={15} /> Research Projects
              </Link>
            )}
            {hasPermission('user:read') && (
              <Link to="/admin/users" className="btn btn-secondary">
                <Users size={15} /> Users &amp; Roles
              </Link>
            )}
            {hasPermission('institution:read') && (
              <Link to="/admin/institutions" className="btn btn-secondary">
                <Building2 size={15} /> Institutions &amp; Labs
              </Link>
            )}
            {hasPermission('audit:read') && (
              <Link to="/admin/audit" className="btn btn-secondary">
                <ShieldCheck size={15} /> Audit Log
              </Link>
            )}
            {hasPermission('analytics:read') && (
              <Link to="/analytics" className="btn btn-secondary">
                <BarChart3 size={15} /> Analytics
              </Link>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
