export const loadHubPage = () => import("../pages/PublicFestivalHub.jsx");
export const loadResultsPage = () => import("../pages/PublicResultsPage.jsx");
export const loadSchedulePage = () => import("../pages/PublicSchedulePage.jsx");
export const loadNoticesPage = () => import("../pages/PublicAnnouncementsPage.jsx");

export function prefetchPublicRoute(path) {
  if (path === "/results") return loadResultsPage().catch(() => {});
  if (path === "/schedule") return loadSchedulePage().catch(() => {});
  if (path === "/announcements") return loadNoticesPage().catch(() => {});
  if (path === "/") return loadHubPage().catch(() => {});
  return Promise.resolve();
}

/** Warm the public routes after first paint so navigation feels instant. */
export function prefetchAllPublicRoutes() {
  const warm = () => {
    loadResultsPage().catch(() => {});
    loadSchedulePage().catch(() => {});
    loadNoticesPage().catch(() => {});
  };
  if (typeof requestIdleCallback === "function") requestIdleCallback(warm, { timeout: 2500 });
  else setTimeout(warm, 1200);
}
