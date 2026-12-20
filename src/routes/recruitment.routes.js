'use strict';

const express = require('express');
const bcrypt = require('bcryptjs');
const { z } = require('zod');
const { authorize, ROLES } = require('../middleware/auth');
const { recordAudit } = require('../middleware/audit');
const { withTransaction } = require('../db/pool');
const { HttpError } = require('../utils/httpError');

const RequisitionSchema = z.object({
  department_id: z.number().int().positive().nullable().optional(),
  title: z.string().trim().min(2).max(160),
  description: z.string().trim().min(5),
  requirements: z.string().nullable().optional(),
  headcount: z.number().int().positive().default(1),
  location: z.string().trim().default('Remote'),
  employment_type: z.enum(['FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERN']).default('FULL_TIME'),
  salary_min_paise: z.number().int().nonnegative().default(0),
  salary_max_paise: z.number().int().nonnegative().default(0),
});

const CandidateSchema = z.object({
  requisition_id: z.number().int().positive(),
  name: z.string().trim().min(2).max(120),
  email: z.email().trim().toLowerCase(),
  phone: z.string().max(32).nullable().optional(),
  resume_text: z.string().nullable().optional(),
});

const InterviewSchema = z.object({
  candidate_id: z.number().int().positive(),
  interviewer_id: z.number().int().positive().nullable().optional(),
  scheduled_at: z.string().min(10),
  mode: z.enum(['VIDEO', 'ONSITE', 'PHONE']).default('VIDEO'),
});

function createRecruitmentRouter({ pool, authenticate }) {
  const router = express.Router();
  router.use(authenticate);

  // Requisitions
  router.get('/requisitions', async (req, res) => {
    const [rows] = await pool.query(
      `SELECT r.*, d.name AS department_name,
              (SELECT COUNT(*) FROM candidates c WHERE c.requisition_id = r.id) AS candidate_count
         FROM job_requisitions r
         LEFT JOIN departments d ON d.id = r.department_id
        WHERE r.org_id = ?
        ORDER BY r.id DESC`,
      [req.user.orgId || 1]
    );
    res.json({ success: true, items: rows });
  });

  router.post('/requisitions', authorize(ROLES.SUPER_ADMIN, ROLES.HR_ADMIN, ROLES.MANAGER), async (req, res) => {
    const parsed = RequisitionSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, 'Invalid requisition', parsed.error.issues);
    const d = parsed.data;
    const [result] = await pool.query(
      `INSERT INTO job_requisitions
         (org_id, department_id, title, description, requirements, headcount, location, employment_type, salary_min_paise, salary_max_paise, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        req.user.orgId || 1,
        d.department_id || null,
        d.title,
        d.description,
        d.requirements || null,
        d.headcount,
        d.location,
        d.employment_type,
        d.salary_min_paise,
        d.salary_max_paise,
        req.user.id,
      ]
    );
    await recordAudit(pool, req, { action: 'REQUISITION_CREATED', entityType: 'job_requisition', entityId: result.insertId });
    res.status(201).json({ success: true, id: result.insertId });
  });

  // Candidates
  router.get('/candidates', async (req, res) => {
    const reqId = req.query.requisition_id ? Number(req.query.requisition_id) : null;
    const [rows] = await pool.query(
      `SELECT c.*, r.title AS requisition_title, r.department_id
         FROM candidates c
         JOIN job_requisitions r ON r.id = c.requisition_id
        WHERE r.org_id = ? AND (? IS NULL OR c.requisition_id = ?)
        ORDER BY c.id DESC`,
      [req.user.orgId || 1, reqId, reqId]
    );
    res.json({ success: true, items: rows });
  });

  router.post('/candidates', authorize(ROLES.SUPER_ADMIN, ROLES.HR_ADMIN, ROLES.MANAGER), async (req, res) => {
    const parsed = CandidateSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, 'Invalid candidate', parsed.error.issues);
    const d = parsed.data;
    const [result] = await pool.query(
      `INSERT INTO candidates (requisition_id, name, email, phone, resume_text) VALUES (?, ?, ?, ?, ?)`,
      [d.requisition_id, d.name, d.email, d.phone || null, d.resume_text || null]
    );
    res.status(201).json({ success: true, id: result.insertId });
  });

  router.patch('/candidates/:id/stage', authorize(ROLES.SUPER_ADMIN, ROLES.HR_ADMIN, ROLES.MANAGER), async (req, res) => {
    const id = Number(req.params.id);
    const StageSchema = z.object({
      stage: z.enum(['APPLIED', 'SCREENING', 'INTERVIEW', 'OFFER', 'HIRED', 'REJECTED']),
      score: z.number().int().min(0).max(100).optional(),
    });
    const parsed = StageSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, 'Invalid stage', parsed.error.issues);

    await pool.query(
      `UPDATE candidates SET stage = ?, score = COALESCE(?, score) WHERE id = ?`,
      [parsed.data.stage, parsed.data.score ?? null, id]
    );
    await recordAudit(pool, req, { action: 'CANDIDATE_STAGE_UPDATED', entityType: 'candidate', entityId: id, details: parsed.data });
    res.json({ success: true });
  });

  // POST /api/recruitment/candidates/:id/convert — Convert candidate to employee
  router.post('/candidates/:id/convert', authorize(ROLES.SUPER_ADMIN, ROLES.HR_ADMIN), async (req, res) => {
    const id = Number(req.params.id);
    const joinDate = req.body?.join_date || new Date().toISOString().slice(0, 10);

    const out = await withTransaction(pool, async (conn) => {
      const [[cand]] = await conn.query(
        `SELECT c.*, r.title AS job_title, r.department_id, r.employment_type, r.salary_min_paise, r.org_id
           FROM candidates c
           JOIN job_requisitions r ON r.id = c.requisition_id
          WHERE c.id = ? FOR UPDATE`,
        [id]
      );
      if (!cand) throw new HttpError(404, 'Candidate not found');
      if (cand.converted_employee_id) throw new HttpError(409, 'Candidate already converted to employee');

      const hash = await bcrypt.hash('Demo@12345', 10);
      const [uRes] = await conn.query(
        `INSERT INTO users (org_id, name, email, password_hash, role, department_id)
         VALUES (?, ?, ?, ?, 'EMPLOYEE', ?)`,
        [cand.org_id, cand.name, cand.email, hash, cand.department_id || null]
      );
      const code = `EMP-${String(uRes.insertId).padStart(4, '0')}`;
      const [eRes] = await conn.query(
        `INSERT INTO employees
           (user_id, org_id, department_id, employee_code, job_title, employment_type, status, join_date, phone)
         VALUES (?, ?, ?, ?, ?, ?, 'ONBOARDING', ?, ?)`,
        [uRes.insertId, cand.org_id, cand.department_id || null, code, cand.job_title, cand.employment_type, joinDate, cand.phone || null]
      );
      const basePaise = cand.salary_min_paise || 6000000;
      await conn.query(
        `INSERT INTO salary_structures (employee_id, base_paise, hra_paise, allowances_paise, pf_deduction_paise, tax_deduction_paise, effective_from)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [eRes.insertId, basePaise, Math.round(basePaise * 0.3), Math.round(basePaise * 0.1), Math.round(basePaise * 0.12), Math.round(basePaise * 0.1), joinDate]
      );
      await conn.query(`UPDATE candidates SET stage = 'HIRED', converted_employee_id = ? WHERE id = ?`, [eRes.insertId, id]);
      return { employeeId: eRes.insertId, employeeCode: code };
    });

    await recordAudit(pool, req, { action: 'CANDIDATE_CONVERTED', entityType: 'candidate', entityId: id, details: out });
    res.status(201).json({ success: true, ...out });
  });

  // Interviews
  router.get('/interviews', async (req, res) => {
    const [rows] = await pool.query(
      `SELECT i.*, c.name AS candidate_name, u.name AS interviewer_name
         FROM interviews i
         JOIN candidates c ON c.id = i.candidate_id
         LEFT JOIN users u ON u.id = i.interviewer_id
        ORDER BY i.scheduled_at DESC`
    );
    res.json({ success: true, items: rows });
  });

  router.post('/interviews', authorize(ROLES.SUPER_ADMIN, ROLES.HR_ADMIN, ROLES.MANAGER), async (req, res) => {
    const parsed = InterviewSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, 'Invalid interview', parsed.error.issues);
    const d = parsed.data;
    const [result] = await pool.query(
      `INSERT INTO interviews (candidate_id, interviewer_id, scheduled_at, mode) VALUES (?, ?, ?, ?)`,
      [d.candidate_id, d.interviewer_id || req.user.id, d.scheduled_at, d.mode]
    );
    res.status(201).json({ success: true, id: result.insertId });
  });

  return router;
}

module.exports = { createRecruitmentRouter };
