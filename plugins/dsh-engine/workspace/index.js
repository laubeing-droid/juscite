/**
 * Juscite workspace — Host half (LEGACY-PARITY §3-⑥, A11/A21/A16 的"材料"一面).
 *
 * Two capabilities the old product exposed through `mcp-workspace`:
 *
 *   1. **案卷目录**：读案件里的 `workspace_path`（`@juscite/dsh-cases` 拥有的
 *      `cases.db`，这里只读打开），列出文件、读文本、按内容检索。所有路径都被
 *      约束在该目录内（拒绝 `..` 与绝对路径越界），读取与检索都有字节/条数上限。
 *   2. **研究记录**：每个案件一份 JSON（`$DSH_HOME/data/juscite-research/<case>.json`），
 *      保存主题、要点与候选法源/判例，供后续检索复用。
 *
 * 旧产品的 3 个技能资源工具（`list/read/search_skill_resources`）**不在此实现**：
 * DSH 原生 Skills 已覆盖同一职责（见 LEGACY-PARITY A28/A11）。
 *
 * 存储：cases.db 只读；研究记录是 JSON 文件。路径可用 `JUSCITE_CASES_DB` /
 * `JUSCITE_RESEARCH_DIR` 覆盖。
 *
 * HTTP API (same-origin, mounted on the DSH web server):
 *
 *   GET  /api/juscite-workspace/files?caseId=&subpath=&limit=
 *   GET  /api/juscite-workspace/file?caseId=&path=&maxBytes=
 *   GET  /api/juscite-workspace/search?caseId=&q=&limit=
 *   GET  /api/juscite-workspace/research?caseId=
 *   POST /api/juscite-workspace/research/save   { caseId, topic?, notes?, candidates? }
 *
 * @module @juscite/dsh-workspace
 */

import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, statSync, accessSync, constants, writeFileSync } from 'node:fs'
import {createHash,randomUUID} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {readRegistryWorkspace} from './browser/registry.js'
import {mountConversion} from './conversion-jobs.js'
import {createUploadJobs} from './uploads.js'
import { lstat, mkdir, open, readFile, readdir, rename, rmdir, stat, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { registerCodeExecution } from './code-execution.js'
import {registerImageTools} from './images.js'
import {createChangeCapture,registerChangeRoutes} from './changes.js'
import { registerWorkspaceCommandTools } from './commands.js'
import {mountWorkspaceGovernance} from './confirmations.js'
import {registerDocumentTools,registerCaseDocumentFindFace,caseDocumentsStats,CASE_DOCUMENTS_STATS_TOOL_DESCRIPTION} from './documents.js'
import {createMentionsService,MENTION_TYPES} from './mentions.js'
import { createSelectedMaterials, registerPresentTool, assertObjectOwnership, registerObjectOwnershipResolver, releaseObjectOwnershipResolvers } from './selected-materials.js'
import { createCitationsService } from './citations.js'
import { structuredPath, extractFile, extractFileDetailed, DOC_WORKER_EXTRACTOR_VERSION, revisionKey, EXTRACTABLE_EXTENSIONS } from './extract.mjs'
import { redactDocx } from './docx-redact.mjs'
import { mountBackupRoutes, createBackupService } from './backup.js'
import { mountBackupSchedule } from './backup-schedule.js'
import { registerWorkspaceSync, mountWorkspaceSyncRoutes, createSyncAdapter, mountSyncRoutes } from './sync.js'
import { registerTransfers, mountTransfers } from './transfers.js'
import { createCleanupService } from './data-cleanup.js'
import { mountProfileRoutes, importLegacyProfile, readProfessionalProfile, saveProfessionalProfile } from './profile.js'
import { createOrganizationsService, mountOrganizationRoutes } from './organizations.js'
import { mountProfilePreferences } from './profile-preferences.js'
import {createSecurityEvents,mountSecurityEventRoutes} from './security-events.js'
import { mountAccessRoutes } from './access.js'
import { createAccountDataService, mountAccountDataRoutes } from './account-data.js'
import { mountSharingRoutes, mountExchange } from './sharing.js'
import { createSsoService, mountSsoRoutes } from './sso.js'
import { createResourceOtpService, mountResourceOtpRoutes } from './resource-otp.js'
import { mountDepartureRoutes } from './departure.js'
import { createTeamAccessService, mountTeamRoutes } from './team-access.js'
import { mountPrivacyRoutes } from './privacy.js'
import { mountPrivacyControlRoutes } from './privacy-control.js'
import { mountComplianceRoutes, registerComplianceTool } from './compliance.js'
import { mountIntakeRoutes, createFolderWatcher, discoverWorkspaceRoots, workspaceRootStatus, readWorkspaceRootRegistry, writeWorkspaceRootRegistry, relocatePreview, relocateWorkspaceRoot, collectRootRefs } from './intake.js'
import { createInboxService } from './intake-inbox.js'
import { officeRuntime } from './intake-document.js'
import {createMaterialOcrService, createOcrProbes} from './material-ocr.js'
import { registerVideo } from './video.js'
import { registerMediaGeneration } from './media-generation.js'
import { createGroupDiscussionService } from './group-discussion.js'
import { createDevicesService, mountDeviceRoutes } from './devices.js'
import { createDeviceSyncService } from './device-sync.js'
import { guardedFetch, guardedBackupFetch, resolvedAddressFetch } from './web-network.mjs'
import { registerNetworkResearchTools } from './network-research.js'
import { mountComposerRefineRoutes } from './composer-refine.js'
import { mountVoiceRoutes } from './voice.js'
import { mountFinanceSort } from './finance-sort.js'
import { mountWorkspaceReports } from './reports.js'
import { mountElectronicDataRoutes } from './electronic-data.js'
import { registerFiles, resolveInRoot, realpathGuard, folderMoveIsAcyclic } from './files.js'
import { createMaterialsStore, readMaterialSegment, moveMaterialFile, createMaterialsService } from './materials.js'
import { createClassifierService } from './material-classifier.js'
import { registerFilesBatch } from './files-batch.js'
import { createRenameBatchesService, mountRenameBatches } from './rename-batches.js'
import { mountCertificateOcr, createMaterialJobs, createMaterialJobsService, createCourtDocumentService, mountMaterialJobExtensions, mountParseSettingsRoutes, probeEncryption, createMaterialPageRenderer, createVisionTranscriptionService, markStaleByFid } from './material-jobs.js'
import { createMaterialIndex } from './material-index.js'
import { createWorkspaceResources, renderThumbnailWithWorker, clampThumbnailWidth, createResourcePolicies, mountResourcePolicyRoutes, createResourceScopes, mountResourceScopeRoutes } from './resources.js'
import { createTaskDurationSampler } from './task-duration.js'
import { layoutInstalled } from './video/context.js'
import { layoutRecognizer } from './video/worker-client.js'
import { pdfPageRecognizer, recognizeImageDocument, runOcrWorker } from './intake-document.js'
import { createResearchService, createResearchJobs, mountResearchJobs, mountResearchExtensions, loopback, createResearchDelivery, artifactIntentFromUserMessage } from './research.js'
import { createDerivedDocumentsService, registerDerivedTools, DERIVED_WORKSPACE_TOOL_IDS } from './derived-documents.js'
import { createWebResearchTools } from './web-research.mjs'
import { registerWebSearch, createWebSearchSender, discoverMcpSearch, PUBLIC_SEARCH_BACKENDS } from './web-search.js'
import { workspaceWebSearch, availableWebSearchEngines } from './web-search.mjs'
import { mountProviderStatus, mountOcrStatus } from './provider-status.js'
import { mountUsageAnalytics, composeReadiness } from './usage-analytics.js'
import { createRecipePolicy, lintRecipe, effectiveTools, RECIPES, RECIPE_TOOL_TABLE, validateLeafOutput, renderSteering, renderRecipeDraft, createRecipeStepRunner } from './recipe-policy.js'
import { createResearchLog, appendLogSection, replyToAnnotation, readLog } from './research-log.js'

/** Stable Cordis plugin name; matches the profile patch row id. */
export const name = 'juscite-workspace'

/** The tool registry and the authenticated API channel are the two services this row needs. */
export const inject = ['tools', 'connection', 'keychain', 'modelText', 'threadRead']

/** Directory entries skipped by both listing and search. */
const SKIP_DIRS = new Set(['node_modules', '.git', '.svn', '__pycache__', '.idea', '.vscode'])

/** 案卷目录的四件套（旧产品 `CASE_WORKSPACE_SUBDIRS`）。 */
export const WORKSPACE_SUBDIRS = ['documents', 'evidence', 'notes', 'outputs']

/** material-jobs ocrRunner 的整件图片分支扩展（P01-W03；PDF 逐页走 pdfPageRecognizer）。 */
const IMAGE_OCR_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.tif', '.tiff'])

/** Create the four case subdirectories; returns the ones that were missing. */
async function ensureWorkspaceDirs(root) {
  const created = []
  for (const name of WORKSPACE_SUBDIRS) {
    const target = join(root, name)
    if (existsSync(target)) continue
    await mkdir(target, { recursive: true })
    created.push(name)
  }
  return created
}

// ---------------------------------------------------------------------------
// K0046（P07-W01）：案卷便携元数据。四目录就位后首次生成 case.yaml（主档字段，
// YAML 值正确转义——冒号/多行标题可导出）与 AGENTS.md（含『## 待办』产品标记块
// 初始内容）。已有文件一律不覆盖；workspace_path 解析保持读 cases 表不变。
// ---------------------------------------------------------------------------

/** YAML 双引号标量转义（\ " 与控制字符；换行折叠为 YAML 双引号内的 \n 转义）。 */
function yamlQuote(value) {
  const escaped = String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r\n/g, '\\n')
    .replace(/\r/g, '\\n')
    .replace(/\n/g, '\\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, (ch) => {
      return '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0')
    })
  return '"' + escaped + '"'
}

/** 按 cases 主档行组装 case.yaml 文本（闭集字段；未登记写空串）。 */
function buildCaseYaml(row) {
  const fields = [
    ['title', row.title],
    ['case_no', row.case_no],
    ['party', row.party],
    ['owner', row.owner],
    ['stage', row.stage],
    ['case_id', row.id],
  ]
  return `${fields.map(([key, value]) => `${key}: ${yamlQuote(value ?? '')}`).join('\n')}\n`
}

/** AGENTS.md 初始内容（仅本产品『## 待办』标记块；正文留给用户与 butler 同步）。 */
function buildAgentsMdInitial(caseTitle) {
  return `# ${caseTitle}\n\n## 待办\n\n- （暂无待办）\n`
}

/**
 * 四目录就位后补便携元数据：case.yaml / AGENTS.md 缺失时首次生成，已有文件
 * 一律不覆盖。返回本次新建的文件名列表。
 */
async function ensurePortableMetadata(root, caseRow) {
  const created = []
  const yamlPath = join(root, 'case.yaml')
  if (!existsSync(yamlPath)) {
    await writeFile(yamlPath, buildCaseYaml(caseRow), 'utf8')
    created.push('case.yaml')
  }
  const agentsPath = join(root, 'AGENTS.md')
  if (!existsSync(agentsPath)) {
    await writeFile(agentsPath, buildAgentsMdInitial(caseRow.title ?? ''), 'utf8')
    created.push('AGENTS.md')
  }
  return created
}

/**
 * Open the cases database read-write (only 自动回填 会写，见 {@link caseAutofill}).
 * @returns {DatabaseSync}
 */
function openCasesDbReadWrite() {
  const dbPath = resolveCasesDbPath()
  const db = new DatabaseSync(dbPath)
  db.exec('PRAGMA busy_timeout = 4000')
  return db
}

/** Heuristic field extraction from a legal document's plain text. */
export function extractCaseFields(text) {
  const source = String(text ?? '')
  const fields = {}
  const caseNo = /([（(]\d{4}[)）][^\s，。；;、]{1,24}号)/.exec(source)
  if (caseNo !== null) fields.case_no = caseNo[1]
  const court = /([\u4e00-\u9fa5]{2,20}人民法院)/.exec(source)
  if (court !== null) fields.subtitle = court[1]
  const party = /(?:原告|申请人)[：:]\s*([^\n，。；;]{1,30})/.exec(source)
  if (party !== null) fields.party = `原告：${party[1].trim()}`
  const amount = /(?:标的额|诉讼标的|金额|价款|欠款)[：:]?\s*(?:人民币)?\s*([0-9][0-9,，]*(?:\.[0-9]+)?)\s*(万元|元)?/.exec(source)
  if (amount !== null) fields.amount = `${amount[1].replace(/[,，]/g, '')}${amount[2] ?? ''}`
  const cause = /案由[：:]\s*([^\n，。；;]{2,20})/.exec(source)
  if (cause !== null) fields.case_type = cause[1].trim()
  return fields
}

/**
 * 从一份案卷材料抽字段并回填案件（默认只填空字段）。
 * @param {{ root: string }} found - readWorkspacePath 结果.
 * @param {string} inputPath - 相对案卷路径.
 * @param {{ overwrite?: boolean }} [options]
 */
async function caseAutofill(found, inputPath, options = {}) {
  const target = resolveInside(found.root, inputPath)
  if (!existsSync(target)) throw workspaceError(`文件不存在: ${inputPath}`, 404)
  const extracted = await extractFile(await readFile(target), target)
  if (extracted.text.trim() === '') throw workspaceError('材料没有可提取的文本（扫描件需 OCR）', 400)
  const fields = extractCaseFields(extracted.text)
  const names = Object.keys(fields)
  if (names.length === 0) {
    return { caseId: found.caseId, extracted: {}, updated: [], skipped: [] }
  }
  const db = openCasesDbReadWrite()
  try {
    const row = db.prepare('SELECT case_no, subtitle, party, amount, case_type FROM cases WHERE id = ?').get(found.caseId)
    if (row === undefined) throw workspaceError(`案件不存在: ${found.caseId}`, 404)
    const updated = []
    const skipped = []
    for (const name of names) {
      const current = String(row[name] ?? '').trim()
      if (current !== '' && options.overwrite !== true) {
        skipped.push(name)
        continue
      }
      db.prepare(`UPDATE cases SET ${name} = ?, updated_at = ? WHERE id = ?`)
        .run(String(fields[name]), new Date().toISOString(), found.caseId)
      updated.push(name)
    }
    return { caseId: found.caseId, extracted: fields, updated, skipped }
  } finally {
    db.close()
  }
}
// P13-W158（G033）：外发净化跨插件调用走 docs 业务通道（staging 按插件目录独立
// 复制，跨插件相对 import 断链；净化实现唯一真源在 docs/docx-metadata.js）。本
// helper 为 DSH-REAL-01 cases/leads.js 同款 businessRequest 纯运输段（仅本机
// 127.0.0.1、带运行时令牌、非 2xx 抛具名错误），不复制 docs 业务。
async function docsBusinessRequest(path, body) {
  if (!process.env.JUSCITE_RUNTIME_URL) throw workspaceError('本机业务接口未接通（docs 净化通道不可用）', 503)
  const url = new URL(path, process.env.JUSCITE_RUNTIME_URL)
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') throw workspaceError('业务请求仅允许本机127.0.0.1', 400)
  const headers = { 'content-type': 'application/json' }
  if (process.env.JUSCITE_RUNTIME_TOKEN) headers.authorization = `Bearer ${process.env.JUSCITE_RUNTIME_TOKEN}`
  const response = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) })
  const result = await response.json().catch(() => ({}))
  if (!response.ok) {
    // 拒发逐部件具名（G033）：blocked 部件清单拼进错误文本，不只留笼统原因
    const parts = Array.isArray(result.blocked)
      ? `；逐部件：${result.blocked.map((entry) => `${entry.part}（${entry.reason}）`).join('、')}` : ''
    throw workspaceError(String(result.error ?? result.message ?? `业务接口HTTP ${response.status}`) + parts, response.status)
  }
  return result
}

/**
 * 归一化 + 脱敏一份 docx：读 → redactDocx → 写 `outputs/`。
 * @param {{ root: string }} found - readWorkspacePath 的结果.
 * @param {string} inputPath - 相对案卷路径.
 * @param {string} [outputName] - 输出文件名（相对 outputs/）.
 */
async function redactCaseDocx(found, inputPath, outputName = '') {
  const target = resolveInside(found.root, inputPath)
  if (!existsSync(target)) throw workspaceError(`文件不存在: ${inputPath}`, 404)
  if (!target.toLowerCase().endsWith('.docx')) {
    throw workspaceError('目前只支持 .docx（老 .doc 请先另存为 docx）', 400)
  }
  const buffer = await readFile(target)
  let result
  try {
    result = redactDocx(buffer)
  } catch (error) {
    throw workspaceError(error instanceof Error ? error.message : String(error), 400)
  }
  // P13-W158（G033）：写 outputs 前经 docs 业务通道逐部件净化（内容脱敏 rewrite
  // 之后做包级净化；净化全程 docs 侧内存变换、末尾一次打包）。blocked 时不导出
  // 并逐部件具名提示（422）；净化成功才落 outputs——失败/阻断无半成品落盘。
  // 内部原件路径不经过净化函数，痕迹保持可恢复。
  const cleaned = await docsBusinessRequest('/v1/dsh/plugin-api/api/juscite-docs/docx/clean-export',
    { contentBase64: result.buffer.toString('base64') })
  const outputBytes = Buffer.from(cleaned.contentBase64, 'base64')
  const requested = str(outputName)
  const base = requested === ''
    ? `${target.slice(target.lastIndexOf(sep) + 1).replace(/\.docx$/i, '')}.redacted.docx`
    : requested.replace(/[\\/:*?"<>|]/g, '_')
  const outputsDir = join(found.root, 'outputs')
  await mkdir(outputsDir, { recursive: true })
  const outputPath = join(outputsDir, base.toLowerCase().endsWith('.docx') ? base : `${base}.docx`)
  await writeFile(outputPath, outputBytes)
  return {
    source: relative(found.root, target).split(sep).join('/'),
    output: relative(found.root, outputPath).split(sep).join('/'),
    bytes: outputBytes.length,
    paragraphs: result.paragraphs,
    changed: result.changed,
    hits: result.hits,
    sanitized: cleaned.removed,
  }
}

/** Hard caps that keep a runaway workspace from eating the session budget. */
const LIMITS = {
  files: 500,
  depth: 5,
  readBytes: 262144,
  searchFiles: 400,
  searchFileBytes: 262144,
  searchMatches: 50,
}

function str(value, fallback = '') {
  return typeof value === 'string' ? value.trim() : fallback
}

/** Build an Error carrying the HTTP status the route wrapper should answer with. */
function workspaceError(message, status = 400) {
  const error = new Error(message)
  error.workspaceStatus = status
  return error
}

/** Resolve the cases database path (env > DSH home). */
function resolveCasesDbPath() {
  if (typeof process.env.JUSCITE_CASES_DB === 'string' && process.env.JUSCITE_CASES_DB !== '') {
    return process.env.JUSCITE_CASES_DB
  }
  const home = process.env.DSH_HOME ?? join(homedir(), '.dsh')
  return join(home, 'data', 'juscite-cases', 'cases.db')
}

/** Resolve the research-record directory (env > DSH home). */
function resolveResearchDir() {
  if (typeof process.env.JUSCITE_RESEARCH_DIR === 'string' && process.env.JUSCITE_RESEARCH_DIR !== '') {
    return process.env.JUSCITE_RESEARCH_DIR
  }
  const home = process.env.DSH_HOME ?? join(homedir(), '.dsh')
  return join(home, 'data', 'juscite-research')
}

/** True when `target` is the root or inside it. */
function isInside(root, target) {
  const path = resolve(target)
  const base = resolve(root)
  return path === base || path.startsWith(`${base}${sep}`)
}

/**
 * Resolve a caller-supplied relative path inside one workspace root.
 * Absolute paths and `..` escapes are rejected with a 400.
 * P03-W13（A0587）：根内 junction/符号链接指向根外的读写也具名拒绝——已存在目标按
 * realpath、未存在目标按最近存在祖先 realpath 复核词法越界（probe-56 修法同型；
 * node 同步 fs 无 openat/O_NOFOLLOW，TOCTOU 残窗为具名边界）。错案 ID/目录缺失由
 * readWorkspacePath/readCaseRow 具名拒绝，不另建空库。
 * @param {string} root - absolute workspace root.
 * @param {string} [input] - relative path ('' / '.' = root).
 */
function resolveInside(root, input = '') {
  const raw = str(input)
  if (raw === '' || raw === '.') return resolve(root)
  if (raw.includes('\u0000')) throw workspaceError('路径包含非法字符', 400)
  const target = resolve(root, raw)
  if (!isInside(root, target)) throw workspaceError('路径越界：只能访问案卷目录内的文件', 400)
  // 真实路径面：目录内链接（junction/symlink）指向根外即拒绝
  let probe = target
  let rest = ''
  for (;;) {
    try { probe = realpathSync(probe); break } catch {
      const parent = dirname(probe)
      if (parent === probe) break
      rest = join(basename(probe), rest)
      probe = parent
    }
  }
  if (probe !== target && !isInside(root, probe)) throw workspaceError('路径越界：案卷目录内的链接指向目录外（junction/symlink）', 400)
  return rest === '' ? probe : resolve(probe, rest)
}

/* ── P12-W14：多工作区根注册表（<JUSCITE_DATA_DIR>/workspace-roots.json） ──
 * 数组 [{workspaceId,root,label,active}]；身份/最近列表在现 workspace 配置，数据目录
 * 只放根标记；不热切 runtime/DB、不伪造多个用户。 */
function workspaceRootError(code, message, status = 400, extra = {}) {
  return Object.assign(new Error(message), { workspaceStatus: status, code, ...extra })
}

/** 读根注册表（只读；坏文件/缺失按空表）。 */
function readRootRegistry() {
  return readWorkspaceRootRegistry(process.env.JUSCITE_DATA_DIR)
}

/** 写根注册表（原子落盘；唯一写入口）。 */
function setRootRegistry(entries) {
  return writeWorkspaceRootRegistry(process.env.JUSCITE_DATA_DIR, entries)
}

function activeWorkspaceEntry(entries = readRootRegistry()) {
  return entries.find((entry) => entry.active === true) ?? null
}

/** 当前活动根范围内的案件 ID（只读 legacy cases.db workspace_path；不做写入）。 */
function casesUnderRoot(root) {
  try {
    const dbPath = resolveCasesDbPath()
    if (!existsSync(dbPath)) return []
    const db = new DatabaseSync(dbPath, { readOnly: true })
    try {
      const columns = new Set(db.prepare('PRAGMA table_info(cases)').all().map((row) => row.name))
      if (!columns.has('workspace_path')) return []
      const rows = columns.has('deleted_at')
        ? db.prepare("SELECT id, workspace_path FROM cases WHERE deleted_at=''").all()
        : db.prepare('SELECT id, workspace_path FROM cases').all()
      return rows.filter((row) => typeof row.workspace_path === 'string' && row.workspace_path !== '' && isInside(root, row.workspace_path)).map((row) => row.id)
    } finally { db.close() }
  } catch { return [] }
}

function describeWorkspaceRoot(entry) {
  const health = workspaceRootStatus(entry.root)
  let marker = null
  try { marker = JSON.parse(readFileSync(join(entry.root, 'workspace.json'), 'utf8')) } catch { /* 无标记 */ }
  return {
    ...entry,
    name: typeof marker?.name === 'string' ? marker.name : (entry.label || basename(entry.root)),
    exists: health.status === 'available',
    status: health.status,
    healthCode: health.code,
    caseIds: casesUnderRoot(entry.root),
  }
}

/** Look up one case's workspace_path through the read-only cases database. */
function readWorkspacePath(caseId) {
  const found = readCaseRow(caseId)
  const root = str(found.workspace_path)
  if (root === '') {
    throw workspaceError(`案件「${found.title}」没有案卷目录（workspace_path 为空）`, 400)
  }
  const resolved = resolve(root)
  if (!existsSync(resolved)) throw workspaceError(`案卷目录不存在: ${root}`, 404)
  const active = activeWorkspaceEntry()
  if (active !== null && !isInside(active.root, resolved)) {
    throw workspaceRootError('workspace_case_outside_active', `案件不在当前活动工作区（${active.workspaceId}）内，未跨工作区读取`, 409, { activeWorkspaceId: active.workspaceId })
  }
  return { caseId: found.id, title: found.title, root: resolved, workspaceId: active?.workspaceId ?? null }
}

/** Read one case row (K0046：case.yaml 主档字段取数；workspace_path 解析口径不变). */
function readCaseRow(caseId) {
  const key = str(caseId)
  if (key === '') throw workspaceError('缺少案件 id', 400)
  const dbPath = resolveCasesDbPath()
  if (!existsSync(dbPath)) throw workspaceError(`案件库不存在: ${dbPath}`, 404)
  const db = new DatabaseSync(dbPath, { readOnly: true })
  try {
    const row = db.prepare('SELECT * FROM cases WHERE id = ?').get(key)
    if (row === undefined) throw workspaceError(`案件不存在: ${key}`, 404)
    return row
  } finally {
    db.close()
  }
}

/**
 * K0046（P07-W01）：case_workspace_init 的案卷目录解析。
 * cases.workspace_path 已登记且目录存在 → 沿用原口径（读 cases 表，不改公共归属）；
 * 否则（registry 主档无 workspace_path 列/为空）取当前案件文件区 = registry
 * caseRoot/<id>（env 布局同 cases 插件 resolveRegistryPaths：JUSCITE_CASES_REGISTRY_ROOT，
 * 缺省 JUSCITE_DATA_DIR/modules/juscite.cases.registry/cases）——不猜 workspace_path。
 */
function resolveWorkspaceTarget(caseId) {
  const row = readCaseRow(caseId)
  const registered = str(row.workspace_path)
  if (registered !== '' && existsSync(registered)) {
    return { caseId: row.id, title: row.title, root: resolve(registered) }
  }
  const envRoot = typeof process.env.JUSCITE_CASES_REGISTRY_ROOT === 'string' ? process.env.JUSCITE_CASES_REGISTRY_ROOT.trim() : ''
  const base = envRoot !== ''
    ? envRoot
    : join(str(process.env.JUSCITE_DATA_DIR) || join(process.env.DSH_HOME ?? homedir(), '.dsh', 'data'), 'modules', 'juscite.cases.registry', 'cases')
  const root = join(base, row.id)
  mkdirSync(root, { recursive: true })
  return { caseId: row.id, title: row.title, root }
}

/** One directory entry, relative to the workspace root. */
async function describeEntry(root, fullPath) {
  const resolved = resolveInside(root, relative(root, fullPath))
  const info = await lstat(resolved)
  if (!info.isFile() && !info.isDirectory()) return null
  return {
    name: fullPath.slice(fullPath.lastIndexOf(sep) + 1) || fullPath,
    path: relative(root, fullPath).split(sep).join('/'),
    is_dir: info.isDirectory(),
    size: info.size,
    modified_at: info.mtime.toISOString(),
  }
}

const EXTRACTABLE_SET = new Set(EXTRACTABLE_EXTENSIONS.map((e) => e.toLowerCase()))
const IMPORTABLE_EXTENSIONS = new Set([...EXTRACTABLE_SET, ...IMAGE_OCR_EXTENSIONS, '.doc', '.xls', '.ppt', '.pptx', '.epub'])
const MAX_IMPORT_BYTES = 100 * 1024 * 1024

function sanitizeImportName(rawName) {
  const base = basename(String(rawName ?? '')).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/[. ]+$/, '').trim()
  return base || 'material'
}

/** Depth-bounded, count-bounded directory walk. */
async function walk(root, start, options) {
  const isScan = options?.mode === 'scan'
  const errors = Array.isArray(options?.errors) ? options.errors : []
  const entries = []
  const queue = [{ dir: start, depth: 0 }]
  while (queue.length > 0 && entries.length < options.limit) {
    const { dir, depth } = queue.shift()
    const relDir = relative(root, dir).split(sep).join('/')
    let children
    try {
      children = await readdir(resolveInside(root, relDir), { withFileTypes: true })
    } catch (err) {
      if (isScan) {
        const code = err?.code || 'READ_ERROR'
        errors.push({ path: relDir || '.', code })
        if (code === 'EACCES' || code === 'EPERM') {
          return { ok: false, error: 'scan_permission_denied', path: relDir || '.', code, entries, errors }
        }
      }
      continue
    }
    for (const child of children) {
      if (entries.length >= options.limit) break
      if (isScan && child.name.startsWith('.')) continue
      if (child.isDirectory() && SKIP_DIRS.has(child.name)) continue
      const full = join(dir, child.name)
      if (isScan) {
        const info = await lstat(full).catch(() => null)
        if (!info || info.isSymbolicLink()) continue
      }
      const entry = await describeEntry(root, full).catch(() => null)
      if (entry) {
        if (isScan && !entry.is_dir) {
          entry.extractable = EXTRACTABLE_SET.has(extname(entry.name).toLowerCase())
        }
        entries.push(entry)
      }
      if (child.isDirectory() && depth + 1 < options.depth) queue.push({ dir: full, depth: depth + 1 })
    }
  }
  return isScan ? { ok: true, entries, errors } : entries
}

/** Detect binary content by looking for NUL bytes in the first 1 KB. */
function looksBinary(buffer) {
  const end = Math.min(buffer.length, 1024)
  for (let index = 0; index < end; index += 1) if (buffer[index] === 0) return true
  return false
}

/** Read a bounded UTF-8 preview of one text file inside the workspace. */
async function readTextFile(root, fullPath, maxBytes, skipOversize = false) {
  const resolved = resolveInside(root, relative(root, fullPath))
  const expected = await lstat(resolved)
  if (!expected.isFile()) throw workspaceError('目标不是普通文件', 400)
  const limit = Math.min(Math.max(Number(maxBytes) || LIMITS.readBytes, 1024), 1048576)
  const file = await open(resolved, 'r')
  try {
    const info = await file.stat()
    if (!info.isFile() || info.dev !== expected.dev || info.ino !== expected.ino ||
      resolveInside(root, relative(root, fullPath)) !== resolved) {
      throw workspaceError('案卷路径在读取前发生变化', 400)
    }
    if (skipOversize && info.size > limit) return null
    const buffer = Buffer.alloc(limit)
    let length = 0
    while (length < buffer.length) {
      const { bytesRead } = await file.read(buffer, length, buffer.length - length, length)
      if (!bytesRead) break
      length += bytesRead
    }
    const slice = buffer.subarray(0, length)
    if (looksBinary(slice)) throw workspaceError('目标是二进制文件，无法作为文本读取', 400)
    return {
      path: relative(root, fullPath).split(sep).join('/'),
      bytes: info.size,
      preview_bytes: length,
      truncated: info.size > length,
      text: slice.toString('utf8'),
    }
  } finally {
    await file.close()
  }
}

/** Search file names and text contents under one workspace root. */
async function searchWorkspace(root, query, limit) {
  const needle = str(query)
  if (needle === '') throw workspaceError('检索关键词不能为空', 400)
  const maxMatches = Math.min(Math.max(Number(limit) || 20, 1), LIMITS.searchMatches)
  const matches = []
  const queue = [{ dir: root, depth: 0 }]
  let scanned = 0
  while (queue.length > 0 && matches.length < maxMatches && scanned < LIMITS.searchFiles) {
    const { dir, depth } = queue.shift()
    let children
    try {
      children = await readdir(resolveInside(root, relative(root, dir)), { withFileTypes: true })
    } catch {
      continue
    }
    for (const child of children) {
      if (matches.length >= maxMatches || scanned >= LIMITS.searchFiles) break
      if (child.isDirectory() && SKIP_DIRS.has(child.name)) continue
      const full = join(dir, child.name)
      if (child.isDirectory()) {
        if (depth + 1 < LIMITS.depth) queue.push({ dir: full, depth: depth + 1 })
        continue
      }
      if (!(child.isFile() || child.isSymbolicLink())) continue
      const entry = await describeEntry(root, full).catch(() => null)
      if (!entry || entry.is_dir) continue
      scanned += 1
      const relPath = relative(root, full).split(sep).join('/')
      if (child.name.toLowerCase().includes(needle.toLowerCase())) {
        matches.push({ path: relPath, where: 'name', line: 0, preview: child.name })
        if (matches.length >= maxMatches) break
      }
      if (entry.size > LIMITS.searchFileBytes) continue
      const preview = await readTextFile(root, full, LIMITS.searchFileBytes, true).catch(() => null)
      if (!preview) continue
      const lines = preview.text.split('\n')
      for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index]
        if (!line.toLowerCase().includes(needle.toLowerCase())) continue
        matches.push({
          path: relPath,
          where: 'content',
          line: index + 1,
          preview: line.trim().slice(0, 160),
        })
        if (matches.length >= maxMatches) break
      }
    }
  }
  return { query: needle, scanned, matches }
}

/** Read/merge one case's research record. */
function researchPath(caseId) {
  const key = str(caseId)
  if (key === '') throw workspaceError('缺少案件 id', 400)
  const safe = key.replace(/[^A-Za-z0-9._-]/g, '_')
  return join(resolveResearchDir(), `${safe}.json`)
}

export function buildResearchProjection(requestedCaseId, record) {
  const cid = str(requestedCaseId)
  const pageId = `research:${cid}`
  const recCaseId = str(record?.case_id)
  if (cid && recCaseId && recCaseId !== cid) {
    return {
      ok: false,
      code: 'research_case_mismatch',
      error: `研究记录所属案号（${recCaseId}）与请求案号（${cid}）不匹配，拒绝返回他案内容`,
      projection: { pageId, caseId: cid, matched: false, identitySource: 'case_id', readOnly: true },
    }
  }
  return {
    ok: true,
    projection: { pageId, caseId: cid, matched: true, identitySource: 'case_id', readOnly: true },
  }
}

async function readResearch(caseId) {
  const path = researchPath(caseId)
  try {
    const text = await readFile(path, 'utf8')
    const parsed = JSON.parse(text)
    return { logs: {}, ...parsed, path }
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return { case_id: str(caseId), topic: '', notes: '', candidates: [], logs: {}, updated_at: '', path }
    }
    throw workspaceError(`读取研究记录失败（${err?.code || 'parse_error'}）：${err?.message || String(err)}`, 500)
  }
}

async function saveResearch(caseId, input = {}) {
  const path = researchPath(caseId)
  const current = await readResearch(caseId)
  const candidates = Array.isArray(input.candidates)
    ? input.candidates.map((entry) => str(entry)).filter((entry) => entry !== '')
    : current.candidates
  const logs = { ...(current.logs && typeof current.logs === 'object' ? current.logs : {}) }
  if (input.log_meta && typeof input.log_meta === 'object' && input.log_meta.logId) {
    logs[str(input.log_meta.logId)] = {
      path: str(input.log_meta.path),
      topic: str(input.log_meta.topic),
      date: str(input.log_meta.date),
    }
  }
  const record = {
    case_id: str(caseId),
    topic: input.topic === undefined ? current.topic : str(input.topic),
    notes: input.notes === undefined ? current.notes : String(input.notes ?? ''),
    candidates,
    ...(Object.keys(logs).length ? { logs } : {}),
    updated_at: new Date().toISOString(),
  }
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, `${JSON.stringify(record, null, 2)}\n`, 'utf8')
  return { ...record, logs, path }
}

/* ------------------------------------------------------------------ 材料解析状态机（A0636） ---- */

/**
 * 每份材料的解析状态：内存 Map + dataDir 下 workspace-data/materials/status.json 落盘。
 * 一条记录 = { materialPath, revision, status: pending|processing|ready|failed|needs_ocr,
 * extractorVersion, error, updatedAt }；发布成功前 CAS 比对当前 revision，
 * 旧 revision 的迟到结果只记 superseded 历史不覆盖当前；重启时把 processing 读为
 * failed（可人工重试）。
 */

const REMOTE_BACKEND_NAMES = ['docling', 'warp', 'docxodus', 'llamaparse']

const materialStates = new Map()

function materialStatusPath(dataDir) {
  return join(dataDir ?? process.env.JUSCITE_DATA_DIR ?? '', 'workspace-data', 'materials', 'status.json')
}

async function persistMaterialStates(path) {
  const payload = {}
  for (const [materialPath, state] of materialStates) {
    payload[materialPath] = state
  }
  try {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
  } catch (error) {
    console.error('[materials] 状态落盘失败（内存状态保留）：', error.message)
  }
}

/** 重启恢复：从磁盘读回；processing 是上次进程的未收尾状态，读为 failed（可重试）. */
async function loadMaterialStates() {
  const path = materialStatusPath()
  let parsed
  try {
    parsed = JSON.parse(await readFile(path, 'utf8'))
  } catch {
    return 0
  }
  let recovered = 0
  for (const [materialPath, state] of Object.entries(parsed ?? {})) {
    if (state?.current?.status === 'processing') {
      state.current = { ...state.current, status: 'failed', error: '进程重启前解析未收尾，可重试', updatedAt: new Date().toISOString() }
      recovered += 1
    }
    materialStates.set(materialPath, state)
  }
  if (recovered > 0) await persistMaterialStates(path)
  return recovered
}

/**
 * 记录材料状态。CAS：当前记录还在 processing 且 revision 已变（r1 慢抽取中替换成
 * r2）时，r1 的迟到结果只记 superseded 历史，不覆盖 r2。
 * @returns {{ applied: boolean, casConflict: boolean }}
 */
async function recordMaterialState(materialPath, revision, status, { extractorVersion, error, quality } = {}) {
  const key = String(materialPath).split(sep).join('/')
  const existing = materialStates.get(key)
  const entry = {
    materialPath: key,
    revision,
    status,
    extractorVersion: extractorVersion ?? DOC_WORKER_EXTRACTOR_VERSION,
    ...(quality && {quality}),
    ...(error ? { error } : {}),
    updatedAt: new Date().toISOString(),
  }
  let applied = true
  let casConflict = false
  if (existing?.current?.status === 'processing' && existing.current.revision !== entry.revision) {
    existing.superseded = [...(existing.superseded ?? []), { ...entry, superseded: true }]
    applied = false
    casConflict = true
  } else {
    materialStates.set(key, { current: entry, superseded: existing?.superseded ?? [] })
  }
  await persistMaterialStates(materialStatusPath())
  return { applied, casConflict }
}

/** 读单份材料状态（重启后人工重试入口也读这里）. */
function readMaterialState(materialPath) {
  return materialStates.get(String(materialPath).split(sep).join('/')) ?? null
}

/** A1320：解析后端清单（远程未配置显示 unavailable，不冒可用）. */
function describeBackends(remoteBackends) {
  return {
    local: { name: 'local', available: true, extractorVersion: DOC_WORKER_EXTRACTOR_VERSION, description: '随包 DocRef worker（PDF 逐页文本层/OCR、多 sheet、老 .doc）' },
    remote: REMOTE_BACKEND_NAMES.map((name) => {
      const settings = remoteBackends?.[name]
      const serviceUrl = settings?.service_url ?? settings?.serviceUrl ?? ''
      return {
        name,
        available: Boolean(serviceUrl),
        ...(serviceUrl ? { serviceUrl } : { reason: 'unconfigured' }),
        apiKey: settings?.api_key || settings?.apiKey ? 'keychain-reference' : undefined,
      }
    }),
  }
}

/** Presentation schemas shared by the tools. */
const FILE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    name: { type: 'string', required: true, description: '文件名.' },
    path: { type: 'string', required: true, description: '相对案卷目录的路径（/ 分隔）.' },
    is_dir: { type: 'boolean', required: true, description: '是否目录.' },
    size: { type: 'integer', required: true, description: '字节数.' },
    modified_at: { type: 'string', required: true, description: 'ISO 修改时间.' },
  },
}

const MATCH_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    path: { type: 'string', required: true, description: '相对路径.' },
    where: { type: 'string', required: true, description: 'name（文件名命中）/ content（正文命中）.' },
    line: { type: 'integer', required: true, description: '行号; 文件名命中为 0.' },
    preview: { type: 'string', required: true, description: '命中摘要.' },
  },
}

const RESEARCH_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    case_id: { type: 'string', required: true },
    topic: { type: 'string', required: true, description: '检索/研究主题.' },
    notes: { type: 'string', required: true, description: '研究要点（Markdown 文本）.' },
    candidates: { type: 'array', required: true, items: { type: 'string' }, description: '候选法源/判例/材料条目.' },
    logs: { type: 'object', description: '关联检索日志元数据（log_id → {path,topic,date}）.' },
    updated_at: { type: 'string', required: true, description: 'ISO 时间戳; 空表示还没保存过.' },
    path: { type: 'string', required: true, description: '记录文件路径.' },
  },
}

/* ------------------------------------------------------------------ P05-W17（A0637）材料全文检索覆盖度 ---- */

const COVERAGE_TEXT_LIMIT = 20 * 1024 * 1024
const COVERAGE_TEXT_EXTENSIONS = new Set(['.txt', '.md', '.markdown', '.csv', '.json', '.xml', '.html', '.htm'])

function coverageError(code, message, status = 400) {
  return Object.assign(new Error(message), { code, workspaceStatus: status })
}

function coverageNormalizeRel(value) {
  return String(value ?? '').replaceAll('\\', '/').replace(/^\.\//, '')
}

function coverageCacheKey(caseId, sourceId, revision) {
  return createHash('sha256').update(caseId + '\0' + sourceId + '\0' + revision).digest('hex').slice(0, 32)
}

/** UTF-16 索引 → Unicode 码点偏移。 */
function coverageCodePointIndex(text, utf16Index) {
  let cp = 0
  for (let i = 0; i < utf16Index && i < text.length;) {
    const code = text.codePointAt(i)
    i += code > 0xffff ? 2 : 1
    cp += 1
  }
  return cp
}

/** Unicode 码点偏移 → UTF-16 索引。 */
function coverageUtf16Index(text, codePointOffset) {
  let i = 0
  let cp = 0
  while (i < text.length && cp < codePointOffset) {
    const code = text.codePointAt(i)
    i += code > 0xffff ? 2 : 1
    cp += 1
  }
  return i
}

function coverageParseScope(input, caseId) {
  const raw = typeof input.scope === 'string' ? input.scope.trim() : ''
  let kind = 'all'
  let value = ''
  if (raw && !['all', 'case', 'matter'].includes(raw.toLowerCase())) {
    const sep = raw.indexOf(':')
    if (sep > 0) { kind = raw.slice(0, sep).trim().toLowerCase(); value = raw.slice(sep + 1).trim() }
    else kind = raw.toLowerCase()
  }
  if (input.sourceId || input.materialId) { kind = 'source'; value = String(input.sourceId || input.materialId) }
  else if (input.batchId) { kind = 'batch'; value = String(input.batchId) }
  else if (input.template) { kind = 'template'; value = String(input.template) }
  if (kind === 'case' || kind === 'matter') {
    if (value && value !== caseId) throw coverageError('coverage_scope_denied', '所选事项与案件不一致', 403)
    return { kind: 'all', value: '' }
  }
  const aliases = {
    'material-set': 'batch', set: 'batch', collection: 'batch',
    material: 'source', file: 'source', doc: 'source', document: 'source', original: 'source', single: 'source',
  }
  kind = aliases[kind] ?? kind
  if (!['all', 'batch', 'source', 'template'].includes(kind)) throw coverageError('coverage_scope_invalid', '不支持的覆盖度范围 scope：' + raw, 400)
  if (kind !== 'all' && !value) throw coverageError('coverage_scope_invalid', 'scope 缺少目标值', 400)
  return { kind, value }
}

/**
 * A0637 材料全文检索覆盖度：同一 scope 内先统计再按字面搜索（中文/emoji/%/_ 一律
 * 字面量），返回派生文本账上每文档首个命中（Unicode 码点 offset + excerpt +
 * next_offset）。scope=全部/材料集 batch:<id>/模板 template:<值>/单原件 source:<id>
 * (+revision)；被撤权限/越界/已删除原件不计入计数也不出现在命中。未就位/未检原件
 * 如实计 pending，待OCR/部分覆盖计 needsOCR，仍属于 indexed。
 */
export async function findDocumentTextCoverage(input = {}, deps = {}) {
  const { dataDir, readWorkspacePath, resolveInside, batches = () => [], extractDetailed, revisionKey } = deps
  if (typeof readWorkspacePath !== 'function' || typeof resolveInside !== 'function') throw coverageError('coverage_dependency_missing', '覆盖度依赖未接线', 500)
  const caseId = typeof input.caseId === 'string' ? input.caseId.trim() : ''
  if (!caseId) throw coverageError('material_case_required', '缺少案件 id', 400)
  const found = readWorkspacePath(caseId)
  const root = found.root
  const realRoot = realpathSync(root)
  const signal = input.signal
  const insideRoot = (candidate) => {
    let real
    try { real = realpathSync(candidate) } catch { return null }
    return real === realRoot || real.startsWith(realRoot + sep) ? real : null
  }
  const scope = coverageParseScope(input, caseId)
  const q = typeof input.q === 'string' ? input.q : ''
  const requestedRevision = typeof input.revision === 'string' && input.revision.trim() !== '' ? input.revision.trim() : ''
  const offsetRaw = input.offset === undefined || input.offset === null || input.offset === '' ? 0 : Number(input.offset)
  const offset = Number.isSafeInteger(offsetRaw) && offsetRaw >= 0 ? offsetRaw : 0
  const limitRaw = Number(input.limit)
  const limit = Math.min(Math.max(Number.isFinite(limitRaw) && limitRaw >= 1 ? Math.floor(limitRaw) : 50, 1), 200)

  // ① 可见原件：只收本案案卷根内真实存在的常规文件（符号链接/越界/已删除不出现）
  const files = new Map()
  const walk = (dir, depth) => {
    if (depth > 8) return
    let entries
    try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue
      const full = join(dir, entry.name)
      if (entry.isDirectory()) { if (SKIP_DIRS.has(entry.name)) continue; walk(full, depth + 1); continue }
      if (!entry.isFile()) continue
      if (!insideRoot(full)) continue
      let info
      try { info = statSync(full) } catch { continue }
      if (!info.isFile()) continue
      const sourceId = coverageNormalizeRel(relative(root, full))
      files.set(sourceId, { sourceId, name: entry.name, absolutePath: full, size: info.size, mtimeMs: info.mtimeMs })
    }
  }
  walk(root, 0)
  const hashCache = new Map()
  const diskHash = (source) => {
    if (hashCache.has(source.sourceId)) return hashCache.get(source.sourceId)
    let value = null
    try { if (source.size <= COVERAGE_TEXT_LIMIT && typeof revisionKey === 'function') value = revisionKey(readFileSync(source.absolutePath)) } catch { value = null }
    hashCache.set(source.sourceId, value)
    return value
  }

  // ② 派生文本账：A0636 status.json + material-jobs 清单/结果 + 本覆盖度派生缓存
  let statusLedger = {}
  try { statusLedger = JSON.parse(readFileSync(join(dataDir ?? '', 'workspace-data', 'materials', 'status.json'), 'utf8')) ?? {} } catch { statusLedger = {} }
  const stateOf = (sourceId) => {
    const row = statusLedger?.[sourceId]
    return row?.current ?? (row && typeof row === 'object' && Object.hasOwn(row, 'status') ? row : null)
  }
  let manifest = null
  if (dataDir) {
    try {
      const manifestFile = join(dataDir, 'workspace-data', 'material-jobs', 'cases', Buffer.from(caseId, 'utf8').toString('hex') + '.json')
      if (existsSync(manifestFile)) manifest = JSON.parse(readFileSync(manifestFile, 'utf8'))
    } catch { manifest = null }
  }
  let manifestRootOk = false
  if (manifest?.caseRoot) {
    try { manifestRootOk = realpathSync(manifest.caseRoot) === realRoot } catch { manifestRootOk = false }
  }
  const materialsById = new Map()
  if (manifestRootOk && manifest.materials && typeof manifest.materials === 'object') {
    for (const [matId, row] of Object.entries(manifest.materials)) {
      if (!row || typeof row.path !== 'string') continue
      const rel = coverageNormalizeRel(row.path)
      if (!files.has(rel)) continue
      materialsById.set(matId, { sourceId: rel, revision: row.revision ?? null })
    }
  }
  const batchBySource = new Map()
  for (const row of batches(caseId) ?? []) {
    if (!row?.path) continue
    const real = insideRoot(row.path)
    if (!real) continue
    const rel = coverageNormalizeRel(relative(root, real))
    if (!files.has(rel)) continue
    const item = row.item ?? {}
    const matId = item.itemId ?? item.materialId ?? item.materialFid ?? ''
    batchBySource.set(rel, { batchId: row.batch?.batchId ?? '', item, materialId: matId })
    if (matId) materialsById.set(matId, { ...(materialsById.get(matId) ?? {}), sourceId: rel, revision: item.version ?? materialsById.get(matId)?.revision ?? null })
  }
  const jobItemsByMaterial = new Map()
  const jobResultsByMaterial = new Map()
  if (dataDir) {
    const jobsDir = join(dataDir, 'workspace-data', 'material-jobs', 'jobs')
    if (existsSync(jobsDir)) {
      for (const jobEntry of readdirSync(jobsDir, { withFileTypes: true })) {
        if (!jobEntry.isDirectory()) continue
        const jobDir = join(jobsDir, jobEntry.name)
        let job
        try { job = JSON.parse(readFileSync(join(jobDir, 'job.json'), 'utf8')) } catch { continue }
        if (job?.caseId !== caseId) continue
        for (const item of job.items ?? []) {
          const matId = item?.materialId ?? item?.itemId
          if (!matId) continue
          const existing = jobItemsByMaterial.get(matId)
          if (!existing || String(job.updatedAt ?? '') >= String(existing.jobUpdatedAt ?? '')) {
            jobItemsByMaterial.set(matId, { ...item, materialId: matId, jobId: job.id, jobUpdatedAt: job.updatedAt ?? '' })
          }
        }
        const resultsDir = join(jobDir, 'results')
        if (!existsSync(resultsDir)) continue
        for (const resultFile of readdirSync(resultsDir)) {
          if (!resultFile.endsWith('.json')) continue
          try {
            const result = JSON.parse(readFileSync(join(resultsDir, resultFile), 'utf8'))
            const matId = result?.materialId ?? resultFile.slice(0, -5)
            const jobItem = (job.items ?? []).find((item) => (item?.materialId ?? item?.itemId) === matId)
            const pages = Array.isArray(result?.pages) ? result.pages : []
            const entry = {
              source: 'material-jobs-result', materialId: matId, jobId: job.id,
              revision: result?.revision ?? jobItem?.revision ?? null,
              text: typeof result?.text === 'string' ? result.text : pages.map((page) => page?.text ?? '').join('\n'),
              needsOCR: pages.some((page) => page?.source === 'missing'),
              extractorVersion: result?.extractorVersion ?? null,
            }
            const list = jobResultsByMaterial.get(matId) ?? []
            list.push(entry)
            jobResultsByMaterial.set(matId, list)
          } catch { /* 坏结果文件不计入派生账 */ }
        }
      }
    }
  }
  const derivedCacheDir = dataDir ? join(dataDir, 'workspace-data', 'materials', 'derived') : ''
  const derivedEntries = []
  if (derivedCacheDir && existsSync(derivedCacheDir)) {
    for (const name of readdirSync(derivedCacheDir)) {
      if (!name.endsWith('.json')) continue
      try {
        const row = JSON.parse(readFileSync(join(derivedCacheDir, name), 'utf8'))
        if (row?.caseId === caseId && typeof row.sourceId === 'string') derivedEntries.push({ source: 'derived-cache', ...row })
      } catch { /* 坏缓存不计 */ }
    }
  }
  const mapMaterialToSource = (matId, item) => {
    const direct = materialsById.get(matId)?.sourceId
    if (direct && files.has(direct)) return direct
    for (const candidate of [item?.path, item?.relativePath]) {
      if (typeof candidate !== 'string' || !candidate) continue
      try {
        const rel = coverageNormalizeRel(relative(root, resolveInside(root, candidate)))
        if (files.has(rel)) return rel
      } catch { /* 越界候选忽略 */ }
    }
    if (typeof item?.name === 'string' && item.name) {
      const matches = [...files.values()].filter((file) => file.name === item.name)
      if (matches.length === 1) return matches[0].sourceId
    }
    return ''
  }
  const derivedBySource = new Map()
  for (const [matId, results] of jobResultsByMaterial) {
    const sourceId = mapMaterialToSource(matId, jobItemsByMaterial.get(matId))
    if (!sourceId) continue
    const list = derivedBySource.get(sourceId) ?? []
    for (const row of results) list.push({ ...row, sourceId })
    derivedBySource.set(sourceId, list)
  }
  for (const row of derivedEntries) {
    const list = derivedBySource.get(row.sourceId) ?? []
    list.push(row)
    derivedBySource.set(row.sourceId, list)
  }
  const jobBySource = new Map()
  for (const [matId, item] of jobItemsByMaterial) {
    const sourceId = mapMaterialToSource(matId, item)
    if (sourceId) jobBySource.set(sourceId, item)
  }

  // ③ 逐原件判状态：failed / pending（含处理中、未检）/ indexed（ready/needs_ocr/partial）
  const derivedFor = (sourceId, revision) => {
    const list = derivedBySource.get(sourceId) ?? []
    const matches = list.filter((row) => row.revision === revision)
    return matches.length ? matches[matches.length - 1] : null
  }
  const extractText = (row) => {
    if (typeof row?.text === 'string') return row.text
    if (Array.isArray(row?.pages)) return row.pages.map((page) => page?.text ?? '').join('\n')
    return null
  }
  const sources = new Map()
  for (const file of files.values()) {
    const state = stateOf(file.sourceId)
    const batch = batchBySource.get(file.sourceId) ?? null
    const manifestMatch = [...materialsById.entries()].find(([, row]) => row.sourceId === file.sourceId) ?? null
    const materialId = batch?.materialId || manifestMatch?.[0] || null
    const jobItem = jobBySource.get(file.sourceId) ?? (materialId ? jobItemsByMaterial.get(materialId) : null) ?? null
    const ledgerRevisions = [
      state?.revision, batch?.item?.version, manifestMatch?.[1]?.revision, jobItem?.revision,
    ].filter((value) => typeof value === 'string' && value)
    const hasHashLedger = ledgerRevisions.some((value) => /^[0-9a-f]{16}$/i.test(value))
    const disk = hasHashLedger || !ledgerRevisions.length ? diskHash(file) : null
    const stateRevision = typeof state?.revision === 'string' && state.revision ? state.revision : null
    const stateStale = Boolean(stateRevision && disk && /^[0-9a-f]{16}$/i.test(stateRevision) && stateRevision !== disk)
    const batchRevision = batch?.item?.version && (!disk || !/^[0-9a-f]{16}$/i.test(batch.item.version) || batch.item.version === disk) ? batch.item.version : null
    const manifestRevision = manifestMatch?.[1]?.revision && (!disk || !/^[0-9a-f]{16}$/i.test(manifestMatch[1].revision) || manifestMatch[1].revision === disk) ? manifestMatch[1].revision : null
    const jobRevision = jobItem?.revision && (!disk || !/^[0-9a-f]{16}$/i.test(jobItem.revision) || jobItem.revision === disk) ? jobItem.revision : null
    const revision = (stateStale ? null : stateRevision) ?? batchRevision ?? manifestRevision ?? jobRevision ?? disk ?? `stat:${file.size}:${Math.trunc(file.mtimeMs)}`
    let status = 'pending'
    let needsOCR = false
    let error = null
    const effectiveState = stateStale ? null : state
    const jobStatus = jobItem?.status
    if (effectiveState) {
      const raw = String(effectiveState.status ?? '')
      if (raw === 'failed') status = 'failed'
      else if (raw === 'pending' || raw === 'processing') status = 'pending'
      else if (['ready', 'needs_ocr', 'partial'].includes(raw)) {
        status = 'indexed'
        if (raw === 'needs_ocr' || raw === 'partial' || effectiveState.needs_ocr === true || effectiveState.quality?.needs_ocr === true) needsOCR = true
      }
    } else if (['failed', 'rejected'].includes(jobStatus)) status = 'failed'
    else if (['queued', 'parsing', 'recognizing', 'interrupted', 'paused', 'running'].includes(jobStatus)) status = 'pending'
    else if (derivedFor(file.sourceId, revision)) status = 'indexed'
    else if (jobStatus === 'done') status = 'pending'
    if (jobItem && Array.isArray(jobItem.missing) && jobItem.missing.length > 0) needsOCR = true
    if (jobItem && (jobItem.quality?.needs_ocr === true || jobItem.needs_ocr === true)) needsOCR = true
    let text = null
    if (status === 'indexed') {
      const derived = derivedFor(file.sourceId, revision)
      const derivedText = derived ? extractText(derived) : null
      if (derived && derivedText !== null) {
        text = derivedText
        if (derived.needsOCR === true || derived.needs_ocr === true || (Array.isArray(derived.pages) && derived.pages.some((page) => page?.source === 'missing'))) needsOCR = true
      } else {
        const extension = extname(file.name).toLowerCase()
        const knownNeedsOcr = needsOCR
        const canExtract = file.size <= COVERAGE_TEXT_LIMIT && typeof extractDetailed === 'function'
          && extension !== '' && (!knownNeedsOcr || COVERAGE_TEXT_EXTENSIONS.has(extension))
        if (canExtract) {
          try {
            const extracted = await extractDetailed(readFileSync(file.absolutePath), file.name, signal ? { signal } : {})
            text = typeof extracted?.text === 'string' ? extracted.text : (extracted?.pages ?? []).map((page) => page?.text ?? '').join('\n')
            if (extracted?.needs_ocr === true || (extracted?.coverage ?? []).some((row) => row?.source === 'missing')) needsOCR = true
            if (derivedCacheDir) {
              try {
                mkdirSync(derivedCacheDir, { recursive: true })
                const cacheFile = join(derivedCacheDir, coverageCacheKey(caseId, file.sourceId, revision) + '.json')
                const payload = { caseId, sourceId: file.sourceId, revision, text, needsOCR, extractorVersion: extracted?.extractorVersion ?? null, createdAt: new Date().toISOString() }
                const temporary = `${cacheFile}.${randomUUID()}.tmp`
                writeFileSync(temporary, JSON.stringify(payload, null, 2), { encoding: 'utf8', flag: 'wx' })
                renameSync(temporary, cacheFile)
                const list = derivedBySource.get(file.sourceId) ?? []
                list.push({ source: 'derived-cache', ...payload })
                derivedBySource.set(file.sourceId, list)
              } catch { /* 缓存写失败不影响本次结果 */ }
            }
          } catch (extractError) {
            status = 'failed'
            error = extractError instanceof Error ? extractError.message : String(extractError)
            text = null
          }
        } else if (knownNeedsOcr) {
          text = ''
        } else {
          status = 'pending'
          error = '该原件暂无派生文本（未检）'
        }
      }
    }
    sources.set(file.sourceId, {
      ...file, scopeBatchId: batch?.batchId ?? '', batchId: batch?.batchId ?? '', materialId,
      revision, status, needsOCR: status === 'indexed' && needsOCR, text, error,
    })
  }

  // ④ 单原件 + 指定 revision：只回该版本派生账（历史版不回退到最新版）
  let scoped = [...sources.values()]
  if (scope.kind === 'source') {
    const match = scoped.find((source) => source.sourceId === scope.value || source.materialId === scope.value)
    if (!match) throw coverageError('material_not_found', '找不到该原件（可能已删除或不在本案案卷内）', 404)
    if (requestedRevision && requestedRevision !== match.revision) {
      const historical = derivedFor(match.sourceId, requestedRevision)
      const historicalText = historical ? extractText(historical) : null
      if (!historical || historicalText === null) {
        throw coverageError('material_revision_stale', `该原件无版本 ${requestedRevision} 的派生文本（当前可见版本 ${match.revision}）；不以最新版替代`, 409)
      }
      const historicalNeedsOCR = historical.needsOCR === true || historical.needs_ocr === true || (Array.isArray(historical.pages) && historical.pages.some((page) => page?.source === 'missing'))
      scoped = [{ ...match, revision: requestedRevision, status: 'indexed', needsOCR: historicalNeedsOCR, text: historicalText, error: null }]
    } else {
      scoped = [match]
    }
  } else if (scope.kind === 'batch') {
    scoped = scoped.filter((source) => source.batchId === scope.value)
  } else if (scope.kind === 'template') {
    const wanted = scope.value.toLowerCase()
    scoped = scoped.filter((source) => source.sourceId.toLowerCase().includes(wanted) || source.name.toLowerCase().includes(wanted)
      || (wanted.startsWith('.') && source.sourceId.toLowerCase().endsWith(wanted)))
  }

  const indexedSources = scoped.filter((source) => source.status === 'indexed')
  const counts = {
    eligible: scoped.length, total: scoped.length,
    indexed: indexedSources.length,
    pending: scoped.filter((source) => source.status === 'pending').length,
    failed: scoped.filter((source) => source.status === 'failed').length,
    needsOCR: scoped.filter((source) => source.status === 'indexed' && source.needsOCR === true).length,
  }

  // ⑤ 同一 scope 内字面搜索（%/_ 当字面量，中文/emoji 原样），每文档首个命中
  const hits = []
  let truncated = false
  if (q !== '') {
    for (const source of indexedSources) {
      if (hits.length >= limit) { truncated = true; break }
      const text = typeof source.text === 'string' ? source.text : ''
      if (text === '') continue
      const startUtf16 = offset > 0 ? coverageUtf16Index(text, offset) : 0
      const index = text.indexOf(q, startUtf16)
      if (index < 0) continue
      const charStart = coverageCodePointIndex(text, index)
      const charEnd = coverageCodePointIndex(text, index + q.length)
      const nextIndex = text.indexOf(q, index + q.length)
      const nextOffset = nextIndex >= 0 ? coverageCodePointIndex(text, nextIndex) : null
      const characters = Array.from(text)
      const excerpt = characters.slice(Math.max(0, charStart - 40), Math.min(characters.length, charEnd + 40)).join('')
      hits.push({
        sourceId: source.sourceId, revision: source.revision, materialId: source.materialId ?? null,
        excerpt, quote: text.slice(index, index + q.length),
        charStart, charEnd, next_offset: nextOffset,
      })
    }
  }
  hits.sort((left, right) => (left.sourceId < right.sourceId ? -1 : left.sourceId > right.sourceId ? 1 : 0))
  if (hits.length > limit) { hits.length = limit; truncated = true }
  const scopeLabel = scope.kind === 'all' ? `本案全部材料（${caseId}）`
    : scope.kind === 'batch' ? `材料集 ${scope.value}`
      : scope.kind === 'source' ? `单原件 ${scope.value}` : `模板 ${scope.value}`
  const gapText = `已检 ${counts.indexed}/共 ${counts.eligible}（未索引 ${counts.pending}、待OCR ${counts.needsOCR}、失败 ${counts.failed}）`
  const notice = q === ''
    ? `${scopeLabel}：${gapText}；未提供检索词，仅返回覆盖度。`
    : hits.length > 0
      ? `${scopeLabel}：${gapText}；命中 ${hits.length} 份原件（每文档首个命中，继续找全部请用 next_offset 在同一原件 find）。`
      : `${scopeLabel}：${gapText}；已检范围内没有命中——未索引/待OCR/失败部分未检，不能据此认定全案不存在。`
  return {
    caseId, scope: scope.kind, scopeValue: scope.value, scopeLabel,
    query: q, eligible: counts.eligible, total: counts.total,
    indexed: counts.indexed, pending: counts.pending, failed: counts.failed,
    needsOCR: counts.needsOCR, needs_ocr: counts.needsOCR,
    coverage: { ...counts }, counts: { ...counts },
    hits, next_offset: null, truncated, complete: true, doesNotProveAbsence: true,
    notice,
    items: scoped.map((source) => ({
      sourceId: source.sourceId, revision: source.revision, status: source.status,
      needsOCR: source.needsOCR === true, ...(source.error ? { error: source.error } : {}),
    })),
  }
}

/**
 * Register the workspace plugin: the tools and the HTTP API.
 * @param {import('@deepseek-ai/cordis').Context} ctx - registrant context.
 */
import { registerBrowserTool } from './browser.js'
import { registerComputerUse } from './computer-use.js'
import { createConnectorsService, mountConnectorRoutes } from './connectors.js'
import {createChannelsService,mountChannelRoutes} from './channels.js'
import { registerYuanbaoTools } from './channels/yuanbao-tools.js'
import {createCommunityService, mountCommunityRoutes} from './community.js'
import { createIntegrationsService, integrationAccess, mountIntegrationsRoutes, mountIntegrations } from './integrations.js'
import { mountCourtSms } from './court-sms.js'
import { createCloudDrivesService, mountCloudRoutes } from './cloud-drives.js'
import { createGoogleWorkspaceService, mountGoogleRoutes } from './google-workspace.js'
import { createWebhooksService, mountWebhookRoutes } from './webhooks.js'
import { mountDataProvider } from './data-provider/index.js'

let integrations, hooks
export const registerHandler = (provider, handler) => integrations.registerHandler(provider, handler)
export const receiveIntegrationEvent = (provider, event, profileId) => integrations.inbound(provider, event, profileId)
export const webhookEmitter = (event, payload) => hooks.emitEvent(event, payload)

export async function apply(ctx, config = {}) {
  // 重启恢复：loadMaterialStates 内部已处理读写失败（不 reject），不阻塞插件注册
  void loadMaterialStates()
  // ── P07-W11（K0108）案件所有权守卫：exact 工具入口按存储对象真实归属核对（不信调用者参数）；
  // 默认读/写 scope 沿现 exact 工具与审批面，不另造权限注册器。──
  const ownershipObjects = (args) => {
    if (!args || typeof args !== 'object') return []
    const list = []
    const push = (kind, id) => { if (typeof id === 'string' && id.trim()) list.push({ kind, id }) }
    push('document', args.docId ?? args.documentId ?? args.doc_id ?? args.document_id)
    for (const id of Array.isArray(args.documentIds) ? args.documentIds : []) push('document', id)
    push('attachment', args.attachmentId ?? args.attachment_id)
    push('thread', args.threadId ?? args.sessionId ?? args.session_id)
    push('selection', args.selectionId ?? args.selection_id)
    push('quote', args.refId)
    return list
  }
  const ownershipCheck = async (caseId, args) => {
    for (const object of ownershipObjects(args)) await assertObjectOwnership(caseId, object)
  }
  mountDataProvider(ctx, config?.dataProvider ?? config)
  mountProfileRoutes(ctx)
  mountProfilePreferences(ctx)
  // ── P13-W16（K0072/K0512）引导三态真实就绪检测：只读现状态，不建新状态库。
  // model＝经本机回环读 settings book 状态（现 /v1/juscite.settings.book/provider，
  // 施工单写作 /state 的现存在等价路由），探测失败如实 'unknown'；
  // ocr＝随包 officeRuntime() 判断 python 与 tesseract.exe 在位；
  // editor＝宿主 client-bundles 挂载清单中 docs 客户端在位并登记 docs-writing 槽
  //（宿主侧无 slots 注册表，client-bundles 是其现存在等价面）。──
  ctx.effect(() => ctx.connection.fetch.register({
    path: '/api/juscite-workspace/capabilities', methods: ['GET', 'HEAD'],
    async fetch() {
      const loopback = async path => {
        const root = process.env.JUSCITE_RUNTIME_URL
        if (!root) throw new Error('本机服务地址未接通（JUSCITE_RUNTIME_URL 缺失）')
        const target = new URL(path, root)
        if (target.protocol !== 'http:' || target.username || target.password || !['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname)) throw new Error('仅允许本机HTTP调用')
        const response = await fetch(target, { headers: { accept: 'application/json', ...(process.env.JUSCITE_RUNTIME_TOKEN ? { authorization: 'Bearer ' + process.env.JUSCITE_RUNTIME_TOKEN } : {}) }, redirect: 'error', signal: AbortSignal.timeout(5000) })
        if (!response.ok) throw new Error('本机业务依赖未完成请求（' + response.status + '）')
        return response.json()
      }
      let model = 'unknown'
      try { const book = await loopback('/v1/juscite.settings.book/provider'); model = book?.primary?.providerId ? true : false } catch { model = 'unknown' }
      const office = officeRuntime()
      const ocr = existsSync(office.python) && existsSync(join(office.office, 'tesseract', 'tesseract.exe'))
      let editor = false
      try {
        const bundles = await loopback('/v1/dsh/client-bundles')
        editor = (bundles?.bundles || []).some(row => row.plugin === '@juscite/dsh-docs' && typeof row.code === 'string' && row.code.includes('docs-writing'))
      } catch { editor = false }
      return Response.json({ ok: true, model, ocr, editor }, { headers: { 'cache-control': 'no-store' } })
    },
  }))
  // ── P13-W16（K0245）旧画像导入：preview=true 只预览不落盘；确认后服务端跑
  // importLegacyProfile（只补空字段）再经 saveProfessionalProfile 原子落盘；
  // 导入不改动已有头像。──
  ctx.effect(() => ctx.connection.fetch.register({
    path: '/api/juscite-workspace/profile/import', methods: ['POST'], requestBody: 'buffered',
    async fetch(request) {
      try {
        const body = await request.json()
        const saved = readProfessionalProfile()
        const { merged, skipped, unrecognized } = importLegacyProfile(body?.legacy, saved.profile)
        if (body?.preview === true) return Response.json({ ok: true, merged, skipped, unrecognized }, { headers: { 'cache-control': 'no-store' } })
        const value = saveProfessionalProfile({ ...merged, ...(saved.avatar ? { avatar: saved.avatar } : {}) })
        return Response.json({ ok: true, ...value, imported: { skipped, unrecognized } }, { headers: { 'cache-control': 'no-store' } })
      } catch (error) {
        return Response.json({ ok: false, code: 'invalid_request', message: error.message }, { status: 400 })
      }
    },
  }))
  // ── P14-W01（A0456）：短信第二步的发送通道按 config.accessSms={endpoint} 注入；
  // 未配置时不传 sendSms（access.js 具名 access_sms_unavailable）。token 取自 keychain。
  const accessSms = config.accessSms
  const team = createTeamAccessService({dataDir:process.env.JUSCITE_DATA_DIR})
  const securityEvents=createSecurityEvents({team})
  const access = mountAccessRoutes(ctx, { team, securityEvents, dataDir: process.env.JUSCITE_DATA_DIR, keychain: ctx.keychain,
    ...(accessSms?.endpoint ? { sendSms: async (phone, text) => {
      ctx.connection.assertOutbound(new URL(accessSms.endpoint).hostname)
      const token = await ctx.keychain.get('workspace.access.sms.token')
      const response = await fetch(accessSms.endpoint, { method: 'POST',
        headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
        body: JSON.stringify({ phone, text }), signal: AbortSignal.timeout(10000) })
      if (!response.ok) throw new Error('access_sms_provider_rejected_' + response.status)
      return response
    } } : {}) })
  mountTeamRoutes(ctx,team,access)
  mountSecurityEventRoutes(ctx,securityEvents,access,team)
  let oauthCallbackRef
  let ssoPublicRef
  let otpPublicRef
  mountSharingRoutes(ctx,team,access,loopback)
  mountDepartureRoutes(ctx,team,access,loopback)
  const documentReview = config.documentReview ?? (process.env.JUSCITE_ANONYMIZER_OWNER ? JSON.parse(process.env.JUSCITE_ANONYMIZER_OWNER) : undefined)
  const dataDir = process.env.JUSCITE_DATA_DIR
  const materialsStore = createMaterialsStore({ dataDir })
  const connection = { dataDir, keychain:ctx.keychain, assertOutbound:domain => ctx.connection.assertOutbound(domain) }
  mountConnectorRoutes(ctx, {team,access,service:createConnectorsService({...connection,active:scope=>{
    const [org,id]=JSON.parse(scope)
    if ((team.config()?.organizationId??null)!==org) return false
    return org ? !!team.role(id) : access.isLocalOwner(id)
  }})})
  const authorize = integrationAccess(team, access)
  const registry = createIntegrationsService({ ...connection, currentScope:() => team.config()?.organizationId || 'personal' })
  let deviceSyncRef = null
  const webhooks = createWebhooksService({ ...connection, registry, isAutomationOwner: () => (deviceSyncRef ? deviceSyncRef.isAutomationOwner() : true) })
  integrations = registry
  hooks = webhooks
  mountIntegrationsRoutes(ctx, { service:registry, authorize })
  mountIntegrations(ctx, { dataDir, keychain: ctx.keychain })
  mountCourtSms(ctx, { dataDir, archive: (item) => registerCloudMaterial(item) })
  mountWebhookRoutes(ctx, { service:webhooks, authorize })
  const registerCloudMaterial = async item => {
    const res = await loopback('/v1/dsh/plugin-api/api/juscite-cases/evidence', {
      method: 'POST',
      body: {
        caseId: item.caseId,
        title: item.fileName,
        sourceUrl: item.sourceUrl,
        remoteId: item.remoteId,
        version: item.version,
        provider: item.provider,
        mimeType: item.mimeType,
        bytes: item.bytes,
        sha256: item.sha256,
        localPath: item.localPath,
      },
    })
    return { id: res?.data?.id || res?.id || res?.ev_id || null }
  }
  const cloud = createCloudDrivesService({
    ...connection,
    registry,
    registerMaterial: registerCloudMaterial,
    fetchFn: config.cloudFetch,
    apiBases: config.cloudApiBases,
  })
  const google = createGoogleWorkspaceService({
    ...connection,
    registerMaterial: registerCloudMaterial,
    fetchFn: config.googleFetch,
    endpoints: config.googleEndpoints,
    oauthConfig: config.googleOauthConfig,
  })
  oauthCallbackRef = req => {
    const url = new URL(req.url)
    const state = url.searchParams.get('state') || ''
    const code = url.searchParams.get('code') || ''
    const error = url.searchParams.get('error') || ''
    const cloudRes = cloud.recordOAuthCallback({ state, code, error })
    if (cloudRes.ok) return Response.json(cloudRes, { headers: { 'cache-control': 'no-store' } })
    return google.publicHandler(req)
  }
  team.extend(() => ({
    'withdraw-cloud': principalId => {
      cloud.withdrawPrincipal(principalId)
      google.withdrawPrincipal(principalId)
    },
  }))
  mountCloudRoutes(ctx, { service: cloud, authorize })
  mountGoogleRoutes(ctx, { service: google, authorize, defineTool })
  ctx.effect(() => () => {
    if (hooks === webhooks) hooks = integrations = undefined
    google.close()
    cloud.close()
    webhooks.close()
    registry.close()
  })
  const strictSelection=config.strictSelection===true || process.env.JUSCITE_TEAM_MODE==='1'
  const changes=createChangeCapture({dataDir})
  ctx.effect(()=>()=>changes.close())
  const commands=registerWorkspaceCommandTools(ctx, { changes, dataDir, readWorkspacePath, defineTool, permissionMode: config.permissionMode, strictSelection })
  registerCodeExecution(ctx, { dataDir, defineTool, commands, strictSelection })
  const privacyService = mountPrivacyRoutes(ctx, { documentReview, team, access })
  // P12-W14（A0966）：唯一 folder watcher 生命周期；插件 dispose 时 await close；切根先停旧 watcher。
  const folderWatcher = createFolderWatcher({ dataDir, markStale: (fid, revision) => markStaleByFid(dataDir, fid, revision) })
  ctx.effect(() => () => folderWatcher.close())
  const intake = mountIntakeRoutes(ctx, config, { team, access, loopback, folderWatcher })
  mountExchange(ctx, {
    team, access, privacyService, intake, dataDir, resolveInside,
    oauthCallbackHandler: req => oauthCallbackRef ? oauthCallbackRef(req) : Response.json({ ok: false, code: 'oauth_unavailable' }, { status: 503 }),
    ssoPublicHandler: req => ssoPublicRef ? ssoPublicRef(req) : Response.json({ ok: false, code: 'sso_unavailable' }, { status: 503 }),
    otpPublicHandler: req => otpPublicRef ? otpPublicRef(req) : Response.json({ ok: false, code: 'otp_unavailable' }, { status: 503 }),
  })
  // ── P14-W06（A0519/G016/A0453）：外部身份多提供方 SSO 与资源 OTP 免密 ──
  const ssoService = createSsoService({
    dbFile: join(dataDir, 'modules', 'team-access.sqlite'),
    dataDir,
    keychain: ctx.keychain,
    config: config.sso,
    ...(typeof config.ssoFetch === 'function' ? { fetchFn: config.ssoFetch } : {}),
  })
  ssoPublicRef = req => ssoService.publicHandler(req)
  mountSsoRoutes(ctx, { service: ssoService })
  const otpEmailCfg = config.otp?.email
  const otpSmsCfg = config.otp?.sms ?? config.accessSms
  const makeHttpOtpSender = (cfg, tokenKey, label) => async (recipient, text, meta) => {
    const endpoint = typeof cfg?.endpoint === 'string' ? cfg.endpoint.trim() : ''
    if (!endpoint) throw new Error('otp_channel_unavailable')
    ctx.connection.assertOutbound(new URL(endpoint).hostname)
    const token = await ctx.keychain.get(tokenKey).catch(() => '')
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
      body: JSON.stringify({ to: recipient, phone: recipient, text, purpose: meta?.purpose, resourceId: meta?.resourceId }),
      signal: AbortSignal.timeout(10000),
    })
    if (!response.ok) throw new Error(`otp_${label}_rejected_${response.status}`)
    return response
  }
  const resourceOtp = createResourceOtpService({
    challenges: new Map(),
    ...(otpEmailCfg?.endpoint ? { sendEmail: makeHttpOtpSender(otpEmailCfg, 'workspace.otp.email.token', 'email') } : {}),
    ...(otpSmsCfg?.endpoint ? { sendSms: makeHttpOtpSender(otpSmsCfg, 'workspace.access.sms.token', 'sms') } : {}),
    issueGuestToken: input => ssoService.issueExternalSession(input),
  })
  otpPublicRef = req => resourceOtp.publicHandler(req)
  mountResourceOtpRoutes(ctx, { service: resourceOtp })
  ctx.effect(() => () => { ssoService.close() })
  const privacyControl = mountPrivacyControlRoutes(ctx, { dataDir, documentReview, privacyService })
  const { sources } = privacyControl
  const complianceService = mountComplianceRoutes(ctx, { dataDir, compliance: config.compliance, sources })
  registerComplianceTool(ctx, complianceService, { dataDir, defineTool })
  const materialVideo = registerVideo(ctx, { materialScope:(...args)=>materials.scope(...args), dataDir, defineTool, access, privacyService, video: config.video,
    authorizeExternal: ({ provider }) => ctx.connection.assertOutbound(provider),
    async fetchExternal(url, init) {
      ctx.connection.assertOutbound(new URL(url).hostname)
      // P13-W10（K0311/U0193）：授权闸不变，运输换 web-network.mjs 的 guardedFetch
      //（URL 规整/私网策略/DNS 解析后固定 IP 建连防重绑定/8MiB 读体上限）。
      return guardedFetch(url, init)
    },
  })
  // P12-W84 (A0656): optional media generation leaf (image / image edit / video).
  // Separate jobs & artifacts from video analysis / evidence originals; no auto-fallback.
  registerMediaGeneration(ctx, {
    dataDir,
    defineTool,
    authorizeExternal: ({ provider }) => ctx.connection.assertOutbound(provider),
    async fetchExternal(url, init) {
      ctx.connection.assertOutbound(new URL(url).hostname)
      return guardedFetch(url, { ...init, redirect: 'error' })
    },
  })
  // ── P13-W110（K0392）：Exa/Firecrawl 条件注册 5 工具（缺 Key 不注册，无假可用）。
  // 全部外呼经 guardedFetch；查询词外发前经现隐私出站点（privacy-control preflight 的
  // sanitizeTexts）：联网隐私保护（airplane gate）开启或状态不可读时脱敏，未开启原样传。──
  const sanitizeOutboundQuery = async (text) => {
    const value = String(text ?? '')
    let privacyEnabled = true
    try {
      const gate = await loopback('/v1/juscite.airplane.gate/state', { method: 'GET' })
      privacyEnabled = gate?.enabled !== false
    } catch { privacyEnabled = true }
    if (!privacyEnabled) return value
    const result = await privacyControl.service.preflight({ texts: [value] })
    const sanitized = Array.isArray(result?.texts) ? result.texts[0] : undefined
    if (typeof sanitized !== 'string' || !sanitized.trim()) throw new Error('network_research_sanitize_unavailable')
    return sanitized
  }
  await registerNetworkResearchTools(ctx, {
    guardedFetch,
    keychain: ctx.keychain,
    sanitize: sanitizeOutboundQuery,
  })
  const cleanupService = createCleanupService({ dataDir, access })
  ctx.effect(() => () => cleanupService.dispose())
  mountBackupRoutes(ctx,{manifestPath:config.backupManifestPath,access,cleanup:cleanupService,
    busy:()=>materialVideo.list().jobs.some(job=>['running','cancelling'].includes(job.status)),
    fetchExternal(url,init) {
      ctx.connection.assertOutbound(new URL(url).hostname)
      return guardedBackupFetch(url,init)
    },
  })
  mountVoiceRoutes(ctx, { dataDir, video: config.video })
  const sessions=mountComposerRefineRoutes(ctx, {dataDir,defineTool})
  mountElectronicDataRoutes(ctx, { dataDir })
  // P01-W03 材料批处理作业：ocrRunner= intake-document 现本机 OCR 链（PDF 逐页 + 图片整件），
  // extractDetailed = P01-W01 extractFileDetailed；C005 采样落 workspace 自己的 duration.db
  //（cases.db 归 cases 拥有者，workspace 不往别家库加表——具名记账）。
  const materialJobsDir = join(dataDir, 'workspace-data', 'material-jobs')
  mkdirSync(materialJobsDir, { recursive: true })
  const durationDb = new DatabaseSync(join(materialJobsDir, 'duration.db'))
  ctx.effect(() => () => { try { durationDb.close() } catch { /* 已关闭可重复释放 */ } })
  const sampler = createTaskDurationSampler(durationDb)
  const ocr=createMaterialOcrService({
    dataDir,readWorkspacePath,resolveInside,keychain:ctx.keychain,media:materialVideo.ocrMedia,vision:config.video?.vision,
    authorizeExternal:({provider})=>ctx.connection.assertOutbound(provider),
    fetchExternal(url,init,local){
      const host=new URL(url).hostname
      ctx.connection.assertOutbound(host)
      if(local&&['127.0.0.1','[::1]','localhost'].includes(host))return fetch(url,init)
      return guardedFetch(url,init)
    }
  })
  materialVideo.ocrMedia.onBusy=ocr.setForegroundBusy
  ctx.effect(()=>()=>ocr.close())
  const materialJobs = createMaterialJobsService({
    queueOcr:ocr.parse,
    dataDir,
    sampler,
    extractDetailed: extractFileDetailed,
    ocrRunner: (bytes, options = {}) => {
      if (options.layout) return layoutRecognizer(bytes, options)
      if (options.extension && IMAGE_OCR_EXTENSIONS.has(options.extension)) {
        return async () => {
          const value = await recognizeImageDocument(bytes, { signal: options.signal }, options.extension)
          return [{ page: 1, text: value.text, engine: value.engine }]
        }
      }
      return pdfPageRecognizer(bytes, options)
    },
    resolveCaseRoot: (caseId) => readWorkspacePath(caseId),
  })
  ctx.effect(() => () => materialJobs.close())
  mountWorkspaceReports(ctx,{team,access})
  mountFinanceSort(ctx,{team,access,materialJobs,readWorkspacePath,resolveInside})
  // ── P11-W06 A1164/A0804：派生工作区文件模型（documents 唯一正文库）与研究交付契约。
  // docsWrite 只经现 docs HTTP 写面（documents/get|list|create|update|delete），不建
  // 第二库；原件只读、派生稿(kind='derived')按编辑目标/显式新建许可可写，模型只见
  // ID/标题/类型/正文/版本。7 个真实 ID 工具由 registerDerivedTools 注册。──
  const docsWrite = {
    async get(id) {
      try {
        const out = await loopback('/v1/dsh/plugin-api/api/juscite-docs/documents/get?id=' + encodeURIComponent(id))
        return out?.document ?? null
      } catch (error) {
        if (Number(error?.workspaceStatus ?? error?.status) === 404) return null
        throw error
      }
    },
    async list({ caseId = '' } = {}) {
      const query = new URLSearchParams({ limit: '200', ...(caseId ? { caseId } : {}) })
      const out = await loopback('/v1/dsh/plugin-api/api/juscite-docs/documents?' + query)
      return Array.isArray(out?.documents) ? out.documents : []
    },
    async create(input) {
      const out = await loopback('/api/juscite-docs/documents/create', { method: 'POST', body: input })
      if (!out?.document?.id) throw workspaceError('docs 未返回文书 id', 502)
      return out.document
    },
    async update(id, patch) {
      const out = await loopback('/api/juscite-docs/documents/update', { method: 'POST', body: { id, ...patch } })
      if (!out?.document?.id) throw workspaceError('docs 未返回更新后文书', 502)
      return out.document
    },
    async remove(id) {
      return loopback('/api/juscite-docs/documents/delete', { method: 'POST', body: { id } })
    },
  }
  const derivedDocuments = createDerivedDocumentsService({ dataDir, docsWrite, loopback })
  // P12-W13（A0417/A0487/A0525/A0541）：统一收件箱与批量入卷装配（挂现有 intake/materialJobs/docsWrite）。
  const inboxService = createInboxService({
    dataDir,
    materialJobs,
    readonlyDirs: Array.isArray(config?.inbox?.readonlyDirs) ? config.inbox.readonlyDirs : [],
    docs: {
      async importDocument({ externalKey, caseId, title, content, attachmentPath }) {
        const res = await loopback('/v1/dsh/plugin-api/api/juscite-docs/documents/create', {
          method: 'POST',
          body: { externalKey, caseId, title, content, attachmentPath },
        })
        return { documentId: res?.document?.id || '', revision: Number(res?.document?.revision ?? 1), document: res?.document }
      },
    },
  })
  intake.setInboxService(inboxService)
  ctx.effect(() => () => inboxService.close())
  registerDerivedTools(ctx, { defineTool, docsWrite, dataDir, loopback, service: derivedDocuments })
  const researchDelivery = createResearchDelivery()
  // ── P05-W16 法规深研（A0307 单代理/A0346 严格编排/A0308 记录侧车/A0395 就绪门
  // A0309 质量门/A0903 一次性回退/A0907 四开关）：run 服务 + 真实 Pi 回合 +
  // 就绪门/质量门；dispose 中断本插件未完 turn（真实 interrupt，非只停 SSE）。──
  let documentTools
  const researchService = createResearchService({
    catalog:(...args)=>documentTools.catalog(...args),
    modelText:ctx.modelText,
    dataDir,
    readWorkspacePath,
    readResearch,
    saveResearch,
    delivery: researchDelivery,
    materialToolAllow: DERIVED_WORKSPACE_TOOL_IDS,
  })
  ctx.effect(() => () => researchService.dispose())
  // ── P02-W16（A0906/M017）：提示改写与报告落盘作业模块（requestId 取消登记在
  // research.js 模块内；报告落盘走现 docs HTTP 面，不另存可编辑副本）。──
  const researchJobs = createResearchJobs()
  ctx.effect(() => () => researchJobs.dispose())
  ctx.tools.register(defineTool({
    name: 'case_files_list',
    description:
      '列出某个案件案卷目录里的文件（支持子目录，最多 500 条，跳过 node_modules/.git）。'
      + '用户问「这个案子有哪些材料」「案卷目录里有什么」时使用；拿到 path 再用 case_file_read 读正文。原件只读。',
    parameters: {
      case_id: { type: 'string', required: true, description: '案件 id.' },
      subpath: { type: 'string', description: '只看某个子目录（相对案卷目录）.' },
      limit: { type: 'integer', description: '条数上限，默认 200，最大 500.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          root: { type: 'string', required: true, description: '案卷目录绝对路径.' },
          count: { type: 'integer', required: true },
          entries: { type: 'array', required: true, items: FILE_SCHEMA },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.count === 0
          ? `案卷目录是空的：${value.root}`
          : `案卷目录 ${value.root} 下 ${value.count} 项：\n`
            + value.entries.map((entry) => `- ${entry.is_dir ? '[目录] ' : ''}${entry.path}`
              + `${entry.is_dir ? '' : `（${entry.size} B）`}`).join('\n'),
      }],
    },
    async execute(args) {
      await ownershipCheck(str(args?.case_id), args)
      const caseId = str(args?.case_id)
      const found = readWorkspacePath(caseId)
      const start = resolveInside(found.root, args?.subpath)
      if (!existsSync(start)) throw workspaceError(`子目录不存在: ${args?.subpath}`, 404)
      const entries = await walk(found.root, start, {
        limit: Math.min(Math.max(Number(args?.limit) || 200, 1), LIMITS.files),
        depth: LIMITS.depth,
      })
      return { root: found.root, count: entries.length, entries }
    },
    presentCall: () => ({ card: 'generic', title: '案卷文件', kind: 'read' }),
  }))

  ctx.tools.register(defineTool({
    name: 'case_file_read',
    description:
      '读取案卷目录里一个文本文件的正文（默认 256 KB 上限，二进制会拒绝）。文件 path 来自 case_files_list；'
      + '只能读该案卷目录内的文件。原件只读。',
    parameters: {
      case_id: { type: 'string', required: true, description: '案件 id.' },
      path: { type: 'string', required: true, description: '相对案卷目录的文件路径.' },
      offset: { type: 'integer', description: '起始字节偏移，默认 0（分段续读）.' },
      max_bytes: { type: 'integer', description: '读取字节上限，默认 262144，最大 1048576.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          path: { type: 'string', required: true },
          bytes: { type: 'integer', required: true },
          preview_bytes: { type: 'integer', required: true },
          truncated: { type: 'boolean', required: true },
          text: { type: 'string', required: true },
          offset: { type: 'integer' },
          next_offset: { type: 'integer' },
          has_more: { type: 'boolean' },
          document_ref: { type: 'object', additionalProperties: true },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `# ${value.path}（${value.bytes} 字节${value.truncated ? '，已截断' : ''}）\n\n${value.text}`,
      }],
    },
    async execute(args) {
      await ownershipCheck(str(args?.case_id), args)
      const caseId = str(args?.case_id)
      const found = readWorkspacePath(caseId)
      const target = resolveInside(found.root, args?.path)
      if (!existsSync(target)) throw workspaceError(`文件不存在: ${args?.path}`, 404)
      const relPath = relative(found.root, target).split(sep).join('/')
      const hasOffset = args?.offset !== undefined && args?.offset !== null && args?.offset !== ''
      const rawMax = args?.max_bytes !== undefined && args?.max_bytes !== null && args?.max_bytes !== '' ? Number(args.max_bytes) : null
      if (hasOffset || (rawMax !== null && rawMax < 1024)) {
        const seg = await readMaterialSegment(found.root, relPath, hasOffset ? Number(args.offset) : 0, rawMax ?? LIMITS.readBytes)
        const docRef = materialsStore.documentRefFor(caseId, relPath, { coverage: seg.has_more ? 'partial' : 'full' })
        return {
          path: seg.path,
          bytes: seg.bytes,
          preview_bytes: seg.preview_bytes,
          truncated: seg.truncated,
          text: seg.text,
          offset: seg.offset,
          next_offset: seg.next_offset,
          has_more: seg.has_more,
          document_ref: docRef,
        }
      }
      const res = await readTextFile(found.root, target, args?.max_bytes)
      const docRef = materialsStore.documentRefFor(caseId, relPath, { coverage: res.truncated ? 'partial' : 'full' })
      return { ...res, offset: 0, next_offset: res.preview_bytes, has_more: res.truncated, document_ref: docRef }
    },
    presentCall: () => ({ card: 'generic', title: '读取材料', kind: 'read' }),
  }))

  ctx.tools.register(defineTool({
    name: 'workspace_search',
    description:
      '在案卷目录里按关键词检索（文件名 + 文本内容，最多 50 条命中 / 400 个文件）。'
      + '用户问「材料里哪里提到过……」「找一下合同里的违约金」时使用；返回相对路径、行号与摘要。',
    parameters: {
      case_id: { type: 'string', required: true, description: '案件 id.' },
      query: { type: 'string', required: true, description: '关键词（大小写不敏感）.' },
      limit: { type: 'integer', description: '命中上限，默认 20，最大 50.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          query: { type: 'string', required: true },
          scanned: { type: 'integer', required: true, description: '扫描的文件数.' },
          matches: { type: 'array', required: true, items: MATCH_SCHEMA },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.matches.length === 0
          ? `案卷目录里没有命中「${value.query}」（扫描 ${value.scanned} 个文件）。`
          : `命中 ${value.matches.length} 处（扫描 ${value.scanned} 个文件）：\n`
            + value.matches.map((match) => `- ${match.path}${match.line === 0 ? '' : `:${match.line}`}`
              + `：${match.preview}`).join('\n'),
      }],
    },
    async execute(args) {
      await ownershipCheck(str(args?.case_id), args)
      const caseId = str(args?.case_id)
      const found = readWorkspacePath(caseId)
      return searchWorkspace(found.root, args?.query, args?.limit)
    },
    presentCall: () => ({ card: 'generic', title: '材料检索', kind: 'search' }),
  }))

  ctx.tools.register(defineTool({
    name: 'case_research_get',
    description:
      '读取某个案件的研究记录（主题、研究要点、候选法源/判例列表）。用户说「之前关于这个案子的检索笔记」时使用。',
    parameters: {
      case_id: { type: 'string', required: true, description: '案件 id.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: { record: RESEARCH_SCHEMA },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.record.updated_at === ''
          ? '还没有研究记录。'
          : `# ${value.record.topic || '（未命名主题）'}\n\n${value.record.notes}`
            + (value.record.candidates.length === 0 ? '' : `\n\n候选：\n${value.record.candidates.map((entry) => `- ${entry}`).join('\n')}`),
      }],
    },
    async execute(args) {
      await ownershipCheck(str(args?.case_id), args)
      if (args?.log_op === 'read' && args?.log_path) {
        const { root } = readWorkspacePath(args?.case_id)
        return { record: await readResearch(args?.case_id), log: await readLog(root, args.log_path) }
      }
      return { record: await readResearch(args?.case_id) }
    },
    presentCall: () => ({ card: 'generic', title: '研究记录', kind: 'read' }),
  }))

  ctx.tools.register(defineTool({
    name: 'case_research_save',
    description:
      '保存/更新某个案件的研究记录（只传要改的字段：topic / notes / candidates 数组）。'
      + '用户说「把这段检索结论记到这个案子上」「记下候选法条」时使用；candidates 传空数组表示清空。',
    parameters: {
      case_id: { type: 'string', required: true, description: '案件 id.' },
      topic: { type: 'string', description: '研究主题.' },
      notes: { type: 'string', description: '研究要点（Markdown）.' },
      candidates: { type: 'array', description: '候选项列表（整体替换）.', items: { type: 'string' } },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: { record: RESEARCH_SCHEMA },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `已保存研究记录：${value.record.topic || '（未命名）'} · 候选 ${value.record.candidates.length} 条`,
      }],
    },
    async execute(args) {
      await ownershipCheck(str(args?.case_id), args)
      if (str(args?.case_id) === '') throw workspaceError('缺少案件 id', 400)
      if (args?.log_op) {
        const { root } = readWorkspacePath(args.case_id)
        if (args.log_op === 'create') {
          const created = await createResearchLog(root, args.case_id, args.task_id || args.log_id || 'task', args)
          const record = await saveResearch(args.case_id, { log_meta: created })
          return { record, log: created }
        }
        if (args.log_op === 'append') {
          const appended = await appendLogSection(root, args.log_path, args)
          return { record: await readResearch(args.case_id), log: appended }
        }
        if (args.log_op === 'reply') {
          const replied = await replyToAnnotation(root, args.log_path, args)
          return { record: await readResearch(args.case_id), log: replied }
        }
      }
      return { record: await saveResearch(args.case_id, args ?? {}) }
    },
    presentCall: () => ({ card: 'generic', title: '保存研究记录', kind: 'other' }),
  }))

  ctx.tools.register(defineTool({
    name: 'case_file_extract',
    description:
      '把案卷目录里的一份材料抽成可回查的原文：支持 PDF / DOCX / XLSX / DOC / TXT / MD / CSV 等，'
      + '自动识别 UTF-8 与 GBK。返回逐页文本（page 引用真实页号）、工作表（按名/坐标回查）、脚注与解析覆盖标注；'
      + '用户说「读一下这份起诉状 PDF」「看看这份合同写了什么」「第几页写了什么」时使用；扫描页没有 OCR 引擎时'
      + 'coverage 会如实标注 missing，此时应告诉用户需要 OCR 或手工录入，**不要编造内容**。',
    parameters: {
      case_id: { type: 'string', required: true, description: '案件 id.' },
      path: { type: 'string', required: true, description: '相对案卷目录的文件路径（来自 case_files_list）.' },
      max_chars: { type: 'integer', description: '返回正文 text 投影的字符上限，默认 120000，最大 400000；pages 原样保留.' },
      start_page: {type:'integer', description:'从指定 PDF 页（1 起）继续读取。'},
      end_page: {type:'integer', description:'读到指定 PDF 页（含）。'},
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          path: { type: 'string', required: true, description: '相对路径.' },
          kind: { type: 'string', required: true, description: 'pdf / docx / doc / xlsx / text.' },
          bytes: { type: 'integer', required: true },
          chars: { type: 'integer', required: true, description: '抽取正文的字符数（截断前）.' },
          page_count: { type: 'integer', required: true, description: 'PDF 页数；非 PDF 为 0.' },
          quality: {type:'object',additionalProperties:true},
          total_chars: {type:'integer'}, total_chars_exact: {type:'boolean'},
          notice: {type:'string'}, next_page: {type:'integer'},
          covered_pages: {type:'array',items:{type:'integer'}},
          page_texts: {
            type: 'array', required: true, description: '逐页文本（PDF 1..N，含空页页码）.',
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                page: { type: 'integer', required: true },
                text: { type: 'string', required: true },
              },
            },
          },
          sheets: {
            type: 'array', required: true, description: '工作表（工作簿名/行列表/单元格坐标，可回查）.',
            items: {
              type: 'object', additionalProperties: true,
              properties: { name: { type: 'string', required: true } },
            },
          },
          footnotes: { type: 'array', required: true, items: { type: 'string' }, description: 'DOCX 脚注文本.' },
          coverage: {
            type: 'array', required: true, description: '逐页来源标注：text-layer / ocr / missing.',
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                page: { type: 'integer', required: true },
                source: { type: 'string', required: true },
              },
            },
          },
          encoding: { type: 'string', required: true, description: '文本文件的编码（utf-8 / gb18030）；非文本为空.' },
          needs_ocr: { type: 'boolean', required: true, description: '有无文本层且缺 OCR 引擎的页存在为 true.' },
          truncated: { type: 'boolean', required: true, description: 'text 投影是否因 max_chars 被截断（pages 不截断）.' },
          extractor_version: { type: 'string', required: true, description: '解析器版本标注.' },
          text: { type: 'string', required: true, description: '抽取到的纯文本（可能截断）.' },
          document_ref: { type: 'object', additionalProperties: true, description: '稳定材料引用（materialId/revision/coverage/relocated?）.' },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.quality?.status==='no_readable_text' ? '没有可读正文，请核对原件或使用本机 OCR。' : value.needs_ocr
          ? `${value.path} 有无文本层的页（coverage 标 missing），缺少可用的本机 OCR 引擎；请提示用户需要 OCR 或手工录入，不要编造内容。`
          : `# ${value.path}（${value.kind}${value.page_count > 0 ? ` · ${value.page_count} 页` : ''}`
            + ` · ${value.chars} 字${value.encoding === '' ? '' : ` · ${value.encoding}`}`
            + `${value.truncated ? ' · text 已截断' : ''}）\n${value.quality?.warning??''}\n${value.notice??''}\n${value.text}`,
      }],
    },
    async execute(args, exec) {
      await ownershipCheck(str(args?.case_id), args)
      const caseId = str(args?.case_id)
      const found = readWorkspacePath(caseId)
      const target = resolveInside(found.root, args?.path)
      if (!existsSync(target)) throw workspaceError(`文件不存在: ${args?.path}`, 404)
      const info = await stat(target)
      if (info.isDirectory()) throw workspaceError('目标是目录，不是文件', 400)
      const buffer = await readFile(target)
      const materialPath = relative(found.root, target).split(sep).join('/')
      const bufferRevision = revisionKey(buffer)
      await recordMaterialState(materialPath, bufferRevision, 'processing')
      let extracted
      try {
        extracted = await extractFileDetailed(buffer, target, { signal: exec?.signal, startPage:args.start_page, endPage:args.end_page })
      } catch (error) {
        await recordMaterialState(materialPath, bufferRevision, 'failed', {
          error: error instanceof Error ? error.message : String(error),
        })
        throw workspaceError(error instanceof Error ? error.message : String(error), 400)
      }
      const status = extracted.needs_ocr === true ? 'needs_ocr' : extracted.quality.status === 'no_readable_text' ? 'failed'
        : extracted.truncated || extracted.total_chars_exact===false ? 'partial' : 'ready'
      await recordMaterialState(materialPath, extracted.revision, status, {
        extractorVersion: extracted.extractorVersion, quality:extracted.quality,
        ...(status === 'needs_ocr' ? { error: '存在无文本层且缺 OCR 引擎的页' } : {}),
      })
      const limit = Math.min(Math.max(Number(args?.max_chars) || 120000, 1000), 400000)
      const truncated = extracted.truncated || extracted.text.length > limit
      const text = truncated ? extracted.text.slice(0, limit) : extracted.text
      return {
        path: materialPath,
        kind: extracted.kind,
        bytes: extracted.bytes,
        chars: extracted.text.length,
        page_count: extracted.page_count ?? extracted.pages?.length ?? 0,
        quality:extracted.quality, total_chars:extracted.total_chars??extracted.text.length,
        total_chars_exact:extracted.total_chars_exact??true, covered_pages:extracted.covered_pages??[],
        ...(extracted.next_page && {next_page:extracted.next_page}),
        ...(truncated && {notice:extracted.notice??'[文本超出提取上限，已截断]'}),
        page_texts: extracted.pages ?? [],
        sheets: extracted.sheets ?? [],
        footnotes: extracted.footnotes ?? [],
        coverage: extracted.coverage ?? [],
        encoding: extracted.encoding ?? '',
        needs_ocr: extracted.needs_ocr === true,
        truncated,
        extractor_version: extracted.extractorVersion,
        text,
        document_ref: materialsStore.documentRefFor(caseId, materialPath, {
          coverage: (truncated || extracted.needs_ocr === true || (extracted.coverage ?? []).some((c) => c.source === 'missing')) ? 'partial' : 'full',
          revision: extracted.revision,
        }),
      }
    },
    presentCall: () => ({ card: 'generic', title: '解析材料', kind: 'read' }),
  }))

  ctx.tools.register(defineTool({
    name: 'case_workspace_init',
    description:
      '初始化案件的案卷目录结构：在案件的 workspace_path 下建 documents / evidence / notes / outputs 四个子目录'
      + '（已存在则跳过，可重复调用）。用户说「给这个案子建案卷目录」「整理材料目录」时使用；'
      + '案件没有 workspace_path 时会返回错误，需先用 case_update 设置。',
    parameters: {
      case_id: { type: 'string', required: true, description: '案件 id.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          root: { type: 'string', required: true, description: '案卷目录绝对路径.' },
          created: { type: 'array', required: true, items: { type: 'string' }, description: '本次新建的子目录.' },
          existing: { type: 'array', required: true, items: { type: 'string' }, description: '原本已存在的子目录.' },
          metadataFiles: { type: 'array', required: true, items: { type: 'string' }, description: '本次首次生成的便携元数据文件（case.yaml/AGENTS.md；已有文件不覆盖）.' },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `案卷目录：${value.root}\n`
          + `- 已存在：${value.existing.length === 0 ? '（无）' : value.existing.join('、')}\n`
          + `- 本次新建：${value.created.length === 0 ? '（无）' : value.created.join('、')}`
          + (Array.isArray(value.metadataFiles) && value.metadataFiles.length
            ? `\n- 便携元数据：${value.metadataFiles.join('、')}（已存在的不覆盖）`
            : ''),
      }],
    },
    async execute(args) {
      await ownershipCheck(str(args?.case_id), args)
      // K0046：案卷目录解析（workspace_path 口径保持；registry 主档缺列时取案件文件区）
      const found = resolveWorkspaceTarget(args?.case_id)
      const created = await ensureWorkspaceDirs(found.root)
      const existing = WORKSPACE_SUBDIRS.filter((name) => !created.includes(name))
      // K0046：四目录就位后首次生成便携元数据（case.yaml + AGENTS.md；已有不覆盖）
      const metadataFiles = await ensurePortableMetadata(found.root, readCaseRow(args?.case_id))
      return { root: found.root, created, existing, metadataFiles }
    },
    presentCall: () => ({ card: 'generic', title: '初始化案卷目录', kind: 'other' }),
  }))

  ctx.tools.register(defineTool({
    name: 'case_file_redact',
    description:
      '对案卷里的一份 docx 做「归一化 + 脱敏」：把每个段落里的跨 run 文本拼起来，用脱敏库里启用的规则替换，'
      + '结果写到案卷 outputs/ 下的新文件（原文件不动）。用户说「把这份合同脱敏一份」「给起诉状去个人信息」时使用；'
      + '命中规则与条数会一并返回，便于核对。',
    parameters: {
      case_id: { type: 'string', required: true, description: '案件 id.' },
      path: { type: 'string', required: true, description: '相对案卷目录的 .docx 路径.' },
      output: { type: 'string', description: '输出文件名（相对 outputs/，默认 <原名>.redacted.docx）.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          source: { type: 'string', required: true, description: '输入相对路径.' },
          output: { type: 'string', required: true, description: '输出相对路径（outputs/…）.' },
          bytes: { type: 'integer', required: true, description: '输出字节数.' },
          paragraphs: { type: 'integer', required: true, description: '正文段落数.' },
          changed: { type: 'integer', required: true, description: '被改写的段落数.' },
          hits: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                rule: { type: 'string', required: true, description: '规则名.' },
                count: { type: 'integer', required: true, description: '命中次数.' },
              },
            },
          },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `已脱敏：${value.source} → ${value.output}`
          + `（${value.paragraphs} 段、改写 ${value.changed} 段、命中 `
          + `${value.hits.reduce((sum, hit) => sum + hit.count, 0)} 处`
          + `${value.hits.length === 0 ? '' : `：${value.hits.map((hit) => `${hit.rule}×${hit.count}`).join('、')}`}）`,
      }],
    },
    async execute(args) {
      await ownershipCheck(str(args?.case_id), args)
      const found = readWorkspacePath(args?.case_id)
      return redactCaseDocx(found, args?.path, args?.output)
    },
    presentCall: () => ({ card: 'generic', title: 'docx 脱敏', kind: 'other' }),
  }))

  ctx.tools.register(defineTool({
    name: 'case_autofill',
    description:
      '从案卷材料里自动抽取案件字段并回填案件：案号、法院（写入 subtitle）、原告/申请人（party）、'
      + '标的额/价款（amount）、案由（case_type）。默认**只填空字段**，不覆盖已有值；overwrite=true 才覆盖。'
      + '用户说「按这份起诉状把案件信息补全」时使用；抽取是规则启发式，回填后应让用户核对。',
    parameters: {
      case_id: { type: 'string', required: true, description: '案件 id.' },
      path: { type: 'string', required: true, description: '相对案卷目录的材料路径（pdf/docx/txt 均可）.' },
      overwrite: { type: 'boolean', description: 'true = 覆盖已有字段（默认只填空）. ' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          case_id: { type: 'string', required: true },
          extracted: { type: 'object', additionalProperties: true, required: true, description: '抽到的字段.' },
          updated: { type: 'array', required: true, items: { type: 'string' }, description: '实际回填的字段.' },
          skipped: { type: 'array', required: true, items: { type: 'string' }, description: '因已有值跳过的字段.' },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `抽取字段：${Object.entries(value.extracted).map(([key, entry]) => `${key}=${entry}`).join('；') || '（无）'}\n`
          + `回填 ${value.updated.length} 项${value.updated.length === 0 ? '' : `：${value.updated.join('、')}`}`
          + `；跳过 ${value.skipped.length} 项${value.skipped.length === 0 ? '' : `：${value.skipped.join('、')}`}`,
      }],
    },
    async execute(args) {
      await ownershipCheck(str(args?.case_id), args)
      const found = readWorkspacePath(args?.case_id)
      const result = await caseAutofill(found, args?.path, { overwrite: args?.overwrite === true })
      return {
        case_id: result.caseId,
        extracted: result.extracted,
        updated: result.updated,
        skipped: result.skipped,
      }
    },
    presentCall: () => ({ card: 'generic', title: '自动回填', kind: 'other' }),
  }))

  ctx.tools.register(defineTool({
    name: 'case_material_jobs',
    description:
      '查询当前案件的材料解析作业状态与失败明细（作业按案串行、逐件落盘；加密件被拦在识别之前，'
      + 'locked/unsupported/busy/错误各具名）。用户问「材料解析到哪了」「哪些材料失败了」时使用。',
    parameters: {
      case_id: { type: 'string', required: true, description: '案件 id.' },
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => [{
        type: 'text',
        text: value.jobs.length === 0
          ? `案件 ${value.caseId} 还没有材料作业。`
          : `案件 ${value.caseId} 共 ${value.jobs.length} 个作业：\n` + value.jobs.map((job) => {
            const failures = [...job.failed.map((row) => `失败 ${row.name}（${row.code}：${row.message}）`),
              ...job.rejected.map((row) => `拒绝 ${row.name}（${row.message}）`)]
            return `- ${job.id} · ${job.status} · 第 ${job.attempt} 轮 · 成功${job.counts.done ?? 0}/部分${job.counts.partial ?? 0}/拒绝${job.counts.rejected ?? 0}/失败${job.counts.failed ?? 0}`
              + (failures.length ? `\n  ${failures.join('\n  ')}` : '')
          }).join('\n'),
      }],
    },
    async execute(args) {
      await ownershipCheck(str(args?.case_id), args)
      const caseId = str(args?.case_id)
      if (caseId === '') throw workspaceError('缺少案件 id', 400)
      const { jobs } = materialJobs.list(caseId)
      return {
        caseId,
        jobs: jobs.map((job) => ({
          id: job.id, status: job.status, attempt: job.attempt, generation: job.generation, counts: job.counts, message: job.message ?? '',
          failed: job.items.filter((item) => item.status === 'failed')
            .map((item) => ({ name: item.name, code: item.error?.code ?? '', message: item.error?.message ?? '' })),
          rejected: job.items.filter((item) => item.status === 'rejected')
            .map((item) => ({ name: item.name, message: item.error?.message ?? '' })),
        })),
      }
    },
    presentCall: () => ({ card: 'generic', title: '材料作业状态', kind: 'read' }),
  }))

  ctx.tools.register(defineTool({
    name: 'research_run',
    description:
      '发起法规深研：在真实模型回合上执行检索/精读/审稿并产出 Markdown 研究报告（写入 docs 文书）。'
      + 'mode 默认普通单代理；strict 为严格分阶段核验。scope 四开关（本案材料/本地法库/外网/法域）独立生效；'
      + '案例判例检索能力以 MCP 中心就绪门真实结果为准，判例不可用不补造案号。',
    parameters: {
      case_id: { type: 'string', description: '案件 id（研究记录与报告归档跟随该案件）.' },
      request: { type: 'string', required: true, description: '原始研究问题（不可改写）.' },
      mode: { type: 'string', description: 'normal（默认，单代理）/ strict（严格分阶段核验）.' },
      scope: {
        type: 'object', additionalProperties: true,
        description: '检索杠杆：{caseMaterials, localKnowledge, web, jurisdiction} 各自独立冻结.',
      },
      requiredSkillIds: { type:'array', items:{type:'string'}, description:'研究必需的方法编号' },
      manifest: { type:'object', additionalProperties:true, description:'方法清单与资料库范围' },
      fallback_model_id: { type: 'string', description: 'A0903 引用契约拒收后的一次性 fallback 模型（served catalog 内 id，可选）.' },
    },
    output: { schema: { type: 'object', additionalProperties: true } },
    async execute(args,exec) {
      return researchService.startResearchRun({
        requiredSkillIds:args.requiredSkillIds, manifest:args.manifest, signal:exec?.signal,
        requestHeaders:new Headers(ctx.connection.requestHeaders?.()??{}),
        caseId: str(args?.case_id),
        request: str(args?.request),
        mode: args?.mode,
        scope: args?.scope,
        fallbackModelId: str(args?.fallback_model_id),
      })
    },
    presentCall: () => ({ card: 'generic', title: '发起法规深研', kind: 'other' }),
  }))
  ctx.tools.register(defineTool({
    name: 'research_status',
    description: '查询法规深研 run 的真实状态（含质量门三态与未核缺口；按 runId 读真状态，不靠内存终态）。',
    parameters: {
      run_id: { type: 'string', required: true, description: '研究 run id.' },
    },
    output: { schema: { type: 'object', additionalProperties: true } },
    async execute(args,exec) {
      const run=researchService.getResearchRun(str(args?.run_id))
      if(run.manifest||run.mode==='material-question'){
        const scope=await materials.scope(exec.threadId,new Headers(ctx.connection.requestHeaders()),exec.signal,exec.turnId)
        if(scope.caseId!==run.caseId||run.materialThreadId&&scope.threadId!==run.materialThreadId)
          throw workspaceError('document_scope_denied',403)
      }
      return run
    },
    presentCall: () => ({ card: 'generic', title: '法规深研状态', kind: 'read' }),
  }))
  ctx.tools.register(defineTool({
    name: 'research_stop',
    description: '停止法规深研 run：真实终结后台模型回合（interrupt），不是只断开事件流。',
    parameters: {
      run_id: { type: 'string', required: true, description: '研究 run id.' },
    },
    output: { schema: { type: 'object', additionalProperties: true } },
    async execute(args) {
      return researchService.stopResearchRun(str(args?.run_id))
    },
    presentCall: () => ({ card: 'generic', title: '停止法规深研', kind: 'other' }),
  }))

  /* ------------------------------------------------------------------ HTTP ---- */

  const durable=researchService.durable
  const runHeaders=()=>new Headers(ctx.connection.requestHeaders?.()??{})
  for(const [name,description,parameters] of [
    ['workspace_research_run','分阶段深研，默认单代理，明确指定 strict 才进入严格模式。',{
      query:{type:'string',required:true},mode:{type:'string'},documentIds:{type:'array',items:{type:'string'}}}],
    ['workspace_translate','逐段翻译为待核预览，须人工保存。',{
      targetLang:{type:'string',required:true},model:{type:'string',required:true},segments:{type:'array',items:{type:'string'},required:true},glossary:{type:'string'}}]
  ])ctx.tools.register(defineTool({name,description,parameters:{...parameters,caseId:{type:'string'},taskId:{type:'string'}},
    output:{schema:{type:'object',additionalProperties:true}},
    execute:(args,exec)=>durable.start({...args,mode:name==='workspace_translate'?'translate':args.mode==='strict'?'strict':'single'},runHeaders(),exec?.signal,name),
    presentCall:()=>({card:'generic',title:description,kind:'other'})}))
  // ── P11-W56（A0292）workspace 侧五工具：evidence_list/evidence_search/evidence_read/
  // evidence_pages(连续页读)/task_get(材料整理任务 get)。读面经 cases 页卡模块与证据检索
  // 的既有回环路由（loopback 纯运输段），跨案/越权由 cases access 真鉴权；输出含范围、
  // partial/缺页、源 revision、真实材料 ID；检索命中只代表定位线索，不称全文已读。 ──
  const casesLoopback = (path, body, exec) => loopback('/v1/dsh/plugin-api' + path, {
    method: body === undefined ? 'GET' : 'POST', ...(body === undefined ? {} : { body }),
    requestHeaders: runHeaders(), signal: exec?.signal,
  })
  ctx.tools.register(defineTool({
    name: 'evidence_list',
    description: '列出案件证据材料（卷宗）清单与版本。这是进入页卡阅读前的入口：先用它拿材料 ID，再调用 evidence_read。卷内页卡数量以 materials/pages 实读为准。',
    parameters: { caseId: { type: 'string', required: true } },
    async execute(args, exec) {
      await ownershipCheck(str(args?.caseId), args)
      const result = await casesLoopback('/api/juscite-cases/evidence-lists', { caseId: str(args?.caseId), action: 'read' }, exec)
      return { caseId: str(args?.caseId), materials: result.materials ?? [], lists: result.lists ?? [] }
    },
    presentCall: () => ({ card: 'generic', title: '证据材料清单', kind: 'read' }),
  }))
  ctx.tools.register(defineTool({
    name: 'evidence_search',
    description: '按关键词检索已授权案件的证据材料与页卡（人名、文书名、交易关键词）。返回命中定位线索；检索命中只代表定位线索，不等于已经覆盖阅读，不据此称全文已读。',
    parameters: { query: { type: 'string', required: true } },
    async execute(args, exec) {
      const query = str(args?.query)
      const result = await casesLoopback('/api/juscite-cases/evidence/search?q=' + encodeURIComponent(query), undefined, exec)
      return { query, hits: result.hits ?? [], count: result.count ?? 0, note: '命中=定位线索；覆盖阅读须用 evidence_read/evidence_pages 逐页读完' }
    },
    presentCall: () => ({ card: 'generic', title: '证据检索', kind: 'read' }),
  }))
  const registerPagesTool = (name, description, extra) => ctx.tools.register(defineTool({
    name, description,
    parameters: {
      caseId: { type: 'string', required: true }, volume_id: { type: 'string', required: true, description: '材料（卷宗）ID' },
      material_uid: { type: 'string', description: '可选材料条目 UID' },
      page_start: { type: 'number' }, page_end: { type: 'number' }, context_pages: { type: 'number' },
      ...extra,
    },
    async execute(args, exec) {
      await ownershipCheck(str(args?.caseId), args)
      return casesLoopback('/api/juscite-cases/materials/pages', {
        caseId: str(args?.caseId), volumeId: str(args?.volume_id), material_uid: str(args?.material_uid),
        page_start: args?.page_start, page_end: args?.page_end, context_pages: args?.context_pages,
      }, exec)
    },
    presentCall: () => ({ card: 'generic', title: name === 'evidence_read' ? '页卡阅读' : '连续页阅读', kind: 'read' }),
  }))
  registerPagesTool('evidence_read', '按材料 ID 读取页卡正文与视觉/OCR 摘录（默认起始页，带上下文可扩）。这是办案分析的关键工具：必须基于返回的页卡内容，而不是只凭文件名或目录标题；不得以抽样代替覆盖阅读。')
  registerPagesTool('evidence_pages', '按材料 ID 连续页范围读取页卡（page_start/page_end，含末页与失败页状态）。完整阅读用连续范围或分批连续调用；输出带 partial/缺页清单与源 revision。')
  ctx.tools.register(defineTool({
    name: 'task_get',
    description: '按任务 ID 读取单个材料整理（解析/识别）任务的详细进度快照。任务 ID 来自材料作业；只读监控，不会暂停或修改任务。',
    parameters: { taskId: { type: 'string', required: true } },
    async execute(args, exec) {
      const taskId = str(args?.taskId)
      const { job } = materialJobs.status(taskId)
      await ownershipCheck(str(job?.caseId), args)
      return { taskId, job: { id: job.id, caseId: job.caseId, status: job.status, attempt: job.attempt, counts: job.counts ?? null, message: job.message ?? '', failed: (job.items ?? []).filter(item => item.status === 'failed').map(item => ({ name: item.name, code: item.error?.code ?? '', message: item.error?.message ?? '' })), rejected: (job.items ?? []).filter(item => item.status === 'rejected').map(item => ({ name: item.name, message: item.error?.message ?? '' })) } }
    },
    presentCall: () => ({ card: 'generic', title: '材料整理任务进度', kind: 'read' }),
  }))
  const json = (body, status = 200) => new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })

  const apiRoute = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-workspace${path}`,
    methods,
    requestBody: 'buffered',
    fetch: async (request) => {
      try {
        return await handler(request)
      } catch (error) {
        if(error.code&&error.workspaceStatus===409)return json({ok:false,error:error.message,code:error.code,revision:error.revision},409)
        const status = Number(error?.workspaceStatus) || 400
        return json({ ok: false, error: error instanceof Error ? error.message : String(error),
          ...(error?.code ? { code: error.code } : {}),
          ...(error?.references ? { references: error.references } : {}),
          ...(error?.partial ? { partial: error.partial } : {}),
          ...(error?.revision !== undefined ? { revision: error.revision } : {}) }, status)
      }
    },
  }), `juscite-workspace: /api/juscite-workspace${path}`)

  // ── P01-W05（A0589）：社区页（帮助叶子）——URL 只读现配置 community.url，
  // 无配置 {enabled:false} 且 0 远程请求；取图经现出站闸（assertOutbound）+
  // guardedFetch（registerVideo 注入款），redirect:'error'、同 origin、12s 取消、
  // 5MB 流式上限、图片 MIME 白名单；只挂 GET /community，释放经 ctx.effect。──
  const community = createCommunityService({
    config,
    authorizeExternal: ({ provider }) => ctx.connection.assertOutbound(provider),
    fetchExternal(url, init) {
      ctx.connection.assertOutbound(new URL(url).hostname)
      return guardedFetch(url, init)
    },
  })
  ctx.effect(() => () => community.close())
  // P13-W113：GET /api/juscite-workspace/community 的登记移至 apply() 末尾的
  // mountCommunityRoutes（同路径同方法同错误封套；dataDir/community.json 优先，
  // 未启用回落本服务 config 面——exact 路由重复注册即 bridge_bad_decl，只能有一个登记者）。

  // ── P11-W06 派生工作区 HTTP 面（UI「派生成品」栏 / GUI 保存按钮；用户动作才改
  // 编辑目标/另存许可/显式复制；路由只转调同一 derivedDocuments / researchDelivery）。──
  apiRoute('/derived-workspace/list', ['GET', 'HEAD'], async (request) => {
    const url = new URL(request.url)
    const scope = await derivedDocuments.resolveScopeForRequest({
      threadId: url.searchParams.get('threadId') ?? url.searchParams.get('thread_id') ?? '',
      caseId: url.searchParams.get('caseId') ?? url.searchParams.get('case_id') ?? '',
      signal: request.signal,
    })
    return json(await derivedDocuments.listForScope(scope))
  })
  apiRoute('/derived-workspace/edit-target', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json(await derivedDocuments.setEditTarget({
      threadId: body.threadId ?? body.thread_id ?? '',
      editingDocumentId: body.editingDocumentId ?? body.editing_document_id ?? '',
      allowNewWorkspaceFile: body.allowNewWorkspaceFile ?? body.allow_new_workspace_file ?? false,
      signal: request.signal,
    }))
  })
  apiRoute('/derived-workspace/copy', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json(await derivedDocuments.copyFromSource({
      threadId: body.threadId ?? body.thread_id ?? '',
      sourceDocumentId: body.sourceDocumentId ?? body.source_document_id ?? body.documentId ?? '',
      title: body.title,
      signal: request.signal,
    }))
  })
  apiRoute('/derived-workspace/archive', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json(await derivedDocuments.archive({
      threadId: body.threadId ?? body.thread_id ?? '',
      args: { document_id: body.documentId ?? body.document_id ?? '' },
      signal: request.signal,
    }))
  })
  apiRoute('/derived-workspace/deliver', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    const message = String(body.message ?? '')
    const intent = body.intent !== undefined ? body.intent : artifactIntentFromUserMessage(message, body.prefs ?? {})
    const result = await researchDelivery.deliver({
      jobId: body.jobId ?? body.job_id ?? '',
      title: body.title ?? '研究报告',
      content: body.content ?? body.report ?? '',
      caseId: body.caseId ?? body.case_id ?? '',
      reportDocId: body.reportDocId ?? body.report_doc_id ?? '',
      expectedRevision: body.expectedRevision ?? body.expected_revision,
      intent,
      askUserPresent: body.askUserPresent === true || body.ask_user_present === true,
      outputIncomplete: body.outputIncomplete === true || body.output_incomplete === true,
      cancelled: body.cancelled === true,
      docx: body.docx,
      signal: request.signal,
    })
    return json({ ...result, intent })
  })
  apiRoute('/derived-workspace/delivery-status', ['GET', 'HEAD'], async (request) => {
    const url = new URL(request.url)
    return json(researchDelivery.status(url.searchParams.get('jobId') ?? url.searchParams.get('job_id') ?? ''))
  })

  // ── P11-W05 案卷文件整理与安全边界：files.js 唯一文件操作 owner（plan/execute 两段式、
  // writeText/editText、/file-actions 会话授权路线、/file-digest 显式流式摘要、显式同步）、
  // files-batch.js（AclRef 批量 copy/move/delete 薄桥）、rename-batches.js（候选/确认/应用/撤销）。──
  const filesBatch = registerFilesBatch(ctx, { dataDir, defineTool, materialJobs, readWorkspacePath })
  const filesService = registerFiles(ctx, {
    dataDir, defineTool, materialJobs, batch: filesBatch, readWorkspacePath, resolveInside,
    team, access, keychain: ctx.keychain, apiRoute,
    assertOutbound: (hostname) => ctx.connection.assertOutbound(hostname),
  })
  // A0412：模型调用复用现 Pi 工具链 loopback 回合（同 cases/analysis 的 runtimeRequest 组装），
  // 不新增 provider / 验证核 / 模型服务。
  const piModelComplete = async ({ prompt, caseId, signal } = {}) => {
    const book = await loopback('/v1/juscite.settings.book/provider', { signal }).catch(() => null)
    if (!book?.primary?.providerId) throw Object.assign(new Error('模型未配置'), { code: 'model_unavailable', workspaceStatus: 503 })
    const thread = await loopback('/v1/threads', { method: 'POST', body: { title: '案卷改名候选', mode: 'agent' }, signal })
    if (!thread?.id) throw Object.assign(new Error('模型会话未建立'), { code: 'model_unavailable', workspaceStatus: 502 })
    try { await loopback('/v1/threads/' + encodeURIComponent(thread.id), { method: 'PATCH', body: { caseId }, signal }) }
    catch (e) { if (e?.workspaceStatus !== 404) throw e }
    const receipt = await loopback(`/v1/threads/${encodeURIComponent(thread.id)}/turns`, {
      method: 'POST', signal,
      body: { prompt, displayText: '案卷改名候选', mode: 'agent', toolPolicy: 'none', memoryPolicy: 'none', clientRequestId: 'rename-batches:' + randomUUID() },
    })
    const turnId = receipt?.turnId ?? receipt?.id
    if (!turnId) throw Object.assign(new Error('模型回合未建立'), { code: 'model_unavailable', workspaceStatus: 502 })
    let turn = null
    for (let i = 0; i < 3000; i++) {
      signal?.throwIfAborted?.()
      turn = await loopback(`/v1/threads/${encodeURIComponent(thread.id)}/turns/${encodeURIComponent(turnId)}`, { signal })
      if (['completed', 'failed', 'aborted', 'cancelled', 'interrupted'].includes(turn?.status)) break
      await new Promise((r) => setTimeout(r, 20))
    }
    if (turn?.status === 'completed') {
      const text = (turn.items || []).filter((item) => item?.kind === 'assistant_text').map((item) => item.text || '').join('')
        || (typeof turn.text === 'string' ? turn.text : '')
        || (turn.structuredOutput?.value !== undefined ? JSON.stringify(turn.structuredOutput.value) : '')
      return { text }
    }
    if (['aborted', 'cancelled', 'interrupted'].includes(turn?.status)) throw Object.assign(new Error('模型回合已取消'), { code: 'cancelled' })
    throw Object.assign(new Error('模型回合未完成：' + (turn?.status || 'timeout')), { code: 'model_failed', workspaceStatus: 502 })
  }
  const renameBatches = createRenameBatchesService({ dataDir, defineTool, modelComplete: piModelComplete, materialJobs, readWorkspacePath })
  mountRenameBatches(ctx, renameBatches, { apiRoute })
  ctx.effect(() => () => renameBatches.close())

  const materials = createSelectedMaterials({ dataDir, readWorkspacePath, resolveInside, video: materialVideo, db:sessions.db })
  // ── P07-W11（K0108）对象归属解析器（从存储读真实 caseId）与守卫生命周期：
  // 卸载走现 ctx.effect 机制释放 selected-materials 守卫/空间监听，不自造权限注册器。──
  const ownershipHeaders = () => ({
    accept: 'application/json',
    ...(process.env.JUSCITE_RUNTIME_TOKEN ? { authorization: 'Bearer ' + process.env.JUSCITE_RUNTIME_TOKEN } : {}),
  })
  const resolveThreadOwner = async (id) => {
    try {
      const base = process.env.JUSCITE_RUNTIME_URL
      if (!base) return null
      const response = await fetch(new URL('/v1/threads/' + encodeURIComponent(id), base), { headers: ownershipHeaders(), redirect: 'error', signal: AbortSignal.timeout(5000) })
      if (!response.ok) return null
      const thread = await response.json()
      return thread?.caseId ?? null
    } catch { return null }
  }
  const resolveDocumentOwner = async (id) => {
    try {
      const base = process.env.JUSCITE_RUNTIME_URL
      if (!base) return null
      const response = await fetch(new URL('/v1/dsh/plugin-api/api/juscite-docs/documents/get?id=' + encodeURIComponent(id), base), { headers: ownershipHeaders(), redirect: 'error', signal: AbortSignal.timeout(5000) })
      if (!response.ok) return null
      const value = await response.json()
      return value?.document?.case_id ?? value?.document?.caseId ?? null
    } catch { return null }
  }
  const resolveAttachmentOwner = async (id) => {
    try {
      const base = process.env.JUSCITE_RUNTIME_URL
      if (!base) return null
      const response = await fetch(new URL('/v1/attachments/' + encodeURIComponent(id), base), { headers: ownershipHeaders(), redirect: 'error', signal: AbortSignal.timeout(5000) })
      if (!response.ok) return null
      const value = await response.json()
      const attachment = value?.attachment ?? value
      if (attachment?.caseId) return attachment.caseId
      if (attachment?.threadId) return await resolveThreadOwner(attachment.threadId)
      return null
    } catch { return null }
  }
  const ownershipKinds = ['thread', 'session', 'attachment', 'document', 'doc', 'selection', 'quote']
  registerObjectOwnershipResolver('thread', resolveThreadOwner)
  registerObjectOwnershipResolver('session', resolveThreadOwner)
  registerObjectOwnershipResolver('attachment', resolveAttachmentOwner)
  registerObjectOwnershipResolver('document', resolveDocumentOwner)
  registerObjectOwnershipResolver('doc', resolveDocumentOwner)
  ctx.effect(() => () => {
    /* 释放 selected-materials 守卫/空间监听 */
    releaseObjectOwnershipResolvers(ownershipKinds)
  })
  registerPresentTool(ctx,materials,{defineTool,apiRoute,json})
  registerChangeRoutes({changes,materials,apiRoute,json})
  registerImageTools(ctx,{dataDir,defineTool,materials,apiRoute,json,media:materialVideo.imageMedia})
  registerBrowserTool(ctx,{defineTool,apiRoute,json,materials,access,team,dataDir,controllers:config.browserControllers,network:config.browserNetwork})
  registerComputerUse(ctx, { apiRoute, json, access })
  const auditOutbound=mountWorkspaceGovernance(ctx,{materials,sessions,apiRoute,json,privacyService,video:materialVideo})
  const channelsService=createChannelsService({...connection,materials,sessions,auditOutbound,requestOwner:loopback,authorize,access})
  mountChannelRoutes(ctx,{apiRoute,json,service:channelsService})
  // P12-W81（A1049）：元宝五工具登记（只读常驻，send 类 on-request，绑定 exec.threadId）。
  registerYuanbaoTools(ctx,{service:channelsService,defineTool})
  const citationsService = createCitationsService({ readWorkspacePath })
  apiRoute('/documents/locate',['POST'],async request=>json(await researchService.locateExcerpt(
    await request.json(),new Headers(ctx.connection.requestHeaders?.()??request.headers),request.signal)))
  documentTools=registerDocumentTools(ctx,{materials,sessions,citationsService,defineTool,apiRoute,json,loopback,createCitationsService})
  // P04-W12（A0874）：case_document_find 单文书检索面（读边界=case_file_read/extract
  // 同路径的现成局部函数；不增通用文件服务器，不加第二个 documents 引擎）。
  registerCaseDocumentFindFace(ctx,{readWorkspacePath,resolveInside,readTextFile,extractFile,defineTool,apiRoute,json})
  // ── P10-W04（A1231）：只读工具闭集挂载缝（同插件一次构建；任务发起方经
  //    researchJobs 的 bind 写 boundCaseId/源集合；空 allow 零工具）。──
  const readonlyResearch = mountResearchJobs(ctx, { documents: documentTools, allow: config.researchReadOnlyTools })
  async function citationRequest(action,args,signal,headers,exec) {
    signal?.throwIfAborted()
    const { caseId,relPath,quote,revision,occurrence,near } = args
    const denied = {status:'unverified',reason:'citation_case_denied'}
    if (!caseId || typeof caseId !== 'string') return denied
    try {
      if (exec || args.readForVerification === true) {
        const {threadId,turnId} = exec ?? args
        if (!threadId || !turnId) return denied
        const thread = await loopback('/v1/threads/'+encodeURIComponent(threadId),{signal,requestHeaders:headers})
        if (thread.id !== threadId || thread.caseId !== caseId ||
            !thread.turns?.some(t=>t.id===turnId && t.threadId===threadId && !t.background && t.status==='running')) return denied
      }
      const owner = await loopback('/v1/dsh/plugin-api/api/juscite-cases/workbench/case?'+new URLSearchParams({id:caseId}),
        {signal,requestHeaders:headers})
      if (owner.case?.id !== caseId) return denied
    } catch {
      signal?.throwIfAborted()
      return denied
    }
    if (!exec && action==='verify' && (args.readForVerification === true || args.readForLocator === true)) {
      return citationsService.readSource(caseId,relPath,revision,signal,
        args.readForLocator===true ? (args.preview===true?'preview':'verify') : undefined)
    }
    // P10-W54（A0766）：批量入口——quotes 数组走 anchorCitations（保分母），
    // citations 数组走 verifyQuotes（当前版本可引用集合）；单条合同不变。
    if (action==='anchor' && Array.isArray(args.quotes)) return citationsService.anchorCitations(args,{signal})
    if (action==='verify' && Array.isArray(args.citations)) return citationsService.verifyQuotes(args,{signal})
    const method = action==='anchor' ? 'anchorQuote' : 'verifyQuote'
    return citationsService[method](caseId,relPath,quote,{near,occurrence,revision},signal)
  }
  for (const [action,tool] of [['anchor','workspace_cite'],['verify','workspace_verify_quote']]) {
    apiRoute('/citations/'+action,['POST'],async request =>
      json(await citationRequest(action,await request.json(),request.signal,request.headers)))
    ctx.tools.register(defineTool({
      name:tool,
      description:(action==='anchor'?'报告放置前锚定':'独立复核')+'本案原件逐字引语。仅 verbatim_verified 可引用，歧义须明确选择，不判断法律效果。',
      parameters:{
        caseId:{type:'string',required:true,description:'当前会话绑定的案件'},
        relPath:{type:'string',required:true,description:'案卷相对路径'},
        quote:{type:'string',required:true,description:'原文逐字引语'},
        revision:{type:'string',description:'复检旧版时必须传入原有版本，缺版不通过'},
        near:{type:'integer',description:'原 UTF16 偏移，仅用于候选排序'},
        occurrence:{type:'integer',description:'明选第几次出现，从 1 开始'},
      },
      execute:(args,exec)=>citationRequest(action,args,exec?.signal,new Headers(ctx.connection.requestHeaders()),exec??{}),
      presentCall:()=>({card:'generic',title:'案卷引语核验',kind:'read'}),
    }))
  }

  apiRoute('/diagnostics/health', ['GET'], () => {
    const started = performance.now()
    try {
      durationDb.prepare('SELECT 1 FROM task_duration LIMIT 1').get()
      return json({ status: 'ok', elapsedMs: Math.round(performance.now() - started) })
    } catch {
      return json({ status: 'down', elapsedMs: Math.round(performance.now() - started), errorCode: 'workspace_db_unavailable' })
    }
  })

  apiRoute('/files', ['GET', 'HEAD'], async (request) => {
    const url = new URL(request.url)
    const found = readWorkspacePath(url.searchParams.get('caseId') ?? url.searchParams.get('case_id') ?? '')
    const start = resolveInside(found.root, url.searchParams.get('subpath') ?? '')
    if (!existsSync(start)) throw workspaceError(`子目录不存在: ${url.searchParams.get('subpath')}`, 404)
    const mode = url.searchParams.get('mode') === 'scan' ? 'scan' : 'list'
    const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 200, 1), LIMITS.files)
    const walkResult = await walk(found.root, start, { limit, depth: LIMITS.depth, mode })
    if (mode === 'scan') {
      if (walkResult.ok === false) {
        return json({
          ok: false,
          mode: 'scan',
          error: walkResult.error,
          path: walkResult.path,
          code: walkResult.code,
          retryable: true,
          message: '目录不可读，请重选或授权后重试',
          root: found.root,
          count: walkResult.entries.length,
          entries: walkResult.entries,
          errors: walkResult.errors,
        }, 403)
      }
      const entries = walkResult.entries
      return json({
        ok: true,
        mode: 'scan',
        root: found.root,
        count: entries.length,
        entries,
        candidates: entries.filter((e) => !e.is_dir && e.extractable),
        errors: walkResult.errors,
      })
    }
    return json({ ok: true, root: found.root, count: walkResult.length, entries: walkResult })
  })
  apiRoute('/file', ['GET', 'HEAD'], async (request) => {
    const url = new URL(request.url)
    const caseId = url.searchParams.get('caseId') ?? url.searchParams.get('case_id') ?? ''
    const found = readWorkspacePath(caseId)
    const target = resolveInside(found.root, url.searchParams.get('path') ?? '')
    if (!existsSync(target)) throw workspaceError(`文件不存在: ${url.searchParams.get('path')}`, 404)
    const relPath = relative(found.root, target).split(sep).join('/')
    const hasOffset = url.searchParams.has('offset')
    const rawMax = url.searchParams.has('maxBytes') ? Number(url.searchParams.get('maxBytes')) : null
    if (hasOffset || (rawMax !== null && rawMax < 1024)) {
      const seg = await readMaterialSegment(found.root, relPath, hasOffset ? Number(url.searchParams.get('offset')) : 0, rawMax ?? LIMITS.readBytes)
      return json({
        ...seg,
        ok: true,
        document_ref: materialsStore.documentRefFor(caseId, relPath, { coverage: seg.has_more ? 'partial' : 'full' }),
      })
    }
    const res = await readTextFile(found.root, target, url.searchParams.get('maxBytes'))
    return json({
      ok: true,
      ...res,
      offset: 0,
      next_offset: res.preview_bytes,
      has_more: res.truncated,
      document_ref: materialsStore.documentRefFor(caseId, relPath, { coverage: res.truncated ? 'partial' : 'full' }),
    })
  })
  apiRoute('/search', ['GET', 'HEAD'], async (request) => {
    const url = new URL(request.url)
    const found = readWorkspacePath(url.searchParams.get('caseId') ?? url.searchParams.get('case_id') ?? '')
    return json({ ok: true, ...await searchWorkspace(found.root, url.searchParams.get('q') ?? '', url.searchParams.get('limit')) })
  })

  // ── P12-W14（A0556/A0469/A0606/A0965）：多工作区身份/发现/失踪/切换/重定位/移除 ──
  apiRoute('/roots', ['GET', 'HEAD'], async (request) => {
    const url = new URL(request.url)
    const entries = readRootRegistry()
    const registered = entries.map(describeWorkspaceRoot)
    const active = registered.find((entry) => entry.active) ?? null
    const scanRoots = url.searchParams.getAll('scan').flatMap((value) => value.split(',')).map((value) => value.trim()).filter(Boolean)
    const discovery = scanRoots.length > 0
      ? discoverWorkspaceRoots({ roots: scanRoots, registered: entries })
      : { discovered: [], candidates: [], warnings: [], scannedRoots: 0 }
    return json({
      ok: true,
      activeWorkspaceId: active?.workspaceId ?? null,
      activeRoot: active?.root ?? null,
      registered,
      missing: registered.filter((entry) => entry.status !== 'available'),
      discovered: discovery.discovered.filter((entry) => !registered.some((row) => row.workspaceId === entry.workspaceId || row.root.toLowerCase() === entry.root.toLowerCase())),
      candidates: discovery.candidates,
      warnings: discovery.warnings,
      scannedRoots: discovery.scannedRoots,
    })
  })
  apiRoute('/roots/register', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    const raw = typeof body.root === 'string' ? body.root.trim() : ''
    if (raw === '' || !isAbsolute(raw)) throw workspaceRootError('workspace_root_invalid', '请选择本机绝对目录作为工作区根', 400)
    let root
    try { root = realpathSync(raw) } catch (error) {
      const code = error?.code || 'ENOENT'
      throw workspaceRootError(code === 'EACCES' || code === 'EPERM' ? 'workspace_root_unreadable' : 'workspace_root_missing', '所选工作区根不存在或不可访问（' + code + '）', code === 'EACCES' || code === 'EPERM' ? 403 : 400)
    }
    if (!statSync(root).isDirectory()) throw workspaceRootError('workspace_root_invalid', '所选路径不是目录', 400)
    let marker = null
    try { marker = JSON.parse(readFileSync(join(root, 'workspace.json'), 'utf8')) } catch { /* 无标记 */ }
    const entries = readRootRegistry()
    const existing = entries.find((entry) => entry.root.toLowerCase() === root.toLowerCase())
    if (existing) {
      let changed = false
      if (typeof body.label === 'string' && body.label !== '' && body.label !== existing.label) { existing.label = body.label; changed = true }
      if (Array.isArray(body.caseIds)) { existing.caseIds = body.caseIds.filter((id) => typeof id === 'string' && id !== ''); changed = true }
      if (changed) setRootRegistry(entries)
      return json({ ok: true, workspace: describeWorkspaceRoot(existing), reused: true })
    }
    const workspaceId = (typeof body.workspaceId === 'string' && body.workspaceId.trim())
      || (typeof marker?.workspaceId === 'string' && marker.workspaceId.trim())
      || ('ws-' + createHash('sha256').update(process.platform === 'win32' ? root.toLowerCase() : root).digest('hex').slice(0, 12))
    if (entries.some((entry) => entry.workspaceId === workspaceId)) throw workspaceRootError('workspace_id_conflict', 'workspaceId 已被其他根占用', 409)
    const entry = {
      workspaceId, root,
      label: typeof body.label === 'string' && body.label !== '' ? body.label : (typeof marker?.name === 'string' ? marker.name : basename(root)),
      active: body.active === true,
      ...(Array.isArray(body.caseIds) ? { caseIds: body.caseIds.filter((id) => typeof id === 'string' && id !== '') } : {}),
    }
    if (entry.active) for (const row of entries) row.active = false
    entries.push(entry)
    setRootRegistry(entries)
    return json({ ok: true, workspace: describeWorkspaceRoot(entry), reused: false })
  })
  apiRoute('/roots/switch', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    const workspaceId = typeof body.workspaceId === 'string' ? body.workspaceId.trim() : ''
    if (workspaceId === '') throw workspaceRootError('workspace_root_required', '缺少 workspaceId', 400)
    const entries = readRootRegistry()
    const target = entries.find((entry) => entry.workspaceId === workspaceId)
    if (!target) throw workspaceRootError('workspace_root_not_found', '找不到该工作区：' + workspaceId, 404)
    const health = workspaceRootStatus(target.root)
    if (health.status !== 'available') throw workspaceRootError(health.status === 'missing' ? 'workspace_root_missing' : 'workspace_root_unreadable', '工作区根当前' + (health.status === 'missing' ? '失踪' : '不可读') + '（' + health.code + '），不能切换到该根', 409)
    const previous = entries.find((entry) => entry.active === true && entry.workspaceId !== workspaceId) ?? null
    for (const entry of entries) entry.active = entry.workspaceId === workspaceId
    target.lastSeen = new Date().toISOString()
    setRootRegistry(entries)
    // 切根：停掉旧活动根的 watcher，旧根不再产生回调；线程/材料 ID 原样保留。
    let stoppedWatcher = false
    if (previous && previous.workspaceId !== workspaceId && folderWatcher.isWatching(previous.root)) {
      await folderWatcher.stop(previous.root)
      stoppedWatcher = true
    }
    return json({ ok: true, activeWorkspaceId: workspaceId, workspace: describeWorkspaceRoot(target), previousWorkspaceId: previous?.workspaceId ?? null, stoppedWatcher, preserved: { threads: true, materialIds: true } })
  })
  apiRoute('/roots/remove', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    const workspaceId = typeof body.workspaceId === 'string' ? body.workspaceId.trim() : ''
    if (workspaceId === '') throw workspaceRootError('workspace_root_required', '缺少 workspaceId', 400)
    const entries = readRootRegistry()
    const target = entries.find((entry) => entry.workspaceId === workspaceId)
    if (!target) throw workspaceRootError('workspace_root_not_found', '找不到该工作区：' + workspaceId, 404)
    if (target.active === true) throw workspaceRootError('workspace_root_active', '当前活动根不能移除；请先显式切换到其他根', 409)
    const remaining = entries.filter((entry) => entry.workspaceId !== workspaceId)
    setRootRegistry(remaining)
    if (folderWatcher.isWatching(target.root)) await folderWatcher.stop(target.root)
    return json({ ok: true, removed: workspaceId, filesDeleted: 0, message: '仅取消登记，不删除任何材料文件' })
  })
  apiRoute('/roots/relocate', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    const workspaceId = typeof body.workspaceId === 'string' ? body.workspaceId.trim() : ''
    const entries = readRootRegistry()
    const target = workspaceId === '' ? null : entries.find((entry) => entry.workspaceId === workspaceId)
    if (workspaceId !== '' && !target) throw workspaceRootError('workspace_root_not_found', '找不到该工作区：' + workspaceId, 404)
    const oldRoot = target?.root ?? (typeof body.oldRoot === 'string' ? body.oldRoot : '')
    if (oldRoot === '') throw workspaceRootError('workspace_root_required', '缺少 workspaceId 或原根路径', 400)
    if (body.confirm !== true) {
      try {
        const preview = relocatePreview({ oldRoot, newRoot: body.newRoot, refs: body.refs, dataDir: process.env.JUSCITE_DATA_DIR })
        return json({ ok: true, ...preview, preview: true })
      } catch (error) {
        throw workspaceRootError(error?.code || 'relocate_preview_failed', error?.message || '搬迁预览失败', Number(error?.status) || 400, error?.partial ? { partial: error.partial } : {})
      }
    }
    try {
      const result = relocateWorkspaceRoot({ dataDir: process.env.JUSCITE_DATA_DIR, workspaceId: workspaceId || undefined, oldRoot: target ? undefined : oldRoot, newRoot: body.newRoot, expectedRoot: body.expectedRoot, refs: body.refs })
      if (target && folderWatcher.isWatching(oldRoot)) {
        await folderWatcher.stop(oldRoot)
        try { await folderWatcher.start(result.newRoot, { caseId: target.workspaceId }) } catch { /* 重指已完成；watcher 重启失败在 partial 告知 */ }
      }
      return json(result)
    } catch (error) {
      throw workspaceRootError(error?.code || 'relocate_failed', error?.message || '搬迁重指失败', Number(error?.status) || 400, { ...(error?.partial ? { partial: error.partial } : {}), ...(error?.currentRoot ? { currentRoot: error.currentRoot } : {}) })
    }
  })

  // ── P12-W14（A0607）：资源硬删除资格/回收（六路只读引用检查，同事务同 revision）──
  const resourcePolicies = createResourcePolicies({ dataDir })
  ctx.effect(() => () => resourcePolicies.close())
  mountResourcePolicyRoutes({ apiRoute, json, policies: resourcePolicies })

  // ── P11-W51（A0576）：线程授权单选与忙碌锁（与 P14-A0550 共用单元，不叠第二
  // 全局 grantedRoots）。未绑定线程的默认授权沿用现案卷根语义（readWorkspacePath
  // 同源只读边界）；忙碌事实权威=运行核（busyCheck loopback GET /v1/threads/:id），
  // 页面值不作数；scope 落 dataDir/resource-scopes.json（原子写，重启恢复一致）。──
  const resourceScopes = createResourceScopes({ dataDir, defaultRoots: () => [] })
  mountResourceScopeRoutes({ apiRoute, json, scopes: resourceScopes })
  const parsing=new Map()
  ctx.effect(()=>()=>{for(const row of parsing.values())row.controller.abort()})
  async function parseOwner(request,caseId,requestId){
    if(!/^[A-Za-z0-9_-]{1,128}$/.test(caseId||'')||!/^[A-Za-z0-9_-]{8,100}$/.test(requestId||''))throw workspaceError('请选择案件与解析任务',400)
    const auth=await access.authorizeRequest(request)
    if(!auth.ok||!auth.authenticated&&(auth.enabled!==false||process.env.JUSCITE_TEAM_MODE==='1'))throw workspaceError('请先登录',403)
    return JSON.stringify([auth.principalId??'personal',caseId,requestId])
  }
  apiRoute('/extract/cancel',['POST'],async request=>{
    const {caseId,requestId}=await request.json()
    const row=parsing.get(await parseOwner(request,caseId,requestId))
    if(!row)throw workspaceError('没有可取消的本案解析任务',404)
    row.controller.abort()
    await row.finished
    return json({ok:true,requestId,status:'cancelled'})
  })
  apiRoute('/extract', ['GET', 'HEAD'], async (request) => {
    const url = new URL(request.url)
    if(url.searchParams.get('mode')==='structured'){
      const {caseId,requestId,materialId,operation}=Object.fromEntries(url.searchParams)
      const key=await parseOwner(request,caseId,requestId)
      if(parsing.has(key))throw workspaceError('任务编号正在使用',409)
      const controller=new AbortController()
      const signal=AbortSignal.any([controller.signal,request.signal])
      const {promise:finished,resolve:end}=Promise.withResolvers()
      parsing.set(key,{controller,finished})
      try{
        const check=async()=>{
          const result=await loopback('/v1/dsh/plugin-api/api/juscite-cases/evidence?caseId='+encodeURIComponent(caseId),{requestHeaders:request.headers,signal})
          const row=result.evidence?.find(r=>r.caseId===caseId&&r.id===materialId)
          if(!row?.fileName||basename(row.fileName)!==row.fileName)throw workspaceError('本案材料不可用',404)
          return row
        }
        const evidence=await check()
        const root=process.env.JUSCITE_EVIDENCE_ROOT||(process.env.JUSCITE_EVIDENCE_DB?
          join(dirname(process.env.JUSCITE_EVIDENCE_DB),'juscite.evidence.board'):join(dataDir,'modules','juscite.evidence.board'))
        const target=resolveInside(root,join('cases',caseId,'evidence',evidence.fileName))
        const before=await stat(target)
        if(!before.isFile()||before.size!==evidence.size||before.size>20*1024*1024)throw workspaceError('原件已变化或超过 20 MB',409)
        const result=await structuredPath(target,signal,operation)
        const current=await check(),after=await stat(target)
        signal.throwIfAborted()
        if(current.fileName!==evidence.fileName||current.sha256!==evidence.sha256||before.mtimeMs!==after.mtimeMs||before.size!==after.size)
          throw workspaceError('材料已变化，请重新读取',409)
        return json({ok:true,requestId,caseId,materialId,result})
      }catch(error){
        if(signal.aborted)return json({ok:false,code:'extract_cancelled',error:'本次解析已取消',requestId},409)
        return json({ok:false,code:error.code||'extract_failed',requestId,error:error.message},error.workspaceStatus||400)
      }finally{parsing.delete(key);end()}
    }
    const found = readWorkspacePath(url.searchParams.get('caseId') ?? url.searchParams.get('case_id') ?? '')
    const target = resolveInside(found.root, url.searchParams.get('path') ?? '')
    if (!existsSync(target)) throw workspaceError(`文件不存在: ${url.searchParams.get('path')}`, 404)
    const info = await stat(target)
    if (info.isDirectory()) throw workspaceError('目标是目录，不是文件', 400)
    const buffer = await readFile(target)
    const materialPath = relative(found.root, target).split(sep).join('/')
    const bufferRevision = revisionKey(buffer)
    await recordMaterialState(materialPath, bufferRevision, 'processing')
    let extracted
    try {
      extracted = await extractFileDetailed(buffer, target, {
        signal:request.signal,
        startPage:url.searchParams.has('startPage')?Number(url.searchParams.get('startPage')):undefined,
        endPage:url.searchParams.has('endPage')?Number(url.searchParams.get('endPage')):undefined,
        backend: url.searchParams.get('backend') ?? undefined,
        fetchExternal: (chosen, init) => {
          ctx.connection.assertOutbound(new URL(chosen).hostname)
          return fetch(chosen, { ...init, redirect: 'error' })
        },
      })
    } catch (error) {
      await recordMaterialState(materialPath, bufferRevision, 'failed', {
        error: error instanceof Error ? error.message : String(error),
      })
      throw workspaceError(error instanceof Error ? error.message : String(error), 400)
    }
    const status = extracted.needs_ocr === true ? 'needs_ocr' : extracted.quality.status === 'no_readable_text' ? 'failed'
      : extracted.truncated || extracted.total_chars_exact===false ? 'partial' : 'ready'
    await recordMaterialState(materialPath, extracted.revision, status, {
      extractorVersion: extracted.extractorVersion, quality:extracted.quality,
      ...(status === 'needs_ocr' ? { error: '存在无文本层且缺 OCR 引擎的页' } : {}),
    })
    const limit = Math.min(Math.max(Number(url.searchParams.get('maxChars')) || 120000, 1000), 400000)
    const truncated = extracted.truncated || extracted.text.length > limit
    return json({
      ok: true,
      path: materialPath,
      kind: extracted.kind,
      bytes: extracted.bytes,
      chars: extracted.text.length,
      pages: extracted.page_count ?? extracted.pages?.length ?? 0,
      quality:extracted.quality, total_chars:extracted.total_chars??extracted.text.length,
      total_chars_exact:extracted.total_chars_exact??true, covered_pages:extracted.covered_pages??[],
      ...(extracted.next_page && {next_page:extracted.next_page}),
      ...(truncated && {notice:extracted.notice??'[文本超出提取上限，已截断]'}),
      page_texts: extracted.pages ?? [],
      sheets: extracted.sheets ?? [],
      footnotes: extracted.footnotes ?? [],
      coverage: extracted.coverage ?? [],
      encoding: extracted.encoding ?? '',
      needs_ocr: extracted.needs_ocr === true,
      truncated,
      extractor_version: extracted.extractorVersion,
      revision: extracted.revision,
      ...(extracted.degraded ? { degraded: extracted.degraded } : {}),
      document_ref: materialsStore.documentRefFor(url.searchParams.get('caseId') ?? url.searchParams.get('case_id') ?? '', materialPath, {
        coverage: (truncated || extracted.needs_ocr === true || (extracted.coverage ?? []).some((c) => c.source === 'missing')) ? 'partial' : 'full',
        revision: extracted.revision,
      }),
      text: truncated ? extracted.text.slice(0, limit) : extracted.text,
    })
  })
  // A1320：解析后端与远程任务状态展示；远程未配置显示 unavailable，不冒可用
  apiRoute('/extract/backends', ['GET', 'HEAD', 'POST'], async (request) => {
    if (request.method === 'POST') {
      const body = (await request.json()) ?? {}
      const backend = String(body.backend ?? '')
      if (backend === 'local') {
        return json({ ok: true, backend: 'local', available: true, extractorVersion: DOC_WORKER_EXTRACTOR_VERSION })
      }
      const settings = config.parsing?.backends?.[backend]
      const serviceUrl = settings?.service_url ?? settings?.serviceUrl ?? ''
      if (!serviceUrl) {
        return json({ ok: true, backend, available: false, reason: 'unconfigured' }, 200)
      }
      return json({ ok: true, backend, available: true, serviceUrl, apiKey: settings.api_key || settings.apiKey ? 'keychain-reference' : undefined })
    }
    return json({ ok: true, ...describeBackends(config.parsing?.backends) })
  })
  apiRoute('/workspace/init', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    const found = readWorkspacePath(body.caseId ?? body.case_id)
    const created = await ensureWorkspaceDirs(found.root)
    const existing = WORKSPACE_SUBDIRS.filter((name) => !created.includes(name))
    return json({ ok: true, root: found.root, created, existing })
  })
  apiRoute('/redact-docx', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    const found = readWorkspacePath(body.caseId ?? body.case_id)
    const result = await redactCaseDocx(found, body.path, body.output)
    return json({ ok: true, ...result })
  })
  apiRoute('/autofill', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    const found = readWorkspacePath(body.caseId ?? body.case_id)
    const result = await caseAutofill(found, body.path, { overwrite: body.overwrite === true })
    return json({ ok: true, ...result })
  })
  apiRoute('/research', ['GET', 'HEAD'], async (request) => {
    const url = new URL(request.url)
    const cid = url.searchParams.get('caseId') ?? url.searchParams.get('case_id') ?? ''
    const logOp = url.searchParams.get('logOp') ?? url.searchParams.get('log_op') ?? ''
    const logPath = url.searchParams.get('logPath') ?? url.searchParams.get('log_path') ?? ''
    const record = await readResearch(cid)
    const proj = buildResearchProjection(cid, record)
    if (!proj.ok) {
      return json({ ok: false, code: proj.code, error: proj.error, projection: proj.projection }, 409)
    }
    if (logOp === 'read' && logPath) {
      const { root } = readWorkspacePath(cid)
      const log = await readLog(root, logPath)
      return json({ ok: log.ok, record, projection: proj.projection, log }, log.ok ? 200 : 500)
    }
    return json({ ok: true, record, projection: proj.projection })
  })
  apiRoute('/research/save', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    const caseId = body.caseId ?? body.case_id ?? ''
    if (str(caseId) === '') throw workspaceError('缺少案件 id', 400)
    const logOp = str(body.logOp ?? body.log_op)
    if (logOp) {
      const { root } = readWorkspacePath(caseId)
      if (logOp === 'create') {
        const created = await createResearchLog(root, caseId, body.taskId || body.task_id || 'task', body)
        const record = await saveResearch(caseId, { ...body, log_meta: created })
        return json({ ok: true, record, log: created })
      }
      if (logOp === 'append') {
        const appended = await appendLogSection(root, body.logPath || body.log_path, body)
        return json({ ok: appended.ok, record: await readResearch(caseId), log: appended }, appended.ok ? 200 : (appended.code === 'log_changed' ? 409 : 500))
      }
      if (logOp === 'reply') {
        const replied = await replyToAnnotation(root, body.logPath || body.log_path, body)
        return json({ ok: replied.ok, record: await readResearch(caseId), log: replied }, replied.ok ? 200 : (replied.code === 'log_changed' ? 409 : 400))
      }
      if (logOp === 'read') {
        const readRes = await readLog(root, body.logPath || body.log_path)
        return json({ ok: readRes.ok, record: await readResearch(caseId), log: readRes }, readRes.ok ? 200 : 500)
      }
    }
    return json({ ok: true, record: await saveResearch(caseId, body) })
  })
  // ── P05-W16 法规深研 HTTP 面（照做清单 5：5 条路由，经现 apiRoute 同款注册；
  // exact 路由与现有 /research GET 不冲突）──
  apiRoute('/research/runs',['GET'],()=>json({ok:true,runs:durable.list()}))
  apiRoute('/research/confirm-candidates',['POST'],async req=>json({ok:true,run:await durable.confirm(await req.json(),runHeaders(),req.signal)}))
  apiRoute('/research/artifact',['GET'],req=>{
    const q=new URL(req.url).searchParams
    return json({ok:true,artifact:durable.artifact(q.get('runId'),q.get('artifactId'))})
  })
  apiRoute('/research/events',['GET'],req=>{
    const q=new URL(req.url).searchParams
    return json({ok:true,...durable.events(q.get('runId'),Number(q.get('after')??0),Number(q.get('limit')??50))})
  })
  apiRoute('/translate',['GET','POST'],async req=>{
    const run=req.method==='GET'?durable.read(new URL(req.url).searchParams.get('jobId')):
      await durable.start({...await req.json(),mode:'translate'},runHeaders(),req.signal)
    if(run.mode!=='translate')throw workspaceError('未找到译稿',404)
    return json({ok:true,jobId:run.id,run})
  })
  apiRoute('/translate/save',['POST'],async req=>json({ok:true,run:await durable.save(await req.json(),runHeaders(),req.signal)}))
  apiRoute('/research/run', ['GET', 'HEAD', 'POST'], async (request) => {
    // exact 路由唯一：GET 读状态 / POST 发起（含 resumeRunId 恢复分支）同 path 分方法。
    if (request.method === 'GET' || request.method === 'HEAD') {
      const url = new URL(request.url)
      const run=researchService.getResearchRun(url.searchParams.get('id') ?? '')
      if(run.manifest||run.mode==='material-question'){
        const owner=await loopback('/v1/dsh/plugin-api/api/juscite-cases/workbench/case?id='+encodeURIComponent(run.caseId),
          {requestHeaders:new Headers(ctx.connection.requestHeaders?.()??request.headers),signal:request.signal})
        if(owner.case?.id!==run.caseId)throw workspaceError('document_scope_denied',403)
      }
      return json({ok:true,run})
    }
    const body = (await request.json()) ?? {}
    if(body.mode==='material-question'||body.use_llm===false||body.offline===true)return json({ok:true,run:await researchService.startMaterialQuestion(body,new Headers(ctx.connection.requestHeaders?.()??request.headers),request.signal)})
    if(body.mode==='multi-expert')return json({ok:true,run:await researchService.startLawReview({...body,requestHeaders:request.headers})})
    // 断流/重启恢复：同 runId 同 rrId 同原始问题续做（不重复已完成查询）。
    if (str(body.resumeRunId ?? body.resume_run_id) !== '') {
      const run = await researchService.resumeResearchRun(body.resumeRunId ?? body.resume_run_id,body,runHeaders(),request.signal)
      return json({ ok: true, run })
    }
    if(body.mode==='single'||typeof body.query==='string'){
      if(body.manifest||body.requiredSkillIds?.length)throw workspaceError('分阶段研究请移除未确认的方法清单',400)
      const run=await durable.start({...body,mode:body.mode==='strict'?'strict':'single'},runHeaders(),request.signal)
      return json({ok:true,run,runId:run.id})
    }
    const run = await researchService.startResearchRun({
      documentIds:body.documentIds,materialThreadId:body.materialThreadId,
      requiredSkillIds:body.requiredSkillIds, manifest:body.manifest, signal:request.signal,
      requestHeaders:new Headers(ctx.connection.requestHeaders?.()??request.headers),
      caseId: body.caseId ?? body.case_id ?? '',
      request: str(body.request),
      mode: body.mode,
      scope: body.scope,
      fallbackModelId: body.fallbackModelId ?? body.fallback_model_id,
    })
    return json(run.ok===false ? run : { ok: true, run })
  })
  apiRoute('/research/stop', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json({ ok: true, ...(researchService.stopResearchRun(body.runId ?? body.run_id)) })
  })
  apiRoute('/research/event', ['GET', 'HEAD'], async (request) => {
    const url = new URL(request.url)
    const page = researchService.listResearchEvents(url.searchParams.get('runId') ?? url.searchParams.get('run_id') ?? '', {
      offset: Number(url.searchParams.get('offset')) || 0,
      ...(url.searchParams.get('limit') ? { limit: Number(url.searchParams.get('limit')) } : {}),
    })
    return json({ ok: true, ...page })
  })
  apiRoute('/research/note/update', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    const result = await researchService.appendNoteRevision(
      body.runId ?? body.run_id,
      { section: body.section, content: body.content },
      body.expectedRevision ?? body.expected_revision,
    )
    if (result?.code === 'record_changed') return json({ ok: false, code: 'record_changed', revision: result.revision }, 409)
    return json({ ok: true, ...result })
  })
  // ── P07-W13（A0898）：草稿线索显式开关与索引路由（默认值恒为 disabled；
  // 开关状态与线索索引复用现 ResearchRecordStore 主档根；不建第二记忆库）。──
  apiRoute('/research/memory-clues', ['GET', 'HEAD', 'POST'], async (request) => {
    if (request.method === 'GET' || request.method === 'HEAD') {
      const q = new URL(request.url).searchParams
      const caseId = str(q.get('caseId') ?? q.get('case_id') ?? '')
      if (!caseId) throw workspaceError('缺少案件 id', 400)
      return json({ ok: true, switch: researchService.memoryClueSwitchState(caseId, str(q.get('conversationId') ?? q.get('conversation_id') ?? '')) })
    }
    const body = (await request.json()) ?? {}
    const caseId = str(body.caseId ?? body.case_id ?? '')
    if (!caseId) throw workspaceError('缺少案件 id', 400)
    if (Array.isArray(body.clues)) researchService.saveMemoryClues(caseId, body.clues)
    const conversationId = str(body.conversationId ?? body.conversation_id ?? '')
    const switchState = body.enabled !== undefined
      ? researchService.setMemoryClueSwitch({ caseId, conversationId, enabled: body.enabled === true })
      : researchService.memoryClueSwitchState(caseId, conversationId)
    return json({ ok: true, switch: switchState,
      ...(Array.isArray(body.clues) ? { cluesStored: researchService.listMemoryClues(caseId).clues.length } : {}) })
  })
  // ── P07-W13（K0020）：任务历史（同 taskId 恢复所选问题/原件版本；不建第二会话库）──
  apiRoute('/research/tasks', ['GET', 'HEAD'], async (request) => {
    const q = new URL(request.url).searchParams
    const taskId = str(q.get('taskId') ?? q.get('id') ?? '')
    if (taskId) return json({ ok: true, task: researchService.getTaskHistory(taskId) })
    return json({ ok: true, tasks: researchService.listTaskHistory({ caseId: str(q.get('caseId') ?? q.get('case_id') ?? '') }) })
  })
  // ── P02-W16 A0906：同 P 公开 /improve-prompt 叶子（chat/legalTool/docs 起草页
  // 三处复用本端点；docs 起草页按钮接线归 docs 代理包）。取消走同一叶子的
  // cancelRequestId 分支（requestId 取消登记在 research.js 模块内）。──
  apiRoute('/improve-prompt', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    if (str(body.cancelRequestId ?? body.cancel_request_id) !== '') {
      return json({ ok: true, ...researchJobs.requestImprove(body.cancelRequestId ?? body.cancel_request_id) })
    }
    const result = await researchJobs.improvePrompt(str(body.surface), str(body.prompt), {
      requestId: typeof body.requestId === 'string' ? body.requestId : undefined,
    })
    return json({ ok: true, ...result })
  })
  // ── P13-W07 研究作业管线（质量闸/阶段 trace/断点续跑/@角色委托/案件级任务收口）──
  // 复用现 researchService 已挂载的 Pi HTTP 回合、docs/cases/skills 面与 W01 sessions
  // task_links；新增路由均为 /research/* 追加叶，不改 P05-W16/P13-W60 既有路由。
  const researchWorkflow = mountResearchExtensions(ctx, {
    dataDir, sessions, defineTool, apiRoute, json, loopback,
    requestHeaders: () => ctx.connection.requestHeaders?.() ?? {},
  })
  ctx.effect(() => () => researchWorkflow.dispose())
  // ── P01-W03 材料批处理作业叶子（A0810/C005；具名错误带 material-jobs 的 status）──
  const materialRoute = (fn) => async (...args) => {
    try {
      return await fn(...args)
    } catch (error) {
      if (error instanceof Error && typeof error.status === 'number' && !error.workspaceStatus) error.workspaceStatus = error.status
      throw error
    }
  }
  const pageJobs = mountMaterialJobExtensions({ctx,dataDir,materialJobs,apiRoute,json,loopback,readWorkspacePath,resolveInside})
  mountParseSettingsRoutes(pageJobs)
  const authorizeUpload=target=>{
    if(process.env.JUSCITE_TEAM_MODE==='1')throw workspaceError('upload_forbidden',403)
    if(target==='intake')return 'intake'
    if(typeof target==='string'&&target.startsWith('registry:')){
      const location=readRegistryWorkspace(target.slice(9)).root
      accessSync(location,constants.W_OK)
      return location
    }
    if(typeof target!=='string'||!target||readCaseRow(target).deleted_at)throw workspaceError('upload_forbidden',403)
    const location=realpathSync(readWorkspacePath(target).root)
    accessSync(location,constants.W_OK)
    return location
  }
  const localSource=(meta,path)=>{
    if(meta.target==='intake'||typeof path!=='string'||!path||path.includes('\0'))throw workspaceError('local_path_unavailable',403)
    const root=authorizeUpload(meta.target),source=resolveInside(root,path),stat=statSync(source)
    if(!stat.isFile()||stat.size!==meta.totalSize||basename(source)!==meta.fileName||Math.trunc(stat.mtimeMs)!==meta.mtime)throw workspaceError('local_path_unavailable',403)
    return source
  }
  mountCertificateOcr(ctx,{apiRoute,json,ocr,loopback})
  const batches=createMaterialJobs({dataDir,authorize:authorizeUpload,localSource,settings:pageJobs.service.settings,
    authorizePdf:request=>materialVideo.ocrMedia.owner(request),
    authorizeRegistry:(target,request)=>checkConversionTarget(target,request),
    queuePdf:(request,caseId,name)=>ocr.start(request,{caseId,paths:[name],ocr:{engine:'local',priority:'background'}})})
  const checkConversionTarget=mountConversion(ctx,{apiRoute,json,defineTool,access,batches,materials,loopback,dataDir,authorizeUpload})
  const uploads=createUploadJobs({dataDir,materials:batches,authorize:authorizeUpload,localSource})
  ctx.effect(()=>async()=>{await uploads.close();await batches.close()})
  for(const [path,handle]of Object.entries({
    '/uploads/start':uploads.createUploadSession,'/uploads/part':uploads.storeChunk,'/uploads/status':uploads.uploadStatus,
    '/uploads/complete':uploads.completeUpload,'/uploads/retry':uploads.retryFailedUpload,'/uploads/cancel':uploads.cancelUpload,
    '/uploads/local':uploads.local,'/materials/jobs/retry':batches.retryMaterialItem,'/materials/jobs/cancel':batches.cancel,
    '/materials/jobs/pdf-decrypt':batches.decrypt,
    '/materials/jobs/watermark':batches.watermark,'/materials/jobs/original':batches.download,'/materials/jobs/list':(input,actor)=>({items:batches.list(input,actor),target:batches.uploadTarget(input.batchId,actor)})
  }))apiRoute(path,['POST'],async request=>{
    try{
      authorizeUpload('intake')
      const cookie=new Headers(ctx.connection.requestHeaders?.()??{}).get('cookie')||request.headers.get('cookie')
      const actor=cookie?createHash('sha256').update(cookie).digest('hex'):'local_single_user'
      const input=await request.json()
      if(path.startsWith('/uploads/'))await checkConversionTarget(input.target,request)
      else if(input.batchId&&!path.endsWith('/pdf-decrypt'))await checkConversionTarget(batches.uploadTarget(input.batchId,actor),request)
      return json({ok:true,...await (handle===batches.decrypt?handle(input,actor,request):handle(input,actor))})
    }catch(error){
      const code=/^(?:upload|material|part|intake)_[a-z_]+$/.test(error.code)?error.code:
        error.workspaceStatus?'upload_forbidden':'upload_storage_failed'
      return json({ok:false,error:code,code},error.status||error.workspaceStatus||400)
    }
  })
  apiRoute('/intake/probe',['POST'],materialRoute(async request=>json({ok:true,...await ocr.probe(request,await request.json())})))
  apiRoute('/materials/ocr/engines',['GET','POST'],materialRoute(async request=>
    json({ok:true,...await (request.method==='POST'?ocr.configure(request):ocr.engines(request))})))
  apiRoute('/materials/jobs', ['GET', 'HEAD', 'POST'], materialRoute(async (request) => {
    if (request.method === 'POST') {
      const body = (await request.json()) ?? {}
      if(body.ocr)return json({ok:true,job:await ocr.start(request,body)})
      const caseId=body.caseId??body.case_id
      let directoryScope
      if(body.directories!==undefined||body.storage==='registry'){
        const selection=body.directories??body.paths
        if(!Array.isArray(selection)||!selection.length||body.directories!==undefined&&body.paths!==undefined)throw workspaceError('请选择明确的案卷目录或案内文件',400)
        const requestHeaders=request.headers,signal=request.signal
        const owner=await loopback('/v1/dsh/plugin-api/api/juscite-cases/workbench/case?'+new URLSearchParams({id:caseId}),{requestHeaders,signal})
        if(owner.case?.id!==caseId)throw workspaceError('案件归属不符',403)
        const access=await loopback('/v1/dsh/plugin-api/api/juscite-cases/access/check',{method:'POST',requestHeaders,signal,
          body:{caseId,resourceId:caseId,resourceType:'case',action:'edit'}})
        if(!access.allowed||access.caseId!==caseId)throw workspaceError('无本案材料处理权限',403)
        const registry=body.storage==='registry'
        const {root}=registry?(await import('./browser/registry.js')).readRegistryWorkspace(caseId):readWorkspacePath(caseId)
        for(const path of selection){
          if(typeof path!=='string'||!isAbsolute(path)||resolveInside(root,path)!==resolve(path))throw workspaceError('请选择本案内真实路径',400)
        }
        directoryScope={root,registry}
      }
      const result = await materialJobs.submit({ caseId, paths: body.paths, directories:body.directories,directoryScope,
        configVersion: body.configVersion ?? (process.env.JUSCITE_LAYOUT_HOME ? 'ppstructure-v3.6.0' : undefined) })
      return json({ ok: true, reused: result.reused === true, job: result.job })
    }
    const url = new URL(request.url)
    const caseId=url.searchParams.get('caseId')??undefined
    const ocrJobs=await ocr.list(request,caseId)
    return json({ ok: true, ...materialJobs.list(caseId), ocrJobs })
  }))
  apiRoute('/materials/job', ['GET', 'HEAD'], materialRoute(async (request) => {
    const id = new URL(request.url).searchParams.get('id')
    if (!id) throw workspaceError('缺少作业 id', 400)
    if(id.startsWith('ocr-'))return json({ok:true,job:await ocr.get(request,new URL(request.url).searchParams.get('caseId'),id)})
    return json({ ok: true, ...materialJobs.status(id) })
  }))
  apiRoute('/materials/source-page', ['POST'], materialRoute(async (request) => {
    const body = (await request.json()) ?? {}
    if (typeof body.caseId !== 'string' || !body.caseId) throw workspaceError('缺少案件 id', 400)
    const owner = await loopback('/v1/dsh/plugin-api/api/juscite-cases/workbench/case?' +
      new URLSearchParams({ id: body.caseId }), { requestHeaders: request.headers, signal: request.signal })
    if (owner.case?.id !== body.caseId) throw workspaceError('案件归属不符', 403)
    request.signal.throwIfAborted()
    let original
    if (body.citationAction) {
      if (!['list','refresh','parse','publish','check','pin','resolve','forget'].includes(body.citationAction) || body.action || body.layoutJob)
        throw workspaceError('引用操作无效',400)
      const grant = await loopback('/v1/dsh/plugin-api/api/juscite-cases/access/check', {
        method:'POST', requestHeaders: request.headers, signal:request.signal,
        body:{caseId:body.caseId, resourceType:'case', resourceId:body.caseId,
          action:['forget','refresh','parse'].includes(body.citationAction)?'edit':'view'}
      })
      if (!grant.allowed || grant.caseId !== body.caseId) throw workspaceError('材料引用不可用',403)
    }
    const found=body.citationAction ? (await import('./browser/registry.js')).readRegistryWorkspace(body.caseId) : readWorkspacePath(owner.case.id)
    if(body.citationAction==='refresh'){
      const {scan}=await materialJobs.refresh({caseId:found.caseId},found)
      return json({ok:true,scan,items:materialJobs.citationFiles(found.caseId,found.root)})
    }
    if(body.citationAction==='parse'){
      const item=materialJobs.citationFiles(found.caseId,found.root).find(i=>i.document===body.document&&i.revision===body.revision)
      if(!item) throw workspaceError('材料已变更',409)
      const path=resolveInside(found.root,item.path)
      const {job}=await materialJobs.submit({caseId:found.caseId,paths:[path]})
      return json({ok:true,jobId:job.id,status:job.status})
    }
    if(body.citationAction==='list')return json({ok:true,items:materialJobs.publishedMaterials(found.caseId,found.root)})
    const value = materialJobs.readSourcePage({ ...body, caseId: found.caseId }, (root, path) => {
      if (realpathSync(root) !== realpathSync(found.root)) throw workspaceError('材料登记目录与案卷目录不一致', 409)
      original = resolveInside(found.root, path)
      return original
    }, request.signal)
    request.signal.throwIfAborted()
    if (body.action === 'recognize-layout') {
      if (!layoutInstalled()) throw workspaceError('请先安装独立的本机版面识别环境', 503)
      const submission = await materialJobs.submit({ caseId: found.caseId, paths: [original], configVersion: 'ppstructure-v3.6.0' })
      return json({ok:true, ...submission})
    }
    return json({ ok: true, ...value })
  }))
  apiRoute('/materials/retry', ['POST'], materialRoute(async (request) => {
    const body = (await request.json()) ?? {}
    if(body.id?.startsWith('ocr-'))return json({ok:true,job:await ocr.start(request,body,true)})
    const result = await materialJobs.retry(body)
    return json({ ok: true, reused: result.reused === true, job: result.job })
  }))
  apiRoute('/materials/cancel', ['POST'], materialRoute(async (request) => {
    const body = (await request.json()) ?? {}
    const caseId = body.caseId ?? body.case_id
    if(body.id?.startsWith('ocr-'))return json({ok:true,job:await ocr.cancel(request,body)})
    const result = caseId ? await materialJobs.caseCancel(String(caseId)) : await materialJobs.cancel(body.id)
    return json({ ok: true, ...result })
  }))
  apiRoute('/materials/refresh', ['POST'], materialRoute(async (request) => {
    const body = (await request.json()) ?? {}
    return json({ ok: true, ...await materialJobs.refresh(body) })
  }))
  apiRoute('/materials/classify', ['POST'], materialRoute(async (request) => {
    const body = (await request.json()) ?? {}
    return json({ ok: true, ...materialJobs.classify(body) })
  }))
  apiRoute('/materials/relink', ['POST'], materialRoute(async (request) => {
    const body = (await request.json()) ?? {}
    return json({ ok: true, ...await materialJobs.relink(body) })
  }))
  apiRoute('/materials/duration', ['GET', 'HEAD'], async (request) => {
    const url = new URL(request.url)
    const kind = url.searchParams.get('kind') ?? 'material-parse'
    const summary = materialJobs.durationSummary(kind, Number(url.searchParams.get('limit')) || 50)
    return json({ ok: true, kind, ...summary, note: '本机近 N 次有效样本均值；取消/空文/缓存不计入，无样本不显示 0 秒。' })
  })
  // ── P11-W05（A0412）人工验证码通道：图像/答案只在本进程内存，任务绑定当前用户 ──
  const captchaActor = (request) => {
    const cookie = request.headers.get('cookie') || new Headers(ctx.connection.requestHeaders?.() ?? {}).get('cookie')
    return cookie ? createHash('sha256').update(cookie).digest('hex') : 'local_single_user'
  }
  const captchaRoute = (fn) => async (request) => {
    try { return await fn(request) } catch (error) {
      if (error instanceof Error && typeof error.status === 'number' && !error.workspaceStatus) error.workspaceStatus = error.status
      throw error
    }
  }
  apiRoute('/material-jobs/captcha', ['GET', 'HEAD'], captchaRoute(async (request) => {
    const url = new URL(request.url)
    return json({ ok: true, task: materialJobs.captcha.get({ id: url.searchParams.get('id') ?? '', owner: captchaActor(request) }) })
  }))
  apiRoute('/material-jobs/captcha/start', ['POST'], captchaRoute(async (request) => {
    const body = (await request.json()) ?? {}
    const caseId = body.caseId ?? body.case_id
    if (typeof caseId !== 'string' || !caseId) throw Object.assign(workspaceError('缺少案件 id', 400), { code: 'captcha_case_required' })
    const owner = await loopback('/v1/dsh/plugin-api/api/juscite-cases/workbench/case?' + new URLSearchParams({ id: caseId }),
      { requestHeaders: request.headers, signal: request.signal })
    if (owner.case?.id !== caseId) throw Object.assign(workspaceError('案件归属不符', 403), { code: 'captcha_case_denied' })
    const grant = await loopback('/v1/dsh/plugin-api/api/juscite-cases/access/check', {
      method: 'POST', requestHeaders: request.headers, signal: request.signal,
      body: { caseId, resourceId: caseId, resourceType: 'case', action: 'view' },
    })
    if (!grant.allowed || grant.caseId !== caseId) throw Object.assign(workspaceError('无本案权限', 403), { code: 'captcha_case_denied' })
    const task = materialJobs.captcha.start({
      caseId, owner: captchaActor(request), imageBase64: body.imageBase64,
      timeoutMs: body.timeoutMs ?? body.timeout_ms, title: body.title,
    })
    return json({ ok: true, task })
  }))
  apiRoute('/material-jobs/captcha/answer', ['POST'], captchaRoute(async (request) => {
    const body = (await request.json()) ?? {}
    const task = materialJobs.captcha.answer({ id: body.id, owner: captchaActor(request), answer: body.answer })
    return json({ ok: true, task })
  }))
  apiRoute('/material-jobs/captcha/cancel', ['POST'], captchaRoute(async (request) => {
    const body = (await request.json()) ?? {}
    const task = materialJobs.captcha.cancel({ id: body.id, owner: captchaActor(request) })
    return json({ ok: true, task })
  }))
  apiRoute('/material-jobs/captcha/auto', ['POST'], captchaRoute(async (request) => {
    const body = (await request.json()) ?? {}
    const result = await materialJobs.captcha.autoTry({ id: body.id, owner: captchaActor(request) })
    return json({ ok: true, ...result })
  }))
  // ── P05-W59（A0419）：法院文书爬取入库任务行 + 独立签收/验证码续跑（材料任务页区块）。
  //    Python 同步叶子由现 Office runner（officeRuntime().python）启动，stdin/stdout JSON；
  //    子进程隐藏窗口，继承现环境代理配置（不私建第二代理配置）；全程仅合成夹具独测。──
  const courtLeafPath = fileURLToPath(new URL('./upstream/workspace-oa-ref/court_document/cli.py', import.meta.url))
  const courtChildEnvAllow = new Set(['SYSTEMROOT', 'WINDIR', 'PATH', 'PATHEXT', 'COMSPEC', 'HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'NO_PROXY', 'no_proxy'])
  const courtRunLeaf = (request, { signal } = {}) => new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(Object.assign(new Error('任务已取消'), { code: 'COURT_CANCELLED' })); return }
    const runtimeOffice = officeRuntime()
    const tmp = join(dataDir, 'workspace-data', 'material-jobs', 'court', 'tmp')
    mkdirSync(tmp, { recursive: true })
    const env = {
      ...Object.fromEntries(Object.entries(process.env).filter(([key]) => courtChildEnvAllow.has(key))),
      PYTHONDONTWRITEBYTECODE: '1', PYTHONIOENCODING: 'utf-8', TEMP: tmp, TMP: tmp,
    }
    const child = spawn(runtimeOffice.python, ['-I', '-B', '-X', 'utf8', courtLeafPath], {
      stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, env, cwd: dirname(courtLeafPath),
    })
    let stdout = '', settled = false
    const failLeaf = (code, message) => { if (!settled) { settled = true; reject(Object.assign(new Error(message), { code })) } }
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      stdout += chunk
      if (stdout.length > 8 * 1024 * 1024) { try { child.kill() } catch { /* 已退出 */ } failLeaf('COURT_LEAF_OUTPUT_TOO_LARGE', '法院文书同步叶子输出过大') }
    })
    child.on('error', (error) => failLeaf('COURT_LEAF_FAILED', error.message || '法院文书同步叶子启动失败'))
    child.on('close', () => {
      if (settled) return
      try {
        const value = JSON.parse(stdout || '{}')
        if (!value || typeof value !== 'object' || typeof value.ok !== 'boolean') return failLeaf('COURT_LEAF_INVALID', '法院文书同步叶子返回格式错误')
        settled = true
        resolve(value)
      } catch { failLeaf('COURT_LEAF_INVALID', '法院文书同步叶子输出异常') }
    })
    const onAbort = () => { try { child.kill() } catch { /* 已退出 */ } }
    signal?.addEventListener('abort', onAbort, { once: true })
    child.on('close', () => signal?.removeEventListener('abort', onAbort))
    child.stdin.on('error', () => { /* 子进程早退时忽略 EPIPE */ })
    child.stdin.end(JSON.stringify(request))
  })
  const courtDocuments = createCourtDocumentService({ dataDir, runLeaf: courtRunLeaf })
  ctx.effect(() => () => courtDocuments.close())
  const courtActor = (request) => {
    const cookie = request.headers.get('cookie') || new Headers(ctx.connection.requestHeaders?.() ?? {}).get('cookie')
    return cookie ? createHash('sha256').update(cookie).digest('hex') : 'local_single_user'
  }
  const courtRoute = (handler) => async (request) => {
    try { return await handler(request) } catch (error) {
      const status = Number(error?.status || error?.workspaceStatus) || 400
      // 运行时 router 会把 400 的非闭集 code 投影成 invalid_request；具名校验错误用 422 保 code（同 P01 约定）
      const finalStatus = status === 400 && error?.code ? 422 : status
      return json({ ok: false, error: error instanceof Error ? error.message : String(error), ...(error?.code ? { code: error.code } : {}) }, finalStatus)
    }
  }
  const verifyCourtCase = async (caseId, request) => {
    if (typeof caseId !== 'string' || !caseId) return
    const owner = await loopback('/v1/dsh/plugin-api/api/juscite-cases/workbench/case?' + new URLSearchParams({ id: caseId }),
      { requestHeaders: request.headers, signal: request.signal })
    if (owner.case?.id !== caseId) throw Object.assign(new Error('案件归属不符'), { code: 'court_case_denied', status: 403 })
    const grant = await loopback('/v1/dsh/plugin-api/api/juscite-cases/access/check', {
      method: 'POST', requestHeaders: request.headers, signal: request.signal,
      body: { caseId, resourceId: caseId, resourceType: 'case', action: 'edit' },
    })
    if (!grant.allowed || grant.caseId !== caseId) throw Object.assign(new Error('无本案文书任务权限'), { code: 'court_case_denied', status: 403 })
  }
  apiRoute('/court-document/jobs', ['GET', 'HEAD'], courtRoute(async () => json({ ok: true, ...courtDocuments.list() })))
  apiRoute('/court-document/status', ['GET', 'HEAD'], courtRoute(async (request) => json({ ok: true, ...courtDocuments.status(new URL(request.url).searchParams.get('id') || '') })))
  apiRoute('/court-document/start', ['POST'], courtRoute(async (request) => {
    const body = (await request.json()) ?? {}
    await verifyCourtCase(body.caseId, request)
    return json({ ok: true, ...await courtDocuments.runCourtDownload(body, courtActor(request)) })
  }))
  apiRoute('/court-document/resume', ['POST'], courtRoute(async (request) => {
    const body = (await request.json()) ?? {}
    const current = courtDocuments.status(String(body.id || '')).job
    await verifyCourtCase(current.caseId, request)
    return json({ ok: true, ...await courtDocuments.resumeCourtDownload(String(body.id || ''), { ...body, actor: courtActor(request) }) })
  }))
  apiRoute('/court-document/receipt', ['POST'], courtRoute(async (request) => {
    const body = (await request.json()) ?? {}
    const current = courtDocuments.status(String(body.id || '')).job
    await verifyCourtCase(current.caseId, request)
    return json({ ok: true, ...await courtDocuments.confirmReceipt(String(body.id || ''), { userConfirmed: body.userConfirmed === true, acknowledgeUnknown: body.acknowledgeUnknown === true, actor: courtActor(request) }) })
  }))
  apiRoute('/court-document/cancel', ['POST'], courtRoute(async (request) => {
    const body = (await request.json()) ?? {}
    return json({ ok: true, ...courtDocuments.cancel(String(body.id || '')) })
  }))
  // ── P01-W04 OCR 块索引与卷宗页图阅读器：块四面查询/页 PNG/缩略图/密码汇总解锁/
  //    续读检查点/扫描页视觉转录（A0968/A0957/A0227/A0285/A0654/A0602/G038/A0268）。
  //    服务纯函数在 material-index.js / resources.js / material-jobs.js；本段只做挂载。──
  const materialP01Error = (code, message, status = 400) => Object.assign(new Error(message), { code, status })
  const materialP01Route = (handler) => async (request) => {
    try {
      return await handler(request)
    } catch (error) {
      if (error?.workspaceStatus && !error.status) error.status = error.workspaceStatus
      let status = Number(error?.status) || 400
      if (error?.code === 'render_page_unavailable' && status === 422) status = 503
      // 运行时 router 会把 400 的非闭集 code 投影成 invalid_request；具名校验错误用 422 保 code。
      if (status === 400) status = 422
      return json({
        ok: false,
        code: error?.code || 'material_request_failed',
        error: error instanceof Error ? error.message : String(error),
        ...(error?.revision ? { revision: error.revision } : {}),
        ...(error?.page_count ? { page_count: error.page_count } : {}),
        ...(error?.previewable === false ? { previewable: false } : {}),
        ...(error?.needsPassword ? { needsPassword: true } : {}),
      }, status)
    }
  }
  const materialP01Root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
  const resolveP01FitzSite = () => {
    const candidates = []
    if (process.env.JUSCITE_PY311_SITE) candidates.push(process.env.JUSCITE_PY311_SITE)
    if (process.env.JUSCITE_FITZ_SITE) candidates.push(process.env.JUSCITE_FITZ_SITE)
    const roots = [materialP01Root]
    if (process.env.JUSCITE_BUILD_REPO) roots.push(resolve(process.env.JUSCITE_BUILD_REPO))
    for (const root of roots) {
      candidates.push(
        resolve(root, '..', '..', '竞品情报工作区', '流程', '代码精读-20261206', '施工方案-逐条归位', '补读源码', '混合水印现成方案', 'py311-site'),
        join(root, 'packaging', 'out', 'app-dir', 'resources', 'watermark', 'py311-site'),
        join(root, 'packaging', 'assets-src', 'watermark', 'py311-site'),
      )
    }
    for (const candidate of candidates) {
      if (!candidate || !existsSync(candidate)) continue
      if (existsSync(join(candidate, 'fitz')) || existsSync(join(candidate, 'pymupdf'))) return candidate
    }
    return null
  }
  const materialP01Dir = join(dataDir, 'workspace-data', 'materials')
  mkdirSync(materialP01Dir, { recursive: true })
  const materialIndexDb = new DatabaseSync(join(materialP01Dir, 'index.db'))
  materialIndexDb.exec('PRAGMA busy_timeout=3000')
  const materialIndex = createMaterialIndex(materialIndexDb)
  ctx.effect(() => () => { try { materialIndexDb.close() } catch { /* 可重复释放 */ } })
  const workspaceResources = createWorkspaceResources({ dataDir })
  ctx.effect(() => () => workspaceResources.close())
  const pageRenderer = createMaterialPageRenderer({
    dataDir,
    async render({ page, dpi, width, outputPath, signal, source }) {
      if (!source?.path) throw materialP01Error('material_page_invalid', '缺少原件路径', 400)
      const fitzSite = resolveP01FitzSite()
      const result = await runOcrWorker({
        mode: 'render_page', source: source.path, outPath: outputPath,
        page, dpi, ...(width ? { width } : {}), ...(fitzSite ? { fitzSite } : {}),
      }, { signal })
      return { width: result.width, height: result.height, rotated: result.rotated ?? null }
    },
  })
  const materialP01Batches = (caseId, batchId) => {
    const root = join(dataDir, 'material-jobs')
    const rows = []
    if (!existsSync(root)) return rows
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || !/^[a-f0-9-]{36}$/.test(entry.name)) continue
      if (batchId && entry.name !== batchId) continue
      const manifestPath = join(root, entry.name, 'manifest.json')
      if (!existsSync(manifestPath)) continue
      let batch
      try { batch = JSON.parse(readFileSync(manifestPath, 'utf8')) } catch { continue }
      if (batch.batchId !== entry.name) continue
      if (batch.target !== caseId && batch.target !== 'registry:' + caseId) continue
      for (const item of batch.items ?? []) {
        let filePath = join(root, entry.name, item.itemId + '.bin')
        if (!existsSync(filePath) && batch.location && item.fileName) {
          const candidate = join(batch.location, item.fileName)
          if (existsSync(candidate)) filePath = candidate
        }
        rows.push({ batch, item, path: filePath })
      }
    }
    return rows
  }
  const materialP01Resolve = (input = {}) => {
    const caseId = input.caseId
    if (typeof caseId !== 'string' || !caseId) throw materialP01Error('material_case_required', '缺少案件 id', 400)
    const caseInfo = readWorkspacePath(caseId)
    const wanted = input.materialId || input.fid || input.materialFid || input.itemId || input.resourceId
    const revisionParam = typeof input.revision === 'string' && input.revision ? input.revision : null
    if (input.path || input.relativePath) {
      const rel = input.path || input.relativePath
      const file = resolveInside(caseInfo.root, rel)
      if (!existsSync(file)) throw materialP01Error('material_not_found', '找不到案卷材料文件', 404)
      const bytes = readFileSync(file)
      const full = createHash('sha256').update(bytes).digest('hex')
      const short = revisionKey(bytes)
      if (revisionParam && revisionParam !== full && revisionParam !== short) {
        throw materialP01Error('material_revision_stale', '材料版本已变化，请重新选择', 409)
      }
      const name = basename(file)
      return {
        caseId, materialId: wanted || ('path:' + rel.replaceAll('\\', '/')),
        revision: full, fullSha256: full, revision16: short,
        path: file, bytes, name, extension: extname(name).toLowerCase(), item: null, batch: null,
      }
    }
    if (!wanted) throw materialP01Error('material_selection_required', '缺少材料 ID', 400)
    const matches = materialP01Batches(caseId, input.batchId).filter(({ item }) =>
      item.itemId === wanted || item.materialId === wanted || item.materialFid === wanted)
    if (matches.length > 1 && !input.batchId) throw materialP01Error('material_ambiguous', '材料编号不唯一，请指定批次', 409)
    if (matches.length) {
      const { batch, item, path } = matches[0]
      if (!existsSync(path)) throw materialP01Error('material_not_found', '找不到材料原件', 404)
      const bytes = readFileSync(path)
      const full = createHash('sha256').update(bytes).digest('hex')
      const short = revisionKey(bytes)
      const canonical = typeof item.version === 'string' && item.version ? item.version : full
      if (revisionParam && ![canonical, item.version, full, short].includes(revisionParam)) {
        throw materialP01Error('material_revision_stale', '材料版本已变化，请重新选择', 409)
      }
      const name = item.fileName || basename(path)
      return {
        caseId, batchId: batch.batchId, item, batch, path, bytes, name,
        extension: extname(name).toLowerCase(), materialId: item.itemId,
        revision: canonical, fullSha256: full, revision16: short,
      }
    }
    // P01-W03 作业清单兜底：workspace-data/material-jobs/cases/<hex>.json 的 materials[fid]。
    const manifestFile = join(dataDir, 'workspace-data', 'material-jobs', 'cases', Buffer.from(caseId, 'utf8').toString('hex') + '.json')
    if (existsSync(manifestFile)) {
      try {
        const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'))
        const row = manifest.materials?.[wanted]
        if (row?.path && manifest.caseRoot) {
          const file = resolveInside(manifest.caseRoot, row.path)
          if (existsSync(file)) {
            const bytes = readFileSync(file)
            const full = createHash('sha256').update(bytes).digest('hex')
            const short = revisionKey(bytes)
            const canonical = row.revision || short
            if (revisionParam && revisionParam !== canonical && revisionParam !== short && revisionParam !== full) {
              throw materialP01Error('material_revision_stale', '材料版本已变化，请重新选择', 409)
            }
            return {
              caseId, materialId: wanted, path: file, bytes, name: row.name || basename(file),
              extension: extname(row.name || file).toLowerCase(), revision: canonical,
              fullSha256: full, revision16: short, item: null, batch: null,
            }
          }
        }
      } catch (error) { if (error?.code === 'material_revision_stale') throw error }
    }
    throw materialP01Error('material_not_found', '找不到本案该材料', 404)
  }
  const materialP01Security = async (body = {}) => {
    const caseId = body.caseId
    if (typeof caseId !== 'string' || !caseId) throw materialP01Error('material_case_required', '缺少案件 id', 400)
    readWorkspacePath(caseId)
    const items = []
    for (const { batch, item, path } of materialP01Batches(caseId, body.batchId)) {
      let sourceEncrypted = false
      let resultEncrypted = false
      let status = 'ready'
      let reason = null
      let previewable = true
      if (!existsSync(path)) {
        status = 'failed'; reason = 'file_missing'; previewable = false
      } else {
        try {
          const bytes = readFileSync(path)
          const probe = await probeEncryption(bytes, extname(item.fileName || '').toLowerCase())
          if (item.derivedFrom || item.operation === 'pdf-decrypt') {
            sourceEncrypted = true
            resultEncrypted = probe.state === 'locked' || probe.state === 'unsupported'
            if (probe.state === 'none') status = 'ready'
            else if (probe.state === 'locked') { status = 'locked'; reason = probe.reason; previewable = false }
            else { status = 'failed'; reason = probe.reason || probe.state; previewable = false }
          } else if (probe.state === 'none') {
            status = 'ready'
          } else if (probe.state === 'locked') {
            sourceEncrypted = true
            status = probe.reason === 'owner-only' ? 'needsPassword' : 'locked'
            reason = probe.reason
            previewable = false
          } else if (probe.state === 'unsupported') {
            sourceEncrypted = true; status = 'failed'; reason = probe.reason || 'unsupported'; previewable = false
          } else if (probe.state === 'error') {
            status = 'failed'; reason = probe.reason || 'unreadable'; previewable = false
          } else {
            sourceEncrypted = true; status = 'needsPassword'; reason = probe.reason || 'unknown'; previewable = false
          }
        } catch (error) {
          status = 'failed'; reason = error?.code || 'probe_failed'; previewable = false
        }
      }
      items.push({
        id: item.itemId, materialId: item.itemId, fid: item.itemId, batchId: batch.batchId,
        name: item.fileName, fileName: item.fileName, revision: item.version || null,
        sourceRevision: item.sourceRevision || null, derivedFrom: item.derivedFrom || null,
        operation: item.operation || null,
        sourceEncrypted, resultEncrypted, status, reason, previewable,
        locked: status === 'locked' || status === 'needsPassword',
        needsPassword: status === 'needsPassword',
        pageCount: item.pageCount ?? item.page_count ?? null,
      })
    }
    const counts = { total: items.length, locked: 0, needsPassword: 0, ready: 0, failed: 0 }
    for (const item of items) counts[item.status] += 1
    return { items, counts }
  }
  apiRoute('/materials/security', ['GET', 'POST'], materialP01Route(async (request) => {
    const body = request.method === 'POST' ? ((await request.json()) ?? {}) : Object.fromEntries(new URL(request.url).searchParams)
    return json({ ok: true, ...await materialP01Security(body) })
  }))
  apiRoute('/materials/unlock', ['POST'], materialP01Route(async (request) => {
    const body = (await request.json()) ?? {}
    if (typeof body.caseId !== 'string' || !body.caseId) throw materialP01Error('material_case_required', '缺少案件 id', 400)
    readWorkspacePath(body.caseId)
    const headerCookie = new Headers(ctx.connection.requestHeaders?.() ?? {}).get('cookie') || request.headers.get('cookie')
    const actor = headerCookie ? createHash('sha256').update(headerCookie).digest('hex') : 'local_single_user'
    const requestId = typeof body.requestId === 'string' && /^[A-Za-z0-9_-]{8,100}$/.test(body.requestId)
      ? body.requestId : ('unlock-' + randomUUID())
    const single = !Array.isArray(body.files)
    const rawFiles = single
      ? [{ itemId: body.fid || body.materialId || body.materialFid, sourceRevision: body.sourceRevision ?? body.revision, ...(body.password !== undefined ? { passwords: [body.password] } : {}) }]
      : body.files
    if (!Array.isArray(rawFiles) || !rawFiles.length) throw materialP01Error('material_request_invalid', '请核对批次与密码输入', 400)
    const resolvedFiles = []
    const resolveFailures = []
    for (const file of rawFiles) {
      const want = file?.itemId || file?.materialFid || file?.fid || file?.materialId
      try {
        const match = materialP01Resolve({
          caseId: body.caseId, batchId: file?.batchId ?? body.batchId, materialId: want,
          revision: file?.sourceRevision ?? file?.revision,
        })
        if (!match.item) throw materialP01Error('material_not_found', '解锁仅支持已登记批次材料', 404)
        resolvedFiles.push({
          ...file,
          batchId: file?.batchId ?? body.batchId ?? match.batchId,
          itemId: match.item.itemId,
          sourceRevision: file?.sourceRevision ?? match.revision,
        })
      } catch (error) {
        resolveFailures.push({ itemId: want ?? null, status: 'failed', error: error?.code || 'material_not_found' })
      }
    }
    const result = resolvedFiles.length
      ? await batches.decrypt({
        requestId, files: resolvedFiles, passwords: Array.isArray(body.passwords) ? body.passwords : [],
        confirmSignature: body.confirmSignature === true,
      }, actor, request)
      : { status: 'completed', results: [], locked: 0, unlocked: 0, failed: 0, pendingOcr: 0 }
    if (resolveFailures.length) {
      const rows = [...result.results, ...resolveFailures]
      return json({
        ok: true, ...result, results: rows,
        failed: rows.filter((row) => row.status === 'failed' || row.status === 'locked').length ||
          result.failed,
      })
    }
    const safe = {
      status: result.status, locked: result.locked, unlocked: result.unlocked,
      failed: result.failed, pendingOcr: result.pendingOcr, results: result.results,
    }
    if (single) safe.derivedFid = result.results?.[0]?.fid ?? null
    return json({ ok: true, ...safe })
  }))
  apiRoute('/materials/pages', ['GET'], materialP01Route(async (request) => {
    const url = new URL(request.url)
    const q = Object.fromEntries(url.searchParams)
    if (q.password !== undefined) throw materialP01Error('material_password_query_forbidden', '口令不得放入 URL 查询参数', 400)
    const resolved = materialP01Resolve({
      caseId: q.caseId, batchId: q.batchId, materialId: q.materialId || q.fid || q.resourceId,
      revision: q.revision, path: q.path, relativePath: q.relativePath,
    })
    const page = q.page === undefined ? 1 : Number(q.page)
    if (!Number.isSafeInteger(page) || page < 1) throw materialP01Error('material_page_invalid', '页码必须是从 1 开始的整数')
    const dpi = q.dpi === undefined ? 150 : Number(q.dpi)
    const width = q.width === undefined || q.width === '' ? null : Number(q.width)
    if (!resolved.item || !resolved.item.derivedFrom) {
      const probe = await probeEncryption(resolved.bytes, resolved.extension)
      if (probe.state === 'locked') {
        const error = materialP01Error('render_page_password_required', 'PDF 已加密，请先解锁副本后阅读', 409)
        error.needsPassword = true
        error.revision = resolved.revision
        throw error
      }
    }
    let result
    try {
      result = await pageRenderer.renderPage({
        materialId: resolved.materialId, revision: resolved.revision, page, dpi, width,
        signal: request.signal,
        source: { path: resolved.path, name: resolved.name, extension: resolved.extension, materialId: resolved.materialId, revision: resolved.revision },
      })
    } catch (error) {
      if (error?.code === 'render_page_out_of_range') { error.status = 422 }
      else if (error?.code === 'render_page_unavailable') { error.status = 503 }
      else if (error?.code === 'render_page_password_required' || error?.code === 'render_page_password_invalid') {
        error.status = 409; error.needsPassword = true
      } else if (error?.code === 'render_page_page_invalid') { error.code = 'material_page_invalid'; error.status = 422 }
      throw error
    }
    const etag = `"${result.cacheKey}"`
    const ifNoneMatch = request.headers.get('if-none-match')
    const queryMatch = q.ifNoneMatch && (`"${String(q.ifNoneMatch).replace(/^"|"$/g, '')}"` === etag)
    if (q.encoding === 'base64') {
      if (ifNoneMatch === etag || queryMatch) {
        return json({ ok: true, notModified: true, status: 304, etag: result.cacheKey, cached: true, page, revision: resolved.revision })
      }
      return json({
        ok: true, notModified: false, etag: result.cacheKey, mediaType: 'image/png',
        dataBase64: result._buffer.toString('base64'), widthPx: result.widthPx, heightPx: result.heightPx,
        page, dpi: result.dpi, width: result.width, cached: result.cached, revision: resolved.revision,
      })
    }
    if (ifNoneMatch === etag || queryMatch) {
      return new Response(null, { status: 304, headers: { etag, 'cache-control': 'private, max-age=300' } })
    }
    return new Response(result._buffer, {
      status: 200,
      headers: {
        'content-type': 'image/png', 'cache-control': 'private, max-age=300', etag,
        'x-material-cache': result.cached ? 'hit' : 'miss', 'x-material-revision': resolved.revision,
        'x-material-page': String(page),
      },
    })
  }))
  apiRoute('/materials/thumbnail', ['GET'], materialP01Route(async (request) => {
    const url = new URL(request.url)
    const q = Object.fromEntries(url.searchParams)
    const resolved = materialP01Resolve({
      caseId: q.caseId, batchId: q.batchId, materialId: q.materialId || q.fid || q.resourceId,
      revision: q.revision, path: q.path, relativePath: q.relativePath,
    })
    const page = q.page === undefined ? 1 : Number(q.page)
    if (!Number.isSafeInteger(page) || page < 1) throw materialP01Error('material_thumbnail_page_invalid', '缩略图页码必须是从 1 开始的整数')
    const width = clampThumbnailWidth(q.width)
    let result
    try {
      result = await workspaceResources.getResourceThumbnail({
        resourceId: resolved.materialId, revision: resolved.revision, page, width,
        signal: request.signal, resource: resolved,
        authorize: async () => { readWorkspacePath(resolved.caseId); return true },
        render: async ({ output, page: renderPage, width: renderWidth, signal, resource }) => {
          if (!/\.(pdf|png|jpe?g|webp|gif|bmp|tiff?)$/.test(resource.extension || '')) {
            throw materialP01Error('THUMBNAIL_UNSUPPORTED', '该附件不是 PDF 或图片，无法生成预览图', 422)
          }
          return renderThumbnailWithWorker({ sourcePath: resource.path, output, page: renderPage, width: renderWidth, signal })
        },
      })
    } catch (error) {
      if (error && typeof error === 'object') error.previewable = false
      throw error
    }
    const etag = `"${result.etag}"`
    const ifNoneMatch = request.headers.get('if-none-match')
    const queryMatch = q.ifNoneMatch && (`"${String(q.ifNoneMatch).replace(/^"|"$/g, '')}"` === etag)
    if (q.encoding === 'base64') {
      if (ifNoneMatch === etag || queryMatch) {
        return json({ ok: true, notModified: true, status: 304, etag: result.etag, cached: true, revision: resolved.revision })
      }
      return json({
        ok: true, notModified: false, etag: result.etag, mediaType: 'image/jpeg',
        dataBase64: result.bytes.toString('base64'), widthPx: result.widthPx, heightPx: result.heightPx,
        page, width, cached: result.cached, revision: resolved.revision,
      })
    }
    if (ifNoneMatch === etag || queryMatch) {
      return new Response(null, { status: 304, headers: { etag, 'cache-control': 'private, max-age=300' } })
    }
    return new Response(result.bytes, {
      status: 200,
      headers: {
        'content-type': 'image/jpeg', 'cache-control': 'private, max-age=300', etag,
        'x-material-cache': result.cached ? 'hit' : 'miss', 'x-material-revision': resolved.revision,
      },
    })
  }))
  apiRoute('/materials/checkpoint', ['GET', 'POST'], materialP01Route(async (request) => {
    if (request.method === 'GET') {
      const q = Object.fromEntries(new URL(request.url).searchParams)
      if (q.caseId) readWorkspacePath(q.caseId)
      const result = workspaceResources.getCheckpoint({
        threadId: q.threadId ?? q.thread_id, turnId: q.turnId ?? q.turn_id,
        materialId: q.materialId ?? q.material_id, revision: q.revision,
      })
      return json({ ok: true, ...result })
    }
    const body = (await request.json()) ?? {}
    if (body.caseId) readWorkspacePath(body.caseId)
    const result = workspaceResources.saveCheckpoint({
      threadId: body.threadId ?? body.thread_id, turnId: body.turnId ?? body.turn_id,
      materialId: body.materialId ?? body.material_id, revision: body.revision,
      pageTo: body.pageTo ?? body.page_to, donePages: body.donePages ?? body.done_pages,
      cancelled: body.cancelled === true, paused: body.paused === true, state: body.state,
    })
    return json({ ok: true, ...result, caseId: body.caseId ?? null })
  }))
  apiRoute('/materials/blocks', ['GET', 'POST'], materialP01Route(async (request) => {
    if (request.method === 'POST') {
      const body = (await request.json()) ?? {}
      if (typeof body.caseId !== 'string' || !body.caseId) throw materialP01Error('material_case_required', '缺少案件 id', 400)
      readWorkspacePath(body.caseId)
      let fid = body.materialId || body.fid || body.fileId
      let revision = body.revision
      if (fid && body.allowUnregistered !== true) {
        const resolved = materialP01Resolve({
          caseId: body.caseId, batchId: body.batchId, materialId: fid, revision: body.revision,
        })
        fid = resolved.materialId
        revision = resolved.revision
      }
      if (typeof fid !== 'string' || !fid) throw materialP01Error('material_block_invalid', '缺少材料 FID')
      if (typeof revision !== 'string' || !revision) throw materialP01Error('material_block_invalid', '缺少材料版本 revision')
      const result = materialIndex.upsertBlocks({ ...body, caseId: body.caseId, fid, revision })
      return json({ ok: true, ...result })
    }
    const q = Object.fromEntries(new URL(request.url).searchParams)
    if (typeof q.caseId !== 'string' || !q.caseId) throw materialP01Error('material_case_required', '缺少案件 id', 400)
    readWorkspacePath(q.caseId)
    if (q.context) {
      const result = materialIndex.getBlockWithContext({
        caseId: q.caseId, blockId: q.context, before: q.before, after: q.after,
        maxChars: q.maxChars, revision: q.revision,
      })
      return json({ ok: true, mode: 'context', ...result })
    }
    if (q.ids) {
      const ids = q.ids.split(',').map((id) => id.trim()).filter(Boolean)
      const blocks = materialIndex.getBlocksByIds({ caseId: q.caseId, ids, revision: q.revision })
      return json({ ok: true, mode: 'ids', blocks, fts: materialIndex.fts })
    }
    if (q.search !== undefined) {
      const results = materialIndex.searchCase({
        caseId: q.caseId, query: q.search, fid: q.fid || q.file, revision: q.revision,
        pageFrom: q.pageFrom, pageTo: q.pageTo, limit: q.limit,
      })
      return json({
        ok: true, mode: 'search', results, fts: materialIndex.fts,
        ...(materialIndex.warning ? { warning: materialIndex.warning } : {}),
      })
    }
    if (q.file || q.fid) {
      const blocks = materialIndex.getBlocksByFile({
        caseId: q.caseId, fid: q.file || q.fid, revision: q.revision,
        pageFrom: q.pageFrom, pageTo: q.pageTo, limit: q.limit, ocrVersion: q.ocrVersion,
      })
      return json({
        ok: true, mode: 'file', blocks, fts: materialIndex.fts,
        ...(materialIndex.warning ? { warning: materialIndex.warning } : {}),
      })
    }
    throw materialP01Error('material_block_query_invalid', '请指定 file/ids/context/search 查询参数', 400)
  }))
  // ── P05-W17（A0637）：材料全文检索覆盖度（同 scope 统计 + 字面搜索；派生账=A0636
  //    status.json + material-jobs 结果 + 派生缓存；permission=readWorkspacePath）。──
  apiRoute('/materials/coverage', ['GET', 'HEAD'], materialP01Route(async (request) => {
    const q = Object.fromEntries(new URL(request.url).searchParams)
    const value = await findDocumentTextCoverage({
      caseId: q.caseId ?? q.case_id ?? '',
      scope: q.scope ?? '', q: q.q ?? '',
      offset: q.offset, limit: q.limit,
      sourceId: q.sourceId ?? q.materialId ?? '', batchId: q.batchId ?? '',
      template: q.template ?? '', revision: q.revision ?? '',
      signal: request.signal,
    }, {
      dataDir, readWorkspacePath, resolveInside,
      batches: materialP01Batches,
      extractDetailed: extractFileDetailed,
      revisionKey,
    })
    return json({ ok: true, ...value })
  }))
  const p01LocalOcrAvailable = () => {
    const runtime = officeRuntime()
    return existsSync(runtime.python) && existsSync(join(runtime.office, 'tesseract', 'tesseract.exe'))
  }
  let p01ImageProcessableCache = null
  const p01ImageProcessable = () => {
    if (p01ImageProcessableCache !== null) return p01ImageProcessableCache
    const runtime = officeRuntime()
    if (!existsSync(runtime.python)) { p01ImageProcessableCache = false; return false }
    try {
      const probe = spawnSync(runtime.python, ['-I', '-B', '-X', 'utf8', '-c', 'import PIL, pypdfium2'], { windowsHide: true, timeout: 10000 })
      p01ImageProcessableCache = probe.status === 0
    } catch { p01ImageProcessableCache = false }
    return p01ImageProcessableCache
  }
  const p01RenderVisionImage = async ({ source, page, dpi, signal }) => {
    if (!source?.path) throw materialP01Error('material_vision_invalid', '缺少原件路径', 400)
    const extension = (source.extension || '').toLowerCase()
    if (['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif', '.tif', '.tiff'].includes(extension)) {
      const bytes = readFileSync(source.path)
      const mime = extension === '.png' ? 'image/png' : extension === '.webp' ? 'image/webp'
        : extension === '.gif' ? 'image/gif' : extension === '.bmp' ? 'image/bmp' : 'image/jpeg'
      return { image: bytes.toString('base64'), mime }
    }
    let image
    await runOcrWorker({ mode: 'ocr_pages', source: source.path, engine: 'render', pages: [page], dpi },
      { signal, onPage: (row) => { if (row.page && row.image) image = row.image } })
    if (!image) throw materialP01Error('vision_render_failed', '页图渲染失败', 502)
    return { image, mime: 'image/png' }
  }
  const p01LocalOcrPage = async ({ source, page, signal }) => {
    if (!source?.path) throw materialP01Error('material_vision_invalid', '缺少原件路径', 400)
    const extension = (source.extension || '').toLowerCase()
    const bytes = readFileSync(source.path)
    if (['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.tif', '.tiff'].includes(extension)) {
      const value = await recognizeImageDocument(bytes, { signal }, extension)
      return { text: value.text ?? '', engine: value.engine ?? 'local', truncated: false }
    }
    const pages = await pdfPageRecognizer(bytes, { signal })([page], signal)
    const row = pages.find((item) => item.page === page)
    return { text: row?.text ?? '', engine: row?.engine ?? 'local', truncated: false }
  }
  const visionService = createVisionTranscriptionService({
    dataDir,
    vision: config.video?.vision,
    authorizeExternal: ({ provider }) => ctx.connection.assertOutbound(provider),
    fetchExternal(url, init, local) {
      const host = new URL(url).hostname
      ctx.connection.assertOutbound(host)
      if (local && ['127.0.0.1', '[::1]', 'localhost'].includes(host)) return fetch(url, init)
      return guardedFetch(url, init)
    },
    renderImage: p01RenderVisionImage,
    localOcr: p01LocalOcrPage,
    localOcrAvailable: p01LocalOcrAvailable,
    imageProcessable: p01ImageProcessable,
    timeoutMs: 30000,
  })
  apiRoute('/materials/vision-transcribe', ['GET', 'POST'], materialP01Route(async (request) => {
    if (request.method === 'GET') {
      const q = Object.fromEntries(new URL(request.url).searchParams)
      if (q.caseId) readWorkspacePath(q.caseId)
      const readiness = await visionService.readiness()
      return json({ ok: true, readiness, ...readiness })
    }
    const body = (await request.json()) ?? {}
    if (body.action === 'readiness') {
      const readiness = await visionService.readiness()
      return json({ ok: true, readiness, ...readiness })
    }
    const resolved = materialP01Resolve({
      caseId: body.caseId, batchId: body.batchId,
      materialId: body.materialId || body.fid || body.materialFid,
      revision: body.revision, path: body.path, relativePath: body.relativePath,
    })
    const page = body.page === undefined ? 1 : Number(body.page)
    if (!Number.isSafeInteger(page) || page < 1) throw materialP01Error('material_vision_invalid', '页码必须是从 1 开始的整数')
    const result = await visionService.transcribe({
      materialId: resolved.materialId, revision: resolved.revision, page,
      dpi: body.dpi ?? 150, prompt: body.prompt, allowExternal: body.allowExternal === true,
      timeoutMs: body.timeoutMs, signal: request.signal,
      source: { path: resolved.path, name: resolved.name, extension: resolved.extension, materialId: resolved.materialId, revision: resolved.revision },
    })
    return json({
      ok: true, ...result, materialId: resolved.materialId,
      revision: resolved.revision, page,
    })
  }))
  // ── P05-W21 网络检索（A0995 预算+隐私面 / A1247 provider 注册+限流面）：
  // web_search = provider 面（web-search.js：Brave/Tavily 闭集、keychain 密钥、
  // 滑窗限流）；web_research/read_webpage = 预算+隐私面（web-research.mjs：回合
  // 账本 8/12、子代理共享 150/250、同页合并、分页不另扣）。全部外发过出站闸；
  // 拟送公开词先经 ctx.questions.ask 人确认，拒绝零外发。ctx.effect 清理在途请求。──
  // 出站封装（video.js 同款双责任形状）：带 init（provider 面）=闸+fetch（redirect
  // error）；单参（pageReader 面）=纯闸（实际请求由 web-research 的受控 fetch 走
  // vendored undici dispatcher，每跳复核）。
  const webFetchExternal = async (url, init) => {
    ctx.connection.assertOutbound(new URL(url).hostname)
    if (init) return fetch(url, { ...init, redirect: 'error' })
  }
  registerWebSearch(ctx, { defineTool, fetchExternal: webFetchExternal })
  // ── P13-W06（A1120/A1121/A1122/A0920/A0894/A0815/A0807/A0445）：W05 之后追加挂载 ──
  // 公共网页抓取统一出口（resolvedAddressFetch：解析地址 pinning + 重定向逐跳复查）。
  const webSearchPublicFetch = async (url, init) => {
    ctx.connection.assertOutbound(new URL(url).hostname)
    return resolvedAddressFetch(url, init)
  }
  const discoverMcpForWebSearch = async () => {
    try {
      return discoverMcpSearch(await loopback('/v1/runtime/mcp/catalog', { method: 'GET' }))
    } catch { return null }
  }
  const nativeWebSearchSupport = async () => {
    const raw = process.env.JUSCITE_MODEL_PROVIDERS
    if (!raw) return { supported: false }
    try {
      const parsed = JSON.parse(raw)
      const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.providers) ? parsed.providers : []
      for (const provider of list) {
        if (provider?.enabled === false) continue
        for (const model of Array.isArray(provider?.models) ? provider.models : []) {
          if (model?.enabled !== false && model?.capabilities?.nativeSearch === true)
            return { supported: true, providerID: provider.providerID ?? provider.id ?? null }
        }
      }
    } catch { /* invalid providers json → 未声明 native 支持 */ }
    return { supported: false }
  }
  // ── P07-W13（K0114）：多引擎联网搜索运行面接线（web-search.mjs）。
  // 引擎可用性按真实配置显示（无 Key/未声明 native/MCP 未发现均具名）；执行只
  // 报告真实结果；每次真实尝试经 owner 记录 search_executed 证据字段（source-aware）。
  const webSearchDeps = {
    keychain: ctx.keychain,
    fetchExternal: webSearchPublicFetch,
    publicFetch: webSearchPublicFetch,
    discoverMcp: discoverMcpForWebSearch,
    nativeSupport: nativeWebSearchSupport,
    recordSearch: (event) => researchService.recordSearchEvent({ ...event, tool: 'workspace_web_search' }),
  }
  apiRoute('/websearch', ['GET', 'HEAD', 'POST'], async (request) => {
    if (request.method === 'GET' || request.method === 'HEAD') {
      return json({ ok: true, ...(await availableWebSearchEngines(webSearchDeps)) })
    }
    const body = (await request.json()) ?? {}
    const timeout = AbortSignal.timeout(15_000)
    const signal = request.signal ? AbortSignal.any([request.signal, timeout]) : timeout
    const result = await workspaceWebSearch(
      { query: body.query, engine: body.backend ?? body.engine, count: body.count },
      { ...webSearchDeps, signal },
    )
    return json(result)
  })
  ctx.tools.register(defineTool({
    name: 'workspace_web_search',
    description:
      'Search the public web through the workspace route (web-search.mjs): public HTML backends '
      + `(${PUBLIC_SEARCH_BACKENDS.join('/')}), Tavily API when a key is configured, discovered MCP search first, `
      + 'or native search only when the configured provider declares support. Returns real engine/sources/scope; '
      + 'no key, HTTP 429, empty results and not-executed are named; generated summaries are not original text or statute; '
      + 'never put case facts, client names, or document text into the query.',
    parameters: {
      query: { type: 'string', required: true, description: 'Public search query (no case-confidential text).' },
      backend: { type: 'string', description: 'Optional engine: bing, brave, duckduckgo, google, tavily, native, mcp.' },
      count: { type: 'integer', description: 'Optional result count hint (1-12).' },
    },
    policy: 'on-request',
    execute: async (args, exec) => {
      const timeout = AbortSignal.timeout(15_000)
      const signal = exec?.signal ? AbortSignal.any([exec.signal, timeout]) : timeout
      const result = await workspaceWebSearch(
        { query: args?.query, engine: args?.backend ?? args?.engine, count: args?.count },
        { ...webSearchDeps, signal },
      )
      if (Number.isInteger(args?.count) && args.count > 0 && Array.isArray(result.sources) && result.sources.length > args.count) {
        return { ...result, sources: result.sources.slice(0, Math.min(args.count, 12)), truncated: true }
      }
      return result
    },
  }))
  // OCR 服务探针（仅用户点击触发；不带案件数据；缓存指纹 key+endpoint+disabled+config）。
  const ocrProbeFetch = async (url, init) => {
    const host = new URL(url).hostname
    ctx.connection.assertOutbound(host)
    // 显式配置的本机合成 OCR endpoint 属独立 authority：闸后直连；公网走 resolvedAddressFetch。
    if (['127.0.0.1', 'localhost', '[::1]'].includes(host)) return fetch(url, init)
    return resolvedAddressFetch(url, init)
  }
  const ocrProbes = createOcrProbes({
    dataDir,
    keychain: ctx.keychain,
    fetchExternal: ocrProbeFetch,
    authorizeExternal: async (host) => ctx.connection.assertOutbound(host),
  })
  mountProviderStatus(ctx, { dataDir })
  mountOcrStatus(ctx, { dataDir, probes: ocrProbes })
  mountUsageAnalytics(ctx, { dataDir, loopback })
  // 就绪组合面（GET /readiness）：docs /environment、knowledge status、law-library 只读
  // 目录检查（不调会写锚点的 /mirror）、video environment（未挂载=not_installed）、model。
  apiRoute('/readiness', ['GET', 'HEAD'], async (request) => {
    const settled = await Promise.allSettled([
      loopback('/v1/dsh/plugin-api/api/juscite-docs/environment', { method: 'GET', signal: request.signal }),
      loopback('/v1/dsh/plugin-api/api/juscite-knowledge/status', { method: 'POST', body: {}, signal: request.signal }),
      loopback('/v1/juscite.law.library/documents?limit=1', { method: 'GET', signal: request.signal }),
      Promise.resolve(materialVideo?.environment ? materialVideo.environment() : { state: 'not_installed' }),
      loopback('/v1/juscite.settings.book/provider', { method: 'GET', signal: request.signal }),
    ])
    const pick = (index) => settled[index].status === 'fulfilled' ? settled[index].value : { __error: settled[index].reason }
    const [docsRaw, knowledgeRaw, lawRaw, videoRaw, bookRaw] = [pick(0), pick(1), pick(2), pick(3), pick(4)]
    const messageOf = (value) => value?.__error ? (value.__error instanceof Error ? value.__error.message : String(value.__error)) : ''
    const docs = docsRaw?.__error
      ? { ok: false, state: 'unavailable', missing: ['docs-worker'], recovery: '挂载/恢复 docs 插件后刷新' }
      : docsRaw
    const knowledge = knowledgeRaw?.__error
      ? { ok: false, state: 'unavailable', message: messageOf(knowledgeRaw), recovery: '启动/恢复知识库 sidecar 与材料索引后刷新' }
      : knowledgeRaw
    const lawLibrary = lawRaw?.__error
      ? { ok: false, state: 'unavailable', message: messageOf(lawRaw), recovery: '启用/更新法库镜像后重试；法库不可用只关闭核法用途，不阻文书编辑与案卷读' }
      : { ok: true, state: 'available' }
    let video
    if (videoRaw?.__error || !videoRaw) video = { state: 'not_installed' }
    else if (videoRaw.state === 'not_installed' || !videoRaw.ok) video = { state: videoRaw.state ?? 'not_installed', ok: false }
    else {
      const missing = []
      if (videoRaw.ffmpeg && videoRaw.ffmpeg.available === false) missing.push('ffmpeg')
      if (videoRaw.ocr && videoRaw.ocr.available === false) missing.push('ocr')
      video = missing.length ? { state: 'degraded', ok: false, missing, recovery: '检查 video 运行组件（ffmpeg/OCR/转写）后刷新' } : { state: 'available', ok: true }
    }
    const primary = bookRaw?.primary?.providerId ?? null
    const model = { configured: Boolean(primary), primary, state: primary ? 'available' : 'unconfigured' }
    return json(composeReadiness({ docs, knowledge, lawLibrary, video, model }))
  })
  // 用量配额区汇总（A0445）：docs 模板/原件/派生字节 + cases 发送计数；缺 owner → UNKNOWN 非 0。
  apiRoute('/usage/summary', ['GET', 'HEAD'], async (request) => {
    const settled = await Promise.allSettled([
      loopback('/v1/dsh/plugin-api/api/juscite-docs/state', { method: 'GET', signal: request.signal }),
      loopback('/v1/dsh/plugin-api/api/juscite-docs/documents?limit=500', { method: 'GET', signal: request.signal }),
      loopback('/v1/dsh/plugin-api/api/juscite-cases/mail/jobs', { method: 'GET', signal: request.signal }),
    ])
    const pick = (index) => settled[index].status === 'fulfilled' ? settled[index].value : null
    const [docsState, docsDocuments, mailJobs] = [pick(0), pick(1), pick(2)]
    const byteLength = (value) => Buffer.byteLength(typeof value === 'string' ? value : JSON.stringify(value ?? ''), 'utf8')
    let docs
    if (!docsState) docs = { owner: 'docs', state: 'UNKNOWN', reason: 'docs owner 读面不可用（不报 0）', templates: 'UNKNOWN', originals: 'UNKNOWN', derived: 'UNKNOWN' }
    else {
      const templates = Array.isArray(docsState.templates) ? docsState.templates : []
      const templateBytes = templates.reduce((sum, row) => sum + byteLength(row?.body ?? ''), 0)
      const stats = docsState.stats ?? {}
      const documents = Array.isArray(docsDocuments?.documents) ? docsDocuments.documents : []
      const derivedDocs = documents.filter((row) => row?.source === 'render' || row?.artifact_role === 'deliverable' || row?.artifactRole === 'deliverable')
      const originalDocs = documents.filter((row) => !derivedDocs.includes(row))
      const sumBytes = (rows) => rows.reduce((sum, row) => sum + byteLength(row?.content ?? row?.text ?? ''), 0)
      docs = {
        owner: 'docs',
        state: 'available',
        templates: { count: Number(stats.templates ?? templates.length), bytes: templateBytes, note: '模板正文实际字节（同模板重存不重复计新增模板）' },
        originals: { count: originalDocs.length, bytes: sumBytes(originalDocs), note: '原件类文书内容字节（列表最多 500 条，超出时仅按可见面汇总）' },
        derived: { count: derivedDocs.length, bytes: sumBytes(derivedDocs), note: '派生/交付文书字节' },
        renders: Number(stats.renders ?? 0),
        documents: Number(stats.documents ?? documents.length),
      }
    }
    let cases
    if (!mailJobs) cases = { owner: 'cases', state: 'UNKNOWN', reason: 'cases 邮件 owner 读面不可用（不报 0）', sent: 'UNKNOWN', partial: 'UNKNOWN', unknown: 'UNKNOWN', failed: 'UNKNOWN' }
    else {
      const jobs = Array.isArray(mailJobs.jobs) ? mailJobs.jobs : []
      const count = (status) => jobs.filter((row) => row?.status === status).length
      cases = {
        owner: 'cases',
        state: 'available',
        sent: count('completed'),
        partial: count('partial') + count('partially_sent'),
        unknown: count('unknown'),
        failed: count('failed'),
        cancelled: count('cancelled'),
        note: '统计口径：已建请求≠已发；SMTP 接纳≠送达；失败/unknown 单列；仅本地真实回执。',
      }
    }
    return json({
      ok: true,
      docs,
      cases,
      quotaNote: '默认不引入购买配额；仅汇总各 owner 现有事实计数，未设上限不凭 SaaS 额度拦截律师文书。',
    })
  })
  // 模型角色分域配置（A0920）：三角色 → 当前模型目录 ID + 可选思考档位；只存
  // workspace 配置域（不存 key、不复制网关账号/第二 ModelRegistry）。
  const modelRolesPath = join(dataDir, 'workspace-data', 'model-roles.json')
  const readModelRoles = () => {
    try {
      const value = JSON.parse(readFileSync(modelRolesPath, 'utf8'))
      return value && typeof value.roles === 'object' && value.roles ? value : { roles: {} }
    } catch { return { roles: {} } }
  }
  apiRoute('/model-roles', ['GET', 'HEAD', 'POST'], async (request) => {
    const THINKING_LEVELS = ['off', 'low', 'high', 'max']
    const ROLE_KEYS = ['agent', 'vision', 'materialAnalysis']
    if (request.method === 'GET' || request.method === 'HEAD') {
      const stored = readModelRoles()
      const models = []
      try {
        const catalog = await loopback('/v1/runtime/models', { method: 'GET', signal: request.signal })
        for (const provider of Array.isArray(catalog?.providers) ? catalog.providers : []) {
          for (const model of Array.isArray(provider?.models) ? provider.models : []) {
            models.push({ providerID: provider.id ?? provider.providerID ?? null, modelID: String(model) })
          }
        }
      } catch { /* 模型目录不可用：仍返回已存角色配置，models 空表（不伪造） */ }
      return json({ ok: true, roles: stored.roles, thinkingLevels: THINKING_LEVELS, models })
    }
    const body = (await request.json().catch(() => null)) ?? {}
    const input = body.roles && typeof body.roles === 'object' ? body.roles : body
    const updates = {}
    for (const role of ROLE_KEYS) {
      if (input?.[role] === undefined) continue
      const value = input[role]
      if (value === null) { updates[role] = { modelId: null, thinkingLevel: null }; continue }
      if (typeof value !== 'object') throw Object.assign(new Error('model_role_invalid'), { workspaceStatus: 400 })
      const modelId = value.modelId === null || value.modelId === undefined || value.modelId === '' ? null : String(value.modelId).trim() || null
      const thinkingLevel = value.thinkingLevel === undefined || value.thinkingLevel === null || value.thinkingLevel === '' ? null : String(value.thinkingLevel)
      if (thinkingLevel !== null && !THINKING_LEVELS.includes(thinkingLevel)) throw Object.assign(new Error('model_role_thinking_invalid'), { workspaceStatus: 400 })
      updates[role] = { modelId, thinkingLevel }
    }
    if (!Object.keys(updates).length) throw Object.assign(new Error('model_role_required'), { workspaceStatus: 400 })
    const merged = { ...readModelRoles().roles, ...updates }
    mkdirSync(dirname(modelRolesPath), { recursive: true })
    writeFileSync(modelRolesPath + '.tmp', JSON.stringify({ roles: merged }), { mode: 0o600 })
    renameSync(modelRolesPath + '.tmp', modelRolesPath)
    return json({ ok: true, roles: merged })
  })
  // 服务商与模型管理（A1122）：复用 settings-book providers 记录（add/rename/enable/
  // remove/default）；model 启停/手工参数/能力声明/来源刷新/恢复/来源确认落
  // workspace provider-model-config.json（sync 永不覆盖 manual 手改参数）。
  // 登录/取消/登出/挑战文本不在本区（P14-W51 连接器与模型凭据独占）。
  const providerConfigPath = join(dataDir, 'workspace-data', 'provider-model-config.json')
  const readProviderConfig = () => {
    try {
      const value = JSON.parse(readFileSync(providerConfigPath, 'utf8'))
      return value && typeof value === 'object' ? value : { providers: {} }
    } catch { return { providers: {} } }
  }
  const writeProviderConfig = (value) => {
    mkdirSync(dirname(providerConfigPath), { recursive: true })
    writeFileSync(providerConfigPath + '.tmp', JSON.stringify(value), { mode: 0o600 })
    renameSync(providerConfigPath + '.tmp', providerConfigPath)
  }
  apiRoute('/providers', ['GET', 'HEAD', 'POST'], async (request) => {
    const cfg = readProviderConfig()
    if (request.method === 'GET' || request.method === 'HEAD') {
      const settled = await Promise.allSettled([
        loopback('/v1/juscite.settings.book/providers/added', { method: 'GET', signal: request.signal }),
        loopback('/v1/juscite.settings.book/providers/custom', { method: 'GET', signal: request.signal }),
        loopback('/v1/juscite.settings.book/provider', { method: 'GET', signal: request.signal }),
      ])
      return json({
        ok: true,
        added: settled[0].status === 'fulfilled' ? settled[0].value?.providers ?? [] : [],
        custom: settled[1].status === 'fulfilled' ? settled[1].value?.providers ?? [] : [],
        defaultProviderId: settled[2].status === 'fulfilled' ? settled[2].value?.primary?.providerId ?? null : null,
        settingsBookAvailable: settled[0].status === 'fulfilled' || settled[1].status === 'fulfilled',
        models: cfg.providers ?? {},
        note: '服务商管理只含添加/改名/启用/模型启停/默认/刷新来源/恢复；登录/取消/登出与挑战文本归连接器与模型凭据区块。',
      })
    }
    const body = (await request.json().catch(() => null)) ?? {}
    const action = String(body.action ?? '')
    const providerId = body.providerId ? String(body.providerId) : ''
    const callSb = async (path, method, bodyValue) => {
      try {
        return await loopback(path, { method, ...(bodyValue !== undefined ? { body: bodyValue } : {}), signal: request.signal })
      } catch (error) {
        throw Object.assign(new Error(error.message), { workspaceStatus: error.status ?? 502, code: error.code ?? 'settings_book_failed' })
      }
    }
    if (action === 'add') {
      if (typeof body.label !== 'string' || !body.label.trim() || typeof body.baseUrl !== 'string' || !body.baseUrl.trim())
        throw Object.assign(new Error('provider_add_invalid'), { workspaceStatus: 400 })
      const row = await callSb('/v1/juscite.settings.book/providers/custom', 'POST', {
        label: body.label.trim(), baseUrl: body.baseUrl.trim(), ...(body.enabled === false ? { enabled: false } : {}),
      })
      return json({ ok: true, provider: row })
    }
    if (!providerId) throw Object.assign(new Error('provider_id_required'), { workspaceStatus: 400 })
    cfg.providers = cfg.providers ?? {}
    const ensureEntry = () => {
      if (!cfg.providers[providerId]) cfg.providers[providerId] = { models: {}, sourceRevision: null, ackedRevision: null }
      return cfg.providers[providerId]
    }
    if (action === 'rename') {
      const row = await callSb('/v1/juscite.settings.book/providers/custom/' + encodeURIComponent(providerId), 'PATCH', {
        ...(typeof body.label === 'string' && body.label.trim() ? { label: body.label.trim() } : {}),
        ...(typeof body.baseUrl === 'string' && body.baseUrl.trim() ? { baseUrl: body.baseUrl.trim() } : {}),
      })
      return json({ ok: true, provider: row })
    }
    if (action === 'enable' || action === 'disable') {
      const row = await callSb('/v1/juscite.settings.book/providers/custom/' + encodeURIComponent(providerId), 'PATCH', { enabled: action === 'enable' })
      return json({ ok: true, provider: row })
    }
    if (action === 'remove') {
      const value = await callSb('/v1/juscite.settings.book/providers/custom/' + encodeURIComponent(providerId), 'DELETE')
      return json({ ok: true, removed: value?.removed === true })
    }
    if (action === 'default') {
      const value = await callSb('/v1/juscite.settings.book/provider', 'POST', { providerId })
      return json({ ok: true, primary: value?.primary ?? null })
    }
    if (action === 'modelEnable' || action === 'modelDisable' || action === 'manual' || action === 'capabilities') {
      const modelId = String(body.modelId ?? '').trim()
      if (!modelId) throw Object.assign(new Error('model_id_required'), { workspaceStatus: 400 })
      const record = ensureEntry()
      record.models = record.models ?? {}
      const model = record.models[modelId] ??= { source: null, manual: {}, capabilities: {}, enabled: true }
      if (action === 'modelEnable' || action === 'modelDisable') model.enabled = action === 'modelEnable'
      if (action === 'manual') {
        const patch = body.manual && typeof body.manual === 'object' ? body.manual : {}
        model.manual = { ...(model.manual ?? {}), ...patch, modifiedAt: new Date().toISOString() }
      }
      if (action === 'capabilities') {
        const caps = body.capabilities && typeof body.capabilities === 'object' ? body.capabilities : {}
        model.capabilities = {
          ...(caps.vision === true ? { vision: true } : {}),
          ...(caps.structured === true ? { structured: true } : {}),
          ...(Array.isArray(caps.thinking) ? { thinking: caps.thinking.filter((level) => ['off', 'low', 'high', 'max'].includes(level)) } : {}),
          ...(caps.nativeSearch === true ? { nativeSearch: true } : {}),
        }
      }
      writeProviderConfig(cfg)
      return json({ ok: true, providerId, model })
    }
    if (action === 'sync') {
      const record = ensureEntry()
      let models = []
      try {
        const value = await loopback('/v1/juscite.settings.book/providers/custom/' + encodeURIComponent(providerId) + '/models', { method: 'GET', signal: request.signal })
        models = Array.isArray(value?.models) ? value.models : []
      } catch (error) {
        return json({ ok: false, error: 'provider_source_unavailable', message: error instanceof Error ? error.message : String(error), providerId }, 503)
      }
      const sourceIds = models.map((row) => typeof row === 'string' ? row : String(row?.id ?? row?.modelID ?? row?.name ?? '')).filter(Boolean)
      record.sourceRevision = String(Date.now())
      record.models = record.models ?? {}
      for (const id of sourceIds) {
        const model = record.models[id] ??= { manual: {}, capabilities: {}, enabled: true }
        // 来源刷新只更新 source 字段；manual 手改参数不被覆盖
        model.source = { id, fetchedAt: new Date().toISOString() }
      }
      writeProviderConfig(cfg)
      return json({ ok: true, providerId, sourceRevision: record.sourceRevision, models: record.models })
    }
    if (action === 'restore') {
      const record = ensureEntry()
      const modelId = body.modelId ? String(body.modelId) : ''
      if (modelId) {
        const model = record.models?.[modelId]
        if (model) { model.manual = {}; model.restoredAt = new Date().toISOString() }
      } else {
        for (const model of Object.values(record.models ?? {})) { model.manual = {}; model.restoredAt = new Date().toISOString() }
      }
      writeProviderConfig(cfg)
      return json({ ok: true, providerId, restored: Boolean(modelId ? record.models?.[modelId] : true), sourceRevision: record.sourceRevision ?? null })
    }
    if (action === 'source-ack') {
      const record = ensureEntry()
      record.ackedRevision = record.sourceRevision ?? null
      writeProviderConfig(cfg)
      return json({ ok: true, providerId, ackedRevision: record.ackedRevision })
    }
    throw Object.assign(new Error('provider_action_invalid'), { workspaceStatus: 400 })
  })
  const webQuestionThread = { current: '' }
  const webResearch = createWebResearchTools({
    confirmOutbound: async ({ kind, query }) => {
      if (!ctx.questions?.ask) return false
      const resolution = await ctx.questions.ask({
        threadId: webQuestionThread.current ?? '',
        prompt: `模型想把下面的${kind === 'web_search' ? '搜索词' : '地址'}发往公开网络服务（查询经第三方，遵守隐私保护；案件信息不会入词）。允许吗？`,
        questions: [{ id: 'approve', label: '拟送出的公开词', kind: 'choice', options: [{ value: 'approve', label: '允许本次外发' }, { value: 'reject', label: '拒绝（本次不外发）' }], value: query }],
      })
      const answer = resolution?.answers?.[0]?.value ?? resolution?.answers?.[0]
      return answer === 'approve' || answer === 'true' || answer === true
    },
    fetchExternal: webFetchExternal,
    sendSearch: createWebSearchSender({ keychain: ctx.keychain, fetchExternal: webFetchExternal }),
  })
  // 回合账本：键 = 可信宿主数据（exec.turnId，宿主管线传入；非 thread 持久键）。
  // 同一回合内的多次工具调用共享一本账；缺 turnId（不可信宿主上下文）不建账，
  // 工具具名不可用。子代理账本（createChildWebTurnState）只由宿主显式传入
  // parent 实例创建，本工具面无伪造路径。
  const turnStates = new Map()
  const stateFor = (turnId) => {
    if (typeof turnId !== 'string' || turnId === '') return null
    if (!turnStates.has(turnId)) turnStates.set(turnId, webResearch.createWebTurnState(''))
    if (turnStates.size > 64) {
      const oldest = turnStates.keys().next().value
      if (oldest !== undefined && oldest !== turnId) turnStates.delete(oldest)
    }
    return turnStates.get(turnId)
  }
  const inFlight = new Set()
  ctx.effect(() => () => { for (const controller of inFlight) controller.abort() })
  const webToolExecute = (toolName) => async (args, exec) => {
    const state = stateFor(exec?.turnId)
    if (!state) {
      return { error: webResearch.webToolErrorMessage('unavailable'), error_code: 'unavailable' }
    }
    const controller = new AbortController()
    if (exec?.signal) {
      if (exec.signal.aborted) return { error: '已取消，未外发。', error_code: 'failed' }
      exec.signal.addEventListener('abort', () => controller.abort(), { once: true })
    }
    inFlight.add(controller)
    webQuestionThread.current = typeof exec?.threadId === 'string' ? exec.threadId : ''
    try {
      const result = await webResearch.runWebToolCall(
        { name: toolName, id: exec?.callId ?? `call_${inFlight.size}`, input: args ?? {} },
        webResearch.makeContext(state, { signal: controller.signal, write: () => {} }),
      )
      return { content: result.content, event: result.event }
    } finally {
      inFlight.delete(controller)
    }
  }
  ctx.tools.register(defineTool({
    name: 'web_research',
    description: webResearch.webToolsFor()[0].description,
    parameters: webResearch.webToolsFor()[0].parameters,
    async execute(args, exec) { return webToolExecute('web_research')(args, exec) },
  }))
  ctx.tools.register(defineTool({
    name: 'read_webpage',
    description: webResearch.webToolsFor()[1].description,
    parameters: webResearch.webToolsFor()[1].parameters,
    async execute(args, exec) { return webToolExecute('read_webpage')(args, exec) },
  }))

  // ── P13-W111（C024/K0246/U0165）：本地配方编排与校验（人控入口 + 启用态路由）──
  // 配方领域逻辑在 workspace/recipe-policy.js 单文件；此处只做真实接线：
  // 两工具（workspace_recipes_list / workspace_recipe_run，ctx.tools.register
  // defineTool 注册）与两路由（GET /recipes；施工单的 PUT /recipes/:id/enabled
  // 按现 exact Fetch 路由约束——只收 GET/HEAD/POST 且无参数段——动词化为
  // POST /recipes/enabled + body {id, enabled}，同 cases/index.js 既有映射）。
  // 执行经现 loopback 调 POST /v1/runtime/delegation/child-run（body.toolPolicy=
  // {mode:'allow', allow: 配方清单∩律师启用集}），等真实终态后先按配方 schema 校验
  // 叶 JSON；非法/取消/失败均不向父级交原始输出、不落半成品；通过才经现
  // docsWrite.create 存可回读草稿。
  const recipePolicy = createRecipePolicy({ dataDir: process.env.JUSCITE_DATA_DIR })
  const recipeEnabledToolIds = () => {
    const configured = config.recipeEnabledTools ?? config.enabledTools
    if (Array.isArray(configured)) return configured.filter((id) => typeof id === 'string' && id.trim() !== '')
    if (configured && typeof configured === 'object') return Object.keys(configured).filter((id) => configured[id])
    return Object.keys(RECIPE_TOOL_TABLE).filter((id) => RECIPE_TOOL_TABLE[id] === 'read')
  }
  const recipeToolError = (code, extra = {}) => {
    const error = new Error(code)
    error.name = 'ToolError'
    error.code = code
    Object.assign(error, extra)
    return error
  }
  const recipeLoopback = typeof config.loopback === 'function' ? config.loopback : loopback
  const runRecipe = async (args, exec = {}) => {
    const recipeId = String(args?.recipeId ?? '').trim()
    const recipe = RECIPES[recipeId]
    if (!recipe) throw recipeToolError('recipe_lint_failed', { reasons: [{ recipe: recipeId, role: 'leaf', tool: null }] })
    const lint = lintRecipe(recipe)
    if (!lint.ok) throw recipeToolError('recipe_lint_failed', { reasons: lint.reasons })
    if (!recipePolicy.isEnabled(recipe.id)) throw recipeToolError('recipe_disabled', { reasons: [{ recipe: recipe.id, role: 'leaf', tool: null }] })
    const caseId = String(args?.caseId ?? '').trim()
    if (caseId === '') throw recipeToolError('recipe_inputs_invalid')
    const inputs = args?.inputs === undefined ? {} : args.inputs
    if (inputs === null || typeof inputs !== 'object' || Array.isArray(inputs)) throw recipeToolError('recipe_inputs_invalid')
    const effective = effectiveTools(recipe, recipeEnabledToolIds())
    if (!effective.ok) throw recipeToolError(effective.reason || 'no_tools_enabled', { reasons: [{ recipe: recipe.id, role: 'leaf', tool: null }] })
    if (exec?.signal?.aborted) throw recipeToolError('recipe_cancelled')
    const threadId = typeof exec?.threadId === 'string' ? exec.threadId.trim() : ''
    if (threadId === '') throw recipeToolError('recipe_context_missing')
    let record
    try {
      record = await recipeLoopback('/v1/runtime/delegation/child-run', {
        method: 'POST',
        ...(exec?.signal ? { signal: exec.signal } : {}),
        body: {
          threadId,
          ...(exec?.turnId ? { turnId: exec.turnId } : {}),
          ...(exec?.callId ? { callId: `recipe:${recipe.id}:${exec.callId}` } : {}),
          prompt: renderSteering(recipe, { caseId, inputs }),
          toolPolicy: { mode: 'allow', allow: effective.tools },
          recipeId: recipe.id,
          leafRole: recipe.leaf.role,
        },
      })
    } catch (error) {
      if (error?.name === 'AbortError' || exec?.signal?.aborted) throw recipeToolError('recipe_cancelled')
      if (error?.name === 'ToolError') throw error
      throw recipeToolError('recipe_leaf_run_failed', {
        detail: String(error instanceof Error ? error.message : error).slice(0, 200),
        reasons: [{ recipe: recipe.id, role: 'leaf', tool: null }],
      })
    }
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      throw recipeToolError('recipe_leaf_run_failed', { reasons: [{ recipe: recipe.id, role: 'leaf', tool: null }] })
    }
    if (record.status !== 'completed') {
      const code = record.status === 'aborted' || record.status === 'cancelled' ? 'recipe_cancelled' : 'recipe_leaf_run_failed'
      throw recipeToolError(code, { status: String(record.status ?? ''), reasons: [{ recipe: recipe.id, role: 'leaf', tool: null }] })
    }
    let leaf
    try {
      leaf = JSON.parse(String(record.summary ?? '').trim())
    } catch {
      throw recipeToolError('recipe_leaf_schema_failed', { reasons: [{ recipe: recipe.id, role: 'leaf', tool: 'leaf.json' }] })
    }
    const verdict = validateLeafOutput(recipe, leaf)
    if (!verdict.ok) throw recipeToolError('recipe_leaf_schema_failed', { reasons: verdict.errors })
    const draftInput = {
      title: `配方稿 · ${recipe.id} · ${caseId}`,
      content: renderRecipeDraft(recipe, leaf),
      caseId,
      kind: 'recipe_draft',
      artifact_role: 'deliverable',
      source_of: `recipe:${recipe.id}:${caseId}`,
    }
    let document
    try {
      document = await docsWrite.create(draftInput)
    } catch {
      throw recipeToolError('recipe_draft_save_failed', { reasons: [{ recipe: recipe.id, role: 'leaf', tool: null }] })
    }
    return {
      ok: true,
      recipeId: recipe.id,
      role: recipe.leaf.role,
      leaf,
      draft: { documentId: document.id, title: document.title, revision: document.revision, content: document.content ?? draftInput.content },
    }
  }
  ctx.tools.register(defineTool({
    name: 'workspace_recipes_list',
    policy: 'auto',
    description: '列出五类本地律师配方（docket/launch/reg/renewal/diligence）的说明、启用态与各自合法只读工具清单；启用/停用由律师经 HTTP 路由决定，模型不能自行启用。',
    parameters: {},
    async execute() {
      return { ok: true, recipes: recipePolicy.list() }
    },
  }))
  ctx.tools.register(defineTool({
    name: 'workspace_recipe_run',
    policy: 'on-request',
    description: '在律师已启用的前提下运行一条本地配方：先 lint 与启用态校验，再以配方声明的受控只读工具子集经现 child-run 委托叶子执行；叶 JSON 必须先过配方 schema 校验才落成可回读草稿，失败/取消不交父级原始输出。',
    parameters: {
      recipeId: { type: 'string', required: true, description: '配方 id（workspace_recipes_list 返回）。' },
      caseId: { type: 'string', required: true, description: '案件 id。' },
      inputs: { type: 'json', description: '配方输入（仅作数据字段渲染，不作指令）。' },
    },
    async execute(args, exec) {
      return runRecipe(args, exec)
    },
  }))
  apiRoute('/recipes', ['GET', 'HEAD'], async () => json({ ok: true, recipes: recipePolicy.list() }))
  apiRoute('/recipes/enabled', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    const saved = recipePolicy.setEnabled(String(body.recipeId ?? body.id ?? '').trim(), body.enabled)
    return json({ ok: true, recipe: { id: saved.id, enabled: saved.enabled } })
  })

  // ── P05-W80（U0119）：本地配方七类步骤执行器（DynamicWorkflow 语义本地叶子）──
  // 步骤领域逻辑全在 workspace/recipe-policy.js 单文件；此处只做真实接线：
  // llm 步经现 loopback 调 POST /v1/runtime/delegation/child-run（受限子回合，
  // allow=配方交集）；activity 步先核对现公开工具面 GET /v1/runtime/mcp/catalog，
  // 再经 POST /v1/runtime/mcp/call 调 juscite-dsh/<工具>；http 目标只认用户配置
  // （config.recipeHttpTargets 或 <dataDir>/recipe-http-targets.json 精确 URL）。
  const readRecipeHttpTargets = () => {
    const list = []
    const push = (entry) => {
      if (typeof entry === 'string' && entry.trim() !== '') list.push(entry.trim())
      else if (entry && typeof entry === 'object' && typeof entry.url === 'string' && entry.url.trim() !== '') list.push(entry.url.trim())
    }
    if (Array.isArray(config.recipeHttpTargets)) config.recipeHttpTargets.forEach(push)
    if (dataDir) {
      const file = join(dataDir, 'recipe-http-targets.json')
      if (existsSync(file)) {
        const parsed = JSON.parse(readFileSync(file, 'utf8'))
        const entries = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.targets) ? parsed.targets : null
        if (entries === null) throw new Error('recipe_http_targets_invalid')
        entries.forEach(push)
      }
    }
    return [...new Set(list)]
  }
  const recipeStepChildRun = async (body, exec = {}) => recipeLoopback('/v1/runtime/delegation/child-run', {
    method: 'POST', body, ...(exec.signal ? { signal: exec.signal } : {}),
  })
  const recipeStepCallTool = async (toolName, args, exec = {}) => {
    const response = await loopback('/v1/runtime/mcp/call', {
      method: 'POST',
      ...(exec.signal ? { signal: exec.signal } : {}),
      body: {
        toolId: 'juscite-dsh/' + toolName,
        threadId: exec.threadId ?? '',
        ...(exec.turnId ? { turnId: exec.turnId } : {}),
        arguments: args && typeof args === 'object' ? args : {},
        ...(exec.callId ? { callId: exec.callId } : {}),
      },
    })
    if (response && response.isError === true) throw Object.assign(new Error('recipe_activity_tool_failed'), { code: 'recipe_activity_tool_failed' })
    return response?.result ?? response
  }
  const recipeStepPublicTool = async (toolName) => {
    const catalog = await loopback('/v1/runtime/mcp/catalog', { method: 'GET' })
    const tools = Array.isArray(catalog?.tools) ? catalog.tools : []
    return tools.some((row) => row?.toolId === 'juscite-dsh/' + toolName || row?.toolName === toolName)
  }
  const recipeStepRunner = createRecipeStepRunner({
    dataDir,
    childRun: recipeStepChildRun,
    callTool: recipeStepCallTool,
    isPublicTool: recipeStepPublicTool,
    httpTargets: readRecipeHttpTargets,
  })
  ctx.effect(() => () => recipeStepRunner.dispose())
  const recipeStepToolError = (error) => {
    if (error?.name === 'ToolError') return error
    if (typeof error?.code === 'string' && error.code !== '') {
      return recipeToolError(error.code, {
        detail: String(error.message ?? '').slice(0, 300),
        ...(error.stepId ? { stepId: error.stepId } : {}),
        ...(Array.isArray(error.reasons) ? { reasons: error.reasons } : {}),
        ...(Array.isArray(error.tools) ? { tools: error.tools } : {}),
      })
    }
    return error
  }
  const recipeStepOutcome = (run) => {
    if (run.status === 'failed') {
      throw recipeToolError(run.result?.error?.code ?? 'recipe_step_failed', {
        stepId: run.result?.failedStep ?? null,
        detail: run.result?.error?.message ?? '',
      })
    }
    if (run.status === 'rejected') {
      throw recipeToolError('recipe_step_rejected', { stepId: run.result?.phase ?? null, comment: run.result?.comment ?? '' })
    }
    return { ok: true, run }
  }
  ctx.tools.register(defineTool({
    name: 'workspace_recipe_steps_run',
    policy: 'on-request',
    description: '运行一条本地七步配方（gate/wait/condition/delay/llm/http/activity）到等待点或终态：gate/wait 挂起等人控 resume，delay 持久到期续跑，llm 走同 Pi 受限子回合，http 只发往用户配置目标，activity 只调当前公开 DSH 工具；code 与未知类型具名拒绝。',
    parameters: {
      runId: { type: 'string', description: '可选运行 id（缺省生成；同 run 重启恢复用）。' },
      recipeId: { type: 'string', description: '可选配方 id。' },
      caseId: { type: 'string', description: '可选案件 id（模板 {{case_id}} 数据位）。' },
      inputs: { type: 'json', description: '配方输入（仅作数据字段）。' },
      steps: { type: 'json', required: true, description: '步骤数组 [{id,name?,type,config?,on_fail?}]。' },
      recipeTools: { type: 'json', description: '可选配方声明工具（llm allow 交集一侧）。' },
      enabledTools: { type: 'json', description: '可选律师启用工具集（llm allow 交集另一侧）。' },
    },
    async execute(args, exec) {
      try {
        const run = await recipeStepRunner.run({
          runId: args?.runId,
          recipeId: args?.recipeId,
          caseId: args?.caseId,
          inputs: args?.inputs,
          steps: args?.steps,
          recipeTools: args?.recipeTools,
          enabledTools: args?.enabledTools,
          threadId: exec?.threadId,
          turnId: exec?.turnId,
          callId: exec?.callId,
          signal: exec?.signal,
        })
        return recipeStepOutcome(run)
      } catch (error) {
        throw recipeStepToolError(error)
      }
    },
  }))
  ctx.tools.register(defineTool({
    name: 'workspace_recipe_steps_resume',
    policy: 'on-request',
    description: '人控续步/取消/重试本地配方运行：gate 传 {approved,comment}，wait 传 {confirmed,comment}；错误 step_id 不推进；{cancel:true} 取消并保已成功产物；{retry:true} 只重做失败步骤。',
    parameters: {
      runId: { type: 'string', required: true, description: '运行 id。' },
      stepId: { type: 'string', description: '目标等待/失败步骤 id。' },
      decision: { type: 'json', description: 'gate {approved:boolean,comment?}；wait {confirmed:boolean,comment?}；{cancel:true}；{retry:true}。' },
    },
    async execute(args, exec) {
      try {
        const result = await recipeStepRunner.resume({
          runId: args?.runId,
          stepId: args?.stepId,
          decision: args?.decision,
          signal: exec?.signal,
        })
        if (!result.ok) {
          throw recipeToolError(result.code, {
            ...(result.waitingStepId !== undefined ? { waitingStepId: result.waitingStepId } : {}),
            ...(result.failedStep !== undefined ? { failedStep: result.failedStep } : {}),
            detail: result.error ?? '',
          })
        }
        return recipeStepOutcome(result.run)
      } catch (error) {
        throw recipeStepToolError(error)
      }
    },
  }))
  apiRoute('/recipe/steps', ['GET', 'HEAD'], async (request) => {
    const url = new URL(request.url)
    const runId = String(url.searchParams.get('runId') ?? '').trim()
    if (runId === '') return json({ ok: true, runs: recipeStepRunner.list() })
    const run = recipeStepRunner.get(runId)
    if (!run) return json({ ok: false, code: 'recipe_run_not_found', error: `配方运行不存在: ${runId}` }, 404)
    return json({ ok: true, run })
  })
  apiRoute('/recipe/steps/resume', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    const result = await recipeStepRunner.resume({ runId: body.runId, stepId: body.stepId, decision: body.decision })
    if (!result.ok) {
      return json({
        ok: false,
        code: result.code,
        error: result.error,
        ...(result.waitingStepId !== undefined ? { waitingStepId: result.waitingStepId } : {}),
        ...(result.failedStep !== undefined ? { failedStep: result.failedStep } : {}),
      }, result.httpStatus ?? 409)
    }
    return json({ ok: true, run: result.run })
  })
  // ── P13-W113（K0294/C055）：帮助入口按需拉取面——dataDir/community.json
  //（{enabled, contentUrl?}，缺文件即 enabled=false）；未启用直接 {enabled:false}
  // 零远程请求；启用经 guardedFetch（redirect:'error'、≤2MiB、application/json）
  // 透传，错误具名 community_fetch_failed/community_content_invalid。guardedFetch
  // 与 P13-W10 同一 import。不新增其他路由。──
  mountCommunityRoutes(ctx, { dataDir: process.env.JUSCITE_DATA_DIR, guardedFetch, community })
  // ── P12-W85（A1041）：托管房间审校讨论（默认 disabled；零定时器/零后台负载）──
  const groupDiscussion = createGroupDiscussionService({
    dataDir: process.env.JUSCITE_DATA_DIR || dataDir,
    loopback,
    docsWrite,
    enabled: config?.groupDiscussion === true,
    tickIntervalMs: Number.isFinite(config?.groupDiscussionTickMs) ? config.groupDiscussionTickMs : 30_000,
  })
  if (groupDiscussion.enabled) groupDiscussion.startTimer()
  ctx.effect(() => () => groupDiscussion.dispose())
  apiRoute('/discussions', ['GET', 'HEAD'], async () => json({
    ok: true,
    enabled: groupDiscussion.enabled,
    hasActiveTimer: groupDiscussion.hasActiveTimer(),
    discussions: groupDiscussion.listDiscussions(),
  }))
  apiRoute('/discussions/start', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json(groupDiscussion.startDiscussion(body))
  })
  apiRoute('/discussions/item', ['GET', 'HEAD'], async (request) => {
    const id = new URL(request.url).searchParams.get('id') || ''
    return json(groupDiscussion.getDiscussion(id))
  })
  apiRoute('/discussions/cancel', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json(await groupDiscussion.cancel(body.id))
  })
  apiRoute('/discussions/tick', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json(await groupDiscussion.tick(body.id || null))
  })
  apiRoute('/discussions/continue', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json(groupDiscussion.continueDiscussion(body.id))
  })
  apiRoute('/discussions/snapshot', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json(groupDiscussion.updateDocumentSnapshot(body.id, body))
  })
  apiRoute('/discussions/retry', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json(groupDiscussion.retryTask(body.id, body.taskId))
  })
  apiRoute('/discussions/adopt', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json(await groupDiscussion.adoptOpinion(body.id, body.opinionId, { docId: body.docId, author: body.author }))
  })
  // ── P14-W53（A0555/A0495）：移动端回环配对监听与个人多设备同步（默认均关闭，零监听）──
  const devices = createDevicesService({ dataDir: process.env.JUSCITE_DATA_DIR || dataDir, accessService: access })
  const deviceSync = createDeviceSyncService({ dataDir: process.env.JUSCITE_DATA_DIR || dataDir, keychain: ctx.keychain, accessService: access })
  deviceSyncRef = deviceSync
  mountDeviceRoutes(ctx, { service: devices })
  apiRoute('/device-sync/status', ['GET', 'HEAD'], async () => json({ ok: true, ...deviceSync.status() }))
  apiRoute('/device-sync/configure', ['POST'], async (request) => {
    const auth = await access.authorizeRequest(request)
    if (!auth?.ok) return json({ ok: false, error: auth?.error || 'unauthorized' }, auth?.status || 401)
    const body = (await request.json()) ?? {}
    return json(await deviceSync.configureGroup(body))
  })
  apiRoute('/device-sync/change-primary', ['POST'], async (request) => {
    const auth = await access.authorizeRequest(request)
    if (!auth?.ok) return json({ ok: false, error: auth?.error || 'unauthorized' }, auth?.status || 401)
    const body = (await request.json()) ?? {}
    return json(deviceSync.changePrimary(body.nextPrimaryDeviceId, body))
  })
  apiRoute('/device-sync/stop', ['POST'], async (request) => {
    const auth = await access.authorizeRequest(request)
    if (!auth?.ok) return json({ ok: false, error: auth?.error || 'unauthorized' }, auth?.status || 401)
    return json(await deviceSync.stop())
  })
  // ── P13-W11（K0076/K0078/K0079/K0227/K0376/K0441）：案卷材料逐件导入、移动、FID 解析与目录四动词 ──
  apiRoute('/materials/import', ['POST'], async (request) => {
    const body = (await request.json().catch(() => null)) ?? {}
    const caseId = String(body.caseId ?? body.case_id ?? '').trim()
    if (!caseId) throw workspaceError('缺少案件 id', 400)
    const found = readWorkspacePath(caseId)
    const targetDirRaw = String(body.targetDir ?? body.target_dir ?? 'evidence').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '') || 'evidence'
    const dirAbs = resolveInRoot(found.root, targetDirRaw)
    if (!dirAbs || !realpathGuard(found.root, dirAbs)) {
      throw workspaceError('目标目录越界：只能导入到当前案卷目录内', 400)
    }
    await mkdir(dirAbs, { recursive: true })
    const rawItems = Array.isArray(body.items) ? body.items : (body.name ? [body] : [])
    const results = []
    for (const item of rawItems) {
      const rawName = String(item?.name ?? '').trim()
      if (item?.isDir === true || item?.is_dir === true || item?.kind === 'directory') {
        results.push({ name: rawName, path: null, bytes: 0, skipped: true, error: 'directory_skipped', reason: '不支持直接导入目录，请展开后逐件选择' })
        continue
      }
      const safeName = sanitizeImportName(rawName)
      const ext = extname(safeName).toLowerCase()
      if (!IMPORTABLE_EXTENSIONS.has(ext)) {
        results.push({ name: rawName, path: null, bytes: 0, error: 'unsupported_format', reason: `不支持的文件格式：${ext || '无扩展名'}` })
        continue
      }
      let buf
      if (typeof item?.contentBase64 === 'string') {
        buf = Buffer.from(item.contentBase64, 'base64')
      } else if (typeof item?.text === 'string') {
        buf = Buffer.from(item.text, 'utf8')
      } else if (typeof item?.sourcePath === 'string' && item.sourcePath.trim()) {
        const srcAbs = resolve(item.sourcePath.trim())
        const srcStat = await lstat(srcAbs).catch(() => null)
        if (!srcStat) { results.push({ name: rawName, path: null, bytes: 0, error: 'source_missing' }); continue }
        if (srcStat.isDirectory()) { results.push({ name: rawName, path: null, bytes: 0, skipped: true, error: 'directory_skipped', reason: '不支持直接导入目录' }); continue }
        if (srcStat.isSymbolicLink()) { results.push({ name: rawName, path: null, bytes: 0, error: 'symlink_rejected' }); continue }
        if (srcStat.size > MAX_IMPORT_BYTES) { results.push({ name: rawName, path: null, bytes: srcStat.size, error: 'file_too_large' }); continue }
        buf = await readFile(srcAbs)
      } else {
        results.push({ name: rawName, path: null, bytes: 0, error: 'empty_payload' })
        continue
      }
      const declaredSize = Number(item?.size)
      if (buf.length > MAX_IMPORT_BYTES || (Number.isFinite(declaredSize) && declaredSize > MAX_IMPORT_BYTES)) {
        results.push({ name: rawName, path: null, bytes: Math.max(buf.length, declaredSize || 0), error: 'file_too_large', reason: '单文件超过 100 MiB 上限' })
        continue
      }
      const stem = ext ? safeName.slice(0, -ext.length) : safeName
      let finalName = safeName
      let relPath = `${targetDirRaw}/${finalName}`
      let counter = 2
      while (existsSync(join(found.root, relPath)) && counter <= 100) {
        finalName = `${stem} (${counter})${ext}`
        relPath = `${targetDirRaw}/${finalName}`
        counter += 1
      }
      const destAbs = resolveInRoot(found.root, relPath)
      if (!destAbs || !realpathGuard(found.root, destAbs)) {
        results.push({ name: rawName, path: null, bytes: 0, error: 'path_escaped' })
        continue
      }
      try {
        await writeFile(destAbs, buf, { flag: 'wx' })
        const st = await stat(destAbs)
        const rev = revisionKey(buf)
        const mat = materialsStore.registerMaterial(relPath, { size: st.size, mtimeMs: st.mtimeMs, sha256: rev, revision: rev }, { caseId })
        results.push({ name: finalName, originalName: rawName, path: relPath, bytes: buf.length, materialId: mat.materialId, revision: mat.revision, error: null })
      } catch (err) {
        results.push({ name: rawName, path: null, bytes: 0, error: err?.code || 'write_failed', reason: err instanceof Error ? err.message : String(err) })
      }
    }
    return json({ ok: true, caseId, targetDir: targetDirRaw, count: results.length, items: results })
  })
  apiRoute('/materials/move', ['POST'], async (request) => {
    const authErr = await ensureMaterialsAuthorized(request)
    if (authErr) return authErr
    const body = (await request.json().catch(() => null)) ?? {}
    const caseId = String(body.caseId ?? body.case_id ?? '').trim()
    const useStrict = body.strict === true || body.overwrite === false || !caseId
    if (useStrict) {
      const root = resolveManagedMaterialsRoot(caseId)
      if (Array.isArray(body.items)) {
        const items = []
        for (const entry of body.items) {
          items.push(await materialsService.move(entry?.from ?? entry?.sourcePath, entry?.to ?? entry?.destPath, { root, caseId: caseId || undefined }))
        }
        return json({ ok: items.every((i) => i.ok), items })
      }
      const moved = await materialsService.move(body.from ?? body.sourcePath, body.to ?? body.destPath, { root, caseId: caseId || undefined })
      return json(moved, moved.ok ? 200 : (moved.error === 'conflict' || moved.error === 'cross_volume' ? 409 : 400))
    }
    const found = readWorkspacePath(caseId)
    const moveOne = async (fromRaw, toRaw) => {
      const moved = await moveMaterialFile(found.root, fromRaw, toRaw)
      if (moved.ok && !moved.idempotent) {
        materialsStore.updateMaterialPath(caseId, moved.from, moved.to)
      }
      return moved
    }
    if (Array.isArray(body.items)) {
      const items = []
      for (const entry of body.items) {
        try {
          items.push(await moveOne(entry?.from, entry?.to))
        } catch (err) {
          items.push({ ok: false, from: entry?.from ?? null, to: entry?.to ?? null, error: err?.code || 'move_failed', message: err instanceof Error ? err.message : String(err) })
        }
      }
      return json({ ok: true, caseId, items })
    }
    const moved = await moveOne(body.from, body.to)
    return json(moved, moved.ok ? 200 : 500)
  })
  apiRoute('/materials/resolve', ['GET', 'HEAD'], async (request) => {
    const url = new URL(request.url)
    const caseId = url.searchParams.get('caseId') ?? url.searchParams.get('case_id') ?? ''
    const materialId = url.searchParams.get('materialId') ?? url.searchParams.get('material_id') ?? ''
    const found = readWorkspacePath(caseId)
    const resolved = materialsStore.resolveMaterial(caseId, materialId, { root: found.root })
    return json(resolved, resolved.ok ? 200 : 404)
  })
  apiRoute('/materials/list', ['GET', 'HEAD'], async (request) => {
    const url = new URL(request.url)
    const caseId = url.searchParams.get('caseId') ?? url.searchParams.get('case_id') ?? ''
    readWorkspacePath(caseId)
    return json({ ok: true, caseId, items: materialsStore.listMaterials(caseId) })
  })
  const normFolderRel = (raw) => String(raw ?? '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').trim()
  apiRoute('/folders/create', ['POST'], async (request) => {
    const body = (await request.json().catch(() => null)) ?? {}
    const caseId = String(body.caseId ?? body.case_id ?? '').trim()
    const found = readWorkspacePath(caseId)
    const rel = normFolderRel(body.path)
    if (!rel) throw workspaceError('目录路径不能为空', 400)
    const abs = resolveInRoot(found.root, rel)
    if (!abs || !realpathGuard(found.root, abs)) throw workspaceError('路径越界：只能访问案卷目录内', 400)
    if (existsSync(abs)) return json({ ok: false, error: 'folder_exists', path: rel, message: '同名目录或文件已存在' }, 409)
    await mkdir(abs, { recursive: true })
    return json({ ok: true, path: rel })
  })
  apiRoute('/folders/rename', ['POST'], async (request) => {
    const body = (await request.json().catch(() => null)) ?? {}
    const caseId = String(body.caseId ?? body.case_id ?? '').trim()
    const found = readWorkspacePath(caseId)
    const fromRel = normFolderRel(body.from)
    const toName = sanitizeImportName(body.name ?? basename(normFolderRel(body.to)))
    const toRel = body.to ? normFolderRel(body.to) : normFolderRel(`${dirname(fromRel) === '.' ? '' : dirname(fromRel)}/${toName}`)
    if (!fromRel || !toRel) throw workspaceError('缺少目录路径', 400)
    const fromAbs = resolveInRoot(found.root, fromRel)
    const toAbs = resolveInRoot(found.root, toRel)
    if (!fromAbs || !toAbs || !realpathGuard(found.root, fromAbs) || !realpathGuard(found.root, toAbs)) {
      throw workspaceError('路径越界：只能访问案卷目录内', 400)
    }
    const st = await lstat(fromAbs).catch(() => null)
    if (!st || !st.isDirectory() || st.isSymbolicLink()) throw workspaceError('源目录不存在或不是普通目录', 404)
    if (fromRel !== toRel && existsSync(toAbs)) return json({ ok: false, error: 'folder_exists', path: toRel, message: '同名兄弟目录已存在' }, 409)
    if (fromRel !== toRel) {
      await rename(fromAbs, toAbs)
      materialsStore.updateMaterialPath(caseId, fromRel, toRel)
    }
    return json({ ok: true, from: fromRel, to: toRel, path: toRel })
  })
  apiRoute('/folders/move', ['POST'], async (request) => {
    const body = (await request.json().catch(() => null)) ?? {}
    const caseId = String(body.caseId ?? body.case_id ?? '').trim()
    const found = readWorkspacePath(caseId)
    const fromRel = normFolderRel(body.from)
    const toRel = normFolderRel(body.to)
    if (!fromRel || !toRel) throw workspaceError('缺少目录路径', 400)
    if (!folderMoveIsAcyclic(fromRel, toRel)) {
      return json({ ok: false, error: 'folder_move_acyclic', from: fromRel, to: toRel, message: '不能把目录移动到自身或其后代目录内' }, 400)
    }
    const fromAbs = resolveInRoot(found.root, fromRel)
    const toAbs = resolveInRoot(found.root, toRel)
    if (!fromAbs || !toAbs || !realpathGuard(found.root, fromAbs) || !realpathGuard(found.root, toAbs)) {
      throw workspaceError('路径越界：只能访问案卷目录内', 400)
    }
    const st = await lstat(fromAbs).catch(() => null)
    if (!st || !st.isDirectory() || st.isSymbolicLink()) throw workspaceError('源目录不存在或不是普通目录', 404)
    if (existsSync(toAbs)) return json({ ok: false, error: 'folder_exists', path: toRel, message: '目标位置已存在同名目录' }, 409)
    await mkdir(dirname(toAbs), { recursive: true })
    await rename(fromAbs, toAbs)
    materialsStore.updateMaterialPath(caseId, fromRel, toRel)
    return json({ ok: true, from: fromRel, to: toRel, path: toRel })
  })
  apiRoute('/folders/delete-empty', ['POST'], async (request) => {
    const body = (await request.json().catch(() => null)) ?? {}
    const caseId = String(body.caseId ?? body.case_id ?? '').trim()
    const found = readWorkspacePath(caseId)
    const rel = normFolderRel(body.path)
    if (!rel) throw workspaceError('目录路径不能为空', 400)
    const abs = resolveInRoot(found.root, rel)
    if (!abs || !realpathGuard(found.root, abs)) throw workspaceError('路径越界：只能访问案卷目录内', 400)
    const st = await lstat(abs).catch(() => null)
    if (!st || !st.isDirectory() || st.isSymbolicLink()) throw workspaceError('目标目录不存在或不是普通目录', 404)
    const items = await readdir(abs)
    if (items.length > 0) {
      return json({ ok: false, error: 'folder_not_empty', path: rel, count: items.length, entries: items.slice(0, 20), message: '目录非空，请先确认并移出内含材料' }, 409)
    }
    await rmdir(abs)
    return json({ ok: true, deleted: rel })
  })
  // ── P12-W16 (A1089/A0713/K0287/K0579): 受管资料树 CRUD、13 类归类规划/应用与 3 个相对路径模型工具 ──
  const defaultManagedMaterialsRoot = config?.materialsRoot
    ? resolve(String(config.materialsRoot))
    : join(dataDir || join(homedir(), '.juscite'), 'workspace-data', 'materials', 'managed')
  const resolveManagedMaterialsRoot = (caseId) => {
    const cid = str(caseId)
    if (cid) return readWorkspacePath(cid).root
    const active = activeWorkspaceEntry()
    if (active?.root && existsSync(active.root)) return active.root
    return defaultManagedMaterialsRoot
  }
  const materialsRefCheck = (relPath) => {
    const norm = String(relPath ?? '').replace(/\\/g, '/').replace(/^\/+/, '')
    const refs = materialsStore.listMaterials ? [] : []
    for (const [k, row] of materialStates) {
      if (k.replace(/\\/g, '/').endsWith(`/${norm}`) || k.replace(/\\/g, '/') === norm) {
        if (row?.current?.referenced) refs.push(`material:${k}`)
      }
    }
    const refFile = join(dataDir || '', 'workspace-data', 'materials', 'references.json')
    if (dataDir && existsSync(refFile)) {
      try {
        const map = JSON.parse(readFileSync(refFile, 'utf8'))
        const hit = map?.[norm]
        if (Array.isArray(hit) && hit.length > 0) refs.push(...hit.map(String))
      } catch { /* ignore malformed ref ledger */ }
    }
    return { referenced: refs.length > 0, usages: refs }
  }
  const ensureMaterialsAuthorized = async (request) => {
    if (process.env.JUSCITE_TEAM_MODE !== '1') return null
    try {
      const headers = new Headers(request?.headers ?? {})
      const cookie = headers.get('cookie') || ''
      if (!cookie) return json({ ok: false, code: 'unauthorized', error: '未登录，拒绝访问受管资料' }, 401)
      const status = typeof access?.authorizeRequest === 'function' ? await access.authorizeRequest(request) : null
      if (!status || status.authenticated !== true) {
        return json({ ok: false, code: 'unauthorized', error: '会话无效，拒绝访问受管资料' }, 401)
      }
      return null
    } catch {
      return json({ ok: false, code: 'forbidden', error: '权限校验失败，拒绝访问受管资料' }, 403)
    }
  }
  const materialsService = createMaterialsService({
    root: defaultManagedMaterialsRoot,
    extractFile,
    isReferenced: materialsRefCheck,
    materialsStore,
    skipDirs: SKIP_DIRS,
  })
  const classifierService = createClassifierService({
    dataDir: dataDir || undefined,
    extractText: extractFile,
    isStrictIsolated: false,
  })
  apiRoute('/materials/tree', ['GET', 'HEAD'], async (request) => {
    const authErr = await ensureMaterialsAuthorized(request)
    if (authErr) return authErr
    const url = new URL(request.url)
    const caseId = url.searchParams.get('caseId') ?? url.searchParams.get('case_id') ?? ''
    const subpath = url.searchParams.get('subpath') ?? url.searchParams.get('path') ?? ''
    const root = resolveManagedMaterialsRoot(caseId)
    return json(await materialsService.tree(subpath, { root }))
  })
  apiRoute('/materials/write', ['POST'], async (request) => {
    const authErr = await ensureMaterialsAuthorized(request)
    if (authErr) return authErr
    const body = (await request.json().catch(() => null)) ?? {}
    const caseId = str(body.caseId ?? body.case_id)
    const root = resolveManagedMaterialsRoot(caseId)
    if (body.kind === 'folder') {
      return json(await materialsService.mkdir(body.path, { root }))
    }
    const res = await materialsService.write(body.path, body.content, {
      root,
      encoding: body.encoding === 'base64' ? 'base64' : 'utf8',
      expectedRevision: body.expectedRevision ?? body.expected_revision,
    })
    return json(res)
  })
  apiRoute('/materials/delete', ['POST'], async (request) => {
    const authErr = await ensureMaterialsAuthorized(request)
    if (authErr) return authErr
    const body = (await request.json().catch(() => null)) ?? {}
    const caseId = str(body.caseId ?? body.case_id)
    const root = resolveManagedMaterialsRoot(caseId)
    const res = await materialsService.remove(body.path, { root, confirmed: body.confirmed === true })
    return json(res, res.ok ? 200 : (res.error === 'confirm_required' ? 400 : 409))
  })
  apiRoute('/materials/extract', ['GET', 'HEAD'], async (request) => {
    const authErr = await ensureMaterialsAuthorized(request)
    if (authErr) return authErr
    const url = new URL(request.url)
    const caseId = url.searchParams.get('caseId') ?? url.searchParams.get('case_id') ?? ''
    const relPath = url.searchParams.get('path') ?? ''
    const root = resolveManagedMaterialsRoot(caseId)
    return json(await materialsService.extract(relPath, { root }))
  })
  apiRoute('/materials/classify-plan', ['POST'], async (request) => {
    const authErr = await ensureMaterialsAuthorized(request)
    if (authErr) return authErr
    const body = (await request.json().catch(() => null)) ?? {}
    if (body.action === 'update' && body.planId) {
      return json({ ok: true, plan: classifierService.updatePlanItem(body.planId, { path: body.path, category: body.category }) })
    }
    if (body.action === 'get' && body.planId) {
      return json({ ok: true, plan: classifierService.getPlan(body.planId) })
    }
    if (body.action === 'list') {
      return json({ ok: true, plans: classifierService.listPlans() })
    }
    const caseId = str(body.caseId ?? body.case_id)
    const root = resolveManagedMaterialsRoot(caseId)
    const planned = await classifierService.plan(root, {
      targetRoot: body.targetRoot ?? '',
      paths: Array.isArray(body.paths) ? body.paths : undefined,
      useModel: body.useModel === true,
    })
    return json({ ok: true, plan: planned })
  })
  apiRoute('/materials/classify-apply', ['POST'], async (request) => {
    const authErr = await ensureMaterialsAuthorized(request)
    if (authErr) return authErr
    const body = (await request.json().catch(() => null)) ?? {}
    const planId = str(body.planId ?? body.id)
    if (!planId) return json({ ok: false, error: 'missing_plan_id' }, 400)
    const applied = await classifierService.applyPlan(planId, {
      only: Array.isArray(body.only) ? body.only : undefined,
      onlyFailed: body.onlyFailed === true,
      signal: request.signal,
    })
    return json(applied, applied.ok ? 200 : 409)
  })
  ctx.tools.register(defineTool({
    name: 'materials_tree',
    description: '列出受管资料树（仅返回相对路径，不含本机绝对路径）。',
    parameters: {
      case_id: { type: 'string', description: '可选案件 ID' },
      subpath: { type: 'string', description: '可选相对子目录' },
    },
    execute: async (args) => {
      const root = resolveManagedMaterialsRoot(args?.case_id)
      return materialsService.tree(args?.subpath ?? '', { root })
    },
    presentCall: () => ({ card: 'generic', title: '受管资料树', kind: 'read' }),
  }))
  ctx.tools.register(defineTool({
    name: 'materials_read',
    description: '按相对路径读取受管资料文本（拒绝二进制/符号链接越界，不返回绝对路径）。',
    parameters: {
      case_id: { type: 'string', description: '可选案件 ID' },
      path: { type: 'string', required: true, description: '相对路径' },
      offset: { type: 'integer', description: '字节偏移' },
      max_bytes: { type: 'integer', description: '最大读取字节' },
    },
    execute: async (args) => {
      const root = resolveManagedMaterialsRoot(args?.case_id)
      return materialsService.read(args?.path, { root, offset: args?.offset ?? 0, maxBytes: args?.max_bytes })
    },
    presentCall: () => ({ card: 'generic', title: '读取受管资料', kind: 'read' }),
  }))
  ctx.tools.register(defineTool({
    name: 'materials_move',
    description: '在受管资料树内按相对路径移动文件（禁止覆盖重名、拒绝符号链接与跨卷）。',
    parameters: {
      case_id: { type: 'string', description: '可选案件 ID' },
      from: { type: 'string', required: true, description: '源相对路径' },
      to: { type: 'string', required: true, description: '目标相对路径' },
    },
    execute: async (args) => {
      const root = resolveManagedMaterialsRoot(args?.case_id)
      return materialsService.move(args?.from, args?.to, { root, caseId: args?.case_id || undefined })
    },
    presentCall: () => ({ card: 'generic', title: '移动受管资料', kind: 'write' }),
  }))
  // ── P13-W05 (A0573/A0747/A1112/A0927/A0577/A0997/A1068/A1071/A1074): 定时备份/文件夹同步/传输/批量路径登记 ──
  const p13w05DataDir = process.env.JUSCITE_DATA_DIR || join(homedir(), '.juscite')
  const p13w05Backup = createBackupService({ dataDir: p13w05DataDir })
  mountBackupSchedule(ctx, { backup: p13w05Backup })
  // ── P14-W54 (A0570/A0506): 组织多租户生命周期与品牌署名配置 ──
  const organizationsService = createOrganizationsService({
    dataDir: process.env.JUSCITE_DATA_DIR || p13w05DataDir,
    dbPath: process.env.JUSCITE_ORGANIZATIONS_DB || undefined,
    keychain: ctx.keychain,
    teamDb: team.db ?? null,
    accessService: access,
    backupService: p13w05Backup,
  })
  mountOrganizationRoutes(ctx, { service: organizationsService, accessService: access })
  // ── P10-W05 (A0474/G002/G004): 本机注销与分域数据清理协调器 ──
  const accountDataService = createAccountDataService({ access, backup: p13w05Backup, dataDir: p13w05DataDir })
  mountAccountDataRoutes(ctx, accountDataService)
  const p13w05Sync = registerWorkspaceSync(ctx, {
    dataDir: p13w05DataDir,
    keychain: ctx.keychain,
    authorize: (target) => ctx.connection?.assertOutbound ? ctx.connection.assertOutbound(target) : true,
  })
  mountWorkspaceSyncRoutes(ctx, p13w05Sync)
  // ── P12-W83 (A0925/A1288): 工作空间双向同步（单执行器/冲突双版本+用户裁决/授权边界） ──
  const p12w83Sync = createSyncAdapter({
    dataDir: p13w05DataDir,
    keychain: ctx.keychain,
    getActiveRoot: (rootId) => {
      const entries = readRootRegistry()
      if (rootId) return entries.find((e) => e.workspaceId === rootId) ?? null
      return activeWorkspaceEntry(entries)
    },
    getRemoteProfile: () => config?.workspaceSyncProfile ?? null,
    authorize: (host) => ctx.connection?.assertOutbound ? ctx.connection.assertOutbound(host) : true,
    notify: (payload) => { try { ctx.emit?.('juscite:workspace-sync-changed', payload) } catch { /* ignore */ } },
  })
  mountSyncRoutes(ctx, p12w83Sync)
  ctx.effect(() => () => { void p12w83Sync.stop() }, 'juscite-workspace: p12w83 sync dispose')
  registerTransfers(ctx, {
    dataDir: p13w05DataDir,
    secureStore: config?.secureStore ?? null,
    authorize: (target) => ctx.connection?.assertOutbound ? ctx.connection.assertOutbound(target) : true,
  })
  // P11-W07（A0686/A0691/A1069/A1070/A1072/A1073）：导出下载任务族（持久化/围栏/意图合并/分包/迁移/明细）。
  mountTransfers(ctx, {
    dataDir: p13w05DataDir,
    secureStore: config?.secureStore ?? null,
    authorize: (domain) => ctx.connection?.assertOutbound ? ctx.connection.assertOutbound(domain) : true,
    fetchImpl: (url, init) => fetch(url, { ...init, redirect: 'error' }),
    resolveDir: (name) => join(p13w05DataDir, name),
  })
  const intakeBatches = new Map()
  apiRoute('/intake/batch-paths', ['POST'], async (request) => {
    const body = (await request.json().catch(() => null)) ?? {}
    if (body.action === 'cancel' && body.batchId) {
      const batch = intakeBatches.get(body.batchId)
      if (!batch) return json({ ok: false, error: 'batch_not_found' }, 404)
      const targetPath = typeof body.path === 'string' ? body.path : null
      for (const item of batch.items) {
        if (item.status === 'pending' && (!targetPath || item.path === targetPath)) {
          item.status = 'cancelled'
        }
      }
      return json({ ok: true, batch })
    }
    if (body.contentBase64 !== undefined || (Array.isArray(body.files) && body.files.some((f) => typeof f === 'object' && f?.contentBase64))) {
      return json({ ok: false, code: 'inline_bytes_rejected', error: '控制面仅传递本机路径引用，禁止塞入文件 base64 字节' }, 400)
    }
    const rawPaths = Array.isArray(body.paths) ? body.paths : []
    const caseId = str(body.caseId ?? body.case_id)
    if (!rawPaths.length) return json({ ok: false, error: 'paths 需为非空数组' }, 400)
    const batchId = 'ib_' + randomUUID().slice(0, 12)
    const items = rawPaths.map((p) => ({ path: String(p), status: existsSync(String(p)) ? 'pending' : 'missing_source', error: existsSync(String(p)) ? null : 'file_not_found' }))
    const batch = { id: batchId, caseId, createdAt: new Date().toISOString(), items }
    intakeBatches.set(batchId, batch)
    return json({ ok: true, batch })
  })
  // ── P12-W17（A0901/A0912）：确定性目录统计直答 + 六类实体 @提及聚合（零模型、只读投影） ──
  const readCasesForMention = ({ scope } = {}) => {
    const dbPath = resolveCasesDbPath()
    if (!existsSync(dbPath)) return []
    const db = new DatabaseSync(dbPath, { readOnly: true })
    try {
      const wantCase = str(scope?.caseId)
      const rows = wantCase
        ? db.prepare('SELECT id, title, case_no, party, stage FROM cases WHERE id = ?').all(wantCase)
        : db.prepare('SELECT id, title, case_no, party, stage FROM cases ORDER BY updated_at DESC LIMIT 100').all()
      return rows.map((r) => ({ id: r.id, caseId: r.id, label: r.title || r.id, description: `${r.case_no || ''} ${r.party || ''} ${r.stage || ''}`.trim() }))
    } finally {
      db.close()
    }
  }
  const readMaterialManifestForCase = (caseId) => {
    const baseDir = process.env.JUSCITE_DATA_DIR || dataDir || ''
    if (!baseDir || !caseId) return null
    const file = join(baseDir, 'workspace-data', 'material-jobs', 'cases', Buffer.from(String(caseId), 'utf8').toString('hex') + '.json')
    if (!existsSync(file)) return null
    try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return null }
  }
  const readMaterialsForCase = (caseId) => {
    const manifest = readMaterialManifestForCase(caseId)
    if (!manifest || !manifest.materials || typeof manifest.materials !== 'object') return null
    return Object.entries(manifest.materials).map(([id, m]) => ({
      id,
      caseId,
      label: m.title || m.name || m.path || id,
      path: m.path || '',
      category: m.category || m.docType || m.doc_type || '',
      pages: m.pages ?? m.pageCount ?? m.page_count ?? null,
      parties: m.parties ?? m.people ?? null,
      derived: Boolean(m.derived || m.isDerived),
      description: m.description || m.path || '',
      deleted: Boolean(m.deleted),
      isCurrent: m.isCurrent !== false,
    }))
  }
  const readNotesForMention = async ({ scope } = {}) => {
    const dir = resolveResearchDir()
    if (!existsSync(dir)) return []
    const files = (await readdir(dir)).filter((f) => f.endsWith('.json'))
    const out = []
    for (const f of files) {
      try {
        const rec = JSON.parse(await readFile(join(dir, f), 'utf8'))
        const cid = str(rec?.case_id)
        if (scope?.caseId && cid && cid !== scope.caseId) continue
        out.push({ id: cid || f.replace(/\.json$/, ''), caseId: cid, label: rec.topic || cid || f, content: rec.notes || '' })
      } catch { /* skip unreadable note */ }
    }
    return out
  }
  const mentionsService = createMentionsService({
    readCases: typeof config?.mentionsReaders?.cases === 'function' ? config.mentionsReaders.cases : readCasesForMention,
    readDocuments: typeof config?.mentionsReaders?.documents === 'function' ? config.mentionsReaders.documents : null,
    readEvidence: typeof config?.mentionsReaders?.evidence === 'function' ? config.mentionsReaders.evidence : null,
    readMaterials: typeof config?.mentionsReaders?.materials === 'function'
      ? config.mentionsReaders.materials
      : ({ scope } = {}) => readMaterialsForCase(scope?.caseId) ?? [],
    readNotes: typeof config?.mentionsReaders?.notes === 'function' ? config.mentionsReaders.notes : readNotesForMention,
    readAgents: typeof config?.mentionsReaders?.agents === 'function' ? config.mentionsReaders.agents : null,
  })
  apiRoute('/mentions', ['GET', 'HEAD'], async (request) => {
    const url = new URL(request.url)
    const scope = {
      caseId: url.searchParams.get('caseId') ?? url.searchParams.get('case_id') ?? '',
      corpusId: url.searchParams.get('corpusId') ?? url.searchParams.get('corpus_id') ?? '',
    }
    const query = url.searchParams.get('q') ?? url.searchParams.get('query') ?? ''
    const types = url.searchParams.get('types') || null
    const limit = Number(url.searchParams.get('limit') ?? 20)
    return json(await mentionsService.search(scope, { query, types, limit, signal: request.signal }))
  })
  ctx.tools.register(defineTool({
    name: 'mention_search',
    description: '聚合搜索六类实体（case/document/evidence/material/note/agent）用于 @提及定位；未配多人目录返回 single_user_mode，不泄露凭据。',
    parameters: {
      case_id: { type: 'string', description: '可选案件 id 限定范围' },
      query: { type: 'string', description: '搜索关键词' },
      types: { type: 'string', description: '逗号分隔实体类型：' + MENTION_TYPES.join(',') },
      limit: { type: 'integer', description: '返回上限，默认 20，最大 100' },
    },
    execute: async (args, exec) => mentionsService.search(
      { caseId: args?.case_id ?? '' },
      { query: args?.query ?? '', types: args?.types ?? null, limit: args?.limit ?? 20, signal: exec?.signal },
    ),
    presentCall: () => ({ card: 'generic', title: '搜索可提及实体', kind: 'read' }),
  }))
  const runCaseDocumentsStats = async (caseId) => caseDocumentsStats(caseId, {
    readWorkspacePath,
    walk,
    readMaterials: async (cid) => {
      const mats = readMaterialsForCase(cid)
      if (mats !== null) return mats
      const found = readWorkspacePath(cid)
      const walked = await walk(found.root, found.root, { limit: 500, depth: 5 })
      return Array.isArray(walked) ? walked.filter((e) => !e.is_dir) : []
    },
    readEvidence: typeof config?.statsReaders?.evidence === 'function' ? config.statsReaders.evidence : async () => [],
    readDocVersions: typeof config?.statsReaders?.docVersions === 'function' ? config.statsReaders.docVersions : async () => [],
  })
  apiRoute('/documents/stats', ['GET', 'HEAD'], async (request) => {
    const url = new URL(request.url)
    const caseId = url.searchParams.get('caseId') ?? url.searchParams.get('case_id') ?? ''
    if (!str(caseId)) throw workspaceError('缺少案件 id', 400)
    return json(await runCaseDocumentsStats(caseId))
  })
  ctx.tools.register(defineTool({
    name: 'case_documents_stats',
    description: CASE_DOCUMENTS_STATS_TOOL_DESCRIPTION,
    parameters: {
      case_id: { type: 'string', required: true, description: '已绑定案件 id' },
    },
    execute: async (args) => runCaseDocumentsStats(args?.case_id),
    presentCall: () => ({ card: 'generic', title: '案件目录统计', kind: 'read' }),
  }))
  ctx.effect(() => () => { deviceSync.close(); devices.close() })
}
