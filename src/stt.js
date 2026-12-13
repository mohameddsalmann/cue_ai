// Speech-to-text factory. Decoupled from the LLM provider because Anthropic has
// no audio API — we transcribe with whatever audio-capable key is available, and
// fall back across providers. Returns { text, provider } or { text:'', error }.
const { pcmToWav } = require('./wav');
const { formatProviderErrorMessage, isQuotaError, CURRENT_GEMINI_DEFAULT } = require('./llm');
const { getEffectiveApiKey } = require('./env-keys');

const BASE_VOCAB = 'CI/CD, Docker, Kubernetes, Terraform, Jenkins, AWS, Azure, GCP, ' +
  'CodeCommit, CodePipeline, CodeBuild, CodeDeploy, DevOps, SRE, microservices, deployment, ' +
  'pipeline, container, orchestration, Ansible, Prometheus, Grafana, Helm, EKS, ECS, Lambda, ' +
  'S3, EC2, IAM, GitHub Actions, GitLab, Kafka, PostgreSQL, Redis, MongoDB, REST API, gRPC';

function looksLikeHallucination(raw) {
  const trimmed = (raw || '').trim();
  if (!trimmed) return true;
  if (/^[\p{Emoji_Presentation}\p{Extended_Pictographic}\s]+$/u.test(trimmed)) return true;
  const t = trimmed.replace(/[.,!?…]+$/g, '').trim().toLowerCase();
  const artifacts = new Set([
    'thank you', 'thank you very much', 'thank you for watching', 'thanks for watching',
    'please subscribe', 'like and subscribe', 'bye-bye', 'bye bye', 'bye', 'you', 'okay'
  ]);
  return artifacts.has(t);
}

function buildVocabPrompt(settings) {
  const s = settings || {};
  const text = [s.customRoleTitle || '', s.jobDescription || '', s.resumeText || ''].join(' ');
  const proper = Array.from(new Set(text.match(/\b([A-Z][a-zA-Z0-9+.#]{2,}|[A-Z]{2,6})\b/g) || []));
  const parts = [];
  if (proper.length) parts.push(proper.slice(0, 60).join(', '));
  // Only append generic tech vocab if user has no domain terms or mentions engineering/cloud terms
  if (!proper.length || /\b(aws|azure|gcp|eks|ecs|kubernetes|docker|terraform|devops|sre|ci\/cd|api|sql|python|node|react)\b/i.test(text)) {
    parts.push(BASE_VOCAB);
  }
  let prompt = parts.join(', ');
  if (prompt.length > 850) prompt = prompt.slice(0, 850);
  return prompt;
}

async function transcribeOpenAI(apiKey, wav, model, baseURL, prompt) {
  const OpenAI = require('openai');
  const toFile = OpenAI.toFile || require('openai/uploads').toFile;
  const client = new OpenAI({ apiKey, baseURL });
  const file = await toFile(wav, 'audio.wav', { type: 'audio/wav' });
  const res = await client.audio.transcriptions.create({
    file,
    model: model || 'whisper-1',
    language: 'en',
    temperature: 0,
    prompt: prompt || ''
  });
  return (res.text || '').trim();
}

async function transcribeOpenRouter(apiKey, wav, model, baseURL, vocabPrompt, fetchImpl) {
  const endpointBase = String(baseURL || process.env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1').replace(/\/+$/, '');
  const url = `${endpointBase}/audio/transcriptions`;
  const doFetch = fetchImpl || globalThis.fetch;
  const resolvedModel = model || 'microsoft/mai-transcribe-2';
  const supportsPrompt = /whisper/i.test(resolvedModel);

  const runRequest = async (includePrompt) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const body = {
        model: resolvedModel,
        input_audio: {
          data: wav.toString('base64'),
          format: 'wav'
        }
      };
      if (includePrompt && vocabPrompt) body.prompt = vocabPrompt;
      const res = await doFetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${apiKey}`
        },
        body: JSON.stringify(body),
        signal: controller.signal
      });
      if (!res.ok) {
        let detail = `${res.status} ${res.statusText || 'OpenRouter STT error'}`.trim();
        let code = null;
        try {
          const errJson = await res.json();
          const msg = errJson && errJson.error && errJson.error.message;
          if (msg) detail = msg;
          if (errJson && errJson.error && errJson.error.code) code = errJson.error.code;
        } catch (_) {
          try {
            const txt = await res.text();
            if (txt) detail = txt.slice(0, 240);
          } catch (__) { /* ignore */ }
        }
        const err = new Error(detail);
        err.status = res.status;
        if (code) err.code = code;
        throw err;
      }
      const data = await res.json();
      const text = typeof data === 'string'
        ? data
        : (data && (data.text || data.transcript || (data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content))) || '';
      return String(text).trim();
    } catch (err) {
      if (err && err.name === 'AbortError') {
        const timeoutErr = new Error('OpenRouter transcription timed out (12s).');
        timeoutErr.code = 'ETIMEDOUT';
        throw timeoutErr;
      }
      throw err;
    } finally {
      clearTimeout(timeout);
    }
  };

  try {
    return await runRequest(supportsPrompt);
  } catch (err) {
    if (supportsPrompt && vocabPrompt && err && err.status === 400) {
      return await runRequest(false);
    }
    throw err;
  }
}

async function transcribeGemini(apiKey, wav) {
  const { GoogleGenAI } = require('@google/genai');
  const ai = new GoogleGenAI({ apiKey });
  const res = await ai.models.generateContent({
    model: CURRENT_GEMINI_DEFAULT,
    contents: [{ role: 'user', parts: [
      { text: 'Transcribe this audio verbatim. Return only the spoken words with no commentary. If there is no clear speech, return an empty response.' },
      { inlineData: { mimeType: 'audio/wav', data: wav.toString('base64') } }
    ] }]
  });
  return ((res && res.text) || '').trim();
}

function createSTT(settings) {
  const openaiKey = getEffectiveApiKey(settings, 'openai');
  const groqKey = getEffectiveApiKey(settings, 'groq');
  const geminiKey = getEffectiveApiKey(settings, 'gemini');
  const openrouterKey = getEffectiveApiKey(settings, 'openrouter');
  const selectedProvider = settings.sttProvider || 'auto';
  const vocabPrompt = buildVocabPrompt(settings);
  const chain = [];
  if ((selectedProvider === 'auto' || selectedProvider === 'openai') && openaiKey) {
    chain.push({ p: 'openai', fn: (wav) => transcribeOpenAI(openaiKey, wav, settings.sttModel, undefined, vocabPrompt) });
  }
  if ((selectedProvider === 'auto' || selectedProvider === 'openrouter') && openrouterKey) {
    const openrouterModel = (!settings.sttModel || settings.sttModel === 'qwen/qwen3-asr-flash-2026-02-10')
      ? 'microsoft/mai-transcribe-2'
      : settings.sttModel;
    chain.push({ p: 'openrouter', fn: (wav) => transcribeOpenRouter(openrouterKey, wav, openrouterModel, process.env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1', vocabPrompt, settings._fetch) });
  }
  if ((selectedProvider === 'auto' || selectedProvider === 'groq') && groqKey) {
    chain.push({ p: 'groq', fn: (wav) => transcribeOpenAI(groqKey, wav, 'whisper-large-v3-turbo', 'https://api.groq.com/openai/v1', vocabPrompt) });
  }
  if ((selectedProvider === 'auto' || selectedProvider === 'gemini') && geminiKey) {
    chain.push({ p: 'gemini', fn: (wav) => transcribeGemini(geminiKey, wav) });
  }
  if (openaiKey && chain.length > 1 && chain.some(c => c.p === 'openai')) chain.unshift(chain.splice(chain.findIndex((c) => c.p === 'openai'), 1)[0]);

  let disabledUntil = 0;
  let lastProvider = null;

  return {
    available: chain.length > 0,
    providers: chain.map((c) => c.p),
    async transcribe(pcm) {
      if (!chain.length || !pcm || pcm.length < 3200) return { text: '' };
      const now = Date.now();
      if (disabledUntil && now < disabledUntil) return { text: '', error: { provider: lastProvider, message: `Temporary ${lastProvider || 'provider'} quota or rate-limit; waiting 30s before retrying.` } };
      const wav = pcmToWav(pcm, 16000, 1);
      let lastErr = null;
      for (const c of chain) {
        try {
          const text = await c.fn(wav);
          disabledUntil = 0;
          lastProvider = c.p;
          if (looksLikeHallucination(text)) return { text: '', provider: c.p };
          return { text, provider: c.p };
        } catch (e) {
          // Shares detection/wording with the LLM error path (src/llm.js) so a
          // 404 (dead/misspelled model) or 429 (quota) reads the same whether it
          // came from a chat request or a transcription request.
          const quota = isQuotaError(e);
          const message = formatProviderErrorMessage(e, c.p);
          lastErr = { status: e && e.status, code: e && e.code, message, provider: c.p };
          if (quota) {
            lastProvider = c.p;
            disabledUntil = now + 30000;
            break;
          }
        }
      }
      return { text: '', error: lastErr };
    }
  };
}

module.exports = { createSTT, looksLikeHallucination, buildVocabPrompt, transcribeOpenRouter };
