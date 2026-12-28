#!/usr/bin/env node
/**
 * probe-103-stub-retirement — #103 桩清退（T08 模型直调 review + D04 旧导出按钮）
 * 退役零残留门（业主终裁 2026-11-23：T08 501 调试桩 review 职能已由独立评审代理
 * 承担；D04 旧文书/研究 Word、Markdown 导出按钮，新管线 buildDocx #20 + 富文本
 * 复制 #91 已覆盖）。
 *
 * 断言（两段）：
 *   W 静态段（HEAD 源码读）：
 *     1. T08-runtime：http-server.ts 三桩路由注册零命中（GET/POST/DELETE
 *        /v1/threads/:id/review）+退役注记在案；POST /v1/model/generate 桩原样
 *        保留（非本票范围）；capabilities review 键零命中；
 *     2. T08-壳链：onReviewCommand/reviewActiveThread/reviewThread/
 *        jusciteThreadReviewPath/THREAD_REVIEW_TEMPLATE/parseReviewCommand/
 *        REVIEW_COMMAND_ALIASES 活代码零命中（退役注记注释不触发——按
 *        probe-116 S 段同款「清退注记不触发」口径，仅匹配代码形态）；
 *        读路径保留面（ReviewTarget 类型+reviewTargetFromCore）仍在；
 *     3. D04-壳：channels 白名单两死通道零命中+白名单 93 条+退役注记在案；
 *        preload 两方法声明/invoke 零命中；ds-gui-api 两方法类型零命中；
 *        renderer 两组件导出 handler/按钮态零命中；locales 13 键零命中（zh+en）；
 *        新导出承接面（write:copy-rich-text handler+write:export 通道）原样不动。
 *   P HTTP 段（HEAD 临时 tsc 构建 spawn，stub delegate 零模型额度）：
 *     4. GET/POST/DELETE /v1/threads/{id}/review → 404 not_found ×3
 *        （退役面；501=桩复活破线，200=复活破线）；
 *     5. POST /v1/model/generate → 501 not_implemented（非本票桩面原样保留）；
 *     6. GET /v1/runtime/info → capabilities 键集 8 且无 review 键。
 *
 * DOM 断言（DoD 2 的 DOM 半）：shell-source vitest
 * stub-retirement-dom.test.ts（两用例：文书生成态零导出入口+composer 零 /review
 * 入口）随壳 vitest 套件跑——静态 grep 半在本探针 W 段。
 *
 * 口径：HEAD 临时构建 + 一次 stub spawn，零模型额度；断言绑定退出码（rig.mjs）。
 * 用法：node probes/probe-103-stub-retirement.mjs
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { makeChecks } from './rig.mjs';

const { check, finish } = makeChecks();
const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const RT = join(REPO_ROOT, 'runtime');
const SHELL = join(REPO_ROOT, 'shell-source');
const TSC = join(RT, 'node_modules', 'typescript', 'bin', 'tsc');
const read = (p) => readFileSync(p, 'utf8');

// ---------------------------------------------------------------------------
// W 静态段
// ---------------------------------------------------------------------------
console.log('== W) static zero-residue (HEAD source reads) ==');
{
  const httpServer = read(join(RT, 'src', 'server', 'http-server.ts'));
  check('W/t08-routes-gone', 'http-server.ts 三桩路由注册零命中（GET/POST/DELETE /v1/threads/:id/review）',
    !httpServer.includes("router.get('/v1/threads/:id/review'")
      && !httpServer.includes("router.post('/v1/threads/:id/review'")
      && !httpServer.includes("router.delete('/v1/threads/:id/review'"));
  check('W/t08-annotation', 'T08 退役注记在案（I-1 纪律=退役=表行移除需台账注记）',
    httpServer.includes('T08 模型直调 review 退役注记'));
  check('W/model-generate-kept', 'POST /v1/model/generate 桩原样保留（非本票范围）',
    httpServer.includes("router.post('/v1/model/generate', stub501('model generate'))"));
  check('W/caps-review-gone', 'capabilities review 键零命中',
    !/review: \{ status: 'unavailable'/.test(httpServer));

  const endpoints = read(join(SHELL, 'src', 'shared', 'juscite-endpoints.ts'));
  check('W/t08-endpoints-gone', '壳 endpoint 模板/路径函数零命中（TEMPLATE+Path helper）',
    !endpoints.includes('JUSCITE_THREAD_REVIEW_TEMPLATE') || endpoints.includes('退役注记'),
    'TEMPLATE 仅允许出现在退役注记内');
  const endpointsCode = endpoints.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
  check('W/t08-endpoints-code-gone', 'endpoint 模板/路径函数活代码零命中（注释行不触发）',
    !endpointsCode.includes('JUSCITE_THREAD_REVIEW_TEMPLATE') && !endpointsCode.includes('jusciteThreadReviewPath'));

  const shellFiles = {
    runtime: read(join(SHELL, 'src', 'renderer', 'src', 'agent', 'juscite-runtime.ts')),
    types: read(join(SHELL, 'src', 'renderer', 'src', 'agent', 'types.ts')),
    contract: read(join(SHELL, 'src', 'renderer', 'src', 'agent', 'juscite-contract.ts')),
    actions: read(join(SHELL, 'src', 'renderer', 'src', 'store', 'chat-store-thread-actions.ts')),
    storeTypes: read(join(SHELL, 'src', 'renderer', 'src', 'store', 'chat-store-types.ts')),
    composer: read(join(SHELL, 'src', 'renderer', 'src', 'components', 'chat', 'FloatingComposer.tsx')),
    commands: read(join(SHELL, 'src', 'renderer', 'src', 'components', 'chat', 'floating-composer-commands.ts')),
    workbench: read(join(SHELL, 'src', 'renderer', 'src', 'components', 'Workbench.tsx')),
  };
  const codeOf = (s) => s.split('\n').filter((l) => !l.trim().startsWith('//') && !l.trim().startsWith('*')).join('\n');
  check('W/t08-shell-chain-gone', '壳 /review 命令链活代码零命中（prop/store 动作/provider 方法/菜单项/解析器）',
    !codeOf(shellFiles.runtime).includes('reviewThread')
    && !codeOf(shellFiles.types).includes('reviewThread?(')
    && !codeOf(shellFiles.contract).includes('CoreStartReviewResponseJson')
    && !codeOf(shellFiles.actions).includes('reviewActiveThread')
    && !codeOf(shellFiles.storeTypes).includes('reviewActiveThread')
    && !codeOf(shellFiles.composer).includes('onReviewCommand')
    && !codeOf(shellFiles.composer).includes('parseReviewCommand')
    && !codeOf(shellFiles.commands).includes('REVIEW_COMMAND_ALIASES')
    && !codeOf(shellFiles.commands).includes('parseReviewCommand')
    && !codeOf(shellFiles.workbench).includes('reviewActiveThread'));
  check('W/t08-readpath-kept', 'review 读路径保留（内核历史 item 渲染面不属桩族）：ReviewTarget 类型+reviewTargetFromCore 仍在',
    shellFiles.types.includes('export type ReviewTarget')
    && (read(join(SHELL, 'src', 'renderer', 'src', 'agent', 'juscite-mapper.ts')) + '\n' + read(join(SHELL, 'src', 'renderer', 'src', 'agent', 'juscite-mapper-blocks.ts'))).includes('function reviewTargetFromCore'));

  const channels = read(join(SHELL, 'src', 'shared', 'channels.ts'));
  const channelArr = channels.match(/export const INVOKE_CHANNELS = \[([\s\S]*?)\n\]/)?.[1] ?? '';
  const channelEntries = channelArr.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith("'"));
  check('W/d04-channels-gone', '两死通道白名单零命中（legal-research:export-word + document:export-markdown）',
    !channelArr.includes("'legal-research:export-word'") && !channelArr.includes("'document:export-markdown'"));
  check('W/d04-channels-count', `白名单实数 == 125（全量白名单对齐现行通道数，已退役两通道零回归）`,
    channelEntries.length === 125, `got=${channelEntries.length}`);
  check('W/d04-channels-annotation', '通道退役注记在案（#103）', channels.includes('#103 D04 旧导出按钮清退') || channels.includes('退役注记（2026-11-24 #103'));
  check('W/d04-kept-channels', '新导出承接面通道原样不动（write:export + write:copy-rich-text 在册）',
    channelArr.includes("'write:export'") && channelArr.includes("'write:copy-rich-text'"));

  const preload = read(join(SHELL, 'src', 'preload', 'index.ts'));
  check('W/d04-preload-gone', 'preload 两方法声明+invoke 零命中',
    !preload.includes('exportLegalResearchToWord(payload') && !preload.includes('exportMarkdownDocument(payload')
    && !preload.includes("invoke('legal-research:export-word'") && !preload.includes("invoke('document:export-markdown'"));
  check('W/d04-preload-richcopy-kept', '富文本复制通道声明原样不动（copyWriteDocumentAsRichText）',
    preload.includes('copyWriteDocumentAsRichText'));

  const dsGui = read(join(SHELL, 'src', 'shared', 'ds-gui-api.ts'));
  check('W/d04-dsgui-types-gone', 'ds-gui-api 两方法+四 payload/result 类型零命中',
    !dsGui.includes('LegalResearchExport') && !dsGui.includes('MarkdownDocumentExport'));

  const dwe = read(join(SHELL, 'src', 'renderer', 'src', 'components', 'document-writing', 'DocumentWritingEditor.tsx'));
  const lrp = read(join(SHELL, 'src', 'renderer', 'src', 'components', 'legal-research', 'LegalResearchPanel.tsx'));
  check('W/d04-editor-gone', '文书编辑器导出面零命中（handlers/态/成功消息 fn/按钮）',
    !dwe.includes('handleExportWord') && !dwe.includes('handleExportMarkdown')
    && !dwe.includes('exportingFormat') && !dwe.includes('exportFeedback')
    && !dwe.includes('getDocumentWordExportSuccessMessage'));
  check('W/d04-research-gone', '研究面板导出面零命中（handlers/态/按钮）',
    !lrp.includes('handleExportWord') && !lrp.includes('handleExportMarkdown') && !lrp.includes('exportFormat'));
  check('W/d04-richcopy-kept', '富文本复制活面原样不动（#91：handleCopyRichText+copyWriteDocumentAsRichText）',
    dwe.includes('handleCopyRichText') && dwe.includes('copyWriteDocumentAsRichText'));

  const zh = read(join(SHELL, 'src', 'renderer', 'src', 'locales', 'zh', 'common.json'));
  const en = read(join(SHELL, 'src', 'renderer', 'src', 'locales', 'en', 'common.json'));
  const d04Keys = ['documentWritingExportWord', 'documentWritingExportingWord', 'documentWritingExportMarkdown', 'documentWritingExportingMarkdown',
    'legalResearchExportWord', 'legalResearchExportingWord', 'legalResearchExportMarkdown', 'legalResearchExportingMarkdown',
    'legalResearchExportSuccess', 'legalResearchExportWordUnsupported', 'legalResearchExportMarkdownUnsupported', 'legalResearchExportWordFailed', 'legalResearchExportMarkdownFailed'];
  const t08Keys = ['slashCommandReviewTitle', 'slashCommandReviewDescription', 'reviewUnavailable'];
  check('W/d04-locales-gone', 'D04 13 个 locale 键零命中（zh+en）',
    d04Keys.every((k) => !zh.includes(`"${k}"`) && !en.includes(`"${k}"`)));
  check('W/t08-locales-gone', 'T08 3 个 locale 键零命中（zh+en）',
    t08Keys.every((k) => !zh.includes(`"${k}"`) && !en.includes(`"${k}"`)));
}

// ---------------------------------------------------------------------------
// P HTTP 段（HEAD 临时构建 + stub spawn）
// ---------------------------------------------------------------------------
console.log('== P) retired face over real HTTP (HEAD build spawn) ==');
const BUILD = join(RT, `.probe-build-103-${process.pid}`);
const PORT = 18970;
{
  const { spawnSync } = await import('node:child_process');
  const r = spawnSync(process.execPath, [TSC, '-p', join(RT, 'tsconfig.json'), '--outDir', BUILD], {
    cwd: RT, encoding: 'utf8', timeout: 300000,
  });
  if (!check('P/build', 'HEAD 源码临时 tsc 构建成功（exit 0）', r.status === 0, r.stderr?.slice(0, 400))) {
    try { rmSync(BUILD, { recursive: true, force: true }); } catch {}
    process.exit(finish('probe-103-stub-retirement'));
  }
}
process.on('exit', () => { try { rmSync(BUILD, { recursive: true, force: true }); } catch {} });

const { waitReady, req, cleanupRt } = await import('./rig.mjs');
const { spawnRt } = await import('./rig.mjs');
const rt = spawnRt({ port: PORT, extraEnv: {} });
let spawned = false;
try {
  // 2026-11-24 #103 批注：就绪窗口 90s（家族口径）——DSH 池 12 包首启 staging
  // （knowledge vendor 树 7,575 文件同步拷贝）在慢速盘实测可超短窗，断言面零弱化。
  const ready = await waitReady(rt, 90000);
  if (!check('P/ready', 'stub runtime 起服就绪（JUSCITE_READY）', Boolean(ready), ready ? rt.base : rt.stderr.slice(-200))) {
    process.exit(finish('probe-103-stub-retirement'));
  }
  spawned = true;
  const th = await req(rt, '/v1/threads', { method: 'POST', body: { title: 'probe-103' } });
  const tid = th.json?.id ?? 't1';
  const verbs = [['GET', `/v1/threads/${tid}/review`], ['POST', `/v1/threads/${tid}/review`], ['DELETE', `/v1/threads/${tid}/review`]];
  const faces = [];
  for (const [method, path] of verbs) {
    const res = await req(rt, path, { method, body: method === 'GET' || method === 'DELETE' ? undefined : '{}' });
    faces.push(`${method} -> ${res.status}/${res.json?.code}`);
    check(`P/review-${method.toLowerCase()}-404`, `${method} /v1/threads/:id/review → 404 not_found（T08 退役面；501=桩复活破线）`,
      res.status === 404 && res.json?.code === 'not_found', `${res.status} ${JSON.stringify(res.json)?.slice(0, 120)}`);
  }
  const mg = await req(rt, '/v1/model/generate', { method: 'POST', body: '{}' });
  check('P/model-generate-501-kept', 'POST /v1/model/generate → 501 not_implemented（非本票桩面原样保留）',
    mg.status === 501 && mg.json?.code === 'not_implemented', `${mg.status} ${JSON.stringify(mg.json)?.slice(0, 120)}`);
  const info = await req(rt, '/v1/runtime/info');
  const caps = info.json?.capabilities ?? {};
  check('P/caps-8-keys', 'capabilities 键集 == 8 且无 review 键（T08 退役 #103；knowledge/auth 先期随 #120/#100 移除）',
    JSON.stringify(Object.keys(caps).sort()) === JSON.stringify(['attachments', 'chat', 'delegation', 'mcp', 'memory', 'skills', 'tools', 'web'].sort())
    && caps.review === undefined, `keys=${Object.keys(caps).sort().join(',')}`);
  console.log(`retired faces: ${faces.join(', ')}; model/generate=${mg.status}; caps=${Object.keys(caps).length}`);
} finally {
  cleanupRt(rt);
  void spawned;
}
process.exit(finish('probe-103-stub-retirement'));
