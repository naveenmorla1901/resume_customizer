/**
 * The page steps that turn a master resume and a job description into a PDF
 * by driving the live Resume Studio app. Shared by the Cloudflare Worker
 * (@cloudflare/puppeteer) and the home server renderer (puppeteer-core):
 * both pass in an open browser, and the caller closes it.
 */
export const APP_URL = 'https://naveenmorla1901.github.io/resume_customizer/';
export const PROXY_URL = 'https://resume-deepseek-proxy.morla-naveen1901.workers.dev';
const DEEPSEEK_ENDPOINT = 'https://api.deepseek.com/chat/completions';
const PDF_TIMEOUT_MS = 60_000;
const TAILOR_TIMEOUT_MS = 90_000;
export const MAX_INSTRUCTIONS_CHARS = 2000;
// Files the PDF never uses: the Word export library, the zip reader for
// imports and the favicon. Skipping them saves browser time.
const SKIPPED_ASSET_RE = /\/js\/vendor\/(?:docx\.iife|jszip\.min)\.js|\/favicon\.svg/;

const TITLE_ROLE_RE = /\b(?:engineer|scientist|analyst|developer|architect|manager|specialist|consultant|lead|operator|technician|administrator|researcher|director|coordinator|strategist|statistician|programmer|intern|assistant)s?\b/i;

/**
 * A fetched job page can open with a cookie banner, the company name, or a
 * section heading, which the app would read as the job title. When the
 * caller names the role, state it on the first line so the app uses it.
 */
export function withJobTitle(jd = '', jobTitle = '') {
  const title = String(jobTitle || '').replace(/\s+/g, ' ').trim();
  if (!title || !TITLE_ROLE_RE.test(title)) return jd;
  return `Job title: ${title}\n\n${jd}`;
}

export function normalizePages(value) {
  const text = String(value ?? 'auto').trim().toLowerCase();
  if (text === '1' || text === 'one') return '1';
  if (text === '2' || text === 'two') return '2';
  return 'auto';
}

/**
 * Render one resume in a new tab of `browser`. `allowRequest(url)` can veto
 * requests (the home server limits the page to the app and the proxy).
 * Returns { pdf, meta }; the tab is closed, the browser is left open.
 */
export async function renderResumePage(browser, { master, jd, ai, pages = 'auto', company = '', instructions = '' }, { allowRequest } = {}) {
  let page;
  try {
    page = await browser.newPage();
    page.setDefaultTimeout(PDF_TIMEOUT_MS);

    // Skip files the PDF never uses (the Word export library, the zip
    // reader for imports, the favicon) to save browser time.
    await page.setRequestInterception(true);
    page.on('request', (request) => {
      const url = request.url();
      if (SKIPPED_ASSET_RE.test(url) || (allowRequest && !allowRequest(url))) request.abort().catch(() => {});
      else request.continue().catch(() => {});
    });

    const settings = ai
      ? {
          connectionMode: 'proxy',
          proxyUrl: PROXY_URL,
          model: 'deepseek-flash',
          endpoint: DEEPSEEK_ENDPOINT,
          useAI: true,
          rewriteBullets: true,
          pageMode: normalizePages(pages),
          // Lets the app keep the hiring company's name out of the bullets.
          targetCompany: String(company || '').slice(0, 80),
        }
      : { useAI: false, pageMode: normalizePages(pages), targetCompany: String(company || '').slice(0, 80) };

    // Store the master and settings before the app's scripts run, so the
    // app is loaded only once instead of loaded, filled and reloaded.
    await page.evaluateOnNewDocument((masterJson, settingsJson) => {
      try {
        localStorage.clear();
        localStorage.setItem('resumeStudio.v1.master', masterJson);
        localStorage.setItem('resumeStudio.v1.onboarded', 'true');
        localStorage.setItem('resumeStudio.v1.settings', settingsJson);
      } catch { /* storage is unavailable on about:blank */ }
    }, JSON.stringify(master), JSON.stringify(settings));

    await page.goto(`${APP_URL}?api=${Date.now()}`, { waitUntil: 'load', timeout: PDF_TIMEOUT_MS });
    // The app has finished starting once it has drawn the master resume.
    await page.waitForFunction(
      () => document.querySelector('#preview-mount .resume-page'),
      { timeout: PDF_TIMEOUT_MS },
    );

    await page.evaluate(() => {
      const modal = document.getElementById('welcome-modal');
      if (modal) modal.hidden = true;
      // printPdf() calls this after populating #print-root; suppress the
      // browser print dialog so page.pdf() can capture the print layout.
      window.print = () => {};
    });

    await page.evaluate(({ jobDescription, useAI, notes }) => {
      const input = document.getElementById('jd-input');
      if (!input) throw new Error('Job description input was not found.');
      input.value = jobDescription;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      const toggle = document.getElementById('ai-toggle');
      if (toggle) toggle.checked = Boolean(useAI);
      const box = document.getElementById('custom-instructions');
      if (box) box.value = notes;
    }, { jobDescription: jd, useAI: ai, notes: String(instructions || '').slice(0, MAX_INSTRUCTIONS_CHARS) });

    await page.click('#btn-tailor');
    await page.waitForFunction(() => {
      const loading = document.getElementById('loading-modal');
      const ats = document.getElementById('ats-card');
      const pages = document.querySelectorAll('#preview-mount .resume-page');
      // One page for grad roles and jobs under 5 years, two pages otherwise.
      return Boolean(ats && !ats.hidden && (!loading || loading.hidden) && pages.length >= 1);
    }, { timeout: TAILOR_TIMEOUT_MS });

    // Let the fit/fill pass settle before capturing the final layout.
    await new Promise((resolve) => setTimeout(resolve, 750));

    const meta = await page.evaluate(() => {
      const text = (id) => document.getElementById(id)?.textContent?.trim() || '';
      const projects = [...document.querySelectorAll('#preview-mount .project-name')]
        .map((node) => node.textContent.trim())
        .filter(Boolean);
      return {
        score: Number(text('score-value')) || 0,
        keywordScore: text('keyword-score'),
        titleScore: text('title-score'),
        formatScore: text('format-score'),
        delta: text('score-delta'),
        role: text('ats-heading'),
        pages: document.querySelectorAll('#preview-mount .resume-page').length,
        projects: [...new Set(projects)].slice(0, 4),
      };
    });

    await page.click('#btn-print');
    await page.waitForFunction(
      () => document.querySelectorAll('#print-root .resume-page').length >= 1,
      { timeout: 30_000 },
    );

    const pdf = await page.pdf({
      printBackground: true,
      preferCSSPageSize: true,
    });
    return { pdf, meta };
  } finally {
    try { await page?.close(); } catch { /* already gone */ }
  }
}
