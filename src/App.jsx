import { Suspense, lazy, useEffect } from "react";
import { Route, Routes } from "react-router-dom";
import ErrorBoundary from "./components/ErrorBoundary.jsx";
import { AmbientLiquidCanvas } from "./components/LiquidGlass.jsx";
import PublicLayout from "./components/PublicLayout.jsx";
import HomePage from "./pages/PublicFestivalHub.jsx";
import { loadNoticesPage, loadResultsPage, loadSchedulePage, prefetchAllPublicRoutes } from "./lib/publicRouteLoaders.js";

const ResultsPage = lazy(loadResultsPage);
const SchedulePage = lazy(loadSchedulePage);
const NoticesPage = lazy(loadNoticesPage);

const LEGACY_ROUTES = [
  { path: "/live-display", to: "/melad/pages/live-display.html" },
  { path: "/team-point-poster", to: "/melad/pages/team-point-poster.html" },
  { path: "/certificate-studio", to: "/melad/pages/certificate-generator.html" },
  { path: "/leader-portal", to: "/melad/pages/leader-portal.html" },
  { path: "/judge-portal", to: "/melad/pages/judge-portal.html" },
  { path: "/finance-access", to: "/melad/pages/finance-access.html" },
  { path: "/admin", to: "/melad/pages/admin-dashboard.html" },
  { path: "/admin/*", to: "/melad/pages/admin-dashboard.html" },
  { path: "/authorized-by-me/pages/admin", to: "/melad/pages/admin-dashboard.html" },
  { path: "/legacy-login", to: "/melad/pages/admin-login.html" },
  { path: "/legacy-admin", to: "/melad/pages/admin-dashboard.html" },
  { path: "/legacy-admin/*", to: "/melad/pages/admin-dashboard.html" },
];

function RouteFallback() {
  return (
    <div className="page" aria-busy="true">
      <div className="shell page-main">
        <div className="skeleton" style={{ height: 14, width: 120 }} />
        <div className="skeleton" style={{ height: 46, width: "70%", marginTop: 18 }} />
        <div className="stack" style={{ marginTop: 28 }}>
          <div className="skeleton" style={{ height: 90 }} />
          <div className="skeleton" style={{ height: 90 }} />
          <div className="skeleton" style={{ height: 90 }} />
        </div>
      </div>
    </div>
  );
}

/** The orchestrator app only ships the public festival site; the admin
 *  dashboard lives in /melad and is reached through these hand-offs. */
function LegacyRedirect({ to }) {
  useEffect(() => {
    window.location.replace(`${to}${window.location.search || ""}${window.location.hash || ""}`);
  }, [to]);
  return <RouteFallback />;
}

export default function App() {
  useEffect(() => {
    prefetchAllPublicRoutes();
  }, []);

  return (
    <ErrorBoundary scope="festival portal">
      <AmbientLiquidCanvas />
      <Suspense fallback={<RouteFallback />}>
        <Routes>
          <Route element={<PublicLayout />}>
            <Route path="/" element={<HomePage />} />
            <Route path="/results" element={<ResultsPage />} />
            <Route path="/schedule" element={<SchedulePage />} />
            <Route path="/announcements" element={<NoticesPage />} />
          </Route>
          {LEGACY_ROUTES.map((route) => (
            <Route key={route.path} path={route.path} element={<LegacyRedirect to={route.to} />} />
          ))}
          <Route path="*" element={<LegacyRedirect to="/" />} />
        </Routes>
      </Suspense>
    </ErrorBoundary>
  );
}
