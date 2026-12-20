'use strict';

const express = require('express');
const { z } = require('zod');
const { authorize, ROLES } = require('../middleware/auth');
const { recordAudit } = require('../middleware/audit');
const { HttpError } = require('../utils/httpError');

// Deterministic policy caps in paise (1 INR = 100 paise)
const POLICY_CAPS_PAISE = {
  TRAVEL: 1500000,    // INR 15,000
  MEALS: 300000,      // INR 3,000
  SOFTWARE: 1000000,  // INR 10,000
  EQUIPMENT: 2500000, // INR 25,000
  TRAINING: 2000000,  // INR 20,000
  OTHER: 500000,      // INR 5,000
};

const ExpenseSchema = z.object({
  category: z.enum(['TRAVEL', 'MEALS', 'SOFTWARE', 'EQUIPMENT', 'TRAINING', 'OTHER']),
  amount_paise: z.number().int().positive(),
  expense_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  merchant: z.string().trim().min(2).max(120),
  description: z.string().max(500).nullable().optional(),
  receipt_url: z.string().max(255).nullable().optional(),
});

function createExpensesRouter({ pool, authenticate }) {
  const router = express.Router();
  router.use(authenticate);

  router.get('/', async (req, res) => {
    const isApprover = [ROLES.SUPER_ADMIN, ROLES.FINANCE_ADMIN, ROLES.MANAGER].includes(req.user.role);
    const [rows] = await pool.query(
      `SELECT ex.*, u.name AS employee_name
         FROM expenses ex
         JOIN users u ON u.id = ex.user_id
        WHERE ex.org_id = ? AND (? = 1 OR ex.user_id = ?)
        ORDER BY ex.created_at DESC`,
      [req.user.orgId || 1, isApprover ? 1 : 0, req.user.id]
    );
    res.json({ success: true, items: rows, policy_caps_paise: POLICY_CAPS_PAISE });
  });

  router.post('/', async (req, res) => {
    const parsed = ExpenseSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, 'Invalid expense', parsed.error.issues);
    const d = parsed.data;
    const cap = POLICY_CAPS_PAISE[d.category] || POLICY_CAPS_PAISE.OTHER;

    const [result] = await pool.query(
      `INSERT INTO expenses
         (org_id, user_id, category, amount_paise, expense_date, merchant, description, receipt_url, policy_cap_paise)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        req.user.orgId || 1,
        req.user.id,
        d.category,
        d.amount_paise,
        d.expense_date,
        d.merchant,
        d.description || null,
        d.receipt_url || null,
        cap,
      ]
    );
    await recordAudit(pool, req, { action: 'EXPENSE_SUBMITTED', entityType: 'expense', entityId: result.insertId });
    res.status(201).json({
      success: true,
      id: result.insertId,
      within_policy_cap: d.amount_paise <= cap,
      policy_cap_paise: cap,
    });
  });

  router.patch('/:id/decision', authorize(ROLES.SUPER_ADMIN, ROLES.FINANCE_ADMIN, ROLES.MANAGER), async (req, res) => {
    const id = Number(req.params.id);
    const { decision, note } = req.body ?? {};
    const [[exp]] = await pool.query('SELECT * FROM expenses WHERE id = ?', [id]);
    if (!exp) throw new HttpError(404, 'Expense not found');
    if (exp.user_id === req.user.id && req.user.role !== ROLES.SUPER_ADMIN) {
      throw new HttpError(403, 'Cannot approve your own expense');
    }

    let nextStatus;
    if (decision === 'reject') {
      nextStatus = 'REJECTED';
    } else if (decision === 'approve') {
      if (['FINANCE_ADMIN', 'SUPER_ADMIN'].includes(req.user.role)) {
        nextStatus = 'FINANCE_APPROVED';
      } else {
        nextStatus = 'MANAGER_APPROVED';
      }
    } else {
      throw new HttpError(400, 'decision must be approve or reject');
    }

    await pool.query(
      `UPDATE expenses SET status = ?, reviewed_by = ?, review_note = ? WHERE id = ?`,
      [nextStatus, req.user.id, note || null, id]
    );
    await recordAudit(pool, req, {
      action: 'EXPENSE_DECIDED',
      entityType: 'expense',
      entityId: id,
      details: { status: nextStatus },
    });
    res.json({ success: true, status: nextStatus });
  });

  return router;
}

module.exports = { createExpensesRouter, POLICY_CAPS_PAISE };
