import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Download, Plus, Printer, QrCode, Search } from 'lucide-react';
import { DIGITISATION_STAGE_LABELS, DIGITISATION_STAGES, VISIBILITIES, type DigitisationStage } from '@herbarium/shared';
import { api, triggerDownload } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { ScanCodeModal } from '../components/ScanCodeModal';
import { AuthImage, Badge, EmptyState, ErrorBanner, PageHeader, Pagination, Spinner } from '../components/Ui';

interface SpecimenRow {
  id: string;
  accessionCode: string;
  scientificName: string | null;
  family: string | null;
  commonName: string | null;
  herbarium: string;
  collectionDate: string | null;
  region: string | null;
  locality: string | null;
  visibility: string;
  recordStatus: string;
  availability: string;
  physicalCondition: string | null;
  digitisationStatus?: DigitisationStage;
  mainPhotoId: string | null;
}

export function SpecimensPage() {
  const { hasPermission } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [scanOpen, setScanOpen] = useState(false);
  const [q, setQ] = useState(searchParams.get('q') ?? '');
  const [recordStatus, setRecordStatus] = useState(searchParams.get('recordStatus') ?? 'active');
  const [identification, setIdentification] = useState(searchParams.get('identification') ?? '');
  const [digitisationStatus, setDigitisationStatus] = useState(searchParams.get('digitisationStatus') ?? '');
  const [visibility, setVisibility] = useState(searchParams.get('visibility') ?? '');
  const [sort, setSort] = useState(searchParams.get('sort') ?? 'accession');
  const [order, setOrder] = useState<'asc' | 'desc'>((searchParams.get('order') as 'asc' | 'desc') ?? 'desc');
  const [page, setPage] = useState(Number(searchParams.get('page') ?? 1));

  const [rows, setRows] = useState<SpecimenRow[]>([]);
  const [meta, setMeta] = useState({ page: 1, pageSize: 25, total: 0, totalPages: 1 });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  const queryParams = {
    q: q.trim() || undefined,
    recordStatus,
    identification: identification || undefined,
    digitisationStatus: digitisationStatus || undefined,
    visibility: visibility || undefined,
    sort,
    order,
    page,
    pageSize: 25,
  };

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    api
      .get<{ data: SpecimenRow[]; meta: typeof meta }>('/specimens', queryParams)
      .then((res) => {
        if (!active) return;
        setRows(res.data);
        setMeta(res.meta);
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
  }, [q, recordStatus, identification, digitisationStatus, visibility, sort, order, page]);

  const applySearch = (e: React.FormEvent) => {
    e.preventDefault();
    setPage(1);
    const next = new URLSearchParams();
    if (q.trim()) next.set('q', q.trim());
    setSearchParams(next);
  };

  const toggleSelect = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const printBatchLabels = async () => {
    if (selected.size === 0) return;
    try {
      await triggerDownload('/labels', 'specimen-labels.pdf', {
        method: 'POST',
        body: { specimenIds: [...selected], scheme: 'both' },
      });
    } catch (err) {
      setError(err);
    }
  };

  const exportCsv = async () => {
    try {
      await triggerDownload('/specimens/export.csv', 'specimens.csv', { query: queryParams });
    } catch (err) {
      setError(err);
    }
  };

  const availabilityTone = (a: string) =>
    a === 'in_collection' ? 'green' : a === 'on_loan' ? 'amber' : 'red';

  return (
    <div className="stack">
      <PageHeader
        title="Specimens"
        subtitle="Browse, filter, export, and manage herbarium specimens"
        actions={
          <>
            <button className="btn btn-tonal" onClick={() => setScanOpen(true)}>
              <QrCode size={15} /> Scan Code
            </button>
            {hasPermission('label:print') && selected.size > 0 && (
              <button className="btn btn-secondary" onClick={() => void printBatchLabels()}>
                <Printer size={15} /> Print {selected.size} Label(s)
              </button>
            )}
            {hasPermission('specimen:export') && (
              <button className="btn btn-secondary" onClick={() => void exportCsv()}>
                <Download size={15} /> Export CSV
              </button>
            )}
            {hasPermission('specimen:create') && (
              <Link to="/specimens/new" className="btn btn-primary">
                <Plus size={15} /> New Specimen
              </Link>
            )}
          </>
        }
      />

      <ErrorBanner error={error} onDismiss={() => setError(null)} />

      <div className="card">
        <div className="card-body">
          <form onSubmit={applySearch} className="grid grid-4" style={{ alignItems: 'end' }}>
            <label className="field">
              <span className="field-label">Search</span>
              <div className="row" style={{ position: 'relative' }}>
                <Search size={14} className="muted" style={{ position: 'absolute', left: 10 }} />
                <input
                  className="input"
                  style={{ paddingLeft: 30 }}
                  value={q}
                  onChange={(e) => {
                    setQ(e.target.value);
                    setPage(1);
                  }}
                  placeholder="Accession, taxon, locality…"
                />
              </div>
            </label>

            <label className="field">
              <span className="field-label">Identification &amp; Digitisation</span>
              <div className="row">
                <select
                  className="select"
                  value={identification}
                  onChange={(e) => {
                    setIdentification(e.target.value);
                    setPage(1);
                  }}
                >
                  <option value="">All ID states</option>
                  <option value="identified">Identified</option>
                  <option value="pending">Pending review</option>
                  <option value="unidentified">Unidentified</option>
                </select>
                <select
                  className="select"
                  value={digitisationStatus}
                  onChange={(e) => {
                    setDigitisationStatus(e.target.value);
                    setPage(1);
                  }}
                >
                  <option value="">All digitisation</option>
                  {DIGITISATION_STAGES.map((st) => (
                    <option key={st} value={st}>{DIGITISATION_STAGE_LABELS[st]}</option>
                  ))}
                </select>
              </div>
            </label>

            <label className="field">
              <span className="field-label">Visibility &amp; Status</span>
              <div className="row">
                <select
                  className="select"
                  value={visibility}
                  onChange={(e) => {
                    setVisibility(e.target.value);
                    setPage(1);
                  }}
                >
                  <option value="">Any visibility</option>
                  {VISIBILITIES.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
                <select
                  className="select"
                  value={recordStatus}
                  onChange={(e) => {
                    setRecordStatus(e.target.value);
                    setPage(1);
                  }}
                >
                  <option value="active">Active</option>
                  <option value="archived">Archived</option>
                  <option value="all">All</option>
                </select>
              </div>
            </label>

            <label className="field">
              <span className="field-label">Sort</span>
              <div className="row">
                <select className="select" value={sort} onChange={(e) => setSort(e.target.value)}>
                  <option value="accession">Accession</option>
                  <option value="scientificName">Scientific Name</option>
                  <option value="collectionDate">Collection Date</option>
                  <option value="createdAt">Created</option>
                </select>
                <select
                  className="select"
                  style={{ width: 95 }}
                  value={order}
                  onChange={(e) => setOrder(e.target.value as 'asc' | 'desc')}
                >
                  <option value="desc">Desc</option>
                  <option value="asc">Asc</option>
                </select>
              </div>
            </label>
          </form>
        </div>
      </div>

      {loading ? (
        <Spinner />
      ) : rows.length === 0 ? (
        <EmptyState title="No specimens found" description="Try adjusting your search or filter criteria." />
      ) : (
        <div className="card">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  {hasPermission('label:print') && <th style={{ width: 34 }} />}
                  <th style={{ width: 58 }}>Photo</th>
                  <th>Accession</th>
                  <th>Scientific Name</th>
                  <th>Family</th>
                  <th>Collection</th>
                  <th>Digitisation</th>
                  <th>Availability</th>
                  <th>Visibility</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    {hasPermission('label:print') && (
                      <td>
                        <input
                          type="checkbox"
                          checked={selected.has(r.id)}
                          onChange={() => toggleSelect(r.id)}
                          aria-label={`Select ${r.accessionCode}`}
                        />
                      </td>
                    )}
                    <td>
                      <Link to={`/specimens/${r.id}`}>
                        {r.mainPhotoId ? (
                          <AuthImage
                            path={`/files/${r.mainPhotoId}`}
                            alt={r.scientificName ?? r.accessionCode}
                            style={{ width: 42, height: 42, objectFit: 'cover', borderRadius: 6, border: '1px solid var(--border)', display: 'block' }}
                          />
                        ) : (
                          <div
                            style={{
                              width: 42,
                              height: 42,
                              borderRadius: 6,
                              border: '1px dashed var(--border-strong)',
                              background: 'var(--bg-page)',
                              display: 'grid',
                              placeItems: 'center',
                              fontSize: 10,
                            }}
                            className="muted"
                          >
                            —
                          </div>
                        )}
                      </Link>
                    </td>
                    <td>
                      <Link to={`/specimens/${r.id}`} className="mono" style={{ fontWeight: 600 }}>
                        {r.accessionCode}
                      </Link>
                      {r.recordStatus === 'archived' && (
                        <div style={{ marginTop: 2 }}>
                          <Badge tone="slate">archived</Badge>
                        </div>
                      )}
                    </td>
                    <td>
                      <span className="serif italic" style={{ fontSize: 15 }}>
                        {r.scientificName ?? <span className="muted">Unidentified</span>}
                      </span>
                      {r.commonName && <div className="text-sm muted">{r.commonName}</div>}
                    </td>
                    <td>{r.family ?? '—'}</td>
                    <td>
                      <div>{r.region ?? r.locality ?? '—'}</div>
                      {r.collectionDate && <div className="text-sm muted mono">{r.collectionDate}</div>}
                    </td>
                    <td>
                      {r.digitisationStatus ? (
                        <Badge tone={r.digitisationStatus === 'published' || r.digitisationStatus === 'digitised' ? 'green' : r.digitisationStatus === 'metadata_verification' ? 'amber' : r.digitisationStatus === 'not_digitised' ? 'slate' : 'blue'}>
                          {DIGITISATION_STAGE_LABELS[r.digitisationStatus] ?? r.digitisationStatus}
                        </Badge>
                      ) : '—'}
                    </td>
                    <td>
                      <Badge tone={availabilityTone(r.availability)}>
                        {r.availability.replace('_', ' ')}
                      </Badge>
                    </td>
                    <td>
                      <Badge tone={r.visibility === 'public' ? 'blue' : 'slate'}>{r.visibility}</Badge>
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

      <ScanCodeModal
        open={scanOpen}
        onClose={() => setScanOpen(false)}
        onResolved={(res) => navigate(`/specimens/${res.specimenId}`)}
      />
    </div>
  );
}
