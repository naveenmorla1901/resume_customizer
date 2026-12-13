/**
 * Custom-instruction overrides. These are the candidate's explicit asks for a
 * single resume: a different years claim in the summary, a renamed employer,
 * or a changed employment date. Nothing in the job description can trigger
 * them; callers must pass only the custom-instructions text.
 */
import { normalizeText } from './util.js';

const MONTHS = {
  jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3,
  may: 4, jun: 5, june: 5, jul: 6, july: 6, aug: 7, august: 7,
  sep: 8, sept: 8, september: 8, oct: 9, october: 9, nov: 10, november: 10,
  dec: 11, december: 11,
};
const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WORD_NUMBERS = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
  nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14,
  fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, twentyone: 21, twentytwo: 22, twentythree: 23, twentyfour: 24,
  twentyfive: 25,
};
const DURATION_WORD_RE = '(?:\\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|a\\s+few|few|couple(?:\\s+of)?|several)';
const LEGAL_SUFFIX_RE = /\b(?:inc|llc|ltd|limited|corp|corporation|co|company|pvt|private|plc|gmbh)\b/gi;
// When the candidate names a sector or type instead of a specific employer
// ("any bank"), the exact name is delegated: pick a plain sector-appropriate
// placeholder rather than borrowing a real company's name.
const CATEGORY_COMPANIES = {
  banking: 'Northbridge National Bank',
  finance: 'Northbridge Financial',
  fintech: 'Northbridge Fintech',
  healthcare: 'Northbridge Health',
  insurance: 'Northbridge Insurance',
  retail: 'Northbridge Retail',
  technology: 'Northbridge Technologies',
  consulting: 'Northbridge Consulting',
};

function companyCategoryForText(text = '') {
  const value = normalizeText(text).toLowerCase();
  if (/\bbank(?:ing)?\b/.test(value)) return 'banking';
  if (/\b(?:fintech|financial(?:\s+services)?|finance)\b/.test(value)) return 'finance';
  if (/\bhealth\s?care\b/.test(value)) return 'healthcare';
  if (/\binsurance\b/.test(value)) return 'insurance';
  if (/\bretail\b/.test(value)) return 'retail';
  if (/\b(?:technology|tech|software)\b/.test(value)) return 'technology';
  if (/\bconsult(?:ing|ancy)\b/.test(value)) return 'consulting';
  return '';
}

/** "any bank" / "a banking company" asks for a sector, not a new company name. */
function isCompanyPlaceholder(value = '') {
  const text = normalizeText(value).toLowerCase().replace(/[.,;:]+$/, '');
  if (!text) return true;
  if (/\b(?:any|some|one of)\b/.test(text)) return true;
  const stripped = text.replace(/^(?:the|a|an)\s+/, '');
  if (/^(?:bank|banking|banking company|bank company|financial institution|finance company|financial services company|fintech company|healthcare company|health care company|insurance company|retail company|tech company|technology company|software company|consulting firm|consulting company)$/.test(stripped)) return true;
  return /\b(?:company|bank|firm|institution|employer)\s+in\s+(?:the\s+)?(?:banking|finance|financial|healthcare|health care|insurance|retail|tech|technology|consulting)\b/.test(text);
}

function escapeRegExp(value = '') {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasPhrase(text = '', phrase = '') {
  const value = normalizeText(phrase);
  if (value.length < 2) return false;
  return new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(value)}(?![A-Za-z0-9])`, 'i').test(String(text || ''));
}

function readNumber(token = '') {
  const raw = String(token || '').toLowerCase().replace(/[-\s]/g, '');
  if (/^\d{1,2}$/.test(raw)) return Number(raw);
  return WORD_NUMBERS[raw] || 0;
}

/** "7 months", "one year", "a few months" -> a number of months. */
function readDurationMonths(token = '', unit = '') {
  const raw = String(token || '').toLowerCase().replace(/\s+/g, ' ').trim();
  let value = readNumber(raw);
  if (!value && /^(?:a\s+)?few$|^several$/.test(raw)) value = 3;
  if (!value && /^(?:a\s+)?couple(?:\s+of)?$/.test(raw)) value = 2;
  if (!value) return 0;
  return /^years?$/.test(unit) ? value * 12 : value;
}

/**
 * A request to add time to a role, e.g. "add 7 months to THK" or "extend THK
 * by one year". Returns the month count; explicit dates are handled separately.
 */
function durationAmountForClause(clause = '') {
  const match = new RegExp(`\\b(?:add|extend|increase|stretch|pad|bump)\\b([^.\\n]{0,80}?)\\b(${DURATION_WORD_RE})\\s*(months?|years?)\\b`, 'i').exec(String(clause || ''));
  if (!match) return 0;
  // "extend the experience to 7 years" names a target total, not 84 extra
  // months. The years-padding pass handles that case.
  if (/\b(?:to|until|till|toward(?:s)?|reach(?:ing)?)\s*$/i.test(match[1])) return 0;
  return readDurationMonths(match[2], match[3]);
}

/**
 * The highest years claim the candidate asked for: "7+ years", "seven plus
 * years", "more than five years" (6+), "7-8 years", "at least six years".
 */
export function parseYearsClaim(text = '') {
  const source = String(text || '').toLowerCase();
  let best = 0;
  const consider = (token, extra = 0) => {
    const value = readNumber(token) + extra;
    if (value >= 1 && value <= 25) best = Math.max(best, value);
  };
  const negative = (index) => /\b(?:less than|under|below|fewer than|no more than)\s*$/.test(source.slice(Math.max(0, index - 20), index));

  for (const match of source.matchAll(/\b(?:more than|over|above|greater than|exceeding)\s+(\d{1,2}|[a-z-]+)\s*(?:\+|plus)?\s*(?:years?|yrs?)\b/g)) {
    consider(match[1], 1);
  }
  for (const match of source.matchAll(/\b(?:at least|minimum(?: of)?|min\.?|no less than)\s+(\d{1,2}|[a-z-]+)\s*(?:\+|plus)?\s*(?:years?|yrs?)\b/g)) {
    consider(match[1]);
  }
  for (const match of source.matchAll(/\b(\d{1,2}|[a-z-]+)\s*(?:\+|plus)(?=[^.\n]{0,40}?(?:years?|yrs?)\b)/g)) {
    if (!negative(match.index)) consider(match[1]);
  }
  for (const match of source.matchAll(/\b(\d{1,2}|[a-z-]+)\s*(?:\+|plus)?\s*(?:-|to|or)\s*(\d{1,2}|[a-z-]+)\s*(?:\+|plus)?\s*(?:years?|yrs?)\b/g)) {
    if (!negative(match.index)) {
      consider(match[1]);
      consider(match[2]);
    }
  }
  for (const match of source.matchAll(/\b(\d{1,2}|[a-z-]+)\s*(?:years?|yrs?)\b/g)) {
    if (!negative(match.index)) consider(match[1]);
  }
  return best ? `${best}+` : '';
}

/** Split instructions into the clause that names one employer or date change. */
function instructionClauses(text = '') {
  return String(text || '')
    .split(/\n+|\s+(?:and\s+also|and\s+then|also|then)\s+|\s+and\s+(?=(?:change|rename|replace|update|switch|extend|start|end|move|set|make|use|put|shift|remove|add)\b)|;\s+|(?<=[.!?])\s+|,\s+(?=(?:and\s+)?(?:change|rename|replace|update|switch|extend|start|end|move|set|make|use|put|shift|please|remove|add)\b)/i)
    .map((clause) => clause.trim())
    .filter(Boolean);
}

/**
 * Glue a role-first clause back to its instruction: "For THK, use August 2023
 * to June 2025" splits at the comma into "For THK" and the date half. Without
 * this, the date half has no role and the edit is silently dropped.
 */
function instructionClausesWithContinuations(text = '', master = {}) {
  const clauses = [];
  for (const clause of instructionClauses(text)) {
    const continuation = !roleForClause(clause, master)
      && (hasDateLanguage(clause) || /\b(?:company|employer)\b/i.test(clause));
    if (continuation && clauses.length) clauses[clauses.length - 1] += ` ${clause}`;
    else clauses.push(clause);
  }
  return clauses;
}

function stripLegalSuffix(company = '') {
  return normalizeText(company)
    .replace(/[.,]/g, ' ')
    .replace(LEGAL_SUFFIX_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function roleAliasScores(role = {}) {
  const scores = new Map();
  const add = (alias, score) => {
    const value = normalizeText(alias).replace(/\s+/g, ' ').trim();
    if (value.length < 3) return;
    scores.set(value.toLowerCase(), Math.max(scores.get(value.toLowerCase()) || 0, score));
  };
  const company = normalizeText(role.company || '');
  const title = normalizeText(role.title || '');
  if (company) {
    add(company, 100);
    const base = stripLegalSuffix(company);
    if (base) {
      add(base, 92);
      const words = base.split(' ').filter(Boolean);
      if (words.length >= 2) add(words.slice(0, 2).join(' '), 82);
      if (words.length >= 3) add(words.slice(0, 3).join(' '), 86);
      if (words[0].length >= 3) add(words[0], 70);
    }
  }
  if (title) {
    add(title, 52);
    add(title.split(',')[0], 46);
    title.split(/\s*\/\s*/).forEach((part) => add(part, 40));
  }
  return scores;
}

function roleMentionScore(text = '', role = {}) {
  let best = 0;
  for (const [alias, score] of roleAliasScores(role)) {
    if (hasPhrase(text, alias)) best = Math.max(best, score);
  }
  return best;
}

function roleMentionedIn(text = '', role = {}) {
  return roleMentionScore(text, role) > 0;
}

function roleForClause(clause = '', master = {}) {
  const roles = master.experience || [];
  const lower = clause.toLowerCase();
  if (/\b(?:recent|latest|most recent|current|first|last)\s+(?:role|position|job|employer|company|experience|title|one)\b/.test(lower)) return roles[0] || null;
  const ordinals = [
    [/\b(?:second|2nd)\s+(?:role|position|job|employer|company)\b/, 1],
    [/\b(?:third|3rd)\s+(?:role|position|job|employer|company)\b/, 2],
    [/\b(?:fourth|4th)\s+(?:role|position|job|employer|company)\b/, 3],
  ];
  for (const [re, index] of ordinals) {
    if (re.test(lower)) return roles[index] || null;
  }
  const scored = roles
    .map((role) => ({ role, score: roleMentionScore(clause, role) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score);
  if (!scored.length) return null;
  if (scored.length > 1 && scored[1].score >= scored[0].score - 6) return null;
  return scored[0].role;
}

function looksLikeDate(value = '') {
  const text = normalizeText(value);
  return /^(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+)?\d{4}$/i.test(text)
    || /^(?:0?[1-9]|1[0-2])[/-]\d{4}$/.test(text)
    || /^present$|^current(?:ly)?$|^now$/i.test(text);
}

/** The company name after "to", "into", "as", etc., not the rest of the line. */
function cleanCompanyValue(value = '') {
  let text = String(value || '').trim();
  const quoted = text.match(/^["“']([^"”']{2,80})["”']/);
  if (quoted) return normalizeText(quoted[1]);
  text = text
    .replace(/^(?:the\s+)?(?:company\s+)?(?:name\s+)?(?:is\s+)?(?:now\s+)?/i, '')
    .split(/\s*(?:[.;!?]|,\s*(?:and|but|also|then|plus)\b|\band\s+(?:change|rename|replace|update|switch|extend|start|end|move|set|make|use|put|shift|remove|add)\b|\bfor the\b|\bin the\b|\bso that\b|\bso\b|\bwhich\b|\bwhile\b|\bstart(?:ing)?\b|\bend(?:ing)?\b|\bdates?\b|\brole\b|\bposition\b|\btitle\b)/i)[0]
    .replace(/[\s,;:.]+$/, '')
    .trim();
  if (!text || looksLikeDate(text)) return '';
  if (new RegExp(`^(?:${DURATION_WORD_RE})\\s+(?:months?|years?)$`, 'i').test(text)) return '';
  const words = text.split(/\s+/).slice(0, 9);
  text = words.join(' ').replace(/[\s,;:.]+$/, '').replace(/\s+\band\b\s*$/i, '');
  return text.length >= 2 && text.length <= 80 ? text : '';
}

/** A new employer name explicitly named next to this role's old name. */
function companyChangeForClause(clause = '', role = {}) {
  const company = normalizeText(role.company || '');
  if (!company) return '';
  // A title-only request ("change THK title to ...") is not a company rename.
  if (/\b(?:job\s+title|title|position)\b/i.test(clause) && !/\b(?:company|employer)\b/i.test(clause)) return '';
  // "extend THK by 7 months" adds time; it does not rename THK to "7 months".
  if (durationAmountForClause(clause) && !/\b(?:company|employer)\b/i.test(clause)) return '';
  const aliases = [...roleAliasScores(role).entries()]
    .filter(([alias, score]) => score >= 60 && alias.length >= 3)
    .sort((a, b) => b[0].length - a[0].length)
    .map(([alias]) => escapeRegExp(alias));
  if (!aliases.length) return '';
  const old = `(?:${aliases.join('|')})`;
  const connector = '(?:to|into|as|with|by|→|->|becomes|is\\s+now|has\\s+become|now\\s+known\\s+as|changed\\s+to|replaced\\s+(?:with|by))';
  const companyWord = '\\b(?:company|employer)\\b';
  const companyWordRe = /\b(?:company|employer)\b/i;
  const patterns = [
    new RegExp(`\\b(?:change|replace|rename|update|switch|correct|make)\\b[^.\\n]{0,80}?\\b(?:recent|latest|current|most\\s+recent)\\s+(?:company|employer)\\b[^.\\n]{0,60}?\\b${connector}\\s+(.+)`, 'i'),
    new RegExp(`\\b(?:change|replace|rename|update|switch|correct|make)\\b[^.\\n]{0,80}?${companyWord}[^.\\n]{0,50}?${old}\\b[^.\\n]{0,30}?\\b${connector}\\s+(.+)`, 'i'),
    new RegExp(`${companyWord}\\s+(?:name\\s+)?(?:from\\s+)?${old}\\b[^.\\n]{0,20}?\\b${connector}\\s+(.+)`, 'i'),
    new RegExp(`\\b(?:change|replace|rename|update|switch|correct)\\s+${old}\\s+${connector}\\s+(.+)`, 'i'),
    new RegExp(`\\b${old}\\b[^.\\n]{0,30}?\\b${connector}\\s+(.+)`, 'i'),
  ];
  const dateWords = /\b(?:start|end|dates?|month|year|role|position|title)\b/i;
  for (const pattern of patterns) {
    const match = pattern.exec(clause);
    if (!match) continue;
    // "change THK start date from Jan 2024 to Aug 2023" and "set THK dates to
    // Aug 2023 - Jun 2025" are date changes, not company renames.
    const before = clause.slice(0, match.index);
    const captured = String(match[1] || '');
    const prefix = match[0].slice(0, match[0].length - captured.length);
    if ((dateWords.test(before) || dateWords.test(prefix)) && !companyWordRe.test(clause)) continue;
    const value = cleanCompanyValue(match[1]);
    if (!value) continue;
    // A captured date or date range is never the new employer.
    if (looksLikeDate(value) || normalizeDateRange(value, role.dates || '')) continue;
    // "change the recent company ... to any of the banking company" delegates
    // the exact name; pick a plain sector-appropriate placeholder.
    if (isCompanyPlaceholder(value)) {
      const sector = companyCategoryForText(`${value} ${clause}`);
      if (CATEGORY_COMPANIES[sector]) return CATEGORY_COMPANIES[sector];
      continue;
    }
    if (value.toLowerCase() !== company.toLowerCase()) return value;
  }
  return '';
}

function cleanTitleValue(value = '') {
  let text = String(value || '').trim();
  text = text
    .replace(/^["“']+|["”']+$/g, '')
    .replace(/^(?:to|as|is|be)\s+/i, '')
    .split(/\s*(?:[.;!?]|,\s*(?:and|but|also|then)\b|\band\s+(?:remove|drop|delete|change|rename|update|replace|keep|use|make)\b|\bso\s+that\b|\bso\b|\bwhich\b|\bwhile\b)/i)[0]
    .replace(/[\s,;:.]+$/, '')
    .trim();
  if (!text || text.length < 2 || text.length > 80) return '';
  return text;
}

function titleSeparator(title = '') {
  if (/\s*\/\s*/.test(title)) return ' / ';
  if (/\s*\|\s*/.test(title)) return ' | ';
  if (/\s*[–—]\s*/.test(title)) return ' – ';
  return ', ';
}

/** The words after a removal verb: "remove business intelligence from ..." */
function titleRemovalPhrase(clause = '') {
  const patterns = [
    /\b(?:remove|drop|delete|strip)\b\s+(?:the\s+)?(?:word\s+|words\s+|phrase\s+|part\s+)?["“']?(.+?)["”']?\s+\b(?:from|in|out\s+of|off)\b/i,
    /\btake\s+(.+?)\s+out\s+of\b/i,
    /\b(?:remove|drop|delete|strip)\b\s+(?:the\s+)?(?:word\s+|words\s+|phrase\s+|part\s+)?["“']?(.+?)["”']?\s*$/i,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(String(clause || ''));
    if (!match) continue;
    const value = normalizeText(match[1])
      .replace(/^(?:the\s+)?/, '')
      .replace(/\s+(?:part|word|words|phrase)$/i, '')
      .replace(/[\s,;:.]+$/, '')
      .trim();
    if (value) return value;
  }
  return '';
}

/**
 * A title edit: "remove business intelligence from the recent title",
 * "change the title to Data Scientist". Titles are otherwise left alone.
 */
function titleChangeForClause(clause = '', role = {}) {
  const current = normalizeText(role.title || '');
  if (!current) return '';
  const titleContext = /\b(?:title|job\s+title|position\s+title)\b/i.test(clause);

  // Explicit new title: "change the title to Data Scientist".
  if (titleContext) {
    const toMatch = /\b(?:job\s+)?title\b[^.\n]{0,50}?\b(?:to|as|should\s+be|should\s+read|reads?|becomes?|is)\b\s*["“']?([^"”'.\n]{2,80})/i.exec(clause);
    if (toMatch) {
      const value = cleanTitleValue(toMatch[1]);
      if (value && value.toLowerCase() !== current.toLowerCase()) return value;
    }
    const colon = /\b(?:job\s+)?title\s*[:=-]\s*["“']?([^"”'.\n]{2,80})/i.exec(clause);
    if (colon) {
      const value = cleanTitleValue(colon[1]);
      if (value && value.toLowerCase() !== current.toLowerCase()) return value;
    }
  }

  // "change Data Scientist, Business Intelligence to Data Scientist".
  const fromTo = /\b(?:change|rename|update|replace|shorten)\b\s+["“']?([^"”'.\n]{2,80}?)["”']?\s+\bto\b\s+["“']?([^"”'.\n]{2,80})/i.exec(clause);
  if (fromTo) {
    const from = normalizeText(fromTo[1]);
    const value = cleanTitleValue(fromTo[2]);
    if (value && current.toLowerCase().includes(from.toLowerCase()) && value.toLowerCase() !== current.toLowerCase()) return value;
  }

  if (!/\b(?:remove|drop|delete|strip|take\b|without)\b/i.test(clause)) return '';
  const phrase = titleRemovalPhrase(clause);
  if (!phrase) return '';
  const targets = phrase.split(/\s+and\s+/i).map((item) => item.trim()).filter(Boolean);
  let next = current;
  for (const target of targets) {
    const segments = next.split(/\s*(?:,|\/|\||–|—|-)\s*/).filter(Boolean);
    const targetLower = target.toLowerCase();
    const matchedIndex = segments.findIndex((segment) => {
      if (hasPhrase(segment, target) || hasPhrase(target, segment)) return true;
      const initials = segment.split(/\s+/).map((word) => word[0]).join('');
      return targetLower.length >= 2 && targetLower === initials.toLowerCase();
    });
    // "remove the data scientist role" may mean the job itself, not its
    // title. Only remove the role-name segment when the ask says "title".
    if (matchedIndex === 0 && !titleContext) continue;
    if (matchedIndex >= 0 && segments.length > 1) {
      next = segments.filter((_, index) => index !== matchedIndex).join(titleSeparator(next));
      continue;
    }
    if (hasPhrase(next, target)) {
      next = next.replace(new RegExp(`\\s*(?:,|/|\\||-|–|—)?\\s*${escapeRegExp(target)}\\s*(?:,|/|\\||-|–|—)?`, 'i'), ' ');
    } else if (/^bi$/i.test(target) && hasPhrase(next, 'Business Intelligence')) {
      next = next.replace(/\s*(?:,|\/|\||-|–|—)?\s*Business Intelligence\s*(?:,|\/|\||-|–|—)?/i, ' ');
    }
  }
  next = next.replace(/\s+/g, ' ').replace(/[\s,;:/|–—-]+$/, '').trim();
  return next && next.toLowerCase() !== current.toLowerCase() ? next : '';
}

function titleMentions(title = '', phrase = '') {
  const value = normalizeText(phrase);
  if (!value) return false;
  if (hasPhrase(title, value)) return true;
  const initials = normalizeText(title).split(/\s+/).map((word) => word[0]).join('');
  return value.length >= 2 && value.toLowerCase() === initials.toLowerCase();
}

/**
 * Pick the role a title edit belongs to. "Business Intelligence" appears in
 * only one master title, so that is a stronger signal than a repeated
 * "Data Scientist" alias.
 */
function roleForTitleClause(clause = '', master = {}) {
  const roles = master.experience || [];
  const direct = roleForClause(clause, master);
  if (direct) return direct;
  const titleContext = /\b(?:title|job\s+title|position\s+title)\b/i.test(clause);
  const changeVerb = /\b(?:change|rename|update|replace|shorten)\b/i.test(clause);
  const removalVerb = /\b(?:remove|drop|delete|strip|take\b|without)\b/i.test(clause);
  if (!titleContext && !changeVerb && !removalVerb) return null;
  const phrase = titleRemovalPhrase(clause);
  if (phrase) {
    const matches = roles.filter((role) => titleMentions(role.title, phrase));
    if (matches.length === 1) return matches[0];
  }
  const fromTo = /\b(?:change|rename|update|replace|shorten)\b\s+["“']?([^"”'.\n]{2,80}?)["”']?\s+\bto\b/i.exec(clause);
  if (fromTo) {
    const from = normalizeText(fromTo[1]).toLowerCase();
    const matches = roles.filter((role) => normalizeText(role.title).toLowerCase().includes(from));
    if (matches.length === 1) return matches[0];
  }
  // "my title" / "the title" with no other role usually means the latest role.
  return titleContext ? roles[0] || null : null;
}

function dateCueForClause(clause = '') {
  return /\b(?:start(?:ing|s|ed)?|begin(?:ning|s)?|began|end(?:ing|s|ed)?|until|till|through|thru|dates?|from|since|extend(?:ing|ed|s)?|move(?:d|s)?|change(?:d|s)?|update(?:d|s)?|replace(?:d|s)?|instead of|back|earlier|further|present|current(?:ly)?|now)\b/i.test(clause);
}

function hasDateLanguage(clause = '') {
  // "Data Analyst: January 2016 - February 2019" names a complete range with
  // no verb; two explicit dates next to a role are enough.
  if (findDates(clause).length >= 2) return true;
  if (!dateCueForClause(clause)) return false;
  if (findDates(clause).length > 0) return true;
  // "end it Present" carries a date but no month/year token.
  return /\b(?:end(?:ing|s|ed)?|until|through|till|to)\b[^.\n]{0,20}\b(?:present|current(?:ly)?|now)\b/i.test(clause);
}

function datePartValue(part = '') {
  const value = normalizeText(part);
  if (/^(?:present|current(?:ly)?|now)$/i.test(value)) return Infinity;
  const monthMatch = /^(?:[A-Za-z]+\.?\s+)?(\d{4})$/.exec(value);
  if (monthMatch) {
    const monthWord = value.split(/\s+/)[0].toLowerCase().replace(/\.$/, '');
    const month = MONTHS[monthWord] ?? 0;
    return Number(monthMatch[1]) * 12 + month;
  }
  const numeric = /^(0?[1-9]|1[0-2])[/-](\d{4})$/.exec(value);
  if (numeric) return Number(numeric[2]) * 12 + Number(numeric[1]) - 1;
  return NaN;
}

function splitRange(value = '') {
  const text = String(value || '').trim();
  const spaced = text.match(/^(.*?)\s+(?:–|—|-|\bto\b|\buntil\b|\btill\b)\s+(.*)$/i);
  if (spaced) return [spaced[1].trim(), spaced[2].trim()];
  const dashed = text.match(/^(.*?)\s*(?:–|—)\s*(.*?)$/);
  if (dashed) return [dashed[1].trim(), dashed[2].trim()];
  return [text];
}

function formatDatePart(part = '') {
  const value = normalizeText(part).replace(/\.$/, '');
  if (/^(?:present|current(?:ly)?|now)$/i.test(value)) return 'Present';
  const monthMatch = /^(?:([A-Za-z]+)\.?\s+)?(\d{4})$/.exec(value);
  if (monthMatch) {
    const month = MONTHS[monthMatch[1] ? monthMatch[1].toLowerCase() : 'jan'];
    if (month === undefined) return '';
    return monthMatch[1] ? `${MONTH_LABELS[month]} ${monthMatch[2]}` : monthMatch[2];
  }
  const numeric = /^(0?[1-9]|1[0-2])[/-](\d{4})$/.exec(value);
  if (numeric) return `${MONTH_LABELS[Number(numeric[1]) - 1]} ${numeric[2]}`;
  const reverse = /^(\d{4})[/-](0?[1-9]|1[0-2])$/.exec(value);
  if (reverse) return `${MONTH_LABELS[Number(reverse[2]) - 1]} ${reverse[1]}`;
  return '';
}

/** "Aug 2023 – Jun 2025", "Aug 2023 – Present", or '' when unusable. */
export function normalizeDateRange(value = '', currentDates = '') {
  const parts = splitRange(value);
  if (parts.length !== 2) return '';
  const start = formatDatePart(parts[0]);
  const end = formatDatePart(parts[1]);
  if (!start || !end) return '';
  if (end !== 'Present' && datePartValue(start) >= datePartValue(end)) return '';
  const separator = /–|—/.test(String(currentDates || '')) ? ' – ' : ' - ';
  return `${start}${separator}${end}`;
}

function splitCurrentRange(dates = '') {
  const text = String(dates || '').trim();
  const match = text.match(/^(.*?)\s*(?:–|—|-|\bto\b|\buntil\b)\s*(.*)$/i);
  if (!match) return { start: text, end: '', separator: /–|—/.test(text) ? ' – ' : ' - ' };
  return {
    start: match[1].trim(),
    end: match[2].trim(),
    separator: text.includes('—') ? ' — ' : text.includes('–') ? ' – ' : ' - ',
  };
}

function findDates(text = '') {
  const source = String(text || '');
  const found = [];
  const occupied = [];
  const add = (match, month, year) => {
    const start = match.index;
    const end = start + match[0].length;
    if (occupied.some(([a, b]) => start < b && end > a)) return;
    occupied.push([start, end]);
    found.push({
      index: start,
      raw: match[0],
      month,
      year: Number(year),
      value: Number(year) * 12 + month,
      label: `${MONTH_LABELS[month]} ${year}`,
    });
  };
  const monthRe = /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(?:(\d{1,2})(?:st|nd|rd|th)?,?\s+)?(\d{4})\b/gi;
  let match;
  while ((match = monthRe.exec(source))) {
    add(match, MONTHS[match[1].toLowerCase()] ?? 0, match[3]);
  }
  const numericRe = /\b(0?[1-9]|1[0-2])[/-](\d{4})\b/g;
  while ((match = numericRe.exec(source))) add(match, Number(match[1]) - 1, match[2]);
  const reverseRe = /\b(\d{4})[/-](0?[1-9]|1[0-2])\b/g;
  while ((match = reverseRe.exec(source))) add(match, Number(match[2]) - 1, match[1]);
  if (dateCueForClause(source)) {
    const yearRe = /(?<![/-])\b((?:19|20)\d{2})\b(?!\s*[-–])/g;
    while ((match = yearRe.exec(source))) {
      const start = match.index;
      const end = start + match[0].length;
      if (occupied.some(([a, b]) => start < b && end > a)) continue;
      occupied.push([start, end]);
      found.push({
        index: start,
        raw: match[0],
        month: 0,
        year: Number(match[1]),
        value: Number(match[1]) * 12,
        label: match[1],
      });
    }
  }
  return found.sort((a, b) => a.index - b.index);
}

const START_CUES = [
  /\bstart(?:ing|s|ed)?\b/gi,
  /\bbegin(?:ning|s)?\b/gi,
  /\bbegan\b/gi,
  /\bfrom\b/gi,
  /\bsince\b/gi,
  /\bback\b/gi,
  /\bearlier\b/gi,
  /\bfurther\b/gi,
];
const END_CUES = [
  /\bend(?:ing|s|ed)?\b/gi,
  /\buntil\b/gi,
  /\btill\b/gi,
  /\bthrough\b/gi,
  /\bthru\b/gi,
  /\bto\b/gi,
  /\bpresent\b/gi,
  /\bcurrent(?:ly)?\b/gi,
  /\bnow\b/gi,
];

function nearestDateCue(text = '', index = 0) {
  const before = String(text).slice(Math.max(0, index - 80), index);
  let best = { type: '', distance: Infinity };
  const scan = (patterns, type) => {
    for (const pattern of patterns) {
      pattern.lastIndex = 0;
      let match;
      let last = null;
      while ((match = pattern.exec(before))) last = match;
      if (!last) continue;
      const distance = before.length - last.index;
      if (distance < best.distance) best = { type, distance };
    }
  };
  scan(START_CUES, 'start');
  scan(END_CUES, 'end');
  return best.type;
}

function datesForClause(clause = '', role = {}) {
  const found = findDates(clause);
  const current = splitCurrentRange(role.dates || '');
  // "end Present", "until now": findDates only returns month/year tokens.
  const wantsPresentEnd = /\b(?:end(?:ing|s|ed)?|until|through|till|to)\b[^.\n]{0,20}\b(?:present|current(?:ly)?|now)\b/i.test(clause);
  if (!found.length && !wantsPresentEnd) return '';
  const currentStart = datePartValue(current.start);
  const currentEnd = datePartValue(current.end);
  const startMatch = (token) => Number.isFinite(currentStart) && token.month === (currentStart % 12) && token.year === Math.floor(currentStart / 12);
  const endMatch = (token) => Number.isFinite(currentEnd) && currentEnd !== Infinity && token.month === (currentEnd % 12) && token.year === Math.floor(currentEnd / 12);
  const oldBoundary = found.find((token) => startMatch(token) || endMatch(token));
  const news = found.filter((token) => token !== oldBoundary);
  if (!news.length && !wantsPresentEnd) return '';
  let newStart = current.start;
  let newEnd = wantsPresentEnd ? 'Present' : current.end;
  const cued = found.some((token) => nearestDateCue(clause, token.index));
  const explicitRange = found.length >= 2 && found.slice(1).some((token, index) => {
    const between = clause.slice(found[index].index + found[index].raw.length, token.index);
    return /[-–—]/.test(between);
  });
  const presentNews = wantsPresentEnd && !explicitRange
    ? found.filter((token) => {
      if (!startMatch(token) && !endMatch(token)) return true;
      // "dates to June 2025 - Present" is a complete range even when
      // June 2025 is also the old end boundary.
      return /\bdates?\s+(?:to|as|:)\s*$/i.test(clause.slice(0, token.index));
    })
    : [];
  if (presentNews.length) {
    const sorted = [...presentNews].sort((a, b) => a.value - b.value);
    newStart = sorted[0].label;
    newEnd = 'Present';
  } else if (explicitRange || (!cued && found.length >= 2)) {
    // "THK dates: August 2023 - June 2025" is a complete new range.
    const sorted = [...found].sort((a, b) => a.value - b.value);
    newStart = sorted[0].label;
    newEnd = wantsPresentEnd ? 'Present' : sorted[sorted.length - 1].label;
  } else if (news.length > 1 && !news.some((token) => nearestDateCue(clause, token.index))) {
    news.sort((a, b) => a.value - b.value);
    newStart = news[0].label;
    newEnd = news[news.length - 1].label;
  } else {
    for (const token of news) {
      let type = nearestDateCue(clause, token.index);
      if (!type && oldBoundary) {
        type = startMatch(oldBoundary) ? 'start' : 'end';
      }
      if (!type) {
        if (token.value <= currentStart) type = 'start';
        else if (token.value >= currentEnd) type = 'end';
        else type = token.value - currentStart < currentEnd - token.value ? 'start' : 'end';
      }
      // "extend it back to 2016" and "dates to 2020" on a role that starts in
      // 2024 both mean the start moves earlier, not the end.
      if (type === 'end' && Number.isFinite(currentStart) && token.value < currentStart) {
        type = 'start';
      }
      if (type === 'start' && Number.isFinite(currentEnd) && currentEnd !== Infinity && token.value > currentEnd
        && /\b(?:extend|until|through|to|end|current|present)\b/i.test(clause)) {
        type = 'end';
      }
      if (type === 'start') newStart = token.label;
      else newEnd = token.label;
    }
  }
  const startValue = datePartValue(newStart);
  const endValue = datePartValue(newEnd);
  if (!Number.isFinite(startValue) || (!Number.isFinite(endValue) && endValue !== Infinity)) return '';
  if (endValue !== Infinity && startValue >= endValue) return '';
  const changed = newStart !== current.start || newEnd !== current.end;
  if (!changed) return '';
  return `${newStart}${current.separator}${newEnd}`;
}

/**
 * The candidate can delegate the month count ("add a few months so the resume
 * shows 7+ years in total"). That is a date edit, not just a summary claim.
 */
function wantsTenurePadding(instructions = '', years = '') {
  return instructionClauses(instructions).some((clause) => {
    if (!/\b(?:add|extend|stretch|pad|increase|bump|make)\b/i.test(clause)) return false;
    const hasAmount = /\b(?:months?|years?)\b/i.test(clause);
    const hasContext = /\b(?:experience|resume|total|overall|career|work\s+history)\b/i.test(clause);
    // "add the remaining experience to the Data Analyst role" delegates the
    // amount to the years claim even without the word "months" or "years".
    const addsRemainder = /\bremaining\b/i.test(clause) && /\b(?:experience|time|months?|years?)\b/i.test(clause);
    // With a years target, "add months as needed" can be in its own clause.
    return (hasAmount && (hasContext || Boolean(years))) || addsRemainder;
  });
}

function roleDateValueRange(dates = '', nowValue = 0) {
  const { start, end } = splitCurrentRange(dates);
  const startValue = datePartValue(start);
  const endValue = /^(?:present|current(?:ly)?|now)$/i.test(end) ? nowValue : datePartValue(end);
  if (!Number.isFinite(startValue) || !Number.isFinite(endValue) || endValue < startValue) return null;
  return { start: startValue, end: endValue };
}

/** Months covered by the listed roles, with overlapping ranges counted once. */
function tenureReport(master = {}, overrides = [], nowValue = 0) {
  const intervals = [];
  for (const role of master.experience || []) {
    const override = overrides.find((item) => item.id === role.id);
    const range = roleDateValueRange(override?.dates || role.dates || '', nowValue);
    if (range) intervals.push({ role, ...range });
  }
  intervals.sort((a, b) => a.start - b.start || b.end - a.end);
  let total = 0;
  let cursor = null;
  for (const interval of intervals) {
    if (cursor === null || interval.start > cursor) {
      total += interval.end - interval.start + 1;
      cursor = interval.end;
    } else if (interval.end > cursor) {
      total += interval.end - cursor;
      cursor = interval.end;
    }
  }
  return { total, earliest: intervals[0] || null };
}

function monthLabel(value = 0) {
  const year = Math.floor(value / 12);
  const month = ((value % 12) + 12) % 12;
  return `${MONTH_LABELS[month]} ${year}`;
}

/** Move a role's start backwards by a number of months, keeping its end. */
function extendRoleStart(role = {}, months = 0) {
  if (!role?.dates || !Number.isFinite(months) || months <= 0) return null;
  const current = splitCurrentRange(role.dates || '');
  const startValue = datePartValue(current.start);
  const endValue = datePartValue(current.end);
  const newStart = startValue - months;
  if (!Number.isFinite(startValue) || !Number.isFinite(newStart)) return null;
  if (endValue !== Infinity && newStart >= endValue) return null;
  return {
    id: role.id,
    dates: `${monthLabel(newStart)}${current.separator}${current.end}`,
    previousStart: current.start,
    newStart: monthLabel(newStart),
    months,
    title: role.title || role.company || role.id,
  };
}

/**
 * Extend the oldest role backwards until the listed roles add up to the
 * requested years. Only runs when the instructions explicitly ask to add
 * months/years; a bare "7+ years" summary claim never changes dates.
 */
function padTenure(roles = [], master = {}, years = '', instructions = '', now = new Date()) {
  if (!years || !wantsTenurePadding(instructions, years)) return null;
  const target = Number.parseInt(years, 10) * 12;
  if (!Number.isFinite(target) || target <= 0) return null;
  const nowValue = now.getFullYear() * 12 + now.getMonth();
  const report = tenureReport(master, roles, nowValue);
  if (!report.earliest || report.total >= target) return null;
  const role = report.earliest.role;
  const override = roles.find((item) => item.id === role.id);
  // An explicit start date in the instructions is a hard boundary; do not
  // overrule it with an automatic extension. A duration edit is flexible: the
  // years target may need more months than the amount named.
  if (override?.dates && !override.flexible) return null;
  const effective = override?.dates ? { ...role, dates: override.dates } : role;
  const need = target - report.total;
  const extended = extendRoleStart(effective, need);
  if (!extended) return null;
  return { ...extended, id: role.id, title: role.title || role.company || role.id };
}

/** All explicit role edits in the custom instructions. */
export function parseInstructionFacts(text = '', master = {}, options = {}) {
  const instructions = String(text || '').trim();
  if (!instructions) return { years: '', roles: [] };
  // A clause split at "and" or a comma can carry only the second half of a
  // date change ("... and end Present", "For THK, use August 2023").
  const clauses = instructionClausesWithContinuations(instructions, master);
  const years = parseYearsClaim(instructions);
  const now = options.now instanceof Date ? options.now : new Date();
  const nowValue = now.getFullYear() * 12 + now.getMonth();
  const roles = [];
  const notes = [];
  for (const clause of clauses) {
    const role = roleForTitleClause(clause, master);
    if (!role) continue;
    const entry = roles.find((item) => item.id === role.id) || { id: role.id };
    if (!entry.company) {
      const company = companyChangeForClause(clause, role);
      if (company) entry.company = company;
    }
    if (!entry.title) {
      const title = titleChangeForClause(clause, role);
      if (title) entry.title = title;
    }
    if (!entry.dates && hasDateLanguage(clause)) {
      const dates = datesForClause(clause, role);
      if (dates) entry.dates = dates;
    }
    if (!entry.dates) {
      // "add 7 months to THK" / "extend THK by one year": move that role's
      // start back so the role itself gets longer. Explicit dates above win.
      const months = durationAmountForClause(clause);
      if (months) {
        const extended = extendRoleStart(role, months);
        if (extended) {
          entry.dates = extended.dates;
          entry.flexible = true;
        }
      }
    }
    if (entry.company || entry.dates || entry.title) {
      if (!roles.includes(entry)) roles.push(entry);
    }
  }
  // "Add 7 months to my total experience" names no role: lengthen the oldest
  // role, the same one the automatic years padding uses.
  if (!roles.some((entry) => entry.flexible)) {
    for (const clause of clauses) {
      if (roleForClause(clause, master)) continue;
      const months = durationAmountForClause(clause);
      if (!months) continue;
      if (!/\b(?:experience|resume|total|overall|career|work\s+history)\b/i.test(clause)) continue;
      const report = tenureReport(master, roles, nowValue);
      const role = report.earliest?.role;
      if (!role) continue;
      const override = roles.find((item) => item.id === role.id);
      if (override?.dates && !override.flexible) continue;
      const effective = override?.dates ? { ...role, dates: override.dates } : role;
      const extended = extendRoleStart(effective, months);
      if (!extended) continue;
      if (override) {
        override.dates = extended.dates;
        override.flexible = true;
      } else {
        roles.push({ id: role.id, dates: extended.dates, flexible: true });
      }
      break;
    }
  }
  const padded = padTenure(roles, master, years, instructions, now);
  if (padded) {
    const entry = roles.find((item) => item.id === padded.id);
    if (entry) entry.dates = padded.dates;
    else roles.push({ id: padded.id, dates: padded.dates });
    notes.push(`Custom instructions: extended ${padded.title} start from ${padded.previousStart} to ${padded.newStart} so the listed roles total ${years} years.`);
  }
  return { years, roles, ...(notes.length ? { notes } : {}) };
}

/** True when the custom instructions explicitly allow this kind of edit. */
export function instructionChangeAllowed(text = '', role = {}, kind = '', value = '', master = {}) {
  const resolver = kind === 'title' ? roleForTitleClause : roleForClause;
  const clauses = instructionClausesWithContinuations(text, master).filter((clause) => (
    master?.experience?.length
      ? resolver(clause, master)?.id === role.id
      : roleMentionedIn(clause, role)
  ));
  if (!clauses.length) return false;
  if (kind === 'company') {
    const target = normalizeText(value);
    if (!target || looksLikeDate(target)) return false;
    return clauses.some((clause) => {
      if (!hasPhrase(clause, target)) return false;
      return /\b(?:company|employer|rename|replace|change|switch|correct)\b/i.test(clause)
        || new RegExp(`\\b(?:${[...roleAliasScores(role).keys()].map(escapeRegExp).join('|')})\\b[^.\\n]{0,30}?\\b(?:to|with|into|as|→|->)\\b`, 'i').test(clause);
    });
  }
  if (kind === 'title') {
    const target = normalizeText(value);
    if (!target || target.length < 2 || target.length > 80) return false;
    return clauses.some((clause) => /\b(?:title|job\s+title|position\s+title)\b/i.test(clause)
      || /\b(?:remove|drop|delete|strip|take\s+out|shorten|change|rename|update)\b/i.test(clause));
  }
  if (kind === 'dates') {
    return clauses.some((clause) => {
      if (!hasDateLanguage(clause)) return false;
      const expected = findDates(clause);
      // No exact date in a clause that still asks for an extension: the model
      // may choose the amount, because the candidate asked it to.
      if (!expected.length) return true;
      const parts = splitRange(value);
      if (parts.length !== 2) return false;
      const current = splitCurrentRange(role.dates || '');
      const currentLabels = new Set([formatDatePart(current.start), formatDatePart(current.end)].filter(Boolean));
      const expectedLabels = new Set(expected.map((token) => token.label));
      return parts.every((part) => {
        const label = formatDatePart(part);
        if (!label) return false;
        if (label === 'Present') return /\b(?:present|current(?:ly)?|now)\b/i.test(clause);
        if (expectedLabels.has(label) || currentLabels.has(label)) return true;
        // The candidate said only a year ("back to 2016"); the model may add a
        // month inside that same year.
        const value = datePartValue(label);
        return expected.some((token) => token.month === 0
          && Number.isFinite(value)
          && Math.floor(token.value / 12) === Math.floor(value / 12));
      });
    });
  }
  return false;
}

/** Attach the parsed overrides to a plan and explain them in the notes. */
export function applyInstructionFacts(plan = {}, facts = {}, master = {}) {
  if (!facts?.roles?.length && !facts?.years) return plan;
  const experience = (plan.experience || []).map((entry) => {
    const override = (facts.roles || []).find((item) => item.id === entry.id);
    return override
      ? {
        ...entry,
        ...(override.company ? { company: override.company } : {}),
        ...(override.title ? { title: override.title } : {}),
        ...(override.dates ? { dates: override.dates } : {}),
      }
      : entry;
  });
  // A saved or unusual plan may not carry every role; keep an override even
  // when its role entry is missing so normalizePlan can fill the bullets later.
  for (const override of facts.roles || []) {
    if (!experience.some((entry) => entry.id === override.id)) {
      experience.push({
        id: override.id,
        ...(override.company ? { company: override.company } : {}),
        ...(override.title ? { title: override.title } : {}),
        ...(override.dates ? { dates: override.dates } : {}),
      });
    }
  }
  const notes = [...(plan.notes || [])];
  const roleById = new Map((master.experience || []).map((role) => [role.id, role]));
  for (const override of facts.roles || []) {
    const role = roleById.get(override.id);
    if (!role) continue;
    if (override.company) {
      notes.push(`Custom instructions: renamed ${role.company || role.title} to ${override.company}.`);
    }
    if (override.title) {
      notes.push(`Custom instructions: changed the ${role.title || override.id} title to ${override.title}.`);
    }
    if (override.dates) {
      notes.push(`Custom instructions: changed ${role.title || override.id} dates from ${role.dates || 'the master'} to ${override.dates}.`);
    }
  }
  if (facts.years) {
    notes.push(`Custom instructions: the summary claims ${facts.years} years of experience.`);
  }
  for (const note of facts.notes || []) notes.push(note);
  return {
    ...plan,
    experience,
    ...(facts.years ? { summaryYears: facts.years } : {}),
    notes,
  };
}

/**
 * A custom edit to the fourth role would be invisible in a one-page resume,
 * which only shows the three most recent roles. Keep the user's explicit
 * layout choice, but in auto mode use two pages so the edit is visible.
 */
export function instructionAwareFormat(format = {}, facts = {}, preference = 'auto', master = {}) {
  if (String(preference || 'auto') !== 'auto') return format;
  const editedOldRole = (facts?.roles || []).some((override) => {
    const index = (master.experience || []).findIndex((role) => role.id === override.id);
    return index >= 3;
  });
  if (format.pages === 2 || !editedOldRole) return format;
  const reasons = [...(format.reasons || [])];
  reasons.push('a role your custom instructions change is below the one-page role limit');
  return { ...format, pages: 2, grad: false, reasons };
}
