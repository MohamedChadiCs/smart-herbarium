import React, { useEffect, useState } from 'react';
import { Check, Plus, Send, X } from 'lucide-react';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { Badge, EmptyState, ErrorBanner, Modal, PageHeader, Pagination, Spinner } from '../components/Ui';

interface LoanItem {
  specimenId: string;
  accessionCode: string;
  commonName: string | null;
  status: string;
  conditionOut: string | null;
  conditionIn: string | null;
}

interface LoanRow {
  id: string;
  status: string;
  purpose: string;
  borrower: string | null;
  borrowerInstitution: string | null;
  dueOn: string | null;
  overdue: boolean;
  items: LoanItem[];
  requestedAt: string;
}

export function LoansPage() {
  const { hasPermission } = useAuth();
  const [status, setStatus] = useState('');
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [rows, setRows] = useState<LoanRow[]>([]);
  const [meta, setMeta] = useState({ page: 1, pageSize: 25, total: 0, totalPages: 1 });
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  const [reqOpen, setReqOpen] = useState(false);
  const [specimenIdsText, setSpecimenIdsText] = useState('');
  const [purpose, setPurpose] = useState('');
  const [borrowerInstitution, setBorrowerInstitution] = useState('');

  const load = async (p = page) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<{ data: LoanRow[]; meta: typeof meta }>('/loans', {
        status: status || undefined,
        overdue: overdueOnly ? 'true' : undefined,
        page: p,
        pageSize: 25,
      });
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
  }, [status, overdueOnly, page]);

  const submitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const specimenIds = specimenIdsText.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
      await api.post('/loans', {
        specimenIds,
        purpose,
        borrowerInstitution: borrowerInstitution || null,
      });
      setReqOpen(false);
      setSpecimenIdsText('');
      setPurpose('');
      setBorrowerInstitution('');
      await load(1);
    } catch (err) {
      setError(err);
    }
  };

  const act = async (id: string, action: 'approve' | 'reject' | 'dispatch' | 'cancel') => {
    setError(null);
    try {
      const body = action === 'reject' ? { comment: 'Loan request declined' } : {};
      await api.post(`/loans/${id}/${action}`, body);
      await load(page);
    } catch (err) {
      setError(err);
    }
  };

  const tone = (s: string, overdue?: boolean) =>
    overdue ? 'red' : s === 'approved' || s === 'returned' ? 'green' : s === 'dispatched' ? 'blue' : s === 'rejected' ? 'red' : 'amber';

  return (
    <div className="stack">
      <PageHeader
        title="Specimen Loans"
        subtitle="Request, review, dispatch, and return herbarium loans (database-enforced no-double-loan)"
        actions={
          hasPermission('loan:request') && (
            <button className="btn btn-primary" onClick={() => setReqOpen(true)}>
              <Plus size={15} /> Request Loan
            </button>
          )
        }
      />

      <ErrorBanner error={error} onDismiss={() => setError(null)} />

      <div className="card">
        <div className="card-body row">
          <select className="select" style={{ width: 180 }} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
            <option value="">All statuses</option>
            <option value="requested">Requested</option>
            <option value="approved">Approved</option>
            <option value="dispatched">Dispatched</option>
            <option value="returned">Returned</option>
            <option value="rejected">Rejected</option>
            <option value="cancelled">Cancelled</option>
          </select>
          <label className="row text-sm" style={{ cursor: 'pointer' }}>
            <input type="checkbox" checked={overdueOnly} onChange={(e) => { setOverdueOnly(e.target.checked); setPage(1); }} />
            Overdue only
          </label>
        </div>
      </div>

      {loading ? (
        <Spinner />
      ) : rows.length === 0 ? (
        <EmptyState title="No loans found" />
      ) : (
        <div className="card">
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Purpose</th><th>Borrower</th><th>Due</th><th>Status</th><th>Actions</th></tr></thead>
              <tbody>
                {rows.map((l) => (
                  <tr key={l.id}>
                    <td>
                      <div style={{ fontWeight: 500 }}>{l.purpose}</div>
                      <div className="text-sm muted">
                        {l.borrower ?? '—'} · {l.items.length} item(s)
                        {l.items.length > 0 && (
                          <span className="mono"> ({l.items.map((i) => i.accessionCode).join(', ')})</span>
                        )}
                      </div>
                    </td>
                    <td>{l.borrowerInstitution ?? 'Internal'}</td>
                    <td className="mono text-sm">{l.dueOn ?? '—'}</td>
                    <td>
                      <Badge tone={tone(l.status, l.overdue)}>
                        {l.overdue ? 'OVERDUE' : l.status}
                      </Badge>
                    </td>
                    <td>
                      <div className="row">
                        {l.status === 'requested' && hasPermission('loan:review') && (
                          <>
                            <button className="btn btn-primary btn-sm" onClick={() => void act(l.id, 'approve')}>
                              <Check size={13} /> Approve
                            </button>
                            <button className="btn btn-danger btn-sm" onClick={() => void act(l.id, 'reject')}>
                              <X size={13} /> Reject
                            </button>
                          </>
                        )}
                        {l.status === 'approved' && hasPermission('loan:process') && (
                          <button className="btn btn-primary btn-sm" onClick={() => void act(l.id, 'dispatch')}>
                            <Send size={13} /> Dispatch
                          </button>
                        )}
                        {(l.status === 'requested' || l.status === 'approved') && (
                          <button className="btn btn-ghost btn-sm" onClick={() => void act(l.id, 'cancel')}>
                            Cancel
                          </button>
                        )}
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

      <Modal title="Request Specimen Loan" open={reqOpen} onClose={() => setReqOpen(false)}>
        <form className="stack" onSubmit={submitRequest}>
          <label className="field">
            <span className="field-label">Specimen UUIDs (comma or newline separated) *</span>
            <textarea className="textarea mono" required value={specimenIdsText} onChange={(e) => setSpecimenIdsText(e.target.value)} />
          </label>
          <label className="field">
            <span className="field-label">Purpose (min 10 chars) *</span>
            <textarea className="textarea" required minLength={10} value={purpose} onChange={(e) => setPurpose(e.target.value)} />
          </label>
          <label className="field">
            <span className="field-label">Borrower Institution</span>
            <input className="input" value={borrowerInstitution} onChange={(e) => setBorrowerInstitution(e.target.value)} />
          </label>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setReqOpen(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Submit Request</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
