/**
 * Last wording pass before the page fitter. Fixes what a recruiter skimming
 * the page reads as padding:
 *  - the same scale number twice in one role ("50,000+ active cases" in two
 *    bullets): the later bullet keeps its words but drops the number;
 *  - two bullets in one role opening with the same verb ("Engineered …",
 *    "Engineered …"): the later one gets a different verb;
 *  - project bullets out of story order: they follow the master's order, so
 *    "what it is" comes before "how it works";
 *  - vanity numbers ("3 GitHub stars and 1 fork"), which draw the eye to how
 *    small they are.
 */
import { soundsLikePosting } from './jd-bullets.js';
import { isNonSkillTerm } from './ats.js';
import { TAXONOMY } from './taxonomy.js';

// "50,000+ active cases", "15+ leadership stakeholders": a counted scale.
// Percentages, money, and plain numbers are results of one bullet and stay.
const SCALE_RE = /(\*\*)?(\d[\d,.]*\+)(\*\*)?\s+(\*\*)?([A-Za-z][\w-]*)/g;

/** Drop a scale number a role already showed in an earlier bullet. */
export function dropRepeatedScales(bullets = []) {
  const seen = new Set();
  let changed = 0;
  const out = bullets.map((bullet) => {
    const local = new Set();
    const next = String(bullet).replace(SCALE_RE, (match, open = '', number, close = '', open2 = '', word) => {
      const key = `${number} ${word.toLowerCase()}`;
      if (seen.has(key)) {
        changed += 1;
        // "**50,000+ active cases**" -> "**active cases**"; a bold span that
        // held only the number disappears with it.
        if (open && close) return `${open2}${word}`;
        return `${open}${open2}${word}`;
      }
      local.add(key);
      return match;
    });
    for (const key of local) seen.add(key);
    return next;
  });
  return { bullets: out, changed };
}

// Alternatives that keep the claim the same size: "Engineered" never
// becomes "Led", and "Designed" never becomes "Owned".
const VERB_ALTERNATIVES = {
  engineered: ['Built', 'Developed', 'Implemented'],
  built: ['Developed', 'Engineered', 'Created'],
  developed: ['Built', 'Engineered', 'Created'],
  designed: ['Architected', 'Built', 'Developed'],
  architected: ['Designed', 'Built'],
  deployed: ['Shipped', 'Released', 'Launched'],
  implemented: ['Built', 'Delivered', 'Developed'],
  created: ['Built', 'Developed'],
  leveraged: ['Used', 'Applied'],
  optimized: ['Improved', 'Tuned'],
  improved: ['Optimized', 'Enhanced'],
  automated: ['Streamlined'],
  analyzed: ['Evaluated', 'Examined'],
  delivered: ['Shipped', 'Built'],
  established: ['Set up', 'Introduced'],
  led: ['Drove', 'Directed'],
  managed: ['Ran', 'Oversaw'],
};

const FIRST_WORD_RE = /^(\*\*)?([A-Za-z-]+)/;

function openingVerb(bullet) {
  const match = FIRST_WORD_RE.exec(String(bullet));
  return match ? match[2].toLowerCase() : '';
}

/** Give a later bullet a different opening verb when one repeats in a role. */
export function varyOpeningVerbs(bullets = []) {
  const used = new Set(bullets.map(openingVerb));
  const seen = new Set();
  let changed = 0;
  const out = bullets.map((bullet) => {
    const verb = openingVerb(bullet);
    if (!verb || !seen.has(verb)) {
      seen.add(verb);
      return bullet;
    }
    // Tests are designed or run, never "architected" or "built".
    const isTest = verb === 'designed' && /^[^,.]{0,50}\b(?:tests?|experiments?)\b/i.test(String(bullet).replace(/\*\*/g, ''));
    const swap = (isTest ? ['Planned', 'Ran'] : VERB_ALTERNATIVES[verb] || []).find((option) => !used.has(option.toLowerCase().split(' ')[0]));
    if (!swap) return bullet;
    used.add(swap.toLowerCase().split(' ')[0]);
    seen.add(swap.toLowerCase().split(' ')[0]);
    changed += 1;
    return String(bullet).replace(FIRST_WORD_RE, (match, bold = '') => `${bold}${swap}`);
  });
  return { bullets: out, changed };
}

// Popularity counts too small to impress a reader.
const VANITY_RE = /\b(?:\d+\s+(?:GitHub\s+)?stars?|\d+\s+forks?|\d+\s+(?:watchers|clones|downloads))\b/i;

function plain(text) {
  return String(text || '').replace(/\*\*/g, '').trim();
}

/** "… achieving 3 GitHub stars and 1 fork, demonstrating …" keeps the claim. */
export function dropVanityCount(bullet = '') {
  return String(bullet).replace(/,?\s+(?:achieving|earning|gaining|with)\s+\d+\s+(?:GitHub\s+)?(?:stars?|forks?)(?:\s+and\s+\d+\s+(?:stars?|forks?))?(?=[,.])/i, '');
}

export function isVanityBullet(bullet) {
  return VANITY_RE.test(plain(bullet));
}

/** Project bullets in the master's order, without vanity counts. */
export function tidyProjectBullets(bullets = [], masterBullets = []) {
  const order = masterBullets.map((bullet) => plain(dropVanityCount(bullet)));
  // A bullet that gained the job's tools ("… using Kafka.") keeps its place:
  // it is matched to the master bullet it shares the longest opening with.
  const shared = (a, b) => {
    let i = 0;
    while (i < a.length && i < b.length && a[i] === b[i]) i += 1;
    return i;
  };
  const position = (bullet) => {
    const text = plain(bullet);
    const exact = order.indexOf(text);
    if (exact >= 0) return exact;
    let best = -1;
    let bestLength = 24;
    order.forEach((source, index) => {
      const length = shared(source, text);
      if (length > bestLength) {
        best = index;
        bestLength = length;
      }
    });
    return best < 0 ? order.length : best;
  };
  const cleaned = bullets.map(dropVanityCount);
  const kept = cleaned.filter((bullet) => !isVanityBullet(bullet));
  const list = kept.length ? kept : cleaned;
  return list
    .map((bullet, index) => ({ bullet, index }))
    .sort((a, b) => position(a.bullet) - position(b.bullet) || a.index - b.index)
    .map(({ bullet }) => bullet);
}

/** "Hands-on with A and B. Hands-on experience with C." becomes one sentence. */
function mergeHandsOn(summary) {
  const re = /(?<=^|[.!?]\s)Hands-on (?:experience )?with ((?:(?!\.(?:\s|$)).)+)\.(?=\s|$)/g;
  const found = [...summary.matchAll(re)];
  if (found.length < 2) return summary;
  const items = [];
  for (const match of found) {
    for (const item of match[1].split(/,\s+(?:and\s+)?|\s+and\s+/)) {
      if (item && !items.some((other) => plain(other).toLowerCase() === plain(item).toLowerCase())) items.push(item);
    }
  }
  const list = items.length > 2 ? `${items.slice(0, -1).join(', ')}, and ${items.at(-1)}` : items.join(' and ');
  let first = true;
  return summary.replace(re, () => {
    const out = first ? `Hands-on experience with ${list}.` : '';
    first = false;
    return out;
  }).replace(/\s{2,}/g, ' ').trim();
}

/**
 * Repair a tool list that ran into the next clause: "LangChain, RAG, MLOps,
 * and with hands-on Azure" -> "LangChain, RAG, and MLOps, with hands-on Azure".
 */
export function tidySummary(summary = '') {
  return mergeHandsOn(String(summary || ''))
    .replace(/,\s+(?:and\s+)?([^,.;]+),\s+and\s+(with|plus)\s+hands-on\b/g, ', and $1, $2 hands-on')
    .replace(/\bArtificial Intelligence and Machine Learning\b/g, 'AI and Machine Learning');
}

/**
 * "real time analytics" and "real-time analytics" on one page read as two
 * terms: a compound before a noun is hyphenated everywhere. The same goes for
 * "LLM based", "high performance", "end to end" and "data driven".
 */
export function hyphenateRealTime(text = '') {
  return String(text || '')
    .replace(/\b([Rr])eal\s+time(?=(?:\*\*)?\s+(?:\*\*)?[A-Za-z])/g, '$1eal-time')
    .replace(/\b(LLM|AI|GPU|RAG|ML|GNN|[Cc]loud|[Dd]ata|[Uu]ser)\s+(based|powered|driven)\b/g, '$1-$2')
    .replace(/\b([Hh])igh\s+(performance|performing|quality|volume)(?=(?:\*\*)?\s+(?:\*\*)?[A-Za-z])/g, '$1igh-$2')
    .replace(/\b([Ee])nd\s+to\s+end(?=(?:\*\*)?\s+(?:\*\*)?[A-Za-z])/g, '$1nd-to-end')
    .replace(/\b([Cc])ross\s+(functional|environment)\b/g, '$1ross-$2')
    .replace(/\b([Ll])arge\s+scale(?=(?:\*\*)?\s+(?:\*\*)?[A-Za-z])/g, '$1arge-scale')
    .replace(/\b([Mm])ulti\s+(agent|provider|modal)\b/g, '$1ulti-$2')
    .replace(/\b([Ff])ine\s+(tuned|tuning)\b/g, '$1ine-$2')
    .replace(/\b([Ss])elf\s+service\b/g, '$1elf-service')
    .replace(/\b([Zz])ero\s+downtime\b/g, '$1ero-downtime')
    .replace(/\b([Ff])orward\s+looking\b/g, '$1orward-looking')
    .replace(/\bdecision\s+making(?=\s+(?:time|process))/g, 'decision-making')
    .replace(/\bNeural Network(\*\*)? based\b/g, 'Neural Network$1-based')
    .replace(/\bgraph structured\b/g, 'graph-structured')
    .replace(/\binter sensor\b/g, 'inter-sensor')
    .replace(/\bAI generated\b/g, 'AI-generated')
    .replace(/\bmulti LLM(\*\*)? with\b/g, 'multi-LLM$1 support with')
    // Bold is for skills and results, not for a verb or a UI detail.
    .replace(/\*\*(auto[- ]generates|progress tracking|sandboxed|Normalized|Open sourced|data[- ]driven sales)\*\*/g, '$1');
}

/**
 * Bullets a writer (rule-based or DeepSeek) took from the posting's wording:
 * "models or deep learning models", "mentoring engineers", "Assisted in …".
 * The master's own bullets always stay, and a role keeps at least three.
 */
function dropPostingCopy(bullets = [], masterBullets = []) {
  const own = new Set(masterBullets.map(plain));
  let room = bullets.length - 3;
  let dropped = 0;
  const out = bullets.filter((bullet) => {
    if (room <= 0 || own.has(plain(bullet)) || !soundsLikePosting(bullet)) return true;
    room -= 1;
    dropped += 1;
    return false;
  });
  return { bullets: out, dropped };
}

const PAIR_STOP = new Set('a an and the of on in for to with using into from by at as across that which via its their real time real-time enabling automating built deployed developed delivered shipped engineered designed created implemented'.split(' '));

/** Two-word phrases of a bullet's content words: "sentiment analysis", "case data". */
function phrasePairs(text = '') {
  const words = plain(text).toLowerCase()
    .replace(/\bllm[\s-](?:based|powered|driven)\b/g, 'llm')
    .split(/[^a-z0-9+#/]+/)
    .filter((word) => word.length > 1 && !PAIR_STOP.has(word));
  const pairs = new Set();
  for (let i = 1; i < words.length; i += 1) pairs.add(`${words[i - 1]} ${words[i]}`);
  return pairs;
}

function sharedPairs(a, b) {
  const right = phrasePairs(b);
  return [...phrasePairs(a)].filter((pair) => right.has(pair)).length;
}

/**
 * Two bullets in one role about the same work ("Built LLM-powered sentiment
 * analysis … on client and case data" next to the real "Deployed LLM based
 * sentiment analysis on client and case data …") read as padding. The one
 * closest to a master bullet stays; the role keeps at least three bullets.
 */
export function dropRestatements(bullets = [], masterBullets = []) {
  // A master bullet, even with the job's tools woven in, is the real one: two
  // of them are never weighed against each other.
  const isOwn = (bullet) => {
    const size = phrasePairs(bullet).size || 1;
    return masterBullets.some((source) => sharedPairs(bullet, source) / size >= 0.6);
  };
  const out = [...bullets];
  let dropped = 0;
  for (let i = 0; i < out.length && out.length > 3; i += 1) {
    for (let j = i + 1; j < out.length && out.length > 3; j += 1) {
      if (sharedPairs(out[i], out[j]) < 3) continue;
      const ownI = isOwn(out[i]);
      const ownJ = isOwn(out[j]);
      if (ownI && ownJ) continue;
      // The job-led one goes; between two job-led ones, the later.
      const loser = ownJ ? i : j;
      out.splice(loser, 1);
      dropped += 1;
      if (loser === i) { i -= 1; break; }
      j -= 1;
    }
  }
  return { bullets: out, dropped };
}

/**
 * "Engineered high performance FastAPI …" opening two roles reads as one
 * bullet pasted twice: the later role's bullet gets another verb.
 */
function varyAcrossRoles(roles = []) {
  const openings = new Set();
  let changed = 0;
  const key = (bullet) => plain(bullet).toLowerCase().split(/\s+/).slice(0, 3).join(' ');
  const out = roles.map((role) => {
    const bullets = role.bullets || [];
    const used = new Set(bullets.map(openingVerb));
    const next = bullets.map((bullet) => {
      if (!openings.has(key(bullet))) return bullet;
      const swap = (VERB_ALTERNATIVES[openingVerb(bullet)] || []).find((option) => !used.has(option.toLowerCase().split(' ')[0]));
      if (!swap) return bullet;
      used.add(swap.toLowerCase().split(' ')[0]);
      changed += 1;
      return String(bullet).replace(FIRST_WORD_RE, (match, bold = '') => `${bold}${swap}`);
    });
    // Added after the role, so only a later role changes.
    next.forEach((bullet) => openings.add(key(bullet)));
    return { ...role, bullets: next };
  });
  return { roles: out, changed };
}

const ADDITIONAL_LABEL = 'Additional Skills';
const MAX_ADDITIONAL_ITEMS = 10;

/**
 * The Skills section a recruiter scans once: an item listed in an earlier
 * row is not listed again ("SQL" under Languages and Data Engineering), as
 * long as the later row keeps two items; Additional Skills drops place and
 * degree junk and holds at most ten items.
 */
export function tidySkills(skills = [], master = {}) {
  const owned = new Set((master.skills || []).flatMap((group) => (group.items || []).map((item) => String(item).trim().toLowerCase())));
  // A row other than Additional Skills never shows junk either; the master's
  // own items always pass.
  const junk = (item) => isNonSkillTerm(item) && !owned.has(String(item).replace(/\*\*/g, '').trim().toLowerCase());
  let removed = 0;
  const key = (item) => String(item).replace(/\*\*/g, '').trim().toLowerCase();
  // "SQL" stays under Languages; another row that repeats it loses it.
  const seen = new Set(skills.filter((group) => /^languages\b/i.test(group.label || '')).flatMap((group) => (group.items || []).map(key)));
  const rows = skills.map((group) => {
    if (/^languages\b/i.test(group.label || '')) return { ...group, items: (group.items || []).filter((item) => !junk(item)) };
    const additional = group.label === ADDITIONAL_LABEL;
    let items = (group.items || []).filter((item) => !junk(item)).filter((item, index, all) => all.findIndex((other) => key(other) === key(item)) === index);
    if (additional) items = items.filter((item) => !seen.has(key(item)));
    else {
      const fresh = items.filter((item) => !seen.has(key(item)));
      if (fresh.length >= 2) items = fresh;
    }
    if (additional) items = items.slice(0, MAX_ADDITIONAL_ITEMS);
    removed += (group.items || []).length - items.length;
    items.forEach((item) => seen.add(key(item)));
    return { ...group, items };
  });
  // Additional Skills is last, so every other row is already in `seen`. A
  // lone known tool left there joins the row before it, so no row holds one
  // item; a lone unknown term ("Workday" under Statistics) is dropped.
  const extra = rows.find((group) => group.label === ADDITIONAL_LABEL);
  const host = rows.filter((group) => group !== extra && group.items.length).at(-1);
  if (extra && extra.items.length === 1 && host) {
    if (TAXONOMY.some((term) => key(term.name) === key(extra.items[0])) || owned.has(key(extra.items[0]))) host.items = [...host.items, extra.items[0]];
    else removed += 1;
    extra.items = [];
  }
  return { skills: rows.filter((group) => group.items.length), removed };
}

/** "15+ KPIs for 15+ leadership stakeholders" says the figure once. */
export function dropEchoedCount(text = '') {
  const value = String(text || '');
  const tracked = /\b(\d+\+)\s+KPIs\b/i.exec(value.replace(/\*\*/g, ''));
  if (!tracked) return value;
  const count = tracked[1].replace('+', '\\+');
  return value.replace(new RegExp(`(?<!\\d)${count}(\\s+(?:\\*\\*)?(?:(?:senior|leadership|business)\\s+)?stakeholders)`, 'gi'), 'multiple$1');
}

export function polishPlan(plan = {}, master = {}) {
  let scales = 0;
  let verbs = 0;
  let copied = 0;
  let restated = 0;
  const perRole = (plan.experience || []).map((role) => {
    const source = (master.experience || []).find((entry) => entry.id === role.id);
    const own = [...(source?.bullets || []), ...(role.reworded || [])].map(hyphenateRealTime);
    const kept = dropPostingCopy((role.bullets || []).map(hyphenateRealTime), own);
    copied += kept.dropped;
    const distinct = dropRestatements(kept.bullets, own);
    restated += distinct.dropped;
    const numbers = dropRepeatedScales(distinct.bullets);
    const varied = varyOpeningVerbs(numbers.bullets);
    scales += numbers.changed;
    verbs += varied.changed;
    return { ...role, bullets: varied.bullets.map(dropEchoedCount) };
  });
  const across = varyAcrossRoles(perRole);
  const experience = across.roles;
  verbs += across.changed;
  const projects = (plan.projects || []).map((selected) => {
    const source = (master.projects || []).find((project) => project.id === selected.id);
    return { ...selected, bullets: tidyProjectBullets((selected.bullets || []).map(hyphenateRealTime), (source?.bullets || []).map(hyphenateRealTime)) };
  });
  const notes = [...(plan.notes || [])];
  if (copied) notes.push(`Dropped ${copied} job-led bullet${copied === 1 ? '' : 's'} that repeated the posting's own wording.`);
  if (restated) notes.push(`Dropped ${restated} bullet${restated === 1 ? '' : 's'} that restated another bullet in the same role.`);
  if (scales) notes.push(`Removed ${scales} repeated number${scales === 1 ? '' : 's'} within a role, so each scale figure appears once.`);
  if (verbs) notes.push(`Changed ${verbs} repeated opening verb${verbs === 1 ? '' : 's'}.`);
  const skillRows = Array.isArray(plan.skills) ? tidySkills(plan.skills, master) : null;
  if (skillRows?.removed) notes.push(`Removed ${skillRows.removed} repeated or non-skill item${skillRows.removed === 1 ? '' : 's'} from Skills.`);
  return { ...plan, summary: dropEchoedCount(hyphenateRealTime(tidySummary(plan.summary))), experience, projects, ...(skillRows ? { skills: skillRows.skills } : {}), notes };
}
