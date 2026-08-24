const test = require('node:test');
const assert = require('node:assert/strict');

const { createSTT } = require('../src/stt');

test('keeps Custom chat credentials separate from speech-to-text providers', async () => {
  const prevEnvKey = process.env.OPENROUTER_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
  try {
    const speechToText = createSTT({
      apiKeys: {
        custom: 'gateway-token'
      }
    });

    assert.equal(speechToText.available, false);
    assert.deepEqual(speechToText.providers, []);
    assert.deepEqual(await speechToText.transcribe(Buffer.alloc(6400)), { text: '' });
  } finally {
    if (prevEnvKey !== undefined) process.env.OPENROUTER_API_KEY = prevEnvKey;
  }
});

