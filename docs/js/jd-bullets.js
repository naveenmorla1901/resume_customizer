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

// Job-ad voice a recruiter recognises as copied from the posting: "not just
// scripts & one-off experiments", "with mentorship from experienced
// engineers", "new …, as well as optimizing existing …".
const JOB_AD_RE = /\bnot\s+(?:just|only|merely)\b|\bas\s+well\s+as\b|\bmentorship\b|\b(?:under|with)\s+(?:the\s+)?(?:guidance|supervision)\b|\bexperienced\s+(?:engineers?|scientists?|team)|(?<![A-Z])&(?![A-Z])|\bone-off\b|\bwhen\s+needed\b|\bfrom\s+day\s+one\b|\bworld-class\b|\bcutting-edge\b|\bstate-of-the-art\b|\bpartnered\s+directly\s+with\b|\binternal\s+stakeholders\b|\bdirector\s+of\b|\bcompliance\s+with\b|\bdomain\s+experts\b/i;

// Work that belongs to another kind of employer. The latest role may claim the
// job's tools, but "GPU inference on the factory floor" at a law firm is wrong
// on its face unless the role's own bullets already say it.
const FOREIGN_WORK_RE = /\b(?:manufactur\w*|predictive\s+maintenance|equipment|factor(?:y|ies)|shop\s+floor|sensors?|robot\w*|gpus?|cuda|semiconductors?|wafers?|plcs?|scada|inventory|clinical|patients?|microscop\w*|connectom\w*|actuarial|underwriting|refiner(?:y|ies)|medicaid)\b/gi;

function foreignWork(text, roleText) {
  const role = String(roleText || '').toLowerCase();
  return (String(text).match(FOREIGN_WORK_RE) || []).some((word) => !role.includes(word.toLowerCase().replace(/s$/, '')));
}

const SERVICE_LANGUAGES = [/(?<!\w)C\+\+/, /\bGo(?:lang)?\b/, /\bJava\b/, /(?<!\w)C#/, /\bRust\b/, /\bScala\b/, /\bKotlin\b/];

// Posting wording that reads as copied when it shows up as past work: a menu
// of alternatives ("machine learning or deep learning models"), the hiring
// team's scale and surfaces ("at internet scale", "across key surfaces"), a
// lead role's duties ("mentoring engineers", "technical design reviews"), a
// helper's verbs ("Assisted in", "Supported the creation of"), and a generic
// line that ends on "in production environments" with nothing of its own.
const POSTING_COPY_RE = /\s(?:or|and\/or)\s|\bmentor\w*|\bcoach(?:ed|ing)?\b|\bdesign\s+reviews?\b|\btechnical\s+(?:leadership|direction)\b|\bat\s+(?:internet|massive|global|web|planet|meta|google)\s+scale\b|\b(?:key|product|user)\s+surfaces\b|\benabling\s+(?:\w+\s+)?(?:engineers|developers|scientists|researchers)\b|^(?:assist\w*|help(?:s|ed|ing)?|support(?:s|ed|ing)?|contribut\w*|participat\w*)\b|\bin\s+production\s+environments?\.?$/i;

// The posting's sentence shapes: a run of verbs ("Architected, developed,
// and maintained …"), a list of three plural nouns with nothing of its own
// ("dashboards, reports, scorecards, and other …"), and its stock phrases
// ("new AI capabilities", "key KPIs", "cloud-native architectures",
// "speech-analytics-style", "simulation-adjacent").
const PLURAL_ITEM = String.raw`[a-z][a-z-]*(?:\s+[a-z][a-z-]*)?s`;
const POSTING_SHAPE_RE = new RegExp([
  String.raw`^[A-Za-z]+,\s+[a-z]+,\s+(?:and\s+)?[a-z]+\b`,
  String.raw`^[A-Za-z]+,\s+[a-z]+,?\s+and\s+[a-z]+(?:ed|e|d)\b`,
  String.raw`\b${PLURAL_ITEM},\s+${PLURAL_ITEM},\s+(?:and\s+)?(?:other\s+)?[A-Za-z][\w-]*(?:\s+[a-z][\w-]*){0,2}s\b`,
  String.raw`\band\s+other\s+[a-z]`,
  String.raw`\bmultiple\s+(?:large\s+language\s+models|llms?|models|ai\s+models)\b|\badvanced\s+ai\b`,
  String.raw`\b(?:new\s+)?ai\s+capabilities\b|\b(?:enhance|expand|improve)\w*\s+(?:[a-z-]+\s+){0,3}capabilities\b`,
  String.raw`\bas\s+they\s+evolve\b|\bstay\s+fast\b|\bkey\s+kpis\b|\bbusiness\s+value\b`,
  String.raw`\bcloud-native\s+architectures?\b|\bproduction\s+solutions\b|\bmeasurable\s+quality\b|\boperational\s+practices\b|\bpractical\s+uses\b`,
  String.raw`\b(?:search|user|customer)\s+experiences\b|[a-z]-(?:style|adjacent)\b`,
].join('|'), 'i');

/** Does this bullet read as the posting's own wording? */
export function soundsLikePosting(text = '') {
  const plain = String(text).replace(/\*\*/g, '').trim();
  return JOB_AD_RE.test(plain) || POSTING_COPY_RE.test(plain) || POSTING_SHAPE_RE.test(plain);
}

function usableLine(line) {
  return !POSTING_COPY_RE.test(line) && !POSTING_SHAPE_RE.test(line) && !TRAIT_RE.test(line) && !NOT_WORK_RE.test(line) && !DANGLING_RE.test(line) && !QUOTE_RE.test(line)
    && !REQUIREMENT_START_RE.test(line) && !DASH_ASIDE_RE.test(line) && !CHOICE_RE.test(line) && !JOB_AD_RE.test(line);
}

// Words any data or ML bullet may use without the resume backing them.
const COMMON_WORDS = new Set(`about across after along analysis analyses analytics applied approach architect architected
assessed automated based behind between build building built business capabilities capability clear collaborated
complex continuous critical cross define defined deliver delivered deploy deployed deployment design designed develop
developed different drive driven during efficient effective end-to-end engineered engineering ensure ensured evaluate
evaluated existing experiment experiments feature features functional improve improved including insights integrate
integrated internal large maintain maintained measure measurable metrics model models monitor monitored multiple operated
optimize optimized optimizing other owned partnered partners performance pipelines platform platforms practices process
processes product production quality real-world reliable requirements results scalable service services shipped solution
solutions stakeholders standards support supported system systems teams technical their these through tools tracked
training used using various where which within workflows world`.split(/\s+/));

function stem(word) {
  return word.replace(/(?:ations?|ing|ed|es|e|s)$/, '');
}

function evidenceSet(text) {
  const words = contentWords(text);
  return new Set([...words, ...words.map(stem)]);
}

function contentWords(text) {
  return String(text).toLowerCase().replace(/\*\*/g, '').match(/[a-z][a-z-]{4,}/g) || [];
}

/**
 * A job-led bullet is written into the candidate's real latest role, so it may
 * only claim work the resume already shows somewhere. "Analyzed rare,
 * high-consequence safety events" or "geospatial algorithms" on a law-firm
 * role is a claim an interviewer would take apart: more than one subject word
 * the master never uses means the line describes the job, not the candidate.
 */
function backedByResume(bullet, evidenceWords) {
  if (!evidenceWords) return true;
  const unknown = new Set(contentWords(bullet).filter((word) => (
    !COMMON_WORDS.has(word) && !evidenceWords.has(word) && !evidenceWords.has(stem(word))
  )));
  return unknown.size <= 1;
}

const CLOUD_RE = /\b(aws|amazon\s+web\s+services|azure|gcp|google\s+cloud)\b/gi;

function cloudKey(name) {
  const lower = name.toLowerCase();
  if (lower.startsWith('amazon') || lower === 'aws') return 'aws';
  if (lower.startsWith('google') || lower === 'gcp') return 'gcp';
  return 'azure';
}

const CLOUD_SERVICES = [
  ['aws', /\b(?:sagemaker|bedrock|redshift|athena|kinesis|dynamodb|cloudwatch|quicksight)\b/i],
  ['gcp', /\b(?:bigquery|vertex\s+ai|cloud\s+run|dataflow|dataproc|gke)\b/i],
];

/** Clouds a line names, as aws / azure / gcp. */
export function cloudsIn(text) {
  const plain = String(text).replace(/\*\*/g, '');
  const found = new Set([...plain.matchAll(CLOUD_RE)].map((match) => cloudKey(match[1])));
  // "BigQuery" on an Azure role is a Google Cloud claim without the name.
  for (const [cloud, services] of CLOUD_SERVICES) if (services.test(plain)) found.add(cloud);
  return found;
}

// The candidate confirmed working on all three at the latest employer
// (Lisinski), although its bullets only name Azure. Update with a new role.
const LATEST_ROLE_CLOUDS = ['azure', 'aws', 'gcp'];

/** Clouds the latest role may name: its bullets' and the confirmed ones. */
export function latestRoleClouds(text) {
  const named = cloudsIn(text);
  return named.size ? new Set([...named, ...LATEST_ROLE_CLOUDS]) : named;
}

// Words that belong to a known skill or tool name ("bedrock", "kubernetes").
const TERM_WORDS = new Set(TERMS
  .flatMap((term) => [term.name, ...(term.aliases || [])])
  .flatMap((name) => contentWords(name)));

// A scale number ("50,000+", "30%"), not a digit inside a name ("GPT-4", "S3").
const SCALE_NUMBER_RE = /(?<![A-Za-z0-9-])\d[\d,.]*\s*(?:%|\+|k\b|m\b|x\b)?/i;

/**
 * DeepSeek's job-led bullets get the same checks as the rule-based ones:
 * no job-ad voice, no borrowed numbers, no cloud the latest role does not
 * use, no more than three subject words that neither
 * the resume nor a known tool name backs ("safety events", "geospatial"),
 * no work taken from an older role, no other industry's work, and no bullet
 * that claims two systems languages at once ("in C++, Go, and Java").
 */
export function trustworthyJdBullet(bullet, { evidence = '', roleBullets = [], roleEvidence = '' } = {}) {
  const text = String(bullet || '').replace(/\*\*/g, '');
  if (soundsLikePosting(text) || SCALE_NUMBER_RE.test(text)) return false;
  if (roleBullets.length && foreignWork(text, roleBullets.join(' '))) return false;
  if (SERVICE_LANGUAGES.filter((language) => language.test(text)).length >= 2) return false;
  const roleClouds = latestRoleClouds(roleBullets.join(' '));
  if (roleClouds.size && [...cloudsIn(text)].some((cloud) => !roleClouds.has(cloud))) return false;
  if (!evidence) return true;
  const evidenceWords = evidenceSet(evidence);
  const words = contentWords(text).filter((word) => !COMMON_WORDS.has(word) && !TERM_WORDS.has(word));
  const known = (set, word) => set.has(word) || set.has(stem(word));
  const unknown = new Set(words.filter((word) => !known(evidenceWords, word)));
  if (unknown.size > 3) return false;
  // Three or more words only the other roles use ("industrial", "sensor" from
  // THK) means the bullet moves another job's work into the latest role.
  if (!roleEvidence) return true;
  const roleWords = evidenceSet(roleEvidence);
  const borrowed = new Set(words.filter((word) => known(evidenceWords, word) && !known(roleWords, word)));
  return borrowed.size < 3;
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

function paraphraseVerb(bullet) {
  const first = bullet.split(/\s+/)[0] || '';
  // Nobody "architects" a test: "Designed and analyzed A/B tests" stays.
  if (/^designed\b[^,.]{0,40}\b(?:tests?|experiments?)\b/i.test(bullet.replace(/\*\*/g, ''))) return bullet;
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
// Languages get one language per bullet, worded for what that language is for.
const LANGUAGE_BULLETS = {
  'c++': 'Implemented performance-critical preprocessing components in C++ and integrated them with Python model-serving code for case-scoring workloads',
  go: 'Built lightweight Go services for model serving and pipeline orchestration alongside Python FastAPI endpoints on Azure',
};

const SKILL_TEMPLATES = {
  'Languages': (list) => LANGUAGE_BULLETS[list.toLowerCase()]
    || `Wrote internal automation and integration tools in ${list} to support Python services and data workflows`,
  'API frameworks': (list) => `Built REST APIs and backend services with ${list} that served model outputs to internal applications`,
  'Web languages': (list) => `Built web front ends in ${list} for internal analytics and model-review tools used by business teams`,
  // "streaming" only when a streaming tool is named: "streaming pipelines
  // with NumPy" claims what NumPy does not do.
  'Data processing': (list) => `Built ${/kafka|flink|kinesis|pub\/sub|spark streaming|beam/i.test(list) ? 'batch and streaming' : 'batch'} data pipelines with ${list} that prepared features for analytics and machine learning`,
  // No 'Query languages' bullet: "Wrote SQL queries to prepare and validate
  // reporting data …" was the same filler line on every resume. SQL joins a
  // data pipeline bullet's tool list instead, and Skills carries it.
  'Data warehouse': (list) => `Modeled reporting tables in ${list} to prepare and validate data for dashboards and machine learning`,
  'Statistical computing': (list) => `Ran statistical analysis and forecasting in ${list} to validate model results`,
  'LLM & GenAI': (list) => `Built LLM application features using ${list}, from prompt design and retrieval to output evaluation`,
  'ML & AI': (list) => `Applied ${list} to build, validate, and improve production machine learning models`,
  'Frameworks & Libraries': (list) => `Trained and compared case growth forecasting models with ${list}, checking predictions against historical outcomes`,
  'Databases': (list) => `Modeled, queried, and tuned data in ${list} to feed analytics and machine learning pipelines`,
  'Cloud': (list) => `Deployed and operated data and machine learning workloads on ${list}`,
  'DevOps & MLOps': (list) => `Automated build, test, deployment, and monitoring of ML services with ${list}`,
  'BI & Visualization': (list) => `Built stakeholder dashboards and self-service reports in ${list}`,
  'Statistics': (list) => `Applied ${list} to measure impact and guide product and business decisions`,
  'Practices': (list) => `Delivered models and data products in ${list} sprints with cross-functional teams`,
};

/** Tools that claim how a model was built; only Skills and new job bullets name them. */
export const MODEL_TOOL_CATEGORIES = ['Frameworks & Libraries', 'Statistical computing', 'NLP libraries', 'Python plotting'];

// Methods are not tools: "with Git and Agile" reads wrong, so they get the
// Practices wording. Display names follow how the tools spell themselves.
const PRACTICE_NAMES = /^(?:agile|scrum|kanban|safe|devops|lean)$/i;
// Tools every engineer uses; naming them in a bullet reads as padding, so
// Skills carries them instead.
const UBIQUITOUS_TOOLS = /^(?:git|github|gitlab|bitbucket|jira|confluence|vs\s*code|jupyter|postman|linux|excel|html|css)$/i;
const DISPLAY_NAMES = { 'scikit learn': 'scikit-learn' };

/** One language per bullet; other kinds of tools may share one. */
function groupCap(category, perBullet) {
  return category === 'Languages' || category === 'Data warehouse' ? 1 : perBullet;
}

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
export function skillBullets(keywords = [], { limit = 2, perBullet = 3, roleText = '' } = {}) {
  const groups = new Map();
  // "Workloads on AWS" contradicts a role whose other bullets all say Azure.
  const roleClouds = latestRoleClouds(roleText);
  for (const keyword of keywords) {
    if (UBIQUITOUS_TOOLS.test(keyword.name)) continue;
    // The deployment bullet names the job's cloud (job-match.js); "workloads
    // on AWS" as a line of its own is filler.
    if (roleClouds.size && /^(?:aws|azure|gcp)$/i.test(keyword.name)) continue;
    if (roleClouds.size && [...cloudsIn(keyword.name)].some((cloud) => !roleClouds.has(cloud))) continue;
    // A second forecasting bullet would only repeat the real one with a tool
    // name; Skills and the other roles carry the library instead.
    if (weaveCategory(keyword) === 'Frameworks & Libraries' && /\bforecasting\b/i.test(roleText)) continue;
    const category = PRACTICE_NAMES.test(keyword.name) ? 'Practices' : weaveCategory(keyword);
    if (!SKILL_TEMPLATES[category]) continue;
    if (!groups.has(category)) groups.set(category, []);
    const list = groups.get(category);
    if (list.length < groupCap(category, perBullet)) list.push(DISPLAY_NAMES[keyword.name.toLowerCase()] || keyword.name);
  }
  // Groups keep the order of their most important keyword.
  const picked = [...groups.entries()].slice(0, limit);
  return {
    bullets: picked.map(([category, names]) => `${SKILL_TEMPLATES[category](joinList(names))}.`),
    used: picked.flatMap(([, names]) => names),
  };
}

// Which real bullets each kind of skill fits: model work for ML, deployment
// work for cloud, dashboards for BI. A skill is only woven into a bullet
// whose work it could plausibly have been part of.
const WEAVE_FIT = {
  // General-purpose languages (C#, Java, Go, C++) are never woven: "Azure
  // Functions, Python, and C++" misstates how the work was built. They get a
  // bullet of their own (skillBullets), Skills, and the summary.
  // Web API frameworks (Flask, Django, Spring Boot, .NET) with APIs and services.
  // "a containerized application" is not an API: "Docker and gRPC" there
  // reads as stuffing, so only APIs and services take these.
  'API frameworks': /\b(?:apis?|endpoints?|services?|microservices?|back[\s-]?end)\b/i,
  // Spark, Kafka, Airflow, Pandas: data movement and processing work.
  'Data processing': /\b(?:data\s+pipelines?|pipelines?|etl|elt|preprocessing|data\s+processing|ingest\w*|big\s+data|batch|stream\w*|feature\s+engineering|data\s+wrangling|rows|datasets?)\b/i,
  'LLM & GenAI': /\b(?:llms?|genai|rag|agents?|prompt\w*|sentiment|nlp|language|ai)\b/i,
  'ML & AI': /\b(?:models?|forecast\w*|predict\w*|machine\s+learning|ml|training|sentiment|classif\w*|deep\s+learning)\b/i,
  // ML libraries (PyTorch, scikit-learn, XGBoost) with model work only.
  'Frameworks & Libraries': /\b(?:models?|forecast\w*|predict\w*|training|classif\w*|sentiment|nlp|parser|deep\s+learning|machine\s+learning|anomaly)\b/i,
  // A store holds data a bullet reads or writes: queries, schemas, pipelines,
  // retrieval. A bare "data" ("sentiment analysis on case data") is not enough.
  'Databases': /\b(?:sql|databases?|quer(?:y|ies|ying)|schemas?|data\s+pipelines?|etl|warehouse|storage|stored|ingest\w*|retrieval|caching|datasets?)\b/i,
  'Data warehouse': /\b(?:data\s+pipelines?|etl|warehouse|sql|reporting)\b/i,
  'Cloud': /\b(?:deploy\w*|cloud|functions|serverless)\b/i,
  // Kubernetes belongs with release and container work, not with every bullet
  // that starts with "Deployed" ("sentiment analysis using … Kubernetes").
  'DevOps & MLOps': /\b(?:ci\/cd|mlops|containers?|containeri[sz]ed|docker|kubernetes)\b/i,
  'Query languages': /\b(?:data\s+pipelines?|etl|quer(?:y|ies)|databases?|data\s+warehouse|warehouse|schemas?)\b/i,
  'Statistical computing': /\b(?:forecast\w*|statistic\w*|predict\w*|regression|time\s+series)\b/i,
  'Web languages': /\b(?:front[\s-]?end|frontend|ui|user\s+interfaces?|interfaces?|web\s+(?:apps?|applications?|pages?)|websites?|react|browser)\b/i,
  'BI & Visualization': /\b(?:dashboards?|reports?|reporting|kpis?|visuali\w*|power\s+bi|tableau)\b/i,
  'Statistics': /\b(?:forecast\w*|statistic\w*|a\/b|experiment\w*|hypothes\w*|models?)\b/i,
  // ONNX and TensorRT speed up inference; a forecasting or case model has none.
  'Model serving': /\b(?:inference|serving|latency|throughput|quantiz\w*|model\s+endpoints?)\b/i,
  // SHAP explains a model's drivers; it does not deploy one.
  'Model explainability': /\b(?:explain\w*|interpret\w*|feature\s+importance|drivers?)\b/i,
  // Matplotlib and Plotly draw charts in Python, not Power BI dashboards.
  'Python plotting': /\b(?:visuali[sz]\w*|plots?|charts?|eda|exploratory|notebooks?)\b/i,
  // Hugging Face is for language and text models, not forecasting.
  'NLP libraries': /\b(?:nlp|language|llms?|sentiment|text|transformers?|embeddings?|classif\w*)\b/i,
  // 'Data & Analytics' (Big Data, Data Science) names a whole field, not
  // something a bullet was built with; the summary names those.
};

// SQL belongs with data pipelines and queries ("data pipelines using Python
// and SQL"), not with models or deployments ("forecasting models with SQL",
// "CI/CD pipelines with SQL"); R belongs with forecasting and statistics,
// not with API code.
// JavaScript and TypeScript belong with web and frontend work, not with
// models or Python services ("forecasting models with JavaScript").
const WEAVE_CATEGORY = {
  sql: 'Query languages',
  nosql: 'Query languages',
  r: 'Statistical computing',
  javascript: 'Web languages',
  typescript: 'Web languages',
  // Node.js runs on the server: APIs and services, never a "front end".
  'node.js': 'API frameworks',
  // A tool-access protocol for agents: no existing bullet (sentiment, forecasting)
  // involves it, and it has no template here, so it stays in Skills.
  mcp: 'Agent protocols',
  html: 'Web languages',
  css: 'Web languages',
  react: 'Web languages',
  angular: 'Web languages',
  'vue.js': 'Web languages',
  'next.js': 'Web languages',
  bootstrap: 'Web languages',
  tailwind: 'Web languages',
  flask: 'API frameworks',
  django: 'API frameworks',
  'spring boot': 'API frameworks',
  '.net': 'API frameworks',
  fastapi: 'API frameworks',
  scala: 'Data processing',
  pyspark: 'Data processing',
  pandas: 'Data processing',
  numpy: 'Data processing',
  polars: 'Data processing',
  dask: 'Data processing',
  kafka: 'Data processing',
  airflow: 'Data processing',
  plotly: 'Python plotting',
  matplotlib: 'Python plotting',
  seaborn: 'Python plotting',
  // Alteryx prepares data; it does not draw "Power BI and Alteryx dashboards".
  alteryx: 'Data processing',
  onnx: 'Model serving',
  tensorrt: 'Model serving',
  'nvidia triton': 'Model serving',
  torchserve: 'Model serving',
  vllm: 'Model serving',
  shap: 'Model explainability',
  lime: 'Model explainability',
  'hugging face': 'NLP libraries',
  streamlit: 'BI & Visualization',
  dash: 'BI & Visualization',
  dbt: 'Data processing',
  fivetran: 'Data processing',
  airbyte: 'Data processing',
  informatica: 'Data processing',
  talend: 'Data processing',
  matillion: 'Data processing',
  ssis: 'Data processing',
  hadoop: 'Data processing',
  hive: 'Data processing',
  trino: 'Data processing',
  'delta lake': 'Data processing',
  'apache iceberg': 'Data processing',
  flink: 'Data processing',
  'apache beam': 'Data processing',
  rabbitmq: 'Data processing',
  celery: 'Data processing',
  'great expectations': 'Data processing',
  'aws glue': 'Data processing',
  'google dataflow': 'Data processing',
  dataproc: 'Data processing',
  'pub/sub': 'Data processing',
  'azure data factory': 'Data processing',
  databricks: 'Data processing',
  'amazon redshift': 'Data warehouse',
  snowflake: 'Data warehouse',
  bigquery: 'Data warehouse',
  'azure synapse': 'Data warehouse',
  'microsoft fabric': 'Data warehouse',
  graphql: 'API frameworks',
  grpc: 'API frameworks',
  pydantic: 'API frameworks',
  stata: 'Statistical computing',
  julia: 'Statistical computing',
  scipy: 'Statistical computing',
  statsmodels: 'Statistical computing',
  prophet: 'Statistical computing',
  'd3.js': 'BI & Visualization',
  // No bullet describes vision, robotics, LLM monitoring, or no-code work;
  // Skills names these only.
  langfuse: 'Skills only',
  ragas: 'Skills only',
  n8n: 'Skills only',
  yolo: 'Skills only',
  cuda: 'Skills only',
  ros: 'Skills only',
};

/** The kind of work a tool is woven into (see WEAVE_FIT). */
export function weaveCategory(keyword = {}) {
  return WEAVE_CATEGORY[String(keyword.name || '').toLowerCase()] || keyword.category;
}

/** Could a bullet name this term, or does only the summary or Skills fit it? */
export function isWeavable(keyword) {
  return Boolean(WEAVE_FIT[weaveCategory(keyword)]) && !PRACTICE_NAMES.test(keyword.name)
    && !UBIQUITOUS_TOOLS.test(keyword.name) && !isMethodTerm(keyword);
}

// These do the same job: one service is not "FastAPI endpoints … using Flask".
const SERVER_FRAMEWORK_RE = /(?<![a-z0-9])(?:fastapi|flask|django|spring boot|express(?:\.js)?|node\.js|asp\.net|\.net)(?![a-z0-9])/i;

/** Would `name` put a second server framework into this bullet? */
// "sentiment analysis with PyTorch and TensorFlow": one model is built with
// one deep learning framework, so a second one reads as keyword stuffing.
const DL_FRAMEWORK_RE = /(?<![a-z0-9])(?:pytorch|tensorflow|jax)(?![a-z0-9])/i;

function rivals(name, plain) {
  return (SERVER_FRAMEWORK_RE.test(name) && SERVER_FRAMEWORK_RE.test(plain))
    || (DL_FRAMEWORK_RE.test(name) && DL_FRAMEWORK_RE.test(plain));
}

/** The job's tools grouped by the kind of work they fit, most important first. */
function toolGroups(keywords, perBullet) {
  const groups = new Map();
  for (const keyword of keywords) {
    // Agile and Scrum are ways of working, not tools a bullet was built with.
    if (PRACTICE_NAMES.test(keyword.name) || UBIQUITOUS_TOOLS.test(keyword.name) || isMethodTerm(keyword)) continue;
    const category = weaveCategory(keyword);
    if (!WEAVE_FIT[category]) continue;
    if (!groups.has(category)) groups.set(category, []);
    const list = groups.get(category);
    if (list.some((other) => rivals(keyword.name, other.name))) continue;
    if (list.length < perBullet) list.push(keyword);
  }
  return groups;
}

// "using **Azure Functions** and Python" — a tool list a new tool can join.
const TOOL_ITEM = String.raw`(?:\*\*)?(?:[A-Z][A-Za-z0-9.+#/-]*|dbt|n8n|gRPC|scikit-learn)(?:\s[A-Z][A-Za-z0-9.+#/-]*){0,3}(?:\*\*)?`;
// The list must end the clause: "with Telegram alerts" names alerts, not a
// tool list, so a lower-case noun right after it does not count.
const LIST_END = String.raw`(?=[,.;]|\s+(?:to|for|in|on|into|across|that|which|from|over|by|at|so)\b|\s+[a-z]+ing\b|$)`;
const TOOL_LIST_RE = new RegExp(String.raw`\b(using|with|leveraging|via)\s+(${TOOL_ITEM}(?:(?:,\s+|,?\s+and\s+)${TOOL_ITEM})*)${LIST_END}`);
// "with Recorder, Admin, and Projector roles" is capitalized but names no
// tool: a list counts only when one of its items is a known tool.
function toolListIn(text) {
  const list = TOOL_LIST_RE.exec(text);
  if (!list) return null;
  const items = list[2].replace(/\*\*/g, '').split(/,\s+(?:and\s+)?|,?\s+and\s+/).filter(Boolean);
  return items.some((item) => TERMS.some((term) => countTerm(item, term) > 0)) ? list : null;
}
const MAX_WOVEN_LENGTH = 290;
// "using Azure Functions, Python, Hadoop, Kafka, and NumPy" is a keyword list,
// not how the work was built: a bullet names at most four tools in one list.
const MAX_LIST_TOOLS = 4;

function listTooLong(text) {
  const list = toolListIn(text);
  return Boolean(list) && list[2].split(/,\s+(?:and\s+)?|,?\s+and\s+/).filter(Boolean).length > MAX_LIST_TOOLS;
}

function wovenFits(bullet, names, options) {
  const woven = weaveInto(bullet, names, options);
  return plainLength(woven) <= MAX_WOVEN_LENGTH && !listTooLong(woven);
}

function plainLength(text) {
  return String(text).replace(/\*\*/g, '').length;
}

// Methods and concepts (Segmentation, MLOps, Deep Learning, RAG) are not
// woven: "forecasting models with Segmentation" or "sentiment analysis with
// MLOps" says something the work never was. The summary and Skills name them;
// only tools join a real bullet.
const METHOD_CATEGORIES = new Set(['ML & AI', 'Statistics']);
const CONCEPT_RE = /^(?:rag|embeddings?|llms?|genai|generative\s+ai|prompt\s+engineering|fine[\s-]tuning.*|agentic.*|multi[\s-]agent.*|llm\s+agents?|vector\s+search|transformers?|foundation\s+models?|data\s+warehous\w*|data\s+lakes?|lakehouse|data\s+visuali[sz]ation|causal\s+inference)$/i;
// The bullet's first bold phrase when plain words follow it:
// "**forecasting models** to predict" -> "**forecasting models** with X to predict".
// Only when a clause word follows: "**Retrieval Augmented Generation** system"
// is one name, and "with MongoDB" must not split it.
const FIRST_BOLD_RE = /\*\*[^*]+\*\*(?=\s+(?:to|for|that|which|on|across|in|from|over|into|by)\b)/;

// "Validated the model with ANOVA and VIF" takes statistics tools only.
const VALIDATION_RE = /\b(?:anova|vif|variance\s+inflation|diagnostics|p-values?|hypothes\w*|residuals?)\b/i;
// "Containerized the application with Docker and Kubernetes" never gains a cloud.
const CONTAINER_RE = /\b(?:containeri[sz]ed|dockeri[sz]ed|docker|kubernetes)\b/i;
// A bullet that stores its data somewhere does not also load a warehouse.
const OTHER_STORE_RE = /\b(?:sqlite|chromadb|postgres\w*|mysql|mongodb|redis)\b/i;
const CICD_PIPELINE_RE = /\b(?:ci\/cd|deployment|release)\s+pipelines?\b/gi;

// Kafka, Flink, Spark, Scala, and Databricks are for data at scale: a Gmail
// alert pipeline or "closed bars into SQLite" never ran on them. They join
// only a bullet that says the data was large, streamed, or distributed.
const BIG_DATA_TOOL_RE = /^(?:kafka|flink|scala|pyspark|spark|databricks|hadoop|hive|apache\s+beam|dask|trino|google\s+dataflow|dataproc|aws\s+glue|delta\s+lake|apache\s+iceberg)$/i;
const SCALE_CUE_RE = /\b(?:large[\s-]scale|at\s+scale|distributed|big\s+data|stream\w*|real-time|batch|millions?|billions?|terabytes?|petabytes?|clusters?|high[\s-]volume|\d[\d,]*\+?\s*(?:k|m)?\s*(?:rows|records|events))\b/i;

/** Does this tool fit the work the bullet describes? */
function toolFits(name, plain) {
  if (BIG_DATA_TOOL_RE.test(name) && (!SCALE_CUE_RE.test(plain) || /\bsqlite\b/i.test(plain))) return false;
  return true;
}

function fitsWork(category, plain) {
  // "Designed a normalized data model … using SQLModel and Hugging Face": a
  // database schema is not model training.
  if (category === 'Frameworks & Libraries' && /\bdata\s+models?\b|\bschemas?\b/i.test(plain)) return false;
  // "CI/CD pipelines" move code, not data, so Airflow and dbt do not fit there.
  const work = category === 'Data processing' ? plain.replace(CICD_PIPELINE_RE, ' ') : plain;
  if (!WEAVE_FIT[category].test(work)) return false;
  if (VALIDATION_RE.test(plain) && !/^Statistic/.test(category)) return false;
  if (category === 'Data warehouse' && OTHER_STORE_RE.test(plain)) return false;
  return !(category === 'Cloud' && CONTAINER_RE.test(plain));
}

// Places inside a bullet where a tool of one kind reads naturally:
// "documents stored in ChromaDB and MongoDB", "LLM refinement through LangChain".
const STORE_RE = new RegExp(String.raw`\bstored\s+in\s+(${TOOL_ITEM})(?=[.,;]|$)`);
// "Power BI dashboards" takes a second tool by name: "Power BI and Looker dashboards".
// Only a dashboard product does: never "Power BI and Streamlit dashboards".
const DASHBOARD_TOOL_RE = /^(?:power\s+bi|tableau|looker(?:\s+studio)?|qlik(?:\s+sense)?|amazon\s+quicksight|quicksight|superset|apache\s+superset|metabase|sisense|domo|microstrategy|ssrs)$/i;
const BI_NAME_RE = /(\*\*)?(Power BI|Tableau)(\*\*)?(?=\s+(?:dashboards?|reports?)\b)/;
// "CI/CD pipelines" takes its tools right after: "CI/CD pipelines with Docker".
const CICD_SUBJECT_RE = /(?:\*\*)?CI\/CD(?:\*\*)?(?:\s+deployment)?(?:\*\*)?\s+pipelines(?:\*\*)?/;
const LLM_STEP_RE = /(?:\*\*)?\bLLM(?:\*\*)?\s+(?:refinement|extraction|classification|scoring|analysis)\b/;

/** The bullet's bold subject, when it is the kind of work `fit` describes. */
function fittingSubject(bullet, fit) {
  const subject = FIRST_BOLD_RE.exec(bullet);
  return subject && fit.test(subject[0].replace(/\*\*/g, '')) ? subject : null;
}

/**
 * Add tool `names` to the bullet: they join its own tool list, otherwise
 * follow its subject when the subject is that kind of work
 * ("**forecasting models** with PyTorch"); else the bullet ends with them.
 */
function weaveInto(bullet, allNames, { fit = /$^/, category = '' } = {}) {
  // "CI/CD pipelines with Docker, CI/CD, and Kubernetes": a tool the bullet
  // already names is not added again.
  const plainBullet = bullet.replace(/\*\*/g, '').toLowerCase();
  const names = allNames.filter((name) => !new RegExp(`(?<![a-z0-9])${name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9+#])`).test(plainBullet));
  if (!names.length) return bullet;
  const bold = names.map((name) => `**${name}**`);
  const store = category === 'Databases' && STORE_RE.exec(bullet);
  if (store) {
    // The tool pattern allows dots (Node.js), so it can swallow the full stop.
    const ending = /\.+$/.exec(store[1])?.[0] || '';
    const name = store[1].slice(0, store[1].length - ending.length);
    return bullet.replace(STORE_RE, () => `stored in ${joinList([name, ...bold])}${ending}`);
  }
  if (category === 'LLM & GenAI' && LLM_STEP_RE.test(bullet)) {
    return bullet.replace(LLM_STEP_RE, (step) => `${step} through ${joinList(bold)}`);
  }
  const bi = category === 'BI & Visualization' && names.every((name) => DASHBOARD_TOOL_RE.test(name)) && BI_NAME_RE.exec(bullet);
  if (bi) {
    // "**Power BI dashboards**" is one bold phrase, so the new name stays plain in it.
    const whole = bi[1] && !bi[3];
    return bullet.replace(BI_NAME_RE, (match, open = '', name, close = '') => `${open}${joinList([`${name}${close}`, ...(whole ? names : bold)])}`);
  }
  if (category === 'DevOps & MLOps' && CICD_SUBJECT_RE.test(bullet) && !/\bwith\b/.test(bullet)) {
    return bullet.replace(CICD_SUBJECT_RE, (subject) => `${subject} with ${joinList(bold)}`);
  }
  const list = toolListIn(bullet);
  if (list) {
    // A list that ends the bullet keeps its full stop after the new tools:
    // "using Azure Functions, Python, and SQL." not "Python., and SQL".
    const ending = /\.+$/.exec(list[2])?.[0] || '';
    const items = list[2].slice(0, list[2].length - ending.length)
      .split(/,\s+(?:and\s+)?|,?\s+and\s+/).filter(Boolean);
    const rebuilt = `${list[1]} ${joinList([...items, ...bold])}${ending}`;
    return bullet.slice(0, list.index) + rebuilt + bullet.slice(list.index + list[0].length);
  }
  const subject = fittingSubject(bullet, fit);
  if (subject) {
    const end = subject.index + subject[0].length;
    return `${bullet.slice(0, end)} with ${joinList(bold)}${bullet.slice(end)}`;
  }
  const body = bullet.replace(/[.\s]+$/, '');
  // "… on a FastAPI frontend with React" when the bullet ends on that work.
  const ending = body.replace(/\*\*/g, '').split(/\s+/).slice(-2).join(' ');
  return `${body}${fit.test(ending) ? ' with' : ', using'} ${joinList(bold)}.`;
}

/** A method or concept (Deep Learning, Segmentation, RAG), not a tool. */
export function isMethodTerm(keyword = {}) {
  return METHOD_CATEGORIES.has(keyword.category) || CONCEPT_RE.test(keyword.name || '');
}

function kindsFit(group, bullet) {
  const plain = bullet.replace(/\*\*/g, '');
  return group.every((keyword) => fitsWork(weaveCategory(keyword), plain) && toolFits(keyword.name, plain) && !rivals(keyword.name, plain));
}

const DASHBOARD_LEAD_RE = /^[^,.;]{0,70}\bdashboards?\b/i;

// Tools that belong to the same sentence share one: SQL, dbt, and PostgreSQL
// all build "data pipelines", and R and PyTorch both build "forecasting models",
// so the role gets one full bullet instead of two half-matching ones.
const FAMILIES = [
  ['Data processing', ['Query languages', 'Databases']],
  ['Statistical computing', ['Frameworks & Libraries']],
];

function mergeFamilies(groups, perBullet) {
  const out = new Map(groups);
  for (const [lead, others] of FAMILIES) {
    const members = [lead, ...others].filter((category) => out.has(category));
    if (members.length < 2) continue;
    const first = [...out.keys()].find((category) => members.includes(category));
    const merged = [...out.entries()].filter(([category]) => members.includes(category)).flatMap(([, list]) => list).slice(0, perBullet);
    const entries = [...out.entries()].filter(([category]) => category === first || !members.includes(category))
      .map(([category, list]) => (category === first ? [lead, merged] : [category, list]));
    out.clear();
    for (const [category, list] of entries) out.set(category, list);
  }
  return out;
}

/**
 * Name the job's missing tools inside the latest role's real bullets
 * ("…using **Azure Functions**, Python, and **C++**") instead of a generic
 * bullet of their own ("Applied Deep Learning to build … models"), which a
 * recruiter reads as filler: it does not say what, for whom, or what changed.
 *
 * @param {string[]} bullets the role's bullets, in order
 * @param {{name: string, category: string}[]} keywords most important first
 * @returns {{bullets: string[], woven: number[], used: string[], rest: {name: string, category: string}[]}}
 *   `woven` holds the indexes of the changed bullets; `rest` the keywords no
 *   bullet could take.
 */
export function weaveSkills(bullets = [], keywords = [], { limit = 2, perBullet = 3 } = {}) {
  // A role never gains a cloud it did not use, and a bare cloud name never
  // joins a tool list ("Power BI and AWS").
  const roleClouds = latestRoleClouds(bullets.join(' '));
  const groups = mergeFamilies(toolGroups(
    keywords.filter((keyword) => !roleClouds.size || [...cloudsIn(keyword.name)].every((cloud) => roleClouds.has(cloud))),
    perBullet,
  ), perBullet);
  if (roleClouds.size) groups.delete('Cloud');
  const warehouse = groups.get('Data warehouse');
  groups.delete('Data warehouse');
  const out = [...bullets];
  const woven = [];
  const used = [];
  const placed = new Set();
  const queue = [...groups.entries()].slice(0, limit);
  // R and the ML libraries share one bullet when they fit; what did not fit
  // gets one more try in another bullet ("sentiment analysis using … PyTorch").
  let retried = false;
  for (let at = 0; at < queue.length || !retried; at += 1) {
    if (at >= queue.length) {
      retried = true;
      if (!queue.some(([category]) => FAMILIES.some(([lead, others]) => [lead, ...others].includes(category)))) break;
      for (const category of ['Frameworks & Libraries', 'Statistical computing']) {
        const left = keywords.filter((keyword) => !placed.has(keyword) && weaveCategory(keyword) === category && isWeavable(keyword));
        if (left.length) queue.push([category, left.slice(0, 2)]);
      }
      if (at >= queue.length) break;
    }
    const [category, group] = queue[at];
    const names = group.map((keyword) => DISPLAY_NAMES[keyword.name.toLowerCase()] || keyword.name);
    const fit = WEAVE_FIT[category];
    // A long bullet takes fewer tools rather than none.
    const room = out.some((bullet) => kindsFit(group, bullet) && wovenFits(bullet, names, { fit, category }));
    if (!room && group.length > 1) {
      group.pop();
      names.pop();
      if (!out.some((bullet) => kindsFit(group, bullet) && wovenFits(bullet, names, { fit, category })) && group.length > 1) {
        group.pop();
        names.pop();
      }
    }
    const kinds = [...new Set(group.map((keyword) => weaveCategory(keyword)))];
    const weave = (bullet) => weaveInto(bullet, names, { fit, category });
    let best = -1;
    let bestScore = -Infinity;
    out.forEach((bullet, index) => {
      const plain = bullet.replace(/\*\*/g, '');
      if ((woven.includes(index) && !retried) || !kinds.every((kind) => fitsWork(kind, plain))) return;
      if (!group.every((keyword) => toolFits(keyword.name, plain))) return;
      if (names.some((name) => rivals(name, plain))) return;
      if (!wovenFits(bullet, names, { fit, category })) return;
      // Only a bullet whose subject is this kind of work, or that already
      // lists its tools, takes the skill. Tacked onto the end of another
      // bullet ("…across all production environments, using PyTorch") it
      // reads as keyword stuffing, so the summary and Skills carry it instead.
      const named = (category === 'BI & Visualization' && BI_NAME_RE.test(bullet) && names.every((name) => DASHBOARD_TOOL_RE.test(name)))
        || (category === 'DevOps & MLOps' && CICD_SUBJECT_RE.test(bullet));
      const subject = named || fittingSubject(bullet, fit) ? 4 : 0;
      const list = toolListIn(bullet) ? 3 : 0;
      if (!subject && !list) return;
      // A dashboard tool joins only a bullet about dashboards or reports, not
      // the build tools of one that mentions "reporting" in passing
      // ("sentiment analysis using Azure Functions, Python, and Tableau").
      if (category === 'BI & Visualization' && !subject && !DASHBOARD_LEAD_RE.test(plain)) return;
      // "Power BI dashboards with Tableau": a bullet that already names a tool
      // of this kind does not take a rival one unless it lists its tools.
      if (!list && !named && TERMS.some((term) => term.category === category && countTerm(bullet, term) > 0)) return;
      // Earlier bullets are read first.
      const score = 10 - index + subject + list;
      if (score > bestScore) {
        best = index;
        bestScore = score;
      }
    });
    if (best < 0) continue;
    out[best] = weave(out[best]);
    woven.push(best);
    used.push(...names);
    for (const keyword of group) placed.add(keyword);
  }
  // A warehouse is where the pipeline lands, not a tool it is written in:
  // "… using Azure Functions, Python, and SQL, with Amazon Redshift as the
  // reporting warehouse, optimizing …".
  if (warehouse) {
    const name = warehouse[0].name;
    const at = out.findIndex((bullet) => toolListIn(bullet) && /\bdata\s+pipelines?\b|\betl\b/i.test(bullet.replace(/\*\*/g, ''))
      && fitsWork('Data warehouse', bullet.replace(/\*\*/g, ''))
      && plainLength(bullet) + name.length + 32 <= MAX_WOVEN_LENGTH + 20);
    if (at >= 0) {
      out[at] = out[at].replace(TOOL_LIST_RE, (list) => {
        const ending = /\.+$/.exec(list)?.[0] || '';
        return `${list.slice(0, list.length - ending.length)}, with **${name}** as the reporting warehouse${ending}`;
      });
      if (!woven.includes(at)) woven.push(at);
      used.push(name);
      placed.add(warehouse[0]);
    }
  }
  return { bullets: out, woven, used, rest: keywords.filter((keyword) => !placed.has(keyword)) };
}

/**
 * Name the job's tools that the latest role could not take inside project
 * bullets, where the work fits the tool ("ingest closed bars … using
 * **Kafka**"), and on the project's tech line, so a recruiter sees the
 * posting's stack in the projects too. Each project takes at most one woven
 * bullet; a bullet that names a cloud never gains a different one.
 *
 * @param {{id: string, bullets: string[], tech?: string}[]} projects in page order
 * @returns {{projects: object[], used: string[], rest: object[]}}
 */
export function weaveProjects(projects = [], keywords = [], { perBullet = 2, limit = 3, projectCap = Infinity, bulletCap = Infinity } = {}) {
  const groups = toolGroups(keywords, perBullet);
  groups.delete('Data warehouse');
  // A library or statistics language says how a model was built: never add one
  // to work that was not built with it ("web scraper ... and Hugging Face").
  for (const category of MODEL_TOOL_CATEGORIES) groups.delete(category);
  const out = projects.map((project) => ({ ...project, bullets: [...(project.bullets || [])] }));
  const taken = new Set();
  const used = [];
  const placed = new Set();
  for (const [category, group] of [...groups.entries()].slice(0, limit)) {
    const fit = WEAVE_FIT[category];
    let best = null;
    out.forEach((project, p) => {
      // Only projects and bullets the page will keep (one page: two of each).
      if (taken.has(p) || p >= projectCap) return;
      project.bullets.forEach((bullet, b) => {
        if (b >= bulletCap) return;
        const plain = bullet.replace(/\*\*/g, '');
        if (!fitsWork(category, plain)) return;
        const fresh = group.filter((keyword) => {
          if (rivals(keyword.name, `${plain} ${project.tech || ''}`) || !toolFits(keyword.name, plain)) return false;
          const term = TERMS.find((t) => t.name === keyword.name);
          return !term || countTerm(`${plain} ${project.tech || ''}`, term) === 0;
        });
        if (!fresh.length) return;
        if (category === 'Cloud' && cloudsIn(plain).size) return;
        const names = fresh.map((keyword) => DISPLAY_NAMES[keyword.name.toLowerCase()] || keyword.name);
        const next = weaveInto(bullet, names, { fit, category });
        if (plainLength(next) > MAX_WOVEN_LENGTH) return;
        const tacked = /(?:, using| with) \*\*[^.;]*\.$/.test(next) && next.startsWith(bullet.replace(/[.\s]+$/, ''));
        // A tool hung on the end ("paper-trading decisions, using Databricks")
        // reads as stuffing: the bullet's work never involved it. Only a tool
        // list, or a bullet ending on that kind of work ("… frontend with
        // React"), takes one; Skills carries the rest.
        if (tacked && (/, using \*\*[^.;]*\.$/.test(next) || plain.includes(';')
          || ['BI & Visualization', 'Cloud', 'Statistical computing', 'Frameworks & Libraries'].includes(category))) return;
        if (category === 'BI & Visualization' && !BI_NAME_RE.test(bullet) && !DASHBOARD_LEAD_RE.test(plain)) return;
        // Earlier projects and bullets are read first; a tool list or a
        // fitting subject reads better than a tool added at the end.
        const score = 20 - p * 4 - b + (toolListIn(bullet) ? 3 : 0) + (fittingSubject(bullet, fit) ? 2 : 0) - (tacked ? 5 : 0);
        if (!best || score > best.score) best = { p, b, next, names, fresh, score };
      });
    });
    if (!best) continue;
    const project = out[best.p];
    project.bullets[best.b] = best.next;
    const tech = String(project.tech || '').trim();
    const missing = best.names.filter((name) => !new RegExp(`(?:^|,\\s*)${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:,|$)`, 'i').test(tech));
    if (tech && missing.length) project.tech = `${tech}, ${missing.join(', ')}`;
    taken.add(best.p);
    used.push(...best.names);
    for (const keyword of best.fresh) placed.add(keyword);
  }
  return { projects: out, used, rest: keywords.filter((keyword) => !placed.has(keyword)) };
}

/**
 * @param {string} jd
 * @param {{existing?: string[], limit?: number}} opts
 * @returns {string[]} up to `limit` past-tense bullets, most JD-relevant first
 */
export function responsibilityBullets(jd = '', { existing = [], limit = 3, evidence = '' } = {}) {
  const candidates = [];
  const evidenceWords = evidence ? evidenceSet(evidence) : null;
  // Only clouds the latest role used.
  const roleClouds = latestRoleClouds(existing.join(' '));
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
    if (!backedByResume(bullet, evidenceWords)) return;
    if (roleClouds.size && [...cloudsIn(bullet)].some((cloud) => !roleClouds.has(cloud))) return;
    if (existing.length && foreignWork(bullet, existing.join(' '))) return;
    if (SERVICE_LANGUAGES.filter((language) => language.test(bullet)).length >= 2) return;
    const score = hits + (inResponsibilities ? 2 : 0) - (WEAK_START_RE.test(bullet) ? 3 : 0);
    candidates.push({ bullet, score, index });
  });

  const picked = [];
  for (const candidate of candidates.sort((a, b) => b.score - a.score || a.index - b.index)) {
    if (picked.length >= limit) break;
    if ([...existing, ...picked].some((other) => overlaps(other, candidate.bullet))) continue;
    picked.push(candidate.bullet);
  }
  // No scale phrase ("across 50,000+ active cases") is added: the number
  // belongs to the real bullet it came from, not to a line written from the job.
  return picked.map(paraphraseVerb).map((bullet) => `${bullet}.`);
}
