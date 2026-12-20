'use strict';

/**
 * Minimal OpenAI-compatible chat client. Works with any provider that exposes
 * POST {baseUrl}/chat/completions, e.g.
 *   Groq:   https://api.groq.com/openai/v1
 *   Gemini: https://generativelanguage.googleapis.com/v1beta/openai
 * Every failure is converted into an LlmError with a stable `code`, so callers
 * can fall back and log the reason without parsing error messages.
 */

class LlmError extends Error {
  constructor(code, message, { status, cause } = {}) {
    super(message);
    this.name = 'LlmError';
    this.code = code;
    this.status = status;
    if (cause) this.cause = cause;
  }
}

function createLlmClient(llmConfig, { fetchImpl = globalThis.fetch } = {}) {
  async function chatCompletion({ messages, temperature = 0, maxTokens, jsonMode, timeoutMs } = {}) {
    if (!llmConfig.baseUrl || !llmConfig.apiKey || !llmConfig.model) {
      throw new LlmError('config_missing', 'LLM_BASE_URL, LLM_API_KEY and LLM_MODEL must be set');
    }

    const body = {
      model: llmConfig.model,
      messages,
      temperature,
      max_tokens: maxTokens ?? llmConfig.maxTokens,
    };
    if (jsonMode ?? llmConfig.jsonMode) body.response_format = { type: 'json_object' };
    if (llmConfig.reasoningEffort) body.reasoning_effort = llmConfig.reasoningEffort;

    const signal = AbortSignal.timeout(timeoutMs ?? llmConfig.timeoutMs);

    let response;
    let data;
    try {
      response = await fetchImpl(`${llmConfig.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${llmConfig.apiKey}`,
        },
        body: JSON.stringify(body),
        signal,
      });

      if (!response.ok) {
        const code = response.status === 429 ? 'rate_limited' : 'http_error';
        throw new LlmError(code, `LLM provider returned HTTP ${response.status}`, {
          status: response.status,
        });
      }

      data = await response.json();
    } catch (err) {
      if (err instanceof LlmError) throw err;
      if (err && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
        throw new LlmError('timeout', `LLM call exceeded ${timeoutMs ?? llmConfig.timeoutMs} ms`, { cause: err });
      }
      if (err instanceof SyntaxError) {
        throw new LlmError('http_error', 'LLM provider returned a non-JSON HTTP body', {
          status: response?.status,
          cause: err,
        });
      }
      throw new LlmError('network_error', `LLM request failed: ${err?.message || err}`, { cause: err });
    }

    const content = data?.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content.trim()) {
      throw new LlmError('empty_response', 'LLM returned no message content', { status: response.status });
    }

    return {
      content,
      model: data.model || llmConfig.model,
      usage: {
        promptTokens: data.usage?.prompt_tokens ?? null,
        completionTokens: data.usage?.completion_tokens ?? null,
        totalTokens: data.usage?.total_tokens ?? null,
      },
      httpStatus: response.status,
    };
  }

  return {
    chatCompletion,
    provider: llmConfig.provider,
    model: llmConfig.model,
  };
}

module.exports = { createLlmClient, LlmError };
