'use strict';

const { randomUUID } = require('crypto');
const jwt = require('jsonwebtoken');
const { HttpError } = require('../utils/httpError');
const { isTokenBlacklisted } = require('../db/redis');

const ROLES = {
  SUPER_ADMIN: 'SUPER_ADMIN',
  HR_ADMIN: 'HR_ADMIN',
  FINANCE_ADMIN: 'FINANCE_ADMIN',
  MANAGER: 'MANAGER',
  EMPLOYEE: 'EMPLOYEE',
  SUPPORT_AGENT: 'SUPPORT_AGENT',
};

const ROLE_ALIASES = {
  admin: ROLES.SUPER_ADMIN,
  super_admin: ROLES.SUPER_ADMIN,
  hr_admin: ROLES.HR_ADMIN,
  finance_admin: ROLES.FINANCE_ADMIN,
  manager: ROLES.MANAGER,
  employee: ROLES.EMPLOYEE,
  support_agent: ROLES.SUPPORT_AGENT,
};

function normalizeRole(role) {
  if (!role) return ROLES.EMPLOYEE;
  return ROLE_ALIASES[String(role).trim().toLowerCase()] || String(role).trim().toUpperCase();
}

/**
 * Verifies "Authorization: Bearer <JWT>" and sets req.user.
 * Checks Redis token blacklist if `redis` is provided.
 */
function authenticate(jwtSecret, { redis = null } = {}) {
  return async (req, _res, next) => {
    const header = req.headers.authorization || '';
    const [scheme, token] = header.split(' ');
    if (scheme !== 'Bearer' || !token) {
      return next(new HttpError(401, 'Missing or invalid Authorization header'));
    }
    try {
      const payload = jwt.verify(token, jwtSecret);
      if (payload.jti && redis && (await isTokenBlacklisted(redis, payload.jti))) {
        return next(new HttpError(401, 'Token has been revoked'));
      }
      const normalizedRole = normalizeRole(payload.role);
      req.user = {
        id: Number(payload.sub),
        role: normalizedRole,
        rawRole: payload.role,
        orgId: payload.org_id ? Number(payload.org_id) : 1,
        teamId: payload.team_id ?? null,
        departmentId: payload.department_id ?? null,
        name: payload.name,
        jti: payload.jti || null,
        exp: payload.exp || null,
      };
      return next();
    } catch (_) {
      return next(new HttpError(401, 'Invalid or expired token'));
    }
  };
}

/** RBAC: allow only the listed roles (supports both legacy lowercase and enterprise uppercase). */
function authorize(...roles) {
  const allowed = new Set(roles.map(normalizeRole));
  return (req, _res, next) => {
    if (!req.user) {
      return next(new HttpError(403, 'You do not have permission to do this'));
    }
    const userRole = normalizeRole(req.user.role);
    if (!allowed.has(userRole)) {
      return next(new HttpError(403, 'You do not have permission to do this'));
    }
    return next();
  };
}

function signToken(user, { jwtSecret, jwtExpiresIn }) {
  return jwt.sign(
    {
      sub: String(user.id),
      role: normalizeRole(user.role),
      org_id: user.org_id ?? 1,
      team_id: user.team_id ?? null,
      department_id: user.department_id ?? null,
      name: user.name,
      jti: randomUUID(),
    },
    jwtSecret,
    { expiresIn: jwtExpiresIn || '1h' }
  );
}

function signRefreshToken(user, { refreshSecret, refreshExpiresIn }) {
  const jti = randomUUID();
  const token = jwt.sign(
    { sub: String(user.id), jti, type: 'refresh' },
    refreshSecret,
    { expiresIn: refreshExpiresIn || '7d' }
  );
  return { token, jti };
}

function verifyRefreshToken(token, refreshSecret) {
  const payload = jwt.verify(token, refreshSecret);
  if (payload.type !== 'refresh') {
    throw new Error('Invalid token type');
  }
  return payload;
}

module.exports = {
  ROLES,
  normalizeRole,
  authenticate,
  authorize,
  signToken,
  signRefreshToken,
  verifyRefreshToken,
};
