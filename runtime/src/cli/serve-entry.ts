/**
 * CLI entry - spawned by the Electron shell with the packaged private Node.
 * Contract: docs/spec-shim-runtime.md §1 (args/env/readiness/health).
 */
import type { Server } from 'node:http';
import { join } from 'node:path';
import { probeModelConcurrency } from '../delegate/model-probe.js';
import { openStore, type Store } from '../store/db.js';
import { EventBus } from '../server/events.js';
import { StubDelegate, type TurnDelegate } from '../delegate/types.js';
import { TurnManager } from '../delegate/turn-manager.js';
import { PiDelegate, createPiModels, normalizeEndpointFormat, resolveDecisionProfile, resolvePiModelSettings, type PiModelSettings } from '../delegate/pi-delegate.js';
import { createHttpServer, shareDelegateFor, teamDelegateFor, type ServerConfig } from '../server/http-server.js';
import { HostCredentialStore } from '../credentials/host-credential-store.js';
import { createAuthInteractionService } from '../credentials/auth-interaction-service.js';
import { createProcessKeychainBridge } from '../server/keychain-bridge.js';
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
import { providerIdentityForBaseUrl, resolveModelCatalog, type ModelCatalog } from '../server/model-face.js';
import { pluginSkillResolver, skillsCatalogRecords } from '../server/skills-bridge.js';
import { FileMemoryStore } from '../memory/memory-store.js';
import { createFileMemoryTurnResolver } from '../memory/memory-injector.js';
import { DEFAULT_ATTACHMENT_STORE_CONFIG, FileAttachmentStore } from '../attachments/attachment-store.js';
import { createAttachmentTurnResolver } from '../attachments/attachment-turn.js';
import { DelegationRuntime, delegationConfigFromEnv } from '../delegation/delegation-runtime.js';
import { DshPluginHost } from '../host/dsh/host.js';
import { installOutboundFetchGate } from '../server/outbound-fetch.js';
import { createPiToolCatalog } from '../tools/pi-tool-catalog.js';
import { buildKnowledgeLlmRowConfig, readRuntimeVersion, recoverInterruptedTurns, resolveBootConfig, resolvePluginsEnvironment } from './serve-config.js';
import { createCompactionHooks, createCredentialVerifiers, createRequestAuthorizer } from './serve-auth.js';

function initModelSettings(config: ServerConfig) {
  const piSettings = resolvePiModelSettings(process.env);
  const decisionProfile = resolveDecisionProfile(process.env);
  process.stderr.write(decisionProfile
    ? `[juscite runtime] decision native channel ready (model=${decisionProfile.model})\n`
    : '[juscite runtime] decision native channel unavailable (decision_unconfigured: no Decision profile configured; plain extraction unaffected)\n');
  const providerIdentity = piSettings ? providerIdentityForBaseUrl(piSettings.baseUrl) : undefined;
  if (piSettings && piSettings.model !== (process.env.JUSCITE_MODEL?.trim() || '')) {
    process.stderr.write(`[juscite runtime] JUSCITE_MODEL '${process.env.JUSCITE_MODEL?.trim()}' is not in ${providerIdentity?.name ?? 'the provider'}'s current model set - clamped to '${piSettings.model}' (settings residue guard, A1)\n`);
  }
  const googleProtocol = normalizeEndpointFormat(process.env.JUSCITE_ENDPOINT_FORMAT) === 'google';
  const servedModel = piSettings?.model ?? (process.env.JUSCITE_MODEL?.trim() || (googleProtocol ? '' : 'glm-5.3-flash'));
  config.model = servedModel;
  return { piSettings, decisionProfile, servedModel, modelCatalog: resolveModelCatalog(servedModel) };
}

function initMcpProvider(dataDir: string, toolCatalog: ToolCatalogMonitor) {
  const mcpLoad = loadMcpConfig({ dataDir });
  if (mcpLoad.error) process.stderr.write(`[juscite runtime] ${mcpLoad.error}\n`);
  const mcpProvider = new McpToolProvider({ config: mcpLoad.config, onCatalogChanged: (info) => { void toolCatalog.sync('mcp_server', info); } });
  scheduleMcpInitialization(mcpProvider);
  if (mcpLoad.config.enabled) {
    const entries = Object.values(mcpLoad.config.servers);
    const lazyCount = entries.filter((s) => s.enabled && s.prewarm === false).length;
    process.stderr.write(`[juscite runtime] mcp: ${entries.length} server(s) configured${lazyCount > 0 ? ` (${lazyCount} lazy - first use connects)` : ''} (async registration in 250ms)\n`);
  }
  const legalGuidance = [
    LEGAL_RESEARCH_WORKFLOW_GUIDANCE,
    ...(mcpLoad.config.primaryLegalSource ? [primaryLegalSourceInstruction(mcpLoad.config.primaryLegalSource)] : []),
  ];
  return { mcpProvider, legalGuidance };
}

function initDelegate(deps: {
  config: ServerConfig; store: Store; bus: EventBus; gate: ApprovalGate; userInputGate: UserInputGate;
  officeFallback: OfficeFallbackRegistry; guiTools: GuiToolContext; mcpProvider: McpToolProvider;
  piSettings?: PiModelSettings; decisionProfile?: ReturnType<typeof resolveDecisionProfile>;
  modelCatalog: ModelCatalog; credentials?: HostCredentialStore; memoryStore?: FileMemoryStore;
  legalGuidance: string[]; dshHostRef: { current?: DshPluginHost };
  getAttachmentStore: () => FileAttachmentStore | undefined;
  getDelegation: () => DelegationRuntime | undefined;
  getPersonalisation: () => import('../modules/mike-personalisation/preferences.js').Personalisation | undefined;
  assertIdentityRef: { current?: () => Promise<string | undefined> };
  compactionHooks: ReturnType<typeof createCompactionHooks>;
  skillsFace: () => { connectionResolve: (pathname: string) => ReturnType<DshPluginHost['connectionFetchResolve']> } | undefined;
}): { delegate: TurnDelegate; piDelegate?: PiDelegate; piBundle?: ReturnType<typeof createPiModels>; mcpFace?: McpFaceMonitor } {
  const delegateKind: 'pi' | 'stub' = process.env.JUSCITE_DELEGATE === 'stub' ? 'stub' : 'pi';
  if (delegateKind === 'stub') {
    process.stderr.write('[juscite runtime] delegate=stub (JUSCITE_DELEGATE=stub explicit probe seam)\n');
    return { delegate: new StubDelegate() };
  }
  const unconfiguredReason = deps.piSettings ? undefined : 'model_not_configured: configure an endpoint, credential and model in the app settings';
  const piBundle = deps.piSettings ? createPiModels(deps.piSettings, deps.modelCatalog, deps.credentials) : undefined;
  const mcpFace = new McpFaceMonitor({
    registeredToolIds: () => [...new Set([...ALLOWED_TOOL_NAMES, ...externalToolNames()])],
    configuredServerIds: ['juscite-gui'], approvalPolicy: deps.config.approvalPolicy ?? 'auto',
    legalToolNames: LEGAL_TOOL_NAMES, guiToolNames: GUI_TOOL_NAMES, external: deps.mcpProvider, delegateKind,
  });
  const piToolCatalog = createPiToolCatalog({
    sandboxMode: deps.config.sandboxMode, dataDir: deps.config.dataDir, store: deps.store, bus: deps.bus,
    approvalPolicy: deps.config.approvalPolicy ?? 'auto', gate: deps.gate, userInputGate: deps.userInputGate,
    officeFallback: deps.officeFallback, mcp: deps.mcpProvider,
    dshToolCatalogRecords: () => deps.dshHostRef.current?.dshToolCatalogRecords() ?? [],
    dshRunTool: (toolName, args, jctx) => {
      const host = deps.dshHostRef.current;
      if (!host) throw new Error(`unknown DSH plugin tool: ${toolName} (plugin host not mounted yet)`);
      return host.runPluginTool(toolName, args, jctx);
    },
  });
  const piDelegate = new PiDelegate(piBundle, {
    ...(unconfiguredReason ? { unconfiguredReason } : {}),
    ...(deps.piSettings ? { settings: deps.piSettings } : {}),
    modelCatalog: deps.modelCatalog, attachmentStore: deps.getAttachmentStore, guiTools: deps.guiTools,
    approvalGate: deps.gate, userInputGate: deps.userInputGate, mcp: deps.mcpProvider,
    skills: pluginSkillResolver(deps.skillsFace),
    ...(deps.memoryStore ? { memory: createFileMemoryTurnResolver(deps.memoryStore) } : {}),
    delegation: { childOfCall: (callId, parentTurnId) => deps.getDelegation()?.childOfCall(callId, parentTurnId) },
    toolDirectory: (turn) => piToolCatalog.liveDirectory(turn), officeFallback: deps.officeFallback,
    compaction: deps.compactionHooks, personalisation: deps.getPersonalisation,
    ...(deps.legalGuidance.length > 0 ? { systemGuidance: deps.legalGuidance } : {}),
    ...(deps.decisionProfile ? { decisionProfile: deps.decisionProfile } : {}),
    assertIdentity: () => deps.assertIdentityRef.current ? deps.assertIdentityRef.current() : Promise.resolve(undefined),
  }, deps.store);
  process.stderr.write(`[juscite runtime] delegate=pi (pi-agent-core 1.7.0; endpoint=${deps.piSettings?.endpointFormat ?? 'unconfigured'}${unconfiguredReason ? '; model_not_configured' : ''})\n`);
  return { delegate: piDelegate, piDelegate, piBundle, mcpFace };
}

function createDshMountController(
  dshHost: DshPluginHost, pluginsManifestPath: string, piSettings: PiModelSettings | undefined,
  setMountPhase: (p: 'mounting' | 'final') => void,
) {
  const knowledgeLlmRowConfig = buildKnowledgeLlmRowConfig(piSettings);
  const dshMountAbort = new AbortController();
  let dshMount: Promise<void> = Promise.resolve(), dshMountStarted = false;
  const start = (): void => {
    if (dshMountStarted || dshMountAbort.signal.aborted) return;
    dshMountStarted = true;
    const startedAt = Date.now();
    dshMount = dshHost.mountFromManifest(pluginsManifestPath, { configForSource: knowledgeLlmRowConfig, signal: dshMountAbort.signal }).then((report) => {
      setMountPhase('final');
      if (report.started.length > 0 || report.failed.length > 0 || report.skipped.length > 0) {
        process.stderr.write(`[juscite runtime] dsh plugins: ${report.started.length} started, ${report.failed.length} failed, ${report.skipped.length} skipped (manifest: ${pluginsManifestPath})\n`);
      }
      process.stderr.write(`[juscite runtime] dsh plugins ready: phase=final elapsed=${Date.now() - startedAt}ms (started=${report.started.length}, failed=${report.failed.length}, skipped=${report.skipped.length})\n`);
    }).catch((err) => {
      setMountPhase('final');
      process.stderr.write(`[juscite runtime] ERROR dsh plugins manifest assembly failed: ${String((err as Error)?.message ?? err)} (phase=final, failed-assembly is also a terminal state)\n`);
    });
  };
  return { start, abortAndAwait: async () => { dshMountAbort.abort(); await dshMount; } };
}

function wireProcessLifecycle(deps: {
  server: Server; port: number; host: string; turns: TurnManager; dshHost: DshPluginHost;
  pluginsManifestPath: string; piSettings?: PiModelSettings;
  modelAuth?: ReturnType<typeof createAuthInteractionService>; credentials?: HostCredentialStore;
  getUninstallFetchGate: () => (() => void) | undefined; clearUninstallFetchGate: () => void;
  setMountPhase: (p: 'mounting' | 'final') => void;
}): void {
  const mount = createDshMountController(deps.dshHost, deps.pluginsManifestPath, deps.piSettings, deps.setMountPhase);
  const runtimeVersion = readRuntimeVersion();
  deps.server.on('error', (err: NodeJS.ErrnoException) => { process.stderr.write(`juscite runtime listen failed: ${err.code ?? ''} ${err.message}\n`); process.exit(1); });
  deps.server.listen(deps.port, deps.host, () => {
    const boundPort = (deps.server.address() as any)?.port ?? deps.port;
    process.env.JUSCITE_RUNTIME_URL = `http://127.0.0.1:${boundPort}`;
    process.stdout.write(`JUSCITE_READY ${JSON.stringify({ service: 'juscite', mode: 'serve', port: boundPort, ...(runtimeVersion ? { version: runtimeVersion } : {}) })}\n`);
    if (typeof process.send !== 'function') mount.start();
  });
  process.on('exit', () => {
    try { deps.modelAuth?.cancelAll(); void deps.credentials?.close(); deps.dshHost.disposeAll(); } catch { /* disposable */ }
    try { deps.getUninstallFetchGate()?.(); deps.clearUninstallFetchGate(); } catch { /* disposable */ }
  });
  let shutdown: Promise<void> | undefined;
  const requestShutdown = (beforeExit?: Promise<void>) => {
    shutdown ??= (async () => {
      deps.server.closeAllConnections(); deps.server.close();
      await mount.abortAndAwait();
      deps.modelAuth?.cancelAll(); await deps.credentials?.close(); await deps.dshHost.disposeAllAsync();
      if (beforeExit) await beforeExit;
    })();
    void shutdown.then(() => process.exit(0), (error) => { process.stderr.write(`[juscite shutdown] ${error instanceof Error ? error.message : String(error)}\n`); process.exit(1); });
  };
  process.on('message', (message) => {
    if (!message || typeof message !== 'object' || !('type' in message)) return;
    if (message.type === 'juscite-runtime-shutdown') requestShutdown();
    else if (message.type === 'juscite-runtime-started') mount.start();
    else if (message.type === 'juscite-runtime-shutdown-if-idle') {
      const id = 'id' in message && typeof message.id === 'string' ? message.id : undefined;
      if (Boolean(shutdown) ? false : deps.turns.hasActiveOrQueuedTurns()) {
        process.send?.({ type: 'juscite-runtime-shutdown-if-idle-result', id, activeTurn: true, shuttingDown: false });
        return;
      }
      const replySent = new Promise<void>((r) => {
        if (typeof process.send !== 'function') { r(); return; }
        process.send({ type: 'juscite-runtime-shutdown-if-idle-result', id, activeTurn: false, shuttingDown: true }, () => r());
      });
      requestShutdown(replySent);
    }
  });
  if (typeof process.send === 'function') process.once('disconnect', requestShutdown);
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, requestShutdown);
}

function buildDshPluginApiFace(dshHost: DshPluginHost) {
  return {
    setToolAudit: (a: Parameters<DshPluginHost['setToolAudit']>[0]) => dshHost.setToolAudit(a),
    auditResponse: (p: string, o: 'ok' | 'error') => dshHost.auditResponse(p, o),
    connectionResolve: (p: string) => dshHost.connectionFetchResolve(p),
    requestRejection: (h: unknown) => dshHost.connectionRequestRejection(h),
    webServerResolve: (m: string, p: string) => dshHost.webServerResolve(m, p),
    toolCatalogRecords: () => dshHost.dshToolCatalogRecords(),
    runTool: (t: string, a: Record<string, unknown>, j: Parameters<DshPluginHost['runPluginTool']>[2]) => dshHost.runPluginTool(t, a, j),
  };
}

function buildDshHostAndServer(deps: {
  config: ServerConfig; dataDir: string; store: Store; bus: EventBus; turns: TurnManager;
  servedModel: string; modelCatalog: ModelCatalog; gate: ApprovalGate; userInputGate: UserInputGate;
  guiTools: GuiToolContext; officeFallback: OfficeFallbackRegistry; mcpProvider: McpToolProvider;
  memoryStore?: FileMemoryStore; attachmentStore?: FileAttachmentStore; delegation: DelegationRuntime;
  toolCatalog: ToolCatalogMonitor; hostKeychain: ReturnType<typeof createProcessKeychainBridge>;
  modelAuth?: ReturnType<typeof createAuthInteractionService>;
  delInit: ReturnType<typeof initDelegate>;
  compactionHooks: ReturnType<typeof createCompactionHooks>;
  dshHostRef: { current?: DshPluginHost };
  assertIdentityRef: { current?: () => Promise<string | undefined> };
  bindPersonalisation: (read: () => import('../modules/mike-personalisation/preferences.js').Personalisation) => void;
}) {
  let assertPluginOutbound = (_domain: string): void => { throw new Error('outbound policy unavailable'); };
  let uninstallFetchGate: (() => void) | undefined;
  const { verifyLiveCredentials, assertLiveIdentity } = createCredentialVerifiers(deps.dataDir, deps.dshHostRef);
  deps.assertIdentityRef.current = assertLiveIdentity;
  deps.turns.setIdentityVerifier(verifyLiveCredentials);
  const dshHost = new DshPluginHost({
    assertOutbound: (d) => assertPluginOutbound(d), assertIdentity: assertLiveIdentity,
    ...(deps.hostKeychain ? { keychain: deps.hostKeychain } : {}), documentTurns: deps.turns,
    dataDir: deps.dataDir, store: deps.store, bus: deps.bus, gate: deps.gate, userInputGate: deps.userInputGate,
    approvalPolicy: deps.config.approvalPolicy ?? 'auto',
    registerToolNames: (names) => { registerExternalToolNames(names); registerExternalContextToolNames(names); },
    registerToolPolicies: registerExternalToolPolicies,
    modelTextComplete: (input) => { if (!deps.delInit.piDelegate) throw new Error('model_unavailable'); return deps.delInit.piDelegate.completeText(input); },
    logger: { info: (m) => process.stderr.write(`[juscite runtime] ${m}\n`), warn: (m) => process.stderr.write(`[juscite runtime] WARN ${m}\n`), error: (m) => process.stderr.write(`[juscite runtime] ERROR ${m}\n`) },
  });
  deps.dshHostRef.current = dshHost;
  let dshMountPhase: 'mounting' | 'final' = 'mounting';
  const piDelegate = deps.delInit.piDelegate;
  const server = createHttpServer({
    shareDelegate: process.env.JUSCITE_SHARING_ENABLED === '1' ? shareDelegateFor((p) => deps.dshHostRef.current?.connectionFetchResolve(p)) : undefined,
    teamDelegate: teamDelegateFor((p) => deps.dshHostRef.current?.connectionFetchResolve(p)),
    authorizeRequest: createRequestAuthorizer(deps.dataDir, dshHost),
    config: deps.config, store: deps.store, bus: deps.bus, turns: deps.turns,
    servedModel: deps.servedModel, modelCatalog: deps.modelCatalog, bindPersonalisation: deps.bindPersonalisation,
    ...(deps.delInit.piBundle ? { modelConcurrencyProbe: (c, s) => probeModelConcurrency(deps.delInit.piBundle!, c, s) } : {}),
    ...(piDelegate ? { modelsProviders: () => Promise.resolve(piDelegate.providersFace()) } : {}),
    guiTools: deps.guiTools, gate: deps.gate, userInputGate: deps.userInputGate, mcpFace: deps.delInit.mcpFace,
    mcpProvider: deps.mcpProvider, officeFallback: deps.officeFallback, memoryStore: deps.memoryStore,
    attachmentStore: deps.attachmentStore, delegation: deps.delegation, toolCatalog: deps.toolCatalog,
    ...(piDelegate ? { compaction: { schedule: deps.compactionHooks.schedule, summarizer: piDelegate.summarizeItems.bind(piDelegate) } } : {}),
    ...(deps.hostKeychain ? { hostKeychain: deps.hostKeychain, modelAuth: deps.modelAuth } : {}),
    dshClientBundles: () => dshHost.clientBundles(), dshClientBundlesPhase: () => dshMountPhase,
    dshPluginApi: buildDshPluginApiFace(dshHost),
    setPiOutboundGate: (g, airplane) => {
      assertPluginOutbound = g; piDelegate?.setOutboundGate(g, airplane);
      uninstallFetchGate?.();
      uninstallFetchGate = installOutboundFetchGate(g, airplane ? () => airplane.signal() : undefined);
    },
  });
  return { dshHost, server, getUninstallFetchGate: () => uninstallFetchGate, clearUninstallFetchGate: () => { uninstallFetchGate = undefined; }, setMountPhase: (p: 'mounting' | 'final') => { dshMountPhase = p; } };
}

function main(): void {
  const { config, host, port, dataDir, token } = resolveBootConfig();
  const store = openStore(dataDir), bus = new EventBus(store);
  const gate = new ApprovalGate(store, bus, { timeoutMs: Number(process.env.JUSCITE_APPROVAL_TIMEOUT_MS) || 120_000 });
  const userInputGate = new UserInputGate(), officeFallback = new OfficeFallbackRegistry(), guiTools = new GuiToolContext();
  const { piSettings, decisionProfile, servedModel, modelCatalog } = initModelSettings(config);
  const memoryEnabled = !['off', '0', 'false'].includes(String(process.env.JUSCITE_MEMORY ?? '').trim().toLowerCase());
  const memoryStore = memoryEnabled ? new FileMemoryStore({ rootDir: join(dataDir, 'memory'), config: { enabled: true, maxInjectedRecords: 8 } }) : undefined;
  if (!memoryStore) process.stderr.write('[juscite runtime] 记忆插件不可用：JUSCITE_MEMORY=off，旧记忆面只读、活动记忆能力未装配（文书工作不受阻）\n');
  const hostKeychain = createProcessKeychainBridge();
  const credentials = hostKeychain ? new HostCredentialStore({ keychain: hostKeychain }) : undefined;
  let readPersonalisation: (() => import('../modules/mike-personalisation/preferences.js').Personalisation) | undefined;
  let piDelegate: PiDelegate | undefined, mcpProvider: McpToolProvider | undefined, delegation: DelegationRuntime | undefined;
  let attachmentStore: FileAttachmentStore | undefined;
  const assertIdentityRef: { current?: () => Promise<string | undefined> } = {}, dshHostRef: { current?: DshPluginHost } = {};
  const skillsFace = () => (dshHostRef.current ? { connectionResolve: (p: string) => dshHostRef.current!.connectionFetchResolve(p) } : undefined);
  const toolCatalog = new ToolCatalogMonitor({ bus, store, getProvider: () => mcpProvider, getSkillRecords: () => skillsCatalogRecords(skillsFace) });
  void toolCatalog.sync('startup');
  const compactionHooks = createCompactionHooks(store, bus, () => piDelegate);
  const mcpInit = initMcpProvider(dataDir, toolCatalog);
  mcpProvider = mcpInit.mcpProvider;
  const delInit = initDelegate({
    config, store, bus, gate, userInputGate, officeFallback, guiTools, mcpProvider, piSettings, decisionProfile,
    modelCatalog, credentials, memoryStore, legalGuidance: mcpInit.legalGuidance, dshHostRef,
    getAttachmentStore: () => attachmentStore, getDelegation: () => delegation,
    getPersonalisation: () => readPersonalisation?.(), assertIdentityRef, compactionHooks, skillsFace,
  });
  piDelegate = delInit.piDelegate;
  const attachmentsEnabled = !['off', '0', 'false'].includes(String(process.env.JUSCITE_ATTACHMENTS ?? '').trim().toLowerCase());
  attachmentStore = attachmentsEnabled ? new FileAttachmentStore({ rootDir: join(dataDir, 'attachments'), config: DEFAULT_ATTACHMENT_STORE_CONFIG }) : undefined;
  const turns = new TurnManager(
    store, bus, delInit.delegate, config.approvalPolicy, userInputGate,
    attachmentStore ? createAttachmentTurnResolver(attachmentStore, servedModel) : undefined,
    { pendingOfTurn: (turnId) => delegation?.pendingOfTurn(turnId) ?? false }, gate,
  );
  const delegationConfig = delegationConfigFromEnv();
  delegation = new DelegationRuntime({ store, bus, turns, config: delegationConfig, dataDir });
  process.stderr.write(delegationConfig.enabled
    ? `[juscite runtime] delegation ready (delegate_task; maxParallel=${delegationConfig.maxParallel}, maxChildRuns=${delegationConfig.maxChildRuns})\n`
    : '[juscite runtime] delegation disabled (JUSCITE_SUBAGENTS=off)\n');
  recoverInterruptedTurns(store, bus);
  const modelAuth = credentials && delInit.piBundle ? createAuthInteractionService(delInit.piBundle.ensureModels, credentials, (m) => piDelegate!.completeText({ model: m, messages: [{ role: 'user', content: 'Reply OK.' }], timeoutMs: 30000 })) : undefined;
  if (hostKeychain) process.stderr.write('[juscite runtime] host.keychain bridge wired (shell ipc channel; secrets -> shell safeStorage)\n');
  const pluginsManifestPath = resolvePluginsEnvironment(dataDir);
  const { dshHost, server, getUninstallFetchGate, clearUninstallFetchGate, setMountPhase } = buildDshHostAndServer({
    config, dataDir, store, bus, turns, servedModel, modelCatalog, gate, userInputGate, guiTools, officeFallback,
    mcpProvider, memoryStore, attachmentStore, delegation, toolCatalog, hostKeychain, modelAuth, delInit,
    compactionHooks, dshHostRef, assertIdentityRef, bindPersonalisation: (read) => { readPersonalisation = read; },
  });
  if (token && !process.env.JUSCITE_RUNTIME_TOKEN) process.env.JUSCITE_RUNTIME_TOKEN = token;
  wireProcessLifecycle({
    server, port, host, turns, dshHost, pluginsManifestPath, piSettings, modelAuth, credentials,
    getUninstallFetchGate, clearUninstallFetchGate, setMountPhase,
  });
}

main();
