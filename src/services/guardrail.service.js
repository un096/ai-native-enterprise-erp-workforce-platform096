'use strict';

const { workingDays, countByYear, addDays, diffDays } = require('../utils/dates');

/**
 * Deterministic eligibility checks. No LLM is involved here: the same input
 * always gives the same answer, and every rule can be unit-tested.
 *
 * Each check returns { name, passed, blocking, message, details }.
 * A request is eligible when every *blocking* check passes; non-blocking
 * failures (e.g. low team coverage, by default) become warnings for the manager.
 */

function check(name, passed, message, { blocking = true, details = {} } = {}) {
  return { name, passed, blocking, message, details };
}

function checkDateWindow(draft, today, days, policy) {
  const isSick = draft.leave_type === 'sick';
  const earliest = isSick ? addDays(today, -policy.sickBackdateDays) : today;
  const spanDays = diffDays(draft.start_date, draft.end_date) + 1;

  if (draft.start_date < earliest) {
    return check(
      'date_window',
      false,
      isSick
        ? `Start date ${draft.start_date} is more than ${policy.sickBackdateDays} day(s) in the past.`
        : `Start date ${draft.start_date} is in the past.`,
      { details: { earliest_allowed: earliest } }
    );
  }
  if (spanDays > policy.maxSpanDays) {
    return check(
      'date_window',
      false,
      `Request spans ${spanDays} calendar days; the maximum in one request is ${policy.maxSpanDays}.`,
      { details: { span_days: spanDays } }
    );
  }
  if (days.length === 0) {
    return check('date_window', false, 'The selected dates are all weekend days, so no leave is needed.');
  }
  return check(
    'date_window',
    true,
    `Dates are valid: ${days.length} working day(s) from ${draft.start_date} to ${draft.end_date}.`,
    { details: { span_days: spanDays } }
  );
}

function checkOverlap(overlaps) {
  if (!overlaps.length) {
    return check('overlap', true, 'No overlap with your existing pending or approved leaves.');
  }
  const list = overlaps
    .map((l) => `#${l.id} ${l.status} ${l.leave_type} leave ${l.start_date} to ${l.end_date}`)
    .join('; ');
  return check('overlap', false, `Overlaps with existing leave: ${list}.`, {
    details: { overlapping_leave_ids: overlaps.map((l) => l.id) },
  });
}

/** Working days per year already reserved by other pending requests of the same type. */
function pendingDaysByYear(pendingLeaves) {
  const totals = {};
  for (const leave of pendingLeaves) {
    const perYear = countByYear(workingDays(leave.start_date, leave.end_date));
    for (const [year, n] of Object.entries(perYear)) totals[year] = (totals[year] || 0) + n;
  }
  return totals;
}

function checkBalance({ leaveType, daysByYear, balances, pendingLeaves }) {
  if (leaveType === 'unpaid') {
    return check('balance', true, 'Unpaid leave does not use a leave balance.');
  }

  const pendingByYear = pendingDaysByYear(pendingLeaves);
  const perYear = [];
  const problems = [];

  for (const [yearKey, requested] of Object.entries(daysByYear)) {
    const year = Number(yearKey);
    const balance = balances.find((b) => b.year === year);
    if (!balance) {
      problems.push(`no ${leaveType} leave balance is set up for ${year}`);
      perYear.push({ year, requested, available: 0 });
      continue;
    }
    const pending = pendingByYear[year] || 0;
    const available = balance.allocated - balance.used - pending;
    perYear.push({ year, requested, allocated: balance.allocated, used: balance.used, pending, available });
    if (requested > available) {
      problems.push(
        `${year}: requested ${requested} ${leaveType} day(s) but only ${Math.max(available, 0)} available ` +
          `(allocated ${balance.allocated}, used ${balance.used}, pending ${pending})`
      );
    }
  }

  if (problems.length) {
    return check('balance', false, `Insufficient balance: ${problems.join('; ')}.`, { details: { per_year: perYear } });
  }
  const summary = perYear
    .map((y) => `${y.requested} of ${y.available} available ${leaveType} day(s) in ${y.year}`)
    .join('; ');
  return check('balance', true, `Balance OK: ${summary}.`, { details: { per_year: perYear } });
}

function checkTeamAvailability({ team, teamSize, teamLeaves, days, threshold, blocking }) {
  if (!team || teamSize <= 1 || days.length === 0) {
    return check('team_availability', true, 'Team coverage check skipped (no team or single-member team).', {
      blocking,
    });
  }

  const perDay = days.map((date) => {
    const others = new Set(
      teamLeaves.filter((l) => l.start_date <= date && l.end_date >= date).map((l) => l.user_id)
    );
    const onLeave = others.size + 1; // + the requester
    const available = Math.max(teamSize - onLeave, 0);
    return { date, available, on_leave: onLeave, ratio: available / teamSize };
  });

  const worst = perDay.reduce((min, d) => (d.ratio < min.ratio ? d : min), perDay[0]);
  const details = { team_id: team.id, team_name: team.name, team_size: teamSize, threshold, per_day: perDay };
  const pct = (r) => `${Math.round(r * 100)}%`;

  if (worst.ratio < threshold) {
    return check(
      'team_availability',
      false,
      `Low team coverage on ${worst.date}: ${worst.available} of ${teamSize} members available ` +
        `(${pct(worst.ratio)}, minimum ${pct(threshold)}).`,
      { blocking, details }
    );
  }
  return check(
    'team_availability',
    true,
    `Team coverage OK: at least ${worst.available} of ${teamSize} members available on every requested day.`,
    { blocking, details }
  );
}

function formatReasons(checks) {
  return checks.map((c) => {
    const tag = c.passed ? 'PASS' : c.blocking ? 'FAIL' : 'WARN';
    return `[${tag}] ${c.message}`;
  });
}

/** Deterministic, template-based note for the manager (no LLM, so nothing is invented). */
function buildManagerRecommendation(draft, evaluation) {
  const label =
    `${evaluation.working_days} working day(s) of ${draft.leave_type} leave ` +
    `(${draft.start_date} to ${draft.end_date})`;
  const blockers = evaluation.checks.filter((c) => !c.passed && c.blocking);
  const warnings = evaluation.checks.filter((c) => !c.passed && !c.blocking);

  let text;
  if (blockers.length) {
    text = `Not eligible as requested: ${blockers.map((b) => b.message).join(' ')} Ask the employee to change the request before approving.`;
  } else if (warnings.length) {
    text = `Eligible: ${label}. Review before approving: ${warnings.map((w) => w.message).join(' ')}`;
  } else {
    text = `Eligible: ${label}. Balance, overlap and team coverage checks passed; approval recommended.`;
  }
  if (draft.urgency === 'high') text += ' Marked urgent: please review today.';
  return text;
}

function createGuardrailService({ repo, policy }) {
  /**
   * @param db     pool or transaction connection
   * @param user   { id, teamId }
   * @param draft  validated { start_date, end_date, leave_type, reason, urgency }
   * @param today  'YYYY-MM-DD' in the company time zone
   */
  async function evaluate(db, { user, draft, today }) {
    const days = workingDays(draft.start_date, draft.end_date);
    const daysByYear = countByYear(days);
    const checks = [];

    const dateCheck = checkDateWindow(draft, today, days, policy);
    checks.push(dateCheck);

    const overlaps = await repo.findOverlappingLeaves(db, user.id, draft.start_date, draft.end_date);
    checks.push(checkOverlap(overlaps));

    if (draft.leave_type === 'unpaid') {
      checks.push(checkBalance({ leaveType: 'unpaid', daysByYear, balances: [], pendingLeaves: [] }));
    } else {
      const years = Object.keys(daysByYear).map(Number);
      const [balances, pendingLeaves] = await Promise.all([
        repo.getBalances(db, user.id, draft.leave_type, years),
        repo.getPendingLeaves(db, user.id, draft.leave_type),
      ]);
      checks.push(checkBalance({ leaveType: draft.leave_type, daysByYear, balances, pendingLeaves }));
    }

    let team = null;
    let teamSize = 0;
    let teamLeaves = [];
    if (user.teamId && days.length && diffDays(draft.start_date, draft.end_date) < policy.maxSpanDays) {
      team = await repo.getTeam(db, user.teamId);
      if (team) {
        [teamSize, teamLeaves] = await Promise.all([
          repo.countActiveTeamMembers(db, user.teamId),
          repo.findTeamLeavesInRange(db, user.teamId, draft.start_date, draft.end_date, user.id),
        ]);
      }
    }
    const threshold = team?.min_available_ratio ?? policy.teamMinAvailability;
    checks.push(
      checkTeamAvailability({
        team,
        teamSize,
        teamLeaves,
        days,
        threshold,
        blocking: policy.teamAvailabilityBlocking,
      })
    );

    const evaluation = {
      passed: checks.every((c) => c.passed || !c.blocking),
      reasons: formatReasons(checks),
      checks,
      working_days: days.length,
      days_by_year: daysByYear,
    };
    evaluation.recommendation = buildManagerRecommendation(draft, evaluation);
    return evaluation;
  }

  return { evaluate };
}

module.exports = {
  createGuardrailService,
  checkDateWindow,
  checkOverlap,
  checkBalance,
  checkTeamAvailability,
  pendingDaysByYear,
  buildManagerRecommendation,
  formatReasons,
};
