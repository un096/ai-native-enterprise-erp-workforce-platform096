'use strict';

async function recordAudit(pool, req, { action, entityType, entityId = null, details = null }) {
  if (!pool) return;
  try {
    const orgId = req?.user?.orgId || 1;
    const userId = req?.user?.id || null;
    const ip = req?.ip || req?.headers?.['x-forwarded-for'] || null;
    await pool.query(
      `INSERT INTO audit_logs (org_id, user_id, action, entity_type, entity_id, details, ip_address)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        orgId,
        userId,
        action,
        entityType,
        entityId !== null && entityId !== undefined ? String(entityId) : null,
        details ? JSON.stringify(details) : null,
        ip ? String(ip).slice(0, 64) : null,
      ]
    );
  } catch {
    // Audit logging must not crash business logic if table is absent in isolated unit tests
  }
}

async function createNotification(pool, { userId, title, message, type = 'INFO', link = null }) {
  if (!pool || !userId) return;
  try {
    await pool.query(
      `INSERT INTO notifications (user_id, title, message, type, link)
       VALUES (?, ?, ?, ?, ?)`,
      [userId, title.slice(0, 160), message.slice(0, 500), type, link]
    );
  } catch {
    // Non-fatal
  }
}

module.exports = { recordAudit, createNotification };
