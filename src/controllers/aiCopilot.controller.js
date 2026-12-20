'use strict';

const { randomUUID } = require('crypto');
const { z } = require('zod');
const { ROLES, authorize } = require('../middleware/auth');
const { POLICY_CAPS_PAISE } = require('../routes/expenses.routes');
const {
  CopilotResponseSchema,
  ExpenseCheckSchema,
  ResumeScreenSchema,
  createOpenAiCompatClient,
  callStructuredLlm,
  deterministicCopilotFallback,
} = require('../services/aiCopilot.service');
const { HttpError } = require('../utils/httpError');

const CopilotReqSchema = z.object({
  query: z.string().trim().min(2).max(1500),
});

const ExpenseCheckReqSchema = z.object({
  category: z.enum(['TRAVEL', 'MEALS', 'SOFTWARE', 'EQUIPMENT', 'TRAINING', 'OTHER']),
  amount_paise: z.number().int().positive(),
  merchant: z.string().trim().min(2).max(120),
  description: z.string().max(500).optional(),
});

const ResumeScreenReqSchema = z.object({
  requisition_title: z.string().trim().min(2).max(160),
  requirements: z.string().max(2000).optional(),
  resume_text: z.string().trim().min(10).max(5000),
});

function createAiCopilotController({ pool, llmConfig, aiLog, openaiClient = null }) {
  const client = openaiClient !== null ? openaiClient : createOpenAiCompatClient(llmConfig);

  async function buildRbacContext(user) {
    const parts = [];
    const [[leaveRow]] = await pool.query(
      `SELECT COUNT(*) AS my_leaves, SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending
         FROM leaves WHERE user_id = ?`,
      [user.id]
    );
    parts.push(`Your leaves: ${leaveRow?.my_leaves || 0} total (${leaveRow?.pending || 0} pending)`);

    const [[tktRow]] = await pool.query(
      `SELECT COUNT(*) AS open_tickets FROM tickets WHERE requester_id = ? AND status NOT IN ('RESOLVED','CLOSED')`,
      [user.id]
    );
    parts.push(`Your open tickets: ${tktRow?.open_tickets || 0}`);

    if ([ROLES.SUPER_ADMIN, ROLES.FINANCE_ADMIN].includes(user.role)) {
      const [[invRow]] = await pool.query(
        `SELECT COUNT(*) AS overdue FROM invoices WHERE org_id = ? AND status IN ('SENT','PARTIAL','OVERDUE') AND due_date < CURDATE()`,
        [user.orgId || 1]
      );
      parts.push(`Overdue invoices: ${invRow?.overdue || 0}`);
    }
    if ([ROLES.SUPER_ADMIN, ROLES.HR_ADMIN, ROLES.MANAGER].includes(user.role)) {
      const [[empRow]] = await pool.query(
        `SELECT COUNT(*) AS active_emps FROM employees WHERE org_id = ? AND status = 'ACTIVE'`,
        [user.orgId || 1]
      );
      parts.push(`Active employees: ${empRow?.active_emps || 0}`);
    }
    return parts.join(' | ');
  }

  // POST /api/ai/copilot
  async function copilot(req, res) {
    const parsed = CopilotReqSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, 'Invalid copilot query', parsed.error.issues);

    const requestId = randomUUID();
    const { query } = parsed.data;
    const contextSummary = await buildRbacContext(req.user);

    const systemPrompt = [
      'You are an enterprise ERP AI Copilot. Output strict JSON matching:',
      '{ "answer": string, "intent": "QUERY"|"DRAFT_LEAVE"|"DRAFT_EXPENSE"|"DRAFT_TICKET"|"INFO", "draft_action": null | { "type": "LEAVE"|"EXPENSE"|"TICKET", "endpoint": string, "method": "POST", "requires_confirmation": true, "payload": object }, "citations": string[] }',
      'RULES:',
      '- Never auto-approve payroll, purchase orders, or invoices.',
      '- Any write action must return draft_action with requires_confirmation: true.',
      `- Current user role: ${req.user.role}. Scoped context: ${contextSummary}`,
    ].join('\n');

    const result = await callStructuredLlm({
      client,
      llmConfig,
      systemPrompt,
      userPrompt: query,
      schema: CopilotResponseSchema,
      timeoutMs: llmConfig?.timeoutMs || 8000,
    });

    await aiLog.record({
      requestId,
      userId: req.user.id,
      feature: 'copilot',
      provider: llmConfig?.provider || 'openai-compatible',
      model: llmConfig?.model || null,
      status: result.ok ? 'success' : 'fallback',
      fallbackReason: result.ok ? null : result.reason,
      httpStatus: result.httpStatus ?? null,
      latencyMs: result.latencyMs,
      usage: result.usage,
      validationErrors: result.validationErrors,
      inputChars: query.length,
    });

    const data = result.ok
      ? result.data
      : deterministicCopilotFallback({ query, role: req.user.role, contextSummary });

    res.json({
      request_id: requestId,
      status: result.ok ? 'ok' : 'fallback',
      fallback_reason: result.ok ? null : result.reason,
      ...data,
    });
  }

  // GET /api/ai/insights — Predictive Anomaly & Risk Alerts
  async function insights(req, res) {
    const orgId = req.user.orgId || 1;
    const alerts = [];

    const [overtimeUsers] = await pool.query(
      `SELECT u.name, SUM(a.overtime_minutes) AS ot_mins
         FROM attendance_records a JOIN users u ON u.id = a.user_id
        WHERE u.org_id = ? AND a.work_date >= DATE_SUB(CURDATE(), INTERVAL 30 DAY)
        GROUP BY u.id, u.name HAVING ot_mins >= 300`,
      [orgId]
    );
    for (const r of overtimeUsers) {
      alerts.push({
        category: 'BURNOUT_RISK',
        severity: 'HIGH',
        title: `Overtime spike: ${r.name}`,
        detail: `${Math.round(r.ot_mins / 60)}h overtime logged in the last 30 days.`,
        link: '/attendance',
      });
    }

    const [lowStock] = await pool.query(
      `SELECT sku, name, quantity_on_hand, reorder_level FROM inventory_items WHERE org_id = ? AND quantity_on_hand <= reorder_level`,
      [orgId]
    );
    for (const s of lowStock) {
      alerts.push({
        category: 'LOW_STOCK',
        severity: s.quantity_on_hand === 0 ? 'CRITICAL' : 'MEDIUM',
        title: `Low stock: ${s.name} (${s.sku})`,
        detail: `${s.quantity_on_hand} remaining (reorder level ${s.reorder_level}).`,
        link: '/inventory',
      });
    }

    const [overdueInv] = await pool.query(
      `SELECT i.invoice_number, c.name AS client_name, (i.total_paise - i.paid_paise) AS due_paise
         FROM invoices i JOIN clients c ON c.id = i.client_id
        WHERE i.org_id = ? AND i.status IN ('SENT','PARTIAL','OVERDUE') AND i.due_date < CURDATE()`,
      [orgId]
    );
    for (const inv of overdueInv) {
      alerts.push({
        category: 'OVERDUE_INVOICE',
        severity: 'HIGH',
        title: `Overdue invoice ${inv.invoice_number}`,
        detail: `${inv.client_name} owes ₹${Math.round(inv.due_paise / 100).toLocaleString('en-IN')}.`,
        link: '/crm',
      });
    }

    const [slaBreached] = await pool.query(
      `SELECT ticket_number, subject, priority FROM tickets WHERE org_id = ? AND status NOT IN ('RESOLVED','CLOSED') AND sla_due_at < NOW()`,
      [orgId]
    );
    for (const t of slaBreached) {
      alerts.push({
        category: 'SLA_BREACH',
        severity: 'CRITICAL',
        title: `SLA breached: ${t.ticket_number}`,
        detail: `${t.priority} ticket "${t.subject}" is past its SLA deadline.`,
        link: '/tickets',
      });
    }

    const [overBudget] = await pool.query(
      `SELECT code, name, budget_paise, spent_paise FROM projects WHERE org_id = ? AND budget_paise > 0 AND spent_paise > budget_paise * 0.85`,
      [orgId]
    );
    for (const p of overBudget) {
      alerts.push({
        category: 'BUDGET_RISK',
        severity: p.spent_paise > p.budget_paise ? 'CRITICAL' : 'MEDIUM',
        title: `Project budget risk: ${p.name} (${p.code})`,
        detail: `Spent ${Math.round((p.spent_paise / p.budget_paise) * 100)}% of allocated budget.`,
        link: '/projects',
      });
    }

    res.json({ success: true, count: alerts.length, alerts });
  }

  // POST /api/ai/expense-check
  async function expenseCheck(req, res) {
    const parsed = ExpenseCheckReqSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, 'Invalid expense check payload', parsed.error.issues);
    const d = parsed.data;
    const cap = POLICY_CAPS_PAISE[d.category] || POLICY_CAPS_PAISE.OTHER;
    const deterministicCompliant = d.amount_paise <= cap;

    const requestId = randomUUID();
    const result = await callStructuredLlm({
      client,
      llmConfig,
      systemPrompt: `Evaluate expense policy compliance. Output JSON: { "compliant": boolean, "risk_level": "LOW"|"MEDIUM"|"HIGH", "flags": string[], "recommendation": string }. Deterministic cap for ${d.category} is ${cap} paise.`,
      userPrompt: JSON.stringify(d),
      schema: ExpenseCheckSchema,
      timeoutMs: llmConfig?.timeoutMs || 8000,
    });

    await aiLog.record({
      requestId,
      userId: req.user.id,
      feature: 'expense_check',
      provider: llmConfig?.provider || 'openai-compatible',
      model: llmConfig?.model || null,
      status: result.ok ? 'success' : 'fallback',
      fallbackReason: result.ok ? null : result.reason,
      latencyMs: result.latencyMs,
      usage: result.usage,
      validationErrors: result.validationErrors,
      inputChars: JSON.stringify(d).length,
    });

    const fallback = {
      compliant: deterministicCompliant,
      risk_level: deterministicCompliant ? 'LOW' : 'HIGH',
      flags: deterministicCompliant ? [] : [`Exceeds ${d.category} cap of ₹${cap / 100}`],
      recommendation: deterministicCompliant
        ? 'Within deterministic policy cap; eligible for manager review.'
        : 'Exceeds policy cap; requires Finance Admin justification.',
    };

    res.json({
      request_id: requestId,
      status: result.ok ? 'ok' : 'fallback',
      policy_cap_paise: cap,
      ...(result.ok ? { ...result.data, compliant: result.data.compliant && deterministicCompliant } : fallback),
    });
  }

  // POST /api/ai/resume-screen
  async function resumeScreen(req, res) {
    const parsed = ResumeScreenReqSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, 'Invalid resume screen payload', parsed.error.issues);
    const d = parsed.data;
    const requestId = randomUUID();

    const result = await callStructuredLlm({
      client,
      llmConfig,
      systemPrompt:
        'Screen candidate resume against job requirements. Output JSON: { "score": 0-100, "fit_level": "STRONG"|"MODERATE"|"WEAK", "matched_skills": string[], "gaps": string[], "summary": string }.',
      userPrompt: JSON.stringify(d),
      schema: ResumeScreenSchema,
      timeoutMs: llmConfig?.timeoutMs || 8000,
    });

    await aiLog.record({
      requestId,
      userId: req.user.id,
      feature: 'resume_screen',
      provider: llmConfig?.provider || 'openai-compatible',
      model: llmConfig?.model || null,
      status: result.ok ? 'success' : 'fallback',
      fallbackReason: result.ok ? null : result.reason,
      latencyMs: result.latencyMs,
      usage: result.usage,
      validationErrors: result.validationErrors,
      inputChars: d.resume_text.length,
    });

    const keywords = (d.requirements || d.requisition_title)
      .toLowerCase()
      .split(/[\s,;/]+/)
      .filter((w) => w.length > 2);
    const lowerResume = d.resume_text.toLowerCase();
    const matched = [...new Set(keywords.filter((k) => lowerResume.includes(k)))].slice(0, 8);
    const score = Math.min(95, Math.max(35, 40 + matched.length * 10));

    const fallback = {
      score,
      fit_level: score >= 75 ? 'STRONG' : score >= 55 ? 'MODERATE' : 'WEAK',
      matched_skills: matched,
      gaps: matched.length < 2 ? ['Limited keyword overlap with requisition requirements'] : [],
      summary: `Deterministic keyword match scored ${score}/100 for ${d.requisition_title}.`,
    };

    res.json({
      request_id: requestId,
      status: result.ok ? 'ok' : 'fallback',
      ...(result.ok ? result.data : fallback),
    });
  }

  // GET /api/ai/metrics — Admin observability over ai_events
  async function metrics(_req, res) {
    const [[summary]] = await pool.query(
      `SELECT COUNT(*) AS total_events,
              ROUND(AVG(latency_ms)) AS avg_latency_ms,
              SUM(schema_valid) AS valid_count,
              SUM(fallback_triggered) AS fallback_count,
              COALESCE(SUM(prompt_tokens), 0) AS total_prompt_tokens,
              COALESCE(SUM(completion_tokens), 0) AS total_completion_tokens
         FROM ai_events`
    );
    const [recent] = await pool.query(
      `SELECT e.*, u.name AS user_name
         FROM ai_events e LEFT JOIN users u ON u.id = e.user_id
        ORDER BY e.created_at DESC LIMIT 50`
    );
    res.json({ success: true, summary, recent });
  }

  return { copilot, insights, expenseCheck, resumeScreen, metrics };
}

module.exports = { createAiCopilotController };
