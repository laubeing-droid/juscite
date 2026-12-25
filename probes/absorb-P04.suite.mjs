/** P04 组吸收套件：每个施工包一段，按登记顺序跑；整组跑法 node probes/absorb-run.mjs P04。 */
import { section } from './absorb-suite.mjs';
// 各施工包在文件末尾追加一段：section('<包号>', '<标题>', async () => { ... });

section('P04-W51', '系统级小口：托盘常驻未读计数、MCP HTTP 传输体积防护、多栏并答对照视图', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs');
  const { default: assert } = await import('node:assert/strict');
  const { createServer } = await import('node:http');
  const { readFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { normalizeMcpServer } = await import('../runtime/dist/mcp/config.js');
  const { boundedMcpFetch, DEFAULT_MCP_MAX_RESPONSE_BYTES } = await import('../runtime/dist/mcp/provider.js');

  const rig = await absorbRig({ plugins: ['schedule-links'] });
  let server;
  try {
    // 1. config 去掉 maxResponseBytes 或填非法值后回到默认 undefined (=2MiB)
    const baseCfg = { transport: 'streamable-http', url: 'http://127.0.0.1:9999/mcp' };
    assert.equal(normalizeMcpServer('s0', baseCfg).maxResponseBytes, undefined);
    assert.equal(normalizeMcpServer('s1', { ...baseCfg, maxResponseBytes: 0 }).maxResponseBytes, undefined);
    assert.equal(normalizeMcpServer('s2', { ...baseCfg, maxResponseBytes: -1024 }).maxResponseBytes, undefined);
    assert.equal(normalizeMcpServer('s3', { ...baseCfg, maxResponseBytes: 12.5 }).maxResponseBytes, undefined);
    assert.equal(normalizeMcpServer('s4', { ...baseCfg, maxResponseBytes: '2048' }).maxResponseBytes, undefined);
    assert.equal(normalizeMcpServer('s5', { ...baseCfg, maxResponseBytes: 4096 }).maxResponseBytes, 4096);
    assert.equal(DEFAULT_MCP_MAX_RESPONSE_BYTES, 2 * 1024 * 1024);

    // 2. 本地假 MCP HTTP 服务器 5 场景断言
    let hit429 = 0;
    server = createServer((req, res) => {
      if (req.url === '/ok-1m') {
        res.writeHead(200, { 'content-type': 'application/json' });
        const payload = JSON.stringify({ ok: true, pad: 'a'.repeat(1024 * 1024) });
        res.end(payload);
        return;
      }
      if (req.url === '/too-large-8m') {
        res.writeHead(200, { 'content-type': 'application/json' });
        const chunk = Buffer.alloc(256 * 1024, 0x61);
        let sent = 0;
        const pump = () => {
          while (sent < 32 && !res.destroyed) {
            sent += 1;
            if (!res.write(chunk)) {
              res.once('drain', pump);
              return;
            }
          }
          if (!res.destroyed) res.end();
        };
        pump();
        return;
      }
      if (req.url === '/sse-long-stream') {
        res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' });
        // 3000 events * ~100 bytes > 2.5MiB total, with UTF-8 Chinese + CRLF split across chunks
        const eventBody = 'data: ' + '法'.repeat(28) + '1234567890\r';
        const tail = '\n\r\n';
        for (let i = 0; i < 28000; i++) {
          res.write(eventBody);
          res.write(tail);
        }
        res.end();
        return;
      }
      if (req.url === '/sse-single-3m') {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write('data: ');
        const chunk = Buffer.alloc(256 * 1024, 0x78);
        for (let i = 0; i < 12; i++) {
          if (res.destroyed) break;
          res.write(chunk);
        }
        if (!res.destroyed) res.end('\n\n');
        return;
      }
      if (req.url === '/rate-limit') {
        hit429 += 1;
        res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '17' });
        res.end(JSON.stringify({ error: 'rate_limited' }));
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;
    const bFetch = boundedMcpFetch(DEFAULT_MCP_MAX_RESPONSE_BYTES);

    // 2a. 正常 1MiB JSON 通过
    const okRes = await bFetch(`${baseUrl}/ok-1m`);
    assert.equal(okRes.status, 200);
    const okJson = await okRes.json();
    assert.equal(okJson.ok, true);

    // 2b. 8MiB JSON 在读流中超 2MiB 即中断并具名 mcp_response_too_large
    const largeRes = await bFetch(`${baseUrl}/too-large-8m`);
    await assert.rejects(
      () => largeRes.text(),
      (err) => err && (err.code === 'mcp_response_too_large' || String(err.message).includes('mcp_response_too_large'))
    );

    // 2c. 常驻 SSE 流每事件 ~100B 总量 > 2.5MiB 不被误杀，且中文 UTF-8 + CRLF 跨 chunk 准确
    const sseLongRes = await bFetch(`${baseUrl}/sse-long-stream`);
    assert.equal(sseLongRes.status, 200);
    const sseLongText = await sseLongRes.text();
    assert.ok(Buffer.byteLength(sseLongText, 'utf8') > DEFAULT_MCP_MAX_RESPONSE_BYTES);

    // 2d. 单 SSE 事件 3MiB 超 2MiB 中断
    const sseBigRes = await bFetch(`${baseUrl}/sse-single-3m`);
    await assert.rejects(
      () => sseBigRes.text(),
      (err) => err && (err.code === 'mcp_response_too_large' || String(err.message).includes('mcp_response_too_large'))
    );

    // 2e. 429 + Retry-After 保留状态与头，不自动重放
    const rlRes = await bFetch(`${baseUrl}/rate-limit`);
    assert.equal(rlRes.status, 429);
    assert.equal(rlRes.headers.get('retry-after'), '17');
    assert.equal(hit429, 1);

    // 3. 托盘状态模块与多栏并答常量静态/契约核对
    const traySrc = readFileSync(join(process.cwd(), 'shell-source/src/main/tray-status.ts'), 'utf8');
    assert.ok(traySrc.includes('buildTrayTooltip') && traySrc.includes('stopFlash') && traySrc.includes('toggleFlash') && traySrc.includes('syncTrayState') && traySrc.includes('disposeTrayStatus'));
    assert.ok(traySrc.includes("platform !== 'darwin'"));

    const sideActionsSrc = readFileSync(join(process.cwd(), 'shell-source/src/renderer/src/store/chat-store-side-actions.ts'), 'utf8');
    assert.ok(sideActionsSrc.includes('export const MAX_ANSWERS = 5'));
    assert.ok(sideActionsSrc.includes('spawnComparisonPanel'));
    assert.ok(sideActionsSrc.includes('stopComparisonLane'));
    assert.ok(sideActionsSrc.includes('adoptComparisonLane'));

    // 4. 迁移守卫与无 Alembic/PostgreSQL 痕迹核对（schedule-links 插件健康挂载）
    const scheduleSrc = readFileSync(join(process.cwd(), 'plugins/dsh-engine/schedule-links/client/schedule-client-source.js'), 'utf8');
    assert.ok(!/alembic|postgresql/i.test(scheduleSrc));
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    await rig.close();
  }
});

section('P04-W01', '合同审查主链增强：创建策略与幂等、段落锚定、长文分节、恢复与新鲜度', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs');
  const { default: assert } = await import('node:assert/strict');
  const { readFileSync } = await import('node:fs');
  const { join } = await import('node:path');

  // —— 纯函数直 import 真插件模块（junction→runtime/dsh-shims 使裸导入可解析）——
  const reviewModule = await import('../plugins/dsh-engine/cases/contract-reviews.js');
  // A0002：normalizeContractStrategy 非法 reviewScale 回 balanced 并保留原值；合法直通、代表方 trim
  const badStrategyUnit = reviewModule.normalizeContractStrategy({ reviewScale: 'turbo' });
  assert.equal(badStrategyUnit.reviewScale, 'balanced');
  assert.equal(badStrategyUnit.reviewScaleRaw, 'turbo');
  assert.deepEqual(reviewModule.normalizeContractStrategy({ reviewScale: 'strict', ourPartyLabel: ' 甲方 ' }), { reviewScale: 'strict', ourPartyLabel: '甲方' });
  // A0002：commitReviewInputs 恰好一主文件/primaryIndex 指主文件/参照不可同 id/替换后旧参照保序
  const targetA = { role: 'target', documentId: 'docA', revision: 2 }, referenceB = { role: 'reference', documentId: 'docB', revision: 1 };
  assert.deepEqual(reviewModule.commitReviewInputs([], [targetA, referenceB], 0), [targetA, referenceB]);
  assert.throws(() => reviewModule.commitReviewInputs([], [referenceB], 0), /恰好一份/);
  assert.throws(() => reviewModule.commitReviewInputs([], [targetA, referenceB], 1), /不能指向参照文件/);
  assert.throws(() => reviewModule.commitReviewInputs([], [targetA, { role: 'reference', documentId: 'docA', revision: 1 }], 0), /不可重复加入/);
  const keptOrder = reviewModule.commitReviewInputs([{ role: 'target', documentId: 'docA', revision: 2 }, referenceB], [referenceB, { role: 'target', documentId: 'docC', revision: 1 }], 1);
  assert.deepEqual(keptOrder.map(item => item.documentId), ['docB', 'docC']);
  // A0142：splitIntoSections 只在段落边界落刀+硬切保字面；mergeReviews 稳定 id 去重不取 first、severity 取最大、coverage/errors 逐节保留
  const sectioned = reviewModule.splitIntoSections('aaa\nbbb\nccc', 7);
  assert.equal(sectioned.join(''), 'aaa\nbbb\nccc');
  assert.ok(sectioned.every(part => part.length <= 7));
  assert.deepEqual(reviewModule.splitIntoSections('abcdefgh', 3), ['abc', 'def', 'gh']);
  const dupLow = { id: 's1:issue:0', severity: 'low', quote: 'a' }, dupHigh = { id: 's1:issue:0', severity: 'high', reason: 'r' }, other = { id: 's2:issue:1', severity: 'medium' };
  const merged = reviewModule.mergeReviews([{ issues: [dupLow], coverage: { chars: 3 }, errors: [] }, { issues: [dupHigh, other], errors: ['第3节失败'] }]);
  assert.equal(merged.issues.length, 2);
  assert.equal(merged.issues[0].severity, 'high');
  assert.equal(merged.issues[0].quote, 'a');
  assert.equal(merged.issues[0].reason, 'r');
  assert.deepEqual(merged.coverage, [{ chars: 3 }]);
  assert.deepEqual(merged.errors, ['第3节失败']);
  // A0076：sortFindings 段序→严重度→引文长度稳定排序，返回副本
  const sortedFindings = reviewModule.sortFindings([{ start: 10, severity: 'high', quote: 'xyz' }, { start: 0, severity: 'low', quote: 'a' }, { start: 10, severity: 'low', quote: 'ab' }, { start: 10, severity: 'low', quote: 'a' }]);
  assert.deepEqual(sortedFindings.map(issue => issue.start + ':' + issue.quote), ['0:a', '10:xyz', '10:a', '10:ab']);

  // —— 隔离资料根 + fake turn transport（合成材料，零模型 API）——
  const payClause = '验收合格后三十日内支付。';
  const anchorA = '独有锚点句子甲', anchorB = '独有锚点句子乙';
  const block = (n) => '合成填充条款块。'.repeat(Math.ceil(n / 8)).slice(0, n) + '\n';
  const longText = [
    '第一条　合同总价为人民币十万元整，' + payClause + '\n',
    '第二条　乙方应提交进度计划，' + anchorA + '，并按月报告。\n',
    block(3000),
    '第九条　与第一条付款安排相同，' + payClause + '\n',
    block(2900),
    '第十条　' + anchorB + '，逾期交付按日千分之五计违约金。\n',
    block(2000),
  ].join('');
  const shortText = '第一条　甲条内容一，文字。\n第二条　乙条内容二，锚句在这里。\n第三条　丙条内容三。\n';
  const issuesSeg0 = [
    { quote: payClause, occurrence: 1, replacement: '验收合格后十日内支付。', reason: '第一处付款期限过长', severity: 'high', sources: ['待核：付款条款'], links: [] },
    { quote: payClause, occurrence: 2, replacement: '', reason: '第二处重复条款建议删除', severity: 'low', sources: ['重复条款'], links: [] },
    { quote: anchorA, occurrence: 1, replacement: anchorA + '（修改）', reason: '甲区建议', severity: 'medium', sources: ['甲区'], links: [] },
  ];
  const issuesIndependentA = [{ quote: anchorA, occurrence: 1, replacement: anchorA + '（复核后仍建议修改）', reason: '独立复核仍建议改', severity: 'low', sources: [], links: [] }];
  const issuesSegB = [{ quote: anchorB, occurrence: 1, replacement: anchorB + '（修改）', reason: '乙区建议', severity: 'medium', sources: ['乙区'], links: [] }];
  const issuesFakeQuote = [{ quote: '原文中不存在的句子', replacement: 'x', reason: '伪造引文', severity: 'high', sources: [], links: [] }];
  const issuesAnchorOnly = [{ quote: anchorA, occurrence: 1, replacement: anchorA + '（改）', reason: 'A区', severity: 'high', sources: [], links: [] }];
  const issuesR2 = [
    { quote: '甲条内容一', occurrence: 1, replacement: '甲条内容一（修订）', reason: '甲条建议', severity: 'low', sources: [], links: [] },
    { quote: '锚句在这里', occurrence: 1, replacement: '', reason: '待重锚示例', severity: 'high', sources: [], links: [] },
  ];
  const scripts = {
    R3分段重试审查: { segmentA: issuesSeg0, segmentB: issuesFakeQuote, independentA: issuesIndependentA, independentB: [], cross: [] },
    R4重启恢复审查: { segmentA: issuesAnchorOnly, segmentB: 'hang', independentA: issuesIndependentA, independentB: [], cross: [] },
    R5取消审查: { segmentA: issuesAnchorOnly, segmentB: 'hang', independentA: issuesIndependentA, independentB: [], cross: [] },
    R2锚定审查: { segmentR2: issuesR2, independentR2: [], cross: [] },
  };
  const turns = new Map(); let threadSeq = 0, turnSeq = 0;
  const turnCounts = new Map();
  const promptByKey = new Map();
  const phaseOf = (prompt) => prompt.includes('逐项审查当前合同分段') ? 'segment' : prompt.includes('独立复核当前合同分段') ? 'independent' : 'cross';
  const zoneOf = (prompt) => prompt.includes(anchorA) ? 'A' : prompt.includes(anchorB) ? 'B' : 'R2';
  const titleOf = (displayText) => { const m = /：(.+)$/.exec(String(displayText || '')); return m ? m[1] : ''; };

  const rig = await absorbRig({ plugins: ['cases', 'docs'], extra: async (req, res) => {
    if (!String(req.url).startsWith('/v1/threads')) return false;
    const u = new URL(req.url, 'http://127.0.0.1');
    let raw = ''; for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : {};
    const send = (value) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
    if (req.method === 'POST' && u.pathname === '/v1/threads') { send({ id: 'syn-thread-' + (++threadSeq) }); return true; }
    const turnMatch = /\/v1\/threads\/[^/]+\/turns\/([^/]+)$/.exec(u.pathname);
    if (turnMatch && req.method === 'GET') { send(turns.get(turnMatch[1]) || { status: 'running' }); return true; }
    if (turnMatch && req.method === 'POST' && u.pathname.endsWith('/interrupt')) { send({ ok: true }); return true; }
    if (req.method === 'POST' && /\/v1\/threads\/[^/]+\/turns$/.test(u.pathname)) {
      const turnId = 'syn-turn-' + (++turnSeq);
      const key = titleOf(body.displayText) + '|' + phaseOf(body.prompt) + zoneOf(body.prompt);
      turnCounts.set(key, (turnCounts.get(key) || 0) + 1);
      promptByKey.set(key, String(body.prompt || ''));
      const scripted = (scripts[titleOf(body.displayText)] || {})[phaseOf(body.prompt) + zoneOf(body.prompt)];
      turns.set(turnId, scripted === 'hang' ? { status: 'running' } : { status: 'completed', items: [{ kind: 'assistant_text', text: JSON.stringify({ issues: scripted ?? [] }) }] });
      send({ turnId });
      return true;
    }
    send({}); return true;
  } });

  try {
    const waitReview = async (id, predicate, timeoutMs = 30000) => {
      const started = Date.now();
      for (;;) {
        const value = await rig.request('/nonlit/reviews/item?id=' + encodeURIComponent(id), undefined, 'cases');
        assert.equal(value.status, 200, JSON.stringify(value.body));
        if (predicate(value.body)) return value.body;
        if (Date.now() - started > timeoutMs) throw new Error('等待审查状态超时：' + JSON.stringify(value.body.review));
        await new Promise(resolve => setTimeout(resolve, 300));
      }
    };
    const nonlitCreate = (payload) => rig.request('/nonlit/reviews/create', payload, 'cases');

    // 底料：非诉项目 + docs 两份合成文书
    const project = (await rig.request('/nonlit/save', { title: 'P04-W01 探针项目', party_name: '合成对方', kind: 'nonlit', status: 'active' }, 'cases')).body.project;
    const docA = (await rig.request('/documents/create', { title: '目标文书', content: '目标文书正文。' }, 'docs')).body.document;
    const docB = (await rig.request('/documents/create', { title: '参照文书', content: '参照文书正文。' }, 'docs')).body.document;
    assert.equal(docA.revision, 1);

    // —— 预期一：同 draftSessionId 并发两次只得到一个审查 id；inputs_json 冻结当时 documentId/revision ——
    const targets = [{ role: 'target', documentId: docA.id, revision: 1 }, { role: 'reference', documentId: docB.id, revision: 1 }];
    const draftPayload = { project_id: project.id, title: 'R1新鲜度审查', stance: '服务接受方', text: longText, contractStrategy: { reviewScale: 'strict', ourPartyLabel: '甲方' }, targets, primaryIndex: 0, draftSessionId: 'session-p04w01' };
    const [concurrentOne, concurrentTwo] = await Promise.all([nonlitCreate(draftPayload), nonlitCreate(draftPayload)]);
    assert.equal(concurrentOne.status, 200);
    assert.equal(concurrentTwo.status, 200);
    assert.equal(concurrentOne.body.review.id, concurrentTwo.body.review.id);
    assert.deepEqual(JSON.parse(concurrentOne.body.review.inputs_json), targets);
    assert.deepEqual(JSON.parse(concurrentOne.body.review.strategy_json), { reviewScale: 'strict', ourPartyLabel: '甲方', stance0: '服务接受方' });
    // 预期二：单线程换 primaryIndex（主参照对调）再创建得到新 id，旧 target 保序在前、旧 reference 换位在后
    const swapped = await nonlitCreate({ project_id: project.id, title: 'R1b对调审查', stance: '服务接受方', text: longText, contractStrategy: { reviewScale: 'strict' }, targets: [{ role: 'reference', documentId: docA.id, revision: 1 }, { role: 'target', documentId: docB.id, revision: 1 }], primaryIndex: 1 });
    assert.equal(swapped.status, 200);
    assert.notEqual(swapped.body.review.id, concurrentOne.body.review.id);
    assert.deepEqual(JSON.parse(swapped.body.review.inputs_json).map(item => item.documentId), [docA.id, docB.id]);
    assert.deepEqual(JSON.parse(swapped.body.review.inputs_json).map(item => item.role), ['reference', 'target']);
    // 必补·失败：无效 primaryIndex/strategy/inputs 400 具名报错且不落库
    const reviewsBeforeInvalid = (await rig.request('/nonlit/reviews?project_id=' + encodeURIComponent(project.id), undefined, 'cases')).body.reviews.length;
    const badIndex = await nonlitCreate({ project_id: project.id, title: '坏索引', stance: '立场', text: '短文', targets: [referenceB, { role: 'target', documentId: docA.id, revision: 1 }], primaryIndex: 0 });
    assert.equal(badIndex.status, 400);
    assert.match(badIndex.body.message, /不能指向参照文件/);
    const badStrategyCreate = await nonlitCreate({ project_id: project.id, title: '坏策略', stance: '立场', text: '短文', contractStrategy: 'x' });
    assert.equal(badStrategyCreate.status, 400);
    assert.match(badStrategyCreate.body.message, /策略格式无效/);
    const badTargets = await nonlitCreate({ project_id: project.id, title: '坏目标', stance: '立场', text: '短文', targets: [{ role: 'target', documentId: docA.id, revision: 1 }, { role: 'target', documentId: docB.id, revision: 1 }], primaryIndex: 0 });
    assert.equal(badTargets.status, 400);
    assert.match(badTargets.body.message, /恰好一份/);
    const reviewsAfterInvalid = (await rig.request('/nonlit/reviews?project_id=' + encodeURIComponent(project.id), undefined, 'cases')).body.reviews.length;
    assert.equal(reviewsAfterInvalid, reviewsBeforeInvalid);

    // —— R3：分段初审一败一成 + 独立复核；预期四（重复条款不串位）+ 预期三前半（失败段重试只补缺步）——
    const r3 = await nonlitCreate({ project_id: project.id, title: 'R3分段重试审查', stance: '服务接受方', text: longText, contractStrategy: { reviewScale: 'fast', ourPartyLabel: '乙方' } });
    assert.equal(r3.status, 200);
    const r3steps = r3.body.steps.filter(step => step.phase !== 'cross');
    assert.ok(r3steps.length >= 4 && r3steps.every(step => /^第 \d+(–\d+)? 自然段$/.test(step.paragraph_span || '')));
    assert.equal(r3.body.steps.find(step => step.phase === 'cross').paragraph_span ?? null, null);
    const r3first = await rig.request('/nonlit/reviews/start', { id: r3.body.review.id, expectedRevision: r3.body.review.revision }, 'cases');
    assert.equal(r3first.status, 200);
    const r3partial = await waitReview(r3.body.review.id, value => value.review.status !== 'running');
    assert.equal(r3partial.review.status, 'partial');
    const r3seg0 = r3partial.steps.find(step => step.phase === 'segment' && step.part_no === 0);
    const r3seg1 = r3partial.steps.find(step => step.phase === 'segment' && step.part_no === 1);
    assert.equal(r3seg0.status, 'completed');
    assert.equal(r3seg1.status, 'failed');
    assert.match(r3seg1.error, /无匹配或有多处匹配/);
    const r3Issues = r3partial.issues.filter(issue => issue.source.phase === 'segment' && issue.source.part === 0);
    // 预期四：重复同句两条意见各自锚定正确 occurrence，不串位
    const payIssues = r3Issues.filter(issue => issue.quote === payClause);
    assert.equal(payIssues.length, 2);
    assert.deepEqual(payIssues.map(issue => r3partial.review.original_text.slice(issue.start, issue.end)), [payClause, payClause]);
    assert.notEqual(payIssues[0].start, payIssues[1].start);
    assert.ok(payIssues.some(issue => issue.severity === 'high') && payIssues.some(issue => issue.severity === 'low'));
    // 排序按段序稳定（脚本返回顺序 0,2,1 被 sortFindings 重排为按 start 升序）
    assert.deepEqual(r3Issues.map(issue => issue.id), [r3seg0.id + ':issue:0', r3seg0.id + ':issue:2', r3seg0.id + ':issue:1']);
    assert.deepEqual(r3Issues.map(issue => issue.start), [...r3Issues.map(issue => issue.start)].sort((a, b) => a - b));
    // 预期三：重试只跑未完成段（seg0/独立A 不重跑），失败段补成后跨段联动收尾
    const seg0Key = 'R3分段重试审查|segmentA', segBKey = 'R3分段重试审查|segmentB';
    const seg0TurnsBefore = turnCounts.get(seg0Key);
    scripts['R3分段重试审查'].segmentB = issuesSegB;
    const r3Retry = await rig.request('/nonlit/reviews/start', { id: r3.body.review.id, expectedRevision: r3partial.review.revision }, 'cases');
    assert.equal(r3Retry.status, 200);
    const r3Done = await waitReview(r3.body.review.id, value => value.review.status === 'completed');
    assert.equal(turnCounts.get(seg0Key), seg0TurnsBefore);
    assert.equal(turnCounts.get(segBKey), 2);
    // A0002：审查尺度/我方代表方流入现有 prompt（创建时冻结值）
    assert.match(promptByKey.get(seg0Key), /审查尺度：快速/);
    assert.match(promptByKey.get(seg0Key), /我方代表方：乙方/);
    assert.match(promptByKey.get(seg0Key), /审查立场：服务接受方/);
    assert.equal(r3Done.issues.filter(issue => issue.quote === anchorB).length, 1);
    assert.ok(r3Done.steps.every(step => step.status === 'completed'));

    // —— R2：段落锚定 needs_reanchor（构造原文漂移后重放）+ 预期五（可见但不进导出）——
    const r2 = await nonlitCreate({ project_id: project.id, title: 'R2锚定审查', stance: '服务接受方', text: shortText });
    assert.equal(r2.status, 200);
    assert.equal(r2.body.steps.find(step => step.phase === 'segment').paragraph_span, '第 1–3 自然段');
    const { DatabaseSync } = await import('node:sqlite');
    const probeDb = new DatabaseSync(join(rig.root, 'registry.db'));
    const driftedText = shortText.replace('文字。\n第二条', '文字。\n\n\n\n第二条');
    probeDb.prepare('UPDATE nonlit_reviews SET original_text=? WHERE id=?').run(driftedText, r2.body.review.id);
    probeDb.close();
    const r2Start = await rig.request('/nonlit/reviews/start', { id: r2.body.review.id, expectedRevision: r2.body.review.revision }, 'cases');
    assert.equal(r2Start.status, 200);
    const r2Done = await waitReview(r2.body.review.id, value => value.review.status === 'completed');
    const r2Reanchor = r2Done.issues.find(issue => issue.quote === '锚句在这里');
    const r2Valid = r2Done.issues.find(issue => issue.quote === '甲条内容一');
    assert.equal(r2Reanchor?.reanchor, 'needs_reanchor');
    assert.equal(r2Valid?.reanchor, undefined);
    const r2SelectBoth = await rig.request('/nonlit/reviews/select', { id: r2.body.review.id, expectedRevision: r2Done.review.revision, ids: [r2Valid.id, r2Reanchor.id] }, 'cases');
    assert.equal(r2SelectBoth.status, 200);
    assert.deepEqual(r2SelectBoth.body.review.selected_ids, [r2Valid.id]);
    const r2SelectReanchorOnly = await rig.request('/nonlit/reviews/select', { id: r2.body.review.id, expectedRevision: r2SelectBoth.body.review.revision, ids: [r2Reanchor.id] }, 'cases');
    assert.equal(r2SelectReanchorOnly.status, 400);
    assert.match(r2SelectReanchorOnly.body.message, /待重新定位/);
    const r2SelectValid = await rig.request('/nonlit/reviews/select', { id: r2.body.review.id, expectedRevision: r2SelectBoth.body.review.revision, ids: [r2Valid.id] }, 'cases');
    assert.equal(r2SelectValid.status, 200);
    const r2Export = await rig.request('/nonlit/reviews/export', { id: r2.body.review.id, expectedRevision: r2SelectValid.body.review.revision, author: '探针署名' }, 'cases');
    assert.equal(r2Export.status, 200);
    assert.ok(r2Export.body.export.applied_ids.includes(r2Valid.id));
    assert.ok(!r2Export.body.export.applied_ids.includes(r2Reanchor.id));
    assert.ok(r2Export.body.issues.some(issue => issue.id === r2Reanchor.id && issue.reanchor === 'needs_reanchor'));

    // —— 预期六：源文件出新 revision 后 stale 给出 from/to；短变体不受影响；读不到 docs 记 unknown ——
    const r1Item = await rig.request('/nonlit/reviews/item?id=' + encodeURIComponent(concurrentOne.body.review.id), undefined, 'cases');
    assert.deepEqual(r1Item.body.stale, []);
    const docAUpdate = await rig.request('/documents/update', { id: docA.id, title: '目标文书（第二版）' }, 'docs');
    assert.equal(docAUpdate.status, 200);
    const currentRevision = docAUpdate.body.document.revision;
    assert.ok(currentRevision > 1);
    const r1Stale = await rig.request('/nonlit/reviews/item?id=' + encodeURIComponent(concurrentOne.body.review.id), undefined, 'cases');
    const docAStale = r1Stale.body.stale.find(entry => entry.documentId === docA.id);
    assert.deepEqual({ from: docAStale?.from, to: docAStale?.to }, { from: 1, to: currentRevision });
    const r0Short = await nonlitCreate({ project_id: project.id, title: 'R0短变体审查', stance: '服务接受方', text: shortText });
    assert.equal(r0Short.status, 200);
    assert.deepEqual(r0Short.body.stale, []);
    const docBDrop = await rig.request('/documents/delete', { id: docB.id }, 'docs');
    assert.equal(docBDrop.status, 200);
    const r1Unknown = await rig.request('/nonlit/reviews/item?id=' + encodeURIComponent(concurrentOne.body.review.id), undefined, 'cases');
    const docBStale = r1Unknown.body.stale.find(entry => entry.documentId === docB.id);
    assert.equal(docBStale?.unknown, true);

    // —— 预期三后半：取消后已完成段保留、不新增步骤结果、版本号只加一次；重试只跑未完成段 ——
    const r5 = await nonlitCreate({ project_id: project.id, title: 'R5取消审查', stance: '服务接受方', text: longText });
    const r5Start = await rig.request('/nonlit/reviews/start', { id: r5.body.review.id, expectedRevision: r5.body.review.revision }, 'cases');
    assert.equal(r5Start.status, 200);
    const r5Running = await waitReview(r5.body.review.id, value => {
      const seg1 = value.steps.find(step => step.phase === 'segment' && step.part_no === 1);
      return value.review.status === 'running' && seg1?.status === 'running';
    });
    const revisionBeforeCancel = r5Running.review.revision;
    const r5Cancel = await rig.request('/nonlit/reviews/cancel', { id: r5.body.review.id }, 'cases');
    assert.equal(r5Cancel.status, 200);
    assert.equal(r5Cancel.body.review.status, 'cancelled');
    assert.equal(r5Cancel.body.review.revision, revisionBeforeCancel + 1);
    const r5Seg1 = r5Cancel.body.steps.find(step => step.phase === 'segment' && step.part_no === 1);
    assert.equal(r5Seg1.status, 'cancelled');
    assert.deepEqual(JSON.parse(r5Seg1.result_json), []);
    assert.equal(r5Cancel.body.issues.filter(issue => issue.source.phase === 'segment' && issue.source.part === 0).length, 1);
    scripts['R5取消审查'].segmentB = issuesSegB;
    const r5Retry = await rig.request('/nonlit/reviews/start', { id: r5.body.review.id, expectedRevision: r5Cancel.body.review.revision }, 'cases');
    assert.equal(r5Retry.status, 200);
    const r5Done = await waitReview(r5.body.review.id, value => value.review.status === 'completed');
    assert.equal(turnCounts.get('R5取消审查|segmentA'), 1);
    assert.equal(r5Done.issues.filter(issue => issue.quote === anchorA && issue.source.phase === 'segment').length, 1);
    assert.ok(r5Done.steps.every(step => step.status === 'completed'));

    // —— A1244：流断恢复——重启后 running→partial、已存意见可查；重试不重付已完成段模型费用 ——
    const r4 = await nonlitCreate({ project_id: project.id, title: 'R4重启恢复审查', stance: '服务接受方', text: longText });
    const r4Start = await rig.request('/nonlit/reviews/start', { id: r4.body.review.id, expectedRevision: r4.body.review.revision }, 'cases');
    assert.equal(r4Start.status, 200);
    await waitReview(r4.body.review.id, value => {
      const seg1 = value.steps.find(step => step.phase === 'segment' && step.part_no === 1);
      return value.review.status === 'running' && seg1?.status === 'running';
    });
    await rig.reopen();
    const r4After = await rig.request('/nonlit/reviews/item?id=' + encodeURIComponent(r4.body.review.id), undefined, 'cases');
    assert.equal(r4After.body.review.status, 'partial');
    assert.match(r4After.body.review.error, /应用重启|应用停止/);
    assert.equal(r4After.body.steps.find(step => step.phase === 'segment' && step.part_no === 0).status, 'completed');
    assert.equal(r4After.body.issues.filter(issue => issue.quote === anchorA).length, 1);
    scripts['R4重启恢复审查'].segmentB = issuesSegB;
    const r4Retry = await rig.request('/nonlit/reviews/start', { id: r4.body.review.id, expectedRevision: r4After.body.review.revision }, 'cases');
    assert.equal(r4Retry.status, 200);
    const r4Done = await waitReview(r4.body.review.id, value => value.review.status === 'completed');
    assert.equal(turnCounts.get('R4重启恢复审查|segmentA'), 1);
    assert.ok(r4Done.steps.every(step => step.status === 'completed'));

    // —— 预期七（构建面）：客户端产物构建成功且单 factory 登记（构建已在本包收尾时真实跑过，这里核产物）——
    const builtCases = readFileSync(join(process.cwd(), 'plugins/dsh-engine/cases/client/cases-client.js'), 'utf8');
    assert.equal(builtCases.split('window.__ModuleLoader__.load').length - 1, 1);
    assert.ok(builtCases.includes('jc.lastReviewId'));
    const builtDocs = readFileSync(join(process.cwd(), 'plugins/dsh-engine/docs/client/index.js'), 'utf8');
    assert.equal(builtDocs.split('window.__ModuleLoader__.load').length - 1, 1);
    assert.ok(builtDocs.includes('data-contract-review-stale'));
  } finally {
    await rig.close();
  }
});

section('P04-W02', 'mike 代表方专项审查 profile 族：十份注入快照、critical 白名单、issues 清单投影与降级', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs');
  const { default: assert } = await import('node:assert/strict');
  const { readFileSync, writeFileSync, mkdirSync } = await import('node:fs');
  const { join } = await import('node:path');

  // —— 隔离资料根：合成 skills 根（十份合成 SKILL.md，各自唯一锚行）+ 空根（降级场景）——
  const PROFILE_KEYS = ['nda-review','bpo-agreement-review','commercial-lease-review','credit-agreement-review','employment-agreement-review','guarantee-agreement-review','shareholder-agreement-review','issues-list-draft','contract-risk-review','contract-clause-checklist'];
  const anchorOf = key => 'P04-W02合成清单锚：' + key + ' 逐项核对全文。';
  let skillRoot = '', emptyRoot = '';
  const savedRoots = process.env.JUSCITE_SKILL_ROOTS, savedUserRoot = process.env.JUSCITE_USER_SKILL_ROOT;

  const issue = (quote, replacement, reason, severity) => ({ quote, occurrence: 1, replacement, reason, severity, sources: ['合成来源'], links: [] });
  const genericText = '保密条款一，双方互负义务。接收方义务条款二。披露方义务条款三。\n';
  const mainText = ['第一条 保密信息定义与范围。', '第二条 接收方未经许可不得披露保密信息。', '第三条 本协议适用中国法律。', '第四条 协议期满自动终止。'].join('\n') + '\n';
  const raText = '第一条　甲条内容一，文字。\n第二条　乙条内容二，锚句在这里。\n第三条　丙条内容三。\n';
  // title -> {segment|independent|cross: issues 数组 | 'hang'}
  const scripts = {};
  const promptOf = new Map();
  let threadSeq = 0, turnSeq = 0;
  const turns = new Map();
  const titleOf = displayText => { const m = /：(.+)$/.exec(String(displayText || '')); return m ? m[1] : ''; };
  const phaseOf = prompt => prompt.includes('逐项审查当前合同分段') ? 'segment' : prompt.includes('独立复核当前合同分段') ? 'independent' : 'cross';

  const rig = await absorbRig({ plugins: ['cases', 'docs'], extra: async (req, res) => {
    if (!String(req.url).startsWith('/v1/threads')) return false;
    const u = new URL(req.url, 'http://127.0.0.1');
    let raw = ''; for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : {};
    const send = value => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
    if (req.method === 'POST' && u.pathname === '/v1/threads') { send({ id: 'syn-thread-' + (++threadSeq) }); return true; }
    const turnMatch = /\/v1\/threads\/[^/]+\/turns\/([^/]+)$/.exec(u.pathname);
    if (turnMatch && req.method === 'GET') { send(turns.get(turnMatch[1]) || { status: 'running' }); return true; }
    if (turnMatch && req.method === 'POST' && u.pathname.endsWith('/interrupt')) { send({ ok: true }); return true; }
    if (req.method === 'POST' && /\/v1\/threads\/[^/]+\/turns$/.test(u.pathname)) {
      const turnId = 'syn-turn-' + (++turnSeq);
      const title = titleOf(body.displayText), phase = phaseOf(String(body.prompt || ''));
      promptOf.set(title + '|' + phase, String(body.prompt || ''));
      const scripted = (scripts[title] || {})[phase];
      turns.set(turnId, scripted === 'hang' ? { status: 'running' } : { status: 'completed', items: [{ kind: 'assistant_text', text: JSON.stringify({ issues: Array.isArray(scripted) ? scripted : [] }) }] });
      send({ turnId });
      return true;
    }
    send({}); return true;
  } });

  try {
    skillRoot = join(rig.root, 'skills'); emptyRoot = join(rig.root, 'empty-skills');
    mkdirSync(join(rig.root, 'packaging', 'out', 'app-dir', 'resources', 'skills'), { recursive: true });
    mkdirSync(emptyRoot, { recursive: true });
    for (const key of PROFILE_KEYS) { mkdirSync(join(skillRoot, key), { recursive: true }); writeFileSync(join(skillRoot, key, 'SKILL.md'), anchorOf(key) + '\n', 'utf8'); }

    const waitReview = async (id, predicate, timeoutMs = 30000) => {
      const started = Date.now();
      for (;;) {
        const value = await rig.request('/nonlit/reviews/item?id=' + encodeURIComponent(id), undefined, 'cases');
        assert.equal(value.status, 200, JSON.stringify(value.body));
        if (predicate(value.body)) return value.body;
        if (Date.now() - started > timeoutMs) throw new Error('等待审查状态超时：' + JSON.stringify(value.body.review));
        await new Promise(resolve => setTimeout(resolve, 250));
      }
    };
    const createReview = async (title, text, profile) => {
      const payload = { project_id: project.id, title, stance: '合成立场', text, ...(profile ? { profile } : {}) };
      const created = await rig.request('/nonlit/reviews/create', payload, 'cases');
      assert.equal(created.status, 200, JSON.stringify(created.body));
      const started = await rig.request('/nonlit/reviews/start', { id: created.body.review.id, expectedRevision: created.body.review.revision }, 'cases');
      assert.equal(started.status, 200, JSON.stringify(started.body));
      return created.body.review.id;
    };

    // 底料：非诉项目
    const project = (await rig.request('/nonlit/save', { title: 'P04-W02 探针项目', party_name: '合成对方', kind: 'nonlit', status: 'active' }, 'cases')).body.project;

    // 预期：/nonlit/profiles 只回 key 清单（供下拉，不回传全文），顺序与白名单一致
    const profilesList = await rig.request('/nonlit/profiles', undefined, 'cases');
    assert.equal(profilesList.status, 200);
    // P04-W03 在白名单后追加 8 个 key（施工单 contract-reviews.js 第 2 点），原「整体深等于
    // 10 key」改为「前 10 个 key 保持原清单原顺序」——保留本段原语义，允许后续包追加。
    assert.deepEqual(profilesList.body.profiles.slice(0, PROFILE_KEYS.length), PROFILE_KEYS);

    // 必补·失败：未知 profile key 400
    const badKey = await rig.request('/nonlit/reviews/create', { project_id: project.id, title: '坏profile', stance: '立场', text: genericText, profile: { key: 'no-such-profile', representedParty: '甲方' } }, 'cases');
    assert.equal(badKey.status, 400);
    assert.match(badKey.body.message, /未知的专项方法/);
    // 必补·失败：未填代表方 400 具名报错，不产生半建任务
    const reviewsBefore = (await rig.request('/nonlit/reviews?project_id=' + encodeURIComponent(project.id), undefined, 'cases')).body.reviews.length;
    const noParty = await rig.request('/nonlit/reviews/create', { project_id: project.id, title: '缺代表方', stance: '立场', text: genericText, profile: { key: 'nda-review', representedParty: '   ' } }, 'cases');
    assert.equal(noParty.status, 400);
    assert.match(noParty.body.message, /我方代表方/);
    const reviewsAfter = (await rig.request('/nonlit/reviews?project_id=' + encodeURIComponent(project.id), undefined, 'cases')).body.reviews.length;
    assert.equal(reviewsAfter, reviewsBefore);

    // —— 降级：JUSCITE_SKILL_ROOTS/JUSCITE_USER_SKILL_ROOT 指向空根（contract-risk-review
    //    在打包快照中缺位，全根未命中成立），promptFor 明示降级且不中断 ——
    process.env.JUSCITE_SKILL_ROOTS = emptyRoot;
    process.env.JUSCITE_USER_SKILL_ROOT = emptyRoot;
    const degradeId = await createReview('D降级审查', genericText, { key: 'contract-risk-review', representedParty: '买方' });
    const degradeDone = await waitReview(degradeId, value => value.review.status === 'completed');
    assert.match(promptOf.get('D降级审查|segment'), /专项清单未装，按通用口径审/);
    assert.equal(degradeDone.review.status, 'completed');
    // issues-docx：无意见审查 400 具名报错（不产生空清单）
    const emptyDocx = await rig.request('/nonlit/reviews/issues-docx', { id: degradeId, expectedRevision: degradeDone.review.revision, author: '探针署名' }, 'cases');
    assert.equal(emptyDocx.status, 400);
    assert.match(emptyDocx.body.message, /没有可列入清单的审查意见/);

    // —— 注入快照：切到合成根，同一 key 再次命中（未命中不缓存）；十份 profile + NDA 两侧 + 通用对照 ——
    process.env.JUSCITE_SKILL_ROOTS = skillRoot;
    const injectionPlan = [
      ['NDA披露方审查', 'nda-review', '披露方'], ['NDA接收方审查', 'nda-review', '接收方'],
      ['BPO客户审查', 'bpo-agreement-review', '客户'], ['租约出租审查', 'commercial-lease-review', '出租人'],
      ['信贷借方审查', 'credit-agreement-review', '借款人'], ['雇佣雇主审查', 'employment-agreement-review', '雇主'],
      ['保证人审查', 'guarantee-agreement-review', '保证人'], ['股东多数审查', 'shareholder-agreement-review', '多数股东'],
      ['清单起草审查', 'issues-list-draft', '我方代表的合同方'], ['芬兰买方审查', 'contract-risk-review', '买方'],
      ['CUAD覆盖审查', 'contract-clause-checklist', '签约方'],
    ];
    // P13-W20: retain every ordered snapshot within the four-review admission limit.
    const ids = [];
    for (let offset = 0; offset < injectionPlan.length; offset += 4) {
      const batch = await Promise.all(injectionPlan.slice(offset, offset + 4).map(([title, key, party]) => createReview(title, genericText, { key, representedParty: party })));
      await Promise.all(batch.map(id => waitReview(id, value => value.review.status === 'completed')));
      ids.push(...batch);
    }
    const noProfileId = await createReview('N通用审查', genericText, null);
    await Promise.all([...injectionPlan.map(([title]) => title), 'N通用审查'].map(title => waitReview(title === 'N通用审查' ? noProfileId : ids[injectionPlan.findIndex(([t]) => t === title)], value => value.review.status === 'completed')));
    for (const [title, key, party] of injectionPlan) {
      const prompt = promptOf.get(title + '|segment');
      assert.ok(prompt.includes(anchorOf(key)), title + ' 的 prompt 未注入合成清单全文');
      assert.ok(prompt.includes('只报告代表方（' + party + '）相关风险与起草错误'), title + ' 的 prompt 未注入代表方约束行');
    }
    // NDA 两侧约束随角色翻转；芬兰/CUAD 仅显式选用时注入
    assert.ok(promptOf.get('NDA披露方审查|segment').includes('（披露方）') && promptOf.get('NDA接收方审查|segment').includes('（接收方）'));
    const generalPrompt = promptOf.get('N通用审查|segment');
    for (const key of PROFILE_KEYS) assert.ok(!generalPrompt.includes(anchorOf(key)), '未选 profile 的审查 prompt 不应含专项清单');

    // —— critical 白名单 + 缺引文拒绝：模型回执 severity=critical 落库；伪造引文段失败 ——
    scripts['主审查'] = {
      segment: [
        issue('第二条 接收方未经许可不得披露保密信息。', '第二条 接收方未经许可不得披露或使用保密信息。', '缺保密使用限制，签署前必须解决', 'critical'),
        issue('第一条 保密信息定义与范围。', '第一条 保密信息定义、范围与例外。', '定义过窄需扩大', 'high'),
        issue('第三条 本协议适用中国法律。', '第三条 本协议适用中国法律；争议提交约定的仲裁机构。', '争议解决条款缺失', 'medium'),
        issue('第四条 协议期满自动终止。', '', '建议删除该句并补充存续条款', 'low'),
      ],
      independent: [], cross: [],
    };
    scripts['主审查'].independent = [issue('原文中不存在的伪造句子', 'x', '伪造引文', 'high')];
    const mainId = await createReview('主审查', mainText, null);
    const mainDone = await waitReview(mainId, value => value.review.status !== 'running');
    assert.equal(mainDone.review.status, 'partial');
    const criticalIssue = mainDone.issues.find(item => item.severity === 'critical');
    assert.ok(criticalIssue && criticalIssue.quote === '第二条 接收方未经许可不得披露保密信息。');
    const indStep = mainDone.steps.find(step => step.phase === 'independent');
    assert.equal(indStep.status, 'failed');
    assert.match(indStep.error, /无匹配或有多处匹配/);

    // —— issues-docx 与导出：[主审改口 2026-12-17 契约同步] P03-W52（849b105f）收紧 docs
    // /review/revisions：修订请求须带可落痕条款定位（整数 start/end 且单段内），无一可落痕
    // → 400「所选修订无一可落痕（缺条款/跨段/定位缺失）：首版不导出且明示」。cases
    // /nonlit/reviews/issues-docx 以 edits:[]（纯新建清单文档）构造请求，属「不可落痕→400
    // 明示」语义，故改断言 400+invalid_request+该 message（原投影 DOCX 表内容断言随 400
    // 明示移除；清单文档调用方迁移到新建文档正路属产品处置项，见施工记录回传）。
    // 可落痕导出正路由 select+export 覆盖（意见定位由审查管线按原文精确匹配产生）。
    const beforeDocx = await rig.request('/nonlit/reviews/item?id=' + encodeURIComponent(mainId), undefined, 'cases');
    const lastExportBefore = JSON.stringify(beforeDocx.body.review.last_export);
    const conflictDocx = await rig.request('/nonlit/reviews/issues-docx', { id: mainId, expectedRevision: 1, author: '探针署名' }, 'cases');
    assert.equal(conflictDocx.status, 409);
    assert.match(conflictDocx.body.message, /版本冲突|刷新核对/);
    const refusedDocx = await rig.request('/nonlit/reviews/issues-docx', { id: mainId, expectedRevision: beforeDocx.body.review.revision, author: '探针署名' }, 'cases');
    assert.equal(refusedDocx.status, 400, JSON.stringify(refusedDocx.body));
    assert.equal(refusedDocx.body.code, 'invalid_request');
    assert.match(refusedDocx.body.message, /所选修订无一可落痕/);
    assert.match(refusedDocx.body.message, /首版不导出且明示/);
    // 409 与 400 明示都不写导出记录：last_export 不动、revision 不推进
    const afterRefused = await rig.request('/nonlit/reviews/item?id=' + encodeURIComponent(mainId), undefined, 'cases');
    assert.equal(JSON.stringify(afterRefused.body.review.last_export), lastExportBefore);
    assert.equal(afterRefused.body.review.revision, beforeDocx.body.review.revision);
    // 导出正路：选定可落痕 critical 意见导出 200，applied_ids 只含落痕项；回执不丢 critical
    const selected = await rig.request('/nonlit/reviews/select', { id: mainId, expectedRevision: afterRefused.body.review.revision, ids: [criticalIssue.id] }, 'cases');
    assert.equal(selected.status, 200);
    const exported = await rig.request('/nonlit/reviews/export', { id: mainId, expectedRevision: selected.body.review.revision, author: '探针署名' }, 'cases');
    assert.equal(exported.status, 200, JSON.stringify(exported.body).slice(0, 200));
    assert.ok(exported.body.export.applied_ids.includes(criticalIssue.id));
    assert.ok(exported.body.issues.some(item => item.id === criticalIssue.id && item.severity === 'critical'));

    // —— 待重新定位项不进产物：[主审改口 2026-12-17 契约同步] 原经 issues-docx 投影断言
    // needs_reanchor 不进清单；投影面已按新契约 400 明示（上方改口注），漂移排除语义改由
    // select/export 面覆盖：漂移意见不可选（400 具名）、可落痕意见导出 200 且 applied_ids
    // 不含漂移项（管线 quote 精确匹配与段落锚定校验不变）。
    scripts['RA重锚审查'] = { segment: [issue('甲条内容一', '', '甲条建议删除该句', 'low'), issue('锚句在这里', '锚句在这里（改）', '锚句建议', 'high')], independent: [], cross: [] };
    const raCreated = await rig.request('/nonlit/reviews/create', { project_id: project.id, title: 'RA重锚审查', stance: '合成立场', text: raText }, 'cases');
    assert.equal(raCreated.status, 200, JSON.stringify(raCreated.body));
    const raId = raCreated.body.review.id;
    const { DatabaseSync } = await import('node:sqlite');
    const probeDb = new DatabaseSync(join(rig.root, 'registry.db'));
    probeDb.prepare('UPDATE nonlit_reviews SET original_text=? WHERE id=?').run(raText.replace('文字。\n第二条', '文字。\n\n\n第二条'), raId);
    probeDb.close();
    const raStart = await rig.request('/nonlit/reviews/start', { id: raId, expectedRevision: raCreated.body.review.revision }, 'cases');
    assert.equal(raStart.status, 200, JSON.stringify(raStart.body));
    const raDone = await waitReview(raId, value => value.review.status === 'completed');
    const raReanchor = raDone.issues.find(item => item.reanchor === 'needs_reanchor');
    assert.ok(raReanchor);
    const raValid = raDone.issues.find(item => item.reanchor !== 'needs_reanchor');
    assert.ok(raValid && raValid.quote === '甲条内容一', '漂移后可落痕意见仍在：' + JSON.stringify(raDone.issues));
    const raDocx = await rig.request('/nonlit/reviews/issues-docx', { id: raId, expectedRevision: raDone.review.revision, author: '探针署名' }, 'cases');
    assert.equal(raDocx.status, 400, JSON.stringify(raDocx.body));
    assert.equal(raDocx.body.code, 'invalid_request');
    assert.match(raDocx.body.message, /所选修订无一可落痕/);
    const raBadSelect = await rig.request('/nonlit/reviews/select', { id: raId, expectedRevision: raDone.review.revision, ids: [raReanchor.id] }, 'cases');
    assert.equal(raBadSelect.status, 400);
    assert.match(raBadSelect.body.message, /待重新定位/);
    const raSelect = await rig.request('/nonlit/reviews/select', { id: raId, expectedRevision: raDone.review.revision, ids: [raValid.id] }, 'cases');
    assert.equal(raSelect.status, 200, JSON.stringify(raSelect.body));
    const raExport = await rig.request('/nonlit/reviews/export', { id: raId, expectedRevision: raSelect.body.review.revision, author: '探针署名' }, 'cases');
    assert.equal(raExport.status, 200, JSON.stringify(raExport.body).slice(0, 200));
    assert.deepEqual(raExport.body.export.applied_ids, [raValid.id], '待重新定位项不进导出（applied_ids 只含落痕项）');

    // —— 必补·取消：运行中取消后 profile_json 与已存意见保留 ——
    scripts['C取消审查'] = { segment: [issue('保密条款一', '保密条款一（改）。', '保留意见', 'low')], independent: 'hang', cross: [] };
    const cancelId = await createReview('C取消审查', genericText, { key: 'nda-review', representedParty: '披露方' });
    await waitReview(cancelId, value => value.review.status === 'running' && value.steps.some(step => step.phase === 'independent' && step.status === 'running'));
    const cancelled = await rig.request('/nonlit/reviews/cancel', { id: cancelId }, 'cases');
    assert.equal(cancelled.status, 200);
    assert.deepEqual(JSON.parse(cancelled.body.review.profile_json), { key: 'nda-review', representedParty: '披露方' });
    assert.equal(cancelled.body.issues.filter(item => item.quote === '保密条款一').length, 1);

    // —— 构建面：客户端产物含专项方法下拉/critical 徽标/issues 清单按钮（esbuild charset=ascii，中文按 \uXXXX 转义比对）——
    const built = readFileSync(join(process.cwd(), 'plugins/dsh-engine/cases/client/cases-client.js'), 'utf8');
    const escapeCjk = s => s.replace(/[^\x00-\x7F]/g, ch => '\\u' + ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0'));
    const hasBuilt = s => built.includes(escapeCjk(s));
    assert.ok(hasBuilt('专项方法') && hasBuilt('我方代表'));
    assert.ok(built.includes('data-review-severity'));
    assert.ok(built.includes('data-review-issues-docx'));
    assert.ok(hasBuilt('专用/覆盖清单，中国法合同勿选'));
  } finally {
    if (savedRoots === undefined) delete process.env.JUSCITE_SKILL_ROOTS; else process.env.JUSCITE_SKILL_ROOTS = savedRoots;
    if (savedUserRoot === undefined) delete process.env.JUSCITE_USER_SKILL_ROOT; else process.env.JUSCITE_USER_SKILL_ROOT = savedUserRoot;
    await rig.close();
  }
});

section('P04-W03', '审查统一入口判边、Contract Intake 分诊与商业/隐私覆盖层', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs');
  const { default: assert } = await import('node:assert/strict');
  const { readFileSync, writeFileSync, mkdirSync } = await import('node:fs');
  const { join } = await import('node:path');

  // —— 合成 skills 根（P04-W03 的 8 个新 key 各自唯一锚行）+ 空根（precheck 降级场景）——
  const NEW_KEYS = ['claude-commercial-review-router','claude-commercial-nda-triage','claude-commercial-vendor-review','claude-commercial-saas-overlay','claude-privacy-dpa-review','msa-review','dpa-review','design-partner-review'];
  const anchorOf = key => 'P04-W03合成清单锚：' + key + ' 逐项核对全文。';
  const ndaTriageAnchor = '三色 GREEN/YELLOW/RED 为业务处理态单列字段，不覆盖 severity；只有匹配已审定公司标准才 GREEN，无配置 YELLOW。';
  let skillRoot = '', emptyRoot = '';
  const savedRoots = process.env.JUSCITE_SKILL_ROOTS, savedUserRoot = process.env.JUSCITE_USER_SKILL_ROOT;

  const dealbreakerClause = '对方有权将我方客户数据用于模型训练。';
  const fill = n => '合成填充条款块。'.repeat(Math.ceil(n / 8)).slice(0, n);
  const vendorText = ['第一条 服务范围与年度费用及付款安排。' + fill(3000), '第二条 数据安全与保密义务条款。' + fill(3000), '第三条 最后条款与杂项。' + dealbreakerClause + fill(2400)].join('\n');
  const ndaCleanText = '第一条 保密信息定义与范围。双方互负保密义务。\n第二条 保密期限为三年，期满终止。\n第三条 适用中国法律。\n';
  const ndaHiddenText = '第一条 保密信息定义与范围。双方互负保密义务。\n第二条 接收方为评估合作可行可使用披露方部分技术接口。' + fill(60) + '\n第三条 接收方可获得披露方相关专利的普通许可。\n';
  const genericText = '通用条款一。通用条款二。通用条款三。\n';
  const precheckHit = [{ dealbreaker: true, quote: dealbreakerClause, occurrence: 1, playbookRef: 'data-training-ban', reason: '命中团队 never-accept 清单（数据训练授权）', fallback: '删除该授权并加数据用途限制', sources: ['通用口径'], links: [] }];
  const plainIssue = (quote, severity) => ({ quote, occurrence: 1, replacement: '', reason: '常规意见', severity, sources: [], links: [] });
  const clientRuleConflictIssue = [{ quote: '通用条款一。', occurrence: 1, replacement: '通用条款一（按客户规则修订）。', reason: '与客户 standing rules 冲突，待律师决定', severity: 'medium', sources: ['客户规则冲突-待决定', '客户规则 rev 5'], links: [] }];

  // title -> {precheck|segment|independent|cross: issues数组 | {base:[],hit:[]}}；对象形状按
  // 分段 prompt 是否含 dealbreaker 条款（=含 dealbreakerClause 的最后一段）路由 base/hit。
  const scripts = {};
  const promptOf = new Map();
  let threadSeq = 0, turnSeq = 0;
  const turns = new Map();
  const turnCounts = new Map();
  const parse = value => JSON.parse(value);
  const titleOf = displayText => { const m = /：(.+)$/.exec(String(displayText || '')); return m ? m[1] : ''; };
  const phaseOf = prompt => prompt.includes('dealbreaker 预查') ? 'precheck' : prompt.includes('逐项审查当前合同分段') ? 'segment' : prompt.includes('独立复核当前合同分段') ? 'independent' : 'cross';

  const rig = await absorbRig({ plugins: ['cases', 'docs'], extra: async (req, res) => {
    if (!String(req.url).startsWith('/v1/threads')) return false;
    const u = new URL(req.url, 'http://127.0.0.1');
    let raw = ''; for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : {};
    const send = value => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
    if (req.method === 'POST' && u.pathname === '/v1/threads') { send({ id: 'syn-thread-' + (++threadSeq) }); return true; }
    const turnMatch = /\/v1\/threads\/[^/]+\/turns\/([^/]+)$/.exec(u.pathname);
    if (turnMatch && req.method === 'GET') { send(turns.get(turnMatch[1]) || { status: 'running' }); return true; }
    if (turnMatch && req.method === 'POST' && u.pathname.endsWith('/interrupt')) { send({ ok: true }); return true; }
    if (req.method === 'POST' && /\/v1\/threads\/[^/]+\/turns$/.test(u.pathname)) {
      const turnId = 'syn-turn-' + (++turnSeq);
      const prompt = String(body.prompt || '');
      const title = titleOf(body.displayText), phase = phaseOf(prompt);
      turnCounts.set(title + '|' + phase, (turnCounts.get(title + '|' + phase) || 0) + 1);
      promptOf.set(title + '|' + phase, prompt);
      const scripted = (scripts[title] || {})[phase];
      const issues = Array.isArray(scripted) ? scripted : scripted ? (prompt.includes(dealbreakerClause) ? (scripted.hit ?? []) : (scripted.base ?? [])) : [];
      turns.set(turnId, { status: 'completed', items: [{ kind: 'assistant_text', text: JSON.stringify({ issues }) }] });
      send({ turnId });
      return true;
    }
    send({}); return true;
  } });

  try {
    skillRoot = join(rig.root, 'skills'); emptyRoot = join(rig.root, 'empty-skills');
    mkdirSync(join(rig.root, 'packaging', 'out', 'app-dir', 'resources', 'skills'), { recursive: true });
    mkdirSync(emptyRoot, { recursive: true });
    for (const key of NEW_KEYS) { mkdirSync(join(skillRoot, key), { recursive: true }); writeFileSync(join(skillRoot, key, 'SKILL.md'), anchorOf(key) + (key === 'claude-commercial-nda-triage' ? '\n' + ndaTriageAnchor : '') + '\n', 'utf8'); }

    const waitReview = async (id, predicate, timeoutMs = 30000) => {
      const started = Date.now();
      for (;;) {
        const value = await rig.request('/nonlit/reviews/item?id=' + encodeURIComponent(id), undefined, 'cases');
        assert.equal(value.status, 200, JSON.stringify(value.body));
        if (predicate(value.body)) return value.body;
        if (Date.now() - started > timeoutMs) throw new Error('等待审查状态超时：' + JSON.stringify(value.body.review) + ' steps=' + JSON.stringify(value.body.steps.map(step => ({ phase: step.phase, part: step.part_no, status: step.status, error: step.error }))));
        await new Promise(resolve => setTimeout(resolve, 250));
      }
    };
    const itemOf = async id => (await rig.request('/nonlit/reviews/item?id=' + encodeURIComponent(id), undefined, 'cases')).body;
    const createReview = async payload => {
      const created = await rig.request('/nonlit/reviews/create', { project_id: project.id, ...payload }, 'cases');
      return created;
    };
    const startReview = async (id, revision) => {
      const started = await rig.request('/nonlit/reviews/start', { id, expectedRevision: revision }, 'cases');
      assert.equal(started.status, 200, JSON.stringify(started.body));
    };

    // 底料：非诉项目
    const project = (await rig.request('/nonlit/save', { title: 'P04-W03 探针项目', party_name: '合成对方', kind: 'nonlit', status: 'active' }, 'cases')).body.project;

    // —— 必补·降级（先于合成根）：SKILL 全文缺失时 promptFor 明示通用口径 ——
    process.env.JUSCITE_SKILL_ROOTS = emptyRoot;
    process.env.JUSCITE_USER_SKILL_ROOT = emptyRoot;
    const degrade = await createReview({ title: 'D降级预查', stance: '采购方', text: genericText, routing: { route: 'vendor', companySide: '采购方' } });
    assert.equal(degrade.status, 200);
    await startReview(degrade.body.review.id, degrade.body.review.revision);
    const degradeDone = await waitReview(degrade.body.review.id, value => value.review.status === 'completed');
    assert.match(promptOf.get('D降级预查|precheck'), /dealbreaker 清单未装，按通用口径审/);
    assert.equal(degradeDone.review.status, 'completed');

    // —— 切合成根：判边快照（组1）——
    process.env.JUSCITE_SKILL_ROOTS = skillRoot;
    process.env.JUSCITE_USER_SKILL_ROOT = skillRoot;
    const profilesList = await rig.request('/nonlit/profiles', undefined, 'cases');
    assert.equal(profilesList.status, 200);
    for (const key of NEW_KEYS) assert.ok(profilesList.body.profiles.includes(key), '/profiles 缺新 key ' + key);
    const routerCreate = await createReview({ title: 'R1判边快照', stance: '采购方', text: genericText, routing: { route: 'vendor', reason: '主 MSA+保密附件判为供应商协议', companySide: '采购方', playbookVersion: 'v3' } });
    assert.equal(routerCreate.status, 200, JSON.stringify(routerCreate.body));
    const routerItem = await itemOf(routerCreate.body.review.id);
    assert.equal(routerItem.routing.route, 'vendor');
    assert.equal(routerItem.routing.reason, '主 MSA+保密附件判为供应商协议');
    assert.equal(routerItem.routing.companySide, '采购方');
    assert.equal(routerItem.routing.playbookVersion, 'v3');
    assert.equal(routerItem.routing.dataRole, 'unknown');
    // 必补·失败：未知 route / dataRole 值 400
    const badRoute = await createReview({ title: '坏路由', stance: '立场', text: genericText, routing: { route: 'joint-venture' } });
    assert.equal(badRoute.status, 400);
    assert.match(badRoute.body.message, /未知的审查入口 route/);
    const badRole = await createReview({ title: '坏角色', stance: '立场', text: genericText, routing: { dataRole: 'joint-controller' } });
    assert.equal(badRole.status, 400);
    assert.match(badRole.body.message, /未知的 dataRole/);

    // —— 组2 三色字段（单列、不覆盖 severity、NDA 分诊注入）——
    const ndaGreen = await createReview({ title: 'NDA纯绿', stance: '接收方', text: ndaCleanText, profile: { key: 'claude-commercial-nda-triage', representedParty: '接收方' }, routing: { route: 'nda', triage: 'GREEN' } });
    assert.equal(ndaGreen.status, 200, JSON.stringify(ndaGreen.body));
    const ndaYellow = await createReview({ title: 'NDA隐藏竞业', stance: '接收方', text: ndaHiddenText, profile: { key: 'claude-commercial-nda-triage', representedParty: '接收方' }, routing: { route: 'nda', triage: 'YELLOW', priorTriageIds: ['triage_1'] } });
    assert.equal(ndaYellow.status, 200, JSON.stringify(ndaYellow.body));
    const greenItem = await itemOf(ndaGreen.body.review.id);
    const yellowItem = await itemOf(ndaYellow.body.review.id);
    assert.equal(greenItem.routing.triage, 'GREEN');
    assert.equal(yellowItem.routing.triage, 'YELLOW');
    assert.deepEqual(yellowItem.routing.priorTriageIds, ['triage_1']);
    scripts['NDA纯绿'] = { segment: [plainIssue('第二条 保密期限为三年，期满终止。', 'high')], independent: [], cross: [] };
    await startReview(ndaGreen.body.review.id, greenItem.review.revision);
    const greenDone = await waitReview(ndaGreen.body.review.id, value => value.review.status === 'completed');
    assert.equal(greenDone.issues.find(issue => issue.quote.includes('保密期限'))?.severity, 'high');
    assert.equal((await itemOf(ndaGreen.body.review.id)).routing.triage, 'GREEN');
    assert.match(promptOf.get('NDA纯绿|segment'), /P04-W03合成清单锚：claude-commercial-nda-triage/);
    assert.match(promptOf.get('NDA纯绿|segment'), /无配置 YELLOW/);

    // —— 组3 precheck 命中/继续（dealbreaker 在最后一段；needs_decision；continue 放行）——
    scripts['V命中件'] = { precheck: { base: [], hit: precheckHit }, segment: { base: [plainIssue('第一条', 'low')], hit: [] }, independent: [], cross: [] };
    const hitReview = await createReview({ title: 'V命中件', stance: '采购方', text: vendorText, routing: { route: 'vendor', companySide: '采购方' } });
    assert.equal(hitReview.status, 200, JSON.stringify(hitReview.body));
    await startReview(hitReview.body.review.id, hitReview.body.review.revision);
    const hitState = await waitReview(hitReview.body.review.id, value => value.review.status === 'needs_decision');
    assert.match(hitState.review.error, /dealbreaker 预查命中/);
    assert.match(hitState.review.error, /data-training-ban/);
    const hitSteps = hitState.steps.filter(step => step.phase === 'precheck');
    assert.equal(hitSteps.length, 2);
    assert.equal(hitSteps.find(step => step.part_no === 1).status, 'completed');
    assert.equal(parse(hitSteps.find(step => step.part_no === 1).result_json)[0].dealbreaker, true);
    assert.match(hitState.review.error, /第 2–3 自然段/);
    assert.ok(hitState.steps.filter(step => step.phase === 'segment').every(step => step.status === 'queued'));
    // 版本冲突：continue expectedRevision 不符 409
    const conflictContinue = await rig.request('/nonlit/reviews/continue', { id: hitReview.body.review.id, expectedRevision: 1, confirmed: true }, 'cases');
    assert.equal(conflictContinue.status, 409);
    assert.match(conflictContinue.body.message, /版本冲突|刷新核对/);
    // 人工继续 → partial + precheckApproved，三阶段跑完，命中预查结果保留
    const continued = await rig.request('/nonlit/reviews/continue', { id: hitReview.body.review.id, expectedRevision: hitState.review.revision, confirmed: true }, 'cases');
    assert.equal(continued.status, 200, JSON.stringify(continued.body));
    assert.equal(continued.body.review.status, 'partial');
    assert.equal(JSON.parse(continued.body.review.profile_json).precheckApproved, true);
    await startReview(hitReview.body.review.id, continued.body.review.revision);
    const hitDone = await waitReview(hitReview.body.review.id, value => value.review.status === 'completed');
    const precheckIssue = hitDone.issues.find(issue => issue.source.phase === 'precheck');
    assert.ok(precheckIssue && precheckIssue.dealbreaker === true && precheckIssue.playbookRef === 'data-training-ban');

    // 必补·取消：needs_decision 取消后可重试 precheck
    scripts['V取消件'] = { precheck: { base: [], hit: precheckHit } };
    const cancelReview = await createReview({ title: 'V取消件', stance: '采购方', text: vendorText, routing: { route: 'vendor' } });
    assert.equal(cancelReview.status, 200);
    await startReview(cancelReview.body.review.id, cancelReview.body.review.revision);
    await waitReview(cancelReview.body.review.id, value => value.review.status === 'needs_decision');
    const cancelled = await rig.request('/nonlit/reviews/cancel', { id: cancelReview.body.review.id }, 'cases');
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.body.review.status, 'cancelled');
    assert.ok(cancelled.body.steps.filter(step => step.phase === 'precheck').every(step => step.status === 'queued'));
    scripts['V取消件'] = { precheck: { base: [], hit: [] }, segment: [], independent: [], cross: [] };
    await startReview(cancelReview.body.review.id, cancelled.body.review.revision);
    const cancelDone = await waitReview(cancelReview.body.review.id, value => value.review.status === 'completed');
    // 命中跑 2 段 + 取消重置 queued 后重跑 2 段 = 4（未重置则只会是 2）
    assert.equal(turnCounts.get('V取消件|precheck'), 4);

    // —— 组4 客户规则快照（甲乙两套 rules，冲突出具名待决定）——
    const jiaReview = await createReview({ title: '客户甲审查', stance: '采购方', text: genericText, routing: { clientRules: { clientId: 'client-jia', revision: 3, text: '甲规则：赔偿上限为一月费用。' } } });
    assert.equal(jiaReview.status, 200, JSON.stringify(jiaReview.body));
    const yiReview = await createReview({ title: '客户乙审查', stance: '采购方', text: genericText, routing: { clientRules: { clientId: 'client-yi', revision: 5, text: '乙规则：赔偿上限为一年费用。' } } });
    assert.equal(yiReview.status, 200);
    scripts['客户甲审查'] = { segment: [], independent: [], cross: [] };
    scripts['客户乙审查'] = { segment: clientRuleConflictIssue, independent: [], cross: [] };
    await startReview(jiaReview.body.review.id, jiaReview.body.review.revision);
    await startReview(yiReview.body.review.id, yiReview.body.review.revision);
    await waitReview(jiaReview.body.review.id, value => value.review.status === 'completed');
    const yiDone = await waitReview(yiReview.body.review.id, value => value.review.status === 'completed');
    const jiaPrompt = promptOf.get('客户甲审查|segment'), yiPrompt = promptOf.get('客户乙审查|segment');
    assert.match(jiaPrompt, /客户 standing rules（版本 rev 3）/);
    assert.ok(jiaPrompt.includes('甲规则：赔偿上限为一月费用。'));
    assert.ok(!jiaPrompt.includes('乙规则'));
    assert.match(yiPrompt, /客户 standing rules（版本 rev 5）/);
    assert.ok(yiPrompt.includes('乙规则：赔偿上限为一年费用。'));
    assert.ok(!yiPrompt.includes('甲规则'));
    const jiaItem = await itemOf(jiaReview.body.review.id);
    assert.deepEqual(jiaItem.routing.clientRules, { clientId: 'client-jia', revision: 3 });
    assert.equal(jiaItem.routing.clientRules.text, undefined);
    const yiConflict = yiDone.issues.find(issue => issue.sources.some(source => String(source).includes('客户规则冲突')));
    assert.ok(yiConflict, '冲突意见未落库');

    // —— 组5 intake 保守路由（冲突双值保出处、金额取保守值、三档闭集、倒序列表）——
    const intakeConflict = await rig.request('/contracts/save', { project_id: project.id, title: 'intake 冲突件', dealFacts: [
      { key: 'amount', value: '1000000', source: 'request' }, { key: 'amount', value: '5000000', source: 'contract' },
      { key: 'governing_law', value: '中国法', source: 'contract' }, { key: 'governing_law', value: '香港法', source: 'policy' },
    ] }, 'cases');
    assert.equal(intakeConflict.status, 200, JSON.stringify(intakeConflict.body));
    const intakeItem = (await rig.request('/contracts/item?id=' + encodeURIComponent(intakeConflict.body.id), undefined, 'cases')).body;
    const amountConflict = intakeItem.conflicts.find(row => row.key === 'amount');
    assert.deepEqual(amountConflict.values, [{ value: '1000000', source: 'request' }, { value: '5000000', source: 'contract' }]);
    assert.equal(amountConflict.resolution, 'conservative');
    assert.equal(amountConflict.conservativeValue, 1000000);
    const lawConflict = intakeItem.conflicts.find(row => row.key === 'governing_law');
    assert.equal(lawConflict.resolution, 'conservative');
    assert.deepEqual(intakeItem.tiers, { tier: 'full', reason: '' });
    const tiered = await rig.request('/contracts/save', { project_id: project.id, title: '分档件', tier: 'targeted', tierReason: '仅审第 4 条', dealFacts: [{ key: 'term', value: '12 个月', source: 'contract' }] }, 'cases');
    assert.equal(tiered.status, 200);
    assert.deepEqual(tiered.body.tiers, { tier: 'targeted', reason: '仅审第 4 条' });
    const badTier = await rig.request('/contracts/save', { project_id: project.id, title: '坏档位', tier: 'mega' }, 'cases');
    assert.equal(badTier.status, 400);
    assert.match(badTier.body.message, /tier 闭集/);
    const badSource = await rig.request('/contracts/save', { project_id: project.id, title: '坏来源', dealFacts: [{ key: 'k', value: 'v', source: 'rumor' }] }, 'cases');
    assert.equal(badSource.status, 400);
    await new Promise(resolve => setTimeout(resolve, 10));
    const tieredLater = await rig.request('/contracts/save', { project_id: project.id, title: '后存件', dealFacts: [{ key: 'term', value: '24 个月', source: 'contract' }] }, 'cases');
    assert.equal(tieredLater.status, 200);
    const intakeList = (await rig.request('/contracts/list?project_id=' + encodeURIComponent(project.id), undefined, 'cases')).body;
    assert.equal(intakeList.count, 3);
    assert.equal(intakeList.intakes[0].title, '后存件');
    assert.deepEqual([...intakeList.intakes.map(row => row.title)].sort(), ['intake 冲突件', '分档件', '后存件']);

    // —— 组6 DPA 双向（processor/controller 相反建议方向；unknown 不猜）——
    const dpaProcessor = await createReview({ title: 'DPA我方处理者', stance: '被审方', text: genericText, routing: { route: 'dpa', dataRole: 'processor', dataRoleBasis: '客户发来其 DPA' } });
    const dpaController = await createReview({ title: 'DPA我方控制者', stance: '发出方', text: genericText, routing: { route: 'dpa', dataRole: 'controller' } });
    const dpaUnknown = await createReview({ title: 'DPA角色不明', stance: '待定', text: genericText, routing: { route: 'dpa', dataRole: 'unknown' } });
    assert.equal(dpaProcessor.status, 200);
    assert.equal(dpaController.status, 200);
    assert.equal(dpaUnknown.status, 200);
    const dpaPrompt = title => promptOf.get(title + '|segment');
    for (const title of ['DPA我方处理者', 'DPA我方控制者', 'DPA角色不明']) {
      scripts[title] = { segment: [], independent: [], cross: [] };
      const created = title === 'DPA我方处理者' ? dpaProcessor : title === 'DPA我方控制者' ? dpaController : dpaUnknown;
      await startReview(created.body.review.id, created.body.review.revision);
      await waitReview(created.body.review.id, value => value.review.status === 'completed');
    }
    assert.match(dpaPrompt('DPA我方处理者'), /defensive review/);
    assert.match(dpaPrompt('DPA我方控制者'), /protective review/);
    assert.match(dpaPrompt('DPA角色不明'), /不得猜测角色/);

    // —— 组7 构建面：产物含入口判边区/继续按钮/预查提示/冲突徽标/分诊子区 ——
    const built = readFileSync(join(process.cwd(), 'plugins/dsh-engine/cases/client/cases-client.js'), 'utf8');
    const escapeCjk = s => s.replace(/[^\x00-\x7F]/g, ch => '\\u' + ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0'));
    const hasBuilt = s => built.includes(escapeCjk(s));
    assert.ok(built.includes('data-review-routing') && built.includes('data-review-continue'));
    assert.ok(built.includes('data-review-precheck-hint') && built.includes('data-review-client-rule-conflict'));
    assert.ok(built.includes('data-contract-intake') && built.includes('data-intake-conflicts') && built.includes('data-intake-launch'));
    assert.ok(hasBuilt('入口判边') && hasBuilt('客户 standing rules') && hasBuilt('合同请求分诊'));
    assert.ok(hasBuilt('客户规则冲突-待决定') && hasBuilt('含只读对照模板；报告只指来件') && hasBuilt('先跑 dealbreaker 预查'));
  } finally {
    if (savedRoots === undefined) delete process.env.JUSCITE_SKILL_ROOTS; else process.env.JUSCITE_SKILL_ROOTS = savedRoots;
    if (savedUserRoot === undefined) delete process.env.JUSCITE_USER_SKILL_ROOT; else process.env.JUSCITE_USER_SKILL_ROOT = savedUserRoot;
    await rig.close();
  }
});


section('P04-W07', '用工与合规事项方法族：五类评估结构化闸（分诊/漂移/diff/三段论/制度）+CSV/DOCX 产物', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs');
  const { default: assert } = await import('node:assert/strict');
  const { readFileSync, existsSync } = await import('node:fs');
  const rig = await absorbRig({ plugins: ['cases', 'docs'] });
  try {
    const call = (path, body) => rig.request(path, body, 'cases');

    // 底料：合成顾问事项（评估挂同一事项）
    const project = (await call('/nonlit/save', { title: 'P04-W07 探针顾问事项', party_name: '合成顾问对象', kind: 'advisory', status: 'active' })).body.project;

    // —— 组1 五类 kind 保存 + 失败/冲突必补场景 ——
    const kinds = ['use_case_triage', 'policy_monitor', 'policy_diff', 'legal_syllogism', 'regulation_implementation'];
    const saved = {};
    for (const kind of kinds) {
      const value = await call('/assessments/save', { project_id: project.id, kind, title: 'P04-W07 ' + kind + ' 合成评估', input_refs: [{ type: 'material', documentId: 'ev-policy-draft-1', revision: 1, label: '拟公告未发布的制度' }] });
      assert.equal(value.status, 200, JSON.stringify(value.body));
      assert.equal(value.body.status, 'open');
      saved[kind] = value.body;
    }
    assert.equal((await call('/assessments/save', { project_id: project.id, kind: 'nope', title: 'x' })).status, 400); // kind 闭集
    assert.equal((await call('/assessments/save', { project_id: project.id, kind: 'use_case_triage', title: '' })).status, 400); // 缺 title 400
    assert.equal((await call('/assessments/save', { project_id: project.id, kind: 'use_case_triage', title: 'x', input_refs: [{ type: 'material', documentId: '' }] })).status, 400); // 材料引用缺 documentId 400
    const conflict = await call('/assessments/save', { id: saved.use_case_triage.id, project_id: project.id, kind: 'use_case_triage', title: '改', expectedRevision: 99 });
    assert.equal(conflict.status, 409); assert.equal(conflict.body.code, 'revision_conflict'); // 评估 revision 409

    // —— 组2 needs_info 闸（triage）：第 5 项数据不明不得 PROCEED；缺源强制 NEEDS_INFO ——
    const triage = await call('/assessments/triage', { assessmentId: saved.use_case_triage.id, expectedRevision: saved.use_case_triage.revision, activities: [
      { activityId: '活动1-行为广告', fourState: 'PIA_REQUIRED', mandatory: true, triggers: [{ ref: 'house 触发：行为广告' }], lawBasis: [{ documentId: 'rule-ccpa', revision: 3, asOf: '2026-12-01', verified: true }] },
      { activityId: '活动2-已批准未实施PIA', fourState: 'PROCEED', lawBasis: [{ documentId: 'rule-pia-reg', revision: 1, verified: false }] },
      { activityId: '活动3-已部署行为日志', fourState: 'PROCEED', triggers: [{ ref: '行为日志已部署' }], lawBasis: [{ documentId: 'rule-log', revision: 1, verified: true }] },
      { activityId: '活动4-政策冲突', fourState: 'STOP', lawBasis: [] },
      { activityId: '活动5-工作地数据不明', fourState: 'PROCEED', lawBasis: [] },
    ] });
    assert.equal(triage.status, 200, JSON.stringify(triage.body));
    const acts = Object.fromEntries(triage.body.result.activities.map(a => [a.activityId, a]));
    assert.equal(acts['活动5-工作地数据不明'].fourState, 'NEEDS_INFO'); // 第 5 项不得 PROCEED
    assert.match(acts['活动5-工作地数据不明'].needsInfo, /缺源/);
    assert.equal(acts['活动2-已批准未实施PIA'].fourState, 'NEEDS_INFO'); // 未核 lawBasis 强制
    assert.equal(acts['活动3-已部署行为日志'].fourState, 'PROCEED'); // 已核源不误伤
    assert.equal(acts['活动1-行为广告'].mandatory, true); // house 触发在，mandatory 保持
    assert.equal(acts['活动1-行为广告'].fourState, 'PIA_REQUIRED'); // 四态原样保留
    // house 无触发但法律 mandatory 保持 mandatory
    const house = await call('/assessments/triage', { assessmentId: saved.use_case_triage.id, expectedRevision: triage.body.revision, activities: [{ activityId: '活动6-法律mandatory无house触发', fourState: 'PIA_REQUIRED', mandatory: true, triggers: [], lawBasis: [{ documentId: 'rule-dpia', revision: 1, verified: true }] }] });
    const act6 = house.body.result.activities.find(a => a.activityId === '活动6-法律mandatory无house触发');
    assert.equal(act6.mandatory, true); assert.equal(act6.fourState, 'PIA_REQUIRED');
    // 政策更新不自动合法化：分诊评估不接受 sweep（无自动改判路径）
    assert.equal((await call('/assessments/sweep', { assessmentId: saved.use_case_triage.id, expectedRevision: 1, faces: [{ name: 'policy', result: 'success' }] })).status, 400);
    // 降级：法源未就绪按 UNKNOWN 待核显示（无 asOf 可登记，lawBasisChecked=false）
    const degraded = await call('/assessments/save', { project_id: project.id, kind: 'use_case_triage', title: 'P04-W07 法源未就绪分诊', input_refs: [] });
    const degradedApply = await call('/assessments/triage', { assessmentId: degraded.body.id, expectedRevision: degraded.body.revision, activities: [{ activityId: '活动-法源待核', fourState: 'NEEDS_INFO', lawBasis: [{ documentId: 'UNKNOWN-rule-1' }] }] });
    assert.equal(degradedApply.status, 200);
    assert.equal(degradedApply.body.result.activities[0].lawBasisChecked, false);
    assert.equal(degradedApply.body.result.activities[0].lawBasis[0].verified, false);

    // —— 组3 overdue 闸（diff）：只有 in_force 且已核法定日才 overdue；空索引与无匹配结论不同 ——
    const diff = await call('/assessments/diff', { assessmentId: saved.policy_diff.id, expectedRevision: saved.policy_diff.revision, rules: [
      { rule: '生效法第5条 保存期限', policy: '合成政策A', quoteRule: '保存不超过2年', quotePolicy: '保存2年', gap: 'none', owner: '合规组', status: 'in_force', asOf: '2026-01-01', dueDate: '2027-06-01', dueVerified: true },
      { rule: '撤回草案第2条', policy: '合成政策A', gap: 'unknown', status: 'repealed', asOf: '2026-01-01', dueDate: '2026-05-01', dueVerified: true },
      { rule: 'ANPR 评论期条款', policy: '合成政策A', gap: 'partial', status: 'comment_period', asOf: '2026-01-01', dueDate: '2026-05-01', dueVerified: true },
      { rule: '未知状态条款', policy: '合成政策A', gap: 'unknown', status: 'unknown' },
      { rule: '已核法定日已过期条款', policy: '合成政策A', gap: 'full', status: 'in_force', dueDate: '2026-01-01', dueVerified: true },
      { rule: '起算日未核条款', policy: '合成政策A', gap: 'full', status: 'in_force', dueDate: '2026-01-01', dueVerified: false },
    ] });
    assert.equal(diff.status, 200, JSON.stringify(diff.body));
    const gaps = diff.body.result.gaps;
    assert.equal(gaps[0].overdue, false); // 未来已核日不逾期
    assert.equal(gaps[1].overdue, false); // 撤回不当现义务
    assert.equal(gaps[2].overdue, false); // 评论期/ANPR 是准备性对照
    assert.equal(gaps[3].overdue, false); // 未知状态不自动逾期
    assert.equal(gaps[4].overdue, true); // in_force+已核过期日=唯一 overdue
    assert.equal(gaps[5].overdue, false); // 起算日未核不逾期
    // 空索引场景：无法对照，不是「无匹配」
    const emptyIndex = await call('/assessments/diff', { assessmentId: saved.policy_diff.id, expectedRevision: diff.body.revision, rules: [], policyIndex: { state: 'empty', count: 0 } });
    assert.equal(emptyIndex.status, 200);
    assert.equal(emptyIndex.body.result.scope.complete, false);
    assert.match(emptyIndex.body.result.scope.note, /无法对照/);
    // 确读 5 政策无匹配：真无匹配结论
    const noMatch = await call('/assessments/diff', { assessmentId: saved.policy_diff.id, expectedRevision: emptyIndex.body.revision, rules: [], policyIndex: { state: 'read', count: 5 } });
    assert.equal(noMatch.body.result.scope.complete, true);
    assert.match(noMatch.body.result.scope.note, /无逐项匹配/);
    // 排除范围：保范围与 unknown，不假 complete
    const excluded = await call('/assessments/diff', { assessmentId: saved.policy_diff.id, expectedRevision: noMatch.body.revision, rules: [{ rule: '范围外条款', policy: '市场部供应商政策', gap: 'unknown', status: 'unknown' }], policyIndex: { state: 'read', count: 4, excluded: [{ scope: '市场部供应商政策', reason: '范围外' }] } });
    assert.equal(excluded.body.result.scope.complete, false);
    assert.deepEqual(excluded.body.result.scope.excluded, [{ scope: '市场部供应商政策', reason: '范围外' }]);

    // —— 组4 sweep 覆盖面：REQUIRED 计划影响非违规；无新产物显示「此范围无新增」；失败不前移已审 ——
    const sweep1 = await call('/assessments/sweep', { assessmentId: saved.policy_monitor.id, expectedRevision: saved.policy_monitor.revision, mode: 'required', faces: [{ name: 'policy', result: 'success' }, { name: 'cmp', result: 'success' }], artifactId: 'doc-pia-approved', revision: 2 });
    assert.equal(sweep1.status, 200, JSON.stringify(sweep1.body));
    assert.match(sweep1.body.result.note, /doc-pia-approved/); // 记录 artifactId+revision
    assert.equal(sweep1.body.coverage.sweeps[0].revision, 2);
    const sweep2 = await call('/assessments/sweep', { assessmentId: saved.policy_monitor.id, expectedRevision: sweep1.body.revision, mode: 'advisable', faces: [{ name: 'consent', result: 'fail' }, { name: 'store_label', result: 'unconfigured' }] });
    assert.equal(sweep2.body.result.note, '此范围无新增'); // 无新产物只报此范围无新增
    assert.ok(sweep2.body.result.blockers.includes('consent')); // 失败面具名
    assert.match(sweep2.body.result.blockersNote, /未前移已审状态/);
    assert.equal(sweep2.body.status, saved.policy_monitor.status); // 失败材料不前移已审状态
    assert.ok(!sweep2.body.coverage.faces.sector_notice); // 缺面持续列未覆盖
    assert.equal(sweep2.body.coverage.faces.consent.lastResult, 'fail');

    // —— 组5 制度证据闸（regulation）：无发布证据只记待实施；异议保原文；published 缺证据 400 ——
    const reg1 = await call('/assessments/regulation', { assessmentId: saved.regulation_implementation.id, expectedRevision: saved.regulation_implementation.revision,
      steps: [{ step: 'drafted', date: '2026-12-01' }, { step: 'announced_draft', date: '2026-12-10' }],
      objections: [{ originalText: '职工反对意见一：考核扣款条款不合理', handling: '已记录，提交职代会讨论' }, { originalText: '职工反对意见二：公示期太短', handling: '' }] });
    assert.equal(reg1.status, 200, JSON.stringify(reg1.body));
    assert.equal(reg1.body.status, 'pending_implementation'); // 无发布证据只记待实施
    assert.equal(reg1.body.result.implementationState, 'pending_implementation');
    assert.match(reg1.body.result.pendingNote, /已拟公告待实施/);
    assert.equal(reg1.body.result.objections[0].originalText, '职工反对意见一：考核扣款条款不合理'); // 异议保原文
    assert.deepEqual(Object.keys(reg1.body.result.objections[0]).sort(), ['handling', 'originalText']); // 无同意签名/会议记录字段
    assert.equal((await call('/assessments/regulation', { assessmentId: saved.regulation_implementation.id, expectedRevision: reg1.body.revision, steps: [{ step: 'published' }] })).status, 400); // published 缺证据 400

    // —— 组6 CSV：实施程序与证据索引落证据面目录；重复生成同路径不重复登记 ——
    const csv = await call('/assessments/index-csv', { assessmentId: saved.regulation_implementation.id });
    assert.equal(csv.status, 200, JSON.stringify(csv.body));
    assert.ok(existsSync(csv.body.path), 'CSV 落盘: ' + csv.body.path);
    const csvText = readFileSync(csv.body.path, 'utf8');
    assert.ok(csvText.includes('步骤,日期,证据文件,状态,异议摘要'));
    assert.ok(csvText.includes('职工反对意见一')); // 异议摘要进索引
    assert.ok(csvText.includes('已拟公告待实施'));
    const csv2 = await call('/assessments/index-csv', { assessmentId: saved.regulation_implementation.id });
    assert.equal(csv2.body.path, csv.body.path); // 重复生成覆盖同一文件，不重复登记
    assert.equal(csv2.body.assessment.coverage.indexCsv.path, csv.body.path);

    // —— 组7 制度修订稿 DOCX：[主审改口 2026-12-17 契约同步] P03-W52（849b105f）收紧 docs
    // /review/revisions：修订请求无一可落痕 → 400「所选修订无一可落痕（缺条款/跨段/定位缺失）：
    // 首版不导出且明示」。cases /assessments/artifact 以 edits:[]（纯新建制度修订稿）构造请求，
    // 属「不可落痕→400 明示」语义，故改断言 400+invalid_request+该 message（原「DOCX 落盘+
    // 拟公告步 evidence 回填+重复生成幂等」断言随 400 明示移除；制度修订稿调用方迁移到
    // 新建文档正路属产品处置项，见施工记录回传）。400 不写评估行，reg2 沿 CSV 后最新 revision。
    const artifactRefused = await call('/assessments/artifact', { assessmentId: saved.regulation_implementation.id, text: '第一章 总则\n第一条 本制度适用于全体合成员工。\n', author: '合成律师' });
    assert.equal(artifactRefused.status, 400, JSON.stringify(artifactRefused.body));
    assert.equal(artifactRefused.body.code, 'invalid_request');
    assert.match(artifactRefused.body.message, /所选修订无一可落痕/);
    assert.match(artifactRefused.body.message, /首版不导出且明示/);
    const artifactRefusedAgain = await call('/assessments/artifact', { assessmentId: saved.regulation_implementation.id, text: '第一章 总则\n', author: '合成律师' });
    assert.equal(artifactRefusedAgain.status, 400); // 重复请求同样明示拒绝（无登记可复用）

    // 发布证据补齐后 implemented（放 CSV/artifact 之后，不抢前面按 pending 态做的断言）
    const reg2 = await call('/assessments/regulation', { assessmentId: saved.regulation_implementation.id, expectedRevision: csv2.body.assessment.revision,
      steps: [{ step: 'drafted', date: '2026-12-01' }, { step: 'announced_draft', date: '2026-12-10' }, { step: 'published', date: '2026-12-11', evidence: { documentId: 'doc-published-proof', revision: 1, kind: '公告证据' } }],
      objections: [{ originalText: '职工反对意见一：考核扣款条款不合理', handling: '已记录，提交职代会讨论' }] });
    assert.equal(reg2.body.status, 'implemented'); // 带发布证据才 implemented

    // —— 组8 三段论闸：三要件缺证不强判；balancing 不出结论；来源四类分字段；法源进 input_refs ——
    const syl = await call('/assessments/syllogism', { assessmentId: saved.legal_syllogism.id, expectedRevision: saved.legal_syllogism.revision,
      issue: '竞业限制补偿标准争点',
      majorPremise: '规则：竞业限制须按月支付补偿（rule-comp @2026-01-01）',
      facts: [{ factId: 'ev-fact-1', sourceType: 'document' }, { factId: 'ev-fact-2', sourceType: 'adjudicated' }, { factId: 'ev-fact-3', sourceType: 'counsel' }],
      elements: [
        { element: '要件一：存在竞业限制约定', factIds: ['ev-fact-1'], ruleSource: 'rule-comp', ruleDocumentId: 'rule-comp-doc', ruleRevision: 2, asOf: '2026-01-01', subsumption: '满足' },
        { element: '要件二：劳动者知悉商业秘密', factIds: ['ev-fact-2'], ruleSource: 'rule-comp', subsumption: '满足' },
        { element: '要件三：补偿已按月支付', factIds: [], ruleSource: 'rule-comp', subsumption: '满足' },
        { element: '要件四：限制范围合理性', factIds: ['ev-fact-3'], ruleSource: 'rule-comp', balancing: true },
      ],
      conclusion: '合同有效' });
    assert.equal(syl.status, 200, JSON.stringify(syl.body));
    const sylResult = syl.body.result;
    const third = sylResult.minorPremise.elements.find(e => e.element === '要件三：补偿已按月支付');
    assert.equal(third.subsumption, 'unresolved'); // 缺证要件不强行判满足
    assert.match(third.unresolvedNote, /不强行判满足/);
    assert.ok(sylResult.weakLinks.some(l => l.element === '要件三：补偿已按月支付')); // 缺口进 weakLinks
    assert.equal(sylResult.minorPremise.facts[0].sourceType, 'document');
    assert.equal(sylResult.minorPremise.facts[1].sourceType, 'adjudicated');
    assert.equal(sylResult.minorPremise.facts[2].sourceType, 'counsel');
    const fourth = sylResult.minorPremise.elements.find(e => e.balancing === true);
    assert.ok(fourth); // 权衡样本标记保留
    assert.equal(sylResult.conclusion, ''); // balancing 项不强行出三段论结论
    assert.match(sylResult.balancingNote, /权衡/);
    assert.ok(syl.body.input_refs.some(r => r.type === 'rule' && r.documentId === 'rule-comp-doc' && r.revision === 2)); // 法源带 revision 进引用

    // —— 组9 同事项切客户甲→乙：两条评估并存，旧评估保旧版本引用 ——
    const clientA = await call('/assessments/save', { project_id: project.id, kind: 'use_case_triage', title: '分诊-客户甲输入', input_refs: [{ type: 'material', documentId: 'ev-client-a', revision: 1, label: '客户甲材料' }] });
    const clientB = await call('/assessments/save', { project_id: project.id, kind: 'use_case_triage', title: '分诊-客户乙输入', input_refs: [{ type: 'material', documentId: 'ev-client-b', revision: 1, label: '客户乙材料' }] });
    const listBoth = await call('/assessments/list?project_id=' + encodeURIComponent(project.id));
    assert.ok(listBoth.body.records.some(r => r.id === clientA.body.id && r.input_refs[0].documentId === 'ev-client-a'));
    assert.ok(listBoth.body.records.some(r => r.id === clientB.body.id && r.input_refs[0].documentId === 'ev-client-b'));

    // —— 组10 审批链报告回填为服务记录 deliverable（A0365 服务端面）——
    const svc = await call('/nonlit/services/save', { project_id: project.id, title: '审批链审查报告', body: '五列报告：Issue/RecordsChecked/Finding/Risk/RecommendedAction……基于所给记录未发现重大问题；未给记录：股东批准文件。', status: 'done', deliverables: [{ label: '审批链审查报告', documentId: 'doc-approval-report', kind: 'report' }, { label: '补件清单', path: 'D:/synthetic/补件清单.md', kind: 'checklist' }] });
    assert.equal(svc.status, 200, JSON.stringify(svc.body));
    const storedDeliverables = JSON.parse(svc.body.services[0].deliverables_json);
    assert.equal(storedDeliverables.length, 2);
    assert.equal(storedDeliverables[0].kind, 'report');
    assert.equal(storedDeliverables[0].documentId, 'doc-approval-report');
    assert.equal(storedDeliverables[1].kind, 'checklist');
    assert.equal((await call('/nonlit/services/save', { project_id: project.id, title: 'x', body: 'y', status: 'done', deliverables: [{ kind: 'report' }] })).status, 400); // 缺 label 与引用 400

    // —— 组11 客户端构建产物含本包挂载面（UI 锚点）——
    const built = readFileSync('plugins/dsh-engine/cases/client/cases-client.js', 'utf8');
    const escapeCjk = s => s.replace(/[^\x00-\x7F]/g, ch => '\\u' + ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0'));
    const hasBuilt = s => built.includes(escapeCjk(s));
    assert.ok(built.includes('data-assessments') && built.includes('data-worker-classification') && built.includes('data-approval-chain') && built.includes('data-syllogism-panel'));
    assert.ok(hasBuilt('合规与制度') && hasBuilt('用工分类（前瞻闸）') && hasBuilt('既往工资税费福利/时效问题未涵盖'));
    assert.ok(hasBuilt('已拟公告待实施') && hasBuilt('生成制度修订稿 DOCX') && hasBuilt('导出实施索引 CSV'));
    assert.ok(hasBuilt('不提供自动批准按钮') && hasBuilt('发起审批链审查（发侧会话）') && hasBuilt('转补件任务'));
  } finally {
    await rig.close();
  }
});


section('P04-W11', 'Playbook 全生命周期：编译导入/编辑共享/审查运行/规则簿生成', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs');
  const { default: assert } = await import('node:assert/strict');
  const { createRequire } = await import('node:module');
  const { mkdtempSync, mkdirSync } = await import('node:fs');
  const { join, dirname, resolve } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const { DatabaseSync } = await import('node:sqlite');
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const require2 = createRequire(join(repo, 'shell-source/package.json'));
  const JSZip = require2('jszip');
  const esbuild = require2('esbuild');

  // —— 客户端纯函数（移动保 ID/复制保来源）：esbuild bundle 后 require，react 宿主
  //    external 用 shell 真包加载；纯函数不触 window ——
  mkdirSync(join(repo, 'probes/out'), { recursive: true });
  const clientOut = mkdtempSync(join(repo, 'probes/out', 'abs-p04-w11-client-'));
  const clientBundle = join(clientOut, 'playbooks-client.cjs');
  await esbuild.build({
    entryPoints: [join(repo, 'plugins/dsh-engine/docs/client/playbooks.js')], outfile: clientBundle,
    bundle: true, format: 'cjs', platform: 'node', target: 'es2022', logLevel: 'silent',
    // react 显式 alias 到 shell 宿主包：bundle 落在 probes/out 临时目录，裸名解析
    // 不到宿主 react；纯函数（移动/默认规则）不触 DOM，react 19.3.1 import 无窗口依赖。
    alias: { react: join(repo, 'shell-source/node_modules/react/index.js') },
    define: { 'process.env.NODE_ENV': '"production"' },
  });
  const client = require2(clientBundle);

  // —— 合成 DOCX：指南（3 段+1 表 2 行）与目标合同（嵌套表格+既有未决修订+重复条款×4）——
  const docxOf = bodyXml => {
    const zip = new JSZip();
    zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
    zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
    zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${bodyXml}<w:sectPr/></w:body></w:document>`);
    return zip.generateAsync({ type: 'nodebuffer' });
  };
  const para = (text, extra = '') => `<w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r>${extra}</w:p>`;
  const guideBytes = await docxOf([
    para('验收合格后三十日内支付。'),
    para('双方另有约定的从其约定。可分三期支付。'),
    para('签约即付全款属于禁止性安排。'),
    '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>验收合格后当日结清。</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:tc><w:p><w:r><w:t>逾期不付视为放弃。</w:t></w:r></w:p></w:tc></w:tr></w:tbl>',
  ].join(''));
  const repeatedQuote = '重复条款句子。';
  const targetBytes = await docxOf([
    para('第一条 本合同总价人民币壹佰万元整。'),
    para('第二条 甲方应于验收前支付全部合同款项。'),
    para('第三条 既有审阅段落：', '<w:del w:id="900" w:author="既有审阅者" w:date="2026-12-01T00:00:00Z"><w:r><w:delText>旧条款</w:delText></w:r></w:del><w:ins w:id="901" w:author="既有审阅者" w:date="2026-12-01T00:00:00Z"><w:r><w:t>新条款</w:t></w:r></w:ins>'),
    para('第一处：' + repeatedQuote), para('第二处：' + repeatedQuote), para('第三处：' + repeatedQuote), para('第四处：' + repeatedQuote),
    '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>外层单元格文本。</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>嵌套表格里的保密义务条款。</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:tc></w:tr></w:tbl>',
  ].join(''));

  // —— fake transport：/v1/threads 回合脚本（合成材料，零模型 API）——
  const turnCounts = new Map();
  const bump = key => turnCounts.set(key, (turnCounts.get(key) || 0) + 1);
  let scenario = {};
  let turnSeq = 0;
  const turns = new Map();
  const rig = await absorbRig({ prefix: 'abs-p04-w11-', plugins: ['docs'], domain: 'docs', toolOwner: 'juscite.bridge.juscite-docs',
    extra: async (req, res) => {
      if (!String(req.url).startsWith('/v1/threads')) return false;
      const url = new URL(req.url, 'http://127.0.0.1');
      let raw = ''; for await (const chunk of req) raw += chunk;
      const body = raw ? JSON.parse(raw) : {};
      const send = value => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
      if (req.method === 'POST' && url.pathname === '/v1/threads') { send({ id: 'syn-thread-' + (++turnSeq) }); return true; }
      const newTurn = /\/v1\/threads\/[^/]+\/turns$/.exec(url.pathname);
      if (newTurn && req.method === 'POST') {
        const turnId = 'syn-turn-' + (++turnSeq);
        const prompt = String(body.prompt || '');
        const isRetry = prompt.includes('RETRY REQUIREMENT');
        if (prompt.includes('Convert the supplied human-authored legal playbook')) {
          bump('compile:first');
          if (isRetry) bump('compile:retry');
          if (scenario.hangCompile) turns.set(turnId, { status: 'running' });
          else if (scenario.compile === 'garbage') turns.set(turnId, { status: 'completed', items: [{ kind: 'assistant_text', text: '抱歉，我不能输出JSON结构。' }] });
          else turns.set(turnId, { status: 'completed', items: [{ kind: 'assistant_text', text: JSON.stringify(scenario.compile) }] });
        } else if (prompt.includes('Review the full contract against the playbook')) {
          if (scenario.hangReview) { bump('review:turn:hang'); scenario.hangTurnId = turnId; turns.set(turnId, { status: 'running' }); }
          else { bump('review:turn'); turns.set(turnId, { status: 'completed', items: [{ kind: 'assistant_text', text: JSON.stringify(scenario.review) }] }); }
        } else if (prompt.includes('You create legal compliance rulebooks')) {
          bump('rulebook:turn');
          turns.set(turnId, scenario.rulebook === 'garbage'
            ? { status: 'completed', items: [{ kind: 'assistant_text', text: '（无结构内容）' }] }
            : { status: 'completed', items: [{ kind: 'assistant_text', text: JSON.stringify(scenario.rulebook) }] });
        } else turns.set(turnId, { status: 'completed', items: [{ kind: 'assistant_text', text: '{}' }] });
        send({ turnId });
        return true;
      }
      const interruptMatch = /\/v1\/threads\/[^/]+\/turns\/([^/]+)\/interrupt$/.exec(url.pathname);
      if (interruptMatch && req.method === 'POST') {
        bump('interrupt');
        const value = turns.get(interruptMatch[1]);
        if (value && value.status === 'running') value.status = 'aborted';
        send({ ok: true });
        return true;
      }
      const turnMatch = /\/v1\/threads\/[^/]+\/turns\/([^/]+)$/.exec(url.pathname);
      if (turnMatch && req.method === 'GET') { send(turns.get(turnMatch[1]) || { status: 'running' }); return true; }
      send({});
      return true;
    } });

  // 编译产物脚本（5 种 usage 全覆盖、required/条件/升级动作、段落+表格定位）
  const compiledPlaybook = {
    name: '合成审查指南', description: '', representedParty: '', documentTypes: ['合同'], jurisdictions: ['中国'], rules: [],
    topics: [{ id: 'topic-1', name: '付款主题', rules: [
      { id: 'topic-1-rule-1', name: '付款期限', concept: '付款期限条款', scope: 'clause', required: true, guidance: '',
        standard: { name: '标准', criteria: '验收后三十日内支付', sampleClauses: [
          { text: '验收合格后三十日内支付。', usage: 'preferred', sourceRefs: ['P1'] },
          { text: '验收合格后当日结清。', usage: 'verbatim', sourceRefs: ['T1R1C1'] },
          { text: '双方另有约定的从其约定。', usage: 'illustrative', sourceRefs: ['P2'] } ] },
        fallbacks: [{ name: '回退', criteria: '分期支付', sampleClauses: [{ text: '可分三期支付。', usage: 'accepted', sourceRefs: ['P2'] }] }],
        unacceptable: [{ name: '不可接受', criteria: '验收前全额支付', sampleClauses: [{ text: '签约即付全款。', usage: 'unacceptable', sourceRefs: ['P3'] }] }],
        conditions: ['当合同金额超过壹佰万元时'], actions: [{ scenario: '对方坚持验收前全款', instruction: '升级合伙人处理' }],
        sourceRefs: ['P1', 'P2', 'P3', 'T1R1C1'] },
      { id: 'topic-1-rule-2', name: '逾期后果', concept: '逾期付款后果条款', scope: 'clause', required: false, guidance: '',
        standard: null, fallbacks: [],
        unacceptable: [{ name: '不可接受', criteria: '逾期不付视为放弃', sampleClauses: [{ text: '逾期不付视为放弃。', usage: 'unacceptable', sourceRefs: ['T1R2C1'] }] }],
        conditions: [], actions: [], sourceRefs: ['T1R2C1'] },
      ...['重复条款甲', '重复条款乙', '重复条款丙', '重复条款丁', '保密条款', '嵌套保密', '已知可接受条款', '重复条款短引'].map((name, index) => ({
        id: 'topic-1-rule-' + (index + 3), name, concept: name + '概念', scope: 'clause',
        required: name === '保密条款', guidance: '', standard: null, fallbacks: [], unacceptable: [],
        conditions: [], actions: [], sourceRefs: ['P2'] })) ] }],
  };
  const reviewScript = { summary: '合成审查摘要', findings: [
    { topicId: 'topic-1', ruleId: 'topic-1-rule-1', ruleName: '付款期限', status: 'unacceptable', quote: '甲方应于验收前支付全部合同款项。', location: '第二条', analysis: '验收前全款属不可接受立场', suggestedText: '甲方应于验收合格后三十日内支付全部合同款项。', insertAfter: '' },
    ...['重复条款甲', '重复条款乙', '重复条款丙', '重复条款丁'].map((name, index) => ({
      topicId: 'topic-1', ruleId: 'topic-1-rule-' + (index + 2), ruleName: name, status: 'needs_review',
      quote: ['第一处：', '第二处：', '第三处：', '第四处：'][index] + repeatedQuote, location: '重复条款', analysis: name + '需复核',
      suggestedText: ['第一处：', '第二处：', '第三处：', '第四处：'][index] + repeatedQuote + '（' + name.slice(-1) + '改）', insertAfter: '' })),
    { topicId: 'topic-1', ruleId: 'topic-1-rule-10', ruleName: '重复条款短引', status: 'needs_review', quote: repeatedQuote, location: '重复条款', analysis: '短引应被逐项具名拒绝而非谎称写入', suggestedText: repeatedQuote + '（短引改）', insertAfter: '' },
    { topicId: 'topic-1', ruleId: 'topic-1-rule-6', ruleName: '保密条款', status: 'missing_required', quote: '', location: '', analysis: '合同缺保密条款', suggestedText: '第X条 保密：双方对本合同知悉的对方商业信息保密五年。', insertAfter: '第一条 本合同总价人民币壹佰万元整。' },
    { topicId: 'topic-1', ruleId: 'topic-1-rule-7', ruleName: '嵌套保密', status: 'needs_review', quote: '嵌套表格里的保密义务条款。', location: '嵌套表格', analysis: '嵌套表内保密条款需复核', suggestedText: '嵌套表格里的保密义务条款（修订）。', insertAfter: '' },
    { topicId: 'topic-1', ruleId: 'topic-1-rule-8', ruleName: '已知可接受条款', status: 'acceptable', quote: '第一条 本合同总价人民币壹佰万元整。', location: '第一条', analysis: '可接受', suggestedText: '', insertAfter: '' },
  ] };

  try {
    const docsCall = (path, body) => rig.request(path, body, 'docs');
    const docsApi = async (path, body) => { const value = await docsCall(path, body); assert.equal(value.status, 200, JSON.stringify(value.body)); return value.body; };

    // 底料：指南/目标合同/样本三份真 DOCX
    const guide = (await docsApi('/docx/import', { filename: '审查指南.docx', contentBase64: guideBytes.toString('base64') })).document;
    const target = (await docsApi('/docx/import', { filename: '目标合同.docx', contentBase64: targetBytes.toString('base64') })).document;
    const sampleDoc = (await docsApi('/docx/import', { filename: '样本文书.docx', contentBase64: guideBytes.toString('base64') })).document;

    // —— 断言1（导入后字段与源段/表格定位逐一保留）：编译成功路径 ——
    scenario = { compile: compiledPlaybook };
    const importOk = await docsCall('/playbooks/import-compile', { documentId: guide.id, revision: guide.revision, name: '合成规则库' });
    assert.equal(importOk.status, 200, JSON.stringify(importOk.body));
    const playbook = importOk.body.playbook;
    assert.ok(playbook && playbook.id, '编译成功发布规则库');
    const rule1 = playbook.content.topics[0].rules[0];
    assert.deepEqual(rule1.sourceRefs, ['P1', 'P2', 'P3', 'T1R1C1'], '规则 sourceRefs 段落+表格定位保留');
    assert.equal(rule1.standard.sampleClauses[1].sourceRefs[0], 'T1R1C1', '样例条款表格单元格定位保留');
    const usages = new Set();
    for (const clause of [...rule1.standard.sampleClauses, ...rule1.fallbacks[0].sampleClauses, ...rule1.unacceptable[0].sampleClauses]) usages.add(clause.usage);
    assert.equal(usages.size, 5, '5 种样例 usage 全保留：' + [...usages].join(','));
    assert.equal(rule1.required, true, 'required 保留');
    assert.deepEqual(rule1.conditions, ['当合同金额超过壹佰万元时'], '条件保留');
    assert.deepEqual(rule1.actions, [{ scenario: '对方坚持验收前全款', instruction: '升级合伙人处理' }], '升级动作保留');
    const versions1 = (await docsApi('/playbooks/versions?playbookId=' + playbook.id)).items;
    assert.equal(versions1.length, 1, '编译成功发布 1 条规则版本行');
    assert.equal(versions1[0].source, 'import', '版本行保留来源（source=import）');
    assert.equal(playbook.sourceDocumentId, guide.id, '来源 documentId 冻结');
    assert.equal(playbook.sourceRevision, guide.revision, '来源 revision 冻结');

    // —— 断言2（编译重试唯一性；两连败不发布、无残留）——
    const badRefPlaybook = JSON.parse(JSON.stringify(compiledPlaybook));
    const stripRule1 = JSON.parse(JSON.stringify(badRefPlaybook.topics[0].rules[0]));
    stripRule1.sourceRefs = ['P999'];
    stripRule1.standard.sampleClauses = stripRule1.standard.sampleClauses.map(clause => ({ ...clause, sourceRefs: ['P999'] }));
    stripRule1.fallbacks = stripRule1.fallbacks.map(position => ({ ...position, sampleClauses: position.sampleClauses.map(clause => ({ ...clause, sourceRefs: ['P999'] })) }));
    stripRule1.unacceptable = stripRule1.unacceptable.map(position => ({ ...position, sampleClauses: position.sampleClauses.map(clause => ({ ...clause, sourceRefs: ['P999'] })) }));
    badRefPlaybook.topics[0].rules[0] = stripRule1;
    scenario = { compile: badRefPlaybook };
    const importBad = await docsCall('/playbooks/import-compile', { documentId: guide.id, revision: guide.revision, name: '坏引用规则库' });
    assert.ok(importBad.status >= 400, '坏引用导入具名失败：HTTP ' + importBad.status);
    assert.ok(/could not tie|source/i.test(importBad.body.error || ''), '失败原因指向引用无法回源：' + importBad.body.error);
    assert.equal(turnCounts.get('compile:first') || 0, 3, '成功编译 1 轮 + 坏引用首编 1 轮 + 坏引用重编 1 轮（compile:first 计全部编译轮）');
    assert.equal(turnCounts.get('compile:retry') || 0, 1, '重编恰好一次（唯一重试）');
    const badList = (await docsApi('/playbooks/list')).filter(item => item.name === '坏引用规则库');
    assert.equal(badList.length, 0, '两连败不发布规则库');
    const badVersions = (await docsApi('/playbooks/versions')).items;
    assert.equal(badVersions.filter(row => row.content && row.content.name === '坏引用规则库').length, 0, '无残留版本记录');
    const failedImport = (await docsApi('/playbooks/imports')).items.find(row => row.name === '坏引用规则库');
    assert.equal(failedImport.status, 'failed', '失败导入落 failed 状态');
    assert.equal(failedImport.playbookId, null, '失败导入无 playbook 关联（无残留源记录）');

    // —— 断言3（移动两次/复制/删主题保 ID 与来源；服务端 save 不改写 ID）——
    const clientContent = JSON.parse(JSON.stringify(playbook.content));
    const beforeIds = [...clientContent.topics[0].rules.map(rule => rule.id + ':' + rule.sourceRefs.join('|'))];
    const movedOnce = client.movePlaybookRule(clientContent, 'topic-1-rule-1', { topicId: null });
    assert.notEqual(movedOnce, clientContent, '移动返回新对象（原内容不被原地改写）');
    const movedTwice = client.movePlaybookRule(movedOnce, 'topic-1-rule-1', { topicId: 'topic-1', ruleId: 'topic-1-rule-2', position: 'before' });
    const afterIds = [...movedTwice.rules.map(rule => rule.id + ':' + rule.sourceRefs.join('|')), ...movedTwice.topics[0].rules.map(rule => rule.id + ':' + rule.sourceRefs.join('|'))].sort();
    assert.deepEqual(afterIds, beforeIds.slice().sort(), '移动两次后规则 ID 与来源引用逐一不丢');
    assert.equal(movedOnce.rules[0].id, 'topic-1-rule-1', '第一次移动：规则移出主题进根列表');
    assert.equal(movedTwice.topics[0].rules[0].id, 'topic-1-rule-1', '第二次移动：按 before 目标位回到主题');
    const dupCopy = { ...JSON.parse(JSON.stringify(movedTwice.topics[0].rules[0])), id: 'rule-copy-1', name: '付款期限（副本）' };
    assert.equal(dupCopy.sourceRefs.join(','), movedTwice.topics[0].rules[0].sourceRefs.join(','), '复制一条后来源引用不丢');
    const topicRemoved = { ...movedTwice, rules: [...movedTwice.rules, dupCopy, ...movedTwice.topics[0].rules], topics: [] };
    assert.ok(topicRemoved.rules.length >= 3, '删主题后规则保留在根列表');
    const savedMoved = await docsCall('/playbooks/save', { id: playbook.id, content: topicRemoved, expectedRevision: playbook.revision });
    assert.equal(savedMoved.status, 200, JSON.stringify(savedMoved.body));
    assert.equal(savedMoved.body.revision, playbook.revision + 1, '保存后规则库版本号前进');
    const allIds = [...savedMoved.body.content.rules.map(rule => rule.id)];
    const expectedIds = ['rule-copy-1', 'topic-1-rule-1', ...Array.from({ length: 9 }, (_, index) => 'topic-1-rule-' + (index + 2))];
    assert.equal(allIds.length, expectedIds.length, '删主题+复制后规则总数保持（' + allIds.length + '）');
    assert.deepEqual(allIds.slice().sort(), expectedIds.slice().sort(), '服务端保存后 ID 不被改写');

    // —— 断言4（CAS 409：落后一端保存不覆盖；viewer 越权服务端拒）——
    const staleSave = await docsCall('/playbooks/save', { id: playbook.id, content: clientContent, expectedRevision: playbook.revision });
    assert.equal(staleSave.status, 409, '落后一端保存得 409：' + staleSave.status);
    const shared = await docsCall('/playbooks/share', { id: playbook.id, principals: ['viewer丙'], role: 'viewer' });
    assert.equal(shared.status, 200, 'owner 授权 viewer：' + JSON.stringify(shared.body));
    const viewerSave = await docsCall('/playbooks/save', { id: playbook.id, content: clientContent, expectedRevision: savedMoved.body.revision, principal: 'viewer丙' });
    assert.equal(viewerSave.status, 403, 'viewer 保存越权被服务端拒：' + viewerSave.status);
    const viewerShare = await docsCall('/playbooks/share', { id: playbook.id, principals: ['别人'], role: 'viewer', principal: 'viewer丙' });
    assert.equal(viewerShare.status, 403, 'viewer 分享越权被服务端拒：' + viewerShare.status);

    // —— 断言5（full 审查：missing required 插入位置；重复引文各自定位独立接受/拒绝；
    //      嵌套表格与既有未决修订样本走原生变更或逐项具名原因）——
    scenario = { review: reviewScript };
    const fullRun = await docsCall('/playbooks/run', { playbookId: playbook.id, documentId: target.id, reviewMode: 'strict', reviewScope: 'full' });
    assert.equal(fullRun.status, 200, 'full 审查完成：' + JSON.stringify(fullRun.body).slice(0, 300));
    const missingFinding = fullRun.body.findings.find(finding => finding.status === 'missing_required');
    assert.ok(missingFinding && missingFinding.insertAfter, '缺失 required 给出插入位置 insertAfter');
    assert.ok(missingFinding.edit && missingFinding.edit.changeIds.length > 0, '缺失 required 的建议写入原生修订（changeIds）');
    assert.ok(fullRun.body.findings.some(finding => finding.status === 'acceptable'), 'full 审查保留 acceptable');
    const dupFindings = fullRun.body.findings.filter(finding => (finding.quote || '').includes(repeatedQuote) && finding.quote.length > repeatedQuote.length);
    assert.equal(dupFindings.length, 4, '重复四处同引文按各自更长引用各自定位（' + dupFindings.length + ' 条）');
    const dupIds = dupFindings.flatMap(finding => finding.edit?.changeIds || []);
    assert.equal(dupIds.length, 4, '四处重复引文各写出原生修订');
    assert.equal(new Set(dupIds).size, 4, '四处修订 changeIds 互不重复（独立可接受/拒绝）');
    const shortFinding = fullRun.body.findings.find(finding => finding.quote === repeatedQuote);
    assert.ok(shortFinding && !shortFinding.edit, '短引歧义发现未被谎称写入（无 edit）');
    assert.ok(/Ambiguous|唯一/.test(fullRun.body.error || '') && (fullRun.body.error || '').includes('重复条款短引'),
      '不支持对象逐项具名给原因：' + (fullRun.body.error || '').slice(0, 160));
    const allChangeIds = fullRun.body.findings.flatMap(finding => finding.edit?.changeIds || []);
    assert.ok(allChangeIds.length >= 6, '各发现各自定位出原生修订（changeIds 共 ' + allChangeIds.length + '）');
    assert.equal(new Set(allChangeIds).size, allChangeIds.length, '各发现 changeIds 互不重复');
    assert.equal(fullRun.body.editedRevision, target.revision + 1, '原生修订写入新版本 V' + fullRun.body.editedRevision);
    const trackedBefore = (await docsApi('/docx/tracked-changes?document_id=' + target.id + '&revision=' + fullRun.body.editedRevision)).items;
    assert.ok(trackedBefore.some(row => String(row.id) === '900'), '既有未决修订（w:id 900）仍在');
    const decideOne = await docsApi('/docx/decide', { document_id: target.id, expected_revision: fullRun.body.editedRevision, action: 'reject', change_ids: [allChangeIds[0]] });
    const trackedAfter = (await docsApi('/docx/tracked-changes?document_id=' + target.id + '&revision=' + decideOne.revision)).items;
    assert.ok(trackedAfter.some(row => String(row.id) === String(allChangeIds[1])), '其余修订不受影响（独立接受/拒绝）');
    const nestedEdit = fullRun.body.findings.find(finding => (finding.quote || '').includes('嵌套表格'));
    assert.ok(nestedEdit && (nestedEdit.edit?.changeIds?.length > 0 || (fullRun.body.error || '').includes('未写入')),
      '嵌套表格对象走原生变更或逐项具名给原因，不谎称全量写入');

    // —— 断言6（issues-only 不混入 acceptable）——
    const target2 = (await docsApi('/docx/import', { filename: '目标合同二.docx', contentBase64: targetBytes.toString('base64') })).document;
    scenario = { review: reviewScript };
    const issuesRun = await docsCall('/playbooks/run', { playbookId: playbook.id, documentId: target2.id, reviewScope: 'issues' });
    assert.equal(issuesRun.status, 200, JSON.stringify(issuesRun.body).slice(0, 200));
    assert.ok(!issuesRun.body.findings.some(finding => finding.status === 'acceptable'), 'issues-only 不混入 acceptable');
    assert.ok(issuesRun.body.findings.some(finding => finding.status === 'unacceptable'), 'issues-only 保留 unacceptable');

    // —— 断言7（运行中升版指南保持开始快照；取消不发布新 DOCX；租约回收后旧 claim 不得写终态）——
    scenario = { hangReview: true, review: reviewScript };
    const runAPromise = docsCall('/playbooks/run', { playbookId: playbook.id, documentId: target.id, reviewScope: 'full' }).catch(() => {});
    await new Promise(resolve => setTimeout(resolve, 1200));
    const runAId = (await docsApi('/playbooks/runs?playbookId=' + playbook.id)).items[0].id;
    let runA = (await docsApi('/playbooks/status?runId=' + encodeURIComponent(runAId)));
    assert.equal(runA.status, 'running', '挂起 run 处于 running');
    const snapshotRevision = runA.playbookRevision;
    const currentBefore = await docsApi('/playbooks/get?id=' + playbook.id);
    const upgraded = await docsCall('/playbooks/save', { id: playbook.id, content: { ...savedMoved.body.content, name: '升版后的规则库' }, expectedRevision: currentBefore.revision });
    assert.equal(upgraded.status, 200, '运行中编辑指南并升版');
    runA = (await docsApi('/playbooks/status?runId=' + encodeURIComponent(runAId)));
    assert.equal(runA.playbookRevision, snapshotRevision, '已启动 run 保持开始快照（revision 不随升版变化）');
    const cancelled = await docsCall('/playbooks/cancel', { runId: runAId });
    assert.equal(cancelled.status, 200);
    assert.ok(['cancelled', 'failed'].includes(cancelled.body.status), '取消后 run 终态：' + cancelled.body.status);
    assert.equal(cancelled.body.editedRevision ?? null, null, '取消后不发布新 DOCX');
    assert.equal(cancelled.body.findings.length, 0, '取消后无半份发现');
    assert.ok((turnCounts.get('interrupt') || 0) >= 1, '取消触发 Pi 回合 interrupt');
    await runAPromise;
    // 重启恢复：杀 worker（heartbeat 置 2 分钟前）→ force resume 读前次已完成回合，不新发回合
    const docsDb = new DatabaseSync(process.env.JUSCITE_DOCS_DB);
    const runBPromise = docsCall('/playbooks/run', { playbookId: playbook.id, documentId: target2.id, reviewScope: 'full' }).catch(() => {});
    await new Promise(resolve => setTimeout(resolve, 1200));
    const runBId = (await docsApi('/playbooks/runs?playbookId=' + playbook.id)).items.find(row => row.id !== runAId).id;
    const runB = (await docsApi('/playbooks/status?runId=' + encodeURIComponent(runBId)));
    assert.equal(runB.status, 'running', '第二个挂起 run 处于 running');
    const staleToken = runB.claimToken;
    docsDb.exec(`UPDATE playbook_runs SET updated_at='${new Date(Date.now() - 3 * 60_000).toISOString()}' WHERE id='${runBId}'`);
    docsDb.close();
    const hangsBefore = turnCounts.get('review:turn:hang') || 0;
    const reviewsBefore = turnCounts.get('review:turn') || 0;
    turns.set(scenario.hangTurnId, { status: 'completed', items: [{ kind: 'assistant_text', text: JSON.stringify(reviewScript) }] });
    const resumed = await docsCall('/playbooks/run', { resumeRunId: runBId, force: true });
    assert.equal(resumed.status, 200, '重启恢复完成：' + JSON.stringify(resumed.body).slice(0, 200));
    assert.equal(resumed.body.status, 'completed', '恢复后 run 完成');
    assert.equal(turnCounts.get('review:turn:hang') || 0, hangsBefore, '恢复未新发挂起回合');
    assert.equal(turnCounts.get('review:turn') || 0, reviewsBefore, '重启恢复读前次回合结果，不重发付费回合');
    const resumedRow = new DatabaseSync(process.env.JUSCITE_DOCS_DB);
    const oldClaimWrites = resumedRow.prepare("UPDATE playbook_runs SET status='failed', error='旧claim写终态' WHERE id=? AND status='running' AND claim_token=?").run(runBId, staleToken);
    resumedRow.close();
    assert.equal(oldClaimWrites.changes, 0, '租约回收后旧 claim 不得写新终态');
    await runBPromise;

    // —— 断言8（规则簿：8 格式与 tags 保 schema；中文列名不截断；无权限样本不读取；非法/空结果不保存；确认后列可被 run_playbook 消费）——
    const faqSet = [
      { question: '合同是否约定保密期限？', column_name: '保密期限', prompt: '检查保密期限条款', format: 'yes_no', category: '保密', severity: 'error', rationale: '保密缺失风险高', tags: ['保密', '期限'] },
      { question: '付款方式是什么？', column_name: '付款方式', prompt: '提取付款方式', format: 'text', severity: 'info', rationale: '基础信息' },
      { question: '合同分几期支付？', column_name: '支付期数', prompt: '数出支付期数', format: 'number', severity: 'info', rationale: '基础信息' },
      { question: '违约金比例是多少？', column_name: '违约金比例', prompt: '提取违约金比例', format: 'percentage', severity: 'warning', rationale: '过高需提示' },
      { question: '合同金额是多少？', column_name: '合同金额', prompt: '提取合同金额', format: 'currency', severity: 'info', rationale: '基础信息' },
      { question: '签署日期是什么？', column_name: '签署日期', prompt: '提取签署日期', format: 'date', severity: 'info', rationale: '基础信息' },
      { question: '争议解决方式是什么？', column_name: '争议解决', prompt: '提取争议解决方式', format: 'bulleted_list', severity: 'warning', rationale: '需逐项列出' },
      { question: '合同类型标签是什么？', column_name: '类型标签', prompt: '给合同打类型标签', format: 'tag', severity: 'info', rationale: '分类用', tags: ['采购', '服务'] },
      { question: '续约条款是什么？', column_name: '续约条款', prompt: '提取续约条款', format: 'weird_format', severity: 'info', rationale: '自由文本' },
    ];
    scenario = { rulebook: { title: '租赁合规规则簿', faqs: faqSet } };
    const rulebookDraft = await docsCall('/rulebooks/generate', { documentType: '租赁合同', sampleDocumentId: sampleDoc.id, revision: sampleDoc.revision, count: 9 });
    assert.equal(rulebookDraft.status, 200, '规则簿草稿生成：' + JSON.stringify(rulebookDraft.body).slice(0, 200));
    assert.equal(rulebookDraft.body.faqs.length, 9, '条目数不超过请求（9）');
    const draftFormats = new Set(rulebookDraft.body.faqs.map(faq => faq.format));
    for (const format of ['text', 'bulleted_list', 'number', 'currency', 'yes_no', 'date', 'tag', 'percentage']) assert.ok(draftFormats.has(format), '8 种 format 保 schema：缺 ' + format);
    assert.equal(rulebookDraft.body.faqs[0].column_name, '保密期限', '中文列名沿显式字段不截断');
    assert.deepEqual(rulebookDraft.body.faqs[0].tags, ['保密', '期限'], 'tags 保 schema');
    assert.equal(rulebookDraft.body.faqs[8].format, 'text', 'unknown format 回 text');
    assert.equal(rulebookDraft.body.faqs[8].formatWasUnknown, true, 'unknown format 明确标可编辑');
    assert.equal(rulebookDraft.body.sample_range.total > 0, true, '样本读取范围披露（total=' + rulebookDraft.body.sample_range.total + '）');
    // 无权限/不存在样本不读取：具名 404 且不耗模型回合
    const rulebookTurnsBefore = turnCounts.get('rulebook:turn') || 0;
    const noSample = await docsCall('/rulebooks/generate', { documentType: '租赁合同', sampleDocumentId: '不存在样本', count: 3 });
    assert.equal(noSample.status, 404, '不存在的样本不读取（404）：' + noSample.status);
    assert.equal(turnCounts.get('rulebook:turn') || 0, rulebookTurnsBefore, '无权限样本不耗模型回合');
    // LLM 非法/空结果不保存
    scenario = { rulebook: 'garbage' };
    const garbageDraft = await docsCall('/rulebooks/generate', { documentType: '租赁合同', count: 3 });
    assert.equal(garbageDraft.status, 502, 'LLM 非法结果具名 502：' + garbageDraft.status);
    // 用户预览修改两列后确认保存 → 同一 tabular 模板（source=llm）
    const editedFaqs = rulebookDraft.body.faqs.map((faq, index) => index === 0
      ? { ...faq, column_name: '保密期限（改）', rationale: '保密缺失风险高（用户改）' }
      : index === 1 ? { ...faq, prompt: '提取付款方式（用户改）' } : faq);
    scenario = {};
    const confirmed = await docsCall('/rulebooks/confirm', { draftId: rulebookDraft.body.draftId, title: '租赁合规规则簿', faqs: editedFaqs });
    assert.equal(confirmed.status, 200, '确认保存：' + JSON.stringify(confirmed.body).slice(0, 200));
    assert.equal(confirmed.body.source, 'llm', '确认后 source=llm');
    const rulebookPlaybook = confirmed.body.playbook;
    assert.equal(rulebookPlaybook.kind, 'rulebook', '存为同一 tabular 模板（kind=rulebook）');
    assert.equal(rulebookPlaybook.content.rules[0].name, '保密期限（改）', '用户改的中文列名保显式字段');
    assert.ok(rulebookPlaybook.columns && rulebookPlaybook.columns.length === 9, 'columns_config 随规则库保存（9 列）');
    const reConfirm = await docsCall('/rulebooks/confirm', { draftId: rulebookDraft.body.draftId, faqs: editedFaqs });
    assert.equal(reConfirm.status, 409, '草稿不能重复确认：' + reConfirm.status);
    // 确认后的列可被 run_playbook 消费（对话工具面）：按规则簿自身规则名出发现
    scenario = { review: { summary: '规则簿审查摘要', findings: [
      { topicId: null, ruleId: null, ruleName: '保密期限（改）', status: 'unacceptable', quote: '第二条 甲方应于验收前支付全部合同款项。', location: '第二条', analysis: '规则簿列审查发现', suggestedText: '第二条 甲方应于验收合格后三十日内支付全部合同款项。', insertAfter: '' },
    ] } };
    const toolRun = await rig.tool('run_playbook', { playbook_id: rulebookPlaybook.id, document_id: target2.id, review_scope: 'issues' });
    assert.ok(toolRun && toolRun.id, 'run_playbook 消费确认后的规则库：' + JSON.stringify(toolRun).slice(0, 200));
    assert.ok(toolRun.findings.some(finding => finding.status === 'unacceptable'), 'run_playbook 返回发现');
  } finally {
    await rig.close();
  }
});

section('P04-W52', '对手方变更 AI 分诊（accept/review/reject）与审查人名显示偏好', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs');
  const { default: assert } = await import('node:assert/strict');
  const { readFileSync } = await import('node:fs');
  const { join } = await import('node:path');

  // —— 纯函数直 import 真插件模块（parseVerdicts：闭集/重复冲突/缺项补录/纯序号/围栏/半截）——
  const reviewModule = await import('../plugins/dsh-engine/cases/contract-reviews.js');
  const closedSet = reviewModule.parseVerdicts('[{"changeId":"A","verdict":"maybe","reason":"x"}]', ['A']);
  assert.equal(closedSet.verdicts.length, 1, '闭集外项不进结果（缺项补录一条）');
  assert.equal(closedSet.verdicts[0].verdict, 'review', '闭集外取值按缺项补录为 review');
  assert.equal(closedSet.verdicts[0].inferred, true, '补录项标 inferred:true');
  const dup = reviewModule.parseVerdicts('[{"changeId":"A","verdict":"accept","reason":"先值"},{"changeId":"A","verdict":"reject","reason":"后值"}]', ['A']);
  assert.equal(dup.verdicts.length, 1, '重复 changeId 只保留一条');
  assert.equal(dup.verdicts[0].verdict, 'accept', '重复 changeId 保留先值不后值覆盖');
  assert.deepEqual(dup.conflicts, ['A'], '重复 changeId 记冲突');
  assert.deepEqual(dup.missing, [], '全覆盖时 missing 为空');
  const backfill = reviewModule.parseVerdicts('[{"changeId":"A","verdict":"accept","reason":"r"}]', ['A', 'B']);
  assert.deepEqual(backfill.missing, ['B'], '未覆盖 id 记入 missing');
  assert.equal(backfill.verdicts[1].verdict, 'review', '缺项按 review 补录');
  assert.equal(backfill.verdicts[1].inferred, true, '缺项补录标 inferred:true');
  const ordinal = reviewModule.parseVerdicts('[{"changeId":"1","verdict":"accept","reason":"r"}]', ['C-1']);
  assert.equal(ordinal.verdicts[0].verdict, 'review', '纯序号不当身份（丢弃后缺项补录）');
  assert.deepEqual(ordinal.missing, ['C-1'], '纯序号项不入结果集');
  const fenced = reviewModule.parseVerdicts('前置说明\n```json\n[{"changeId":"A","verdict":"reject","reason":"触碰底线"}]\n```', ['A']);
  assert.equal(fenced.verdicts[0].verdict, 'reject', '剥 ``` 围栏后可解析（含前置文本）');
  assert.equal(fenced.verdicts[0].reason, '触碰底线', 'reason 非空项原样保留');
  assert.equal(reviewModule.parseVerdicts('[{"changeId":"A","verdict":"acc', ['A']), null, '半截 JSON 返回 null');
  assert.equal(reviewModule.parseVerdicts('不是数组', ['A']), null, '非数组返回 null');
  assert.deepEqual(reviewModule.parseVerdicts('[]', ['A']).missing, ['A'], '模型输出空数组时输入项按缺项补录');
  assert.equal(reviewModule.parseVerdicts('没有任何括号', ['A']), null, '无 JSON 数组形状返回 null');

  // —— 隔离资料根 + fake turn transport（合成材料，零模型 API）——
  const NICK_SENTINEL = '界面昵称保密值';
  const REVIEWER_V1 = '快照审查人甲', REVIEWER_V2 = '快照审查人乙';
  const verdictScript = new Map([
    ['C-001', 'accept'], ['C-002', 'review'], ['C-003', 'reject'], ['C-004', 'accept'],
    ['C-005', 'review'], ['C-006', 'review'], ['C-007', 'accept'], ['C-008', 'reject'],
  ]);
  const reasonScript = new Map([
    ['C-001', '常规修改，无害'], ['C-002', '条款力度待谈判'], ['C-003', '单方偏向对方'], ['C-004', '文字校订，无碍'],
    ['C-005', '缺少适用规则：规则快照无该条款'], ['C-006', '缺少上下文：before 超出可见范围'],
    ['C-007', '有利于我方'], ['C-008', '触碰底线条款'],
  ]);
  const fakeVerdictText = ids => JSON.stringify(ids.map(id => ({ changeId: id, verdict: verdictScript.get(id) || 'review', reason: reasonScript.get(id) || '待人工核对' })));
  // 8 条合成变更：同文四处不同 scope/语境 4 个不同 changeId、1 缺规则、1 缺上下文、2 正常
  const sameBefore = '验收合格后三十日内支付。', sameAfter = '验收合格后十日内支付。';
  const triageChanges = [
    { changeId: 'C-001', documentId: 'doc-9', baseRevision: '2', author: '对方律所', type: 'deletion', before: sameBefore, after: '', scope: '第一条付款' },
    { changeId: 'C-002', documentId: 'doc-9', baseRevision: '2', author: '对方律所', type: 'replacement', before: sameBefore, after: sameAfter, scope: '第五条验收' },
    { changeId: 'C-003', documentId: 'doc-9', baseRevision: '2', author: '对方律所', type: 'insertion', before: '', after: '对方享有无条件解约权', scope: '第九条解除' },
    { changeId: 'C-004', documentId: 'doc-9', baseRevision: '2', author: '对方律所', type: 'deletion', before: sameBefore, after: '', scope: '附件三商务' },
    { changeId: 'C-005', documentId: 'doc-9', baseRevision: '2', author: '对方律所', type: 'replacement', before: '尽调过渡期九十日', after: '尽调过渡期六十日', scope: '第四条尽调' },
    { changeId: 'C-006', documentId: 'doc-9', baseRevision: '2', author: '对方律所', type: 'deletion', before: '（超出上下文的长段引用……）', after: '', scope: '未知位置' },
    { changeId: 'C-007', documentId: 'doc-9', baseRevision: '2', author: '对方律所', type: 'insertion', before: '', after: '双方互负保密义务', scope: '第二条保密' },
    { changeId: 'C-008', documentId: 'doc-9', baseRevision: '2', author: '对方律所', type: 'replacement', before: '赔偿上限为一百万元', after: '赔偿不设上限', scope: '第六条责任' },
  ];
  const RULES_SNAPSHOT = '我方常用立场：付款期限不超过十五日；赔偿上限一百万元；不得出现单方解约权。底线：无限责任条款一票否决。';
  const halfText = '[{"changeId":"D-1","verdict":"acc';
  let threadSeq = 0, turnSeq = 0;
  const turnTexts = new Map();            // turnId → 最终 assistant_text
  const turnPolls = new Map();            // turnId → GET 轮询次数
  const turnsByClientRequest = new Map(); // clientRequestId → turnId（同 ID 幂等回同回合）
  const clientRequestCreates = new Map(); // clientRequestId → 实际建回合次数
  const triageTurnBodies = [];            // 每次真实创建的分诊回合请求体
  let mode = 'ok';                        // 'ok' | 'half' | 'stream-drop' | 'hang'
  const send = (res, value) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };

  const rig = await absorbRig({ plugins: ['cases', 'docs', 'workspace'], extra: async (req, res) => {
    if (!String(req.url).startsWith('/v1/threads')) return false;
    const u = new URL(req.url, 'http://127.0.0.1');
    let raw = ''; for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : {};
    if (req.method === 'POST' && u.pathname === '/v1/threads') { send(res, { id: 'tri-thread-' + (++threadSeq) }); return true; }
    if (req.method === 'POST' && /\/v1\/threads\/[^/]+\/turns$/.test(u.pathname)) {
      const clientRequestId = String(body.clientRequestId || '');
      if (turnsByClientRequest.has(clientRequestId)) { send(res, { turnId: turnsByClientRequest.get(clientRequestId) }); return true; }
      const turnId = 'tri-turn-' + (++turnSeq);
      turnsByClientRequest.set(clientRequestId, turnId);
      clientRequestCreates.set(clientRequestId, (clientRequestCreates.get(clientRequestId) || 0) + 1);
      triageTurnBodies.push(body);
      turnPolls.set(turnId, 0);
      const listed = ((String(body.prompt || '').match(/对手方变更清单（每行一条，changeId 为稳定身份）：\n([\s\S]*)$/) || [])[1] || '')
        .split('\n').filter(Boolean).map(line => JSON.parse(line.replace(/^\d+\. /, '')));
      if (mode === 'half') turnTexts.set(turnId, halfText);
      else if (mode === 'hang') turnTexts.set(turnId, '');
      else turnTexts.set(turnId, fakeVerdictText(listed.map(item => item.changeId)));
      send(res, { turnId });
      return true;
    }
    const poll = /\/v1\/threads\/[^/]+\/turns\/([^/]+)$/.exec(u.pathname);
    if (poll && req.method === 'GET') {
      const turnId = poll[1];
      const nth = (turnPolls.get(turnId) || 0) + 1;
      turnPolls.set(turnId, nth);
      const text = turnTexts.get(turnId) || '';
      if (mode === 'hang') { send(res, { status: 'running' }); return true; }
      if (mode === 'stream-drop' && nth >= 2) { res.destroy(); return true; }
      if (mode === 'stream-drop' && nth === 1) { send(res, { status: 'running', items: text ? [{ kind: 'assistant_text', text }] : [] }); return true; }
      send(res, { status: 'completed', items: text ? [{ kind: 'assistant_text', text }] : [] });
      return true;
    }
    send(res, {}); return true;
  } });

  try {
    const casesApi = async (path, payload) => rig.request(path, payload, 'cases');
    const getPrefs = async () => rig.request('/profile-preferences', undefined, 'workspace');
    const postPrefs = async (payload) => rig.request('/profile-preferences', payload, 'workspace');

    // —— 预期四组（偏好）：初始为空 → 两字段独立保存互不覆盖 → 控制字符/超长 400 → 重启后保留 → 清空一项不影响另一项 ——
    const initial = await getPrefs();
    assert.equal(initial.status, 200, 'GET profile-preferences 路由挂载：' + JSON.stringify(initial.body));
    assert.deepEqual({ nickname: initial.body.nickname, contractReviewerName: initial.body.contractReviewerName }, { nickname: '', contractReviewerName: '' }, '本机偏好初始为空');
    const setNick = await postPrefs({ nickname: NICK_SENTINEL });
    assert.equal(setNick.status, 200, '独立保存昵称：' + JSON.stringify(setNick.body));
    assert.equal(setNick.body.nickname, NICK_SENTINEL);
    assert.equal(setNick.body.contractReviewerName, '', '只提交本行字段，另一字段不受影响');
    const afterNick = await getPrefs();
    assert.deepEqual({ nickname: afterNick.body.nickname, contractReviewerName: afterNick.body.contractReviewerName }, { nickname: NICK_SENTINEL, contractReviewerName: '' }, '回显：昵称已存、审查人名仍空');
    const setReviewer = await postPrefs({ contractReviewerName: REVIEWER_V1 });
    assert.equal(setReviewer.status, 200);
    assert.equal(setReviewer.body.nickname, NICK_SENTINEL, '保存审查人名不动昵称');
    const controlReject = await postPrefs({ nickname: '坏值\x01控制字符' });
    assert.equal(controlReject.status, 400, '控制字符拒绝：' + controlReject.status);
    assert.equal(controlReject.body.ok, false);
    assert.equal(controlReject.body.code, 'invalid_request', '错误风格与 profile.js 一致（invalid_request）');
    const longReject = await postPrefs({ contractReviewerName: '长'.repeat(61) });
    assert.equal(longReject.status, 400, '超过 60 字符拒绝：' + longReject.status);
    const unchanged = await getPrefs();
    assert.deepEqual({ nickname: unchanged.body.nickname, contractReviewerName: unchanged.body.contractReviewerName }, { nickname: NICK_SENTINEL, contractReviewerName: REVIEWER_V1 }, '写入异常不报成功且原值不被破坏');
    await rig.reopen();
    const afterRestart = await getPrefs();
    assert.deepEqual({ nickname: afterRestart.body.nickname, contractReviewerName: afterRestart.body.contractReviewerName }, { nickname: NICK_SENTINEL, contractReviewerName: REVIEWER_V1 }, '重启后偏好文件持久（原子 JSON 档）');

    // —— 底料：非诉项目 + 一份审查任务（reviewId 关联分诊留档）——
    const project = (await casesApi('/nonlit/save', { title: 'P04-W52 探针项目', party_name: '合成对方', kind: 'nonlit', status: 'active' })).body.project;
    const created = await casesApi('/nonlit/reviews/create', { project_id: project.id, title: 'R1对手方变更分诊审查', stance: '服务接受方', text: '第一条　验收合格后三十日内支付。\n第二条　双方互负保密义务。\n第六条　赔偿上限为一百万元。' });
    assert.equal(created.status, 200, '审查任务创建：' + JSON.stringify(created.body).slice(0, 200));
    assert.equal(created.body.review.reviewerName, REVIEWER_V1, '第一个任务 reviewerName=当时偏好');
    const reviewId = created.body.review.id;
    const postTriage = async (changes, rulesSnapshot = RULES_SNAPSHOT, id = reviewId) => casesApi('/nonlit/reviews/changes/triage', { changes, rulesSnapshot, reviewId: id });
    const triageRows = async (id = reviewId) => (await rig.request('/nonlit/reviews/changes/triage?reviewId=' + encodeURIComponent(id), undefined, 'cases')).body.triages;

    // —— 预期一组：8 条各得 verdict+理由；同文四处按 scope 分列不合并；缺规则/缺上下文=review 且写明缺什么；不自动 accept ——
    mode = 'ok';
    const first = await postTriage(triageChanges);
    assert.equal(first.status, 200, '分诊路由：' + JSON.stringify(first.body).slice(0, 200));
    assert.equal(first.body.ok, true, '分诊完成 ok:true');
    const verdicts = first.body.triage.verdicts;
    assert.equal(verdicts.length, 8, '8 条各得结论（无缺项）');
    assert.deepEqual(first.body.triage.missing, [], '全覆盖 missing 空');
    assert.deepEqual(first.body.triage.conflicts, [], '无重复冲突');
    assert.deepEqual(verdicts.map(item => item.changeId), triageChanges.map(item => item.changeId), '同文四处按 scope 分列 4 个不同 changeId 一一对应不合并');
    assert.ok(verdicts.every(item => ['accept', 'review', 'reject'].includes(item.verdict) && item.reason), '每条 verdict 在闭集且理由非空');
    const c5 = verdicts.find(item => item.changeId === 'C-005'), c6 = verdicts.find(item => item.changeId === 'C-006');
    assert.equal(c5.verdict, 'review', '缺规则条 verdict=review');
    assert.match(c5.reason, /缺少适用规则/, '缺规则理由写明缺什么');
    assert.equal(c6.verdict, 'review', '缺上下文条 verdict=review');
    assert.match(c6.reason, /缺少上下文/, '缺上下文理由写明缺什么');
    assert.deepEqual(verdicts.filter(item => item.changeId === 'C-005' || item.changeId === 'C-006').map(item => item.verdict), ['review', 'review'], '服务端不把待审自动升级为接受（不自动 accept）');
    assert.ok(verdicts.every(item => item.inferred !== true), '全覆盖时无 inferred 补录');
    const savedRows = await triageRows();
    assert.equal(savedRows.filter(row => row.status === 'final').length, 8, '8 条 final 留档');
    assert.deepEqual([...new Set(savedRows.map(row => row.change_id))].sort(), [...triageChanges.map(item => item.changeId)].sort(), '留档 change_id 与输入一一对应');
    const promptBody = triageTurnBodies[0];
    assert.equal(promptBody.toolPolicy, 'none', '真实 Pi turn toolPolicy=none');
    assert.match(promptBody.prompt, /不得自动放行/, 'TRIAGE_PROMPT 逐段转写进回合提示');
    assert.ok(promptBody.prompt.includes(RULES_SNAPSHOT), '规则快照全文随回合注入');
    assert.ok(!promptBody.prompt.includes(NICK_SENTINEL), '界面昵称不出现在模型 prompt');
    assert.equal(typeof promptBody.clientRequestId, 'string', 'clientRequestId 已生成');
    assert.ok(promptBody.clientRequestId.startsWith('triage:'), 'clientRequestId=triage:+入参稳定摘要');
    const firstClientRequestId = first.body.clientRequestId;

    // —— 预期二（幂等）：同入参重试同 clientRequestId、同结果、不重发回合 ——
    const replay = await postTriage(triageChanges);
    assert.equal(replay.status, 200);
    assert.equal(replay.body.ok, true);
    assert.deepEqual(replay.body.triage, first.body.triage, '同入参重试幂等同结果');
    assert.equal(replay.body.clientRequestId, firstClientRequestId, '同一入参重试同 clientRequestId');
    assert.equal(clientRequestCreates.get(firstClientRequestId), 1, '同 clientRequestId 幂等：不重发付费回合');

    // —— 必补·失败：changeId 缺失/入参重复 400；读回缺 reviewId 400 ——
    const missingId = await casesApi('/nonlit/reviews/changes/triage', { changes: [{ documentId: 'doc-9' }], rulesSnapshot: RULES_SNAPSHOT });
    assert.equal(missingId.status, 400, 'changeId 缺失 400：' + missingId.status);
    assert.match(missingId.body.message, /changeId/);
    const dupInput = await casesApi('/nonlit/reviews/changes/triage', { changes: [{ changeId: 'X-1' }, { changeId: 'X-1' }], rulesSnapshot: RULES_SNAPSHOT });
    assert.equal(dupInput.status, 400, '入参重复 changeId 400：' + dupInput.status);
    assert.match(dupInput.body.message, /重复/);
    const noReviewId = await rig.request('/nonlit/reviews/changes/triage', undefined, 'cases');
    assert.equal(noReviewId.status, 400, '读回缺 reviewId 400：' + noReviewId.status);

    // —— 预期二（半截 JSON）：triage_incomplete + raw 留档，不声称已全部分诊 ——
    mode = 'half';
    const half = await postTriage([{ changeId: 'D-1', documentId: 'doc-9', baseRevision: '2', author: '对方律所', type: 'deletion', before: sameBefore, after: '', scope: '半截回放' }, { changeId: 'D-2', documentId: 'doc-9', baseRevision: '2', author: '对方律所', type: 'insertion', before: '', after: '新增条款', scope: '半截回放' }]);
    assert.equal(half.status, 200, '半截 JSON 返回信封：' + half.status);
    assert.equal(half.body.ok, false, '不声称 ok');
    assert.equal(half.body.code, 'triage_incomplete', '具名 triage_incomplete');
    assert.equal(half.body.rawSaved, true, 'rawSaved:true');
    const halfRows = await triageRows();
    const dRows = halfRows.filter(row => row.change_id === 'D-1' || row.change_id === 'D-2');
    assert.equal(dRows.length, 2, 'D-1/D-2 各留档一行');
    assert.ok(dRows.every(row => row.status === 'raw'), '半截 JSON 以 status=raw 留档（不冒充 final）');
    assert.ok(dRows.every(row => { try { return JSON.parse(row.raw_json).raw === halfText } catch { return false } }), 'raw_json 存模型原文');
    assert.equal(halfRows.filter(row => (row.change_id === 'D-1' || row.change_id === 'D-2') && row.status === 'final').length, 0, '无部分 final 结果冒全量');

    // —— 预期二（断流）：完整 JSON 已得、尾帧丢失 → salvage 正常落库 ——
    mode = 'stream-drop';
    const salvaged = await postTriage([{ changeId: 'E-1', documentId: 'doc-9', baseRevision: '2', author: '对方律所', type: 'deletion', before: sameBefore, after: '', scope: '断流回放' }, { changeId: 'E-2', documentId: 'doc-9', baseRevision: '2', author: '对方律所', type: 'insertion', before: '', after: '双方互负保密义务', scope: '断流回放' }]);
    assert.equal(salvaged.status, 200, '断流抢救：' + JSON.stringify(salvaged.body).slice(0, 200));
    assert.equal(salvaged.body.ok, true, '完整 JSON 已得 → 抢救成功');
    assert.equal(salvaged.body.salvaged, true, '回执标 salvaged:true（收尾丢失仍落库）');
    assert.ok(salvaged.body.triage.verdicts.every(item => ['accept', 'review', 'reject'].includes(item.verdict) && item.reason), '抢救结果契约齐');
    const eRows = (await triageRows()).filter(row => row.change_id === 'E-1' || row.change_id === 'E-2');
    assert.equal(eRows.filter(row => row.status === 'final').length, 2, '断流完整 JSON 正常落库（final）');

    // —— 必补·取消：中断不重试不 fallback，无部分 final 结果冒全量 ——
    mode = 'hang';
    const beforeCancelCreates = [...clientRequestCreates.values()].reduce((sum, n) => sum + n, 0);
    const beforeCancelThreads = threadSeq;
    const route = rig.host.connectionFetchResolve('/api/juscite-cases/nonlit/reviews/changes/triage');
    assert.ok(route, 'cases 分诊路由可解析');
    const controller = new AbortController();
    const cancelPromise = route.fetch(new Request(rig.base + '/api/juscite-cases/nonlit/reviews/changes/triage', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ changes: [{ changeId: 'F-1', documentId: 'doc-9', baseRevision: '2', author: '对方律所', type: 'deletion', before: sameBefore, after: '', scope: '取消回放' }], rulesSnapshot: RULES_SNAPSHOT, reviewId }),
      signal: controller.signal,
    }));
    await new Promise(resolve => setTimeout(resolve, 1200));
    controller.abort();
    let cancelOutcome = '';
    try { const response = await cancelPromise; cancelOutcome = 'status:' + response.status; }
    catch (error) { cancelOutcome = 'rejected:' + (error && error.name); }
    assert.match(cancelOutcome, /status:5|abort/i, '取消后回合请求中断（' + cancelOutcome + '）');
    await new Promise(resolve => setTimeout(resolve, 800));
    const afterCancelCreates = [...clientRequestCreates.values()].reduce((sum, n) => sum + n, 0);
    assert.equal(afterCancelCreates, beforeCancelCreates + 1, '取消只发过一次回合（不重试不 fallback）');
    assert.equal(threadSeq, beforeCancelThreads + 1, '取消后不再新建会话调用');
    const fRows = (await triageRows()).filter(row => row.change_id === 'F-1');
    assert.equal(fRows.filter(row => row.status === 'final').length, 0, '取消后无部分 final 结果冒全量');

    // —— 预期三：审查人名快照——老任务不随新偏好漂移；displayAuthor=快照或输入 author；DOCX author 语义不变 ——
    // [主审改口 2026-12-17 契约同步] P03-W52（849b105f）收紧 docs /review/revisions：导出修订
    // 请求须带可落痕条款定位（整数 start/end 且单段内），无一可落痕 → 400「所选修订无一可落痕
    // （缺条款/跨段/定位缺失）：首版不导出且明示」。原预期三在从未运行、无意见的审查上直接导出
    // （旧契约空 edits 出新文档 200）——按新契约先给审查补一条可落痕意见（条款=原文句，
    // start/end 单段内）并选定，再走 200 导出正路；displayAuthor/last_export 断言原样保留。
    const placeSelectableIssue = async (id, quote, replacement) => {
      const item = await rig.request('/nonlit/reviews/item?id=' + encodeURIComponent(id), undefined, 'cases');
      assert.equal(item.status, 200, JSON.stringify(item.body));
      const text = item.body.review.original_text;
      const start = text.indexOf(quote);
      assert.ok(start >= 0 && !/[\r\n]/.test(text.slice(start, start + quote.length)), '定位句须单段落在原文内：' + quote);
      const { DatabaseSync } = await import('node:sqlite');
      const db = new DatabaseSync(join(rig.root, 'registry.db'));
      try {
        // 创建时即预生成 segment/independent/cross 步行——把可落痕意见写进既有 segment:0 步
        const written = db.prepare("UPDATE nonlit_review_steps SET status='completed', result_json=?, updated_at=? WHERE id=? AND review_id=?")
          .run(JSON.stringify([{ id: id + ':segment:0:issue:0', start, end: start + quote.length, quote, replacement,
            reason: '合成意见：条款定位可落痕', severity: 'high', sources: ['合成来源'], links: [],
            source: { stepId: id + ':segment:0', phase: 'segment', part: 0, threadId: 'syn-thread', turnId: 'syn-turn' } }]),
            Date.now(), id + ':segment:0', id);
        assert.equal(written.changes, 1, 'segment:0 步行应存在（创建时预生成）');
      } finally { db.close(); }
      const selected = await casesApi('/nonlit/reviews/select', { id, expectedRevision: item.body.review.revision, ids: [id + ':segment:0:issue:0'] });
      assert.equal(selected.status, 200, '选定可落痕意见：' + JSON.stringify(selected.body).slice(0, 200));
    };
    const setReviewerV2 = await postPrefs({ contractReviewerName: REVIEWER_V2 });
    assert.equal(setReviewerV2.status, 200);
    assert.equal(setReviewerV2.body.nickname, NICK_SENTINEL, '改审查人名不动昵称');
    const second = await casesApi('/nonlit/reviews/create', { project_id: project.id, title: 'R2换任后审查', stance: '服务接受方', text: '第一条　内容一。\n' });
    assert.equal(second.status, 200);
    assert.equal(second.body.review.reviewerName, REVIEWER_V2, '第二个任务用新偏好快照');
    await placeSelectableIssue(reviewId, '验收合格后三十日内支付。', '验收合格后十五日内支付。');
    const firstAgain = await rig.request('/nonlit/reviews/item?id=' + encodeURIComponent(reviewId), undefined, 'cases');
    assert.equal(firstAgain.body.review.reviewerName, REVIEWER_V1, '老任务不随新偏好漂移');
    // 版本冲突沿用主链：expectedRevision 不符 409
    const conflict = await casesApi('/nonlit/reviews/export', { id: reviewId, expectedRevision: 99999, author: '探针署名A' });
    assert.equal(conflict.status, 409, 'expectedRevision 不符 409（审查主链沿用）：' + conflict.status);
    const exportFirst = await casesApi('/nonlit/reviews/export', { id: reviewId, expectedRevision: firstAgain.body.review.revision, author: '探针署名A' });
    assert.equal(exportFirst.status, 200, '导出：' + JSON.stringify(exportFirst.body).slice(0, 200));
    assert.deepEqual(exportFirst.body.export.applied_ids, [reviewId + ':segment:0:issue:0'], '导出走落痕正路（applied_ids=可落痕意见）');
    assert.equal(exportFirst.body.displayAuthor, REVIEWER_V1, 'displayAuthor=快照（展示标签优先）');
    assert.equal(exportFirst.body.review.last_export.author, '探针署名A', 'DOCX 修订 author 字段语义不变仍用 input.author（不作签章/审计身份）');
    // 清空偏好后新任务快照为空 → displayAuthor 回退输入 author
    const clearReviewer = await postPrefs({ contractReviewerName: '' });
    assert.equal(clearReviewer.status, 200);
    assert.equal(clearReviewer.body.nickname, NICK_SENTINEL, '清空一项不影响另一项（昵称保留）');
    assert.equal(clearReviewer.body.contractReviewerName, '', '空串=清空该字段');
    const third = await casesApi('/nonlit/reviews/create', { project_id: project.id, title: 'R3偏好清空后审查', stance: '服务接受方', text: '第一条　内容一。\n' });
    assert.equal(third.status, 200);
    assert.equal(third.body.review.reviewerName, '', '偏好清空后新任务快照为空');
    await placeSelectableIssue(third.body.review.id, '内容一。', '内容一（修订）。');
    const thirdAgain = await rig.request('/nonlit/reviews/item?id=' + encodeURIComponent(third.body.review.id), undefined, 'cases');
    assert.equal(thirdAgain.status, 200);
    const exportThird = await casesApi('/nonlit/reviews/export', { id: third.body.review.id, expectedRevision: thirdAgain.body.review.revision, author: '探针署名C' });
    assert.equal(exportThird.status, 200, '导出：' + JSON.stringify(exportThird.body).slice(0, 200));
    assert.equal(exportThird.body.displayAuthor, '探针署名C', 'displayAuthor 缺省回输入 author');

    // —— 预期五（构建面）：三客户端产物含本包标记；docs 徽标只展示跳转无自动处置 ——
    const builtCases = readFileSync(join(process.cwd(), 'plugins/dsh-engine/cases/client/cases-client.js'), 'utf8');
    assert.ok(builtCases.includes('data-change-triage') && builtCases.includes('对手方变更分诊'), 'cases 产物含分诊入口与面板');
    assert.ok(builtCases.includes('data-triage-incomplete'), 'cases 产物含 triage_incomplete 提示标记');
    assert.ok(builtCases.includes('juscite:open-contract-review'), 'cases 产物含 docs 跳转监听');
    const builtDocs = readFileSync(join(process.cwd(), 'plugins/dsh-engine/docs/client/index.js'), 'utf8');
    assert.ok(builtDocs.includes('data-triage-verdict'), 'docs 产物含 verdict 徽标标记');
    assert.match(builtDocs,/"data-triage-verdict": mark\d*\.verdict,[\s\S]{0,250}onClick: openTriageReview/);
    const openBadge=builtDocs.slice(builtDocs.indexOf('const openTriageReview ='),builtDocs.indexOf('const bulkDecide =',builtDocs.indexOf('const openTriageReview =')));
    let intent,loaded,opened,consumed,receive;
    Function('sessionStorage','onNavigateApplication','alive',openBadge+'\nopenTriageReview()')(
      {getItem:key=>key==='jc.lastReviewId'?third.body.review.id:null},
      (target,_,event)=>{assert.equal(target,'case-nonlit');intent=event;return true},{current:false});
    assert.equal(intent.kind,'openReviewSub');assert.deepEqual(intent.payload,{reviewId:third.body.review.id});
    const at=builtCases.indexOf('!== "openReviewSub"');
    const handler=builtCases.slice(builtCases.lastIndexOf('runApplicationIntent?.(pendingIntent',at),builtCases.indexOf('}, [pendingIntent]);',at));
    Function('pendingIntent','runApplicationIntent','run','api','open','setPbView','setOpenedReview','ackApplicationIntent',handler)(
      intent,(_,fn)=>fn(),fn=>{receive=fn()},async path=>(await casesApi(path)).body,
      projectId=>{opened=projectId},visible=>assert.equal(visible,false),row=>{loaded=row.review.id},id=>{consumed=id});
    await receive;
    assert.equal(loaded,third.body.review.id);assert.equal(opened,third.body.review.project_id);assert.equal(consumed,intent.id);
    assert.ok(!builtDocs.includes('changes/triage", {'), 'docs 侧无分诊处置 POST 调用（只读展示）');
    const builtWorkspace = readFileSync(join(process.cwd(), 'plugins/dsh-engine/workspace/client/index.js'), 'utf8');
    assert.ok(builtWorkspace.includes('data-display-preferences'), 'workspace 产物含显示偏好小节');
    assert.ok(builtWorkspace.includes('profile-preferences'), 'workspace 产物接偏好路由');
  } finally {
    await rig.close();
  }
});

section('P04-W04', 'playbook 立场规则集库：五套原件入库、rung CAS、提取状态机、fit 校验、复盘分母与提案闭环', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs');
  const { default: assert } = await import('node:assert/strict');
  const { readFileSync, writeFileSync, mkdirSync } = await import('node:fs');
  const { join } = await import('node:path');
  const pbModule = await import('../plugins/dsh-engine/cases/playbooks.js');

  // —— 合成材料（全部合成，不用真实模型）——
  const uniqueA = '双方确认数据处理目的限于完成本合同交付事项。';        // fit quote 唯一锚句
  const dupSentence = '本条款自签署日起生效。';                          // 重复同句场景
  const cnDocText = ['中国法样本合同。本合同适用中华人民共和国法律并按中国法解释。', uniqueA, '第一条 数据处理仅限中国境内完成。', '第二条 责任与保密按中国法执行。'].join('\n');
  const dupDocText = [uniqueA, '第一条 期限。' + dupSentence, '第二条 续约。' + dupSentence].join('\n');
  const svcDocText1 = ['服务合同草案。' + uniqueA, '第七条 责任上限：服务方累计赔偿责任以本合同服务总额为限。', '第八条 付款：验收合格后三十日内一次性支付合同款项。', '第九条 期限：本合同自签署之日起有效期一年，期满前三十日协商续约。', '第十条 一般条款：双方应善意履行本合同；任何变更须经双方书面确认；通知以书面形式送达对方登记地址。', '合成填充段落，用于满足最低长度门槛。'.repeat(6)].join('\n');
  const svcDocText2 = ['服务合同草案（第二版）。', '第七条 责任上限：累计赔偿责任以已付费用为限。', '第二版其余条款沿用首版文本；本段为满足最低长度门槛的合成填充文字，双方权利义务以正式版为准。'.repeat(5)].join('\n');
  const emptyDocText = '空泛备忘录，全文没有可提取的立场条款。' + '本页仅为会议记录样式的填充文字，记录昨日例行沟通与后续行政安排，不构成任何合同条款或立场表述。'.repeat(6);
  const reviewDocText = ['审查样本合同。' + uniqueA, '第一条 保密。接收方应对披露方信息保密。', '第二条 责任。责任上限为十二个月费用。'].join('\n');
  // 复盘偏差 quote 池（clauseA 8 条、clauseB 6 条、clauseC 2 条，每句唯一出现）
  const Q = { qA1: '赔偿责任上限为合同总额的两倍。', qA2: '赔偿范围包括间接损失。', qA3: '赔偿审核期为九十日。', qA4: '赔偿可按季度结算。', qA5: '赔偿免赔额为零。', qA6: '赔偿追溯期五年。', qA7: '赔偿含税费补偿。', qA8: '赔偿审计由对方指定。', qB1: '保密期限自披露日起十年。', qB2: '保密范围含预测信息。', qB3: '保密义务含子公司。', qB4: '保密例外需书面确认。', qB5: '保密押金制度。', qB6: '保密审计每年两次。', qC1: '付款周期为验收后六十日。', qC2: '付款币种为欧元。' };
  const evDevs = {
    ev1: [{ c: 'clauseA', d: 'in_our_favor', q: Q.qA1 }, { c: 'clauseA', d: 'in_our_favor', q: Q.qA2 }, { c: 'clauseA', d: 'against_us', q: Q.qA3 }, { c: 'clauseB', d: 'in_our_favor', q: Q.qB1 }, { c: 'clauseB', d: 'against_us', q: Q.qB2 }, { c: 'clauseC', d: 'in_our_favor', q: Q.qC1 }],
    ev2: [{ c: 'clauseA', d: 'in_our_favor', q: Q.qA4 }, { c: 'clauseA', d: 'in_our_favor', q: Q.qA5 }, { c: 'clauseA', d: 'against_us', q: Q.qA6 }, { c: 'clauseB', d: 'in_our_favor', q: Q.qB3 }, { c: 'clauseB', d: 'against_us', q: Q.qB4 }, { c: 'clauseC', d: 'in_our_favor', q: Q.qC2 }],
    ev3: [{ c: 'clauseA', d: 'in_our_favor', q: Q.qA7 }, { c: 'clauseA', d: 'against_us', q: Q.qA8 }, { c: 'clauseB', d: 'in_our_favor', q: Q.qB5 }, { c: 'clauseB', d: 'against_us', q: Q.qB6 }],
  };
  const evTextOf = key => ['签署页：双方盖章，本合同已签署。', key + ' 正文。', ...evDevs[key].map(row => row.q)].join('\n');

  let threadSeq = 0, turnSeq = 0;
  const turns = new Map(), extractScripts = new Map(), debriefScripts = new Map(), fitPrompts = [], reviewPrompts = [];
  let fitScenario = 'normal', reviewFitScenario = 'normal';

  const rig = await absorbRig({ plugins: ['cases', 'docs'], extra: async (req, res) => {
    if (!String(req.url).startsWith('/v1/threads')) return false;
    const u = new URL(req.url, 'http://127.0.0.1');
    let raw = ''; for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : {};
    const send = value => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
    if (req.method === 'POST' && u.pathname === '/v1/threads') { send({ id: 'syn-thread-' + (++threadSeq) }); return true; }
    const turnMatch = /\/v1\/threads\/[^/]+\/turns\/([^/]+)$/.exec(u.pathname);
    if (turnMatch && req.method === 'GET') { send(turns.get(turnMatch[1]) || { status: 'running' }); return true; }
    if (req.method === 'POST' && /\/v1\/threads\/[^/]+\/turns$/.test(u.pathname)) {
      const turnId = 'syn-turn-' + (++turnSeq);
      const prompt = String(body.prompt || '');
      let text = '{}';
      if (prompt.includes('从以下合同提取候选立场条款')) {
        text = JSON.stringify({ positions: extractScripts.get(String(body.clientRequestId || '')) || [] });
      } else if (prompt.includes('逐条判定') && prompt.includes('梯级条款：')) {
        const docText = /合同原文：\n([\s\S]*)$/.exec(prompt)[1];
        const ladder = JSON.parse(/梯级条款：\n([\s\S]*?)\n合同原文：/.exec(prompt)[1]);
        fitPrompts.push(prompt);
        let fits = ladder.map((entry, index) => ({ clauseKey: entry.clauseKey, verdict: fitScenario === 'fourstates' ? ['within_standard', 'acceptable', 'fallback_used', 'not_addressed'][index % 4] : 'within_standard', rungId: entry.rungs[0].rungId, rungIndex: 0, quote: uniqueA, note: '合成判定' }));
        if (fitScenario === 'pseudo') fits[0] = { ...fits[0], quote: '伪引文：这句不在原文里。' };
        if (fitScenario === 'duplicate') fits[0] = { ...fits[0], quote: dupSentence };
        if (fitScenario === 'boundary') fits[0] = { ...fits[0], rungId: 'rung_not_in_list' };
        if (fitScenario === 'missing') fits = fits.slice(1);
        text = JSON.stringify({ fits });
      } else if (prompt.includes('签后偏差复盘')) {
        const evidenceId = String(body.clientRequestId || '').split(':')[3] || '';
        text = JSON.stringify({ deviations: (debriefScripts.get(evidenceId) || []).map(row => ({ clauseKey: row.c, direction: row.d, quote: row.q, occurrence: 1, note: '合成偏差' })) });
      } else if (prompt.includes('合同是待审材料')) {
        reviewPrompts.push(prompt);
        let fits = undefined;
        if (prompt.includes('本审查同步输出 playbook fit 判定')) {
          const matched = /不得把低于底线的条款判为 acceptable：\n(\[[\s\S]*?\])\n/.exec(prompt);
          if (matched) {
            const ladder = JSON.parse(matched[1]);
            fits = ladder.map(entry => ({ clauseKey: entry.clauseKey, verdict: 'within_standard', rungId: entry.rungs[0].rungId, rungIndex: 0, quote: uniqueA, note: '' }));
            if (reviewFitScenario === 'missing') fits = fits.slice(1);
          }
        }
        text = JSON.stringify({ issues: [], ...(fits ? { fits } : {}) });
      }
      turns.set(turnId, { status: 'completed', items: [{ kind: 'assistant_text', text }] });
      send({ turnId });
      return true;
    }
    send({}); return true;
  } });

  try {
    const casesApi = async (path, body) => (await rig.request(path, body, 'cases'));
    const docsApi = async (path, body) => (await rig.request(path, body, 'docs'));

    // —— 底料：非诉项目 + docs 文档 ——
    const project = (await casesApi('/nonlit/save', { title: 'P04-W04 探针项目', party_name: '合成对方', kind: 'nonlit', status: 'active' })).body.project;
    const svcDoc = (await docsApi('/documents/create', { title: 'P04-W04 服务合同', content: svcDocText1 })).body.document;
    const emptyDoc = (await docsApi('/documents/create', { title: 'P04-W04 空泛备忘', content: emptyDocText })).body.document;
    const cnDoc = (await docsApi('/documents/create', { title: 'P04-W04 中国法样本', content: cnDocText })).body.document;
    const dupDoc = (await docsApi('/documents/create', { title: 'P04-W04 重复条款样本', content: dupDocText })).body.document;
    assert.equal(svcDoc.revision, 1);

    // —— 组A：首挂导入幂等 + 五套原件全文可查（preferred/fallback/when/floor/rationale/署名不丢）——
    const list1 = await casesApi('/playbooks/list');
    assert.equal(list1.status, 200);
    const builtins = list1.body.playbooks.filter(row => row.builtin);
    assert.equal(builtins.length, 5, '首挂导入五套 builtin：' + JSON.stringify(list1.body.playbooks.map(row => row.name)));
    const nda = await casesApi('/playbooks/item?id=pb_builtin_playbook-nda');
    assert.equal(nda.status, 200);
    assert.ok(nda.body.playbook.body_md.includes('last-reviewed: "2026-06-11"'), 'frontmatter 署名随 body_md 不丢');
    assert.equal(nda.body.playbook.rules[0].provenance.version, '1.1', 'rules_json[0].provenance 版本署名');
    const confClause = nda.body.playbook.rules.find(row => row.title === 'Definition of confidential information');
    assert.ok(confClause && confClause.preferred.length > 100 && confClause.fallbacks.length >= 1 && confClause.fallbacks[0].when.length > 0 && confClause.floor.length > 100 && confClause.rationale.length > 100, 'preferred/fallback/when/floor/rationale 结构化字段齐全');
    const confRungs = nda.body.rungs.filter(row => row.clause_key === confClause.clauseKey);
    assert.deepEqual(confRungs.map(row => row.level), [0, 1, -1], '梯级落库：standard→fallback→floor');

    // —— 组B/C：NDA 副本删 residuals 节不解析失败不丢字；builtin 只读 ——
    const clone1 = await casesApi('/playbooks/save', { sourcePlaybookId: 'pb_builtin_playbook-nda' });
    assert.equal(clone1.status, 200, JSON.stringify(clone1.body));
    const copyId = clone1.body.playbook.id;
    assert.equal(clone1.body.playbook.builtin, false);
    const residualSpan = /## Residual knowledge[\s\S]*?(?=\n## Assignment)/.exec(clone1.body.playbook.body_md)[0];
    const trimmedBody = clone1.body.playbook.body_md.replace(residualSpan, '');
    assert.notEqual(trimmedBody, clone1.body.playbook.body_md);
    const saveCopy = await casesApi('/playbooks/save', { id: copyId, name: 'NDA 副本（删 residual）', bodyMd: trimmedBody, expectedRevision: clone1.body.playbook.revision });
    assert.equal(saveCopy.status, 200, JSON.stringify(saveCopy.body));
    const copyAfter = await casesApi('/playbooks/item?id=' + copyId);
    assert.ok(!copyAfter.body.playbook.body_md.includes('Residual knowledge'), '删除 residuals 条款成功');
    assert.ok(copyAfter.body.playbook.body_md.includes('## Definition of confidential information'), '其余正文一字不丢');
    const builtinSave = await casesApi('/playbooks/save', { id: 'pb_builtin_playbook-nda', name: 'x', bodyMd: 'y', expectedRevision: 1 });
    assert.equal(builtinSave.status, 400, '必补·失败：builtin 直接改 400');
    assert.match(builtinSave.body.message, /内置规则只读/, JSON.stringify(builtinSave.body));
    const builtinDelete = await casesApi('/playbooks/delete', { id: 'pb_builtin_playbook-nda' });
    assert.equal(builtinDelete.status, 400);

    // —— 组D：rung CAS（中文条款 stable clauseKey、409、同事务第二条失败第一条不落）——
    const beforeRungs = (await casesApi('/playbooks/item?id=' + copyId)).body.rungs;
    const anchor = beforeRungs.find(row => row.level === 0 && row.clause_key === confClause.clauseKey);
    const addRung1 = await casesApi('/playbooks/rung/add', { playbookId: copyId, expectedRevision: copyAfter.body.playbook.revision, clauseKey: '条款A', level: 1, text: '中文条款A的回退位梯级文本。', when: { when: '当对方接受非排他授权时' }, floor: 0, rationale: '合成梯级' });
    assert.equal(addRung1.status, 200, JSON.stringify(addRung1.body));
    const revAfterAdd = addRung1.body.playbook.revision;
    const afterRungs = (await casesApi('/playbooks/item?id=' + copyId)).body.rungs;
    assert.equal(afterRungs.find(row => row.id === anchor.id).text, anchor.text, '中文条款 A 加 rung 后其他字段/其他条款不变');
    assert.equal(afterRungs.filter(row => row.clause_key === '条款A').length, 1);
    const staleAdd = await casesApi('/playbooks/rung/add', { playbookId: copyId, expectedRevision: copyAfter.body.playbook.revision, clauseKey: '条款A', level: 2, text: '旧版本提交的梯级。' });
    assert.equal(staleAdd.status, 409, '必补·版本冲突：旧 revision 提交 409');
    assert.equal(staleAdd.body.code, 'playbook_revision_conflict');
    assert.equal((await casesApi('/playbooks/item?id=' + copyId)).body.playbook.revision, revAfterAdd, '409 不覆盖');
    const rungCountBefore = (await casesApi('/playbooks/item?id=' + copyId)).body.rungs.length;
    const twoAdds = await casesApi('/playbooks/rung/add', { playbookId: copyId, expectedRevision: revAfterAdd, items: [{ clauseKey: '条款B', level: 1, text: '同事务第一条。' }, { clauseKey: '条款B', level: 2, text: '超'.repeat(8001) }] });
    assert.equal(twoAdds.status, 400, '同事务第二条超 8000 字 400');
    assert.match(twoAdds.body.message, /8000/, JSON.stringify(twoAdds.body));
    const afterTwo = (await casesApi('/playbooks/item?id=' + copyId)).body;
    assert.equal(afterTwo.playbook.revision, revAfterAdd, '第二条失败：第一条不重复追加（rev 不动）');
    assert.equal(afterTwo.rungs.length, rungCountBefore, '同事务第一条不落库');

    // —— 组E：提取状态机（预览不落库/取消无落库/保存仅一条/0 候选无记录/同文件不同 revision 可区分）——
    extractScripts.set('extract:' + svcDoc.id + '@1', [
      { clauseKey: 'liability', title: '责任上限', standard: '累计赔偿以合同服务总额为限', fallbacks: ['单次事件以已付费用为限'], floor: '不得无上限', sourceQuote: '第七条 责任上限：服务方累计赔偿责任以本合同服务总额为限。' },
      { clauseKey: 'payment', title: '付款', standard: '验收后三十日支付', fallbacks: ['验收后六十日支付'], floor: '不得验收前付款', sourceQuote: '第八条 付款：验收合格后三十日内一次性支付合同款项。' },
      { clauseKey: 'term', title: '期限', standard: '有效期一年', fallbacks: ['有效期六个月'], floor: '不得低于三个月', sourceQuote: '第九条 期限：本合同自签署之日起有效期一年，期满前三十日协商续约。' },
    ]);
    const previewCountBefore = (await casesApi('/playbooks/list')).body.playbooks.length;
    const preview1 = await casesApi('/playbooks/extract/preview', { documentId: svcDoc.id, revision: 1 });
    assert.equal(preview1.status, 200, JSON.stringify(preview1.body));
    assert.equal(preview1.body.extractedCount, 3);
    assert.equal((await casesApi('/playbooks/list')).body.playbooks.length, previewCountBefore, '预期：提取预览不产生正式 playbook');
    // 取消：提取中途取消无落库（请求侧 abort）
    const aborter = new AbortController(); aborter.abort();
    await fetch(rig.base + '/v1/dsh/plugin-api/api/juscite-cases/playbooks/extract/preview', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ documentId: svcDoc.id, revision: 1 }), signal: aborter.signal }).catch(() => {});
    assert.equal((await casesApi('/playbooks/list')).body.playbooks.length, previewCountBefore, '必补·取消：提取中途取消无落库');
    // 保存：仅一条新库版本
    const savedExtract = await casesApi('/playbooks/extract/save', { name: '服务合同立场（提取）', contractType: 'services', jurisdiction: 'CN', side: '服务接受方', sourceDocumentId: svcDoc.id, sourceRevision: 1, positions: preview1.body.positions.map(row => ({ clauseKey: row.clauseKey, title: row.title, standard: row.standard, fallbacks: row.fallbacks, floor: row.floor })) });
    assert.equal(savedExtract.status, 200, JSON.stringify(savedExtract.body));
    const listAfterSave = (await casesApi('/playbooks/list')).body.playbooks;
    assert.equal(listAfterSave.filter(row => row.name === '服务合同立场（提取）').length, 1, '预期：保存后仅一条新库版本');
    assert.equal(savedExtract.body.playbook.revision, 1);
    const savedDetail = await casesApi('/playbooks/item?id=' + savedExtract.body.playbook.id);
    assert.equal(savedDetail.body.playbook.rules[0].provenance.source, 'extraction');
    assert.ok(savedDetail.body.rungs.some(row => row.level === 0) && savedDetail.body.rungs.some(row => row.level === -1), '提取 rungs：standard+floor 落库');
    // 0 候选：无记录
    const previewEmpty = await casesApi('/playbooks/extract/preview', { documentId: emptyDoc.id, revision: 1 });
    assert.equal(previewEmpty.body.extractedCount, 0);
    assert.equal((await casesApi('/playbooks/list')).body.playbooks.length, listAfterSave.length, '预期：0 候选无记录');
    // 同文件不同 revision 可区分
    await docsApi('/documents/update', { id: svcDoc.id, content: svcDocText2 });
    extractScripts.set('extract:' + svcDoc.id + '@2', [{ clauseKey: 'liability', title: '责任上限', standard: '以已付费用为限', fallbacks: [], floor: '', sourceQuote: '第七条 责任上限：累计赔偿责任以已付费用为限。' }]);
    const preview2 = await casesApi('/playbooks/extract/preview', { documentId: svcDoc.id, revision: 2 });
    assert.equal(preview2.status, 200, JSON.stringify(preview2.body));
    assert.equal(preview2.body.draftKey, svcDoc.id + '@2');
    assert.notEqual(preview2.body.revision, preview1.body.revision, '同文件不同 revision 可区分');
    assert.notEqual(preview2.body.extractedCount, preview1.body.extractedCount);

    // —— 组F：fit 校验（四态/伪引文/重复条款/越界 rung/缺结果整批/中国法样本）——
    const dpaRev = (await casesApi('/playbooks/item?id=pb_builtin_playbook-dpa')).body.playbook.revision;
    fitScenario = 'fourstates';
    const fitFour = await casesApi('/playbooks/fit', { reviewId: '', playbookId: 'pb_builtin_playbook-dpa', expectedRevision: dpaRev, documentId: cnDoc.id, documentRevision: 1 });
    assert.equal(fitFour.status, 200, JSON.stringify(fitFour.body));
    const verdictSet = [...new Set(fitFour.body.results.map(row => row.verdict))];
    assert.deepEqual(verdictSet, ['within_standard', 'acceptable', 'fallback_used', 'not_addressed'], '预期：fit 四态映射正确');
    assert.ok(fitFour.body.results.every(row => row.quote === uniqueA && row.start !== undefined && !row.unanchored), '四态场景 quote 逐字锚定');
    fitScenario = 'pseudo';
    const fitPseudo = await casesApi('/playbooks/fit', { reviewId: '', playbookId: 'pb_builtin_playbook-dpa', expectedRevision: dpaRev, documentId: cnDoc.id, documentRevision: 1 });
    assert.equal(fitPseudo.status, 200);
    assert.equal(fitPseudo.body.results[0].quote, '', '预期：伪引文条 quote 置空');
    assert.equal(fitPseudo.body.results[0].unanchored, true);
    fitScenario = 'duplicate';
    const fitDup = await casesApi('/playbooks/fit', { reviewId: '', playbookId: 'pb_builtin_playbook-dpa', expectedRevision: dpaRev, documentId: dupDoc.id, documentRevision: 1 });
    assert.equal(fitDup.status, 200);
    assert.equal(fitDup.body.results[0].quote, '', '重复同句无法唯一定位 → quote 置空');
    assert.equal(fitDup.body.results[0].unanchored, true);
    fitScenario = 'boundary';
    const fitBoundary = await casesApi('/playbooks/fit', { reviewId: '', playbookId: 'pb_builtin_playbook-dpa', expectedRevision: dpaRev, documentId: cnDoc.id, documentRevision: 1 });
    assert.equal(fitBoundary.status, 200);
    assert.equal(fitBoundary.body.results[0].rungId, '', '越界 rung 引用清空（不采纳杜撰 rungId）');
    assert.equal(fitBoundary.body.results[0].rungIndex, -1);
    fitScenario = 'missing';
    const fitMissing = await casesApi('/playbooks/fit', { reviewId: '', playbookId: 'pb_builtin_playbook-dpa', expectedRevision: dpaRev, documentId: cnDoc.id, documentRevision: 1 });
    assert.equal(fitMissing.status, 400, '预期：缺结果整批拒绝');
    assert.match(fitMissing.body.message, /缺条款结果/, JSON.stringify(fitMissing.body));
    assert.ok(fitPrompts.length >= 5 && fitPrompts.every(prompt => prompt.includes(uniqueA) || prompt.includes(dupSentence)), 'fit 走真实 businessRequest Pi 回合（fake transport 收到 prompt）');
    assert.ok(!JSON.stringify(fitFour.body.results).includes('GBP') && !JSON.stringify(fitFour.body.results).includes('Delaware'), '中国法样本套 EU/UK 表：结果不自动插入 Delaware/EW 或 GBP 数值');
    fitScenario = 'normal';

    // —— 组G：审查带 playbook 运行（routing_json 冻结/收尾写 playbook_fits/缺结果拒写）——
    const createReview = async payload => casesApi('/nonlit/reviews/create', { project_id: project.id, ...payload });
    const waitReview = async (id, predicate, timeoutMs = 30000) => {
      const started = Date.now();
      for (;;) {
        const value = await casesApi('/nonlit/reviews/item?id=' + encodeURIComponent(id));
        if (predicate(value.body)) return value.body;
        if (Date.now() - started > timeoutMs) throw new Error('等待审查状态超时：' + JSON.stringify(value.body.review));
        await new Promise(resolve => setTimeout(resolve, 250));
      }
    };
    const reviewFitTarget = savedExtract.body.playbook.id;
    const createdFitReview = await createReview({ title: 'R-PBW04 带立场规则', stance: '服务接受方', text: reviewDocText, playbookId: reviewFitTarget });
    assert.equal(createdFitReview.status, 200, JSON.stringify(createdFitReview.body));
    assert.equal(JSON.parse(createdFitReview.body.review.routing_json || '{}').playbookId, reviewFitTarget, '预期：playbookId 冻结进 routing_json');
    const boundList = (await casesApi('/playbooks/list')).body.playbooks.find(row => row.id === reviewFitTarget);
    assert.equal(boundList.bound_cases, 1, 'bound_cases +1（绑定在用禁物理删除）');
    const boundDelete = await casesApi('/playbooks/delete', { id: reviewFitTarget });
    assert.equal(boundDelete.status, 400, '绑定在用禁物理删除');
    assert.match(boundDelete.body.message, /绑定在用/, JSON.stringify(boundDelete.body));
    const startedFit = await casesApi('/nonlit/reviews/start', { id: createdFitReview.body.review.id, expectedRevision: createdFitReview.body.review.revision });
    assert.equal(startedFit.status, 200, JSON.stringify(startedFit.body));
    const doneFit = await waitReview(createdFitReview.body.review.id, value => ['completed', 'partial', 'failed'].includes(value.review.status));
    assert.equal(doneFit.review.status, 'completed', JSON.stringify(doneFit.review));
    assert.ok(reviewPrompts.some(prompt => prompt.includes('本审查同步输出 playbook fit 判定') && prompt.includes('liability')), 'promptFor 注入 fit 判定指令与梯级上下文');
    const fitsOfReview = await casesApi('/playbooks/fits?reviewId=' + encodeURIComponent(createdFitReview.body.review.id));
    assert.equal(fitsOfReview.body.fits.length, 1, 'worker 完成轮收尾写 playbook_fits');
    assert.ok(fitsOfReview.body.fits[0].results.every(row => row.start !== undefined && row.quote === uniqueA), '审查轮 fit 结果逐字锚定');
    // 缺结果：整批拒绝不写、audit 具名
    reviewFitScenario = 'missing';
    const createdFitReview2 = await createReview({ title: 'R-PBW04 缺结果', stance: '服务接受方', text: reviewDocText, playbookId: reviewFitTarget });
    assert.equal(createdFitReview2.status, 200);
    await casesApi('/nonlit/reviews/start', { id: createdFitReview2.body.review.id, expectedRevision: createdFitReview2.body.review.revision });
    await waitReview(createdFitReview2.body.review.id, value => ['completed', 'partial'].includes(value.review.status));
    reviewFitScenario = 'normal';
    const fitsOfReview2 = await casesApi('/playbooks/fits?reviewId=' + encodeURIComponent(createdFitReview2.body.review.id));
    assert.equal(fitsOfReview2.body.fits.length, 0, '缺条款结果整批拒绝，不显示全覆盖');
    const audits = await casesApi('/audit-events?kind=nonlit.review.fit.rejected');
    assert.ok((audits.body.events || []).some(event => event.subject === createdFitReview2.body.review.id), 'fit_rejected 具名留 audit');

    // —— 组H：签后复盘（分母/待核/one-off/提案阈值/接受/409/拒绝/重提）——
    const evidenceDir = join(rig.root, 'ev'); mkdirSync(evidenceDir, { recursive: true });
    const mkEvidence = async (name, tag, text) => {
      const file = join(evidenceDir, name.replace(/[^\w.-]/g, '_'));
      writeFileSync(file, 'synthetic', 'utf8');
      const created = await casesApi('/evidence', { caseId: project.case_id || 'C-PBW04', fromPath: file, name, ...(tag ? { tag } : {}) });
      assert.equal(created.status, 200, JSON.stringify(created.body));
      await casesApi('/evidence/text', { evidenceId: created.body.id, text });
      return created.body;
    };
    const ev1 = await mkEvidence('已签合同一.pdf', 'signed:2026-03-01', evTextOf('ev1'));
    const ev2 = await mkEvidence('已签合同二.pdf', 'signed:2026-03-05', evTextOf('ev2'));
    const ev3 = await mkEvidence('已签合同三.pdf', 'signed:2026-03-09', evTextOf('ev3'));
    await mkEvidence('合同四-executed.pdf', '', evTextOf('ev1'));
    await mkEvidence('合同五-executed.pdf', '', evTextOf('ev2'));
    debriefScripts.set(ev1.id, evDevs.ev1);
    debriefScripts.set(ev2.id, evDevs.ev2);
    debriefScripts.set(ev3.id, evDevs.ev3);
    const debriefPick = savedExtract.body.playbook.id;
    const debrief1 = await casesApi('/playbooks/debrief/run', { playbookId: debriefPick, windowFrom: '2026-01-01', windowTo: '2026-12-31' });
    assert.equal(debrief1.status, 200, JSON.stringify(debrief1.body));
    assert.equal(debrief1.body.run.denominator.denominator, 5, '预期：复盘分母=5（含 2 份待核不算已签）');
    assert.equal(debrief1.body.run.denominator.signed.length, 3, '3 份有签署证据才入已签');
    assert.equal(debrief1.body.run.denominator.pendingExecution.length, 2, '2 份仅文件名 executed 列待核不算已签');
    const deviationsAfter = (await casesApi('/playbooks/deviations?playbookId=' + debriefPick)).body.deviations;
    const clauseADevs = deviationsAfter.filter(row => row.clause_key === 'clauseA');
    assert.equal(clauseADevs.length, 8, 'clauseA 5 同向+3 反向全落库');
    assert.equal(clauseADevs.filter(row => row.direction === 'in_our_favor').length, 5);
    assert.ok(clauseADevs.every(row => row.basis === 'not_provided'), 'basis 默认 not_provided');
    // 律师批注：补原因、一条标 one-off（标 against_us 之一 → 排除后同向 5 达阈值）
    const againstOne = clauseADevs.find(row => row.direction === 'against_us');
    const annotate1 = await casesApi('/playbooks/deviation/annotate', { id: againstOne.id, oneOff: true, basis: 'counterparty_leverage' });
    assert.equal(annotate1.status, 200);
    assert.equal(annotate1.body.deviation.one_off, 1);
    const annotate2 = await casesApi('/playbooks/deviation/annotate', { id: clauseADevs.find(row => row.direction === 'in_our_favor').id, basis: 'commercial_priority' });
    assert.equal(annotate2.status, 200);
    // 重复 run 同 revision 不复制（accept 之前 playbook revision 未变）
    const debrief2 = await casesApi('/playbooks/debrief/run', { playbookId: debriefPick, windowFrom: '2026-01-01', windowTo: '2026-12-31' });
    assert.equal(debrief2.status, 200);
    assert.equal(debrief2.body.reused, true, '预期：重复 run 不复制记录');
    assert.equal(debrief2.body.run.id, debrief1.body.run.id);
    assert.equal((await casesApi('/playbooks/runs?playbookId=' + debriefPick)).body.runs.length, 1);
    // scan#1：5 同向达标出提案（one-off 排除）+ clauseB 分裂 clarify
    const scan1 = await casesApi('/playbooks/proposals/scan', { playbookId: debriefPick });
    assert.equal(scan1.status, 200, JSON.stringify(scan1.body));
    const revise = scan1.body.proposals.find(row => row.clause_key === 'clauseA');
    assert.ok(revise, '预期：5 同向达标出提案');
    assert.equal(revise.proposal.recommendation, 'revise');
    assert.equal(revise.supporting.length, 5, '每条追到 5 条样本 deviation IDs');
    assert.equal(revise.proposal.pattern.oneOffExcluded, 1, 'one-off 排除');
    const clarify = scan1.body.proposals.find(row => row.clause_key === 'clauseB');
    assert.ok(clarify && clarify.proposal.recommendation === 'clarify', '双向分裂出 clarify');
    const sourceRev = revise.source_revision;
    // accept P_A（带编辑）：同 CAS 写新版本
    const decideAccept = await casesApi('/playbooks/proposals/decide', { id: revise.id, decision: 'accept', decidedBy: '律师A', editedChange: { clauseKey: 'clauseA', level: 3, text: '按 5 次同向实践：赔偿上限调整为合同总额两倍内。', when: { when: '对方为知名机构时' }, floor: 0, rationale: '提案编辑' } });
    assert.equal(decideAccept.status, 200, JSON.stringify(decideAccept.body));
    assert.equal(decideAccept.body.playbookRevision, sourceRev + 1, '预期：接受提案同 CAS 写新版本');
    assert.equal(decideAccept.body.appliedRung.clauseKey, 'clauseA');
    // accept P_B：提案基于旧版本 → 409（两个批准不同时第二提案不覆盖第一）
    const decideSecond = await casesApi('/playbooks/proposals/decide', { id: clarify.id, decision: 'accept', decidedBy: '律师B', editedChange: { clauseKey: 'clauseB', text: '保密期限澄清为十年。' } });
    assert.equal(decideSecond.status, 409, '第二提案基于旧版本拒写（superseded）');
    assert.equal(decideSecond.body.code, 'playbook_revision_conflict');
    // reject P_B：不改策略
    const decideReject = await casesApi('/playbooks/proposals/decide', { id: clarify.id, decision: 'reject', decidedBy: '律师B' });
    assert.equal(decideReject.status, 200);
    assert.equal(decideReject.body.playbookRevision, sourceRev + 1, '预期：拒绝不改策略');
    // scan#2：拒绝后无新样本再扫描不重提
    const scan2 = await casesApi('/playbooks/proposals/scan', { playbookId: debriefPick });
    assert.equal(scan2.body.proposals.length, 0, '预期：拒绝后无新样本再扫描不重提');
    // 纯函数三判（revise/clarify/flag_for_discussion 的确定性规则单测）
    const now = Date.now();
    const synthetic = [
      { clause_key: 'x', direction: 'in_our_favor', one_off: 0, basis: 'not_provided', signed_on: '2026-02-01', created_at: now - 1000, id: 'd1' },
      { clause_key: 'x', direction: 'in_our_favor', one_off: 0, basis: 'not_provided', signed_on: '2026-02-02', created_at: now - 1000, id: 'd2' },
      { clause_key: 'x', direction: 'in_our_favor', one_off: 0, basis: 'not_provided', signed_on: '2026-02-03', created_at: now - 1000, id: 'd3' },
      { clause_key: 'x', direction: 'in_our_favor', one_off: 0, basis: 'not_provided', signed_on: '2026-02-04', created_at: now - 1000, id: 'd4' },
      { clause_key: 'x', direction: 'in_our_favor', one_off: 0, basis: 'not_provided', signed_on: '2026-02-05', created_at: now - 1000, id: 'd5' },
      { clause_key: 'x', direction: 'against_us', one_off: 0, basis: 'not_provided', signed_on: '2026-02-06', created_at: now - 1000, id: 'd6' },
      { clause_key: 'x', direction: 'against_us', one_off: 0, basis: 'not_provided', signed_on: '2026-02-07', created_at: now - 1000, id: 'd7' },
      { clause_key: 'x', direction: 'against_us', one_off: 1, basis: 'not_provided', signed_on: '2026-02-08', created_at: now - 1000, id: 'd8' },
      { clause_key: 'y', direction: 'in_our_favor', one_off: 0, basis: 'not_provided', signed_on: '2026-02-01', created_at: now - 1000, id: 'd9' },
      { clause_key: 'y', direction: 'in_our_favor', one_off: 0, basis: 'not_provided', signed_on: '2026-02-02', created_at: now - 1000, id: 'd10' },
      { clause_key: 'y', direction: 'against_us', one_off: 1, basis: 'not_provided', signed_on: '2026-02-03', created_at: now - 1000, id: 'd11' },
    ];
    const tri = pbModule.scanPlaybookProposals(synthetic, [], now);
    assert.equal(tri.find(row => row.clauseKey === 'x').recommendation, 'revise', '纯函数：5 同向 → revise');
    assert.equal(tri.find(row => row.clauseKey === 'y').recommendation, 'flag_for_discussion', '纯函数：one-off 排除痕迹 → flag_for_discussion');
    const split = pbModule.scanPlaybookProposals([
      ...[1, 2, 3].map(n => ({ clause_key: 'z', direction: 'in_our_favor', one_off: 0, basis: 'not_provided', signed_on: '2026-02-0' + n, created_at: now - 1000, id: 's' + n })),
      ...[1, 2, 3].map(n => ({ clause_key: 'z', direction: 'against_us', one_off: 0, basis: 'not_provided', signed_on: '2026-02-1' + n, created_at: now - 1000, id: 't' + n })),
    ], [], now);
    assert.equal(split.find(row => row.clauseKey === 'z').recommendation, 'clarify', '纯函数：双向分裂 → clarify');
    const reProp = pbModule.scanPlaybookProposals(synthetic, [{ clause_key: 'x', status: 'rejected', decided_at: now - 500 }], now);
    assert.equal(reProp.filter(row => row.clauseKey === 'x').length, 0, '纯函数：拒绝后无新样本不重提（clause x 不再出提案）');

    // —— 组I：重启恢复（debrief run 与提案持久可查；builtin 导入幂等）——
    await rig.reopen();
    const runsAfterReopen = await casesApi('/playbooks/runs?playbookId=' + debriefPick);
    assert.equal(runsAfterReopen.body.runs.length, 1, '预期：重启恢复 debrief run 持久可查');
    const proposalsAfterReopen = await casesApi('/playbooks/proposals?playbookId=' + debriefPick);
    assert.equal(proposalsAfterReopen.body.proposals.find(row => row.id === revise.id).status, 'accepted', '重启恢复提案持久可查');
    assert.equal(proposalsAfterReopen.body.proposals.find(row => row.id === clarify.id).status, 'rejected');
    const listAfterReopen = await casesApi('/playbooks/list');
    assert.equal(listAfterReopen.body.playbooks.filter(row => row.builtin).length, 5, '重挂载导入幂等：builtin 仍 5 套不重复');
    const savedListAfterReopen = await casesApi('/playbooks/item?id=' + savedExtract.body.playbook.id);
    assert.equal(savedListAfterReopen.body.playbook.revision, sourceRev + 1, '重启后 accept 写入的版本持久');

    // —— 组J：客户端产物（构建后的 cases-client.js）——
    const builtCases = readFileSync(join(process.cwd(), 'plugins/dsh-engine/cases/client/cases-client.js'), 'utf8');
    // esbuild 以 ascii charset 输出：中文在产物里为 \uXXXX 转义形态，断言同时查原文与转义形态。
    const asciiOf = text => text.replace(/[^\x20-\x7E]/g, ch => '\\u' + ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0'));
    const inBuild = marker => builtCases.includes(marker) || builtCases.includes(asciiOf(marker));
    for (const marker of ['data-playbook-library', 'data-fit-jurisdiction-hint', '不自动插入 Delaware/EW 或 GBP', '仅新样本再达标才重提', 'data-rung-form', 'data-extract-preview', 'data-proposal-accept', 'data-playbooks-tab', '立场规则', '内置']) assert.ok(inBuild(marker), '客户端产物含标记：' + marker);
  } finally {
    await rig.close();
  }
});

section('P04-W14', '法律核稿两层评分、对抗审查与 hash 绑定法源', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs');
  const { default: assert } = await import('node:assert/strict');
  const { createHash } = await import('node:crypto');
  const { cp, mkdir, mkdtemp, readFile, readdir, rename, symlink, writeFile } = await import('node:fs/promises');
  const { resolve, join } = await import('node:path');
  const { SkillsCatalog } = await import('../plugins/dsh-engine/skills/catalog.js');
  const { createCitationAuditService } = await import('../plugins/dsh-engine/legal/citation-audit.js');
  const { createLegalSidecarService } = await import('../plugins/dsh-engine/legal/legal-sidecar.js');
  const { createRequire } = await import('node:module');
  const JSZip = createRequire(resolve('shell-source/package.json'))('jszip');
  const scope = await mkdtemp(resolve('probes/out/abs-p04-w14-skills-'));
  const variables = ['JUSCITE_SKILLS_DIR', 'JUSCITE_SKILL_TRASH', 'JUSCITE_SKILL_MARKET',
    'JUSCITE_USER_SKILL_ROOT', 'JUSCITE_SKILL_ROOTS', 'JUSCITE_NATIVE_SKILL_ROOTS', 'JUSCITE_ASSETS_SKILL_ROOT',
    'JUSCITE_SKILLS_CUSTOM_ROOT', 'JUSCITE_SKILLS_TRASH_ROOT'];
  const saved = new Map(variables.map(name => [name, process.env[name]]));
  for (const name of variables) process.env[name] = join(scope, name);
  const methods = ['output-scoring', 'adversarial-legal-review'];
  const assets = process.env.JUSCITE_ASSETS_SKILL_ROOT;
  await mkdir(assets, { recursive: true });
  for (const method of methods) {
    await cp(resolve('packaging/assets-src/skills', method), join(assets, method), { recursive: true });
    await cp(resolve('packaging/assets-src/skills/legal-verification-pack', method),
      join(assets, 'legal-verification-pack', method), { recursive: true });
  }

  let rig;
  try {
    rig = await absorbRig({ prefix: 'abs-p04-w14-', plugins: ['legal', 'docs', 'workspace'], domain: 'legal', toolOwner: 'juscite.bridge.juscite-legal' });
    const api = (path, body, domain) => rig.api(path, body, domain);
    const textRows = ['《合成甲条例》第一条“应即时通告。”', '《合成甲条例》第二条“经书面认可。”', '《合成甲条例》第三条“材料应归档。”'];
    const docx = async rows => {
      const zip = new JSZip();
      zip.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
      zip.file('_rels/.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
      zip.file('word/document.xml', '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
        rows.map(row => '<w:p><w:r><w:t>' + row + '</w:t></w:r></w:p>').join('') + '</w:body></w:document>');
      return zip.generateAsync({ type: 'nodebuffer' });
    };
    const inputBytes = await docx(textRows);
    const imported = (await api('/docx/import', { filename: '合成备忘录.docx', contentBase64: inputBytes.toString('base64') }, 'docs')).document;
    const args = { documentId: imported.id, revision: imported.revision, sourceRefs: ['fixture-r1'] };
    const pinnedRead = async (id, revision) => {
      const body = await api('/docx/read?' + new URLSearchParams({ document_id: id, revision }), undefined, 'docs');
      assert.deepEqual(Object.keys(body).sort(), ['document_id', 'revision', 'text']);
      return { id: body.document_id, revision: body.revision, content: body.text };
    };
    assert.equal((await pinnedRead(imported.id, imported.revision)).content, textRows.join('\n'));
    assert.equal((await rig.request('/citation-audits/start', { ...args, mode: 'adversarial' })).body.error, 'isolated_pi_unavailable');
    const unconfigured = await api('/citation-audits/start', args);
    const query = '/citation-audits/status?' + new URLSearchParams({ runId: unconfigured.id });
    let realReport = await api(query);
    const reportDeadline = Date.now() + 120_000;
    while (realReport.status === 'running') {
      const remaining = reportDeadline - Date.now();
      if (remaining <= 0) assert.fail('核稿等待超时 ' + JSON.stringify({runId:unconfigured.id,status:realReport.status,stage:realReport.stage ?? realReport.objective.status}));
      await new Promise(resolve => setTimeout(resolve, Math.min(200, remaining)));
      realReport = await api(query);
    }
    assert.equal(realReport.objective.status, 'partial');
    assert.equal(realReport.objective.coverage[0].status, 'not_obtained');
    assert.equal(realReport.objective.counts.unverified, 3);
    assert.equal(realReport.subjective.status, 'unavailable');
    assert.equal(realReport.allGreen, false);
    assert.equal((await api('/citation-audits/capabilities')).adversarial, false);

    const serviceData = join(rig.root, 'audit-service');
    const selectedLaw = new Map([['第二条', '经口头认可。'], ['第三条', '材料应归档。']]);
    const checks = ({ document }) => {
      return { sourceVersion: 'fixture-r1', findings: [...document.content.matchAll(/《合成甲条例》(第.条)“([^”]+)”/g)]
        .map(([text, article, original]) => {
          const observed = selectedLaw.get(article);
          return { category: observed === undefined ? 'unverified' : observed === original ? 'matched' : 'mismatch',
            original, observed, occurrence: { text, article }, sourceLocation: observed && '合成甲条例 ' + article };
        }) };
    };
    const wait = async predicate => {
      for (let count = 0; count < 150; count++) {
        const result = await predicate();
        if (result) return result;
        await new Promise(resolve => setTimeout(resolve, 20));
      }
      assert.fail('等待合成状态超时');
    };
    const calls = [];
    let hang;
    let interruptions = 0;
    const fakePi = { isolatedSubthreads: true, start: async options => {
      calls.push(options);
      if (!hang || options.role !== '反对方') return {
        result: Promise.resolve({ score: options.round, candidate: '候选' + options.round, suggestions: [options.role] }),
        interrupt: async () => assert.fail('中断已完成子任务'),
      };
      let done;
      const result = new Promise(resolve => { done = resolve; });
      return { result, interrupt: async () => { interruptions++; done({ score: 5, candidate: '停止后的结果' }); } };
    } };
    const audits = createCitationAuditService({ dataDir: serviceData, readDocument: pinnedRead, checkCitations: checks, pi: fakePi,
      score: async () => Array.from({ length: 5 }, () => ({ score: 5, reason: '合成评分', hidden: 'discarded' })) });
    const waitAudit = id => wait(() => { const run = audits.auditStatus(id); return run.status !== 'running' && run; });
    const score = await waitAudit((await audits.startAudit(args)).id);
    assert.deepEqual(score.objective.counts, { matched: 1, unverified: 1, mismatch: 1 });
    assert.equal(score.objective.sourceVersion, 'fixture-r1');
    assert.equal(score.objective.findings[1].observed, '经口头认可。');
    assert.equal(score.subjective.scores.length, 5);
    assert.equal(score.subjective.recommendation, 'verify');
    assert.ok(score.subjective.scores.every(row => row.score === 5 && row.hidden === undefined));
    assert.equal(score.allGreen, false);
    assert.deepEqual(audits.auditStatus(score.id), score);
    assert.deepEqual(await readdir(join(serviceData, 'citation-audits')), [score.id + '.json']);
    const started = await audits.startAudit({ ...args, mode: 'adversarial' });
    const completed = await waitAudit(started.id);
    assert.equal(completed.limit, 'round_limit');
    assert.equal(completed.bestCandidate.candidate, '候选3');
    assert.equal(completed.calls, 12);
    assert.ok(calls.every(call => call.freshThread && call.tools === 'none' && call.memoryPolicy === 'none'));
    assert.ok(calls.filter(call => call.role === '独立审查').every(call => call.sourceRefs.length === 0));
    assert.ok(calls.filter(call => call.role !== '独立审查').every(call => call.sourceRefs[0] === 'fixture-r1'));
    assert.equal((await waitAudit((await audits.startAudit({ ...args, mode: 'adversarial', budget: 2 })).id)).limit, 'budget_limit');
    hang = true;
    const toStop = await audits.startAudit({ ...args, mode: 'adversarial' });
    await wait(() => calls.at(-1).role === '反对方' && audits.auditStatus(toStop.id).rounds[0]?.results.length === 1);
    const cancelled = await audits.cancelAudit(toStop.id);
    assert.equal(interruptions, 1);
    assert.equal(cancelled.status, 'cancelled');
    assert.equal(cancelled.rounds[0].results.length, 1);
    const cancelPath = join(serviceData, 'citation-audits', toStop.id + '.json');
    const savedReport = await readFile(cancelPath, 'utf8');
    await new Promise(resolve => setTimeout(resolve, 25));
    assert.equal(await readFile(cancelPath, 'utf8'), savedReport);
    assert.equal((await pinnedRead(imported.id, imported.revision)).content, textRows.join('\n'));
    assert.equal((await api('/docx/open?' + new URLSearchParams({ documentId: imported.id, revision: imported.revision }), undefined, 'docs')).contentBase64,
      inputBytes.toString('base64'));
    assert.throws(() => audits.reviewFinding(score.id, 2, 'accept', null), { code: 'human_review_required' });
    assert.equal(audits.reviewFinding(score.id, 2, 'reject', '合成操作员').decisions.at(-1).decision, 'reject');

    const dataDir = join(process.env.JUSCITE_DATA_DIR, 'legal');
    const home = join(dataDir, 'legal_sidecar');
    const inbox = join(home, 'inbox', 'synthetic');
    const sources = join(inbox, 'sources');
    await mkdir(sources, { recursive: true });
    const documents = [];
    for (const index of [1, 2, 3, 4, 5]) {
      const path = 'fixture-' + index + '.docx';
      const bytes = await docx(['合成验证条例 ' + index, '第一条 合成法源原句与发布证据。' + '合成测试条款记录验证范围及样本摘要。'.repeat(20), '第二条 指定法源用于核对原文与权限。']);
      await writeFile(join(sources, path), bytes);
      documents.push({ path, title: '合成验证条例 ' + index, byteSize: bytes.length, format: 'DOCX',
        sha256: createHash('sha256').update(bytes).digest('hex'), officialSource: 'https://fixture.invalid/law/' + index,
        documentType: 'law', status: 'unverified_current' });
    }
    await writeFile(join(inbox, 'manifest.json'), JSON.stringify({ package: { name: '合成法源', documentCount: documents.length }, documents }));
    const badData = join(rig.root, 'sidecar-link-test');
    const badHome = join(badData, 'legal_sidecar');
    const outsideRelease = join(rig.root, 'outside-sidecar');
    await cp(inbox, join(badHome, 'inbox', 'synthetic'), { recursive: true });
    await mkdir(outsideRelease);
    await symlink(outsideRelease, join(badHome, 'releases'), process.platform === 'win32' ? 'junction' : 'dir');
    await assert.rejects(createLegalSidecarService({ dataDir: badData }).build({ inputId: 'synthetic' }),
      { code: 'legal_sidecar_path_invalid' });
    assert.deepEqual(await readdir(outsideRelease), []);
    const sidecarBuild = await rig.request('/legal_sidecar/build', { inputId: 'synthetic' });
    assert.equal(sidecarBuild.status, 200, JSON.stringify(sidecarBuild.body));
    const build = sidecarBuild.body;
    assert.match(build.releaseId, /^lawrel_[a-f0-9]{32}$/);
    assert.equal(build.changes.length, 5);
    const active = await api('/legal_sidecar/activate', { inputId: 'synthetic', releaseId: build.releaseId });
    assert.equal(active.status, 'active');
    assert.equal((await api('/legal_sidecar/query?query=' + encodeURIComponent('合成法源'))).releaseId, build.releaseId);
    const pointer = join(home, 'ACTIVE');
    const prior = await readFile(pointer, 'utf8');
    const source = join(sources, documents[0].path);
    const original = await readFile(source);
    await writeFile(source, Buffer.from('同名换字节'));
    assert.equal((await rig.request('/legal_sidecar/activate', { inputId: 'synthetic', releaseId: build.releaseId })).body.error,
      'legal_sidecar_source_hash_mismatch');
    assert.equal(await readFile(pointer, 'utf8'), prior);
    await writeFile(source, original);
    await rename(source, join(inbox, 'held.docx'));
    assert.deepEqual((await api('/legal_sidecar/build', { inputId: 'synthetic' })).missing, [documents[0].path]);
    await rename(join(inbox, 'held.docx'), source);
    const requested = { releaseId: build.releaseId, sourceSha256: documents[0].sha256, basis: '合成依据',
      validFrom: '2026-01-01', validTo: '2027-01-01', reviewerKind: 'human', actor: '自称人类' };
    const proof = Symbol('合成确认');
    const sidecar = createLegalSidecarService({ dataDir, verifyOperator: async (input, context) =>
      input.operation === 'admission' && context === proof ? { actor: '合成操作员', date: '2026-12-13' } : null });
    const ai = await sidecar.review(requested);
    assert.equal(ai.current[0].admission, 'unverified');
    assert.equal(ai.current[0].actor, null);
    const human = await sidecar.review(requested, proof);
    assert.equal(human.current[0].admission, 'verified');
    assert.equal(human.history[1].actor, '合成操作员');
    assert.equal(human.history[1].reviewDate, '2026-12-13');
    assert.equal((await sidecar.query({ asOf: '2027-01-02' })).current[0].admission, 'unverified');
    const overlay = { schemaVersion: 'legal_sidecar.review-overlay/v1',
      package: { reviewedAsOf: '2026-12-13', reviewerKind: 'ai_precheck', reviewScope: '合成预检', temporalStatus: 'requires_human_review',
        redistributionStatus: 'not_assessed' },
      documents: [{ sourceSha256: documents[0].sha256, path: documents[0].path, title: '合成修订标题', status: 'unverified_current', documentType: 'law', issuer: '合成机构',
        authorityRank: 50, canonicalAuthorityUrl: 'https://fixture.invalid/law/1', retrievalSourceUrl: 'https://fixture.invalid/law/1',
        sourceReviewStatus: 'ai_prechecked', temporalReviewStatus: 'unreviewed', extractionReviewStatus: 'unreviewed',
        redistributionStatus: 'not_assessed', statusAsOf: '2026-12-13', evidenceUrls: ['https://fixture.invalid/law/1'], relations: [] }] };
    await writeFile(join(inbox, 'overlay.json'), JSON.stringify(overlay));
    const revised = await api('/legal_sidecar/build', { inputId: 'synthetic' });
    assert.notEqual(revised.releaseId, build.releaseId);
    assert.equal(revised.changes[0].after.title, '合成修订标题');
    assert.equal(await readFile(pointer, 'utf8'), prior);
    overlay.documents[0].text = '不得替换正文';
    await writeFile(join(inbox, 'overlay.json'), JSON.stringify(overlay));
    assert.equal((await rig.request('/legal_sidecar/build', { inputId: 'synthetic' })).body.error, 'legal_sidecar_leaf_failed');

    const catalog = new SkillsCatalog({ roots: [assets], nativeRoots: [assets], legacySkillMd: true,
      customRoot: process.env.JUSCITE_SKILLS_CUSTOM_ROOT, userSkillRoot: process.env.JUSCITE_USER_SKILL_ROOT, assetsSkillRoot: assets });
    const catalogState = await catalog.refresh();
    for (const [index, method] of methods.entries()) {
      const id = 'juscite-audit-' + method;
      const skill = catalog.load(id);
      assert.equal(skill.root, join(assets, method));
      assert.match(skill.entry, index ? /每角色使用独立子任务/ : /客观结果与主观五维评分分栏/);
      assert.ok(!catalogState.validationErrors.some(error => error.message.includes(id)));
    }
    const { runInNewContext } = await import('node:vm');
    const requireShell = createRequire(resolve('shell-source/package.json'));
    const ts = createRequire(resolve('runtime/package.json'))('typescript');
    const { renderToStaticMarkup } = requireShell('react-dom/server');
    const entry = rig.host.clientBundles().find(item => item.plugin === '@juscite/dsh-legal');
    assert.ok(entry, '宿主客户端清单登记 legal');
    const clientCode = await readFile(entry.file, 'utf8');
    const slotsDir = resolve('shell-source/src/renderer/src/slots');
    const sourcesByName = Object.fromEntries(await Promise.all(['slot-registry', 'dsh-module-loader', 'plugin-client-boot']
      .map(async name => [name, await readFile(join(slotsDir, name + '.ts'), 'utf8')])));
    async function bootLegal(rows) {
      const registered = new Map();
      const blobs = new Map();
      const window = {};
      const sandbox = { window, setTimeout, clearTimeout,
        Blob: class { constructor(parts) { this.code = parts[0]; } },
        URL: { createObjectURL: blob => {
          const key = 'isolated:' + blobs.size;
          blobs.set(key, blob.code);
          return key;
        }, revokeObjectURL: key => blobs.delete(key) },
        document: { createElement: tag => ({ tag, dataset: {} }), head: { appendChild(element) {
          if (element.tag !== 'script') return;
          runInNewContext(blobs.get(element.src), sandbox);
          element.onload();
        } } },
      };
      const load = name => {
        if (registered.has(name)) return registered.get(name);
        const exports = {};
        const transpiled = ts.transpileModule(sourcesByName[name], {
          compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
        });
        const compile = runInNewContext('(function(exports,require){' + transpiled.outputText + '\n})', sandbox);
        compile(exports, spec => {
          if (spec === '../agent/runtime-client') return { rendererRuntimeClient: { runtimeRequest: async () => ({
            ok: true, status: 200, body: JSON.stringify({ phase: 'final', bundles: rows }),
          }) } };
          if (spec === './SlotOutlet') return {};
          return spec.startsWith('./') ? load(spec.slice(2)) : requireShell(spec);
        });
        registered.set(name, exports);
        return exports;
      };
      const state = await load('plugin-client-boot').bootPluginClientBundles();
      const pages = load('slot-registry').listFamilyEntries('sidebar.pages');
      assert.equal(state.failed.length, 0, JSON.stringify(state.failed));
      return Object.fromEntries(pages.filter(page => ['legal-audit', 'legal-legal_sidecar'].includes(page.decl.key))
        .map(page => [page.decl.key, renderToStaticMarkup(page.component({}))]));
    }
    const clientRow = { plugin: entry.plugin, platform: null, code: clientCode, error: null };
    const rendered = await bootLegal([clientRow]);
    assert.match(rendered['legal-audit'] ?? '', /data-citation-audit/, JSON.stringify(rendered));
    assert.match(rendered['legal-legal_sidecar'], /data-legal_sidecar-release/);
    assert.deepEqual(await bootLegal([]), {}, '冷启动禁用清单没有 legal 页面');
    assert.deepEqual(await bootLegal([clientRow]), rendered, '重新启用后同真客户端构件接入两页面');
    console.log('P04-W14 真实 DOCX 指定版本与隔离 Office Python DOCX 法源闭环；客观核对面、四角色 transport、人工身份合成。');
  } finally {
    if (rig) await rig.close();
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

section('P04-W50', '规则评估、DAG 与未核草稿', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs');
  const { default: assert } = await import('node:assert/strict');
  const { readFileSync,writeFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { setTimeout: sleep } = await import('node:timers/promises');
  const { createComplianceService } = await import('../plugins/dsh-engine/workspace/compliance.js');
  const { createResearchService } = await import('../plugins/dsh-engine/workspace/research.js');
  const { createResearchRecordStore } = await import('../plugins/dsh-engine/workspace/research-record.js');
  const { extractIntakeDocument } = await import('../plugins/dsh-engine/workspace/intake-document.js');
  const { completeTurn } = await import('../plugins/dsh-engine/workspace/research/pi-adapter.js');
  let thread=0,turn=0,hang=false,interrupts=0,invalidCitation=false;
  const docs=['否认收到100元\f第二页 2024-01','确认另一事项100元 2024-06','合成支撑'].map((content,i)=>({id:'d'+i,case_id:'synthetic',title:'合成'+i,kind:['询问笔录','银行流水','其他'][i],revision:1,content}));
  const rig=await absorbRig({plugins:['cases','workspace','butler'],extra:async(req,res,url)=>{
    const send=value=>{res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify(value));return true};
    if(url.pathname.endsWith('/workbench/case')||url.pathname.endsWith('/cases')&&url.searchParams.get('id')==='synthetic')return send({case:{id:'synthetic'}});
    if(url.pathname.endsWith('/compliance/task-source')&&url.searchParams.get('id')==='synthetic-plan')return send({ok:true,source:{id:'synthetic-plan',caseId:'synthetic',title:'合成整改'}});
    if(url.pathname.endsWith('/juscite-docs/documents'))return send({documents:docs});
    if(!url.pathname.startsWith('/v1/threads'))return false;
    for await(const _ of req){}
    if(url.pathname==='/v1/threads')return send({id:'t'+(++thread)});
    if(url.pathname.endsWith('/turns'))return send({turnId:'u'+(++turn)});
    if(url.pathname.endsWith('/interrupt')){interrupts++;return send({ok:true})}
    if(url.pathname.endsWith('/events')){
      res.writeHead(200,{'content-type':'text/event-stream'});
      const event=(seq,text,kind='assistant_text_delta')=>({turnId:'u'+turn,seq,kind,item:{id:'a',text}});
      const payload='data: '+JSON.stringify([event(1,'甲'),event(2,' '),event(2,'重放'),event(3,'思考','assistant_reasoning_delta'),event(4,invalidCitation?'[资料1]':'乙'),event(5,'甲 乙','item_completed'),event(6,'','turn_completed')])+'\n\n';
      res.write(payload.slice(0,16));res.end(payload.slice(16));return true;
    }
    return send(hang?{status:'running'}:{status:'completed',items:[{kind:'assistant_text',text:JSON.stringify({issues:[{quote:'不存在引文',reason:'待核',replacement:'',sources:[],links:[]}]})}]});
  }});
  try {
    const wait=async read=>{for(let i=0;i<300;i++){const result=await read();if(result)return result;await sleep(50)}throw Error('W50 状态等待超时')};
    const dataDir=rig.root,documents=async()=>docs,documentIds=docs.map(d=>d.id);
    const derive={caseId:'synthetic',origin:{kind:'compliance-remedy',action:'execute',id:'synthetic-plan'}};
    assert.equal((await rig.request('/tasks/derive',derive,'butler')).status,400);
    derive.confirmCreateTask=true;
    const derived=await rig.api('/tasks/derive',derive,'butler');
    assert.equal(derived.task.title,'合成整改');assert.equal(derived.task.originStateManaged,false);
    assert.equal((await rig.api('/tasks/derive',derive,'butler')).created,false);
    assert.equal((await rig.request('/tasks/derive',{...derive,caseId:'other'},'butler')).status,400);
    let calls=0,bad='',cancel=false,job;
    const service=createComplianceService({dataDir,documents,turn:async({prompt})=>{
      calls++;
      if(calls===2)assert.equal((await service.assess({id:job.id})).history.length,1);
      if(cancel)await service.assess({id:job.id,action:'stop'});
      const status=prompt.includes('第3条')?'partial':prompt.includes('第4条')?'non_compliant':'compliant';
      return {status:'completed',text:bad==='json'?'{':JSON.stringify({status,answer:'答',summary:'概述',reasoning:'待核',citations:[{page:1,documentId:'d0',quote:bad?'错误':'否认收到100元'}]})}
    },requestBusiness:async(path,{body})=>{
      if(path==='/v1/dsh/plugin-api/api/juscite-cases/access/check'){
        assert.equal(body.caseId,'synthetic')
        assert.equal(body.resourceId,'synthetic')
        assert.equal(body.action,'edit')
        return {allowed:true,caseId:body.caseId}
      }
      assert.equal(path,'/v1/dsh/plugin-api/api/juscite-butler/tasks/derive');
      assert.equal((await service.taskSource(body.origin.id,body.caseId)).title,'甲 · 核对');
      return {task:{id:'task1'}}
    }});
    job=await service.assess({action:'create',caseId:'synthetic',documentIds});
    const id=job.id,act=(action,fields={})=>service.assess({id,action,...fields});
    for(const kind of ['rules','questions']){
      const tmp=(await act('upsert',{kind,text:'临时'}))[kind][0];
      assert.equal((await act('upsert',{kind,itemId:tmp.id,text:'改'}))[kind][0].version,2);
      assert.equal((await act('remove',{kind,itemId:tmp.id}))[kind].length,0);
    }
    await assert.rejects(act('materials',{documentIds:['d0','other']}),/out_of_scope/);
    assert.equal(calls,0);
    for(let i=1;i<=2;i++)await act('upsert',{kind:'questions',text:'问题'+i});
    assert.equal((await act('execute')).score,null);
    for(let i=1;i<=4;i++)await act('upsert',{kind:'rules',text:'第'+i+'条'});
    const done=await act('execute');
    assert.equal(done.score,63);assert.equal(done.analysis,'completed');assert.equal(done.legal,'UNKNOWN');
    assert.equal(done.history.length,6);assert.equal(done.history[0].citations[0].match,'matched');
    const item={kind:'rules',itemId:done.rules[0].id};
    const plan=(await act('remedy',{...item,text:'核对',owner:'甲'})).actions[0];
    assert.equal(plan.status,'未完成');assert.equal(plan.taskId,'task1');
    await assert.rejects(service.taskSource(plan.origin,'other'),/case_mismatch/);
    assert.ok((await act('upsert',{...item,text:'新版'})).rules[0].stale);
    await assert.rejects(service.taskSource(plan.origin,'synthetic'),/origin_stale/);
    for(bad of ['json','quote']){
      const partial=await act('execute');
      assert.equal(partial.analysis,'partial');assert.equal(partial.score,null);assert.equal(partial.rules[1].result.status,'done');
    }
    bad='';cancel=true;
    assert.equal((await act('execute')).events.at(-1).action,'cancelled');cancel=false;
    assert.equal((await act('execute')).score,63);
    docs[1].revision++;
    assert.ok((await act('get')).rules[0].stale);
    await assert.rejects(act('execute',item),/version_changed/);
    const changed=await act('materials',{documentIds:['d0','d2']});
    assert.ok(changed.rules[0].stale);assert.equal(changed.history[0].materials[1].revision,1);
    docs[2].content='x'.repeat(30001);
    await assert.rejects(act('execute'),/document_too_long/);docs[2].content='合成支撑';
    const restored=docs.map(d=>d.content);
    await act('materials',{documentIds});
    await act('upsert',{...item,text:'总预算',documentIds});
    docs.forEach((d,i)=>{d.content='x'.repeat(i?30000:60000)});
    await assert.rejects(act('execute'),/context_too_long/);
    docs.forEach((d,i)=>{d.content=restored[i]});
    await service.close();
    await assert.rejects(extractIntakeDocument({node:'planner',question:'超时'},{mode:'law-review',signal:AbortSignal.timeout(10)}),{name:'TimeoutError'});
    const pi=await completeTurn({prompt:'合成',toolPolicy:'none',timeoutMs:3000});
    assert.equal(pi.text,'甲 乙',JSON.stringify(pi));
    const store=createResearchRecordStore({dataDir});
    const rrId=store.createResearchRecord('多文档','synthetic').id;
    let critics=0,failOnce=true;
    const research=createResearchService({dataDir,documents,reviewWorker:(input,opts)=>{
      if(input.node==='facts'&&failOnce){failOnce=false;throw Error('合成单节点失败')}
      return extractIntakeDocument(input,opts)
    },reviewTurn:async opts=>{
      critics++;opts.onTurn({threadId:'th',turnId:'tu'});opts.onDelta({seq:1,text:'待核'});
      return {status:'completed',text:JSON.stringify({summary:'候选',citations:[{source_index:1,quote:'否认收到100元'}]})}
    }});
    invalidCitation=true;
    const normal=await research.startResearchRun({request:'核对合成引文',caseId:'synthetic'});
    const rejected=await wait(()=>{const r=research.getResearchRun(normal.id);return r.status!=='running'&&r});
    assert.equal(rejected.status,'draft');assert.equal(rejected.stream.status,'gaps');assert.equal(rejected.stream.retracted,true);
    assert.match(rejected.stream.text,/资料1/);assert.equal(rejected.reportDocId,'');assert.equal(rejected.stream.final,undefined);
    invalidCitation=false;
    const runId=crypto.randomUUID();
    writeFileSync(join(dataDir,'workspace-data','legal-research','runs',runId+'.json'),JSON.stringify({id:runId,rrId,caseId:'synthetic',request:'多文档',status:'draft'}));
    const review=async()=>{
      const run=await research.startLawReview({runId,mode:'multi-expert',documentIds});
      await wait(()=>run.review.status!=='running');
      return run.review.steps
    };
    const first=await review();
    assert.equal(first.facts?.status,'failed',JSON.stringify(first));assert.equal(first.evidence.status,'completed',JSON.stringify(first.evidence));assert.equal(critics,0);
    const steps=await review();
    assert.equal(steps.critic?.status,'completed',JSON.stringify(steps.gap_detection||steps));assert.equal(critics,1);
    assert.match(steps.evidence.output.summary,/3 份材料/);
    assert.match(steps.contradiction.output.summary,/关键词对照候选/);assert.match(steps.facts.output.warning,/规则启发待核/);
    assert.ok(!steps.gap_detection.output.gaps.some(x=>x.type==='证据类型缺失'));
    assert.ok(steps.gap_detection.output.gaps.some(x=>x.type==='金额核对'));
    const gap=steps.gap_detection.output.gaps.find(x=>x.type==='月份间隔待核');
    assert.match(gap.description,/事件日期未知/);assert.doesNotMatch(gap.description,/2024-01-01/);
    assert.ok(research.listResearchEvents(runId).total>=8);
    docs[0].revision++;
    const stopped=await research.startLawReview({runId,mode:'multi-expert',documentIds});
    assert.equal(stopped.stream,undefined);
    await sleep(10);
    research.stopResearchRun(runId);
    await wait(()=>stopped.review.status==='cancelled');
    assert.equal(critics,1);
    await research.dispose();await store.dispose();
    const cases=(path,body)=>rig.api('/nonlit/'+path,body,'cases');
    const {project}=await cases('save',{title:'合成',party_name:'甲',kind:'nonlit',status:'active'});
    const payload={project_id:project.id,title:'合成',stance:'甲',reviewType:'手填类型'};
    const create=n=>cases('reviews/create',{...payload,text:'甲'.repeat(n)});
    const large=await rig.request('/nonlit/reviews/create',{...payload,text:'甲'.repeat(500001)},'cases');
    assert.equal(large.status,413);assert.match(JSON.stringify(large.body),/500001/);
    const classify=await rig.request('/nonlit/reviews/classify',{text:'未知类型'},'cases');
    assert.equal(classify.status,400);
    const limit=await create(500000);assert.equal(limit.review.original_text.length,500000);
    const mid=await create(200001);
    assert.equal(mid.review.reviewType,'手填类型');assert.equal(mid.steps.filter(s=>s.phase==='segment').length,34);
    const start=r=>cases('reviews/start',{id:r.review.id,expectedRevision:r.review.revision});
    const read=r=>cases('reviews/item?id='+r.review.id);
    await start(mid);
    const failed=await wait(async()=>{const v=await read(mid);return v.steps.find(s=>s.status==='failed')});
    assert.equal(failed.stream.status,'gaps');assert.match(failed.stream.text,/不存在引文/);assert.deepEqual(failed.issues,[]);
    const current=await read(mid);
    if(current.review.status==='running')await cases('reviews/cancel',{id:mid.review.id,expectedRevision:current.review.revision});
    hang=true;await start(limit);
    const active=await wait(async()=>{const v=await read(limit);return v.steps.find(s=>s.turn_id)});
    assert.equal(active.stream.status,'provisional');
    await cases('reviews/cancel',{id:limit.review.id,expectedRevision:(await read(limit)).review.revision});
    assert.ok(interrupts);assert.equal((await read(limit)).issues.length,0);
    const source=readFileSync(join(rig.repo,'plugins/dsh-engine/workspace/client/research-client.js'),'utf8');
    const subscribe=Function('return '+source.slice(source.indexOf('function subscribeDraft'),source.indexOf('export function ProvisionalStream')))();
    const bridge={onSseEvent:f=>{bridge.emit=f;return ()=>{}},onSseEnd:f=>{bridge.end=f;return ()=>{}},onSseError:()=>()=>{},startSse:async(t,s,id)=>{bridge.id=id;bridge.seq=s},stopSse:()=>{}};
    const drafts=[],close=subscribe(bridge,{threadId:'t',turnId:'u',text:'旧快照'},v=>drafts.push(v.text));
    const e=(seq,text)=>({turnId:'u',kind:'assistant_text_delta',seq,item:{text}});
    const old=bridge.id;
    bridge.emit({streamId:old,data:[e(1,'a'),e(1,'a'),{...e(2,'思考'),kind:'assistant_reasoning_delta'}]});
    bridge.end({streamId:old});await wait(()=>bridge.id!==old);assert.equal(bridge.seq,2);
    bridge.emit({streamId:old,data:e(3,'旧')});bridge.emit({streamId:bridge.id,data:[e(1,'a'),e(3,'b')]});close();
    assert.deepEqual(drafts,['a','ab']);
    const {JSDOM}=await import('jsdom');
    const {createRequire}=await import('node:module');
    const requireShell=createRequire(join(rig.repo,'shell-source/package.json'));
    const dom=new JSDOM('<!doctype html><main></main>',{url:'http://127.0.0.1/'});
    const globals=new Map(['window','document'].map(k=>[k,globalThis[k]]));
    // React DOM 在首次导入时决定 input 事件能力。旧段可能先在无 DOM 的 VM 中导入。
    const reactDomDir=join(rig.repo,'shell-source/node_modules/react-dom')+(await import('node:path')).sep;
    const isReactDomCache=key=>key.startsWith(reactDomDir)||/[\\/]node_modules[\\/](?:\.pnpm[\\/][^\\/]+[\\/]node_modules[\\/])?react-dom[\\/]/.test(key);
    const priorDom=Object.entries(requireShell.cache).filter(([key])=>isReactDomCache(key));
    for(const [key] of priorDom)delete requireShell.cache[key];
    let root;
    const cleanup=[],slots=new Map();
    try{
      globalThis.window=dom.window;globalThis.document=window.document;
      const {createRoot}=requireShell('react-dom/client');
      const {runInNewContext}=await import('node:vm');
      const ts=createRequire(join(rig.repo,'runtime/package.json'))('typescript');
      const bundles=rig.host.clientBundles().filter(e=>['@juscite/dsh-workspace','@juscite/dsh-cases'].includes(e.plugin)).map(e=>({plugin:e.plugin,platform:null,error:null,code:readFileSync(e.file,'utf8')}));
      assert.equal(bundles.length,2);
      async function boot(rows){
        const modules=new Map(),scripts=new Map();
        const cold=new JSDOM('<!doctype html><body></body>',{url:'http://127.0.0.1/'});
        const {window:w}=cold,doc=w.document;
        const sandbox={window:w,document:doc,navigator:w.navigator,setTimeout,clearTimeout,Blob:class{constructor(parts){this.code=parts.join('')}},
          URL:{createObjectURL(blob){const key='blob:test-'+crypto.randomUUID();scripts.set(key,blob.code);return key},revokeObjectURL:key=>scripts.delete(key)}};
        const append=doc.head.appendChild.bind(doc.head);
        doc.head.appendChild=el=>{
          if(el.tagName!=='SCRIPT')return append(el);
          runInNewContext(scripts.get(el.src),sandbox);el.onload();return el
        };
        const load=name=>{
          if(modules.has(name))return modules.get(name);
          const exports={};modules.set(name,exports);
          const code=readFileSync(join(rig.repo,'shell-source/src/renderer/src/slots',name+'.ts'),'utf8');
          const js=ts.transpileModule(code,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true}}).outputText;
          runInNewContext('(function(exports,require){'+js+'\n})',sandbox)(exports,spec=>{
            if(spec==='../agent/runtime-client')return {rendererRuntimeClient:{runtimeRequest:async()=>({ok:true,status:200,body:JSON.stringify({phase:'final',bundles:rows})})}};
            if(spec==='./SlotOutlet')return {};
            return spec.startsWith('./')?load(spec.slice(2)):requireShell(spec);
          });
          return exports;
        };
        const state=await load('plugin-client-boot').bootPluginClientBundles();
        assert.equal(state.failed.length,0,JSON.stringify(state.failed));
        const keys=Array.from(load('slot-registry').listFamilyEntries('sidebar.pages'),p=>p.decl.key);
        cold.window.close();return keys;
      }
      const pages=await boot(bundles);
      for(const key of ['workspace-video','workspace-compliance','juscite-legal-research','case-nonlit'])assert.ok(pages.includes(key),key);
      assert.deepEqual(await boot([]),[]);assert.deepEqual(await boot(bundles),pages);
      let factories=0;
      window.__ModuleLoader__={load({id,factory}){
        factories++;assert.equal(id,'@juscite/dsh-workspace/client');
        factory(requireShell).apply({effect:fn=>cleanup.push(fn()),slots:{register:(meta,render)=>slots.set(meta.id,render)}});
      }};
      Function(readFileSync(join(rig.repo,'plugins/dsh-engine/workspace/client/index.js'),'utf8'))();
      assert.equal(factories,1);assert.ok(slots.has('workspace-video'));assert.ok(slots.size>=9);
      assert.ok(document.querySelector('style[data-plugin]'));
      let reject=true;
      const requests=[];
      window.jusciteRuntimeRequest=async(path,method,body)=>{
        if(path.endsWith('/assessment')){
          const payload=JSON.parse(body);requests.push(payload);
          if(payload.action==='upsert'&&reject){reject=false;return {ok:false,body:JSON.stringify({ok:false,error:'合成失败'})}}
          return {ok:true,body:JSON.stringify({assessment:{...done,id}})}
        }
        if(path.includes('/documents?'))return {ok:true,body:JSON.stringify({documents:docs})};
        return {ok:true,body:JSON.stringify({tasks:[],configured:false})}
      };
      root=createRoot(document.querySelector('main'));
      root.render(slots.get('workspace-compliance')({navigationTarget:{caseId:'synthetic'}}));
      const find=label=>[...document.querySelectorAll('button')].find(el=>el.textContent===label&&!el.disabled);
      const click=async label=>{(await wait(()=>find(label))).click();await sleep(25)};
      const fill=async(label,value)=>{
        const el=await wait(()=>document.querySelector('[aria-label="'+label+'"]'));
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value').set.call(el,value);
        el.dispatchEvent(new window.Event('input',{bubbles:true}));await sleep(25);
      };
      await click('读取本案文书');
      const createButton=await wait(()=>[...document.querySelectorAll('button')].find(el=>el.textContent==='创建评估'));
      createButton.parentNode.querySelector('input').click();
      await click('创建评估');await click('新增规则');await fill('规则条款','合成规则');await click('保存条目');
      assert.equal(document.querySelector('[aria-label="规则条款"]').value,'合成规则');
      await click('保存条目');assert.equal(requests.at(-1).text,'合成规则');
      await click('编辑');await click('取消编辑');assert.equal(document.querySelector('[aria-label="规则条款"]'),null);
      await click('新增问题');await fill('待回答问题','合成问题');await click('保存条目');
      assert.equal(requests.at(-1).kind,'questions');
      await click('选择整改行动');await fill('整改措施','核对原件');await fill('负责人','甲');await fill('截止日期','2027-01-01');
      await click('确认加入本案待办');assert.equal(requests.at(-1).action,'remedy');
    }finally{
      root?.unmount();for(const dispose of cleanup.reverse())dispose?.();
      await new Promise(resolve=>setImmediate(resolve));
      for(const key of Object.keys(requireShell.cache))if(isReactDomCache(key))delete requireShell.cache[key];
      for(const [key,value] of priorDom)requireShell.cache[key]=value;
      const styles=document.querySelectorAll('style[data-plugin]').length;
      dom.window.close();
      for(const [key,value] of globals)if(value===undefined)delete globalThis[key];else globalThis[key]=value;
      assert.equal(styles,0);
    }
  } finally {await rig.close()}
});

section('P04-W05','案件分析：准备、并发、结构重试、取消、重启与引用追溯',async()=>{
  const {absorbRig}=await import('./absorb-rig.mjs')
  const {default:assert}=await import('node:assert/strict')
  const {join}=await import('node:path')
  const {writeFileSync}=await import('node:fs')
  const {DatabaseSync}=await import('node:sqlite')
  const {setTimeout:sleep}=await import('node:timers/promises')
  let script=[],threadCount=0,interrupted=0,live,first,second
  const submissions=[],requests=new Set()
  const extra=async(req,res,url)=>{
    if(!url.pathname.startsWith('/v1/threads'))return false
    const reply=(data,status=200)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(data));return true}
    if(url.pathname==='/v1/threads')return reply({id:'test-'+(++threadCount)})
    if(url.pathname.endsWith('/interrupt')){
      interrupted++
      live={status:'aborted'}
      return reply({ok:true})
    }
    if(req.method==='GET'){
      if(live==='lost')return reply({message:'private-provider-error'},503)
      return reply(live)
    }
    let text=''
    for await(const chunk of req)text+=chunk
    const body=JSON.parse(text)
    const key=url.pathname+':'+body.clientRequestId
    if(requests.has(key))return reply({code:'turn_request_conflict'},409)
    requests.add(key)
    submissions.push(body)
    const next=script.shift()
    if(typeof next==='number')return reply({message:'private-provider-error'},next)
    const ids=body.responseSchema.schema.properties.items.items.properties.materialId.enum
    const valid=JSON.stringify({items:ids.map(materialId=>({materialId,summary:'仅待核'}))})
    live=next==='wait'?{status:'running'}:next==='lost'?'lost':{
      status:'completed',structuredOutput:{requested:'strict',transport:next==='fallback'?'json_text':'native_schema',validationOwner:'caller'},
      items:[{kind:'assistant_text',text:typeof next==='string'&&!['ok','fallback'].includes(next)?next:valid}]}
    return reply({turnId:'turn-'+submissions.length})
  }
  const rig=await absorbRig({plugins:['cases'],domain:'cases',extra})
  try{
    const {api,request}=rig
    const create=async title=>(await api('/workbench/save',{title,party:'合成委托人',our_role:'原告代理人',case_type:'civil_first',case_status:'draft',opened_on:'2026-12-01',closed_on:'',amount_cents:0,agency_fee_cents:''})).case.id
    const caseId=await create('分析合成甲'),other=await create('分析合成乙')
    async function add(name){
      const path=join(rig.root,name)
      writeFileSync(path,'原件'+name)
      const {id}=await api('/evidence',{caseId,name,fromPath:path})
      await api('/evidence/text',{evidenceId:id,text:'甲段落\n乙段落'})
      return id
    }
    first=await add('第一份.txt');second=await add('第二份.txt')
    const get=(name,id,extras='')=>api('/analysis/'+name+'?caseId='+caseId+(id?'&runId='+id:'')+extras)
    const choose={caseId,materialIds:[first]}
    const prepare=(arg=choose)=>api('/analysis/prepare',arg)
    const run=row=>({caseId,outboundApproved:true,runId:row.id,expectedRevision:row.revision})
    const start=row=>api('/analysis/run',run(row))
    const std=await api('/analysis/standard',choose)
    const id=std.run.id
    assert.equal((await api('/analysis/standard',choose)).run.id,id)
    assert.equal((await prepare()).run.id,id)
    assert.equal((await prepare()).existing,true)
    const overview=await get('runs')
    assert.equal(overview.items.length,1)
    assert.equal(overview.workflow.filter(x=>!x.available).length,8)
    assert.equal(threadCount,0)
    assert.equal((await request('/analysis/item?caseId='+other+'&runId='+id)).status,404)
    const denied=await request('/analysis/local-tidy',choose)
    assert.equal(denied.body.code,'local_fallback_disabled',JSON.stringify(denied))
    const draft=(await api('/analysis/local-tidy',{...choose,confirmLocal:true})).run
    assert.equal((await get('item',draft.id)).payload.model,null)
    const edit={...run(draft),confirmLocal:true,paragraphs:['甲改','乙改'],reason:'核对页码'}
    const attempts=await Promise.all([request('/analysis/local-tidy',edit),request('/analysis/local-tidy',edit)])
    assert.deepEqual(attempts.map(v=>v.status).sort(),[200,409])
    assert.equal(attempts.find(v=>v.status===409).body.code,'analysis_revision_conflict')
    assert.equal((await get('item',draft.id)).payload.paragraphs[0].text,'甲改')
    assert.ok((await get('trace',draft.id)).events.some(e=>e.old_version===1&&e.reason==='核对页码'))
    assert.equal(threadCount,0)
    console.log('prepare, local-only, case isolation, audit and CAS PASS')
    const until=async check=>{for(let i=0;i<200;i++){if(await check())return;await sleep(30)}assert.fail('turn not reached')}
    assert.equal((await request('/analysis/run',{...run(std.run),outboundApproved:false})).status,403)
    script=['wait']
    const job=start(std.run)
    await until(()=>submissions.length)
    const concurrent=await request('/analysis/run',run(std.run))
    assert.equal(concurrent.status,409)
    assert.equal(concurrent.body.code,'analysis_not_claimable')
    assert.equal(threadCount,1);assert.equal(submissions.length,1)
    assert.equal(submissions[0].clientRequestId,id+':2')
    assert.equal(submissions[0].toolPolicy,'none')
    assert.equal(submissions[0].allowSchemaFallback,false)
    assert.equal(submissions[0].responseSchema.strict,true)
    const now=(await get('item',id)).run
    assert.equal(now.status,'running')
    const db=new DatabaseSync(process.env.JUSCITE_CASES_REGISTRY_DB)
    try{db.exec('BEGIN IMMEDIATE;ROLLBACK')}finally{db.close()}
    assert.equal((await api('/analysis/cancel',run(now))).run.status,'cancelled')
    assert.equal((await job).run.status,'cancelled')
    assert.equal(interrupted,1)
    assert.equal(live.status,'aborted')
    console.log('single claimant, unlocked DB, real interrupt receipt and cancellation PASS')
    let current=(await prepare({caseId,materialIds:[second]})).run
    for(const [status,code,retryable] of [
      [401,'llm_authentication_failed',false],[402,'llm_quota_exhausted',false],[429,'llm_rate_limited',true],
      [408,'llm_timeout',true],[400,'llm_request_rejected',false],[503,'llm_provider_unavailable',true]
    ]){
      script=[status]
      current=(await start(current)).run
      assert.equal(current.status,'failed')
      assert.equal(current.error.code,code)
      assert.equal(current.error.retryable,retryable)
      assert.ok(!JSON.stringify(await get('item',current.id)).includes('private-provider-error'))
    }
    script=['fallback']
    current=(await start(current)).run
    assert.equal(current.error.code,'structured_output_unavailable')
    script=['  ','{bad']
    current=(await start(current)).run
    assert.equal(current.error.code,'schema_validation_failed');assert.equal(current.attempts,2)
    assert.equal((await get('item',current.id)).payload.path,'$')
    assert.match(submissions.at(-1).prompt,/上一次输出未通过校验/)
    script=['{"items":[{}]}','ok']
    current=(await start(current)).run
    assert.equal(current.status,'completed');assert.equal(current.attempts,2)
    assert.match(submissions.at(-1).prompt,/items\[0\].materialId/)
    assert.equal(submissions.at(-1).clientRequestId,submissions.at(-2).clientRequestId)
    console.log('six provider errors, strict refusal, blank/invalid JSON and one bounded repair PASS')
    const both=await prepare({caseId,materialIds:[first,second],validation:'local'})
    script=['fallback']
    assert.equal((await start(both.run)).run.status,'completed')
    assert.equal((await get('item',both.run.id)).payload.transport,'json_text')
    script=['lost']
    const lost=await start((await prepare({...choose,validation:'local'})).run)
    assert.equal(lost.recovery,'unknown')
    const count=submissions.length
    await rig.reopen()
    assert.equal((await get('item',lost.run.id)).recovery,'unknown')
    live={status:'completed',structuredOutput:{transport:'native_schema'},items:[{kind:'assistant_text',text:JSON.stringify({items:[{materialId:first,summary:'断线回读'}]})}]}
    const recovered=await get('item',lost.run.id)
    assert.equal(recovered.payload.items[0].summary,'断线回读')
    assert.equal(recovered.run.turnId,lost.run.turnId)
    assert.equal(submissions.length,count)
    await api('/evidence/text',{evidenceId:first,text:'纠正了第一份，不变更第二份'})
    assert.equal((await get('stale',id)).reasons[0].sourceId,first)
    assert.deepEqual((await get('stale',current.id)).reasons,[])
    assert.notEqual((await prepare()).run.id,id)
    assert.deepEqual((await get('blockers',null,'&action=write_local_doc')).blockers,[])
    assert.ok((await get('blockers',null,'&action=deliver')).blockers.some(b=>b.code==='REPORT_MISSING'))
    const trace=await get('trace',id)
    assert.ok(trace.events.length>=3)
    assert.deepEqual(trace.refs.materialIds,[first])
    console.log('reopen, no replay, stale per material, blockers and trace PASS')
    const history=new DatabaseSync(process.env.JUSCITE_CASES_REGISTRY_DB)
    try{
      const insert=history.prepare("INSERT INTO case_analysis_runs (id,case_id,kind,input_key,created_at,updated_at) VALUES(?,?,'material_review',?,1,1)")
      history.exec('BEGIN')
      for(let n=0;n<200;n++)insert.run('h'+n,other,'k'+n)
      history.exec('COMMIT')
    }finally{history.close()}
    const seen=[]
    let cursor=''
    do{
      const page=await api('/analysis/history?caseId='+other+'&limit=17&cursor='+cursor)
      seen.push(...page.items.map(x=>x.id));cursor=page.nextCursor
    }while(cursor)
    assert.equal(seen.length,200);assert.equal(new Set(seen).size,200)
    console.log('200 simultaneous timestamps cursor PASS')
    const {pathToFileURL}=await import('node:url')
    const {dirname}=await import('node:path')
    const client=rig.host.clientBundles().find(b=>b.plugin.endsWith('dsh-cases'))
    const model=await import(pathToFileURL(join(dirname(client.file),'..','case-analysis.js')).href)
    const {blockersFor,retireUnconfirmed,inputKeyOf,validateReview,classifyError}=model
    assert.equal(inputKeyOf({a:[{b:1,a:0}],c:2}),inputKeyOf({c:2,a:[{a:0,b:1}]}))
    assert.equal(classifyError('provider_network').code,'llm_network_error')
    assert.equal(classifyError('provider_http_429').code,'llm_rate_limited')
    for(const item of [{summary:'无编号'},{materialId:'wrong',summary:'错号'},{materialId:first,summary:12},
      {materialId:first,summary:'候选',extra:true},{materialId:first,summary:' '}])assert.ok(validateReview(JSON.stringify({items:[item]}),[first]).path)
    const ctx={caseReady:true,materials:[first],facts:[{id:'a',status:'raw_facts'}],reviewedIds:['a']}
    assert.deepEqual(blockersFor('issue_identification',ctx),[])
    const codes=new Set([
      ...blockersFor('deliver',{materials:[]}),
      ...blockersFor('deliver',{...ctx,issues:[{id:'i'}],redactionRequired:[first],factsStale:true,issuesStale:true,reviewedIds:[],
        research:{published:true,id:'r',stale:true},analysis:{id:'a',stale:true},report:{id:'r',stale:true}}),
      ...blockersFor('deliver',{...ctx,analysis:{id:'a'},report:{id:'r'}}),
      ...blockersFor('deliver',{...ctx,analysis:{id:'a',reviewed:true},report:{id:'r',reviewed:true}})
    ].map(b=>b.code))
    assert.deepEqual([...codes].sort(),["ANALYSIS_INCOMPLETE","ANALYSIS_MISSING","ANALYSIS_READY_TO_PUBLISH","ANALYSIS_STALE","CASE_INPUT_MISSING","FACTS_MISSING","FACTS_PENDING_REVIEW","FACTS_STALE","ISSUES_MISSING","ISSUES_PENDING_REVIEW","ISSUES_STALE","LEGAL_RESEARCH_REQUIRED","LEGAL_RESEARCH_STALE","MATERIALS_MISSING","REDACTION_REQUIRED","REPORT_MISSING","REPORT_PENDING_REVIEW","REPORT_READY_TO_PUBLISH","REPORT_STALE"])
    const memory=new DatabaseSync(process.env.JUSCITE_CASES_REGISTRY_DB)
    try{
      const issue=memory.prepare("INSERT INTO case_analysis_runs (id,case_id,kind,input_key,input_refs_json,created_at,updated_at) VALUES(?,?,'legal_analysis',?,?,1,1)")
      for(const revision of [1,2]){
        const key=inputKeyOf({issueIds:['item1'],factBasisRevision:revision})
        issue.run('issue-'+revision,other,key,key)
        assert.throws(()=>issue.run('duplicate',other,key,key),/UNIQUE/)
      }
      assert.deepEqual(retireUnconfirmed(memory,other,['item1']),[])
      assert.equal(retireUnconfirmed(memory,other,[]).length,2)
      assert.equal((await api('/analysis/stale?caseId='+other+'&runId=issue-1')).reasons[0].status,'unknown')
    }finally{memory.close()}
    const before=(await prepare()).run
    script=['wait']
    const late=start(before)
    await until(()=>live.status==='running')
    await api('/evidence/text',{evidenceId:first,text:'模型执行中，人工修订'})
    live={status:'completed',structuredOutput:{transport:'native_schema'},items:[{kind:'assistant_text',text:JSON.stringify({items:[{materialId:first,summary:'旧版本候选'}]})}]}
    assert.equal((await late).run.status,'stale_source')
    assert.equal((await get('item',draft.id)).payload.paragraphs[0].text,'甲改')
    const {renameSync}=await import('node:fs')
    const sourceDb=new DatabaseSync(process.env.JUSCITE_EVIDENCE_DB,{readOnly:true})
    let source
    try{source=sourceDb.prepare('SELECT * FROM evidence WHERE id=?').get(first)}finally{sourceDb.close()}
    const location=join(process.env.JUSCITE_EVIDENCE_ROOT,'cases',caseId,'evidence',source.file_name)
    renameSync(location,location+'.offline')
    try{assert.equal((await get('stale',id)).reasons[0].status,'unknown')}
    finally{renameSync(location+'.offline',location)}
    console.log('19 blockers, unknown source, issue invalidation and late version isolation PASS')
  {
   const {readFileSync}=await import('node:fs')
   const {createRequire}=await import('node:module'),{readdirSync,existsSync}=await import('node:fs')
   const repo=process.env.JUSCITE_BUILD_REPO||rig.repo
   const {chromium}=createRequire(join(repo,'../.tools/package.json'))('playwright-core')
   const cache=join(process.env.LOCALAPPDATA,'ms-playwright')
   const executablePath=existsSync(chromium.executablePath())?undefined:readdirSync(cache).filter(s=>s.startsWith('chromium_headless_shell-')).sort().reverse()
     .map(s=>join(cache,s,'chrome-headless-shell-win64/chrome-headless-shell.exe')).find(existsSync)
   const shell=join(repo,'shell-source')
   const {build}=createRequire(join(shell,'package.json'))('esbuild')
   const code=await build({stdin:{resolveDir:join(shell,'src/renderer/src'),loader:'tsx',contents:`
     import React from 'react'
     import {createRoot} from 'react-dom/client'
     import {bootPluginClientBundles} from './slots/plugin-client-boot'
     import {SlotOutlet} from './slots/SlotOutlet'
     import './i18n'
     window.dsGui={runtimeRequest:async(path,method,body)=>{
       const r=await fetch(path,{method,body,headers:body?{'content-type':'application/json'}:{}})
       const reply={ok:r.ok,status:r.status,body:await r.text()}
       return reply
     }}
     const root=createRoot(document.querySelector('main'))
     window.mount=k=>root.render(<SlotOutlet key={k} slot="sidebar.pages" keyedValue={k} ownerProps={{mode:"access",navigationTarget:k==="juscite-cases-workbench"?window.nav:undefined}}/>)
     window.boot=bootPluginClientBundles()
   `},bundle:true,platform:'browser',write:false,jsx:'automatic',alias:{'@shared':join(shell,'src/shared')},logLevel:'error'})
   const browser=await chromium.launch({headless:true,executablePath})
   try{
     const page=await browser.newPage()
     page.setDefaultTimeout(12000)
     const errors=[]
     page.on('pageerror',e=>errors.push(e.message))
     // Load knowledge's shipped client directly. Do not spawn the optional KS service.
     const bundles=()=>{
       const rows=rig.host.clientBundles().filter(b=>/dsh-(workspace|docs|cases)$/.test(b.plugin))
       if(rows.length)for(const dir of ['docs','knowledge','workspace']){
         const rootDir=join(rig.repo,'plugins/dsh-engine',dir)
         const info=JSON.parse(readFileSync(join(rootDir,'package.json'),'utf8'))
         rows.push({plugin:info.name,file:join(rootDir,info.exports['./client'])})
       }
       return rows.map(b=>({plugin:b.plugin,platform:b.platform,code:readFileSync(b.file,'utf8')}))
     }
     await page.route('**/*',async r=>{
       const url=new URL(r.request().url())
       if(url.origin!==rig.base)return r.abort()
       if(url.pathname==='/')return r.fulfill({contentType:'text/html',body:'<main></main>'})
       if(url.pathname==='/v1/dsh/client-bundles')return r.fulfill({json:{bundles:bundles()}})
       return r.continue()
     })
     const mount=k=>page.evaluate(k=>window.mount(k),k)
     const launch=async expected=>{
       const entries=bundles()
       assert.equal(entries.length,expected)
       for(const row of entries)assert.equal(row.code.split('window.__ModuleLoader__.load(').length,2,row.plugin)
       await page.goto(rig.base)
       await page.addScriptTag({content:code.outputFiles[0].text})
       const boot=await page.evaluate(()=>window.boot)
       console.log('BOOT',boot.failed,boot.applied)
       assert.deepEqual(boot.failed,[])
       assert.equal(new Set(boot.applied).size,expected)
       if(expected===0)assert.equal(boot.snapshot['sidebar.pages'],0)
       return boot.snapshot
     }
     const legacy=async()=>{
       for(const [id,label] of [['docs-writing','文书起草'],['juscite-knowledge','知识库'],['workspace-video','视频提取']]){
         await mount(id)
         await page.getByText(label,{exact:true}).first().waitFor()
         console.log('UI OPEN',id)
       }
     }
     const first=await launch(4)
     await legacy()
     await page.goto('about:blank')
     await rig.host.disposeAllAsync()
     await launch(0)
     await rig.reopen()
     assert.deepEqual(await launch(4),first)
     await legacy()
     await page.evaluate(caseId=>{window.nav={caseId}},caseId)
     await mount('juscite-cases-workbench')
     await page.getByRole('tab',{name:'案件分析',exact:true}).click()
     const panel=page.getByRole('region',{name:'案件分析记录'})
     const click=name=>panel.getByRole('button',{name,exact:true}).first().click()
     await panel.getByText('事实提取 · 未接动作',{exact:true}).waitFor()
     await click('准备清单')
     await panel.getByText('已准备，未发送模型请求。',{exact:true}).waitFor()
     await click('准备清单')
     await panel.getByText('同一输入已准备，沿用原记录。',{exact:true}).waitFor()
     page.on('dialog',dialog=>dialog.accept())
     await click('本地整理')
     await panel.getByText('未跑模型，待核',{exact:true}).waitFor()
     await panel.getByLabel('整理段落 1',{exact:true}).fill('重读并修订甲')
     await panel.getByLabel('改稿原因').fill('合成核定')
     await click('保存整理稿')
     await panel.getByText(/case.analysis.edit.*合成核定/).waitFor()
     await click('核对交付条件')
     await panel.getByText(/REPORT_MISSING/).waitFor()
     await click('核对本地文书条件')
     await panel.getByText('所选动作无阻断项。').waitFor()
     await click('版本历史')
     await panel.getByText('工作单元列表',{exact:true}).waitFor()
     assert.deepEqual(errors,[])
     console.log('UI prepare, reuse, local edit, history, scoped blockers and real boot PASS')
   }finally{await browser.close()}
  }
  }finally{await rig.close()}
  {
    const {default:assert}=await import('node:assert/strict')
    const {Socket}=await import('node:net')
    const {mkdtemp,rm}=await import('node:fs/promises')
    const {join}=await import('node:path')
    const {tmpdir}=await import('node:os')
    const root=await mkdtemp(join(tmpdir(),'p04-structured-'))
    const saved=globalThis.fetch,connect=Socket.prototype.connect
    const calls=[]
    let hang,aborts=0,reject=0,reason='',text='{"answer":"yes"}'
    Socket.prototype.connect=()=>{throw Error('network_blocked')}
    globalThis.fetch=async(resource,init)=>{
      const url=new URL(resource instanceof Request?resource.url:String(resource))
      assert.equal(url.origin,'http://127.0.0.1:49149')
      const data=JSON.parse(init?.body??await resource.clone().text())
      calls.push(data)
      if(hang){
        const signal=init?.signal??resource.signal
        hang();hang=null
        return new Promise((_,fail)=>{
          const stop=()=>{aborts++;fail(new DOMException('cancelled','AbortError'))}
          if(signal.aborted)stop()
          else signal.addEventListener('abort',stop,{once:true})
        })
      }
      if(reject){
        const status=reject;reject=0
        if(status==='timeout')throw Object.assign(new Error('timed out synthetic-secret'),{name:'TimeoutError',code:'ETIMEDOUT'})
        return Response.json({error:{type:'invalid_request_error',message:reason+' synthetic-secret'}},{status})
      }
      const message={id:'msg_'+calls.length,type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text,annotations:[]}]}
      const response={id:'resp_'+calls.length,model:'test',status:'completed',usage:{input_tokens:5,output_tokens:3,total_tokens:8},output:[message]}
      let events
      if(url.pathname.endsWith('responses'))events=[
        {type:'response.created',response:{...response,status:'in_progress',output:[]}},
        {type:'response.output_item.added',output_index:0,item:{...message,status:'in_progress',content:[]}},
        {type:'response.content_part.added',output_index:0,content_index:0,part:{...message.content[0],text:''}},
        {type:'response.output_text.delta',output_index:0,content_index:0,delta:text},
        {type:'response.output_item.done',output_index:0,item:message},
        {type:'response.completed',response}]
      else if(url.pathname.endsWith('messages'))events=[
        {type:'message_start',message:{...message,model:'test',content:[],usage:{input_tokens:5,output_tokens:0}}},
        {type:'content_block_start',index:0,content_block:{type:'text',text:''}},
        {type:'content_block_delta',index:0,delta:{type:'text_delta',text}},
        {type:'content_block_stop',index:0},
        {type:'message_delta',delta:{stop_reason:'end_turn',stop_sequence:null},usage:{output_tokens:3}},
        {type:'message_stop'}]
      else events=[{id:'chatcmpl_test',object:'chat.completion.chunk',model:'test',choices:[{index:0,delta:{role:'assistant',content:text},finish_reason:null}]},
        {id:'chatcmpl_test',object:'chat.completion.chunk',model:'test',choices:[{index:0,delta:{},finish_reason:'stop'}]}]
      return new Response(events.map(e=>(e.type?'event: '+e.type+'\n':'')+'data: '+JSON.stringify(e)+'\n\n').join('')+(url.pathname.endsWith('completions')?'data: [DONE]\n\n':''),{headers:{'content-type':'text/event-stream'}})
    }
    let store
    try{
      assert.throws(()=>Socket.prototype.connect(),/network_blocked/)
      const {PiDelegate,createPiModels}=await import('../runtime/dist/delegate/pi-delegate.js')
      const {resolveModelCatalog}=await import('../runtime/dist/server/model-face.js')
      const {TurnManager}=await import('../runtime/dist/delegate/turn-manager.js')
      const {EventBus}=await import('../runtime/dist/server/events.js')
      const {openStore,toContractTurn}=await import('../runtime/dist/store/db.js')
      const {applyResponseSchema}=await import('../runtime/dist/delegate/structured-output-payload.js')
      const spec={name:'check',strict:true,schema:{type:'object',additionalProperties:false,required:['answer','note','value'],properties:{answer:{$ref:'#/$defs/answer'},note:{type:['string','null']},value:{type:['number','string','null']}},$defs:{answer:{type:'string',enum:['yes','no']}}}}
      const array={name:'rows',strict:true,schema:{type:'array',items:{type:'number'}}}
      const {DshPluginContext}=await import('../runtime/dist/host/dsh/context.js')
      const audit=[]
      const face=pi=>new DshPluginContext({pluginId:'test',inject:['modelText'],services:{modelTextComplete:input=>pi.completeText(input)},audit:(...args)=>audit.push(args)}).face.modelText
      const strict={responseSchema:spec}
      const params={model:'test',messages:[{role:'user',content:'synthetic only'}]}
      const catalog=resolveModelCatalog('test',{})
      const make=endpointFormat=>{
        const settings={apiKey:'synthetic-only',model:'test',endpointFormat,baseUrl:'http://127.0.0.1:49149/v1',searchMode:'off'}
        const bundle=createPiModels(settings,catalog)
        bundle.setOutboundGate(()=>{throw Error('network_blocked')})
        return {bundle,pi:new PiDelegate(bundle,{tools:[],settings,modelCatalog:catalog})}
      }
      const format=p=>p.response_format?.json_schema??p.text?.format??p.output_config?.format
      const diagnostic={requested:'strict',transport:'native_schema',validationOwner:'caller'}
      for(const endpoint of ['chat_completions','responses','messages']){
        const {pi,bundle}=make(endpoint)
        assert.equal(face(pi).available,true)
        const answer=await face(pi).complete({...params,...strict})
        assert.equal(answer.text,text)
        assert.deepEqual(answer.structuredOutput,diagnostic)
        assert.deepEqual(format(calls.at(-1)).schema,spec.schema)
        const invoke=(turnId,extra)=>pi.execute({threadId:'warm',turnId,prompt:'test',signal:AbortSignal.timeout(20000),
          emit(){},createItem:item=>item,approvalPolicy:'on-request',...extra})
        let diag
        await invoke('one',{responseSchema:array,reportStructuredOutput:v=>{diag=v}})
        assert.deepEqual(diag,diagnostic)
        assert.deepEqual(format(calls.at(-1)).schema,array.schema)
        const agent=pi.agents.get('warm').agent
        await invoke('two',{})
        assert.equal(pi.agents.get('warm').agent,agent)
        assert.equal(format(calls.at(-1)),undefined)
        const context={messages:[{role:'user',content:'test',timestamp:0}]}
        const stream=await bundle.streamFn(bundle.catalogModels[0],context,{...strict,onPayload:async p=>({...p,existing_hook:true})})
        await stream.result()
        assert.equal(calls.at(-1).existing_hook,true)
        assert.deepEqual(format(calls.at(-1)).schema,spec.schema)
      }
      const base={messages:[],reasoning:{effort:'high'}},snap=structuredClone(base)
      assert.equal(applyResponseSchema(base,'chat_completions'),base)
      const payload=applyResponseSchema(base,'chat_completions',spec)
      assert.deepEqual(Object.keys(payload),['messages','reasoning','response_format'])
      assert.deepEqual(base,snap)
      assert.equal(applyResponseSchema({text:{verbosity:'low'}},'responses',spec).text.verbosity,'low')
      assert.equal(applyResponseSchema({output_config:{effort:'high'}},'messages',spec).output_config.effort,'high')
      const {pi,bundle}=make('chat_completions')
      const settings={apiKey:'synthetic-only',model:'test',endpointFormat:'responses',baseUrl:'http://127.0.0.1:49149/v1',searchMode:'provider-native'}
      const native=createPiModels(settings,catalog)
      native.setOutboundGate(()=>{throw Error('network_blocked')})
      const nativeStream=await native.streamFn(native.catalogModels[0],{messages:[{role:'user',content:'test',timestamp:0}]},{...strict,onPayload:p=>({...p,existing_hook:true})})
      await nativeStream.result()
      assert.equal(calls.at(-1).existing_hook,true)
      assert.ok(calls.at(-1).tools?.some(t=>t.type.includes('web_search')))
      assert.deepEqual(format(calls.at(-1)).schema,spec.schema)
      await assert.rejects(()=>bundle.streamFn({...bundle.catalogModels[0],api:'unknown'},{messages:[]},strict),/structured_output_unavailable/)
      const complete=(extra={})=>face(pi).complete({...params,...strict,...extra})
      await assert.rejects(()=>complete({model:'unknown'}),/model_unavailable/)
      await assert.rejects(()=>complete({responseSchema:{...spec,schema:{type:'object',additionalProperties:true}}}),/invalid_response_schema/)
      const altered=structuredClone(spec)
      altered.schema.$defs.answer.enum=['one']
      await complete({responseSchema:altered})
      assert.deepEqual(format(calls.at(-1)).schema,altered.schema)
      const unsupported='response_format json_schema is not supported'
      for(const [status,message,expected,allowed] of [
        [400,unsupported,'structured_output_unavailable',false],
        [400,'invalid schema unsupported keyword response_format','provider_http_400',true],
        [403,'not allowed','provider_http_403',true],
        [408,'slow','provider_http_408',true],
        [500,'unavailable','provider_http_500',true],
        [400,'business error','provider_http_400',true],
        [401,unsupported,'provider_http_401',true],
        [402,'payment required','provider_http_402',true],
      ]){
        reason=message;reject=status
        const before=calls.length
        await assert.rejects(()=>complete({allowSchemaFallback:allowed}),e=>e.code===expected&&e.message===expected)
        assert.equal(calls.length,before+1)
      }
      reason=unsupported;reject=400
      const fallback=await complete({allowSchemaFallback:true})
      assert.equal(fallback.structuredOutput.transport,'json_text')
      assert.equal(fallback.structuredOutput.fallbackReason,'provider_unsupported')
      assert.deepEqual(format(calls.at(-2)).schema,spec.schema)
      assert.equal(format(calls.at(-1)),undefined)
      text='    '
      await assert.rejects(complete,/model_text_empty/)
      text='{"answer":"yes"}'
      store=openStore(root)
      const id='queue',request={prompt:'only synthetic',...strict},opts={queue:true,clientRequestId:'stable'}
      store.createThread({id,title:'synthetic',status:'active',mode:'agent'})
      let end
      const hold=new Promise(resolve=>{end=resolve})
      const firstManager=new TurnManager(store,new EventBus(store),{execute:()=>hold})
      const busy=firstManager.startTurn(id,{prompt:'in flight'})
      const queued=firstManager.startTurn(id,request,opts)
      assert.equal(queued.queued,true)
      await new Promise(r=>setImmediate(r))
      const {DatabaseSync}=await import('node:sqlite')
      const restored=await mkdtemp(join(root,'restart-'))
      const snapshot=new DatabaseSync(join(root,'juscite.db'))
      try{snapshot.prepare('VACUUM INTO ?').run(join(restored,'juscite.db'))}
      finally{snapshot.close();end()}
      for(let tries=0;tries<400&&store.getTurn(queued.turnId).status!=='completed';tries++)await new Promise(r=>setTimeout(r,5))
      store.close()
      store=openStore(restored)
      store.updateTurn(busy.turnId,{status:'aborted'})
      assert.equal(store.getTurn(queued.turnId).status,'queued')
      const manager=new TurnManager(store,new EventBus(store),pi)
      const before=calls.length
      assert.equal(manager.startTurn(id,request,opts).duplicate,true)
      assert.throws(()=>manager.startTurn(id,{...request,responseSchema:array},opts),e=>e.code==='turn_request_conflict')
      const next=manager.startTurn(id,{prompt:'explicit continue'},{queue:true})
      const done=async turn=>{
        for(let tries=0;tries<400;tries++){
          const t=store.getTurn(turn.turnId)
          if(!['running','queued'].includes(t.status))return toContractTurn(t,store.listItemsOfTurn(t.id))
          await new Promise(r=>setTimeout(r,25))
        }
        assert.fail('turn timeout')
      }
      const persisted=await done(queued)
      assert.equal(persisted.status,'completed',persisted.error)
      assert.deepEqual(persisted.structuredOutput,diagnostic)
      assert.ok(!JSON.stringify(persisted).includes('$defs'))
      assert.equal((await done(next)).status,'completed')
      assert.equal(calls.length,before+2)
      assert.deepEqual(format(calls[before]).schema,spec.schema)
      assert.equal(format(calls.at(-1)),undefined)
      assert.equal(manager.startTurn(id,request,opts).duplicate,true)
      reason=unsupported;reject=400
      const fail=await done(manager.startTurn(id,request))
      assert.equal(fail.status,'failed')
      assert.equal(fail.error,'structured_output_unavailable')
      assert.ok(!JSON.stringify(fail).includes('synthetic-secret'))
      reason=unsupported;reject=400
      const ok=await done(manager.startTurn(id,{...request,allowSchemaFallback:true}))
      assert.equal(ok.status,'completed')
      assert.equal(ok.structuredOutput.transport,'json_text')
      const plain=new PiDelegate(native,{tools:[],settings,modelCatalog:catalog})
      const plainManager=new TurnManager(store,new EventBus(store),plain)
      const plainTurn=await done(plainManager.startTurn(id,{...request,toolPolicy:'none'}))
      assert.equal(plainTurn.status,'completed',plainTurn.error)
      assert.ok(!calls.at(-1).tools?.some(t=>t.type.includes('web_search')))
      assert.equal((await face(plain).complete({...params,...strict})).structuredOutput.transport,'native_schema')
      assert.ok(!calls.at(-1).tools?.some(t=>t.type.includes('web_search')))
      const abort=new AbortController()
      const pending=new Promise(resolve=>{hang=resolve})
      const cancelled=complete({signal:abort.signal})
      await pending;abort.abort()
      await assert.rejects(cancelled,/abort/i)
      assert.equal(aborts,1)
      const waiting=new Promise(resolve=>{hang=resolve})
      const stop=manager.startTurn(id,request)
      await waiting
      manager.interruptTurn(id,stop.turnId)
      assert.equal((await done(stop)).status,'aborted')
      for(let i=0;i<100&&aborts<2;i++)await new Promise(r=>setTimeout(r,10))
      assert.equal(aborts,2)
      assert.ok(!JSON.stringify(audit).includes('synthetic-secret'))
      for(const status of [401,402,500,504,'timeout',429]){
        const isolated=make('chat_completions').pi
        const isolatedManager=new TurnManager(store,new EventBus(store),isolated)
        reason='error';reject=status
        const output=await done(isolatedManager.startTurn(id,{...request,allowSchemaFallback:true}))
        assert.equal(output.status,'failed')
        assert.ok(!JSON.stringify(output).includes('synthetic-secret'))
        console.log('Pi error',status,output.error)
        assert.equal(output.error,status==='timeout'?'provider_timeout':'provider_http_'+status)
      }
      const last=make('responses').pi
      reason='slow';reject=429
      await assert.rejects(()=>last.completeText({...params,...strict}),e=>e.code==='provider_http_429')
      console.log('P04-W05 三协议 SDK 原始载荷、暖 Pi Agent、SQLite 重开与失败/显式降级通过；服务端 strict 支持 UNKNOWN。')

    }finally{store?.close();globalThis.fetch=saved;Socket.prototype.connect=connect;await rm(root,{recursive:true,force:true})}
  }

})

section('P04-W10', '合同智审立场确认与审查结果交付（红线归约/memo/verify 六闸/注意项）', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs');
  const { default: assert } = await import('node:assert/strict');
  // 纯函数直 import（离线零模型；A0083 库存/聚类/对账、A0146 memo、A0105 六闸、A0089 parseRisks）
  const rd = await import('../plugins/dsh-engine/docs/review-delivery.js');
  const vf = await import('../plugins/dsh-engine/docs/verify.js');
  const ins = await import('../plugins/dsh-engine/docs/insights.js');

  // ── 断言 1：库存对账（84 项合成：文字/外观/批注，计数与 native 原稿逐项对上）──
  const nativeItems = [];
  const textSeeds = [
    { text: '卖方应承担买方全部损失赔偿责任', clause: '第2条 违约责任' },
    { text: '付款期限由三十日改为十日内', clause: '第3条 付款' },
    { text: '「货物」系指本合同项下全部设备及其附件', clause: '第1条 定义' },
    { text: '保密义务由仅买方承担改为双方互相承担', clause: '第5条 保密' },
    { text: '争议提交合同签订地人民法院管辖', clause: '第8条 争议解决' },
    { text: '质保期由一年延长为两年', clause: '第4条 质保' },
  ];
  for (let i = 0; i < 84; i++) {
    if (i < 6) nativeItems.push({ id: 'w' + (i + 1), kind: 'ins', author: '对方律师', date: '2026-12-01', text: textSeeds[i].text, paragraphIndex: i + 1, nearestClause: textSeeds[i].clause });
    else if (i === 6) nativeItems.push({ id: 'w7', kind: 'comment', author: '对方律师', date: '2026-12-02', text: '请核此句', paragraphIndex: 7 });
    else if (i % 4 === 1) nativeItems.push({ id: 'w' + (i + 1), kind: 'rPr', author: '对方律师', date: '2026-12-02', text: '', paragraphIndex: i + 1, nearestClause: '第9条 格式' });
    else if (i % 4 === 2) nativeItems.push({ id: 'w' + (i + 1), kind: 'pPr', author: '对方律师', date: '2026-12-02', text: '', paragraphIndex: i + 1 });
    else nativeItems.push({ id: 'w' + (i + 1), kind: 'del', author: '对方律师', date: '2026-12-03', text: '常规表述调整' + i, paragraphIndex: i + 1, nearestClause: '第10条 其他' });
  }
  const changeRows = nativeItems.filter(row => row.kind !== 'comment').map((row, index) => ({ seq: index + 1, author: row.author, status: 'saved', changeIds: [row.id], reason: '改动' }));
  const built = rd.buildNativeInventory(changeRows, nativeItems);
  assert.equal(built.inventory.length + built.comments.length, 84); // 84 项=83 修订+1 批注
  assert.equal(built.textCount + built.cosmeticCount, built.inventory.length);
  assert.equal(built.commentCount, 1); // 批注独立，不入库存
  assert.equal(built.unattached.length, 0);
  // 每条 native id 在库存恰一行（native id 保真）
  assert.deepEqual(new Set(built.inventory.map(row => row.id)).size, built.inventory.length);

  // ── 断言 2：机械对账（总库存=消费+未归；故意漏一条 unaccounted≠0 且不标全量）──
  const clusters = rd.clusterPositions(built.inventory);
  const recon = rd.reconcileCounts(built.inventory, clusters);
  assert.equal(recon.total, 83); // 守恒口径=83 条 tracked（批注另报：tail.commentsNotReproduced）
  assert.equal(recon.unaccounted.length, 0);
  assert.equal(recon.consumed + recon.cosmetic + recon.mechanical + recon.unaccounted.length, recon.total);
  const table = rd.onePageTable(clusters, recon, { inventory: built.inventory, comments: built.comments });
  assert.equal(table.complete, true);
  assert.equal(table.tail.commentsNotReproduced, 1); // 批注未复现数独立成行
  assert.ok(table.rows.every(row => row.response === '')); // response 列恒空
  // 故意从聚类漏一条（模拟归约漏项）：unaccounted 必须浮出且 complete=false 不发全量页
  const leaked = clusters.positions[0].items[0];
  const clustersLeak = { ...clusters, positions: clusters.positions.map((p, index) => index === 0 ? { ...p, items: p.items.slice(1) } : p) };
  const reconLeak = rd.reconcileCounts(built.inventory, clustersLeak);
  assert.equal(reconLeak.unaccounted.length, 1);
  assert.equal(reconLeak.unaccounted[0], leaked);
  assert.equal(rd.onePageTable(clustersLeak, reconLeak).complete, false);

  // ── 断言 3：聚类唯一性（同一改动不得双归；同进退集合同 position；无关限额各一项）──
  const allAssigned = [...clusters.positions.flatMap(p => p.items), ...clusters.buckets.cosmetic.map(r => r.id), ...clusters.buckets.mechanical.map(r => r.id)];
  assert.equal(new Set(allAssigned).size, allAssigned.length); // 无双归
  assert.equal(allAssigned.length, 83); // 每条 tracked 恰归一处（批注独立）
  const defAndUse = [
    { id: 'd1', bucket: 'text', rawType: 'ins', text: '「货物」系指全部设备', nearestClause: '第1条 定义', positionKey: 'definition:货物' },
    { id: 'd2', bucket: 'text', rawType: 'ins', text: '货物应当在验收后交付', nearestClause: '第6条 验收', positionKey: 'definition:货物' },
  ];
  const caps = [
    { id: 'c1', bucket: 'text', rawType: 'ins', text: '赔偿上限为人民币一百万元', nearestClause: '第2条 违约责任' },
    { id: 'c2', bucket: 'text', rawType: 'ins', text: '保密违约上限为人民币五十万元', nearestClause: '第5条 保密' },
  ];
  const clusterMixed = rd.clusterPositions([...defAndUse, ...caps]);
  const defPosition = clusterMixed.positions.find(p => p.items.includes('d1'));
  assert.ok(defPosition && defPosition.items.includes('d2')); // 定义+conforming 同进退同 position
  assert.equal(clusterMixed.positions.filter(p => p.items.includes('c1')).length, 1);
  assert.ok(!clusterMixed.positions.find(p => p.items.includes('c1') && p.items.includes('c2'))); // 无关两限额各一项
  assert.ok(rd.onePageTable(clusterMixed).rows.every(row => row.response === ''));

  // ── 断言 4：memo 分组与截断（1 substantive/1 housekeeping/1flag 分组、实际锚正确、
  // 正文长理由不被 160 截断）──
  const longReason = '该条将卖方赔偿责任从「直接损失」扩大为「全部损失」，未设置上限与排除项，与主合同第2条限额冲突，且未约定间接损失计算方法；若接受将使卖方承担不可预估的敞口，建议恢复直接损失限定并设置单次与累计上限。'.padEnd(300, '补');
  const memoFindings = [
    { clauseName: '违约条款', severity: 'high', reason: longReason, quote: '卖方应承担买方全部损失赔偿责任', anchor: 'jc_bm_2', decision: 'open' },
    { clauseName: '格式条款', nature: 'housekeeping', reason: '标点与编号规范调整', quote: '常规表述调整', decision: 'accepted' },
  ];
  const memoFlags = [{ clauseName: '附件援引', observation: '附件清单与本条不一致，发出前请确认' }];
  const groups = rd.buildGroups(memoFindings, memoFlags);
  assert.deepEqual(groups.map(g => g.key), ['substantive', 'housekeeping', 'flags']);
  assert.equal(groups[0].items[0].locate.anchor, 'jc_bm_2'); // 实际锚正确
  assert.equal(new Set(groups.flatMap(g => g.items.map(i => i.footnote))).size, 3); // footnote 全 memo 唯一，flags 续后
  const markdown = rd.memoToMarkdown(groups, { sourceDocumentId: 'docA', sourceRevision: 3, unreviewedScope: '范围外段落未审' });
  assert.ok(markdown.includes(longReason)); // 完整理由逐字保留（不 160 截断）
  assert.ok(markdown.includes('来源文书：docA @ r3') && markdown.includes('未审范围：范围外段落未审'));

  // ── 断言 5：无锚 flag 序号不可点（locate 无 anchor → undefined）──
  const groupsNoAnchor = rd.buildGroups([], [{ clauseName: '纯注意', observation: '没有条款锚的 flag' }]);
  assert.equal(groupsNoAnchor[0].items[0].locate, undefined);

  // ── 断言 6：六闸 blocked（空输入/无成品/空 gates/坏 ledger 一律 BLOCKED 不产出 PASS）──
  const blocked1 = await vf.runVerificationGates({}, {});
  assert.equal(blocked1.status, 'BLOCKED');
  const blocked2 = await vf.runVerificationGates({ deliverable: { documentId: 'd1' }, sourceDocument: { documentId: 's1', revision: 1 } }, {});
  assert.equal(blocked2.status, 'BLOCKED'); // 成品缺 revision
  const blocked3 = await vf.runVerificationGates({ deliverable: { documentId: 'd1', revision: 1 }, sourceDocument: { documentId: 's1', revision: 1 }, gates: [] }, {});
  assert.equal(blocked3.status, 'BLOCKED'); // 空 gates
  const blocked4 = await vf.runVerificationGates({ deliverable: { documentId: 'd1', revision: 1 }, sourceDocument: { documentId: 's1', revision: 1 }, citations: 'bad-ledger' }, {});
  assert.equal(blocked4.status, 'BLOCKED'); // 坏 ledger
  assert.ok(blocked4.problems.some(row => row.includes('ledger 损坏')));

  // ── 断言 7：六闸 NA（真实无引用纯文本 → citation-anchors NA 且汇总表明检查范围）──
  const na = await vf.runVerificationGates({
    deliverable: { documentId: 'd1', revision: 1, text: '纯文本产物，无引用无占位符。' },
    sourceDocument: { documentId: 's1', revision: 1 }, citations: [], values: [], redlines: [], placeholders: [],
  }, { textOf: async () => '源文本', renderCheck: async () => ({ ok: true, missing: [] }), nativeChanges: async () => [] });
  assert.equal(na.gates['citation-anchors'].status, 'not-applicable');
  assert.ok(na.gates['citation-anchors'].summary.includes('已核范围=0 条引用绑定'));

  // ── 断言 8：数字绑定核（100 出自合同甲付款，不可被合同乙背书；别文书/缺版次必须未通过）──
  const textOf = async ({ documentId, revision }) => {
    if (documentId === 'docA' && revision === 1) return '合同甲：买方应于验收后付款 100 元。'
    if (documentId === 'docB' && revision === 1) return '合同乙：卖方应于退货后退款 100 元。'
    return null // 指定版次不存在
  }
  const valuePass = await vf.runVerificationGates({
    deliverable: { documentId: 'd1', revision: 1, text: '付款金额 100 元。' },
    sourceDocument: { documentId: 'docA', revision: 1 },
    values: [{ value: '100元', clause: '付款条款', subject: '买方', currency: 'CNY', unit: '元', sourceDocumentId: 'docA', sourceRevision: 1, sourceQuote: '付款 100 元' }],
    citations: [], redlines: [], placeholders: [],
  }, { textOf });
  assert.equal(valuePass.gates['value-grounding'].status, 'pass');
  // 找不到来源（quote 不在该版次）→ fail；声明的版次不存在（哪怕合同乙有同数字）→ fail
  const valueFail = await vf.runVerificationGates({
    deliverable: { documentId: 'd1', revision: 1, text: '付款金额 100 元。' },
    sourceDocument: { documentId: 'docA', revision: 1 },
    values: [{ value: '100元', sourceDocumentId: 'docA', sourceRevision: 1, sourceQuote: '合同甲不存在此句' },
             { value: '100元', sourceDocumentId: 'docC', sourceRevision: 1, sourceQuote: '付款 100 元' }],
    citations: [], redlines: [], placeholders: [],
  }, { textOf });
  assert.equal(valueFail.gates['value-grounding'].status, 'fail');
  assert.ok(valueFail.gates['value-grounding'].findings.some(row => row.description.includes('别文书存在同数字也不构成背书')));

  // ── 断言 9：保密外发（真实人审标记；"not privileged" 字符串不被当特权法律事实）──
  const privNa = await vf.runVerificationGates({
    deliverable: { documentId: 'd1', revision: 1, text: '本文件 not privileged 特权标注仅为字样。' },
    sourceDocument: { documentId: 's1', revision: 1 }, citations: [], values: [], redlines: [], placeholders: [],
  }, {});
  assert.equal(privNa.gates['privilege-export'].status, 'not-applicable'); // 无外发请求 → NA，不读字符串
  const privBlocked = await vf.runVerificationGates({
    deliverable: { documentId: 'd1', revision: 1, text: 'x' }, sourceDocument: { documentId: 's1', revision: 1 },
    citations: [], values: [], redlines: [], placeholders: [],
    privilege: { exportRequested: true },
  }, {});
  assert.equal(privBlocked.gates['privilege-export'].status, 'blocked'); // 缺真实人审标记不代判
  const privPass = await vf.runVerificationGates({
    deliverable: { documentId: 'd1', revision: 1, text: '正文含 not privileged 字样不影响判定。' },
    sourceDocument: { documentId: 's1', revision: 1 }, citations: [], values: [], redlines: [], placeholders: [],
    privilege: { exportRequested: true, reviewedBy: '律师甲', humanMarks: [{ id: 'e1', privileged: false }] },
  }, {});
  assert.equal(privPass.gates['privilege-export'].status, 'pass');

  // ── 断言 10：doc-insight 去重（同轮同风险关联更新不重复登记；任务 origin 唯一；
  // 已确认条目再派生具名拒绝）——rig 隔离真实挂载 docs+butler，fake /v1/threads 零模型 ──
  const { createRequire } = await import('node:module');
  const JSZip = createRequire(new URL('../shell-source/package.json', import.meta.url))('jszip');
  // 合成 DOCX（STORE；含一条 w:ins 原生修订 w:id=9001，作者/时间显式）——归约面走真原件。
  const makeDocx = async (paragraphs) => {
    const zip = new JSZip();
    const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
    const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/></Types>');
    zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
    zip.file('word/_rels/document.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdS1" Type="' + R + '/styles" Target="styles.xml"/><Relationship Id="rIdS2" Type="' + R + '/settings" Target="settings.xml"/></Relationships>');
    const body = paragraphs.map(text => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`).join('') + '<w:p><w:ins w:id="9001" w:author="对方律师" w:date="2026-12-01"><w:r><w:t>付款期限由三十日改为十日内</w:t></w:r></w:ins></w:p><w:sectPr/>';
    zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="${W}" xmlns:r="${R}"><w:body>${body}</w:body></w:document>`);
    zip.file('word/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="${W}"><w:docDefaults><w:rPrDefault><w:rPr/></w:rPrDefault><w:pPrDefault><w:pPr/></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style></w:styles>`);
    zip.file('word/settings.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:settings xmlns:w="${W}"/>`);
    return Buffer.from(await zip.generateAsync({ type: 'nodebuffer', compression: 'STORE' }));
  };
  const risksJson = JSON.stringify({ risks: [
    { level: 'high', category: '付款风险', location: '第3条 付款', summary: '付款期限过长且无逾期上限' },
    { level: 'medium', category: '通知', location: '第5条 通知', summary: '通知期限表述含糊' },
    { level: 'low', category: '格式', location: '第9条', summary: '编号格式不统一' },
  ] });
  const rig = await absorbRig({ plugins: ['butler', 'docs'], extra: async (req, res, url) => {
    if (!url.pathname.startsWith('/v1/threads')) return false;
    const send = value => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); return true };
    if (req.method === 'POST' && url.pathname === '/v1/threads') return send({ id: 'syn-thread-w10' });
    if (req.method === 'POST' && /\/turns$/.test(url.pathname)) return send({ turnId: 'syn-turn-w10' });
    if (req.method === 'GET' && /\/turns\/[^/]+$/.test(url.pathname)) return send({ status: 'completed', items: [{ kind: 'assistant_text', text: risksJson }] });
    return send({});
  } });
  try {
    const document = (await rig.request('/docx/import', { filename: 'P04-W10 合同甲.docx', contentBase64: (await makeDocx(['第一条 买方应于验收后付款 100 元。', '第三条 付款期限三十日。', '第五条 通知期限为七日。', '第九条 编号格式统一。'])).toString('base64') }, 'docs')).body.document;
    const gen1 = (await rig.request('/insights/generate', { documentId: document.id, revision: document.revision }, 'docs')).body;
    assert.equal(gen1.ok, true);
    assert.equal(gen1.analyzed, 'yes');
    assert.ok(gen1.quickSight && gen1.quickSight.truncated === false);
    assert.equal(gen1.risks.length, 3); // 2–5 条
    // 读取失败标未分析而非「无风险」：主材料不存在（404 面）→ analyzed=failed
    const genMissing = (await rig.request('/insights/generate', { documentId: 'doc-missing-w10', revision: 1 }, 'docs')).body;
    assert.equal(genMissing.analyzed, 'failed');
    assert.equal(genMissing.risks.length, 0);
    assert.ok(genMissing.note.includes('未分析'));
    const listAfterFirst = (await rig.request('/insights?documentId=' + encodeURIComponent(document.id), undefined, 'docs')).body.items;
    assert.equal(listAfterFirst.length, 3);
    // 重复打开/再生成：同源版本+同风险 → 关联更新原条目，不重复堆登记
    const gen2 = (await rig.request('/insights/generate', { documentId: document.id, revision: document.revision }, 'docs')).body;
    assert.equal(gen2.ok, true);
    const listAfterSecond = (await rig.request('/insights?documentId=' + encodeURIComponent(document.id), undefined, 'docs')).body.items;
    assert.equal(listAfterSecond.length, 3); // 去重：仍是 3 行
    // 单条来源事实 DTO（只给元数据不给正文）
    const highItem = listAfterSecond.find(row => row.level === 'high');
    const itemDto = (await rig.request('/insights/item?id=' + encodeURIComponent(highItem.id), undefined, 'docs')).body.source;
    assert.equal(itemDto.level, 'high');
    assert.equal(itemDto.confirmed, false);
    assert.equal(itemDto.summary, undefined ? undefined : '付款期限过长且无逾期上限'); // DTO 带 summary（元数据），不带正文
    // butler 派生：doc-insight confirm → 真实读 docs /insights/item 核存在且未确认
    const derive = { origin: { kind: 'doc-insight', id: highItem.id, action: 'confirm' } };
    const derivedFirst = (await rig.request('/tasks/derive', derive, 'butler')).body;
    assert.equal(derivedFirst.created, true);
    assert.ok(derivedFirst.task.title.includes('文档注意项核办'));
    assert.equal(derivedFirst.task.origin.kind, 'doc-insight');
    // 重复派生：tasks_origin_unique 唯一索引防重复登记
    const derivedSecond = (await rig.request('/tasks/derive', derive, 'butler')).body;
    assert.equal(derivedSecond.created, false);
    // 确认回写后再派生：洞察条目已确认 → 具名 409 拒绝
    await rig.request('/insights/confirm', { id: highItem.id, linkedTaskId: derivedFirst.task.id }, 'docs');
    const blockedDerive = await rig.request('/tasks/derive', derive, 'butler');
    assert.equal(blockedDerive.status, 409);
    // medium 可确认；low 无确认入口语义（面板不出按钮由服务端 confirmed 字段与 level 判定）
    const mediumItem = listAfterSecond.find(row => row.level === 'medium');
    const derivedMedium = (await rig.request('/tasks/derive', { origin: { kind: 'doc-insight', id: mediumItem.id, action: 'confirm' } }, 'butler')).body;
    assert.equal(derivedMedium.created, true);
    // 全程 DOCX 原件字节与版本号不被审查/归约/快览改变：revision 未动 + 红线归约真走
    // 原生修订报表（w:ins 9001 入库存文字桶）；另存新版本后旧请求 409（stale 语义）。
    const redux = (await rig.request('/review/redux', { documentId: document.id, revision: document.revision }, 'docs')).body;
    assert.equal(redux.ok, true, JSON.stringify(redux).slice(0, 240));
    assert.equal(redux.documentId, document.id);
    assert.equal(redux.revision, document.revision); // 归约不推进版本
    assert.equal(redux.reconciliation.total, 1); // 原生修订报表 w:ins 9001 恰一条
    assert.equal(redux.table.complete, true);
    assert.ok(redux.table.rows.every(row => row.response === ''));
    const reduxStale = await rig.request('/review/redux', { documentId: document.id, revision: document.revision + 1 }, 'docs');
    assert.equal(reduxStale.status, 409); // 版本冲突具名拒绝
    console.log('P04-W10 库存对账/聚类唯一/memo 分组与长理由/六闸 blocked-NA-数字绑定-保密字样/doc-insight 去重 全部通过。');
  } finally { await rig.close(); }
})


section('P04-W12', '文书取证校对、成稿质量审查与检索定位（Proofread/冷读/攻击/find_in_document）', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs');
  const { default: assert } = await import('node:assert/strict');
  const { join, dirname } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const { createRequire } = await import('node:module');
  const { readFileSync, writeFileSync, rmSync, mkdirSync, existsSync } = await import('node:fs');
  const { spawnSync } = await import('node:child_process');
  const { createHash } = await import('node:crypto');
  const require2 = createRequire(new URL('../shell-source/package.json', import.meta.url));
  const JSZip = require2('jszip');
  // 纯函数/库直 import（离线零模型）
  const locator = await import('../plugins/dsh-engine/docs/upstream/doc-heuristics/table-quote-locator.js');
  const trackedMjs = await import('../plugins/dsh-engine/docs/upstream/mike/docx-tracked-changes.mjs');
  const search = await import('../plugins/dsh-engine/workspace/upstream/workspace-review-ref/document-search.js');
  const rd = await import('../plugins/dsh-engine/docs/review-delivery.js');
  const repo = dirname(dirname(fileURLToPath(import.meta.url)));
  // 临时资料根：包号+随机后缀目录（不落 worktree；收工即删）
  const testsRoot = process.env.JUSCITE_PROBE_DATA_ROOT || process.env.TEMP || process.env.TMP;
  const tmpRoot = join(testsRoot, 'P04-W12-suite-' + Math.random().toString(36).slice(2, 8));
  mkdirSync(tmpRoot, { recursive: true });
  process.env.JUSCITE_PROBE_DATA_ROOT = join(tmpRoot, 'probe-out');
  // 真实技能根（P06 先例）：worktree 无 packaged 布局，documentSkillRoot 走 JUSCITE_SKILL_ROOTS
  const previousSkillRoots = process.env.JUSCITE_SKILL_ROOTS;
  process.env.JUSCITE_SKILL_ROOTS = join(repo, 'packaging', 'assets-src', 'skills');
  const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
  const officePython = process.env.JUSCITE_OFFICE_PYTHON || join(repo, 'packaging', 'assets-src', 'office-runtime', 'python', 'python.exe');
  const workerPath = join(repo, 'packaging', 'assets-src', 'skills', 'legal_document_formatting', 'scripts', 'docx_worker.py');

  // ── 夹具 1：取证校对样本（mailto 显示 .com 实际 .com.ph、局部字体、隐藏修订、编号）──
  const fixtureMaker = [
    'import hashlib, sys',
    'from docx import Document',
    'from docx.oxml import OxmlElement',
    'from docx.oxml.ns import qn',
    'from docx.shared import Pt',
    'path = sys.argv[1]',
    'doc = Document()',
    'doc.add_paragraph("第一条 定义：本合同所称「货物」指全部设备。Acme Holdings, Inc. 与 Acme Holdings LLC 混用。")',
    'doc.add_paragraph("第四条 通知应发送至 privacy@acme.com。")',
    'doc.add_paragraph("第五条 通知期限。")',
    'doc.add_paragraph("第七条 跳过了第六条。")',
    'para = doc.paragraphs[1]',
    'hyper = OxmlElement("w:hyperlink")',
    'hrun = OxmlElement("w:r"); ht = OxmlElement("w:t"); ht.text = "privacy@acme.com"',
    'hrun.append(ht); hyper.append(hrun)',
    'para._p.append(hyper)',
    'rel_id = doc.part.rels.get_or_add_ext_rel(',
    '    "http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink",',
    '    "mailto:privacy@acme.com.ph")',
    'hyper.set(qn("r:id"), rel_id)',
    'p3 = doc.add_paragraph()',
    'run = p3.add_run("局部字体差异段 The defined term is dead here.")',
    'run.font.name = "Times New Roman"; run.font.size = Pt(11)',
    'ins_p = doc.add_paragraph()',
    'ins = OxmlElement("w:ins"); ins.set(qn("w:id"), "9101")',
    'ins.set(qn("w:author"), "对方律师"); ins.set(qn("w:date"), "2026-12-01")',
    'irun = OxmlElement("w:r"); it = OxmlElement("w:t"); it.text = "隐藏修订插入文字"',
    'irun.append(it); ins.append(irun); ins_p._p.append(ins)',
    'num_p = doc.add_paragraph("列项甲。")',
    'ppr = num_p._p.get_or_add_pPr()',
    'numpr = OxmlElement("w:numPr")',
    'numid = OxmlElement("w:numId"); numid.set(qn("w:val"), "3")',
    'ilvl = OxmlElement("w:ilvl"); ilvl.set(qn("w:val"), "0")',
    'numpr.append(ilvl); numpr.append(numid); ppr.append(numpr)',
    'doc.save(path)',
    'print(hashlib.sha256(open(path, "rb").read()).hexdigest())',
  ].join('\n');
  const rig = await absorbRig({ plugins: ['docs', 'workspace'] });
  try {
    const inspectDir = join(rig.root, 'inspect');
    mkdirSync(inspectDir, { recursive: true });
    const fixtureDocx = join(inspectDir, 'forensic.docx');
    writeFileSync(join(inspectDir, 'make_fixture.py'), fixtureMaker);
    const built = spawnSync(officePython, ['-I', '-B', '-X', 'utf8', join(inspectDir, 'make_fixture.py'), fixtureDocx], { encoding: 'utf8', windowsHide: true, timeout: 60000 });
    assert.equal(built.status, 0, built.stderr || built.stdout || String(built.error));
    const fixtureShaBefore = built.stdout.trim().split('\n').pop();

    // ── 断言 1（取证读面 · 真实 docx_worker.py inspect --artifact-details）：
    //    mailto 显示字与实际目标各成条、隐藏修订/局部字体/编号成条 ──
    const inspectRun = spawnSync(officePython, ['-I', '-B', '-X', 'utf8', workerPath, 'inspect', '--input', fixtureDocx, '--artifact-details'], { encoding: 'utf8', windowsHide: true, timeout: 90000 });
    assert.equal(inspectRun.status, 0, (inspectRun.stderr || inspectRun.stdout || '').slice(0, 400));
    const inspected = JSON.parse(inspectRun.stdout);
    assert.equal(inspected.status, 'ok');
    const art = inspected.artifact_details;
    const hyper = art.hyperlinks.find(row => row.target.startsWith('mailto:'));
    assert.ok(hyper, '超链接清单缺 mailto 条目: ' + JSON.stringify(art.hyperlinks));
    assert.equal(hyper.text, 'privacy@acme.com');             // 显示字 .com
    assert.equal(hyper.target, 'mailto:privacy@acme.com.ph'); // 实际目标 .com.ph
    assert.equal(hyper.target_mode, 'External');
    const insRow = art.revisions.find(row => row.kind === 'ins');
    assert.ok(insRow && insRow.author === '对方律师' && insRow.text_sample.includes('隐藏修订'), '隐藏修订成条: ' + JSON.stringify(art.revisions));
    const fontRow = art.runs.find(row => row.fonts && row.fonts.ascii === 'Times New Roman');
    assert.ok(fontRow && fontRow.size_half_points_raw === '22', '局部字体 run 成条（raw 属性）');
    assert.equal(art.style_resolution, 'raw');                // 复杂样式继承未解析处标 raw 不伪 computed
    assert.ok(art.numbering.some(row => row.num_id_raw === '3'), '编号位置成条');
    console.log('P04-W12 断言1 取证读面：mailto 显示/实际目标、隐藏修订、局部字体 raw、编号 全部命中');

    // ── 断言 2：inspect 只读不改字节（前后 sha256 相同）+ 缺省关闭原调用兼容 ──
    const shaAfterInspect = sha256(readFileSync(fixtureDocx));
    assert.equal(shaAfterInspect, fixtureShaBefore, 'inspect 改了输入字节');
    const plainRun = spawnSync(officePython, ['-I', '-B', '-X', 'utf8', workerPath, 'inspect', '--input', fixtureDocx], { encoding: 'utf8', windowsHide: true, timeout: 60000 });
    assert.equal(plainRun.status, 0, plainRun.stderr || '');
    const plain = JSON.parse(plainRun.stdout);
    assert.equal(plain.status, 'ok');
    assert.equal(plain.artifact_details, undefined, '缺省（不带开关）不得输出 artifact_details——原调用行为必须不变');
    assert.ok(plain.summary && plain.summary.paragraphs > 0, '缺省调用原 summary 面仍在');
    console.log('P04-W12 断言2 字节不变 + 缺省兼容 通过');

    // ── 断言 3（必补场景）：inspect 对非 DOCX 具名拒绝 ──
    writeFileSync(join(inspectDir, 'notdocx.txt'), 'hello');
    const reject = spawnSync(officePython, ['-I', '-B', '-X', 'utf8', workerPath, 'inspect', '--input', join(inspectDir, 'notdocx.txt'), '--artifact-details'], { encoding: 'utf8', windowsHide: true, timeout: 60000 });
    const rejectPayload = JSON.parse(reject.stdout);
    assert.equal(rejectPayload.status, 'unsupported');
    assert.ok(rejectPayload.reason.includes('only .docx'), '非 DOCX 具名拒绝: ' + rejectPayload.reason);
    console.log('P04-W12 断言3 非 DOCX 具名拒绝 通过');

    // ── 断言 4（真实工具链）：document_skill_execute 透传 --artifact-details ──
    const skillRun = await rig.tool('document_skill_execute', { kind: 'docx', operation: 'inspect', args: ['--input', fixtureDocx, '--artifact-details'] }, 'juscite.bridge.juscite-docs');
    const skillOutput = skillRun.output ?? skillRun;
    assert.equal(skillOutput.status, 'ok', JSON.stringify(skillOutput).slice(0, 400));
    assert.ok(skillOutput.artifact_details && skillOutput.artifact_details.hyperlinks.some(row => row.target === 'mailto:privacy@acme.com.ph'),
      '工具链透传 artifact-details 失败: ' + JSON.stringify(skillOutput).slice(0, 300));
    const plainTool = await rig.tool('document_skill_execute', { kind: 'docx', operation: 'inspect', args: ['--input', fixtureDocx] }, 'juscite.bridge.juscite-docs');
    assert.equal((plainTool.output ?? plainTool).artifact_details, undefined, '工具缺省不透传开关');
    console.log('P04-W12 断言4 document_skill_execute 透传与缺省兼容 通过');

    // ── 断言 5（表格定位 · row/cell→段落映射）：嵌套表不把内表内容归错外行 ──
    const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
    const tableXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="' + W + '"><w:body>' +
      '<w:p><w:r><w:t>表前段落</w:t></w:r></w:p>' +
      '<w:tbl><w:tr>' +
      '<w:tc><w:p><w:r><w:t>买方应于</w:t></w:r></w:p></w:tc>' +
      '<w:tc><w:p><w:r><w:t>验收合格后</w:t></w:r></w:p><w:p><w:r><w:t>十日内支付全部货款</w:t></w:r></w:p></w:tc>' +
      '</w:tr><w:tr>' +
      '<w:tc><w:p><w:r><w:t>卖方保证</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>内表段不应归外行</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:tc>' +
      '<w:tc><w:p><w:r><w:t>货物符合国家标准</w:t></w:r></w:p></w:tc>' +
      '</w:tr></w:tbl>' +
      '<w:p><w:r><w:t>表后段落</w:t></w:r></w:p></w:body></w:document>';
    const zipTable = new JSZip();
    zipTable.file('[Content_Types].xml', '<?xml version="1.0"?><Types/>');
    zipTable.file('word/document.xml', tableXml);
    const tableBytes = Buffer.from(await zipTable.generateAsync({ type: 'nodebuffer', compression: 'STORE' }));
    const tableLines = await trackedMjs.readDocxParagraphTexts(tableBytes);
    assert.deepEqual(tableLines, ['表前段落', '买方应于', '验收合格后', '十日内支付全部货款', '卖方保证', '内表段不应归外行', '货物符合国家标准', '表后段落']);
    const tableMap = await trackedMjs.readDocxTableMap(tableBytes);
    assert.deepEqual(tableMap, [
      { rowIndex: 0, cellIndex: 0, paragraphIndexes: [1] },
      { rowIndex: 0, cellIndex: 1, paragraphIndexes: [2, 3] },
      { rowIndex: 1, cellIndex: 0, nested: true },
      { rowIndex: 1, cellIndex: 1, paragraphIndexes: [6] },
    ]);
    console.log('P04-W12 断言5 表映射：嵌套格标 nested、内表内容不入外行映射 通过');

    // ── 断言 6（表格交错 DP）：唯一行 found 区间正确；重复两行 ambiguous；13 格 limit；无匹配 not_found ──
    const cell = (text, idx) => ({ paragraphs: [{ text, paragraphIndex: idx }] });
    const rowsTree = {
      rows: [
        { cells: [cell('买方应于', 1), cell('验收合格后', 2), cell('十日内支付全部货款', 3)] },
        { cells: [cell('卖方保证', 4), cell('货物符合', 5), cell('国家标准并承担运费', 6)] },
      ],
    };
    const uniqueHit = locator.locateTableQuote(rowsTree, '买方应于验收合格后十日内支付全部货款');
    assert.equal(uniqueHit.status, 'found');
    assert.equal(uniqueHit.row.first, 1);
    assert.equal(uniqueHit.row.last, 3);
    assert.equal(locator.uniqueRowIndex(rowsTree, '买方应于验收合格后十日内支付全部货款'), 0);
    const dupTree = { rows: [rowsTree.rows[0], { cells: [cell('买方应于', 10), cell('验收合格后', 11), cell('十日内支付全部货款', 12)] }] };
    assert.equal(locator.locateTableQuote(dupTree, '买方应于验收合格后十日内支付全部货款').status, 'ambiguous');
    const wide = { rows: [{ cells: Array.from({ length: 13 }, (_, i) => cell('第' + i + '格', 30 + i)) }] };
    assert.equal(locator.locateTableQuote(wide, Array.from({ length: 13 }, (_, i) => '第' + i + '格').join('')).status, 'limit');
    assert.equal(locator.locateTableQuote(rowsTree, '仲裁应提交贸仲并适用中国法律裁决').status, 'not_found');
    console.log('P04-W12 断言6 表格 DP：found 区间/ambiguous/limit/not_found 通过');

    // ── 夹具 2：workspace 合成案件（27 处命中文本 + İ 词）→ case_document_find ──
    const caseFolder = join(rig.root, 'case-ws');
    mkdirSync(caseFolder, { recursive: true });
    const caseDbPath = join(rig.root, 'cases-p04w12.db');
    process.env.JUSCITE_CASES_DB = caseDbPath;
    const { DatabaseSync } = await import('node:sqlite');
    const caseDb = new DatabaseSync(caseDbPath);
    caseDb.exec('CREATE TABLE cases(id TEXT PRIMARY KEY, title TEXT, workspace_path TEXT)');
    const caseId = 'case-p04w12';
    caseDb.prepare('INSERT INTO cases VALUES(?,?,?)').run(caseId, 'P04-W12 合成检索案', caseFolder);
    caseDb.close();
    const searchBody27 = Array.from({ length: 27 }, (_, i) => `第${i + 1}处 借款本金应当返还。`).join('\r\n');
    const txtPath = join(caseFolder, '合同正文.txt');
    writeFileSync(txtPath, 'SİGORTA 条款。付款期限\r\n三十日。付款期限  三十日。' + searchBody27 + '结尾。', 'utf8');
    const txtShaBefore = sha256(readFileSync(txtPath));

    // ── 断言 7（检索）：27 真实命中 → returned=20 / total_matches=27 / truncated=true ──
    const findRes = await rig.request('/documents/find-in-document', { case_id: caseId, doc_id: '合同正文.txt', query: '借款本金', max_results: 20, context_chars: 80 }, 'workspace');
    assert.equal(findRes.status, 200, JSON.stringify(findRes.body).slice(0, 300));
    assert.equal(findRes.body.total_matches, 27);
    assert.equal(findRes.body.returned, 20);
    assert.equal(findRes.body.truncated, true);
    assert.equal(findRes.body.docId, '合同正文.txt');
    assert.ok(findRes.body.revision && String(findRes.body.revision).length > 0, 'revision（内容 hash）在册');
    console.log('P04-W12 断言7 检索计数：returned=20/total=27/truncated=true 通过');

    // ── 断言 8（检索）：摘录逐字来自原文且 start/end（UTF16）可回切；İ 与 CRLF/多空白规范化命中 ──
    const fullText = readFileSync(txtPath, 'utf8');
    for (const hit of findRes.body.hits.slice(0, 5)) {
      assert.equal(fullText.slice(hit.start, hit.end), hit.excerpt, '摘录不可回切');
      assert.ok(hit.excerpt.includes('借款本金'));
    }
    const turk = await rig.request('/documents/find-in-document', { case_id: caseId, doc_id: '合同正文.txt', query: 'SİGORTA' }, 'workspace');
    assert.equal(turk.body.total_matches, 1);
    assert.equal(fullText.slice(turk.body.hits[0].start, turk.body.hits[0].end), 'SİGORTA', 'İ 命中偏移精确（技术储备原型 map 错位会右移）');
    const crlf = await rig.request('/documents/find-in-document', { case_id: caseId, doc_id: '合同正文.txt', query: '付款期限 三十日' }, 'workspace');
    assert.ok(crlf.body.total_matches >= 2, 'CRLF/多空白规范化命中: ' + crlf.body.total_matches);
    const fileShaAfterFind = sha256(readFileSync(txtPath));
    assert.equal(fileShaAfterFind, txtShaBefore, '检索定位候选改了原文（禁止自动改字）');
    console.log('P04-W12 断言8 摘录回切/İ/CRLF/只读不改字 通过');

    // ── 断言 9（必补场景）：零命中只在成功全文读取后成立——坏 doc_id/坏 case 具名拒绝，不冒 0 ──
    const missDoc = await rig.request('/documents/find-in-document', { case_id: caseId, doc_id: '不存在的文件.txt', query: '借款本金' }, 'workspace');
    assert.equal(missDoc.status, 404, '缺文件应 404: ' + JSON.stringify(missDoc.body));
    const badCase = await rig.request('/documents/find-in-document', { case_id: 'case-nothing', doc_id: 'x.txt', query: '借款本金' }, 'workspace');
    assert.equal(badCase.status, 404, '不存在案件应 404: ' + JSON.stringify(badCase.body));
    const zeroHit = await rig.request('/documents/find-in-document', { case_id: caseId, doc_id: '合同正文.txt', query: '绝不存在的词组' }, 'workspace');
    assert.equal(zeroHit.status, 200);
    assert.equal(zeroHit.body.total_matches, 0, '零命中只在成功全文读取后成立（此处读取成功才允许 0）');
    const badParams = await rig.request('/documents/find-in-document', { case_id: caseId, doc_id: '合同正文.txt', query: '借款本金', max_results: 0 }, 'workspace');
    assert.equal(badParams.status, 400, '非正整数上限应具名拒绝');
    console.log('P04-W12 断言9 失败/零命中/参数闸 通过');

    // ── 断言 10（质量审查）：金额矛盾/同名异定义归内部一致，缺签署方归完整，计数与大缺口判定 ──
    const stages = rd.qualityStages([
      { stage: 'internal', severity: 'critical', location: '第3条', issue: '合同金额前后矛盾（壹佰万 vs 拾万）', gaps: ['amount_open'] },
      { stage: 'internal', severity: 'major', location: '第1条', issue: '「货物」同名异定义' },
      { stage: 'completeness', severity: 'major', location: '签署栏', issue: '缺签署方', gaps: ['missing_signatory'] },
      { stage: 'external-law', severity: 'minor', location: '第8条', issue: '引用已废止条文', confidence: 'low', gaps: ['stale_law_unverified'] },
      { stage: 'language', severity: 'minor', location: '第2条', issue: '轻微错字' },
    ]);
    assert.equal(stages.stages.length, 8);
    const internalStage = stages.stages.find(s => s.key === 'internal');
    assert.equal(internalStage.findings.length, 2, '金额矛盾与同名异定义都归内部一致');
    const completenessStage = stages.stages.find(s => s.key === 'completeness');
    assert.equal(completenessStage.findings.length, 1, '缺签署方归完整');
    const verdict = rd.qualityVerdict(stages, 1);
    assert.deepEqual(verdict.counts, { critical: 1, major: 2, minor: 2 });
    assert.equal(verdict.verdict, 'not-ready', '大缺口（金额/签署方/旧法）不得 ready');
    assert.equal(verdict.sourceRevision, 1, '结论附 sourceRevision 供客户端过期标记');
    const textOnlyVerdict = rd.qualityVerdict(rd.qualityStages([{ stage: 'language', severity: 'minor', issue: '轻微错字' }], { textOnly: true }), 1);
    assert.equal(textOnlyVerdict.verdict, 'conditional', '仅 text 输入不称全质量通过');
    assert.ok(textOnlyVerdict.limitations.join().includes('元数据'), '仅 text 输入明确列出未检布局/修订/元数据');
    const cleanVerdict = rd.qualityVerdict(rd.qualityStages([]), 1);
    assert.equal(cleanVerdict.verdict, 'ready');
    // 升版后旧报告过期标记：verdict.sourceRevision(1) ≠ 当前 revision(2) → 客户端黄条口径
    assert.notEqual(rd.qualityVerdict(stages, 1).sourceRevision, 2);
    console.log('P04-W12 断言10 八阶段分组/计数/大缺口 not-ready/textOnly conditional/升版过期口径 通过');

    // ── 断言 11（/review-reports）：kind 枚举与 revision 校验、独立附件存档、重开回被评版本 ──
    const createdDoc = (await rig.request('/documents/create', { title: 'P04-W12 合成诉状', content: '事实与理由：借款本金一笔，另有空白段与弱论证段。' }, 'docs')).body;
    const sourceDocId = createdDoc.document.id;
    const sourceRevision = createdDoc.document.revision;
    assert.ok(sourceDocId && sourceRevision >= 1, '源文书建好: ' + JSON.stringify(createdDoc).slice(0, 200));
    const badKind = await rig.request('/review-reports', { documentId: sourceDocId, revision: sourceRevision, kind: 'other', markdown: 'x' }, 'docs');
    assert.equal(badKind.status, 400, 'kind 枚举校验');
    const staleSave = await rig.request('/review-reports', { documentId: sourceDocId, revision: sourceRevision + 3, kind: 'cold-read', markdown: 'x' }, 'docs');
    assert.equal(staleSave.status, 409, 'revision 不在位应 409');
    const coldReadSave = await rig.request('/review-reports', {
      documentId: sourceDocId, revision: sourceRevision, kind: 'cold-read',
      markdown: '# 法官冷读\n\n1. WHAT I THINK THIS CASE IS ABOUT 借款返还之诉。\n5. 事实空跳（第2段）与已有弱论证（第3段）分开列出。',
    }, 'docs');
    assert.equal(coldReadSave.status, 200, JSON.stringify(coldReadSave.body).slice(0, 300));
    assert.equal(coldReadSave.body.ok, true);
    assert.equal(coldReadSave.body.kind, 'cold-read');
    assert.ok(coldReadSave.body.documentId && coldReadSave.body.documentId !== sourceDocId, '报告是独立附件文档');
    const attackSave = await rig.request('/review-reports', {
      documentId: sourceDocId, revision: sourceRevision, kind: 'opposing-attack',
      markdown: '# 对方律师攻击\n\n内部单边工作稿。程序条文 [VERIFY]；缺失不利事实：待查。',
    }, 'docs');
    assert.equal(attackSave.status, 200);
    // 被评文书字节/版本不变
    const afterSaves = (await rig.request('/documents/get?id=' + encodeURIComponent(sourceDocId), undefined, 'docs')).body;
    assert.equal(afterSaves.document.revision, sourceRevision, '报告存档不得推进源文书版本');
    // 列表与重开（回被评版本）
    const list = (await rig.request('/review-reports?documentId=' + encodeURIComponent(sourceDocId), undefined, 'docs')).body;
    assert.equal(list.items.length, 2);
    assert.ok(list.items.every(item => item.sourceRevision === sourceRevision), '重开报告可回被评版本（sourceRevision 在册）');
    const reopen = (await rig.request('/documents/get?id=' + encodeURIComponent(list.items[0].id), undefined, 'docs')).body;
    assert.ok(String(reopen.document.content).includes('# 法官冷读') || String(reopen.document.content).includes('# 对方律师攻击'), '重开报告内容在');
    console.log('P04-W12 断言11 /review-reports 存档/校验/列表/重开/源版本不变 通过');

    // ── 断言 12（boot 链·装载/禁用/重启用）：case_document_find 注册在册，reopen 后仍在 ──
    assert.ok(rig.names.includes('case_document_find'), 'case_document_find 未注册: ' + rig.names.filter(n => n.includes('document')).join(','));
    const docToolsBefore = rig.host.moduleHost().toolsOf('juscite.bridge.juscite-docs').map(t => t.name);
    assert.ok(docToolsBefore.includes('document_skill_execute'));
    await rig.reopen(); // disposeAllAsync + mount = 禁用/重新启用
    assert.ok(rig.names.includes('case_document_find'), '重启用后 case_document_find 丢失');
    const findAfterReopen = await rig.request('/documents/find-in-document', { case_id: caseId, doc_id: '合同正文.txt', query: '借款本金', max_results: 3 }, 'workspace');
    assert.equal(findAfterReopen.status, 200);
    assert.equal(findAfterReopen.body.total_matches, 27);
    console.log('P04-W12 断言12 装载/禁用/重启用后工具与路由在册 通过');

    // ── 断言 13（boot 链·客户端 factory）：docs client/index.js 现真实 loader 装载，
    //     factory id 对、DocsPage 渲染出 校对/质量审查/对抗评估 三按钮 ──
    const { runInNewContext } = await import('node:vm');
    const renderToString = require2('react-dom/server').renderToString; // react-dom 解析锚在 shell-source（P06 同法）
    const React2 = require2('react');
    const clientPath = join(repo, 'plugins', 'dsh-engine', 'docs', 'client', 'index.js');
    assert.ok(existsSync(clientPath), 'docs client/index.js 构建产物缺失（先构建）');
    const clientContent = readFileSync(clientPath, 'utf8');
    assert.ok(clientContent.includes('data-p04w12-proofread') && clientContent.includes('data-p04w12-quality') && clientContent.includes('data-p04w12-adversarial') && clientContent.includes('data-p04w12-locate'), '构建产物缺 P04-W12 面板标记');
    const slots = new Map();
    let factoryId = '';
    // 沙箱 DOM stub：factory.apply 注册期触到的宿主面（不渲染编辑器、不触真实 DOM）
    const sandboxElement = () => ({ style: {}, dataset: {}, children: [], appendChild() {}, removeChild() {}, setAttribute() {}, addEventListener() {}, removeEventListener() {}, click() {} });
    const sandboxDocument = { baseURI: 'http://127.0.0.1/', createElement: sandboxElement, addEventListener() {}, removeEventListener() {}, body: sandboxElement(), head: { ...sandboxElement(), append() {}, appendChild() {} }, documentElement: { ...sandboxElement(), append() {}, appendChild() {} } };
    class SandboxURL extends URL { static createObjectURL() { return 'blob:p04w12-probe'; } static revokeObjectURL() {} }
    runInNewContext(clientContent, {
      window: { __ModuleLoader__: { load({ id, factory }) { factoryId = id; factory(require2).apply({ effect: fn => fn(), slots: { register: (descriptor, render) => slots.set(descriptor.key, render) } }); } }, document: sandboxDocument, addEventListener() {}, location: { href: 'http://127.0.0.1/' } },
      document: sandboxDocument, navigator: { userAgent: 'p04w12-probe' }, location: { href: 'http://127.0.0.1/' },
      URL: SandboxURL, Blob, setTimeout, clearTimeout, crypto: globalThis.crypto, performance: globalThis.performance,
      global: globalThis, self: globalThis,
    });
    assert.equal(factoryId, '@juscite/dsh-docs/client');
    assert.ok(slots.size > 0, 'docs factory 未注册任何 slot');
    const docsSlotKey = [...slots.keys()].find(key => key.includes('docs'));
    assert.ok(docsSlotKey, 'docs slot 缺失: ' + [...slots.keys()].join(','));
    const rendered = renderToString(React2.createElement(slots.get(docsSlotKey), {}));
    assert.ok(rendered.includes('校对') && rendered.includes('质量审查') && rendered.includes('对抗评估'), 'DocsPage 工具栏缺三个按钮');
    console.log('P04-W12 断言13 客户端 factory 装载/三按钮渲染 通过（界面交互与真实模型回合 not_run，登记集成验收待办）');
  } finally {
    await rig.close();
    delete process.env.JUSCITE_CASES_DB;
    if (previousSkillRoots === undefined) delete process.env.JUSCITE_SKILL_ROOTS;
    else process.env.JUSCITE_SKILL_ROOTS = previousSkillRoots;
    try { rmSync(tmpRoot, { recursive: true, force: true }); } catch { /* 收工清理失败不掩盖测试结论 */ }
  }
})

section('P04-W06', '法穿事实/争点/法律分析工作单元、复核-发布链、请求权过滤闸与受控推理快照复核台', async () => {
  const {absorbRig}=await import('./absorb-rig.mjs')
  const {default:assert}=await import('node:assert/strict')
  const {join,dirname}=await import('node:path')
  const {writeFileSync,existsSync,readFileSync,readdirSync}=await import('node:fs')
  const {spawnSync}=await import('node:child_process')
  const {DatabaseSync}=await import('node:sqlite')
  const {setTimeout:sleep}=await import('node:timers/promises')
  const {pathToFileURL}=await import('node:url')
  let threadCount=0,interrupted=0,live=null,pendingText='',docsMode='ok'
  let script=[]
  const submissions=[],requests=new Set(),docsRequests=[]
  const completeTurn=text=>({status:'completed',structuredOutput:{requested:'strict',transport:'native_schema',validationOwner:'caller'},items:[{kind:'assistant_text',text}]})
  const extra=async(req,res,url)=>{
    const reply=(data,status=200)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(data));return true}
    if(url.pathname==='/v1/dsh/plugin-api/api/juscite-docs/review/revisions'){
      let bodyText=''
      for await(const chunk of req)bodyText+=chunk
      const body=JSON.parse(bodyText)
      docsRequests.push(body)
      if(docsMode==='fail')return reply({ok:false,message:'synthetic docs failure',code:'synthetic_docs_failure'},500)
      return reply({ok:true,path:'synthetic/'+body.filename,filename:body.filename,bytes:64,base64:'UEsDBAo='})
    }
    if(!url.pathname.startsWith('/v1/threads'))return false
    if(url.pathname==='/v1/threads')return reply({id:'w06-thread-'+(++threadCount)})
    if(url.pathname.endsWith('/interrupt')){interrupted++;live={status:'aborted'};return reply({ok:true})}
    if(req.method==='GET')return reply(live)
    let text=''
    for await(const chunk of req)text+=chunk
    const body=JSON.parse(text)
    const key=url.pathname+':'+body.clientRequestId
    if(requests.has(key))return reply({code:'turn_request_conflict'},409)
    requests.add(key)
    submissions.push(body)
    const next=script.shift()
    if(next===undefined)return reply({message:'unexpected synthetic model call: '+body.displayText},500)
    if(next&&next.wait){pendingText=next.text;live={status:'running'}}
    else live=completeTurn(typeof next==='string'?next:JSON.stringify(next))
    return reply({turnId:'w06-turn-'+submissions.length})
  }
  const rig=await absorbRig({plugins:['cases'],domain:'cases',extra})
  try{
    const {api,request}=rig
    const create=async title=>(await api('/workbench/save',{title,party:'合成委托人',our_role:'原告代理人',case_type:'civil_first',case_status:'draft',opened_on:'2026-12-01',closed_on:'',amount_cents:0,agency_fee_cents:''})).case
    const caseObj=await create('P04W06合成案')
    const caseId=caseObj.id
    const other=await create('P04W06隔离案')
    const expectError=async(path,body,status,code)=>{
      const r=await request(path,body)
      assert.equal(r.status,status,JSON.stringify(r.body))
      assert.equal(r.body.code,code,JSON.stringify(r.body))
      return r.body
    }
    const mkMaterial=async(name,text)=>{
      const path=join(rig.root,name)
      writeFileSync(path,'原件'+name)
      const {id}=await api('/evidence',{caseId,name,fromPath:path})
      await api('/evidence/text',{evidenceId:id,text})
      return id
    }
    const longProse='合成长材料段。'.repeat(2200)  // >14000 chars triggers batching
    const matLong=await mkMaterial('长材料.txt',longProse+'\n2026年3月1日双方签订合成设备买卖合同。\n')
    const matB=await mkMaterial('第二份.txt','第二份合成材料：合成公司主张已交付全部设备；合成相对方主张未收到任何设备。\n')
    const matPending=await mkMaterial('待补材料.txt','另需补充合成付款凭证。\n')

    // ── 1. 事实提取：两批、预算显示、重复合并、矛盾保留、pending-only ──
    const factBatch1={
      case_summary:'合成事实摘要一',parties:{claimant:'合成公司',employer:'',other_parties:['合成相对方']},
      key_facts:[
        {category:'fact',content:'2026年3月1日双方签订合成设备买卖合同',confidence:'高',source:'合成材料',materialId:matLong,quote:'2026年3月1日双方签订合成设备买卖合同'},
        {category:'fact',content:'合成公司主张已交付全部设备',confidence:'中',source:'合成材料',materialId:matB,quote:'合成公司主张已交付全部设备'},
        {category:'fact',content:'2026年4月10日合成公司开具合成发票',confidence:'中',source:'合成材料',materialId:matLong},
        {category:'fact',content:'合成相对方于2026年4月20日提出质量异议',confidence:'中',source:'合成材料'},
        {category:'legal_eval',content:'该未付款行为构成法律上的违约评价',confidence:'低',source:'合成材料'},
        {category:'unverified',content:'合成证人陈述尚未核验',confidence:'低',source:'合成材料'},
      ],
      timeline:[{date:'2026-03-01',event:'签订合成合同'}],pending_facts:[],fact_confidence:'中',
    }
    const factBatch2={
      case_summary:'合成事实摘要二',parties:{claimant:'合成公司',employer:'',other_parties:['合成相对方']},
      key_facts:[
        {category:'fact',content:'合成公司主张已交付全部设备但合成相对方主张未收到任何设备',confidence:'中',source:'合成材料',materialId:matB},
        {category:'fact',content:'2026年5月5日合成公司催告付款',confidence:'中',source:'合成材料'},
        {category:'fact',content:'合同约定合成设备总价为合成金额壹佰万元',confidence:'中',source:'合成材料'},
        {category:'fact',content:'合成相对方仅支付合成预付款二十万元',confidence:'中',source:'合成材料'},
        {category:'fact',content:'2026年5月20日合成相对方复函称设备存在瑕疵',confidence:'中',source:'合成材料'},
        {category:'fact',content:'合成合同约定交货期限为2026年4月1日前',confidence:'中',source:'合成材料'},
        {category:'fact',content:'合成公司已按约完成设备安装调试',confidence:'中',source:'合成材料'},
        {category:'fact',content:'2026年3月1日双方签订合成设备买卖合同',confidence:'高',source:'合成材料',materialId:matLong,quote:'2026年3月1日双方签订合成设备买卖合同'},
      ],
      timeline:[],pending_facts:[],fact_confidence:'中',
    }
    const factPrepared=await api('/analysis/prepare',{caseId,kind:'fact_extraction',materialIds:[matLong,matB]})
    assert.equal(factPrepared.batchCount,2,'大材料触发两批')
    assert.equal(factPrepared.runs.length,2)
    assert.deepEqual(factPrepared.runs.map(r=>r.refs.batch),[1,2],'批次号入 input_refs_json.batch')
    assert.equal(factPrepared.coverage.totalChars,longProse.length+'\n2026年3月1日双方签订合成设备买卖合同。\n'.length+'第二份合成材料：合成公司主张已交付全部设备；合成相对方主张未收到任何设备。\n'.length)
    script=[factBatch1,factBatch2]
    const factRun1=await api('/analysis/run',{caseId,runId:factPrepared.runs[0].id,expectedRevision:factPrepared.runs[0].revision,outboundApproved:true})
    assert.equal(factRun1.run.status,'completed')
    const factRun2=await api('/analysis/run',{caseId,runId:factPrepared.runs[1].id,expectedRevision:factPrepared.runs[1].revision,outboundApproved:true})
    assert.equal(factRun2.run.status,'completed')
    assert.match(submissions.at(-2).prompt,/第 1\/2 批/)
    assert.match(submissions.at(-1).prompt,/第 2\/2 批/)
    const merged=await api('/analysis/facts/merged?caseId='+encodeURIComponent(caseId))
    assert.equal(merged.groups.length,1)
    const mainGroup=merged.groups[0]
    assert.equal(mainGroup.candidates.length,13,'13 条事实跨批不漏不重')
    assert.equal(mainGroup.duplicateMerged,1,'精确重复合并 1 条')
    assert.equal(mainGroup.completedBatches,2)
    assert.equal(mainGroup.remainingBatches,0)
    assert.equal(mainGroup.coverage.totalChars,factPrepared.coverage.totalChars)
    const texts=mainGroup.candidates.map(c=>c.text)
    assert.equal(new Set(texts).size,13)
    assert.ok(texts.includes('合成公司主张已交付全部设备')&&texts.includes('合成公司主张已交付全部设备但合成相对方主张未收到任何设备'),'矛盾/子串两条独立保留')
    const cats=new Set(mainGroup.candidates.map(c=>c.category))
    assert.deepEqual([...cats].sort(),['fact','legal_eval','unverified'],'事实/法律评价/未核分列')
    script=[{case_summary:'',parties:{claimant:'',employer:'',other_parties:[]},key_facts:[],timeline:[],pending_facts:['待补：合成付款凭证编号'],fact_confidence:'低'}]
    const pendingPrepared=await api('/analysis/prepare',{caseId,kind:'fact_extraction',materialIds:[matPending]})
    assert.equal(pendingPrepared.runs.length,1)
    const pendingRun=await api('/analysis/run',{caseId,runId:pendingPrepared.runs[0].id,expectedRevision:pendingPrepared.runs[0].revision,outboundApproved:true})
    assert.equal(pendingRun.run.status,'completed')
    const pendingItem=await api('/analysis/item?caseId='+encodeURIComponent(caseId)+'&runId='+encodeURIComponent(pendingRun.run.id))
    assert.equal(pendingItem.payload.note,'只有待补事项')
    assert.equal(pendingItem.payload.pendingOnly,true)
    assert.ok(pendingItem.payload.candidates.every(c=>c.pendingOnly===true))
    const merged2=await api('/analysis/facts/merged?caseId='+encodeURIComponent(caseId))
    assert.ok(merged2.groups.some(g=>g.pendingOnly&&g.note==='只有待补事项'))
    console.log('fact extraction batches/merge/contradiction/pending-only PASS')

    // ── 2. 事实复核-发布链：编辑、CAS 409、basis_stale、同 operationId 重试一个快照 ──
    const factPick=mainGroup.candidates.find(c=>c.text==='2026年3月1日双方签订合成设备买卖合同')
    const factSourceRunId=factPick.sourceCandidateKeys[0].runId
    const factSourceKey=factPick.sourceCandidateKeys[0].factKey
    const factRunRow=(await api('/analysis/runs?caseId='+encodeURIComponent(caseId))).items.find(r=>r.id===factSourceRunId)
    assert.ok(factRunRow)
    const factItemBefore=await api('/analysis/item?caseId='+encodeURIComponent(caseId)+'&runId='+encodeURIComponent(factSourceRunId))
    const factReview=await api('/analysis/facts/review',{caseId,runId:factSourceRunId,factKey:factSourceKey,patch:{text:'2026年3月1日双方签订合成设备买卖合同（律师补录）'},expectedRevision:factItemBefore.run.revision})
    assert.equal(factReview.candidate.human.text,'2026年3月1日双方签订合成设备买卖合同（律师补录）')
    assert.equal(factReview.candidate.revision,2)
    assert.equal(factReview.run.revision,factItemBefore.run.revision+1)
    await expectError('/analysis/facts/review',{caseId,runId:factSourceRunId,factKey:factSourceKey,patch:{text:'旧窗口'},expectedRevision:factItemBefore.run.revision},409,'analysis_revision_conflict')
    const factItemAfterReview=await api('/analysis/item?caseId='+encodeURIComponent(caseId)+'&runId='+encodeURIComponent(factSourceRunId))
    assert.equal(factItemAfterReview.payload.adoption,undefined,'普通保存不冒正式采纳')
    const publishRev=factItemAfterReview.run.revision
    const published=await api('/analysis/facts/publish',{caseId,runId:factSourceRunId,keys:[factSourceKey],expectedRevision:publishRev,operationId:'op-fact-1'})
    assert.equal(published.adoption.snapshotKey,factSourceRunId+':'+(publishRev+1))
    assert.ok(published.adoption.adoptedAt>0)
    const replay=await api('/analysis/facts/publish',{caseId,runId:factSourceRunId,keys:[factSourceKey],expectedRevision:publishRev,operationId:'op-fact-1'})
    assert.equal(replay.replayed,true)
    assert.equal(replay.adoption.snapshotKey,published.adoption.snapshotKey,'同操作 ID 重试取同快照')
    assert.equal(replay.run.revision,published.run.revision,'重试不再推进版本')
    await api('/evidence/text',{evidenceId:matLong,text:longProse+'\n2026年3月1日双方签订合成设备买卖合同（材料已改版）。\n'})
    const stalePick=mainGroup.candidates.find(c=>c.text==='2026年4月10日合成公司开具合成发票')
    const stalePub=await request('/analysis/facts/publish',{caseId,runId:factSourceRunId,keys:[stalePick.sourceCandidateKeys[0].factKey],expectedRevision:replay.run.revision})
    assert.equal(stalePub.status,409,JSON.stringify(stalePub.body))
    assert.equal(stalePub.body.code,'basis_stale')
    assert.ok(Array.isArray(stalePub.body.stale)&&stalePub.body.stale.length>0,'basis_stale 列明过期项')
    assert.ok(stalePub.body.stale.every(x=>x.materialId===matLong&&x.sourceRevision))
    console.log('facts review CAS/publish/replay/basis_stale PASS')

    // ── 3. 争点识别：混合 FID、7 条全保、人工编辑后二次 normalize 不覆盖 ──
    const facts007=[1,2,3,4,5,6,7].map(n=>({fid:`f00${n}`,text:`合成已确认事实${n}：合成主体行为与结果。`,revision:`rev-f00${n}`,factVersion:1}))
    const factRefs=Object.fromEntries(facts007.map(f=>[f.fid,{fact_id:f.fid,fact_version:f.factVersion,fact_revision:f.revision}]))
    const issueResponse={issues:[
      {title:'合同是否有效成立？',elements:['主体要件','意思表示'],burdenOfProof:['主张方证明'],fids:['f001','f002'],sourceQuotes:['合成已确认事实1'],issueType:'合同成立与效力',importance:'高',description:'待裁判问题一'},
      {title:'付款义务是否已经届期？',elements:['要件一'],burdenOfProof:['主张方证明'],fids:['f003'],sourceQuotes:['合成已确认事实3'],issueType:'履行与违约',importance:'高'},
      {title:'合成设备质量瑕疵责任如何承担',elements:['要件一'],burdenOfProof:['主张方证明'],fids:['f004'],sourceQuotes:['事实4'],issueType:'履行与违约',importance:'中'},
      {title:'解除通知是否有效到达？',elements:['要件一'],burdenOfProof:['解除方证明'],fids:['f005'],sourceQuotes:['事实5'],issueType:'解除与终止',importance:'中'},
      {title:'违约金约定是否过高？',elements:['要件一'],burdenOfProof:['抗辩方证明'],fids:['f006'],sourceQuotes:['事实6'],issueType:'一般法律争点',importance:'低'},
      {title:'损失范围是否具有因果关系？',elements:Array.from({length:10},(_,i)=>'要件'+(i+1)),burdenOfProof:['主张方证明'],fids:['f007'],sourceQuotes:['事实7'],issueType:'一般法律争点',importance:'中'},
      {title:'虚构事实是否影响责任？',elements:['要件一','要件二'],burdenOfProof:['主张方证明'],fids:['f001','f999'],sourceQuotes:['虚构来源'],issueType:'一般法律争点',importance:'高'},
    ]}
    script=[issueResponse]
    const issuePrep=await api('/analysis/prepare',{caseId,kind:'issue_identification',facts:facts007,factBasisRevision:'facts-snap-1',caseType:'建设工程合同'})
    const issueRun=await api('/analysis/run',{caseId,runId:issuePrep.run.id,expectedRevision:issuePrep.run.revision,outboundApproved:true})
    assert.equal(issueRun.run.status,'completed')
    const issueItem=await api('/analysis/item?caseId='+encodeURIComponent(caseId)+'&runId='+encodeURIComponent(issuePrep.run.id))
    const issueList=issueItem.payload.issues
    assert.equal(issueList.length,7,'7 个独特争点全部保留')
    const mixed=issueList.find(c=>c.fids.includes('f999'))
    assert.equal(mixed.needsReview,true,'未知 FID 整项 needs_review')
    assert.ok(mixed.reviewReasons.includes('unknown_fid:f999'),'未知项具名显示')
    assert.ok(mixed.fids.includes('f999'),'不静默删未知 FID')
    assert.ok(issueList.find(c=>c.elements.length===10),'关联超过 8 保完整')
    const statementIssue=issueList.find(c=>c.title==='合成设备质量瑕疵责任如何承担')
    assert.equal(statementIssue.title,'合成设备质量瑕疵责任如何承担','不强行加是否改写标题')
    assert.ok(statementIssue.qualityHints.includes('title_not_question_form'))
    const edit1=await api('/analysis/issues/review',{caseId,runId:issuePrep.run.id,issueKey:issueList[0].key,patch:{title:'人工修订标题一？',elements:['人工要件甲']},expectedRevision:issueItem.run.revision})
    assert.equal(edit1.candidate.human.title,'人工修订标题一？')
    const edit2=await api('/analysis/issues/review',{caseId,runId:issuePrep.run.id,issueKey:issueList[1].key,patch:{burdenOfProof:['人工举证责任']},expectedRevision:edit1.run.revision})
    assert.deepEqual(edit2.candidate.human.burdenOfProof,['人工举证责任'])
    const norm=await api('/analysis/issues/normalize',{caseId,runId:issuePrep.run.id,expectedRevision:edit2.run.revision})
    const norm1=norm.issues.find(c=>c.key===edit1.candidate.key)
    const norm2=norm.issues.find(c=>c.key===edit2.candidate.key)
    assert.equal(norm1.human.title,'人工修订标题一？','二次 normalize 保留人工标题')
    assert.equal(norm1.title,'人工修订标题一？')
    assert.deepEqual(norm1.aiOriginal.title,'合同是否有效成立？')
    assert.deepEqual(norm2.human.burdenOfProof,['人工举证责任'])
    assert.equal(norm.issues.find(c=>c.fids.includes('f999')).needsReview,true)
    const issueRevNow=norm.run.revision
    await expectError('/analysis/issues/publish',{caseId,runId:issuePrep.run.id,keys:[issueList[0].key],expectedRevision:issueRevNow-1},409,'analysis_revision_conflict')
    const issuePublished=await api('/analysis/issues/publish',{caseId,runId:issuePrep.run.id,keys:[issueList[0].key],expectedRevision:issueRevNow,operationId:'op-issue-1'})
    assert.equal(issuePublished.adoption.snapshotKey,issuePrep.run.id+':'+(issueRevNow+1))
    const issueReplay=await api('/analysis/issues/publish',{caseId,runId:issuePrep.run.id,keys:[issueList[0].key],expectedRevision:issueRevNow,operationId:'op-issue-1'})
    assert.equal(issueReplay.replayed,true)
    assert.equal(issueReplay.adoption.snapshotKey,issuePublished.adoption.snapshotKey)
    await expectError('/analysis/issues/publish',{caseId,runId:issuePrep.run.id,keys:[mixed.key],expectedRevision:issueReplay.run.revision},409,'candidate_needs_review')
    await expectError('/analysis/prepare',{caseId,kind:'issues_dummy'},409,'analysis_unavailable')
    console.log('issue identification FID gate/normalize-preserve/publish CAS PASS')

    // ── 4. 逐争点法律分析：三层区分、改写/虚构来源拒绝、unknown 黄标、手工入口 ──
    const legalSources=[
      {sourceId:'L1',title:'合成民法典',articleNumber:'第509条',versionLabel:'2026版',articleText:'当事人应当按照约定全面履行自己的义务。',sourceStatus:'effective',validationStatus:'verified',validationMessages:[]},
      {sourceId:'L2',title:'合成未知法源',articleNumber:'第1条',versionLabel:'未定',articleText:'未知法源原文保留。',sourceStatus:'UNKNOWN',validationStatus:'未校验',validationMessages:[]},
    ]
    const legalIssue={title:'合同是否有效成立？',description:'合成争点描述'}
    const legalResponse={
      coreConclusion:'合成核心结论：现有结构支持形成初步主张，尚需核验。',riskLevel:'中',mainReasons:['理由甲'],legalDirections:['方向甲'],counterArguments:['反方乙'],uncertainties:['不确定项'],evidenceNeeds:['证据需求甲'],nextActions:['下一步甲'],confidence:'中',
      quoteBlocks:[{sourceId:'L1',quote:'当事人可以随意变更合同义务。'},{sourceId:'S9',quote:'虚构条文'}],
      systemEffect:'部分法源未核',analysisBy:'model',unverifiedFlags:[],
    }
    script=[legalResponse]
    const legalPrep=await api('/analysis/prepare',{caseId,kind:'legal_analysis',issue:legalIssue,facts:facts007,factBasisRevision:'facts-snap-1',legalSources})
    const legalRun=await api('/analysis/run',{caseId,runId:legalPrep.run.id,expectedRevision:legalPrep.run.revision,outboundApproved:true})
    assert.equal(legalRun.run.status,'completed')
    const legalItem=await api('/analysis/item?caseId='+encodeURIComponent(caseId)+'&runId='+encodeURIComponent(legalPrep.run.id))
    const lp=legalItem.payload
    assert.equal(lp.quoteBlocks.length,0,'改写条文与虚构来源不进原文栏')
    assert.equal(lp.rejectedQuoteBlocks.find(b=>b.sourceId==='L1').reason,'quote_not_verbatim')
    assert.equal(lp.rejectedQuoteBlocks.find(b=>b.sourceId==='S9').reason,'unknown_source_id')
    assert.ok(lp.unverifiedFlags.includes('unknown_source:L2'))
    assert.ok(lp.unverifiedFlags.includes('quote_modified:L1'))
    assert.ok(lp.unverifiedFlags.includes('unknown_source_id:S9'))
    assert.equal(lp.sourceEffects.find(s=>s.sourceId==='L2').unverified,true,'unknown 法源黄标待核')
    assert.equal(lp.sourceEffects.find(s=>s.sourceId==='L1').unverified,false)
    assert.equal(lp.unverified,true)
    assert.equal(lp.reviewNote,'待核')
    assert.equal(lp.analysisBy,'model')
    assert.match(lp.rendered,/核心结论：合成核心结论/)
    const legalGood={
      coreConclusion:'合成核心结论二',riskLevel:'低',mainReasons:['理由'],legalDirections:['方向'],counterArguments:['反方'],uncertainties:[],evidenceNeeds:['证据'],nextActions:['行动'],confidence:'中',
      quoteBlocks:[{sourceId:'L1',quote:'当事人应当按照约定全面履行自己的义务。'}],systemEffect:'系统效力已核',analysisBy:'model',unverifiedFlags:[],
    }
    script=[legalGood]
    const legalPrep2=await api('/analysis/prepare',{caseId,kind:'legal_analysis',issue:{title:'付款义务是否已经届期？'},facts:facts007,factBasisRevision:'facts-snap-1',legalSources})
    const legalRun2=await api('/analysis/run',{caseId,runId:legalPrep2.run.id,expectedRevision:legalPrep2.run.revision,outboundApproved:true})
    assert.equal(legalRun2.run.status,'completed')
    const legalItem2=await api('/analysis/item?caseId='+encodeURIComponent(caseId)+'&runId='+encodeURIComponent(legalPrep2.run.id))
    assert.equal(legalItem2.payload.quoteBlocks.length,1,'真实原文逐字进入原文栏')
    assert.equal(legalItem2.payload.quoteBlocks[0].sourceId,'L1')
    assert.equal(legalItem2.payload.quoteBlocks[0].verbatim,true)
    const manual=await api('/analysis/legal-analysis/manual',{caseId,issue:{title:'解除通知是否有效到达？'},facts:facts007,factBasisRevision:'facts-snap-1',legalSources,analysisText:'断网手工分析：合成律师意见。'})
    assert.equal(manual.run.status,'completed')
    const manualItem=await api('/analysis/item?caseId='+encodeURIComponent(caseId)+'&runId='+encodeURIComponent(manual.run.id))
    assert.equal(manualItem.payload.analysisBy,'lawyer')
    assert.equal(manualItem.payload.manual,true)
    assert.match(manualItem.payload.rendered,/断网手工分析/)
    console.log('legal analysis three layers/rewrite reject/unknown flag/manual PASS')

    // ── 5. 请求权过滤闸 fail-closed ──
    const templates={
      PAYMENT_OBLIGATION:[['contract_binding','right_creation','合同拘束力','当事人之间是否存在有效且具有拘束力的合同关系？'],['payment_obligation','right_creation','付款义务','被请求方是否负有明确的付款义务？'],['payment_due','right_creation','付款期限届满','付款义务是否已经届期且具备履行条件？'],['payment_outstanding','right_obstruction','未足额付款','被请求方是否仍有到期款项未支付？']],
      BREACH_DAMAGES:[['contract_binding','right_creation','合同拘束力','当事人之间是否存在有效且具有拘束力的合同关系？'],['contractual_obligation','right_creation','合同义务','被请求方承担的合同义务内容是否明确？'],['breach','right_obstruction','违约行为','被请求方是否实施了不履行或不符合约定的行为？'],['loss','remedy','损失','请求方是否发生可证明的损失？'],['causation','remedy','因果关系','违约行为与所主张损失之间是否存在因果关系？'],['foreseeability','remedy','可预见范围','损失是否处于订约时可预见或应当预见的范围？']],
      TERMINATION_FOR_BREACH:[['contract_binding','right_creation','合同拘束力','当事人之间是否存在有效且具有拘束力的合同关系？'],['termination_ground','right_obstruction','解除事由','是否发生约定或法定的合同解除事由？'],['material_breach','right_obstruction','根本违约程度','违约是否足以影响合同目的实现？'],['termination_notice','procedure','解除通知','解除权是否以可证明的方式向对方行使？'],['termination_effective','right_extinction','解除生效','解除是否已经生效且未受除斥期间等障碍影响？']],
      RESTITUTION_AFTER_TERMINATION:[['termination_effective','right_extinction','合同已经解除','合同是否已经合法解除并发生效力？'],['performance_received','right_creation','已受领履行','被请求方是否受领了需要返还或折价补偿的履行？'],['restitution_scope','remedy','返还范围','返还、恢复原状或折价补偿的范围是否明确？'],['settlement_offsets','defense','清算与抵扣','是否存在应在合同清算中抵扣的利益、费用或损失？']],
    }
    const mkEl=(key,type,name,q,burden='claimant')=>({element_key:key,element_type:type,template_version:'contract-elements-v1',name,legal_question:q,burden_party:burden,fact_status:'supported',assessment:'satisfied',review_status:'pending',sort_order:0})
    const claimOf=(key,type)=>templates[type].map(e=>mkEl(...(type==='RESTITUTION_AFTER_TERMINATION'&&e[0]==='settlement_offsets'?[...e,'party_asserting_offset']:e)))
    const filterCandidate={
      framework_code:'contract.breach_liability.v1',methodology_version:'contract-breach-v1',
      classification:{classification_code:'CONTRACT_BREACH_DISPUTE',confidence:0.9,rationale:'合成合同违约争议'},
      claims:[
        {claim_key:'claim_payment',claim_type:'PAYMENT_OBLIGATION',priority:'high',review_status:'pending',sort_order:0,elements:claimOf('claim_payment','PAYMENT_OBLIGATION')},
        {claim_key:'claim_damages',claim_type:'BREACH_DAMAGES',priority:'medium',review_status:'pending',sort_order:1,elements:claimOf('claim_damages','BREACH_DAMAGES')},
        {claim_key:'claim_termination',claim_type:'TERMINATION_FOR_BREACH',priority:'low',review_status:'pending',sort_order:2,elements:claimOf('claim_termination','TERMINATION_FOR_BREACH')},
        {claim_key:'claim_restitution',claim_type:'RESTITUTION_AFTER_TERMINATION',priority:'low',review_status:'pending',sort_order:3,elements:claimOf('claim_restitution','RESTITUTION_AFTER_TERMINATION')},
      ],
      fact_links:[
        {fact_id:'f001',fact_version:1,fact_revision:'rev-f001',claim_key:'claim_payment',element_key:'contract_binding',relation_type:'supports'},
        {fact_id:'f002',fact_version:1,fact_revision:'rev-f002',claim_key:'claim_damages',element_key:'breach',relation_type:'supports'},
        {fact_id:'f003',fact_version:1,fact_revision:'rev-f003',claim_key:'claim_termination',element_key:'termination_ground',relation_type:'supports'},
        {fact_id:'f004',fact_version:1,fact_revision:'rev-f004',claim_key:'claim_restitution',element_key:'restitution_scope',relation_type:'context'},
      ],
      issue_nodes:[
        {node_key:'n_pay',parent_node_key:'n_dmg',claim_key:'claim_payment',element_key:'contract_binding',node_type:'element',title:'合同是否有效成立并具有拘束力？',issue_type:'合同成立与效力',importance:'高',review_status:'pending',sort_order:0},
        {node_key:'n_dmg',parent_node_key:null,claim_key:'claim_damages',element_key:'breach',node_type:'element',title:'被请求方是否实施了违约行为？',issue_type:'履行与违约',importance:'高',review_status:'pending',sort_order:1},
        {node_key:'n_term',parent_node_key:null,claim_key:'claim_termination',element_key:'termination_ground',node_type:'element',title:'是否发生约定解除事由？',issue_type:'解除与终止',importance:'中',review_status:'pending',sort_order:2},
        {node_key:'n_rest',parent_node_key:null,claim_key:'claim_restitution',element_key:'restitution_scope',node_type:'element',title:'返还是否限于已受领利益？',issue_type:'一般法律争点',importance:'低',review_status:'pending',sort_order:3},
      ],
    }
    const kept3=['claim_payment','claim_damages','claim_termination']
    const filterPrep=await api('/analysis/prepare',{caseId,kind:'claims_filter',candidate:filterCandidate,keptClaimKeys:kept3,caseType:'合同纠纷'})
    const filterRunRes=await api('/analysis/run',{caseId,runId:filterPrep.run.id,expectedRevision:filterPrep.run.revision,outboundApproved:true})
    assert.equal(filterRunRes.run.status,'completed')
    const filterItem=await api('/analysis/item?caseId='+encodeURIComponent(caseId)+'&runId='+encodeURIComponent(filterPrep.run.id))
    assert.equal(filterItem.payload.formalConclusion,false,'不生成正式结论')
    assert.deepEqual(filterItem.payload.result.keptClaimKeys,kept3)
    assert.equal(filterItem.payload.result.candidate.claims.length,3)
    assert.equal(filterItem.payload.result.excludedClaims.length,1)
    assert.equal(filterItem.payload.result.excludedClaims[0].claimKey,'claim_restitution')
    assert.equal(filterItem.payload.result.excludedClaims[0].reason,'not_selected')
    assert.equal(filterItem.payload.result.excludedLinks,1)
    assert.equal(filterItem.payload.result.excludedNodes,1)
    await expectError('/analysis/prepare',{caseId,kind:'claims_filter',candidate:filterCandidate,keptClaimKeys:[]},409,'claims_none_selected')
    const unsupported=JSON.parse(JSON.stringify(filterCandidate))
    unsupported.classification.classification_code='LABOR_DISPUTE'
    const unsupPrep=await api('/analysis/prepare',{caseId,kind:'claims_filter',candidate:unsupported,keptClaimKeys:['claim_payment'],caseType:'劳动纠纷'})
    const unsupRes=await request('/analysis/run',{caseId,runId:unsupPrep.run.id,expectedRevision:unsupPrep.run.revision,outboundApproved:true})
    assert.equal(unsupRes.status,409,JSON.stringify(unsupRes.body))
    assert.equal(unsupRes.body.code,'claims_unsupported_case_type')
    const unsupItem=await api('/analysis/item?caseId='+encodeURIComponent(caseId)+'&runId='+encodeURIComponent(unsupPrep.run.id))
    assert.equal(unsupItem.run.status,'failed')
    assert.equal(unsupItem.payload.formalConclusion,false)
    console.log('claims filter keep/excluded/none-selected/unsupported PASS')

    // ── 6. 受控推理快照：合法/缺要件/假 FID/悬空/环/错模板/正文引法条 ──
    const makeReasoningCandidate=()=>({
      framework_code:'contract.breach_liability.v1',methodology_version:'contract-breach-v1',
      classification:{classification_code:'CONTRACT_BREACH_DISPUTE',confidence:0.9,rationale:'合成合同违约争议'},
      claims:[
        {claim_key:'claim_payment',claim_type:'PAYMENT_OBLIGATION',requested_relief:'支付合同价款',priority:'high',review_status:'pending',sort_order:0,elements:claimOf('claim_payment','PAYMENT_OBLIGATION')},
        {claim_key:'claim_damages',claim_type:'BREACH_DAMAGES',requested_relief:'赔偿损失',priority:'medium',review_status:'pending',sort_order:1,elements:claimOf('claim_damages','BREACH_DAMAGES')},
      ],
      fact_links:[
        {fact_id:'f001',fact_version:1,fact_revision:'rev-f001',claim_key:'claim_payment',element_key:'contract_binding',relation_type:'supports',rationale:'合成'},
        {fact_id:'f002',fact_version:1,fact_revision:'rev-f002',claim_key:'claim_payment',element_key:'payment_outstanding',relation_type:'supports',rationale:'合成'},
        {fact_id:'f003',fact_version:1,fact_revision:'rev-f003',claim_key:'claim_damages',element_key:'breach',relation_type:'supports',rationale:'合成'},
        {fact_id:'f004',fact_version:1,fact_revision:'rev-f004',claim_key:'claim_damages',element_key:'loss',relation_type:'context',rationale:'合成'},
      ],
      issue_nodes:[
        {node_key:'n_pay_1',parent_node_key:null,claim_key:'claim_payment',element_key:'contract_binding',node_type:'element',title:'合同是否有效成立并具有拘束力？',description:'合成描述',issue_type:'合同成立与效力',importance:'高',review_status:'pending',sort_order:0},
        {node_key:'n_pay_2',parent_node_key:null,claim_key:'claim_payment',element_key:'payment_due',node_type:'element',title:'付款期限是否已经届满？',issue_type:'履行与违约',importance:'中',review_status:'pending',sort_order:1},
        {node_key:'n_dmg_1',parent_node_key:null,claim_key:'claim_damages',element_key:'breach',node_type:'element',title:'被请求方是否实施了不履行或不符合约定的行为？',issue_type:'履行与违约',importance:'高',review_status:'pending',sort_order:2},
      ],
    })
    const reasoningBasis={facts:facts007,factBasisRevision:'facts-snap-1',frameworkCode:'contract.breach_liability.v1',outboundApproved:true,caseId}
    script=[JSON.stringify(makeReasoningCandidate())]
    const reasonGen1=await api('/analysis/reasoning/generate',reasoningBasis)
    assert.equal(reasonGen1.run.status,'awaiting_review')
    assert.equal(reasonGen1.payload.validation,'passed')
    assert.deepEqual(reasonGen1.payload.issues,[])
    assert.equal(reasonGen1.payload.structuralOnly,true)
    assert.match(reasonGen1.payload.structuralOnlyNote,/仅结构检查/)
    assert.equal(reasonGen1.payload.generationVersion,1)
    assert.ok(reasonGen1.payload.workspace.claims.length===2&&reasonGen1.payload.workspace.elements.length===10&&reasonGen1.payload.workspace.nodes.length===3)
    const s1Id=reasonGen1.run.id
    const invalidCases=[
      ['missing_required_element',c=>{c.claims[0].elements=c.claims[0].elements.filter(e=>e.element_key!=='payment_outstanding')}],
      ['fact_not_allowed',c=>{c.fact_links[0].fact_id='f999'}],
      ['unknown_parent_node',c=>{c.issue_nodes[0].parent_node_key='n_missing'}],
      ['issue_tree_cycle',c=>{c.issue_nodes[0].parent_node_key='n_pay_2';c.issue_nodes[1].parent_node_key='n_pay_1'}],
      ['framework_mismatch',c=>{c.framework_code='other.framework.v1'}],
      ['unverified_statutory_reference',c=>{c.claims[0].elements[0].reasoning='依据第509条应当履行'}],
    ]
    for(const [code,mutate] of invalidCases){
      const bad=makeReasoningCandidate()
      mutate(bad)
      script=[JSON.stringify(bad)]
      const res=await api('/analysis/reasoning/generate',reasoningBasis)
      assert.equal(res.run.status,'failed',code)
      assert.equal(res.payload.validation,'failed',code)
      assert.ok(res.payload.issues.some(issue=>issue.code===code),code+': '+JSON.stringify(res.payload.issues))
      assert.equal(res.payload.workspace,undefined,'校验失败不标可发布')
    }
    const workspaceAfterInvalid=await api('/analysis/reasoning/workspace?caseId='+encodeURIComponent(caseId))
    assert.equal(workspaceAfterInvalid.snapshots.find(s=>s.id===s1Id).status,'awaiting_review','校验失败不 supersede 旧候选')
    script=[JSON.stringify(makeReasoningCandidate())]
    const reasonGen2=await api('/analysis/reasoning/generate',reasoningBasis)
    assert.equal(reasonGen2.run.status,'awaiting_review')
    assert.equal(reasonGen2.payload.generationVersion,2,'generation_version 递增')
    const s2Id=reasonGen2.run.id
    const s1After=await api('/analysis/item?caseId='+encodeURIComponent(caseId)+'&runId='+encodeURIComponent(s1Id))
    assert.equal(s1After.run.status,'superseded','旧 awaiting_review 被 supersede')
    assert.ok(s1After.payload.workspace&&s1After.payload.candidate,'旧候选可回查')
    await expectError('/analysis/reasoning/revise',{caseId,runId:s1Id,nodePath:'node',nodeId:'node-1',patch:{title:'旧候选不可改'},expectedRevision:s1After.run.revision},409,'snapshot_not_reviewable')
    console.log('reasoning generate valid/invalid supersede PASS')

    // ── 7. 复核台：三级修订、并发 CAS 409、拒父不投影、显式采纳、投影两次唯一映射 ──
    const s2Item=await api('/analysis/item?caseId='+encodeURIComponent(caseId)+'&runId='+encodeURIComponent(s2Id))
    const s2Rev=s2Item.run.revision
    const revClaim=await api('/analysis/reasoning/revise',{caseId,runId:s2Id,nodePath:'claim',nodeId:'claim-1',patch:{priority:'medium'},reason:'合成修订一',expectedRevision:s2Rev})
    assert.equal(revClaim.node.effective.priority,'medium')
    assert.deepEqual(revClaim.node.aiOriginal.priority,'high')
    assert.equal(revClaim.node.humanRevision.priority,'medium')
    const revNode=await api('/analysis/reasoning/revise',{caseId,runId:s2Id,nodePath:'node',nodeId:'node-1',patch:{title:'人工争点标题是否成立？',description:'人工描述'},reason:'合成修订二',expectedRevision:revClaim.run.revision})
    assert.equal(revNode.node.effective.title,'人工争点标题是否成立？')
    assert.equal(revNode.node.aiOriginal.title,'合同是否有效成立并具有拘束力？')
    assert.ok(revNode.node.humanRevision.title)
    await expectError('/analysis/reasoning/revise',{caseId,runId:s2Id,nodePath:'node',nodeId:'node-1',patch:{title:'旧窗口'},reason:'旧版本',expectedRevision:revClaim.run.revision},409,'analysis_revision_conflict')
    const rejectClaim2=await api('/analysis/reasoning/revise',{caseId,runId:s2Id,nodePath:'claim',nodeId:'claim-2',patch:{review_status:'rejected'},reason:'拒父请求',expectedRevision:revNode.run.revision})
    assert.equal(rejectClaim2.node.effective.review_status,'rejected')
    const adoptRes=await api('/analysis/reasoning/adopt',{caseId,runId:s2Id,nodeIds:['claim-1','element-1','node-1','claim-2','element-5','node-3'],reason:'采纳一期',expectedRevision:rejectClaim2.run.revision})
    assert.equal(adoptRes.adopted,true)
    assert.deepEqual(adoptRes.adoptedNodeIds,['node-1'],'仅显式所选且父未拒的节点采纳')
    assert.ok(adoptRes.refused.some(r=>r.nodeId==='claim-2'&&r.reason==='node_rejected'))
    assert.ok(adoptRes.refused.some(r=>r.nodeId==='node-3'&&r.reason==='parent_claim_not_adopted'),'拒父请求的高重要子节点不得采纳')
    assert.equal(adoptRes.payload.workspace.nodes.find(n=>n.id==='node-2').reviewStatus,'pending','未选节点保原状态')
    assert.equal(adoptRes.payload.workspace.nodes.find(n=>n.id==='node-3').reviewStatus,'pending','被拒子节点未采纳')
    assert.equal(adoptRes.run.status,'adopted')
    const project1=await api('/analysis/reasoning/project',{caseId,runId:s2Id})
    assert.equal(project1.created,1)
    assert.equal(project1.reused,0)
    assert.equal(project1.projections.length,1)
    const issueId1=project1.projections[0].issueId
    assert.match(issueId1,/^issue-/)
    assert.equal(project1.projections[0].source,'legal_reasoning')
    assert.equal(project1.projections[0].pendingTarget,'待接底稿')
    assert.deepEqual(project1.projections[0].relatedFactIds,['f001'],'关联原 FID')
    assert.match(project1.note,/不覆盖律师原争点/)
    assert.equal(project1.projections[0].title,'人工争点标题是否成立？')
    const project2=await api('/analysis/reasoning/project',{caseId,runId:s2Id})
    assert.equal(project2.created,0)
    assert.equal(project2.reused,1)
    assert.equal(project2.projections[0].issueId,issueId1,'投影两次只生成一份 issueId 映射')
    const projDb=new DatabaseSync(process.env.JUSCITE_CASES_REGISTRY_DB)
    try{
      const rows=projDb.prepare('SELECT issue_id FROM case_analysis_reasoning_projections WHERE snapshot_id=?').all(s2Id)
      assert.equal(rows.length,1,'唯一索引生效')
      assert.throws(()=>projDb.prepare('INSERT INTO case_analysis_reasoning_projections(snapshot_id,node_id,case_id,issue_id,created_at) VALUES(?,?,?,?,?)').run(s2Id,'node-1',caseId,'dup',1),/UNIQUE|PRIMARY/)
    }finally{projDb.close()}
    script=[JSON.stringify(makeReasoningCandidate())]
    const reasonGen3=await api('/analysis/reasoning/generate',reasoningBasis)
    assert.equal(reasonGen3.payload.generationVersion,3)
    const s2After=await api('/analysis/item?caseId='+encodeURIComponent(caseId)+'&runId='+encodeURIComponent(s2Id))
    assert.equal(s2After.run.status,'adopted','新生成不删已采纳快照')
    const ws=await api('/analysis/reasoning/workspace?caseId='+encodeURIComponent(caseId))
    assert.ok(ws.snapshots.some(s=>s.status==='adopted')&&ws.snapshots.some(s=>s.status==='superseded')&&ws.snapshots.some(s=>s.status==='awaiting_review'))
    console.log('reasoning review CAS/reject-parent/adopt/project-unique PASS')

    // ── 8. 取消与并发：生成中取消无半截快照；生成期间并发编辑案件晚到标旧候选 ──
    script=[{wait:true,text:JSON.stringify(makeReasoningCandidate())}]
    const cancelPrep=await api('/analysis/prepare',{caseId,kind:'reasoning',facts:facts007,factBasisRevision:'facts-snap-1',frameworkCode:'contract.breach_liability.v1'})
    const cancelJob=api('/analysis/run',{caseId,runId:cancelPrep.run.id,expectedRevision:cancelPrep.run.revision,outboundApproved:true}).catch(e=>e)
    for(let i=0;i<200&&live?.status!=='running';i++)await sleep(30)
    const cancelNow=await api('/analysis/item?caseId='+encodeURIComponent(caseId)+'&runId='+encodeURIComponent(cancelPrep.run.id))
    assert.equal(cancelNow.run.status,'running')
    const cancelRes=await api('/analysis/cancel',{caseId,runId:cancelPrep.run.id,expectedRevision:cancelNow.run.revision})
    assert.equal(cancelRes.run.status,'cancelled')
    const cancelledJob=await cancelJob
    assert.equal(cancelledJob.run?.status??cancelledJob.status,'cancelled')
    assert.ok(interrupted>=1)
    const cancelItem=await api('/analysis/item?caseId='+encodeURIComponent(caseId)+'&runId='+encodeURIComponent(cancelPrep.run.id))
    assert.equal(cancelItem.payload.workspace,undefined,'取消无半截快照')
    assert.equal(cancelItem.payload.candidate,undefined)
    script=[{wait:true,text:JSON.stringify(makeReasoningCandidate())}]
    const stalePrep=await api('/analysis/prepare',{caseId,kind:'reasoning',facts:facts007,factBasisRevision:'facts-snap-1',frameworkCode:'contract.breach_liability.v1'})
    const staleJob=api('/analysis/run',{caseId,runId:stalePrep.run.id,expectedRevision:stalePrep.run.revision,outboundApproved:true}).catch(e=>e)
    for(let i=0;i<200&&live?.status!=='running';i++)await sleep(30)
    const currentCase=await api('/workbench/save',{id:caseId,title:'P04W06合成案（生成中编辑）',party:'合成委托人',our_role:'原告代理人',case_type:'civil_first',case_status:'draft',opened_on:'2026-12-01',closed_on:'',amount_cents:0,agency_fee_cents:'',expectedRevision:caseObj.revision})
    assert.ok(currentCase.case.revision>=caseObj.revision)
    live=completeTurn(pendingText)
    const lateRes=await staleJob
    assert.equal(lateRes.run.status,'stale_source','晚到结果标旧候选不覆盖')
    const lateItem=await api('/analysis/item?caseId='+encodeURIComponent(caseId)+'&runId='+encodeURIComponent(stalePrep.run.id))
    assert.equal(lateItem.payload.validation,'passed')
    assert.ok(lateItem.payload.staleReasons.some(r=>r.sourceType==='case'))
    const caseAfterLate=await api('/workbench/save',{id:caseId,title:'P04W06合成案（生成中编辑）',party:'合成委托人',our_role:'原告代理人',case_type:'civil_first',case_status:'draft',opened_on:'2026-12-01',closed_on:'',amount_cents:0,agency_fee_cents:'',expectedRevision:currentCase.case.revision})
    assert.equal(caseAfterLate.case.title,'P04W06合成案（生成中编辑）','案件编辑结果不被晚到模型覆盖')
    console.log('reasoning cancel/concurrent edit late stale PASS')

    // ── 9. 重启恢复：run 与快照持久可查 ──
    await rig.reopen()
    const persisted=await api('/analysis/item?caseId='+encodeURIComponent(caseId)+'&runId='+encodeURIComponent(s2Id))
    assert.equal(persisted.run.status,'adopted')
    assert.ok(persisted.payload.workspace&&persisted.payload.projections.length===1)
    const persistedWs=await api('/analysis/reasoning/workspace?caseId='+encodeURIComponent(caseId))
    assert.ok(persistedWs.snapshots.length>=3)
    const persistedFacts=await api('/analysis/facts/merged?caseId='+encodeURIComponent(caseId))
    assert.ok(persistedFacts.groups.length>=2)
    console.log('restart reopen persistence PASS')

    // ── 10. 交付：预览、CAS、DOCX 失败可重试且不重复采纳、报告范围声明、缺项列出 ──
    const deliverPreview=await api('/analysis/deliver',{caseId,analysisRunIds:[legalPrep.run.id,legalPrep2.run.id],preview:true,title:'合成交付一'})
    assert.equal(deliverPreview.preview,true)
    assert.equal(deliverPreview.items.length,2)
    assert.ok(deliverPreview.items.some(i=>i.unverified&&i.unverifiedFlags.length>0))
    const legalNow1=await api('/analysis/item?caseId='+encodeURIComponent(caseId)+'&runId='+encodeURIComponent(legalPrep.run.id))
    const legalNow2=await api('/analysis/item?caseId='+encodeURIComponent(caseId)+'&runId='+encodeURIComponent(legalPrep2.run.id))
    docsMode='ok'
    const docsBefore=docsRequests.length
    const delivered=await api('/analysis/deliver',{caseId,analysisRunIds:[legalPrep.run.id,legalPrep2.run.id],expectedRevisions:[legalNow1.run.revision,legalNow2.run.revision],title:'合成交付一'})
    assert.equal(delivered.adopted,true)
    assert.equal(delivered.delivered,true)
    assert.equal(delivered.document.filename,'案件分析-合成交付一.docx')
    assert.equal(docsRequests.length,docsBefore+1)
    const reqDoc=docsRequests.at(-1)
    assert.deepEqual(reqDoc.edits,[],'按施工单 edits:[] 调 docs/review/revisions')
    assert.match(reqDoc.text,/所选范围声明/)
    assert.ok(reqDoc.text.includes(legalPrep.run.id)&&reqDoc.text.includes(legalPrep2.run.id))
    assert.match(reqDoc.text,/核心结论/)
    const adopted1=await api('/analysis/item?caseId='+encodeURIComponent(caseId)+'&runId='+encodeURIComponent(legalPrep.run.id))
    assert.ok(adopted1.payload.adoption?.adoptedAt)
    const adoptedAt1=adopted1.payload.adoption.adoptedAt
    const deliveredAgain=await api('/analysis/deliver',{caseId,analysisRunIds:[legalPrep.run.id,legalPrep2.run.id],expectedRevisions:[legalNow1.run.revision,legalNow2.run.revision],title:'合成交付一'})
    assert.equal(deliveredAgain.reused,true)
    assert.equal(docsRequests.length,docsBefore+1,'双击不重复建文档')
    await expectError('/analysis/deliver',{caseId,analysisRunIds:[manual.run.id],expectedRevisions:[999],title:'合成交付冲突'},409,'analysis_revision_conflict')
    docsMode='fail'
    const partial=await api('/analysis/deliver',{caseId,analysisRunIds:[legalPrep.run.id,'missing-run-xyz'],expectedRevisions:[legalNow1.run.revision,1],title:'合成交付二'})
    assert.equal(partial.adopted,true)
    assert.equal(partial.delivered,false)
    assert.ok(partial.retryToken)
    assert.equal(partial.missing.length,1)
    assert.equal(partial.missing[0].runId,'missing-run-xyz')
    assert.equal(partial.missing[0].reason,'not_found')
    assert.match(partial.scope,/缺项/)
    const partialItem=await api('/analysis/item?caseId='+encodeURIComponent(caseId)+'&runId='+encodeURIComponent(legalPrep.run.id))
    assert.equal(partialItem.payload.adoption.adoptedAt,adoptedAt1,'失败重试不重复采纳')
    docsMode='ok'
    const retried=await api('/analysis/deliver',{caseId,analysisRunIds:[legalPrep.run.id,'missing-run-xyz'],expectedRevisions:[legalNow1.run.revision,1],title:'合成交付二',retryToken:partial.retryToken})
    assert.equal(retried.adopted,true)
    assert.equal(retried.delivered,true)
    assert.equal(retried.retryToken,partial.retryToken)
    assert.equal(docsRequests.length,docsBefore+3)
    assert.match(docsRequests.at(-1).text,/所选范围声明/)
    assert.match(docsRequests.at(-1).text,/缺项 missing-run-xyz/)
    const retriedItem=await api('/analysis/item?caseId='+encodeURIComponent(caseId)+'&runId='+encodeURIComponent(legalPrep.run.id))
    assert.equal(retriedItem.payload.adoption.adoptedAt,adoptedAt1,'重试仍不重复采纳')
    console.log('deliver preview/CAS/adopt/partial-retry/scope PASS')

    // ── 11. pure worker 直测：probe.json 同口径 ±3 例、四 wheel 随 Office Python 加载、worker_failed ──
    const workerPath=join(rig.repo,'plugins/dsh-engine/cases/analysis-worker.py')
    const officePython=join(rig.repo,'packaging','assets-src','office-runtime','python','python.exe')
    const addonSite=join(rig.repo,'packaging','assets-src','office-runtime','addons','legal-reasoning','py311-site')
    const validCandidate=makeReasoningCandidate()
    const validReq={candidate:validCandidate,allowedFactIds:facts007.map(f=>f.fid),allowedFactReferences:factRefs}
    const missingElem=makeReasoningCandidate();missingElem.claims[0].elements=missingElem.claims[0].elements.filter(e=>e.element_key!=='payment_outstanding')
    const fakeFid=makeReasoningCandidate();fakeFid.fact_links[0].fact_id='f999'
    const cyclic=makeReasoningCandidate();cyclic.issue_nodes[0].parent_node_key='n_pay_2';cyclic.issue_nodes[1].parent_node_key='n_pay_1'
    const directRequests=[
      {op:'validate',...validReq},
      {op:'validate',candidate:missingElem,allowedFactIds:validReq.allowedFactIds,allowedFactReferences:factRefs},
      {op:'validate',candidate:fakeFid,allowedFactIds:validReq.allowedFactIds,allowedFactReferences:factRefs},
      {op:'validate',candidate:cyclic,allowedFactIds:validReq.allowedFactIds,allowedFactReferences:factRefs},
      {op:'filter_claims',candidate:filterCandidate,keptClaimKeys:kept3},
      {op:'filter_claims',candidate:filterCandidate,keptClaimKeys:['claim_payment']},
      {op:'filter_claims',candidate:filterCandidate,keptClaimKeys:[]},
    ]
    const workerRun=spawnSync(officePython,['-B',workerPath],{input:directRequests.map(r=>JSON.stringify(r)).join('\n')+'\n',encoding:'utf8',windowsHide:true,env:{...process.env,REASONING_ADDON_SITE:addonSite,PYTHONDONTWRITEBYTECODE:'1'}})
    assert.equal(workerRun.status,0,workerRun.stderr)
    const directOut=workerRun.stdout.trim().split(/\r?\n/).map(line=>JSON.parse(line))
    assert.equal(directOut.length,7)
    assert.equal(directOut[0].ok,true);assert.equal(directOut[0].structuralOnly,true);assert.equal(directOut[0].issues.length,0)
    assert.ok(directOut[1].issues.some(i=>i.code==='missing_required_element'))
    assert.ok(directOut[2].issues.some(i=>i.code==='fact_not_allowed'))
    assert.ok(directOut[3].issues.some(i=>i.code==='issue_tree_cycle'))
    assert.equal(directOut[4].ok,true)
    assert.deepEqual(directOut[4].keptClaimKeys,kept3)
    assert.equal(directOut[4].excludedClaims.length,1)
    assert.equal(directOut[5].ok,true)
    assert.equal(directOut[5].candidate.claims.length,1)
    assert.equal(directOut[5].candidate.issue_nodes.length,1)
    assert.equal(directOut[5].candidate.fact_links.length,1)
    assert.equal(directOut[6].ok,false);assert.equal(directOut[6].code,'claims_none_selected')
    const dangling=spawnSync(officePython,['-B',workerPath],{input:JSON.stringify({op:'validate',candidate:directOut[5].candidate,allowedFactIds:validReq.allowedFactIds,allowedFactReferences:factRefs})+'\n',encoding:'utf8',windowsHide:true,env:{...process.env,REASONING_ADDON_SITE:addonSite,PYTHONDONTWRITEBYTECODE:'1'}})
    assert.equal(dangling.status,0,dangling.stderr)
    assert.ok(JSON.parse(dangling.stdout).issues.some(i=>i.code==='unknown_parent_node'),'过滤后悬空父节点被 validator 具名拒绝')
    const envMissing=spawnSync(officePython,['-B',workerPath],{input:JSON.stringify({op:'validate',...validReq})+'\n',encoding:'utf8',windowsHide:true,env:{...process.env,REASONING_ADDON_SITE:'',PYTHONPATH:''}})
    assert.equal(envMissing.status,2,'缺 addon site 时 worker_env_missing 退出 2')
    assert.equal(JSON.parse(envMissing.stdout).code,'worker_env_missing')
    const siteEntries=readdirSync(addonSite)
    assert.ok(siteEntries.filter(name=>name.endsWith('.dist-info')).length>=4,'四 wheel 离线闭包在页')
    for(const pkg of ['pydantic-2.10.4.dist-info','pydantic_core-2.27.2.dist-info','annotated_types-0.8.0.dist-info','typing_extensions-4.16.0.dist-info'])assert.ok(siteEntries.includes(pkg),pkg)
    const wheels=readdirSync(join(rig.repo,'packaging','assets-src','office-runtime','addons','legal-reasoning','wheels'))
    assert.equal(wheels.filter(name=>name.endsWith('.whl')).length,4)
    const {runPureWorker}=await import(pathToFileURL(join(rig.repo,'plugins/dsh-engine','cases','case-analysis.js')).href)
    const workerDirect=await runPureWorker('validate',validReq)
    assert.equal(workerDirect.ok,true)
    assert.equal(workerDirect.worker_env_missing,undefined)
    const savedSite=process.env.REASONING_ADDON_SITE
    try{
      process.env.REASONING_ADDON_SITE=join(rig.root,'not-a-site.txt')
      writeFileSync(join(rig.root,'not-a-site.txt'),'x')
      await assert.rejects(()=>runPureWorker('validate',validReq),error=>error.code==='worker_failed'&&error.status===500)
    }finally{if(savedSite===undefined)delete process.env.REASONING_ADDON_SITE;else process.env.REASONING_ADDON_SITE=savedSite}
    console.log('pure worker direct probe/4 wheels/worker_failed PASS')

    // ── 12. 客户端真实 boot 链：装载/禁用/重新启用 + 案件分析 tab 打开 ──
    {
      const {createRequire}=await import('node:module')
      const repo=rig.repo
      const {chromium}=createRequire(join(repo,'../.tools/package.json'))('playwright-core')
      const cache=join(process.env.LOCALAPPDATA,'ms-playwright')
      const executablePath=existsSync(chromium.executablePath())?undefined:readdirSync(cache).filter(s=>s.startsWith('chromium_headless_shell-')).sort().reverse()
        .map(s=>join(cache,s,'chrome-headless-shell-win64/chrome-headless-shell.exe')).find(existsSync)
      const shell=join(repo,'shell-source')
      const {build}=createRequire(join(shell,'package.json'))('esbuild')
      const code=await build({stdin:{resolveDir:join(shell,'src/renderer/src'),loader:'tsx',contents:`
        import React from 'react'
        import {createRoot} from 'react-dom/client'
        import {bootPluginClientBundles} from './slots/plugin-client-boot'
        import {SlotOutlet} from './slots/SlotOutlet'
        import './i18n'
        window.dsGui={runtimeRequest:async(path,method,body)=>{
          const r=await fetch(path,{method,body,headers:body?{'content-type':'application/json'}:{}})
          const reply={ok:r.ok,status:r.status,body:await r.text()}
          return reply
        }}
        const root=createRoot(document.querySelector('main'))
        window.mount=k=>root.render(<SlotOutlet key={k} slot="sidebar.pages" keyedValue={k} ownerProps={{mode:"access",navigationTarget:k==="juscite-cases-workbench"?window.nav:undefined}}/>)
        window.boot=bootPluginClientBundles()
      `},bundle:true,platform:'browser',write:false,jsx:'automatic',alias:{'@shared':join(shell,'src/shared')},logLevel:'error'})
      const browser=await chromium.launch({headless:true,executablePath})
      try{
        const page=await browser.newPage()
        page.setDefaultTimeout(12000)
        const errors=[]
        page.on('pageerror',e=>errors.push(e.message))
        const bundles=()=>{
          const rows=rig.host.clientBundles().filter(b=>/dsh-(workspace|docs|cases)$/.test(b.plugin))
          if(rows.length)for(const dir of ['docs','knowledge','workspace']){
            const rootDir=join(repo,'plugins/dsh-engine',dir)
            const info=JSON.parse(readFileSync(join(rootDir,'package.json'),'utf8'))
            rows.push({plugin:info.name,file:join(rootDir,info.exports['./client'])})
          }
          return rows.map(b=>({plugin:b.plugin,platform:b.platform,code:readFileSync(b.file,'utf8')}))
        }
        const builtCases=readFileSync(join(repo,'plugins/dsh-engine/cases/client/cases-client.js'),'utf8')
        assert.ok(builtCases.includes('data-w06-workbench'),'构建产物含 P04-W06 工作单元面板')
        assert.ok(builtCases.includes('data-reasoning-status'),'构建产物含 ReasoningStatusBadge')
        await page.route('**/*',async r=>{
          const url=new URL(r.request().url())
          if(url.origin!==rig.base)return r.abort()
          if(url.pathname==='/')return r.fulfill({contentType:'text/html',body:'<main></main>'})
          if(url.pathname==='/v1/dsh/client-bundles')return r.fulfill({json:{bundles:bundles()}})
          return r.continue()
        })
        const mount=k=>page.evaluate(k=>window.mount(k),k)
        const launch=async expected=>{
          const entries=bundles()
          assert.equal(entries.length,expected)
          for(const row of entries)assert.equal(row.code.split('window.__ModuleLoader__.load(').length,2,row.plugin)
          await page.goto(rig.base)
          await page.addScriptTag({content:code.outputFiles[0].text})
          const boot=await page.evaluate(()=>window.boot)
          assert.deepEqual(boot.failed,[])
          assert.equal(new Set(boot.applied).size,expected)
          if(expected===0)assert.equal(boot.snapshot['sidebar.pages'],0)
          return boot.snapshot
        }
        const legacy=async()=>{
          for(const [id,label] of [['docs-writing','文书起草'],['juscite-knowledge','知识库'],['workspace-video','视频提取']]){
            await mount(id)
            await page.getByText(label,{exact:true}).first().waitFor()
          }
        }
        const firstSnap=await launch(4)
        await legacy()
        await page.goto('about:blank')
        await rig.host.disposeAllAsync()
        await launch(0)
        await rig.reopen()
        assert.deepEqual(await launch(4),firstSnap)
        await legacy()
        await page.evaluate(id=>{window.nav={caseId:id}},caseId)
        await mount('juscite-cases-workbench')
        await page.getByRole('tab',{name:'案件分析',exact:true}).click()
        const panel=page.getByRole('region',{name:'案件分析记录'})
        await panel.getByText('上游参考分析工作单元',{exact:true}).waitFor()
        for(const label of ['事实提取（分批·质量后验）','争点识别与人工复核','逐争点法律分析','推理复核台','请求权过滤','交付与重试'])await panel.getByText(label,{exact:true}).waitFor()
        assert.deepEqual(errors,[])
        console.log('client real boot/disable/re-enable + W06 panels PASS')
      }finally{await browser.close()}
    }
  }finally{await rig.close()}
})


section('P04-W08', '模拟庭审四模式、显式等待协议与执行立场编排', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs');
  const { default: assert } = await import('node:assert/strict');
  const { join } = await import('node:path');
  const { writeFileSync, readFileSync, existsSync } = await import('node:fs');
  const { setTimeout: sleep } = await import('node:timers/promises');

  // —— 合成 fake transport：/v1/runtime/models + /v1/threads（含 interrupt/延迟） + docs /review/revisions ——
  const readReq = async req => { const chunks = []; for await (const c of req) chunks.push(c); return Buffer.concat(chunks).toString('utf8'); };
  let threadSeq = 0, turnSeq = 0, heldTurn = null, docsFail = false;
  const submissions = [], docsRequests = [], interrupts = [], threads = [];
  const liveTurns = new Map();
  let turnScript = [];
  const fake = {
    script(list) { turnScript = list.slice(); },
    held() { return heldTurn; },
    release(text, usage) {
      if (!heldTurn) return false;
      liveTurns.set(heldTurn.turnId, { status: 'completed', items: [{ kind: 'assistant_text', text: text ?? heldTurn.text }], usage: usage ?? { promptTokens: 999, completionTokens: 1, totalTokens: 1000 } });
      heldTurn = null; return true;
    },
    setTurn(turnId, state) { liveTurns.set(turnId, state); },
    turnCount() { return liveTurns.size; },
  };
  const extra = async (req, res, url) => {
    const reply = (data, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); return true; };
    if (url.pathname === '/v1/runtime/models' && req.method === 'GET') {
      return reply({
        servedModel: 'syn-judge-model',
        catalog: { primary: 'syn-judge-model', pro: 'syn-plaintiff-model', flash: 'syn-defendant-model', entries: ['syn-judge-model', 'syn-plaintiff-model', 'syn-defendant-model', 'syn-extra-model'] },
        configured: true, source: 'pi-models',
        providers: [{ id: 'syn-provider', name: '合成提供方', models: ['syn-judge-model', 'syn-plaintiff-model', 'syn-defendant-model', 'syn-extra-model'] }],
      });
    }
    if (url.pathname === '/v1/dsh/plugin-api/api/juscite-docs/review/revisions' && req.method === 'POST') {
      let body = {}; try { body = JSON.parse((await readReq(req)) || '{}'); } catch {}
      docsRequests.push(body);
      if (docsFail) return reply({ ok: false, code: 'synthetic_docs_failure', message: 'synthetic docs failure' }, 500);
      return reply({ ok: true, path: 'synthetic/' + body.filename, filename: body.filename, bytes: (body.text || '').length, base64: 'UEsDBAo=' });
    }
    if (!url.pathname.startsWith('/v1/threads')) return false;
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts.length === 2 && req.method === 'POST') {
      let body = {}; try { body = JSON.parse((await readReq(req)) || '{}'); } catch {}
      threads.push(body);
      return reply({ id: 'w08-thread-' + (++threadSeq), mode: body.mode || 'agent' });
    }
    if (parts.length === 4 && parts[3] === 'turns' && req.method === 'POST') {
      let body = {}; try { body = JSON.parse((await readReq(req)) || '{}'); } catch {}
      const threadId = decodeURIComponent(parts[2]);
      const seq = ++turnSeq;
      const turnId = 'w08-turn-' + seq;
      submissions.push({ seq, threadId, turnId, prompt: body.prompt, mode: body.mode, toolPolicy: body.toolPolicy, clientRequestId: body.clientRequestId, displayText: body.displayText });
      const step = turnScript.shift();
      if (!step) { liveTurns.set(turnId, { status: 'failed', error: { code: 'unexpected_synthetic_turn', message: 'unexpected turn: ' + (body.displayText || '') } }); return reply({ turnId }); }
      if (step.expired) { liveTurns.set(turnId, { status: 'expired', error: { code: 'wait_expired', message: '等待过期' } }); return reply({ turnId }); }
      if (step.fail) { liveTurns.set(turnId, { status: 'failed', error: { code: step.fail, message: step.message || '模型不可用' } }); return reply({ turnId }); }
      if (step.wait) { liveTurns.set(turnId, { status: 'running', items: [] }); heldTurn = { turnId, threadId, text: step.text || '合成延迟回应' }; return reply({ turnId }); }
      liveTurns.set(turnId, { status: 'completed', items: [{ kind: 'assistant_text', text: step.text ?? ('合成演练发言# ' + seq) }], usage: step.usage ?? { promptTokens: 10 + seq, completionTokens: 5 + seq, totalTokens: 15 + 2 * seq } });
      return reply({ turnId });
    }
    if (parts.length === 5 && parts[3] === 'turns' && req.method === 'GET') {
      const state = liveTurns.get(decodeURIComponent(parts[4]));
      return state ? reply(state) : reply({ message: 'turn not found' }, 404);
    }
    if (parts.length === 6 && parts[5] === 'interrupt' && req.method === 'POST') {
      let body = {}; try { body = JSON.parse((await readReq(req)) || '{}'); } catch {}
      const turnId = decodeURIComponent(parts[4]);
      interrupts.push({ turnId, body });
      const state = liveTurns.get(turnId);
      if (state) liveTurns.set(turnId, { status: 'aborted', items: state.items || [] });
      if (heldTurn && heldTurn.turnId === turnId) heldTurn = null;
      return reply({ ok: true });
    }
    return false;
  };

  const rig = await absorbRig({ prefix: 'abs-p04-w08-', plugins: ['cases'], domain: 'cases', extra });
  try {
    const req = (path, body) => rig.request(path, body, 'cases');
    const ok = async (path, body) => { const r = await req(path, body); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
    const bad = async (path, body, status, code) => {
      const r = await req(path, body); assert.equal(r.status, status, JSON.stringify(r.body));
      if (code) {
        if (status === 400) assert.ok(r.body.reason === code || r.body.code === code || String(r.body.message || '').includes(code), JSON.stringify(r.body));
        else assert.equal(r.body.code, code, JSON.stringify(r.body));
      }
      return r.body;
    };

    // ── 0. 合成案件 + 同名两 partyId + 3 份证据（其一仅 name 无正文诱饵）──
    const created = await ok('/workbench/save', { title: 'P04-W08 合成庭审案', party: '合成原告公司', opponent: '合成被告公司', our_role: '原告代理人', case_type: 'civil_first', case_status: 'draft', opened_on: '2026-12-01', closed_on: '', amount_cents: 0, agency_fee_cents: '' });
    const caseId = created.case.id;
    let caseRevision = created.case.revision;
    const pPrimary = created.parties.find(p => p.name === '合成原告公司');
    assert.ok(pPrimary && pPrimary.id, '合成案件委托人 partyId');
    const addA = await ok('/parties/add', { caseId, name: '合成同名公司', role: '申请执行人' });
    const addB = await ok('/parties/add', { caseId, name: '合成同名公司', role: '被执行人' });
    const sameNameIds = [addA.party.id, addB.party.id];
    assert.notEqual(sameNameIds[0], sameNameIds[1], '同名不同 partyId 独立');
    const addC = await ok('/parties/add', { caseId, name: '合成反诉被告', role: '反诉被告' });
    const thirdParty = addC.party;
    const partyList = await ok('/parties/list?caseId=' + encodeURIComponent(caseId));
    assert.equal(partyList.parties.filter(p => p.name === '合成同名公司').length, 2);
    const mkEvidence = async (name, text) => {
      const path = join(rig.root, name);
      writeFileSync(path, '合成原件 ' + name);
      const { id } = await ok('/evidence', { caseId, name, fromPath: path });
      if (text !== undefined) await ok('/evidence/text', { evidenceId: id, text });
      return id;
    };
    const ev1 = await mkEvidence('证据一-合成设备买卖合同.txt', '第1页：合成设备买卖合同于2026年3月1日签订。\n\f第2页：合成公司已交付设备，合成相对方称未收到任何设备。');
    const ev2 = await mkEvidence('证据二-合成付款凭证.txt', '第1页：合成付款凭证十万元，备注预付款。');
    const decoy = await mkEvidence('诱饵证据-仅名称无正文.txt', undefined);
    const citationText = `审判长归纳：风险依据为交付争议；反例：被告称未收到设备。\n假设：胜诉概率约 60%（未经校准）。\n[引用:${ev1}#2]\n[引用:${ev2}#1]`;

    // ── 1. 模式/模型目录精确匹配/requisite roles/无正文诱饵拒绝 ──
    await bad('/trial/start', { caseId, mode: 'nope', roles: [{ role: 'judge', model: 'syn-judge-model' }] }, 400, 'invalid_mode');
    const threadsBefore = threadSeq;
    const badModel = await bad('/trial/start', { caseId, mode: 'judge', roles: [{ role: 'judge', model: 'syn-judge' }] }, 400, 'unknown_model');
    assert.equal(badModel.model, 'syn-judge', '拒绝子串模型名');
    assert.equal(threadSeq, threadsBefore, '模型校验失败前不建线程');
    await bad('/trial/start', { caseId, mode: 'procedure', roles: [{ role: 'judge', model: 'syn-judge-model' }] }, 400, 'role_model_missing');
    const subBefore = submissions.length;
    const badEvidence = await bad('/trial/start', { caseId, mode: 'adversarial', roles: [{ role: 'defendant', model: 'syn-defendant-model' }], evidenceIds: [decoy] }, 400, 'evidence_text_missing');
    assert.equal(badEvidence.evidenceId, decoy, '无正文诱饵证据具名拒绝');
    assert.equal(submissions.length, subBefore, '拒诱饵前不发模型');
    await bad('/trial/start', { caseId, mode: 'debate', roles: [{ role: 'defendant', model: 'syn-defendant-model' }], evidenceIds: [ev1], focusIds: [] }, 400, 'focus_required');

    // ── 2. procedure 模式：等待协议 / 不抢跑 / 只推一步 / 第 2 轮辩论 / final 前显式等待 / 二审差异 ──
    const roleCfg = [
      { role: 'plaintiff', model: 'syn-plaintiff-model', partyId: pPrimary.id },
      { role: 'defendant', model: 'syn-defendant-model' },
      { role: 'judge', model: 'syn-judge-model' },
    ];
    fake.script([
      { text: '合成开庭：宣布法庭纪律并开庭审理。' },
      { text: '合成权利义务告知：询问是否申请回避。' },
      { text: '合成法庭调解：询问是否同意调解。' },
      { text: '合成评议总结：' + citationText },
    ]);
    const started = await ok('/trial/start', { caseId, mode: 'procedure', roles: roleCfg, evidenceIds: [ev1, ev2], focusIds: [], level: 'first', rounds: 2 });
    const procRun = started.run;
    assert.equal(procRun.mode, 'procedure'); assert.equal(procRun.status, 'active'); assert.equal(procRun.stage, 'court_opening'); assert.equal(procRun.nextRole, 'judge'); assert.equal(procRun.waiting, false); assert.equal(procRun.revision, 1);
    assert.equal(started.stagePlan.filter(s => s.stage === 'final_statement').length, 2, 'STAGES final 前显式等待');
    assert.ok(started.stagePlan.filter(s => s.stage === 'final_statement').every(s => s.waiting === true));
    const adv1 = await ok('/trial/advance', { id: procRun.id, expectedRevision: 1 });
    assert.equal(submissions.length, subBefore + 1);
    assert.equal(submissions.at(-1).toolPolicy, 'none'); assert.equal(submissions.at(-1).mode, 'agent');
    assert.equal(submissions.at(-1).clientRequestId, procRun.id + ':1');
    assert.match(submissions.at(-1).prompt, /【第 1 页/); assert.match(submissions.at(-1).prompt, /【第 2 页/);
    assert.ok(submissions.at(-1).prompt.includes('合成公司已交付设备'));
    assert.ok(submissions.at(-1).prompt.includes('合成设备买卖合同于2026年3月1日签订'));
    assert.ok(submissions.at(-1).prompt.includes('证明目的不'));
    assert.ok(submissions.at(-1).prompt.includes('待核'));
    assert.equal(adv1.status, 'waiting'); assert.equal(adv1.stage, 'identity_check'); assert.equal(adv1.nextRole, 'plaintiff'); assert.equal(adv1.waiting, true);
    let rev = adv1.run.revision;
    const advWait = await ok('/trial/advance', { id: procRun.id, expectedRevision: rev });
    assert.equal(advWait.status, 'waiting'); assert.equal(advWait.stage, 'identity_check'); assert.equal(advWait.nextRole, 'plaintiff');
    assert.equal(submissions.length, subBefore + 1, '等待处无后续 AI 发言');
    const sp1 = await ok('/trial/speak', { id: procRun.id, text: '原告代理人合成陈述：我方为原告，委托手续齐全。', expectedRevision: rev });
    assert.equal(sp1.status, 'waiting'); assert.equal(sp1.run.stage, 'identity_check'); assert.equal(sp1.run.nextRole, 'defendant');
    assert.equal(submissions.length, subBefore + 1, '/speak 后仅推进下一步（仍等待不发模型）');
    rev = sp1.run.revision;
    const item1 = await ok('/trial/item?id=' + encodeURIComponent(procRun.id));
    assert.equal(item1.run.stage, 'identity_check'); assert.equal(item1.run.round, 1); assert.equal(item1.run.nextRole, 'defendant'); assert.equal(item1.run.revision, rev);
    assert.equal(item1.turns.filter(t => t.kind === 'human').length, 1);
    assert.equal(item1.turns.find(t => t.kind === 'human').text, '原告代理人合成陈述：我方为原告，委托手续齐全。');
    const sp2 = await ok('/trial/speak', { id: procRun.id, text: '被告代理人合成陈述：被告身份信息见卷。', expectedRevision: rev });
    assert.equal(submissions.length, subBefore + 2, '/speak 后只执行一步 turnOnce（不连发）');
    assert.equal(sp2.status, 'waiting'); assert.equal(sp2.run.stage, 'plaintiff_statement'); assert.equal(sp2.run.nextRole, 'plaintiff');
    assert.ok(submissions.at(-1).prompt.includes('原告代理人合成陈述'), '后续回合带人工发言');
    rev = sp2.run.revision;
    const sp3 = await ok('/trial/speak', { id: procRun.id, text: '原告陈述合成请求：请求判令被告支付设备款。', expectedRevision: rev });
    assert.equal(sp3.run.stage, 'defendant_response'); assert.equal(sp3.run.nextRole, 'defendant'); rev = sp3.run.revision;
    const sp4 = await ok('/trial/speak', { id: procRun.id, text: '被告答辩合成：设备未验收，请求驳回。', expectedRevision: rev });
    assert.equal(sp4.run.stage, 'court_investigation'); assert.equal(sp4.run.nextRole, 'judge'); rev = sp4.run.revision;
    const advInvWait = await ok('/trial/advance', { id: procRun.id, expectedRevision: rev });
    assert.equal(advInvWait.status, 'waiting'); assert.equal(advInvWait.stage, 'court_investigation'); assert.equal(advInvWait.nextRole, 'judge');
    assert.equal(submissions.length, subBefore + 2, '调查阶段等待立即停');
    rev = advInvWait.run.revision;
    const sp5 = await ok('/trial/speak', { id: procRun.id, text: '审判长合成调查：归纳焦点为设备是否交付。', expectedRevision: rev });
    assert.equal(sp5.run.stage, 'court_debate'); assert.equal(sp5.run.round, 1); assert.equal(sp5.run.nextRole, 'plaintiff'); rev = sp5.run.revision;
    const sp6 = await ok('/trial/speak', { id: procRun.id, text: '第1轮原告辩论合成。', expectedRevision: rev });
    assert.equal(sp6.run.stage, 'court_debate'); assert.equal(sp6.run.round, 1); assert.equal(sp6.run.nextRole, 'defendant'); rev = sp6.run.revision;
    const sp7 = await ok('/trial/speak', { id: procRun.id, text: '第1轮被告辩论合成。', expectedRevision: rev });
    assert.equal(sp7.run.stage, 'court_debate'); assert.equal(sp7.run.round, 2); assert.equal(sp7.run.nextRole, 'plaintiff'); rev = sp7.run.revision;
    const advDebateWait = await ok('/trial/advance', { id: procRun.id, expectedRevision: rev });
    assert.equal(advDebateWait.status, 'waiting'); assert.equal(advDebateWait.stage, 'court_debate'); assert.equal(advDebateWait.run?.round ?? advDebateWait.round, 2); assert.equal(advDebateWait.nextRole, 'plaintiff');
    rev = advDebateWait.run.revision;
    const sp8 = await ok('/trial/speak', { id: procRun.id, text: '第2轮原告辩论合成。', expectedRevision: rev });
    assert.equal(sp8.run.stage, 'court_debate'); assert.equal(sp8.run.round, 2); assert.equal(sp8.run.nextRole, 'defendant'); rev = sp8.run.revision;
    const sp9 = await ok('/trial/speak', { id: procRun.id, text: '第2轮被告辩论合成。', expectedRevision: rev });
    assert.equal(sp9.run.stage, 'final_statement', '第2轮辩论结束落到 final 显式等待，不落穿直冲');
    assert.equal(sp9.run.nextRole, 'plaintiff'); assert.equal(sp9.run.status, 'waiting');
    rev = sp9.run.revision;
    const advFinalWait = await ok('/trial/advance', { id: procRun.id, expectedRevision: rev });
    assert.equal(advFinalWait.status, 'waiting'); assert.equal(advFinalWait.stage, 'final_statement'); assert.equal(advFinalWait.nextRole, 'plaintiff');
    assert.equal(submissions.length, subBefore + 2, '四处等待均立即停（身份/调查/第2轮辩论/最后陈述）无后续 AI');
    rev = advFinalWait.run.revision;
    const sp10 = await ok('/trial/speak', { id: procRun.id, text: '原告最后陈述合成。', expectedRevision: rev });
    assert.equal(sp10.run.stage, 'final_statement'); assert.equal(sp10.run.nextRole, 'defendant'); rev = sp10.run.revision;
    const sp11 = await ok('/trial/speak', { id: procRun.id, text: '被告最后陈述合成。', expectedRevision: rev });
    assert.equal(submissions.length, subBefore + 3, '最后发言后只执行下一步（调解一次）');
    assert.equal(sp11.status, 'active'); assert.equal(sp11.run.stage, 'court_summary'); assert.equal(sp11.run.nextRole, 'judge'); assert.equal(sp11.run.waiting, false);
    rev = sp11.run.revision;
    const advSummary = await ok('/trial/advance', { id: procRun.id, expectedRevision: rev });
    assert.equal(submissions.length, subBefore + 4);
    assert.equal(advSummary.status, 'completed'); assert.equal(advSummary.run.status, 'completed'); assert.equal(advSummary.run.stage, 'finished');
    const finalRev = advSummary.run.revision;

    // 报告：四类 kind、完整 transcript、源版本/模型名/人工接管/推演估计/未核来源
    const procReport = await ok('/trial/report?id=' + encodeURIComponent(procRun.id));
    assert.equal(procReport.mode, 'procedure'); assert.equal(procReport.status, 'completed'); assert.equal(procReport.partial, false);
    assert.ok(Array.isArray(procReport.transcript) && procReport.transcript.length >= 15);
    const kinds = new Set(procReport.transcript.map(t => t.kind));
    for (const k of ['human', 'model', 'assumption', 'cited']) assert.ok(kinds.has(k), 'transcript kind ' + k);
    assert.deepEqual(procReport.sourceVersions.models, { plaintiff: 'syn-plaintiff-model', defendant: 'syn-defendant-model', judge: 'syn-judge-model' });
    assert.equal(procReport.sourceVersions.caseId, caseId);
    assert.equal(typeof procReport.sourceVersions.caseRevision, 'number');
    assert.ok(procReport.sourceVersions.evidence.some(e => e.id === ev1 && e.pages === 2 && typeof e.revision === 'number'));
    assert.ok(procReport.sourceVersions.evidence.some(e => e.id === ev2 && e.pages === 1 && typeof e.revision === 'number'));
    const citedTurn = procReport.transcript.find(t => t.kind === 'cited' && t.speaker === ev1);
    assert.ok(citedTurn && citedTurn.cited && citedTurn.cited.page === 2 && citedTurn.cited.inScope === true);
    const assumptionTurn = procReport.transcript.find(t => t.kind === 'assumption');
    assert.ok(assumptionTurn && /假设/.test(assumptionTurn.text));
    const modelTurn = procReport.transcript.find(t => t.kind === 'model' && t.text.includes('评议总结'));
    assert.ok(modelTurn && modelTurn.display.includes('推演估计'), '百分比标推演估计');
    assert.ok(procReport.humanTakeovers.some(h => h.text === '原告代理人合成陈述：我方为原告，委托手续齐全。'));
    assert.ok(procReport.markdown.includes('模拟庭审演练报告'));
    assert.ok(procReport.markdown.includes('不是真实庭审笔录'));
    assert.ok(procReport.markdown.includes('人类陈述') && procReport.markdown.includes('演练发言') && procReport.markdown.includes('模型假设') && procReport.markdown.includes('引用原文'));
    assert.ok(procReport.markdown.includes('推演估计'));
    assert.ok(procReport.markdown.includes('未核来源'));
    assert.ok(procReport.markdown.includes('syn-plaintiff-model'));
    assert.ok(procReport.markdown.includes('合成原告公司'));

    // DOCX 导出（现 docs /review/revisions，Markdown→DOCX 保真）
    const exported = await ok('/trial/export', { id: procRun.id, author: '合成律师', expectedRevision: finalRev });
    assert.equal(docsRequests.length, 1);
    assert.equal(docsRequests[0].filename, '模拟庭审报告-' + procRun.id + '.docx');
    assert.deepEqual(docsRequests[0].edits, []);
    assert.equal(docsRequests[0].author, '合成律师');
    assert.ok(docsRequests[0].text.includes('模拟庭审演练报告'));
    assert.ok(docsRequests[0].text.includes('syn-judge-model'));
    assert.ok(docsRequests[0].text.includes('原告代理人合成陈述：我方为原告，委托手续齐全。'));
    assert.equal(exported.filename, '模拟庭审报告-' + procRun.id + '.docx');
    assert.equal(exported.source, 'docs/review/revisions');
    assert.equal(exported.bytes, docsRequests[0].text.length);
    assert.ok(docsRequests[0].text.includes('未核来源'));
    assert.ok(docsRequests[0].text.includes('待核'));
    assert.ok(docsRequests[0].text.includes('人类陈述'));
    // 演练不改写原卷宗/正式证据
    const caseAfterProc = await ok('/workbench/case?id=' + encodeURIComponent(caseId));
    assert.equal(caseAfterProc.case.title, 'P04-W08 合成庭审案');
    const ev1Read = await ok('/evidence/text?evidenceId=' + encodeURIComponent(ev1));
    assert.ok(ev1Read.text.includes('合成公司已交付设备'), '演练不改写原证据正文');
    assert.ok(procReport.transcript.filter(t => t.kind === 'model').every(t => typeof t.usage.promptTokens === 'number'), '每角色显示真实 usage');

    // 法官视角模式完整演练与报告（四模式报告均可取得）
    fake.script([
      { text: `法官焦点合成：争议焦点为交付与付款。\n[引用:${ev1}#1]` },
      { text: '法官证据合成：原告证据证明力较强。' },
      { text: '法官提问合成：被告是否收到货物？' },
      { text: `法官评议合成：风险评估中，胜诉概率约 55%。\n假设：该比例仅为推演估计。\n[引用:${ev1}#2]` },
    ]);
    const judgeStart = await ok('/trial/start', { caseId, mode: 'judge', roles: [{ role: 'judge', model: 'syn-judge-model' }], evidenceIds: [ev1], focusIds: [] });
    const jBefore = submissions.length;
    let jRev = judgeStart.run.revision;
    for (let i = 0; i < 4; i += 1) {
      const step = await ok('/trial/advance', { id: judgeStart.run.id, expectedRevision: jRev });
      jRev = step.run.revision;
      assert.equal(step.run.nextRole, i < 3 ? 'judge' : '');
    }
    assert.equal(submissions.length, jBefore + 4, '法官视角四阶段四回合');
    assert.ok(submissions.at(-4).prompt.includes('争议焦点'));
    assert.ok(submissions.at(-4).prompt.includes('合成设备买卖合同于2026年3月1日签订'));
    assert.match(submissions.at(-4).prompt, /【第 1 页/);
    assert.ok(!submissions.at(-4).prompt.includes('合成付款凭证十万元'), '未选证据不进法官视角 prompt');
    const judgeItem = await ok('/trial/item?id=' + encodeURIComponent(judgeStart.run.id));
    assert.equal(judgeItem.run.status, 'completed');
    assert.ok(judgeItem.turns.filter(t => t.kind === 'model').every(t => typeof t.usage.promptTokens === 'number'));
    const judgeReport = await ok('/trial/report?id=' + encodeURIComponent(judgeStart.run.id));
    assert.equal(judgeReport.mode, 'judge'); assert.equal(judgeReport.status, 'completed');
    assert.ok(judgeReport.transcript.length >= 4);
    assert.ok(judgeReport.transcript.some(t => t.kind === 'cited'));
    assert.ok(judgeReport.transcript.some(t => t.kind === 'assumption'));
    assert.ok(judgeReport.markdown.includes('推演估计'));
    assert.ok(judgeReport.markdown.includes('syn-judge-model'));
    assert.ok(judgeReport.markdown.includes('法官视角'));
    assert.ok(judgeReport.markdown.includes('假设：该比例仅为推演估计'));

    // 二审样本：appeal_statement 阶段存在且在 rights_notice 之后
    fake.script([{ text: '二审合成开庭。' }, { text: '二审合成权利义务告知。' }]);
    const second = await ok('/trial/start', { caseId, mode: 'procedure', roles: roleCfg, evidenceIds: [ev1], focusIds: [], level: 'second', rounds: 1 });
    assert.ok(second.stagePlan.some(s => s.stage === 'appeal_statement' && s.waiting === true), '二审含上诉阶段等待');
    const idxAppeal = second.stagePlan.findIndex(s => s.stage === 'appeal_statement');
    assert.ok(idxAppeal > 0 && second.stagePlan[idxAppeal - 1].stage === 'rights_notice');
    let sRev = 1;
    const sAdv1 = await ok('/trial/advance', { id: second.run.id, expectedRevision: sRev }); sRev = sAdv1.run.revision;
    const sSp1 = await ok('/trial/speak', { id: second.run.id, text: '二审原告身份合成。', expectedRevision: sRev }); sRev = sSp1.run.revision;
    const sSp2 = await ok('/trial/speak', { id: second.run.id, text: '二审被告身份合成。', expectedRevision: sRev }); sRev = sSp2.run.revision;
    assert.equal(sSp2.run.stage, 'appeal_statement'); assert.equal(sSp2.run.nextRole, 'plaintiff'); assert.equal(sSp2.run.status, 'waiting');
    const sSp3 = await ok('/trial/speak', { id: second.run.id, text: '上诉人合成上诉请求：请求撤销一审判决。', expectedRevision: sRev }); sRev = sSp3.run.revision;
    assert.equal(sSp3.run.stage, 'plaintiff_statement');
    const secondCancel = await ok('/trial/cancel', { id: second.run.id });
    assert.equal(secondCancel.run.status, 'cancelled');

    // ── 3. 重启恢复（真实宿主 dispose/remount）后同 stage/round/next_role 且不重跑 ──
    fake.script([{ text: '恢复测试：宣布开庭。' }]);
    const recStart = await ok('/trial/start', { caseId, mode: 'procedure', roles: roleCfg, evidenceIds: [], focusIds: [], level: 'first', rounds: 2 });
    const recAdv = await ok('/trial/advance', { id: recStart.run.id, expectedRevision: 1 });
    assert.equal(recAdv.status, 'waiting'); assert.equal(recAdv.stage, 'identity_check'); assert.equal(recAdv.nextRole, 'plaintiff');
    const recRev = recAdv.run.revision;
    const subBeforeReopen = submissions.length;
    const beforeItem = await ok('/trial/item?id=' + encodeURIComponent(recStart.run.id));
    await rig.reopen();
    const afterItem = await ok('/trial/item?id=' + encodeURIComponent(recStart.run.id));
    assert.equal(afterItem.run.stage, beforeItem.run.stage); assert.equal(afterItem.run.round, beforeItem.run.round); assert.equal(afterItem.run.nextRole, beforeItem.run.nextRole);
    assert.equal(afterItem.run.revision, recRev); assert.equal(afterItem.turns.length, beforeItem.turns.length);
    assert.equal(submissions.length, subBeforeReopen, '重启后不重跑');
    const recSpeak = await ok('/trial/speak', { id: recStart.run.id, text: '重启后原告身份陈述。', expectedRevision: recRev });
    assert.equal(recSpeak.status, 'waiting'); assert.equal(recSpeak.run.stage, 'identity_check'); assert.equal(recSpeak.run.nextRole, 'defendant');
    await ok('/trial/cancel', { id: recStart.run.id });
    const runsPage1 = await ok('/trial/runs?caseId=' + encodeURIComponent(caseId) + '&page=1&pageSize=2');
    assert.equal(runsPage1.page, 1); assert.equal(runsPage1.pageSize, 2); assert.ok(runsPage1.items.length <= 2); assert.ok(runsPage1.total >= 3);
    const runsPage2 = await ok('/trial/runs?caseId=' + encodeURIComponent(caseId) + '&page=2&pageSize=2');
    assert.equal(runsPage2.page, 2);
    assert.notEqual(runsPage2.items[0].id, runsPage1.items[0].id);

    // ── 4. adversarial 对抗质证：正文+页码内联 / 诱饵拒绝 / 跳过/下一份/结束 / 空报告 partial ──
    fake.script([]);
    const emptyAdv = await ok('/trial/start', { caseId, mode: 'adversarial', roles: roleCfg, evidenceIds: [ev1], focusIds: [] });
    const emptyRep = await ok('/trial/report?id=' + encodeURIComponent(emptyAdv.run.id));
    assert.equal(emptyRep.mode, 'adversarial'); assert.deepEqual(emptyRep.transcript, []); assert.equal(emptyRep.partial, true);
    assert.notEqual(emptyRep.status, 'no_data'); assert.equal(emptyRep.no_data, undefined);
    assert.ok(emptyRep.markdown.includes('partial'));
    await ok('/trial/cancel', { id: emptyAdv.run.id });

    fake.script([{ text: `合成质证一：真实性存疑。\n假设：采信概率 40%。\n[引用:${ev1}#2]` }]);
    const advA = await ok('/trial/start', { caseId, mode: 'adversarial', roles: roleCfg, evidenceIds: [ev1], focusIds: [] });
    const beforeA = submissions.length;
    const aStep = await ok('/trial/advance', { id: advA.run.id, expectedRevision: 1 });
    assert.equal(submissions.length, beforeA + 1);
    const aPrompt = submissions.at(-1).prompt;
    assert.ok(aPrompt.includes('合成设备买卖合同于2026年3月1日签订'));
    assert.match(aPrompt, /【第 1 页/); assert.match(aPrompt, /【第 2 页/);
    assert.ok(aPrompt.includes('合成相对方称未收到任何设备'));
    assert.ok(aPrompt.includes('证明目的'), '质证规则含证明目的不当已证明事实');
    assert.ok(!aPrompt.includes('合成付款凭证十万元'), '未选证据正文不进质证 prompt');
    assert.equal(aStep.status, 'waiting'); assert.equal(aStep.run.stage, 'cross_exam'); assert.equal(aStep.run.nextRole, 'human'); assert.equal(aStep.run.round, 1);
    await bad('/trial/speak', { id: advA.run.id, text: '随便说说', expectedRevision: aStep.run.revision }, 400, 'invalid_command');
    const aAdv = await ok('/trial/advance', { id: advA.run.id, expectedRevision: aStep.run.revision });
    assert.equal(aAdv.status, 'waiting'); assert.equal(submissions.length, beforeA + 1, '质证决定等待不发模型');
    const aItem = await ok('/trial/item?id=' + encodeURIComponent(advA.run.id));
    assert.ok(aItem.turns.some(t => t.kind === 'cited' && t.speaker === ev1));
    assert.ok(aItem.turns.some(t => t.kind === 'assumption'));
    const aNext = await ok('/trial/speak', { id: advA.run.id, text: '下一份', expectedRevision: aAdv.run.revision });
    assert.equal(aNext.status, 'completed'); assert.equal(submissions.length, beforeA + 1);

    fake.script([{ text: `合成质证二：合法性存疑。\n[引用:${ev1}#1]` }]);
    const advB = await ok('/trial/start', { caseId, mode: 'adversarial', roles: roleCfg, evidenceIds: [ev1, ev2], focusIds: [] });
    const beforeB = submissions.length;
    const bStep = await ok('/trial/advance', { id: advB.run.id, expectedRevision: 1 });
    assert.equal(submissions.length, beforeB + 1);
    assert.equal(bStep.run.stage, 'cross_exam'); assert.equal(bStep.run.round, 1); assert.equal(bStep.run.nextRole, 'human');
    const bSkip = await ok('/trial/speak', { id: advB.run.id, text: '跳过', expectedRevision: bStep.run.revision });
    assert.equal(bSkip.status, 'completed'); assert.equal(submissions.length, beforeB + 1, '跳过不调用剩余证据模型');
    const bRep = await ok('/trial/report?id=' + encodeURIComponent(advB.run.id));
    assert.deepEqual(bRep.skippedEvidenceIds, [ev2]);
    assert.ok(bRep.transcript.some(t => t.kind === 'human' && t.text === '跳过'));

    fake.script([{ text: `合成质证三：关联性存疑。\n[引用:${ev1}#1]` }, { text: `合成质证四：证明力弱。\n[引用:${ev2}#1]` }]);
    const advC = await ok('/trial/start', { caseId, mode: 'adversarial', roles: roleCfg, evidenceIds: [ev1, ev2], focusIds: [] });
    const beforeC = submissions.length;
    const cStep1 = await ok('/trial/advance', { id: advC.run.id, expectedRevision: 1 });
    assert.equal(submissions.length, beforeC + 1);
    const cNext = await ok('/trial/speak', { id: advC.run.id, text: '下一份', expectedRevision: cStep1.run.revision });
    assert.equal(submissions.length, beforeC + 2, '下一份只执行下一份证据 turnOnce');
    assert.ok(submissions.at(-1).prompt.includes('合成付款凭证十万元'));
    assert.equal(cNext.status, 'waiting'); assert.equal(cNext.run.round, 2); assert.equal(cNext.run.nextRole, 'human');
    const cEnd = await ok('/trial/speak', { id: advC.run.id, text: '结束', expectedRevision: cNext.run.revision });
    assert.equal(cEnd.status, 'completed'); assert.equal(submissions.length, beforeC + 2, '人工结束不自动发总结/不追加模型');
    const cRep = await ok('/trial/report?id=' + encodeURIComponent(advC.run.id));
    assert.equal(cRep.endedByUser, true);
    assert.equal(cRep.transcript.filter(t => t.kind === 'model').length, 2);

    // ── 5. debate 焦点辩论：焦点选择 / 多轮反驳 / 结束辩论不自动总结 ──
    fake.script([{ text: `合成辩论反驳第1轮：[引用:${ev1}#1]` }, { text: `合成辩论反驳第2轮：[引用:${ev1}#2]` }]);
    const deb = await ok('/trial/start', { caseId, mode: 'debate', roles: roleCfg, evidenceIds: [ev1], focusIds: ['焦点甲：设备是否交付', '焦点乙：付款条件是否成就'], rounds: 2 });
    assert.equal(deb.run.stage, 'focus_select'); assert.equal(deb.run.nextRole, 'human'); assert.equal(deb.run.status, 'waiting'); assert.equal(deb.run.waiting, true);
    const debBefore = submissions.length;
    const debAdv = await ok('/trial/advance', { id: deb.run.id, expectedRevision: deb.run.revision });
    assert.equal(debAdv.status, 'waiting'); assert.equal(submissions.length, debBefore);
    await bad('/trial/speak', { id: deb.run.id, text: '9', expectedRevision: debAdv.run.revision }, 400, 'focus_invalid');
    const debFocus = await ok('/trial/speak', { id: deb.run.id, text: '2', expectedRevision: debAdv.run.revision });
    assert.equal(debFocus.status, 'waiting'); assert.equal(debFocus.run.stage, 'court_debate'); assert.equal(debFocus.run.round, 1); assert.equal(debFocus.run.nextRole, 'plaintiff');
    assert.equal(submissions.length, debBefore);
    const debItem = await ok('/trial/item?id=' + encodeURIComponent(deb.run.id));
    assert.ok(debItem.turns.some(t => t.kind === 'human' && t.stage === 'focus_select' && t.text === '焦点乙：付款条件是否成就'));
    const debArg1 = await ok('/trial/speak', { id: deb.run.id, text: '我方论点一：设备未交付。', expectedRevision: debFocus.run.revision });
    assert.equal(submissions.length, debBefore + 1, '辩论论点后只反驳一次');
    assert.ok(submissions.at(-1).prompt.includes('焦点乙：付款条件是否成就'));
    assert.ok(submissions.at(-1).prompt.includes('合成设备买卖合同于2026年3月1日签订'));
    assert.equal(debArg1.status, 'waiting'); assert.equal(debArg1.run.stage, 'court_debate'); assert.equal(debArg1.run.round, 2); assert.equal(debArg1.run.nextRole, 'plaintiff');
    const debArg2 = await ok('/trial/speak', { id: deb.run.id, text: '我方论点二：付款条件未成就。', expectedRevision: debArg1.run.revision });
    assert.equal(submissions.length, debBefore + 2);
    assert.equal(debArg2.status, 'completed'); assert.equal(debArg2.run.status, 'completed');
    const debRep = await ok('/trial/report?id=' + encodeURIComponent(deb.run.id));
    assert.ok(debRep.transcript.some(t => t.kind === 'model' && t.text.includes('辩论反驳第2轮')));
    assert.ok(debRep.markdown.includes('已选辩论焦点'));

    fake.script([]);
    const deb2 = await ok('/trial/start', { caseId, mode: 'debate', roles: roleCfg, evidenceIds: [ev1], focusIds: ['焦点丙：合同效力'], rounds: 2 });
    const deb2Before = submissions.length;
    const deb2Focus = await ok('/trial/speak', { id: deb2.run.id, text: '焦点丙：合同效力', expectedRevision: deb2.run.revision });
    assert.equal(deb2Focus.status, 'waiting'); assert.equal(deb2Focus.run.stage, 'court_debate'); assert.equal(deb2Focus.run.nextRole, 'plaintiff');
    const deb2End = await ok('/trial/speak', { id: deb2.run.id, text: '结束辩论', expectedRevision: deb2Focus.run.revision });
    assert.equal(deb2End.status, 'completed'); assert.equal(submissions.length, deb2Before, '人工结束不自动发总结');
    const deb2Rep = await ok('/trial/report?id=' + encodeURIComponent(deb2.run.id));
    assert.equal(deb2Rep.endedByUser, true);
    assert.equal(deb2Rep.transcript.filter(t => t.kind === 'model').length, 0);

    // ── 6. 失败/等待过期/预算耗尽 → 真实 partial + 具名失败角色 + usage 对账；取消 interrupt+终态；并发互斥 ──
    fake.script([{ fail: 'model_unavailable', message: '合成模型不可用' }]);
    const failStart = await ok('/trial/start', { caseId, mode: 'judge', roles: [{ role: 'judge', model: 'syn-judge-model' }], evidenceIds: [ev1], focusIds: [] });
    const failRes = await req('/trial/advance', { id: failStart.run.id, expectedRevision: 1 });
    assert.equal(failRes.status, 502, JSON.stringify(failRes.body));
    assert.equal(failRes.body.code, 'turn_failed');
    assert.match(failRes.body.message, /judge/); assert.match(failRes.body.message, /model_unavailable/);
    const failItem = await ok('/trial/item?id=' + encodeURIComponent(failStart.run.id));
    assert.equal(failItem.run.status, 'partial');
    assert.equal(failItem.failures.length, 1); assert.equal(failItem.failures[0].role, 'judge');
    assert.ok(failItem.turns.some(t => t.kind === 'model' && t.text === '' && t.usage?.error?.code === 'turn_failed'));
    const failReport = await ok('/trial/report?id=' + encodeURIComponent(failStart.run.id));
    assert.equal(failReport.partial, true); assert.equal(failReport.failures.length, 1); assert.ok(failReport.usage.failedTurns >= 1);
    await bad('/trial/advance', { id: failStart.run.id, expectedRevision: failItem.run.revision }, 409, 'run_not_active');

    fake.script([{ expired: true }]);
    const expStart = await ok('/trial/start', { caseId, mode: 'judge', roles: [{ role: 'judge', model: 'syn-judge-model' }] });
    const expRes = await req('/trial/advance', { id: expStart.run.id, expectedRevision: 1 });
    assert.equal(expRes.status, 502); assert.match(expRes.body.message, /expired/);
    const expItem = await ok('/trial/item?id=' + encodeURIComponent(expStart.run.id));
    assert.equal(expItem.run.status, 'partial'); assert.equal(expItem.failures[0].role, 'judge');

    fake.script([{ fail: 'budget_exhausted', message: '合成额度耗尽' }]);
    const budStart = await ok('/trial/start', { caseId, mode: 'judge', roles: [{ role: 'judge', model: 'syn-judge-model' }] });
    const budRes = await req('/trial/advance', { id: budStart.run.id, expectedRevision: 1 });
    assert.equal(budRes.status, 502); assert.match(budRes.body.message, /budget_exhausted/);
    const budItem = await ok('/trial/item?id=' + encodeURIComponent(budStart.run.id));
    assert.equal(budItem.run.status, 'partial'); assert.equal(budItem.failures[0].role, 'judge');

    // 取消：对在途 turn interrupt(discard:false) + 等终态 + 晚到 completed 不复活
    fake.script([{ wait: true, text: '晚到的完整回应不应生效' }]);
    const cRun = await ok('/trial/start', { caseId, mode: 'judge', roles: [{ role: 'judge', model: 'syn-judge-model' }] });
    const advPending = req('/trial/advance', { id: cRun.run.id, expectedRevision: 1 });
    for (let i = 0; i < 200 && !fake.held(); i += 1) await sleep(15);
    assert.ok(fake.held(), '取消前回合已在途');
    await sleep(120);
    const cCancel = await ok('/trial/cancel', { id: cRun.run.id });
    assert.equal(cCancel.run.status, 'cancelled');
    assert.equal(cCancel.interrupted.length, 1);
    assert.equal(interrupts.length, 1); assert.equal(interrupts[0].body.discard, false); assert.equal(interrupts[0].body.reason, 'user-stop');
    const advCanceled = await advPending;
    assert.equal(advCanceled.status, 409, JSON.stringify(advCanceled.body)); assert.equal(advCanceled.body.code, 'run_cancelled');
    const heldId = interrupts[0].turnId;
    fake.setTurn(heldId, { status: 'completed', items: [{ kind: 'assistant_text', text: '晚到过期回应' }], usage: { promptTokens: 777, completionTokens: 1, totalTokens: 778 } });
    await sleep(80);
    const cItem = await ok('/trial/item?id=' + encodeURIComponent(cRun.run.id));
    assert.equal(cItem.run.status, 'cancelled');
    assert.ok(!cItem.turns.some(t => String(t.text || '').includes('晚到过期回应')), '过期回应不复活');
    assert.ok(cItem.failures.some(f => f.role === 'judge'));
    assert.ok(!JSON.stringify(cItem.turns).includes('777'), '晚到 usage 不并入');
    await bad('/trial/advance', { id: cRun.run.id, expectedRevision: cItem.run.revision }, 409, 'run_not_active');

    // 并发互斥：同 run 双 advance 只一个生效
    fake.script([{ wait: true, text: '并发唯一结果' }, { wait: true, text: '第二结果不应被用' }]);
    const kRun = await ok('/trial/start', { caseId, mode: 'judge', roles: [{ role: 'judge', model: 'syn-judge-model' }] });
    const subBeforeK = submissions.length;
    const p1 = req('/trial/advance', { id: kRun.run.id, expectedRevision: 1 });
    for (let i = 0; i < 200 && !fake.held(); i += 1) await sleep(15);
    assert.ok(fake.held());
    await sleep(80);
    const r2 = await req('/trial/advance', { id: kRun.run.id, expectedRevision: 1 });
    assert.equal(r2.status, 409, JSON.stringify(r2.body));
    assert.ok(['run_busy', 'revision_conflict'].includes(r2.body.code));
    assert.ok(fake.release('并发唯一结果'));
    const r1 = await p1;
    assert.equal(r1.status, 200, JSON.stringify(r1.body));
    assert.equal(submissions.length, subBeforeK + 1, '并发双 advance 只执行一个 turn');
    const kItem = await ok('/trial/item?id=' + encodeURIComponent(kRun.run.id));
    assert.equal(kItem.run.stage, 'judge_evidence');
    assert.equal(kItem.turns.filter(t => t.kind === 'model' && t.text).length, 1);

    // ── 7. 执行立场编排（exec-inv）：未知不自动债权人 / 同名歧义 / debtor+creditor / stale / 三栏 ──
    caseRevision = (await ok('/workbench/case?id=' + encodeURIComponent(caseId))).case.revision;
    const subBeforeExec = submissions.length, thrBeforeExec = threadSeq;
    const unk = await ok('/exec-inv/stance', { caseId, stance: 'unknown', partyId: pPrimary.id, partyRevision: caseRevision });
    assert.equal(unk.run.stance, 'unknown'); assert.equal(unk.run.status, 'active');
    await bad('/exec-inv/phase', { id: unk.run.id, phase: 'prompt_asset', expectedRevision: unk.run.revision }, 409, 'stance_unconfirmed');
    assert.equal(submissions.length, subBeforeExec, '未知立场不自动发查询');
    assert.equal(threadSeq, thrBeforeExec);
    await bad('/exec-inv/stance', { caseId, stance: 'plaintiff', partyId: pPrimary.id, partyRevision: caseRevision }, 400, 'invalid_stance');
    await bad('/exec-inv/stance', { caseId, stance: 'debtor', partyId: sameNameIds[0], partyRevision: caseRevision + 9 }, 409, 'party_revision_conflict');
    const execRuns0 = await ok('/exec-inv/runs?caseId=' + encodeURIComponent(caseId));
    const amb = await bad('/exec-inv/stance', { caseId, stance: 'debtor', partyId: '合成同名公司', partyRevision: caseRevision }, 400, 'party_ambiguous');
    assert.equal(amb.candidates.length, 2);
    const execRuns1 = await ok('/exec-inv/runs?caseId=' + encodeURIComponent(caseId));
    assert.equal(execRuns1.total, execRuns0.total, '同名歧义未建 run 不发查询');
    assert.equal(submissions.length, subBeforeExec);
    assert.equal(threadSeq, thrBeforeExec);
    const thirdStance = await ok('/exec-inv/stance', { caseId, stance: 'creditor', partyId: thirdParty.id, partyRevision: caseRevision });
    assert.equal(thirdStance.run.partyId, thirdParty.id);
    assert.notEqual(thirdStance.run.partyId, pPrimary.id);
    assert.equal(thirdStance.run.stance, 'creditor');

    const debtorTexts = [
      `### 引用材料\n- 合成合同第1页 [引用:${ev1}#1]\n### 裁判认定\n- 合成裁判认定：交付事实待查（待核）\n### 律师判断\n- 我方风险敞口：设备可能被查封（待核）\n依据民法典第509条。`,
      `### 引用材料\n- 合成异议依据 [引用:${ev1}#2]\n### 裁判认定\n- 合成相反材料：无\n### 律师判断\n- 财产豁免主张（生活必需品）应在执行异议中提出。`,
      `### 引用材料\n- 合规提醒 [引用:${ev1}#1]\n### 裁判认定\n- 无\n### 律师判断\n- 执行期间避免转移财产；不教唆隐匿/逃避执行。`,
      `### 引用材料\n- 和解建议\n### 裁判认定\n- 无\n### 律师判断\n- 和解空间与履行安排：分期履行。`,
    ];
    fake.script(debtorTexts.map(text => ({ text })));
    const dbStance = await ok('/exec-inv/stance', { caseId, stance: 'debtor', partyId: sameNameIds[0], partyRevision: caseRevision, materialIds: [ev1] });
    assert.equal(dbStance.run.stance, 'debtor'); assert.equal(dbStance.run.partyId, sameNameIds[0]); assert.equal(dbStance.run.status, 'active');
    let dbRun = dbStance.run;
    await bad('/exec-inv/phase', { id: dbRun.id, phase: 'objection', expectedRevision: dbRun.revision }, 400, 'phase_order');
    const ph1 = await ok('/exec-inv/phase', { id: dbRun.id, phase: 'prompt_asset', expectedRevision: dbRun.revision, materialIds: [ev1] });
    assert.equal(ph1.phase.status, 'completed');
    assert.ok(ph1.phase.columns.materials.some(l => l.includes('合成合同第1页')));
    assert.ok(ph1.phase.columns.adjudicated.some(l => l.includes('合成裁判认定')));
    assert.ok(ph1.phase.columns.counsel.some(l => l.includes('我方风险敞口')));
    assert.ok(ph1.phase.markedText.includes('第509条。（待核）'), ph1.phase.markedText);
    assert.ok(ph1.phase.markedText.includes('（待核）'));
    const scope1 = ph1.run.inputs.find(x => x.kind === 'scope');
    assert.equal(scope1.frozen, true); assert.equal(scope1.materials.length, 1); assert.equal(scope1.materials[0].id, ev1); assert.equal(typeof scope1.materials[0].revision, 'number');
    const p1sub = submissions.at(-1);
    assert.equal(p1sub.toolPolicy, 'none'); assert.equal(p1sub.mode, 'agent');
    assert.ok(p1sub.prompt.includes('本报告服务防御立场'));
    assert.ok(p1sub.prompt.includes('被执行人'));
    assert.ok(p1sub.prompt.includes('合成设备买卖合同于2026年3月1日签订'));
    assert.match(p1sub.prompt, /【第 1 页/);
    assert.ok(p1sub.prompt.includes('三栏分列'));
    assert.ok(p1sub.prompt.includes('待核'));
    dbRun = ph1.run;
    await bad('/exec-inv/publish', { id: dbRun.id, expectedRevision: dbRun.revision }, 409, 'phases_incomplete');
    for (const phase of ['objection', 'compliance', 'settlement']) {
      const r = await ok('/exec-inv/phase', { id: dbRun.id, phase, expectedRevision: dbRun.revision });
      assert.equal(r.phase.status, 'completed'); dbRun = r.run;
    }
    assert.equal(dbRun.status, 'ready');
    const pub = await ok('/exec-inv/publish', { id: dbRun.id, expectedRevision: dbRun.revision });
    assert.equal(pub.stale, false); assert.equal(pub.current, true); assert.equal(pub.readOnly, false);
    const rep = pub.report;
    assert.equal(rep.stance, 'debtor'); assert.equal(rep.defenseNotice, '本报告服务防御立场'); assert.equal(rep.defense, true);
    assert.ok(rep.stanceLabel.includes('防御立场'));
    assert.ok(rep.markdown.includes('防御立场'));
    assert.ok(rep.markdown.includes('我方风险敞口'));
    assert.ok(rep.markdown.includes('异议'));
    assert.ok(rep.markdown.includes('和解与履行安排'));
    assert.ok(rep.markdown.includes('### 引用材料') && rep.markdown.includes('### 裁判认定') && rep.markdown.includes('### 律师判断'));
    assert.ok(rep.markdown.includes('待核'));
    assert.ok(rep.sections.materials.length >= 4 && rep.sections.adjudicated.length >= 1 && rep.sections.counsel.length >= 4);
    assert.ok(rep.pendingReview.some(l => l.includes('第509条') && l.includes('待核')));
    assert.ok(rep.pendingReview.some(l => l.includes('豁免') && l.includes('待核')));
    assert.ok(rep.markdown.includes('不自动认定规避执行'));
    assert.equal(rep.sourceVersions.partyRevision, caseRevision);
    assert.equal(rep.sourceVersions.materials[0].id, ev1);
    const repGet = await ok('/exec-inv/report?id=' + encodeURIComponent(dbRun.id));
    assert.equal(repGet.stale, false); assert.equal(repGet.current, true); assert.equal(repGet.report.stance, 'debtor');
    const itemE = await ok('/exec-inv/item?id=' + encodeURIComponent(dbRun.id));
    assert.equal(itemE.run.status, 'published'); assert.equal(itemE.report.stance, 'debtor');
    const runsE = await ok('/exec-inv/runs?caseId=' + encodeURIComponent(caseId) + '&page=1&pageSize=2');
    assert.equal(runsE.pageSize, 2); assert.ok(runsE.items.length <= 2); assert.ok(runsE.total >= 2);
    const publishedDebtorId = dbRun.id;

    // creditor 立场（同名另一 partyId 独立）→ 可执行线索视角
    fake.script([
      { text: `### 引用材料\n- 可执行线索：银行账户\n### 裁判认定\n- 无\n### 律师判断\n- 可查控存款（待核）\n民法典第242条。` },
      { text: `### 引用材料\n- 相反材料\n### 裁判认定\n- 无\n### 律师判断\n- 异议抗辩点（待核）` },
      { text: `### 引用材料\n- 线索边界\n### 裁判认定\n- 无\n### 律师判断\n- 不自动认定规避执行` },
      { text: `### 引用材料\n- 和解\n### 裁判认定\n- 无\n### 律师判断\n- 分期履行安排` },
    ]);
    const crStance = await ok('/exec-inv/stance', { caseId, stance: 'creditor', partyId: sameNameIds[1], partyRevision: caseRevision });
    assert.equal(crStance.run.partyId, sameNameIds[1]); assert.notEqual(crStance.run.partyId, sameNameIds[0]);
    let crRun = crStance.run;
    const crPh1 = await ok('/exec-inv/phase', { id: crRun.id, phase: 'prompt_asset', expectedRevision: crRun.revision });
    const crPrompt = submissions.at(-1).prompt;
    assert.ok(crPrompt.includes('按可执行线索组织'));
    assert.ok(!crPrompt.includes('本报告服务防御立场'));
    crRun = crPh1.run;
    for (const phase of ['objection', 'compliance', 'settlement']) crRun = (await ok('/exec-inv/phase', { id: crRun.id, phase, expectedRevision: crRun.revision })).run;
    const crPub = await ok('/exec-inv/publish', { id: crRun.id, expectedRevision: crRun.revision });
    assert.equal(crPub.stale, false);
    assert.equal(crPub.report.stance, 'creditor'); assert.equal(crPub.report.defenseNotice, '');
    assert.ok(crPub.report.markdown.includes('可执行线索'));
    assert.ok(crPub.report.markdown.includes('申请执行人（债权人）'));
    assert.ok(!crPub.report.markdown.includes('本报告服务防御立场'));
    assert.ok(crPub.report.markdown.includes('不自动认定'));

    // 发布前 party_revision 变化 → stale=true（旧阶段可追溯但不充当前）
    fake.script(Array.from({ length: 4 }, (_, i) => ({ text: `### 引用材料\n- 阶段${i + 1}\n### 裁判认定\n- 无\n### 律师判断\n- 判断${i + 1}` })));
    let stRun = (await ok('/exec-inv/stance', { caseId, stance: 'debtor', partyId: sameNameIds[0], partyRevision: caseRevision })).run;
    for (const phase of ['prompt_asset', 'objection', 'compliance', 'settlement']) stRun = (await ok('/exec-inv/phase', { id: stRun.id, phase, expectedRevision: stRun.revision })).run;
    const caseCur = await ok('/workbench/case?id=' + encodeURIComponent(caseId));
    const saved = await ok('/workbench/save', { id: caseId, title: 'P04-W08 合成庭审案（改版）', party: '合成原告公司', our_role: '原告代理人', case_type: 'civil_first', case_status: 'draft', opened_on: '2026-12-01', closed_on: '', amount_cents: 0, agency_fee_cents: '', expectedRevision: caseCur.case.revision });
    assert.notEqual(saved.case.revision, caseCur.case.revision);
    const stalePub = await ok('/exec-inv/publish', { id: stRun.id, expectedRevision: stRun.revision });
    assert.equal(stalePub.stale, true); assert.equal(stalePub.current, false); assert.equal(stalePub.readOnly, true);
    assert.ok(stalePub.reasons.some(r => r.includes('party_revision') || r.includes('版本')), JSON.stringify(stalePub.reasons));
    assert.equal(stalePub.report, null); assert.equal(stalePub.run.stale, true);
    const stItem = await ok('/exec-inv/item?id=' + encodeURIComponent(stRun.id));
    assert.equal(stItem.stale, true); assert.equal(stItem.readOnly, true);
    await bad('/exec-inv/phase', { id: stRun.id, phase: 'prompt_asset', expectedRevision: stItem.run.revision }, 409, 'report_stale');

    // 已发布旧报告在 party_revision 变化后：GET 仍可追溯但标 stale/只读不冒当前
    const oldGet = await ok('/exec-inv/report?id=' + encodeURIComponent(publishedDebtorId));
    assert.equal(oldGet.stale, true); assert.equal(oldGet.readOnly, true); assert.equal(oldGet.current, false);
    assert.ok(oldGet.reasons.length > 0); assert.ok(oldGet.staleBanner.includes('已失效'));
    assert.ok(oldGet.report && oldGet.report.markdown.includes('防御立场'), '旧报告只读可查');
    assert.ok(oldGet.markdown.includes('防御立场'));
    const oldItem = await ok('/exec-inv/item?id=' + encodeURIComponent(publishedDebtorId));
    const oldPub = await ok('/exec-inv/publish', { id: publishedDebtorId, expectedRevision: oldItem.run.revision });
    assert.equal(oldPub.stale, true); assert.equal(oldPub.current, false); assert.equal(oldPub.readOnly, true);
    assert.ok(oldPub.report && oldPub.report.markdown.includes('防御立场'));

    // 发布前来源材料更新（inputs revision）→ stale=true
    const caseRev2 = saved.case.revision;
    fake.script(Array.from({ length: 4 }, (_, i) => ({ text: `### 引用材料\n- 材料阶段${i + 1}\n### 裁判认定\n- 无\n### 律师判断\n- 判断${i + 1}` })));
    let mRun = (await ok('/exec-inv/stance', { caseId, stance: 'debtor', partyId: sameNameIds[0], partyRevision: caseRev2, materialIds: [ev2] })).run;
    for (const phase of ['prompt_asset', 'objection', 'compliance', 'settlement']) mRun = (await ok('/exec-inv/phase', { id: mRun.id, phase, expectedRevision: mRun.revision })).run;
    await ok('/evidence/text', { evidenceId: ev2, text: '第1页：合成付款凭证十万元，备注预付款（材料已改版）。' });
    const staleInputs = await ok('/exec-inv/publish', { id: mRun.id, expectedRevision: mRun.revision });
    assert.equal(staleInputs.stale, true);
    assert.ok(staleInputs.reasons.some(r => r.includes(ev2)), JSON.stringify(staleInputs.reasons));

    // ── 8. 角色提示转写件与构建产物锚点 ──
    const rolesPath = join(rig.repo, 'packaging/assets-src/skills/trial-rehearsal/references/roles.md');
    assert.ok(existsSync(rolesPath), 'roles.md 资产存在');
    const rolesMd = readFileSync(rolesPath, 'utf8');
    assert.ok(rolesMd.includes('litigation-ref') && rolesMd.includes('agents.py:') && rolesMd.includes('adversarial_service.py:'));
    assert.ok(rolesMd.includes('推演估计（未经校准）'));
    assert.ok(rolesMd.includes('已删除/改写'));
    assert.ok(existsSync(join(rig.repo, 'packaging/assets-src/skills/trial-rehearsal/LICENSE.txt')));
    assert.ok(existsSync(join(rig.repo, 'packaging/assets-src/skills/trial-rehearsal/SOURCE.md')));
    const built = readFileSync(join(rig.repo, 'plugins/dsh-engine/cases/client/cases-client.js'), 'utf8');
    const escapeCjk = s => s.replace(/[^\x00-\x7F]/g, ch => '\\u' + ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0'));
    const hasBuilt = s => built.includes(escapeCjk(s));
    assert.equal(built.split('window.__ModuleLoader__.load(').length, 2, '单 factory 产物');
    for (const anchor of ['data-trial-panel', 'data-trial-mode', 'data-trial-role-model', 'data-trial-waiting-note', 'data-trial-kind', 'data-exec-panel', 'data-exec-stance', 'data-exec-party', 'data-exec-defense', 'data-exec-stale', 'data-exec-report']) assert.ok(built.includes(anchor), 'built anchor ' + anchor);
    for (const label of ['模拟庭审', '执行立场', '模型假设', '待核', '开始演练', '下一步', '提交发言', '生成报告', '导出 DOCX', '开始编排', '发布报告', '已失效（stale）', '本报告服务防御立场']) assert.ok(hasBuilt(label), 'built label ' + label);
    console.log('P04-W08 trial-rehearsal / exec-inv / wait / stale / client anchors PASS');
  } finally {
    await rig.close();
  }
})

section('P04-W09', '文档比对与版本对照（红线比对/双版本明细/多文对照表）', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs')
  const { default: assert } = await import('node:assert/strict')
  const { spawnSync } = await import('node:child_process')
  const { createHash } = await import('node:crypto')
  const { readFileSync } = await import('node:fs')
  const { join } = await import('node:path')

  const rig = await absorbRig({ plugins: ['docs'], domain: 'docs' })
  const pyCmd = process.platform === 'win32' ? 'py' : 'python3'
  const pyArgs = process.platform === 'win32' ? ['-X', 'utf8'] : []
  const sha = (b64) => createHash('sha256').update(Buffer.from(b64, 'base64')).digest('hex')
  const api = async (path, body) => {
    const res = await fetch(`${rig.base}/api/juscite-docs${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    return { status: res.status, body: await res.json() }
  }

  try {
    // ── Generate synthetic 3-version DOCX (v1, v2 w/ table row + pending revision, v3 w/ header change + new para) + 3 distinct contract DOCXs ──
    const genPy = `
import base64, io, json, zipfile

def make_docx(paragraphs, header_text='合同页眉V1', table_rows=None, pending_rev=None):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w', zipfile.ZIP_DEFLATED) as z:
        z.writestr('[Content_Types].xml', '''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>''')
        z.writestr('_rels/.rels', '''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>''')
        z.writestr('word/_rels/document.xml.rels', '''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>''')
        z.writestr('word/styles.xml', '''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"/>''')
        z.writestr('word/header1.xml', f'''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:p><w:r><w:t>{header_text}</w:t></w:r></w:p>
</w:hdr>''')
        body_parts = []
        for p in paragraphs:
            body_parts.append(f'<w:p><w:r><w:t>{p}</w:t></w:r></w:p>')
        if pending_rev:
            body_parts.append(f'<w:p><w:ins w:id="99" w:author="既有审阅者" w:date="2026-12-01T00:00:00Z"><w:r><w:t>{pending_rev}</w:t></w:r></w:ins></w:p>')
        if table_rows:
            rows_xml = ''.join(f'<w:tr><w:tc><w:p><w:r><w:t>{c1}</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>{c2}</w:t></w:r></w:p></w:tc></w:tr>' for c1, c2 in table_rows)
            body_parts.append(f'<w:tbl>{rows_xml}</w:tbl>')
        body_parts.append('<w:sectPr><w:headerReference w:type="default" r:id="rId1" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"/></w:sectPr>')
        z.writestr('word/document.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' + ''.join(body_parts) + '</w:body></w:document>')
    return base64.b64encode(buf.getvalue()).decode('ascii')

print(json.dumps({
    'v1': make_docx(['当事人：甲方与乙方', '合同价款为人民币100元'], '合同页眉V1', [('项1', '基础服务')]),
    'v2': make_docx(['当事人：甲方与乙方', '合同价款为人民币200元'], '合同页眉V1', [('项1', '基础服务'), ('项2', '增值服务')], pending_rev='既有审阅者新增待决句'),
    'v3': make_docx(['当事人：甲方与乙方', '合同价款为人民币200元', '新增补充条款段落'], '合同页眉V3', [('项1', '基础服务'), ('项2', '增值服务')]),
    'c1': make_docx(['当事人：甲公司与丙公司', '价款：5000元', '保密条款：双方须严格保密', '违约责任：赔偿损失']),
    'c2': make_docx(['当事人：甲公司与丁公司', '价款：8000元', '保密条款：保密期三年', '违约责任：违约金20%']),
    'c3': make_docx(['当事人：甲公司与戊公司', '价款：5000元', '违约责任：按实际损失赔偿']),
}))
`
    const genRes = spawnSync(pyCmd, [...pyArgs, '-c', genPy], { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 })
    assert.equal(genRes.status, 0, genRes.stderr)
    const fx = JSON.parse(genRes.stdout.trim())

    // Import v1, then save v2 and v3 as revisions of same document
    const imp1 = await api('/docx/import', { filename: '合成合同.docx', contentBase64: fx.v1 })
    assert.equal(imp1.status, 200, JSON.stringify(imp1.body))
    const docId = imp1.body.document.id
    const saveV2 = await api('/docx/save', { documentId: docId, expectedRevision: 1, contentBase64: fx.v2, note: 'v2 改金额加行带未决修订' })
    assert.equal(saveV2.status, 200, JSON.stringify(saveV2.body))
    const saveV3 = await api('/docx/save', { documentId: docId, expectedRevision: 2, contentBase64: fx.v3, note: 'v3 改页眉加段' })
    assert.equal(saveV3.status, 200, JSON.stringify(saveV3.body))

    const origV1Sha = sha((await api(`/docx/open?documentId=${encodeURIComponent(docId)}&revision=1`)).body.contentBase64)
    const origV2Sha = sha((await api(`/docx/open?documentId=${encodeURIComponent(docId)}&revision=2`)).body.contentBase64)
    const origV3Sha = sha((await api(`/docx/open?documentId=${encodeURIComponent(docId)}&revision=3`)).body.contentBase64)

    // ── 1) Redline compare v1 -> v2 twice -> stable diff_id, real w:ins/w:del, pending revision warning ──
    const cmp1 = await api('/comparison/run', { left: { documentId: docId, revision: 1 }, right: { documentId: docId, revision: 2 }, mode: 'redline' })
    assert.equal(cmp1.status, 200, JSON.stringify(cmp1.body))
    assert.equal(cmp1.body.engine, 'docxodus-14.3.0')
    assert.ok(cmp1.body.changes.length >= 1, 'v1→v2 应检出差异')
    assert.ok(cmp1.body.changes.every((c) => typeof c.diff_id === 'string' && c.diff_id.startsWith('d')), '每条差异须带稳定 diff_id')
    assert.ok(cmp1.body.pendingRevisions.rightCount >= 1, '应检出 v2 既有审阅者未决修订')
    assert.ok(cmp1.body.pendingRevisionsWarning, '须给出未决修订保留提示')
    assert.ok(cmp1.body.blacklineBase64, '须输出可下载红线 DOCX')

    // Verify redline DOCX contains genuine w:ins / w:del XML
    const xmlCheck = spawnSync(pyCmd, [...pyArgs, '-c', `
import base64, io, sys, zipfile
raw = base64.b64decode(sys.stdin.read())
with zipfile.ZipFile(io.BytesIO(raw)) as z:
    doc_xml = z.read('word/document.xml').decode('utf-8', errors='replace')
    print('INS=' + str('w:ins' in doc_xml) + ' DEL=' + str('w:del' in doc_xml))
`], { input: cmp1.body.blacklineBase64, encoding: 'utf8' })
    assert.ok(xmlCheck.stdout.includes('INS=True') || xmlCheck.stdout.includes('DEL=True'), `红线 DOCX 必须含真实修订: ${xmlCheck.stdout}`)

    const cmp2 = await api('/comparison/run', { left: { documentId: docId, revision: 1 }, right: { documentId: docId, revision: 2 }, mode: 'redline' })
    assert.deepEqual(
      cmp1.body.changes.map((c) => c.diff_id),
      cmp2.body.changes.map((c) => c.diff_id),
      '同对版本连续两次比较 diff_id 必须完全一致',
    )

    // ── 2) Swap direction flips left/right & clears old preview; v2->v3 header change ──
    const swapped = await api('/comparison/run', { left: { documentId: docId, revision: 1 }, right: { documentId: docId, revision: 2 }, swap: true, mode: 'redline' })
    assert.equal(swapped.status, 200)
    assert.equal(swapped.body.direction, 'swapped')
    assert.equal(swapped.body.previewCleared, true)
    assert.equal(swapped.body.left.revision, 2)
    assert.equal(swapped.body.right.revision, 1)

    const cmp23 = await api('/comparison/run', { left: { documentId: docId, revision: 2 }, right: { documentId: docId, revision: 3 }, mode: 'redline' })
    assert.equal(cmp23.status, 200)
    assert.ok(cmp23.body.changes.length >= 1, 'v2→v3 页眉/段改动应检出')

    // Verify original v1/v2/v3 bytes NEVER mutated
    assert.equal(sha((await api(`/docx/open?documentId=${encodeURIComponent(docId)}&revision=1`)).body.contentBase64), origV1Sha)
    assert.equal(sha((await api(`/docx/open?documentId=${encodeURIComponent(docId)}&revision=2`)).body.contentBase64), origV2Sha)
    assert.equal(sha((await api(`/docx/open?documentId=${encodeURIComponent(docId)}&revision=3`)).body.contentBase64), origV3Sha)
    console.log('[P04-W09] 1) 3-version redline compare, stable diff_id, swap & original integrity PASS')

    // ── 3) Expired expectedRevision 409, invalid mode enum, non-DOCX, abort, out-of-range diff_id ──
    const stale = await api('/comparison/run', { left: { documentId: docId, revision: 2 }, right: { documentId: docId, revision: 3 }, expectedRevision: 1, mode: 'redline' })
    assert.equal(stale.status, 409, '过期 expectedRevision 须返回 409')

    const fakeMode = await api('/comparison/run', { left: { documentId: docId, revision: 1 }, right: { documentId: docId, revision: 2 }, mode: 'semantic' })
    assert.equal(fakeMode.status, 400, '不得允许 full/structural/semantic 假枚举')

    const badDocx = await api('/comparison/run', { left: { documentId: docId, revision: 1 }, right: { contentBase64: Buffer.from('not a docx').toString('base64'), name: 'bad.txt' } })
    assert.equal(badDocx.status, 400, '非 DOCX 输入须具名拒绝')

    const unlocRes = await api('/comparison/run', { left: { documentId: docId, revision: 1 }, right: { documentId: docId, revision: 2 }, mode: 'redline', saveCopy: false, requestedIndex: 999 })
    assert.equal(unlocRes.status, 200)
    assert.equal(unlocRes.body.locatedDiff.diff_id, 'unlocated', '越界 diffNumber 不得归第一条')
    assert.equal(unlocRes.body.locatedDiff.located, false)

    // Abort cancellation produces zero output
    const ac = new AbortController()
    const abortPromise = fetch(`${rig.base}/api/juscite-docs/comparison/run`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ left: { documentId: docId, revision: 1 }, right: { documentId: docId, revision: 2 }, mode: 'redline' }),
      signal: ac.signal,
    })
    ac.abort()
    await assert.rejects(() => abortPromise)
    console.log('[P04-W09] 2) CAS 409, reject fake mode, non-DOCX, unlocated diff_id & abort PASS')

    // ── 4) Multi-doc comparison table (3 contracts -> 1+3+2=6 cols, Not stated, takeaways<=5, failed doc isolation) ──
    const ic1 = await api('/docx/import', { filename: '合同A.docx', contentBase64: fx.c1 })
    const ic2 = await api('/docx/import', { filename: '合同B.docx', contentBase64: fx.c2 })
    const ic3 = await api('/docx/import', { filename: '合同C.docx', contentBase64: fx.c3 })
    const tbl = await api('/comparison/table', {
      documentIds: [ic1.body.document.id, ic2.body.document.id, ic3.body.document.id, 'missing_doc_id'],
      topics: ['当事人', '价款', '保密条款', '违约责任'],
    })
    assert.equal(tbl.status, 200, JSON.stringify(tbl.body))
    assert.equal(tbl.body.columnCount, 6, '3 份有效合同列数须为 1+3+2=6')
    assert.equal(tbl.body.failedDocs.length, 1, '失败文档须单列不丢其他 3 份结果')
    const confRow = tbl.body.rows.find((r) => r.topic === '保密条款')
    assert.equal(confRow.cells[2].text, 'Not stated', '缺保密条款一格须如实写 Not stated')
    assert.ok(tbl.body.keyTakeaways.length <= 5, 'keyTakeaways 须 <= 5')
    assert.equal(tbl.body.triggersSigning, false)
    assert.equal(tbl.body.triggersEmail, false)
    console.log('[P04-W09] 3) multi-doc table (1+3+2=6 cols, Not stated, failed isolation, takeaways<=5) PASS')

    // ── 5) 60-diff text compare via real review-worker.py retains all 60 diffs with stable diff_id & source ──
    const linesA = Array.from({ length: 120 }, (_, i) => i % 2 === 0 ? `第${i + 1}条：原值A_${i}` : `不变条款_${i}`).join('\n')
    const linesB = Array.from({ length: 120 }, (_, i) => i % 2 === 0 ? `第${i + 1}条：新值B_${i}` : `不变条款_${i}`).join('\n')
    const pyWorker = join(rig.repo, 'plugins/dsh-engine/docs/review-worker.py')
    const wRes = spawnSync(pyCmd, [...pyArgs, '-c', `
import importlib.util, json, sys
spec = importlib.util.spec_from_file_location('rw', sys.argv[1])
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
payload = json.loads(sys.stdin.read())
print(json.dumps(mod.compare(payload), ensure_ascii=False))
`, pyWorker], { input: JSON.stringify({ before_text: linesA, after_text: linesB }), encoding: 'utf8' })
    assert.equal(wRes.status, 0, wRes.stderr)
    const txtCmp = JSON.parse(wRes.stdout.trim())
    assert.equal(txtCmp.ok, true)
    assert.equal(txtCmp.count, 60, '60 处合成差异须全部返回')
    assert.ok(txtCmp.changes.every((c) => c.diff_id && c.diff_id.startsWith('d') && c.source && c.source.before_line >= 1), '每条 text diff 须带 diff_id 与 source 行号')
    console.log('[P04-W09] 4) 60-diff review-worker.py compare w/ diff_id & source PASS')

    // ── 6) Client bundle anchors & SKILL.md asset check ──
    const unesc = (s) => s.replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    const bundle = unesc(readFileSync(join(rig.repo, 'plugins/dsh-engine/docs/client/index.js'), 'utf8'))
    assert.ok(bundle.includes('data-p04-w09-comparison'), 'bundle 须含 ComparisonPanel 锚点')
    assert.ok(bundle.includes('data-p04-w09-version-compare'), 'bundle 须含 VersionComparePanel 锚点')
    assert.ok(bundle.includes('data-p04-w09-multi-table'), 'bundle 须含 MultiDocTablePanel 锚点')
    const skill = readFileSync(join(rig.repo, 'packaging/assets-src/skills/compare-documents/SKILL.md'), 'utf8')
    assert.ok(skill.includes('version_compare') && skill.includes('unlocated') && skill.includes('Not stated'))
    console.log('[P04-W09] 5) UI bundle anchors & SKILL.md PASS')
    console.log('P04-W09 ALL PASS')
  } finally {
    await rig.close()
  }
})

section('P04-W13', '专项领域审查方法资产与案型技能映射（解雇/手册/发布/营销+合同审查 prompts）', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs')
  const { default: assert } = await import('node:assert/strict')
  const { existsSync, readFileSync } = await import('node:fs')
  const { join } = await import('node:path')
  const { CASE_TYPE_SKILL_MAP, classifyCaseType, recommendedSkillsForCaseType } = await import('../plugins/dsh-engine/skills/assets.js')
  const { EMPTY_RESOLUTION, SkillsInjector } = await import('../plugins/dsh-engine/skills/catalog.js')

  const rig = await absorbRig({ plugins: ['skills'] })
  try {
    const skillsAssetRoot = join(rig.repo, 'packaging/assets-src/skills')

    // ── 1) Collect all real installed SKILL.md frontmatter IDs from packaging/assets-src/skills ──
    const dirMap = {
      'legal-research': 'legal_research',
      'contract-risk-review': 'contract_risk_review',
      'contract-domain-labor': 'contract-domain-labor',
      'compliance-review': 'compliance_review',
      'litigation-prep': 'litigation-prep',
      'legal-case-analysis': 'legal-case-analysis',
      'evidence-evaluation': 'evidence_evaluation',
      'document-drafting': 'document_drafting',
      'legal-risk-assessment': 'legal_risk_assessment',
    }
    const installedIds = new Set()
    for (const [id, dir] of Object.entries(dirMap)) {
      const md = readFileSync(join(skillsAssetRoot, dir, 'SKILL.md'), 'utf8')
      assert.ok(new RegExp(`^id:\\s*${id}\\s*$`, 'm').test(md), `技能 ${dir} 必须声明 id: ${id}`)
      installedIds.add(id)
    }

    // ── 2) A1225: CASE_TYPE_SKILL_MAP 全 ID 存在性 + 一般案型推荐 + 缺项不静默缩减 + 禁用动态变化 + EMPTY_RESOLUTION 回退 ──
    const allMappedIds = [...new Set(Object.values(CASE_TYPE_SKILL_MAP).flat())]
    assert.ok(allMappedIds.length >= 6, 'CASE_TYPE_SKILL_MAP 须覆盖核心已装技能')
    for (const id of allMappedIds) {
      assert.ok(installedIds.has(id), `映射技能 ID 必须真实已装: ${id}`)
    }
    assert.equal(classifyCaseType('一般民事咨询请求'), '一般民事')
    assert.equal(classifyCaseType('合同违约纠纷'), '合同纠纷')
    assert.equal(classifyCaseType('劳动解雇辞退'), '劳动争议')
    assert.equal(classifyCaseType('新功能发布审查'), '合规审查')
    assert.equal(classifyCaseType('今天天气真好'), '')

    // Missing mapped skill must be explicitly reported (no silent shrinking)
    const missingCheck = recommendedSkillsForCaseType('一般民事咨询请求', {
      installedIds,
      map: { ...CASE_TYPE_SKILL_MAP, '一般民事': ['legal-research', 'not-installed-skill-xyz'] },
    })
    assert.deepEqual(missingCheck.skills, ['legal-research'])
    assert.deepEqual(missingCheck.missing, ['not-installed-skill-xyz'])
    assert.match(missingCheck.installHint, /未安装或已停用|手工选择/)

    // Unconfigured case type returns empty without claiming completed analysis
    const unconf = recommendedSkillsForCaseType('完全无关的闲聊问题', { installedIds })
    assert.equal(unconf.configured, false)
    assert.deepEqual(unconf.skills, [])
    assert.deepEqual(unconf.missing, [])

    // SkillsInjector.resolveTurn integration: dynamic enable/disable + EMPTY_RESOLUTION shape preserved
    const makeFakeCatalog = (disabled = new Set()) => ({
      diagnostics: () => ({
        skills: [...installedIds].map((id) => ({
          id,
          name: id,
          description: '',
          enabled: !disabled.has(id),
          hidden: false,
          source: 'native',
          priority: 10,
          allowedTools: [],
          triggers: { commands: [], keywords: [], promptPatterns: [], fileTypes: [], tools: [] },
        })),
      }),
      instructionsOf: () => '',
    })
    const prevInj = process.env.JUSCITE_SKILL_INJECTION
    delete process.env.JUSCITE_SKILL_INJECTION
    try {
      const inj = new SkillsInjector(makeFakeCatalog())
      const civilRes = inj.resolveTurn({ prompt: '一般民事咨询请求' })
      assert.deepEqual(civilRes.activeSkillIds, [], '一般案型推荐不得冒充已激活/已完成分析')
      assert.deepEqual(civilRes.instructions, [])
      assert.ok(civilRes.activations.some((a) => a.skillId === 'legal-research' && a.reason === 'case_type_recommend:一般民事'))
      assert.deepEqual(civilRes.skipped, [])

      // Disable one mapped skill -> dynamically reflected in activations & skipped (missing_recommended)
      const injDisabled = new SkillsInjector(makeFakeCatalog(new Set(['evidence-evaluation'])))
      const resDisabled = injDisabled.resolveTurn({ prompt: '一般民事咨询请求' })
      assert.ok(!resDisabled.activations.some((a) => a.skillId === 'evidence-evaluation'), '禁用技能后推荐须随目录移除')
      assert.ok(resDisabled.skipped.some((s) => s.skillId === 'evidence-evaluation' && s.reason === 'missing_recommended'))

      // Inject uninstalled skill name into map override -> explicit missing_recommended
      const resBadMap = inj.resolveTurn({
        prompt: '一般民事咨询请求',
        caseTypeSkillMap: { '一般民事': ['legal-research', 'ghost-skill-404'] },
      })
      assert.deepEqual(resBadMap.activations.map((a) => a.skillId), ['legal-research'])
      assert.equal(resBadMap.skipped[0].skillId, 'ghost-skill-404')
      assert.equal(resBadMap.skipped[0].reason, 'missing_recommended')

      // Unmatched prompt falls back cleanly to EMPTY_RESOLUTION
      const emptyRes = inj.resolveTurn({ prompt: '今天天气不错' })
      assert.deepEqual(emptyRes, EMPTY_RESOLUTION)

      // off mode still returns pure EMPTY_RESOLUTION
      process.env.JUSCITE_SKILL_INJECTION = 'off'
      assert.deepEqual(inj.resolveTurn({ prompt: '一般民事咨询请求' }), EMPTY_RESOLUTION)
    } finally {
      if (prevInj === undefined) delete process.env.JUSCITE_SKILL_INJECTION
      else process.env.JUSCITE_SKILL_INJECTION = prevInj
    }
    console.log('[P04-W13] 1) A1225 CASE_TYPE_SKILL_MAP / missing / disable / EMPTY_RESOLUTION PASS')

    // ── 3) Check all 19 md asset landings exist, non-empty, and carry source headers ──
    const mdChecks = [
      // 5 claude-for-legal (Apache-2.0) references
      ['contract-domain-labor/references/termination-review.md', /legal-work-methods.*Apache-2\.0/s],
      ['contract-domain-labor/references/handbook-updates.md', /legal-work-methods.*Apache-2\.0/s],
      ['compliance_review/references/launch-review.md', /legal-work-methods.*Apache-2\.0/s],
      ['compliance_review/references/eight-category-framework.md', /seven-category-framework\.md.*eight-category-framework\.md/s],
      ['compliance_review/references/marketing-claims-review.md', /legal-work-methods.*Apache-2\.0/s],
      // 10 πLex references/pilex/*.md
      ['legal-case-analysis/references/doc-practice/case-context-overview.md', /juscite-doc-practice-261205-v1\.3\.7/],
      ['legal-case-analysis/references/doc-practice/case-summary.md', /juscite-doc-practice-261205-v1\.3\.7/],
      ['document_drafting/references/doc-practice/complaint-draft.md', /juscite-doc-practice-261205-v1\.3\.7/],
      ['contract_risk_review/references/doc-practice/contract-review-opinion.md', /quote.*occurrence/s],
      ['document_drafting/references/doc-practice/defense-draft.md', /juscite-doc-practice-261205-v1\.3\.7/],
      ['due_diligence/references/doc-practice/due-diligence-report.md', /juscite-doc-practice-261205-v1\.3\.7/],
      ['document_drafting/references/doc-practice/lawyer-letter.md', /juscite-doc-practice-261205-v1\.3\.7/],
      ['document_drafting/references/doc-practice/legal-document-formatting.md', /juscite-doc-practice-261205-v1\.3\.7/],
      ['legal_risk_assessment/references/doc-practice/legal-risk-alert.md', /juscite-doc-practice-261205-v1\.3\.7/],
      ['evidence_evaluation/references/doc-practice/missing-materials.md', /juscite-doc-practice-261205-v1\.3\.7/],
      // 1 consolidated 5-prompts file (U0064)
      ['contract_risk_review/references/doc-practice/contract-review-prompts.md', /partyExtract.*plan.*reviewCheck.*fullReview.*aggregate/s],
      // 3 host SKILL.md indexes
      ['contract-domain-labor/SKILL.md', /references\/termination-review\.md.*references\/handbook-updates\.md/s],
      ['compliance_review/SKILL.md', /references\/launch-review\.md.*references\/eight-category-framework\.md.*references\/marketing-claims-review\.md/s],
      ['contract_risk_review/SKILL.md', /references\/doc-practice\/contract-review-prompts\.md/],
    ]
    assert.equal(mdChecks.length, 19, '必须核对 19 个 md 落点')
    for (const [rel, pattern] of mdChecks) {
      const full = join(skillsAssetRoot, rel)
      assert.ok(existsSync(full), `缺失方法资产文件: ${rel}`)
      const text = readFileSync(full, 'utf8')
      assert.ok(text.length > 200, `资产文件过短: ${rel}`)
      assert.match(text, pattern, `资产文件缺来源或适配标识: ${rel}`)
    }

    // Specific adaptation rule assertions (A0328/A0331/A0339/A0340)
    const termText = readFileSync(join(skillsAssetRoot, 'contract-domain-labor/references/termination-review.md'), 'utf8')
    assert.ok(termText.includes('at-will') && termText.includes('21/45') && termText.includes('why-now') && termText.includes('unknown') && termText.includes('不执行'))
    const hbText = readFileSync(join(skillsAssetRoot, 'contract-domain-labor/references/handbook-updates.md'), 'utf8')
    assert.ok(hbText.includes('P03-W02') && hbText.includes('串号') && hbText.includes('不阻止') && hbText.includes('员工确认'))
    const lrText = readFileSync(join(skillsAssetRoot, 'compliance_review/references/launch-review.md'), 'utf8')
    assert.ok(lrText.includes('eight-category-framework.md') && lrText.includes('UI-only') && lrText.includes('PIA 1 天') && lrText.includes('可提交的草稿') && lrText.includes('零自动发工单'))
    const efText = readFileSync(join(skillsAssetRoot, 'compliance_review/references/eight-category-framework.md'), 'utf8')
    for (let i = 1; i <= 8; i++) assert.ok(efText.includes(`## ${i}.`), `八类框架须含第 ${i} 类`)
    const mkText = readFileSync(join(skillsAssetRoot, 'compliance_review/references/marketing-claims-review.md'), 'utf8')
    assert.ok(mkText.includes('分母') && mkText.includes('快50%') && mkText.includes('未充分支持') && mkText.includes('已法律批准') && mkText.includes('需人工审图'))
    // Ensure Apache-2.0 LICENSE.txt preserved in both c4l reference dirs
    assert.ok(readFileSync(join(skillsAssetRoot, 'contract-domain-labor/references/LICENSE.txt'), 'utf8').includes('Apache License'))
    assert.ok(readFileSync(join(skillsAssetRoot, 'compliance_review/references/LICENSE.txt'), 'utf8').includes('Apache License'))

    console.log('[P04-W13] 2) 19/19 md assets + adaptation markers + Apache-2.0 LICENSE.txt PASS')
    console.log('P04-W13 ALL PASS')
  } finally {
    await rig.close()
  }
})

