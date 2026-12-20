'use strict';

const express = require('express');
const { z } = require('zod');
const { authorize, ROLES } = require('../middleware/auth');
const { recordAudit } = require('../middleware/audit');
const { withTransaction } = require('../db/pool');
const { HttpError } = require('../utils/httpError');

const ClientSchema = z.object({
  name: z.string().trim().min(2).max(160),
  industry: z.string().max(80).nullable().optional(),
  contact_name: z.string().max(120).nullable().optional(),
  email: z.string().max(191).nullable().optional(),
  phone: z.string().max(32).nullable().optional(),
  address: z.string().max(300).nullable().optional(),
  tax_id: z.string().max(64).nullable().optional(),
  stage: z.enum(['LEAD', 'PROSPECT', 'ACTIVE', 'CHURNED']).default('ACTIVE'),
});

const InvoiceSchema = z.object({
  client_id: z.number().int().positive(),
  issue_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  tax_rate_bps: z.number().int().min(0).max(5000).default(1800), // 18.00% GST
  notes: z.string().max(500).nullable().optional(),
  items: z
    .array(
      z.object({
        description: z.string().trim().min(2).max(200),
        quantity: z.number().int().positive(),
        unit_price_paise: z.number().int().nonnegative(),
      })
    )
    .min(1),
});

function createCrmRouter({ pool, authenticate }) {
  const router = express.Router();
  router.use(authenticate);

  // Clients
  router.get('/clients', async (req, res) => {
    const [rows] = await pool.query(
      `SELECT c.*,
              (SELECT COALESCE(SUM(total_paise), 0) FROM invoices i WHERE i.client_id = c.id AND i.status <> 'VOID') AS total_billed_paise,
              (SELECT COALESCE(SUM(paid_paise), 0) FROM invoices i WHERE i.client_id = c.id AND i.status <> 'VOID') AS total_paid_paise
         FROM clients c
        WHERE c.org_id = ?
        ORDER BY c.id DESC`,
      [req.user.orgId || 1]
    );
    res.json({ success: true, items: rows });
  });

  router.post('/clients', authorize(ROLES.SUPER_ADMIN, ROLES.FINANCE_ADMIN, ROLES.MANAGER), async (req, res) => {
    const parsed = ClientSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, 'Invalid client', parsed.error.issues);
    const d = parsed.data;
    const [result] = await pool.query(
      `INSERT INTO clients (org_id, name, industry, contact_name, email, phone, address, tax_id, stage)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [req.user.orgId || 1, d.name, d.industry || null, d.contact_name || null, d.email || null, d.phone || null, d.address || null, d.tax_id || null, d.stage]
    );
    await recordAudit(pool, req, { action: 'CLIENT_CREATED', entityType: 'client', entityId: result.insertId });
    res.status(201).json({ success: true, id: result.insertId });
  });

  // Quotes
  router.get('/quotes', async (req, res) => {
    const [rows] = await pool.query(
      `SELECT q.*, c.name AS client_name FROM quotes q JOIN clients c ON c.id = q.client_id WHERE q.org_id = ? ORDER BY q.id DESC`,
      [req.user.orgId || 1]
    );
    res.json({ success: true, items: rows });
  });

  // Invoices
  router.get('/invoices', async (req, res) => {
    const [rows] = await pool.query(
      `SELECT i.*, c.name AS client_name, c.email AS client_email,
              GREATEST(0, DATEDIFF(CURDATE(), i.due_date)) AS days_overdue
         FROM invoices i
         JOIN clients c ON c.id = i.client_id
        WHERE i.org_id = ?
        ORDER BY i.due_date DESC, i.id DESC`,
      [req.user.orgId || 1]
    );
    res.json({ success: true, items: rows });
  });

  router.get('/invoices/aging', async (req, res) => {
    const [[aging]] = await pool.query(
      `SELECT
         COALESCE(SUM(CASE WHEN status IN ('SENT','PARTIAL','OVERDUE') AND DATEDIFF(CURDATE(), due_date) <= 0 THEN total_paise - paid_paise ELSE 0 END), 0) AS current_paise,
         COALESCE(SUM(CASE WHEN status IN ('SENT','PARTIAL','OVERDUE') AND DATEDIFF(CURDATE(), due_date) BETWEEN 1 AND 30 THEN total_paise - paid_paise ELSE 0 END), 0) AS days_1_30_paise,
         COALESCE(SUM(CASE WHEN status IN ('SENT','PARTIAL','OVERDUE') AND DATEDIFF(CURDATE(), due_date) BETWEEN 31 AND 60 THEN total_paise - paid_paise ELSE 0 END), 0) AS days_31_60_paise,
         COALESCE(SUM(CASE WHEN status IN ('SENT','PARTIAL','OVERDUE') AND DATEDIFF(CURDATE(), due_date) > 60 THEN total_paise - paid_paise ELSE 0 END), 0) AS days_60_plus_paise
       FROM invoices WHERE org_id = ?`,
      [req.user.orgId || 1]
    );
    res.json({ success: true, aging });
  });

  router.post('/invoices', authorize(ROLES.SUPER_ADMIN, ROLES.FINANCE_ADMIN), async (req, res) => {
    const parsed = InvoiceSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, 'Invalid invoice', parsed.error.issues);
    const d = parsed.data;

    const subtotal = d.items.reduce((sum, it) => sum + it.quantity * it.unit_price_paise, 0);
    const taxPaise = Math.floor((subtotal * d.tax_rate_bps) / 10000);
    const totalPaise = subtotal + taxPaise;
    const invNumber = `INV-${Date.now().toString().slice(-6)}`;

    const invId = await withTransaction(pool, async (conn) => {
      const [resInv] = await conn.query(
        `INSERT INTO invoices
           (org_id, client_id, invoice_number, issue_date, due_date, subtotal_paise, tax_rate_bps, tax_paise, total_paise, status, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'SENT', ?)`,
        [req.user.orgId || 1, d.client_id, invNumber, d.issue_date, d.due_date, subtotal, d.tax_rate_bps, taxPaise, totalPaise, d.notes || null]
      );
      for (const it of d.items) {
        await conn.query(
          `INSERT INTO invoice_items (invoice_id, description, quantity, unit_price_paise, line_total_paise)
           VALUES (?, ?, ?, ?, ?)`,
          [resInv.insertId, it.description, it.quantity, it.unit_price_paise, it.quantity * it.unit_price_paise]
        );
      }
      return resInv.insertId;
    });

    await recordAudit(pool, req, { action: 'INVOICE_CREATED', entityType: 'invoice', entityId: invId, details: { invNumber, totalPaise } });
    res.status(201).json({ success: true, id: invId, invoice_number: invNumber, total_paise: totalPaise });
  });

  router.post('/invoices/:id/payments', authorize(ROLES.SUPER_ADMIN, ROLES.FINANCE_ADMIN), async (req, res) => {
    const id = Number(req.params.id);
    const amountPaise = Number(req.body?.amount_paise);
    const method = ['BANK_TRANSFER', 'CARD', 'UPI', 'CHEQUE'].includes(req.body?.method) ? req.body.method : 'BANK_TRANSFER';
    const paymentDate = req.body?.payment_date || new Date().toISOString().slice(0, 10);
    if (!Number.isInteger(amountPaise) || amountPaise <= 0) throw new HttpError(400, 'Positive integer amount_paise required');

    const out = await withTransaction(pool, async (conn) => {
      const [[inv]] = await conn.query('SELECT * FROM invoices WHERE id = ? FOR UPDATE', [id]);
      if (!inv) throw new HttpError(404, 'Invoice not found');
      const newPaid = Number(inv.paid_paise) + amountPaise;
      const newStatus = newPaid >= Number(inv.total_paise) ? 'PAID' : 'PARTIAL';

      await conn.query(
        `INSERT INTO invoice_payments (invoice_id, amount_paise, payment_date, method, reference, recorded_by)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [id, amountPaise, paymentDate, method, req.body?.reference || null, req.user.id]
      );
      await conn.query(`UPDATE invoices SET paid_paise = ?, status = ? WHERE id = ?`, [newPaid, newStatus, id]);
      return { newPaid, newStatus };
    });

    await recordAudit(pool, req, { action: 'INVOICE_PAYMENT_RECORDED', entityType: 'invoice', entityId: id, details: out });
    res.status(201).json({ success: true, ...out });
  });

  return router;
}

module.exports = { createCrmRouter };
