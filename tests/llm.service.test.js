'use strict';

const { createLlmClient, LlmError } = require('../src/services/llm.service');

const CONFIG = {
  provider: 'groq',
  baseUrl: 'https://llm.test/openai/v1',
  apiKey: 'test-key',
  model: 'test-model',
  timeoutMs: 8000,
  maxTokens: 512,
  jsonMode: true,
  reasoningEffort: '',
};

const jsonResponse = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});

const OK_BODY = {
  model: 'test-model',
  choices: [{ message: { content: '{"start_date":"2026-12-24"}' } }],
  usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
};

async function expectLlmError(promise, code) {
  await expect(promise).rejects.toBeInstanceOf(LlmError);
  await promise.catch((err) => expect(err.code).toBe(code));
}

describe('OpenAI-compatible LLM client', () => {
  test('sends the model, JSON mode and bearer token, and returns content + usage', async () => {
    const fetchImpl = jest.fn(async () => jsonResponse(200, OK_BODY));
    const client = createLlmClient(CONFIG, { fetchImpl });

    const result = await client.chatCompletion({ messages: [{ role: 'user', content: 'hi' }] });

    const [url, init] = fetchImpl.mock.calls[0];
    const sent = JSON.parse(init.body);
    expect(url).toBe('https://llm.test/openai/v1/chat/completions');
    expect(init.headers.Authorization).toBe('Bearer test-key');
    expect(sent).toMatchObject({ model: 'test-model', temperature: 0, max_tokens: 512, response_format: { type: 'json_object' } });
    expect(sent).not.toHaveProperty('reasoning_effort');
    expect(result.content).toBe('{"start_date":"2026-12-24"}');
    expect(result.usage).toEqual({ promptTokens: 100, completionTokens: 20, totalTokens: 120 });
  });

  test('adds reasoning_effort when configured', async () => {
    const fetchImpl = jest.fn(async () => jsonResponse(200, OK_BODY));
    await createLlmClient({ ...CONFIG, reasoningEffort: 'low' }, { fetchImpl }).chatCompletion({ messages: [] });
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body).reasoning_effort).toBe('low');
  });

  test('throws config_missing without calling the network', async () => {
    const fetchImpl = jest.fn();
    const client = createLlmClient({ ...CONFIG, apiKey: '' }, { fetchImpl });
    await expectLlmError(client.chatCompletion({ messages: [] }), 'config_missing');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test('aborts and throws timeout when the provider is too slow', async () => {
    const hangingFetch = (_url, { signal }) =>
      new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
    const client = createLlmClient({ ...CONFIG, timeoutMs: 40 }, { fetchImpl: hangingFetch });

    const started = Date.now();
    await expectLlmError(client.chatCompletion({ messages: [] }), 'timeout');
    expect(Date.now() - started).toBeLessThan(1500);
  });

  test('maps HTTP 429 to rate_limited and other errors to http_error', async () => {
    const limited = createLlmClient(CONFIG, { fetchImpl: async () => jsonResponse(429, {}) });
    await expectLlmError(limited.chatCompletion({ messages: [] }), 'rate_limited');

    const broken = createLlmClient(CONFIG, { fetchImpl: async () => jsonResponse(500, {}) });
    const err = await broken.chatCompletion({ messages: [] }).catch((e) => e);
    expect(err.code).toBe('http_error');
    expect(err.status).toBe(500);
  });

  test('maps connection failures to network_error', async () => {
    const client = createLlmClient(CONFIG, {
      fetchImpl: async () => {
        throw new TypeError('fetch failed');
      },
    });
    await expectLlmError(client.chatCompletion({ messages: [] }), 'network_error');
  });

  test('throws empty_response when the model returns no content', async () => {
    const client = createLlmClient(CONFIG, {
      fetchImpl: async () => jsonResponse(200, { choices: [{ message: { content: '' } }] }),
    });
    await expectLlmError(client.chatCompletion({ messages: [] }), 'empty_response');
  });
});
