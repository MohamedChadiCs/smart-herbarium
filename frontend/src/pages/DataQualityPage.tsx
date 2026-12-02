import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, CheckCircle2, Play, ShieldCheck } from 'lucide-react';
import { QUALITY_CATEGORIES, QUALITY_SEVERITIES, type QualityCategory } from '@herbarium/shared';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { Badge, EmptyState, ErrorBanner, PageHeader, Pagination, Spinner, StatCard } from '../components/Ui';

interface QualityOverview {
  totalChecked: number;
  exportReady: number;
  blockedForExport: number;
  averageScore: number | null;
  byGrade: { excellent: number; good: number; fair: number; poor: number };
  byCategory: Record<string, { total: number; errors: number; warnings: number }>;
}

interface QualityRow {
  specimenId: string;
  accessionCode: string;
  commonName: string | null;
  scientificName: string | null;
  herbarium: string;
  score: number;
  grade: 'excellent' | 'good' | 'fair' | 'poor';
  errorCount: number;
  warningCount: number;
  exportReady: boolean;
  issues: {
    category: QualityCategory;
    code: string;
    severity: 'error' | 'warning' | 'info';
    message: string;
    field: string;
  }[];
  checkedAt: string;
}

const CATEGORY_LABELS: Record<QualityCategory, string> = {
  scientific_name: 'Scientific names',
  collection_date: 'Collection dates',
  coordinates: 'Geographic coordinates',
  collector: 'Collector information',
  duplicates: 'Duplicate specimens',
  metadata: 'Missing metadata',
};

const gradeTone = (g: string): 'green' | 'blue' | 'amber' | 'red' =>
  g === 'excellent' ? 'green' : g === 'good' ? 'blue' : g === 'fair' ? 'amber' : 'red';

export function DataQualityPage() {
  const { user, hasPermission } = useAuth();
  const [herbariumId, setHerbariumId] = useState(user?.herbariumIds[0] ?? '');
  const [category, setCategory] = useState('');
  const [severity, setSeverity] = useState('');
  const [exportReady, setExportReady] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);

  const [overview, setOverview] = useState<QualityOverview | null>(null);
  const [rows, setRows] = useState<QualityRow[]>([]);
  const [meta, setMeta] = useState({ page: 1, pageSize: 25, total: 0, totalPages: 1 });
  const [running, setRunning] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = async (p = page) => {
    setLoading(true);
    setError(null);
    try {
      const hid = herbariumId || undefined;
      const [ovRes, listRes] = await Promise.all([
        api.get<{ data: QualityOverview }>('/quality/overview', { herbariumId: hid }),
        api.get<{ data: QualityRow[]; meta: typeof meta }>('/quality/issues', {
          herbariumId: hid,
          category: category || undefined,
          severity: severity || undefined,
          exportReady: exportReady || undefined,
          q: q.trim() || undefined,
          page: p,
          pageSize: 25,
        }),
      ]);
      setOverview(ovRes.data);
      setRows(listRes.data);
      setMeta(listRes.meta);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load(page);
  }, [herbariumId, category, severity, exportReady, q, page]);

  const runValidation = async () => {
    const targetHerb = herbariumId || user?.herbariumIds[0];
    if (!targetHerb) return;
    setRunning(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.post<{ data: { validated: number; exportReady: number; withErrors: number } }>(
        '/quality/validate',
        { herbariumId: targetHerb },
      );
      setNotice(
        `Validated ${res.data.validated} specimen(s): ${res.data.exportReady} export-ready, ${res.data.withErrors} with critical errors.`,
      );
      await load(1);
    } catch (err) {
      setError(err);
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="stack">
      <PageHeader
        title="Scientific Data Quality"
        subtitle="Validate scientific names, collection dates, coordinates, collectors, duplicates, and required metadata"
        actions={
          hasPermission('quality:validate') && (
            <button className="btn btn-primary" disabled={running} onClick={() => void runValidation()}>
              <Play size={15} /> {running ? 'Validating…' : 'Run Validation Audit'}
            </button>
          )
        }
      />

      <ErrorBanner error={error} onDismiss={() => setError(null)} />
      {notice && <div className="alert alert-success">{notice}</div>}

      {overview && (
        <>
          <div className="grid grid-4">
            <StatCard
              label="Average Quality Score"
              value={overview.averageScore != null ? `${overview.averageScore}/100` : '—'}
              hint={`${overview.totalChecked} specimen(s) audited`}
              icon={<ShieldCheck size={18} />}
            />
            <StatCard
              label="Export-Ready Records"
              value={overview.exportReady}
              hint="Zero critical scientific errors"
              icon={<CheckCircle2 size={18} />}
            />
            <StatCard
              label="Blocked by Errors"
              value={overview.blockedForExport}
              hint="Require scientific QA before strict export"
              icon={<AlertCircle size={18} />}
            />
            <StatCard
              label="Grade Distribution"
              value={`${overview.byGrade.excellent + overview.byGrade.good} good+`}
              hint={`${overview.byGrade.fair} fair · ${overview.byGrade.poor} poor`}
              icon={<ShieldCheck size={18} />}
            />
          </div>

          <div className="card">
            <div className="card-header">
              <h3 className="card-title">Validation Rules Breakdown (All 6 Scientific Checks)</h3>
            </div>
            <div className="card-body grid grid-3" style={{ gap: 12 }}>
              {QUALITY_CATEGORIES.map((cat) => {
                const stat = overview.byCategory[cat] ?? { total: 0, errors: 0, warnings: 0 };
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => { setCategory(category === cat ? '' : cat); setPage(1); }}
                    style={{
                      textAlign: 'left',
                      padding: 12,
                      borderRadius: 12,
                      border: `1px solid ${category === cat ? 'var(--md-sys-color-primary)' : 'var(--md-sys-color-outline-variant)'}`,
                      background: category === cat ? 'var(--md-sys-color-primary-container)' : 'var(--md-sys-color-surface-container-low)',
                      cursor: 'pointer',
                    }}
                  >
                    <div className="row-between">
                      <span style={{ fontWeight: 600 }}>{CATEGORY_LABELS[cat]}</span>
                      <Badge tone={stat.errors > 0 ? 'red' : stat.warnings > 0 ? 'amber' : 'green'}>
                        {stat.total}
                      </Badge>
                    </div>
                    <div className="text-sm muted" style={{ marginTop: 4 }}>
                      {stat.errors} error(s) · {stat.warnings} warning(s)
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </>
      )}

      <div className="card">
        <div className="card-body grid grid-4">
          <input
            className="input"
            value={q}
            onChange={(e) => { setQ(e.target.value); setPage(1); }}
            placeholder="Search accession, taxon…"
          />
          <select className="select" value={category} onChange={(e) => { setCategory(e.target.value); setPage(1); }}>
            <option value="">All 6 validation categories</option>
            {QUALITY_CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>)}
          </select>
          <select className="select" value={severity} onChange={(e) => { setSeverity(e.target.value); setPage(1); }}>
            <option value="">Any severity</option>
            {QUALITY_SEVERITIES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
          <select className="select" value={exportReady} onChange={(e) => { setExportReady(e.target.value); setPage(1); }}>
            <option value="">All export statuses</option>
            <option value="true">Export-ready only</option>
            <option value="false">Blocked (has errors)</option>
          </select>
        </div>
      </div>

      {loading ? (
        <Spinner />
      ) : rows.length === 0 ? (
        <EmptyState title="No validation results match your filters" description="Run a validation audit or clear the active filters." />
      ) : (
        <div className="card">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Specimen</th>
                  <th>Taxon</th>
                  <th>Score</th>
                  <th>Export Gate</th>
                  <th>Validation Issues</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.specimenId}>
                    <td>
                      <Link to={`/specimens/${r.specimenId}`} className="mono" style={{ fontWeight: 600 }}>
                        {r.accessionCode}
                      </Link>
                      <div className="text-sm muted">{r.herbarium}</div>
                    </td>
                    <td>
                      <div className="serif italic">{r.scientificName ?? <span className="muted">Unidentified</span>}</div>
                      {r.commonName && <div className="text-sm muted">{r.commonName}</div>}
                    </td>
                    <td>
                      <div className="row" style={{ gap: 6 }}>
                        <Badge tone={gradeTone(r.grade)}>{r.score}/100 · {r.grade}</Badge>
                      </div>
                    </td>
                    <td>
                      <Badge tone={r.exportReady ? 'green' : 'red'}>
                        {r.exportReady ? 'export ready' : `${r.errorCount} error(s)`}
                      </Badge>
                    </td>
                    <td>
                      {r.issues.length === 0 ? (
                        <span className="text-sm muted">All checks passed</span>
                      ) : (
                        <div className="stack" style={{ gap: 4 }}>
                          {r.issues.slice(0, 4).map((iss, idx) => (
                            <div key={idx} className="row text-sm" style={{ gap: 6 }}>
                              <Badge tone={iss.severity === 'error' ? 'red' : iss.severity === 'warning' ? 'amber' : 'slate'}>
                                {CATEGORY_LABELS[iss.category]}
                              </Badge>
                              <span>{iss.message}</span>
                            </div>
                          ))}
                          {r.issues.length > 4 && (
                            <Link to={`/specimens/${r.specimenId}`} className="text-sm">
                              +{r.issues.length - 4} more on specimen record
                            </Link>
                          )}
                        </div>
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
    </div>
  );
}
