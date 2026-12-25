#!/usr/bin/env node
/**
 * probe-b3-tools-compliance - B3-4 合规与上下文三工具固化守卫（2026-11-15）。
 *
 * 依据：.tmp-bughunt/audit/named-caliber-1.md §B1 逐工具形状表
 *       data_compliance / fact_verification_finalize / compress_context 三行 +
 *       §B1③ 全量目标深度；.tmp-bughunt/audit/named-caliber-2.md §5-I1
 *       9 端点验收底册；docs/internal/improvement-log.md「B3 方案先行」七条翻译方案。
 *
 * 守卫面：
 *   A. /data-compliance/* 9 端点全真实现（不变量：无 501/stub）：
 *      environment 200/503 形状、POST tasks JSON 201、multipart 双协议、
 *      GET tasks snake_case、GET tasks/:id 结果体、DELETE、4 段 progress SSE、
 *      5 段 files 下载（content-type + 中文 attachment）、4 段 input 流。
 *   B. data_compliance 工具执行器（MCP 同源函数）：review 提交→轮询→终态输出、
 *      poll 形状、非法 action / 缺失文件 isError、downloadable_file_keys 逐字。
 *   C. fact_verification_finalize：合法账本 → verificationPassed/claimCount/
 *      sourceCount/sourceUrls；缺证据/坏 URL/非对象 claim/unresolved 非字符串
 *      全部 isError（verificationPassed:false + error）。
 *   D. compress_context：真压缩落库（compaction item）+ compaction_started/
 *      completed 事件 + replaced_tokens/成本节省字段；mode→keep_recent 4/2/1、
 *      显式 keep_recent 优先、短上下文 noop；kernel_folded 如实 false（stub）。
 *   E. 三名进具名白名单 + policy 面（data_compliance=on-request→审批门；
 *      fact/compress=auto→asking 策略下 whitelist-fallback，untrusted 仍过门）；
 *      MCP tools/list 三工具在册且 inputSchema 对齐技术储备原型；GUI 上下文解析器覆盖。
 *
 * 探针自带假 compliance worker（python：读 payload → 写 task_state/结果文件），
 * 全程零外网零模型配额。端口占用等 3 秒重试一次。
 *
 * Usage: node probes/probe-b3-tools-compliance.mjs
 */
//
// #165 S6 刷新判定（2026-11-30）：本探针 = 合成旧协议夹具 / 旧委托断链既存红（S2 a68c8ab9
// 删档，断链为 HEAD 既存红，非本步引入；跑红 = 预期历史形态，非产品缺陷）。等价回归面 =
// probe-s2-pi-delegate / probe-s3-serialized-tools / probe-s4-queue-legacy /
// probe-b2-a4-threadops / probe-approvals 已承接（方案 §6.1 行6「保留夹具+等效回归断言」）；
// 档位改一次性 = 手动取证档，不入现役门禁集。本批 27 件判定经实跑逐件定性（红点全为
// ERR_MODULE_NOT_FOUND 旧委托 import / 旧 banner / kernel_folded 旧协议断言，零产品缺陷）。
// @cat:一次性

import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { makeChecks, sleep, spawnRt, waitReady, req, collectSse, cleanupRt, REPO_ROOT } from './rig.mjs';

const { check, finish } = makeChecks();
const imp = (rel) => import(pathToFileURL(join(REPO_ROOT, 'runtime', 'dist', rel)).href);

const FAKE_WORKER = String.raw`
import argparse, json, pathlib, sys
parser = argparse.ArgumentParser()
parser.add_argument('mode')
parser.add_argument('--payload', required=True)
parser.add_argument('--output', required=True)
args = parser.parse_args()
payload = json.loads(pathlib.Path(args.payload).read_text(encoding='utf-8'))
out = pathlib.Path(args.output)
task_id = payload['task_id']
td = out
td.mkdir(parents=True, exist_ok=True)

def write(name, content):
    (td / name).write_text(content, encoding='utf-8')

if args.mode == 'desensitize':
    write('desensitized.txt', '脱敏后文本：张** 身份证 110101********1234')
    write('desens_report.json', json.dumps({'task_id': task_id, 'subjects': 1, 'replacement_count': 2}, ensure_ascii=False))
    write('subject_mapping.md', '# 主体映射\n- 张三 -> 张**\n')
    result = {
        'desensitized_output': str(td / 'desensitized.txt'),
        'desensitization_report': str(td / 'desens_report.json'),
        'desensitization_report_md': str(td / 'desens_report.json'),
        'subject_mapping_md': str(td / 'subject_mapping.md'),
        'subject_mapping_json': str(td / 'desens_report.json'),
    }
    total = 4
    message = '脱敏完成'
else:
    write('report.json', json.dumps({'task_id': task_id, 'findings': [{'id': 'F1', 'severity': 'high', 'title': '合成风险项'}]}, ensure_ascii=False))
    write('report.md', '# 合规审查报告\n\n合成风险项 F1。\n')
    write('remediation.json', json.dumps({'items': []}, ensure_ascii=False))
    write('evidence.json', json.dumps({'items': [{'source': 'synthetic'}]}, ensure_ascii=False))
    result = {
        'report': str(td / 'report.json'),
        'report_md': str(td / 'report.md'),
        'remediation': str(td / 'remediation.json'),
        'evidence': str(td / 'evidence.json'),
    }
    total = 11
    message = '审查完成'

state = {
    'id': task_id,
    'document_name': payload.get('document_name') or '未命名任务',
    'product_type': args.mode,
    'review_type': payload.get('review_type') or 'document',
    'input_type': payload.get('input_type'),
    'input_path': payload.get('input_path'),
    'original_filename': pathlib.Path(payload.get('input_path') or '').name,
    'output_dir': payload.get('output_dir'),
    'output_format': payload.get('output_format'),
    'redaction_mode': payload.get('redaction_mode') or 'standard',
    'status': 'completed',
    'created_at': '2026-11-15T00:00:00.000Z',
    'completed_at': '2026-11-15T00:00:01.000Z',
    'progress': {'step': total, 'total_steps': total, 'message': message, 'status': 'completed', 'percent': 100},
    'result': result,
}
(td / 'task_state.json').write_text(json.dumps(state, ensure_ascii=False, indent=2), encoding='utf-8')
`;

function findPython() {
  const candidates = [
    process.env.COMPLIANCEAI_PYTHON,
    'python',
    'python3',
    join(REPO_ROOT, 'packaging', 'out', 'app-dir', 'resources', 'office-runtime', 'python', 'python.exe'),
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      const out = spawnSync(candidate, ['--version'], { encoding: 'utf8', timeout: 8000, windowsHide: true });
      const text = `${out.stdout ?? ''} ${out.stderr ?? ''}`;
      const match = /Python\s+(\d+)\.(\d+)/.exec(text);
      if (out.status === 0 && match && Number(match[1]) === 3 && Number(match[2]) >= 11 && Number(match[2]) <= 12) {
        return candidate;
      }
    } catch {
      /* try next */
    }
  }
  return null;
}

async function spawnWithRetry(options) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const rt = spawnRt(options);
    const ready = await waitReady(rt);
    if (ready) return rt;
    if (/EADDRINUSE|listen failed/.test(rt.stderr) && attempt === 0) {
      cleanupRt(rt);
      await sleep(3000);
      continue;
    }
    cleanupRt(rt);
    throw new Error(`runtime did not become ready: ${rt.stderr.slice(-300)}`);
  }
  throw new Error('unreachable');
}

async function pollPublicTask(rt, taskId, timeoutMs = 20000) {
  const t0 = Date.now();
  let last = null;
  while (Date.now() - t0 < timeoutMs) {
    last = await req(rt, `/data-compliance/tasks/${taskId}`);
    if (last.status === 200 && (last.json?.status === 'completed' || last.json?.status === 'failed')) return last;
    await sleep(200);
  }
  return last;
}

function multipartBody(boundary, fields, file) {
  const chunks = [];
  for (const [name, value] of Object.entries(fields)) {
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`, 'utf8'));
  }
  chunks.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.name}"\r\nContent-Type: ${file.type}\r\n\r\n`,
      'utf8',
    ),
  );
  chunks.push(Buffer.from(file.content, 'utf8'));
  chunks.push(Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8'));
  return Buffer.concat(chunks);
}

async function rawGet(rt, path) {
  const res = await fetch(rt.base + path, {
    headers: { authorization: `Bearer ${rt.token}` },
    signal: AbortSignal.timeout(15000),
  });
  return { status: res.status, headers: res.headers, body: Buffer.from(await res.arrayBuffer()) };
}

async function collectProgress(rt, taskId, timeoutMs = 8000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${rt.base}/data-compliance/tasks/${taskId}/progress`, {
      headers: { authorization: `Bearer ${rt.token}` },
      signal: ctrl.signal,
    });
    const text = await res.text();
    const frames = text
      .split('\n\n')
      .map((block) => /^data: (.+)$/m.exec(block)?.[1])
      .filter(Boolean)
      .map((raw) => {
        try {
          return JSON.parse(raw);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
    return { status: res.status, contentType: res.headers.get('content-type'), frames, closed: true };
  } catch (err) {
    return { status: 0, contentType: null, frames: [], closed: false, error: String(err) };
  } finally {
    clearTimeout(timer);
  }
}

async function mcpToolsList(rt) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [join(REPO_ROOT, 'runtime', 'dist', 'tools', 'mcp-server.js')], {
      env: { ...process.env, JUSCITE_RUNTIME_URL: rt.base, JUSCITE_RUNTIME_TOKEN: rt.token },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let out = '';
    let settled = false;
    const done = (fn, value) => {
      if (settled) return;
      settled = true;
      try {
        child.kill('SIGKILL');
      } catch {
        /* gone */
      }
      fn(value);
    };
    const timer = setTimeout(() => done(reject, new Error('mcp tools/list timeout')), 8000);
    timer.unref?.();
    child.stdout.on('data', (data) => {
      out += String(data);
      for (const line of out.split('\n')) {
        if (!line.trim()) continue;
        try {
          const msg = JSON.parse(line);
          if (msg.id === 2) {
            if (msg.error) done(reject, new Error(JSON.stringify(msg.error)));
            else done(resolvePromise, msg.result.tools);
            return;
          }
        } catch {
          /* partial line */
        }
      }
    });
    child.stderr.on('data', () => {});
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } })}\n`);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    setTimeout(() => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })}\n`), 150);
  });
}

/** MCP stdio tools/call (same transport the kernel uses). */
async function mcpCall(base, token, name, args, timeoutMs = 60000) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [join(REPO_ROOT, 'runtime', 'dist', 'tools', 'mcp-server.js')], {
      env: { ...process.env, JUSCITE_RUNTIME_URL: base, JUSCITE_RUNTIME_TOKEN: token },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let out = '';
    let settled = false;
    const done = (fn, value) => {
      if (settled) return;
      settled = true;
      try {
        child.kill('SIGKILL');
      } catch {
        /* gone */
      }
      fn(value);
    };
    const timer = setTimeout(() => done(reject, new Error(`mcp tools/call timeout: ${name}`)), timeoutMs);
    timer.unref?.();
    child.stdout.on('data', (data) => {
      out += String(data);
      for (const line of out.split('\n')) {
        if (!line.trim()) continue;
        try {
          const msg = JSON.parse(line);
          if (msg.id === 2) {
            if (msg.error) return done(reject, new Error(JSON.stringify(msg.error)));
            const text = msg.result?.content?.[0]?.text ?? '';
            let parsed = null;
            try {
              parsed = JSON.parse(text);
            } catch {
              /* keep text */
            }
            done(resolvePromise, { isError: msg.result?.isError === true, parsed, raw: text });
            return;
          }
        } catch {
          /* partial line */
        }
      }
    });
    child.stderr.on('data', () => {});
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } })}\n`);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    setTimeout(
      () => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: args } })}\n`),
      150,
    );
  });
}

async function listenWithRetry(server, port, label) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await new Promise((resolvePromise, reject) => {
        const onError = (err) => {
          server.off('listening', onListening);
          reject(err);
        };
        const onListening = () => {
          server.off('error', onError);
          resolvePromise(undefined);
        };
        server.once('error', onError);
        server.once('listening', onListening);
        server.listen(port, '127.0.0.1');
      });
      return;
    } catch (err) {
      if (attempt === 0 && /EADDRINUSE/.test(String(err))) {
        await sleep(3000);
        continue;
      }
      throw new Error(`in-process face ${label} listen failed: ${String(err)}`);
    }
  }
}

const python = findPython();
if (!python) {
  console.error('FAIL: no Python 3.11/3.12 interpreter available for the synthetic compliance worker');
  process.exit(1);
}

const tmpRoot = mkdtempSync(join(tmpdir(), 'juscite-b3c-'));
const webRoot = join(tmpRoot, 'compliance-web');
mkdirSync(webRoot, { recursive: true });
writeFileSync(join(webRoot, 'compliance_worker.py'), FAKE_WORKER, 'utf8');

const rt = await spawnWithRetry({
  port: 18946,
  dataDir: join(tmpRoot, 'data'),
  extraEnv: {
    JUSCITE_COMPLIANCE_WEB_ROOT: webRoot,
    JUSCITE_BUNDLED_COMPLIANCE_RUNTIME: '1',
    COMPLIANCEAI_PYTHON: python,
    JUSCITE_MODEL: 'deepseek-v4-flash',
    OPENCODE_MODEL: 'deepseek-v4-flash',
    // 2026-11-20 根修（批3-01 复验轮）：A1 供应商标定钳（2026-11-17）落位后，
    // 缺省 baseURL=open.bigmodel.cn → zhipu 身份把 deepseek-v4-flash 钳回
    // glm-5.3-flash → compress_context 节省额按「无价目表」诚实 0 → D1 断言
    // （savings>0 前提=有价目表的模型）过期红。经 OPENCODE_PROVIDER_BASE_URL
    // 通道补 DeepSeek baseURL（JUSCITE_BASE_URL 的 legacy-drop 守卫会吃掉
    // 精确旧壳默认值 'https://api.deepseek.com'，此通道不过该守卫）→ 身份=
    // unknown（无钳表）→ servedModel 保持 deepseek-v4-flash（价目 flash 档），
    // 探针自身前提恢复；产品侧零改动（model-pricing 只编 DeepSeek 列价是
    // B3-1 钉定的翻译方案，非缺陷）。
    OPENCODE_PROVIDER_BASE_URL: 'https://api.deepseek.com',
  },
});
const rt503 = await spawnWithRetry({
  port: 18947,
  dataDir: join(tmpRoot, 'data-503'),
  extraEnv: { JUSCITE_COMPLIANCE_WEB_ROOT: join(tmpRoot, 'missing-web') },
});

try {
  // =========================================================================
  // A. /data-compliance/* nine endpoints
  // =========================================================================
  const envOk = await req(rt, '/data-compliance/environment');
  check(
    'A1',
    'environment 200 {ok:true,python}（COMPLIANCEAI_PYTHON 指向可用解释器）',
    envOk.status === 200 && envOk.json?.ok === true && typeof envOk.json?.python === 'string',
    envOk.text.slice(0, 160),
  );

  const env503 = await req(rt503, '/data-compliance/environment');
  check(
    'A2',
    'environment 503 {ok:false,error,fix,installing}（资源树缺失时 fail-closed，不崩溃）',
    env503.status === 503 &&
      env503.json?.ok === false &&
      typeof env503.json?.error === 'string' &&
      typeof env503.json?.fix === 'string' &&
      typeof env503.json?.installing === 'boolean',
    env503.text.slice(0, 200),
  );

  const createdReview = await req(rt, '/data-compliance/tasks', {
    method: 'POST',
    body: {
      mode: 'review',
      documentName: '合成合同审查',
      inputText: '这是一段用于合规审查的合成文本，包含付款条款与违约责任条款。',
      reviewType: 'document',
    },
  });
  const reviewId = createdReview.json?.task_id;
  check(
    'A3',
    'POST tasks JSON → 201 {task_id}（10-hex，技术储备原型双协议之一）',
    createdReview.status === 201 && /^[a-f0-9]{10}$/.test(String(reviewId)),
    createdReview.text.slice(0, 160),
  );
  const reviewDetail = await pollPublicTask(rt, reviewId);
  check(
    'A4',
    'GET tasks/:id 终态结果体（status=completed + report.findings + progress）',
    reviewDetail?.status === 200 &&
      reviewDetail.json?.status === 'completed' &&
      reviewDetail.json?.report?.findings?.[0]?.severity === 'high' &&
      reviewDetail.json?.progress?.status === 'completed',
    reviewDetail?.text?.slice(0, 240),
  );

  const boundary = `----juscite-probe-${Date.now()}`;
  const multipart = multipartBody(
    boundary,
    { mode: 'desensitize', document_name: '合成脱敏任务', output_format: 'txt' },
    { name: 'input.txt', type: 'text/plain', content: '张三 身份证 110101199001011234' },
  );
  const createdDes = await req(rt, '/data-compliance/tasks', {
    method: 'POST',
    body: multipart,
    raw: true,
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
  });
  const desId = createdDes.json?.task_id;
  check(
    'A5',
    'POST tasks multipart（双协议）→ 201 {task_id}',
    createdDes.status === 201 && /^[a-f0-9]{10}$/.test(String(desId)),
    createdDes.text.slice(0, 160),
  );
  const desDetail = await pollPublicTask(rt, desId);
  check(
    'A6',
    '脱敏终态 result 体（product_type=desensitize + report + output_dir 字段）',
    desDetail?.status === 200 &&
      desDetail.json?.status === 'completed' &&
      desDetail.json?.product_type === 'desensitize' &&
      desDetail.json?.report?.replacement_count === 2,
    desDetail?.text?.slice(0, 240),
  );

  const dl = await rawGet(rt, `/data-compliance/tasks/${desId}/files/desensitized_output`);
  const dlText = dl.body.toString('utf8');
  check(
    'A7',
    '5 段 files 下载：content-type=text/plain + attachment 中文文件名 + 内容',
    dl.status === 200 &&
      dl.headers.get('content-type')?.startsWith('text/plain') === true &&
      /attachment; filename=/i.test(dl.headers.get('content-disposition') ?? '') &&
      dlText.includes('脱敏后文本'),
    `${dl.status} ${dl.headers.get('content-type')} ${dl.headers.get('content-disposition')}`,
  );
  const mapDl = await rawGet(rt, `/data-compliance/tasks/${desId}/files/subject_mapping_md`);
  check(
    'A8',
    '下载 fileKey 映射：subject_mapping_md → text/markdown 且名称含 _subject_mapping_md',
    mapDl.status === 200 &&
      mapDl.headers.get('content-type')?.startsWith('text/markdown') === true &&
      /_subject_mapping_md\.md/i.test(decodeURIComponent(mapDl.headers.get('content-disposition') ?? '')),
    `${mapDl.status} ${mapDl.headers.get('content-disposition')}`,
  );

  const inputDl = await rawGet(rt, `/data-compliance/tasks/${desId}/input`);
  check(
    'A9',
    '4 段 input 流：inline + 原始输入内容（技术储备原型 tasks/:id/input）',
    inputDl.status === 200 &&
      /inline; filename=/i.test(inputDl.headers.get('content-disposition') ?? '') &&
      inputDl.body.toString('utf8').includes('110101199001011234'),
    `${inputDl.status} ${inputDl.headers.get('content-disposition')}`,
  );

  const listed = await req(rt, '/data-compliance/tasks');
  const listItems = listed.json?.items ?? [];
  check(
    'A10',
    'GET tasks 列表 snake_case 字段逐字（id/task_id/document_name/status/product_type/review_type/created_at）',
    listed.status === 200 &&
      listItems.length >= 2 &&
      listItems.every(
        (item) =>
          typeof item.id === 'string' &&
          item.task_id === item.id &&
          typeof item.document_name === 'string' &&
          typeof item.status === 'string' &&
          typeof item.product_type === 'string' &&
          'review_type' in item &&
          typeof item.created_at === 'string' &&
          typeof item.message === 'string',
      ),
    `${listed.status} items=${listItems.length}`,
  );

  const progress = await collectProgress(rt, desId);
  check(
    'A11',
    '4 段 progress 为 SSE：text/event-stream + 终态帧 + 流关闭',
    progress.status === 200 &&
      progress.contentType?.startsWith('text/event-stream') === true &&
      progress.frames.length >= 1 &&
      progress.frames.some((frame) => frame.status === 'completed') &&
      progress.closed === true,
    `${progress.status} frames=${JSON.stringify(progress.frames.slice(-2))}`,
  );

  const deleted = await req(rt, `/data-compliance/tasks/${reviewId}`, { method: 'DELETE' });
  const deletedAgain = await req(rt, `/data-compliance/tasks/${reviewId}`);
  check(
    'A12',
    'DELETE verb 真实现：{ok:true} → 再取 404 {error:"任务不存在"}（原通配 stub 缺 DELETE）',
    deleted.status === 200 && deleted.json?.ok === true && deletedAgain.status === 404 && deletedAgain.json?.error === '任务不存在',
    `${deleted.status}/${deletedAgain.status}`,
  );

  // =========================================================================
  // B. data_compliance executor (same function the MCP server registers)
  // =========================================================================
  process.env.JUSCITE_RUNTIME_URL = rt.base;
  process.env.JUSCITE_RUNTIME_TOKEN = rt.token;
  const { dataComplianceTool } = await import(pathToFileURL(join(REPO_ROOT, 'runtime', 'dist', 'tools', 'data-compliance-tool.js')).href);
  const { ToolResultIsError } = await import(pathToFileURL(join(REPO_ROOT, 'runtime', 'dist', 'tools', 'tool-result.js')).href);
  const { compressContextTool } = await import(pathToFileURL(join(REPO_ROOT, 'runtime', 'dist', 'tools', 'compress-context-tool.js')).href);
  const { factVerificationFinalize } = await import(pathToFileURL(join(REPO_ROOT, 'runtime', 'dist', 'tools', 'fact-verification.js')).href);

  const toolReview = await dataComplianceTool(
    { action: 'review', mode: 'text', text: '合成文本：本条款约定付款期限与违约责任。', document_name: '工具审查' },
    { threadId: 'probe-thread', workspace: tmpRoot },
  );
  check(
    'B1',
    'data_compliance(action=review) 提交→轮询→终态输出（task_id/status/message/downloadable_file_keys）',
    !(toolReview instanceof ToolResultIsError) &&
      typeof toolReview.task_id === 'string' &&
      toolReview.status === 'completed' &&
      /审查完成/.test(String(toolReview.message)) &&
      Array.isArray(toolReview.downloadable_file_keys) &&
      toolReview.downloadable_file_keys.includes('report'),
    JSON.stringify(toolReview).slice(0, 240),
  );
  const toolPoll = await dataComplianceTool({ action: 'poll', task_id: toolReview.task_id }, { threadId: 'probe-thread' });
  check(
    'B2',
    'data_compliance(action=poll) 同形状（task_id/status/document_name/message）',
    !(toolPoll instanceof ToolResultIsError) &&
      toolPoll.task_id === toolReview.task_id &&
      toolPoll.status === 'completed' &&
      toolPoll.document_name === '工具审查',
    JSON.stringify(toolPoll).slice(0, 200),
  );
  const toolBadAction = await dataComplianceTool({ action: 'nope' }, { threadId: 'probe-thread' });
  const toolMissingFile = await dataComplianceTool(
    { action: 'review', mode: 'file', file_path: 'missing-synthetic-file.txt' },
    { threadId: 'probe-thread', workspace: tmpRoot },
  );
  check(
    'B3',
    'data_compliance 非法 action / 缺失文件 → 结构化 isError（不静默）',
    toolBadAction instanceof ToolResultIsError &&
      /不支持的 action/.test(String(toolBadAction.output?.error)) &&
      toolMissingFile instanceof ToolResultIsError &&
      /读取文件失败/.test(String(toolMissingFile.output?.error)),
    `${JSON.stringify(toolBadAction?.output)} | ${JSON.stringify(toolMissingFile?.output)}`,
  );
  writeFileSync(join(tmpRoot, 'contract.txt'), '合成合同：甲方张三，身份证 110101199001011234。', 'utf8');
  const toolFile = await dataComplianceTool(
    { action: 'desensitize', mode: 'file', file_path: 'contract.txt', output_dir: tmpRoot, output_format: 'txt' },
    { threadId: 'probe-thread', workspace: tmpRoot },
  );
  check(
    'B4',
    'data_compliance(mode=file, desensitize) 相对路径解析 + output_dir 默认面 + 脱敏终态形状',
    !(toolFile instanceof ToolResultIsError) &&
      toolFile.status === 'completed' &&
      /脱敏完成/.test(String(toolFile.message)) &&
      String(toolFile.desensitized_output).startsWith(tmpRoot) &&
      Array.isArray(toolFile.downloadable_file_keys) &&
      toolFile.downloadable_file_keys.includes('subject_mapping_md'),
    JSON.stringify(toolFile).slice(0, 240),
  );

  // =========================================================================
  // C. fact_verification_finalize
  // =========================================================================
  const claim = {
    statement: '该合同约定逾期付款违约金为每日万分之五。',
    verdict: 'verified',
    rationale: '合成合同第 9.2 条明确约定逾期付款按日万分之五计算违约金。',
    evidence: [
      { title: '合成合同第 9.2 条', url: 'https://example.test/contract#9.2', support: '逾期付款违约金' },
      { title: '同一来源重复引用', url: 'https://example.test/contract', support: '复核' },
    ],
  };
  const factOk = factVerificationFinalize({ claims: [claim], unresolved: ['对方是否实际付款'] });
  check(
    'C1',
    '合法账本 → verificationPassed:true + claimCount/sourceCount/sourceUrls（URL 归一化去重）',
    !(factOk instanceof ToolResultIsError) &&
      factOk.verificationPassed === true &&
      factOk.claimCount === 1 &&
      factOk.sourceCount === 1 &&
      factOk.sourceUrls[0] === 'https://example.test/contract' &&
      factOk.unresolved[0] === '对方是否实际付款',
    JSON.stringify(factOk).slice(0, 240),
  );
  const factNoEvidence = factVerificationFinalize({
    claims: [{ ...claim, verdict: 'verified', evidence: [] }],
  });
  const factBadUrl = factVerificationFinalize({
    claims: [{ ...claim, evidence: [{ title: '坏来源', url: 'javascript:alert(1)' }] }],
  });
  const factNonObject = factVerificationFinalize({ claims: [claim, 'not-an-object'] });
  const factBadUnresolved = factVerificationFinalize({ claims: [claim], unresolved: [42] });
  check(
    'C2',
    '校验失败全部 isError：缺证据 / 非 http(s) URL / 非对象 claim / unresolved 非字符串',
    [factNoEvidence, factBadUrl, factNonObject, factBadUnresolved].every(
      (result) => result instanceof ToolResultIsError && result.output?.verificationPassed === false && typeof result.output?.error === 'string',
    ),
    [factNoEvidence, factBadUrl, factNonObject, factBadUnresolved].map((r) => String(r?.output?.error)).join(' | ').slice(0, 300),
  );
  const factMissingClaims = factVerificationFinalize({});
  check(
    'C3',
    'claims 缺失/非数组 → isError（verificationPassed:false）',
    factMissingClaims instanceof ToolResultIsError && factMissingClaims.output?.verificationPassed === false,
    JSON.stringify(factMissingClaims?.output),
  );

  // =========================================================================
  // D. compress_context - real ledger compaction + events + savings
  // =========================================================================
  const newThread = async (title) => (await req(rt, '/v1/threads', { method: 'POST', body: { title } })).json.id;
  const waitTurnDone = async (tid, turnId, ms = 8000) => {
    const t0 = Date.now();
    for (;;) {
      const r = await req(rt, `/v1/threads/${tid}/turns/${turnId}`);
      if (r.json?.status && r.json.status !== 'running' && r.json.status !== 'queued') return r.json.status;
      if (Date.now() - t0 > ms) return `timeout:${r.json?.status}`;
      await sleep(120);
    }
  };
  const runTurn = async (tid, prompt) => {
    const r = await req(rt, `/v1/threads/${tid}/turns`, { method: 'POST', body: { prompt } });
    if (r.status !== 200) throw new Error(`turn start ${r.status}: ${r.text.slice(0, 160)}`);
    await waitTurnDone(tid, r.json.turnId);
  };

  const compressThread = await newThread('compress 工具线程');
  for (let i = 1; i <= 5; i += 1) await runTurn(compressThread, `第 ${i} 轮：合同条款审查与证据整理`);
  const compressed = await compressContextTool({ keep_recent: 2, mode: 'normal' }, { threadId: compressThread });
  check(
    'D1',
    'compress_context 输出 snake_case 六字段 + kernel_folded（replaced_tokens>0 / items_compacted>0）',
    compressed.replaced_tokens > 0 &&
      compressed.items_compacted > 0 &&
      compressed.mode_used === 'normal' &&
      typeof compressed.estimated_cost_savings_usd === 'number' &&
      compressed.estimated_cost_savings_usd > 0 &&
      typeof compressed.estimated_cost_savings_cny === 'number' &&
      typeof compressed.message === 'string' &&
      compressed.kernel_folded === false,
    JSON.stringify(compressed).slice(0, 300),
  );
  const compressDetail = await req(rt, `/v1/threads/${compressThread}`);
  const compactionItems = (compressDetail.json?.turns ?? []).flatMap((turn) => turn.items ?? []).filter((item) => item.kind === 'compaction');
  check(
    'D2',
    '真压缩落库：compaction item 含 replacedTokens + 固定 reason（compress_context tool invoked … keepRecent=2）',
    compactionItems.length === 1 &&
      compactionItems[0].replacedTokens === compressed.replaced_tokens &&
      /compress_context tool invoked by agent \(mode=normal, keepRecent=2\)/.test(String(compactionItems[0].summary)),
    JSON.stringify(compactionItems.map((item) => ({ tokens: item.replacedTokens, reason: /compress_context[^\n]*/.exec(String(item.summary))?.[0] }))),
  );
  const frames = await collectSse(rt, compressThread, { sinceSeq: 0 }, (list) => list.some((frame) => frame.kind === 'compaction_completed'), 6000);
  const completed = frames.find((frame) => frame.kind === 'compaction_completed');
  check(
    'D3',
    'compaction_started + compaction_completed 事件（completed 带 replacedTokens/kernelFolded）',
    frames.some((frame) => frame.kind === 'compaction_started') &&
      completed?.data?.replacedTokens === compressed.replaced_tokens &&
      completed?.data?.kernelFolded === false,
    frames.map((frame) => frame.kind).join(','),
  );

  const modeThread = await newThread('compress mode 映射');
  for (let i = 1; i <= 5; i += 1) await runTurn(modeThread, `mode 轮 ${i}`);
  const aggressive = await req(rt, '/v1/runtime/compress-context', { method: 'POST', body: { threadId: modeThread, mode: 'aggressive' } });
  const modeDetail = await req(rt, `/v1/threads/${modeThread}`);
  const modeSummary = (modeDetail.json?.turns ?? [])
    .flatMap((turn) => turn.items ?? [])
    .filter((item) => item.kind === 'compaction')
    .map((item) => String(item.summary))
    .join('\n');
  check(
    'D4',
    'mode=aggressive 未给 keep_recent → 映射 keepRecent=2（mode_used 保形）',
    aggressive.status === 200 && aggressive.json?.mode_used === 'aggressive' && /keepRecent=2/.test(modeSummary),
    `${aggressive.status} ${aggressive.json?.mode_used} ${/keepRecent=\d+/.exec(modeSummary)?.[0]}`,
  );

  const explicitThread = await newThread('compress 显式优先');
  for (let i = 1; i <= 5; i += 1) await runTurn(explicitThread, `显式轮 ${i}`);
  const explicit = await req(rt, '/v1/runtime/compress-context', {
    method: 'POST',
    body: { threadId: explicitThread, mode: 'force', keep_recent: 3 },
  });
  const explicitDetail = await req(rt, `/v1/threads/${explicitThread}`);
  const explicitSummary = (explicitDetail.json?.turns ?? [])
    .flatMap((turn) => turn.items ?? [])
    .filter((item) => item.kind === 'compaction')
    .map((item) => String(item.summary))
    .join('\n');
  check(
    'D5',
    '显式 keep_recent 优先于 mode 映射（mode=force + keep_recent=3 → keepRecent=3）',
    explicit.status === 200 && /keepRecent=3/.test(explicitSummary),
    `${explicit.status} ${/keepRecent=\d+/.exec(explicitSummary)?.[0]}`,
  );

  const shortThread = await newThread('compress 短上下文');
  await runTurn(shortThread, '只有一轮的短上下文');
  const shortRes = await req(rt, '/v1/runtime/compress-context', { method: 'POST', body: { threadId: shortThread } });
  check(
    'D6',
    '短上下文 noop：replaced_tokens=0 + items_compacted=0 + “上下文较短，无需压缩。”',
    shortRes.status === 200 &&
      shortRes.json?.replaced_tokens === 0 &&
      shortRes.json?.items_compacted === 0 &&
      /上下文较短，无需压缩/.test(String(shortRes.json?.message)),
    shortRes.text.slice(0, 200),
  );

  // =========================================================================
  // E. named allow-list / policy / MCP registration / context resolver
  // =========================================================================
  const allow = await imp('server/tool-allowlist.js');
  const trio = ['data_compliance', 'fact_verification_finalize', 'compress_context'];
  check(
    'E1',
    '三名进具名白名单（裸名 + juscite-gui_ 自家前缀）',
    trio.every((name) => allow.isAllowedToolId(name) === true && allow.isAllowedToolId(`juscite-gui_${name}`) === true),
    trio.filter((name) => !allow.isAllowedToolId(name) || !allow.isAllowedToolId(`juscite-gui_${name}`)).join(',') || '3/3',
  );
  check(
    'E2',
    'policy 面接 B2 审批门：data_compliance=on-request（asking 下 approval-gate）；fact/compress=auto（on-request/suggest 下 fallback，untrusted 仍过门）',
    allow.toolPolicyFace('data_compliance', 'auto') === 'whitelist-fallback' &&
      allow.toolPolicyFace('data_compliance', 'on-request') === 'approval-gate' &&
      allow.toolPolicyFace('fact_verification_finalize', 'on-request') === 'whitelist-fallback' &&
      allow.toolPolicyFace('compress_context', 'on-request') === 'whitelist-fallback' &&
      trio.every((name) => allow.toolPolicyFace(name, 'untrusted') === 'approval-gate'),
    JSON.stringify(
      Object.fromEntries(
        trio.map((name) => [name, ['auto', 'on-request', 'untrusted'].map((policy) => allow.toolPolicyFace(name, policy))]),
      ),
    ),
  );

  const guiTools = await imp('server/gui-tools.js');
  check(
    'E3',
    'GUI 上下文解析器覆盖三名（juscite-gui_ 前缀剥离后 exact match）',
    trio.every((name) => guiTools.mcpContextToolNameOf(name) === name && guiTools.mcpContextToolNameOf(`juscite-gui_${name}`) === name),
    '',
  );

  const listedTools = await mcpToolsList(rt);
  const byName = Object.fromEntries(listedTools.map((tool) => [tool.name, tool]));
  check(
    'E4',
    'MCP tools/list 三工具在册（B2-1 起的同一 local server）',
    trio.every((name) => Boolean(byName[name])),
    listedTools.map((tool) => tool.name).join(','),
  );
  check(
    'E5',
    'inputSchema 对齐技术储备原型：data_compliance action enum+required；fact claims required；compress mode enum/no required',
    byName.data_compliance?.inputSchema?.required?.includes('action') &&
      ['review', 'desensitize', 'poll'].every((value) => byName.data_compliance.inputSchema.properties.action.enum.includes(value)) &&
      byName.fact_verification_finalize?.inputSchema?.required?.includes('claims') &&
      byName.compress_context?.inputSchema?.properties?.mode?.enum?.join(',') === 'normal,aggressive,force' &&
      byName.compress_context?.inputSchema?.required === undefined,
    JSON.stringify({
      data: byName.data_compliance?.inputSchema?.required,
      fact: byName.fact_verification_finalize?.inputSchema?.required,
      compress: byName.compress_context?.inputSchema?.properties?.mode?.enum,
    }).slice(0, 300),
  );

  // =========================================================================
  // F. no residual stub / route coverage audit
  // =========================================================================
  const actionStub = await req(rt, '/data-compliance/status');
  const requestStub = await req(rt, '/data-compliance/request', { method: 'POST', body: {} });
  check(
    'F1',
    '旧通配 501 stub 摘除：未定义 action 返回普通 404（不再 not_implemented）',
    actionStub.status === 404 && actionStub.json?.code === 'not_found' && requestStub.status === 404,
    `${actionStub.status}/${requestStub.status}`,
  );
  const envDoc = readFileSync(join(REPO_ROOT, 'runtime', 'src', 'server', 'http-server.ts'), 'utf8');
  check(
    'F2',
    '源码无 /data-compliance 501 残留（静态守卫，防止回退）',
    !/data-compliance[^\n]*stub501|stub501\('data-compliance/.test(envDoc),
    '',
  );

  // =========================================================================
  // G. MCP stdio 逐工具最小用例（真实 tools/call + A6 审批门共同路径）
  // =========================================================================
  {
    process.env.JUSCITE_COMPLIANCE_WEB_ROOT = webRoot;
    process.env.JUSCITE_BUNDLED_COMPLIANCE_RUNTIME = '1';
    process.env.COMPLIANCEAI_PYTHON = python;
    const { openStore } = await imp('store/db.js');
    const { EventBus } = await imp('server/events.js');
    const { TurnManager } = await imp('delegate/turn-manager.js');
    const { OpenCodeDelegate } = await imp('delegate/opencode-delegate.js');
    const { ApprovalGate } = await imp('server/approval-gate.js');
    const { GuiToolContext } = await imp('server/gui-tools.js');
    const { createHttpServer } = await imp('server/http-server.js');
    const faceDir = mkdtempSync(join(tmpdir(), 'juscite-b3c-face-'));
    const store = openStore(faceDir);
    const bus = new EventBus(store);
    const gate = new ApprovalGate(store, bus, { timeoutMs: 10000 });
    const guiTools = new GuiToolContext();
    const fakeClient = {
      ensurePump: async () => {},
      onEvent: () => () => {},
      sessionCreate: async () => 'ses_b3c_mcp',
      sessionPromptAsync: async () => {},
      sessionAbort: async () => {},
      toolIds: async () => ['juscite-gui_data_compliance', 'juscite-gui_fact_verification_finalize', 'juscite-gui_compress_context'],
      health: async () => ({ healthy: true }),
      providers: async () => ({}),
    };
    const sidecar = {
      ensureReady: async () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }),
      getEndpoint: () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }),
    };
    const delegate = new OpenCodeDelegate(sidecar, fakeClient, { guiTools, approvalGate: gate }, store);
    const turnsMgr = new TurnManager(store, bus, delegate, 'auto');
    const facePort = 18949;
    const server = createHttpServer({
      config: { host: '127.0.0.1', port: facePort, dataDir: faceDir, insecure: true, token: '', approvalPolicy: 'auto', startedAt: new Date() },
      store,
      bus,
      turns: turnsMgr,
      servedModel: 'glm-5.3-flash',
      guiTools,
      gate,
    });
    try {
      await listenWithRetry(server, facePort, 'trio');
      const faceBase = `http://127.0.0.1:${facePort}`;
      const threadId = 'thread_b3c_mcp';
      store.createThread({ id: threadId, title: 'MCP trio', status: 'idle', mode: 'agent' });
      store.createTurn({ id: 'turn_b3c_hist', thread_id: threadId, status: 'completed' });
      for (let i = 0; i < 6; i += 1) {
        store.createItem({
          id: `item_b3c_${i}`,
          turnId: 'turn_b3c_hist',
          threadId,
          role: i % 2 === 0 ? 'user' : 'assistant',
          status: 'completed',
          createdAt: new Date().toISOString(),
          kind: i % 2 === 0 ? 'user_message' : 'assistant_text',
          text: `MCP trio 历史 ${i + 1}：合同条款与证据整理内容。`,
        });
      }
      const running = turnsMgr.startTurn(threadId, { prompt: 'MCP trio 当前轮' });
      await sleep(150);

      guiTools.record(threadId, 'ses_b3c_mcp', 'data_compliance', running.turnId);
      const mcpData = await mcpCall(faceBase, '', 'data_compliance', {
        action: 'review',
        mode: 'text',
        text: '合成 MCP 调用文本：付款条款与违约责任。',
        document_name: 'MCP 审查',
      });
      check(
        'G1',
        'MCP tools/call data_compliance：过审批门共同路径 → 非 isError + completed 结果形状',
        mcpData.isError !== true && mcpData.parsed?.status === 'completed' && Array.isArray(mcpData.parsed?.downloadable_file_keys),
        mcpData.raw.slice(0, 240),
      );

      guiTools.record(threadId, 'ses_b3c_mcp', 'fact_verification_finalize', running.turnId);
      const mcpFact = await mcpCall(faceBase, '', 'fact_verification_finalize', {
        claims: [{ statement: '短', verdict: 'verified', rationale: '理由不足', evidence: [] }],
      });
      check(
        'G2',
        'MCP tools/call fact_verification_finalize：校验失败 → result.isError + verificationPassed:false',
        mcpFact.isError === true && mcpFact.parsed?.verificationPassed === false,
        mcpFact.raw.slice(0, 200),
      );

      guiTools.record(threadId, 'ses_b3c_mcp', 'compress_context', running.turnId);
      const mcpCompress = await mcpCall(faceBase, '', 'compress_context', { keep_recent: 2, mode: 'normal' }, 90000);
      check(
        'G3',
        'MCP tools/call compress_context：非 isError + replaced_tokens>0 + items_compacted>0',
        mcpCompress.isError !== true && mcpCompress.parsed?.replaced_tokens > 0 && mcpCompress.parsed?.items_compacted > 0,
        mcpCompress.raw.slice(0, 240),
      );
    } finally {
      try {
        turnsMgr.interruptTurn(threadId, 'turn_b3c_hist', true);
      } catch {
        /* completed turn already */
      }
      await new Promise((resolvePromise) => server.close(resolvePromise));
      try {
        rmSync(faceDir, { recursive: true, force: true });
      } catch {
        /* sqlite handle; disposable */
      }
    }
  }
} finally {
  cleanupRt(rt);
  cleanupRt(rt503);
  try {
    rmSync(tmpRoot, { recursive: true, force: true });
  } catch {
    /* disposable */
  }
}

process.exit(finish('probe-b3-tools-compliance'));
