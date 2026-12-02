import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Camera, CheckCircle2, Globe, Layers, RotateCcw } from 'lucide-react';
import {
  DIGITISATION_STAGE_LABELS,
  DIGITISATION_STAGES,
  type DigitisationStage,
} from '@herbarium/shared';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { Badge, EmptyState, ErrorBanner, Modal, PageHeader, Pagination, Spinner, StatCard } from '../components/Ui';

interface SummaryData {
  totalActive: number;
  completedCount: number;
  completionPercent: number;
  publishedPercent: number;
  byStage: Record<DigitisationStage, number>;
  byHerbarium: {
    herbariumId: string;
    herbariumName: string;
    total: number;
    completedCount: number;
    completionPercent: number;
    byStage: Record<DigitisationStage, number>;
  }[];
}

interface QueueRow {
  id: string;
  accessionCode: string;
  commonName: string | null;
  scientificName: string | null;
  herbarium: string;
  stage: DigitisationStage;
  stageLabel: string;
  visibility: string;
  photoCount: number;
  submittedById: string | null;
  submittedBy: string | null;
  verifiedBy: string | null;
  notes: string | null;
  allowedTransitions: DigitisationStage[];
}

const stageTone = (s: DigitisationStage): 'slate' | 'amber' | 'blue' | 'green' => {
  if (s === 'published' || s === 'digitised') return 'green';
  if (s === 'metadata_verification') return 'amber';
  if (s === 'photographing' || s === 'pending_digitisation') return 'blue';
  return 'slate';
};

export function DigitisationPage() {
  const { user, hasPermission } = useAuth();
  const [summary, setSummary] = useState<SummaryData | null>(null);
  const [rows, setRows] = useState<QueueRow[]>([]);
  const [meta, setMeta] = useState({ page: 1, pageSize: 25, total: 0, totalPages: 1 });
  const [herbariumId, setHerbariumId] = useState('');
  const [stageFilter, setStageFilter] = useState<string>('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [noteModal, setNoteModal] = useState<{ specimenId: string; accessionCode: string; targetStage: DigitisationStage } | null>(null);
  const [noteText, setNoteText] = useState('');
  const [batchStage, setBatchStage] = useState<'pending_digitisation' | 'photographing' | 'metadata_verification'>('pending_digitisation');

  const load = async (p = page) => {
    setLoading(true);
    setError(null);
    try {
      const [sumRes, qRes] = await Promise.all([
        api.get<{ data: SummaryData }>('/digitisation/summary', {
          herbariumId: herbariumId || undefined,
        }),
        api.get<{ data: QueueRow[]; meta: typeof meta }>('/digitisation/queue', {
          herbariumId: herbariumId || undefined,
          stage: stageFilter || undefined,
          q: q.trim() || undefined,
          page: p,
          pageSize: 25,
        }),
      ]);
      setSummary(sumRes.data);
      setRows(qRes.data);
      setMeta(qRes.meta);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load(page);
  }, [herbariumId, stageFilter, q, page]);

  const runTransition = async (specimenId: string, targetStage: DigitisationStage, note?: string) => {
    setError(null);
    setNotice(null);
    try {
      await api.post(`/specimens/${specimenId}/digitisation/transition`, {
        targetStage,
        note: note?.trim() || null,
      });
      setNotice(`Moved specimen to '${DIGITISATION_STAGE_LABELS[targetStage]}'.`);
      setNoteModal(null);
      setNoteText('');
      await load(page);
    } catch (err) {
      setError(err);
    }
  };

  const handleStageButton = (r: QueueRow, target: DigitisationStage) => {
    const needsNote =
      (r.stage === 'metadata_verification' && (target === 'photographing' || target === 'pending_digitisation')) ||
      (r.stage === 'published' && target === 'digitised');
    if (needsNote) {
      setNoteModal({ specimenId: r.id, accessionCode: r.accessionCode, targetStage: target });
      setNoteText('');
      return;
    }
    void runTransition(r.id, target);
  };

  const runBatch = async () => {
    if (selected.size === 0) return;
    setError(null);
    setNotice(null);
    try {
      const res = await api.post<{ data: { updated: number } }>('/digitisation/batch', {
        specimenIds: [...selected],
        targetStage: batchStage,
      });
      setSelected(new Set());
      setNotice(`Updated ${res.data.updated} specimen(s) to '${DIGITISATION_STAGE_LABELS[batchStage]}'.`);
      await load(page);
    } catch (err) {
      setError(err);
    }
  };

  const toggleSelect = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="stack">
      <PageHeader
        title="Digitisation Workflow"
        subtitle="Track every specimen from imaging queue through metadata verification to publication"
      />

      <ErrorBanner error={error} onDismiss={() => setError(null)} />
      {notice && <div className="alert alert-success">{notice}</div>}

      {summary && (
        <>
          <div className="grid grid-4">
            <StatCard
              label="Active Collection"
              value={summary.totalActive}
              hint={`${summary.byStage.not_digitised} not digitised`}
              icon={<Layers size={18} />}
            />
            <StatCard
              label="Digitisation Progress"
              value={`${summary.completionPercent}%`}
              hint={`${summary.completedCount} digitised or published`}
              icon={<CheckCircle2 size={18} />}
            />
            <StatCard
              label="In Active Pipeline"
              value={(summary.byStage.pending_digitisation ?? 0) + (summary.byStage.photographing ?? 0)}
              hint={`${summary.byStage.photographing} photographing · ${summary.byStage.metadata_verification} awaiting verification`}
              icon={<Camera size={18} />}
            />
            <StatCard
              label="Published Records"
              value={summary.byStage.published ?? 0}
              hint={`${summary.publishedPercent}% of active collection`}
              icon={<Globe size={18} />}
            />
          </div>

          <div className="card">
            <div className="card-header">
              <h3 className="card-title">Stage Breakdown &amp; Progress</h3>
              <span className="text-sm muted">{summary.completionPercent}% completed</span>
            </div>
            <div className="card-body stack">
              <div style={{ height: 10, borderRadius: 999, background: 'var(--md-sys-color-surface-container-high)', overflow: 'hidden' }}>
                <div
                  style={{
                    width: `${Math.min(100, summary.completionPercent)}%`,
                    height: '100%',
                    background: 'var(--md-sys-color-primary)',
                    transition: 'width 0.3s ease',
                  }}
                />
              </div>
              <div className="row" style={{ flexWrap: 'wrap', gap: 10 }}>
                <button
                  type="button"
                  className={`btn btn-sm ${stageFilter === '' ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => { setStageFilter(''); setPage(1); }}
                >
                  All ({summary.totalActive})
                </button>
                {DIGITISATION_STAGES.map((st) => (
                  <button
                    key={st}
                    type="button"
                    className={`btn btn-sm ${stageFilter === st ? 'btn-primary' : 'btn-secondary'}`}
                    onClick={() => { setStageFilter(st); setPage(1); }}
                  >
                    {DIGITISATION_STAGE_LABELS[st]} ({summary.byStage[st] ?? 0})
                  </button>
                ))}
              </div>

              {summary.byHerbarium.length > 1 && (
                <div className="stack" style={{ gap: 8 }}>
                  {summary.byHerbarium.map((h) => (
                    <div key={h.herbariumId} className="row-between text-sm">
                      <span>{h.herbariumName}</span>
                      <span className="mono">
                        {h.completedCount}/{h.total} ({h.completionPercent}%)
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
      )}

      <div className="card">
        <div className="card-body row-between" style={{ flexWrap: 'wrap' }}>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <input
              className="input"
              style={{ width: 260 }}
              value={q}
              onChange={(e) => { setQ(e.target.value); setPage(1); }}
              placeholder="Filter accession, taxon, name…"
            />
            {user && user.herbaria.length > 1 && (
              <select
                className="select"
                style={{ width: 240 }}
                value={herbariumId}
                onChange={(e) => { setHerbariumId(e.target.value); setPage(1); }}
              >
                <option value="">All accessible herbaria</option>
                {user.herbaria.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
              </select>
            )}
          </div>

          {hasPermission('digitisation:manage') && selected.size > 0 && (
            <div className="row">
              <select
                className="select"
                style={{ width: 210 }}
                value={batchStage}
                onChange={(e) => setBatchStage(e.target.value as typeof batchStage)}
              >
                <option value="pending_digitisation">Pending digitisation</option>
                <option value="photographing">Photographing</option>
                <option value="metadata_verification">Metadata verification</option>
              </select>
              <button className="btn btn-primary btn-sm" onClick={() => void runBatch()}>
                Move {selected.size} Selected
              </button>
            </div>
          )}
        </div>
      </div>

      {loading ? (
        <Spinner />
      ) : rows.length === 0 ? (
        <EmptyState title="No specimens in this stage" description="Adjust filters or choose another digitisation stage above." />
      ) : (
        <div className="card">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  {hasPermission('digitisation:manage') && <th style={{ width: 34 }} />}
                  <th>Specimen</th>
                  <th>Taxon / Common Name</th>
                  <th>Photos</th>
                  <th>Stage</th>
                  <th>Review Attribution</th>
                  <th>Next Action</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const selfSubmitted = r.stage === 'metadata_verification' && r.submittedById === user?.id;
                  return (
                    <tr key={r.id}>
                      {hasPermission('digitisation:manage') && (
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
                        <Link to={`/specimens/${r.id}`} className="mono" style={{ fontWeight: 600 }}>
                          {r.accessionCode}
                        </Link>
                        <div className="text-sm muted">{r.herbarium}</div>
                      </td>
                      <td>
                        <div className="serif italic">{r.scientificName ?? <span className="muted">Unidentified</span>}</div>
                        {r.commonName && <div className="text-sm muted">{r.commonName}</div>}
                      </td>
                      <td>
                        <Badge tone={r.photoCount > 0 ? 'green' : 'amber'}>{r.photoCount} photo(s)</Badge>
                      </td>
                      <td>
                        <Badge tone={stageTone(r.stage)}>{r.stageLabel}</Badge>
                      </td>
                      <td className="text-sm muted">
                        {r.submittedBy && <div>Submitted: {r.submittedBy}</div>}
                        {r.verifiedBy && <div>Verified: {r.verifiedBy}</div>}
                        {selfSubmitted && <div style={{ color: 'var(--md-sys-color-error)' }}>Awaiting peer verifier</div>}
                      </td>
                      <td>
                        <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
                          {r.allowedTransitions.map((t) => {
                            const isBack =
                              (r.stage === 'metadata_verification' && (t === 'photographing' || t === 'pending_digitisation')) ||
                              (r.stage === 'published' && t === 'digitised') ||
                              (r.stage === 'digitised' && t === 'metadata_verification');
                            return (
                              <button
                                key={t}
                                type="button"
                                className={`btn btn-sm ${isBack ? 'btn-secondary' : 'btn-primary'}`}
                                onClick={() => handleStageButton(r, t)}
                              >
                                {isBack ? <RotateCcw size={12} /> : <ArrowRight size={12} />}
                                {DIGITISATION_STAGE_LABELS[t]}
                              </button>
                            );
                          })}
                          {r.allowedTransitions.length === 0 && <span className="text-sm muted">—</span>}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="card-body" style={{ paddingTop: 6 }}>
            <Pagination page={meta.page} totalPages={meta.totalPages} total={meta.total} onPage={setPage} />
          </div>
        </div>
      )}

      <Modal
        title={`Return ${noteModal?.accessionCode ?? ''} to ${noteModal ? DIGITISATION_STAGE_LABELS[noteModal.targetStage] : ''}`}
        open={Boolean(noteModal)}
        onClose={() => setNoteModal(null)}
      >
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            if (noteModal) void runTransition(noteModal.specimenId, noteModal.targetStage, noteText);
          }}
        >
          <label className="field">
            <span className="field-label">Reason / Rework Note *</span>
            <textarea
              className="textarea"
              required
              minLength={3}
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
              placeholder="Explain what needs correction…"
            />
          </label>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setNoteModal(null)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Confirm Transition</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
