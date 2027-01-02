/**
 * Algorithm Engine — Deterministic Core, Admin & Super Admin Engine
 * Pure zero-DOM, zero-Firebase module (runs in both browser ESM and Node test runner).
 *
 * Designed for millisecond execution via O(1) Map indexing, bounded LRU memoization,
 * pre-validated batch planning, and single-pass reductions.
 *
 * Namespaces:
 *  - Core math, ranking, judge aggregation, auditing, chest allocation, scheduling, search
 *  - `admin`      — Every festival Admin operation (students, teams, categories, programs,
 *                   entries, marks, results, schedules, finance, backup/diff, notices, audit logs)
 *  - `superAdmin` — Every platform Super Admin operation (RBAC guards, slugs, festival lifecycle,
 *                   expiry alerts, platform metrics, tenant health, directory, UI policy defaults)
 *  - `perf`       — O(1) index builders, bounded LRU memoizer, action timer, batch planner
 */

import {
    slugifyFestName,
    resolveSlugFromPathname,
    normalizeRole,
    hasSuperAdminAccess,
    hasFestAccess,
    normalizeGenderValue,
    parseBulkStudentsText,
    detectScheduleConflicts,
    chunkOperations,
    validateBackupPayload,
    UI_ACCENT_PRESETS,
    DEFAULT_UI_ENGINE,
    resolveUiEngineConfig,
    mergeUiEngineOverrides,
    safePlatformLogoUrl,
    DEFAULT_PLATFORM_HOME,
    resolvePlatformHomeConfig,
    filterPublicDirectory,
    resolveFeaturedFest,
    findNextPendingItem,
} from './core-utils.js';

export const ENGINE_NAME = 'Algorithm Engine';
export const ENGINE_VERSION = '2.0.0';
export const PRIMARY_SUPER_ADMIN_EMAIL = 'festmanagementsoft@gmail.com';

export const DEFAULT_POINT_SCALE = Object.freeze({
    firstPlacePoints: 10,
    secondPlacePoints: 7,
    thirdPlacePoints: 4,
    groupFirstPoints: 10,
    groupSecondPoints: 7,
    groupThirdPoints: 4,
});

export const DEFAULT_ZONES = Object.freeze(['Zero', 'Ground', 'Mid', 'High']);

/* ── 0. High-Speed Indexing, Memoization & Timing Primitives ── */

function nowMs() {
    if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
        return performance.now();
    }
    return Date.now();
}

export function measureAction(name, fn) {
    const start = nowMs();
    const result = fn();
    const durationMs = Math.round((nowMs() - start) * 1000) / 1000;
    return { name: String(name || 'action'), result, durationMs };
}

export function createIndex(items = [], keyFn = (x) => x?.id) {
    const map = new Map();
    const list = Array.isArray(items) ? items : [];
    for (let i = 0; i < list.length; i++) {
        const item = list[i];
        const key = keyFn(item, i);
        if (key !== undefined && key !== null && key !== '') {
            map.set(String(key), item);
        }
    }
    return map;
}

export function createGroupIndex(items = [], keyFn = (x) => x?.id) {
    const map = new Map();
    const list = Array.isArray(items) ? items : [];
    for (let i = 0; i < list.length; i++) {
        const item = list[i];
        const key = keyFn(item, i);
        if (key === undefined || key === null || key === '') continue;
        const k = String(key);
        let bucket = map.get(k);
        if (!bucket) {
            bucket = [];
            map.set(k, bucket);
        }
        bucket.push(item);
    }
    return map;
}

export function memoizeSelector(fn, keyFn = (...args) => JSON.stringify(args), { maxEntries = 64 } = {}) {
    const cap = Math.max(4, Number(maxEntries) || 64);
    const cache = new Map();
    const memoized = (...args) => {
        const key = keyFn(...args);
        if (cache.has(key)) {
            const val = cache.get(key);
            cache.delete(key);
            cache.set(key, val);
            return val;
        }
        const computed = fn(...args);
        if (cache.size >= cap) {
            const oldest = cache.keys().next().value;
            if (oldest !== undefined) cache.delete(oldest);
        }
        cache.set(key, computed);
        return computed;
    };
    memoized.clear = () => cache.clear();
    memoized.size = () => cache.size;
    return memoized;
}

export function planFirestoreBatches(ops = [], maxOps = 450) {
    const safeLimit = Math.max(1, Math.min(450, Math.floor(Number(maxOps) || 450)));
    const list = Array.isArray(ops) ? ops.filter(Boolean) : [];
    const batches = chunkOperations(list, safeLimit);
    return {
        batches,
        batchCount: batches.length,
        totalOps: list.length,
        maxOpsPerBatch: safeLimit,
    };
}

/* ── 1. Precision Numeric & Grade Utilities ── */

export function roundScore(value = 0) {
    const n = Number(value);
    if (!Number.isFinite(n)) return 0;
    return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function clampScore(value, maxMarks = 100) {
    const safeMax = Math.max(1, Number(maxMarks) || 100);
    const n = Number(value);
    if (!Number.isFinite(n)) return 0;
    return Math.max(0, Math.min(safeMax, n));
}

export function computeGrade(score, maxMarks = 100) {
    const safeMax = Math.max(1, Number(maxMarks) || 100);
    const num = Number(score);
    if (!Number.isFinite(num) || num <= 0) return 'None';
    const pct = (num / safeMax) * 100;
    if (pct >= 90) return 'A+';
    if (pct >= 80) return 'A';
    if (pct >= 70) return 'B';
    if (pct >= 60) return 'C';
    return 'None';
}

export function getPlacementPoints(rank, programType = 'individual', pointSettings = DEFAULT_POINT_SCALE) {
    const cfg = { ...DEFAULT_POINT_SCALE, ...(pointSettings || {}) };
    const isGroup = programType === 'group';
    if (rank === 1) return Number(isGroup ? cfg.groupFirstPoints : cfg.firstPlacePoints) || 0;
    if (rank === 2) return Number(isGroup ? cfg.groupSecondPoints : cfg.secondPlacePoints) || 0;
    if (rank === 3) return Number(isGroup ? cfg.groupThirdPoints : cfg.thirdPlacePoints) || 0;
    return 0;
}

export function splitGroupPoints(totalPoints, memberCount = 1) {
    const count = Math.max(1, Math.floor(Number(memberCount) || 1));
    const total = roundScore(totalPoints);
    const perMember = roundScore(total / count);
    const totalCents = Math.round(total * 100);
    const baseCents = Math.floor(totalCents / count);
    const remainder = totalCents - baseCents * count;
    const shares = Array.from({ length: count }, (_, idx) => (baseCents + (idx < remainder ? 1 : 0)) / 100);
    return { perMember, shares, remainderCents: remainder };
}

/* ── 2. Dense & Tie-Aware Competition Ranking ── */

export function rankDense(items, getScoreFn, rankPropName = 'rank') {
    if (!Array.isArray(items) || items.length === 0) return items || [];

    const scored = new Array(items.length);
    for (let i = 0; i < items.length; i++) {
        scored[i] = { item: items[i], idx: i, score: Number(getScoreFn(items[i]) || 0) };
    }

    scored.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.idx - b.idx));

    let currentRank = 0;
    let prevScore = null;
    const out = new Array(scored.length);
    for (let i = 0; i < scored.length; i++) {
        const entry = scored[i];
        if (prevScore === null || entry.score !== prevScore) {
            currentRank += 1;
            prevScore = entry.score;
        }
        entry.item[rankPropName] = currentRank;
        out[i] = entry.item;
    }
    return out;
}

export function rankEntriesWithPoints(entries = [], {
    programType = 'individual',
    pointSettings = DEFAULT_POINT_SCALE,
    maxMarks = 100,
    topPlacements = 3,
} = {}) {
    const safeMax = Math.max(1, Number(maxMarks) || 100);
    const list = Array.isArray(entries) ? entries : [];
    const normalized = new Array(list.length);
    for (let i = 0; i < list.length; i++) {
        const entry = list[i];
        normalized[i] = { ...entry, score: clampScore(entry?.score ?? 0, safeMax) };
    }

    normalized.sort((a, b) => b.score - a.score);

    let currentRank = 0;
    let lastScore = null;
    const result = new Array(normalized.length);

    for (let i = 0; i < normalized.length; i++) {
        const entry = normalized[i];
        if (entry.score <= 0) {
            result[i] = { ...entry, rank: 0, grade: entry.manualGrade || 'None', points: 0 };
            continue;
        }
        if (lastScore === null || entry.score < lastScore) {
            currentRank += 1;
            lastScore = entry.score;
        }
        const rank = currentRank <= topPlacements ? currentRank : 0;
        const grade = entry.manualGrade || computeGrade(entry.score, safeMax);
        const points = getPlacementPoints(rank, programType, pointSettings);
        result[i] = { ...entry, rank, grade, points };
    }
    return result;
}

/* ── 3. Multi-Judge Aggregation & Outlier Detection ── */

export function aggregateJudgeScores(scores = [], {
    strategy = 'mean',
    maxMarks = 100,
    outlierSpreadThreshold = 20,
} = {}) {
    const raw = Array.isArray(scores) ? scores : [];
    const valid = [];
    for (let i = 0; i < raw.length; i++) {
        const v = Number(raw[i]);
        if (Number.isFinite(v) && v >= 0) valid.push(clampScore(v, maxMarks));
    }
    valid.sort((a, b) => a - b);

    if (valid.length === 0) {
        return { finalScore: 0, mean: 0, median: 0, trimmedMean: 0, spread: 0, stdDev: 0, isOutlierFlagged: false, count: 0 };
    }

    const count = valid.length;
    let sum = 0;
    for (let i = 0; i < count; i++) sum += valid[i];
    const mean = roundScore(sum / count);
    const mid = Math.floor(count / 2);
    const median = count % 2 === 1
        ? roundScore(valid[mid])
        : roundScore((valid[mid - 1] + valid[mid]) / 2);

    const trimmedStart = count >= 3 ? 1 : 0;
    const trimmedEnd = count >= 3 ? count - 1 : count;
    let trimSum = 0;
    for (let i = trimmedStart; i < trimmedEnd; i++) trimSum += valid[i];
    const trimmedMean = roundScore(trimSum / (trimmedEnd - trimmedStart));

    const min = valid[0];
    const max = valid[count - 1];
    const spread = roundScore(max - min);
    let sqDiff = 0;
    for (let i = 0; i < count; i++) sqDiff += Math.pow(valid[i] - mean, 2);
    const stdDev = roundScore(Math.sqrt(sqDiff / count));

    const finalScore = strategy === 'median'
        ? median
        : strategy === 'trimmed'
            ? trimmedMean
            : mean;

    return {
        finalScore,
        mean,
        median,
        trimmedMean,
        min,
        max,
        spread,
        stdDev,
        count,
        isOutlierFlagged: count >= 2 && spread >= outlierSpreadThreshold,
    };
}

/* ── 4. Team Standings, Championship Gap & Rank Deltas ── */

export function computeTeamStandings(teams = [], publishedResults = []) {
    const map = new Map();
    const teamList = Array.isArray(teams) ? teams : [];
    for (let i = 0; i < teamList.length; i++) {
        const team = teamList[i];
        if (!team || !team.id) continue;
        const bonus = Number(team.bonusPoints || 0);
        const deduction = Number(team.deductionPoints || 0);
        map.set(team.id, {
            ...team,
            programPoints: 0,
            bonusPoints: bonus,
            deductionPoints: deduction,
            totalPoints: roundScore(bonus - deduction),
            firstCount: 0,
            secondCount: 0,
            thirdCount: 0,
            winnerCount: 0,
        });
    }

    const resList = Array.isArray(publishedResults) ? publishedResults : [];
    for (let i = 0; i < resList.length; i++) {
        const winners = Array.isArray(resList[i]?.winners) ? resList[i].winners : [];
        for (let j = 0; j < winners.length; j++) {
            const w = winners[j];
            const target = map.get(w?.teamId);
            if (!target) continue;
            const pts = Number(w?.points || 0);
            target.programPoints = roundScore(target.programPoints + pts);
            target.totalPoints = roundScore(target.totalPoints + pts);
            if (w.rank === 1) target.firstCount += 1;
            else if (w.rank === 2) target.secondCount += 1;
            else if (w.rank === 3) target.thirdCount += 1;
            if (w.rank >= 1 && w.rank <= 3) target.winnerCount += 1;
        }
    }

    const sorted = Array.from(map.values()).sort((a, b) => {
        if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
        if (b.firstCount !== a.firstCount) return b.firstCount - a.firstCount;
        if (b.secondCount !== a.secondCount) return b.secondCount - a.secondCount;
        if (b.thirdCount !== a.thirdCount) return b.thirdCount - a.thirdCount;
        const nameA = String(a.name || '').toLowerCase();
        const nameB = String(b.name || '').toLowerCase();
        return nameA < nameB ? -1 : nameA > nameB ? 1 : 0;
    });

    let currentRank = 0;
    let prevKey = null;
    for (let i = 0; i < sorted.length; i++) {
        const team = sorted[i];
        const key = `${team.totalPoints}:${team.firstCount}:${team.secondCount}`;
        if (prevKey === null || key !== prevKey) {
            currentRank += 1;
            prevKey = key;
        }
        team.rank = currentRank;
    }
    return sorted;
}

export function computeChampionshipGap(standings = [], { remainingEvents = 0, maxPointsPerEvent = 10 } = {}) {
    if (!Array.isArray(standings) || standings.length === 0) {
        return { leader: null, runnerUp: null, leadGap: 0, maxRemainingSwing: 0, isClinched: false, isTiedForFirst: false };
    }
    const leader = standings[0];
    const runnerUp = standings[1] || null;
    const leadGap = runnerUp ? roundScore(Number(leader.totalPoints || 0) - Number(runnerUp.totalPoints || 0)) : roundScore(leader.totalPoints || 0);
    const maxRemainingSwing = roundScore(Math.max(0, Number(remainingEvents) || 0) * Math.max(0, Number(maxPointsPerEvent) || 0));
    const isTiedForFirst = Boolean(runnerUp && Math.abs(leadGap) < 0.001);
    const isClinched = Boolean(runnerUp && remainingEvents >= 0 && leadGap > maxRemainingSwing);
    return { leader, runnerUp, leadGap, maxRemainingSwing, isClinched, isTiedForFirst };
}

export function computeRankDeltas(previousStandings = [], currentStandings = [], idKey = 'id') {
    const prevRankMap = new Map();
    const prevList = Array.isArray(previousStandings) ? previousStandings : [];
    for (let i = 0; i < prevList.length; i++) {
        const id = prevList[i]?.[idKey];
        if (id !== undefined && id !== null) {
            prevRankMap.set(String(id), Number(prevList[i].rank) || i + 1);
        }
    }

    const currList = Array.isArray(currentStandings) ? currentStandings : [];
    const out = new Array(currList.length);
    for (let i = 0; i < currList.length; i++) {
        const item = currList[i];
        const currRank = Number(item?.rank) || i + 1;
        const id = item?.[idKey];
        const prevRank = prevRankMap.has(String(id)) ? prevRankMap.get(String(id)) : currRank;
        const rankDelta = prevRank - currRank;
        out[i] = {
            ...item,
            rank: currRank,
            previousRank: prevRank,
            rankDelta,
            trend: rankDelta > 0 ? 'up' : rankDelta < 0 ? 'down' : 'flat',
        };
    }
    return out;
}

/* ── 5. Anomaly & Audit Engine ── */

export function auditProgramScores(entries = [], { maxMarks = 100, outlierSpreadThreshold = 20 } = {}) {
    const safeMax = Math.max(1, Number(maxMarks) || 100);
    const list = Array.isArray(entries) ? entries : [];
    const missing = [];
    const outOfRange = [];
    const highVariance = [];
    const seenIds = new Set();
    const duplicates = [];
    const buckets = new Map();
    let validSum = 0;
    let validCount = 0;

    for (let i = 0; i < list.length; i++) {
        const entry = list[i];
        const id = String(entry?.id || entry?.chestNo || entry?.slotCode || `row-${i + 1}`);
        if (seenIds.has(id)) duplicates.push(id);
        seenIds.add(id);

        if (Array.isArray(entry?.judgeScores) && entry.judgeScores.length > 0) {
            const agg = aggregateJudgeScores(entry.judgeScores, { maxMarks: safeMax, outlierSpreadThreshold });
            if (agg.isOutlierFlagged) {
                highVariance.push({ id, spread: agg.spread, scores: entry.judgeScores });
            }
        }

        const raw = entry?.score;
        if (raw === null || raw === undefined || raw === '') {
            missing.push(id);
            continue;
        }
        const n = Number(raw);
        if (!Number.isFinite(n) || n < 0 || n > safeMax) {
            outOfRange.push({ id, score: raw });
            continue;
        }
        if (n > 0) {
            validSum += n;
            validCount += 1;
            const key = roundScore(n);
            let bucket = buckets.get(key);
            if (!bucket) {
                bucket = [];
                buckets.set(key, bucket);
            }
            bucket.push(String(entry?.chestNo || entry?.slotCode || entry?.id || `row-${i + 1}`));
        }
    }

    const ties = [];
    buckets.forEach((ids, score) => {
        if (ids.length > 1) ties.push({ score, ids });
    });

    return {
        total: list.length,
        scoredCount: validCount,
        averageScore: validCount > 0 ? roundScore(validSum / validCount) : 0,
        missing,
        outOfRange,
        highVariance,
        duplicates,
        ties,
        hasIssues: missing.length > 0 || outOfRange.length > 0 || highVariance.length > 0 || duplicates.length > 0,
    };
}

/* ── 6. Zone-Series Chest Number Allocator ── */

export function compareClassNames(classA = '', classB = '') {
    const a = String(classA || '').trim();
    const b = String(classB || '').trim();
    if (!a && !b) return 0;
    if (!a) return 1;
    if (!b) return -1;
    const numA = parseInt((a.match(/\d+/) || [])[0] || '', 10);
    const numB = parseInt((b.match(/\d+/) || [])[0] || '', 10);
    const hasA = Number.isFinite(numA);
    const hasB = Number.isFinite(numB);
    if (hasA && hasB && numA !== numB) return numA - numB;
    if (hasA !== hasB) return hasA ? -1 : 1;
    return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

export function getZoneSeriesBase(zoneType = '', zonesList = DEFAULT_ZONES) {
    const clean = String(zoneType || '').trim();
    const active = Array.isArray(zonesList) && zonesList.length > 0 ? zonesList : DEFAULT_ZONES;
    const alias = clean === 'Zero Ground Zone' ? 'Zero' : clean === 'Age Group' ? 'Mid' : clean === 'General' ? 'High' : clean;
    const directIdx = active.findIndex((z) => z === clean || z === alias);
    if (directIdx !== -1) return (directIdx + 1) * 100;
    if (alias === 'Zero') return 100;
    if (alias === 'Ground') return 200;
    if (alias === 'Mid') return 300;
    if (alias === 'High') return 400;
    return 100;
}

export function allocateNextChestNumber({ zoneType = 'Zero', existingChests = [], zonesList = DEFAULT_ZONES, seriesSpan = 100 } = {}) {
    const base = getZoneSeriesBase(zoneType, zonesList);
    const occupied = new Set();
    const list = Array.isArray(existingChests) ? existingChests : [];
    let maxInSeries = base;
    for (let i = 0; i < list.length; i++) {
        const raw = String(list[i] ?? '').trim();
        if (!raw) continue;
        occupied.add(raw);
        const n = parseInt(raw.replace(/\D/g, ''), 10);
        if (Number.isFinite(n) && n >= base && n < base + seriesSpan && n > maxInSeries) {
            maxInSeries = n;
        }
    }
    let candidate = maxInSeries + 1;
    while (occupied.has(String(candidate))) candidate += 1;
    return String(candidate);
}

export function detectDuplicateChestNumbers(students = []) {
    const counts = new Map();
    const list = Array.isArray(students) ? students : [];
    for (let i = 0; i < list.length; i++) {
        const s = list[i];
        const chest = String(s?.chestNo ?? s?.chestNumber ?? '').trim();
        if (!chest) continue;
        let ids = counts.get(chest);
        if (!ids) {
            ids = [];
            counts.set(chest, ids);
        }
        ids.push(s.id || s.name || chest);
    }
    const out = [];
    counts.forEach((ids, chestNo) => {
        if (ids.length > 1) out.push({ chestNo, count: ids.length, studentRefs: ids });
    });
    return out;
}

/* ── 7. Schedule Conflict & Stage Load Balancing ── */

export function parseTimeMinutes(rawTime) {
    const str = String(rawTime || '').trim();
    const match = str.match(/^(\d{1,2}):(\d{2})(?:\s*(AM|PM))?$/i);
    if (!match) return null;
    let hours = parseInt(match[1], 10);
    const mins = parseInt(match[2], 10);
    const ampm = match[3] ? match[3].toUpperCase() : null;
    if (!Number.isFinite(hours) || !Number.isFinite(mins) || mins < 0 || mins > 59) return null;
    if (ampm) {
        if (hours < 1 || hours > 12) return null;
        if (ampm === 'PM' && hours !== 12) hours += 12;
        if (ampm === 'AM' && hours === 12) hours = 0;
    } else if (hours < 0 || hours > 23) {
        return null;
    }
    return hours * 60 + mins;
}

export function formatMinutesToTime(totalMinutes) {
    const safe = ((Math.round(Number(totalMinutes) || 0) % 1440) + 1440) % 1440;
    const h = Math.floor(safe / 60);
    const m = safe % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function computeStageWorkload(schedules = []) {
    const map = new Map();
    const list = Array.isArray(schedules) ? schedules : [];
    for (let i = 0; i < list.length; i++) {
        const item = list[i];
        if (!item || item.isBreak) continue;
        const stage = String(item.stageName || 'Main Stage').trim();
        const startMin = parseTimeMinutes(item.startTime);
        const endMin = parseTimeMinutes(item.endTime);
        const duration = startMin !== null && endMin !== null && endMin > startMin ? endMin - startMin : 30;
        let entry = map.get(stage);
        if (!entry) {
            entry = { stageName: stage, eventCount: 0, totalMinutes: 0 };
            map.set(stage, entry);
        }
        entry.eventCount += 1;
        entry.totalMinutes += duration;
    }
    return Array.from(map.values()).sort((a, b) => a.totalMinutes - b.totalMinutes || a.eventCount - b.eventCount);
}

export function suggestNextOpenSlot(schedules = [], {
    dayLabel = 'Day 1',
    stageName = 'Main Stage',
    durationMinutes = 30,
    dayStartTime = '09:00',
    dayEndTime = '18:00',
} = {}) {
    const dur = Math.max(5, Math.min(240, Number(durationMinutes) || 30));
    const windowStart = parseTimeMinutes(dayStartTime) ?? 540;
    const windowEnd = parseTimeMinutes(dayEndTime) ?? 1080;
    const targetDay = String(dayLabel || 'Day 1').trim().toLowerCase();
    const targetStage = String(stageName || 'Main Stage').trim().toLowerCase();

    const busy = [];
    const list = Array.isArray(schedules) ? schedules : [];
    for (let i = 0; i < list.length; i++) {
        const item = list[i];
        if (!item || item.isBreak) continue;
        if (String(item.eventDate || item.dayLabel || 'Day 1').trim().toLowerCase() !== targetDay) continue;
        if (String(item.stageName || 'Main Stage').trim().toLowerCase() !== targetStage) continue;
        const s = parseTimeMinutes(item.startTime);
        if (s === null) continue;
        const e = parseTimeMinutes(item.endTime);
        busy.push({ start: s, end: e !== null && e > s ? e : s + 30 });
    }
    busy.sort((a, b) => a.start - b.start);

    let cursor = windowStart;
    for (let i = 0; i < busy.length; i++) {
        const block = busy[i];
        if (cursor + dur <= block.start) {
            return { startTime: formatMinutesToTime(cursor), endTime: formatMinutesToTime(cursor + dur), stageName, dayLabel };
        }
        if (block.end > cursor) cursor = block.end;
    }
    if (cursor + dur <= windowEnd) {
        return { startTime: formatMinutesToTime(cursor), endTime: formatMinutesToTime(cursor + dur), stageName, dayLabel };
    }
    return null;
}

/* ── 8. Fast Multi-Field Fuzzy Search, Pagination & Chunking ── */

export function fuzzyScore(query, target) {
    const q = String(query || '').trim().toLowerCase();
    const t = String(target || '').toLowerCase();
    if (!q) return 1;
    if (!t) return 0;
    if (t === q) return 120;
    if (t.startsWith(q)) return 95;
    const idx = t.indexOf(q);
    if (idx !== -1) return 75 - Math.min(idx, 30);
    let qi = 0;
    let streak = 0;
    let score = 0;
    for (let ti = 0; ti < t.length && qi < q.length; ti++) {
        if (t[ti] === q[qi]) {
            qi += 1;
            streak += 1;
            score += 4 + streak * 2;
        } else {
            streak = 0;
        }
    }
    return qi === q.length ? score : 0;
}

export function searchCollection(items = [], query = '', fields = ['name'], { limit = 50 } = {}) {
    const list = Array.isArray(items) ? items : [];
    const q = String(query || '').trim();
    const cap = Math.max(1, Number(limit) || list.length || 50);
    if (!q) return list.slice(0, cap);

    const scored = [];
    for (let i = 0; i < list.length; i++) {
        const item = list[i];
        let best = 0;
        for (let f = 0; f < fields.length; f++) {
            const field = fields[f];
            const val = typeof field === 'function' ? field(item) : item?.[field];
            const s = fuzzyScore(q, val);
            if (s > best) best = s;
        }
        if (best > 0) scored.push({ item, score: best });
    }
    scored.sort((a, b) => b.score - a.score);
    const len = Math.min(cap, scored.length);
    const out = new Array(len);
    for (let i = 0; i < len; i++) out[i] = scored[i].item;
    return out;
}

export function paginate(items = [], page = 1, pageSize = 25) {
    const list = Array.isArray(items) ? items : [];
    const size = Math.max(1, Math.floor(Number(pageSize) || 25));
    const totalPages = Math.max(1, Math.ceil(list.length / size));
    const currentPage = Math.max(1, Math.min(totalPages, Math.floor(Number(page) || 1)));
    const start = (currentPage - 1) * size;
    return {
        items: list.slice(start, start + size),
        page: currentPage,
        pageSize: size,
        totalItems: list.length,
        totalPages,
        hasPrev: currentPage > 1,
        hasNext: currentPage < totalPages,
    };
}

export function chunkArray(items = [], chunkSize = 400) {
    const list = Array.isArray(items) ? items : [];
    const size = Math.max(1, Math.floor(Number(chunkSize) || 400));
    const out = [];
    for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
    return out;
}

/* ── 9. Unified ADMIN Engine Namespace ── */

export function normalizeProgramNumber(raw) {
    return String(raw ?? '').replace(/\D/g, '');
}

export function sortProgramsNumerically(programs = []) {
    return [...(Array.isArray(programs) ? programs : [])].sort((a, b) => {
        const na = parseInt(normalizeProgramNumber(a?.programNumber ?? a?.code), 10);
        const nb = parseInt(normalizeProgramNumber(b?.programNumber ?? b?.code), 10);
        const hasA = Number.isFinite(na);
        const hasB = Number.isFinite(nb);
        if (hasA && hasB && na !== nb) return na - nb;
        if (hasA !== hasB) return hasA ? -1 : 1;
        return String(a?.name || a?.programName || '').localeCompare(String(b?.name || b?.programName || ''));
    });
}

export function computeNextProgramNumber(programs = [], startAt = 101) {
    let maxNum = startAt - 1;
    const list = Array.isArray(programs) ? programs : [];
    for (let i = 0; i < list.length; i++) {
        const n = parseInt(normalizeProgramNumber(list[i]?.programNumber ?? list[i]?.code), 10);
        if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
    return String(maxNum + 1);
}

export function planProgramRenumberUpdates(programs = [], startAt = 101) {
    const sorted = sortProgramsNumerically(programs);
    const updates = [];
    for (let i = 0; i < sorted.length; i++) {
        const p = sorted[i];
        const nextNum = String(startAt + i);
        const currNum = normalizeProgramNumber(p?.programNumber ?? p?.code);
        if (p?.id && currNum !== nextNum) {
            updates.push({ id: p.id, from: currNum, to: nextNum });
        }
    }
    return updates;
}

export function assignNextCodeLetter(existingLetters = []) {
    const used = new Set(
        (Array.isArray(existingLetters) ? existingLetters : [])
            .map((c) => String(c || '').trim().toUpperCase())
            .filter(Boolean)
    );
    const toCode = (index) => {
        let n = index;
        let out = '';
        while (n > 0) {
            n -= 1;
            out = String.fromCharCode(65 + (n % 26)) + out;
            n = Math.floor(n / 26);
        }
        return out;
    };
    let i = 1;
    while (used.has(toCode(i))) i += 1;
    return toCode(i);
}

export function validateStudentRecord(student = {}) {
    const errors = [];
    const name = String(student?.name || '').trim();
    const chestNo = String(student?.chestNo ?? student?.chestNumber ?? '').trim();
    const teamId = String(student?.teamId || '').trim();
    const categoryId = String(student?.categoryId || '').trim();
    if (!name || name.length > 140) errors.push('Student name must be 1–140 characters.');
    if (!chestNo || chestNo.length > 40) errors.push('Chest number is required (max 40 chars).');
    if (!teamId) errors.push('Team is required.');
    if (!categoryId) errors.push('Category is required.');
    return {
        valid: errors.length === 0,
        errors,
        sanitized: {
            ...student,
            name: name.slice(0, 140),
            chestNo: chestNo.slice(0, 40),
            gender: normalizeGenderValue(student?.gender),
            teamId,
            categoryId,
            className: String(student?.className || '').trim().slice(0, 80),
        },
    };
}

export function validateProgramRecord(program = {}) {
    const errors = [];
    const name = String(program?.name || program?.programName || '').trim();
    const type = String(program?.type || 'individual').toLowerCase();
    if (!name || name.length > 140) errors.push('Program name must be 1–140 characters.');
    if (!['individual', 'group', 'general'].includes(type)) errors.push('Invalid program type.');
    const maxMarks = clampScore(program?.maxMarks ?? 100, 100) || 100;
    return {
        valid: errors.length === 0,
        errors,
        sanitized: {
            ...program,
            name: name.slice(0, 140),
            type: ['individual', 'group', 'general'].includes(type) ? type : 'individual',
            maxMarks: Math.max(1, maxMarks),
        },
    };
}

export function planChestAlignment(students = [], zonesList = DEFAULT_ZONES) {
    const byZone = createGroupIndex(students, (s) => String(s?.zoneType || s?.categoryName || 'Zero').trim());
    const updates = [];
    const activeZones = Array.isArray(zonesList) && zonesList.length > 0 ? zonesList : DEFAULT_ZONES;
    const processedZones = new Set();

    const alignZone = (zoneName, list) => {
        const base = getZoneSeriesBase(zoneName, activeZones);
        const sorted = [...list].sort((a, b) => {
            const cls = compareClassNames(a?.className, b?.className);
            if (cls !== 0) return cls;
            return String(a?.name || '').localeCompare(String(b?.name || ''));
        });
        for (let i = 0; i < sorted.length; i++) {
            const stu = sorted[i];
            const nextChest = String(base + i + 1);
            const currentChest = String(stu?.chestNo ?? stu?.chestNumber ?? '').trim();
            if (stu?.id && currentChest !== nextChest) {
                updates.push({ id: stu.id, from: currentChest, to: nextChest, zoneType: zoneName });
            }
        }
    };

    activeZones.forEach((z) => {
        if (byZone.has(z)) {
            processedZones.add(z);
            alignZone(z, byZone.get(z));
        }
    });
    byZone.forEach((list, z) => {
        if (!processedZones.has(z)) alignZone(z, list);
    });
    return updates;
}

export function computeTeamStats(teams = [], students = [], programs = [], registrations = []) {
    const stuByTeam = createGroupIndex(students, (s) => s?.teamId);
    const regByTeam = createGroupIndex(registrations, (r) => r?.teamId);
    const totalPrograms = Array.isArray(programs) ? programs.length : 0;

    return (Array.isArray(teams) ? teams : []).map((team) => {
        const teamStudents = stuByTeam.get(String(team.id)) || [];
        const teamRegs = regByTeam.get(String(team.id)) || [];
        const coveredPrograms = new Set();
        for (let i = 0; i < teamRegs.length; i++) {
            if (teamRegs[i]?.programId) coveredPrograms.add(teamRegs[i].programId);
        }
        const coveragePct = totalPrograms > 0 ? Math.round((coveredPrograms.size / totalPrograms) * 100) : 0;
        return {
            id: team.id,
            name: team.name || team.id,
            studentCount: teamStudents.length,
            entryCount: teamRegs.length,
            programsCovered: coveredPrograms.size,
            programsPending: Math.max(0, totalPrograms - coveredPrograms.size),
            coveragePct,
        };
    });
}

export function computeCategoryStats(categories = [], students = [], programs = []) {
    const stuByCat = createGroupIndex(students, (s) => s?.categoryId);
    const progByCat = createGroupIndex(programs, (p) => p?.categoryId);
    return (Array.isArray(categories) ? categories : []).map((cat) => ({
        id: cat.id,
        name: cat.name || cat.id,
        zoneType: cat.zoneType || '',
        studentCount: (stuByCat.get(String(cat.id)) || []).length,
        programCount: (progByCat.get(String(cat.id)) || []).length,
    }));
}

export function autoBuildScheduleSlots(programs = [], {
    stages = ['Main Stage'],
    dayLabel = 'Day 1',
    startTime = '09:00',
    endTime = '17:00',
    defaultDurationMinutes = 30,
    gapMinutes = 5,
} = {}) {
    const safeStages = Array.isArray(stages) && stages.length > 0 ? stages : ['Main Stage'];
    const winStart = parseTimeMinutes(startTime) ?? 540;
    const winEnd = parseTimeMinutes(endTime) ?? 1020;
    const dur = Math.max(5, Math.min(180, Number(defaultDurationMinutes) || 30));
    const gap = Math.max(0, Math.min(60, Number(gapMinutes) || 5));

    const cursors = safeStages.map((name) => ({ stageName: name, cursor: winStart, count: 0 }));
    const scheduled = [];
    const overflow = [];

    const ordered = sortProgramsNumerically(programs);
    for (let i = 0; i < ordered.length; i++) {
        const prog = ordered[i];
        const pDur = Math.max(5, Number(prog?.durationMinutes) || dur);
        cursors.sort((a, b) => a.cursor - b.cursor || a.count - b.count);
        const slotStage = cursors[0];
        if (slotStage.cursor + pDur <= winEnd) {
            scheduled.push({
                programId: prog.id,
                programName: prog.name || prog.programName || '',
                stageName: slotStage.stageName,
                dayLabel,
                startTime: formatMinutesToTime(slotStage.cursor),
                endTime: formatMinutesToTime(slotStage.cursor + pDur),
                orderNumber: scheduled.length + 1,
            });
            slotStage.cursor += pDur + gap;
            slotStage.count += 1;
        } else {
            overflow.push(prog);
        }
    }
    return { scheduled, overflow, totalScheduled: scheduled.length, totalOverflow: overflow.length };
}

export function computeFinanceSummary(records = []) {
    let totalIncome = 0;
    let totalExpense = 0;
    const byCategory = new Map();
    const byMonth = new Map();
    const list = Array.isArray(records) ? records : [];

    for (let i = 0; i < list.length; i++) {
        const rec = list[i];
        if (!rec) continue;
        const amt = Math.max(0, Number(rec.amount) || 0);
        const isIncome = String(rec.type || '').toLowerCase() === 'income';
        if (isIncome) totalIncome += amt;
        else totalExpense += amt;

        const cat = String(rec.category || 'General').trim();
        let catStat = byCategory.get(cat);
        if (!catStat) {
            catStat = { category: cat, income: 0, expense: 0, net: 0, count: 0 };
            byCategory.set(cat, catStat);
        }
        if (isIncome) catStat.income += amt;
        else catStat.expense += amt;
        catStat.net = roundScore(catStat.income - catStat.expense);
        catStat.count += 1;

        const monthKey = String(rec.date || '').slice(0, 7) || 'unknown';
        let mStat = byMonth.get(monthKey);
        if (!mStat) {
            mStat = { month: monthKey, income: 0, expense: 0, net: 0 };
            byMonth.set(monthKey, mStat);
        }
        if (isIncome) mStat.income += amt;
        else mStat.expense += amt;
        mStat.net = roundScore(mStat.income - mStat.expense);
    }

    return {
        totalIncome: roundScore(totalIncome),
        totalExpense: roundScore(totalExpense),
        balance: roundScore(totalIncome - totalExpense),
        recordCount: list.length,
        byCategory: Array.from(byCategory.values()).sort((a, b) => Math.abs(b.net) - Math.abs(a.net)),
        byMonth: Array.from(byMonth.values()).sort((a, b) => a.month.localeCompare(b.month)),
    };
}

export function buildBackupManifest(collections = {}, { instituteId = '', version = ENGINE_VERSION } = {}) {
    const counts = {};
    let totalDocs = 0;
    Object.keys(collections || {}).forEach((key) => {
        const list = collections[key];
        const count = Array.isArray(list) ? list.length : 0;
        counts[key] = count;
        totalDocs += count;
    });
    return {
        engine: ENGINE_NAME,
        version,
        instituteId,
        createdAtIso: new Date().toISOString(),
        totalDocs,
        counts,
    };
}

export function diffCollectionSnapshots(before = [], after = [], idKey = 'id') {
    const beforeMap = createIndex(before, (x) => x?.[idKey]);
    const afterMap = createIndex(after, (x) => x?.[idKey]);
    const added = [];
    const removed = [];
    const changed = [];

    afterMap.forEach((doc, id) => {
        if (!beforeMap.has(id)) {
            added.push(id);
        } else if (JSON.stringify(beforeMap.get(id)) !== JSON.stringify(doc)) {
            changed.push(id);
        }
    });
    beforeMap.forEach((_, id) => {
        if (!afterMap.has(id)) removed.push(id);
    });
    return { added, removed, changed, hasChanges: added.length + removed.length + changed.length > 0 };
}

export function filterAnnouncements(announcements = [], { category = 'all', publishedOnly = false, query = '' } = {}) {
    const cat = String(category || 'all').toLowerCase();
    const list = (Array.isArray(announcements) ? announcements : []).filter((a) => {
        if (!a) return false;
        if (publishedOnly && a.published !== true) return false;
        if (cat !== 'all' && String(a.category || '').toLowerCase() !== cat) return false;
        return true;
    });
    const sorted = [...list].sort((a, b) => {
        if (Boolean(b.pinned) !== Boolean(a.pinned)) return b.pinned ? 1 : -1;
        return Number(b.createdAtMs || 0) - Number(a.createdAtMs || 0);
    });
    return query ? searchCollection(sorted, query, ['title', 'body', 'category'], { limit: sorted.length }) : sorted;
}

export function buildAuditLogEntry({ actorUid = '', actorEmail = '', action = '', targetType = '', targetId = '', summary = '' } = {}) {
    return {
        actorUid: String(actorUid || '').slice(0, 128),
        actorEmail: String(actorEmail || '').slice(0, 160),
        action: String(action || 'UPDATE').slice(0, 80),
        targetType: String(targetType || '').slice(0, 60),
        targetId: String(targetId || '').slice(0, 128),
        summary: String(summary || '').slice(0, 280),
        engine: ENGINE_NAME,
        atIso: new Date().toISOString(),
    };
}

export const adminEngine = Object.freeze({
    // Access
    normalizeRole,
    hasFestAccess,
    hasSuperAdminAccess,
    // Students & Chests
    parseBulkStudentsText,
    buildStudentIndex: (students = []) => ({
        byId: createIndex(students, (s) => s?.id),
        byChest: createIndex(students, (s) => String(s?.chestNo ?? s?.chestNumber ?? '').trim()),
        byTeam: createGroupIndex(students, (s) => s?.teamId),
        byCategory: createGroupIndex(students, (s) => s?.categoryId),
    }),
    validateStudentRecord,
    compareClassNames,
    getZoneSeriesBase,
    allocateNextChestNumber,
    detectDuplicateChestNumbers,
    planChestAlignment,
    // Teams & Categories
    computeTeamStandings,
    computeChampionshipGap,
    computeRankDeltas,
    computeTeamStats,
    computeCategoryStats,
    // Programs
    normalizeProgramNumber,
    sortProgramsNumerically,
    computeNextProgramNumber,
    planProgramRenumberUpdates,
    validateProgramRecord,
    // Entries, Marks & Results
    assignNextCodeLetter,
    roundScore,
    clampScore,
    computeGrade,
    getPlacementPoints,
    splitGroupPoints,
    rankDense,
    rankEntriesWithPoints,
    aggregateJudgeScores,
    auditProgramScores,
    // Scheduling
    parseTimeMinutes,
    formatMinutesToTime,
    detectScheduleConflicts,
    computeStageWorkload,
    suggestNextOpenSlot,
    autoBuildScheduleSlots,
    // Finance
    computeFinanceSummary,
    // Backups, Audit, Notices & Queue
    validateBackupPayload,
    buildBackupManifest,
    diffCollectionSnapshots,
    buildAuditLogEntry,
    filterAnnouncements,
    findNextPendingItem,
    // Search & Batching
    fuzzyScore,
    searchCollection,
    paginate,
    chunkArray,
    planFirestoreBatches,
});

/* ── 10. Unified SUPER ADMIN Engine Namespace ── */

export function isPrimarySuperAdminEmail(email = '') {
    return String(email || '').trim().toLowerCase() === PRIMARY_SUPER_ADMIN_EMAIL;
}

export function isPrimarySuperAdminUser(user) {
    if (!user || !user.email) return false;
    const verified = user.emailVerified === true;
    const isGoogle = !user.providerId || user.providerId === 'google.com'
        || (Array.isArray(user.providerData) && user.providerData.some((p) => p?.providerId === 'google.com'));
    return verified && isGoogle && isPrimarySuperAdminEmail(user.email);
}

export function canManageAdmins(actorProfileOrUser) {
    return isPrimarySuperAdminUser(actorProfileOrUser) || normalizeRole(actorProfileOrUser?.role) === 'super_admin';
}

export function canModifyUserRole(actorEmail, targetUser, nextRole) {
    const safeRole = normalizeRole(nextRole);
    if (!['teacher', 'admin', 'super_admin'].includes(safeRole)) {
        return { allowed: false, reason: 'Invalid role selected.' };
    }
    if (isPrimarySuperAdminEmail(targetUser?.email) && !isPrimarySuperAdminEmail(actorEmail)) {
        return { allowed: false, reason: 'Primary Super Admin cannot be modified.' };
    }
    if (isPrimarySuperAdminEmail(targetUser?.email) && safeRole !== 'super_admin') {
        return { allowed: false, reason: 'Primary Super Admin cannot be demoted.' };
    }
    return { allowed: true, role: safeRole };
}

export function canDeleteAdmin(actorUid, actorEmail, targetUser) {
    if (!targetUser) return { allowed: false, reason: 'User record missing.' };
    if (isPrimarySuperAdminEmail(targetUser.email)) {
        return { allowed: false, reason: 'Primary Super Admin cannot be deleted.' };
    }
    if (actorUid && targetUser.uid === actorUid) {
        return { allowed: false, reason: 'You cannot delete your own account.' };
    }
    if (actorEmail && !isPrimarySuperAdminEmail(actorEmail) && normalizeRole(targetUser.role) === 'super_admin') {
        return { allowed: false, reason: 'Only Primary Super Admin can remove a Super Admin.' };
    }
    return { allowed: true };
}

export function validateUserAssignment({ uid = '', email = '', role = 'admin', instituteId = null } = {}) {
    const errors = [];
    const safeRole = normalizeRole(role);
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!uid) errors.push('User ID is required.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) errors.push('Valid email address is required.');
    if (!['teacher', 'admin', 'super_admin'].includes(safeRole)) errors.push('Role must be teacher, admin, or super_admin.');
    if (safeRole !== 'super_admin' && !instituteId) errors.push('An assigned festival is required for admins and teachers.');
    return {
        valid: errors.length === 0,
        errors,
        payload: {
            uid: String(uid).trim(),
            email: cleanEmail,
            role: safeRole,
            instituteId: safeRole === 'super_admin' ? (instituteId || null) : String(instituteId || '').trim(),
        },
    };
}

export function buildPendingApprovalPlan(pendingUser, { role = 'admin', instituteId = null } = {}) {
    const check = validateUserAssignment({
        uid: pendingUser?.uid || pendingUser?.id,
        email: pendingUser?.email,
        role,
        instituteId,
    });
    if (!check.valid) return { valid: false, errors: check.errors, ops: [] };
    return {
        valid: true,
        errors: [],
        ops: [
            { type: 'set', collection: 'users', id: check.payload.uid, data: { ...check.payload, displayName: pendingUser?.fullName || pendingUser?.displayName || check.payload.email } },
            { type: 'delete', collection: 'pending_admins', id: check.payload.uid },
        ],
    };
}

export function classifyFestivalExpiry(fest = {}, nowMsValue = Date.now(), warningDays = 7) {
    if (!fest || fest.status === 'inactive' || fest.status === 'deactivated') {
        return { state: 'inactive', daysRemaining: null, isAccessible: false };
    }
    const rawExpiry = fest.expiryDate;
    if (!rawExpiry) {
        return { state: 'active', daysRemaining: null, isAccessible: true };
    }
    const expMs = typeof rawExpiry === 'number'
        ? rawExpiry
        : (typeof rawExpiry?.toMillis === 'function'
            ? rawExpiry.toMillis()
            : (typeof rawExpiry?.seconds === 'number'
                ? rawExpiry.seconds * 1000
                : Date.parse(String(rawExpiry))));
    if (!Number.isFinite(expMs)) {
        return { state: 'active', daysRemaining: null, isAccessible: true };
    }
    const daysRemaining = Math.ceil((expMs - nowMsValue) / 86_400_000);
    if (daysRemaining < 0) return { state: 'expired', daysRemaining, isAccessible: false };
    if (daysRemaining <= warningDays) return { state: 'expiring_soon', daysRemaining, isAccessible: true };
    return { state: 'active', daysRemaining, isAccessible: true };
}

export function computePlatformMetrics({ institutes = [], users = [], pendingAdmins = [] } = {}, nowMsValue = Date.now()) {
    const instList = Array.isArray(institutes) ? institutes : [];
    const userList = Array.isArray(users) ? users : [];
    const pendingList = Array.isArray(pendingAdmins) ? pendingAdmins : [];

    let activeFests = 0;
    let expiringSoonFests = 0;
    let expiredFests = 0;
    let inactiveFests = 0;
    let totalPublishedPrograms = 0;
    let totalPrograms = 0;

    for (let i = 0; i < instList.length; i++) {
        const inst = instList[i];
        const life = classifyFestivalExpiry(inst, nowMsValue);
        if (life.state === 'active') activeFests += 1;
        else if (life.state === 'expiring_soon') {
            activeFests += 1;
            expiringSoonFests += 1;
        } else if (life.state === 'expired') expiredFests += 1;
        else inactiveFests += 1;
        totalPublishedPrograms += Number(inst?.publishedCount || 0);
        totalPrograms += Number(inst?.programsCount || 0);
    }

    let superAdminCount = 0;
    let adminCount = 0;
    let teacherCount = 0;
    for (let i = 0; i < userList.length; i++) {
        const role = normalizeRole(userList[i]?.role);
        if (role === 'super_admin') superAdminCount += 1;
        else if (role === 'admin') adminCount += 1;
        else if (role === 'teacher') teacherCount += 1;
    }

    return {
        totalFests: instList.length,
        activeFests,
        expiringSoonFests,
        expiredFests,
        inactiveFests,
        totalUsers: userList.length,
        superAdminCount,
        adminCount,
        teacherCount,
        pendingQueueCount: pendingList.length,
        totalPublishedPrograms,
        totalPrograms,
    };
}

export function validateFestivalSlug(raw, existingSlugs = []) {
    const slug = slugifyFestName(raw || '', '');
    if (!slug) return { valid: false, slug: '', reason: 'Slug cannot be empty or reserved.' };
    const taken = new Set((Array.isArray(existingSlugs) ? existingSlugs : []).map((s) => String(s || '').toLowerCase()));
    if (taken.has(slug)) return { valid: false, slug, reason: `Slug "${slug}" is already in use.` };
    return { valid: true, slug };
}

export function buildFestivalRecord(input = {}, existingSlugs = []) {
    const name = String(input?.name || '').trim();
    const errors = [];
    if (!name || name.length > 140) errors.push('Festival name must be 1–140 characters.');
    const slugCheck = validateFestivalSlug(input?.slug || name, existingSlugs);
    if (!slugCheck.valid) errors.push(slugCheck.reason);
    return {
        valid: errors.length === 0,
        errors,
        record: {
            name: name.slice(0, 140),
            slug: slugCheck.slug,
            festivalTitle: String(input?.festivalTitle || name).trim().slice(0, 140),
            academicYear: String(input?.academicYear || '').trim().slice(0, 40),
            location: String(input?.location || '').trim().slice(0, 140),
            instituteType: String(input?.instituteType || 'Madrassa').trim().slice(0, 60),
            status: input?.status === 'inactive' ? 'inactive' : 'active',
            hiddenFromHome: input?.hiddenFromHome === true,
        },
    };
}

export function sortFestDirectory(fests = [], mode = 'name') {
    const list = [...(Array.isArray(fests) ? fests : [])];
    if (mode === 'published') {
        return list.sort((a, b) => Number(b?.publishedCount || 0) - Number(a?.publishedCount || 0));
    }
    if (mode === 'recent') {
        return list.sort((a, b) => Number(b?.updatedAtMs || 0) - Number(a?.updatedAtMs || 0));
    }
    return list.sort((a, b) => String(a?.name || '').localeCompare(String(b?.name || '')));
}

export function buildTenantHealthReport(institutes = [], nowMsValue = Date.now()) {
    const list = Array.isArray(institutes) ? institutes : [];
    const alerts = [];
    for (let i = 0; i < list.length; i++) {
        const inst = list[i];
        const life = classifyFestivalExpiry(inst, nowMsValue);
        if (life.state === 'expired') {
            alerts.push({ id: inst.id, name: inst.name, severity: 'high', code: 'EXPIRED', message: 'Festival license expired.' });
        } else if (life.state === 'expiring_soon') {
            alerts.push({ id: inst.id, name: inst.name, severity: 'medium', code: 'EXPIRING_SOON', message: `Expires in ${life.daysRemaining} day(s).` });
        }
        if (!inst.slug) {
            alerts.push({ id: inst.id, name: inst.name, severity: 'low', code: 'MISSING_SLUG', message: 'Public URL slug not assigned.' });
        }
    }
    return {
        totalChecked: list.length,
        healthyCount: Math.max(0, list.length - new Set(alerts.map((a) => a.id)).size),
        alertCount: alerts.length,
        alerts,
    };
}

export function planTenantDeactivation(instituteId, publicSlug = '') {
    const ops = [];
    if (instituteId) ops.push({ type: 'update', collection: 'institutes', id: instituteId, data: { status: 'inactive' } });
    if (publicSlug) ops.push({ type: 'update', collection: 'publicFests', id: publicSlug, data: { status: 'inactive' } });
    return ops;
}

export const superAdminEngine = Object.freeze({
    PRIMARY_SUPER_ADMIN_EMAIL,
    isPrimarySuperAdminEmail,
    isPrimarySuperAdminUser,
    canManageAdmins,
    canModifyUserRole,
    canDeleteAdmin,
    validateUserAssignment,
    buildPendingApprovalPlan,
    slugifyFestName,
    resolveSlugFromPathname,
    validateFestivalSlug,
    buildFestivalRecord,
    filterFestDirectory: filterPublicDirectory,
    resolveFeaturedFest,
    sortFestDirectory,
    classifyFestivalExpiry,
    computePlatformMetrics,
    buildTenantHealthReport,
    planTenantDeactivation,
    UI_ACCENT_PRESETS,
    DEFAULT_UI_ENGINE,
    DEFAULT_PLATFORM_HOME,
    resolvePlatformHomeConfig,
    resolveUiEngineConfig,
    mergeUiEngineOverrides,
    safePlatformLogoUrl,
});

export const perfEngine = Object.freeze({
    measureAction,
    createIndex,
    createGroupIndex,
    memoizeSelector,
    planFirestoreBatches,
});

export const algorithmEngine = Object.freeze({
    name: ENGINE_NAME,
    version: ENGINE_VERSION,
    PRIMARY_SUPER_ADMIN_EMAIL,
    DEFAULT_POINT_SCALE,
    DEFAULT_ZONES,
    // Core top-level methods (v1 compatible)
    roundScore,
    clampScore,
    computeGrade,
    getPlacementPoints,
    splitGroupPoints,
    rankDense,
    rankEntriesWithPoints,
    aggregateJudgeScores,
    computeTeamStandings,
    computeChampionshipGap,
    computeRankDeltas,
    auditProgramScores,
    compareClassNames,
    getZoneSeriesBase,
    allocateNextChestNumber,
    detectDuplicateChestNumbers,
    parseTimeMinutes,
    formatMinutesToTime,
    computeStageWorkload,
    suggestNextOpenSlot,
    fuzzyScore,
    searchCollection,
    paginate,
    chunkArray,
    // v2 Unified Namespaces
    admin: adminEngine,
    superAdmin: superAdminEngine,
    perf: perfEngine,
});

if (typeof window !== 'undefined') {
    window.algorithmEngine = algorithmEngine;
}

export default algorithmEngine;
