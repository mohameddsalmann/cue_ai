const assert = require('node:assert/strict');
const test = require('node:test');
const { createLLM } = require('../src/llm');
const { getEffectiveApiKey, getEnvApiKey } = require('../src/env-keys');

test('resolves OPENROUTER_API_KEY from environment variables', () => {
  const prevKey = process.env.OPENROUTER_API_KEY;
  try {
    process.env.OPENROUTER_API_KEY = 'sk-or-v1-testkey12345';
    assert.equal(getEnvApiKey('openrouter'), 'sk-or-v1-testkey12345');
    assert.equal(getEffectiveApiKey({}, 'openrouter'), 'sk-or-v1-testkey12345');

    const llm = createLLM({
      provider: 'openrouter',
      smart: false,
      apiKeys: {},
      models: { openrouter: { fast: 'openai/gpt-4o-mini', smart: 'anthropic/claude-3.5-sonnet' } }
    });

    assert.equal(llm.ready, true);
    assert.equal(llm.apiKey, 'sk-or-v1-testkey12345');
    assert.equal(llm.baseURL, 'https://openrouter.ai/api/v1');
    assert.equal(llm.model, 'openai/gpt-4o-mini');
  } finally {
    if (prevKey !== undefined) {
      process.env.OPENROUTER_API_KEY = prevKey;
    } else {
      delete process.env.OPENROUTER_API_KEY;
    }
  }
});

test('allows Custom provider to fall back to OPENROUTER_API_KEY when custom key is empty', () => {
  const prevKey = process.env.OPENROUTER_API_KEY;
  const prevBase = process.env.OPENROUTER_BASE_URL;
  try {
    process.env.OPENROUTER_API_KEY = 'sk-or-v1-testkey999';
    delete process.env.OPENROUTER_BASE_URL;

    const llm = createLLM({
      provider: 'custom',
      smart: false,
      apiKeys: { custom: '' },
      models: { custom: { fast: 'meta-llama/llama-3.3-70b-instruct', smart: 'meta-llama/llama-3.3-70b-instruct' } }
    });

    assert.equal(llm.ready, true);
    assert.equal(llm.apiKey, 'sk-or-v1-testkey999');
    assert.equal(llm.baseURL, 'https://openrouter.ai/api/v1');
    assert.equal(llm.model, 'meta-llama/llama-3.3-70b-instruct');
  } finally {
    if (prevKey !== undefined) process.env.OPENROUTER_API_KEY = prevKey;
    else delete process.env.OPENROUTER_API_KEY;
    if (prevBase !== undefined) process.env.OPENROUTER_BASE_URL = prevBase;
    else delete process.env.OPENROUTER_BASE_URL;
  }
});

test('explicit settings key takes priority over environment variable', () => {
  const prevKey = process.env.OPENROUTER_API_KEY;
  try {
    process.env.OPENROUTER_API_KEY = 'sk-or-env-key';
    const llm = createLLM({
      provider: 'openrouter',
      smart: false,
      apiKeys: { openrouter: 'sk-or-settings-key' },
      models: { openrouter: { fast: 'openai/gpt-4o-mini', smart: 'anthropic/claude-3.5-sonnet' } }
    });

    assert.equal(llm.ready, true);
    assert.equal(llm.apiKey, 'sk-or-settings-key');
  } finally {
    if (prevKey !== undefined) process.env.OPENROUTER_API_KEY = prevKey;
    else delete process.env.OPENROUTER_API_KEY;
  }
});
