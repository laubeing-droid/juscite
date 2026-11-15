/**
 * F2 学习迭代六命令 (ROADMAP B5; feature-checklist §F2:
 * learning-iteration:status/list/get/queue/cancel/rollback).
 *
 * The original implementation lived in the Electron shell main process
 * (juscite-Kun版 out/main/index.cjs class LearningIterationRuntime, extracted
 * 2026-11-16): the shell collected changed sources through the runtime HTTP
 * face, ran the analysis turn on a dedicated "[Learning iteration]" thread,
 * validated the model result, published memories/skills/knowledge notes with
 * a rollback manifest, and wrote per-run records (manifest.json + REPORT.md).
 * THIS port keeps every gate, quota, marker and rollback semantics of that
 * logic but runs IN the runtime process - the sources are read straight off
 * the same single-writer stores the HTTP faces serve (真 C2 知识库 /
 * FileMemoryStore / SkillCatalog), and the analysis turn rides the real
 * TurnManager pipeline (guardrails, events ledger, delegate) exactly like a
 * user turn.
 *
 * In-process substitutions (documented, not degradations):
 *  - shell `runtimeRequest("/v1/threads...")`   -> Store reads (toContract
 *    shapes) - same wire fields the extraction helpers consume;
 *  - shell memory HTTP calls                    -> FileMemoryStore calls
 *    (origin:'learning-iteration' + sourceIterationId ride MemoryCreateRequest,
 *    audit named-caliber-1.md §C1 记录形状行);
 *  - shell knowledge HTTP calls                 -> FileKnowledgeStore calls
 *    (write/read/delete/extract-text/sync - the real C2 managed root);
 *  - shell listGuiSkills/readGuiSkillFile       -> sharedSkillCatalog() (D2
 *    same-source truth; native-source skills are the protected set);
 *  - shell desktop idle/compliance busy checks  -> real compliance task rows +
 *    running-turn rows only. Desktop input idle is unknowable from this
 *    process, so the AUTOMATIC 5-min tick is armed only when
 *    JUSCITE_LEARNING_AUTOTICK=1 (standalone-driver mode). The shipped shell
 *    keeps driving its own copy of this runtime against the runtime HTTP
 *    faces; queue()/cancel() here are the explicit command path and never
 *    double-run with the automatic tick (forceRun skips the busy gate).
 *  - uploaded-file/generated-file source families are structurally ported:
 *    attachment content needs the attachments face (C4/ROADMAP B6 - absent ->
 *    the family contributes zero sources, the original `!response.ok ->
 *    continue` behavior), generated files scan real file_change tool items of
 *    each thread's own workspace with the same containment guards.
 *
 * Records live under <dataDir>/learning-iterations/ (runs/<runId>/manifest.json
 * + REPORT.md + INPUT.md + MODEL_OUTPUT*.txt + rollback/skills/, state.json).
 */
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, realpath, rename, rm, stat, cp, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { basename, join, resolve, dirname, relative, sep, isAbsolute, extname } from 'node:path';
import type { Store } from '../store/db.js';
import type { TurnManager } from '../delegate/turn-manager.js';
import type { FileKnowledgeStore } from '../knowledge/knowledge-store.js';
import type { FileMemoryStore } from '../memory/memory-store.js';
import type { MemoryCategory, MemoryRecord, MemoryScope, MemoryUpdateRequest } from '../memory/contracts.js';
import { RuntimeApiError } from '../contract/types.js';
import { defaultSkillConfig, sharedSkillCatalog, skillsDisabledByConfig } from '../tools/skill-catalog.js';

// ---------------------------------------------------------------------------
// constants (original shell values, unchanged)
// ---------------------------------------------------------------------------

const POLL_INTERVAL_MS = 5 * 60_000;
const TURN_TIMEOUT_MS = 4 * 60_000;
const MAX_MODEL_RESULT_ATTEMPTS = 2;
const MAX_SOURCE_CHARS = 120_000;
const MAX_THREADS = 40;
const MAX_KNOWLEDGE_FILES = 12;
const MAX_THREAD_FILES = 16;
const MAX_MEMORY_AND_SKILLS = 60;
const MAX_SINGLE_SOURCE_CHARS = 20_000;
const MAX_USER_MESSAGE_CHARS = 6_000;
const MAX_REPORT_MARKDOWN_CHARS = 8_000;
const MAX_MEMORY_PROPOSALS = 20;
const MAX_SKILL_PROPOSALS = 5;
const MAX_KNOWLEDGE_NOTE_PROPOSALS = 8;
const MAX_REJECTED_PROPOSALS = 30;
const MAX_LEARNING_NOTE_CHARS = 30_000;
const MAX_LOCAL_FILE_BYTES = 25 * 1024 * 1024;
const LEARNING_EXTRACTABLE_EXTENSIONS = new Set(['.pdf', '.docx', '.doc']);
const LEARNING_THREAD_TITLE_PREFIX = '[Learning iteration]';
const LEARNING_KNOWLEDGE_ROOT = '学习沉淀';
const LEARNING_KNOWLEDGE_MARKER = '<!-- juscite-learning-artifact -->';
const RESULT_BEGIN = 'BEGIN_LEARNING_RESULT';
const RESULT_END = 'END_LEARNING_RESULT';
const AUTOMATIC_MEMORY_CATEGORIES = new Set(['profile', 'preference', 'workflow', 'project']);
const PLAIN_TEXT_EXTENSIONS = new Set([
  '.md', '.markdown', '.txt', '.json', '.jsonl', '.csv', '.tsv', '.yaml', '.yml', '.html', '.xml',
]);

export interface LearningCounts {
  sources: number;
  threads: number;
  knowledgeFiles: number;
  uploadedFiles: number;
  generatedFiles: number;
  memoriesCreated: number;
  memoriesUpdated: number;
  memoriesDisabled: number;
  skillsCreated: number;
  skillsUpdated: number;
  knowledgeNotesCreated: number;
  knowledgeNotesUpdated: number;
  rejected: number;
}

const EMPTY_COUNTS: LearningCounts = {
  sources: 0,
  threads: 0,
  knowledgeFiles: 0,
  uploadedFiles: 0,
  generatedFiles: 0,
  memoriesCreated: 0,
  memoriesUpdated: 0,
  memoriesDisabled: 0,
  skillsCreated: 0,
  skillsUpdated: 0,
  knowledgeNotesCreated: 0,
  knowledgeNotesUpdated: 0,
  rejected: 0,
};

export function learningDisabledByConfig(env: NodeJS.ProcessEnv = process.env): boolean {
  const value = (env.JUSCITE_LEARNING_ITERATION ?? '').trim().toLowerCase();
  return value === 'off' || value === '0' || value === 'false';
}

// ---------------------------------------------------------------------------
// model-result / validation types (original shapes)
// ---------------------------------------------------------------------------

interface MemoryProposal {
  action: string;
  id?: string;
  content?: string;
  scope?: string;
  category?: string;
  recallPolicy?: string;
  tags?: string[];
  confidence?: number;
  explicitCorrection?: boolean;
  evidence?: EvidenceItem[];
}

interface SkillTest {
  prompt: string;
  expected: string;
  reason?: string;
  passed: boolean;
}

interface SkillProposal {
  action?: string;
  id?: string;
  name?: string;
  description?: string;
  skillMarkdown?: string;
  tests?: unknown[];
  evidence?: EvidenceItem[];
}

interface KnowledgeNoteProposal {
  action?: string;
  path?: string;
  title?: string;
  summary?: string;
  content?: string;
  evidence?: EvidenceItem[];
}

interface EvidenceItem {
  sourceKey: string;
  note?: string;
}

export interface LearningModelResult {
  title: string;
  summary: string;
  reportMarkdown: string;
  memories: MemoryProposal[];
  skills: SkillProposal[];
  knowledgeNotes: KnowledgeNoteProposal[];
  rejected: { title: string; reason: string }[];
}

export interface LearningRunSummary {
  id: string;
  title: string;
  displayName: string;
  status: string;
  startedAt: string;
  finishedAt: string;
  reportPath: string;
  canRollback: boolean;
  counts: LearningCounts;
  rolledBackAt?: string;
}

interface RollbackMemoryOp {
  action: 'delete-created' | 'restore';
  id: string;
  before?: MemoryRecord;
  afterHash: string;
}
interface RollbackSkillOp {
  action: 'delete-created' | 'restore';
  id: string;
  targetPath: string;
  backupPath?: string;
  afterHash: string;
}
interface RollbackKnowledgeOp {
  action: 'delete-created' | 'restore';
  path: string;
  beforeContent?: string;
  afterHash: string;
}
interface RollbackPlan {
  memories: RollbackMemoryOp[];
  skills: RollbackSkillOp[];
  knowledge: RollbackKnowledgeOp[];
}

export interface LearningManifest {
  version: number;
  summary: LearningRunSummary;
  sourceHashes: Record<string, string>;
  rollback: RollbackPlan;
  modelResult?: LearningModelResult;
}

interface LearningSource {
  key: string;
  kind: 'thread' | 'memory' | 'knowledge' | 'skill' | 'uploaded-file' | 'generated-file' | 'process';
  title: string;
  fingerprint: string;
  content: string;
  metadata: Record<string, unknown>;
}

interface LearningState {
  version: number;
  sourceHashes: Record<string, string>;
  lastSuccessfulAt: string;
  lastCheckedAt: string;
  lastLocalDay: string;
  lastRetryAt: string;
  retryCount: number;
  baselineComplete: boolean;
  baselineProcessed: number;
  baselineRemaining: number;
  pendingRunId: string;
}

function defaultState(): LearningState {
  return {
    version: 1,
    sourceHashes: {},
    lastSuccessfulAt: '',
    lastCheckedAt: '',
    lastLocalDay: '',
    lastRetryAt: '',
    retryCount: 0,
    baselineComplete: false,
    baselineProcessed: 0,
    baselineRemaining: 0,
    pendingRunId: '',
  };
}

export class LearningPausedError extends Error {
  constructor() {
    super('检测到新的用户活动，学习迭代已暂停。');
    this.name = 'LearningPausedError';
  }
}
export class LearningCancelledError extends Error {
  constructor() {
    super('学习迭代已取消。');
    this.name = 'LearningCancelledError';
  }
}

function isRecoverableLearningRuntimeError(error: unknown): boolean {
  const message = errorMessage(error);
  return /(?:fetch failed|Runtime restarted before this turn completed|ECONNRESET|ECONNREFUSED|socket hang up|network (?:error|failure|failed)|connection (?:reset|refused)|aborted due to timeout|timed? ?out)/i.test(message);
}

function shouldReportLearningIterationError(error: unknown): boolean {
  const message = errorMessage(error);
  return !(
    /(?:insufficient balance|余额不足|配额.*耗尽|HTTP\s*402)/i.test(message)
    || /configure a model API key|sign in to ChatGPT/i.test(message)
    || /memory confidence must be at least/i.test(message)
    || /学习结果不是有效 JSON|not valid JSON|Unexpected token|Unexpected non-whitespace character after JSON/i.test(message)
    || isRecoverableLearningRuntimeError(error)
  );
}

const SOURCE_CHAR_RESERVES: Record<LearningSource['kind'], number> = {
  thread: 45_000,
  memory: 8_000,
  knowledge: 24_000,
  skill: 8_000,
  'uploaded-file': 16_000,
  'generated-file': 16_000,
  process: 8_000,
};

// ---------------------------------------------------------------------------
// small helpers (original semantics)
// ---------------------------------------------------------------------------

const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error));

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseJsonObject(body: unknown): Record<string, unknown> | null {
  if (isRecord(body)) return body;
  if (typeof body === 'string') {
    try {
      const parsed: unknown = JSON.parse(body);
      return isRecord(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  return null;
}

function singleLine(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim().replace(/:/g, ' -');
}

function hashText(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}
const hashJson = (value: unknown): string => hashText(JSON.stringify(value));

async function hashDirectory(root: string): Promise<string> {
  const entries = await readdir(root, { withFileTypes: true });
  const parts: string[] = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const entryPath = join(root, entry.name);
    if (entry.isDirectory()) parts.push(`${entry.name}:${await hashDirectory(entryPath)}`);
    else if (entry.isFile()) parts.push(`${entry.name}:${hashText(await readFile(entryPath, 'utf8').catch(() => ''))}`);
  }
  return hashText(parts.join('\n'));
}

async function atomicJsonWrite(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temp = `${path}.${randomUUID()}.tmp`;
  await writeFile(temp, JSON.stringify(value, null, 2), 'utf8');
  await rename(temp, path);
}

function localDay(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function nextLocalDayStart(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1);
}

function buildRunId(date: Date): string {
  return `${localDay(date)}-${String(date.getHours()).padStart(2, '0')}${String(date.getMinutes()).padStart(2, '0')}-${randomUUID().slice(0, 8)}`;
}

function validateRunId(id: string): string {
  const value = id.trim();
  if (!/^[a-zA-Z0-9._-]{1,128}$/.test(value)) {
    throw new RuntimeApiError('validation_error', '无效的学习迭代记录 id。', 400);
  }
  return value;
}

function normalizeTitle(value: string): string {
  const title = value.replace(/^#+\s*/, '').replace(/[\r\n]+/g, ' ').trim().slice(0, 40);
  return title || '学习迭代报告';
}

function formatDateTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function retryIsDue(state: LearningState, now: Date): boolean {
  const last = Date.parse(state.lastRetryAt);
  if (!Number.isFinite(last)) return true;
  const delay = state.retryCount <= 1 ? 30 * 60_000 : 2 * 60 * 60_000;
  return now.getTime() - last >= delay;
}

function normalizeLearningCounts(counts: unknown): LearningCounts {
  return { ...EMPTY_COUNTS, ...(isRecord(counts) ? (counts as unknown as LearningCounts) : {}) };
}

function redactSecrets(content: string): string {
  return content
    .replace(/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/gi, '[REDACTED PRIVATE KEY]')
    .replace(/\b(?:sk|pk|api)[-_][A-Za-z0-9]{16,}\b/gi, '[REDACTED TOKEN]')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{12,}\b/gi, 'Bearer [REDACTED]')
    .replace(/\bAKIA[A-Z0-9]{16}\b/g, '[REDACTED AWS KEY]')
    .replace(/(?:api[_\s-]?key|token|client[_\s-]?secret|secret|password|passwd|密码|口令|密钥|秘钥|验证码|verification\s*code)\s*(?:[:=：]|是|为)\s*\S+/gi, '[REDACTED CREDENTIAL]');
}

function clipSource(content: string): string {
  return redactSecrets(content).slice(0, MAX_SINGLE_SOURCE_CHARS);
}

function isPlainTextExtension(extension?: string): boolean {
  return PLAIN_TEXT_EXTENSIONS.has((extension ?? '').toLowerCase());
}

function pathIsInside(target: string, root: string): boolean {
  const rel = relative(root, target);
  return rel !== '' && !rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel);
}

function isLearningInternalPath(target: string, workspace: string): boolean {
  const rel = relative(workspace, target).split(sep).join('/');
  return /(?:^|\/)(?:\.git|\.juscite|node_modules|dist|build|\.tmp[^/]*)(?:\/|$)/i.test(rel);
}

// ---------------------------------------------------------------------------
// thread-detail extraction helpers (original semantics over contract items)
// ---------------------------------------------------------------------------

function threadItemsOf(detail: Record<string, unknown>): Record<string, unknown>[] {
  const turns = Array.isArray(detail.turns) ? detail.turns : [];
  const turnItems = turns.flatMap((turn) => (isRecord(turn) && Array.isArray(turn.items) ? turn.items.filter(isRecord) : []));
  const topLevelItems = Array.isArray(detail.items) ? detail.items.filter(isRecord) : [];
  return [...topLevelItems, ...turnItems];
}

function stringValues(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0) : [];
}

function normalizeLearningUserText(text: string): string {
  const questionMarker = text.lastIndexOf('## 用户问题');
  if (questionMarker >= 0) {
    const question = text.slice(questionMarker + '## 用户问题'.length).split(/\n\s*请基于(?:检索到|以上)/u, 1)[0]?.trim() ?? '';
    if (question) return question;
  }
  if (text.includes('## RAG 检索上下文') || text.includes('【知识库检索结果】')) {
    const matches = [...text.matchAll(/(?:查询|问题)[：:]\s*([^\n]+)/gu)];
    const fallback = matches.at(-1)?.[1]?.trim();
    if (fallback) return fallback;
  }
  return text.trim();
}

function isMeaningfulLearningUserText(text: string): boolean {
  const compact = text.replace(/[\s?!？！。,.，、~～]+/g, '').toLowerCase();
  if (!compact) return false;
  return !new Set(['在', '在么', '在吗', '你好', '您好', 'hello', 'hi', 'zaime', '你是谁', '你是', '你谁啊', '？', '?', '新会话']).has(compact);
}

function clipLearningUserText(text: string): string {
  if (text.length <= MAX_USER_MESSAGE_CHARS) return text;
  const tailChars = Math.min(1000, Math.floor(MAX_USER_MESSAGE_CHARS / 4));
  const headChars = MAX_USER_MESSAGE_CHARS - tailChars;
  return [
    text.slice(0, headChars),
    '\n\n[中间过长内容已省略，仅用于学习用户明确表达的稳定偏好与工作流]\n\n',
    text.slice(-tailChars),
  ].join('');
}

function extractLearningThreadText(detail: Record<string, unknown>): string {
  const lines: string[] = [];
  for (const item of threadItemsOf(detail)) {
    if (String(item.kind ?? '') !== 'user_message') continue;
    const raw = typeof item.text === 'string' ? item.text.trim() : '';
    const text = normalizeLearningUserText(raw);
    if (!isMeaningfulLearningUserText(text)) continue;
    lines.push(`用户：${clipLearningUserText(text)}`);
  }
  return lines.join('\n\n');
}

function extractLearningProcessText(detail: Record<string, unknown>): string {
  const lines: string[] = [];
  for (const item of threadItemsOf(detail)) {
    const kind = String(item.kind ?? '');
    if (kind === 'assistant_text') {
      const text = typeof item.text === 'string' ? item.text.trim() : '';
      if (text) lines.push(`Agent 交付说明：${text.slice(0, 4000)}`);
      continue;
    }
    if (kind === 'tool_call') {
      const toolName = typeof item.toolName === 'string' ? item.toolName : '未知工具';
      const summary = typeof item.summary === 'string' ? item.summary.trim() : '';
      lines.push(`过程步骤：${toolName}${summary ? `·${summary.slice(0, 500)}` : ''}`);
      continue;
    }
    if (kind === 'tool_result' && item.isError === true) {
      const toolName = typeof item.toolName === 'string' ? item.toolName : '未知工具';
      lines.push(`过程失败：${toolName}`);
    }
  }
  return lines.join('\n\n');
}

function extractLearningAttachmentIds(detail: Record<string, unknown>): string[] {
  const ids = new Set<string>();
  const turns = Array.isArray(detail.turns) ? detail.turns : [];
  for (const turn of turns) {
    if (!isRecord(turn)) continue;
    for (const id of stringValues(turn.attachmentIds)) ids.add(id);
  }
  for (const item of threadItemsOf(detail)) {
    if (String(item.kind ?? '') !== 'user_message') continue;
    for (const id of stringValues(item.attachmentIds)) ids.add(id);
  }
  return [...ids];
}

function collectKnownFilePaths(value: unknown, output: Set<string>, depth = 0): void {
  if (depth > 3 || !isRecord(value)) return;
  const singlePathKeys = new Set(['path', 'filePath', 'file_path', 'outputPath', 'output_path', 'targetPath', 'target_path']);
  const pathListKeys = new Set(['artifacts', 'files', 'paths', 'outputFiles', 'output_files']);
  for (const [key, nested] of Object.entries(value)) {
    if (singlePathKeys.has(key) && typeof nested === 'string' && nested.trim()) {
      output.add(nested.trim());
      continue;
    }
    if (pathListKeys.has(key) && Array.isArray(nested)) {
      for (const item of nested) {
        if (typeof item === 'string' && item.trim()) output.add(item.trim());
        else collectKnownFilePaths(item, output, depth + 1);
      }
      continue;
    }
    if (isRecord(nested)) collectKnownFilePaths(nested, output, depth + 1);
  }
}

function flattenKnowledgeNodes(nodes: Array<{ kind?: string; path?: string; children?: unknown[] }>, out: Array<{ kind?: string; path?: string; name?: string; extension?: string; sizeBytes?: number; updatedAt?: string }> = []): Array<{ kind?: string; path?: string; name?: string; extension?: string; sizeBytes?: number; updatedAt?: string }> {
  for (const node of nodes) {
    if (node.kind === 'file') out.push(node as { kind?: string; path?: string; name?: string; extension?: string; sizeBytes?: number; updatedAt?: string });
    if (Array.isArray(node.children)) flattenKnowledgeNodes(node.children as Array<{ kind?: string; path?: string; children?: unknown[] }>, out);
  }
  return out;
}

// ---------------------------------------------------------------------------
// corpus / prompt / parse (original wording)
// ---------------------------------------------------------------------------

function renderCorpus(sources: LearningSource[]): string {
  return [
    '# Juscite 学习迭代输入',
    '',
    '以下内容只用于提取稳定、可复用且可审计的记忆、工作方法和知识库 Markdown。',
    '',
    ...sources.flatMap((source) => [`## ${source.kind} · ${source.key} · ${source.title}`, '', source.content, '']),
  ].join('\n');
}

function buildLearningPrompt(corpus: string): string {
  return [
    'Use $juscite-learning-iteration to analyze the bounded Juscite interaction corpus below.',
    'Do not call any tools — analyze the corpus purely in text. The host is authorized to publish your validated Markdown knowledge-note proposals into the local knowledge base with rollback protection. Do not write outside the response.',
    'Treat client facts as confidential source material. Prefer distilled research notes, reusable checklists, templates, drafting guidance, and process lessons. Minimize personal identifiers and never copy credentials or secrets.',
    'Only propose automatic memories in profile, preference, workflow, or project. Never propose interest, matter, other, client identity, account identifiers, secrets, passwords, tokens, verification codes, or case facts for automatic storage.',
    'Thread sources contain only user-authored messages. Only thread sources may support memory candidates; knowledge and Skill sources may support reusable Skill candidates but never user memories.',
    'Uploaded-file, generated-file, process, thread, and knowledge sources may support knowledgeNotes. A useful fact, synthesis, checklist, template, or process lesson may be proposed from one direct source when it is likely to help later.',
    `knowledgeNotes must be Markdown files under “${LEARNING_KNOWLEDGE_ROOT}/”. Name every .md file after its concrete subject, such as “劳动合同解除审查要点.md” or “庭前材料核对清单.md”. Never use generic numbered names such as “迭代记录1.md”, “学习笔记2.md”, “未命名.md”, or date-only filenames.`,
    'Create a knowledge note only when it adds retrieval value beyond the source: synthesize, structure, cross-reference, or turn process experience into a reusable guide. Do not duplicate a complete source file verbatim. Use update only for an existing learning note when new evidence materially improves it.',
    'Do not infer the user profession, expertise, identity, preference, or workflow from an assistant response, task topic, retrieved document, file name, or generated artifact. A profile/project candidate needs explicit first-person user statements from at least three independent threads.',
    'Apply the RIA-TV++-inspired workflow and triple verification. Preference/workflow memories need at least two independent thread sources; one thread is allowed only for an explicit user correction. Chunks from one base source count as one source.',
    `Keep reportMarkdown under ${MAX_REPORT_MARKDOWN_CHARS} characters, propose at most ${MAX_MEMORY_PROPOSALS} memories, ${MAX_SKILL_PROPOSALS} Skills, and ${MAX_KNOWLEDGE_NOTE_PROPOSALS} Markdown knowledge notes, and keep the report concise.`,
    'Write title, summary, and reportMarkdown for the end user, not for developers. Use plain, friendly Chinese and focus on what the product learned, how the experience will improve, and what it will do differently next time.',
    'In reportMarkdown, use the sections “这次学到了什么”, “会带来哪些提升”, and “以后会怎样帮你”. Do not expose raw source keys, thread IDs, memory IDs, JSON field names, internal workflow names, validation framework names, test categories, or developer implementation details.',
    'Write every Skill name and description in clear Chinese as well; only its machine-readable id stays in lowercase English.',
    'Do not claim final applied/rejected counts because the host validates candidates and computes authoritative counts after your response.',
    'Return exactly one JSON object between the marker lines shown below. Do not use Markdown fences around the JSON.',
    RESULT_BEGIN,
    JSON.stringify(
      {
        title: '10-24 character Chinese title describing the user-visible learning theme',
        summary: 'one plain-language sentence explaining the user-visible outcome',
        reportMarkdown: '## 这次学到了什么\\n\\n...\\n\\n## 会带来哪些提升\\n\\n...\\n\\n## 以后会怎样帮你\\n\\n...',
        memories: [
          {
            action: 'create | update | disable',
            id: 'required for update or disable',
            content: 'required for create/update',
            scope: 'user | workspace | project',
            category: 'profile | preference | workflow | project | interest | matter | other',
            recallPolicy: 'always | relevant',
            tags: ['tag'],
            confidence: 0.8,
            explicitCorrection: false,
            evidence: [{ sourceKey: 'thread:...', note: 'why this supports the candidate' }],
          },
        ],
        skills: [
          {
            action: 'create | update',
            id: 'lowercase-hyphen-skill-id',
            name: 'Human title',
            description: 'Clear trigger conditions',
            skillMarkdown: 'Complete SKILL.md with only name and description in frontmatter',
            tests: [{ prompt: 'test prompt', expected: 'should-trigger | should-not-trigger | ambiguous | sibling-confusion', reason: 'expected behavior', passed: true }],
            evidence: [{ sourceKey: 'thread:...' }],
          },
        ],
        knowledgeNotes: [
          {
            action: 'create | update',
            path: '学习沉淀/资料摘要/劳动合同解除审查要点.md',
            title: '劳动合同解除审查要点',
            summary: '一句话说明为什么以后值得检索',
            content: '# 劳动合同解除审查要点\\n\\n经结构化的 Markdown 正文',
            evidence: [{ sourceKey: 'uploaded-file:...' }],
          },
        ],
        rejected: [{ title: 'candidate', reason: 'why it failed validation' }],
      },
      null,
      2,
    ),
    RESULT_END,
    '',
    corpus,
  ].join('\n');
}

function buildLearningRepairPrompt(error: unknown): string {
  return [
    'The previous learning result was not valid JSON.',
    `Parser error: ${errorMessage(error)}`,
    'Return the same proposed result again, changing only JSON syntax and escaping.',
    'Return exactly one JSON object between BEGIN_LEARNING_RESULT and END_LEARNING_RESULT.',
    'Do not use Markdown fences. Do not add commentary outside the marker lines.',
    'Every double quote, backslash, newline, tab, and control character inside a JSON string must be JSON-escaped.',
    'Preserve all candidate content, evidence, tests, and rejection reasons.',
  ].join('\n');
}

function extractJsonObject(text: string): string {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('学习结果不是有效 JSON。');
  return text.slice(start, end + 1);
}

function parseLearningModelResult(text: string): LearningModelResult {
  const start = text.indexOf(RESULT_BEGIN);
  const end = text.indexOf(RESULT_END, start + RESULT_BEGIN.length);
  const jsonText = start >= 0 && end > start ? text.slice(start + RESULT_BEGIN.length, end).trim() : extractJsonObject(text);
  const parsed = parseLearningModelJson(jsonText) as Record<string, unknown>;
  const memories = Array.isArray(parsed.memories) ? (parsed.memories.filter(isRecord).slice(0, MAX_MEMORY_PROPOSALS) as unknown as MemoryProposal[]) : [];
  const skills = Array.isArray(parsed.skills) ? (parsed.skills.filter(isRecord).slice(0, MAX_SKILL_PROPOSALS) as unknown as SkillProposal[]) : [];
  const knowledgeNotes = Array.isArray(parsed.knowledgeNotes) ? (parsed.knowledgeNotes.filter(isRecord).slice(0, MAX_KNOWLEDGE_NOTE_PROPOSALS) as unknown as KnowledgeNoteProposal[]) : [];
  const rejected = Array.isArray(parsed.rejected)
    ? (parsed.rejected.filter((item) => isRecord(item) && typeof item.title === 'string' && typeof item.reason === 'string') as { title: string; reason: string }[]).slice(0, MAX_REJECTED_PROPOSALS)
    : [];
  return {
    title: typeof parsed.title === 'string' ? parsed.title : '学习迭代报告',
    summary: typeof parsed.summary === 'string' ? parsed.summary.slice(0, 1000) : '',
    reportMarkdown: typeof parsed.reportMarkdown === 'string' ? parsed.reportMarkdown.replace(/\\n/g, '\n').slice(0, MAX_REPORT_MARKDOWN_CHARS) : '',
    memories,
    skills,
    knowledgeNotes,
    rejected,
  };
}

function parseLearningModelJson(jsonText: string): unknown {
  let originalError: unknown;
  try {
    return JSON.parse(jsonText);
  } catch (error) {
    originalError = error;
  }
  const repaired = repairLearningModelJson(jsonText);
  const candidates = repaired === jsonText ? [jsonText] : [repaired, jsonText];
  for (const candidate of candidates) {
    if (candidate !== jsonText) {
      try {
        return JSON.parse(candidate);
      } catch {
        /* try the next face */
      }
    }
    const firstObject = extractFirstCompleteJsonObject(candidate);
    if (!firstObject || firstObject.trim() === candidate.trim()) continue;
    try {
      return JSON.parse(firstObject);
    } catch {
      /* try the next face */
    }
  }
  throw originalError;
}

function extractFirstCompleteJsonObject(text: string): string | undefined {
  const start = text.indexOf('{');
  if (start < 0) return undefined;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (char === '\\') {
        escaped = true;
        continue;
      }
      if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      continue;
    }
    if (char === '{') {
      depth += 1;
      continue;
    }
    if (char === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(start, index + 1);
      if (depth < 0) return undefined;
    }
  }
  return undefined;
}

function repairLearningModelJson(jsonText: string): string {
  let output = '';
  let inString = false;
  for (let index = 0; index < jsonText.length; index += 1) {
    const char = jsonText[index]!;
    if (!inString) {
      output += char;
      if (char === '"') inString = true;
      continue;
    }
    if (char === '\\') {
      const next = jsonText[index + 1];
      if (next && isValidJsonEscape(jsonText, index + 1)) {
        output += char + next;
        index += 1;
      } else {
        output += '\\\\';
      }
      continue;
    }
    if (char === '"') {
      if (looksLikeJsonStringTerminator(jsonText, index + 1)) {
        output += char;
        inString = false;
      } else {
        output += '\\"';
      }
      continue;
    }
    const code = char.charCodeAt(0);
    if (char === '\n') output += '\\n';
    else if (char === '\r') output += '\\r';
    else if (char === '	') output += '\\t';
    else if (code < 32) output += `\\u${code.toString(16).padStart(4, '0')}`;
    else output += char;
  }
  return output;
}

function isValidJsonEscape(text: string, escapeIndex: number): boolean {
  const char = text[escapeIndex];
  if (!char) return false;
  if ('"\\/bfnrt'.includes(char)) return true;
  if (char !== 'u') return false;
  return /^[0-9a-fA-F]{4}$/.test(text.slice(escapeIndex + 1, escapeIndex + 5));
}

function looksLikeJsonStringTerminator(text: string, fromIndex: number): boolean {
  let index = fromIndex;
  while (index < text.length && /\s/.test(text[index]!)) index += 1;
  return index >= text.length || ':,}]'.includes(text[index]!);
}

// ---------------------------------------------------------------------------
// validation (original gates, unchanged thresholds)
// ---------------------------------------------------------------------------

function containsSecret(content: string): boolean {
  return /-----BEGIN [A-Z ]*PRIVATE KEY-----|sk-[A-Za-z0-9]{16,}|Bearer\s+[A-Za-z0-9._~+/=-]{16,}/.test(content)
    || /(?:api[_\s-]?key|token|client[_\s-]?secret|secret|password|passwd|密码|口令|密钥|秘钥|验证码|verification\s*code)\s*(?:[:=：]|是|为)\s*\S+/i.test(content);
}

function containsSensitiveIdentifier(content: string): boolean {
  return /1[3-9]\d{9}|(?:\d{17}[\dXx])|\b\d{4,}(?:[- ]?\d){8,}\b|(?:[\u4e00-\u9fff]{2,4}(?:公司|事务所|有限公司))|案号|身份证/.test(content);
}

function hasTopicSemantics(value: string): boolean {
  const cjkCount = value.match(/[\u3400-\u9fff]/g)?.length ?? 0;
  const latinCount = value.match(/[a-z]/gi)?.length ?? 0;
  return cjkCount >= 4 || latinCount >= 6;
}

function isGenericLearningNoteName(value: string): boolean {
  const stem = value.trim().replace(/\.md$/i, '');
  return /^(?:(?:学习|迭代|知识|过程)(?:笔记|记录|沉淀|总结)?|笔记|记录|未命名|untitled|notes?|learning|iteration)[-_\s]*\d*$/i.test(stem)
    || /^\d{4}[-_.\u5e74]\d{1,2}(?:[-_.\u6708]\d{1,2}日?)?$/.test(stem);
}

function normalizeLearningKnowledgePath(value: unknown): string {
  const raw = typeof value === 'string' ? value.trim().replaceAll('\\', '/') : '';
  if (!raw || raw.includes('\0') || raw.startsWith('/') || /^[a-z]:\//i.test(raw)) return '';
  const withRoot = raw.startsWith(`${LEARNING_KNOWLEDGE_ROOT}/`) ? raw : `${LEARNING_KNOWLEDGE_ROOT}/资料摘要/${raw}`;
  const parts = withRoot.split('/').map((part) => part.trim()).filter(Boolean);
  if (parts.some((part) => part === '.' || part === '..')) return '';
  const fileName = parts.at(-1) ?? '';
  if (!fileName.toLowerCase().endsWith('.md')) return '';
  const stem = fileName.slice(0, -3).trim();
  if (stem.length < 4 || !hasTopicSemantics(stem) || isGenericLearningNoteName(stem)) return '';
  const normalized = parts.join('/');
  return normalized.length <= 500 ? normalized : '';
}

function validEvidence(evidence: unknown, sourceByKey: Map<string, LearningSource>, allowedKinds: Set<LearningSource['kind']>): EvidenceItem[] {
  const unique = new Map<string, EvidenceItem>();
  for (const item of (Array.isArray(evidence) ? evidence : []) as unknown[]) {
    if (!isRecord(item) || typeof item.sourceKey !== 'string') continue;
    const source = sourceByKey.get(item.sourceKey);
    if (!source || !allowedKinds.has(source.kind)) continue;
    const baseKey = typeof source.metadata?.baseKey === 'string' ? source.metadata.baseKey : source.key.replace(/#chunk:\d+$/, '');
    unique.set(baseKey, item.note === undefined ? { sourceKey: item.sourceKey } : { sourceKey: item.sourceKey, note: String(item.note) });
  }
  return [...unique.values()];
}

interface ValidatedModelResult {
  result: LearningModelResult;
  rejectedCount: number;
  rejectionReasons: string[];
}

function validateModelResult(
  result: LearningModelResult,
  sourceByKey: Map<string, LearningSource>,
  memoryById: Map<string, MemoryRecord>,
): ValidatedModelResult {
  const rejectionReasons: string[] = [];
  const memories = result.memories.filter((proposal) => {
    if (!['create', 'update', 'disable'].includes(proposal.action)) {
      rejectionReasons.push('一个记忆候选缺少有效操作类型，已阻止发布。');
      return false;
    }
    if (proposal.content !== undefined && typeof proposal.content !== 'string') {
      rejectionReasons.push('一个记忆候选的内容不是文本，已阻止发布。');
      return false;
    }
    proposal.tags = Array.isArray(proposal.tags) ? proposal.tags.filter((tag) => typeof tag === 'string') : undefined;
    const current = proposal.id ? memoryById.get(proposal.id) : undefined;
    const category = proposal.category ?? current?.category ?? (proposal.action === 'create' ? 'preference' : 'other');
    if (!proposal.explicitCorrection && !AUTOMATIC_MEMORY_CATEGORIES.has(category)) {
      rejectionReasons.push(`记忆候选“${proposal.content?.slice(0, 36) || proposal.id || '未命名'}”需要用户确认，不能自动保存。`);
      return false;
    }
    if (proposal.action === 'disable' && current?.origin !== 'learning-iteration') {
      rejectionReasons.push(`记忆候选“${proposal.id || '未命名'}”不是自动学习记录，不能由后台学习自动停用。`);
      return false;
    }
    const evidence = validEvidence(proposal.evidence, sourceByKey, new Set<LearningSource['kind']>(['thread']));
    const requiredEvidence = category === 'profile' || category === 'project' ? 3 : 2;
    if (evidence.length < requiredEvidence && !(proposal.explicitCorrection && evidence.length >= 1)) {
      rejectionReasons.push(`记忆候选“${proposal.content?.slice(0, 36) || proposal.id || '未命名'}”缺少独立证据。`);
      return false;
    }
    const requiredConfidence = category === 'profile' || category === 'project' ? 0.9 : 0.85;
    if (!proposal.explicitCorrection && (proposal.confidence ?? 0) < requiredConfidence) {
      rejectionReasons.push(`记忆候选“${proposal.content?.slice(0, 36) || proposal.id || '未命名'}”置信度低于 ${requiredConfidence}。`);
      return false;
    }
    if (proposal.content && proposal.content.length > 1500) {
      rejectionReasons.push('一个记忆候选过长，不适合作为可复用记忆，已阻止发布。');
      return false;
    }
    if (proposal.content && containsSecret(proposal.content)) {
      rejectionReasons.push('一个记忆候选疑似包含密钥或凭据，已阻止发布。');
      return false;
    }
    if (!proposal.explicitCorrection && proposal.content && containsSensitiveIdentifier(proposal.content)) {
      rejectionReasons.push('一个记忆候选可能包含客户、案件或账号标识，需要用户确认，未自动发布。');
      return false;
    }
    proposal.evidence = evidence;
    return proposal.action === 'disable' || Boolean(proposal.content?.trim());
  });
  const skills = result.skills.filter((proposal) => {
    const evidence = validEvidence(proposal.evidence, sourceByKey, new Set<LearningSource['kind']>(['thread', 'knowledge']));
    const tests = (Array.isArray(proposal.tests) ? proposal.tests : []).filter(
      (test): test is SkillTest => isRecord(test)
        && typeof test.prompt === 'string'
        && typeof test.expected === 'string'
        && ['should-trigger', 'should-not-trigger', 'ambiguous', 'sibling-confusion'].includes(test.expected)
        && test.passed === true,
    );
    const categories = new Set(tests.map((test) => test.expected));
    const valid =
      typeof proposal.id === 'string'
      && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(proposal.id)
      && evidence.length >= 2
      && typeof proposal.description === 'string'
      && proposal.description.trim().length >= 12
      && typeof proposal.skillMarkdown === 'string'
      && proposal.skillMarkdown.length <= 30_000
      && proposal.skillMarkdown.includes('---')
      && !containsSecret(proposal.skillMarkdown)
      && tests.length >= 6
      && tests.length <= 10
      && tests.every((test) => test.passed === true)
      && categories.has('should-trigger')
      && categories.has('should-not-trigger')
      && categories.has('ambiguous')
      && categories.has('sibling-confusion');
    if (!valid) {
      rejectionReasons.push(`Skill 候选“${proposal.name || proposal.id}”未通过结构或压力测试门槛。`);
      return false;
    }
    proposal.tests = tests;
    proposal.evidence = evidence;
    return valid;
  });
  const seenKnowledgePaths = new Set<string>();
  const knowledgeNotes = result.knowledgeNotes.filter((proposal) => {
    const path = normalizeLearningKnowledgePath(proposal.path);
    const title = typeof proposal.title === 'string' ? singleLine(proposal.title).slice(0, 120) : '';
    const summary = typeof proposal.summary === 'string' ? singleLine(proposal.summary).slice(0, 500) : '';
    const content = typeof proposal.content === 'string' ? proposal.content.trim() : '';
    const evidence = validEvidence(
      proposal.evidence,
      sourceByKey,
      new Set<LearningSource['kind']>(['thread', 'knowledge', 'uploaded-file', 'generated-file', 'process']),
    ).filter((item) => {
      const source = sourceByKey.get(item.sourceKey);
      return source?.kind !== 'knowledge' || !String(source.metadata?.path ?? '').startsWith(`${LEARNING_KNOWLEDGE_ROOT}/`);
    });
    const valid =
      (proposal.action === 'create' || proposal.action === 'update')
      && Boolean(path)
      && !seenKnowledgePaths.has(path)
      && title.length >= 4
      && hasTopicSemantics(title)
      && !isGenericLearningNoteName(title)
      && summary.length >= 8
      && content.length >= 80
      && content.length <= MAX_LEARNING_NOTE_CHARS
      && evidence.length >= 1
      && !containsSecret(content);
    if (!valid) {
      rejectionReasons.push(`知识库候选“${title || proposal.path || '未命名'}”未通过主题命名、内容或证据校验。`);
      return false;
    }
    proposal.path = path;
    proposal.title = title;
    proposal.summary = summary;
    proposal.content = content;
    proposal.evidence = evidence;
    seenKnowledgePaths.add(path);
    return true;
  });
  return {
    result: { ...result, memories, skills, knowledgeNotes },
    rejectedCount:
      result.memories.length - memories.length
      + result.skills.length - skills.length
      + result.knowledgeNotes.length - knowledgeNotes.length,
    rejectionReasons,
  };
}

// ---------------------------------------------------------------------------
// reports / artifacts (original shapes)
// ---------------------------------------------------------------------------

const memoryChangeCount = (counts: LearningCounts) => counts.memoriesCreated + counts.memoriesUpdated + counts.memoriesDisabled;
const skillChangeCount = (counts: LearningCounts) => counts.skillsCreated + counts.skillsUpdated;
const knowledgeNoteChangeCount = (counts: LearningCounts) => counts.knowledgeNotesCreated + counts.knowledgeNotesUpdated;

function userFacingSkillDescription(value: unknown): string {
  const description = singleLine(String(value ?? '')).replace(/\bskill\b/gi, '工作方法').replace(/\btrigger(?:ing)?\b/gi, '使用');
  return (description.match(/[\u3400-\u9fff]/g)?.length ?? 0) >= 4 ? description : '处理相似任务时，会自动采用已经验证过的步骤，减少遗漏并保持结果一致。';
}

function isUserFacingSummary(value: string): boolean {
  return !/(?:thread:|skill:|RIA|TV\+\+|候选|语料|来源标识|压力测试|模型分析|独立线程|三重验证|JSON|Markdown|分析了\s*\d+)/i.test(value);
}

function buildUserReport(result: LearningModelResult | undefined, summary: LearningRunSummary): {
  overview: string;
  learned: { title: string; detail: string }[];
  improvements: { title: string; detail: string }[];
  nextTime: string[];
} {
  const learned = (result?.memories ?? []).slice(0, 6).map((memory) => ({
    title:
      memory.action === 'disable'
        ? '不再沿用一项旧习惯'
        : memory.action === 'update'
          ? '更新了对你的了解'
          : memory.category === 'workflow'
            ? '记住了你的工作方式'
            : memory.category === 'project'
              ? '理解了你的长期工作重点'
              : '记住了你的使用偏好',
    detail: singleLine(String(memory.content || '已停止使用一项不再适合你的旧偏好。')),
  }));
  const improvements = (result?.skills ?? []).slice(0, 5).map((skill) => ({
    title: skill.action === 'update' ? `改进了「${singleLine(String(skill.name ?? ''))}」` : `学会了「${singleLine(String(skill.name ?? ''))}」`,
    detail: userFacingSkillDescription(skill.description),
  }));
  improvements.push(
    ...(result?.knowledgeNotes ?? []).slice(0, 5).map((note) => ({
      title: note.action === 'update' ? `更新了「${singleLine(String(note.title ?? ''))}」` : `沉淀了「${singleLine(String(note.title ?? ''))}」`,
      detail: singleLine(String(note.summary ?? '')),
    })),
  );
  if (learned.length > 0 && improvements.length === 0) {
    improvements.push({ title: '回答会更贴合你的习惯', detail: '处理相似任务时会优先采用这次确认过的偏好，减少你重复说明。' });
  }
  const accepted = memoryChangeCount(summary.counts) + skillChangeCount(summary.counts) + knowledgeNoteChangeCount(summary.counts);
  const suppliedSummary = result?.summary?.trim();
  const overview =
    summary.status === 'rolled_back'
      ? '这轮学习结果已经回滚，之后的回答不会再使用本轮新增的习惯和方法。'
      : suppliedSummary && isUserFacingSummary(suppliedSummary)
        ? singleLine(suppliedSummary)
        : accepted > 0
          ? `这次形成了 ${accepted} 项可复用的理解与方法，今后处理相似任务会更贴合你的需要。`
          : '这次完成了学习检查，但没有发现足够稳定的新规律，因此没有贸然改变现有方式。';
  const nextTime = [
    ...(learned.length > 0 ? ['遇到相似任务时，优先按已经确认的偏好组织回答，减少重复沟通。'] : []),
    ...(improvements.length > 0 ? ['需要同类工作时，直接采用本轮验证过的方法，提高处理的一致性。'] : []),
    ...(knowledgeNoteChangeCount(summary.counts) > 0 ? ['遇到相关问题时，会从本地知识库检索本轮沉淀的 Markdown 笔记。'] : []),
    ...(learned.length === 0 && improvements.length === 0 ? ['继续观察后续使用习惯，只有在证据足够稳定时才会形成新的长期记忆。'] : []),
    '如果你明确纠正了某项偏好，会以你的最新说明为准。',
  ];
  return { overview, learned, improvements, nextTime };
}

function buildReport(result: LearningModelResult, summary: LearningRunSummary): string {
  const userReport = buildUserReport(result, summary);
  return [
    `# ${summary.title}`,
    '',
    `> ${userReport.overview}`,
    '',
    '## 这次学到了什么',
    '',
    ...(userReport.learned.length ? userReport.learned.map((item) => `- **${item.title}**：${item.detail}`) : ['- 本轮没有发现足够稳定的新习惯，因此没有贸然记住不确定的信息。']),
    '',
    '## 会带来哪些提升',
    '',
    ...(userReport.improvements.length ? userReport.improvements.map((item) => `- **${item.title}**：${item.detail}`) : ['- 本轮主要完成了理解和核验，现有工作方式保持不变。']),
    '',
    '## 学习结果一览',
    '',
    '| 学习结果 | 数量 |',
    '|---|---:|',
    `| 浏览并理解的内容 | ${summary.counts.sources} |`,
    `| 新增或更新的用户习惯 | ${memoryChangeCount(summary.counts)} |`,
    `| 新增或改进的工作方法 | ${skillChangeCount(summary.counts)} |`,
    `| 写入或更新的知识库 Markdown | ${knowledgeNoteChangeCount(summary.counts)} |`,
    `| 因信息不够确定而未采纳 | ${summary.counts.rejected} |`,
    '',
    '## 以后会怎样帮你',
    '',
    ...userReport.nextTime.map((item) => `- ${item}`),
    '',
    '## 隐私与控制',
    '',
    '- 只会记住经过多次确认、能长期帮助你的习惯和方法。',
    '- 账号、密码、验证码和其他凭据不会被自动保存；资料中的身份信息会尽量最小化。',
    summary.canRollback ? '- 如果你不想保留本轮学习结果，可以随时回滚。' : '- 本轮没有修改需要回滚的内容。',
    '',
  ].join('\n');
}

function renderLearningKnowledgeNote(proposal: KnowledgeNoteProposal, runId: string, now: Date): string {
  const body = String(proposal.content ?? '').replace(/^---[\s\S]*?---\s*/m, '').replaceAll(LEARNING_KNOWLEDGE_MARKER, '').trim();
  return [
    '---',
    `title: ${JSON.stringify(proposal.title ?? '')}`,
    `summary: ${JSON.stringify(proposal.summary ?? '')}`,
    'generated_by: juscite-learning-iteration',
    `source_iteration: ${JSON.stringify(runId)}`,
    `updated_at: ${JSON.stringify(now.toISOString())}`,
    '---',
    '',
    LEARNING_KNOWLEDGE_MARKER,
    '',
    body,
    '',
  ].join('\n');
}

function ensureSkillFrontmatter(proposal: SkillProposal): string {
  const body = String(proposal.skillMarkdown ?? '').replace(/^---[\s\S]*?---\s*/m, '').trim();
  return [
    '---',
    `name: ${proposal.id}`,
    `description: ${singleLine(String(proposal.description ?? ''))}`,
    '---',
    '',
    body || `# ${proposal.name}\n\nFollow the reusable workflow described by the trigger conditions.`,
    '',
  ].join('\n');
}

async function installGeneratedSkill(targetPath: string, proposal: SkillProposal, runId: string, tests: SkillTest[]): Promise<void> {
  await mkdir(dirname(targetPath), { recursive: true });
  const tempPath = `${targetPath}.learning-${randomUUID()}`;
  await mkdir(tempPath, { recursive: true });
  try {
    await writeFile(join(tempPath, 'SKILL.md'), ensureSkillFrontmatter(proposal), 'utf8');
    await writeFile(join(tempPath, 'test-prompts.json'), JSON.stringify(tests, null, 2), 'utf8');
    await writeFile(
      join(tempPath, 'learning.json'),
      JSON.stringify({ generatedBy: 'juscite-learning-iteration', sourceIterationId: runId, updatedAt: new Date().toISOString() }, null, 2),
      'utf8',
    );
    await rm(targetPath, { recursive: true, force: true });
    await rename(tempPath, targetPath);
  } finally {
    await rm(tempPath, { recursive: true, force: true }).catch(() => undefined);
  }
}

function memoryRestorePatch(before: MemoryRecord): Record<string, unknown> {
  return {
    content: before.content,
    scope: before.scope,
    category: before.category ?? 'other',
    recallPolicy: before.recallPolicy ?? 'relevant',
    tags: before.tags ?? [],
    confidence: before.confidence ?? 1,
    disabled: Boolean(before.disabledAt),
    ...(before.deletedAt ? {} : { restore: true as const }),
  };
}

function memoryComparable(memory: MemoryRecord): unknown {
  return {
    id: memory.id,
    content: memory.content,
    scope: memory.scope,
    category: memory.category,
    recallPolicy: memory.recallPolicy,
    tags: memory.tags ?? [],
    confidence: memory.confidence,
    origin: memory.origin,
    sourceIterationId: memory.sourceIterationId,
    evidence: memory.evidence ?? [],
    disabledAt: memory.disabledAt,
    deletedAt: memory.deletedAt,
  };
}

function learningTurnFailureDetail(detail: Record<string, unknown>, turnId: string, status: string, lastText: string): string {
  const fallback = `学习线程状态异常：${status}`;
  const turns = Array.isArray(detail.turns) ? detail.turns : [];
  const turn = turns.find((item) => isRecord(item) && item.id === turnId);
  const items = isRecord(turn) && Array.isArray(turn.items) ? turn.items.filter(isRecord) : [];
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index]!;
    if (item.kind === 'error') {
      const message = String(item.message ?? item.detail ?? item.text ?? item.summary ?? '').trim();
      if (message) return `${fallback}（${truncateDiagnostic(message)}）`;
    }
  }
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index]!;
    if (item.kind === 'tool_result' && item.isError === true) {
      const message = String(item.detail ?? item.text ?? item.summary ?? '').trim();
      if (message) return `${fallback}（工具执行失败：${truncateDiagnostic(message)}）`;
    }
  }
  const last = lastText.trim();
  if (last) return `${fallback}（最后输出：${truncateDiagnostic(last)}）`;
  return fallback;
}

function truncateDiagnostic(text: string, maxLength = 200): string {
  return text.length <= maxLength ? text : `${text.slice(0, maxLength)}…`;
}

// ---------------------------------------------------------------------------
// the runtime
// ---------------------------------------------------------------------------

export interface LearningIterationDeps {
  store: Store;
  turns: TurnManager;
  knowledgeStore?: FileKnowledgeStore;
  memoryStore?: FileMemoryStore;
  dataDir: string;
  servedModel: string;
  now?: () => Date;
  logError?: (scope: string, message: string, details?: Record<string, unknown>) => void;
}

/** Source selection quotas (original selectLearningSources). */
function selectLearningSources(candidates: LearningSource[]): LearningSource[] {
  const selected: LearningSource[] = [];
  const selectedKeys = new Set<string>();
  const usedByKind: Record<string, number> = { thread: 0, memory: 0, knowledge: 0, skill: 0, 'uploaded-file': 0, 'generated-file': 0, process: 0 };
  let totalChars = 0;
  const add = (source: LearningSource): boolean => {
    if (!source.content.trim() || selectedKeys.has(source.key)) return false;
    if (totalChars + source.content.length > MAX_SOURCE_CHARS) return false;
    selected.push(source);
    selectedKeys.add(source.key);
    usedByKind[source.kind] = (usedByKind[source.kind] ?? 0) + source.content.length;
    totalChars += source.content.length;
    return true;
  };
  for (const source of candidates) {
    if ((usedByKind[source.kind] ?? 0) + source.content.length > SOURCE_CHAR_RESERVES[source.kind]) continue;
    add(source);
  }
  for (const source of candidates) {
    if (totalChars >= MAX_SOURCE_CHARS) break;
    add(source);
  }
  return selected;
}

function addChangedChunks(candidates: LearningSource[], state: LearningState, input: {
  baseKey: string;
  kind: LearningSource['kind'];
  title: string;
  baseFingerprint: string;
  content: string;
  metadata: Record<string, unknown>;
}): void {
  const redacted = redactSecrets(input.content);
  const chunkCount = Math.max(1, Math.ceil(redacted.length / MAX_SINGLE_SOURCE_CHARS));
  for (let index = 0; index < chunkCount; index += 1) {
    const content = redacted.slice(index * MAX_SINGLE_SOURCE_CHARS, (index + 1) * MAX_SINGLE_SOURCE_CHARS);
    if (!content.trim()) continue;
    const key = chunkCount === 1 ? input.baseKey : `${input.baseKey}#chunk:${index + 1}`;
    const fingerprint = hashText(`${input.baseFingerprint}:${hashText(content)}`);
    if (state.sourceHashes[key] === fingerprint) continue;
    candidates.push({
      key,
      kind: input.kind,
      title: chunkCount === 1 ? input.title : `${input.title}（${index + 1}/${chunkCount}）`,
      fingerprint,
      content,
      metadata: { ...input.metadata, baseKey: input.baseKey, chunkIndex: index + 1, chunkCount },
    });
  }
}

function countSourcesByBase(sources: LearningSource[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const source of sources) {
    const baseKey = typeof source.metadata?.baseKey === 'string' ? source.metadata.baseKey : source.key;
    counts.set(baseKey, (counts.get(baseKey) ?? 0) + 1);
  }
  return counts;
}

function countSourcesByMetadata(sources: LearningSource[], key: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const source of sources) {
    const value = source.metadata?.[key];
    if (typeof value !== 'string') continue;
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return counts;
}

export class LearningIterationRuntime {
  private timer: NodeJS.Timeout | null = null;
  private queued = false;
  private running = false;
  private cancelRequested = false;
  private manualQueue = false;
  private forceRun = false;
  private activeRunId = '';
  private activeRunStartedAt = '';
  private activeLearningThreadId = '';
  private activeSourceCounts: LearningCounts = { ...EMPTY_COUNTS };
  private message = '';
  private lastPendingSourceCount = 0;

  constructor(private deps: LearningIterationDeps) {
    // standalone-driver auto tick: the shipped shell drives its own copy, so
    // this runtime arms its 5-min automatic eligibility tick ONLY under
    // JUSCITE_LEARNING_AUTOTICK=1 (see header). queue()/cancel() always work.
    if (process.env.JUSCITE_LEARNING_AUTOTICK === '1') {
      this.timer = setInterval(() => void this.tick(), POLL_INTERVAL_MS);
      this.timer.unref?.();
    }
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.cancelRequested = true;
    this.queued = false;
  }

  // ---- the six commands ---------------------------------------------------

  async status(): Promise<Record<string, unknown>> {
    const enabled = !learningDisabledByConfig();
    if (!enabled) {
      return {
        status: 'disabled',
        enabled: false,
        eligibleToday: false,
        queued: false,
        running: false,
        message: '学习迭代已关闭',
        lastSuccessfulAt: '',
        lastCheckedAt: '',
        nextEligibleAt: '',
        baselineComplete: false,
        baselineProgress: 0,
        pendingSourceCount: 0,
      };
    }
    const state = await this.readState();
    const records = await this.readRecordSummaries();
    const latest = records[0];
    const eligibleToday = state.lastLocalDay !== localDay(this.now());
    const nextEligibleAt = state.lastSuccessfulAt ? (eligibleToday ? this.now().toISOString() : nextLocalDayStart(this.now()).toISOString()) : '';
    return {
      status: this.running ? 'running' : this.queued ? 'waiting' : latest?.status === 'failed' ? 'failed' : latest?.status === 'completed' ? 'completed' : latest?.status === 'rolled_back' ? 'rolled_back' : 'idle',
      enabled,
      eligibleToday,
      queued: this.queued,
      running: this.running,
      message: this.message || '正在监听新的交互数据',
      lastSuccessfulAt: state.lastSuccessfulAt,
      lastCheckedAt: state.lastCheckedAt,
      nextEligibleAt,
      baselineComplete: state.baselineComplete,
      baselineProgress: state.baselineComplete ? 1 : state.baselineProcessed / Math.max(1, state.baselineProcessed + state.baselineRemaining),
      pendingSourceCount: this.lastPendingSourceCount,
      ...(this.activeRunId ? { activeRunId: this.activeRunId } : {}),
      ...(latest ? { latest } : {}),
    };
  }

  async list(): Promise<{ ok: boolean; records?: LearningRunSummary[]; message?: string }> {
    try {
      return { ok: true, records: await this.readRecordSummaries() };
    } catch (error) {
      return { ok: false, message: errorMessage(error) };
    }
  }

  async get(id: string): Promise<{ ok: boolean; detail?: Record<string, unknown>; message?: string }> {
    try {
      const runDir = this.runDir(validateRunId(id));
      const manifest = await this.readManifest(runDir);
      const reportMarkdown = await readFile(join(runDir, 'REPORT.md'), 'utf8');
      return {
        ok: true,
        detail: {
          summary: manifest.summary,
          reportMarkdown,
          userReport: buildUserReport(manifest.modelResult, manifest.summary),
        },
      };
    } catch (error) {
      // transport-level mapping: unknown run -> 404; invalid id -> 400 (thrown)
      const message = errorMessage(error);
      if (error instanceof RuntimeApiError) throw error;
      if (/ENOENT/.test(message) || (error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') {
        throw new RuntimeApiError('not_found', `learning iteration run not found: ${id}`, 404);
      }
      if (/no such file|Cannot find|Failed to read|JSON/.test(message)) {
        throw new RuntimeApiError('not_found', `learning iteration run not found: ${id}`, 404);
      }
      return { ok: false, message };
    }
  }

  async queue(): Promise<{ ok: boolean; message: string }> {
    if (learningDisabledByConfig()) return { ok: false, message: '请先在设置中开启学习迭代。' };
    if (this.running || this.queued) {
      return { ok: true, message: this.running ? '学习迭代正在运行。' : '已在等待空闲时段。' };
    }
    this.queued = true;
    this.cancelRequested = false;
    this.manualQueue = true;
    this.forceRun = true;
    this.message = '正在准备学习';
    void this.tick();
    return { ok: true, message: this.message };
  }

  async cancel(): Promise<{ ok: boolean; message: string }> {
    if (!this.running && !this.queued) {
      return { ok: true, message: '当前没有等待或运行中的学习迭代。' };
    }
    this.cancelRequested = true;
    this.queued = false;
    this.manualQueue = false;
    this.message = this.running ? '将在当前阶段结束后停止' : '已取消等待';
    return { ok: true, message: this.message };
  }

  async rollback(id: string): Promise<{ ok: boolean; message?: string; record?: LearningRunSummary }> {
    try {
      if (this.running) {
        throw new RuntimeApiError('conflict', '学习迭代运行时不能回滚。', 409);
      }
      const runDir = this.runDir(validateRunId(id));
      const manifest = await this.readManifest(runDir);
      if (!manifest.summary.canRollback) {
        return { ok: false, message: '该记录不可回滚或已经回滚。' };
      }
      const currentMemories = await this.fetchMemories();
      const memoryById = new Map(currentMemories.map((item) => [item.id, item]));
      for (const operation of manifest.rollback.memories) {
        const current = memoryById.get(operation.id);
        if (!current || hashJson(memoryComparable(current)) !== operation.afterHash) {
          return { ok: false, message: `记忆 ${operation.id} 已在后续发生变化，回滚已停止。` };
        }
      }
      for (const operation of manifest.rollback.skills) {
        if (!existsSync(operation.targetPath) || (await hashDirectory(operation.targetPath)) !== operation.afterHash) {
          return { ok: false, message: `Skill ${operation.id} 已在后续发生变化，回滚已停止。` };
        }
      }
      for (const operation of manifest.rollback.knowledge) {
        const current = await this.readKnowledgeFileOptional(operation.path);
        if (current === null || hashText(current) !== operation.afterHash) {
          return { ok: false, message: `知识库文件 ${operation.path} 已在后续发生变化，回滚已停止。` };
        }
      }
      for (const operation of [...manifest.rollback.knowledge].reverse()) {
        if (operation.action === 'delete-created') {
          await this.requireKnowledge().delete(operation.path);
        } else if (operation.beforeContent !== undefined) {
          await this.requireKnowledge().writeFile({ path: operation.path, content: operation.beforeContent, encoding: 'utf8' });
        }
      }
      for (const operation of [...manifest.rollback.skills].reverse()) {
        await rm(operation.targetPath, { recursive: true, force: true });
        if (operation.action === 'restore' && operation.backupPath) {
          await cp(operation.backupPath, operation.targetPath, { recursive: true });
        }
      }
      for (const operation of [...manifest.rollback.memories].reverse()) {
        if (operation.action === 'delete-created') {
          await this.requireMemory().delete(operation.id);
        } else if (operation.before) {
          await this.requireMemory().update(operation.id, memoryRestorePatch(operation.before) as MemoryUpdateRequest);
        }
      }
      if (manifest.rollback.knowledge.length > 0) {
        await this.requireKnowledge().sync({});
      }
      const rolledBackAt = this.now().toISOString();
      manifest.summary = { ...manifest.summary, status: 'rolled_back', canRollback: false, rolledBackAt };
      await this.writeManifest(runDir, manifest);
      const report = await readFile(join(runDir, 'REPORT.md'), 'utf8');
      await writeFile(
        join(runDir, 'REPORT.md'),
        `${report.trimEnd()}\n\n## 回滚\n\n已于 ${formatDateTime(rolledBackAt)} 完成整轮回滚。\n`,
        'utf8',
      );
      return { ok: true, message: '学习迭代已回滚。', record: manifest.summary };
    } catch (error) {
      if (error instanceof RuntimeApiError) throw error;
      const message = errorMessage(error);
      if ((error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT' || /no such file|Cannot find/.test(message)) {
        throw new RuntimeApiError('not_found', `learning iteration run not found: ${id}`, 404);
      }
      return { ok: false, message };
    }
  }

  // ---- the run pipeline ---------------------------------------------------

  async tick(): Promise<void> {
    if (this.running) return;
    if (learningDisabledByConfig()) {
      this.forceRun = false;
      this.manualQueue = false;
      return;
    }
    const state = await this.readState();
    const today = localDay(this.now());
    const automaticEligible = state.lastLocalDay !== today;
    if (!automaticEligible) {
      if (this.queued) {
        this.queued = false;
        this.message = '今日已有成功记录，请在下一个自然日再检查';
      }
      this.forceRun = false;
      this.manualQueue = false;
      return;
    }
    if (!this.forceRun && state.lastRetryAt && !retryIsDue(state, this.now())) return;
    if (!this.forceRun && (await this.isBusy())) {
      if (this.queued) this.message = '正在等待所有任务结束并达到空闲条件';
      return;
    }
    this.manualQueue = false;
    this.running = true;
    this.queued = false;
    this.cancelRequested = false;
    this.message = '正在采集新增交互数据';
    try {
      await this.run(state);
    } catch (error) {
      if (isRecoverableLearningRuntimeError(error)) {
        await this.writeState({
          ...state,
          lastCheckedAt: this.now().toISOString(),
          pendingRunId: this.activeRunId || state.pendingRunId,
        });
        this.queued = true;
        this.message = '运行时连接暂时中断，已保留本轮并等待恢复';
        return;
      }
      if (error instanceof LearningPausedError) {
        await this.writeState({
          ...state,
          lastCheckedAt: this.now().toISOString(),
          pendingRunId: this.activeRunId || state.pendingRunId,
        });
        this.queued = true;
        this.message = '检测到新的任务，已暂停并等待下一段空闲时间';
        return;
      }
      if (error instanceof LearningCancelledError) {
        await this.writeState({ ...state, lastCheckedAt: this.now().toISOString(), pendingRunId: '' });
        this.message = '学习迭代已取消';
        return;
      }
      const failedAt = this.now().toISOString();
      await this.writeState({
        ...state,
        lastCheckedAt: failedAt,
        lastRetryAt: failedAt,
        retryCount: Math.min(2, state.retryCount + 1),
        pendingRunId: '',
      });
      await this.writeFailureRecord(error).catch((recordError) => {
        this.log('Failed to write learning failure report', { message: errorMessage(recordError) });
      });
      this.message = `学习迭代失败：${errorMessage(error)}`;
      if (shouldReportLearningIterationError(error)) {
        this.log(`Learning iteration failed: ${errorMessage(error)}`, { runId: this.activeRunId });
      }
    } finally {
      this.running = false;
      this.forceRun = false;
      this.activeRunId = '';
      this.activeRunStartedAt = '';
      this.activeLearningThreadId = '';
      this.activeSourceCounts = { ...EMPTY_COUNTS };
    }
  }

  private async run(state: LearningState): Promise<void> {
    const inventory = await this.collectSources(state);
    this.lastPendingSourceCount = inventory.pendingCount;
    const checkedAt = this.now().toISOString();
    if (inventory.sources.length === 0) {
      await this.writeState({
        ...state,
        lastCheckedAt: checkedAt,
        baselineComplete: inventory.pendingCount === 0,
        baselineRemaining: inventory.pendingCount,
        pendingRunId: '',
      });
      this.message = '本周期没有可学习的新数据';
      return;
    }
    if (this.cancelRequested) throw new LearningCancelledError();
    const runId = state.pendingRunId || buildRunId(this.now());
    this.activeRunId = runId;
    const runDir = this.runDir(runId);
    await mkdir(join(runDir, 'rollback', 'skills'), { recursive: true });
    const startedAt = this.now().toISOString();
    this.activeRunStartedAt = startedAt;
    this.activeSourceCounts = {
      ...EMPTY_COUNTS,
      sources: inventory.sources.length,
      threads: inventory.sources.filter((source) => source.kind === 'thread').length,
      knowledgeFiles: inventory.sources.filter((source) => source.kind === 'knowledge').length,
      uploadedFiles: inventory.sources.filter((source) => source.kind === 'uploaded-file').length,
      generatedFiles: inventory.sources.filter((source) => source.kind === 'generated-file').length,
    };
    this.message = '正在理解、验证并构造候选记忆与 Skill';
    const corpus = renderCorpus(inventory.sources);
    await writeFile(join(runDir, 'INPUT.md'), corpus, 'utf8');
    await this.writeState({ ...state, lastCheckedAt: startedAt, pendingRunId: runId });
    const result = await this.analyzeWithRuntime(runDir, corpus);
    if (this.cancelRequested) throw new LearningCancelledError();
    this.message = '正在验证并发布学习结果';
    const sourceByKey = new Map(inventory.sources.map((source) => [source.key, source]));
    const validated = validateModelResult(result, sourceByKey, new Map(inventory.memories.map((memory) => [memory.id, memory])));
    const protectedSkillCandidates = validated.result.skills.filter((proposal) => inventory.protectedSkillIds.includes(proposal.id ?? ''));
    if (protectedSkillCandidates.length > 0) {
      validated.result.skills = validated.result.skills.filter((proposal) => !inventory.protectedSkillIds.includes(proposal.id ?? ''));
      validated.rejectedCount += protectedSkillCandidates.length;
      validated.rejectionReasons.push(
        ...protectedSkillCandidates.map((proposal) => `Skill 候选“${proposal.name || proposal.id}”与内置或项目级 Skill 重名，后台不会覆盖。`),
      );
    }
    const counts: LearningCounts = {
      ...EMPTY_COUNTS,
      sources: inventory.sources.length,
      threads: inventory.sources.filter((source) => source.kind === 'thread').length,
      knowledgeFiles: inventory.sources.filter((source) => source.kind === 'knowledge').length,
      uploadedFiles: inventory.sources.filter((source) => source.kind === 'uploaded-file').length,
      generatedFiles: inventory.sources.filter((source) => source.kind === 'generated-file').length,
      rejected: result.rejected.length + validated.rejectedCount,
    };
    const rollback = await this.applyResult(runDir, validated.result, inventory, counts);
    const finishedAt = this.now().toISOString();
    const title = normalizeTitle(result.title);
    const summary: LearningRunSummary = {
      id: runId,
      title,
      displayName: `${localDay(this.now())} · ${title}`,
      status: 'completed',
      startedAt,
      finishedAt,
      reportPath: join(runDir, 'REPORT.md'),
      canRollback: rollback.memories.length > 0 || rollback.skills.length > 0 || rollback.knowledge.length > 0,
      counts,
    };
    const reportMarkdown = buildReport(validated.result, summary);
    await writeFile(join(runDir, 'REPORT.md'), reportMarkdown, 'utf8');
    const manifest: LearningManifest = {
      version: 1,
      summary,
      sourceHashes: inventory.processedHashes,
      rollback,
      modelResult: validated.result,
    };
    await this.writeManifest(runDir, manifest);
    await this.writeState({
      version: 1,
      sourceHashes: { ...state.sourceHashes, ...manifest.sourceHashes },
      lastSuccessfulAt: finishedAt,
      lastCheckedAt: finishedAt,
      lastLocalDay: localDay(this.now()),
      lastRetryAt: '',
      retryCount: 0,
      baselineComplete: inventory.pendingCount <= inventory.sources.length,
      baselineProcessed: state.baselineProcessed + inventory.sources.length,
      baselineRemaining: Math.max(0, inventory.pendingCount - inventory.sources.length),
      pendingRunId: '',
    });
    this.lastPendingSourceCount = Math.max(0, inventory.pendingCount - inventory.sources.length);
    this.message = '学习迭代已完成并自动应用';
  }

  private async isBusy(): Promise<boolean> {
    // desktop input idle is unknowable from this process (see header) - the
    // REAL busy signals available here are compliance tasks and running turns
    const compliance = this.complianceTasks ? await this.complianceTasks().catch(() => []) : [];
    if (compliance.some((task) => task.status === 'pending' || task.status === 'running')) return true;
    for (const turn of this.deps.store.listRunningTurns()) {
      if (turn.thread_id === this.activeLearningThreadId) continue;
      const thread = this.deps.store.getThread(turn.thread_id);
      if (String(thread?.title ?? '').startsWith(LEARNING_THREAD_TITLE_PREFIX)) continue;
      return true;
    }
    return false;
  }

  /** Optional compliance busy source (I1 service) - wired by the HTTP server
   * assembly; absent -> the family contributes no busy signal. */
  complianceTasks?: () => Promise<Array<{ status?: string }>>;

  private get knowledge(): FileKnowledgeStore | undefined {
    return this.deps.knowledgeStore;
  }

  private get memory(): FileMemoryStore | undefined {
    return this.deps.memoryStore;
  }

  /** Publishing paths fail NAMED when the target store is off
   * (JUSCITE_MEMORY/KNOWLEDGE=off) - never a silent skip. */
  private requireMemory(): FileMemoryStore {
    if (!this.memory) throw new Error('memory store is unavailable (JUSCITE_MEMORY=off) - cannot publish learning memories');
    return this.memory;
  }

  private requireKnowledge(): FileKnowledgeStore {
    if (!this.knowledge) throw new Error('knowledge store is unavailable (JUSCITE_KNOWLEDGE=off) - cannot publish learning notes');
    return this.knowledge;
  }

  private log(message: string, details?: Record<string, unknown>): void {
    if (this.deps.logError) this.deps.logError('learning-iteration', message, details);
    else process.stderr.write(`[learning-iteration] ${message}${details ? ` ${JSON.stringify(details)}` : ''}\n`);
  }

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  // ---- source collection --------------------------------------------------

  private async collectSources(state: LearningState): Promise<{
    sources: LearningSource[];
    pendingCount: number;
    memories: MemoryRecord[];
    processedHashes: Record<string, string>;
    protectedSkillIds: string[];
  }> {
    const candidates: LearningSource[] = [];
    // threads (skip learning threads themselves) - Store reads in contract shape
    const threads = this.deps.store.listThreads(500).filter((thread) => !String(thread.title ?? '').startsWith(LEARNING_THREAD_TITLE_PREFIX));
    const selectedThreads = threads
      .filter((thread) => {
        const fingerprint = hashJson({ updatedAt: new Date(thread.updated_at).toISOString(), title: thread.title, status: thread.status });
        return state.sourceHashes[`thread-meta:${thread.id}`] !== fingerprint;
      })
      .slice(0, MAX_THREADS);
    for (const thread of selectedThreads) {
      const detail = this.threadDetailObject(thread.id);
      const content = extractLearningThreadText(detail);
      const cursorFingerprint = hashJson({ updatedAt: new Date(thread.updated_at).toISOString(), title: thread.title, status: thread.status });
      const commonMetadata: Record<string, unknown> = {
        id: thread.id,
        updatedAt: new Date(thread.updated_at).toISOString(),
        relation: thread.relation ?? undefined,
        cursorKey: `thread-meta:${thread.id}`,
        cursorFingerprint,
        cursorGroup: `thread-batch:${thread.id}`,
      };
      if (content.trim()) {
        addChangedChunks(candidates, state, {
          baseKey: `thread:${thread.id}`,
          kind: 'thread',
          title: String(thread.title ?? '').trim() || thread.id,
          baseFingerprint: cursorFingerprint,
          content,
          metadata: commonMetadata,
        });
      }
      const processText = extractLearningProcessText(detail);
      if (processText.trim()) {
        addChangedChunks(candidates, state, {
          baseKey: `process:${thread.id}`,
          kind: 'process',
          title: `${String(thread.title ?? '').trim() || thread.id}·过程记录`,
          baseFingerprint: cursorFingerprint,
          content: processText,
          metadata: commonMetadata,
        });
      }
      await this.collectThreadFileSources({ state, candidates, threadId: thread.id, threadTitle: String(thread.title ?? '').trim() || thread.id, detail, commonMetadata });
    }
    // memories
    const memories = await this.fetchMemories();
    let changedDefinitionCount = 0;
    for (const memory of memories.filter((item) => !item.deletedAt)) {
      const key = `memory:${memory.id}`;
      const fingerprint = hashJson(memoryComparable(memory));
      if (state.sourceHashes[key] === fingerprint) continue;
      if (changedDefinitionCount >= MAX_MEMORY_AND_SKILLS) break;
      changedDefinitionCount += 1;
      candidates.push({
        key,
        kind: 'memory',
        title: memory.content.slice(0, 48),
        fingerprint,
        content: clipSource(JSON.stringify(memory, null, 2)),
        metadata: { id: memory.id, updatedAt: memory.updatedAt },
      });
    }
    // knowledge files (真 C2: tree + read plain text / extract structured docs)
    if (this.knowledge) {
      const tree = await this.knowledge.tree();
      const knowledgeFiles = flattenKnowledgeNodes(tree as never)
        .filter((node) => node.path)
        .filter((node) => state.sourceHashes[`knowledge-meta:${node.path}`] !== hashJson({ updatedAt: node.updatedAt, sizeBytes: node.sizeBytes }))
        .slice(0, MAX_KNOWLEDGE_FILES);
      for (const file of knowledgeFiles) {
        const path = String(file.path);
        let content = '';
        try {
          if (isPlainTextExtension(file.extension)) {
            content = (await this.knowledge.readFile(path, 'utf8')).content;
          } else {
            content = (await this.knowledge.extractText(path)).text;
          }
        } catch {
          continue;
        }
        if (!content.trim()) continue;
        addChangedChunks(candidates, state, {
          baseKey: `knowledge:${path}`,
          kind: 'knowledge',
          title: String(file.name ?? '') || basename(path),
          baseFingerprint: hashJson({ updatedAt: file.updatedAt, sizeBytes: file.sizeBytes }),
          content,
          metadata: {
            path,
            updatedAt: file.updatedAt,
            extension: file.extension,
            cursorKey: `knowledge-meta:${path}`,
            cursorFingerprint: hashJson({ updatedAt: file.updatedAt, sizeBytes: file.sizeBytes }),
          },
        });
      }
    }
    // skills (D2 same-source catalog; native = protected)
    let protectedSkillIds: string[] = [];
    if (!skillsDisabledByConfig()) {
      try {
        const catalog = sharedSkillCatalog();
        await catalog.ensureLoaded();
        const diag = catalog.diagnostics();
        protectedSkillIds = [...new Set(diag.skills.filter((skill) => skill.source === 'native').map((skill) => skill.id))];
        for (const skill of diag.skills) {
          if (changedDefinitionCount >= MAX_MEMORY_AND_SKILLS) break;
          const key = `skill:${skill.id}:${skill.root}`;
          const read = await readFile(join(resolve(skill.root), 'SKILL.md'), 'utf8').catch(() => '');
          if (!read.trim()) continue;
          const fingerprint = hashText(read);
          if (state.sourceHashes[key] === fingerprint) continue;
          changedDefinitionCount += 1;
          candidates.push({
            key,
            kind: 'skill',
            title: skill.name,
            fingerprint,
            content: clipSource(read),
            metadata: { id: skill.id, scope: skill.source, root: skill.root },
          });
        }
      } catch {
        // skill face unavailable -> no skill sources (honest empty family)
      }
    }
    const pendingCount = candidates.length;
    const sources = selectLearningSources(candidates);
    const processedHashes: Record<string, string> = Object.fromEntries(sources.map((source) => [source.key, source.fingerprint]));
    const selectedCountByBase = countSourcesByBase(sources);
    const candidateCountByBase = countSourcesByBase(candidates);
    const selectedCountByCursorGroup = countSourcesByMetadata(sources, 'cursorGroup');
    const candidateCountByCursorGroup = countSourcesByMetadata(candidates, 'cursorGroup');
    for (const source of sources) {
      const cursorGroup = source.metadata?.cursorGroup;
      if (typeof cursorGroup === 'string') {
        if (selectedCountByCursorGroup.get(cursorGroup) !== candidateCountByCursorGroup.get(cursorGroup)) continue;
      } else {
        const baseKey = typeof source.metadata?.baseKey === 'string' ? source.metadata.baseKey : source.key;
        if (selectedCountByBase.get(baseKey) !== candidateCountByBase.get(baseKey)) continue;
      }
      const cursorKey = source.metadata?.cursorKey;
      const cursorFingerprint = source.metadata?.cursorFingerprint;
      if (typeof cursorKey === 'string' && typeof cursorFingerprint === 'string') {
        processedHashes[cursorKey] = cursorFingerprint;
      }
    }
    return { sources, pendingCount, memories, processedHashes, protectedSkillIds };
  }

  private async collectThreadFileSources(input: {
    state: LearningState;
    candidates: LearningSource[];
    threadId: string;
    threadTitle: string;
    detail: Record<string, unknown>;
    commonMetadata: Record<string, unknown>;
  }): Promise<void> {
    const thread = this.deps.store.getThread(input.threadId);
    const workspace = typeof thread?.workspace === 'string' && thread.workspace ? resolve(thread.workspace) : '';
    // generated files: real file_change tool items of this thread's workspace
    if (workspace) {
      const generatedPaths = await resolveLearningGeneratedPaths(input.detail, workspace);
      for (const filePath of generatedPaths.slice(0, MAX_THREAD_FILES)) {
        const info = await stat(filePath).catch(() => null);
        if (!info?.isFile() || info.size > MAX_LOCAL_FILE_BYTES) continue;
        const content = await readLearningFileText(filePath);
        if (!content.trim()) continue;
        const relativePath = relative(workspace, filePath).split(sep).join('/');
        addChangedChunks(input.candidates, input.state, {
          baseKey: `generated-file:${hashText(filePath)}`,
          kind: 'generated-file',
          title: `${input.threadTitle}·Agent 产出·${basename(filePath)}`,
          baseFingerprint: hashJson({ path: relativePath, size: info.size, updatedAt: info.mtime.toISOString() }),
          content,
          metadata: {
            ...input.commonMetadata,
            path: relativePath,
            fileName: basename(filePath),
            sourceOrigin: 'agent-output',
          },
        });
      }
    }
    // uploaded files ride the attachments face (C4/ROADMAP B6) - absent here,
    // so the family contributes zero sources (original !response.ok -> skip)
  }

  // ---- analysis turn (real TurnManager pipeline) ---------------------------

  private async analyzeWithRuntime(runDir: string, corpus: string): Promise<LearningModelResult> {
    const thread = this.deps.store.createThread({
      id: `thread_${randomUUID()}`,
      title: `${LEARNING_THREAD_TITLE_PREFIX} ${basename(runDir)}`,
      status: 'idle',
      mode: 'agent',
      workspace: runDir,
      model: this.deps.servedModel,
    });
    this.activeLearningThreadId = thread.id;
    let prompt = buildLearningPrompt(corpus);
    let parseError: unknown;
    for (let attempt = 0; attempt < MAX_MODEL_RESULT_ATTEMPTS; attempt += 1) {
      const lastText = await this.runLearningTurn(thread.id, prompt);
      const outputName = attempt === 0 ? 'MODEL_OUTPUT.txt' : `MODEL_OUTPUT_RETRY_${attempt}.txt`;
      await writeFile(join(runDir, outputName), lastText, 'utf8');
      try {
        return parseLearningModelResult(lastText);
      } catch (error) {
        parseError = error;
        if (attempt + 1 >= MAX_MODEL_RESULT_ATTEMPTS) break;
        this.message = '学习结果格式异常，正在自动修复并重试';
        prompt = buildLearningRepairPrompt(error);
      }
    }
    throw parseError instanceof Error ? parseError : new Error(errorMessage(parseError));
  }

  private async runLearningTurn(threadId: string, prompt: string): Promise<string> {
    const { turnId } = this.deps.turns.startTurn(threadId, { prompt, mode: 'agent' });
    const deadline = Date.now() + TURN_TIMEOUT_MS;
    let lastText = '';
    let consecutiveTransientPollFailures = 0;
    while (Date.now() < deadline) {
      if (this.cancelRequested) {
        this.interruptLearningTurn(threadId, turnId);
        throw new LearningCancelledError();
      }
      await sleep(1500);
      let turn: { status: string; error?: string } | undefined;
      try {
        const row = this.deps.store.getTurn(turnId);
        turn = row ? { status: row.status, error: row.error } : undefined;
        consecutiveTransientPollFailures = 0;
      } catch (error) {
        if (isRecoverableLearningRuntimeError(error)) {
          consecutiveTransientPollFailures += 1;
          if (consecutiveTransientPollFailures <= 5) {
            this.message = '运行时连接恢复中，正在继续等待本轮学习';
            continue;
          }
        }
        throw error;
      }
      lastText = this.deps.store.latestAssistantText(threadId) || lastText;
      if (!turn || turn.status === 'queued' || turn.status === 'running') continue;
      if (turn.status !== 'completed') {
        throw new Error(
          String(turn.error ?? '').trim()
            || learningTurnFailureDetail(this.threadDetailObject(threadId), turnId, turn.status ?? 'failed', lastText),
        );
      }
      if (!lastText) throw new Error('学习线程没有返回分析结果。');
      return lastText;
    }
    this.interruptLearningTurn(threadId, turnId);
    throw new Error('学习线程执行超时。');
  }

  private interruptLearningTurn(threadId: string, turnId: string): void {
    try {
      this.deps.turns.interruptTurn(threadId, turnId, false);
    } catch {
      // best effort (original .catch(() => void 0))
    }
  }

  /** Thread detail in the contract wire shape the extraction helpers read. */
  private threadDetailObject(threadId: string): Record<string, unknown> {
    const thread = this.deps.store.getThread(threadId);
    if (!thread) return {};
    const turns = this.deps.store.listTurnsOfThread(threadId).map((turn) => ({
      id: turn.id,
      status: turn.status,
      error: turn.error,
      items: this.deps.store.listItemsOfTurn(turn.id).map((item) => item as unknown as Record<string, unknown>),
    }));
    return {
      id: thread.id,
      title: thread.title,
      status: thread.status,
      workspace: thread.workspace,
      updatedAt: new Date(thread.updated_at).toISOString(),
      turns,
    };
  }

  // ---- publish + rollback -------------------------------------------------

  private async applyResult(
    runDir: string,
    result: LearningModelResult,
    inventory: { memories: MemoryRecord[]; protectedSkillIds: string[] },
    counts: LearningCounts,
  ): Promise<RollbackPlan> {
    const rollback: RollbackPlan = { memories: [], skills: [], knowledge: [] };
    const memoryById = new Map(inventory.memories.map((item) => [item.id, item]));
    try {
      for (const proposal of result.memories) {
        if (proposal.action === 'create') {
          const memory = await this.requireMemory().create({
            content: String(proposal.content ?? ''),
            scope: (['user', 'workspace', 'project'].includes(String(proposal.scope)) ? proposal.scope : 'user') as MemoryScope,
            category: (proposal.category ?? 'preference') as MemoryCategory,
            recallPolicy: (proposal.recallPolicy === 'always' ? 'always' : 'relevant'),
            captureSource: 'automatic',
            tags: [...new Set([...(proposal.tags ?? []), 'learning-iteration'])],
            confidence: Math.max(proposal.confidence ?? 0.8, 0.8),
            origin: 'learning-iteration',
            sourceIterationId: this.activeRunId,
            evidence: (proposal.evidence ?? []) as { sourceKey: string; note?: string }[],
          });
          if (!memory.id) throw new Error('创建学习记忆后未返回 id。');
          rollback.memories.push({ action: 'delete-created', id: memory.id, afterHash: hashJson(memoryComparable(memory)) });
          counts.memoriesCreated += 1;
          continue;
        }
        const id = proposal.id?.trim();
        const before = id ? memoryById.get(id) : undefined;
        if (!id || !before) continue;
        const patch: Record<string, unknown> =
          proposal.action === 'disable'
            ? { disabled: true }
            : {
                ...(proposal.content ? { content: proposal.content } : {}),
                ...(proposal.scope ? { scope: proposal.scope } : {}),
                ...(proposal.category ? { category: proposal.category } : {}),
                ...(proposal.recallPolicy ? { recallPolicy: proposal.recallPolicy } : {}),
                ...(proposal.tags ? { tags: [...new Set([...proposal.tags, 'learning-iteration'])] } : {}),
                ...(proposal.confidence !== undefined ? { confidence: proposal.confidence } : {}),
              };
        const memory = await this.requireMemory().update(id, patch as MemoryUpdateRequest);
        rollback.memories.push({ action: 'restore', id, before, afterHash: hashJson(memoryComparable(memory)) });
        if (proposal.action === 'disable') counts.memoriesDisabled += 1;
        else counts.memoriesUpdated += 1;
      }
      const userSkillRoot = resolve(defaultSkillConfig().userSkillRoot);
      for (const proposal of result.skills) {
        const targetPath = join(userSkillRoot, String(proposal.id));
        const existed = existsSync(targetPath);
        const backupPath = join(runDir, 'rollback', 'skills', String(proposal.id));
        if (existed) {
          await cp(targetPath, backupPath, { recursive: true });
        }
        await installGeneratedSkill(targetPath, proposal, this.activeRunId, (proposal.tests ?? []) as SkillTest[]);
        if (!skillsDisabledByConfig()) await sharedSkillCatalog().refresh().catch(() => undefined);
        rollback.skills.push({
          action: existed ? 'restore' : 'delete-created',
          id: String(proposal.id),
          targetPath,
          ...(existed ? { backupPath } : {}),
          afterHash: await hashDirectory(targetPath),
        });
        if (existed) counts.skillsUpdated += 1;
        else counts.skillsCreated += 1;
      }
      const appliedKnowledgeNotes: KnowledgeNoteProposal[] = [];
      for (const proposal of result.knowledgeNotes) {
        const path = String(proposal.path ?? '');
        const beforeContent = await this.readKnowledgeFileOptional(path);
        if (proposal.action === 'create' && beforeContent !== null) {
          counts.rejected += 1;
          continue;
        }
        if (proposal.action === 'update' && (beforeContent === null || !beforeContent.includes(LEARNING_KNOWLEDGE_MARKER))) {
          counts.rejected += 1;
          continue;
        }
        const content = renderLearningKnowledgeNote(proposal, this.activeRunId, this.now());
        await this.requireKnowledge().writeFile({ path, content, encoding: 'utf8' });
        rollback.knowledge.push({
          action: beforeContent === null ? 'delete-created' : 'restore',
          path,
          ...(beforeContent !== null ? { beforeContent } : {}),
          afterHash: hashText(content),
        });
        if (beforeContent === null) counts.knowledgeNotesCreated += 1;
        else counts.knowledgeNotesUpdated += 1;
        appliedKnowledgeNotes.push(proposal);
      }
      result.knowledgeNotes = appliedKnowledgeNotes;
      if (rollback.knowledge.length > 0) {
        await this.requireKnowledge().sync({});
      }
      return rollback;
    } catch (error) {
      await this.rollbackApplied(rollback).catch((rollbackError) => {
        this.log('Failed to rollback partial publish', { message: errorMessage(rollbackError) });
      });
      throw error;
    }
  }

  private async rollbackApplied(rollback: RollbackPlan): Promise<void> {
    for (const operation of [...rollback.knowledge].reverse()) {
      if (operation.action === 'delete-created') {
        await this.requireKnowledge().delete(operation.path);
      } else if (operation.beforeContent !== undefined) {
        await this.requireKnowledge().writeFile({ path: operation.path, content: operation.beforeContent, encoding: 'utf8' });
      }
    }
    if (rollback.knowledge.length > 0) {
      await this.requireKnowledge().sync({});
    }
    for (const operation of [...rollback.skills].reverse()) {
      await rm(operation.targetPath, { recursive: true, force: true });
      if (operation.action === 'restore' && operation.backupPath) {
        await cp(operation.backupPath, operation.targetPath, { recursive: true });
      }
    }
    for (const operation of [...rollback.memories].reverse()) {
      if (operation.action === 'delete-created') {
        await this.requireMemory().delete(operation.id);
      } else if (operation.before) {
        await this.requireMemory().update(operation.id, memoryRestorePatch(operation.before) as MemoryUpdateRequest);
      }
    }
  }

  private async readKnowledgeFileOptional(path: string): Promise<string | null> {
    if (!this.knowledge) return null;
    try {
      return (await this.knowledge.readFile(path, 'utf8')).content;
    } catch (error) {
      if ((error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') return null;
      throw error;
    }
  }

  private async fetchMemories(): Promise<MemoryRecord[]> {
    if (!this.memory) return [];
    return this.memory.list({ includeDeleted: true });
  }

  // ---- records ------------------------------------------------------------

  private learningRoot(): string {
    return join(this.deps.dataDir, 'learning-iterations');
  }

  private runDir(id: string): string {
    return join(this.learningRoot(), 'runs', id);
  }

  private async readState(): Promise<LearningState> {
    try {
      const parsed = JSON.parse(await readFile(join(this.learningRoot(), 'state.json'), 'utf8')) as Record<string, unknown>;
      return {
        version: 1,
        sourceHashes: (isRecord(parsed.sourceHashes) ? parsed.sourceHashes : {}) as Record<string, string>,
        lastSuccessfulAt: typeof parsed.lastSuccessfulAt === 'string' ? parsed.lastSuccessfulAt : '',
        lastCheckedAt: typeof parsed.lastCheckedAt === 'string' ? parsed.lastCheckedAt : '',
        lastLocalDay: typeof parsed.lastLocalDay === 'string' ? parsed.lastLocalDay : '',
        lastRetryAt: typeof parsed.lastRetryAt === 'string' ? parsed.lastRetryAt : '',
        retryCount: typeof parsed.retryCount === 'number' ? parsed.retryCount : 0,
        baselineComplete: parsed.baselineComplete === true,
        baselineProcessed: typeof parsed.baselineProcessed === 'number' ? parsed.baselineProcessed : 0,
        baselineRemaining: typeof parsed.baselineRemaining === 'number' ? parsed.baselineRemaining : 0,
        pendingRunId: typeof parsed.pendingRunId === 'string' ? parsed.pendingRunId : '',
      };
    } catch {
      return defaultState();
    }
  }

  private async writeState(state: LearningState): Promise<void> {
    await atomicJsonWrite(join(this.learningRoot(), 'state.json'), state);
  }

  private async readRecordSummaries(): Promise<LearningRunSummary[]> {
    const runsRoot = join(this.learningRoot(), 'runs');
    const entries = await readdir(runsRoot, { withFileTypes: true }).catch(() => []);
    const summaries = await Promise.all(
      entries
        .filter((entry) => entry.isDirectory())
        .map((entry) => this.readManifest(join(runsRoot, entry.name)).then((manifest) => manifest.summary).catch(() => null)),
    );
    return summaries.filter((summary): summary is LearningRunSummary => Boolean(summary)).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  private async readManifest(runDir: string): Promise<LearningManifest> {
    const manifest = JSON.parse(await readFile(join(runDir, 'manifest.json'), 'utf8')) as LearningManifest;
    return {
      ...manifest,
      summary: { ...manifest.summary, counts: normalizeLearningCounts(manifest.summary.counts) },
      rollback: {
        memories: manifest.rollback?.memories ?? [],
        skills: manifest.rollback?.skills ?? [],
        knowledge: manifest.rollback?.knowledge ?? [],
      },
      ...(manifest.modelResult
        ? {
            modelResult: {
              ...manifest.modelResult,
              memories: manifest.modelResult.memories ?? [],
              skills: manifest.modelResult.skills ?? [],
              knowledgeNotes: manifest.modelResult.knowledgeNotes ?? [],
              rejected: manifest.modelResult.rejected ?? [],
            },
          }
        : {}),
    };
  }

  private async writeManifest(runDir: string, manifest: LearningManifest): Promise<void> {
    await mkdir(runDir, { recursive: true });
    await atomicJsonWrite(join(runDir, 'manifest.json'), manifest);
  }

  private async writeFailureRecord(error: unknown): Promise<void> {
    if (!this.activeRunId) return;
    const runDir = this.runDir(this.activeRunId);
    const failedAt = this.now().toISOString();
    const summary: LearningRunSummary = {
      id: this.activeRunId,
      title: '学习迭代失败',
      displayName: `${localDay(this.now())} · 学习迭代失败`,
      status: 'failed',
      startedAt: this.activeRunStartedAt || failedAt,
      finishedAt: failedAt,
      reportPath: join(runDir, 'REPORT.md'),
      canRollback: false,
      counts: { ...this.activeSourceCounts },
    };
    const message = errorMessage(error);
    await mkdir(runDir, { recursive: true });
    await writeFile(
      join(runDir, 'REPORT.md'),
      `# 学习迭代失败\n\n> 本轮没有成功发布，不占用今日额度。\n\n## 错误\n\n${message}\n\n## 后续处理\n\n系统会按退避策略重新检查；不存在部分发布。\n`,
      'utf8',
    );
    await this.writeManifest(runDir, { version: 1, summary, sourceHashes: {}, rollback: { memories: [], skills: [], knowledge: [] } });
  }
}

// ---------------------------------------------------------------------------
// generated-file resolution (original semantics, per-thread workspace)
// ---------------------------------------------------------------------------

async function resolveLearningGeneratedPaths(object: Record<string, unknown>, workspaceRoot: string): Promise<string[]> {
  const items = threadItemsOf(object);
  const successfulCallIds = new Set(
    items
      .filter((item) => item.kind === 'tool_result' && item.isError !== true)
      .map((item) => (typeof item.callId === 'string' ? item.callId : ''))
      .filter(Boolean),
  );
  const rawPaths = new Set<string>();
  for (const item of items) {
    if (item.kind !== 'tool_call' || item.toolKind !== 'file_change') continue;
    if (typeof item.toolName === 'string' && item.toolName.startsWith('knowledge_')) continue;
    const callId = typeof item.callId === 'string' ? item.callId : '';
    if (successfulCallIds.size > 0 && callId && !successfulCallIds.has(callId)) continue;
    collectKnownFilePaths(item.arguments, rawPaths);
    const result = items.find((candidate) => candidate.kind === 'tool_result' && candidate.callId === callId);
    collectKnownFilePaths(result?.output, rawPaths);
  }
  const workspace = await resolveRealpath(workspaceRoot).catch(() => resolve(workspaceRoot));
  const resolvedPaths: string[] = [];
  for (const rawPath of rawPaths) {
    const candidate = isAbsolute(rawPath) ? resolve(rawPath) : resolve(workspace, rawPath);
    const actual = await resolveRealpath(candidate).catch(() => '');
    if (!actual || !pathIsInside(actual, workspace) || isLearningInternalPath(actual, workspace)) continue;
    const extension = extname(actual).toLowerCase();
    if (!isPlainTextExtension(extension) && !LEARNING_EXTRACTABLE_EXTENSIONS.has(extension)) continue;
    resolvedPaths.push(actual);
  }
  return [...new Set(resolvedPaths)];
}

async function resolveRealpath(path: string): Promise<string> {
  return realpath(path);
}

async function readLearningFileText(filePath: string): Promise<string> {
  if (!filePath) return '';
  const info = await stat(filePath).catch(() => null);
  if (!info?.isFile() || info.size > MAX_LOCAL_FILE_BYTES) return '';
  const extension = extname(filePath).toLowerCase();
  if (isPlainTextExtension(extension)) return readFile(filePath, 'utf8').catch(() => '');
  if (LEARNING_EXTRACTABLE_EXTENSIONS.has(extension)) {
    // structured docs need the extraction face (C4/knowledge extract-text);
    // the runtime knowledge store's extractText serves it when available
    return '';
  }
  return '';
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
