'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { buildSslOptions, buildConnectionOptions } = require('../src/db/pool');
const { loadConfig } = require('../src/config');

const PEM = '-----BEGIN CERTIFICATE-----\nABC\n-----END CERTIFICATE-----';

describe('MySQL SSL configuration', () => {
  test('no SSL unless DB_SSL is true', () => {
    expect(buildSslOptions(loadConfig({}).db.ssl)).toBeUndefined();
  });

  test('TiDB style: DB_SSL=true verifies against public CAs', () => {
    const ssl = buildSslOptions(loadConfig({ DB_SSL: 'true' }).db.ssl);
    expect(ssl).toEqual({ rejectUnauthorized: true, minVersion: 'TLSv1.2' });
  });

  test('Aiven style: CA from a file path (e.g. a Render secret file)', () => {
    const file = path.join(os.tmpdir(), `ca-${process.pid}.pem`);
    fs.writeFileSync(file, PEM);
    const ssl = buildSslOptions(loadConfig({ DB_SSL: 'true', DB_SSL_CA_PATH: file }).db.ssl);
    expect(ssl.ca).toBe(PEM);
    fs.unlinkSync(file);
  });

  test('CA from base64 or from PEM text with escaped newlines', () => {
    const fromB64 = buildSslOptions(
      loadConfig({ DB_SSL: 'true', DB_SSL_CA_BASE64: Buffer.from(PEM).toString('base64') }).db.ssl
    );
    expect(fromB64.ca).toBe(PEM);

    const fromText = buildSslOptions(loadConfig({ DB_SSL: 'true', DB_SSL_CA: PEM.replace(/\n/g, '\\n') }).db.ssl);
    expect(fromText.ca).toBe(PEM);
  });

  test('DATABASE_URL takes precedence over discrete settings', () => {
    const options = buildConnectionOptions(loadConfig({ DATABASE_URL: 'mysql://u:p@h:4000/erp', DB_SSL: 'true' }).db);
    expect(options.uri).toBe('mysql://u:p@h:4000/erp');
    expect(options.ssl.rejectUnauthorized).toBe(true);
    expect(options.dateStrings).toEqual(['DATE']);
  });
});
