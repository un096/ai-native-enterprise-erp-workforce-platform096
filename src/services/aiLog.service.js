'use strict';

/**
 * Writes one row per AI request to ai_request_logs. Logging must never break
 * the user-facing request, so failures are reported and swallowed.
 */
function createAiLogService({ db, logger = console } = {}) {
  async function record(entry) {
    try {
      await db.query(
        `INSERT INTO ai_request_logs
           (request_id, user_id, feature, provider, model, status, fallback_reason, http_status,
            latency_ms, prompt_tokens, completion_tokens, total_tokens, validation_errors, input_chars)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          entry.requestId,
          entry.userId ?? null,
          entry.feature,
          entry.provider ?? null,
          entry.model ?? null,
          entry.status,
          entry.fallbackReason ?? null,
          entry.httpStatus ?? null,
          Math.max(0, Math.round(entry.latencyMs || 0)),
          entry.usage?.promptTokens ?? null,
          entry.usage?.completionTokens ?? null,
          entry.usage?.totalTokens ?? null,
          entry.validationErrors ? JSON.stringify(entry.validationErrors) : null,
          entry.inputChars ?? 0,
        ]
      );
      // Also record in ai_events observability table (best-effort)
      try {
        await db.query(
          `INSERT INTO ai_events
             (request_id, user_id, feature, provider, model, latency_ms, prompt_tokens,
              completion_tokens, schema_valid, fallback_triggered, error_reason)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            entry.requestId,
            entry.userId ?? null,
            entry.feature,
            entry.provider ?? null,
            entry.model ?? null,
            Math.max(0, Math.round(entry.latencyMs || 0)),
            entry.usage?.promptTokens ?? null,
            entry.usage?.completionTokens ?? null,
            entry.status === 'success' ? 1 : 0,
            entry.status === 'fallback' ? 1 : 0,
            entry.fallbackReason ?? null,
          ]
        );
      } catch {
        // Ignore if ai_events is not present in minimal unit-test mocks
      }
      return true;
    } catch (err) {
      logger.error(`[ai-log] failed to write log for ${entry.requestId}: ${err.message}`);
      return false;
    }
  }

  return { record };
}

module.exports = { createAiLogService };
