import { useSyncExternalStore } from "react";

const THEME_STORAGE_KEY = "fest_theme_mode";
const LEGACY_THEME_KEY = "melad:theme:v2";
const listeners = new Set();

function resolveIsDark() {
  if (typeof window === "undefined") return false;
  try {
    const stored =
      localStorage.getItem(THEME_STORAGE_KEY) ||
      localStorage.getItem(LEGACY_THEME_KEY);
    if (stored === "dark") return true;
    if (stored === "light") return false;
    return (
      window.matchMedia &&
      window.matchMedia("(prefers-color-scheme: dark)").matches
    );
  } catch {
    return false;
  }
}

function getThemeSnapshot() {
  if (typeof document !== "undefined") {
    return document.documentElement.classList.contains("dark")
      ? "dark"
      : "light";
  }
  return "light";
}

function applyTheme(mode) {
  if (typeof document === "undefined") return;
  const isDark = mode === "dark";
  document.documentElement.classList.toggle("dark", isDark);
  document.documentElement.classList.toggle("dark-polarity", isDark);
  document.documentElement.style.colorScheme = isDark ? "dark" : "light";
  const csMeta = document.querySelector('meta[name="color-scheme"]');
  if (csMeta) csMeta.setAttribute("content", isDark ? "dark" : "light");
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) {
    themeMeta.setAttribute("content", isDark ? "#00161E" : "#F3FAFF");
  }
  try {
    localStorage.setItem(THEME_STORAGE_KEY, mode);
    localStorage.setItem(LEGACY_THEME_KEY, mode);
  } catch {
    // ignore storage quota errors
  }
  listeners.forEach((cb) => cb());
}

export function subscribeTheme(callback) {
  listeners.add(callback);
  const onStorage = (e) => {
    if (e.key === THEME_STORAGE_KEY || e.key === LEGACY_THEME_KEY) {
      applyTheme(resolveIsDark() ? "dark" : "light");
    }
  };
  if (typeof window !== "undefined") {
    window.addEventListener("storage", onStorage);
  }
  return () => {
    listeners.delete(callback);
    if (typeof window !== "undefined") {
      window.removeEventListener("storage", onStorage);
    }
  };
}

export function toggleTheme() {
  const next = getThemeSnapshot() === "dark" ? "light" : "dark";
  applyTheme(next);
  return next;
}

export function useTheme() {
  return useSyncExternalStore(
    subscribeTheme,
    getThemeSnapshot,
    () => "light",
  );
}
