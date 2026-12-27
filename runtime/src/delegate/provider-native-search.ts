/**
 * Provider 原生搜索载荷与事件转换（适配自 mike MIT webSearch.ts / providerWebSearch.ts）。
 */
import { randomUUID } from 'node:crypto';
import {
  PLACEHOLDER_PREFIX, createAnthropicStep, createOpenAIStep, createOpenRouterStep, isRawRecord,
  type Raw, type StepHost,
} from './provider-native-search-steps.js';

export type ProviderSearchKind = 'openai' | 'anthropic' | 'openrouter';
export type WebSource = { url: string; title?: string };
export type ProviderWebSearchEvent =
  | { kind: 'search_started'; id: string; query?: string }
  | { kind: 'search_finished'; id: string; query?: string; results: WebSource[]; failed: boolean }
  | { kind: 'cited_source'; source: WebSource }
  | { kind: 'unavailable'; reason: string };
export type NativeTurnToolEvent =
  | { type: 'web_search_start'; search_id: string; query?: string }
  | { type: 'web_search'; search_id: string; query: string; results: WebSource[]; error_code?: string; error?: string };

export interface StepSearch {
  observe(event: unknown): boolean;
  take(index: number): ProviderWebSearchEvent[];
  finish(message: { content: unknown[] }): ProviderWebSearchEvent[];
}
export type TurnSearchOptions = { kind: ProviderSearchKind; maxSearches: number; stored: boolean };
export const PROVIDER_MAX_SEARCHES = 5;

export class TurnSearch {
  private readonly items = new Map<string, Raw[]>();
  private readonly queries = new Map<string, string | undefined>();
  private searchedAny = false;

  constructor(private readonly options: TurnSearchOptions) {}

  get searched(): boolean { return this.searchedAny; }

  step(): StepSearch {
    const host: StepHost = {
      stored: this.options.stored, queries: this.queries, items: this.items,
      markSearched: () => { this.searchedAny = true; },
      queue: () => this.queue(),
      placeholders: (m, kept) => this.placeholders(m, kept),
    };
    if (this.options.kind === 'openai') return createOpenAIStep(host);
    if (this.options.kind === 'anthropic') return createAnthropicStep(host);
    return createOpenRouterStep(host);
  }

  private tool(): Raw {
    if (this.options.kind === 'openai') return { type: 'web_search' };
    if (this.options.kind === 'anthropic') return { type: 'web_search_20250305', name: 'web_search', max_uses: this.options.maxSearches };
    return { type: 'openrouter:web_search', parameters: { max_uses: this.options.maxSearches } };
  }

  patch(payload: Raw, defineTool: boolean): Raw {
    let body = this.restore(payload);
    if (!defineTool) return body;
    body = { ...body, tools: [...(Array.isArray(body.tools) ? body.tools : []), this.tool()] };
    if (this.options.kind === 'openai') {
      const src = 'web_search_call.action.sources';
      body.include = [src, ...(Array.isArray(body.include) ? body.include.filter((e) => e !== src) : [])];
    }
    return body;
  }

  private restore(payload: Raw): Raw {
    if (!this.items.size) return payload;
    if (this.options.kind === 'anthropic' && Array.isArray(payload.messages)) {
      return {
        ...payload,
        messages: payload.messages.map((m: unknown) => {
          if (!isRawRecord(m) || m.role !== 'assistant' || !Array.isArray(m.content)) return m;
          return { ...m, content: m.content.flatMap((b: unknown) => {
            const t = isRawRecord(b) && b.type === 'text' ? b.text : undefined;
            return typeof t === 'string' && this.items.has(t) ? this.items.get(t)! : [b];
          }) };
        }),
      };
    }
    if (this.options.kind === 'openai' && Array.isArray(payload.input)) {
      return {
        ...payload,
        input: payload.input.flatMap((item: unknown) => {
          if (!isRawRecord(item) || item.type !== 'message' || item.role !== 'assistant') return [item];
          const [part] = Array.isArray(item.content) ? item.content : [];
          const t = isRawRecord(part) ? part.text : undefined;
          return typeof t === 'string' && this.items.has(t) ? this.items.get(t)! : [item];
        }),
      };
    }
    return payload;
  }

  private placeholders(message: { content: unknown[] }, kept: Array<{ before: number; item: Raw }>): void {
    if (!kept.length) return;
    const groups: Array<{ before: number; items: Raw[] }> = [];
    for (const { before, item } of kept) {
      const last = groups.at(-1);
      if (last && last.before === before) last.items.push(item); else groups.push({ before, items: [item] });
    }
    for (const g of [...groups].reverse()) {
      const token = `${PLACEHOLDER_PREFIX}${randomUUID()}`;
      this.items.set(token, g.items);
      message.content.splice(Math.min(g.before, message.content.length), 0, { type: 'text', text: token });
    }
  }

  private queue() {
    const placed: Array<{ before: number; event: ProviderWebSearchEvent }> = [];
    return {
      add: (before: number, event: ProviderWebSearchEvent) => { if (event.kind === 'search_started') this.searchedAny = true; placed.push({ before, event }); },
      take: (index: number) => { const ready: ProviderWebSearchEvent[] = []; while (placed.length && placed[0]!.before <= index) ready.push(placed.shift()!.event); return ready; },
      rest: () => placed.splice(0).map((e) => e.event),
    };
  }
}

export function mapNativeEvents(ev: ProviderWebSearchEvent): NativeTurnToolEvent | null {
  if (ev.kind === 'search_started') return { type: 'web_search_start', search_id: ev.id, ...(ev.query ? { query: ev.query } : {}) };
  if (ev.kind === 'search_finished') return { type: 'web_search', search_id: ev.id, query: ev.query ?? '', results: ev.results, ...(ev.failed ? { error_code: 'failed', error: 'Provider native search failed.' } : {}) };
  if (ev.kind === 'unavailable') return { type: 'web_search', search_id: 'provider-unavailable', query: '', results: [], error_code: 'unavailable', error: 'Web search is unavailable for this model.' };
  return null;
}

export function createProviderWebSearchTracker(hooks: { reserve?: (max: number) => number; release?: (unspent: number) => void } = {}) {
  let reserved = 0, started = 0;
  return {
    reserve(): number { reserved = hooks.reserve ? hooks.reserve(PROVIDER_MAX_SEARCHES) : PROVIDER_MAX_SEARCHES; return reserved; },
    release() { hooks.release?.(reserved - started); reserved = started = 0; },
    handle(event: ProviderWebSearchEvent): { frame?: NativeTurnToolEvent } {
      if (event.kind === 'cited_source') return {};
      if (event.kind === 'search_started') started += 1;
      return { frame: mapNativeEvents(event) ?? undefined };
    },
  };
}

export function createProviderNativeSearch(profile: TurnSearchOptions) {
  const search = new TurnSearch(profile), tracker = createProviderWebSearchTracker();
  let declined = false, searched = false, step: StepSearch | null = null;
  tracker.reserve();
  return {
    get declined(): boolean { return declined; },
    get searched(): boolean { return searched; },
    onPayload(payload: unknown): Raw | undefined { return isRawRecord(payload) ? search.patch(payload, !declined) : undefined; },
    onProviderStreamEvent(event: unknown): NativeTurnToolEvent[] {
      if (!step) step = search.step();
      if (!step.observe(event)) return [];
      return step.take(Number.MAX_SAFE_INTEGER).map((n) => tracker.handle(n).frame).filter((e): e is NativeTurnToolEvent => !!e);
    },
    finishStep(message: { content: unknown[] }): NativeTurnToolEvent[] {
      if (!step) return [];
      const rest = step.finish(message).map((n) => tracker.handle(n).frame).filter((e): e is NativeTurnToolEvent => !!e);
      step = null;
      if (search.searched) searched = true;
      return rest;
    },
    markDeclined(): void { declined = true; },
    release(): void { tracker.release(); },
  };
}
