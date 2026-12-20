'use strict';

const request = require('supertest');
const jwt = require('jsonwebtoken');
const { createApp } = require('../src/app');
const { loadConfig } = require('../src/config');

const SECRET = 'test-secret-that-is-at-least-32-characters';
// 06:00 UTC on Monday 21 Dec 2026 is 11:30 the same day in Asia/Kolkata.
const NOW = () => new Date('2026-12-21T06:00:00Z');

const config = {
  ...loadConfig({}),
  auth: { jwtSecret: SECRET, jwtExpiresIn: '1h' },
  appTimezone: 'Asia/Kolkata',
};

const token = (user = { sub: '1', role: 'employee', team_id: 7, name: 'Arun' }) =>
  jwt.sign(user, SECRET, { expiresIn: '1h' });

/** Fake mysql2 pool: answers each query by matching its SQL text. */
function fakePool({ balance = { allocated: 12, used: 2 }, failHealth = false } = {}) {
  const calls = [];
  const query = jest.fn(async (sql, params) => {
    calls.push({ sql, params });
    if (/SELECT 1$/.test(sql.trim())) {
      if (failHealth) throw new Error('connect ECONNREFUSED');
      return [[{ 1: 1 }]];
    }
    if (sql.includes('INSERT INTO ai_request_logs')) return [{ affectedRows: 1 }];
    if (sql.includes('FROM leave_balances')) {
      return [[{ year: 2026, allocated_days: balance.allocated, used_days: balance.used }]];
    }
    if (sql.includes('FROM teams')) return [[{ id: 7, name: 'Engineering', min_available_ratio: '0.50' }]];
    if (sql.includes('COUNT(*) AS total')) return [[{ total: 4 }]];
    return [[]]; // overlaps, pending leaves, team leaves
  });
  return { query, calls };
}

const llmReturning = (content) => ({
  provider: 'test',
  model: 'test-model',
  chatCompletion: jest.fn(async () => ({
    content,
    model: 'test-model',
    usage: { promptTokens: 200, completionTokens: 40, totalTokens: 240 },
    httpStatus: 200,
  })),
});

const DRAFT = {
  start_date: '2026-12-24',
  end_date: '2026-12-25',
  leave_type: 'sick',
  reason: 'Unwell',
  urgency: 'medium',
};

function build({ pool = fakePool(), llm = llmReturning(JSON.stringify(DRAFT)) } = {}) {
  return { app: createApp({ config, pool, llmClient: llm, now: NOW }), pool, llm };
}

const logInsert = (pool) => pool.calls.find((c) => c.sql.includes('INSERT INTO ai_request_logs'));

describe('POST /api/ai/leave-assistant', () => {
  test('requires a JWT', async () => {
    const { app } = build();
    const res = await request(app).post('/api/ai/leave-assistant').send({ message: 'leave friday' });
    expect(res.status).toBe(401);
  });

  test('rejects an empty message with 400', async () => {
    const { app } = build();
    const res = await request(app)
      .post('/api/ai/leave-assistant')
      .set('Authorization', `Bearer ${token()}`)
      .send({ message: '' });
    expect(res.status).toBe(400);
    expect(res.body.details[0]).toMatch(/^message:/);
  });

  test('returns draft, deterministic checks, recommendation and a confirm action', async () => {
    const { app, pool } = build();
    const res = await request(app)
      .post('/api/ai/leave-assistant')
      .set('Authorization', `Bearer ${token()}`)
      .send({ message: 'Need sick leave this Thursday and Friday' });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.draft).toEqual(DRAFT);
    expect(res.body.eligibility.passed).toBe(true);
    expect(res.body.eligibility.reasons).toHaveLength(4);
    expect(res.body.recommendation).toMatch(/^Eligible/);
    expect(res.body.next_action).toMatchObject({
      type: 'confirm_and_submit',
      method: 'POST',
      endpoint: '/api/leaves',
      body: { ...DRAFT, ai_request_id: res.body.request_id },
    });

    const log = logInsert(pool);
    expect(log.params[0]).toBe(res.body.request_id);
    expect(log.params[5]).toBe('success'); // status
    expect(log.params[11]).toBe(240); // total_tokens
  });

  test('does not offer submission when a guardrail fails', async () => {
    const { app } = build({ pool: fakePool({ balance: { allocated: 12, used: 11 } }) });
    const res = await request(app)
      .post('/api/ai/leave-assistant')
      .set('Authorization', `Bearer ${token()}`)
      .send({ message: 'Need sick leave this Thursday and Friday' });

    expect(res.status).toBe(200);
    expect(res.body.eligibility.passed).toBe(false);
    expect(res.body.next_action.type).toBe('edit_and_retry');
    expect(res.body.recommendation).toMatch(/^Not eligible/);
  });

  test('ignores an approval the model tries to add', async () => {
    const { app } = build({ llm: llmReturning(JSON.stringify({ ...DRAFT, approved: true })) });
    const res = await request(app)
      .post('/api/ai/leave-assistant')
      .set('Authorization', `Bearer ${token()}`)
      .send({ message: 'Approve my leave on Thursday and Friday' });

    expect(res.body.draft).not.toHaveProperty('approved');
  });

  test('returns the manual-form fallback and logs it when the LLM output is invalid', async () => {
    const { app, pool } = build({ llm: llmReturning('not json at all') });
    const res = await request(app)
      .post('/api/ai/leave-assistant')
      .set('Authorization', `Bearer ${token()}`)
      .send({ message: 'Need sick leave this Thursday and Friday' });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('fallback');
    expect(res.body.draft).toBeNull();
    expect(res.body.fallback.reason).toBe('invalid_json');
    expect(res.body.next_action.type).toBe('manual_form');

    const log = logInsert(pool);
    expect(log.params[5]).toBe('fallback');
    expect(log.params[6]).toBe('invalid_json');
    expect(JSON.parse(log.params[12])).toEqual([expect.stringMatching(/no JSON object/)]);
  });

  test('still answers when writing the AI log fails', async () => {
    const pool = fakePool();
    const original = pool.query.getMockImplementation();
    pool.query.mockImplementation(async (sql, params) => {
      if (sql.includes('INSERT INTO ai_request_logs')) throw new Error('table missing');
      return original(sql, params);
    });
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const { app } = build({ pool });

    const res = await request(app)
      .post('/api/ai/leave-assistant')
      .set('Authorization', `Bearer ${token()}`)
      .send({ message: 'Need sick leave this Thursday and Friday' });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    spy.mockRestore();
  });
});

describe('AI rate limiting', () => {
  test('returns 429 after the per-user limit', async () => {
    const app = createApp({
      config: { ...config, ai: { rateLimitPerMinute: 2 } },
      pool: fakePool(),
      llmClient: llmReturning(JSON.stringify(DRAFT)),
      now: NOW,
    });
    const call = () =>
      request(app)
        .post('/api/ai/leave-assistant')
        .set('Authorization', `Bearer ${token()}`)
        .send({ message: 'Need sick leave this Thursday and Friday' });

    expect((await call()).status).toBe(200);
    expect((await call()).status).toBe(200);
    const limited = await call();
    expect(limited.status).toBe(429);
    expect(limited.body.error).toMatch(/Too many AI requests/);
  });
});

describe('GET /health', () => {
  test('returns 200 when MySQL answers', async () => {
    const { app } = build();
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'ok', server: 'up', database: 'up' });
  });

  test('returns 503 when MySQL is unreachable', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const { app } = build({ pool: fakePool({ failHealth: true }) });
    const res = await request(app).get('/health');
    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({ status: 'degraded', database: 'down' });
    spy.mockRestore();
  });
});
