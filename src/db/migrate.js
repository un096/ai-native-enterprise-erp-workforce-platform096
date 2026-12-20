'use strict';

const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const { buildConnectionOptions } = require('./pool');

const MIGRATIONS_DIR = path.join(__dirname, '..', '..', 'db', 'migrations');

/**
 * Applies every db/migrations/*.sql file that has not run yet, in file-name
 * order, and records it in schema_migrations. Safe to run on every deploy.
 */
async function runMigrations(dbConfig, { log = console.log } = {}) {
  const conn = await mysql.createConnection(
    buildConnectionOptions(dbConfig, { multipleStatements: true })
  );

  try {
    await conn.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename   VARCHAR(255) NOT NULL,
        applied_at TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (filename)
      )`);

    const [rows] = await conn.query('SELECT filename FROM schema_migrations');
    const applied = new Set(rows.map((r) => r.filename));

    const files = fs
      .readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort();

    const ran = [];
    for (const file of files) {
      if (applied.has(file)) continue;
      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
      log(`[migrate] applying ${file}`);
      await conn.query(sql);
      await conn.query('INSERT INTO schema_migrations (filename) VALUES (?)', [file]);
      ran.push(file);
    }

    log(ran.length ? `[migrate] applied ${ran.length} migration(s)` : '[migrate] database is up to date');
    return ran;
  } finally {
    await conn.end();
  }
}

module.exports = { runMigrations };
