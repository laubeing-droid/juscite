#!/usr/bin/env node
/**
 * 前端 UI 标准检查器（Juscite × DSH 四个 Client 包）。
 *
 * 依据：DESIGN.md（设计系统 token）、docs/UI-STANDARD.md（工程标准）、
 * docs/UI-REVAMP.md（v4 落地）。只做机械可判定项；交互/截图验收由
 * tools/probe-ui-visual.mjs 与 tools/probe-*-ui.mjs 负责。
 *
 * 用法：
 *   node tools/check-ui-standard.mjs           # 人读报告，发现问题退出 1
 *   node tools/check-ui-standard.mjs --json    # 机器可读
 *
 * 环境变量：JUSCITE_RUNTIME_DIR 覆盖引擎 fork 路径（默认 ../juscite-runtime）
 *
 * ── 主仓入册适配注记（批7-11，issue #29，2026-11-21）──────────────────────
 * 源件 = juscite-dsh 冻结仓 @ ffe2c5f tools/check-ui-standard.mjs（129 行，
 * SHA-256 bf81ccb3…），冻结仓只读。本入册件改动仅两处（其余逐行同源）：
 *   ① 头部 `import { REPO } from './lib/engine-profile.mjs'` 摘除——lib/ 不在
 *     本票捞回范围；REPO 以源仓 tools/lib/engine-profile.mjs:32 同一表达式
 *     内联（resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')）。
 *     入册语境解析值落点如实记账：源仓=检出根；本仓 tools/ 位于 docs/ui-assets-dsh/
 *     深两层，REPO=主仓 docs/，故缺省 --design-md 正本=docs/design.md（与主仓
 *     令牌唯一正本同文件），RUNTIME 缺省=juscite/juscite-runtime（不存在→
 *     与源语义等效 exit 2）。
 *   ② 追加 `--design-md <path>` 对照模式（票面 DoD：机检器在主仓可跑，对
 *     docs/design.md 产出对照报告）：本文件白名单常量 vs design.md v2 YAML
 *     typography/radius-ladder 段逐项对照。原 5 包检查主流程（含无参时找不到
 *     引擎 fork 即 exit 2 的源语义）一行未动。
 * 地位：本目录为 DSH 兼容参照档案；主仓 docs/design.md 仍是令牌唯一正本，
 * 本机检器白名单不构成第二设计权威（DSH 模块化铁律 3④）。
 */
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const RUNTIME = process.env.JUSCITE_RUNTIME_DIR ?? join(REPO, '..', 'juscite-runtime')

/** 字号白名单：与 DESIGN.md 的 Typography 音阶一致。 */
const FONT_SIZES = new Set(['11', '12', '12.5', '13', '13.5', '14', '15', '19', '20', '21', '25'])
/** 字重白名单。 */
const FONT_WEIGHTS = new Set(['400', '500', '600'])
/** 圆角白名单（px 值；token/var() 不受限）。 */
const RADII = new Set(['6', '8', '10', '12', '14', '16', '22', '999'])
/** 每个包必须有的机器可检查项。primitives=false 的包是纯卡片（无控件）。 */
const PACKAGES = [
  { name: 'client-cases', primitives: true },
  { name: 'client-laws', primitives: false },
  { name: 'client-redaction', primitives: true },
  { name: 'client-docs', primitives: true },
  { name: 'client-audit', primitives: true },
]

const args = new Set(process.argv.slice(2))
if (args.has('--help') || args.has('-h')) {
  console.log('node tools/check-ui-standard.mjs [--json] [--design-md <docs/design.md 路径>]')
  process.exit(0)
}

/* ── 主仓对照模式（批7-11 #29 追加；确定性正则解析，不引 YAML 库）────────── */
function designMdReport(designMdPath) {
  if (!existsSync(designMdPath)) {
    console.error(`[ui-standard] 找不到 design.md：${designMdPath}`)
    process.exit(2)
  }
  const text = readFileSync(designMdPath, 'utf8')
  const lines = text.split('\n')

  // front matter 界定：开头 --- 到下一个顶级 ---（YAML 正本段，design.md v2）
  let frontEnd = -1
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === '---') { frontEnd = i; break }
  }
  if (frontEnd < 0) {
    console.error('[ui-standard] design.md 无 YAML front matter（--- … ---）')
    process.exit(2)
  }

  // 段定位（顶级键行，无缩进）
  const sectionRange = (name) => {
    const start = lines.findIndex((l) => l === `${name}:`)
    if (start < 0 || start > frontEnd) return null
    let end = frontEnd
    for (let i = start + 1; i < frontEnd; i++) {
      if (/^[A-Za-z][A-Za-z0-9_-]*:/.test(lines[i])) { end = i; break }
    }
    return { start, end }
  }
  const collect = (range, re) => {
    const out = new Set()
    if (!range) return out
    for (let i = range.start; i < range.end; i++) {
      const line = lines[i]
      if (line.trimStart().startsWith('#')) continue // 注释行不入集
      for (const m of line.matchAll(re)) out.add(m[1])
    }
    return out
  }
  // radius-ladder 段专用：档值是列表形态 `key: 4 / 6 / 8 / 10 px`（px 仅行尾一个），
  // 须剥 px 后对值域全提数字；exempt 行（>28px 插画）非阶梯管辖，不入集。
  const collectRadii = (range) => {
    const out = new Set()
    if (!range) return out
    for (let i = range.start; i < range.end; i++) {
      const line = lines[i]
      if (line.trimStart().startsWith('#')) continue
      if (/^\s*exempt:/.test(line)) continue
      const m = line.match(/^\s*[\w-]+:\s*(.+?)\s*$/)
      if (!m) continue
      const value = m[1].split('#')[0].trim() // 剥行内尾注释（如「= Tailwind xl/2xl/3xl」的 2/3 非档值）
      for (const n of value.matchAll(/(\d+(?:\.\d+)?)/g)) out.add(n[1])
    }
    return out
  }

  const radiusRange = sectionRange('radius-ladder')
  const typoRange = sectionRange('typography')
  const jcRadii = collectRadii(radiusRange)
  const jcSizes = collect(typoRange, /fontSize:\s*(\d+(?:\.\d+)?)px/g)
  const jcWeights = collect(typoRange, /fontWeight:\s*'(\d+)'/g)

  const diff = (dsh, jc) => ({
    both: [...dsh].filter((v) => jc.has(v)).sort(),
    dshOnly: [...dsh].filter((v) => !jc.has(v)).sort(),
    jcOnly: [...jc].filter((v) => !dsh.has(v)).sort(),
  })
  const radiiDiff = diff(RADII, jcRadii)
  const sizesDiff = diff(FONT_SIZES, jcSizes)
  const weightsDiff = diff(FONT_WEIGHTS, jcWeights)

  const row = (label, d, extra) =>
    `${label.padEnd(4, ' ')} 共有 {${d.both.join(', ') || '∅'}} | DSH 独有 {${d.dshOnly.join(', ') || '∅'}} | 主仓独有 {${d.jcOnly.join(', ') || '∅'}}${extra ? '；' + extra : ''}`

  console.log(`[ui-standard] design.md 对照模式（批7-11 #29）：${designMdPath}`)
  console.log(`  DSH 白名单出处：本机检器常量（源件 check-ui-standard.mjs:22-26）+ docs/UI-STANDARD.md §2`)
  console.log(`  主仓正本出处：radius-ladder @ 第${radiusRange ? radiusRange.start + 1 : '?'} 行 / typography @ 第${typoRange ? typoRange.start + 1 : '?'} 行（docs/design.md v2 令牌唯一正本）`)
  console.log('')
  console.log(row('圆角', radiiDiff, 'DSH 999=胶囊；主仓 exempt 行（>28px 插画）不入阶梯'))
  console.log(row('字号', sizesDiff, '主仓 14px 地板规则下 ≤13.5px 不生效（design.md typography 注记）'))
  console.log(row('字重', weightsDiff, ''))
  console.log('')
  console.log('[ui-standard] 对照结论：互补非重复（issue #29 对照列）——本报告为信息产出，非 PASS/FAIL 闸；')
  console.log('[ui-standard] docs/design.md 仍为主仓令牌唯一正本，本机检白名单仅作 L2 slots 的 DSH 兼容参照。')
  process.exit(0)
}

if (args.has('--design-md')) {
  const argv = process.argv.slice(2)
  const idx = argv.indexOf('--design-md')
  const designMdPath = argv[idx + 1] && !argv[idx + 1].startsWith('--')
    ? argv[idx + 1]
    : join(REPO, 'design.md')
  designMdReport(designMdPath)
}

if (!existsSync(RUNTIME)) {
  console.error(`[ui-standard] 找不到引擎 fork：${RUNTIME}`)
  console.error('[ui-standard] 设 JUSCITE_RUNTIME_DIR 或用默认 sibling 布局 ../juscite-runtime')
  console.error('[ui-standard] 主仓口径（批7-11 #29）：对 docs/design.md 产出对照报告用 --design-md <路径>')
  process.exit(2)
}

function countMatches(text, regex) {
  return [...text.matchAll(regex)].map((match) => match[1] ?? match[0])
}

function inspect(pkg) {
  const file = join(RUNTIME, 'packages', 'juscite', pkg.name, 'client.js')
  const result = { package: pkg.name, file, ok: true, errors: [], warnings: [], stats: {} }
  if (!existsSync(file)) {
    result.ok = false
    result.errors.push(`缺少文件：${file}`)
    return result
  }
  const text = readFileSync(file, 'utf8')
  const add = (list, message) => { result[list].push(message); if (list === 'errors') result.ok = false }

  /* 颜色：只允许 token，禁止字面量 */
  const hexes = countMatches(text, /#[0-9a-fA-F]{3,8}\b/g)
  if (hexes.length > 0) add('errors', `颜色字面量 hex ×${hexes.length}：${[...new Set(hexes)].slice(0, 6).join(', ')}`)
  const rgbas = countMatches(text, /rgba?\(/g)
  if (rgbas.length > 0) add('errors', `颜色字面量 rgb/rgba ×${rgbas.length}（颜色必须走 --dsw-alias-*）`)

  /* 字号 / 字重 / 圆角 */
  for (const size of new Set(countMatches(text, /font-size:(\d+(?:\.\d+)?)px/g))) {
    if (!FONT_SIZES.has(size)) add('errors', `字号不在音阶内：${size}px（允许 11/12/12.5/13/13.5/14/15/19/20/21/25）`)
  }
  for (const weight of new Set(countMatches(text, /font-weight:(\d+)/g))) {
    if (!FONT_WEIGHTS.has(weight)) add('errors', `字重越权：${weight}（只允许 400/500/600）`)
  }
  for (const radius of new Set(countMatches(text, /border-radius:(\d+)px/g))) {
    if (!RADII.has(radius)) add('errors', `圆角不在白名单：${radius}px（允许 6/8/10/12/14/16/22/999）`)
  }

  /* 动效 / 覆盖 / 焦点 */
  if ((text.match(/transition:\s*all/g) ?? []).length > 0) add('errors', '使用了 transition: all（必须列属性）')
  if (text.includes('!important')) add('warnings', '出现 !important（应靠作用域与 specificity 解决）')
  if ((text.match(/outline:\s*none/g) ?? []).length > 0 && !text.includes('focus-visible')) {
    add('errors', 'outline:none 且没有 focus-visible 替代')
  }

  /* primitives（纯卡片包豁免） */
  if (pkg.primitives) {
    if (!text.includes('@deepseek-ai/dsh-client-ui-primitives')) add('errors', '未使用 ui-primitives')
    if (!/\bcatch\b/.test(text)) add('errors', 'primitives require 没有 try/catch 回退')
  }

  /* 统计（供报告参考） */
  result.stats = {
    lines: text.split('\n').length,
    hooks: countMatches(text, /data-juscite['"]?\s*[:,]\s*['"]([a-z0-9-]+)['"]/g).length,
    fontSizes: [...new Set(countMatches(text, /font-size:(\d+(?:\.\d+)?)px/g))].sort((a, b) => Number(a) - Number(b)),
  }
  return result
}

const results = PACKAGES.map(inspect)
const report = {
  ok: results.every((entry) => entry.ok),
  runtime: RUNTIME,
  results,
  rules: {
    colors: 'hex/rgba 字面量必须为 0（只允许 --dsw-alias-*）',
    fontSizes: [...FONT_SIZES],
    fontWeights: [...FONT_WEIGHTS],
    radii: [...RADII],
    motion: '禁止 transition: all',
    primitives: 'cases/redaction/docs 必须 require ui-primitives 且带 try/catch 回退',
  },
}

if (args.has('--json')) {
  console.log(JSON.stringify(report, null, 2))
} else {
  console.log(`[ui-standard] 引擎 fork：${RUNTIME}`)
  for (const entry of report.results) {
    const tag = entry.ok ? 'PASS' : 'FAIL'
    console.log(`\n[${tag}] ${entry.package}  (${entry.stats.lines ?? '?'} 行, hooks=${entry.stats.hooks ?? '?'})`)
    for (const error of entry.errors) console.log(`  ERROR ${error}`)
    for (const warning of entry.warnings) console.log(`  WARN  ${warning}`)
    if (entry.ok && entry.errors.length === 0 && entry.warnings.length === 0) console.log('  ✓ 无发现')
  }
  console.log(`\n[ui-standard] ${report.ok ? '全部通过' : '存在错误'}`)
}
process.exit(report.ok ? 0 : 1)
