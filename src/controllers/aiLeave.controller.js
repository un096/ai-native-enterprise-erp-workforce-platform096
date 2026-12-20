'use strict';

const { randomUUID } = require('crypto');
const { AssistantRequestSchema, formatZodIssues } = require('../schemas/leaveDraft.schema');
const { todayInTimeZone } = require('../utils/dates');
const { HttpError } = require('../utils/httpError');

const MANUAL_FORM = {
  type: 'manual_form',
  method: 'POST',
  endpoint: '/api/leaves',
  required_fields: ['start_date', 'end_date', 'leave_type'],
  optional_fields: ['reason', 'urgency'],
};

/**
 * POST /api/ai/leave-assistant
 * 1. LLM extracts a structured draft (validated with Zod, 8 s timeout, fallback on any failure).
 * 2. Deterministic guardrails decide eligibility. The LLM never approves anything.
 * 3. The employee confirms; only then is POST /api/leaves called (human in the loop).
 */
function createAiLeaveController({ db, leaveAssistant, guardrails, aiLog, timeZone, now = () => new Date() }) {
  async function leaveAssistantHandler(req, res) {
    const parsed = AssistantRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      throw new HttpError(400, 'Invalid request body', formatZodIssues(parsed.error));
    }

    const { message } = parsed.data;
    const requestId = randomUUID();
    const today = todayInTimeZone(timeZone, now());

    const extraction = await leaveAssistant.extractLeaveDraft({ message, today });

    await aiLog.record({
      requestId,
      userId: req.user.id,
      feature: 'leave_assistant',
      provider: extraction.meta.provider,
      model: extraction.meta.model,
      status: extraction.ok ? 'success' : 'fallback',
      fallbackReason: extraction.ok ? null : extraction.reason,
      httpStatus: extraction.meta.httpStatus,
      latencyMs: extraction.meta.latencyMs,
      usage: extraction.meta.usage,
      validationErrors: extraction.ok ? null : extraction.validationErrors,
      inputChars: message.length,
    });

    if (!extraction.ok) {
      return res.status(200).json({
        request_id: requestId,
        status: 'fallback',
        draft: null,
        eligibility: null,
        recommendation: null,
        fallback: { reason: extraction.reason, message: extraction.message },
        next_action: MANUAL_FORM,
      });
    }

    const { draft } = extraction;
    const evaluation = await guardrails.evaluate(db, { user: req.user, draft, today });

    return res.status(200).json({
      request_id: requestId,
      status: 'ok',
      draft,
      eligibility: {
        passed: evaluation.passed,
        reasons: evaluation.reasons,
        checks: evaluation.checks,
        working_days: evaluation.working_days,
        days_by_year: evaluation.days_by_year,
      },
      recommendation: evaluation.recommendation,
      next_action: evaluation.passed
        ? {
            type: 'confirm_and_submit',
            method: 'POST',
            endpoint: '/api/leaves',
            body: { ...draft, ai_request_id: requestId },
            note: 'Nothing is submitted until the employee confirms. The server re-runs every check on submit.',
          }
        : {
            type: 'edit_and_retry',
            message: 'Change the dates or leave type and try again, or use the manual form.',
            manual_form: MANUAL_FORM,
          },
      ai: { model: extraction.meta.model, latency_ms: extraction.meta.latencyMs },
    });
  }

  return { leaveAssistant: leaveAssistantHandler };
}

module.exports = { createAiLeaveController };
