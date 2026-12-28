import { useEffect, useState } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { db } from "./firebase.js";

export const DEFAULT_PLATFORM_LOGO = "/assets/fms-logo.svg";
export const PLATFORM_LOGO_STORAGE_KEY = "fest_platform_logo_v1";

/**
 * Validates a platform logo URL strictly.
 * Allows HTTPS/HTTP URLs, local /assets/ paths, and base64 raster data URLs
 * (PNG, JPEG, WebP, GIF) up to 150 KB. Explicitly rejects SVG data URLs to prevent XSS.
 */
export function safePlatformLogoUrl(raw = "") {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  if (s.length > 150000) return "";
  if (/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(s)) {
    return s;
  }
  if (/^\/assets\/[A-Za-z0-9._\-/]+$/.test(s) && !s.includes("..")) {
    return s;
  }
  try {
    const parsed = new URL(s);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.href;
    }
  } catch {
    return "";
  }
  return "";
}

export function readCachedPlatformLogo() {
  try {
    if (typeof window === "undefined" || !window.localStorage) {
      return DEFAULT_PLATFORM_LOGO;
    }
    const cached = safePlatformLogoUrl(
      window.localStorage.getItem(PLATFORM_LOGO_STORAGE_KEY) || "",
    );
    return cached || DEFAULT_PLATFORM_LOGO;
  } catch {
    return DEFAULT_PLATFORM_LOGO;
  }
}

function writeCachedPlatformLogo(url) {
  try {
    if (typeof window === "undefined" || !window.localStorage) return;
    if (url) {
      window.localStorage.setItem(PLATFORM_LOGO_STORAGE_KEY, url);
    } else {
      window.localStorage.removeItem(PLATFORM_LOGO_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota / privacy mode failures
  }
}

function syncFavicon(href) {
  if (typeof document === "undefined") return;
  const links = document.querySelectorAll('link[rel="icon"], link[rel="shortcut icon"]');
  links.forEach((link) => {
    if (link.getAttribute("href") !== href) {
      link.setAttribute("href", href);
    }
  });
}

let sharedLogoListeners = new Set();
let sharedUnsubscribe = null;
let latestLogoUrl = "";
let hasLoadedSnapshot = false;

function broadcastLogo(validUrl) {
  latestLogoUrl = validUrl;
  writeCachedPlatformLogo(validUrl);
  const resolved = validUrl || DEFAULT_PLATFORM_LOGO;
  syncFavicon(resolved);
  sharedLogoListeners.forEach((cb) => cb(resolved));
}

function ensureSharedLogoSubscription() {
  if (sharedUnsubscribe || typeof window === "undefined") return;
  try {
    sharedUnsubscribe = onSnapshot(
      doc(db, "config", "platformHome"),
      (snap) => {
        hasLoadedSnapshot = true;
        const raw = snap.exists() ? snap.data()?.platformLogoUrl || "" : "";
        broadcastLogo(safePlatformLogoUrl(raw));
      },
      () => {
        // Keep cached or default logo if offline or unauthorized
      },
    );
  } catch {
    // Ignore if Firestore is unavailable
  }
}

/**
 * React hook returning the live Super Admin platform logo URL,
 * falling back cleanly to the default vector FMS logo.
 */
export function usePlatformLogo() {
  const [logoUrl, setLogoUrl] = useState(() =>
    hasLoadedSnapshot
      ? latestLogoUrl || DEFAULT_PLATFORM_LOGO
      : readCachedPlatformLogo(),
  );

  useEffect(() => {
    const listener = (nextUrl) => setLogoUrl(nextUrl);
    sharedLogoListeners.add(listener);
    ensureSharedLogoSubscription();

    const onStorage = (e) => {
      if (e.key === PLATFORM_LOGO_STORAGE_KEY) {
        const next = safePlatformLogoUrl(e.newValue || "") || DEFAULT_PLATFORM_LOGO;
        setLogoUrl(next);
        syncFavicon(next);
      }
    };
    window.addEventListener("storage", onStorage);

    return () => {
      sharedLogoListeners.delete(listener);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  return logoUrl || DEFAULT_PLATFORM_LOGO;
}
