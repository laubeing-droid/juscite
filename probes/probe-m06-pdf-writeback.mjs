#!/usr/bin/env node
/**
 * probe-m06-pdf-writeback — 票 #2（批1-02）「写回 PDF 文本抽读」探针档（中文字形对账）。
 *
 * 背景：PyMuPDF（AGPL）除净后，脱敏链 PDF 写回兜底由
 * desensitize_engine._write_pdf_fallback 的 fitz/china-s 改为
 * reportlab（Canvas + 内置 office-fonts/NotoSerifSC-Regular.ttf），
 * 读侧全文改 pypdfium2。本探针固化该链的合成材料回归门：
 *
 *   1. 写回：合成中文脱敏文书（40 行长句，触发 32 字分块与多页分页）→
 *      _write_pdf_fallback 产出 PDF；
 *   2. 抽读：pypdfium2 逐页 get_text_range 全文抽读；
 *   3. 对账：去空白后全文逐字符相等（零丢字/零字形映射缺失）+ 逐字符
 *      Counter 差集为空；页数 ≥2（分页逻辑在位）；末页有内容；
 *   4. 视觉底座：每页 render→PNG 非空白（>10KB，字形实际落盘）。
 *
 * 运行：node probes/probe-m06-pdf-writeback.mjs
 *       （零网络零模型额度；全部合成材料；office-runtime CPython 只执行不改动）
 * 全绿 exit 0；破线 exit 1。
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const REPO = join(HERE, '..');
const OFFICE_PY = join(REPO, 'packaging', 'out', 'app-dir', 'resources', 'office-runtime', 'python', 'python.exe');
const WEB = join(REPO, 'packaging', 'assets-src', 'vendor', 'data-compliance-review-codex', 'data-compliance-web');

const results = [];
function check(id, desc, ok, detail) {
  results.push({ id, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} [${id}] ${desc}${detail !== undefined ? ` :: ${detail}` : ''}`);
  return ok;
}

if (!existsSync(OFFICE_PY)) {
  console.error('FAIL: bundled office-runtime python not found: ' + OFFICE_PY);
  process.exit(1);
}
if (!existsSync(join(WEB, 'desensitize_engine.py'))) {
  console.error('FAIL: desensitize_engine.py not found under assets-src vendor tree');
  process.exit(1);
}

const pyScript = String.raw`
import io, json, os, sys
from collections import Counter

WEB = sys.argv[1]
OUT_DIR = sys.argv[2]
sys.path.insert(0, WEB)

import desensitize_engine as de

lines = ["脱敏文书 PDF 写回冒烟"]
for i in range(1, 41):
    lines.append(
        f"第{i}行：原告张三与被告李四民间借贷纠纷一案，合同金额人民币壹拾贰万叁仟肆佰伍拾陆元整，"
        f"约定利率为年利率百分之十五点四，身份证号已替换为 SUBJECT-A，电话已替换为 SUBJECT-B，"
        f"审理法院为某市某区人民法院 ABC-2026-{i:03d}。"
    )
md = "\n".join(lines)

out_pdf = os.path.join(OUT_DIR, "writeback_cn.pdf")
de._write_pdf_fallback(md, out_pdf)
size = os.path.getsize(out_pdf)

import pypdfium2 as pdfium

doc = pdfium.PdfDocument(out_pdf)
page_count = len(doc)
read_back = [page.get_textpage().get_text_range() for page in doc]
png_sizes = []
for idx, page in enumerate(doc):
    png_path = os.path.join(OUT_DIR, f"wb_page_{idx}.png")
    page.render(scale=1.0).to_pil().save(png_path)
    png_sizes.append(os.path.getsize(png_path))
doc.close()

full = "\n".join(read_back)
norm_src = "".join(md.split())
norm_back = "".join(full.split())
src_counter = Counter(norm_src)
back_counter = Counter(norm_back)
diff = {k: [src_counter[k], back_counter.get(k, 0)]
        for k in set(src_counter) | set(back_counter)
        if src_counter[k] != back_counter.get(k, 0)}

print("RESULT_JSON:" + json.dumps({
    "pdf_size": size,
    "page_count": page_count,
    "src_chars": len(norm_src),
    "back_chars": len(norm_back),
    "text_match": norm_src == norm_back,
    "counter_diff": diff,
    "png_sizes": png_sizes,
}, ensure_ascii=False))
`;

const work = mkdtempSync(join(tmpdir(), 'm06-writeback-'));
let payload = null;
try {
  const run = spawnSync(OFFICE_PY, ['-I', '-c', pyScript, WEB, work], {
    encoding: 'utf8',
    timeout: 180_000,
    windowsHide: true,
  });
  const stdout = (run.stdout || '').toString();
  const line = stdout.split(/\r?\n/).find((l) => l.startsWith('RESULT_JSON:'));
  if (!check('run', 'office-runtime python 执行写回+抽读链（exit 0）', run.status === 0 && Boolean(line),
    run.status === 0 ? '' : `exit=${run.status} stderr=${(run.stderr || '').toString().slice(0, 400)}`)) {
    process.exit(1);
  }
  payload = JSON.parse(line.slice('RESULT_JSON:'.length));
} finally {
  rmSync(work, { recursive: true, force: true });
}

check('write', '写回 PDF 产出（>10KB）', payload.pdf_size > 10_000, `${payload.pdf_size}B`);
check('pages', '分页逻辑在位（页数 ≥2）', payload.page_count >= 2, `${payload.page_count} 页`);
check('chars', `抽读字符数一致（src=${payload.src_chars}）`, payload.src_chars === payload.back_chars && payload.src_chars > 4000, `back=${payload.back_chars}`);
check('glyph', '中文字形对账：全文逐字符相等', payload.text_match === true, '');
check('glyph-set', '字形映射差集为空（无丢字/无占位）', Object.keys(payload.counter_diff).length === 0,
  Object.keys(payload.counter_diff).length ? JSON.stringify(payload.counter_diff).slice(0, 200) : '');
check('visual', `各页渲染 PNG 非空白（${payload.png_sizes.length} 页，最小 >10KB）`,
  payload.png_sizes.length === payload.page_count && Math.min(...payload.png_sizes) > 10_000,
  `min=${Math.min(...payload.png_sizes)}B`);

const failed = results.filter((r) => !r.ok);
console.log(failed.length === 0
  ? `\nprobe-m06-pdf-writeback: ALL PASS (${results.length} checks)`
  : `\nprobe-m06-pdf-writeback: ${failed.length} FAILED of ${results.length}`);
process.exit(failed.length ? 1 : 0);
