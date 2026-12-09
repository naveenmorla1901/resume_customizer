import { educationList, escapeHtml, markdownToHtml, skillSeparator } from './util.js';
import { materializePlan, resumePlainText } from './tailor.js';

// Plain one-column style (black, no rules, no colored or underlined links).
// One page: Times New Roman, no bold inside sentences. Two pages: Calibri
// with the key skills, tools and results in bold, so they scan quickly. Links stay clickable but look like text.

/** Two-page body text keeps the bold key terms; one page stays plain. */
function bodyHtml(text, bold) {
  return bold ? markdownToHtml(String(text)) : plainHtml(text);
}

/** Body text without inline bold: "**FastAPI** endpoints" -> "FastAPI endpoints". */
function plainHtml(text = '') {
  return markdownToHtml(String(text).replace(/\*\*/g, ''));
}

function contactHtml(profile = {}) {
  const parts = [];
  if (profile.phone) parts.push(escapeHtml(profile.phone));
  if (profile.email) parts.push(escapeHtml(profile.email));
  for (const link of profile.links || []) {
    if (!link.label) continue;
    const url = link.url ? ` href="${escapeHtml(link.url)}"` : '';
    parts.push(`<a${url} target="_blank" rel="noopener noreferrer">${escapeHtml(link.label)}</a>`);
  }
  if (!parts.length) return '';
  return `<div class="resume-contact">${parts.join('<span class="contact-sep">|</span>')}</div>`;
}

function sectionTitle(text, extraClass = '') {
  return `<h2 class="section-title ${extraClass}">${escapeHtml(text)}</h2>`;
}

function bulletsHtml(bullets = [], bold = false) {
  if (!bullets.length) return '';
  return `<div class="resume-bullets">${bullets.map((bullet) => (
    `<div class="resume-bullet"><span class="bullet-mark">•</span><span class="bullet-text">${bodyHtml(bullet, bold)}</span></div>`
  )).join('')}</div>`;
}

function jobTitleHtml(role) {
  // "**Data Scientist**, Lisinski Law Firm LLC": the title is what a
  // recruiter scans for, the employer reads as plain text after it.
  const company = role.company ? `<span class="job-company">, ${escapeHtml(role.company)}</span>` : '';
  return `<div class="job-title"><span class="job-left">${escapeHtml(role.title || '')}${company}</span><span class="job-dates">${escapeHtml(role.dates || '')}</span></div>`;
}

function projectLink(project = {}) {
  return String(project.link || project.url || '').trim();
}

function projectTitleHtml(project) {
  // "**Job Tracker** | Python, FastAPI, …": the name still links to the repo,
  // but nothing on the line looks like a link.
  const link = projectLink(project);
  const name = link
    ? `<a class="project-name" href="${escapeHtml(link)}" target="_blank" rel="noopener noreferrer">${escapeHtml(project.name || '')}</a>`
    : `<span class="project-name">${escapeHtml(project.name || '')}</span>`;
  const tech = project.tech ? `<span class="project-tech"> | ${escapeHtml(project.tech)}</span>` : '';
  return `<div class="project-title">${name}${tech}</div>`;
}

/** The summary under its section heading. */
function summaryHtml(data) {
  const heading = sectionTitle('SUMMARY');
  return `${heading}<p class="resume-summary">${bodyHtml(data.summary || '', data.format?.pages !== 1)}</p>`;
}

function layoutStyle(layout, pageNumber) {
  const page = layout?.[`page${pageNumber}`];
  if (!page) return '';
  return ` style="--fill-line:${Number(page.line) || 0}pt;--fill-gap:${Number(page.gap) || 0}pt;--fill-small:${Number(page.small) || 0}pt"`;
}

function pageOne(data, layout) {
  const roles = data.experience || [];
  return `<div class="resume-page" data-page="1"${layoutStyle(layout, 1)}><div class="page-inner">
    <div class="resume-name">${escapeHtml(data.profile?.name || '')}</div>
    ${contactHtml(data.profile)}
    ${summaryHtml(data)}
    ${sectionTitle('PROFESSIONAL EXPERIENCE')}
    ${roles.map((role) => `${jobTitleHtml(role)}${bulletsHtml(role.bullets, true)}`).join('')}
  </div></div>`;
}

function skillsHtml(groups = []) {
  return `<div class="resume-skills">${groups.map((group) => {
    return `<div class="skill-group"><strong>${escapeHtml(group.label)}:</strong> ${escapeHtml((group.items || []).join(skillSeparator(group)))}</div>`;
  }).join('')}</div>`;
}

function educationHtml(education) {
  // One line per degree, "**Degree**, School ........ dates", with any
  // coursework on the line below.
  return educationList(education).map((edu) => {
    const left = edu.degree
      ? `${escapeHtml(edu.degree)}<span class="job-company">, ${escapeHtml(edu.school || '')}</span>`
      : escapeHtml(edu.school || '');
    const coursework = edu.coursework
      ? `<div class="education-coursework">Coursework: ${escapeHtml(edu.coursework)}</div>`
      : '';
    return `<div class="education-block"><div class="job-title education-title"><span class="job-left">${left}</span><span class="job-dates">${escapeHtml(edu.dates || '')}</span></div>${coursework}</div>`;
  }).join('');
}

function certificationsHtml(certs = []) {
  if (!certs.length) return '';
  return `${sectionTitle('CERTIFICATIONS')}
    ${bulletsHtml(certs.map((cert) => cert.org ? `${cert.org}: ${cert.items}` : cert.items))}`;
}

function pageTwo(data, layout) {
  const projects = data.projects || [];
  return `<div class="resume-page" data-page="2"${layoutStyle(layout, 2)}><div class="page-inner">
    ${sectionTitle('PROJECTS', 'section-title-first')}
    ${projects.map((project) => `${projectTitleHtml(project)}${bulletsHtml(project.bullets, true)}`).join('')}
    ${sectionTitle('SKILLS')}
    ${skillsHtml(data.skills || [])}
    ${sectionTitle('EDUCATION')}
    ${educationHtml(data.education)}
    ${certificationsHtml(data.certifications || [])}
  </div></div>`;
}

/**
 * One Letter page: compact header (name sits higher), then Summary, Skills,
 * Experience, Projects, Education, so the job's tools are seen right under
 * the summary. For grad / intern roles Education moves up under the summary,
 * because those postings screen on enrollment.
 */
function onePage(data, layout) {
  const roles = data.experience || [];
  const projects = data.projects || [];
  const education = `${sectionTitle('EDUCATION')}${educationHtml(data.education)}`;
  return `<div class="resume-page one-page" data-page="1"${layoutStyle(layout, 1)}><div class="page-inner">
    <div class="resume-name">${escapeHtml(data.profile?.name || '')}</div>
    ${contactHtml(data.profile)}
    ${summaryHtml(data)}
    ${data.format?.grad ? education : ''}
    ${sectionTitle('SKILLS')}
    ${skillsHtml(data.skills || [])}
    ${sectionTitle('PROFESSIONAL EXPERIENCE')}
    ${roles.map((role) => `${jobTitleHtml(role)}${bulletsHtml(role.bullets)}`).join('')}
    ${projects.length ? sectionTitle('PROJECTS') : ''}
    ${projects.map((project) => `${projectTitleHtml(project)}${bulletsHtml(project.bullets)}`).join('')}
    ${data.format?.grad ? '' : education}
    ${certificationsHtml(data.certifications || [])}
  </div></div>`;
}

function pagesHtml(data, layout) {
  return data.format?.pages === 1
    ? onePage(data, layout)
    : `${pageOne(data, layout)}${pageTwo(data, layout)}`;
}

function pageHeight(page) {
  const inner = page.querySelector('.page-inner');
  if (!inner) return { available: 0, height: 0, overflow: 0 };
  const available = inner.clientHeight || 0;
  const last = inner.lastElementChild;
  let height = 0;
  if (last) {
    const marginBottom = parseFloat(getComputedStyle(last).marginBottom) || 0;
    // Use layout offsets instead of getBoundingClientRect: the preview is
    // scaled down on narrow screens, and rects would return transformed
    // pixels while clientHeight stays in CSS pixels.
    height = last.offsetTop + last.offsetHeight + marginBottom - inner.offsetTop;
  }
  return { available, height, overflow: height - available };
}

const FILL_LIMITS = {
  line: 0.62,
  gap: 2.5,
  small: 1.15,
};

function setPageFill(page, k = 0) {
  const value = Math.max(0, Math.min(1, Number(k) || 0));
  page.style.setProperty('--fill-line', `${(value * FILL_LIMITS.line).toFixed(3)}pt`);
  page.style.setProperty('--fill-gap', `${(value * FILL_LIMITS.gap).toFixed(3)}pt`);
  page.style.setProperty('--fill-small', `${(value * FILL_LIMITS.small).toFixed(3)}pt`);
}

/**
 * Add a small, controlled amount of vertical breathing room so a page does
 * not end with a large blank block. The binary search never consumes the full
 * safety margin, so Word still has room for its slightly different metrics.
 */
export function applyResumeFill(container, opts = {}) {
  const target = opts.target ?? 26; // px left above the bottom margin
  const layout = {};
  const pages = Array.from(container.querySelectorAll('.resume-page'));
  for (const page of pages) {
    const pageNumber = Number(page.dataset.page || 0);
    setPageFill(page, 0);
    const base = pageHeight(page);
    const spare = base.available - base.height;
    let best = 0;
    if (spare > target + 4) {
      let lo = 0;
      let hi = 1;
      for (let i = 0; i < 7; i += 1) {
        const mid = (lo + hi) / 2;
        setPageFill(page, mid);
        const measured = pageHeight(page);
        if (measured.available - measured.height >= target) {
          lo = mid;
        } else {
          hi = mid;
        }
      }
      best = lo;
      setPageFill(page, best);
    }
    const final = pageHeight(page);
    const consumedPt = Math.max(0, (final.height - base.height) / (96 / 72));
    layout[`page${pageNumber}`] = {
      line: Number((best * FILL_LIMITS.line).toFixed(3)),
      gap: Number((best * FILL_LIMITS.gap).toFixed(3)),
      small: Number((best * FILL_LIMITS.small).toFixed(3)),
      extraPt: Number(consumedPt.toFixed(1)),
      blankPx: Math.max(0, Math.round(final.available - final.height)),
    };
    page.dataset.fill = String(best.toFixed(3));
  }
  return { layout, measurement: measureResume(container) };
}

export function renderResume(container, master, plan, opts = {}) {
  const data = materializePlan(master, plan);
  const layout = opts.includeLayout ? plan?.layout : null;
  container.innerHTML = `<div class="resume-pages">${pagesHtml(data, layout)}</div>`;
  return measureResume(container, data);
}

export function measureResume(container) {
  const pages = Array.from(container.querySelectorAll('.resume-page')).map((page) => ({
    page: Number(page.dataset.page || 0),
    ...pageHeight(page),
  }));
  const page1 = pages.find((p) => p.page === 1) || { overflow: 0 };
  // A one-page resume has no second page; treat it as empty, not overflowing.
  const page2 = pages.find((p) => p.page === 2) || { available: 0, height: 0, overflow: -Infinity, missing: true };
  return {
    pages,
    page1,
    page2,
    fits: page1.overflow <= -10 && page2.overflow <= -10,
  };
}

export function renderResumeHtml(master, plan) {
  const data = materializePlan(master, plan);
  return `<div class="resume-pages">${pagesHtml(data, data.layout)}</div>`;
}

export function getPlainText(master, plan) {
  return resumePlainText(master, plan);
}
