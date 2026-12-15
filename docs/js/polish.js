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
  applied: ['Used', 'Leveraged'],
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

export function isVanityBullet(bullet) {
  return VANITY_RE.test(plain(bullet));
}

/** Project bullets in the master's order, without vanity counts. */
export function tidyProjectBullets(bullets = [], masterBullets = []) {
  const order = masterBullets.map(plain);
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
  const kept = bullets.filter((bullet) => !isVanityBullet(bullet));
  const list = kept.length ? kept : bullets;
  return list
    .map((bullet, index) => ({ bullet, index }))
    .sort((a, b) => position(a.bullet) - position(b.bullet) || a.index - b.index)
    .map(({ bullet }) => bullet);
}

/**
 * Repair a tool list that ran into the next clause: "LangChain, RAG, MLOps,
 * and with hands-on Azure" -> "LangChain, RAG, and MLOps, with hands-on Azure".
 */
export function tidySummary(summary = '') {
  return String(summary || '')
    .replace(/,\s+(?:and\s+)?([^,.;]+),\s+and\s+(with|plus)\s+hands-on\b/g, ', and $1, $2 hands-on')
    .replace(/\bArtificial Intelligence and Machine Learning\b/g, 'AI and Machine Learning');
}

/**
 * "real time analytics" and "real-time analytics" on one page read as two
 * terms: a compound before a noun is hyphenated everywhere.
 */
export function hyphenateRealTime(text = '') {
  return String(text || '').replace(/\b([Rr])eal\s+time(?=(?:\*\*)?\s+(?:\*\*)?[A-Za-z])/g, '$1eal-time');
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

export function polishPlan(plan = {}, master = {}) {
  let scales = 0;
  let verbs = 0;
  let copied = 0;
  const perRole = (plan.experience || []).map((role) => {
    const source = (master.experience || []).find((entry) => entry.id === role.id);
    const kept = dropPostingCopy((role.bullets || []).map(hyphenateRealTime), (source?.bullets || []).map(hyphenateRealTime));
    copied += kept.dropped;
    const numbers = dropRepeatedScales(kept.bullets);
    const varied = varyOpeningVerbs(numbers.bullets);
    scales += numbers.changed;
    verbs += varied.changed;
    return { ...role, bullets: varied.bullets };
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
  if (scales) notes.push(`Removed ${scales} repeated number${scales === 1 ? '' : 's'} within a role, so each scale figure appears once.`);
  if (verbs) notes.push(`Changed ${verbs} repeated opening verb${verbs === 1 ? '' : 's'}.`);
  return { ...plan, summary: hyphenateRealTime(tidySummary(plan.summary)), experience, projects, notes };
}
