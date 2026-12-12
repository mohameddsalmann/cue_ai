const assert = require('node:assert/strict');
const test = require('node:test');
const { createSTT } = require('../src/stt');
const { createStreamingSTT } = require('../src/stt-streaming');

const callbacks = {
  onTranscript() {},
  onInterim() {},
  onError() {},
  onStatusChange() {}
};

test('explicit local mode never constructs a cloud fallback', () => {
  const settings = {
    sttProvider: 'local',
    apiKeys: { openai: 'openai-key', gemini: 'gemini-key', deepgram: 'deepgram-key' }
  };
  assert.equal(createSTT(settings).available, false);
  assert.deepEqual(createStreamingSTT(settings, 'you', callbacks), {
    type: 'batch',
    provider: 'local',
    instance: null
  });
});

test('explicit cloud selection does not cross-fallback to another provider', () => {
  const openai = createSTT({
    sttProvider: 'openai',
    apiKeys: { openai: 'openai-key', gemini: 'gemini-key', openrouter: 'openrouter-key' }
  });
  const gemini = createSTT({
    sttProvider: 'gemini',
    apiKeys: { openai: 'openai-key', gemini: 'gemini-key', openrouter: 'openrouter-key' }
  });
  const openrouter = createSTT({
    sttProvider: 'openrouter',
    apiKeys: { openai: 'openai-key', gemini: 'gemini-key', openrouter: 'openrouter-key' }
  });
  assert.deepEqual(openai.providers, ['openai']);
  assert.deepEqual(gemini.providers, ['gemini']);
  assert.deepEqual(openrouter.providers, ['openrouter']);
});

test('explicit openrouter mode routes createStreamingSTT to batch mode', () => {
  const settings = {
    sttProvider: 'openrouter',
    apiKeys: { openrouter: 'sk-or-v1-testkey' }
  };
  assert.equal(createSTT(settings).available, true);
  assert.deepEqual(createSTT(settings).providers, ['openrouter']);
  assert.deepEqual(createStreamingSTT(settings, 'you', callbacks), {
    type: 'batch',
    provider: 'openrouter',
    instance: null
  });
});

test('auto provider selection includes openrouter when key is available', () => {
  const stt = createSTT({
    sttProvider: 'auto',
    apiKeys: { openrouter: 'sk-or-v1-testkey' }
  });
  assert.equal(stt.available, true);
  assert.deepEqual(stt.providers, ['openrouter']);
});

test('createStreamingSTT resolves openrouter key from environment variable, not only from apiKeys', () => {
  const prevKey = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = 'sk-or-env-key';
  try {
    // settings.apiKeys.openrouter is empty — key comes from process.env
    const settings = {
      sttProvider: 'auto',
      apiKeys: { openai: '', deepgram: '', openrouter: '', gemini: '' }
    };
    const result = createStreamingSTT(settings, 'them', callbacks);
    assert.equal(result.type, 'batch');
    assert.equal(result.provider, 'openrouter',
      'should detect openrouter via OPENROUTER_API_KEY env var even when apiKeys.openrouter is empty');
  } finally {
    if (prevKey !== undefined) process.env.OPENROUTER_API_KEY = prevKey;
    else delete process.env.OPENROUTER_API_KEY;
  }
});

test('DeepgramStreamingSTT strips deepgram/ prefix from model name', () => {
  const settings = {
    sttProvider: 'deepgram',
    sttModel: 'deepgram/nova-3',
    apiKeys: { deepgram: 'dg-test-key' }
  };
  const stream = createStreamingSTT(settings, 'them', callbacks);
  assert.equal(stream.type, 'streaming');
  assert.equal(stream.instance.model, 'nova-3');
});

test('OpenRouter STT defaults to microsoft/mai-transcribe-2 and migrates legacy qwen model', () => {
  const fs = require('node:fs');
  const path = require('node:path');

  const storeSource = fs.readFileSync(path.join(__dirname, '..', 'src/store.js'), 'utf8');
  assert.ok(storeSource.includes("sttModel: 'microsoft/mai-transcribe-2'"), 'store.js should default to microsoft/mai-transcribe-2');
  assert.ok(!storeSource.includes("sttModel: 'qwen/qwen3-asr-flash-2026-02-10'"), 'store.js default should not be qwen');

  const htmlSource = fs.readFileSync(path.join(__dirname, '..', 'renderer/index.html'), 'utf8');
  assert.ok(htmlSource.includes('value="microsoft/mai-transcribe-2"'), 'renderer/index.html should include microsoft/mai-transcribe-2 option');
  assert.ok(!htmlSource.includes('value="qwen/qwen3-asr-flash-2026-02-10"'), 'renderer/index.html should not include legacy qwen option');

  const sttSource = fs.readFileSync(path.join(__dirname, '..', 'src/stt.js'), 'utf8');
  assert.ok(sttSource.includes("'microsoft/mai-transcribe-2'"), 'src/stt.js should use microsoft/mai-transcribe-2 as openrouter default');

  const stt = createSTT({
    sttProvider: 'openrouter',
    sttModel: 'qwen/qwen3-asr-flash-2026-02-10',
    apiKeys: { openrouter: 'test-key' }
  });
  assert.equal(stt.available, true);
  assert.deepEqual(stt.providers, ['openrouter']);
});

