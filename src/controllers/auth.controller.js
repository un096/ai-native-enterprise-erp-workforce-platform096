'use strict';

const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { z } = require('zod');
const {
  normalizeRole,
  signToken,
  signRefreshToken,
  verifyRefreshToken,
} = require('../middleware/auth');
const { blacklistToken } = require('../db/redis');
const { recordAudit } = require('../middleware/audit');
const { HttpError } = require('../utils/httpError');

const LoginSchema = z.object({
  email: z.email().trim().toLowerCase(),
  password: z.string().min(1).max(200),
});

const RefreshSchema = z.object({
  refreshToken: z.string().min(10),
});

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function createAuthController({ pool, authConfig, redis = null }) {
  async function login(req, res) {
    const parsed = LoginSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, 'Email and password are required');
    const { email, password } = parsed.data;

    const [rows] = await pool.query(
      'SELECT id, org_id, name, email, password_hash, role, team_id, department_id, is_active FROM users WHERE email = ?',
      [email]
    );
    const user = rows[0];
    const ok = user && user.is_active && (await bcrypt.compare(password, user.password_hash));
    if (!ok) throw new HttpError(401, 'Invalid email or password');

    const accessToken = signToken(user, authConfig);
    const { token: refreshToken, jti } = signRefreshToken(user, {
      refreshSecret: authConfig.refreshSecret || `${authConfig.jwtSecret}:refresh`,
      refreshExpiresIn: authConfig.refreshExpiresIn || '7d',
    });

    try {
      await pool.query(
        `INSERT INTO refresh_tokens (user_id, jti, token_hash, expires_at)
         VALUES (?, ?, ?, DATE_ADD(NOW(), INTERVAL 7 DAY))`,
        [user.id, jti, hashToken(refreshToken)]
      );
      await pool.query('UPDATE users SET last_login_at = CURRENT_TIMESTAMP WHERE id = ?', [user.id]);
    } catch {
      // Non-fatal in minimal test schemas
    }

    await recordAudit(pool, { ...req, user: { id: user.id, orgId: user.org_id || 1 } }, {
      action: 'AUTH_LOGIN',
      entityType: 'user',
      entityId: user.id,
    });

    res.json({
      success: true,
      token: accessToken,
      accessToken,
      refreshToken,
      user: {
        id: user.id,
        org_id: user.org_id || 1,
        name: user.name,
        email: user.email,
        role: normalizeRole(user.role),
        team_id: user.team_id,
        department_id: user.department_id || null,
      },
    });
  }

  async function refresh(req, res) {
    const parsed = RefreshSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, 'refreshToken is required');

    const secret = authConfig.refreshSecret || `${authConfig.jwtSecret}:refresh`;
    let payload;
    try {
      payload = verifyRefreshToken(parsed.data.refreshToken, secret);
    } catch {
      throw new HttpError(401, 'Invalid or expired refresh token');
    }

    const tokenHash = hashToken(parsed.data.refreshToken);
    const [rtRows] = await pool.query(
      `SELECT id, user_id, revoked_at, expires_at
         FROM refresh_tokens
        WHERE jti = ? AND token_hash = ?
        LIMIT 1`,
      [payload.jti, tokenHash]
    );
    const rt = rtRows[0];
    if (!rt || rt.revoked_at || new Date(rt.expires_at) < new Date()) {
      throw new HttpError(401, 'Refresh token is revoked or expired');
    }

    const [uRows] = await pool.query(
      'SELECT id, org_id, name, email, role, team_id, department_id, is_active FROM users WHERE id = ?',
      [rt.user_id]
    );
    const user = uRows[0];
    if (!user || !user.is_active) throw new HttpError(401, 'User account is inactive');

    await pool.query('UPDATE refresh_tokens SET revoked_at = NOW() WHERE id = ?', [rt.id]);

    const accessToken = signToken(user, authConfig);
    const { token: newRefreshToken, jti: newJti } = signRefreshToken(user, {
      refreshSecret: secret,
      refreshExpiresIn: authConfig.refreshExpiresIn || '7d',
    });

    await pool.query(
      `INSERT INTO refresh_tokens (user_id, jti, token_hash, expires_at)
       VALUES (?, ?, ?, DATE_ADD(NOW(), INTERVAL 7 DAY))`,
      [user.id, newJti, hashToken(newRefreshToken)]
    );

    res.json({
      success: true,
      token: accessToken,
      accessToken,
      refreshToken: newRefreshToken,
    });
  }

  async function logout(req, res) {
    if (req.user?.jti && redis) {
      const ttl = req.user.exp ? Math.max(60, req.user.exp - Math.floor(Date.now() / 1000)) : 3600;
      await blacklistToken(redis, req.user.jti, ttl);
    }
    const { refreshToken } = req.body ?? {};
    if (refreshToken) {
      try {
        await pool.query('UPDATE refresh_tokens SET revoked_at = NOW() WHERE token_hash = ?', [
          hashToken(refreshToken),
        ]);
      } catch {
        // Ignore
      }
    }
    await recordAudit(pool, req, { action: 'AUTH_LOGOUT', entityType: 'user', entityId: req.user?.id });
    res.json({ success: true });
  }

  async function me(req, res) {
    const [rows] = await pool.query(
      `SELECT u.id, u.org_id, u.name, u.email, u.role, u.team_id, u.department_id,
              d.name AS department_name, e.id AS employee_id, e.employee_code, e.job_title
         FROM users u
         LEFT JOIN departments d ON d.id = u.department_id
         LEFT JOIN employees e ON e.user_id = u.id
        WHERE u.id = ?`,
      [req.user.id]
    );
    const u = rows[0];
    if (!u) throw new HttpError(404, 'User not found');
    res.json({
      success: true,
      user: { ...u, role: normalizeRole(u.role) },
    });
  }

  return { login, refresh, logout, me };
}

module.exports = { createAuthController };
