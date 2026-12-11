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
