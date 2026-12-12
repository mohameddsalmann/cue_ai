const assert = require('node:assert/strict');
const test = require('node:test');
const {
  extractRoleTitle,
  extractDomainTerms,
  compilePromptTemplate,
  renderTemplate,
  buildRolePromptBlock
} = require('../src/prompt-templates');

test('extractRoleTitle works for any profession from explicit title or JD heading', () => {
  assert.equal(extractRoleTitle({ customRoleTitle: 'IT Business Analyst' }), 'IT Business Analyst');
  assert.equal(extractRoleTitle({ jobDescription: 'Role: Senior Financial Analyst\nOwn IFRS reporting and budgeting.' }), 'Senior Financial Analyst');
  assert.equal(extractRoleTitle({ jobDescription: 'Supply Chain Operations Manager\nManage regional logistics.' }), 'Supply Chain Operations Manager');
  assert.equal(extractRoleTitle({}), 'Target Role');
});

test('extractDomainTerms pulls vocabulary dynamically from user JD and CV without tech lock-in', () => {
  const baTerms = extractDomainTerms({
    customRoleTitle: 'IT Business Analyst',
    jobDescription: 'Write BRD, FRD, Jira user stories, UAT plans, and stakeholder sign-off workflows.',
    resumeText: 'Led ERP migration, BPMN process mapping, and PowerBI KPI dashboards.'
  });
  assert.ok(baTerms.includes('BRD'));
  assert.ok(baTerms.includes('UAT'));
  assert.ok(baTerms.includes('Jira'));
  assert.ok(!baTerms.includes('Kubernetes'));
});

test('two users in completely different professions get tailored prompt templates from their own input', () => {
  const ba = buildRolePromptBlock({
    settings: {
      customRoleTitle: 'IT Business Analyst',
      jobDescription: 'Gather stakeholder requirements, write BRD and FRD, coordinate UAT in Jira.',
      resumeText: 'IT Business Analyst with 4 years in ERP and CRM implementations.'
    },
    category: 'situational',
    question: 'How would you handle conflicting stakeholder requirements?'
  });

  const ds = buildRolePromptBlock({
    settings: {
      customRoleTitle: 'Data Scientist',
      jobDescription: 'Build churn prediction models in Python, run A/B experiments, report AUC and lift.',
      resumeText: 'Data Scientist experienced with XGBoost, SQL, and PyTorch.'
    },
    category: 'situational',
    question: 'How would you handle conflicting stakeholder requirements?'
  });

  assert.equal(ba.roleLabel, 'IT Business Analyst');
  assert.equal(ds.roleLabel, 'Data Scientist');
  assert.notEqual(ba.block, ds.block);
  assert.match(ba.block, /IT Business Analyst/);
  assert.match(ba.block, /BRD|UAT|Jira/);
  assert.match(ds.block, /Data Scientist/);
  assert.match(ds.block, /Python|XGBoost|SQL/);
  assert.match(ba.block, /Anti-Hallucination/i);
  assert.match(ba.block, /Humanized/i);
});

test('custom prompt template substitutes role, domain_terms, category, and question variables', () => {
  const rendered = renderTemplate('Role={{role}} | Terms={{domain_terms}} | Type={{category}} | Q={{question}}', {
    role: 'IT Business Analyst',
    domain_terms: 'BRD, UAT',
    category: 'behavioral',
    question: 'Tell me about a difficult stakeholder'
  });
  assert.equal(
    rendered,
    'Role=IT Business Analyst | Terms=BRD, UAT | Type=behavioral | Q=Tell me about a difficult stakeholder'
  );

  const built = buildRolePromptBlock({
    settings: {
      customRoleTitle: 'HR Business Partner',
      promptTemplate: 'Answer as {{role}} ({{category}}): {{question}}'
    },
    category: 'situational',
    question: 'How would you roll out a new performance review cycle?'
  });
  assert.equal(built.isCustomTemplate, true);
  assert.match(built.block, /Answer as HR Business Partner \(situational\): How would you roll out/);
});

test('compilePromptTemplate produces a ready-to-use variable template for any role', () => {
  const tpl = compilePromptTemplate({
    customRoleTitle: 'IT Business Analyst',
    jobDescription: 'Own BRD, FRD, UAT and stakeholder alignment.'
  });
  assert.match(tpl, /IT Business Analyst/);
  assert.match(tpl, /\{\{category\}\}/);
  assert.match(tpl, /\{\{strategy\}\}/);
  assert.match(tpl, /Anti-Hallucination/i);
});
