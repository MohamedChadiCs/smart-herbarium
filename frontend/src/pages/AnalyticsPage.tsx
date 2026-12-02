import React, { useEffect, useState } from 'react';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { ErrorBanner, PageHeader, Spinner, StatCard } from '../components/Ui';

export function AnalyticsPage() {
  const { hasPermission } = useAuth();
  const canViewSpecimens = hasPermission('specimen:read');
  const [taxonomy, setTaxonomy] = useState<{
    recordedInCollection: { families: number; genera: number; species: number };
    identification: { activeSpecimens: number; identified: number; percent: number | null };
    specimensPerFamily: { taxonId: string; name: string; specimens: number }[];
  } | null>(null);
  const [collections, setCollections] = useState<{
    geographicCoverage: { specimensWithCoordinates: number; activeSpecimens: number; regions: number };
    specimensByRegion: { region: string; specimens: number }[];
    conditionCounts: Record<string, number>;
  } | null>(null);
  const [research, setResearch] = useState<{
    scope: string;
    activeMembers: number;
    publications: number;
    projectsByStatus: Record<string, number>;
    observationsByStatus: Record<string, number>;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    setLoading(true);
    if (canViewSpecimens) {
      Promise.all([
        api.get<{ data: typeof taxonomy }>('/analytics/taxonomy'),
        api.get<{ data: typeof collections }>('/analytics/collections'),
        api.get<{ data: typeof research }>('/analytics/research'),
      ])
        .then(([t, c, r]) => {
          setTaxonomy(t.data);
          setCollections(c.data);
          setResearch(r.data);
        })
        .catch(setError)
        .finally(() => setLoading(false));
    } else {
      api
        .get<{ data: typeof research }>('/analytics/research')
        .then((r) => setResearch(r.data))
        .catch(setError)
        .finally(() => setLoading(false));
    }
  }, [canViewSpecimens]);

  if (loading) return <Spinner label="Loading analytics…" />;

  const totalProjects = research ? Object.values(research.projectsByStatus).reduce((a, b) => a + b, 0) : 0;
  const totalObservations = research ? Object.values(research.observationsByStatus).reduce((a, b) => a + b, 0) : 0;

  return (
    <div className="stack">
      <PageHeader
        title="Analytics"
        subtitle={
          canViewSpecimens
            ? 'Live taxonomic, geographic, and research indicators'
            : 'Platform research activity and membership indicators'
        }
      />
      <ErrorBanner error={error} onDismiss={() => setError(null)} />

      {research && canViewSpecimens && taxonomy && collections && (
        <>
          <div className="grid grid-4">
            <StatCard
              label="Identified Rate"
              value={taxonomy.identification.percent !== null ? `${taxonomy.identification.percent}%` : '—'}
              hint={`${taxonomy.identification.identified} / ${taxonomy.identification.activeSpecimens} active`}
            />
            <StatCard
              label="Recorded Taxa"
              value={taxonomy.recordedInCollection.species}
              hint={`${taxonomy.recordedInCollection.families} families · ${taxonomy.recordedInCollection.genera} genera`}
            />
            <StatCard
              label="Georeferenced"
              value={collections.geographicCoverage.specimensWithCoordinates}
              hint={`${collections.geographicCoverage.regions} region(s)`}
            />
            <StatCard
              label="Research Output"
              value={research.publications}
              hint={`${research.activeMembers} active project member(s)`}
            />
          </div>

          <div className="grid grid-2">
            <div className="card">
              <div className="card-header"><h3 className="card-title">Top Families</h3></div>
              <div className="card-body stack" style={{ gap: 8 }}>
                {taxonomy.specimensPerFamily.length === 0 ? (
                  <span className="muted text-sm">No identified specimens yet.</span>
                ) : (
                  taxonomy.specimensPerFamily.map((f) => (
                    <div className="row-between text-sm" key={f.taxonId}>
                      <span>{f.name}</span>
                      <span className="mono">{f.specimens}</span>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="card">
              <div className="card-header"><h3 className="card-title">Specimens by Region</h3></div>
              <div className="card-body stack" style={{ gap: 8 }}>
                {collections.specimensByRegion.length === 0 ? (
                  <span className="muted text-sm">No collection regions recorded.</span>
                ) : (
                  collections.specimensByRegion.map((r) => (
                    <div className="row-between text-sm" key={r.region}>
                      <span>{r.region}</span>
                      <span className="mono">{r.specimens}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </>
      )}

      {research && !canViewSpecimens && (
        <>
          <div className="grid grid-3">
            <StatCard
              label="Research Projects"
              value={totalProjects}
              hint={`${research.activeMembers} active project member(s)`}
            />
            <StatCard
              label="Research Output"
              value={research.publications}
              hint="Published project outputs"
            />
            <StatCard
              label="Field Observations"
              value={totalObservations}
              hint="Recorded across research workflows"
            />
          </div>

          <div className="grid grid-2">
            <div className="card">
              <div className="card-header"><h3 className="card-title">Projects by Status</h3></div>
              <div className="card-body stack" style={{ gap: 8 }}>
                {Object.keys(research.projectsByStatus).length === 0 ? (
                  <span className="muted text-sm">No research projects recorded.</span>
                ) : (
                  Object.entries(research.projectsByStatus).map(([k, v]) => (
                    <div className="row-between text-sm" key={k}>
                      <span style={{ textTransform: 'capitalize' }}>{k.replace('_', ' ')}</span>
                      <span className="mono">{v}</span>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="card">
              <div className="card-header"><h3 className="card-title">Observations by Status</h3></div>
              <div className="card-body stack" style={{ gap: 8 }}>
                {Object.keys(research.observationsByStatus).length === 0 ? (
                  <span className="muted text-sm">No observations recorded.</span>
                ) : (
                  Object.entries(research.observationsByStatus).map(([k, v]) => (
                    <div className="row-between text-sm" key={k}>
                      <span style={{ textTransform: 'capitalize' }}>{k.replace('_', ' ')}</span>
                      <span className="mono">{v}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
