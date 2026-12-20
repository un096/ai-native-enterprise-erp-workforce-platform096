'use strict';

/**
 * All SQL for leaves lives here. Every function takes `db` (the pool or a
 * transaction connection) as its first argument so the same queries work
 * inside and outside transactions, and tests can pass a fake.
 */

const ACTIVE_STATUSES = ['pending', 'approved'];

async function lockUser(db, userId) {
  // Serialises concurrent submissions by the same user (no double-booking).
  const [rows] = await db.query('SELECT id FROM users WHERE id = ? FOR UPDATE', [userId]);
  return rows[0] || null;
}

async function getBalances(db, userId, leaveType, years) {
  if (!years.length) return [];
  const [rows] = await db.query(
    `SELECT year, allocated_days, used_days
       FROM leave_balances
      WHERE user_id = ? AND leave_type = ? AND year IN (?)`,
    [userId, leaveType, years]
  );
  return rows.map((r) => ({
    year: Number(r.year),
    allocated: Number(r.allocated_days),
    used: Number(r.used_days),
  }));
}

async function getPendingLeaves(db, userId, leaveType) {
  const [rows] = await db.query(
    `SELECT id, start_date, end_date
       FROM leaves
      WHERE user_id = ? AND leave_type = ? AND status = 'pending'`,
    [userId, leaveType]
  );
  return rows;
}

async function findOverlappingLeaves(db, userId, startDate, endDate) {
  const [rows] = await db.query(
    `SELECT id, leave_type, start_date, end_date, status
       FROM leaves
      WHERE user_id = ?
        AND status IN (?)
        AND start_date <= ? AND end_date >= ?
      ORDER BY start_date`,
    [userId, ACTIVE_STATUSES, endDate, startDate]
  );
  return rows;
}

async function getTeam(db, teamId) {
  const [rows] = await db.query('SELECT id, name, min_available_ratio FROM teams WHERE id = ?', [teamId]);
  if (!rows[0]) return null;
  return { ...rows[0], min_available_ratio: Number(rows[0].min_available_ratio) };
}

async function countActiveTeamMembers(db, teamId) {
  const [rows] = await db.query(
    'SELECT COUNT(*) AS total FROM users WHERE team_id = ? AND is_active = 1',
    [teamId]
  );
  return Number(rows[0].total);
}

async function findTeamLeavesInRange(db, teamId, startDate, endDate, excludeUserId) {
  const [rows] = await db.query(
    `SELECT l.user_id, l.start_date, l.end_date, l.status
       FROM leaves l
       JOIN users u ON u.id = l.user_id
      WHERE u.team_id = ? AND u.is_active = 1
        AND l.user_id <> ?
        AND l.status IN (?)
        AND l.start_date <= ? AND l.end_date >= ?`,
    [teamId, excludeUserId, ACTIVE_STATUSES, endDate, startDate]
  );
  return rows;
}

async function insertLeave(db, leave) {
  const [result] = await db.query(
    `INSERT INTO leaves
       (user_id, leave_type, start_date, end_date, working_days, reason, urgency, source, ai_request_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      leave.userId,
      leave.leaveType,
      leave.startDate,
      leave.endDate,
      leave.workingDays,
      leave.reason || null,
      leave.urgency,
      leave.source,
      leave.aiRequestId || null,
    ]
  );
  return result.insertId;
}

async function getLeaveById(db, id, { forUpdate = false } = {}) {
  const [rows] = await db.query(
    `SELECT l.*, u.team_id
       FROM leaves l JOIN users u ON u.id = l.user_id
      WHERE l.id = ? ${forUpdate ? 'FOR UPDATE' : ''}`,
    [id]
  );
  return rows[0] || null;
}

async function listLeavesForUser(db, userId) {
  const [rows] = await db.query(
    `SELECT id, leave_type, start_date, end_date, working_days, reason, urgency, status, source, created_at
       FROM leaves WHERE user_id = ? ORDER BY start_date DESC LIMIT 100`,
    [userId]
  );
  return rows;
}

async function listPendingForTeam(db, teamId) {
  const [rows] = await db.query(
    `SELECT l.id, l.user_id, u.name AS employee_name, l.leave_type, l.start_date, l.end_date,
            l.working_days, l.reason, l.urgency, l.source, l.created_at
       FROM leaves l JOIN users u ON u.id = l.user_id
      WHERE l.status = 'pending' AND (? IS NULL OR u.team_id = ?)
      ORDER BY l.start_date`,
    [teamId, teamId]
  );
  return rows;
}

async function addUsedDays(db, userId, leaveType, year, days) {
  const [result] = await db.query(
    `UPDATE leave_balances SET used_days = used_days + ?
      WHERE user_id = ? AND leave_type = ? AND year = ?`,
    [days, userId, leaveType, year]
  );
  return result.affectedRows;
}

async function aiRequestBelongsToUser(db, requestId, userId) {
  const [rows] = await db.query(
    'SELECT 1 AS ok FROM ai_request_logs WHERE request_id = ? AND user_id = ? LIMIT 1',
    [requestId, userId]
  );
  return rows.length > 0;
}

async function setDecision(db, id, { status, reviewerId, note }) {
  await db.query(
    `UPDATE leaves SET status = ?, reviewed_by = ?, reviewed_at = CURRENT_TIMESTAMP, review_note = ?
      WHERE id = ?`,
    [status, reviewerId, note || null, id]
  );
}

module.exports = {
  lockUser,
  getBalances,
  getPendingLeaves,
  findOverlappingLeaves,
  getTeam,
  countActiveTeamMembers,
  findTeamLeavesInRange,
  insertLeave,
  getLeaveById,
  listLeavesForUser,
  listPendingForTeam,
  addUsedDays,
  aiRequestBelongsToUser,
  setDecision,
};
