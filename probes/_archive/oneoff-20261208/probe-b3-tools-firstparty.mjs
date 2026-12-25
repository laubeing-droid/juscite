#!/usr/bin/env node
/**
 * probe-b3-tools-firstparty - 批3-01（issue #3①/#3④）工具面激活守卫（2026-11-20）。
 *
 * 依据：issue #3 执行版 v2（24 工具名注册 + 17 项已承载逐工具最小用例 +
 * 8 个法规研究查询直连可用 + law-library 零回归）；工具名 EXACT 清点双源 =
 * docs/internal/research/2026-11-19-DSH-compat-and-absorb/absorb-opencode-line.md:76
 * + docs/internal/port-plan-modular-20261117.md:520；officecli 直连注入形状 =
 * packaging/out/asar-pristine main index.cjs:6423/6472 只读审读。
 *
 * 断言面：
 *   A. 具名放行表：stub runtime /v1/runtime/tools allowList.firstParty =
 *      24 个 EXACT 名 + officecli 双 id（零前缀猜测；UNKNOWN 外名仍 denied）。
 *   B. 既有链 policy 劈分（tool-allowlist toolPolicyFace）：23 只读 auto →
 *      asking 策略下 whitelist-fallback；update_research_record / officecli
 *      双 id → approval-gate；context ladder 收录 24 名（gui-tools）。
 *   C. MCP stdio tools/list：juscite-gui server 实答 24 名在册（动态目录空态）。
 *   D. 逐工具最小用例（真 stub runtime + 合成数据/合成 lccc 镜像，执行器经
 *      runtime HTTP 面全链）：17 项已承载面（cases2/evidence3/skills3/
 *      documents3/attachments1/schedule1/tasks1/conflicts1…含 read_document_
 *      attachment）+ 法规研究 8 直连（search_laws/search_laws_batch/get_law/
 *      get_law_article/get_law_articles_batch/get_law_history/refine_research_
 *      candidates/read_research_record/update_research_record）+ 研究记录
 *      工作流（建→更新→原文自动保存→law_ids 分页 nextOffset→池内重排）。
 *   E. officecli 直连注入：writeConfig 无根 → mcp 段无条目（诚实缺席）；stub
 *      vendor 二进制 → command=[bin,'mcp']+SKIP_UPDATE/NO_AUTO_RESIDENT；
 *      仅 shim → command=[node,officecli.js,'mcp']+ELECTRON_RUN_AS_NODE。
 *
 * 全程合成材料、零外网、零模型配额。探针一律 hermes node22（rig 口径）。
 *
 * Usage: node probes/probe-b3-tools-firstparty.mjs
 */
//
// #165 S6 刷新判定（2026-11-30）：本探针 = 合成旧协议夹具 / 旧委托断链既存红（S2 a68c8ab9
// 删档，断链为 HEAD 既存红，非本步引入；跑红 = 预期历史形态，非产品缺陷）。等价回归面 =
// probe-s2-pi-delegate / probe-s3-serialized-tools / probe-s4-queue-legacy /
// probe-b2-a4-threadops / probe-approvals 已承接（方案 §6.1 行6「保留夹具+等效回归断言」）；
// 档位改一次性 = 手动取证档，不入现役门禁集。本批 27 件判定经实跑逐件定性（红点全为
// ERR_MODULE_NOT_FOUND 旧委托 import / 旧 banner / kernel_folded 旧协议断言，零产品缺陷）。
// @cat:一次性

import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { makeChecks, sleep, spawnRt, waitReady, req, cleanupRt, REPO_ROOT } from './rig.mjs';

const { check, finish } = makeChecks();
const imp = (rel) => import(pathToFileURL(join(REPO_ROOT, 'runtime', 'dist', rel)).href);

/** 合成 lccc 镜像（documents/contents/relations 三 CSV；GB/T 编码口径列名）。
 * 第二条正文 >200 字符——read_research_record 分页面 maxChars 下限 200，只有
 * 超限正文才能真实触发 nextOffset（短正文 = 全文收口，nextOffset=null 合规）。 */
function makeMirror(root) {
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, 'legal_documents.csv'), [
    'WJBS,BT,FWZH,ZDJGMC,GBRQ,SXRQ',
    'LAW00001,合成民法规,合成令第1号,合成制定机关,2020-01-01,2020-06-01',
    'LAW00002,合成合同条例,合成令第2号,合成制定机关,2021-02-02,2021-08-02',
  ].join('\n'), 'utf8');
  const longArticle = '合成的第二条正文：'
    + '当事人一方不履行合同义务或者履行合同义务不符合约定的，应当承担继续履行、采取补救措施或者赔偿损失等违约责任。'.repeat(3)
    + '违约责任由合成方承担。';
  writeFileSync(join(root, 'legal_contents.csv'), [
    'DE_01001,DE_02001,DE_02002',
    'LAW00001,第一条,合成的第一条正文：当事人应当遵循合成原则。',
    `LAW00001,第二条,${longArticle}`,
    'LAW00002,第一条,合成条例第一条：合同编合成条款。',
  ].join('\n'), 'utf8');
  writeFileSync(join(root, 'legal_relations.csv'), [
    'DE_03001,DE_03002,DE_03003,DE_03004',
    'LAW00002,LAW00001,修订,2022-03-03',
  ].join('\n'), 'utf8');
  writeFileSync(join(root, 'legal_sources.csv'), 'DE_04001,DE_04002,DE_04003\n', 'utf8');
  writeFileSync(join(root, 'SHA256SUMS'), '', 'utf8'); // mirror 完整性锚（facets 面 SHA256SUMS 统计依赖）
}

/** 合成技能包（list/read/search_skill_resources 的 root 载体）。 */
function makeSkill(root) {
  mkdirSync(join(root, 'syn-skill', 'resources'), { recursive: true });
  writeFileSync(join(root, 'syn-skill', 'SKILL.md'), '# 合成技能\n\n这是批3-01 探针合成技能包。\n', 'utf8');
  writeFileSync(join(root, 'syn-skill', 'resources', 'notes.md'), '技能资源正文：违约责任要点。\n', 'utf8');
}

async function runTool(def, args, ctx) {
  try {
    return await def.run(args, ctx ?? { threadId: 'thr_probe', mode: 'agent' });
  } catch (err) {
    // MCP server tools/call 的同款收敛：executor 抛 ToolError → isError 输出
    // （探针进程内直调，构造真实 ToolResultIsError 保持 isErr 判定一致）
    const { ToolError, ToolResultIsError } = await imp('tools/tool-result.js');
    if (err instanceof ToolError) return new ToolResultIsError({ error: err.message });
    throw err;
  }
}
const isErr = (out) => out instanceof Object && out.constructor?.name === 'ToolResultIsError';
const unwrap = (out) => (isErr(out) ? out.output : out);

// ===========================================================================
// 主流程：先起带合成镜像的 stub runtime（A/C/D 共用），再分节断言
// ===========================================================================

const FIRST_PARTY = [
  'search_laws', 'search_laws_batch', 'get_law_articles_batch', 'get_law', 'get_law_article', 'get_law_history',
  'refine_research_candidates', 'read_research_record', 'update_research_record',
  'list_cases', 'get_case',
  'list_case_files', 'search_workspace', 'read_case_material',
  'list_skill_resources', 'read_skill_resource', 'search_skill_resources',
  'list_documents', 'get_document', 'search_documents', 'read_document_attachment',
  'list_schedule', 'list_tasks', 'check_party_conflict',
];

// 合成镜像与合成技能树在起服前落盘（runtime 侧 JUSCITE_LAW_MIRROR_ROOT 指向
// 镜像；技能树由本进程 JUSCITE_SKILL_ROOTS 指向——执行器在探针进程内直调）。
const MIRROR_DIR = join(tmpdir(), `juscite-b3fp-mirror-${process.pid}`);
const SKILL_TREE = join(tmpdir(), `juscite-b3fp-${process.pid}-skills`);
const rtDataDir = join(tmpdir(), `juscite-b3fp-${process.pid}-rtdata`);
mkdirSync(rtDataDir, { recursive: true });
makeMirror(MIRROR_DIR);
makeSkill(SKILL_TREE);

const PORT = 18931;
let rt = spawnRt({ port: PORT, extraEnv: { JUSCITE_LAW_MIRROR_ROOT: MIRROR_DIR, JUSCITE_SKILL_ROOTS: SKILL_TREE, JUSCITE_NATIVE_SKILL_ROOTS: SKILL_TREE, JUSCITE_DATA_DIR: rtDataDir } });
if (!(await waitReady(rt, 90000))) {
    // 2026-11-24 #103 批注：就绪窗口 15s→90s（家族口径同 probe-host-route-table/b2-a4）——DSH 池 12 包首启 staging（knowledge vendor 树 7,575 文件 cpSync）在慢速盘/AV 节流下实测 >90s，冷启动就绪超窗假红，断言面零弱化。
  await sleep(3000); // port-conflict discipline: wait 3s, retry once
  cleanupRt(rt);
  rt = spawnRt({ port: PORT, extraEnv: { JUSCITE_LAW_MIRROR_ROOT: MIRROR_DIR, JUSCITE_SKILL_ROOTS: SKILL_TREE, JUSCITE_NATIVE_SKILL_ROOTS: SKILL_TREE, JUSCITE_DATA_DIR: rtDataDir } });
  if (!(await waitReady(rt, 90000))) {
    console.error(`FAIL: runtime not ready on port ${PORT} (stderr tail: ${rt.stderr.slice(-300)})`);
    process.exit(finish('probe-b3-tools-firstparty'));
  }
}
// 日程待办域搬迁（2026-11-25）：池挂载=listen 后异步装配（serve-entry void
// mountFromManifest 既有时序，JUSCITE_READY ≠ 池挂载完成）——D 段种子首打插件
// 承接面路由（butler=装配序第 11 包，位于 knowledge 多秒 staging 之后；D18
// schedule-links=第 6 包先行命中但 D20 butler 落入装配窗 404）。就绪门=轮询
// butler /state 至 200（其前 10 包全到位；末位 viz 零 HTTP 面）——增强非弱化。
{
  let poolMounted = false;
  for (let i = 0; i < 240 && !poolMounted; i += 1) {
    try {
      const st = await req(rt, '/v1/dsh/plugin-api/api/juscite-butler/state');
      poolMounted = st.status === 200;
    } catch { /* 未就绪继续轮询 */ }
    if (!poolMounted) await sleep(250);
  }
  const poolOk = check('boot/pool-mounted', 'DSH 池异步装配完成（butler /state → 200；装配序第 11 包到位=其前全到位）', poolMounted);
  if (!poolOk) { cleanupRt(rt); process.exit(finish('probe-b3-tools-firstparty')); }
}

// ---- A. 具名放行表（stub face） ----
{
  const tools = await req(rt, '/v1/runtime/tools');
  const al = tools.json?.allowList;
  check('A1', '/v1/runtime/tools allowList.firstParty = 24 个 EXACT 名（named-exact 家族键，批3-01 注册面）',
    tools.status === 200 && Array.isArray(al?.firstParty) && al.firstParty.length === 24
      && FIRST_PARTY.every((name) => al.firstParty.includes(name)),
    `status=${tools.status} n=${al?.firstParty?.length}`);
  check('A2', 'allowList.officecli = officecli 双 id（二进制 server 内核直连的 EXACT id，批3-01）',
    Array.isArray(al?.officecli) && al.officecli.length === 2 && al.officecli.includes('officecli_officecli') && al.officecli.includes('officecli'),
    JSON.stringify(al?.officecli));
  // 文书域搬迁（2026-11-25）：legal 家族键 11→8（三文书工具迁 docs DSH 插件
  // EXACT-NAME，静态 FIRST_PARTY 表出册；放行面随池挂载动态出线=probe-122-model-outlet B1 守卫）。
  check('A3', '既有家族键零回归（legal=4 / gui=8 / knowledge=2 幸存者（原 14，#120 知识库清退后仅存外部法源+写作风格）/ named-exact kind 不变；legal 11→8→4=文书域搬迁三件+技能域搬迁四件先后出册，放行随池 EXACT-NAME 动态面）',
    al?.kind === 'named-exact' && al.legal?.length === 4 && al.gui?.length === 8 && al.knowledge?.length === 2,
    `kind=${al?.kind} legal=${al?.legal?.length} gui=${al?.gui?.length} knowledge=${al?.knowledge?.length}`);
}

// ---- B. 既有链 policy 劈分 + context ladder（编译产物直 import） ----
try {
  const allowlist = await imp('server/tool-allowlist.js');
  const guiTools = await imp('server/gui-tools.js');
  check('B1', 'toolPolicyFace：只读 23 名 under on-request = whitelist-fallback（auto 豁免过 park）',
    FIRST_PARTY.filter((n) => n !== 'update_research_record')
      .every((n) => allowlist.toolPolicyFace(n, 'on-request') === 'whitelist-fallback'),
    JSON.stringify(FIRST_PARTY.filter((n) => n !== 'update_research_record').filter((n) => allowlist.toolPolicyFace(n, 'on-request') !== 'whitelist-fallback')));
  check('B2', 'toolPolicyFace：update_research_record under on-request = approval-gate（持久化研究记录 park）；under untrusted = approval-gate',
    allowlist.toolPolicyFace('update_research_record', 'on-request') === 'approval-gate'
      && allowlist.toolPolicyFace('update_research_record', 'untrusted') === 'approval-gate');
  check('B3', 'toolPolicyFace：officecli 双 id under on-request = approval-gate（写 Office 文档不开 auto）',
    allowlist.toolPolicyFace('officecli_officecli', 'on-request') === 'approval-gate'
      && allowlist.toolPolicyFace('officecli', 'on-request') === 'approval-gate');
  check('B4', 'context ladder：24 名裸名与 juscite-gui_ 前缀名都解析（exact-tool record 梯子收录）',
    FIRST_PARTY.every((n) => guiTools.mcpContextToolNameOf(n) === n && guiTools.mcpContextToolNameOf(`juscite-gui_${n}`) === n));
  check('B5', '前缀猜测不放行回归：pkulaw-search / mcp_lawsrc_alpha / evil_load_skill 仍 denied',
    allowlist.isAllowedToolId('pkulaw-search') === false
      && allowlist.isAllowedToolId('mcp_lawsrc_alpha_search') === false
      && allowlist.isAllowedToolId('evil_load_skill') === false);
} catch (err) {
  check('B0', '编译产物 import（server/tool-allowlist.js + gui-tools.js）', false, String(err));
}

// ---- C. MCP stdio tools/list：24 名在册 ----
{
  const mcp = spawn(process.execPath, [join(REPO_ROOT, 'runtime', 'dist', 'tools', 'mcp-server.js')], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', JUSCITE_RUNTIME_URL: rt.base, JUSCITE_RUNTIME_TOKEN: rt.token },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let buf = '';
  const pending = new Map();
  let nextId = 1;
  mcp.stdout.on('data', (d) => {
    buf += String(d);
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line);
        if (msg.id !== undefined && pending.has(msg.id)) {
          pending.get(msg.id)(msg);
          pending.delete(msg.id);
        }
      } catch { /* protocol noise */ }
    }
  });
  mcp.stderr.on('data', () => { /* server logs */ });
  const rpc = (method, params) => new Promise((resolveRpc) => {
    const id = nextId++;
    pending.set(id, resolveRpc);
    mcp.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) })}\n`);
  });
  try {
    await rpc('initialize', { protocolVersion: '2024-11-05' });
    const listed = await rpc('tools/list', {});
    const names = (listed.result?.tools ?? []).map((t) => t.name);
    check('C1', `tools/list 裸名 24 个在册（server 端无前缀；实答 ${names.length} 工具）`,
      FIRST_PARTY.every((n) => names.includes(n)),
      `missing=${JSON.stringify(FIRST_PARTY.filter((n) => !names.includes(n)))}`);
    const searchLaws = (listed.result?.tools ?? []).find((t) => t.name === 'search_laws');
    check('C2', 'search_laws 定义面：inputSchema.required=[query] + 描述含「不得编造」纪律（engine 参照口径）',
      JSON.stringify(searchLaws?.inputSchema?.required) === JSON.stringify(['query']) && /不得编造/.test(String(searchLaws?.description)));
    const unknown = await rpc('tools/call', { name: 'totally_unknown_tool', arguments: {} });
    check('C3', '未知工具名 → -32602 具名拒绝（不在册即拒，零猜测）', unknown.error?.code === -32602, JSON.stringify(unknown.error ?? {}));
  } finally {
    mcp.kill();
  }
}

// ---- D. 逐工具最小用例（真 stub runtime + 合成数据，执行器全链） ----
try {
  // runtime-face 在模块加载期读 env（RUNTIME_URL 顶层 const）——必须先指本
  // stub runtime 再 import 执行器（工具面同一 Bearer token 口径）
  process.env.JUSCITE_RUNTIME_URL = rt.base;
  process.env.JUSCITE_RUNTIME_TOKEN = rt.token;
  const fp = await imp('tools/firstparty-tools.js');
  const defs = new Map(fp.FIRST_PARTY_TOOL_DEFS.map((d) => [d.name, d]));
  check('D0', 'FIRST_PARTY_TOOL_DEFS = 24 条且与 gui-tools 名单逐名一致', fp.FIRST_PARTY_TOOL_DEFS.length === 24
    && FIRST_PARTY.every((n) => defs.has(n)));

  // --- cases 族（2） ---
  const seeded = await req(rt, '/v1/dsh/plugin-api/api/juscite-cases/cases', { method: 'POST', body: { title: '合成案件-批3-01', party: '合成当事人' } });
  const caseId = seeded.json?.id;
  check('D1', '种子案件在位（POST cases 落库回 id）', seeded.status === 200 && Boolean(caseId), `status=${seeded.status}`);
  const listCases = unwrap(await runTool(defs.get('list_cases'), { limit: 10 }));
  check('D2', 'list_cases 最小用例：cases 数组含合成案件', Array.isArray(listCases?.cases) && listCases.cases.some((c) => c.id === caseId));
  const getCase = unwrap(await runTool(defs.get('get_case'), { caseId }));
  check('D3', 'get_case 最小用例：单案标题命中', getCase?.title === '合成案件-批3-01');

  // --- evidence 族（3）——#124 案件域搬迁批1a（2026-11-25）种子经 cases DSH 插件
  // 承接面落料（原 runtime /v1/juscite.evidence.board/* 行已退役）---
  const material = join(tmpdir(), `juscite-b3fp-${process.pid}-material.txt`);
  writeFileSync(material, '合成证据材料正文：借条原件扫描件文本。', 'utf8');
  const ev = await req(rt, '/v1/dsh/plugin-api/api/juscite-cases/evidence', { method: 'POST', body: { caseId, name: '借条扫描件.txt', fromPath: material } });
  const evidenceId = ev.json?.id;
  await req(rt, `/v1/dsh/plugin-api/api/juscite-cases/evidence/text`, { method: 'POST', body: { evidenceId, text: '借条原件：今借到人民币壹万元整，合成探针材料。' } });
  check('D4', '种子证据+全文在位（cases 插件承接面）', ev.status < 300 && Boolean(evidenceId), `status=${ev.status}`);
  const listFiles = unwrap(await runTool(defs.get('list_case_files'), { caseId }));
  check('D5', 'list_case_files 最小用例：证据清单含种子件', Array.isArray(listFiles?.evidence) && listFiles.evidence.some((e) => e.id === evidenceId));
  const searchWs = unwrap(await runTool(defs.get('search_workspace'), { query: '借条' }));
  check('D6', 'search_workspace 最小用例：全文检索命中种子件（hit 形状 {evidence,snippet}）', Array.isArray(searchWs?.hits) && searchWs.hits.some((h) => h.evidence?.id === evidenceId));
  const readMaterial = unwrap(await runTool(defs.get('read_case_material'), { evidenceId }));
  check('D7', 'read_case_material 最小用例：全文逐字含登记文本', String(readMaterial?.text ?? '').includes('今借到人民币壹万元整'));

  // --- skills 族（3；技能域搬迁 2026-11-25：执行器重锚 skills DSH 插件承接面
  // /api/juscite-skills-catalog/resources*（插件在 rt 内以 JUSCITE_SKILL_ROOTS
  // 发现合成树；工具名/参数/响应形状零变，软错误 isError 面逐字保持）） ---
  const listRes = unwrap(await runTool(defs.get('list_skill_resources'), { skillId: 'syn-skill' }));
  check('D8', 'list_skill_resources 最小用例：合成技能资源树含 SKILL.md 与 resources/notes.md',
    Array.isArray(listRes?.files) && listRes.files.includes('SKILL.md') && listRes.files.includes('resources/notes.md'), JSON.stringify(listRes?.files));
  const readRes = unwrap(await runTool(defs.get('read_skill_resource'), { skillId: 'syn-skill', path: 'resources/notes.md' }));
  check('D9', 'read_skill_resource 最小用例：资源正文逐字', String(readRes?.content ?? '').includes('违约责任要点'));
  const escapeRaw = await runTool(defs.get('read_skill_resource'), { skillId: 'syn-skill', path: '../../outside.txt' });
  check('D10', 'read_skill_resource 逃逸路径具名 isError（resolveUnderRoot 外边界）', isErr(escapeRaw) && /escapes/.test(String(unwrap(escapeRaw)?.error)));
  const searchRes = unwrap(await runTool(defs.get('search_skill_resources'), { skillId: 'syn-skill', query: '违约责任' }));
  check('D11', 'search_skill_resources 最小用例：子串命中 notes.md', Array.isArray(searchRes?.hits) && searchRes.hits.some((h) => h.path === 'resources/notes.md'));
  delete process.env.JUSCITE_SKILL_ROOTS;

  // --- documents 族（3） ---
  // 文书域搬迁（2026-11-25）：种子文书改经 docs DSH 插件承接面
  // /v1/dsh/plugin-api/api/juscite-docs/shelf/documents（旧 runtime 路由退役）。
  const doc = await req(rt, '/v1/dsh/plugin-api/api/juscite-docs/shelf/documents', { method: 'POST', body: { title: '合成起诉状', content: '合成起诉状正文：请求判令偿还借款。' } });
  const documentId = doc.json?.id;
  check('D12', '种子文书在位', doc.status < 300 && Boolean(documentId), `status=${doc.status}`);
  const listDocs = unwrap(await runTool(defs.get('list_documents'), {}));
  check('D13', 'list_documents 最小用例：清单含种子文书', Array.isArray(listDocs?.documents) && listDocs.documents.some((d) => d.id === documentId));
  const getDoc = unwrap(await runTool(defs.get('get_document'), { documentId }));
  check('D14', 'get_document 最小用例：正文逐字', String(getDoc?.content ?? '').includes('请求判令偿还借款'));
  const searchDocs = unwrap(await runTool(defs.get('search_documents'), { query: '起诉状' }));
  check('D15', 'search_documents 最小用例：命中种子文书', Array.isArray(searchDocs?.documents) && searchDocs.documents.some((d) => d.id === documentId));

  // --- attachments（1） ---
  const att = await req(rt, '/v1/attachments', { method: 'POST', body: { name: '合成附件.txt', dataBase64: Buffer.from('合成附件正文内容', 'utf8').toString('base64') } });
  const attachmentId = att.json?.attachment?.id;
  check('D16', '种子附件在位（无作用域绑定 = 任意 scope 可读）', att.status < 300 && Boolean(attachmentId), `status=${att.status}`);
  const readAtt = unwrap(await runTool(defs.get('read_document_attachment'), { attachmentId }, { threadId: 'thr_probe', mode: 'agent' }));
  check('D17', 'read_document_attachment 最小用例：dataBase64 解码逐字', Buffer.from(String(readAtt?.dataBase64 ?? ''), 'base64').toString('utf8') === '合成附件正文内容');

  // --- schedule / tasks / conflicts（3） ---
  // 日程待办域搬迁（2026-11-25）：种子改经插件承接面（schedule-links board 双面
  // / butler tasks 双面，经 plugin-api 分派行）——list_schedule/list_tasks 两工具
  // 执行面已重锚同两承接面（工具名/参数/响应形状零变）。
  const event = await req(rt, '/v1/dsh/plugin-api/api/juscite-schedule-links/events', { method: 'POST', body: { title: '合成庭审日程', start: new Date(Date.now() + 86400000).toISOString() } });
  check('D18', '种子日程在位', event.status < 300, `status=${event.status}`);
  const listSchedule = unwrap(await runTool(defs.get('list_schedule'), { limit: 20 }));
  check('D19', 'list_schedule 最小用例：事件含种子标题', Array.isArray(listSchedule?.events) && listSchedule.events.some((e) => e.title === '合成庭审日程'));
  const task = await req(rt, '/v1/dsh/plugin-api/api/juscite-butler/tasks', { method: 'POST', body: { title: '合成待办：递交答辩状' } });
  check('D20', '种子待办在位', task.status < 300, `status=${task.status}`);
  const listTasks = unwrap(await runTool(defs.get('list_tasks'), {}));
  check('D21', 'list_tasks 最小用例：待办含种子标题', Array.isArray(listTasks?.tasks) && listTasks.tasks.some((t) => String(t.title).includes('递交答辩状')));
  const conflict = unwrap(await runTool(defs.get('check_party_conflict'), { partyName: '合成对方当事人' }));
  check('D22', 'check_party_conflict 最小用例：核查记录落台账且 hit 如实 false（无客户档案hook=零命中）',
    Boolean(conflict?.check?.id) && conflict?.hit === false, JSON.stringify(conflict?.check ?? conflict));

  // --- 法规/研究域 8 直连（合成 lccc 镜像） ---
  const searchLaws = unwrap(await runTool(defs.get('search_laws'), { query: '违约责任', limit: 5 }));
  check('D23', 'search_laws 直连：命中合成条文且 face 形状（q/scope=articles/articles）',
    searchLaws?.q === '违约责任' && searchLaws?.scope === 'articles' && Array.isArray(searchLaws?.articles) && searchLaws.articles.some((a) => a.wjbs === 'LAW00001'),
    JSON.stringify(searchLaws?.articles ?? searchLaws));
  const searchLawsDocs = unwrap(await runTool(defs.get('search_laws'), { query: '合成民法规', scope: 'documents' }));
  check('D24', 'search_laws scope=documents：标题命中 LAW00001',
    Array.isArray(searchLawsDocs?.items) && searchLawsDocs.items.some((d) => d.WJBS === 'LAW00001'));
  const batch = unwrap(await runTool(defs.get('search_laws_batch'), { queries: ['违约责任', '合同'], limit: 3 }));
  check('D25', 'search_laws_batch 直连：两词各自命中且形状 {query,count,documents,articles}',
    Array.isArray(batch?.results) && batch.results.length === 2 && batch.results.every((r) => r.query && Array.isArray(r.articles)));
  const getLaw = unwrap(await runTool(defs.get('get_law'), { lawId: '合成合同条例' }));
  check('D26', 'get_law 直连：标题精确等值定位（documents/:id face）', getLaw?.WJBS === 'LAW00002' && getLaw?.BT === '合成合同条例');
  const article = unwrap(await runTool(defs.get('get_law_article'), { lawId: '合成民法规', articleNo: '第二条' }));
  check('D27', 'get_law_article 直连：条号全文逐字（WJBS/标题双匹配路由）',
    article?.WJBS === 'LAW00001' && String(article?.articles?.[0]?.text ?? '').includes('违约责任由合成方承担'),
    JSON.stringify(article?.articles ?? article));
  const articlesBatch = unwrap(await runTool(defs.get('get_law_articles_batch'), { lawId: 'LAW00001', articleNos: ['第一条', '第二条', '第三条'] }));
  check('D28', 'get_law_articles_batch 直连：命中 2 条 + missing 如实报「第三条」（不编造）',
    articlesBatch?.articles?.length === 2 && Array.isArray(articlesBatch?.missing) && articlesBatch.missing.includes('第三条'),
    JSON.stringify(articlesBatch?.missing));
  const history = unwrap(await runTool(defs.get('get_law_history'), { lawId: 'LAW00001' }));
  check('D29', 'get_law_history 直连：relations 行命中（任意单元格含 WJBS 口径）+ 具名 note',
    history?.count === 1 && history?.relations?.[0]?.DE_03001 === 'LAW00002' && String(history?.note ?? '').includes('GB/T 数据元语义不猜测'));

  // --- 研究记录工作流（3 工具联动） ---
  const created = unwrap(await runTool(defs.get('update_research_record'), { title: '合成研究', question: '合成案件的法律依据是什么？' }));
  const recordId = created?.record?.id ?? created?.id;
  check('D30', 'update_research_record（无 recordId + title/question）= 新建记录（rr_ id + question 落档）',
    typeof recordId === 'string' && recordId.startsWith('rr_') && (created?.record?.question ?? created?.question) === '合成案件的法律依据是什么？',
    JSON.stringify(created?.record ?? created));
  const patched = unwrap(await runTool(defs.get('update_research_record'), {
    recordId,
    issues: ['借款合同是否成立'],
    plan: ['检索违约责任条文', '读取合同编全文'],
    notes: [{ at: new Date().toISOString(), text: '首轮检索完成' }],
    candidates: [
      { lawId: 'LAW00001', title: '合成民法规', status: 'unread', savedAt: new Date().toISOString() },
      { lawId: 'LAW00002', title: '合成合同条例', status: 'unread', savedAt: new Date().toISOString() },
    ],
  }));
  const patchedRec = patched?.record ?? patched; // face 直返记录本体
  check('D31', 'update_research_record patch：争点/计划/候选池整组替换落档',
    Array.isArray(patchedRec?.issues) && patchedRec.issues[0] === '借款合同是否成立' && patchedRec.candidates?.length === 2,
    JSON.stringify(patchedRec?.issues ?? patchedRec));
  const immutable = await runTool(defs.get('update_research_record'), { recordId, question: '试图改原始问题' });
  check('D32', '原始问题不可改写：question patch 具名拒绝（isError + immutable 语义）',
    isErr(immutable) && /immutable/.test(String(unwrap(immutable)?.error ?? '')), JSON.stringify(unwrap(immutable)));
  // D33 存第二条（含违约词）——D36 池内重排的评分素材
  const saved = unwrap(await runTool(defs.get('get_law_article'), { lawId: '合成民法规', articleNo: '第二条', recordId }));
  check('D33', 'get_law_article(recordId)：原文自动存入研究记录（passagesPatch→savePassages；无 passageSaveError）',
    saved?.WJBS === 'LAW00001' && saved?.passageSaveError === undefined);
  const paged = unwrap(await runTool(defs.get('read_research_record'), { recordId, lawIds: ['LAW00001'], maxChars: 40 }));
  check('D34', 'read_research_record 分页：law_ids 过滤 + maxChars 预算 + nextOffset 非空 = 非全文',
    paged?.lawIds?.includes('LAW00001') && String(paged?.content ?? '').includes('合成的第二条正文') && typeof paged?.nextOffset === 'number' && paged.nextOffset > 0,
    `nextOffset=${paged?.nextOffset}`);
  const resumed = unwrap(await runTool(defs.get('read_research_record'), { recordId, lawIds: ['LAW00001'], maxChars: 200, offset: paged.nextOffset }));
  check('D35', 'read_research_record 续页：offset 恢复读完余尾（nextOffset 空 = 全文收口，totalChars 前后一致）',
    resumed?.nextOffset === null && resumed?.totalChars === paged?.totalChars && (paged?.totalChars ?? 0) > 200 && String(resumed?.content ?? '').length === (paged?.totalChars ?? 0) - paged.nextOffset,
    `nextOffset=${resumed?.nextOffset} totalChars=${resumed?.totalChars} len=${String(resumed?.content ?? '').length}`);
  const refined = unwrap(await runTool(defs.get('refine_research_candidates'), { recordId, queries: ['违约'], topK: 5 }));
  check('D36', 'refine_research_candidates 直连：池内重排——LAW00001（已存正文含违约词）评分居首且 poolSize=2',
    refined?.poolSize === 2 && refined?.ranked?.[0]?.lawId === 'LAW00001' && refined.ranked[0].score > 0,
    JSON.stringify(refined?.ranked ?? refined));

  // --- law-library 零回归（既有 faces 在新路由共存后原样） ---
  const search = await req(rt, `/v1/juscite.law.library/search?q=${encodeURIComponent('合成民法规')}&limit=5`);
  check('D37', 'law-library /search 零回归：documents 命中形状（header/limit/note 原样）',
    search.status === 200 && search.json?.scope === 'documents' && Array.isArray(search.json?.items) && search.json.items.some((d) => d.WJBS === 'LAW00001'));
  const facets = await req(rt, '/v1/juscite.law.library/facets');
  check('D38', 'law-library /facets 零回归：分面聚合形状（statusNote 具名缺省注记原样）',
    facets.status === 200 && typeof facets.json?.statusNote === 'string' && facets.json.statusNote.includes('效力状态'));
  const docById = await req(rt, '/v1/juscite.law.library/documents/LAW00001');
  check('D39', 'law-library /documents/:id 零回归：WJBS 定位原样', docById.status === 200 && docById.json?.WJBS === 'LAW00001');
  const badKey = await req(rt, `/v1/juscite.law.library/documents/${encodeURIComponent('不存在的法规')}/articles`);
  check('D40', 'articles 路由 fail-closed：未知法规具名 404（不猜）', badKey.status === 404, `status=${badKey.status}`);
} catch (err) {
  check('D-EXC', 'D 组执行器全链无未捕获异常', false, String(err?.stack ?? err).slice(0, 400));
}

cleanupRt(rt);

// ===========================================================================
// E. officecli 直连注入（writeConfig；probe-b2-a6 同款 compiled-class 直调）
// ===========================================================================
try {
  const { OpencodeSidecar, officecliMcpEntry } = await imp('delegate/opencode-runtime.js');
  const run = (envRoot) => {
    const dir = mkdtempSync(join(tmpdir(), 'juscite-b3fp-cfg-'));
    const prev = process.env.JUSCITE_OFFICECLI_ROOT;
    if (envRoot === undefined) delete process.env.JUSCITE_OFFICECLI_ROOT;
    else process.env.JUSCITE_OFFICECLI_ROOT = envRoot;
    try {
      const sc = new OpencodeSidecar({
        dataDir: dir, binPath: 'X:/nonexistent/opencode.exe',
        providerBaseUrl: 'http://127.0.0.1:1', providerApiKey: 'k', providerName: 'zhipu', model: 'm',
      });
      const cfgPath = join(dir, 'opencode.json');
      sc.writeConfig(cfgPath); // private-at-TS, runtime-reachable on the compiled class
      return { cfg: JSON.parse(readFileSync(cfgPath, 'utf8')), dir };
    } finally {
      if (prev === undefined) delete process.env.JUSCITE_OFFICECLI_ROOT;
      else process.env.JUSCITE_OFFICECLI_ROOT = prev;
    }
  };

  const none = run(undefined);
  check('E1', 'officecli 诚实缺席：包根不存在 → opencode.json mcp 段无 officecli 条目（绝不注死 server）',
    none.cfg.mcp?.officecli === undefined, JSON.stringify(Object.keys(none.cfg.mcp ?? {})));
  rmSync(none.dir, { recursive: true, force: true });

  const binDir = mkdtempSync(join(tmpdir(), 'juscite-b3fp-officecli-'));
  const vendorDir = join(binDir, 'vendor');
  mkdirSync(vendorDir, { recursive: true });
  const stubBin = join(vendorDir, process.platform === 'win32' ? 'officecli.exe' : 'officecli');
  writeFileSync(stubBin, 'stub binary payload (synthetic)\n', 'utf8');
  const withBin = run(binDir);
  check('E2', '二进制在场 → officecli 条目：type local + command=[vendor 二进制, mcp] + SKIP_UPDATE/NO_AUTO_RESIDENT + timeout 30000（技术储备原型 buildOfficeCliJusciteMcpServer 形状）',
    withBin.cfg.mcp?.officecli?.type === 'local'
      && JSON.stringify(withBin.cfg.mcp.officecli.command) === JSON.stringify([stubBin, 'mcp'])
      && withBin.cfg.mcp.officecli.environment?.OFFICECLI_SKIP_UPDATE === '1'
      && withBin.cfg.mcp.officecli.environment?.OFFICECLI_NO_AUTO_RESIDENT === '1'
      && withBin.cfg.mcp.officecli.enabled === true && withBin.cfg.mcp.officecli.timeout === 30000,
    JSON.stringify(withBin.cfg.mcp?.officecli));
  rmSync(withBin.dir, { recursive: true, force: true });
  rmSync(binDir, { recursive: true, force: true });

  const shimDir = mkdtempSync(join(tmpdir(), 'juscite-b3fp-officecli-shim-'));
  const shimPath = join(shimDir, 'officecli.js');
  writeFileSync(shimPath, '// stub shim (synthetic)\n', 'utf8');
  const withShim = run(shimDir);
  check('E3', '仅 shim 在场 → command=[execPath, officecli.js, mcp] + ELECTRON_RUN_AS_NODE（技术储备原型 fallback 分支）',
    withShim.cfg.mcp?.officecli?.type === 'local'
      && withShim.cfg.mcp.officecli.command[1] === shimPath && withShim.cfg.mcp.officecli.command[2] === 'mcp'
      && withShim.cfg.mcp.officecli.environment?.ELECTRON_RUN_AS_NODE === '1',
    JSON.stringify(withShim.cfg.mcp?.officecli));
  rmSync(withShim.dir, { recursive: true, force: true });
  rmSync(shimDir, { recursive: true, force: true });

  const autoEntry = officecliMcpEntry();
  check('E4', 'officecliMcpEntry 直调：无 env 且 runtime/node_modules 无包 → {}（空展开，mcp 段零污染）',
    autoEntry && typeof autoEntry === 'object' && Object.keys(autoEntry).length === 0,
    JSON.stringify(autoEntry));
} catch (err) {
  check('E-EXC', 'E 组 writeConfig 无未捕获异常', false, String(err?.stack ?? err).slice(0, 400));
}

try { rmSync(MIRROR_DIR, { recursive: true, force: true }); } catch { /* handle lag */ }
try { rmSync(SKILL_TREE, { recursive: true, force: true }); } catch { /* handle lag */ }
process.exit(finish('probe-b3-tools-firstparty'));
