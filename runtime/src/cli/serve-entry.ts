/**
 * CLI entry - spawned by the Electron shell with ELECTRON_RUN_AS_NODE=1.
 * Contract: docs/spec-shim-runtime.md §1 (args/env/readiness/health).
 */
import { parseArgs } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore } from '../store/db.js';
import { EventBus } from '../server/events.js';
import { StubDelegate } from '../delegate/types.js';
import { TurnManager } from '../delegate/turn-manager.js';
import { OpenCodeDelegate } from '../delegate/opencode-delegate.js';
import { OpencodeSidecar } from '../delegate/opencode-runtime.js';
import { OpencodeClient } from '../delegate/opencode-client.js';
import { createHttpServer, type ServerConfig } from '../server/http-server.js';
import { createProcessKeychainBridge } from '../server/keychain-bridge.js';
import { GuiToolContext, GUI_TOOL_NAMES, registerExternalContextToolNames } from '../server/gui-tools.js';
import { McpFaceMonitor } from '../server/mcp-face.js';
import { LEGAL_TOOL_NAMES, registerExternalToolNames, registerExternalToolPolicies } from '../server/tool-allowlist.js';
import { ApprovalGate } from '../server/approval-gate.js';
import { UserInputGate } from '../server/user-input-gate.js';
import { OfficeFallbackRegistry } from '../server/office-fallback.js';
import type { KernelSessionOps } from '../server/thread-ops.js';
import { loadMcpConfig } from '../mcp/config.js';
import { McpToolProvider, scheduleMcpInitialization } from '../mcp/provider.js';
import { ToolCatalogMonitor } from '../server/tool-catalog.js';
import { LEGAL_RESEARCH_WORKFLOW_GUIDANCE, primaryLegalSourceInstruction } from '../mcp/research-workflow.js';
import { clampProviderModel, providerIdentityForBaseUrl, resolveModelCatalog, type ModelCatalog } from '../server/model-face.js';
import { pluginSkillResolver, skillsCatalogRecords } from '../server/skills-bridge.js';
import { FileMemoryStore } from '../memory/memory-store.js';
import { createFileMemoryTurnResolver } from '../memory/memory-injector.js';
import { DEFAULT_ATTACHMENT_STORE_CONFIG, FileAttachmentStore } from '../attachments/attachment-store.js';
import { createAttachmentTurnResolver } from '../attachments/attachment-turn.js';
import { DelegationRuntime, delegationConfigFromEnv } from '../delegation/delegation-runtime.js';
import { CodexDelegate } from '../delegate/codex-delegate.js';
import { DshPluginHost, defaultPluginsManifestPath } from '../host/dsh/host.js';
import { delimiter } from 'node:path';
import { LCCC_MARKER } from '../modules/law-library.js';

/** Load runtime/.env without overriding existing env (credentials stay local). */
function loadLocalEnv(): void {
  // dist/cli -> runtime root is two levels up
  const envPath = join(import.meta.dirname ?? '.', '..', '..', '.env');
  if (!existsSync(envPath)) return;
  const lines = readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m && process.env[m[1]!] === undefined) process.env[m[1]!] = m[2];
  }
}

const DEFAULT_PORT = 8899;

// 技能域搬迁（2026-11-25）：资源根解析出线——原 tools/skill-catalog.ts
// resourceSkillRoots() 随过渡件退役，本函数（serve-entry 装配期唯一消费点）
// 原地随迁（语义逐函数移植）：打包态=<exe>/resources/skills、开发态=向上走查
// 仓根 packaging/out/app-dir/resources/skills（只读；构建产物树零改动）。
// runtime 是资源根权威装配方：JUSCITE_SKILL_ROOTS 注入缝（文书域搬迁先例）
// 是插件侧唯一可靠 Skill 定位面（skills 包 catalog.js 同名 env 同义=单一真源）。
function packagedResourceSkillRoot(): string | undefined {
  const candidate = join(dirname(process.execPath), 'resources', 'skills');
  return existsSync(candidate) ? candidate : undefined;
}

function devResourceSkillRoot(): string | undefined {
  let dir = import.meta.dirname ?? process.cwd();
  for (let i = 0; i < 8; i++) {
    const candidate = join(dir, 'packaging', 'out', 'app-dir', 'resources', 'skills');
    if (existsSync(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return undefined;
}

function resourceSkillRoots(): string[] {
  return [packagedResourceSkillRoot(), devResourceSkillRoot()].filter((root): root is string => Boolean(root));
}

function parseCli() {
  const { values } = parseArgs({
    options: {
      host: { type: 'string', default: process.env.JUSCITE_HOST ?? '127.0.0.1' },
      port: { type: 'string', default: String(process.env.JUSCITE_PORT ?? DEFAULT_PORT) },
      'data-dir': { type: 'string', default: process.env.JUSCITE_DATA_DIR ?? join(homedir(), '.juscite', 'juscite') },
      'auth-mode': { type: 'string', default: process.env.JUSCITE_AUTH_MODE ?? 'api_key' },
      'codex-binary': { type: 'string', default: process.env.JUSCITE_CODEX_BINARY },
      'base-url': { type: 'string', default: process.env.JUSCITE_BASE_URL },
      'endpoint-format': { type: 'string', default: process.env.JUSCITE_ENDPOINT_FORMAT ?? 'chat_completions' },
      model: { type: 'string', default: process.env.JUSCITE_MODEL },
      'approval-policy': { type: 'string', default: process.env.JUSCITE_APPROVAL_POLICY ?? 'auto' },
      'sandbox-mode': { type: 'string', default: process.env.JUSCITE_SANDBOX_MODE ?? 'danger-full-access' },
      'token-economy-mode': { type: 'string', default: process.env.JUSCITE_TOKEN_ECONOMY_MODE ?? 'false' },
      insecure: { type: 'boolean', default: false },
    },
    strict: false,
  });
  return values;
}

function main(): void {
  loadLocalEnv();
  const cli = parseCli();
  const port = Number(cli.port ?? DEFAULT_PORT);
  const host = String(cli.host ?? '127.0.0.1');
  const dataDir = String(cli['data-dir'] ?? join(homedir(), '.juscite', 'juscite'));
  // B10 安全审计（Bearer 弱默认加固）：无鉴权不再由“token 为空”隐式触发——
  // 只有显式 --insecure 才进入无鉴权模式（壳在未配置 token 时本就自己追加
  // --insecure，行为不变）。token 缺省时生成一次性的进程内随机 token 并强制
  // Bearer（token 不落日志/stdout；需要脚本固定 token 就设 JUSCITE_RUNTIME_TOKEN）。
  // HOST 头白名单（DNS rebinding 防护）在 http-server.handle 顶落地。
  const configuredToken = process.env.JUSCITE_RUNTIME_TOKEN ?? '';
  const insecure = cli.insecure === true;
  const token = insecure ? '' : (configuredToken || randomUUID().replace(/-/g, '') + randomUUID().replace(/-/g, ''));
  if (!insecure && !configuredToken) {
    process.stderr.write(
      '[juscite runtime] JUSCITE_RUNTIME_TOKEN not set - an ephemeral per-boot Bearer token is enforced (pass --insecure explicitly to disable auth)\n',
    );
  }
  // K3 Codex 账号模式 (ROADMAP B7): 'api_key' (default, provider key channel)
  // | 'chatgpt' (codex app-server hosted ChatGPT login). Invalid values are a
  // config bug - named boot failure, never a silent fallback.
  const authMode = String(cli['auth-mode'] ?? 'api_key');
  if (authMode !== 'api_key' && authMode !== 'chatgpt') {
    process.stderr.write(`[juscite runtime] unknown --auth-mode: ${authMode} (expected api_key|chatgpt)\n`);
    process.exit(1);
  }

  mkdirSync(dataDir, { recursive: true });

  const config: ServerConfig = {
    host,
    port,
    dataDir,
    authMode,
    model: cli.model ? String(cli.model) : undefined,
    approvalPolicy: String(cli['approval-policy']),
    sandboxMode: String(cli['sandbox-mode']),
    tokenEconomyMode: String(cli['token-economy-mode']) === 'true',
    insecure,
    token,
    startedAt: new Date(),
  };

  // C3 (ROADMAP 线C): M08 法规库的 lccc 镜像根——契约 §1.3「env 只在
  // serve-entry 聚合为 config 初值」的落地：JUSCITE_LAW_MIRROR_ROOT →
  // config.lawMirrorRoot → 模块 Config 初值。缺省 = 面 unavailable（fail-closed，
  // 模块照常启动）。
  const lawMirrorRoot = process.env.JUSCITE_LAW_MIRROR_ROOT;
  if (lawMirrorRoot && lawMirrorRoot.trim()) config.lawMirrorRoot = lawMirrorRoot.trim();
  // 批5-03（issue #10 Part B）：随包核心立法子集缺省位——env 覆盖权保留（上方
  // JUSCITE_LAW_MIRROR_ROOT 在场即不探测）。锚定 SHA256SUMS 存在性即可指向
  // （完整性核验=law-library 既有 snapshot() 锚点语义，装配层不重复核对）；
  // 随包基线=lccc 公库 dataset-latest（11-11 资产，业主钦定唯一可复现发布件）。
  // 平推口径不 repack：dev 形态=packaging/laws-subset/law-data-subset；
  // 打包轮 repack 挂 extraResources 时落 resources/law-data-subset（同锚探测）。
  if (!config.lawMirrorRoot) {
    // #95：装完自动切镜像的持久面——install 链指纹过闸才写 .lccc-install.json
    // （含 source_sha256sums_sha256 锚）；重启后标记在场且 SHA256SUMS 自哈希仍
    // 对锚 → 优先锚定 law-mirror（安装面 outrank 随包子集）；不对锚/读败=镜像
    // 漂移（失败保旧：落到随包子集既有探测）。
    const lawMirrorDir = join(dataDir, 'modules', 'law-mirror');
    const sumsPath = join(lawMirrorDir, 'SHA256SUMS');
    if (existsSync(join(lawMirrorDir, LCCC_MARKER)) && existsSync(sumsPath)) {
      try {
        const marker = JSON.parse(readFileSync(join(lawMirrorDir, LCCC_MARKER), 'utf8')) as { source_sha256sums_sha256?: string };
        const sumsSha = createHash('sha256').update(readFileSync(sumsPath)).digest('hex');
        if (typeof marker.source_sha256sums_sha256 === 'string' && sumsSha === marker.source_sha256sums_sha256) {
          config.lawMirrorRoot = lawMirrorDir;
        }
      } catch {
        // 标记/求和读败 = 不锚定安装面（保旧镜像：落到随包子集既有探测）
      }
    }
  }
  if (!config.lawMirrorRoot) {
    const here = dirname(fileURLToPath(import.meta.url));
    const candidates = [
      join(here, '..', '..', '..', 'packaging', 'laws-subset', 'law-data-subset'),
      join(here, '..', '..', 'law-data-subset'),
    ];
    for (const candidate of candidates) {
      if (existsSync(join(candidate, 'SHA256SUMS'))) {
        config.lawMirrorRoot = candidate;
        break;
      }
    }
  }
  // 批6：M08 远端法规更新链出口（#97/#98）——同款聚合；缺省 = update 三面
  // 503 fail-closed（lccc 唯一镜像不依赖远端链，任务书桩测形态）。
  const lawOpsBase = process.env.JUSCITE_LAW_OPS_BASE;
  if (lawOpsBase && lawOpsBase.trim()) config.lawOpsBase = lawOpsBase.trim();
  // 批5-03（issue #10 Part B）：lccc 公库 dataset-latest Release 基址——
  // update/check+install 走公库发布件路径（四层哈希链核对）；与 opsBase
  // （原版 legal-data 服务形态）互不影响。
  const lawLcccReleaseBase = process.env.JUSCITE_LCCC_RELEASE_BASE;
  if (lawLcccReleaseBase && lawLcccReleaseBase.trim()) config.lawLcccReleaseBase = lawLcccReleaseBase.trim();

  // C3 续批：M06/M07 anonymizer 仓根 + M14 juris-calculus 仓根 + Python 启动器
  // ——同款「env 只在 serve-entry 聚合为 config 初值」。缺省 = 面不可用
  // （fail-closed，模块照常启动）。
  const anonymizerRoot = process.env.JUSCITE_ANONYMIZER_ROOT;
  if (anonymizerRoot && anonymizerRoot.trim()) config.anonymizerRoot = anonymizerRoot.trim();
  const jcRoot = process.env.JUSCITE_JC_ROOT;
  if (jcRoot && jcRoot.trim()) config.jcRoot = jcRoot.trim();
  const pythonLauncher = process.env.JUSCITE_PYTHON_LAUNCHER;
  if (pythonLauncher && pythonLauncher.trim()) config.pythonLauncher = pythonLauncher.trim();

  // Single-writer assumption (FIX-04 / BH-04): the shell is expected to spawn
  // exactly one runtime per dataDir, so openStore deliberately takes NO
  // single-instance lock here. The abnormal dual-active topology (watchdog
  // kill race / port fallback leaving the old runtime alive) is tolerated by
  // EventBus's seq UNIQUE-conflict self-heal (server/events.ts persist) -
  // the stale writer re-reads the watermark and recovers, instead of both
  // processes fighting over who may boot. Do not add a boot-time lock without
  // re-reading BH-04: refusing to start would break the fallback-port path
  // the shell relies on.
  const store = openStore(dataDir);
  const bus = new EventBus(store);

  // A6 审批: the gate owns pending approvals (delegate parks kernel permission
  // asks here; POST /v1/approvals/{id} resolves them). TTL keeps a parked turn
  // converging even when nobody clicks the card (default 120s < the 150s
  // silence guardrail, so the expiry's 'reject' reply restarts the kernel
  // event flow before the guardrail would kill the turn).
  const gateTimeoutMs = Number(process.env.JUSCITE_APPROVAL_TIMEOUT_MS) || 120_000;
  const gate = new ApprovalGate(store, bus, { timeoutMs: gateTimeoutMs });
  // A7 用户输入追问: the gate owns pending inputs (the MCP executor parks
  // asks here; POST /v1/user-inputs/{id} resolves them). No idle TTL (original
  // semantics - the form waits for the human); the turn hard cap bounds the
  // park and the delegate converges still-pending inputs to cancelled on turn
  // end. Also wired into TurnManager: a parked turn is waiting for a human,
  // not silent (silence-guardrail skip).
  const userInputGate = new UserInputGate();
  // asking policies park MCP tool calls for human adjudication - the kernel-side
  // MCP timeout must cover that park (approvalPark; B2-2/A6 note: this gates the
  // park timeout ONLY, never any kernel tool switch)
  const askingPolicy = (['on-request', 'suggest', 'untrusted'] as const).includes(config.approvalPolicy as 'on-request');

  // delegate selection: opencode (default) | stub (explicit fallback).
  // Provider credentials resolve across channels (owner-approved 2026-11-14,
  // decision 4 "shell env > .env" implemented end to end):
  //   key/baseUrl/model: JUSCITE_API_KEY/JUSCITE_BASE_URL/JUSCITE_MODEL
  //     (the channel the shell passes: settings-page value or bare env)
  //   > DEEPSEEK_API_KEY (bare-env gate name the shell's
  //     hasConfiguredModelAuth accepts; shell overrides inherited
  //     JUSCITE_API_KEY with "" when settings are empty, so this must rank)
  //   > OPENCODE_PROVIDER_API_KEY/OPENCODE_PROVIDER_BASE_URL/OPENCODE_MODEL
  //     (diagnostic/probe channel)
  //   > runtime/.env via loadLocalEnv (dev state, already merged into
  //     process.env above without overriding real env)
  // baseURL/model fall back to the zhipu Coding Plan defaults (SPEC §10).
  const pick = (...vals: Array<string | undefined>): string | undefined =>
    vals.find((v) => v !== undefined && v.trim() !== '');
  // The shell's renderer pushes legacy product defaults on every launch
  // (JUSCITE_BASE_URL='https://api.deepseek.com', JUSCITE_MODEL='deepseek-flash')
  // even when the user configured nothing. Exact-match sentinels - never
  // prefix/normalize matching (owner ruling 2026-11-14: the shell constants
  // are fixed; fuzzy matching would invite false positives).
  const isLegacyShellDefault = (v: string | undefined): boolean =>
    v === 'https://api.deepseek.com' || v === 'deepseek-flash';
  const providerApiKey = pick(
    process.env.JUSCITE_API_KEY,
    process.env.DEEPSEEK_API_KEY,
    process.env.OPENCODE_PROVIDER_API_KEY,
  );
  const providerBaseUrl = pick(
    isLegacyShellDefault(process.env.JUSCITE_BASE_URL) ? undefined : process.env.JUSCITE_BASE_URL,
    process.env.OPENCODE_PROVIDER_BASE_URL,
    'https://open.bigmodel.cn/api/coding/paas/v4',
  );
  const providerModelRaw = pick(
    isLegacyShellDefault(process.env.JUSCITE_MODEL) ? undefined : process.env.JUSCITE_MODEL,
    process.env.OPENCODE_MODEL,
    'glm-5.3-flash',
  );
  // A1 (2026-11-17, ISSUES-04/05/06 root): the shell forwards its settings
  // 默认模型 slot verbatim, and residue values ("gpt-5-6-sol") reached the
  // kernel config as the default model - every default-model turn died on
  // zhipu 400 1211 模型不存在. The provider identity is decided by the base
  // URL actually being called: a known provider clamps a non-current model
  // to its verified default (named note, never silent). Unknown providers
  // keep today's trust behavior.
  // ISSUES-05 接线批 (2026-11-19): the clamp is a PROVIDER-channel guard -
  // auth-mode 'chatgpt' routes turns over the codex app-server executor
  // (no zhipu call happens), so the zhipu identity table must not fire and
  // the A1 note would be misleading there. providerModel stays the mirror
  // truth (the A2 warmup requires a truthy served model id); the codex
  // channel resolves its own model per turn (selectCodexModel, gold
  // standard: a stale provider slug rides omission, never the wire).
  const providerIdentity = authMode === 'chatgpt' ? undefined : providerIdentityForBaseUrl(providerBaseUrl!);
  const { model: providerModel, clamped: providerModelClamped } = clampProviderModel(providerModelRaw!, providerIdentity);
  if (providerModelClamped) {
    process.stderr.write(
      `[juscite runtime] JUSCITE_MODEL '${providerModelRaw}' is not in ${providerIdentity?.name ?? 'the provider'}'s current model set - clamped to '${providerModel}' (settings residue guard, A1)\n`,
    );
  }
  // A2 (2026-11-18): the mirror must always carry a TRUTHY model id - the
  // shell's runtime-ensure warmup throws config_mismatch 'did not report a
  // model id' when it is empty (settings without a 默认模型 slot). The
  // clamped truth (providerModel) is the same value the delegate/kernel config
  // uses, so mirror and wire can never disagree.
  config.model = cli.model ? String(cli.model) : providerModel;
  const providerReady = Boolean(providerBaseUrl) && Boolean(providerApiKey);
  // ISSUES-05 接线批 (2026-11-19): auth-mode 'chatgpt' selects the codex
  // app-server executor for turns (the original createModelClient dispatch,
  // runtime-factory.js:605-612 parity) - provider credentials are NOT
  // required there (the whole point is the ChatGPT subscription channel).
  // JUSCITE_DELEGATE=stub keeps its explicit-fallback meaning in every mode.
  const delegateKind =
    process.env.JUSCITE_DELEGATE === 'stub'
      ? 'stub'
      : authMode === 'chatgpt'
        ? 'codex'
        : !providerReady
          ? 'stub'
          : 'opencode';
  // A3+K1 (ROADMAP B7): the served-model catalog - primary from the existing
  // env chain, pro/flash targets overridable (JUSCITE_MODEL_PRO/FLASH,
  // defaults grounded in the upstream coding-plan /models list, live-fetched
  // 2026-11-16). writeConfig declares EVERY entry (opencode.json models
  // 多条目) so the kernel can actually run each /model target.
  const modelCatalog = resolveModelCatalog(providerModel!);
  // ISSUES-05: the chatgpt thread-row/selection face - codex resolves the
  // actual model per turn (account default unless an exact codex slug was
  // selected; selectCodexModel in codex-delegate), so the row face honestly
  // reads "auto" (account-default routing) instead of borrowing zhipu
  // catalog ids the codex channel would never run.
  const chatgptModelCatalog: ModelCatalog = { primary: 'auto', pro: 'auto', flash: 'auto', entries: ['auto'] };
  // A4: GUI tool context registry - the delegate records goal/todo/create_plan
  // tool part sightings; the MCP server resolves the owning thread through
  // GET /v1/runtime/gui-tool-context (server/gui-tools.ts)
  const guiTools = new GuiToolContext();

  // C1 记忆 (ROADMAP B5): the FileMemoryStore lives in this process (one JSON
  // file per record under <dataDir>/memory) and must exist BEFORE delegate
  // construction - the injection resolver rides the delegate opts. Declared
  // here (ahead of the delegate selection) for that wiring order.
  const memoryEnabled = !['off', '0', 'false'].includes(String(process.env.JUSCITE_MEMORY ?? '').trim().toLowerCase());
  const memoryStore = memoryEnabled
    ? new FileMemoryStore({
        rootDir: join(dataDir, 'memory'),
        // original MemoryCapabilityConfig defaults (contracts/capabilities.js)
        config: { enabled: true, maxInjectedRecords: 8 },
      })
    : undefined;
  let delegate;
  // ISSUES-05: the codex delegate's live model face (undefined elsewhere)
  let codexDelegate: CodexDelegate | undefined;
  let kernel: KernelSessionOps | undefined;
  let mcpFace: McpFaceMonitor | undefined;
  let mcpProvider: McpToolProvider | undefined;
  // A3+K1: kept for the /v1/runtime/models live provider face (undefined on
  // the stub delegate - no kernel to read)
  let client: OpencodeClient | undefined;
  let sidecarRef: OpencodeSidecar | undefined;
  // A8 子代理委派 (ROADMAP B7): constructed below (after TurnManager) and
  // resolved through these lazy refs - the delegate's chip index and the
  // TurnManager's watchdog exemption both need it, and it needs both of them.
  let delegation: DelegationRuntime | undefined;
  const delegationConfig = delegationConfigFromEnv();
  // 技能域搬迁（2026-11-25）：DSH 插件宿主惰性引用——委托 opts.skills 解析器与
  // 工具目录指纹 skills 段经 skills-bridge 走插件承接面（/resolve-turn、/list）；
  // 宿主在下方装配（挂载先于首轮注入的时序语义不变；挂载前=具名 skill_face_
  // unmounted→委托 fail-open 注入跳过，原姿态）。
  const dshHostRef: { current?: DshPluginHost } = {};
  // skills-bridge 结构面投影（宿主柜台记录窄投影；挂载前=undefined=缝不可用）。
  const skillsFace = () =>
    dshHostRef.current ? { connectionResolve: (pathname: string) => dshHostRef.current!.connectionFetchResolve(pathname) } : undefined;
  // B7 工具目录变更 (ROADMAP B7): the toolCatalogFingerprint monitor - emits
  // tool_catalog_changed at each trigger point (refresh_skills / install_skill
  // / MCP server connection changes; see server/tool-catalog.ts). mcpProvider
  // resolves lazily (the opencode branch constructs it just below); the boot
  // baseline sync is fire-and-forget - the first measurement never emits.
  // skills 段真值面改 skills DSH 插件投影（技能域搬迁 2026-11-25；挂载前=空段）。
  const toolCatalog = new ToolCatalogMonitor({
    bus,
    store,
    getProvider: () => mcpProvider,
    getSkillRecords: () => skillsCatalogRecords(skillsFace),
  });
  void toolCatalog.sync('startup');
  if (delegateKind === 'codex') {
    // ISSUES-05 接线批 (2026-11-19): turns route via the codex app-server
    // executor (ChatGPT subscription channel; no zhipu call, no kernel).
    // Dynamic tools ride the SAME juscite-gui MCP executor the kernel would
    // spawn (approval/user-input parking + external MCP proxies unchanged);
    // the codex thread per runtime thread carries conversation continuity.
    codexDelegate = new CodexDelegate({
      dataDir,
      ...(cli['codex-binary'] ? { binaryPath: String(cli['codex-binary']) } : {}),
      guiMcp: {
        // dist/cli/serve-entry.js -> dist/tools/mcp-server.js (same build tree)
        serverScript: fileURLToPath(new URL('../tools/mcp-server.js', import.meta.url)),
        runtimeUrl: `http://${host}:${port}`,
        runtimeToken: insecure ? '' : token,
        approvalTimeoutMs: gateTimeoutMs,
      },
      guiTools,
      // 技能域搬迁（2026-11-25）：注入决策经 skills DSH 插件 /resolve-turn 承接面
      // （skills-bridge in-process 投影；fail-open=委托既有姿态）。
      skills: pluginSkillResolver(skillsFace),
      ...(memoryStore ? { memory: createFileMemoryTurnResolver(memoryStore) } : {}),
    });
    delegate = codexDelegate;
    process.stderr.write(
      '[juscite runtime] delegate=codex (auth-mode=chatgpt; turns route via the codex app-server executor, ISSUES-05)\n',
    );
  } else if (delegateKind === 'opencode') {
    // B5 ①②: external MCP provider (pkulaw etc.). Config failures are named
    // diagnostics, never a boot failure; registration is scheduled 250ms out
    // with an unref'd timer so startup never waits on an MCP handshake.
    const mcpLoad = loadMcpConfig({ dataDir });
    if (mcpLoad.error) process.stderr.write(`[juscite runtime] ${mcpLoad.error}\n`);
    mcpProvider = new McpToolProvider({
      config: mcpLoad.config,
      // B7 工具目录变更: MCP server connection changes are catalog changes -
      // per-server settlement / refresh drift / reconnect re-list each sync
      // the monitor (unchanged re-lists never fire = 指纹不变→不发射)
      onCatalogChanged: (info) => { void toolCatalog.sync('mcp_server', info); },
    });
    scheduleMcpInitialization(mcpProvider);
    if (mcpLoad.config.enabled) {
      const serverEntries = Object.values(mcpLoad.config.servers);
      const lazyCount = serverEntries.filter((server) => server.enabled && server.prewarm === false).length;
      process.stderr.write(
        `[juscite runtime] mcp: ${serverEntries.length} server(s) configured` +
        (lazyCount > 0 ? ` (${lazyCount} lazy - first use connects)` : '') +
        ' (async registration in 250ms)\n',
      );
    }
    const legalGuidance = [
      LEGAL_RESEARCH_WORKFLOW_GUIDANCE,
      ...(mcpLoad.config.primaryLegalSource
        ? [primaryLegalSourceInstruction(mcpLoad.config.primaryLegalSource)]
        : []),
    ];
    const sidecar = new OpencodeSidecar({
      // assigned to sidecarRef right below - the /v1/runtime/models kernelWarm
      // hook needs it outside this branch
      dataDir,
      binPath: OpencodeSidecar.resolveBin(process.env.JUSCITE_OPENCODE_BIN),
      providerBaseUrl: providerBaseUrl!,
      providerApiKey: providerApiKey!,
      providerName: process.env.OPENCODE_PROVIDER_NAME ?? 'glm-coding-plan',
      model: providerModel!,
      // A3+K1: every served entry lands in opencode.json provider.models
      models: modelCatalog.entries,
      approvalPark: askingPolicy,
      legalGuidance,
      guiMcp: {
        // dist/cli/serve-entry.js -> dist/tools/mcp-server.js (same build tree)
        serverScript: fileURLToPath(new URL('../tools/mcp-server.js', import.meta.url)),
        runtimeUrl: `http://${host}:${port}`,
        runtimeToken: insecure ? '' : token,
        approvalTimeoutMs: gateTimeoutMs,
      },
    });
    sidecarRef = sidecar;
    // B3: one client instance shared by the delegate and the MCP face monitor
    // (capabilities.mcp + GET /v1/runtime/tools read the SAME kernel the
    // turns run on; writeConfig registers exactly this server id)
    client = new OpencodeClient(sidecar);
    mcpFace = new McpFaceMonitor({
      client,
      configuredServerIds: ['juscite-gui'],
      approvalPolicy: config.approvalPolicy ?? 'auto', // same default the approval ask route applies
      legalToolNames: LEGAL_TOOL_NAMES,
      guiToolNames: GUI_TOOL_NAMES,
      external: mcpProvider,
    });
    delegate = new OpenCodeDelegate(
      sidecar,
      client,
      {
        guiTools,
        provider: { id: process.env.OPENCODE_PROVIDER_NAME ?? 'glm-coding-plan', model: providerModel! },
        // A3+K1: per-turn model channel - the delegate resolves selection
        // tokens ("auto"/"pro"/"flash"/catalog ids) against this catalog and
        // re-points each kernel exchange via prompt_async body.model
        modelCatalog,
        approvalGate: gate,
        userInputGate,
        mcp: mcpProvider,
        // D3 技能注入 (ROADMAP B4): per-turn trigger matching + injection over
        // the shared catalog (same discovery truth as /v1/skills and the
        // juscite-gui MCP quartet; JUSCITE_SKILLS=off keeps the face dormant).
        // 技能域搬迁（2026-11-25）：注入决策经 skills DSH 插件 /resolve-turn 承接面
        // （skills-bridge in-process 投影；fail-open=委托既有姿态）。
        skills: pluginSkillResolver(skillsFace),
        // C1 记忆注入 (ROADMAP B5): the delegate-side kernel prompt channel
        // (server/memory.ts face stays the only writer; this resolver only
        // reads + setLastInjected)
        ...(memoryStore ? { memory: createFileMemoryTurnResolver(memoryStore) } : {}),
        // A8 子代理委派 (ROADMAP B7): the delegate attaches the renderer child
        // payload to a delegate_task call's completion frames (lazy ref - the
        // runtime is constructed after the TurnManager below)
        delegation: { childOfCall: (callId: string) => delegation?.childOfCall(callId) },
      },
      store,
    );
    kernel = delegate;
    process.stderr.write('[juscite runtime] delegate=opencode (gui mcp: juscite-gui)\n');
  } else {
    process.stderr.write('[juscite runtime] delegate=stub (JUSCITE_DELEGATE=stub or provider config missing)\n');
    delegate = new StubDelegate();
  }
  // C4 附件 (ROADMAP B6, original runtime-factory.js:181-188): the
  // FileAttachmentStore lives in this process (content-addressed files under
  // <dataDir>/attachments). JUSCITE_ATTACHMENTS=off keeps the store
  // uncreated - the /v1/attachments/* routes answer 503
  // capability_unavailable, diagnostics keeps the all-zero 200 face, and
  // capabilities.attachments reports the disabled shape (original
  // store-undefined branch). The turn resolver rides the TurnManager (the
  // scope-checked store reads happen where the thread items live).
  const attachmentsEnabled = !['off', '0', 'false'].includes(String(process.env.JUSCITE_ATTACHMENTS ?? '').trim().toLowerCase());
  const attachmentStore = attachmentsEnabled
    ? new FileAttachmentStore({ rootDir: join(dataDir, 'attachments'), config: DEFAULT_ATTACHMENT_STORE_CONFIG })
    : undefined;
  const turns = new TurnManager(
    store,
    bus,
    delegate,
    config.approvalPolicy,
    userInputGate,
    attachmentStore ? createAttachmentTurnResolver(attachmentStore, providerModel) : undefined,
    // A8: a parent turn parked on its child agent is not silent (lazy ref)
    { pendingOfTurn: (turnId: string) => delegation?.pendingOfTurn(turnId) ?? false },
  );

  // A8 子代理委派 (ROADMAP B7): the child-agent runtime - child runs are real
  // threads + turns through the TurnManager above; budgets are env-tunable
  // (JUSCITE_SUBAGENTS=off disables; MAX_PARALLEL/MAX_CHILD_RUNS override).
  // Enabled by default (A8 全量口径). The /v1/runtime/delegation/* routes and
  // the delegate_task MCP tool face live on this instance.
  delegation = new DelegationRuntime({ store, bus, turns, config: delegationConfig, dataDir });
  if (delegationConfig.enabled) {
    process.stderr.write(`[juscite runtime] delegation ready (delegate_task; maxParallel=${delegationConfig.maxParallel}, maxChildRuns=${delegationConfig.maxChildRuns})\n`);
  } else {
    process.stderr.write('[juscite runtime] delegation disabled (JUSCITE_SUBAGENTS=off)\n');
  }

  // C2 知识库: retired 2026-11-24 (#120, 业主「knowledge 也要砍」) — the
  // FileKnowledgeStore, its /v1/knowledge/* face and capabilities.knowledge
  // left with the knowledge base; JUSCITE_KNOWLEDGE env vars are no-ops now.

  // K3 Codex 账号模式: retired 2026-11-24 (#100, 业主终裁「A04 ChatGPT/Codex
  // 登录、刷新与退出——不要」) — CodexAuthManager and the /v1/runtime/auth/*
  // face (status/login/cancel/logout) left with the login flow;
  // capabilities.auth left with it. The ISSUES-05 codex turn executor
  // (delegate=codex) is NOT the login face and stays, driven by the user's
  // own local Codex app login (default CODEX_HOME).

  // Crash recovery sweep (SPEC A12 / archaeology interrupted-turn-recovery):
  // a turn row left 'running' by a killed process would block its thread
  // forever (owner-visible: one dead turn locked the 你好 thread across
  // restarts). Converge leftovers to aborted before the listener opens.
  let recovered = 0;
  for (const t of store.listRunningTurns()) {
    store.updateTurn(t.id, { status: 'aborted' });
    bus.emit(t.thread_id, 'turn_aborted', { status: 'aborted' }, { turnId: t.id });
    recovered += 1;
  }
  if (recovered > 0) process.stderr.write(`[juscite runtime] recovered ${recovered} interrupted turn(s)\n`);

  // 批2-03（issue #14）壳↔runtime 密文桥：父子 ipc 通道在位（壳 spawn 带
  // 'ipc' stdio）时构建 host.keychain face 并注入三模块密文域；standalone 直跑
  // （探针 rig、无壳）返回 null = 三模块密文写面维持具名 503 fail-closed。
  const hostKeychain = createProcessKeychainBridge();
  if (hostKeychain) {
    process.stderr.write('[juscite runtime] host.keychain bridge wired (shell ipc channel; secrets -> shell safeStorage)\n');
  }

  // 批2-01 架-4（DSH 神似化·manifest 声明式装配）：插件装配清单——缺省
  // <dataDir>/dsh-plugins/plugins.json，JUSCITE_PLUGINS_MANIFEST 覆盖路径。
  // 清单缺失 = 面休眠不挂任何插件（与 MCP config 同姿态）；坏清单/单插件失败
  // = 具名 stderr，进程与其余插件继续（module-contract §2.2 同构）。挂载出的
  // 插件工具经 registerExternalToolNames/Policies 出线到动态工具名侧（模型
  // 嘴面激活在批3-01 EXACT-NAME 注册面）；审批/追问全走既有 I-3/A7 门。
  // 批4-01：宿主构造上移到 createHttpServer 之前——client 半端出线面
  // （dshClientBundles，GET /v1/dsh/client-bundles 读）要求在 ctx 装配时在场；
  // mountFromManifest 保持原位（服务端监听后异步装配，时序语义不变）。
  // #122 步2（验收①）：自家插件清单随软件发——解析链三级：env 覆盖权保留
  // （JUSCITE_PLUGINS_MANIFEST 在场即不探测）→ 包内缺省探测（law-data-subset
  // 同款形态；首个存在者命中）→ dataDir 缺省退为兜底（用户自配面/probe 夹具
  // 通道，defaultPluginsManifestPath 语义不变）。包内候选：打包态=juscite/
  // plugins/dsh-engine/plugins.json（app.asar.unpacked 真盘，UNPACK_GLOB
  // 'juscite' 解出）；dev 态=仓根 plugins/dsh-engine/plugins.json。命中即随
  // 软件发+首启落位——mountFromManifest 既有 stage() 链自带 dataDir 拷贝落位
  // （宿主零改动，不再默认休眠）；不加完整性锚：清单坏=loadPluginsManifest
  // 具名 fail-closed 既有，单包坏=具名 failed 其余继续。
  const bundledPluginsManifest = (() => {
    const here = dirname(fileURLToPath(import.meta.url));
    for (const candidate of [
      join(here, '..', '..', 'plugins', 'dsh-engine', 'plugins.json'),
      join(here, '..', '..', '..', 'plugins', 'dsh-engine', 'plugins.json'),
    ]) {
      if (existsSync(candidate)) return candidate;
    }
    return undefined;
  })();
  const pluginsManifestPath =
    process.env.JUSCITE_PLUGINS_MANIFEST?.trim() || bundledPluginsManifest || defaultPluginsManifestPath(dataDir);
  // #124 案件域搬迁（2026-11-25）：插件侧承接面（cases 包证据/案件路由）复用
  // runtime 既有模块库文件（<dataDir>/modules/*.db，零数据迁移）——serve-entry
  // 是 dataDir 的唯一权威，装配前注入本进程 env 供插件读取；插件侧全链无着落
  // =挂载期具名抛错 fail-closed（cases 包 resolveEvidencePaths 同口径）。
  process.env.JUSCITE_DATA_DIR = dataDir;
  // 文书域搬迁（2026-11-25）：skills 资源根注入缝（docs 包 tools.js 定位
  // legal-document-formatting 用；SkillCatalog 同名 env 同义=单一真源）。
  // runtime 是资源根权威装配方：打包态=<exe>/resources/skills、开发态=仓根
  // packaging/out/app-dir/resources/skills——插件经 staged 副本运行其相对推导
  // 失效，本缝为插件侧唯一可靠定位面。缺省不覆盖既有 env（探针/用户自配优先）。
  if (!process.env.JUSCITE_SKILL_ROOTS?.trim()) {
    const skillRoots = resourceSkillRoots();
    if (skillRoots.length > 0) process.env.JUSCITE_SKILL_ROOTS = skillRoots.join(delimiter);
  }
  const dshHost = new DshPluginHost({
    // 技能域搬迁（2026-11-25）：宿主装配后立即回填惰性引用 dshHostRef（上方
    // 委托解析器/工具目录 skills 段经 skills-bridge 消费插件承接面）。
    dataDir,
    store,
    bus,
    gate,
    userInputGate,
    approvalPolicy: config.approvalPolicy ?? 'auto',
    registerToolNames: (names) => {
      registerExternalToolNames(names);
      // #121 批4（模型嘴面激活链收口，2026-11-24）：插件 EXACT-NAME 同步入
      // gui-tool-context 上下文阶梯——stdio juscite-gui server 的 runDynamicTool
      // 对每件插件工具先 resolveThreadContext(tool.name)（mcp-server.ts 同款，
      // 外部 MCP 源由 provider.publishCatalogNames 走同一 registerExternalContext-
      // ToolNames 出线），缺此登记 = mcpContextToolNameOf 不认名 → 409 no
      // thread context（HEAD 复现在案）：模型回合经 stdio tools/call 调插件
      // 工具必败。名单仍零猜测（挂载期 EXACT 名，B3 纪律）。
      registerExternalContextToolNames(names);
    },
    registerToolPolicies: registerExternalToolPolicies,
    logger: {
      info: (msg) => process.stderr.write(`[juscite runtime] ${msg}\n`),
      warn: (msg) => process.stderr.write(`[juscite runtime] WARN ${msg}\n`),
      error: (msg) => process.stderr.write(`[juscite runtime] ERROR ${msg}\n`),
    },
  });
  dshHostRef.current = dshHost;

  // #165 S1 首屏插件 client 就绪语义：挂载有可区分的「挂载中/终结」两态——
  // /v1/dsh/client-bundles 按此报 phase（http-server 同名 face）。挂载完成
  // （或清单装配失败——终结含失败）才翻 final；空清单/零启动也是终结。声明
  // 上移到 createHttpServer 之前（ctx 装配即需引用）；settle 翻面在下方挂载块。
  let dshMountPhase: 'mounting' | 'final' = 'mounting';
  const dshClientBundlesPhase = (): 'mounting' | 'final' => dshMountPhase;

  const server = createHttpServer({
    config,
    store,
    bus,
    turns,
    servedModel: providerModel!,
    // A3+K1 (ROADMAP B7): catalog echo + /v1/runtime/models live provider list
    // ISSUES-05: chatgpt mode serves the account-default row face ("auto") -
    // the codex channel resolves the actual model per turn (codex-delegate)
    ...(authMode === 'chatgpt' ? { modelCatalog: chatgptModelCatalog } : { modelCatalog }),
    ...(client
      ? {
          modelsProviders: () => client.providers(),
          // the kernel boots lazily on first turn; the live provider read
          // warms it (local boot only - zero model calls, zero quota)
          kernelWarm: () => sidecarRef!.ensureReady(20_000).then(() => undefined),
        }
      : {}),
    // ISSUES-05: the codex delegate's live model/list catalog face (chatgpt
    // mode; spawns the codex binary on read like kernelWarm does the kernel)
    ...(codexDelegate ? { codexModels: () => codexDelegate!.models() } : {}),
    // ISSUES-05: the info-face flip - turns DO route over codex here
    ...(codexDelegate ? { codexTurnRouting: true } : {}),
    kernel,
    guiTools,
    gate,
    userInputGate,
    mcpFace,
    mcpProvider,
    officeFallback: new OfficeFallbackRegistry(),
    memoryStore,
    attachmentStore,
    delegation,
    toolCatalog,
    // 批2-03：密文桥 face（null 时省略字段 = 缺省不注入，语义同 undefined）
    ...(hostKeychain ? { hostKeychain } : {}),
    // 批4-01：DSH 插件 client 半端出线面（GET /v1/dsh/client-bundles 读）
    dshClientBundles: () => dshHost.clientBundles(),
    // #165 S1：挂载中/终结两态（mountFromManifest settle 才翻 final）
    dshClientBundlesPhase,
    // #122 步3/步4（验收②/③，2026-11-24）：DSH 插件宿主分派面——真实 HTTP
    // 分派（/v1/dsh/plugin-api/* 表尾分派行：G2 connection exact 表→G1
    // webServer 表，requestRejection 栅栏照表执行）+ 模型工具出口（catalog
    // 并段记录 + mcp/call juscite-dsh 分支→toolsOf(...).run 生产消费，U-02
    // 收口证据）。全为 DshPluginHost 窄投影（柜台/工具面既有，零新机制）。
    dshPluginApi: {
      connectionResolve: (pathname) => dshHost.connectionFetchResolve(pathname),
      requestRejection: (headers) => dshHost.connectionRequestRejection(headers),
      webServerResolve: (method, pathname) => dshHost.webServerResolve(method, pathname),
      toolCatalogRecords: () => dshHost.dshToolCatalogRecords(),
      runTool: (toolName, args, jctx) => dshHost.runPluginTool(toolName, args, jctx),
    },
  });

  // #122 步6（验收⑤，2026-11-24）：DSH 插件回环读面通道——提供方插件（data-provider）
  // 经标准 /v1 读路由回环取数（127.0.0.1 自进程=非出站，airplane-gate.ts 既有 loopback
  // 归类；不新增任何 runtime 路由，不开数据后门=#94 裁定语义）。两键名与
  // tools/runtime-face.ts（stdio MCP 执行臂）同名同义=同一环境契约的第二消费者。
  // TOKEN：仅临时 token 态注入（spawn env 已带 JUSCITE_RUNTIME_TOKEN 时同值幂等；
  // --insecure 态 token='' 不注入=插件免凭据回环，与 isAuthorized 语义一致）。
  // URL：listen 回调内用**实际绑定端口**注入（--port 0/探测态 port 变量不可用）；
  // 插件面读取为请求期惰性解析。
  if (token && !process.env.JUSCITE_RUNTIME_TOKEN) {
    process.env.JUSCITE_RUNTIME_TOKEN = token;
  }

  // #165 S1：listen 先绑定、挂载在绑定完成后才发起。原装配序（mount 发起→
  // listen）里 12 包的 stage 同步拷贝（knowledge vendored 闭包等）连成 ~13s
  // 的同步阻塞串，listen 绑定回调被挤到挂载尾声——READY（=壳首屏/启动预算的
  // 锚点）拖满全量装配（实测 T+13.3s，壳 10s 预算必超）。改为：listen 回调内
  // 先写 READY 再发起挂载，runtime bind 时间点回归纯绑定耗时，插件目录就绪由
  // 挂载块 phase/elapsed 行如实报告（壳渲染端经 /v1/dsh/client-bundles 的
  // phase=mounting|final 等真实终结）。plugin 的 JUSCITE_RUNTIME_URL 是请求期
  // 惰性读取，回调注入先于任何插件请求，语义不破坏（「挂载先于 listen 完成」
  // 的旧注记随本序退役）。
  server.on('error', (err: NodeJS.ErrnoException) => {
    // shell owns port fallback; a busy port must fail loudly here
    process.stderr.write(`juscite runtime listen failed: ${err.code ?? ''} ${err.message}\n`);
    process.exit(1);
  });

  // #165 S1：挂载块（listen 绑定完成后发起；phase 翻面 + 就绪耗时行）。装配报
  // 告行（dsh plugins: N started, ...）被探针正则钉住，保持原样；耗时时间点
  // 另起一行（插件目录就绪 elapsed，壳侧 LogSink 经 onLog 收录）。
  const startDshMount = (): void => {
    const dshMountStartedAt = Date.now();
    void dshHost.mountFromManifest(pluginsManifestPath).then((report) => {
      dshMountPhase = 'final';
      if (report.started.length > 0 || report.failed.length > 0 || report.skipped.length > 0) {
        process.stderr.write(
          `[juscite runtime] dsh plugins: ${report.started.length} started, ${report.failed.length} failed, ${report.skipped.length} skipped (manifest: ${pluginsManifestPath})\n`,
        );
      }
      process.stderr.write(
        `[juscite runtime] dsh plugins ready: phase=final elapsed=${Date.now() - dshMountStartedAt}ms (started=${report.started.length}, failed=${report.failed.length}, skipped=${report.skipped.length})\n`,
      );
    }).catch((err) => {
      dshMountPhase = 'final';
      process.stderr.write(`[juscite runtime] ERROR dsh plugins manifest assembly failed: ${String((err as Error)?.message ?? err)} (phase=final, failed-assembly is also a terminal state)\n`);
    });
  };

  server.listen(port, host, () => {
    // #122 步6：插件回环读面 URL——实际绑定端口（--port 0 探测态 port 变量不可用）；
    // 提供方插件请求期惰性读取（回调注入先于挂载发起=先于任何插件请求）。
    process.env.JUSCITE_RUNTIME_URL = `http://127.0.0.1:${(server.address() as any)?.port ?? port}`;
    // readiness line parsed by the shell: `JUSCITE_READY ` prefix + single-line JSON
    process.stdout.write(
      `JUSCITE_READY ${JSON.stringify({ service: 'juscite', mode: 'serve', port: (server.address() as any)?.port ?? port })}\n`,
    );
    startDshMount();
  });

  // release plugin/kernel-adjacent handles on shutdown
  const closeRuntimeHandles = () => {
    // 批2-01 架-4：DSH 插件退役（逆序 disposer + staging 清理）
    try {
      dshHost.disposeAll();
    } catch {
      // disposable
    }
    // ISSUES-05: reap the codex turn executor + its MCP executor child
    void codexDelegate?.close().catch(() => undefined);
  };
  process.on('exit', closeRuntimeHandles);
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      closeRuntimeHandles();
      process.exit(0);
    });
  }
}

main();
