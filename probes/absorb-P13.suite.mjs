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

// P13-W18 当事人档案薄补：文本解析预览（不落库）、删除阻断预检、邮箱重复提示（C101 负向裁定并包）。
// 合成输入：隔离 dataDir；预置甲（contact='  USER@Example.COM '）与乙（机构含统一社会信用代码）；
// 解析文本=自然人块（18 位数字残缺证号）+ 机构块（完整统一社会信用代码）+ 一块无主体名标签的地址块。
section('P13-W18', '当事人档案薄补：文本解析预览、删除阻断预检、邮箱重复提示（负向裁定并包）', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs');
  const { default: assert } = await import('node:assert/strict');
  const { readFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const rig = await absorbRig({ plugins: ['cases'], domain: 'cases' });
  try {
    const CLIENTS = '/clients';
    const profilesTotal = async () => (await rig.api(CLIENTS + '/profiles?page=1&pageSize=200')).total;

    // ---- 合成预置：甲（邮箱大小写+首尾空白变体原文）、乙（机构含统一社会信用代码）----
    const jia = await rig.api(CLIENTS, { name: '甲某', contact: '  USER@Example.COM ', profile: { entityType: 'person', category: 'litigation' } });
    const yi = await rig.api(CLIENTS, { name: '合成既有机构', contact: '0592-000000', profile: { entityType: 'organization', category: 'institution', creditCode: '91350000M000100Y43' } });
    assert.ok(jia.id && yi.id && jia.id !== yi.id, `预置两档案落库（甲=${jia.id} 乙=${yi.id}）`);
    const baseline = await profilesTotal();

    // ---- 负向（C101 管理员字段不改变权限/无新字段入口）：meta 档案字段无注册/OTP/租户/管理员键 ----
    const meta = await rig.api(CLIENTS + '/meta');
    assert.ok(!meta.fields.some((f) => /\badmin\b|\botp\b|\bregister\b|\btenant\b/i.test(f.key)), `meta 档案字段无注册/OTP/租户/管理员新增键（${meta.fields.map((f) => f.key).join(',')}）`);

    // ---- 预期① 文本解析预览：两候选（自然人 id_number 残缺证号原样、机构 credit_code）+ unparsed 一条；零 INSERT ----
    const parseText = [
      '姓名：自然人张三',
      '电话：13800000002',
      '证件号：110101199001011234',
      '地址：合成市合成区合成路2号',
      '',
      '名称：合成测试有限公司',
      '证件号：91350000M000100Y43',
      '地址：合成市合成区合成路3号',
      '',
      '地址：合成市合成区无主体名块4号',
    ].join('\n');
    const preview = await rig.request(CLIENTS + '/parse-preview', { text: parseText });
    assert.equal(preview.status, 200, `解析预览成功（got ${preview.status} ${JSON.stringify(preview.body).slice(0, 160)}）`);
    const pv = preview.body;
    assert.equal(pv.count, 2, `解析返回两候选（count=${pv.count}）且 unparsed 一条（${(pv.unparsed || []).length}）`);
    assert.equal(pv.unparsed.length, 1, `无主体名标签块整块计入 unparsed 原文（${JSON.stringify(pv.unparsed)}）`);
    const person = pv.candidates.find((c) => c.name === '自然人张三');
    const org = pv.candidates.find((c) => c.name === '合成测试有限公司');
    assert.ok(person && person.idType === 'id_number' && person.idNumber === '110101199001011234' && person.entityType === 'person', `自然人候选 id_number 且残缺证号保持原样不校验补全（${JSON.stringify(person)}）`);
    assert.ok(org && org.idType === 'credit_code' && org.idNumber === '91350000M000100Y43' && org.entityType === 'organization', `机构候选 credit_code + entityType=organization（${JSON.stringify(org)}）`);
    assert.equal(await profilesTotal(), baseline, `解析全程零 INSERT：刷新后档案总数不变（${baseline}）`);
    // 候选为空照常返回空数组（只有无主体名标签块）
    const emptyPreview = await rig.request(CLIENTS + '/parse-preview', { text: '地址：合成市合成区孤立块5号' });
    assert.ok(emptyPreview.status === 200 && Array.isArray(emptyPreview.body.candidates) && emptyPreview.body.candidates.length === 0 && emptyPreview.body.unparsed.length === 1, `候选为空照常返回空数组不算错误（${JSON.stringify(emptyPreview.body).slice(0, 120)}）`);

    // ---- 预期② 确认保存（模拟勾选两候选填入新建表单后逐条保存）：稳定 ID 落库；残缺证号原样；未勾选第三块不产生档案 ----
    const bing = await rig.api(CLIENTS, { name: person.name, contact: person.phone, profile: { entityType: 'person', category: 'litigation', nationality: 'china', idType: '身份证', idNumber: person.idNumber, phone: person.phone, address: person.address } });
    const ding = await rig.api(CLIENTS, { name: org.name, contact: '', profile: { entityType: 'organization', category: 'other', creditCode: org.idNumber, address: org.address } });
    assert.ok(bing.id.startsWith('client_') && ding.id.startsWith('client_'), `候选保存以稳定 ID 落库（丙=${bing.id} 丁=${ding.id}）`);
    const bingRead = await rig.api(CLIENTS + '/profile?id=' + encodeURIComponent(bing.id));
    assert.equal(bingRead.client.profile.idNumber, '110101199001011234', `残缺证号保存后原样回读不校验补全（${bingRead.client.profile.idNumber}）`);
    assert.equal(await profilesTotal(), baseline + 2, `只保存勾选的两候选：总数恰 +2，未勾选候选/unparsed 不产生档案（${await profilesTotal()}）`);

    // ---- 预期③ 变体邮箱创建被拒：409 contact_duplicate_hint + existingId=甲；甲 contact 原文未改写；无部分写入 ----
    const variant = await rig.request(CLIENTS, { name: '丙某变体', contact: 'user@example.com' });
    assert.ok(variant.status === 409 && variant.body.code === 'contact_duplicate_hint' && variant.body.existingId === jia.id, `大小写/空白变体创建被拒 409 contact_duplicate_hint 且 existingId=甲（got ${variant.status} ${JSON.stringify(variant.body).slice(0, 200)}）`);
    const jiaAfter = await rig.api(CLIENTS + '/profile?id=' + encodeURIComponent(jia.id));
    assert.equal(jiaAfter.client.contact, '  USER@Example.COM ', `甲档案 contact 保持原文未改写存储值（${JSON.stringify(jiaAfter.client.contact)}）`);
    const noPartial = await rig.request(CLIENTS + '/profiles?page=1&pageSize=200&q=' + encodeURIComponent('丙某变体'));
    assert.equal(noPartial.body.total, 0, `服务端拒后无部分写入（查无「丙某变体」，total=${noPartial.body.total}）`);

    // ---- 预期④（C101）email-check：变体标明已存在；excludeId 自身不报；带点变体不误并 ----
    const check = await rig.request(CLIENTS + '/email-check', { contact: 'User@Example.com' });
    assert.ok(check.status === 200 && check.body.normalized === 'user@example.com' && check.body.duplicate && check.body.duplicate.id === jia.id, `email-check 变体标明已存在档案（${JSON.stringify(check.body)}）`);
    const checkSelf = await rig.request(CLIENTS + '/email-check', { contact: 'USER@example.com', excludeId: jia.id });
    assert.ok(checkSelf.status === 200 && checkSelf.body.duplicate === null, `excludeId=甲 时自身不报重复（${JSON.stringify(checkSelf.body)}）`);
    const checkDotted = await rig.request(CLIENTS + '/email-check', { contact: 'u.ser@example.com' });
    assert.ok(checkDotted.status === 200 && checkDotted.body.duplicate === null, `带点变体不误并（normalized=${checkDotted.body.normalized} duplicate=null）`);
    const dotted = await rig.api(CLIENTS, { name: '丁某带点', contact: 'u.ser@example.com', profile: { entityType: 'person', category: 'other' } });
    assert.ok(dotted.id, `带点变体 u.ser@example.com 创建成功不去点（${dotted.id}）`);
    const checkDottedAfter = await rig.request(CLIENTS + '/email-check', { contact: 'U.SER@example.com ' });
    assert.ok(checkDottedAfter.body.duplicate && checkDottedAfter.body.duplicate.id === dotted.id, `带点档案建立后同变体可被标明（${JSON.stringify(checkDottedAfter.body.duplicate)}）`);

    // ---- update 分支同规则闸 + K0545 CAS 回归 ----
    const updConflict = await rig.request(CLIENTS + '/update', { id: yi.id, contact: 'User@Example.COM', expectedRevision: yi.revision });
    assert.ok(updConflict.status === 409 && updConflict.body.code === 'contact_duplicate_hint' && updConflict.body.existingId === jia.id, `修改档案命中他档邮箱同样 409（got ${updConflict.status} ${JSON.stringify(updConflict.body).slice(0, 160)}）`);
    const updSelf = await rig.request(CLIENTS + '/update', { id: jia.id, contact: ' USER@example.com ', expectedRevision: jia.revision });
    assert.equal(updSelf.status, 200, `档案自身更新同邮箱（excludeId=自身）放行（got ${updSelf.status}）`);
    const casClash = await rig.request(CLIENTS + '/update', { id: jia.id, contact: ' USER@example.com ', expectedRevision: jia.revision });
    assert.ok(casClash.status === 409 && casClash.body.code === 'revision_conflict', `K0545 回归：过期版本号修改被 409 revision_conflict（got ${casClash.status} ${casClash.body.code}）`);

    // ---- 必补：并发互斥——两窗同时对同一变体邮箱提交仅一窗成功 ----
    const [winA, winB] = await Promise.all([
      rig.request(CLIENTS, { name: '并发窗一', contact: 'Sync@Example.com' }),
      rig.request(CLIENTS, { name: '并发窗二', contact: ' sync@example.com ' }),
    ]);
    assert.deepEqual([winA.status, winB.status].sort(), [200, 409], `并发两窗同变体邮箱恰一窗成功一窗 409（got ${winA.status}/${winB.status}）`);

    // ---- 预期⑤ 删除链：详情三区（K0188）→ 关联时 409 原样 → 解绑后删除成功 → 同名主体不串删 ----
    const caseE1 = await rig.api('/cases', { title: '合成案件E1' });
    const linked = await rig.request(CLIENTS + '/link', { clientId: jia.id, caseId: caseE1.id, role: 'CLIENT' });
    assert.equal(linked.status, 200, `甲关联案件E1（${JSON.stringify(linked.body).slice(0, 120)}）`);
    const detail = await rig.api(CLIENTS + '/profile?id=' + encodeURIComponent(jia.id));
    assert.ok(Array.isArray(detail.links) && detail.links.length === 1 && detail.links[0].partyId && detail.links[0].case.id === caseE1.id
      && Array.isArray(detail.legacyCandidates) && Array.isArray(detail.history), `K0188 回归：360 详情三区可读且 links 带真实关联 ID（links=${detail.links.length} legacy=${detail.legacyCandidates.length} history=${detail.history.length}）`);
    const delBlocked = await rig.request(CLIENTS + '/delete', { id: jia.id });
    assert.ok(delBlocked.status === 409 && delBlocked.body.code === 'conflict' && /案件以主体ID关联/.test(delBlocked.body.message), `服务端仍有关联时 409 原样显示（${delBlocked.status} ${JSON.stringify(delBlocked.body.message)}）`);
    const unbind = await rig.request('/parties/delete', { caseId: caseE1.id, partyId: detail.links[0].partyId });
    assert.equal(unbind.status, 200, `解绑案件关联（${JSON.stringify(unbind.body).slice(0, 120)}）`);
    const delOk = await rig.request(CLIENTS + '/delete', { id: jia.id });
    assert.ok(delOk.status === 200 && delOk.body.deleted === true, `解绑后删除成功（${delOk.status} ${JSON.stringify(delOk.body)}）`);
    const afterDelete = await rig.request(CLIENTS + '/profiles?page=1&pageSize=200&q=' + encodeURIComponent('甲某'));
    assert.equal(afterDelete.body.total, 0, `删除后刷新无甲档案（total=${afterDelete.body.total}）`);
    const twinA = await rig.api(CLIENTS, { name: '同名主体', contact: '', profile: { entityType: 'person', category: 'other' } });
    const twinB = await rig.api(CLIENTS, { name: '同名主体', contact: '', profile: { entityType: 'person', category: 'other' } });
    await rig.request(CLIENTS + '/delete', { id: twinA.id });
    const twinBRead = await rig.request(CLIENTS + '/profile?id=' + encodeURIComponent(twinB.id));
    assert.ok(twinBRead.status === 200 && twinBRead.body.client.id === twinB.id && twinB.id !== twinA.id, `K0351 回归：同名两主体独立稳定 ID，删除其一不串删（A=${twinA.id} B=${twinBRead.body.client.id}）`);

    // ---- 必补：超过 20000 字符解析请求 400；abort 后无副作用 ----
    const tooLong = await rig.request(CLIENTS + '/parse-preview', { text: '姓名：超长\n' + 'x'.repeat(20010) });
    assert.ok(tooLong.status === 400 && tooLong.body.code === 'validation_error' && tooLong.body.message.includes('20000'), `超 20000 字符解析请求 400 具名拒绝（${tooLong.status} ${JSON.stringify(tooLong.body.message)}）`);
    const beforeAbort = await profilesTotal();
    const aborter = new AbortController();
    aborter.abort();
    await assert.rejects(
      () => fetch(rig.base + '/v1/dsh/plugin-api/api/juscite-cases/clients/parse-preview', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: '姓名：中断测试' }), signal: aborter.signal }),
      (error) => error && /abort/i.test(String(error.name || error.message)),
      '取消的解析请求按 AbortError 拒绝',
    );
    assert.equal(await profilesTotal(), beforeAbort, `解析请求 abort 后无副作用（总数仍 ${beforeAbort}）`);

    // ---- 负向（C101）：全程零注册/OTP/租户/角色路由入口；离线（隔离环境无外部服务）解析与档案编辑不受阻 ----
    for (const path of ['/api/juscite-cases/clients/register', '/api/juscite-cases/clients/otp', '/api/juscite-cases/clients/tenant', '/api/juscite-cases/clients/roles', '/api/juscite-cases/clients/parse-preview/confirm']) {
      assert.equal(rig.host.connectionFetchResolve(path), undefined, `不存在的注册/OTP/租户/角色入口：${path} 无路由`);
    }
    const contactsSource = readFileSync(join(rig.repo, 'plugins/dsh-engine/cases/contacts.js'), 'utf8');
    assert.ok(!/\bregister\b|\botp\b|\btenant\b/i.test(contactsSource.replace(/fetch\.register/g, '')), `contacts.js 无注册/OTP/租户代码入口（C101 裁定不做）`);
    // 离线：本探针隔离环境（无任何外部模型/网络依赖）内解析预览、档案创建、修改、删除已全部成功=离线可用的事实断言。
    const offlineCheck = await rig.request(CLIENTS + '/parse-preview', { text: '名称：离线测试中心（合成）' });
    assert.ok(offlineCheck.status === 200 && offlineCheck.body.candidates[0].entityType === 'organization', `隔离（离线）环境解析与档案编辑不受阻（${JSON.stringify(offlineCheck.body.candidates[0])}）`);

    // ---- K0050/K0356 轻量路由回归（完整呈现由现有套件/整组回归覆盖）----
    assert.ok(rig.host.connectionFetchResolve('/api/juscite-cases/conflicts') && rig.host.connectionFetchResolve('/api/juscite-cases/conflicts/records'), `K0050 回归：利冲检索/记录路由在（现判定核呈现面）`);
    assert.ok(rig.host.connectionFetchResolve('/api/juscite-cases/cases'), 'K0356 回归：案件工作台路由在（7 页面 sidebar 主体）');

    // ---- 必补：重启恢复——新建档案重启后回读 ID 与关联不变（K0351）----
    const bingBefore = await rig.api(CLIENTS + '/profile?id=' + encodeURIComponent(bing.id));
    await rig.reopen();
    const bingAfter = await rig.api(CLIENTS + '/profile?id=' + encodeURIComponent(bing.id));
    assert.deepEqual(
      { id: bingAfter.client.id, name: bingAfter.client.name, profile: bingAfter.client.profile, revision: bingAfter.client.revision, links: bingAfter.links.map((l) => l.partyId) },
      { id: bingBefore.client.id, name: bingBefore.client.name, profile: bingBefore.client.profile, revision: bingBefore.client.revision, links: bingBefore.links.map((l) => l.partyId) },
      `重启恢复：档案 ID/资料/版本/关联与离开前一致（${bingAfter.client.id}）`);
  } finally {
    await rig.close();
  }
});

section('P13-W16', '引导与外观：开始使用卡三态、真实就绪检测、头像、旧画像导入、暗色跟随', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs');
  const { default: assert } = await import('node:assert/strict');
  const { readFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  // 合成材料：400KiB/600KiB PNG data URL、伪 MIME 文本；settings book 与 client-bundles
  // 为合成 face（rig extra 钩子），不用真实模型。空合成数据根＝rig 临时目录（无 profile.json）。
  const png400 = 'data:image/png;base64,' + Buffer.alloc(409600, 7).toString('base64');
  const png600 = 'data:image/png;base64,' + Buffer.alloc(614400, 9).toString('base64');
  const fakeMime = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7-not-really';
  const emptyFields = { name: '', role: '执业律师', firm: '', license: '', phone: '', city: '', email: '', wechat: '' };
  let settingsFace = 'absent', bundlesFace = 'absent';
  const rig = await absorbRig({ plugins: ['workspace'], extra: async (req, res, url) => {
    if (url.pathname === '/v1/juscite.settings.book/provider' && settingsFace !== 'absent') {
      if (settingsFace === 'error') { res.writeHead(500, { 'content-type': 'application/json' }); res.end(JSON.stringify({ message: 'synthetic settings face failure' })); return true }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ primary: settingsFace === 'empty' ? null : { providerId: 'synthetic-provider' }, counts: { added: settingsFace === 'empty' ? 0 : 1 } }));
      return true;
    }
    if (url.pathname === '/v1/dsh/client-bundles' && bundlesFace === 'docs') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ bundles: [{ plugin: '@juscite/dsh-docs', platform: null, code: 'ctx.slots.register({ name: "sidebar.pages", key: "docs-writing", id: "docs-writing" })', error: null }], phase: 'final' }));
      return true;
    }
    return false;
  } });
  try {
    const capabilities = async () => (await rig.request('/capabilities', undefined, 'workspace')).body;
    // ---- 预期：引导卡三态与真实能力一致（同一探针对账 capabilities）----
    settingsFace = 'absent'; bundlesFace = 'absent';
    let caps = await capabilities();
    assert.equal(caps.model, 'unknown', 'settings book 状态探测不可达 → model 如实 unknown');
    assert.equal(caps.ocr, true, '随包 tesseract/python 在位 → ocr=true');
    assert.equal(caps.editor, false, 'docs 客户端未挂载 → editor=false');
    settingsFace = 'primary'; caps = await capabilities();
    assert.equal(caps.model, true, 'settings book primary 在位 → model=true');
    bundlesFace = 'docs'; caps = await capabilities();
    assert.equal(caps.editor, true, 'client-bundles 挂载 docs 且登记 docs-writing → editor=true');
    settingsFace = 'empty'; caps = await capabilities();
    assert.equal(caps.model, false, 'primary 为空 → model=false（未接入，模型步显示失败原因）');
    settingsFace = 'error'; caps = await capabilities();
    assert.equal(caps.model, 'unknown', 'settings 探测失败 → unknown（模型步显示不可读取）');
    // ---- 预期：无模型不阻本地文档/资料读写 ----
    const savedEmpty = await rig.request('/profile', { ...emptyFields }, 'workspace');
    assert.equal(savedEmpty.status, 200, 'model unknown 下本地资料保存照常（无模型不阻工作）');
    // ---- checklist 真模块对账：默认3步、幂等保 doneAt、未登记 404（客户端据此隐藏行）----
    const { Router } = await import('../runtime/dist/server/router.js');
    const { mountOnboardingChecklistModule } = await import('../runtime/dist/modules/onboarding-checklist.js');
    const checklistRouter = new Router();
    const checklist = mountOnboardingChecklistModule(checklistRouter, { dbPath: join(rig.root, 'modules', 'juscite.onboarding.checklist.db') });
    const callStep = async (method, path) => {
      const resolved = checklistRouter.resolve(method, path);
      if (!resolved || resolved === 'method_mismatch') return { noRoute: true };
      try { return await resolved.handler({}, { params: resolved.params ?? {}, query: new URLSearchParams() }, undefined, undefined) }
      catch (error) { return { thrown: true, code: error.code, status: error.status, message: error.message } }
    };
    const s0 = await callStep('GET', '/v1/juscite.onboarding.checklist/state');
    assert.deepEqual(s0.steps.map(step => step.stepId), ['workspace', 'first-case', 'law-library'], '清单默认3步与引导卡行用同一探针取数对账');
    assert.equal(s0.completed, false, '初始清单未完成（completed=false）');
    const c1 = await callStep('POST', '/v1/juscite.onboarding.checklist/steps/workspace/complete');
    assert.equal(c1.done, true, '完成一步真实动作 → done');
    const c2 = await callStep('POST', '/v1/juscite.onboarding.checklist/steps/workspace/complete');
    assert.equal(c2.doneAt, c1.doneAt, '重复完成保原 doneAt（幂等不刷新时间）');
    const ghost = await callStep('POST', '/v1/juscite.onboarding.checklist/steps/model/complete');
    assert.equal(ghost.status, 404, '未登记步骤 complete → 404');
    assert.equal(ghost.code, 'not_found', '未登记步骤 404 not_found（引导卡收到 404 提示并隐藏该步）');
    // ---- 头像：400KiB 存成功；600KiB 与伪 MIME 拒且旧头像保留 ----
    const getAvatar = async () => (await rig.request('/profile', undefined, 'workspace')).body.avatar;
    const putProfile = async avatar => rig.request('/profile', { ...emptyFields, ...(avatar === undefined ? {} : { avatar }) }, 'workspace');
    const ok400 = await putProfile(png400);
    assert.equal(ok400.status, 200, '400KiB PNG data URL 存成功');
    assert.equal(await getAvatar(), png400, '保存后头像回读一致');
    const big = await putProfile(png600);
    assert.equal(big.status, 400, '600KiB 超限拒绝');
    assert.match(String(big.body.message), /512KiB/, '超限错误文案具名（512KiB 内 PNG/JPEG/WebP）');
    assert.equal(await getAvatar(), png400, '超限拒绝后旧头像保留');
    const fake = await putProfile(fakeMime);
    assert.equal(fake.status, 400, '伪 MIME 拒绝');
    assert.equal(await getAvatar(), png400, '伪 MIME 拒绝后旧头像保留');
    // ---- 导入旧画像：预览不落盘 → 只补空字段 → 确认 → 幂等 → 头像不动 ----
    const legacy = { name: '', firm: '合成旧律所', phone: '未知', city: '合成市', license: 'OLD-123', wechat: 'old-wx', role: '实习律师', nickname: '老王', custom_flag: 1 };
    const preview = await rig.request('/profile/import', { legacy, preview: true }, 'workspace');
    assert.equal(preview.status, 200, '服务端预览成功（纯预览不落盘）');
    assert.deepEqual(preview.body.skipped, ['role'], '已填字段（role 默认值）如实计入 skipped');
    assert.deepEqual(preview.body.unrecognized, ['nickname', 'custom_flag'], 'PROFILE_FIELDS 外键如实计入 unrecognized');
    assert.equal(preview.body.merged.firm, '合成旧律所', '空白字段由旧画像补入');
    assert.equal(preview.body.merged.name, '', '空值不并入（merged.name 保持空白）');
    assert.equal(preview.body.merged.phone, '', '占位值（未知）过滤不并入');
    const beforeImport = (await rig.request('/profile', undefined, 'workspace')).body;
    assert.deepEqual(beforeImport.profile, emptyFields, '预览后现资料未变（取消不动现资料同一事实）');
    const imported = await rig.request('/profile/import', { legacy }, 'workspace');
    assert.equal(imported.status, 200, '确认导入成功');
    const afterImport = (await rig.request('/profile', undefined, 'workspace')).body;
    assert.equal(afterImport.profile.firm, '合成旧律所', '导入后空白字段已补');
    assert.equal(afterImport.avatar, png400, '导入不改写已有头像');
    assert.deepEqual(afterImport.profile, { ...emptyFields, firm: '合成旧律所', license: 'OLD-123', city: '合成市', wechat: 'old-wx' }, '只补空字段：已填字段全部保留');
    const again = await rig.request('/profile/import', { legacy }, 'workspace');
    assert.equal(again.status, 200, '重跑导入成功');
    assert.deepEqual(again.body.imported.skipped, ['firm', 'city', 'license', 'wechat', 'role'], '重跑幂等：原补入字段全部转为 skipped');
    assert.deepEqual((await rig.request('/profile', undefined, 'workspace')).body.profile, afterImport.profile, '重跑导入后资料与首跑一致');
    // ---- 删除头像与重启：avatar 删除落盘、profile.json 无残留、重启不回魂 ----
    const removed = await rig.request('/profile', { ...afterImport.profile, avatar: null }, 'workspace');
    assert.equal(removed.status, 200, '删除头像（avatar=null）保存成功');
    assert.equal(await getAvatar(), null, '删除后读回 avatar=null');
    const profileFile = JSON.parse(readFileSync(join(process.env.JUSCITE_DATA_DIR, 'modules', 'juscite.profile.json'), 'utf8'));
    assert.ok(!('avatar' in profileFile), 'profile.json 无 avatar 残留');
    await rig.reopen();
    const afterRestart = await rig.request('/profile', undefined, 'workspace');
    assert.equal(afterRestart.status, 200, '重启后资料读取正常');
    assert.equal(afterRestart.body.avatar, null, '删除头像重启后仍无头像（saved.avatar 空 → 客户端显示首字样式）');
    assert.equal(afterRestart.body.profile.firm, '合成旧律所', '重启后其余资料保持');
    // ---- K0513 主题：新增控件只用 var(--ds-*)，无颜色常量、无第二主题开关 ----
    const source = readFileSync(join(rig.repo, 'plugins/dsh-engine/workspace/client/workspace-client.js'), 'utf8');
    const built = readFileSync(join(rig.repo, 'plugins/dsh-engine/workspace/client/index.js'), 'utf8');
    for (const [marker, window] of [['data-onboarding-guide', 2000], ['data-legacy-profile-import', 2400], ['data-profile-avatar', 700]]) {
      const at = source.indexOf(marker);
      assert.ok(at >= 0, '新增控件在源中：' + marker);
      assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(source.slice(at, at + window)), marker + ' 段不新增颜色常量（只 var(--ds-*) 现主题变量）');
    }
    assert.ok(!source.includes('ThemeToggle') && !built.includes('ThemeToggle'), '未移植/未新增第二主题开关');
    assert.ok(source.includes("localStorage.getItem(guideDismissKey)==='dismissed'") && source.includes("localStorage.setItem(guideDismissKey,'dismissed')"), '跳过引导持久化：重启不强制弹出、可再展开（存储读写俱在）');
  } finally { await rig.close(); }
});
