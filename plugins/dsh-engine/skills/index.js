/**
 * Juscite skills — Host half（G-㉑ 落地：本地技能包管理）。
 *
 * 旧产品 `legalSkills.ts` 的结论（见 docs/DECISION-SKILLS-MARKET.md）：
 * 技能包本身就是 **SKILL.md + YAML frontmatter**，和 DSH 原生 `skill` 工具同格式；
 * 缺的是「装/卸/导入/自定义/分类/回收站」这一层管理，而不是另一套运行时。
 *
 * 所以本插件只做管理，安装落点就是 DSH 原生扫描的 `$DSH_HOME/skills/<name>/`：
 *
 *   $DSH_HOME/skills/<name>/SKILL.md         DSH 的 `skill` 工具可直接加载
 *   $DSH_HOME/skills/<name>/manifest.json    来源/版本/contentHash/分类
 *   $DSH_HOME/skill-market/<name>/           本地「可安装」包（用户/运营放进来）
 *   $DSH_HOME/skill-trash/<name>--<ts>/      卸载/覆盖前的可恢复副本
 *
 * 不联网：远端目录（旧 OPS_BASE/skills）按决策不做；`skill_catalog` 只合并本地目录。
 *
 * 工具：skill_catalog / skill_get / skill_install / skill_uninstall / skill_restore /
 *       skill_import_zip / skill_save_custom
 * HTTP（同源，供 Client 面板）：GET /state、GET /skill、GET /trash、
 *       POST /install、/uninstall、/restore、/save-custom、/import、
 *       P12-W01 增：/inspect、/rename、/export、/disable、/hidden、/authorize
 *
 * @module @juscite/dsh-skills
 *
 * P12-W01（2026-12-09）改动登记：
 * - 来源：juscite-engine fork（MIT，本仓基线 `juscite/rc5`@2eeefb3c50 + compat
 *   补丁，见 PROVENANCE.md）原文件 skills/index.js 之上修改；A0609 检视面
 *   （inspectPackage/inspect DTO/scriptsAuthorized 字段形状）按
 *   juscite-doc-heuristics-261205-v0.3.24 source/out/main/index.js:2034（inspectSkillFiles/
 *   inspectSkillZip/scriptsAuthorized 符号）语义转写——该来源无许可文件，
 *   只取语义不复制实现；A1085 allowlist/schema/结构检查语义来自 diligence
 *   （Apache-2.0）skill-installer，落地为 riskHints/授权门。
 * - 改了什么：新增 inspectPackage（ZIP/目录检视，只读）与 /inspect /rename
 *   /export /disable /hidden /authorize 六路由（K0085/A0704/A0044/A0609）；
 *   installFromZip/installFromDir 覆盖改原子（K0202：先暂存后回收、rename 失败
 *   自动 restore）；installFromZip 加脚本授权门并把 {scriptsAuthorized,scripts,
 *   contentHash,version} 写入 manifest（A0609/A1085）；skillView/installedEntries
 *   暴露 scripts/scriptsAuthorized/riskHints；ZIP 解包前段抽为 unzipSkillPackage
 *   单一真源。
 *
 * P01-W57（2026-12-09）改动登记（K0086/U0112 技能私有材料托管，本文件之上薄加）：
 * - 新增模块级材料存储四函数（listSkillMaterials/saveSkillMaterial/
 *   readSkillMaterial/removeSkillMaterial）与 MATERIAL_ID_PATTERN/
 *   normalizeMaterialName/validateMaterialId：托管副本存技能数据根
 *   （apply 内解析 config.dataRoot，缺省 JUSCITE_DATA_DIR 同 catalog.js 定位链）
 *   而非技能包内目录；定位一律 技能 ID+材料 ID（UNIQUE(skill_id, material_id)，
 *   同 ID 跨技能具名拒）；移除整目录删除＝同库清衍生附件缓存（不能用读取替代）；
 *   上传来源文件不删。
 * - apply() 内接三条材料路由 /api/juscite-skills/materials[|/download|/remove]
 *   （现 apiRoute → ctx.connection.fetch.register 惯例；柜台 exact 路由无路径
 *   参数、方法闭集 GET/HEAD/POST，故 {skillId}/{materialId} 走 query/body、
 *   DELETE 语义落 POST /materials/remove，client-api.mjs 同款 route 形状）；
 *   与全插件同走 /v1/dsh/plugin-api 现认证面；零 defineTool、零 catalog 注入
 *   ——不入模型工具与资源索引。
 *
 * P12-W02（2026-12-09）改动登记（A0647/A0649/A0651 导入边界，本文件之上薄加）：
 * - 新增模块级 validateMikeMetadata(pkgView)：用 vendored js-yaml 4.1.0
 *   （./vendor/js-yaml/ 完整包含 LICENSE，版本真源 vendor/js-yaml/package.json；
 *   施工单两种取法按打包环境二选一取 vendor 相对导入——bridge 锁定宿主闭包
 *   不容声明未解析依赖）
 *   解析 SKILL.md frontmatter 完整 YAML，按 workflow-metadata.schema.yaml 逐条
 *   校验（schema 读随插件出货的 upstream 副本为运行时唯一真源）：无 metadata
 *   节点返回 null（普通 DSH 包兼容放行）；身份三同 name=目录名=slug(
 *   mike-display-name)、version 语义版本原串、metadata 全字段字符串、mike-type
 *   与目录一致（tabular=目录带 table-columns.yaml，与母本同数据信号）、
 *   mike-availability system 拒导/pack 成员强制 add-on、同身份破坏性改名须显式
 *   alias（metadata.alias），任一不符具名 throw。
 * - installInput dir 分支 installFromDir 前先校验；installFromZip 解包后落盘前
 *   对 SKILL.md 文本校验；通过的包把 source_version（semver 原串）与
 *   availability 透传进 manifest.json；skillView/SKILL_VIEW_SCHEMA 增可选
 *   sourceVersion/availability（详情接口可见，普通包缺省不造默认值）。
 * - 来源：mike-workflows（MIT）workflow-metadata.schema.yaml 规则 +
 *   validate-workflows.py display_slug/身份规则（登记见 PROVENANCE.md 与
 *   packaging/scripts/workflow-schema/SOURCE.md）。
 *
 * P02-W56（2026-12-10）改动登记（A0630/U0110/U0101，本文件之上薄加）：
 * - Quick actions 一键动作：模块级 CRUD 帮助函数（readQuickActions/writeQuickActions
 *   原子写、createQuickAction/updateQuickAction/deleteQuickAction/listQuickActions）
 *   按 mike quickActions.service.ts（MIT）原字段/排序/CRUD 规则语义转写薄接现
 *   catalog（workflow_id→原生技能 ID；access 校验→「仍安装且启用」）；apply 内
 *   GET/POST /api/juscite-skills/quick-actions + POST /quick-actions/{update,delete}
 *   三条路由（G2 闭集：无路径参数、body 传 id）；偏好文件=customRoot/quick-actions.json
 *   （tmp+rename 原子写），不复制技能正文、不搞第二版本。
 * - U0110/U0101：installFromZip 落盘前接 assets.js validateSkillPackage（.docx 成员
 *   最小 ZIP 校验：假 ZIP/缺 document.xml 具名拒绝）；引用对账 unresolved 随
 *   manifest.json 落 assetReferences 字段（引用未在包内报文件名，报告不拒装）；
 *   原 writePackageFiles 私有实现并入 assets.js installAssets（安装时逐字节复制
 *   原二进制附件单一真源），调用点直改。
 */

import { createHash, randomUUID } from 'node:crypto'
import {
  cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { basename, delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { readZipEntries } from './zip.mjs'
// P12-W01（K0085）：store-only ZIP 写出器，导出技能包用；零新依赖。
import { writeZipEntries } from './zipWrite.mjs'
// P12-W02（A0647/A0649）：Mike 元数据导入校验——完整 frontmatter YAML 解析
// （catalog.js 的正则 frontmatter 只取四字段，解析不了嵌套 metadata）。
// js-yaml 4.1.0 以完整 vendor 包随插件出货（vendor/js-yaml/package.json 为版本
// 真源）；施工单两种取法按打包环境二选一——bridge 锁定宿主闭包不容声明未解析
// 依赖，故取 vendor 相对导入一支，包内 ESM 入口按其 exports 的 import 条件直接导入。
import { load as loadYaml } from './vendor/js-yaml/dist/js-yaml.mjs'
// 技能域搬迁承接面（2026-11-25，主-5 小木作搬迁）：原 runtime 过渡件四件
// （tools/skill-catalog.ts + tools/skill-injection.ts + modules/skills-custombin.ts
// + server/skills.ts）→ 本包 catalog.js（目录/注入/自定义箱语义逐函数移植；
// /api/juscite-skills-catalog/* 13 条 exact 路由 + 四模型工具 EXACT-NAME 出线）。
import { NamedApiError, skillsDisabledByConfig, createSkillsCatalogService, resolveCatalogLocations, managedMethodActive, mountCatalogFace, registerCatalogTools, previewSkillManifest } from './catalog.js'
// P12-W05（A1305）：lawd 办案技能族引用验真只读面（extractCaseworkCitations
// + casework_citation_review 工具；确认前零查、渠道不可用不出验真报告）。
import { mountCaseworkCitationReview } from './casework-citation.mjs'
import { createWorkflowSharing, inspectWorkflowPacks } from './sharing.js'
// P06-W56（U0077）：方法资产运行面——mike run_playbook 的 prompt/validator/稳定 ID 形状
// 接现 Pi 真实回合，原截 150000 改超限显式拆批；来源与边界登记见 assets.js 文件头。
// P02-W56（U0110/U0101）：validateSkillPackage（ZIP 导入边界的 DOCX 校验）与
// installAssets（安装落盘统一写面，原 writePackageFiles 并入）。
import { createPersonasService, mountPersonasFace } from './personas.js'
import { createAssetsService, mountSkillsAssets, validateSkillPackage, installAssets } from './assets.js'
import { createDistillDraftsService, mountDistillFace } from './distill-drafts.js'
import { createRunsService, mountRunsFace } from './runs.js'

/** Stable Cordis plugin name; matches the profile patch row id. */
export const name = 'juscite-skills'

/** Tools + the authenticated API channel. */
export const inject = ['tools', 'connection']

const HOME = process.env.DSH_HOME ?? join(homedir(), '.dsh')
const SKILLS_DIR = process.env.JUSCITE_SKILLS_DIR ?? join(HOME, 'skills')
const MARKET_DIR = process.env.JUSCITE_SKILL_MARKET ?? join(HOME, 'skill-market')
const TRASH_DIR = process.env.JUSCITE_SKILL_TRASH ?? join(HOME, 'skill-trash')

const MAX_ZIP_BYTES = 25 * 1024 * 1024
const MAX_PACKAGE_BYTES = 50 * 1024 * 1024
const MAX_FILE_BYTES = 20 * 1024 * 1024
const MAX_FILES = 500
const NAME_PATTERN = /^[a-z0-9\p{Script=Han}]+(?:-[a-z0-9\p{Script=Han}]+)*$/u
const NOISE = new Set(['.DS_Store', 'manifest.json'])
// A0609/A1085（P12-W01）：脚本/可执行判定后缀闭集（与施工单字面一致）。
const SCRIPT_SUFFIXES = ['.py', '.ps1', '.bat', '.cmd', '.sh', '.mjs', '.js']
const EXECUTABLE_SUFFIXES = ['.exe', '.dll', '.bin']

// P12-W02（A0647/A0649）：Mike 元数据校验的唯一真源 schema。随插件出货的
// upstream 副本（P06-W56/U0111 登记，Apache-2.0）；构建侧 canonical 在
// packaging/scripts/workflow-schema/workflow-metadata.schema.yaml——两份仅品牌
// 措辞不同，校验字段（pattern/enum/required）逐字一致。缺件即具名抛错（fail-fast，
// 不静默降级为不校验）。
const MIKE_METADATA_SCHEMA_URL = new URL(
  './upstream/workflow-schema-workflows/workflow-schema/workflow-metadata.schema.yaml',
  import.meta.url,
)
const MIKE_METADATA_SCHEMA = loadYaml(readFileSync(MIKE_METADATA_SCHEMA_URL, 'utf8'))

const SKILL_VIEW_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    name: { type: 'string', required: true, description: '技能名（SKILL.md frontmatter，lowercase-hyphen）.' },
    title: { type: 'string', required: true, description: '面板显示名；自定义技能是用户输入的中文名，其余等于 name.' },
    description: { type: 'string', required: true, description: '技能描述.' },
    category: { type: 'string', required: true, description: '分类（市场包可自带，否则「未分类」）.' },
    source: { type: 'string', required: true, description: '来源：market / custom / manual.' },
    version: { type: 'integer', required: true, description: '版本号.' },
    contentHash: { type: 'string', required: true, description: '包内容 sha256（用于判断更新）.' },
    installed: { type: 'boolean', required: true, description: '是否已安装到 $DSH_HOME/skills.' },
    updateAvailable: { type: 'boolean', required: true, description: '市场包与已装包内容不一致.' },
    installedAt: { type: 'string', required: true, description: '安装时间（ISO）；未装为空串.' },
    fileCount: { type: 'integer', required: true, description: '包内文件数.' },
    sizeBytes: { type: 'integer', required: true, description: '包内文件总字节数.' },
    // P12-W01（A0609）：脚本授权三面（可选——老包无 manifest 登记时照旧缺省）。
    scripts: { type: 'object', description: '包内脚本清单 {count, relative[]}.' },
    scriptsAuthorized: { type: 'boolean', description: '脚本授权；绑定 contentHash，包内容变过即失效.' },
    riskHints: { type: 'object', description: '风险提示计数 {hooks, executables, externalUrls}.' },
    // P12-W02（A0649/A0647）：Mike 来源元数据（可选——无 Mike metadata 的普通包缺省）。
    sourceVersion: { type: 'string', description: 'Mike metadata.version 语义版本原串（manifest source_version，不做 Number 化）.' },
    availability: { type: 'string', description: 'Mike availability（add-on；system 原件拒绝导入）.' },
  },
}

const TRASH_VIEW_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    token: { type: 'string', required: true, description: '恢复凭据.' },
    name: { type: 'string', required: true, description: '原技能名.' },
    at: { type: 'string', required: true, description: '移入回收站时间（ISO）.' },
  },
}

function str(value, fallback = '') {
  return typeof value === 'string' ? value.trim() : fallback
}

function nowIso() {
  return new Date().toISOString()
}

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

function ensureDir(dir) {
  mkdirSync(dir, { recursive: true })
}

function listDirs(root) {
  if (!existsSync(root)) return []
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => entry.name)
}

/** 解析 SKILL.md 的 YAML frontmatter（只取 name/description/category/version）。 */
function parseFrontmatter(content) {
  const normalized = String(content ?? '').replace(/^\uFEFF/, '')
  const match = normalized.match(/^---[\t ]*\r?\n([\s\S]*?)\r?\n---(?:[\t ]*\r?\n|$)/)
  if (match === null) throw new Error('SKILL.md 缺少 YAML frontmatter')
  const values = new Map()
  for (const line of match[1].split(/\r?\n/)) {
    const field = line.match(/^([A-Za-z][A-Za-z0-9_-]*):(?:[\t ]*)(.*)$/)
    if (field === null) continue
    let value = field[2].trim()
    if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1)
    else if (value.startsWith("'") && value.endsWith("'")) value = value.slice(1, -1)
    values.set(field[1].toLowerCase(), value.replace(/\s+#.*$/, '').trim())
  }
  const skillName = str(values.get('name'))
  const description = str(values.get('description'))
  if (valueMissing(skillName)) throw new Error('SKILL.md frontmatter 缺少 name')
  if (valueMissing(description)) throw new Error('SKILL.md frontmatter 缺少 description')
  validateName(skillName)
  if ([...description].length > 1024) throw new Error('技能描述不能超过 1024 个字符')
  return {
    name: skillName,
    description,
    category: str(values.get('category')) || '未分类',
    version: Math.max(1, Number(values.get('version')) || 1),
  }
}

function valueMissing(value) {
  return value === ''
}

function validateName(skillName) {
  if (!NAME_PATTERN.test(skillName) || skillName.length > 64) {
    throw new Error('技能名必须是 ≤64 位的汉字、小写字母、数字和单连字符（如 contract-review）')
  }
}

/** 每个技能的 SKILL.md 在包根，或只隔一层（兼容 zip 里的单根目录）。 */
function findPackageRoot(dir) {
  const direct = join(dir, 'SKILL.md')
  if (existsSync(direct)) return { root: dir, content: readFileSync(direct, 'utf8') }
  const children = listDirs(dir)
  const nested = children
    .map((child) => join(dir, child))
    .filter((child) => existsSync(join(child, 'SKILL.md')))
  if (nested.length === 1) return { root: nested[0], content: readFileSync(join(nested[0], 'SKILL.md'), 'utf8') }
  if (nested.length > 1) throw new Error('一个目录里发现多个技能，请分别安装')
  throw new Error(`没有找到 SKILL.md：${dir}`)
}

function walkFiles(root, base = root, out = []) {
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (NOISE.has(entry.name) || entry.name.startsWith('.')) continue
    const full = join(root, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '__MACOSX') continue
      walkFiles(full, base, out)
    } else if (entry.isFile()) {
      out.push({ relative: full.slice(base.length + 1).split('\\').join('/'), path: full })
    }
  }
  return out
}

function packageView(root, source) {
  const found = findPackageRoot(root)
  const meta = parseFrontmatter(found.content)
  const files = walkFiles(found.root)
  let sizeBytes = 0
  const hash = createHash('sha256')
  for (const file of [...files].sort((left, right) => left.relative.localeCompare(right.relative))) {
    const data = readFileSync(file.path)
    sizeBytes += data.length
    hash.update(file.relative).update('\0').update(data)
  }
  return {
    root: found.root,
    content: found.content,
    name: meta.name,
    description: meta.description,
    category: meta.category,
    version: meta.version,
    contentHash: hash.digest('hex'),
    fileCount: files.length,
    sizeBytes,
  }
}

/** A0609/A1085（P12-W01）：包风险面统计——脚本清单、hooks/ 目录条目、可执行
 * 附件、SKILL.md 全文外链命中数。files 是 {relative,…}（或 {relative,data}），
 * 统一只看 relative 与 SKILL.md 正文。 */
function packageRiskFacts(files, skillContent) {
  const scripts = files.filter((file) => SCRIPT_SUFFIXES.some((suffix) => file.relative.endsWith(suffix)))
  const hooks = files.filter((file) => file.relative.startsWith('hooks/'))
  const executables = files.filter((file) => EXECUTABLE_SUFFIXES.some((suffix) => file.relative.endsWith(suffix)))
  const externalUrls = (String(skillContent ?? '').match(/https?:\/\//g) ?? []).length
  return { scripts, hooks, executables, externalUrls }
}

/** 把 ZIP 限额/单包定位/frontmatter 解析/hash 计算的公共前段抽为一个真源
 * （P12-W01：installFromZip 与 inspectPackage 共用，不再各写一份）。
 * 返回 {files:[{relative,data}], meta, content, contentHash, sizeBytes}。 */
function unzipSkillPackage(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) throw new Error('技能 ZIP 包为空')
  if (buffer.length > MAX_ZIP_BYTES) throw new Error('技能 ZIP 包不能超过 25MB')
  const entries = readZipEntries(buffer)
    .map((entry) => ({ ...entry, relative: normalizeZipPath(entry.name) }))
    .filter((entry) => !(entry.relative === '.DS_Store' || entry.relative.startsWith('__MACOSX/') || entry.relative.split('/').includes('.DS_Store')))
  if (entries.length === 0) throw new Error('技能 ZIP 包中没有文件')
  if (entries.length > MAX_FILES) throw new Error(`技能包文件数不能超过 ${MAX_FILES} 个`)
  const skillEntries = entries.filter((entry) => entry.relative.split('/').at(-1) === 'SKILL.md')
    .sort((left, right) => left.relative.split('/').length - right.relative.split('/').length)
  if (skillEntries.length === 0) throw new Error('技能 ZIP 包中未找到 SKILL.md')
  const shallowest = skillEntries[0].relative.split('/').length
  if (skillEntries.filter((entry) => entry.relative.split('/').length === shallowest).length > 1) {
    throw new Error('ZIP 中包含多个技能，请分别打包后导入')
  }
  const prefix = skillEntries[0].relative.includes('/')
    ? `${skillEntries[0].relative.split('/').slice(0, -1).join('/')}/`
    : ''
  const files = []
  let totalBytes = 0
  const seen = new Set()
  for (const entry of entries) {
    if (prefix !== '' && !entry.relative.startsWith(prefix)) throw new Error('ZIP 中包含多个技能，请分别打包后导入')
    if ((entry.unixMode & 0o170000) === 0o120000) throw new Error('技能包不能包含符号链接')
    if (entry.data.length > MAX_FILE_BYTES) throw new Error(`技能文件过大：${entry.relative}`)
    totalBytes += entry.data.length
    if (totalBytes > MAX_PACKAGE_BYTES) throw new Error('技能解压后不能超过 50MB')
    const relative = prefix === '' ? entry.relative : entry.relative.slice(prefix.length)
    if (relative === '') throw new Error('技能包文件路径无效')
    const key = relative.toLocaleLowerCase('en-US')
    if (seen.has(key)) throw new Error('技能包包含重复的文件路径')
    seen.add(key)
    files.push({ relative, data: entry.data })
  }
  const skillFile = files.find((file) => file.relative === 'SKILL.md')
  const content = skillFile.data.toString('utf8')
  const meta = parseFrontmatter(content)
  const hash = createHash('sha256')
  for (const file of [...files].sort((left, right) => left.relative.localeCompare(right.relative))) {
    hash.update(file.relative).update('\0').update(file.data)
  }
  return { files, meta, content, contentHash: hash.digest('hex'), sizeBytes: totalBytes }
}

/** A0609 检视报告统一形状（ZIP 与目录两条路共用）；检视只读，不落任何盘。 */
function inspectReport(view) {
  const facts = packageRiskFacts(view.files, view.skillContent)
  const sizeOf = (file) => file.data?.length ?? file.sizeBytes ?? 0
  return {
    name: view.name,
    title: view.title,
    description: view.description,
    category: view.category,
    version: view.version,
    contentHash: view.contentHash,
    fileCount: view.files.length,
    sizeBytes: view.files.reduce((total, file) => total + sizeOf(file), 0),
    files: view.files.map((file) => ({
      relative: file.relative,
      sizeBytes: sizeOf(file),
      isScript: SCRIPT_SUFFIXES.some((suffix) => file.relative.endsWith(suffix)),
    })),
    scripts: { count: facts.scripts.length, relative: facts.scripts.map((file) => file.relative) },
    riskHints: { hooks: facts.hooks.length, executables: facts.executables.length, externalUrls: facts.externalUrls },
    scriptsAuthorized: false,
    // A0609 同名遮盖显示：检视结果带「同名已装」提示（装上即遮盖/覆盖现有技能）。
    shadowsInstalled: existsSync(join(SKILLS_DIR, view.name)),
  }
}

/** 检视一个 ZIP 技能包（buffer）——复用现 readZipEntries+normalizeZipPath+
 * MAX_ZIP_BYTES/MAX_FILES/MAX_PACKAGE_BYTES 限额（unzipSkillPackage 同一真源）。 */
function inspectZip(buffer) {
  const { files, meta, content, contentHash } = unzipSkillPackage(buffer)
  return inspectReport({ files, name: meta.name, title: meta.name, description: meta.description, category: meta.category, version: meta.version, contentHash, skillContent: content })
}

/** 检视一个目录技能包——复用现 packageView/walkFiles；只读不写 SKILLS_DIR。 */
function inspectDir(dirPath) {
  const source = resolve(dirPath)
  if (!existsSync(source)) throw new Error(`技能包路径不存在：${source}`)
  const view = packageView(source, 'manual')
  const files = walkFiles(view.root).map((file) => ({ relative: file.relative, data: readFileSync(file.path) }))
  return inspectReport({
    files,
    name: view.name,
    title: str(readManifest(view.root)?.title) || view.name,
    description: view.description,
    category: view.category,
    version: view.version,
    contentHash: view.contentHash,
    skillContent: view.content,
  })
}

/** A0609 主项（P12-W01）：技能包检视——input 是 {zipBuffer} 或 {dirPath}，
 * 返回脚本清单/riskHints/授权缺省值，绝不写安装目录。 */
export function inspectPackage(input) {
  if (Buffer.isBuffer(input?.zipBuffer)) return inspectZip(input.zipBuffer)
  const dirPath = str(input?.dirPath)
  if (dirPath !== '') return inspectDir(dirPath)
  throw new Error('检视需要 zipBuffer（ZIP 字节）或 dirPath（目录绝对路径）')
}

/** 已装技能的脚本授权三面（skillView / installedEntries 共用）：manifest 登记
 * 的授权绑定 contentHash——包内容变过（任意字节）即视为失效。 */
function skillScriptFacts(dir, view) {
  const manifest = readManifest(dir) ?? {}
  const facts = packageRiskFacts(walkFiles(view.root), view.content)
  return {
    scripts: { count: facts.scripts.length, relative: facts.scripts.map((file) => file.relative) },
    riskHints: { hooks: facts.hooks.length, executables: facts.executables.length, externalUrls: facts.externalUrls },
    scriptsAuthorized: manifest.scriptsAuthorized === true && str(manifest.contentHash) === view.contentHash,
  }
}

function readManifest(dir) {
  try {
    return JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))
  } catch {
    return null
  }
}

function installedEntries() {
  const entries = []
  for (const dirName of listDirs(SKILLS_DIR)) {
    const dir = join(SKILLS_DIR, dirName)
    try {
      const view = packageView(dir, 'manual')
      const manifest = readManifest(dir) ?? {}
      entries.push({
        name: view.name,
        title: str(manifest.title) || view.name,
        description: view.description,
        category: str(manifest.category) || view.category,
        source: str(manifest.source) || 'manual',
        version: Number(manifest.version) || view.version,
        contentHash: view.contentHash,
        installed: true,
        updateAvailable: false,
        installedAt: str(manifest.installedAt),
        fileCount: view.fileCount,
        sizeBytes: view.sizeBytes,
        ...skillScriptFacts(dir, view),
      })
    } catch {
      // 手写坏包不该让整个面板崩：跳过并在市场列表里也不显示它。
    }
  }
  return entries.sort((left, right) => left.name.localeCompare(right.name))
}

function marketEntries(installed) {
  const byName = new Map(installed.map((item) => [item.name, item]))
  const entries = []
  for (const dirName of listDirs(MARKET_DIR)) {
    try {
      const view = packageView(join(MARKET_DIR, dirName), 'market')
      const current = byName.get(view.name)
      entries.push({
        name: view.name,
        title: view.name,
        description: view.description,
        category: view.category,
        source: 'market',
        version: view.version,
        contentHash: view.contentHash,
        installed: current !== undefined,
        updateAvailable: current !== undefined && current.contentHash !== view.contentHash,
        installedAt: current?.installedAt ?? '',
        fileCount: view.fileCount,
        sizeBytes: view.sizeBytes,
      })
    } catch {
      // 市场目录里的坏包同样跳过。
    }
  }
  return entries.sort((left, right) => left.name.localeCompare(right.name))
}

function catalog() {
  const installed = installedEntries()
  const market = marketEntries(installed)
  const rows = [...installed.filter((item) => !market.some((entry) => entry.name === item.name)), ...market]
  const categories = [...new Set(rows.map((item) => item.category))]
    .sort((left, right) => left.localeCompare(right))
    .map((key) => ({ key, count: rows.filter((item) => item.category === key).length }))
  return {
    skills: rows,
    categories,
    installedCount: installed.length,
    marketCount: market.length,
    skillsDir: SKILLS_DIR,
    marketDir: MARKET_DIR,
    trash: listTrash(),
  }
}

function listTrash() {
  if (!existsSync(TRASH_DIR)) return []
  return readdirSync(TRASH_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^[a-z0-9-]+--\d{13}$/.test(entry.name))
    .map((entry) => {
      const [skillName, stamp] = entry.name.split('--')
      return {
        token: entry.name,
        name: skillName,
        at: new Date(Number(stamp)).toISOString(),
      }
    })
    .sort((left, right) => right.at.localeCompare(left.at))
}

/* P02-W56（U0110）：原 writePackageFiles 私有实现并入 assets.js installAssets
 * （逐字节复制 + containment 守卫单一真源，installFromZip 唯一调用点直接走导出）。 */

/* ------------------------------------------------------- Mike 元数据校验 -- */

/** display-name → slug（母本 validate-workflows.py display_slug 同规则：
 * lowercase、非 [a-z0-9] 连续段转单连字符、去首尾连字符）。 */
function mikeDisplaySlug(value) {
  return String(value).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
}

/** 目录类型信号：母本按 assistant-workflows / tabular-review-workflows 顶层
 * 目录判 mike-type；本资产树扁平化（与 ZIP 包无目录上下文）后用同一数据信号
 * ——tabular 成员目录带 table-columns.yaml（母本 validate-workflows.py:136-137
 * 对 tabular 成员的同款要求），其余为 assistant。 */
function mikeExpectedType(pkgView) {
  if (Array.isArray(pkgView?.files)) {
    return pkgView.files.some((file) => file.relative === 'table-columns.yaml') ? 'tabular' : 'assistant'
  }
  return pkgView?.root && existsSync(join(pkgView.root, 'table-columns.yaml')) ? 'tabular' : 'assistant'
}

/** pack 成员判定（母本 validate-workflows.py:130 同规则：父目录名以 -pack
 * 结尾；随包资产树另认路径中的 packs/ 段）。 */
function mikeInPack(pkgView) {
  const root = pkgView?.root
  if (!root) return false
  return String(root).split(/[\\/]/).includes('packs') || basename(dirname(root)).endsWith('-pack')
}

/** 已装技能的 Mike 身份清单（破坏性改名守卫用）：只有带 Mike metadata 的已装
 * 技能参与比对，普通/自定义技能无 metadata 不参与——兼容不误伤。 */
function installedMikeIdentities() {
  const identities = []
  for (const dirName of listDirs(SKILLS_DIR)) {
    try {
      const content = readFileSync(join(SKILLS_DIR, dirName, 'SKILL.md'), 'utf8')
      const match = content.match(/^---[\t ]*\r?\n([\s\S]*?)\r?\n---(?:[\t ]*\r?\n|$)/)
      if (match === null) continue
      const data = loadYaml(match[1])
      const displayName = data?.metadata?.['mike-display-name']
      if (typeof displayName === 'string' && displayName !== '') {
        identities.push({ installedName: dirName, displayName })
      }
    } catch {
      // 手写坏包不参与比对（面板同款容错：不让一个坏包挡住安装面）。
    }
  }
  return identities
}

/**
 * P12-W02（A0647/A0649/A0651）Mike 元数据导入校验——workflow-metadata.schema.yaml
 * 为唯一校验真源（本插件随包读 upstream 副本；构建侧 canonical 在
 * packaging/scripts/workflow-schema/，两份校验字段逐字一致）。
 *
 * pkgView：{ name, content }（SKILL.md frontmatter name 与全文）+ root（目录包）
 * 或 files（ZIP 解包清单 [{relative,…}]）之一。
 * 返回：null＝无 metadata 节点的普通 DSH 包（兼容放行，行为不变）；
 *       { sourceVersion, availability }＝校验通过，供 manifest 透传。
 * 任一不符 throw `Mike 元数据校验失败：<字段>（<原因>）`。
 */
function validateMikeMetadata(pkgView) {
  const normalized = String(pkgView?.content ?? '').replace(/^\uFEFF/, '')
  const match = normalized.match(/^---[\t ]*\r?\n([\s\S]*?)\r?\n---(?:[\t ]*\r?\n|$)/)
  if (match === null) return null
  let data
  try {
    data = loadYaml(match[1])
  } catch (error) {
    throw new Error(`Mike 元数据校验失败：frontmatter（YAML 解析失败：${error instanceof Error ? error.message : String(error)}）`)
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) return null
  const metadata = data.metadata
  // (a) 无 metadata 节点：普通 DSH 包，兼容放行。
  if (metadata === undefined || metadata === null) return null
  if (typeof metadata !== 'object' || Array.isArray(metadata)) {
    throw new Error('Mike 元数据校验失败：metadata（必须是映射）')
  }

  const fail = (field, reason) => {
    // 错误带字段名与来源（目录包给绝对路径；ZIP 给解包 SKILL.md 标记）。
    const origin = pkgView?.root ? String(pkgView.root) : 'ZIP 解包 SKILL.md'
    throw new Error(`Mike 元数据校验失败：${field}（${reason}；来源 ${origin}）`)
  }

  // schema 必填 metadata 键（properties.metadata.required）。
  const missing = MIKE_METADATA_SCHEMA.properties.metadata.required.filter((key) => !(key in metadata))
  if (missing.length > 0) fail('metadata', `缺少必填字段：${missing.join(', ')}`)

  // metadata 全字段字符串（schema additionalProperties type:string 同规则）。
  for (const [key, value] of Object.entries(metadata)) {
    if (typeof value !== 'string') fail(`metadata.${key}`, `必须为字符串，得到 ${typeof value}`)
  }

  // 破坏性改名守卫（A0649）：同身份（mike-display-name 相同）已装为另一 slug
  // 时，不带显式 alias 的改名包拒绝导入——不得静默作为同技能更新。守卫先于
  // 身份三同检查（改名包天然 slug(display-name)≠name，否则永远被三同错误挡住、
  // 守卫不可达）；显式 alias 命中已装名 = 身份不变的合法改名，随后跳过 slug 三同。
  const aliases = typeof metadata.alias === 'string'
    ? metadata.alias.split(/[,\s]+/).filter(Boolean)
    : []
  let aliasedRename = false
  for (const installed of installedMikeIdentities()) {
    if (installed.displayName !== metadata['mike-display-name'] || installed.installedName === pkgView.name) continue
    if (aliases.includes(installed.installedName)) {
      aliasedRename = true
      continue
    }
    fail('name', `同身份已装为 ${installed.installedName}：破坏性改名必须显式声明 alias（metadata.alias）才可放行`)
  }

  // 身份三同：name === 目录名 === slug(mike-display-name)（alias 合法改名豁免 slug 段）。
  const slug = mikeDisplaySlug(metadata['mike-display-name'])
  if (slug !== pkgView.name && !aliasedRename) fail('mike-display-name', `slug 化后与 name 不一致：${slug} ≠ ${pkgView.name}`)
  const folder = pkgView.root ? basename(pkgView.root) : null
  if (folder !== null && folder !== pkgView.name) fail('name', `与目录名不一致：${folder} ≠ ${pkgView.name}`)

  // version：schema 语义版本 pattern（semver 原串保进 manifest，不 Number 化）。
  const versionPattern = new RegExp(MIKE_METADATA_SCHEMA.properties.metadata.properties.version.pattern)
  if (!versionPattern.test(metadata.version)) {
    fail('version', `必须是语义版本字符串，得到 ${JSON.stringify(metadata.version)}`)
  }

  // mike-type 与目录一致（schema enum + 目录判定）。
  const typeEnum = MIKE_METADATA_SCHEMA.properties.metadata.properties['mike-type'].enum
  if (!typeEnum.includes(metadata['mike-type'])) {
    fail('mike-type', `必须是 ${typeEnum.join(' 或 ')}，得到 ${JSON.stringify(metadata['mike-type'])}`)
  }
  const expectedType = mikeExpectedType(pkgView)
  if (metadata['mike-type'] !== expectedType) {
    fail('mike-type', `与所在目录类型不一致：目录判定 ${expectedType}，声明 ${metadata['mike-type']}`)
  }

  // availability：schema enum；system 原件只读（拒绝导入）；pack 成员强制 add-on。
  const availabilityEnum = MIKE_METADATA_SCHEMA.properties.metadata.properties['mike-availability'].enum
  if (!availabilityEnum.includes(metadata['mike-availability'])) {
    fail('mike-availability', `必须是 ${availabilityEnum.join(' 或 ')}，得到 ${JSON.stringify(metadata['mike-availability'])}`)
  }
  if (metadata['mike-availability'] === 'system') {
    fail('mike-availability', 'system 原件只读，拒绝导入；修改请另存自定义副本')
  }
  if (mikeInPack(pkgView) && metadata['mike-availability'] !== 'add-on') {
    fail('mike-availability', `pack 成员必须为 add-on，得到 ${JSON.stringify(metadata['mike-availability'])}`)
  }

  return { sourceVersion: metadata.version, availability: metadata['mike-availability'] }
}

/** 校验通过的 Mike 包随 manifest 落盘的来源字段（普通包 {}，不造默认值）。 */
function mikeManifestFields(mike) {
  return mike === null ? {} : { source_version: mike.sourceVersion, availability: mike.availability }
}

/** 把一个包（目录）安装到 $DSH_HOME/skills，覆盖前先入回收站。
 * K0202（P12-W01）覆盖原子性：先写完暂存并落 manifest，再回收旧包；rename
 * 失败立即 restore 回旧包——修复「写暂存前就 moveToTrash」的失败窗口（旧包
 * 不再因半路失败而暂时消失）。 */
function installFromDir(sourceDir, options = {}) {
  const view = packageView(sourceDir, 'market')
  const target = join(SKILLS_DIR, view.name)
  if (existsSync(target) && options.overwrite !== true) throw new Error(`技能已安装：${view.name}（overwrite=true 可覆盖）`)
  const staging = join(SKILLS_DIR, `.${view.name}.${randomUUID()}.installing`)
  ensureDir(staging)
  try {
    const files = walkFiles(view.root)
    for (const file of files) {
      const destination = join(staging, ...file.relative.split('/'))
      ensureDir(join(destination, '..'))
      cpSync(file.path, destination)
    }
    if (options.inspectedHash !== undefined && (view.contentHash !== options.inspectedHash ||
        packageView(staging, 'local').contentHash !== options.inspectedHash)) {
      throw new Error('技能内容已变化，请重新检视')
    }
    writeFileSync(join(staging, 'manifest.json'), `${JSON.stringify({
      name: view.name,
      scriptsAuthorized: options.scriptsAuthorized === true,
      source: options.source ?? 'market',
      category: view.category,
      version: view.version,
      // P12-W02（A0649/A0647）：Mike 包来源字段随 manifest 落盘（普通包为空）。
      ...mikeManifestFields(options.mike),
      contentHash: view.contentHash,
      installedAt: nowIso(),
      fileCount: view.fileCount,
      sizeBytes: view.sizeBytes,
    }, null, 2)}\n`, 'utf8')
    let trashToken = null
    if (existsSync(target)) trashToken = moveToTrash(view.name)
    try {
      renameSync(staging, target)
    } catch (renameError) {
      if (trashToken !== null) restore(trashToken)
      throw renameError
    }
  } catch (error) {
    rmSync(staging, { recursive: true, force: true })
    throw error
  }
  return skillView(view.name)
}

function skillView(skillName) {
  const dir = join(SKILLS_DIR, skillName)
  const view = packageView(dir, 'manual')
  const manifest = readManifest(dir) ?? {}
  return {
    name: view.name,
    title: str(manifest.title) || view.name,
    description: view.description,
    category: str(manifest.category) || view.category,
    source: str(manifest.source) || 'manual',
    version: Number(manifest.version) || view.version,
    contentHash: view.contentHash,
    installed: true,
    updateAvailable: false,
    installedAt: str(manifest.installedAt),
    fileCount: view.fileCount,
    sizeBytes: view.sizeBytes,
    // P12-W02（A0649/A0647）：Mike 来源元数据透传（详情接口可见；普通包 undefined 不造默认值）。
    sourceVersion: str(manifest.source_version) || undefined,
    availability: str(manifest.availability) || undefined,
    // P12-W01（A0609）：面板授权开关与 riskHints 计数的数据面。
    ...skillScriptFacts(dir, view),
  }
}

function protectAsset(dir) {
  if (readManifest(dir)?.assetType) throw new NamedApiError('asset_managed', '请通过方法资产入口按版本操作', 409)
}
function moveToTrash(skillName, managed = false) {
  if (!managed) protectAsset(join(SKILLS_DIR, skillName))
  const target = join(SKILLS_DIR, skillName)
  if (!existsSync(target)) throw new Error(`技能未安装：${skillName}`)
  const token = `${skillName}--${Date.now()}`
  ensureDir(TRASH_DIR)
  renameSync(target, join(TRASH_DIR, token))
  return token
}

function uninstall(skillName) {
  validateName(skillName)
  return { ok: true, token: moveToTrash(skillName) }
}

function restore(token) {
  const value = str(token)
  if (!/^[a-z0-9-]+--\d{13}$/.test(value)) throw new Error('恢复凭据无效')
  const skillName = value.slice(0,-15)
  if (skillName.startsWith('juscite-method-')) throw new Error('请在记忆库重新发布已批准方法')
  const source = join(TRASH_DIR, value)
  if (!existsSync(source)) throw new Error('可恢复的技能不存在')
  const target = join(SKILLS_DIR, skillName)
  if (existsSync(target)) throw new Error('同名技能已存在，无法恢复')
  ensureDir(SKILLS_DIR)
  renameSync(source, target)
  return skillView(skillName)
}

function saveCustom(input, metadata, files = []) {
  const displayName = str(input?.name)
  const instruction = str(input?.instruction)
  if (displayName === '') throw new Error('技能名不能为空')
  if (instruction === '') throw new Error('SKILL.md 指令不能为空')
  const slug = metadata ? input.assetId : displayName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || `custom-${Date.now().toString(36)}`
  validateName(slug)
  if (Buffer.byteLength(instruction, 'utf8') > 900 * 1024) throw new Error('SKILL.md 不能超过 900KB')
  let content = instruction
  if (metadata || !/^---/.test(instruction)) {
    const description = str(input?.description)
      || (instruction.split(/\r?\n/).map((line) => line.trim())
        .find((line) => line !== '' && !line.startsWith('#')) ?? '自定义技能')
    content = `---\nname: ${slug}\ndescription: ${JSON.stringify(String(description).replace(/[\r\n]+/g, ' ').slice(0, 200))}\n---\n\n${instruction}\n`
  }
  parseFrontmatter(content)
  const target = join(SKILLS_DIR, slug)
  const previous = readManifest(target)
  if (!metadata) protectAsset(target)
  if (existsSync(target) && (previous === null || previous.source !== 'custom')) {
    throw new Error(`同名技能已存在且不是自定义技能：${slug}`)
  }
  const staging = join(SKILLS_DIR, `.${slug}.${randomUUID()}.installing`)
  const backup = staging + '.previous'
  try {
    ensureDir(staging)
    if (metadata && previous) cpSync(target, staging, { recursive: true })
    for (const file of files) {
      if (!/^(?:references|templates)\/[a-zA-Z0-9_\u4e00-\u9fff -]+\.(md|txt)$/i.test(file.path)) throw new NamedApiError('asset_file_invalid', '仅可在资料或模板目录修改文本文件')
      const path = join(staging, file.path)
      if (file.remove) rmSync(path)
      else { ensureDir(dirname(path)); writeFileSync(path, file.content, 'utf8') }
    }
    writeFileSync(join(staging, 'SKILL.md'), content, 'utf8')
    const view = packageView(staging, 'custom')
    if (view.name !== slug) throw new Error('技能编号与目录不一致')
    writeFileSync(join(staging, 'manifest.json'), JSON.stringify({
      ...metadata, name: slug, title: displayName, source: 'custom', category: str(input?.category) || '我的技能',
      version: (Number(previous?.version) || 0) + 1, contentHash: view.contentHash,
      installedAt: previous?.installedAt ?? nowIso(), updatedAt: nowIso(), fileCount: view.fileCount, sizeBytes: view.sizeBytes,
    }, null, 2) + '\n', 'utf8')
    if (previous) renameSync(target, backup)
    try { renameSync(staging, target) }
    catch (error) { if (previous) renameSync(backup, target); throw error }
    if (previous) rmSync(backup, { recursive: true })
    return skillView(slug)
  } finally { rmSync(staging, { recursive: true, force: true }) }
}

function normalizeZipPath(rawName) {
  const raw = String(rawName).replace(/\\/g, '/')
  if (raw === '' || raw.includes('\0') || raw.startsWith('/') || /^[A-Za-z]:\//.test(raw)) {
    throw new Error('技能包包含不安全的文件路径')
  }
  const parts = raw.split('/').filter(Boolean)
  if (parts.some((part) => part === '.' || part === '..')) throw new Error('技能包包含越界文件路径')
  if (parts.some((part) => /[<>:"|?*\u0000-\u001F]/.test(part) || /[. ]$/.test(part))) {
    throw new Error('技能包包含系统不支持的文件名')
  }
  if (parts.some((part) => /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i.test(part))) {
    throw new Error('技能包包含系统保留文件名')
  }
  return parts.join('/')
}

/* ---------------------------------- 技能私有材料托管（P01-W57，K0086/U0112）-- *
 * 托管副本存技能数据根（apply 内解析的 skills-materials/<skillId>/），与技能包
 * 资源分库存放/分清单，不入模型工具与资源索引。每份材料一个目录：
 *   <materialsRoot>/<skillId>/<materialId>/material.json  {id,name,sizeBytes,sha256,createdAt}
 *   <materialsRoot>/<skillId>/<materialId>/original       上传原字节（原样交付）
 *   <materialsRoot>/<skillId>/<materialId>/derived/       衍生附件缓存（消费方写入；
 *                                                         移除时同库一并清，不能用读取替代）
 * 定位一律用 技能 ID+材料 ID 二元组（UNIQUE(skill_id, material_id)）；同一材料
 * ID 不可跨技能（其他技能目录已有同 ID 即具名拒）。上传来源文件不删。 */

/** 材料 ID 闭集：≤64 位字母数字-_，直接作目录名（天然拒 '..'、'/'、'\\' 等路径成分）。 */
const MATERIAL_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/

/** 材料名归一：只取 basename（拒路径成分），与 normalizeZipPath 同拒系统不支持字符
 * 与结尾点/空格（Windows 落盘面一致）。 */
function normalizeMaterialName(rawName) {
  const name = String(rawName ?? '').split(/[\\/]/).pop().trim()
  if (name === '' || name === '.' || name === '..') throw new Error('材料名不能为空')
  if (name.length > 200) throw new Error('材料名不能超过 200 个字符')
  if (/[<>:"|?*\u0000-\u001F]/.test(name) || /[. ]$/.test(name)) throw new Error('材料名含系统不支持的字符')
  return name
}

function validateMaterialId(materialId) {
  const id = str(materialId)
  if (!MATERIAL_ID_PATTERN.test(id)) throw new Error(`材料 ID 不合法：${id}（≤64 位字母、数字、连字符、下划线）`)
  return id
}

/** 列出某技能的已托管材料（名称/大小/时间/sha/衍生件数）。坏记录跳过不让面崩
 * （installedEntries 同款容错）。 */
function listSkillMaterials(materialsRoot, skillId) {
  const dir = join(materialsRoot, skillId)
  if (!existsSync(dir)) return []
  const materials = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    try {
      const meta = JSON.parse(readFileSync(join(dir, entry.name, 'material.json'), 'utf8'))
      let derivedCount = 0
      try {
        derivedCount = readdirSync(join(dir, entry.name, 'derived')).length
      } catch {
        // 无 derived/ 目录＝尚无衍生附件缓存，计数 0（不是错误）。
      }
      materials.push({
        id: str(meta.id) || entry.name,
        name: str(meta.name),
        sizeBytes: Number(meta.sizeBytes) || 0,
        sha256: str(meta.sha256),
        createdAt: str(meta.createdAt),
        derivedCount,
      })
    } catch {
      // 坏记录（缺 material.json/坏 JSON）跳过，不冒充材料。
    }
  }
  return materials.sort((left, right) => left.createdAt.localeCompare(right.createdAt))
}

/** 上传托管副本：客户端可指定 id（UNIQUE(skill_id, material_id)；同 ID 跨技能具名拒），
 * 缺省服务端生成。原字节落 original；上传来源文件不删。 */
function saveSkillMaterial(materialsRoot, skillId, input) {
  validateName(skillId)
  const name = normalizeMaterialName(input?.name)
  const id = str(input?.id) !== '' ? validateMaterialId(input.id) : `mat-${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`
  const target = join(materialsRoot, skillId, id)
  if (existsSync(target)) throw new Error(`材料 ID 已存在：${skillId}/${id}（同一技能内材料 ID 唯一）`)
  if (existsSync(materialsRoot)) {
    for (const other of readdirSync(materialsRoot, { withFileTypes: true })) {
      if (other.isDirectory() && other.name !== skillId && existsSync(join(materialsRoot, other.name, id))) {
        throw new Error(`材料 ID 已归属其他技能：${other.name}/${id}（同一材料 ID 不可跨技能）`)
      }
    }
  }
  const data = Buffer.from(str(input?.dataBase64), 'base64')
  if (data.length === 0) throw new Error('托管材料不能为空')
  if (data.length > MAX_FILE_BYTES) throw new Error(`托管材料过大：${name}（上限 20MB）`)
  ensureDir(target)
  ensureDir(join(target, 'derived'))
  writeFileSync(join(target, 'original'), data)
  const meta = { id, name, sizeBytes: data.length, sha256: sha256(data), createdAt: nowIso() }
  writeFileSync(join(target, 'material.json'), `${JSON.stringify(meta, null, 2)}\n`, 'utf8')
  return meta
}

/** 按技能 ID+材料 ID 读托管副本原字节与元数据；不存在具名抛（跨技能同 ID 亦落到
 * 这里＝无效，不能用另一技能的同名副本替代）。 */
function readSkillMaterial(materialsRoot, skillId, materialId) {
  validateName(skillId)
  const id = validateMaterialId(materialId)
  const target = join(materialsRoot, skillId, id)
  if (!existsSync(target)) throw new Error(`托管材料不存在：${skillId}/${id}`)
  const meta = JSON.parse(readFileSync(join(target, 'material.json'), 'utf8'))
  const data = readFileSync(join(target, 'original'))
  return { meta: { id, name: str(meta.name), sizeBytes: data.length, sha256: str(meta.sha256), createdAt: str(meta.createdAt) }, data }
}

/** 确认移除托管副本：整目录删除＝原字节+material.json+衍生附件缓存同库一并清
 * （主动删除，不能用读取替代）；技能内不存在该 ID 时具名抛。原输入文件不受影响
 * （托管副本是上传时的复制件，本函数不回写任何来源）。 */
function removeSkillMaterial(materialsRoot, skillId, materialId) {
  validateName(skillId)
  const id = validateMaterialId(materialId)
  const target = join(materialsRoot, skillId, id)
  if (!existsSync(target)) throw new Error(`托管材料不存在：${skillId}/${id}`)
  let derivedCleared = 0
  try {
    derivedCleared = readdirSync(join(target, 'derived')).length
  } catch {
    // 无 derived/ 目录＝无衍生附件缓存，清 0。
  }
  rmSync(target, { recursive: true, force: true })
  return { skill: skillId, id, derivedCleared }
}

/* ---------------------------------- Quick actions（P02-W56，A0630）------- *
 * 原账=mike backend/src/modules/quick-actions/quickActions.service.ts（MIT，语义
 * 转写非逐字复制；routes:25-83 只作来源线索）——字段闭集 id/skillId/title/prompt/
 * needsMaterial/enabled/order/surface、排序 order asc + createdAt asc、CRUD 校验
 * 规则（surface 闭集 app|word、order 0..2147483647 整数、空标题具名拒）。薄接现
 * 产品：mike workflow_id → 现 catalog 原生技能 ID；mike 的 workflow access 校验 →
 * catalog「仍安装且启用」检查（catalog.load 缺省不含 disabled）；存储=quick-
 * actions.json 偏好文件（现 skills 持久目录 customRoot，同 .activation.json/
 * .hidden.json 的 tmp+rename 原子写），不复制技能正文、不搞第二版本。卸载/停用
 * 技能后：列表面隐藏该动作（mike withWorkflowDetails 过滤同义）、改/建具名
 * 拒绝——旧动作不能绕过重新注入。 */

const QUICK_ACTION_SURFACES = new Set(['app', 'word'])
const MAX_ACTION_ORDER = 2147483647

/** 偏好文件读取（坏结构具名 fail-closed，同 .activation.json 口径；缺文件=空集）。 */
function readQuickActions(file) {
  if (!existsSync(file)) return { version: 1, actions: [] }
  const value = JSON.parse(readFileSync(file, 'utf8'))
  if (value === null || typeof value !== 'object' || Array.isArray(value)
    || value.version !== 1 || !Array.isArray(value.actions)
    || value.actions.some((action) => action === null || typeof action !== 'object')) {
    throw new Error('快捷动作设置不可用，请从有效备份恢复')
  }
  return value
}

/** 原子写（setEnabled/setHidden 同款 tmp+rename）。 */
function writeQuickActions(file, value) {
  ensureDir(dirname(file))
  writeFileSync(`${file}.tmp`, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  renameSync(`${file}.tmp`, file)
}

/** 动作 ID（materials id 同式生成）。 */
function newQuickActionId() {
  return `qa-${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`
}

/** surface 闭集（mike isQuickActionSurface 同规则）。 */
function quickActionSurface(value, fallback = 'app') {
  const surface = value === undefined ? fallback : value
  if (!QUICK_ACTION_SURFACES.has(surface)) throw new Error(`surface 必须是 app 或 word，得到 ${JSON.stringify(surface)}`)
  return surface
}

/** order 整数闭集（mike isValidSortOrder 同规则：先 Number.isInteger，"3"/1.5/NaN 拒）。 */
function quickActionOrder(value, fallback = 0) {
  if (value === undefined) return fallback
  if (!Number.isInteger(value) || value < 0 || value > MAX_ACTION_ORDER) {
    throw new Error(`order 必须是 0 到 ${MAX_ACTION_ORDER} 的整数，得到 ${JSON.stringify(value)}`)
  }
  return value
}

/** mike createQuickAction 同规则：skillId 必填且技能须仍安装且启用（catalog.load
 * 缺省不含 disabled——停用/卸载即建不了；miss 时 refresh 一次再查——管理面刚装好
 * 的包可能落在「已装但 catalog 未扫」窗口，catalogIdOf 同款纪律）；标题缺省取技能
 * 名；其余字段缺省。 */
async function createQuickAction(file, catalog, body) {
  await catalog.ensureLoaded()
  const skillId = str(body?.skillId)
  if (skillId === '') throw new Error('请提供要绑定的技能 ID（skillId）')
  let skill = catalog.load(skillId)
  if (!skill) {
    await catalog.refresh()
    skill = catalog.load(skillId)
  }
  if (!skill) throw new Error(`技能未安装或已停用：${skillId}`)
  const surface = quickActionSurface(body?.surface)
  const order = quickActionOrder(body?.order)
  const title = typeof body?.title === 'string' && body.title.trim() !== '' ? body.title.trim() : skill.name
  const now = nowIso()
  const action = {
    id: newQuickActionId(),
    skillId: skill.id,
    title,
    prompt: typeof body?.prompt === 'string' ? body.prompt : '',
    needsMaterial: body?.needsMaterial === true,
    enabled: body?.enabled !== false,
    order,
    surface,
    createdAt: now,
    updatedAt: now,
  }
  const store = readQuickActions(file)
  store.actions.push(action)
  writeQuickActions(file, store)
  return { ...action, skill: { id: skill.id, title: skill.name } }
}

/** mike updateQuickAction 同规则：patch 只动给了的字段；空标题具名拒；surface/
 * order 越闭集具名拒；换绑技能须仍安装且启用；现绑技能失效时更新同样具名拒绝
 * （mike withWorkflowDetails 落 not_found 同义）——动作不能挂在失效引用上续命。 */
async function updateQuickAction(file, catalog, id, body) {
  await catalog.ensureLoaded()
  const store = readQuickActions(file)
  const action = store.actions.find((item) => item.id === id)
  if (!action) throw new Error(`快捷动作不存在：${id}`)
  if (body?.title !== undefined) {
    const title = typeof body.title === 'string' ? body.title.trim() : ''
    if (title === '') throw new Error('标题不能为空')
    action.title = title
  }
  if (typeof body?.prompt === 'string') action.prompt = body.prompt
  if (typeof body?.needsMaterial === 'boolean') action.needsMaterial = body.needsMaterial
  if (typeof body?.enabled === 'boolean') action.enabled = body.enabled
  if (body?.surface !== undefined) action.surface = quickActionSurface(body.surface, action.surface)
  if (body?.order !== undefined) action.order = quickActionOrder(body.order)
  if (body?.skillId !== undefined) {
    const skillId = str(body.skillId)
    if (skillId === '') throw new Error('请提供要绑定的技能 ID（skillId）')
    const skill = catalog.load(skillId)
    if (!skill) throw new Error(`技能未安装或已停用：${skillId}`)
    action.skillId = skill.id
  }
  const bound = catalog.load(action.skillId)
  if (!bound) throw new Error(`快捷动作绑定的技能已卸载或停用：${action.skillId}（具名失效，不绕过重新注入）`)
  action.updatedAt = nowIso()
  writeQuickActions(file, store)
  return { ...action, skill: { id: bound.id, title: bound.name } }
}

/** mike deleteQuickAction 同规则：选中才删（「已删」与「从来不是你的」分开）。 */
function deleteQuickAction(file, id) {
  const store = readQuickActions(file)
  const index = store.actions.findIndex((item) => item.id === id)
  if (index === -1) throw new Error(`快捷动作不存在：${id}`)
  store.actions.splice(index, 1)
  writeQuickActions(file, store)
  return { id }
}

/** mike listQuickActions 同规则：surface 过滤，order asc + createdAt asc 稳定排序；
 * 绑定技能已卸载/停用的动作隐藏（不回视图）——旧引用不能借列表露面。 */
async function listQuickActions(file, catalog, surface) {
  await catalog.ensureLoaded()
  const checked = quickActionSurface(surface === '' ? undefined : surface)
  const rows = readQuickActions(file).actions
    .filter((action) => action.surface === checked)
    .sort((left, right) => left.order - right.order || left.createdAt.localeCompare(right.createdAt))
  const hydrated = []
  for (const action of rows) {
    const skill = catalog.load(action.skillId)
    if (!skill) continue
    hydrated.push({ ...action, skill: { id: skill.id, title: skill.name } })
  }
  return { ok: true, surface: checked, actions: hydrated, hidden: rows.length - hydrated.length }
}

function installFromZip(buffer, options = {}) {
  // P12-W01：限额/定位/前段抽为 unzipSkillPackage 单一真源（inspectPackage 同用）。
  const { files, meta, content, contentHash, sizeBytes } = unzipSkillPackage(buffer)
  if (options.inspectedHash !== undefined && contentHash !== options.inspectedHash) {
    throw new Error('技能内容已变化，请重新检视')
  }
  // P12-W02（A0647/A0649/A0651）ZIP 导入边界：对解出的 SKILL.md 文本先跑 Mike
  // 元数据校验——发生在任何落盘/暂存之前（无 metadata 的普通包返回 null，行为不变）。
  const mike = validateMikeMetadata({ name: meta.name, content, root: null, files })
  // P02-W56（U0110/U0101）：DOCX 资产校验接 assets.js——发生在任何落盘之前
  // （P12-W02 同款先验后落）：包内 .docx 成员过最小 ZIP 校验（假 ZIP/缺
  // word/document.xml 具名拒绝）；SKILL.md 引用对账报告随 manifest 落盘（引用
  // 未在包内报文件名；跨包/外仓引用合法→报告不拒装）。
  const assetReport = validateSkillPackage(files)
  // A0609/A1085 授权门：含脚本/hooks 的包必须先检视并显式授权（HTTP 头
  // x-scripts-authorized:'1' 或 body scriptsAuthorized:true）或显式 overwrite=true
  // 才放行；未授权得具名拒绝，不落任何半安装目录。
  const facts = packageRiskFacts(files, content)
  if ((facts.hooks.length > 0 || facts.scripts.length > 0) && options.scriptsAuthorized !== true && options.overwrite !== true) {
    throw new Error('该技能包含脚本/hooks，请先在技能页检视并授权后安装')
  }
  const target = join(SKILLS_DIR, meta.name)
  if (existsSync(target) && options.overwrite !== true) throw new Error(`技能已安装：${meta.name}（overwrite=true 可覆盖）`)
  const staging = join(SKILLS_DIR, `.${meta.name}.${randomUUID()}.installing`)
  ensureDir(staging)
  try {
    // P02-W56（U0110）：原二进制附件安装时逐字节复制（installAssets 统一写面，
    // 原 writePackageFiles 并入）。
    installAssets(staging, files)
    writeFileSync(join(staging, 'manifest.json'), `${JSON.stringify({
      name: meta.name,
      source: 'import',
      category: meta.category,
      version: meta.version,
      // P12-W02（A0649/A0647）：Mike 包来源字段随 manifest 落盘（普通包为空）。
      ...mikeManifestFields(mike),
      contentHash,
      // A0609：授权与脚本清单随 manifest 落盘，绑定 contentHash+version。
      scriptsAuthorized: options.scriptsAuthorized === true,
      scripts: facts.scripts.map((file) => file.relative),
      installedAt: nowIso(),
      fileCount: files.length,
      sizeBytes,
      // P02-W56（U0110）：引用对账报告（引用未在包内报文件名；无未解析引用不写字段）。
      ...(assetReport.unresolved.length > 0 ? { assetReferences: assetReport.unresolved } : {}),
    }, null, 2)}\n`, 'utf8')
    // K0202 覆盖原子性：暂存写完且 manifest 落盘后才回收旧包；rename 失败
    // 立即 restore(trashToken) 回滚并重抛原错误——失败窗口旧包不再「暂时消失」。
    let trashToken = null
    if (existsSync(target)) trashToken = moveToTrash(meta.name)
    try {
      renameSync(staging, target)
    } catch (renameError) {
      if (trashToken !== null) restore(trashToken)
      throw renameError
    }
  } catch (error) {
    rmSync(staging, { recursive: true, force: true })
    throw error
  }
  return skillView(meta.name)
}

async function skillDetail(skillName, requestHeaders) {
  if (!await managedMethodActive(skillName, requestHeaders)) throw new Error('记忆方法未获有效批准')
  const dir = join(SKILLS_DIR, skillName)
  if (!existsSync(dir)) throw new Error(`技能未安装：${skillName}`)
  const view = packageView(dir, 'manual')
  return {
    ...skillView(skillName),
    content: readFileSync(join(view.root, 'SKILL.md'), 'utf8'),
  }
}

function installInput(input) {
  const fromPath = str(input?.path)
  if (fromPath !== '') {
    const source = resolve(fromPath)
    if (!existsSync(source)) throw new Error(`技能包路径不存在：${source}`)
    // P12-W02（A0647/A0649）：dir 分支在 installFromDir 之前先跑 Mike 元数据
    // 校验；通过则把来源字段透传给 manifest 写出（普通包 null，行为不变）。
    const mike = validateMikeMetadata(packageView(source, 'local'))
    return installFromDir(source, { overwrite: input?.overwrite === true, source: 'local', mike,
      inspectedHash: input.inspectedHash, scriptsAuthorized: input.scriptsAuthorized === true })
  }
  const fromName = str(input?.name)
  if (fromName === '') throw new Error('请提供要安装的技能名或本地包路径')
  validateName(fromName)
  const source = join(MARKET_DIR, fromName)
  if (!existsSync(source)) throw new Error(`市场目录里没有这个技能：${fromName}`)
  const mike = validateMikeMetadata(packageView(source, 'market'))
  return installFromDir(source, { overwrite: input?.overwrite === true, source: 'market', mike })
}

/* ------------------------------------------------------------------ tools -- */

/**
 * P12-W05（A1305/U0169）默认启停种子：lawd 办案技能族（caseworkRoot 下的
 * lawd-* 目录）与 law-student 训练资产默认关闭，用户在技能目录面显式
 * activation 启用。仅当 activation 文件尚不存在（用户从未显式启停过任何
 * 技能）时写入；已有文件一律不动（尊重既有选择）。写法照抄 SkillsCatalog
 * setEnabled 的 tmp+renameSync 原子替换。多余 ID 在 disabled 集合无副作用。
 */
function seedCaseworkDefaultDisabled(locations, caseworkRoot) {
  const activationPath = join(locations.customRoot, '.activation.json')
  if (existsSync(activationPath)) return
  const lawdIds = readdirSync(caseworkRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith('lawd-'))
    .map((entry) => entry.name)
  const disabled = [...lawdIds, 'law-student-session'].sort()
  mkdirSync(locations.customRoot, { recursive: true })
  writeFileSync(activationPath + '.tmp', JSON.stringify({ version: 1, disabled }) + '\n', { encoding: 'utf8', mode: 0o600 })
  renameSync(activationPath + '.tmp', activationPath)
}

/* ----------------------------------------------------------------- P13-W45（A0917）异步安装作业簿 -- *
 * 任务簿存 userSkillRoot 同级隐藏目录 .install-jobs/<jobId>.json，字段
 * {jobId,sourcePath,overwrite,status,error,installed,startedAt,updatedAt} + stages
 * （实际走过的阶段序列，验收「阶段序列真实可见」的凭据）。start 校验技能目录存在后
 * 立即回 jobId，异步调 catalog.installFromPath 以 onStage 回写 status；同一
 * sourcePath 在途 job 再次 start 返回同一 jobId（不并发第二装）；重启加载把非终态
 * job 改标 interrupted（保已装目录原样，不回滚不假装成功），可读可重试（再 start）。
 * 写盘走 tmp+renameSync 原子替换（setEnabled 同款）。 */
const TERMINAL_JOB_STATUSES = new Set(['completed', 'failed', 'interrupted'])

function createInstallJobService({ userSkillRoot, catalog }) {
  const jobsRoot = join(dirname(resolve(userSkillRoot)), '.install-jobs')
  mkdirSync(jobsRoot, { recursive: true })
  const jobs = new Map()
  const inFlight = new Map()
  const recordPath = (jobId) => join(jobsRoot, `${jobId}.json`)
  const write = (record) => {
    record.updatedAt = nowIso()
    jobs.set(record.jobId, record)
    // 集成反馈修复（三轮整组同点崩根因 A）：作业簿写盘失败不再外抛。异步 onStage
    // 链里 write 抛 ENOENT（作业簿目录被清理）会穿透 installFromPath，链内 catch
    // 二次 write 再抛，越出后台 IIFE 成未捕获 rejection 崩宿主 node 进程。内存账
    // jobs 仍是状态真源（status() 照常可读），落盘失败具名降级；目录恢复后由下一
    // 次 write 自愈，降级窗口经 stderr 具名可见。
    try {
      writeFileSync(recordPath(record.jobId) + '.tmp', JSON.stringify(record) + '\n', 'utf8')
      renameSync(recordPath(record.jobId) + '.tmp', recordPath(record.jobId))
    } catch (error) {
      process.stderr.write(`[juscite-skills] install job ${record.jobId} record write degraded (status kept in memory): ${error instanceof Error ? error.message : String(error)}\n`)
    }
  }
  for (const entry of readdirSync(jobsRoot, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue
    try {
      const record = JSON.parse(readFileSync(join(jobsRoot, entry.name), 'utf8'))
      if (!TERMINAL_JOB_STATUSES.has(record.status)) {
        record.status = 'interrupted'
        write(record)
      } else jobs.set(record.jobId, record)
    } catch (error) {
      process.stderr.write(`[juscite-skills] install job record ${entry.name} unreadable: ${error instanceof Error ? error.message : String(error)}\n`)
    }
  }
  const status = (jobId) => jobId
    ? jobs.get(str(jobId)) ?? null
    : [...jobs.values()].sort((a, b) => (a.startedAt < b.startedAt ? -1 : 1))
  function start(sourcePath, overwrite = false) {
    if (skillsDisabledByConfig()) throw new NamedApiError('skills_disabled', '技能面已关闭，不能启动安装', 503)
    const resolved = resolve(str(sourcePath).trim())
    if (!existsSync(resolved) || !statSync(resolved).isDirectory()) throw new Error(`技能目录不存在：${resolved}`)
    const existingJobId = inFlight.get(resolved)
    if (existingJobId) {
      const job = jobs.get(existingJobId)
      if (job && !TERMINAL_JOB_STATUSES.has(job.status)) return job
    }
    const jobId = randomUUID()
    const record = { jobId, sourcePath: resolved, overwrite: overwrite === true, status: 'queued', error: null, installed: null, stages: [], startedAt: nowIso(), updatedAt: nowIso() }
    write(record)
    inFlight.set(resolved, jobId)
    // 安装脱钩运行（start 立即回 jobId）；25ms 启动延迟保证 start 应答先落客户端
    // （jobId/queued 可观察），同时让同路径并发 start 落在去重窗口内（同 jobId，
    // 不并发第二装）。
    void (async () => {
      await new Promise((resolveTimeout) => setTimeout(resolveTimeout, 25))
      try {
        const installed = await catalog.installFromPath(resolved, overwrite === true, (stage, error) => {
          if (!record.stages.includes(stage)) record.stages.push(stage)
          record.status = stage
          if (stage === 'failed') record.error = error instanceof Error ? error.message : String(error)
          write(record)
        })
        record.status = 'completed'
        record.installed = installed
        write(record)
      } catch (error) {
        record.status = 'failed'
        record.error = error instanceof Error ? error.message : String(error)
        write(record)
      } finally {
        if (inFlight.get(resolved) === jobId) inFlight.delete(resolved)
      }
    })()
    return record
  }
  return { start, status, jobsRoot }
}

export function apply(ctx, config = {}) {
  // Juscite 宿主 compat 补丁（批7-01，主仓 issue #19；上游基线 2eeefb3c50 原样无此段）：
  // 上游 DSH 对无 execute 的 defineTool 惰性校验（skills 七工具在 engine 内只走
  // /api/juscite-skills HTTP 面），Juscite 宿主翻译面挂载期硬校验 execute 必有
  // （runtime/src/host/dsh/wire/translate.ts）。以下 execute 逐字镜像各自 HTTP
  // 路由 handler 的内部函数调用（catalog/skillDetail/installInput/uninstall/
  // restore/installFromZip/saveCustom），能力语义零新增。
  ctx.tools.register(defineTool({
    name: 'skill_catalog',
    description:
      '列出本机可安装/已安装的法律技能包（$DSH_HOME/skill-market 与 $DSH_HOME/skills）。'
      + '用户问「有哪些技能」「装了什么」「能不能更新」时使用；安装/卸载用 skill_install / skill_uninstall。',
    parameters: {},
    execute: async () => ({ ok: true, ...catalog() }),
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          skills: { type: 'array', required: true, items: SKILL_VIEW_SCHEMA },
          categories: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                key: { type: 'string', required: true },
                count: { type: 'integer', required: true },
              },
            },
          },
          installedCount: { type: 'integer', required: true },
          marketCount: { type: 'integer', required: true },
          skillsDir: { type: 'string', required: true },
          marketDir: { type: 'string', required: true },
          trash: { type: 'array', required: true, items: TRASH_VIEW_SCHEMA },
        },
      },
      render: (value) => `技能：已装 ${value.installedCount} / 可装 ${value.marketCount}`,
    },
  }))

  ctx.tools.register(defineTool({
    name: 'skill_get',
    description: '读取一个已安装技能的 SKILL.md 全文（用于确认它要求什么、引用哪些资源）。',
    parameters: {
      name: { type: 'string', required: true, description: '技能名（lowercase-hyphen）.' },
    },
    execute: async (args) => {
      const detail = await skillDetail(str(args?.name))
      return { ok: true, skill: { ...detail, content: undefined }, content: detail.content }
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          skill: {
            type: 'object',
            required: true,
            additionalProperties: false,
            properties: { ...SKILL_VIEW_SCHEMA.properties, content: { type: 'string', required: true } },
          },
        },
      },
      render: (value) => value.skill.content.slice(0, 1200),
    },
  }))

  ctx.tools.register(defineTool({
    name: 'skill_install',
    description:
      '安装一个法律技能包：给 name 从本地市场目录装，或给 path 从任意本地目录装。'
      + '装到 $DSH_HOME/skills 后，DSH 原生 skill 工具可直接按名字加载。',
    parameters: {
      name: { type: 'string', description: '市场目录里的技能名（与 path 二选一）.' },
      path: { type: 'string', description: '本地技能包目录的绝对路径（与 name 二选一）.' },
      overwrite: { type: 'boolean', description: '已安装时覆盖（原包进回收站，可恢复）.' },
    },
    execute: async (args) => refreshed(installInput(args ?? {})),
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: { ok: { type: 'boolean', required: true }, skill: SKILL_VIEW_SCHEMA },
      },
      render: (value) => `已安装技能：${value.skill.name}`,
    },
  }))

  ctx.tools.register(defineTool({
    name: 'skill_uninstall',
    description: '卸载一个技能（移入回收站，可用返回的 token 通过 skill_restore 恢复）。',
    parameters: {
      name: { type: 'string', required: true, description: '技能名.' },
    },
    execute: async (args) => uninstallAndRefresh(str(args?.name)),
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          token: { type: 'string', required: true, description: '恢复凭据.' },
        },
      },
      render: (value) => `已卸载（可恢复：${value.token}）`,
    },
  }))

  ctx.tools.register(defineTool({
    name: 'skill_restore',
    description: '把回收站里的技能恢复到 $DSH_HOME/skills。',
    parameters: {
      token: { type: 'string', required: true, description: 'skill_uninstall 返回的恢复凭据.' },
    },
    execute: async (args) => refreshed(restore(str(args?.token))),
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: { ok: { type: 'boolean', required: true }, skill: SKILL_VIEW_SCHEMA },
      },
      render: (value) => `已恢复技能：${value.skill.name}`,
    },
  }))

  ctx.tools.register(defineTool({
    name: 'skill_import_zip',
    description: '导入一个 `.zip` 技能包（包内需有 SKILL.md；≤25MB、解压 ≤50MB、≤500 文件）。',
    parameters: {
      path: { type: 'string', required: true, description: 'zip 文件绝对路径.' },
      overwrite: { type: 'boolean', description: '已安装时覆盖.' },
    },
    execute: async (args) => {
      const file = resolve(str(args?.path))
      if (!existsSync(file)) throw new Error(`技能包不存在：${file}`)
      if (!file.toLowerCase().endsWith('.zip')) throw new Error('请选择 .zip 技能包')
      return refreshed(installFromZip(readFileSync(file), { overwrite: args?.overwrite === true }))
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: { ok: { type: 'boolean', required: true }, skill: SKILL_VIEW_SCHEMA },
      },
      render: (value) => `已导入技能：${value.skill.name}`,
    },
  }))

  ctx.tools.register(defineTool({
    name: 'skill_save_custom',
    description:
      '新建或更新一个自定义技能：写 SKILL.md（缺 frontmatter 时自动补 name/description），'
      + '落 $DSH_HOME/skills。适合把一类反复用到的办案要求固化成技能。',
    parameters: {
      name: { type: 'string', required: true, description: '技能显示名（中文可用；落盘会转成 lowercase-hyphen）.' },
      instruction: { type: 'string', required: true, description: 'SKILL.md 全文（Markdown，可带 frontmatter）.' },
      description: { type: 'string', description: '没有 frontmatter 时用的描述.' },
      category: { type: 'string', description: '分类，默认「我的技能」.' },
    },
    execute: async (args) => refreshed(saveCustom(args ?? {})),
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: { ok: { type: 'boolean', required: true }, skill: SKILL_VIEW_SCHEMA },
      },
      render: (value) => `已保存技能：${value.skill.name}`,
    },
  }))

  // P06-W56（U0077）：方法资产运行面——skill_* 工具注册之后挂载；catalog 即本文件
  // catalog() 同一目录面（skillsDir 定位不改动），assets 路由 /api/juscite-skills/assets/{run,status}。
  mountSkillsAssets(ctx, { catalog })

  const json = (payload, status = 200) => Response.json(payload, { status })

  // 技能域搬迁承接面（2026-11-25，主-5 小木作搬迁·登记单规则 4）：目录/注入/
  // 自定义箱三服务组装 + /api/juscite-skills-catalog/* 13 条 exact 路由 + 四模型
  // 工具（search_skills/load_skill/refresh_skills/install_skill）EXACT-NAME 出线。
  // 定位链全链无着落（JUSCITE_DATA_DIR 缺席）= 此处具名抛错（挂载失败不静默
  // ——与 docs shelf/cases registry 同款 fail-closed）；与既有 /api/juscite-skills
  // 管理面互不重叠路径段，既有面零触碰（器官禁令）。
  // P12-W05（A1305/U0169）：lawd 办案技能族发现根注入 + 训练资产默认关闭种子
  // + casework_citation_review 验真只读工具。resolveCatalogLocations 的
  // config.skillRoots 是替换语义（非空即弃 env 根），所以把 env 打包树根一并
  // 并入（serve-entry/探针注入缝都保真，零既有根回归）；caseworkRoot 随插件
  // 树走（staged 副本同构）。种子只在 activation 文件尚不存在时写（用户显式
  // 启停过的选择不动），写法照抄 setEnabled 的 tmp+renameSync 原子替换。
  const caseworkRoot = join(dirname(fileURLToPath(import.meta.url)), 'casework-assets')
  const envSkillRoots = (process.env.JUSCITE_SKILL_ROOTS ?? '').split(delimiter).map((part) => part.trim()).filter(Boolean)
  const caseworkConfig = {
    ...config,
    skillRoots: [...(Array.isArray(config.skillRoots) ? config.skillRoots : []), ...envSkillRoots, caseworkRoot],
  }
  seedCaseworkDefaultDisabled(resolveCatalogLocations(caseworkConfig), caseworkRoot)
  const skillsCatalog = createSkillsCatalogService({ ...caseworkConfig, managedMethodRoot: SKILLS_DIR })
  skillsCatalog.caseworkRoot = caseworkRoot
  skillsCatalog.ownedSkillDirectories = { installed: SKILLS_DIR, market: MARKET_DIR, legacyTrash: TRASH_DIR }
  mountCatalogFace(ctx, skillsCatalog, json)
  registerCatalogTools(ctx, skillsCatalog)
  mountCaseworkCitationReview(ctx, skillsCatalog)

  const apiRoute = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-skills${path}`,
    methods,
    requestBody: 'buffered',
    fetch: async (request) => {
      try {
        return await handler(request)
      } catch (error) {
        return json({ ok: false, code: error.code, ...(error.code?.startsWith("asset_")?{assetCode:error.code}:{}), error: error instanceof Error ? error.message : String(error) }, error.status || 400)
      }
    },
  }))

  async function refreshed(skill) {
    await skillsCatalog.catalog.refresh()
    return {ok:true,skill}
  }
  async function uninstallAndRefresh(name) {
    const result=uninstall(name)
    await skillsCatalog.catalog.refresh()
    return result
  }
  const personas=createPersonasService({dataDir:process.env.JUSCITE_DATA_DIR})
  mountPersonasFace({apiRoute,json},personas)
  const assets = createAssetsService({ personas, catalog: skillsCatalog.catalog, customBin: skillsCatalog.bin,
    installed: SKILLS_DIR, skillsDisabledByConfig, readManifest, saveCustom, moveToTrash, packageView, validateMikeMetadata, semver:new RegExp(MIKE_METADATA_SCHEMA.properties.metadata.properties.version.pattern), NamedApiError })
  skillsCatalog.guardAsset = assets.setEnabled
  apiRoute('/state', ['GET', 'HEAD'], async () => json({ ok: true, ...catalog(), methodCounts: await assets.methodCounts([]) }))
  apiRoute('/assets', ['GET','HEAD'], async request => {
    const q = new URL(request.url).searchParams
    return json({ ok:true, ...await assets.read(q.get('type'), q.get('id'), q.get('pack')) })
  })
  apiRoute('/method-counts',['GET','HEAD'], async request => json(await assets.methodCounts((new URL(request.url).searchParams.get('areas')||'').split(',').filter(Boolean))))
  for (const action of ['create','update','delete','prepare-role-turn','adopt-workshop-draft','instantiate-template']) {
    apiRoute('/assets/'+action, ['POST'], async request => {
      const headers = ctx.connection.requestHeaders?.() ?? request.headers
      const body=await request.json()
      if(action==='create'&&body.packPath)return json(await assets.importPack(body.packPath))
      return json(await assets.execute(action, body, headers, request.signal))
    })
  }
  for (const type of ['skill','workflow','agent','playbook']) for (const action of ['list','get','create','update']) {
    ctx.tools.register(defineTool({
      name: 'asset_'+action+'_'+type, policy:'on-request',
      description: '本机方法资产 '+action+' '+type+'。写入需审批，不执行工作流或授予权限。',
      parameters: {
        assetId:{type:'string',required:action!=='list',description:'稳定资产编号'},
        expectedRevision:{type:'integer',required:action==='update',description:'编辑前版本'},
        fields:{type:'object',additionalProperties:true,description:'标题 title、正文 body 及本类型元数据'},
      },
      async execute(args,exec) {
        if(action==='list'||action==='get')return assets.read(type, action==='get'?args.assetId:null)
        return assets.execute(action,{...args.fields,assetType:type,assetId:args.assetId,expectedRevision:args.expectedRevision},ctx.connection.requestHeaders?.()??{},exec?.signal)
      },
    }))
  }
  apiRoute('/skill', ['GET', 'HEAD'], async (request) => {
    const skillName = str(new URL(request.url).searchParams.get('name'))
    if (skillName === '') return json({ ok: false, error: '缺少技能名' }, 400)
    const detail = await skillDetail(skillName, request.headers)
    return json({ ok: true, skill: { ...detail, content: undefined }, content: detail.content })
  })
  apiRoute('/install', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json(await refreshed(installInput(body.builtinId?{path:assets.packagePath(body.builtinId)}:body)))
  })
  apiRoute('/uninstall', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json(await uninstallAndRefresh(str(body.name)))
  })
  apiRoute('/restore', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json(await refreshed(restore(body.token)))
  })
  apiRoute('/save-custom', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json(await refreshed(saveCustom(body)))
  })
  apiRoute('/import', ['POST'], async (request) => {
    const type = request.headers.get('content-type') ?? ''
    if (type.includes('application/zip') || type.includes('application/octet-stream')) {
      const buffer = Buffer.from(await request.arrayBuffer())
      return json(await refreshed(installFromZip(buffer, {
        overwrite: request.headers.get('x-overwrite') === '1',
        // A0609/A1085：授权走显式头（面板「脚本授权」开关确认后随导入发送）。
        scriptsAuthorized: request.headers.get('x-scripts-authorized') === '1',
      })))
    }
    const body = (await request.json()) ?? {}
    const file = resolve(str(body.path))
    if (!existsSync(file)) return json({ ok: false, error: `技能包不存在：${file}` }, 400)
    if (!file.toLowerCase().endsWith('.zip')) return json({ ok: false, error: '请选择 .zip 技能包' }, 400)
    return json(await refreshed(installFromZip(readFileSync(file), {
      inspectedHash: body.inspectedHash,
      overwrite: body.overwrite === true,
      scriptsAuthorized: body.scriptsAuthorized === true,
    })))
  })
  apiRoute('/trash', ['GET', 'HEAD'], async () => json({ ok: true, trash: listTrash() }))
  // ---- P13-W45（A0917/C097/U0107/U0109/K0451）异步安装作业簿 + 装前预览 + 资产导入 ----
  const installJobs = createInstallJobService({ userSkillRoot: skillsCatalog.locations.userSkillRoot, catalog: skillsCatalog.catalog })
  // start：立即回 jobId；轮询走 status。同一 sourcePath 在途再 start 返回同一 jobId。
  apiRoute('/install-jobs/start', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    const job = installJobs.start(str(body.sourcePath), body.overwrite === true)
    return json({ ok: true, jobId: job.jobId, status: job.status })
  })
  // status：{jobId} 读单个；空 body 读全清单（重启后 interrupted 标定可读）。
  apiRoute('/install-jobs/status', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    const jobId = str(body.jobId)
    return json(jobId === ''
      ? { ok: true, jobs: installJobs.status() }
      : { ok: true, job: installJobs.status(jobId) })
  })
  // C097 装前离线预览：只读解析 SKILL.md+manifest，返回名称/版本/文件数/清单/
  // 风险/渠道声明，不触安装、不产生安装记录；标题（Unicode 显示文本，允许中文）
  // 含控制字符时 400 具名报字段，日志不回显原值。
  const channelDeclaredOf = (files) => {
    const entry = files.find((file) => file.relative === 'catalog.json')
    if (!entry) return false
    try {
      const channel = JSON.parse(entry.data.toString('utf8'))?.channel
      return channel === 'public' || channel === 'controlled'
    } catch {
      return false
    }
  }
  apiRoute('/preview', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    const sourcePath = resolve(str(body.path))
    if (!existsSync(sourcePath)) return json({ ok: false, error: `技能包路径不存在：${sourcePath}` }, 400)
    let report
    let channelDeclared = false
    if (sourcePath.toLowerCase().endsWith('.zip')) {
      const buffer = readFileSync(sourcePath)
      report = inspectZip(buffer)
      channelDeclared = channelDeclaredOf(unzipSkillPackage(buffer).files)
    } else {
      // 清单三不变量（A0700）在此具名拒绝（重复显示名要对已装/市场清单，先
      // ensureLoaded）；legacy 无清单面放行到 inspectDir。
      await skillsCatalog.catalog.ensureLoaded()
      previewSkillManifest(sourcePath, skillsCatalog.catalog.skills)
      report = inspectDir(sourcePath)
      const declarationPath = join(sourcePath, 'catalog.json')
      channelDeclared = existsSync(declarationPath) && channelDeclaredOf([{ relative: 'catalog.json', data: readFileSync(declarationPath) }])
    }
    const title = str(report.title) || str(report.name)
    if (/[\u0000-\u001F\u007F]/.test(title)) {
      process.stderr.write('[juscite-skills] preview refused: skill_title_control_char (field name; 原值不回显)\n')
      return json({ error: 'skill_title_control_char', field: 'name' }, 400)
    }
    return json({
      ok: true,
      name: report.name,
      title,
      version: report.version,
      fileCount: report.fileCount,
      files: report.files.slice(0, 200),
      risks: { scripts: report.scripts, riskHints: report.riskHints },
      channelDeclared,
      shadowsInstalled: report.shadowsInstalled,
    })
  })
  // U0107/U0109/K0451：工作流包导入——confirm 缺省 false 只回成员/版本/连接器
  // 需求预览（不落位）；confirm:true 校验全过才按暂存整树落位，失败不留半包。
  apiRoute('/assets/import', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json(await assets.importAsset(str(body.sourcePath), { overwrite: body.overwrite === true, confirm: body.confirm === true }))
  })
  // 已导入资产及 owner/read/edit 可见性清单（jurisdiction 徽标数据面）。
  apiRoute('/assets/list', ['POST'], async () => json({ ok: true, assets: await assets.listImported() }))
  // 只读资产另存副本：<id>-copy，原资产一个字节不改。
  apiRoute('/assets/copy', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json(await assets.copyAsset(str(body.assetId)))
  })
  // ---- P12-W01 六条具名路由（照现 apiRoute 写法）----
  // A0609 主项：检视（只读不落盘）——path 是 ZIP 或目录绝对路径。
  apiRoute('/inspect', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    const file = resolve(str(body.path))
    if (!existsSync(file)) return json({ ok: false, error: `技能包路径不存在：${file}` }, 400)
    if (file.toLowerCase().endsWith('.zip')) return json({ ok: true, inspect: inspectZip(readFileSync(file)) })
    return json({ ok: true, inspect: inspectDir(file) })
  })
  // K0085：改显示标题——只动 manifest.json 的 title 字段，name/slug/目录名不动。
  apiRoute('/rename', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    const skillName = str(body.name)
    const title = str(body.title)
    if (skillName === '' || title === '') throw new Error('请提供技能名与新标题')
    validateName(skillName)
    const dir = join(SKILLS_DIR, skillName)
    if (!existsSync(dir)) throw new Error(`技能未安装：${skillName}`)
    protectAsset(dir)
    const manifest = readManifest(dir) ?? {}
    writeFileSync(join(dir, 'manifest.json'), `${JSON.stringify({ ...manifest, title }, null, 2)}\n`, 'utf8')
    return json({ ok: true, skill: skillView(skillName) })
  })
  // K0085：ZIP 导出——zipWrite store-only 写出包内全部文件（沿用 walkFiles 排除）。
  apiRoute('/export', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    const skillName = str(body.name)
    if (skillName === '') throw new Error('请提供技能名')
    validateName(skillName)
    const dir = join(SKILLS_DIR, skillName)
    if (!existsSync(dir)) throw new Error(`技能未安装：${skillName}`)
    const view = packageView(dir, 'manual')
    const files = walkFiles(view.root).map((file) => ({ relative: file.relative, data: readFileSync(file.path) }))
    const zip = writeZipEntries(files)
    return json({ ok: true, zip: zip.toString('base64'), fileCount: files.length, contentHash: view.contentHash })
  })
  // A0704：管理面停用桥接——catalog setEnabled（停用后发现/计划都不注入，恢复保原 ID）。
  // A0044/A0704 共用：目录发现是异步的，挂载期预热只扫一次——本管理面刚装好的
  // 包可能落在「已装但 catalog 未扫」窗口，桥接前 ensureLoaded，找不到就 refresh
  // 一次再操作（不改变 setEnabled/setHidden 本身语义）。
  const catalogIdOf = async (skillName) => {
    await skillsCatalog.catalog.ensureLoaded()
    const id = skillView(skillName).name
    if (!skillsCatalog.catalog.skills.some((skill) => skill.id === id)) await skillsCatalog.catalog.refresh()
    return id
  }
  apiRoute('/disable', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    const skillName = str(body.name)
    if (skillName === '') throw new Error('请提供技能名')
    validateName(skillName)
    if (!existsSync(join(SKILLS_DIR, skillName))) throw new Error(`技能未安装：${skillName}`)
    const id = await catalogIdOf(skillName)
    await assets.setEnabled(id, body.enabled === true, ctx.connection.requestHeaders?.()??request.headers, request.signal)
    return json({ ok: true, skill: skillView(skillName), enabled: body.enabled === true })
  })
  // A0044：隐藏/恢复——catalog setHidden（隐藏不删文件、不改变启停；显式 ID 仍可 load）。
  apiRoute('/hidden', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    const skillName = str(body.name)
    if (skillName === '') throw new Error('请提供技能名')
    validateName(skillName)
    if (!existsSync(join(SKILLS_DIR, skillName))) throw new Error(`技能未安装：${skillName}`)
    const id = await catalogIdOf(skillName)
    skillsCatalog.catalog.setHidden(id, body.hidden === true)
    return json({ ok: true, skill: skillView(skillName), hidden: body.hidden === true })
  })
  // A0609：脚本授权标记写入 manifest（contentHash+version 绑定）。
  apiRoute('/authorize', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    const skillName = str(body.name)
    if (skillName === '') throw new Error('请提供技能名')
    validateName(skillName)
    const dir = join(SKILLS_DIR, skillName)
    if (!existsSync(dir)) throw new Error(`技能未安装：${skillName}`)
    const view = packageView(dir, 'manual')
    const manifest = readManifest(dir) ?? {}
    const facts = packageRiskFacts(walkFiles(view.root), view.content)
    writeFileSync(join(dir, 'manifest.json'), `${JSON.stringify({
      ...manifest,
      scriptsAuthorized: body.scriptsAuthorized === true,
      scripts: facts.scripts.map((file) => file.relative),
      contentHash: view.contentHash,
      version: Number(manifest.version) || view.version,
    }, null, 2)}\n`, 'utf8')
    return json({ ok: true, skill: skillView(skillName) })
  })

  // ---- P01-W57（K0086/U0112）技能私有材料托管面 ----
  // 托管副本存技能数据根（config.dataRoot，缺省 JUSCITE_DATA_DIR 同 catalog.js
  // 定位链；全链无着落具名抛=fail-closed 不开第二份数据面），而非技能包内目录。
  // G2 柜台只收 exact 路由且方法闭集 GET/HEAD/POST（runtime host/dsh/counter.ts），
  // 故施工单接口 /api/juscite-skills/{skillId}/materials[/{materialId}][/download]
  // 按 client-api.mjs 同款 route 形状落地：skillId/materialId 走 query/body，
  // 「DELETE {materialId} 确认移除」落地为 POST /materials/remove（闭集内等义）。
  // 列表/下载/移除与全插件同走 /v1/dsh/plugin-api 现认证面；零 defineTool、零
  // catalog 注入——不入模型工具、资源检索或默认上下文。
  const dataRoot = typeof config.dataRoot === 'string' && config.dataRoot.trim() !== ''
    ? config.dataRoot.trim()
    : (process.env.JUSCITE_DATA_DIR ?? '').trim()
  if (dataRoot === '') {
    throw new Error('技能材料存储位置无着落：需要 config.dataRoot 或 JUSCITE_DATA_DIR（fail-closed，不开第二份数据面）')
  }
  const materialsRoot = join(resolve(dataRoot), 'skills-materials')
  const requireInstalledSkill = (skillId) => {
    validateName(skillId)
    if (!existsSync(join(SKILLS_DIR, skillId))) throw new Error(`技能未安装：${skillId}`)
    return skillId
  }
  // GET 列表（?skill=）；POST 上传托管副本 {skill,name,dataBase64,id?}。
  apiRoute('/materials', ['GET', 'POST'], async (request) => {
    if (request.method === 'GET') {
      const skillId = requireInstalledSkill(str(new URL(request.url).searchParams.get('skill')))
      return json({ ok: true, skill: skillId, materials: listSkillMaterials(materialsRoot, skillId) })
    }
    const body = (await request.json()) ?? {}
    const skillId = requireInstalledSkill(str(body.skill))
    return json({ ok: true, material: saveSkillMaterial(materialsRoot, skillId, body) })
  })
  // GET {materialId}/download 原字节（?skill=&id=）；?format=base64 供壳 IPC 文本
  // 通道校对原始字节（sha256 随行，导出 ZIP 同惯例）。
  apiRoute('/materials/download', ['GET', 'HEAD'], async (request) => {
    const params = new URL(request.url).searchParams
    const skillId = requireInstalledSkill(str(params.get('skill')))
    const { meta, data } = readSkillMaterial(materialsRoot, skillId, str(params.get('id')))
    if (params.get('format') === 'base64') {
      return json({ ok: true, material: meta, dataBase64: data.toString('base64') })
    }
    return new Response(data, { headers: {
      'content-type': 'application/octet-stream',
      'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(meta.name)}`,
      'x-juscite-material-sha256': meta.sha256,
    } })
  })
  // 确认移除（施工单 DELETE {materialId} 的闭集等义落地）：{skill,id}——
  // 二次确认在客户端面做；移除即同库清该材料衍生附件缓存。
  apiRoute('/materials/remove', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    const skillId = requireInstalledSkill(str(body.skill))
    return json({ ok: true, removed: removeSkillMaterial(materialsRoot, skillId, body.id) })
  })

  // ---- P02-W56（A0630）Quick actions 一键动作 ----
  // GET 列表（?surface=app|word，order asc + createdAt asc，失效绑定隐藏并带
  // hidden 计数）；POST 创建 {skillId,title?,prompt?,needsMaterial?,enabled?,
  // order?,surface?}；改/删按 G2 闭集（无路径参数）落 POST /quick-actions/update
  // 与 /quick-actions/delete（body 带 id+patch / id）。偏好文件存现 skills 持久
  // 目录（catalog customRoot，与 .activation.json/.hidden.json 同位同原子写）。
  // 绑定校验=现 catalog（仍安装且启用）；卸载/停用后经 refresh 后列表隐藏、
  // 改/建具名拒——旧动作不能绕过重新注入。
  const quickActionsFile = join(skillsCatalog.locations.customRoot, 'quick-actions.json')
  apiRoute('/quick-actions', ['GET', 'HEAD', 'POST'], async (request) => {
    if (request.method === 'GET' || request.method === 'HEAD') {
      return json(await listQuickActions(quickActionsFile, skillsCatalog.catalog, str(new URL(request.url).searchParams.get('surface'))))
    }
    const body = (await request.json()) ?? {}
    return json({ ok: true, action: await createQuickAction(quickActionsFile, skillsCatalog.catalog, body) })
  })
  apiRoute('/quick-actions/update', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    const id = str(body.id)
    if (id === '') throw new Error('请提供快捷动作 ID（id）')
    return json({ ok: true, action: await updateQuickAction(quickActionsFile, skillsCatalog.catalog, id, body) })
  })
  apiRoute('/quick-actions/delete', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    const id = str(body.id)
    if (id === '') throw new Error('请提供快捷动作 ID（id）')
    return json({ ok: true, deleted: deleteQuickAction(quickActionsFile, id) })
  })

  // ---- P14-W70（A0043/U0100）：工作流 email 分享 ACL + 10 份方法 pack 目录 ----
  const sharing = createWorkflowSharing({ dataDir: dataRoot })
  ctx.effect(() => () => sharing.close())
  const packsRootCandidates = [
    typeof config.packsRoot === 'string' && config.packsRoot.trim() !== '' ? config.packsRoot.trim() : '',
    skillsCatalog.locations.assetsSkillRoot ? join(skillsCatalog.locations.assetsSkillRoot, 'packs') : '',
    process.env.JUSCITE_ASSETS_SKILL_ROOT ? join(process.env.JUSCITE_ASSETS_SKILL_ROOT, 'packs') : '',
    resolve(process.cwd(), 'packaging/assets-src/skills/packs'),
    resolve(dirname(fileURLToPath(import.meta.url)), '../../../packaging/assets-src/skills/packs'),
  ].filter(Boolean)
  const packsRoot = packsRootCandidates.find((p) => existsSync(p)) || packsRootCandidates[packsRootCandidates.length - 1]
  const actorOf = (request, body = {}) => ({
    actorId: str(request.headers.get('x-juscite-actor') || body.actorId || 'local-owner'),
    actorEmail: str(request.headers.get('x-juscite-actor-email') || body.actorEmail || ''),
  })
  const shareReply = (fn) => async (request) => {
    try {
      return json({ ok: true, ...(await fn(request)) })
    } catch (error) {
      if (error?.shareError) return json({ ok: false, error: error.code }, error.status || 400)
      return json({ ok: false, error: error?.message || 'share_error' }, 400)
    }
  }
  apiRoute('/shares/upsert', ['POST'], shareReply(async (request) => {
    const body = (await request.json()) ?? {}
    const { actorId, actorEmail } = actorOf(request, body)
    return sharing.upsertShare({
      workflowId: str(body.workflowId),
      actorId,
      actorEmail,
      email: body.email,
      allowEdit: body.allowEdit === true,
      isSystem: body.isSystem === true,
    })
  }))
  apiRoute('/shares/read', ['GET', 'HEAD'], shareReply(async (request) => {
    const params = new URL(request.url).searchParams
    const { actorId, actorEmail } = actorOf(request)
    return sharing.readShares({
      workflowId: str(params.get('workflowId')),
      actorId,
      actorEmail,
    })
  }))
  apiRoute('/shares/update', ['POST'], shareReply(async (request) => {
    const body = (await request.json()) ?? {}
    const { actorId, actorEmail } = actorOf(request, body)
    return sharing.updateShare({
      workflowId: str(body.workflowId),
      actorId,
      actorEmail,
      email: body.email,
      allowEdit: body.allowEdit === true,
    })
  }))
  apiRoute('/shares/revoke', ['POST'], shareReply(async (request) => {
    const body = (await request.json()) ?? {}
    const { actorId, actorEmail } = actorOf(request, body)
    return sharing.revokeShare({
      workflowId: str(body.workflowId),
      actorId,
      actorEmail,
      email: body.email,
    })
  }))
  apiRoute('/shares/copy', ['POST'], shareReply(async (request) => {
    const body = (await request.json()) ?? {}
    const { actorId } = actorOf(request, body)
    const workflowId = str(body.workflowId)
    if (!workflowId) throw new Error('workflow_id_required')
    let zipBase64 = null
    if (existsSync(join(SKILLS_DIR, workflowId))) {
      const view = packageView(join(SKILLS_DIR, workflowId), 'manual')
      const files = walkFiles(view.root).map((entry) => ({ path: entry.relative, data: readFileSync(entry.path) }))
      zipBase64 = writeZipEntries(files).toString('base64')
    }
    return {
      ...sharing.describeCopyDelivery({ workflowId, actorId, email: body.email || null, draftCreated: body.draft === true }),
      zip: zipBase64,
    }
  }))
  apiRoute('/packs', ['GET', 'HEAD'], async () => {
    const installedNames = existsSync(SKILLS_DIR)
      ? readdirSync(SKILLS_DIR, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)
      : []
    const configuredPacksDir = typeof config.packsRoot === 'string' && config.packsRoot.trim() !== ''
      ? config.packsRoot.trim()
      : packsRoot
    const packs = inspectWorkflowPacks({
      packsRoot: configuredPacksDir,
      installedSkills: installedNames,
      configuredConnectors: Array.isArray(config.configuredConnectors) ? config.configuredConnectors : [],
      localOverrides: Array.isArray(config.localPackOverrides) ? config.localPackOverrides : [],
    })
    return json({ ok: true, count: packs.length, packs })
  })

  // ── P12-W06（C007 / A1290 / A0981 / A0988）：本机方法蒸馏草稿（默认关+单任务）与 method_runs 遥测 ──
  const distillService = createDistillDraftsService({
    dataDir: resolve(dataRoot),
    enabled: config.distillEnabled === true,
    piTurn: typeof config.piTurn === 'function' ? config.piTurn : null,
    cancelTurn: typeof config.cancelTurn === 'function' ? config.cancelTurn : null,
    saveCustom,
    onAdopted: () => { try { skillsCatalog?.catalog?.refresh?.() } catch { /* refresh best effort */ } },
    getCurrentSourceHash: typeof config.getCurrentSourceHash === 'function' ? config.getCurrentSourceHash : null,
  })
  mountDistillFace(ctx, distillService, { apiRoute, json })

  const runsService = createRunsService({
    dataDir: resolve(dataRoot),
    checkAssetReady: (catalogId) => {
      const id = String(catalogId || '').trim()
      if (!id) return false
      return existsSync(join(SKILLS_DIR, id))
    },
    checkTemplateReady: typeof config.checkTemplateReady === 'function' ? config.checkTemplateReady : () => false,
    isModelAvailable: typeof config.isModelAvailable === 'function' ? config.isModelAvailable : () => typeof config.executeTurn === 'function',
    executeTurn: typeof config.executeTurn === 'function' ? config.executeTurn : null,
    cancelTurn: typeof config.cancelTurn === 'function' ? config.cancelTurn : null,
  })
  mountRunsFace(ctx, runsService, { apiRoute, json })

  ctx.effect(() => () => {
    try { distillService.close() } catch { /* ignore */ }
    try { runsService.close() } catch { /* ignore */ }
  })
}
