import React, { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Globe, Leaf, Lock, Mail, Shield } from 'lucide-react';
import { ROLE_LABELS, type RoleCode } from '@herbarium/shared';
import { useAuth } from '../auth/AuthContext';
import { Badge, ErrorBanner } from '../components/Ui';

const DEV_ACCOUNTS: { role: RoleCode; label: string; note: string; email: string; password: string }[] = import.meta.env.DEV
  ? [
      { role: 'system_admin', label: ROLE_LABELS.system_admin, note: 'Platform & governance', email: 'admin@example.org', password: 'HerbariumAdmin2026!' },
      { role: 'director', label: `${ROLE_LABELS.director}`, note: 'Oversight & collection manager', email: 'director@demo.example', password: 'HerbariumDemo2026!' },
      { role: 'botanist', label: ROLE_LABELS.botanist, note: 'Taxonomy, QA & verification', email: 'botanist@demo.example', password: 'HerbariumDemo2026!' },
      { role: 'botanist', label: 'Second Botanist (Peer)', note: 'Peer review & digitisation QA', email: 'botanist2@demo.example', password: 'HerbariumDemo2026!' },
      { role: 'botanist', label: 'Partner Botanist (Inst. 2)', note: 'Isolated partner institution', email: 'partner-botanist@demo.example', password: 'HerbariumDemo2026!' },
      { role: 'technician', label: ROLE_LABELS.technician, note: 'Storage, labels & telemetry', email: 'technician@demo.example', password: 'HerbariumDemo2026!' },
      { role: 'researcher', label: ROLE_LABELS.researcher, note: 'Projects, observations & exports', email: 'researcher@demo.example', password: 'HerbariumDemo2026!' },
      { role: 'student', label: ROLE_LABELS.student, note: 'Supervised project observations', email: 'student@demo.example', password: 'HerbariumDemo2026!' },
    ]
  : [];

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? '/';

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const performLogin = async (targetEmail: string, targetPassword: string) => {
    setError(null);
    setSubmitting(true);
    try {
      await login(targetEmail, targetPassword);
      navigate(from, { replace: true });
    } catch (err) {
      setError(err);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await performLogin(email, password);
  };

  const handleDevLogin = async (acc: (typeof DEV_ACCOUNTS)[number]) => {
    setEmail(acc.email);
    setPassword(acc.password);
    await performLogin(acc.email, acc.password);
  };

  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'grid',
        placeItems: 'center',
        padding: 20,
        background:
          'radial-gradient(circle at top left, #d8f3dc 0%, #f6f5f0 48%, #ebe8de 100%)',
      }}
    >
      <div className="card" style={{ width: '100%', maxWidth: 540, boxShadow: 'var(--shadow-md)' }}>
        <div className="card-body" style={{ padding: 28 }}>
          <div className="row" style={{ marginBottom: 18 }}>
            <div className="sidebar-brand-icon" style={{ width: 42, height: 42 }}>
              <Leaf size={22} />
            </div>
            <div>
              <h1 style={{ margin: 0, fontSize: 20, letterSpacing: '-0.02em' }}>Smart Herbarium</h1>
              <div className="text-sm muted">Botanical Collection &amp; Research Platform</div>
            </div>
          </div>

          <form className="stack" onSubmit={handleSubmit}>
            <ErrorBanner error={error} onDismiss={() => setError(null)} />

            <label className="field">
              <span className="field-label">Email address</span>
              <div className="row" style={{ position: 'relative' }}>
                <Mail size={15} className="muted" style={{ position: 'absolute', left: 11 }} />
                <input
                  className="input"
                  style={{ paddingLeft: 34 }}
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="botanist@institution.org"
                />
              </div>
            </label>

            <label className="field">
              <span className="field-label">Password</span>
              <div className="row" style={{ position: 'relative' }}>
                <Lock size={15} className="muted" style={{ position: 'absolute', left: 11 }} />
                <input
                  className="input"
                  style={{ paddingLeft: 34 }}
                  type="password"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••••••"
                />
              </div>
            </label>

            <button className="btn btn-primary" type="submit" disabled={submitting} style={{ marginTop: 4 }}>
              {submitting ? 'Signing in…' : 'Sign in'}
            </button>
          </form>

          {import.meta.env.DEV && DEV_ACCOUNTS.length > 0 && (
            <div style={{ marginTop: 20, paddingTop: 16, borderTop: '1px solid var(--border)' }}>
              <div className="row-between" style={{ marginBottom: 10 }}>
                <span className="row text-sm" style={{ fontWeight: 600, color: 'var(--text-secondary)' }}>
                  <Shield size={14} /> Quick Role Sign-In
                </span>
                <Badge tone="amber">dev mode</Badge>
              </div>
              <div className="grid grid-2" style={{ gap: 8 }}>
                {DEV_ACCOUNTS.map((acc) => (
                  <button
                    key={acc.email}
                    type="button"
                    disabled={submitting}
                    className="btn btn-secondary"
                    style={{
                      height: 'auto',
                      minHeight: 54,
                      flexDirection: 'column',
                      alignItems: 'flex-start',
                      gap: 2,
                      padding: '8px 12px',
                      textAlign: 'left',
                      borderRadius: 12,
                      whiteSpace: 'normal',
                    }}
                    onClick={() => void handleDevLogin(acc)}
                  >
                    <span style={{ fontWeight: 600, fontSize: 12.5 }}>{acc.label}</span>
                    <span className="muted" style={{ fontSize: 11 }}>{acc.note}</span>
                    <span className="mono muted" style={{ fontSize: 10.5 }}>{acc.email}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div style={{ marginTop: 18, paddingTop: 16, borderTop: '1px solid var(--border)' }} className="stack">
            <Link to="/public" className="btn btn-secondary" style={{ width: '100%' }}>
              <Globe size={15} /> Enter as Public Visitor (QR Lookup)
            </Link>
            <div className="text-sm muted" style={{ textAlign: 'center' }}>
              Or open a public specimen sheet directly at <span className="mono">/s/&lt;code&gt;</span>.
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
