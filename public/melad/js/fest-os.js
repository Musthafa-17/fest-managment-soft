/**
 * Fest OS — Unified UI, Design System, Speed & Workspace Operating System
 * Centralizes every UI concern in one coherent namespace (`window.festOS`):
 *  - `theme`     — Light / Dark / System polarity & toggle switch controls
 *  - `tokens`    — Super-Admin-locked visual tokens, accents, blur & logo
 *  - `icons`     — Geometric Duotone Squircle SVG icon registry & DOM hydrator
 *  - `speed`     — SWR cache, optimistic mutations, instant actions, view transitions,
 *                  hover prefetch, 60fps batched renderer, command palette & inspector
 *  - `workspace` — Admin OS split/tab/focus/dual modes, next-unscored jump, shortcuts
 *  - `motion`    — Compositor-safe View Transitions & concentric geometry math
 */

import { computeConcentricRadius } from './core-utils.js';
import {
    getStoredThemeMode,
    resolveEffectivePolarity,
    applyThemeMode,
    setThemeMode,
    toggleThemePolarity,
    bindThemeControls,
    createThemeToggleButton,
    registerPwaShell,
} from './theme-controller.js';
import {
    isSuperAdminUiContext,
    getPlatformDefaults,
    getLocalOverrides,
    getMotionMode,
    getEffectiveEngineState,
    applyUiEngineTokens,
    setPlatformUiDefaults,
    setLocalUiOverride,
    setMotionMode,
    resetLocalUiOverrides,
    applyPlatformLogo,
} from './ui-engine.js';
import {
    UI_ICON_NAMES,
    getIconSpec,
    uiIcon,
    hydrateUiIcons,
} from './icon-registry.js';
import {
    getCachedSnapshot,
    setCachedSnapshot,
    readWithSWR,
    invalidateCache,
    scheduleIdle,
    showActionToast,
    optimisticMutate,
    runInstantAction,
    runWithViewTransition,
    enableHoverPrefetch,
    renderBatchedList,
    getRecentItems,
    recordRecentItem,
    getFavoriteItems,
    toggleFavoriteItem,
    openInspector,
    closeInspector,
    isInspectorOpen,
    openCommandPalette,
    closeCommandPalette,
    initCommandPalette,
} from './speed-engine.js';

export const FEST_OS_NAME = 'Fest OS';
export const FEST_OS_VERSION = '1.0.0';

const themeSubsystem = Object.freeze({
    getStoredThemeMode,
    resolveEffectivePolarity,
    applyThemeMode,
    setThemeMode,
    toggleThemePolarity,
    bindThemeControls,
    createThemeToggleButton,
    registerPwaShell,
});

const tokensSubsystem = Object.freeze({
    isSuperAdminUiContext,
    getPlatformDefaults,
    getLocalOverrides,
    getMotionMode,
    getEffectiveEngineState,
    applyUiEngineTokens,
    setPlatformUiDefaults,
    setLocalUiOverride,
    setMotionMode,
    resetLocalUiOverrides,
    applyPlatformLogo,
});

const iconsSubsystem = Object.freeze({
    UI_ICON_NAMES,
    getIconSpec,
    uiIcon,
    hydrateUiIcons,
});

const speedSubsystem = Object.freeze({
    getCachedSnapshot,
    setCachedSnapshot,
    readWithSWR,
    invalidateCache,
    scheduleIdle,
    showActionToast,
    optimisticMutate,
    runInstantAction,
    runWithViewTransition,
    enableHoverPrefetch,
    renderBatchedList,
    getRecentItems,
    recordRecentItem,
    getFavoriteItems,
    toggleFavoriteItem,
    openInspector,
    closeInspector,
    isInspectorOpen,
    openCommandPalette,
    closeCommandPalette,
    initCommandPalette,
});

const workspaceSubsystem = Object.freeze({
    setMode: (mode) => (typeof window !== 'undefined' && window.adminOS?.setMode?.(mode)),
    nextUnscored: () => (typeof window !== 'undefined' && window.adminOS?.nextUnscored?.()),
    openShortcuts: () => (typeof window !== 'undefined' && window.adminOS?.openShortcuts?.()),
    refreshQuickChips: () => (typeof window !== 'undefined' && window.adminOS?.refreshQuickChips?.()),
});

const motionSubsystem = Object.freeze({
    runWithViewTransition,
    computeConcentricRadius,
});

export function initFestOS() {
    if (typeof document !== 'undefined') {
        applyThemeMode(getStoredThemeMode());
        applyUiEngineTokens(getEffectiveEngineState());
        bindThemeControls();
        hydrateUiIcons(document);
        enableHoverPrefetch();
    }
    return festOS;
}

export function getFestOSHealth() {
    return {
        name: FEST_OS_NAME,
        version: FEST_OS_VERSION,
        ok: true,
        themePolarity: resolveEffectivePolarity(getStoredThemeMode()),
        iconCount: UI_ICON_NAMES.length,
        hasWorkspaceShell: typeof window !== 'undefined' && Boolean(window.adminOS),
        accentPreset: getEffectiveEngineState().accentPreset,
        motionMode: getMotionMode(),
    };
}

export const festOS = Object.freeze({
    name: FEST_OS_NAME,
    version: FEST_OS_VERSION,
    theme: themeSubsystem,
    tokens: tokensSubsystem,
    icons: iconsSubsystem,
    speed: speedSubsystem,
    workspace: workspaceSubsystem,
    motion: motionSubsystem,
    init: initFestOS,
    health: getFestOSHealth,
});

if (typeof window !== 'undefined') {
    window.festOS = festOS;
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => hydrateUiIcons(document), { once: true });
    }
}

export default festOS;
