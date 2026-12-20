'use strict';

const express = require('express');
const { z } = require('zod');
const { authorize, ROLES } = require('../middleware/auth');
const { recordAudit } = require('../middleware/audit');
const { HttpError } = require('../utils/httpError');

const OkrSchema = z.object({
  cycle_id: z.number().int().positive().nullable().optional(),
  department_id: z.number().int().positive().nullable().optional(),
  title: z.string().trim().min(3).max(200),
  key_results: z.array(z.object({ label: z.string(), progress: z.number().min(0).max(100) })).min(1),
  progress_pct: z.number().int().min(0).max(100).default(0),
  status: z.enum(['ON_TRACK', 'AT_RISK', 'BEHIND', 'COMPLETED']).default('ON_TRACK'),
});

const ReviewCycleSchema = z.object({
  name: z.string().trim().min(3).max(120),
  start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  end_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  status: z.enum(['UPCOMING', 'ACTIVE', 'CLOSED']).default('ACTIVE'),
});

function createPerformanceRouter({ pool, authenticate }) {
  const router = express.Router();
  router.use(authenticate);

  router.get('/cycles', async (req, res) => {
    const [rows] = await pool.query('SELECT * FROM review_cycles WHERE org_id = ? ORDER BY start_date DESC', [
      req.user.orgId || 1,
    ]);
    res.json({ success: true, items: rows });
  });

  router.post('/cycles', authorize(ROLES.SUPER_ADMIN, ROLES.HR_ADMIN), async (req, res) => {
    const parsed = ReviewCycleSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, 'Invalid review cycle', parsed.error.issues);
    const d = parsed.data;
    const [result] = await pool.query(
      `INSERT INTO review_cycles (org_id, name, start_date, end_date, status) VALUES (?, ?, ?, ?, ?)`,
      [req.user.orgId || 1, d.name, d.start_date, d.end_date, d.status]
    );
    res.status(201).json({ success: true, id: result.insertId });
  });

  router.get('/okrs', async (req, res) => {
    const [rows] = await pool.query(
      `SELECT o.*, u.name AS owner_name, d.name AS department_name, c.name AS cycle_name
         FROM okrs o
         JOIN users u ON u.id = o.owner_id
         LEFT JOIN departments d ON d.id = o.department_id
         LEFT JOIN review_cycles c ON c.id = o.cycle_id
        WHERE o.org_id = ?
        ORDER BY o.id DESC`,
      [req.user.orgId || 1]
    );
    res.json({ success: true, items: rows });
  });

  router.post('/okrs', async (req, res) => {
    const parsed = OkrSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, 'Invalid OKR', parsed.error.issues);
    const d = parsed.data;
    const [result] = await pool.query(
      `INSERT INTO okrs (org_id, cycle_id, owner_id, department_id, title, key_results, progress_pct, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        req.user.orgId || 1,
        d.cycle_id || null,
        req.user.id,
        d.department_id || req.user.departmentId || null,
        d.title,
        JSON.stringify(d.key_results),
        d.progress_pct,
        d.status,
      ]
    );
    await recordAudit(pool, req, { action: 'OKR_CREATED', entityType: 'okr', entityId: result.insertId });
    res.status(201).json({ success: true, id: result.insertId });
  });

  router.patch('/okrs/:id', async (req, res) => {
    const id = Number(req.params.id);
    const { progress_pct, status, key_results } = req.body ?? {};
    await pool.query(
      `UPDATE okrs
          SET progress_pct = COALESCE(?, progress_pct),
              status = COALESCE(?, status),
              key_results = COALESCE(?, key_results)
        WHERE id = ?`,
      [progress_pct ?? null, status ?? null, key_results ? JSON.stringify(key_results) : null, id]
    );
    res.json({ success: true });
  });

  router.get('/reviews', async (req, res) => {
    const isAdminOrMgr = [ROLES.SUPER_ADMIN, ROLES.HR_ADMIN, ROLES.MANAGER].includes(req.user.role);
    const [rows] = await pool.query(
      `SELECT pr.*, c.name AS cycle_name, emp.name AS employee_name, mgr.name AS reviewer_name
         FROM performance_reviews pr
         JOIN review_cycles c ON c.id = pr.cycle_id
         JOIN users emp ON emp.id = pr.employee_id
         LEFT JOIN users mgr ON mgr.id = pr.reviewer_id
        WHERE c.org_id = ? AND (? = 1 OR pr.employee_id = ? OR pr.reviewer_id = ?)
        ORDER BY pr.id DESC`,
      [req.user.orgId || 1, isAdminOrMgr ? 1 : 0, req.user.id, req.user.id]
    );
    res.json({ success: true, items: rows });
  });

  router.patch('/reviews/:id', async (req, res) => {
    const id = Number(req.params.id);
    const { self_rating, self_comments, manager_rating, manager_comments, status } = req.body ?? {};
    const [[rev]] = await pool.query('SELECT * FROM performance_reviews WHERE id = ?', [id]);
    if (!rev) throw new HttpError(404, 'Review not found');

    if (rev.employee_id === req.user.id && self_rating !== undefined) {
      await pool.query(
        `UPDATE performance_reviews SET self_rating = ?, self_comments = ?, status = 'PENDING_MANAGER' WHERE id = ?`,
        [self_rating, self_comments || null, id]
      );
    } else if ([ROLES.SUPER_ADMIN, ROLES.HR_ADMIN, ROLES.MANAGER].includes(req.user.role)) {
      await pool.query(
        `UPDATE performance_reviews
            SET manager_rating = COALESCE(?, manager_rating),
                manager_comments = COALESCE(?, manager_comments),
                status = COALESCE(?, 'COMPLETED')
          WHERE id = ?`,
        [manager_rating ?? null, manager_comments ?? null, status ?? null, id]
      );
    } else {
      throw new HttpError(403, 'Not authorized to update this review');
    }
    res.json({ success: true });
  });

  return router;
}

module.exports = { createPerformanceRouter };
