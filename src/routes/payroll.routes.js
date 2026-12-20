'use strict';

const express = require('express');
const { z } = require('zod');
const { authorize, ROLES } = require('../middleware/auth');
const { recordAudit, createNotification } = require('../middleware/audit');
const { withTransaction } = require('../db/pool');
const { computePayrollItem, VALID_PAYROLL_TRANSITIONS } = require('../services/payroll.service');
const { HttpError } = require('../utils/httpError');

const RunCreateSchema = z.object({
  month: z.number().int().min(1).max(12),
  year: z.number().int().min(2020).max(2100),
});

function createPayrollRouter({ pool, authenticate }) {
  const router = express.Router();
  router.use(authenticate);

  // GET /api/payroll/runs
  router.get('/runs', authorize(ROLES.SUPER_ADMIN, ROLES.FINANCE_ADMIN, ROLES.HR_ADMIN), async (req, res) => {
    const [rows] = await pool.query(
      `SELECT pr.*, u.name AS created_by_name, a.name AS approved_by_name,
              (SELECT COUNT(*) FROM payroll_items pi WHERE pi.payroll_run_id = pr.id) AS item_count
         FROM payroll_runs pr
         LEFT JOIN users u ON u.id = pr.created_by
         LEFT JOIN users a ON a.id = pr.approved_by
        WHERE pr.org_id = ?
        ORDER BY pr.year DESC, pr.month DESC`,
      [req.user.orgId || 1]
    );
    res.json({ success: true, items: rows });
  });

  // GET /api/payroll/runs/:id
  router.get('/runs/:id', authorize(ROLES.SUPER_ADMIN, ROLES.FINANCE_ADMIN, ROLES.HR_ADMIN), async (req, res) => {
    const id = Number(req.params.id);
    const [[run]] = await pool.query('SELECT * FROM payroll_runs WHERE id = ?', [id]);
    if (!run) throw new HttpError(404, 'Payroll run not found');

    const [items] = await pool.query(
      `SELECT pi.*, e.employee_code, e.job_title, u.name AS employee_name, u.email, d.name AS department_name
         FROM payroll_items pi
         JOIN employees e ON e.id = pi.employee_id
         JOIN users u ON u.id = e.user_id
         LEFT JOIN departments d ON d.id = e.department_id
        WHERE pi.payroll_run_id = ?
        ORDER BY e.employee_code ASC`,
      [id]
    );
    res.json({ success: true, run, items });
  });

  // GET /api/payroll/my-payslips
  router.get('/my-payslips', async (req, res) => {
    const [rows] = await pool.query(
      `SELECT pi.*, pr.month, pr.year, pr.status AS run_status, pr.paid_at,
              e.employee_code, e.job_title, u.name AS employee_name, d.name AS department_name
         FROM payroll_items pi
         JOIN payroll_runs pr ON pr.id = pi.payroll_run_id
         JOIN employees e ON e.id = pi.employee_id
         JOIN users u ON u.id = e.user_id
         LEFT JOIN departments d ON d.id = e.department_id
        WHERE e.user_id = ?
        ORDER BY pr.year DESC, pr.month DESC`,
      [req.user.id]
    );
    res.json({ success: true, items: rows });
  });

  // POST /api/payroll/runs — generates deterministic payroll run for month/year
  router.post('/runs', authorize(ROLES.SUPER_ADMIN, ROLES.FINANCE_ADMIN), async (req, res) => {
    const parsed = RunCreateSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, 'Invalid month/year', parsed.error.issues);
    const { month, year } = parsed.data;
    const orgId = req.user.orgId || 1;

    const monthStart = `${year}-${String(month).padStart(2, '0')}-01`;
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const monthEnd = `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;

    const out = await withTransaction(pool, async (conn) => {
      const [dup] = await conn.query(
        'SELECT id FROM payroll_runs WHERE org_id = ? AND month = ? AND year = ?',
        [orgId, month, year]
      );
      if (dup.length) throw new HttpError(409, `Payroll run already exists for ${year}-${String(month).padStart(2, '0')}`);

      const [rRes] = await conn.query(
        `INSERT INTO payroll_runs (org_id, month, year, status, created_by) VALUES (?, ?, ?, 'DRAFT', ?)`,
        [orgId, month, year, req.user.id]
      );
      const runId = rRes.insertId;

      const [employees] = await conn.query(
        `SELECT e.id AS employee_id, e.user_id, s.base_paise, s.hra_paise, s.allowances_paise,
                s.pf_deduction_paise, s.tax_deduction_paise
           FROM employees e
           JOIN salary_structures s ON s.employee_id = e.id
          WHERE e.org_id = ? AND e.status IN ('ACTIVE','ONBOARDING','NOTICE')`,
        [orgId]
      );

      let totalGross = 0;
      let totalDeductions = 0;
      let totalNet = 0;

      for (const emp of employees) {
        // Approved unpaid leaves overlapping this month
        const [[unpaidRow]] = await conn.query(
          `SELECT COALESCE(SUM(working_days), 0) AS unpaid_days
             FROM leaves
            WHERE user_id = ? AND leave_type = 'unpaid' AND status = 'approved'
              AND start_date <= ? AND end_date >= ?`,
          [emp.user_id, monthEnd, monthStart]
        );

        // Overtime minutes from attendance_records in this month
        const [[otRow]] = await conn.query(
          `SELECT COALESCE(SUM(overtime_minutes), 0) AS ot_mins
             FROM attendance_records
            WHERE user_id = ? AND work_date BETWEEN ? AND ?`,
          [emp.user_id, monthStart, monthEnd]
        );

        // Approved expenses ready for reimbursement
        const [expRows] = await conn.query(
          `SELECT id, amount_paise FROM expenses
            WHERE user_id = ? AND status = 'FINANCE_APPROVED' AND payroll_run_id IS NULL`,
          [emp.user_id]
        );
        const reimbursementPaise = expRows.reduce((acc, r) => acc + Number(r.amount_paise), 0);

        const calc = computePayrollItem({
          basePaise: emp.base_paise,
          hraPaise: emp.hra_paise,
          allowancesPaise: emp.allowances_paise,
          pfDeductionPaise: emp.pf_deduction_paise,
          taxDeductionPaise: emp.tax_deduction_paise,
          unpaidLeaveDays: Number(unpaidRow.unpaid_days || 0),
          overtimeMinutes: Number(otRow.ot_mins || 0),
          reimbursementPaise,
        });

        await conn.query(
          `INSERT INTO payroll_items
             (payroll_run_id, employee_id, base_paise, hra_paise, allowances_paise, overtime_bonus_paise,
              reimbursement_paise, pf_deduction_paise, tax_deduction_paise, unpaid_leave_deduction_paise,
              unpaid_leave_days, gross_paise, net_paise)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            runId,
            emp.employee_id,
            calc.base_paise,
            calc.hra_paise,
            calc.allowances_paise,
            calc.overtime_bonus_paise,
            calc.reimbursement_paise,
            calc.pf_deduction_paise,
            calc.tax_deduction_paise,
            calc.unpaid_leave_deduction_paise,
            calc.unpaid_leave_days,
            calc.gross_paise,
            calc.net_paise,
          ]
        );

        if (expRows.length) {
          const expIds = expRows.map((r) => r.id);
          await conn.query(
            `UPDATE expenses SET status = 'REIMBURSED', payroll_run_id = ? WHERE id IN (?)`,
            [runId, expIds]
          );
        }

        totalGross += calc.gross_paise;
        totalDeductions += calc.total_deductions_paise;
        totalNet += calc.net_paise;
      }

      await conn.query(
        `UPDATE payroll_runs SET total_gross_paise = ?, total_deductions_paise = ?, total_net_paise = ? WHERE id = ?`,
        [totalGross, totalDeductions, totalNet, runId]
      );

      return { runId, employeeCount: employees.length, totalGross, totalDeductions, totalNet };
    });

    await recordAudit(pool, req, {
      action: 'PAYROLL_RUN_CREATED',
      entityType: 'payroll_run',
      entityId: out.runId,
      details: { month, year, ...out },
    });

    res.status(201).json({ success: true, ...out });
  });

  // PATCH /api/payroll/runs/:id/status
  router.patch('/runs/:id/status', authorize(ROLES.SUPER_ADMIN, ROLES.FINANCE_ADMIN), async (req, res) => {
    const id = Number(req.params.id);
    const nextStatus = String(req.body?.status || '').toUpperCase();
    const [[run]] = await pool.query('SELECT * FROM payroll_runs WHERE id = ?', [id]);
    if (!run) throw new HttpError(404, 'Payroll run not found');

    const allowed = VALID_PAYROLL_TRANSITIONS[run.status] || [];
    if (!allowed.includes(nextStatus)) {
      throw new HttpError(409, `Invalid transition from ${run.status} to ${nextStatus}`);
    }

    const approvedBy = nextStatus === 'APPROVED' ? req.user.id : run.approved_by;
    const paidAt = nextStatus === 'PAID' ? new Date() : run.paid_at;

    await pool.query(
      `UPDATE payroll_runs SET status = ?, approved_by = ?, paid_at = ? WHERE id = ?`,
      [nextStatus, approvedBy, paidAt, id]
    );

    if (nextStatus === 'PAID') {
      const [emps] = await pool.query(
        `SELECT e.user_id FROM payroll_items pi JOIN employees e ON e.id = pi.employee_id WHERE pi.payroll_run_id = ?`,
        [id]
      );
      for (const e of emps) {
        await createNotification(pool, {
          userId: e.user_id,
          title: 'Payslip Available',
          message: `Your payslip for ${run.year}-${String(run.month).padStart(2, '0')} has been paid.`,
          type: 'SUCCESS',
          link: '/payroll',
        });
      }
    }

    await recordAudit(pool, req, {
      action: 'PAYROLL_STATUS_UPDATED',
      entityType: 'payroll_run',
      entityId: id,
      details: { from: run.status, to: nextStatus },
    });

    res.json({ success: true, status: nextStatus });
  });

  return router;
}

module.exports = { createPayrollRouter };
