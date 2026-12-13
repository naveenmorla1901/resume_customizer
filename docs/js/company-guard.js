/**
 * Keep the hiring company's name out of the resume. A bullet such as
 * "Tuned components of the Zoom serving stack" under a different employer
 * is false, and a recruiter at Zoom spots it at once.
 */
import { TAXONOMY } from './taxonomy.js';
import { resumeToText } from './ats.js';
import { normalizeText } from './util.js';

// Capitalized words that start or fill sentences in a posting but are not
// company names.
const COMMON = new Set(`a about across all also an and any apply are as at be benefits but by candidates careers
company compensation customers data day design do each employer engineering equal every experience for from
global help here how if in inc join job learn llc ltd make more most our opportunity or people preferred product
qualifications remote hybrid requirements responsibilities role salary science senior staff team teams that the their
there these they this those to today united states us usa we what when where who why will with work world you your
north america americas europe new york san francisco seattle austin boston chicago california texas washington
monday friday january february march april may june july august september october november december
engineer engineers scientist scientists machine learning artificial intelligence ai ml applied research platform
platforms cloud software systems services solutions technology technologies group labs inc. corp corporation
principal lead manager director head intern internship program graduate university
developer developers analyst analysts architect architects consultant consultants specialist specialists
administrator researcher researchers coordinator strategist statistician programmer technician operator designer
designers associate assistant`.split(/\s+/).filter(Boolean));

// Words after which "with" introduces a tool, either case of the first letter.
const TOOL_LEAD_WORDS = `experience experienced familiarity familiar working work worked proficiency proficient
expertise knowledge comfortable comfort skill skills hands-on fluency fluent`.split(/\s+/).filter(Boolean)
  .map((word) => `[${word[0].toUpperCase()}${word[0]}]${word.slice(1)}`).join('|');
const CANDIDATE = "[A-Z][A-Za-z0-9&.'’-]*(?:\\s+[A-Z][A-Za-z0-9&.'’-]*){0,2}";
const PATTERNS = [
  new RegExp(`\\b(?:at|join|about|to|from|for)\\s+(${CANDIDATE})`, 'g'),
  // "with" names a tool after experience words ("Experience working with
  // CTGAN", "familiarity with Kiro"), so only other uses count.
  new RegExp(`(?<!\\b(?:${TOOL_LEAD_WORDS})\\s+)\\b[Ww]ith\\s+(${CANDIDATE})`, 'g'),
  new RegExp(`(?:^|[\\n.!?]\\s*)(${CANDIDATE})\\s+(?:is|are|was|helps|builds|empowers|provides|offers|believes|creates|connects|enables|powers|serves|makes|has)\\b`, 'g'),
  new RegExp(`\\b(${CANDIDATE})['’]s\\b`, 'g'),
];

function escapeRegExp(value = '') {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isKnownTerm(word) {
  // "GANs" and "LLMs" are the plural of a known skill, not a name.
  const forms = [word.toLowerCase(), word.toLowerCase().replace(/s$/, '')];
  return TAXONOMY.some((term) => [term.name, ...(term.aliases || [])].some((alias) => forms.includes(String(alias).toLowerCase())));
}

/**
 * Likely names of the hiring company (and its products) from the posting,
 * plus any name passed in. Words that also appear in the master resume are
 * never treated as the company, so "Azure" or "Python" cannot be blocked.
 */
export function targetCompanyNames(jd = '', master = {}, explicit = []) {
  const text = String(jd || '');
  const masterText = resumeToText(master).toLowerCase();
  const found = new Set();
  const inMaster = (value) => new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(value.toLowerCase())}(?![A-Za-z0-9])`).test(masterText);
  const usable = (word) => word.length >= 2 && /^[A-Z]/.test(word)
    && !COMMON.has(word.toLowerCase()) && !isKnownTerm(word) && !inMaster(word);
  // A word counts on its own only when the posting also uses it without a
  // neighbouring name word: "Zoom" in "At Zoom," yes; "One" in "Capital One" no.
  const standalone = (word) => {
    const re = new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(word)}(?![A-Za-z0-9])`, 'g');
    const nameNeighbour = (value) => Boolean(value) && /^[A-Z]/.test(value) && !COMMON.has(value.toLowerCase());
    let match;
    while ((match = re.exec(text))) {
      // Only a word joined by plain spaces is part of the same name.
      const before = text.slice(0, match.index).match(/([A-Za-z0-9&-]+) +$/)?.[1];
      const after = text.slice(match.index + word.length).match(/^(?:['’]s)? +([A-Za-z0-9&-]+)/)?.[1];
      if (!nameNeighbour(before) && !nameNeighbour(after)) return true;
    }
    return false;
  };
  const consider = (raw) => {
    const words = normalizeText(raw).replace(/['’]s$/, '').split(/\s+/)
      .map((word) => word.replace(/[.,'’:]+$/, '').replace(/['’]s$/, ''))
      .filter(Boolean);
    const names = words.filter(usable);
    if (!names.length) return;
    if (names.length > 1) found.add(names.join(' '));
    for (const word of names) if (standalone(word)) found.add(word);
  };
  for (const pattern of PATTERNS) {
    pattern.lastIndex = 0;
    let match;
    while ((match = pattern.exec(text))) consider(match[1]);
  }
  for (const name of [explicit].flat().filter(Boolean)) {
    consider(String(name));
    const whole = normalizeText(String(name));
    if (whole && !new RegExp(`\\b${escapeRegExp(whole.toLowerCase())}\\b`).test(masterText)) found.add(whole);
  }
  return [...found];
}

export function mentionsCompany(text = '', names = []) {
  const value = String(text || '').replace(/\*\*/g, '');
  return names.some((name) => new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(name)}(?![A-Za-z0-9])`).test(value));
}

/** Drop bullets and summary sentences that name the hiring company. */
export function removeCompanyMentions(plan, names = []) {
  if (!names.length) return { plan, removed: 0 };
  let removed = 0;
  const experience = (plan.experience || []).map((role) => {
    const bullets = (role.bullets || []).filter((bullet) => {
      const hit = mentionsCompany(bullet, names);
      if (hit) removed += 1;
      return !hit;
    });
    const leadDropped = (role.bullets || []).slice(0, role.jdLead || 0).filter((b) => mentionsCompany(b, names)).length;
    return { ...role, bullets, ...(role.jdLead ? { jdLead: Math.max(0, role.jdLead - leadDropped) } : {}) };
  });
  const sentences = normalizeText(plan.summary || '').split(/(?<=[.!?])\s+(?=[A-Z*])/);
  const kept = sentences.filter((sentence, index) => index === 0 || !mentionsCompany(sentence, names));
  if (kept.length !== sentences.length) removed += sentences.length - kept.length;
  // The opening sentence stays, with the name taken out ("… at Zoom" → "…").
  if (kept[0] && mentionsCompany(kept[0], names)) {
    for (const name of names) {
      kept[0] = kept[0].replace(new RegExp(`\\s*\\b(?:at|for|with|to)\\s+${escapeRegExp(name)}\\b`, 'g'), '')
        .replace(new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(name)}(?:['’]s)?\\s*`, 'g'), '');
    }
    removed += 1;
  }
  return { plan: { ...plan, experience, summary: normalizeText(kept.join(' ')) }, removed };
}
