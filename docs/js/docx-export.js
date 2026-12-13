/**
 * DOCX export for Resume Studio.
 *
 * Plain one-column Word layout, matching the preview:
 *   US Letter, 0.5" margins (one page: 0.39" top/bottom), Times New Roman (two pages: Calibri),
 *   all black, 16pt bold name, 10pt bold upper-case headings with no rule,
 *   10pt body, bold key terms on two pages only, links that look like text,
 *   right tab at the 7.5" text edge.
 *
 * The function takes the `docx` namespace as an argument so the same
 * code runs in the browser (window.docx) and in Node tests.
 */
import { educationList, parseInlineMarkdown, skillSeparator } from './util.js';

const BODY = '000000';
// One page: Times New Roman, no bold inside sentences. Two pages: Calibri
// with bold key terms and wider spacing. Set per document in buildResumeDocx.
let FONT = 'Times New Roman';
const SIZE = 20; // 10pt body, headings, and titles
let BOLD_TERMS = false;
// Letter width (12240 twips) minus the 720-twip left and right margins.
const RIGHT_TAB = 10800;
const BULLET_REF = 'resume-bullets';

function runsFromMarked(TextRun, text, opts = {}) {
  const size = opts.size ?? SIZE;
  const color = opts.color ?? BODY;
  const boldAll = opts.bold ?? false;
  const italicAll = opts.italic ?? false;
  const underlineAll = opts.underline ?? false;
  const source = BOLD_TERMS ? String(text || '') : String(text || '').replace(/\*\*/g, '');
  return parseInlineMarkdown(source).map((seg) => new TextRun({
    text: seg.text,
    bold: boldAll || Boolean(seg.bold),
    italics: italicAll || seg.italic,
    underline: underlineAll ? {} : undefined,
    size,
    color,
    font: FONT,
  }));
}

function sectionHeading(docx, text, opts = {}) {
  const { Paragraph, TextRun } = docx;
  const extra = opts.extra || 0;
  return new Paragraph({
    pageBreakBefore: opts.pageBreakBefore ?? false,
    keepNext: true,
    spacing: {
      before: opts.pageBreakBefore ? 0 : (BOLD_TERMS ? 160 : 120) + extra,
      after: (BOLD_TERMS ? 30 : 20) + extra,
    },
    children: [
      new TextRun({
        text: text.toUpperCase(),
        bold: true,
        size: BOLD_TERMS ? 22 : SIZE,
        color: BODY,
        font: FONT,
      }),
    ],
  });
}

function bulletParagraph(docx, text, opts = {}) {
  const { Paragraph, TextRun } = docx;
  const extra = opts.extra || 0;
  return new Paragraph({
    numbering: { reference: BULLET_REF, level: 0 },
    spacing: { before: (BOLD_TERMS ? 16 : 6) + extra, after: (BOLD_TERMS ? 16 : 6) + extra },
    children: runsFromMarked(TextRun, text),
  });
}

function titleWithDate(docx, leftRuns, dates, opts = {}) {
  const { Paragraph, TextRun, Tab } = docx;
  const extra = opts.extra || 0;
  return new Paragraph({
    keepNext: true,
    // A literal tab character in a TextRun is not the same as a Word tab;
    // use the Tab component so the date lands on the right margin in Word,
    // Gmail previews, and Google Docs instead of sitting next to the title.
    tabStops: [{ type: 'right', position: RIGHT_TAB }],
    spacing: { before: (opts.before ?? (BOLD_TERMS ? 120 : 100)) + extra, after: (opts.after ?? (BOLD_TERMS ? 20 : 10)) + extra },
    children: [
      ...leftRuns,
      new TextRun({ children: [new Tab()], font: FONT }),
      new TextRun({ text: dates, size: SIZE, font: FONT, color: BODY }),
    ],
  });
}

function contactLine(docx, profile) {
  const { Paragraph, TextRun, ExternalHyperlink } = docx;
  const sep = '  |  ';
  const children = [];
  const add = (text) => children.push(new TextRun({ text, size: SIZE, font: FONT, color: BODY }));
  const parts = [profile.phone, profile.email].filter(Boolean);
  parts.forEach((part, index) => {
    if (index) add(sep);
    add(part);
  });
  for (const link of profile.links || []) {
    if (!link.label) continue;
    if (children.length) add(sep);
    // Still a link, but it looks like the rest of the line.
    const run = new TextRun({ text: link.label, size: SIZE, font: FONT, color: BODY });
    children.push(link.url ? new ExternalHyperlink({ link: link.url, children: [run] }) : run);
  }
  return new Paragraph({
    alignment: 'center',
    spacing: { after: 60 },
    children,
  });
}

function skillsParagraph(docx, group, opts = {}) {
  const { Paragraph, TextRun } = docx;
  const extra = opts.extra || 0;
  return new Paragraph({
    spacing: { before: 10 + extra, after: 10 + extra },
    children: [
      new TextRun({ text: `${group.label}: `, bold: true, size: SIZE, font: FONT, color: BODY }),
      new TextRun({ text: (group.items || []).join(skillSeparator(group)), size: SIZE, font: FONT, color: BODY }),
    ],
  });
}

function fillTwips(layout, page, paragraphCount) {
  const extraPt = Number(layout?.[page]?.extraPt) || 0;
  if (!extraPt || !paragraphCount) return 0;
  // Word's line metrics can be taller than the preview. Use only a small,
  // capped share of the measured fill so Word never gains a third page.
  const totalPt = Math.min(12, extraPt * 0.25);
  return Math.max(0, Math.round((totalPt / paragraphCount) * 20));
}

function buildNumbering(docx) {
  const { LevelFormat } = docx;
  return {
    config: [
      {
        reference: BULLET_REF,
        levels: [
          {
            level: 0,
            format: LevelFormat.BULLET,
            text: '•',
            alignment: 'left',
            style: {
              paragraph: { indent: { left: 340, hanging: 260 } },
            },
          },
        ],
      },
    ],
  };
}

export function buildResumeDocx(docx, master, tailored, opts = {}) {
  const {
    Document, Paragraph, TextRun, AlignmentType, ExternalHyperlink,
  } = docx;
  const data = tailored || master;
  // The tailored copy may leave links off ("don't include my LinkedIn").
  const profile = tailored?.profile || master.profile;
  const children = [];
  const layout = data.layout || {};
  const onePage = data.format?.pages === 1;
  FONT = onePage ? 'Times New Roman' : 'Calibri';
  BOLD_TERMS = !onePage;
  const grad = Boolean(data.format?.grad);
  const schools = educationList(data.education || master.education);
  const certs = data.certifications || (onePage ? [] : master.certifications || []);
  const pageOneParagraphs = 3
    + (data.experience || []).length
    + (data.experience || []).reduce((n, role) => n + (role.bullets || []).length, 0);
  const pageTwoParagraphs = 4
    + (data.projects || []).length
    + (data.projects || []).reduce((n, project) => n + (project.bullets || []).length, 0)
    + (data.skills || []).length
    + 2
    + ((data.certifications || master.certifications || []).length);
  const oneExtra = fillTwips(layout, 'page1', onePage ? pageOneParagraphs + pageTwoParagraphs : pageOneParagraphs);
  // One page: everything uses the page-one fill.
  const twoExtra = onePage ? oneExtra : fillTwips(layout, 'page2', pageTwoParagraphs);

  const pushEducation = (extra) => {
    children.push(sectionHeading(docx, 'EDUCATION', { extra }));
    for (const edu of schools) {
      // One line per degree: "**Degree**, School <tab> dates".
      const left = edu.degree
        ? [
          new TextRun({ text: edu.degree, bold: true, size: SIZE, font: FONT, color: BODY }),
          new TextRun({ text: `, ${edu.school || ''}`, size: SIZE, font: FONT, color: BODY }),
        ]
        : [new TextRun({ text: edu.school || '', bold: true, size: SIZE, font: FONT, color: BODY })];
      children.push(titleWithDate(docx, left, edu.dates || '', { before: onePage ? 50 : 70, after: 0, extra }));
      if (edu.coursework) {
        children.push(new Paragraph({
          spacing: { before: 8 + extra, after: 8 + extra },
          children: [new TextRun({ text: `Coursework: ${edu.coursework}`, size: SIZE, font: FONT, color: BODY })],
        }));
      }
    }
  };

  const pushSkills = (extra) => {
    children.push(sectionHeading(docx, 'SKILLS', { extra }));
    for (const group of data.skills || []) {
      children.push(skillsParagraph(docx, group, { extra }));
    }
  };

  // Name + contact
  children.push(new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { after: 40 },
    children: [new TextRun({
      text: profile.name,
      bold: true,
      size: 32,
      color: BODY,
      font: FONT,
    })],
  }));
  children.push(contactLine(docx, profile));

  // Summary under its section heading.
  children.push(sectionHeading(docx, 'SUMMARY', { extra: oneExtra }));
  children.push(new Paragraph({
    alignment: 'both',
    spacing: { before: 10 + oneExtra, after: 20 + oneExtra },
    children: runsFromMarked(TextRun, data.summary || ''),
  }));
  if (onePage && grad) pushEducation(oneExtra);
  // One page: Skills right under the summary. Two pages keep them on page 2,
  // so page 1 keeps its experience bullets.
  if (onePage) pushSkills(oneExtra);

  // Experience: "**Title**, Company <tab> dates"
  children.push(sectionHeading(docx, 'PROFESSIONAL EXPERIENCE', { extra: oneExtra }));
  for (const role of data.experience || []) {
    const masterRole = (master.experience || []).find((r) => r.id === role.id) || role;
    children.push(titleWithDate(
      docx,
      [
        new TextRun({ text: role.title || masterRole.title, bold: true, size: SIZE, font: FONT, color: BODY }),
        new TextRun({ text: `, ${role.company || masterRole.company}`, size: SIZE, font: FONT, color: BODY }),
      ],
      role.dates || masterRole.dates,
      { extra: oneExtra },
    ));
    for (const bullet of role.bullets || []) {
      children.push(bulletParagraph(docx, bullet, { extra: oneExtra }));
    }
  }

  // Projects (page 2): "**Name** | tech", the name still linking to the repo.
  if ((data.projects || []).length || !onePage) {
    children.push(sectionHeading(docx, 'PROJECTS', { pageBreakBefore: !onePage, extra: twoExtra }));
  }
  for (const project of data.projects || []) {
    const masterProject = (master.projects || []).find((p) => p.id === project.id) || project;
    const link = String(masterProject.link || masterProject.url || '').trim();
    const name = new TextRun({ text: masterProject.name, bold: true, size: SIZE, font: FONT, color: BODY });
    const titleRuns = [link ? new ExternalHyperlink({ link, children: [name] }) : name];
    const tech = project.tech || masterProject.tech;
    if (tech) {
      titleRuns.push(new TextRun({ text: ` | ${tech}`, size: SIZE, font: FONT, color: BODY }));
    }
    children.push(new Paragraph({
      keepNext: true,
      spacing: { before: (onePage ? 70 : 120) + twoExtra, after: (onePage ? 10 : 20) + twoExtra },
      children: titleRuns,
    }));
    for (const bullet of project.bullets || []) {
      children.push(bulletParagraph(docx, bullet, { extra: twoExtra }));
    }
  }

  if (!onePage) pushSkills(twoExtra);

  // Education (grad roles on one page show it under the summary instead)
  if (!(onePage && grad)) pushEducation(twoExtra);

  // Certifications
  if (certs.length) {
    children.push(sectionHeading(docx, 'CERTIFICATIONS', { extra: twoExtra }));
    for (const cert of certs) {
      const text = cert.org ? `${cert.org}: ${cert.items}` : cert.items;
      children.push(bulletParagraph(docx, text, { extra: twoExtra }));
    }
  }

  const doc = new Document({
    creator: profile.name,
    title: opts.title || `${profile.name} — Resume`,
    description: 'ATS-friendly resume tailored from a master resume.',
    subject: opts.subject || 'Resume',
    keywords: opts.keywords || '',
    styles: {
      default: {
        document: {
          run: { font: FONT, color: BODY },
          paragraph: { spacing: { after: 0 } },
        },
      },
    },
    numbering: buildNumbering(docx),
    sections: [
      {
        properties: {
          page: {
            size: { width: 12240, height: 15840 },
            // One page: 0.39" top / bottom, so the name sits higher.
            margin: onePage
              ? { top: 560, right: 720, bottom: 560, left: 720 }
              : { top: 720, right: 720, bottom: 720, left: 720 },
          },
        },
        children,
      },
    ],
  });
  return doc;
}

export async function createDocxBlob(docx, master, tailored, opts = {}) {
  const doc = buildResumeDocx(docx, master, tailored, opts);
  return docx.Packer.toBlob(doc);
}
