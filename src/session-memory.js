// session-memory.js
// Lightweight, deterministic context-engineering & memory layer for stateless LLMs.
// Keeps track of prior Q&A turns and summarizes older meeting conversation so
// every LLM call gets: (1) Role Template, (2) Candidate CV/JD, (3) Earlier Meeting
// Memory, (4) Recent Live Dialogue, and (5) Isolated Current Question — fast,
// bounded in tokens, and strictly focused on answering the newest question.

const { detectCategory, buildInterviewContext } = require('./interview-context');
const { buildRolePromptBlock } = require('./prompt-templates');

const DEFAULT_MAX_QA_MEMORY = 8;
const DEFAULT_RECENT_TURNS = 10;
const MAX_SUMMARY_CHARS = 900;
const MAX_QA_BLOCK_CHARS = 2200;

function clip(text, limit) {
  const s = String(text || '').trim().replace(/\s+/g, ' ');
  if (!s || s.length <= limit) return s;
  return s.slice(0, limit).trimEnd() + '…';
}

/**
 * Extract the most recent interviewer question or explicit typed user question,
 * cleanly separated from older conversation history.
 */
function extractCurrentQuestion(transcript = [], userText = '') {
  const typed = String(userText || '').trim();
  if (typed) return typed;
  if (!Array.isArray(transcript) || !transcript.length) return '';

  // Walk backwards from the newest turn to gather the interviewer's latest
  // contiguous question/statement without gluing a previous question asked
  // earlier in Meet-only mode (when no 'you' mic turns separate them).
  const QUESTION_GAP_MS = 12000;
  const latestThem = [];
  let lastIncludedTs = null;
  for (let i = transcript.length - 1; i >= 0; i--) {
    const turn = transcript[i];
    if (!turn || !turn.text || !turn.text.trim()) continue;
    if (turn.channel === 'them') {
      const txt = turn.text.trim();
      if (latestThem.length > 0) {
        const hasTimestamps = typeof lastIncludedTs === 'number' && typeof turn.ts === 'number';
        if (hasTimestamps && (lastIncludedTs - turn.ts) > QUESTION_GAP_MS) break;
        if (/\?$/.test(txt)) break;
      }
      latestThem.unshift(txt);
      if (typeof turn.ts === 'number') lastIncludedTs = turn.ts;
      if (latestThem.length >= 3) break;
    } else if (latestThem.length > 0) {
      break;
    }
  }

  if (latestThem.length) return latestThem.join(' ');

  // Fallback: if only 'you' turns exist, return the most recent turn.
  for (let i = transcript.length - 1; i >= 0; i--) {
    const turn = transcript[i];
    if (turn && turn.text && turn.text.trim()) return turn.text.trim();
  }
  return '';
}

/**
 * Deterministic, zero-latency rolling summary of older transcript turns that
 * fall outside the verbatim recent window. Extracts key topics and prior
 * questions without requiring an extra LLM round-trip.
 */
function summarizeOlderTranscript(transcript = [], recentWindow = DEFAULT_RECENT_TURNS) {
  if (!Array.isArray(transcript) || transcript.length <= recentWindow) return '';
  const older = transcript.slice(0, transcript.length - recentWindow);
  if (!older.length) return '';

  const bullets = [];
  let totalChars = 0;

  // Walk from newest older turn backward so the most relevant earlier context wins.
  for (let i = older.length - 1; i >= 0; i--) {
    const t = older[i];
    if (!t || !t.text || t.text.trim().length < 8) continue;
    const prefix = t.channel === 'them' ? 'Interviewer' : 'Candidate';
    const line = `- ${prefix}: ${clip(t.text, 110)}`;
    if (totalChars + line.length + 1 > MAX_SUMMARY_CHARS) break;
    bullets.unshift(line);
    totalChars += line.length + 1;
    if (bullets.length >= 8) break;
  }

  return bullets.join('\n');
}

class SessionMemory {
  constructor(options = {}) {
    this.maxQaItems = options.maxQaItems || DEFAULT_MAX_QA_MEMORY;
    this.qaHistory = [];
  }

  recordExchange({ question, answer, category = 'general', mode = 'say' } = {}) {
    const cleanAnswer = clip(answer, 420);
    if (!cleanAnswer) return;
    const cleanQuestion = clip(question, 180) || `(${mode})`;
    this.qaHistory.push({
      question: cleanQuestion,
      answer: cleanAnswer,
      category,
      mode,
      ts: Date.now()
    });
    if (this.qaHistory.length > this.maxQaItems) {
      this.qaHistory.splice(0, this.qaHistory.length - this.maxQaItems);
    }
  }

  formatQaMemory(limit = 5) {
    if (!this.qaHistory.length) return '';
    const recent = this.qaHistory.slice(-limit);
    const lines = [];
    let chars = 0;
    for (let i = recent.length - 1; i >= 0; i--) {
      const item = recent[i];
      const entry = `- Q (${item.category}): ${item.question}\n  A: ${item.answer}`;
      if (chars + entry.length + 1 > MAX_QA_BLOCK_CHARS) break;
      lines.unshift(entry);
      chars += entry.length + 1;
    }
    return lines.join('\n');
  }

  getHistory() {
    return this.qaHistory.slice();
  }

  clear() {
    this.qaHistory.length = 0;
  }
}

/**
 * Assemble a complete, context-engineered packet for an LLM request.
 * Separates static candidate profile, compressed meeting memory, recent dialogue,
 * role-specific prompt template, and the isolated current question.
 */
function buildContextPacket({ settings = {}, mode = 'say', transcript = [], userText = '', memory = null } = {}) {
  if (mode === 'leetcode') {
    return {
      category: null,
      roleId: null,
      roleLabel: null,
      currentQuestion: String(userText || '').trim(),
      contextBlock: null,
      memoryBlock: ''
    };
  }

  const currentQuestion = extractCurrentQuestion(transcript, userText);
  // Detect category primarily from the current question, falling back to recent transcript.
  const questionProbe = currentQuestion
    ? [{ channel: 'them', text: currentQuestion }]
    : (transcript || []);
  let category = detectCategory(questionProbe);
  if (category === 'general' && transcript && transcript.length) {
    category = detectCategory(transcript);
  }

  const interviewContext = buildInterviewContext(settings, mode, questionProbe.length ? questionProbe : transcript) || '';
  const olderSummary = summarizeOlderTranscript(transcript, DEFAULT_RECENT_TURNS);
  const qaMemory = memory && typeof memory.formatQaMemory === 'function' ? memory.formatQaMemory(5) : '';

  const memoryParts = [];
  if (olderSummary) {
    memoryParts.push('Earlier Meeting Summary:\n' + olderSummary);
  }
  if (qaMemory) {
    memoryParts.push('Previous Q&A Already Covered (keep consistent, do NOT repeat unless asked):\n' + qaMemory);
  }
  const memoryBlock = memoryParts.join('\n\n');

  const recentVerbatim = (transcript || [])
    .slice(-DEFAULT_RECENT_TURNS)
    .map((t) => (t.channel === 'them' ? 'Them: ' : 'You: ') + t.text)
    .join('\n');

  const rolePrompt = buildRolePromptBlock({
    settings,
    category,
    question: currentQuestion,
    cv: settings.resumeText || '',
    jd: settings.jobDescription || '',
    memory: memoryBlock,
    transcript: recentVerbatim
  });

  const sections = [rolePrompt.block];
  if (interviewContext) sections.push(interviewContext);
  if (memoryBlock) sections.push('=== Meeting Memory ===\n' + memoryBlock);

  sections.push(
    '=== Strict Question Focus & Anti-Hallucination ===\n' +
    '1. Answer ONLY the newest question/follow-up below. If the interviewer drills into a specific step or point from an earlier answer in Meeting Memory, zoom directly into THAT exact part without repeating the whole earlier answer.\n' +
    '2. ANTI-HALLUCINATION: Never invent companies, dates, metrics, tools, certifications, or past projects that are not in the CV or Meeting Memory. Stay factually accurate.\n' +
    '3. RIGHT-SIZED & HUMANIZED: Match answer length to the question — concise for simple questions, clear and thorough (no fluff, no over-engineering) for specific/deep questions. Sound like a real, articulate person speaking naturally in a meeting.'
  );

  return {
    category,
    roleLabel: rolePrompt.roleLabel,
    domainTerms: rolePrompt.domainTerms,
    currentQuestion,
    memoryBlock,
    contextBlock: sections.join('\n\n')
  };
}

module.exports = {
  SessionMemory,
  extractCurrentQuestion,
  summarizeOlderTranscript,
  buildContextPacket
};
