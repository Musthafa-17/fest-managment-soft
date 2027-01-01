import { getApps, initializeApp } from "firebase/app";
import { getAuth, GoogleAuthProvider } from "firebase/auth";
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  doc,
  getDocFromServer,
  setLogLevel,
} from "firebase/firestore";
import firebaseConfig from "../../firebase-applet-config.json";
import { PRIMARY_SUPER_ADMIN_EMAIL } from "./accessControl.ts";
import {
  classifyFirestoreRestResponse,
  hasValidFirebaseConfig,
  isOfflineOrUnavailableError,
  shouldReportConfigError,
} from "./firebaseDiagnostics.ts";

const app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);

function initDb() {
  const dbId = firebaseConfig.firestoreDatabaseId;
  if (typeof window === "undefined") {
    return getFirestore(app, dbId);
  }
  const transportSettings = {
    experimentalForceLongPolling: true,
    experimentalLongPollingOptions: { timeoutSeconds: 5 },
    useFetchStreams: false,
  };
  try {
    return initializeFirestore(
      app,
      {
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
        ...transportSettings,
      },
      dbId,
    );
  } catch {
    try {
      return initializeFirestore(
        app,
        {
          localCache: persistentLocalCache({}),
          ...transportSettings,
        },
        dbId,
      );
    } catch {
      return getFirestore(app, dbId);
    }
  }
}

setLogLevel("error");
export const db = initDb();
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.addScope("email");
googleProvider.addScope("profile");
googleProvider.setCustomParameters({ prompt: "select_account" });

export {
  PRIMARY_SUPER_ADMIN_EMAIL as PRIMARY_ADMIN_EMAIL,
  isGoogleSignInUser,
  isPrimarySuperAdminEmail,
  isPrimarySuperAdminUser,
} from "./accessControl.ts";

export const BOOTSTRAP_ADMIN_EMAILS = [PRIMARY_SUPER_ADMIN_EMAIL];

export const OperationType = {
  CREATE: "create",
  UPDATE: "update",
  DELETE: "delete",
  LIST: "list",
  GET: "get",
  WRITE: "write",
};

/**
 * Error raised for Firestore failures.
 *
 * `message` is deliberately short and PII-free, because it is what ends up in
 * toasts, error boundaries and third-party logs. The full diagnostic context
 * (operation, path, auth shape) is kept on `details` and only printed to the
 * console, with the email redacted.
 */
export class FirestoreOperationError extends Error {
  constructor(message, { operationType, path, cause, details } = {}) {
    super(message);
    this.name = "FirestoreOperationError";
    this.operationType = operationType ?? null;
    this.path = path ?? null;
    this.cause = cause;
    this.details = details ?? null;
  }
}

export function handleFirestoreError(error, operationType, path) {
  const user = auth.currentUser;
  const rawMessage = error instanceof Error ? error.message : String(error ?? "");
  const details = {
    operationType,
    path,
    reason: rawMessage,
    authInfo: {
      userId: user?.uid ?? null,
      emailVerified: user?.emailVerified ?? null,
      isAnonymous: user?.isAnonymous ?? null,
      tenantId: user?.tenantId ?? null,
      providerIds:
        user?.providerData?.map((provider) => provider.providerId ?? null) ?? [],
    },
  };

  // Never surface the user's email/uid in a thrown, UI-facing message.
  console.error(
    `Firestore Error [${operationType || "unknown"}]`,
    JSON.stringify({
      ...details,
      authInfo: {
        ...details.authInfo,
        email: user?.email ? "[redacted-email]" : null,
      },
    }),
  );

  throw new FirestoreOperationError(
    `Could not complete the ${operationType || "database"} request. Please try again, or contact an administrator if it keeps failing.`,
    { operationType, path, cause: error, details },
  );
}

async function verifyFirestoreRestReachability() {
  if (!hasValidFirebaseConfig(firebaseConfig) || typeof fetch !== "function") {
    return { reachable: false, configInvalid: true };
  }
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseConfig.projectId,
  )}/databases/${encodeURIComponent(
    firebaseConfig.firestoreDatabaseId || "(default)",
  )}/documents/config/activeFestival?key=${encodeURIComponent(
    firebaseConfig.apiKey,
  )}`;
  try {
    const controller =
      typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller
      ? setTimeout(() => controller.abort(), 8000)
      : null;
    try {
      const resp = await fetch(url, {
        method: "GET",
        cache: "no-store",
        signal: controller?.signal,
      });
      const text = resp.status === 200 ? "" : await resp.text().catch(() => "");
      return classifyFirestoreRestResponse(resp.status, text);
    } finally {
      if (timer) clearTimeout(timer);
    }
  } catch {
    return { reachable: false, configInvalid: false };
  }
}

let onlineRetryBound = false;

function scheduleOnlineRetry() {
  if (typeof window === "undefined" || onlineRetryBound) return;
  onlineRetryBound = true;
  const onOnline = () => {
    onlineRetryBound = false;
    window.removeEventListener("online", onOnline);
    void testConnection();
  };
  window.addEventListener("online", onOnline);
}

export async function testConnection() {
  const configValid = hasValidFirebaseConfig(firebaseConfig);
  if (shouldReportConfigError({ configValid })) {
    console.error("Please check your Firebase configuration.");
    return;
  }
  const isOnline =
    typeof navigator === "undefined" ? true : navigator.onLine !== false;
  if (!isOnline) {
    scheduleOnlineRetry();
    return;
  }
  try {
    await getDocFromServer(doc(db, "test", "connection"));
  } catch (error) {
    if (!isOfflineOrUnavailableError(error)) {
      return;
    }
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      scheduleOnlineRetry();
      return;
    }
    const restCheck = await verifyFirestoreRestReachability();
    if (
      shouldReportConfigError({
        configValid,
        restCheck,
        isOnline:
          typeof navigator === "undefined" ? true : navigator.onLine !== false,
      })
    ) {
      console.error("Please check your Firebase configuration.");
      return;
    }
    if (!restCheck.reachable) {
      scheduleOnlineRetry();
    }
  }
}

if (typeof window !== "undefined") {
  const runCheck = () => {
    setTimeout(() => {
      void testConnection();
    }, 1000);
  };
  if (
    typeof document !== "undefined" &&
    document.visibilityState === "hidden"
  ) {
    const onVisible = () => {
      if (document.visibilityState !== "hidden") {
        document.removeEventListener("visibilitychange", onVisible);
        runCheck();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
  } else if (
    typeof document !== "undefined" &&
    document.readyState === "loading"
  ) {
    document.addEventListener("DOMContentLoaded", runCheck, { once: true });
  } else {
    runCheck();
  }
}

export function sanitizeId(raw) {
  return String(raw || "")
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, "_")
    .slice(0, 128);
}

export function clampStr(val, maxLen) {
  return String(val ?? "").trim().slice(0, maxLen);
}
