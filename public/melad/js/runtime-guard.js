/**
 * Shared Runtime Guard — Structured Logging, Firestore Error Context,
 * Payload Sanitization, Retry Helper & Safe Event Delegation.
 * Runs in both browser ESM modules and Node unit tests.
 */

export const OperationType = Object.freeze({
    CREATE: 'create',
    UPDATE: 'update',
    DELETE: 'delete',
    LIST: 'list',
    GET: 'get',
    WRITE: 'write'
});

function isDebugEnabled() {
    try {
        if (typeof window === 'undefined') return false;
        return window.localStorage?.getItem('fms_debug') === '1';
    } catch (_) {
        return false;
    }
}

export function createLogger(scope = 'fms') {
    const prefix = `[${scope}]`;
    return Object.freeze({
        debug(...args) {
            if (isDebugEnabled()) {
                console.info(prefix, ...args);
            }
        },
        info(...args) {
            if (isDebugEnabled()) {
                console.info(prefix, ...args);
            }
        },
        warn(...args) {
            console.warn(prefix, ...args);
        },
        error(...args) {
            console.error(prefix, ...args);
        }
    });
}

export function buildFirestoreErrorInfo(error, operationType = OperationType.GET, path = null, authUser = null) {
    return {
        error: error instanceof Error ? error.message : String(error),
        operationType: Object.values(OperationType).includes(operationType)
            ? operationType
            : OperationType.GET,
        path: path ? String(path) : null,
        authInfo: {
            userId: authUser?.uid ?? null,
            email: authUser?.email ?? null,
            emailVerified: authUser?.emailVerified ?? null,
            isAnonymous: authUser?.isAnonymous ?? null,
            tenantId: authUser?.tenantId ?? null,
            providerInfo: Array.isArray(authUser?.providerData)
                ? authUser.providerData.map(provider => ({
                    providerId: provider?.providerId ?? null,
                    email: provider?.email ?? null
                }))
                : []
        }
    };
}

export function handleFirestoreError(error, operationType = OperationType.GET, path = null, authUser = null) {
    const info = buildFirestoreErrorInfo(error, operationType, path, authUser);
    // The message ends up in toasts, error banners and third-party logs, so it
    // must not carry the signed-in user's email/uid. Full (redacted) context is
    // logged for debugging and attached to the error for callers that want it.
    const redacted = JSON.stringify({
        ...info,
        authInfo: { ...info.authInfo, email: info.authInfo.email ? '[redacted-email]' : null }
    });
    console.error('Firestore Error:', redacted);
    const friendly = `Could not complete the ${info.operationType} request. Please try again, or contact an administrator if it keeps failing.`;
    const wrapped = new Error(friendly);
    wrapped.name = 'FirestoreOperationError';
    wrapped.details = info;
    throw wrapped;
}

export function isQuotaError(error) {
    const msg = String(error?.message || error || '').toLowerCase();
    const code = String(error?.code || '').toLowerCase();
    return code === 'resource-exhausted' || msg.includes('quota exceeded') || msg.includes('free daily');
}

export function isTransientError(error) {
    if (isQuotaError(error)) return false;
    const code = String(error?.code || '').toLowerCase();
    return code === 'unavailable' || code === 'deadline-exceeded' || code === 'aborted';
}

export async function withRetry(fn, { retries = 2, baseDelayMs = 250 } = {}) {
    const maxAttempts = Math.max(1, Number(retries) + 1);
    let lastError;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
        try {
            return await fn(attempt);
        } catch (err) {
            lastError = err;
            if (attempt >= maxAttempts - 1 || !isTransientError(err)) {
                throw err;
            }
            const delay = Math.min(2500, baseDelayMs * Math.pow(2, attempt));
            await new Promise(resolve => setTimeout(resolve, delay));
        }
    }
    throw lastError;
}

export function clampString(value, maxLength, fallback = '') {
    const text = String(value ?? '').trim();
    if (!text) return fallback;
    return text.slice(0, Math.max(0, Number(maxLength) || 0));
}

export function clampNumber(value, min = 0, max = 1000000, fallback = 0) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
}

export const TENANT_LIMITS = Object.freeze({
    id: 128,
    name: 140,
    chestNo: 30,
    className: 60,
    notes: 300,
    title: 160,
    category: 60,
    date: 30,
    maxFinanceAmount: 100000000,
    maxTeamPoints: 5000,
    email: 160
});

export function sanitizeStudentPayload(input = {}) {
    const gender = ['Boys', 'Girls', 'Other'].includes(input.gender) ? input.gender : 'Boys';
    return {
        ...input,
        name: clampString(input.name, 120),
        chestNo: clampString(input.chestNo, TENANT_LIMITS.chestNo),
        className: clampString(input.className, TENANT_LIMITS.className),
        gender
    };
}

export function sanitizeFinancePayload(input = {}) {
    const type = input.type === 'income' ? 'income' : 'expense';
    const base = {
        ...input,
        type,
        category: clampString(input.category, TENANT_LIMITS.category, 'General'),
        amount: clampNumber(input.amount, 0, TENANT_LIMITS.maxFinanceAmount, 0),
        date: clampString(input.date, TENANT_LIMITS.date)
    };
    if ('title' in input) base.title = clampString(input.title, TENANT_LIMITS.name);
    if ('notes' in input) base.notes = clampString(input.notes, TENANT_LIMITS.notes);
    if ('remarks' in input) base.remarks = clampString(input.remarks, 500);
    return base;
}

export function sanitizeAnnouncementPayload(input = {}) {
    const allowedCategories = ['General', 'Schedule', 'Results', 'Urgent'];
    return {
        ...input,
        title: clampString(input.title, TENANT_LIMITS.title),
        body: clampString(input.body, 2500),
        category: allowedCategories.includes(input.category) ? input.category : 'General',
        dateLabel: clampString(input.dateLabel, 60),
        pinned: Boolean(input.pinned),
        published: Boolean(input.published)
    };
}

export function validateTenantId(id) {
    const value = String(id ?? '').trim();
    return /^[a-zA-Z0-9_-]{1,128}$/.test(value);
}

export function delegateEvent(root, eventType, selector, handler) {
    if (!root || typeof root.addEventListener !== 'function') return () => {};
    const listener = (event) => {
        const match = event.target?.closest?.(selector);
        if (match && root.contains(match)) {
            handler(event, match);
        }
    };
    root.addEventListener(eventType, listener);
    return () => root.removeEventListener(eventType, listener);
}

export function batchAppendFragment(container, nodes = []) {
    if (!container || typeof document === 'undefined') return;
    const fragment = document.createDocumentFragment();
    for (const node of nodes) {
        if (node) fragment.appendChild(node);
    }
    container.appendChild(fragment);
}

const PLACEHOLDER_PROJECT_IDS = new Set([
    'remixed-project-id',
    'your-project-id',
    'replace-me'
]);

export function hasValidFirebaseConfig(cfg) {
    if (!cfg || typeof cfg !== 'object') return false;
    const projectId = typeof cfg.projectId === 'string' ? cfg.projectId.trim() : '';
    const apiKey = typeof cfg.apiKey === 'string' ? cfg.apiKey.trim() : '';
    const dbId = typeof cfg.firestoreDatabaseId === 'string' ? cfg.firestoreDatabaseId.trim() : '';
    if (!projectId || PLACEHOLDER_PROJECT_IDS.has(projectId)) return false;
    if (!apiKey || apiKey === 'YOUR_API_KEY') return false;
    if (!dbId) return false;
    return true;
}

export function isOfflineOrUnavailableError(error) {
    if (!error || typeof error !== 'object') return false;
    const code = typeof error.code === 'string' ? error.code.toLowerCase() : '';
    if (code === 'unavailable') return true;
    const message = typeof error.message === 'string' ? error.message.toLowerCase() : '';
    return (
        message.includes('the client is offline') ||
        message.includes('could not reach cloud firestore backend') ||
        message.includes('code=unavailable')
    );
}

export function classifyFirestoreRestResponse(status, bodyText = '') {
    if (status === 200) {
        return { reachable: true, configInvalid: false };
    }
    const text = String(bodyText || '').toLowerCase();
    if (status === 400) {
        return { reachable: false, configInvalid: true };
    }
    if (status === 403) {
        const isKeyOrProjectInvalid =
            text.includes('api_key_invalid') ||
            text.includes('api key not valid') ||
            text.includes('invalid api key') ||
            text.includes('api has not been used') ||
            text.includes('project disabled') ||
            text.includes('project has been deleted');
        return isKeyOrProjectInvalid
            ? { reachable: false, configInvalid: true }
            : { reachable: true, configInvalid: false };
    }
    if (status === 404) {
        const isMissingDocument =
            /document\s+"[^"]*\/documents\/[^"]*"\s+not\s+found/.test(text) ||
            text.includes('document not found');
        if (isMissingDocument) {
            return { reachable: true, configInvalid: false };
        }
        const isMissingDatabase =
            text.includes('does not exist') ||
            /database\s+\(?[^)]*\)?\s+not\s+found/.test(text);
        const isMissingProject = /project\s+['"]?[a-z0-9-]+['"]?\s+(not found|does not exist)/.test(text);
        return (isMissingDatabase || isMissingProject)
            ? { reachable: false, configInvalid: true }
            : { reachable: true, configInvalid: false };
    }
    return { reachable: false, configInvalid: false };
}

export async function verifyFirestoreRestReachability(firebaseConfig, fetchFn = (typeof fetch === 'function' ? fetch : null)) {
    if (!hasValidFirebaseConfig(firebaseConfig)) {
        return { reachable: false, configInvalid: true };
    }
    if (typeof fetchFn !== 'function') {
        return { reachable: true, configInvalid: false };
    }
    const dbId = String(firebaseConfig.firestoreDatabaseId || '(default)');
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/${encodeURIComponent(dbId)}/documents/test/connection?key=${encodeURIComponent(firebaseConfig.apiKey)}`;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 5000) : null;
    try {
        const resp = await fetchFn(url, {
            method: 'GET',
            cache: 'no-store',
            signal: controller ? controller.signal : undefined
        });
        const text = resp.status === 200 ? '' : await resp.text().catch(() => '');
        return classifyFirestoreRestResponse(resp.status, text);
    } catch (_) {
        return { reachable: false, configInvalid: false };
    } finally {
        if (timer) clearTimeout(timer);
    }
}

export async function runConnectionCheck(db, getDocFromServerFn, docFn, options = {}) {
    const { firebaseConfig = null, fetchFn = (typeof fetch === 'function' ? fetch : null) } = options || {};
    if (firebaseConfig && !hasValidFirebaseConfig(firebaseConfig)) {
        console.error('Please check your Firebase configuration.');
        return { ok: false, offline: true, configInvalid: true, reachable: false };
    }

    try {
        if (!db || typeof getDocFromServerFn !== 'function' || typeof docFn !== 'function') {
            return { ok: false, offline: false, configInvalid: false };
        }
        await getDocFromServerFn(docFn(db, 'test', 'connection'));
        return { ok: true, offline: false, configInvalid: false, reachable: true };
    } catch (error) {
        const msg = String(error?.message || '').toLowerCase();
        const isOffline = isOfflineOrUnavailableError(error) || msg.includes('the client is offline');
        if (!isOffline) {
            return { ok: false, offline: false, configInvalid: false, reachable: true, error };
        }
        if (!firebaseConfig) {
            console.error('Please check your Firebase configuration.');
            return { ok: false, offline: true, configInvalid: true, reachable: false, error };
        }
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            return { ok: false, offline: true, configInvalid: false, reachable: false, error };
        }
        const restCheck = await verifyFirestoreRestReachability(firebaseConfig, fetchFn);
        if (restCheck.configInvalid) {
            console.error('Please check your Firebase configuration.');
        }
        return {
            ok: false,
            offline: true,
            configInvalid: Boolean(restCheck.configInvalid),
            reachable: Boolean(restCheck.reachable),
            error
        };
    }
}

