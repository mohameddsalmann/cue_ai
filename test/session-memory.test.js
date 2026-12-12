const assert = require('node:assert/strict');
const test = require('node:test');
const {
  SessionMemory,
  extractCurrentQuestion,
  summarizeOlderTranscript,
  buildContextPacket
} = require('../src/session-memory');
const { MODES } = require('../src/prompts');

test('extractCurrentQuestion isolates the latest contiguous interviewer turn block', () => {
  const transcript = [
    { channel: 'them', text: 'Tell me about yourself.' },
    { channel: 'you', text: 'I am an IT Business Analyst with 4 years of experience.' },
    { channel: 'them', text: 'You mentioned running UAT in that rollout plan —' },
    { channel: 'them', text: 'how specifically would you handle blocker defects right before go-live?' }
  ];
  assert.equal(
    extractCurrentQuestion(transcript, ''),
    'You mentioned running UAT in that rollout plan — how specifically would you handle blocker defects right before go-live?'
  );
  assert.equal(extractCurrentQuestion(transcript, 'Explicit typed question?'), 'Explicit typed question?');
});

test('SessionMemory records bounded Q&A history and clears cleanly', () => {
  const memory = new SessionMemory({ maxQaItems: 3 });
  for (let i = 1; i <= 5; i++) {
    memory.recordExchange({
      question: `Question ${i}`,
      answer: `Answer ${i}`,
      category: 'technical',
      mode: 'say'
    });
  }
  const history = memory.getHistory();
  assert.equal(history.length, 3);
  assert.equal(history[0].question, 'Question 3');
  assert.equal(history[2].question, 'Question 5');

  const formatted = memory.formatQaMemory(3);
  assert.match(formatted, /Question 5/);
  assert.match(formatted, /Answer 5/);

  memory.clear();
  assert.equal(memory.getHistory().length, 0);
  assert.equal(memory.formatQaMemory(), '');
});

test('summarizeOlderTranscript summarizes turns beyond the recent verbatim window', () => {
  const transcript = [];
  for (let i = 1; i <= 15; i++) {
    transcript.push({ channel: i % 2 ? 'them' : 'you', text: `Turn number ${i} discussing ERP migration requirements.` });
  }
  const summary = summarizeOlderTranscript(transcript, 10);
  assert.match(summary, /Turn number 1/);
  assert.match(summary, /Turn number 5/);
  assert.ok(!summary.includes('Turn number 15'));
});

test('buildContextPacket preserves prior plan memory and focuses strictly on a specific follow-up question', () => {
  const memory = new SessionMemory();
  memory.recordExchange({
    question: 'Walk me through your rollout plan for the new CRM',
    answer: 'Phase 1 is stakeholder workshops and BRD sign-off, Phase 2 is Jira sprint backlog & data migration, Phase 3 is UAT sign-off and phased go-live.',
    category: 'situational',
    mode: 'meet'
  });

  const transcript = [
    { channel: 'them', text: 'Walk me through your rollout plan for the new CRM?', ts: 1000 },
    { channel: 'them', text: 'In Phase 3 UAT specifically, how would you prioritize blocker defects before go-live?', ts: 30000 }
  ];

  const packet = buildContextPacket({
    settings: {
      customRoleTitle: 'IT Business Analyst',
      resumeText: 'Sara Ali\nExperience\nIT Business Analyst at FinCorp.',
      jobDescription: 'IT Business Analyst owning BRD, FRD, Jira backlog, and UAT sign-off.'
    },
    mode: 'meet',
    transcript,
    memory
  });

  assert.equal(packet.roleLabel, 'IT Business Analyst');
  assert.equal(packet.currentQuestion, 'In Phase 3 UAT specifically, how would you prioritize blocker defects before go-live?');
  assert.match(packet.contextBlock, /Role Prompt Template \(IT Business Analyst/);
  assert.match(packet.contextBlock, /FinCorp/);
  assert.match(packet.contextBlock, /Phase 3 is UAT sign-off/);
  assert.match(packet.contextBlock, /ANTI-HALLUCINATION/i);
  assert.match(packet.contextBlock, /HUMANIZED/i);

  const prompt = MODES.meet.build({ transcript, currentQuestion: packet.currentQuestion });
  assert.match(prompt, /CURRENT QUESTION TO ANSWER:/);
});

test('buildContextPacket returns null contextBlock for leetcode mode', () => {
  const packet = buildContextPacket({
    settings: { customRoleTitle: 'Data Scientist', resumeText: 'Jane Doe' },
    mode: 'leetcode',
    transcript: []
  });
  assert.equal(packet.contextBlock, null);
  assert.equal(packet.category, null);
});
