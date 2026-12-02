import React from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import type { Permission } from '@herbarium/shared';
import { AuthProvider, useAuth } from './auth/AuthContext';
import { Layout } from './components/Layout';
import { Spinner } from './components/Ui';
import { AnalyticsPage } from './pages/AnalyticsPage';
import { AuditLogPage } from './pages/AuditLogPage';
import { ConservationPage } from './pages/ConservationPage';
import { DashboardPage } from './pages/DashboardPage';
import { DataQualityPage } from './pages/DataQualityPage';
import { DigitisationPage } from './pages/DigitisationPage';
import { EnvironmentPage } from './pages/EnvironmentPage';
import { ExportsPage } from './pages/ExportsPage';
import { IdentificationsQueuePage } from './pages/IdentificationsQueuePage';
import { InstitutionsAdminPage } from './pages/InstitutionsAdminPage';
import { LoansPage } from './pages/LoansPage';
import { LoginPage } from './pages/LoginPage';
import { MapPage } from './pages/MapPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { ObservationsPage } from './pages/ObservationsPage';
import { ProjectDetailPage } from './pages/ProjectDetailPage';
import { ProjectsPage } from './pages/ProjectsPage';
import { PublicPortalPage } from './pages/PublicPortalPage';
import { PublicSpecimenPage } from './pages/PublicSpecimenPage';
import { ReportsPage } from './pages/ReportsPage';
import { ScanPage } from './pages/ScanPage';
import { SearchPage } from './pages/SearchPage';
import { SpecimenDetailPage } from './pages/SpecimenDetailPage';
import { SpecimenNewPage } from './pages/SpecimenNewPage';
import { SpecimensPage } from './pages/SpecimensPage';
import { StoragePage } from './pages/StoragePage';
import { TaxonomyPage } from './pages/TaxonomyPage';
import { UsersAdminPage } from './pages/UsersAdminPage';

function RequireAuth({ children, perm }: { children: React.ReactNode; perm?: Permission | Permission[] }) {
  const { user, loading, hasPermission, hasAnyPermission } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center' }}>
        <Spinner label="Restoring session…" />
      </div>
    );
  }
  if (!user) {
    return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  }
  const allowed = !perm
    ? true
    : Array.isArray(perm)
      ? hasAnyPermission(...perm)
      : hasPermission(perm);
  if (perm && !allowed) {
    return (
      <div className="alert alert-error">
        You do not have permission (<span className="mono">{Array.isArray(perm) ? perm.join(' | ') : perm}</span>) to view this page.
      </div>
    );
  }
  return <>{children}</>;
}

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/public" element={<PublicPortalPage />} />
          <Route path="/s/:code" element={<PublicSpecimenPage />} />

          <Route
            element={
              <RequireAuth>
                <Layout />
              </RequireAuth>
            }
          >
            <Route path="/" element={<DashboardPage />} />
            <Route path="/notifications" element={<NotificationsPage />} />

            <Route path="/specimens" element={<RequireAuth perm="specimen:read"><SpecimensPage /></RequireAuth>} />
            <Route path="/specimens/new" element={<RequireAuth perm="specimen:create"><SpecimenNewPage /></RequireAuth>} />
            <Route path="/specimens/:id" element={<RequireAuth perm="specimen:read"><SpecimenDetailPage /></RequireAuth>} />
            <Route path="/search" element={<RequireAuth perm="specimen:read"><SearchPage /></RequireAuth>} />
            <Route path="/scan" element={<RequireAuth perm="specimen:read"><ScanPage /></RequireAuth>} />
            <Route path="/digitisation" element={<RequireAuth perm="digitisation:read"><DigitisationPage /></RequireAuth>} />
            <Route path="/quality" element={<RequireAuth perm="quality:read"><DataQualityPage /></RequireAuth>} />
            <Route path="/taxonomy" element={<RequireAuth perm="taxon:read"><TaxonomyPage /></RequireAuth>} />
            <Route path="/identifications" element={<RequireAuth perm="identification:review"><IdentificationsQueuePage /></RequireAuth>} />

            <Route path="/storage" element={<RequireAuth perm="storage:read"><StoragePage /></RequireAuth>} />
            <Route path="/loans" element={<RequireAuth perm="loan:read"><LoansPage /></RequireAuth>} />
            <Route path="/conservation" element={<RequireAuth perm="conservation:read"><ConservationPage /></RequireAuth>} />
            <Route path="/environment" element={<RequireAuth perm="environment:read"><EnvironmentPage /></RequireAuth>} />

            <Route path="/projects" element={<RequireAuth perm="project:read"><ProjectsPage /></RequireAuth>} />
            <Route path="/projects/:id" element={<RequireAuth perm="project:read"><ProjectDetailPage /></RequireAuth>} />
            <Route path="/observations" element={<RequireAuth perm={['observation:create', 'observation:review']}><ObservationsPage /></RequireAuth>} />

            <Route path="/map" element={<RequireAuth perm="gis:read"><MapPage /></RequireAuth>} />
            <Route path="/analytics" element={<RequireAuth perm="analytics:read"><AnalyticsPage /></RequireAuth>} />
            <Route path="/reports" element={<RequireAuth perm="report:generate"><ReportsPage /></RequireAuth>} />
            <Route path="/exports" element={<RequireAuth perm="dataset:export"><ExportsPage /></RequireAuth>} />

            <Route path="/admin/users" element={<RequireAuth perm="user:read"><UsersAdminPage /></RequireAuth>} />
            <Route path="/admin/institutions" element={<RequireAuth perm="institution:read"><InstitutionsAdminPage /></RequireAuth>} />
            <Route path="/admin/audit" element={<RequireAuth perm="audit:read"><AuditLogPage /></RequireAuth>} />
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
export default App;
