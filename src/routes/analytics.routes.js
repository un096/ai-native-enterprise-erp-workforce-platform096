'use strict';

const express = require('express');
const { authorize, ROLES } = require('../middleware/auth');
const { getJson, setJson } = require('../db/redis');
const { parsePagination, paginatedResponse } = require('../utils/pagination');

function createAnalyticsRouter({ pool, redis, authenticate }) {
  const router = express.Router();
  router.use(authenticate);

  // GET /api/analytics/kpis — Redis-cached executive KPIs (60s TTL)
  router.get('/analytics/kpis', async (req, res) => {
    const orgId = req.user.orgId || 1;
    const cacheKey = `analytics:kpis:${orgId}`;
    const cached = await getJson(redis, cacheKey);
    if (cached) {
      return res.json({ success: true, cached: true, ...cached });
    }

    const [[empStats]] = await pool.query(
      `SELECT COUNT(*) AS total_employees,
              SUM(CASE WHEN status = 'ACTIVE' THEN 1 ELSE 0 END) AS active_employees,
              SUM(CASE WHEN status = 'ONBOARDING' THEN 1 ELSE 0 END) AS onboarding_employees
         FROM employees WHERE org_id = ?`,
      [orgId]
    );
    const [[leaveStats]] = await pool.query(
      `SELECT SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending_leaves FROM leaves`
    );
    const [[payrollStats]] = await pool.query(
      `SELECT COALESCE(total_net_paise, 0) AS last_payroll_net_paise, month, year, status
         FROM payroll_runs WHERE org_id = ? ORDER BY year DESC, month DESC LIMIT 1`,
      [orgId]
    );
    const [[invStats]] = await pool.query(
      `SELECT COALESCE(SUM(total_paise), 0) AS total_invoiced_paise,
              COALESCE(SUM(paid_paise), 0) AS total_collected_paise,
              SUM(CASE WHEN status = 'OVERDUE' OR (status IN ('SENT','PARTIAL') AND due_date < CURDATE()) THEN 1 ELSE 0 END) AS overdue_invoices
         FROM invoices WHERE org_id = ? AND status <> 'VOID'`,
      [orgId]
    );
    const [[stockStats]] = await pool.query(
      `SELECT SUM(CASE WHEN quantity_on_hand <= reorder_level THEN 1 ELSE 0 END) AS low_stock_skus,
              COUNT(*) AS total_skus
         FROM inventory_items WHERE org_id = ?`,
      [orgId]
    );
    const [[ticketStats]] = await pool.query(
      `SELECT SUM(CASE WHEN status NOT IN ('RESOLVED','CLOSED') THEN 1 ELSE 0 END) AS open_tickets,
              SUM(CASE WHEN status NOT IN ('RESOLVED','CLOSED') AND sla_due_at < NOW() THEN 1 ELSE 0 END) AS sla_breached_tickets
         FROM tickets WHERE org_id = ?`,
      [orgId]
    );

    const [deptHeadcount] = await pool.query(
      `SELECT d.name, COUNT(e.id) AS headcount
         FROM departments d
         LEFT JOIN employees e ON e.department_id = d.id AND e.status <> 'OFFBOARDED'
        WHERE d.org_id = ?
        GROUP BY d.id, d.name
        ORDER BY headcount DESC`,
      [orgId]
    );

    const [monthlyRevenue] = await pool.query(
      `SELECT DATE_FORMAT(issue_date, '%Y-%m') AS month,
              COALESCE(SUM(total_paise), 0) AS billed_paise,
              COALESCE(SUM(paid_paise), 0) AS collected_paise
         FROM invoices WHERE org_id = ? AND status <> 'VOID'
        GROUP BY DATE_FORMAT(issue_date, '%Y-%m')
        ORDER BY month ASC LIMIT 6`,
      [orgId]
    );

    const payload = {
      kpis: {
        total_employees: Number(empStats?.total_employees || 0),
        active_employees: Number(empStats?.active_employees || 0),
        onboarding_employees: Number(empStats?.onboarding_employees || 0),
        pending_leaves: Number(leaveStats?.pending_leaves || 0),
        last_payroll_net_paise: Number(payrollStats?.last_payroll_net_paise || 0),
        total_invoiced_paise: Number(invStats?.total_invoiced_paise || 0),
        total_collected_paise: Number(invStats?.total_collected_paise || 0),
        overdue_invoices: Number(invStats?.overdue_invoices || 0),
        low_stock_skus: Number(stockStats?.low_stock_skus || 0),
        open_tickets: Number(ticketStats?.open_tickets || 0),
        sla_breached_tickets: Number(ticketStats?.sla_breached_tickets || 0),
      },
      charts: {
        dept_headcount: deptHeadcount,
        monthly_revenue: monthlyRevenue,
      },
    };

    await setJson(redis, cacheKey, payload, 60);
    res.json({ success: true, cached: false, ...payload });
  });

  // GET /api/audit-logs
  router.get('/audit-logs', authorize(ROLES.SUPER_ADMIN, ROLES.HR_ADMIN, ROLES.FINANCE_ADMIN), async (req, res) => {
    const { page, limit, offset } = parsePagination(req.query, { defaultLimit: 25 });
    const [[{ total }]] = await pool.query('SELECT COUNT(*) AS total FROM audit_logs WHERE org_id = ?', [
      req.user.orgId || 1,
    ]);
    const [rows] = await pool.query(
      `SELECT a.*, u.name AS actor_name, u.email AS actor_email
         FROM audit_logs a
         LEFT JOIN users u ON u.id = a.user_id
        WHERE a.org_id = ?
        ORDER BY a.created_at DESC
        LIMIT ? OFFSET ?`,
      [req.user.orgId || 1, limit, offset]
    );
    res.json({ success: true, ...paginatedResponse(rows, total, { page, limit }) });
  });

  // GET /api/notifications
  router.get('/notifications', async (req, res) => {
    const [rows] = await pool.query(
      `SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 30`,
      [req.user.id]
    );
    const unreadCount = rows.filter((r) => !r.is_read).length;
    res.json({ success: true, unread_count: unreadCount, items: rows });
  });

  router.patch('/notifications/:id/read', async (req, res) => {
    const id = Number(req.params.id);
    await pool.query('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?', [id, req.user.id]);
    res.json({ success: true });
  });

  router.post('/notifications/read-all', async (req, res) => {
    await pool.query('UPDATE notifications SET is_read = 1 WHERE user_id = ?', [req.user.id]);
    res.json({ success: true });
  });

  return router;
}

module.exports = { createAnalyticsRouter };
