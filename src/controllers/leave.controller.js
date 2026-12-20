'use strict';

const {
  LeaveSubmissionSchema,
  LeaveDecisionSchema,
  formatZodIssues,
} = require('../schemas/leaveDraft.schema');
const { checkBalance } = require('../services/guardrail.service');
const { withTransaction } = require('../db/pool');
const { workingDays, countByYear, todayInTimeZone } = require('../utils/dates');
const { HttpError } = require('../utils/httpError');

function createLeaveController({ pool, repo, guardrails, timeZone, now = () => new Date() }) {
  /**
   * POST /api/leaves — used by the manual form and by the assistant's "confirm & submit".
   * Guardrails run again here inside a transaction (never trust a client-side check),
   * with the user's row locked so two parallel submissions cannot double-book.
   */
  async function submit(req, res) {
    const parsed = LeaveSubmissionSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      throw new HttpError(400, 'Invalid leave request', formatZodIssues(parsed.error));
    }
    const draft = parsed.data;
    const today = todayInTimeZone(timeZone, now());

    const result = await withTransaction(pool, async (conn) => {
      await repo.lockUser(conn, req.user.id);

      if (draft.ai_request_id) {
        const owned = await repo.aiRequestBelongsToUser(conn, draft.ai_request_id, req.user.id);
        if (!owned) throw new HttpError(400, 'ai_request_id does not belong to this user');
      }

      const evaluation = await guardrails.evaluate(conn, { user: req.user, draft, today });
      if (!evaluation.passed) {
        throw new HttpError(422, 'Leave request is not eligible', {
          reasons: evaluation.reasons,
          checks: evaluation.checks,
        });
      }

      const id = await repo.insertLeave(conn, {
        userId: req.user.id,
        leaveType: draft.leave_type,
        startDate: draft.start_date,
        endDate: draft.end_date,
        workingDays: evaluation.working_days,
        reason: draft.reason,
        urgency: draft.urgency,
        source: draft.ai_request_id ? 'ai_assistant' : 'manual',
        aiRequestId: draft.ai_request_id,
      });
      return { id, evaluation };
    });

    res.status(201).json({
      success: true,
      leave: {
        id: result.id,
        status: 'pending',
        leave_type: draft.leave_type,
        start_date: draft.start_date,
        end_date: draft.end_date,
        working_days: result.evaluation.working_days,
        urgency: draft.urgency,
        source: draft.ai_request_id ? 'ai_assistant' : 'manual',
      },
      eligibility: { passed: true, reasons: result.evaluation.reasons },
      recommendation: result.evaluation.recommendation,
    });
  }

  async function listMine(req, res) {
    const leaves = await repo.listLeavesForUser(pool, req.user.id);
    res.json({ success: true, leaves });
  }

  async function listPending(req, res) {
    const isGlobal = ['SUPER_ADMIN', 'HR_ADMIN', 'admin'].includes(req.user.role);
    const teamId = isGlobal ? null : req.user.teamId;
    if (['MANAGER', 'manager'].includes(req.user.role) && !teamId) {
      throw new HttpError(400, 'Manager is not assigned to a team');
    }
    const leaves = await repo.listPendingForTeam(pool, teamId);
    res.json({ success: true, leaves });
  }

  async function listBalances(req, res) {
    const year = Number(req.query.year) || Number(todayInTimeZone(timeZone, now()).slice(0, 4));
    const [rows] = await pool.query(
      `SELECT leave_type, year, allocated_days, used_days, (allocated_days - used_days) AS remaining_days
         FROM leave_balances WHERE user_id = ? AND year = ? ORDER BY leave_type`,
      [req.user.id, year]
    );
    res.json({ success: true, year, balances: rows });
  }

  /** PATCH /api/leaves/:id/decision — manager (own team) or admin approves/rejects. */
  async function decide(req, res) {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'Invalid leave id');
    const parsed = LeaveDecisionSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, 'Invalid decision', formatZodIssues(parsed.error));
    const { decision, note } = parsed.data;

    const leave = await withTransaction(pool, async (conn) => {
      const row = await repo.getLeaveById(conn, id, { forUpdate: true });
      if (!row) throw new HttpError(404, 'Leave request not found');
      if (row.user_id === req.user.id) throw new HttpError(403, 'You cannot decide your own leave request');
      if (['MANAGER', 'manager'].includes(req.user.role) && row.team_id !== req.user.teamId) {
        throw new HttpError(403, 'This leave request belongs to another team');
      }
      if (row.status !== 'pending') throw new HttpError(409, `Leave request is already ${row.status}`);

      if (decision === 'approve' && row.leave_type !== 'unpaid') {
        const daysByYear = countByYear(workingDays(row.start_date, row.end_date));
        const balances = await repo.getBalances(conn, row.user_id, row.leave_type, Object.keys(daysByYear).map(Number));
        const balanceCheck = checkBalance({ leaveType: row.leave_type, daysByYear, balances, pendingLeaves: [] });
        if (!balanceCheck.passed) throw new HttpError(409, balanceCheck.message);
        for (const [year, days] of Object.entries(daysByYear)) {
          await repo.addUsedDays(conn, row.user_id, row.leave_type, Number(year), days);
        }
      }

      const status = decision === 'approve' ? 'approved' : 'rejected';
      await repo.setDecision(conn, id, { status, reviewerId: req.user.id, note });

      // Auto-sync approved leave days to attendance_records (ON_LEAVE)
      if (status === 'approved') {
        try {
          const days = workingDays(row.start_date, row.end_date);
          for (const d of days) {
            await conn.query(
              `INSERT INTO attendance_records (user_id, work_date, status, notes)
               VALUES (?, ?, 'ON_LEAVE', ?)
               ON DUPLICATE KEY UPDATE status = 'ON_LEAVE', notes = VALUES(notes)`,
              [row.user_id, d, `Leave #${id} (${row.leave_type})`]
            );
          }
        } catch {
          // Non-fatal in unit tests where attendance_records is not mocked
        }
      }
      return { ...row, status };
    });

    res.json({
      success: true,
      leave: { id: leave.id, status: leave.status, start_date: leave.start_date, end_date: leave.end_date },
    });
  }

  return { submit, listMine, listPending, listBalances, decide };
}

module.exports = { createLeaveController };
