/**
 * Chronology DOCX serialization + export formatting + export contract（三件合一）。
 *
 * 来源：ooxml-redline（GPL-3.0，20261206_克隆）三件 TS→JS 合并转写（P07-W03/A1137）：
 * ① services/ingest/src/chronology-docx.ts（199 行）：chronologyDocx 主序列化；
 * ② ooxmlRedline/lib/chronology-export-format.ts（192 行）：chronologyExportDate/
 *    chronologyExportQualifications/chronologyExportEventNotes/
 *    chronologyExportCoverageNotes 等格式化逐函数保留；
 * ③ ooxmlRedline/lib/chronology-export.ts（45 行）：validChronologyExportRequest 与
 *    CHRONOLOGY_EXPORT_ORIGIN 等契约常量并入本模块。
 * 适配：只格式化服务端投影快照（无模型调用/无源推断）；中文标题/字体沿本插件
 * docs legal profile 规范（正文 11pt/标题黑体族，CJK 不缺字：docx 样式缺省字体
 * 换 SimSun 兜底，西文/数字保持原 Calibri 同尺寸行距）；Word 生成算法不重造
 * （docx 依赖版本见 docs/package.json）。逐函数对应见 PROVENANCE.md P07-W03 节。
 */
import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  HeadingLevel,
  Packer,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
} from 'docx'

// ── ③ 契约（ooxmlRedline/lib/chronology-export.ts） ──

/** Export is a dated view of saved entries. Proposal text is never an event. */

/** This identifies derived work, never authority to read or amend a matter. */
export const CHRONOLOGY_EXPORT_PROPERTY = 'doc.haus.origin'
export const CHRONOLOGY_EXPORT_ORIGIN = 'chronology-snapshot-v1'
export const CHRONOLOGY_EXPORT_LABEL = 'Chronology export snapshot'

export function validChronologyExportRequest(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const input = value
  if (
    !Number.isSafeInteger(input.expectedRevision) ||
    input.expectedRevision < 0 ||
    !['all-visible', 'filtered'].includes(input.scope) ||
    typeof input.includeHidden !== 'boolean'
  )
    return false
  if (input.scope === 'all-visible') return input.eventIds === undefined
  return (
    Array.isArray(input.eventIds) &&
    input.eventIds.length <= 50_000 &&
    input.eventIds.every((id) => typeof id === 'string' && id.length > 0 && id.length <= 1000) &&
    new Set(input.eventIds).size === input.eventIds.length
  )
}

// ── ② 格式化（ooxmlRedline/lib/chronology-export-format.ts） ──

const unique = (values) => [...new Set(values.filter(Boolean))]
const months = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

/** Only these explicit calendar spellings are equivalent; source prose is never inferred away. */
function calendarDate(value) {
  const parts = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(value)
  if (!parts) return { label: value, forms: [value] }
  const [, year, month, day] = parts
  if (!month) return { label: year, forms: [value] }
  const name = months[Number(month) - 1]
  if (!name) return { label: value, forms: [value] }
  const short = name.slice(0, 3)
  if (!day) return { label: `${short} ${year}`, forms: [value, `${short} ${year}`, `${name} ${year}`] }
  const parsed = new Date(0)
  parsed.setUTCFullYear(Number(year), Number(month) - 1, Number(day))
  if (parsed.getUTCMonth() !== Number(month) - 1 || parsed.getUTCDate() !== Number(day))
    return { label: value, forms: [value] }
  return {
    label: `${Number(day)} ${short} ${year}`,
    forms: [
      value,
      `${Number(day)} ${short} ${year}`,
      `${day} ${short} ${year}`,
      `${Number(day)} ${name} ${year}`,
      `${day} ${name} ${year}`,
    ],
  }
}

function dateDetails(date) {
  return [
    date.rangeKind ? (date.rangeKind === 'duration' ? 'Known period' : 'Uncertain date range') : '',
    date.time
      ? `Time: ${date.time}${date.timezone ? ` ${date.timezone}` : ' (timezone not supplied)'}`
      : date.timezone
        ? `Timezone: ${date.timezone}`
        : '',
    date.qualifier ?? '',
    date.anchorFreshness && date.anchorFreshness !== 'current'
      ? `Date anchor ${date.anchorFreshness}: ${date.anchorIssue ?? 'check the supporting source'}`
      : '',
  ]
}

export function chronologyExportDate(date) {
  const start = date.start ? calendarDate(date.start) : { label: 'Undated', forms: ['Undated'] }
  const end = date.end && date.end !== date.start ? calendarDate(date.end) : undefined
  const period = `${start.label}${end ? ` to ${end.label}` : ''}`
  const forms = end ? start.forms.flatMap((from) => end.forms.map((to) => `${from} to ${to}`)) : start.forms
  const comparable = (value) => value.trim().toLowerCase()
  const originalIsCalendar = forms.some((form) => comparable(form) === comparable(date.original))
  const precision = {
    exact: '',
    approximate: 'Approximate',
    month: 'Month only',
    year: 'Year only',
    ambiguous: 'Ambiguous date',
    relative: 'Relative date',
    undated: date.start ? 'Recorded as undated' : '',
  }[date.precision]
  return unique([period, originalIsCalendar ? '' : date.original, precision, ...dateDetails(date)]).join(' · ')
}

/** Evidence notes retain the normalized values and original expression without compacting either. */
function fullDate(date) {
  const period = date.start ? `${date.start}${date.end && date.end !== date.start ? ` to ${date.end}` : ''}` : 'Undated'
  return unique([
    period,
    date.original !== period ? date.original : '',
    date.precision !== 'exact' ? `Date precision: ${date.precision}` : '',
    ...dateDetails(date),
  ]).join('; ')
}

export function chronologyExportQualifications(event) {
  return unique([
    event.reviewed ? 'Reviewed' : 'Unreviewed',
    event.hidden ? 'Hidden entry explicitly included' : '',
    event.key ? 'Key event' : '',
    event.disputed ? 'Conflict or dispute' : '',
    event.origin === 'manual' ? 'Manual entry' : '',
    event.lawyerEdited ? 'Edited by lawyer' : '',
    !event.accounts.length ? 'Source not supplied' : '',
    ...event.accounts.flatMap((account) => [
      `Privilege: ${account.privilege}`,
      account.status !== 'reported' ? `${account.status} event, not confirmation it occurred` : '',
      !account.evidence.length ? 'Account has no supporting source' : '',
      ...account.evidence.flatMap((evidence) => [
        evidence.freshness !== 'current' || !evidence.verified
          ? `Source support ${evidence.freshness === 'current' ? 'unverified' : evidence.freshness}`
          : '',
        evidence.provenance === 'supplied-chronology' ? 'Supplied chronology account' : '',
      ]),
    ]),
  ])
}

function dateNotes(date) {
  return [
    `Date: ${fullDate(date)}`,
    ...(date.documentDate ? [`Document date: ${date.documentDate}`] : []),
    ...(date.relative
      ? [
          `Relative expression: ${date.relative.expression}`,
          `Anchor: ${date.relative.anchorDocument}${date.relative.anchorDate ? ` dated ${date.relative.anchorDate}` : ''}${date.relative.anchorVersion ? ` (version ${date.relative.anchorVersion})` : ''}`,
          ...(date.relative.calculation ? [`Calculation: ${date.relative.calculation}`] : []),
          `Interpretation: ${date.relative.interpretation ?? 'not recorded'}`,
        ]
      : []),
    ...(date.correction
      ? [
          `Date corrected by ${date.correction.actor} at ${new Date(date.correction.at).toISOString()}; original: ${fullDate(date.correction.original)}`,
        ]
      : []),
  ]
}

function note(text, options = {}) {
  return { text, ...options }
}

export function chronologyExportEventNotes(event) {
  return [
    ...dateNotes(event.date).map((text) => ({ text })),
    note(chronologyExportQualifications(event).join('; ')),
    ...(event.detail ? [note(event.detail)] : []),
    ...(event.disputed ? [note(`Dispute: ${event.dispute || 'No explanation recorded'}`)] : []),
    ...(event.note ? [note(`Lawyer note: ${event.note}`)] : []),
    ...(event.reviewedAt
      ? [
          note(
            `Review recorded at ${new Date(event.reviewedAt).toISOString()}${event.reviewedBy ? ` by ${event.reviewedBy}` : ''}`,
          ),
        ]
      : []),
    ...(event.original
      ? [
          note(`Original entry: ${event.original.title}`),
          note(event.original.detail),
          note(`Original date: ${fullDate(event.original.date)}`),
        ]
      : []),
    ...event.accounts.flatMap((account, accountIndex) => [
      note(`Account ${accountIndex + 1}: ${account.title}`, { bold: true }),
      ...(account.attribution ? [note(`Attribution: ${account.attribution}`)] : []),
      note(account.detail),
      ...dateNotes(account.date).map((text) => ({ text })),
      note(`Status: ${account.status}; privilege: ${account.privilege}; significance: ${account.significance}`),
      ...(account.people.length ? [note(`People: ${account.people.join(', ')}`)] : []),
      ...account.gaps.map((gap) => note(`Gap: ${gap}`)),
      ...(!account.evidence.length ? [note('No supporting source supplied for this account.')] : []),
      ...account.evidence.flatMap((evidence) => [
        note(`Source: ${evidence.documentName}${evidence.section ? ` — ${evidence.section}` : ''}`, { bold: true }),
        note(
          `Version: ${evidence.version}; support: ${evidence.verified ? 'text matched' : 'unverified'}; freshness: ${evidence.freshness}; origin: ${evidence.provenance === 'source' ? 'source document' : 'supplied chronology'}`,
        ),
        ...(evidence.issue ? [note(`Source qualification: ${evidence.issue}`)] : []),
        note(
          evidence.verified && evidence.freshness === 'current' && evidence.excerpt
            ? `Excerpt: “${evidence.excerpt}”`
            : 'Excerpt omitted because current verified source text is unavailable.',
        ),
      ]),
    ]),
  ]
}

export function chronologyExportCoverageNotes(coverage) {
  return [
    note(coverage.documentName, { bold: true }),
    note(
      `Status: ${coverage.status}; sections processed: ${coverage.processedSections.length} of ${coverage.sections}; entries found: ${coverage.events}; text extracted: ${coverage.textExtracted ? 'yes' : 'no'}; currently uploaded: ${coverage.uploaded ? 'yes' : 'no'}.`,
    ),
    note(
      `Version: ${coverage.version}${coverage.suppliedChronology ? '; supplied chronology, not independent corroboration' : ''}`,
    ),
    ...coverage.issues.map((issue) => note(`Coverage qualification: ${issue}`)),
  ]
}

// ── ① DOCX 序列化（services/ingest/src/chronology-docx.ts） ──

// A4 portrait, one-inch margins; notes carry full accounts so table rows stay readable.
const PAGE = { width: 11906, height: 16838, margin: 1440 }
const WIDTHS = [1800, 4526, 2700]
const safe = (text) => text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
const paragraph = (text, options = {}) =>
  new Paragraph({
    spacing: { after: 100 },
    children: safe(text)
      .split(/\r\n|\n|\r/)
      .map((line, i) => new TextRun({ text: line, break: i ? 1 : undefined, ...options })),
  })
const heading = (text, level = HeadingLevel.HEADING_1) =>
  new Paragraph({ heading: level, children: [new TextRun({ text: safe(text), color: '000000' })], keepNext: true })

/** Serialize only the authoritative, access-projected snapshot. No model call or source inference. */
export async function chronologyDocx(snapshot) {
  const cell = (index, lines, header = false, eventCell = false) =>
    new TableCell({
      width: { size: WIDTHS[index], type: WidthType.DXA },
      verticalAlign: VerticalAlign.CENTER,
      margins: { top: 110, bottom: 110, left: 120, right: 120 },
      shading: header ? { type: ShadingType.CLEAR, fill: 'EDEDED', color: 'auto' } : undefined,
      children: lines.map((line, i) =>
        paragraph(line, {
          bold: header || (eventCell && i === 0),
          size: eventCell && i > 0 ? 18 : 20,
          color: eventCell && i > 0 ? '595959' : '000000',
        }),
      ),
    })
  const border = { style: BorderStyle.SINGLE, size: 4, color: 'D9D9D9' }
  const table = new Table({
    width: { size: WIDTHS.reduce((a, b) => a + b, 0), type: WidthType.DXA },
    layout: TableLayoutType.FIXED,
    columnWidths: WIDTHS,
    borders: {
      top: border,
      bottom: border,
      left: border,
      right: border,
      insideHorizontal: border,
      insideVertical: border,
    },
    rows: [
      new TableRow({
        tableHeader: true,
        children: ['Date', 'Event', 'Source'].map((text, i) => cell(i, [text], true)),
      }),
      ...snapshot.events.map(
        (event, i) =>
          new TableRow({
            cantSplit: true,
            children: [
              cell(0, [chronologyExportDate(event.date)]),
              cell(1, [`${i + 1}. ${event.title}`, chronologyExportQualifications(event).join('; ')], false, true),
              cell(
                2,
                unique(
                  event.accounts.flatMap((account) =>
                    account.evidence.map(
                      (evidence) => `${evidence.documentName}${evidence.section ? ` — ${evidence.section}` : ''}`,
                    ),
                  ),
                ).concat(event.accounts.some((account) => account.evidence.length) ? [] : ['Source not supplied'], [
                  `Evidence notes ${i + 1}`,
                ]),
              ),
            ],
          }),
      ),
    ],
  })
  const notes = snapshot.events.flatMap((event, i) => [
    heading(`${i + 1} ${event.title}`, HeadingLevel.HEADING_2),
    ...chronologyExportEventNotes(event).map(({ text, ...options }) => paragraph(text, options)),
  ])
  const document = new Document({
    creator: 'Juscite',
    title: safe(`Chronology ${snapshot.title}`),
    description: 'Dated snapshot of saved chronology entries; derived work product, not independent source evidence.',
    customProperties: [{ name: CHRONOLOGY_EXPORT_PROPERTY, value: CHRONOLOGY_EXPORT_ORIGIN }],
    styles: {
      default: {
        document: {
          // 中文不缺字：缺省 run 字体给 CJK 可用族兜底（docs legal profile 同口径：
          // 西文数字保持原尺寸/行距；SimSun 在中文 Windows 恒在，docx font 按名引用）。
          run: { font: 'SimSun', size: 22, color: '000000' },
          paragraph: { spacing: { after: 120, line: 276 } },
        },
      },
      paragraphStyles: [
        {
          id: 'Title',
          name: 'Title',
          basedOn: 'Normal',
          run: { size: 38, bold: true, color: '000000' },
          paragraph: { spacing: { after: 220 }, keepNext: true },
        },
        {
          id: 'Heading1',
          name: 'heading 1',
          basedOn: 'Normal',
          next: 'Normal',
          run: { size: 28, bold: true, color: '000000' },
          paragraph: { spacing: { before: 260, after: 140 }, keepNext: true },
        },
        {
          id: 'Heading2',
          name: 'heading 2',
          basedOn: 'Normal',
          next: 'Normal',
          run: { size: 24, bold: true, color: '000000' },
          paragraph: { spacing: { before: 220, after: 100 }, keepNext: true },
        },
      ],
    },
    sections: [
      {
        properties: {
          page: {
            size: { width: PAGE.width, height: PAGE.height },
            margin: { top: PAGE.margin, bottom: PAGE.margin, left: PAGE.margin, right: PAGE.margin },
          },
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                children: [
                  new TextRun({ text: 'Chronology snapshot · ', size: 18 }),
                  new TextRun({ children: [PageNumber.CURRENT], size: 18 }),
                ],
              }),
            ],
          }),
        },
        children: [
          new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun('Chronology')] }),
          paragraph(snapshot.title, { bold: true, size: 26 }),
          paragraph(
            `Snapshot ${new Date(snapshot.snapshotAt).toISOString()} · chronology revision ${snapshot.revision}`,
          ),
          paragraph(
            `${snapshot.events.length} of ${snapshot.totalEvents} saved entries. Scope: ${snapshot.scope === 'filtered' ? 'current filtered selection' : 'all visible entries'}${snapshot.includeHidden ? ', with hidden entries explicitly included' : '; hidden entries excluded'}. Ordered earliest first; undated entries follow.`,
          ),
          paragraph(
            'This is derived chronology work product. Review status records review of an entry, not a finding that its account is true. Scheduled or required events do not establish that they occurred. Evidence notes and source coverage form part of this snapshot.',
          ),
          ...snapshot.warnings.map((warning) => paragraph(warning)),
          heading('Chronology entries'),
          ...(snapshot.events.length ? [table] : [paragraph('No saved entries match this selection.')]),
          heading('Evidence notes'),
          ...notes,
          heading('Source coverage'),
          paragraph(
            'Coverage describes chronology processing of matter sources at the snapshot time, including sources with no selected entry. Complete processing does not establish completeness or accuracy of the events.',
          ),
          ...snapshot.coverage.flatMap((coverage) =>
            chronologyExportCoverageNotes(coverage).map(({ text, ...options }) => paragraph(text, options)),
          ),
          ...(!snapshot.coverage.length ? [paragraph('No source coverage is recorded.')] : []),
        ],
      },
    ],
  })
  return Packer.toBuffer(document)
}
