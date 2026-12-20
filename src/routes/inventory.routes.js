'use strict';

const express = require('express');
const { z } = require('zod');
const { authorize, ROLES } = require('../middleware/auth');
const { recordAudit } = require('../middleware/audit');
const { withTransaction } = require('../db/pool');
const { HttpError } = require('../utils/httpError');

const SkuSchema = z.object({
  sku: z.string().trim().min(2).max(64).toUpperCase(),
  name: z.string().trim().min(2).max(160),
  category: z.string().trim().min(2).max(80),
  unit: z.string().trim().default('pcs'),
  quantity_on_hand: z.number().int().nonnegative().default(0),
  reorder_level: z.number().int().nonnegative().default(10),
  unit_cost_paise: z.number().int().nonnegative().default(0),
  location: z.string().max(120).nullable().optional(),
});

const AssetSchema = z.object({
  asset_tag: z.string().trim().min(2).max(64).toUpperCase(),
  name: z.string().trim().min(2).max(160),
  category: z.enum(['LAPTOP', 'MONITOR', 'PHONE', 'FURNITURE', 'LICENSE', 'OTHER']),
  serial_number: z.string().max(120).nullable().optional(),
  purchase_cost_paise: z.number().int().nonnegative().default(0),
  assigned_to: z.number().int().positive().nullable().optional(),
});

function createInventoryRouter({ pool, authenticate }) {
  const router = express.Router();
  router.use(authenticate);

  // Inventory SKUs
  router.get('/inventory', async (req, res) => {
    const [rows] = await pool.query(
      `SELECT *, (quantity_on_hand <= reorder_level) AS is_low_stock
         FROM inventory_items
        WHERE org_id = ?
        ORDER BY is_low_stock DESC, name ASC`,
      [req.user.orgId || 1]
    );
    res.json({ success: true, items: rows });
  });

  router.post('/inventory', authorize(ROLES.SUPER_ADMIN, ROLES.FINANCE_ADMIN, ROLES.SUPPORT_AGENT), async (req, res) => {
    const parsed = SkuSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, 'Invalid SKU', parsed.error.issues);
    const d = parsed.data;
    const [result] = await pool.query(
      `INSERT INTO inventory_items (org_id, sku, name, category, unit, quantity_on_hand, reorder_level, unit_cost_paise, location)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [req.user.orgId || 1, d.sku, d.name, d.category, d.unit, d.quantity_on_hand, d.reorder_level, d.unit_cost_paise, d.location || null]
    );
    await recordAudit(pool, req, { action: 'SKU_CREATED', entityType: 'inventory_item', entityId: result.insertId });
    res.status(201).json({ success: true, id: result.insertId });
  });

  router.post('/inventory/:id/adjust', authorize(ROLES.SUPER_ADMIN, ROLES.FINANCE_ADMIN, ROLES.SUPPORT_AGENT), async (req, res) => {
    const id = Number(req.params.id);
    const changeQty = Number(req.body?.change_qty);
    const reason = ['GRN', 'ISSUE', 'ADJUSTMENT', 'RETURN'].includes(req.body?.reason) ? req.body.reason : 'ADJUSTMENT';
    if (!Number.isInteger(changeQty) || changeQty === 0) throw new HttpError(400, 'Non-zero integer change_qty required');

    await withTransaction(pool, async (conn) => {
      const [[item]] = await conn.query('SELECT * FROM inventory_items WHERE id = ? FOR UPDATE', [id]);
      if (!item) throw new HttpError(404, 'SKU not found');
      if (item.quantity_on_hand + changeQty < 0) throw new HttpError(409, 'Insufficient stock');
      await conn.query('UPDATE inventory_items SET quantity_on_hand = quantity_on_hand + ? WHERE id = ?', [changeQty, id]);
      await conn.query(
        `INSERT INTO stock_ledger (item_id, change_qty, reason, reference_type, performed_by) VALUES (?, ?, ?, 'manual', ?)`,
        [id, changeQty, reason, req.user.id]
      );
    });
    res.json({ success: true });
  });

  router.get('/inventory/ledger', async (req, res) => {
    const [rows] = await pool.query(
      `SELECT l.*, i.sku, i.name AS item_name, u.name AS performed_by_name
         FROM stock_ledger l
         JOIN inventory_items i ON i.id = l.item_id
         LEFT JOIN users u ON u.id = l.performed_by
        ORDER BY l.created_at DESC LIMIT 100`
    );
    res.json({ success: true, items: rows });
  });

  // Assets
  router.get('/assets', async (req, res) => {
    const [rows] = await pool.query(
      `SELECT a.*, u.name AS assigned_to_name, u.email AS assigned_to_email
         FROM assets a
         LEFT JOIN users u ON u.id = a.assigned_to
        WHERE a.org_id = ?
        ORDER BY FIELD(a.status, 'FLAGGED_OFFBOARD', 'ASSIGNED', 'AVAILABLE', 'MAINTENANCE', 'RETIRED'), a.id DESC`,
      [req.user.orgId || 1]
    );
    res.json({ success: true, items: rows });
  });

  router.post('/assets', authorize(ROLES.SUPER_ADMIN, ROLES.SUPPORT_AGENT, ROLES.HR_ADMIN), async (req, res) => {
    const parsed = AssetSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, 'Invalid asset', parsed.error.issues);
    const d = parsed.data;
    const status = d.assigned_to ? 'ASSIGNED' : 'AVAILABLE';
    const [result] = await pool.query(
      `INSERT INTO assets (org_id, asset_tag, name, category, serial_number, purchase_cost_paise, assigned_to, status, assigned_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        req.user.orgId || 1,
        d.asset_tag,
        d.name,
        d.category,
        d.serial_number || null,
        d.purchase_cost_paise,
        d.assigned_to || null,
        status,
        d.assigned_to ? new Date() : null,
      ]
    );
    res.status(201).json({ success: true, id: result.insertId });
  });

  router.patch('/assets/:id/assign', authorize(ROLES.SUPER_ADMIN, ROLES.SUPPORT_AGENT, ROLES.HR_ADMIN), async (req, res) => {
    const id = Number(req.params.id);
    const userId = req.body?.assigned_to ? Number(req.body.assigned_to) : null;
    const status = userId ? 'ASSIGNED' : 'AVAILABLE';
    await pool.query(
      `UPDATE assets SET assigned_to = ?, status = ?, assigned_at = ? WHERE id = ?`,
      [userId, status, userId ? new Date() : null, id]
    );
    await recordAudit(pool, req, { action: 'ASSET_ASSIGNMENT_UPDATED', entityType: 'asset', entityId: id, details: { userId, status } });
    res.json({ success: true, status });
  });

  return router;
}

module.exports = { createInventoryRouter };
