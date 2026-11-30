import React, { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Leaf, Lock, Mail } from 'lucide-react';
import { useAuth } from '../auth/AuthContext';
import { ErrorBanner } from '../components/Ui';

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? '/';

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await login(email, password);
      navigate(from, { replace: true });
    } catch (err) {
      setError(err);
    } finally {
      setSubmitting(false);
    }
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
      <div className="card" style={{ width: '100%', maxWidth: 420, boxShadow: 'var(--shadow-md)' }}>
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

          <div className="text-sm muted" style={{ marginTop: 18, textAlign: 'center' }}>
            Public QR specimen sheets are accessible directly via <span className="mono">/s/&lt;code&gt;</span> without signing in.
          </div>
        </div>
      </div>
    </div>
  );
}
