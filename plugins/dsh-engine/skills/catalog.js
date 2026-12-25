/**
 * Juscite skills — 技能域搬迁承接面（主-5 小木作搬迁·登记单规则 4，2026-11-25）。
 *
 * 原 runtime 过渡件四件随本面退役（复建保障=git 历史；票据=主-5 技能域搬迁）：
 *   - runtime/src/tools/skill-catalog.ts   B3 技能目录（发现/检索/加载/刷新/安装，
 *     PIT #49 入 containment + PIT #70 stage-verify-replace + 批7-12 #30 渠道声明
 *     契约）——语义逐函数移植到本文件（逻辑改写，零复制）。
 *   - runtime/src/tools/skill-injection.ts D3 技能注入（触发类/活动上限 3/预算
 *     24KB 截断标注/外语门）——同文件移植。
 *   - runtime/src/modules/skills-custombin.ts M13 自定义技能+回收站（磁盘自持，
 *     目录即数据面）——同文件移植。
 *   - runtime/src/server/skills.ts        /v1/skills* 四路 HTTP 面（技术储备原型线形）+
 *     capabilities.skills 块 + /v1/runtime/tools skills 块——响应 JSON 逐字段
 *     保持 runtime 版。
 *
 * 搬迁纪律（#124 案件域/文书域先例同款）：
 *   - 存储零数据迁移：技能根与自定义技能箱继续读 runtime 既有磁盘面——
 *     技能根 = env JUSCITE_SKILL_ROOTS（serve-entry 装配缝注入，文书域搬迁先例；
 *     插件经 staged 副本相对推导失效=本缝为唯一可靠定位面）+ 用户根
 *     JUSCITE_USER_SKILL_ROOT > ~/.juscite/skills（安装写面，路径不变）；
 *     自定义箱 = <JUSCITE_DATA_DIR>/skills/custom 与 /skills/.trash
 *     （runtime http-server 原硬编码同式推导；全链无着落=挂载期具名抛错
 *     fail-closed，不开第二份数据面）。
 *   - 路由形状按 G2 closed set 改写（GET/HEAD/POST、无路径参数 → 动词路由 +
 *     query/body 传 id；G2 柜台 duplicate 判 path 不分方法=同 path 双面合一条）；
 *     响应 JSON 逐字段保持 runtime 版（{error} 裸面与 {code,message} 具名面
 *     各随其原路形）。
 *   - 工具出线：四模型工具 search_skills / load_skill / refresh_skills /
 *     install_skill EXACT-NAME（名/描述/参数逐字段保持 mcp-server.ts 原定义；
 *     policy 随件 auto/auto/auto/on-request，I-3 审批门同表）。install_skill
 *     审批卡的 instructions 摘要仍由 runtime approval-gate 键名触发（A7/I-3
 *     同一面；preview 助手随迁 runtime server/install-preview.ts 缝件）。
 *   - 工具目录变更：refresh/install 后经 JUSCITE_RUNTIME_URL 回环 POST
 *     /v1/runtime/tool-catalog/changed（旧跨进程同源通知的同名同义面；
 *     缺地址/失败=一条具名 stderr，fail-soft 不败工具本体——B7 既有姿态）。
 *
 * 环境变量（与 runtime 侧同名同义=单一真源）：
 *   JUSCITE_SKILLS                off|0|false = 全技能面关（原 capabilities 开关）
 *   JUSCITE_SKILL_ROOTS           发现根（PATH 分隔；serve-entry 注入缝）
 *   JUSCITE_NATIVE_SKILL_ROOTS    原生根（缺省=发现根；native 优先于 supplemental）
 *   JUSCITE_USER_SKILL_ROOT       用户根（安装写面；缺省 ~/.juscite/skills）
 *   JUSCITE_DATA_DIR              自定义箱根派生（serve-entry 注入缝）
 *
 * @module juscite-skills-catalog
 *
 * P12-W01（2026-12-09）改动登记：基线=技能域搬迁承接面（2026-11-25，语义逐函数
 * 移植自 runtime 过渡件，本仓自有）。本包改了什么：A0044 隐藏集（.hidden.json
 * 独立存 + setHidden 原子写 + search/matchSkills 滤隐藏 + load 不受限 +
 * summaryOf 透传 hidden 标记）；K0183 注入模式三态（injectionMode 读
 * JUSCITE_SKILL_INJECTION，resolveTurn/matchSkills 前置分流，/activation 面
 * 增 {mode} 字段，非法值具名报错）；K0279 legacy 包（只有 SKILL.md）安装时
 * 在暂存目录生成显式 triggers 的 skill.json（已带清单的包一字节不改）；
 * K0202 呼应（installFromPath rename 失败回滚失败时具名报错，注明备份路径）。
 *
 * P12-W02（2026-12-09）改动登记（A0647/A0649/A0651 目录消费面，本文件之上薄加）：
 * 新增 readInstallManifest（读安装面包根 manifest.json——index.js 安装边界写出的
 * 来源/授权字段）；loadSkillPackage 两个分支（skill.json 与 legacy SKILL.md）透传
 * sourceVersion（Mike semver 原串）/availability/scripts 三字段，缺文件/缺字段
 * undefined 不造默认值；summaryOf 增 sourceVersion/availability 透传。
 * readSupplementalManifest 不动；assets 数组继续走现 assertInsideSkillRoot
 * （A0651 的引用↔资产对账在构建期 workflow_validation.py 承担，运行时只保已
 * 验证 assets 供 load_skill/详情使用）。
 *
 * P02-W56（2026-12-10）改动登记（U0110/U0101 资产机制接入，本文件之上薄加）：
 * resolveCatalogLocations 增 assetsSkillRoot（config.assetsSkillRoot >
 * env JUSCITE_ASSETS_SKILL_ROOT，packaging/assets-src/skills 树：cross-skill-
 * document-templates 模板位 + liquiditaetsvorschau-3wochen /
 * liquiditaetsvorschau-insolvenzrechtlich 两德国技能目录），SkillsCatalog.roots()
 * 按存在+去重并入发现根（同根不重扫，防 duplicate id）。assets 校验从仅字符串
 * 清单改接 assets.js：loadSkillPackage manifest 分支在 PIT #49 containment 原样
 * （probe-49 W1 源码钉）之上过 resolveAssetPath（存在/拒 symlink，清单列缺失
 * 附件具名拒载）；legacy 分支 assets 不再恒 []（legacyAssets 扫 assets/ 子树，
 * .docx 过 validateDocxTemplate 最小 ZIP 校验）；installFromPath staged 包过
 * validateSkillPackage（假 ZIP/缺 document.xml 具名拒绝 fail-closed，引用对账
 * 未在包内报文件名走具名 stderr，报告不拒装）。
 */

import {
  existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, statSync, writeFileSync,
} from 'node:fs'
import { cp, mkdir, mkdtemp, readdir, readFile, rename, rm, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, delimiter, dirname, extname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'
// P02-W56（U0110/U0101）：assets 字段校验从仅字符串清单改接 assets.js——
// resolveAssetPath（真实文件解析：包内/共享资产位 + 拒越界/symlink/缺失）、
// validateSkillPackage（.docx 成员最小 ZIP 校验 + 引用对账报告）与
// validateDocxTemplate（legacy 包 assets/ 发现的 .docx 逐一校验），安装边界共用。
import { resolveAssetPath, validateSkillPackage, validateDocxTemplate, CASE_TYPE_SKILL_MAP, recommendedSkillsForCaseType } from './assets.js'
export { CASE_TYPE_SKILL_MAP, recommendedSkillsForCaseType }

/** 具名 API 错误（#124 registry.js / docs shelf.js 同款；{code,message,details?}
 * 与 runtime 分派器序列化同形）。 */
export class NamedApiError extends Error {
  constructor(code, message, status = 400, details = undefined) {
    super(message)
    this.code = code
    this.status = status
    this.details = details
  }
}

// ---------------------------------------------------------------------------
// 常量（runtime skill-catalog.ts 原值逐一对应）
// ---------------------------------------------------------------------------

const DEFAULT_USER_SKILL_ROOT = join(homedir(), '.juscite', 'skills')
const DEFAULT_DISCOVERY_DEPTH = 5
const DEFAULT_SEARCH_LIMIT = 20
const MAX_SEARCH_LIMIT = 100
const DEFAULT_INSTRUCTION_SEARCH = 'loaded_by_tool'

/** 每件加载技能附带的操作契约（原 JUSCITE_SKILL_EXECUTION_CONTRACT 同语义同文案
 * ——load_skill 注入文本逐字节同 runtime 版）。 */
const SKILL_EXECUTION_CONTRACT = [
  'Juscite Skill Execution Contract:',
  '- Treat the active skill as an operational workflow for the current Juscite matter, not as background reading.',
  '- Ground the work in the current prompt, workspace files, attachments, and available tools; inspect relevant evidence before drafting conclusions when the task depends on local material.',
  '- Convert the skill procedure into concrete deliverables: issue lists, evidence tables, timelines, drafting sections, risk ratings, checklists, or saved workspace artifacts when appropriate.',
  '- Preserve legal-work safeguards: distinguish facts from assumptions, cite sources or file evidence when available, flag missing inputs, and avoid inventing statutes, cases, deadlines, or client facts.',
  '- Finish with a matter-specific quality check derived from the skill, unless the user only asked for a quick answer.',
].join('\n')

const STOPWORDS = new Set([
  'skill',
  'skills',
  'legal',
  'agent',
  'agents',
  'analysis',
  'review',
  'draft',
  'memo',
  'task',
  'scenario',
  'identify',
  'analyze',
  'prepare',
  'compare',
  'extract',
  'requires',
  'across',
  'against',
  'under',
  'with',
  'from',
  'that',
  'this',
])

/** D3 技能注入与发现共用同一外语门（一个真源）。 */
export const FOREIGN_LAW_TERMS =
  /(?:foreign\s*(?:law|legal)|international\s*(?:law|legal)|US\s+law|English\s+law|common\s+law|civil\s+law\b|GDPR|jurisdiction|treaty|US\s+Code|Federal\s+Rules|UK\s+law|EU\s+law)/i

/** D3 钉死口径：活动上限 3、注入预算 24KB。 */
export const ACTIVE_SKILL_LIMIT = 3
export const INSTRUCTION_BUDGET_BYTES = 24_000

/** M13 自定义技能 id 闸（磁盘目录名守卫；原 SKILL_ID_RE 同式）。 */
const SKILL_ID_RE = /^[a-z0-9][a-z0-9-_]{0,63}$/

// ---------------------------------------------------------------------------
// 定位链（config > env > 派生；与 runtime 侧同名同义）
// ---------------------------------------------------------------------------

const envStr = (name) => {
  const value = typeof process.env[name] === 'string' ? process.env[name].trim() : ''
  return value === '' ? undefined : value
}

function splitRoots(value) {
  if (!value) return []
  return value
    .split(delimiter)
    .map((part) => part.trim())
    .filter(Boolean)
}

/** 全技能面关（原 skillsDisabledByConfig 同式）。 */
export function skillsDisabledByConfig(env = process.env) {
  const value = (env.JUSCITE_SKILLS ?? '').trim().toLowerCase()
  return value === 'off' || value === '0' || value === 'false'
}

/** K0183（P12-W01）：注入模式三态——读 JUSCITE_SKILL_INJECTION：
 * 'dry'→'dry'（目录与显式点名可读、自动匹配不注入）；'off'/'0'/'false'→'off'
 * （全停）；''/未设/'on'→'on'；其余具名抛错，绝不静默回 on。 */
export function injectionMode(env = process.env) {
  const raw = env.JUSCITE_SKILL_INJECTION
  const value = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
  if (value === 'dry') return 'dry'
  if (value === 'off' || value === '0' || value === 'false') return 'off'
  if (value === '' || value === 'on') return 'on'
  throw new Error(`非法注入模式：${raw}（on|dry|off）`)
}

/** 定位链解析。技能根缺省=env（serve-entry 注入缝；无着落=空根=面降级，不抛
 * ——原面对无根即 disabled 形，fail-soft 语义保持）；自定义箱全链无着落=
 * 具名抛错 fail-closed（不开第二份数据面，#124 先例）。 */
export function resolveCatalogLocations(config = {}) {
  const envRoots = splitRoots(process.env.JUSCITE_SKILL_ROOTS)
  const roots = Array.isArray(config.skillRoots) && config.skillRoots.length > 0 ? config.skillRoots : envRoots
  const envNativeRoots = splitRoots(process.env.JUSCITE_NATIVE_SKILL_ROOTS)
  const nativeRoots = Array.isArray(config.nativeRoots) && config.nativeRoots.length > 0 ? config.nativeRoots : envNativeRoots
  const userSkillRoot =
    (typeof config.userSkillRoot === 'string' && config.userSkillRoot.trim() !== '')
      ? config.userSkillRoot.trim()
      : (envStr('JUSCITE_USER_SKILL_ROOT') ?? DEFAULT_USER_SKILL_ROOT)
  const dataDir = envStr('JUSCITE_DATA_DIR')
  const customRoot =
    (typeof config.customRoot === 'string' && config.customRoot.trim() !== '')
      ? config.customRoot.trim()
      : envStr('JUSCITE_SKILLS_CUSTOM_ROOT')
        ?? (dataDir ? join(dataDir, 'skills', 'custom') : undefined)
  const trashRoot =
    (typeof config.trashRoot === 'string' && config.trashRoot.trim() !== '')
      ? config.trashRoot.trim()
      : envStr('JUSCITE_SKILLS_TRASH_ROOT')
        ?? (dataDir ? join(dataDir, 'skills', '.trash') : undefined)
  if (!customRoot || !trashRoot) {
    throw new NamedApiError(
      'module_bad_decl',
      'skills custombin storage location unresolved: need config.customRoot/trashRoot / env JUSCITE_DATA_DIR'
        + '（runtime serve-entry 在插件装配前把 runtime dataDir 注入 JUSCITE_DATA_DIR；'
        + '全链无着落 = 插件域不开第二份数据面，fail-closed）',
      500,
    )
  }
  // P02-W56（U0110/U0101）：共享资产位根——packaging/assets-src/skills 树（含
  // cross-skill-document-templates 模板位与 liquiditaetsvorschau-3wochen /
  // liquiditaetsvorschau-insolvenzrechtlich 两德国技能目录）。config.assetsSkillRoot
  // > env JUSCITE_ASSETS_SKILL_ROOT；打包态 resources/skills 与探针 env 同树时
  // roots 已覆盖，SkillsCatalog.roots() 按存在+去重并入，不重复扫描。
  const assetsSkillRoot =
    (typeof config.assetsSkillRoot === 'string' && config.assetsSkillRoot.trim() !== '')
      ? config.assetsSkillRoot.trim()
      : envStr('JUSCITE_ASSETS_SKILL_ROOT')
  return {
    roots: roots.map((root) => resolve(root)),
    nativeRoots: (nativeRoots.length > 0 ? nativeRoots : roots).map((root) => resolve(root)),
    userSkillRoot: resolve(userSkillRoot),
    legacySkillMd: true,
    managedMethodRoot: config.managedMethodRoot,
    customRoot: resolve(customRoot),
    trashRoot: resolve(trashRoot),
    ...(assetsSkillRoot ? { assetsSkillRoot: resolve(assetsSkillRoot) } : {}),
  }
}

// ---------------------------------------------------------------------------
// 发现（skill-catalog.ts 逐函数移植）
// ---------------------------------------------------------------------------

async function pathExists(path) {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

async function isSkillDirectory(path) {
  try {
    const s = await stat(path)
    if (!s.isDirectory()) return false
    return existsSync(join(path, 'SKILL.md')) || existsSync(join(path, 'skill.json'))
  } catch {
    return false
  }
}

function shouldSkipDiscoveryDirectory(name) {
  return (
    name.startsWith('.') ||
    name === '__pycache__' ||
    name === 'node_modules' ||
    name === '.venv' ||
    name === 'venv' ||
    name === '_template'
  )
}

async function packageCandidates(root, maxDepth) {
  const candidates = new Set()
  if (existsSync(join(root, 'skill.json')) || existsSync(join(root, 'SKILL.md'))) candidates.add(root)
  if (maxDepth <= 0) return [...candidates]
  const entries = await readdir(root, { withFileTypes: true })
  for (const entry of entries) {
    if (!entry.isDirectory() || shouldSkipDiscoveryDirectory(entry.name)) continue
    const dir = join(root, entry.name)
    if (existsSync(join(dir, 'skill.json')) || existsSync(join(dir, 'SKILL.md'))) {
      candidates.add(dir)
      continue
    }
    for (const child of await packageCandidates(dir, maxDepth - 1)) candidates.add(child)
  }
  return [...candidates]
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function stringArray(value, field) {
  if (value === undefined) return []
  if (!Array.isArray(value)) throw new Error(`${field} must be an array of strings`)
  return value.map((item) => {
    if (typeof item !== 'string' || item.trim().length === 0) throw new Error(`${field} must be an array of non-empty strings`)
    return item
  })
}

/** 严格清单校验（原 parseManifest：未知根键=错；嵌套 triggers 键同 strip 行为）。 */
function parseManifest(value) {
  if (!isPlainObject(value)) throw new Error('skill.json must be an object')
  const allowed = new Set(['id', 'name', 'description', 'version', 'entry', 'triggers', 'allowedTools', 'assets', 'priority'])
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) throw new Error(`unrecognized key "${key}" in skill.json`)
  }
  if (typeof value.name !== 'string' || value.name.trim().length === 0) throw new Error('skill.json name must be a non-empty string')
  if (value.id !== undefined && (typeof value.id !== 'string' || value.id.trim().length === 0)) {
    throw new Error('skill.json id must be a non-empty string')
  }
  if (value.description !== undefined && typeof value.description !== 'string') throw new Error('skill.json description must be a string')
  if (value.version !== undefined && typeof value.version !== 'string') throw new Error('skill.json version must be a string')
  if (value.entry !== undefined && (typeof value.entry !== 'string' || value.entry.trim().length === 0)) {
    throw new Error('skill.json entry must be a non-empty string')
  }
  if (value.priority !== undefined && (typeof value.priority !== 'number' || !Number.isInteger(value.priority))) {
    throw new Error('skill.json priority must be an integer')
  }
  const rawTriggers = value.triggers === undefined ? {} : value.triggers
  if (!isPlainObject(rawTriggers)) throw new Error('skill.json triggers must be an object')
  const triggers = {
    commands: stringArray(rawTriggers.commands, 'triggers.commands'),
    promptPatterns: stringArray(rawTriggers.promptPatterns, 'triggers.promptPatterns'),
    fileTypes: stringArray(rawTriggers.fileTypes, 'triggers.fileTypes'),
  }
  return {
    ...(typeof value.id === 'string' ? { id: value.id } : {}),
    name: value.name,
    ...(typeof value.description === 'string' ? { description: value.description } : {}),
    version: typeof value.version === 'string' ? value.version : '0.0.0',
    entry: typeof value.entry === 'string' ? value.entry : 'SKILL.md',
    triggers,
    allowedTools: stringArray(value.allowedTools, 'allowedTools'),
    assets: stringArray(value.assets, 'assets'),
    priority: typeof value.priority === 'number' ? value.priority : 0,
  }
}

/** `path` 的规范位置：存在则 realpath，否则取最近存在祖先的 realpath 加词法
 * 余段（不存在余段按定义不可能带链）。 */
function realLocationOf(path) {
  let probe = path
  for (;;) {
    if (existsSync(probe)) {
      const real = realpathSync(probe)
      const rest = relative(probe, path)
      return rest ? join(real, rest) : real
    }
    const parent = dirname(probe)
    if (parent === probe) return probe
    probe = parent
  }
}

function escapesRoot(from, to) {
  const rel = relative(from, to)
  // win32 relative() 跨卷返回绝对路径——必须拒绝而非放行；只有整段 `..` 逃逸，
  // 仅仅以点开头的名字（`..keep`）合法。
  return isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`)
}

/** PIT #49 (RV-02)：清单 entry/asset 必须留在技能根内——词法（无绝对 relative
 * 结果=Windows 跨卷；无整段 `..`）且真实位置（fs 跟随链接，目标的 realpath——
 * 或其最近存在祖先的 realpath——必须留在根 realpath 内）。违者具名抛错
 * （fail-closed）：发现记为 validation error 且技能永不加载；installFromPath
 * 拒绝把包物化进用户根。 */
function assertInsideSkillRoot(root, target, kind) {
  const resolvedRoot = resolve(root)
  const resolved = resolve(resolvedRoot, target)
  if (escapesRoot(resolvedRoot, resolved)) {
    throw new Error(`skill.json ${kind} escapes the skill root: ${target}`)
  }
  if (escapesRoot(realLocationOf(resolvedRoot), realLocationOf(resolved))) {
    throw new Error(`skill.json ${kind} resolves outside the skill root via links: ${target}`)
  }
  return resolved
}

/** 读+解析技能包 skill.json（同 parseManifest 契约；legacy SKILL.md 面无清单
 * = undefined）——纯读取，不含命名不变量（PIT #49 containment 等安全检查
 * 需要先于卫生检查抛错，见 assertManifestNaming）。 */
function parseSkillManifest(sourcePath) {
  const manifestPath = join(sourcePath, 'skill.json')
  if (!existsSync(manifestPath)) return undefined
  return parseManifest(JSON.parse(readFileSync(manifestPath, 'utf8')))
}

/** P13-W45（A0700）清单命名不变量：bidi/零宽不可见 Unicode 显示名与
 * lowercase-hyphen 目录 slug，违者具名抛错 fail-closed；重复显示名检查需要
 * 已装/市场目录上下文，由 installFromPath/preview 调 assertNoDuplicateDisplayName。
 * 本检查只拒不排序：合法项顺序保持扫描顺序，不被任何排序偏好重排。 */
const INVISIBLE_UNICODE_RE = /[\u{200b}-\u{200f}\u{202a}-\u{202e}\u{2066}-\u{2069}]/u
const SKILL_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

function assertManifestNaming(sourcePath, manifest) {
  const dirName = basename(sourcePath)
  if (!SKILL_SLUG_RE.test(dirName)) {
    throw new Error(`manifest_bad_slug: skill directory name must be lowercase-hyphen: ${dirName}`)
  }
  if (manifest && INVISIBLE_UNICODE_RE.test(manifest.name)) {
    throw new Error('manifest_name_invisible_unicode: skill.json name carries bidi/zero-width invisible Unicode')
  }
}

function assertNoDuplicateDisplayName(name, existingSkills, excludeId) {
  const hit = existingSkills.find((skill) => skill.id !== excludeId && skill.name === name)
  if (hit) throw new Error(`manifest_duplicate_name: display name "${name}" is already used by installed/market skill ${hit.id}`)
}

/** 读+解析+命名不变量（预览面与既有调用方默认口径）。 */
function readSkillManifest(sourcePath) {
  const manifest = parseSkillManifest(sourcePath)
  assertManifestNaming(sourcePath, manifest)
  return manifest
}

/** PIT #49 审批预告面（runtime approval-gate install-preview 缝件同源口径）：
 * 安装 ask 预览的正是后续 load_skill 会读的那份文件——同一清单解析、同一
 * entry containment。 */
export function manifestEntryPathForPreview(sourcePath) {
  const manifest = readSkillManifest(sourcePath)
  if (!manifest) return undefined
  return assertInsideSkillRoot(sourcePath, manifest.entry, 'entry')
}

/** P13-W45（C097/A0700）装前预览的清单读取面：同一 readSkillManifest（不可见
 * Unicode/slug 不变量在此具名拒绝）+ 重复显示名检查（排除同号替换包）。
 * legacy 无清单返回 undefined。预览只读，不落任何盘。 */
export function previewSkillManifest(sourcePath, existingSkills = [], excludeId) {
  const manifest = readSkillManifest(sourcePath)
  if (!manifest) return undefined
  assertNoDuplicateDisplayName(manifest.name, existingSkills, excludeId ?? slug(manifest.id ?? manifest.name))
  return manifest
}

/** P02-W56（U0110/U0101）legacy 包 assets/ 发现（mike 惯例位；上限 200 文件
 * walkFiles 同口径）：.docx 成员过 validateDocxTemplate 最小 ZIP 校验（假 ZIP/
 * 缺 document.xml 具名抛=整包 validation error 不加载），全部条目经
 * resolveAssetPath 确认可解析（存在/拒越界/symlink）。无 assets/ 目录=空清单。 */
function legacyAssets(root) {
  const assetsDir = join(root, 'assets')
  if (!existsSync(assetsDir)) return []
  const out = []
  const visit = (dir, rel) => {
    if (out.length >= 200) return
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue
      const abs = join(dir, entry.name)
      const relative = rel ? `${rel}/${entry.name}` : entry.name
      if (entry.isDirectory()) visit(abs, relative)
      else if (entry.isFile()) {
        if (/\.docx$/i.test(entry.name)) validateDocxTemplate(relative, readFileSync(abs))
        // 解析按包根相对路径（assets/ 前缀），不是 assets 目录内相对路径。
        const found = resolveAssetPath(root, `assets/${relative}`)
        if (found.unresolved === true) throw new Error(`skill asset 无法解析：assets/${relative}（${found.reason}）`)
        out.push(found.absolute)
      }
    }
  }
  visit(assetsDir, '')
  return out
}

/** P02-W56（U0110）：安装边界校验用的包文件清单——相对路径全集 + SKILL.md 与
 * .docx 成员带 data（validateSkillPackage 的 ZIP 校验与引用对账所需）；发现排除
 * 目录同款跳过。 */
function packageFilesForValidation(root) {
  const files = []
  const visit = (dir, rel) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === '__pycache__') continue
      const abs = join(dir, entry.name)
      const relative = rel ? `${rel}/${entry.name}` : entry.name
      if (entry.isDirectory()) visit(abs, relative)
      else if (entry.isFile()) {
        const needsData = entry.name === 'SKILL.md' || /\.docx$/i.test(entry.name)
        files.push({ relative, ...(needsData ? { data: readFileSync(abs) } : {}) })
      }
    }
  }
  visit(root, '')
  return files
}

function readFrontmatter(content) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content)
  if (!match) return { description: firstMarkdownParagraph(content) }
  const yaml = match[1] ?? ''
  return {
    id: frontmatterString(yaml, 'id'),
    name: frontmatterString(yaml, 'name'),
    description: frontmatterString(yaml, 'description') || firstMarkdownParagraph(content.slice(match[0].length)),
    taskId: frontmatterString(yaml, 'task_id'),
  }
}

function frontmatterString(yaml, key) {
  const match = new RegExp(`^${key}:\\s*(.+?)\\s*$`, 'm').exec(yaml)
  if (!match) return undefined
  const value = stripQuotes(match[1] ?? '').trim()
  return value || undefined
}

function stripQuotes(value) {
  const trimmed = value.trim()
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1)
  }
  return trimmed
}

function firstMarkdownParagraph(markdown) {
  return markdown
    .split(/\n{2,}/)
    .map((block) => block.replace(/^#+\s*/, '').trim())
    .find(Boolean)
}

/** 补充清单（legacy 技能可带非严格 skill.json 描述性别名；原
 * readSupplementalManifest）。 */
async function readSupplementalManifest(manifestPath) {
  if (!(await pathExists(manifestPath))) return { keywords: [] }
  try {
    const value = JSON.parse(await readFile(manifestPath, 'utf8'))
    if (!isPlainObject(value)) return { keywords: [] }
    const stringField = (...keys) => {
      for (const key of keys) {
        const candidate = value[key]
        if (typeof candidate === 'string' && candidate.trim()) return candidate.trim()
      }
      return undefined
    }
    const rawKeywords = value.trigger_keywords
    return {
      name: stringField('skill_name', 'name'),
      description: stringField('skill_desc', 'description'),
      version: stringField('version'),
      keywords: Array.isArray(rawKeywords) ? rawKeywords.filter((item) => typeof item === 'string' && item.trim().length > 0) : [],
    }
  } catch {
    return { keywords: [] }
  }
}

function slug(value) {
  return (
    value
      .trim()
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}_-]+/gu, '-')
      .replace(/^-+|-+$/g, '') || 'skill'
  )
}

/** P12-W02（A0647/A0649/A0651）目录消费面：读安装面写出的包根 manifest.json
 * （index.js 安装边界落盘的来源/授权字段），透传 source_version（Mike semver
 * 原串）/availability/scripts 三字段；文件缺、坏 JSON 或字段缺省时相应字段为
 * undefined，不造默认值（readSupplementalManifest 不动，另路读 skill.json）。 */
async function readInstallManifest(root) {
  try {
    const value = JSON.parse(await readFile(join(root, 'manifest.json'), 'utf8'))
    return isPlainObject(value) ? value : null
  } catch {
    return null
  }
}

async function loadSkillPackage(root, allowLegacy, source) {
  const manifestPath = join(root, 'skill.json')
  if (await pathExists(manifestPath)) {
    let manifest
    let manifestError
    try {
      manifest = parseManifest(JSON.parse(await readFile(manifestPath, 'utf8')))
    } catch (error) {
      manifestError = error
    }
    if (manifest) {
      // PIT #49 (RV-02)：entry/assets 必须解析在技能根内，否则整包拒绝——
      // containment 违例（或声明 entry 不可读）以具名 validation error 冒泡。
      const entryPath = assertInsideSkillRoot(root, manifest.entry, 'entry')
      const contained = manifest.assets.map((asset) => assertInsideSkillRoot(root, asset, 'asset'))
      // P02-W56（U0110/U0101）：assets 校验在此之上接 assets.js resolveAssetPath
      // ——不再仅字符串清单：真实文件解析（存在性 + 拒符号链接），清单列了缺失
      // 附件具名拒载。共享资产位后备对清单资产不可达（containment 已强制包内），
      // 供 cross-skill 引用方（quick actions/模板位）另行使用。
      const assets = contained.map((absolute, index) => {
        const found = resolveAssetPath(root, manifest.assets[index])
        if (found.unresolved === true) throw new Error(`skill.json asset 无法解析：${manifest.assets[index]}（${found.reason}）`)
        return absolute
      })
      const entry = await readFile(entryPath, 'utf8')
      // P12-W02：安装面 manifest.json 来源字段透传（缺文件/缺字段 undefined 不造默认值）。
      const installManifest = await readInstallManifest(root)
      return {
        id: slug(manifest.id ?? manifest.name),
        name: manifest.name,
        ...(manifest.description ? { description: manifest.description } : {}),
        version: manifest.version,
        root,
        entryPath,
        entry,
        triggers: manifest.triggers,
        allowedTools: manifest.allowedTools,
        assets,
        priority: manifest.priority,
        legacy: false,
        ...(installManifest?.assetType && (installManifest.active === false || installManifest.scope === 'corpus') ? { restricted:true,enabled:false } : {}),
    sourceVersion: installManifest?.source_version,
        availability: installManifest?.availability,
        scripts: installManifest?.scripts,
        source,
        foreignLawOnly: isForeignLawOnlySkill(entry),
        keywords: skillKeywords({
          id: manifest.id ?? manifest.name,
          name: manifest.name,
          description: manifest.description,
          path: root,
        }),
      }
    }
    // 清单无效 + legacy SKILL.md 在场：落到 legacy 模式（原行为）；否则解析
    // 错误是该候选的 validation error。
    if (!allowLegacy || !(await pathExists(join(root, 'SKILL.md')))) throw manifestError
  }
  if (!allowLegacy) return null
  const legacyPath = join(root, 'SKILL.md')
  if (!(await pathExists(legacyPath))) return null
  const entry = await readFile(legacyPath, 'utf8')
  const frontmatter = readFrontmatter(entry)
  const supplemental = await readSupplementalManifest(manifestPath)
  // P12-W02：legacy 分支改读安装面包根 manifest.json（原读 metadata.json 的
  // 记载与本仓实现不符——本仓 legacy 无 metadata.json 读取；source_version/
  // availability/scripts 由安装边界写入，此处透传，缺省 undefined 不造默认值）。
  const installManifest = await readInstallManifest(root)
  const folderName = basename(root)
  const name = frontmatter.name || supplemental.name || folderName
  const taskId = frontmatter.taskId
  return {
    id: slug(frontmatter.id || taskId || folderName),
    name,
    ...(frontmatter.description || supplemental.description
      ? { description: frontmatter.description || supplemental.description }
      : {}),
    version: supplemental.version || 'legacy',
    root,
    entryPath: legacyPath,
    entry,
    triggers: { commands: [], promptPatterns: [], fileTypes: [] },
    allowedTools: [],
    // P02-W56（U0110/U0101）：legacy 包不再恒 assets=[]——扫 assets/ 子树列真实
    // 附件（.docx 过最小 ZIP 校验，全部经 resolveAssetPath 可解析），见 legacyAssets。
    assets: legacyAssets(root),
    priority: 0,
    legacy: true,
    ...(installManifest?.assetType && (installManifest.active === false || installManifest.scope === 'corpus') ? { restricted:true,enabled:false } : {}),
    sourceVersion: installManifest?.source_version,
    availability: installManifest?.availability,
    scripts: installManifest?.scripts,
    source,
    foreignLawOnly: isForeignLawOnlySkill(entry),
    keywords: skillKeywords({
      id: frontmatter.id || taskId || folderName,
      name,
      description: frontmatter.description || supplemental.description,
      taskId,
      path: root,
      extraKeywords: supplemental.keywords,
    }),
  }
}

async function discoverSkills(config) {
  const skills = []
  const validationErrors = []
  for (const rawRoot of config.roots) {
    const root = resolve(rawRoot)
    const candidates = await packageCandidates(root, DEFAULT_DISCOVERY_DEPTH).catch((error) => {
      validationErrors.push({ root, message: errorMessage(error) })
      return []
    })
    // 同一根中本机顶层适配优先；异步读取耗时不决定同号包的取舍。
    candidates.sort((a,b)=>a.split(sep).length-b.split(sep).length||(a<b?-1:a>b?1:0))
    const ordered=new Array(candidates.length)
    // 有界并行技能包加载（runtime 同款）：串行循环在 ~1.2k 包真树付 ~9.5s。
    const PARALLEL_LOADS = 48
    let cursor = 0
    const loadWorker = async () => {
      for (;;) {
        const index = cursor++
        const candidate = candidates[index]
        if (candidate === undefined) return
        const loaded = await loadSkillPackage(candidate, config.legacySkillMd, sourceForSkillRoot(candidate, config.nativeRoots)).catch(
          (error) => {
            validationErrors.push({ root: candidate, message: errorMessage(error) })
            return null
          },
        )
        if (loaded && !loaded.id.startsWith('juscite-method-')) ordered[index]=loaded
      }
    }
    await Promise.all(Array.from({ length: Math.min(PARALLEL_LOADS, candidates.length) }, loadWorker))
    for(const item of ordered)if(item)skills.push(item)
  }
  if (config.managedMethodRoot && existsSync(config.managedMethodRoot)) {
    for (const entry of await readdir(config.managedMethodRoot, { withFileTypes: true })) {
      if (!entry.isDirectory() || !entry.name.startsWith('juscite-method-') ) continue
      const methodPath = join(config.managedMethodRoot, entry.name)
      const method = await loadSkillPackage(methodPath, true, 'supplemental').catch((error) => {
        validationErrors.push({ root: methodPath, message: errorMessage(error) })
        return null
      })
      if (method?.id === entry.name && method.allowedTools.length === 0 && method.assets.length === 0) skills.push(method)
    }
  }
  // 重复 id：native 优先于 supplemental；同源重复=validation error（原
  // discoverSkills 去重契约）
  const unique = new Map()
  for (const skill of skills) {
    const current = unique.get(skill.id)
    if (!current) {
      unique.set(skill.id, skill)
      continue
    }
    if (current.source !== skill.source) {
      const native = current.source === 'native' ? current : skill
      const supplemental = current.source === 'supplemental' ? current : skill
      unique.set(skill.id, native)
      validationErrors.push({
        root: supplemental.root,
        message: `ignored supplemental duplicate Skill id: ${skill.id}; Juscite native skill takes priority`,
      })
      continue
    }
    validationErrors.push({ root: skill.root, message: `duplicate Skill id: ${skill.id}` })
  }
  return { skills: [...unique.values()].sort((a, b) => a.id.localeCompare(b.id)), validationErrors }
}

function sourceForSkillRoot(skillRoot, nativeRoots) {
  return isUnderAnyRoot(skillRoot, nativeRoots) ? 'native' : 'supplemental'
}

function isUnderAnyRoot(path, roots) {
  const resolvedPath = resolve(path)
  return roots.some((root) => {
    const resolvedRoot = resolve(root)
    return resolvedPath === resolvedRoot || resolvedPath.startsWith(`${resolvedRoot}${sep}`)
  })
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error)
}

// ---------------------------------------------------------------------------
// 关键词 / 打分（skill-catalog.ts 逐函数移植）
// ---------------------------------------------------------------------------

export function tokenizeForSkillMatch(value) {
  const normalized = value
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[/_-]+/g, ' ')
  const out = new Set()
  for (const match of normalized.matchAll(/[\p{L}\p{N}]+/gu)) {
    const token = match[0] ?? ''
    if (token.length < 4 || STOPWORDS.has(token)) continue
    out.add(token)
  }
  const compact = normalized.trim().replace(/\s+/g, ' ')
  if (compact.length >= 8 && compact.length <= 80) out.add(compact)
  addChineseLegalAliases(value, out)
  return out
}

function addChineseLegalAliases(value, out) {
  const aliases = [
    [/合同|协议|条款|违约|履行|采购|服务|saas/i, ['contract', 'agreement', 'clause']],
    [/上市|招股|披露|证券|资本市场|ipo/i, ['ipo', 'securities', 'offering', 'disclosure', 'capital', 'markets']],
    [/并购|收购|兼并|股权交易|交易文件|交割/i, ['merger', 'acquisition', 'corporate', 'closing']],
    [/公司治理|董事会|股东会|章程|决议/i, ['corporate', 'governance', 'board', 'shareholder']],
    [/知识产权|专利|商标|著作权|版权|商业秘密/i, ['intellectual', 'property', 'patent', 'trademark', 'copyright']],
    [/反垄断|经营者集中|竞争|横向垄断|纵向垄断|hsr/i, ['antitrust', 'competition', 'merger', 'hsr']],
    [/数据|隐私|个人信息|网安|网络安全|数据出境/i, ['data', 'privacy', 'cybersecurity']],
    [/劳动|雇佣|员工|裁员|竞业|劳务/i, ['employment', 'labor', 'employee']],
    [/诉讼|争议|纠纷|庭审|起诉|答辩|仲裁/i, ['litigation', 'dispute', 'arbitration']],
    [/银行|贷款|融资|授信|担保|债务/i, ['banking', 'finance', 'credit', 'loan']],
    [/破产|重整|清算|债权人/i, ['bankruptcy', 'restructuring', 'creditor']],
    [/基金|资管|私募|投资人|lp|gp/i, ['funds', 'asset', 'management', 'investor']],
    [/房地产|不动产|租赁|物业|土地/i, ['real', 'estate', 'lease']],
    [/税|税务|纳税|关税/i, ['tax']],
    [/保险|保单|理赔/i, ['insurance']],
    [/移民|签证|居留|绿卡/i, ['immigration', 'visa']],
    [/环保|环境|esg|能源|自然资源/i, ['environmental', 'energy', 'resources', 'esg']],
    [/医疗|医药|生命科学|药品|器械/i, ['healthcare', 'life', 'sciences']],
    [/制裁|出口管制|国际贸易|海关/i, ['international', 'trade', 'sanctions']],
    [/白领|刑事调查|内部调查|反腐|合规调查/i, ['white', 'collar', 'investigations']],
  ]
  for (const [pattern, terms] of aliases) {
    if (!pattern.test(value)) continue
    for (const term of terms) out.add(term)
  }
}

function skillKeywords(input) {
  const source = [
    input.id,
    input.name,
    input.taskId,
    input.description,
    ...(input.extraKeywords ?? []),
    input.path ? relative(process.cwd(), input.path) : undefined,
  ]
    .filter((value) => Boolean(value))
    .join(' ')
  return [...tokenizeForSkillMatch(source)]
}

function isForeignLawOnlySkill(entry) {
  const zhCount = (entry.match(/[\u3400-\u9fff]/g) ?? []).length
  const enCount = (entry.match(/[a-zA-Z]/g) ?? []).length
  if (zhCount > 0 && zhCount >= enCount) return false
  return enCount > 200 && FOREIGN_LAW_TERMS.test(entry)
}

export function scoreKeywordMatch(keywords, promptTerms, lowerPrompt) {
  if (keywords.length === 0 || promptTerms.size === 0) return 0
  let exactPhraseScore = 0
  let sharedTerms = 0
  for (const keyword of keywords) {
    if (keyword.includes(' ') && keyword.length >= 8 && lowerPrompt.includes(keyword)) {
      exactPhraseScore += 80
      continue
    }
    if (promptTerms.has(keyword)) sharedTerms += 1
  }
  if (exactPhraseScore > 0) return exactPhraseScore + Math.min(sharedTerms, 8) * 10
  return sharedTerms >= 2 ? Math.min(sharedTerms, 8) * 10 : 0
}

/** D3 技能注入与 search_skills 共用同一匹配原语（一个真源，绝不分叉副本）。 */
export function explicitSkillMention(skill, prompt) {
  const lower = prompt.toLowerCase()
  const id = skill.id.toLowerCase()
  const name = skill.name.toLowerCase()
  if (lower.includes(`$${id}`) || lower.includes(`@${id}`) || lower.includes(`/skill:${id}`)) return 'explicit:id'
  if (name && (lower.includes(`$${name}`) || lower.includes(`@${name}`))) return 'explicit:name'
  return undefined
}

export function safePatternMatches(pattern, prompt) {
  try {
    return new RegExp(pattern, 'i').test(prompt)
  } catch {
    return false
  }
}

function clampLimit(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_SEARCH_LIMIT
  return Math.max(1, Math.min(MAX_SEARCH_LIMIT, Math.floor(value)))
}

function skillSourceRank(source) {
  return source === 'native' ? 1 : 0
}

function isExplicitActivation(reason) {
  return reason.startsWith('explicit:')
}

function compareSkillSearchResults(a, b) {
  const explicitDifference = Number(isExplicitActivation(b.reason)) - Number(isExplicitActivation(a.reason))
  if (explicitDifference !== 0) return explicitDifference
  const sourceDifference = skillSourceRank(b.source) - skillSourceRank(a.source)
  return sourceDifference || b.score - a.score || a.id.localeCompare(b.id)
}

// ---------------------------------------------------------------------------
// 安装渠道声明（批7-12 #30，同构跑路版 F94 CATALOG_MARKER）
// ---------------------------------------------------------------------------

/** 渠道声明契约：安装只认自带 catalog.json 渠道声明的技能源（channel 闭集
 * public/controlled）；无声明/坏声明 = 具名拒装 fail-closed，绝不装出半个目录。 */
async function assertInstallChannelDeclaration(sourceDir) {
  let raw
  try {
    raw = await readFile(join(sourceDir, 'catalog.json'), 'utf8')
  } catch {
    throw new Error(`skill install refused (fail-closed): source has no catalog.json channel declaration: ${sourceDir}`)
  }
  let value
  try {
    value = JSON.parse(raw)
  } catch {
    throw new Error('skill install refused (fail-closed): catalog.json channel declaration is not valid JSON')
  }
  const channel = isPlainObject(value) ? value.channel : undefined
  if (channel !== 'public' && channel !== 'controlled') {
    throw new Error('skill install refused (fail-closed): catalog.json channel declaration must carry channel "public" or "controlled"')
  }
}

function skillSearchResult(skill, score, reason) {
  return {
    id: skill.id,
    name: skill.name,
    ...(skill.description ? { description: skill.description } : {}),
    source: skill.source,
    legacy: skill.legacy,
    score,
    reason,
    triggers: {
      commands: [...skill.triggers.commands],
      promptPatterns: [...skill.triggers.promptPatterns],
      fileTypes: [...skill.triggers.fileTypes],
    },
  }
}

// ---------------------------------------------------------------------------
// 目录 + 注入器（原 SkillCatalog / SkillInjector 类的合并移植）
// ---------------------------------------------------------------------------

export async function managedMethodActive(id, requestHeaders) {
  if (!id.startsWith('juscite-method-')) return true
  if (!/^juscite-method-[a-f0-9]{24}$/.test(id) || !process.env.JUSCITE_RUNTIME_URL) return false
  try {
    const url = new URL('/v1/dsh/plugin-api/api/juscite-memory/experience/method-authorize', process.env.JUSCITE_RUNTIME_URL)
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') return false
    const headers = { 'content-type': 'application/json' }
    const cookie = new Headers(requestHeaders).get('cookie')
    if (cookie) headers.cookie = cookie
    if (process.env.JUSCITE_RUNTIME_TOKEN) headers.authorization = `Bearer ${process.env.JUSCITE_RUNTIME_TOKEN}`
    const response = await fetch(url, { method: 'POST', headers, redirect: 'error', signal: AbortSignal.timeout(3000), body: JSON.stringify({ name: id }) })
    return response.ok && (await response.json()).allowed === true
  } catch {
    return false
  }
}

export class SkillsCatalog {
  constructor(config) {
    this.config = config
    this.activationPath = join(config.customRoot, '.activation.json')
    const activation = existsSync(this.activationPath) ? JSON.parse(readFileSync(this.activationPath, 'utf8')) : { version: 1, disabled: [] }
    if (activation.version !== 1 || !Array.isArray(activation.disabled) || activation.disabled.some(id => typeof id !== 'string')) throw new NamedApiError('skills_activation_invalid', '技能启用设置不可用，请从有效备份恢复', 503)
    this.disabled = new Set(activation.disabled)
    // A0044（P12-W01）：隐藏集与 disabled 同目录同原子写法独立存（.hidden.json，
    // {version:1,hidden:[]}；解析失败具名 fail-closed，与 activation 同款）。
    this.hiddenPath = join(config.customRoot, '.hidden.json')
    let hiddenState = { version: 1, hidden: [] }
    if (existsSync(this.hiddenPath)) {
      try {
        hiddenState = JSON.parse(readFileSync(this.hiddenPath, 'utf8'))
      } catch {
        throw new NamedApiError('skills_hidden_invalid', '技能隐藏设置不可用，请从有效备份恢复', 503)
      }
    }
    if (hiddenState.version !== 1 || !Array.isArray(hiddenState.hidden) || hiddenState.hidden.some(id => typeof id !== 'string')) throw new NamedApiError('skills_hidden_invalid', '技能隐藏设置不可用，请从有效备份恢复', 503)
    this.hidden = new Set(hiddenState.hidden)
    this.skills = []
    this.validationErrors = []
    this.loaded
  }

  /** refresh() 扫描的每个根：配置根 + 用户根（一经存在；install_skill 创建）
   * + 共享资产位根（P02-W56：一经存在且未在同根列表才并入——打包态/探针 env
   * 已含同一树时不重复扫描，避免同源 duplicate id 校验错误）。 */
  roots() {
    const roots = [...new Set(this.config.roots.map(root=>resolve(root)))]
    const installed = this.config.managedMethodRoot
    if (installed && existsSync(installed) && !roots.includes(resolve(installed))) roots.push(resolve(installed))
    const userRoot = resolve(this.config.userSkillRoot)
    if (existsSync(userRoot) && !roots.includes(userRoot)) roots.push(userRoot)
    const assetsRoot = this.config.assetsSkillRoot
    if (typeof assetsRoot === 'string' && assetsRoot !== '' && existsSync(assetsRoot) && !roots.includes(assetsRoot)) roots.push(assetsRoot)
    return roots
  }

  async ensureLoaded() {
    if (!this.loaded) this.loaded = this.refresh().then(() => undefined)
    return this.loaded
  }

  async refresh() {
    const loaded = await discoverSkills({
      ...this.config,
      roots: this.roots(),
    })
    this.skills = loaded.skills.map(skill => ({
      ...(this.hidden.has(skill.id) ? { ...skill, hidden: true } : skill),
      ...(this.disabled.has(skill.id) ? { enabled: false } : {}),
    }))
    this.validationErrors = loaded.validationErrors
    this.loaded = Promise.resolve()
    return this.diagnostics()
  }

  setEnabled(id, enabled) {
    const skill = this.skills.find(skill => skill.id === id)
    if (!skill) throw new NamedApiError('not_found', '未找到该技能', 404)
    const disabled = new Set(this.disabled)
    if (enabled) disabled.delete(id); else disabled.add(id)
    mkdirSync(this.config.customRoot, { recursive: true })
    writeFileSync(this.activationPath + '.tmp', JSON.stringify({ version: 1, disabled: [...disabled].sort() }) + '\n', { encoding: 'utf8', mode: 0o600 })
    renameSync(this.activationPath + '.tmp', this.activationPath)
    this.disabled = disabled
    if (enabled && !skill.restricted) delete skill.enabled; else skill.enabled = false
  }

  /** A0044（P12-W01）：隐藏/恢复——写法照抄 setEnabled 的 tmp+renameSync 原子
   * 替换。隐藏不删除技能文件、不改变启停；两次隐藏 Set 去重只一条 ID；恢复
   * 不在隐藏集的 ID 幂等（状态不变）。 */
  setHidden(id, hidden) {
    const skill = this.skills.find(skill => skill.id === id)
    if (!skill && !this.hidden.has(id)) throw new NamedApiError('not_found', '未找到该技能', 404)
    const next = new Set(this.hidden)
    if (hidden) next.add(id); else next.delete(id)
    mkdirSync(this.config.customRoot, { recursive: true })
    writeFileSync(this.hiddenPath + '.tmp', JSON.stringify({ version: 1, hidden: [...next].sort() }) + '\n', { encoding: 'utf8', mode: 0o600 })
    renameSync(this.hiddenPath + '.tmp', this.hiddenPath)
    this.hidden = next
    const current = this.skills.find(skill => skill.id === id)
    if (current) {
      if (hidden) current.hidden = true; else delete current.hidden
    }
  }

  diagnostics() {
    const roots = this.roots()
    return {
      enabled: roots.length > 0 || this.skills.length > 0,
      roots,
      skills: this.skills.filter((skill) => !skill.id.startsWith('juscite-method-')),
      validationErrors: [...this.validationErrors],
    }
  }

  search(input = {}) {
    const query = input.query?.trim() ?? ''
    const limit = clampLimit(input.limit)
    const lowerQuery = query.toLowerCase()
    const queryTerms = tokenizeForSkillMatch(query)
    // A0044（P12-W01）：隐藏技能不进 search 结果（load() 不看 hidden——显式
    // ID 仍可加载；本过滤只影响列表/检索面）。
    const matches = this.skills.filter(skill => skill.enabled !== false && !this.hidden.has(skill.id) && !skill.id.startsWith('juscite-method-'))
      .map((skill) => {
        const explicit = query ? explicitSkillMention(skill, query) : undefined
        if (explicit) return skillSearchResult(skill, 1_000 + skill.priority, explicit)
        const command = query
          ? skill.triggers.commands.find((candidate) => lowerQuery.includes(candidate.toLowerCase()))
          : undefined
        if (command) return skillSearchResult(skill, 900 + skill.priority, `command:${command}`)
        const pattern = query ? skill.triggers.promptPatterns.find((candidate) => safePatternMatches(candidate, query)) : undefined
        if (pattern) return skillSearchResult(skill, 500 + skill.priority, `pattern:${pattern}`)
        const keywordScore = scoreKeywordMatch(skill.keywords, queryTerms, lowerQuery)
        if (keywordScore > 0) return skillSearchResult(skill, 100 + keywordScore + skill.priority, 'keywords')
        if (!query) return skillSearchResult(skill, skill.priority, 'list')
        return null
      })
      .filter((match) => match !== null)
      .sort(compareSkillSearchResults)
    return matches.slice(0, limit)
  }

  load(skillId, includeDisabled = false, allowManaged = false) {
    const normalized = slug(skillId)
    // 插件限定 id（`server:skill`）可能从 connector 目录漏入；只收末段，绝
    // 不模糊匹配
    const terminalId = slug(skillId.split(':').filter(Boolean).at(-1) ?? '')
    return this.skills.find(
      (candidate) => (includeDisabled || candidate.enabled !== false) && (allowManaged || !candidate.id.startsWith('juscite-method-')) && (candidate.id === normalized || candidate.id === skillId || (terminalId.length > 0 && candidate.id === terminalId)),
    )
  }

  /** load_skill 交给模型的指令文本（原 instructionsOf 形状：身份/根/执行契约/
   * entry；逐字节同 runtime 版）。 */
  instructionsOf(skill, activation = DEFAULT_INSTRUCTION_SEARCH) {
    return [
      `Active Skill: ${skill.name} (${skill.id})`,
      `Skill source: ${skill.source === 'native' ? 'Juscite native' : 'supplemental fallback'}`,
      `Activation: ${activation}`,
      `Skill root (resolve all relative Skill paths here; never guess ~/.juscite/skills): ${skill.root}`,
      SKILL_EXECUTION_CONTRACT,
      skill.description ? `Description: ${skill.description}` : '',
      skill.allowedTools.length ? `Allowed tools: ${skill.allowedTools.join(', ')}` : '',
      skill.assets.length ? `Assets:\n${skill.assets.map((asset) => `- ${asset}`).join('\n')}` : '',
      skill.entry,
    ]
      .filter(Boolean)
      .join('\n\n')
  }

  /** P13-W45（A0917）：installFromPath 的可选阶段回调包装——异常路径统一
   * onStage('failed', error) 后原样重抛；原有安装算法零改动（见 #installFromPath）。 */
  async installFromPath(sourcePath, overwrite = false, onStage) {
    try {
      return await this.#installFromPath(sourcePath, overwrite, onStage)
    } catch (error) {
      onStage?.('failed', error)
      throw error
    }
  }

  /** PIT #70 stage-verify-replace 安装（原 installFromPath 同款：渠道声明契约
   * 前置 + PIT #49 源/暂存双 containment + 整目录换装 + 回滚；覆盖=整目录替换
   * 而非两版并档）。P13-W45：第三参 onStage 在既有五个节点各回写一次阶段；
   * 重复显示名（A0700 b 条）对已装/市场清单具名拒——排除本次要覆盖的同号包。 */
  async #installFromPath(sourcePath, overwrite, onStage) {
    const resolvedSource = resolve(sourcePath)
    if (!(await isSkillDirectory(resolvedSource))) {
      throw new Error(`Source path is not a valid skill directory: ${resolvedSource}`)
    }
    await assertInstallChannelDeclaration(resolvedSource)
    // PIT #49 (RV-02)：复制任何东西之前先对源包验 entry/assets containment——
    // 逃逸 entry 在此拒绝（fail-closed），用户根永不物化不安全包；安全检查先于
    // 命名卫生检查（A0700 不变量在其后，probe-49 拒装语义原序保留）。
    const sourceManifest = parseSkillManifest(resolvedSource)
    if (sourceManifest) {
      assertInsideSkillRoot(resolvedSource, sourceManifest.entry, 'entry')
      for (const asset of sourceManifest.assets) assertInsideSkillRoot(resolvedSource, asset, 'asset')
      // P13-W45（A0700）：命名不变量 + 显示名与已装/市场清单撞车具名拒（排除同号替换）
      assertManifestNaming(resolvedSource, sourceManifest)
      await this.ensureLoaded()
      assertNoDuplicateDisplayName(sourceManifest.name, this.skills, slug(sourceManifest.id ?? sourceManifest.name))
    } else {
      assertManifestNaming(resolvedSource, sourceManifest)
    }
    const skillName = basename(resolvedSource)
    const userSkillRoot = resolve(this.config.userSkillRoot)
    const targetPath = join(userSkillRoot, skillName)
    if (this.config.managedMethodRoot && existsSync(join(this.config.managedMethodRoot, skillName, 'manifest.json'))) {
      const installed = JSON.parse(readFileSync(join(this.config.managedMethodRoot, skillName, 'manifest.json'), 'utf8'))
      if (installed.assetType) throw new NamedApiError('asset_managed', '不可覆盖已管理的方法资产', 409)
    }
    if (existsSync(targetPath) && !overwrite) {
      throw new Error(`Skill '${skillName}' is already installed. Use overwrite: true to replace it.`)
    }
    onStage?.('staging')
    await mkdir(userSkillRoot, { recursive: true })
    const stagingBase = await mkdtemp(join(userSkillRoot, '.install-staging-'))
    const stagedPath = join(stagingBase, skillName)
    try {
      await cp(resolvedSource, stagedPath, {
        recursive: true,
        force: true,
        filter: (src) => {
          const rel = src.slice(resolvedSource.length + 1)
          if (!rel) return true
          const top = rel.split(/[/\\]/)[0]
          return !['.git', '.venv', '__pycache__', 'node_modules', '.DS_Store'].includes(top ?? '')
        },
      })
      // 对暂存包（真正会替换目标的字节）跑与源检查相同的清单+containment 契约；
      // 验证失败保旧包原样（fail-closed——尚未 rename 任何东西）
      onStage?.('validating')
      const stagedManifest = readSkillManifest(stagedPath)
      if (stagedManifest) {
        assertInsideSkillRoot(stagedPath, stagedManifest.entry, 'entry')
        for (const asset of stagedManifest.assets) assertInsideSkillRoot(stagedPath, asset, 'asset')
      }
      // P02-W56（U0110/U0101）：assets 校验接 assets.js（manifest 与 legacy 包都过）
      // ——.docx 成员最小 ZIP 校验（假 ZIP/缺 document.xml 具名拒绝，fail-closed
      // 不换装）；SKILL.md 引用对账出报告：引用未在包内报文件名走一条具名 stderr
      // （跨包/外仓引用合法形态→报告不拒装，装/不装由调用方按报告决定）。
      const assetReport = validateSkillPackage(packageFilesForValidation(stagedPath))
      if (assetReport.unresolved.length > 0) {
        process.stderr.write(`[juscite-skills] install ${skillName}: ${assetReport.unresolved.length} 个引用不在包内：${assetReport.unresolved.map((row) => row.file).join(', ')}\n`)
      }
      // K0279（P12-W01）：legacy 包（只有 SKILL.md 无 skill.json）在暂存目录
      // 生成非空显式命令 triggers 的 skill.json（保 frontmatter id/task_id）；
      // stagedPath 已带 skill.json 的包一个字节不改。
      if (!existsSync(join(stagedPath, 'skill.json')) && existsSync(join(stagedPath, 'SKILL.md'))) {
        const entry = readFileSync(join(stagedPath, 'SKILL.md'), 'utf8')
        const frontmatter = readFrontmatter(entry)
        const folderName = basename(stagedPath)
        const legacyId = frontmatter.id || frontmatter.taskId || folderName
        writeFileSync(join(stagedPath, 'skill.json'), `${JSON.stringify({
          name: frontmatter.name || folderName,
          id: legacyId,
          entry: 'SKILL.md',
          version: 'legacy',
          triggers: { commands: ['/' + legacyId], promptPatterns: [], fileTypes: [] },
          allowedTools: [],
          assets: [],
          priority: 0,
        }, null, 2)}\n`, 'utf8')
      }
    } catch (error) {
      // 换装前失败（暂存拷贝或暂存验证）：staging 无珍贵物——清场不掩具名错误
      // （maxRetries：新拷文件被 Windows 索引器/AV 瞬态锁——本机实测，一次
      // EBUSY 不得败清场）
      await rm(stagingBase, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch((cleanupError) => {
        throw new Error(`${errorMessage(error)} (staging cleanup also failed: ${errorMessage(cleanupError)})`)
      })
      throw error
    }
    // 换装阶段：整目录 rename（同卷——staging 在用户根内）。rename-away 失败
    // 保旧包原样；备份已建后的 replace 失败故意留下 staging：回滚也失败时它
    // 是旧包唯一幸存副本（点目录永不被扫描）。
    onStage?.('replacing')
    if (existsSync(targetPath)) {
      const backupPath = join(stagingBase, `${skillName}.previous`)
      try {
        await rename(targetPath, backupPath)
      } catch (error) {
        await rm(stagingBase, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch((cleanupError) => {
          throw new Error(`${errorMessage(error)} (staging cleanup also failed: ${errorMessage(cleanupError)})`)
        })
        throw error
      }
      let replaced = false
      try {
        await rename(stagedPath, targetPath)
        replaced = true
      } catch (replaceError) {
        // K0202 呼应（P12-W01）：rename 失败保持现回滚逻辑（backup 复制回
        // targetPath）；回滚本身也失败时具名报错，注明旧包备份仍在 backup 路径。
        try {
          await rename(backupPath, targetPath)
        } catch (rollbackError) {
          throw new Error(`${errorMessage(replaceError)}（回滚失败，旧包备份保留在 ${backupPath}：${errorMessage(rollbackError)}）`)
        }
        throw replaceError
      }
    } else {
      await rename(stagedPath, targetPath)
    }
    // 成功：staging（仍持有备份副本）已是垃圾——丢弃（同失败路瞬态锁重试纪律）
    await rm(stagingBase, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    if (!this.config.roots.includes(userSkillRoot)) this.config.roots.push(userSkillRoot)
    onStage?.('refreshing')
    await this.refresh()
    onStage?.('completed')
    return { skillName, sourcePath: resolvedSource, targetPath, userSkillRoot }
  }
}

/** 每 skill 摘要形状（原 summaryOf：诊断逐技能摘要 + priority——D2 工单点名的
 * 列表面 manifest 元数据）。A0044（P12-W01）：hidden 标记随摘要透传（面板
 * 「查看隐藏」开关消费；列表过滤在 search()/matchSkills() 侧，diagnostics 不滤）。 */
export function summaryOf(skill) {
  return {
    id: skill.id,
    name: skill.name,
    ...(skill.enabled === false ? { enabled: false } : {}),
    ...(skill.hidden === true ? { hidden: true } : {}),
    ...(skill.description ? { description: skill.description } : {}),
    version: skill.version,
    root: skill.root,
    legacy: skill.legacy,
    source: skill.source,
    // P12-W02（A0649/A0647）：Mike 来源元数据透传（缺省 undefined 不造默认值）。
    ...(skill.sourceVersion !== undefined ? { sourceVersion: skill.sourceVersion } : {}),
    ...(skill.availability !== undefined ? { availability: skill.availability } : {}),
    triggers: {
      commands: [...skill.triggers.commands],
      promptPatterns: [...skill.triggers.promptPatterns],
      fileTypes: [...skill.triggers.fileTypes],
    },
    allowedTools: [...skill.allowedTools],
    priority: skill.priority,
  }
}

/** D2 详情面：summary + entry 落点 + 打包 asset 路径（壳自读技能文件，正文
 * 不上线）。 */
export function detailOf(skill) {
  return { ...summaryOf(skill), entryPath: skill.entryPath, assets: [...skill.assets] }
}

/** 降级列表形状（原 listSkills fallback：运行时无技能面——lastActivations 留在
 * 契约内）。 */
export const DEGRADED_LIST = {
  enabled: false,
  roots: [],
  skills: [],
  validationErrors: [],
  lastActivations: [],
}

// ---------------------------------------------------------------------------
// D3 技能注入（skill-injection.ts 逐函数移植）
// ---------------------------------------------------------------------------

export const EMPTY_RESOLUTION = {
  activeSkillIds: [],
  activations: [],
  instructions: [],
  blockedToolNames: [],
  injectedBytes: 0,
  budgetBytes: INSTRUCTION_BUDGET_BYTES,
  skipped: [],
}

function isExplicit(reason) {
  return reason.startsWith('explicit:')
}

function sourceRank(source) {
  return source === 'native' ? 1 : 0
}

/** 原 compareSkillActivations：explicit 先、native 先、分降、id 升——priority
 * 搭每档分（1000/900/500/300/200 + skill.priority）。 */
function compareMatches(a, b) {
  const explicitDifference = Number(isExplicit(b.reason)) - Number(isExplicit(a.reason))
  if (explicitDifference !== 0) return explicitDifference
  const sourceDifference = sourceRank(b.skill.source) - sourceRank(a.skill.source)
  return sourceDifference || b.score - a.score || a.skill.id.localeCompare(b.skill.id)
}

/** prompt / 附件路径中提到的文件类型（原 fileTypesFrom）。 */
function fileTypesFrom(paths, prompt) {
  const out = new Set()
  for (const filePath of paths) {
    const ext = extname(filePath)
    if (ext) out.add(normalizeFileType(ext))
  }
  for (const match of prompt.matchAll(/\.[a-z0-9]+/gi)) out.add(normalizeFileType(match[0] ?? ''))
  return out
}

function normalizeFileType(value) {
  const trimmed = value.trim().toLowerCase()
  return trimmed.startsWith('.') ? trimmed : `.${trimmed}`
}

function foreignLawRequested(prompt) {
  return FOREIGN_LAW_TERMS.test(prompt) || /外国法|国际法|涉外|英美法|美国法|欧盟法|普通法/.test(prompt)
}

/** ② 截断标注：标注随注入块本身——模型读到哪些命中技能被裁、为何被裁，可经
 * load_skill 显式拉取。无截断=空串。 */
function buildTruncationAnnotation(skipped) {
  if (skipped.length === 0) return ''
  const limitPart = skipped.filter((s) => s.reason === 'active-limit').map((s) => s.skillId)
  const budgetPart = skipped.filter((s) => s.reason === 'budget').map((s) => s.skillId)
  const parts = []
  if (limitPart.length > 0) parts.push(`active limit ${ACTIVE_SKILL_LIMIT}: ${limitPart.join(', ')}`)
  if (budgetPart.length > 0) parts.push(`instruction budget ${INSTRUCTION_BUDGET_BYTES} bytes: ${budgetPart.join(', ')}`)
  return `Skill injection truncated (matched skills not injected - ${parts.join('; ')}). Load one explicitly with load_skill if it is needed.`
}

export class SkillsInjector {
  constructor(catalog) {
    this.catalog = catalog
    this.lastActivations = []
    this.lastInjection
  }

  async ready() {
    if (skillsDisabledByConfig()) return
    await this.catalog.ensureLoaded()
  }

  /** 原 lastActivations/lastInjection 可观测（与目录 diagnostics 分立，D2 列表
   * 面形状不动）。 */
  injectorDiagnostics() {
    return {
      lastActivations: [...this.lastActivations],
      ...(this.lastInjection ? { lastInjection: { ...this.lastInjection } } : {}),
    }
  }

  resolveTurn(input) {
    if (skillsDisabledByConfig()) return { ...EMPTY_RESOLUTION }
    // K0183（P12-W01）：注入模式三态前置分流——off 全停；dry 只记 diagnostics
    // 不拼 instructions（activeSkillIds/instructions 保持空、lastActivations 照记，
    // 显式 load_skill 点名照常可读）；on 走原语义。非法 env 值具名抛错不静默回 on。
    const mode = injectionMode()
    if (mode === 'off') return { ...EMPTY_RESOLUTION }
    const matches = this.matchSkills(input.prompt, input.filePaths ?? [], input.managedMethods ?? [])
    if (mode === 'dry') {
      const activations = matches.slice(0, ACTIVE_SKILL_LIMIT).map(({ skill, reason, score }) => ({ skillId: skill.id, reason, score }))
      this.lastActivations = activations
      this.lastInjection = { activeSkillIds: [], injectedBytes: 0, budgetBytes: INSTRUCTION_BUDGET_BYTES, blockedToolNames: [] }
      return { ...EMPTY_RESOLUTION, activations }
    }
    // P04-W13（A1225）：无显式/触发命中时查询案型→技能映射推荐；绝不冒充已激活/已完成分析，
    // 沿用 EMPTY_RESOLUTION 既有字段（activations=推荐已装ID，skipped=missing_recommended 缺项）。
    if (matches.length === 0) {
      const enabledIds = this.catalog.diagnostics().skills
        .filter((s) => s.enabled !== false && s.hidden !== true)
        .map((s) => s.id)
      const rec = recommendedSkillsForCaseType(input.prompt, {
        installedIds: enabledIds,
        ...(input.caseTypeSkillMap ? { map: input.caseTypeSkillMap } : {}),
      })
      if (rec.configured) {
        const activations = rec.skills.map((skillId) => ({
          skillId,
          reason: `case_type_recommend:${rec.classification}`,
          score: 100,
        }))
        const skipped = rec.missing.map((skillId) => ({
          skillId,
          reason: 'missing_recommended',
          score: 0,
          detail: rec.installHint,
        }))
        this.lastActivations = activations
        this.lastInjection = { activeSkillIds: [], injectedBytes: 0, budgetBytes: INSTRUCTION_BUDGET_BYTES, blockedToolNames: [] }
        return { ...EMPTY_RESOLUTION, activations, skipped }
      }
      this.lastActivations = []
      this.lastInjection = { activeSkillIds: [], injectedBytes: 0, budgetBytes: INSTRUCTION_BUDGET_BYTES, blockedToolNames: [] }
      return { ...EMPTY_RESOLUTION }
    }
    // ② 活动上限 3：priority 序前 3 注入；其余记截断（下文标注，绝不静默丢）。
    const active = matches.slice(0, ACTIVE_SKILL_LIMIT)
    const truncated = matches.slice(ACTIVE_SKILL_LIMIT).map((m) => ({ skillId: m.skill.id, reason: 'active-limit', score: m.score }))

    const instructions = []
    const activeSkillIds = []
    const allowed = new Set()
    let injectedBytes = 0
    for (const match of active) {
      const text = this.catalog.instructionsOf(match.skill, match.reason)
      const bytes = Buffer.byteLength(text, 'utf8')
      // ② 注入预算 24KB：超预算按优先级截断（循环保先到=高优先）并标注。
      if (injectedBytes + bytes > INSTRUCTION_BUDGET_BYTES) {
        truncated.push({ skillId: match.skill.id, reason: 'budget', score: match.score })
        continue
      }
      activeSkillIds.push(match.skill.id)
      instructions.push(text)
      injectedBytes += bytes
      for (const tool of match.skill.allowedTools) allowed.add(tool)
    }
    const allowedToolNames = allowed.size > 0 ? [...allowed].sort() : undefined
    // 原 blockedToolsFor：注入未开的目录级 allowedTools——纯诊断面，绝不做
    // 内核拒绝判定
    const blockedToolNames = !allowedToolNames
      ? []
      : [...new Set(this.catalog.diagnostics().skills.filter(skill => skill.enabled !== false).flatMap((skill) => skill.allowedTools))]
          .filter((tool) => !allowed.has(tool))
          .sort()

    const injectionText = instructions.length > 0
      ? [...instructions, buildTruncationAnnotation(truncated)].filter(Boolean).join('\n\n')
      : undefined

    this.lastActivations = active.map(({ skill, reason, score }) => ({ skillId: skill.id, reason, score }))
    this.lastInjection = {
      activeSkillIds,
      injectedBytes,
      budgetBytes: INSTRUCTION_BUDGET_BYTES,
      blockedToolNames,
    }
    return {
      activeSkillIds,
      activations: this.lastActivations,
      instructions,
      ...(injectionText ? { injectionText } : {}),
      ...(allowedToolNames ? { allowedToolNames } : {}),
      blockedToolNames,
      injectedBytes,
      budgetBytes: INSTRUCTION_BUDGET_BYTES,
      skipped: truncated,
    }
  }

  /** 原 matchSkills（激活语义——command 此处是前缀匹配，不同于 search_skills
   * 的子字串面）。关键词自动激活被 autoActivateUserSkills=true 门住；本仓配置
   * 面无此旗，忠实缺省 = SUPPLEMENTAL 仅显式（installed 技能不能在回合开始
   * 抢占内建执行器；泛关键词注入防线保持原闭位），死关键词分支不随迁。 */
  matchSkills(prompt, filePaths, managedMethods = []) {
    if (!prompt) return []
    // A0044（P12-W01）：隐藏技能不参与自动匹配（显式点名 load_skill 不受限——
    // load() 不看 hidden）。
    const skills = [...this.catalog.diagnostics().skills, ...managedMethods].filter(skill => skill.enabled !== false && skill.hidden !== true)
    if (skills.length === 0) return []
    const lowerPrompt = prompt.toLowerCase()
    const fileTypes = fileTypesFrom(filePaths, prompt)
    const matches = []
    const foreignRequested = foreignLawRequested(prompt)
    for (const skill of skills) {
      if (skill.foreignLawOnly && !foreignRequested) {
        if (!explicitSkillMention(skill, prompt)) continue
      }
      const explicit = explicitSkillMention(skill, prompt)
      if (explicit) {
        matches.push({ skill, reason: explicit, score: 1_000 + skill.priority })
        continue
      }
      if (skill.source === 'supplemental') continue
      if (prompt.includes('<inline_document_response>') && skill.id === 'legal-document-formatting') continue
      const command = skill.triggers.commands.find((candidate) => lowerPrompt.startsWith(candidate.toLowerCase()))
      if (command) {
        matches.push({ skill, reason: `command:${command}`, score: 900 + skill.priority })
        continue
      }
      const pattern = skill.triggers.promptPatterns.find((candidate) => safePatternMatches(candidate, prompt))
      if (pattern) {
        matches.push({ skill, reason: `pattern:${pattern}`, score: 500 + skill.priority })
        continue
      }
      const fileType = skill.triggers.fileTypes.find((candidate) => fileTypes.has(normalizeFileType(candidate)))
      if (fileType) {
        matches.push({ skill, reason: `fileType:${fileType}`, score: 300 + skill.priority })
      }
    }
    return matches.sort(compareMatches)
  }
}

// ---------------------------------------------------------------------------
// M13 自定义技能箱（skills-custombin.ts 移植；磁盘即数据面，无 DB）
// ---------------------------------------------------------------------------

/** 路径守卫（磁盘目录名闸）。 */
export function assertSafeSkillId(id) {
  if (typeof id !== 'string' || !SKILL_ID_RE.test(id)) {
    throw new NamedApiError('validation_error', `skill id must match ${String(SKILL_ID_RE)} (path-guard; got ${JSON.stringify(id)})`, 400)
  }
  return id
}

export class SkillsCustomBin {
  constructor(customRoot, trashRoot) {
    this.customRoot = customRoot
    this.trashRoot = trashRoot
    mkdirSync(customRoot, { recursive: true })
    mkdirSync(trashRoot, { recursive: true })
  }

  save(input) {
    const id = assertSafeSkillId(input.id)
    const dir = join(this.customRoot, id)
    if (existsSync(dir)) {
      throw new NamedApiError('conflict', `custom skill already exists: ${id}`, 409)
    }
    mkdirSync(dir, { recursive: true })
    const meta = { id, title: input.title, createdAt: Date.now() }
    writeFileSync(join(dir, 'SKILL.md'), input.content, 'utf8')
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify(meta, null, 2), 'utf8')
    return meta
  }

  list() {
    const out = []
    for (const entry of readdirSync(this.customRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const mf = join(this.customRoot, entry.name, 'manifest.json')
      if (!existsSync(mf)) continue
      try {
        const doc = JSON.parse(readFileSync(mf, 'utf8'))
        out.push({ id: doc.id, title: doc.title, createdAt: doc.createdAt })
      } catch {
        out.push({ id: entry.name, title: '<unparseable manifest>', createdAt: 0 })
      }
    }
    out.sort((a, b) => a.createdAt - b.createdAt)
    return out
  }

  /** 删除入回收站：目录改名 <id>.<deletedAt> 移入 trashRoot（可恢复）。 */
  deleteToTrash(id) {
    assertSafeSkillId(id)
    const dir = join(this.customRoot, id)
    if (!existsSync(dir)) {
      throw new NamedApiError('not_found', `custom skill not found: ${id}`, 404)
    }
    const trashEntry = `${id}.${Date.now()}`
    renameSync(dir, join(this.trashRoot, trashEntry))
    return { id, trashEntry }
  }

  /** 从回收站恢复：<id>.* 唯一命中才恢复（多版本歧义 → 409 拒绝不猜）。 */
  restore(id) {
    assertSafeSkillId(id)
    const dir = join(this.customRoot, id)
    if (existsSync(dir)) {
      throw new NamedApiError('conflict', `custom skill already exists in custom root: ${id}`, 409)
    }
    const candidates = readdirSync(this.trashRoot).filter((n) => n === id || n.startsWith(`${id}.`))
    if (candidates.length === 0) {
      throw new NamedApiError('not_found', `custom skill not found in trash: ${id}`, 404)
    }
    if (candidates.length > 1) {
      throw new NamedApiError('conflict', `ambiguous trash entries for ${id}: ${candidates.join(', ')}`, 409)
    }
    renameSync(join(this.trashRoot, candidates[0]), dir)
    const mf = join(dir, 'manifest.json')
    const meta = existsSync(mf) ? JSON.parse(readFileSync(mf, 'utf8')) : { id, title: '<no manifest>', createdAt: 0 }
    return meta
  }

  /** 回收站条目（可观测性；探针断言用）。 */
  trashList() {
    return readdirSync(this.trashRoot).sort()
  }
}

// ---------------------------------------------------------------------------
// 技能资源三读面原语（firstparty list/read/search_skill_resources 执行器同源；
// 树走查上限 200/深 5、512KB 读帽、检索 20 命中带摘录——runtime 原值逐一对应）
// ---------------------------------------------------------------------------

const SKILL_WALK_CAP = 200

function walkFiles(root, dir, depth) {
  if (depth > 5) return []
  const out = []
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const item of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (out.length >= SKILL_WALK_CAP) break
    const abs = join(dir, item.name)
    if (item.isDirectory()) out.push(...walkFiles(root, abs, depth + 1))
    else if (item.isFile()) out.push(abs.slice(root.length + 1).replaceAll('\\', '/'))
  }
  return out
}

/** 词法 containment（runtime server/path-guard.ts resolveUnderRoot 同判口径）：
 * 相对路径（或根内绝对路径）落在受管根内才放行。 */
export function resolveUnderRoot(root, relPath) {
  if (relPath.includes('\0')) return { ok: false, reason: 'path contains NUL byte' }
  const cleanRoot = resolve(root)
  const abs = normalize(isAbsolute(relPath) ? resolve(relPath) : join(cleanRoot, relPath))
  const rel = relative(cleanRoot, abs)
  if (rel.startsWith('..') || isAbsolute(rel)) {
    return { ok: false, reason: `path escapes the managed root (resolved to ${abs})` }
  }
  return { ok: true, abs }
}

// ---------------------------------------------------------------------------
// 服务组装
// ---------------------------------------------------------------------------

export function createSkillsCatalogService(config = {}) {
  const locations = resolveCatalogLocations(config)
  const catalog = new SkillsCatalog(locations)
  const injector = new SkillsInjector(catalog)
  const bin = new SkillsCustomBin(locations.customRoot, locations.trashRoot)
  // 模块装配期预热（fire-and-forget，无条件同原 server/skills.ts 模块初始化）：
  // capability 面永不等待加载（非阻塞姿态；显式面才 await ensureLoaded）。
  void catalog.ensureLoaded().catch(() => {})
  return { catalog, injector, bin, locations }
}

/** 列表体（原 listBody：loaded catalog 之上的成功形状）。 */
function listBody(diag) {
  return {
    enabled: diag.enabled,
    roots: diag.roots,
    skills: diag.skills.map(summaryOf),
    validationErrors: diag.validationErrors,
  }
}

/** capabilities.skills 块（原 skillsCapabilityState 形状；非阻塞——永不等待
 * 首次加载，冷读显 unavailable 'skill catalog still loading'）。 */
export function capabilityStateOf(service) {
  if (skillsDisabledByConfig()) {
    return { status: 'disabled', enabled: false, available: false, reason: 'Skills are disabled by config', configuredRoots: 0, discoveredSkills: 0 }
  }
  const diag = service.catalog.diagnostics()
  const configuredRoots = diag.roots.length
  const discoveredSkills = diag.skills.length
  if (configuredRoots === 0) {
    return { status: 'disabled', enabled: false, available: false, reason: 'Skills are disabled by config', configuredRoots, discoveredSkills }
  }
  if (discoveredSkills > 0) {
    return { status: 'available', enabled: true, available: true, configuredRoots, discoveredSkills }
  }
  return { status: 'unavailable', enabled: true, available: false, reason: 'skill catalog still loading', configuredRoots, discoveredSkills }
}

/** /v1/runtime/tools 的 skills 块（原 skillsToolDiagnosticsFace：enabled/roots/
 * skills/validationErrors/lastActivations/lastInjection）。 */
export function toolDiagnosticsOf(service) {
  if (skillsDisabledByConfig()) {
    return { enabled: false, roots: [], skills: [], validationErrors: [], lastActivations: [] }
  }
  const diag = service.catalog.diagnostics()
  const injector = service.injector.injectorDiagnostics()
  return {
    enabled: diag.enabled,
    roots: diag.roots,
    skills: diag.skills.map(summaryOf),
    validationErrors: diag.validationErrors,
    lastActivations: injector.lastActivations,
    ...(injector.lastInjection ? { lastInjection: injector.lastInjection } : {}),
  }
}

/** 工具目录变更回环（旧跨进程通知的同名同义面；fail-soft——技能变更已持久在
 * 盘，通知打嗝不败工具本体，一条具名 stderr）。 */
async function notifyCatalogChanged(trigger, ctx = {}) {
  try {
    const base = (process.env.JUSCITE_RUNTIME_URL ?? '').trim()
    if (base === '') {
      process.stderr.write(`[juscite-skills] tool-catalog changed notification skipped for ${trigger} (JUSCITE_RUNTIME_URL unset)\n`)
      return
    }
    const headers = { 'content-type': 'application/json' }
    const token = (process.env.JUSCITE_RUNTIME_TOKEN ?? '').trim()
    if (token !== '') headers.authorization = `Bearer ${token}`
    const res = await fetch(`${base}/v1/runtime/tool-catalog/changed`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ trigger, ...(ctx.threadId ? { threadId: ctx.threadId } : {}), ...(ctx.turnId ? { turnId: ctx.turnId } : {}) }),
      signal: AbortSignal.timeout(10_000),
    })
    if (res.status !== 200) {
      process.stderr.write(`[juscite-skills] tool-catalog changed notification refused for ${trigger} (${res.status})\n`)
    }
  } catch (err) {
    process.stderr.write(`[juscite-skills] tool-catalog changed notification skipped for ${trigger} (${err instanceof Error ? err.message : String(err)})\n`)
  }
}

// ---------------------------------------------------------------------------
// G2 exact 路由（13 条；{error} 裸面与 {code,message} 具名面各随其原路形）
// ---------------------------------------------------------------------------

export function mountCatalogFace(ctx, service, json) {
  // 路由包裹：handler 回 JSON 可裸对象（包成 200 Response）或现成 Response
  // （原路非 200 {error} 裸面——503/400 原样透传，字段不二次包裹）；
  // NamedApiError → {code,message,details?} + 对应 status（runtime 分派器
  // 序列化同形）；未预期异常 → 500 internal_error（不吞栈，message 原文回显）。
  const route = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-skills-catalog${path}`,
    methods,
    requestBody: 'buffered',
    fetch: async (request) => {
      try {
        const out = await handler(request)
        return out instanceof Response ? out : json(out)
      } catch (error) {
        if (error instanceof NamedApiError) {
          return json({ code: error.code, message: error.message, ...(error.details !== undefined ? { details: error.details } : {}) }, error.status)
        }
        return json({ code: 'internal_error', message: error instanceof Error ? error.message : String(error) }, 500)
      }
    },
  }), `juscite-skills: /api/juscite-skills-catalog${path}`)

  const readBody = async (request) => {
    if (request.method === 'GET' || request.method === 'HEAD') return undefined
    const text = await request.text()
    if (text === '') return undefined
    try {
      return JSON.parse(text)
    } catch {
      return undefined
    }
  }

  const queryOf = (request) => new URL(request.url).searchParams

  // GET /list（原 GET /v1/skills）：loaded catalog 列表体；关面降级形状
  // （DEGRADED_LIST 含 lastActivations——原契约字段保留）。
  route('/list', ['GET', 'HEAD'], async () => {
    if (skillsDisabledByConfig()) return { ...DEGRADED_LIST }
    await service.catalog.ensureLoaded()
    return listBody(service.catalog.diagnostics())
  })

  // POST /refresh（原 POST /v1/skills/refresh）：重扫后同列表体；关面 503。
  // B7 工具目录变更：本路由重扫后经回环通知 runtime 指纹面（原 HTTP 面的
  // toolCatalog.sync 进程内直呼，随过渡件退役改回环既有面；runtime 侧重扫缝
  // 走 ?notify=0 无通知变体=通知↔重扫不互递归）。原面无线程归属 → 通知亦无
  // 线程（monitor 落 latest 线程，语义同前）。
  route('/refresh', ['POST'], async (request) => {
    if (skillsDisabledByConfig()) return json({ error: 'Skill refresh is not available' }, 503)
    const notify = new URL(request.url).searchParams.get('notify') !== '0'
    await service.catalog.refresh()
    if (notify) await notifyCatalogChanged('refresh_skills')
    return listBody(service.catalog.diagnostics())
  })

  // POST /install（原 POST /v1/skills/install）：{source_path, overwrite?} →
  // 安装后新列表体；关面 503；坏体/缺 source_path/拒装 = 400 {error}（绝不 500）。
  route('/install', ['POST'], async (request) => {
    if (skillsDisabledByConfig()) return json({ error: 'Skill installation is not available' }, 503)
    const body = await readBody(request)
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      return json({ error: 'Invalid JSON body' }, 400)
    }
    const sourcePath = typeof body.source_path === 'string' ? body.source_path.trim() : ''
    if (!sourcePath) {
      return json({ error: 'source_path is required' }, 400)
    }
    const overwrite = body.overwrite === true
    try {
      await service.catalog.installFromPath(resolve(sourcePath), overwrite)
    } catch (err) {
      return json({ error: String(err?.message ?? err) }, 400)
    }
    await notifyCatalogChanged('install_skill')
    return listBody(service.catalog.diagnostics())
  })

  // GET /detail?id=（原 GET /v1/skills/:id）：全清单条目（D2 详情面）或 404
  // not_found（{code,message} 与 runtime 分派器序列化同形）。
  route('/detail', ['GET', 'HEAD'], async (request) => {
    const id = queryOf(request).get('id') ?? ''
    if (skillsDisabledByConfig()) throw new NamedApiError('not_found', `skill ${id} not found`, 404)
    await service.catalog.ensureLoaded()
    const allowed = await managedMethodActive(id, request.headers)
    const skill = allowed && service.catalog.load(id, true, allowed)
    if (!skill) throw new NamedApiError('not_found', `skill ${id} not found`, 404)
    return detailOf(skill)
  })

  // GET /state（原 capabilities.skills 块；非阻塞——永不等待首载）。
  route('/state', ['GET', 'HEAD'], async () => capabilityStateOf(service))
  route('/activation', ['POST'], async request => {
    const input = await request.json()
    // K0183（P12-W01）：同一面新增 {mode} 字段——on|dry|off 注入模式（面板
    // 「注入模式」下拉消费）；非法值经 injectionMode 具名报错，不静默回 on
    // （injectionMode 读 env 对象，这里把请求值包成同名 env 键传入同一解析）。
    if (input !== null && typeof input === 'object' && typeof input.mode === 'string') {
      process.env.JUSCITE_SKILL_INJECTION = injectionMode({ JUSCITE_SKILL_INJECTION: input.mode })
    }
    if (typeof input?.id !== 'string' || typeof input?.enabled !== 'boolean') {
      if (input !== null && typeof input === 'object' && input.mode !== undefined) {
        await service.catalog.ensureLoaded()
        return listBody(service.catalog.diagnostics())
      }
      throw new NamedApiError('validation_error', '请提供技能编号与启用状态', 400)
    }
    await service.catalog.ensureLoaded()
    if (service.guardAsset) await service.guardAsset(input.id, input.enabled, ctx.connection.requestHeaders?.()??request.headers, request.signal)
    else service.catalog.setEnabled(input.id, input.enabled)
    await notifyCatalogChanged('refresh_skills')
    return listBody(service.catalog.diagnostics())
  })
  // #148/#164: storage owners publish resolved locations, never model settings.
  route('/backup-scope', ['GET', 'HEAD'], async () => ({
    ok: true,
    directories: {
      ...(service.ownedSkillDirectories ?? {}),
      user: service.locations.userSkillRoot,
      custom: service.locations.customRoot,
      trash: service.locations.trashRoot,
    },
  }))

  // GET /diagnostics（原 /v1/runtime/tools skills 块；await 首载）。
  route('/diagnostics', ['GET', 'HEAD'], async () => {
    await service.catalog.ensureLoaded()
    return toolDiagnosticsOf(service)
  })

  // POST /resolve-turn（D3 注入面；runtime 委托桥消费——每次会话回合的
  // 触发匹配+注入决策 JSON 原样）。
  route('/resolve-turn', ['POST'], async (request) => {
    const body = (await readBody(request)) ?? {}
    await service.injector.ready()
    const prompt = typeof body.prompt === 'string' ? body.prompt : ''
    const selected = new Set(Array.from(prompt.toLowerCase().matchAll(/(?:\$|@|\/skill:)(juscite-method-[a-f0-9]{24})\b/g), (match) => match[1]))
    const managedMethods = []
    for (const id of selected) {
      const skill = service.catalog.load(id, false, true)
      if (skill && await managedMethodActive(id, request.headers)) managedMethods.push(skill)
    }
    return service.injector.resolveTurn({ prompt, managedMethods, filePaths: Array.isArray(body.filePaths) ? body.filePaths : [] })
  })

  // 技能资源三读面（firstparty list/read/search_skill_resources 执行器重锚）。
  route('/resources', ['GET', 'HEAD'], async (request) => {
    await service.catalog.ensureLoaded()
    const key = queryOf(request).get('skill') ?? ''
    const skill = service.catalog.diagnostics().skills.find((entry) => entry.enabled !== false && (entry.id === key || entry.name === key))
    if (!skill) return json({ error: `skill not found: ${key}` }, 200)
    const files = walkFiles(skill.root, skill.root, 0)
    return { skillId: skill.id, root: skill.root, files, count: files.length }
  })

  route('/resource', ['GET', 'HEAD'], async (request) => {
    await service.catalog.ensureLoaded()
    const key = queryOf(request).get('skill') ?? ''
    const relPath = queryOf(request).get('path') ?? ''
    const skill = service.catalog.diagnostics().skills.find((entry) => entry.enabled !== false && (entry.id === key || entry.name === key))
    if (!skill) return json({ error: `skill not found: ${key}` }, 200)
    const guarded = resolveUnderRoot(skill.root, relPath)
    if (!guarded.ok) return json({ error: `path escapes the skill root: ${guarded.reason}` }, 200)
    let s
    try {
      s = statSync(guarded.abs)
    } catch {
      return json({ error: `skill resource not found: ${relPath}` }, 200)
    }
    if (!s.isFile()) return json({ error: `skill resource is not a file: ${relPath}` }, 200)
    if (s.size > 512 * 1024) return json({ error: `skill resource exceeds 512KB: ${relPath}` }, 200)
    const content = readFileSync(guarded.abs, 'utf8')
    return { skillId: skill.id, path: relPath, size: s.size, content }
  })

  route('/resources-search', ['POST'], async (request) => {
    await service.catalog.ensureLoaded()
    const body = (await readBody(request)) ?? {}
    const key = typeof body.skillId === 'string' ? body.skillId : ''
    const q = typeof body.query === 'string' ? body.query : ''
    if (!key.trim() || !q.trim()) return json({ error: 'skillId and query are required' }, 200)
    const skill = service.catalog.diagnostics().skills.find((entry) => entry.enabled !== false && (entry.id === key || entry.name === key))
    if (!skill) return json({ error: `skill not found: ${key}` }, 200)
    const needle = q.toLowerCase()
    const hits = []
    for (const rel of walkFiles(skill.root, skill.root, 0)) {
      if (hits.length >= 20) break
      const abs = join(skill.root, rel)
      try {
        if (statSync(abs).size > 512 * 1024) continue
        const text = readFileSync(abs, 'utf8')
        const at = text.toLowerCase().indexOf(needle)
        if (at < 0) continue
        hits.push({ path: rel, snippet: text.slice(Math.max(0, at - 40), at + 120) })
      } catch {
        // 不可读文件跳过（二进制等），不中断检索
      }
    }
    return { skillId: skill.id, query: q, hits, count: hits.length }
  })

  // ---- M13 自定义技能箱（G2 动词路由形状：无路径参数 → body 传 id） ----
  route('/custombin/skills', ['GET', 'HEAD', 'POST'], async (request) => {
    if (request.method === 'POST') {
      const b = (await readBody(request)) ?? {}
      if (!b || typeof b !== 'object' || typeof b.id !== 'string' || typeof b.title !== 'string' || typeof b.content !== 'string' || !b.title.trim() || !b.content.trim()) {
        throw new NamedApiError('validation_error', 'custom skill needs non-empty string id/title/content', 400)
      }
      return service.bin.save({ id: b.id, title: b.title, content: b.content })
    }
    return { skills: service.bin.list(), count: service.bin.list().length }
  })

  route('/custombin/skills/delete', ['POST'], async (request) => {
    const body = (await readBody(request)) ?? {}
    const res = service.bin.deleteToTrash(typeof body.id === 'string' ? body.id : '')
    return { deleted: true, ...res, restoreHint: `POST /api/juscite-skills-catalog/custombin/skills/restore (id=${res.id})` }
  })

  route('/custombin/skills/restore', ['POST'], async (request) => {
    const body = (await readBody(request)) ?? {}
    return service.bin.restore(typeof body.id === 'string' ? body.id : '')
  })
}

// ---------------------------------------------------------------------------
// 四模型工具（EXACT-NAME 出线；名/描述/参数逐字段保持 mcp-server.ts 原定义）
// ---------------------------------------------------------------------------

export function registerCatalogTools(ctx, service) {
  ctx.tools.register(defineTool({
    name: 'search_skills',
    description:
      'Search the skill catalog only after checking Juscite native tools, workflows, and packaged skills and identifying a capability gap. Native skills are preferred; user/project/plugin skills are supplemental fallbacks. Returns concise candidates only; use load_skill to read one selected skill.',
    parameters: {
      query: { type: 'string', description: 'Short description of the current legal or office task.' },
      limit: { type: 'number', description: 'Maximum number of candidate skills to return. Defaults to 20, maximum 100.' },
    },
    policy: 'auto',
    execute: async (args) => {
      await service.catalog.ensureLoaded()
      const query = typeof args.query === 'string' ? args.query : ''
      const limit = typeof args.limit === 'number' ? args.limit : undefined
      const diagnostics = service.catalog.diagnostics()
      return {
        enabled: diagnostics.enabled,
        discoveredSkills: diagnostics.skills.length,
        matches: service.catalog.search({ query, limit }).map((skill) => ({
          id: skill.id,
          name: skill.name,
          ...(skill.description ? { description: skill.description } : {}),
          source: skill.source,
          legacy: skill.legacy,
          score: skill.score,
          reason: skill.reason,
          triggers: skill.triggers,
        })),
        validationErrors: diagnostics.validationErrors,
      }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'load_skill',
    description:
      'Load exactly one selected skill. Prefer a Juscite-native skill; load a supplemental user/project/plugin skill only for a concrete gap the native path cannot satisfy or when the user explicitly requires that named skill.',
    parameters: {
      skill_id: { type: 'string', required: true, description: 'Exact skill id returned by search_skills.' },
    },
    policy: 'auto',
    execute: async (args) => {
      await service.catalog.ensureLoaded()
      const skillId = typeof args.skill_id === 'string' ? args.skill_id.trim() : ''
      // 原 mcp-server ToolError('skill_id is required') 同文案——isError 结果出线
      // （docs tools {output,isError} 宿主约定；throw 会变 500 而非 isError）
      if (!skillId) return { output: { error: 'skill_id is required' }, isError: true }
      const terminal = slug(skillId.split(':').filter(Boolean).at(-1) ?? '')
      const allowed = await managedMethodActive(terminal)
      const skill = allowed && service.catalog.load(skillId, false, allowed)
      if (!skill) {
        const suggestions = service.catalog.search({ query: skillId, limit: 5 }).map((candidate) => ({ id: candidate.id, name: candidate.name }))
        return {
          found: false,
          requestedSkillId: skillId,
          message:
            suggestions.length > 0
              ? 'The requested skill is not installed under that exact id. Use one of the returned ids or continue without it.'
              : 'The requested skill is not installed. Continue with the currently advertised tools instead of retrying the same id.',
          suggestions,
        }
      }
      return {
        id: skill.id,
        name: skill.name,
        ...(skill.description ? { description: skill.description } : {}),
        source: skill.source,
        legacy: skill.legacy,
        allowedTools: skill.allowedTools,
        instructions: service.catalog.instructionsOf(skill),
      }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'refresh_skills',
    description: 'Rescan all configured skill roots and refresh the available skills list. Use after installing or modifying skills manually.',
    parameters: {},
    policy: 'auto',
    execute: async (_args, exec) => {
      const diagnostics = await service.catalog.refresh()
      // B7 工具目录变更：技能集已变——同名同义通知面（旧跨进程回环的同义
      // 进程内回环；fail-soft 一条具名 stderr）
      await notifyCatalogChanged('refresh_skills', { threadId: exec?.threadId, turnId: exec?.turnId })
      return {
        refreshed: true,
        enabled: diagnostics.enabled,
        roots: diagnostics.roots,
        discoveredSkills: diagnostics.skills.length,
        skillNames: diagnostics.skills.map((skill) => skill.name),
        validationErrors: diagnostics.validationErrors,
      }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'install_skill',
    description:
      'Install a skill from a local directory into the Juscite user skills folder (~/.juscite/skills) and make it available immediately. The source directory must contain a SKILL.md or skill.json file.',
    parameters: {
      source_path: { type: 'string', required: true, description: 'Absolute path to a directory containing a skill package (with SKILL.md or skill.json).' },
      overwrite: { type: 'boolean', description: 'If true, overwrite an existing skill with the same name.' },
    },
    policy: 'on-request',
    execute: async (args, exec) => {
      const rawPath = typeof args.source_path === 'string' ? args.source_path.trim() : ''
      // 原 mcp-server ToolError 同文案与拒装语义——isError 结果出线（宿主约定
      // 同上；原执行器 catch ToolError→stdio isError 链，模型可见错误面逐字保持）
      if (!rawPath) return { output: { error: 'source_path is required' }, isError: true }
      let installed
      try {
        installed = await service.catalog.installFromPath(resolve(rawPath), args.overwrite === true)
      } catch (err) {
        return { output: { error: String(err?.message ?? err) }, isError: true }
      }
      const diagnostics = service.catalog.diagnostics()
      // B7 工具目录变更：安装已长技能集——同 refresh 纪律
      await notifyCatalogChanged('install_skill', { threadId: exec?.threadId, turnId: exec?.turnId })
      return {
        installed: true,
        skillName: installed.skillName,
        sourcePath: installed.sourcePath,
        targetPath: installed.targetPath,
        userSkillRoot: installed.userSkillRoot,
        discoveredSkills: diagnostics.skills.length,
        roots: diagnostics.roots,
      }
    },
  }))
}
