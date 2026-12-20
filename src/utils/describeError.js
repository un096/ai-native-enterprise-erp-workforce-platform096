'use strict';

/**
 * Turns low-level startup errors into one readable line with a hint.
 * Needed because on Windows "localhost" resolves to both ::1 and 127.0.0.1,
 * and a refused connection then surfaces as an AggregateError with an EMPTY message.
 */

const HINTS = {
  ECONNREFUSED: 'MySQL is not reachable. Start it (for example `docker compose up -d`) and check DB_HOST / DB_PORT in .env.',
  ENOTFOUND: 'DB_HOST cannot be resolved. Check the host name in .env.',
  ETIMEDOUT: 'Connection timed out. Check DB_HOST / DB_PORT, your internet connection and the provider IP allowlist.',
  ER_ACCESS_DENIED_ERROR: 'Wrong DB_USER or DB_PASSWORD in .env.',
  ER_BAD_DB_ERROR: 'The database in DB_NAME does not exist yet. Create it first (CREATE DATABASE erp;).',
  ER_SECURE_TRANSPORT_REQUIRED: 'The server requires TLS. Set DB_SSL=true in .env.',
  HANDSHAKE_SSL_ERROR: 'TLS handshake failed. Check DB_SSL and the CA certificate settings.',
  HANDSHAKE_NO_SSL_SUPPORT: 'This MySQL server does not support TLS. Set DB_SSL=false for a local database.',
};

function describeError(err) {
  if (!err) return 'unknown error';
  const inner = Array.isArray(err.errors) ? err.errors : [];
  const code = err.code || inner.find((e) => e && e.code)?.code;
  const message =
    err.message ||
    inner.map((e) => e && e.message).filter(Boolean).join('; ') ||
    String(err);
  const hint = code && HINTS[code] ? ` Hint: ${HINTS[code]}` : '';
  return `${code ? `[${code}] ` : ''}${message}${hint}`;
}

module.exports = { describeError };
