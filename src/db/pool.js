'use strict';

const fs = require('fs');
const mysql = require('mysql2/promise');

/**
 * TLS options for managed MySQL free tiers.
 * - TiDB Cloud: DB_SSL=true is enough (its certificate chains to a public CA).
 * - Aiven:      DB_SSL=true plus the project CA certificate, given as
 *               DB_SSL_CA_PATH (e.g. a Render secret file at /etc/secrets/ca.pem),
 *               DB_SSL_CA_BASE64, or DB_SSL_CA (PEM text; "\n" escapes allowed).
 */
function buildSslOptions(sslConfig) {
  if (!sslConfig || !sslConfig.enabled) return undefined;

  const ssl = {
    rejectUnauthorized: sslConfig.rejectUnauthorized !== false,
    minVersion: 'TLSv1.2',
  };

  if (sslConfig.caPath) {
    ssl.ca = fs.readFileSync(sslConfig.caPath, 'utf8');
  } else if (sslConfig.caBase64) {
    ssl.ca = Buffer.from(sslConfig.caBase64, 'base64').toString('utf8');
  } else if (sslConfig.ca) {
    ssl.ca = sslConfig.ca.replace(/\\n/g, '\n');
  }

  return ssl;
}

function buildConnectionOptions(dbConfig, extra = {}) {
  const common = {
    ssl: buildSslOptions(dbConfig.ssl),
    timezone: 'Z',
    // Return DATE columns as 'YYYY-MM-DD' strings so dates never shift with server time zones.
    dateStrings: ['DATE'],
    decimalNumbers: true,
    connectTimeout: 10000,
    ...extra,
  };

  if (dbConfig.url) {
    return { uri: dbConfig.url, ...common };
  }

  return {
    host: dbConfig.host,
    port: dbConfig.port,
    user: dbConfig.user,
    password: dbConfig.password,
    database: dbConfig.database,
    ...common,
  };
}

function createPool(dbConfig) {
  return mysql.createPool(
    buildConnectionOptions(dbConfig, {
      waitForConnections: true,
      connectionLimit: dbConfig.poolSize,
      queueLimit: 0,
      enableKeepAlive: true,
      keepAliveInitialDelay: 10000,
    })
  );
}

/** Runs `work(conn)` inside a transaction and always releases the connection. */
async function withTransaction(pool, work) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await work(conn);
    await conn.commit();
    return result;
  } catch (err) {
    try {
      await conn.rollback();
    } catch (_) {
      /* ignore rollback errors; the original error matters more */
    }
    throw err;
  } finally {
    conn.release();
  }
}

module.exports = { createPool, buildSslOptions, buildConnectionOptions, withTransaction };
