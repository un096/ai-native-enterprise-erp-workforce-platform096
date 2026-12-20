'use strict';

const express = require('express');
const { z } = require('zod');
const { authorize, ROLES } = require('../middleware/auth');
const { recordAudit } = require('../middleware/audit');
const { withTransaction } = require('../db/pool');
const { HttpError } = require('../utils/httpError');

const VendorSchema = z.object({
  name: z.string().trim().min(2).max(160),
  code: z.string().trim().min(2).max(40).toUpperCase(),
  contact_name: z.string().max(120).nullable().optional(),
  email: z.string().max(191).nullable().optional(),
  phone: z.string().max(32).nullable().optional(),
  category: z.string().max(80).nullable().optional(),
  tax_id: z.string().max(64).nullable().optional(),
  payment_terms: z.string().max(64).default('Net 30'),
});

const PoSchema = z.object({
  vendor_id: z.number().int().positive(),
  expected_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  notes: z.string().max(500).nullable().optional(),
  items: z
    .array(
      z.object({
        sku_id: z.number().int().positive().nullable().optional(),
        description: z.string().trim().min(2).max(200),
        quantity: z.number().int().positive(),
        unit_price_paise: z.number().int().nonnegative(),
      })
    )
    .min(1),
});

const VALID_PO_TRANSITIONS = {
  DRAFT: ['APPROVED', 'CANCELLED'],
  APPROVED: ['ORDERED', 'CANCELLED'],
  ORDERED: ['RECEIVED', 'CANCELLED'],
  RECEIVED: [],
  CANCELLED: [],
};

function createProcurementRouter({ pool, authenticate }) {
  const router = express.Router();
  router.use(authenticate);

  // Vendors
  router.get('/vendors', async (req, res) => {
    const [rows] = await pool.query('SELECT * FROM vendors WHERE org_id = ? ORDER BY name ASC', [
      req.user.orgId || 1,
    ]);
    res.json({ success: true, items: rows });
  });

  router.post('/vendors', authorize(ROLES.SUPER_ADMIN, ROLES.FINANCE_ADMIN), async (req, res) => {
    const parsed = VendorSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, 'Invalid vendor', parsed.error.issues);
    const d = parsed.data;
    const [result] = await pool.query(
      `INSERT INTO vendors (org_id, name, code, contact_name, email, phone, category, tax_id, payment_terms)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [req.user.orgId || 1, d.name, d.code, d.contact_name || null, d.email || null, d.phone || null, d.category || null, d.tax_id || null, d.payment_terms]
    );
    await recordAudit(pool, req, { action: 'VENDOR_CREATED', entityType: 'vendor', entityId: result.insertId });
    res.status(201).json({ success: true, id: result.insertId });
  });

  // Purchase Orders
  router.get('/purchase-orders', async (req, res) => {
    const [rows] = await pool.query(
      `SELECT po.*, v.name AS vendor_name, u.name AS created_by_name
         FROM purchase_orders po
         JOIN vendors v ON v.id = po.vendor_id
         LEFT JOIN users u ON u.id = po.created_by
        WHERE po.org_id = ?
        ORDER BY po.id DESC`,
      [req.user.orgId || 1]
    );
    res.json({ success: true, items: rows });
  });

  router.get('/purchase-orders/:id', async (req, res) => {
    const id = Number(req.params.id);
    const [[po]] = await pool.query(
      `SELECT po.*, v.name AS vendor_name FROM purchase_orders po JOIN vendors v ON v.id = po.vendor_id WHERE po.id = ?`,
      [id]
    );
    if (!po) throw new HttpError(404, 'Purchase order not found');
    const [items] = await pool.query(
      `SELECT poi.*, i.sku, i.name AS sku_name FROM purchase_order_items poi LEFT JOIN inventory_items i ON i.id = poi.sku_id WHERE poi.po_id = ?`,
      [id]
    );
    res.json({ success: true, purchase_order: po, items });
  });

  router.post('/purchase-orders', authorize(ROLES.SUPER_ADMIN, ROLES.FINANCE_ADMIN, ROLES.MANAGER), async (req, res) => {
    const parsed = PoSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, 'Invalid PO payload', parsed.error.issues);
    const d = parsed.data;
    const totalPaise = d.items.reduce((sum, it) => sum + it.quantity * it.unit_price_paise, 0);
    const poNumber = `PO-${Date.now().toString().slice(-6)}`;

    const poId = await withTransaction(pool, async (conn) => {
      const [resPo] = await conn.query(
        `INSERT INTO purchase_orders (org_id, po_number, vendor_id, status, total_paise, expected_date, notes, created_by)
         VALUES (?, ?, ?, 'DRAFT', ?, ?, ?, ?)`,
        [req.user.orgId || 1, poNumber, d.vendor_id, totalPaise, d.expected_date || null, d.notes || null, req.user.id]
      );
      for (const it of d.items) {
        await conn.query(
          `INSERT INTO purchase_order_items (po_id, sku_id, description, quantity, unit_price_paise)
           VALUES (?, ?, ?, ?, ?)`,
          [resPo.insertId, it.sku_id || null, it.description, it.quantity, it.unit_price_paise]
        );
      }
      return resPo.insertId;
    });

    await recordAudit(pool, req, { action: 'PO_CREATED', entityType: 'purchase_order', entityId: poId, details: { poNumber, totalPaise } });
    res.status(201).json({ success: true, id: poId, po_number: poNumber, total_paise: totalPaise });
  });

  // PATCH /api/purchase-orders/:id/status — GRN on RECEIVED syncs into inventory_items + stock_ledger
  router.patch('/purchase-orders/:id/status', authorize(ROLES.SUPER_ADMIN, ROLES.FINANCE_ADMIN), async (req, res) => {
    const id = Number(req.params.id);
    const nextStatus = String(req.body?.status || '').toUpperCase();

    const result = await withTransaction(pool, async (conn) => {
      const [[po]] = await conn.query('SELECT * FROM purchase_orders WHERE id = ? FOR UPDATE', [id]);
      if (!po) throw new HttpError(404, 'Purchase order not found');

      const allowed = VALID_PO_TRANSITIONS[po.status] || [];
      if (!allowed.includes(nextStatus)) {
        throw new HttpError(409, `Invalid PO transition from ${po.status} to ${nextStatus}`);
      }

      const approvedBy = nextStatus === 'APPROVED' ? req.user.id : po.approved_by;
      const receivedAt = nextStatus === 'RECEIVED' ? new Date() : po.received_at;

      await conn.query(
        `UPDATE purchase_orders SET status = ?, approved_by = ?, received_at = ? WHERE id = ?`,
        [nextStatus, approvedBy, receivedAt, id]
      );

      let grnItemsUpdated = 0;
      if (nextStatus === 'RECEIVED') {
        const [poItems] = await conn.query('SELECT * FROM purchase_order_items WHERE po_id = ?', [id]);
        for (const item of poItems) {
          await conn.query('UPDATE purchase_order_items SET received_qty = quantity WHERE id = ?', [item.id]);
          if (item.sku_id) {
            await conn.query(
              `UPDATE inventory_items SET quantity_on_hand = quantity_on_hand + ? WHERE id = ?`,
              [item.quantity, item.sku_id]
            );
            await conn.query(
              `INSERT INTO stock_ledger (item_id, change_qty, reason, reference_type, reference_id, performed_by)
               VALUES (?, ?, 'GRN', 'purchase_order', ?, ?)`,
              [item.sku_id, item.quantity, id, req.user.id]
            );
            grnItemsUpdated += 1;
          }
        }
      }

      return { prev: po.status, next: nextStatus, grnItemsUpdated };
    });

    await recordAudit(pool, req, {
      action: 'PO_STATUS_UPDATED',
      entityType: 'purchase_order',
      entityId: id,
      details: result,
    });
    res.json({ success: true, status: result.next, grn_items_synced: result.grnItemsUpdated });
  });

  return router;
}

module.exports = { createProcurementRouter, VALID_PO_TRANSITIONS };
