'use strict';

const express = require('express');
const { performance } = require('perf_hooks');

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * GET /health — Verifies Express + MySQL + Redis.
 * Returns 200 when all are up; 503 when MySQL or configured Redis is unreachable.
 */
function createHealthRouter({ pool, redis = null, dbTimeoutMs = 3000 }) {
  const router = express.Router();

  router.get('/health', async (_req, res) => {
    const base = {
      server: 'up',
      uptime_s: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    };

    const dbStart = performance.now();
    let dbStatus = 'up';
    let dbLatencyMs = 0;
    try {
      await withTimeout(pool.query('SELECT 1'), dbTimeoutMs);
      dbLatencyMs = Math.round(performance.now() - dbStart);
    } catch (err) {
      dbStatus = 'down';
      console.error(`[health] database check failed: ${err.message}`);
    }

    let redisStatus = 'up';
    let redisMode = redis && redis.isMemory ? 'memory-fallback' : 'redis';
    let redisLatencyMs = 0;
    if (redis) {
      const rStart = performance.now();
      try {
        await withTimeout(redis.ping(), 2000);
        redisLatencyMs = Math.round(performance.now() - rStart);
      } catch (err) {
        redisStatus = 'down';
        console.error(`[health] redis check failed: ${err.message}`);
      }
    }

    const healthy = dbStatus === 'up' && redisStatus === 'up';
    res.status(healthy ? 200 : 503).json({
      status: healthy ? 'ok' : 'degraded',
      ...base,
      database: dbStatus,
      db_latency_ms: dbLatencyMs,
      redis: redisStatus,
      redis_mode: redisMode,
      redis_latency_ms: redisLatencyMs,
    });
  });

  return router;
}

module.exports = { createHealthRouter, withTimeout };
