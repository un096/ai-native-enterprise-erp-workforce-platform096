'use strict';

/**
 * Central configuration. Everything comes from environment variables so the
 * same image runs locally, in CI and on Render without code changes.
 */

function num(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function bool(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).trim().toLowerCase());
}

function loadConfig(env = process.env) {
  return {
    nodeEnv: env.NODE_ENV || 'development',
    port: num(env.PORT, 3000),
    corsOrigin: env.CORS_ORIGIN || '*',
    appTimezone: env.APP_TIMEZONE || 'Asia/Kolkata',
    runMigrationsOnStart: bool(env.RUN_MIGRATIONS_ON_START, false),

    auth: {
      jwtSecret: env.JWT_SECRET || '',
      jwtExpiresIn: env.JWT_EXPIRES_IN || '1h',
      refreshSecret: env.JWT_REFRESH_SECRET || (env.JWT_SECRET ? `${env.JWT_SECRET}:refresh` : ''),
      refreshExpiresIn: env.JWT_REFRESH_EXPIRES_IN || '7d',
    },

    redis: {
      url: env.REDIS_URL || '',
      host: env.REDIS_HOST || '',
      port: num(env.REDIS_PORT, 6379),
      password: env.REDIS_PASSWORD || '',
      tls: bool(env.REDIS_TLS, false),
    },

    db: {
      url: env.DATABASE_URL || '',
      host: env.DB_HOST || 'localhost',
      port: num(env.DB_PORT, 3306),
      user: env.DB_USER || 'root',
      password: env.DB_PASSWORD || '',
      database: env.DB_NAME || 'erp',
      poolSize: num(env.DB_POOL_SIZE, 5),
      ssl: {
        enabled: bool(env.DB_SSL, false),
        rejectUnauthorized: bool(env.DB_SSL_REJECT_UNAUTHORIZED, true),
        ca: env.DB_SSL_CA || '',
        caBase64: env.DB_SSL_CA_BASE64 || '',
        caPath: env.DB_SSL_CA_PATH || '',
      },
    },

    llm: {
      provider: env.LLM_PROVIDER || 'openai-compatible',
      baseUrl: (env.LLM_BASE_URL || '').replace(/\/+$/, ''),
      apiKey: env.LLM_API_KEY || '',
      model: env.LLM_MODEL || '',
      timeoutMs: num(env.LLM_TIMEOUT_MS, 8000),
      maxTokens: num(env.LLM_MAX_TOKENS, 1024),
      jsonMode: bool(env.LLM_JSON_MODE, true),
      reasoningEffort: env.LLM_REASONING_EFFORT || '',
    },

    ai: {
      rateLimitPerMinute: num(env.AI_RATE_LIMIT_PER_MIN, 10),
    },

    leavePolicy: {
      maxSpanDays: num(env.LEAVE_MAX_SPAN_DAYS, 30),
      sickBackdateDays: num(env.LEAVE_SICK_BACKDATE_DAYS, 3),
      teamMinAvailability: num(env.TEAM_MIN_AVAILABILITY, 0.5),
      teamAvailabilityBlocking: bool(env.TEAM_AVAILABILITY_BLOCKING, false),
    },
  };
}

function assertProductionConfig(config) {
  const problems = [];
  if (!config.auth.jwtSecret || config.auth.jwtSecret.length < 32) {
    problems.push('JWT_SECRET must be set and at least 32 characters long');
  }
  if (!config.db.url && !config.db.host) {
    problems.push('Set DATABASE_URL or DB_HOST/DB_USER/DB_PASSWORD/DB_NAME');
  }
  if (problems.length) {
    throw new Error(`Invalid configuration:\n - ${problems.join('\n - ')}`);
  }
}

module.exports = { loadConfig, assertProductionConfig, bool, num };
