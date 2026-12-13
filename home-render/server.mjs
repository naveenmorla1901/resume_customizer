/**
 * Home server renderer: the last fallback for resume PDFs when both
 * Cloudflare accounts are out of daily browser time. It drives the same
 * live Resume Studio app with the same page steps as the Worker
 * (worker/render-page.mjs), one resume at a time, with a fresh Chrome per
 * job so nothing stays in memory between resumes.
 *
 *   POST /render   Bearer token, JSON { master, jd, ai, pages, company, jobTitle, instructions }
 *                  -> application/pdf with an X-Resume-Meta header
 *   GET  /health   -> { ok, busy, queued, rendered, failed, startedAt }
 *
 * Paths are matched by their ending, so it works behind a Tailscale Funnel
 * path whether or not the mount path is stripped.
 */
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { timingSafeEqual } from 'node:crypto';
import puppeteer from 'puppeteer-core';
import { APP_URL, PROXY_URL, renderResumePage, withJobTitle } from '../worker/render-page.mjs';

const PORT = Number(process.env.PORT || 8790);
const CHROME_PATH = process.env.CHROME_PATH || '/usr/bin/chromium';
const MAX_BODY_BYTES = 256 * 1024;
const MAX_JD_CHARS = 20_000;
const MIN_JD_CHARS = 20;
const MAX_QUEUE = 4;
const JOB_TIMEOUT_MS = 170_000;

function readToken() {
  const file = process.env.RENDER_TOKEN_FILE;
  const value = file ? readFileSync(file, 'utf8') : process.env.RENDER_TOKEN || '';
  return value.replace(/\s+/g, '');
}
const TOKEN = readToken();
if (!TOKEN) {
  console.error('No token: set RENDER_TOKEN_FILE (or RENDER_TOKEN) to the Worker\'s PDF_API_TOKEN.');
  process.exit(1);
}

// The page may only reach the app itself and the DeepSeek proxy it calls.
const ALLOWED_ORIGINS = new Set([new URL(APP_URL).origin, new URL(PROXY_URL).origin]);
const allowRequest = (url) => /^(?:data|blob|about):/.test(url) || ALLOWED_ORIGINS.has(new URL(url).origin);

const stats = { rendered: 0, failed: 0, queued: 0, busy: false, startedAt: new Date().toISOString() };
let chain = Promise.resolve();

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}
const fail = (res, status, message) => json(res, status, { error: { message } });

function authorized(req) {
  const given = Buffer.from(String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim());
  const expected = Buffer.from(TOKEN);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) { reject(Object.assign(new Error('Body too large.'), { status: 413 })); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function renderOne({ master, jd, ai, pages, company, jobTitle, instructions }) {
  const browser = await puppeteer.launch({
    executablePath: CHROME_PATH,
    headless: true,
    // The container runs as a non-root user without the kernel features
    // Chrome's sandbox needs; the page is limited to the app (allowRequest).
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--no-zygote'],
  });
  try {
    const job = renderResumePage(browser, {
      master,
      jd: withJobTitle(jd, jobTitle),
      ai,
      pages,
      company,
      instructions,
    }, { allowRequest });
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Render timed out.')), JOB_TIMEOUT_MS);
    });
    try { return await Promise.race([job, timeout]); } finally { clearTimeout(timer); }
  } finally {
    await browser.close().catch(() => {});
  }
}

async function handleRender(req, res) {
  if (!authorized(req)) return fail(res, 401, 'Missing or wrong token.');
  if (req.method !== 'POST') return fail(res, 405, 'Use POST.');
  if (stats.queued >= MAX_QUEUE) return fail(res, 429, 'The home renderer is busy; try again shortly.');

  let body;
  try { body = JSON.parse(await readBody(req)); } catch (error) {
    return fail(res, error.status || 400, error.status ? error.message : 'Body must be JSON.');
  }
  const { master, jd, ai, pages, company, jobTitle, instructions } = body || {};
  if (!master || typeof master !== 'object' || !Array.isArray(master.experience)) return fail(res, 400, 'master is missing or invalid.');
  if (typeof jd !== 'string' || jd.trim().length < MIN_JD_CHARS) return fail(res, 400, 'jd is missing.');

  stats.queued += 1;
  const run = chain.then(async () => {
    stats.busy = true;
    try {
      return await renderOne({
        master,
        jd: jd.slice(0, MAX_JD_CHARS + 200),
        ai: Boolean(ai),
        pages,
        company: String(company || '').slice(0, 80),
        jobTitle: String(jobTitle || '').slice(0, 120),
        instructions: String(instructions || '').slice(0, 2000),
      });
    } finally {
      stats.busy = false;
      stats.queued -= 1;
    }
  });
  chain = run.catch(() => {});

  const started = Date.now();
  try {
    const { pdf, meta } = await run;
    stats.rendered += 1;
    console.log(`rendered ${meta.pages}p score ${meta.score} in ${Date.now() - started}ms`);
    res.writeHead(200, {
      'Content-Type': 'application/pdf',
      'Cache-Control': 'no-store',
      'X-Resume-Meta': encodeURIComponent(JSON.stringify({ ...meta, renderMs: Date.now() - started })),
    });
    res.end(Buffer.from(pdf));
  } catch (error) {
    stats.failed += 1;
    console.error(`render failed after ${Date.now() - started}ms: ${error?.message || error}`);
    fail(res, 502, String(error?.message || error).slice(0, 300));
  }
}

const server = http.createServer((req, res) => {
  const path = new URL(req.url, 'http://local').pathname.replace(/\/+$/, '');
  if (path.endsWith('/health') || path === '') return json(res, 200, { ok: true, ...stats });
  if (path.endsWith('/render')) {
    handleRender(req, res).catch((error) => fail(res, 500, String(error?.message || error)));
    return;
  }
  fail(res, 404, 'Not found.');
});
server.requestTimeout = 200_000;
server.listen(PORT, () => console.log(`resume renderer listening on ${PORT}`));
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => server.close(() => process.exit(0)));
