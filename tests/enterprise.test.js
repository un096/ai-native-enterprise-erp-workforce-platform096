'use strict';

const http = require('http');
const { createApp } = require('../src/app');
const { loadConfig } = require('../src/config');
const { signToken, ROLES } = require('../src/middleware/auth');
const { computePayrollItem } = require('../src/services/payroll.service');

const SECRET = 'test-secret-key-at-least-32-characters-long';

function makeConfig() {
  const cfg = loadConfig({});
  cfg.auth.jwtSecret = SECRET;
  cfg.llm = { provider: 'openai-compatible', baseUrl: 'https://api.example.com/v1', apiKey: 'test-key', model: 'test-model', timeoutMs: 200, maxTokens: 512, jsonMode: true };
  return cfg;
}

function jsonRequest(app, method, path, { token, body } = {}) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      const data = body ? JSON.stringify(body) : null;
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port,
          path,
          method,
          headers: {
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}),
          },
        },
        (res) => {
          let raw = '';
          res.on('data', (c) => (raw += c));
          res.on('end', () => {
            server.close();
            try {
              resolve({ status: res.statusCode, body: JSON.parse(raw) });
            } catch {
              resolve({ status: res.statusCode, body: raw });
            }
          });
        }
      );
      req.on('error', (err) => {
        server.close();
        reject(err);
      });
      if (data) req.write(data);
      req.end();
    });
  });
}

describe('1. Deterministic Payroll Math (integer paise)', () => {
  test('computes exact integer-paise gross, deductions, overtime, and net without floats', () => {
    const item = computePayrollItem({
      basePaise: 11000000, // ₹1,10,000.00
      hraPaise: 3300000,
      allowancesPaise: 1100000,
      pfDeductionPaise: 1320000,
      taxDeductionPaise: 1100000,
      unpaidLeaveDays: 1.5,
      overtimeMinutes: 120, // 2 hours
      reimbursementPaise: 250000,
      workingDaysInMonth: 22,
    });

    // perDay = floor(11000000 / 22) = 500000; 1.5 days = 750000
    expect(item.unpaid_leave_deduction_paise).toBe(750000);
    // hourly = floor(11000000 / (22 * 8)) = 62500; 2h * 1.5x = 187500
    expect(item.overtime_bonus_paise).toBe(187500);
    expect(item.gross_paise).toBe(11000000 + 3300000 + 1100000 + 187500 + 250000);
    expect(item.total_deductions_paise).toBe(1320000 + 1100000 + 750000);
    expect(item.net_paise).toBe(item.gross_paise - item.total_deductions_paise);
    expect(Number.isInteger(item.net_paise)).toBe(true);
  });

  test('never returns negative net pay', () => {
    const item = computePayrollItem({ basePaise: 100000, taxDeductionPaise: 500000 });
    expect(item.net_paise).toBe(0);
  });
});

describe('2. RBAC Enforcement across modules', () => {
  const mockPool = {
    query: jest.fn(async () => [[]]),
    getConnection: jest.fn(),
  };
  const app = createApp({ config: makeConfig(), pool: mockPool });
  const empToken = signToken({ id: 5, role: ROLES.EMPLOYEE, org_id: 1, name: 'Arun' }, { jwtSecret: SECRET });
  const adminToken = signToken({ id: 1, role: ROLES.SUPER_ADMIN, org_id: 1, name: 'Admin' }, { jwtSecret: SECRET });

  test('EMPLOYEE is forbidden (403) from creating payroll runs or viewing AI metrics', async () => {
    const r1 = await jsonRequest(app, 'POST', '/api/payroll/runs', {
      token: empToken,
      body: { month: 11, year: 2026 },
    });
    expect(r1.status).toBe(403);

    const r2 = await jsonRequest(app, 'GET', '/api/ai/metrics', { token: empToken });
    expect(r2.status).toBe(403);
  });

  test('SUPER_ADMIN can access AI observability metrics', async () => {
    mockPool.query.mockResolvedValueOnce([[{ total_events: 5, avg_latency_ms: 210 }]]);
    mockPool.query.mockResolvedValueOnce([[]]);
    const r = await jsonRequest(app, 'GET', '/api/ai/metrics', { token: adminToken });
    expect(r.status).toBe(200);
    expect(r.body.summary.total_events).toBe(5);
  });
});

describe('3. PO-to-Inventory Transaction Integrity (GRN)', () => {
  test('receiving a PO updates PO, PO items, inventory_items, and inserts stock_ledger in a transaction', async () => {
    const queries = [];
    const mockConn = {
      beginTransaction: jest.fn(async () => {}),
      commit: jest.fn(async () => {}),
      rollback: jest.fn(async () => {}),
      release: jest.fn(),
      query: jest.fn(async (sql, params) => {
        queries.push({ sql, params });
        if (sql.includes('FROM purchase_orders WHERE id = ? FOR UPDATE')) {
          return [[{ id: 10, status: 'ORDERED', approved_by: 1, received_at: null }]];
        }
        if (sql.includes('FROM purchase_order_items WHERE po_id = ?')) {
          return [[{ id: 101, po_id: 10, sku_id: 7, quantity: 5 }]];
        }
        return [{ affectedRows: 1 }];
      }),
    };
    const mockPool = {
      query: jest.fn(async () => [{ affectedRows: 1 }]),
      getConnection: jest.fn(async () => mockConn),
    };

    const app = createApp({ config: makeConfig(), pool: mockPool });
    const finToken = signToken({ id: 3, role: ROLES.FINANCE_ADMIN, org_id: 1, name: 'Finance' }, { jwtSecret: SECRET });

    const res = await jsonRequest(app, 'PATCH', '/api/purchase-orders/10/status', {
      token: finToken,
      body: { status: 'RECEIVED' },
    });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('RECEIVED');
    expect(res.body.grn_items_synced).toBe(1);
    expect(mockConn.beginTransaction).toHaveBeenCalledTimes(1);
    expect(mockConn.commit).toHaveBeenCalledTimes(1);
    expect(queries.some((q) => q.sql.includes('UPDATE inventory_items SET quantity_on_hand = quantity_on_hand + ?'))).toBe(true);
    expect(queries.some((q) => q.sql.includes('INSERT INTO stock_ledger'))).toBe(true);
  });
});

describe('4. AI Copilot Zod Validation, Timeout & Fallback (mocked LLM)', () => {
  const empToken = signToken({ id: 5, role: ROLES.EMPLOYEE, org_id: 1, name: 'Arun' }, { jwtSecret: SECRET });

  function makeCopilotApp(createFn) {
    const mockPool = {
      query: jest.fn(async () => [[{ my_leaves: 2, pending: 1, open_tickets: 1 }]]),
    };
    const fakeOpenAi = { chat: { completions: { create: createFn } } };
    return { app: createApp({ config: makeConfig(), pool: mockPool, openaiClient: fakeOpenAi }), mockPool };
  }

  test('returns structured draft_action when LLM outputs valid Zod JSON', async () => {
    const { app } = makeCopilotApp(async () => ({
      choices: [
        {
          message: {
            content: JSON.stringify({
              answer: 'Drafted an IT ticket for your VPN issue.',
              intent: 'DRAFT_TICKET',
              draft_action: {
                type: 'TICKET',
                endpoint: '/api/tickets',
                method: 'POST',
                requires_confirmation: true,
                payload: { category: 'IT', priority: 'MEDIUM', subject: 'VPN issue', description: 'Cannot connect' },
              },
              citations: ['rbac:self_ticket'],
            }),
          },
        },
      ],
      usage: { prompt_tokens: 100, completion_tokens: 40, total_tokens: 140 },
    }));

    const res = await jsonRequest(app, 'POST', '/api/ai/copilot', {
      token: empToken,
      body: { query: 'Open an IT ticket for VPN' },
    });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.draft_action.requires_confirmation).toBe(true);
  });

  test('falls back gracefully on invalid JSON / Zod schema mismatch', async () => {
    const { app } = makeCopilotApp(async () => ({
      choices: [{ message: { content: 'not valid json at all' } }],
    }));

    const res = await jsonRequest(app, 'POST', '/api/ai/copilot', {
      token: empToken,
      body: { query: 'Open an IT ticket for my laptop' },
    });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('fallback');
    expect(res.body.fallback_reason).toBe('invalid_json');
    expect(res.body.draft_action.type).toBe('TICKET');
  });

  test('falls back gracefully on LLM timeout', async () => {
    const { app } = makeCopilotApp(
      (_body, opts) =>
        new Promise((_resolve, reject) => {
          opts.signal.addEventListener('abort', () => {
            const err = new Error('The operation was aborted');
            err.name = 'AbortError';
            reject(err);
          });
        })
    );

    const res = await jsonRequest(app, 'POST', '/api/ai/copilot', {
      token: empToken,
      body: { query: 'How many pending leaves do I have?' },
    });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('fallback');
    expect(res.body.fallback_reason).toBe('timeout');
    expect(res.body.answer).toContain('RBAC-scoped summary');
  });
});
