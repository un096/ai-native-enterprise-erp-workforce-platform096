'use strict';

const express = require('express');
const bcrypt = require('bcryptjs');
const { z } = require('zod');
const { authorize, normalizeRole, ROLES } = require('../middleware/auth');
const { recordAudit } = require('../middleware/audit');
const { parsePagination, paginatedResponse } = require('../utils/pagination');
const { HttpError } = require('../utils/httpError');

const CreateUserSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.email().trim().toLowerCase(),
  password: z.string().min(8).max(120),
  role: z.enum(['SUPER_ADMIN', 'HR_ADMIN', 'FINANCE_ADMIN', 'MANAGER', 'EMPLOYEE', 'SUPPORT_AGENT']).default('EMPLOYEE'),
  department_id: z.number().int().positive().nullable().optional(),
  team_id: z.number().int().positive().nullable().optional(),
});

const UpdateUserSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  role: z.enum(['SUPER_ADMIN', 'HR_ADMIN', 'FINANCE_ADMIN', 'MANAGER', 'EMPLOYEE', 'SUPPORT_AGENT']).optional(),
  department_id: z.number().int().positive().nullable().optional(),
  is_active: z.boolean().optional(),
});

const DepartmentSchema = z.object({
  name: z.string().trim().min(2).max(100),
  code: z.string().trim().min(2).max(20).toUpperCase(),
  manager_id: z.number().int().positive().nullable().optional(),
  budget_paise: z.number().int().nonnegative().default(0),
});

function createOrgRouter({ pool, authenticate }) {
  const router = express.Router();
  router.use(authenticate);

  // GET /api/org
  router.get('/org', async (req, res) => {
    const [rows] = await pool.query('SELECT * FROM organizations WHERE id = ?', [req.user.orgId || 1]);
    res.json({ success: true, organization: rows[0] || null });
  });

  // GET /api/users
  router.get('/users', async (req, res) => {
    const { page, limit, offset, search } = parsePagination(req.query);
    const roleFilter = req.query.role ? normalizeRole(req.query.role) : null;
    const where = ['u.org_id = ?'];
    const params = [req.user.orgId || 1];

    if (search) {
      where.push('(u.name LIKE ? OR u.email LIKE ?)');
      params.push(`%${search}%`, `%${search}%`);
    }
    if (roleFilter) {
      where.push('u.role = ?');
      params.push(roleFilter);
    }

    const whereSql = where.join(' AND ');
    const [[{ total }]] = await pool.query(`SELECT COUNT(*) AS total FROM users u WHERE ${whereSql}`, params);
    const [rows] = await pool.query(
      `SELECT u.id, u.org_id, u.name, u.email, u.role, u.department_id, u.team_id, u.is_active, u.last_login_at, u.created_at,
              d.name AS department_name
         FROM users u
         LEFT JOIN departments d ON d.id = u.department_id
        WHERE ${whereSql}
        ORDER BY u.id ASC
        LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );
    const items = rows.map((r) => ({ ...r, role: normalizeRole(r.role) }));
    res.json({ success: true, ...paginatedResponse(items, total, { page, limit }) });
  });

  // POST /api/users
  router.post('/users', authorize(ROLES.SUPER_ADMIN, ROLES.HR_ADMIN), async (req, res) => {
    const parsed = CreateUserSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, 'Invalid user payload', parsed.error.issues);
    const data = parsed.data;
    const hash = await bcrypt.hash(data.password, 10);

    const [existing] = await pool.query('SELECT id FROM users WHERE email = ?', [data.email]);
    if (existing.length) throw new HttpError(409, 'Email already registered');

    const [result] = await pool.query(
      `INSERT INTO users (org_id, name, email, password_hash, role, department_id, team_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [req.user.orgId || 1, data.name, data.email, hash, data.role, data.department_id || null, data.team_id || null]
    );

    await recordAudit(pool, req, {
      action: 'USER_CREATED',
      entityType: 'user',
      entityId: result.insertId,
      details: { email: data.email, role: data.role },
    });

    res.status(201).json({ success: true, id: result.insertId });
  });

  // PATCH /api/users/:id
  router.patch('/users/:id', authorize(ROLES.SUPER_ADMIN, ROLES.HR_ADMIN), async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'Invalid user id');
    const parsed = UpdateUserSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, 'Invalid user update', parsed.error.issues);

    const updates = [];
    const params = [];
    for (const [k, v] of Object.entries(parsed.data)) {
      if (v !== undefined) {
        updates.push(`${k} = ?`);
        params.push(k === 'is_active' ? (v ? 1 : 0) : v);
      }
    }
    if (!updates.length) throw new HttpError(400, 'No fields to update');

    params.push(id);
    const [result] = await pool.query(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`, params);
    if (!result.affectedRows) throw new HttpError(404, 'User not found');

    await recordAudit(pool, req, {
      action: 'USER_UPDATED',
      entityType: 'user',
      entityId: id,
      details: parsed.data,
    });
    res.json({ success: true });
  });

  // GET /api/departments
  router.get('/departments', async (req, res) => {
    const [rows] = await pool.query(
      `SELECT d.*, u.name AS manager_name,
              (SELECT COUNT(*) FROM employees e WHERE e.department_id = d.id AND e.status <> 'OFFBOARDED') AS headcount
         FROM departments d
         LEFT JOIN users u ON u.id = d.manager_id
        WHERE d.org_id = ?
        ORDER BY d.name ASC`,
      [req.user.orgId || 1]
    );
    res.json({ success: true, items: rows });
  });

  // POST /api/departments
  router.post('/departments', authorize(ROLES.SUPER_ADMIN, ROLES.HR_ADMIN), async (req, res) => {
    const parsed = DepartmentSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, 'Invalid department payload', parsed.error.issues);
    const d = parsed.data;
    const [result] = await pool.query(
      `INSERT INTO departments (org_id, name, code, manager_id, budget_paise) VALUES (?, ?, ?, ?, ?)`,
      [req.user.orgId || 1, d.name, d.code, d.manager_id || null, d.budget_paise]
    );
    await recordAudit(pool, req, {
      action: 'DEPARTMENT_CREATED',
      entityType: 'department',
      entityId: result.insertId,
      details: d,
    });
    res.status(201).json({ success: true, id: result.insertId });
  });

  return router;
}

module.exports = { createOrgRouter };
