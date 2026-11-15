/**
 * opencode SDK client + global SSE event pump.
 * One persistent GET /event subscription, capped exponential reconnect
 * (1s doubling to 30s), generation guard against stale-password connections
 * (docs/archaeology/03 §1.3-1.4).
 */
import { createOpencodeClient } from '@opencode-ai/sdk';
import type { OpencodeSidecar } from './opencode-runtime.js';

export interface OpencodeEvent {
  type: string;
  properties: Record<string, any>;
}

type EventHandler = (ev: OpencodeEvent) => void;

export class OpencodeClient {
  private client?: ReturnType<typeof createOpencodeClient>;
  private pumpAbort?: AbortController;
  private generation = 0;
  private handlers = new Set<EventHandler>();

  constructor(private sidecar: OpencodeSidecar) {
    // BH-09 (FIX-09): follow the sidecar lifecycle. A sidecar (re)spawn draws
    // a fresh port+password; an SDK cached against the previous endpoint
    // fails every later call on the dead port (fetch failed) until the whole
    // runtime restarts. Register here so the process exit resets the cache
    // (and the pump) at the moment of death - the next ensureReady/ensurePump
    // rebuilds both against the new endpoint. Duck-typed fake sidecars from
    // probe rigs may not expose the hook; skip registration then.
    if (typeof this.sidecar.onExit === 'function') this.sidecar.onExit(() => this.reset());
  }

  private sdk() {
    const ep = this.sidecar.getEndpoint();
    if (!ep) throw new Error('opencode sidecar not ready');
    if (!this.client) {
      this.client = createOpencodeClient({
        baseUrl: ep.baseUrl,
        headers: {
          authorization: `Basic ${Buffer.from(`opencode:${ep.password}`).toString('base64')}`,
        },
      });
    }
    return this.client;
  }

  /** Drop cached SDK + stop pump. Wired to the sidecar exit hook (BH-09/FIX-09). */
  reset(): void {
    this.generation++;
    this.pumpAbort?.abort();
    this.pumpAbort = undefined;
    this.client = undefined;
  }

  onEvent(handler: EventHandler): () => void {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }

  /** Start (or ensure) the global event pump. */
  async ensurePump(): Promise<void> {
    if (this.pumpAbort) return;
    const gen = ++this.generation;
    const ac = new AbortController();
    this.pumpAbort = ac;
    void this.pump(gen, ac);
  }

  private async pump(gen: number, ac: AbortController): Promise<void> {
    let backoffMs = 1000;
    while (gen === this.generation && !ac.signal.aborted) {
      try {
        // SDK 1.19.5: subscribe() resolves to {stream: AsyncGenerator<Event>};
        // iterating the result object itself throws "not async iterable"
        const sse: any = await this.sdk().event.subscribe({ signal: ac.signal });
        backoffMs = 1000; // a connection that came up resets the backoff
        const events = sse?.stream ?? sse;
        for await (const ev of events as any) {
          if (gen !== this.generation || ac.signal.aborted) break;
          const payload: OpencodeEvent = {
            type: String(ev?.type ?? ev?.data?.type ?? ''),
            properties: (ev?.properties ?? ev?.data?.properties ?? {}) as Record<string, any>,
          };
          for (const h of this.handlers) h(payload);
        }
      } catch (err: any) {
        if (gen !== this.generation || ac.signal.aborted) return;
        // generation guard drops stale-password connections; reconnect with a
        // capped exponential backoff (BH-09/FIX-09) - retrying a dead port
        // every 1s forever has no recovery upside
        await new Promise((r) => setTimeout(r, backoffMs));
        backoffMs = Math.min(backoffMs * 2, 30_000);
      }
    }
  }

  // ---- convenience wrappers (API surface listed in docs/archaeology/03 §1.7) ----

  async sessionCreate(title: string): Promise<string> {
    const res: any = await this.sdk().session.create({ body: { title } } as any);
    const err = res?.error;
    if (err) throw new Error(`session.create failed: ${typeof err === 'string' ? err : JSON.stringify(err).slice(0, 300)}`);
    const id = res?.data?.id ?? res?.id;
    if (!id) throw new Error(`session.create returned no id: ${JSON.stringify(res).slice(0, 300)}`);
    return String(id);
  }

  /** C4 (ROADMAP B6): optional image attachment parts. `files` ride the same
   * prompt_async parts array as FilePartInput {type:'file', mime, filename,
   * url} - url carries the data: URL (base64 content-addressed by the
   * attachment store). Only present when the resolved turn actually has
   * image attachments on an image-input model.
   * A3+K1 (ROADMAP B7): `model` ({providerID, modelID}, SDK 1.19.5
   * SessionPromptAsyncData body.model) re-points THIS exchange at a catalog
   * entry - the /model switch reaches the sidecar on the wire here; the
   * kernel's message.updated then reports the actual providerID/modelID it
   * ran (mapped into usage events downstream). */
  async sessionPromptAsync(
    sessionId: string,
    text: string,
    tools?: Record<string, boolean>,
    files?: Array<{ mime: string; filename: string; url: string }>,
    model?: { providerID: string; modelID: string },
  ): Promise<void> {
    // SDK 1.19.5 shape: path params go under `path` (Options = ... & Omit<TData,'url'>)
    const parts: Record<string, unknown>[] = [{ type: 'text', text }];
    for (const file of files ?? []) {
      parts.push({ type: 'file', mime: file.mime, filename: file.filename, url: file.url });
    }
    const res: any = await this.sdk().session.promptAsync({
      path: { id: sessionId },
      body: { parts, ...(tools ? { tools } : {}), ...(model ? { model } : {}) },
    } as any);
    // SDK default is ThrowOnError=false: HTTP failures come back as `.error`, not throw -
    // must surface them or the turn hangs forever with no terminal event
    const err = res?.error;
    if (err) throw new Error(`prompt_async failed: ${typeof err === 'string' ? err : JSON.stringify(err).slice(0, 300)}`);
  }

  async sessionAbort(sessionId: string): Promise<void> {
    const res: any = await this.sdk().session.abort({ path: { id: sessionId } } as any);
    const err = res?.error;
    if (err) throw new Error(`session abort failed: ${typeof err === 'string' ? err : JSON.stringify(err).slice(0, 300)}`);
  }

  /** A6 审批回填: answer a suspended kernel permission ask
   * (POST /session/{id}/permissions/{permissionID}, body {response}).
   * 'once' releases THIS call only (an 'always' would durably widen the
   * kernel's permission set - a card click must never do that);
   * 'reject' denies and converges the parked tool call. */
  async sessionPermissionReply(sessionId: string, permissionId: string, response: 'once' | 'always' | 'reject'): Promise<void> {
    const res: any = await (this.sdk() as any).postSessionIdPermissionsPermissionId({
      path: { id: sessionId, permissionID: permissionId },
      body: { response },
    } as any);
    const err = res?.error;
    if (err) throw new Error(`permission reply failed: ${typeof err === 'string' ? err : JSON.stringify(err).slice(0, 300)}`);
  }

  /** A4 fork/resume: kernel-side session fork - the new session carries the
   * full conversation context (POST /session/{id}/fork -> Session). */
  async sessionFork(sessionId: string): Promise<string> {
    const res: any = await this.sdk().session.fork({ path: { id: sessionId } } as any);
    const err = res?.error;
    if (err) throw new Error(`session fork failed: ${typeof err === 'string' ? err : JSON.stringify(err).slice(0, 300)}`);
    const id = res?.data?.id ?? res?.id;
    if (!id) throw new Error(`session fork returned no id: ${JSON.stringify(res).slice(0, 300)}`);
    return String(id);
  }

  /** A4 compact: kernel-side context summarization (POST /session/{id}/summarize
   * -> boolean). providerID/modelID select the model that writes the summary. */
  async sessionSummarize(sessionId: string, providerID: string, modelID: string): Promise<boolean> {
    const res: any = await this.sdk().session.summarize({ path: { id: sessionId }, body: { providerID, modelID } } as any);
    const err = res?.error;
    if (err) throw new Error(`session summarize failed: ${typeof err === 'string' ? err : JSON.stringify(err).slice(0, 300)}`);
    const ok = res?.data ?? res;
    return ok === true || ok?.toString() === 'true';
  }

  async health(): Promise<{ healthy: boolean; version?: string }> {
    const ep = this.sidecar.getEndpoint();
    if (!ep) throw new Error('sidecar not ready');
    const res = await fetch(`${ep.baseUrl}/global/health`);
    const body = (await res.json()) as { healthy?: boolean; version?: string };
    return { healthy: body.healthy === true, version: body.version };
  }

  /** Enumerate all tool ids (used to build the per-request deny-by-default map). */
  async toolIds(): Promise<string[]> {
    const res = await (this.sdk() as any).tool.ids();
    const ids = (res as any)?.data ?? res;
    return Array.isArray(ids) ? ids.map(String) : [];
  }

  async providers(): Promise<any> {
    const res = await this.sdk().config.providers();
    return (res as any)?.data ?? res;
  }
}
