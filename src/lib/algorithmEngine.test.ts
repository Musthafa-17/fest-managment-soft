import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ENGINE_NAME,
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
  computeStageWorkload,
  suggestNextOpenSlot,
  searchCollection,
  paginate,
  chunkArray,
} from './algorithmEngine.ts';

test('Algorithm Engine identity & grade/rounding precision', () => {
  assert.equal(ENGINE_NAME, 'Algorithm Engine');
  assert.equal(roundScore(10.005), 10.01);
  assert.equal(clampScore(120, 100), 100);
  assert.equal(clampScore(-5, 100), 0);
  assert.equal(computeGrade(92, 100), 'A+');
  assert.equal(computeGrade(81, 100), 'A');
  assert.equal(computeGrade(72, 100), 'B');
  assert.equal(computeGrade(60, 100), 'C');
  assert.equal(computeGrade(59, 100), 'None');
  assert.equal(getPlacementPoints(1, 'individual'), 10);
  assert.equal(getPlacementPoints(2, 'group', { groupSecondPoints: 12 }), 12);
});

test('splitGroupPoints preserves exact total without rounding drift', () => {
  const split = splitGroupPoints(10, 3);
  assert.equal(split.perMember, 3.33);
  const sum = roundScore(split.shares.reduce((a, b) => a + b, 0));
  assert.equal(sum, 10);
  assert.equal(split.remainderCents, 1);
});

test('rankDense and rankEntriesWithPoints handle ties deterministically', () => {
  const items = [
    { id: 'a', pts: 80 },
    { id: 'b', pts: 95 },
    { id: 'c', pts: 95 },
    { id: 'd', pts: 70 },
  ];
  const ranked = rankDense(items, (x) => x.pts);
  assert.deepEqual(
    ranked.map((x) => [x.id, x.rank]),
    [['b', 1], ['c', 1], ['a', 2], ['d', 3]],
  );

  const scored = rankEntriesWithPoints([
    { name: 'A', score: 91 },
    { name: 'B', score: 91 },
    { name: 'C', score: 85 },
    { name: 'D', score: 0 },
  ]);
  assert.equal(scored[0].rank, 1);
  assert.equal(scored[0].points, 10);
  assert.equal(scored[1].rank, 1);
  assert.equal(scored[1].points, 10);
  assert.equal(scored[2].rank, 2);
  assert.equal(scored[2].points, 7);
  assert.equal(scored[3].rank, 0);
  assert.equal(scored[3].points, 0);
});

test('aggregateJudgeScores computes mean, trimmed mean, median, and flags outliers', () => {
  const agg = aggregateJudgeScores([45, 88, 90, 92], { strategy: 'trimmed', outlierSpreadThreshold: 20 });
  assert.equal(agg.finalScore, 89);
  assert.equal(agg.median, 89);
  assert.equal(agg.spread, 47);
  assert.equal(agg.isOutlierFlagged, true);
});

test('computeTeamStandings, championship gap, and rank deltas work together', () => {
  const teams = [
    { id: 't1', name: 'Alpha', bonusPoints: 2 },
    { id: 't2', name: 'Beta', deductionPoints: 1 },
  ];
  const prev = computeTeamStandings(teams, [
    { winners: [{ teamId: 't2', rank: 1, points: 10 }] },
  ]);
  assert.equal(prev[0].id, 't2');

  const curr = computeTeamStandings(teams, [
    { winners: [{ teamId: 't2', rank: 1, points: 10 }, { teamId: 't1', rank: 1, points: 10 }] },
  ]);
  assert.equal(curr[0].id, 't1');
  assert.equal(curr[0].totalPoints, 12);

  const gap = computeChampionshipGap(curr, { remainingEvents: 0, maxPointsPerEvent: 10 });
  assert.equal(gap.leadGap, 3);
  assert.equal(gap.isClinched, true);

  const withDelta = computeRankDeltas(prev, curr);
  assert.equal(withDelta[0].trend, 'up');
  assert.equal(withDelta[0].rankDelta, 1);
  assert.equal(withDelta[1].trend, 'down');
  assert.equal(withDelta[1].rankDelta, -1);
});

test('auditProgramScores flags missing, out-of-range, variance, duplicates, and ties', () => {
  const report = auditProgramScores([
    { chestNo: '101', score: 90, judgeScores: [50, 90] },
    { chestNo: '102', score: 90 },
    { chestNo: '103', score: 115 },
    { chestNo: '104', score: '' },
    { chestNo: '101', score: 80 },
  ]);
  assert.equal(report.hasIssues, true);
  assert.deepEqual(report.missing, ['104']);
  assert.deepEqual(report.duplicates, ['101']);
  assert.equal(report.outOfRange.length, 1);
  assert.equal(report.highVariance.length, 1);
  assert.equal(report.ties.length, 1);
});

test('chest allocation, schedule load balancing, search, pagination, and chunking', () => {
  assert.equal(getZoneSeriesBase('Mid'), 300);
  assert.ok(compareClassNames('Class 2', 'Class 10') < 0);
  assert.equal(allocateNextChestNumber({ zoneType: 'Ground', existingChests: ['201', '202', '205'] }), '206');
  assert.equal(detectDuplicateChestNumbers([{ chestNo: '101', id: 'a' }, { chestNo: '101', id: 'b' }]).length, 1);

  const schedules = [
    { dayLabel: 'Day 1', stageName: 'Stage A', startTime: '09:00', endTime: '09:45' },
    { dayLabel: 'Day 1', stageName: 'Stage A', startTime: '10:30', endTime: '11:00' },
    { dayLabel: 'Day 1', stageName: 'Stage B', startTime: '09:00', endTime: '09:30' },
  ];
  const load = computeStageWorkload(schedules);
  assert.equal(load[0].stageName, 'Stage B');

  const openSlot = suggestNextOpenSlot(schedules, { dayLabel: 'Day 1', stageName: 'Stage A', durationMinutes: 30 });
  assert.deepEqual(openSlot, { startTime: '09:45', endTime: '10:15', stageName: 'Stage A', dayLabel: 'Day 1' });

  const hits = searchCollection([{ name: 'Arabic Elocution' }, { name: 'Malayalam Speech' }], 'arbc', ['name']);
  assert.equal(hits[0].name, 'Arabic Elocution');

  const page = paginate([1, 2, 3, 4, 5], 2, 2);
  assert.deepEqual(page.items, [3, 4]);
  assert.equal(page.totalPages, 3);
  assert.equal(chunkArray([1, 2, 3, 4, 5], 2).length, 3);
});
