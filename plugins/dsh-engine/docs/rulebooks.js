// P04-W11 A0325：规则簿生成服务。从样本文书/文书类型一次生成规则簿草稿
// （question/column_name/prompt/format/category/severity/rationale/tags），草稿先
// 返回客户端预览/修改；确认后经 playbooks.publishRulebook 存为同一 tabular 模板
// （source=llm），确认后的列可被 run_playbook 消费。样本最多 80000 字符并在
// prompt 与结果中披露读取范围（未读范围显式标出）；中文列名沿 column_name 显式
// 字段（不按英文 6 词截断）；无可用 FAQ 报具名 502，LLM 非法/空结果不保存；
// unknown format 回 text 并带 formatWasUnknown 标记（明确可编辑）。来源登记见
// plugins/dsh-engine/PROVENANCE.md「docs 包 P04-W11」节。
import { randomUUID } from 'node:crypto'

const fail = (message, status = 400) => { const error = new Error(message); error.docsStatus = status; throw error }
const nowIso = () => new Date().toISOString()
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  ? Object.fromEntries(Object.entries(value))
  : null

/** 样本进入 prompt 的上限（A0325 差异原值）。 */
export const RULEBOOK_SAMPLE_MAX_CHARS = 80_000

/** case-access-ref rulebook.service.ts FORMATS 原值：8 种格式闭集。 */
export const FORMATS = ['text', 'bulleted_list', 'number', 'currency', 'yes_no', 'date', 'tag', 'percentage']

const SYSTEM_PROMPT = `You create legal compliance rulebooks for document review. Return ONLY valid JSON with this exact shape:
{
  "title": "Short rulebook title",
  "faqs": [
    {
      "question": "Human-readable compliance question ending with ?",
      "column_name": "Short tabular column name",
      "prompt": "Precise instruction for an AI legal reviewer checking the document.",
      "format": "text|bulleted_list|number|currency|yes_no|date|tag|percentage",
      "category": "Short category",
      "severity": "info|warning|error",
      "rationale": "Why this check matters",
      "tags": []
    }
  ]
}
Avoid duplicate checks. Prefer yes_no for binary compliance checks. Use text or bulleted_list when the answer needs detail.`

const text = (value, fallback = '') => (typeof value === 'string' && value.trim() ? value.trim() : fallback)

export function normalizeFormat(value) {
  const normalized = String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  const format = FORMATS.find(candidate => candidate === normalized);
  if (format) return format;
  if (normalized === 'boolean' || normalized === 'yes/no') return 'yes_no';
  if (normalized === 'list' || normalized === 'bullets') return 'bulleted_list';
  if (normalized === 'money' || normalized === 'monetary_amount') return 'currency';
  return 'text';
}

export function normalizeSeverity(value) {
  const normalized = String(value ?? '')
    .trim()
    .toLowerCase();
  if (['error', 'high', 'critical'].includes(normalized)) return 'error';
  if (normalized === 'warning' || normalized === 'medium') return 'warning';
  return 'info';
}

export function normalizeTags(value) {
  if (!Array.isArray(value)) return undefined;
  const tags = value
    .flatMap(tag => (typeof tag === 'string' && tag.trim() ? [tag.trim()] : []))
    .slice(0, 12);
  return tags.length > 0 ? tags : undefined;
}

function shortColumnName(question, index) {
  // 中文列名沿 column_name 显式字段（本函数只在模型未给列名时兜底）；
  // 中文无空格分词，split 结果不按英文 6 词截断，仅保留 70 字硬上限。
  const compact = question
    .replace(/\?+$/, '')
    .replace(/^(does|do|did|is|are|was|were|has|have|should|must|can)\s+/i, '')
    .trim();
  const words = compact.split(/\s+/).slice(0, 6).join(' ');
  if (!words) return `Check ${index + 1}`;
  return words.length > 70 ? `${words.slice(0, 67)}...` : words;
}

/** 逐条归一（parseDraft 原flatMap体）：unknown format 回 text 并带 formatWasUnknown。 */
export function toFaq(faq, index) {
  const entry = record(faq)
  const question = text(entry?.question);
  const prompt = text(entry?.prompt, question);
  if (!question || !prompt) return null;
  const rawFormat = String(entry?.format ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_')
  const knownFormat = FORMATS.includes(rawFormat)
  const tags = normalizeTags(entry?.tags)
  return {
    id: `rule-${Date.now()}-${index}`,
    question,
    column_name: text(entry?.column_name ?? entry?.columnName, shortColumnName(question, index)),
    prompt,
    format: knownFormat ? rawFormat : normalizeFormat(entry?.format),
    ...(knownFormat ? {} : { formatWasUnknown: true }),
    category: text(entry?.category, 'General'),
    severity: normalizeSeverity(entry?.severity),
    rationale: text(entry?.rationale),
    ...(tags ? { tags } : {}),
  };
}

export function parseDraft(raw, count) {
  const trimmed = raw
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const first = trimmed.indexOf('{');
  const last = trimmed.lastIndexOf('}');
  let payload
  try {
    payload = JSON.parse(first >= 0 && last > first ? trimmed.slice(first, last + 1) : trimmed)
  } catch (error) {
    fail(`模型返回的不是合法 JSON，规则簿未保存（${error.message}）`, 502)
  }
  const root = record(payload);
  const rawFaqs = root?.faqs;
  const faqs = Array.isArray(rawFaqs)
    ? rawFaqs.flatMap((value, index) => {
        const faq = toFaq(value, index)
        return faq ? [faq] : []
      })
    : [];
  return { title: text(root?.title), faqs: faqs.slice(0, count) };
}

export function columns(faqs) {
  return faqs.map((faq, index) => ({
    id: faq.id,
    index,
    name: faq.column_name,
    prompt: faq.prompt,
    format: faq.format,
    tags: faq.tags,
    width: 260,
    question: faq.question,
    category: faq.category,
    severity: faq.severity,
    rationale: faq.rationale,
  }));
}

export function createRulebooksService({ db, docs, docx, playbooks, completeViaPi }) {
  db.exec(`CREATE TABLE IF NOT EXISTS rulebook_drafts (
    id TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT '', document_type TEXT NOT NULL DEFAULT '',
    faqs_json TEXT NOT NULL DEFAULT '[]', sample_document_id TEXT, sample_revision INTEGER,
    sample_total_chars INTEGER NOT NULL DEFAULT 0, sample_used_chars INTEGER NOT NULL DEFAULT 0,
    source TEXT NOT NULL DEFAULT 'llm', consumed INTEGER NOT NULL DEFAULT 0,
    playbook_id TEXT, created_at TEXT NOT NULL)`)

  const draftOf = id => db.prepare('SELECT * FROM rulebook_drafts WHERE id=?').get(String(id || ''))

  async function generateRulebook(input, exec = {}) {
    const documentType = text(input?.documentType, '合同')
    const count = Number(input?.count)
    if (!Number.isSafeInteger(count) || count < 1 || count > 50) fail('规则簿条目数为 1–50（count）')
    const extraRequirements = text(input?.extraRequirements)
    const signal = exec?.signal

    // 样本读取走现 docx 固定 revision 读面：不存在即具名 404，不读取。
    let sample = null
    if (input?.sampleDocumentId) {
      const documentId = String(input.sampleDocumentId)
      const document = docs.getDocument(documentId)
      if (!document || document.deleted_at) fail('样本文书不存在', 404)
      const revision = input?.revision === undefined || input?.revision === null || input?.revision === ''
        ? document.revision : Number(input.revision)
      const read = await docx.read({ document_id: documentId, revision })
      const full = String(read.text || '')
      if (!full.trim()) fail('样本文书不含可读文本，无法作为规则簿样本', 404)
      const used = full.slice(0, RULEBOOK_SAMPLE_MAX_CHARS)
      sample = { id: documentId, revision, filename: document.title || documentId, text: used, total: full.length }
    }

    const sampleText = sample?.text.trim()
      ? `\n\nSample document filename: ${sample.filename}\n\nSample document text (characters 0-${sample.text.length} of ${sample.total} disclosed; beyond ${RULEBOOK_SAMPLE_MAX_CHARS} was NOT read):\n${sample.text}`
      : sample
        ? `\n\nSample document filename: ${sample.filename}\n\nNo extractable sample text was available. Generate from the document type and instructions.`
        : '\n\nNo sample document supplied. Generate from the document type and instructions only.';

    const title = `规则簿生成：${documentType}`
    const completed = await completeViaPi(`${SYSTEM_PROMPT}

Document type: ${documentType}
Desired number of compliance questions: ${count}
${extraRequirements ? `Extra user requirements:\n${extraRequirements}` : 'Extra user requirements: none'}${sampleText}

Generate reusable compliance questions for a tabular legal review of this document type. Each question must be suitable both as a human checklist item and as one tabular-review column. Focus on concrete checks a lawyer would want answered against the document text.`, title, signal)
    const draft = parseDraft(completed.text, count)
    if (draft.faqs.length === 0) fail('模型未返回可用的规则簿问题，规则簿未保存', 502)
    const id = randomUUID()
    db.prepare(`INSERT INTO rulebook_drafts (id, title, document_type, faqs_json, sample_document_id, sample_revision, sample_total_chars, sample_used_chars, source, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?)`)
      .run(id, draft.title || `${documentType} 合规规则簿`, documentType, JSON.stringify(draft.faqs),
        sample?.id ?? null, sample?.revision ?? null, sample?.total ?? 0, sample?.text.length ?? 0, 'llm', nowIso())
    return {
      ok: true, draftId: id, title: draft.title || `${documentType} 合规规则簿`,
      document_type: documentType,
      sample_document: sample ? { id: sample.id, filename: sample.filename, revision: sample.revision } : null,
      sample_range: { used: sample?.text.length ?? 0, total: sample?.total ?? 0 },
      faqs: draft.faqs,
      columns: columns(draft.faqs),
      source: 'llm',
      notice: '草稿未保存为规则库；请预览/修改问题、列名、prompt、format、tags、rationale 后确认保存。',
    }
  }

  function confirmRulebook(input) {
    const row = draftOf(input?.draftId)
    if (!row) fail('规则簿草稿不存在（生成返回的 draftId）', 404)
    if (row.consumed) fail('该草稿已确认保存过，请重新生成后再改再存', 409)
    // 用户预览/修改问题、prompt、format、tags、rationale 后逐条再归一。
    const edited = Array.isArray(input?.faqs) ? input.faqs : JSON.parse(row.faqs_json)
    const faqs = (Array.isArray(edited) ? edited : [])
      .map((value, index) => toFaq(value, index))
      .filter(Boolean)
      .slice(0, 50)
    if (!faqs.length) fail('确认内容不含可用条目，规则簿未保存', 502)
    const title = text(input?.title, row.title || '合规规则簿')
    const rules = faqs.map(faq => ({
      id: faq.id,
      name: faq.column_name,
      concept: faq.prompt,
      scope: 'clause',
      required: faq.severity === 'error',
      guidance: [faq.category !== 'General' ? `类别：${faq.category}` : '', faq.rationale].filter(Boolean).join('；'),
      standard: null, fallbacks: [], unacceptable: [], conditions: [], actions: [], sourceRefs: [],
    }))
    const rangeNote = Number(row.sample_used_chars) > 0
      ? `样本读取范围：0-${row.sample_used_chars} / ${row.sample_total_chars} 字符。`
      : '无样本，按文书类型生成。'
    const playbook = playbooks.publishRulebook({
      content: {
        name: title.slice(0, 200),
        description: `${row.document_type} 规则簿（source=llm，草稿 ${row.id}）。${rangeNote}`,
        representedParty: '', documentTypes: [row.document_type].filter(Boolean), jurisdictions: [],
        rules, topics: [],
      },
      columns_json: columns(faqs),
      sampleDocumentId: row.sample_document_id,
      sampleRevision: row.sample_revision,
      sourceRef: row.id,
      principal: input?.principal,
    })
    db.prepare('UPDATE rulebook_drafts SET consumed=1, playbook_id=? WHERE id=?').run(playbook.id, row.id)
    return { ok: true, playbook, faqs, columns: columns(faqs), source: 'llm' }
  }

  return { generateRulebook, confirmRulebook, parseDraft, columns }
}
