/**
 * P01-W57 资产引用解析断言（U0112）：五类链接/穿越/symlink/围栏与注释/嵌套边界。
 * 跑法：node --test plugins/dsh-engine/skills/test/assets.test.js
 * 解析器原件= mike-workflows workflow_validation.py:15-64（MIT，已转写
 * markdownLinkDestinations；对拍 12/12 见施工回传）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  markdownLinkDestinations,
  stripCommentsAndFences,
  resolveAssetReference,
  assetReferenceReport,
} from '../assets.js'

/** 合成技能根：assets/ 下按给定相对路径落文件（内容=路径文本）。 */
function makeSkillsRoot(files) {
  const root = mkdtempSync(join(tmpdir(), 'p57-assets-'))
  for (const [relative, content] of Object.entries(files)) {
    const absolute = join(root, relative)
    mkdirSync(join(absolute, '..'), { recursive: true })
    writeFileSync(absolute, content ?? relative, 'utf8')
  }
  return root
}

test('五类链接全部识别并解析出目标（中文空格/括号嵌套/反斜线转义/尖括号/URL 编码）', () => {
  const root = makeSkillsRoot({
    'assets/使用 手册.docx': '中文空格',
    'assets/(内 括 号).docx': '嵌套',
    'assets/a(1).docx': '转义',
    'assets/尖 括 号.docx': '尖括号',
    'assets/编码 手册.docx': '编码',
  })
  const markdown = [
    // 中文空格文件名：裸目标在空格处终（mike 原逻辑＝可选标题前的显式边界），要完整
    // 解析须按 mike 惯例走尖括号或 URL 编码——两类形态都合成。
    '[手册](<assets/使用 手册.docx>)',
    '[括号](assets/(内 括 号).docx)',
    '[转义](assets/a\\(1\\).docx)',
    '[尖括号](<assets/尖 括 号.docx>)',
    '[编码](assets/%E7%BC%96%E7%A0%81%20%E6%89%8B%E5%86%8C.docx)',
  ].join('\n')
  const destinations = [...markdownLinkDestinations(markdown)]
  assert.deepEqual(destinations, [
    'assets/使用 手册.docx',
    'assets/(内 括 号).docx',
    'assets/a\\(1\\).docx',
    'assets/尖 括 号.docx',
    'assets/%E7%BC%96%E7%A0%81%20%E6%89%8B%E5%86%8C.docx',
  ])
  // 裸目标空格边界（显式结果，不吞后半段）：与 Python 原函数对拍一致的行为。
  assert.deepEqual([...markdownLinkDestinations('[a](assets/使用 手册.docx)')], ['assets/使用'])
  const report = assetReferenceReport(markdown, root)
  assert.equal(report.unresolved.length, 0, JSON.stringify(report.unresolved))
  assert.deepEqual(
    report.references.map((row) => row.reference),
    ['assets/使用 手册.docx', 'assets/(内 括 号).docx', 'assets/a(1).docx', 'assets/尖 括 号.docx', 'assets/编码 手册.docx'],
  )
  rmSync(root, { recursive: true, force: true })
})

test('穿越拒：assets/%2e%2e/out.docx 解码后含 .. 被显式拒', () => {
  const root = makeSkillsRoot({ 'outside.docx': '包外' })
  const result = resolveAssetReference('assets/%2e%2e/out.docx', root)
  assert.equal(result.unresolved, true)
  assert.match(result.reason, /路径越界/)
  rmSync(root, { recursive: true, force: true })
})

test('symlink 拒：assets/link.docx 指向包外被显式拒（resolveAssetReference 不解引用）', () => {
  const root = makeSkillsRoot({ 'assets/keep.docx': '锚' })
  const outside = join(mkdtempSync(join(tmpdir(), 'p57-out-')), 'out.docx')
  writeFileSync(outside, '包外原件', 'utf8')
  try {
    symlinkSync(outside, join(root, 'assets', 'link.docx'))
    const result = resolveAssetReference('assets/link.docx', root)
    assert.equal(result.unresolved, true)
    assert.match(result.reason, /符号链接拒/)
  } finally {
    rmSync(root, { recursive: true, force: true })
    rmSync(outside, { force: true })
  }
})

test('未引用清单：引用了不存在的 DOCX 资产时显式列出，不静默丢', () => {
  const root = makeSkillsRoot({ 'assets/exists.docx': '在' })
  const report = assetReferenceReport('[a](assets/exists.docx) [b](assets/missing.docx)', root)
  assert.equal(report.references.length, 2, '两条引用都出现在解析结果里')
  assert.deepEqual(report.unresolved, [{ link: 'assets/missing.docx', reason: report.unresolved[0]?.reason }])
  assert.match(report.unresolved[0]?.reason ?? '', /文件不存在/)
  rmSync(root, { recursive: true, force: true })
})

test('围栏与注释内的路径不当资产引用', () => {
  const root = makeSkillsRoot({})
  const markdown = [
    '```markdown',
    '[围栏内](assets/fenced.docx)',
    '```',
    '<!-- [注释内](assets/commented.docx) -->',
    '[真实](assets/real.docx)',
  ].join('\n')
  const stripped = stripCommentsAndFences(markdown)
  assert.equal(stripped.includes('fenced.docx'), false, '围栏被剥离')
  assert.equal(stripped.includes('commented.docx'), false, '注释被剥离')
  assert.deepEqual([...markdownLinkDestinations(stripped)], ['assets/real.docx'])
  rmSync(root, { recursive: true, force: true })
})

test('嵌套边界样本给出显式结果：多重嵌套括号/未闭合尖括号/裸目标带标题', () => {
  const root = makeSkillsRoot({ 'assets/嵌(套(深)).docx': '深嵌套', 'assets/带标题.docx': '标题' })
  // 多重嵌套括号：目的串保持嵌套括号原样（mike 原逻辑嵌套计数），解析为真实文件。
  const nested = resolveAssetReference('assets/嵌(套(深)).docx', root)
  assert.equal(nested.ok, true)
  // 未闭合尖括号：mike 原逻辑不产出（从 ]( +2 重扫），重扫后取下一个真实链接。
  assert.deepEqual(
    [...markdownLinkDestinations('[x](<assets/断.docx 之后 [y](assets/带标题.docx)')],
    ['assets/带标题.docx'],
  )
  assert.deepEqual([...markdownLinkDestinations('[x](assets/带标题.docx "标题")')], ['assets/带标题.docx'])
  const report = assetReferenceReport('[x](assets/带标题.docx "标题")', root)
  assert.equal(report.references[0].ok, true, '带标题的裸目标解析为真实文件')
  rmSync(root, { recursive: true, force: true })
})
