'use strict';

const express = require('express');
const { authorize, ROLES } = require('../middleware/auth');
const { recordAudit } = require('../middleware/audit');
const { toCsv } = require('../utils/csv');
const { parsePagination, paginatedResponse } = require('../utils/pagination');
const { todayInTimeZone } = require('../utils/dates');
const { HttpError } = require('../utils/httpError');

function createAttendanceRouter({ pool, authenticate, timeZone = 'Asia/Kolkata' }) {
  const router = express.Router();
  router.use(authenticate);

  // GET /api/attendance
  router.get('/', async (req, res) => {
    const { page, limit, offset } = parsePagination(req.query, { defaultLimit: 30 });
    const isAdminOrMgr = [ROLES.SUPER_ADMIN, ROLES.HR_ADMIN, ROLES.MANAGER].includes(req.user.role);
    const userId = req.query.user_id && isAdminOrMgr ? Number(req.query.user_id) : isAdminOrMgr ? null : req.user.id;
    const status = req.query.status || null;

    const where = ['u.org_id = ?'];
    const params = [req.user.orgId || 1];
    if (userId) {
      where.push('a.user_id = ?');
      params.push(userId);
    }
    if (status) {
      where.push('a.status = ?');
      params.push(status);
    }

    const whereSql = where.join(' AND ');
    const [[{ total }]] = await pool.query(
      `SELECT COUNT(*) AS total FROM attendance_records a JOIN users u ON u.id = a.user_id WHERE ${whereSql}`,
      params
    );
    const [rows] = await pool.query(
      `SELECT a.*, u.name AS employee_name, s.name AS shift_name
         FROM attendance_records a
         JOIN users u ON u.id = a.user_id
         LEFT JOIN shifts s ON s.id = a.shift_id
        WHERE ${whereSql}
        ORDER BY a.work_date DESC, a.id DESC
        LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );
    res.json({ success: true, ...paginatedResponse(rows, total, { page, limit }) });
  });

  // GET /api/attendance/export
  router.get('/export', async (req, res) => {
    const isAdminOrMgr = [ROLES.SUPER_ADMIN, ROLES.HR_ADMIN, ROLES.MANAGER].includes(req.user.role);
    const [rows] = await pool.query(
      `SELECT a.work_date, u.name AS employee_name, a.status, a.clock_in, a.clock_out, a.late_minutes, a.overtime_minutes
         FROM attendance_records a
         JOIN users u ON u.id = a.user_id
        WHERE u.org_id = ? AND (? = 1 OR a.user_id = ?)
        ORDER BY a.work_date DESC LIMIT 500`,
      [req.user.orgId || 1, isAdminOrMgr ? 1 : 0, req.user.id]
    );
    const csv = toCsv(rows, [
      { key: 'work_date', label: 'Date' },
      { key: 'employee_name', label: 'Employee' },
      { key: 'status', label: 'Status' },
      { key: 'clock_in', label: 'Clock In' },
      { key: 'clock_out', label: 'Clock Out' },
      { key: 'late_minutes', label: 'Late (min)' },
      { key: 'overtime_minutes', label: 'Overtime (min)' },
    ]);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="attendance.csv"');
    res.send(csv);
  });

  // POST /api/attendance/clock-in
  router.post('/clock-in', async (req, res) => {
    const today = todayInTimeZone(timeZone);
    const now = new Date();
    const [[shift]] = await pool.query('SELECT * FROM shifts WHERE org_id = ? ORDER BY id ASC LIMIT 1', [
      req.user.orgId || 1,
    ]);

    let lateMinutes = 0;
    let status = 'PRESENT';
    if (shift) {
      const [sh, sm] = String(shift.start_time).split(':').map(Number);
      const shiftStart = new Date(now);
      shiftStart.setHours(sh, sm + (shift.grace_minutes || 0), 0, 0);
      if (now > shiftStart) {
        lateMinutes = Math.round((now - shiftStart) / 60000);
        if (lateMinutes > 0) status = 'LATE';
      }
    }

    const [[existing]] = await pool.query(
      'SELECT id, clock_in FROM attendance_records WHERE user_id = ? AND work_date = ?',
      [req.user.id, today]
    );
    if (existing?.clock_in) throw new HttpError(409, 'Already clocked in today');

    if (existing) {
      await pool.query(
        `UPDATE attendance_records SET clock_in = ?, status = ?, late_minutes = ?, shift_id = ? WHERE id = ?`,
        [now, status, lateMinutes, shift?.id || null, existing.id]
      );
    } else {
      await pool.query(
        `INSERT INTO attendance_records (user_id, shift_id, work_date, clock_in, status, late_minutes)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [req.user.id, shift?.id || null, today, now, status, lateMinutes]
      );
    }

    await recordAudit(pool, req, { action: 'ATTENDANCE_CLOCK_IN', entityType: 'attendance', details: { today, lateMinutes } });
    res.status(201).json({ success: true, work_date: today, status, late_minutes: lateMinutes });
  });

  // POST /api/attendance/clock-out
  router.post('/clock-out', async (req, res) => {
    const today = todayInTimeZone(timeZone);
    const now = new Date();
    const [[rec]] = await pool.query(
      `SELECT a.*, s.work_hours FROM attendance_records a LEFT JOIN shifts s ON s.id = a.shift_id
        WHERE a.user_id = ? AND a.work_date = ?`,
      [req.user.id, today]
    );
    if (!rec || !rec.clock_in) throw new HttpError(400, 'You have not clocked in today');
    if (rec.clock_out) throw new HttpError(409, 'Already clocked out today');

    const workedMinutes = Math.max(0, Math.round((now - new Date(rec.clock_in)) / 60000));
    const expectedMinutes = Math.round((Number(rec.work_hours) || 8) * 60);
    const overtimeMinutes = Math.max(0, workedMinutes - expectedMinutes);

    await pool.query(
      `UPDATE attendance_records SET clock_out = ?, overtime_minutes = ? WHERE id = ?`,
      [now, overtimeMinutes, rec.id]
    );
    await recordAudit(pool, req, { action: 'ATTENDANCE_CLOCK_OUT', entityType: 'attendance', details: { today, overtimeMinutes } });
    res.json({ success: true, work_date: today, worked_minutes: workedMinutes, overtime_minutes: overtimeMinutes });
  });

  // GET /api/shifts
  router.get('/shifts', async (req, res) => {
    const [rows] = await pool.query('SELECT * FROM shifts WHERE org_id = ? ORDER BY id ASC', [req.user.orgId || 1]);
    res.json({ success: true, items: rows });
  });

  // GET /api/attendance/holidays
  router.get('/holidays', async (req, res) => {
    const [rows] = await pool.query('SELECT * FROM holidays WHERE org_id = ? ORDER BY holiday_date ASC', [req.user.orgId || 1]);
    res.json({ success: true, items: rows });
  });

  router.post('/holidays', authorize(ROLES.SUPER_ADMIN, ROLES.HR_ADMIN), async (req, res) => {
    const { holiday_date, name, is_optional = false } = req.body ?? {};
    if (!holiday_date || !name) throw new HttpError(400, 'holiday_date and name are required');
    const [result] = await pool.query(
      `INSERT INTO holidays (org_id, holiday_date, name, is_optional) VALUES (?, ?, ?, ?)`,
      [req.user.orgId || 1, holiday_date, name, is_optional ? 1 : 0]
    );
    res.status(201).json({ success: true, id: result.insertId });
  });

  return router;
}

module.exports = { createAttendanceRouter };
