const assert = require('node:assert/strict');
const test = require('node:test');
const { createSTT, transcribeOpenRouter } = require('../src/stt');

test('transcribeOpenRouter sends JSON input_audio payload to OpenRouter transcriptions endpoint', async () => {
  let capturedUrl = null;
  let capturedInit = null;
  const fakeFetch = async (url, init) => {
    capturedUrl = url;
    capturedInit = init;
    return {
      ok: true,
      async json() { return { text: 'How do you handle distributed locking?' }; }
    };
  };

  const wav = Buffer.from('RIFFtestwav');
  const text = await transcribeOpenRouter(
    'sk-or-v1-secret',
    wav,
    'microsoft/mai-transcribe-2',
    'https://openrouter.ai/api/v1',
    'Redis, Kafka',
    fakeFetch
  );

  assert.equal(text, 'How do you handle distributed locking?');
  assert.equal(capturedUrl, 'https://openrouter.ai/api/v1/audio/transcriptions');
  assert.equal(capturedInit.method, 'POST');
  assert.equal(capturedInit.headers.Authorization, 'Bearer sk-or-v1-secret');
  assert.equal(capturedInit.headers['Content-Type'], 'application/json');

  const body = JSON.parse(capturedInit.body);
  assert.equal(body.model, 'microsoft/mai-transcribe-2');
  assert.equal(body.input_audio.format, 'wav');
  assert.equal(body.input_audio.data, wav.toString('base64'));
  assert.equal(body.prompt, undefined, 'non-whisper OpenRouter models should not receive unsupported top-level prompt');
});

test('createSTT with openrouter filters hallucination artifacts and maps HTTP errors cleanly', async () => {
  const sttOk = createSTT({
    sttProvider: 'openrouter',
    sttModel: 'microsoft/mai-transcribe-2',
    apiKeys: { openrouter: 'sk-or-v1-key' },
    _fetch: async () => ({
      ok: true,
      async json() { return { text: 'Thank you for watching.' }; }
    })
  });
  const hallRes = await sttOk.transcribe(Buffer.alloc(6400, 1));
  assert.equal(hallRes.text, '');
  assert.equal(hallRes.provider, 'openrouter');

  const sttErr = createSTT({
    sttProvider: 'openrouter',
    sttModel: 'microsoft/mai-transcribe-2',
    apiKeys: { openrouter: 'sk-or-v1-key' },
    _fetch: async () => ({
      ok: false,
      status: 429,
      statusText: 'Too Many Requests',
      async json() { return { error: { message: 'Rate limit exceeded' } }; }
    })
  });
  const errRes = await sttErr.transcribe(Buffer.alloc(6400, 1));
  assert.equal(errRes.text, '');
  assert.equal(errRes.error.provider, 'openrouter');
  assert.equal(errRes.error.status, 429);
  assert.match(errRes.error.message, /429|quota/i);
});
