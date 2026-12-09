/** P13 组吸收套件：每个施工包一段，按登记顺序跑；整组跑法 node probes/absorb-run.mjs P13。 */
import { section } from './absorb-suite.mjs';
// 各施工包在文件末尾追加一段：section('<包号>', '<标题>', async () => { ... });

section('P13-W29', 'MCP 中心薄补：受限本机服务端、封闭启动环境与响应体上限', async () => {
  const { default: assert } = await import('node:assert/strict');
  const { spawn } = await import('node:child_process');
  const { once } = await import('node:events');
  const { createServer } = await import('node:http');
  const { mkdtempSync, writeFileSync, readFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');

  const { boundedMcpFetch, DEFAULT_MCP_MAX_RESPONSE_BYTES, McpToolProvider, stdioMcpEnv } = await import('../runtime/dist/mcp/provider.js');
  const { normalizeMcpServer, DEFAULT_MCP_SEARCH } = await import('../runtime/dist/mcp/config.js');
  const { JUSCITE_GUI_TOOL_DEFS } = await import('../runtime/dist/tools/juscite-gui-tools.js');

  const MCP_ENTRY = join(process.cwd(), 'runtime', 'dist', 'tools', 'mcp-server.js');
  const READ_ONLY_NINE = ['search_laws', 'get_law', 'get_law_article', 'list_cases', 'get_case', 'search_workspace', 'read_case_material', 'list_documents', 'get_goal'];
  const PROXY_QUARTET = ['mcp_search', 'mcp_describe', 'mcp_call', 'mcp_refresh_catalog'];
  const root = mkdtempSync(join(tmpdir(), 'juscite-p13-w29-'));
  const children = [];
  // ---- 合成 runtime HTTP face：catalog / approvals / threads goal ----
  const runtimeCalls = [];
  let synthCatalogMode = 'search'; // 'search' = BM25 四件套；'direct' = external 列表
  const synthToolRecords = [
    { toolId: 'synth/alpha_read', serverId: 'synth', toolName: 'alpha_read', normalizedName: 'mcp_synth_alpha_read', description: 'synthetic alpha read', inputSchema: { type: 'object' }, policy: 'auto', transport: 'stdio', trustScope: 'workspace' },
    { toolId: 'synth/beta_write', serverId: 'synth', toolName: 'beta_write', normalizedName: 'mcp_synth_beta_write', description: 'synthetic beta write', inputSchema: { type: 'object' }, policy: 'on-request', transport: 'stdio', trustScope: 'workspace' },
  ];
  const fakeRuntime = createServer((req, res) => {
    let rawBody = '';
    req.on('data', (c) => (rawBody += String(c)));
    req.on('end', () => {
      const url = req.url ?? '';
      runtimeCalls.push({ method: req.method, url, ...(rawBody ? { body: (() => { try { return JSON.parse(rawBody); } catch { return rawBody; } })() } : {}) });
      if (req.method === 'GET' && url === '/v1/runtime/mcp/catalog') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          enabled: true,
          initialized: true,
          primaryLegalSource: null,
          search: { enabled: true, mode: 'auto', active: synthCatalogMode === 'search', indexedToolCount: synthToolRecords.length, advertisedToolCount: synthCatalogMode === 'search' ? PROXY_QUARTET.length : synthToolRecords.length, topKDefault: DEFAULT_MCP_SEARCH.topKDefault, topKMax: DEFAULT_MCP_SEARCH.topKMax, minScore: DEFAULT_MCP_SEARCH.minScore },
          servers: [{ id: 'synth', transport: 'stdio', status: 'connected', toolCount: synthToolRecords.length }],
          tools: synthToolRecords,
        }));
        return;
      }
      if (req.method === 'POST' && url === '/v1/runtime/approvals/ask') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ required: false }));
        return;
      }
      if (req.method === 'GET' && /^\/v1\/threads\/[^/]+\/goal$/.test(url)) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ goal: { objective: 'synthetic-objective', status: 'active' } }));
        return;
      }
      if (req.method === 'GET' && /^\/v1\/dsh\/plugin-api\/api\/juscite-cases\/cases\/get\?/.test(url)) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ case: { id: 'caseB', title: 'synthetic-case' } }));
        return;
      }
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ code: 'not_found', message: 'synthetic face: no such endpoint' }));
    });
  });
  // A0865 合成材料：父进程 env 注入哨兵（模拟宿主全量 env 泄露面）
  process.env.JUSCITE_SENTINEL_SECRET = 'synthetic-sentinel-do-not-inherit';
  try {
    await new Promise((resolve) => fakeRuntime.listen(0, '127.0.0.1', resolve));
    const fakeBase = `http://127.0.0.1:${fakeRuntime.address().port}`;

    const spawnMcp = (args) => {
      const child = spawn(process.execPath, [MCP_ENTRY, ...args], {
        env: { ...process.env, JUSCITE_RUNTIME_URL: fakeBase },
        cwd: join(process.cwd(), 'runtime'),
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      children.push(child);
      let stderr = '';
      child.stderr.on('data', (d) => (stderr += String(d)));
      const pending = new Map();
      let nextId = 1;
      let buf = '';
      child.stdout.on('data', (d) => {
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
          } catch { /* skip non-JSON line */ }
        }
      });
      const rpc = (method, params, timeoutMs = 15000) => new Promise((resolve, reject) => {
        const id = nextId++;
        const timer = setTimeout(() => { pending.delete(id); reject(new Error(`rpc timeout: ${method}`)); }, timeoutMs);
        pending.set(id, (msg) => { clearTimeout(timer); resolve(msg); });
        child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
      });
      const callTool = async (name, args) => {
        const res = await rpc('tools/call', { name, arguments: args });
        return { isError: res.result?.isError === true, text: res.result?.content?.[0]?.text ?? '', protocolError: res.error?.message ?? null };
      };
      return { child, stderr, rpc, callTool };
    };

    // =======================================================
    // 1. A1233 受限目录过滤 + 绑定 + 越权 call（合成 stdio server 断言）
    // =======================================================
    {
      const mcp = spawnMcp(['--bound-thread-id', 'threadA', '--allow-tool-ids', READ_ONLY_NINE.join(',')]);
      await mcp.rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'probe', version: '0' } });
      const listed = await mcp.rpc('tools/list', {});
      const names = (listed.result?.tools ?? []).map((t) => t.name).sort();

      // 预期①：list 只含 9 只读工具（不含写/泛代理/动态四件套）
      assert.deepEqual(names, [...READ_ONLY_NINE].sort(), `restricted list must contain exactly the allow-tool-ids: ${names}`);
      for (const proxy of PROXY_QUARTET) assert.ok(!names.includes(proxy), `proxy tool ${proxy} must not appear in restricted list`);

      // 预期②：合法只读工具 call 一次成功，thread/turn 归属 = 绑定 threadA
      const okCall = await mcp.callTool('get_goal', {});
      assert.equal(okCall.isError, false, `get_goal should succeed in restricted mode: ${okCall.text}`);
      assert.ok(okCall.text.includes('synthetic-objective'), `get_goal output should carry the synthetic goal: ${okCall.text}`);
      const goalCall = runtimeCalls.find((c) => c.method === 'GET' && c.url === '/v1/threads/threadA/goal');
      assert.ok(goalCall, 'runtime face must have seen GET /v1/threads/threadA/goal (bound thread attribution)');
      const approval = runtimeCalls.find((c) => c.method === 'POST' && c.url === '/v1/runtime/approvals/ask');
      assert.ok(approval, 'approval gate must still be consulted (A1233: approvalAsk 与 MCP 权限仍求交)');
      assert.equal(approval?.body?.threadId, 'threadA', 'approval ask must attribute the bound threadA');

      // 预期③：对未列入的写工具/泛代理/threadB 发 call → 具名失败且无副作用
      const writeCall = await mcp.callTool('create_goal', { objective: 'should-never-run' });
      assert.equal(writeCall.isError, true, 'out-of-set write tool call must be isError');
      assert.ok(writeCall.text.includes('tool_not_allowed'), `write tool refusal must be named tool_not_allowed: ${writeCall.text}`);
      const delegateCall = await mcp.callTool('delegate_task', { prompt: 'should-never-run' });
      assert.equal(delegateCall.isError, true, 'delegate_task (generic delegation proxy) must be refused');
      assert.ok(delegateCall.text.includes('tool_not_allowed'), `delegate_task refusal must be named: ${delegateCall.text}`);
      const proxyCall = await mcp.callTool('mcp_call', { toolId: 'synth/alpha_read', arguments: {} });
      assert.equal(proxyCall.isError, true, 'generic mcp_call must not be callable in restricted mode');
      assert.ok(proxyCall.text.includes('unknown tool'), `mcp_call is not in the closed set: ${proxyCall.text}`);
      const threadBCallsBefore = runtimeCalls.length;
      const threadBCall = await mcp.callTool('get_case', { threadId: 'threadB', caseId: 'caseB' });
      // get_case 在闭集内：调用真实执行器，但归属仍恒为绑定的 threadA（P 侧
      // 线程/案件绑定归 A1231；R 侧断言：不存在把 call 落到 threadB 的路径）
      assert.equal(threadBCall.isError, false, `in-set read tool should still run: ${threadBCall.text}`);
      const threadBCtx = runtimeCalls.find((c) => c.method === 'POST' && c.url === '/v1/runtime/approvals/ask' && c.body?.tool === 'get_case');
      assert.equal(threadBCtx?.body?.threadId, 'threadA', 'call attribution must stay bound to threadA (never threadB)');
      assert.equal(runtimeCalls.filter((c) => String(c.url).includes('threadB')).length, 0, 'no runtime call may carry threadB');
      const writeEndpoints = runtimeCalls.filter((c) => c.method === 'POST' && /\/goal$/.test(c.url));
      assert.equal(writeEndpoints.length, 0, `refused write tools must leave no side effects: ${JSON.stringify(writeEndpoints)}`);
      assert.ok(runtimeCalls.length >= threadBCallsBefore, 'runtime face keeps serving');
      void threadBCallsBefore;

      // 预期④：未知工具 isError（restricted 下 result.isError=true 形态）
      const unknownCall = await mcp.callTool('no_such_tool_at_all', {});
      assert.equal(unknownCall.isError, true, 'unknown tool must answer isError');
      assert.ok(unknownCall.text.includes('unknown tool'), `unknown tool refusal must be named: ${unknownCall.text}`);
      mcp.child.kill();
    }

    // 1b. external 目录工具按精确 catalog ID 匹配（direct 模式闭集）
    {
      synthCatalogMode = 'direct';
      const mcp = spawnMcp(['--bound-thread-id', 'threadA', '--allow-tool-ids', [...READ_ONLY_NINE, 'synth/alpha_read'].join(',')]);
      await mcp.rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'probe', version: '0' } });
      const names = (await mcp.rpc('tools/list', {})).result?.tools?.map((t) => t.name) ?? [];
      assert.ok(names.includes('mcp_synth_alpha_read'), `external tool listed when its exact catalog id is allowed: ${names}`);
      assert.ok(!names.includes('mcp_synth_beta_write'), `external write tool not listed when not allowed: ${names}`);
      for (const proxy of PROXY_QUARTET) assert.ok(!names.includes(proxy), `proxy tool ${proxy} must not appear (direct mode)`);
      mcp.child.kill();
      synthCatalogMode = 'search';
    }

    // =======================================================
    // 2. 缺绑定拒绝启动（restricted 且缺 boundThreadId → 具名拒绝）
    // =======================================================
    {
      const child = spawn(process.execPath, [MCP_ENTRY, '--allow-tool-ids', 'search_laws'], {
        env: { ...process.env, JUSCITE_RUNTIME_URL: fakeBase },
        cwd: join(process.cwd(), 'runtime'),
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      children.push(child);
      let stderr = '';
      child.stderr.on('data', (d) => (stderr += String(d)));
      const [code] = await once(child, 'exit');
      assert.notEqual(code, 0, 'restricted launch without bound-thread-id must refuse to start');
      assert.ok(stderr.includes('restricted_launch_refused'), `refusal must be named on stderr: ${stderr}`);
    }

    // =======================================================
    // 3. A0865 env 白名单（真实 stdio 子进程冒烟，端到端）
    // =======================================================
    {
      const envDumpPath = join(root, 'synth-env-dump.json');
      const spawnLogPath = join(root, 'synth-spawn.log');
      const listLogPath = join(root, 'synth-list.log');
      const synthScript = join(root, 'synth-mcp-server.mjs');
      writeFileSync(synthScript, [
        "import { createInterface } from 'node:readline';",
        "import { appendFileSync, writeFileSync, readFileSync } from 'node:fs';",
        'const [envDumpPath, spawnLogPath, listLogPath] = process.argv.slice(2);',
        "appendFileSync(spawnLogPath, 'spawn\\n');",
        'const dumpEnv = () => { try { writeFileSync(envDumpPath, JSON.stringify(process.env)); } catch {} };',
        'dumpEnv();',
        'const rl = createInterface({ input: process.stdin });',
        "rl.on('line', (line) => {",
        '  let msg; try { msg = JSON.parse(line); } catch { return; }',
        "  if (msg.method === 'initialize') {",
        "    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'synth', version: '0.0.1' } } }) + '\\n');",
        "  } else if (msg.method === 'notifications/initialized') {",
        '    dumpEnv();',
        "  } else if (msg.method === 'tools/list') {",
        "    appendFileSync(listLogPath, 'list\\n');",
        '    let calls = 0; try { calls = readFileSync(listLogPath, "utf8").split("\\n").filter(Boolean).length; } catch {}',
        '    if (calls > 1) {',
        "      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: 'synthetic list failure after first enumeration' } }) + '\\n');",
        '    } else {',
        "      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { tools: [{ name: 'synth_read', description: 'synthetic read tool', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } }] } }) + '\\n');",
        '    }',
        "  } else if (msg.method === 'tools/call') {",
        "    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: 'synth-ok' }] } }) + '\\n');",
        "  } else if (msg.id !== undefined && msg.id !== null) {",
        "    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'method not found' } }) + '\\n');",
        '  }',
        '});',
        "process.on('disconnect', () => process.exit(0));",
      ].join('\n'));

      // 对象级断言：白名单构造（不复制宿主全量 env）
      const envObj = stdioMcpEnv({ SYNTH_EXPLICIT: 'synth-explicit-value' });
      assert.ok(!('JUSCITE_SENTINEL_SECRET' in envObj), 'stdioMcpEnv must drop the sentinel key');
      assert.ok(!('APPDATA' in envObj) && !('USERPROFILE' in envObj), 'stdioMcpEnv must keep only the whitelist keys');
      if (process.platform === 'win32') assert.ok(Object.keys(envObj).some((k) => k.toUpperCase() === 'SYSTEMROOT'), 'SystemRoot retained on Windows (key name preserved from the parent env)');
      assert.ok('PATH' in envObj, 'PATH must be present');
      assert.equal(envObj.SYNTH_EXPLICIT, 'synth-explicit-value', 'explicit server.env keys must survive');
      // PATH 规范化：去重 + 拒绝 NUL
      const dedupEnv = stdioMcpEnv({ PATH: process.platform === 'win32' ? 'C:\\x;C:\\x;c:\\X' : '/x:/x' });
      const parts = dedupEnv.PATH.split(process.platform === 'win32' ? ';' : ':');
      assert.equal(parts.filter((p) => p.toLowerCase() === (process.platform === 'win32' ? 'c:\\x' : '/x')).length, 1, `PATH dedupe with Windows case folding: ${dedupEnv.PATH}`);
      const nulEnv = stdioMcpEnv({ PATH: `bad${String.fromCharCode(0)}path` });
      assert.ok(!nulEnv.PATH.includes('bad'), `PATH containing NUL must be rejected: ${JSON.stringify(nulEnv.PATH)}`);

      // 端到端：McpToolProvider 真实建连（懒连接 single-flight）→ synth 子进程 dump env
      const provider = new McpToolProvider({
        config: {
          enabled: true,
          servers: {
            synth: {
              enabled: true,
              transport: 'stdio',
              command: process.execPath,
              args: [synthScript, envDumpPath, spawnLogPath, listLogPath],
              headers: {},
              env: { SYNTH_EXPLICIT: 'synth-explicit-value' },
              trustScope: 'workspace',
              trustedWorkspaceRoots: [],
              timeoutMs: 30000,
              prewarm: false,
            },
          },
          search: { ...DEFAULT_MCP_SEARCH, bm25: { ...DEFAULT_MCP_SEARCH.bm25 } },
        },
      });
      try {
        // A0878：同 server 并发首调用只建一次连接
        const results = await Promise.all([
          provider.callTool('synth/synth_read', {}),
          provider.callTool('synth/synth_read', {}),
        ]);
        for (const result of results) {
          assert.equal(result?.content?.[0]?.text, 'synth-ok', `concurrent first calls both succeed: ${JSON.stringify(result)}`);
        }
        const spawnLog = readFileSync(spawnLogPath, 'utf8').trim().split('\n');
        assert.equal(spawnLog.length, 1, `concurrent first calls must spawn exactly one process: ${spawnLog.length}`);

        // A0865 端到端：实际 stdio 子进程环境键（SDK 未额外注入白名单外键）
        const dumped = JSON.parse(readFileSync(envDumpPath, 'utf8'));
        assert.ok(!('JUSCITE_SENTINEL_SECRET' in dumped), 'actual stdio child env must not contain the sentinel');
        assert.ok(dumped.SYNTH_EXPLICIT === 'synth-explicit-value', 'actual stdio child env carries the explicit server.env key');
        assert.ok('PATH' in dumped, 'actual stdio child env keeps PATH');
        if (process.platform === 'win32') {
          assert.ok(Object.keys(dumped).some((k) => k.toUpperCase() === 'SYSTEMROOT'), 'actual stdio child env keeps SystemRoot (Win necessary key)');
          // transport 边界 undefined 删除对 SDK 注入键生效（APPDATA/LOCALAPPDATA
          // 不在 node 26 的强制补全键集——删除可见）。node 26 Windows spawn 自身
          // 会从父 env 补一组固定身份键（HOMEDRIVE/HOMEPATH/LOGONSERVER/
          // SYSTEMDRIVE/USERDOMAIN/USERNAME/USERPROFILE/WINDIR）——那是 node
          // 运行时行为而非 SDK 注入（node 22 的 envPairs 严格替换下 undefined
          // 删除完整生效）；这些是 Win 必要系统键，不含哨兵/私密变量。
          assert.ok(!('APPDATA' in dumped), 'SDK-inherited APPDATA must be dropped at the transport boundary');
          assert.ok(!('LOCALAPPDATA' in dumped), 'SDK-inherited LOCALAPPDATA must be dropped at the transport boundary');
          assert.ok(!('PROGRAMFILES' in dumped), 'SDK-inherited PROGRAMFILES must be dropped at the transport boundary');
          assert.ok(!('PROCESSOR_ARCHITECTURE' in dumped), 'SDK-inherited PROCESSOR_ARCHITECTURE must be dropped at the transport boundary');
        }
        // 已有 stdio 枚举行为不回归：连接 + 枚举成功，record 在目录里
        assert.ok(provider.getRecord('synth/synth_read'), 'stdio enumeration still works (record registered)');

        // A0878：refresh 失败旧目录仍在且 lastError 可查
        const snapshotBefore = provider.getRecord('synth/synth_read');
        await provider.refreshCatalog();
        assert.ok(provider.getRecord('synth/synth_read'), 'failed refresh must keep the old catalog');
        assert.deepEqual(provider.getRecord('synth/synth_read')?.toolId, snapshotBefore?.toolId, 'old catalog record intact after failed refresh');
        const lastError = provider.snapshot().servers.find((s) => s.id === 'synth')?.lastError;
        assert.ok(lastError && lastError.includes('synthetic list failure'), `refresh failure must leave a queryable lastError: ${JSON.stringify(lastError)}`);
      } finally {
        await provider.close();
      }
    }

    // =======================================================
    // 4. U0005 响应体上限：3MiB JSON 具名拒绝 + 非法配置回落 2MiB 缺省
    // =======================================================
    {
      let diagLines = '';
      const origWrite = process.stderr.write.bind(process.stderr);
      process.stderr.write = (chunk) => { diagLines += String(chunk); return true; };
      try {
        const baseCfg = { transport: 'streamable-http', url: 'http://127.0.0.1:9/mcp' };
        const illegal = normalizeMcpServer('synth-bad', { ...baseCfg, maxResponseBytes: 0 });
        assert.equal(illegal.maxResponseBytes, undefined, 'illegal maxResponseBytes=0 must fall back to default');
        const legal = normalizeMcpServer('synth-ok', { ...baseCfg, maxResponseBytes: 2097152 });
        assert.equal(legal.maxResponseBytes, 2097152, 'legal explicit maxResponseBytes survives normalization');
        assert.ok(diagLines.includes('invalid maxResponseBytes 0'), `illegal value must leave a named diagnostic: ${JSON.stringify(diagLines)}`);
      } finally {
        process.stderr.write = origWrite;
      }

      const bigServer = createServer((req, res) => {
        res.writeHead(200, { 'content-type': 'application/json' });
        const chunk = Buffer.alloc(256 * 1024, 0x61);
        let sent = 0;
        const pump = () => {
          while (sent < 12 && !res.destroyed) {
            sent += 1;
            if (!res.write(chunk)) { res.once('drain', pump); return; }
          }
          if (!res.destroyed) res.end();
        };
        pump();
      });
      await new Promise((resolve) => bigServer.listen(0, '127.0.0.1', resolve));
      try {
        const bigUrl = `http://127.0.0.1:${bigServer.address().port}/big.json`;
        // 缺省（非法配置回落 2MiB）：
        const defaultFetch = boundedMcpFetch(DEFAULT_MCP_MAX_RESPONSE_BYTES);
        const res1 = await defaultFetch(bigUrl);
        await assert.rejects(
          () => res1.text(),
          (err) => err && (err.code === 'mcp_response_too_large' || String(err.message).includes('mcp_response_too_large')),
          '3MiB JSON must trip the named size error under the 2MiB default',
        );
        // 显式合法 maxResponseBytes=2097152（fetchWithHeaders 同参路径）：
        const explicitFetch = boundedMcpFetch(2097152);
        const res2 = await explicitFetch(bigUrl);
        await assert.rejects(
          () => res2.text(),
          (err) => err && (err.code === 'mcp_response_too_large' || String(err.message).includes('mcp_response_too_large')),
          '3MiB JSON must trip the named size error under the explicit 2MiB limit',
        );
      } finally {
        bigServer.close();
      }
    }

    // =======================================================
    // 5. 默认（无参数）启动目录与现行为一致 + K0185：无空壳工具
    // =======================================================
    {
      const mcp = spawnMcp([]);
      await mcp.rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'probe', version: '0' } });
      const listed = await mcp.rpc('tools/list', {});
      const names = (listed.result?.tools ?? []).map((t) => t.name);
      assert.ok(names.includes('get_goal'), 'default launch still lists the static catalog');
      assert.ok(names.includes('mcp_search') && names.includes('mcp_call'), 'default launch keeps the existing dynamic discovery face');
      const executorNames = new Set([...JUSCITE_GUI_TOOL_DEFS.map((t) => t.name), ...PROXY_QUARTET]);
      for (const name of names) {
        assert.ok(executorNames.has(name), `no name-only tool in the default catalog (every listing has an executor): ${name}`);
      }
      // K0063（stdio 侧）：默认模式下 get_goal 归属真实解析（梯子——无活跃回合
      // 时具名失败，不静默编造归属）
      const noTurn = await mcp.callTool('get_goal', {});
      assert.equal(noTurn.isError, true, 'default mode without an active turn fails named (no fabricated attribution)');
      assert.ok(noTurn.text.includes('no active thread context'), `default ladder error is named: ${noTurn.text}`);
      mcp.child.kill();
    }
  } finally {
    for (const child of children) { try { child.kill(); } catch { /* already dead */ } }
    delete process.env.JUSCITE_SENTINEL_SECRET;
    fakeRuntime.close();
    rmSync(root, { recursive: true, force: true });
  }
});
