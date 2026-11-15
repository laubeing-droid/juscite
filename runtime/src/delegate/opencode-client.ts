/**
 * opencode SDK client + global SSE event pump.
 * One persistent GET /event subscription, 1s reconnect, generation guard
 * against stale-password connections (docs/archaeology/03 §1.3-1.4).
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

  constructor(private sidecar: OpencodeSidecar) {}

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

  /** Drop cached SDK + stop pump (call after sidecar restart). */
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
    while (gen === this.generation && !ac.signal.aborted) {
      try {
        // SDK 1.19.5: subscribe() resolves to {stream: AsyncGenerator<Event>};
        // iterating the result object itself throws "not async iterable"
        const sse: any = await this.sdk().event.subscribe({ signal: ac.signal });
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
        // 1s reconnect, generation guard drops stale-password connections
        await new Promise((r) => setTimeout(r, 1000));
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

  async sessionPromptAsync(sessionId: string, text: string, tools?: Record<string, boolean>): Promise<void> {
    // SDK 1.19.5 shape: path params go under `path` (Options = ... & Omit<TData,'url'>)
    const res: any = await this.sdk().session.promptAsync({
      path: { id: sessionId },
      body: { parts: [{ type: 'text', text }], ...(tools ? { tools } : {}) },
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
