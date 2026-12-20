'use strict';

const express = require('express');
const bcrypt = require('bcryptjs');
const { z } = require('zod');
const { authorize, ROLES } = require('../middleware/auth');
const { recordAudit, createNotification } = require('../middleware/audit');
const { withTransaction } = require('../db/pool');
const { parsePagination, paginatedResponse } = require('../utils/pagination');
const { toCsv } = require('../utils/csv');
const { HttpError } = require('../utils/httpError');

const DEFAULT_ONBOARDING = [
  { task: 'Sign employment contract & NDA', done: false },
  { task: 'Complete tax & bank details', done: false },
  { task: 'Laptop & IT access provisioned', done: false },
  { task: 'Security & compliance orientation', done: false },
];

const DEFAULT_OFFBOARDING = [
  { task: 'Return company laptop & IT assets', done: false },
  { task: 'Revoke SSO & repository access', done: false },
  { task: 'Knowledge transfer sign-off', done: false },
  { task: 'Final payroll settlement', done: false },
];

const CreateEmployeeSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.email().trim().toLowerCase(),
  password: z.string().min(8).max(120).default('Demo@12345'),
  role: z.enum(['SUPER_ADMIN', 'HR_ADMIN', 'FINANCE_ADMIN', 'MANAGER', 'EMPLOYEE', 'SUPPORT_AGENT']).default('EMPLOYEE'),
  department_id: z.number().int().positive().nullable().optional(),
  job_title: z.string().trim().min(2).max(120),
  employment_type: z.enum(['FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERN']).default('FULL_TIME'),
  status: z.enum(['ONBOARDING', 'ACTIVE', 'NOTICE', 'OFFBOARDED']).default('ONBOARDING'),
  join_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  phone: z.string().max(32).nullable().optional(),
  location: z.string().max(120).nullable().optional(),
  manager_id: z.number().int().positive().nullable().optional(),
  bank_account_masked: z.string().max(32).nullable().optional(),
  tax_id_masked: z.string().max(32).nullable().optional(),
  base_paise: z.number().int().nonnegative().default(6000000),
});

const UpdateEmployeeSchema = z.object({
  job_title: z.string().trim().min(2).max(120).optional(),
  department_id: z.number().int().positive().nullable().optional(),
  employment_type: z.enum(['FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERN']).optional(),
  status: z.enum(['ONBOARDING', 'ACTIVE', 'NOTICE', 'OFFBOARDED']).optional(),
  phone: z.string().max(32).nullable().optional(),
  location: z.string().max(120).nullable().optional(),
  manager_id: z.number().int().positive().nullable().optional(),
  onboarding_checklist: z.array(z.object({ task: z.string(), done: z.boolean() })).optional(),
  offboarding_checklist: z.array(z.object({ task: z.string(), done: z.boolean() })).optional(),
});

function createEmployeesRouter({ pool, authenticate }) {
  const router = express.Router();
  router.use(authenticate);

  // GET /api/employees
  router.get('/', async (req, res) => {
    const { page, limit, offset, search } = parsePagination(req.query);
    const status = req.query.status || null;
    const deptId = req.query.department_id ? Number(req.query.department_id) : null;

    const where = ['e.org_id = ?'];
    const params = [req.user.orgId || 1];

    if (search) {
      where.push('(u.name LIKE ? OR u.email LIKE ? OR e.employee_code LIKE ? OR e.job_title LIKE ?)');
      params.push(`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`);
    }
    if (status) {
      where.push('e.status = ?');
      params.push(status);
    }
    if (deptId) {
      where.push('e.department_id = ?');
      params.push(deptId);
    }

    const whereSql = where.join(' AND ');
    const [[{ total }]] = await pool.query(
      `SELECT COUNT(*) AS total FROM employees e JOIN users u ON u.id = e.user_id WHERE ${whereSql}`,
      params
    );
    const [rows] = await pool.query(
      `SELECT e.*, u.name, u.email, u.role, d.name AS department_name, m.name AS manager_name,
              (SELECT COUNT(*) FROM assets a WHERE a.assigned_to = u.id) AS assigned_assets_count
         FROM employees e
         JOIN users u ON u.id = e.user_id
         LEFT JOIN departments d ON d.id = e.department_id
         LEFT JOIN users m ON m.id = e.manager_id
        WHERE ${whereSql}
        ORDER BY e.id ASC
        LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );

    res.json({ success: true, ...paginatedResponse(rows, total, { page, limit }) });
  });

  // GET /api/employees/export
  router.get('/export', authorize(ROLES.SUPER_ADMIN, ROLES.HR_ADMIN, ROLES.FINANCE_ADMIN), async (req, res) => {
    const [rows] = await pool.query(
      `SELECT e.employee_code, u.name, u.email, u.role, d.name AS department_name,
              e.job_title, e.employment_type, e.status, e.join_date, e.location
         FROM employees e
         JOIN users u ON u.id = e.user_id
         LEFT JOIN departments d ON d.id = e.department_id
        WHERE e.org_id = ?
        ORDER BY e.id ASC`,
      [req.user.orgId || 1]
    );
    const csv = toCsv(rows, [
      { key: 'employee_code', label: 'Code' },
      { key: 'name', label: 'Name' },
      { key: 'email', label: 'Email' },
      { key: 'role', label: 'Role' },
      { key: 'department_name', label: 'Department' },
      { key: 'job_title', label: 'Job Title' },
      { key: 'employment_type', label: 'Type' },
      { key: 'status', label: 'Status' },
      { key: 'join_date', label: 'Join Date' },
      { key: 'location', label: 'Location' },
    ]);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="employees.csv"');
    res.send(csv);
  });

  // GET /api/employees/:id
  router.get('/:id', async (req, res) => {
    const id = Number(req.params.id);
    const [rows] = await pool.query(
      `SELECT e.*, u.name, u.email, u.role, d.name AS department_name, m.name AS manager_name
         FROM employees e
         JOIN users u ON u.id = e.user_id
         LEFT JOIN departments d ON d.id = e.department_id
         LEFT JOIN users m ON m.id = e.manager_id
        WHERE e.id = ?`,
      [id]
    );
    if (!rows[0]) throw new HttpError(404, 'Employee not found');
    const [assets] = await pool.query('SELECT * FROM assets WHERE assigned_to = ?', [rows[0].user_id]);
    res.json({ success: true, employee: rows[0], assigned_assets: assets });
  });

  // POST /api/employees
  router.post('/', authorize(ROLES.SUPER_ADMIN, ROLES.HR_ADMIN), async (req, res) => {
    const parsed = CreateEmployeeSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, 'Invalid employee payload', parsed.error.issues);
    const d = parsed.data;

    const result = await withTransaction(pool, async (conn) => {
      const [dup] = await conn.query('SELECT id FROM users WHERE email = ?', [d.email]);
      if (dup.length) throw new HttpError(409, 'Email already registered');

      const hash = await bcrypt.hash(d.password, 10);
      const [uRes] = await conn.query(
        `INSERT INTO users (org_id, name, email, password_hash, role, department_id)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [req.user.orgId || 1, d.name, d.email, hash, d.role, d.department_id || null]
      );
      const userId = uRes.insertId;
      const code = `EMP-${String(userId).padStart(4, '0')}`;

      const [eRes] = await conn.query(
        `INSERT INTO employees
           (user_id, org_id, department_id, employee_code, job_title, employment_type, status, join_date,
            phone, location, manager_id, bank_account_masked, tax_id_masked, onboarding_checklist)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          userId,
          req.user.orgId || 1,
          d.department_id || null,
          code,
          d.job_title,
          d.employment_type,
          d.status,
          d.join_date,
          d.phone || null,
          d.location || 'Bengaluru',
          d.manager_id || null,
          d.bank_account_masked || 'XXXX-XXXX-4321',
          d.tax_id_masked || 'ABCDE****F',
          JSON.stringify(DEFAULT_ONBOARDING),
        ]
      );

      await conn.query(
        `INSERT INTO salary_structures (employee_id, base_paise, hra_paise, allowances_paise, pf_deduction_paise, tax_deduction_paise, effective_from)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          eRes.insertId,
          d.base_paise,
          Math.round(d.base_paise * 0.3),
          Math.round(d.base_paise * 0.1),
          Math.round(d.base_paise * 0.12),
          Math.round(d.base_paise * 0.1),
          d.join_date,
        ]
      );

      return { id: eRes.insertId, userId, code };
    });

    await recordAudit(pool, req, {
      action: 'EMPLOYEE_CREATED',
      entityType: 'employee',
      entityId: result.id,
      details: { email: d.email, code: result.code },
    });

    res.status(201).json({ success: true, id: result.id, employee_code: result.code });
  });

  // PATCH /api/employees/:id
  router.patch('/:id', authorize(ROLES.SUPER_ADMIN, ROLES.HR_ADMIN), async (req, res) => {
    const id = Number(req.params.id);
    const parsed = UpdateEmployeeSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, 'Invalid update payload', parsed.error.issues);

    const updates = [];
    const params = [];
    for (const [k, v] of Object.entries(parsed.data)) {
      if (v !== undefined) {
        updates.push(`${k} = ?`);
        params.push(k.endsWith('_checklist') ? JSON.stringify(v) : v);
      }
    }
    if (!updates.length) throw new HttpError(400, 'No fields to update');

    params.push(id);
    const [result] = await pool.query(`UPDATE employees SET ${updates.join(', ')} WHERE id = ?`, params);
    if (!result.affectedRows) throw new HttpError(404, 'Employee not found');

    await recordAudit(pool, req, {
      action: 'EMPLOYEE_UPDATED',
      entityType: 'employee',
      entityId: id,
      details: parsed.data,
    });
    res.json({ success: true });
  });

  // POST /api/employees/:id/offboard — triggers offboarding & flags assigned IT assets
  router.post('/:id/offboard', authorize(ROLES.SUPER_ADMIN, ROLES.HR_ADMIN), async (req, res) => {
    const id = Number(req.params.id);
    const exitDate = req.body?.exit_date || new Date().toISOString().slice(0, 10);

    const flaggedAssets = await withTransaction(pool, async (conn) => {
      const [[emp]] = await conn.query('SELECT * FROM employees WHERE id = ? FOR UPDATE', [id]);
      if (!emp) throw new HttpError(404, 'Employee not found');

      await conn.query(
        `UPDATE employees
            SET status = 'OFFBOARDED', exit_date = ?, offboarding_checklist = COALESCE(offboarding_checklist, ?)
          WHERE id = ?`,
        [exitDate, JSON.stringify(DEFAULT_OFFBOARDING), id]
      );
      await conn.query('UPDATE users SET is_active = 0 WHERE id = ?', [emp.user_id]);

      const [assets] = await conn.query('SELECT id, asset_tag, name FROM assets WHERE assigned_to = ?', [emp.user_id]);
      if (assets.length) {
        await conn.query(`UPDATE assets SET status = 'FLAGGED_OFFBOARD' WHERE assigned_to = ?`, [emp.user_id]);
      }
      return { emp, assets };
    });

    if (flaggedAssets.assets.length) {
      const [admins] = await pool.query(
        `SELECT id FROM users WHERE role IN ('SUPER_ADMIN','SUPPORT_AGENT') AND is_active = 1 LIMIT 5`
      );
      for (const admin of admins) {
        await createNotification(pool, {
          userId: admin.id,
          title: 'Offboarding Asset Recovery Required',
          message: `${flaggedAssets.assets.length} IT asset(s) flagged for recovery on employee #${id} offboarding.`,
          type: 'WARNING',
          link: '/assets',
        });
      }
    }

    await recordAudit(pool, req, {
      action: 'EMPLOYEE_OFFBOARDED',
      entityType: 'employee',
      entityId: id,
      details: { exitDate, flaggedAssetsCount: flaggedAssets.assets.length },
    });

    res.json({
      success: true,
      status: 'OFFBOARDED',
      flagged_assets: flaggedAssets.assets,
    });
  });

  return router;
}

module.exports = { createEmployeesRouter };
