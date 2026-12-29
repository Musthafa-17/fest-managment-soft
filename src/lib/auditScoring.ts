/**
 * Deterministic scoring audit used by the `/api/ai/calculate` endpoint.
 *
 * This used to live inside `server.ts` with its own hard-coded 10/7/4 points and
 * 90/80/70/60 grade cut-offs, so the "AI calculation audit" could contradict the
 * real leaderboard whenever an institution changed its point values. It now
 * delegates every rank/grade/point decision to the shared scoring engine, and it
 * lives here (rather than in server.ts) so it can be unit tested without booting
 * the Express server.
 */
import {
  computeDenseRanksAndPoints,
  getDefaultSettings,
  roundTwoDecimals,
} from "./scoringEngine.js";

export interface AuditPointSettings {
  firstPlacePoints?: number;
  secondPlacePoints?: number;
  thirdPlacePoints?: number;
  groupFirstPoints?: number;
  groupSecondPoints?: number;
  groupThirdPoints?: number;
}

export interface AuditEntryInput {
  slotCode: string;
  score: number;
  manualGrade?: string;
  memberCount?: number;
}

export interface AuditParams {
  maxMarks: number;
  programType: string;
  settings?: unknown;
  entries: AuditEntryInput[];
}

export interface AuditRankedSlot {
  slotCode: string;
  score: number;
  rank: number;
  grade: string;
  points: number;
  dividedIndividualPoints: number;
}

export interface AuditResult {
  maxMarks: number;
  programType: string;
  totalEntries: number;
  scoredCount: number;
  averageScore: number;
  tieGroups: Array<{ score: number; slots: string[] }>;
  outOfRangeSlots: string[];
  rankedSlots: AuditRankedSlot[];
}

const POINT_SETTING_KEYS: Array<keyof AuditPointSettings> = [
  "firstPlacePoints",
  "secondPlacePoints",
  "thirdPlacePoints",
  "groupFirstPoints",
  "groupSecondPoints",
  "groupThirdPoints",
];

/** Keeps only in-range numeric point overrides supplied by the client. */
export function sanitizePointSettings(raw: unknown): AuditPointSettings {
  const source = (raw || {}) as Record<string, unknown>;
  const cleaned: AuditPointSettings = {};
  for (const key of POINT_SETTING_KEYS) {
    const raw = source[key];
    // `Number(null)` and `Number("")` are both 0, which would silently zero an
    // institution's configured points. Only accept values that were provided.
    if (raw === null || raw === undefined || raw === "") continue;
    const value = Number(raw);
    if (Number.isFinite(value) && value >= 0 && value <= 100) {
      cleaned[key] = value;
    }
  }
  return cleaned;
}

export function computeDeterministicAudit(params: AuditParams): AuditResult {
  const safeMax = Math.max(1, Math.min(100, Number(params.maxMarks || 100)));
  const isGroup = params.programType === "group";
  const settings = {
    ...getDefaultSettings(),
    ...sanitizePointSettings(params.settings),
  };

  const normalized = params.entries.map((entry, idx) => {
    const raw = Number(entry.score || 0);
    const outOfRange = Number.isNaN(raw) || raw < 0 || raw > safeMax;
    const clamped = Number.isNaN(raw) ? 0 : Math.max(0, Math.min(safeMax, raw));
    const slotCode =
      String(entry.slotCode || `Slot-${idx + 1}`)
        .replace(/[^a-zA-Z0-9_-]/g, "")
        .slice(0, 12) || `Slot-${idx + 1}`;
    const memberCount = Math.max(1, Math.min(40, Number(entry.memberCount || 1)));
    return {
      slotCode,
      score: clamped,
      outOfRange,
      manualGrade: String(entry.manualGrade || "").slice(0, 6),
      memberCount,
    };
  });

  const computed = computeDenseRanksAndPoints(
    normalized,
    params.programType,
    settings,
    safeMax,
  ).map((entry: Record<string, any>) => {
    const points = Number(entry.points || 0);
    return {
      ...entry,
      dividedIndividualPoints: isGroup
        ? roundTwoDecimals(points / (entry.memberCount || 1))
        : points,
    };
  });

  const scoreBuckets = new Map<number, string[]>();
  computed.forEach((c: Record<string, any>) => {
    if (c.score > 0 && c.rank >= 1 && c.rank <= 3) {
      const list = scoreBuckets.get(c.score) || [];
      list.push(c.slotCode);
      scoreBuckets.set(c.score, list);
    }
  });
  const tieGroups = Array.from(scoreBuckets.entries())
    .filter(([, codes]) => codes.length > 1)
    .map(([score, codes]) => ({ score, slots: codes }));

  const outOfRangeSlots = computed
    .filter((c: Record<string, any>) => c.outOfRange)
    .map((c: Record<string, any>) => c.slotCode);
  const scoredEntries = computed.filter((c: Record<string, any>) => c.score > 0);
  const avgScore =
    scoredEntries.length > 0
      ? roundTwoDecimals(
          scoredEntries.reduce(
            (sum: number, e: Record<string, any>) => sum + e.score,
            0,
          ) / scoredEntries.length,
        )
      : 0;

  return {
    maxMarks: safeMax,
    programType: isGroup ? "group" : params.programType,
    totalEntries: computed.length,
    scoredCount: scoredEntries.length,
    averageScore: avgScore,
    tieGroups,
    outOfRangeSlots,
    rankedSlots: computed.map((c: Record<string, any>) => ({
      slotCode: c.slotCode,
      score: c.score,
      rank: c.rank,
      grade: c.grade,
      points: c.points,
      dividedIndividualPoints: c.dividedIndividualPoints,
    })),
  };
}
