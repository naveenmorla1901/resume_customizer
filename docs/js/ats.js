import {
  ACTION_VERBS,
  DEGREE_PATTERNS,
  ROLE_TITLES,
  TAXONOMY,
} from './taxonomy.js';
import { extractFocusAreas, focusCoverage } from './domain-focus.js';
import { PAGE_NOISE_RE, compactTitle, educationList, normalizeText, unique, withoutJuniorLevel } from './util.js';

const SECTION_RE = /^(?:required|requirements|must[ -]?have|minimum qualifications|basic qualifications|what you(?:'|’)?ll need|qualifications|preferred|preferred qualifications|nice[ -]?to[ -]?have|bonus points|bonus|about the role|the role|responsibilities|what you(?:'|’)?ll do)\b/i;

const STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'has', 'have', 'in', 'is',
  'it', 'its', 'of', 'on', 'or', 'that', 'the', 'their', 'this', 'to', 'was', 'were', 'will',
  'with', 'you', 'your', 'we', 'our', 'us', 'they', 'them', 'who', 'what', 'when', 'where',
  'how', 'all', 'any', 'can', 'could', 'should', 'would', 'may', 'might', 'must', 'not', 'but',
  'if', 'into', 'over', 'under', 'about', 'across', 'within', 'using', 'use', 'used', 'work',
  'working', 'role', 'job', 'team', 'teams', 'company', 'years', 'year', 'experience', 'strong',
  'excellent', 'good', 'great', 'plus', 'etc', 'including', 'include', 'includes', 'required',
  'preferred', 'ability', 'skills', 'skill', 'knowledge', 'understanding', 'familiarity',
  'proficiency', 'proficient', 'hands', 'hand', 'on', 'new', 'other', 'more', 'most', 'well',
  'also', 'help', 'build', 'building', 'develop', 'developing', 'deliver', 'delivering',
]);

export function normalizeForMatch(value = '') {
  return String(value)
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9+#./]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function aliasRegex(alias) {
  // Lookarounds keep repeated terms countable without eating the separator.
  return new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(alias)}(?![A-Za-z0-9])`, 'g');
}

export function countTerm(text = '', term = {}) {
  const original = String(text);
  const normalized = normalizeForMatch(original);
  const rawAliases = unique([term.name, ...(term.aliases || [])].filter(Boolean));
  const aliases = term.short
    ? rawAliases.filter((a) => a === term.name || a.length > 2)
    : rawAliases.map(normalizeForMatch);
  let count = 0;
  for (const alias of aliases) {
    if (!alias) continue;
    const short = Boolean(term.short);
    const source = short ? original : normalized;
    const re = aliasRegex(short ? alias : normalizeForMatch(alias), short);
    const matches = source.match(re);
    if (matches) count += matches.length;
  }
  return count;
}

export function termInText(text = '', term = {}) {
  return countTerm(text, term) > 0;
}

export function resumeToText(master = {}) {
  const parts = [];
  const p = master.profile || {};
  parts.push(p.name, p.phone, p.email, ...(p.links || []).map((l) => l.label));
  parts.push(master.summary);
  for (const role of master.experience || []) {
    parts.push(role.title, role.company, role.dates, ...(role.bullets || []));
  }
  for (const project of master.projects || []) {
    parts.push(project.name, project.tech, ...(project.bullets || []));
  }
  for (const group of master.skills || []) {
    parts.push(group.label, ...(group.items || []));
  }
  for (const edu of educationList(master.education)) {
    parts.push(edu.school, edu.dates, edu.degree, edu.coursework);
  }
  for (const cert of master.certifications || []) {
    parts.push(cert.org, cert.items);
  }
  return normalizeText(parts.filter(Boolean).join(' \n '));
}

export function splitJdSections(jd = '') {
  const lines = String(jd).split(/\r?\n/);
  const sections = [{ name: 'overview', text: '' }];
  let current = sections[0];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      current.text += '\n';
      continue;
    }
    if (trimmed.length <= 90 && SECTION_RE.test(trimmed)) {
      const name = /preferred|nice|bonus/i.test(trimmed)
        ? 'preferred'
        : /required|must|minimum|basic|qualification/i.test(trimmed)
          ? 'required'
          : 'overview';
      current = { name, text: '' };
      sections.push(current);
      continue;
    }
    current.text += `${trimmed}\n`;
  }
  return sections;
}

function sectionWeightForTerm(sections, term) {
  let best = { name: 'overview', weight: 1 };
  for (const section of sections) {
    if (countTerm(section.text, term) > 0) {
      const weight = section.name === 'required' ? 1.25 : section.name === 'preferred' ? 1.08 : 1;
      if (weight > best.weight) best = { name: section.name, weight };
    }
  }
  return best;
}

const GENERIC_HEADING_RE = /^(?:title\s*:|url\s+source|markdown\s+content|published\s+time|back\s+to\s+(?:all\s+)?jobs?|view\s+(?:all\s+)?jobs?|apply(?:\s+now)?|save\s+(?:this\s+)?job|create\s+(?:a\s+)?job\s+alert|about(?:\s+the)?(?:\s+(?:team|role|us|company|position|job|opportunity))?|the\s+(?:team|role|company|opportunity)|overview|summary|responsibilities|key\s+responsibilities|what\s+you(?:'|’)?ll\s+(?:do|need|be\s+doing)|what\s+we(?:'|’)?re\s+looking\s+for|who\s+you\s+are|requirements|qualifications|preferred(?:\s+qualifications)?|minimum\s+qualifications|basic\s+qualifications|benefits|perks|compensation|salary|pay\s+range|location|department|job\s+description|job\s+type|employment\s+type|in\s+this\s+(?:role|position)|you\s+(?:will|might|may|should)|day[ -]to[ -]day|reports?\s+to|why\s+(?:join|openai|us)|equal\s+opportunity)(?=\s|:|$)/i;

// Cookie banners, consent dialogs and sign-in prompts that a fetched job page
// can put above the posting.
const PAGE_CHROME_RE = /\b(?:cookies?|privacy|consent|accept\s+all|reject\s+all|manage\s+preferences|sign\s+in|log\s+in|create\s+(?:an\s+)?account)\b/i;

function looksLikeTitle(line = '') {
  const value = String(line || '').trim();
  if (!value || value.length > 90) return false;
  if (/[.!?;:]$/.test(value)) return false;
  if (/^(?:we|you|our|this|that|these|those|it|they|i)\b/i.test(value)) return false;
  return value.split(/\s+/).filter(Boolean).length <= 7;
}

// Recruiter-email wrappers around a title: "Subject: Fwd: Urgent Hiring: AI
// Lead", "Hot Requirement – Data Scientist", "We are hiring a Data Engineer".
const RECRUITER_PREFIX_RE = /^(?:(?:subject|re|fwd?|fw)\s*:\s*)*(?:(?:urgent(?:ly)?|immediate(?:ly)?|hot|new|now|direct[ -]client|asap|exciting|great)\s+)*(?:hiring(?:\s+for)?|requirement(?:\s+for)?|req(?:\s+for)?|opening(?:\s+for)?|job\s+opening(?:\s+for)?|opportunity(?:\s+for)?|job\s+opportunity(?:\s+for)?|need(?:\s+for)?|position(?:\s+for)?|looking\s+for|we\s*(?:'re|\s+are)\s+(?:hiring|looking\s+for)|job\s+alert)\b\s*(?:an?\s+)?[:\-–—|!]*\s*/i;
const NOISE_ONLY_RE = /^(?:urgent(?:ly)?|immediate(?:ly)?|asap|hot|hiring|now hiring|urgent hiring|immediate hiring|urgent requirement|hot requirement|job alert|new opportunity|[\s!:\-–—|])*$/i;
const GREETING_RE = /^(?:hi|hello|hey|dear|greetings|good\s+(?:morning|afternoon|evening)|hope\s+you|i\s+hope|my\s+name\s+is|this\s+is|thanks|thank\s+you|regards|best)\b/i;

function stripRecruiterNoise(line = '') {
  let value = String(line || '').trim();
  for (let i = 0; i < 3; i += 1) {
    const next = value
      .replace(RECRUITER_PREFIX_RE, '')
      .replace(/^(?:urgent(?:ly)?|immediate(?:ly)?|asap|hot)\s*[:\-–—|!]+\s*/i, '')
      .replace(/\s*(?:[-–—|:(!]\s*)+(?:urgent(?:ly)?|immediate(?:ly)?|asap|hot|immediate\s+joiners?|need(?:ed)?\s+asap)\b.*$/i, '')
      .trim();
    if (next === value) break;
    // A stripped sentence ("We are hiring a Data Engineer for our client.")
    // keeps only the title part.
    value = next
      .replace(/\s+(?:for|at|with|to\s+join|in|on)\s+(?:our|a|an|the|one\s+of|my|their|its)\b.*$/i, '')
      .replace(/[.!]+$/, '')
      .trim();
  }
  return NOISE_ONLY_RE.test(value) ? '' : value;
}

export function extractJobTitle(jd = '') {
  const text = String(jd).trim();
  if (!text) return '';
  const roleNoun = /\b(?:engineer|scientist|analyst|developer|architect|manager|specialist|consultant|lead|operator|technician|administrator|researcher|director|coordinator|strategist|statistician|programmer|intern|assistant)s?\b/i;
  // Only a labelled line ("Job title: …" at the start of a line) counts, and
  // only when it names a role. "About the role - Language-model integration"
  // is a section heading, not a title.
  const explicitMatch = text.match(/^[ \t]*(?:job\s+title|position(?:\s+title)?|role(?:\s+title)?)\s*[:\-–—]\s*([^\n]{3,90})/im);
  const explicit = explicitMatch && roleNoun.test(explicitMatch[1]) ? explicitMatch : null;
  const lines = text
    .split(/\r?\n/)
    .map((line) => stripRecruiterNoise(line
      .replace(PAGE_NOISE_RE, '')
      .replace(/^\s*(?:[-•](?=\s)|\*(?=\s)|\d+\.(?=\s))\s*/, '')
      .replace(/^\s*#{1,6}\s*/, '')
      .replace(/\*\*([^*\n]+)\*\*/g, '$1')
      .trim()))
    .filter(Boolean);
  const titleLines = lines.slice(0, 80).filter((line) => (
    line.length <= 100 && !GENERIC_HEADING_RE.test(line) && !GREETING_RE.test(line) && !PAGE_CHROME_RE.test(line)
  ));
  const known = titleLines.find((line) => {
    const lower = line.toLowerCase();
    return looksLikeTitle(line) && ROLE_TITLES.some((t) => lower.startsWith(t));
  });
  // A title must name a role. Any other short line ("Your Privacy Matters",
  // the company name, a section heading) would end up in the summary.
  const fallback = titleLines.find((line) => looksLikeTitle(line) && roleNoun.test(line)) || '';
  let title = stripRecruiterNoise(explicit?.[1] || '') || known || fallback;
  title = stripRecruiterNoise(title)
    .replace(PAGE_NOISE_RE, '')
    .replace(/^(?:job title|position|role)\s*[:\-–—]\s*/i, '')
    .split(/[|•]/)[0]
    .replace(/\s*[—–-]\s*(?:remote|hybrid|onsite|on-site|contract|full[ -]time|part[ -]time).*$/i, '')
    .replace(/\s*\([^)]*\)\s*$/, '')
    // ATS title searches use the full word ("Senior Machine Learning
    // Engineer"), and the "." in "Sr." would end the summary's first sentence.
    .replace(/\bSr\b\.?/g, 'Senior')
    .replace(/\bJr\b\.?/g, 'Junior')
    .trim();
  return title.slice(0, 90);
}

export function extractYears(jd = '') {
  const text = String(jd);
  const range = text.match(/(\d{1,2})\s*(?:-|–|to)\s*(\d{1,2})\s*\+?\s*(?:years?|yrs?)/i);
  if (range) return Number(range[1]);
  const single = text.match(/(\d{1,2})\s*\+?\s*(?:years?|yrs?)/i);
  return single ? Number(single[1]) : null;
}

export function extractDegree(jd = '') {
  const text = String(jd);
  for (const item of DEGREE_PATTERNS) {
    if (item.re.test(text)) return item.label;
  }
  return '';
}

function titleFamily(title = '') {
  const value = String(title).toLowerCase();
  const ordered = [...ROLE_TITLES].sort((a, b) => b.length - a.length);
  const found = ordered.find((t) => value.includes(t));
  if (!found) return '';
  if (/machine learning|ml engineer|ai engineer|applied scientist|research scientist|data science/.test(found)) {
    return 'data-science';
  }
  if (/business intelligence|bi analyst|data analyst|product analyst|business analyst/.test(found)) {
    return 'analytics';
  }
  if (/data engineer|analytics engineer/.test(found)) {
    return 'data-engineering';
  }
  if (/decision scientist|quantitative analyst/.test(found)) {
    return 'data-science';
  }
  return found;
}

export function titleMatchScore(jdTitle = '', master = {}) {
  const family = titleFamily(jdTitle);
  const masterTitles = [
    ...(master.experience || []).map((r) => r.title || ''),
    master.summary || '',
  ].join(' ').toLowerCase();
  if (!jdTitle) return { score: 0.5, family: '', detail: 'No clear job title in the description.' };
  const exact = normalizeForMatch(withoutJuniorLevel(compactTitle(jdTitle, { maxWords: 7, maxChars: 60 })));
  if (exact.length >= 6 && normalizeForMatch(masterTitles).includes(exact)) {
    return { score: 1, family, detail: 'The exact job title appears in your summary or a role title.' };
  }
  if (!family) {
    const tokens = normalizeForMatch(jdTitle).split(' ').filter((t) => t.length > 2 && !STOPWORDS.has(t));
    const hits = tokens.filter((t) => masterTitles.includes(t));
    const score = hits.length ? 0.65 : 0.4;
    return {
      score,
      family: '',
      detail: hits.length
        ? `Title wording overlaps on ${hits.slice(0, 4).join(', ')}.`
        : 'The job title is not a close match to the resume titles.',
    };
  }
  const same = masterTitles.includes(family.replace('-', ' '))
    || (family === 'data-science' && /data scientist|machine learning|software engineer/.test(masterTitles))
    || (family === 'analytics' && /data analyst|business intelligence|analytics/.test(masterTitles))
    || (family === 'data-engineering' && /data engineer|software engineer/.test(masterTitles));
  return {
    score: same ? 1 : 0.6,
    family,
    detail: same
      ? 'The target title is supported by your existing job titles and summary.'
      : 'The target title is adjacent to your experience; keep the summary honest and specific.',
  };
}

function buildChecks(master = {}, resumeText = '') {
  const roles = master.experience || [];
  const projects = master.projects || [];
  const skills = master.skills || [];
  const allBullets = [
    ...roles.flatMap((r) => r.bullets || []),
    ...projects.flatMap((p) => p.bullets || []),
  ];
  const quantified = allBullets.filter((b) => /\d/.test(b)).length;
  const actionStarts = (master.experience || []).flatMap((r) => r.bullets || [])
    .filter((b) => {
      const first = normalizeText(b).split(' ')[0].toLowerCase().replace(/[^a-z]/g, '');
      return ACTION_VERBS.includes(first);
    }).length;
  const experienceBullets = (master.experience || []).reduce((n, r) => n + (r.bullets || []).length, 0);
  const checks = [
    {
      id: 'contact',
      label: 'Contact details',
      weight: 4,
      pass: Boolean(master.profile?.phone && master.profile?.email),
      detail: master.profile?.phone && master.profile?.email
        ? 'Phone and email are present in the document body.'
        : 'Add both a phone number and an email address.',
    },
    {
      id: 'headings',
      label: 'Standard section headings',
      weight: 4,
      pass: Boolean(master.summary && roles.length && skills.length && educationList(master.education).length),
      detail: 'Uses conventional headings: Professional Summary, Work Experience, Projects, Technical Skills, Education.',
    },
    {
      id: 'dates',
      label: 'Dates on every role',
      weight: 3,
      pass: roles.length > 0 && roles.every((r) => Boolean(r.dates)),
      detail: 'Recruiters and parsers can calculate recency from each role.',
    },
    {
      id: 'bullets',
      label: 'Bulleted achievements',
      weight: 3,
      pass: roles.every((r) => (r.bullets || []).length >= 2) && projects.every((p) => (p.bullets || []).length >= 1),
      detail: 'Each role and project uses short bullet points rather than paragraphs.',
    },
    {
      id: 'quantified',
      label: 'Quantified impact',
      weight: 3,
      pass: quantified >= 4,
      detail: `${quantified} bullets include numbers or percentages.`,
    },
    {
      id: 'skills',
      label: 'Dedicated skills section',
      weight: 3,
      pass: skills.length >= 4 && skills.some((g) => (g.items || []).length),
      detail: 'Keywords are grouped by category so both people and parsers can scan them.',
    },
    {
      id: 'links',
      label: 'Professional links',
      weight: 2,
      pass: (master.profile?.links || []).length > 0,
      detail: 'LinkedIn, GitHub, or a portfolio is included as readable text.',
    },
    {
      id: 'verbs',
      label: 'Strong action verbs',
      weight: 3,
      pass: experienceBullets === 0 || actionStarts / experienceBullets >= 0.6,
      detail: `${actionStarts} of ${experienceBullets} experience bullets start with an action verb.`,
    },
    {
      id: 'layout',
      label: 'Single-column, parser-safe layout',
      weight: 3,
      pass: true,
      detail: 'No tables, text boxes, images, columns, headers, or footers are used.',
    },
  ];
  return checks;
}

// A "Red Flags" / "Disqualifiers" list names what the employer does NOT want
// (Tableau, dashboards, a pure analyst profile). Its tools are not
// requirements, so they must never reach Skills, the summary or a bullet.
const RED_FLAG_HEADING_RE = /^\W*(?:resume\s+)?(?:red\s+flags?|disqualifi\w*|deal[- ]?breakers?|automatic\s+(?:rejections?|disqualifiers?)|not\s+a\s+(?:good\s+)?fit|what\s+we(?:'|’)?re\s+not\s+looking\s+for|what\s+we\s+(?:don(?:'|’)?t|do\s+not)\s+want)\b[^\n]{0,40}$/i;
const RED_FLAG_INLINE_RE = /^\W*(?:resume\s+)?(?:red\s+flags?|disqualifiers?|deal[- ]?breakers?)\s*[:–—-]/i;
// A line that starts the next section: a known heading, or a short title-like
// line without a checkbox or bullet ("Benefits", "About Us").
const NEXT_SECTION_RE = /^(?![\s☐☑☒\-•*]).{2,50}$/;

export function stripRedFlags(jd = '') {
  const lines = String(jd || '').split(/\r?\n/);
  const out = [];
  let skipping = false;
  for (const line of lines) {
    const trimmed = line.trim();
    // "Red Flags" on its own line, or "Resume Red Flags: dashboards, …"
    // inline: the list (and the inline line itself) is left out.
    if (RED_FLAG_HEADING_RE.test(trimmed) || RED_FLAG_INLINE_RE.test(trimmed)) {
      skipping = true;
      continue;
    }
    if (skipping && trimmed && (GENERIC_HEADING_RE.test(trimmed) || (NEXT_SECTION_RE.test(line) && !/[.,;]$/.test(trimmed) && /^[A-Z]/.test(trimmed) && trimmed.split(/\s+/).length <= 5 && looksLikeTitle(trimmed)))) {
      skipping = false;
    }
    if (!skipping) out.push(line);
  }
  return out.join('\n');
}

export function analyzeJd(jd = '') {
  const sections = splitJdSections(jd);
  const title = extractJobTitle(jd);
  const years = extractYears(jd);
  const degree = extractDegree(jd);
  const titleFamilyValue = titleFamily(title);
  const keywords = [];

  for (const term of TAXONOMY) {
    const count = countTerm(jd, term);
    if (!count) continue;
    const section = sectionWeightForTerm(sections, term);
    const titleBoost = title && countTerm(title, term) > 0 ? 1.3 : 1;
    const frequency = 1 + Math.min(0.9, Math.log2(count + 1) * 0.3);
    const coreBoost = term.core ? 1.12 : 1;
    keywords.push({
      name: term.name,
      category: term.category,
      count,
      weight: Number((frequency * section.weight * titleBoost * coreBoost).toFixed(3)),
      required: section.name === 'required',
      preferred: section.name === 'preferred',
      score: term.score !== false,
      core: Boolean(term.core),
    });
  }

  keywords.sort((a, b) => b.weight - a.weight || a.name.localeCompare(b.name));
  return { title, years, degree, titleFamily: titleFamilyValue, keywords, sections };
}

export function buildAtsReport(master = {}, jd = '', opts = {}) {
  const base = analyzeJd(jd);
  const resumeText = opts.resumeText || resumeToText(master);
  const keywords = base.keywords.map((k) => {
    const term = TAXONOMY.find((t) => t.name === k.name) || k;
    return { ...k, matched: countTerm(resumeText, term) > 0 };
  });
  const scored = keywords.filter((k) => k.score);
  const totalWeight = scored.reduce((n, k) => n + k.weight, 0);
  const matchedWeight = scored.filter((k) => k.matched).reduce((n, k) => n + k.weight, 0);
  const keywordScore = totalWeight ? Math.round((matchedWeight / totalWeight) * 100) : 0;
  const title = titleMatchScore(base.title, master);
  const checks = buildChecks(master, resumeText);
  const checkWeight = checks.reduce((n, c) => n + c.weight, 0);
  const checkPass = checks.filter((c) => c.pass).reduce((n, c) => n + c.weight, 0);
  const formatScore = checkWeight ? Math.round((checkPass / checkWeight) * 100) : 0;
  const score = Math.round(keywordScore * 0.65 + title.score * 100 * 0.10 + formatScore * 0.25);
  const matched = keywords.filter((k) => k.matched);
  const missing = keywords.filter((k) => !k.matched);
  const confidence = scored.length >= 14 ? 'high' : scored.length >= 7 ? 'medium' : 'low';
  const focus = extractFocusAreas(jd, resumeText);
  const report = {
    ...base,
    keywords,
    matched,
    missing,
    keywordScore,
    titleScore: Math.round(title.score * 100),
    titleDetail: title.detail,
    formatScore,
    checks,
    score,
    confidence,
    totalKeywords: scored.length,
    matchedKeywords: matched.filter((k) => k.score).length,
    focusAreas: focus.supported,
    unsupportedFocus: focus.unsupported,
    resumeText,
  };
  report.focusScore = focusCoverage(report);
  return report;
}

export function keywordCoverage(report) {
  return report.keywordScore;
}

export function topMatched(report, limit = 8, scoreOnly = true) {
  return report.matched
    .filter((k) => !scoreOnly || k.score)
    .slice(0, limit);
}

export function topMissing(report, limit = 12) {
  return report.missing
    .filter((k) => k.score)
    .slice(0, limit);
}

export function keywordNames(report) {
  return report.keywords.map((k) => k.name);
}

/**
 * Extract a few "other" JD terms that are not in the taxonomy. These are
 * shown as review items, never auto-added to the resume.
 */
// Posting metadata, not skills: work arrangement, level, employment type,
// schedule, department, location. A bullet line with any of these is skipped
// whole, so "Hybrid, White Plains, NY" does not leak "White Plains".
const JOB_META_RE = /\b(?:hybrid|remote|on-?site|in[- ]office|full[- ]time|part[- ]time|contract(?:or)?|temporary|permanent|internship|senior|junior|mid[- ]level|entry[- ]level|dept|department|division|location|schedule|shift|salary|pay\s+range|benefits|requisition|job\s+(?:id|code|family|type)|m\s*-\s*f|mon(?:day)?\s*[-–]\s*fri(?:day)?|\d{1,2}\s*(?:am|pm)|years?|degree|bachelor|master'?s|ph\.?d|enrolled|travel|sponsorship|visa)\b/i;
// "McLean, VA: $229,900": inner capitals count, and a pay line is never a list.
const US_PLACE_RE = /\b[A-Z][A-Za-z]+(?:\s+[A-Z][A-Za-z]+)?,\s*(?:[A-Z]{2}|USA?|United States)\b/;
// A chunk that starts with a verb ("Develop APIs") is a duty, and one that
// ends with people ("Partner Engineers") is a team, not a tool.
const DUTY_START_RE = /^(?:develop|build|design|create|manage|support|ensure|work|lead|drive|deliver|collaborate|partner|maintain|implement|perform|provide|use|apply|write|own|help|analy[sz]e|communicate|present|deploy|monitor|test|review|engineer|architect|operate|find|define|prepare|integrate|frame|influence|contribute|participate|mentor|coordinate|document|translate|identify|research|evaluate|improve|optimi[sz]e|automate|currently|adapt|prototype|collaborate|partner)(?:s|es|d|ed|ing)?\b/i;
const PEOPLE_END_RE = /\b(?:engineers?|scientists?|analysts?|managers?|partners?|leaders?|leadership|stakeholders?|teams?|developers?|designers?|executives?|customers?|clients?|users?|members?|experts?|peers)$/i;
// Workday/ATS sidebars and footers: "Posted Yesterday", "JR45011",
// "49 Locations", "USA, CO, Boulder", bank disclaimers.
const PAGE_META_LINE_RE = /^(?:posted\b|\d+\s+locations?\b|(?:usa|us|united states)\b)|\b(?:locations?|fdic|n\.a\.|not\s+a\s+bank|equal\s+opportunity)\b/i;
// Role titles anywhere in the chunk ("Software Engineer II").
const ROLE_WORD_RE = /\b(?:engineer|scientist|analyst|developer|architect|manager|specialist|consultant|director|intern|associate)s?\b/i;
// Traits and generic nouns a posting lists as "skills".
const SOFT_WORD_RE = /\b(?:skills?|entry|collaboration|communication|partnership|leadership|mentorship|mentoring|coaching|documentation|sharing|publishing|estimating|privacy|semantics|demonstrations?|analytical|self[- ]driven|results[- ]oriented|detail[- ]oriented|teamwork|ownership|curiosity|valley|area|region|deadlines?|attitude|mindset|passion)\b/i;
// What a tool name looks like: an acronym (TMS, HIPAA), inner capitals
// (vLLM, PySpark), a digit or symbol (C#, .NET, GPT-4).
const TECH_SHAPE_RE = /[A-Z]{2,}|[a-z][A-Z]|\d|[#+]|\.[A-Za-z]/;
// Pay ranges and benefit lists name cities and insurance, never tools.
const PAY_OR_BENEFIT_RE = /\$\s?\d|\b(?:dental|health\s+insurance|401\s*\(?k\)?|paid\s+time\s+off|parental\s+leave|life\s+insurance|disability)\b/i;
// A line that lists tools gives single words like "Playwright" context.
// "Nov 17, 2026", "12/01/2026": a posting date tag, not a tool.
const DATE_LINE_RE = /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2}\b|\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/i;
// "Partner with Product, Solutions, Technology, Legal…" lists teams, and a
// single department word is never a skill.
const TEAM_LIST_START_RE = /^(?:partner|collaborate|work|engage|liaise|coordinate)s?\b/i;
const DEPARTMENT_RE = /^(?:products?|solutions?|technology|technologies|operations|compliance|legal|sales|marketing|finance|security|risk|strategy|engineering|research|design|business|support|growth|data|hr|it|other)$/i;
const TOOL_CONTEXT_RE = /\b(?:tools?|platforms?|frameworks?|technolog(?:y|ies)|libraries|stack|such\s+as|e\.g\.?|like|including|experience\s+with|familiarity\s+with|knowledge\s+of|proficien\w+\s+(?:in|with))\b/i;

// Terms a posting names that are never the candidate's skills: phone codes
// ("Albania+355"), places ("Somerville-MA", "UAE"), health conditions a
// clinic serves ("HIV/AIDS", "PTSD"), campus offices ("Student Affairs"),
// degrees ("MS Computer Science"), finance-team work ("P2P", "FP&A"),
// mechanical and RF design tools (HFSS, SolidWorks), a category in the
// plural ("CRMs"), and a requirement label ("Background HPC").
const NON_SKILL_TERM_RE = new RegExp([
  String.raw`\+\d`,
  String.raw`^(?:usa?|uk|uae|eu|emea|apac|latam|ksa|india|canada|mexico|china|japan|singapore|germany|france|israel|ireland|australia|brazil|dubai|saudi\s+arabia|united\s+(?:states|kingdom|arab\s+emirates))$`,
  String.raw`\b(?:hiv|aids|ptsd|covid(?:-19)?|adhd|autism|dementia|diabetes|cancer|oncology|opioids?|substance\s+use|mental\s+health)\b`,
  String.raw`^(?:facilities|student\s+affairs|admissions|registrar|payroll|procurement|human\s+resources|accounts\s+(?:payable|receivable)|benefits)$`,
  String.raw`^(?:b\.?s\.?|b\.?a\.?|m\.?s\.?|m\.?a\.?|mba|ph\.?d\.?|bachelor'?s?|master'?s?)\s+(?:in\s+|of\s+)?(?:computer|data|statistics|math\w*|engineering|electrical|mechanical|information|business|science|physics|analytics)\b`,
  String.raw`^(?:p2p|o2c|r2r|fp&a|ap\/ar|gaap|ifrs|sox)$|\baccounting\b`,
  String.raw`^(?:hfss|cst|creo|solidworks|autocad|catia|ansys|cadence|altium|siemens\s+nx|revit|comsol|keysight\s+ads|abaqus|fusion\s+360)$`,
  // Benefits, offices and HR paperwork.
  String.raw`\b(?:dental|vision\s+(?:care|plan|insurance)|medical|insurance|401\s*\(?k\)?|pto|hsa|fsa|ppo|tuition|parental|bonus|equity)\b|^(?:hq|headquarters|hr|eoe|eeo|ada|llc|inc|vision)$`,
  // Building trades and mechanical design, HR and office software.
  String.raw`^(?:hvac|bim|cad|cam|cad\s*\/\s*cam|cae|plm|commissioning|procore|bluebeam|workday|adp|ukg|peoplesoft|successfactors|pypi|npm|(?:microsoft\s+|ms\s+)?(?:word|outlook|office|powerpoint))$`,
  String.raw`^(?:background|arise|requirements?|preferred|nice\s+to\s+have)\b`,
].join('|'), 'i');
// Case matters here: "Somerville-MA" is a place and "CRMs" a category, while
// "Kubernetes" and "Scikit-learn" are tools.
const PLACE_SUFFIX_RE = /-[A-Z]{2}$/;
const PLURAL_ACRONYM_RE = /^[A-Z]{2,}s$/;
// Pieces of an office address from a posting or its URL: "220 VIRGINIA AVE",
// "GA-ATLANTA".
const STREET_RE = /^\d+\s+.*\b(?:ave|avenue|st|street|rd|road|blvd|boulevard|dr|drive|pkwy|parkway|ln|lane|hwy|way)\b\.?/i;
const STATE_CITY_RE = /^(?:A[KLRZ]|C[AOT]|D[CE]|FL|GA|HI|I[ADLN]|K[SY]|LA|M[ADEINOST]|N[CDEHJMVY]|O[HKR]|PA|RI|S[CD]|T[NX]|UT|V[AT]|W[AIVY])-[A-Z][A-Za-z .]{2,}/;

/** A posting term that is a place, a condition, an office or a degree, not a skill. */
export function isNonSkillTerm(term = '') {
  const text = String(term).replace(/\*\*/g, '').trim();
  if (!text) return true;
  return PLACE_SUFFIX_RE.test(text) || STREET_RE.test(text) || STATE_CITY_RE.test(text) || PLURAL_ACRONYM_RE.test(text) || NON_SKILL_TERM_RE.test(text);
}

export function extractUnknownTerms(jd = '', resumeText = '') {
  const text = String(jd);
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => /^[-•*]/.test(l));
  const candidates = [];
  for (const line of lines) {
    const clean = line.replace(/^[-•*]\s*/, '');
    if (JOB_META_RE.test(clean) || US_PLACE_RE.test(clean) || PAGE_META_LINE_RE.test(clean) || DATE_LINE_RE.test(clean)) continue;
    if (TEAM_LIST_START_RE.test(clean) || PAY_OR_BENEFIT_RE.test(clean)) continue;
    const chunks = clean.split(/[,;|]/);
    // "- Partnership", "- Flex", "- Boston": a one-item bullet is a sidebar
    // tag, not a tool list, unless the item itself looks like a tool.
    // The cue must lead or close the list ("Tools: A, B", "A, B, and other
    // technologies"); "Technology" as one of the items does not make a list.
    const listContext = chunks.length >= 2
      && (TOOL_CONTEXT_RE.test(chunks[0]) || TOOL_CONTEXT_RE.test(chunks[chunks.length - 1]));
    // "Machine Learning Engineer, Platform" is a related-jobs link; its other
    // pieces ("Platform") are team names, not tools.
    if (!listContext && ROLE_WORD_RE.test(clean)) continue;
    for (const chunk of chunks) {
      const value = chunk
        .replace(/\([^)]*\)/g, '')
        .replace(/[()]/g, '')
        .replace(/\b(?:experience|knowledge|familiarity|proficiency|with|in|using|of|and|or)\b/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (value.length < 2 || value.length > 40) continue;
      if (!/[A-Z]/.test(value)) continue;
      if (/[:"“”]/.test(value) || /\.$/.test(value) || /\d{4,}/.test(value)) continue;
      if (DUTY_START_RE.test(value) || PEOPLE_END_RE.test(value)) continue;
      if (ROLE_WORD_RE.test(value) || SOFT_WORD_RE.test(value)) continue;
      if (!TECH_SHAPE_RE.test(value) && !listContext) continue;
      if (DEPARTMENT_RE.test(value)) continue;
      // "- DPR Construction": a one-item tag is a tool only when every word
      // looks like one ("AWS SageMaker"), not a company or team name.
      if (chunks.length === 1 && !value.split(/\s+/).every((word) => TECH_SHAPE_RE.test(word))) continue;
      // Sentence fragments ("Help partner engineers solve problems in Studio")
      // are not names; a tool name is at most three capitalized words.
      const words = value.split(/\s+/);
      if (words.length > 3 || !words.every((word) => /^[A-Z0-9.#+-]|^[a-z]+[A-Z]/.test(word))) continue;
      if (TAXONOMY.some((t) => countTerm(value, t) > 0)) continue;
      if (countTerm(resumeText, { name: value, aliases: [] }) > 0) continue;
      candidates.push(value);
    }
  }
  return unique(candidates).slice(0, 8);
}
