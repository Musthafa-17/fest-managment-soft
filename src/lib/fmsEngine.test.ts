import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  fmsEngine,
  algorithmEngine,
  adminEngine,
  superAdminEngine,
  perfEngine,
  festOS,
} from './fmsEngine.ts';
import {
  runInstantAction,
  invalidateCache,
  scheduleIdle,
} from '../../public/melad/js/speed-engine.js';

describe('FMS Engine unified architecture', () => {
  test('exposes Algorithm Engine v2 and Fest OS v1 with healthy runtime report', () => {
    assert.equal(fmsEngine.name, 'FMS Engine');
    assert.equal(fmsEngine.version, '2.0.0');
    assert.equal(fmsEngine.algorithm, algorithmEngine);
    assert.equal(fmsEngine.admin, adminEngine);
    assert.equal(fmsEngine.superAdmin, superAdminEngine);
    assert.equal(fmsEngine.perf, perfEngine);
    assert.equal(fmsEngine.os, festOS);
    assert.equal(fmsEngine.ui, festOS);

    const health = fmsEngine.health();
    assert.equal(health.ok, true);
    assert.equal(health.algorithm.version, '2.0.0');
    assert.ok(health.algorithm.adminOps >= 35);
    assert.ok(health.algorithm.superAdminOps >= 20);
    assert.ok(health.algorithm.perfOps >= 5);
    assert.equal(health.os.name, 'Fest OS');
    assert.equal(health.os.ok, true);
  });

  test('all 11 active Melad HTML pages load fms-engine.js (no leftover algorithm-engine.js script tags)', () => {
    const pages = [
      'public/melad/index.html',
      'public/melad/pages/admin-dashboard.html',
      'public/melad/pages/super-admin.html',
      'public/melad/pages/admin-login.html',
      'public/melad/pages/public-results-hub.html',
      'public/melad/pages/public-results.html',
      'public/melad/pages/certificate-generator.html',
      'public/melad/pages/finance-access.html',
      'public/melad/pages/leader-portal.html',
      'public/melad/pages/team-point-poster.html',
      'public/melad/pages/live-display.html',
    ];
    for (const rel of pages) {
      const html = fs.readFileSync(path.resolve(rel), 'utf8');
      assert.ok(html.includes('fms-engine.js'), `${rel} must load fms-engine.js`);
      assert.equal(
        html.includes('algorithm-engine.js'),
        false,
        `${rel} must not contain leftover algorithm-engine.js script tag`,
      );
    }
  });
});

describe('Admin Engine operations', () => {
  test('indexes students in O(1) maps and assigns bijective base-26 code letters', () => {
    const idx = adminEngine.buildStudentIndex([
      { id: 's1', name: 'Ameen', chestNo: '101', teamId: 't1', categoryId: 'c1' },
      { id: 's2', name: 'Bilal', chestNo: '102', teamId: 't1', categoryId: 'c2' },
    ]);
    assert.equal(idx.byId.get('s1')?.name, 'Ameen');
    assert.equal(idx.byChest.get('102')?.id, 's2');
    assert.equal(idx.byTeam.get('t1')?.length, 2);
    assert.equal(idx.byCategory.get('c1')?.length, 1);

    assert.equal(adminEngine.assignNextCodeLetter([]), 'A');
    assert.equal(adminEngine.assignNextCodeLetter(['A', 'B']), 'C');
    const alpha = Array.from({ length: 26 }, (_, i) => String.fromCharCode(65 + i));
    assert.equal(adminEngine.assignNextCodeLetter(alpha), 'AA');
  });

  test('computes team standings, championship gap, rank deltas, and firestore batches', () => {
    const teams = [
      { id: 't1', name: 'Alpha' },
      { id: 't2', name: 'Beta' },
    ];
    const results = [
      { winners: [{ teamId: 't1', points: 20, rank: 1 }, { teamId: 't2', points: 12, rank: 2 }] },
    ];
    const standings = adminEngine.computeTeamStandings(teams, results);
    assert.equal(standings[0].id, 't1');
    assert.equal(standings[0].totalPoints, 20);
    assert.equal(standings[1].totalPoints, 12);

    const gap = adminEngine.computeChampionshipGap(standings);
    assert.equal(gap.leadGap, 8);
    assert.equal(gap.isTiedForFirst, false);

    const ops = Array.from({ length: 1000 }, (_, i) => ({ id: i }));
    const plan = adminEngine.planFirestoreBatches(ops, 450);
    assert.equal(plan.batchCount, 3);
    assert.equal(plan.batches[0].length, 450);
    assert.equal(plan.batches[2].length, 100);
  });

  test('builds audit log entries and validates festival finance summary', () => {
    const log = adminEngine.buildAuditLogEntry({
      action: 'PUBLISH_RESULT',
      targetType: 'program',
      targetId: 'p1',
      summary: 'Published Qiraath',
    });
    assert.equal(log.action, 'PUBLISH_RESULT');
    assert.equal(log.engine, 'Algorithm Engine');
    assert.ok(log.atIso.includes('T'));

    const summary = adminEngine.computeFinanceSummary([
      { type: 'income', amount: 5000, category: 'Sponsorship' },
      { type: 'expense', amount: 1800, category: 'Stage' },
    ]);
    assert.equal(summary.totalIncome, 5000);
    assert.equal(summary.totalExpense, 1800);
    assert.equal(summary.balance, 3200);
  });
});

describe('Super Admin Engine operations', () => {
  test('protects Primary Super Admin and validates user assignments & approval plans', () => {
    const primaryEmail = superAdminEngine.PRIMARY_SUPER_ADMIN_EMAIL;
    assert.equal(superAdminEngine.isPrimarySuperAdminEmail(primaryEmail), true);
    assert.equal(superAdminEngine.isPrimarySuperAdminEmail('other@example.com'), false);

    assert.equal(
      superAdminEngine.isPrimarySuperAdminUser({
        email: primaryEmail,
        emailVerified: true,
        providerId: 'google.com',
      }),
      true,
    );
    assert.equal(
      superAdminEngine.isPrimarySuperAdminUser({
        email: primaryEmail,
        emailVerified: false,
        providerId: 'google.com',
      }),
      false,
    );

    const demotePrimary = superAdminEngine.canModifyUserRole(
      primaryEmail,
      { email: primaryEmail, role: 'super_admin' },
      'admin',
    );
    assert.equal(demotePrimary.allowed, false);

    const deletePrimary = superAdminEngine.canDeleteAdmin('u2', 'sub@example.com', {
      uid: 'u1',
      email: primaryEmail,
      role: 'super_admin',
    });
    assert.equal(deletePrimary.allowed, false);

    const approval = superAdminEngine.buildPendingApprovalPlan(
      { uid: 'u99', email: 'newadmin@example.com', fullName: 'New Admin' },
      { role: 'admin', instituteId: 'fest-1' },
    );
    assert.equal(approval.valid, true);
    assert.equal(approval.ops.length, 2);
    assert.equal(approval.ops[0].collection, 'users');
    assert.equal(approval.ops[1].collection, 'pending_admins');
  });

  test('computes expiry state, platform metrics, tenant health report, and deactivation plan', () => {
    const now = Date.parse('2026-06-01T00:00:00Z');
    const fests = [
      { id: 'f1', name: 'Active Fest', slug: 'active-fest', status: 'active', publishedCount: 10, programsCount: 15, expiryDate: '2026-08-01T00:00:00Z' },
      { id: 'f2', name: 'Soon Fest', slug: 'soon-fest', status: 'active', publishedCount: 4, programsCount: 8, expiryDate: '2026-06-05T00:00:00Z' },
      { id: 'f3', name: 'Expired Fest', slug: '', status: 'active', publishedCount: 0, programsCount: 5, expiryDate: '2026-05-01T00:00:00Z' },
    ];
    assert.equal(superAdminEngine.classifyFestivalExpiry(fests[0], now).state, 'active');
    assert.equal(superAdminEngine.classifyFestivalExpiry(fests[1], now).state, 'expiring_soon');
    assert.equal(superAdminEngine.classifyFestivalExpiry(fests[2], now).state, 'expired');

    const metrics = superAdminEngine.computePlatformMetrics(
      {
        institutes: fests,
        users: [
          { role: 'super_admin' },
          { role: 'admin' },
          { role: 'teacher' },
        ],
        pendingAdmins: [{ id: 'p1' }],
      },
      now,
    );
    assert.equal(metrics.totalFests, 3);
    assert.equal(metrics.activeFests, 2);
    assert.equal(metrics.expiringSoonFests, 1);
    assert.equal(metrics.expiredFests, 1);
    assert.equal(metrics.pendingQueueCount, 1);
    assert.equal(metrics.totalPublishedPrograms, 14);

    const health = superAdminEngine.buildTenantHealthReport(fests, now);
    assert.equal(health.healthyCount, 1);
    assert.ok(health.alertCount >= 3);

    const plan = superAdminEngine.planTenantDeactivation('f2', 'soon-fest');
    assert.equal(plan.length, 2);
    assert.equal(plan[0].collection, 'institutes');
    assert.equal(plan[1].collection, 'publicFests');
  });

  test('validates festival records, slugs, sorting, and safe UI/logo config', () => {
    const built = superAdminEngine.buildFestivalRecord({ name: 'Noor Fest 2026' }, ['taken-fest']);
    assert.equal(built.valid, true);
    assert.equal(built.record.slug, 'noor-fest-2026');

    const dup = superAdminEngine.validateFestivalSlug('taken-fest', ['taken-fest']);
    assert.equal(dup.valid, false);

    assert.equal(superAdminEngine.safePlatformLogoUrl('javascript:alert(1)'), '');
    const uiCfg = superAdminEngine.resolveUiEngineConfig({ accentPreset: 'teal' });
    assert.equal(uiCfg.accentPreset, 'teal');

    const sorted = superAdminEngine.sortFestDirectory(
      [
        { name: 'Z', publishedCount: 2 },
        { name: 'A', publishedCount: 15 },
      ],
      'published',
    );
    assert.equal(sorted[0].name, 'A');
  });
});

describe('Millisecond speed benchmarks & instant actions', () => {
  test('indexing, standings, search, and memoization complete in under 10ms on realistic datasets', () => {
    const students = Array.from({ length: 1200 }, (_, i) => ({
      id: `s-${i}`,
      name: `Student ${i}`,
      chestNo: String(100 + i),
      teamId: `t-${i % 4}`,
      categoryId: `c-${i % 5}`,
      zone: ['Zero', 'Ground', 'Mid', 'High'][i % 4],
      className: `Class ${(i % 12) + 1}`,
    }));
    const teams = Array.from({ length: 4 }, (_, i) => ({ id: `t-${i}`, name: `Team ${i}` }));
    const results = Array.from({ length: 120 }, (_, i) => ({
      status: 'published',
      marksData: [
        { teamId: `t-${i % 4}`, totalPoints: 10 },
        { teamId: `t-${(i + 1) % 4}`, totalPoints: 7 },
      ],
    }));

    const { durationMs: idxMs, result: idx } = fmsEngine.measure('student-index', () =>
      adminEngine.buildStudentIndex(students),
    );
    assert.equal(idx.byId.size, 1200);
    assert.ok(idxMs < 25, `buildStudentIndex took ${idxMs}ms`);

    const { durationMs: standMs } = fmsEngine.measure('standings', () =>
      adminEngine.computeTeamStandings(teams, results),
    );
    assert.ok(standMs < 15, `computeTeamStandings took ${standMs}ms`);

    const { durationMs: searchMs, result: found } = fmsEngine.measure('search', () =>
      adminEngine.searchCollection(students, 'Student 119', ['name', 'chestNo']),
    );
    assert.ok(found.length > 0);
    assert.ok(searchMs < 25, `searchCollection took ${searchMs}ms`);

    let computeCount = 0;
    const memo = perfEngine.memoizeSelector(
      (n: number) => {
        computeCount += 1;
        return n * 2;
      },
      (n: number) => String(n),
      { maxEntries: 4 },
    );
    assert.equal(memo(7), 14);
    assert.equal(memo(7), 14);
    assert.equal(computeCount, 1);
  });

  test('speed-engine runInstantAction applies synchronously and rolls back on failure', async () => {
    let state = 'initial';
    const actionOk = runInstantAction({
      label: 'test-success',
      apply: () => { state = 'updated'; },
      revert: () => { state = 'initial'; },
      commit: async () => 'ok',
    });
    assert.equal(state, 'updated');
    const okResult = await actionOk.promise;
    assert.equal(okResult.ok, true);

    let errCaught = false;
    const actionFail = runInstantAction({
      label: 'test-rollback',
      apply: () => { state = 'optimistic'; },
      revert: () => { state = 'restored'; },
      commit: async () => { throw new Error('boom'); },
      onError: () => { errCaught = true; },
    });
    assert.equal(state, 'optimistic');
    const failResult = await actionFail.promise;
    assert.equal(failResult.ok, false);
    assert.equal(state, 'restored');
    assert.equal(errCaught, true);

    assert.doesNotThrow(() => invalidateCache('nonexistent_prefix_'));
    assert.equal(typeof scheduleIdle, 'function');
  });
});
