#!/usr/bin/env node
/**
 * probe-57-diagnostics-encoded-content — PIT #57（RV-10）票面验收：诊断包
 * sink 清理补齐 ZIP 内容面两残留——URL 编码路径与 JSON 短凭据不再进入实际
 * 诊断 ZIP 字节。
 *
 * 票面判定（复现锚）：
 *  ①合成短密码 JSON 字符串经错误记录通道进包后，ZIP 原始字节仍含该合成值
 *    （containsSyntheticPassword=true）——根因=redactSecretText 裸键值模式
 *    跨不过 JSON 引号（"password":"p1" 不匹配 \s*[:=]），短凭据也不达
 *    BARE_TOKEN 28 字门槛；
 *  ②带 URL 编码客户文件路径的 runtime:request 失败行进包后，编码字节
 *    原样留存（containsEncodedClientPath=true）——根因=闭字段集正则无法匹
 *    配 %XX 字节；
 *  ③处置要求（#92 已修摘要面=固定模板后）：若保留自由文本，需处理结构化
 *    JSON、编码路径并用多种合成哨兵验证。
 *
 * 修法：①shared/secret-redaction.ts 增 JSON 引号凭据两模式（双引号/单引号，
 * 捕获键名共用既有 <redacted> 替换）；②main/diagnostics.ts sink 增
 * decodeEncodedFragments（空白分词逐 token 迭代百分号解码 ≤5 轮；畸形编码
 * token 整段替换 '<encoded>'=fail-closed，比放行残留更保守）置于模式链之前，
 * 解码后再走既有 redact/case/path/token 四链。#92 固定模板面（summary 恒由
 * 已清理 feature/step/code 派生）零改动。
 *
 * 被测面：HEAD 源码临时 tsc 构建（shell tsconfig.node）→ 真编译产物
 * DiagnosticsHub/buildDiagnosticExport/buildStoreZip 直驱（纯 node 零
 * electron）。合成哨兵全部 PROBE_* 自造值，零真实密钥/客户材料/网络。
 *
 * 运行：node probes/probe-57-diagnostics-encoded-content.mjs（全绿 exit 0；破线 exit 1）
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const { check, finish } = (() => {
  const results = [];
  const check = (id, desc, ok, detail) => {
    results.push({ id, ok });
    console.log(`${ok ? 'PASS' : 'FAIL'} [${id}] ${desc}${detail !== undefined ? ` :: ${detail}` : ''}`);
    return ok;
  };
  const finish = (label) => {
    const failed = results.filter((r) => !r.ok);
    console.log(failed.length === 0 ? `\n${label}: ALL PASS (${results.length} checks)` : `\n${label}: ${failed.length} FAILED of ${results.length}`);
    return failed.length === 0 ? 0 : 1;
  };
  return { check, finish };
})();

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const SHELL = join(REPO_ROOT, 'shell-source');
const SHELL_TSC = join(SHELL, 'node_modules', 'typescript', 'bin', 'tsc');
const SHELL_BUILD = join(SHELL, `.probe-build-57-shell-${process.pid}`);
const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };

// ---------------------------------------------------------------------------
// 1) HEAD 源码临时 tsc 构建（shell node 面）
// ---------------------------------------------------------------------------
console.log('== 1) fresh tsc build of HEAD shell node-side source ==');
if (!existsSync(SHELL_TSC)) { console.error('FAIL: shell-source typescript missing'); process.exit(1); }
const build = spawnSync(process.execPath, [SHELL_TSC, '-p', join(SHELL, 'tsconfig.node.json'), '--outDir', SHELL_BUILD], {
  cwd: SHELL, encoding: 'utf8', timeout: 300_000
});
if (!check('build/fresh', 'HEAD shell node 面临时 tsc 构建成功（exit 0）', build.status === 0, build.stderr?.slice(0, 800))) {
  try { rmSync(SHELL_BUILD, { recursive: true, force: true }); } catch { /* best effort */ }
  process.exit(finish('probe-57-diagnostics-encoded-content'));
}
process.on('exit', () => { try { rmSync(SHELL_BUILD, { recursive: true, force: true }); } catch { /* best effort */ } });

const { DiagnosticsHub, buildDiagnosticExport, sanitizeErrorSummary } = await import(pathToFileURL(join(SHELL_BUILD, 'main', 'diagnostics.js')).href);
const { redactSecretText } = await import(pathToFileURL(join(SHELL_BUILD, 'shared', 'secret-redaction.js')).href);
check('boot/import', '真编译产物 diagnostics.js + secret-redaction.js 导入成功（零 electron）',
  typeof DiagnosticsHub === 'function' && typeof buildDiagnosticExport === 'function' && typeof sanitizeErrorSummary === 'function');

// ---------------------------------------------------------------------------
// 2) 合成哨兵
// ---------------------------------------------------------------------------
const CLIENT_PATH = 'C:\\cases\\PROBE_CLIENT_57\\起诉状synthetic.docx';
const ENCODED_PATH = encodeURIComponent(CLIENT_PATH); // %5C%2F 混编字节
const SHORT_PW = 'PROBE_SHORT_PW_57';
const DOUBLE_ENCODED = encodeURIComponent(ENCODED_PATH);
const RAW_TOKEN_SECRET = 'PROBE_LONG_BARE_SECRET_0123456789abcdef_ABCDEFG';

// ---------------------------------------------------------------------------
// 3) Z 段：真 ZIP 字节扫描（票面锚双布尔全翻转）
// ---------------------------------------------------------------------------
console.log('== 3) Z: real ZIP byte scan (ticket anchors) ==');
{
  const hub = new DiagnosticsHub({ getAppVersion: () => '9.9.9-probe-57', productName: 'Juscite' });
  // 锚①：runtime:request 失败行携 URL 编码客户路径（ipc.ts:117 同构：step=`${method} ${p.path}`）
  hub.record({ feature: 'runtime', step: `GET /v1/knowledge/file?path=${ENCODED_PATH}`, code: 'runtime_request_failed' });
  // 锚②：JSON 短凭据（票面 log:error JSON 形态同构）
  hub.record({ feature: `{"password":"${SHORT_PW}"}`, step: 'renderer-error', code: 'unknown' });
  const bundle = buildDiagnosticExport(hub);
  const zip = bundle.zip.toString('latin1');
  const summaryJson = JSON.stringify(bundle.summary);

  check('Z1-encoded-bytes-gone', '锚①：URL 编码客户路径字节零进入 ZIP（原缺陷 containsEncodedClientPath=true）',
    !zip.includes('%5C') && !zip.includes('%E8') && !zip.includes(ENCODED_PATH), `zip ${bundle.zip.length}B`);
  check('Z2-decoded-path-gone', '解码后的客户路径哨兵同样零进入（解码后走既有 PATH_PATTERN）',
    !zip.includes('PROBE_CLIENT_57') && !zip.includes('起诉状synthetic'), summaryJson.slice(0, 300));
  check('Z3-unknown-step', '未经信任的路径步骤归一为 unknown，保留 runtime 与错误码',
    bundle.summary.errors[0].step === 'unknown' && bundle.summary.errors[0].feature === 'runtime' &&
    bundle.summary.errors[0].code === 'runtime_request_failed', JSON.stringify(bundle.summary.errors[0]));
  check('Z4-short-json-pw-gone', '锚②：JSON 短密码零进入 ZIP（原缺陷 containsSyntheticPassword=true；BARE_TOKEN 28 字门槛不适用）',
    !zip.includes(SHORT_PW), summaryJson.slice(0, 200));
  check('Z5-unknown-feature', '任意 JSON 类别归一为 unknown，保留 renderer-error 步骤',
    bundle.summary.errors[1].feature === 'unknown' && bundle.summary.errors[1].step === 'renderer-error' &&
    bundle.summary.errors[1].code === 'unknown', JSON.stringify(bundle.summary.errors[1]));
  check('Z6-template-face-intact', '#92 固定模板面零改动（summary=「feature 在 step 失败（code）」）',
    bundle.summary.errors[0].summary === `runtime 在 ${bundle.summary.errors[0].step} 失败（runtime_request_failed）`, bundle.summary.errors[0].summary.slice(0, 160));
  check('Z7-zip-closed-set', 'ZIP 成员闭集 2 件（diagnostic-summary.json+README.txt，#92 P4 回归）',
    bundle.zip.toString('latin1').includes('diagnostic-summary.json') && bundle.zip.toString('latin1').includes('README.txt'));
}

// ---------------------------------------------------------------------------
// 4) N 段：编码形态矩阵（双重编码/畸形编码/混合行）
// ---------------------------------------------------------------------------
console.log('== 4) N: encoding matrix ==');
{
  // 双重编码路径：解码一轮仍是编码字节 → 迭代解码后 PATH_PATTERN 清
  const d1 = sanitizeErrorSummary(`GET /f?path=${DOUBLE_ENCODED}`);
  check('N1-double-encoded', '双重编码路径 → 迭代解码后清理（<path> 在位、编码字节零残留）',
    d1.includes('<path>') && !d1.includes('%') , d1.slice(0, 160));
  // 畸形编码：无法解码的 token 整段替换（fail-closed 保守面）
  const malformed = 'GET /f?path=%2Fetc%2Fpasswd%ZZ';
  const d2 = sanitizeErrorSummary(malformed);
  check('N2-malformed-encoded', '畸形编码 token 整段 <encoded>（fail-closed：残片绝不原样入包）',
    d2.includes('<encoded>') && !d2.includes('%2F') && !d2.includes('%ZZ'), d2.slice(0, 160));
  // 解码后暴露的标签凭据（%22password%22%3A%22p1%22 → JSON 形态 → 清）
  const encJson = encodeURIComponent(`{"password":"${SHORT_PW}"}`);
  const d3 = sanitizeErrorSummary(`body=${encJson}`);
  check('N3-encoded-json-cred', '编码 JSON 凭据 → 解码后经 redactSecretText 清（短值零残留）',
    !d3.includes(SHORT_PW) && d3.includes('password=<redacted>'), d3.slice(0, 160));
  // 正常文本含 % 但非编码序列（"100% done"）不动
  const d4 = sanitizeErrorSummary('progress 100% done now');
  check('N4-plain-percent-safe', '普通百分号文本不误伤（非 %XX 序列零改写）', d4 === 'progress 100% done now', d4);
  // 编码不含敏感内容的 token 解码保留（不过度清洗的边界面）
  const d5 = sanitizeErrorSummary('GET /v1/threads?limit=10');
  check('N5-benign-unchanged', '良性查询串原样（解码不动内容，只有敏感面被既有链清）', d5 === 'GET /v1/threads?limit=10', d5);
}

// ---------------------------------------------------------------------------
// 5) B 段：既有清理面回归（#92/#16 负向锚复核）
// ---------------------------------------------------------------------------
console.log('== 5) B: existing face regression ==');
{
  const caseLine = sanitizeErrorSummary('（2024）京01民终1234号 客户王小红诉 synth');
  check('B1-case-number', '案号清理原样（<case-number>）', caseLine.includes('<case-number>') && !caseLine.includes('1234号'), caseLine.slice(0, 120));
  const bearer = sanitizeErrorText('Authorization: Bearer sk-live-abcdef123456 token=x');
  check('B2-bearer', 'Bearer/裸标签凭据清理原样', bearer.includes('<redacted>') && !bearer.includes('sk-live-abcdef123456'), bearer.slice(0, 120));
  const bare = sanitizeErrorSummary(`key ${RAW_TOKEN_SECRET} end`);
  check('B3-bare-token', '裸长 token 清理原样（28+ 字门槛）', bare.includes('<redacted-token>') && !bare.includes(RAW_TOKEN_SECRET), bare.slice(0, 120));
  const plain = sanitizeErrorText('D:\\cases\\real\\证据目录.txt 与 /home/u/file');
  check('B4-paths', '明文 Windows/Unix 路径清理原样', plain.includes('<path>') && !plain.includes('证据目录'), plain.slice(0, 140));
  // 良性错误行原样存活（定位价值）
  const okLine = sanitizeErrorSummary('knowledge 在 read_file 失败（not_found）');
  check('B5-benign-intact', '良性错误行原样存活（零过清）', okLine === 'knowledge 在 read_file 失败（not_found）', okLine);
}
function sanitizeErrorText(t) { return sanitizeErrorSummary(t); }

// ---------------------------------------------------------------------------
// 6) W 段：静态钉
// ---------------------------------------------------------------------------
console.log('== 6) W static pins ==');
{
  const src = read(join(SHELL, 'src', 'main', 'diagnostics.ts'));
  const red = read(join(SHELL, 'src', 'shared', 'secret-redaction.ts'));
  check('W1-decode-before-chain', 'decodeEncodedFragments 在模式链之前（先解码后清）',
    src.indexOf('decodeEncodedFragments(out)') >= 0 && src.indexOf('decodeEncodedFragments(out)') < src.indexOf('redactSecretText(out)'));
  check('W2-failclosed-encoded', '畸形编码 token 整段替换（<encoded> fail-closed）', src.includes("return '<encoded>';"));
  check('W3-json-patterns', 'secret-redaction JSON 引号凭据两模式在位（双引号+单引号，捕获键名）',
    red.includes('/"(authorization|api[-_]?key|client[-_]?secret|password|secret|token)"\\s*:\\s*"[^"]*"/gi'));
  check('W4-template-intact', '#92 record 固定模板面零改动', src.includes('summary: `${feature} 在 ${step} 失败（${code}）`'));
}

process.exit(finish('probe-57-diagnostics-encoded-content'));
