/** P02 组吸收套件：每个施工包一段，按登记顺序跑；整组跑法 node probes/absorb-run.mjs P02。 */
import { section } from './absorb-suite.mjs';
// 各施工包在文件末尾追加一段：section('<包号>', '<标题>', async () => { ... });

// P02-W06 断言共用：worker 直跑驱动（合成材料，不用任何真实模型）。
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
const DOCX_WORKER = join(repo, 'packaging/assets-src/skills/legal_document_formatting/scripts/docx_worker.py');
const SKILL_RUNNER = join(repo, 'packaging/assets-src/skills/legal_document_formatting/scripts/skill_runner.py');
const doc-worker_ZEROCCHANGE = join(repo, 'plugins/dsh-engine/docs/upstream/doc-worker/main/services/documentFormat/docxZeroChange.shared.js');

function runWorker(python, args, cwd) {
  const result = spawnSync(python, ['-X', 'utf8', DOCX_WORKER, ...args], { cwd, encoding: 'utf8', timeout: 120000 });
  let payload = null;
  const lastLine = (result.stdout || '').trim().split(/\r?\n/).filter(Boolean).pop() || '';
  try { payload = JSON.parse(lastLine); } catch { /* 非法 JSON = argparse/崩溃输出，保持 null */ }
  return { ...result, payload, lastLine };
}

section('P02-W06', '文书版式与格式 worker（编号纪律/意见书九节/法院公文 profile/类案报告版式/格式归一副本/引用域刷新）', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs');
  const { default: assert } = await import('node:assert/strict');
  const python = spawnSync('py', ['-X', 'utf8', '-c', 'import sys; print(sys.executable)'], { encoding: 'utf8' }).stdout.trim();
  assert.ok(python && existsSync(python), 'py launcher 可用（worker 直跑前置）');
  // E2E 路由前置：skill root 指向 absorb 资产正本树 + office python 指系统解释器
  //（避免现场建 venv/pip 联网；系统 python 已含 REQUIRED_IMPORTS，2026-12-09 实测）。
  const savedSkillRoots = process.env.JUSCITE_SKILL_ROOTS;
  const savedOfficePython = process.env.JUSCITE_OFFICE_PYTHON;
  process.env.JUSCITE_SKILL_ROOTS = join(repo, 'packaging', 'assets-src', 'skills');
  process.env.JUSCITE_OFFICE_PYTHON = python;

  const work = join(repo, 'probes/out', 'abs-p02w06-' + Date.now());
  mkdirSync(work, { recursive: true });
  const fixture = (name, text) => { const p = join(work, name); writeFileSync(p, text, 'utf8'); return p; };
  let rig;
  try {
    rig = await absorbRig({ plugins: ['docs'], domain: 'docs' });
    const require_ = createRequire(import.meta.url);
    // 用 python-docx 读回产物（与 worker 同依赖面），zip 部件用 python 读（无 fflate 依赖）。
    const pyReadDocx = (docxPath, script) => {
      const result = spawnSync(python, ['-X', 'utf8', '-c', script.replace(/__DOCX__/g, JSON.stringify(docxPath).replace(/\\/g, '\\\\'))], { encoding: 'utf8', timeout: 60000 });
      if (result.status !== 0) throw new Error(`pyReadDocx failed: ${result.stderr || result.stdout}`);
      return JSON.parse(result.stdout.trim().split(/\r?\n/).filter(Boolean).pop());
    };

    // ── ① A0059 编号模式：1/2/2/1/2/3 → 1、1.1、1.2、2、2.1、2.1.1 ──
    const contractMd = fixture('contract.md', [
      '# 设备采购合同', '', '本合同由甲乙双方签署，序言段不编号。', '',
      '## 标的与价款', '', '正文A', '', '### 价款明细', '', '正文B', '', '### 交付安排', '', '正文C', '',
      '## 违约责任', '', '正文D', '', '### 赔偿范围', '', '正文E', '', '#### 举证责任', '', '正文F', '',
      '<!-- pagebreak -->', '', '甲方（盖章）：________', '乙方（盖章）：________', '',
      '| 项目 | 数量 | 金额 |', '|---|---|---|', '| 设备 | 2 |', '| 备件 | 1 | 300 | 50 |',
    ].join('\n'));
    const contractDocx = join(work, 'contract.docx');
    const numbering = runWorker(python, ['from-markdown', '--input', contractMd, '--output', contractDocx, '--profile', 'legal-default', '--numbering', 'contract'], work);
    assert.equal(numbering.payload?.status, 'ok', `编号模式出稿成功：${numbering.lastLine.slice(0, 200)}`);
    const contractView = pyReadDocx(contractDocx, `
import json
from docx import Document
import zipfile
d = Document(__DOCX__)
paras = [(p.style.name, p.text) for p in d.paragraphs if p.text.strip()]
xml = zipfile.ZipFile(__DOCX__).read('word/document.xml').decode('utf-8')
has_tbl_header = 'w:tblHeader' in xml
page_breaks = xml.count('<w:br w:type="page"/>')
fonts = zipfile.ZipFile(__DOCX__).read('word/styles.xml').decode('utf-8')
normal_ea = 'w:eastAsia="宋体"' in fonts
print(json.dumps({'paras': paras, 'tbl_header': has_tbl_header, 'page_breaks': page_breaks, 'normal_ea': normal_ea}, ensure_ascii=False))
`);
    const headingTexts = contractView.paras.filter(([s]) => s.startsWith('Heading')).map(([, t]) => t);
    assert.deepEqual(headingTexts, ['1. 标的与价款', '1.1 价款明细', '1.2 交付安排', '2. 违约责任', '2.1 赔偿范围', '2.1.1 举证责任'],
      `编号输出 1、1.1、1.2、2、2.1、2.1.1（got ${JSON.stringify(headingTexts)}）`);
    assert.equal(contractView.paras[0][0], 'Title', '首 H1 是 Title 题名');
    assert.ok(!contractView.paras[0][1].match(/^\s*\d/), '同题名无前缀');
    assert.ok(contractView.paras.some(([s, t]) => s === 'Normal' && t === '本合同由甲乙双方签署，序言段不编号。'), '序言保普通段落且无编号前缀');
    assert.ok(contractView.page_breaks >= 1, `签名段前有真实 w:br type=page（got ${contractView.page_breaks}）`);
    assert.ok(contractView.tbl_header, '跨页表头仍重复（w:tblHeader）');
    assert.ok(contractView.normal_ea, '中文字体与现 profile 不丢（Normal eastAsia=宋体）');
    // 跳级/前缀/越界具名拒绝
    const skipMd = fixture('skip.md', '# 题\n\n### 跳级标题\n\n正文');
    const skipRun = runWorker(python, ['from-markdown', '--input', skipMd, '--output', join(work, 'skip.docx'), '--numbering', 'contract'], work);
    assert.ok(skipRun.status !== 0 && /level|skip|levels/i.test(skipRun.lastLine), `跳级输入具名修正要求（got ${skipRun.lastLine.slice(0, 120)}）`);
    const prefixMd = fixture('prefix.md', '# 题\n\n## 1. 已带前缀\n\n正文');
    const prefixRun = runWorker(python, ['from-markdown', '--input', prefixMd, '--output', join(work, 'prefix.docx'), '--numbering', 'contract'], work);
    assert.ok(prefixRun.status !== 0 && /prefix/i.test(prefixRun.lastLine), `模型手写前缀具名拒绝（got ${prefixRun.lastLine.slice(0, 120)}）`);
    assert.ok(!existsSync(join(work, 'skip.docx')) && !existsSync(join(work, 'prefix.docx')), '非法输入不产 NaN/0 开头产物（无输出文件）');
    // 短/长表行：补空与保全部数据并具名报告
    const report = numbering.payload?.table_reports || [];
    assert.ok(report.length === 1 && report[0].rows_short_padded >= 1 && report[0].extra_cells_beyond_header >= 1,
      `短行补空/长行超列具名报告（got ${JSON.stringify(report)}）`);
    const tableCells = pyReadDocx(contractDocx, `
import json
from docx import Document
d = Document(__DOCX__)
t = d.tables[0]
print(json.dumps({'rows': [[c.text for c in row.cells] for row in t.rows], 'cols': len(t.columns)}, ensure_ascii=False))
`);
    assert.ok(tableCells.cols === 4 && tableCells.rows[1][2] === '' && tableCells.rows[1][3] === '' && tableCells.rows[2][3] === '50',
      `短行补空、长行保全部数据不静默截断（got ${JSON.stringify(tableCells)}）`);

    // ── ② A0060 意见书九节 ──
    const opinionPayload = {
      case_title: '设备买卖合同纠纷', claimant: '甲公司', respondent: '乙公司',
      case_summary: '双方因设备交付迟延发生争议，涉案金额12.5万元，合同编号HT-2024-001。',
      facts: Array.from({ length: 11 }, (_, i) => `已确认事实第${i + 1}条：货物于2024年3月1${i % 10}日交付。`),
      issues: [{ title: '迟延交付责任', description: '卖方迟延11天。' }],
      legal_basis: ['《中华人民共和国民法典》第五百六十三条', '参见 https://example.com/law/563'],
      analyses: Array.from({ length: 11 }, (_, i) => ({ title: `争点${i + 1}`, analysis: `分析第${i + 1}条：按合同约定处理，详见案号（2023）京01民终123号，费率3.5%。` })),
      risk_summary: '存在诉讼时效风险。', recommendations: Array.from({ length: 11 }, (_, i) => `建议${i + 1}：发函催告。`),
    };
    const opinionJson = fixture('opinion.json', JSON.stringify(opinionPayload, null, 1));
    const opinionDocx = join(work, 'opinion.docx');
    const opinionRun = runWorker(python, ['legal-opinion', '--input', opinionJson, '--output', opinionDocx], work);
    assert.equal(opinionRun.payload?.status, 'ok', `意见书出稿成功：${opinionRun.lastLine.slice(0, 200)}`);
    const opinionView = pyReadDocx(opinionDocx, `
import json
from docx import Document
d = Document(__DOCX__)
paras = [p.text for p in d.paragraphs if p.text.strip()]
print(json.dumps({'paras': paras}, ensure_ascii=False))
`);
    const titles = ['一、声明与依据', '二、案件基本情况', '三、已确认事实', '四、争议焦点', '五、法律依据', '六、法律分析', '七、风险提示', '八、结论与建议', '九、保留事项'];
    const opText = opinionView.paras.join('\n');
    const positions = titles.map((t) => opText.indexOf(t));
    assert.ok(positions.every((p) => p >= 0) && positions.every((p, i) => i === 0 || p > positions[i - 1]), '意见书九节有序齐全');
    assert.equal(opinionView.paras.filter((t) => t.includes('已确认事实第')).length, 11, '11 条事实全保留');
    assert.equal(opinionView.paras.filter((t) => t.includes('分析第')).length, 11, '11 条法律分析全保留');
    for (const literal of ['12.5万元', 'HT-2024-001', 'https://example.com/law/563', '（2023）京01民终123号', '3.5%']) {
      assert.ok(opText.includes(literal), `引用字面保留：${literal}`);
    }
    assert.ok((opinionRun.payload?.quality?.quality_note || '').includes('不代表法律结论已核验'), '质量分注明不代表法律结论已核验');
    // 缺节具名（inspect 函数级：构造缺节文本）
    const missingRun = spawnSync(python, ['-X', 'utf8', '-c', `
import sys, json
sys.path.insert(0, r"${join(repo, 'packaging/assets-src/skills/legal_document_formatting/scripts').replace(/\\/g, '\\\\')}")
from docx_worker import inspect_legal_opinion_text
r = inspect_legal_opinion_text('关于某事的法律意见书\\n一、声明与依据\\n正文。\\n三、已确认事实\\n无。')
print(json.dumps({'missing': r['checks']['missing_sections'], 'issues': r['issues']}, ensure_ascii=False))
`], { encoding: 'utf8' });
    const missing = JSON.parse(missingRun.stdout.trim().split(/\r?\n/).pop());
    assert.ok(missing.missing.length === 7 && missing.missing.includes('二、案件基本情况') && missing.issues.some((i) => i.includes('缺节')),
      `缺节逐节具名（got ${JSON.stringify(missing)}）`);

    // ── ③ A0421 case-ref-filing：XML 版式/页眉页脚真实域/只出新稿 ──
    const filingMd = fixture('filing.md', [
      '# 起诉状', '', '原告张三，被告李四。', '', '## 诉讼请求', '', '- 请求判令被告返还借款', '',
      '> 事实与理由摘引段', '', '---', '', '正文继续。', '',
      '| 项目 | 金额 |', '|---|---|', '| 本金 | 1万 |',
    ].join('\n'));
    const filingDocx = join(work, 'filing.docx');
    const filingRun = runWorker(python, ['case-ref-filing', '--input', filingMd, '--output', filingDocx,
      '--law-firm', '某某律师事务所', '--case-name', '张三诉李四民间借贷纠纷', '--case-no', '（2024）京0105民初999号'], work);
    assert.equal(filingRun.payload?.status, 'ok', `filing 出稿成功：${filingRun.lastLine.slice(0, 200)}`);
    const filingView = pyReadDocx(filingDocx, `
import json, zipfile
from docx import Document
p = __DOCX__
pkg = zipfile.ZipFile(p)
d = Document(p)
xml = pkg.read('word/document.xml').decode('utf-8')
styles = pkg.read('word/styles.xml').decode('utf-8')
W = '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'
normal = d.styles['Normal']
rf = normal._element.get_or_add_rPr().get_or_add_rFonts()
sec = d.sections[0]
footer = pkg.read('word/footer1.xml').decode('utf-8')
header = pkg.read('word/header1.xml').decode('utf-8')
settings = pkg.read('word/settings.xml').decode('utf-8')
print(json.dumps({
 'body_ea': rf.get(W+'eastAsia'), 'body_sz': normal.font.size.pt if normal.font.size else None,
 'margins_twip': [sec.top_margin.twips, sec.bottom_margin.twips, sec.left_margin.twips, sec.right_margin.twips],
 'header_has': ['某某律师事务所' in header, '张三诉李四民间借贷纠纷' in header, '（2024）京0105民初999号' in header],
 'footer_page': 'PAGE' in footer, 'footer_numpages': 'NUMPAGES' in footer,
 'update_fields': 'updateFields' in settings,
 'no_bullets': xml.count('ListBullet') == 0 and xml.count('List Bullet') == 0,
 'no_rule_para': '<w:pBdr>' not in xml.split('<w:body>')[1][:len(xml)],
 'font_note': True,
}, ensure_ascii=False))
`);
    assert.equal(filingView.body_ea, '仿宋_GB2312', `filing XML 双字体：正文 eastAsia=仿宋_GB2312（got ${filingView.body_ea}）`);
    assert.equal(filingView.body_sz, 14.0, 'filing 正文 14pt（sz 28 半点）');
    assert.deepEqual(filingView.margins_twip, [1440, 1440, 1440, 1440], `filing A4 四边 2.54cm=1440twip（got ${JSON.stringify(filingView.margins_twip)}）`);
    assert.deepEqual(filingView.header_has, [true, true, true], '页眉由可信署名数据组装（律所+案名+案号）');
    assert.ok(filingView.footer_page && filingView.footer_numpages, '页脚 PAGE/NUMPAGES 真实域（非静态缓存文本）');
    assert.ok(filingView.update_fields, 'settings updateFields：打开刷新域后存版本');
    assert.ok(filingView.no_bullets, 'filing 叠加：无序列表去圆点');
    assert.ok((filingRun.payload?.fonts?.note || '').includes('替代字体'), '字体缺失展示具体替代（不假称小标宋可用）');
    // 只导出新文稿：filing 拒收 DOCX 输入 → 原件不可能被重排覆盖
    const filingReject = runWorker(python, ['case-ref-filing', '--input', filingDocx, '--output', join(work, 'nope.docx')], work);
    assert.ok(filingReject.status !== 0 && !existsSync(join(work, 'nope.docx')), 'filing 只导出新文稿（拒收 DOCX 输入，原件不被覆盖）');

    // ── ④ A0400 doc-bridge-report：公文版式/奇偶页码/摘引分样式/链接可点 ──
    const reportMd = fixture('report.md', [
      '# 类案检索报告', '', '## 一、检索目的', '', '正文段（归纳用正文样式）。', '',
      '### （一）争点分组', '', '> 裁判原文摘引：法院认为交付迟延成立。', '',
      '缺口：案②未取得裁判理由原文，保留栏目并写明缺口。', '',
      '| 案例 | 案号 | 结果 |', '|---|---|---|', '| 案例① | （2023）京01民终123号 | 支持 |', '',
      '原文链接：[裁判文书](https://wenshu.court.gov.cn/)。',
    ].join('\n'));
    const reportDocx = join(work, 'report.docx');
    const reportRun = runWorker(python, ['from-markdown', '--input', reportMd, '--output', reportDocx, '--profile', 'doc-bridge-report'], work);
    assert.equal(reportRun.payload?.status, 'ok', `类案报告出稿成功：${reportRun.lastLine.slice(0, 200)}`);
    const reportView = pyReadDocx(reportDocx, `
import json, zipfile, re
from docx import Document
p = __DOCX__
pkg = zipfile.ZipFile(p)
d = Document(p)
W = '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'
def ea(style_name):
    s = d.styles[style_name]
    rf = s._element.get_or_add_rPr().get_or_add_rFonts()
    return rf.get(W+'eastAsia'), (s.font.size.pt if s.font.size else None)
xml = pkg.read('word/document.xml').decode('utf-8')
settings = pkg.read('word/settings.xml').decode('utf-8')
qpos = xml.find('裁判原文摘引')
body_first = re.search(r'w:line="(\d+)" w:lineRule="(\w+)"', xml)
print(json.dumps({
 'normal': ea('Normal'), 'title': ea('Title'), 'h1': ea('Heading 1'), 'h2': ea('Heading 2'), 'quote': ea('Quote'),
 'fixed28': 'w:line="560"' in xml and 'w:lineRule="exact"' in xml,
 'even_odd': 'evenAndOddHeaders' in settings,
 'footer_page': 'PAGE' in pkg.read('word/footer1.xml').decode('utf-8'),
 'footer2_page': 'PAGE' in pkg.read('word/footer2.xml').decode('utf-8'),
 'hyperlink': 'w:hyperlink' in xml and 'r:id' in xml,
 'quote_kai_near': '楷体_GB2312' in xml[max(0, qpos-3000):qpos+200],
 'gap_kept': '保留栏目并写明缺口' in xml,
 'h2_indent_pt': (next((p.paragraph_format.first_line_indent.pt for p in d.paragraphs if p.style.name == 'Heading 2' and p.paragraph_format.first_line_indent is not None), None)),
 'h1_indent_pt': (next((p.paragraph_format.first_line_indent.pt for p in d.paragraphs if p.style.name == 'Heading 1' and p.paragraph_format.first_line_indent is not None), None)),
 'tbl_header_font': '黑体' in xml[:xml.find('案例①')+3000],
}, ensure_ascii=False))
`);
    assert.deepEqual(reportView.normal, ['仿宋_GB2312', 16.0], '类案报告正文仿宋_GB2312 三号');
    assert.deepEqual(reportView.title, ['方正小标宋简体', 22.0], '报告标题小标宋二号居中');
    assert.deepEqual(reportView.h1, ['黑体', 16.0], '一级标题黑体三号');
    assert.deepEqual(reportView.h2, ['楷体_GB2312', 16.0], '二级标题楷体_GB2312 三号');
    assert.deepEqual(reportView.quote, ['楷体_GB2312', 16.0], '原文摘引楷体样式（与正文分样式）');
    assert.ok(reportView.fixed28, '正文固定行距 28pt（w:line=560 exact）');
    assert.ok(reportView.even_odd && reportView.footer_page && reportView.footer2_page, '奇偶页码真实渲染（evenAndOddHeaders+双页脚 PAGE 域）');
    assert.ok(reportView.hyperlink, '原文链接可点（w:hyperlink r:id）');
    assert.ok(reportView.quote_kai_near, '裁判原文摘引段落用摘引样式');
    assert.ok(reportView.gap_kept, '缺口保留并写明缺口');
    assert.ok(reportView.h1_indent_pt === 0, '一级标题顶格（首行缩进 0）');
    assert.ok(reportView.h2_indent_pt === 32, `二/三级标题首行缩进 2 字符（三号 16pt×2=32pt，got ${reportView.h2_indent_pt}）`);
    assert.ok(reportView.tbl_header_font, '表头黑体');

    // ── ⑤ A0992 format-audit / format-normalize：归一副本/原件不覆盖/零改动 ──
    // 直造带缺陷的合成档（绕开 from-markdown 的正规化）：手打编号（无 numPr）/
    // 伪缩进（无显式缩进）/行尾空格/空段。
    const dirtyDocx = join(work, 'dirty.docx');
    const dirtyBuild = spawnSync(python, ['-X', 'utf8', '-c', `
from docx import Document
d = Document()
d.add_paragraph('1.手打编号一')
d.add_paragraph('2.手打编号二')
d.add_paragraph('\\u3000\\u3000伪缩进段。')
d.add_paragraph('行尾空格段。 ')
d.add_paragraph('')
d.add_paragraph('收尾段。')
d.save(${JSON.stringify(dirtyDocx).replace(/\\\\/g, '\\\\')})
`], { encoding: 'utf8' });
    assert.equal(dirtyBuild.status, 0, `缺陷档合成成功：${(dirtyBuild.stderr || '').slice(0, 120)}`);
    const auditRun = runWorker(python, ['format-audit', '--input', dirtyDocx, '--format-profile', 'litigation'], work);
    assert.equal(auditRun.payload?.status, 'ok', `format-audit 直跑成功：${auditRun.lastLine.slice(0, 160)}`);
    const auditCodes = (auditRun.payload?.report?.findings || []).map((f) => f.code);
    assert.ok(auditCodes.includes('fake-numbering'), `审计出手打编号 finding（got ${JSON.stringify(auditCodes)}）`);
    assert.ok((auditRun.payload?.report?.cleanup_preview?.fake_indent || 0) >= 1, '伪缩进计入 cleanupPreview（doc-worker 语义：清理预览项非审计 finding）');
    const auditSummary = auditRun.payload?.report?.summary || {};
    assert.ok(auditSummary.compliant === false && typeof auditSummary.error === 'number', '审计 summary 合规判定输出');
    assert.ok((auditRun.payload?.report?.cleanup_preview?.fake_numbering || 0) >= 2, 'cleanupPreview 与执行清单同源计数');
    // 三文种各出一份归一副本，原件不覆盖，改变字段清单返回
    const { createHash } = await import('node:crypto');
    const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');
    const dirtyShaBefore = sha(dirtyDocx);
    const copies = {};
    for (const profile of ['litigation', 'contract', 'govdoc']) {
      const copyPath = join(work, `dirty-${profile}.docx`);
      const run = runWorker(python, ['format-normalize', '--input', dirtyDocx, '--output', copyPath,
        '--format-profile', profile, '--scopes', 'page,styles,body', '--cleanup', 'fakeIndent,trailingSpace,emptyParagraph,fakeNumbering'], work);
      assert.equal(run.payload?.status, 'ok', `${profile} 归一副本出件成功：${run.lastLine.slice(0, 200)}`);
      copies[profile] = { path: copyPath, changes: run.payload?.changes || {}, applied: run.payload?.applied || [] };
      assert.ok(Object.keys(copies[profile].changes).length > 0, `${profile} 显示具体改变字段（${JSON.stringify(copies[profile].changes)}）`);
    }
    assert.equal(new Set(Object.values(copies).map((c) => sha(c.path))).size, 3, '按文种各出一份互不相同副本');
    assert.equal(sha(dirtyDocx), dirtyShaBefore, '原件不覆盖（SHA256 前后一致）');
    const appliedAll = copies.litigation.applied.map((a) => a.code);
    assert.ok(appliedAll.includes('fakeNumbering') && appliedAll.includes('fakeIndent'), `选定清理项逐项入清单（got ${JSON.stringify(appliedAll)}）`);
    const zeroLit = runWorker(python, ['format-normalize', '--input', dirtyDocx, '--output', join(work, 'dirty-zero.docx'), '--format-profile', 'litigation'], work);
    assert.ok(zeroLit.payload?.zero_change?.ok === true, `未选 cleanup 归一零改动通过（got ${JSON.stringify(zeroLit.payload?.zero_change)}）`);
    assert.ok((zeroLit.payload?.zero_change?.note || '').includes('域更新'), '零改动断言范围如实标注（域更新/分页不在范围）');
    // 只选 page 不动正文/表格
    const pageOnly = runWorker(python, ['format-normalize', '--input', copies.litigation.path, '--output', join(work, 'dirty-page.docx'),
      '--format-profile', 'govdoc', '--scopes', 'page'], work);
    assert.equal(pageOnly.payload?.status, 'ok', '只选 page 归一成功');
    assert.deepEqual(pageOnly.payload?.changes, { sections: 1 }, `只选 page 只动节属性（got ${JSON.stringify(pageOnly.payload?.changes)}）`);
    const pageOnlyView = pyReadDocx(join(work, 'dirty-page.docx'), `
import json, zipfile
xml = zipfile.ZipFile(__DOCX__).read('word/document.xml').decode('utf-8')
print(json.dumps({'runs': xml.count('<w:rFonts'), 'tbl': xml.count('<w:tbl>')}, ensure_ascii=False))
`);
    const beforePageView = pyReadDocx(copies.litigation.path, `
import json, zipfile
xml = zipfile.ZipFile(__DOCX__).read('word/document.xml').decode('utf-8')
print(json.dumps({'runs': xml.count('<w:rFonts'), 'tbl': xml.count('<w:tbl>')}, ensure_ascii=False))
`);
    assert.deepEqual(pageOnlyView, beforePageView, '只选 page 不动正文/表格（rFonts/tbl 计数不变）');
    // 未选 cleanup 而可见文本改变 → 拒绝输出（Python 移植端口负例 + JS 原件样本）
    const zeroNegPy = spawnSync(python, ['-X', 'utf8', '-c', `
import sys, json
sys.path.insert(0, r"${join(repo, 'packaging/assets-src/skills/legal_document_formatting/scripts').replace(/\\/g, '\\\\')}")
from docx_worker import assert_text_zero_change
ok = assert_text_zero_change('第一段甲内容。', '第一段乙内容。', [])
print(json.dumps({'ok': ok['ok']}, ensure_ascii=False))
`], { encoding: 'utf8' });
    assert.equal(JSON.parse(zeroNegPy.stdout.trim().split(/\r?\n/).pop()).ok, false, '未选 cleanup：可见文本改变拒绝输出（端口负例 ok=false）');
    const zeroJs = await import(pathToFileURL(doc-worker_ZEROCCHANGE).href);
    const jsPositive = zeroJs.assertTextZeroChange('1.条款甲内容条款乙内容2.条款乙', '条款甲内容条款乙内容条款乙', [
      { location: '第 1 段', before: '1.' }, { location: '第 2 段', before: '2.' },
    ]);
    const jsNegative = zeroJs.assertTextZeroChange('原件甲。', '副本乙。', []);
    assert.ok(jsPositive.ok === true && jsNegative.ok === false, `零改动断言用 docxZeroChange JS 原件样本（正 ${jsPositive.ok} / 负 ${jsNegative.ok}）`);

    // ── ⑥ A0160 word-to-markdown + 缺 Pandoc 具名失败 + 路由 E2E ──
    const mdOut = join(work, 'contract.md.readface.md');
    const w2m = runWorker(python, ['word-to-markdown', '--input', contractDocx, '--output', mdOut], work);
    assert.equal(w2m.payload?.status, 'ok', `word-to-markdown 直跑成功（pandoc ${w2m.payload?.pandoc_version}）`);
    const mdText = readFileSync(mdOut, 'utf8');
    assert.ok(mdText.includes('标的与价款') || mdText.includes('价款明细'), 'MD 派生读面可读（含标题文本）');
    assert.ok(w2m.payload?.pandoc, '结果带转换器信息（pandoc 路径/版本）');
    const w2mMissing = runWorker(python, ['word-to-markdown', '--input', contractDocx, '--output', join(work, 'nope2.md'), '--pandoc', 'Z:/nonexistent/pandoc.exe'], work);
    assert.ok(w2mMissing.status !== 0 && (w2mMissing.lastLine || '').includes('dependency_unavailable'), `缺 Pandoc 具名失败（got ${w2mMissing.lastLine.slice(0, 120)}）`);
    assert.ok(!existsSync(join(work, 'nope2.md')), '缺 Pandoc 不产假成功文件');
    const fakePandoc = process.platform === 'win32' ? fixture('fake-pandoc.cmd', '@echo off\r\nexit /b 3\r\n') : fixture('fake-pandoc.sh', '#!/bin/sh\nexit 3\n');
    const w2mNonZero = runWorker(python, ['word-to-markdown', '--input', contractDocx, '--output', join(work, 'nope3.md'), '--pandoc', fakePandoc], work);
    assert.ok(w2mNonZero.status !== 0 && (w2mNonZero.lastLine || '').includes('exited 3'), `pandoc 非零退出具名失败（got ${w2mNonZero.lastLine.slice(0, 120)}）`);
    // 非法 profile 具名
    const badProfile = runWorker(python, ['format-audit', '--input', dirtyDocx, '--format-profile', 'bogus'], work);
    assert.ok(badProfile.status !== 0, '非法 format profile 具名拒绝（argparse choices）');
    const badProfile2 = runWorker(python, ['normalize', '--input', dirtyDocx, '--output', join(work, 'zzz.docx'), '--profile', 'bogus'], work);
    assert.ok(badProfile2.status !== 0, '非法 profile 具名拒绝（normalize）');

    // 路由 E2E：走 tools.js 同 worker 操作（documentSkillExecute）
    const docxBytes = readFileSync(contractDocx);
    const imported = await rig.request('/docx/import', { filename: 'p02w06-contract.docx', contentBase64: Buffer.from(docxBytes).toString('base64') });
    assert.equal(imported.status, 200, `rig 建文书成功：${JSON.stringify(imported.body).slice(0, 120)}`);
    const documentId = imported.body.document.id;
    const auditRoute = await rig.request('/documents/format-audit', { documentId, formatProfile: 'litigation' });
    assert.equal(auditRoute.status, 200, `format-audit 路由走通（${JSON.stringify(auditRoute.body).slice(0, 160)}）`);
    assert.ok(auditRoute.body.report?.summary && auditRoute.body.readonly === true, '审计路由只读返回报告结构');
    const normRoute = await rig.request('/documents/format-normalize', { documentId, formatProfile: 'litigation', scopes: 'page,styles,body', cleanup: 'fakeIndent,trailingSpace' });
    assert.equal(normRoute.status, 200, `format-normalize 路由走通：${JSON.stringify(normRoute.body).slice(0, 200)}`);
    assert.ok(normRoute.body.ok === true && normRoute.body.zero_change?.ok === true && existsSync(normRoute.body.output), '归一路由出新副本（原件不覆盖）+零改动断言');
    const normConflict = await rig.request('/documents/format-normalize', { documentId, expected_revision: 999, formatProfile: 'litigation' });
    assert.equal(normConflict.status, 409, `版本冲突具名 409：归一副本基于请求 revision（got ${normConflict.status}）`);
    const mdRoute = await rig.request('/documents/word-to-markdown', { documentId });
    assert.equal(mdRoute.status, 200, `word-to-markdown 路由走通：${JSON.stringify(mdRoute.body).slice(0, 160)}`);
    assert.ok(mdRoute.body.ok === true && typeof mdRoute.body.markdown === 'string' && mdRoute.body.source_revision >= 1 && mdRoute.body.markdown.length > 0,
      `MD 读面带来源 revision 可回原件（r${mdRoute.body.source_revision}）`);
    const reopen = await rig.request(`/docx/open?documentId=${encodeURIComponent(documentId)}`);
    const reopenedBytes = Buffer.from(reopen.body.contentBase64, 'base64');
    assert.ok(reopenedBytes.equals(docxBytes), 'MD 产物不覆盖 DOCX（原件 bytes 前后一致）');

    // ── ⑦ updateDocumentFields（docs-client 源入口单函数，mock 行为测试）──
    const shellRequire = createRequire(join(repo, 'shell-source/package.json'));
    const { build } = shellRequire('esbuild');
    const clientEntry = join(work, 'docs-client-test-entry.mjs');
    writeFileSync(clientEntry, [
      `import docsClient from ${JSON.stringify(join(repo, 'plugins/dsh-engine/docs/client/docs-client.js').replaceAll('\\', '/'))}`,
      `globalThis.__updateDocumentFields = docsClient.updateDocumentFields`,
    ].join('\n'));
    const bundlePath = join(work, 'docs-client-test.cjs');
    await build({ entryPoints: [clientEntry], outfile: bundlePath, bundle: true, format: 'cjs', platform: 'node', nodePaths: [join(repo, 'shell-source/node_modules')], logLevel: 'warning' });
    require_(bundlePath);
    const udf = globalThis.__updateDocumentFields;
    const calls = [];
    const fakeEditor = { nativeApi: () => ({ asc_UpdateFields: (flag) => calls.push(['asc_UpdateFields', flag]) }) };
    const udfResult = await udf({ editor: fakeEditor, save: async () => { calls.push(['save-CAS']); return 'saved-revision'; } });
    assert.deepEqual(calls, [['asc_UpdateFields', false], ['save-CAS']], `updateDocumentFields：native asc_UpdateFields(false) 成功后走现 save（got ${JSON.stringify(calls)}）`);
    assert.equal(udfResult, 'saved-revision', 'updateDocumentFields 返回保存结果（revision 标记）');
    await assert.rejects(() => udf({ editor: { nativeApi: () => ({}) }, save: async () => {} }), /asc_UpdateFields/, 'asc_UpdateFields 不可用具名失败');
    await assert.rejects(() => udf({ editor: fakeEditor }), /save/, '缺现 save（CAS）通道具名失败');
  } finally {
    if (savedSkillRoots === undefined) delete process.env.JUSCITE_SKILL_ROOTS; else process.env.JUSCITE_SKILL_ROOTS = savedSkillRoots;
    if (savedOfficePython === undefined) delete process.env.JUSCITE_OFFICE_PYTHON; else process.env.JUSCITE_OFFICE_PYTHON = savedOfficePython;
    if (rig) await rig.close();
  }
});
