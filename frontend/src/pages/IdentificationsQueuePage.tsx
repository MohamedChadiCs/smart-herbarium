import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, X } from 'lucide-react';
import { api } from '../api/client';
import { EmptyState, ErrorBanner, Modal, PageHeader, Pagination, Spinner } from '../components/Ui';

interface QueueRow {
  id: string;
  specimenId: string;
  accessionCode: string;
  scientificName: string;
  identifiedBy: { id: string; name: string } | null;
  identifiedOn: string | null;
  evidence: string | null;
  createdAt: string;
}

export function IdentificationsQueuePage() {
  const [rows, setRows] = useState<QueueRow[]>([]);
  const [meta, setMeta] = useState({ page: 1, pageSize: 25, total: 0, totalPages: 1 });
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [rejectTarget, setRejectTarget] = useState<QueueRow | null>(null);
  const [rejectComment, setRejectComment] = useState('');

  const load = async (p = page) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<{ data: QueueRow[]; meta: typeof meta }>('/identifications/queue', { page: p, pageSize: 25 });
      setRows(res.data);
      setMeta(res.meta);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load(page);
  }, [page]);

  const approve = async (row: QueueRow) => {
    setError(null);
    try {
      await api.post(`/identifications/${row.id}/approve`, {});
      await load(page);
    } catch (err) {
      setError(err);
    }
  };

  const reject = async () => {
    if (!rejectTarget) return;
    setError(null);
    try {
      await api.post(`/identifications/${rejectTarget.id}/reject`, { comment: rejectComment });
      setRejectTarget(null);
      setRejectComment('');
      await load(page);
    } catch (err) {
      setError(err);
    }
  };

  return (
    <div className="stack">
      <PageHeader
        title="Identification Review Queue"
        subtitle="Pending taxonomic proposals awaiting independent verification (self-approval is blocked)"
      />

      <ErrorBanner error={error} onDismiss={() => setError(null)} />

      {loading ? (
        <Spinner />
      ) : rows.length === 0 ? (
        <EmptyState title="Queue is empty" description="No identification proposals are currently pending review." />
      ) : (
        <div className="card">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr><th>Specimen</th><th>Proposed Taxon</th><th>Proposed By</th><th>Evidence</th><th>Actions</th></tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <Link to={`/specimens/${r.specimenId}`} className="mono" style={{ fontWeight: 600 }}>
                        {r.accessionCode}
                      </Link>
                    </td>
                    <td className="serif italic">{r.scientificName}</td>
                    <td>{r.identifiedBy?.name ?? '—'}</td>
                    <td className="text-sm">{r.evidence ?? '—'}</td>
                    <td>
                      <div className="row">
                        <button className="btn btn-primary btn-sm" onClick={() => void approve(r)}>
                          <Check size={13} /> Approve
                        </button>
                        <button className="btn btn-danger btn-sm" onClick={() => setRejectTarget(r)}>
                          <X size={13} /> Reject
                        </button>
                      </div>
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

      <Modal
        title={`Reject ${rejectTarget?.accessionCode ?? ''}`}
        open={Boolean(rejectTarget)}
        onClose={() => setRejectTarget(null)}
        footer={
          <>
            <button className="btn btn-secondary" onClick={() => setRejectTarget(null)}>Cancel</button>
            <button className="btn btn-danger" disabled={rejectComment.trim().length < 3} onClick={() => void reject()}>
              Confirm Reject
            </button>
          </>
        }
      >
        <label className="field">
          <span className="field-label">Reason (min 3 characters) *</span>
          <textarea className="textarea" value={rejectComment} onChange={(e) => setRejectComment(e.target.value)} />
        </label>
      </Modal>
    </div>
  );
}
