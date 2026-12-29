/**
 * DSH 插件宿主侧：cordis 运行时适配、manifest/patch 装配、执行管线（waterfall → I-3 审批 → guard → execute）与柜台背书。
 */
import { rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setImmediate } from 'node:timers/promises';
import type { EventBus } from '../../server/events.js';
import type { Store } from '../../store/db.js';
import { RuntimeApiError } from '../../contract/types.js';
import { askToolApproval, assertToolApprovalOwner, type ApprovalGate } from '../../server/approval-gate.js';
import { askUserInput, type UserInputGate } from '../../server/user-input-gate.js';
import { Router } from '../../server/router.js';
import { requestCredentials } from '../../server/request-context.js';
import { ModuleHost, ServiceRegistry } from '../registry.js';
import type { ModuleContext, RuntimeModule } from '../module.js';
import { DshBridgeError, bridgeCodeOf } from './errors.js';
import type { DshCommandRecord, DshContextServices, DshDocumentChatFace, DshPluginContext, DshPreExecuteDecision, DshToolGuard, WaterfallEntry } from './context.js';
import { clientEntryOf, patchPathsOf, platformSupported, readBundleManifest, readPatchRows, type DshPackageManifestLite } from './wire/manifest.js';
import type { PatchRow } from './wire/patch-dialect.js';
import { buildExec, dshToolPolicyOf, translateDefineTool, type DshToolDefinition } from './wire/translate.js';
import { createDshPluginContext, mappedServiceKeys } from './wire/ctx-factory.js';
import { DshAuditLog, DshConnectionFetchTable, DshStorageDomains, DshWebServerTable, DshWorkingDirectoryStore, type DshConnectionFetchRouteRecord, type DshWebRouteRecord } from './counter.js';
import { createDocumentChatHost, type DocumentTurnPort } from './document-chat.js';
import {
  TIMED_PENDING_NOTICE, buildThreadReadService, defaultPluginsManifestPath, detectShape, dshShimsRoot, entryOf,
  loadPluginsManifest, mapApprovalOutcome, mapUserInputResolution, moduleNameFor, normalizeDecision, sanitizeSegment,
  stagePluginPackage, validatePluginConfig, type DshPluginManifestEntry, type DshPluginsManifest,
} from './staging.js';
import { errorMessage } from '../../shared/runtime-utils.js';

export { createDocumentChatHost, defaultPluginsManifestPath, dshShimsRoot, loadPluginsManifest, type DocumentTurnPort, type DshPluginManifestEntry, type DshPluginsManifest };

export interface DshToolReport { name: string; module: string; notes: string[] }
export interface DshCatalogToolRecord { module: string; name: string; description: string; inputSchema: Record<string, unknown>; policy: 'auto' | 'on-request' | 'never' }
export interface DshPluginReport { module: string; plugin: string; rowId?: string; sourceDir: string; status: 'started' | 'failed' | 'skipped'; reason?: string; tools: DshToolReport[]; commands: DshCommandRecord[]; notes: string[] }
export interface DshMountReport { started: DshPluginReport[]; failed: DshPluginReport[]; skipped: DshPluginReport[] }
export interface DshClientBundleEntry { plugin: string; file: string; platform?: string }

export interface DshPluginHostOptions {
  assertOutbound?: (domain: string) => void;
  keychain?: import('../../server/keychain-bridge.js').HostKeychainFace;
  dataDir: string; store: Store; bus: EventBus; gate: ApprovalGate; userInputGate: UserInputGate;
  approvalPolicy: string; platform?: string; defaultWorkingDirectory?: string;
  registerToolNames?: (names: readonly string[]) => void;
  registerToolPolicies?: (policies: ReadonlyMap<string, 'auto' | 'on-request' | 'never'>) => void;
  documentTurns?: DocumentTurnPort;
  modelTextComplete?: DshContextServices['modelTextComplete'];
  assertIdentity?: () => Promise<string | undefined>;
  logger?: { info(msg: string): void; warn(msg: string): void; error(msg: string, err?: unknown): void };
}

type ToolExecCtx = { threadId: string; mode: string; turnId?: string; callId?: string; workspace?: string; signal?: AbortSignal; assertAdmission?: () => void };

export class DshPluginHost {
  private toolAudit?: (event: { kind: string; threadId: string; subject: string; payload: { tool: string; phase: 'returned' | 'threw'; actor?: string } }) => void;
  private readonly opts: DshPluginHostOptions;
  private readonly services = new ServiceRegistry();
  private sharedDocuments?: object;
  private sharedCase?: DshContextServices['shareCase'];
  private readonly host: ModuleHost;
  private readonly shimDisposers = new Map<string, Array<() => void>>();
  private readonly waterfall: WaterfallEntry[] = [];
  private readonly commands = new Map<string, DshCommandRecord>();
  private readonly reports: DshPluginReport[] = [];
  private readonly activeCtx = new Map<string, { module: ModuleContext; dsh: DshPluginContext }>();
  private stagedDirs: string[] = [];
  private stageCounter = 0;
  private clientBundlesList: DshClientBundleEntry[] = [];
  private readonly counterAudit = new DshAuditLog();
  private readonly webServerTable = new DshWebServerTable();
  private readonly connectionFetchTable = new DshConnectionFetchTable();
  private readonly documentChat?: DshDocumentChatFace;
  private readonly storageDomains: DshStorageDomains;
  private readonly workingDirs: DshWorkingDirectoryStore;
  private readonly guards: Array<{ pluginId: string; guard: DshToolGuard }> = [];

  constructor(opts: DshPluginHostOptions) {
    this.opts = opts;
    this.storageDomains = new DshStorageDomains(opts.dataDir);
    this.workingDirs = new DshWorkingDirectoryStore(opts.dataDir, opts.defaultWorkingDirectory);
    this.documentChat = opts.documentTurns ? createDocumentChatHost({ store: opts.store, turns: opts.documentTurns }) : undefined;
    this.services.provide('approvalGate', { askToolApproval: (i: any) => askToolApproval(opts.gate, opts.store, opts.bus, opts.approvalPolicy, i) });
    this.services.provide('userInputGate', { ask: (i: any) => askUserInput(opts.userInputGate, opts.store, opts.bus, i) });
    this.services.provide('events', { emit: (tid: string, kind: any, f?: any, o?: any) => opts.bus.emit(tid, kind, f, o) });
    this.services.provide('attachments', { put: async () => { throw new RuntimeApiError('capability_unavailable', 'attachments narrow service not wired for DSH plugins in this batch', 501); } });
    this.services.provide('store', buildThreadReadService(opts.store));
    this.services.provide('modelText', {
      complete: async (i: any) => {
        if (!opts.modelTextComplete) throw new DshBridgeError('bridge_unsupported_service', 'modelText service not wired (serve-entry lazy callback missing)');
        return opts.modelTextComplete(i);
      },
    });
    this.host = new ModuleHost({ services: this.services, router: new Router(), logger: opts.logger });
  }

  reportsList(): DshPluginReport[] { return [...this.reports]; }
  moduleHost(): ModuleHost { return this.host; }
  commandsList(): DshCommandRecord[] { return [...this.commands.values()]; }
  clientBundles(): DshClientBundleEntry[] { return [...this.clientBundlesList]; }
  waterfallEntries(event?: string): WaterfallEntry[] { return event ? this.waterfall.filter((e) => e.event === event) : [...this.waterfall]; }
  auditLogList() { return this.counterAudit.list(); }
  webServerRoutesList(): DshWebRouteRecord[] { return this.webServerTable.list(); }
  webServerResolve(method: string, pathname: string) { return this.webServerTable.resolve(method, pathname); }
  connectionFetchRoutesList(): DshConnectionFetchRouteRecord[] { return this.connectionFetchTable.list(); }
  connectionRequestRejection(headers: unknown) { return this.connectionFetchTable.requestRejection(headers); }
  connectionFetchResolve(pathname: string) { return this.connectionFetchTable.resolve(pathname); }
  auditResponse(pluginId: string, outcome: 'ok' | 'error'): void { this.counterAudit.push({ pluginId, key: 'connection', op: 'response.stream', outcome }); this.opts.logger?.info?.(`[dsh-counter] ${pluginId} connection.response.stream -> ${outcome}`); }
  setToolAudit(append: NonNullable<DshPluginHost['toolAudit']>): void { this.toolAudit = append; }
  openStorageDomains(): string[] { return this.storageDomains.openNames(); }
  guardsList() { return [...this.guards]; }
  workingDirectoryOf(threadId: string): string { return this.workingDirs.get(threadId); }

  dshToolCatalogRecords(): DshCatalogToolRecord[] {
    const out: DshCatalogToolRecord[] = [];
    for (const [pluginId] of this.activeCtx) {
      for (const decl of this.host.toolsOf(pluginId)) out.push({ module: pluginId, name: decl.name, description: decl.description, inputSchema: decl.inputSchema, policy: decl.policy });
    }
    return out;
  }

  async runPluginTool(toolName: string, args: Record<string, unknown>, jctx: ToolExecCtx): Promise<{ module: string; result: Record<string, unknown> }> {
    for (const [pluginId] of this.activeCtx) {
      const decl = this.host.toolsOf(pluginId).find((t) => t.name === toolName);
      if (!decl) continue;
      const creds = requestCredentials.getStore(), actor = creds?.principalId;
      if (creds?.identityRequired && !actor) {
        this.toolAudit?.({ kind: 'plugin.tool.operation', threadId: jctx.threadId, subject: pluginId, payload: { tool: decl.name, phase: 'threw' } });
        throw new RuntimeApiError('unauthorized', 'principal_identity_required: 缺少有效律师身份，拒绝执行工具', 401);
      }
      try {
        const result = await decl.run(args, jctx);
        if (typeof result !== 'object' || result === null) throw new DshBridgeError('bridge_plugin_failed', `tool ${toolName} (${pluginId}) returned a non-object result`);
        this.toolAudit?.({ kind: 'plugin.tool.operation', threadId: jctx.threadId, subject: pluginId, payload: { tool: decl.name, phase: 'returned', ...(actor ? { actor } : {}) } });
        return { module: pluginId, result: result as Record<string, unknown> };
      } catch (error) {
        this.toolAudit?.({ kind: 'plugin.tool.operation', threadId: jctx.threadId, subject: pluginId, payload: { tool: decl.name, phase: 'threw', ...(actor ? { actor } : {}) } });
        throw error;
      }
    }
    throw new RuntimeApiError('not_found', `unknown DSH plugin tool: ${toolName}`, 404);
  }

  async mountPackage(pkgSourceDir: string, opts?: { config?: Record<string, unknown>; signal?: AbortSignal }): Promise<DshPluginReport[]> {
    const { manifest, pkgDir } = readBundleManifest(pkgSourceDir);
    if (!platformSupported(manifest, this.opts.platform ?? process.platform)) {
      return [this.recordReport({ module: moduleNameFor(manifest.name, undefined), plugin: manifest.name, sourceDir: pkgDir, status: 'skipped', reason: `platform ${this.opts.platform ?? process.platform} not in dsh.bundle.platforms`, tools: [], commands: [], notes: [] })];
    }
    const clientEntryRel = clientEntryOf(manifest);
    if (clientEntryRel) {
      const entry: DshClientBundleEntry = { plugin: manifest.name, file: join(pkgDir, clientEntryRel), ...(manifest.dsh?.client?.platform ? { platform: manifest.dsh.client.platform } : {}) };
      const i = this.clientBundlesList.findIndex((b) => b.plugin === entry.plugin);
      if (i >= 0) this.clientBundlesList.splice(i, 1);
      this.clientBundlesList.push(entry);
    }
    const out: DshPluginReport[] = [];
    for (const patchPath of patchPathsOf(manifest)) {
      for (const row of readPatchRows(pkgDir, patchPath)) {
        if (row.disabled === true) { out.push(this.recordReport({ module: moduleNameFor(manifest.name, row.id), plugin: manifest.name, rowId: row.id, sourceDir: pkgDir, status: 'skipped', reason: 'patch row disabled:true', tools: [], commands: [], notes: [] })); continue; }
        try { out.push(await this.mountRow(pkgDir, manifest, row, opts?.config, opts?.signal)); }
        catch (err) {
          if (opts?.signal?.aborted && err === opts.signal.reason) return out;
          out.push(this.recordReport({ module: moduleNameFor(manifest.name, row.id), plugin: manifest.name, rowId: row.id, sourceDir: pkgDir, status: 'failed', reason: `${bridgeCodeOf(err) ?? 'bridge_plugin_failed'}: ${errorMessage(err)}`, tools: [], commands: [], notes: [] }));
          this.opts.logger?.error?.(`[dsh-host] row ${row.id ?? manifest.name} failed: ${errorMessage(err)}`, err);
        }
      }
    }
    return out;
  }

  async mountFromManifest(manifestPath: string, opts?: { configForSource?: (source: string) => Record<string, unknown> | undefined; signal?: AbortSignal }): Promise<DshMountReport> {
    const manifest = loadPluginsManifest(manifestPath), report: DshMountReport = { started: [], failed: [], skipped: [] };
    for (const entry of manifest.plugins) {
      await setImmediate();
      if (opts?.signal?.aborted) break;
      if (entry.disabled === true) { report.skipped.push({ module: '', plugin: entry.source, sourceDir: entry.source, status: 'skipped', reason: 'manifest entry disabled:true', tools: [], commands: [], notes: [] }); continue; }
      const sourceDir = resolve(dirname(manifestPath), entry.source);
      try {
        const cfg = entry.config ?? opts?.configForSource?.(entry.source);
        for (const r of await this.mountPackage(sourceDir, { config: cfg, signal: opts?.signal })) (r.status === 'failed' ? report.failed : r.status === 'skipped' ? report.skipped : report.started).push(r);
      } catch (err) {
        report.failed.push({ module: '', plugin: entry.source, sourceDir, status: 'failed', reason: `${bridgeCodeOf(err) ?? 'bridge_plugin_failed'}: ${errorMessage(err)}`, tools: [], commands: [], notes: [] });
        this.opts.logger?.error?.(`[dsh-host] plugin ${entry.source} failed: ${errorMessage(err)}`, err);
      }
    }
    return report;
  }

  async disposeAllAsync(): Promise<string[]> {
    const failures: unknown[] = [];
    for (const id of [...this.shimDisposers.keys()].reverse()) failures.push(...await this.runShimDisposersAsync(id));
    const order = this.disposeAll();
    if (failures.length) throw new AggregateError(failures, 'bridge_cleanup_failed: plugin shutdown did not complete cleanly');
    return order;
  }

  disposeAll(): string[] {
    const order = this.host.disposeAll();
    for (const id of [...this.shimDisposers.keys()].reverse()) {
      const list = this.shimDisposers.get(id)!;
      for (let i = list.length - 1; i >= 0; i--) { try { list[i]!(); } catch (err) { this.opts.logger?.warn?.(`[dsh-host] shim disposer of ${id} threw: ${errorMessage(err)}`); } }
    }
    this.shimDisposers.clear(); this.waterfall.length = 0; this.commands.clear(); this.activeCtx.clear(); this.clientBundlesList = [];
    this.webServerTable.clear(); this.connectionFetchTable.clear(); this.storageDomains.closeAll(); this.guards.length = 0; this.workingDirs.clear();
    for (const dir of this.stagedDirs) { try { rmSync(dir, { recursive: true, force: true }); } catch (err) { this.opts.logger?.warn?.(`[dsh-host] cannot remove staging ${dir}: ${errorMessage(err)}`); } }
    this.stagedDirs = [];
    return order;
  }

  private async mountRow(pkgDir: string, manifest: DshPackageManifestLite, row: PatchRow, manifestConfig?: Record<string, unknown>, signal?: AbortSignal): Promise<DshPluginReport> {
    const notes: string[] = [];
    this.opts.logger?.info?.(`[dsh-host-phase] stage-before plugin=${manifest.name} at_ms=${Date.now()}`);
    const stageDir = await stagePluginPackage(this.opts.dataDir, pkgDir, manifest.name, ++this.stageCounter, this.stagedDirs, manifest.dependencies, signal);
    signal?.throwIfAborted();
    this.opts.logger?.info?.(`[dsh-host-phase] stage-after plugin=${manifest.name} at_ms=${Date.now()}`);
    const entryRel = entryOf(manifest, stageDir);
    let mod: Record<string, unknown>;
    try { mod = (await import(pathToFileURL(join(stageDir, entryRel)).href)) as Record<string, unknown>; this.opts.logger?.info?.(`[dsh-host-phase] import-after plugin=${manifest.name} at_ms=${Date.now()}`); }
    catch (err) { throw new DshBridgeError('bridge_plugin_failed', `import of ${manifest.name} (entry ${entryRel}) failed: ${errorMessage(err)}`); }
    signal?.throwIfAborted();
    const shape = detectShape(mod);
    if (!shape) throw new DshBridgeError('bridge_plugin_failed', `${manifest.name} exports neither {name, apply} nor a default service - not a mountable DSH plugin shape`);
    const dshName = shape.name ?? row.id ?? manifest.name, pluginId = `juscite.bridge.${sanitizeSegment(dshName)}`, inject = shape.inject ?? [];
    const rowState: { module?: ModuleContext } = {};
    const { ctx: dshCtx, face } = this.buildRowPluginContext(pluginId, inject, notes, rowState);
    const config = validatePluginConfig(shape, manifestConfig ?? row.config ?? {}, notes);
    const runtimeModule: RuntimeModule = {
      name: pluginId, inject: mappedServiceKeys(inject),
      apply: (ctxMod) => { this.activeCtx.set(pluginId, { module: ctxMod, dsh: dshCtx }); rowState.module = ctxMod; return shape.apply(ctxMod, config, face) as void | Promise<void>; },
    };
    this.host.register(runtimeModule);
    const report: DshPluginReport = { module: pluginId, plugin: dshName, rowId: row.id, sourceDir: pkgDir, status: 'failed', tools: [], commands: [], notes };
    try {
      this.opts.logger?.info?.(`[dsh-host-phase] start-before plugin=${manifest.name} at_ms=${Date.now()}`);
      const started = await this.host.start({});
      const fail = started.failed.find((f) => f.id === pluginId);
      if (fail) throw new DshBridgeError('bridge_plugin_failed', fail.error);
      if (!started.started.includes(pluginId)) throw new DshBridgeError('bridge_plugin_failed', `module ${pluginId} did not start`);
      report.status = 'started';
      if (shape.disposer) this.collectShimDisposer(pluginId, shape.disposer);
      const toolDecls = this.host.toolsOf(pluginId);
      report.tools = toolDecls.map((t) => ({ name: t.name, module: pluginId, notes: [] }));
      report.commands = [...this.commands.entries()].filter(([k]) => k.startsWith(`${pluginId}:`)).map(([, v]) => v);
      if (toolDecls.length) { this.opts.registerToolNames?.(toolDecls.map((t) => t.name)); this.opts.registerToolPolicies?.(new Map(toolDecls.map((t) => [t.name, t.policy] as const))); }
      this.opts.logger?.info?.(`[dsh-host] ${pluginId} mounted (${toolDecls.length} tool(s), inject: ${inject.join('+') || 'none'})`);
    } catch (err) {
      this.host.disposeModule(pluginId);
      const cleanupFailures = await this.runShimDisposersAsync(pluginId);
      if (cleanupFailures.length) notes.push(`bridge_cleanup_failed: ${cleanupFailures.length} disposer(s) failed during mount rollback`);
      this.activeCtx.delete(pluginId); this.releasePluginCounters(pluginId);
      report.reason = `${bridgeCodeOf(err) ?? 'bridge_plugin_failed'}: ${errorMessage(err)}`;
      this.opts.logger?.error?.(`[dsh-host] ${pluginId} failed: ${report.reason}`, err);
    }
    return this.recordReport(report);
  }

  private buildRowPluginContext(pluginId: string, inject: readonly string[], notes: string[], rowState: { module?: ModuleContext }) {
    return createDshPluginContext({
      pluginId, inject, bus: this.opts.bus, services: this.buildServices(pluginId, notes, rowState),
      collectDisposer: (fn) => this.collectShimDisposer(pluginId, fn),
      registerWaterfall: (entry) => {
        this.waterfall.push(entry);
        const dispose = () => { const i = this.waterfall.indexOf(entry); if (i >= 0) this.waterfall.splice(i, 1); };
        this.collectShimDisposer(pluginId, dispose); return dispose;
      },
      registerCommand: (record) => {
        this.commands.set(`${pluginId}:${record.name}`, record);
        const dispose = () => { this.commands.delete(`${pluginId}:${record.name}`); };
        this.collectShimDisposer(pluginId, dispose); return dispose;
      },
      audit: (key, op, outcome, detail) => {
        const entry = this.counterAudit.push({ pluginId, key, op, outcome, detail });
        this.opts.logger?.info?.(`[dsh-counter] ${pluginId} ${key}.${op} -> ${outcome}${detail ? ` :: ${detail}` : ''} (seq=${entry.seq})`);
      },
    });
  }

  private releasePluginCounters(pluginId: string): void {
    this.webServerTable.removePlugin(pluginId); this.connectionFetchTable.removePlugin(pluginId); this.storageDomains.closePlugin(pluginId);
    for (let i = this.guards.length - 1; i >= 0; i--) if (this.guards[i]!.pluginId === pluginId) this.guards.splice(i, 1);
  }

  private buildServices(pluginId: string, notes: string[], rowState: { module?: ModuleContext }): DshContextServices {
    return {
      bindShareCase: pluginId === 'juscite.bridge.juscite-cases' ? (r) => { this.sharedCase = r; return () => { if (this.sharedCase === r) this.sharedCase = undefined; }; } : undefined,
      shareCase: pluginId === 'juscite.bridge.juscite-workspace' ? (a, id, p) => { if (!this.sharedCase) throw new DshBridgeError('bridge_unsupported_service', 'case sharing unavailable'); return this.sharedCase(a, id, p); } : undefined,
      bindSharedDocuments: pluginId === 'juscite.bridge.juscite-docs' ? (o) => { this.sharedDocuments = o; return () => { if (this.sharedDocuments === o) this.sharedDocuments = undefined; }; } : undefined,
      sharedDocuments: pluginId === 'juscite.bridge.juscite-workspace' ? () => this.sharedDocuments : undefined,
      threadRead: pluginId === 'juscite.bridge.juscite-workspace' ? (this.services.get('store') as DshContextServices['threadRead']) : undefined,
      keychain: this.opts.keychain,
      emitProgress: (tid, f) => { if (!this.opts.store.getThread(tid)) throw new DshBridgeError('bridge_bad_decl', 'event target thread does not exist'); this.opts.bus.emit(tid, 'pipeline_stage', f); },
      toolsRegister: (def) => {
        if (!rowState.module) throw new DshBridgeError('bridge_plugin_failed', 'ctx.tools.register outside module apply - registrations must happen inside apply (host-plugin.md:65)');
        const { decl, notes: toolNotes } = translateDefineTool(pluginId, def as DshToolDefinition, (d, a, jc) => this.shimExecPipeline(pluginId, d, a, jc));
        for (const n of toolNotes) notes.push(`tool ${n.tool}: ${n.note}`);
        return rowState.module.tools.register(decl);
      },
      approvalRequest: async (req) => {
        if (!req?.threadId) throw new DshBridgeError('bridge_bad_decl', 'approval.request needs threadId (or run inside a tool-call scope)');
        return mapApprovalOutcome(await askToolApproval(this.opts.gate, this.opts.store, this.opts.bus, this.opts.approvalPolicy, { threadId: req.threadId, tool: req.tool ?? 'plugin-approval', args: req.args, toolPolicy: 'on-request' }));
      },
      questionsAsk: (i) => askUserInput(this.opts.userInputGate, this.opts.store, this.opts.bus, i).then(mapUserInputResolution),
      questionsAskTimed: (i, callId, timeoutMs) => new Promise((res, rej) => {
        const t = setTimeout(() => res({ pending: true, callId: callId ?? null, message: TIMED_PENDING_NOTICE }), Math.max(1, timeoutMs));
        t.unref?.();
        askUserInput(this.opts.userInputGate, this.opts.store, this.opts.bus, i).then((r) => { clearTimeout(t); res(mapUserInputResolution(r) as Record<string, unknown>); }, (e) => { clearTimeout(t); rej(e); });
      }),
      attachmentsPut: undefined, attachmentsGetMeta: undefined, attachmentsReadContent: undefined,
      webServerRegister: (r) => this.webServerTable.register(pluginId, r),
      connectionFetchRegister: (r) => this.connectionFetchTable.register(pluginId, r),
      connectionRequestRejection: (h) => this.connectionFetchTable.requestRejection(h),
      connectionAssertOutbound: (d) => { if (!this.opts.assertOutbound) throw new DshBridgeError('bridge_unsupported_service', 'outbound policy unavailable'); this.opts.assertOutbound(d); },
      connectionRequestHeaders: (): Record<string, string> => { const c = requestCredentials.getStore()?.cookie; return c ? { cookie: c } : {}; },
      storageDomainOpen: (d) => this.storageDomains.open(pluginId, d),
      workingDirectoryGet: (tid) => this.workingDirs.get(tid),
      workingDirectoryEnsure: (tid) => Promise.resolve(this.workingDirs.ensure(tid)),
      workingDirectorySet: (tid, p) => Promise.resolve(this.workingDirs.set(tid, p)),
      modelTextComplete: this.opts.modelTextComplete,
      modelTextDocument: pluginId === 'juscite.bridge.juscite-docs' ? this.documentChat : undefined,
      guardRegister: (guard) => { this.guards.push({ pluginId, guard }); return () => { const i = this.guards.findIndex((g) => g.pluginId === pluginId && g.guard === guard); if (i >= 0) this.guards.splice(i, 1); }; },
    };
  }

  private async runPreExecuteWaterfall(definition: DshToolDefinition, args: Record<string, unknown>, jctx: ToolExecCtx): Promise<DshPreExecuteDecision> {
    for (const entry of this.waterfallEntries('tools/pre-execute')) {
      let advanced = false;
      const result = await entry.handler(buildExec(definition.name, args, jctx), async () => { advanced = true; return 'next' as const; });
      if (!advanced) return normalizeDecision(result, entry.pluginId);
    }
    return { kind: 'allow' };
  }

  private async executeApprovedTool(
    pluginId: string, dshCtx: DshPluginContext | undefined, definition: DshToolDefinition, toolPolicy: 'auto' | 'on-request' | 'never',
    args: Record<string, unknown>, jctx: ToolExecCtx, approvalInput: Record<string, unknown>, turnId: string,
  ): Promise<Record<string, unknown>> {
    const assertAlive = (at: string) => { if (jctx.signal?.aborted) throw new RuntimeApiError('aborted', `tool ${definition.name} call ${jctx.callId ?? ''} on thread ${jctx.threadId} was cancelled before ${at} (turn signal bound at the host interface)`, 499); };
    const decision = await this.runPreExecuteWaterfall(definition, args, jctx);
    if (decision.kind === 'deny' || decision.kind === 'cancel') throw new RuntimeApiError('forbidden', `tool ${definition.name} refused by tools/pre-execute (${decision.kind}${decision.reason ? `: ${decision.reason}` : ''})`, 403);
    let parked = false;
    if (decision.kind === 'ask') {
      assertAlive('the approval park');
      const r = await askToolApproval(this.opts.gate, this.opts.store, this.opts.bus, this.opts.approvalPolicy, { ...(approvalInput as any), toolPolicy: 'on-request' });
      assertAlive('final admission (after the waterfall ask)');
      if (r.required && r.decision !== 'allow') throw new RuntimeApiError('forbidden', `tool ${definition.name} not approved (decision=${r.decision}; DSH closed-set: rejected/cancelled/unavailable all refuse)`, 403);
      parked = r.required;
    }
    if (!parked) {
      assertAlive('the policy park');
      const r = await askToolApproval(this.opts.gate, this.opts.store, this.opts.bus, this.opts.approvalPolicy, approvalInput as any);
      assertAlive('final admission (after the policy park)');
      if (r.required && r.decision !== 'allow') throw new RuntimeApiError('forbidden', `tool ${definition.name} not approved (decision=${r.decision})`, 403);
    }
    if (typeof definition.execute !== 'function') throw new DshBridgeError('bridge_bad_decl', `tool ${definition.name}: execute(args, exec) is required`);
    const exec = buildExec(definition.name, args, jctx);
    const origin = Object.freeze({ module: pluginId, name: definition.name, policy: toolPolicy, registered: this.activeCtx.get(pluginId)?.dsh === dshCtx && this.host.toolsOf(pluginId).some((t) => t.name === definition.name), caseId: this.opts.store.getThread(jctx.threadId)?.case_id ?? undefined });
    for (const g of this.guards) { const reason = g.guard(exec, origin); if (reason !== undefined) throw new RuntimeApiError('forbidden', `tool ${definition.name} denied by tools.guard (monotonic; registered by ${g.pluginId}): ${reason}`, 403); }
    assertAlive('dispatch');
    assertToolApprovalOwner(this.opts.store, this.opts.approvalPolicy, { ...(approvalInput as any), turnId });
    const creds = requestCredentials.getStore();
    if (creds?.identityRequired && !creds.principalId) throw new RuntimeApiError('unauthorized', 'principal_identity_required: 缺少有效律师身份，拒绝执行工具', 401);
    if (this.opts.assertIdentity) await this.opts.assertIdentity();
    jctx.assertAdmission?.();
    const result = await definition.execute(args, exec);
    if (typeof result !== 'object' || result === null || Array.isArray(result)) throw new DshBridgeError('bridge_bad_decl', `tool ${definition.name}: execute must return a canonical JSON object (DSH ToolDefinition contract)`);
    return result as Record<string, unknown>;
  }

  private async shimExecPipeline(pluginId: string, definition: DshToolDefinition, args: Record<string, unknown>, jctx: ToolExecCtx): Promise<Record<string, unknown>> {
    const dshCtx = this.activeCtx.get(pluginId)?.dsh, toolPolicy = dshToolPolicyOf(definition);
    if (definition.policy !== undefined && definition.policy !== toolPolicy) throw new RuntimeApiError('forbidden', 'DSH tool approval requires a valid policy', 403);
    const schema = this.host.toolsOf(pluginId).find((t) => t.name === definition.name)?.inputSchema;
    const approvalInput = { threadId: jctx.threadId, turnId: jctx.turnId, callId: jctx.callId, tool: definition.name, args, toolPolicy, schema, annotations: definition.annotations };
    const turn = assertToolApprovalOwner(this.opts.store, this.opts.approvalPolicy, approvalInput, true);
    if ((!jctx.turnId || !jctx.callId) && (definition.annotations as { readOnlyHint?: boolean } | undefined)?.readOnlyHint !== true) throw new RuntimeApiError('forbidden', 'DSH tool approval requires an exact turnId and callId', 403);
    if (jctx.signal?.aborted) throw new RuntimeApiError('aborted', 'DSH tool call was cancelled before approval', 499);
    const run = () => this.executeApprovedTool(pluginId, dshCtx, definition, toolPolicy, args, jctx, approvalInput, turn.id);
    const invoke = () => (dshCtx ? dshCtx.runInCallScope({ threadId: jctx.threadId, ...(jctx.callId !== undefined ? { callId: jctx.callId } : {}) }, run) : run());
    const result = jctx.turnId && jctx.callId ? await this.opts.gate.executeOnce(turn.id, jctx.callId, definition.name, args, invoke) : await invoke();
    jctx.assertAdmission?.();
    return result;
  }

  private collectShimDisposer(pluginId: string, fn: () => void): void {
    const list = this.shimDisposers.get(pluginId) ?? [];
    list.push(fn); this.shimDisposers.set(pluginId, list);
  }

  private async runShimDisposersAsync(pluginId: string): Promise<unknown[]> {
    const list = this.shimDisposers.get(pluginId) ?? [];
    this.shimDisposers.delete(pluginId);
    const failures: unknown[] = [];
    for (let i = list.length - 1; i >= 0; i--) {
      try { await list[i]!(); } catch (err) { failures.push(err); this.opts.logger?.warn?.(`[dsh-host] async disposer of ${pluginId} failed: ${errorMessage(err)}`); }
    }
    return failures;
  }

  private recordReport(report: DshPluginReport): DshPluginReport { this.reports.push(report); return report; }
}
