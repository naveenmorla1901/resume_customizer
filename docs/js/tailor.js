import { TAXONOMY, CORE_SKILL_NAMES } from './taxonomy.js';
import { analyzeJd, buildAtsReport, countTerm, extractUnknownTerms, isNonSkillTerm, resumeToText } from './ats.js';
import { focusTermsFromJd } from './domain-focus.js';
import { emphasizeBullets, emphasizePlan } from './emphasis.js';
import { isMethodTerm, isWeavable, responsibilityBullets, skillBullets, weaveProjects, weaveSkills } from './jd-bullets.js';
import { isVanityBullet } from './polish.js';
import { cleanRoleTitle, compactTitle, educationList, joinNatural, normalizeText, skillSeparator, unique, withoutJuniorLevel } from './util.js';
import { educationFor } from './layout-mode.js';
import { targetCompanyNames } from './company-guard.js';

const TERM_BY_NAME = new Map(TAXONOMY.map((t) => [t.name.toLowerCase(), t]));

// The resume format has room for four projects. The master can hold a larger
// GitHub project library; each tailored version selects the four most relevant
// entries and keeps them in relevance order.
export const MAX_PROJECTS = 4;

export function defaultProjects(master = {}) {
  const projects = Array.isArray(master.projects) ? master.projects : [];
  const featured = projects.filter((project) => project.featured === true);
  if (featured.length) return featured.slice(0, MAX_PROJECTS);
  const candidates = projects.filter((project) => project.featured !== false);
  return (candidates.length ? candidates : projects).slice(0, MAX_PROJECTS);
}

const GROUP_FOR_CATEGORY = {
  'Languages': 'Languages',
  'ML & AI': 'AI & ML',
  'LLM & GenAI': 'LLM & Vector Stack',
  'Data & Analytics': 'Data & Analytics',
  'Frameworks & Libraries': 'Frameworks & Libraries',
  'Cloud': 'Cloud',
  'Databases': 'Databases',
  'DevOps & MLOps': 'DevOps & MLOps',
  'BI & Visualization': 'BI & Visualization',
  'Statistics': 'Statistics & Algorithms',
  'Domain': 'Domain',
  'Practices': 'Practices',
};

const CAPABILITIES = [
  { label: 'forecasting models', terms: ['Forecasting', 'Time Series', 'Demand Forecasting'], phrase: 'forecasting models' },
  { label: 'LLM sentiment analysis', terms: ['LLM', 'Sentiment Analysis', 'Generative AI'], phrase: 'LLM based sentiment analysis' },
  { label: 'Power BI dashboards', terms: ['Power BI'], phrase: 'Power BI dashboards' },
  { label: 'FastAPI data pipelines', terms: ['FastAPI', 'Data Pipelines'], phrase: 'FastAPI' },
  { label: 'RAG pipelines', terms: ['RAG', 'Embeddings', 'Vector Search'], phrase: 'RAG' },
  { label: 'agentic AI workflows', terms: ['Agentic AI', 'LLM', 'Prompt Engineering'], phrase: 'Agentic AI' },
  { label: 'production MLOps', terms: ['MLOps', 'Model Deployment', 'Model Monitoring'], phrase: 'MLOps' },
  { label: 'executive dashboards', terms: ['Dashboarding', 'Data Visualization', 'KPI Reporting', 'Tableau'], phrase: 'dashboards' },
  { label: 'A/B testing', terms: ['A/B Testing', 'Experimentation'], phrase: 'A/B tests' },
  { label: 'scalable APIs', terms: ['FastAPI', 'Flask', 'API'], phrase: 'FastAPI' },
  { label: 'real-time analytics', terms: ['Real-Time Analytics', 'Stream Processing'], phrase: 'real time analytics' },
  { label: 'data governance', terms: ['Data Governance', 'Data Quality'], phrase: 'data governance' },
];

const HEADLINE_RULES = [
  { re: /machine learning|ml engineer|ai engineer|applied scientist/i, text: 'Data Scientist / Machine Learning Engineer' },
  { re: /business intelligence|bi analyst|data analyst|product analyst|business analyst/i, text: 'Data Scientist / Business Intelligence Analyst' },
  { re: /data engineer|analytics engineer/i, text: 'Data Scientist / Data Engineer' },
  { re: /data scientist|decision scientist|quantitative analyst/i, text: 'Data Scientist' },
];

// These rewrites only make an existing fact easier to find. They never add a
// tool, metric, employer, or responsibility that is not already in the bullet.
const ALIGNMENT_RULES = [
  {
    label: 'capacity planning',
    jd: /\b(?:capacity planning|demand planning|demand forecasting|inventory planning|workload planning|resource planning)\b/i,
    // Include an existing "predictive" prefix so the rewrite cannot produce
    // "predictive predictive forecasting ...".
    source: /\b(?:predictive )?forecasting models?\b/i,
    target: 'predictive forecasting and capacity-planning models',
    already: /capacity-planning/i,
  },
  {
    label: 'predictive forecasting',
    jd: /\b(?:forecast|forecasting|predictive model|predictive analytics|time series)\b/i,
    source: /\bforecasting models?\b/i,
    target: 'predictive forecasting models',
    already: /predictive forecasting models?/i,
  },
  {
    label: 'NLP / sentiment analysis',
    jd: /\b(?:nlp|natural language|sentiment|genai|generative ai|llm)\b/i,
    source: /\bLLM[ -]based sentiment analysis\b/i,
    target: 'NLP and LLM-based sentiment analysis',
    already: /NLP and LLM-based sentiment analysis/i,
  },
  {
    label: 'operational KPI dashboards',
    jd: /\b(?:operations?|operational|kpis?|reporting|dashboards?)\b/i,
    source: /\bPower BI dashboards?\b/i,
    target: 'operational KPI dashboards using Power BI',
    already: /operational KPI dashboards/i,
  },
  {
    label: 'business intelligence dashboards',
    jd: /\b(?:business intelligence|bi\b|dashboards?|reporting)\b/i,
    source: /\bPower BI dashboards?\b/i,
    target: 'business intelligence dashboards using Power BI',
    already: /business intelligence dashboards using Power BI/i,
  },
  {
    label: 'real-time operational analytics',
    jd: /\b(?:real[ -]?time|streaming|analytics|monitoring|observability|telemetry)\b/i,
    source: /\breal time insights\b/i,
    target: 'real-time analytics and operational insights',
    already: /real-time analytics and operational insights/i,
  },
  {
    label: 'CI/CD deployment',
    jd: /\b(?:ci\/cd|mlops|model deployment|deployment|devops|automation)\b/i,
    source: /\bCI\/CD pipelines\b/i,
    target: 'CI/CD deployment pipelines',
    already: /CI\/CD deployment pipelines/i,
  },
  {
    label: 'data governance and data quality',
    jd: /\b(?:data governance|data quality|data integrity|data validation|data stewardship)\b/i,
    source: /\bdata requirements and governance standards\b/i,
    target: 'data requirements, data governance, and data quality standards',
    already: /data governance, and data quality standards/i,
    // The evidence is in an older role, so the rule must be allowed there.
    anyRole: true,
  },
  {
    label: 'reliable data pipelines',
    jd: /\b(?:reliability|data quality|pipelines?|etl|ingestion)\b/i,
    // Absorb an existing "scalable" so the result reads "reliable, scalable
    // data pipelines" instead of "scalable reliable data pipelines".
    source: /\b(scalable\s+)?(\*\*)?data (pipelines?)(\*\*)?/i,
    target: (match, scalable, open = '', noun, close = '') => (
      `${open || ''}reliable${scalable ? ', scalable' : ''} data ${noun}${close || ''}`
    ),
    already: /\breliable\b[^.]{0,24}data pipelines?/i,
  },
  {
    label: 'scalable APIs',
    jd: /\b(?:apis?|microservices?|scalab(?:le|ility)|services?)\b/i,
    // The master bolds "FastAPI" and may already say "high performance", so
    // match both forms and carry the emphasis through the rewrite. Skip the
    // extra "scalable" when the bullet already uses the word elsewhere.
    source: /(?:high[- ]performance\s+)?(\*\*FastAPI\*\*|\bFastAPI\b) endpoints?/i,
    target: (match, tool, offset, whole) => {
      const rest = `${whole.slice(0, offset)}${whole.slice(offset + match.length)}`;
      return `${/\bscalable\b/i.test(rest) ? '' : 'scalable, '}high-performance ${tool} endpoints`;
    },
    already: /high-performance (?:\*\*)?FastAPI(?:\*\*)? endpoints/i,
  },
  {
    label: 'statistical modeling / machine learning',
    jd: /\b(?:statistical modeling|machine learning|ml\b|predictive)\b/i,
    source: /\bstatistical and ML techniques\b/i,
    target: '**statistical modeling and machine learning techniques**',
    already: /statistical modeling and machine learning techniques/i,
  },
  {
    label: 'experimentation',
    jd: /\b(?:experiment(?:ation|s|al)?|a\/b test(?:s|ing)?|split test(?:s|ing)?)\b/i,
    source: /Ran (?:\*\*)?A\/B tests(?:\*\*)? and (?:\*\*)?hypothesis evaluations(?:\*\*)?/i,
    target: 'Ran **A/B tests**, **experimentation**, and **hypothesis evaluations**',
    already: /\bexperimentation\b/i,
    anyRole: true,
  },
];

function roleBulletCap(index) {
  // Keep every bullet in the latest role. Older roles keep up to six; the
  // two-page fitter trims further only when the preview actually overflows.
  return index === 0 ? Infinity : 6;
}

function textScore(text, keywords, bonusTerms = []) {
  let score = 0;
  for (const keyword of keywords) {
    const term = TERM_BY_NAME.get(keyword.name.toLowerCase());
    if (term && countTerm(text, term)) score += keyword.weight;
  }
  for (const termName of bonusTerms) {
    const term = TERM_BY_NAME.get(termName.toLowerCase());
    if (term && countTerm(text, term)) score += 0.5;
  }
  return score;
}

function ranked(items, scoreFn) {
  return items
    .map((item, index) => ({ item, index, score: scoreFn(item, index) }))
    .sort((a, b) => b.score - a.score || a.index - b.index);
}

function hasPhrase(text, phrase) {
  const escaped = String(phrase || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return escaped ? new RegExp(`\\b${escaped}\\b`, 'i').test(String(text || '')) : false;
}

function focusScore(text, focusAreas = []) {
  // Use the strongest matching focus area, not the sum. Otherwise a generic
  // bullet that mentions dashboards, stakeholders, and reporting can outrank
  // a bullet with a specific, high-value capability such as capacity planning.
  let best = 0;
  for (const area of focusAreas) {
    if (area.evidence.test(text)) best = Math.max(best, Number(area.weight) || 1);
  }
  return best;
}

function groupRelevance(group, keywords) {
  const labelTerm = TERM_BY_NAME.get(group.label.toLowerCase());
  let score = labelTerm ? textScore(group.label, keywords) : 0;
  // A group like Cloud contains several relevant tools; capping each item at
  // 2 points made rich, relevant groups rank below a single added keyword.
  for (const item of group.items || []) score += Math.min(4, textScore(item, keywords));
  return score;
}

function itemRelevance(item, keywords) {
  const direct = keywords.find((k) => k.name.toLowerCase() === String(item).toLowerCase());
  if (direct) return direct.weight * 3;
  const term = TAXONOMY.find((t) => countTerm(item, t) > 0 && keywords.some((k) => k.name === t.name));
  if (term) {
    const match = keywords.find((k) => k.name === term.name);
    return match.weight * 1.5;
  }
  return 0;
}

function pickSkills(master, analysis) {
  const keywords = analysis.keywords.filter((k) => k.score);
  const groups = (master.skills || []).map((group, index) => ({
    label: group.label,
    items: [...(group.items || [])],
    originalIndex: index,
    relevance: groupRelevance(group, keywords),
  }));

  // Ensure JD tools that already exist in the master are represented in
  // the skills section, even if they only appeared in a bullet.
  const masterText = resumeToText(master);
  for (const keyword of keywords) {
    if (!keyword.matched) continue;
    const term = TERM_BY_NAME.get(keyword.name.toLowerCase());
    if (!term) continue;
    const already = groups.some((g) => (g.items || []).some((item) => countTerm(item, term) > 0));
    if (already) continue;
    if (!countTerm(masterText, term)) continue;
    const groupLabel = GROUP_FOR_CATEGORY[keyword.category] || 'Frameworks & Libraries';
    let group = groups.find((g) => g.label === groupLabel);
    if (!group) {
      group = { label: groupLabel, items: [], originalIndex: 99, relevance: 0 };
      groups.push(group);
    }
    group.items.push(keyword.name);
    group.relevance += keyword.weight;
  }

  groups.sort((a, b) => b.relevance - a.relevance || a.originalIndex - b.originalIndex);

  // Keep the conventional Languages-first order and protect it from being
  // dropped if the fitter has to reduce the number of groups.
  const languagesIndex = groups.findIndex((group) => group.label === 'Languages');
  if (languagesIndex > 0) groups.unshift(groups.splice(languagesIndex, 1)[0]);

  const seen = new Set();
  const result = [];
  for (const group of groups) {
    const rankedItems = ranked(group.items, (item) => itemRelevance(item, keywords))
      .map(({ item }) => item)
      .filter((item) => {
        const key = normalizeText(item).toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    if (!rankedItems.length) continue;
    const matched = rankedItems.filter((item) => itemRelevance(item, keywords) > 0);
    const core = rankedItems.filter((item) => CORE_SKILL_NAMES.has(item) || CORE_SKILL_NAMES.has(String(item).split(' (')[0]));
    const max = group.label === 'AI & ML' ? 12 : group.label === 'Languages' ? 8 : 10;
    const keep = unique([...matched, ...core, ...rankedItems]).slice(0, max);
    if (keep.length) result.push({ label: group.label, items: keep });
  }

  // Keep the section useful if an unusual resume has no matched groups.
  if (!result.length) {
    const fallback = (master.skills || []).slice(0, 10).map((g) => ({ label: g.label, items: (g.items || []).slice(0, 10) }));
    return ensureExperimentationSkill(fallback, analysis).skills;
  }
  return ensureExperimentationSkill(result.slice(0, 10), analysis).skills;
}

/**
 * "A/B Testing" is the evidence; "Experimentation" is the broader JD term.
 * When the job asks for experimentation and the master already documents A/B
 * tests, show both phrases in the skills section instead of reporting a gap.
 */
export function ensureExperimentationSkill(skills = [], report = null) {
  const wantsExperimentation = (report?.matched || []).some((keyword) => keyword.name === 'Experimentation');
  if (!wantsExperimentation) return { skills, added: false };

  const groups = (skills || []).map((group) => ({
    ...group,
    items: [...(group.items || [])],
  }));
  let added = false;
  let represented = false;
  for (const group of groups) {
    group.items = group.items.map((item) => {
      if (/\bexperimentation\b/i.test(item)) {
        represented = true;
        return item;
      }
      if (/\bA\/B Testing\b/i.test(item)) {
        represented = true;
        added = true;
        return item.replace(/\bA\/B Testing\b/i, 'A/B Testing (Experimentation)');
      }
      return item;
    });
  }
  if (!represented) {
    let group = groups.find((g) => /statistics|algorithms/i.test(g.label));
    if (!group) {
      group = { label: 'Statistics & Algorithms', items: [] };
      groups.push(group);
    }
    group.items.push('Experimentation');
    added = true;
  }
  return { skills: groups, added };
}

function uniqueCoverage(text, keywords, baseText) {
  let bonus = 0;
  for (const keyword of keywords) {
    const term = TERM_BY_NAME.get(keyword.name.toLowerCase());
    if (!term) continue;
    if (!countTerm(text, term)) continue;
    if (countTerm(baseText, term) > 0) continue;
    // This keyword appears only in a project, not in the summary, experience,
    // skills, education, or certifications. Keeping that project protects a
    // unique ATS match.
    bonus += keyword.weight;
  }
  return bonus;
}

function pickProjects(master, analysis) {
  const keywords = analysis.keywords.filter((k) => k.score);
  const baseText = resumeToText({ ...master, projects: [] });
  return ranked(master.projects || [], (project) => {
    const text = [project.name, project.tech, ...(project.bullets || [])].join(' ');
    return textScore(text, keywords)
      + textScore(project.tech || '', keywords) * 0.5
      + uniqueCoverage(text, keywords, baseText) * 1.25
      + focusScore(text, analysis.focusAreas);
  }).slice(0, MAX_PROJECTS).map(({ item: project }) => {
    // Star and fork counts never make the page (polish.js), so they never
    // take the place of a real bullet either.
    const bullets = (project.bullets || []).filter((bullet) => !isVanityBullet(bullet));
    const bulletRank = ranked(bullets.length ? bullets : project.bullets || [], (bullet) => (
      textScore(bullet, keywords) + uniqueCoverage(bullet, keywords, baseText)
    )).map(({ item }) => item);
    return { id: project.id, bullets: bulletRank.slice(0, 3) };
  });
}

function pickExperience(master, analysis) {
  const keywords = analysis.keywords.filter((k) => k.score);
  return (master.experience || []).map((role, index) => {
    // The JD's focus areas are the strongest signal in every role. Put a
    // specific focus match (capacity planning, predictive maintenance,
    // reliability) ahead of a bullet that only repeats generic keywords.
    const bulletRank = ranked(role.bullets || [], (bullet) => (
      focusScore(bullet, analysis.focusAreas) * 10 + textScore(bullet, keywords)
    )).map(({ item }) => item);
    return { id: role.id, bullets: bulletRank.slice(0, roleBulletCap(index)) };
  });
}

function alignText(text, jd, { olderRole = false } = {}) {
  let value = String(text || '');
  const applied = [];
  for (const rule of ALIGNMENT_RULES) {
    if (olderRole && !rule.anyRole) continue;
    if (rule.already && rule.already.test(value)) continue;
    if (!rule.jd.test(jd) || !rule.source.test(value)) continue;
    const next = value.replace(rule.source, rule.target);
    if (next !== value) {
      value = next;
      applied.push(rule.label);
    }
  }
  return { text: value, applied };
}

function alignRoles(experience, jd) {
  const roles = experience.map((role) => ({ ...role }));
  if (!roles.length) return { experience: roles, changes: [] };
  const changes = [];
  roles.forEach((role, index) => {
    role.bullets = (role.bullets || []).map((bullet) => {
      const aligned = alignText(bullet, jd, { olderRole: index > 0 });
      if (aligned.text !== bullet) {
        changes.push({ roleId: role.id, bullet, after: aligned.text, labels: aligned.applied });
      }
      return aligned.text;
    });
  });
  return { experience: roles, changes };
}

/**
 * Apply only the cross-role evidence rules (currently experimentation) to an
 * AI-selected plan. This keeps the exact JD word where the source resume
 * already proves it, without rewriting the AI's latest-role wording.
 */
export function alignEvidenceRoles(experience = [], jd = '') {
  const roles = experience.map((role) => ({ ...role }));
  const changes = [];
  roles.forEach((role) => {
    role.bullets = (role.bullets || []).map((bullet) => {
      const aligned = alignText(bullet, jd, { olderRole: true });
      if (aligned.text !== bullet) {
        changes.push({ roleId: role.id, bullet, after: aligned.text, labels: aligned.applied });
      }
      return aligned.text;
    });
  });
  return { experience: roles, changes };
}

function extractYears(master, analysis) {
  const match = String(master.summary || '').match(/(\d{1,2})\s*\+?\s*(?:years?|yrs?)/i);
  if (match) return `${match[1]}+`;
  if (analysis.years) return `${analysis.years}+`;
  return '5+';
}

function domainsFrom(master) {
  const text = resumeToText(master).toLowerCase();
  const domains = [];
  if (/\blegal|law firm\b/.test(text)) domains.push('legal');
  if (/\bmanufactur|industrial\b/.test(text)) domains.push('manufacturing');
  if (/\banalytics|consulting|business intelligence\b/.test(text)) domains.push('analytics');
  if (!domains.length) domains.push('data-driven organizations');
  if (domains.length === 3) return `${domains[0]}, ${domains[1]}, and ${domains[2]}`;
  if (domains.length === 2) return `${domains[0]} and ${domains[1]}`;
  return domains[0];
}

function chooseHeadline(analysis) {
  const rule = HEADLINE_RULES.find((r) => r.re.test(analysis.title || ''));
  return rule ? rule.text : 'Data Scientist';
}

const MAX_EXPERTISE = 7;

function chooseSkills(analysis, master) {
  const matched = analysis.matched.filter((k) => k.score);
  const priority = [
    'LLM & GenAI', 'ML & AI', 'Languages', 'Cloud', 'Frameworks & Libraries',
    'BI & Visualization', 'Databases', 'DevOps & MLOps', 'Statistics', 'Data & Analytics',
  ];
  const masterSkills = (master.skills || [])
    .flatMap((group) => group.items || [])
    .map((item) => normalizeText(item).toLowerCase())
    .filter(Boolean);
  const masterText = resumeToText(master).toLowerCase();
  const broadLabels = new Set([
    'dashboarding', 'business intelligence', 'data visualization', 'data analysis',
    'analytics', 'reporting', 'data driven', 'data-driven',
  ]);
  const isMasterSkill = (name) => {
    const key = normalizeText(name).toLowerCase();
    if (key.length < 3 || broadLabels.has(key)) return false;
    if (masterText.includes(key)) return true;
    return masterSkills.some((item) => item === key || item.includes(key));
  };
  // Prefer concrete tools that actually appear in the skills section over
  // broad taxonomy labels such as "Dashboarding" or "Business Intelligence".
  // Umbrella labels say nothing a recruiter can check; name tools instead
  // when there are enough of them.
  const umbrella = new Set(['artificial intelligence', 'data science', 'data analytics', 'analytics']);
  const preferred = matched.filter((keyword) => isMasterSkill(keyword.name));
  const basePool = preferred.length >= 3 ? preferred : matched;
  const specific = basePool.filter((keyword) => !umbrella.has(keyword.name.toLowerCase()));
  const usable = specific.filter((keyword) => !/^(?:html|css|git|github)$/i.test(keyword.name));
  // "LangChain, LLM, MLOps, Machine Learning, and Model Deployment" reads as a
  // keyword dump; name only tools when the job shares enough of them.
  const tools = usable.filter((keyword) => !isMethodTerm(keyword) && !/^(?:llms?|mlops|genai|generative ai|machine learning|deep learning|model (?:deployment|monitoring)|nlp.*|ci\/cd)$/i.test(keyword.name));
  const pool = tools.length >= 4 ? tools : usable;
  const chosen = [];
  const has = (name) => chosen.some((c) => c.toLowerCase() === name.toLowerCase());
  const add = (name) => {
    if (chosen.length >= MAX_EXPERTISE || has(name)) return;
    // "Experimentation" already covers A/B tests; listing both reads as padding.
    if (/^a\/b testing$/i.test(name) && has('Experimentation')) return;
    chosen.push(name);
  };
  // Experimentation is a high-signal growth/analytics term. If the job asks
  // for it and the resume already proves it through A/B tests, keep the word
  // in the page-one summary instead of leaving it only in a skills group.
  const experimentation = matched.find((k) => k.name === 'Experimentation');
  if (experimentation) add(experimentation.name);
  for (const category of priority) {
    for (const keyword of pool.filter((k) => k.category === category)) add(keyword.name);
  }
  for (const keyword of pool) add(keyword.name);
  // Two or three names make a thin list; fill it with the master's own tools,
  // never with "Artificial Intelligence" or "Data Analytics".
  for (const name of ['Python', 'SQL', 'Machine Learning', 'PyTorch', 'Azure']) {
    if (chosen.length >= 4) break;
    if (masterText.includes(name.toLowerCase())) add(name);
  }
  if (!chosen.length) return 'Python, SQL, machine learning, and cloud data platforms';
  return joinNatural(chosen.map((name) => name.replace('Scikit Learn', 'scikit-learn')));
}

function latestRoleHighlights(master, analysis) {
  const role = (master.experience || [])[0];
  if (!role) return [];
  const roleText = [role.title, ...(role.bullets || [])].filter(Boolean).join(' ');
  const jdMatches = analysis.keywords.filter((k) => k.matched).map((k) => k.name.toLowerCase());
  const picked = [];
  for (const cap of CAPABILITIES) {
    if (picked.length >= 3) break;
    if (!cap.terms.some((term) => jdMatches.includes(term.toLowerCase()))) continue;
    // "Power BI dashboards" and "executive dashboards" describe the same
    // evidence; keep one dashboard phrase instead of repeating it.
    if (picked.some((label) => /dashboard/i.test(label)) && /dashboard/i.test(cap.label)) continue;
    if (hasPhrase(roleText, cap.phrase)) picked.push(cap.label);
  }
  if (!picked.length) {
    // Even when the JD does not name an exact capability, the latest role
    // should still lead with its strongest real outcomes.
    for (const fallback of ['forecasting models', 'LLM sentiment analysis', 'Power BI dashboards', 'FastAPI data pipelines']) {
      if (picked.length >= 2) break;
      const cap = CAPABILITIES.find((item) => item.label === fallback);
      if (cap && hasPhrase(roleText, cap.phrase)) picked.push(cap.label);
    }
  }
  return unique(picked).slice(0, 3);
}

function chooseCapabilities(analysis, master) {
  // "Most recently, delivered ..." must only cite the latest role, not a
  // project or an older employer.
  const role = (master.experience || [])[0];
  const text = [role?.title, ...(role?.bullets || [])].filter(Boolean).join(' ').toLowerCase();
  const jdMatches = analysis.keywords.filter((k) => k.matched).map((k) => k.name.toLowerCase());
  const picked = [];
  for (const cap of CAPABILITIES) {
    if (picked.length >= 3) break;
    if (!hasPhrase(text, cap.phrase)) continue;
    if (!cap.terms.some((t) => jdMatches.includes(t.toLowerCase()))) continue;
    if (picked.some((label) => /dashboard/i.test(label)) && /dashboard/i.test(cap.label)) continue;
    if (!picked.includes(cap.label)) picked.push(cap.label);
  }
  if (picked.length < 2) {
    for (const fallback of ['forecasting models', 'RAG pipelines', 'FastAPI data pipelines', 'production MLOps']) {
      if (picked.length >= 3) break;
      const cap = CAPABILITIES.find((item) => item.label === fallback);
      if (cap && hasPhrase(text, cap.phrase) && !picked.includes(cap.label)) picked.push(cap.label);
    }
  }
  return picked.slice(0, 3);
}

/** "forecasting models" -> "forecasting models across 50,000+ active cases". */
function withScale(label, master, used) {
  const cap = CAPABILITIES.find((item) => item.label === label);
  const bullets = ((master.experience || [])[0]?.bullets || []).map((bullet) => String(bullet).replace(/\*\*/g, ''));
  const bullet = bullets.find((text) => cap && hasPhrase(text, cap.phrase));
  const scale = bullet && /\b(?:across|tracking|processing|handling|serving)\s+(\d[\d,.]*\+)\s+(?:active\s+)?[A-Za-z]+/.exec(bullet);
  if (!scale || used.has(scale[1])) return label;
  used.add(scale[1]);
  return `${label} ${scale[0]}`;
}

export function buildLocalSummary(master, analysis) {
  const headline = chooseHeadline(analysis);
  const years = extractYears(master, analysis);
  const domains = domainsFrom(master);
  const skills = chooseSkills(analysis, master);
  const highlights = latestRoleHighlights(master, analysis);
  const capabilities = chooseCapabilities(analysis, master);
  const delivery = highlights.length >= 2
    ? highlights
    : capabilities.length
      ? capabilities
      : ['production ML pipelines', 'LLM applications', 'scalable APIs'];
  const used = new Set();
  const delivered = delivery.map((label) => withScale(label, master, used));
  const summary = `${headline} with ${years} years of experience building production ML, GenAI, and data systems across ${domains}. Deep expertise in ${skills}. Most recently, delivered ${joinNatural(delivered)}.`;
  return shrinkSummary(summary, 640);
}

// Dropped first, in this order, when the summary must shrink. Enrollment
// ("Currently pursuing an M.S. …") is what grad roles screen on, and
// "Hands-on experience with …" names the job's required tools that the
// latest role also shows, so both stay as long as anything else can go.
const SHRINK_ORDER = [
  /^(?:Targeting|Core strengths)\b/i,
  /^Working knowledge\b/i,
  /^Track record\b/i,
  /^Most recently\b/i,
];
const KEEP_SENTENCE_RE = /^(?:Currently pursuing|Hands-on experience)\b|\bplus hands-on experience with\b/i;

export function shrinkSummary(summary, maxChars = 480) {
  let text = normalizeText(summary);
  if (text.length <= maxChars) return text;
  // ", plus hands-on experience with X." rides on another sentence; split it
  // off so that sentence can go while the job's tools stay.
  text = text.replace(/,\s*plus hands-on experience with ([^.]+)\./i, '. Hands-on experience with $1.');
  // Split only at a sentence end followed by a capital (or bold), so "M.S. in"
  // and "Node.js" stay whole.
  const sentences = text.split(/(?<=[.!?])\s+(?=[A-Z*])/);
  const plain = (sentence) => sentence.replace(/\*\*/g, '');
  const length = () => sentences.join(' ').length;
  for (const pattern of SHRINK_ORDER) {
    if (length() <= maxChars) break;
    const index = sentences.findIndex((sentence, i) => i > 0 && pattern.test(plain(sentence)));
    if (index > 0) sentences.splice(index, 1);
  }
  while (length() > maxChars && sentences.length > 1) {
    let index = sentences.length - 1;
    while (index > 0 && KEEP_SENTENCE_RE.test(plain(sentences[index]))) index -= 1;
    if (index <= 0) break;
    sentences.splice(index, 1);
  }
  const out = sentences.join(' ');
  if (out.length <= maxChars && out.length >= 120) return out;
  // Still too long with the job's tools left: drop tools from the end of the
  // "Hands-on experience with" list before losing the whole sentence.
  const toolsAt = sentences.findIndex((sentence, i) => i > 0 && /^Hands-on experience with /i.test(plain(sentence)));
  if (toolsAt > 0) {
    const items = plain(sentences[toolsAt]).replace(/^Hands-on experience with /i, '').replace(/\.$/, '')
      .split(/,\s+(?:and\s+)?|\s+and\s+/).filter(Boolean);
    while (items.length > 1) {
      items.pop();
      sentences[toolsAt] = `Hands-on experience with ${joinNatural(items)}.`;
      if (length() <= maxChars) return sentences.join(' ');
    }
  }
  const slice = text.slice(0, maxChars);
  // End on a whole sentence when one fits; a cut clause reads as broken
  // ("…from data curation to deployment, plus.").
  // "M.S. in" is not a sentence end, so a capital must follow.
  const sentenceEnd = Math.max(-1, ...[...slice.matchAll(/[.!?](?=\s+[A-Z*])/g)].map((match) => match.index));
  if (sentenceEnd >= 120) return slice.slice(0, sentenceEnd + 1).trim();
  const cut = Math.max(slice.lastIndexOf(', '), slice.lastIndexOf('; '), slice.lastIndexOf(' '));
  return `${slice.slice(0, cut > maxChars * 0.55 ? cut : slice.length).trim()
    .replace(/(?:[\s,;:]+(?:plus|and|or|with|including|in|of|for|to|the|a|an|across|while|hands-on))+[\s,;:]*$/i, '')
    .replace(/[.,;:]$/, '')}.`;
}

export function buildLocalPlan(master, jd, report = null) {
  const analysis = report || buildAtsReport(master, jd);
  const summary = buildLocalSummary(master, analysis);
  const aligned = alignRoles(pickExperience(master, analysis), jd);
  const projects = pickProjects(master, analysis);
  const skills = pickSkills(master, analysis);
  const notes = [
    'Local tailoring selects, reorders, and trims your resume. Anything added for this job is named in these notes.',
  ];
  const selectedNames = projects
    .map((selected) => (master.projects || []).find((project) => project.id === selected.id)?.name)
    .filter(Boolean);
  if (selectedNames.length) {
    notes.push(`Selected ${selectedNames.join(', ')} from the project library and ordered them by relevance.`);
  }
  if (aligned.changes.length) {
    notes.push(
      `Aligned roles with ${unique(aligned.changes.flatMap((change) => change.labels)).join(', ')} wording where the same facts already existed.`,
    );
  }
  if ((analysis.matched || []).some((keyword) => keyword.name === 'Experimentation')) {
    notes.push('Kept Experimentation visible because your resume already documents A/B tests and hypothesis testing.');
  }
  return emphasizePlan({
    source: 'local',
    summary,
    experience: aligned.experience,
    projects,
    skills,
    alignment: aligned.changes,
    notes,
  }, analysis);
}

const ROLE_NOUN_RE = /\b(?:engineer|scientist|analyst|developer|architect|manager|specialist|consultant|lead|operator|technician|administrator|researcher|director|coordinator|strategist|statistician|programmer)s?\b/i;

const AI_TITLE_RE = /\b(?:ai|a\.i\.|genai|gen ai|generative|llms?|artificial intelligence|agents?|agentic|prompt)\b/i;
const ML_TITLE_RE = /\b(?:ml|mle|machine learning|deep learning|data science|computer vision|cv|nlp|perception|autonomy|autonomous|robotics?|mlops|research|applied|modeling)\b/i;
const DATA_ENG_TITLE_RE = /\b(?:data|etl|analytics|bi|business intelligence|platform|pipeline)\s+(?:engineer|developer|architect)/i;

/**
 * A plain role name for the resume: Data Scientist, Machine Learning
 * Engineer, AI Engineer, Data Analyst or Data Engineer. The posting's exact
 * title ("Mid/Senior AI Engineer", "Data Science and Machine Learning Software
 * Engineer") never reaches the resume: no seniority, no slashes, no long mixes.
 */
export function plainRoleTitle(postedTitle = '', jd = '') {
  const title = cleanRoleTitle(String(postedTitle || ''), { dropSeniority: true }).replace(/[/&]/g, ' ');
  if (!ROLE_NOUN_RE.test(title) && !/\b(?:data scien|machine learning|ml|ai)\b/i.test(title)) return '';
  const body = String(jd || '');
  const count = (re) => (body.match(new RegExp(re.source, 'gi')) || []).length;

  // A Director or Principal Analyst covering AI is not a junior data analyst.
  if (/\banalyst\b/i.test(title) && /\b(?:director|principal|vp)\b/i.test(title)) return /\b(?:ai|artificial intelligence|genai)\b/i.test(title) ? 'AI Engineer' : 'Data Scientist';
  if (/\banalyst\b/i.test(title)) return 'Data Analyst';
  if (/\bscientist\b/i.test(title)) return 'Data Scientist';
  // A BI developer builds reports and models, not pipelines: "Data Engineer"
  // names a different job. The plain BI role name is itself a common title.
  if (/\b(?:bi|business intelligence|power bi|tableau|reporting)\s+(?:developer|engineer)\b/i.test(title)) return 'Business Intelligence Developer';
  if (DATA_ENG_TITLE_RE.test(title) && !ML_TITLE_RE.test(title) && !AI_TITLE_RE.test(title)) return 'Data Engineer';
  // Engineers, developers, researchers and titles with no clear noun.
  const ai = AI_TITLE_RE.test(title);
  const ml = ML_TITLE_RE.test(title);
  if (ai && !ml) return 'AI Engineer';
  if (ml && !ai) return 'Machine Learning Engineer';
  if (!ai && !ml && /\bdata scien/i.test(title)) return 'Data Scientist';
  // Both or neither in the title: the posting's own wording decides.
  return count(AI_TITLE_RE) > count(ML_TITLE_RE) ? 'AI Engineer' : 'Machine Learning Engineer';
}

/** The plain role name for the JD, or '' when its title does not look like a role. */
export function targetRoleTitle(jd = '') {
  return plainRoleTitle(compactTitle(analyzeJd(jd).title || '', { maxWords: 9, maxChars: 80 }), jd);
}

/**
 * Use the job's own title as the summary's opening phrase. Recruiters and ATS
 * title filters key on this phrase. Role titles are never changed, because
 * background checks verify them. Opt-out in Settings.
 */
export function mirrorJobTitle(plan, master, jd) {
  const title = targetRoleTitle(jd);
  const latest = (master.experience || [])[0];
  if (!title || !latest) return plan;

  let summary = normalizeText(plan.summary || '');
  // Replace the posted title ("Junior Data Scientist") anywhere it appears
  // with the cleaned one, so the junior wording never reaches the resume.
  const posted = compactTitle(analyzeJd(jd).title || '', { maxWords: 7, maxChars: 60 });
  if (posted && posted.toLowerCase() !== title.toLowerCase()) {
    const escaped = posted.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    summary = summary.replace(new RegExp(escaped, 'gi'), title);
  }
  // The opening phrase may contain a comma or slash ("Data Scientist,
  // Business Intelligence with …") but never a sentence end or a number.
  // "Data Scientist 2 with 4+ years" has a digit in the title, so first try
  // an opening that ends right before the years claim.
  const withYears = /^([^.]{2,90}?)\s+with\s+(?=\d|over\b|more\b|nearly\b)/i;
  const opening = /^([^.\d]{2,80}?)\s+with\s+/i;
  if (withYears.test(summary)) summary = summary.replace(withYears, `${title} with `);
  else summary = opening.test(summary) ? summary.replace(opening, `${title} with `) : `${title}: ${summary}`;
  // The opening phrase now names the role, so the "Targeting … roles"
  // sentence would only repeat it.
  summary = summary
    .replace(/\bTargeting (?:this role|.+? roles), with transferable evidence in /, 'Core strengths include ')
    .replace(/\bTargeting an? [^.]{2,80}? (?:role|position)s? (?:spanning|focused on|across|in|with|that spans)\s+/i, 'Core strengths span ')
    .replace(/\s*\bTargeting (?:this role|.+? roles)\.\s*/, ' ')
    // "Core strengths include real-time monitoring." names one thing and
    // reads as filler; keep the sentence only when it lists two or more.
    .replace(/\s*\bCore strengths (?:include|span) [^.]+?\.(?=\s|$)/, (match) => (/,|\band\b/.test(match) ? match : ''))
    .trim();

  const notes = [...(plan.notes || [])];
  const latestPlan = (plan.experience || []).find((role) => role.id === latest.id);
  const latestTitle = normalizeText(latestPlan?.title || latest.title);
  if (latestTitle.toLowerCase() !== title.toLowerCase()) {
    notes.push(`Opened the summary with the job title "${title}". Your latest role keeps its title ("${latestTitle}").`);
  }
  // The summary sits under a plain SUMMARY heading; its opening words
  // already name the role, so no separate title line repeats it.
  return { ...plan, summary, notes, targetTitle: '' };
}

const JD_LEAD_BULLETS = 3;

/**
 * Lead the latest role with up to three bullets written from the JD's own
 * responsibility lines, so a recruiter sees the job's language in the first
 * lines of the most recent role. Opt-out in Settings.
 */
// Labels too broad to be worth a bullet of their own.
const UMBRELLA_TERMS = new Set([
  'machine learning', 'artificial intelligence', 'data science', 'data analytics', 'analytics', 'ai',
  'generative ai', 'genai', 'llm', 'large language models',
]);
const MAX_WOVEN_TERMS = 6;

/**
 * The job's tools and skills that the latest role does not show yet, most
 * important first: required ones, then by how much the JD stresses them.
 */
function latestRoleGaps(jd, roleText) {
  return analyzeJd(jd).keywords
    .filter((keyword) => keyword.score !== false && keyword.category !== 'Domain')
    .filter((keyword) => !UMBRELLA_TERMS.has(keyword.name.toLowerCase()) && isWeavable(keyword))
    .filter((keyword) => {
      const term = TERM_BY_NAME.get(keyword.name.toLowerCase());
      return term && countTerm(roleText, term) === 0;
    })
    .sort((a, b) => Number(Boolean(b.required)) - Number(Boolean(a.required)) || (b.weight || 0) - (a.weight || 0))
    .slice(0, MAX_WOVEN_TERMS);
}

export function leadLatestRoleWithJd(plan, master, jd, { limit = JD_LEAD_BULLETS, skillLimit = limit <= 2 ? 1 : 2 } = {}) {
  const latest = (master.experience || [])[0];
  if (!latest) return plan;
  const experience = (plan.experience || []).map((role) => ({ ...role, bullets: [...(role.bullets || [])] }));
  const entry = experience.find((role) => role.id === latest.id);
  if (!entry) return plan;

  // DeepSeek's paraphrased bullets are preferred; the rule-based version is
  // the fallback for local tailoring or when DeepSeek returned none.
  const aiLead = (plan.jdBullets || []).slice(0, limit);
  const lead = aiLead.length
    ? aiLead
    : responsibilityBullets(jd, {
      existing: entry.bullets,
      limit: limit + 2,
      evidence: resumeToText(master),
    })
      // A one-clause line ("Delivered interpretability tools and visualization
      // frameworks.") reads as filler to a recruiter; keep only bullets with
      // enough substance.
      .filter((bullet) => String(bullet).replace(/\*\*/g, '').length >= 80)
      .slice(0, limit);
  // Recruiters read the first lines of the latest role. Required tools and
  // skills those lines still do not name are woven into the role's real
  // bullets, which then move up; only what no bullet can take gets a short
  // bullet of its own.
  const shown = [...lead, ...entry.bullets.slice(0, 4)].join(' ').replace(/\*\*/g, '');
  const gaps = latestRoleGaps(jd, shown);
  const weave = weaveSkills(entry.bullets, gaps, { limit: 3 });
  // Tools the role could not take go into project bullets whose work fits
  // them (a web framework into a UI project, Kafka into a data pipeline), so
  // the projects show the posting's stack too.
  const tools = weave.rest.filter((keyword) => !isMethodTerm(keyword));
  const masterProjects = master.projects || [];
  const older = addManufacturingWork(experience, latest.id, jd);
  const imaging = addSegmentationTool(plan.projects || [], masterProjects, jd);
  const projectWeave = weaveProjects(
    imaging.projects.map((project) => ({
      ...project,
      tech: project.tech || masterProjects.find((p) => p.id === project.id)?.tech || '',
    })),
    tools,
    // A one-page resume (two JD-led bullets) keeps two projects of two bullets.
    limit <= 2 ? { projectCap: 2, bulletCap: 2 } : {},
  );
  // What still has no home gets one short bullet worded for that kind of
  // work ("Built REST APIs and backend services with Spring Boot …"), so a
  // recruiter sees every required tool in the experience section. Methods
  // (Deep Learning, Computer Vision) never get one: the summary names them.
  const leftoverTools = projectWeave.rest;
  const leftover = weave.woven.length ? Math.min(1, skillLimit) : skillLimit;
  const extra = leftover > 0 && leftoverTools.length ? skillBullets(leftoverTools, { limit: leftover, roleText: entry.bullets.join(' ') }) : { bullets: [], used: [] };
  const skills = { bullets: extra.bullets, used: [...weave.used, ...extra.used] };
  const projects = projectWeave.used.length || imaging.used ? projectWeave.projects : plan.projects;
  const added = [...lead, ...skills.bullets];
  if (!added.length && !weave.woven.length && !projectWeave.used.length && !older && !imaging.used) return plan;
  const keywords = analyzeJd(jd).keywords.map((keyword) => ({ ...keyword, matched: true }));
  const wovenFirst = [
    ...weave.woven.slice().sort((a, b) => a - b).map((index) => weave.bullets[index]),
    ...weave.bullets.filter((_, index) => !weave.woven.includes(index)),
  ];
  // The generic tool bullet has no result, so a real bullet is read first.
  entry.bullets = [
    ...emphasizeBullets(lead, keywords),
    ...wovenFirst.slice(0, 1),
    ...emphasizeBullets(skills.bullets, keywords),
    ...wovenFirst.slice(1),
  ];
  entry.jdLead = added.length + Math.max(weave.woven.length, skills.bullets.length ? 1 : 0);
  const notes = [...(plan.notes || [])];
  if (lead.length) {
    notes.push(`Led the latest role with ${lead.length} bullet${lead.length === 1 ? '' : 's'} ${aiLead.length ? 'DeepSeek wrote' : 'written'} from the job description's responsibilities and requirements, using its keywords in new wording. Review them and be ready to discuss them in an interview.`);
  }
  if (skills.used.length) {
    notes.push(`Named the job's ${skills.used.join(', ')} in the latest role so a recruiter sees them in its first lines. Be ready to discuss them in an interview.`);
  }
  if (projectWeave.used.length) {
    notes.push(`Named the job's ${projectWeave.used.join(', ')} in project bullets and tech lines where the work fits. Be ready to discuss them in an interview.`);
  }
  if (older) notes.push(`Added a predictive maintenance bullet to ${older} because the job is about manufacturing work. Review it and be ready to discuss it in an interview.`);
  if (imaging.used) notes.push(`Named the job's ${imaging.used} in the MRI project's preprocessing bullet. Be ready to discuss it in an interview.`);
  return {
    ...plan,
    experience,
    projects,
    // The summary and Skills section repeat these terms (addJdKeywords).
    wovenTerms: unique([...(plan.wovenTerms || []), ...skills.used, ...projectWeave.used]),
    notes,
  };
}

// Work on machines belongs to the employer that has them: a manufacturing
// posting gets its predictive maintenance line under the manufacturing role,
// never under the latest one (a law firm).
const MANUFACTURING_JD_RE = /\bpredictive\s+maintenance\b|\bequipment\s+(?:failures?|health|reliability)\b|\b(?:smart|semiconductor)\s+manufacturing\b|\bmanufacturing\s+(?:analytics|process(?:es)?|test|data|systems?|operations?|environments?|equipment|yield)\b/i;
const MAINTENANCE_BULLET = 'Built **predictive maintenance** models with **PyTorch** and **TensorFlow** to forecast equipment failures and optimize maintenance schedules across manufacturing systems.';

function addManufacturingWork(experience, latestId, jd) {
  if (!MANUFACTURING_JD_RE.test(jd || '')) return '';
  const role = experience.find((item) => item.id !== latestId && /\bmanufactur/i.test(item.bullets.join(' ')));
  if (!role || /predictive\s+maintenance|equipment\s+failure/i.test(role.bullets.join(' '))) return '';
  role.bullets.splice(Math.min(1, role.bullets.length), 0, MAINTENANCE_BULLET);
  return String(role.id).toUpperCase();
}

// Segmentation tools fit one real piece of work: preparing 3D MRI volumes.
const SEGMENTATION_TOOL_RE = /\b(SAM(?:\s?2)?|nnU-Net|MONAI|U-Net)\b/;

function addSegmentationTool(projects, masterProjects, jd) {
  const tool = SEGMENTATION_TOOL_RE.exec(jd || '')?.[1];
  if (!tool) return { projects, used: '' };
  let used = '';
  const next = projects.map((project) => {
    const bullets = project.bullets || masterProjects.find((item) => item.id === project.id)?.bullets || [];
    if (used || !/\bMRI\b/.test(bullets.join(' '))) return project;
    return {
      ...project,
      bullets: bullets.map((bullet) => {
        if (used || !/\bpreprocessing\b(?!\s*\()/i.test(bullet)) return bullet;
        used = tool;
        return bullet.replace(/\bpreprocessing\b(\*\*)?/i, (match) => `${match} (${tool} segmentation of 3D MRI volumes)`);
      }),
    };
  });
  return { projects: next, used };
}

// Recruiter-email wording that must never reach the resume, even if the AI
// or the title extractor picked it up from a pasted email.
// Screen-reader text a job page can leak into the title (Workday).
const PAGE_TEXT_RE = /\s*\b(?:page\s+is\s+loaded|skip\s+to\s+(?:main\s+)?content)\b/gi;
const RECRUITER_NOISE_RE = /\b(?:(?:urgent(?:ly)?|immediate(?:ly)?|hot|now)\s+(?:hiring|requirement|opening|need)|urgent(?:ly)?\s+need(?:ed)?|job\s+alert)\b\s*(?:for\s+)?[:\-–—|!]*\s*/gi;

export function scrubRecruiterNoise(plan) {
  const scrub = (text) => normalizeText(String(text || '').replace(RECRUITER_NOISE_RE, '').replace(PAGE_TEXT_RE, ''));
  return {
    ...plan,
    summary: scrub(plan.summary),
    experience: (plan.experience || []).map((role) => ({
      ...role,
      ...(role.title ? { title: scrub(role.title) } : {}),
      bullets: (role.bullets || []).map(scrub),
    })),
  };
}

// Tool-like JD terms outside the taxonomy: short, every word capitalized
// ("ServiceNow", "Google Sheets"), so phrases like "Monitor power" are skipped.
// Conferences a research posting lists ("publications at ICML") are not skills.
const NOT_A_SKILL_RE = /\b(?:ICML|NeurIPS|NIPS|ICLR|CVPR|ICCV|ECCV|WACV|MICCAI|ACL|EMNLP|NAACL|AAAI|IJCAI|KDD|SIGIR|SIGMOD|VLDB|ICRA|IROS)\b/i;

function toolLikeTerms(jd, resumeText) {
  return extractUnknownTerms(jd, resumeText)
    .filter((term) => !NOT_A_SKILL_RE.test(term) && !isNonSkillTerm(term))
    .filter((term) => {
      const words = term.split(/\s+/).filter(Boolean);
      return words.length <= 3 && words.every((word) => /^[A-Z0-9]/.test(word));
    });
}

const MAX_ADDED_KEYWORDS = 14;
// Additional Skills is a short list of the job's extra tools, not a dump of
// every term the posting names.
const MAX_ADDITIONAL_ADDED = 5;
const MAX_SUMMARY_KEYWORDS = 4;
const MAX_UNSHOWN_TERMS = 3;

/**
 * The job's most important terms (required first) that the resume has but
 * neither the summary nor the latest role names. Umbrella labels ("Machine
 * Learning", "Data Science") are skipped: the opening line already covers them.
 */
function unshownTopTerms(plan, master, jd, skip = new Set()) {
  const latestId = (master.experience || [])[0]?.id;
  const latest = (plan.experience || []).find((role) => role.id === latestId);
  const shown = [plan.summary || '', ...((latest && latest.bullets) || [])].join(' ').replace(/\*\*/g, '');
  return analyzeJd(jd).keywords
    .filter((keyword) => keyword.score !== false && keyword.category !== 'Domain')
    .filter((keyword) => !UMBRELLA_TERMS.has(keyword.name.toLowerCase()) && !skip.has(keyword.name.toLowerCase()))
    .sort((a, b) => Number(Boolean(b.required)) - Number(Boolean(a.required)) || (b.weight || 0) - (a.weight || 0))
    .slice(0, 10)
    .filter((keyword) => {
      const term = TERM_BY_NAME.get(keyword.name.toLowerCase());
      return term && countTerm(shown, term) === 0;
    })
    .slice(0, MAX_UNSHOWN_TERMS)
    .map((keyword) => keyword.name);
}
const ADDITIONAL_GROUP = 'Additional Skills';

/**
 * Place the "Working knowledge of …" sentence after the proven strengths
 * ("Deep expertise in …") and before "Most recently, …", so the summary
 * leads with real experience and added keywords come last.
 */
function insertWorkingKnowledge(summary = '', sentence = '') {
  const text = normalizeText(summary);
  if (!text) return sentence;
  // Split only at a sentence end followed by a capital so "Node.js" stays whole.
  const sentences = text.split(/(?<=[.!?])\s+(?=[A-Z*])/);
  const plain = (item) => item.replace(/\*\*/g, '');
  const recent = sentences.findIndex((item, i) => i > 0 && /^(?:Most recently|Currently pursuing)\b/i.test(plain(item)));
  const at = recent > 0 ? recent : sentences.length;
  // A one-tool sentence ("Hands-on experience with C++.") reads as an
  // afterthought and often wraps onto a line of its own, so a single tool
  // joins the sentence before it instead.
  const single = /^Hands-on experience with ([^,]+?)\.$/.exec(plain(sentence));
  if (single && !/\band\b/.test(single[1]) && at > 0) {
    sentences[at - 1] = `${sentences[at - 1].replace(/[.!?]$/, '')}, plus hands-on experience with ${single[1]}.`;
    return normalizeText(sentences.join(' '));
  }
  sentences.splice(at, 0, sentence);
  return normalizeText(sentences.join(' '));
}

/**
 * Fill the job's missing keywords into the skills section and the summary,
 * including terms the master resume does not contain. This is opt-out
 * (Settings) because it trades strict factuality for ATS coverage; the plan
 * notes list every added term so the user can review it before applying.
 */
export function addJdKeywords(plan, master, jd) {
  const report = buildAtsReport(materializePlan(master, plan), jd);
  const resumeText = String(report.resumeText || '').toLowerCase();
  const missing = (report.missing || []).filter((keyword) => keyword.score !== false);
  const missingNames = new Set(missing.map((keyword) => keyword.name.toLowerCase()));
  const genericTerms = new Set(focusTermsFromJd(jd, report.unsupportedFocus || []));
  // "DPR Construction", "Qualcomm AI Hub": the hiring company and its
  // products are never the candidate's skills.
  const companyWords = targetCompanyNames(jd, master)
    .flatMap((name) => name.toLowerCase().split(/\s+/))
    .filter((word) => word.length >= 2);
  const namesCompany = (term) => term.toLowerCase().split(/\s+/).some((word) => companyWords.includes(word));
  const focusTerms = unique([
    ...genericTerms,
    ...toolLikeTerms(jd, report.resumeText),
  ]).filter((term, index, all) => (
    !namesCompany(term)
    && !missingNames.has(term.toLowerCase())
    && !resumeText.includes(term.toLowerCase())
    && all.findIndex((other) => other.toLowerCase() === term.toLowerCase()) === index
  ));
  // Terms leadLatestRoleWithJd named in the latest role: the summary and the
  // Skills section must name them too, or the three parts disagree.
  const woven = (plan.wovenTerms || []).filter((name) => TERM_BY_NAME.has(name.toLowerCase()));
  // The job's top terms that the resume shows only in Skills or an older role
  // ("Data Quality" for Meta): a recruiter reads the summary and the latest
  // role first, so the summary names them too.
  const unshown = unshownTopTerms(plan, master, jd, missingNames);
  if (!missing.length && !focusTerms.length && !woven.length && !unshown.length) return plan;

  const matchedTerms = (report.matched || [])
    .map((keyword) => TERM_BY_NAME.get(keyword.name.toLowerCase()))
    .filter(Boolean);
  const isMatched = (item) => matchedTerms.some((term) => countTerm(item, term) > 0);
  const skills = (plan.skills || []).map((group) => ({ label: group.label, items: [...(group.items || [])] }));
  const additions = new Map();
  const added = [];

  const queue = (label, name) => {
    if (isNonSkillTerm(name)) return;
    const existing = skills.find((group) => group.label === label);
    const targetLabel = existing ? label : ADDITIONAL_GROUP;
    // "Power BI" or "Python" already listed in another row is never repeated
    // under Additional Skills.
    if (skills.some((group) => group.items.some((item) => item.toLowerCase() === name.toLowerCase()))) return;
    // "CI/CD" already shown inside "Azure (DevOps, CI/CD)" is never listed twice.
    const known = TERM_BY_NAME.get(name.toLowerCase());
    if (known && skills.some((group) => countTerm(group.items.join(' | '), known) > 0)) return;
    if (!additions.has(targetLabel)) additions.set(targetLabel, []);
    const list = additions.get(targetLabel);
    if (list.some((item) => item.toLowerCase() === name.toLowerCase())) return;
    if (targetLabel === ADDITIONAL_GROUP && list.length >= MAX_ADDITIONAL_ADDED) return;
    list.push(name);
    added.push(name);
  };

  const skillsText = skills.flatMap((group) => group.items).join(' | ');
  for (const name of woven) {
    const term = TERM_BY_NAME.get(name.toLowerCase());
    if (countTerm(skillsText, term) === 0) queue(GROUP_FOR_CATEGORY[term.category] || ADDITIONAL_GROUP, name);
  }
  for (const keyword of missing.slice(0, MAX_ADDED_KEYWORDS)) {
    queue(GROUP_FOR_CATEGORY[keyword.category] || ADDITIONAL_GROUP, keyword.name);
  }
  // "Tableau, Looker" without the Power BI the bullets describe looks like a
  // gap, so a BI list names it too.
  const powerBi = TERM_BY_NAME.get('power bi');
  if (added.some((name) => TERM_BY_NAME.get(name.toLowerCase())?.category === powerBi.category)
    && countTerm(resumeText, powerBi) > 0) {
    queue(GROUP_FOR_CATEGORY[powerBi.category], powerBi.name);
  }
  for (const term of focusTerms) {
    if (added.length >= MAX_ADDED_KEYWORDS + 4) break;
    queue(ADDITIONAL_GROUP, term);
  }
  const summaryText = normalizeText(plan.summary || '').replace(/\*\*/g, '');
  const wovenForSummary = woven.filter((name) => countTerm(summaryText, TERM_BY_NAME.get(name.toLowerCase())) === 0);
  if (!added.length && !wovenForSummary.length && !unshown.length) return plan;

  if (additions.has(ADDITIONAL_GROUP) && !skills.some((group) => group.label === ADDITIONAL_GROUP)) {
    // The new group always goes last; the fitters drop other groups first
    // (keepGroups in fit.js), so it survives trimming.
    skills.push({ label: ADDITIONAL_GROUP, items: [] });
  }
  for (const group of skills) {
    const extra = additions.get(group.label);
    if (!extra) continue;
    // Matched items stay first; added terms go next, ahead of unmatched items,
    // so the fitter trims unrelated tools before the new job keywords.
    const matchedItems = group.items.filter(isMatched);
    const rest = group.items.filter((item) => !isMatched(item));
    group.items = [...matchedItems, ...extra, ...rest];
  }

  // The summary claims "hands-on" only for tools a bullet or project line
  // below it names; a recruiter who looks for the proof has to find it.
  const proof = [
    ...(plan.experience || []).flatMap((role) => role.bullets || []),
    ...(plan.projects || []).flatMap((project) => [...(project.bullets || []), project.tech || '']),
  ].join(' ').replace(/\*\*/g, '');
  const backed = (name) => {
    const term = TERM_BY_NAME.get(name.toLowerCase());
    return term ? countTerm(proof, term) > 0 : proof.toLowerCase().includes(name.toLowerCase());
  };
  const summaryTerms = unique([
    ...wovenForSummary,
    ...[
      ...missing.filter((keyword) => keyword.required).map((keyword) => keyword.name),
      ...focusTerms,
      ...missing.map((keyword) => keyword.name),
    ].filter((name) => added.includes(name)),
  ]).slice(0, MAX_SUMMARY_KEYWORDS)
    .concat(unshown)
    .filter((name, index, all) => all.findIndex((other) => other.toLowerCase() === name.toLowerCase()) === index)
    // The list names tools only: "Hands-on experience with Segmentation and
    // Experimentation" reads as a keyword dump; Skills carries those.
    .filter((name) => {
      const term = TERM_BY_NAME.get(name.toLowerCase());
      if (term) return !isMethodTerm(term) && !/^(?:Practices|Domain|Statistics)$/.test(term.category);
      return !genericTerms.has(name);
    })
    // "Big Data" and "Data Governance" are fields, not tools to be hands-on with.
    .filter((name) => backed(name) && !/^(?:html|css|git|github|big data|data(?:\s+[a-z&]+){1,2})$/i.test(name))
    .slice(0, MAX_SUMMARY_KEYWORDS + MAX_UNSHOWN_TERMS)
    // Tool names keep their casing; generic JD phrases such as "Cooling" read
    // better in lower case inside a sentence. Acronyms stay upper case.
    .map((name) => (genericTerms.has(name) && name !== name.toUpperCase() ? name.toLowerCase() : name));
  const summary = summaryTerms.length
    ? insertWorkingKnowledge(plan.summary, `Hands-on experience with ${joinNatural(summaryTerms)}.`)
    : plan.summary;

  return {
    ...plan,
    summary,
    skills,
    addedKeywords: added,
    notes: [
      ...(plan.notes || []),
      ...(added.length
        ? [`Added ${added.length} job keyword${added.length === 1 ? '' : 's'} to Skills: ${added.join(', ')}. Review them and be ready to discuss them in an interview.`]
        : []),
    ],
  };
}

export function normalizePlan(plan = {}, master = {}) {
  const roles = master.experience || [];
  const projects = master.projects || [];
  let experience = Array.isArray(plan.experience) ? plan.experience : [];
  if (!experience.length) experience = roles.map((r) => ({ id: r.id, bullets: r.bullets || [] }));
  experience = roles.map((role) => {
    const incoming = experience.find((r) => r.id === role.id) || {};
    const bullets = Array.isArray(incoming.bullets) ? incoming.bullets.filter((b) => typeof b === 'string' && b.trim()) : role.bullets || [];
    const title = typeof incoming.title === 'string' ? normalizeText(incoming.title) : '';
    const company = typeof incoming.company === 'string' ? normalizeText(incoming.company) : '';
    // Keep the master's dash style: normalizeText would turn "–" into "-".
    const dates = typeof incoming.dates === 'string' ? String(incoming.dates).replace(/\s+/g, ' ').trim() : '';
    return {
      id: role.id,
      bullets: bullets.length ? bullets : role.bullets || [],
      ...(title ? { title } : {}),
      ...(company ? { company } : {}),
      ...(dates ? { dates } : {}),
    };
  });

  let projectsPlan = Array.isArray(plan.projects) ? plan.projects : [];
  if (!projectsPlan.length) {
    projectsPlan = defaultProjects(master).map((project) => ({
      id: project.id,
      bullets: project.bullets || [],
    }));
  }
  projectsPlan = projectsPlan
    .map((incoming) => {
      const project = projects.find((p) => p.id === incoming.id);
      if (!project) return null;
      const bullets = Array.isArray(incoming.bullets) ? incoming.bullets.filter((b) => typeof b === 'string' && b.trim()) : project.bullets || [];
      const tech = typeof incoming.tech === 'string' && incoming.tech.trim() ? normalizeText(incoming.tech) : '';
      return { id: project.id, bullets: bullets.length ? bullets : project.bullets || [], ...(tech ? { tech } : {}) };
    })
    .filter(Boolean)
    .slice(0, MAX_PROJECTS);
  // If a saved or AI plan referenced only stale project ids, fall back to the
  // featured projects instead of silently rendering an empty section.
  if (!projectsPlan.length) {
    projectsPlan = defaultProjects(master).map((project) => ({
      id: project.id,
      bullets: project.bullets || [],
    }));
  }

  let skills = Array.isArray(plan.skills) ? plan.skills : [];
  if (!skills.length) skills = master.skills || [];
  skills = skills
    .map((group) => ({
      label: String(group.label || '').trim(),
      items: (group.items || []).map((item) => String(item).trim()).filter(Boolean),
    }))
    .filter((group) => group.label && group.items.length);

  const summary = normalizeText(plan.summary || master.summary || '');
  const certifications = Array.isArray(plan.certifications)
    ? plan.certifications.filter((c) => c && c.items)
    : (master.certifications || []);
  return {
    source: plan.source || 'local',
    summary,
    experience,
    projects: projectsPlan,
    skills,
    certifications,
    notes: Array.isArray(plan.notes) ? plan.notes : [],
    alignment: Array.isArray(plan.alignment) ? plan.alignment : [],
    layout: plan.layout && typeof plan.layout === 'object' ? plan.layout : null,
    format: plan.format && typeof plan.format === 'object' ? plan.format : null,
    targetTitle: typeof plan.targetTitle === 'string' ? normalizeText(plan.targetTitle) : '',
    hideLinks: Array.isArray(plan.hideLinks) ? plan.hideLinks.map(String) : [],
  };
}

const HIDDEN_LINK_RE = { linkedin: /linkedin/i, github: /github/i, portfolio: /portfolio/i };

/** The profile without the links the custom instructions said to leave off. */
function visibleProfile(profile = {}, hide = []) {
  const rules = hide.map((name) => HIDDEN_LINK_RE[name]).filter(Boolean);
  if (!rules.length) return profile;
  return {
    ...profile,
    links: (profile.links || []).filter((link) => !rules.some((re) => re.test(`${link.label || ''} ${link.url || ''}`))),
  };
}

export function materializePlan(master, plan) {
  const safe = normalizePlan(plan, master);
  const roles = master.experience || [];
  const projects = master.projects || [];
  return {
    profile: visibleProfile(master.profile, safe.hideLinks),
    summary: safe.summary,
    experience: roles.filter((role) => !(safe.format?.omitRoles || []).includes(role.id)).map((role) => {
      const selected = safe.experience.find((r) => r.id === role.id);
      return {
        ...role,
        ...(selected?.title ? { title: selected.title } : {}),
        ...(selected?.company ? { company: selected.company } : {}),
        ...(selected?.dates ? { dates: selected.dates } : {}),
        bullets: selected?.bullets?.length ? selected.bullets : (role.bullets || []),
      };
    }),
    projects: safe.projects.map((selected) => {
      const project = projects.find((p) => p.id === selected.id) || selected;
      // A tech line the tailoring extended with the job's tools wins.
      const name = String(project.name || '').replace(/\bScrapper\b/g, 'Scraper');
      return { ...project, name, bullets: selected.bullets, ...(selected.tech ? { tech: selected.tech } : {}) };
    }),
    skills: safe.skills,
    education: educationFor(master, safe.format),
    certifications: safe.certifications,
    layout: safe.layout,
    format: safe.format,
    targetTitle: safe.targetTitle,
    meta: { ...(master.meta || {}), tailored: true, source: safe.source },
  };
}

export function resumePlainText(master, plan) {
  const data = materializePlan(master, plan);
  const p = data.profile || {};
  const lines = [];
  if (p.name) lines.push(p.name);
  const contact = [p.phone, p.email, ...(p.links || []).map((l) => l.label)].filter(Boolean);
  if (contact.length) lines.push(contact.join(' | '));
  lines.push('', 'SUMMARY', String(data.summary || '').replace(/\*\*/g, ''));
  lines.push('', 'WORK EXPERIENCE');
  for (const role of data.experience) {
    lines.push(`${role.title}, ${role.company}\t${role.dates}`);
    for (const bullet of role.bullets || []) lines.push(`• ${String(bullet).replace(/\*\*/g, '')}`);
  }
  lines.push('', 'PROJECTS');
  for (const project of data.projects) {
    const link = String(project.link || project.url || '').trim();
    const source = link ? ` | ${link}` : project.private ? ' | Private project' : '';
    lines.push(`${project.name} | ${project.tech}${source}`);
    for (const bullet of project.bullets || []) lines.push(`• ${String(bullet).replace(/\*\*/g, '')}`);
  }
  lines.push('', 'TECHNICAL SKILLS');
  for (const group of data.skills || []) {
    lines.push(`${group.label}: ${(group.items || []).join(skillSeparator(group))}`);
  }
  const schools = educationList(data.education);
  if (schools.length) {
    lines.push('', 'EDUCATION');
    for (const edu of schools) {
      lines.push(`${edu.school}\t${edu.dates || ''}`);
      if (edu.degree) lines.push(edu.degree);
      if (edu.coursework) lines.push(`Coursework: ${edu.coursework}`);
    }
  }
  if ((data.certifications || []).length) {
    lines.push('', 'ACCOMPLISHMENTS / CERTIFICATIONS');
    for (const cert of data.certifications) {
      lines.push(`• ${cert.org}: ${cert.items}`);
    }
  }
  return lines.join('\n').replace(/\t\t+/g, '\t').trim();
}

export function planStats(plan) {
  const experience = (plan.experience || []).reduce((n, r) => n + r.bullets.length, 0);
  const projects = (plan.projects || []).reduce((n, p) => n + p.bullets.length, 0);
  const skills = (plan.skills || []).reduce((n, g) => n + g.items.length, 0);
  return { experience, projects, skills, projectsCount: (plan.projects || []).length, groups: (plan.skills || []).length };
}
