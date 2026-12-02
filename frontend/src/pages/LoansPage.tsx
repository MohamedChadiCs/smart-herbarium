import React, { useEffect, useState } from 'react';
import { Check, Plus, QrCode, RotateCcw, Send, X } from 'lucide-react';
import { PHYSICAL_CONDITIONS } from '@herbarium/shared';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { ScanCodeModal } from '../components/ScanCodeModal';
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
  borrowerId: string;
  borrower: string | null;
  borrowerInstitution: string | null;
  dueOn: string | null;
  overdue: boolean;
  items: LoanItem[];
  requestedAt: string;
}

export function LoansPage() {
  const { user, hasPermission, hasAnyPermission } = useAuth();
  const [status, setStatus] = useState('');
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [rows, setRows] = useState<LoanRow[]>([]);
  const [meta, setMeta] = useState({ page: 1, pageSize: 25, total: 0, totalPages: 1 });
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  const [reqOpen, setReqOpen] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);
  const [specimenIdsText, setSpecimenIdsText] = useState('');
  const [purpose, setPurpose] = useState('');
  const [borrowerInstitution, setBorrowerInstitution] = useState('');

  // Return modal
  const [returnTarget, setReturnTarget] = useState<LoanRow | null>(null);
  const [returnConditions, setReturnConditions] = useState<Record<string, string>>({});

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

  const openReturn = (loan: LoanRow) => {
    const initial: Record<string, string> = {};
    for (const it of loan.items.filter((x) => x.status === 'dispatched')) {
      initial[it.specimenId] = it.conditionOut ?? 'good';
    }
    setReturnConditions(initial);
    setReturnTarget(loan);
  };

  const submitReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!returnTarget) return;
    setError(null);
    try {
      const items = Object.entries(returnConditions).map(([specimenId, condition]) => ({
        specimenId,
        condition,
      }));
      await api.post(`/loans/${returnTarget.id}/return`, { items });
      setReturnTarget(null);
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
                        {l.status === 'requested' && hasPermission('loan:review') && l.borrowerId !== user?.id && (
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
                        {l.status === 'dispatched' && hasPermission('loan:process') && (
                          <button className="btn btn-tonal btn-sm" onClick={() => openReturn(l)}>
                            <RotateCcw size={13} /> Return
                          </button>
                        )}
                        {(l.status === 'requested' || l.status === 'approved') &&
                          (l.borrowerId === user?.id || hasAnyPermission('loan:review', 'loan:process')) && (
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
          <div className="field">
            <div className="row-between">
              <span className="field-label">Specimen UUIDs (comma or newline separated) *</span>
              <button type="button" className="btn btn-tonal btn-sm" onClick={() => setScanOpen(true)}>
                <QrCode size={14} /> Scan Specimen
              </button>
            </div>
            <textarea className="textarea mono" required value={specimenIdsText} onChange={(e) => setSpecimenIdsText(e.target.value)} />
          </div>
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

      <Modal title="Record Loan Return" open={Boolean(returnTarget)} onClose={() => setReturnTarget(null)}>
        {returnTarget && (
          <form className="stack" onSubmit={submitReturn}>
            {returnTarget.items.filter((i) => i.status === 'dispatched').map((it) => (
              <label className="row-between" key={it.specimenId}>
                <span className="mono">{it.accessionCode}</span>
                <select
                  className="select"
                  style={{ width: 180 }}
                  value={returnConditions[it.specimenId] ?? 'good'}
                  onChange={(e) => setReturnConditions((prev) => ({ ...prev, [it.specimenId]: e.target.value }))}
                >
                  {PHYSICAL_CONDITIONS.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </label>
            ))}
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-secondary" onClick={() => setReturnTarget(null)}>Cancel</button>
              <button type="submit" className="btn btn-primary">Confirm Return</button>
            </div>
          </form>
        )}
      </Modal>

      <ScanCodeModal
        open={scanOpen}
        onClose={() => setScanOpen(false)}
        title="Scan Specimen for Loan"
        onResolved={(res) => {
          setSpecimenIdsText((prev) => {
            const existing = prev.split(/[\s,]+/).filter(Boolean);
            return existing.includes(res.specimenId) ? prev : [...existing, res.specimenId].join('\n');
          });
        }}
      />
    </div>
  );
}
