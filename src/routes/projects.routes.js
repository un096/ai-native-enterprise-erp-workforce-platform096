'use strict';

const express = require('express');
const { z } = require('zod');
const { authorize, ROLES } = require('../middleware/auth');
const { recordAudit } = require('../middleware/audit');
const { HttpError } = require('../utils/httpError');

const ProjectSchema = z.object({
  name: z.string().trim().min(2).max(160),
  code: z.string().trim().min(2).max(32).toUpperCase(),
  department_id: z.number().int().positive().nullable().optional(),
  budget_paise: z.number().int().nonnegative().default(0),
  start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  end_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
});

const TaskSchema = z.object({
  project_id: z.number().int().positive(),
  title: z.string().trim().min(2).max(200),
  description: z.string().nullable().optional(),
  assignee_id: z.number().int().positive().nullable().optional(),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).default('MEDIUM'),
  status: z.enum(['TODO', 'IN_PROGRESS', 'REVIEW', 'DONE']).default('TODO'),
  due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  estimated_hours: z.number().positive().default(4),
});

const TimesheetSchema = z.object({
  project_id: z.number().int().positive(),
  task_id: z.number().int().positive().nullable().optional(),
  work_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  hours: z.number().positive().max(24),
  billable: z.boolean().default(true),
  notes: z.string().max(300).nullable().optional(),
});

function createProjectsRouter({ pool, authenticate }) {
  const router = express.Router();
  router.use(authenticate);

  router.get('/projects', async (req, res) => {
    const [rows] = await pool.query(
      `SELECT p.*, d.name AS department_name, u.name AS manager_name,
              (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id) AS task_count,
              (SELECT COALESCE(SUM(ts.hours), 0) FROM timesheets ts WHERE ts.project_id = p.id) AS logged_hours
         FROM projects p
         LEFT JOIN departments d ON d.id = p.department_id
         LEFT JOIN users u ON u.id = p.manager_id
        WHERE p.org_id = ?
        ORDER BY p.id DESC`,
      [req.user.orgId || 1]
    );
    res.json({ success: true, items: rows });
  });

  router.post('/projects', authorize(ROLES.SUPER_ADMIN, ROLES.MANAGER, ROLES.HR_ADMIN), async (req, res) => {
    const parsed = ProjectSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, 'Invalid project', parsed.error.issues);
    const d = parsed.data;
    const [result] = await pool.query(
      `INSERT INTO projects (org_id, name, code, department_id, manager_id, budget_paise, start_date, end_date)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [req.user.orgId || 1, d.name, d.code, d.department_id || null, req.user.id, d.budget_paise, d.start_date || null, d.end_date || null]
    );
    await recordAudit(pool, req, { action: 'PROJECT_CREATED', entityType: 'project', entityId: result.insertId });
    res.status(201).json({ success: true, id: result.insertId });
  });

  router.get('/tasks', async (req, res) => {
    const projectId = req.query.project_id ? Number(req.query.project_id) : null;
    const [rows] = await pool.query(
      `SELECT t.*, p.name AS project_name, p.code AS project_code, u.name AS assignee_name
         FROM tasks t
         JOIN projects p ON p.id = t.project_id
         LEFT JOIN users u ON u.id = t.assignee_id
        WHERE p.org_id = ? AND (? IS NULL OR t.project_id = ?)
        ORDER BY FIELD(t.priority, 'URGENT', 'HIGH', 'MEDIUM', 'LOW'), t.id DESC`,
      [req.user.orgId || 1, projectId, projectId]
    );
    res.json({ success: true, items: rows });
  });

  router.post('/tasks', async (req, res) => {
    const parsed = TaskSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, 'Invalid task', parsed.error.issues);
    const d = parsed.data;
    const [result] = await pool.query(
      `INSERT INTO tasks (project_id, title, description, assignee_id, priority, status, due_date, estimated_hours)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [d.project_id, d.title, d.description || null, d.assignee_id || req.user.id, d.priority, d.status, d.due_date || null, d.estimated_hours]
    );
    res.status(201).json({ success: true, id: result.insertId });
  });

  router.patch('/tasks/:id', async (req, res) => {
    const id = Number(req.params.id);
    const { status, priority, assignee_id } = req.body ?? {};
    await pool.query(
      `UPDATE tasks
          SET status = COALESCE(?, status),
              priority = COALESCE(?, priority),
              assignee_id = COALESCE(?, assignee_id)
        WHERE id = ?`,
      [status || null, priority || null, assignee_id ?? null, id]
    );
    res.json({ success: true });
  });

  router.get('/timesheets', async (req, res) => {
    const isMgr = [ROLES.SUPER_ADMIN, ROLES.MANAGER, ROLES.FINANCE_ADMIN].includes(req.user.role);
    const [rows] = await pool.query(
      `SELECT ts.*, u.name AS employee_name, p.name AS project_name, t.title AS task_title
         FROM timesheets ts
         JOIN users u ON u.id = ts.user_id
         JOIN projects p ON p.id = ts.project_id
         LEFT JOIN tasks t ON t.id = ts.task_id
        WHERE p.org_id = ? AND (? = 1 OR ts.user_id = ?)
        ORDER BY ts.work_date DESC, ts.id DESC LIMIT 200`,
      [req.user.orgId || 1, isMgr ? 1 : 0, req.user.id]
    );
    res.json({ success: true, items: rows });
  });

  router.post('/timesheets', async (req, res) => {
    const parsed = TimesheetSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, 'Invalid timesheet', parsed.error.issues);
    const d = parsed.data;
    const [result] = await pool.query(
      `INSERT INTO timesheets (user_id, project_id, task_id, work_date, hours, billable, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [req.user.id, d.project_id, d.task_id || null, d.work_date, d.hours, d.billable ? 1 : 0, d.notes || null]
    );
    res.status(201).json({ success: true, id: result.insertId });
  });

  return router;
}

module.exports = { createProjectsRouter };
