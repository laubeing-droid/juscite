#!/usr/bin/env node
/**
 * probe-b6-g6-rich-copy — 批6-01（issue #15）G6「复制为富文本」交付探针；批9-01（issue #91）质检返工扩断言：选区感知复制。
 *
 * 批9-01 改动口径：复制改选区感知（有选区只复制选区对应内容，无选区提示先选中、
 * 不默认复制整篇），原整篇断言语义保留（整篇=全选预览）。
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
 *   S4-N 批9-01 无选区：点击 [data-g6-rich-copy] → 提示「先选中要复制的内容」
 *      且系统剪贴板不变（plain 仍=哨兵、零 CF_HTML 写入）
 *   S4-P 批9-01 部分选区（三段选中一段：诉讼请求节 h2+ol）→ 剪贴板只含该段结构
 *      （<h2>+<ol>+该段具名内容；无 <h1>/<table>/其余段内容）+ 片段零内联样式
 *   S4-W 整篇回归（全选预览 → 点击）：原 S4 断言语义保留——<h1>/<h2>/<ol>/
 *      <strong>/<table> 结构+具名内容+零 style=/font-family/font-size/class=+
 *      text/plain 兜底在位
 *   S5 回归：预览文本 Range 选中 → Ctrl+C → 系统剪贴板 plain == 选中原文
 *      （原生复制路径未被劫持、零变化）
 *   S7 WPS/Word COM 真粘贴预验（全选复制后 COM 粘贴结构保真）
 *   S7p 批9-01 选段真粘贴预验（诉讼请求节复制后 COM 粘贴只含该段：零表格/
 *      含诉讼请求/125,000/不含整篇案名与购销合同）
 *   S6 清理：killByCmdline（唯一 CDP 端口+唯一 temp 标签）+ 剪贴板覆盖还原
 *
 * 剪贴板读写经临时文件 UTF8 中转，避开 PowerShell 管道代码页乱码。
 * 运行：hermes node22 probes/probe-b6-g6-rich-copy.mjs（先构建壳：npm run build && npm run build:renderer）
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const REPO = join(HERE, '..');
const SHELL_DIR = join(REPO, 'shell-source');
const ELECTRON = join(SHELL_DIR, 'node_modules', 'electron', 'dist', 'electron.exe');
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
function readClipboardAsHtml(tmpDir, outName = 'clip-html.bin') {
  const out = join(tmpDir, outName);
  const q = spawnSync('powershell', ['-STA', '-NoProfile', '-Command',
    `Add-Type -AssemblyName System.Windows.Forms; $d=[System.Windows.Forms.Clipboard]::GetData('Html Format'); if ($d -eq $null) { exit 2 }; $ms=New-Object IO.MemoryStream; $d.CopyTo($ms); [IO.File]::WriteAllBytes('${out.replace(/\\/g, '/')}', $ms.ToArray())`],
    { encoding: 'utf8', timeout: 30_000 });
  if (q.status === 2) return { ok: true, text: '', file: out };
  if (q.status !== 0) return { ok: false, error: q.stderr || 'clipboard read failed', file: out };
  if (!existsSync(out)) return { ok: true, text: '', file: out };
  return { ok: true, text: readFileSync(out).toString('utf8').replace(/\u0000/g, ''), file: out };
}

function readClipboardAsPlain(tmpDir, outName = 'clip-plain.txt') {
  const out = join(tmpDir, outName);
  const q = spawnSync('powershell', ['-NoProfile', '-Command',
    `Get-Clipboard -Raw | Set-Content -LiteralPath '${out}' -Encoding UTF8`],
    { encoding: 'utf8', timeout: 30_000 });
  if (q.status !== 0) return { ok: false, error: q.stderr || 'Get-Clipboard failed', file: out };
  if (!existsSync(out)) return { ok: true, text: '', file: out };
  const raw = readFileSync(out, 'utf8').replace(/^\uFEFF/, '');
  return { ok: true, text: raw.replace(/\r\n/g, '\n'), file: out };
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
  const readIpc = (dir, ext) => [read(join(dir, 'ipc' + ext)), ...(existsSync(join(dir, 'ipc')) ? readdirSync(join(dir, 'ipc')).filter((f) => f.endsWith(ext)).sort().map((f) => read(join(dir, 'ipc', f))) : [])].join('\n');
  const srcIpc = readIpc(join(SHELL_DIR, 'src', 'main'), '.ts');
  const outIpc = readIpc(join(SHELL_DIR, 'out', 'main'), '.js');

  check('W1-channel-whitelist', 'write:copy-rich-text 在 INVOKE_CHANNELS 白名单（源+产物）',
    srcChannels.includes("'write:copy-rich-text'") && outChannels.includes('write:copy-rich-text'),
    `src=${srcChannels.includes("'write:copy-rich-text'")} out=${outChannels.includes('write:copy-rich-text')}`);
  check('W2-preload-invoke', 'preload invoke write:copy-rich-text（源+产物）',
    srcPreload.includes("invoke('write:copy-rich-text'") && outPreload.includes('write:copy-rich-text'),
    `src=${srcPreload.includes("invoke('write:copy-rich-text'")} out=${outPreload.includes('write:copy-rich-text')}`);
  check('W3-main-handler', 'main put(write:copy-rich-text) handler（源+产物）',
    srcIpc.includes("put('write:copy-rich-text'") && outIpc.includes('write:copy-rich-text'),
    `src=${srcIpc.includes("put('write:copy-rich-text'")} out=${outIpc.includes('write:copy-rich-text')}`);
  // #165 Electron 35→45 迁移后，剪贴板双写走 ClipboardItem 数组形态（ipc.ts）；
  // 断言跟到现形态，语义不变＝text/html + text/plain 双写都在一次 write 里。
  const w4Src = /clipboard\.write\(\[\s*new ClipboardItem\(\{\s*'text\/html':\s*p\.html,\s*'text\/plain':\s*p\.text\s*\}\)\s*\]\)/.test(srcIpc)
    || /clipboard\.write\(\{\s*html:\s*p\.html,\s*text:\s*p\.text\s*\}\)/.test(srcIpc);
  // 编译产物是 electron_1.ClipboardItem 命名空间形态，按去前缀关键词匹配
  const w4Out = outIpc.includes("ClipboardItem({ 'text/html': p.html, 'text/plain': p.text })")
    || outIpc.includes('clipboard.write({ html: p.html, text: p.text })');
  check('W4-handler-html-text', 'handler 双写 clipboard.write（ClipboardItem 数组或对象形态）',
    w4Src && w4Out,
    'text/html + text/plain 兜底');

  // 不劫持 Ctrl+C 的代码级不变量：本票触面零新增全局监听
  // （rich-text.ts / DocumentWritingEditor.tsx = 0；WriteWorkspaceView 及其抽离的
  // use-write-workspace-view.ts 存量 2 处 pointerdown+keydown 均为菜单关闭原状，本票未触碰）
  const convSrc = read(join(SHELL_DIR, 'src', 'renderer', 'src', 'write', 'rich-text.ts'));
  const editorSrc = read(join(SHELL_DIR, 'src', 'renderer', 'src', 'components', 'document-writing', 'DocumentWritingEditor.tsx'));
  const viewSrc = [
    read(join(SHELL_DIR, 'src', 'renderer', 'src', 'components', 'write', 'WriteWorkspaceView.tsx')),
    read(join(SHELL_DIR, 'src', 'renderer', 'src', 'components', 'write', 'use-write-workspace-view.ts')),
  ].join('\n');
  const countAdd = (s) => (s.match(/addEventListener\(/g) ?? []).length;
  check('W5-no-copy-hijack', '触面零新增全局监听（不劫持 Ctrl+C）',
    countAdd(convSrc) === 0 && countAdd(editorSrc) === 0 && countAdd(viewSrc) === 2 &&
    !/addEventListener\(\s*['"]copy['"]/.test(editorSrc + viewSrc + convSrc),
    `conv=${countAdd(convSrc)} editor=${countAdd(editorSrc)} view=${countAdd(viewSrc)}`);
}

// ---- 进程纪律：按命令行匹配（唯一 CDP 端口 + 唯一 temp 标签）----
const PORT = 9387;
const SMOKETAG = 'juscite-b6-richcopy';

const COM_FIDELITY_PS1 = join(REPO, 'tools', 'com-office-fidelity.ps1');

// S7 + S7p 单实例 COM 粘贴检查脚本（#224 防复发守卫与验收标准 2）：
//   1. 先 dot-source tools/com-office-fidelity.ps1 执行独立 WINWORD.EXE 预检，输出
//      standalone_word / compat_proxy / absent 判定及可信级别（避免把兼容层代理误当独立 Word）。
//   2. 每个引擎（KWPS.Application / Word.Application）仅创建 1 个 COM 实例，顺序执行
//      whole（S7）与 partial（S7p）两份文档的粘贴断言；每次文档结束关闭并 ReleaseComObject，
//      引擎结束在 finally 中 Quit() + ReleaseComObject + GC 回收，杜绝每文件新实例 RPC 猝死。
// 注意：PS1 必须带 UTF-8 BOM，否则 PS5.1 按 ANSI 读脚本会读花中文字面量。
function buildSingleInstancePasteSuitePs({
  fidelityLibPath,
  resultPath,
  wholeHtmlPath,
  wholePlainPath,
  partialHtmlPath,
  partialPlainPath,
}) {
  const esc = (p) => String(p ?? '').replace(/\\/g, '/').replace(/'/g, "''");
  return `\uFEFF# probe-b6-g6-rich-copy S7/S7p: #224 preflight + single-instance WPS/Word COM paste check
. '${esc(fidelityLibPath)}'
try { Add-Type -AssemblyName System.Windows.Forms } catch {}

$suiteResultPath = '${esc(resultPath)}'
$wholeHtml       = '${esc(wholeHtmlPath)}'
$wholePlain      = '${esc(wholePlainPath)}'
$partialHtml     = '${esc(partialHtmlPath)}'
$partialPlain    = '${esc(partialPlainPath)}'

$preflight = Get-WordEnginePreflight
$out = [ordered]@{
  preflight = $preflight
}

function Set-ClipboardPayload([string]$htmlPath, [string]$plainPath) {
  $ms = $null
  try {
    $do = New-Object System.Windows.Forms.DataObject
    $bytes = [IO.File]::ReadAllBytes($htmlPath)
    $ms = New-Object IO.MemoryStream(,$bytes)
    $do.SetData('Html Format', $ms)
    if (-not [string]::IsNullOrWhiteSpace($plainPath) -and (Test-Path -LiteralPath $plainPath)) {
      $plain = [IO.File]::ReadAllText($plainPath, [Text.Encoding]::UTF8)
      $do.SetData([System.Windows.Forms.DataFormats]::UnicodeText, $plain)
    }
    [System.Windows.Forms.Clipboard]::SetDataObject($do, $true)
  } finally {
    if ($null -ne $ms) { try { $ms.Dispose() } catch {} }
  }
}

function New-CaseEnvelope([string]$name, $wordPreflight) {
  $envObj = [ordered]@{
    app           = $name
    orchestration = 'single_instance'
  }
  if ($name -eq 'word' -and $null -ne $wordPreflight) {
    $envObj.engineVerdict    = $wordPreflight.verdict
    $envObj.engineConfidence = $wordPreflight.confidence
    $envObj.degraded         = $wordPreflight.degraded
  }
  return $envObj
}

function Invoke-SingleInstancePasteSuite([string]$name, [string]$progid, $wordPreflight) {
  $suite = [ordered]@{
    whole   = New-CaseEnvelope $name $wordPreflight
    partial = New-CaseEnvelope $name $wordPreflight
  }
  $app = $null
  try {
    $app = New-Object -ComObject $progid
    $app.Visible = $false
    try { $app.DisplayAlerts = 0 } catch {}

    # Case 1 (S7): whole document paste inside the single COM instance
    if (-not [string]::IsNullOrWhiteSpace($wholeHtml) -and (Test-Path -LiteralPath $wholeHtml)) {
      $doc = $null; $sel = $null; $find = $null
      try {
        Set-ClipboardPayload $wholeHtml $wholePlain
        $doc = $app.Documents.Add()
        $sel = $app.Selection
        $sel.Paste()
        $suite.whole.tables = $doc.Tables.Count
        $text = $doc.Content.Text
        $suite.whole.textOk = ($text.Contains('民事起诉状') -and $text.Contains('诉讼请求') -and $text.Contains('购销合同'))
        $titleStyle = ''
        foreach ($p in $doc.Paragraphs) {
          $pt = $p.Range.Text
          if ($pt -and $pt.Contains('民事起诉状')) {
            try { $titleStyle = $p.Style.NameLocal } catch { $titleStyle = '<style-unreadable>' }
            break
          }
        }
        $suite.whole.titleStyle = $titleStyle
        $find = $doc.Content
        $found = $find.Find.Execute('125,000')
        if ($found) { $suite.whole.bold = $find.Font.Bold } else { $suite.whole.bold = 'text-not-found' }
      } catch {
        $suite.whole.error = $_.Exception.Message
      } finally {
        Release-ComObjectSafe $find
        Release-ComObjectSafe $sel
        if ($null -ne $doc) {
          try { $doc.Close(0) } catch {}
          Release-ComObjectSafe $doc
        }
      }
    } else {
      $suite.whole.error = 'rich clipboard not ready'
    }

    # Case 2 (S7p): partial-section paste sequentially inside the SAME COM instance
    if (-not [string]::IsNullOrWhiteSpace($partialHtml) -and (Test-Path -LiteralPath $partialHtml)) {
      $doc = $null; $sel = $null; $find = $null
      try {
        Set-ClipboardPayload $partialHtml $partialPlain
        $doc = $app.Documents.Add()
        $sel = $app.Selection
        $sel.Paste()
        $suite.partial.tables = $doc.Tables.Count
        $text = $doc.Content.Text
        $suite.partial.hasClaim = $text.Contains('诉讼请求')
        $suite.partial.hasAmount = $text.Contains('125,000')
        $suite.partial.noTitle = -not $text.Contains('民事起诉状')
        $suite.partial.noContract = -not $text.Contains('购销合同')
        $suite.partial.textOk = ($suite.partial.hasClaim -and $suite.partial.hasAmount -and $suite.partial.noTitle -and $suite.partial.noContract -and $doc.Tables.Count -eq 0)
        $find = $doc.Content
        $found = $find.Find.Execute('125,000')
        if ($found) { $suite.partial.bold = $find.Font.Bold } else { $suite.partial.bold = 'text-not-found' }
      } catch {
        $suite.partial.error = $_.Exception.Message
      } finally {
        Release-ComObjectSafe $find
        Release-ComObjectSafe $sel
        if ($null -ne $doc) {
          try { $doc.Close(0) } catch {}
          Release-ComObjectSafe $doc
        }
      }
    } else {
      $suite.partial.error = 'rich clipboard not ready'
    }
  } catch {
    $errMsg = $_.Exception.Message
    if (-not $suite.whole.Contains('tables') -and -not $suite.whole.Contains('error')) { $suite.whole.error = $errMsg }
    if (-not $suite.partial.Contains('tables') -and -not $suite.partial.Contains('error')) { $suite.partial.error = $errMsg }
  } finally {
    if ($null -ne $app) {
      try { $app.Quit(0) } catch { try { $app.Quit() } catch {} }
      Release-ComObjectSafe $app
      $app = $null
    }
    [GC]::Collect()
    [GC]::WaitForPendingFinalizers()
  }
  return $suite
}

$out.wps  = Invoke-SingleInstancePasteSuite 'wps'  'KWPS.Application' $null
$out.word = Invoke-SingleInstancePasteSuite 'word' 'Word.Application' $preflight
$json = ConvertTo-Json $out -Depth 6
[IO.File]::WriteAllText($suiteResultPath, $json, (New-Object System.Text.UTF8Encoding($false)))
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
    throw new Error('electron/dist（node_modules 供体）或 out/renderer 缺失；先构建（npm run build && npm run build:renderer）');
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
    cwd: SHELL_DIR, env, stdio: ['ignore', 'ignore', 'ignore'] /* 子进程输出无人消费：Electron 45 启动日志会写满 64KB 管道缓冲冻结 boot（背压），丢弃即可 */, windowsHide: false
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

  // S1b 法律同意门（LegalConsentBoundary）：合成 profile 首启必现弹层，
  // 挡在一切业务界面之前。点「暂不确认」（button[data-legal-defer]，不写同意记录）
  // 放行后续真壳段；弹层没出现（同意记录已在）也算过——但出现过就必须放行成功。
  let gateSeen = false, consentDeferred = false;
  {
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
      const st = await page.evaluate(() => {
        const dlg = document.querySelector('[role="dialog"][aria-label*="用户协议"]');
        const btn = document.querySelector('button[data-legal-defer]:not(:disabled)');
        return { gate: !!dlg, defer: !!btn };
      }).catch(() => ({ gate: false, defer: false }));
      if (st.gate) gateSeen = true;
      if (st.defer) {
        await page.evaluate(() => {
          document.querySelector('button[data-legal-defer]:not(:disabled)').click();
        }).catch(() => {});
        consentDeferred = true;
        break;
      }
      await sleep(500);
    }
  }
  check('S1b-consent-defer', '法律同意门处理（出现即暂不确认放行）', !gateSeen || consentDeferred,
    gateSeen ? (consentDeferred ? 'deferred' : 'gate seen but defer failed') : 'gate not present');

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

  // S4-N 批9-01 无选区：点击 → 提示「先选中要复制的内容」且剪贴板不变（不默认复制整篇）
  writeClipboardText('b6-richcopy-presence');
  await page.evaluate(() => {
    const btn = document.querySelector('[data-g6-rich-copy]');
    if (!btn) throw new Error('[data-g6-rich-copy] 按钮未找到');
    btn.click();
  });

  let selectFirstSeen = false;
  {
    const deadline = Date.now() + 6_000;
    while (Date.now() < deadline && !selectFirstSeen) {
      selectFirstSeen = await page.evaluate(() => {
        const btn = document.querySelector('[data-g6-rich-copy]');
        const section = btn?.closest('section');
        return Boolean(section && section.textContent.includes('先选中要复制的内容'));
      }).catch(() => false);
      await sleep(300);
    }
  }
  check('NS-notice', '无选区点击 → 提示「先选中要复制的内容」（不默认复制整篇）', selectFirstSeen);

  await sleep(1500);
  const nsHtml = readClipboardAsHtml(tmpRoot);
  check('NS-clipboard-nohtml', '无选区不写 CF_HTML（系统剪贴板 text/html 零变化）',
    !(nsHtml.ok && nsHtml.text.includes('StartFragment')),
    `htmlPresent=${nsHtml.ok && nsHtml.text.includes('StartFragment')}`);
  const nsPlain = readClipboardAsPlain(tmpRoot);
  check('NS-clipboard-plain-unchanged', '无选区剪贴板 plain 不变（仍=哨兵）',
    nsPlain.ok && nsPlain.text.trim() === 'b6-richcopy-presence',
    nsPlain.ok ? `got=${nsPlain.text.trim().slice(0, 30)}` : nsPlain.error);

  // S4-P 批9-01 部分选区（三段选中一段：诉讼请求节 = h2+ol）→ 剪贴板只含该段结构
  const setPartialSelection = () => page.evaluate(() => {
    const preview = document.querySelector('.legal-document-preview');
    if (!preview) return false;
    const kids = [...preview.children];
    const h2 = kids.find((el) => el.tagName === 'H2' && (el.textContent ?? '').includes('诉讼请求'));
    if (!h2) return false;
    const ol = kids[kids.indexOf(h2) + 1];
    if (!ol || ol.tagName !== 'OL') return false;
    const range = document.createRange();
    range.setStartBefore(h2);
    range.setEndAfter(ol);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    return true;
  });
  const partialSelected = await setPartialSelection();
  check('S4p-selection-set', '部分选区设置成功（诉讼请求节 h2+ol）', partialSelected);

  writeClipboardText('b6-richcopy-partial');
  const probes2 = ['已复制为富文本', '选区内容转换失败', '请先选中要复制的内容', '复制富文本失败'];
  const pollNotice = async () => {
    const deadline = Date.now() + 8_000;
    while (Date.now() < deadline) {
      const seen = await page.evaluate((marks) => {
        const body = document.body?.innerText ?? '';
        const hit = marks.find((m) => body.includes(m));
        if (!hit) return '';
        const at = body.indexOf(hit);
        return body.slice(at, at + 220).replace(/\s+/g, ' ');
      }, probes2).catch(() => '');
      if (seen) return seen;
      await sleep(300);
    }
    return '';
  };

  // 合成 profile 冷启动时序下，React 提示条重置定时器可能恰好在「探针程序化设选区」
  // 与「点击」之间触发重渲染，偶发清掉探针选区（真用户为鼠标划选，不受影响）。
  // 「请先选中」时重设选区再点一次，至多两次——只吸收这一已知噪声，不掩盖其余失败形态。
  let noticeSeen = false, noticeDump = '', clickDiag = null, attemptUsed = 0;
  for (let attempt = 1; attempt <= 2 && !noticeSeen; attempt++) {
    attemptUsed = attempt;
    if (attempt > 1) await setPartialSelection();
    clickDiag = await page.evaluate(() => {
      const btn = document.querySelector('[data-g6-rich-copy]');
      if (!btn) throw new Error('[data-g6-rich-copy] 按钮未找到');
      const sel = window.getSelection();
      const previews = document.querySelectorAll('.legal-document-preview');
      const pred = (p) => {
        const s = window.getSelection();
        if (!s || s.rangeCount === 0 || s.isCollapsed) return 'collapsed/empty';
        const r = s.getRangeAt(0);
        const hits = [...p.children].filter((el) => r.intersectsNode(el)).length;
        return `intersects=${hits}/${p.children.length}`;
      };
      const diag = {
        buttons: document.querySelectorAll('[data-g6-rich-copy]').length,
        previews: previews.length,
        selRange: sel ? `${sel.rangeCount}/${sel.isCollapsed ? 'collapsed' : 'live'}` : 'none',
        firstPreview: previews[0] ? pred(previews[0]) : 'none',
      };
      btn.click();
      return diag;
    });
    console.log(`[S4p 点击前诊断·第${attempt}次] ${JSON.stringify(clickDiag)}`);
    const seen = await pollNotice();
    if (seen.startsWith('已复制为富文本')) noticeSeen = true;
    else if (seen) noticeDump = seen;
  }
  check('S5b-success-notice', '按钮成功反馈出（已复制为富文本提示条）', noticeSeen,
    noticeSeen ? (attemptUsed > 1 ? `重试第${attemptUsed}次成功` : 'ok') : (noticeDump ? `实际提示：${noticeDump}` : '8s 内无任何提示条'));

  let cfhtmlPartial = '';
  {
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      await sleep(500);
      const clip = readClipboardAsHtml(tmpRoot);
      if (clip.ok && clip.text && clip.text.includes('StartFragment')) { cfhtmlPartial = clip.text; break; }
    }
  }
  const fragmentPartial = cfhtmlPartial.slice(cfhtmlPartial.indexOf('<html'));
  check('S4p-structure', '部分选区：该段结构保真（<h2>+<ol>）',
    fragmentPartial.includes('<h2') && fragmentPartial.includes('<ol'),
    `h2=${fragmentPartial.includes('<h2')} ol=${fragmentPartial.includes('<ol')} len=${cfhtmlPartial.length}`);
  const pExclusion = {
    noH1: !fragmentPartial.includes('<h1'),
    noTable: !fragmentPartial.includes('<table'),
    noTitle: !fragmentPartial.includes('民事起诉状'),
    noFacts: !fragmentPartial.includes('被告于 2025 年 3 月'),
    noContract: !fragmentPartial.includes('购销合同')
  };
  check('S4p-exclusion', '部分选区：剪贴板只含该段（无 <h1>/<table>/其余段具名内容）',
    pExclusion.noH1 && pExclusion.noTable && pExclusion.noTitle && pExclusion.noFacts && pExclusion.noContract,
    JSON.stringify(pExclusion));
  check('S4p-content', '部分选区：该段具名内容在位（诉讼请求/125,000）',
    fragmentPartial.includes('诉讼请求') && fragmentPartial.includes('125,000'),
    `claim=${fragmentPartial.includes('诉讼请求')} amount=${fragmentPartial.includes('125,000')}`);
  const pNoInline = {
    style: !fragmentPartial.includes('style='),
    fontFamily: !fragmentPartial.toLowerCase().includes('font-family'),
    fontSize: !fragmentPartial.toLowerCase().includes('font-size'),
    class: !fragmentPartial.includes('class=')
  };
  check('S4p-no-inline-styles', '部分选区：片段零内联样式/字体/class',
    pNoInline.style && pNoInline.fontFamily && pNoInline.fontSize && pNoInline.class,
    JSON.stringify(pNoInline));
  let pPlainOk = false;
  let pPlainDetail = '';
  {
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline && !pPlainOk) {
      await sleep(400);
      const clip = readClipboardAsPlain(tmpRoot);
      pPlainOk = clip.ok && clip.text.includes('诉讼请求') && !clip.text.includes('民事起诉状');
      pPlainDetail = clip.ok ? `len=${clip.text.length}` : clip.error;
    }
  }
  check('S4p-plain', '部分选区：text/plain 兜底只含该段（含诉讼请求，不含整篇案名）', pPlainOk, pPlainDetail);

  // S4-W 整篇回归（批9-01 后整篇=全选预览）：原 S4 断言语义保留
  writeClipboardText('b6-richcopy-whole');
  const wholeSelected = await page.evaluate(() => {
    const preview = document.querySelector('.legal-document-preview');
    const btn = document.querySelector('[data-g6-rich-copy]');
    if (!preview || !btn) return false;
    const range = document.createRange();
    range.selectNodeContents(preview);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    btn.click();
    return true;
  });
  check('S4w-selection-set', '整篇选区设置+点击成功（全选预览）', wholeSelected);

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

  // S7 + S7p WPS/Word 真粘贴预验（#224：先独立 WINWORD.EXE 预检，再按单实例顺序编排
  // 全篇 S7 与选段 S7p，杜绝每文件新实例 RPC 猝死；真 Word+律所模板试贴仍留独立装机实测）。
  writeClipboardText('b6-richcopy-s7-whole');
  const richCopyAgain = await page.evaluate(() => {
    const preview = document.querySelector('.legal-document-preview');
    const btn = document.querySelector('[data-g6-rich-copy]');
    if (!preview || !btn) return false;
    const range = document.createRange();
    range.selectNodeContents(preview);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    btn.click();
    return true;
  }).catch(() => false);
  let cfhtml2 = '';
  let wholeHtmlFile = '';
  let wholePlainFile = '';
  {
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      await sleep(500);
      const clip = readClipboardAsHtml(tmpRoot, 's7-whole-html.bin');
      if (clip.ok && clip.text && clip.text.includes('StartFragment')) {
        cfhtml2 = clip.text;
        wholeHtmlFile = clip.file;
        break;
      }
    }
  }
  const wholeReady = Boolean(richCopyAgain && cfhtml2.includes('StartFragment') && wholeHtmlFile);
  if (wholeReady) {
    const plainClip = readClipboardAsPlain(tmpRoot, 's7-whole-plain.txt');
    if (plainClip.ok) wholePlainFile = plainClip.file;
  }

  // S7p 选段剪贴板抓取（批9-01 DoD）：重新设置诉讼请求节选区 → 复制 → 落盘待单实例 COM 顺序粘贴
  writeClipboardText('b6-richcopy-s7-partial');
  const partialAgain = await page.evaluate(() => {
    const preview = document.querySelector('.legal-document-preview');
    const btn = document.querySelector('[data-g6-rich-copy]');
    if (!preview || !btn) return false;
    const kids = [...preview.children];
    const h2 = kids.find((el) => el.tagName === 'H2' && (el.textContent ?? '').includes('诉讼请求'));
    if (!h2) return false;
    const ol = kids[kids.indexOf(h2) + 1];
    if (!ol || ol.tagName !== 'OL') return false;
    const range = document.createRange();
    range.setStartBefore(h2);
    range.setEndAfter(ol);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    btn.click();
    return true;
  }).catch(() => false);
  let cfhtmlPartial2 = '';
  let partialHtmlFile = '';
  let partialPlainFile = '';
  {
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      await sleep(500);
      const clip = readClipboardAsHtml(tmpRoot, 's7-partial-html.bin');
      if (clip.ok && clip.text && clip.text.includes('StartFragment')) {
        cfhtmlPartial2 = clip.text;
        partialHtmlFile = clip.file;
        break;
      }
    }
  }
  const partialReady = Boolean(partialAgain && cfhtmlPartial2.includes('StartFragment') && partialHtmlFile);
  if (partialReady) {
    const plainClip = readClipboardAsPlain(tmpRoot, 's7-partial-plain.txt');
    if (plainClip.ok) partialPlainFile = plainClip.file;
  }

  // 单次 PowerShell 进程执行预检 + 单实例 COM 套件（每引擎仅 New-Object 一次，顺序测 whole + partial）
  const psScript = join(tmpRoot, 'com-paste-suite.ps1');
  const psResult = join(tmpRoot, 'com-paste-result.json');
  writeFileSync(psScript, buildSingleInstancePasteSuitePs({
    fidelityLibPath: COM_FIDELITY_PS1,
    resultPath: psResult,
    wholeHtmlPath: wholeReady ? wholeHtmlFile : '',
    wholePlainPath: wholeReady ? wholePlainFile : '',
    partialHtmlPath: partialReady ? partialHtmlFile : '',
    partialPlainPath: partialReady ? partialPlainFile : '',
  }), 'utf8');

  // 进程纪律：COM 服务器按 pid 增量清理（快照差集，非按映像名盲杀）
  const snapPids = () => {
    const qPid = spawnSync('powershell', ['-NoProfile', '-Command',
      "Get-Process WINWORD,wps,wpp -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id"],
      { encoding: 'utf8', timeout: 30_000 });
    return new Set((qPid.stdout ?? '').split(/\s+/).filter(Boolean));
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

  const pf = parsed?.preflight;
  const pfValid = Boolean(pf && ['standalone_word', 'compat_proxy', 'absent'].includes(pf.verdict)
    && typeof pf.confidence === 'string' && pf.confidence.length > 0);
  check('S7-word-preflight', 'Word 引擎独立在位预检（#224：区分 standalone_word / compat_proxy / absent，标注可信级别）',
    pfValid, JSON.stringify(pf ?? { error: q.stderr?.slice(0, 120) || 'no preflight result' }));

  const wpsWhole = parsed?.wps?.whole;
  const wordWhole = parsed?.word?.whole;
  const wpsOk = wholeReady && wpsWhole && wpsWhole.tables >= 1 && wpsWhole.textOk &&
    /标题\s*1|Heading\s*1/i.test(wpsWhole.titleStyle ?? '') && wpsWhole.bold !== 0;
  const wordOk = wholeReady && wordWhole && wordWhole.tables >= 1 && wordWhole.textOk &&
    /标题\s*1|Heading\s*1/i.test(wordWhole.titleStyle ?? '') && wordWhole.bold !== 0;
  check('S7-wps-paste', 'WPS(COM) 真粘贴结构保真（单实例编排：表格/标题1样式/粗体/具名文本）',
    wpsOk === true,
    wholeReady ? JSON.stringify(wpsWhole ?? { error: q.stderr?.slice(0, 120) || 'no result' }) : 'rich clipboard not ready');
  check('S7-word-paste', 'Word(COM) 真粘贴结构保真（单实例编排：表格/标题1样式/粗体/具名文本）',
    wordOk === true,
    wholeReady ? JSON.stringify(wordWhole ?? { error: q.stderr?.slice(0, 120) || 'no result' }) : 'rich clipboard not ready');

  const wpsPartial = parsed?.wps?.partial;
  const wordPartial = parsed?.word?.partial;
  const wpsOkP = partialReady && wpsPartial && wpsPartial.textOk === true && wpsPartial.bold !== 0;
  const wordOkP = partialReady && wordPartial && wordPartial.textOk === true && wordPartial.bold !== 0;
  check('S7p-wps-paste', 'WPS(COM) 选段真粘贴只含该段（单实例编排：零表格/含诉讼请求/125,000/不含整篇）',
    wpsOkP === true,
    partialReady ? JSON.stringify(wpsPartial ?? { error: q.stderr?.slice(0, 120) || 'no result' }) : 'rich clipboard not ready');
  check('S7p-word-paste', 'Word(COM) 选段真粘贴只含该段（单实例编排：零表格/含诉讼请求/125,000/不含整篇）',
    wordOkP === true,
    partialReady ? JSON.stringify(wordPartial ?? { error: q.stderr?.slice(0, 120) || 'no result' }) : 'rich clipboard not ready');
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
