/**
 * CLI entry - spawned by the Electron shell with the packaged private Node.
 * Contract: docs/spec-shim-runtime.md §1 (args/env/readiness/health).
 */
import { probeModelConcurrency } from '../delegate/model-probe.js';
import { parseArgs } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore } from '../store/db.js';
import { EventBus } from '../server/events.js';
import { StubDelegate } from '../delegate/types.js';
import { TurnManager } from '../delegate/turn-manager.js';
import { PiDelegate, createPiModels, normalizeEndpointFormat, resolveDecisionProfile, resolvePiModelSettings } from '../delegate/pi-delegate.js';
import { createHttpServer, shareDelegateFor, teamDelegateFor, teamMemberCaseRoute, type ServerConfig } from '../server/http-server.js';
import { HostCredentialStore } from '../credentials/host-credential-store.js';
import { createAuthInteractionService } from '../credentials/auth-interaction-service.js';
import { createProcessKeychainBridge } from '../server/keychain-bridge.js';
import { requestCredentials, type RequestCredentials } from '../server/request-context.js';
import { GuiToolContext, GUI_TOOL_NAMES, registerExternalContextToolNames } from '../server/gui-tools.js';
import { McpFaceMonitor } from '../server/mcp-face.js';
import { ALLOWED_TOOL_NAMES, LEGAL_TOOL_NAMES, externalToolNames, registerExternalToolNames, registerExternalToolPolicies } from '../server/tool-allowlist.js';
import { ApprovalGate } from '../server/approval-gate.js';
import { UserInputGate } from '../server/user-input-gate.js';
import { OfficeFallbackRegistry } from '../server/office-fallback.js';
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
import { compactThread, estimateItems } from '../server/thread-ops.js';
import type { TurnItem } from '../contract/types.js';
import { DshPluginHost, defaultPluginsManifestPath, loadPluginsManifest } from '../host/dsh/host.js';
import { readBundleManifest } from '../host/dsh/wire/manifest.js';
import { installOutboundFetchGate } from '../server/outbound-fetch.js';
import { createPiToolCatalog } from '../tools/pi-tool-catalog.js';
import { delimiter } from 'node:path';
import { LCCC_MARKER } from '../modules/law-library.js';

/** Load runtime/.env without overriding existing env (credentials stay local). */
function loadLocalEnv(): void {
  if (process.env.JUSCITE_SKIP_LOCAL_ENV === '1') return;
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
// 打包态：私有 Node 位于 resources/node-runtime，技能为其同级 skills；
// 兼容 Electron-as-Node 的 <exe>/resources/skills。开发态=向上走查
// 仓根 packaging/out/app-dir/resources/skills（只读；构建产物树零改动）。
// runtime 是资源根权威装配方：JUSCITE_SKILL_ROOTS 注入缝（文书域搬迁先例）
// 是插件侧唯一可靠 Skill 定位面（skills 包 catalog.js 同名 env 同义=单一真源）。
function packagedResourceSkillRoot(): string | undefined {
  const executableDir = dirname(process.execPath);
  const resources = basename(executableDir) === 'node-runtime' ? dirname(executableDir) : join(executableDir, 'resources');
  const candidate = join(resources, 'skills');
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
      'approval-policy': { type: 'string', default: process.env.JUSCITE_APPROVAL_POLICY ?? 'auto' },
      'sandbox-mode': { type: 'string', default: process.env.JUSCITE_SANDBOX_MODE ?? 'workspace-write' }, // ADR 0001：默认收紧；OS 级隔离走 external-sandbox
      'token-economy-mode': { type: 'string', default: process.env.JUSCITE_TOKEN_ECONOMY_MODE ?? 'false' },
      model: { type: 'string' },
      'base-url': { type: 'string' },
      'endpoint-format': { type: 'string' },
      insecure: { type: 'boolean', default: false },
    },
    strict: false,
  });
  return values;
}

function main(): void {
  loadLocalEnv();
  const cli = parseCli();
  // Shell process-contract flags override environment defaults; credentials
  // continue to arrive only through the existing private configuration path.
  for (const [flag, key] of [['model', 'JUSCITE_MODEL'], ['base-url', 'JUSCITE_BASE_URL'], ['endpoint-format', 'JUSCITE_ENDPOINT_FORMAT']] as const) {
    const value = cli[flag];
    if (typeof value === 'string') process.env[key] = value;
  }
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
  // P10-W06（A0897）：远程绑定弱配置在 listen 前具名拒启（fail-closed）——
  // 显式 --insecure 仅允许回环绑定；非回环绑定必须提供 ≥32 字符非空 token
  // （默认双 randomUUID 的 64 字符随机 token 不受影响）。127.0.0.1 显式本地
  // 测试路径行为不变；Host 白名单仍由 http-server 独立检查，不在此重复；
  // 两处拒启日志均不输出 token 值。
  const LOOPBACK_BIND_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
  const loopbackBind = LOOPBACK_BIND_HOSTS.has(host);
  if (insecure === true && !loopbackBind) {
    process.stderr.write(
      '[juscite runtime] insecure_requires_loopback: --insecure is only allowed on a loopback bind (127.0.0.1/[::1]/localhost)\n',
    );
    process.exit(1);
  }
  if (!loopbackBind && token.length < 32) {
    process.stderr.write(
      '[juscite runtime] token_too_short: a non-loopback bind requires a non-empty token of at least 32 characters\n',
    );
    process.exit(1);
  }
  // K3 Codex 账号模式退役注记（#165 S2，OpenCode 清退 §6.1 行1-2）：auth-mode
  // 'chatgpt' 通道与 codex app-server 执行器（CodexDelegate/--codex-binary）
  // 随生产 CLI 只有 Pi 的口径一并退役；旧桌面账号入口早已随 #100 退役。
  // JUSCITE_AUTH_MODE/JUSCITE_CODEX_BINARY env 不再递入。

  mkdirSync(dataDir, { recursive: true });

  const config: ServerConfig = {
    host,
    port,
    dataDir,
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
      // The private Node lives in vendor/node-runtime in source and in
      // resources/node-runtime when packaged. Both share this resource sibling.
      join(dirname(process.execPath), '..', 'law-data-subset'),
      join(here, '..', '..', '..', 'vendor', 'law-data-subset'),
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
  // （技术储备原型 legal-data 服务形态）互不影响。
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
  // #165 S3（方案 §3.3 ⑦）：request_office_fallback 的（线程,回合）资格真源
  // 上提装配层——Pi 工具目录（请求级资格广告+回合结束清除）与既有
  // /v1/runtime/office-fallback/* 面同读一份注册表。
  const officeFallback = new OfficeFallbackRegistry();
  // asking policies 惯例注记（#165 S2）：旧核 kernel-side MCP 超时 park 面随
  // sidecar 退役（approvalPark 不再存在）；询问策略的审批 parking 现由
  // ApprovalGate/工具执行链自有面承载（S3 串案步接线）。

  // #165 S2 delegate selection: 生产 CLI 只有 Pi。JUSCITE_DELEGATE=stub 是
  // 唯一显式 stub 通道（探针口径，默认不存在任何静默 stub 回落）；缺模型
  // 配置 = Pi 具名未配置态（delegate=pi 且具名 reason——回合失败具名，壳
  // 页面显示具名未配置），绝不静默降级 stub。
  // 供应商设置权威快照（resolvePiModelSettings；env>DEEPSEEK 裸键>runtime/.env，
  // 壳遗留默认哨兵过滤、A1 residue clamp 保持）。旧 OPENCODE_PROVIDER_* /
  // OPENCODE_MODEL / JUSCITE_OPENCODE_BIN 诊断通道键随旧核清退（§6.1 行1）。
  const piSettings = resolvePiModelSettings(process.env);
  // P06-W05（A1177）：可选 decision profile 段——从现配置对象（JUSCITE_MODEL_PROVIDERS JSON
  // 的 decision 段）取服务基址/模型名，不新增环境变量协议；未配置时原生分类子引擎整体
  // 不可用并在启动日志具名说明（普通抽取与手工填格不受影响；凭据不落日志）。
  const decisionProfile = resolveDecisionProfile(process.env);
  if (decisionProfile) {
    process.stderr.write(`[juscite runtime] decision native channel ready (model=${decisionProfile.model})\n`);
  } else {
    process.stderr.write('[juscite runtime] decision native channel unavailable (decision_unconfigured: no Decision profile configured; plain extraction unaffected)\n');
  }
  const providerIdentity = piSettings ? providerIdentityForBaseUrl(piSettings.baseUrl) : undefined;
  const clampedNote = piSettings && piSettings.model !== (process.env.JUSCITE_MODEL?.trim() || '');
  if (clampedNote) {
    process.stderr.write(
      `[juscite runtime] JUSCITE_MODEL '${process.env.JUSCITE_MODEL?.trim()}' is not in ${providerIdentity?.name ?? 'the provider'}'s current model set - clamped to '${piSettings!.model}' (settings residue guard, A1)\n`,
    );
  }
  // A2 惯例：mirror 恒真值（clamp 后的模型；未配置态也保留镜像面壳稳定）
  const googleProtocol = normalizeEndpointFormat(process.env.JUSCITE_ENDPOINT_FORMAT) === 'google';
  config.model = piSettings?.model ?? (process.env.JUSCITE_MODEL?.trim() || (googleProtocol ? '' : 'glm-5.3-flash'));
  const modelCatalog = resolveModelCatalog(config.model);
  // A4: GUI tool context registry - the delegate records goal/todo/create_plan
  // tool part sightings; the MCP server resolves the owning thread through
  // GET /v1/runtime/gui-tool-context (server/gui-tools.ts)
  const guiTools = new GuiToolContext();

  // C1 记忆 (ROADMAP B5) → P15-W01 改角色：FileMemoryStore 降为只读导入源
  // （rootDir 仍 join(dataDir,'memory')，每记录一 JSON 文件）——不再作为活动写面，
  // 活动记忆能力从已启用 memory 插件（@juscite/dsh-memory）取；五路由/能力面/
  // 注入槽在本进程内转发到插件 G2 面。插件缺席/未启用 = 具名输出「记忆插件不
  // 可用」，文书工作不受阻。声明仍先于 delegate 构造（注入槽挂 delegate opts）。
  const memoryEnabled = !['off', '0', 'false'].includes(String(process.env.JUSCITE_MEMORY ?? '').trim().toLowerCase());
  const memoryStore = memoryEnabled
    ? new FileMemoryStore({
        rootDir: join(dataDir, 'memory'),
        // original MemoryCapabilityConfig defaults (contracts/capabilities.js)
        config: { enabled: true, maxInjectedRecords: 8 },
      })
    : undefined;
  if (!memoryStore) {
    process.stderr.write('[juscite runtime] 记忆插件不可用：JUSCITE_MEMORY=off，旧记忆面只读、活动记忆能力未装配（文书工作不受阻）\n');
  }
  let delegate;
  // #165 S2：Pi 供应商集合与活面引用（/v1/runtime/models 读同一集合）
  const hostKeychain = createProcessKeychainBridge();
  const credentials = hostKeychain ? new HostCredentialStore({ keychain:hostKeychain }) : undefined;
  let piBundle: ReturnType<typeof createPiModels> | undefined;
  let readPersonalisation: (() => import('../modules/mike-personalisation/preferences.js').Personalisation) | undefined;
  let piDelegate: PiDelegate | undefined;
  const assertIdentityRef: { current?: () => Promise<string | undefined> } = {};
  let mcpFace: McpFaceMonitor | undefined;
  let mcpProvider: McpToolProvider | undefined;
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
  // resolves lazily (constructed in the delegate-selection block just below);
  // the boot baseline sync is fire-and-forget - the first measurement never emits.
  // skills 段真值面改 skills DSH 插件投影（技能域搬迁 2026-11-25；挂载前=空段）。
  const toolCatalog = new ToolCatalogMonitor({
    bus,
    store,
    getProvider: () => mcpProvider,
    getSkillRecords: () => skillsCatalogRecords(skillsFace),
  });
  void toolCatalog.sync('startup');
  // #165 S2：生产 CLI 只有 Pi——JUSCITE_DELEGATE=stub 是唯一显式 stub 通道
  // （探针显式入口；无配置不再静默回落 stub=旧自动回落退役，§6.1 行1）。
  const delegateKind: 'pi' | 'stub' = process.env.JUSCITE_DELEGATE === 'stub' ? 'stub' : 'pi';
  // #165 S4.2 ⑧⑪：压缩意图缝 + 自动空间检查（同一压缩原语 compactThread）。
  // 摘要 = piDelegate.summarizeItems 同一 Pi 供应商流（pi 分支构造后惰性引用；
  // stub 分支 = 无 summarizer，compactThread 本地文摘回退具名）。忙时手动/
  // 工具只记意图，execute 前 / prepareNextTurn 边界执行。
  const pendingCompactions = new Map<string, { keepRecent: number; mode: string }>();
  const compactionBusy = new Set<string>();
  const COMPACT_AUTO_THRESHOLD_TOKENS = Number(process.env.JUSCITE_COMPACT_AUTO_TOKENS) || 140_000;
  const compactionHooks = {
    schedule: (threadId: string, intent: { keepRecent: number; mode: string }): void => {
      pendingCompactions.set(threadId, intent);
    },
    summarizer: (head: TurnItem[], signal?: AbortSignal) => piDelegate!.summarizeItems(head, signal),
    pendingIntent: (threadId: string): boolean => pendingCompactions.has(threadId) || compactionBusy.has(threadId),
    runPending: async (threadId: string): Promise<boolean> => {
      if (compactionBusy.has(threadId)) return false;
      const scheduled = pendingCompactions.get(threadId);
      if (!scheduled && !compactionHooks.overBudget(threadId)) return false;
      if (scheduled) pendingCompactions.delete(threadId);
      compactionBusy.add(threadId);
      try {
        await compactThread(store, bus, threadId, {
          reason: scheduled ? `scheduled compaction (mode=${scheduled.mode}, keepRecent=${scheduled.keepRecent})` : 'automatic context budget exceeded',
          keepRecent: scheduled?.keepRecent,
          summarizer: piDelegate ? piDelegate.summarizeItems.bind(piDelegate) : undefined,
        });
        return true;
      } finally {
        compactionBusy.delete(threadId);
      }
    },
    overBudget: (threadId: string): boolean => {
      // Count the current input, while compactThread itself folds only committed turns.
      const contextTurns = store.listTurnsOfThread(threadId).filter((t) => t.status !== 'queued');
      const items: TurnItem[] = [];
      for (const t of contextTurns) items.push(...store.listItemsOfTurn(t.id));
      let latest: TurnItem | undefined;
      for (const item of items) if (item.kind === 'compaction') latest = item;
      const covered = new Set<string>(latest ? (((latest as unknown as Record<string, unknown>).sourceItemIds as string[] | undefined) ?? []) : []);
      return estimateItems(items.filter((item) => !covered.has(item.id) && item.kind !== 'error' && (item.kind !== 'compaction' || item === latest))) > COMPACT_AUTO_THRESHOLD_TOKENS;
    },
  };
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
  if (delegateKind === 'stub') {
    process.stderr.write('[juscite runtime] delegate=stub (JUSCITE_DELEGATE=stub explicit probe seam)\n');
    delegate = new StubDelegate();
  } else {
    // Pi Core（@earendil-works/pi-agent-core 1.7.0）内嵌 runtime：供应商集合
    // 从 Juscite 配置快照构造；缺配置 = 具名未配置态（回合具名失败，页面
    // 显示具名未配置——方案 §3.2「缺配置以具名错误显示」）。
    const unconfiguredReason = piSettings
      ? undefined
      : 'model_not_configured: configure an endpoint, credential and model in the app settings';
    piBundle = piSettings ? createPiModels(piSettings, modelCatalog, credentials) : undefined;
    mcpFace = new McpFaceMonitor({
      // S2 换核：MCP/工具可用面从当前真实登记工具查询（EXACT-NAME 注册面 +
      // 静态族名册），不再向旧内核投影（§6.1 行2「mcp-face.ts 旧核投影清除」）。
      registeredToolIds: () => [...new Set([...ALLOWED_TOOL_NAMES, ...externalToolNames()])],
      configuredServerIds: ['juscite-gui'],
      approvalPolicy: config.approvalPolicy ?? 'auto', // same default the approval ask route applies
      legalToolNames: LEGAL_TOOL_NAMES,
      guiToolNames: GUI_TOOL_NAMES,
      external: mcpProvider,
      delegateKind,
    });
    // #165 S3（方案 §3.3 ①②⑦）：进程内执行臂+请求级真实权限目录——三真源
    // （静态族 juscite-gui-tools / DSH dshToolCatalogRecords / 外部
    // McpToolProvider）生成 Pi 声明；DSH 走 runPluginTool 全管线（审批只由
    // 该链一次），静态/外部走应用内执行入口（审批直驱 askToolApproval 显式
    // 回合归属一次）；冲突具名拒绝；mcp_call 对真实目标再校验本轮可见权限与
    // 参数。DSH 宿主在下方装配——经 dshHostRef 惰性取（挂载前目录诚实空面，
    // 结算后逐请求刷新可见）。
      // #165 S4.2 ⑧⑪：压缩意图缝 compactionHooks 已在 delegateKind 选择上方声明
    //（stub 分支无 summarizer；本分支经 PiDelegate opts.compaction 接入）。
    const piToolCatalog = createPiToolCatalog({
      sandboxMode: config.sandboxMode,
      dataDir: config.dataDir,
      store,
      bus,
      approvalPolicy: config.approvalPolicy ?? 'auto',
      gate,
      userInputGate,
      officeFallback,
      dshToolCatalogRecords: () => dshHostRef.current?.dshToolCatalogRecords() ?? [],
      dshRunTool: (toolName, args, jctx) => {
        const host = dshHostRef.current;
        if (!host) throw new Error(`unknown DSH plugin tool: ${toolName} (plugin host not mounted yet)`);
        return host.runPluginTool(toolName, args, jctx);
      },
      ...(mcpProvider ? { mcp: mcpProvider } : {}),
    });
    piDelegate = new PiDelegate(
      piBundle,
      {
        ...(unconfiguredReason ? { unconfiguredReason } : {}),
        ...(piSettings ? { settings: piSettings } : {}),
        modelCatalog,
        attachmentStore: () => attachmentStore,
        guiTools,
        approvalGate: gate,
        userInputGate,
        mcp: mcpProvider,
        // D3 技能注入：经 skills DSH 插件 /resolve-turn 承接面（fail-open 姿态
        // 保持；挂载前具名 skill_face_unmounted→注入跳过）
        skills: pluginSkillResolver(skillsFace),
        // C1 记忆注入（server/memory.ts face 仍是唯一写者）
        ...(memoryStore ? { memory: createFileMemoryTurnResolver(memoryStore) } : {}),
        // A8 子代理委派：renderer child payload 挂 delegate_task 完成帧（lazy
        // ref；#165 S3 复合键=父回合×调用键）
        delegation: { childOfCall: (callId: string, parentTurnId?: string) => delegation?.childOfCall(callId, parentTurnId) },
        // #165 S3：请求级工具目录（每回合+Pi prepareNextTurn 逐请求刷新）
        toolDirectory: (turn) => piToolCatalog.liveDirectory(turn),
        // #165 S3：office fallback 资格随回合取消/结束清除
        officeFallback,
        // #165 S4.2 ⑧⑪：压缩意图缝（忙时延后 + 自动空间检查）+ 持久正本读取
        // （Store 传第 3 参=投影恢复数据源）
        compaction: compactionHooks,
        // S2 提示词层系统指引（B5 法源指引；旧核 AGENTS.md project-rules 通道
        // 随 sidecar 退役，Pi 以 Agent systemPrompt 承载）
        personalisation: () => readPersonalisation?.(),
        ...(legalGuidance.length > 0 ? { systemGuidance: legalGuidance } : {}),
        ...(decisionProfile ? { decisionProfile } : {}),
        assertIdentity: () => assertIdentityRef.current ? assertIdentityRef.current() : Promise.resolve(undefined),
      },
      store,
    );
    delegate = piDelegate;
    process.stderr.write(
      `[juscite runtime] delegate=pi (pi-agent-core 1.7.0; endpoint=${piSettings?.endpointFormat ?? 'unconfigured'}${unconfiguredReason ? '; model_not_configured' : ''})\n`,
    );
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
    attachmentStore ? createAttachmentTurnResolver(attachmentStore, config.model) : undefined,
    // A8: a parent turn parked on its child agent is not silent (lazy ref)
    { pendingOfTurn: (turnId: string) => delegation?.pendingOfTurn(turnId) ?? false },
    gate,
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
  // capabilities.auth left with it. #165 S2：ISSUES-05 codex 回合执行器
  // （delegate=codex）亦随旧核退役——生产 CLI 只有 Pi。

  // Crash recovery sweep (SPEC A12 / archaeology interrupted-turn-recovery):
  // a turn row left 'running' by a killed process would block its thread
  // forever (owner-visible: one dead turn locked the 你好 thread across
  // restarts). Converge leftovers to aborted before the listener opens.
  // #165 S4.1 ④：queued（未执行排队）不混入清扫——条目保留可见，恢复由用户
  // 主动继续（具名行报告 pending 面）。
  let recovered = 0;
  for (const t of store.listRunningTurns()) {
    store.updateTurn(t.id, { status: 'aborted', error: 'interrupt:disposed' });
    for (const item of store.listItemsOfTurn(t.id)) {
      if (item.kind === 'approval' && item.status === 'pending') {
        store.updateItem(item.id, { status: 'cancelled', finishedAt: new Date().toISOString() });
      }
    }
    bus.emit(t.thread_id, 'turn_aborted', { status: 'aborted', reason: 'disposed' }, { turnId: t.id });
    recovered += 1;
  }
  if (recovered > 0) process.stderr.write(`[juscite runtime] recovered ${recovered} interrupted turn(s)\n`);

  // 批2-03（issue #14）壳↔runtime 密文桥：父子 ipc 通道在位（壳 spawn 带
  // 'ipc' stdio）时构建 host.keychain face 并注入三模块密文域；standalone 直跑
  // （探针 rig、无壳）返回 null = 三模块密文写面维持具名 503 fail-closed。
  const modelAuth = credentials && piBundle ? createAuthInteractionService(piBundle.ensureModels, credentials,
    model=>piDelegate!.completeText({model,messages:[{role:'user',content:'Reply OK.'}],timeoutMs:30000})) : undefined;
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
    process.env.JUSCITE_PLUGINS_MANIFEST?.trim() || (existsSync(defaultPluginsManifestPath(dataDir)) ? defaultPluginsManifestPath(dataDir) : bundledPluginsManifest || defaultPluginsManifestPath(dataDir));
  // Backup consumes this resolved authority; it must not guess another path.
  process.env.JUSCITE_PLUGINS_MANIFEST = pluginsManifestPath;
  // Consume the installed owner's public paths from this same manifest authority.
  // Never infer a second engine, inspect its vault, or write the bundle manifest.
  delete process.env.JUSCITE_ANONYMIZER_OWNER;
  try {
    const owners: Array<Record<string, string>> = [];
    for (const entry of loadPluginsManifest(pluginsManifestPath).plugins) {
      if (entry.disabled) continue;
      const source = resolve(dirname(pluginsManifestPath), entry.source);
      let packageName: string;
      try { packageName = readBundleManifest(source).manifest.name; }
      catch { process.stderr.write('[juscite runtime] local document review: one source has no valid bundle metadata\n'); continue; }
      if (packageName !== '@legal-cn-anonymizer/dsh-bundle') continue;
      const row = entry.config ?? {};
      const root = row.anonymizerRoot ?? process.env.JUSCITE_ANONYMIZER_ROOT;
      const vault = row.vaultDir ?? process.env.JUSCITE_ANONYMIZER_VAULT ?? join(homedir(), '.legal-cn-anonymizer', 'dsh-vault');
      if (typeof root !== 'string' || !isAbsolute(root) || typeof vault !== 'string' || !isAbsolute(vault)) continue;
      owners.push({ anonymizerRoot: root, vaultDir: vault,
        ...(typeof row.nodeExecutable === 'string' ? { nodeExecutable: row.nodeExecutable } : {}) });
    }
    if (owners.length === 1) process.env.JUSCITE_ANONYMIZER_OWNER = JSON.stringify(owners[0]);
    else if (owners.length > 1) process.stderr.write('[juscite runtime] local document review: ambiguous installed owner; not configured\n');
  } catch {
    process.stderr.write('[juscite runtime] local document review: manifest metadata unavailable; not configured\n');
  }
  // #124 案件域搬迁（2026-11-25）：插件侧承接面（cases 包证据/案件路由）复用
  // runtime 既有模块库文件（<dataDir>/modules/*.db，零数据迁移）——serve-entry
  // 是 dataDir 的唯一权威，装配前注入本进程 env 供插件读取；插件侧全链无着落
  // =挂载期具名抛错 fail-closed（cases 包 resolveEvidencePaths 同口径）。
  process.env.JUSCITE_DATA_DIR = dataDir;
  // 文书域搬迁（2026-11-25）：skills 资源根注入缝（docs 包 tools.js 定位
  // legal-document-formatting 用；SkillCatalog 同名 env 同义=单一真源）。
  // runtime 是资源根权威装配方：打包态 resources/skills（私有 Node 的同级目录）、开发态=仓根
  // packaging/out/app-dir/resources/skills——插件经 staged 副本运行其相对推导
  // 失效，本缝为插件侧唯一可靠定位面。缺省不覆盖既有 env（探针/用户自配优先）。
  if (!process.env.JUSCITE_SKILL_ROOTS?.trim()) {
    const skillRoots = resourceSkillRoots();
    if (skillRoots.length > 0) process.env.JUSCITE_SKILL_ROOTS = skillRoots.join(delimiter);
  }
  let assertPluginOutbound = (_domain: string): void => { throw new Error('outbound policy unavailable'); };
  // P01-W05（A0591）：出站运输层 gate 的卸载柄（重装先卸旧；进程退出还原
  // globalThis.fetch，订阅/controller 不跨装配泄漏）。
  let uninstallFetchGate: (() => void) | undefined;
  // P14-W61 (A1035): shared live authorization verifier for turn-manager, pi-delegate,
  // and dsh-host. Single-account mode (no account.json) returns ok:true with no principalId.
  // Identity-enforced mode requires an active authenticated session and matching principalId.
  const verifyLiveCredentials = async (
    creds: RequestCredentials,
  ): Promise<{ ok: true; principalId?: string } | { ok: false; error: string }> => {
    const route = dshHostRef.current?.connectionFetchResolve('/api/juscite-workspace/access/authorize');
    if (!route) {
      try {
        lstatSync(join(dataDir, 'access-protection', 'account.json'));
        return { ok: false, error: 'access_protection_unavailable' };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { ok: true };
        return { ok: false, error: 'access_protection_unavailable' };
      }
    }
    const response = await route.fetch(new Request('http://127.0.0.1/api/juscite-workspace/access/authorize', {
      headers: { cookie: creds.cookie || '' },
    }));
    if (!(response instanceof Response)) return { ok: false, error: 'access_protection_unavailable' };
    if (!response.ok) return { ok: false, error: 'principal_revoked_or_unauthorized' };
    const state = await response.json() as { ok?: boolean; enabled?: boolean; authenticated?: boolean; principalId?: string };
    if (state.ok !== true) return { ok: false, error: 'principal_revoked_or_unauthorized' };
    if (state.enabled !== true) return { ok: true };
    const principalId = typeof state.principalId === 'string' && state.principalId.trim() ? state.principalId.trim() : undefined;
    if (state.authenticated !== true || !principalId) {
      return { ok: false, error: 'principal_revoked_or_unauthorized' };
    }
    if (creds.principalId && creds.principalId !== principalId) {
      return { ok: false, error: 'principal_identity_mismatch' };
    }
    return { ok: true, principalId };
  };
  const assertLiveIdentity = async (): Promise<string | undefined> => {
    const creds = requestCredentials.getStore();
    if (!creds) return undefined;
    if (!creds.identityRequired && !creds.principalId) return undefined;
    const verdict = await verifyLiveCredentials(creds);
    if (!verdict.ok) {
      throw new Error(`principal_unauthorized: ${verdict.error}`);
    }
    return verdict.principalId;
  };
  assertIdentityRef.current = assertLiveIdentity;
  turns.setIdentityVerifier(verifyLiveCredentials);
  const dshHost = new DshPluginHost({
    assertOutbound: (domain) => assertPluginOutbound(domain),
    assertIdentity: assertLiveIdentity,
    ...(hostKeychain ? { keychain: hostKeychain } : {}),
    // P03-W06：复用现有 TurnManager 注入 docs 独占文书会话宿主入口。
    documentTurns: turns,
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
    // P15-W01 modelText（MEM-TEXT-API-01）：惰性 callback（不是启动即取）——
    // 缺模型时由 completeText 在调用时抛 model_unavailable，不阻插件挂载。
    modelTextComplete: (input) => {
      const delegate = piDelegate;
      if (!delegate) throw new Error('model_unavailable');
      return delegate.completeText(input);
    },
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
    shareDelegate: process.env.JUSCITE_SHARING_ENABLED === '1'
      ? shareDelegateFor(path => dshHostRef.current?.connectionFetchResolve(path)) : undefined,
    teamDelegate: teamDelegateFor(path => dshHostRef.current?.connectionFetchResolve(path)),
    authorizeRequest: async (request, bindIdentity) => {
      const path = new URL(request.url || '/', 'http://127.0.0.1').pathname;
      if (path.startsWith('/v1/') && request.headers['x-api-key'] !== undefined)
        return Response.json({ ok: false, code: 'team_key_scope' }, { status: 403 });
      if (!path.startsWith('/v1/') || path.startsWith('/v1/dsh/plugin-api/api/juscite-workspace/access/')) return;
      // Static plugin code is needed to display the owner-provided login page.
      if (path === '/v1/dsh/client-bundles') return;
      const unavailable = () => Response.json({ ok: false, code: 'access_protection_unavailable', message: '访问保护尚未就绪，请稍后重试。' }, { status: 503 });
      const route = dshHost.connectionFetchResolve('/api/juscite-workspace/access/authorize');
      if (!route) {
        try { lstatSync(join(dataDir, 'access-protection', 'account.json')); return unavailable(); }
        catch (error) { return (error as NodeJS.ErrnoException).code === 'ENOENT' ? undefined : unavailable(); }
      }
      const response = await route.fetch(new Request('http://127.0.0.1/api/juscite-workspace/access/authorize', {
        headers: { cookie: request.headers.cookie || '', ...(request.method === 'POST' && [
          '/v1/dsh/plugin-api/api/juscite-calc/history-clear',
          '/v1/dsh/plugin-api/api/juscite-cases/cases/delete',
          '/v1/dsh/plugin-api/api/juscite-docs/documents/purge',
          '/v1/dsh/plugin-api/api/juscite-docs/documents/ai-turns/clear',
          '/v1/dsh/plugin-api/api/juscite-schedule-links/calendars/connect',
          '/v1/dsh/plugin-api/api/juscite-schedule-links/calendars/select',
          '/v1/dsh/plugin-api/api/juscite-schedule-links/calendars/disconnect',
          '/v1/dsh/plugin-api/api/juscite-schedule-links/calendars/sync',
        ].includes(path) ? { 'x-juscite-step-up': '1' } : {}) },
      }));
      if (!(response instanceof Response)) return unavailable();
      if (!response.ok) return response;
      const state = await response.json() as {
        ok?: boolean;
        enabled?: boolean;
        authenticated?: boolean;
        principalId?: string;
        localOwner?: boolean;
        teamRole?: string;
      };
      const readCatalog = state.teamRole === 'admin' && request.method === 'GET' && path === '/v1/runtime/models';
      const isMcpOauthRoute = request.method === 'POST' && /^\/v1\/runtime\/mcp\/oauth\/(start|callback|cancel)$/.test(path);
      if (state.localOwner === false && !readCatalog && !isMcpOauthRoute && !teamMemberCaseRoute(request.method, path)
          && !/^\/v1\/dsh\/plugin-api\/api\/juscite-workspace\/connectors\/(list|detail|audit|register|authorize|cancel|callback|remove|call|approve|reject)$/.test(path)
          && !path.startsWith('/v1/dsh/plugin-api/api/juscite-workspace/team/'))
        return Response.json({ ok: false, code: 'team_resource_not_available' }, { status: 403 });
      if (state.ok !== true) return unavailable();
      const principalId = typeof state.principalId === 'string' && state.principalId.trim() ? state.principalId.trim() : undefined;
      bindIdentity?.({
        ...(principalId ? { principalId } : {}),
        identityRequired: state.enabled === true,
      });
      return undefined;
    },
    config,
    store,
    bus,
    turns,
    servedModel: config.model,
    // A3+K1 (ROADMAP B7): catalog echo + /v1/runtime/models live provider list
    // #165 S2：活面真源 = Pi 集合（providersFace）；旧 kernelWarm/codexModels
    // 投影随旧核退役。未配置态活面缺席 = 路由报诚实空面。
    modelCatalog,
    bindPersonalisation: (read) => { readPersonalisation = read; },
    ...(piBundle ? { modelConcurrencyProbe: (count, signal) => probeModelConcurrency(piBundle!, count, signal) } : {}),
    ...(piDelegate
      ? {
          modelsProviders: () => Promise.resolve(piDelegate!.providersFace()),
        }
      : {}),
    guiTools,
    gate,
    userInputGate,
    mcpFace,
    mcpProvider,
    // #165 S3：与 Pi 工具目录共享同一注册表（装配层上提单例）
    officeFallback,
    memoryStore,
    attachmentStore,
    delegation,
    toolCatalog,
    // #165 S4.2 ⑪：压缩缝（/compact 与 compress-context 路由共用——忙时 schedule
    // 意图，闲时直接原语执行；summarizer = 同一 Pi 供应商流摘要请求）
    ...(piDelegate
      ? {
          compaction: {
            schedule: compactionHooks.schedule,
            summarizer: piDelegate.summarizeItems.bind(piDelegate),
          },
        }
      : {}),
    // 批2-03：密文桥 face（null 时省略字段 = 缺省不注入，语义同 undefined）
    ...(hostKeychain ? { hostKeychain, modelAuth } : {}),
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
      setToolAudit: append => dshHost.setToolAudit(append),
      auditResponse: (pluginId, outcome) => dshHost.auditResponse(pluginId, outcome),
      connectionResolve: (pathname) => dshHost.connectionFetchResolve(pathname),
      requestRejection: (headers) => dshHost.connectionRequestRejection(headers),
      webServerResolve: (method, pathname) => dshHost.webServerResolve(method, pathname),
      toolCatalogRecords: () => dshHost.dshToolCatalogRecords(),
      runTool: (toolName, args, jctx) => dshHost.runPluginTool(toolName, args, jctx),
    },
    // #165 S2：Pi 模型出站的飞行模式闸回接缝（http-server 宿主装配 airplane
    // 模块后回调注入；mcpProvider.setAssertOutbound 同款两段式惯例）。
    // P01-W05（A0591）：同一回调把闸的当前网络信号 getter 接给委托（离线中止
    // 在途回合，不自动换云商/重发）与运输层（AbortSignal.any 组合）；重装先卸
    // 旧 gate（重复开关/重启装配无泄漏），进程退出经 uninstall 还原。
    setPiOutboundGate: (gate, airplane) => {
      assertPluginOutbound = gate;
      piDelegate?.setOutboundGate(gate, airplane);
      uninstallFetchGate?.();
      uninstallFetchGate = installOutboundFetchGate(gate, airplane ? () => airplane.signal() : undefined);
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

  // #165 S2：知识库挂载行内 llm 的装配期填充（方案 §3.2 第 4 条）。真源=同一
  // 应用设置权威（piSettings 快照）；经宿主既有受控配置接口（清单 entry.config
  // 覆盖链）在挂载时注入——密钥不进 manifest 文件（注入是装配期内存动作，清
  // 单零改动零回写），U5 决议「沿用用户自填 LLM 配置」与既有专用供应商覆盖
  // 规则保持（清单显式 entry.config 仍整行优先）。协议映射：chat_completions
  // /responses→openai 兼容（responses 端点非 chat-completions 兼容=具名不支
  // 持，不冒充可配）、messages→anthropic；未配置=不注入（KS 缺省未配置态，
  // 已有知识库照原只读能力提供，具名 stderr）。EXACT 源名注入：只命中
  // knowledge 插件包目录（其余插件行 config 不得被污染——rowConfig 是整行替
  // 换语义，误注会打翻其他插件的 Config.parse）。
  const knowledgeLlmRowConfig = (source: string): Record<string, unknown> | undefined => {
    const base = source.replaceAll('\\', '/').split('/').filter(Boolean).pop() ?? '';
    if (base !== 'knowledge') return undefined;
    if (!piSettings) {
      process.stderr.write('[juscite runtime] knowledge llm: not configured - knowledge base stays read-only with its existing capability (named)\n');
      return undefined;
    }
    if (piSettings.endpointFormat === 'responses') {
      process.stderr.write(`[juscite runtime] knowledge llm: endpoint protocol 'responses' is not supported by the knowledge summarizer (named unsupported; knowledge base stays read-only)\n`);
      return undefined;
    }
    return {
      llm: {
        baseUrl: piSettings.baseUrl,
        apiKey: piSettings.apiKey,
        model: piSettings.model,
        protocol: piSettings.endpointFormat === 'messages' ? 'anthropic' : 'openai',
      },
    };
  };

  // #165 S1：挂载块（listen 绑定完成后发起；phase 翻面 + 就绪耗时行）。装配报
  // 告行（dsh plugins: N started, ...）被探针正则钉住，保持原样；耗时时间点
  // 另起一行（插件目录就绪 elapsed，壳侧 LogSink 经 onLog 收录）。
  const dshMountAbort = new AbortController();
  let dshMount: Promise<void> = Promise.resolve();
  let dshMountStarted = false;
  const startDshMount = (): void => {
    if (dshMountStarted || dshMountAbort.signal.aborted) return;
    dshMountStarted = true;
    const dshMountStartedAt = Date.now();
    dshMount = dshHost.mountFromManifest(pluginsManifestPath, { configForSource: knowledgeLlmRowConfig, signal: dshMountAbort.signal }).then((report) => {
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

  // P13-W37 (A1038): include actual runtime package version in READY line;
  // omit/mark unknown cleanly when package metadata cannot be read.
  let runtimeVersion: string | undefined;
  try {
    const pkgPath = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'package.json');
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { version?: unknown };
    if (typeof pkg.version === 'string' && pkg.version.trim()) runtimeVersion = pkg.version.trim();
  } catch {
    runtimeVersion = undefined;
  }

  server.listen(port, host, () => {
    // #122 步6：插件回环读面 URL——实际绑定端口（--port 0 探测态 port 变量不可用）；
    // 提供方插件请求期惰性读取（回调注入先于挂载发起=先于任何插件请求）。
    process.env.JUSCITE_RUNTIME_URL = `http://127.0.0.1:${(server.address() as any)?.port ?? port}`;
    // readiness line parsed by the shell: `JUSCITE_READY ` prefix + single-line JSON
    process.stdout.write(
      `JUSCITE_READY ${JSON.stringify({ service: 'juscite', mode: 'serve', port: (server.address() as any)?.port ?? port, ...(runtimeVersion ? { version: runtimeVersion } : {}) })}\n`,
    );
    // The desktop acknowledges its attributed /health before potentially
    // synchronous plugin setup can occupy the runtime event loop.
    // A standalone CLI has no parent handshake and retains automatic mounting.
    if (typeof process.send !== 'function') startDshMount();
  });

  // release plugin/kernel-adjacent handles on shutdown
  const closeRuntimeHandles = () => {
    // 批2-01 架-4：DSH 插件退役（逆序 disposer + staging 清理）
    try {
      modelAuth?.cancelAll();
      void credentials?.close();
      dshHost.disposeAll();
    } catch {
      // disposable
    }
    // #165 S2：codex 执行器随旧核退役，无子进程需要 reap（Pi 进程内自持）。
    // P01-W05（A0591）：退出时卸出站运输层 gate（还原 globalThis.fetch），退订。
    try {
      uninstallFetchGate?.();
      uninstallFetchGate = undefined;
    } catch {
      // disposable
    }
  };
  process.on('exit', closeRuntimeHandles);
  let shutdown: Promise<void> | undefined;
  const requestShutdown = (beforeExit?: Promise<void>) => {
    shutdown ??= (async () => {
      server.closeAllConnections(); server.close();
      dshMountAbort.abort();
      await dshMount;
      modelAuth?.cancelAll();
      await credentials?.close();
      await dshHost.disposeAllAsync();
      if (beforeExit) await beforeExit;
    })();
    void shutdown.then(() => process.exit(0), (error) => {
      process.stderr.write(`[juscite shutdown] ${error instanceof Error ? error.message : String(error)}\n`);
      process.exit(1);
    });
  };
  process.on('message', (message) => {
    if (!message || typeof message !== 'object' || !('type' in message)) return;
    if (message.type === 'juscite-runtime-shutdown') {
      requestShutdown();
    } else if (message.type === 'juscite-runtime-shutdown-if-idle') {
      // P13-W37 (A1038): atomic idle-only shutdown decision over private parent-child IPC.
      const id = 'id' in message && typeof message.id === 'string' ? message.id : undefined;
      const activeTurn = Boolean(shutdown) ? false : turns.hasActiveOrQueuedTurns();
      if (activeTurn) {
        if (typeof process.send === 'function') {
          process.send({ type: 'juscite-runtime-shutdown-if-idle-result', id, activeTurn: true, shuttingDown: false });
        }
        return;
      }
      const replySent = new Promise<void>((resolve) => {
        if (typeof process.send !== 'function') { resolve(); return; }
        process.send(
          { type: 'juscite-runtime-shutdown-if-idle-result', id, activeTurn: false, shuttingDown: true },
          () => resolve()
        );
      });
      requestShutdown(replySent);
    } else if (message.type === 'juscite-runtime-started') {
      startDshMount();
    }
  });
  // A private Node child must drain its owned workers when the desktop parent exits.
  if (typeof process.send === 'function') process.once('disconnect', requestShutdown);
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, requestShutdown);
  }
}

main();
