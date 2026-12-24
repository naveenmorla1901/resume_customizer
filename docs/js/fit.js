import { renderResume } from './render.js';
import { defaultProjects, normalizePlan, shrinkSummary } from './tailor.js';
import { pinMatcher } from './layout-mode.js';

// Bullets that carry what the custom instructions asked for (plan.pinTerms)
// are trimmed last: the item's last other bullet goes first.
let pinned = () => false;

function dropLast(list = [], from = 0) {
  for (let i = list.length - 1; i >= from; i -= 1) {
    if (!pinned(list[i])) {
      list.splice(i, 1);
      return true;
    }
  }
  return list.length > from ? Boolean(list.pop()) : false;
}

function dropProject(projects = []) {
  for (let i = projects.length - 1; i >= 0; i -= 1) {
    if (!(projects[i].bullets || []).some((bullet) => pinned(bullet))) {
      projects.splice(i, 1);
      return true;
    }
  }
  return Boolean(projects.pop());
}

// The browser preview is a few points tighter than Word's layout.
// Keep enough room that a plan which looks full in Chrome cannot spill onto a
// third page when the same plan is exported to DOCX.
export const SAFETY_PX = 48;

export function basePlan(master) {
  return normalizePlan({
    source: 'base',
    summary: master.summary,
    experience: (master.experience || []).map((r) => ({ id: r.id, bullets: r.bullets || [] })),
    projects: defaultProjects(master).map((p) => ({ id: p.id, bullets: p.bullets || [] })),
    skills: master.skills || [],
    certifications: master.certifications || [],
  }, master);
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function fitsPage(page, safety = SAFETY_PX) {
  return page.overflow <= -safety;
}

function shrinkOnce(plan, minChars = 300) {
  if (plan.summary.length <= minChars) return false;
  const next = shrinkSummary(plan.summary, Math.max(minChars, plan.summary.length - 45));
  if (next === plan.summary) {
    const fallback = shrinkSummary(plan.summary, Math.max(minChars, Math.floor(plan.summary.length * 0.85)));
    if (fallback === plan.summary) return false;
    plan.summary = fallback;
    return true;
  }
  plan.summary = next;
  return true;
}

function reduceExperience(plan, changes) {
  const roles = plan.experience || [];
  if (!roles.length) return false;
  const mins = [4, 3, 2, 2];
  for (let i = roles.length - 1; i >= 1; i -= 1) {
    const min = i === 1 ? 3 : 2;
    if ((roles[i].bullets || []).length > min) {
      dropLast(roles[i].bullets);
      changes.experienceTrimmed += 1;
      return true;
    }
  }
  // Bullets written from the JD lead the latest role; keep at least two of
  // the role's own bullets beneath them.
  const jdLead = roles[0].jdLead || 0;
  const floor = Math.max(4, jdLead + 2);
  const hardMin = jdLead ? jdLead + 1 : 2;
  const latestMin = roles[0].bullets.length > floor ? floor : Math.min(roles[0].bullets.length, hardMin);
  if (roles[0].bullets.length > latestMin) {
    dropLast(roles[0].bullets, jdLead);
    changes.experienceTrimmed += 1;
    return true;
  }
  return false;
}

/**
 * Keep at most `max` skill groups, dropping from the end but never the
 * Additional Skills group (the job's own keywords), which stays last.
 */
export function keepGroups(plan, max) {
  const skills = plan.skills || [];
  if (skills.length <= max) return false;
  const extra = skills.find((group) => group.label === 'Additional Skills');
  const rest = skills.filter((group) => group !== extra);
  plan.skills = extra ? [...rest.slice(0, Math.max(0, max - 1)), extra] : rest.slice(0, max);
  return true;
}

function trimSkills(plan, maxItems, maxGroups, changes) {
  let changed = false;
  for (const group of plan.skills || []) {
    if (group.items.length > maxItems) {
      group.items = group.items.slice(0, maxItems);
      changed = true;
      changes.skillsTrimmed += 1;
    }
  }
  if (keepGroups(plan, maxGroups)) {
    changed = true;
    changes.groupsDropped += 1;
  }
  return changed;
}

function reduceProjectBullets(plan, min, changes) {
  for (let i = (plan.projects || []).length - 1; i >= 0; i -= 1) {
    const project = plan.projects[i];
    if ((project.bullets || []).length > min) {
      dropLast(project.bullets);
      changes.projectBulletsTrimmed += 1;
      return true;
    }
  }
  return false;
}

function reducePageTwo(plan, changes, state) {
  if (reduceProjectBullets(plan, 2, changes)) return true;
  if (state.skillsCap > 10 && trimSkills(plan, 10, 8, changes)) {
    state.skillsCap = 10;
    return true;
  }
  if ((plan.projects || []).length > 3) {
    dropProject(plan.projects);
    changes.projectsDropped += 1;
    return true;
  }
  if (state.skillsCap > 8 && trimSkills(plan, 8, 8, changes)) {
    state.skillsCap = 8;
    return true;
  }
  if (keepGroups(plan, 7)) {
    changes.groupsDropped += 1;
    return true;
  }
  if (reduceProjectBullets(plan, 1, changes)) return true;
  if (keepGroups(plan, 6)) {
    changes.groupsDropped += 1;
    return true;
  }
  if ((plan.certifications || []).length > 1) {
    plan.certifications.pop();
    changes.certsTrimmed += 1;
    return true;
  }
  if (state.skillsCap > 6 && trimSkills(plan, 6, 6, changes)) {
    state.skillsCap = 6;
    return true;
  }
  // The third project goes last of all, only to avoid a third page.
  if ((plan.projects || []).length > 2) {
    dropProject(plan.projects);
    changes.projectsDropped += 1;
    return true;
  }
  return false;
}

/**
 * Trims a plan until the browser preview fits on two Letter pages with a
 * small safety margin. The same plan is then used for the DOCX, so Word
 * does not create a third page from a last-line overflow.
 */
function popBullet(list, min) {
  if ((list?.bullets || []).length > min) {
    // Never one of the job-led bullets at the top of the latest role.
    return dropLast(list.bullets, Math.min(list.jdLead || 0, min));
  }
  return false;
}

/**
 * One-page reductions, cheapest loss first: the third
 * project (the summary keeps its full lines until late), older-role bullets, skill items and groups, then the latest role
 * and project bullets. The latest role always keeps its JD-led bullets plus
 * at least one of its own.
 */
function reduceOnePage(plan, changes, state) {
  const roles = plan.experience || [];
  const projects = plan.projects || [];
  const step = [
    () => roles[2] && popBullet(roles[2], 2) && (changes.experienceTrimmed += 1),
    () => projects.length > 2 && dropProject(projects) && (changes.projectsDropped += 1),
    () => roles[1] && popBullet(roles[1], 2) && (changes.experienceTrimmed += 1),
    () => state.skillsCap > 7 && trimSkills(plan, 7, 5, changes) && (state.skillsCap = 7),
    () => roles[0] && popBullet(roles[0], Math.max(3, (roles[0].jdLead || 0) + 1)) && (changes.experienceTrimmed += 1),
    () => reduceProjectBullets(plan, 1, changes),
    () => keepGroups(plan, 4) && (changes.groupsDropped += 1),
    () => roles[2] && popBullet(roles[2], 1) && (changes.experienceTrimmed += 1),
    () => shrinkOnce(plan, 260) && (changes.summaryTrimmed += 1),
    () => state.skillsCap > 6 && trimSkills(plan, 6, 4, changes) && (state.skillsCap = 6),
    () => roles[1] && popBullet(roles[1], 1) && (changes.experienceTrimmed += 1),
    () => roles[0] && popBullet(roles[0], Math.max(2, (roles[0].jdLead || 0))) && (changes.experienceTrimmed += 1),
  ];
  return step.some((fn) => Boolean(fn()));
}

export function fitOnePage(master, inputPlan, stage, opts = {}) {
  const plan = clone(inputPlan);
  pinned = pinMatcher(plan.pinTerms || []);
  plan.certifications = plan.certifications || [];
  const changes = {
    summaryTrimmed: 0, experienceTrimmed: 0, rolesDropped: 0, projectBulletsTrimmed: 0,
    projectsDropped: 0, skillsTrimmed: 0, groupsDropped: 0, certsTrimmed: 0,
  };
  const safety = opts.safety ?? SAFETY_PX;
  const state = { skillsCap: 99 };
  let measurement = renderResume(stage, master, plan);
  let guard = 0;
  while (!fitsPage(measurement.page1, safety) && guard < 60) {
    guard += 1;
    if (!reduceOnePage(plan, changes, state)) break;
    measurement = renderResume(stage, master, plan);
  }
  const fitted = fitsPage(measurement.page1, safety);
  return {
    plan,
    measurement,
    fitted,
    changes,
    safety,
    pages: 1,
    summary: fitted
      ? 'Fits on one page with a small safety margin.'
      : 'Still tight for one page. Switch Resume length to two pages or trim content.',
  };
}

export function fitPlan(master, inputPlan, stage, opts = {}) {
  if (inputPlan?.format?.pages === 1) return fitOnePage(master, inputPlan, stage, opts);
  const plan = clone(inputPlan);
  pinned = pinMatcher(plan.pinTerms || []);
  plan.certifications = plan.certifications || master.certifications || [];
  const changes = {
    summaryTrimmed: 0,
    experienceTrimmed: 0,
    rolesDropped: 0,
    projectBulletsTrimmed: 0,
    projectsDropped: 0,
    skillsTrimmed: 0,
    groupsDropped: 0,
    certsTrimmed: 0,
  };
  const safety = opts.safety ?? SAFETY_PX;
  const measure = () => renderResume(stage, master, plan);
  let measurement = measure();
  let guard = 0;

  while (!fitsPage(measurement.page1, safety) && guard < 40) {
    guard += 1;
    let changed = false;
    // Keep the 4 full summary lines (about 490 characters) before cutting
    // bullets; drop older-role bullets first and only then shorten it.
    if (shrinkOnce(plan, 495 + (plan.summary.match(/\*\*/g) || []).length * 2)) {
      changes.summaryTrimmed += 1;
      changed = true;
    } else if (reduceExperience(plan, changes)) {
      changed = true;
    } else if (shrinkOnce(plan, 300)) {
      changes.summaryTrimmed += 1;
      changed = true;
    }
    if (!changed) break;
    measurement = measure();
  }

  const state = { skillsCap: 99 };
  guard = 0;
  while (!fitsPage(measurement.page2, safety) && guard < 60) {
    guard += 1;
    if (!reducePageTwo(plan, changes, state)) break;
    measurement = measure();
  }

  const fitted = fitsPage(measurement.page1, safety) && fitsPage(measurement.page2, safety);
  return {
    plan,
    measurement,
    fitted,
    changes,
    safety,
    summary: fitted
      ? 'Fits on two pages with a small safety margin.'
      : 'Still tight. Import a shorter master resume or trim content before exporting.',
  };
}
