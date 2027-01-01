/**
 * FMS Engine — Master Unified Runtime Facade
 * Combines:
 *  - `algorithm` (`Algorithm Engine` v2): all pure deterministic, Admin & Super Admin logic
 *  - `os` (`Fest OS` v1): all UI, theme, tokens, icons, speed, motion & workspace systems
 *
 * Exposes `window.fmsEngine` and `window.FMS` globally for zero-overhead instant access.
 */

import { algorithmEngine, adminEngine, superAdminEngine, perfEngine, measureAction } from './algorithm-engine.js';
import { festOS } from './fest-os.js';

export const FMS_ENGINE_NAME = 'FMS Engine';
export const FMS_ENGINE_VERSION = '2.0.0';

export function getFmsHealth() {
    const start = typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now()
        : Date.now();
    const osHealth = festOS.health();
    const algReady = Boolean(
        algorithmEngine
        && algorithmEngine.admin
        && algorithmEngine.superAdmin
        && algorithmEngine.perf
    );
    const end = typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now()
        : Date.now();

    return {
        name: FMS_ENGINE_NAME,
        version: FMS_ENGINE_VERSION,
        ok: algReady && osHealth.ok,
        checkDurationMs: Math.round((end - start) * 1000) / 1000,
        algorithm: {
            name: algorithmEngine.name,
            version: algorithmEngine.version,
            adminOps: Object.keys(algorithmEngine.admin).length,
            superAdminOps: Object.keys(algorithmEngine.superAdmin).length,
            perfOps: Object.keys(algorithmEngine.perf).length,
        },
        os: osHealth,
    };
}

export const fmsEngine = Object.freeze({
    name: FMS_ENGINE_NAME,
    version: FMS_ENGINE_VERSION,
    algorithm: algorithmEngine,
    admin: adminEngine,
    superAdmin: superAdminEngine,
    perf: perfEngine,
    os: festOS,
    ui: festOS,
    measure: measureAction,
    health: getFmsHealth,
});

if (typeof window !== 'undefined') {
    window.fmsEngine = fmsEngine;
    window.FMS = fmsEngine;
}

export { algorithmEngine, adminEngine, superAdminEngine, perfEngine, festOS };
export default fmsEngine;
