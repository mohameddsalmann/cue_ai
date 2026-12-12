// prompt-templates.js
// Universal, role-agnostic Prompt Template Converter.
// Works for ANY profession (IT Business Analyst, Data Scientist, HR Manager,
// Accountant, Marketing Lead, Civil Engineer, Software Engineer, etc.).
// Instead of locking users into hardcoded tech presets, it takes whatever the
// user enters in the UI (Role Title, Job Description, CV, Interview Prep) and
// automatically compiles a clean, LLM-ready prompt template tailored to THEIR
// role and the exact question being asked.

const MAX_CUSTOM_TEMPLATE_CHARS = 3000;

const DEFAULT_CATEGORY_GUIDES = {
  behavioral: 'Use a grounded STAR structure (Situation -> Task -> Action -> Result) strictly from real experiences in the CV or STAR stories. Never fabricate past projects or fake numbers.',
  motivation: 'Connect concrete facts from the candidate\'s actual background to what this specific role and company require.',
  situational: 'Lay out a clear, practical plan tailored to this role: clarify objective/constraints -> concrete steps -> key trade-offs -> how you verify success.',
  experience: 'Reference the real roles, projects, deliverables, and outcomes explicitly present in the candidate\'s CV.',
  compensation: 'State the target range calmly and directly without over-explaining.',
  technical: 'Give an accurate, domain-specific explanation first, then tie it to a concrete real-world example or practical trade-off relevant to this role.',
  general: 'Give a direct, accurate, natural first-person answer focused strictly on what was just asked.'
};

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'your', 'will', 'have',
  'are', 'our', 'you', 'all', 'not', 'but', 'can', 'has', 'was', 'were', 'been',
  'about', 'into', 'over', 'such', 'their', 'they', 'them', 'then', 'than',
  'more', 'most', 'very', 'work', 'working', 'team', 'teams', 'role', 'position',
  'company', 'experience', 'years', 'strong', 'skills', 'ability', 'including',
  'across', 'using', 'based', 'ensure', 'support', 'business', 'summary',
  'education', 'projects', 'responsibilities', 'requirements', 'qualifications'
]);

/**
 * Derive the user's target role title strictly from their own input:
 * 1) Explicit Role Title field (customRoleTitle)
 * 2) Explicit title line in Job Description (e.g. "Role: IT Business Analyst" or first short heading)
 * 3) Neutral fallback ("Target Role")
 */
function extractRoleTitle(settings = {}) {
  const explicit = String(settings.customRoleTitle || '').trim();
  if (explicit) return explicit;

  const jd = String(settings.jobDescription || '').trim();
  if (jd) {
    const labeled = /^(?:job\s*title|title|role|position)\s*[:\-]\s*(.+)$/im.exec(jd);
    if (labeled && labeled[1] && labeled[1].trim().length <= 80) {
      return labeled[1].trim();
    }
    const firstLine = jd.split(/\r?\n/).map((l) => l.trim()).find((l) => l.length >= 3 && l.length <= 70);
    if (firstLine && !/[.!?]$/.test(firstLine) && firstLine.split(/\s+/).length <= 8) {
      return firstLine.replace(/^#+\s*/, '').trim();
    }
  }

  return 'Target Role';
}

/**
 * Extract domain terms & key concepts dynamically from the user's own
 * Role Title, Job Description, and CV — works for ANY field without
 * hardcoding tech-only job lists.
 */
function extractDomainTerms(settings = {}, maxTerms = 18) {
  const combined = [
    settings.customRoleTitle || '',
    settings.jobDescription || '',
    settings.resumeText || ''
  ].join('\n');

  if (!combined.trim()) return [];

  const counts = new Map();
  const display = new Map();

  // Acronyms & domain terms (e.g. BRD, FRD, UAT, KPI, SQL, IFRS, PMP, CRM, Python, Jira)
  const matches = combined.match(/\b(?:[A-Z]{2,6}|[A-Z][a-zA-Z0-9+.#/-]{2,})\b/g) || [];
  for (const raw of matches) {
    const clean = raw.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9+#]+$/g, '');
    if (clean.length < 2) continue;
    const key = clean.toLowerCase();
    if (STOP_WORDS.has(key) || /^\d+$/.test(key)) continue;
    counts.set(key, (counts.get(key) || 0) + 1);
    if (!display.has(key)) display.set(key, clean);
  }

  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, maxTerms)
    .map(([k]) => display.get(k));
}

function getCategoryGuide(category) {
  return DEFAULT_CATEGORY_GUIDES[category || 'general'] || DEFAULT_CATEGORY_GUIDES.general;
}

/**
 * Automatically compiles whatever the user typed in Settings (any profession)
 * into a clean, reusable LLM prompt template with variables.
 */
function compilePromptTemplate(settings = {}) {
  const roleLabel = extractRoleTitle(settings);
  const terms = extractDomainTerms(settings, 14);
  const lines = [
    `Role Perspective: Answer in first person as a candidate interviewing for ${roleLabel}.`,
    'Question Type: {{category}}',
    'Answer Strategy: {{strategy}}'
  ];
  if (terms.length) {
    lines.push(`Relevant Domain Vocabulary (use naturally only when relevant): ${terms.join(', ')}`);
  }
  lines.push(
    'Anti-Hallucination: Use ONLY real facts, tools, companies, and outcomes from the candidate CV/background or meeting memory. Never invent past stories, metrics, or credentials.',
    'Precision & Depth: Answer ONLY the newest question (or the exact follow-up detail asked). Match length to the question — concise for simple questions, clear and thorough without over-engineering for deep or specific questions.',
    'Humanized Delivery: Sound like a calm, sharp human speaking naturally in a live meeting — never robotic or like an AI essay.'
  );
  return lines.join('\n');
}

function renderTemplate(templateString, variables = {}) {
  const raw = String(templateString || '').slice(0, MAX_CUSTOM_TEMPLATE_CHARS);
  return raw.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, key) => {
    const val = variables[key];
    return val === undefined || val === null ? '' : String(val);
  }).trim();
}

function buildRolePromptBlock({ settings = {}, category = 'general', question = '', cv = '', jd = '', memory = '', transcript = '' } = {}) {
  const roleLabel = extractRoleTitle(settings);
  const domainTerms = extractDomainTerms(settings, 14);
  const strategy = getCategoryGuide(category);
  const customTemplate = typeof settings.promptTemplate === 'string' ? settings.promptTemplate.trim() : '';

  const vars = {
    role: roleLabel,
    category: category || 'general',
    domain_terms: domainTerms.join(', '),
    strategy,
    question: question || '',
    cv: cv || '',
    jd: jd || '',
    memory: memory || '',
    transcript: transcript || ''
  };

  const activeTemplate = customTemplate || compilePromptTemplate(settings);
  const rendered = renderTemplate(activeTemplate, vars);

  return {
    roleLabel,
    domainTerms,
    category: category || 'general',
    isCustomTemplate: Boolean(customTemplate),
    block: `=== Role Prompt Template (${roleLabel} · ${category || 'general'}) ===\n${rendered}`
  };
}

module.exports = {
  MAX_CUSTOM_TEMPLATE_CHARS,
  DEFAULT_CATEGORY_GUIDES,
  extractRoleTitle,
  extractDomainTerms,
  getCategoryGuide,
  compilePromptTemplate,
  renderTemplate,
  buildRolePromptBlock
};
