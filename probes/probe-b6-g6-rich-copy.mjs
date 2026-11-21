#!/usr/bin/env node
/**
 * probe-b6-g6-rich-copy — 批6-01（issue #15）G6「复制为富文本」交付探针。
 *
 * 票面 DoD：①按钮在位；②普通复制行为零变化（不劫持 Ctrl+C）；③三段带标题/
 * 编号/证据表的合成样张复制为 HTML 富文本（clipboard text/html + text/plain 兜底），
 * 零内联字体（粘贴服从目标 Word/WPS 模板样式）。真 Word + 律所模板试贴=业主实测项，
 * 本探针以合成样张+系统剪贴板 CF_HTML 断言预验。
 *
 * 方法：
 *   S0 静态接线（源码+构建产物双读：channels 白名单/preload invoke/main handler）
 *   S1 真壳启动（合成 settings，b0r7 冒烟同款纪律）+ CDP attach
 *   S2 侧栏「文书写作」→ documentWriting 视图
 *   S3 dsGui.saveDocumentHistoryRecord 注入合成样张（内建模板 民事起诉状/litigation）
 *      → 侧栏「文书记录」tab → 点击样张行恢复 → 文书预览出
 *   S4 点击 [data-g6-rich-copy] → PowerShell 读系统剪贴板 CF_HTML：
 *      断言 <h1>/<h2>/<ol>/<strong>/<table> 结构+具名内容+零 style=/font-family/
 *      font-size/class=（无内联字体）+ text/plain 兜底在位
 *   S5 回归：预览文本 Range 选中 → Ctrl+C → 系统剪贴板 plain == 选中原文
 *      （原生复制路径未被劫持、零变化）
 *   S6 清理：killByCmdline（唯一 CDP 端口+唯一 temp 标签）+ 剪贴板覆盖还原
 *
 * 剪贴板读写经临时文件 UTF8 中转，避开 PowerShell 管道代码页乱码。
 * 运行：hermes node22 probes/probe-b6-g6-rich-copy.mjs（先构建壳：npm run build && npm run build:renderer）
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const REPO = join(HERE, '..');
const SHELL_DIR = join(REPO, 'shell-source');
const ELECTRON = join(SHELL_DIR, '.electron-dist', 'electron.exe');
const WORKSPACE = join(REPO, '..');
const require = createRequire(join(WORKSPACE, '.tools', 'package.json'));
const { chromium } = require('playwright-core');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (id, desc, ok, detail) => {
  results.push({ id, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} [${id}] ${desc}${detail !== undefined ? ` :: ${detail}` : ''}`);
  return ok;
};

// 合成样张：三段带标题/编号/证据表（票面 DoD 口径）
const SAMPLE_MARKDOWN = [
  '# 民事起诉状（合成样张）',
  '',
  '**原告：** 张三，男，1985 年 1 月 1 日出生，汉族，住某市某区某街道。',
  '',
  '## 诉讼请求',
  '',
  '1. 判令被告立即支付拖欠货款人民币 **125,000 元**；',
  '2. 判令被告承担本案全部诉讼费用。',
  '',
  '## 事实与理由',
  '',
  '被告于 2025 年 3 月向原告采购货物，经原告多次催告，仍拒不支付货款。',
  '',
  '## 证据清单',
  '',
  '| 序号 | 证据名称 | 证明内容 |',
  '| --- | --- | --- |',
  '| 1 | 《购销合同》 | 双方买卖合同关系成立 |',
  '| 2 | 《付款催告函》 | 被告经催告拒不履行付款义务 |',
  '',
  '以上内容为合成测试样张，仅用于 G6 复制为富文本功能验收（票 #15）。'
].join('\n');

// ---- 剪贴板经临时文件中转 ----
// CF_HTML 是 UTF-8 字节流；Get-Clipboard -TextFormatType Html 按管道代码页解码会把
// 中文读花（首跑实证：结构标签 ASCII 全对、中文全丢）。改走 WinForms 原始字节，
// node 侧显式 UTF-8 解码（-STA：剪贴板 OLE 要求）。
function readClipboardAsHtml(tmpDir) {
  const out = join(tmpDir, 'clip-html.bin');
  const q = spawnSync('powershell', ['-STA', '-NoProfile', '-Command',
    `Add-Type -AssemblyName System.Windows.Forms; $d=[System.Windows.Forms.Clipboard]::GetData('Html Format'); if ($d -eq $null) { exit 2 }; $ms=New-Object IO.MemoryStream; $d.CopyTo($ms); [IO.File]::WriteAllBytes('${out.replace(/\\/g, '/')}', $ms.ToArray())`],
    { encoding: 'utf8', timeout: 30_000 });
  if (q.status === 2) return { ok: true, text: '' };
  if (q.status !== 0) return { ok: false, error: q.stderr || 'clipboard read failed' };
  if (!existsSync(out)) return { ok: true, text: '' };
  return { ok: true, text: readFileSync(out).toString('utf8').replace(/\u0000/g, '') };
}

function readClipboardAsPlain(tmpDir) {
  const out = join(tmpDir, 'clip-plain.txt');
  const q = spawnSync('powershell', ['-NoProfile', '-Command',
    `Get-Clipboard -Raw | Set-Content -LiteralPath '${out}' -Encoding UTF8`],
    { encoding: 'utf8', timeout: 30_000 });
  if (q.status !== 0) return { ok: false, error: q.stderr || 'Get-Clipboard failed' };
  if (!existsSync(out)) return { ok: true, text: '' };
  const raw = readFileSync(out, 'utf8').replace(/^\uFEFF/, '');
  return { ok: true, text: raw.replace(/\r\n/g, '\n') };
}

function writeClipboardText(text) {
  spawnSync('powershell', ['-NoProfile', '-Command',
    `Set-Clipboard -Value '${String(text).replace(/'/g, "''")}'`],
    { encoding: 'utf8', timeout: 30_000 });
}

// ---- S0 静态接线 ----
function staticWiring() {
  const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };
  const srcChannels = read(join(SHELL_DIR, 'src', 'shared', 'channels.ts'));
  const outChannels = read(join(SHELL_DIR, 'out', 'shared', 'channels.js'));
  const srcPreload = read(join(SHELL_DIR, 'src', 'preload', 'index.ts'));
  const outPreload = read(join(SHELL_DIR, 'out', 'preload', 'index.js'));
  const srcIpc = read(join(SHELL_DIR, 'src', 'main', 'ipc.ts'));
  const outIpc = read(join(SHELL_DIR, 'out', 'main', 'ipc.js'));

  check('W1-channel-whitelist', 'write:copy-rich-text 在 INVOKE_CHANNELS 白名单（源+产物）',
    srcChannels.includes("'write:copy-rich-text'") && outChannels.includes('write:copy-rich-text'),
    `src=${srcChannels.includes("'write:copy-rich-text'")} out=${outChannels.includes('write:copy-rich-text')}`);
  check('W2-preload-invoke', 'preload invoke write:copy-rich-text（源+产物）',
    srcPreload.includes("invoke('write:copy-rich-text'") && outPreload.includes('write:copy-rich-text'),
    `src=${srcPreload.includes("invoke('write:copy-rich-text'")} out=${outPreload.includes('write:copy-rich-text')}`);
  check('W3-main-handler', 'main put(write:copy-rich-text) handler（源+产物）',
    srcIpc.includes("put('write:copy-rich-text'") && outIpc.includes('write:copy-rich-text'),
    `src=${srcIpc.includes("put('write:copy-rich-text'")} out=${outIpc.includes('write:copy-rich-text')}`);
  check('W4-handler-html-text', 'handler 双写 clipboard.write({html,text})',
    /clipboard\.write\(\{\s*html:\s*p\.html,\s*text:\s*p\.text\s*\}\)/.test(srcIpc) &&
    outIpc.includes('clipboard.write({ html: p.html, text: p.text })'),
    'text/html + text/plain 兜底');

  // 不劫持 Ctrl+C 的代码级不变量：本票触面零新增全局监听
  // （rich-text.ts / DocumentWritingEditor.tsx = 0；WriteWorkspaceView 存量 2 处
  // pointerdown+keydown 均为菜单关闭原状，本票未触碰）
  const convSrc = read(join(SHELL_DIR, 'src', 'renderer', 'src', 'write', 'rich-text.ts'));
  const editorSrc = read(join(SHELL_DIR, 'src', 'renderer', 'src', 'components', 'document-writing', 'DocumentWritingEditor.tsx'));
  const viewSrc = read(join(SHELL_DIR, 'src', 'renderer', 'src', 'components', 'write', 'WriteWorkspaceView.tsx'));
  const countAdd = (s) => (s.match(/addEventListener\(/g) ?? []).length;
  check('W5-no-copy-hijack', '触面零新增全局监听（不劫持 Ctrl+C）',
    countAdd(convSrc) === 0 && countAdd(editorSrc) === 0 && countAdd(viewSrc) === 2 &&
    !/addEventListener\(\s*['"]copy['"]/.test(editorSrc + viewSrc + convSrc),
    `conv=${countAdd(convSrc)} editor=${countAdd(editorSrc)} view=${countAdd(viewSrc)}`);
}

// ---- 进程纪律：按命令行匹配（唯一 CDP 端口 + 唯一 temp 标签）----
const PORT = 9387;
const SMOKETAG = 'juscite-b6-richcopy';

// S7 COM 粘贴检查脚本：分别以 WPS(KWPS)/Word(COM) 建不可见文档 → 粘贴 →
// 断言表格数/标题样式映射/粗体/具名文本，结果落 UTF8 JSON。
// 注意：PS1 必须带 UTF-8 BOM，否则 PS5.1 按 ANSI 读脚本会读花中文字面量。
function buildPasteCheckPs(resultPath) {
  return `\uFEFF# probe-b6-g6-rich-copy S7: WPS/Word COM paste structure check
$resultPath = '${resultPath.replace(/\\/g, '/')}'
$out = [ordered]@{}
function Check-App($name, $progid) {
  $r = [ordered]@{ app = $name }
  $app = $null; $doc = $null
  try {
    $app = New-Object -ComObject $progid
    $app.Visible = $false
    $doc = $app.Documents.Add()
    $sel = $app.Selection
    $sel.Paste()
    $r.tables = $doc.Tables.Count
    $text = $doc.Content.Text
    $r.textOk = ($text.Contains('民事起诉状') -and $text.Contains('诉讼请求') -and $text.Contains('购销合同'))
    $titleStyle = ''
    foreach ($p in $doc.Paragraphs) {
      $pt = $p.Range.Text
      if ($pt -and $pt.Contains('民事起诉状')) {
        try { $titleStyle = $p.Style.NameLocal } catch { $titleStyle = '<style-unreadable>' }
        break
      }
    }
    $r.titleStyle = $titleStyle
    $find = $doc.Content
    $found = $find.Find.Execute('125,000')
    if ($found) { $r.bold = $find.Font.Bold } else { $r.bold = 'text-not-found' }
  } catch {
    $r.error = $_.Exception.Message
  } finally {
    try { if ($doc) { $doc.Close(0) } } catch {}
    try { if ($app) { $app.Quit() } } catch {}
  }
  return $r
}
$out.wps  = Check-App 'wps'  'KWPS.Application'
$out.word = Check-App 'word' 'Word.Application'
$json = ConvertTo-Json $out -Depth 4
[IO.File]::WriteAllText($resultPath, $json, (New-Object System.Text.UTF8Encoding($false)))
`;
}

function killByCmdline(match) {
  const ps = `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*${match}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`;
  spawnSync('powershell', ['-NoProfile', '-Command', ps], { stdio: 'ignore', timeout: 60_000 });
}

let child = null;
let tmpRoot = null;

try {
  if (!existsSync(ELECTRON) || !existsSync(join(SHELL_DIR, 'out', 'renderer', 'index.html'))) {
    throw new Error('.electron-dist 或 out/renderer 缺失；先构建（npm run build && npm run build:renderer）');
  }
  staticWiring();

  // 预清理 + 覆盖剪贴板为哨兵值（防上轮残留假绿）
  killByCmdline(`--remote-debugging-port=${PORT}`);
  killByCmdline(SMOKETAG);
  await sleep(1000);
  writeClipboardText('b6-richcopy-sentinel');

  tmpRoot = mkdtempSync(join(tmpdir(), `${SMOKETAG}-`));
  const profileDir = join(tmpRoot, 'profile');
  mkdirSync(profileDir, { recursive: true });
  // 合成 settings（b0r7 同款：明文合成 Key，密文分支由 B1/B4 门禁覆盖）
  writeFileSync(join(profileDir, 'juscite-settings.json'), JSON.stringify({
    version: 1,
    agents: { juscite: { apiKey: 'sk-synth-b6-richcopy', autoStart: true, insecure: true, dataDir: join(tmpRoot, 'data').replace(/\\/g, '/') } }
  }, null, 2));

  const env = { ...process.env, JUSCITE_USER_DATA_DIR: profileDir };
  delete env.ELECTRON_RUN_AS_NODE;
  const t0 = Date.now();
  child = spawn(ELECTRON, ['.', `--remote-debugging-port=${PORT}`], {
    cwd: SHELL_DIR, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: false
  });

  // S1 窗框出 + CDP attach
  let frameMs = null;
  {
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
      try {
        const res = await fetch(`http://127.0.0.1:${PORT}/json/list`, { signal: AbortSignal.timeout(900) });
        const targets = await res.json();
        if (Array.isArray(targets) && targets.length > 0) { frameMs = Date.now() - t0; break; }
      } catch { /* not up yet */ }
      await sleep(250);
    }
  }
  check('S1-window-frame', '窗框出（首个 CDP target）', frameMs !== null, frameMs !== null ? `${frameMs}ms` : 'timeout');

  let page = null;
  {
    const deadline = Date.now() + 120_000;
    while (Date.now() < deadline && !page) {
      try {
        const browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
        const pages = browser.contexts()[0]?.pages() ?? [];
        const cand = pages.find((p) => /index\.html|workbench/i.test(p.url())) ?? pages[0] ?? null;
        if (cand && await cand.evaluate(() => typeof window.dsGui !== 'undefined').catch(() => false)) {
          page = cand;
          globalThis.__browser = browser;
          break;
        }
      } catch { /* retry */ }
      await sleep(500);
    }
  }
  check('S1-cdp-attach', 'CDP attach + dsGui 桥在位', page !== null, page ? page.url() : 'timeout');
  if (!page) throw new Error('CDP attach failed');

  // S2 侧栏「文书写作」→ documentWriting 视图（先等 UI 渲染出侧栏按钮）
  let sidebarReady = false;
  {
    const deadline = Date.now() + 180_000;
    while (Date.now() < deadline) {
      sidebarReady = await page.evaluate(() =>
        [...document.querySelectorAll('button')]
          .some((b) => (b.textContent ?? '').includes('文书写作'))).catch(() => false);
      if (sidebarReady) break;
      await sleep(1000);
    }
  }
  check('S2-sidebar-ready', '侧栏渲染出「文书写作」按钮', sidebarReady,
    sidebarReady ? 'found' : 'timeout 180s');
  if (!sidebarReady) throw new Error('侧栏按钮未渲染');
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')]
      .find((b) => (b.textContent ?? '').includes('文书写作'));
    if (!btn) throw new Error('侧栏「文书写作」按钮未找到');
    btn.click();
  });
  let docView = false;
  {
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
      docView = await page.evaluate(() =>
        Boolean(document.querySelector('.document-writing-canvas'))).catch(() => false);
      if (docView) break;
      await sleep(400);
    }
  }
  check('S2-document-writing-view', '文书写作视图出（document-writing-canvas）', docView);

  // S3 注入合成 history（真 history:save 通道）→ 文书记录 tab → 恢复样张
  // 注：history:save 实际返回保存后的记录本体（JsonCollection.save，带 updatedAt），
  // 非 ds-gui-api 声明的 HistoryActionResult——renderer 消费方（DocumentWritingContext
  // :311）本就不查返回值；探针以 id 回执判写入成功。
  const syntheticId = `probe-b6-richcopy-${Date.now()}`;
  const saved = await page.evaluate(async ({ id, markdown }) => {
    const record = {
      id,
      templateName: '民事起诉状',
      templateCategory: 'litigation',
      templateSource: 'builtin',
      fieldValues: { plaintiff: '张三（合成）', defendant: '李四（合成）' },
      materialFileNames: [],
      instructions: '',
      generatedContent: markdown,
      createdAt: new Date().toISOString()
    };
    const result = await window.dsGui.saveDocumentHistoryRecord(record);
    return result;
  }, { id: syntheticId, markdown: SAMPLE_MARKDOWN }).catch((e) => ({ __error: String(e) }));
  check('S3-history-save', 'history:save 真通道写入合成样张（id 回执+updatedAt）',
    saved && saved.id === syntheticId && Boolean(saved.updatedAt),
    JSON.stringify({ id: saved?.id, updatedAt: saved?.updatedAt, error: saved?.__error }));

  await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')]
      .find((b) => (b.textContent ?? '').includes('文书记录'));
    if (!btn) throw new Error('「文书记录」tab 未找到');
    btn.click();
  });
  let restored = false;
  {
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline && !restored) {
      await sleep(600);
      restored = await page.evaluate(() => {
        const row = [...document.querySelectorAll('button')]
          .find((b) => (b.textContent ?? '').trim() === '民事起诉状' || ((b.textContent ?? '').includes('民事起诉状') && !(b.textContent ?? '').includes('文书写作')));
        if (!row) return false;
        row.click();
        return true;
      }).catch(() => false);
    }
  }
  let previewUp = false;
  {
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
      previewUp = await page.evaluate(() => {
        const btn = document.querySelector('[data-g6-rich-copy]');
        const preview = document.querySelector('.legal-document-preview');
        return Boolean(btn && preview && (preview.textContent ?? '').includes('诉讼请求'));
      }).catch(() => false);
      if (previewUp) break;
      await sleep(400);
    }
  }
  check('S3-restore-preview', '样张恢复 → 文书预览出（含 诉讼请求 + 复制按钮在位）', previewUp,
    `rowClicked=${restored}`);

  // S4 点击「复制为富文本」→ 成功提示条（紧跟点击，2s 自动消隐前取证）→ 系统剪贴板断言
  writeClipboardText('b6-richcopy-presence');
  await page.evaluate(() => {
    const btn = document.querySelector('[data-g6-rich-copy]');
    if (!btn) throw new Error('[data-g6-rich-copy] 按钮未找到');
    btn.click();
  });

  let noticeSeen = false;
  {
    const deadline = Date.now() + 8_000;
    while (Date.now() < deadline && !noticeSeen) {
      noticeSeen = await page.evaluate(() => {
        const btn = document.querySelector('[data-g6-rich-copy]');
        const section = btn?.closest('section');
        return Boolean(section && section.textContent.includes('已复制为富文本'));
      }).catch(() => false);
      await sleep(300);
    }
  }
  check('S5b-success-notice', '按钮成功反馈出（已复制为富文本提示条）', noticeSeen);

  let cfhtml = '';
  {
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      await sleep(500);
      const clip = readClipboardAsHtml(tmpRoot);
      if (clip.ok && clip.text && clip.text.includes('StartFragment')) { cfhtml = clip.text; break; }
    }
  }
  const fragment = cfhtml.slice(cfhtml.indexOf('<html'));
  check('S4-cfhtml-present', '系统剪贴板 CF_HTML 在位（text/html 写入）',
    cfhtml.includes('StartFragment'), `len=${cfhtml.length}`);

  const struct = {
    h1: fragment.includes('<h1'),
    h2: fragment.includes('<h2'),
    ol: fragment.includes('<ol'),
    strong: fragment.includes('<strong>'),
    table: fragment.includes('<table')
  };
  check('S4-structure-headings', '标题层级保真（<h1>+<h2>）', struct.h1 && struct.h2,
    `h1=${struct.h1} h2=${struct.h2}`);
  check('S4-structure-ol', '编号列表保真（<ol>）', struct.ol);
  check('S4-structure-bold', '粗体保真（<strong>）', struct.strong);
  check('S4-structure-table', '表格保真（<table>）', struct.table);

  const content = {
    title: fragment.includes('民事起诉状'),
    amount: fragment.includes('125,000'),
    contract: fragment.includes('《购销合同》'),
    claim: fragment.includes('判令被告立即支付拖欠货款')
  };
  check('S4-content-named', '具名内容在位（案名/金额/证据表行）',
    content.title && content.amount && content.contract && content.claim,
    JSON.stringify(content));

  const noInline = {
    style: !fragment.includes('style='),
    fontFamily: !fragment.toLowerCase().includes('font-family'),
    fontSize: !fragment.toLowerCase().includes('font-size'),
    class: !fragment.includes('class=')
  };
  check('S4-no-inline-styles', '零内联样式/字体/class（服从目标 Word 模板口径）',
    noInline.style && noInline.fontFamily && noInline.fontSize && noInline.class,
    JSON.stringify(noInline));

  // text/plain 兜底
  let plainOk = false;
  let plainDetail = '';
  {
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline && !plainOk) {
      await sleep(400);
      const clip = readClipboardAsPlain(tmpRoot);
      plainOk = clip.ok && clip.text.includes('诉讼请求') && clip.text.includes('判令被告');
      plainDetail = clip.ok ? `len=${clip.text.length}` : clip.error;
    }
  }
  check('S4-plain-fallback', 'text/plain 兜底在位（同 handler 双写）', plainOk, plainDetail);

  // S5 回归：普通复制（Ctrl+C）行为零变化——原生路径未被劫持
  // 首跑实证：windowsHide 窗口下 CDP 键击不触发原生复制（剪贴板留哨兵原值）。
  // 改可见窗口 + bringToFront 发真实 Ctrl+C；execCommand('copy') 为等价原生复制
  // 管线兜底（同一 WebContents copy 命令，无应用层介入）。
  const selectedText = await page.evaluate(() => {
    const root = document.querySelector('.legal-document-preview');
    if (!root) return null;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      if ((node.textContent ?? '').includes('被告于 2025 年 3 月向原告采购货物')) {
        const range = document.createRange();
        range.selectNodeContents(node);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        return node.textContent;
      }
    }
    return null;
  });
  let ctrlCPlain = '';
  let ctrlCVia = 'none';
  if (selectedText) {
    writeClipboardText('b6-richcopy-ctrlc');
    try { await page.bringToFront(); } catch { /* best effort */ }
    await page.keyboard.press('Control+c');
    await sleep(800);
    let clip = readClipboardAsPlain(tmpRoot);
    ctrlCPlain = clip.ok ? clip.text.trim() : '';
    ctrlCVia = 'ctrl+c';
    if (ctrlCPlain !== selectedText.trim()) {
      writeClipboardText('b6-richcopy-ctrlc2');
      await page.evaluate(() => { document.execCommand('copy'); });
      await sleep(800);
      clip = readClipboardAsPlain(tmpRoot);
      ctrlCPlain = clip.ok ? clip.text.trim() : '';
      ctrlCVia = 'execCommand(copy)';
    }
  }
  check('S5-ctrlc-native-copy', '原生复制零变化（剪贴板=选中原文，未被劫持）',
    Boolean(selectedText) && ctrlCPlain === (selectedText ?? '').trim(),
    `via=${ctrlCVia} selected=${Boolean(selectedText)} got=${ctrlCPlain.slice(0, 40)}…`);

  // S7 WPS/Word 真粘贴预验（票面 DoD：合成样张贴 WPS/Word 结构保真；
  // 真 Word+律所模板试贴仍留业主实测）。重新触发复制，随后 COM 粘贴检查。
  const richCopyAgain = await page.evaluate(() => {
    const btn = document.querySelector('[data-g6-rich-copy]');
    if (!btn) return false;
    btn.click();
    return true;
  }).catch(() => false);
  let cfhtml2 = '';
  {
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      await sleep(500);
      const clip = readClipboardAsHtml(tmpRoot);
      if (clip.ok && clip.text && clip.text.includes('StartFragment')) { cfhtml2 = clip.text; break; }
    }
  }
  if (!richCopyAgain || !cfhtml2.includes('StartFragment')) {
    check('S7-wps-word-paste', 'WPS/Word COM 真粘贴预验', false, 'rich clipboard not ready');
  } else {
    // COM 粘贴检查脚本（生成到 tmp，UTF8 结果文件回读）
    const psScript = join(tmpRoot, 'wps-paste-check.ps1');
    const psResult = join(tmpRoot, 'wps-paste-result.json');
    writeFileSync(psScript, buildPasteCheckPs(psResult), 'utf8');

    // 进程纪律：COM 服务器按 pid 增量清理（快照差集，非按映像名盲杀）
    const snapPids = () => {
      const q = spawnSync('powershell', ['-NoProfile', '-Command',
        "Get-Process WINWORD,wps,wpp -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id"],
        { encoding: 'utf8', timeout: 30_000 });
      return new Set((q.stdout ?? '').split(/\s+/).filter(Boolean));
    };
    const before = snapPids();
    const q = spawnSync('powershell', ['-STA', '-NoProfile', '-ExecutionPolicy', 'Bypass',
      '-File', psScript], { encoding: 'utf8', timeout: 180_000 });
    const after = snapPids();
    for (const pid of after) if (!before.has(pid)) {
      spawnSync('powershell', ['-NoProfile', '-Command', `Stop-Process -Id ${pid} -Force -ErrorAction SilentlyContinue`],
        { stdio: 'ignore', timeout: 30_000 });
    }

    let parsed = null;
    try { parsed = JSON.parse(readFileSync(psResult, 'utf8').replace(/^\uFEFF/, '')); } catch { /* timeout/crash */ }
    const wpsOk = parsed?.wps && parsed.wps.tables >= 1 && parsed.wps.textOk &&
      /标题\s*1|Heading\s*1/i.test(parsed.wps.titleStyle ?? '') && parsed.wps.bold !== 0;
    const wordOk = parsed?.word && parsed.word.tables >= 1 && parsed.word.textOk &&
      /标题\s*1|Heading\s*1/i.test(parsed.word.titleStyle ?? '') && parsed.word.bold !== 0;
    check('S7-wps-paste', 'WPS(COM) 真粘贴结构保真（表格/标题1样式/粗体/具名文本）',
      wpsOk === true, JSON.stringify(parsed?.wps ?? { error: parsed?.wpsError || q.stderr?.slice(0, 120) || 'no result' }));
    check('S7-word-paste', 'Word(COM) 真粘贴结构保真（表格/标题1样式/粗体/具名文本）',
      wordOk === true, JSON.stringify(parsed?.word ?? { error: parsed?.wordError || 'no result' }));
  }
} catch (error) {
  check('B6-EXCEPTION', '探针异常', false, error instanceof Error ? error.message : String(error));
} finally {
  // 杀进程纪律：按命令行匹配；15s 轮询核验归零（b0r7 同款）
  let leftoverIds = '';
  for (let i = 0; i < 15; i++) {
    killByCmdline(`--remote-debugging-port=${PORT}`);
    killByCmdline(SMOKETAG);
    await sleep(1000);
    const q = spawnSync('powershell', ['-NoProfile', '-Command',
      `Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and ($_.CommandLine -like '*${SMOKETAG}*' -or $_.CommandLine -like '*--remote-debugging-port=${PORT}*') } | Select-Object -ExpandProperty ProcessId`],
      { encoding: 'utf8', timeout: 30_000 });
    leftoverIds = (q.stdout ?? '').trim();
    if (leftoverIds === '') break;
  }
  check('S6-clean-exit', '进程清理完成（命令行匹配，15s 轮询核验）', leftoverIds === '', leftoverIds || 'no leftovers');
  // 剪贴板还原为空串（合成材料不留系统剪贴板）
  writeClipboardText('');
  if (child) { try { child.kill(); } catch { /* already dead */ } }
}

const pass = results.filter((r) => r.ok).length;
console.log(`\nb6-g6-rich-copy checks=${results.length} pass=${pass} fail=${results.length - pass}`);
process.exit(pass === results.length ? 0 : 1);
