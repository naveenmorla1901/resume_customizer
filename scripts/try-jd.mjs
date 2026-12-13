// Run the Resume Studio tailoring pipeline (the same steps the web app and
// the Worker's tailor_resume run, with DeepSeek off) on a job description,
// without a browser. Prints the summary, the latest role's job-led bullets,
// and the keywords added to Skills.
//
//   node scripts/try-jd.mjs <jd.txt | jd.json> ["Job title"] ["Company"]
//
// A .json file may be the /fetch-jd response from the Worker ({ text }).
// Fetch a posting's text the way the Worker reads it:
//   curl -s -X POST https://resume-deepseek-proxy.morla-naveen1901.workers.dev/fetch-jd \
//     -H "Origin: http://localhost:8765" -H "Content-Type: application/json" \
//     --data '{"url":"<posting url>","jobTitle":"<title>","company":"<company>"}' > jd.json
//
// Uses master/naveen-morla.json (git-ignored, local only).
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const load = (name) => import(pathToFileURL(join(root, 'docs/js', name)).href);
const { buildLocalPlan, mirrorJobTitle, leadLatestRoleWithJd, addJdKeywords, scrubRecruiterNoise } = await load('tailor.js');
const { decideLayout, applyFormat, ONE_PAGE_JD_LEAD } = await load('layout-mode.js');
const { buildAtsReport, analyzeJd, stripRedFlags } = await load('ats.js');
const { polishPlan } = await load('polish.js');

const [file, title = '', company = ''] = process.argv.slice(2);
if (!file) {
  console.error('Usage: node scripts/try-jd.mjs <jd.txt | jd.json> ["Job title"] ["Company"]');
  process.exit(1);
}
const raw = readFileSync(file, 'utf8');
const text = file.endsWith('.json') ? JSON.parse(raw).text || '' : raw;
// The Worker puts the caller's job title on the first line the same way.
// The app keeps a posting's Red Flags list away from the keyword steps.
const jd = stripRedFlags(title ? `Job title: ${title}\n\n${text}` : text);
const master = JSON.parse(readFileSync(join(root, 'master/naveen-morla.json'), 'utf8'));

const report = buildAtsReport(master, jd);
const format = decideLayout({ jd, report, preference: 'auto' });
let plan = buildLocalPlan(master, jd, report);
plan = mirrorJobTitle(plan, master, jd);
plan = leadLatestRoleWithJd(plan, master, jd, format.pages === 1 ? { limit: ONE_PAGE_JD_LEAD } : {});
plan = addJdKeywords(plan, master, jd);
plan = applyFormat(plan, master, jd, format, report, { company });
plan = polishPlan(scrubRecruiterNoise(plan), master);

const latest = plan.experience[0] || { bullets: [] };
console.log(`Title: "${analyzeJd(jd).title}" | ${format.pages} page(s) | ATS score ${report.score ?? ''}`);
console.log(`\nSUMMARY\n${plan.summary.replace(/\*\*/g, '')}`);
console.log(`\nLATEST ROLE (first ${latest.jdLead || 0} written from the job)`);
for (const bullet of latest.bullets) console.log(`  - ${bullet.replace(/\*\*/g, '')}`);
for (const role of plan.experience.slice(1)) {
  console.log(`\n${role.id.toUpperCase()}`);
  for (const bullet of role.bullets) console.log(`  - ${bullet.replace(/\*\*/g, '')}`);
}
for (const project of plan.projects || []) {
  console.log(`\nPROJECT ${project.id}`);
  for (const bullet of project.bullets) console.log(`  - ${bullet.replace(/\*\*/g, '')}`);
}
console.log('\nSKILLS');
for (const group of plan.skills || []) console.log(`  ${group.label}: ${group.items.join(', ')}`);
const school = plan.education?.[0];
if (school) console.log(`\nEDUCATION ${school.degree}, ${school.school || school.institution}`);
console.log(`\nADDED TO SKILLS: ${(plan.addedKeywords || []).join(', ') || '(none)'}`);
console.log(`\nNOTES\n${(plan.notes || []).map((note) => `  - ${note}`).join('\n')}`);
