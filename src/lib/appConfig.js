/**
 * Single source of truth for deployment-time configuration.
 *
 * Values come from Vite env vars (see .env.example) so that changing the
 * bootstrap administrator or pointing the UI at a remotely hosted API no longer
 * requires editing code in several places.
 *
 *   VITE_PRIMARY_ADMIN_EMAIL  Bootstrap super-admin address.
 *   VITE_API_BASE_URL         Origin of the Express API when the UI is served
 *                             from a static host (Firebase Hosting / Vercel).
 *                             Empty means "same origin" (local `tsx server.ts`
 *                             or a Node deployment that also serves the API).
 *
 * NOTE: Firestore rules cannot read env vars, so the admin address also lives
 * literally in firestore.rules. Keep both in sync when rotating.
 */

export const DEFAULT_PRIMARY_ADMIN_EMAIL = "festmanagementsoft@gmail.com";

function readEnv(key, fallback = "") {
  try {
    const raw = import.meta?.env?.[key];
    if (typeof raw === "string" && raw.trim()) return raw.trim();
    return fallback;
  } catch {
    return fallback;
  }
}

function stripTrailingSlash(value) {
  return String(value || "").replace(/\/+$/, "");
}

export const PRIMARY_ADMIN_EMAIL = readEnv(
  "VITE_PRIMARY_ADMIN_EMAIL",
  DEFAULT_PRIMARY_ADMIN_EMAIL,
).toLowerCase();

export const API_BASE_URL = stripTrailingSlash(readEnv("VITE_API_BASE_URL", ""));

export const API_IS_REMOTE = Boolean(API_BASE_URL);

/**
 * Builds an absolute API URL. With no VITE_API_BASE_URL configured this returns
 * the original relative path, which keeps `tsx server.ts` and any Node host
 * working exactly as before.
 */
export function apiUrl(path) {
  const normalized = String(path || "").startsWith("/")
    ? String(path)
    : `/${path || ""}`;
  return `${API_BASE_URL}${normalized}`;
}
