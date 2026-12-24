/**
 * One page or two? This module decides the resume format for a job and
 * adapts a tailored plan to it.
 *
 *   Two pages (senior track): 5+ years required, or any senior, staff,
 *                             principal, or lead title (always).
 *   One page (early track):   under 5 years required, junior titles, and
 *                             every grad / intern / entry-level role.
 *
 * Grad and intern roles also show education the master marks as
 * `showFor: "early-career"` (for example an in-progress degree), because
 * those postings screen on current enrollment.
 */
import { analyzeJd } from './ats.js';
import { TAXONOMY } from './taxonomy.js';
import { emphasizeSummaryText } from './emphasis.js';
import { cleanRoleTitle, educationList, normalizeText, unique } from './util.js';
import { buildLocalSummary, shrinkSummary } from './tailor.js';
import { matchJob } from './job-match.js';
import { removeCompanyMentions, targetCompanyNames } from './company-guard.js';

export const PAGE_PREFERENCES = ['auto', '1', '2'];

// The two-page summary claims the full experience; the one-page version
// drops the oldest role, so it claims one year less.
export const ONE_PAGE_YEARS = '4+';
export const ONE_PAGE_MAX_ROLES = 3;
export const ONE_PAGE_BULLETS = [5, 3, 2];
export const ONE_PAGE_JD_LEAD = 2;
export const ONE_PAGE_PROJECTS = 3;
export const ONE_PAGE_PROJECT_BULLETS = 2;
export const ONE_PAGE_SKILL_GROUPS = 5;
export const ONE_PAGE_SKILL_ITEMS = 8;
export const ONE_PAGE_SUMMARY_CHARS = 430;

const GRAD_TITLE_RE = /\b(?:intern(?:ship)?s?|co-?op|new[ -]?grad(?:uate)?s?|graduate|grad|university|campus|early[ -]career|entry[ -]level|apprentice(?:ship)?|trainee|fellow(?:ship)?|student)\b/i;
const GRAD_BODY_RE = /\b(?:internships?|summer intern|co-?op (?:program|term|student)|new[ -]grad(?:uate)?s?|recent (?:college |university )?graduates?|university (?:graduates?|grads?|hires?)|campus (?:hire|hiring|recruit\w*)|(?<!\b(?:in|from|during|completed) (?:a |an |your )?)graduate program|graduate (?:scheme|trainee)|early[ -]career (?:program|role|position|talent)|entry[ -]level (?:role|position|candidates?|opportunity)|class of 20\d\d|currently (?:enrolled|pursuing)|pursuing an? (?:bachelor'?s|master'?s|ms|m\.s\.|ph\.?d|graduate degree|degree)|enrolled in an? (?:accredited )?(?:bachelor'?s|master'?s|ms|ph\.?d|degree|graduate|university)|(?:expected|anticipated) graduation|graduating (?:in|between|by|before))\b/i;
// "Mentor interns" or "lead entry-level analysts" is a senior duty, not a
// signal that the role itself is for graduates.
const MENTOR_RE = /\b(?:mentor(?:ing|s)?|coach(?:ing|es)?|lead(?:ing)?|manag(?:e|ing)|supervis(?:e|ing)|train(?:ing)?|hire|hiring)\s+(?:of\s+)?(?:and\s+\w+\s+)?(?:junior|entry[ -]level|interns?|new grads?|early[ -]career)\b[^.\n]*/gi;
const SENIOR_TITLE_RE = /\b(?:senior|sr\.?|staff|principal|lead|manager|director|head|architect|vp|chief)\b/i;
const JUNIOR_TITLE_RE = /\b(?:junior|jr\.?|associate|level\s*(?:1|i)|i)\s*$|\b(?:junior|jr\.?)\b/i;

/**
 * Minimum years of experience the job asks for, or null. Only numbers next
 * to "experience" count, so "founded 30 years ago" is ignored. With several
 * requirements ("8+ years, or 4+ with a PhD") the highest wins: a job that
 * names 5+ years anywhere gets the two-page resume. Preferred lines only
 * count when nothing is required.
 */
export function requiredYears(jd = '') {
  const text = String(jd || '').replace(/–|—/g, '-');
  const re = /(\d{1,2})\s*(?:\+|plus)?\s*(?:(?:-|to|or)\s*(\d{1,2})\s*\+?\s*)?(?:years?|yrs?)\b(?=([^.\n;]{0,70}))/gi;
  const found = [];
  const preferred = [];
  const preferredFrom = preferredRanges(text);
  let match;
  while ((match = re.exec(text))) {
    const before = text.slice(Math.max(0, match.index - 40), match.index);
    const after = match[3] || '';
    if (!/experience|exp\b|industry|professional|hands[- ]on|working (?:with|in)|track record/i.test(`${before} ${after}`)) continue;
    const value = Number(match[1]);
    if (!(value > 0 && value <= 25)) continue;
    const nice = PREFERRED_RE.test(after) || preferredFrom.some(([from, to]) => match.index >= from && match.index < to);
    (nice ? preferred : found).push(value);
  }
  if (found.length) return Math.max(...found);
  return preferred.length ? Math.min(...preferred) : null;
}

const PREFERRED_RE = /\b(?:preferred|nice to have|a plus|bonus|desired)\b/i;
const PREFERRED_HEADING_RE = /^\W*(?:(?:preferred|desired|bonus|additional)\b.{0,40}|nice[- ]to[- ]haves?.{0,20})$/i;
const ANY_HEADING_RE = /^\W*(?:[A-Z][\w'’&/ -]{2,50}):?\s*$/;

/** Character ranges of "Preferred qualifications" sections. */
function preferredRanges(text) {
  const ranges = [];
  let start = -1;
  let at = 0;
  for (const line of text.split('\n')) {
    const heading = line.trim();
    if (PREFERRED_HEADING_RE.test(heading) && !/\d/.test(heading)) {
      if (start < 0) start = at;
    } else if (start >= 0 && ANY_HEADING_RE.test(heading) && /\b(?:required|requirements|basic|minimum|responsibilities|benefits|about|what you)\b/i.test(heading)) {
      ranges.push([start, at]);
      start = -1;
    }
    at += line.length + 1;
  }
  if (start >= 0) ranges.push([start, at]);
  return ranges;
}

export function gradSignal(jd = '', title = '') {
  if (GRAD_TITLE_RE.test(title)) return { grad: true, why: `the title "${title}" is a grad / intern / early-career role` };
  const body = String(jd || '').replace(MENTOR_RE, ' ');
  const match = body.match(GRAD_BODY_RE);
  if (match) return { grad: true, why: `the posting mentions "${match[0]}"` };
  return { grad: false, why: '' };
}

/**
 * Decide the format. `ai` is DeepSeek's opinion ({ pages, grad_role,
 * reason }); it only decides when the posting itself gives no clear signal.
 */
export function decideLayout({ jd = '', report = null, preference = 'auto', ai = null } = {}) {
  const analysis = report || analyzeJd(jd);
  const title = normalizeText(analysis.title || '');
  const years = requiredYears(jd);
  const senior = SENIOR_TITLE_RE.test(title);
  const signal = gradSignal(jd, title);
  // Three years of required work is a regular job, whatever its text mentions,
  // unless the title itself says intern or new grad.
  const gradTitle = GRAD_TITLE_RE.test(title);
  let grad = signal.grad && !(senior && !gradTitle) && !(years !== null && years >= (gradTitle ? 5 : 3));
  const reasons = [];
  if (grad) reasons.push(signal.why);
  if (!grad && ai?.grad_role === true && !senior && !(years !== null && years >= (gradTitle ? 5 : 3))) {
    grad = true;
    reasons.push(`DeepSeek read it as a grad / intern role${ai.reason ? ` (${String(ai.reason).slice(0, 140)})` : ''}`);
  }

  let pages;
  let source = 'auto';
  const pref = String(preference || 'auto');
  if (pref === '1' || pref === '2') {
    pages = Number(pref);
    source = 'manual';
    reasons.unshift(`Resume length is set to ${pages === 1 ? 'one page' : 'two pages'} in the tailoring options`);
  } else if (senior) {
    // Senior, staff, principal, and lead roles always get the full two-page
    // resume and "5+ years", even when the posting asks for fewer years.
    pages = 2;
    grad = false;
    reasons.push(`"${title}" is a senior-level title`);
  } else if (grad) {
    pages = 1;
  } else if (years !== null) {
    pages = years < 5 ? 1 : 2;
    reasons.push(`the job asks for ${years}+ years of experience`);
  } else if (JUNIOR_TITLE_RE.test(title)) {
    pages = 1;
    reasons.push(`"${title}" is a junior-level title`);
  } else if (ai && (Number(ai.pages) === 1 || Number(ai.pages) === 2)) {
    pages = Number(ai.pages);
    source = 'ai';
    reasons.push(`DeepSeek recommended ${pages === 1 ? 'one page' : 'two pages'}${ai.reason ? `: ${String(ai.reason).slice(0, 160)}` : ''}`);
  } else {
    pages = 2;
    reasons.push('the posting gives no experience requirement, so the full two-page resume is kept');
  }
  return { pages, grad, years, title, source, reasons: unique(reasons.filter(Boolean)) };
}

export function describeDecision(format) {
  if (!format) return '';
  const what = format.pages === 1 ? 'a one-page resume' : 'the two-page resume';
  const why = (format.reasons || []).join('; ');
  const grad = format.grad ? ' Added the in-progress degree to Education because this is a grad / intern role.' : '';
  return `Chose ${what}${why ? ` because ${why}` : ''}.${grad}`;
}

/** "Data Science / Artificial Intelligence" wraps the one-page row; "AI" fits. */
function shortDegree(degree = '') {
  return String(degree).replace(/\bArtificial Intelligence\b/g, 'AI');
}

/** Education entries to show for this format. */
export function educationFor(master = {}, format = null) {
  const grad = Boolean(format?.grad);
  return educationList(master.education)
    .filter((entry) => entry.showFor !== 'early-career' || grad)
    .map((entry) => (format?.pages === 1 ? { ...entry, degree: shortDegree(entry.degree), coursework: '' } : entry));
}

function titleCaseSchool(value = '') {
  return String(value)
    .toLowerCase()
    .replace(/\b([a-z])/g, (c) => c.toUpperCase())
    .replace(/\b(Of|And|At|The|In)\b/g, (w) => w.toLowerCase())
    .replace(/^./, (c) => c.toUpperCase());
}

/** "Currently pursuing an M.S. in AI at Campbell University (expected Apr 2028)." */
export function enrollmentSentence(master = {}, format = null) {
  if (!format?.grad) return '';
  const entry = educationList(master.education).find((item) => item.inProgress || item.showFor === 'early-career');
  if (!entry?.degree || !entry.school) return '';
  const school = titleCaseSchool(String(entry.school).split(',')[0]);
  const end = String(entry.dates || '').split(/\s*[-–—]\s*/)[1]?.replace(/\(.*?\)/g, '').trim();
  const article = /^[aeiouAEIOU]|^M\.S\.|^MS\b|^M\.Sc/.test(entry.degree) ? 'an' : 'a';
  return `Currently pursuing ${article} **${shortDegree(entry.degree)}** at ${school}${end ? ` (expected ${end})` : ''}.`;
}

const CICD_RE = /\bci\/cd\b/i;
const TWO_PAGE_MIN_LATEST = 5;
// Three or four job bullets above three or four real ones.
const TWO_PAGE_MAX_LATEST = 7;
const TWO_PAGE_PROJECTS = 3;
const TWO_PAGE_SKILLS = { maxGroups: 5, maxItems: 10, minItems: 4, maxRescued: 10 };
// Projects that only belong on a resume for that kind of job.
const NICHE_PROJECTS = [
  { project: /\btrading\b|alpha-attribution/i, jd: /\b(?:trading|quantitative\s+(?:research|trading|finance)|investment\s+(?:management|banking|research|firm)|(?:capital|financial|equity)\s+markets?|hedge\s+funds?|asset\s+management|crypto\w*)\b/i },
  { project: /\bcricket\b/i, jd: /\b(?:sports?|cricket|athlet\w*)\b/i },
  { project: /\bMRI\b|MGMT classification/i, jd: /\b(?:medical\s+(?:imaging|devices?)|imaging|radiolog\w*|clinical\s+(?:data|research|imaging|trials?)|biomedical|computational\s+biology|molecular|pharma\w*|oncolog\w*|computer\s+vision)\b/i },
];

// Projects for this job, without the niche ones it has no use for. Custom
// instructions keep the list they asked for.
function relatedProjects(projects, master, jd, inputPlan) {
  if ((inputPlan.pinTerms || []).length || inputPlan.keepProjects) return projects;
  const related = projects.filter((selected) => {
    const project = (master.projects || []).find((item) => item.id === selected.id);
    const text = `${project?.name || ''} ${(project?.bullets || []).join(' ')}`;
    return !NICHE_PROJECTS.some((niche) => niche.project.test(text) && !niche.jd.test(jd));
  });
  return related.length ? related : projects;
}

// The selection filled up to `count` from the library, skipping niche projects
// the job has no use for.
function topUpProjects(projects, master, jd, count) {
  const out = projects.slice(0, count);
  const spare = (master.projects || [])
    .filter((project) => project.featured !== false && !out.some((selected) => selected.id === project.id))
    .map((project) => ({ id: project.id, bullets: (project.bullets || []).slice(0, 2) }));
  const usable = spare.filter((selected) => {
    const project = (master.projects || []).find((item) => item.id === selected.id);
    const text = `${project?.name || ''} ${(project?.bullets || []).join(' ')}`;
    return !NICHE_PROJECTS.some((niche) => niche.project.test(text) && !niche.jd.test(jd));
  });
  return [...out, ...usable].slice(0, count);
}
export const TWO_PAGE_YEARS = '5+';
// Two pages: 4-5 summary lines (about 150 characters each at 9.5pt).
export const TWO_PAGE_SUMMARY_MIN = 540;
export const TWO_PAGE_SUMMARY_MAX = 720;

/**
 * The summary opens with the role title. Strip page noise and level
 * suffixes ("AI Engineer page is loaded", "Data Scientist 2"), and on one
 * page drop Senior / Staff, which contradict "4+ years".
 */
export function cleanSummaryOpening(summary = '', format = null) {
  return String(summary || '').replace(/^(\*\*)?([^.]{2,110}?)(\*\*)?\s+with\s+(?=\d|over\b|more\b|nearly\b)/i, (match, open = '', title, close = '') => (
    `${open || ''}${cleanRoleTitle(title, { dropSeniority: format?.pages === 1 })}${close || ''} with `
  ));
}

/**
 * Two-page summaries read best at 4-5 lines. When DeepSeek returns a short
 * one, add the local summary's evidence sentences (skills, latest-role
 * results) that are not already covered.
 */
function summaryCandidates(master = {}, report = null) {
  const split = (text) => normalizeText(text).split(/(?<=[.!?])\s+(?=[A-Z*])/);
  const masterSentences = split(master.summary || '');
  const trackRecord = masterSentences[0]?.match(/\bexperience\s+(building\b.+)$/i)?.[1];
  return [
    ...(trackRecord ? [`Track record of ${trackRecord}`] : []),
    ...masterSentences.slice(1),
    ...(report?.matched ? split(buildLocalSummary(master, report)).slice(1) : []),
    ...impactSentences(master),
  ];
}

// "…, improving lead time forecasting accuracy by 18% and …": the result
// clause of a real bullet, up to its number.
const RESULT_RE = /\b(improving|increasing|reducing|cutting|boosting|accelerating|raising|saving)\s+((?:(?!\band\b|\bwhile\b)[^,.;])*?\bby\s+\d[\d,.]*\s*(?:%|X\b|\+\s*hours\b[^,.;]*)?)/i;

const PAST_RESULT = { improving: 'Improved', increasing: 'Increased', reducing: 'Reduced', cutting: 'Cut', boosting: 'Boosted', accelerating: 'Accelerated', raising: 'Raised', saving: 'Saved' };
const IMPACT_START_RE = new RegExp(`^(?:${Object.values(PAST_RESULT).join('|')})\\b`);

/** "Improved … by 18% and reduced …" from the master's own metrics, 1-3 results. */
function impactSentences(master = {}) {
  const clauses = [];
  for (const role of master.experience || []) {
    for (const bullet of role.bullets || []) {
      const match = RESULT_RE.exec(String(bullet).replace(/\*\*/g, ''));
      if (!match || !/%|X\b|hours/.test(match[0])) continue;
      const clause = normalizeText(`${PAST_RESULT[match[1].toLowerCase()].toLowerCase()} ${match[2]}`);
      if (clause.length < 22 || clause.length > 75 || clauses.includes(clause)) continue;
      clauses.push(clause);
    }
  }
  const out = [];
  // "improving … by 30% and increasing … by 30%" reads like a copy error.
  const figure = (clause) => /\d[\d,.]*\s*(?:%|X\b)?/.exec(clause)?.[0];
  const say = (items) => {
    if (new Set(items.map(figure)).size !== items.length) return;
    // "Improved X by 18% and Y by 30%", not "improved … and improved …".
    const verb = (clause) => clause.split(' ')[0];
    const alike = items.every((clause) => verb(clause) === verb(items[0]));
    const parts = items.map((clause, i) => (i > 0 && alike ? clause.slice(verb(clause).length + 1) : clause));
    const text = parts.length > 2 ? `${parts.slice(0, -1).join(', ')}, and ${parts.at(-1)}` : parts.join(' and ');
    out.push(`${text.charAt(0).toUpperCase()}${text.slice(1)}.`);
  };
  clauses.forEach((a, i) => {
    say([a]);
    clauses.slice(i + 1).forEach((b, j) => {
      say([a, b]);
      clauses.slice(i + j + 2).forEach((c) => say([a, b, c]));
    });
  });
  return out;
}

const UMBRELLA_TERMS = /^(?:machine learning|deep learning|data science|artificial intelligence|ai|generative ai|genai|llms?|nlp)$/i;

/**
 * Shorten the tool lists before any sentence goes: umbrella labels first
 * (the opening line already says ML / GenAI), then the end of the list.
 */
function trimSkillLists(summary, max, minItems = 5) {
  const re = /\b(Deep expertise in|Hands-on experience with) ([^.]+(?:\.[a-z]+[^.]*)*)\./;
  let value = summary;
  for (let guard = 0; guard < 8 && value.length > max; guard += 1) {
    const match = re.exec(value);
    if (!match) break;
    const [list, tail = ''] = match[2].split(/(?=,\s*plus hands-on)/);
    const items = list.split(/,\s+(?:and\s+)?|\s+and\s+/).filter(Boolean);
    if (items.length <= minItems) break;
    const umbrella = items.findIndex((item) => UMBRELLA_TERMS.test(item.replace(/\*\*/g, '')));
    items.splice(umbrella >= 0 ? umbrella : items.length - 1, 1);
    const joined = `${items.slice(0, -1).join(', ')}, and ${items.at(-1)}`;
    value = value.replace(match[0], `${match[1]} ${joined}${tail}.`);
  }
  return value;
}

// A summary that already tells a result or lists tools does not get the
// stock sentence that tells or lists them again.
const RESULT_SENTENCE_RE = /(?:^|[.!?]\s+)(?:\*\*)?(?:Delivered|Deployed|Built|Engineered|Fine-tuned|Developed|Shipped)\b/;
export function repeatsSummary(value = '', sentence = '') {
  const plain = String(value).replace(/\*\*/g, '');
  if (/^Most recently\b/i.test(sentence)) return RESULT_SENTENCE_RE.test(plain) || /\bmost recently\b/i.test(plain);
  if (/^Deep expertise\b/i.test(sentence)) return /\b(?:hands-on|expertise|skilled in|proficient in)\b/i.test(plain);
  return false;
}

function fitsSummary(value, sentence, companies) {
  const lower = value.toLowerCase();
  if (repeatsSummary(value, sentence)) return false;
  if (/^(?:Targeting|Core strengths|Hands-on experience|Working knowledge)\b/i.test(sentence)) return false;
  if (/^Deep expertise\b/i.test(sentence) && /\bexpertise\b/.test(lower)) return false;
  if (/^Most recently\b/i.test(sentence) && /\bmost recently\b/.test(lower)) return false;
  if (/^Track record\b/i.test(sentence) && /\btrack record\b|\bacross (?:manufacturing|legal)/.test(lower)) return false;
  if (companies.some((name) => sentence.includes(name))) return false;
  if (IMPACT_START_RE.test(sentence) && /\d+%/.test(lower)) return false;
  // A sentence that mostly restates the summary reads as padding.
  return !value.split(/(?<=[.!?])\s+(?=[A-Z*])/).some((existing) => overlap(existing, sentence) >= 0.6);
}

// Characters per summary line: one page Times 10pt, two pages Calibri 10pt,
// across the 7.5" text width.
export const SUMMARY_LINE_CHARS = { 1: 128, 2: 124 };

/**
 * Make the summary end on a full line: 2-3 full lines on one page, 4 on
 * two. A last line under two-thirds full reads as a stray word; add the
 * sentence that fills it best, or, failing that, drop a low-value sentence
 * so the line above is the last.
 */
export function fillSummaryLines(summary = '', { pages = 1, master = {}, report = null, companies = [], reserve = 0 } = {}) {
  const line = SUMMARY_LINE_CHARS[pages === 1 ? 1 : 2];
  const [minLines, maxLines] = pages === 1 ? [3, 3] : [4, 4];
  const max = maxLines * line - 6 - reserve;
  let value = normalizeText(summary);
  if (value.length > max) value = trimSkillLists(value, max);
  if (value.length > max) value = shrinkSummary(value, max);
  // A list trimmed down to one tool reads as an afterthought; the tool is in
  // Skills and the bullets already, so a fuller sentence takes its place.
  value = normalizeText(value.replace(/(?<=[.!?]\s)Hands-on experience with (?:(?!,| and |\. ).)+\.(?=\s|$)/, ''));
  const lines = (length) => Math.ceil((length + reserve) / line);
  const fill = (length) => {
    const rest = (length + reserve) % line;
    return rest === 0 ? 1 : rest / line;
  };
  const pool = summaryCandidates(master, report);
  for (let round = 0; round < 3; round += 1) {
    const short = lines(value.length) < minLines;
    if (!short && fill(value.length) >= 0.66) break;
    let best = null;
    for (const sentence of pool) {
      if (value.includes(sentence) || !fitsSummary(value, sentence, companies)) continue;
      const length = value.length + 1 + sentence.length;
      if (length > max) continue;
      const score = (lines(length) >= minLines ? 1 : 0) + fill(length);
      if (!best || score > best.score) best = { sentence, score };
    }
    if (!best) break;
    value = `${value} ${best.sentence}`;
  }
  // Still one or two words on the last line: a short closing sentence fills it
  // when the longer ones do not fit.
  if (fill(value.length) < 0.34 && !/\d+%/.test(value)) {
    const closers = impactSentences(master)
      .filter((sentence) => value.length + 1 + sentence.length <= max && !companies.some((name) => sentence.includes(name)))
      .sort((x, y) => y.length - x.length);
    if (closers.length) value = `${value} ${closers[0]}`;
  }
  const count = lines(value.length);
  if (count > Math.min(minLines, 2) && pages === 1 && fill(value.length) < 0.34) {
    const shorter = shrinkSummary(value, (count - 1) * line - 6 - reserve);
    if (shorter.length >= 200) value = shorter;
  }
  return value;
}

export function extendSummary(summary = '', master = {}, report = null, companies = []) {
  let value = normalizeText(summary);
  if (value.length >= TWO_PAGE_SUMMARY_MIN || !report) return value;
  const split = (text) => normalizeText(text).split(/(?<=[.!?])\s+(?=[A-Z*])/);
  const masterSentences = split(master.summary || '');
  // The master opening ("Data Scientist with 5+ years of experience building
  // … across manufacturing, legal, and analytics domains.") becomes a
  // track-record sentence once the title and years are dropped.
  const trackRecord = masterSentences[0]?.match(/\bexperience\s+(building\b.+)$/i)?.[1];
  const candidates = [
    ...(trackRecord ? [`Track record of ${trackRecord}`] : []),
    ...masterSentences.slice(1),
    ...split(buildLocalSummary(master, report)).slice(1),
  ];
  for (const sentence of candidates) {
    if (value.length >= TWO_PAGE_SUMMARY_MIN) break;
    const lower = value.toLowerCase();
    if (/^(?:Targeting|Core strengths)\b/i.test(sentence) || repeatsSummary(value, sentence)) continue;
    if (/^Deep expertise\b/i.test(sentence) && /\bexpertise\b/.test(lower)) continue;
    if (/^Most recently\b/i.test(sentence) && /\bmost recently\b/.test(lower)) continue;
    if (/^Track record\b/i.test(sentence) && /\btrack record\b|\bacross (?:manufacturing|legal)/.test(lower)) continue;
    if (companies.some((name) => sentence.includes(name))) continue;
    if (value.length + sentence.length + 1 > TWO_PAGE_SUMMARY_MAX) continue;
    value = `${value} ${sentence}`;
  }
  return value;
}

/**
 * Jobs asking for more than five years see how far back the work goes:
 * "5+ years of experience since 2018". The dates on the page back it up.
 */
export function showCareerStart(summary = '', master = {}, years = null) {
  if (!(years > 5)) return summary;
  const start = (master.experience || [])
    .map((role) => Number(/\b(?:19|20)\d\d\b/.exec(String(role.dates || ''))?.[0]))
    .filter(Boolean)
    .sort((a, b) => a - b)[0];
  if (!start || /\bsince (?:19|20)\d\d\b/i.test(summary)) return summary;
  return String(summary).replace(/(\d+\+ years of)( [a-z ]{0,25}?)?( experience)\b/i, (match) => `${match} since ${start}`);
}

export function setSummaryYears(summary = '', years = ONE_PAGE_YEARS) {
  return String(summary || '').replace(/\b\d{1,2}\s*\+?\s*(years?|yrs?)\b/i, `${years} years`);
}

// Sentences a recruiter gets the least from, dropped first when the summary
// must shrink. The opening sentence (title, years, domains) always stays.
const LOW_VALUE_SENTENCES = [
  /^(?:Targeting|Core strengths)\b/i,
  /^Working knowledge\b/i,
  // "Hands-on experience with …" (the job's required tools, also named in the
  // latest role) is never dropped here; it is what a recruiter screens for.
  /^Most recently\b/i,
];

export function trimSummary(summary = '', maxChars = ONE_PAGE_SUMMARY_CHARS) {
  let sentences = normalizeText(summary).split(/(?<=[.!?])\s+(?=[A-Z*])/);
  const length = () => sentences.join(' ').length;
  for (const pattern of LOW_VALUE_SENTENCES) {
    if (length() <= maxChars) break;
    const index = sentences.findIndex((sentence, i) => i > 0 && pattern.test(sentence.replace(/\*\*/g, '')));
    if (index > 0) sentences.splice(index, 1);
  }
  return shrinkSummary(sentences.join(' '), maxChars);
}

function bulletKey(text = '') {
  return normalizeText(String(text).replace(/\*\*/g, '')).toLowerCase();
}

const STOP = new Set(['with', 'and', 'the', 'for', 'across', 'using', 'into', 'from', 'that', 'this', 'over', 'their', 'enabling', 'supporting', 'support', 'data', 'built', 'developed', 'designed', 'maintained', 'leveraging']);

function contentWords(text = '') {
  return new Set(String(text).replace(/\*\*/g, '').toLowerCase().match(/[a-z][a-z0-9+#/.-]{3,}/g)?.filter((w) => !STOP.has(w)) || []);
}

function overlap(a, b) {
  const x = contentWords(a);
  const y = contentWords(b);
  if (!x.size || !y.size) return 0;
  let shared = 0;
  for (const word of x) if (y.has(word)) shared += 1;
  return shared / Math.min(x.size, y.size);
}

function metricsOf(text = '') {
  return (String(text).replace(/\*\*/g, '').match(/\d[\d,.]*\s*(?:\+|%|x\b|X\b)?/g) || []).map((m) => m.replace(/\s+/g, ''));
}

/**
 * Remove a role's own bullets that restate a JD-led bullet, and stop one
 * metric ("50,000+") from appearing in more than two bullets. A recruiter
 * reads repetition as padding.
 */
export function dedupeRoleBullets(bullets = [], jdLead = 0, { maxMetricUses = 2, originals = [] } = {}) {
  // A resume bullet with the job's tools woven in is still the real one.
  const isOwn = (bullet) => originals.some((original) => overlap(bullet, original) >= 0.5);
  // Between a job-led bullet and a real one that says the same thing with
  // numbers, the one with numbers stays.
  const lead = bullets.slice(0, jdLead).filter((bullet, index) => (
    metricsOf(bullet).length
    || !bullets.some((other, at) => at !== index && metricsOf(other).length && overlap(bullet, other) >= 0.5)
  ))
    // One CI/CD bullet per role: the real one names what it deployed.
    .filter((bullet) => !(CICD_RE.test(bullet) && !isOwn(bullet)
      && bullets.some((other) => other !== bullet && CICD_RE.test(other) && isOwn(other))));
  const own = bullets.slice(jdLead);
  const uses = new Map();
  const count = (text) => metricsOf(text).forEach((m) => uses.set(m, (uses.get(m) || 0) + 1));
  lead.forEach(count);
  const keptOwn = [];
  const dropped = [];
  for (const bullet of own) {
    const repeats = lead.some((item) => overlap(item, bullet) >= 0.5);
    const overused = metricsOf(bullet).some((m) => (uses.get(m) || 0) >= maxMetricUses);
    if (repeats || overused) {
      dropped.push(bullet);
      continue;
    }
    count(bullet);
    keptOwn.push(bullet);
  }
  // Never leave the role with fewer of its own bullets than one.
  if (!keptOwn.length && dropped.length) keptOwn.push(dropped.shift());
  return { bullets: [...lead, ...keptOwn, ...dropped], kept: lead.length + keptOwn.length, dropped: dropped.length, jdLead: lead.length };
}

/**
 * Put back any JD tool the master's skills section has but the tailored
 * skills lost (DeepSeek sometimes drops "AWS" while trimming groups).
 */
export function ensureJdSkills(skills = [], master = {}, keywords = [], limit = 6) {
  const groups = (skills || []).map((group) => ({ label: group.label, items: [...(group.items || [])] }));
  const present = (re) => groups.some((group) => group.items.some((item) => re.test(item)));
  const added = [];
  const ranked = keywords.filter((k) => k.score !== false).sort((a, b) => (b.weight || 0) - (a.weight || 0));
  for (const keyword of ranked) {
    if (added.length >= limit) break;
    const re = new RegExp(`(?<![A-Za-z0-9])${keyword.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9])`, 'i');
    if (present(re)) continue;
    for (const source of master.skills || []) {
      const item = (source.items || []).find((value) => re.test(value));
      if (!item) continue;
      const word = source.label.split(/\W+/)[0].toLowerCase();
      const target = groups.find((group) => group.label === source.label)
        || groups.find((group) => word && group.label.toLowerCase().includes(word))
        || (groups.push({ label: source.label, items: [] }), groups[groups.length - 1]);
      target.items.unshift(item);
      added.push(item);
      break;
    }
  }
  return { skills: groups, added };
}

/** Keep the JD's best-matched skill groups and items for a one-page layout. */
export function compactSkills(skills = [], keywords = [], { maxGroups = ONE_PAGE_SKILL_GROUPS, maxItems = ONE_PAGE_SKILL_ITEMS, minItems = maxItems, maxRescued = 5 } = {}) {
  // Whole-word matches only: "SQL" must not count "PostgreSQL" or "MySQL".
  const terms = keywords
    .filter((k) => k.score !== false)
    .map((k) => ({
      weight: (Number(k.weight) || 1) * (k.required ? 1.5 : 1),
      re: new RegExp(`(?<![a-z0-9])${k.name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9])`, 'i'),
    }));
  const score = (item) => terms.reduce((sum, term) => sum + (term.re.test(String(item)) ? term.weight : 0), 0);
  const groups = (skills || []).map((group, index) => {
    const items = group.items || [];
    const matched = items.filter((item) => score(item) > 0).sort((a, b) => score(b) - score(a));
    const rest = items.filter((item) => score(item) === 0);
    // Added JD keywords sit right after the matched items in their group.
    return {
      label: group.label,
      // Unasked items only fill a short row, up to minItems.
      items: [...matched, ...rest.slice(0, Math.max(0, minItems - matched.length))].slice(0, maxItems),
      hits: matched.reduce((sum, item) => sum + score(item), 0),
      index,
    };
  });
  const keepFirst = groups.filter((g) => g.label === 'Languages' || g.label === 'Additional Skills');
  const ranked = groups
    .filter((g) => !keepFirst.includes(g))
    .sort((a, b) => b.hits - a.hits || a.index - b.index);
  // Additional Skills is kept but always printed last.
  const order = (g) => (g.label === 'Additional Skills' ? Infinity : g.index);
  const filled = [...keepFirst, ...ranked].filter((g) => g.items.length);
  const kept = filled.slice(0, maxGroups);
  // A dropped row can hold tools the job asks for (PostgreSQL in Databases).
  // Those move to Additional Skills so the page still names them.
  const covered = (term) => kept.some((g) => g.items.some((item) => term.re.test(String(item))));
  const rescued = [];
  for (const term of terms.filter((t) => !covered(t)).sort((a, b) => b.weight - a.weight)) {
    if (rescued.length >= maxRescued) break;
    if (rescued.some((item) => term.re.test(item))) continue;
    const item = filled.slice(maxGroups).flatMap((g) => g.items).find((value) => term.re.test(String(value)));
    if (item) rescued.push(String(item));
  }
  if (rescued.length) {
    const extra = kept.find((g) => g.label === 'Additional Skills');
    if (extra) extra.items = [...extra.items, ...rescued];
    else kept.push({ label: 'Additional Skills', items: rescued, index: Infinity });
  }
  return kept
    .sort((a, b) => order(a) - order(b))
    .map(({ label, items }) => ({ label, items }));
}

/**
 * DeepSeek sometimes lists platforms and BI tools under "AI & ML". Move each
 * one to the group it has in the master resume (or Additional Skills for BI
 * tools), and drop it when that group already lists it.
 */
export function regroupSkills(skills = [], master = {}) {
  return regroupStrays(regroupAiRow(skills, master), master);
}

/**
 * dbt under "LLM & Vector Stack", Jupyter under "Cloud", Word under
 * "Databases": an item whose kind does not fit its row moves to a row that
 * does, or to Additional Skills. An item neither the master nor the taxonomy
 * knows belongs in Additional Skills only.
 */
function regroupStrays(skills = [], master = {}) {
  const key = (value) => String(value).trim().toLowerCase();
  const owned = new Set((master.skills || []).flatMap((group) => (group.items || []).map(key)));
  const termFor = (item) => TAXONOMY.find((entry) => key(entry.name) === key(item) || (entry.aliases || []).some((alias) => key(alias) === key(item)));
  const groups = skills.map((group) => ({ ...group, items: [...(group.items || [])] }));
  const extra = [];
  for (const group of groups) {
    // Rows this app or the master names; a custom row ("Data Engineering") is
    // DeepSeek's own grouping and stays.
    const isKnownRow = Object.values(ROW_FALLBACKS).some((labels) => labels.includes(group.label));
    if (!isKnownRow || group.label === 'Additional Skills') continue;
    group.items = group.items.filter((item) => {
      if (owned.has(key(item)) || /\(/.test(item)) return true;
      const term = termFor(item);
      const labels = term ? ROW_FALLBACKS[term.category] : [];
      if (term && (!labels || labels.includes(group.label))) return true;
      const target = (labels || []).map((label) => groups.find((other) => other.label === label)).find(Boolean);
      if (!target) extra.push(item);
      else if (!target.items.some((other) => key(other) === key(item))) target.items.push(item);
      return false;
    });
  }
  if (extra.length) {
    const row = groups.find((group) => group.label === 'Additional Skills');
    if (row) row.items.push(...extra.filter((item) => !row.items.some((other) => key(other) === key(item))));
    else groups.push({ label: 'Additional Skills', items: extra });
  }
  return groups.filter((group) => group.items.length);
}

function regroupAiRow(skills = [], master = {}) {
  const key = (value) => String(value).trim().toLowerCase();
  const home = new Map();
  (master.skills || []).forEach((group) => (group.items || []).forEach((item) => {
    if (!home.has(key(item))) home.set(key(item), group.label);
  }));
  const groups = skills.map((group) => ({ ...group, items: [...(group.items || [])] }));
  const source = groups.find((group) => key(group.label) === 'ai & ml');
  if (!source) return skills;
  source.items = source.items.filter((item) => {
    const term = TAXONOMY.find((entry) => key(entry.name) === key(item));
    let label = home.get(key(item));
    if (!label && term?.category === 'BI & Visualization') label = 'Additional Skills';
    if (!label || label === source.label) return true;
    const elsewhere = groups.some((group) => group !== source && group.items.some((other) => key(other) === key(item)));
    if (elsewhere) return false;
    let target = groups.find((group) => key(group.label) === key(label));
    if (!target && label === 'Additional Skills') {
      target = { label, items: [] };
      groups.push(target);
    }
    if (!target) return true;
    target.items.unshift(item);
    return false;
  });
  return groups.filter((group) => group.items.length);
}

// The degree sentence is added once, by applyFormat. DeepSeek's own copy, or a
// cut one ("Currently pursuing an M.S."), goes first.
function dropEnrollment(summary) {
  return normalizeText(summary.replace(/\s*\b(?:Currently|Now) pursuing\b.*?\.(?=\s+(?:\*\*)?[A-Z]|\s*$)/g, ' '));
}

const SKILL_NAMES = { bayesian: 'Bayesian Methods' };
// Where a lone skill goes when its own row would hold nothing else.
const ROW_FALLBACKS = {
  'Cloud': ['Cloud', 'Cloud & DevOps', 'Databases', 'DevOps & MLOps'],
  'Databases': ['Databases', 'Cloud', 'Cloud & DevOps', 'Data & Analytics'],
  'Data & Analytics': ['Data & Analytics', 'AI & ML', 'Statistics & Algorithms'],
  'BI & Visualization': ['BI & Visualization', 'Data & Analytics', 'Frameworks & Libraries'],
  'LLM & GenAI': ['LLM & Vector Stack', 'AI & ML'],
  'ML & AI': ['AI & ML', 'Statistics & Algorithms'],
  'DevOps & MLOps': ['DevOps & MLOps', 'Cloud & DevOps', 'Cloud'],
  'Statistics': ['Statistics & Algorithms', 'AI & ML'],
  'Frameworks & Libraries': ['Frameworks & Libraries', 'AI & ML'],
  'Languages': ['Languages', 'Frameworks & Libraries'],
  'Practices': ['DevOps & MLOps', 'Cloud & DevOps', 'AI & ML'],
};

/**
 * Skills rows a recruiter can scan: the rows the job asks for most come
 * first, no row holds a single item, and Additional Skills stays last.
 */
export function tidySkillRows(skills = [], keywords = []) {
  const terms = keywords.filter((k) => k.score !== false).map((k) => ({
    weight: (Number(k.weight) || 1) * (k.required ? 1.5 : 1),
    re: new RegExp(`(?<![a-z0-9])${k.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9])`, 'i'),
  }));
  let rows = skills.map((group) => ({ ...group, items: unique((group.items || []).map((item) => SKILL_NAMES[String(item).toLowerCase()] || item)) }));
  for (const row of [...rows]) {
    // "Data & Analytics: Business Intelligence, Data Science" is as thin as one item.
    if (!row.items.length || row.items.length > (row.label === 'Data & Analytics' ? 2 : 1)) continue;
    const item = row.items[0];
    const term = TAXONOMY.find((entry) => entry.name.toLowerCase() === String(item).toLowerCase());
    const category = term?.category || Object.keys(ROW_FALLBACKS).find((name) => ROW_FALLBACKS[name][0] === row.label);
    const target = (ROW_FALLBACKS[category] || [])
      .map((label) => rows.find((other) => other !== row && other.label === label))
      .find(Boolean) || (row.label !== 'Additional Skills' && rows.find((other) => other.label === 'Additional Skills'))
      // "Additional Skills: FP&A" alone joins a row it fits: an unknown term is
      // a business or domain term, never a database or a language.
      || (row.label === 'Additional Skills' && (
        ['Domain', 'Data & Analytics', 'Practices', 'BI & Visualization']
          .map((label) => rows.find((other) => other !== row && other.label === label)).find(Boolean)
        || rows.filter((other) => other !== row && !['Languages', 'Databases', 'Cloud'].includes(other.label)).at(-1)));
    if (!target) continue;
    // After the job's own terms, so trimming a long row does not lose it first.
    const at = target.items.findIndex((other) => !terms.some((t) => t.re.test(other)));
    target.items.splice(at < 0 ? target.items.length : at, 0, ...row.items.filter((name) => !target.items.includes(name)));
    rows = rows.filter((other) => other !== row);
  }
  const score = (row) => terms.reduce((sum, term) => sum + (row.items.some((item) => term.re.test(String(item))) ? term.weight : 0), 0);
  return rows
    .map((row, index) => ({ row, index, score: score(row) + (row.label === 'Languages' ? 0.01 : 0) }))
    .sort((a, b) => Number(a.row.label === 'Additional Skills') - Number(b.row.label === 'Additional Skills')
      || b.score - a.score || a.index - b.index)
    .map(({ row }) => row);
}

/**
 * Apply the chosen format to a tailored plan. Runs after the title, JD
 * bullet, and keyword passes and before the page fitter.
 */
/**
 * Custom instructions name tools (plan.pinTerms). A bullet that names one
 * is moved inside the first cap bullets, in place of the last bullet that
 * names none, so the one-page trim does not cut what the candidate asked for.
 */
export function pinMatcher(pinTerms = []) {
  const res = pinTerms.map((name) => new RegExp(`(?<![a-z0-9])${String(name).toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9])`, 'i'));
  return (text) => res.some((re) => re.test(String(text).replace(/\*\*/g, '')));
}

function keepPinned(bullets = [], cap, pinned) {
  const list = [...bullets];
  let first = cap;
  for (let i = cap; i < list.length; i += 1) {
    if (!pinned(list[i])) continue;
    let slot = -1;
    for (let j = Math.min(cap, list.length) - 1; j >= 0; j -= 1) {
      if (!pinned(list[j])) { slot = j; break; }
    }
    if (slot < 0) break;
    const [moved] = list.splice(i, 1);
    list.splice(slot, 0, moved);
    first = Math.min(first, slot);
  }
  return { bullets: list, first };
}

export function applyFormat(inputPlan, master, jd, format, report = null, { company = '', years = '' } = {}) {
  // A custom instruction may name the summary's years claim. It wins over the
  // one-page (4+) and two-page (5+) defaults.
  const summaryYears = String(years || '').trim() || (format.pages === 1 ? ONE_PAGE_YEARS : TWO_PAGE_YEARS);
  const pinned = pinMatcher(inputPlan.pinTerms || []);
  const pinKeywords = (inputPlan.pinTerms || []).map((name) => ({ name, weight: 10, required: true }));
  const keywords = [...pinKeywords, ...((report || analyzeJd(jd)).keywords || [])];
  // The hiring company's name never goes into your own experience.
  const companies = targetCompanyNames(jd, master, company);
  const guard = removeCompanyMentions(inputPlan, companies);
  const plan = guard.plan;
  const next = { ...plan, format: { ...format }, notes: [...(plan.notes || [])] };
  if (guard.removed) {
    next.notes.push(`Removed ${guard.removed} line${guard.removed === 1 ? '' : 's'} that named ${companies.join(' / ')}, the hiring company. Your experience only describes your own employers.`);
  }
  let summary = cleanSummaryOpening(dropEnrollment(normalizeText(plan.summary || '')), format);

  // Both formats: no repeated latest-role bullets, and no lost JD tools.
  let deduped = 0;
  next.experience = (plan.experience || []).map((role, index) => {
    if (index !== 0 || !role.jdLead) return role;
    const result = dedupeRoleBullets(role.bullets || [], role.jdLead, {
      originals: [...((master.experience || []).find((item) => item.id === role.id)?.bullets || []), ...(role.reworded || [])],
    });
    deduped = result.dropped;
    // Two pages keep a full latest role, but never a sixth bullet that repeats.
    const count = format.pages === 1 ? result.kept : Math.min(Math.max(result.kept, TWO_PAGE_MIN_LATEST), TWO_PAGE_MAX_LATEST);
    // The same bullet twice is never padding: another real bullet fills in.
    const seen = new Set();
    const distinct = result.bullets.slice(0, count).filter((bullet) => !seen.has(bulletKey(bullet)) && seen.add(bulletKey(bullet)));
    if (format.pages !== 1 && distinct.length < TWO_PAGE_MIN_LATEST) {
      const source = (master.experience || []).find((item) => item.id === role.id)?.bullets || [];
      for (const [at, bullet] of source.entries()) {
        if (distinct.length >= TWO_PAGE_MIN_LATEST) break;
        // Its reworded form is already on the page.
        if (role.sources?.includes(at)) continue;
        if (!distinct.some((shown) => overlap(shown, bullet) >= 0.5)) distinct.push(bullet);
      }
    }
    return { ...role, bullets: distinct, jdLead: Math.min(result.jdLead, distinct.length) };
  });
  if (deduped) {
    next.notes.push(`Moved ${deduped} latest-role bullet${deduped === 1 ? '' : 's'} that repeated another bullet or metric out of the way.`);
  }
  const ensured = ensureJdSkills(regroupSkills(plan.skills || [], master), master, keywords);
  next.skills = ensured.skills;
  if (ensured.added.length) {
    next.notes.push(`Kept ${ensured.added.join(', ')} in Skills because the job asks for ${ensured.added.length === 1 ? 'it' : 'them'} and your master resume has ${ensured.added.length === 1 ? 'it' : 'them'}.`);
  }

  if (format.pages === 1) {
    const roles = master.experience || [];
    const keep = roles.slice(0, ONE_PAGE_MAX_ROLES).map((role) => role.id);
    const omitted = roles.slice(ONE_PAGE_MAX_ROLES);
    next.format.omitRoles = omitted.map((role) => role.id);
    next.experience = next.experience
      .filter((role) => keep.includes(role.id))
      .map((role) => {
        const index = keep.indexOf(role.id);
        const cap = ONE_PAGE_BULLETS[index] ?? 2;
        const seen = new Set();
        let bullets = (role.bullets || []).filter((b) => {
          const key = bulletKey(b);
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
        if (index === 0 && bullets.length < cap) {
          // De-duplication left room: refill from the role's other master
          // bullets that do not repeat anything already shown.
          const source = roles.find((item) => item.id === role.id)?.bullets || [];
          const refill = dedupeRoleBullets([...bullets, ...source], bullets.length);
          bullets = refill.bullets.slice(0, refill.kept);
        }
        const kept = keepPinned(bullets, cap, pinned);
        return { ...role, bullets: kept.bullets.slice(0, cap), jdLead: Math.min(role.jdLead || 0, cap, kept.first) };
      });
    // A project the instructions changed stays among the shown ones.
    const projectList = [...(plan.projects || [])];
    projectList.forEach((project, index) => {
      if (index >= ONE_PAGE_PROJECTS && (project.bullets || []).some(pinned)) {
        projectList.splice(index, 1);
        projectList.splice(ONE_PAGE_PROJECTS - 1, 0, project);
      }
    });
    next.projects = relatedProjects(projectList, master, jd, inputPlan)
      .slice(0, ONE_PAGE_PROJECTS)
      .map((project) => ({ ...project, bullets: keepPinned(project.bullets || [], ONE_PAGE_PROJECT_BULLETS, pinned).bullets.slice(0, ONE_PAGE_PROJECT_BULLETS) }));
    const kept = next.projects
      .map((selected) => (master.projects || []).find((project) => project.id === selected.id)?.name)
      .filter(Boolean);
    next.notes = next.notes.map((note) => (
      /^Selected .+ from the project library/.test(note) && kept.length
        ? `Selected ${kept.join(', ')} from the project library and ordered them by relevance.`
        : note
    ));
    next.skills = compactSkills(next.skills, keywords);
    next.certifications = [];
    summary = setSummaryYears(summary, summaryYears);
    if (omitted.length) {
      next.notes.push(`One-page format: left out ${omitted.map((role) => `${role.title} (${role.company})`).join(', ')}, coursework, and certifications, kept the ${ONE_PAGE_PROJECTS > 2 ? 'two or three' : 'two'} most relevant projects, and said ${summaryYears} years in the summary.`);
    }
  }

  if (format.pages !== 1) {
    // Three related projects. Custom instructions keep the list they asked for.
    if (!(inputPlan.pinTerms || []).length && !inputPlan.keepProjects) {
      next.projects = topUpProjects(relatedProjects(next.projects || [], master, jd, inputPlan), master, jd, TWO_PAGE_PROJECTS);
      const names = next.projects
        .map((selected) => (master.projects || []).find((project) => project.id === selected.id)?.name)
        .filter(Boolean);
      next.notes = next.notes.map((note) => (
        /^Selected .+ from the project library/.test(note) && names.length
          ? `Selected ${names.join(', ')} from the project library and ordered them by relevance.`
          : note
      ));
    }
    next.skills = compactSkills(next.skills, keywords, TWO_PAGE_SKILLS);
    summary = setSummaryYears(summary, summaryYears);
    // The custom instructions' own years claim is left exactly as asked.
    if (!String(years || '').trim()) summary = showCareerStart(summary, master, format.years);
    summary = extendSummary(summary, master, report || analyzeJd(jd), companies);
  }
  const enrollment = enrollmentSentence(master, format);
  if (enrollment) {
    const budget = (format.pages === 1 ? ONE_PAGE_SUMMARY_CHARS : TWO_PAGE_SUMMARY_MAX) - enrollment.length - 1;
    summary = trimSummary(summary, Math.max(220, budget));
  } else if (format.pages === 1) {
    summary = trimSummary(summary, ONE_PAGE_SUMMARY_CHARS);
  }
  summary = fillSummaryLines(summary, {
    pages: format.pages,
    master,
    report,
    companies,
    reserve: enrollment ? enrollment.length + 1 : 0,
  });
  next.skills = tidySkillRows(next.skills, keywords);
  const matched = matchJob({ ...next, summary }, master, jd);
  Object.assign(next, { experience: matched.experience, skills: matched.skills, notes: matched.notes });
  summary = matched.summary;
  if (enrollment) summary = `${summary} ${enrollment}`;
  next.summary = emphasizeSummaryText(summary, keywords, format.pages === 1 ? 4 : 5);
  next.notes.unshift(describeDecision(format));
  return next;
}
