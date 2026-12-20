'use strict';

require('dotenv').config({ quiet: true });

const { loadConfig } = require('../src/config');
const { runMigrations } = require('../src/db/migrate');
const { describeError } = require('../src/utils/describeError');

runMigrations(loadConfig().db)
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(`[migrate] failed: ${describeError(err)}`);
    process.exit(1);
  });
