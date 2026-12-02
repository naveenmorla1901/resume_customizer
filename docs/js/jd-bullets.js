/**
 * Turn a job description's responsibility lines into past-tense resume
 * bullets ("Design and deploy LLM agents" -> "Designed and deployed LLM
 * agents"). Used to lead the latest role with the job's own language.
 */
import { TAXONOMY } from './taxonomy.js';
import { countTerm } from './ats.js';
import { PAGE_NOISE_RE, normalizeText } from './util.js';

const IRREGULAR = {
  build: 'built', lead: 'led', drive: 'drove', run: 'ran', write: 'wrote', make: 'made',
  hold: 'held', take: 'took', bring: 'brought', keep: 'kept', grow: 'grew', teach: 'taught',
  find: 'found', oversee: 'oversaw', undertake: 'undertook', set: 'set', put: 'put',
  plan: 'planned', ship: 'shipped', map: 'mapped', commit: 'committed', control: 'controlled',
  forecast: 'forecasted', spearhead: 'spearheaded', 'fine-tune': 'fine-tuned',
  troubleshoot: 'troubleshot', choose: 'chose', seek: 'sought', understand: 'understood',
  think: 'thought', meet: 'met', win: 'won', sell: 'sold', spend: 'spent', send: 'sent',
};

const REGULAR = [
  'design', 'develop', 'deploy', 'implement', 'create', 'architect', 'engineer', 'analyze',
  'analyse', 'automate', 'optimize', 'optimise', 'maintain', 'monitor', 'manage', 'collaborate',
  'partner', 'deliver', 'improve', 'establish', 'define', 'evaluate', 'research', 'prototype',
  'scale', 'integrate', 'mentor', 'support', 'translate', 'communicate', 'present', 'identify',
  'conduct', 'perform', 'ensure', 'apply', 'train', 'validate', 'test', 'document', 'coordinate',
  'prioritize', 'champion', 'contribute', 'enable', 'streamline', 'transform', 'migrate', 'model',
  'measure', 'track', 'report', 'investigate', 'troubleshoot', 'resolve', 'review', 'operate',
  'administer', 'configure', 'guide', 'influence', 'shape', 'explore', 'experiment', 'launch',
  'productionize', 'orchestrate', 'curate', 'collect', 'clean', 'process', 'visualize', 'extract',
  'leverage', 'utilize', 'work', 'assist', 'help', 'advise', 'recommend', 'provide', 'produce',
  'prepare', 'propose', 'execute', 'facilitate', 'serve', 'own', 'accelerate', 'architect',
  'benchmark', 'craft', 'debug', 'derive', 'fine-tune', 'formulate', 'harden', 'instrument',
  'interpret', 'iterate', 'mine', 'modernize', 'package', 'pilot', 'quantify', 'refactor',
  'secure', 'simulate', 'standardize', 'synthesize', 'tune', 'upgrade', 'architect', 'detect',
  'predict', 'segment', 'label', 'annotate', 'query', 'aggregate', 'transform', 'consolidate',
  'enhance', 'refine', 'assess', 'select', 'adopt', 'gather', 'author', 'scope', 'unblock',
  'diagnose', 'stabilize', 'evolve', 'expand', 'reduce', 'increase', 'educate', 'demo',
];

const NOUNISH = new Set([
  'model', 'process', 'test', 'report', 'support', 'research', 'document', 'label', 'query',
  'package', 'forecast', 'experiment', 'map', 'plan', 'work', 'help', 'guide', 'secure',
  'segment', 'review', 'track', 'benchmark', 'pilot', 'engineer', 'architect', 'clean', 'mine',
  'tune', 'train', 'present', 'set', 'run', 'lead', 'control', 'design', 'scale', 'measure',
  'monitor', 'transform', 'aggregate', 'shape', 'craft', 'serve', 'own', 'record', 'deliver',
]);

function regularPast(base) {
  if (/e$/.test(base)) return `${base}d`;
  if (/[^aeiou]y$/.test(base)) return `${base.slice(0, -1)}ied`;
  return `${base}ed`;
}

function gerunds(base) {
  const forms = [`${base}ing`];
  if (/[^e]e$/.test(base)) forms.push(`${base.slice(0, -1)}ing`);
  if (/^(?:plan|ship|map|commit|control|run|set|put|scan)$/.test(base)) forms.push(`${base}${base.slice(-1)}ing`);
  return forms;
}

// Every verb form ("design", "designs", "designing") -> past tense.
const PAST = new Map();
for (const base of [...new Set([...REGULAR, ...Object.keys(IRREGULAR)])]) {
  const past = IRREGULAR[base] || regularPast(base);
  const forms = [base, `${base}s`, `${base}es`, past, ...gerunds(base)];
  if (/[^aeiou]y$/.test(base)) forms.push(`${base.slice(0, -1)}ies`);
  for (const form of forms) PAST.set(form, past);
}

const LEAD_IN_RE = /^(?:(?:in\s+this\s+role,?\s+)?(?:you(?:'|’)ll|you\s+will|you\s+are\s+going\s+to|the\s+(?:ideal\s+)?candidate\s+will|candidate\s+will|will)(?:\s+be)?(?:\s+responsible\s+for)?|(?:be\s+)?responsible\s+for|responsibilities\s+include|ability\s+to|be\s+able\s+to|able\s+to|help\s+us|help)\s+/i;
const NOISE_RE = /\b(?:resume|cv|rate|rates|visa|c2c|w2|1099|h-?1b|green\s*card|gc|citizen(?:ship)?|contact|e-?mail|phone|call|apply|reply|respond|linkedin|interview|salary|compensation|benefits?|pto|401k|equal\s+opportunity|years?\s+of|degree|bachelor|master'?s|phd|relocat\w*|travel|sponsor\w*|onsite|hybrid|remote|location|duration|(?:our|end|direct)\s+client|vendor|recruit\w*|hiring|urgent|immediate|asap)\b/i;
const RESP_HEADING_RE = /^(?:key\s+|core\s+|primary\s+|main\s+)?(?:responsibilities|duties|job\s+duties|what\s+you(?:'|’)?ll\s+(?:do|be\s+doing)|what\s+you\s+will\s+do|the\s+role|role\s+(?:description|overview)|day[ -]to[ -]day|in\s+this\s+role|your\s+impact|the\s+work)\b/i;
const OTHER_HEADING_RE = /^(?:requirements|required|qualifications|minimum|basic|preferred|nice[ -]to[ -]have|bonus|skills|about\s+(?:you|us|the\s+company)|who\s+you\s+are|what\s+you(?:'|’)?ll\s+need|what\s+we(?:'|’)?re\s+looking\s+for|benefits|perks|compensation|why\s+join)\b/i;

const TERMS = TAXONOMY.filter((term) => term.score !== false);

// Lines that describe the job, not work someone did: traits ("maintain
// expertise in …"), scope words ("assigned", "the role owns", "as needed"),
// dangling pronouns ("pipelines that feed it"), menus ("or other approved
// languages"), and quoted slogans ("find the "story" in the data").
const TRAIT_RE = /^\S+\s+(?:\S+\s+)?(?:expertise|knowledge|understanding|familiarity|proficiency|passion|curiosity|ability|abilities|skills?|awareness)\b/i;
const NOT_WORK_RE = /\b(?:assigned|approved|as\s+needed|as\s+required|as\s+appropriate|other\s+duties|the\s+role|this\s+role|the\s+position|this\s+position|or\s+other|and\/or|etc|(?:including\s+)?experience\s+(?:with|in)|familiarity\s+with|knowledge\s+of|or\s+similar)\b|;|,\s+or\s/i;
// Openers a recruiter reads as a junior or passive part in the work; such a
// line is used only when nothing stronger is left.
const WEAK_START_RE = /^(?:assisted|helped|supported|contributed|participated|utilized|used|worked|built\s+relationships|enabled)\b/i;
const ROLE_END_RE = /\b(?:engineer|scientist|analyst|developer|architect|manager|specialist|consultant|lead|director|intern)s?$/i;
const DANGLING_RE = /\b(?:it|them|this|these|those)(?:[.,;]|$)|\bthat\s+feed\s+it\b/;
const QUOTE_RE = /["“”]/;

// Job titles and team names a JD capitalizes mid-sentence ("with Engineers,
// Product Managers, and Business Partners") read as shouting in a bullet.
const ROLE_CAPS_RE = /(?<=\S\s)(?:(?:Software|Data|ML|Machine Learning|Product|Business|Program|Project|Platform|Partner)\s+)?(?:Engineers?|Scientists?|Analysts?|Managers?|Partners?|Leaders?|Stakeholders?|Executives?|Designers?|Researchers?|Developers?|Teams?)\b/g;

function lowerRoleNouns(text) {
  return text.replace(ROLE_CAPS_RE, (match) => match.replace(/\b([A-Z])([a-z]+)\b/g, (word, first, rest) => `${first.toLowerCase()}${rest}`));
}

// Requirement lines that start with the trait itself ("Understanding of AI
// technologies", "Experience with …"), and asides set off by a dash.
const REQUIREMENT_START_RE = /^(?:understanding|knowledge|familiarity|experience|proficiency|expertise|exposure|comfort|fluency|background)\b/i;
const DASH_ASIDE_RE = /\s[-–—]\s/;
// "3+ years of hands-on experience", "Proven track record of", "Demonstrated
// experience in" — only when an "-ing" verb follows, so the rest of the line
// is real work ("Experience with Spark" has no verb and stays a requirement).
const REQUIREMENT_PREFIX_RE = /^(?:(?:minimum\s+(?:of\s+)?)?\d+\s*\+?\s*(?:\(?\w+\)?\s+)?(?:years?|yrs?)\s+(?:of\s+)?)?(?:(?:proven|demonstrated|strong|solid|hands-on|deep|extensive|practical|professional|industry|relevant|prior)\s+)*(?:experience|track\s+record|history)\s+(?:of\s+|in\s+|with\s+)?(?=[a-z]+ing\b)/i;

// "Build or maintain …" (a choice of duties), "frameworks such as PyTorch or
// JAX" (a menu of tools), and "Engineer with LLMs: prompts, …" (a label).
const CHOICE_RE = /^[a-z-]+\s+or\s+[a-z-]+\b|\bsuch\s+as\b[^.]*\bor\b|\S:\s/i;

function usableLine(line) {
  return !TRAIT_RE.test(line) && !NOT_WORK_RE.test(line) && !DANGLING_RE.test(line) && !QUOTE_RE.test(line)
    && !REQUIREMENT_START_RE.test(line) && !DASH_ASIDE_RE.test(line) && !CHOICE_RE.test(line);
}

// Swap the opening verb so a bullet does not read as the JD's sentence.
const VERB_SYNONYMS = {
  designed: 'Architected', built: 'Engineered', developed: 'Built', deployed: 'Shipped',
  led: 'Spearheaded', partnered: 'Collaborated', collaborated: 'Partnered', created: 'Developed',
  implemented: 'Delivered', managed: 'Owned', monitored: 'Tracked', analyzed: 'Evaluated',
  evaluated: 'Assessed', optimized: 'Improved', improved: 'Enhanced', maintained: 'Operated',
  mentored: 'Coached', established: 'Instituted', defined: 'Shaped', drove: 'Led',
  // "worked with large datasets" is not partnering and "supported architects"
  // is not enabling them, so those keep their own verb.
  utilized: 'Used', automated: 'Streamlined', conducted: 'Ran',
  performed: 'Executed', researched: 'Investigated', translated: 'Converted', owned: 'Led',
};

/**
 * Real scale phrases from the latest role ("50,000+ active cases", "15+
 * leadership stakeholders"). Percentages are outcomes of one specific bullet,
 * so they are never moved onto another bullet.
 */
export function scalePhrases(bullets = []) {
  const text = bullets.join(' ').replace(/\*\*/g, '');
  const seen = new Set();
  const phrases = [];
  for (const match of text.matchAll(/(\d[\d,]*\+?)\s+((?:[A-Za-z-]+\s+){0,3}[A-Za-z-]+)/g)) {
    const number = match[1];
    if (seen.has(number)) continue;
    const words = match[2].split(/\s+/);
    const end = words.map((word) => /(?:s|KPIs)$/.test(word) && !/^(?:across|across|years?|is|was|has)$/i.test(word)).lastIndexOf(true);
    if (end < 0) continue;
    const stop = words.slice(0, end + 1).findIndex((word) => /^(?:across|for|to|and|with|by|in|of|from)$/i.test(word));
    const kept = words.slice(0, stop >= 0 ? stop : end + 1);
    if (!kept.length || !/(?:s|KPIs)$/.test(kept[kept.length - 1])) continue;
    seen.add(number);
    phrases.push(`${number} ${kept.join(' ')}`);
  }
  return phrases;
}

const PEOPLE_SCALE_RE = /\b(?:stakeholders?|leaders?|users?|clients?|customers?|teams?|members?)\b/i;
const PEOPLE_WORK_RE = /\b(?:partner\w*|collaborat\w*|stakeholders?|roadmap|present\w*|communicat\w*|align\w*|requirements|strategy|leadership)\b/i;
const DATA_WORK_RE = /\b(?:data|models?|pipelines?|workflows?|systems?|llms?|analytics|automat\w*|deploy\w*|forecast\w*|dashboards?|platforms?|apis?|agents?|rag|monitor\w*|insights?)\b/i;
const NO_SCALE_RE = /\b(?:mentor\w*|coach\w*|hir\w*|recruit\w*|interview\w*|onboard\w*)\b/i;

/**
 * Attach each real scale phrase to the bullet it fits: stakeholder counts to
 * collaboration work, case or data counts to data and model work. A phrase is
 * used at most once; people-management bullets never get one.
 */
function attachScales(bullets, scales) {
  const unused = [...scales];
  return bullets.map((bullet) => {
    if (/\d/.test(bullet) || NO_SCALE_RE.test(bullet)) return bullet;
    const wantsPeople = PEOPLE_WORK_RE.test(bullet);
    const wantsData = DATA_WORK_RE.test(bullet);
    const index = unused.findIndex((phrase) => (
      PEOPLE_SCALE_RE.test(phrase) ? wantsPeople : wantsData && !wantsPeople
    ));
    if (index < 0) return bullet;
    const phrase = unused[index];
    if (bullet.length + phrase.length > 225) return bullet;
    unused.splice(index, 1);
    return `${bullet}${PEOPLE_SCALE_RE.test(phrase) ? ', supporting ' : ', across '}${phrase}`;
  });
}

function paraphraseVerb(bullet) {
  const first = bullet.split(/\s+/)[0] || '';
  const match = /^([A-Za-z-]+)(.*)$/.exec(first);
  const swap = match && VERB_SYNONYMS[match[1].toLowerCase()];
  return swap ? `${swap}${match[2]}${bullet.slice(first.length)}` : bullet;
}

function keywordHits(text) {
  let hits = 0;
  for (const term of TERMS) if (countTerm(text, term) > 0) hits += 1;
  return hits;
}

function toPastTense(line) {
  const words = line.split(/\s+/);
  let expectVerb = true;
  let converted = 0;
  for (let i = 0; i < words.length; i += 1) {
    const raw = words[i];
    const match = /^([A-Za-z-]+)([,;]?)$/.exec(raw);
    const lower = match ? match[1].toLowerCase() : '';
    if (expectVerb && match && PAST.has(lower)) {
      words[i] = `${PAST.get(lower)}${match[2]}`;
      converted += 1;
      expectVerb = match[2] === ',';
      continue;
    }
    if (converted && /^(?:and|&|or|\/)$/i.test(raw)) {
      expectVerb = true;
      continue;
    }
    break;
  }
  if (!converted) return '';
  // A later "… and establish X" clause keeps the tense consistent. Words that
  // are usually nouns after "and" ("data and model performance") are skipped.
  const text = words.join(' ').replace(/(\s(?:and|&)\s)([a-z-]+)\b/g, (match, joiner, word, offset, whole) => {
    if (!PAST.has(word)) return match;
    // ", prepare, and integrate data" closes a list of verbs after "to";
    // changing only the last one gives "prepare, and integrated".
    if (/,$/.test(whole.slice(0, offset))) return match;
    // "by building prototypes and run evaluations": the verb after "and"
    // continues the "-ing" phrase, so it becomes "running", not "ran".
    if (/\b(?:by|while|when|through)\s+[a-z-]+ing\b[^,.;]*$/i.test(whole.slice(0, offset))) {
      if (/ing$/.test(word)) return match;
      const base = PAST.has(word.replace(/s$/, '')) ? word.replace(/s$/, '') : word;
      // "run" -> "running", "make" -> "making", "build" -> "building".
      const form = /^(?:run|set|put|plan|ship|map|commit|control|scan)$/.test(base) ? `${base}${base.slice(-1)}ing`
        : /[^e]e$/.test(base) ? `${base.slice(0, -1)}ing` : `${base}ing`;
      return `${joiner}${form}`;
    }
    const gerund = /ing$/.test(word);
    const base = gerund ? word.replace(/ing$/, '') : word;
    if (NOUNISH.has(base) || NOUNISH.has(`${base}e`)) return match;
    if (!gerund && /(?:s|ed)$/.test(word)) return match;
    return `${joiner}${PAST.get(word)}`;
  });
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function cleanLine(raw) {
  let line = normalizeText(String(raw || '')
    .replace(/^\s*(?:[-•*▪●◦–]|\d+[.)])\s*/, '')
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(PAGE_NOISE_RE, '')
    // "(e.g., FAISS, Pinecone)" reads as a job ad; "(FAISS, Pinecone)" keeps
    // the keywords as a statement of what was used.
    .replace(/\((?:e\.g\.|i\.e\.|eg\.?|for example)[,:]?\s*/gi, '('));
  for (let i = 0; i < 2; i += 1) line = line.replace(LEAD_IN_RE, '');
  // Requirement lines carry the job's must-have experience: "5+ years of
  // experience building and deploying ML models on AWS" -> "building and
  // deploying ML models on AWS", which becomes "Built and deployed …".
  line = line.replace(REQUIREMENT_PREFIX_RE, '');
  line = line
    .replace(/\b(?:our|your|their)\b/gi, 'the')
    .replace(/[.;:,!\s]+$/, '');
  return line;
}

function wordSet(text) {
  return new Set(normalizeText(text).toLowerCase().replace(/\*\*/g, '').split(/[^a-z0-9+#]+/).filter((w) => w.length > 3));
}

function overlaps(a, b) {
  const left = wordSet(a);
  const right = wordSet(b);
  if (!left.size || !right.size) return false;
  let shared = 0;
  for (const word of left) if (right.has(word)) shared += 1;
  return shared / Math.min(left.size, right.size) >= 0.6;
}

// One bullet per skill group, worded for the kind of work that group is.
const SKILL_TEMPLATES = {
  'Languages': (list) => `Wrote production code in ${list} alongside Python for data processing, model services, and automation`,
  'LLM & GenAI': (list) => `Built LLM application features using ${list}, from prompt design and retrieval to output evaluation`,
  'ML & AI': (list) => `Applied ${list} to build, validate, and improve production machine learning models`,
  'Frameworks & Libraries': (list) => `Developed model training and data processing pipelines with ${list}`,
  'Databases': (list) => `Modeled, queried, and tuned data in ${list} to feed analytics and machine learning pipelines`,
  'Cloud': (list) => `Deployed and operated data and machine learning workloads on ${list}`,
  'DevOps & MLOps': (list) => `Automated build, test, deployment, and monitoring of ML services with ${list}`,
  'BI & Visualization': (list) => `Built stakeholder dashboards and self-service reports in ${list}`,
  'Statistics': (list) => `Applied ${list} to measure impact and guide product and business decisions`,
  'Data & Analytics': (list) => `Delivered ${list} work for analytics and reporting stakeholders`,
  'Practices': (list) => `Delivered models and data products in ${list} sprints with cross-functional teams`,
};

// Methods are not tools: "with Git and Agile" reads wrong, so they get the
// Practices wording. Display names follow how the tools spell themselves.
const PRACTICE_NAMES = /^(?:agile|scrum|kanban|safe|devops|lean)$/i;
const DISPLAY_NAMES = { 'scikit learn': 'scikit-learn' };

function joinList(items) {
  if (items.length <= 1) return items[0] || '';
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`;
}

/**
 * Bullets that name the job's required tools and skills, grouped by kind
 * ("Developed … pipelines with Spark and Airflow"), so a recruiter reading
 * the first lines of the latest role sees what the posting asks for.
 *
 * @param {{name: string, category: string}[]} keywords most important first
 * @returns {{bullets: string[], used: string[]}}
 */
export function skillBullets(keywords = [], { limit = 2, perBullet = 3 } = {}) {
  const groups = new Map();
  for (const keyword of keywords) {
    const category = PRACTICE_NAMES.test(keyword.name) ? 'Practices' : keyword.category;
    if (!SKILL_TEMPLATES[category]) continue;
    if (!groups.has(category)) groups.set(category, []);
    const list = groups.get(category);
    if (list.length < perBullet) list.push(DISPLAY_NAMES[keyword.name.toLowerCase()] || keyword.name);
  }
  // Groups keep the order of their most important keyword.
  const picked = [...groups.entries()].slice(0, limit);
  return {
    bullets: picked.map(([category, names]) => `${SKILL_TEMPLATES[category](joinList(names))}.`),
    used: picked.flatMap(([, names]) => names),
  };
}

/**
 * @param {string} jd
 * @param {{existing?: string[], limit?: number}} opts
 * @returns {string[]} up to `limit` past-tense bullets, most JD-relevant first
 */
export function responsibilityBullets(jd = '', { existing = [], limit = 3, scales = [], evidence = '' } = {}) {
  const candidates = [];
  let inResponsibilities = false;
  String(jd || '').split(/\r?\n/).forEach((rawLine, index) => {
    const heading = rawLine.trim().replace(/[:\s]+$/, '');
    if (heading.length <= 60 && RESP_HEADING_RE.test(heading)) {
      inResponsibilities = true;
      return;
    }
    if (heading.length <= 60 && OTHER_HEADING_RE.test(heading)) {
      inResponsibilities = false;
      return;
    }
    const line = cleanLine(rawLine);
    if (line.length < 35 || line.length > 230) return;
    // Checked on the cleaned line, so a stripped "5+ years of experience"
    // prefix does not hide the work that follows it.
    if (NOISE_RE.test(line)) return;
    if (/\b(?:we|you|us|i)\b/i.test(line)) return;
    if (!usableLine(line)) return;
    // "Senior Applied AI Data Science Engineer" is the title, not a duty.
    if (ROLE_END_RE.test(line) && line.split(/\s+/).length <= 8) return;
    const converted = toPastTense(line);
    if (!converted) return;
    const bullet = lowerRoleNouns(converted);
    const hits = keywordHits(bullet);
    // A bullet must name at least one skill the resume already shows;
    // otherwise it is a claim ("pricing dynamics", "live traffic
    // experiments") nothing else on the page backs up.
    if (evidence && !TERMS.some((term) => countTerm(bullet, term) > 0 && countTerm(evidence, term) > 0)) return;
    const score = hits + (inResponsibilities ? 2 : 0) - (WEAK_START_RE.test(bullet) ? 3 : 0);
    candidates.push({ bullet, score, index });
  });

  const picked = [];
  for (const candidate of candidates.sort((a, b) => b.score - a.score || a.index - b.index)) {
    if (picked.length >= limit) break;
    if ([...existing, ...picked].some((other) => overlaps(other, candidate.bullet))) continue;
    picked.push(candidate.bullet);
  }
  return attachScales(picked.map(paraphraseVerb), scales).map((bullet) => `${bullet}.`);
}
