import test from "node:test";
import assert from "node:assert/strict";
import {
  computeDeterministicAudit,
  sanitizePointSettings,
} from "./auditScoring.ts";

const ENTRIES = [
  { slotCode: "A", score: 95 },
  { slotCode: "B", score: 88 },
  { slotCode: "C", score: 72 },
  { slotCode: "D", score: 61 },
];

test("audit uses the default 10/7/4 placement scale", () => {
  const result = computeDeterministicAudit({
    maxMarks: 100,
    programType: "individual",
    entries: ENTRIES,
  });

  assert.deepEqual(
    result.rankedSlots.map((slot) => [slot.slotCode, slot.rank, slot.points]),
    [
      ["A", 1, 10],
      ["B", 2, 7],
      ["C", 3, 4],
      ["D", 0, 0],
    ],
  );
});

test("audit honours institution-configured point values (regression)", () => {
  // The audit used to hard-code 10/7/4 and ignore these settings entirely, so it
  // reported numbers that contradicted the real leaderboard.
  const result = computeDeterministicAudit({
    maxMarks: 100,
    programType: "individual",
    settings: {
      firstPlacePoints: 25,
      secondPlacePoints: 12,
      thirdPlacePoints: 3,
    },
    entries: ENTRIES,
  });

  assert.deepEqual(
    result.rankedSlots.map((slot) => slot.points),
    [25, 12, 3, 0],
  );
});

test("audit uses separate group point values and divides across members", () => {
  const result = computeDeterministicAudit({
    maxMarks: 100,
    programType: "group",
    settings: { groupFirstPoints: 20, groupSecondPoints: 10 },
    entries: [
      { slotCode: "G1", score: 90, memberCount: 4 },
      { slotCode: "G2", score: 80, memberCount: 2 },
    ],
  });

  assert.equal(result.rankedSlots[0].points, 20);
  assert.equal(result.rankedSlots[0].dividedIndividualPoints, 5);
  assert.equal(result.rankedSlots[1].points, 10);
  assert.equal(result.rankedSlots[1].dividedIndividualPoints, 5);
});

test("audit grade thresholds match the shared engine", () => {
  const result = computeDeterministicAudit({
    maxMarks: 100,
    programType: "individual",
    entries: [
      { slotCode: "A", score: 90 },
      { slotCode: "B", score: 80 },
      { slotCode: "C", score: 70 },
      { slotCode: "D", score: 60 },
      { slotCode: "E", score: 59 },
    ],
  });

  assert.deepEqual(
    result.rankedSlots.map((slot) => slot.grade),
    ["A+", "A", "B", "C", "None"],
  );
});

test("audit reports ties, out-of-range scores and clamping", () => {
  const result = computeDeterministicAudit({
    maxMarks: 50,
    programType: "individual",
    entries: [
      { slotCode: "A", score: 40 },
      { slotCode: "B", score: 40 },
      { slotCode: "C", score: 999 },
      { slotCode: "D", score: -5 },
    ],
  });

  assert.equal(result.maxMarks, 50);
  assert.deepEqual(result.tieGroups, [{ score: 40, slots: ["A", "B"] }]);
  assert.deepEqual(result.outOfRangeSlots.sort(), ["C", "D"]);
  const bySlot = Object.fromEntries(
    result.rankedSlots.map((slot) => [slot.slotCode, slot]),
  );
  assert.equal(bySlot.C.score, 50, "over-max score is clamped");
  assert.equal(bySlot.D.score, 0, "negative score is floored");
});

test("sanitizePointSettings rejects junk and out-of-range values", () => {
  assert.deepEqual(
    sanitizePointSettings({
      firstPlacePoints: "15",
      secondPlacePoints: -1,
      thirdPlacePoints: 500,
      groupFirstPoints: null,
      groupSecondPoints: undefined,
      groupThirdPoints: "",
      unrelated: 3,
    }),
    // null / undefined / "" must NOT be coerced to 0 (that would silently zero
    // an institution's configured points).
    { firstPlacePoints: 15 },
  );
  assert.deepEqual(sanitizePointSettings(null), {});
});
