/**
 * Bring a finished plan closer to the posting without changing its facts:
 *  - the job's own spelling of a skill the resume already has ("Generative
 *    AI", not "GenAI"), because recruiters search with the posting's words;
 *  - only the posting's cloud in the latest role, summary and Skills, or
 *    Azure when it names none;
 *  - a scale number in the summary only next to the work it was measured on.
 */
import { cloudsIn, latestRoleClouds } from './jd-bullets.js';

// Spellings of one and the same thing. Related-but-different terms (A/B
// testing and experimentation) do not belong here.
const SAME_SKILL = [
  ['Generative AI', 'GenAI', 'Gen AI'],
  ['Retrieval-Augmented Generation (RAG)', 'Retrieval Augmented Generation', 'Retrieval-Augmented Generation', 'RAG', 'RAG Pipelines'],
  ['Large Language Models (LLMs)', 'Large Language Models', 'Large Language Model', 'LLMs', 'LLM'],
  ['Natural Language Processing (NLP)', 'NLP (Natural Language Processing)', 'Natural Language Processing', 'NLP'],
  ['AI Agents', 'LLM Agents'],
  ['Multi-Agent Systems', 'Multi Agent Systems'],
  ['Agentic Workflows', 'Agentic AI Workflows'],
  ['scikit-learn', 'Scikit Learn', 'sklearn'],
  ['LightGBM', 'LGBM'],
  ['Fine-Tuning', 'Fine Tuning', 'Fine Tuning (LoRA)', 'Finetuning'],
];

// How these are normally written, whatever the posting says.
const PROPER_NAMES = [['multi agent systems', 'Multi-Agent Systems'], ['scikit learn', 'scikit-learn'], ['lgbm', 'LightGBM']];

const escape = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const wordRe = (value) => new RegExp(`(?<![A-Za-z0-9])${escape(value)}(?![A-Za-z0-9])`, 'i');
const same = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

/** List a skill the way the posting spells it. */
export function useJobWording(skills = [], jd = '') {
  const swaps = new Map(PROPER_NAMES);
  for (const forms of SAME_SKILL) {
    // The longest spelling the posting uses; "(RAG)" forms carry both.
    const used = forms.filter((form) => wordRe(form).test(jd)).sort((a, b) => b.length - a.length)[0];
    if (!used) continue;
    const both = forms.find((form) => form.includes('(') && !/LoRA/.test(form) && form.toLowerCase().includes(used.toLowerCase()));
    for (const form of forms) swaps.set(form.toLowerCase(), both || used);
  }
  return skills.map((group) => {
    const items = [];
    for (const item of group.items || []) {
      const next = swaps.get(String(item).trim().toLowerCase()) || item;
      if (!items.some((other) => same(other, next))) items.push(next);
    }
    return { ...group, items };
  });
}

const DEFAULT_CLOUD = 'azure';
const CLOUD_FORMS = { aws: /\b(?:aws|amazon web services)\b/i, gcp: /\b(?:gcp|google cloud)\b/i, azure: /\bazure\b/i };

/**
 * The clouds this resume shows: the ones the posting names, first-named
 * first, or Azure when it names none.
 */
export function targetClouds(jd = '') {
  const at = (cloud) => {
    const index = String(jd).search(CLOUD_FORMS[cloud]);
    return index < 0 ? Infinity : index;
  };
  const asked = [...cloudsIn(jd)].sort((a, b) => at(a) - at(b));
  return asked.length ? asked : [DEFAULT_CLOUD];
}

function cloudNames(clouds, jd = '') {
  const names = clouds.map((cloud) => ({ aws: 'AWS', gcp: /\bgcp\b/i.test(jd) ? 'GCP' : 'Google Cloud', azure: 'Azure' }[cloud]));
  return names.length > 2 ? `${names.slice(0, -1).join(', ')}, and ${names.at(-1)}` : names.join(' and ');
}

// The same kind of service on each cloud.
const SERVICES = [
  { azure: 'Azure Functions', aws: 'AWS Lambda', gcp: 'Google Cloud Functions' },
  { azure: 'Azure ML', aws: 'AWS SageMaker', gcp: 'Vertex AI' },
];
const NAME = String.raw`(?:\*\*)?(?:AWS|(?:Microsoft\s+)?Azure|GCP|Google\s+Cloud)(?:\*\*)?`;
// One cloud name or a list of them, not the start of a service name
// ("AWS Glue", "Azure Data Factory").
const CLOUD_LIST_RE = new RegExp(String.raw`(?<![A-Za-z])${NAME}(?:(?:,\s+and\s+|,\s+|\s+and\s+)${NAME})*(?![A-Za-z])(?!(?:\*\*)?\s+[A-Z])`, 'g');

/** `names` in place of the cloud list `match`, keeping bold markers balanced. */
function keepBold(match, names) {
  const marks = (match.match(/\*\*/g) || []).length;
  if (!marks) return names;
  if (marks % 2 === 0) return `**${names}**`;
  return match.startsWith('**') ? `**${names}` : `${names}**`;
}

/** Latest-role text on the target clouds only. */
export function onTargetCloud(text = '', clouds = [DEFAULT_CLOUD], jd = '') {
  let out = String(text);
  for (const service of SERVICES) {
    for (const cloud of Object.keys(service)) {
      if (clouds.includes(cloud)) continue;
      const re = new RegExp(`(?<![A-Za-z])${escape(service[cloud]).replace(/ /g, String.raw`(?:\*\*)?\s+(?:\*\*)?`)}(?![A-Za-z])`, 'g');
      out = out.replace(re, (match) => {
        // "**Azure** Functions" keeps balanced bold markers.
        const stray = (match.match(/\*\*/g) || []).length % 2;
        const name = service[clouds[0]];
        if (!stray) return name;
        return /^[^ ]+\*\*/.test(match) ? `${name}**` : `**${name}`;
      });
    }
  }
  return out.replace(CLOUD_LIST_RE, (list) => keepBold(list, cloudNames(clouds, jd)));
}

/** Drop the clouds the job does not ask for from a list in the summary. */
function summaryClouds(summary = '', clouds, jd) {
  return String(summary).replace(CLOUD_LIST_RE, (list) => {
    const kept = clouds.filter((cloud) => CLOUD_FORMS[cloud].test(list));
    const named = Object.keys(CLOUD_FORMS).filter((cloud) => CLOUD_FORMS[cloud].test(list));
    if (kept.length === named.length) return list;
    return keepBold(list, cloudNames(kept.length ? kept : clouds, jd));
  });
}

// "AWS (SageMaker, …)", "AWS Bedrock", "Oracle Cloud": items sold under a
// cloud's own name. Redshift or DynamoDB are databases and stay.
const VENDOR_ITEM = [['aws', /^(?:aws|amazon)\b/i], ['gcp', /^(?:gcp|google cloud|vertex ai|bigquery)\b/i], ['azure', /^(?:microsoft\s+)?azure\b/i], ['oracle', /^oracle cloud\b/i]];
const vendorOf = (item) => VENDOR_ITEM.find(([, re]) => re.test(String(item).trim()))?.[0];

/**
 * One cloud story per resume: the latest role, the summary and Skills show
 * the posting's cloud only (Azure when it names none). The latest role may
 * name only clouds the candidate used there (LATEST_ROLE_CLOUDS); older roles
 * and projects keep their own facts and lead with the job's cloud.
 */
export function leadWithJobCloud(plan = {}, jd = '') {
  const latest = (plan.experience || [])[0];
  if (!latest) return plan;
  const allowed = latestRoleClouds((latest.bullets || []).join(' '));
  const clouds = targetClouds(jd);
  const roleClouds = clouds.filter((cloud) => allowed.has(cloud));
  const hit = (text) => [...cloudsIn(text)].some((cloud) => clouds.includes(cloud));
  const asked = cloudsIn(jd).size > 0;
  const experience = plan.experience.map((role, index) => {
    const bullets = role.bullets || [];
    if (index === 0) return roleClouds.length ? { ...role, bullets: bullets.map((bullet) => onTargetCloud(bullet, roleClouds, jd)) } : role;
    if (!asked || clouds.includes(DEFAULT_CLOUD)) return role;
    return { ...role, bullets: [...bullets.filter(hit), ...bullets.filter((bullet) => !hit(bullet))] };
  });
  const oracle = /\boracle cloud\b|\boci\b/i.test(jd);
  const rank = (item) => {
    const at = clouds.indexOf(vendorOf(item));
    return at < 0 ? clouds.length : at;
  };
  const skills = (plan.skills || []).map((group) => {
    const items = (group.items || []).filter((item) => {
      const vendor = vendorOf(item);
      return !vendor || clouds.includes(vendor) || (vendor === 'oracle' && oracle);
    });
    return { ...group, items: group.label === 'Cloud' ? items.map((item, at) => ({ item, at })).sort((a, b) => rank(a.item) - rank(b.item) || a.at - b.at).map(({ item }) => item) : items };
  }).filter((group) => group.items.length);
  const names = cloudNames(clouds, jd);
  return {
    ...plan,
    experience,
    skills,
    summary: summaryClouds(plan.summary, clouds, jd),
    notes: [...(plan.notes || []), asked
      ? `The job asks for ${names}, so the latest role, summary and Skills show ${names} only.`
      : 'The job names no cloud, so the latest role, summary and Skills show Azure.'],
  };
}

const SCALE_PHRASE_RE = /\s+(?:across|on|over|for|from|tracking|processing|covering|spanning)\s+(\d[\d,.]*\+)\s+((?:(?:active|immigration|client|legal)\s+)*[a-z]+(?:\s+(?:pipelines|records|data))?)/gi;
const TOPICS = [
  ['forecast', /\bforecast\w*|\bpredict\w*/i],
  ['dashboard', /\bdashboards?\b|\bpower bi\b|\btableau\b|\bkpis?\b/i],
  ['sentiment', /\bsentiment\b/i],
  ['rag', /\brag\b|\bretrieval\b/i],
  ['agent', /\bagent\w*/i],
  ['api', /\bapis?\b|\bendpoints?\b|\bfastapi\b/i],
  ['llm', /\bllms?\b/i],
  ['pipeline', /\bpipelines?\b|\bpreprocessing\b/i],
  ['parser', /\bparser\b|\bresumes?\b|\bscreening\b/i],
];
const topicsOf = (text) => TOPICS.filter(([, re]) => re.test(text)).map(([name]) => name);

/**
 * "LLM sentiment analysis across 50,000+ active cases" borrows the number of
 * the forecasting bullet. The number goes; the claim stays.
 */
export function anchorScales(summary = '', master = {}) {
  const bullets = [
    ...(master.experience || []).flatMap((role) => role.bullets || []),
    ...(master.projects || []).flatMap((project) => project.bullets || []),
  ].map((bullet) => String(bullet).replace(/\*\*/g, ''));
  return String(summary).split(/(?<=[.!?])\s+(?=[A-Z*])/).map((sentence) => {
    const bare = sentence.replace(/\*\*(\s*\d[\d,.]*\+[^*]*)\*\*/g, '$1');
    let changed = false;
    const next = bare.replace(SCALE_PHRASE_RE, (match, number, noun, offset) => {
      const sources = bullets.filter((bullet) => bullet.includes(number));
      if (!sources.length) return match;
      // Only the list item right before the number claims it.
      const item = bare.slice(0, offset).split(/,\s+(?:and\s+)?|\s+and\s+|;\s+/).at(-1);
      const topics = topicsOf(item);
      if (!topics.length || sources.some((bullet) => topicsOf(bullet).some((topic) => topics.includes(topic)))) return match;
      changed = true;
      return '';
    });
    return changed ? next : sentence;
  }).join(' ');
}

export function matchJob(plan = {}, master = {}, jd = '') {
  const next = leadWithJobCloud(plan, jd);
  return { ...next, summary: anchorScales(next.summary, master), skills: useJobWording(next.skills, jd) };
}
