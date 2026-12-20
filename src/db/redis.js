'use strict';

const Redis = require('ioredis');

/**
 * Creates a Redis client (supporting Upstash `rediss://` / REDIS_TLS=true)
 * with a clean in-memory fallback when no Redis host/URL is configured or in tests.
 */
function createInMemoryRedis() {
  const store = new Map();

  function cleanup(key) {
    const entry = store.get(key);
    if (!entry) return null;
    if (entry.expiresAt && Date.now() > entry.expiresAt) {
      store.delete(key);
      return null;
    }
    return entry.value;
  }

  return {
    isMemory: true,
    async ping() {
      return 'PONG';
    },
    async get(key) {
      return cleanup(key);
    },
    async set(key, value, mode, ttlSeconds) {
      const expiresAt = mode === 'EX' && ttlSeconds ? Date.now() + Number(ttlSeconds) * 1000 : null;
      store.set(key, { value: String(value), expiresAt });
      return 'OK';
    },
    async del(...keys) {
      let count = 0;
      for (const k of keys) {
        if (store.delete(k)) count += 1;
      }
      return count;
    },
    async keys(pattern) {
      const prefix = pattern.replace(/\*$/, '');
      return Array.from(store.keys()).filter((k) => k.startsWith(prefix));
    },
    async quit() {
      store.clear();
      return 'OK';
    },
  };
}

function createRedisClient(redisConfig = {}) {
  const hasUrl = Boolean(redisConfig.url);
  const hasHost = Boolean(redisConfig.host);
  if (!hasUrl && !hasHost) {
    return createInMemoryRedis();
  }

  const useTls = redisConfig.tls || (redisConfig.url && redisConfig.url.startsWith('rediss://'));
  const opts = {
    maxRetriesPerRequest: 2,
    enableReadyCheck: true,
    lazyConnect: false,
    ...(useTls ? { tls: { rejectUnauthorized: false } } : {}),
  };

  const client = hasUrl
    ? new Redis(redisConfig.url, opts)
    : new Redis({
        host: redisConfig.host,
        port: redisConfig.port || 6379,
        password: redisConfig.password || undefined,
        ...opts,
      });

  client.on('error', () => {
    // Handled gracefully by callers and /health check
  });

  return client;
}

async function getJson(redis, key) {
  if (!redis) return null;
  try {
    const raw = await redis.get(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

async function setJson(redis, key, value, ttlSeconds = 60) {
  if (!redis) return;
  try {
    await redis.set(key, JSON.stringify(value), 'EX', ttlSeconds);
  } catch {
    // Cache failures must never break requests
  }
}

async function invalidatePrefix(redis, prefix) {
  if (!redis) return;
  try {
    const keys = await redis.keys(`${prefix}*`);
    if (keys.length) await redis.del(...keys);
  } catch {
    // Ignore cache invalidation errors
  }
}

async function blacklistToken(redis, jti, ttlSeconds = 3600) {
  if (!redis || !jti) return;
  try {
    await redis.set(`blacklist:${jti}`, '1', 'EX', Math.max(1, ttlSeconds));
  } catch {
    // Ignore
  }
}

async function isTokenBlacklisted(redis, jti) {
  if (!redis || !jti) return false;
  try {
    const val = await redis.get(`blacklist:${jti}`);
    return val === '1';
  } catch {
    return false;
  }
}

module.exports = {
  createRedisClient,
  createInMemoryRedis,
  getJson,
  setJson,
  invalidatePrefix,
  blacklistToken,
  isTokenBlacklisted,
};
