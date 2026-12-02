import React, { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  Archive,
  Camera,
  Check,
  Download,
  Edit3,
  Image as ImageIcon,
  Printer,
  RefreshCw,
  RotateCcw,
  Upload,
  X,
  ZoomIn,
} from 'lucide-react';
import {
  DIGITISATION_STAGE_LABELS,
  DIGITISATION_STAGES,
  FILE_ROLES,
  PHYSICAL_CONDITIONS,
  VISIBILITIES,
  type DigitisationStage,
} from '@herbarium/shared';
import { api, triggerDownload } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { AuthImage, Badge, EmptyState, ErrorBanner, Modal, PageHeader, Spinner } from '../components/Ui';

interface SpecimenDetail {
  id: string;
  accessionCode: string;
  herbariumId: string;
  herbarium: string;
  fieldNumber: string | null;
  commonName: string | null;
  description: string | null;
  morphology: Record<string, string> | null;
  currentIdentification: {
    identificationId: string;
    taxonId: string;
    scientificName: string;
    authorship: string | null;
    family: string | null;
    genus: string | null;
  } | null;
  collection: {
    eventDate: string | null;
    locality: string | null;
    region: string | null;
    habitat: string | null;
    altitudeM: number | null;
    coordinates: { latitude: number; longitude: number; precision: string } | null;
    coordinateUncertaintyM: number | null;
    environmentalNotes: string | null;
    collectors: string[];
  } | null;
  preservation: {
    method: string | null;
    date: string | null;
    physicalCondition: string | null;
    damageObservations: string | null;
    conservationNotes: string | null;
    lastInspectionDate: string | null;
  };
  visibility: string;
  restrictedCoordinates: boolean;
  recordStatus: 'active' | 'archived';
  archivedAt: string | null;
  archiveReason: string | null;
  availability: string;
  digitisationStatus?: DigitisationStage;
  digitisation?: {
    stage: DigitisationStage;
    submittedById: string | null;
    submittedAt: string | null;
    verifiedAt: string | null;
    publishedAt: string | null;
    notes: string | null;
  };
  version: number;
  pendingProposals: number;
  activeCodes: { scheme: string; codeValue: string }[];
  currentLocation: {
    unitId: string;
    code: string;
    name: string | null;
    type: string;
    path: { id: string; code: string; name: string | null; type: string }[];
  } | null;
  files: {
    id: string;
    role: string;
    category: string | null;
    caption: string | null;
    mimeType: string;
    sizeBytes: number;
    originalName: string;
    url: string;
  }[];
}

interface IdentificationRow {
  id: string;
  taxonId: string;
  scientificName: string;
  status: string;
  isCurrent: boolean;
  identifiedBy: { id: string; name: string } | null;
  reviewedBy: string | null;
  evidence: string | null;
  comments: string | null;
  identifiedOn: string | null;
  createdAt: string;
}

interface Taxon {
  id: string;
  scientificName: string;
  rank: string;
}

interface StorageUnit {
  id: string;
  code: string;
  name: string | null;
  type: string;
}

interface MovementRow {
  id: string;
  kind: string;
  reason: string | null;
  from: string | null;
  to: string | null;
  by: string | null;
  at: string;
}

export function SpecimenDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { user, hasPermission } = useAuth();
  const [tab, setTab] = useState<'overview' | 'ids' | 'files' | 'codes' | 'storage' | 'history'>('overview');

  const [spec, setSpec] = useState<SpecimenDetail | null>(null);
  const [ids, setIds] = useState<IdentificationRow[]>([]);
  const [movements, setMovements] = useState<MovementRow[]>([]);
  const [history, setHistory] = useState<{ id: string; action: string; actor: string | null; at: string }[]>([]);
  const [taxa, setTaxa] = useState<Taxon[]>([]);
  const [units, setUnits] = useState<StorageUnit[]>([]);
  const [quality, setQuality] = useState<{
    score: number;
    grade: string;
    errorCount: number;
    warningCount: number;
    exportReady: boolean;
    issues: { category: string; severity: 'error' | 'warning' | 'info'; message: string }[];
  } | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Modals
  const [editOpen, setEditOpen] = useState(false);
  const [editForm, setEditForm] = useState({
    commonName: '',
    fieldNumber: '',
    description: '',
    physicalCondition: '',
    visibility: 'private',
    restrictedCoordinates: false,
  });

  const [proposeTaxonId, setProposeTaxonId] = useState('');
  const [proposeEvidence, setProposeEvidence] = useState('');
  const [uploadRole, setUploadRole] = useState<(typeof FILE_ROLES)[number]>('main_photo');
  const [uploadCaption, setUploadCaption] = useState('');
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [transferUnitId, setTransferUnitId] = useState('');
  const [transferReason, setTransferReason] = useState('');
  const [archiveReason, setArchiveReason] = useState('');
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [previewFile, setPreviewFile] = useState<SpecimenDetail['files'][number] | null>(null);

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setError(null);
    try {
      const [sRes, idRes] = await Promise.all([
        api.get<{ data: SpecimenDetail }>(`/specimens/${id}`),
        api.get<{ data: IdentificationRow[] }>(`/specimens/${id}/identifications`),
      ]);
      setSpec(sRes.data);
      setIds(idRes.data);
      if (hasPermission('quality:read')) {
        api
          .get<{ data: typeof quality }>(`/specimens/${id}/quality`)
          .then((qRes) => setQuality(qRes.data))
          .catch(() => {});
      }
      setEditForm({
        commonName: sRes.data.commonName ?? '',
        fieldNumber: sRes.data.fieldNumber ?? '',
        description: sRes.data.description ?? '',
        physicalCondition: sRes.data.preservation.physicalCondition ?? '',
        visibility: sRes.data.visibility,
        restrictedCoordinates: sRes.data.restrictedCoordinates,
      });
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (tab === 'ids' && taxa.length === 0 && hasPermission('taxon:read')) {
      api.get<{ data: Taxon[] }>('/taxa', { pageSize: 100, status: 'accepted' }).then((r) => setTaxa(r.data)).catch(() => {});
    }
    if (tab === 'storage' && id) {
      api.get<{ data: typeof movements }>(`/specimens/${id}/movements`).then((r) => setMovements(r.data)).catch(() => {});
      if (hasPermission('storage:read')) {
        api.get<{ data: StorageUnit[] }>('/storage/units', { pageSize: 100 }).then((r) => setUnits(r.data)).catch(() => {});
      }
    }
    if (tab === 'history' && id) {
      api.get<{ data: typeof history }>(`/specimens/${id}/history`).then((r) => setHistory(r.data)).catch(() => {});
    }
  }, [tab, id, taxa.length, hasPermission]);

  const saveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!spec) return;
    setError(null);
    try {
      const body: Record<string, unknown> = {
        commonName: editForm.commonName || null,
        fieldNumber: editForm.fieldNumber || null,
        description: editForm.description || null,
        physicalCondition: editForm.physicalCondition || null,
        version: spec.version,
      };
      if (hasPermission('specimen:publish')) {
        body.visibility = editForm.visibility;
        body.restrictedCoordinates = editForm.restrictedCoordinates;
      }
      await api.patch(`/specimens/${spec.id}`, body);
      setEditOpen(false);
      setNotice('Specimen updated.');
      await load();
    } catch (err) {
      setError(err);
    }
  };

  const proposeId = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!spec || !proposeTaxonId) return;
    setError(null);
    try {
      await api.post(`/specimens/${spec.id}/identifications`, {
        taxonId: proposeTaxonId,
        evidence: proposeEvidence || null,
      });
      setProposeTaxonId('');
      setProposeEvidence('');
      setNotice('Identification proposal submitted.');
      await load();
    } catch (err) {
      setError(err);
    }
  };

  const reviewId = async (identId: string, action: 'approve' | 'reject') => {
    setError(null);
    try {
      await api.post(
        `/identifications/${identId}/${action}`,
        action === 'reject' ? { comment: 'Rejected during specimen review' } : {},
      );
      setNotice(`Identification ${action}d.`);
      await load();
    } catch (err) {
      setError(err);
    }
  };

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!spec || !uploadFile) return;
    setError(null);
    try {
      const fd = new FormData();
      fd.append('file', uploadFile);
      fd.append('role', uploadRole);
      if (uploadCaption.trim()) fd.append('caption', uploadCaption.trim());
      await api.upload(`/specimens/${spec.id}/files`, fd);
      setUploadFile(null);
      setUploadCaption('');
      setNotice('File uploaded.');
      await load();
    } catch (err) {
      setError(err);
    }
  };

  const handleRegenerateCode = async (scheme: 'qr' | 'code128') => {
    if (!spec) return;
    setError(null);
    try {
      await api.post(`/specimens/${spec.id}/codes`, { scheme });
      setNotice(`Regenerated ${scheme.toUpperCase()} code.`);
      await load();
    } catch (err) {
      setError(err);
    }
  };

  const handleTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!spec || !transferUnitId) return;
    setError(null);
    try {
      await api.post(`/specimens/${spec.id}/transfer`, {
        storageUnitId: transferUnitId,
        reason: transferReason || null,
      });
      setTransferReason('');
      setNotice('Specimen transferred.');
      await load();
      const r = await api.get<{ data: MovementRow[] }>(`/specimens/${spec.id}/movements`);
      setMovements(r.data);
    } catch (err) {
      setError(err);
    }
  };

  const handleArchive = async () => {
    if (!spec) return;
    setError(null);
    try {
      await api.post(`/specimens/${spec.id}/archive`, { reason: archiveReason });
      setArchiveOpen(false);
      setArchiveReason('');
      await load();
    } catch (err) {
      setError(err);
    }
  };

  const handleRestore = async () => {
    if (!spec) return;
    setError(null);
    try {
      await api.post(`/specimens/${spec.id}/restore`);
      await load();
    } catch (err) {
      setError(err);
    }
  };

  const transitionDigitisation = async (targetStage: DigitisationStage) => {
    if (!spec) return;
    setError(null);
    setNotice(null);
    try {
      await api.post(`/specimens/${spec.id}/digitisation/transition`, { targetStage });
      setNotice(`Digitisation stage updated to '${DIGITISATION_STAGE_LABELS[targetStage]}'.`);
      await load();
    } catch (err) {
      setError(err);
    }
  };

  if (loading) return <Spinner label="Loading specimen…" />;
  if (!spec) return <ErrorBanner error={error ?? 'Specimen not found'} />;

  const imageFiles = spec.files.filter((f) => f.mimeType.startsWith('image/'));
  const mainPhoto = imageFiles.find((f) => f.role === 'main_photo') ?? imageFiles[0] ?? null;
  const isHerbariumMember = Boolean(user?.herbariumIds.includes(spec.herbariumId));
  const canSeeStorageTab = isHerbariumMember && (hasPermission('storage:read') || hasPermission('specimen:move'));
  const canSeeHistoryTab = isHerbariumMember;

  return (
    <div className="stack">
      <PageHeader
        title={spec.currentIdentification?.scientificName ?? 'Unidentified Specimen'}
        subtitle={`${spec.accessionCode} · ${spec.herbarium}`}
        actions={
          <>
            {isHerbariumMember && hasPermission('label:print') && (
              <button
                className="btn btn-secondary"
                onClick={() => void triggerDownload(`/specimens/${spec.id}/label.pdf?scheme=both`, `${spec.accessionCode}-label.pdf`)}
              >
                <Printer size={15} /> Print Label
              </button>
            )}
            {isHerbariumMember && hasPermission('specimen:update') && spec.recordStatus === 'active' && (
              <button className="btn btn-secondary" onClick={() => setEditOpen(true)}>
                <Edit3 size={15} /> Edit
              </button>
            )}
            {isHerbariumMember && hasPermission('specimen:archive') &&
              (spec.recordStatus === 'active' ? (
                <button className="btn btn-danger" onClick={() => setArchiveOpen(true)}>
                  <Archive size={15} /> Archive
                </button>
              ) : (
                <button className="btn btn-primary" onClick={() => void handleRestore()}>
                  <RotateCcw size={15} /> Restore
                </button>
              ))}
          </>
        }
      />

      <ErrorBanner error={error} onDismiss={() => setError(null)} />
      {notice && (
        <div className="alert alert-success">
          <span>{notice}</span>
        </div>
      )}

      <div className="row" style={{ flexWrap: 'wrap' }}>
        <Badge tone={spec.recordStatus === 'active' ? 'green' : 'slate'}>{spec.recordStatus}</Badge>
        <Badge tone={spec.availability === 'in_collection' ? 'green' : spec.availability === 'on_loan' ? 'amber' : 'red'}>
          {spec.availability.replace('_', ' ')}
        </Badge>
        <Badge tone={spec.visibility === 'public' ? 'blue' : 'slate'}>visibility: {spec.visibility}</Badge>
        {spec.digitisationStatus && (
          <Badge tone={spec.digitisationStatus === 'published' || spec.digitisationStatus === 'digitised' ? 'green' : spec.digitisationStatus === 'metadata_verification' ? 'amber' : 'blue'}>
            digitisation: {DIGITISATION_STAGE_LABELS[spec.digitisationStatus]}
          </Badge>
        )}
        {spec.restrictedCoordinates && <Badge tone="amber">restricted coordinates</Badge>}
        {spec.pendingProposals > 0 && <Badge tone="amber">{spec.pendingProposals} pending ID(s)</Badge>}
      </div>

      <div className="tabs">
        <button className={`tab ${tab === 'overview' ? 'active' : ''}`} onClick={() => setTab('overview')}>Overview</button>
        <button className={`tab ${tab === 'ids' ? 'active' : ''}`} onClick={() => setTab('ids')}>Identifications ({ids.length})</button>
        <button className={`tab ${tab === 'files' ? 'active' : ''}`} onClick={() => setTab('files')}>Files &amp; Photos ({spec.files.length})</button>
        {isHerbariumMember && hasPermission('code:manage') && (
          <button className={`tab ${tab === 'codes' ? 'active' : ''}`} onClick={() => setTab('codes')}>QR &amp; Barcodes</button>
        )}
        {canSeeStorageTab && (
          <button className={`tab ${tab === 'storage' ? 'active' : ''}`} onClick={() => setTab('storage')}>Storage &amp; Movements</button>
        )}
        {canSeeHistoryTab && (
          <button className={`tab ${tab === 'history' ? 'active' : ''}`} onClick={() => setTab('history')}>Audit History</button>
        )}
      </div>

      {tab === 'overview' && (
        <div className="stack">
          {spec.digitisationStatus && hasPermission('digitisation:read') && isHerbariumMember && (
            <div className="card">
              <div className="card-header">
                <h3 className="card-title">Digitisation Pipeline</h3>
                <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                  {spec.recordStatus === 'active' && spec.digitisationStatus === 'not_digitised' && hasPermission('digitisation:manage') && (
                    <button className="btn btn-primary btn-sm" onClick={() => void transitionDigitisation('pending_digitisation')}>
                      Queue for Digitisation
                    </button>
                  )}
                  {spec.recordStatus === 'active' && spec.digitisationStatus === 'pending_digitisation' && hasPermission('digitisation:manage') && (
                    <button className="btn btn-primary btn-sm" onClick={() => void transitionDigitisation('photographing')}>
                      Start Photographing
                    </button>
                  )}
                  {spec.recordStatus === 'active' && spec.digitisationStatus === 'photographing' && hasPermission('digitisation:manage') && (
                    <button className="btn btn-primary btn-sm" onClick={() => void transitionDigitisation('metadata_verification')}>
                      Submit for Verification
                    </button>
                  )}
                  {spec.recordStatus === 'active' && spec.digitisationStatus === 'metadata_verification' && hasPermission('digitisation:verify') && spec.digitisation?.submittedById !== user?.id && (
                    <button className="btn btn-primary btn-sm" onClick={() => void transitionDigitisation('digitised')}>
                      Verify Metadata (Digitised)
                    </button>
                  )}
                  {spec.recordStatus === 'active' && spec.digitisationStatus === 'digitised' && hasPermission('digitisation:publish') && (
                    <button className="btn btn-primary btn-sm" onClick={() => void transitionDigitisation('published')}>
                      Publish Specimen
                    </button>
                  )}
                </div>
              </div>
              <div className="card-body row" style={{ flexWrap: 'wrap', gap: 8 }}>
                {DIGITISATION_STAGES.map((st, idx) => {
                  const curIdx = DIGITISATION_STAGES.indexOf(spec.digitisationStatus!);
                  const active = idx === curIdx;
                  const done = idx < curIdx;
                  return (
                    <Badge key={st} tone={active ? 'blue' : done ? 'green' : 'slate'}>
                      {idx + 1}. {DIGITISATION_STAGE_LABELS[st]}
                    </Badge>
                  );
                })}
                {spec.digitisationStatus === 'metadata_verification' && spec.digitisation?.submittedById === user?.id && (
                  <span className="text-sm muted">Submitted by you — requires another authorized verifier.</span>
                )}
              </div>
            </div>
          )}

          <div className="grid grid-3" style={{ alignItems: 'start' }}>
          <div className="card">
            <div className="card-header">
              <h3 className="card-title row"><Camera size={16} /> Specimen Photograph</h3>
              {imageFiles.length > 0 && (
                <button className="btn btn-ghost btn-sm" onClick={() => setTab('files')}>
                  All ({imageFiles.length})
                </button>
              )}
            </div>
            <div className="card-body stack">
              {mainPhoto ? (
                <>
                  <div
                    style={{ position: 'relative', cursor: 'pointer' }}
                    onClick={() => setPreviewFile(mainPhoto)}
                    title="Click to enlarge"
                  >
                    <AuthImage
                      path={`/files/${mainPhoto.id}`}
                      alt={mainPhoto.caption ?? spec.accessionCode}
                      style={{
                        width: '100%',
                        maxHeight: 320,
                        objectFit: 'cover',
                        borderRadius: 8,
                        border: '1px solid var(--border)',
                        display: 'block',
                      }}
                    />
                    <span
                      className="badge badge-slate"
                      style={{ position: 'absolute', right: 8, bottom: 8, background: 'rgba(255,255,255,0.9)' }}
                    >
                      <ZoomIn size={12} /> Enlarge
                    </span>
                  </div>
                  <div className="row-between text-sm">
                    <Badge tone="green">{mainPhoto.role.replace('_', ' ')}</Badge>
                    <span className="muted">{mainPhoto.caption ?? mainPhoto.originalName}</span>
                  </div>
                </>
              ) : (
                <div
                  style={{
                    border: '1px dashed var(--border-strong)',
                    borderRadius: 10,
                    padding: '32px 16px',
                    textAlign: 'center',
                    background: 'var(--bg-page)',
                  }}
                  className="stack"
                >
                  <ImageIcon size={32} className="muted" style={{ margin: '0 auto' }} />
                  <div style={{ fontWeight: 500 }}>No specimen photograph yet</div>
                  <div className="text-sm muted">
                    {isHerbariumMember && hasPermission('file:upload')
                      ? 'Upload a pressed sheet photograph (JPEG, PNG, or WebP) to represent this specimen.'
                      : 'No photograph has been attached to this specimen yet.'}
                  </div>
                  {isHerbariumMember && hasPermission('file:upload') && (
                    <div>
                      <button className="btn btn-secondary btn-sm" onClick={() => setTab('files')}>
                        <Upload size={14} /> Add Photograph
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="card">
            <div className="card-header"><h3 className="card-title">Botanical &amp; Preservation</h3></div>
            <div className="card-body stack">
              <div><div className="stat-label">Taxonomy</div>
                {spec.currentIdentification ? (
                  <div>
                    <span className="serif italic" style={{ fontSize: 17 }}>{spec.currentIdentification.scientificName}</span>{' '}
                    <span className="muted">{spec.currentIdentification.authorship}</span>
                    <div className="text-sm muted">
                      {spec.currentIdentification.family ?? '—'} · {spec.currentIdentification.genus ?? '—'}
                    </div>
                  </div>
                ) : (
                  <span className="muted">No approved identification yet</span>
                )}
              </div>
              <div><div className="stat-label">Common Name</div><div>{spec.commonName ?? '—'}</div></div>
              <div><div className="stat-label">Field Number</div><div className="mono">{spec.fieldNumber ?? '—'}</div></div>
              <div><div className="stat-label">Physical Condition</div><div>{spec.preservation.physicalCondition ?? '—'}</div></div>
              <div><div className="stat-label">Preservation Method</div><div>{spec.preservation.method ?? '—'}</div></div>
              <div>
                <div className="stat-label">Lab Storage Location</div>
                {spec.currentLocation ? (
                  <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
                    <Badge tone="green">
                      {spec.currentLocation.path.map((p) => p.code).join(' › ')}
                    </Badge>
                    <span className="text-sm muted">
                      ({spec.currentLocation.type}{spec.currentLocation.name ? `: ${spec.currentLocation.name}` : ''})
                    </span>
                  </div>
                ) : (
                  <span className="text-sm muted">Not currently shelved</span>
                )}
              </div>
              {spec.description && <div><div className="stat-label">Description</div><div>{spec.description}</div></div>}
            </div>
          </div>

          <div className="card">
            <div className="card-header"><h3 className="card-title">Collection Event</h3></div>
            <div className="card-body stack">
              {spec.collection ? (
                <>
                  <div><div className="stat-label">Date</div><div className="mono">{spec.collection.eventDate ?? '—'}</div></div>
                  <div><div className="stat-label">Region / Locality</div><div>{spec.collection.region ?? '—'} — {spec.collection.locality ?? '—'}</div></div>
                  <div><div className="stat-label">Habitat</div><div>{spec.collection.habitat ?? '—'}</div></div>
                  <div>
                    <div className="stat-label">Coordinates</div>
                    {spec.collection.coordinates ? (
                      <div className="mono text-sm">
                        {spec.collection.coordinates.latitude}, {spec.collection.coordinates.longitude}{' '}
                        <Badge tone="slate">{spec.collection.coordinates.precision}</Badge>
                      </div>
                    ) : (
                      <span className="muted">Withheld or not recorded</span>
                    )}
                  </div>
                  <div>
                    <div className="stat-label">Collectors</div>
                    <div>{spec.collection.collectors.length ? spec.collection.collectors.join(', ') : '—'}</div>
                  </div>
                </>
              ) : (
                <span className="muted">No collection event recorded.</span>
              )}
            </div>
          </div>
          </div>

          {quality && (
            <div className="card">
              <div className="card-header">
                <h3 className="card-title">Scientific Data Quality &amp; Validation</h3>
                <div className="row" style={{ gap: 8 }}>
                  <Badge tone={quality.exportReady ? 'green' : 'red'}>
                    {quality.score}/100 · {quality.grade} · {quality.exportReady ? 'Export ready' : `${quality.errorCount} error(s)`}
                  </Badge>
                  {isHerbariumMember && hasPermission('quality:validate') && (
                    <button
                      className="btn btn-secondary btn-sm"
                      onClick={() => void api.post('/quality/validate', { specimenId: spec.id }).then(() => load()).catch(setError)}
                    >
                      Re-validate
                    </button>
                  )}
                </div>
              </div>
              <div className="card-body">
                {quality.issues.length === 0 ? (
                  <div className="text-sm muted">All 6 scientific validation checks passed (taxon, date, coordinates, collector, duplicates, metadata).</div>
                ) : (
                  <div className="stack" style={{ gap: 6 }}>
                    {quality.issues.map((iss, idx) => (
                      <div key={idx} className="row text-sm" style={{ gap: 8 }}>
                        <Badge tone={iss.severity === 'error' ? 'red' : iss.severity === 'warning' ? 'amber' : 'slate'}>
                          {iss.category.replace('_', ' ')}
                        </Badge>
                        <span>{iss.message}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'ids' && (
        <div className="stack">
          {isHerbariumMember && hasPermission('identification:propose') && (
            <div className="card">
              <div className="card-header"><h3 className="card-title">Propose Identification</h3></div>
              <form className="card-body grid grid-2" onSubmit={proposeId}>
                <label className="field">
                  <span className="field-label">Taxon *</span>
                  <select className="select" required value={proposeTaxonId} onChange={(e) => setProposeTaxonId(e.target.value)}>
                    <option value="">Select accepted taxon…</option>
                    {taxa.map((t) => (
                      <option key={t.id} value={t.id}>{t.scientificName} ({t.rank})</option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span className="field-label">Evidence / Notes</span>
                  <input className="input" value={proposeEvidence} onChange={(e) => setProposeEvidence(e.target.value)} />
                </label>
                <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'flex-end' }}>
                  <button className="btn btn-primary" type="submit">Submit Proposal</button>
                </div>
              </form>
            </div>
          )}

          <div className="card">
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr><th>Taxon</th><th>Status</th><th>Proposed By</th><th>Reviewed By</th><th>Actions</th></tr>
                </thead>
                <tbody>
                  {ids.map((row) => (
                    <tr key={row.id}>
                      <td>
                        <span className="serif italic">{row.scientificName}</span>
                        {row.isCurrent && <Badge tone="green">Current</Badge>}
                        {row.evidence && <div className="text-sm muted">{row.evidence}</div>}
                      </td>
                      <td>
                        <Badge tone={row.status === 'approved' ? 'green' : row.status === 'proposed' ? 'amber' : 'red'}>
                          {row.status}
                        </Badge>
                      </td>
                      <td>{row.identifiedBy?.name ?? '—'}</td>
                      <td>{row.reviewedBy ?? '—'}</td>
                      <td>
                        {row.status === 'proposed' && isHerbariumMember && hasPermission('identification:review') && row.identifiedBy?.id !== user?.id && (
                          <div className="row">
                            <button className="btn btn-primary btn-sm" onClick={() => void reviewId(row.id, 'approve')}>
                              <Check size={13} /> Approve
                            </button>
                            <button className="btn btn-danger btn-sm" onClick={() => void reviewId(row.id, 'reject')}>
                              <X size={13} /> Reject
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'files' && (
        <div className="stack">
          {isHerbariumMember && hasPermission('file:upload') && (
            <div className="card">
              <div className="card-header"><h3 className="card-title">Upload Photo or Attachment</h3></div>
              <form className="card-body grid grid-3" onSubmit={handleUpload} style={{ alignItems: 'end' }}>
                <label className="field">
                  <span className="field-label">Role</span>
                  <select className="select" value={uploadRole} onChange={(e) => setUploadRole(e.target.value as typeof uploadRole)}>
                    {FILE_ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
                  </select>
                </label>
                <label className="field">
                  <span className="field-label">Caption</span>
                  <input className="input" value={uploadCaption} onChange={(e) => setUploadCaption(e.target.value)} />
                </label>
                <label className="field">
                  <span className="field-label">File (JPEG, PNG, WebP, or PDF for attachments) *</span>
                  <input className="input" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" required onChange={(e) => setUploadFile(e.target.files?.[0] ?? null)} />
                </label>
                <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'flex-end' }}>
                  <button className="btn btn-primary" type="submit"><Upload size={15} /> Upload</button>
                </div>
              </form>
            </div>
          )}

          {spec.files.length === 0 ? (
            <EmptyState
              title="No photos or attachments yet"
              description="Uploaded specimen images and attachments will appear here."
            />
          ) : (
            <div className="grid grid-3">
              {spec.files.map((f) => (
                <div className="card" key={f.id}>
                  <div className="card-body stack">
                    {f.mimeType.startsWith('image/') && (
                      <div style={{ cursor: 'pointer' }} onClick={() => setPreviewFile(f)} title="Click to enlarge">
                        <AuthImage path={`/files/${f.id}`} alt={f.originalName} style={{ width: '100%', height: 220, objectFit: 'cover', borderRadius: 8 }} />
                      </div>
                    )}
                    <div className="row-between">
                      <Badge tone={f.role === 'main_photo' ? 'green' : 'slate'}>{f.role.replace('_', ' ')}</Badge>
                      <button className="btn btn-ghost btn-sm" onClick={() => void triggerDownload(`/files/${f.id}`, f.originalName)}>
                        <Download size={14} /> Download
                      </button>
                    </div>
                    <div className="text-sm">{f.caption ?? f.originalName}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'codes' && (
        <div className="grid grid-2">
          {(['qr', 'code128'] as const).map((scheme) => {
            const code = spec.activeCodes.find((c) => c.scheme === scheme);
            return (
              <div className="card" key={scheme}>
                <div className="card-header">
                  <h3 className="card-title">{scheme === 'qr' ? 'QR Code' : 'Code 128 Barcode'}</h3>
                  <button className="btn btn-secondary btn-sm" onClick={() => void handleRegenerateCode(scheme)}>
                    <RefreshCw size={14} /> Regenerate
                  </button>
                </div>
                <div className="card-body stack" style={{ alignItems: 'center' }}>
                  <AuthImage path={`/specimens/${spec.id}/codes/${scheme}/image`} alt={`${scheme} code`} style={{ maxWidth: 220 }} />
                  <div className="mono text-sm">{code?.codeValue ?? '—'}</div>
                  {scheme === 'qr' && code?.codeValue && (
                    <Link to={`/s/${code.codeValue}`} className="text-sm">Open public QR page →</Link>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {tab === 'storage' && (
        <div className="stack">
          <div className="card">
            <div className="card-header"><h3 className="card-title">Current Lab Storage Location</h3></div>
            <div className="card-body">
              {spec.currentLocation ? (
                <div className="row" style={{ flexWrap: 'wrap' }}>
                  <Badge tone="green">
                    {spec.currentLocation.path.map((p) => `${p.type}: ${p.code}`).join(' › ')}
                  </Badge>
                  {spec.currentLocation.name && <span className="text-sm muted">{spec.currentLocation.name}</span>}
                </div>
              ) : (
                <span className="text-sm muted">Not currently assigned to any storage unit.</span>
              )}
            </div>
          </div>

          {hasPermission('specimen:move') && (
            <div className="card">
              <div className="card-header"><h3 className="card-title">Transfer Specimen</h3></div>
              <form className="card-body grid grid-3" onSubmit={handleTransfer} style={{ alignItems: 'end' }}>
                <label className="field">
                  <span className="field-label">Destination Storage Unit *</span>
                  <select className="select" required value={transferUnitId} onChange={(e) => setTransferUnitId(e.target.value)}>
                    <option value="">Select unit…</option>
                    {units.map((u) => <option key={u.id} value={u.id}>{u.code} {u.name ? `— ${u.name}` : ''}</option>)}
                  </select>
                </label>
                <label className="field">
                  <span className="field-label">Reason</span>
                  <input className="input" value={transferReason} onChange={(e) => setTransferReason(e.target.value)} />
                </label>
                <button className="btn btn-primary" type="submit">Transfer</button>
              </form>
            </div>
          )}
          <div className="card">
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Event</th><th>From</th><th>To</th><th>Reason</th><th>Moved By</th><th>At</th></tr></thead>
                <tbody>
                  {movements.length === 0 ? (
                    <tr><td colSpan={6} className="muted text-sm">No storage movements recorded yet.</td></tr>
                  ) : (
                    movements.map((m) => (
                      <tr key={m.id}>
                        <td><Badge tone="slate">{m.kind.replace(/_/g, ' ')}</Badge></td>
                        <td className="mono">{m.from ?? '—'}</td>
                        <td className="mono">{m.to ?? '—'}</td>
                        <td>{m.reason ?? '—'}</td>
                        <td>{m.by ?? '—'}</td>
                        <td className="text-sm muted">{m.at ? new Date(m.at).toLocaleString() : '—'}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'history' && (
        <div className="card">
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Action</th><th>Actor</th><th>Timestamp</th></tr></thead>
              <tbody>
                {history.map((h) => (
                  <tr key={h.id}>
                    <td className="mono">{h.action}</td>
                    <td>{h.actor ?? 'System'}</td>
                    <td className="text-sm muted">{new Date(h.at).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Modal title="Edit Specimen" open={editOpen} onClose={() => setEditOpen(false)}>
        <form className="stack" onSubmit={saveEdit}>
          <label className="field">
            <span className="field-label">Common Name</span>
            <input className="input" value={editForm.commonName} onChange={(e) => setEditForm({ ...editForm, commonName: e.target.value })} />
          </label>
          <label className="field">
            <span className="field-label">Field Number</span>
            <input className="input" value={editForm.fieldNumber} onChange={(e) => setEditForm({ ...editForm, fieldNumber: e.target.value })} />
          </label>
          <label className="field">
            <span className="field-label">Physical Condition</span>
            <select className="select" value={editForm.physicalCondition} onChange={(e) => setEditForm({ ...editForm, physicalCondition: e.target.value })}>
              <option value="">Not recorded</option>
              {PHYSICAL_CONDITIONS.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
          {hasPermission('specimen:publish') && (
            <>
              <label className="field">
                <span className="field-label">Visibility</span>
                <select className="select" value={editForm.visibility} onChange={(e) => setEditForm({ ...editForm, visibility: e.target.value })}>
                  {VISIBILITIES.map((v) => <option key={v} value={v}>{v}</option>)}
                </select>
              </label>
              <label className="row" style={{ cursor: 'pointer' }}>
                <input type="checkbox" checked={editForm.restrictedCoordinates} onChange={(e) => setEditForm({ ...editForm, restrictedCoordinates: e.target.checked })} />
                <span>Restrict exact coordinates</span>
              </label>
            </>
          )}
          <label className="field">
            <span className="field-label">Description</span>
            <textarea className="textarea" value={editForm.description} onChange={(e) => setEditForm({ ...editForm, description: e.target.value })} />
          </label>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setEditOpen(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Save Changes</button>
          </div>
        </form>
      </Modal>

      <Modal
        title="Archive Specimen"
        open={archiveOpen}
        onClose={() => setArchiveOpen(false)}
        footer={
          <>
            <button className="btn btn-secondary" onClick={() => setArchiveOpen(false)}>Cancel</button>
            <button className="btn btn-danger" disabled={archiveReason.trim().length < 3} onClick={() => void handleArchive()}>
              Confirm Archive
            </button>
          </>
        }
      >
        <label className="field">
          <span className="field-label">Archive Reason (min 3 characters) *</span>
          <textarea className="textarea" value={archiveReason} onChange={(e) => setArchiveReason(e.target.value)} />
        </label>
      </Modal>

      <Modal
        title={previewFile?.caption ?? previewFile?.originalName ?? 'Specimen Photograph'}
        open={Boolean(previewFile)}
        onClose={() => setPreviewFile(null)}
      >
        {previewFile && (
          <div className="stack">
            <AuthImage
              path={`/files/${previewFile.id}`}
              alt={previewFile.originalName}
              style={{ width: '100%', maxHeight: '70vh', objectFit: 'contain', borderRadius: 8 }}
            />
            <div className="row-between">
              <Badge tone="slate">{previewFile.role.replace('_', ' ')}</Badge>
              <button className="btn btn-secondary btn-sm" onClick={() => void triggerDownload(`/files/${previewFile.id}`, previewFile.originalName)}>
                <Download size={14} /> Download original
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
