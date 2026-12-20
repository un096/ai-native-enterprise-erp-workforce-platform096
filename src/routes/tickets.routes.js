'use strict';

const express = require('express');
const { z } = require('zod');
const { authorize, ROLES } = require('../middleware/auth');
const { recordAudit, createNotification } = require('../middleware/audit');
const { HttpError } = require('../utils/httpError');

const SLA_HOURS = { CRITICAL: 4, HIGH: 12, MEDIUM: 24, LOW: 72 };

const TicketSchema = z.object({
  category: z.enum(['IT', 'HR', 'FINANCE', 'FACILITIES', 'OTHER']).default('IT'),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).default('MEDIUM'),
  subject: z.string().trim().min(3).max(200),
  description: z.string().trim().min(5),
});

function createTicketsRouter({ pool, authenticate }) {
  const router = express.Router();
  router.use(authenticate);

  router.get('/', async (req, res) => {
    const isAgent = [ROLES.SUPER_ADMIN, ROLES.SUPPORT_AGENT, ROLES.HR_ADMIN, ROLES.FINANCE_ADMIN].includes(req.user.role);
    const [rows] = await pool.query(
      `SELECT t.*, req_u.name AS requester_name, ass_u.name AS assignee_name,
              (t.status NOT IN ('RESOLVED','CLOSED') AND t.sla_due_at < NOW()) AS sla_breached
         FROM tickets t
         JOIN users req_u ON req_u.id = t.requester_id
         LEFT JOIN users ass_u ON ass_u.id = t.assignee_id
        WHERE t.org_id = ? AND (? = 1 OR t.requester_id = ?)
        ORDER BY FIELD(t.priority, 'CRITICAL','HIGH','MEDIUM','LOW'), t.created_at DESC`,
      [req.user.orgId || 1, isAgent ? 1 : 0, req.user.id]
    );
    res.json({ success: true, items: rows });
  });

  router.get('/:id', async (req, res) => {
    const id = Number(req.params.id);
    const [[ticket]] = await pool.query(
      `SELECT t.*, req_u.name AS requester_name, ass_u.name AS assignee_name
         FROM tickets t
         JOIN users req_u ON req_u.id = t.requester_id
         LEFT JOIN users ass_u ON ass_u.id = t.assignee_id
        WHERE t.id = ?`,
      [id]
    );
    if (!ticket) throw new HttpError(404, 'Ticket not found');
    const [comments] = await pool.query(
      `SELECT tc.*, u.name AS author_name, u.role AS author_role
         FROM ticket_comments tc
         JOIN users u ON u.id = tc.author_id
        WHERE tc.ticket_id = ?
        ORDER BY tc.created_at ASC`,
      [id]
    );
    res.json({ success: true, ticket, comments });
  });

  router.post('/', async (req, res) => {
    const parsed = TicketSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, 'Invalid ticket', parsed.error.issues);
    const d = parsed.data;
    const hours = SLA_HOURS[d.priority] || 24;
    const ticketNumber = `TKT-${Date.now().toString().slice(-6)}`;

    // Auto-route to a support agent if available
    const [[agent]] = await pool.query(
      `SELECT id FROM users WHERE org_id = ? AND role = 'SUPPORT_AGENT' AND is_active = 1 LIMIT 1`,
      [req.user.orgId || 1]
    );

    const [result] = await pool.query(
      `INSERT INTO tickets (org_id, ticket_number, requester_id, assignee_id, category, priority, subject, description, sla_due_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, DATE_ADD(NOW(), INTERVAL ? HOUR))`,
      [req.user.orgId || 1, ticketNumber, req.user.id, agent?.id || null, d.category, d.priority, d.subject, d.description, hours]
    );

    if (agent?.id) {
      await createNotification(pool, {
        userId: agent.id,
        title: `New ${d.priority} Ticket ${ticketNumber}`,
        message: d.subject,
        type: d.priority === 'CRITICAL' ? 'ALERT' : 'INFO',
        link: '/tickets',
      });
    }

    await recordAudit(pool, req, { action: 'TICKET_CREATED', entityType: 'ticket', entityId: result.insertId, details: { ticketNumber, priority: d.priority } });
    res.status(201).json({ success: true, id: result.insertId, ticket_number: ticketNumber });
  });

  router.patch('/:id', authorize(ROLES.SUPER_ADMIN, ROLES.SUPPORT_AGENT, ROLES.HR_ADMIN, ROLES.FINANCE_ADMIN), async (req, res) => {
    const id = Number(req.params.id);
    const { status, priority, assignee_id } = req.body ?? {};
    const resolvedAt = ['RESOLVED', 'CLOSED'].includes(status) ? new Date() : null;
    await pool.query(
      `UPDATE tickets
          SET status = COALESCE(?, status),
              priority = COALESCE(?, priority),
              assignee_id = COALESCE(?, assignee_id),
              resolved_at = COALESCE(?, resolved_at)
        WHERE id = ?`,
      [status || null, priority || null, assignee_id ?? null, resolvedAt, id]
    );
    res.json({ success: true });
  });

  router.post('/:id/comments', async (req, res) => {
    const id = Number(req.params.id);
    const body = String(req.body?.body || '').trim();
    if (!body) throw new HttpError(400, 'Comment body is required');
    const [result] = await pool.query(
      `INSERT INTO ticket_comments (ticket_id, author_id, body, is_internal) VALUES (?, ?, ?, ?)`,
      [id, req.user.id, body, req.body?.is_internal ? 1 : 0]
    );
    res.status(201).json({ success: true, id: result.insertId });
  });

  return router;
}

module.exports = { createTicketsRouter };
