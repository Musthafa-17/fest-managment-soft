/**
 * The one and only HTML-escaping helper for the melad pages.
 *
 * Historically `window.escapeHTML` was redefined in four different files
 * (dashboard.js, judge-portal.js, leader-portal.js, firebase.js) with subtly
 * different behaviour, so which version ran depended on <script> load order.
 * Everything now delegates to `escapeHTML` in core-utils.js, which is the pure,
 * unit-testable implementation.
 */
import { escapeHTML } from './core-utils.js';

export { escapeHTML };

/**
 * Publishes the helper as a page global for the legacy templates and inline
 * handlers that still call `window.escapeHTML(...)`.
 */
export function installGlobalEscapeHTML() {
    if (typeof window !== 'undefined') {
        window.escapeHTML = escapeHTML;
    }
    return escapeHTML;
}

export default escapeHTML;
