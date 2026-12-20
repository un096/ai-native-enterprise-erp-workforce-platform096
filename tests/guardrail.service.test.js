'use strict';

const {
  createGuardrailService,
  checkDateWindow,
  checkBalance,
  checkTeamAvailability,
  buildManagerRecommendation,
} = require('../src/services/guardrail.service');
const { workingDays, countByYear } = require('../src/utils/dates');

// Monday 21 Dec 2026. Thu 24 + Fri 25 Dec are two working days.
const TODAY = '2026-12-21';

const POLICY = {
  maxSpanDays: 30,
  sickBackdateDays: 3,
  teamMinAvailability: 0.5,
  teamAvailabilityBlocking: false,
};

const draft = (overrides = {}) => ({
  start_date: '2026-12-24',
  end_date: '2026-12-25',
  leave_type: 'sick',
  reason: 'Fever',
  urgency: 'medium',
  ...overrides,
});

function fakeRepo(overrides = {}) {
  return {
    findOverlappingLeaves: jest.fn().mockResolvedValue([]),
    getBalances: jest.fn().mockResolvedValue([{ year: 2026, allocated: 12, used: 2 }]),
    getPendingLeaves: jest.fn().mockResolvedValue([]),
    getTeam: jest.fn().mockResolvedValue({ id: 7, name: 'Engineering', min_available_ratio: 0.5 }),
    countActiveTeamMembers: jest.fn().mockResolvedValue(4),
    findTeamLeavesInRange: jest.fn().mockResolvedValue([]),
    ...overrides,
  };
}

const USER = { id: 1, teamId: 7 };
const DB = {}; // the fake repo never touches it

function evaluate(repo, d = draft(), policy = POLICY) {
  return createGuardrailService({ repo, policy }).evaluate(DB, { user: USER, draft: d, today: TODAY });
}

const byName = (result, name) => result.checks.find((c) => c.name === name);

describe('guardrail service: full evaluation', () => {
  test('passes when balance, overlap and team coverage are all fine', async () => {
    const result = await evaluate(fakeRepo());

    expect(result.passed).toBe(true);
    expect(result.working_days).toBe(2);
    expect(result.checks.every((c) => c.passed)).toBe(true);
    expect(result.reasons).toHaveLength(4);
    expect(result.reasons.every((r) => r.startsWith('[PASS]'))).toBe(true);
    expect(result.recommendation).toMatch(/^Eligible: 2 working day\(s\) of sick leave/);
  });

  test('fails when the balance is too low, counting other pending requests', async () => {
    const repo = fakeRepo({
      getBalances: jest.fn().mockResolvedValue([{ year: 2026, allocated: 12, used: 9 }]),
      // A pending sick leave on Mon 28 + Tue 29 Dec reserves 2 more days.
      getPendingLeaves: jest.fn().mockResolvedValue([{ id: 3, start_date: '2026-12-28', end_date: '2026-12-29' }]),
    });

    const result = await evaluate(repo);

    expect(result.passed).toBe(false);
    const balance = byName(result, 'balance');
    expect(balance.passed).toBe(false);
    expect(balance.message).toContain('requested 2 sick day(s) but only 1 available');
    expect(result.reasons).toContain(`[FAIL] ${balance.message}`);
    expect(result.recommendation).toMatch(/^Not eligible as requested/);
  });

  test('fails when the request overlaps an existing leave', async () => {
    const repo = fakeRepo({
      findOverlappingLeaves: jest.fn().mockResolvedValue([
        { id: 42, leave_type: 'casual', start_date: '2026-12-25', end_date: '2026-12-25', status: 'approved' },
      ]),
    });

    const result = await evaluate(repo);

    expect(result.passed).toBe(false);
    expect(byName(result, 'overlap').message).toContain('#42 approved casual leave');
  });

  test('low team coverage is a warning by default, not a blocker', async () => {
    const repo = fakeRepo({
      countActiveTeamMembers: jest.fn().mockResolvedValue(4),
      findTeamLeavesInRange: jest.fn().mockResolvedValue([
        { user_id: 2, start_date: '2026-12-24', end_date: '2026-12-24', status: 'approved' },
        { user_id: 3, start_date: '2026-12-24', end_date: '2026-12-25', status: 'pending' },
      ]),
    });

    const result = await evaluate(repo);
    const team = byName(result, 'team_availability');

    expect(team.passed).toBe(false);
    expect(team.blocking).toBe(false);
    expect(team.message).toContain('Low team coverage on 2026-12-24: 1 of 4 members available');
    expect(result.passed).toBe(true);
    expect(result.reasons).toContain(`[WARN] ${team.message}`);
    expect(result.recommendation).toContain('Review before approving');
  });

  test('low team coverage blocks when TEAM_AVAILABILITY_BLOCKING is on', async () => {
    const repo = fakeRepo({
      countActiveTeamMembers: jest.fn().mockResolvedValue(2),
      findTeamLeavesInRange: jest.fn().mockResolvedValue([
        { user_id: 2, start_date: '2026-12-24', end_date: '2026-12-25', status: 'approved' },
      ]),
    });

    const result = await evaluate(repo, draft(), { ...POLICY, teamAvailabilityBlocking: true });

    expect(result.passed).toBe(false);
    expect(byName(result, 'team_availability').blocking).toBe(true);
  });

  test('unpaid leave skips the balance lookup', async () => {
    const repo = fakeRepo();
    const result = await evaluate(repo, draft({ leave_type: 'unpaid' }));

    expect(result.passed).toBe(true);
    expect(repo.getBalances).not.toHaveBeenCalled();
    expect(byName(result, 'balance').message).toMatch(/Unpaid leave/);
  });

  test('checks each calendar year separately for a request that crosses New Year', async () => {
    const repo = fakeRepo({
      getBalances: jest.fn().mockResolvedValue([
        { year: 2026, allocated: 10, used: 9 },
        { year: 2027, allocated: 10, used: 0 },
      ]),
    });
    // Thu 31 Dec 2026 to Tue 5 Jan 2027 = 1 day in 2026 + 3 days in 2027.
    const result = await evaluate(repo, draft({ leave_type: 'casual', start_date: '2026-12-31', end_date: '2027-01-05' }));

    expect(repo.getBalances).toHaveBeenCalledWith(DB, 1, 'casual', [2026, 2027]);
    expect(result.days_by_year).toEqual({ 2026: 1, 2027: 3 });
    expect(result.passed).toBe(true);
  });

  test('fails when no balance row exists for the year', async () => {
    const result = await evaluate(fakeRepo({ getBalances: jest.fn().mockResolvedValue([]) }));

    expect(result.passed).toBe(false);
    expect(byName(result, 'balance').message).toContain('no sick leave balance is set up for 2026');
  });

  test('skips the team check for users without a team', async () => {
    const repo = fakeRepo();
    const result = await createGuardrailService({ repo, policy: POLICY }).evaluate(DB, {
      user: { id: 1, teamId: null },
      draft: draft(),
      today: TODAY,
    });

    expect(repo.getTeam).not.toHaveBeenCalled();
    expect(byName(result, 'team_availability').passed).toBe(true);
  });
});

describe('guardrail service: date rules', () => {
  const days = (d) => workingDays(d.start_date, d.end_date);

  test('rejects casual leave that starts in the past', () => {
    const d = draft({ leave_type: 'casual', start_date: '2026-12-18', end_date: '2026-12-18' });
    const result = checkDateWindow(d, TODAY, days(d), POLICY);
    expect(result.passed).toBe(false);
    expect(result.message).toBe('Start date 2026-12-18 is in the past.');
  });

  test('allows sick leave backdated within the allowed window', () => {
    const d = draft({ start_date: '2026-12-18', end_date: '2026-12-18' }); // 3 days back
    expect(checkDateWindow(d, TODAY, days(d), POLICY).passed).toBe(true);
  });

  test('rejects sick leave backdated beyond the window', () => {
    const d = draft({ start_date: '2026-12-17', end_date: '2026-12-17' }); // 4 days back
    expect(checkDateWindow(d, TODAY, days(d), POLICY).passed).toBe(false);
  });

  test('rejects a request that only covers a weekend', () => {
    const d = draft({ start_date: '2026-12-26', end_date: '2026-12-27' });
    const result = checkDateWindow(d, TODAY, days(d), POLICY);
    expect(result.passed).toBe(false);
    expect(result.message).toMatch(/weekend/);
  });

  test('rejects a request longer than the maximum span', () => {
    const d = draft({ leave_type: 'earned', start_date: '2027-01-01', end_date: '2027-02-15' });
    const result = checkDateWindow(d, TODAY, days(d), POLICY);
    expect(result.passed).toBe(false);
    expect(result.message).toMatch(/maximum in one request is 30/);
  });
});

describe('guardrail service: pure helpers', () => {
  test('checkBalance reports per-year numbers', () => {
    const result = checkBalance({
      leaveType: 'earned',
      daysByYear: countByYear(workingDays('2026-12-24', '2026-12-25')),
      balances: [{ year: 2026, allocated: 15, used: 5 }],
      pendingLeaves: [],
    });
    expect(result.passed).toBe(true);
    expect(result.details.per_year[0]).toMatchObject({ year: 2026, requested: 2, available: 10 });
  });

  test('checkTeamAvailability counts the requester as away', () => {
    const result = checkTeamAvailability({
      team: { id: 1, name: 'Ops' },
      teamSize: 2,
      teamLeaves: [],
      days: ['2026-12-24'],
      threshold: 0.5,
      blocking: false,
    });
    expect(result.details.per_day[0]).toMatchObject({ available: 1, on_leave: 1 });
    expect(result.passed).toBe(true);
  });

  test('recommendation flags urgent requests', () => {
    const text = buildManagerRecommendation(draft({ urgency: 'high' }), {
      working_days: 2,
      checks: [{ name: 'balance', passed: true, blocking: true, message: 'ok' }],
    });
    expect(text).toMatch(/Marked urgent/);
  });
});
