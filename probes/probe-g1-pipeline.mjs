#!/usr/bin/env node
/**
 * probe-g1-pipeline — G1 文档流水线五步全链回归守卫（ROADMAP 条目级 DoD）。
 *
 * DoD（docs/internal/ROADMAP.md G1 行）：`ocr_agent.py pipeline` 五步全通过（含保存步）。
 * 源缺陷（BH-14 / FIX-14）：resources/document/pipeline.py 缺 `import json` →
 * Step 5/5 保存步 `json.dumps`（pipeline.py:152/:188 两处）NameError 硬断。
 * 静态守卫另见 probes/probe-bug-bh14.mjs（app-dir + baseline 双份对表）；
 * 本探针补**运行时全链**证据：node 驱动 python 跑 CLI 五步、断言逐步通过。
 *
 * 驱动对象（FIX-14 修的两处资源树，运行时双份核验）：
 *   - packaging/out/app-dir/resources         组装成品树（electron-builder 打包源）
 *   - packaging/out/baseline-app-dir/resources 组装源头快照（robocopy-step 基线）
 * 外部基底参照目录（原 ../juscite-kun-组员跑路前作品/build/app-dir，已归档 _archive-legacy/）只读，不驱动；实读=主仓 packaging/out 自副本。
 *
 * 合成材料：虚构买卖合同 txt（direct_read 路径：intake 判 txt → 直读 →
 * LDIR → 语义 → 保存），纯 stdlib 可跑，不依赖 OCR 引擎二进制。
 *
 * 断言（每树 4 checks，全绿 = 五步通过）：
 *   1) g1-<tag>-steps    五个 Step banner 依序出现 + 「✅ 完成」收尾；
 *   2) g1-<tag>-save     保存步四产物齐全（.md/.ldir.json/.semantic.json/
 *                        _ocr_report.json），JSON 均可解析且字段对表
 *                        （report: detected_type=txt / engine=direct_read）；
 *   3) g1-<tag>-fidelity raw/ 副本与 working/*.md 均与源文逐字节全等；
 *   4) g1-<tag>-cli      CLI 终局干净；若非 0 退出，则必须是**五步已全部
 *                        完成之后**的已知尾巴（ocr_agent.py:308 终帧 print
 *                        对 IntakeDecision dataclass json.dumps → TypeError，
 *                        新缺陷候选已上报队列，不属 G1 五步范围）——其余任何
 *                        崩溃形态即红。
 *
 * NOTE（口径，不判红）：
 *   - E-3 产物哈希基线重建随业主裁定联动，本探针不校验哈希（同 probe-bug-bh14）。
 *   - direct_read 路径 LDIR pages=[]（from_ocr 只从 ocr.blocks/pages 建页，
 *     direct_read 两者皆空）→ 语义层对 txt 输入拿到空文本（chunks/entities=0），
 *     文本仅保真于 .md 产物——既有 v0.1 形态观察，不在 G1 五步断言内。
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TREES = [
  { tag: 'appdir', label: 'app-dir（组装成品树）', res: join(ROOT, 'packaging', 'out', 'app-dir', 'resources') },
  { tag: 'baseline', label: 'baseline-app-dir（组装源头快照）', res: join(ROOT, 'packaging', 'out', 'baseline-app-dir', 'resources') },
];

const SRC_NAME = 'synth-contract.txt';
const SRC_TEXT = [
  '合成测试材料（虚构，非真实案件）：买卖合同',
  '',
  '甲方：示例合成贸易有限公司',
  '乙方：张三（虚构人物）',
  '',
  '第一条 标的',
  '乙方向甲方购买合成测试用办公设备一批。',
  '',
  '第二条 合同金额',
  '合同金额为人民币 120,000 元（大写：壹拾贰万元整）。',
  '',
  '第三条 履行期限',
  '履行期限为 30 日，自 2026 年 1 月 10 日起算。',
  '',
  '第四条 违约责任',
  '违约金按合同金额的 5% 计算。',
  '',
  '第五条 管辖',
  '因本合同发生争议，由北京市人民法院管辖（虚构条款）。',
  '',
  '签署日期：2026 年 1 月 5 日',
  '',
].join('\n');

const STEP_BANNERS = [
  '[Pipeline] Step 1/4: Intake 路由',
  '[Pipeline] Step 2/4: 文档解析',
  '[Pipeline] Step 3/5: 生成 LDIR',
  '[Pipeline] Step 4/5: 法律语义解析',
  '[Pipeline] Step 5/5: 保存到 Working',
];
const DONE_BANNER = '[Pipeline] ✅ 完成';
const KNOWN_TAIL_ERROR = 'IntakeDecision is not JSON serializable';
// 已知尾巴锚定 = ocr_agent.py 文件名 + 序列化错误文本（行号无关：票 #2 替换 fitz 段后
// 终帧 print 由 308 行漂移至 311 行；缺陷本体=该文件终帧 json.dumps 序列化崩，票 #5 A5 在案）。
const KNOWN_TAIL_FILE = 'ocr_agent.py';

// --- python 解析（python → py 兜底；均不可用 = 取证不可行，exit 1） ---
function resolvePython() {
  for (const cand of ['python', 'py']) {
    const r = spawnSync(cand, ['-c', 'print(1)'], { encoding: 'utf8', windowsHide: true });
    if (r.status === 0) return cand;
  }
  return null;
}

function runPipeline(python, resources, scratch) {
  const srcPath = join(scratch, SRC_NAME);
  writeFileSync(srcPath, SRC_TEXT, 'utf8');
  return new Promise((resolve) => {
    const child = spawn(python, [join(resources, 'ocr_agent.py'), 'pipeline', srcPath], {
      env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d.toString('utf8'); });
    child.stderr.on('data', (d) => { stderr += d.toString('utf8'); });
    const timer = setTimeout(() => child.kill(), 90_000);
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
    child.on('error', (err) => { clearTimeout(timer); resolve({ code: null, stdout, stderr: String(err) }); });
  });
}

const checks = [];
function check(name, desc, ok, detail) {
  checks.push({ name, desc, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} [${name}] ${desc}${detail ? ` — ${detail}` : ''}`);
}

const python = resolvePython();
if (!python) {
  console.error('PROBE FAIL [G1]: 本机无 python 解释器（python/py 均不可用）——探针无法取证（CI 环境需装 python 或跳过本探针并注明）');
  process.exit(1);
}
console.log(`python interpreter: ${python}`);

let hadFail = false;
for (const tree of TREES) {
  const ocrAgent = join(tree.res, 'ocr_agent.py');
  console.log(`\n=== tree: ${tree.label} ===`);
  if (!existsSync(ocrAgent)) {
    check(`g1-${tree.tag}-steps`, '资源树 ocr_agent.py 在位', false, ocrAgent);
    hadFail = true;
    continue;
  }
  const scratch = mkdtempSync(join(tmpdir(), 'juscite-g1-'));
  try {
    const r = await runPipeline(python, tree.res, scratch);
    const stepsDone = STEP_BANNERS.every((b, i, arr) => {
      const at = r.stdout.indexOf(b);
      return at >= 0 && (i === 0 || at > r.stdout.indexOf(arr[i - 1]));
    }) && r.stdout.includes(DONE_BANNER);

    // 1) 五步 banner 依序 + 完成
    check(`g1-${tree.tag}-steps`, '五步 banner 依序执行（intake→解析→LDIR→语义→保存）且 ✅ 完成',
      stepsDone,
      `banners=${STEP_BANNERS.filter((b) => r.stdout.includes(b)).length}/5 done=${r.stdout.includes(DONE_BANNER)}`);

    // 3) 保真：raw 副本字节全等；working/*.md 行尾归一化后全等（Python write_text
    //    文本模式在 Windows 把 \n 翻成 \r\n——行尾翻译非内容丢失，归一化比对）
    const rawCopy = join(scratch, 'raw', SRC_NAME);
    const mdPath = join(scratch, 'working', 'synth-contract.md');
    const norm = (s) => s.replace(/\r\n/g, '\n');
    const rawEq = existsSync(rawCopy) && readFileSync(rawCopy, 'utf8') === SRC_TEXT;
    const mdEq = existsSync(mdPath) && norm(readFileSync(mdPath, 'utf8')) === SRC_TEXT;
    check(`g1-${tree.tag}-fidelity`, 'raw/ 副本逐字节全等，working/*.md 行尾归一化后与源文全等（direct_read 不丢内容）',
      rawEq && mdEq, `raw=${rawEq} md=${mdEq}`);

    // 2) 保存步四产物 + JSON 字段对表
    const artifacts = {
      ldir: join(scratch, 'working', 'synth-contract.ldir.json'),
      semantic: join(scratch, 'working', 'synth-contract.semantic.json'),
      report: join(scratch, 'working', 'synth-contract_ocr_report.json'),
    };
    let saveOk = true;
    const notes = [];
    for (const p of Object.values(artifacts)) {
      if (!existsSync(p)) { saveOk = false; notes.push(`缺失 ${p.split(/[\\/]/).pop()}`); }
    }
    if (saveOk) {
      try {
        const ldir = JSON.parse(readFileSync(artifacts.ldir, 'utf8'));
        const sem = JSON.parse(readFileSync(artifacts.semantic, 'utf8'));
        const rep = JSON.parse(readFileSync(artifacts.report, 'utf8'));
        const fieldOk = ldir.doc_id === 'standalone_doc_synth-contract'
          && ldir.parser?.engine === 'direct_read'
          && sem.doc_id === 'standalone_doc_synth-contract'
          && rep.intake_decision?.detected_type === 'txt'
          && rep.ocr_result?.engine === 'direct_read'
          && rep.ocr_result?.confidence === 1.0;
        if (!fieldOk) { saveOk = false; notes.push('字段对表不符'); }
        notes.push(`doc_type=${sem.doc_type || 'other'} chunks=${sem.semantic?.chunks_count ?? '?'} entities=${sem.semantic?.entities_count ?? '?'}`);
      } catch (e) {
        saveOk = false;
        notes.push(`JSON 解析失败: ${String(e).slice(0, 80)}`);
      }
    }
    check(`g1-${tree.tag}-save`, '保存步四产物齐全，JSON 可解析且字段对表（doc_id/detected_type/engine）',
      saveOk, notes.join('; ') || 'md/ldir/semantic/report 全在位');

    // 4) CLI 终局分类：干净退出，或仅"五步已完成后"的已知终帧序列化尾巴
    const knownTail = r.code !== 0 && stepsDone && r.stderr.includes(KNOWN_TAIL_ERROR)
      && r.stderr.includes(KNOWN_TAIL_FILE);
    check(`g1-${tree.tag}-cli`, 'CLI 终局干净；非 0 退出时仅限五步完成后的已知终帧尾巴（ocr_agent.py:308 IntakeDecision 序列化）',
      r.code === 0 || knownTail,
      r.code === 0 ? 'exit 0' : (knownTail
        ? `exit ${r.code} = 已知尾巴（新缺陷候选，队列在案）：五步已全部完成后终帧 print 崩溃`
        : `exit ${r.code} 非 0 且非已知尾巴：${r.stderr.split('\n').filter(Boolean).slice(-1)[0]?.slice(0, 120)}`));
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

const failed = checks.filter((c) => !c.ok);
if (failed.length) {
  console.error(`\nREGRESS [G1]: ${failed.length}/${checks.length} checks 失败——五步全链未通过`);
  process.exit(1);
}
console.log(`\nREGRESS-GUARD PASS [G1]: 两资源树（app-dir + baseline-app-dir）ocr_agent.py pipeline 五步全链通过（含保存步），${checks.length} checks 全绿`);
console.log('NOTE [G1]: E-3 产物哈希基线重建随业主裁定联动，本探针不校验哈希');
console.log('NOTE [G1]: CLI 终帧 print（ocr_agent.py:308）对 IntakeDecision dataclass 序列化崩溃为新缺陷候选（五步之外，另行上报）；壳侧实际走 `auto` 子命令不受累');
process.exit(0);
