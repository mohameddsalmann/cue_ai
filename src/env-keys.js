/**
 * Helper for reading API keys and base URLs from environment variables
 * with fallback for local settings.
 */

try {
  if (typeof process.loadEnvFile === 'function') {
    process.loadEnvFile();
  }
} catch {
  // .env file is optional
}

function getEnvApiKey(provider) {
  if (!provider) return '';
  const p = String(provider).toLowerCase();
  if (p === 'openrouter') {
    return process.env.OPENROUTER_API_KEY || process.env.OPENAI_API_KEY || '';
  }
  if (p === 'custom') {
    return process.env.CUSTOM_API_KEY || process.env.OPENROUTER_API_KEY || process.env.OPENAI_API_KEY || '';
  }
  if (p === 'gemini') {
    return process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '';
  }
  if (p === 'anthropic') {
    return process.env.ANTHROPIC_API_KEY || '';
  }
  if (p === 'openai') {
    return process.env.OPENAI_API_KEY || '';
  }
  if (p === 'groq') {
    return process.env.GROQ_API_KEY || '';
  }
  if (p === 'deepgram') {
    return process.env.DEEPGRAM_API_KEY || '';
  }
  if (p === 'minimax') {
    return process.env.MINIMAX_API_KEY || '';
  }
  if (p === 'azure') {
    return process.env.AZURE_API_KEY || process.env.AZURE_OPENAI_API_KEY || '';
  }
  const envVar = `${p.toUpperCase()}_API_KEY`;
  return process.env[envVar] || '';
}

function getEffectiveApiKey(settings, provider) {
  const keys = (settings && settings.apiKeys) || {};
  const explicitKey = keys[provider];
  if (typeof explicitKey === 'string' && explicitKey.trim()) {
    return explicitKey.trim();
  }
  return getEnvApiKey(provider);
}

module.exports = {
  getEnvApiKey,
  getEffectiveApiKey
};
