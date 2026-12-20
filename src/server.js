'use strict';

require('dotenv').config({ quiet: true });

const { loadConfig, assertProductionConfig } = require('./config');
const { createPool } = require('./db/pool');
const { createRedisClient } = require('./db/redis');
const { runMigrations } = require('./db/migrate');
const { createApp } = require('./app');
const { describeError } = require('./utils/describeError');
const logger = require('./utils/logger');

async function main() {
  const config = loadConfig();
  if (config.nodeEnv === 'production') assertProductionConfig(config);
  if (!config.auth.jwtSecret) {
    throw new Error('JWT_SECRET is empty in .env. Generate one with: node -e "console.log(require(\'crypto\').randomBytes(48).toString(\'hex\'))"');
  }

  if (config.runMigrationsOnStart) {
    await runMigrations(config.db);
  }

  const pool = createPool(config.db);
  const redis = createRedisClient(config.redis);
  const app = createApp({ config, pool, redis });

  const server = app.listen(config.port, '0.0.0.0', () => {
    logger.info('ERP server listening', { port: config.port, env: config.nodeEnv, redisMode: redis.isMemory ? 'memory-fallback' : 'redis' });
    if (!config.llm.apiKey) {
      logger.warn('LLM_API_KEY is not set: AI endpoints will use deterministic fallbacks');
    }
  });

  const shutdown = (signal) => {
    logger.info('Shutting down server', { signal });
    server.close(async () => {
      await pool.end().catch(() => {});
      await redis.quit().catch(() => {});
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  console.error(`[server] failed to start: ${describeError(err)}`);
  process.exit(1);
});
