import { TAXONOMY } from './taxonomy.js';
import { countTerm } from './ats.js';

const BOLD_RE = /\*\*([^*\n]+)\*\*/g;
const MAX_BOLD_PER_BULLET = 3;

function splitBold(text = '') {
  const value = String(text || '');
  const segments = [];
  let last = 0;
  let match;
  BOLD_RE.lastIndex = 0;
  while ((match = BOLD_RE.exec(value))) {
    if (match.index > last) {
      segments.push({ text: value.slice(last, match.index), bold: false });
    }
    segments.push({ text: match[1], bold: true });
    last = match.index + match[0].length;
  }
  if (last < value.length) {
    segments.push({ text: value.slice(last), bold: false });
  }
  return segments;
}

function joinSegments(segments = []) {
  return segments.map((segment) => (segment.bold ? `**${segment.text}**` : segment.text)).join('');
}

function countBold(text = '') {
  return splitBold(text).filter((segment) => segment.bold).length;
}

function escapeRegExp(value = '') {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function displayAliases(term) {
  return [...new Set([term.name, ...(term.aliases || [])].filter(Boolean))]
    // Short aliases such as "r", "ml", and "go" create too much noise in a
    // resume. Keep the explicit tool names bold instead.
    .filter((alias) => String(alias).length >= 3)
    .sort((a, b) => String(b).length - String(a).length);
}

function termRegex(term) {
  const aliases = displayAliases(term).map(escapeRegExp);
  if (!aliases.length) return null;
  // A slash joins one phrase ("LLM/GenAI"); bolding half of it looks broken.
  return new RegExp(`(?<![A-Za-z0-9/])(${aliases.join('|')})(?![A-Za-z0-9/])`, 'i');
}

function boldFirstOutsideBold(text, regex) {
  const segments = splitBold(text);
  for (const segment of segments) {
    if (segment.bold) continue;
    const match = regex.exec(segment.text);
    if (!match) continue;
    segment.text = `${segment.text.slice(0, match.index)}**${match[0]}**${segment.text.slice(match.index + match[0].length)}`;
    return joinSegments(segments);
  }
  return text;
}

function rankedTerms(keywords = []) {
  const byName = new Map(TAXONOMY.map((term) => [term.name, term]));
  return keywords
    .filter((keyword) => keyword.matched && keyword.score !== false && Number(keyword.weight) > 0)
    .map((keyword) => ({ term: byName.get(keyword.name), weight: Number(keyword.weight) || 0 }))
    .filter(({ term }) => term && !term.short && term.name.length >= 3)
    .sort((a, b) => b.weight - a.weight)
    .map(({ term }) => term);
}

/**
 * Make room for the job's terms: when a text has more than `maxBold` spans
 * counting the job terms still to be bolded, unbold the spans that name none
 * of them, last first. Bold over half a line stops working as a highlight.
 */
function limitBold(text, terms, maxBold) {
  const segments = splitBold(text);
  const isJob = (segment) => terms.some(({ term }) => countTerm(segment.text, term));
  for (const segment of segments) if (segment.bold && segment.text.length > 48) segment.bold = false;
  const open = segments.filter((segment) => !segment.bold).map((segment) => segment.text).join(' ');
  const bold = segments.filter((segment) => segment.bold);
  const waiting = terms.filter(({ term }) => countTerm(open, term) && !bold.some((segment) => countTerm(segment.text, term))).length;
  let excess = bold.length + Math.min(waiting, maxBold - 1) - maxBold;
  for (const jobSpans of [false, true]) {
    for (let i = bold.length - 1; i >= 0 && excess > 0; i -= 1) {
      if (!bold[i].bold || isJob(bold[i]) !== jobSpans) continue;
      bold[i].bold = false;
      excess -= 1;
    }
  }
  return joinSegments(segments);
}

/**
 * Add bold around the highest-value JD terms that are already in a bullet.
 * Existing bold is preserved, and the pass stops at three bold spans so the
 * resume stays easy to scan instead of turning into a wall of emphasis.
 */
export function emphasizeBullets(bullets = [], keywords = [], maxBold = MAX_BOLD_PER_BULLET) {
  const terms = rankedTerms(keywords)
    .map((term) => ({ term, regex: termRegex(term) }))
    .filter(({ regex }) => Boolean(regex));
  return bullets.map((bullet) => {
    let value = limitBold(String(bullet || ''), terms, maxBold);
    let boldCount = countBold(value);
    if (boldCount >= maxBold) return value;

    const plain = splitBold(value).map((segment) => segment.text).join(' ');
    for (const { term, regex } of terms) {
      if (boldCount >= maxBold) break;
      if (!countTerm(plain, term)) continue;
      if (splitBold(value).some((segment) => segment.bold && countTerm(segment.text, term))) continue;
      const next = boldFirstOutsideBold(value, regex);
      if (next !== value) {
        value = next;
        boldCount += 1;
      }
    }
    return value;
  });
}

/**
 * Bold the job's most important terms in one block of text (the summary).
 * Required terms are bolded before preferred ones, then by weight. The
 * opening role phrase ("Machine Learning Engineer with …") is left plain so
 * the title reads as a title, not a keyword list.
 */
export function emphasizeSummaryText(summary = '', keywords = [], maxBold = 5) {
  const value = String(summary || '');
  if (!value) return value;
  const opening = value.match(/^[^.]{2,90}?\s+with\s+/i);
  const head = opening ? opening[0] : '';
  let body = value.slice(head.length);
  let boldCount = countBold(body);
  if (boldCount >= maxBold) return value;

  const byName = new Map(TAXONOMY.map((term) => [term.name, term]));
  const ordered = keywords
    .filter((keyword) => keyword.score !== false && byName.has(keyword.name))
    .sort((a, b) => Number(Boolean(b.required)) - Number(Boolean(a.required)) || (b.weight || 0) - (a.weight || 0))
    .map((keyword) => byName.get(keyword.name))
    .filter((term) => !term.short && term.name.length >= 3);
  // "Working knowledge of …" lists keywords added from the JD, not proven
  // strengths; never draw a recruiter's eye to them.
  const sentences = body.split(/(?<=[.!?])\s+(?=[A-Z*])/);
  const eligible = (sentence) => !/^(?:\*\*)?Working knowledge\b/i.test(sentence);
  for (const term of ordered) {
    if (boldCount >= maxBold) break;
    const regex = termRegex(term);
    if (!regex) continue;
    // Skip a term that is already bold somewhere in the summary.
    if (sentences.some((s) => splitBold(s).some((segment) => segment.bold && countTerm(segment.text, term)))) continue;
    const index = sentences.findIndex((s) => eligible(s)
      && countTerm(splitBold(s).filter((segment) => !segment.bold).map((segment) => segment.text).join(' '), term));
    if (index < 0) continue;
    const next = boldFirstOutsideBold(sentences[index], regex);
    if (next !== sentences[index]) {
      sentences[index] = next;
      boldCount += 1;
    }
  }
  return `${head}${sentences.join(' ')}`;
}

export function emphasizePlan(plan = {}, report = null) {
  const keywords = report?.keywords || [];
  if (!keywords.length || !Array.isArray(plan.experience)) return plan;
  return {
    ...plan,
    experience: plan.experience.map((role) => ({
      ...role,
      bullets: emphasizeBullets(role.bullets || [], keywords),
    })),
    projects: (plan.projects || []).map((project) => ({
      ...project,
      bullets: emphasizeBullets(project.bullets || [], keywords),
    })),
  };
}
