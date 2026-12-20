'use strict';

const OpenAI = require('openai');
const { z } = require('zod');
const { performance } = require('perf_hooks');

const CopilotResponseSchema = z.object({
  answer: z.string().min(1).max(2000),
  intent: z.enum(['QUERY', 'DRAFT_LEAVE', 'DRAFT_EXPENSE', 'DRAFT_TICKET', 'INFO']).default('INFO'),
  draft_action: z
    .object({
      type: z.enum(['LEAVE', 'EXPENSE', 'TICKET']),
      endpoint: z.string(),
      method: z.literal('POST'),
      requires_confirmation: z.literal(true),
      payload: z.record(z.string(), z.unknown()),
    })
    .nullable()
    .optional(),
  citations: z.array(z.string()).default([]),
});

const ExpenseCheckSchema = z.object({
  compliant: z.boolean(),
  risk_level: z.enum(['LOW', 'MEDIUM', 'HIGH']),
  flags: z.array(z.string()),
  recommendation: z.string().min(1).max(500),
});

const ResumeScreenSchema = z.object({
  score: z.number().int().min(0).max(100),
  fit_level: z.enum(['STRONG', 'MODERATE', 'WEAK']),
  matched_skills: z.array(z.string()),
  gaps: z.array(z.string()),
  summary: z.string().min(1).max(600),
});

function createOpenAiCompatClient(llmConfig = {}) {
  if (!llmConfig.apiKey) return null;
  return new OpenAI({
    apiKey: llmConfig.apiKey,
    baseURL: llmConfig.baseUrl || undefined,
    timeout: llmConfig.timeoutMs || 8000,
    maxRetries: 0,
  });
}

async function callStructuredLlm({ client, llmConfig, systemPrompt, userPrompt, schema, timeoutMs = 8000 }) {
  const started = performance.now();
  if (!client || !llmConfig?.model) {
    return {
      ok: false,
      reason: 'config_missing',
      latencyMs: Math.round(performance.now() - started),
      usage: null,
      validationErrors: null,
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const completion = await client.chat.completions.create(
      {
        model: llmConfig.model,
        temperature: 0.1,
        max_tokens: llmConfig.maxTokens || 800,
        ...(llmConfig.jsonMode !== false ? { response_format: { type: 'json_object' } } : {}),
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      },
      { signal: controller.signal }
    );

    const latencyMs = Math.round(performance.now() - started);
    const content = completion?.choices?.[0]?.message?.content;
    const usage = completion?.usage
      ? {
          promptTokens: completion.usage.prompt_tokens ?? null,
          completionTokens: completion.usage.completion_tokens ?? null,
          totalTokens: completion.usage.total_tokens ?? null,
        }
      : null;

    if (!content) {
      return { ok: false, reason: 'empty_response', latencyMs, usage, validationErrors: null };
    }

    let json;
    try {
      const cleaned = content.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
      json = JSON.parse(cleaned);
    } catch {
      return { ok: false, reason: 'invalid_json', latencyMs, usage, validationErrors: null };
    }

    const parsed = schema.safeParse(json);
    if (!parsed.success) {
      return {
        ok: false,
        reason: 'schema_validation',
        latencyMs,
        usage,
        validationErrors: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
      };
    }

    return { ok: true, data: parsed.data, latencyMs, usage };
  } catch (err) {
    const latencyMs = Math.round(performance.now() - started);
    const isTimeout = err?.name === 'AbortError' || /timeout|aborted/i.test(err?.message || '');
    return {
      ok: false,
      reason: isTimeout ? 'timeout' : 'http_error',
      httpStatus: err?.status ?? null,
      latencyMs,
      usage: null,
      validationErrors: null,
    };
  } finally {
    clearTimeout(timer);
  }
}

function deterministicCopilotFallback({ query, role, contextSummary }) {
  const q = query.toLowerCase();
  if (q.includes('ticket') || q.includes('helpdesk') || q.includes('laptop') || q.includes('vpn')) {
    return {
      answer: `I prepared a draft IT/Helpdesk ticket for you based on your request. Review and confirm to submit.`,
      intent: 'DRAFT_TICKET',
      draft_action: {
        type: 'TICKET',
        endpoint: '/api/tickets',
        method: 'POST',
        requires_confirmation: true,
        payload: {
          category: 'IT',
          priority: q.includes('urgent') || q.includes('critical') ? 'HIGH' : 'MEDIUM',
          subject: query.slice(0, 120),
          description: query,
        },
      },
      citations: ['rbac:self_ticket'],
    };
  }

  if (q.includes('expense') || q.includes('reimburse')) {
    return {
      answer: `I drafted an expense claim for you. Please verify the amount (in paise), merchant, and date before submitting.`,
      intent: 'DRAFT_EXPENSE',
      draft_action: {
        type: 'EXPENSE',
        endpoint: '/api/expenses',
        method: 'POST',
        requires_confirmation: true,
        payload: {
          category: 'OTHER',
          amount_paise: 100000,
          expense_date: new Date().toISOString().slice(0, 10),
          merchant: 'Vendor / Merchant',
          description: query.slice(0, 300),
        },
      },
      citations: ['policy:expense_caps'],
    };
  }

  return {
    answer: `Here is your RBAC-scoped summary (${role}): ${contextSummary}`,
    intent: 'QUERY',
    draft_action: null,
    citations: [`role:${role}`],
  };
}

module.exports = {
  CopilotResponseSchema,
  ExpenseCheckSchema,
  ResumeScreenSchema,
  createOpenAiCompatClient,
  callStructuredLlm,
  deterministicCopilotFallback,
};
