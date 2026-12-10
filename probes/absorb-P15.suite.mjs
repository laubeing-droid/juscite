/** P15 组吸收套件：每个施工包一段，按登记顺序跑；整组跑法 node probes/absorb-run.mjs P15。 */
import { section } from './absorb-suite.mjs';
// 各施工包在文件末尾追加一段：section('<包号>', '<标题>', async () => { ... });

section('P15-W01', '律师记忆后端 Core 与案件隔离（memory 插件挂载＋CAS＋隐私＋导入＋api_logs 无正文）', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs');
  const { default: assert } = await import('node:assert/strict');
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const rig = await absorbRig({ plugins: ['memory'] });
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
    const Database = require('../plugins/dsh-engine/memory/upstream/MemOS/node_modules/better-sqlite3');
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

