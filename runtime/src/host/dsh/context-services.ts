/**
 * DshPluginContext 各注入服务键的审计包裹构造器（每键独立 <=45L）。
 */
import { assertDirectoryKind } from '../event-directory.js';
import { DshBridgeError } from './errors.js';
import type {
  DshApprovalOutcome, DshContextServices, DshDocumentChatFace, DshPluginContextOptions,
  DshQuestionsAnswer, DshToolGuard,
} from './context.js';

export interface HolderBridge {
  pluginId: string;
  opts: DshPluginContextOptions;
  auditSync: <T>(key: string, op: string, fn: () => T, okDetail?: (r: T) => string | undefined) => T;
  auditAsync: <T>(key: string, op: string, fn: () => Promise<T>, okDetail?: (r: T) => string | undefined) => Promise<T>;
  currentCall: () => { threadId: string; callId: string; closed: boolean } | undefined;
  requireCallScope: (at: string) => string;
  on: (event: string, handler: (arg0: unknown, arg1?: unknown) => unknown) => () => void;
}

function buildEmitService(b: HolderBridge) {
  return (event: string, fields: Record<string, unknown> = {}, threadId?: string) =>
    b.auditSync('emit', 'pipeline_stage', () => {
      const eventName = `${b.pluginId}.pipeline_stage`;
      if (event !== 'pipeline_stage' && event !== eventName) throw new DshBridgeError('bridge_unsupported_event', 'only the plugin-owned pipeline_stage event is declared');
      assertDirectoryKind('pipeline_stage', 'emit');
      const live = b.currentCall();
      if (threadId !== undefined && live && threadId !== live.threadId) throw new DshBridgeError('bridge_bad_decl', 'event thread conflicts with the active tool-call scope');
      const owner = threadId ?? b.requireCallScope('emit');
      if (!b.opts.services.emitProgress) throw new DshBridgeError('bridge_unsupported_service', 'event emission is not wired');
      const { kind: _k, seq: _s, timestamp: _ts, threadId: _t, turnId: _tu, itemId: _i, ...payload } = fields;
      b.opts.services.emitProgress(owner, { ...payload, pluginId: b.pluginId, eventName });
    }, () => `${b.pluginId}.pipeline_stage`);
}

function buildKeychainService(b: HolderBridge) {
  const call = async (op: 'get' | 'has' | 'set' | 'delete', name: string, value?: string): Promise<string | null | boolean | void> => {
    try {
      b.currentCall();
      if (typeof name !== 'string' || !/^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,127}$/.test(name) || name.includes('..')) throw new DshBridgeError('bridge_bad_decl', 'invalid plugin keychain key');
      const bridge = b.opts.services.keychain;
      if (!bridge) throw new DshBridgeError('bridge_unsupported_service', 'host keychain bridge unavailable');
      const key = `plugins.${b.pluginId}.${name}`;
      let result: string | null | boolean | void = undefined;
      if (op === 'get') result = await bridge.get(key);
      else if (op === 'has') { if (!bridge.has) throw new DshBridgeError('bridge_unsupported_service', 'keychain presence unavailable'); result = await bridge.has(key); }
      else if (op === 'delete') await bridge.delete(key);
      else { if (typeof value !== 'string') throw new DshBridgeError('bridge_bad_decl', 'keychain value must be a string'); await bridge.set(key, value); }
      b.opts.audit('keychain', op, 'ok');
      return result;
    } catch (err) { b.opts.audit('keychain', op, 'error'); throw err; }
  };
  return { has: (n: string) => call('has', n), get: (n: string) => call('get', n), set: (n: string, v: string) => call('set', n, v), delete: (n: string) => call('delete', n) };
}

function buildModelTextService(b: HolderBridge) {
  const o = b.opts;
  const doc = o.services.modelTextDocument;
  const documentFace = o.pluginId === 'juscite.bridge.juscite-docs' && doc
    ? {
        createThread: (i: unknown) => b.auditAsync('modelText', 'document.createThread', () => doc.createThread(i as Parameters<DshDocumentChatFace['createThread']>[0]), (r) => r.threadId),
        read: (i: unknown) => b.auditAsync('modelText', 'document.read', () => doc.read(i as Parameters<DshDocumentChatFace['read']>[0]), (r) => `turns=${r.turns.length}`),
        turn: (i: unknown) => b.auditAsync('modelText', 'document.turn', () => doc.turn(i as Parameters<DshDocumentChatFace['turn']>[0]), (r) => r.turnId),
        interrupt: (i: unknown) => b.auditAsync('modelText', 'document.interrupt', () => doc.interrupt(i as Parameters<DshDocumentChatFace['interrupt']>[0]), () => 'ok'),
        clear: (i: unknown) => b.auditAsync('modelText', 'document.clear', () => doc.clear(i as Parameters<DshDocumentChatFace['clear']>[0]), (r) => `cleared=${r.cleared}`),
        events: (i: unknown) => b.auditAsync('modelText', 'document.events', () => doc.events(i as Parameters<DshDocumentChatFace['events']>[0]), (r) => `events=${r.events.length}`),
      }
    : undefined;
  return {
    get available() { return typeof o.services.modelTextComplete === 'function'; },
    ...(documentFace ? { document: documentFace } : {}),
    complete: (input: unknown) => b.auditAsync('modelText', 'complete', () => {
      if (!o.services.modelTextComplete) throw new DshBridgeError('bridge_unsupported_service', `${o.pluginId}: modelText service not wired (serve-entry lazy callback missing)`);
      return o.services.modelTextComplete(input as Parameters<NonNullable<DshContextServices['modelTextComplete']>>[0]);
    }, () => 'complete'),
  };
}

function attachCounterServices(holder: Record<string, unknown>, injected: Set<string>, b: HolderBridge): void {
  const o = b.opts, s = o.services;
  if (injected.has('webServer')) {
    holder.webServer = { register: (route: unknown) => b.auditSync('webServer', 'register', () => s.webServerRegister(route), () => typeof (route as { path?: unknown })?.path === 'string' ? (route as { path: string }).path : undefined) };
  }
  if (injected.has('threadRead')) {
    if (!s.threadRead) throw new DshBridgeError('bridge_unsupported_service', 'threadRead requires the workspace owner');
    const reader = s.threadRead;
    holder.threadRead = { getThread: (id: string) => b.auditSync('threadRead', 'getThread', () => reader.getThread(id)), listItemsOfThread: (id: string) => b.auditSync('threadRead', 'listItemsOfThread', () => reader.listItemsOfThread(id)) };
  }
  if (injected.has('connection')) {
    holder.connection = {
      ...(s.bindShareCase && { bindShareCase: s.bindShareCase }), ...(s.shareCase && { shareCase: s.shareCase }),
      ...(s.bindSharedDocuments && { bindSharedDocuments: s.bindSharedDocuments }), ...(s.sharedDocuments && { sharedDocuments: s.sharedDocuments }),
      fetch: { register: (r: unknown) => b.auditSync('connection', 'fetch.register', () => s.connectionFetchRegister(r), () => typeof (r as { path?: unknown })?.path === 'string' ? (r as { path: string }).path : undefined) },
      requestRejection: (h: unknown) => b.auditSync('connection', 'requestRejection', () => s.connectionRequestRejection(h), (r) => String(r ?? 'admitted')),
      requestHeaders: () => b.auditSync('connection', 'requestHeaders', () => { b.currentCall(); return s.connectionRequestHeaders?.() ?? {}; }),
      assertOutbound: (domain: string) => b.auditSync('connection', 'assertOutbound', () => { if (!s.connectionAssertOutbound) throw new DshBridgeError('bridge_unsupported_service', 'outbound policy unavailable'); s.connectionAssertOutbound(domain); }),
    };
  }
  if (injected.has('storageDomain')) holder.storageDomain = { open: (def: unknown) => b.auditAsync('storageDomain', 'open', () => s.storageDomainOpen(def), (d) => d.name) };
  if (injected.has('workingDirectory')) {
    holder.workingDirectory = {
      get: () => b.auditSync('workingDirectory', 'get', () => s.workingDirectoryGet(b.requireCallScope('workingDirectory.get')), (r) => r),
      ensure: () => b.auditAsync('workingDirectory', 'ensure', () => s.workingDirectoryEnsure(b.requireCallScope('workingDirectory.ensure')), (r) => r),
      set: (p: unknown) => b.auditAsync('workingDirectory', 'set', () => { if (typeof p !== 'string') throw new DshBridgeError('bridge_bad_decl', `${o.pluginId}: workingDirectory.set(path) needs a path string`); return s.workingDirectorySet(b.requireCallScope('workingDirectory.set'), p); }, (r) => r),
    };
  }
  if (injected.has('modelText')) holder.modelText = buildModelTextService(b);
}

export function buildDshServiceHolder(b: HolderBridge): Record<string, unknown> {
  const o = b.opts, s = o.services, injected = new Set(o.inject), holder: Record<string, unknown> = {};
  if (injected.has('emit')) holder.emit = buildEmitService(b);
  if (injected.has('keychain')) holder.keychain = buildKeychainService(b);
  if (injected.has('tools')) {
    holder.tools = {
      register: (def: unknown) => b.auditSync('tools', 'register', () => s.toolsRegister(def), () => typeof (def as { name?: unknown })?.name === 'string' ? (def as { name: string }).name : undefined),
      guard: (guard: unknown) => typeof guard !== 'function'
        ? b.auditSync('tools', 'guard', () => { throw new DshBridgeError('bridge_bad_decl', `${o.pluginId}: ctx.tools.guard(fn) needs a guard function (execution) => string|undefined`); })
        : b.auditSync('tools', 'guard', () => s.guardRegister(guard as DshToolGuard)),
    };
  }
  if (injected.has('approval')) {
    holder.approval = {
      request: (req?: { threadId?: string; tool?: string; args?: Record<string, unknown> }): Promise<DshApprovalOutcome> =>
        b.auditAsync('approval', 'request', () => {
          const explicit = req?.threadId;
          if (explicit !== undefined && explicit !== '') {
            const live = b.currentCall();
            if (live && live.threadId !== explicit) throw new DshBridgeError('bridge_bad_decl', `${o.pluginId}: explicit approval threadId ${JSON.stringify(explicit)} conflicts with the tool-call scope thread ${live.threadId} (named refusal, I-3/A7 attribution)`);
          }
          return s.approvalRequest({ threadId: explicit ?? b.requireCallScope('approval.request'), tool: req?.tool, args: req?.args });
        }, (r) => r),
    };
  }
  if (injected.has('userQuestions')) {
    holder.userQuestions = {
      ask: (req?: { questions?: unknown; prompt?: unknown }): Promise<{ answers: DshQuestionsAnswer[] }> => {
        const tid = b.requireCallScope('userQuestions.ask');
        return b.auditAsync('userQuestions', 'ask', () => s.questionsAsk({ threadId: tid, questions: req?.questions, prompt: req?.prompt }), (r) => `answers=${r.answers.length}`);
      },
      askTimed: (req: Record<string, unknown> = {}, callId?: unknown, timeoutMs = 120_000) => {
        const tid = b.requireCallScope('userQuestions.askTimed');
        return b.auditAsync('userQuestions', 'askTimed', () => s.questionsAskTimed({ threadId: tid, questions: req.questions, prompt: req.prompt }, callId, timeoutMs));
      },
    };
  }
  if (injected.has('attachments')) {
    holder.attachments = {
      put: s.attachmentsPut && ((i: unknown) => b.auditAsync('attachments', 'put', () => s.attachmentsPut!(i))),
      getMeta: s.attachmentsGetMeta && ((id: string) => b.auditAsync('attachments', 'getMeta', () => s.attachmentsGetMeta!(id), () => id)),
      readContent: s.attachmentsReadContent && ((id: string) => b.auditAsync('attachments', 'readContent', () => s.attachmentsReadContent!(id), () => id)),
    };
  }
  if (injected.has('events')) holder.events = { on: (e: string, h: (a: unknown, b2?: unknown) => unknown) => b.on(e, h) };
  attachCounterServices(holder, injected, b);
  return holder;
}
