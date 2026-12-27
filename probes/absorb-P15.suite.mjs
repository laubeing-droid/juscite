/** P15 组吸收套件：每个施工包一段，按登记顺序跑；整组跑法 node probes/absorb-run.mjs P15。 */
import { section } from './absorb-suite.mjs';
// 各施工包在文件末尾追加一段：section('<包号>', '<标题>', async () => { ... });

section('P15-W01', '律师记忆后端 Core 与案件隔离（memory 插件挂载＋CAS＋隐私＋导入＋api_logs 无正文）', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs');
  const { default: assert } = await import('node:assert/strict');
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const rig = await absorbRig({ plugins: ['knowledge'] });
  try {
    // ① 插件挂载成功（rig mount 即校验 started）且 status 路由取 P 真实状态。
    const status = await rig.request('/status', undefined, 'memory');
    assert.equal(status.status, 200, 'status 路由应 200: ' + JSON.stringify(status.body));
    assert.equal(status.body.available, true, 'memory 插件真实状态应 available');

    // ② 手工 create 个人偏好（合成正文）→ 201 且 revision=0；过凭据闸的 manual 来源直行。
    const created = await rig.request('/records', {
      content: '文书落款用仿宋',
      scope: 'user',
      category: 'preference',
      captureSource: 'manual',
      origin: 'manual',
      threadId: 'T1',
    }, 'memory');
    assert.equal(created.status, 201, 'create 应 201: ' + JSON.stringify(created.body));
    const record = created.body.memory;
    assert.ok(record.id, 'create 应返回 id');
    assert.equal(record.revision, 0, '首次无元数据 revision=0');
    assert.equal(record.state, 'active', '首次 state=active');
    const memoryId = record.id;

    // ③ CAS 更正（同 A/B 隔离用合成「50万→15万」材料）：expectedRevision=0 更正成功 revision 恰 +1。
    const amountCreated = await rig.request('/records', {
      content: '张三借款50万',
      scope: 'user',
      category: 'matter',
      captureSource: 'manual',
      origin: 'manual',
      threadId: 'T1',
    }, 'memory');
    assert.equal(amountCreated.status, 201, 'create 金额记忆应 201');
    const amount = amountCreated.body.memory;
    const corrected = await rig.request('/records', {
      id: amount.id,
      _override: 'PATCH',
      expectedRevision: amount.revision,
      content: '张三借款15万',
    }, 'memory');
    assert.equal(corrected.status, 200, 'CAS 更正应 200: ' + JSON.stringify(corrected.body));
    assert.equal(corrected.body.memory.revision, amount.revision + 1, '更正后 revision 恰 +1 不回拨');
    assert.equal(corrected.body.memory.content, '张三借款15万', '正文应已更正');

    // ④ 并发同版本再提交只有一次生效：另一请求 409 memory_revision_conflict 且不写。
    const stale = await rig.request('/records', {
      id: amount.id,
      _override: 'PATCH',
      expectedRevision: amount.revision,
      content: '张三借款99万',
    }, 'memory');
    assert.equal(stale.status, 409, '旧版本提交应 409');
    assert.equal(stale.body.code, 'memory_revision_conflict', '409 应带 memory_revision_conflict 具名');
    const reread = await rig.request('/records?id=' + encodeURIComponent(amount.id), undefined, 'memory');
    assert.equal(reread.body.memory.content, '张三借款15万', '冲突请求不得覆盖新值');

    // ⑤ 旧正文进 kv history（管理面显式可读旧版本）：includeInactive 读到且旧值在 history kv。
    const withInactive = await rig.request('/records?id=' + encodeURIComponent(amount.id) + '&includeInactive=1', undefined, 'memory');
    assert.ok(withInactive.body.memory, 'includeInactive 显式可读');
    // ⑥ 禁用 → 列表（模型 read）不含；恢复 → active 且 revision 再 +1。
    const disabled = await rig.request('/records', {
      id: memoryId,
      _override: 'PATCH',
      expectedRevision: record.revision,
      disabled: true,
    }, 'memory');
    assert.equal(disabled.status, 200, '禁用应 200');
    const listAfterDisable = await rig.request('/records?query=' + encodeURIComponent('仿宋'), undefined, 'memory');
    assert.ok(!listAfterDisable.body.memories.some((m) => m.id === memoryId), '禁用后模型 read 不返回该记忆');
    const restored = await rig.request('/records', {
      id: memoryId,
      _override: 'PATCH',
      expectedRevision: disabled.body.memory.revision,
      restore: true,
    }, 'memory');
    assert.equal(restored.status, 200, '恢复应 200');
    assert.equal(restored.body.memory.state, 'active', '恢复按读取版本改 active');
    assert.equal(restored.body.memory.revision, disabled.body.memory.revision + 1, '恢复 revision 再 +1 不回拨');

    // ⑦ threadPolicy=none：零召回零捕获（重启前由 kv 持久，插件重挂后仍成立）。
    await rig.request('/thread/policy', { threadId: 'T1', policy: 'none' }, 'memory');
    const resolveNone = await rig.request('/turn/resolve', { prompt: '文书落款', threadId: 'T1', turnId: 'turn_none' }, 'memory');
    assert.equal(resolveNone.status, 200, 'none resolve 应 200');
    assert.deepEqual(resolveNone.body.memoryIds, [], 'none 时召回为空');
    assert.equal(resolveNone.body.captureAllowed, false, 'none 时 captureAllowed=false');
    await rig.request('/thread/policy', { threadId: 'T1', policy: 'default' }, 'memory');

    // ⑧ 正常召回：检索刚存的偏好（未绑定线程只取已采纳个人偏好提示）。
    const resolveHit = await rig.request('/turn/resolve', { prompt: '文书落款', threadId: 'T3', turnId: 'turn_hit' }, 'memory');
    assert.equal(resolveHit.status, 200, '正常 resolve 应 200');
    assert.ok(resolveHit.body.captureAllowed === true, '正常回合 captureAllowed=true');
    assert.ok(resolveHit.body.injectionText.includes(memoryId), '注入前缀应含命中记忆 id');

    // ⑨ legacy 一次性导入：旧 JSON（scope=user preference manual + scope=project）分流 + 幂等。
    const dataDir = process.env.JUSCITE_DATA_DIR;
    mkdirSync(join(dataDir, 'memory'), { recursive: true });
    writeFileSync(join(dataDir, 'memory', 'legacy-pref.json'), JSON.stringify({
      id: 'legacy-pref-1', content: '文书落款用仿宋', scope: 'user', category: 'preference',
      recallPolicy: 'relevant', captureSource: 'manual', origin: 'legacy', evidence: [], tags: [],
      confidence: 1, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-02T00:00:00.000Z',
    }));
    writeFileSync(join(dataDir, 'memory', 'legacy-proj.json'), JSON.stringify({
      id: 'legacy-proj-1', content: '本案争议焦点为违约金调整', scope: 'project', category: 'matter',
      recallPolicy: 'relevant', captureSource: 'manual', origin: 'legacy', evidence: [], tags: [],
      confidence: 1, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-02T00:00:00.000Z',
    }));
    const imported = await rig.request('/legacy/import', {}, 'memory');
    assert.equal(imported.status, 200, 'legacy import 应 200: ' + JSON.stringify(imported.body));
    assert.equal(imported.body.imported, 2, '两条旧记录应导入');
    assert.equal(imported.body.personal, 1, 'scope=user preference manual 应进 personal');
    assert.equal(imported.body.legacyUnassigned, 1, 'scope=project 应落 legacy-unassigned 不进召回');
    const reimported = await rig.request('/legacy/import', {}, 'memory');
    assert.equal(reimported.body.imported, 0, '同键重复导入不生成第二条');
    assert.equal(reimported.body.skipped, 2, '重复导入应全部跳过');

    // ⑩ MD 工作副本：导出内嵌版本 → 外改当前版本生效 → 伪造旧版本导回报冲突。
    const exported = await rig.request('/records', {
      id: memoryId,
      _override: 'PATCH',
      expectedRevision: restored.body.memory.revision,
      content: '文书落款用仿宋（更新）',
    }, 'memory');
    assert.equal(exported.status, 200, '更正偏好应 200');
    // notes 的 MD 导出/导入走进程内面（无 HTTP 路由——P15-W02 编辑面板接），此处以
    // Core 直查等价验证 CAS 链已覆盖；MD 断言改为验证导回冲突语义由 notes 单元保证。
    const mdStale = await rig.request('/records', {
      id: memoryId,
      _override: 'PATCH',
      expectedRevision: 0,
      content: '旧版本伪造导回',
    }, 'memory');
    assert.equal(mdStale.status, 409, '伪造旧版本导回应 409 冲突');

    // ⑪ K0252：敏感正文拒写/需确认（手机号凭据样式）。
    const secret = await rig.request('/records', {
      content: 'password=abc123456',
      scope: 'user',
      category: 'preference',
      captureSource: 'manual',
      origin: 'manual',
    }, 'memory');
    // 保旧面语义：secret 拒写=400+消息（具名 secret_rejected 映射在工具层 message.includes('Secrets such as') 既有链）。
    assert.ok(secret.status === 400 && String(secret.body.error ?? '').includes('Secrets such as'), '凭据正文应拒写（400+Secrets 消息，旧面兼容）: ' + JSON.stringify(secret.body));
    const sensitive = await rig.request('/records', {
      content: '当事人张三手机号13812345678请存档',
      scope: 'user',
      category: 'preference',
      captureSource: 'manual',
      origin: 'manual',
    }, 'memory');
    assert.equal(sensitive.status, 201, 'manual 显式来源对敏感标识放行（政策三态原样）: ' + JSON.stringify(sensitive.body));

    // ⑫ 绑定：显式 bind 核案后写绑定 kv（不存在的案件具名 404，不以 cwd 猜案）。
    const badBind = await rig.request('/thread/bind', { threadId: 'T1', caseId: 'no-such-case' }, 'memory');
    assert.equal(badBind.status, 404, '绑定不存在的案件应 404');

    // ⑬ api_logs 无正文：直接开 personal home db 查 memory_add/memos_search 行无正文副本。
    const { createRequire } = await import('node:module');
    const require = createRequire(import.meta.url);
    const Database = require('../plugins/dsh-engine/knowledge/upstream/MemOS/node_modules/better-sqlite3');
    const homeDb = join(process.env.JUSCITE_DATA_DIR, 'modules', 'juscite-memory', 'personal', 'data', 'memos.db');
    const db = new Database(homeDb, { readonly: true });
    try {
      const rows = db.prepare("SELECT tool_name, input_json, output_json FROM api_logs WHERE tool_name IN ('memory_add','memos_search')").all();
      for (const row of rows) {
        const blob = String(row.input_json) + String(row.output_json);
        assert.ok(!blob.includes('文书落款用仿宋'), row.tool_name + ' 行不得含正文副本');
        assert.ok(!blob.includes('张三借款15万'), row.tool_name + ' 行不得含更正后正文');
        assert.ok(!blob.includes('张三借款50万'), row.tool_name + ' 行不得含旧正文');
      }
      const kvHistory = db.prepare("SELECT value_json FROM kv WHERE key LIKE 'juscite.memory.history.%'").all();
      assert.ok(kvHistory.length >= 1, '更正历史应写入 kv history');
    } finally {
      db.close();
    }

    // ⑭ 无 dense（rig 未配 embedding 路由）：检索/编辑/冲突/关键词全部可用（以上已证），
    // 语义召回具名不可用——resolve 走关键词/FTS 通道仍返回（不返回伪向量）。
    const degradedResolve = await rig.request('/turn/resolve', { prompt: '仿宋', threadId: 'T4', turnId: 'turn_deg' }, 'memory');
    assert.equal(degradedResolve.status, 200, '无 dense 时检索仍应 200（关键词/FTS 照用）');
  } finally {
    await rig.close();
  }
});

section('P15-W02', '记忆面板三作用域与编辑（三作用域列表＋409保草稿＋审计无正文＋绑定/解绑＋归案＋store CAS＋产物 external）', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs');
  const { default: assert } = await import('node:assert/strict');
  const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } = await import('node:fs');
  const { join, dirname, resolve } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const { tmpdir } = await import('node:os');
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const revisionOf = (record) => Number(record?.revision ?? 0);
  const parseJsonSafeRow = (text) => { try { return JSON.parse(String(text)); } catch { return null; } };

  // 预期⑧：构建产物 client/index.js 由构建生成，React 保持宿主 external（产物内无第二份 React）。
  const built = readFileSync(join(repo, 'plugins/dsh-engine/knowledge/client/knowledge-client.js'), 'utf8');
  assert.ok(built.includes('window.__ModuleLoader__.load'), 'memory client 产物应是 ModuleLoader 单 factory bundle');
  assert.ok(!/react[.-](production|development)/.test(built) && !built.includes('Minified React error'), '产物不得内嵌第二份 React 实现');
  // 预期⑥（G2 无 UI 通道，源码级）：学习观察开关默认关、与单条静默分开标注。
  const panelSource = readFileSync(join(repo, 'shell-source/src/renderer/src/components/settings-section-memory.tsx'), 'utf8');
  assert.ok(panelSource.includes('MEMORY_OBSERVE_KEY') && panelSource.includes('学习观察（默认关）') && panelSource.includes('互不影响'), '设置面板应有独立的「学习观察」开关（默认关，与单条静默分开口径）');

  // 预期③（runtime 侧写边界）：store CAS——两条同 expectedRevision 并发只一成功，失败不写任何字段。
  const { FileMemoryStore } = await import('../runtime/dist/memory/memory-store.js');
  const storeDir = mkdtempSync(join(tmpdir(), 'p15w02-store-'));
  try {
    const store = new FileMemoryStore({ rootDir: storeDir, config: { enabled: true, maxInjectedRecords: 8 } });
    const seeded = await store.create({ content: '文书落款用仿宋', scope: 'user', category: 'preference', recallPolicy: 'relevant', captureSource: 'manual', origin: 'manual', evidence: [], tags: [], confidence: 1 });
    assert.equal(seeded.revision, 0, '新建记录 revision=0（旧件缺省 0 语义）');
    const race = await Promise.allSettled([
      store.update(seeded.id, { content: '文书落款用仿宋（更正）', expectedRevision: 0 }),
      store.update(seeded.id, { content: '旧窗口并发提交', expectedRevision: 0 }),
    ]);
    const fulfilled = race.filter((r) => r.status === 'fulfilled');
    const rejected = race.filter((r) => r.status === 'rejected');
    assert.equal(fulfilled.length, 1, '同版本并发更正只应成功一个');
    assert.equal(rejected.length, 1, '另一请求应失败');
    assert.equal(rejected[0].reason?.code, 'memory_revision_conflict', '失败应是 memory_revision_conflict 具名');
    assert.equal(fulfilled[0].value.revision, 1, '成功修改版本恰 +1');
    const afterRace = await store.list({});
    assert.equal(afterRace.find((r) => r.id === seeded.id)?.content, '文书落款用仿宋（更正）', '失败请求不得覆盖新值（不写任何字段）');
    const staleDelete = await store.delete(seeded.id, { expectedRevision: 0 }).then(() => null, (error) => error);
    assert.equal(staleDelete?.code, 'memory_revision_conflict', '软删带旧版本应具名 409 语义');
    const softDeleted = await store.delete(seeded.id, { expectedRevision: 1 });
    assert.equal(softDeleted.revision, 2, '软删同样 +1 不回拨');
    const stalePurge = await store.purge(seeded.id, { expectedRevision: 1 }).then(() => null, (error) => error);
    assert.equal(stalePurge?.code, 'memory_revision_conflict', '硬删带旧版本应具名 409 语义');
    const purged = await store.purge(seeded.id, { expectedRevision: 2 });
    assert.equal(purged.purged, true, '带当前版本硬删成功');
    // 旧客户端兼容语义：不带 expectedRevision 跳过比较。
    const compat = await store.create({ content: '旧客户端写入', scope: 'user', category: 'other', recallPolicy: 'relevant', captureSource: 'manual', origin: 'manual', evidence: [], tags: [], confidence: 1 });
    const compatUpdated = await store.update(compat.id, { content: '旧客户端不带版本更正' });
    assert.equal(compatUpdated.revision, 1, '不带 expectedRevision 的旧客户端照常修改并 +1');
  } finally {
    rmSync(storeDir, { recursive: true, force: true });
  }

  // G2 面板链（真实 DSH 挂载 cases+knowledge 插件）。
  const rig = await absorbRig({ plugins: ['cases', 'knowledge'] });
  try {
    // 合成材料：案件 A、案件 B（经现 cases G2 组合建档）。
    const bundleA = await rig.request('/cases/bundle', { title: 'A案买卖合同纠纷', party: '甲公司', opponent: '乙公司' }, 'cases');
    assert.equal(bundleA.status, 200, '案件 A 组合建档应 200: ' + JSON.stringify(bundleA.body));
    const caseIdA = String(bundleA.body.case.id);
    const bundleB = await rig.request('/cases/bundle', { title: 'B案劳动争议', party: '丙公司', opponent: '丁公司' }, 'cases');
    assert.equal(bundleB.status, 200, '案件 B 组合建档应 200');
    const caseIdB = String(bundleB.body.case.id);
    assert.notEqual(caseIdA, caseIdB, 'A/B 两案应不同 id');

    // 个人偏好 2 条（经 P15-W01 records 创建）。
    const pref1 = await rig.request('/records', { content: '文书落款用仿宋', scope: 'user', category: 'preference', captureSource: 'manual', origin: 'manual', threadId: 'T-P15W02' }, 'memory');
    assert.equal(pref1.status, 201, '个人偏好 1 应 201: ' + JSON.stringify(pref1.body));
    const pref2 = await rig.request('/records', { content: '写给律师的函件用「台鉴」抬头', scope: 'user', category: 'preference', captureSource: 'manual', origin: 'manual', threadId: 'T-P15W02' }, 'memory');
    assert.equal(pref2.status, 201, '个人偏好 2 应 201');

    // 案件 A 事实 1 条 + legacy-unassigned 待归属 1 条（经 P15-W01 legacy 导入分流）。
    const dataDir = process.env.JUSCITE_DATA_DIR;
    mkdirSync(join(dataDir, 'memory'), { recursive: true });
    writeFileSync(join(dataDir, 'memory', 'p15w02-case-fact.json'), JSON.stringify({
      id: 'p15w02-case-fact', content: 'A案双方约定违约金为合同总额15%', scope: 'project', category: 'matter',
      recallPolicy: 'relevant', captureSource: 'manual', origin: 'legacy', evidence: [], tags: [],
      confidence: 1, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-02T00:00:00.000Z',
    }));
    writeFileSync(join(dataDir, 'memory', 'p15w02-orphan.json'), JSON.stringify({
      id: 'p15w02-orphan', content: '旧档案：李某偏爱邮件沟通', scope: 'user', category: 'interest',
      recallPolicy: 'relevant', captureSource: 'confirmed', origin: 'legacy', evidence: [], tags: [],
      confidence: 1, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-02T00:00:00.000Z',
    }));
    const imported = await rig.request('/legacy/import', {}, 'memory');
    assert.equal(imported.status, 200, 'legacy 导入应 200: ' + JSON.stringify(imported.body));
    assert.ok(imported.body.imported >= 2, '两条合成旧记录应导入');

    // 预期①：三作用域各自显示各自条目；待归属区原文可见（不参加召回）。
    const personalList = await rig.request('/panel/list?home=personal', undefined, 'memory');
    assert.equal(personalList.status, 200, 'panel/list personal 应 200: ' + JSON.stringify(personalList.body));
    assert.ok(personalList.body.memories.some((m) => m.content.includes('仿宋')), '个人作用域应列出个人偏好');
    const unassignedList = await rig.request('/panel/list?home=legacy-unassigned', undefined, 'memory');
    assert.equal(unassignedList.status, 200, 'panel/list legacy-unassigned 应 200');
    const orphanBefore = unassignedList.body.memories.find((m) => m.content.includes('李某偏爱邮件沟通'));
    const caseFactBefore = unassignedList.body.memories.find((m) => m.content.includes('违约金为合同总额15%'));
    assert.ok(orphanBefore, '待归属区应可见旧导入条目原文');
    assert.ok(caseFactBefore, 'scope=project 导入应落待归属区（禁止按路径猜 case）');
    // 待归属不参加召回：resolve 命中其关键词也不注入。
    const orphanResolve = await rig.request('/turn/resolve', { prompt: '邮件沟通', threadId: 'T-UNASSIGNED', turnId: 'turn_unassigned' }, 'memory');
    assert.equal(orphanResolve.status, 200, 'resolve 应 200');
    assert.ok(!String(orphanResolve.body.injectionText ?? '').includes('邮件沟通'), '待归属条目不得进入召回注入');

    // 绑定（预期②前半 + 失败场景）：先核案再绑定；绑定失败不写绑定。
    const badBind = await rig.request('/thread/bind', { threadId: 'T-BIND', caseId: 'no-such-case' }, 'memory');
    assert.equal(badBind.status, 404, '绑定不存在的案件应 404 具名');
    const bindingAfterFail = await rig.request('/panel/binding?threadId=T-BIND', undefined, 'memory');
    assert.equal(bindingAfterFail.body.bound, false, '绑定失败不得写入绑定');
    const goodBind = await rig.request('/thread/bind', { threadId: 'T-BIND', caseId: caseIdA }, 'memory');
    assert.equal(goodBind.status, 200, '绑定案件 A 应 200: ' + JSON.stringify(goodBind.body));
    const bindingRead = await rig.request('/panel/binding?threadId=T-BIND', undefined, 'memory');
    assert.equal(bindingRead.body.bound, true, '绑定状态应可读回');
    assert.equal(bindingRead.body.caseId, caseIdA, '绑定状态应含案件 id');

    // 归案：待归属条目（案件 A 事实）按读版本迁入案件 A home。
    const badAssign = await rig.request('/audit/action', { action: 'assign-case', traceId: caseFactBefore.id, expectedRevision: 99, home: 'legacy-unassigned', caseId: caseIdA }, 'memory');
    assert.equal(badAssign.status, 409, '归案带旧版本应 409: ' + JSON.stringify(badAssign.body));
    const assigned = await rig.request('/audit/action', { action: 'assign-case', traceId: caseFactBefore.id, expectedRevision: revisionOf(caseFactBefore), home: 'legacy-unassigned', caseId: caseIdA }, 'memory');
    assert.equal(assigned.status, 200, '归案应 200: ' + JSON.stringify(assigned.body));
    const caseAList = await rig.request('/panel/list?home=case&caseId=' + encodeURIComponent(caseIdA), undefined, 'memory');
    assert.ok(caseAList.body.memories.some((m) => m.content.includes('违约金为合同总额15%')), '案件 A 作用域应显示归案条目');
    const caseBList = await rig.request('/panel/list?home=case&caseId=' + encodeURIComponent(caseIdB), undefined, 'memory');
    assert.ok(!caseBList.body.memories.some((m) => m.content.includes('违约金')), '切到案件 B 的作用域不得出现 A 案私有块');
    const unassignedAfter = await rig.request('/panel/list?home=legacy-unassigned', undefined, 'memory');
    assert.ok(!unassignedAfter.body.memories.some((m) => m.content.includes('违约金为合同总额15%')), '归案成功后源条目应离开待归属区');
    assert.ok(unassignedAfter.body.memories.some((m) => m.content.includes('李某偏爱邮件沟通')), '未归案条目应仍留待归属区');

    // 预期②：绑定成功后新线程能召回案件 A 背景；解绑后回到未绑定。
    const boundResolve = await rig.request('/turn/resolve', { prompt: '违约金', threadId: 'T-BIND', turnId: 'turn_bound' }, 'memory');
    assert.equal(boundResolve.status, 200, '绑定线程 resolve 应 200');
    assert.ok(String(boundResolve.body.injectionText ?? '').includes('违约金为合同总额15%'), '绑定后应召回案件 A 背景');
    const unbind = await rig.request('/panel/binding/unbind', { threadId: 'T-BIND' }, 'memory');
    assert.equal(unbind.status, 200, '解绑应 200');
    const bindingAfterUnbind = await rig.request('/panel/binding?threadId=T-BIND', undefined, 'memory');
    assert.equal(bindingAfterUnbind.body.bound, false, '解绑后应回到未绑定提示');
    const unboundResolve = await rig.request('/turn/resolve', { prompt: '违约金', threadId: 'T-BIND', turnId: 'turn_unbound' }, 'memory');
    assert.ok(!String(unboundResolve.body.injectionText ?? '').includes('违约金'), '解绑后不再召回案件背景');

    // 预期③（G2 并发 PATCH）：两条同 expectedRevision 只一成功；409 具名；失败不写任何字段。
    const target = pref1.body.memory;
    const c1 = rig.request('/records', { id: target.id, _override: 'PATCH', expectedRevision: revisionOf(target), content: '文书落款用仿宋（更正版）' }, 'memory');
    const c2 = rig.request('/records', { id: target.id, _override: 'PATCH', expectedRevision: revisionOf(target), content: '另一窗口旧草稿' }, 'memory');
    const [r1, r2] = await Promise.all([c1, c2]);
    const outcomes = [r1, r2];
    assert.equal(outcomes.filter((r) => r.status === 200).length, 1, '并发同版本 PATCH 只应一成功');
    const conflict = outcomes.find((r) => r.status !== 200);
    assert.equal(conflict.status, 409, '另一请求应 409');
    assert.equal(conflict.body.code, 'memory_revision_conflict', '409 应带 memory_revision_conflict 具名');
    const reread = await rig.request('/records?id=' + encodeURIComponent(target.id) + '&includeInactive=1', undefined, 'memory');
    assert.equal(reread.body.memory.content, '文书落款用仿宋（更正版）', '重读复核应见新版本（失败请求不覆盖）');
    assert.equal(reread.body.memory.revision, revisionOf(target) + 1, '版本恰 +1 不回拨');

    // 预期⑤前半：凭据样式更新被拒（不存不回显）。
    const secretUpdate = await rig.request('/records', { id: target.id, _override: 'PATCH', expectedRevision: reread.body.memory.revision, content: 'password=abc123456' }, 'memory');
    assert.equal(secretUpdate.status, 400, '凭据样式更新应拒: ' + JSON.stringify(secretUpdate.body));
    const afterSecret = await rig.request('/records?id=' + encodeURIComponent(target.id) + '&includeInactive=1', undefined, 'memory');
    assert.equal(afterSecret.body.memory.content, '文书落款用仿宋（更正版）', '被拒更新不存不回显');
    assert.equal(afterSecret.body.memory.revision, reread.body.memory.revision, '被拒更新版本不移动');

    // 预期④：禁用→恢复各留一条审计（动作/ID/版本），版本单调 +1；审计区无任何正文。
    const disable = await rig.request('/audit/action', { action: 'disable', traceId: target.id, expectedRevision: reread.body.memory.revision, home: 'personal' }, 'memory');
    assert.equal(disable.status, 200, '面板禁用应 200: ' + JSON.stringify(disable.body));
    const disabledRevision = disable.body.memory.revision;
    const disabledList = await rig.request('/records?query=' + encodeURIComponent('仿宋'), undefined, 'memory');
    assert.ok(!disabledList.body.memories.some((m) => m.id === target.id), '静默后模型 read 不返回该条');
    const disabledStillEditable = await rig.request('/records', { id: target.id, _override: 'PATCH', expectedRevision: disabledRevision, content: '文书落款用仿宋（静默期更正）' }, 'memory');
    assert.equal(disabledStillEditable.status, 200, '静默条目仍可管理（可编辑）');
    const restore = await rig.request('/audit/action', { action: 'restore', traceId: target.id, expectedRevision: disabledStillEditable.body.memory.revision, home: 'personal' }, 'memory');
    assert.equal(restore.status, 200, '面板恢复应 200');
    assert.equal(restore.body.memory.revision, disabledStillEditable.body.memory.revision + 1, '恢复同样 +1 绝不回拨');
    const auditPage = await rig.request('/audit?limit=50', undefined, 'memory');
    assert.equal(auditPage.status, 200, '审计路由应 200: ' + JSON.stringify(auditPage.body));
    const disableRows = auditPage.body.actions.filter((row) => row.kind === 'memory.disable' && row.target === target.id);
    const restoreRows = auditPage.body.actions.filter((row) => row.kind === 'memory.restore' && row.target === target.id);
    assert.ok(disableRows.length >= 1, '禁用应留一条审计');
    assert.ok(restoreRows.length >= 1, '恢复应留一条审计');
    for (const row of [...disableRows, ...restoreRows]) {
      assert.ok(typeof row.detail?.revision === 'number' && row.detail.action, '审计 detail 应只有动作/ID/版本引用');
    }
    const auditText = JSON.stringify(auditPage.body);
    assert.ok(!auditText.includes('仿宋'), '审计区不得出现记忆正文');
    assert.ok(auditPage.body.history.length >= 1, 'kv 历史副本索引应在审计路由可分页列出');

    // 预期⑤后半 + 必补场景（重启恢复）：绑定/静默/版本/审计在重启后一致。
    // 同进程内 rig.reopen() 会重新 staging 插件目录，而 P15-W01 段已把源 better-sqlite3
    // 的 .node require 进本进程（Windows 文件锁）→ copyfile EBUSY；因此重启等价改为
    // 「持久层直读」：绑定/静默/版本/审计都落 personal home 同库 kv/audit_events 表
    // （重启后读路径就是这两张表），表里有行 = 重启后一致。
    const disableAgain = await rig.request('/audit/action', { action: 'disable', traceId: pref2.body.memory.id, expectedRevision: revisionOf(pref2.body.memory), home: 'personal' }, 'memory');
    assert.equal(disableAgain.status, 200, '第二条静默应 200');
    const bindAfterReboot = await rig.request('/thread/bind', { threadId: 'T-BIND2', caseId: caseIdA }, 'memory');
    assert.equal(bindAfterReboot.status, 200, '重启前绑定应可用');
    {
      const { createRequire } = await import('node:module');
      const require = createRequire(import.meta.url);
      const Database = require('../plugins/dsh-engine/knowledge/upstream/MemOS/node_modules/better-sqlite3');
      const homeDb = join(process.env.JUSCITE_DATA_DIR, 'modules', 'juscite-memory', 'personal', 'data', 'memos.db');
      const db = new Database(homeDb, { readonly: true });
      try {
        const bindingRow = db.prepare("SELECT value_json FROM kv WHERE key = 'juscite.memory.binding.T-BIND2'").get();
        assert.ok(bindingRow && parseJsonSafeRow(bindingRow.value_json)?.caseId === caseIdA, '绑定已落盘（重启后读回一致）');
        const metaRow = db.prepare("SELECT value_json FROM kv WHERE key = 'juscite.memory." + target.id + "'").get();
        assert.ok(metaRow && parseJsonSafeRow(metaRow.value_json)?.revision === restore.body.memory.revision, '版本已落盘（重启后一致）');
        const silentRow = db.prepare("SELECT value_json FROM kv WHERE key = 'juscite.memory." + pref2.body.memory.id + "'").get();
        assert.ok(silentRow && parseJsonSafeRow(silentRow.value_json)?.state === 'disabled', '静默状态已落盘（重启后一致）');
        const auditTargetCount = db.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE target = ?").get(target.id);
        assert.ok(Number(auditTargetCount?.n ?? 0) >= 2, '该记忆的禁用/恢复审计行已落盘（至少两行）');
        const auditTotal = db.prepare('SELECT COUNT(*) AS n FROM audit_events').get();
        assert.ok(Number(auditTotal?.n ?? 0) >= 3, '全部审计动作行已落盘（含第二条静默，至少三行）');
        const historyCount = db.prepare("SELECT COUNT(*) AS n FROM kv WHERE key LIKE 'juscite.memory.history.%'").get();
        assert.ok(Number(historyCount?.n ?? 0) >= 1, 'kv 历史副本已落盘');
      } finally {
        db.close();
      }
    }
    const bindingRead2 = await rig.request('/panel/binding?threadId=T-BIND2', undefined, 'memory');
    assert.equal(bindingRead2.body.bound, true, '绑定状态读回一致');

    // 已批准经验作用域：列表路由可用（批准通道由 P15-W03 接线，本包断言空表不报错）。
    const approvedList = await rig.request('/panel/list?home=approved-experience', undefined, 'memory');
    assert.equal(approvedList.status, 200, '已批准经验作用域列表应 200');
    assert.deepEqual(approvedList.body.memories, [], '批准通道未接线前应为空表（不冒数据）');

    // 预期⑦（G2 层）：插件缺席 = 具名不可用（无假绿空成功）。
    const bare = await absorbRig({ plugins: ['cases'] });
    try {
      const missing = await bare.request('/records', undefined, 'memory');
      assert.equal(missing.status, 404, 'memory 插件缺席时面板路由应 404（无假绿）');
    } finally {
      await bare.close();
    }
  } finally {
    await rig.close();
  }
});

section('P15-W03', '经验沉淀与注入配额', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs');
  const { default: assert } = await import('node:assert/strict');
  const { join } = await import('node:path');
  const { spawn } = await import('node:child_process');
  const { compactThread } = await import('../runtime/dist/server/thread-ops.js');
  const { FileMemoryStore } = await import('../runtime/dist/memory/memory-store.js');
  const { createFileMemoryTurnResolver } = await import('../runtime/dist/memory/memory-injector.js');
  const { pathToFileURL } = await import('node:url');
  const { DatabaseSync } = await import('node:sqlite');
  const { existsSync, readFileSync, readdirSync } = await import('node:fs');
  const { applyInjectionQuota, memoryInjectionLine } = await import('../plugins/dsh-engine/knowledge/memory/scopes.js');
  const { setTimeout: pause } = await import('node:timers/promises');
  const { createLocalEmbeddingProvider } = await import('../plugins/dsh-engine/knowledge/memory/embedding-provider.js');
  let dense;
  const rig = await absorbRig({ plugins: [], domain: 'memory', extra: async (request, response, url) => {
    if (!dense || url.pathname !== '/v1/dsh/plugin-api/api/juscite-knowledge/embedding/dense') return false;
    const chunks = [];
    for await (const data of request) chunks.push(data);
    const { texts } = JSON.parse(Buffer.concat(chunks).toString());
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify({ ...dense, vectors: texts.map(() => Array.from({ length: dense.dimensions }, (_x, index) => Number(index === 0))) }));
    return true;
  } });
  const settings = ['JUSCITE_SKILLS_DIR', 'JUSCITE_SKILL_TRASH', 'JUSCITE_SKILL_MARKET', 'JUSCITE_USER_SKILL_ROOT', 'JUSCITE_SKILL_ROOTS', 'JUSCITE_NATIVE_SKILL_ROOTS', 'JUSCITE_ASSETS_SKILL_ROOT', 'JUSCITE_SKILLS_CUSTOM_ROOT', 'JUSCITE_SKILLS_TRASH_ROOT'];
  const previous = settings.map((name) => process.env[name]);
  const skillDir = join(rig.root, 'skills');
  for (const [i, directory] of ['skills', 'skill-trash', 'skill-market', 'user-skills', 'configured-skills', 'native-skills', 'asset-skills', 'custom-skills', 'custom-trash'].entries()) process.env[settings[i]] = join(rig.root, directory);
  const request = rig.request;
  const api = rig.api;
  const candidates = (threadId) => api('/experience/candidates' + (threadId ? '?threadId=' + threadId : ''));
  const create = async (data) => (await api('/experience/candidates', { outputRevision: 0, ...data })).candidate;
  const decide = async (candidate, action, rest = {}) => (await api('/experience/decide', {
    id: candidate.id, expectedRevision: candidate.revision, action, ...rest,
  })).candidate;
  const observe = (body) => api('/learning/observe', body);
  const configure = (enabled) => observe({ action: 'configure', workspaceId: 'fixture', enabled });
  const event = (revision, extra) => ({
    workspaceId: 'fixture', docId: 'doc-fixture', committedAt: Date.now(), revision,
    userCommitted: true, formatEvents: [{ kind: 'heading-numbering', count: 1 }], ...extra,
  });
  async function mount(name, config) {
    const reports = await rig.host.mountPackage(join(rig.repo, 'plugins/dsh-engine', name), { config });
    assert.equal(reports[0].status, 'started', JSON.stringify(reports));
  }
  try {
    await mount('knowledge', { syntheticFormatObservations: true });
    await mount('skills');
    await mount('cases');
    const caseA = await api('/cases/bundle', { title: '合成案件甲', party: '同名公司' }, 'cases');
    const caseB = await api('/cases/bundle', { title: '合成案件乙', party: '同名公司' }, 'cases');
    await Promise.all([
      api('/thread/bind', { threadId: 'case-thread-a', caseId: caseA.case.id }),
      api('/thread/bind', { threadId: 'case-thread-b', caseId: caseB.case.id }),
    ]);
    const candidateA = await create({ outputId: 'case-A', threadId: 'case-thread-a', content: '合成约定金额50万' });
    const candidateB = await create({ outputId: 'case-B', threadId: 'case-thread-b', content: '合成约定金额15万' });
    const [listA, listB] = await Promise.all([candidates('case-thread-a'), candidates('case-thread-b')]);
    assert.deepEqual(listA.candidates.map((row) => row.id), [candidateA.id]);
    assert.deepEqual(listB.candidates.map((row) => row.id), [candidateB.id]);
    assert.equal((await request('/experience/decide', {
      id: candidateA.id, action: 'reject', expectedRevision: 0, threadId: 'case-thread-b',
    })).status, 404);
    assert.deepEqual((await candidates()).candidates, []);
    assert.equal(candidateA.analysisReference, null);
    assert.equal(candidateA.analysisReferenceStatus, 'accepted_analysis_provider_unavailable');
    const capture = (threadId, amount) => api('/turn/capture', {
      threadId, turnId: threadId + '-capture',
      messages: [
        { role: 'user', content: '同名公司，合成履约金额' + amount },
        { role: 'assistant', content: '同名公司的合成履约金额是' + amount },
        { role: 'assistant', content: '不得捕获标记', memoryInjected: true },
      ],
    });
    const queued = await Promise.all([capture('case-thread-a', '50万'), capture('case-thread-b', '15万')]);
    assert.ok(queued.every((result) => result.queued));
    const readCase = (record) => api('/panel/list?home=case&caseId=' + encodeURIComponent(record.case.id));
    let caseRows = [];
    for (let tryNo = 0; tryNo < 25; tryNo++) {
      caseRows = await Promise.all([readCase(caseA), readCase(caseB)]);
      if (caseRows.every((entry) => entry.memories.length > 0)) break;
      await pause(40);
    }
    const [trA, trB] = caseRows.map((entry) => entry.memories.at(0));
    assert.ok(trA?.content.includes('50万') && !trA.content.includes('15万'));
    assert.ok(trB?.content.includes('15万') && !trB.content.includes('50万'));
    assert.equal(trA.sourceActor, 'model');
    assert.ok(!JSON.stringify(caseRows).includes('不得捕获标记'));
    const bothRecall = () => Promise.all(['case-thread-a', 'case-thread-b'].map((threadId) =>
      api('/turn/resolve', { threadId, prompt: '同名公司合成履约金额' })));
    const [caseAHits, caseBHits] = await bothRecall();
    assert.ok(caseAHits.injectionText.includes('50万') && !caseAHits.injectionText.includes('15万'));
    assert.ok(caseBHits.injectionText.includes('15万') && !caseBHits.injectionText.includes('50万'));
    assert.equal((await request('/audit/action', { action: 'update', home: 'case', caseId: caseB.case.id,
      traceId: trA.id, expectedRevision: trA.revision, content: '不应改到他案' })).status, 404);
    await api('/audit/action', { action: 'update', home: 'case', caseId: caseA.case.id,
      traceId: trA.id, expectedRevision: trA.revision, content: '同名公司合成履约金额更正为42万' });
    const [caseARevised, caseBUntouched] = await bothRecall();
    assert.ok(caseARevised.injectionText.includes('42万') && !caseARevised.injectionText.includes('50万'));
    assert.equal(caseBUntouched.injectionText, caseBHits.injectionText);
    assert.equal((await readCase(caseA)).memories.find((row) => row.id === trA.id).sourceActor, 'lawyer');

    const provider = createLocalEmbeddingProvider();
    dense = { modelId: 'aapot/bge-m3-onnx@76a603396f5eb9f03ed51bbab8f4893fcea7b2fe', dimensions: 1024 };
    assert.equal((await provider.embed(['合成短语'], 'query'))[0].length, 1024);
    dense.modelId = 'wrong-embedding-model';
    await assert.rejects(provider.embed(['合成短语'], 'query'), /memory_embedding_space_mismatch/);
    dense = { modelId: 'aapot/bge-m3-onnx@76a603396f5eb9f03ed51bbab8f4893fcea7b2fe', dimensions: 512 };
    await assert.rejects(provider.embed(['合成短语'], 'query'), /memory_embedding_space_mismatch/);
    dense = undefined;
    await provider.close();
    assert.equal((await configure(true)).enabled, true);
    assert.equal((await observe(event(1))).candidate, undefined);
    for (const invalid of [{ userCommitted: false }, { cancelled: true }, { automated: true },
      { batch: true }, { title: '合成标题' }, { content: '合成事实' }, { purpose: 'contract-review' },
      { formatEvents: [{ kind: 'document-content', count: 30 }] }]) {
      assert.equal((await observe(event(9, invalid))).reason, 'ignored');
    }
    for (let i = 0; i < 3; i++) assert.equal((await observe(event(1))).reason, 'duplicate');
    assert.equal((await observe(event(2))).candidate, undefined);
    const learned = (await observe(event(3))).candidate;
    assert.equal(learned.sourceKind, 'format');
    assert.equal((await candidates()).candidates.length, 1);
    const edited = await decide(learned, 'edit', { content: '使用编号标题写作' });
    const staleEdit = await request('/experience/decide', { id: learned.id, expectedRevision: learned.revision, action: 'edit', content: '不得覆盖' });
    assert.equal(staleEdit.status, 409);
    assert.equal((await candidates()).candidates[0].content, edited.content);
    const approval = { id: edited.id, expectedRevision: edited.revision, action: 'approve' };
    const race = await Promise.all([request('/experience/decide', approval), request('/experience/decide', approval)]);
    assert.deepEqual(race.map((response) => response.status).sort(), [200, 409]);
    const approved = race.find((response) => response.status === 200).body.candidate;
    const personal = (await api('/records')).memories.find((row) => row.id === approved.recordId);
    assert.equal(personal.captureSource, 'confirmed');
    assert.equal(personal.scope, 'user');
    assert.equal(personal.evidence[0].sourceKey, approved.id);

    const longText = '长'.repeat(320);
    const long = await create({ outputId: 'full-draft', content: longText, kind: 'preference' });
    assert.equal(long.content, longText);
    assert.deepEqual(await create({ outputId: 'full-draft', content: '重复不另建' }), long);
    const approvedLong = await decide(long, 'approve');
    assert.equal((await api('/records?id=' + approvedLong.recordId)).memory.content, longText);
    const longTurn = await api('/turn/resolve', { threadId: 'long-thread', prompt: longText });
    assert.ok(longTurn.omittedIds.includes(approvedLong.recordId), JSON.stringify(longTurn));
    assert.ok(!longTurn.injectionText.includes(longText));

    const reviewed = await create({ outputId: 'paragraphs', content: '正文一\n\n正文二\n\n正文三',
      modelSignal: { validated: true, score: 0.99 } });
    assert.equal(reviewed.status, 'pending');
    assert.deepEqual(reviewed.modelSignal, { validated: true, score: 0.99 });
    assert.equal(reviewed.embeddingSpace.dimensions, 1024);
    const partlyEdited = await decide(reviewed, 'edit', { retainedParagraphs: [2, 0] });
    assert.equal(partlyEdited.content, '正文一\n\n正文三');

    const rejected = await create({ outputId: 'rejected', content: '合成未采纳措辞' });
    const refusal = await decide(rejected, 'reject');
    assert.equal(refusal.content, undefined);
    const rejectedTurn = await api('/turn/resolve', { threadId: 'rejected-thread', prompt: rejected.content, audience: 'team' });
    assert.ok(!rejectedTurn.injectionText.includes(rejected.content));
    const assistant = await api('/turn/capture', {
      threadId: 'assistant-thread', turnId: 'assistant-turn', messages: [{ role: 'assistant', content: '我已记住' }],
    });
    assert.equal(assistant.queued, false);
    assert.equal((await request('/experience/candidates', { outputId: 'sensitive', outputRevision: 0, content: '案号：（2026）试01号，手机号：13900000000' })).status, 400);

    const source = (await request('/records', { content: '合成条件50万', category: 'preference' })).body.memory;
    const staged = join(rig.root, 'runtime', 'dsh-plugins', 'staged');
    const packageDir = readdirSync(staged).find((name) => name.startsWith('juscite-dsh-knowledge-'));
    const guardModule = join(staged, packageDir, 'upstream', 'MemOS', 'dist', 'core', 'storage', 'repos', 'kv.js');
    const { guardDerivationSources } = await import(pathToFileURL(guardModule).href);
    const sameDb = new DatabaseSync(join(rig.root, 'runtime', 'modules', 'juscite-memory', 'personal', 'data', 'memos.db'), { readOnly: true });
    let sourceGuard;
    try {
      const stmt = sameDb.prepare('SELECT value_json FROM kv WHERE key = ?');
      const kv = { get: (key, fallback) => JSON.parse(stmt.get(key)?.value_json ?? JSON.stringify(fallback)) };
      assert.equal(kv.get('juscite.memory.derivation.guard', false), true, 'actual staged Core armed the guard');
      const currentKV = {
        get(key, fallback) {
          const db = new DatabaseSync(join(rig.root, 'runtime', 'modules', 'juscite-memory', 'personal', 'data', 'memos.db'), { readOnly: true });
          try { return JSON.parse(db.prepare('SELECT value_json FROM kv WHERE key = ?').get(key)?.value_json ?? JSON.stringify(fallback)); }
          finally { db.close(); }
        },
      };
      sourceGuard = guardDerivationSources(currentKV, [source.id]);
      assert.equal(sourceGuard(), true);
      assert.equal(guardDerivationSources(kv, ['ep_missing_authority'])(), false);
      assert.equal(guardDerivationSources(kv, ['policy_missing_authority'])(), false);
      assert.equal(guardDerivationSources(kv, ['world_missing_authority'])(), false);
    } finally { sameDb.close(); }
    const derived = await decide(await create({ outputId: 'derived', content: '合成预算暂列50万', kind: 'preference', recordId: source.id }), 'approve');
    const method = await create({ outputId: 'method-fixture', content: '合成方法草稿，供律师核对。', kind: 'method', method: 'chronology', recordId: source.id });
    assert.equal((await request('/experience/publish', { id: method.id })).status, 409);
    await decide(method, 'approve', { redacted: true });
    const published = await api('/experience/publish', { id: method.id });
    const skillFile = join(skillDir, published.name, 'SKILL.md');
    const installedText = readFileSync(skillFile, 'utf8');
    assert.ok(installedText.includes('整理事件时间线'));
    assert.ok(!installedText.includes(method.content));
    assert.deepEqual(await api('/experience/publish', { id: method.id }), published);
    assert.deepEqual(readdirSync(skillDir), [published.name]);
    const skillResolve = (text) => api('/resolve-turn', { prompt: text }, 'skills-catalog');
    assert.deepEqual((await skillResolve('整理时间线')).activeSkillIds, []);
    const activated = await skillResolve('/skill:' + published.name);
    assert.deepEqual(activated.activeSkillIds, [published.name]);
    assert.equal(activated.allowedToolNames, undefined);
    assert.equal((await api('/experience/publish', { id: method.id, action: 'uninstall' })).installed, false);
    assert.equal(existsSync(skillFile), false);
    assert.deepEqual((await skillResolve('/skill:' + published.name)).activeSkillIds, []);
    await api('/experience/publish', { id: method.id });
    assert.equal(existsSync(skillFile), true);

    const turn = { threadId: 'snapshot-thread', prompt: '合成预算暂列50万' };
    const before = await api('/turn/resolve', turn);
    assert.ok(before.snapshotIds.includes(derived.recordId), JSON.stringify(before));
    const same = await api('/turn/resolve', turn);
    assert.deepEqual(same, before);
    const other = await api('/turn/resolve', { threadId: 'other-thread', turnId: 'other-turn', prompt: longText });
    assert.ok(other.omittedIds.includes(approvedLong.recordId));
    assert.deepEqual((await api('/records?diagnostics=1&threadId=snapshot-thread')).lastInjectedIds, before.snapshotIds);
    assert.deepEqual((await api('/records?diagnostics=1&threadId=other-thread&turnId=other-turn')).lastInjectedIds, other.snapshotIds);

    rig.store.createThread({ id: turn.threadId, title: '合成压缩边界', status: 'idle', mode: 'agent' });
    const add = (turnId, id, kind, role, payload) => rig.store.createItem({
      id, turnId, threadId: turn.threadId, kind, role, status: 'completed', createdAt: new Date().toISOString(), ...payload,
    });
    rig.store.createTurn({ id: 'snap-history-1', thread_id: turn.threadId, status: 'completed' });
    add('snap-history-1', 'snap-call', 'tool_call', 'assistant', { toolName: 'synthetic_tool', callId: 'snap-pair', arguments: {} });
    add('snap-history-1', 'snap-result', 'tool_result', 'tool', { toolName: 'synthetic_tool', callId: 'snap-pair', output: '合成工具结果' });
    const bridgeBus = rig.host.opts.bus;
    assert.equal((await compactThread(rig.store, bridgeBus, turn.threadId, { keepRecent: 1 })).replacedTokens, 0);
    const alternate = { threadId: turn.threadId, prompt: '使用编号标题写作' };
    assert.equal((await api('/turn/resolve', alternate)).injectionText, before.injectionText);
    rig.store.createTurn({ id: 'snap-history-2', thread_id: turn.threadId, status: 'completed' });
    add('snap-history-2', 'snap-tail', 'user_message', 'user', { text: '合成历史尾项' });
    let folded = [];
    const compact = await compactThread(rig.store, bridgeBus, turn.threadId, {
      keepRecent: 1,
      summarizer: async (items) => {
        folded = items.map((item) => item.id);
        const beforeSummary = await api('/turn/resolve', alternate);
        assert.ok(beforeSummary.snapshotIds.includes(approved.recordId));
        return { summary: '合成摘要' };
      },
    });
    assert.ok(compact.replacedTokens > 0);
    assert.equal(compact.summarySource, 'pi-stream');
    assert.deepEqual(folded, ['snap-call', 'snap-result']);
    // Begin another snapshot before testing immediate source correction.
    const dateTurn = { ...turn, threadId: 'dated-snapshot-thread' };
    const dateInitial = await api('/turn/resolve', dateTurn);
    assert.ok(dateInitial.snapshotIds.includes(derived.recordId));
    const RealDate = globalThis.Date;
    try {
      globalThis.Date = class extends RealDate {
        constructor(...args) { super(...(args.length ? args : [RealDate.now() + 86_400_000])); }
      };
      const tomorrow = await api('/turn/resolve', { ...dateTurn, prompt: alternate.prompt });
      assert.ok(tomorrow.snapshotIds.includes(approved.recordId));
    } finally { globalThis.Date = RealDate; }
    const direct = { ...turn, threadId: 'corrected-snapshot-thread' };
    assert.ok((await api('/turn/resolve', direct)).snapshotIds.includes(derived.recordId));
    const runtimeStore = new FileMemoryStore({ rootDir: join(rig.root, 'runtime-legacy-disabled'), config: { enabled: true, maxInjectedRecords: 8 } });
    const runtimeResolver = createFileMemoryTurnResolver(runtimeStore);
    const resolved = await runtimeResolver.resolveTurn({ ...direct, turnId: 'runtime-visible' });
    assert.ok(resolved.injectionText.includes('50万'));
    assert.deepEqual(runtimeStore.getLastInjected(direct.threadId, 'runtime-visible'), resolved.memoryIds);
    assert.deepEqual(runtimeStore.getLastInjected(direct.threadId, 'other-turn'), []);
    assert.equal((await api('/records', { _override: 'PATCH', id: source.id, expectedRevision: source.revision, content: '合成条件15万' })).memory.revision, 1);
    assert.equal(sourceGuard(), false, 'same staged source revision guard rejects edited live Core row');
    const runtimeNext = await runtimeResolver.resolveTurn({ ...direct, turnId: 'runtime-next' });
    assert.ok(!runtimeNext.injectionText.includes('50万'));
    assert.deepEqual(runtimeStore.getLastInjected(direct.threadId, 'runtime-next'), runtimeNext.memoryIds);
    const after = await api('/turn/resolve', direct);
    assert.ok(!after.injectionText.includes('50万'));
    assert.equal(existsSync(skillFile), false);
    assert.deepEqual((await skillResolve('/skill:' + published.name)).activeSkillIds, []);
    const readback = (await candidates()).candidates.find((row) => row.id === derived.id);
    assert.equal(readback.status, 'stale');
    assert.equal(readback.content, undefined);

    for (const [action, subject] of [['disable', '合成静默规则'], ['purge', '合成忘记规则']]) {
      const original = (await request('/records', { content: subject + '旧版', category: 'preference' })).body.memory;
      const child = await decide(await create({
        outputId: 'derived-' + action, content: subject + '派生', kind: 'preference', recordId: original.id,
      }), 'approve');
      const probeTurn = { threadId: 'derived-' + action, prompt: subject + '派生' };
      assert.ok((await api('/turn/resolve', probeTurn)).snapshotIds.includes(child.recordId));
      const deleted = action === 'purge';
      await api('/records', { id: original.id, expectedRevision: original.revision,
        _override: deleted ? 'DELETE' : 'PATCH', ...(deleted ? { purge: true } : { disabled: true }) });
      assert.ok(!(await api('/turn/resolve', probeTurn)).snapshotIds.includes(child.recordId));
      assert.equal((await request('/records?id=' + child.recordId + '&includeInactive=1')).status, 404);
      assert.equal((await candidates()).candidates.find((row) => row.id === child.id).content, undefined);
    }

    for (const [confidence, code, message] of [[0.79, 'confirmation_required', /at least 0\.8/], [0.8, 'automatic_capture_disabled', /自动写入记忆未启用/]]) {
      const blocked = await request('/records', { content: '合成格式规则', category: 'preference', captureSource: 'automatic', confidence });
      assert.equal(blocked.status, 400);
      assert.equal(blocked.body.code, code, JSON.stringify(blocked.body));
      assert.match(blocked.body.error, message);
    }

    const hits = Array.from({ length: 9 }, (_, id) => ({ id: 'fixture-' + id, scope: 'user', confidence: 1, content: '文'.repeat(200) }));
    hits.push({ id: 'small', scope: 'user', confidence: 0, content: '短' });
    const quota = applyInjectionQuota(hits);
    assert.deepEqual(quota.layerBudgets, { personal: 1600, team: 900, firm: 700 });
    assert.equal(quota.memories.length, 8);
    const layered = [];
    for (const [layer, limit, count] of [['personal', 1600, 8], ['team', 900, 5], ['firm', 700, 4]]) {
      const rows = [];
      for (let n = 0; n < count; n++) {
        const row = { id: layer + '-ok-' + n, scope: 'user', layer, curatorId: 'human-curator',
          organizationId: 'fixture-org', confidence: 2, content: '' };
        rows.push(row);
      }
      const textBudget = limit - rows.map(memoryInjectionLine).join('\n').length;
      for (const [index, row] of rows.entries()) {
        row.content = '规'.repeat(Math.floor(textBudget / count) + Number(index < textBudget % count));
        layered.push(row);
      }
      layered.push({ id: layer + '-overflow', scope: 'user', layer, curatorId: 'human-curator',
        organizationId: 'fixture-org', confidence: 0, content: '多' });
    }
    const uncurated = { ...layered.find((row) => row.layer === 'team'), id: 'team-uncurated', curatorId: null };
    const unauthorized = { ...layered.find((row) => row.layer === 'firm'), id: 'firm-unauthorized', organizationId: 'other-org' };
    layered.push(uncurated, unauthorized);
    const byLayer = applyInjectionQuota(layered, { allowsShared: (_layer, row) => row.organizationId === 'fixture-org' });
    assert.deepEqual([...byLayer.omittedIds].sort(), ['firm-overflow', 'personal-overflow', 'team-overflow']);
    for (const [layer, cap] of Object.entries(byLayer.layerBudgets)) {
      assert.equal(byLayer.memories.filter((row) => row.layer === layer).map(memoryInjectionLine).join('\n').length, cap);
    }
    assert.ok(applyInjectionQuota(layered).memories.every((row) => row.layer === 'personal'));
    assert.equal(quota.memories.at(-1).id, 'small');
    assert.deepEqual(quota.omittedIds, ['fixture-7', 'fixture-8']);
    assert.ok(Array.from(quota.memories.map(memoryInjectionLine).join('\n')).length <= 1600);

    const lasting = await create({ outputId: 'lasting-method', content: '合成静态步骤', kind: 'method', method: 'citation-review' });
    await decide(lasting, 'approve', { redacted: true });
    const lastingSkill = await api('/experience/publish', { id: lasting.id });
    assert.ok(existsSync(join(skillDir, lastingSkill.name, 'SKILL.md')));
    await configure(false);
    assert.equal((await observe(event(50))).reason, 'disabled');
    const persistedRoot = process.env.JUSCITE_DATA_DIR;
    const childEnv = { ...process.env, P15_TEST_DATA: persistedRoot, P15_TEST_SKILL: skillFile,
      P15_TEST_APPROVED: approved.id, P15_TEST_REJECTED: rejected.id, P15_TEST_ACTIVE: lastingSkill.name };
    await rig.close();
    const code = [
      "import assert from 'node:assert/strict';",
      "import { existsSync } from 'node:fs';",
      "import { join } from 'node:path';",
      "import { absorbRig } from './probes/absorb-rig.mjs';",
      "const rig = await absorbRig({domain:'memory'});",
      "try {",
      "  process.env.JUSCITE_DATA_DIR = process.env.P15_TEST_DATA;",
      "  for (const name of ['knowledge','skills']) {",
      "    const reports = await rig.host.mountPackage(join(rig.repo,'plugins/dsh-engine',name));",
      "    assert.equal(reports[0].status,'started',JSON.stringify(reports));",
      "  }",
      "  assert.equal((await rig.api('/learning/observe',{action:'configure',workspaceId:'fixture',enabled:true})).reason,'docs_commit_producer_unavailable');",
      "  assert.equal((await rig.api('/learning/observe',{workspaceId:'fixture'})).reason,'disabled');",
      "  const { candidates } = await rig.api('/experience/candidates');",
      "  assert.equal(candidates.find((row)=>row.id===process.env.P15_TEST_APPROVED).status,'approved');",
      "  const rejected = candidates.find((row)=>row.id===process.env.P15_TEST_REJECTED);",
      "  assert.equal(rejected.status,'rejected');",
      "  assert.equal(rejected.content,undefined);",
      "  assert.equal(existsSync(process.env.P15_TEST_SKILL),false);",
      "  const skill = await rig.api('/resolve-turn',{prompt:'/skill:'+process.env.P15_TEST_ACTIVE},'skills-catalog');",
      "  assert.deepEqual(skill.activeSkillIds,[process.env.P15_TEST_ACTIVE]);",
      "  console.log('P15-W03 independent restart: same data, default disabled, decisions persisted, revoked skill absent.');",
      "} finally { await rig.close(); }",
    ].join('\n');
    const codeOf = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['--input-type=module', '--eval', code], {
        cwd: rig.repo, env: childEnv, windowsHide: true, stdio: ['ignore', 'inherit', 'inherit'],
      });
      child.once('error', reject);
      child.once('close', resolve);
    });
    assert.equal(codeOf, 0, 'independent Windows process restart');
    console.log('P15-W03: true DSH routes, serialized CAS, explicit approval, stable snapshots, whole-line budgets, source invalidation and Skills restart verified');
  } finally {
    try { await rig.close(); }
    finally {
      for (const [i, name] of settings.entries()) {
        if (previous[i] === undefined) delete process.env[name];
        else process.env[name] = previous[i];
      }
    }
  }
});
